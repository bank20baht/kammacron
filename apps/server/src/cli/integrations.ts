import { HOOK_TYPES } from '../db/schema'
import { choice, numberOf, projectOf, type Context } from './context'
import { print } from './output'
import { usage } from './errors'
import { dual } from '../effect/bridge'

export const integration = async (ctx: Context) => {
  const {
    values: v,
    request,
    key,
    args: [first = '', second = ''],
  } = ctx
  if (key === 'card link') {
    print(
      v,
      await dual(request('post', 'cards/:id/link', { id: numberOf(first), body: { url: second } })),
    )
    return
  }
  const { id } = await dual(projectOf(ctx))
  if (key === 'hook create' || key === 'hook disable') {
    const provider = key === 'hook create' ? choice(first, HOOK_TYPES) : null
    print(v, await dual(request('post', 'projects/:id/hook', { id, body: { provider } })))
    return
  }
  const field = choice(first, ['create', 'doing', 'review'] as const)
  const value = second === 'off' ? null : second
  const target = field !== 'create' && value ? numberOf(value) : null
  if (target && (await dual(request('get', 'schedules/:id', { id: target }))).project_id !== id)
    return usage('Choose a schedule from this project')
  const body =
    field === 'create'
      ? { creation_tag: value }
      : field === 'doing'
        ? { doing_schedule: target }
        : { review_schedule: target }
  await dual(request('patch', 'projects/:id', { id, body }))
  print(v, body)
}
