import { fromTask } from './effect/run'
import { Effect } from 'effect'
import { join } from 'node:path'

/** What a source checkout calls itself: no release, so it is never told of a newer one. */
export const DEV_VERSION = '0.0.0-dev'

/** The version running. Beside this module once bundled: the npm package keeps package.json there. */
export const installedVersion = Effect.fn('version.installedVersion')(function* () {
  const given = process.env['KAMMACRON_VERSION'] // the compiled binary
  if (given) return given
  const pkg = Bun.file(join(import.meta.dir, 'package.json'))
  if (yield* fromTask('version.installedVersion', () => pkg.exists()))
    return (
      ((yield* fromTask('version.installedVersion', () => pkg.json())) as { version?: string })
        .version ?? '0.0.0'
    )
  return DEV_VERSION
})
