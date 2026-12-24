import { tryFile } from '../effect/run'
import { Effect } from 'effect'
import { join, resolve, basename } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import type { Args } from './args'
import type { Client } from './client'
import { CliError, usage } from './errors'
import { clean, print, table } from './output'

export type Context = Args & Client & { dataDir: string }

export const numberOf = (value: string | undefined, min = 1, max = 2147483647) => {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max || !value?.trim())
    return usage(`Expected an integer from ${String(min)} to ${String(max)}`)
  return n
}
export const choice = <T extends string>(input: string | undefined, choices: readonly T[]) =>
  choices.find((item) => item === input) ?? usage('Choose ' + choices.join(', '))

const selected = (ctx: Context) => join(ctx.dataDir, 'current-project')
const readSelection = (ctx: Context) =>
  tryFile('read', selected(ctx), () => Bun.file(selected(ctx)).text()).pipe(
    Effect.orElseSucceed(() => null),
  )
export const projectOf = Effect.fn('context.projectOf')(function* (ctx: Context, slug?: string) {
  const all = yield* ctx.request('get', 'projects')
  const wanted =
    slug ?? ctx.values.project ?? process.env['KAMMACRON_PROJECT'] ?? (yield* readSelection(ctx))
  const found = wanted
    ? (all.find((p) => p.slug === wanted) ?? all.find((p) => String(p.id) === wanted))
    : (all.find((p) => p.repo_path === process.cwd()) ?? (all.length === 1 ? all[0] : undefined))
  if (!found)
    return yield* Effect.fail(
      new CliError(
        4,
        wanted ? 'No active project ' + wanted : 'Select --project SLUG or run kammacron init',
      ),
    )
  return found
})

const createProject = Effect.fn('context.createProject')(function* (ctx: Context) {
  const path = resolve(ctx.values.path ?? '.')
  if (!(yield* tryFile('stat', path, () => stat(path).catch(() => null)))?.isDirectory())
    return usage('Directory does not exist: ' + path)
  const slug =
    ctx.args[0] ??
    basename(path)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, 63)
  // a folder named in another script (งาน) or in signs alone leaves no letter to make one from
  if (!slug)
    return usage(
      `The directory name "${basename(path)}" gives no slug (a-z, 0-9 and "-"). Pass one: kammacron ${ctx.key} <slug> --path ${path}`,
    )
  const body = { slug, name: slug, repo_path: path }
  if (ctx.values['dry-run']) {
    print(ctx.values, body)
    return
  }
  const existing =
    ctx.key === 'init'
      ? (yield* ctx.request('get', 'projects')).find((p) => p.slug === slug)
      : undefined
  if (existing && existing.repo_path !== path)
    return yield* Effect.fail(new CliError(6, 'That slug points to another directory'))
  const p = existing ?? (yield* ctx.request('post', 'projects', { body }))
  if (ctx.key === 'init')
    yield* tryFile('writeFile', selected(ctx), () =>
      writeFile(selected(ctx), p.slug, { mode: 0o600 }),
    )
  print(ctx.values, p, clean(p.slug + '  ' + path), p.id)
})
export const projects = Effect.fn('context.projects')(function* (ctx: Context) {
  const { request, key, args, values: v } = ctx
  if (key === 'project add' || key === 'init') return yield* createProject(ctx)
  if (key === 'project list') {
    const rows = yield* request('get', 'projects', { query: { archived: !!v.archived } })
    print(
      v,
      rows,
      table([
        ['ID', 'PROJECT', 'DIRECTORY', 'WORKER'],
        ...rows.map((p) => [p.id, p.slug, p.repo_path, p.worker_enabled ? 'on' : 'off']),
      ]),
      rows.map((p) => p.id).join('\n'),
    )
    return
  }
  const p = yield* projectOf(ctx, args[0])
  if (key === 'project use')
    yield* tryFile('writeFile', selected(ctx), () =>
      writeFile(selected(ctx), p.slug, { mode: 0o600 }),
    )
  if (key === 'project archive') {
    if (v['dry-run']) {
      print(v, { archive: p.slug })
      return
    }
    if (!v.yes) return usage('Pass --yes to archive ' + p.slug)
    yield* request('patch', 'projects/:id', { id: p.id, body: { archived: true } })
    if ((yield* readSelection(ctx)) === p.slug)
      yield* tryFile('writeFile', selected(ctx), () => writeFile(selected(ctx), ''))
    print(v, { archived: p.slug }, 'Archived ' + p.slug, p.id)
    return
  }
  print(v, p, key === 'project use' ? 'Using ' + p.slug : undefined, p.id)
})
