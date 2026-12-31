/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the field types whose grid cell is drawn for what the value IS, rather than as
 * `String(value)`: a rating, a progress, a colour, a barcode, a duration, a checkbox, attachments,
 * relationships, instants and rich text.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS
 *
 * `duration` reaches the grid differently per dialect: Postgres stores `INTERVAL` and hands back
 * the interval STRING (`01:00:00`); SQLite stores `INTEGER` seconds and hands back the number
 * (`3600`). The cell must read both the same way.
 * The attachment cells need no fetch of their own: the records API replaces the raw storage key
 * with a `{ key, signedUrl }` object, so the signed URL is already in hand.
 *
 * ## Which of these paint a colour the AUTHOR declared
 *
 * The test is **who chose the vocabulary**. A hue belonging to a value the app
 * author declared in config to describe their own data is record data, and the
 * cell paints it verbatim; where the author declared none, the cell keeps the
 * shadcn/ui default theme's paint (ADR-045). Three of these eight sit on that
 * line, and they do not all fall the same way:
 *
 *  - **`color` — DATA, always.** The stored value *is* a colour the author's own
 *    record declares. This is the least ambiguous case in the whole field
 *    catalogue: refusing to paint it would render the field type meaningless.
 *
 *  - **`progress` — DATA when `color` is declared, CHROME when it is not.** `ProgressFieldSchema`
 *    carries an optional `color` on the same `^#[0-9a-fA-F]{6}$` grammar options use. When the
 *    author declares one they chose the vocabulary, so the bar paints it. When they declare none,
 *    the bar fills with the primary role, as shadcn/ui's Progress does by default.
 *
 *  - **`rating` — no declared colour.** `RatingFieldSchema` has `max` and `style`, and **no
 *    `color` at all**: the glyphs paint whatever the shadcn/ui default theme gives them (ADR-045).
 *    What stays a contract is the behaviour — a filled glyph and an unfilled one must read
 *    differently, so the score is legible at a glance.
 *
 * That difference is asserted on the **resolved pixel** of each glyph, not on a
 * class name or a token name, so it holds whatever syntax the theme emits.
 *
 * ## Ecoconception R1
 *
 * These cells render **no `<img>` at all** — an attachment shows its filename as a link to the
 * already-signed URL. AppSchema declares no attachment thumbnail, and a config carrying
 * `generateThumbnail` FAILS `sovrium validate` (which decodes with `onExcessProperty: 'error'`).
 *
 * ## What the island receives
 *
 * The field's declared properties (`rating.max`, `rating.style`, `progress.color`,
 * `barcode.format`, `duration.displayFormat`) travel to the island in `dataTableFieldMeta`
 * (`type-specific-props-builder.ts`), and the cells are drawn from them.
 *
 * ## `duration` is stored in SECONDS
 *
 * The schema (`default` → "in seconds"), the SQL mapping (`INTERVAL` → SQLite `INTEGER`, "durations
 * are stored as a count of seconds") and the published docs all say seconds, and `formatDuration`
 * (`src/domain/models/app/tables/display-formatter-service.ts`) must read a numeric value so. Two
 * data points below pin the unit: if the value were read as minutes, 3600 would render `60:00` and
 * 5400 would render `90:00:00`.
 *
 * Assertions read RENDERED VALUES and COMPUTED STYLES, never class names — a
 * class-name assertion passes against a stylesheet that never applies.
 *
 * Single-dialect (postgres default): cell rendering is a client-side concern.
 * The one dialect-sensitive item, `duration`, is called out above.
 */

// ---------------------------------------------------------------------------
// Style helpers — resolved in-page, so they report what the user actually sees.
// ---------------------------------------------------------------------------

interface ResolvedPaint {
  readonly background: readonly [number, number, number]
  readonly foreground: readonly [number, number, number]
  /** `max(r,g,b) - min(r,g,b)` of the background — 0 for any true neutral. */
  readonly backgroundChroma: number
  /** `max(r,g,b) - min(r,g,b)` of the foreground — 0 for any true neutral. */
  readonly foregroundChroma: number
}

/** Channel spread of an sRGB triple — 0 for any true neutral, high for a hue. */
const chromaOf = (rgb: readonly [number, number, number]): number =>
  Math.max(...rgb) - Math.min(...rgb)

/**
 * Resolve one element's painted background and foreground to true sRGB, plus the
 * chroma of each.
 *
 * Colour resolution goes through a 1x1 canvas rather than a regex: the design
 * system emits `oklch(...)`, whose three components a naive `rgb()` regex would
 * read as r/g/b and silently report a bogus result. Letting the browser convert
 * keeps the assertion honest whatever syntax the implementation emits.
 *
 * The canvas work is written inline rather than as a nested helper so the browser
 * callback declares no functions of its own, and the chroma arithmetic happens
 * back in Node where a shared top-level helper is the natural home.
 */
const readPaint = async (target: Locator): Promise<ResolvedPaint> => {
  const [background, foreground] = await target.evaluate((el: Element) => {
    const style = window.getComputedStyle(el)
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    const black: [number, number, number] = [0, 0, 0]
    if (!ctx) return [black, black] as const

    // Clear between reads so a colour carrying alpha composites over nothing
    // rather than over the previous sample.
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000000'
    ctx.fillStyle = style.backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    const bg = ctx.getImageData(0, 0, 1, 1).data

    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000000'
    ctx.fillStyle = style.color
    ctx.fillRect(0, 0, 1, 1)
    const fg = ctx.getImageData(0, 0, 1, 1).data

    return [
      [bg[0] ?? 0, bg[1] ?? 0, bg[2] ?? 0] as [number, number, number],
      [fg[0] ?? 0, fg[1] ?? 0, fg[2] ?? 0] as [number, number, number],
    ] as const
  })

  return {
    background,
    foreground,
    backgroundChroma: chromaOf(background),
    foregroundChroma: chromaOf(foreground),
  }
}

/** `#RRGGBB` → the `[r, g, b]` triple the browser computes for it. */

/** The primary colour role, `--color-*` theme variable first and the shadcn variable as fallback. */
const PRIMARY_ROLE = ['--color-primary', '--primary'] as const
const rgbOf = (hex: string): readonly [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

// ---------------------------------------------------------------------------
// Fixture — one row per interesting state.
// ---------------------------------------------------------------------------

const DECLARED_BAR_COLOR = '#16A34A'
const DECLARED_SWATCH = '#3B82F6'

const cellRenderersApp = {
  name: 'data-table-cell-renderers-app',
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'quality_rating', type: 'rating', max: 5, style: 'stars' },
        // Author DECLARED a bar colour → record data, paint it.
        { name: 'stock_level', type: 'progress', color: DECLARED_BAR_COLOR },
        // Author declared NO colour → the theme's primary role.
        { name: 'completion', type: 'progress' },
        { name: 'swatch', type: 'color' },
        { name: 'barcode', type: 'barcode', format: 'EAN-13' },
        { name: 'lead_time', type: 'duration', displayFormat: 'h:mm' },
        { name: 'build_time', type: 'duration', displayFormat: 'h:mm:ss' },
        { name: 'billable_time', type: 'duration', displayFormat: 'decimal' },
        { name: 'discontinued', type: 'checkbox' },
        { name: 'photo', type: 'single-attachment' },
        { name: 'gallery', type: 'multiple-attachments' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'products',
      name: 'products',
      path: '/products',
      meta: { lang: 'en-US', title: 'Products', description: 'Product catalogue' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'products' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'quality_rating', label: 'Quality' },
            { field: 'stock_level', label: 'Stock level' },
            { field: 'completion', label: 'Completion' },
            { field: 'swatch', label: 'Swatch' },
            { field: 'barcode', label: 'Barcode' },
            { field: 'lead_time', label: 'Lead time' },
            { field: 'build_time', label: 'Build time' },
            { field: 'billable_time', label: 'Billable' },
            // Deliberately NO `format: check-cross` — the field type alone must produce a boolean
            // affordance.
            { field: 'discontinued', label: 'Discontinued' },
            { field: 'photo', label: 'Photo' },
            { field: 'gallery', label: 'Gallery' },
          ],
        },
      ],
    },
  ],
} as const

const PRODUCT_ROWS = [
  `INSERT INTO products
     (name, quality_rating, stock_level, completion, swatch, barcode,
      lead_time, build_time, billable_time, discontinued, photo, gallery)
   VALUES
     ('WIDGET-1', 3, 72, 40, '${DECLARED_SWATCH}', '4010000000000',
      '3600', '5400', '5400',
      false, 'products/widget-front.png',
      '["products/gal-a.png","products/gal-b.png","products/gal-c.png"]'::jsonb)`,
  `INSERT INTO products
     (name, quality_rating, stock_level, completion, swatch, barcode,
      lead_time, build_time, billable_time, discontinued, photo, gallery)
   VALUES
     ('WIDGET-2', 5, 100, 0, '#DC2626', '4020000000001',
      '0', '0', '0',
      true, NULL, '[]'::jsonb)`,
]

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/products')
  await expect(page.getByRole('table')).toBeVisible()
  // Cells are painted by a hydrated island; wait for the last row so the client
  // renderer has definitely replaced the SSR skeleton before styles are read.
  await expect(page.getByRole('row').filter({ hasText: 'WIDGET-2' })).toBeVisible()
}

/** The row for one product, by its name cell. */
const rowFor = (page: Page, name: string): Locator =>
  page.getByRole('row').filter({ hasText: name })

/** One field's cell within a row. */
const cellFor = (page: Page, name: string, field: string): Locator =>
  rowFor(page, name).locator(`[data-field="${field}"]`)

// ============================================================================
// RELATIONAL / TEMPORAL / RICH-TEXT CELLS
//
// A second fixture, deliberately separate from `cellRenderersApp`: relationships need related
// tables, and folding them into the products grid would rewrite the data the ten specs above assert
// against.
//
// The grid reads an editorial `posts` table: a title, an `author` relationship, a publication
// `datetime` and a rich-text `body`.
//
// `Author` is `{ type: 'relationship', relatedTable: 'authors', displayField: 'name' }`: the
// read-only cell honours `displayField` as the inline picker does, so an author who sees it work in
// one place finds it in the other.
//
// `datetime` and `created-at` are drawn as a date a reader reads, never as a raw ISO instant, in
// the zone `fieldMeta.edit.timeZone` names, so the editor and the cell agree on it.
//
// `rich-text` is a plain-text preview with the markup stripped. A grid row is a dense single-line
// surface, so the full editor stays out of the cell (`US-…-CELL-EDITORS`) and the display side
// follows it. A stored body is author content, and a cell draws no HTML from it.
// ============================================================================

/** A body that is only interesting if the renderer strips rather than escapes. */
const RICH_BODY =
  '<p>Real <strong>bold</strong> paragraph.</p><script>alert(1)</script><p onclick="x()">attr</p>'

/** A mid-day UTC instant, so the rendered calendar date is offset-stable. */
const PUBLISHED_AT = '2026-03-14T12:00:00Z'

const relationalApp = {
  name: 'data-table-relational-cells-app',
  tables: [
    {
      name: 'authors',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'tags',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        // Declares a display column → the cell must resolve it.
        {
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        // Declares NO display column → the cell must NOT invent one.
        {
          name: 'editor',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
        },
        {
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
          displayField: 'name',
          allowMultiple: true,
        },
        { name: 'published_at', type: 'datetime' },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'posts',
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-US', title: 'Posts', description: 'Editorial desk' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'author', label: 'Author' },
            { field: 'editor', label: 'Editor' },
            { field: 'tags', label: 'Tags' },
            { field: 'published_at', label: 'Published' },
            { field: 'body', label: 'Body' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Three cardinalities on purpose: POST-MANY links two tags, POST-ONE links one,
 * POST-NONE links none and leaves every relationship and the datetime NULL. A
 * renderer that only ever sees one populated relation passes on all three of the
 * wrong reasons.
 */
const POST_ROWS = [
  "INSERT INTO authors (name) VALUES ('Mireille Baptiste'), ('Tomás Okonkwo')",
  "INSERT INTO tags (name) VALUES ('Self-hosting'), ('Engineering')",
  `INSERT INTO posts (title, author, editor, published_at, body)
     VALUES ('POST-MANY', 1, 2, '${PUBLISHED_AT}', '${RICH_BODY.replace(/'/g, "''")}')`,
  `INSERT INTO posts (title, author, editor, published_at, body)
     VALUES ('POST-ONE', 2, NULL, '${PUBLISHED_AT}', '')`,
  `INSERT INTO posts (title, author, editor, published_at, body)
     VALUES ('POST-NONE', NULL, NULL, NULL, '')`,
  'INSERT INTO posts_tags (post_id, tag_id) VALUES (1, 1), (1, 2), (2, 1)',
]

const postsGridReady = async (page: Page): Promise<void> => {
  await page.goto('/posts')
  await expect(page.getByRole('table')).toBeVisible()
  // Last row in, so the hydrated island has definitely replaced the skeleton.
  await expect(page.getByRole('row').filter({ hasText: 'POST-NONE' })).toBeVisible()
}

/** The ISO shape these cells must not emit: `2026-03-14T12:00:00.000Z`. */
const RAW_ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

// ============================================================================
// A COLUMN THAT NAMES ITS OWN LABEL — `columns[].displayField`
//
// A table may be written without a `displayField`: its grid then reads `30` where the reader
// expects `Zoom`. CELLRENDER-013 pins that an undeclared label is never guessed; these specs cover
// the explicit lever a page owns — a grid column naming the field of the related table it shows.
// The label reaches the browser through the records list (`?labels=channel:name`), so it obeys the
// same field permissions as a declared one.
//
// Channel ids are 30/31 on purpose: a key that reads like a plausible label
// ("1") would let a renderer that prints the key pass an assertion on text.
// ============================================================================

const FULL_READ = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const correspondencesApp = {
  name: 'data-table-column-display-field-app',
  tables: [
    {
      name: 'channels',
      permissions: FULL_READ,
      fields: [{ name: 'name', type: 'single-line-text', required: true }],
    },
    {
      name: 'correspondances',
      permissions: FULL_READ,
      fields: [
        { name: 'subject', type: 'single-line-text', required: true },
        // NO displayField on the table: only the column below names one.
        {
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'correspondances',
      name: 'correspondances',
      path: '/correspondances',
      meta: { lang: 'en-US', title: 'Correspondances', description: 'Admissions desk' },
      components: [
        // The filter bar, composed above the grid on its channel. The channel
        // is filtered on its stored KEY, which is what CELLRENDER-017 reads.
        {
          type: 'filter-bar',
          publishes: { bindTo: 'correspondances' },
          fields: [{ name: 'channel', label: 'Channel', kind: 'number' }],
        },
        {
          type: 'table',
          dataSource: { table: 'correspondances', bindTo: 'correspondances', sharedFilter: {} },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'channel', label: 'Channel', displayField: 'name', editable: true },
          ],
        },
      ],
    },
  ],
} as const

const CORRESPONDENCE_ROWS = [
  "INSERT INTO channels (id, name) VALUES (30, 'Zoom'), (31, 'Téléphone')",
  "INSERT INTO correspondances (subject, channel) VALUES ('Entretien de motivation', 30), ('Relance dossier', 31)",
]

const correspondencesGridReady = async (page: Page): Promise<void> => {
  await page.goto('/correspondances')
  // An editable grid is announced as `grid`, not `table`: wait for the rows.
  await expect(page.getByRole('row').filter({ hasText: 'Relance dossier' })).toBeVisible()
}

/**
 * The same grid behind sign-in, with a second relationship column whose named
 * field only admins may read (CELLRENDER-018).
 */
const guardedCorrespondencesApp = {
  name: 'data-table-column-display-field-guarded-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'channels',
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'internal_code', read: ['admin'], write: ['admin'] }],
      },
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'internal_code', type: 'single-line-text' },
      ],
    },
    {
      name: 'correspondances',
      // `permissions.fields` takes the table off the built-in viewer defaults
      // (every column but `name`/`title` stripped), so the viewer reads both
      // keys and only the labels behind them are in question.
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'channel', read: 'authenticated' }],
      },
      fields: [
        { name: 'subject', type: 'single-line-text', required: true },
        {
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
        },
        {
          name: 'reply_channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'correspondances',
      name: 'correspondances',
      path: '/correspondances',
      meta: { lang: 'en-US', title: 'Correspondances', description: 'Admissions desk' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'correspondances' },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'channel', label: 'Channel', displayField: 'name' },
            { field: 'reply_channel', label: 'Reply channel', displayField: 'internal_code' },
          ],
        },
      ],
    },
  ],
} as const

const GUARDED_CORRESPONDENCE_ROWS = [
  "INSERT INTO channels (id, name, internal_code) VALUES (30, 'Zoom', 'ZM-INT'), (31, 'Téléphone', 'TEL-INT')",
  "INSERT INTO correspondances (subject, channel, reply_channel) VALUES ('Entretien de motivation', 30, 31)",
]

/** A config that names a column label the validator must refuse. */
const correspondencesWithColumns = (
  columns: readonly {
    readonly field: string
    readonly label: string
    readonly displayField?: string
  }[]
) => ({
  ...correspondencesApp,
  pages: [
    {
      ...correspondencesApp.pages[0],
      components: [{ type: 'table' as const, dataSource: { table: 'correspondances' }, columns }],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: field-type cell renderers', () => {
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-001: a rating cell renders one glyph per declared max, filled to the stored value, with a text equivalent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a rating field declaring max 5, holding 3
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the cell is a rating affordance carrying its own text equivalent — a screen reader
      // must not have to count glyphs.
      const rating = cellFor(page, 'WIDGET-1', 'quality_rating').getByRole('img', {
        name: '3 of 5',
      })
      await expect(rating).toBeVisible()

      // AND: exactly `max` glyphs are drawn, of which `value` are filled, so the
      // score is legible without reading the label.
      await expect(rating.locator('[data-rating-glyph]')).toHaveCount(5)
      await expect(rating.locator('[data-rating-glyph][data-filled="true"]')).toHaveCount(3)

      // AND: a different stored value moves the fill, proving the glyphs track the
      // record rather than being a fixed decoration.
      const full = cellFor(page, 'WIDGET-2', 'quality_rating').getByRole('img', {
        name: '5 of 5',
      })
      await expect(full.locator('[data-rating-glyph][data-filled="true"]')).toHaveCount(5)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-002: filled and unfilled rating glyphs read differently, so the score is legible without counting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a rating field declaring max 5, holding 3 — whose schema has `max`
      // and `style`, but no `color`
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the filled glyphs are marked filled and the rest unfilled, so the
      // state is machine-readable as well as visible.
      const cell = cellFor(page, 'WIDGET-1', 'quality_rating')
      const filled = cell.locator('[data-rating-glyph][data-filled="true"]').first()
      const empty = cell.locator('[data-rating-glyph][data-filled="false"]').first()
      await expect(filled).toBeVisible()
      await expect(empty).toBeVisible()

      // AND: a filled glyph and an unfilled one are painted differently — by
      // glyph or by colour — so a reader tells 3 of 5 from 5 of 5 at a glance.
      // No hue is prescribed: the theme decides the paint, the spec only pins
      // that the two states are distinguishable.
      const filledPaint = await readPaint(filled)
      const emptyPaint = await readPaint(empty)
      const filledGlyph = await filled.textContent()
      const emptyGlyph = await empty.textContent()
      const paintDiffers = filledPaint.foreground.some(
        (channel, index) => channel !== emptyPaint.foreground[index]
      )
      expect(
        paintDiffers || filledGlyph !== emptyGlyph,
        'filled and unfilled glyphs must differ in glyph or in paint'
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-003: a progress cell renders a bar whose fill width tracks the stored percentage, with an accessible readout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a progress field holding 72
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the cell exposes a real progressbar with its value and bounds, not a bare number.
      const bar = cellFor(page, 'WIDGET-1', 'stock_level').getByRole('progressbar')
      await expect(bar).toHaveAttribute('aria-valuenow', '72')
      await expect(bar).toHaveAttribute('aria-valuemin', '0')
      await expect(bar).toHaveAttribute('aria-valuemax', '100')

      // AND: the painted fill is proportional to the value. Measured from the two
      // boxes so the assertion survives whether width is set as a percentage, a
      // transform or a grid fraction.
      const ratio = await bar.evaluate((el: Element) => {
        const fill = el.querySelector('[data-progress-fill]')
        if (!fill) throw new Error('progressbar renders no [data-progress-fill] element')
        return fill.getBoundingClientRect().width / el.getBoundingClientRect().width
      })
      expect(ratio).toBeGreaterThan(0.68)
      expect(ratio).toBeLessThan(0.76)

      // AND: a zero value still renders the track, so an empty bar is visibly
      // "0%" rather than an empty cell.
      const zeroBar = cellFor(page, 'WIDGET-2', 'completion').getByRole('progressbar')
      await expect(zeroBar).toHaveAttribute('aria-valuenow', '0')
      await expect(zeroBar).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-004: a progress bar paints the colour its field declares, and stays neutral when none is declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two progress fields — one declaring `color`, one declaring none
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the declared hex is painted verbatim. The author chose this hue in
      // config to describe their own data, so it is record data.
      const declared = cellFor(page, 'WIDGET-1', 'stock_level').locator('[data-progress-fill]')
      const declaredPaint = await readPaint(declared)
      expect(declaredPaint.background).toEqual(rgbOf(DECLARED_BAR_COLOR))

      // AND: the field that declared nothing is NOT painted with a hue of the platform's choosing:
      // it keeps the theme's primary role, as shadcn/ui's Progress does by default.
      const undeclared = cellFor(page, 'WIDGET-1', 'completion').locator('[data-progress-fill]')
      await expectTokenBound(undeclared, 'background-color', PRIMARY_ROLE, {
        message: 'a progress bar with no declared colour fills with the primary role',
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-005: a color cell paints the stored hex as a swatch and keeps the code readable beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a color field holding #3B82F6
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the stored value is painted. A `color` field's value IS a colour the author's record
      // declares — the least ambiguous record-data case in the catalogue — so it is painted without
      // qualification.
      const swatch = cellFor(page, 'WIDGET-1', 'swatch').locator('[data-color-swatch]')
      const paint = await readPaint(swatch)
      expect(paint.background).toEqual(rgbOf(DECLARED_SWATCH))

      // AND: the swatch carries a border, so a white or near-white value stays
      // delimited against a white surface instead of vanishing.
      const borderWidth = await swatch.evaluate(
        (el: Element) => parseFloat(window.getComputedStyle(el).borderTopWidth) || 0
      )
      expect(borderWidth).toBeGreaterThan(0)

      // AND: the hex stays legible as text — the value is the datum, and painting
      // it must not cost the ability to read or copy it.
      await expect(cellFor(page, 'WIDGET-1', 'swatch')).toContainText(DECLARED_SWATCH)

      // AND: a different stored value paints differently, proving the swatch reads
      // the record rather than a fixed default.
      const other = cellFor(page, 'WIDGET-2', 'swatch').locator('[data-color-swatch]')
      expect((await readPaint(other)).background).toEqual(rgbOf('#DC2626'))
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-006: a barcode cell renders every digit of its code, readable and unclipped, and names its symbology',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a barcode field declaring EAN-13, holding a 13-digit code
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the code renders complete — all thirteen digits, in order, nothing elided or
      // reformatted. The face is the theme's (ADR-045), so no font family is prescribed.
      const cell = cellFor(page, 'WIDGET-1', 'barcode')
      const code = cell.locator('[data-barcode]')
      await expect(code).toHaveText('4010000000000')

      // AND: the digits are actually readable — the code's painted box sits
      // inside its cell, so no digit is clipped by the column.
      const fits = await code.evaluate((el: Element) => {
        const box = el.getBoundingClientRect()
        const host = el.closest('td')?.getBoundingClientRect()
        if (!host) throw new Error('barcode renders outside a table cell')
        return box.width > 0 && box.left >= host.left - 1 && box.right <= host.right + 1
      })
      expect(fits, 'the barcode digits must fit inside their cell').toBe(true)

      // AND: the declared symbology is exposed, so a reader can tell an EAN-13
      // from a UPC-A without opening the config.
      await expect(code).toHaveAttribute('data-barcode-format', 'EAN-13')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-007: a duration cell honours its declared displayFormat, reading the stored value as seconds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three duration fields declaring the three display presets, holding
      // 3600 s (one hour) and 5400 s (an hour and a half)
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: each preset formats its own way.
      await expect(cellFor(page, 'WIDGET-1', 'lead_time')).toHaveText('1:00')
      await expect(cellFor(page, 'WIDGET-1', 'build_time')).toHaveText('1:30:00')
      await expect(cellFor(page, 'WIDGET-1', 'billable_time')).toHaveText('1.5')

      // The three expectations above pin the UNIT as well as the format: read as minutes, 3600
      // would render `60:00`, 5400 would render `90:00:00` and `90.0`. No negative assertion is
      // needed to say so, and one would pass vacuously on Postgres, where the raw value never looks
      // like minutes in the first place.

      // AND: a zero duration formats rather than collapsing to an empty cell.
      await expect(cellFor(page, 'WIDGET-2', 'lead_time')).toHaveText('0:00')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-008: a checkbox cell renders a boolean affordance from its field type alone, without needing format: check-cross',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a checkbox column declaring NO `format`
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: false renders as a negative affordance carrying its own accessible name, never the
      // word `false`.
      const falsy = cellFor(page, 'WIDGET-1', 'discontinued').getByRole('img', { name: 'No' })
      await expect(falsy).toBeVisible()
      await expect(falsy).toHaveText('✗')

      // AND: true renders as the positive one, so the two are distinguishable by
      // glyph and by name.
      const truthy = cellFor(page, 'WIDGET-2', 'discontinued').getByRole('img', { name: 'Yes' })
      await expect(truthy).toBeVisible()
      await expect(truthy).toHaveText('✓')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-009: a single-attachment cell links the file by name rather than printing its storage key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-attachment field holding the key `products/widget-front.png`
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the cell shows the file's NAME and links to the URL the records API already signed,
      // never the raw key, path and all.
      const link = cellFor(page, 'WIDGET-1', 'photo').getByRole('link', {
        name: 'widget-front.png',
      })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /widget-front\.png/)

      // AND: no image is fetched: AppSchema declares no attachment thumbnail (ecoconception R1).
      await expect(cellFor(page, 'WIDGET-1', 'photo').locator('img')).toHaveCount(0)

      // AND: an empty attachment renders the same placeholder every other empty
      // cell uses, rather than a broken link.
      await expect(cellFor(page, 'WIDGET-2', 'photo')).toHaveText('—')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-010: a multiple-attachments cell lists one named link per file instead of a stringified blob',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a multiple-attachments field holding three keys
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: each file gets its own named link, in stored order. Asserting the derived LIST rather
      // than a count states the expected value positively and fails with a readable diff when the
      // order or the naming is wrong.
      const links = cellFor(page, 'WIDGET-1', 'gallery').getByRole('link')
      await expect(links).toHaveText(['gal-a.png', 'gal-b.png', 'gal-c.png'])

      // AND: no thumbnails here either.
      await expect(cellFor(page, 'WIDGET-1', 'gallery').locator('img')).toHaveCount(0)

      // AND: an empty array renders the shared empty placeholder, not `[]`.
      await expect(cellFor(page, 'WIDGET-2', 'gallery')).toHaveText('—')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-011: a to-one relationship cell shows the related record through its declared displayField, never the foreign key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an `author` relationship declaring `displayField: 'name'`
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)

      // WHEN: the grid renders
      await postsGridReady(page)

      // THEN: the cell reads the person's name — the value the config asked for
      await expect(cellFor(page, 'POST-MANY', 'author')).toHaveText('Mireille Baptiste')
      // AND: a second row resolves independently, so the label is a per-row lookup and not a single
      // value smeared down the column
      await expect(cellFor(page, 'POST-ONE', 'author')).toHaveText('Tomás Okonkwo')

      // AND: the bare foreign key is nowhere in the cell. Asserting the name alone would pass on a
      // cell rendering "Mireille Baptiste (1)".
      await expect(cellFor(page, 'POST-MANY', 'author')).not.toContainText('1')

      // AND: an unset relationship renders the grid's shared empty placeholder
      // rather than a stringified null. `—` and not `''`: every read-only cell
      // in this grid renders absence through the one `EMPTY_VALUE` in
      // `cell-empty.tsx`, which -009 and -010 above already pin. A truly empty
      // `<td>` is indistinguishable from a cell that failed to render, which is
      // the reason that placeholder exists at all.
      const none = cellFor(page, 'POST-NONE', 'author')
      await expect(none).toHaveText('—')
      await expect(none).not.toContainText('null')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-012: a to-many relationship cell renders one labelled pill per linked record, and none when nothing is linked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a many-to-many `tags` relationship declaring `displayField: 'name'`,
      // over rows linking two tags, one tag, and none
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)

      // WHEN: the grid renders
      await postsGridReady(page)

      // THEN: the two-link row renders two pills, each carrying a tag's name
      const many = cellFor(page, 'POST-MANY', 'tags').locator('[data-linked-record]')
      await expect(many).toHaveCount(2)
      await expect(many).toHaveText(['Self-hosting', 'Engineering'])

      // AND: the one-link row renders exactly one. Cardinality is asserted
      // separately from content because a renderer that joins every related row
      // into a single pill would still contain the right text.
      const one = cellFor(page, 'POST-ONE', 'tags').locator('[data-linked-record]')
      await expect(one).toHaveCount(1)
      await expect(one).toHaveText(['Self-hosting'])

      // AND: the unlinked row renders no pill at all — not an empty one
      await expect(cellFor(page, 'POST-NONE', 'tags').locator('[data-linked-record]')).toHaveCount(
        0
      )
      await expect(cellFor(page, 'POST-NONE', 'tags')).not.toContainText('Self-hosting')
    }
  )

  // A grid row is one line (DEC-1689): the chips of a to-many cell never grow it.
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-032: a to-many relationship cell holding more records than its column fits keeps one line — the chips that fit, then a « +N » chip counting the rest and naming them — and its row keeps the grid’s row height',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the editorial grid, and one more post linking eight tags, far
      // more than a tags column is wide
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)
      const wideTags = [
        'Infrastructure',
        'Product design',
        'Accessibility',
        'Documentation',
        'Release notes',
        'Security',
      ]
      await executeQuery(
        `INSERT INTO tags (name) VALUES ${wideTags.map((name) => `('${name}')`).join(', ')}`
      )
      await executeQuery("INSERT INTO posts (title) VALUES ('POST-WIDE')")
      await executeQuery(
        'INSERT INTO posts_tags (post_id, tag_id) VALUES (4, 1), (4, 2), (4, 3), (4, 4), (4, 5), (4, 6), (4, 7), (4, 8)'
      )
      await page.setViewportSize({ width: 1280, height: 800 })

      // WHEN: the grid renders
      await postsGridReady(page)
      const wide = cellFor(page, 'POST-WIDE', 'tags')
      await expect(wide).toBeVisible()

      // THEN: the chips it shows sit on one line, inside the cell
      const shown = await wide.locator('[data-linked-record]').evaluateAll((chips) =>
        chips
          .map((chip) => chip.getBoundingClientRect())
          .filter((box) => box.width > 0 && box.height > 0)
          .map((box) => Math.round(box.top))
      )
      expect(shown.length, 'the cell shows no chip at all').toBeGreaterThan(0)
      expect(new Set(shown).size, 'the chips wrap onto a second line').toBe(1)

      // AND: one « +N » chip counts the linked records it does not show
      const more = wide.locator('[data-linked-more]')
      await expect(more).toHaveCount(1)
      await expect(more).toHaveText(`+${8 - shown.length}`)
      const cellBox = await wide.boundingBox()
      const moreBox = await more.boundingBox()
      expect(
        (moreBox?.x ?? 0) + (moreBox?.width ?? 0),
        'the +N chip is cut off by the cell'
      ).toBeLessThanOrEqual((cellBox?.x ?? 0) + (cellBox?.width ?? 0) + 1)

      // AND: it names them, for a reader who cannot see the rest of the line
      await expect(more).toHaveAccessibleName(/Security/)

      // AND: the row is no taller than a row holding a single chip
      const wideRow = await rowFor(page, 'POST-WIDE').boundingBox()
      const oneRow = await rowFor(page, 'POST-ONE').boundingBox()
      expect(wideRow?.height ?? 0).toBeLessThanOrEqual((oneRow?.height ?? 0) + 1)

      // AND: a cell whose chips all fit draws no « +N »
      await expect(cellFor(page, 'POST-ONE', 'tags').locator('[data-linked-more]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-013: a relationship declaring no displayField keeps showing the identifier rather than guessing a label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `editor` points at the same `authors` table as `author` but
      // declares NO `displayField`
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)

      // WHEN: the grid renders
      await postsGridReady(page)

      // THEN: the identifier stands. This is a guard, not a gap: resolving a
      // label the author never asked for would mean picking a column by
      // convention, and the sibling `author` column proves the resolution path
      // exists and is gated on the declaration rather than on the field type.
      await expect(cellFor(page, 'POST-MANY', 'editor')).toHaveText('2')
      await expect(cellFor(page, 'POST-MANY', 'editor')).not.toContainText('Tomás Okonkwo')

      // AND: the declared column on the same row still resolves, so the two
      // behaviours are distinguished by config within a single render
      await expect(cellFor(page, 'POST-MANY', 'author')).toHaveText('Mireille Baptiste')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-014: a datetime cell renders a human-readable instant, not a raw ISO string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a `published_at` datetime holding a mid-day UTC instant
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)

      // WHEN: the grid renders
      await postsGridReady(page)

      // THEN: the machine encoding is gone from the cell
      const published = cellFor(page, 'POST-MANY', 'published_at')
      await expect(published).not.toHaveText(RAW_ISO)

      // AND: what replaced it still identifies the same day. Asserting only the absence of the ISO
      // shape would pass on an empty cell, and losing the value would be worse than showing it
      // badly.
      await expect(published).toContainText('2026')
      await expect(published).toContainText(/mar|14/i)

      // AND: an unset datetime renders the grid's shared empty placeholder
      // rather than "Invalid Date" — the classic failure of a formatter dropped
      // in without a null guard. `—` for the same reason as -011: absence has
      // one spelling across every cell in this grid.
      const missing = cellFor(page, 'POST-NONE', 'published_at')
      await expect(missing).toHaveText('—')
      await expect(missing).not.toContainText(/invalid|nan/i)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-015: a rich-text cell previews the prose with its markup stripped, never escaped and never executed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a `body` rich-text column holding markup, an inline handler and a
      // script tag — the payload the records API ships verbatim
      await startServerWithSchema(relationalApp)
      await executeQuery(POST_ROWS)

      // WHEN: the grid renders
      await postsGridReady(page)
      const body = cellFor(page, 'POST-MANY', 'body')

      // THEN: the prose is legible as prose
      await expect(body).toContainText('Real bold paragraph.')

      // AND: no tag survives as literal text: the reader never sees `<p>` or `<strong>` spelled out
      // in the cell.
      await expect(body).not.toContainText('<p>')
      await expect(body).not.toContainText('<strong>')

      // AND: the markup was STRIPPED, not rendered. A grid cell is a single-line surface; admitting
      // block elements would break row geometry.
      await expect(body.locator('strong')).toHaveCount(0)
      await expect(body.locator('p')).toHaveCount(0)

      // AND: the script neither renders as text nor reaches the DOM. Both
      // channels are checked because "escaped into the cell" and "injected into
      // the page" are different failures with different fixes.
      await expect(body).not.toContainText('alert(1)')
      await expect(body.locator('script')).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized pass over the same grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-REGRESSION: every field type without a registry entry renders a purpose-built cell — rated, barred, swatched, formatted, named — with colour admitted only where the author declared it',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedUser,
      request,
    }) => {
      await startServerWithSchema(cellRenderersApp)
      await executeQuery(PRODUCT_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-001: rating renders max glyphs filled to value', async () => {
        const rating = cellFor(page, 'WIDGET-1', 'quality_rating').getByRole('img', {
          name: '3 of 5',
        })
        await expect(rating.locator('[data-rating-glyph]')).toHaveCount(5)
        await expect(rating.locator('[data-rating-glyph][data-filled="true"]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-002: filled and unfilled rating glyphs read differently', async () => {
        const cell = cellFor(page, 'WIDGET-1', 'quality_rating')
        const filled = cell.locator('[data-rating-glyph][data-filled="true"]').first()
        const empty = cell.locator('[data-rating-glyph][data-filled="false"]').first()
        const filledPaint = await readPaint(filled)
        const emptyPaint = await readPaint(empty)
        const paintDiffers = filledPaint.foreground.some(
          (channel, index) => channel !== emptyPaint.foreground[index]
        )
        expect(paintDiffers || (await filled.textContent()) !== (await empty.textContent())).toBe(
          true
        )
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-003: progress bar geometry tracks the value', async () => {
        const bar = cellFor(page, 'WIDGET-1', 'stock_level').getByRole('progressbar')
        await expect(bar).toHaveAttribute('aria-valuenow', '72')
        const ratio = await bar.evaluate((el: Element) => {
          const fill = el.querySelector('[data-progress-fill]')
          if (!fill) throw new Error('progressbar renders no [data-progress-fill] element')
          return fill.getBoundingClientRect().width / el.getBoundingClientRect().width
        })
        expect(ratio).toBeGreaterThan(0.68)
        expect(ratio).toBeLessThan(0.76)
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-004: declared bar colour paints, undeclared stays neutral', async () => {
        const declared = cellFor(page, 'WIDGET-1', 'stock_level').locator('[data-progress-fill]')
        expect((await readPaint(declared)).background).toEqual(rgbOf(DECLARED_BAR_COLOR))
        const undeclared = cellFor(page, 'WIDGET-1', 'completion').locator('[data-progress-fill]')
        await expectTokenBound(undeclared, 'background-color', PRIMARY_ROLE)
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-005: color swatch paints the stored hex', async () => {
        const swatch = cellFor(page, 'WIDGET-1', 'swatch').locator('[data-color-swatch]')
        expect((await readPaint(swatch)).background).toEqual(rgbOf(DECLARED_SWATCH))
        await expect(cellFor(page, 'WIDGET-1', 'swatch')).toContainText(DECLARED_SWATCH)
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-006: barcode renders every digit unclipped with its symbology', async () => {
        const code = cellFor(page, 'WIDGET-1', 'barcode').locator('[data-barcode]')
        await expect(code).toHaveText('4010000000000')
        const fits = await code.evaluate((el: Element) => {
          const box = el.getBoundingClientRect()
          const host = el.closest('td')?.getBoundingClientRect()
          if (!host) throw new Error('barcode renders outside a table cell')
          return box.width > 0 && box.left >= host.left - 1 && box.right <= host.right + 1
        })
        expect(fits).toBe(true)
        await expect(code).toHaveAttribute('data-barcode-format', 'EAN-13')
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-007: duration honours displayFormat in seconds', async () => {
        await expect(cellFor(page, 'WIDGET-1', 'lead_time')).toHaveText('1:00')
        await expect(cellFor(page, 'WIDGET-1', 'build_time')).toHaveText('1:30:00')
        await expect(cellFor(page, 'WIDGET-1', 'billable_time')).toHaveText('1.5')
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-008: checkbox renders a boolean affordance unaided', async () => {
        await expect(
          cellFor(page, 'WIDGET-1', 'discontinued').getByRole('img', { name: 'No' })
        ).toHaveText('✗')
        await expect(
          cellFor(page, 'WIDGET-2', 'discontinued').getByRole('img', { name: 'Yes' })
        ).toHaveText('✓')
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-009: single attachment links by filename', async () => {
        await expect(
          cellFor(page, 'WIDGET-1', 'photo').getByRole('link', { name: 'widget-front.png' })
        ).toBeVisible()
        await expect(cellFor(page, 'WIDGET-2', 'photo')).toHaveText('—')
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-010: multiple attachments list one link per file', async () => {
        await expect(cellFor(page, 'WIDGET-1', 'gallery').getByRole('link')).toHaveText([
          'gal-a.png',
          'gal-b.png',
          'gal-c.png',
        ])
      })

      {
        await test.step('APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-2: an editorial grid reads as prose — people by name, tags as pills, instants as dates, and bodies as stripped previews', async () => {
          await startServerWithSchema(relationalApp, { freshDatabase: true })
          await executeQuery(POST_ROWS)
          await postsGridReady(page)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-011: a to-one relationship cell shows the related record through its declared displayField, never the foreign key', async () => {
          await expect(cellFor(page, 'POST-MANY', 'author')).toHaveText('Mireille Baptiste')
          await expect(cellFor(page, 'POST-ONE', 'author')).toHaveText('Tomás Okonkwo')
          await expect(cellFor(page, 'POST-NONE', 'author')).toHaveText('—')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-012: a to-many relationship cell renders one labelled pill per linked record, and none when nothing is linked', async () => {
          await expect(
            cellFor(page, 'POST-MANY', 'tags').locator('[data-linked-record]')
          ).toHaveText(['Self-hosting', 'Engineering'])
          await expect(
            cellFor(page, 'POST-NONE', 'tags').locator('[data-linked-record]')
          ).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-013: a relationship declaring no displayField keeps showing the identifier rather than guessing a label', async () => {
          await expect(cellFor(page, 'POST-MANY', 'editor')).toHaveText('2')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-014: a datetime cell renders a human-readable instant, not a raw ISO string', async () => {
          await expect(cellFor(page, 'POST-MANY', 'published_at')).not.toHaveText(RAW_ISO)
          await expect(cellFor(page, 'POST-MANY', 'published_at')).toContainText('2026')
          await expect(cellFor(page, 'POST-NONE', 'published_at')).toHaveText('—')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-015: a rich-text cell previews the prose with its markup stripped, never escaped and never executed', async () => {
          const body = cellFor(page, 'POST-MANY', 'body')
          await expect(body).toContainText('Real bold paragraph.')
          await expect(body).not.toContainText('<strong>')
          await expect(body.locator('strong')).toHaveCount(0)
          await expect(body.locator('script')).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-032: a to-many cell holding more records than its column fits keeps one line, then a « +N » chip naming the rest, and its row keeps the grid’s row height', async () => {
          const wideTags = [
            'Infrastructure',
            'Product design',
            'Accessibility',
            'Documentation',
            'Release notes',
            'Security',
          ]
          await executeQuery(
            `INSERT INTO tags (name) VALUES ${wideTags.map((name) => `('${name}')`).join(', ')}`
          )
          await executeQuery("INSERT INTO posts (title) VALUES ('POST-WIDE')")
          await executeQuery(
            'INSERT INTO posts_tags (post_id, tag_id) VALUES (4, 1), (4, 2), (4, 3), (4, 4), (4, 5), (4, 6), (4, 7), (4, 8)'
          )
          await page.setViewportSize({ width: 1280, height: 800 })
          await postsGridReady(page)
          const wide = cellFor(page, 'POST-WIDE', 'tags')
          await expect(wide).toBeVisible()
          const shown = await wide.locator('[data-linked-record]').evaluateAll((chips) =>
            chips
              .map((chip) => chip.getBoundingClientRect())
              .filter((box) => box.width > 0 && box.height > 0)
              .map((box) => Math.round(box.top))
          )
          expect(shown.length).toBeGreaterThan(0)
          expect(new Set(shown).size).toBe(1)
          const more = wide.locator('[data-linked-more]')
          await expect(more).toHaveText(`+${8 - shown.length}`)
          await expect(more).toHaveAccessibleName(/Security/)
          const wideRow = await rowFor(page, 'POST-WIDE').boundingBox()
          const oneRow = await rowFor(page, 'POST-ONE').boundingBox()
          expect(wideRow?.height ?? 0).toBeLessThanOrEqual((oneRow?.height ?? 0) + 1)
          await expect(cellFor(page, 'POST-ONE', 'tags').locator('[data-linked-more]')).toHaveCount(
            0
          )
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-3: a registrar reads channels by name in a grid whose table declares none, and still filters and edits by key — APP-PAGES-DATATABLE-CELLRENDER-019: validation refuses a column displayField on a field that is not a relationship, or naming a field the related table lacks', async () => {
          await expect(
            startServerWithSchema(
              correspondencesWithColumns([
                { field: 'subject', label: 'Subject', displayField: 'name' },
                { field: 'channel', label: 'Channel' },
              ]),
              { freshDatabase: true }
            )
          ).rejects.toThrow(/displayField/)
        })

        await startServerWithSchema(correspondencesApp)
        await executeQuery(CORRESPONDENCE_ROWS)
        await correspondencesGridReady(page)

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-016: a grid column naming a displayField shows the related label even when the table declares none', async () => {
          await expect(
            rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]')
          ).toHaveText('Zoom')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-017: filtering a labelled column and picking a new value in it both still work on the stored key', async () => {
          await rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]').dblclick()
          await page.getByRole('combobox').fill('Télé')
          await page.getByRole('option', { name: 'Téléphone' }).click()
          await expect
            .poll(async () =>
              String(
                (
                  await executeQuery(
                    "SELECT channel FROM correspondances WHERE subject = 'Entretien de motivation'"
                  )
                ).channel
              )
            )
            .toBe('31')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-018: a column displayField the reader may not read keeps showing the key', async () => {
          // The earlier steps' rows share this step's ids; clear them before the
          // guarded app seeds its own.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(guardedCorrespondencesApp)
          await executeQuery(GUARDED_CORRESPONDENCE_ROWS)
          await createAuthenticatedViewer({ email: 'viewer@admissions.example' })
          await page.goto('/correspondances')
          const row = rowFor(page, 'Entretien de motivation')
          await expect(row.locator('[data-field="reply_channel"]')).toHaveText('31')
          await expect(row.locator('[data-field="channel"]')).toHaveText('Zoom')
        })
      }

      {
        const { user } =
          await test.step('APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-4: a reader scans a task grid by owner name', async () => {
            await startServerWithSchema(ownedTasksApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'jonas.weber@fernhill.example',
              name: 'Jonas Weber',
            })
            await executeQuery(
              `INSERT INTO tasks (title, owner) VALUES ('Plan the legacy cutover window', '${user.id}')`
            )

            return { user }
          })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-020: a user cell names the account', async () => {
          await page.goto('/tasks')
          const cell = page
            .getByRole('row')
            .filter({ hasText: 'Plan the legacy cutover window' })
            .locator('[data-field="owner"]')
          await expect(cell).toContainText('Jonas Weber')
          await expect(cell).toContainText('JW')
          await expect(cell).not.toContainText(user.id)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-5: an operator reads the activity log with each receipt by its name', async () => {
          await bootActivityGrid({
            request,
            startServerWithSchema,
            createAuthenticatedUser,
            freshDatabase: true,
          })
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-021: the receipt reads by its uploaded name', async () => {
          await page.goto('/activity')
          await expect(activityCell(page, 'receipt')).toHaveText('dinner-lyon.pdf')
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-6: a joiner reads a quotes grid where every text, signature and AI value reads as what it is', async () => {
          await startServerWithSchema(quotesCellsApp, { freshDatabase: true })
          await seedQuote(page, executeQuery)
          await quotesGridReady(page)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-022: the reference reads as text', async () => {
          await expect(quoteCell(page, 'reference')).toHaveText('Q-2026-014')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-024: the signature names its signer', async () => {
          await expect(quoteCell(page, 'client_signature')).toHaveText('Signed by Hélène Marchand')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-025: AI texts are clamped and marked, and only AI cells are marked', async () => {
          await expect(quoteCell(page, 'summary')).toContainText(QUOTE_SUMMARY)
          await expectOneAiMark(quoteCell(page, 'summary'))
          await expect(rowFor(page, 'Q-2026-014').locator('[data-ai-value]')).toHaveCount(
            AI_FIELDS.length
          )
          await expect(quoteCell(page, 'client_note').locator('[data-ai-value]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-026: the AI category is a pill', async () => {
          await expect(
            quoteCell(page, 'category').locator('[data-component-type="badge"]')
          ).toHaveText('Staircase')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-027: AI tags are one chip each', async () => {
          for (const tag of ['oak', 'walnut', 'ash']) {
            await expect(quoteCell(page, 'wood_tags').getByText(tag, { exact: true })).toHaveCount(
              1
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-028: the AI sentiment is its label', async () => {
          await expect(quoteCell(page, 'mood').locator('[data-component-type="badge"]')).toHaveText(
            'positive'
          )
          await expect(quoteCell(page, 'mood')).not.toContainText('[object Object]')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-029: the AI extraction is a JSON preview', async () => {
          const preview = (await quoteCell(page, 'site_details').innerText()).trim()
          await expect(quoteCell(page, 'extracted')).toContainText(preview)
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-030: a declared column draws the typed cell', async () => {
          const derivedRating = (await quoteCell(page, 'quality').innerHTML()).trim()
          await quotesGridReady(page, '/quotes-declared')
          expect((await quoteCell(page, 'quality').innerHTML()).trim()).toBe(derivedRating)
          await expect(quoteCell(page, 'confirmed')).not.toHaveText('true')
        })

        await test.step('APP-PAGES-DATATABLE-CELLRENDER-023: a long text shows the lines its row holds, never growing it, with the whole text in its title', async () => {
          await quotesGridReady(page)
          const holder = quoteCell(page, 'client_note').locator('[title]')
          await expect(holder).toHaveAttribute('title', QUOTE_NOTE)
          expect(await lineClampOf(holder)).toBe('1')
          const shortCell = (await quoteCell(page, 'client_note').boundingBox())?.height ?? 0
          expect(Math.round(shortCell)).toBeLessThanOrEqual(36)
          await quotesGridReady(page, '/quotes-tall')
          expect(await lineClampOf(quoteCell(page, 'client_note').locator('[title]'))).toBe('2')
          const tallCell = (await quoteCell(page, 'client_note').boundingBox())?.height ?? 0
          expect(Math.round(tallCell)).toBeLessThanOrEqual(56)
        })
      }

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-031: a one-to-many cell names every record pointing back, one chip each, and none when nothing points back', async () => {
        await startServerWithSchema(quoteVisitsGridApp, { freshDatabase: true })
        await executeQuery(QUOTE_VISIT_ROWS)
        await page.goto('/quotes')
        await expect(page.getByRole('row').filter({ hasText: 'DV-2026-0143' })).toBeVisible()
        const visited = cellFor(page, 'DV-2026-0142', 'site_visits')
        const chips = visited.locator('[data-linked-record]')
        await expect(chips).toHaveText(['Kitchen survey, 14 Oct', 'Worktop template, 22 Oct'])
        await expect(visited).not.toHaveText('—')
        await expect(
          cellFor(page, 'DV-2026-0143', 'site_visits').locator('[data-linked-record]')
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-CELLRENDER-033: a multi-select or array cell keeps its chips on one line, then a « +N » chip naming the rest, and its row keeps the grid’s row height', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await startServerWithSchema(catalogueApp, { freshDatabase: true })
        for (const product of CATALOGUE) {
          const created = await page.request.post('/api/tables/products/records', {
            data: product,
          })
          expect(created.status()).toBe(201)
        }
        await page.goto('/products')
        await expect(rowFor(page, 'HRB-CHA-100')).toBeVisible()
        const samplerCell = cellFor(page, 'TEA-SAMPLER', 'best_for')
        const sampler = await shownChips(samplerCell, BEST_FOR)
        expect(new Set(sampler.map((chip) => chip.top)).size).toBe(1)
        expect(sampler.length).toBeLessThan(8)
        const more = samplerCell.getByText(/^\+\d+$/)
        await expect(more).toHaveText(`+${String(8 - sampler.length)}`)
        await expect(more).toHaveAccessibleName(/Gift boxes/)
        const keywords = await shownChips(
          cellFor(page, 'TEA-SAMPLER', 'keywords'),
          CATALOGUE[1].keywords
        )
        expect(new Set(keywords.map((chip) => chip.top)).size).toBe(1)
        for (const sku of ['TEA-ASM-250', 'TEA-SAMPLER', 'HRB-CHA-100']) {
          const height = (await rowFor(page, sku).boundingBox())?.height ?? 0
          expect(Math.round(height)).toBe(36)
        }
        await expect(cellFor(page, 'HRB-CHA-100', 'best_for').getByText(/^\+\d+$/)).toHaveCount(0)
      })
    }
  )

  // ==========================================================================
  // columns[].displayField — the page names the label (CELLRENDER-016..019).
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-016: a grid column naming a displayField shows the related label even when the table declares none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `correspondances.channel` declares no displayField, and the
      // grid column over it names `displayField: name`
      await startServerWithSchema(correspondencesApp)
      await executeQuery(CORRESPONDENCE_ROWS)

      // WHEN: the grid renders
      await correspondencesGridReady(page)

      // THEN: the cell reads the channel's name, not its key
      const zoom = rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]')
      await expect(zoom).toHaveText('Zoom')
      await expect(zoom).not.toContainText('30')

      // AND: the second row resolves on its own, so the label is per row
      await expect(rowFor(page, 'Relance dossier').locator('[data-field="channel"]')).toHaveText(
        'Téléphone'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-017: filtering a labelled column and picking a new value in it both still work on the stored key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the labelled channel column, editable, over two correspondences
      await startServerWithSchema(correspondencesApp)
      await executeQuery(CORRESPONDENCE_ROWS)
      await correspondencesGridReady(page)

      // WHEN: the registrar filters the channel column on the key 30
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await pickFilterField(page, 'channel')
      await page.locator('[data-filter-operator-select]').last().selectOption('eq')
      await page.locator('[data-filter-value-input]').last().fill('30')
      await commitFilterRow(page)

      // THEN: only the row stored with channel 30 remains — and it still reads
      // as "Zoom", so the label rode along without replacing what is filtered on
      await expect(rowFor(page, 'Relance dossier')).toHaveCount(0)
      await expect(
        rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]')
      ).toHaveText('Zoom')

      // WHEN: the registrar opens the picker in that cell and searches by the
      // label the column names
      await rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]').dblclick()
      await page.getByRole('combobox').fill('Télé')
      await page.getByRole('option', { name: 'Téléphone' }).click()

      // THEN: the key is what is written — 31, not the word
      await expect
        .poll(async () =>
          String(
            (
              await executeQuery(
                "SELECT channel FROM correspondances WHERE subject = 'Entretien de motivation'"
              )
            ).channel
          )
        )
        .toBe('31')

      // AND: the cell shows the new label, not the key it stored. The row now
      // stores 31, so the `channel = 30` filter applied above rightly hides it;
      // the reload drops that session filter and shows the whole list again.
      await page.reload()
      await expect(
        rowFor(page, 'Entretien de motivation').locator('[data-field="channel"]')
      ).toHaveText('Téléphone')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-018: a column displayField the reader may not read keeps showing the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: `reply_channel` names `internal_code`, a column only admins may
      // read, and `channel` names `name`, which every reader may read
      await startServerWithSchema(guardedCorrespondencesApp)
      await executeQuery(GUARDED_CORRESPONDENCE_ROWS)

      // WHEN: a viewer opens the grid
      await createAuthenticatedViewer({ email: 'viewer@admissions.example' })
      await page.goto('/correspondances')
      const row = rowFor(page, 'Entretien de motivation')
      await expect(row).toBeVisible()

      // THEN: the guarded column keeps the key; naming a field in a page does
      // not widen what its reader may see
      await expect(row.locator('[data-field="reply_channel"]')).toHaveText('31')
      await expect(page.getByText('TEL-INT')).toHaveCount(0)

      // AND: the readable column on the same row still resolves, so the rule
      // is per field and not "no labels for viewers"
      await expect(row.locator('[data-field="channel"]')).toHaveText('Zoom')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-019: validation refuses a column displayField on a field that is not a relationship, or naming a field the related table lacks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a displayField on the plain-text `subject` column
      // WHEN: the config is validated
      // THEN: the app is refused, naming the column and why
      await expect(
        startServerWithSchema(
          correspondencesWithColumns([
            { field: 'subject', label: 'Subject', displayField: 'name' },
            { field: 'channel', label: 'Channel' },
          ])
        )
      ).rejects.toThrow(/displayField.*subject.*relationship|subject.*displayField.*relationship/s)

      // GIVEN: a displayField naming `nom`, which `channels` does not have
      // WHEN: the config is validated
      // THEN: the app is refused, naming the column, the field and the related
      // table — a silent fallback to the key would hide the typo until a
      // registrar noticed the ids
      await expect(
        startServerWithSchema(
          correspondencesWithColumns([
            { field: 'subject', label: 'Subject' },
            { field: 'channel', label: 'Channel', displayField: 'nom' },
          ])
        )
      ).rejects.toThrow(/(?=[\s\S]*\bchannel\b)(?=[\s\S]*nom)(?=[\s\S]*channels)/)
    }
  )

  // ==========================================================================
  // A `user` cell names the person (APP-PAGES-DATATABLE-CELLRENDER-020)
  //
  // `UserPillCell` paints whichever string lands in the cell: the grid resolves the stored account
  // id to the name before it does.
  // ==========================================================================

  const ownedTasksApp = {
    name: 'owned-tasks',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'tasks',
        permissions: FULL_READ,
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'owner', type: 'user' },
        ],
      },
    ],
    pages: [
      {
        name: 'tasks',
        path: '/tasks',
        meta: { lang: 'en-US', title: 'Tasks', description: 'Open tasks and their owners' },
        components: [{ type: 'table', dataSource: { table: 'tasks' } }],
      },
    ],
  } as const

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-020: a user cell shows the account name and its initials, not the user id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task owned by Jonas Weber, in a grid over a table whose
      // `owner` column is a `user` field
      await startServerWithSchema(ownedTasksApp)
      const { user } = await createAuthenticatedUser({
        email: 'jonas.weber@fernhill.example',
        name: 'Jonas Weber',
      })
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Plan the legacy cutover window', '${user.id}')`
      )

      // WHEN: the reader opens the grid
      await page.goto('/tasks')
      const cell = page
        .getByRole('row')
        .filter({ hasText: 'Plan the legacy cutover window' })
        .locator('[data-field="owner"]')
      await expect(cell).toBeVisible()

      // THEN: the pill names him and draws his initials
      await expect(cell).toContainText('Jonas Weber')
      await expect(cell).toContainText('JW')

      // AND: the stored key is nowhere in the cell — it stays the value the
      // filter, the sort and the editor work on, never the text a reader reads
      await expect(cell).not.toContainText(user.id)
    }
  )
})

// ============================================================================
// A ONE-TO-MANY CELL (APP-PAGES-DATATABLE-CELLRENDER-031)
//
// A one-to-many relationship stores nothing on its own row: its links are the related rows whose
// many-to-one key points back (`reciprocalField`). The cell reads like the to-many cell of
// CELLRENDER-012 — one labelled chip per linked record — from the pointing side.
// ============================================================================

const quoteVisitsGridApp = {
  name: 'data-table-one-to-many-cells-app',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        {
          name: 'site_visits',
          type: 'relationship',
          relatedTable: 'site_visits',
          relationType: 'one-to-many',
          reciprocalField: 'quote',
          displayField: 'title',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'site_visits',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'quote',
          type: 'relationship',
          relatedTable: 'quotes',
          relationType: 'many-to-one',
          displayField: 'reference',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Quotes and their site visits' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'reference', label: 'Quote' },
            { field: 'site_visits', label: 'Site visits' },
          ],
        },
      ],
    },
  ],
} as const

/** DV-2026-0142 visited twice, DV-2026-0143 by nobody. */
const QUOTE_VISIT_ROWS = [
  "INSERT INTO quotes (reference) VALUES ('DV-2026-0142'), ('DV-2026-0143')",
  `INSERT INTO site_visits (title, quote) VALUES
     ('Kitchen survey, 14 Oct', 1),
     ('Worktop template, 22 Oct', 1)`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: a one-to-many cell', () => {
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-031: a one-to-many relationship cell names every record pointing back at the row, one labelled chip each, and none when nothing points back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quotes grid with a Site visits column over a one-to-many
      // relationship, two visits pointing at DV-2026-0142 and none at DV-2026-0143
      await startServerWithSchema(quoteVisitsGridApp)
      await executeQuery(QUOTE_VISIT_ROWS)

      // WHEN: the grid renders
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'DV-2026-0143' })).toBeVisible()

      // THEN: the visited quote's cell names both visits, one chip each, and
      // does not read the empty mark
      const visited = cellFor(page, 'DV-2026-0142', 'site_visits')
      const chips = visited.locator('[data-linked-record]')
      await expect(chips).toHaveCount(2)
      await expect(chips).toHaveText(['Kitchen survey, 14 Oct', 'Worktop template, 22 Oct'])
      await expect(visited).not.toHaveText('—')

      // AND: the quote nobody visited draws no chip
      await expect(
        cellFor(page, 'DV-2026-0143', 'site_visits').locator('[data-linked-record]')
      ).toHaveCount(0)
    }
  )
})

// ============================================================================
// A stored file by the name it was uploaded under
// (APP-PAGES-DATATABLE-CELLRENDER-021)
//
// A receipt uploaded as `dinner-lyon.pdf` is stored under `<uuid>-dinner-lyon.pdf`; the attachment
// cell's link is named after the file, not after that whole key (DEC-254).
// ============================================================================

const ACTIVITY_LOGGED_AT = '2026-09-23T09:49:36.062Z'

const activityGridApp = {
  name: 'data-table-activity-grid-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'receipts' }],
  tables: [
    {
      name: 'activity',
      permissions: { read: 'all', create: 'authenticated' },
      fields: [
        { name: 'summary', type: 'single-line-text' },
        { name: 'logged_at', type: 'datetime' },
        { name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
      ],
    },
  ],
  pages: [
    {
      id: 'activity',
      name: 'activity',
      path: '/activity',
      meta: { lang: 'en-US', title: 'Activity', description: 'What the automations did' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'activity' },
          columns: [
            { field: 'summary', label: 'Summary' },
            { field: 'logged_at', label: 'Logged' },
            { field: 'receipt', label: 'Receipt' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Boot the activity grid with New York as the operator zone, upload
 * `dinner-lyon.pdf` and log one entry carrying it. Returns the stored key.
 */
async function bootActivityGrid(fixtures: {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: typeof activityGridApp,
    options: { env: Record<string, string>; freshDatabase?: boolean }
  ) => Promise<unknown>
  readonly createAuthenticatedUser: () => Promise<unknown>
  /** Boot on a database of its own (a story folded into a longer regression). */
  readonly freshDatabase?: boolean
}): Promise<string> {
  const { request } = fixtures
  await fixtures.startServerWithSchema(activityGridApp, {
    env: { SOVRIUM_TIMEZONE: 'America/New_York' },
    ...(fixtures.freshDatabase ? { freshDatabase: true } : {}),
  })
  await fixtures.createAuthenticatedUser()
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: 'dinner-lyon.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const key = ((await upload.json()) as { key: string }).key
  const created = await request.post('/api/tables/activity/records', {
    data: {
      summary: 'Lead captured from the website',
      logged_at: ACTIVITY_LOGGED_AT,
      receipt: key,
    },
  })
  expect(created.status()).toBe(201)
  return key
}

/** The activity row's cell for one field, in the given page. */
const activityCell = (page: Page, field: string): Locator =>
  page
    .getByRole('row')
    .filter({ hasText: 'Lead captured from the website' })
    .locator(`[data-field="${field}"]`)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: file names', () => {
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-021: an attachment cell names the file as it was uploaded, as a link to it, never by its storage key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a receipt uploaded as `dinner-lyon.pdf`, stored under a key the
      // bucket prefixed to keep it unique
      const key = await bootActivityGrid({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
      })
      expect(key).toMatch(/^[0-9a-f-]{36}-dinner-lyon\.pdf$/)

      // WHEN: the grid renders
      await page.goto('/activity')
      const receipt = activityCell(page, 'receipt')
      await expect(receipt).toBeVisible()

      // THEN: the cell is a link to the file named as it was uploaded
      const link = receipt.getByRole('link', { name: 'dinner-lyon.pdf', exact: true })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /dinner-lyon\.pdf/)

      // AND: the storage key's prefix is not printed
      await expect(receipt).toHaveText('dinner-lyon.pdf')
    }
  )
})

// ============================================================================
// EVERY FIELD TYPE HAS A CELL (APP-PAGES-DATATABLE-CELLRENDER-022 … -030)
//
// The text types, a signature and the seven AI types each draw a cell of their own, never
// TanStack's `String(value)` passthrough (`[object Object]`, `oak,walnut`), and an AI value draws
// the cell of what it OUTPUTS followed by the record drawer's visible `AI` mark (`<span
// data-ai-value>AI</span>`).
//
// One joinery quotes table holds a field of each of these types beside three
// REFERENCE fields — a `single-select` (`stage`), a `json` (`site_details`) and a
// `multi-select` (`finishes`) — so "drawn as a single-select pill is" and "drawn
// as a json value is" are read off a sibling cell of the same row rather than
// off a class name this spec would have to guess.
//
// The grid declares NO `columns`, except on `/quotes-declared` (-030), which
// names three fields by hand with no `format`.
//
// AI values: the table's insert triggers fill an AI column with a placeholder,
// and no provider is configured, so the row is created through the records API
// and the AI columns are then written directly with `executeQuery` — the value
// under test is the one the reader would see once a model had answered.
// ============================================================================

/** The stored long text, longer than two lines of a grid cell. */
const QUOTE_NOTE =
  'Client wants a solid oak staircase with a walnut handrail, fourteen treads, a quarter turn at the top landing, and a matt hardwax oil finish. Site visit confirmed the stairwell opening is 2.65 m.'

/** What a model summarised from the note (ai-summary). */
const QUOTE_SUMMARY = 'Oak quarter-turn staircase, 14 treads, walnut handrail, hardwax oil finish.'

/** The drafted reply (ai-generate). */
const QUOTE_PROPOSAL =
  'Thank you for your visit. We propose a solid oak quarter-turn staircase with a walnut handrail, delivered and fitted in six weeks.'

/** The note in French (ai-translate). */
const QUOTE_TRANSLATION =
  'Le client souhaite un escalier en chêne massif avec main courante en noyer et quart tournant en haut.'

/** The stored signature — what a record read returns (no download URL is minted). */
const QUOTE_SIGNATURE = {
  image: 'signatures/q-2026-014.png',
  signerName: 'Hélène Marchand',
  signedAt: '2026-09-30T14:12:00Z',
  statement: 'I accept quote Q-2026-014 and its terms.',
  method: 'drawn',
} as const

/** The extracted structure (ai-extract) — also stored, verbatim, in the json reference field. */
const QUOTE_EXTRACT = { treads: 14, wood: 'oak', handrail: 'walnut' } as const

const QUOTE_SENTIMENT = {
  label: 'positive',
  score: 0.92,
  explanation: 'The client confirms the visit and asks for a start date.',
} as const

/** The seven AI fields of the quotes table, by name. */
const AI_FIELDS = [
  'summary',
  'proposal',
  'translated_note',
  'category',
  'wood_tags',
  'mood',
  'extracted',
] as const

/** The non-AI fields of the quotes table, by name. */
const NON_AI_FIELDS = [
  'reference',
  'client_note',
  'client_signature',
  'stage',
  'finishes',
  'site_details',
  'quality',
  'confirmed',
] as const

const quotesCellsApp = {
  name: 'joinery-quote-cells',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client_note', type: 'long-text' },
        { name: 'client_signature', type: 'signature' },
        {
          name: 'stage',
          type: 'single-select',
          options: ['Draft', 'Sent', 'Accepted'],
        },
        {
          name: 'finishes',
          type: 'multi-select',
          options: ['oak', 'walnut', 'ash', 'pine'],
        },
        { name: 'site_details', type: 'json' },
        { name: 'quality', type: 'rating', max: 5, style: 'stars' },
        { name: 'confirmed', type: 'checkbox' },
        { name: 'summary', type: 'ai-summary', sourceFields: ['client_note'] },
        {
          name: 'proposal',
          type: 'ai-generate',
          sourceFields: ['client_note'],
          prompt: 'Draft a two-sentence reply to the client.',
        },
        {
          name: 'translated_note',
          type: 'ai-translate',
          sourceFields: ['client_note'],
          computeOn: 'create',
          targetLanguage: 'fr',
        },
        {
          name: 'category',
          type: 'ai-categorize',
          sourceFields: ['client_note'],
          computeOn: 'create',
          categories: ['Kitchen', 'Staircase', 'Wardrobe'],
        },
        {
          name: 'wood_tags',
          type: 'ai-tag',
          sourceFields: ['client_note'],
          computeOn: 'create',
          tags: ['oak', 'walnut', 'ash', 'pine'],
        },
        { name: 'mood', type: 'ai-sentiment', sourceFields: ['client_note'] },
        {
          name: 'extracted',
          type: 'ai-extract',
          sourceFields: ['client_note'],
          computeOn: 'create',
          schema: {
            type: 'object',
            properties: {
              treads: { type: 'number' },
              wood: { type: 'string' },
              handrail: { type: 'string' },
            },
          },
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'quotes',
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Joinery quotes' },
      // No `columns`: every column is derived from the table.
      components: [{ type: 'table', dataSource: { table: 'quotes' } }],
    },
    {
      // The same quotes at the tall row, so a long text is read where its row
      // holds two lines (APP-PAGES-DATATABLE-CELLRENDER-023).
      id: 'quotes-tall',
      name: 'quotes-tall',
      path: '/quotes-tall',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Joinery quotes, tall rows' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [{ field: 'reference' }, { field: 'client_note' }],
          rowHeight: 'tall',
        },
      ],
    },
    {
      id: 'quotes-declared',
      name: 'quotes-declared',
      path: '/quotes-declared',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Joinery quotes, columns by hand' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          // Declared by hand and naming NO `format`: each must still draw the
          // cell its field type draws when the grid derives the column.
          columns: [{ field: 'reference' }, { field: 'quality' }, { field: 'confirmed' }],
        },
      ],
    },
  ],
} as const

/** SQL string literal for a JSON value. */
const jsonLiteral = (value: unknown): string => `'${JSON.stringify(value).replace(/'/g, "''")}'`

/**
 * Create quote Q-2026-014 through the records API, then write the signature and
 * the AI values a model would have written. Returns nothing: the grid is read
 * by its reference.
 */
async function seedQuote(
  page: Page,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  const created = await page.request.post('/api/tables/quotes/records', {
    data: {
      reference: 'Q-2026-014',
      client_note: QUOTE_NOTE,
      stage: 'Sent',
      finishes: ['oak', 'walnut'],
      site_details: QUOTE_EXTRACT,
      quality: 4,
      confirmed: true,
    },
  })
  expect(created.status(), 'the records API refused the quote').toBe(201)
  const { id } = (await created.json()) as { readonly id: string | number }
  // The create marks every AI field `pending` in its own transaction, and each
  // field's computation ends that mark together with its value. Once none is
  // pending nothing is left to overwrite the values written below.
  await expect
    .poll(
      async () => {
        const read = await page.request.get(`/api/tables/quotes/records/${String(id)}`)
        const { _aiCompute: marks } = (await read.json()) as {
          readonly _aiCompute?: Readonly<Record<string, { readonly status: string }>>
        }
        return AI_FIELDS.filter((field) => (marks?.[field]?.status ?? 'pending') === 'pending')
      },
      { message: 'AI fields still computing', timeout: 60_000 }
    )
    .toEqual([])
  await writeModelValues(executeQuery)
}

/** The values a model would have written, and the signature a client gave. */
async function writeModelValues(executeQuery: (sql: string) => Promise<unknown>): Promise<void> {
  await executeQuery(
    `UPDATE quotes SET
       client_signature = ${jsonLiteral(QUOTE_SIGNATURE)}::jsonb,
       summary = '${QUOTE_SUMMARY.replace(/'/g, "''")}',
       proposal = '${QUOTE_PROPOSAL.replace(/'/g, "''")}',
       translated_note = '${QUOTE_TRANSLATION.replace(/'/g, "''")}',
       category = 'Staircase',
       wood_tags = '["oak","walnut","ash"]'::jsonb,
       mood = ${jsonLiteral(QUOTE_SENTIMENT)}::jsonb,
       extracted = ${jsonLiteral(QUOTE_EXTRACT)}::jsonb
     WHERE reference = 'Q-2026-014'`
  )
}

/** Open a quotes grid and wait for the hydrated row. */
const quotesGridReady = async (page: Page, path = '/quotes'): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('row').filter({ hasText: 'Q-2026-014' })).toBeVisible()
}

/** One field's cell on the Q-2026-014 row. */
const quoteCell = (page: Page, field: string): Locator => cellFor(page, 'Q-2026-014', field)

/** Asserts a cell carries exactly one `AI` mark. */
const expectOneAiMark = async (cell: Locator): Promise<void> => {
  const mark = cell.locator('[data-ai-value]')
  await expect(mark).toHaveCount(1)
  await expect(mark).toHaveText('AI')
}

/** The computed `-webkit-line-clamp` of an element. */
const lineClampOf = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => window.getComputedStyle(element).webkitLineClamp)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: every field type has a cell', () => {
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-022: a single-line-text cell reads the stored text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: quote Q-2026-014 in a grid whose columns are all derived
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)

      // THEN: the reference cell reads the reference, and nothing else
      await expect(quoteCell(page, 'reference')).toHaveText('Q-2026-014')
    }
  )

  // A row is the grid's height and the clamp follows the row, never the other way round (DEC-1689):
  // a two-line clamp is 40px of text, which a 36px row cannot hold.
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-023: a long-text cell shows as many lines as its row holds — one at the grid’s short row, two at a tall row — never growing the row, and carries the whole text in its title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote whose client note runs well past two lines of a cell
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid, which declares no row height
      await quotesGridReady(page)
      const note = quoteCell(page, 'client_note')

      // THEN: the cell holds the text, and the element holding it carries the
      // whole note in its `title`, so a hover reads what the clamp hides
      await expect(note).toContainText('Client wants a solid oak staircase')
      const holder = note.locator('[title]')
      await expect(holder).toHaveCount(1)
      await expect(holder).toHaveAttribute('title', QUOTE_NOTE)

      // AND: at the short row the note is one line — a computed clamp, so it
      // holds at any font size — and the text fits inside the 36px cell
      expect(await lineClampOf(holder), 'lines drawn at the short row').toBe('1')
      const shortCell = (await note.boundingBox())?.height ?? 0
      expect(Math.round(shortCell), 'the note grows the short row').toBeLessThanOrEqual(36)

      // WHEN: the same note is read in a grid declaring tall rows
      await quotesGridReady(page, '/quotes-tall')
      const tallHolder = quoteCell(page, 'client_note').locator('[title]')

      // THEN: the tall row holds two lines, so the clamp gives them both
      expect(await lineClampOf(tallHolder), 'lines drawn at the tall row').toBe('2')
      const tallCell = (await quoteCell(page, 'client_note').boundingBox())?.height ?? 0
      expect(Math.round(tallCell), 'the note grows the tall row').toBeLessThanOrEqual(56)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-024: a signature cell reads Signed by the signer, never the stored object',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote signed by Hélène Marchand — stored as
      // `{ image, signerName, signedAt, statement, method }`
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)
      const signature = quoteCell(page, 'client_signature')

      // THEN: the cell names who signed
      await expect(signature).toHaveText('Signed by Hélène Marchand')

      // AND: the object is not spelled out in any form
      await expect(signature).not.toContainText('[object Object]')
      await expect(signature).not.toContainText('signerName')
      await expect(signature).not.toContainText('{')
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-025: an AI summary, generated or translated text cell shows the text clamped like a long text and one AI mark, and a cell no AI field wrote carries none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote a model summarised, answered and translated
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)

      // THEN: each AI text cell reads its text, clamped as the long-text note
      // beside it is, with the whole text in its title, followed by exactly
      // one AI mark
      const noteClamp = await lineClampOf(quoteCell(page, 'client_note').locator('[title]'))
      const texts = [
        ['summary', QUOTE_SUMMARY],
        ['proposal', QUOTE_PROPOSAL],
        ['translated_note', QUOTE_TRANSLATION],
      ] as const
      for (const [field, text] of texts) {
        const cell = quoteCell(page, field)
        await expect(cell, field).toContainText(text)
        const holder = cell.locator(`[title="${text}"]`)
        await expect(holder, field).toHaveCount(1)
        expect(await lineClampOf(holder), field).toBe(noteClamp)
        await expectOneAiMark(cell)
      }

      // AND: the row carries one mark per AI field and none elsewhere — a
      // person's own typing is never marked as a model's
      await expect(rowFor(page, 'Q-2026-014').locator('[data-ai-value]')).toHaveCount(
        AI_FIELDS.length
      )
      for (const field of NON_AI_FIELDS) {
        await expect(quoteCell(page, field).locator('[data-ai-value]'), field).toHaveCount(0)
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-026: an AI category cell draws the category as the pill a single-select value takes, with one AI mark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote a model filed under "Staircase", beside its own
      // single-select stage "Sent"
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)

      // THEN: the category is a pill, drawn as the stage pill beside it is
      const category = quoteCell(page, 'category').locator('[data-component-type="badge"]')
      const stage = quoteCell(page, 'stage').locator('[data-component-type="badge"]')
      await expect(category).toHaveText('Staircase')
      await expect(stage).toHaveText('Sent')
      const stageClass = (await stage.getAttribute('class')) ?? ''
      await expect(category).toHaveAttribute('class', stageClass)

      // AND: the AI mark follows it, once
      await expectOneAiMark(quoteCell(page, 'category'))
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-027: an AI tag cell draws one chip per tag, with one AI mark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote a model tagged oak, walnut and ash
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)
      const tags = quoteCell(page, 'wood_tags')

      // THEN: each tag is its own chip — three elements reading one word each,
      // never one string joined by commas
      for (const tag of ['oak', 'walnut', 'ash']) {
        await expect(tags.getByText(tag, { exact: true }), tag).toHaveCount(1)
      }
      await expect(tags).not.toContainText('oak,walnut')
      await expect(tags).not.toContainText('["oak"')

      // AND: a chip is drawn as the multi-select chips beside it are
      const tagChip = tags.getByText('oak', { exact: true })
      const finishChip = quoteCell(page, 'finishes').getByText('oak', { exact: true })
      const finishClass = (await finishChip.getAttribute('class')) ?? ''
      await expect(tagChip).toHaveAttribute('class', finishClass)

      // AND: one AI mark
      await expectOneAiMark(tags)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-028: an AI sentiment cell draws the sentiment label as a pill, with one AI mark, never the stored object',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote whose note a model read as positive — stored as
      // `{ label, score, explanation }`
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)
      const mood = quoteCell(page, 'mood')

      // THEN: the label is a pill
      await expect(mood.locator('[data-component-type="badge"]')).toHaveText('positive')

      // AND: the object, its score and its keys are not printed
      await expect(mood).not.toContainText('[object Object]')
      await expect(mood).not.toContainText('0.92')
      await expect(mood).not.toContainText('explanation')

      // AND: one AI mark
      await expectOneAiMark(mood)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-029: an AI extraction cell draws the JSON preview a json field takes, with one AI mark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quote a model extracted `{ treads: 14, wood: oak, handrail:
      // walnut }` from — and the same object typed into the json field beside it
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner opens the quotes grid
      await quotesGridReady(page)
      const extracted = quoteCell(page, 'extracted')
      const reference = quoteCell(page, 'site_details')

      // THEN: the extraction reads as the json field's preview of the same
      // object, then the AI mark
      const preview = (await reference.innerText()).trim()
      expect(preview, 'the json reference cell drew nothing to compare against').toContain('14')
      await expect(extracted).toContainText(preview)
      await expect(extracted).not.toContainText('[object Object]')
      await expectOneAiMark(extracted)
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLRENDER-030: a declared column naming no format draws the same typed cell as the column the grid derives for that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same quote read by two grids — one deriving its columns, one
      // declaring `reference`, `quality` and `confirmed` by hand with no format
      await startServerWithSchema(quotesCellsApp)
      await seedQuote(page, executeQuery)

      // WHEN: the joiner reads the derived grid
      await quotesGridReady(page)
      const derivedRating = (await quoteCell(page, 'quality').innerHTML()).trim()
      const derivedCheckbox = (await quoteCell(page, 'confirmed').innerHTML()).trim()

      // AND: the grid whose columns are declared
      await quotesGridReady(page, '/quotes-declared')

      // THEN: the rating is the rating cell — four of five glyphs with its text
      // equivalent — and the checkbox the boolean affordance, not `4` and `true`
      const rating = quoteCell(page, 'quality')
      const checkbox = quoteCell(page, 'confirmed')
      await expect(rating).not.toHaveText('4')
      await expect(checkbox).not.toHaveText('true')
      expect((await rating.innerHTML()).trim()).toBe(derivedRating)
      expect((await checkbox.innerHTML()).trim()).toBe(derivedCheckbox)
    }
  )
})

// ============================================================================
// A CELL HOLDING SEVERAL VALUES STAYS ON ITS ROW (DEC-1689)
//
// Every cell that draws its values as chips keeps one line, by the same rule as the relationship
// cell of -032: a product's « Best for » multi-select never wraps « Breakfast » under « Afternoon
// ».
//
// The catalogue carries a long single-line description, so the table is wider than the screen and
// every column is pressed towards its narrowest: the layout in which chips would wrap.
// ============================================================================

/** The eight moments a tea is suggested for, longest last. */
const BEST_FOR = [
  'Breakfast',
  'Afternoon',
  'Evening',
  'Iced',
  'Weekend brunch',
  'After dinner',
  'Cold brew',
  'Gift boxes',
] as const

const catalogueApp = {
  name: 'tea-catalogue',
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'sku', type: 'single-line-text' },
        { name: 'description', type: 'single-line-text' },
        { name: 'best_for', type: 'multi-select', options: [...BEST_FOR] },
        { name: 'keywords', type: 'array', itemType: 'string' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'products',
      name: 'products',
      path: '/products',
      meta: { lang: 'en-GB', title: 'Products', description: 'The tea catalogue' },
      components: [{ type: 'table', dataSource: { table: 'products' } }],
    },
  ],
} as const

/** A description long enough to make the table wider than a laptop screen. */
const LONG_DESCRIPTION =
  'A malty second-flush Assam from the Brahmaputra valley, rolled into tight golden-tipped leaves that brew a deep amber cup with a honeyed finish and stand up well to milk'

/** The three teas: two moments, every moment, and one moment. */
const CATALOGUE = [
  {
    sku: 'TEA-ASM-250',
    description: LONG_DESCRIPTION,
    best_for: ['Breakfast', 'Afternoon'],
    keywords: ['malty', 'golden tips'],
  },
  {
    sku: 'TEA-SAMPLER',
    description: LONG_DESCRIPTION,
    best_for: [...BEST_FOR],
    keywords: [
      'second flush',
      'single estate',
      'whole leaf',
      'hand rolled',
      'small batch',
      'certified organic',
    ],
  },
  {
    sku: 'HRB-CHA-100',
    description: LONG_DESCRIPTION,
    best_for: ['Evening'],
    keywords: ['caffeine free'],
  },
] as const

/**
 * The value chips a cell draws on screen, read by their text, each with the
 * top of its box: a chip the cell leaves out has no box. The « +N » chip is
 * read on its own.
 */
const shownChips = (
  cell: Locator,
  values: readonly string[]
): Promise<ReadonlyArray<{ readonly text: string; readonly top: number }>> =>
  cell.evaluate((element, names) => {
    const cellBox = element.getBoundingClientRect()
    return Array.from(element.querySelectorAll('*'))
      .filter((node) => node.children.length === 0)
      .map((node) => ({ text: (node.textContent ?? '').trim(), box: node.getBoundingClientRect() }))
      .filter(
        ({ text, box }) =>
          names.includes(text) && box.width > 0 && box.height > 0 && box.left < cellBox.right
      )
      .map(({ text, box }) => ({ text, top: Math.round(box.top) }))
  }, values)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: a cell holding several values', () => {
  test(
    'APP-PAGES-DATATABLE-CELLRENDER-033: a multi-select or array cell keeps its chips on one line — the ones that fit, then a « +N » chip counting the rest and naming them — and its row keeps the grid’s row height',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the tea catalogue on a laptop, with one tea suggested for two
      // moments, one for all eight, and one for a single moment
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(catalogueApp)
      for (const product of CATALOGUE) {
        const created = await page.request.post('/api/tables/products/records', {
          data: product,
        })
        expect(created.status(), `the records API refused ${product.sku}`).toBe(201)
      }

      // WHEN: the reader opens the catalogue
      await page.goto('/products')
      await expect(rowFor(page, 'HRB-CHA-100')).toBeVisible()

      // THEN: the two moments of the Assam sit on one line, never one above
      // the other
      const assam = await shownChips(cellFor(page, 'TEA-ASM-250', 'best_for'), BEST_FOR)
      expect(assam.length, 'the Assam shows no moment').toBeGreaterThan(0)
      expect(new Set(assam.map((chip) => chip.top)).size, 'the Assam’s moments wrap').toBe(1)

      // AND: the sampler's eight moments keep one line too, the ones that fit
      // followed by one « +N » chip counting those it does not show
      const samplerCell = cellFor(page, 'TEA-SAMPLER', 'best_for')
      const sampler = await shownChips(samplerCell, BEST_FOR)
      expect(new Set(sampler.map((chip) => chip.top)).size, 'the sampler’s moments wrap').toBe(1)
      expect(sampler.length, 'all eight moments fit a pressed column').toBeLessThan(8)
      const more = samplerCell.getByText(/^\+\d+$/)
      await expect(more).toHaveCount(1)
      await expect(more).toHaveText(`+${String(8 - sampler.length)}`)

      // AND: the « +N » chip names what it hides, for a reader who cannot see
      // past the end of the line; the last moment is always among them
      await expect(more).toHaveAccessibleName(/Gift boxes/)

      // AND: an array of plain words follows the same rule
      const keywordsCell = cellFor(page, 'TEA-SAMPLER', 'keywords')
      const keywords = await shownChips(keywordsCell, CATALOGUE[1].keywords)
      expect(keywords.length, 'the sampler shows no keyword').toBeGreaterThan(0)
      expect(new Set(keywords.map((chip) => chip.top)).size, 'the keywords wrap').toBe(1)

      // AND: every row keeps the grid's short row, 36px, whatever it holds
      for (const sku of ['TEA-ASM-250', 'TEA-SAMPLER', 'HRB-CHA-100']) {
        const height = (await rowFor(page, sku).boundingBox())?.height ?? 0
        expect.soft(Math.round(height), `${sku} grows its row`).toBe(36)
      }

      // AND: a cell whose one moment fits draws no « +N »
      await expect(cellFor(page, 'HRB-CHA-100', 'best_for').getByText(/^\+\d+$/)).toHaveCount(0)
    }
  )
})
