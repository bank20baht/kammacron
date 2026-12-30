import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'

import { alerts } from '../src/db/schema'
import { openDatabase, type Database, type Executor } from '../src/db'
import { DataError, DbError, FileError } from '../src/effect/errors'
import {
  causeOf,
  explain,
  tryFile,
  logFailure,
  logged,
  orLog,
  tryParse,
  trySync,
  tryDb,
  runService,
  transaction,
} from '../src/effect/run'
import { invalid } from '../src/services/errors'
import { readFile } from 'node:fs/promises'

import { testApp } from './helpers'

const failureOf = async <A, E>(effect: Effect.Effect<A, E>) => {
  const exit = await Effect.runPromiseExit(effect)
  if (!Exit.isFailure(exit)) throw new Error('it should have failed')
  return exit.cause
}

/** What stderr got while `run` went. */
const stderrOf = async (run: () => Promise<unknown>) => {
  const said: string[] = []
  const error = console.error
  console.error = (...args: unknown[]) => {
    said.push(args.map(String).join(' '))
  }
  try {
    await run()
  } finally {
    console.error = error
  }
  return said.join('\n')
}

describe('what goes into Effect has a name', () => {
  let database: Database
  beforeAll(async () => {
    database = await openDatabase()
  })
  afterAll(() => database.close())

  test('a query the database refuses is a DbError that says which query', async () => {
    const cause = await failureOf(
      tryDb('alerts.broken', () => database.db.execute('select * from no_such_table')),
    )
    const error = Cause.squash(cause)
    expect(error).toBeInstanceOf(DbError)
    expect((error as DbError).op).toBe('alerts.broken')
    // the driver's own words, not drizzle's "Failed query: …" around them
    expect((error as DbError).message).toBe(
      'database (alerts.broken): relation "no_such_table" does not exist',
    )
  })

  test('a missing file is a FileError with the path and the code', async () => {
    const cause = await failureOf(tryFile('read', '/no/such/file', () => readFile('/no/such/file')))
    const error = Cause.squash(cause) as FileError
    expect(error).toBeInstanceOf(FileError)
    expect(error.path).toBe('/no/such/file')
    expect(error.code).toBe('ENOENT')
    expect(error.message).toStartWith('read /no/such/file: ')
  })

  test('text that is not JSON is a DataError naming what was read', async () => {
    const cause = await failureOf(tryParse('secrets.json', () => JSON.parse('{nope') as unknown))
    expect(Cause.squash(cause)).toBeInstanceOf(DataError)
    expect((Cause.squash(cause) as DataError).message).toStartWith('secrets.json: ')
  })

  test('a synchronous refusal that is thrown becomes a failure; a bug stays a defect', async () => {
    const refusal = invalid('BAD_CRON', 'needs 5 fields')
    const refused = await failureOf(
      trySync(() => {
        throw refusal
      }),
    )
    expect(Cause.hasFails(refused)).toBe(true)
    expect(Cause.squash(refused)).toBe(refusal)
    const bug = await failureOf(
      trySync(() => {
        throw new TypeError('not a function')
      }),
    )
    expect(Cause.hasDies(bug)).toBe(true)
    expect(await runService(trySync(() => 5))).toBe(5)
  })

  test('a transaction commits what its body did, and gives back its value', async () => {
    const made = await runService(
      transaction(database.db, 'test.commit', (tx) =>
        tryDb('test.insert', () =>
          tx.insert(alerts).values({ level: 'info', message: 'kept' }).returning(),
        ),
      ),
    )
    expect(made[0]?.message).toBe('kept')
    const rows = await database.db.select().from(alerts)
    expect(rows.map((row) => row.message)).toContain('kept')
  })

  test('a transaction whose body fails is rolled back, and fails with the same error', async () => {
    const refusal = invalid('NOPE', 'not this one')
    const body = Effect.fn('test.body')(function* (tx: Executor) {
      yield* tryDb('test.insert', () =>
        tx.insert(alerts).values({ level: 'info', message: 'gone' }),
      )
      return yield* refusal
    })
    const outer = Effect.fn('test.outer')(function* () {
      return yield* transaction(database.db, 'test.rollback', (tx) => body(tx))
    })
    const cause = await failureOf(outer())
    expect(Cause.squash(cause)).toBe(refusal)
    const rows = await database.db.select().from(alerts)
    expect(rows.map((row) => row.message)).not.toContain('gone')
    // the trace crosses the transaction: the body's function, then the one that opened it
    const trace = Cause.pretty(cause)
    expect(trace).toContain('at test.body (')
    expect(trace).toContain('at test.outer (')
  })

  test('a bug in a transaction rolls it back too, and stays a defect', async () => {
    const cause = await failureOf(
      transaction(database.db, 'test.bug', (tx) =>
        Effect.gen(function* () {
          yield* tryDb('test.insert', () =>
            tx.insert(alerts).values({ level: 'info', message: 'bug' }),
          )
          const nothing = undefined as unknown as { a: { b: number } }
          return nothing.a.b
        }),
      ),
    )
    expect(Cause.hasDies(cause)).toBe(true)
    expect(Cause.hasFails(cause)).toBe(false)
    const rows = await database.db.select().from(alerts)
    expect(rows.map((row) => row.message)).not.toContain('bug')
  })
})

describe('what comes out of Effect keeps the failure whole', () => {
  test('a promise rejects with the error that failed, and its trace can be had back', async () => {
    const refusal = invalid('EMPTY_COMMENT', 'a comment needs a body')
    const comment = Effect.fn('cards.commentOnCard')(function* () {
      return yield* refusal
    })
    const route = Effect.fn('routes.cards.comment')(function* () {
      return yield* comment()
    })
    const thrown = await runService(route()).catch((error: unknown) => error)
    expect(thrown).toBe(refusal)
    const cause = causeOf(thrown)
    if (!cause) throw new Error('the cause should have been kept')
    expect(explain(cause)).toBe('a comment needs a body')
    const trace = Cause.pretty(cause)
    expect(trace).toContain('at cards.commentOnCard (')
    expect(trace).toContain('at routes.cards.comment (')
    expect(causeOf(new Error('thrown elsewhere'))).toBeUndefined()
  })

  test('what a bug threw comes out as it was thrown', async () => {
    const bug = new TypeError('undefined is not an object')
    const thrown = await runService(
      Effect.gen(function* () {
        yield* Effect.void
        throw bug
      }),
    ).catch((error: unknown) => error)
    expect(thrown).toBe(bug)
    const cause = causeOf(thrown)
    expect(cause && Cause.hasDies(cause)).toBe(true)
  })

  test('a logged failure has a time, what was going on, a ref, and the trace', async () => {
    const load = Effect.fn('settings.getSettings')(function* () {
      return yield* new DbError({ op: 'settings.row', cause: new Error('connection lost') })
    })
    const cause = await failureOf(load())
    let ref = ''
    const said = await stderrOf(() => {
      ref = logFailure('the scheduler scan', cause)
      return Promise.resolve()
    })
    expect(ref).toMatch(/^[0-9a-f]{8}$/)
    expect(said).toMatch(
      /^\[\d{4}-\d\d-\d\dT[\d:.]+Z\] kammacron: the scheduler scan failed \(ref /,
    )
    expect(said).toContain(`(ref ${ref})`)
    expect(said).toContain('DbError: database (settings.row): connection lost')
    expect(said).toContain('at settings.getSettings (')
  })

  test('a recorded failure is logged, and its words end in the ref', async () => {
    const cause = await failureOf(
      Effect.fail(
        new FileError({ op: 'write', path: '/x/run.jsonl', cause: new Error('disk full') }),
      ),
    )
    let words = ''
    const said = await stderrOf(() => {
      words = logged('run 12', cause)
      return Promise.resolve()
    })
    const ref = /^write \/x\/run\.jsonl: disk full \(ref ([0-9a-f]{8})\)$/.exec(words)?.[1]
    expect(ref).toBeDefined()
    expect(said).toContain(`kammacron: run 12 failed (ref ${String(ref)})`)
  })

  test('work nobody waits for logs its failure and ends without one', async () => {
    let value: string | undefined = 'unset'
    const said = await stderrOf(async () => {
      value = await runService(
        Effect.fail(new DbError({ op: 'x.y', cause: new Error('away') })).pipe(
          Effect.as('done'),
          orLog('housekeeping'),
        ),
      )
    })
    expect(value).toBeUndefined()
    expect(said).toContain('kammacron: housekeeping failed (ref ')
    expect(await runService(Effect.succeed('fine').pipe(orLog('housekeeping')))).toBe('fine')
  })
})

describe('a failure of kammacron itself, over HTTP', () => {
  test('is a 500 that says what failed, with the ref its trace is logged under', async () => {
    const t = await testApp()
    try {
      // the database stops answering this query under a running server
      await t.database.db.execute('alter table cards rename to cards_gone')
      let response: Response | undefined
      const said = await stderrOf(async () => {
        response = await t.call('GET', '/api/cards?project_id=1')
      })
      expect(response?.status).toBe(500)
      const body = (await response?.json()) as { code: string; message: string }
      expect(body.code).toBe('INTERNAL')
      const ref = /\(ref ([0-9a-f]{8}): the trace is in the server log\)$/.exec(body.message)?.[1]
      expect(ref).toBeDefined()
      expect(body.message).toStartWith('database (cards.list): relation "cards" does not exist')
      expect(said).toContain(`kammacron: GET /api/cards failed (ref ${String(ref)})`)
      expect(said).toContain('DbError: database (cards.list): relation "cards" does not exist')
      expect(said).toContain('at cards.listCards (')
    } finally {
      await t.close()
    }
  })

  test('says nothing of the values a failed query carried', async () => {
    const t = await testApp()
    try {
      await t.json('POST', '/api/projects', { slug: 'p', name: 'P' })
      let response: Response | undefined
      const said = await stderrOf(async () => {
        // Postgres takes no NUL in a text, so the insert fails with the command among its values
        response = await t.call('POST', '/api/projects/1/schedules', {
          name: 'a\u0000b',
          command: 'PASS=mine-4242 ./deploy.sh\necho second-line-4242',
        })
      })
      expect(response?.status).toBe(500)
      // the query and the driver's own words are there to find the fault with
      expect(said).toContain('database (schedules.insert): invalid byte sequence')
      expect(said).toContain('Failed query: insert into "schedules"')
      expect(said).not.toContain('4242')
      expect(await response?.text()).not.toContain('4242')
    } finally {
      await t.close()
    }
  })

  test('nor when the query never went through tryDb', async () => {
    const database = await openDatabase()
    try {
      const thrown: unknown = await database.db
        .execute(sql`select ${'mine-4242'}::integer`)
        .catch((error: unknown) => error)
      let words = ''
      const said = await stderrOf(() => {
        words = logged('recording a run', Cause.die(new Error('wrapped', { cause: thrown })))
        words += logged('recording a run', Cause.die(thrown))
        return Promise.resolve()
      })
      expect(said).toContain('Failed query: select $1::integer')
      expect(said + words).not.toContain('params:')
    } finally {
      await database.close()
    }
  })

  test('a refusal is still its own status and code, and is not logged', async () => {
    const t = await testApp()
    try {
      let response: Response | undefined
      const said = await stderrOf(async () => {
        response = await t.call('GET', '/api/cards/999')
      })
      expect(response?.status).toBe(404)
      expect(await response?.json()).toEqual({ code: 'NOT_FOUND', message: 'card 999 not found' })
      expect(said).toBe('')
    } finally {
      await t.close()
    }
  })
})
