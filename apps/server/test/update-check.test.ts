import { runService } from '../src/effect/run'
import { describe, expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchdPlist, systemdUnit } from '../src/service'
import { installOf, updateStatus, type UpdateCheck } from '../src/update-check'
import { DEV_VERSION } from '../src/version'

const DAY = 24 * 60 * 60_000

/** A check against a fake registry that counts how often it is asked. */
const setup = async (answer: () => unknown) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'kammacron-update-'))
  const asked = { times: 0 }
  const check = (over: Partial<UpdateCheck> = {}) =>
    runService(
      updateStatus({
        dataDir,
        current: '0.0.2',
        env: {},
        now: DAY * 10,
        ask: () => {
          asked.times++
          return Promise.resolve(answer())
        },
        ...over,
      }),
    )
  return { check, asked }
}

describe('is there a newer release', () => {
  test('says so, and asks npm once a day', async () => {
    const { check, asked } = await setup(() => ({ version: '0.0.10' }))
    expect(await check()).toEqual({ current: '0.0.2', latest: '0.0.10', available: true })
    await check({ now: DAY * 10 + 1000 })
    expect(asked.times).toBe(1)
    await check({ now: DAY * 11 + 1000 })
    expect(asked.times).toBe(2)
    await check({ now: DAY * 11 + 2000, force: true })
    expect(asked.times).toBe(3)
  })

  test('the same or an older release is no update', async () => {
    const { check } = await setup(() => ({ version: '0.0.2' }))
    expect((await check()).available).toBe(false)
    expect((await check({ current: '0.0.3-rc.1' })).available).toBe(false)
  })

  test('offline keeps what was known, and does not ask again that day', async () => {
    let offline = false
    const { check, asked } = await setup(() => {
      if (offline) throw new Error('offline')
      return { version: '0.0.3' }
    })
    await check()
    offline = true
    expect((await check({ now: DAY * 12 })).latest).toBe('0.0.3')
    await check({ now: DAY * 12 + 1000 })
    expect(asked.times).toBe(2)
  })

  test('an answer that is not a version is not repeated', async () => {
    const { check } = await setup(() => ({ version: '9.9.9; rm -rf ~' }))
    expect(await check()).toEqual({ current: '0.0.2', latest: null, available: false })
  })

  test('is never asked when turned off, or from a source checkout', async () => {
    const { check, asked } = await setup(() => ({ version: '1.0.0' }))
    expect((await check({ env: { KAMMACRON_NO_UPDATE_CHECK: '1' } })).available).toBe(false)
    expect((await check({ current: DEV_VERSION })).available).toBe(false)
    expect(asked.times).toBe(0)
  })
})

test('knows how a copy was installed from where it runs', () => {
  expect(installOf('/home/a/.bun/install/global/node_modules/kammacron/cli.js')).toBe('bun-global')
  expect(installOf('/home/a/.bun/install/cache/kammacron@0.0.2/cli.js')).toBe('bunx')
  expect(installOf('/tmp/bunx-501-kammacron@latest/node_modules/kammacron/cli.js')).toBe('bunx')
  expect(installOf('/$bunfs/root/kammacron')).toBe('binary')
  expect(installOf('/home/a/code/kammacron/apps/server/src/cli.ts')).toBe('source')
  expect(installOf('/usr/lib/node_modules/kammacron/cli.js')).toBe('other')
})

test('the service carries the opt-out, only when it was set', () => {
  const spec = { bun: '/b', entry: '/e', dataDir: '/d', port: 7420, path: '/p' }
  for (const file of [launchdPlist, systemdUnit]) {
    expect(file(spec)).not.toContain('KAMMACRON_NO_UPDATE_CHECK')
    expect(file({ ...spec, noUpdateCheck: true })).toContain('KAMMACRON_NO_UPDATE_CHECK')
  }
})
