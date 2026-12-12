import { eq } from 'drizzle-orm'
import { getSchemaValidator, t } from 'elysia'
import { isDeepStrictEqual } from 'node:util'
import type { Executor } from '../db'
import { projects, schedules } from '../db/schema'
import { runService } from '../effect/run'
import { scheduleFields } from '../routes/schedule-schema'
import { invalid, notFound } from './errors'
import { knownTimezone, nextCron } from './cron'
import { checkSchedule, scheduleService, shapeProblem } from './schedules'

const strict = { additionalProperties: false }
const configSchema = t.Object(
  {
    project: t.Optional(t.String({ minLength: 1 })),
    timezone: t.Optional(t.String()),
    schedules: t.Array(
      t.Composite(
        [
          t.Object({
            name: scheduleFields.name,
            on_failure: t.Optional(
              t.Object(
                { create_card: t.Literal(true), tags: t.Optional(t.Array(t.String())) },
                strict,
              ),
            ),
          }),
          t.Partial(t.Omit(t.Object(scheduleFields), ['name'])),
        ],
        strict,
      ),
      { maxItems: 500 },
    ),
  },
  strict,
)
const validator = getSchemaValidator(configSchema)
const bad = (message: string) => invalid('INVALID_CONFIG', message)
export const parseConfig = (raw: unknown) => {
  if (!validator.Check(raw))
    throw bad('Invalid schedule fields or types at ' + (validator.Errors(raw).First()?.path ?? '/'))
  const config = raw as typeof configSchema.static
  if (config.timezone && !knownTimezone(config.timezone))
    throw bad('Unknown timezone ' + config.timezone)
  const seen = new Set<string>()
  const rows = config.schedules.map(({ on_failure, ...fields }) => {
    if (seen.has(fields.name)) throw bad('Duplicate schedule ' + fields.name)
    seen.add(fields.name)
    if (!fields.cron && !fields.interval_minutes)
      throw bad(fields.name + ' needs cron or interval_minutes')
    const item = {
      ssh_host: null,
      docker_image: null,
      fallback_agent: null,
      leftover: null,
      claude_agent: null,
      random_minutes: 0,
      agent: null,
      command: null,
      url: null,
      playbook: null,
      create_card: null,
      cron: null,
      timezone: config.timezone ?? null,
      ...fields,
      ...(on_failure ? { card_tags: on_failure.tags ?? [] } : {}),
    }
    const issue = shapeProblem(item)
    if (issue) throw issue
    if (item.agent && !item.prompt?.trim()) throw bad('Missing prompt for ' + item.name)
    if (item.cron && !nextCron(item.cron, new Date(), item.timezone))
      throw bad('Impossible cron for ' + item.name)
    return item
  })
  return { project: config.project, schedules: rows }
}

const operation = (exists: boolean, changes: number) =>
  exists ? (changes ? 'update' : 'unchanged') : 'create'
export const syncConfig = async (db: Executor, id: number, raw: unknown, apply: boolean) => {
  const config = parseConfig(raw)
  return db.transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(eq(projects.id, id)).for('update')
    if (!project) throw notFound('project', id)
    if (config.project && config.project !== project.slug) throw bad('Project mismatch')
    const existing = await tx
      .select()
      .from(schedules)
      .where(eq(schedules.project_id, id))
      .for('update')
    const changes = []
    for (const item of config.schedules) {
      const matches = existing.filter((row) => row.name === item.name)
      if (matches.length > 1) throw bad('Ambiguous schedule ' + item.name)
      const [old] = matches
      await runService(checkSchedule(project, { ...old, ...item }))
      const changed = Object.entries(item).filter(
        ([key, v]) => !old || !isDeepStrictEqual(old[key as keyof typeof old], v),
      )
      const action = operation(!!old, changed.length)
      changes.push({ name: item.name, action, fields: changed.map(([key]) => key), desired: item })
      if (!apply || !changed.length) continue
      if (old) await runService(scheduleService.update(tx, old.id, Object.fromEntries(changed)))
      else await runService(scheduleService.create(tx, id, item))
    }
    return { project: project.slug, applied: apply, changes }
  })
}
