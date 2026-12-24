import { tryFile } from '../effect/run'
import { Effect } from 'effect'
import { stat } from 'node:fs/promises'
import { serviceInstalled } from '../service'
import { connect } from './client'
import { terminal, completion } from './terminal'
import { cards } from './cards'
import { numberOf, projects, projectOf, type Context } from './context'
import { cron, explain } from './cron'
import { configuration, validateFile } from './config'
import { integration } from './integrations'
import { runs } from './run'
import { print } from './output'
import type { Args } from './args'

const doctor = Effect.fn('dispatch.doctor')(function* (ctx: Context) {
  const { request } = ctx
  const [system, status, installed, all] = yield* Effect.all(
    [
      request('get', 'system'),
      request('get', 'status'),
      serviceInstalled(),
      request('get', 'projects'),
    ],
    { concurrency: 'unbounded' },
  )
  const directories = yield* Effect.forEach(
    all,
    ({ slug, repo_path: path }) =>
      Effect.gen(function* () {
        const info = path
          ? yield* tryFile('stat', path, () => stat(path)).pipe(Effect.orElseSucceed(() => null))
          : null
        return { project: slug, path, exists: info?.isDirectory() ?? false }
      }),
    { concurrency: 16 },
  )
  print(ctx.values, { database: 'connected', installed, system, status, directories })
})
const worker = Effect.fn('dispatch.worker')(function* (ctx: Context) {
  const { request, key, values: v } = ctx
  if (key === 'worker limits') {
    print(v, yield* request('get', 'limits'))
    return
  }
  const id = (yield* projectOf(ctx)).id
  if (key === 'worker configure')
    yield* request('patch', 'projects/:id', {
      id,
      body: { job_limit: numberOf(v['job-limit'], 1, 16) },
    })
  else if (key === 'worker run-now') yield* request('post', 'projects/:id/run-now', { id })
  else
    yield* request('patch', 'projects/:id', {
      id,
      body: { worker_enabled: key === 'worker enable' },
    })
  print(v, { id, action: key }, key + ' #' + String(id), id)
})
export const dispatch = Effect.fn('dispatch.dispatch')(function* (input: Args, dataDir: string) {
  const { key, values: v } = input
  if (key === 'completion') {
    console.log(completion(input.args[0]))
    return
  }
  if (key === 'cron explain') {
    explain(input)
    return
  }
  if (key === 'validate') return yield* validateFile(input)
  const ctx = { ...input, dataDir, ...(yield* connect(dataDir)) }
  const group = key.split(' ')[0]
  if (['plan', 'apply', 'export'].includes(key)) return yield* configuration(ctx)
  if (key === 'doctor') return yield* doctor(ctx)
  if (group === 'hook' || group === 'rule' || key === 'card link') return yield* integration(ctx)
  if (group === 'project' || group === 'init') return yield* projects(ctx)
  if (key === 'tui' || v.watch) return yield* terminal(ctx)
  if (group === 'card' || group === 'board') return yield* cards(ctx)
  if (group === 'run' || key === 'stop' || key === 'cron history') return yield* runs(ctx)
  if (group === 'cron') return yield* cron(ctx)
  if (['pause', 'resume', 'worker pause', 'worker resume'].includes(key)) {
    return yield* pause(ctx)
  }
  return yield* worker(ctx)
})

const pause = Effect.fn('dispatch.pause')(function* (ctx: Context) {
  const { key, values: v } = ctx
  const paused = key.endsWith('pause')
  yield* ctx.request('patch', 'settings', { body: { paused } })
  const stopped = v['stop-running'] ? yield* ctx.request('post', 'executions/stop') : {}
  print(v, { paused, ...stopped }, paused ? 'Paused' : 'Resumed')
})
