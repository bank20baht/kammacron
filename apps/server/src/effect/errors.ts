import { Data } from 'effect'

/**
 * What the outside world can do to kammacron, as errors with a name. A refusal of a request is a
 * `ServiceError` (services/errors.ts); these are the rest: the database, the disk, a child process,
 * the network, or something read that was not in the shape it should be.
 *
 * Each keeps what was thrown as `cause`, and says in `message` what kammacron was doing, so a log
 * line reads without the trace.
 */

/** The innermost message: a driver's error under drizzle's "Failed query: …" is the useful one. */
export const rootMessage = (thrown: unknown): string => {
  let at = thrown
  for (let depth = 0; depth < 8; depth++) {
    const inner = at instanceof Error ? at.cause : undefined
    if (inner === undefined || inner === null) break
    at = inner
  }
  return at instanceof Error ? at.message : String(at)
}

/** The innermost `code`: Postgres's SQLSTATE (`23505`), or Node's errno name (`ENOENT`). */
const rootCode = (thrown: unknown): string | undefined => {
  let at = thrown
  let code: string | undefined
  for (let depth = 0; depth < 8 && at instanceof Error; depth++) {
    const own = (at as { code?: unknown }).code
    if (typeof own === 'string') code = own
    at = at.cause
  }
  return code
}

/** A query or a transaction the database did not carry out. `op` names it: `cards.insert`. */
export class DbError extends Data.TaggedError('DbError')<{
  readonly op: string
  readonly cause: unknown
}> {
  override get message() {
    return `database (${this.op}): ${rootMessage(this.cause)}`
  }
  /** Postgres's SQLSTATE, when the database gave one: `23505` is a unique key taken. */
  get code() {
    return rootCode(this.cause)
  }
}

/** A file or a folder that could not be read, written, listed or removed. */
export class FileError extends Data.TaggedError('FileError')<{
  /** What was being done: `read`, `write`, `list`, `remove`, `stat`… */
  readonly op: string
  readonly path: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.op} ${this.path}: ${rootMessage(this.cause)}`
  }
  /** Node's name for it: `ENOENT` (not there), `EACCES` (not allowed), `ENOSPC` (disk full). */
  get code() {
    return rootCode(this.cause)
  }
}

/** A program that could not be started, or was lost while it ran. Its exit code is not this. */
export class ProcessError extends Data.TaggedError('ProcessError')<{
  readonly command: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.command}: ${rootMessage(this.cause)}`
  }
  get code() {
    return rootCode(this.cause)
  }
}

/** A request that got no answer (refused, timed out, no route). An HTTP status is not this. */
export class NetError extends Data.TaggedError('NetError')<{
  readonly url: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.url}: ${rootMessage(this.cause)}`
  }
}

/** Something read (a file, an answer, a line of output) that is not what it should be. */
export class DataError extends Data.TaggedError('DataError')<{
  /** What it was, as a person would name it: `secrets.json`, `the answer of npm`. */
  readonly what: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.what}: ${rootMessage(this.cause)}`
  }
}

/** A library call that threw and is none of the above. Use the named ones where they fit. */
export class Fault extends Data.TaggedError('Fault')<{
  /** What kammacron was doing: `verifying an OAuth token`. */
  readonly what: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.what}: ${rootMessage(this.cause)}`
  }
}

export type InfraError = DbError | FileError | ProcessError | NetError | DataError | Fault
