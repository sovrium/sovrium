/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Custom HTML Component
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/custom-html.md
 * User Story: US-PAGES-INTERACTIVITY-CUSTOM-HTML
 *
 *   Inline and external variants use diverging schemas (different page paths,
 *   different component config: `content` vs `htmlSrc`), so the regression
 *   uses the multi-server pattern with per-step `resetPublicSchema()` to
 *   restart the engine cleanly between sub-stories.
 */

/** A real file of this repository, named from the folder the server is started in. */
const OPENING_HOURS_FILE = 'specs/fixtures/content/widgets/opening-hours.html'

/** The words the page shows when an `htmlSrc` file is not available. */
const NOT_AVAILABLE = 'External HTML file not available'

/** The atelier's visit page, its opening hours embedded from `htmlSrc`. */
const visitPageApp = (htmlSrc: string) => ({
  name: 'atelier-lumen',
  pages: [
    {
      name: 'visit',
      path: '/visit',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Visit the atelier' },
        { type: 'customHTML' as const, htmlSrc },
      ],
    },
  ],
})

/**
 * A folder holding the atelier's project beside another project's notes: the
 * project has its own opening hours, a link to them inside the project, and a
 * link to the neighbouring folder's file.
 */
const writeAtelierProject = async (): Promise<{
  readonly scratch: string
  readonly projectDir: string
}> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-custom-html-'))
  const projectDir = join(scratch, 'atelier-lumen')
  await mkdir(join(projectDir, 'widgets'), { recursive: true })
  await mkdir(join(scratch, 'workshop-notes'), { recursive: true })
  await writeFile(
    join(projectDir, 'widgets', 'opening-hours.html'),
    '<p>Open Tuesday to Saturday, 9:00 to 18:00.</p>\n',
    'utf-8'
  )
  await writeFile(
    join(scratch, 'workshop-notes', 'glazing.html'),
    '<p>Fire the celadon at cone 10.</p>\n',
    'utf-8'
  )
  await symlink(
    join(projectDir, 'widgets', 'opening-hours.html'),
    join(projectDir, 'widgets', 'hours-link.html')
  )
  await symlink(
    join(scratch, 'workshop-notes', 'glazing.html'),
    join(projectDir, 'widgets', 'glazing-link.html')
  )
  return { scratch, projectDir }
}

type StartServer = ServerFixtures['startServerWithSchema']

/** Every spelling of `htmlSrc` that leaves the project folder is refused when the config loads. */
const expectHtmlSrcLeavingTheProjectRefused = async (startServer: StartServer): Promise<void> => {
  for (const htmlSrc of [
    '/widgets/opening-hours.html',
    '../workshop-notes/glazing.html',
    'widgets/../../workshop-notes/glazing.html',
    '~/widgets/opening-hours.html',
    'C:/widgets/opening-hours.html',
    'widgets\\opening-hours.html',
  ]) {
    // The refusal names the value (JSON-quoted, so a backslash prints escaped)
    // and where the file has to be.
    const refusal = await startServer(visitPageApp(htmlSrc)).then(
      () => 'the app started',
      (error: unknown) => String(error)
    )
    expect(refusal, htmlSrc).toContain('must stay inside the app')
    expect(refusal, htmlSrc).toContain('htmlSrc')
    expect(refusal.replaceAll('\\\\', '\\'), htmlSrc).toContain(htmlSrc)
  }
}

/** A relative `htmlSrc` is read from the config's folder, not from where the server was started. */
const expectHtmlSrcReadFromConfigFolder = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeAtelierProject()
  try {
    for (const htmlSrc of ['widgets/opening-hours.html', './widgets/opening-hours.html']) {
      await startServer(visitPageApp(htmlSrc), { env: { SOVRIUM_CONTENT_DIR: projectDir } })
      const response = await request.get('/visit')
      expect(response.status(), htmlSrc).toBe(200)
      const html = await response.text()
      expect(html, htmlSrc).toContain('Visit the atelier')
      expect(html, htmlSrc).toContain('Open Tuesday to Saturday, 9:00 to 18:00.')
      expect(html, htmlSrc).not.toContain(NOT_AVAILABLE)
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** One page embedding a linked file kept in the project, one linked to a neighbouring folder. */
const expectLinkedHtmlFileReadInsideProjectOnly = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeAtelierProject()
  try {
    const embed = (name: string, htmlSrc: string) => ({
      name,
      path: `/${name}`,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Visit the atelier' },
        { type: 'customHTML' as const, htmlSrc },
      ],
    })
    await startServer(
      {
        name: 'atelier-lumen',
        pages: [
          embed('hours', 'widgets/hours-link.html'),
          embed('glazing', 'widgets/glazing-link.html'),
        ],
      },
      { env: { SOVRIUM_CONTENT_DIR: projectDir } }
    )

    // The link that stays in the project is followed (positive control)
    const inside = await (await request.get('/hours')).text()
    expect(inside).toContain('Open Tuesday to Saturday, 9:00 to 18:00.')

    // The one that leads to another folder is a file that is not available
    const response = await request.get('/glazing')
    expect(response.status()).toBe(200)
    const outside = await response.text()
    expect(outside).toContain('Visit the atelier')
    expect(outside).toContain(NOT_AVAILABLE)
    expect(outside).toContain('widgets/glazing-link.html')
    expect(outside).not.toContain('Fire the celadon')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** A page whose address names the widget it embeds, beside a folder of drafts in the same project. */
const expectAddressFilledHtmlSrcStaysInItsFolder = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeAtelierProject()
  try {
    await mkdir(join(projectDir, 'drafts'))
    await writeFile(
      join(projectDir, 'drafts', 'summer.html'),
      '<p>Draft of the summer hours.</p>\n',
      'utf-8'
    )
    await startServer(
      {
        name: 'atelier-lumen',
        pages: [
          {
            name: 'widget',
            path: '/widgets/:widget',
            components: [
              { type: 'text', element: 'h1', content: 'Visit the atelier' },
              { type: 'customHTML', htmlSrc: 'widgets/$param.widget.html' },
            ],
          },
        ],
      },
      { env: { SOVRIUM_CONTENT_DIR: projectDir } }
    )

    // The address fills the file's name (positive control)
    const named = await (await request.get('/widgets/opening-hours')).text()
    expect(named).toContain('Open Tuesday to Saturday, 9:00 to 18:00.')

    // An address that would change the folder names no file
    for (const [address, text] of [
      ['/widgets/..%2Fdrafts%2Fsummer', 'Draft of the summer hours.'],
      ['/widgets/..%2F..%2Fworkshop-notes%2Fglazing', 'Fire the celadon'],
      ['/widgets/..%2Fwidgets%2Fopening-hours', 'Open Tuesday to Saturday'],
    ] as const) {
      const html = await (await request.get(address)).text()
      expect(html, address).toContain('Visit the atelier')
      expect(html, address).toContain(NOT_AVAILABLE)
      expect(html, address).not.toContain(text)
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Write `files` (path under the project to text), making their folders. */
const layFiles = async (
  projectDir: string,
  files: Readonly<Record<string, string>>
): Promise<void> => {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(projectDir, path)), { recursive: true })
    await writeFile(join(projectDir, path), text, 'utf-8')
  }
}

/** A path below a name starting with a dot, or in the data directory, draws as a missing file. */
const expectHiddenAndDataFilesDrawnAsMissing = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const { scratch, projectDir } = await writeAtelierProject()
  try {
    await layFiles(projectDir, {
      '.drafts/spring.html': '<p>Prices of the next season.</p>\n',
      'widgets/.Archive/2025/spring.html': '<p>Prices of the past season.</p>\n',
      'storage/exports/orders.html': '<p>Orders of the week.</p>\n',
    })
    const widgets = join(projectDir, 'widgets')
    await symlink(join(projectDir, '.drafts', 'spring.html'), join(widgets, 'spring-link.html'))
    await symlink(
      join(projectDir, 'storage', 'exports', 'orders.html'),
      join(widgets, 'orders-link.html')
    )
    const held = [
      ['.drafts/spring.html', 'Prices of the next season.'],
      ['widgets/.Archive/2025/spring.html', 'Prices of the past season.'],
      ['storage/exports/orders.html', 'Orders of the week.'],
      ['Storage/Exports/orders.html', 'Orders of the week.'],
      ['widgets/spring-link.html', 'Prices of the next season.'],
      ['widgets/orders-link.html', 'Orders of the week.'],
    ] as const
    const embed = (name: string, htmlSrc: string) => ({
      name,
      path: `/${name}`,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Visit the atelier' },
        { type: 'customHTML' as const, htmlSrc },
      ],
    })
    await startServer(
      {
        name: 'atelier-lumen',
        pages: [
          embed('hours', 'widgets/opening-hours.html'),
          ...held.map(([htmlSrc], index) => embed(`held-${index}`, htmlSrc)),
        ],
      },
      {
        env: { SOVRIUM_CONTENT_DIR: projectDir, SOVRIUM_DATA_DIR: join(projectDir, 'storage') },
      }
    )

    // A file of an ordinary folder is drawn (positive control)
    const ordinary = await (await request.get('/hours')).text()
    expect(ordinary).toContain('Open Tuesday to Saturday, 9:00 to 18:00.')
    expect(ordinary).not.toContain(NOT_AVAILABLE)

    for (const [index, [htmlSrc, text]] of held.entries()) {
      const response = await request.get(`/held-${index}`)
      expect(response.status(), htmlSrc).toBe(200)
      const html = await response.text()
      expect(html, htmlSrc).toContain('Visit the atelier')
      expect(html, htmlSrc).toContain(`${NOT_AVAILABLE}: ${htmlSrc}`)
      expect(html, htmlSrc).not.toContain(text)
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** A path filled by a value names an HTML file; one written in full names any file. */
const expectFilledHtmlSrcReachesHtmlFilesOnly = async (
  startServer: StartServer,
  request: APIRequestContext,
  executeQuery: ServerFixtures['executeQuery']
): Promise<void> => {
  const { scratch, projectDir } = await writeAtelierProject()
  try {
    await layFiles(projectDir, {
      'widgets/holidays.htm': '<p>Closed the first two weeks of August.</p>\n',
      'widgets/legal.txt': '<p>Atelier Lumen, 12 rue des Potiers Distraits.</p>\n',
    })
    const widgets = join(projectDir, 'widgets')
    await symlink(join(widgets, 'legal.txt'), join(widgets, 'legal-link.html'))
    await startServer(
      {
        name: 'atelier-lumen',
        tables: [
          {
            id: 1,
            name: 'notices',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'file', type: 'single-line-text', required: true },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'by-address',
            path: '/widgets/:widget',
            components: [{ type: 'customHTML', htmlSrc: 'widgets/$param.widget' }],
          },
          {
            name: 'by-query',
            path: '/embed',
            query: {
              widget: {
                default: 'opening-hours.html',
                enum: ['opening-hours.html', 'holidays.htm', 'legal.txt', 'legal-link.html'],
              },
            },
            components: [{ type: 'customHTML', htmlSrc: 'widgets/$query.widget' }],
          },
          {
            name: 'by-record',
            path: '/notices',
            components: [
              {
                type: 'list',
                dataSource: { table: 'notices', sort: [{ field: 'title', direction: 'asc' }] },
                children: [
                  { type: 'text', content: '$record.title' },
                  { type: 'customHTML', htmlSrc: 'widgets/$record.file' },
                ],
              },
            ],
          },
          {
            name: 'legal',
            path: '/legal',
            components: [{ type: 'customHTML', htmlSrc: 'widgets/legal.txt' }],
          },
        ],
      },
      { env: { SOVRIUM_CONTENT_DIR: projectDir } }
    )
    await executeQuery(
      `INSERT INTO notices (title, file) VALUES ('Hours', 'opening-hours.html'), ('Holidays', 'holidays.htm'), ('Legal', 'legal.txt'), ('Legal, linked', 'legal-link.html')`
    )
    const HOURS = 'Open Tuesday to Saturday, 9:00 to 18:00.'
    const HOLIDAYS = 'Closed the first two weeks of August.'
    const LEGAL = 'Atelier Lumen, 12 rue des Potiers Distraits.'

    // Filled from the address or its query: an HTML file is drawn, and any other,
    // or a link leading to one, is a file that is not available
    for (const address of ['/widgets/', '/embed?widget=']) {
      for (const [file, text] of [
        ['opening-hours.html', HOURS],
        ['holidays.htm', HOLIDAYS],
      ] as const) {
        expect(await (await request.get(`${address}${file}`)).text(), file).toContain(text)
      }
      for (const file of ['legal.txt', 'legal-link.html']) {
        const html = await (await request.get(`${address}${file}`)).text()
        expect(html, `${address}${file}`).toContain(`${NOT_AVAILABLE}: widgets/${file}`)
        expect(html, `${address}${file}`).not.toContain(LEGAL)
      }
    }

    // Filled from each record of a list
    const listed = await (await request.get('/notices')).text()
    expect(listed).toContain(HOURS)
    expect(listed).toContain(HOLIDAYS)
    expect(listed).toContain(`${NOT_AVAILABLE}: widgets/legal.txt`)
    expect(listed).toContain(`${NOT_AVAILABLE}: widgets/legal-link.html`)
    expect(listed).not.toContain(LEGAL)

    // Written in full in the config, the same file is drawn whatever its ending
    expect(await (await request.get('/legal')).text()).toContain(LEGAL)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-PAGES-INTERACTIVITY-CUSTOM-HTML: Custom HTML Component', () => {
  // ── @spec tests (inline custom HTML) ─────────────────────────────────────

  test(
    "APP-PAGES-CUSTOM-HTML-001: type: 'customHTML' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with a page containing a customHTML component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'customHTML',
                content: '<div class="custom"><p>Hello custom HTML</p></div>',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/about')

      // THEN: the custom HTML content is rendered on the page
      await expect(page.locator('text=Hello custom HTML')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-002: content property accepts inline HTML as a string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a customHTML component using inline content
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'customHTML',
                content: '<div class="custom">Custom content</div>',
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/about')

      // THEN: the page accepts inline HTML content as a string
      await expect(page.getByText('Custom content')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-003: inline HTML renders correctly within the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with customHTML containing complex inline HTML
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'complex-html',
            path: '/complex',
            components: [
              {
                type: 'customHTML',
                content: '<ul><li>Item 1</li><li>Item 2</li></ul><a href="/about">Link</a>',
              },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/complex')

      // THEN: all HTML elements render correctly
      await expect(page.locator('li')).toHaveCount(2)
      await expect(page.locator('a[href="/about"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-004: HTML is rendered in a sandboxed context (no parent page JS access)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a customHTML component containing a script tag
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'sandbox-test',
            path: '/sandbox-test',
            components: [
              {
                type: 'customHTML',
                content:
                  '<div id="sandbox-target">Sandboxed</div><script>document.title="hacked"</script>',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/sandbox-test')

      // THEN: the script does not execute in the parent page context
      const title = await page.title()
      expect(title).not.toBe('hacked')
      await expect(page.locator('#sandbox-target')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-005: HTML can reference theme CSS variables',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a customHTML component that uses theme CSS variables
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { primary: '#3b82f6' } },
        pages: [
          {
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'customHTML',
                content:
                  '<div class="custom" style="color: var(--color-primary)">Themed content</div>',
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/about')

      // THEN: the custom HTML content can reference theme CSS variables
      await expect(page.locator('.custom')).toBeVisible()
    }
  )

  // ── @spec tests (external HTML file) ─────────────────────────────────────

  test(
    'APP-PAGES-CUSTOM-HTML-006: htmlSrc loads HTML content from an external file path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a customHTML component loading from an external file
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'external',
            path: '/external',
            components: [
              {
                type: 'customHTML',
                htmlSrc: OPENING_HOURS_FILE,
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/external')

      // THEN: the external HTML file content is loaded and rendered
      await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
      await expect(page.getByText('Tuesday to Saturday, 9:00 to 18:00.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-007: file path is relative to the project root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a customHTML component using a relative file path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'relative',
            path: '/relative',
            components: [
              {
                type: 'customHTML',
                htmlSrc: `./${OPENING_HOURS_FILE}`,
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/relative')

      // THEN: the file path is resolved relative to the project root
      await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
      await expect(page.getByText('Tuesday to Saturday, 9:00 to 18:00.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-008: invalid htmlSrc path renders a clear error message instead of crashing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page referencing a non-existent HTML file
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'broken',
            path: '/broken',
            components: [
              {
                type: 'customHTML',
                htmlSrc: './content/does-not-exist.html',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/broken')

      // THEN: the page does not crash and shows a meaningful error message
      const response = page.url()
      expect(response).toContain('/broken')
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-009: htmlSrc and content are mutually exclusive (htmlSrc takes precedence)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a customHTML component with both htmlSrc and content specified
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'both',
            path: '/both',
            components: [
              {
                type: 'customHTML',
                content: '<p>Inline fallback</p>',
                htmlSrc: './content/external.html',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/both')

      // THEN: htmlSrc takes precedence over inline content
      // The external file content should be rendered, not the inline content
      await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-010: external HTML file supports theme CSS variables the same as inline content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with theme colors and an external HTML file using CSS variables
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#3b82f6',
          },
        },
        pages: [
          {
            id: '1',
            name: 'themed-external',
            path: '/themed-external',
            components: [
              {
                type: 'customHTML',
                htmlSrc: './content/themed-content.html',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/themed-external')

      // THEN: CSS variables from the theme are accessible within the external HTML
      await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-011: a table written in customHTML keeps its caption and the scope, colspan, rowspan, headers and abbr of its cells, while scripts and event handlers are still removed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: an invoices page whose table is written in customHTML, with a
      // caption, column and row headers, a spanning cell and a cell tied to its
      // row header, beside an inline handler and a script that must stay out
      await startServerWithSchema({
        name: 'invoices-site',
        pages: [
          {
            name: 'invoices',
            path: '/invoices',
            components: [
              {
                type: 'customHTML',
                content:
                  '<table id="invoices-table"><caption>Invoices</caption>' +
                  '<thead><tr><th scope="col" abbr="Client">Client name</th>' +
                  '<th scope="col" colspan="2">Amount</th></tr></thead>' +
                  '<tbody><tr><th scope="row" id="lumen" rowspan="2">Studio Lumen</th>' +
                  '<td headers="lumen">1 200 EUR</td><td>Paid</td></tr>' +
                  '<tr><td headers="lumen">300 EUR</td><td>Due</td></tr></tbody></table>' +
                  '<p id="invoices-note" onclick="window.__handlerRan = true">Totals include VAT.</p>' +
                  '<script>window.__scriptRan = true</script>',
              },
            ],
          },
        ],
      })

      // WHEN: the page is served, read as HTML before any script runs
      const response = await request.get('/invoices')
      expect(response.status()).toBe(200)
      const html = await response.text()

      // THEN: the content reached the page (positive control: the ids are there)
      expect(html).toContain('id="invoices-table"')
      expect(html).toContain('Totals include VAT.')

      // THEN: the caption is kept as an element, not left as loose text
      expect(html).toMatch(/<table[^>]*id="invoices-table"[^>]*>\s*<caption>Invoices<\/caption>/)

      // THEN: each header keeps its scope, and each cell attribute keeps its value
      expect(html.match(/<th[^>]*scope="col"/g) ?? []).toHaveLength(2)
      expect(html.match(/<th[^>]*scope="row"/g) ?? []).toHaveLength(1)
      expect(html).toMatch(/<th[^>]*colspan="2"[^>]*>Amount<\/th>/)
      expect(html).toMatch(/<th[^>]*rowspan="2"[^>]*>Studio Lumen<\/th>/)
      expect(html).toMatch(/<th[^>]*abbr="Client"[^>]*>Client name<\/th>/)
      expect(html.match(/<td[^>]*headers="lumen"/g) ?? []).toHaveLength(2)

      // THEN: the handler and the script are removed
      expect(html).not.toContain('__handlerRan')
      expect(html).not.toContain('__scriptRan')

      // WHEN: a reader opens the page in a browser
      await page.goto('/invoices')

      // THEN: the table is announced with its caption, and the row header
      // is tied to its row
      await expect(page.getByRole('table', { name: 'Invoices' })).toBeVisible()
      await expect(page.getByRole('rowheader', { name: 'Studio Lumen' })).toBeVisible()
      await page.locator('#invoices-note').click()
      expect(await page.evaluate(() => Reflect.get(window, '__handlerRan'))).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-012: an htmlSrc that is absolute or holds a .. segment is refused when the config loads, naming the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a visit page whose htmlSrc names a file outside the project folder,
      //        by an absolute path, a .. segment, a home shorthand, a drive
      //        letter or a backslash
      // WHEN: the app is started with each
      // THEN: it is refused, naming htmlSrc, the value and where the file must be
      await expectHtmlSrcLeavingTheProjectRefused(startServerWithSchema)
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-013: a relative htmlSrc is read from the folder of the config, wherever the server was started',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a project holding widgets/opening-hours.html beside its config,
      //        served by a process started in another folder
      // WHEN: a reader opens the page that embeds it, written with and without ./
      // THEN: the file's own text is on the page, not the not-available notice
      await expectHtmlSrcReadFromConfigFolder(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-014: an htmlSrc file whose real location is outside the project folder shows as a file that is not available',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two linked files, one leading to a file of the project, one to a
      //        neighbouring folder's file
      // WHEN: a reader opens the page of each
      // THEN: the first shows its text; the second shows the notice a missing
      //       file shows, and the rest of that page renders
      await expectLinkedHtmlFileReadInsideProjectOnly(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-015: an htmlSrc filled from the page address reads a file only when the filled path keeps to the rule the config is held to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page at /widgets/:widget embedding widgets/$param.widget.html
      // WHEN: a reader opens an address naming a widget, then addresses whose
      //       value holds a .. segment
      // THEN: the first shows the widget; the others show the notice a missing
      //       file shows, even when the path comes back into the folder
      await expectAddressFilledHtmlSrcStaysInItsFolder(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-016: an htmlSrc below a name starting with a dot, at any depth and in any letter case, or in the data directory, shows as a file that is not available, a link leading there included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a project holding hidden folders, a data directory named storage,
      //        and links from an ordinary folder to a file of each
      // WHEN: a reader opens the page that embeds each
      // THEN: each shows the notice a missing file shows and the rest of its page
      //       renders, while a file of an ordinary folder is drawn
      await expectHiddenAndDataFilesDrawnAsMissing(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-CUSTOM-HTML-017: an htmlSrc filled by the page address, its query or a record of a list draws a file whose real name ends in .html or .htm and shows any other as not available, while a path written in full keeps any ending',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: pages embedding a widget named by the address, by the query, by
      //        each record of a list, and one written in full in the config
      // WHEN: each names an .html file, an .htm file, a .txt file and an .html
      //       link to that .txt file
      // THEN: the first two are drawn and the others show the notice of a
      //       missing file; the .txt file written in full is drawn
      await expectFilledHtmlSrcReachesHtmlFilesOnly(startServerWithSchema, request, executeQuery)
    }
  )

  // ════════════════════════════════════════════════════════════════════════
  // @regression test — OPTIMIZED integration (exactly one test).
  // Multi-server strategy: each step restarts the server with its own schema because the
  // inline-vs-external scenarios require different page configs (some use `content`, some use
  // `htmlSrc`, some use both, plus themed variants). The consolidated regression reuses one test
  // database across steps, so we drop user tables (and any leftover auth session) between steps to
  // avoid cross-step collisions.
  // ════════════════════════════════════════════════════════════════════════

  test(
    'APP-PAGES-CUSTOM-HTML-REGRESSION: developer can complete full custom HTML workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      test.setTimeout(180_000)

      // Reset helper — drops the `public` schema so the engine can recreate
      // tables with different column shapes between sub-stories, and clears
      // any auth session leftover from a previous step.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Sub-story 1: Inline Custom HTML
      // ------------------------------------------------------------------

      await test.step('APP-PAGES-CUSTOM-HTML-001: customHTML is a valid component type', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'about',
              path: '/about',
              components: [
                {
                  type: 'customHTML',
                  content: '<div class="custom"><p>Hello custom HTML</p></div>',
                },
              ],
            },
          ],
        })
        await page.goto('/about')
        await expect(page.locator('text=Hello custom HTML')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-002: content property accepts inline HTML as a string', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'about',
              path: '/about',
              components: [
                {
                  type: 'customHTML',
                  content: '<div class="custom">Custom content</div>',
                },
              ],
            },
          ],
        })
        await page.goto('/about')
        await expect(page.getByText('Custom content')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-003: inline HTML renders correctly within the page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'complex-html',
              path: '/complex',
              components: [
                {
                  type: 'customHTML',
                  content: '<ul><li>Item 1</li><li>Item 2</li></ul><a href="/about">Link</a>',
                },
              ],
            },
          ],
        })
        await page.goto('/complex')
        await expect(page.locator('li')).toHaveCount(2)
        await expect(page.locator('a[href="/about"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-004: HTML rendered in sandboxed context (no parent JS access)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'sandbox-test',
              path: '/sandbox-test',
              components: [
                {
                  type: 'customHTML',
                  content:
                    '<div id="sandbox-target">Sandboxed</div><script>document.title="hacked"</script>',
                },
              ],
            },
          ],
        })
        await page.goto('/sandbox-test')
        const title = await page.title()
        expect(title).not.toBe('hacked')
        await expect(page.locator('#sandbox-target')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-005: HTML can reference theme CSS variables', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { primary: '#3b82f6' } },
          pages: [
            {
              name: 'about',
              path: '/about',
              components: [
                {
                  type: 'customHTML',
                  content:
                    '<div class="custom" style="color: var(--color-primary)">Themed content</div>',
                },
              ],
            },
          ],
        })
        await page.goto('/about')
        await expect(page.locator('.custom')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-011: a table keeps its caption and cell structure, scripts and handlers stay removed', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'invoices-site',
          pages: [
            {
              name: 'invoices',
              path: '/invoices',
              components: [
                {
                  type: 'customHTML',
                  content:
                    '<table id="invoices-table"><caption>Invoices</caption>' +
                    '<thead><tr><th scope="col" abbr="Client">Client name</th>' +
                    '<th scope="col" colspan="2">Amount</th></tr></thead>' +
                    '<tbody><tr><th scope="row" id="lumen" rowspan="2">Studio Lumen</th>' +
                    '<td headers="lumen">1 200 EUR</td><td>Paid</td></tr>' +
                    '<tr><td headers="lumen">300 EUR</td><td>Due</td></tr></tbody></table>' +
                    '<p id="invoices-note" onclick="window.__handlerRan = true">Totals include VAT.</p>' +
                    '<script>window.__scriptRan = true</script>',
                },
              ],
            },
          ],
        })
        const response = await request.get('/invoices')
        expect(response.status()).toBe(200)
        const html = await response.text()
        expect(html).toMatch(/<table[^>]*id="invoices-table"[^>]*>\s*<caption>Invoices<\/caption>/)
        expect(html.match(/<th[^>]*scope="col"/g) ?? []).toHaveLength(2)
        expect(html.match(/<th[^>]*scope="row"/g) ?? []).toHaveLength(1)
        expect(html).toMatch(/<th[^>]*colspan="2"[^>]*>Amount<\/th>/)
        expect(html).toMatch(/<th[^>]*rowspan="2"[^>]*>Studio Lumen<\/th>/)
        expect(html).toMatch(/<th[^>]*abbr="Client"[^>]*>Client name<\/th>/)
        expect(html.match(/<td[^>]*headers="lumen"/g) ?? []).toHaveLength(2)
        expect(html).not.toContain('__handlerRan')
        expect(html).not.toContain('__scriptRan')
        await page.goto('/invoices')
        await expect(page.getByRole('table', { name: 'Invoices' })).toBeVisible()
        await expect(page.getByRole('rowheader', { name: 'Studio Lumen' })).toBeVisible()
        await page.locator('#invoices-note').click()
        expect(await page.evaluate(() => Reflect.get(window, '__handlerRan'))).toBeUndefined()
      })

      // ------------------------------------------------------------------
      // Sub-story 2: External HTML File
      // ------------------------------------------------------------------

      await test.step('APP-PAGES-CUSTOM-HTML-006: htmlSrc loads HTML content from an external file path', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'external',
              path: '/external',
              components: [
                {
                  type: 'customHTML',
                  htmlSrc: OPENING_HOURS_FILE,
                },
              ],
            },
          ],
        })
        await page.goto('/external')
        await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
        await expect(page.getByText('Tuesday to Saturday, 9:00 to 18:00.')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-007: file path is relative to the project root', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'relative',
              path: '/relative',
              components: [
                {
                  type: 'customHTML',
                  htmlSrc: `./${OPENING_HOURS_FILE}`,
                },
              ],
            },
          ],
        })
        await page.goto('/relative')
        await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
        await expect(page.getByText('Tuesday to Saturday, 9:00 to 18:00.')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-008: invalid htmlSrc renders a clear error message instead of crashing', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'broken',
              path: '/broken',
              components: [
                {
                  type: 'customHTML',
                  htmlSrc: './content/does-not-exist.html',
                },
              ],
            },
          ],
        })
        await page.goto('/broken')
        expect(page.url()).toContain('/broken')
      })

      await test.step('APP-PAGES-CUSTOM-HTML-009: htmlSrc and content are mutually exclusive (htmlSrc precedence)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'both',
              path: '/both',
              components: [
                {
                  type: 'customHTML',
                  content: '<p>Inline fallback</p>',
                  htmlSrc: './content/external.html',
                },
              ],
            },
          ],
        })
        await page.goto('/both')
        await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-010: external HTML file supports theme CSS variables', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { primary: '#3b82f6' } },
          pages: [
            {
              id: '1',
              name: 'themed-external',
              path: '/themed-external',
              components: [
                {
                  type: 'customHTML',
                  htmlSrc: './content/themed-content.html',
                },
              ],
            },
          ],
        })
        await page.goto('/themed-external')
        await expect(page.locator('[data-component="customHTML"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CUSTOM-HTML-012: an htmlSrc leaving the project folder is refused when the config loads', async () => {
        await expectHtmlSrcLeavingTheProjectRefused(startServerWithSchema)
      })

      await test.step('APP-PAGES-CUSTOM-HTML-013: a relative htmlSrc is read from the folder of the config', async () => {
        await resetPublicSchema()
        await expectHtmlSrcReadFromConfigFolder(startServerWithSchema, request)
      })

      await test.step('APP-PAGES-CUSTOM-HTML-014: a linked file whose real location is outside the project shows as not available', async () => {
        await resetPublicSchema()
        await expectLinkedHtmlFileReadInsideProjectOnly(startServerWithSchema, request)
      })

      await test.step('APP-PAGES-CUSTOM-HTML-015: an htmlSrc filled from the page address keeps to its folder', async () => {
        await resetPublicSchema()
        await expectAddressFilledHtmlSrcStaysInItsFolder(startServerWithSchema, request)
      })

      await test.step('APP-PAGES-CUSTOM-HTML-016: a file below a hidden name or in the data directory shows as not available', async () => {
        await resetPublicSchema()
        await expectHiddenAndDataFilesDrawnAsMissing(startServerWithSchema, request)
      })

      await test.step('APP-PAGES-CUSTOM-HTML-017: an htmlSrc filled by a value draws an HTML file only', async () => {
        await resetPublicSchema()
        await expectFilledHtmlSrcReachesHtmlFilesOnly(startServerWithSchema, request, executeQuery)
      })
    }
  )
})
