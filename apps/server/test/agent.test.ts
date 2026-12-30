import { runService } from '../src/effect/run'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'

import { schedules } from '../src/db/schema'
import { claudeAgents, codexModels, parseAgent } from '../src/services/agents'
import { listAlerts } from '../src/services/alerts'
import { claudeWindows, codexLimits } from '../src/services/limits'
import { getCard, type Card } from '../src/services/cards'
import {
  cronTimes,
  firstScheduleRun,
  nextCron,
  nextScheduleRun,
  parseCron,
} from '../src/services/cron'
import { getRunWithEvents, listRuns } from '../src/services/runs'
import { classifyCodex, codexEventsOf } from '../src/worker/codex'
import { exec } from '../src/worker/git'
import { createScheduler } from '../src/worker/scheduler'
import { must, testApp, type TestApp } from './helpers'

const FAKE_CODEX = join(import.meta.dir, 'fixtures', 'fake-codex.ts')
const FAKE_CLAUDE = join(import.meta.dir, 'fixtures', 'fake-claude.ts')

/** A Claude Code agent file, as `.claude/agents/<name>.md` holds one. */
const agentFile = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: Reviews the code ${name}\n${extra}---\nYou review code.\n`

describe('Claude Code agents and the models on offer', () => {
  let home: string
  let project: string
  const saved = { claude: process.env['CLAUDE_CONFIG_DIR'], codex: process.env['CODEX_HOME'] }

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'kammacron-home-'))
    project = await mkdtemp(join(tmpdir(), 'kammacron-proj-'))
    process.env['CLAUDE_CONFIG_DIR'] = join(home, 'claude')
    process.env['CODEX_HOME'] = join(home, 'codex')
  })
  afterEach(async () => {
    if (saved.claude === undefined) delete process.env['CLAUDE_CONFIG_DIR']
    else process.env['CLAUDE_CONFIG_DIR'] = saved.claude
    if (saved.codex === undefined) delete process.env['CODEX_HOME']
    else process.env['CODEX_HOME'] = saved.codex
    await rm(home, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  test('reads an agent file: its name, words, model and tools', () => {
    const agent = parseAgent(agentFile('rev', 'model: haiku\ntools: Read, Grep\n'), 'project')
    expect(agent).toMatchObject({ name: 'rev', model: 'haiku', tools: ['Read', 'Grep'] })
    expect(agent?.prompt).toBe('You review code.')
    expect(parseAgent(agentFile('x', 'model: inherit\n'), 'user')?.model).toBeNull()
    expect(parseAgent('no front matter', 'user')).toBeNull()
  })

  test("the project's agents, the person's, and those of the plugins they turned on", async () => {
    await Bun.write(join(project, '.claude', 'agents', 'rev.md'), agentFile('rev'))
    await Bun.write(join(home, 'claude', 'agents', 'rev.md'), agentFile('rev', 'model: opus\n'))
    await Bun.write(join(home, 'claude', 'agents', 'mine.md'), agentFile('mine'))
    const plugin = join(home, 'claude', 'plugins', 'cache', 'tidy')
    await Bun.write(join(plugin, 'agents', 'sweep.md'), agentFile('sweep'))
    await Bun.write(
      join(home, 'claude', 'plugins', 'cache', 'off', 'agents', 'no.md'),
      agentFile('no'),
    )
    await Bun.write(
      join(home, 'claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'tidy@market': [{ scope: 'user', installPath: plugin }],
          'off@market': [
            { scope: 'user', installPath: join(home, 'claude', 'plugins', 'cache', 'off') },
          ],
        },
      }),
    )
    await Bun.write(
      join(home, 'claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'tidy@market': true, 'off@market': false } }),
    )
    const agents = await runService(claudeAgents(project))
    expect(agents.map((a) => `${a.source}:${a.name}`)).toEqual([
      'project:rev', // the project's wins over the person's of the same name
      'user:mine',
      'plugin:tidy:sweep',
    ])
  })

  test('a file in an agents folder that cannot be read is skipped, the others are listed', async () => {
    const agents = join(project, '.claude', 'agents')
    await Bun.write(join(agents, 'rev.md'), agentFile('rev'))
    // a folder named like an agent file, and a link whose target is gone
    await mkdir(join(agents, 'notes.md'))
    await symlink(join(project, 'moved-away.md'), join(agents, 'gone.md'))
    expect((await runService(claudeAgents(project))).map((a) => a.name)).toEqual(['rev'])
  })

  test("Codex's usage windows on the first of January: December's are still read", async () => {
    const line = (at: string, used: number) =>
      JSON.stringify({
        timestamp: at,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: {
            primary: { used_percent: used, window_minutes: 300, resets_at: 1798765200 },
          },
        },
      })
    const sessions = join(home, 'codex', 'sessions')
    await Bun.write(
      join(sessions, '2026', '12', '31', 'rollout-eve.jsonl'),
      `${line('2026-12-31T23:50:00.000Z', 40)}\n`,
    )
    // the year's first session has begun and said nothing of the limits yet
    await Bun.write(join(sessions, '2027', '01', '01', 'rollout-first.jsonl'), '{"type":"other"}\n')
    const limits = await runService(codexLimits())
    expect(limits.as_of).toBe('2026-12-31T23:50:00.000Z')
    expect(limits.windows.map((w) => [w.key, w.used])).toEqual([['primary', 0.4]])
  })

  test("Codex's usage windows from its newest session file; none without one", async () => {
    expect((await runService(codexLimits())).windows).toEqual([])
    const day = join(home, 'codex', 'sessions', '2026', '11', '26')
    const line = (used: number) =>
      JSON.stringify({
        timestamp: '2026-11-26T04:54:10.805Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: {
            primary: { used_percent: used, window_minutes: 10080, resets_at: 1796016399 },
            secondary: null,
            plan_type: 'plus',
          },
        },
      })
    await Bun.write(join(day, 'rollout-a.jsonl'), `${line(10)}\n{"type":"other"}\n${line(20)}\n`)
    expect(await runService(codexLimits())).toEqual({
      windows: [
        { key: 'primary', minutes: 10080, used: 0.2, resets_at: '2026-11-30T05:26:39.000Z' },
      ],
      plan: 'plus',
      as_of: '2026-11-26T04:54:10.805Z',
      run_id: null,
    })
  })

  test("Claude's windows from its rate limit event; what it does not know is left out", () => {
    expect(
      claudeWindows({
        unifiedWindows: {
          five_hour: { utilization: 0.28, resetsAt: 1795728600 },
          seven_day: { utilization: 0.6, resetsAt: 1795928400 },
          someday: { utilization: 0.1 },
        },
      }).map((w) => [w.key, w.minutes, w.used]),
    ).toEqual([
      ['five_hour', 300, 0.28],
      ['seven_day', 10080, 0.6],
    ])
    expect(claudeWindows(null)).toEqual([])
  })

  test("Codex's models from its cache, hidden ones left out; none without one", async () => {
    expect(await runService(codexModels())).toEqual([])
    await Bun.write(
      join(home, 'codex', 'models_cache.json'),
      JSON.stringify({
        models: [
          { slug: 'b', display_name: 'B', description: 'second', priority: 2, visibility: 'list' },
          { slug: 'h', display_name: 'H', priority: 0, visibility: 'hide' },
          { slug: 'a', display_name: 'A', description: 'first', priority: 1, visibility: 'list' },
        ],
      }),
    )
    expect((await runService(codexModels())).map((m) => m.id)).toEqual(['a', 'b'])
  })
})

describe('cron expressions', () => {
  const at = (s: string) => new Date(s)

  test('the next minute each kind of field names, in local time', () => {
    const from = at('2026-11-26T10:17:30')
    expect(nextCron('*/15 * * * *', from)).toEqual(at('2026-11-26T10:30:00'))
    expect(nextCron('0 9 * * *', from)).toEqual(at('2026-11-27T09:00:00'))
    expect(nextCron('0 9 * * 1-5', at('2026-11-27T10:00'))).toEqual(at('2026-11-30T09:00:00')) // Fri → Mon
    expect(nextCron('30 8 1 * *', from)).toEqual(at('2026-12-01T08:30:00'))
    expect(nextCron('@hourly', from)).toEqual(at('2026-11-26T11:00:00'))
    expect(nextCron('0 0 * * 7', from)).toEqual(at('2026-11-29T00:00:00')) // 7 is Sunday
  })

  test('some days of the week, as an alarm clock is set (Tue and Thu)', () => {
    expect(nextCron('30 7 * * 2,4', at('2026-11-26T12:00'))).toEqual(at('2026-12-01T07:30:00')) // Thu noon → Tue
    expect(nextCron('30 7 * * 2,4', at('2026-12-01T08:00'))).toEqual(at('2026-12-03T07:30:00')) // Tue → Thu
  })

  test('both day fields restricted: a day matching either runs', () => {
    // the 1st of the month, or a Monday
    expect(nextCron('0 0 1 * 1', at('2026-11-26T12:00'))).toEqual(at('2026-11-30T00:00:00'))
  })

  test('a day field that starts with * narrows the other one: both must match', () => {
    // weekdays that are also every other day of the month: not Sunday the 27th, not Monday the 28th
    expect(nextCron('0 9 */2 * MON-FRI', at('2026-12-25T10:00'))).toEqual(at('2026-12-29T09:00:00'))
    // every other day, whatever the weekday
    expect(nextCron('0 9 */2 * *', at('2026-12-25T10:00'))).toEqual(at('2026-12-27T09:00:00'))
    // the 13th and no other day: a weekday field that starts with `*` adds no days of its own
    expect(nextCron('0 0 13 * */1', at('2026-12-25T10:00'))).toEqual(at('2027-01-13T00:00:00'))
    expect(nextCron('0 0 13 * 5', at('2026-12-25T10:00'))).toEqual(at('2027-01-01T00:00:00'))
  })

  test('months and days of the week by name', () => {
    expect(nextCron('0 9 * * MON-FRI', at('2026-11-27T10:00'))).toEqual(at('2026-11-30T09:00:00'))
    expect(nextCron('0 0 1 jan *', at('2026-11-26T12:00'))).toEqual(at('2027-01-01T00:00:00'))
    expect(() => parseCron('0 0 * * someday')).toThrow('not a number')
  })

  test('in the zone a job names, across a clock change', () => {
    const utc = (s: string) => new Date(`${s}Z`)
    expect(nextCron('0 9 * * *', utc('2026-11-26T03:10:00'), 'Asia/Bangkok')).toEqual(
      utc('2026-11-27T02:00:00'),
    )
    // New York, 8 March 2026: 02:30 does not come, the job runs at 03:30 (07:30 UTC)
    expect(nextCron('30 2 * * *', utc('2026-03-08T05:00:00'), 'America/New_York')).toEqual(
      utc('2026-03-08T07:30:00'),
    )
    // 1 November 2026: 01:30 comes twice, the job runs once
    expect(nextCron('30 1 * * *', utc('2026-11-01T05:45:00'), 'America/New_York')).toEqual(
      utc('2026-11-02T06:30:00'),
    )
  })

  test('a job that goes by the clock runs through both readings of a repeated hour', () => {
    const utc = (s: string) => new Date(`2026-11-01T${s}:00Z`)
    /** Each time from `from`, until `until`. */
    const times = (cron: string, from: Date, until: Date) => {
      const out: string[] = []
      for (let next = nextCron(cron, from, 'America/New_York'); next && next <= until;) {
        out.push(next.toISOString().slice(11, 16))
        next = nextCron(cron, next, 'America/New_York')
      }
      return out
    }
    // New York, 1 November 2026: 01:00 to 02:00 comes twice (05:00 to 06:00 UTC, then to 07:00)
    expect(times('*/30 * * * *', utc('04:40'), utc('07:30'))).toEqual([
      '05:00',
      '05:30',
      '06:00',
      '06:30',
      '07:00',
      '07:30',
    ])
    expect(times('0 * * * *', utc('04:10'), utc('08:00'))).toEqual([
      '05:00',
      '06:00',
      '07:00',
      '08:00',
    ])
    // asked from inside the second reading, between two of its times
    expect(nextCron('*/30 * * * *', utc('06:10'), 'America/New_York')).toEqual(utc('06:30'))
    // a fixed time of day is one run: 01:15 the first time it comes, then the next day
    expect(times('15 1 * * *', utc('04:10'), utc('09:00'))).toEqual(['05:15'])
    expect(nextCron('15 1 * * *', utc('05:15'), 'America/New_York')).toEqual(
      new Date('2026-11-02T06:15:00Z'),
    )
    // the same east of Greenwich: London, 25 October 2026, 01:00 to 02:00 is 00:00 to 02:00 UTC
    const london = (cron: string, from: string) =>
      nextCron(cron, new Date(`2026-10-${from}:00Z`), 'Europe/London')
        ?.toISOString()
        .slice(8, 16)
    expect(london('30 1 * * *', '24T12:00')).toBe('25T00:30') // the first 01:30, not the second
    expect(london('30 1 * * *', '25T00:30')).toBe('26T01:30')
    expect(london('*/30 * * * *', '24T23:30')).toBe('25T00:00')
    expect(london('*/30 * * * *', '25T00:30')).toBe('25T01:00')
    expect(london('*/30 * * * *', '25T01:00')).toBe('25T01:30')
    expect(london('*/30 * * * *', '25T01:30')).toBe('25T02:00')
  })

  test('an interval counts from when it was due, so a late start does not drift', () => {
    const every10 = { cron: null, interval_minutes: 10 }
    const due = at('2026-11-26T10:00:00')
    expect(nextScheduleRun(every10, at('2026-11-26T10:00:03'), due)).toEqual(
      at('2026-11-26T10:10:00'),
    )
    // far behind (the machine slept): from now, not a burst of the times missed
    expect(nextScheduleRun(every10, at('2026-11-26T12:00:00'), due)).toEqual(
      at('2026-11-26T12:10:00'),
    )
  })

  test('strictly after: the minute it is now does not count', () => {
    expect(nextCron('0 9 * * *', at('2026-11-26T09:00:00'))).toEqual(at('2026-11-27T09:00:00'))
  })

  test('bad expressions say what is wrong; a day that never comes has no next time', () => {
    expect(() => parseCron('* * *')).toThrow('5 fields')
    expect(() => parseCron('60 * * * *')).toThrow('minute')
    expect(() => parseCron('x * * * *')).toThrow('not a number')
    expect(() => parseCron('*/0 * * * *')).toThrow('step')
    expect(nextCron('0 0 31 2 *', at('2026-01-01'))).toBeNull()
  })

  test('times in a range, and a schedule without cron goes by its interval', () => {
    const times = cronTimes('0 */6 * * *', at('2026-11-26T00:00'), at('2026-11-27T00:00'))
    expect(times.map((d) => d.getHours())).toEqual([0, 6, 12, 18])
    // every 5 minutes over a month: each day still has its times, a day's first 48
    const month = cronTimes('*/5 * * * *', at('2026-11-01T00:00'), at('2026-12-01T00:00'))
    const days = new Set(month.map((d) => d.toDateString()))
    expect(days.size).toBe(30)
    expect(month.filter((d) => d.getDate() === 30)).toHaveLength(48)
    expect((month[1]?.getTime() ?? 0) - (month[0]?.getTime() ?? 0)).toBe(5 * 60_000)
    const from = at('2026-11-26T10:00')
    expect(nextScheduleRun({ cron: null, interval_minutes: 30 }, from)).toEqual(
      at('2026-11-26T10:30'),
    )
    expect(nextScheduleRun({ cron: '0 12 * * *', interval_minutes: 30 }, from)).toEqual(
      at('2026-11-26T12:00'),
    )
  })
})

describe('a random time', () => {
  const at = (s: string) => new Date(s)
  /** Some time from 09:00 to 13:00, each day. */
  const daily = { cron: '0 9 * * *', interval_minutes: 1440, random_minutes: 240 }
  const last = () => 0.999_999

  test('each window has one run, at a minute from its start to its end', () => {
    const from = at('2026-11-26T10:00:00')
    expect(nextScheduleRun(daily, from, null, () => 0)).toEqual(at('2026-11-27T09:00:00'))
    expect(nextScheduleRun(daily, from, null, () => 0.5)).toEqual(at('2026-11-27T11:00:00'))
    expect(nextScheduleRun(daily, from, null, last)).toEqual(at('2026-11-27T13:00:00'))
    // after the run at the minute picked: the next day's window, not the same one again
    expect(nextScheduleRun(daily, at('2026-11-27T11:00:00'), null, () => 0)).toEqual(
      at('2026-11-28T09:00:00'),
    )
    for (let i = 0; i < 200; i++) {
      const picked = nextScheduleRun(daily, from)
      expect(picked >= at('2026-11-27T09:00:00') && picked <= at('2026-11-27T13:00:00')).toBe(true)
      expect(picked.getSeconds()).toBe(0)
    }
    // no window: the time itself
    expect(nextScheduleRun({ ...daily, random_minutes: 0 }, from, null, last)).toEqual(
      at('2026-11-27T09:00:00'),
    )
  })

  test('a window ends a minute before the next time, so none is skipped', () => {
    const hourly = { cron: '0 * * * *', interval_minutes: 60, random_minutes: 600 }
    const picked = nextScheduleRun(hourly, at('2026-11-26T10:00:00'), null, last)
    expect(picked).toEqual(at('2026-11-26T11:59:00'))
    expect(nextScheduleRun(hourly, picked, null, () => 0)).toEqual(at('2026-11-26T12:00:00'))
  })

  test('a job saved while its window is open runs in what is left of it, once', () => {
    const now = at('2026-11-26T10:30:20')
    expect(firstScheduleRun(daily, now, () => 0)).toEqual(at('2026-11-26T10:31:00'))
    expect(firstScheduleRun(daily, now, last)).toEqual(at('2026-11-26T13:00:00'))
    // it already ran in this window: the next one
    const ran = { ...daily, last_run_at: at('2026-11-26T09:40:00') }
    expect(firstScheduleRun(ran, now, () => 0)).toEqual(at('2026-11-27T09:00:00'))
    // yesterday's run says nothing of today's window
    const yesterday = { ...daily, last_run_at: at('2026-11-25T12:00:00') }
    expect(firstScheduleRun(yesterday, now, () => 0)).toEqual(at('2026-11-26T10:31:00'))
    // the window is over, or not open yet
    expect(firstScheduleRun(daily, at('2026-11-26T13:30:00'), () => 0)).toEqual(
      at('2026-11-27T09:00:00'),
    )
    expect(firstScheduleRun(daily, at('2026-11-26T08:00:00'), last)).toEqual(
      at('2026-11-26T13:00:00'),
    )
    // no window: the next time; and a time that never comes is none
    expect(firstScheduleRun({ ...daily, random_minutes: 0 }, now)).toEqual(
      at('2026-11-27T09:00:00'),
    )
    expect(firstScheduleRun({ ...daily, cron: '0 0 31 2 *' }, now)).toBeNull()
  })
})

describe('reading codex exec --json', () => {
  test('its items become the events a Claude run writes', () => {
    expect(codexEventsOf({ type: 'thread.started', thread_id: 'th' })).toEqual([
      { type: 'system', summary: 'init', data: { thread_id: 'th' } },
    ])
    const ran = codexEventsOf({
      type: 'item.completed',
      item: { type: 'command_execution', command: 'bun test', aggregated_output: '', exit_code: 1 },
    })
    expect(ran.map((e) => [e.type, e.summary])).toEqual([
      ['tool_use', 'Bash bun test'],
      ['tool_result', 'error: (empty)'],
    ])
    expect(
      codexEventsOf({ type: 'item.completed', item: { type: 'agent_message', text: ' hi ' } })[0]
        ?.summary,
    ).toBe('hi')
    expect(codexEventsOf({ type: 'item.completed', item: { type: 'reasoning' } })).toEqual([])
    expect(codexEventsOf({ type: 'turn.failed', error: { message: 'boom' } })[0]?.type).toBe(
      'result',
    )
  })

  test('why a run failed: sign-in, usage limit, stop, or a crash', () => {
    expect(classifyCodex(null, 0, false, true)).toBeNull()
    expect(classifyCodex('401 Unauthorized', 1, false, false)).toBe('auth')
    expect(
      classifyCodex('unexpected status 401 Unauthorized: Missing bearer', 1, false, false),
    ).toBe('auth')
    expect(classifyCodex('Not logged in. Run `codex login`.', 1, false, false)).toBe('auth')
    // the project's own trouble, which only looks like the sign-in's
    expect(classifyCodex('error TS2304 in src/login.ts', 1, false, false)).toBe('crash')
    expect(classifyCodex('panicked at src/main.rs:1401', 1, false, false)).toBe('crash')
    expect(classifyCodex('src/main.rs:401: no such field', 1, false, false)).toBe('crash')
    expect(classifyCodex('You have hit your usage limit', 1, false, false)).toBe('rate_limit')
    expect(classifyCodex(null, 143, true, false)).toBe('stopped')
    expect(classifyCodex(null, 0, false, false)).toBe('crash') // ended without finishing a turn
  })
})

describe('agent schedules', () => {
  let t: TestApp
  let listening: { stop: () => unknown }
  let dir: string
  let projectId: number
  let savedCodexHome: string | undefined

  beforeAll(() => {
    process.env['KAMMACRON_PASS_ENV'] = 'FAKE_SCENARIO,FAKE_CODEX_SCENARIO,FAKE_CARD'
  })
  afterAll(() => {
    delete process.env['KAMMACRON_PASS_ENV']
    delete process.env['FAKE_SCENARIO']
    delete process.env['FAKE_CODEX_SCENARIO']
    delete process.env['FAKE_CARD']
  })

  beforeEach(async () => {
    const port = { value: 0 }
    t = await testApp({
      codexBin: FAKE_CODEX,
      serverUrl: () => `http://127.0.0.1:${String(port.value)}`,
    })
    const server = t.app.listen({ hostname: '127.0.0.1', port: 0 })
    port.value = must(server.server).port ?? 0
    listening = { stop: () => server.stop() }
    dir = await mkdtemp(join(tmpdir(), 'kammacron-agent-'))
    // Codex's windows are read from its session files: these, not the machine's own
    savedCodexHome = process.env['CODEX_HOME']
    process.env['CODEX_HOME'] = join(dir, '.codex')
    // the worker is off: a schedule runs on its own time all the same
    const project = await t.json<{ id: number }>('POST', '/api/projects', {
      slug: 'demo',
      name: 'Demo',
      repo_path: dir,
    })
    projectId = project.id
  })

  afterEach(async () => {
    await listening.stop()
    await t.close()
    await rm(dir, { recursive: true, force: true })
    if (savedCodexHome === undefined) delete process.env['CODEX_HOME']
    else process.env['CODEX_HOME'] = savedCodexHome
    delete process.env['FAKE_CODEX_SCENARIO']
  })

  const card = async (title: string, tags: string[], project = projectId) =>
    must(
      (
        await t.json<Card[]>('POST', '/api/cards/batch', {
          cards: [{ project_id: project, title, tags }],
        })
      )[0],
    )

  const schedule = (body: Record<string, unknown>) =>
    t.json<{ id: number }>('POST', `/api/projects/${String(projectId)}/schedules`, {
      name: 'hourly codex',
      agent: 'codex',
      prompt: 'Take one auto-pilot card, do it, and write the result on the card.',
      cron: '0 * * * *',
      ...body,
    })

  /** Makes every schedule due, and lets the scheduler run them. */
  const fire = async (scenario: string) => {
    process.env['FAKE_SCENARIO'] = scenario
    await t.ctx.db.update(schedules).set({ next_run_at: new Date(Date.now() - 1000) })
    const scheduler = createScheduler(t.ctx.worker)
    await scheduler.tick()
    await scheduler.idle()
  }

  test('Codex takes an auto-pilot card through MCP and writes the result on it', async () => {
    const mine = await card('fix the typo', ['auto-pilot'])
    await card('not for agents', [])
    const s = await schedule({})
    await fire('take')

    const done = await runService(getCard(t.ctx.db, mine.id))
    expect(done.status).toBe('done')
    expect(done.comments.map((c) => [c.author, c.body])).toEqual([
      ['claude-worker', `codex did #${String(mine.id)}`],
    ])
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run).toMatchObject({
      agent: 'codex',
      card_id: null,
      schedule_id: s.id,
      schedule_name: 'hourly codex',
      status: 'succeeded',
      session_id: 'fake-thread',
      summary: `took #${String(mine.id)}`,
    })
    const full = await runService(getRunWithEvents(t.ctx.db, must(run).id))
    expect(full.steps.map((step) => [step.kind, step.status])).toEqual([['codex', 'succeeded']])
    expect(full.events.some((e) => e.summary === 'mcp__kammacron__move_card')).toBe(true)

    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    expect(row?.last_result).toBe(`run ${String(must(run).id)} succeeded`)
    expect(row?.last_run_id).toBe(must(run).id)
    // the next time is the cron's: the top of an hour still to come
    const next = must(row?.next_run_at)
    expect(next.getMinutes()).toBe(0)
    expect(next.getTime()).toBeGreaterThan(Date.now())
  })

  test('without use_board the prompt is the schedule’s alone', async () => {
    await card('fix the typo', ['auto-pilot'])
    await schedule({ use_board: false, prompt: 'Update the changelog.' })
    await fire('echo')
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run?.summary).toContain('Update the changelog.')
    expect(run?.summary).not.toContain('fix the typo')
  })

  test('with use_board the open auto-pilot cards come with the prompt', async () => {
    await card('fix the typo', ['auto-pilot'])
    await schedule({})
    await fire('echo')
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run?.summary).toContain('fix the typo')
  })

  test("a schedule's run reaches the cards of its own project only", async () => {
    const other = await t.json<{ id: number }>('POST', '/api/projects', {
      slug: 'other',
      name: 'Other',
    })
    const theirs = await card('theirs', ['auto-pilot'], other.id)
    process.env['FAKE_CARD'] = String(theirs.id)
    await schedule({})
    await fire('other-card')
    expect((await runService(getCard(t.ctx.db, theirs.id))).comments).toEqual([])
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run?.summary).toContain('NOT_YOUR_CARD')
  })

  test('a disconnected agent releases its claim and pause prevents the second schedule', async () => {
    const mine = await card('work', ['auto-pilot'])
    await schedule({})
    await schedule({ name: 'second' })
    t.ctx.worker.notify = async () => {
      await t.json('PATCH', '/api/settings', { paused: true })
    }
    await fire('take-crash')
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toHaveLength(1)
    expect(await runService(getCard(t.ctx.db, mine.id))).toMatchObject({
      status: 'todo',
      claimed_by_run: null,
    })
  })

  test('a failed run is recorded as failed, with what Codex said', async () => {
    await schedule({})
    await fire('fail')
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run).toMatchObject({ status: 'failed', error_kind: 'crash' })
    expect(run?.error).toContain('stream disconnected')
  })

  test('past its weekly pace, a Codex schedule waits and makes no run', async () => {
    // a week that began yesterday, 60% spent: two sevenths of 70% allowed by now
    const resets = Math.floor(Date.now() / 1000) + 6 * 24 * 60 * 60 - 60
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) =>
      String(n).padStart(2, '0'),
    )
    await Bun.write(
      join(dir, '.codex', 'sessions', ...day, 'rollout-a.jsonl'),
      `${JSON.stringify({
        timestamp: now.toISOString(),
        payload: {
          rate_limits: {
            primary: { used_percent: 5, window_minutes: 300, resets_at: resets },
            secondary: { used_percent: 60, window_minutes: 10080, resets_at: resets },
          },
        },
      })}\n`,
    )
    await t.json('PATCH', '/api/settings', {
      quota: { codex: { enabled: true, weekly_target: 0.7 } },
    })
    const s = await schedule({})
    await fire('take')
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toEqual([])
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    expect(row?.last_result).toBe('waits: codex weekly pace: 60% used, 20% allowed so far')
  })

  test('at its usage limit Codex is held for an hour, and its next time waits', async () => {
    const s = await schedule({})
    await fire('limit')
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run).toMatchObject({ agent: 'codex', status: 'failed', error_kind: 'rate_limit' })
    const hold = must(t.ctx.worker.codex.hold)
    expect(hold.reason).toBe('Codex usage limit reached')
    expect(hold.until).toBeGreaterThan(Date.now() + 55 * 60_000)
    const limits = await t.json<{ codex_hold: { reason: string } | null }>('GET', '/api/limits')
    expect(limits.codex_hold?.reason).toBe('Codex usage limit reached')

    await fire('take')
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toHaveLength(1)
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    expect(row?.last_result).toBe('waits: Codex usage limit reached')
  })

  test('a Codex window its files say is used up waits for its reset', async () => {
    const resets = Math.floor(Date.now() / 1000) + 2 * 60 * 60
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) =>
      String(n).padStart(2, '0'),
    )
    await Bun.write(
      join(dir, '.codex', 'sessions', ...day, 'rollout-a.jsonl'),
      `${JSON.stringify({
        timestamp: now.toISOString(),
        payload: {
          rate_limits: { primary: { used_percent: 100, window_minutes: 300, resets_at: resets } },
        },
      })}\n`,
    )
    const s = await schedule({})
    await fire('take')
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toEqual([])
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    const when = new Date(resets * 1000).toLocaleString('sv-SE').slice(0, 16)
    expect(row?.last_result).toBe(`waits: codex usage limit reached, until ${when}`)
  })

  test('a card the run held at its limit goes back to todo with where it stopped', async () => {
    await runService(exec(['git', 'init', '-q'], { cwd: dir }))
    const mine = await card('fix the typo', ['auto-pilot'])
    await schedule({})
    await fire('take-limit')

    const back = await runService(getCard(t.ctx.db, mine.id))
    expect(back.status).toBe('todo')
    expect(back.stale_count).toBe(0) // the agent's limit is not the card's fault
    const [note] = back.comments
    expect(note?.author).toBe('claude-worker')
    expect(note?.body).toContain('**Handover:** Codex stopped before it finished')
    expect(note?.body).toContain('?? halfway.txt')
    expect(note?.body).toContain(`Its last words: halfway through #${String(mine.id)}`)
  })

  test('an agent signed out is told how to sign in once, by a cron job as by a card', async () => {
    const told: string[] = []
    t.ctx.worker.notify = (title) => {
      told.push(title)
      return Promise.resolve()
    }
    const retry = () => {
      t.ctx.worker.codex.hold = null
    }
    await schedule({ name: 'nightly' })
    await fire('auth')
    expect(must(t.ctx.worker.codex.hold).reason).toBe('Codex is not signed in')
    const how = (await runService(listAlerts(t.ctx.db))).find((a) => a.level === 'error')
    expect(how?.message).toContain('Codex is not signed in (or its sign-in expired)')
    expect(how?.message).toContain('run `codex login`')
    retry()
    await fire('auth')
    const titles = ['kammacron: Codex is not signed in', 'nightly failed', 'nightly failed']
    expect(told).toEqual(titles)

    // it worked again: the next time it is signed out, the person is told again
    retry()
    await fire('take')
    await fire('auth')
    expect(told).toEqual([...titles, ...titles.slice(0, 2)])
  })

  test('with a fallback, Codex runs a Claude job while Claude is held', async () => {
    t.ctx.worker.claudeBin = FAKE_CLAUDE
    t.ctx.worker.claude.hold = {
      until: Date.now() + 60 * 60_000,
      reason: 'Claude is not signed in',
    }
    const s = await schedule({ agent: 'claude', fallback_agent: 'codex', model: 'opus' })
    await fire('echo')

    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(run).toMatchObject({ agent: 'codex', status: 'succeeded' })
    expect(run?.summary).toContain('## Taking over')
    expect(run?.summary).toContain("This job is claude's")
    expect(run?.summary).toContain('Claude is not signed in')
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    expect(row?.last_result).toBe(`codex for claude: run ${String(must(run).id)} succeeded`)
  })

  test('without one, a held agent waits; with both held, the job waits for both', async () => {
    t.ctx.worker.claude.hold = {
      until: Date.now() + 60 * 60_000,
      reason: 'Claude is not signed in',
    }
    t.ctx.worker.codex.hold = { until: Date.now() + 60 * 60_000, reason: 'Codex is not signed in' }
    const alone = await schedule({ agent: 'claude' })
    const paired = await schedule({ name: 'paired', agent: 'claude', fallback_agent: 'codex' })
    await fire('echo')
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toEqual([])
    const results = await t.ctx.db.select().from(schedules)
    const result = (id: number) => results.find((r) => r.id === id)?.last_result
    expect(result(alone.id)).toBe('waits: Claude is not signed in')
    expect(result(paired.id)).toBe('waits: Claude is not signed in; Codex is not signed in')
  })

  test('Codex at its limit mid-run: Claude takes over at once, and the card has the note', async () => {
    t.ctx.worker.claudeBin = FAKE_CLAUDE
    const mine = await card('fix the typo', ['auto-pilot'])
    const s = await schedule({ fallback_agent: 'claude' })
    process.env['FAKE_CODEX_SCENARIO'] = 'take-limit'
    await fire('silent')

    const runs = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    const codexRun = must(runs.find((r) => r.agent === 'codex'))
    const claudeRun = must(runs.find((r) => r.agent === 'claude'))
    expect(codexRun).toMatchObject({ status: 'failed', error_kind: 'rate_limit' })
    expect(claudeRun.status).toBe('succeeded')
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id))
    expect(row?.last_result).toBe(`claude for codex: run ${String(claudeRun.id)} succeeded`)
    expect(row?.last_run_id).toBe(claudeRun.id)
    const back = await runService(getCard(t.ctx.db, mine.id))
    expect(back.comments[0]?.body).toContain('**Handover:** Codex stopped')
  })

  /** A Codex session file whose 5-hour window is `used` spent and resets in `minutes`. */
  const codexWindow = async (used: number, minutes: number) => {
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) =>
      String(n).padStart(2, '0'),
    )
    const resets = Math.floor(Date.now() / 1000) + minutes * 60
    await Bun.write(
      join(dir, '.codex', 'sessions', ...day, 'rollout-a.jsonl'),
      `${JSON.stringify({
        timestamp: now.toISOString(),
        payload: {
          rate_limits: {
            primary: { used_percent: used, window_minutes: 300, resets_at: resets },
          },
        },
      })}\n`,
    )
    return resets * 1000
  }

  test('a leftover job runs only while unused usage would be lost at the reset', async () => {
    const mine = await card('fix the typo', ['auto-pilot'])
    const s = await schedule({
      cron: null,
      interval_minutes: 10,
      leftover: { window: 'short', left: 0.5, within_minutes: 60 },
    })
    const result = async () =>
      (await t.ctx.db.select().from(schedules).where(eq(schedules.id, s.id)))[0]?.last_result

    await fire('take')
    expect(await result()).toBe("waits: no reading of codex's 5-hour window yet")

    // plenty left, but the reset is hours away: it may still be used the ordinary way
    const later = await codexWindow(40, 180)
    await fire('take')
    expect(await result()).toBe(
      `waits: codex's 5-hour window: 60% left until ${new Date(later).toLocaleString('sv-SE').slice(0, 16)}, not yet within 60 min`,
    )

    // close to the reset, but little left
    await codexWindow(70, 30)
    await fire('take')
    expect(await result()).toBe("waits: codex's 5-hour window: 30% left, less than 50%")
    expect(await runService(listRuns(t.ctx.db, { project_id: projectId }))).toEqual([])

    // close to the reset with half or more unspent: it runs
    await codexWindow(40, 30)
    await fire('take')
    expect((await runService(getCard(t.ctx.db, mine.id))).status).toBe('done')
    expect(await result()).toMatch(/^run \d+ succeeded$/)
  })

  test('the weekly window too, and only for an agent job', async () => {
    const post = (body: Record<string, unknown>) =>
      t.call('POST', `/api/projects/${String(projectId)}/schedules`, { name: 'x', ...body })
    const leftover = { window: 'week', left: 0.3, within_minutes: 24 * 60 }
    expect((await post({ command: 'true', leftover })).status).toBe(422)
    expect(
      (await post({ agent: 'codex', prompt: 'p', leftover: { ...leftover, left: 2 } })).status,
    ).toBe(422)
    expect((await post({ agent: 'codex', prompt: 'p', leftover })).status).toBe(200)
  })

  test('a fallback is the other agent, of an agent job only', async () => {
    const post = (body: Record<string, unknown>) =>
      t.call('POST', `/api/projects/${String(projectId)}/schedules`, { name: 'x', ...body })
    expect((await post({ agent: 'codex', prompt: 'p', fallback_agent: 'codex' })).status).toBe(422)
    expect((await post({ command: 'true', fallback_agent: 'claude' })).status).toBe(422)
    expect((await post({ agent: 'codex', prompt: 'p', fallback_agent: 'claude' })).status).toBe(200)
  })

  test('a schedule runs exactly one thing; an agent needs a prompt; a cron must come', async () => {
    const post = (body: Record<string, unknown>) =>
      t.call('POST', `/api/projects/${String(projectId)}/schedules`, { name: 'x', ...body })
    expect((await post({ agent: 'codex' })).status).toBe(422)
    expect((await post({ agent: 'codex', prompt: 'p', command: 'true' })).status).toBe(422)
    expect((await post({ command: 'true', cron: '61 * * * *' })).status).toBe(422)
    expect((await post({ command: 'true', cron: '0 0 31 2 *' })).status).toBe(422)
    expect((await post({ agent: 'claude', prompt: 'p', cron: '0 9 * * 1-5' })).status).toBe(200)
  })

  test('the options: the CLIs this machine has, the agents, and the models', async () => {
    await Bun.write(join(dir, '.claude', 'agents', 'rev.md'), agentFile('rev'))
    type Options = {
      claude: { agents: { name: string; source: string }[]; models: { id: string }[] } | null
      codex: { models: unknown[] } | null
    }
    const options = () => t.json<Options>('GET', `/api/projects/${String(projectId)}/agents`)
    t.ctx.worker.claudeBin = FAKE_CLAUDE
    const both = await options()
    expect(both.claude?.agents.map((a) => `${a.source}:${a.name}`)).toContain('project:rev')
    expect(both.claude?.models.map((m) => m.id)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
    expect(both.codex).not.toBeNull()
    // a CLI this machine has not: no options for it at all
    t.ctx.worker.claudeBin = join(dir, 'no-claude-here')
    t.ctx.worker.codexBin = 'kammacron-no-such-codex'
    expect(await options()).toEqual({ claude: null, codex: null })
  })

  test("Settings' tools are the ones the worker runs, KAMMACRON_CLAUDE_BIN's too", async () => {
    const path = async (name: string) => {
      const { tools } = await t.json<{ tools: { name: string; path: string | null }[] }>(
        'GET',
        '/api/system',
      )
      return must(tools.find((tool) => tool.name === name)).path
    }
    // not on the PATH: only its full path finds it
    const bin = join(dir, 'my-claude')
    await Bun.write(bin, '#!/bin/sh\necho 9.9.9\n')
    await chmod(bin, 0o755)
    t.ctx.worker.claudeBin = bin
    expect(await path('claude')).toBe(bin)
    expect(await path('git')).toEndWith('/git')
    t.ctx.worker.claudeBin = join(dir, 'no-claude-here')
    expect(await path('claude')).toBeNull()
  })

  test("a Claude cron job runs as the project's agent, which keeps the board's tools", async () => {
    t.ctx.worker.claudeBin = FAKE_CLAUDE
    await Bun.write(
      join(dir, '.claude', 'agents', 'rev.md'),
      agentFile('rev', 'model: haiku\ntools: Read\n'),
    )
    const post = (body: Record<string, unknown>) =>
      t.call('POST', `/api/projects/${String(projectId)}/schedules`, {
        name: 'review',
        agent: 'claude',
        prompt: 'Review the last commit.',
        cron: '0 * * * *',
        ...body,
      })
    // an agent the project has not, or one for Codex, is refused
    expect((await post({ claude_agent: 'nobody' })).status).toBe(422)
    expect((await post({ agent: 'codex', claude_agent: 'rev' })).status).toBe(422)
    expect((await post({ claude_agent: 'rev' })).status).toBe(200)

    await fire('args')
    const [run] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    const said = JSON.parse(must(run).summary ?? '{}') as {
      agent: string
      agents: Record<string, { prompt: string; tools: string[]; model: string }>
      model: string
    }
    expect(said.agent).toBe('rev')
    expect(said.model).toBe('haiku') // the agent's own, as the schedule names none
    expect(said.agents['rev']?.prompt).toBe('You review code.')
    expect(said.agents['rev']?.tools).toEqual(['Read', 'mcp__kammacron'])

    // the run told how much of Claude's usage is spent: the limits say so, from this run
    const limits = await t.json<{
      claude: { windows: { key: string; used: number }[]; run_id: number } | null
    }>('GET', '/api/limits')
    expect(limits.claude?.windows.map((w) => [w.key, w.used])).toEqual([
      ['five_hour', 0.28],
      ['seven_day', 0.6],
    ])
    expect(limits.claude?.run_id).toBe(must(run).id)

    // the agent's file gone: the run fails and says why
    await rm(join(dir, '.claude'), { recursive: true })
    await fire('args')
    const [failed] = await runService(listRuns(t.ctx.db, { project_id: projectId }))
    expect(must(failed).status).toBe('failed')
    expect(must(failed).error).toContain('no Claude Code agent "rev"')
  })
})
