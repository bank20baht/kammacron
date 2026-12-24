import { runService } from '../src/effect/run'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'

import {
  alerts,
  attachments,
  cards,
  projects,
  runs,
  schedules,
  settings,
  type PlaybookStep,
} from '../src/db/schema'
import { listAlerts } from '../src/services/alerts'
import { getCard, type Card } from '../src/services/cards'
import { getProject } from '../src/services/projects'
import { getRunWithEvents } from '../src/services/runs'
import { exec } from '../src/worker/git'
import type { HaltedBy } from '../src/worker/env'
import { runCard } from '../src/worker/runner'
import { createScheduler } from '../src/worker/scheduler'
import { must, testApp, type TestApp } from './helpers'

const FAKE = join(import.meta.dir, 'fixtures', 'fake-claude.ts')
let t: TestApp
let server: { stop: () => unknown; port: number }
let root: string
let remote: string
let repo: string
let projectId: number

const git = async (cwd: string, ...args: string[]) => {
  const r = await runService(
    exec(['git', ...args], {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@x',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@x',
      },
    }),
  )
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const remoteHas = async (ref: string, file: string) =>
  (
    await runService(
      exec(['git', '--git-dir', remote, 'cat-file', '-e', `${ref}:${file}`], { cwd: root }),
    )
  ).code === 0

beforeAll(() => {
  process.env['KAMMACRON_PASS_ENV'] = 'FAKE_SCENARIO,FAKE_RESETS_AT'
})
afterAll(() => {
  delete process.env['KAMMACRON_PASS_ENV']
  delete process.env['FAKE_SCENARIO']
  delete process.env['FAKE_RESETS_AT']
})

beforeEach(async () => {
  const port = { value: 0 }
  t = await testApp({ claudeBin: FAKE, serverUrl: () => `http://127.0.0.1:${String(port.value)}` })
  const listening = t.app.listen({ hostname: '127.0.0.1', port: 0 })
  port.value = must(listening.server).port ?? 0
  server = { stop: () => listening.stop(), port: port.value }

  root = await mkdtemp(join(tmpdir(), 'kammacron-git-'))
  remote = join(root, 'remote.git')
  repo = join(root, 'repo')
  await git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(root, 'clone', '-q', remote, repo)
  await Bun.write(join(repo, 'README.md'), '# demo\n')
  await git(repo, 'add', 'README.md')
  await git(repo, 'commit', '-qm', 'init')
  await git(repo, 'push', '-q', 'origin', 'main')
  await git(repo, 'remote', 'set-head', 'origin', '--auto')

  const project = await t.json<{ id: number }>('POST', '/api/projects', {
    slug: 'demo',
    name: 'Demo',
    repo_path: repo,
    worker_enabled: true,
  })
  projectId = project.id
})

afterEach(async () => {
  await server.stop()
  await t.close()
  await rm(root, { recursive: true, force: true })
})

const newCard = async (title = 'fix it', tags = ['auto-pilot']) => {
  const [card] = await t.json<Card[]>('POST', '/api/cards/batch', {
    cards: [{ project_id: projectId, title, tags }],
  })
  return must(card)
}

const run = async (scenario: string, cardId: number) => {
  process.env['FAKE_SCENARIO'] = scenario
  return runService(
    runCard(t.ctx.worker, await runService(getProject(t.ctx.db, projectId)), cardId),
  )
}

/** Waits until a run's step has a process to stop. */
const stepGoing = async () => {
  while (![...t.ctx.worker.handles.values()].some((h) => h.stop)) await Bun.sleep(10)
}

/** Asks the next run to stop at the moment its first step has ended, before the second starts. */
const haltAfterFirstStep = (by: HaltedBy) => {
  const { handles } = t.ctx.worker
  const set = handles.set.bind(handles)
  handles.set = (id, entry) => {
    let { stop } = entry
    Object.defineProperty(entry, 'stop', {
      get: () => stop,
      set: (next: typeof stop) => {
        stop = next
        if (next === null) entry.halted ??= by
      },
    })
    return set(id, entry)
  }
}

const playbook = (steps: PlaybookStep[], others: Record<string, PlaybookStep[]> = {}) =>
  t.ctx.db
    .update(projects)
    .set({
      playbooks: [
        { name: 'default', steps },
        ...Object.entries(others).map(([name, s]) => ({ name, steps: s })),
      ],
    })
    .where(eq(projects.id, projectId))

const stepsOf = async (runId: number) =>
  (await runService(getRunWithEvents(t.ctx.db, runId))).steps.map((s) => [s.name, s.status])

describe('the default playbook: one Claude step', () => {
  test('Claude does the work its own way (here: commit and push); the card is done', async () => {
    const card = await newCard()
    const { run: r } = await run('push', card.id)
    const done = await runService(getCard(t.ctx.db, card.id))
    expect(done.status).toBe('done')
    expect(must(r).status).toBe('succeeded')
    expect(await remoteHas('main', 'fixed.txt')).toBe(true)
    expect(done.comments.map((c) => [c.author, c.run_id])).toEqual([['claude-worker', must(r).id]])
    const withEvents = await runService(getRunWithEvents(t.ctx.db, must(r).id))
    expect(withEvents.events.map((e) => e.type)).toContain('tool_use')
    expect(withEvents.summary).toBe(`DONE card=#${String(card.id)}`)
    expect(withEvents.steps.map((s) => [s.kind, s.status])).toEqual([['claude', 'succeeded']])
  })

  test('the directory is left as it is: no branch made, uncommitted work untouched', async () => {
    await Bun.write(join(repo, 'README.md'), '# mine, half done\n')
    const card = await newCard()
    const { run: r } = await run('done', card.id)
    expect(must(r).status).toBe('succeeded')
    expect(await Bun.file(join(repo, 'README.md')).text()).toBe('# mine, half done\n')
    expect(await git(repo, 'branch', '--format=%(refname:short)')).toBe('main')
    expect(await Bun.file(join(repo, '.kammacron')).exists()).toBe(false)
  })

  test('Claude hands the card to a person: review, and the run says so', async () => {
    const card = await newCard()
    const { run: r } = await run('review', card.id)
    const after = await runService(getCard(t.ctx.db, card.id))
    expect([after.status, after.review_reason]).toEqual(['review', 'needs a person'])
    expect(must(r).status).toBe('review')
  })

  test('a run that ends without moving the card sends it to review', async () => {
    const card = await newCard()
    const { run: r } = await run('silent', card.id)
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('review')
    expect(after.review_reason).toContain('without moving the card')
    expect(must(r).status).toBe('failed')
  })

  test('not signed in: the card goes back untouched, nothing else is paused', async () => {
    const card = await newCard()
    const { run: r } = await run('auth', card.id)
    expect(must(r).error_kind).toBe('auth')
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
    expect((await runService(getCard(t.ctx.db, card.id))).stale_count).toBe(0)
    const [row] = await t.ctx.db.select().from(settings)
    expect(must(row).paused).toBe(false)
    expect((await runService(listAlerts(t.ctx.db))).map((a) => a.level)).toEqual(['error'])
  })

  test('while Claude cannot run, command cards still do, and the person is told once', async () => {
    await playbook([{ kind: 'claude', name: 'Claude' }], {
      shell: [{ kind: 'run', name: 'Shell', command: 'true' }],
    })
    const told: string[] = []
    t.ctx.worker.notify = (title) => {
      told.push(title)
      return Promise.resolve()
    }
    const forClaude = await newCard('for claude', ['auto-pilot'])
    const forShell = await newCard('for shell', ['playbook:shell'])
    process.env['FAKE_SCENARIO'] = 'auth'
    const scheduler = createScheduler(t.ctx.worker)
    scheduler.runNow(projectId)
    await scheduler.idle()
    expect((await runService(getCard(t.ctx.db, forShell.id))).status).toBe('done')
    expect((await runService(getCard(t.ctx.db, forClaude.id))).status).toBe('todo')

    // the next round on its own leaves the Claude card where it is
    await t.ctx.db.update(projects).set({ next_run_at: null })
    await scheduler.tick()
    await scheduler.idle()
    expect((await runService(getCard(t.ctx.db, forClaude.id))).last_run?.id).toBe(1)
    expect((await runService(getProject(t.ctx.db, projectId))).last_check_result).toContain(
      'Claude is not signed in',
    )

    // Run now tries again, without telling the person again
    scheduler.runNow(projectId)
    await scheduler.idle()
    expect(told).toEqual(['kammacron: Claude is not signed in'])
  })

  test('a usage limit holds Claude for an hour without counting against the card', async () => {
    const card = await newCard()
    await run('rate', card.id)
    const back = await runService(getCard(t.ctx.db, card.id))
    expect(back.status).toBe('todo')
    expect(back.stale_count).toBe(0)
    expect(must(t.ctx.worker.claude.hold).until).toBeGreaterThan(Date.now() + 55 * 60_000)
    // where it stopped, for the run that goes on with the card
    const note = must(back.comments.at(-1)).body
    expect(note).toContain('**Handover:** Claude stopped before it finished (its usage limit')
    expect(note).toContain('The directory has no change from this run.')
    expect(note).toContain(`Its last words: working on #${String(card.id)} (rate)`)
  })

  test('a limit said only in words holds Claude until the time it names', async () => {
    const card = await newCard()
    await run('limit-words', card.id)
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
    const three = new Date()
    three.setHours(3, 0, 0, 0)
    if (three.getTime() <= Date.now()) three.setDate(three.getDate() + 1)
    expect(must(t.ctx.worker.claude.hold).until).toBe(three.getTime())
  })

  test('a stream that says its windows are rejected is a usage limit', async () => {
    const card = await newCard()
    await run('rejected', card.id)
    const back = await runService(getCard(t.ctx.db, card.id))
    expect(back.status).toBe('todo')
    expect(back.last_run?.error_kind).toBe('rate_limit')
    expect(must(t.ctx.worker.claude.hold).reason).toBe('Claude usage limit reached')
  })

  test('a window used up holds Claude until it resets, and the person is told when', async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3 * 60 * 60
    process.env['FAKE_RESETS_AT'] = String(resetsAt)
    const card = await newCard()
    await run('rate-spent', card.id)
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
    expect(must(t.ctx.worker.claude.hold).until).toBe(resetsAt * 1000)
    // the limits bar says until when
    const limits = await t.json<{ claude_hold: { until: number } | null }>('GET', '/api/limits')
    expect(limits.claude_hold?.until).toBe(resetsAt * 1000)
    const when = new Date(resetsAt * 1000).toLocaleString('sv-SE').slice(0, 16)
    expect((await runService(listAlerts(t.ctx.db))).map((a) => a.message)).toEqual([
      `Demo: Claude usage limit reached; cards that need it try again at ${when}`,
    ])
  })

  test('past the weekly pace, Claude cards wait in todo, not counted', async () => {
    const DAY = 24 * 60 * 60_000
    await t.ctx.db
      .update(settings)
      .set({
        quota: { claude: { enabled: true, weekly_target: 0.7 } },
        // a window that began yesterday: two sevenths of 70% allowed by now
        claude_limits: {
          windows: [
            {
              key: 'seven_day',
              minutes: 7 * 24 * 60,
              used: 0.6,
              resets_at: new Date(Date.now() + 6 * DAY - 60_000).toISOString(),
            },
          ],
          run_id: null,
          at: new Date().toISOString(),
        },
      })
      .where(eq(settings.id, 1))
    const card = await newCard()
    process.env['FAKE_SCENARIO'] = 'push'
    const scheduler = createScheduler(t.ctx.worker)
    scheduler.runNow(projectId)
    await scheduler.idle()
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('todo')
    expect(after.stale_count).toBe(0)
    expect(after.last_run).toBeNull()
    expect((await runService(getProject(t.ctx.db, projectId))).last_check_result).toContain(
      'claude weekly pace: 60% used, 20% allowed',
    )
  })

  test('stop: the process is killed and the card returns to todo, counted', async () => {
    const card = await newCard()
    const scheduler = createScheduler(t.ctx.worker)
    process.env['FAKE_SCENARIO'] = 'sleep'
    const pending = runService(
      runCard(t.ctx.worker, await runService(getProject(t.ctx.db, projectId)), card.id),
    )
    await stepGoing()
    const [runId] = [...t.ctx.worker.handles.keys()]
    expect(scheduler.stopRun(must(runId))).toBe(true)
    const { run: r } = await pending
    expect(must(r).status).toBe('stopped')
    const after = await runService(getCard(t.ctx.db, card.id))
    expect([after.status, after.stale_count]).toEqual(['todo', 1])
  })

  test('a directory that is gone: the round skips, the card is not claimed', async () => {
    await t.ctx.db
      .update(projects)
      .set({ repo_path: join(root, 'nope') })
      .where(eq(projects.id, projectId))
    const card = await newCard()
    const outcome = await run('done', card.id)
    expect(outcome.run).toBeNull()
    expect(outcome.skipped).toContain('does not exist')
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
  })
})

describe('a playbook of steps', () => {
  test('run steps around Claude: in the directory, with the card in the environment', async () => {
    await playbook([
      {
        kind: 'run',
        name: 'Read the card',
        command: 'echo "$KAMMACRON_CARD_TITLE"; head -1 "$KAMMACRON_CARD_FILE"',
      },
      { kind: 'claude', name: 'Claude' },
      { kind: 'run', name: 'Where', command: 'pwd' },
    ])
    const card = await newCard('ship the thing')
    const { run: r } = await run('done', card.id)
    expect(must(r).status).toBe('succeeded')
    const steps = (await runService(getRunWithEvents(t.ctx.db, must(r).id))).steps
    expect(steps.map((s) => [s.name, s.status, s.exit_code])).toEqual([
      ['Read the card', 'succeeded', 0],
      ['Claude', 'succeeded', null],
      ['Where', 'succeeded', 0],
    ])
    expect(steps[0]?.output).toBe(`ship the thing\n# #${String(card.id)} ship the thing\n`)
    expect(steps[2]?.output?.trim()).toEndWith('repo')
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('done')
    // the run's folder (card file, attachments) is gone afterwards
    expect(await Bun.file(join(t.dataDir, 'runs', String(must(r).id), 'card.md')).exists()).toBe(
      false,
    )
  })

  test('without a Claude step: the commands alone, and the card is done when they pass', async () => {
    await playbook([{ kind: 'run', name: 'Test', command: 'true' }])
    const card = await newCard()
    const { run: r } = await run('sleep', card.id)
    expect(must(r).status).toBe('succeeded')
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('done')
    expect(after.comments.at(-1)?.body).toContain('The playbook passed: Test')
  })

  test('a step that fails stops the playbook: review, its output in a comment, the rest skipped', async () => {
    await playbook([
      { kind: 'claude', name: 'Claude' },
      { kind: 'run', name: 'Test', command: 'echo "2 tests failed" >&2; exit 3' },
      { kind: 'run', name: 'Deploy', command: 'touch deployed' },
    ])
    const card = await newCard()
    const { run: r } = await run('done', card.id)
    expect(must(r).status).toBe('failed')
    expect(must(r).error).toBe('step "Test" failed: exit 3')
    expect(await stepsOf(must(r).id)).toEqual([
      ['Claude', 'succeeded'],
      ['Test', 'failed'],
      ['Deploy', 'skipped'],
    ])
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('review')
    expect(after.review_reason).toBe('step "Test" failed: exit 3')
    expect(after.comments.at(-1)?.body).toContain('2 tests failed')
    expect(await Bun.file(join(repo, 'deployed')).exists()).toBe(false)
  })

  test('continue_on_error: a failing step is noted and the playbook goes on', async () => {
    await playbook([
      { kind: 'run', name: 'Lint', command: 'exit 1', continue_on_error: true },
      { kind: 'run', name: 'Deploy', command: 'touch deployed' },
    ])
    const card = await newCard()
    const { run: r } = await run('done', card.id)
    expect(must(r).status).toBe('succeeded')
    expect(await Bun.file(join(repo, 'deployed')).exists()).toBe(true)
  })

  test('when Claude hands the card over, the later steps wait', async () => {
    await playbook([
      { kind: 'claude', name: 'Claude' },
      { kind: 'run', name: 'Deploy', command: 'touch deployed' },
    ])
    const card = await newCard()
    const { run: r } = await run('review', card.id)
    expect(must(r).status).toBe('review')
    expect(await stepsOf(must(r).id)).toEqual([
      ['Claude', 'succeeded'],
      ['Deploy', 'skipped'],
    ])
    expect(await Bun.file(join(repo, 'deployed')).exists()).toBe(false)
  })

  test('stop reaches a run step too, and what it started', async () => {
    await playbook([{ kind: 'run', name: 'Long', command: 'sleep 30; touch late' }])
    const card = await newCard()
    const scheduler = createScheduler(t.ctx.worker)
    const started = Date.now()
    const pending = run('done', card.id)
    await stepGoing()
    expect(scheduler.stopRun(must([...t.ctx.worker.handles.keys()][0]))).toBe(true)
    const { run: r } = await pending
    expect(Date.now() - started).toBeLessThan(5000)
    expect(must(r).status).toBe('stopped')
    expect(await stepsOf(must(r).id)).toEqual([['Long', 'stopped']])
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
  })

  test('kammacron stopping is not counted against the card, however often', async () => {
    await playbook([{ kind: 'run', name: 'Long', command: 'sleep 30' }])
    const card = await newCard()
    for (let time = 1; time <= 3; time++) {
      const scheduler = createScheduler(t.ctx.worker)
      await scheduler.start()
      scheduler.runNow(projectId)
      await stepGoing()
      await scheduler.stop()
      const after = await runService(getCard(t.ctx.db, card.id))
      expect([after.status, after.stale_count, after.claimed_by_run]).toEqual(['todo', 0, null])
      expect(must(after.last_run)).toMatchObject({
        status: 'stopped',
        error: 'kammacron stopped while it ran',
      })
    }
  })

  test('asked to stop between two steps, the next one does not start', async () => {
    await playbook([
      { kind: 'run', name: 'One', command: 'true' },
      { kind: 'run', name: 'Two', command: 'touch two' },
    ])
    haltAfterFirstStep('user')
    const card = await newCard()
    const outcome = await run('done', card.id)
    expect(outcome.errorKind).toBe('stopped') // the round ends here too
    expect(must(outcome.run).status).toBe('stopped')
    expect(await stepsOf(must(outcome.run).id)).toEqual([
      ['One', 'succeeded'],
      ['Two', 'skipped'],
    ])
    expect(await Bun.file(join(repo, 'two')).exists()).toBe(false)
    const after = await runService(getCard(t.ctx.db, card.id))
    expect([after.status, after.stale_count]).toEqual(['todo', 1])
    expect(t.ctx.worker.handles.size).toBe(0)
  })

  test('a card Claude called done goes to review when the steps after it never ran', async () => {
    await playbook([
      { kind: 'claude', name: 'Claude' },
      { kind: 'run', name: 'Deploy', command: 'touch deployed' },
    ])
    haltAfterFirstStep('shutdown')
    const card = await newCard()
    const { run: r } = await run('done', card.id)
    expect(await stepsOf(must(r).id)).toEqual([
      ['Claude', 'succeeded'],
      ['Deploy', 'skipped'],
    ])
    expect(await Bun.file(join(repo, 'deployed')).exists()).toBe(false)
    const after = await runService(getCard(t.ctx.db, card.id))
    expect([after.status, after.review_reason]).toEqual([
      'review',
      'kammacron stopped while it ran, before the rest of the playbook passed',
    ])
  })

  test('the Claude step is told the steps around it', async () => {
    const { workerRules } = await import('../src/worker/prompt')
    const steps: PlaybookStep[] = [
      { kind: 'claude', name: 'Claude' },
      { kind: 'run', name: 'Deploy', command: "ssh app './deploy.sh'" },
    ]
    const rules = workerRules({
      project: await runService(getProject(t.ctx.db, projectId)),
      cardId: 1,
      projectRules: null,
      attachmentsDir: null,
      steps,
      index: 0,
    })
    expect(rules).toContain('step 1 of 2')
    expect(rules).toContain("- Deploy: `ssh app './deploy.sh'`")
  })
})

describe('several playbooks', () => {
  test('a card runs the playbook its tag names, and default without one', async () => {
    await playbook([{ kind: 'run', name: 'Default', command: 'touch default-ran' }], {
      deploy: [{ kind: 'run', name: 'Deploy', command: 'touch deploy-ran' }],
    })
    const tagged = await newCard('ship it', ['playbook:deploy'])
    const plain = await newCard('fix it')
    await run('done', tagged.id)
    expect(await Bun.file(join(repo, 'deploy-ran')).exists()).toBe(true)
    expect(await Bun.file(join(repo, 'default-ran')).exists()).toBe(false)
    await run('done', plain.id)
    expect(await Bun.file(join(repo, 'default-ran')).exists()).toBe(true)
  })

  test('a card tagged with a playbook is picked without the claude tag', async () => {
    await playbook([{ kind: 'claude', name: 'Claude' }], {
      backup: [{ kind: 'run', name: 'Backup', command: 'touch backed-up' }],
    })
    await newCard('nightly backup', ['playbook:backup'])
    const scheduler = createScheduler(t.ctx.worker)
    scheduler.runNow(projectId)
    await scheduler.idle()
    expect(await Bun.file(join(repo, 'backed-up')).exists()).toBe(true)
  })

  test('a tag naming no playbook: nothing runs, the card goes to review saying so', async () => {
    const card = await newCard('x', ['playbook:nope'])
    const { run: r } = await run('done', card.id)
    expect(must(r).status).toBe('failed')
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('review')
    expect(after.review_reason).toContain('no playbook "nope"')
  })

  test('playbooks need unique names and a default', async () => {
    const steps = [{ kind: 'claude', name: 'Claude' }]
    const patch = (playbooks: unknown) =>
      t.call('PATCH', `/api/projects/${String(projectId)}`, { playbooks })
    expect((await patch([{ name: 'deploy', steps }])).status).toBe(422)
    expect(
      (
        await patch([
          { name: 'default', steps },
          { name: 'default', steps },
        ])
      ).status,
    ).toBe(422)
    expect((await patch([{ name: 'Bad Name', steps }])).status).toBe(422)
    expect(
      (
        await patch([
          { name: 'default', steps },
          { name: 'deploy', steps },
        ])
      ).status,
    ).toBe(200)
  })
})

describe('a schedule that runs a playbook', () => {
  test('opens a card the same round runs; no second card while it is open', async () => {
    await playbook([{ kind: 'claude', name: 'Claude' }], {
      report: [{ kind: 'run', name: 'Report', command: 'echo ran >> report.txt; exit 1' }],
    })
    await t.json('POST', `/api/projects/${String(projectId)}/schedules`, {
      name: 'Nightly report',
      playbook: 'report',
    })
    const scheduler = createScheduler(t.ctx.worker)
    scheduler.runNow(projectId)
    await scheduler.idle()
    const opened = await t.ctx.db.select().from(cards).where(eq(cards.project_id, projectId))
    expect(opened).toHaveLength(1)
    expect(opened[0]?.tags).toEqual(['playbook:report'])
    // the playbook failed: the card waits in review
    expect(opened[0]?.status).toBe('review')
    expect(await Bun.file(join(repo, 'report.txt')).text()).toBe('ran\n')
    // due again while that card is still open: no new card
    await t.ctx.db.update(schedules).set({ next_run_at: new Date(0) })
    scheduler.runNow(projectId)
    await scheduler.idle()
    expect(await t.ctx.db.select().from(cards).where(eq(cards.project_id, projectId))).toHaveLength(
      1,
    )
  })

  test('a schedule runs a command or a playbook of its project, not both, not neither', async () => {
    const url = `/api/projects/${String(projectId)}/schedules`
    expect((await t.call('POST', url, { name: 'x' })).status).toBe(422)
    expect(
      (await t.call('POST', url, { name: 'x', command: 'ls', playbook: 'default' })).status,
    ).toBe(422)
    expect((await t.call('POST', url, { name: 'x', playbook: 'nope' })).status).toBe(422)
    expect((await t.call('POST', url, { name: 'x', playbook: 'default' })).status).toBe(200)
  })
})

describe('approve', () => {
  test('a card in review is done; nothing is merged or pushed', async () => {
    const card = await newCard()
    await run('review', card.id)
    const approved = await t.json<{ status: string }>(
      'POST',
      `/api/cards/${String(card.id)}/approve`,
    )
    expect(approved.status).toBe('done')
  })
})

describe('the scheduler', () => {
  test('a round runs pickable cards up to the limit; with nothing to do it records the check without Claude', async () => {
    const scheduler = createScheduler(t.ctx.worker)
    process.env['FAKE_SCENARIO'] = 'push'
    await newCard('one')
    await newCard('two')
    scheduler.runNow(projectId)
    await scheduler.idle()
    const all = await t.ctx.db.select().from(cards).where(eq(cards.project_id, projectId))
    expect(all.map((c) => c.status)).toEqual(['done', 'done'])
    scheduler.runNow(projectId)
    await scheduler.idle()
    const project = await runService(getProject(t.ctx.db, projectId))
    expect(project.last_check_result).toBe('no cards')
    expect(must(project.next_run_at).getTime()).toBeGreaterThan(Date.now())
  })

  test('a round that skips says why, and alerts once while it stays so', async () => {
    await t.ctx.db
      .update(projects)
      .set({ repo_path: join(root, 'gone') })
      .where(eq(projects.id, projectId))
    await newCard()
    const scheduler = createScheduler(t.ctx.worker)
    for (let i = 0; i < 2; i++) {
      scheduler.runNow(projectId)
      await scheduler.idle()
    }
    const project = await runService(getProject(t.ctx.db, projectId))
    expect(project.last_check_result).toBe(
      `skipped: the directory ${join(root, 'gone')} does not exist`,
    )
    const skips = (await runService(listAlerts(t.ctx.db))).filter((a) =>
      a.message.includes('round skipped'),
    )
    expect(skips).toHaveLength(1)
  })
})

describe('when kammacron itself breaks', () => {
  test('a run that cannot be set up ends as failed saying why; the card goes back, counted', async () => {
    const card = await newCard()
    // a file the card lists whose bytes are gone
    await t.ctx.db.insert(attachments).values({
      card_id: card.id,
      sha256: 'f'.repeat(64),
      mime: 'image/png',
      size: 1,
      filename: 'gone.png',
      uploaded_by: 'user',
    })
    const outcome = await run('push', card.id)
    expect(outcome.run?.status).toBe('failed')
    expect(outcome.run?.error_kind).toBe('crash')
    expect(outcome.run?.error).toContain('the run broke')
    expect(outcome.run?.error).toMatch(/\(ref [0-9a-f]{8}\)$/)
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('todo')
    expect(after.stale_count).toBe(1)
    expect(t.ctx.worker.runTokens.size).toBe(0)
  })

  test('a round that throws waits for its next time, and alerts once while it stays so', async () => {
    // the run logs cannot be made: `logs` is a file
    await writeFile(join(t.dataDir, 'logs'), 'in the way')
    await newCard()
    const scheduler = createScheduler(t.ctx.worker)
    for (let i = 0; i < 3; i++) {
      scheduler.runNow(projectId)
      await scheduler.idle()
    }
    const project = await runService(getProject(t.ctx.db, projectId))
    expect(project.last_check_result).toStartWith('failed: ')
    expect(must(project.next_run_at).getTime()).toBeGreaterThan(Date.now())
    const failures = (await runService(listAlerts(t.ctx.db))).filter((a) =>
      a.message.includes('round failed'),
    )
    expect(failures).toHaveLength(1)
    // a tick does not start it again before its time
    await scheduler.tick()
    await scheduler.idle()
    expect(
      (await runService(listAlerts(t.ctx.db))).filter((a) => a.message.includes('round failed')),
    ).toHaveLength(1)
  })

  test('on boot, a run the last process left running goes stale and its card back to todo', async () => {
    const card = await newCard()
    const [left] = await t.ctx.db
      .insert(runs)
      .values({ project_id: projectId, card_id: card.id, status: 'running' })
      .returning()
    await t.ctx.db
      .update(cards)
      .set({ status: 'doing', claimed_by_run: must(left).id })
      .where(eq(cards.id, card.id))
    await t.ctx.db.update(settings).set({ paused: true }).where(eq(settings.id, 1))
    const scheduler = createScheduler(t.ctx.worker)
    await scheduler.start()
    await scheduler.stop()
    const [gone] = await t.ctx.db
      .select()
      .from(runs)
      .where(eq(runs.id, must(left).id))
    expect(gone?.status).toBe('stale')
    expect(gone?.error_kind).toBe('crash')
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
  })

  test('on boot, a Claude window the last runs used up holds Claude until it resets', async () => {
    const window = (resets: number) => ({
      claude_limits: {
        windows: [
          { key: 'five_hour', minutes: 300, used: 1, resets_at: new Date(resets).toISOString() },
        ],
        run_id: null,
        at: new Date().toISOString(),
      },
    })
    await t.ctx.db.update(settings).set({ paused: true }).where(eq(settings.id, 1))
    const resets = Date.now() + 2 * 60 * 60_000
    await t.ctx.db.update(settings).set(window(resets)).where(eq(settings.id, 1))
    const scheduler = createScheduler(t.ctx.worker)
    await scheduler.start()
    await scheduler.stop()
    expect(t.ctx.worker.claude.hold).toEqual({
      until: resets,
      reason: 'Claude usage limit reached',
    })

    // one that has reset since holds nothing
    t.ctx.worker.claude.hold = null
    await t.ctx.db
      .update(settings)
      .set(window(Date.now() - 60_000))
      .where(eq(settings.id, 1))
    const again = createScheduler(t.ctx.worker)
    await again.start()
    await again.stop()
    expect(t.ctx.worker.claude.hold).toBeNull()
  })

  test('a round sweeps a card stuck in doing: back to todo, and to review the second time', async () => {
    await mkdir(join(t.dataDir, 'logs'), { recursive: true })
    // no auto-pilot tag: the round sweeps it and does not then run it
    const card = await newCard('stuck', [])
    const stick = async () => {
      const [left] = await t.ctx.db
        .insert(runs)
        .values({ project_id: projectId, card_id: card.id, status: 'running' })
        .returning()
      await t.ctx.db
        .update(cards)
        .set({ status: 'doing', claimed_by_run: must(left).id })
        .where(eq(cards.id, card.id))
      return must(left).id
    }
    const scheduler = createScheduler(t.ctx.worker)
    const first = await stick()
    scheduler.runNow(projectId)
    await scheduler.idle()
    expect((await runService(getCard(t.ctx.db, card.id))).status).toBe('todo')
    const [swept] = await t.ctx.db.select().from(runs).where(eq(runs.id, first))
    expect(swept?.status).toBe('stale')
    await stick()
    scheduler.runNow(projectId)
    await scheduler.idle()
    const after = await runService(getCard(t.ctx.db, card.id))
    expect(after.status).toBe('review')
    expect(after.review_reason).toContain('stuck in doing twice')
  })
})

describe('a card in doing with no run', () => {
  /** In doing since two hours ago, as a person's drag or their own MCP client's take leaves it. */
  const heldSince = async (title: string, tags: string[], change: Record<string, unknown> = {}) => {
    const card = await newCard(title, tags)
    await t.ctx.db
      .update(cards)
      .set({ status: 'doing', updated_at: new Date(Date.now() - 2 * 60 * 60_000), ...change })
      .where(eq(cards.id, card.id))
    return card.id
  }
  const round = async () => {
    const scheduler = createScheduler(t.ctx.worker)
    scheduler.runNow(projectId)
    await scheduler.idle()
  }
  const alertsOf = async (id: number) =>
    (await t.ctx.db.select().from(alerts).where(eq(alerts.card_id, id))).map((a) => a.message)

  test('past the stale time it stays where it is, no agent starts on it, and the person is told once', async () => {
    await mkdir(join(t.dataDir, 'logs'), { recursive: true })
    // open to agents: taken back to todo, the worker would start a second agent on it
    const id = await heldSince('taken by my own client', ['auto-pilot'])
    await round()
    await round()
    const after = await runService(getCard(t.ctx.db, id))
    expect([after.status, after.stale_count, after.claimed_by_run]).toEqual(['doing', 0, null])
    expect(await t.ctx.db.select().from(runs)).toHaveLength(0)
    const told = await alertsOf(id)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('in Doing for 60 minutes')
  })

  test('an edit starts the count again, and so another warning when it is passed', async () => {
    await mkdir(join(t.dataDir, 'logs'), { recursive: true })
    const id = await heldSince('still mine', [])
    await round()
    // the person edits it: not stale now, and nothing more is said
    await t.json('PATCH', `/api/cards/${String(id)}`, { title: 'still mine, renamed' })
    await round()
    expect(await alertsOf(id)).toHaveLength(1)
    // two hours on with no edit since: the warning of three hours ago was about the stretch before
    const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60_000)
    await t.ctx.db
      .update(alerts)
      .set({ created_at: ago(3) })
      .where(eq(alerts.card_id, id))
    await t.ctx.db
      .update(cards)
      .set({ updated_at: ago(2) })
      .where(eq(cards.id, id))
    await round()
    expect(await alertsOf(id)).toHaveLength(2)
    expect((await runService(getCard(t.ctx.db, id))).status).toBe('doing')
  })

  test('a card marked as a person’s is left alone without a word', async () => {
    await mkdir(join(t.dataDir, 'logs'), { recursive: true })
    const id = await heldSince('mine', [], { human: true })
    await round()
    expect((await runService(getCard(t.ctx.db, id))).status).toBe('doing')
    expect(await alertsOf(id)).toHaveLength(0)
  })
})

describe('the board', () => {
  test('GET /projects/:id/git: the branch, uncommitted changes, ahead and behind', async () => {
    type LocalGit = {
      repo: boolean
      branch: string
      dirty: boolean
      ahead: number
      behind: number
    }
    const clean = await t.json<LocalGit>('GET', `/api/projects/${String(projectId)}/git`)
    expect(clean).toEqual({ repo: true, branch: 'main', dirty: false, ahead: 0, behind: 0 })
    await Bun.write(join(repo, 'new.txt'), 'x\n')
    const dirty = await t.json<LocalGit>('GET', `/api/projects/${String(projectId)}/git`)
    expect(dirty.dirty).toBe(true)
  })
})

describe('a schedule that runs a command', () => {
  test('a failure opens a card for a person and notifies once; nothing agent-specific runs', async () => {
    const told: string[] = []
    t.ctx.worker.notify = (title) => {
      told.push(title)
      return Promise.resolve()
    }
    await t.json('POST', `/api/projects/${String(projectId)}/schedules`, {
      name: 'health',
      command: 'false',
      interval_minutes: 5,
    })
    const scheduler = createScheduler(t.ctx.worker)
    for (let round = 0; round < 2; round++) {
      await t.ctx.db.update(schedules).set({ next_run_at: null })
      scheduler.runNow(projectId)
      await scheduler.idle()
    }
    const open = await t.json<Card[]>('GET', '/api/cards')
    expect(open.map((c) => [c.title, c.tags, c.status])).toEqual([['health fails', [], 'todo']])
    expect(told).toEqual(['health fails'])
  })
})

test('a retry claims only the requested card and leaves ineligible cards in review', async () => {
  await playbook([{ kind: 'run', name: 'test', command: 'true' }])
  const other = await newCard('earlier')
  const requested = await newCard('retry me')
  const blocked = await newCard('human', [])
  const db = t.ctx.db
  await db.update(cards).set({ status: 'review' }).where(eq(cards.id, requested.id))
  await db.update(cards).set({ status: 'review', human: true }).where(eq(cards.id, blocked.id))
  const scheduler = createScheduler(t.ctx.worker)
  await runService(scheduler.retryCard(requested))
  await scheduler.idle()
  expect((await runService(getCard(db, requested.id))).status).toBe('done')
  expect((await runService(getCard(db, other.id))).status).toBe('todo')
  expect(await runService(scheduler.retryCard(blocked)).catch((e: unknown) => String(e))).toContain(
    'unavailable',
  )
  expect((await runService(getCard(db, blocked.id))).status).toBe('review')
  expect((await runService(getCard(db, blocked.id))).comments).toHaveLength(0)
})
