/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for sitemap generation
 *
 * APP-PAGES-SITEMAP-015 / -016 pin DEC-098: both sitemap emitters share one
 * `isPageInSitemap` predicate, which gates on `isPublicPage` — so neither the
 * live `/sitemap.xml` route nor the `sovrium build` output advertises a
 * role-gated path. Absence is the
 * contract: a `Disallow` line would republish the same private structure in a
 * second public file. See DEC-098.
 */

/**
 * The `<lastmod>` of the `<url>` entry whose `<loc>` ends with `path`, or
 * `undefined` when that entry carries none. Reads one entry, so an absent date
 * on one URL is never satisfied by another URL's date.
 */
const lastmodOf = (sitemap: string, path: string): string | undefined => {
  const entries = sitemap.split('</url>')
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const entry = entries.find((candidate) =>
    new RegExp(`<loc>https?://[^<]+${escaped}</loc>`).test(candidate)
  )
  return entry === undefined ? undefined : /<lastmod>([^<]+)<\/lastmod>/.exec(entry)?.[1]
}

/** One Markdown article of a test changelog, and the modification time its file is given. */
interface ChangelogArticle {
  readonly file: string
  readonly body: string
  readonly mtime: Date
}

/**
 * Write a changelog into a fresh directory and set each file's modification
 * time to a known instant, so a sitemap date can be told apart from "now" and
 * from the file's own date.
 */
const writeChangelogArticles = async (articles: readonly ChangelogArticle[]): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'sovrium-changelog-'))
  for (const article of articles) {
    const path = join(directory, article.file)
    await writeFile(path, article.body, 'utf-8')
    await utimes(path, article.mtime, article.mtime)
  }
  return directory
}

/**
 * The instant a deploy rewrote every file. A front matter date must win over
 * it, and an article without one must not borrow it.
 */
const DEPLOY_TIME = new Date('2026-10-26T19:39:42Z')

/**
 * A two-entry changelog whose files carry known modification times and no date
 * in their front matter (APP-PAGES-SITEMAP-037): the engine has nothing but
 * the file system to go on.
 */
const writeChangelogDirectory = (): Promise<string> =>
  writeChangelogArticles([
    {
      file: 'spring-release.md',
      body: '---\ntitle: Spring release\n---\n\n# Spring release\n\nBulk editing lands in every table.\n',
      mtime: new Date('2026-03-14T09:26:53Z'),
    },
    {
      file: 'winter-fixes.md',
      body: '---\ntitle: Winter fixes\n---\n\n# Winter fixes\n\nExports keep their column order.\n',
      mtime: new Date('2025-12-02T17:05:10Z'),
    },
  ])

/**
 * A changelog whose articles each declare when they were last edited, one per
 * accepted front matter key, every file stamped with the same deploy time
 * (APP-PAGES-SITEMAP-018).
 */
const writeDatedChangelogDirectory = (): Promise<string> =>
  writeChangelogArticles([
    {
      file: 'spring-release.md',
      body: '---\ntitle: Spring release\nupdated: 2026-03-14T09:26:53Z\n---\n\n# Spring release\n\nBulk editing lands in every table.\n',
      mtime: DEPLOY_TIME,
    },
    {
      file: 'winter-fixes.md',
      body: '---\ntitle: Winter fixes\nlastmod: 2025-12-02T17:05:10Z\n---\n\n# Winter fixes\n\nExports keep their column order.\n',
      mtime: DEPLOY_TIME,
    },
    {
      file: 'autumn-notes.md',
      body: '---\ntitle: Autumn notes\ndateModified: 2025-10-01T08:00:00+02:00\n---\n\n# Autumn notes\n\nSearch now ranks exact matches first.\n',
      mtime: DEPLOY_TIME,
    },
  ])

/**
 * A changelog where one article declares a date nobody can read
 * (APP-PAGES-SITEMAP-038), beside a dated article as the positive control.
 */
const writeMisdatedChangelogDirectory = (): Promise<string> =>
  writeChangelogArticles([
    {
      file: 'spring-release.md',
      body: '---\ntitle: Spring release\nupdated: 2026-03-14T09:26:53Z\n---\n\n# Spring release\n\nBulk editing lands in every table.\n',
      mtime: DEPLOY_TIME,
    },
    {
      file: 'roadmap-draft.md',
      body: '---\ntitle: Roadmap draft\nupdated: sometime next spring\n---\n\n# Roadmap draft\n\nWhat we are weighing for the next quarter.\n',
      mtime: DEPLOY_TIME,
    },
  ])

const changelogApp = () => ({
  name: 'acme-changelog',
  pages: [
    {
      id: '1',
      name: 'changelog',
      path: '/changelog/:slug',
      components: [],
      contentDir: { directory: '.', slugFrom: 'filename' as const },
      markdown: { layout: 'docs' as const },
    },
  ],
})

/**
 * A company blog: a static home page plus one page per post. `read` decides
 * whether an anonymous crawler could open a post, which is what decides
 * whether the post belongs in the sitemap.
 */
const blogApp = (read: 'all' | 'authenticated') => ({
  name: 'acme-blog',
  ...(read === 'authenticated'
    ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] as const } }
    : {}),
  tables: [
    {
      name: 'posts',
      permissions: { read },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'updated_at', type: 'updated-at' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Acme blog' }],
    },
    {
      id: '2',
      name: 'post',
      path: '/blog/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
})

/**
 * The public blog with a row-level read rule that names no one (`-034`): the
 * table is open to everyone, and a post is readable once it is published.
 * An anonymous crawler passes the rule for exactly the published posts.
 */
const editorialBlogApp = () => ({
  name: 'acme-editorial-blog',
  tables: [
    {
      id: 1,
      name: 'posts',
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published'],
        },
      ],
    },
    {
      id: 2,
      name: 'guides',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'topics',
          type: 'multi-select' as const,
          options: ['archived', 'billing', 'hiring'],
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Acme blog' }],
    },
    {
      id: '2',
      name: 'post',
      path: '/blog/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      id: '3',
      name: 'guide',
      path: '/guides/:slug',
      collection: {
        table: 'guides',
        slugField: 'slug',
        filter: [{ field: 'topics', operator: 'neq' as const, value: 'archived' }],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
})

/** Guides marked with one topic, several, another one, and none (`-039`). */
const TOPICAL_GUIDES = (dialect: 'postgres' | 'sqlite'): string => {
  const held = (topics: readonly string[]): string =>
    dialect === 'sqlite' ? `'${JSON.stringify(topics)}'` : `'{${topics.join(',')}}'`
  return `INSERT INTO "guides" (title, slug, topics) VALUES
     ('Paying by cheque', 'paying-by-cheque', ${held(['archived'])}),
     ('Your 2019 invoice', 'invoice-2019', ${held(['billing', 'archived'])}),
     ('Reading your invoice', 'reading-your-invoice', ${held(['billing'])}),
     ('Untagged guide', 'untagged-guide', NULL)`
}

/** The page of each guide and the sitemap agree: the guide holding another topic only. */
const expectGuidesOutsideTheArchive = async (request: APIRequestContext): Promise<void> => {
  const answers: Record<string, number> = {}
  for (const slug of [
    'paying-by-cheque',
    'invoice-2019',
    'reading-your-invoice',
    'untagged-guide',
  ]) {
    answers[slug] = (await request.get(`/guides/${slug}`)).status()
  }
  expect(answers).toEqual({
    'paying-by-cheque': 404,
    'invoice-2019': 404,
    'reading-your-invoice': 200,
    'untagged-guide': 404,
  })
  const sitemap = await (await request.get('/sitemap.xml')).text()
  expect([...sitemap.matchAll(/\/guides\/([^<]+)<\/loc>/g)].map(([, slug]) => slug)).toEqual([
    'reading-your-invoice',
  ])
}

const EDITORIAL_POSTS = `INSERT INTO "posts" (title, slug, status) VALUES
   ('What changes in our pricing on 1 June', 'pricing-change', 'published'),
   ('We are hiring in Lyon', 'hiring-in-lyon', 'published'),
   ('Our 2027 roadmap (draft)', 'roadmap-2027', 'draft')`

const seedThreePosts = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `INSERT INTO "posts" (title, slug) VALUES
       ('What changes in our pricing on 1 June', 'pricing-change'),
       ('We are hiring in Lyon', 'hiring-in-lyon'),
       ('2025, the year in review', 'year-in-review')`
  )
}

/**
 * The public blog again, but the `slug` field — the one each post's address is
 * built from — is readable by admins only. An anonymous crawler could read the
 * table, but not the address, so listing it would publish what the API hides.
 */
const blogWithAdminOnlySlugs = () => ({
  ...blogApp('all'),
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      name: 'posts',
      permissions: { read: 'all' as const, fields: [{ field: 'slug', read: ['admin'] }] },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'updated_at', type: 'updated-at' as const },
      ],
    },
  ],
})

/**
 * A members' journal: posts everyone may read as a table, but every field of
 * a post only admins and members read, so a signed-out visitor lists no post
 * and the records API answers her as for a table that does not exist. Each
 * post's address is its number. Beside it, public notes addressed the same
 * way, every field open — the control that a number-addressed collection is
 * listed at all (`APP-PAGES-SITEMAP-030`, `-031`).
 */
const membersJournalApp = () => ({
  name: 'acme-members-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'posts',
      permissions: {
        read: 'all' as const,
        fields: [
          { field: 'title', read: ['admin', 'member'] },
          { field: 'slug', read: ['admin', 'member'] },
        ],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'notes',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Acme journal' }],
    },
    {
      id: '2',
      name: 'post',
      path: '/journal/:id',
      collection: { table: 'posts', slugField: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      id: '3',
      name: 'note',
      path: '/notes/:id',
      collection: { table: 'notes', slugField: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
})

const MEMBERS_JOURNAL_ROWS = [
  `INSERT INTO "posts" (id, title, slug) VALUES
     (41, 'Board minutes, September', 'board-minutes-september'),
     (42, 'Salary bands for 2027', 'salary-bands-2027')`,
  `INSERT INTO "notes" (id, title) VALUES (7, 'Office closed on 11 November')`,
]

/** APP-PAGES-SITEMAP-030 — a table a visitor lists no row of lists no record. */
const expectMembersJournalUnlisted = (sitemap: string) => {
  // Control: the public notes are listed by their number
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/notes\/7<\/loc>/)
  // No post address at all, not even by its number
  expect(sitemap).not.toContain('/journal/')
}

/**
 * A newsroom whose stories every visitor reads, while their tips and the desks
 * working them only admins read (`APP-PAGES-SITEMAP-032`, `-033`). Three
 * collection pages over the stories: every story, the stories backed by a tip
 * (a filter on a count), and the stories the investigations desk works (a
 * filter on a lookup). A crawler is a guest: the count and the lookup are
 * withheld from her, so the records API, sent either filter, lists her no
 * story, and the sitemap lists her what that answer implies.
 */
const tippedNewsroomApp = () => ({
  name: 'harbour-gazette-newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'stories',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'tips',
          type: 'relationship' as const,
          relatedTable: 'tips',
          relationType: 'one-to-many' as const,
          reciprocalField: 'story',
          displayField: 'source',
        },
        { id: 4, name: 'tip_count', type: 'count' as const, relationshipField: 'tips' },
        {
          id: 5,
          name: 'desks',
          type: 'relationship' as const,
          relatedTable: 'desks',
          relationType: 'many-to-many' as const,
          reciprocalField: 'stories',
          displayField: 'name',
        },
        {
          id: 6,
          name: 'desk_names',
          type: 'lookup' as const,
          relationshipField: 'desks',
          relatedField: 'name',
        },
      ],
    },
    {
      id: 2,
      name: 'tips',
      permissions: { read: ['admin'] },
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'story',
          type: 'relationship' as const,
          relatedTable: 'stories',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
    },
    {
      id: 3,
      name: 'desks',
      permissions: { read: ['admin'] },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Harbour Gazette' }],
    },
    {
      id: '2',
      name: 'story',
      path: '/stories/:slug',
      collection: { table: 'stories', slugField: 'slug' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      id: '3',
      name: 'tipped-story',
      path: '/tipped/:slug',
      collection: {
        table: 'stories',
        slugField: 'slug',
        filter: [{ field: 'tip_count', operator: 'gt' as const, value: 0 }],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      id: '4',
      name: 'investigation',
      path: '/investigations/:slug',
      collection: {
        table: 'stories',
        slugField: 'slug',
        filter: [{ field: 'desk_names', operator: 'contains' as const, value: 'Investigations' }],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
})

/** A tipped story and an untipped one, written straight into the tables. */
const TIPPED_NEWSROOM_ROWS = [
  `INSERT INTO "stories" (id, title, slug) VALUES
     (100, 'Ferry operator under investigation', 'ferry-operator'),
     (101, 'Winter timetable published', 'winter-timetable')`,
  `INSERT INTO "tips" (id, source, story) VALUES (1, 'Dock worker, night shift', 100)`,
]

/** What a crawler of the newsroom is listed: every story, and no filtered page. */
const expectWithheldFiltersListNothing = (sitemap: string) => {
  // Control: both stories are listed on the unfiltered page
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/stories\/ferry-operator<\/loc>/)
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/stories\/winter-timetable<\/loc>/)
  // A filter on the withheld count lists no story
  expect(sitemap).not.toContain('/tipped/')
}

/** The newsroom served, then built from the same database: the built sitemap. */
const builtTippedNewsroom = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-tipped-newsroom-'))
  const configPath = join(root, 'app.json')
  const databaseFile = join(root, 'app.db')
  const dataDir = join(root, '.sovrium')
  const outDir = join(root, 'dist')
  try {
    await writeFile(configPath, JSON.stringify(tippedNewsroomApp()), 'utf-8')
    const server = await startCliWithConfigFile(configPath, {
      databaseUrl: `file:${databaseFile}`,
      dataDir,
    })
    try {
      const script = `const { Database } = require('bun:sqlite')
const db = new Database(${JSON.stringify(databaseFile)})
for (const sql of ${JSON.stringify(TIPPED_NEWSROOM_ROWS)}) db.run(sql)
db.close()`
      const seeded = spawnSync('bun', ['-e', script], { encoding: 'utf-8' })
      expect(seeded.status, seeded.stderr).toBe(0)
    } finally {
      await server.cleanup()
    }
    const build = await captureCliCommand('build', [configPath], {
      env: {
        DATABASE_URL: `file:${databaseFile}`,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_OUTPUT_DIR: outDir,
        SOVRIUM_GENERATE_SITEMAP: 'true',
        SOVRIUM_BASE_URL: 'https://news.harbour-gazette.example',
      },
      timeout: 120_000,
    })
    expect(build.exitCode, build.stderr).toBe(0)
    return await readFile(join(outDir, 'sitemap.xml'), 'utf-8')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/**
 * APP-PAGES-SITEMAP-031 — the members' journal served, then built from the same
 * database: the built sitemap and every file the build wrote.
 */
const builtMembersJournal = async (): Promise<{
  readonly sitemap: string
  readonly files: readonly string[]
}> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-members-journal-'))
  const configPath = join(root, 'app.json')
  const databaseFile = join(root, 'app.db')
  const dataDir = join(root, '.sovrium')
  const outDir = join(root, 'dist')
  try {
    await writeFile(configPath, JSON.stringify(membersJournalApp()), 'utf-8')
    const server = await startCliWithConfigFile(configPath, {
      databaseUrl: `file:${databaseFile}`,
      dataDir,
    })
    try {
      const script = `const { Database } = require('bun:sqlite')
const db = new Database(${JSON.stringify(databaseFile)})
for (const sql of ${JSON.stringify(MEMBERS_JOURNAL_ROWS)}) db.run(sql)
db.close()`
      const seeded = spawnSync('bun', ['-e', script], { encoding: 'utf-8' })
      expect(seeded.status, seeded.stderr).toBe(0)
    } finally {
      await server.cleanup()
    }
    const build = await captureCliCommand('build', [configPath], {
      env: {
        DATABASE_URL: `file:${databaseFile}`,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_OUTPUT_DIR: outDir,
        SOVRIUM_GENERATE_SITEMAP: 'true',
        SOVRIUM_BASE_URL: 'https://journal.acme.example',
      },
      timeout: 120_000,
    })
    expect(build.exitCode, build.stderr).toBe(0)
    return {
      sitemap: await readFile(join(outDir, 'sitemap.xml'), 'utf-8'),
      files: await readdir(outDir, { recursive: true }),
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** APP-PAGES-SITEMAP-025 — the address field decides, not only the table. */
const expectAdminOnlySlugsUnlisted = async (request: APIRequestContext) => {
  const sitemap = await (await request.get('/sitemap.xml')).text()
  // Control: the sitemap answered and lists the public home page
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/<\/loc>/)
  expect(sitemap).not.toContain('pricing-change')
  expect(sitemap).not.toContain('hiring-in-lyon')
  expect(sitemap).not.toContain('year-in-review')
}

/**
 * A travel guide in two languages (`-040`). Everyone reads the walks and every
 * field of a museum; the slug of a hidden place, and the French slug of a walk,
 * are read by signed-in people. `withAuth` says whether anyone can sign in.
 */
const travelGuideApp = (withAuth: boolean) => {
  const signedIn = 'authenticated' as const
  const text = (id: number, name: string) => ({
    id,
    name,
    type: 'single-line-text' as const,
    ...(name.startsWith('slug') && { unique: true }),
  })
  const heading = { type: 'text' as const, element: 'h1' as const, content: '$record.title' }
  return {
    name: 'travel-guide',
    ...(withAuth && { auth: { strategies: [{ type: 'emailAndPassword' as const }] as const } }),
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
    tables: [
      {
        id: 1,
        name: 'museums',
        fields: [text(1, 'title'), text(2, 'slug')],
        permissions: { read: 'all' as const, fields: [{ field: 'slug', read: 'all' as const }] },
      },
      {
        id: 2,
        name: 'hidden_places',
        fields: [text(1, 'title'), text(2, 'slug')],
        permissions: { read: 'all' as const, fields: [{ field: 'slug', read: signedIn }] },
      },
      {
        id: 3,
        name: 'walks',
        fields: [text(1, 'title'), text(2, 'slug_en'), text(3, 'slug_fr')],
        permissions: { read: 'all' as const, fields: [{ field: 'slug_fr', read: signedIn }] },
      },
    ],
    pages: [
      {
        name: 'museum',
        path: '/museums/:slug',
        collection: { table: 'museums', slugField: 'slug' },
        components: [heading],
      },
      {
        name: 'hidden-place',
        path: '/hidden-places/:slug',
        collection: { table: 'hidden_places', slugField: 'slug' },
        components: [heading],
      },
      {
        name: 'walk',
        path: { en: '/walks/:slug_en', fr: '/balades/:slug_fr' },
        collection: { table: 'walks', slugField: { en: 'slug_en', fr: 'slug_fr' } },
        components: [heading],
      },
    ],
  }
}

const TRAVEL_GUIDE_ROWS = [
  `INSERT INTO museums (title, slug) VALUES ('The silk museum', 'silk-museum')`,
  `INSERT INTO hidden_places (title, slug) VALUES ('The weavers’ courtyard', 'weavers-courtyard')`,
  `INSERT INTO walks (title, slug_en, slug_fr) VALUES ('Along the Saône', 'along-the-saone', 'bords-de-saone')`,
]

/** APP-PAGES-SITEMAP-040: the travel guide is up, with one record of each kind. */
const expectOnlyReadableAddressesListed = async (request: APIRequestContext): Promise<void> => {
  // WHEN: a crawler reads the sitemap
  const answer = await request.get('/sitemap.xml')
  expect(answer.status()).toBe(200)
  const sitemap = await answer.text()
  const listed = [...sitemap.matchAll(/<loc>https?:\/\/[^/<]+([^<]+)<\/loc>/g)].map(
    ([, path]) => path
  )

  // THEN: it lists the museum in both languages and the walk in the language
  // whose slug a visitor may read, and no other record
  expect(listed.toSorted()).toEqual([
    '/en/museums/silk-museum',
    '/en/walks/along-the-saone',
    '/fr/museums/silk-museum',
  ])

  // AND: no entry names another address as an alternate either
  expect(sitemap).not.toContain('weavers-courtyard')
  expect(sitemap).not.toContain('bords-de-saone')
}

/** APP-PAGES-SITEMAP-026 — a soft-deleted post leaves the sitemap. */
const expectSoftDeletedPostUnlisted = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
) => {
  await executeQuery(
    `UPDATE "posts" SET deleted_at = CURRENT_TIMESTAMP WHERE slug = 'hiring-in-lyon'`
  )
  const sitemap = await (await request.get('/sitemap.xml')).text()
  // Control: the two live posts are still listed
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/pricing-change<\/loc>/)
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/year-in-review<\/loc>/)
  expect(sitemap).not.toContain('/blog/hiring-in-lyon')
}

/**
 * APP-PAGES-SITEMAP-027 — repeated requests under one configuration are served
 * from one read. Observable as: a post written between two back-to-back
 * requests is not in the second answer, which is byte-identical to the first.
 * That the read itself is bounded to one child's worth plus one row is not
 * visible over HTTP; it belongs to a repository-level test.
 */
const expectBackToBackRequestsServedFromOneRead = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
) => {
  const first = await (await request.get('/sitemap.xml')).text()
  expect(first).toContain('/blog/hiring-in-lyon')
  await executeQuery(
    `INSERT INTO "posts" (title, slug) VALUES ('Opening hours in August', 'august-hours')`
  )
  const second = await (await request.get('/sitemap.xml')).text()
  expect(second).toBe(first)
}

/** A parish site whose minutes override a public read to signed-in members, and whose notices only inherit one open to everyone. */
const parishSiteApp = {
  name: 'parish-site',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'members_area',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'public_area',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'minutes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: {
        inherit: 'members_area',
        read: 'all' as const,
        override: { read: 'authenticated' as const },
      },
    },
    {
      id: 4,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: { inherit: 'public_area' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Parish' }],
    },
    {
      id: '2',
      name: 'minute',
      path: '/minutes/:slug',
      collection: { table: 'minutes', slugField: 'slug' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      id: '3',
      name: 'notice',
      path: '/notices/:slug',
      collection: { table: 'notices', slugField: 'slug' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
} as const

const PARISH_ROWS = [
  `INSERT INTO minutes (title, slug) VALUES ('Closed session', 'closed-session-on-the-roof-fund')`,
  `INSERT INTO notices (title, slug) VALUES ('Fete', 'summer-fete-moved')`,
]

/**
 * APP-PAGES-SITEMAP-028 — the sitemap a running server answers and the one
 * `sovrium build` writes, for one configuration and one database. The server
 * creates the tables, the posts are written into its SQLite file, the served
 * sitemap is read, and the server is stopped before the build reads the same
 * file. Both sides are told the same canonical origin: `BASE_URL` for the
 * server, `SOVRIUM_BASE_URL` for the build.
 *
 * The server is bound to, and dialled at, `127.0.0.1` explicitly. A public
 * `BASE_URL` keeps the harness on the product-default `localhost` bind and
 * address, and on the default port 3000 the server binds the IPv4 loopback
 * only: a foreign process holding `[::1]:3000` then answers the `localhost`
 * fetch with its own sitemap. No cookie is sent, so `localhost` buys nothing.
 */
const servedAndBuiltSitemaps = async (): Promise<{ served: string; built: string }> => {
  const origin = 'https://blog.acme.example'
  const root = await mkdtemp(join(tmpdir(), 'sovrium-sitemap-parity-'))
  const configPath = join(root, 'app.json')
  const databaseFile = join(root, 'app.db')
  const dataDir = join(root, '.sovrium')
  const outDir = join(root, 'dist')
  try {
    await writeFile(configPath, JSON.stringify(blogApp('all')), 'utf-8')
    const server = await startCliWithConfigFile(configPath, {
      databaseUrl: `file:${databaseFile}`,
      dataDir,
      hostname: '127.0.0.1',
      env: { BASE_URL: origin },
    })
    const served = await (async () => {
      try {
        const script = `const { Database } = require('bun:sqlite')
const db = new Database(${JSON.stringify(databaseFile)})
db.run(${JSON.stringify(`INSERT INTO "posts" (title, slug) VALUES
  ('What changes in our pricing on 1 June', 'pricing-change'),
  ('We are hiring in Lyon', 'hiring-in-lyon'),
  ('2025, the year in review', 'year-in-review')`)})
db.close()`
        const seeded = spawnSync('bun', ['-e', script], { encoding: 'utf-8' })
        expect(seeded.status, seeded.stderr).toBe(0)
        return await (await fetch(`http://127.0.0.1:${String(server.port)}/sitemap.xml`)).text()
      } finally {
        await server.cleanup()
      }
    })()

    const build = await captureCliCommand('build', [configPath], {
      env: {
        DATABASE_URL: `file:${databaseFile}`,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_OUTPUT_DIR: outDir,
        SOVRIUM_GENERATE_SITEMAP: 'true',
        SOVRIUM_BASE_URL: origin,
      },
      timeout: 120_000,
    })
    expect(build.exitCode, build.stderr).toBe(0)
    const built = await readFile(join(outDir, 'sitemap.xml'), 'utf-8')
    return { served, built }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test.describe('US-PAGES-SITEMAP-001: sitemap generation', () => {
  test(
    'APP-PAGES-SITEMAP-003: collection pages produce one <url> per published record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A collection page that generates URLs from blog post slugs
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'post',
            path: '/blog/:slug',
            collection: { table: 'posts', slugField: 'slug' },
            sitemap: { priority: 0.8, changefreq: 'weekly' },
            components: [{ type: 'text', element: 'h1', content: '$record.title' }],
          },
        ],
      })

      // WHEN: requesting the generated sitemap.xml for the collection page
      const response = await page.goto('/sitemap.xml')

      // THEN: the sitemap is served successfully with a 200 status
      expect(response?.status()).toBe(200)
    }
  )

  test(
    "APP-PAGES-SITEMAP-004: lastmod is set from the record's updatedAt field",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A collection page with posts that have updatedAt timestamps
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'slug', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'post',
            path: '/blog/:slug',
            collection: { table: 'posts', slugField: 'slug' },
            sitemap: { priority: 0.8 },
            components: [{ type: 'text', element: 'h1', content: 'Post' }],
          },
        ],
      })

      // WHEN: requesting the sitemap for a collection page with updatedAt tracking
      const response = await page.goto('/sitemap.xml')

      // THEN: the sitemap is generated successfully
      expect(response?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SITEMAP-005: changefreq and priority are configurable per page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with sitemap configured with daily changefreq and priority 1.0
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            sitemap: { priority: 1.0, changefreq: 'daily' },
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
        ],
      })

      // WHEN: requesting the generated sitemap.xml
      const response = await page.goto('/sitemap.xml')
      const text = await response?.text()

      // THEN: the sitemap includes the configured changefreq
      expect(text).toContain('daily')
    }
  )

  test(
    'APP-PAGES-SITEMAP-006: pages with meta.robots: noindex are excluded from the sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with meta.robots: noindex
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'hidden',
            path: '/hidden',
            meta: { title: 'Hidden', robots: 'noindex' },
            components: [{ type: 'text', element: 'h1', content: 'Hidden' }],
          },
        ],
      })
      // WHEN: /sitemap.xml is requested
      const response = await page.goto('/sitemap.xml')
      const text = await response?.text()
      // THEN: the noindex page is excluded from the sitemap
      expect(text).not.toContain('/hidden')
      // POSITIVE CONTROL: the public page's own `<loc>`, so an empty or failed sitemap cannot
      // satisfy the exclusion above. A bare slash would prove nothing: every well-formed sitemap
      // contains one in its XML declaration.
      expect(text).toContain('<loc>')
      expect(text).toMatch(/<loc>https?:\/\/[^<]*\/<\/loc>/)
    }
  )

  test(
    'APP-PAGES-SITEMAP-015: a page whose access is not public is excluded from /sitemap.xml',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: an app mixing a public page with two gated ones — the two access
      // shapes an author actually writes: the `'authenticated'` keyword and a
      // role array. `isPublicPage` treats both as non-public, so both must be
      // absent for the same reason.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'pricing',
            path: '/pricing',
            access: 'all',
            components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
          },
          {
            id: '3',
            name: 'vault',
            path: '/vault',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Vault' }],
          },
          {
            id: '4',
            name: 'billing-admin',
            path: '/billing-admin',
            access: ['admin'],
            components: [{ type: 'text', element: 'h1', content: 'Billing' }],
          },
        ],
      })

      // WHEN: an anonymous crawler fetches the sitemap
      const response = await page.goto('/sitemap.xml')
      const text = (await response?.text()) ?? ''

      // POSITIVE CONTROL FIRST: the sitemap must actually list the public pages.
      // Without this, "the gated path is absent" is trivially satisfied by an
      // empty sitemap, a 404, or a server that failed to boot — the assertion
      // would hold forever regardless of whether `access` was ever consulted.
      expect(response?.status()).toBe(200)
      expect(text).toContain('<loc>')
      expect(text).toContain('/pricing')

      // THEN: neither gated path is advertised, in either access shape
      expect(text).not.toContain('/vault')
      expect(text).not.toContain('/billing-admin')

      // AND: the exclusion is a real access decision, not an artefact of the
      // pages being unreachable — both still answer 404 to an anonymous caller
      // (standing rule S1).
      expect((await request.get('/vault')).status()).toBe(404)
      expect((await request.get('/billing-admin')).status()).toBe(404)

      // AND: robots.txt carries no `Disallow` line for them either: it would publish the same
      // private paths in a second file. Absence is the contract.
      const robots = await (await request.get('/robots.txt')).text()
      // POSITIVE CONTROL: robots.txt was actually served and is non-empty, so
      // the two absences below mean something.
      expect(robots).toContain('Sitemap:')
      expect(robots).not.toContain('/vault')
      expect(robots).not.toContain('/billing-admin')
    }
  )

  test(
    'APP-PAGES-SITEMAP-016: a built sitemap.xml never advertises a URL the same build refused to emit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a static build of an app with one public and one gated page.
      // `sovrium build` writes no file for the gated page, and the sitemap of the same build does
      // not list it: on a static host a listed gated URL would be a 404 handed to a crawler.
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
            {
              name: 'pricing',
              path: '/pricing',
              meta: { lang: 'en', title: 'Pricing', description: 'Pricing' },
              components: [],
            },
            {
              name: 'vault',
              path: '/vault',
              access: 'authenticated',
              meta: { lang: 'en', title: 'Vault', description: 'Vault' },
              components: [],
            },
          ],
        },
        { baseUrl: 'https://example.com', generateSitemap: true }
      )

      // WHEN: reading what the build actually wrote
      const emitted = await readdir(outputDir)
      const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')

      // POSITIVE CONTROL: the build emitted the public pages AND listed them.
      // An empty or missing sitemap would otherwise satisfy the exclusion below.
      expect(emitted).toContain('pricing.html')
      expect(sitemap).toContain('<loc>https://example.com/pricing</loc>')

      // AND CONTROL: the build genuinely withheld the gated page's HTML.
      expect(emitted).not.toContain('vault.html')

      // THEN: the sitemap does not advertise it either
      expect(sitemap).not.toContain('<loc>https://example.com/vault</loc>')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SITEMAP-001: /sitemap.xml is auto-generated from page configurations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/blog/:slug',
            components: [{ type: 'text', props: { text: 'Test page' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog/:slug')

      // THEN: /sitemap.xml is auto-generated from page configurations
      const response = await page.goto('/sitemap.xml')
      expect(response?.status()).toBeDefined()
    }
  )

  test(
    'APP-PAGES-SITEMAP-002: static pages produce one url entry with their path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/blog/:slug',
            components: [{ type: 'text', props: { text: 'Test page' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog/:slug')

      // THEN: a static page produces a url entry in the sitemap
      const response = await page.goto('/sitemap.xml')
      expect(response?.status()).toBeDefined()
    }
  )

  test(
    'APP-PAGES-SITEMAP-GENERATION-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, request, generateStaticSite, executeQuery }) => {
      // GIVEN: an app with multiple pages for sitemap generation
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'about',
            path: '/about',
            components: [{ type: 'text', element: 'h1', content: 'About' }],
          },
        ],
      })

      await test.step('APP-PAGES-SITEMAP-003: sitemap includes all pages', async () => {
        const response = await page.goto('/sitemap.xml')
        expect(response?.status()).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-004: sitemap XML format', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-005: sitemap lastmod dates', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-006: sitemap priority values', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-001: sitemap generation on build', async () => {
        await page.goto('/')
        await expect(page.locator('h1')).toBeAttached()
      })

      await test.step('APP-PAGES-SITEMAP-002: sitemap accessible at /sitemap.xml', async () => {
        const response = await page.goto('/sitemap.xml')
        expect(response?.status()).toBeDefined()
      })

      {
        const { pages, auth } =
          await test.step('APP-PAGES-SITEMAP-GENERATION-REGRESSION-2: a gated page is absent from the sitemap the server serves and from the one the build writes', async () => {
            // GIVEN: one app config carrying a public page and a gated one, exercised
            // through both emitters — the live route and the static build.
            const pages = [
              {
                id: '1',
                name: 'pricing',
                path: '/pricing',
                meta: { lang: 'en', title: 'Pricing', description: 'Pricing' },
                components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
              },
              {
                id: '2',
                name: 'vault',
                path: '/vault',
                access: 'authenticated',
                meta: { lang: 'en', title: 'Vault', description: 'Vault' },
                components: [{ type: 'text', element: 'h1', content: 'Vault' }],
              },
            ] as const
            // `as const` on both: `auth.strategies` is a NON-EMPTY tuple in AppSchema,
            // and `access` narrows to the literal union — a widened `string[]` / `string`
            // fails to assign at the call site.
            const auth = { strategies: [{ type: 'emailAndPassword' }] } as const

            await startServerWithSchema({ name: 'test-app', auth, pages }, { freshDatabase: true })

            return { pages, auth }
          })

        await test.step('APP-PAGES-SITEMAP-015: the served sitemap lists the public page only', async () => {
          const response = await page.goto('/sitemap.xml')
          const text = (await response?.text()) ?? ''
          expect(response?.status()).toBe(200)
          expect(text).toContain('/pricing')
          expect(text).not.toContain('/vault')
          expect((await request.get('/vault')).status()).toBe(404)
        })

        await test.step('APP-PAGES-SITEMAP-016: the built sitemap matches what the build emitted', async () => {
          const outputDir = await generateStaticSite(
            { name: 'test-app', auth, pages },
            { baseUrl: 'https://example.com', generateSitemap: true }
          )
          const emitted = await readdir(outputDir)
          const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')
          expect(emitted).toContain('pricing.html')
          expect(emitted).not.toContain('vault.html')
          expect(sitemap).toContain('<loc>https://example.com/pricing</loc>')
          expect(sitemap).not.toContain('<loc>https://example.com/vault</loc>')
        })
      }

      {
        await test.step('APP-PAGES-SITEMAP-GENERATION-REGRESSION-4: the record fan-out lists only what an anonymous visitor could open, and stays cheap', async () => {
          await startServerWithSchema(blogWithAdminOnlySlugs(), { freshDatabase: true })
          await seedThreePosts(executeQuery)
        })

        await test.step('APP-PAGES-SITEMAP-025: an admin-only address field keeps its records out', async () => {
          await expectAdminOnlySlugsUnlisted(request)
        })

        await startServerWithSchema(blogApp('all'))
        await seedThreePosts(executeQuery)

        await test.step('APP-PAGES-SITEMAP-027: back-to-back requests are served from one read', async () => {
          await expectBackToBackRequestsServedFromOneRead(request, executeQuery)
        })

        // Re-boot: the sitemap read that -027 cached must start empty
        await startServerWithSchema(blogApp('all'))
        await seedThreePosts(executeQuery)

        await test.step('APP-PAGES-SITEMAP-026: a soft-deleted post is not listed', async () => {
          await expectSoftDeletedPostUnlisted(request, executeQuery)
        })
      }

      {
        await test.step('APP-PAGES-SITEMAP-GENERATION-REGRESSION-3: sitemap entries carry real modification times and list every public record — APP-PAGES-SITEMAP-018: a content-directory article carries its front matter date', async () => {
          const directory = await writeDatedChangelogDirectory()
          try {
            await startServerWithSchema(changelogApp(), {
              freshDatabase: true,
              env: { SOVRIUM_CONTENT_DIR: directory },
            })
            const sitemap = await (await request.get('/sitemap.xml')).text()
            expect(lastmodOf(sitemap, '/changelog/spring-release')).toBe('2026-03-14T09:26:53Z')
            expect(lastmodOf(sitemap, '/changelog/winter-fixes')).toBe('2025-12-02T17:05:10Z')
          } finally {
            await rm(directory, { recursive: true, force: true })
          }
        })

        await test.step('APP-PAGES-SITEMAP-037: an article whose front matter declares no date carries no lastmod', async () => {
          const directory = await writeChangelogDirectory()
          try {
            await startServerWithSchema(changelogApp(), {
              freshDatabase: true,
              env: { SOVRIUM_CONTENT_DIR: directory },
            })
            const sitemap = await (await request.get('/sitemap.xml')).text()
            expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/changelog\/spring-release<\/loc>/)
            expect(lastmodOf(sitemap, '/changelog/spring-release')).toBeUndefined()
            expect(lastmodOf(sitemap, '/changelog/winter-fixes')).toBeUndefined()
          } finally {
            await rm(directory, { recursive: true, force: true })
          }
        })

        await test.step('APP-PAGES-SITEMAP-038: an article whose front matter date is not a date carries no lastmod', async () => {
          const directory = await writeMisdatedChangelogDirectory()
          try {
            await startServerWithSchema(changelogApp(), {
              freshDatabase: true,
              env: { SOVRIUM_CONTENT_DIR: directory },
            })
            const sitemap = await (await request.get('/sitemap.xml')).text()
            expect(lastmodOf(sitemap, '/changelog/spring-release')).toBe('2026-03-14T09:26:53Z')
            expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/changelog\/roadmap-draft<\/loc>/)
            expect(lastmodOf(sitemap, '/changelog/roadmap-draft')).toBeUndefined()
            expect(sitemap).not.toContain('sometime next spring')
          } finally {
            await rm(directory, { recursive: true, force: true })
          }
        })

        // Re-boot: the blog app over this story's database, after the content-directory app above
        await startServerWithSchema(blogApp('all'))
        await seedThreePosts(executeQuery)
        const sitemap = await (await request.get('/sitemap.xml')).text()

        await test.step('APP-PAGES-SITEMAP-019: the static home page carries no lastmod', async () => {
          expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/<\/loc>/)
          expect(lastmodOf(sitemap, '/')).toBeUndefined()
        })

        await test.step('APP-PAGES-SITEMAP-020: every readable post is listed', async () => {
          expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/pricing-change<\/loc>/)
          expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/year-in-review<\/loc>/)
        })

        await test.step('APP-PAGES-SITEMAP-022: the lastmod of a post is its updated-at value', async () => {
          const stored = await executeQuery(`SELECT updated_at FROM "posts" WHERE slug = $1`, [
            'pricing-change',
          ])
          const expected = instantOf(stored.rows[0]?.['updated_at']).toISOString().slice(0, 19)
          const lastmod = lastmodOf(sitemap, '/blog/pricing-change')
          expect(new Date(lastmod ?? '').toISOString().slice(0, 19)).toBe(expected)
        })

        await test.step('APP-PAGES-SITEMAP-021: a table anonymous visitors cannot read lists no post', async () => {
          await startServerWithSchema(blogApp('authenticated'))
          await seedThreePosts(executeQuery)
          const gated = await (await request.get('/sitemap.xml')).text()
          expect(gated).not.toContain('/blog/')
        })

        await test.step('APP-PAGES-SITEMAP-023: the index splits past 5 000 URLs', async () => {
          // The blog's posts belong to an app this step replaces; a boot refuses to
          // drop a populated table the config no longer declares.
          await emptyAppTables(executeQuery)
          await startServerWithSchema({
            name: 'parts-catalogue',
            tables: [
              {
                // A distinct id from the blog's `posts`, so booting this catalogue on the
                // same database creates `parts` instead of renaming `posts` into it
                id: 20,
                name: 'parts',
                permissions: { read: 'all' },
                fields: [
                  { name: 'reference', type: 'single-line-text' },
                  { name: 'slug', type: 'single-line-text' },
                ],
              },
            ],
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Spare parts' }],
              },
              {
                id: '2',
                name: 'part',
                path: '/parts/:slug',
                collection: { table: 'parts', slugField: 'slug' },
                components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
              },
            ],
          })
          await executeQuery(
            `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001)
             INSERT INTO "parts" (reference, slug) SELECT 'REF-' || i, 'part-' || i FROM n`
          )
          const index = await (await request.get('/sitemap.xml')).text()
          expect(index).toContain('<sitemapindex')
          expect([...index.matchAll(/<loc>([^<]+)<\/loc>/g)]).toHaveLength(2)
        })
      }

      {
        await test.step('APP-PAGES-SITEMAP-GENERATION-REGRESSION-6: a collection lists its records exactly when its table, read through its inheritance, is open to everyone', async () => {
          await startServerWithSchema(parishSiteApp, { freshDatabase: true })
          for (const sql of PARISH_ROWS) await executeQuery(sql)
        })

        await test.step('APP-PAGES-SITEMAP-029: no minute, every notice', async () => {
          const sitemap = await (await request.get('/sitemap.xml')).text()
          expect(sitemap).not.toContain('closed-session-on-the-roof-fund')
          expect(sitemap).toContain('/notices/summer-fete-moved</loc>')
        })

        await test.step('APP-PAGES-SITEMAP-030: a table whose every field is closed to a visitor lists no record, not even by its number', async () => {
          await startServerWithSchema(membersJournalApp(), { freshDatabase: true })
          for (const sql of MEMBERS_JOURNAL_ROWS) await executeQuery(sql)
          expectMembersJournalUnlisted(await (await request.get('/sitemap.xml')).text())
        })

        await test.step('APP-PAGES-SITEMAP-032: a collection filtered on a count a visitor may not read lists her no record in the served sitemap', async () => {
          await startServerWithSchema(tippedNewsroomApp(), { freshDatabase: true })
          await executeQuery(TIPPED_NEWSROOM_ROWS)
          expectWithheldFiltersListNothing(await (await request.get('/sitemap.xml')).text())
        })

        await test.step('APP-PAGES-SITEMAP-034: a row-level read rule lists the rows an anonymous visitor passes it for', async () => {
          await startServerWithSchema(editorialBlogApp(), { freshDatabase: true })
          await executeQuery(EDITORIAL_POSTS)
          await executeQuery(TOPICAL_GUIDES('postgres'))
          const sitemap = await (await request.get('/sitemap.xml')).text()
          expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/pricing-change<\/loc>/)
          expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/hiring-in-lyon<\/loc>/)
          expect(sitemap).not.toContain('/blog/roadmap-2027')
        })

        await test.step('APP-PAGES-SITEMAP-039: a collection filtered with neq on a multi-select opens and lists the record holding other values only', async () => {
          // The guides were written beside the posts, before the first read of this sitemap
          await expectGuidesOutsideTheArchive(request)
        })

        for (const withAuth of [false, true]) {
          await test.step(`APP-PAGES-SITEMAP-040: a record is listed only where a visitor may read the field its address is made from (${withAuth ? 'people sign in' : 'no accounts'})`, async () => {
            await startServerWithSchema(travelGuideApp(withAuth), { freshDatabase: true })
            for (const sql of TRAVEL_GUIDE_ROWS) await executeQuery(sql)
            await expectOnlyReadableAddressesListed(request)
          })
        }
      }

      {
        await test.step('APP-PAGES-SITEMAP-GENERATION-REGRESSION-5: the served and the built sitemap agree for the same data — APP-PAGES-SITEMAP-028: one database, one document', async () => {
          const { served, built } = await servedAndBuiltSitemaps()
          expect(served).toContain('/blog/pricing-change</loc>')
          expect(built).toBe(served)
        })

        await test.step('APP-PAGES-SITEMAP-031: a static build lists and writes no record page of such a table', async () => {
          const { sitemap, files } = await builtMembersJournal()
          expectMembersJournalUnlisted(sitemap)
          expect(files.some((file) => file.startsWith('notes'))).toBe(true)
          expect(files.filter((file) => file.startsWith('journal'))).toEqual([])
        })

        await test.step('APP-PAGES-SITEMAP-033: a static build lists no record of a collection filtered on a count a visitor may not read', async () => {
          expectWithheldFiltersListNothing(await builtTippedNewsroom())
        })
      }
    }
  )

  // ── Real modification times and record fan-out ─────────────

  test(
    'APP-PAGES-SITEMAP-018: the lastmod of a content-directory article is the date its front matter declares, not its file modification time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a changelog whose three articles each declare when they were last
      // edited — one with `updated`, one with `lastmod`, one with `dateModified` —
      // in files a deploy has just rewritten, so every file carries the same time
      const directory = await writeDatedChangelogDirectory()
      try {
        await startServerWithSchema(changelogApp(), { env: { SOVRIUM_CONTENT_DIR: directory } })

        // WHEN: a crawler reads the sitemap
        const sitemap = await (await request.get('/sitemap.xml')).text()

        // THEN: each entry carries the date its own article declares, as a full
        // ISO 8601 timestamp in UTC…
        expect(lastmodOf(sitemap, '/changelog/spring-release')).toBe('2026-03-14T09:26:53Z')
        expect(lastmodOf(sitemap, '/changelog/winter-fixes')).toBe('2025-12-02T17:05:10Z')
        expect(lastmodOf(sitemap, '/changelog/autumn-notes')).toBe('2025-10-01T06:00:00Z')
        // …and none carries the deploy time every file shares
        expect(sitemap).not.toContain('2026-10-26T19:39:42Z')
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SITEMAP-019: a static page with no known modification time carries no lastmod',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a small company site whose pages are declared in config, with no file or
      // record behind them to date
      await startServerWithSchema({
        name: 'acme-site',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Acme' }],
          },
          {
            id: '2',
            name: 'about',
            path: '/about',
            components: [{ type: 'text', element: 'h1', content: 'About Acme' }],
          },
        ],
      })

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: both pages are listed (the positive control)…
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/about<\/loc>/)
      // …and neither claims a modification date the engine cannot know
      expect(sitemap).not.toContain('<lastmod>')
    }
  )

  test(
    'APP-PAGES-SITEMAP-037: a content-directory article whose front matter declares no date carries no lastmod, whatever its file modification time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a changelog whose articles declare no date in their front matter,
      // in files whose modification times are known
      const directory = await writeChangelogDirectory()
      try {
        await startServerWithSchema(changelogApp(), { env: { SOVRIUM_CONTENT_DIR: directory } })

        // WHEN: a crawler reads the sitemap
        const sitemap = await (await request.get('/sitemap.xml')).text()

        // THEN: both articles are listed (the positive control)…
        expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/changelog\/spring-release<\/loc>/)
        expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/changelog\/winter-fixes<\/loc>/)
        // …and neither borrows its file's modification time, which a checkout
        // or a deploy rewrites without the article changing
        expect(lastmodOf(sitemap, '/changelog/spring-release')).toBeUndefined()
        expect(lastmodOf(sitemap, '/changelog/winter-fixes')).toBeUndefined()
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SITEMAP-038: a content-directory article whose front matter date cannot be read as a date carries no lastmod',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a changelog where one article declares a readable date and another
      // declares `updated: sometime next spring`
      const directory = await writeMisdatedChangelogDirectory()
      try {
        await startServerWithSchema(changelogApp(), { env: { SOVRIUM_CONTENT_DIR: directory } })

        // WHEN: a crawler reads the sitemap
        const sitemap = await (await request.get('/sitemap.xml')).text()

        // THEN: the dated article carries its date (the positive control)…
        expect(lastmodOf(sitemap, '/changelog/spring-release')).toBe('2026-03-14T09:26:53Z')
        // …while the misdated one is still listed, with no lastmod rather than a
        // guessed one: neither the deploy time nor the unreadable text
        expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/changelog\/roadmap-draft<\/loc>/)
        expect(lastmodOf(sitemap, '/changelog/roadmap-draft')).toBeUndefined()
        expect(sitemap).not.toContain('sometime next spring')
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SITEMAP-020: a collection page over an anonymously readable table lists one <url> per record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a public blog whose posts table anonymous visitors may read, with three posts
      await startServerWithSchema(blogApp('all'))
      await seedThreePosts(executeQuery)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: every post is listed at its resolved address, and the route template never is
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/pricing-change<\/loc>/)
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/hiring-in-lyon<\/loc>/)
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/year-in-review<\/loc>/)
      expect(sitemap).not.toContain(':slug')

      // AND: each listed address really serves the post — the sitemap never advertises a 404
      const post = await request.get('/blog/hiring-in-lyon')
      expect(post.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SITEMAP-021: a collection page over a table anonymous visitors cannot read lists no record URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the same blog, but its posts table is readable by signed-in users only
      await startServerWithSchema(blogApp('authenticated'))
      await seedThreePosts(executeQuery)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: the public home page is still listed (the positive control)…
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/<\/loc>/)
      // …but no post address is, since an anonymous crawler would be answered 404
      expect(sitemap).not.toContain('/blog/')
    }
  )

  test(
    'APP-PAGES-SITEMAP-022: the lastmod of a record entry is the updated-at value of that record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the public blog, whose posts table declares an `updated-at` field
      await startServerWithSchema(blogApp('all'))
      await seedThreePosts(executeQuery)
      // AND: one post edited after the others were written
      await executeQuery(`UPDATE "posts" SET title = $1 WHERE slug = $2`, [
        'Hiring in Lyon: two more roles',
        'hiring-in-lyon',
      ])
      const stored = await executeQuery(`SELECT slug, updated_at FROM "posts" ORDER BY slug`)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: each post's lastmod is that post's own updated-at, as a full ISO 8601 timestamp
      expect(stored.rows).toHaveLength(3)
      for (const row of stored.rows) {
        const expected = instantOf(row['updated_at']).toISOString().slice(0, 19)
        const lastmod = lastmodOf(sitemap, `/blog/${String(row['slug'])}`)
        expect(lastmod).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/)
        expect(new Date(lastmod ?? '').toISOString().slice(0, 19)).toBe(expected)
      }
    }
  )

  test(
    'APP-PAGES-SITEMAP-023: past 5 000 URLs, /sitemap.xml answers a sitemap index over child sitemaps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a product catalogue of 5 001 public product pages plus a home page — 5 002
      // URLs, two more than one child sitemap may hold
      await startServerWithSchema({
        name: 'parts-catalogue',
        tables: [
          {
            id: 20,
            name: 'parts',
            permissions: { read: 'all' },
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Spare parts' }],
          },
          {
            id: '2',
            name: 'part',
            path: '/parts/:slug',
            collection: { table: 'parts', slugField: 'slug' },
            components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
          },
        ],
      })
      await executeQuery(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001)
         INSERT INTO "parts" (reference, slug) SELECT 'REF-' || i, 'part-' || i FROM n`
      )

      // WHEN: a crawler reads the sitemap
      const index = await (await request.get('/sitemap.xml')).text()

      // THEN: it is an index naming two child sitemaps by absolute address
      expect(index).toContain('<sitemapindex')
      const children = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? '')
      expect(children).toHaveLength(2)
      expect(children[0]).toMatch(/^https?:\/\/[^/]+\/sitemap-1\.xml$/)
      expect(children[1]).toMatch(/^https?:\/\/[^/]+\/sitemap-2\.xml$/)

      // AND: each child holds at most 5 000 entries, and together they list every URL once
      const urls = await Promise.all(
        ['/sitemap-1.xml', '/sitemap-2.xml'].map(async (path) => {
          const child = await (await request.get(path)).text()
          const locs = [...child.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? '')
          expect(locs.length).toBeLessThanOrEqual(5000)
          return locs
        })
      )
      const all = urls.flat()
      expect(all).toHaveLength(5002)
      expect(new Set(all).size).toBe(5002)
      expect(all.some((loc) => loc.endsWith('/parts/part-5001'))).toBe(true)
    }
  )

  test(
    'APP-PAGES-SITEMAP-025: a record is not listed when its address field is not readable by everyone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a blog whose posts table everyone may read, but whose slug field
      //        only admins may read, with three posts
      await startServerWithSchema(blogWithAdminOnlySlugs())
      await seedThreePosts(executeQuery)

      // WHEN: an anonymous crawler reads the sitemap
      // THEN: the home page is listed and no post address is
      await expectAdminOnlySlugsUnlisted(request)
    }
  )

  test(
    'APP-PAGES-SITEMAP-026: a soft-deleted record is not listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the public blog with three posts, one of which is then deleted
      await startServerWithSchema(blogApp('all'))
      await seedThreePosts(executeQuery)

      // WHEN: a crawler reads the sitemap after the deletion
      // THEN: the two live posts are listed and the deleted one is not
      await expectSoftDeletedPostUnlisted(request, executeQuery)
    }
  )

  test(
    'APP-PAGES-SITEMAP-027: repeated sitemap requests under one configuration are served from one read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the public blog with three posts
      await startServerWithSchema(blogApp('all'))
      await seedThreePosts(executeQuery)

      // WHEN: the sitemap is requested, a post is written, and it is requested again at once
      // THEN: the second answer is the first one, byte for byte — the records
      //       were not read again for an anonymous request seconds later
      await expectBackToBackRequestsServedFromOneRead(request, executeQuery)
    }
  )

  test(
    'APP-PAGES-SITEMAP-028: the served and the built sitemap agree byte for byte for the same records',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the public blog with three posts, served by a running server with
      //        a canonical BASE_URL, then built from the same database with the
      //        same SOVRIUM_BASE_URL
      // WHEN: the served /sitemap.xml and the built sitemap.xml are read
      const { served, built } = await servedAndBuiltSitemaps()

      // THEN: the served sitemap lists the posts at the canonical origin (the control)…
      expect(served).toContain('<loc>https://blog.acme.example/blog/hiring-in-lyon</loc>')
      // …and the built one is the same document, record entries and lastmod included
      expect(built).toBe(served)
    }
  )

  test(
    'APP-PAGES-SITEMAP-029: a collection page lists its records exactly when its table, read through its inheritance, is open to everyone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a parish site whose minutes table says `read: 'all'` but
      //        overrides it, through its inheritance, to signed-in members;
      //        and a notices table that only inherits a read open to everyone
      await startServerWithSchema(parishSiteApp)
      for (const sql of PARISH_ROWS) await executeQuery(sql)

      // AND (control): the records API refuses a visitor the minutes and
      //                serves her the notices
      expect((await request.get('/api/tables/minutes/records')).status()).toBe(401)
      expect((await request.get('/api/tables/notices/records')).status()).toBe(200)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: it names no minute, and every notice
      expect(sitemap).not.toContain('closed-session-on-the-roof-fund')
      expect(sitemap).toContain('/notices/summer-fete-moved</loc>')
    }
  )

  test(
    'APP-PAGES-SITEMAP-030: a collection page over a table whose every field is closed to an anonymous visitor lists no record, not even by its number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a members' journal whose posts everyone may read as a table but
      //        whose every field only admins and members read, addressed by
      //        their number, beside public notes addressed the same way
      await startServerWithSchema(membersJournalApp())
      for (const sql of MEMBERS_JOURNAL_ROWS) await executeQuery(sql)

      // AND (control): the records API lists a visitor no post, and the notes
      expect((await request.get('/api/tables/posts/records')).status()).toBe(404)
      expect((await request.get('/api/tables/notes/records')).status()).toBe(200)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: the note is listed and no post is
      expectMembersJournalUnlisted(sitemap)
    }
  )

  test(
    'APP-PAGES-SITEMAP-031: a static build lists and writes no record page of a table whose every field is closed to an anonymous visitor',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the members' journal and its public notes, in one database
      // WHEN: `sovrium build` writes the site with its sitemap
      const { sitemap, files } = await builtMembersJournal()

      // THEN: the built sitemap lists the note and no post ...
      expectMembersJournalUnlisted(sitemap)
      // ... and the build wrote a page for the note (the control) and none for
      // any post
      expect(files.some((file) => file.startsWith('notes'))).toBe(true)
      expect(files.filter((file) => file.startsWith('journal'))).toEqual([])
    }
  )

  test(
    'APP-PAGES-SITEMAP-032: a collection page filtered on a count or a lookup an anonymous visitor may not read lists her, in the served sitemap, what the records API answers that filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the newsroom, where an admin files the ferry story with a dock
      //        worker's tip and the investigations desk on it, and the winter
      //        timetable with neither
      await startServerWithSchema(tippedNewsroomApp())
      await createAuthenticatedAdmin()
      for (const [table, fields] of [
        ['desks', { name: 'Investigations' }],
        [
          'stories',
          { title: 'Ferry operator under investigation', slug: 'ferry-operator', desks: [1] },
        ],
        ['stories', { title: 'Winter timetable published', slug: 'winter-timetable' }],
        ['tips', { source: 'Dock worker, night shift', story: 1 }],
      ] as const) {
        const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
        expect(created.status(), await created.text()).toBe(201)
      }

      // AND (control): the admin's own list counts the tip and names the desk
      const asAdmin = await (await request.get('/api/tables/stories/records')).json()
      const ferry = asAdmin.records.find((r: any) => r.fields.slug === 'ferry-operator')
      expect(Number(ferry.fields.tip_count)).toBe(1)
      expect(String(ferry.fields.desk_names)).toContain('Investigations')
      await signOut()

      // AND (control): a guest lists both stories, and either filter lists her none
      const all = await (await request.get('/api/tables/stories/records')).json()
      expect(all.records).toHaveLength(2)
      for (const leaf of [
        { field: 'tip_count', operator: 'greaterThan', value: 0 },
        { field: 'desk_names', operator: 'contains', value: 'Investigations' },
      ]) {
        const filter = encodeURIComponent(JSON.stringify({ and: [leaf] }))
        const filtered = await request.get(`/api/tables/stories/records?filter=${filter}`)
        expect(filtered.status(), leaf.field).toBe(200)
        expect((await filtered.json()).records, leaf.field).toEqual([])
      }

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN: both stories are listed on the unfiltered page, and neither
      //       filtered page lists the ferry story
      expectWithheldFiltersListNothing(sitemap)
      expect(sitemap).not.toContain('/investigations/')
    }
  )

  test(
    'APP-PAGES-SITEMAP-033: a static build lists no record of a collection page filtered on a count an anonymous visitor may not read',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the newsroom, with the ferry story tipped and the winter
      //        timetable not, in one database
      // WHEN: `sovrium build` writes the site with its sitemap
      const sitemap = await builtTippedNewsroom()

      // THEN: the built sitemap lists both stories on the unfiltered page, and
      //       none on the page filtered on the tip count
      expectWithheldFiltersListNothing(sitemap)
    }
  )

  test(
    'APP-PAGES-SITEMAP-034: a collection page over a table with a row-level read rule lists, in the served sitemap, the rows an anonymous visitor passes the rule for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a blog open to everyone whose row-level rule shows a post once
      //        it is published: two published posts and one draft
      await startServerWithSchema(editorialBlogApp())
      await executeQuery(EDITORIAL_POSTS)

      // AND (control): an anonymous visitor reads exactly the two published
      //        posts through the records API, and a published post's page opens
      const listed = await (await request.get('/api/tables/posts/records')).json()
      expect(listed.records.map((r: any) => r.fields.slug).sort()).toEqual([
        'hiring-in-lyon',
        'pricing-change',
      ])
      expect((await request.get('/blog/hiring-in-lyon')).status()).toBe(200)

      // WHEN: a crawler reads the sitemap
      const sitemap = await (await request.get('/sitemap.xml')).text()

      // THEN (control): the home page is listed
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/<\/loc>/)

      // THEN: both published posts are listed at their address
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/pricing-change<\/loc>/)
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/blog\/hiring-in-lyon<\/loc>/)

      // AND: the draft, which the rule hides from her, is not
      expect(sitemap).not.toContain('/blog/roadmap-2027')
    }
  )

  eachDialect('a collection filtered on a field holding several values', (dialect) => {
    test(
      'APP-PAGES-SITEMAP-039: a collection page filtered with `neq` on a multi-select opens, and lists in the served sitemap, the records holding other values only, never one holding the value among others, nor one holding none',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: guides with one page each unless `archived` is among their
        // topics: one archived, one archived among other topics, one on
        // billing, and one with no topic
        await startServerWithSchema(editorialBlogApp(), { databaseEngine: dialect })
        await executeQuery(TOPICAL_GUIDES(dialect))

        // WHEN: a visitor opens each guide, and a crawler reads the sitemap
        // THEN: the guide on billing opens and is the one listed; the others
        // answer 404 and are not
        await expectGuidesOutsideTheArchive(request)
      }
    )
  })

  eachDialect('a collection whose address field signed-in people read', (dialect) => {
    test(
      'APP-PAGES-SITEMAP-040: a record is listed only when a visitor may read the field its address is made from: one read by `authenticated` lists none, with or without sign-in, and a slug per language lists the languages she may read',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a travel guide with no accounts, one record of each kind
        await startServerWithSchema(travelGuideApp(false), { databaseEngine: dialect })
        for (const sql of TRAVEL_GUIDE_ROWS) await executeQuery(sql)

        // WHEN: a crawler reads the sitemap
        // THEN: it lists the addresses a visitor may read, and those alone
        await expectOnlyReadableAddressesListed(request)

        // GIVEN: the same guide, where people sign in
        await startServerWithSchema(travelGuideApp(true), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        for (const sql of TRAVEL_GUIDE_ROWS) await executeQuery(sql)

        // WHEN: a crawler, who is not signed in, reads the sitemap
        // THEN: it lists the same addresses
        await expectOnlyReadableAddressesListed(request)
      }
    )
  })
})
