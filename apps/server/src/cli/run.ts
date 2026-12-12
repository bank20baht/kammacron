import { numberOf, projectOf, type Context } from './context'
import { usage } from './errors'
import { clean, print, table } from './output'

const list = async (ctx: Context) => {
  const { values: v } = ctx
  const filter =
    ctx.key === 'cron history'
      ? { schedule_id: numberOf(ctx.args[0]) }
      : v.project
        ? { project_id: (await projectOf(ctx)).id }
        : {}
  const rows = await ctx.request('get', 'executions', {
    query: { ...filter, failed: !!v.failed, limit: numberOf(v.limit ?? '50', 1, 200) },
  })
  print(
    v,
    rows,
    table([
      ['ID', 'KIND', 'STATUS', 'START', 'NAME'],
      ...rows.map((r) => [r.id, r.kind, r.status, r.started_at, r.name]),
    ]),
    rows.map((r) => r.id).join('\n'),
  )
}

export const runs = async (ctx: Context) => {
  const {
    key,
    request,
    args: [ref = ''],
    values: v,
  } = ctx
  if (key === 'run list' || key === 'cron history') return list(ctx)
  if (v.all) {
    if (ref) return usage('Choose an id or --all')
    print(v, await request('post', 'executions/stop'))
    return
  }
  const job = ref.startsWith('job-')
  const id = numberOf(job ? ref.slice(4) : ref)
  if (key === 'run stop' || key === 'stop') {
    await request('post', job ? 'jobs/:id/stop' : 'runs/:id/stop', { id })
    print(v, { stopping: ref }, 'Stopping ' + ref, ref)
    return
  }
  if (key === 'run logs') return logs(ctx, job, id)
  const row = job
    ? await request('get', 'jobs/:id', { id })
    : await request('get', 'runs/:id', { id })
  if (key === 'run retry') {
    await retry(ctx, ref, row)
    print(v, { retry: ref }, 'Requested retry for ' + ref, ref)
    return
  }
  print(v, row, undefined, ref)
}

const retry = async (
  { request }: Context,
  ref: string,
  row: { status: string; schedule_id: number | null; card_id?: number | null; project_id: number },
) => {
  if (row.status === 'running') return usage('Already running')
  if (row.schedule_id !== null)
    await request('post', 'schedules/:id/run-now', { id: row.schedule_id })
  else if (row.card_id != null) {
    const card = await request('get', 'cards/:id', { id: row.card_id })
    if (card.archived || card.human || !['todo', 'review'].includes(card.status))
      return usage('The card must be available or in review')
    if (card.status === 'review')
      await request('post', 'cards/:id/send-back', {
        id: card.id,
        body: { comment: 'Retry requested for run ' + ref },
      })
    await request('post', 'projects/:id/run-now', { id: row.project_id })
  } else return usage('This run has no schedule or card')
}

const logs = async (ctx: Context, job: boolean, id: number) => {
  const { values: v, request } = ctx
  let cursor = 0
  for (;;) {
    const row = job
      ? await request('get', 'jobs/:id', { id })
      : await request('get', 'runs/:id', { id, query: { after: cursor } })
    const batch = 'events' in row ? agentOutput(row.events, cursor) : jobOutput(row, cursor)
    if (batch.text || !v.follow) {
      if (v.json) console.log(JSON.stringify({ text: batch.text, status: row.status }))
      else process.stdout.write(batch.text.split('\n').map(clean).join('\n'))
    }
    cursor = batch.cursor
    if (batch.more) continue
    if (!v.follow || row.status !== 'running') return
    await Bun.sleep(500)
  }
}

const jobOutput = (
  row: { output: string | null; live: { text: string; offset: number } | null },
  cursor: number,
) => {
  const tail = row.live
  if (!tail)
    return { cursor, text: cursor === 0 && row.output ? row.output + '\n' : '', more: false }
  const start = tail.offset - tail.text.length
  return {
    cursor: tail.offset,
    text:
      (cursor < start ? '[earlier output omitted]\n' : '') +
      tail.text.slice(Math.max(0, cursor - start)),
    more: false,
  }
}

const agentOutput = (events: { summary: string; seq: number }[], cursor: number) => ({
  text: events.map((event) => event.summary).join('\n') + (events.length ? '\n' : ''),
  cursor: events.at(-1)?.seq ?? cursor,
  more: events.length === 200,
})
