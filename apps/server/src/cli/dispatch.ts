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
import { dual } from '../effect/bridge'

const doctor = async (ctx: Context) => {
  const { request } = ctx
  const [system, status, installed, all] = await Promise.all([
    dual(request('get', 'system')),
    dual(request('get', 'status')),
    dual(serviceInstalled()),
    dual(request('get', 'projects')),
  ])
  const directories = await Promise.all(
    all.map(async (p) => ({
      project: p.slug,
      path: p.repo_path,
      exists: p.repo_path
        ? ((await stat(p.repo_path).catch(() => null))?.isDirectory() ?? false)
        : false,
    })),
  )
  print(ctx.values, { database: 'connected', installed, system, status, directories })
}
const worker = async (ctx: Context) => {
  const { request, key, values: v } = ctx
  if (key === 'worker limits') {
    print(v, await dual(request('get', 'limits')))
    return
  }
  const id = (await dual(projectOf(ctx))).id
  if (key === 'worker configure')
    await dual(
      request('patch', 'projects/:id', {
        id,
        body: { job_limit: numberOf(v['job-limit'], 1, 16) },
      }),
    )
  else if (key === 'worker run-now') await dual(request('post', 'projects/:id/run-now', { id }))
  else
    await dual(
      request('patch', 'projects/:id', {
        id,
        body: { worker_enabled: key === 'worker enable' },
      }),
    )
  print(v, { id, action: key }, key + ' #' + String(id), id)
}
export const dispatch = async (input: Args, dataDir: string) => {
  const { key, values: v } = input
  if (key === 'completion') {
    console.log(completion(input.args[0]))
    return
  }
  if (key === 'cron explain') {
    explain(input)
    return
  }
  if (key === 'validate') return dual(validateFile(input))
  const ctx = { ...input, dataDir, ...(await dual(connect(dataDir))) }
  const group = key.split(' ')[0]
  if (['plan', 'apply', 'export'].includes(key)) return dual(configuration(ctx))
  if (key === 'doctor') return doctor(ctx)
  if (group === 'hook' || group === 'rule' || key === 'card link') return dual(integration(ctx))
  if (group === 'project' || group === 'init') return dual(projects(ctx))
  if (key === 'tui' || v.watch) return dual(terminal(ctx))
  if (group === 'card' || group === 'board') return dual(cards(ctx))
  if (group === 'run' || key === 'stop' || key === 'cron history') return dual(runs(ctx))
  if (group === 'cron') return dual(cron(ctx))
  if (['pause', 'resume', 'worker pause', 'worker resume'].includes(key)) {
    return pause(ctx)
  }
  return worker(ctx)
}

const pause = async (ctx: Context) => {
  const { key, values: v } = ctx
  const paused = key.endsWith('pause')
  await dual(ctx.request('patch', 'settings', { body: { paused } }))
  const stopped = v['stop-running'] ? await dual(ctx.request('post', 'executions/stop')) : {}
  print(v, { paused, ...stopped }, paused ? 'Paused' : 'Resumed')
}
