import { linkedSignal, type Resource, type Signal } from '@angular/core'

/**
 * A resource's value, read the way that cannot throw: `value()` throws while the resource has
 * failed, and a template that reads it then stops drawing (DESIGN.md, "Every loader has four
 * states"). Undefined while it loads and after it failed; `error()` says which.
 */
export const valueOf = <T>(resource: Resource<T>): T | undefined =>
  resource.hasValue() ? resource.value() : undefined

/**
 * The last value a resource had for `key` (what it was asked for): a reload that fails leaves the
 * page what it shows, and a draft typed into it. Another key starts from nothing, so one
 * project's page never shows the project before it.
 */
export const lastValue = <T>(
  resource: Resource<T>,
  key: () => unknown = () => null,
): Signal<T | undefined> =>
  linkedSignal<{ key: unknown; now: T | undefined }, T | undefined>({
    source: () => ({ key: key(), now: valueOf(resource) }),
    computation: (source, previous) =>
      source.now ??
      (previous && Object.is(previous.source.key, source.key) ? previous.value : undefined),
  })
