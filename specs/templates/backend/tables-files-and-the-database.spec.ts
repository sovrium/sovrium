/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CONFIG_PATH,
  INES,
  MARTA,
  POSTGRES_CONFIG_PATH,
  PRIYA,
  SAM,
  SKETCH_PNG,
  anonymousClient,
  keyClientAs,
  listRecords,
  recordBy,
  scaffoldNotes,
  scaffoldTemplate,
  scratchDatabase,
  sessionAs,
  tableFields,
  usePostgresTemplate,
  useSeededTemplate,
} from './wrenfield'

/**
 * E2E Tests for the backend template: tables, files and the database (area DAT)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-002)
 * Rows: docs/user-stories/template-apps/backend/stories.md, DAT-01 to DAT-21
 *
 * Each criterion asserts what the template does today, and the regression
 * folds every one of them.
 */

const typeOf = async (url: string, table: string, field: string): Promise<string | undefined> =>
  (await tableFields(url, table)).find((f) => f.name === field)?.type

/** Upload a file to the attachments bucket as `email`, returning the answer. */
async function upload(
  url: string,
  email: string,
  file: { name: string; mimeType: string; buffer: Buffer }
) {
  const api = await sessionAs(url, email)
  const response = await api.post('/api/buckets/attachments/files', { multipart: { file } })
  // The file goes again once the criterion has read the answer, so the bucket stays as seeded
  if (response.ok()) {
    const { key } = (await response.json()) as { key: string }
    await (await sessionAs(url, INES)).delete(`/api/buckets/attachments/files/${key}`)
  }
  return response
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-011 — DAT-02 */
async function expectKeyedTables(url: string): Promise<void> {
  const ines = await sessionAs(url, INES)
  for (const [table, count] of [
    ['profiles', 3],
    ['teams', 1],
    ['notes', 6],
    ['webhook_events', 2],
  ] as const) {
    const rows = await listRecords(ines, table)
    expect(rows, table).toHaveLength(count)
    expect(new Set(rows.map((r) => String(r.id))).size, table).toBe(count)
  }
}

/** APP-TEMPLATE-BACKEND-012 — DAT-03 */
async function expectForeignKeys(url: string): Promise<void> {
  const ines = await sessionAs(url, INES)
  const river = await recordBy(ines, 'teams', ['name', 'River survey'])
  const note = await recordBy(ines, 'notes', [
    'title',
    'Culvert under the north track is half blocked',
  ])
  expect(JSON.stringify(note.fields['team'])).toContain(String(river.id))
  // A note pointing at a team that does not exist is refused
  const dangling = await (
    await sessionAs(url, SAM)
  ).post('/api/tables/notes/records', {
    data: { fields: { title: 'Points nowhere', team: 999_999 } },
  })
  expect(dangling.ok()).toBe(false)
}

/** APP-TEMPLATE-BACKEND-013 — DAT-04 */
async function expectColumnTypes(url: string): Promise<void> {
  expect(await typeOf(url, 'notes', 'title')).toBe('single-line-text')
  expect(await typeOf(url, 'notes', 'tags')).toBe('multi-select')
  expect(await typeOf(url, 'notes', 'owner')).toBe('user')
  expect(await typeOf(url, 'notes', 'updated_at')).toBe('updated-at')
  const note = await recordBy(await sessionAs(url, INES), 'notes', [
    'title',
    'Culvert under the north track is half blocked',
  ])
  expect(note.fields['tags']).toEqual(['field', 'todo'])
  expect(Number.isNaN(Date.parse(String(note.fields['created_at'])))).toBe(false)
}

/** APP-TEMPLATE-BACKEND-014 — DAT-13 */
async function expectSchemaAsFiles(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    for (const file of ['notes', 'profiles', 'teams', 'webhook_events']) {
      expect(existsSync(join(scaffold.dir, 'config', 'tables', `${file}.yaml`)), file).toBe(true)
    }
    // The schema in those files is what the migration plan reads
    const planned = await captureCliCommand('validate', [scaffold.configPath], { timeout: 60_000 })
    expect(planned.exitCode, planned.stderr).toBe(0)
    expect(await readFile(scaffold.configPath, 'utf8')).toContain(
      '$ref: ./config/tables/notes.yaml'
    )
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-BACKEND-015 — DAT-15 */
async function expectPrivateBucket(url: string): Promise<void> {
  const uploaded = await upload(url, SAM, {
    name: 'sketch.png',
    mimeType: 'image/png',
    buffer: SKETCH_PNG,
  })
  expect(uploaded.status()).toBeLessThan(300)
  // A file of a type the bucket refuses, and a visitor with no session, are turned away
  const refused = await upload(url, SAM, {
    name: 'notes.exe',
    mimeType: 'application/x-msdownload',
    buffer: Buffer.from('MZ'),
  })
  expect(refused.ok()).toBe(false)
  const visitor = await anonymousClient(url)
  try {
    const anonymous = await visitor.post('/api/buckets/attachments/files', {
      multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: SKETCH_PNG } },
    })
    expect(anonymous.ok()).toBe(false)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-016 — DAT-16 */
async function expectBucketByRole(url: string): Promise<void> {
  const bucket = join(CONFIG_PATH, '..', 'config', 'buckets', 'attachments.yaml')
  const raw = await readFile(bucket, 'utf8')
  expect(raw).toMatch(/permissions:\s*\n\s+upload: authenticated\s*\n\s+download: authenticated/)
  // Priya, signed in, may upload too: the bucket grants by role
  const uploaded = await upload(url, PRIYA, {
    name: 'sample-bag.png',
    mimeType: 'image/png',
    buffer: SKETCH_PNG,
  })
  expect(uploaded.status()).toBeLessThan(300)
}

/** APP-TEMPLATE-BACKEND-017 — DAT-05 */
async function expectConstraintsAndIndex(url: string, dataDir: string): Promise<void> {
  const ines = await sessionAs(url, INES)
  // A team of another name is created, so a refusal below is the name's alone
  const control = await ines.post('/api/tables/teams/records', {
    data: { fields: { name: 'Hedge survey' } },
  })
  expect(control.status()).toBe(201)
  await ines.delete(
    `/api/tables/teams/records/${((await control.json()) as { id: string | number }).id}`
  )
  // A second River survey breaks the unique team name
  const twin = await ines.post('/api/tables/teams/records', {
    data: { fields: { name: 'River survey' } },
  })
  try {
    expect(twin.status()).toBe(409)
  } finally {
    if (twin.ok()) {
      const { id } = (await twin.json()) as { id: string | number }
      await ines.delete(`/api/tables/teams/records/${id}`)
    }
  }
  // A water depth below zero breaks the check the notes table declares, and one of 35 cm is kept
  const sam = await sessionAs(url, SAM)
  const negative = await sam.post('/api/tables/notes/records', {
    data: { fields: { title: 'Gauge reading, footbridge', water_depth_cm: -4 } },
  })
  expect(negative.ok()).toBe(false)
  expect([400, 409, 422]).toContain(negative.status())
  const kept = await sam.post('/api/tables/notes/records', {
    data: { fields: { title: 'Gauge reading, footbridge', water_depth_cm: 35 } },
  })
  expect(kept.status()).toBe(201)
  await sam.delete(
    `/api/tables/notes/records/${((await kept.json()) as { id: string | number }).id}`
  )
  // notes.yaml declares no index: the engine derives the ones the app's own reads need
  const notesFile = await readFile(
    join(CONFIG_PATH, '..', 'config', 'tables', 'notes.yaml'),
    'utf8'
  )
  expect(notesFile).not.toMatch(/^indexes:/m)
  // The notes are stored under notes_base, behind a view that adds the computed columns
  const db = new Database(join(dataDir, 'database.db'), { readonly: true })
  try {
    const indexed = (name: string): readonly string[] =>
      db
        .query<{ name: string }, [string]>('SELECT name FROM pragma_index_info($1) ORDER BY seqno')
        .all(name)
        .map((row) => row.name)
    const indexes = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notes_base'"
      )
      .all()
      .map((row) => indexed(row.name).join(','))
    // The todo_notes view lists the notes oldest first, so they are indexed by creation time
    expect(indexes).toContain('created_at')
    // And by team, and by owner, the two fields the row rules read
    expect(indexes).toContain('team')
    expect(indexes).toContain('owner')
  } finally {
    db.close()
  }
}

/** APP-TEMPLATE-BACKEND-018 — DAT-06 */
async function expectTodoView(url: string): Promise<void> {
  // Sam reads the view through the records API, under his own row rules
  const response = await (
    await sessionAs(url, SAM)
  ).get('/api/tables/notes/records?view=todo_notes&limit=100')
  expect(response.status()).toBe(200)
  const { records } = (await response.json()) as {
    records: readonly { fields: Readonly<Record<string, unknown>> }[]
  }
  expect(records.map((r) => r.fields['title']).toSorted()).toEqual([
    'Culvert under the north track is half blocked',
    'Order a second tape measure',
  ])
}

/** APP-TEMPLATE-BACKEND-020 — DAT-10 */
async function expectReviewerRole(url: string): Promise<void> {
  const marta = await sessionAs(url, MARTA)
  // Marta reads every note, her own rule exempting her from the owner rule
  expect(await listRecords(marta, 'notes')).toHaveLength(6)
  const anyNote = await recordBy(marta, 'notes', ['title', 'Offline mode: what to store'])
  // and writes none: an edit and a new note are refused, and the note is unchanged
  const edited = await marta.patch(`/api/tables/notes/records/${anyNote.id}`, {
    data: { fields: { title: 'Changed by the reviewer' } },
  })
  expect(edited.ok()).toBe(false)
  const created = await marta.post('/api/tables/notes/records', {
    data: { fields: { title: 'Written by the reviewer' } },
  })
  expect(created.ok()).toBe(false)
  expect(
    (await recordBy(await sessionAs(url, INES), 'notes', ['title', 'Offline mode: what to store']))
      .id
  ).toBe(anyNote.id)
}

/** APP-TEMPLATE-BACKEND-021 — DAT-12 */
async function expectEncryptedToken(url: string, dataDir: string): Promise<void> {
  const token = `wrenfield-outside-service-${randomUUID()}`
  const sam = await sessionAs(url, SAM)
  const profile = await recordBy(sam, 'profiles', ['display_name', 'Sam O.'])
  const written = await sam.patch(`/api/tables/profiles/records/${profile.id}`, {
    data: { fields: { api_token: token } },
  })
  expect(written.ok()).toBe(true)
  try {
    // No read carries the token back, the admin's included: the record only says one is stored
    for (const reader of [sam, await sessionAs(url, INES)]) {
      const read = await reader.get(`/api/tables/profiles/records/${profile.id}`)
      const text = await read.text()
      expect(text).not.toContain(token)
      expect(JSON.parse(text)).toMatchObject({ _writeOnly: { api_token: true } })
    }
    // And the database holds it encrypted, never as written
    const stored = Buffer.concat(
      await Promise.all(
        ['database.db', 'database.db-wal']
          .map((file) => join(dataDir, file))
          .filter((file) => existsSync(file))
          .map((file) => readFile(file))
      )
    ).toString('latin1')
    expect(stored).not.toContain(token)
    expect(stored).toContain('sovenc:v1:')
  } finally {
    await sam.patch(`/api/tables/profiles/records/${profile.id}`, {
      data: { fields: { api_token: null } },
    })
  }
}

/** APP-TEMPLATE-BACKEND-022 — DAT-18 */
async function expectThumbnailPreset(url: string): Promise<void> {
  // The scaffold names the preset the notes page asks for
  expect((await scaffoldNotes()).env).toMatch(/STORAGE_TRANSFORM_PRESETS=.*"thumb"/)
  const sam = await sessionAs(url, SAM)
  const uploaded = await sam.post('/api/buckets/attachments/files', {
    multipart: { file: { name: 'reed-bed.png', mimeType: 'image/png', buffer: SKETCH_PNG } },
  })
  expect(uploaded.status()).toBeLessThan(300)
  const { key } = (await uploaded.json()) as { key: string }
  try {
    // The image comes back resized under the preset's name, and an unknown name is refused
    const thumb = await sam.get(`/api/buckets/attachments/files/${key}?preset=thumb`)
    expect(thumb.status()).toBe(200)
    expect(thumb.headers()['content-type']).toMatch(/^image\//)
    expect((await sam.get(`/api/buckets/attachments/files/${key}?preset=poster`)).status()).toBe(
      400
    )
  } finally {
    await (await sessionAs(url, INES)).delete(`/api/buckets/attachments/files/${key}`)
  }
}

/** APP-TEMPLATE-BACKEND-096 — DAT-16 */
async function expectFileCondition(url: string): Promise<void> {
  const sam = await sessionAs(url, SAM)
  const uploaded = await sam.post('/api/buckets/attachments/files', {
    multipart: { file: { name: 'culvert.png', mimeType: 'image/png', buffer: SKETCH_PNG } },
  })
  expect(uploaded.status()).toBeLessThan(300)
  const { key } = (await uploaded.json()) as { key: string }
  try {
    // Sam, who stored it, the reviewer and the admin download it
    for (const email of [SAM, MARTA, INES]) {
      const got = await (await sessionAs(url, email)).get(`/api/buckets/attachments/files/${key}`)
      expect(got.status(), email).toBe(200)
    }
    // Priya, signed in and allowed by the bucket's roles, is refused this file as if it did not exist
    const priya = await (await sessionAs(url, PRIYA)).get(`/api/buckets/attachments/files/${key}`)
    expect(priya.status()).toBe(404)
  } finally {
    await (await sessionAs(url, INES)).delete(`/api/buckets/attachments/files/${key}`)
  }
}

/** APP-TEMPLATE-BACKEND-090 — DAT-11 */
async function expectArchiveReadInPlace(
  url: string,
  archive: Awaited<ReturnType<typeof scratchDatabase>>
): Promise<void> {
  const ines = await sessionAs(url, INES)
  // The archive's sites are read where they live: a row added there a moment ago is in the answer
  await archive.query(
    "INSERT INTO survey_sites (site_code, name, surveyed_in) VALUES ('RS-07', 'Weir pool below the mill', 2019) ON CONFLICT (site_code) DO NOTHING"
  )
  const sites = await listRecords(ines, 'archive_sites')
  expect(sites.map((s) => s.fields['name'])).toContain('Weir pool below the mill')
  expect(sites.map((s) => s.fields['name'])).toContain('Footbridge reach')
  // A member reads them too; a visitor is kept out
  expect(await listRecords(await sessionAs(url, SAM), 'archive_sites')).toHaveLength(sites.length)
  const visitor = await anonymousClient(url)
  try {
    expect((await visitor.get('/api/tables/archive_sites/records')).status()).toBe(401)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-091 — DAT-09 */
async function expectCitextNames(url: string): Promise<void> {
  // display_name is stored in the citext type the declared extension provides: equality ignores case
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field: 'display_name', operator: 'equals', value: 'SAM O.' }] })
  )
  const visitor = await anonymousClient(url)
  try {
    const response = await visitor.get(`/api/tables/profiles/records?filter=${filter}`)
    expect(response.status()).toBe(200)
    const { records } = (await response.json()) as {
      records: readonly { fields: Readonly<Record<string, unknown>> }[]
    }
    expect(records.map((r) => r.fields['display_name'])).toEqual(['Sam O.'])
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-092 — DAT-14 */
async function expectAccessMethodExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  // Every table placed in OrioleDB on a server built with it, by the operator
  expect(notes).toContain('DATABASE_TABLE_ACCESS_METHOD=orioledb')
  expect(notes).not.toContain('accessMethods:')
}

/** APP-TEMPLATE-BACKEND-019 — DAT-08 */
async function expectTitleTidiedByTrigger(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // The database trims a title as the note is written, on insert and on update
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: '  Gate latch is loose  ' } },
    })
    expect(created.status()).toBe(201)
    const note = (await created.json()) as { id: string | number; fields: Record<string, unknown> }
    try {
      expect(note.fields['title']).toBe('Gate latch is loose')
      const updated = await sam.patch(`/api/tables/notes/records/${note.id}`, {
        data: { fields: { title: ' Gate latch fixed ' } },
      })
      expect(updated.ok()).toBe(true)
      // The change is read back as the database stored it
      const read = await sam.get(`/api/tables/notes/records/${note.id}`)
      expect(((await read.json()) as { fields: Record<string, unknown> }).fields['title']).toBe(
        'Gate latch fixed'
      )
    } finally {
      await sam.delete(`/api/tables/notes/records/${note.id}`)
    }
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-094 — DAT-07 */
async function expectTeamNoteCount(url: string): Promise<void> {
  const ines = await sessionAs(url, INES)
  const river = await recordBy(ines, 'teams', ['name', 'River survey'])
  // Ines, the admin, calls the function over HTTP and gets the River survey's three notes
  const admin = await keyClientAs(url, INES)
  const sam = await keyClientAs(url, SAM)
  const visitor = await anonymousClient(url)
  try {
    const called = await admin.post('/api/database-functions/count_team_notes', {
      data: { team: Number(river.id) },
    })
    expect(called.status()).toBe(200)
    expect(Number(((await called.json()) as { result: unknown }).result)).toBe(3)
    // Sam, a member whose note reads are bound by a row rule, gets the answer of a function that does not exist
    const member = await sam.post('/api/database-functions/count_team_notes', {
      data: { team: Number(river.id) },
    })
    expect(member.status()).toBe(404)
    // and so does a visitor
    const outside = await visitor.post('/api/database-functions/count_team_notes', {
      data: { team: Number(river.id) },
    })
    expect([401, 404]).toContain(outside.status())
  } finally {
    await admin.dispose()
    await sam.dispose()
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-095 — DAT-04 */
async function expectUuidColumn(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // A note written offline carries the phone's own id for it, stored in PostgreSQL's uuid type
    const clientRef = randomUUID()
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Otter spraint on the weir', client_ref: clientRef } },
    })
    expect(created.status()).toBe(201)
    const { id } = (await created.json()) as { id: string | number }
    try {
      const read = await sam.get(`/api/tables/notes/records/${id}`)
      expect(
        ((await read.json()) as { fields: Record<string, unknown> }).fields['client_ref']
      ).toBe(clientRef)
      // A reference that is not a uuid is refused by the column's type, and nothing is stored
      const malformed = await sam.post('/api/tables/notes/records', {
        data: { fields: { title: 'Otter spraint, again', client_ref: 'phone-7-note-12' } },
      })
      expect(malformed.status()).toBe(400)
      expect(
        (await listRecords(sam, 'notes')).some((n) => n.fields['title'] === 'Otter spraint, again')
      ).toBe(false)
    } finally {
      await sam.delete(`/api/tables/notes/records/${id}`)
    }
  } finally {
    await sam.dispose()
  }
}

/** A list of an entry file, read from the file it names when it has one of its own. */
const listOf = async (value: unknown): Promise<unknown[]> =>
  typeof value === 'object' && value !== null && '$ref' in value
    ? (Bun.YAML.parse(
        await readFile(join(CONFIG_PATH, '..', String(value.$ref)), 'utf8')
      ) as unknown[])
    : (value as unknown[])

/**
 * The two entry files declare one app: app.postgres.yaml keeps every key of
 * app.yaml as it is, and adds its postgres block, the archive connection, its
 * variables and the archive table.
 */
async function expectSameAppOnBothEngines(): Promise<void> {
  const sqlite = Bun.YAML.parse(await readFile(CONFIG_PATH, 'utf8')) as Record<string, unknown>
  const postgres = Bun.YAML.parse(await readFile(POSTGRES_CONFIG_PATH, 'utf8')) as Record<
    string,
    unknown
  >
  expect(postgres['postgres']).toBeDefined()
  for (const [key, value] of Object.entries(sqlite)) {
    if (key === 'env' || key === 'tables') {
      expect(await listOf(postgres[key]), key).toEqual(expect.arrayContaining(await listOf(value)))
    } else {
      expect(postgres[key], key).toEqual(value)
    }
  }
}

test.describe('US-TEMPLATE-BACKEND-002: Tables, files and the database', () => {
  // The preset the scaffold's .env.example names, as an operator copies it
  const app = useSeededTemplate({
    STORAGE_TRANSFORM_PRESETS: '{"thumb":{"width":160,"height":160,"fit":"inside"}}',
  })

  test(
    'APP-TEMPLATE-BACKEND-011: DAT-02 · four tables, profiles, teams, notes and webhook events, each row under a key of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded tables
      // WHEN: Ines lists them
      // THEN: 3 profiles, 1 team, 12 notes and 2 events, each with its own id
      await expectKeyedTables(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-012: DAT-03 · a note points at its team, and a note pointing at no team is refused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the River survey team and its notes
      // WHEN: a note is read, and one is written against a team that does not exist
      // THEN: the first names the team, the second is refused
      await expectForeignKeys(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-013: DAT-04 · a note keeps a title, a body, several tags, an owner and its created and updated times',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the notes table
      // WHEN: it is described and a note read
      // THEN: each column has its kind, tags a list
      await expectColumnTypes(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-014: DAT-13 · the schema is written as one file per table, which the app validates and migrates from',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: config/tables/ is listed and the app validated
      // THEN: a file per table, referenced from app.yaml, and a valid schema
      await expectSchemaAsFiles()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-015: DAT-15 · the private attachments bucket takes an image from a signed-in member and refuses a wrong file type or a visitor',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the attachments bucket, images and PDFs up to 5 MB
      // WHEN: Sam uploads a PNG and an executable, and a visitor uploads a PNG
      // THEN: the PNG is kept; the executable and the visitor are refused
      await expectPrivateBucket(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-016: DAT-16 · the bucket grants upload and download to every signed-in person, by role',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the bucket permissions in the bucket's own file
      // WHEN: Priya uploads a file
      // THEN: it is kept, as the authenticated role allows
      await expectBucketByRole(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-017: DAT-05 · the template keeps team names unique, refuses a negative water depth on a note by a check, and the engine indexes the notes the way the app reads them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: teams.name declared unique, the notes check chk_depth_not_negative, and no index declared on the notes
      // WHEN: Ines creates Hedge survey then a second River survey, and Sam writes depths of -4 and 35 cm
      // THEN: the second River survey answers 409, -4 is refused, 35 is kept, and the stored notes are indexed by creation time, team and owner
      await expectConstraintsAndIndex(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-018: DAT-06 · the template adds a todo_notes view, and Sam reads through it only the notes tagged todo that his rules let him read',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the notes table declaring the todo_notes view (tags contains todo)
      // WHEN: Sam lists the notes with ?view=todo_notes
      // THEN: his two todo notes, and not Priya's
      await expectTodoView(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-020: DAT-10 · the template adds a reviewer role, Marta, who reads every note and writes none',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the reviewer role in auth.yaml, exempt from the notes read rule, and Marta seeded with it
      // WHEN: Marta lists the notes, edits one and creates one
      // THEN: she reads all six, both writes are refused, and the note is unchanged
      await expectReviewerRole(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-021: DAT-12 · the template keeps a member outside service token on the profile, encrypted in the database and never read back',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: profiles.api_token, a write-only long text stored encrypted
      // WHEN: Sam writes a token on his profile, then he and Ines read the profile
      // THEN: neither read carries it, the record says one is stored, and the database file holds only its envelope
      await expectEncryptedToken(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-022: DAT-18 · the template names a thumb image preset, and an attachment comes back resized under that name',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: STORAGE_TRANSFORM_PRESETS with thumb, as the scaffold's .env.example names it
      // WHEN: Sam uploads an image and asks for it with ?preset=thumb, then ?preset=poster
      // THEN: the first is an image, the unknown preset is refused with 400
      await expectThumbnailPreset(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-096: DAT-16 · the template lets a file of the attachments bucket be downloaded only by the person who stored it, the reviewer and the admin',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the bucket's download condition on uploadedBy, with reviewer exempt
      // WHEN: Sam uploads a file, then Sam, Marta, Ines and Priya ask for it
      // THEN: the first three get it, Priya gets 404
      await expectFileCondition(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-092: DAT-14 · the template tells, in its own notes, how to place its tables in OrioleDB with DATABASE_TABLE_ACCESS_METHOD on a server that provides it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, its template.yaml writing the storage engine note
      // WHEN: the template part of its notes are read
      // THEN: it shows DATABASE_TABLE_ACCESS_METHOD set to orioledb, and no accessMethods block
      await expectAccessMethodExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-DAT-REGRESSION: the tables, the files and the database as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-017: constraints and the derived indexes', async () => {
        await expectConstraintsAndIndex(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-BACKEND-021: an encrypted token', async () => {
        await expectEncryptedToken(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-BACKEND-022: a thumbnail preset', async () => {
        await expectThumbnailPreset(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-096: a condition on each file', async () => {
        await expectFileCondition(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-020: the reviewer role', async () => {
        await expectReviewerRole(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-018: a saved view', async () => {
        await expectTodoView(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-092: the storage engine note', async () => {
        await expectAccessMethodExplained()
      })

      await test.step('APP-TEMPLATE-BACKEND-011: keyed tables', async () => {
        await expectKeyedTables(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-012: foreign keys', async () => {
        await expectForeignKeys(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-013: column types', async () => {
        await expectColumnTypes(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-014: the schema as files', async () => {
        await expectSchemaAsFiles()
      })

      await test.step('APP-TEMPLATE-BACKEND-015: the private bucket', async () => {
        await expectPrivateBucket(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-016: the bucket by role', async () => {
        await expectBucketByRole(app.url())
      })
    }
  )
})

/**
 * The same template on PostgreSQL: its second entry file, app.postgres.yaml,
 * booted on a scratch database, with the outside archive the notes table's
 * neighbour reads in place on a second scratch database.
 */
const archive: { db?: Awaited<ReturnType<typeof scratchDatabase>> } = {}

test.describe('US-TEMPLATE-BACKEND-002: Tables, files and the database, on PostgreSQL', () => {
  test.beforeAll(async () => {
    archive.db = await scratchDatabase('field_archive')
    await archive.db.query(
      'CREATE TABLE survey_sites (site_code text PRIMARY KEY, name text NOT NULL, surveyed_in integer)'
    )
    await archive.db.query(
      "INSERT INTO survey_sites VALUES ('RS-01', 'Footbridge reach', 2018), ('RS-02', 'Mill leat', 2018)"
    )
  })

  test.afterAll(async () => {
    await archive.db?.drop()
  })

  // The archive's address comes from the environment; its port and its TLS
  // are lines of its own file the operator edits, as here for a local copy
  const app = usePostgresTemplate(
    () => {
      const at = new URL(archive.db?.url ?? 'postgres://localhost/none')
      // `localhost` may resolve to an address the container does not answer on: dial the loopback
      const host = at.hostname === 'localhost' ? '127.0.0.1' : at.hostname
      return {
        FIELD_ARCHIVE_DB_HOST: host,
        FIELD_ARCHIVE_DB_NAME: at.pathname.slice(1),
        FIELD_ARCHIVE_DB_USER: decodeURIComponent(at.username),
        FIELD_ARCHIVE_DB_PASSWORD: decodeURIComponent(at.password),
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: host,
      }
    },
    () => [
      {
        file: 'config/connections/field-archive.yaml',
        from: 'port: 5432',
        to: `port: ${new URL(archive.db?.url ?? 'postgres://localhost:5432/none').port}`,
      },
      {
        file: 'config/connections/field-archive.yaml',
        from: 'tls: { mode: verify-full }',
        to: 'tls: { mode: disable }',
      },
    ]
  )

  test(
    'APP-TEMPLATE-BACKEND-094: DAT-07 · the template declares a database function counting a team notes, which the admin calls over HTTP and a member or a visitor cannot',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: app.postgres.yaml, the same app as app.yaml plus count_team_notes(team) callable by the admin
      // WHEN: Ines calls it for the River survey, then Sam, and a visitor
      // THEN: Ines gets 3; Sam and the visitor get the answer of a function that does not exist
      await expectSameAppOnBothEngines()
      await expectTeamNoteCount(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-019: DAT-08 · the template trims the title of a note in the database, by a trigger run before each insert and update',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the notes_tidy_title trigger of app.postgres.yaml
      // WHEN: Sam writes a title with spaces around it, then changes it the same way
      // THEN: the created note and the changed note read back with the title trimmed
      await expectTitleTidiedByTrigger(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-095: DAT-04 · run on PostgreSQL, a note keeps the phone own reference in a uuid column, and a reference that is not one is refused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: notes.client_ref stored as uuid by the postgres block
      // WHEN: Sam writes a note with a uuid reference, then one with phone-7-note-12
      // THEN: the first reads back as written, the second answers 400 and is not stored
      await expectUuidColumn(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-091: DAT-09 · run on PostgreSQL, the template installs the citext extension and keeps display names in it, so a name is found whatever its case',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the postgres block declaring citext and profiles.display_name stored in it
      // WHEN: a visitor filters the profiles on display_name equals SAM O.
      // THEN: Sam's profile, Sam O., is the one answer
      await expectCitextNames(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-090: DAT-11 · run on PostgreSQL, the template reads the survey sites of the older archive database of the team in place, as the archive_sites table, once its port and TLS are set for the archive',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the field-archive connection, its port and TLS edited by the operator, and archive_sites sourced from survey_sites
      // WHEN: a row is added in the archive, then Ines, Sam and a visitor list archive_sites
      // THEN: Ines and Sam read every site, the new one included; the visitor gets 401
      if (archive.db === undefined) throw new Error('the archive database was not created')
      await expectArchiveReadInPlace(app.url(), archive.db)
    }
  )

  // REGRESSION-SPLIT: dialect — app.postgres.yaml runs only on PostgreSQL, booted on its own scratch database
  test(
    'APP-TEMPLATE-BACKEND-DAT-PG-REGRESSION: the database objects of the PostgreSQL entry file',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-094: a function over HTTP', async () => {
        await expectSameAppOnBothEngines()
        await expectTeamNoteCount(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-019: a trigger', async () => {
        await expectTitleTidiedByTrigger(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-095: a uuid column', async () => {
        await expectUuidColumn(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-091: an extension', async () => {
        await expectCitextNames(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-090: a table read in place', async () => {
        if (archive.db === undefined) throw new Error('the archive database was not created')
        await expectArchiveReadInPlace(app.url(), archive.db)
      })
    }
  )
})
