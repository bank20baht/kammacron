/**
 * Builds the npm package `kammacron` into dist/package: the server and CLI bundled for Bun
 * (dependencies stay external, so PGlite finds its wasm and data files), the migrations, the web
 * app, a package.json with the bin, and the README. `bun run pack` then `npm publish dist/package`.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const out = join(root, 'dist', 'package')
const server = join(root, 'apps', 'server')
const run = async (cmd: string[], cwd: string) => {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(' ')} failed`)
}

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

await run(['bun', 'run', 'build'], join(root, 'apps', 'web'))
await run(
  [
    'bun',
    'build',
    'src/cli.ts',
    '--target',
    'bun',
    '--packages',
    'external',
    '--outfile',
    join(out, 'cli.js'),
  ],
  server,
)
// the SQL and the journal that orders it; the snapshots (nine tenths of the folder) are only
// what drizzle-kit compares the schema with when it writes the next migration
await cp(join(server, 'drizzle'), join(out, 'drizzle'), {
  recursive: true,
  filter: (source) => !source.endsWith('_snapshot.json'),
})
await cp(join(root, 'apps', 'web', 'dist', 'web', 'browser'), join(out, 'web'), { recursive: true })

const PACKAGE_JSON = 'package.json'
const serverPkg = JSON.parse(await readFile(join(server, PACKAGE_JSON), 'utf8')) as {
  dependencies: Record<string, string>
}
/**
 * The version of a dependency this build was made and tested with. The package has no lockfile
 * (an installed package's is ignored), so a range here (`^0.4.0`) would let an install made next
 * month run on versions nobody ran the tests on: each is named exactly instead. What those
 * packages depend on in turn still follows their own ranges.
 */
const installed = async (name: string) => {
  for (const base of [join(server, 'node_modules'), join(root, 'node_modules')]) {
    const file = Bun.file(join(base, name, PACKAGE_JSON))
    if (await file.exists()) return ((await file.json()) as { version: string }).version
  }
  throw new Error(`${name} is not installed: run bun install first`)
}
const dependencies = Object.fromEntries(
  await Promise.all(
    Object.keys(serverPkg.dependencies).map(async (name) => [name, await installed(name)] as const),
  ),
)
const rootPkg = JSON.parse(await readFile(join(root, PACKAGE_JSON), 'utf8')) as {
  version?: string
}
const version = process.env['KAMMACRON_VERSION'] ?? rootPkg.version ?? '0.0.1'
const pkg = {
  name: 'kammacron',
  version,
  description:
    'Self-hosted Kanban and cron with a CLI and web app for recurring cards, commands, URL checks, Claude and Codex',
  type: 'module',
  bin: { kammacron: 'cli.js' },
  files: ['cli.js', 'drizzle', 'web', 'README.md', 'LICENSE'],
  engines: { bun: '>=1.3.0' },
  license: 'MIT',
  repository: { type: 'git', url: 'git+https://github.com/bank20baht/kammacron.git' },
  homepage: 'https://kammacron.pages.dev',
  bugs: { url: 'https://github.com/bank20baht/kammacron/issues' },
  keywords: ['kanban', 'cron', 'scheduler', 'claude', 'codex', 'mcp', 'agents', 'self-hosted'],
  dependencies,
}
await writeFile(join(out, PACKAGE_JSON), `${JSON.stringify(pkg, null, 2)}\n`)
await cp(join(root, 'README.md'), join(out, 'README.md'))
await cp(join(root, 'LICENSE'), join(out, 'LICENSE'))
// the bin needs a shebang Bun reads
const cli = await readFile(join(out, 'cli.js'), 'utf8')
if (!cli.startsWith('#!'))
  await writeFile(
    join(out, 'cli.js'),
    `#!/usr/bin/env -S bun --no-env-file --config=/dev/null\n${cli}`,
  )
console.log(`dist/package: kammacron ${version}`)
