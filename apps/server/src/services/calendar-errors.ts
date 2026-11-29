import { Data } from 'effect'

export class CalendarRangeError extends Data.TaggedError('CalendarRangeError')<{
  readonly code: 'BAD_RANGE'
  readonly message: string
}> {}
