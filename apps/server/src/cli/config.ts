import { parseConfig } from '../services/config'
import { scheduleFields } from '../routes/schedule-schema'
import type { Args } from './args'
import { projectOf, type Context } from './context'
import { usage } from './errors'
import { print } from './output'
import { dual } from '../effect/bridge'

const read = async (input: Args) => {
  const file = Bun.file(input.values.file ?? 'kammacron.yaml')
  try {
    const raw: unknown = Bun.YAML.parse(await file.text())
    return { raw, parsed: parseConfig(raw) }
  } catch (error) {
    return usage(error instanceof Error ? error.message : 'Invalid YAML')
  }
}

export const validateFile = async (input: Args) => {
  const { parsed } = await read(input)
  print(
    input.values,
    { valid: true, schedules: parsed.schedules.length },
    'Valid schedules  ' + String(parsed.schedules.length),
  )
}

export const configuration = async (ctx: Context) => {
  const { values: v, request } = ctx
  if (ctx.key === 'export') {
    const project = await dual(projectOf(ctx))
    const rows = await dual(request('get', 'projects/:id/schedules', { id: project.id }))
    const data = {
      project: project.slug,
      schedules: rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([k]) => Object.hasOwn(scheduleFields, k))),
      ),
    }
    print(v, data, Bun.YAML.stringify(data, null, 2))
    return
  }
  const { raw, parsed } = await read(ctx)
  const project = await dual(projectOf(ctx, v.project ?? parsed.project))
  const plan = await dual(
    request('post', 'projects/:id/config', {
      id: project.id,
      body: { config: raw, apply: ctx.key === 'apply' && !v['dry-run'] },
    }),
  )
  print(v, plan)
}
