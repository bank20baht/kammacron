import { t } from 'elysia'

/**
 * A numeric `:id` path param, as digits. Not `t.Numeric()`: on a real `Bun.serve` (Elysia 1.4.32,
 * Bun 1.3.14) coercing a path param throws "Attempting to change configurable attribute of
 * unconfigurable property" and the route answers 500, while `app.handle` in tests is fine.
 * Handlers read it with `Number(params.id)`.
 */
export const idParams = (description?: string) =>
  t.Object({
    id: t.String({ pattern: '^[1-9][0-9]{0,9}$', ...(description ? { description } : {}) }),
  })

/**
 * A whole number in a query: a `limit`, or an id to filter by. `t.Numeric()` alone takes 1.5,
 * which the database then refuses: a 500 for what is the caller's mistake, where this says 422.
 */
export const whole = (options: Parameters<typeof t.Numeric>[0] = {}) =>
  t.Numeric({ multipleOf: 1, ...options })

/**
 * One of fixed strings. Not `t.UnionEnum`: Elysia (1.4.32) fills an optional `UnionEnum` that was
 * not sent with its first value, so a list with no `status` filter became `status=todo`, and a
 * PATCH without `mode` would have set it.
 */
export const oneOf = <V extends string>(
  values: readonly [V, ...V[]],
  options: { description?: string } = {},
) => {
  type Lit = ReturnType<typeof t.Literal<V>>
  return t.Union(values.map((v) => t.Literal(v)) as [Lit, ...Lit[]], options)
}
