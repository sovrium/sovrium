/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for content-directory unknown-slug handling
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-008
 * Source: src/presentation/render/markdown/markdown-page-resolver.ts
 *
 * An unknown content-directory slug produces a real HTTP 404 not-found page that carries a
 * `noindex` robots directive.
 *
 * APP-PAGES-MARKDOWN-178..180 extend the contract to a content directory that
 * does not exist at all (a translation declared before its first article is
 * written). The missing directory answers exactly as an empty one does (404), and a directory
 * created while `start --watch` runs is served by the same process (-180, a spawned CLI).
 *
 * APP-PAGES-MARKDOWN-213 and -214 say which addresses name an article: only a
 * file whose real location is in the project folder is one (-213), and only a
 * slug written without `.`, `..`, empty segment or backslash names one (-214).
 * What a name starting with a dot or the data directory holds is none (-216).
 */

/**
 * A bilingual notes app: the English notes have their index and one article on disk, the French
 * directory does not exist. Directories are relative and anchored by `SOVRIUM_CONTENT_DIR`, as the
 * CLI anchors them at the config file's directory.
 */
const bilingualNotesSchema = {
  name: 'atelier-notes',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [
    {
      id: '1',
      name: 'notes-en',
      path: '/en/notes/:slug',
      contentDir: {
        directory: 'content/notes/en',
        slugFrom: 'filename',
        include: '*.md',
        index: 'index',
      },
      meta: { title: '$frontmatter.title | Atelier' },
      components: [],
    },
    {
      id: '2',
      name: 'notes-fr',
      path: '/fr/notes/:slug',
      contentDir: {
        directory: 'content/notes/fr',
        slugFrom: 'filename',
        include: '*.md',
        index: 'index',
      },
      meta: { title: '$frontmatter.title | Atelier' },
      components: [],
    },
  ],
} as const

/** Write the English notes (index + one article) under a fresh content root. */
const writeEnglishNotes = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-notes-'))
  await mkdir(join(root, 'content', 'notes', 'en'), { recursive: true })
  await writeFile(
    join(root, 'content', 'notes', 'en', 'index.md'),
    '---\ntitle: Workshop notes\n---\n\n# Workshop notes\n\nEverything the atelier learned this season.\n',
    'utf-8'
  )
  await writeFile(
    join(root, 'content', 'notes', 'en', 'glazing.md'),
    '---\ntitle: Glazing\n---\n\n# Glazing\n\nFire the celadon at cone 10 in reduction.\n',
    'utf-8'
  )
  return root
}

/** The robots directive every not-found page carries. */
const NOINDEX = /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i

/**
 * Serve the bilingual notes app with `sovrium start --watch` (a spawned CLI: the
 * watcher is the subject), create the French directory while it runs, and expect
 * the same process to serve the new article without a restart.
 */
const expectContentDirectoryCreatedUnderWatchIsServed = async (): Promise<void> => {
  // GIVEN: the bilingual notes app written next to its config, the French
  //        directory not created, served by `sovrium start --watch`
  const root = await writeEnglishNotes()
  const configPath = join(root, 'app.json')
  await writeFile(configPath, JSON.stringify(bilingualNotesSchema), 'utf-8')
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    cwd: root,
    stdio: 'pipe',
    env: {
      ...childBaseEnv(),
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
    },
  })
  const output: string[] = []
  child.stdout?.on('data', (chunk: Buffer) => output.push(chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => output.push(chunk.toString()))
  try {
    await expect
      .poll(
        () =>
          /http:\/\/[^:\s]+:(\d+)/.test(output.join('')) &&
          output.join('').includes('[watch] Watching'),
        {
          timeout: 30_000,
        }
      )
      .toBe(true)
    const port = /http:\/\/[^:\s]+:(\d+)/.exec(output.join(''))?.[1]
    const url = `http://${TEST_SERVER_BIND_HOST}:${port}`
    expect((await fetch(`${url}/fr/notes/emaillage`)).status).toBe(404)

    // WHEN: the French directory is created with one article, and the
    //       process is NOT restarted
    await mkdir(join(root, 'content', 'notes', 'fr'), { recursive: true })
    await writeFile(
      join(root, 'content', 'notes', 'fr', 'emaillage.md'),
      '---\ntitle: Émaillage\n---\n\n# Émaillage\n\nCuire le céladon au cône 10 en réduction.\n',
      'utf-8'
    )

    // THEN: the new article is served by the same process
    await expect
      .poll(async () => (await fetch(`${url}/fr/notes/emaillage`)).status, { timeout: 15_000 })
      .toBe(200)
    const body = await (await fetch(`${url}/fr/notes/emaillage`)).text()
    expect(body).toContain('Cuire le céladon au cône 10 en réduction.')
    expect(child.exitCode).toBeNull()
  } finally {
    child.kill()
    await Promise.all([
      rm(root, { recursive: true, force: true }),
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ])
  }
}

type StartServer = ServerFixtures['startServerWithSchema']

/** One Markdown article, titled, with a sentence no other file holds. */
const note = (title: string, sentence: string): string =>
  `---\ntitle: ${title}\n---\n\n# ${title}\n\n${sentence}\n`

/** The notes app over `content/notes`, by file name at /notes and by file path at /guides. */
const notesApp = {
  name: 'atelier-notes',
  pages: [
    {
      name: 'notes',
      path: '/notes/:slug',
      components: [],
      contentDir: { directory: 'content/notes', slugFrom: 'filename' },
    },
    {
      name: 'guides',
      path: '/guides/:path*',
      components: [],
      contentDir: { directory: 'content/notes', slugFrom: 'filepath' },
    },
    {
      name: 'shared',
      path: '/shared/:slug',
      components: [],
      contentDir: { directory: 'content/shared', slugFrom: 'filename' },
    },
  ],
} as const

/**
 * A project beside a neighbouring folder of notes. The project holds
 * `content/notes` (two articles, one nested, one linked to a file of the
 * project, one linked to the neighbour's) and `content/drafts`;
 * `content/shared` is a link to the neighbouring folder.
 */
const writeNotesProject = async (): Promise<{
  readonly scratch: string
  readonly projectDir: string
}> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-notes-project-'))
  const projectDir = join(scratch, 'atelier-notes')
  const notes = join(projectDir, 'content', 'notes')
  await mkdir(join(notes, 'kiln'), { recursive: true })
  await mkdir(join(projectDir, 'content', 'drafts'))
  await mkdir(join(scratch, 'neighbour'))
  await writeFile(join(notes, 'glazing.md'), note('Glazing', 'Fire the celadon at cone 10.'))
  await writeFile(join(notes, 'season-2.5.md'), note('Season 2.5', 'The new wheel has arrived.'))
  await writeFile(join(notes, 'kiln', 'loading.md'), note('Loading', 'Leave a finger of space.'))
  await writeFile(
    join(projectDir, 'content', 'drafts', 'prices.md'),
    note('Prices', 'Draft of the spring prices.')
  )
  await writeFile(
    join(scratch, 'neighbour', 'planning.md'),
    note('Planning', 'The neighbour plans her autumn.')
  )
  await symlink(join(projectDir, 'content', 'drafts', 'prices.md'), join(notes, 'prices-link.md'))
  await symlink(join(scratch, 'neighbour', 'planning.md'), join(notes, 'planning-link.md'))
  await symlink(join(scratch, 'neighbour'), join(projectDir, 'content', 'shared'))
  return { scratch, projectDir }
}

/** The three forms of an article's address: its page, its `.md` twin, its negotiated Markdown. */
const threeForms = (
  request: APIRequestContext,
  address: string
): readonly (readonly [string, ReturnType<APIRequestContext['get']>])[] => [
  [`${address} (page)`, request.get(address, { maxRedirects: 0 })],
  [`${address}.md`, request.get(`${address}.md`, { maxRedirects: 0 })],
  [
    `${address} (Accept: text/markdown)`,
    request.get(address, { headers: { Accept: 'text/markdown' }, maxRedirects: 0 }),
  ],
]

/** An article, or a whole directory, whose real location is outside the project answers 404. */
const expectLinkedArticlesServedInsideProjectOnly = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeNotesProject()
  try {
    await startServer(notesApp, { env: { SOVRIUM_CONTENT_DIR: projectDir } })

    // An article linked to a file of the project is served (positive control)
    const inside = await request.get('/notes/prices-link')
    expect(inside.status()).toBe(200)
    expect(await inside.text()).toContain('Draft of the spring prices.')

    // One linked to the neighbour's file, and one below a directory that is
    // itself a link to her folder, answer 404 in every form
    for (const address of ['/notes/planning-link', '/shared/planning']) {
      for (const [form, pending] of threeForms(request, address)) {
        const response = await pending
        expect(response.status(), form).toBe(404)
        expect(await response.text(), form).not.toContain('The neighbour plans her autumn.')
      }
    }

    // The sitemap lists the project's articles and not hers
    const sitemap = await (await request.get('/sitemap.xml')).text()
    expect(sitemap).toContain('/notes/glazing')
    expect(sitemap).not.toContain('planning')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Only a slug written plainly names an article, whether or not its path comes back to one. */
const expectOnlyPlainSlugsNameAnArticle = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeNotesProject()
  try {
    await startServer(notesApp, { env: { SOVRIUM_CONTENT_DIR: projectDir } })

    // Plain slugs, a dot inside a name and a nested path included, are served
    // in the three forms (positive controls)
    for (const [address, sentence] of [
      ['/notes/glazing', 'Fire the celadon at cone 10.'],
      ['/notes/season-2.5', 'The new wheel has arrived.'],
      ['/guides/kiln/loading', 'Leave a finger of space.'],
    ] as const) {
      for (const [form, pending] of threeForms(request, address)) {
        const response = await pending
        expect(response.status(), form).toBe(200)
        expect(await response.text(), form).toContain(sentence)
      }
    }

    // A slug holding a `.`, `..` or empty segment, or a backslash, names none;
    // nor does one holding a `/` where the address is the file's name
    for (const address of [
      '/notes/..%2Fdrafts%2Fprices',
      '/notes/..%2F..%2F..%2Fneighbour%2Fplanning',
      '/notes/..%2Fnotes%2Fglazing',
      '/notes/.%2Fglazing',
      '/notes/%2Fglazing',
      '/notes/kiln%2Floading',
      '/notes/kiln%2F%2Floading',
      '/notes/..%5Cnotes%5Cglazing',
      '/guides/..%2Fdrafts%2Fprices',
      '/guides/kiln%2F..%2Fglazing',
      '/guides/.%2Fkiln%2Floading',
      '/guides/%2Fglazing',
    ]) {
      for (const [form, pending] of threeForms(request, address)) {
        const response = await pending
        expect(response.status(), form).toBe(404)
        expect(await response.text(), form).not.toMatch(
          /spring prices|her autumn|celadon at cone|finger of space/
        )
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The notes in the documentation frame, beside a hidden folder and one of the data directory. */
const notesWithHeldFoldersApp = {
  name: 'atelier-notes',
  pages: [
    {
      name: 'guides',
      path: '/guides/:path*',
      components: [],
      contentDir: {
        directory: 'content/notes',
        slugFrom: 'filepath',
        nav: { enabled: true, labelFrom: 'title' },
      },
      markdown: { layout: 'docs' },
    },
    {
      name: 'drafts',
      path: '/drafts/:slug',
      components: [],
      contentDir: { directory: 'content/.Drafts', slugFrom: 'filename' },
    },
    {
      name: 'exports',
      path: '/exports/:slug',
      components: [],
      contentDir: { directory: 'storage/exports', slugFrom: 'filename' },
    },
    {
      name: 'linked',
      path: '/linked/:slug',
      components: [],
      contentDir: { directory: 'content/exports-link', slugFrom: 'filename' },
    },
  ],
} as const

/** What a name starting with a dot, or the data directory, holds is no article and hides no other. */
const expectHiddenAndDataArticlesNotServed = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeNotesProject()
  const notes = join(projectDir, 'content', 'notes')
  const exports = join(projectDir, 'storage', 'exports')
  try {
    await mkdir(join(notes, 'kiln', '.old'))
    await mkdir(join(projectDir, 'content', '.Drafts'))
    await mkdir(exports, { recursive: true })
    await writeFile(join(notes, '.agenda.md'), note('Agenda', 'Kept out of the site.'))
    await writeFile(
      join(notes, 'kiln', '.old', 'firing.md'),
      note('Firing', 'Kept out of the site.')
    )
    await writeFile(
      join(projectDir, 'content', '.Drafts', 'autumn.md'),
      note('Autumn', 'Kept out of the site.')
    )
    await writeFile(join(exports, 'orders.md'), note('Orders', 'Kept out of the site.'))
    await symlink(join(exports, 'orders.md'), join(notes, 'orders-link.md'))
    await symlink(join(notes, '.agenda.md'), join(notes, 'agenda-link.md'))
    await symlink(exports, join(projectDir, 'content', 'exports-link'))
    await startServer(notesWithHeldFoldersApp, {
      env: { SOVRIUM_CONTENT_DIR: projectDir, SOVRIUM_DATA_DIR: join(projectDir, 'storage') },
    })

    // The other articles of the folder are served (positive control)
    const glazing = await request.get('/guides/glazing')
    expect(glazing.status()).toBe(200)
    const article = await glazing.text()
    expect(article).toContain('Fire the celadon at cone 10.')

    // Each of these addresses answers 404, as one naming no file does
    for (const address of [
      '/guides/.agenda',
      '/guides/kiln/.old/firing',
      '/guides/orders-link',
      '/guides/agenda-link',
      '/drafts/autumn',
      '/exports/orders',
      '/linked/orders',
    ]) {
      for (const [form, pending] of threeForms(request, address)) {
        const response = await pending
        expect(response.status(), form).toBe(404)
        expect(await response.text(), form).not.toContain('Kept out of the site.')
      }
    }

    // The sidebar and the sitemap list the other articles, and none of these
    const sitemap = await (await request.get('/sitemap.xml')).text()
    for (const [where, listed] of [
      ['the sidebar', article],
      ['the sitemap', sitemap],
    ] as const) {
      expect(listed, where).toContain('/guides/season-2.5')
      expect(listed, where).toContain('/guides/kiln/loading')
      expect(listed, where).not.toMatch(/agenda|firing|autumn|orders/i)
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-008: collection not found', () => {
  test(
    'APP-PAGES-MARKDOWN-087: an unknown content-directory slug returns HTTP 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page over a known fixture
      await startServerWithSchema({
        name: 'collection-not-found-status',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a reader requests a slug that has no backing markdown file
      const response = await page.goto('/docs/this-page-does-not-exist')

      // THEN: the server responds 404 (not a stale 200 article shell)
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-088: the content-directory 404 response carries a noindex robots directive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page over a known fixture
      await startServerWithSchema({
        name: 'collection-not-found-noindex',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a reader requests an unknown slug
      const response = await page.goto('/docs/this-page-does-not-exist')
      const html = (await response?.text()) ?? ''

      // THEN: the 404 page is marked noindex so it never gets indexed
      expect(response?.status()).toBe(404)
      expect(html).toMatch(/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-178: every slug of a content directory that does not exist answers the 404 page, as an existing directory does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual notes app, the English notes on disk and the
      //        French directory never created
      const root = await writeEnglishNotes()
      try {
        await startServerWithSchema(bilingualNotesSchema, {
          env: { SOVRIUM_CONTENT_DIR: root },
        })

        // WHEN: a reader opens an English article (positive control)
        const english = await page.goto('/en/notes/glazing')

        // THEN: it is served, so the page itself works
        expect(english?.status()).toBe(200)
        await expect(page.getByText('Fire the celadon at cone 10')).toBeVisible()

        // WHEN: a reader opens any slug under the French notes
        const french = await page.goto('/fr/notes/anything')
        const html = (await french?.text()) ?? ''

        // THEN: the app's 404 page answers, marked noindex, never an empty
        //       200 article titled " | Atelier"
        expect(french?.status()).toBe(404)
        expect(html).toMatch(NOINDEX)
        expect(html).not.toContain('<title> | Atelier</title>')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-179: the index address of a content directory that does not exist answers the 404 page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual notes app, the English notes on disk (with their
      //        index article) and the French directory never created
      const root = await writeEnglishNotes()
      try {
        await startServerWithSchema(bilingualNotesSchema, {
          env: { SOVRIUM_CONTENT_DIR: root },
        })

        // WHEN: a reader opens the English index address (positive control)
        const english = await page.goto('/en/notes')

        // THEN: the index article is served
        expect(english?.status()).toBe(200)
        await expect(page.getByText('Everything the atelier learned this season.')).toBeVisible()

        // WHEN: a reader opens the French index address
        const french = await page.goto('/fr/notes')
        const html = (await french?.text()) ?? ''

        // THEN: the app's 404 page answers, marked noindex
        expect(french?.status()).toBe(404)
        expect(html).toMatch(NOINDEX)
        expect(html).not.toContain('<title> | Atelier</title>')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-180: a content directory created after start --watch began is served without a restart',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the bilingual notes app served by `sovrium start --watch`, the
      //        French directory not created
      // WHEN: the French directory is created with one article
      // THEN: the same process serves it, no restart
      await expectContentDirectoryCreatedUnderWatchIsServed()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-213: an article, or a content directory, whose real location is outside the project folder answers 404 and is not in the sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a notes project where one article is a link to a file of the
      //        project, one a link to a neighbouring folder's file, and one
      //        content directory a link to that folder
      // WHEN: a reader opens each, as a page, as .md and as negotiated Markdown
      // THEN: the first is served; the others answer 404 in every form
      await expectLinkedArticlesServedInsideProjectOnly(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-214: an address whose slug holds a . or .. segment, an empty segment or a backslash, or a / when the slug is the file name, names no article and answers 404, as a page, as .md and as negotiated Markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a notes project routed by file name and by file path
      // WHEN: a reader opens plain slugs, then slugs that are not written plainly
      // THEN: the plain ones are served in the three forms; the others answer
      //       404 in the three, even when the path comes back to an article
      await expectOnlyPlainSlugsNameAnArticle(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-216: an article, or a content directory, below a name starting with a dot or in the data directory answers 404, a link leading there included, and the other articles stay served and listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a notes folder that also holds a hidden article, a hidden folder
      //        and links to a hidden and to a data file, beside content
      //        directories that are hidden, in the data directory, or a link there
      // WHEN: a reader opens each, as a page, as .md and as negotiated Markdown
      // THEN: each answers 404; the other notes are served, in the sidebar and
      //       in the sitemap
      await expectHiddenAndDataArticlesNotServed(startServerWithSchema, request)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-NOT-FOUND-REGRESSION: unknown content-directory slug yields a real 404 + noindex',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page over a known fixture
      await startServerWithSchema({
        name: 'collection-not-found-regression',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      const response = await page.goto('/docs/this-page-does-not-exist')
      const html = (await response?.text()) ?? ''

      await test.step('APP-PAGES-MARKDOWN-087: unknown slug returns 404', async () => {
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-MARKDOWN-088: the 404 page is noindex', async () => {
        expect(html).toMatch(/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i)
      })

      await test.step('Known slug still renders the article (no regression)', async () => {
        const ok = await page.goto('/docs/getting-started')
        expect(ok?.status()).toBe(200)
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      // A second app whose French directory was never created (reboot)
      const root = await writeEnglishNotes()
      try {
        await startServerWithSchema(bilingualNotesSchema, {
          env: { SOVRIUM_CONTENT_DIR: root },
        })

        await test.step('APP-PAGES-MARKDOWN-178: every slug of a content directory that does not exist answers the 404 page, as an existing directory does', async () => {
          expect((await page.goto('/en/notes/glazing'))?.status()).toBe(200)
          await expect(page.getByText('Fire the celadon at cone 10')).toBeVisible()
          const french = await page.goto('/fr/notes/anything')
          const html = (await french?.text()) ?? ''
          expect(french?.status()).toBe(404)
          expect(html).toMatch(NOINDEX)
          expect(html).not.toContain('<title> | Atelier</title>')
        })

        await test.step('APP-PAGES-MARKDOWN-179: the index address of a content directory that does not exist answers the 404 page', async () => {
          expect((await page.goto('/en/notes'))?.status()).toBe(200)
          await expect(page.getByText('Everything the atelier learned this season.')).toBeVisible()
          const french = await page.goto('/fr/notes')
          const html = (await french?.text()) ?? ''
          expect(french?.status()).toBe(404)
          expect(html).toMatch(NOINDEX)
          expect(html).not.toContain('<title> | Atelier</title>')
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      await test.step('APP-PAGES-MARKDOWN-180: a content directory created after start --watch began is served without a restart', async () => {
        // Spawn-only: its own `sovrium start --watch` child, independent of the in-process boots above
        await expectContentDirectoryCreatedUnderWatchIsServed()
      })

      await test.step('APP-PAGES-MARKDOWN-213: an article or a content directory whose real location is outside the project answers 404', async () => {
        await expectLinkedArticlesServedInsideProjectOnly(startServerWithSchema, page.request)
      })

      await test.step('APP-PAGES-MARKDOWN-214: a slug holding a . or .. segment, an empty segment or a backslash, or a / when the slug is the file name, names no article', async () => {
        await expectOnlyPlainSlugsNameAnArticle(startServerWithSchema, page.request)
      })

      await test.step('APP-PAGES-MARKDOWN-216: an article or a content directory below a hidden name or in the data directory answers 404, the others stay listed', async () => {
        await expectHiddenAndDataArticlesNotServed(startServerWithSchema, page.request)
      })
    }
  )
})
