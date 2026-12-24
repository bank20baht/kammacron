import { Elysia, t } from 'elysia'
import type { AppContext } from '../context'
import { HOOK_TYPES } from '../db/schema'
import { runService } from '../effect/run'
import { configureHook, linkMerge, receive } from '../services/hooks'
import { idParams, oneOf } from './params'

// Owner configuration uses the existing API guard. Deliveries use a separate per-project key.
export const hookRoutes = (ctx: AppContext) =>
  new Elysia()
    .post(
      '/api/projects/:id/hook',
      ({ params, body }) => runService(configureHook(ctx, Number(params.id), body.provider)),
      { params: idParams(), body: t.Object({ provider: t.Nullable(oneOf(HOOK_TYPES)) }) },
    )
    .post(
      '/api/cards/:id/link',
      ({ params, body }) => runService(linkMerge(ctx.db, Number(params.id), body.url)),
      { params: idParams(), body: t.Object({ url: t.String({ maxLength: 2000 }) }) },
    )
    .post(
      '/hooks/:id',
      ({ params, request }) => runService(receive(ctx, Number(params.id), request)),
      {
        params: idParams(),
        parse: 'none',
      },
    )
