import { isAbsolute, resolve } from 'node:path'

import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import { DEFAULT_PLAYBOOK_NAME, projects, runs, schedules, type Playbook } from '../db/schema'
import { runService } from '../effect/run'
import { gitIn, localGit } from '../worker/git'
import { approveMcpServers } from '../worker/mcp-approvals'
import { conflict, invalid, notFound } from './errors'
import { removeProject } from './retention'
import { dual } from '../effect/bridge'

export type Project = typeof projects.$inferSelect
export type ProjectInput = Omit<
  typeof projects.$inferInsert,
  'id' | 'created_at' | 'updated_at' | 'last_checked_at' | 'last_check_result'
>
export type ProjectPatch = Partial<ProjectInput>

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/

const checkSlug = (slug: string) => {
  if (!SLUG.test(slug))
    return invalid(
      'BAD_SLUG',
      'slug: lowercase letters, digits and "-", starting with a letter or digit',
    )
  return undefined
}

/** Names unique, and one of them `default`: what a card without a playbook tag runs. */
const checkPlaybooks = (playbooks: readonly Playbook[] | undefined) => {
  if (!playbooks) return
  const names = playbooks.map((p) => p.name)
  const twice = names.find((name, i) => names.indexOf(name) !== i)
  if (twice) return invalid('BAD_PLAYBOOKS', `two playbooks are named "${twice}"`)
  if (!names.includes(DEFAULT_PLAYBOOK_NAME))
    return invalid('BAD_PLAYBOOKS', `one playbook must be named "${DEFAULT_PLAYBOOK_NAME}"`)
  return undefined
}

/**
 * A relative directory would be read from wherever the server happened to be started (`/`, as a
 * service), and `~` is the shell's to fill in, not ours.
 */
const checkRepoPath = (path: string | null | undefined) =>
  path?.trim() && !isAbsolute(path.trim())
    ? invalid(
        'BAD_REPO_PATH',
        'the directory must be an absolute path, like /Users/you/project (not ~/project or ./project)',
      )
    : undefined

/**
 * The directory as it is kept: no `..`, no doubled or trailing slash, so it is the very words the
 * CLI finds a project by (`process.cwd()`); an empty one is no directory.
 */
const keptRepoPath = <T extends { repo_path?: string | null | undefined }>(fields: T): T => {
  if (fields.repo_path === undefined || fields.repo_path === null) return fields
  const path = fields.repo_path.trim()
  return { ...fields, repo_path: path === '' ? null : resolve(path) }
}

/** Another project that has this slug already; `id` is the project being changed, if it is one. */
const slugTaken = (db: Executor, slug: string, id?: number) =>
  Effect.gen(function* () {
    const [taken] = yield* Effect.promise(async () =>
      db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.slug, slug), id === undefined ? undefined : ne(projects.id, id))),
    )
    return taken ? conflict('SLUG_TAKEN', `slug "${slug}" is taken`) : undefined
  })

/**
 * The cron jobs a card's move wakes are the project's own. Another project's would be kept and
 * never woken (the move looks for it among the card's project's), a rule that does nothing.
 */
const checkMoveRules = (
  db: Executor,
  projectId: number | null,
  patch: Pick<ProjectPatch, 'doing_schedule' | 'review_schedule'>,
) =>
  Effect.gen(function* () {
    const ids = [patch.doing_schedule, patch.review_schedule].filter((id) => typeof id === 'number')
    if (ids.length === 0) return undefined
    // a project being made has no cron jobs yet
    const own =
      projectId === null
        ? []
        : yield* Effect.promise(async () =>
            db
              .select({ id: schedules.id })
              .from(schedules)
              .where(and(eq(schedules.project_id, projectId), inArray(schedules.id, ids))),
          )
    const other = ids.find((id) => !own.some((s) => s.id === id))
    return other === undefined
      ? undefined
      : invalid('BAD_RULE', `cron job ${String(other)} is not one of this project's`)
  })

export const projectService = {
  list: (db: Executor, { archived = false } = {}) =>
    Effect.promise(async () =>
      db.select().from(projects).where(eq(projects.archived, archived)).orderBy(asc(projects.name)),
    ),

  get: (db: Executor, id: number) =>
    Effect.gen(function* () {
      const [row] = yield* Effect.promise(async () =>
        db.select().from(projects).where(eq(projects.id, id)),
      )
      if (!row) return yield* notFound('project', id)
      return row
    }),

  create: (db: Executor, input: ProjectInput, dataDir: string) =>
    Effect.gen(function* () {
      const error =
        checkSlug(input.slug) ??
        checkPlaybooks(input.playbooks) ??
        checkRepoPath(input.repo_path) ??
        (yield* slugTaken(db, input.slug)) ??
        (yield* checkMoveRules(db, null, input))
      if (error) return yield* error
      const project = firstRow(
        yield* Effect.promise(async () =>
          db.insert(projects).values(keptRepoPath(input)).returning(),
        ),
      )
      if (input.enabled_mcp_servers !== undefined)
        yield* Effect.promise(() => dual(approveMcpServers(dataDir, project)))
      return project
    }),

  update: (db: Executor, id: number, patch: ProjectPatch, dataDir: string) =>
    Effect.gen(function* () {
      const shape =
        (patch.slug === undefined ? undefined : checkSlug(patch.slug)) ??
        checkPlaybooks(patch.playbooks) ??
        checkRepoPath(patch.repo_path)
      if (shape) return yield* shape
      yield* projectService.get(db, id)
      // asked before the write: the database's own refusal of a slug twice is not a 409
      const refused =
        (patch.slug === undefined ? undefined : yield* slugTaken(db, patch.slug, id)) ??
        (yield* checkMoveRules(db, id, patch))
      if (refused) return yield* refused
      const project = firstRow(
        yield* Effect.promise(async () =>
          db.update(projects).set(keptRepoPath(patch)).where(eq(projects.id, id)).returning(),
        ),
      )
      if (patch.enabled_mcp_servers !== undefined)
        yield* Effect.promise(() => dual(approveMcpServers(dataDir, project)))
      return project
    }),

  git: (db: Executor, id: number, environment: () => Promise<Record<string, string>>) =>
    Effect.gen(function* () {
      const { repo_path: path } = yield* projectService.get(db, id)
      if (!path) return { repo: false, branch: null, dirty: false, ahead: null, behind: null }
      const env = yield* Effect.promise(environment)
      return yield* Effect.promise(() => dual(localGit(gitIn(path, env))))
    }),

  remove: (db: Executor, id: number, confirm: string, dataDir: string) =>
    Effect.gen(function* () {
      const project = yield* projectService.get(db, id)
      if (confirm !== project.name && confirm !== project.slug)
        return yield* invalid('CONFIRM_NAME', "type the project's name to remove it")
      const [running] = yield* Effect.promise(async () =>
        db
          .select({ id: runs.id })
          .from(runs)
          .where(and(eq(runs.project_id, project.id), eq(runs.status, 'running'))),
      )
      if (running)
        return yield* conflict('RUN_GOING', `run ${String(running.id)} is going: stop it first`)
      yield* Effect.promise(() => dual(removeProject(db, dataDir, project.id)))
      return { ok: true as const }
    }),
}

export const getProject = (db: Executor, id: number) => runService(projectService.get(db, id))
