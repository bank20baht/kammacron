/**
 * Installs dist/package the way a person does and runs it: `bun run pack`, then `bun run smoke`.
 * The tarball goes into an empty folder with `bun add` (its dependencies come from the registry,
 * as they will for a user), then `kammacron version` must name the version, and `kammacron start`
 * must come up on an empty data folder: migrations applied, the API answering, the web app served.
 * CI runs this on Linux and macOS, and the release runs it on the very files it publishes.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const pkgDir = join(root, 'dist', 'package')
const { version } = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8')) as {
  version: string
}

const capture = async (cmd: string[], cwd: string) => {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'inherit' })
  const out = await new Response(proc.stdout).text()
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(' ')} failed`)
  return out.trim()
}
/** A port nothing listens on now. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port)
        else reject(new Error('no port'))
      })
    })
  })
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`smoke: ${what}`)
  console.log(`ok: ${what}`)
}

const work = await mkdtemp(join(tmpdir(), 'kammacron-smoke-'))
let server: Bun.Subprocess | undefined
try {
  const tarball = (await capture(['npm', 'pack', '--silent', '--pack-destination', work], pkgDir))
    .split('\n')
    .at(-1)
  const install = join(work, 'install')
  await Bun.write(join(install, 'package.json'), '{}\n')
  await capture(['bun', 'add', join(work, tarball ?? '')], install)
  const bin = join(install, 'node_modules', '.bin', 'kammacron')

  const said = await capture(['bun', bin, 'version'], install)
  expect(said.includes(version), `kammacron version says ${version} (${said})`)

  const port = await freePort()
  const dataDir = join(work, 'data')
  server = Bun.spawn(['bun', bin, 'start', '--port', String(port), '--data-dir', dataDir], {
    cwd: install,
    // a clean start: no database, token or port of the machine it runs on
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: join(work, 'home'),
      KAMMACRON_NO_UPDATE_CHECK: '1',
    },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const base = `http://127.0.0.1:${String(port)}`
  const until = Date.now() + 60_000
  let session: Response | undefined
  while (Date.now() < until && !session) {
    if (server.exitCode !== null)
      throw new Error(`kammacron start exited ${String(server.exitCode)}`)
    session = await fetch(`${base}/api/session`).catch(() => undefined)
    if (!session) await Bun.sleep(250)
  }
  expect(session !== undefined, 'kammacron start answers within a minute')
  expect(session?.status === 401, `no session without the token (${String(session?.status)})`)
  const page = await fetch(`${base}/`)
  const html = await page.text()
  expect(page.status === 200 && html.includes('<app-root'), 'the web app is served')
  const { api_token: token } = JSON.parse(
    await readFile(join(dataDir, 'secrets.json'), 'utf8'),
  ) as { api_token: string }
  const projects = await fetch(`${base}/api/projects`, {
    headers: { authorization: `Bearer ${token}` },
  })
  expect(projects.status === 200, 'the API answers with the token (migrations ran)')
} finally {
  server?.kill()
  await server?.exited
  await rm(work, { recursive: true, force: true })
}
console.log(`smoke: kammacron ${version} installs and starts`)
