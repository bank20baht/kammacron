import { tryParse, tryFile } from '../effect/run'
import { Effect } from 'effect'
import { parseConfig } from '../services/config'
import { scheduleFields } from '../routes/schedule-schema'
import type { Args } from './args'
import { projectOf, type Context } from './context'
import { CliError } from './errors'
import { print } from './output'

const read = Effect.fn('config.read')((input: Args) => {
  const path = input.values.file ?? 'kammacron.yaml'
  return tryFile('read', path, () => Bun.file(path).text()).pipe(
    Effect.flatMap((text) =>
      tryParse(path, () => {
        const raw: unknown = Bun.YAML.parse(text)
        return { raw, parsed: parseConfig(raw) }
      }),
    ),
    Effect.mapError(
      ({ cause }) => new CliError(2, cause instanceof Error ? cause.message : 'Invalid YAML'),
    ),
  )
})
export const validateFile = Effect.fn('config.validateFile')(function* (input: Args) {
  const { parsed } = yield* read(input)
  print(
    input.values,
    { valid: true, schedules: parsed.schedules.length },
    'Valid schedules  ' + String(parsed.schedules.length),
  )
})

export const configuration = Effect.fn('config.configuration')(function* (ctx: Context) {
  const { values: v, request } = ctx
  if (ctx.key === 'export') {
    const project = yield* projectOf(ctx)
    const rows = yield* request('get', 'projects/:id/schedules', { id: project.id })
    const data = {
      project: project.slug,
      schedules: rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([k]) => Object.hasOwn(scheduleFields, k))),
      ),
    }
    print(v, data, Bun.YAML.stringify(data, null, 2))
    return
  }
  const { raw, parsed } = yield* read(ctx)
  const project = yield* projectOf(ctx, v.project ?? parsed.project)
  const plan = yield* request('post', 'projects/:id/config', {
    id: project.id,
    body: { config: raw, apply: ctx.key === 'apply' && !v['dry-run'] },
  })
  print(v, plan)
})
