import { and, asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import { DEFAULT_PLAYBOOK_NAME, projects, runs, type Playbook } from '../db/schema'
import { runService } from '../effect/run'
import { gitIn, localGit } from '../worker/git'
import { approveMcpServers } from '../worker/mcp-approvals'
import { conflict, invalid, notFound } from './errors'
import { removeProject } from './retention'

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
      const error = checkSlug(input.slug) ?? checkPlaybooks(input.playbooks)
      if (error) return yield* error
      const [taken] = yield* Effect.promise(async () =>
        db.select({ id: projects.id }).from(projects).where(eq(projects.slug, input.slug)),
      )
      if (taken) return yield* conflict('SLUG_TAKEN', `slug "${input.slug}" is taken`)
      const project = firstRow(
        yield* Effect.promise(async () => db.insert(projects).values(input).returning()),
      )
      if (input.enabled_mcp_servers !== undefined)
        yield* Effect.promise(() => approveMcpServers(dataDir, project))
      return project
    }),

  update: (db: Executor, id: number, patch: ProjectPatch, dataDir: string) =>
    Effect.gen(function* () {
      const error =
        (patch.slug === undefined ? undefined : checkSlug(patch.slug)) ??
        checkPlaybooks(patch.playbooks)
      if (error) return yield* error
      yield* projectService.get(db, id)
      const project = firstRow(
        yield* Effect.promise(async () =>
          db.update(projects).set(patch).where(eq(projects.id, id)).returning(),
        ),
      )
      if (patch.enabled_mcp_servers !== undefined)
        yield* Effect.promise(() => approveMcpServers(dataDir, project))
      return project
    }),

  git: (db: Executor, id: number, environment: () => Promise<Record<string, string>>) =>
    Effect.gen(function* () {
      const { repo_path: path } = yield* projectService.get(db, id)
      if (!path) return { repo: false, branch: null, dirty: false, ahead: null, behind: null }
      const env = yield* Effect.promise(environment)
      return yield* Effect.promise(() => localGit(gitIn(path, env)))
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
      yield* Effect.promise(() => removeProject(db, dataDir, project.id))
      return { ok: true as const }
    }),
}

export const getProject = (db: Executor, id: number) => runService(projectService.get(db, id))
