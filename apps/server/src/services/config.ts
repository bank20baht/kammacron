import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { getSchemaValidator, t } from 'elysia'
import { isDeepStrictEqual } from 'node:util'
import type { Executor } from '../db'
import { projects, schedules } from '../db/schema'
import { transaction, tryDb, trySync } from '../effect/run'
import { scheduleFields } from '../routes/schedule-schema'
import { invalid, notFound } from './errors'
import { knownTimezone, nextCron } from './cron'
import { checkSchedule, createSchedule, shapeProblem, updateSchedule } from './schedules'

const strict = { additionalProperties: false }
const everyField = t.Object(scheduleFields)
const configSchema = t.Object(
  {
    project: t.Optional(t.String({ minLength: 1 })),
    timezone: t.Optional(t.String()),
    schedules: t.Array(
      t.Composite(
        [
          t.Object({
            name: scheduleFields.name,
            // a failing command or URL opens a card whether this is written or not: the key is
            // kept for the files that have it, and for the tags it gives that card
            on_failure: t.Optional(
              t.Object(
                { create_card: t.Literal(true), tags: t.Optional(t.Array(t.String())) },
                strict,
              ),
            ),
          }),
          t.Partial(t.Omit(everyField, ['name'])),
        ],
        strict,
      ),
      { maxItems: 500 },
    ),
  },
  strict,
)

/**
 * What a schedule is when the file says no more of it: what one made through the API with the
 * same keys would be. A key taken out of the file goes back to this at the next apply, so the
 * file is all there is to read, and a plan that says "unchanged" means the two agree.
 *
 * Two keys are not here. `timezone` falls back on the file's own. `enabled` is a switch, turned
 * by a person and by the worker (a job suspended after failing too often): an apply that does not
 * name it leaves it as it is, and one that does sets it.
 */
const DEFAULTS: Omit<typeof everyField.static, 'name' | 'timezone' | 'enabled'> = {
  ssh_host: null,
  docker_image: null,
  create_card: null,
  backoff: 'linear',
  missed: 'run-once',
  suspend_after_failures: null,
  notify_after_failures: null,
  command: null,
  url: null,
  expect_status: null,
  playbook: null,
  agent: null,
  fallback_agent: null,
  leftover: null,
  prompt: null,
  use_board: true,
  model: null,
  claude_agent: null,
  cron: null,
  interval_minutes: 1440,
  random_minutes: 0,
  timeout_minutes: null,
  retries: 0,
  overlap: 'skip',
  card_tags: [],
}
const validator = getSchemaValidator(configSchema)
const bad = (message: string) => invalid('INVALID_CONFIG', message)
/** Synchronous, and refuses by throwing: the CLI reads a file with it before it asks the server. */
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
      ...DEFAULTS,
      timezone: config.timezone ?? null,
      ...fields,
      // the tags of the card a failing job opens: `on_failure` gives them, else `card_tags` does
      card_tags: on_failure?.tags ?? fields.card_tags ?? [],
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
export const syncConfig = Effect.fn('config.syncConfig')(function* (
  db: Executor,
  id: number,
  raw: unknown,
  apply: boolean,
) {
  const config = yield* trySync(() => parseConfig(raw))
  return yield* transaction(db, 'config.syncConfig', (tx) =>
    Effect.gen(function* () {
      const [project] = yield* tryDb('config.lockProject', () =>
        tx.select().from(projects).where(eq(projects.id, id)).for('update'),
      )
      if (!project) return yield* notFound('project', id)
      if (config.project && config.project !== project.slug) return yield* bad('Project mismatch')
      const existing = yield* tryDb('config.lockSchedules', () =>
        tx.select().from(schedules).where(eq(schedules.project_id, id)).for('update'),
      )
      const changes = []
      for (const item of config.schedules) {
        const matches = existing.filter((row) => row.name === item.name)
        if (matches.length > 1) return yield* bad('Ambiguous schedule ' + item.name)
        const [old] = matches
        yield* checkSchedule(project, { ...old, ...item })
        const changed = Object.entries(item).filter(
          ([key, v]) => !old || !isDeepStrictEqual(old[key as keyof typeof old], v),
        )
        const action = operation(!!old, changed.length)
        changes.push({
          name: item.name,
          action,
          fields: changed.map(([key]) => key),
          desired: item,
        })
        if (!apply || !changed.length) continue
        if (old) yield* updateSchedule(tx, old.id, Object.fromEntries(changed))
        else yield* createSchedule(tx, id, item)
      }
      return { project: project.slug, applied: apply, changes }
    }),
  )
})
