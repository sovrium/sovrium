/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for the link tables of two many-to-many fields that point at the
 * same table across restarts: after an upgrade started on a config that did
 * not change, with names longer than PostgreSQL keeps, and when one of the
 * fields is renamed.
 *
 * Source: src/domain/models/app/tables/
 *
 * The sibling criteria — the links kept apart, a shared table split after a
 * config change, a second field added — are in `relationship.spec.ts`. This
 * file exists because the relationship story holds the fifty criteria a story
 * takes, and a sub-story's spec is the file named after it.
 *
 * Spawned servers, the fixture's default: every boot reads the server's
 * output, and each test boots both engines in turn — but the long names,
 * whose cut at 63 characters is PostgreSQL's alone.
 */

/** The two engines a test runs on in turn, one fresh database each. */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const
type Engine = (typeof BOTH_ENGINES)[number]

/** A many-to-many value as sorted id strings; an absent value is no links. */
const idsOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : []).map(String).toSorted()

/** The lines a start printed naming a shared link table for a person to review. */
const reviewLines = (output: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes('stored their links in one link table'))

/** The editor who writes the desk. */
const EDITOR = {
  email: 'editor@desk.example',
  password: 'Desk-Editor-2026!',
  name: 'Mireille Baptiste',
} as const

/**
 * An editorial desk: sources, and articles that cite some of them (`source`,
 * field 2) and feature others (`featured`, field 3) — two many-to-many fields
 * to the same table. `featured: false` or `source: false` leaves that field
 * out; `featuredAs` gives field 3 another name under the same id.
 */
const editorialDeskApp = (
  options: {
    readonly featured?: boolean
    readonly source?: boolean
    readonly featuredAs?: string
  } = {}
) =>
  ({
    name: 'editorial-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'sources',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      },
      {
        id: 2,
        name: 'articles',
        fields: [
          { id: 1, name: 'headline', type: 'single-line-text' as const, required: true },
          ...(options.source === false
            ? []
            : [
                {
                  id: 2,
                  name: 'source',
                  type: 'relationship' as const,
                  relatedTable: 'sources',
                  relationType: 'many-to-many' as const,
                },
              ]),
          ...(options.featured === false
            ? []
            : [
                {
                  id: 3,
                  name: options.featuredAs ?? 'featured',
                  type: 'relationship' as const,
                  relatedTable: 'sources',
                  relationType: 'many-to-many' as const,
                },
              ]),
        ],
      },
    ],
  }) as const

/** The newsroom's article table, its wire-source table, and the pair they name. */
const NEWSROOM = {
  articles: 'newsroom_articles',
  sources: 'newsroom_wire_sources',
  pair: 'newsroom_articles_newsroom_wire_sources',
  cited: 'cited_wire_sources',
  featured: 'featured_wire_sources_of_the_week',
} as const

/**
 * A newsroom whose table names are long: each of its two many-to-many fields
 * to the wire sources stores its links in a table named after both tables and
 * the field — 58 characters for `cited_wire_sources`, 73 for
 * `featured_wire_sources_of_the_week`, more than the 63 PostgreSQL keeps.
 */
const newsroomApp = () =>
  ({
    name: 'newsroom',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: NEWSROOM.sources,
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      },
      {
        id: 2,
        name: NEWSROOM.articles,
        fields: [
          { id: 1, name: 'headline', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: NEWSROOM.cited,
            type: 'relationship' as const,
            relatedTable: NEWSROOM.sources,
            relationType: 'many-to-many' as const,
          },
          {
            id: 3,
            name: NEWSROOM.featured,
            type: 'relationship' as const,
            relatedTable: NEWSROOM.sources,
            relationType: 'many-to-many' as const,
          },
        ],
      },
    ],
  }) as const

type DeskRequest = {
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
  patch: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}

type DeskQuery = (query: string | string[]) => Promise<{ rows: unknown[] }>

/** Reuters, AFP and Le Monde, ids 1 to 3, and article 1 with the links given, none by default. */
const seedDesk = async (
  request: DeskRequest,
  links: { readonly source?: readonly string[]; readonly featured?: readonly string[] } = {}
): Promise<void> => {
  for (const title of ['Reuters', 'AFP', 'Le Monde']) {
    const created = await request.post('/api/tables/sources/records', { data: { title } })
    expect(created.status(), title).toBe(201)
  }
  const article = await request.post('/api/tables/articles/records', {
    data: { headline: 'Port strike enters its third week', ...links },
  })
  expect(article.status(), 'article').toBe(201)
}

/** The ids one field of article 1 links to, read through the records API. */
const articleLinks = async (
  request: DeskRequest,
  field: string,
  table: string = 'articles'
): Promise<readonly string[]> => {
  const read = await request.get(`/api/tables/${table}/records/1`)
  expect(read.status(), `${table}/1`).toBe(200)
  return idsOf(((await read.json()) as { fields: Record<string, unknown> }).fields[field])
}

/**
 * Reuters, AFP and Le Monde, ids 1 to 3, and newsroom article 1 citing Reuters
 * and AFP and featuring Le Monde.
 */
const seedNewsroom = async (request: DeskRequest): Promise<void> => {
  for (const title of ['Reuters', 'AFP', 'Le Monde']) {
    const created = await request.post(`/api/tables/${NEWSROOM.sources}/records`, {
      data: { title },
    })
    expect(created.status(), title).toBe(201)
  }
  const article = await request.post(`/api/tables/${NEWSROOM.articles}/records`, {
    data: {
      headline: 'Port strike enters its third week',
      [NEWSROOM.cited]: ['1', '2'],
      [NEWSROOM.featured]: ['3'],
    },
  })
  expect(article.status(), 'newsroom article').toBe(201)
}

/**
 * The last schema migration a start recorded. A start that migrates records
 * one; a start on the checksum fast path records none.
 */
const lastMigration = async (executeQuery: DeskQuery, dialect: Engine): Promise<number> => {
  const history = dialect === 'sqlite' ? 'system_migration_history' : 'system.migration_history'
  const { rows } = await executeQuery(`SELECT MAX(version) AS version FROM ${history}`)
  return Number((rows[0] as { version: unknown }).version)
}

/**
 * The link tables from the articles to the sources, each with what identifies
 * that very table: its OID on PostgreSQL, its root page on SQLite. A table
 * rebuilt under the same name gets a new one.
 */
const articleLinkTables = async (
  executeQuery: DeskQuery,
  dialect: Engine,
  pair: string = 'articles_sources'
): Promise<readonly string[]> => {
  const catalog =
    dialect === 'sqlite'
      ? `SELECT name, rootpage AS identity FROM sqlite_master WHERE type = 'table' AND name LIKE '${pair}%' ORDER BY name`
      : `SELECT c.relname AS name, c.oid AS identity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE '${pair}%' ORDER BY c.relname`
  const { rows } = await executeQuery(catalog)
  return (rows as { name: string; identity: unknown }[]).map(
    ({ name, identity }) => `${name}#${String(identity)}`
  )
}

/** The names of the link tables from the articles to the sources. */
const namesOf = (tables: readonly string[]): readonly string[] =>
  tables.map((table) => table.split('#')[0] ?? table)

/** The two tables a shared link table joins, and the key column of each end. */
type LinkPair = {
  readonly source: string
  readonly related: string
  readonly sourceKey: string
  readonly relatedKey: string
}

const ARTICLES_SOURCES: LinkPair = {
  source: 'articles',
  related: 'sources',
  sourceKey: 'article_id',
  relatedKey: 'source_id',
}

const NEWSROOM_PAIR: LinkPair = {
  source: NEWSROOM.articles,
  related: NEWSROOM.sources,
  sourceKey: 'newsroom_article_id',
  relatedKey: 'newsroom_wire_source_id',
}

/**
 * Put back the shape an earlier version wrote for the very same config: one
 * link table for both fields, `<articles>_<sources>`, linking article 1 to
 * Reuters, AFP and Le Monde with nothing saying which field wrote each link.
 * The stored checksum is left as the last start wrote it, so it still matches
 * the config.
 */
const restoreSharedLinkTable = async (
  executeQuery: DeskQuery,
  dialect: Engine,
  { source, related, sourceKey, relatedKey }: LinkPair = ARTICLES_SOURCES
): Promise<void> => {
  const shared = `${source}_${related}`
  for (const name of namesOf(await articleLinkTables(executeQuery, dialect, shared))) {
    await executeQuery(`DROP TABLE IF EXISTS "${name}"`)
  }
  await executeQuery([
    `CREATE TABLE ${shared} (
      ${sourceKey} INTEGER NOT NULL,
      ${relatedKey} INTEGER NOT NULL,
      PRIMARY KEY (${sourceKey}, ${relatedKey}),
      CONSTRAINT ${shared}_${sourceKey}_fkey FOREIGN KEY (${sourceKey}) REFERENCES ${source}(id),
      CONSTRAINT ${shared}_${relatedKey}_fkey FOREIGN KEY (${relatedKey}) REFERENCES ${related}(id)
    )`,
    `INSERT INTO ${shared} (${sourceKey}, ${relatedKey}) VALUES (1, 1), (1, 2), (1, 3)`,
  ])
}

/** One line names the shared table, both fields and the number of links. */
const expectOneReviewLine = (
  output: string,
  dialect: Engine,
  names: { readonly table: string; readonly fields: readonly string[] } = {
    table: 'articles_sources',
    fields: ['source', 'featured'],
  }
): void => {
  const warnings = reviewLines(output)
  expect(warnings, dialect).toHaveLength(1)
  expect(warnings[0], dialect).toContain(`"${names.table}"`)
  for (const field of names.fields) expect(warnings[0], dialect).toContain(`"${field}"`)
  expect(warnings[0], dialect).toContain('3 links')
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-LINK-TABLE-UPGRADE: Link tables kept across upgrades, long names and renames', () => {
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-044: an upgrade started on an unchanged config splits a link table two fields shared, once, and leaves a field alone with its related table on the fast path, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      serverOutput,
    }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the desk started with its two fields to the sources, three sources and an
        // article — this start stores the checksum of exactly this config
        await startServerWithSchema(editorialDeskApp(), {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedDesk(request)

        // AND: the link tables in the shape an earlier version wrote for this very config: one
        // `articles_sources` for both fields, holding three links whose field cannot be told
        await restoreSharedLinkTable(executeQuery, dialect)
        const recorded = await lastMigration(executeQuery, dialect)

        // WHEN: the upgraded version starts on the same config, unchanged
        const upgrade = serverOutput().length
        await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
        await signIn(EDITOR)

        // THEN: the start did not take the fast path the unchanged checksum offered
        expect(await lastMigration(executeQuery, dialect), dialect).toBe(recorded + 1)

        // AND: each field holds all three links
        expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
        expect(await articleLinks(request, 'featured'), dialect).toEqual(['1', '2', '3'])

        // AND: one line names the shared table, both fields and the number of links
        expectOneReviewLine(serverOutput().slice(upgrade), dialect)

        // AND: the two fields keep separate links from then on
        const cleared = await request.patch('/api/tables/articles/records/1', {
          data: { featured: [] },
        })
        expect(cleared.status(), dialect).toBe(200)
        expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
        expect(await articleLinks(request, 'featured'), dialect).toEqual([])

        // WHEN: the app starts once more, on the same config
        const again = serverOutput().length
        await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
        await signIn(EDITOR)

        // THEN: nothing is split again — the fast path, no second copy, no second line
        expect(await lastMigration(executeQuery, dialect), dialect).toBe(recorded + 1)
        expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
        expect(await articleLinks(request, 'featured'), dialect).toEqual([])
        expect(reviewLines(serverOutput().slice(again)), dialect).toEqual([])

        // GIVEN: a desk whose articles have ONE many-to-many field to the sources, an article
        // citing Reuters and AFP, its links in `articles_sources`
        await startServerWithSchema(editorialDeskApp({ featured: false }), {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedDesk(request, { source: ['1', '2'] })
        const tables = await articleLinkTables(executeQuery, dialect)
        expect(namesOf(tables), dialect).toEqual(['articles_sources'])
        const single = await lastMigration(executeQuery, dialect)

        // WHEN: the app starts again on the same config
        await startServerWithSchema(editorialDeskApp({ featured: false }), {
          databaseEngine: dialect,
        })
        await signIn(EDITOR)

        // THEN: the start took the fast path, and the link table is the very same table
        expect(await lastMigration(executeQuery, dialect), dialect).toBe(single)
        expect(await articleLinkTables(executeQuery, dialect), dialect).toEqual(tables)
        expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2'])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-045: two many-to-many fields whose link tables are named past the 63 characters PostgreSQL keeps start again and again with their links, on a fresh database and after an upgrade from one shared link table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      serverOutput,
    }) => {
      const dialect = 'postgres' as const

      // GIVEN: a newsroom on PostgreSQL whose two fields to the wire sources store their links in
      // tables named 58 and 73 characters long, and an article citing Reuters and AFP and
      // featuring Le Monde
      await startServerWithSchema(newsroomApp(), { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedAdmin(EDITOR)
      await seedNewsroom(request)

      // WHEN: the newsroom starts again on the same config
      await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
      await signIn(EDITOR)

      // THEN: each field still holds its own links, in its own link table
      expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual(['1', '2'])
      expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual(['3'])
      expect(await articleLinkTables(executeQuery, dialect, NEWSROOM.pair)).toHaveLength(2)

      // AND: a link written after the restart reads back under its field alone
      const cited = await request.patch(`/api/tables/${NEWSROOM.articles}/records/1`, {
        data: { [NEWSROOM.cited]: ['3'] },
      })
      expect(cited.status()).toBe(200)
      expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual([
        '1',
        '2',
        '3',
      ])
      expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual(['3'])

      // GIVEN: the link tables in the shape an earlier version wrote for this very config: one
      // `newsroom_articles_newsroom_wire_sources` for both fields, holding three links
      await restoreSharedLinkTable(executeQuery, dialect, NEWSROOM_PAIR)
      const recorded = await lastMigration(executeQuery, dialect)

      // WHEN: the upgraded version starts on the same config
      const upgrade = serverOutput().length
      await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
      await signIn(EDITOR)

      // THEN: the shared table is split: each field holds all three links, in its own table
      expect(await lastMigration(executeQuery, dialect)).toBe(recorded + 1)
      expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual([
        '1',
        '2',
        '3',
      ])
      expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual([
        '1',
        '2',
        '3',
      ])
      expect(await articleLinkTables(executeQuery, dialect, NEWSROOM.pair)).toHaveLength(2)

      // AND: one line names the shared table, both fields and the number of links
      expectOneReviewLine(serverOutput().slice(upgrade), dialect, {
        table: NEWSROOM.pair,
        fields: [NEWSROOM.cited, NEWSROOM.featured],
      })

      // WHEN: the newsroom starts once more, on the same config
      const again = serverOutput().length
      await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
      await signIn(EDITOR)

      // THEN: it starts on the fast path, with every link where it was and nothing to review
      expect(await lastMigration(executeQuery, dialect)).toBe(recorded + 1)
      expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual([
        '1',
        '2',
        '3',
      ])
      expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual([
        '1',
        '2',
        '3',
      ])
      expect(reviewLines(serverOutput().slice(again))).toEqual([])
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-RELATIONSHIP-046: renaming one of two many-to-many fields that point at the same table, under its id, keeps its links and its sibling's, on both engines",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the desk with its two fields to the sources, and an article citing Reuters and
        // AFP and featuring Le Monde
        await startServerWithSchema(editorialDeskApp(), {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedDesk(request, { source: ['1', '2'], featured: ['3'] })

        // WHEN: the app starts with `featured` renamed `highlighted`, under the same id
        await startServerWithSchema(editorialDeskApp({ featuredAs: 'highlighted' }), {
          databaseEngine: dialect,
        })
        await signIn(EDITOR)

        // THEN: the renamed field holds the links it held, and its sibling keeps its own
        expect(await articleLinks(request, 'highlighted'), dialect).toEqual(['3'])
        expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2'])

        // AND: its links moved to the table its new name derives, and no table is left behind
        expect(namesOf(await articleLinkTables(executeQuery, dialect)), dialect).toEqual([
          'articles_sources_highlighted',
          'articles_sources_source',
        ])
      }
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-RELATIONSHIP-047: renaming one of two many-to-many fields that point at the same table while removing the other, which holds no links, on the same start keeps the renamed field's links, on both engines",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: the desk with its two fields to the sources, and an article featuring Reuters
        // and Le Monde and citing none — `source` holds no link, so removing it deletes nothing
        await startServerWithSchema(editorialDeskApp(), {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin(EDITOR)
        await seedDesk(request, { featured: ['1', '3'] })

        // WHEN: the app starts with `source` removed and `featured` renamed `highlighted`, under
        // the same id
        await startServerWithSchema(
          editorialDeskApp({ source: false, featuredAs: 'highlighted' }),
          {
            databaseEngine: dialect,
          }
        )
        await signIn(EDITOR)

        // THEN: the renamed field holds the links it held
        expect(await articleLinks(request, 'highlighted'), dialect).toEqual(['1', '3'])

        // AND: alone with the sources again, it keeps them in the table named after the two tables
        expect(namesOf(await articleLinkTables(executeQuery, dialect)), dialect).toEqual([
          'articles_sources',
        ])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-LINK-TABLE-UPGRADE-REGRESSION: an editorial desk upgrades on its unchanged config, renames its fields and keeps every link, on either engine, and a newsroom with long names does on PostgreSQL',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      serverOutput,
    }) => {
      // Seven boots per engine and four more on PostgreSQL. Each is a restart under test or the
      // fresh database it needs: the renames ride on the database the upgrade left, so they
      // take one boot each and no fresh one.
      test.setTimeout(240_000)
      for (const dialect of BOTH_ENGINES) {
        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-044: an upgrade on an unchanged config splits a shared link table once', async () => {
          await startServerWithSchema(editorialDeskApp(), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin(EDITOR)
          await seedDesk(request)
          await restoreSharedLinkTable(executeQuery, dialect)
          const recorded = await lastMigration(executeQuery, dialect)
          const upgrade = serverOutput().length
          await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
          await signIn(EDITOR)
          expect(await lastMigration(executeQuery, dialect), dialect).toBe(recorded + 1)
          expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
          expect(await articleLinks(request, 'featured'), dialect).toEqual(['1', '2', '3'])
          expectOneReviewLine(serverOutput().slice(upgrade), dialect)
          await request.patch('/api/tables/articles/records/1', { data: { featured: [] } })
          expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
          // The same config again: the restart is the subject, so it is not reused
          const again = serverOutput().length
          await startServerWithSchema(editorialDeskApp(), { databaseEngine: dialect })
          await signIn(EDITOR)
          expect(await lastMigration(executeQuery, dialect), dialect).toBe(recorded + 1)
          expect(await articleLinks(request, 'featured'), dialect).toEqual([])
          expect(reviewLines(serverOutput().slice(again)), dialect).toEqual([])
        })

        await test.step("APP-TABLES-FIELD-TYPES-RELATIONSHIP-046: renaming one of the two fields under its id keeps its links and its sibling's", async () => {
          await request.patch('/api/tables/articles/records/1', { data: { featured: ['3'] } })
          await startServerWithSchema(editorialDeskApp({ featuredAs: 'highlighted' }), {
            databaseEngine: dialect,
          })
          await signIn(EDITOR)
          expect(await articleLinks(request, 'highlighted'), dialect).toEqual(['3'])
          expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2', '3'])
          expect(namesOf(await articleLinkTables(executeQuery, dialect)), dialect).toEqual([
            'articles_sources_highlighted',
            'articles_sources_source',
          ])
        })

        await test.step("APP-TABLES-FIELD-TYPES-RELATIONSHIP-047: renaming one field while removing its sibling, which holds no links, keeps the renamed field's links", async () => {
          await request.patch('/api/tables/articles/records/1', { data: { source: [] } })
          await startServerWithSchema(
            editorialDeskApp({ source: false, featuredAs: 'spotlight' }),
            {
              databaseEngine: dialect,
            }
          )
          await signIn(EDITOR)
          expect(await articleLinks(request, 'spotlight'), dialect).toEqual(['3'])
          expect(namesOf(await articleLinkTables(executeQuery, dialect)), dialect).toEqual([
            'articles_sources',
          ])
        })

        await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-044: a field alone with its related table keeps its link table and its fast start', async () => {
          await startServerWithSchema(editorialDeskApp({ featured: false }), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin(EDITOR)
          await seedDesk(request, { source: ['1', '2'] })
          const tables = await articleLinkTables(executeQuery, dialect)
          const single = await lastMigration(executeQuery, dialect)
          // The restart is the subject, so it is not reused
          await startServerWithSchema(editorialDeskApp({ featured: false }), {
            databaseEngine: dialect,
          })
          await signIn(EDITOR)
          expect(await lastMigration(executeQuery, dialect), dialect).toBe(single)
          expect(await articleLinkTables(executeQuery, dialect), dialect).toEqual(tables)
          expect(await articleLinks(request, 'source'), dialect).toEqual(['1', '2'])
        })
      }

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-045: link tables named past 63 characters start again and again with their links, fresh and after an upgrade', async () => {
        const dialect = 'postgres' as const
        await startServerWithSchema(newsroomApp(), { freshDatabase: true, databaseEngine: dialect })
        await createAuthenticatedAdmin(EDITOR)
        await seedNewsroom(request)
        // Each restart below is the subject, so none is reused
        await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
        await signIn(EDITOR)
        expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual(['1', '2'])
        expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual(['3'])
        await restoreSharedLinkTable(executeQuery, dialect, NEWSROOM_PAIR)
        const recorded = await lastMigration(executeQuery, dialect)
        const upgrade = serverOutput().length
        await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
        await signIn(EDITOR)
        expect(await lastMigration(executeQuery, dialect)).toBe(recorded + 1)
        expectOneReviewLine(serverOutput().slice(upgrade), dialect, {
          table: NEWSROOM.pair,
          fields: [NEWSROOM.cited, NEWSROOM.featured],
        })
        await startServerWithSchema(newsroomApp(), { databaseEngine: dialect })
        await signIn(EDITOR)
        expect(await lastMigration(executeQuery, dialect)).toBe(recorded + 1)
        expect(await articleLinks(request, NEWSROOM.cited, NEWSROOM.articles)).toEqual([
          '1',
          '2',
          '3',
        ])
        expect(await articleLinks(request, NEWSROOM.featured, NEWSROOM.articles)).toEqual([
          '1',
          '2',
          '3',
        ])
        expect(await articleLinkTables(executeQuery, dialect, NEWSROOM.pair)).toHaveLength(2)
      })
    }
  )
})
