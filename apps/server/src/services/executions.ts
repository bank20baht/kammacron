import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Executor } from '../db'
import { cards, runs, schedules, scheduleRuns } from '../db/schema'
import { notFound } from './errors'

type Filter = {
  project_id?: number | undefined
  schedule_id?: number | undefined
  failed?: boolean | undefined
  limit?: number | undefined
}
export const executions = async (db: Executor, q: Filter) => {
  const limit = q.limit ?? 50
  const [agents, jobs] = await Promise.all([
    db
      .select({
        id: runs.id,
        agent: runs.agent,
        project_id: runs.project_id,
        schedule_id: runs.schedule_id,
        card_id: runs.card_id,
        title: cards.title,
        name: schedules.name,
        status: runs.status,
        started_at: runs.started_at,
        ended_at: runs.ended_at,
      })
      .from(runs)
      .leftJoin(cards, eq(cards.id, runs.card_id))
      .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
      .where(
        and(
          q.project_id === undefined ? undefined : eq(runs.project_id, q.project_id),
          q.schedule_id === undefined ? undefined : eq(runs.schedule_id, q.schedule_id),
          q.failed ? inArray(runs.status, ['failed', 'stale']) : undefined,
        ),
      )
      .orderBy(desc(runs.started_at), desc(runs.id))
      .limit(limit),
    db
      .select({
        id: scheduleRuns.id,
        project_id: scheduleRuns.project_id,
        schedule_id: scheduleRuns.schedule_id,
        name: schedules.name,
        url: schedules.url,
        template: schedules.create_card,
        status: scheduleRuns.status,
        started_at: scheduleRuns.started_at,
        ended_at: scheduleRuns.ended_at,
      })
      .from(scheduleRuns)
      .innerJoin(schedules, eq(schedules.id, scheduleRuns.schedule_id))
      .where(
        and(
          q.project_id === undefined ? undefined : eq(scheduleRuns.project_id, q.project_id),
          q.schedule_id === undefined ? undefined : eq(scheduleRuns.schedule_id, q.schedule_id),
          q.failed ? inArray(scheduleRuns.status, ['failed', 'timed_out', 'stale']) : undefined,
        ),
      )
      .orderBy(desc(scheduleRuns.started_at), desc(scheduleRuns.id))
      .limit(limit),
  ])
  return [
    ...agents.map(({ title, name, agent, ...r }) => ({
      ...r,
      id: String(r.id),
      name: title ?? name,
      kind: r.card_id === null ? agent : 'playbook',
    })),
    ...jobs.map(({ url, template, ...r }) => ({
      ...r,
      id: 'job-' + String(r.id),
      card_id: null,
      kind: template ? 'card' : url ? 'url' : 'command',
    })),
  ]
    .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())
    .slice(0, limit)
}

export const jobById = async (db: Executor, id: number) => {
  const [row] = await db.select().from(scheduleRuns).where(eq(scheduleRuns.id, id))
  if (!row) throw notFound('job', id)
  return row
}
