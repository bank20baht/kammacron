import { runService } from '../src/effect/run'
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

import { newLoginCode, useLoginCode } from '../src/auth'
import { banner, bannerText } from '../src/banner'
import { spin } from '../src/spinner'
import { launchdPlist, plistEnv, systemdUnit, unitEnv } from '../src/service'
import { linkedIds, sniffImage } from '../src/services/attachments'
import {
  paceAllowance,
  paceHeld,
  resumeAt,
  weeklyWindow,
  type LimitWindow,
} from '../src/services/limits'
import { staticRoutes } from '../src/static'
import type { Project } from '../src/services/projects'
import { classify, eventsOf, redact, spawnJsonLines } from '../src/worker/claude'
import { checkDir, exec, gitIn, localGit } from '../src/worker/git'
import { addUsage, toolLists } from '../src/worker/runner'

const project = (patch: Partial<Project> = {}) =>
  ({
    allowed_bash: ['Bash(bun test:*)'],
    web_tools: false,
    ...patch,
  }) as Project

describe('a run of more than one Claude step', () => {
  test('keeps what all of them spent, not the last one’s alone', () => {
    const first = {
      input_tokens: 10,
      output_tokens: 200,
      cache_creation: { ephemeral_5m_input_tokens: 5 },
      service_tier: 'standard',
    }
    const second = {
      input_tokens: 1,
      output_tokens: 20,
      cache_creation: { ephemeral_5m_input_tokens: 2, ephemeral_1h_input_tokens: 7 },
      service_tier: 'priority',
      server_tool_use: { web_search_requests: 1 },
    }
    expect(addUsage(addUsage(null, first), second)).toEqual({
      input_tokens: 11,
      output_tokens: 220,
      cache_creation: { ephemeral_5m_input_tokens: 7, ephemeral_1h_input_tokens: 7 },
      service_tier: 'priority',
      server_tool_use: { web_search_requests: 1 },
    })
    // a step that reported nothing (it was cut short) takes nothing away
    expect(addUsage(first, null)).toEqual(first)
  })
})

describe('toolLists', () => {
  test('git as the project decides (push included), what loses work denied, MCP and allowed_bash', () => {
    const { allowed, denied } = toolLists(project(), { kind: 'claude', name: 'Claude' }, ['zvec'])
    expect(allowed).toContain('Edit(./**)')
    expect(allowed).toContain('Grep(./**)')
    for (const bare of ['Read', 'Edit', 'Write', 'Glob', 'Grep'])
      expect(allowed).not.toContain(bare)
    expect(denied).toContain('Bash(git rebase -fx*)')
    expect(allowed).toContain('Bash(git push:*)')
    expect(allowed).toContain('Bash(git worktree:*)')
    expect(allowed).toContain('mcp__kammacron')
    expect(allowed).toContain('mcp__zvec')
    expect(allowed).toContain('Bash(bun test:*)')
    for (const tool of [
      'Bash(git push --force:*)',
      'Bash(git push origin +:*)',
      'Bash(git commit --no-verify:*)',
      'Bash(git reset --hard:*)',
      'Bash(git -c:*)',
    ])
      expect(denied).toContain(tool)
    expect(allowed).not.toContain('WebFetch')
  })

  test('the deny list reaches the other ways git spells a refused option', () => {
    const { denied } = toolLists(project(), { kind: 'claude', name: 'Claude' }, [])
    /** A rule as Claude Code reads it: `x:*` is `x` and anything after a space, `*` is any text. */
    const refuses = (rule: string, command: string) => {
      const body = /^Bash\((.*)\)$/.exec(rule)?.[1]
      if (body === undefined) return false
      if (body.endsWith(':*')) {
        const prefix = body.slice(0, -2)
        return command === prefix || command.startsWith(`${prefix} `)
      }
      const pattern = body.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
      return new RegExp(`^${pattern}$`, 's').test(command)
    }
    const refused = (command: string) => denied.some((rule) => refuses(rule, command))
    for (const command of [
      // each of these ran a program, or deleted a remote branch, on git 2.39
      'git push --exec="touch marker; git-receive-pack" origin main',
      'git push origin main --exec=x',
      'git push --e=x origin main',
      'git push --rece=x origin main',
      'git fetch --upl="touch marker; git-upload-pack" origin',
      'git fetch origin --upload-pack=x',
      'git pull --upl=x origin main',
      'git push origin :feature',
      'git push -d origin feature',
      'git push origin --del feature',
      'git push --mir origin',
      'git push --no-veri origin main',
      'git commit -nm "skip the hooks"',
    ])
      expect([command, refused(command)]).toEqual([command, true])
    for (const command of [
      'git push origin main',
      'git push -u origin feature/x',
      'git push origin HEAD:refs/heads/feature',
      'git push --dry-run origin main',
      'git push --follow-tags origin my-dev',
      'git fetch --all --prune',
      'git fetch --update-shallow origin',
      'git pull --rebase origin main',
      'git commit -am "explain the --exec option of push"',
      'git commit --no-edit',
    ])
      expect([command, refused(command)]).toEqual([command, false])
  })

  test("a step's own allow list adds to the project's; web tools only when on", () => {
    const { allowed } = toolLists(
      project({ web_tools: true }),
      { kind: 'claude', name: 'Deploy notes', allow: ['Bash(ssh app:*)'] },
      [],
    )
    expect(allowed).toContain('Bash(ssh app:*)')
    expect(allowed).toContain('Bash(bun test:*)')
    expect(allowed).toContain('WebSearch')
    expect(allowed).toContain('WebFetch')
  })
})

describe('stream-json', () => {
  test('an assistant line with text and a tool call becomes two events', () => {
    const events = eventsOf({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'looking' },
          { type: 'tool_use', name: 'Bash', input: { command: 'bun test' } },
        ],
      },
    })
    expect(events.map((e) => [e.type, e.summary])).toEqual([
      ['assistant', 'looking'],
      ['tool_use', 'Bash bun test'],
    ])
  })

  test("an init line keeps nothing of the person's setup", () => {
    const line = {
      type: 'system',
      subtype: 'init',
      session_id: 's1',
      model: 'haiku',
      plugins: [{ path: '/Users/someone/.claude/plugins/x' }],
      skills: ['private-skill'],
      cwd: '/Users/someone/work',
    }
    expect(eventsOf(line)).toEqual([
      {
        type: 'system',
        summary: 'init',
        data: { subtype: 'init', session_id: 's1', model: 'haiku' },
      },
    ])
  })

  test('the thinking ticks (system thinking_tokens) are no events', () => {
    expect(eventsOf({ type: 'system', subtype: 'thinking_tokens', session_id: 's1' })).toEqual([])
  })

  test('data past 8 KB is cut, and summaries stay short', () => {
    const [event] = eventsOf({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'x'.repeat(20_000) }] },
    })
    expect(event?.summary.length).toBeLessThanOrEqual(300)
    expect(JSON.stringify(event?.data).length).toBeLessThan(9000)
  })

  test('classify: auth (spike S5), rate limit, max turns, a clean end', () => {
    expect(
      classify({ result: { api_error_status: 401, is_error: true }, errors: [] }, 1, false),
    ).toBe('auth')
    expect(
      classify(
        { result: { is_error: true, result: 'x' }, errors: ['authentication_failed'] },
        1,
        false,
      ),
    ).toBe('auth')
    expect(
      classify({ result: { api_error_status: 429, is_error: true }, errors: [] }, 1, false),
    ).toBe('rate_limit')
    expect(
      classify(
        { result: { is_error: true, result: "You've hit your usage limit" }, errors: [] },
        1,
        false,
      ),
    ).toBe('rate_limit')
    expect(
      classify({ result: { subtype: 'error_max_turns', is_error: true }, errors: [] }, 1, false),
    ).toBe('max_turns')
    expect(
      classify({ result: { subtype: 'success', is_error: false }, errors: [] }, 0, false),
    ).toBeNull()
    expect(classify({ result: null, errors: [] }, 0, true)).toBe('stopped')
    expect(classify({ result: null, errors: [] }, 137, false)).toBe('crash')
  })

  test("classify: a clean end's summary is the work, not Claude's trouble", () => {
    const clean = (result: string) =>
      classify({ result: { subtype: 'success', is_error: false, result }, errors: [] }, 0, false)
    expect(clean('Added rate limiting to the login route; tests pass.')).toBeNull()
    expect(clean('The disk quota check now handles zero.')).toBeNull()
    expect(clean('The form now shows "Invalid API key" on a 401.')).toBeNull()
    // the same words on a run that failed still say why
    expect(
      classify({ result: { is_error: true, result: 'Invalid API key' }, errors: [] }, 1, false),
    ).toBe('auth')
  })

  test('redact hides tokens wherever they appear', () => {
    expect(redact('Bearer abcdefgh1234 and abcdefgh1234', ['abcdefgh1234'])).toBe(
      'Bearer [redacted] and [redacted]',
    )
  })
})

describe('attachments', () => {
  test('sniffs the four image types from their bytes, nothing else', () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe('image/jpeg')
    expect(sniffImage(new TextEncoder().encode('GIF89a'))?.mime).toBe('image/gif')
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))?.mime).toBe('image/webp')
    expect(sniffImage(new TextEncoder().encode('<svg'))).toBeNull()
  })

  test('linkedIds finds each /files/<uuid> once', () => {
    const id = '0b2f6a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b'
    expect(linkedIds(`![a](/files/${id}) and [b](/files/${id.toUpperCase()})`)).toEqual([id])
  })
})

describe('service files', () => {
  const spec = {
    bun: '/opt/bun/bin/bun',
    entry: '/g/kammacron/cli.js',
    dataDir: '/home/u/.kammacron',
    port: 7420,
    path: '/opt/bun/bin:/usr/bin',
  }
  test('launchd keeps the PATH and restarts', () => {
    const plist = launchdPlist(spec)
    expect(plist).toContain('<string>/opt/bun/bin:/usr/bin</string>')
    expect(plist).toContain('<key>KeepAlive</key><true/>')
    expect(plist).toContain('/home/u/.kammacron/logs/server.log')
  })
  test('systemd keeps the PATH and restarts', () => {
    const unit = systemdUnit(spec)
    expect(unit).toContain('Environment="PATH=/opt/bun/bin:/usr/bin"')
    expect(unit).toContain('Restart=always')
    expect(unit).toContain(
      'ExecStart="/opt/bun/bin/bun" --no-env-file --config=/dev/null "/g/kammacron/cli.js" start --port 7420',
    )
  })

  // `reference/environment` tells people to add variables to the service file; `setup` and
  // `install-service` write the file whole, so they read them back first
  const added = {
    DATABASE_URL: 'postgres://u:p&ss"w\\rd@db.example/kammacron?a=1&b=<2>',
    KAMMACRON_PASS_ENV: 'NODE_OPTIONS,GH_TOKEN',
  }
  test('launchd: what a person added to the plist is read back and written again', () => {
    const edited = launchdPlist(spec).replace(
      '<key>HOME</key>',
      `<key>DATABASE_URL</key>\n    <string>postgres://u:p&amp;ss&quot;w\\rd@db.example/kammacron?a=1&amp;b=&lt;2&gt;</string>
    <key>KAMMACRON_PASS_ENV</key><string>NODE_OPTIONS,GH_TOKEN</string>
    <key>HOME</key>`,
    )
    // kammacron's own (PATH, HOME) are set again from the shell, never carried
    expect(plistEnv(edited)).toEqual(added)
    const next = launchdPlist({ ...spec, path: '/new/bin', env: plistEnv(edited) })
    expect(plistEnv(next)).toEqual(added)
    expect(next).toContain('<key>PATH</key><string>/new/bin</string>')
    expect(next.match(/<key>PATH<\/key>/g)).toHaveLength(1)
  })
  test('systemd: Environment= assignments and EnvironmentFile= lines are read back and written again', () => {
    const edited = systemdUnit(spec).replace(
      'Restart=always',
      `Environment="DATABASE_URL=postgres://u:p&ss\\"w\\\\rd@db.example/kammacron?a=1&b=<2>"
Environment=KAMMACRON_PASS_ENV=NODE_OPTIONS,GH_TOKEN 'TELEGRAM_CHAT_ID=42'
EnvironmentFile=-/home/u/.config/kammacron.env
Restart=always`,
    )
    const kept = unitEnv(edited)
    expect(kept).toEqual({
      env: { ...added, TELEGRAM_CHAT_ID: '42' },
      envFiles: ['-/home/u/.config/kammacron.env'],
    })
    const next = systemdUnit({ ...spec, path: '/new/bin', ...kept })
    expect(unitEnv(next)).toEqual(kept)
    expect(next).toContain('Environment="PATH=/new/bin"')
    expect(next.match(/Environment="PATH=/g)).toHaveLength(1)
  })
  test('a variable the person set is not doubled by the one kammacron carries from the shell', () => {
    const plist = launchdPlist({
      ...spec,
      noUpdateCheck: true,
      env: { KAMMACRON_NO_UPDATE_CHECK: '1', PATH: '/theirs' },
    })
    expect(plist.match(/KAMMACRON_NO_UPDATE_CHECK/g)).toHaveLength(1)
    expect(plist).not.toContain('/theirs')
  })
})

describe('checkDir', () => {
  test('a missing directory fails; any directory passes, git or not, and says what it found', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kammacron-dir-'))
    try {
      expect((await runService(checkDir(join(dir, 'nope')))).ok).toBe(false)
      const plain = await runService(checkDir(dir))
      expect(plain.ok).toBe(true)
      expect(plain.checks.find((c) => c.name === 'git')?.detail).toContain('not a git repository')
      expect((await runService(localGit(gitIn(dir)))).repo).toBe(false)
      await runService(exec(['git', 'init', '-q', '-b', 'main', dir], { cwd: dir }))
      expect(await runService(localGit(gitIn(dir)))).toMatchObject({ repo: true, branch: 'main' })
      await Bun.write(join(dir, 'CLAUDE.md'), '# rules\n')
      const repo = await runService(checkDir(dir))
      expect(repo.checks.find((c) => c.name === 'git')?.detail).toContain('on main')
      expect(repo.checks.find((c) => c.name === 'project instructions')?.detail).toBe('CLAUDE.md')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('static', () => {
  test('a rebuilt, longer index.html is served whole while the server runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kc-web-'))
    try {
      await Bun.write(join(dir, 'index.html'), '<p>old</p>')
      const app = staticRoutes(dir)
      const get = async () => (await app.handle(new Request('http://x/board'))).text()
      expect(await get()).toBe('<p>old</p>')
      const longer = `<p>${'new '.repeat(50)}</p>`
      await Bun.write(join(dir, 'index.html'), longer)
      expect(await get()).toBe(longer)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('files the build named by content are kept for good; the rest are asked again', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kc-web-'))
    try {
      const names = ['main-L7F2M64O.js', 'chunk-B-9Iq97L.js', 'font-USE2SQXJ.woff2', 'sw.js']
      for (const name of [...names, 'index.html']) await Bun.write(join(dir, name), 'x')
      const app = staticRoutes(dir)
      const cache = async (path: string) =>
        (await app.handle(new Request(`http://x/${path}`))).headers.get('cache-control')
      for (const name of names.slice(0, 3))
        expect(await cache(name)).toBe('public, max-age=31536000, immutable')
      expect(await cache('sw.js')).toBe('no-cache')
      expect(await cache('board')).toBe('no-cache')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('text goes out compressed when the browser takes it, and unpacks to the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kc-web-'))
    try {
      const js = `console.log(${JSON.stringify('kammacron '.repeat(500))})`
      await Bun.write(join(dir, 'main-L7F2M64O.js'), js)
      await Bun.write(join(dir, 'index.html'), '<p>app</p>')
      const app = staticRoutes(dir)
      const get = (encoding: string) =>
        app.handle(
          new Request('http://x/main-L7F2M64O.js', { headers: { 'accept-encoding': encoding } }),
        )
      const br = await get('gzip, deflate, br')
      expect(br.headers.get('content-encoding')).toBe('br')
      expect(br.headers.get('content-type')).toContain('javascript')
      const brBody = new Uint8Array(await br.arrayBuffer())
      expect(brBody.length).toBeLessThan(js.length / 4)
      expect(brotliDecompressSync(brBody).toString()).toBe(js)
      const gz = await get('gzip')
      expect(gz.headers.get('content-encoding')).toBe('gzip')
      expect(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer())))).toBe(
        js,
      )
      const plain = await get('')
      expect(plain.headers.get('content-encoding')).toBeNull()
      expect(await plain.text()).toBe(js)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('the CLI banner', () => {
  test('shows for a person at a terminal, never into a pipe or a log', () => {
    expect(banner('1.2.3', { isTTY: false })).toBe('')
    expect(banner('1.2.3', { isTTY: true })).toContain('v1.2.3')
  })

  test('plain when colour is off', () => {
    const text = bannerText('1.2.3', false)
    expect(text).not.toContain('\u001B[')
    expect(text).toContain('| $$$$$$/')
    expect(bannerText('1.2.3', false, 80)).toContain('┴ ┴┴ ┴')
    expect(text).toContain('* * * * *  board · cron · agents   v1.2.3')
  })
})

describe('one-time sign-in codes', () => {
  const state = () => ({
    apiToken: 't',
    sessionSecret: 's',
    allowedHosts: [],
    runOf: () => undefined,
    loginCodes: new Map<string, number>(),
  })

  test('a code works once', () => {
    const s = state()
    const code = newLoginCode(s)
    expect(useLoginCode(s, code)).toBe(true)
    expect(useLoginCode(s, code)).toBe(false)
  })

  test('the link start prints lasts as long as asked, a default code a minute', () => {
    const s = state()
    const long = newLoginCode(s, 10 * 60_000)
    const short = newLoginCode(s)
    const now = Date.now()
    expect(s.loginCodes.get(long)).toBeGreaterThan(now + 9 * 60_000)
    expect(s.loginCodes.get(short)).toBeLessThanOrEqual(now + 60_000)
  })
})

describe('an agent process', () => {
  test('of a flood of stderr only the end is kept, redacted, and stdout still comes through', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kc-agent-'))
    try {
      const bin = join(dir, 'noisy-agent.ts')
      await Bun.write(
        bin,
        [
          "process.stderr.write('warning: noise\\n'.repeat(15000) + 'fatal: token sk-SECRET-1 gone\\n')",
          "console.log(JSON.stringify({ type: 'result', result: 'done' }))",
        ].join('\n'),
      )
      const lines: string[] = []
      const handle = spawnJsonLines(
        {
          bin: process.execPath,
          args: [bin],
          cwd: dir,
          env: { PATH: process.env['PATH'] ?? '' },
          prompt: '',
          onLine: (line) => {
            lines.push(line)
          },
          onEvent: () => undefined,
          secrets: ['sk-SECRET-1'],
          timeoutMs: 20_000,
        },
        { onJson: () => undefined, eventsOf: () => [], finish: (ended) => ended },
      )
      const ended = await Promise.race([
        handle.result,
        Bun.sleep(10_000).then(() => 'hung' as const),
      ])
      expect(ended).not.toBe('hung')
      if (ended === 'hung') return
      expect(lines).toContain('{"type":"result","result":"done"}')
      expect(ended.stderr.length).toBeLessThanOrEqual(16_000)
      expect(ended.stderr).toContain('fatal: token')
      expect(ended.stderr).not.toContain('sk-SECRET-1')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('exec', () => {
  test('the timeout ends what the command started, not only the shell', async () => {
    const t0 = Date.now()
    const r = await runService(
      exec(['sh', '-c', 'sleep 30; echo late'], { cwd: tmpdir(), timeoutMs: 300 }),
    )
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(r.code).not.toBe(0)
    expect(r.stdout).not.toContain('late')
  })

  test('keeps only the tail when asked', async () => {
    const r = await runService(
      exec(['sh', '-c', 'yes line | head -n 50000; echo END'], {
        cwd: tmpdir(),
        tail: 50,
      }),
    )
    expect(r.stdout.length).toBe(50)
    expect(r.stdout.trim().endsWith('END')).toBe(true)
  })
})

describe('weekly pace', () => {
  const DAY = 24 * 60 * 60_000
  const start = Date.parse('2026-11-22T00:00:00Z')
  const week = (used: number, resets = start + 7 * DAY): LimitWindow => ({
    key: 'seven_day',
    minutes: 7 * 24 * 60,
    used,
    resets_at: new Date(resets).toISOString(),
  })
  const on = { enabled: true, weekly_target: 0.7 }

  test('a seventh of the target for each day begun: the first at once, the last whole', () => {
    expect(paceAllowance(week(0), 0.7, start)).toBeCloseTo(0.1)
    expect(paceAllowance(week(0), 0.7, start + 2.5 * DAY)).toBeCloseTo(0.3)
    expect(paceAllowance(week(0), 0.7, start + 6.9 * DAY)).toBeCloseTo(0.7)
    expect(paceAllowance({ ...week(0), resets_at: null }, 0.7, start)).toBeNull()
    expect(paceAllowance({ ...week(0), resets_at: 'soon' }, 0.7, start)).toBeNull()
  })

  test('the weekly window is the seven-day one', () => {
    const fiveHour = { key: 'five_hour', minutes: 300, used: 1, resets_at: null }
    expect(weeklyWindow([fiveHour, week(0.2)])?.key).toBe('seven_day')
    expect(weeklyWindow([fiveHour])).toBeNull()
  })

  test('days left unspent carry over: nothing on Sunday and Monday, 30% on Tuesday', () => {
    const tuesday = start + 2 * DAY + 60_000
    expect(paceHeld('claude', [week(0.29)], on, tuesday)).toBeNull()
    expect(paceHeld('claude', [week(0.3)], on, tuesday)).toBe(
      'claude weekly pace: 30% used, 30% allowed so far',
    )
    expect(paceHeld('codex', [week(0.6)], on, start + DAY)).toBe(
      'codex weekly pace: 60% used, 20% allowed so far',
    )
  })

  test('off, without a weekly window, or once the window has reset: no reason to wait', () => {
    expect(paceHeld('claude', [week(0.9)], { ...on, enabled: false }, start)).toBeNull()
    expect(paceHeld('claude', [week(0.9)], undefined, start)).toBeNull()
    expect(paceHeld('claude', [], on, start)).toBeNull()
    expect(paceHeld('claude', [week(0.9)], on, start + 7 * DAY + 1)).toBeNull()
  })

  test('resumeAt: the latest reset among the windows used up, none while one is left', () => {
    const now = start
    const spent = (key: string, resets: number, used = 1): LimitWindow => ({
      key,
      minutes: 300,
      used,
      resets_at: new Date(resets).toISOString(),
    })
    expect(resumeAt([spent('a', now + 1000), spent('b', now + 5000)], now)).toBe(now + 5000)
    expect(resumeAt([spent('a', now + 1000), spent('b', now + 5000, 0.4)], now)).toBe(now + 1000)
    expect(resumeAt([spent('a', now - 1000), spent('b', now + 5000, 0.9)], now)).toBeNull()
    expect(resumeAt([], now)).toBeNull()
  })
})

describe('the CLI spinner', () => {
  const stream = (isTTY: boolean) => {
    const wrote: string[] = []
    return { wrote, isTTY, write: (text: string) => wrote.push(text) }
  }

  test('writes nothing into a pipe, and gives what the work gave', async () => {
    const out = stream(false)
    expect(await spin('Installing', () => Promise.resolve(7), out)).toBe(7)
    expect(out.wrote).toEqual([])
  })

  test('at a terminal it shows the text, turns, and wipes its line at the end', async () => {
    const out = stream(true)
    expect(await spin('Installing', () => Bun.sleep(200).then(() => 'done'), out)).toBe('done')
    expect(out.wrote[0]).toContain('Installing')
    expect(new Set(out.wrote.slice(0, -1)).size).toBeGreaterThan(1)
    expect(out.wrote.at(-1)).toBe('\r\u001B[2K')
  })

  test('work that throws still wipes the line', async () => {
    const out = stream(true)
    const said = await spin('Installing', () => Promise.reject(new Error('no')), out).catch(
      (error: unknown) => String(error),
    )
    expect(said).toContain('no')
    expect(out.wrote.at(-1)).toBe('\r\u001B[2K')
  })
})
