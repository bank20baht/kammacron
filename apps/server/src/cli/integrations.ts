import { Effect } from 'effect'
import { HOOK_TYPES } from '../db/schema'
import { choice, numberOf, projectOf, type Context } from './context'
import { print } from './output'
import { usage } from './errors'

export const integration = Effect.fn('integrations.integration')(function* (ctx: Context) {
  const {
    values: v,
    request,
    key,
    args: [first = '', second = ''],
  } = ctx
  if (key === 'card link') {
    print(
      v,
      yield* request('post', 'cards/:id/link', { id: numberOf(first), body: { url: second } }),
    )
    return
  }
  const { id } = yield* projectOf(ctx)
  if (key === 'hook create' || key === 'hook disable') {
    const provider = key === 'hook create' ? choice(first, HOOK_TYPES) : null
    print(v, yield* request('post', 'projects/:id/hook', { id, body: { provider } }))
    return
  }
  const field = choice(first, ['create', 'doing', 'review'] as const)
  const value = second === 'off' ? null : second
  const target = field !== 'create' && value ? numberOf(value) : null
  if (target && (yield* request('get', 'schedules/:id', { id: target })).project_id !== id)
    return usage('Choose a schedule from this project')
  const body =
    field === 'create'
      ? { creation_tag: value }
      : field === 'doing'
        ? { doing_schedule: target }
        : { review_schedule: target }
  yield* request('patch', 'projects/:id', { id, body })
  print(v, body)
})
