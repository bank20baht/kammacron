// A migration that fills a column from the rows already there, run on a database that has some.
import { expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openDatabase } from '../src/db'
import { scheduleRuns } from '../src/db/schema'

const MIGRATIONS = join(import.meta.dir, '../drizzle')

test('runs from before 0020 get their name, and the kind they themselves show', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kammacron-migrate-'))
  try {
    const before = join(dir, 'migrations')
    await cp(MIGRATIONS, before, { recursive: true })
    const journalPath = join(before, 'meta/_journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx < 20)
    await writeFile(journalPath, JSON.stringify(journal))

    const old = await openDatabase(join(dir, 'data'), before)
    await old.db.execute(sql`insert into projects (slug, name) values ('p', 'P')`)
    await old.db
      .execute(sql`insert into schedules (project_id, name, command, url, create_card) values
      (1, 'was a command', null, 'https://example.com', null),
      (1, 'backup', 'true', null, null),
      (1, 'weekly', null, null, '{"title":"Review"}')`)
    await old.db
      .execute(sql`insert into schedule_runs (schedule_id, project_id, status, exit_code, http_status) values
      (1, 1, 'succeeded', 0, null),
      (1, 1, 'succeeded', 0, 200),
      (1, 1, 'failed', null, null),
      (2, 1, 'skipped', null, null),
      (3, 1, 'succeeded', null, null)`)
    await old.close()

    const now = await openDatabase(join(dir, 'data'))
    try {
      const runs = await now.db.select().from(scheduleRuns).orderBy(scheduleRuns.id)
      expect(runs.map((r) => [r.schedule_name, r.kind])).toEqual([
        ['was a command', 'command'],
        ['was a command', 'url'],
        ['was a command', 'url'],
        ['backup', 'command'],
        ['weekly', 'card'],
      ])
    } finally {
      await now.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
