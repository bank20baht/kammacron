import { causeOf, logged, logFailure, orLog, tryDb, fromTask, runService } from '../effect/run'
import { Cause, Effect } from 'effect'
import { and, asc, eq, gt, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm'

import { alerts, cards, PLAYBOOK_TAG, projects, runs, scheduleRuns, schedules } from '../db/schema'

type Schedule = typeof schedules.$inferSelect
import { addAlert } from '../services/alerts'
import { HOUSEKEEPING_MINUTES } from '../services/calendar'
import { nextScheduleRun } from '../services/cron'
import { createCards, moveCard, pickableCards } from '../services/cards'
import { getProject, type Project } from '../services/projects'
import { markInterruptedRuns } from '../services/runs'
import { cleanUp } from '../services/retention'
import { claudeLimits, quotaHeld, resumeAt } from '../services/limits'
import { getSettings } from '../services/settings'
import { claudeHeld, haltRun, type WorkerEnv } from './env'
import { recurringCard, skipMissed } from './recurring'
import { releaseRunClaims } from './handoff'
import { runAgentSchedule } from './agent'
import { claimJob, JOB_RUNNING, runJob, skipJob, type Jobs } from './jobs'
import { conflict } from '../services/errors'
import { needsClaude, prepareCard, runCard } from './runner'

const RECONCILE_MS = 5 * 60_000
const RETRY_MS = 30_000
const EVENT_BATCH_MS = 25
/** How many commands and URL checks go at once; the ones past it start as others end. */
const MAX_JOBS = 16
/** How long a job has to end on SIGTERM when kammacron itself stops. */
const JOB_STOP_MS = 2000

/** A schedule that is not a job (a command or a URL): a playbook or an agent, run in its project's round. */
const inRound = and(isNull(schedules.command), isNull(schedules.url))

type SchedulerStatus = {
  running: { run_id: number; project_id: number; card_id: number | null }[]
  queued: number[]
  last_tick: string | null
  /** When the daily housekeeping (old run events, orphan files, OAuth rows) last ran. */
  housekeeping_at: string | null
  /** What stopped a part of it that time; null when all of it ran. */
  housekeeping_error: string | null
}

/**
 * Wake when the database changes or the next job is due. Queue at most one round per project,
 * with `settings.concurrency` projects running at once. Commands and URL checks are not part of a
 * round: each starts at its own time, beside whatever else is going (`./jobs`).
 */
export const createScheduler = (
  env: WorkerEnv,
  listenForChanges?: (wake: () => void) => () => Promise<void>,
) => {
  const queue: number[] = []
  const active = new Map<number, Promise<void>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let wakeAt = Infinity
  let pendingWake = false
  let scanInFlight: Promise<void> | undefined
  let scannedWhileBusy: Set<number> | undefined
  let unlisten: (() => Promise<void>) | undefined
  let started = false
  let lastTick: Date | null = null
  const retryAfter = new Map<number, number>()
  /** Shutting down: nothing new starts. */
  let stopping = false
  /** Commands and URL checks going now, for Stop; how many of each schedule; and their promises. */
  // Keep the final chunk briefly so followers can catch the last few lines after exit.
  const finalTails = new Map<number, { text: string; offset: number }>()
  const finished = (id: number, tail: { text: string; offset: number }) => {
    if (finalTails.size >= 32) finalTails.delete(finalTails.keys().next().value ?? 0)
    finalTails.set(id, tail)
    setTimeout(() => {
      finalTails.delete(id)
    }, 15000).unref()
  }
  const jobs: Jobs = new Map()
  const byProject = new Map<number, number>()
  const going = new Map<number, number>()
  const jobsInFlight = new Set<Promise<void>>()

  /**
   * A card with no run that sat in doing past the stale time: the person is told, once for each
   * stretch (an edit, or the card leaving doing and coming back, starts another).
   */
  const warnHeld = Effect.fn('scheduler.warnHeld')(function* (
    card: typeof cards.$inferSelect,
    minutes: number,
  ) {
    const [told] = yield* tryDb('scheduler.warnHeld', () =>
      env.db
        .select({ id: alerts.id })
        .from(alerts)
        .where(and(eq(alerts.card_id, card.id), gt(alerts.created_at, card.updated_at)))
        .limit(1),
    )
    if (told) return
    yield* addAlert(env.db, {
      level: 'warning',
      project_id: card.project_id,
      card_id: card.id,
      message: `card #${String(card.id)} "${card.title}" has been in Doing for ${String(minutes)} minutes with no run and no edit; move it back to To do if nobody is on it`,
    })
  })

  /** Cards in `doing` whose run is gone: back to todo, and to review the second time. */
  const sweepStale = Effect.fn('scheduler.sweepStale')(function* (projectId: number) {
    const settings = yield* getSettings(env.db)
    const cutoff = new Date(Date.now() - settings.stale_minutes * 60_000)
    const doing = yield* tryDb('scheduler.doingCards', () =>
      env.db
        .select()
        .from(cards)
        .where(and(eq(cards.project_id, projectId), eq(cards.status, 'doing'))),
    )
    const live = new Set([...env.handles.keys()])
    for (const card of doing) {
      const runId = card.claimed_by_run
      if (runId !== null && live.has(runId)) continue
      // A card with no run is a person's, or their own MCP client's. Nothing here can tell whether
      // they are still on it, so it is never taken back: handed to the worker while that client
      // still works, it would have two agents in one directory.
      if (runId === null) {
        if (!card.human && card.updated_at <= cutoff) yield* warnHeld(card, settings.stale_minutes)
        continue
      }
      const staleCount = card.stale_count + 1
      yield* tryDb('scheduler.countStale', () =>
        env.db.update(cards).set({ stale_count: staleCount }).where(eq(cards.id, card.id)),
      )
      yield* tryDb('scheduler.markStale', () =>
        env.db
          .update(runs)
          .set({ status: 'stale', ended_at: new Date() })
          .where(and(eq(runs.id, runId), eq(runs.status, 'running'))),
      )
      if (staleCount >= 2)
        yield* moveCard(env.db, card.id, {
          status: 'review',
          reason: 'stuck in doing twice; a person should look',
        })
      else yield* moveCard(env.db, card.id, { status: 'todo' })
    }
  })

  const runnable = (project: Project) =>
    !project.paused_reason &&
    project.worker_enabled &&
    !project.archived &&
    project.repo_path !== null

  const nextRunAt = (project: Project) => new Date(Date.now() + project.interval_minutes * 60_000)

  /**
   * The next card to run; while Claude is held (signed out, a spent window, the weekly pace), the
   * next one that does without it.
   */
  const nextCard = Effect.fn('scheduler.nextCard')(function* (project: Project) {
    const held = claudeHeld(env) ?? (yield* quotaHeld(env.db, 'claude'))
    const pickable = yield* pickableCards(env.db, project.id, held ? 10_000 : 1)
    const card = held ? pickable.find((c) => !needsClaude(project, c)) : pickable[0]
    return { card, waiting: card === undefined && pickable.length > 0 ? held : null }
  })

  /**
   * Up to max cards, one at a time: how many ran, why the round stopped short of a card it had
   * (the directory is gone), and why cards were left waiting.
   */
  const runCards = Effect.fn('scheduler.runCards')(function* (project: Project) {
    let done = 0
    for (; done < project.max_cards_per_run; done++) {
      if (stopping || (yield* getSettings(env.db)).paused) break
      const fresh = yield* getProject(env.db, project.id)
      if (!runnable(fresh)) break
      const { card, waiting } = yield* nextCard(fresh)
      if (!card) return { done, skipped: null, waiting }
      const outcome = yield* runCard(env, fresh, card.id)
      // Stop put the card back in todo: going on would pick it up again at once
      if (outcome.errorKind === 'stopped') return { done: done + 1, skipped: null, waiting: null }
      if (outcome.skipped && outcome.skipped !== 'claimed by someone else')
        return { done, skipped: outcome.skipped, waiting: null }
    }
    return { done, skipped: null, waiting: null }
  })

  /** What the round says of itself on the board and in the calendar. */
  const checkResult = (done: number, skipped: string | null, waiting: string | null) => {
    const ran = done === 0 ? 'no cards' : `ran ${String(done)} card${done === 1 ? '' : 's'}`
    if (waiting) return `${ran}; cards wait: ${waiting}`
    if (!skipped) return ran
    return done === 0 ? `skipped: ${skipped}` : `${ran}, then skipped: ${skipped}`
  }

  /**
   * Schedules run on their own time, whether the project's worker is on or not: they need only a
   * directory, and the project neither archived nor paused.
   */
  const schedulable = (project: Project) => !project.paused_reason && !project.archived

  /** Only the schedules that are due; and the cards a playbook schedule just opened. */
  const scheduleRound = Effect.fn('scheduler.scheduleRound')(function* (projectId: number) {
    const settings = yield* getSettings(env.db)
    const project = yield* getProject(env.db, projectId)
    if (settings.paused || !schedulable(project)) return
    const opened = yield* runSchedules(project)
    if (opened && runnable(project)) yield* runCards(project)
  })

  /** One round of a project: stale sweep, its due schedules, then up to max cards. */
  const round = Effect.fn('scheduler.round')(function* (projectId: number) {
    const settings = yield* getSettings(env.db)
    const project = yield* getProject(env.db, projectId)
    if (settings.paused || !runnable(project)) return
    yield* sweepStale(project.id)
    yield* runSchedules(project)
    const outcome = yield* runCards(project)
    const result = checkResult(outcome.done, outcome.skipped, outcome.waiting)
    // said once, not every round it stays so
    if (outcome.skipped && result !== project.last_check_result)
      yield* addAlert(env.db, {
        level: 'warning',
        project_id: project.id,
        message: `${project.name}: round skipped: ${outcome.skipped}`,
      })
    yield* tryDb('scheduler.round', () =>
      env.db
        .update(projects)
        .set({
          last_checked_at: new Date(),
          last_check_result: result,
          next_run_at: nextRunAt(project),
        })
        .where(eq(projects.id, project.id)),
    )
  })

  /**
   * Schedules of a project's round that are due: a playbook opens a card, an agent runs. Whether a
   * playbook opened a card the round should run.
   */
  const dueSchedule = Effect.fn('scheduler.dueSchedule')(function* (id: number, project: Project) {
    const [row] = yield* tryDb('scheduler.dueSchedule', () =>
      env.db
        .select()
        .from(schedules)
        .where(and(eq(schedules.id, id), inRound)),
    )
    if (!row?.enabled || (row.next_run_at && row.next_run_at > new Date())) return null
    return project.repo_path || row.create_card ? row : null
  })
  const runSchedules = Effect.fn('scheduler.runSchedules')(function* (project: Project) {
    const due = yield* tryDb('scheduler.dueSchedules', () =>
      env.db
        .select()
        .from(schedules)
        .where(
          and(
            eq(schedules.project_id, project.id),
            eq(schedules.enabled, true),
            inRound,
            or(isNull(schedules.next_run_at), lte(schedules.next_run_at, new Date())),
          ),
        )
        // the one due longest first: which goes first is never left to chance
        .orderBy(sql`${schedules.next_run_at} asc nulls first`, asc(schedules.id)),
    )
    let opened = false
    if (due.length === 0) return opened
    for (const candidate of due) {
      if (stopping || (yield* getSettings(env.db)).paused) return opened
      const fresh = yield* getProject(env.db, project.id)
      if (!schedulable(fresh)) return opened
      const schedule = yield* dueSchedule(candidate.id, fresh)
      if (!schedule) continue
      const started = new Date()
      if (yield* skipMissed(env.db, schedule, started)) continue
      if (schedule.create_card) {
        yield* recurringCard(env.db, schedule.id, started)
        continue
      }
      // the next time first: a run that takes long does not make the next tick start it again
      yield* tryDb('scheduler.advanceSchedule', () =>
        env.db
          .update(schedules)
          .set({
            last_run_at: started,
            next_run_at: nextScheduleRun(schedule, started, schedule.next_run_at),
          })
          .where(eq(schedules.id, schedule.id)),
      )
      const done = yield* runSchedule(fresh, schedule)
      if (schedule.playbook && done.last_card_id !== null) opened = true
      yield* tryDb('scheduler.finishSchedule', () =>
        env.db.update(schedules).set(done).where(eq(schedules.id, schedule.id)),
      )
    }
    return opened
  })

  /** One schedule's time, by what it runs; what to write on its row after. */
  const runSchedule = Effect.fn('scheduler.runSchedule')(function* (
    project: Project,
    schedule: Schedule,
  ) {
    if (schedule.agent) {
      const outcome = yield* runAgentSchedule(env, project, schedule)
      return {
        last_card_id: schedule.last_card_id,
        last_run_id: outcome.run?.id ?? schedule.last_run_id,
        last_result: outcome.result,
      }
    }
    const cardId = yield* playbookCard(project, schedule)
    return {
      last_card_id: cardId,
      last_result: cardId === null ? 'no card' : `card #${String(cardId)}`,
    }
  })

  /** The card a schedule opened last, while it is still open. */
  const openCard = Effect.fn('scheduler.openCard')(function* (cardId: number | null) {
    if (cardId === null) return null
    const [card] = yield* tryDb('scheduler.openCard', () =>
      env.db.select().from(cards).where(eq(cards.id, cardId)),
    )
    return card && card.status !== 'done' && !card.archived ? card : null
  })

  /**
   * A playbook on a timer: a card tagged `playbook:<name>`, which this same round runs (schedules
   * go before cards). While the last one is still open, no second one.
   */
  const playbookCard = Effect.fn('scheduler.playbookCard')(function* (
    project: Project,
    schedule: Schedule,
  ) {
    const open = yield* openCard(schedule.last_card_id)
    if (open) return open.id
    const [created] = yield* createCards(env.db, [
      {
        project_id: project.id,
        // local time, as the app shows it ('sv-SE' writes 2026-11-25 23:51)
        title: `${schedule.name} (${new Date().toLocaleString('sv-SE').slice(0, 16)})`,
        body: `Opened by the schedule "${schedule.name}": run the playbook "${schedule.playbook ?? ''}".`,
        tags: [`${PLAYBOOK_TAG}${schedule.playbook ?? ''}`],
        priority: 1,
      },
    ])
    return created?.id ?? null
  })

  /**
   * A round that threw. A whole round did not get to set its next time: it is set here, or every
   * tick would run it again; and while it keeps failing the same way, the person is told once.
   */
  const roundFailed = Effect.fn('scheduler.roundFailed')(function* (
    projectId: number,
    full: boolean,
    error: unknown,
  ) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500)
    const result = `failed: ${message}`
    const [project] = yield* tryDb('scheduler.roundFailed', () =>
      env.db.select().from(projects).where(eq(projects.id, projectId)),
    )
    if (!full || project?.last_check_result !== result)
      yield* addAlert(env.db, {
        level: 'error',
        project_id: project ? projectId : null,
        message: `round failed: ${logged('running a round', causeOf(error) ?? Cause.die(error))}`,
      })
    if (full && project)
      yield* tryDb('scheduler.roundFailed', () =>
        env.db
          .update(projects)
          .set({
            last_checked_at: new Date(),
            last_check_result: result,
            next_run_at: nextRunAt(project),
          })
          .where(eq(projects.id, projectId)),
      )
  })

  /** The loop's own trouble (the database away): said on stderr, and the next tick tries again. */
  const loopError = (what: string) => (error: unknown) => {
    logFailure(what, causeOf(error) ?? Cause.die(error))
  }

  let pumping: Promise<void> | undefined
  const pump = () => {
    if (pumping || queue.length === 0) return
    pumping = (async () => {
      const settings = await runService(getSettings(env.db))
      while (!stopping && queue.length > 0 && active.size < Math.max(1, settings.concurrency)) {
        const index = queue.findIndex((id) => !active.has(id))
        if (index < 0) return
        const [projectId] = queue.splice(index, 1)
        if (projectId === undefined) return
        const full = fullRound.delete(projectId)
        scannedWhileBusy?.add(projectId)
        const job = (full ? runService(round(projectId)) : runService(scheduleRound(projectId)))
          .catch(async (error: unknown) => {
            if (started) retryAfter.set(projectId, Date.now() + RETRY_MS)
            await runService(roundFailed(projectId, full, error)).catch(
              loopError('recording a scheduler failure'),
            )
          })
          .finally(() => {
            active.delete(projectId)
            pump()
            wake()
          })
        active.set(projectId, job)
      }
    })()
      .catch((error: unknown) => {
        loopError('starting a round')(error)
        arm(Date.now() + RETRY_MS)
      })
      .finally(() => {
        pumping = undefined
      })
  }

  /** Projects queued for a whole round; the others in the queue run only their due schedules. */
  const fullRound = new Set<number>()

  const enqueue = (projectId: number, full = true) => {
    if (stopping || active.has(projectId)) return
    if (full) fullRound.add(projectId)
    if (!queue.includes(projectId)) queue.push(projectId)
  }

  const clearTimer = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
    wakeAt = Infinity
  }

  const arm = (at: number) => {
    if (!started || stopping || at >= wakeAt) return
    clearTimer()
    wakeAt = at
    timer = setTimeout(
      () => {
        clearTimer()
        void tick().catch(loopError('the scheduler scan'))
      },
      Math.max(0, at - Date.now()),
    )
  }

  const wake = () => {
    if (!started || stopping) return
    if (scanInFlight) pendingWake = true
    else arm(Date.now() + EVENT_BATCH_MS)
  }

  const scan = Effect.fn('scheduler.scan')(function* () {
    lastTick = new Date()
    const fallbackAt = lastTick.getTime() + RECONCILE_MS
    const settings = yield* getSettings(env.db)
    if (settings.paused || stopping) return fallbackAt

    // If a round completes during these reads, its finally block requests a fresh scan. A
    // deadline read while the project was still active must not requeue the completed round.
    const busy = new Set(active.keys())
    scannedWhileBusy = busy
    const [workerTimes, scheduleTimes] = yield* Effect.all(
      [
        tryDb('scheduler.workerTimes', () =>
          env.db
            .select({ id: projects.id, nextAt: projects.next_run_at })
            .from(projects)
            .where(
              and(
                eq(projects.worker_enabled, true),
                eq(projects.archived, false),
                isNull(projects.paused_reason),
                isNotNull(projects.repo_path),
              ),
            ),
        ),
        tryDb('scheduler.scheduleTimes', () =>
          env.db
            .select({
              id: schedules.project_id,
              // A null next run means due now, even if the project also has future schedules.
              nextAt: sql<Date | null>`case when bool_or(${schedules.next_run_at} is null)
            then null else min(${schedules.next_run_at}) end`.mapWith(schedules.next_run_at),
            })
            .from(schedules)
            .innerJoin(projects, eq(projects.id, schedules.project_id))
            .where(
              and(
                eq(schedules.enabled, true),
                inRound,
                eq(projects.archived, false),
                isNull(projects.paused_reason),
                or(isNotNull(schedules.create_card), ne(projects.repo_path, '')),
              ),
            )
            .groupBy(schedules.project_id),
        ),
      ],
      { concurrency: 'unbounded' },
    )
    const jobsWake = yield* startDueJobs()

    const now = Date.now()
    let nextWake = Math.min(fallbackAt, jobsWake)
    for (const [id, at] of retryAfter) {
      if (at <= now) retryAfter.delete(id)
    }
    // Consider whole rounds before schedule-only rounds so both due at once share one round.
    const consider = ({ id, nextAt }: { id: number; nextAt: Date | null }, full: boolean) => {
      if (busy.has(id)) return
      const at = Math.max(nextAt?.getTime() ?? now, retryAfter.get(id) ?? now)
      if (at <= now) enqueue(id, full)
      // Work queued for capacity is woken by pump() when a running project finishes.
      else if (at > now && !queue.includes(id)) nextWake = Math.min(nextWake, at)
    }
    for (const row of workerTimes) consider(row, true)
    for (const row of scheduleTimes) consider(row, false)
    pump()
    return nextWake
  })

  /** One job's time, from the claim on; its end wakes the scan (a queued time, or one past the cap). */
  const startJob = Effect.fn('scheduler.startJob')(function* (
    project: { id: number; name: string; repo_path: string | null },
    schedule: Schedule,
  ) {
    const started = new Date()
    if (!(yield* claimJob(env, schedule, started))) return
    byProject.set(project.id, (byProject.get(project.id) ?? 0) + 1)
    going.set(schedule.id, (going.get(schedule.id) ?? 0) + 1)
    const job: Promise<void> = runService(runJob(env, jobs, project, schedule, started, finished))
      .catch(async (error: unknown) => {
        const message = logged('starting a job', causeOf(error) ?? Cause.die(error))
        await env.db
          .update(schedules)
          .set({ last_result: `failed: ${message}` })
          .where(and(eq(schedules.id, schedule.id), eq(schedules.last_result, JOB_RUNNING)))
          .catch(loopError('recording a scheduler failure'))
        await runService(
          addAlert(env.db, {
            level: 'error',
            project_id: project.id,
            message: `${schedule.name}: ${message}`,
          }),
        ).catch(loopError('recording a scheduler failure'))
      })
      .finally(() => {
        const left = (going.get(schedule.id) ?? 1) - 1
        if (left > 0) going.set(schedule.id, left)
        else going.delete(schedule.id)
        const count = (byProject.get(project.id) ?? 1) - 1
        if (count) byProject.set(project.id, count)
        else byProject.delete(project.id)
        jobsInFlight.delete(job)
        wake()
      })
    jobsInFlight.add(job)
  })

  /**
   * Starts the commands and URL checks that are due, each on its own; when the next one is due.
   * One still going when its time comes again is skipped, waits for the end, or runs beside it,
   * as the job says (`overlap`).
   */
  const dispatchJob = Effect.fn('scheduler.dispatchJob')(function* (
    schedule: Schedule,
    project: Pick<Project, 'id' | 'repo_path' | 'name' | 'job_limit'>,
  ) {
    if (stopping) return
    const running = going.get(schedule.id) ?? 0
    if (running > 0 && schedule.overlap === 'queue') return
    if (running > 0 && schedule.overlap === 'skip') yield* skipJob(env, schedule)
    else if (jobsInFlight.size < MAX_JOBS && (byProject.get(project.id) ?? 0) < project.job_limit)
      yield* startJob(project, schedule)
  })
  const startDueJobs = Effect.fn('scheduler.startDueJobs')(function* () {
    const rows = yield* tryDb('scheduler.jobTimes', () =>
      env.db
        .select({
          schedule: schedules,
          project: {
            id: projects.id,
            name: projects.name,
            repo_path: projects.repo_path,
            job_limit: projects.job_limit,
          },
        })
        .from(schedules)
        .innerJoin(projects, eq(projects.id, schedules.project_id))
        .where(
          and(
            eq(schedules.enabled, true),
            or(isNotNull(schedules.command), isNotNull(schedules.url)),
            eq(projects.archived, false),
            isNull(projects.paused_reason),
            // a command runs in the project's directory; a URL check needs none
            or(isNotNull(schedules.url), ne(projects.repo_path, '')),
          ),
        )
        .orderBy(sql`${schedules.next_run_at} asc nulls first`, asc(schedules.id)),
    )
    const now = Date.now()
    let nextWake = Infinity
    for (const { schedule, project } of rows) {
      if (stopping) break
      const at = schedule.next_run_at?.getTime() ?? now
      if (at > now) {
        nextWake = Math.min(nextWake, at)
        continue
      }
      if ((yield* getSettings(env.db)).paused) break
      if (yield* skipMissed(env.db, schedule, new Date())) continue
      yield* dispatchJob(schedule, project)
    }
    return nextWake
  })

  const tick = () => {
    if (scanInFlight) return scanInFlight
    if (stopping) return Promise.resolve()
    clearTimer()
    let nextWake = Date.now() + RETRY_MS
    scanInFlight = runService(scan())
      .then((at) => {
        nextWake = at
      })
      .finally(() => {
        scannedWhileBusy = undefined
        scanInFlight = undefined
        arm(pendingWake ? Math.min(nextWake, Date.now() + EVENT_BATCH_MS) : nextWake)
        pendingWake = false
      })
    return scanInFlight
  }

  /**
   * Once a day: what the retention lengths have passed goes, and orphan files. A pass that could
   * not finish says so (the calendar, and an alert): the next one is a day away, and data that
   * was to go is still there.
   */
  let housekept: { at: Date; error: string | null } | null = null
  const housekeeping = Effect.fn('scheduler.housekeeping')(function* () {
    const at = new Date()
    const exit = yield* Effect.exit(cleanUp(env.db, env.dataDir))
    if (exit._tag === 'Success') {
      housekept = { at, error: null }
      return
    }
    const message = logged('housekeeping', exit.cause)
    housekept = { at, error: message }
    yield* addAlert(env.db, { level: 'warning', message })
  })
  let housekeepingTimer: ReturnType<typeof setInterval> | undefined
  let housekeepingInFlight: Promise<void> | undefined
  const runHousekeeping = () => {
    if (stopping || housekeepingInFlight) return
    housekeepingInFlight = runService(housekeeping().pipe(orLog('recording housekeeping'))).finally(
      () => {
        housekeepingInFlight = undefined
      },
    )
  }

  /**
   * On boot: runs that died with the last process go stale and their cards back to todo, and a
   * Claude window the last runs spent holds Claude again until it resets. (A sign-in hold is not
   * kept: a restart often follows signing in again.)
   */
  const start = Effect.fn('scheduler.start')(function* () {
    if (started) return
    stopping = false
    env.stopping = false
    const until = resumeAt((yield* claudeLimits(env.db)).windows)
    if (until !== null) env.claude.hold = { until, reason: 'Claude usage limit reached' }
    // a command that was going when the last process stopped: its time stays, as stale
    yield* tryDb('scheduler.staleRuns', () =>
      env.db
        .update(scheduleRuns)
        .set({ status: 'stale', ended_at: new Date() })
        .where(eq(scheduleRuns.status, 'running')),
    )
    yield* tryDb('scheduler.staleSchedules', () =>
      env.db
        .update(schedules)
        .set({ last_result: 'stale' })
        .where(eq(schedules.last_result, JOB_RUNNING)),
    )
    yield* markInterruptedRuns(env.db)
    // Including agent runs with no direct card and crashes just after the run ended.
    const orphaned = yield* tryDb('scheduler.orphanedCards', () =>
      env.db
        .selectDistinct({ id: cards.claimed_by_run })
        .from(cards)
        .where(and(isNotNull(cards.claimed_by_run), eq(cards.status, 'doing'))),
    )
    for (const { id } of orphaned) if (id !== null) yield* releaseRunClaims(env.db, id)
    started = true
    unlisten = listenForChanges?.(wake)
    housekeepingTimer = setInterval(runHousekeeping, HOUSEKEEPING_MINUTES * 60_000)
    void tick().catch(loopError('the scheduler scan'))
    runHousekeeping()
  })

  return {
    start: () => runService(start()),
    stop: async () => {
      stopping = true
      env.stopping = true
      started = false
      const unsubscribe = unlisten?.()
      unlisten = undefined
      clearTimer()
      if (housekeepingTimer) clearInterval(housekeepingTimer)
      queue.length = 0
      fullRound.clear()
      for (const handle of env.handles.values()) haltRun(handle, 'shutdown')
      // a command left going would outlive this process, in a process group of its own
      for (const job of jobs.values()) job.stop()
      const hard = setTimeout(() => {
        for (const job of jobs.values()) job.kill()
      }, JOB_STOP_MS)
      await Promise.allSettled([
        unsubscribe,
        scanInFlight,
        pumping,
        housekeepingInFlight,
        ...active.values(),
        ...jobsInFlight,
      ])
      // the scan that was in flight may have claimed one more: it does not run, and says so
      await Promise.allSettled(jobsInFlight)
      clearTimeout(hard)
      retryAfter.clear()
    },
    retryCard: Effect.fn('scheduler.retryCard')(function* (card: typeof cards.$inferSelect) {
      const project = yield* getProject(env.db, card.project_id)
      if (!runnable(project))
        return yield* conflict('UNAVAILABLE', 'Enable the project worker and check its directory')
      if (needsClaude(project, card) && (claudeHeld(env) ?? (yield* quotaHeld(env.db, 'claude'))))
        return yield* conflict('HELD', 'Claude is on hold')
      const settings = yield* getSettings(env.db)
      if (stopping || settings.paused) return yield* conflict('PAUSED', 'The worker is paused')
      if (
        active.has(project.id) ||
        queue.includes(project.id) ||
        active.size >= settings.concurrency
      )
        return yield* conflict('BUSY', 'The worker is busy, try again later')
      // Reserve capacity through the claim and the run. Only wait for the claim at the HTTP boundary.
      const ready = runService(prepareCard(env, project, card.id, true))
      scannedWhileBusy?.add(project.id)
      const job = ready
        .then(
          async (result) => {
            if (result.start) await runService(result.start()).catch(loopError('retrying a card'))
          },
          () => undefined,
        )
        .finally(() => {
          active.delete(project.id)
          pump()
          wake()
        })
      active.set(project.id, job)
      const result = yield* fromTask('claiming a card', () => ready)
      if (!result.start) return yield* conflict('UNAVAILABLE', result.skipped)
      return { ok: true }
    }),
    /** "Run now": a round for this project whatever its next_run_at says (still not when paused). */
    runNow: (projectId: number) => {
      // the person asks: try the agents again too
      env.claude.hold = null
      env.codex.hold = null
      enqueue(projectId)
      pump()
      // and its commands and URL checks that are due, which no round runs
      void tick().catch(loopError('the scheduler scan'))
    },
    /** Stop: SIGTERM, then SIGKILL after 10 s; the card goes back to todo. */
    stopRun: (runId: number) => {
      const handle = env.handles.get(runId)
      if (!handle) return false
      haltRun(handle, 'user')
      return true
    },
    /** Stop for a command or URL check: every time of that schedule going now. */
    jobTail: (id: number) => jobs.get(id)?.tail() ?? finalTails.get(id) ?? null,
    stopJob: (id: number) => {
      const job = jobs.get(id)
      job?.stop()
      return !!job
    },
    stopAll: () => {
      for (const handle of env.handles.values()) haltRun(handle, 'user')
      for (const job of jobs.values()) job.stop()
      return { stopped: env.handles.size + jobs.size }
    },
    stopSchedule: (scheduleId: number) => {
      const mine = [...jobs.values()].filter((job) => job.scheduleId === scheduleId)
      for (const job of mine) job.stop()
      return mine.length > 0
    },
    tick,
    /** Resolves when every round in flight (and queued) has ended. For tests. */
    idle: async () => {
      while (scanInFlight || active.size > 0 || queue.length > 0 || jobsInFlight.size > 0)
        await Promise.allSettled([scanInFlight, ...active.values(), ...jobsInFlight, Bun.sleep(20)])
    },
    status: Effect.fn('scheduler.status')(function* () {
      const running = yield* tryDb('scheduler.status', () =>
        env.db
          .select({ run_id: runs.id, project_id: runs.project_id, card_id: runs.card_id })
          .from(runs)
          .where(eq(runs.status, 'running')),
      )
      return {
        running,
        queued: [...queue],
        last_tick: lastTick?.toISOString() ?? null,
        housekeeping_at: housekept?.at.toISOString() ?? null,
        housekeeping_error: housekept?.error ?? null,
      } satisfies SchedulerStatus
    }),
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
