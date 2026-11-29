import { Data } from 'effect'

/** A service refusal mapped by the HTTP boundary to `httpStatus` and `{ code, message }`. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- Code narrows the tagged error payload.
export class ServiceError<Code extends string = string> extends Data.TaggedError('ServiceError')<{
  readonly httpStatus: 400 | 403 | 404 | 409 | 422
  readonly code: Code
  readonly message: string
}> {}

export const notFound = (what: string, id: number | string) =>
  new ServiceError({
    httpStatus: 404,
    code: 'NOT_FOUND',
    message: `${what} ${String(id)} not found`,
  })

export const invalid = <const Code extends string>(code: Code, message: string) =>
  new ServiceError({ httpStatus: 422, code, message })

export const conflict = <const Code extends string>(code: Code, message: string) =>
  new ServiceError({ httpStatus: 409, code, message })

export const badRequest = <const Code extends string>(code: Code, message: string) =>
  new ServiceError({ httpStatus: 400, code, message })
