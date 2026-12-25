import { Effect } from 'effect'
import { AGENTS, OVERLAPS, BACKOFF, MISSED, DUPLICATES } from '../db/schema'
import { knownTimezone, nextCron, parseCron } from '../services/cron'
import { choice, numberOf, projectOf, type Context } from './context'
import { usage, CliError } from './errors'
import { clean, print, table } from './output'
import type { Args } from './args'

const minutes = (s: string) => {
  const match = /^(\d+)(m|h|d)?$/.exec(s)
  if (!match) return usage('Use a duration like 10m, 2h or 1d')
  return numberOf(match[1]) * (match[2] === 'h' ? 60 : match[2] === 'd' ? 1440 : 1)
}
const describe = ({
  minute,
  hour,
  dom,
  dow,
  month,
  domAny,
  dowAny,
}: ReturnType<typeof parseCron>) => {
  const clock = (value: Set<number>, full: number) =>
    value.size === full ? '*' : [...value].map((n) => String(n).padStart(2, '0')).join(',')
  const time =
    minute.size === 60 && hour.size === 24
      ? 'Every minute'
      : 'At ' + clock(hour, 24) + ':' + clock(minute, 60)
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    .filter((_, i) => dow.has(i))
    .join(',')
  const days = [domAny ? '' : 'day ' + [...dom].join(','), dowAny ? '' : weekdays].filter(Boolean)
  return [
    time,
    days.join(' or ') || 'daily',
    month.size === 12 ? '' : 'month ' + [...month].join(','),
  ]
    .filter(Boolean)
    .join(' · ')
}
export const explain = ({ args: [expr = ''], values: v }: Args) => {
  const timezone = v.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  if (!knownTimezone(timezone)) return usage('Unknown timezone ' + timezone)
  const count = numberOf(v.limit ?? '5', 1, 100)
  try {
    const cron = parseCron(expr)
    const times: string[] = []
    let now = new Date()
    for (let i = 0; i < count; i++) {
      const next = nextCron(expr, now, timezone)
      if (!next) return usage('Expression never runs')
      times.push(next.toISOString())
      now = next
    }
    const description = describe(cron)
    print(
      v,
      { expression: expr, timezone, description, times },
      [
        description,
        timezone,
        ...times.map((s) => new Date(s).toLocaleString('sv-SE', { timeZone: timezone })),
      ].join('\n'),
    )
  } catch (e) {
    throw new CliError(2, e instanceof Error ? e.message : 'Bad cron expression')
  }
}
const executor = (v: Args['values']) => {
  const selected = [v.ssh, v.docker, v.local].filter(Boolean)
  if (selected.length > 1) return usage('Choose one of --ssh, --docker or --local')
  return selected.length ? { ssh_host: v.ssh ?? null, docker_image: v.docker ?? null } : {}
}
const policy = (v: Args['values']) => ({
  ...(v.missed ? { missed: choice(v.missed, MISSED) } : {}),
  ...(v.backoff ? { backoff: choice(v.backoff, BACKOFF) } : {}),
  ...(v['suspend-after']
    ? { suspend_after_failures: numberOf(v['suspend-after'], 1, 100000) }
    : {}),
  ...(v['notify-after'] ? { notify_after_failures: numberOf(v['notify-after'], 2, 100000) } : {}),
})
const template = (v: Args['values']) =>
  v['create-card']
    ? {
        title: v['create-card'],
        body: v.body ?? '',
        tags: v.tag ?? [],
        owner: choice(v.owner ?? 'human', ['human', 'auto-pilot'] as const),
        duplicate: choice(v.duplicate ?? 'skip-if-open', DUPLICATES),
      }
    : null
/** What the job runs, when a flag names it; the others go, since a job runs one thing. */
const runner = (v: Args['values']) => {
  if (!(v.command ?? v.url ?? v.agent ?? v.playbook ?? v['create-card'])) return {}
  return {
    create_card: template(v),
    command: v.command ?? null,
    agent: v.agent ? choice(v.agent, AGENTS) : null,
    playbook: v.playbook ?? null,
    url: v.url ?? null,
    // where a command runs goes with the command: a URL check or an agent has no host
    ...(v.command ? {} : { ssh_host: null, docker_image: null }),
  }
}
const fields = (v: Args['values']) => {
  if (v.cron && v.every) return usage('Choose --cron or --every')
  // a failing command or URL opens a card whether this is passed or not: the flag is still taken
  // (and checked) for the scripts that pass it, and `--tag` names that card's tags
  if (v['on-failure']) choice(v['on-failure'], ['create-card'])
  return {
    ...runner(v),
    ...executor(v),
    ...policy(v),
    ...(v.every ? { cron: null, interval_minutes: minutes(v.every), random_minutes: 0 } : {}),
    ...(v.cron ? { cron: v.cron } : {}),
    ...(v.timezone ? { timezone: v.timezone } : {}),
    ...(v.prompt ? { prompt: v.prompt } : {}),
    ...(v['use-board'] ? { use_board: true } : {}),
    ...(v.retries ? { retries: numberOf(v.retries, 0, 5) } : {}),
    ...(v.timeout ? { timeout_minutes: minutes(v.timeout) } : {}),
    ...(v.overlap ? { overlap: choice(v.overlap, OVERLAPS) } : {}),
    ...(v.tag ? { card_tags: v.tag } : {}),
  }
}
const schedule = 'schedules/:id'
const projectSchedules = 'projects/:id/schedules'
const save = Effect.fn('cron.save')(function* (ctx: Context) {
  const {
    key,
    request,
    values: v,
    args: [first = ''],
  } = ctx
  const patch = fields(v)
  const adding = key === 'cron add'
  if (adding && !v.cron && !v.every) return usage('Specify --cron or --every')
  if (adding && !Object.keys(runner(v)).length) return usage('Specify a job type')
  if (!Object.keys(patch).length) return usage('Specify a change')
  const id = adding ? (yield* projectOf(ctx)).id : numberOf(first)
  if (v['dry-run']) {
    print(v, { id, ...patch, ...(adding ? { name: first } : {}) })
    return
  }
  const job = adding
    ? yield* request('post', projectSchedules, { id, body: { ...patch, name: first } })
    : yield* request('patch', schedule, { id, body: patch })
  print(v, job, clean('#' + String(job.id) + ' ' + job.name), job.id)
})

export const cron = Effect.fn('cron.cron')(function* (ctx: Context) {
  const { key, request, values: v } = ctx
  if (key === 'cron add' || key === 'cron edit') return yield* save(ctx)
  if (key === 'cron list') {
    const rows = yield* request('get', projectSchedules, { id: (yield* projectOf(ctx)).id })
    print(
      v,
      rows,
      table([
        ['ID', 'NAME', 'WHEN', 'NEXT', 'RESULT'],
        ...rows.map((s) => [
          s.id,
          s.name,
          s.cron ?? String(s.interval_minutes) + 'm',
          s.enabled ? (s.next_run_at ?? 'due') : 'off',
          s.running_count > 0 ? 'running' : s.last_result,
        ]),
      ]),
      rows.map((s) => s.id).join('\n'),
    )
    return
  }
  const id = numberOf(ctx.args[0])
  if (key === 'cron show') {
    print(v, yield* request('get', schedule, { id }), undefined, id)
    return
  }
  if (key === 'cron run') yield* request('post', 'schedules/:id/run-now', { id })
  else if (key === 'cron stop') yield* request('post', 'schedules/:id/stop', { id })
  else yield* request('patch', schedule, { id, body: { enabled: key === 'cron enable' } })
  print(v, { id, action: key }, key + ' #' + String(id), id)
})
