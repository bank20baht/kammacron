import { Elysia } from 'elysia'

import { updateStatus } from '../update-check'
import { installedVersion } from '../version'
import { dual } from '../effect/bridge'

export const updateRoutes = (dataDir: string) =>
  new Elysia().get(
    '/update',
    async () => dual(updateStatus({ dataDir, current: await dual(installedVersion()) })),
    { detail: { operationId: 'get_update', summary: 'Is there a newer kammacron' } },
  )
