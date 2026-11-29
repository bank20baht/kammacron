import { Elysia } from 'elysia'

import { updateStatus } from '../update-check'
import { installedVersion } from '../version'

export const updateRoutes = (dataDir: string) =>
  new Elysia().get(
    '/update',
    async () => updateStatus({ dataDir, current: await installedVersion() }),
    { detail: { operationId: 'get_update', summary: 'Is there a newer kammacron' } },
  )
