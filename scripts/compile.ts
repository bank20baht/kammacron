/**
 * A single-file binary: `bun run compile` → dist/bin/kammacron-<os>-<arch> (or --target, e.g.
 * bun-linux-x64). Bun embeds files imported `with { type: 'file' }`; this script generates an entry
 * that imports every migration, the built web app and PGlite's wasm and data that way, unpacks
 * them under <data>/app/<version>-<hash of the files>/ on first start, and then runs the CLI.
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

const root = join(import.meta.dir, '..')
const server = join(root, 'apps', 'server')
const web = join(root, 'apps', 'web', 'dist', 'web', 'browser')
const work = join(root, 'dist', 'compile')
const target = process.argv.find((a) => a.startsWith('--target='))?.slice('--target='.length)

const run = async (cmd: string[], cwd: string) => {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(' ')} failed`)
}
const walk = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true })).flatMap((d) => [d]).length === 0
    ? []
    : (
        await Promise.all(
          (await readdir(dir, { withFileTypes: true })).map((d) =>
            d.isDirectory() ? walk(join(dir, d.name)) : Promise.resolve([join(dir, d.name)]),
          ),
        )
      ).flat()

await rm(work, { recursive: true, force: true })
await mkdir(work, { recursive: true })
await run(['bun', 'run', 'build'], join(root, 'apps', 'web'))

const pglite = dirname(Bun.resolveSync('@electric-sql/pglite', server))
/**
 * `git describe` as a version: on the tag v0.2.0 it is 0.2.0; five commits on, or with edits not
 * committed, 0.2.0+5.gabc1234.dirty. What follows the `+` is not part of the order of versions, so
 * such a build is told of 0.2.1 when it comes and never of the 0.2.0 it was built on.
 */
const describedVersion = (described: string) => {
  // from the end: the mark of edits not committed, then how far past the tag this commit is
  const dirty = described.endsWith('-dirty')
  const clean = dirty ? described.slice(0, -'-dirty'.length) : described
  const past = /-(\d+)-(g[0-9a-f]+)$/.exec(clean)
  const tag = past ? clean.slice(0, past.index) : clean
  const version = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag)?.[1]
  if (!version) return null
  const build = [past?.[1], past?.[2], dirty ? 'dirty' : undefined].filter(Boolean).join('.')
  return build ? `${version}+${build}` : version
}
const described = async () => {
  const proc = Bun.spawn(['git', 'describe', '--tags', '--always', '--dirty'], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const text = (await new Response(proc.stdout).text()).trim()
  return (await proc.exited) === 0 ? describedVersion(text) : null
}
/**
 * The version the binary calls itself, as the npm package gets its own: the release's
 * (`KAMMACRON_VERSION`, set from the tag), else what git says of this commit. Never the root
 * package.json's, which no release ever changes: every binary would be "0.0.1", told of an update
 * for ever. With no tag to go by it is a source checkout's, which is never told of one.
 */
const version = process.env['KAMMACRON_VERSION'] ?? (await described()) ?? '0.0.0-dev'
const assets: [string, string][] = [
  // without the snapshots: only drizzle-kit reads them, to write the next migration
  ...(await walk(join(server, 'drizzle')))
    .filter((f) => !f.endsWith('_snapshot.json'))
    .map((f): [string, string] => [`drizzle/${relative(join(server, 'drizzle'), f)}`, f]),
  ...(await walk(web)).map((f): [string, string] => [`web/${relative(web, f)}`, f]),
].sort(([a], [b]) => (a < b ? -1 : 1))
/**
 * What the embedded files are, in a few characters: the folder they are unpacked into is named
 * by it, so a binary never starts on the migrations and web app an older one left there, whatever
 * the two call themselves.
 */
const contents = createHash('sha256')
for (const [name, file] of assets) {
  contents.update(name)
  contents.update(new Uint8Array(await Bun.file(file).arrayBuffer()))
}
const unpackedAs = `${version}-${contents.digest('hex').slice(0, 12)}`
const lines = [
  "import { chmod, mkdir, writeFile } from 'node:fs/promises'",
  "import { homedir } from 'node:os'",
  "import { dirname, join } from 'node:path'",
  `import pgliteWasm from ${JSON.stringify(join(pglite, 'pglite.wasm'))} with { type: 'file' }`,
  `import initdbWasm from ${JSON.stringify(join(pglite, 'initdb.wasm'))} with { type: 'file' }`,
  `import pgliteData from ${JSON.stringify(join(pglite, 'pglite.data'))} with { type: 'file' }`,
  `import { usePgliteAssets } from ${JSON.stringify(join(server, 'src', 'db', 'index.ts'))}`,
  ...assets.map(
    ([, file], i) => `import a${String(i)} from ${JSON.stringify(file)} with { type: 'file' }`,
  ),
  `const ASSETS: [string, string][] = [${assets.map(([name], i) => `[${JSON.stringify(name)}, a${String(i)}]`).join(', ')}]`,
  `import { parse } from ${JSON.stringify(join(server, 'src', 'cli', 'args.ts'))}`,
  `import { failure } from ${JSON.stringify(join(server, 'src', 'cli', 'errors.ts'))}`,
  `process.env['KAMMACRON_VERSION'] ??= ${JSON.stringify(version)}`,
  'const input = await Promise.resolve().then(() => parse(Bun.argv.slice(2))).catch(failure)',
  "if (input.key === 'start') {",
  "const dataDir = input.values['data-dir'] ?? process.env['KAMMACRON_DATA_DIR'] ?? join(homedir(), '.kammacron')",
  `const app = join(dataDir, 'app', ${JSON.stringify(unpackedAs)})`,
  // the data dir holds secrets and the database: closed before anything is put in it
  'await mkdir(dataDir, { recursive: true, mode: 0o700 })',
  'await chmod(dataDir, 0o700)',
  "if (!(await Bun.file(join(app, 'ok')).exists())) {",
  '  for (const [name, file] of ASSETS) {',
  '    await mkdir(dirname(join(app, name)), { recursive: true })',
  '    await writeFile(join(app, name), new Uint8Array(await Bun.file(file).arrayBuffer()))',
  '  }',
  "  await writeFile(join(app, 'ok'), '')",
  '}',
  "process.env['KAMMACRON_MIGRATIONS'] ??= join(app, 'drizzle')",
  "process.env['KAMMACRON_WEB_DIR'] ??= join(app, 'web')",
  'usePgliteAssets({',
  '  pgliteWasmModule: await WebAssembly.compile(await Bun.file(pgliteWasm).arrayBuffer()),',
  '  initdbWasmModule: await WebAssembly.compile(await Bun.file(initdbWasm).arrayBuffer()),',
  '  fsBundle: new Blob([await Bun.file(pgliteData).arrayBuffer()]),',
  '})',
  '}',
  `await import(${JSON.stringify(join(server, 'src', 'cli.ts'))})`,
]
await writeFile(join(work, 'entry.ts'), `${lines.join('\n')}\n`)

const name = `kammacron-${target?.replace(/^bun-/, '') ?? `${process.platform}-${process.arch}`}`
const outfile = join(root, 'dist', 'bin', name)
await mkdir(dirname(outfile), { recursive: true })
await run(
  [
    'bun',
    'build',
    join(work, 'entry.ts'),
    '--compile',
    '--minify',
    // never the current folder's .env or bunfig.toml: they could run code as the owner
    '--no-compile-autoload-dotenv',
    '--no-compile-autoload-bunfig',
    ...(target ? ['--target', target] : []),
    '--outfile',
    outfile,
  ],
  server,
)
console.log(`${outfile} (kammacron ${version}, ${String(assets.length)} embedded files)`)
