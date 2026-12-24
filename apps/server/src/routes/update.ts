import { runService } from '../effect/run'
import { Effect } from 'effect'
import { Elysia } from 'elysia'

import { updateStatus } from '../update-check'
import { installedVersion } from '../version'

export const updateRoutes = (dataDir: string) =>
  new Elysia().get(
    '/update',
    () =>
      runService(
        Effect.gen(function* () {
          const current = yield* installedVersion()
          return yield* updateStatus({ dataDir, current })
        }),
      ),
    { detail: { operationId: 'get_update', summary: 'Is there a newer kammacron' } },
  )
