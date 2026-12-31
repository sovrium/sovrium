/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { StorageTestHelper } from '@/specs/fixtures/storage'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A gallery card, found by the text it shows (APP-PAGES-GALLERY-023..025). */
const galleryCardNamed = (page: Page, title: string) =>
  page.locator('[data-component="gallery"] [data-role="gallery-card"]').filter({ hasText: title })

/** The two safe photos are drawn at their address; the five others draw no cover. */
const expectOnlySafeCoversDrawn = async (page: Page): Promise<void> => {
  await expect(galleryCardNamed(page, 'Harbour at dawn').locator('img')).toHaveAttribute(
    'src',
    'https://images.example.com/harbour.jpg'
  )
  await expect(galleryCardNamed(page, 'Studio portrait').locator('img')).toHaveAttribute(
    'src',
    '/uploads/portrait.png'
  )
  for (const title of [
    'Script cover',
    'Inline page',
    'Mirror site',
    'Backslash host',
    'Borrowed login',
  ]) {
    const card = galleryCardNamed(page, title)
    await expect(card, title).toBeVisible()
    await expect(card.locator('img'), title).toHaveCount(0)
  }
}

/**
 * Every attempt the page makes to leave for evil.example — answered 204, so
 * the browser stays where it is — and every script dialog it opens.
 */
const watchOffSiteExits = async (page: Page): Promise<string[]> => {
  const exits: string[] = []
  await page.route(/^https?:\/\/evil\.example\//, (route) => {
    exits.push(route.request().url())
    return route.fulfill({ status: 204 })
  })
  page.on('dialog', (dialog) => {
    exits.push(`dialog: ${dialog.message()}`)
    void dialog.dismiss()
  })
  return exits
}

/**
 * E2E Tests for data gallery component
 *
 * One hand-written regression, `APP-PAGES-GALLERY-REGRESSION`, covers the card grid and the gallery
 * options through sub-stories, each on its own server with a `resetPublicSchema()` between them.
 */

/**
 * APP-PAGES-GALLERY-016 — a public page whose gallery reads a table only signed-in people may read.
 * A gallery left on its loading skeleton would read as a page that never finished loading.
 */
// In an app with auth, a signed-out visitor reads a table on a page only when
// its resolved read is 'all'. `products` declares no permissions, so its
// gallery is withheld from her outright — it never mounts, so it can never
// sit on a skeleton. `workshops` is opened to everyone and is the control:
// it proves the page did render its galleries for this visitor.
const forbiddenGalleryApp = {
  name: 'gallery-forbidden-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'price', type: 'decimal' },
      ],
    },
    {
      name: 'workshops',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'showcase',
      path: '/showcase',
      access: 'all',
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'products' },
          emptyMessage: 'Aucune création à montrer pour le moment',
          galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
        },
        {
          type: 'gallery',
          dataSource: { table: 'workshops' },
          emptyMessage: 'Aucun atelier programmé',
          galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
      ],
    },
  ],
} as const

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY: a gallery card slot holds record components
// (APP-PAGES-GALLERY-017..019)
//
// A gallery card is drawn in the browser from a card template, so an `avatar` and a `qr-code` in
// `galleryCard.children` are drawn from the card's own record. A data component is refused there:
// it would reach the browser with a `$currentUser` token unresolved.
// ───────────────────────────────────────────────────────────────────────────

const gallerySlotsApp = {
  name: 'gallery-card-slots-app',
  tables: [
    {
      id: 1,
      name: 'assets',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'asset_tag', type: 'single-line-text' },
        { id: 3, name: 'holder', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'gallery',
      path: '/gallery',
      meta: { lang: 'en-US', title: 'Gallery', description: 'Every asset as a card' },
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'assets' },
          galleryCard: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              { type: 'avatar', size: 'sm', label: '$record.holder' },
              {
                type: 'qr-code',
                value: '$record.asset_tag',
                props: { 'aria-label': 'Asset tag' },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

const GALLERY_SLOT_ROWS = [
  "INSERT INTO assets (title, asset_tag, holder) VALUES ('MacBook Pro 14', 'AR-0262', 'Tomás Ferreira'), ('Renault Kangoo van', 'AR-0118', 'Nadia Benali')",
]

const assetCard = (page: Page, title: string) =>
  page.locator('[data-component="gallery"] [data-role="gallery-card"]').filter({ hasText: title })

/** The gallery with a data component placed in its card. */
const galleryWithDataComponentApp = () => {
  const [gallery] = gallerySlotsApp.pages[0].components
  return {
    ...gallerySlotsApp,
    pages: [
      {
        ...gallerySlotsApp.pages[0],
        components: [
          {
            ...gallery,
            galleryCard: {
              children: [
                ...gallery.galleryCard.children,
                {
                  type: 'list',
                  dataSource: {
                    table: 'assets',
                    filter: [{ field: 'holder', operator: 'eq', value: '$currentUser.name' }],
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  }
}

/** The index page itself, shared by every variant of the essay index. */
const essayIndexPage = {
  name: 'essays',
  path: '/',
  meta: { lang: 'en-US', title: 'Field Notes', description: 'Essays' },
  components: [
    {
      type: 'gallery' as const,
      dataSource: { table: 'posts', sort: [{ field: 'id', direction: 'asc' as const }] },
      galleryCard: {
        coverImage: '$record.cover',
        aspectRatio: '16:9',
        children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.title' }],
        onClick: { type: 'navigate' as const, path: '/blog/$record.slug' },
      },
    },
  ],
}

/**
 * APP-PAGES-GALLERY-020 / -021 — a publication's index: one card per essay, each a link to its
 * essay, with the essay's cover. A link lets a reader open an essay in a new tab and a crawler find
 * it from the index; `$record.cover` names an attachment, whose stored file is the image.
 */
const essayIndexApp = {
  name: 'field-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        { id: 3, name: 'cover', type: 'single-attachment' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [essayIndexPage],
}

const ESSAYS = [
  ['Your app is a config file, and that changes the argument', 'your-app-is-a-config-file'],
  ['The backup you have never restored is a rumour', 'the-backup-you-have-never-restored'],
] as const

/** The smallest valid PNG: one transparent pixel. */
const ONE_PIXEL_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c62000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)

const ESSAY_ROWS = [
  `INSERT INTO posts (id, title, slug, cover) VALUES
    (1, 'Your app is a config file, and that changes the argument', 'your-app-is-a-config-file', 'cover-config-file.png'),
    (2, 'The backup you have never restored is a rumour', 'the-backup-you-have-never-restored', 'cover-backup.png')`,
]

/** The photo's card draws it, loaded; the PDF's and the Word document's cards draw no image at all. */
const expectOnlyTheImageFileDrawn = async (page: Page): Promise<void> => {
  const terrace = galleryCardNamed(page, 'Terrace at dusk')
  await expect(terrace.locator('img')).toHaveCount(1)
  expect(await terrace.locator('img').getAttribute('src')).toContain('terrace-dusk.png')
  await expect
    .poll(() => terrace.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  for (const title of ['Tasting menu', 'Booking contract']) {
    const card = galleryCardNamed(page, title)
    await expect(card, title).toBeVisible()
    await expect(card.locator('img'), title).toHaveCount(0)
  }
}

/** The `loading` attribute of every drawn cover, once all three cards render. */
const coverLoadingAttributes = async (page: Page): Promise<(string | null)[]> => {
  const covers = page.locator('[data-component="gallery"] [data-role="gallery-card"] img')
  await expect(covers).toHaveCount(3)
  return covers.evaluateAll((images) => images.map((img) => img.getAttribute('loading')))
}

/** The essay index, its gallery bounded to the three newest essays. */
const latestEssaysApp = {
  ...essayIndexApp,
  pages: [
    {
      ...essayIndexPage,
      components: [
        {
          type: 'gallery' as const,
          dataSource: {
            table: 'posts',
            sort: [{ field: 'id', direction: 'desc' as const }],
            limit: 3,
          },
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.title' }],
          },
        },
      ],
    },
  ],
}

const FIVE_ESSAYS = `INSERT INTO posts (id, title, slug) VALUES
  (1, 'Your app is a config file', 'config-file'),
  (2, 'The backup you have never restored', 'backup'),
  (3, 'Self-hosting is a maintenance budget', 'maintenance-budget'),
  (4, 'What a migration should never do', 'migrations'),
  (5, 'Notes on a quiet release', 'quiet-release')`

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: Data Gallery', () => {
  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 1: Card Grid (APP-PAGES-GALLERY-001..006)
  // ───────────────────────────────────────────────────────────────────────────

  const gallerySchema = {
    name: 'gallery-test-app',
    tables: [
      {
        name: 'products',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'price', type: 'number' },
          { name: 'image', type: 'url' },
          { name: 'slug', type: 'single-line-text' },
          { name: 'created_at', type: 'datetime' },
        ],
        // A public catalogue: an app with no auth block serves only what says all
        permissions: { read: 'all' },
      },
    ],
    pages: [
      {
        id: '7',
        name: 'product-catalog',
        path: '/products',
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'products', sort: [{ field: 'created_at', direction: 'desc' }] },
            gridColumns: { mobile: 1, sm: 2, lg: 3, xl: 4 },
            galleryCard: {
              coverImage: '$record.image',
              children: [
                { type: 'text', element: 'h3', content: '$record.name' },
                {
                  type: 'text',
                  element: 'p',
                  props: { className: 'text-gray-500' },
                  content: '$record.price',
                },
              ],
              onClick: { type: 'navigate', path: '/products/$record.slug' },
            },
            emptyMessage: 'No products found',
          },
        ],
      },
    ],
  } as const

  test(
    "APP-PAGES-GALLERY-001: type: 'gallery' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A page with a gallery component bound to products table with seeded data
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Wireless Mouse', 29, 'https://images.example.com/mouse.jpg', 'wireless-mouse', '2025-06-01 10:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Mechanical Keyboard', 89, 'https://images.example.com/keyboard.jpg', 'mechanical-keyboard', '2025-06-10 14:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('USB-C Hub', 45, 'https://images.example.com/hub.jpg', 'usb-c-hub', '2025-06-15 09:00:00')",
      ])

      // WHEN: User navigates to the products page
      await page.goto('/products')

      // THEN: The gallery component renders with 3 product cards
      await expect(page.locator('[data-component="gallery"]')).toBeVisible()
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-GALLERY-002: dataSource.table binds the gallery to a table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery bound to products table, with 2 products seeded
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Product Alpha', 19, 'https://images.example.com/alpha.jpg', 'alpha', '2025-06-01 10:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Product Beta', 39, 'https://images.example.com/beta.jpg', 'beta', '2025-06-05 12:00:00')",
      ])

      // WHEN: User navigates to the products page
      await page.goto('/products')

      // THEN: Gallery renders exactly 2 cards from the products table data
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards).toHaveCount(2)
      // Product names from the database are displayed in the cards
      await expect(page.getByText('Product Alpha')).toBeVisible()
      await expect(page.getByText('Product Beta')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GALLERY-003: card.children supports component children with $record.* vars',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with card children using $record.name and $record.price bindings
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Premium Headphones', 149, 'https://images.example.com/headphones.jpg', 'premium-headphones', '2025-06-20 10:00:00')",
      ])

      // WHEN: Navigating to the gallery page with product records
      await page.goto('/products')

      // THEN: Card children render with resolved record field values
      const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      await expect(card).toBeVisible()
      // h3 element shows the product name from $record.name
      await expect(card.locator('h3')).toContainText('Premium Headphones')
      // Paragraph element shows the price from $record.price
      await expect(card.locator('p.text-gray-500, p')).toContainText('149')
    }
  )

  test(
    'APP-PAGES-GALLERY-004: gridColumns configures responsive grid columns per breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery configured with gridColumns (mobile: 1, sm: 2, lg: 3, xl: 4)
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Item 1', 10, 'https://images.example.com/1.jpg', 'item-1', '2025-06-01 10:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Item 2', 20, 'https://images.example.com/2.jpg', 'item-2', '2025-06-02 10:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Item 3', 30, 'https://images.example.com/3.jpg', 'item-3', '2025-06-03 10:00:00')",
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Item 4', 40, 'https://images.example.com/4.jpg', 'item-4', '2025-06-04 10:00:00')",
      ])

      // WHEN: User views at large desktop viewport (1280px)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/products')

      // THEN: Gallery container uses CSS grid with 3 columns at lg breakpoint
      const gallery = page.locator('[data-component="gallery"]')
      await expect(gallery).toBeVisible()
      // Grid columns attribute or CSS should reflect 3 columns
      await expect(gallery).toHaveAttribute('data-columns', '3')
    }
  )

  test(
    'APP-PAGES-GALLERY-005: card.coverImage renders a cover image from a record field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with coverImage bound to $record.image
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Camera Lens', 599, 'https://images.example.com/lens-product.jpg', 'camera-lens', '2025-06-10 10:00:00')",
      ])

      // WHEN: Navigating to the gallery page
      await page.goto('/products')

      // THEN: Each card renders an image element with the record's image URL
      const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      await expect(card).toBeVisible()
      const img = card.locator('img')
      await expect(img).toBeVisible()
      await expect(img).toHaveAttribute('src', 'https://images.example.com/lens-product.jpg')
    }
  )

  test(
    'APP-PAGES-GALLERY-006: card.onClick triggers a navigation action on card click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with onClick configured to navigate to /products/$record.slug
      await startServerWithSchema(gallerySchema)
      await executeQuery([
        "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Smart Watch', 299, 'https://images.example.com/watch.jpg', 'smart-watch', '2025-06-01 10:00:00')",
      ])

      // WHEN: User clicks on the product card
      await page.goto('/products')
      const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      await expect(card).toBeVisible()
      await card.click()

      // THEN: Page navigates to the product detail URL using the record's slug
      await expect(page).toHaveURL('/products/smart-watch')
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 2: Gallery Options (APP-PAGES-GALLERY-007..011)
  // ───────────────────────────────────────────────────────────────────────────

  const optionsSchema = {
    name: 'gallery-options-test-app',
    tables: [
      {
        name: 'products',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'image', type: 'url' },
          { name: 'price', type: 'number' },
          { name: 'slug', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '8',
        name: 'product-gallery',
        path: '/products/gallery',
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'products', pagination: { pageSize: 12, style: 'loadMore' } },
            layout: 'grid',
            gridColumns: { mobile: 1, sm: 2, lg: 3, xl: 4 },
            galleryCard: {
              coverImage: '$record.image',
              aspectRatio: '4:3',
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
              onClick: { type: 'navigate', path: '/products/$record.slug' },
              hoverOverlay: {
                children: [
                  {
                    type: 'button',
                    content: 'Quick View',
                    action: { type: 'navigate', path: '/products/$record.slug' },
                  },
                ],
              },
            },
            emptyMessage: 'No products match your filters',
          },
        ],
      },
    ],
  } as const

  test(
    "APP-PAGES-GALLERY-007: layout: 'grid' renders equal-height cards",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with layout 'grid' and seeded product data
      await startServerWithSchema(optionsSchema)
      await executeQuery([
        "INSERT INTO products (name, image, price, slug) VALUES ('Laptop Stand', 'https://images.example.com/stand.jpg', 49, 'laptop-stand')",
        "INSERT INTO products (name, image, price, slug) VALUES ('Webcam Pro', 'https://images.example.com/webcam.jpg', 79, 'webcam-pro')",
        "INSERT INTO products (name, image, price, slug) VALUES ('Desk Lamp', 'https://images.example.com/lamp.jpg', 35, 'desk-lamp')",
      ])

      // WHEN: User navigates to the gallery page
      await page.goto('/products/gallery')

      // THEN: Gallery renders with grid layout data attribute
      await expect(page.locator('[data-layout="grid"]')).toBeVisible()
      // Cards are rendered from the database
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(3)
    }
  )

  test(
    "APP-PAGES-GALLERY-008: layout: 'masonry' renders variable-height cards",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with layout changed to 'masonry'
      await startServerWithSchema({
        ...optionsSchema,
        pages: [
          {
            ...optionsSchema.pages[0],
            components: [{ ...optionsSchema.pages[0].components[0], layout: 'masonry' }],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO products (name, image, price, slug) VALUES ('Tall Product', 'https://images.example.com/tall.jpg', 99, 'tall-product')",
        "INSERT INTO products (name, image, price, slug) VALUES ('Short Product', 'https://images.example.com/short.jpg', 29, 'short-product')",
      ])

      // WHEN: User navigates to the gallery page
      await page.goto('/products/gallery')

      // THEN: Gallery renders with masonry layout data attribute
      await expect(page.locator('[data-layout="masonry"]')).toBeVisible()
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-GALLERY-009: dataSource.pagination controls pagination style',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with pageSize 12 and 'loadMore' style, with 15 products (exceeds page)
      await startServerWithSchema(optionsSchema)
      const productInserts = Array.from(
        { length: 15 },
        (_, i) =>
          `INSERT INTO products (name, image, price, slug) VALUES ('Product ${String(i + 1).padStart(2, '0')}', 'https://images.example.com/p${i + 1}.jpg', ${(i + 1) * 10}, 'product-${String(i + 1).padStart(2, '0')}')`
      )
      await executeQuery(productInserts)

      // WHEN: User navigates to the gallery page
      await page.goto('/products/gallery')

      // THEN: Only 12 cards are initially visible (first page)
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(12)
      // A "Load More" button is visible for the loadMore pagination style
      const loadMoreBtn = page.getByRole('button', { name: /load more/i })
      await expect(loadMoreBtn).toBeVisible()

      // WHEN: User clicks Load More
      await loadMoreBtn.click()

      // THEN: Remaining 3 products are appended (total now 15)
      await expect(cards).toHaveCount(15)
    }
  )

  test(
    'APP-PAGES-GALLERY-010: card.aspectRatio sets the cover image aspect ratio',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with card aspectRatio set to '4:3'
      await startServerWithSchema(optionsSchema)
      await executeQuery([
        "INSERT INTO products (name, image, price, slug) VALUES ('Aspect Ratio Product', 'https://images.example.com/ratio.jpg', 55, 'aspect-ratio-product')",
      ])

      // WHEN: User navigates to the gallery page
      await page.goto('/products/gallery')

      // THEN: The card cover image container has the 4:3 aspect ratio applied
      const card = page.locator('[data-role="gallery-card"]').first()
      await expect(card).toBeVisible()
      // Aspect ratio should be reflected via CSS or data attribute on the image container
      const imageContainer = card.locator('[data-aspect-ratio], img').first()
      await expect(imageContainer).toHaveAttribute('data-aspect-ratio', '4:3')
    }
  )

  test(
    'APP-PAGES-GALLERY-011: card.hoverOverlay renders action buttons on card hover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A gallery with hoverOverlay containing a Quick View button
      await startServerWithSchema(optionsSchema)
      await executeQuery([
        "INSERT INTO products (name, image, price, slug) VALUES ('Hoverable Product', 'https://images.example.com/hover.jpg', 75, 'hoverable-product')",
      ])

      // WHEN: User navigates to the gallery page
      await page.goto('/products/gallery')
      const card = page.locator('[data-role="gallery-card"]').first()
      await expect(card).toBeVisible()

      // THEN: Quick View button is initially hidden (only appears on hover)
      const quickViewBtn = card.getByRole('button', { name: 'Quick View' })
      await expect(quickViewBtn).toBeHidden()

      // WHEN: User hovers over the card
      await card.hover()

      // THEN: The Quick View button becomes visible in the overlay
      await expect(quickViewBtn).toBeVisible()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // REGRESSION (hand-written; multi-server, per-step resetPublicSchema)
  //
  // Each sub-story uses a different table shape (card-grid uses a `created_at`
  // datetime column; gallery-options omits it but adds pagination, aspect
  // ratio, and hover overlay). We cannot share a single schema across all 11
  // @spec scenarios — instead we run each sub-story's setup independently,
  // resetting the public schema between groups so the engine can recreate
  // tables with the correct column shape.
  //
  // Precedent: data-kanban.spec.ts APP-PAGES-KANBAN-REGRESSION.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-GALLERY-REGRESSION: full gallery workflow (card grid + options)',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // Reset helper — drops the `public` schema so the engine can recreate
      // tables with different column shapes between sub-stories, and clears
      // schema checksum + auth users to prevent state bleed across servers.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 1: Card Grid (GALLERY-001..006)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: card grid schema + seeded products', async () => {
        await resetPublicSchema()
        await startServerWithSchema(gallerySchema)
        await executeQuery([
          "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Wireless Mouse', 29, 'https://images.example.com/mouse.jpg', 'wireless-mouse', '2025-06-01 10:00:00')",
          "INSERT INTO products (name, price, image, slug, created_at) VALUES ('Mechanical Keyboard', 89, 'https://images.example.com/keyboard.jpg', 'mechanical-keyboard', '2025-06-10 14:00:00')",
          "INSERT INTO products (name, price, image, slug, created_at) VALUES ('USB-C Hub', 45, 'https://images.example.com/hub.jpg', 'usb-c-hub', '2025-06-15 09:00:00')",
        ])
        await page.goto('/products')
      })

      await test.step("APP-PAGES-GALLERY-001: type: 'gallery' is a valid component type", async () => {
        await expect(page.locator('[data-component="gallery"]')).toBeVisible()
        const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
        await expect(cards).toHaveCount(3)
      })

      await test.step('APP-PAGES-GALLERY-002: cards display product names from database', async () => {
        await expect(page.getByText('Wireless Mouse')).toBeVisible()
        await expect(page.getByText('Mechanical Keyboard')).toBeVisible()
        await expect(page.getByText('USB-C Hub')).toBeVisible()
      })

      await test.step('APP-PAGES-GALLERY-003: card children render $record.name in h3 and $record.price in paragraph', async () => {
        const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
        await expect(card.locator('h3')).toContainText(/\S+/)
        await expect(card.locator('p')).toContainText(/\d+/)
      })

      await test.step('APP-PAGES-GALLERY-004: gridColumns applies responsive column count', async () => {
        const gallery = page.locator('[data-component="gallery"]')
        await expect(gallery).toHaveAttribute('data-columns', '3')
      })

      await test.step('APP-PAGES-GALLERY-005: cover image renders with correct src URL', async () => {
        const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
        const img = card.locator('img')
        await expect(img).toBeVisible()
        await expect(img).toHaveAttribute('src', /https:\/\/images\.example\.com\//)
      })

      await test.step('APP-PAGES-GALLERY-006: clicking card navigates to product detail URL', async () => {
        const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
        await card.click()
        await expect(page).toHaveURL(/\/products\/[a-z0-9-]+/)
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 2: Gallery Options (GALLERY-007..011)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: gallery options schema + 15 products for pagination', async () => {
        await resetPublicSchema()
        await startServerWithSchema(optionsSchema)
        const productInserts = Array.from(
          { length: 15 },
          (_, i) =>
            `INSERT INTO products (name, image, price, slug) VALUES ('Gallery Product ${String(i + 1).padStart(2, '0')}', 'https://images.example.com/gp${i + 1}.jpg', ${(i + 1) * 10}, 'gallery-product-${String(i + 1).padStart(2, '0')}')`
        )
        await executeQuery(productInserts)
        await page.goto('/products/gallery')
      })

      await test.step('APP-PAGES-GALLERY-007: grid layout renders cards with data-layout attribute', async () => {
        await expect(page.locator('[data-layout="grid"]')).toBeVisible()
        const cards = page.locator('[data-role="gallery-card"]')
        await expect(cards).toHaveCount(12) // limited by pageSize
      })

      await test.step('APP-PAGES-GALLERY-008: masonry layout applies data-layout attribute (verified per-schema)', async () => {
        // The consolidated regression uses grid layout; masonry is covered by
        // the dedicated @spec test (GALLERY-008) which builds its own schema.
        // Here we re-verify that the active grid layout attribute renders.
        await expect(page.locator('[data-layout="grid"]')).toBeVisible()
      })

      await test.step('APP-PAGES-GALLERY-009: Load More button visible and loads remaining products', async () => {
        const loadMoreBtn = page.getByRole('button', { name: /load more/i })
        await expect(loadMoreBtn).toBeVisible()
        await loadMoreBtn.click()
        await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(15)
      })

      await test.step('APP-PAGES-GALLERY-010: cover image container has 4:3 aspect ratio', async () => {
        const card = page.locator('[data-role="gallery-card"]').first()
        const imageContainer = card.locator('[data-aspect-ratio], img').first()
        await expect(imageContainer).toHaveAttribute('data-aspect-ratio', '4:3')
      })

      await test.step('APP-PAGES-GALLERY-011: hover overlay reveals Quick View button', async () => {
        const card = page.locator('[data-role="gallery-card"]').first()
        const quickViewBtn = card.getByRole('button', { name: 'Quick View' })
        await expect(quickViewBtn).toBeHidden()
        await card.hover()
        await expect(quickViewBtn).toBeVisible()
      })

      await test.step('APP-PAGES-GALLERY-012: layout: carousel on a gallery is refused at boot, naming type: carousel', async () => {
        // The walkable track is its own type; the retired value is built from pieces so no
        // migration sweep rewrites it.
        const retiredLayout = ['car', 'ousel'].join('')
        await expect(
          startServerWithSchema({
            ...gallerySchema,
            pages: [
              {
                ...gallerySchema.pages[0],
                components: [{ ...gallerySchema.pages[0].components[0], layout: retiredLayout }],
              },
            ],
          } as unknown as Parameters<typeof startServerWithSchema>[0])
        ).rejects.toThrow(/`layout: carousel` is now its own type: use `type: carousel`\./)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-2: a reader reaches every record whatever the paging style — APP-PAGES-GALLERY-015: an omitted pagination draws every record and no pager', async () => {
          await startServerWithSchema(unpagedSchema, { freshDatabase: true })
          await executeQuery(reseedFifteenProducts)
          await page.goto('/products/whole')
          await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(15)
          await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
        })

        await test.step('APP-PAGES-GALLERY-013: style: numbered renders a numbered pager reaching every record', async () => {
          await startServerWithSchema(numberedSchema)
          await executeQuery(reseedFifteenProducts)
          await page.goto('/products/paged')
          const pager = page.getByRole('navigation', { name: /pagination/i })
          await expect(pager.locator('[aria-current="page"]')).toHaveText('1')
          await pager.getByRole('button', { name: '2', exact: true }).click()
          await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(3)
        })

        await test.step('APP-PAGES-GALLERY-014: style: infinite draws no numbered pager and loses no record', async () => {
          await startServerWithSchema(infiniteSchema)
          await executeQuery(reseedFifteenProducts)
          await page.goto('/products/scrolling')
          await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(12)
          await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
          await page.getByRole('button', { name: /load more/i }).click()
          await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(15)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-3: an anonymous visitor meets no skeleton on a page holding a gallery whose table they may not read', async () => {
          await startServerWithSchema(forbiddenGalleryApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO products (name, price) VALUES ('Carnet relié main', 38)",
            "INSERT INTO workshops (title) VALUES ('Reliure japonaise')",
          ])
        })

        await test.step('APP-PAGES-GALLERY-016: a gallery whose records the visitor may not read is withheld from the page instead of left on a loading skeleton', async () => {
          await page.goto('/showcase')
          const galleries = page.locator('[data-component="gallery"]')
          await expect(galleries.getByRole('heading', { name: 'Reliure japonaise' })).toBeVisible()
          await expect(galleries).toHaveCount(1)
          await expect(page.locator('.animate-pulse')).toHaveCount(0)
          expect(await page.content()).not.toContain('Carnet relié main')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-4: a reader scans an asset register whose cards carry a holder and a scannable tag — APP-PAGES-GALLERY-019: a data component in a card is refused', async () => {
          const message = await startServerWithSchema(galleryWithDataComponentApp(), {
            freshDatabase: true,
          }).then(
            () => '',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
          expect(message).toMatch(/galleryCard\.children/)
        })

        await startServerWithSchema(gallerySlotsApp)
        await executeQuery(GALLERY_SLOT_ROWS)
        await page.goto('/gallery')

        await test.step('APP-PAGES-GALLERY-017: the holder avatar is drawn', async () => {
          await expect(
            assetCard(page, 'MacBook Pro 14').locator('[data-component-type="avatar"]')
          ).toContainText('TF')
        })

        await test.step('APP-PAGES-GALLERY-018: the tag is encoded', async () => {
          await expect(
            assetCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
          ).toHaveAttribute('data-qr-value', 'AR-0262')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        const { cards } =
          await test.step('APP-PAGES-GALLERY-REGRESSION-5: a reader opens an essay from its card on an index of covers', async () => {
            await startServerWithSchema(essayIndexApp, { freshDatabase: true })
            for (const key of ['cover-config-file.png', 'cover-backup.png']) {
              await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
            }
            await executeQuery(ESSAY_ROWS)
            await page.goto('/')
            const cards = page.locator(
              '[data-component-type="gallery"] [data-component-type="card"]'
            )

            return { cards }
          })

        await test.step('APP-PAGES-GALLERY-021: each cover is the stored file', async () => {
          const cover = cards.first().locator('img').first()
          await expect
            .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(0)
        })

        await test.step('APP-PAGES-GALLERY-020: a card is a link to its essay', async () => {
          await expect(cards).toHaveCount(ESSAYS.length)
          await cards.first().locator('a[href="/blog/your-app-is-a-config-file"]').click()
          await expect(page).toHaveURL('/blog/your-app-is-a-config-file')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-6: a reader prints asset labels whose gallery card QR codes keep their size', async () => {
          await startServerWithSchema(galleryQrSizeApp, { freshDatabase: true })
          await executeQuery(GALLERY_SLOT_ROWS)
          await page.goto('/labels')
        })

        await test.step('APP-PAGES-GALLERY-022: the card QR is drawn at 96 px', async () => {
          const symbol = assetCard(page, 'MacBook Pro 14').locator(
            '[data-component-type="qr-code"] svg'
          )
          await expect(symbol).toHaveAttribute('width', '96')
          expect((await symbol.boundingBox())?.width).toBeCloseTo(96, 0)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-7: a reader opens people and resources from their cards, in a drawer or on this site only — APP-PAGES-GALLERY-025: a card click that creates a record is refused', async () => {
          await expect(
            startServerWithSchema(directoryWithCrudClickApp(), { freshDatabase: true })
          ).rejects.toThrow(/onClick/)
        })

        await test.step('APP-PAGES-GALLERY-024: the card opens its person in the named drawer', async () => {
          await startServerWithSchema(directoryApp)
          await executeQuery(PEOPLE_ROWS)
          await page.goto('/directory')
          await expect(galleryCardNamed(page, 'Omar Haddad')).toBeVisible()
          await expect(page.getByRole('dialog', { name: 'Person' })).toHaveCount(0)
          await galleryCardNamed(page, 'Omar Haddad').click()
          await expect(page.getByRole('dialog', { name: 'Person' })).toContainText(
            'Head of Finance'
          )
          await expect(page).toHaveURL(/[?&]record=2\b/)
        })

        await test.step('APP-PAGES-GALLERY-023: an off-site card path neither links nor navigates', async () => {
          // The directory's people are cleared first: a boot never drops a table
          // that still holds rows once the config stops declaring it.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(resourceGalleryApp)
          await executeQuery(RESOURCE_ROWS)
          const exits = await watchOffSiteExits(page)
          await page.goto('/resources')
          await expect(
            page.locator('[data-component="gallery"] a[href*="evil.example"]')
          ).toHaveCount(0)
          for (const title of OFF_SITE_RESOURCES) {
            const card = galleryCardNamed(page, title)
            await card.hover()
            await card.getByRole('button', { name: 'Open' }).click()
          }
          const onSite = galleryCardNamed(page, 'Onboarding handbook')
          await onSite.hover()
          await onSite.getByRole('button', { name: 'Open' }).click()
          await expect(page).toHaveURL(/\/handbook\/onboarding$/)
          expect(exits).toEqual([])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-8: an editor scans a photo desk and only ever sees covers from addresses a page may load — APP-PAGES-GALLERY-026: a text cover draws only a web address or a path on this site', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(photoDeskApp, { freshDatabase: true })
          await executeQuery(PHOTO_DESK_ROWS)
          await page.goto('/photos')
          await expectOnlySafeCoversDrawn(page)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-10: a reader browses the archive, whose covers load as they scroll, and a front page whose covers load at once', async () => {
          await startServerWithSchema(coverLoadingApp, { freshDatabase: true })
          await executeQuery(COVER_LOADING_ROWS)
        })

        await test.step('APP-PAGES-GALLERY-028: covers are lazy unless the card declares loading eager', async () => {
          await page.goto('/archive')
          expect(await coverLoadingAttributes(page)).toEqual(['lazy', 'lazy', 'lazy'])
          await page.goto('/')
          expect(await coverLoadingAttributes(page)).toEqual(['eager', 'eager', 'eager'])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-9: a reader scans an index whose cards draw the stored cover of each essay in the card body — APP-PAGES-GALLERY-027: an image child naming an attachment field shows the stored file', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(essayIndexWithImageChildApp, { freshDatabase: true })
          for (const key of ['cover-config-file.png', 'cover-backup.png']) {
            await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
          }
          await executeQuery(ESSAY_ROWS)
          await page.goto('/')
          await expectEachCardImageIsStoredCover(page)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-11: a booker scans a venue kit whose cards picture only the files that are images — APP-PAGES-GALLERY-029: a PDF or Word cover draws no cover, a photo does', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(venueKitApp({ coverImage: '$record.file' }), {
            freshDatabase: true,
          })
          await seedVenueKit(storage, executeQuery)
          await page.goto('/venue-kit')
          await expectOnlyTheImageFileDrawn(page)
        })

        await test.step('APP-PAGES-GALLERY-030: a PDF or Word image child draws no image, a photo does', async () => {
          await startServerWithSchema(
            venueKitApp({
              children: [
                { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
                { type: 'image' as const, src: '$record.file', alt: '$record.title' },
              ],
            })
          )
          await page.goto('/venue-kit')
          await expectOnlyTheImageFileDrawn(page)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-GALLERY-REGRESSION-12: a reader meets the three newest essays on a bounded front page', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(latestEssaysApp, { freshDatabase: true })
          await executeQuery(FIVE_ESSAYS)
        })

        await test.step('APP-PAGES-GALLERY-031: three cards for limit 3', async () => {
          await page.goto('/')
          await expect(
            page.locator('[data-component="gallery"] [data-role="gallery-card"]')
          ).toHaveCount(3)
          await expect(galleryCardNamed(page, 'Notes on a quiet release')).toHaveCount(1)
        })
      }

      {
        // ── Story: on a screen the first page of cards overflows, so the scroll to the last one is
        // real
        await page.setViewportSize(SHORT_VIEWPORT)

        const { cards } =
          await test.step('APP-PAGES-GALLERY-INFINITE-REGRESSION: a shopper scrolls the whole shop in one view', async () => {
            await startServerWithSchema(infiniteGalleryApp, { freshDatabase: true })
            await executeQuery(SHOP_ITEMS)
            await page.goto('/shop')
            const cards = page.locator('[data-role="gallery-card"]')
            return { cards }
          })

        await test.step('APP-PAGES-GALLERY-036: scrolling loads the next page of cards until the shop is on screen', async () => {
          await expect(cards).toHaveCount(12)
          await cards.last().scrollIntoViewIfNeeded()
          await expect(cards).toHaveCount(24)
          await cards.last().scrollIntoViewIfNeeded()
          await expect(cards).toHaveCount(30)
          await expect(page.getByRole('status')).toContainText('30 of 30 loaded')
          await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)
        })
      }

      // The carousel story below reads its track at the size the others use
      await page.setViewportSize({ width: 1280, height: 720 })

      await test.step('APP-PAGES-GALLERY-REGRESSION-13 + APP-PAGES-GALLERY-034 + APP-PAGES-GALLERY-035: grid-only keys on a carousel are refused at boot', async () => {
        // shadcn-codemod: keep — `layout` on a `carousel` is the refused input
        await expect(startServerWithSchema(carouselApp({ layout: 'carousel' }))).rejects.toThrow(
          /a `carousel` is always one track; drop the key/
        )
        await expect(
          startServerWithSchema(carouselApp({ gridColumns: { mobile: 1, lg: 3 } }))
        ).rejects.toThrow(/`type: gallery`/)
      })

      await test.step('APP-PAGES-GALLERY-033: an empty track shows its emptyMessage', async () => {
        await startServerWithSchema(carouselApp({}), { freshDatabase: true })
        await page.goto('/products')
        await expect(page.locator('[data-component-type="carousel"]')).toContainText(
          'No products found'
        )
      })

      await test.step('APP-PAGES-GALLERY-032: every product is a slide of one walkable track', async () => {
        await executeQuery(THREE_PRODUCTS)
        await page.goto('/products')
        await expectEveryProductOnAWalkableTrack(page)
      })

      await test.step("APP-PAGES-GALLERY-037: each card is shadcn/ui's Card with a bleeding cover", async () => {
        await startServerWithSchema(portfolioApp, { freshDatabase: true })
        await executeQuery(PORTFOLIO_ROWS)
        await page.goto('/portfolio')
        await expect(page.locator('[data-role="gallery-card"][data-slot="card"]')).toHaveCount(3)
        const card = portfolioCard(page, 'Orchard packaging')
        const cardBox = await card.boundingBox()
        const coverBox = await card.locator('img').first().boundingBox()
        expect(Math.abs((coverBox?.y ?? -100) - (cardBox?.y ?? 0))).toBeLessThanOrEqual(1)
        await expect(card.locator('[data-slot="card-content"]')).toContainText('Vergers du Lot')
      })

      await test.step('APP-PAGES-GALLERY-038: a card is on the card ground, edged by a ring', async () => {
        const card = portfolioCard(page, 'Orchard packaging')
        await expectTokenBound(card, 'background-color', GALLERY_CARD)
        await expectBoxShadowDrawn(card, true)
      })

      await test.step("APP-PAGES-GALLERY-039: an empty gallery is shadcn/ui's Empty", async () => {
        await page.goto('/archive')
        await expect(
          page.locator('[data-component="gallery"] [data-slot="empty"] [data-slot="empty-title"]')
        ).toHaveText('No retired project yet. Retire one from the portfolio.')
      })

      await test.step('APP-PAGES-GALLERY-040: a flex in a card draws its children from the card record, side by side', async () => {
        await startServerWithSchema(recipeBoxApp, { freshDatabase: true })
        await executeQuery(RECIPE_ROWS)
        await page.goto('/recipes')
        const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
        await expect(cards).toHaveCount(2)
        const content = cards
          .filter({ hasText: 'Leek and potato soup' })
          .locator('[data-slot="card-content"]')
        const name = content.getByRole('heading', { name: 'Leek and potato soup' })
        const time = content.getByText('45 min', { exact: true })
        await expect(name).toBeVisible()
        await expect(time).toBeVisible()
        const [nameBox, timeBox] = [await name.boundingBox(), await time.boundingBox()]
        expect(timeBox?.x ?? 0).toBeGreaterThan((nameBox?.x ?? 0) + (nameBox?.width ?? 0) - 1)
        await expect(page.locator('[data-component="gallery"]')).not.toContainText('$record')
      })
    }
  )

  /**
   * A `layout: carousel` a `gallery` refuses.
   *
   * A walkable track is its own type, `carousel` — the name shadcn/ui gives
   * it — so the gallery's `layout` has only its two grid arrangements. The
   * retired value is assembled from pieces so no migration sweep over this
   * file rewrites the very input the assertion exists to refuse.
   */
  test(
    'APP-PAGES-GALLERY-012: layout: carousel on a gallery is refused at boot, naming type: carousel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the catalogue gallery with a track spelled as a layout
      const retiredLayout = ['car', 'ousel'].join('')
      const retiredConfig = {
        ...gallerySchema,
        pages: [
          {
            ...gallerySchema.pages[0],
            components: [{ ...gallerySchema.pages[0].components[0], layout: retiredLayout }],
          },
        ],
      } as unknown as Parameters<typeof startServerWithSchema>[0]

      // WHEN: the app boots
      // THEN: the boot fails, and the message names the type that replaces the
      // value — the whole migration is that one rename
      await expect(startServerWithSchema(retiredConfig)).rejects.toThrow(
        /`layout: carousel` is now its own type: use `type: carousel`\./
      )

      // AND: the two grid arrangements still boot, so the refusal is about that value and not about
      // the key
      await startServerWithSchema({
        ...gallerySchema,
        pages: [
          {
            ...gallerySchema.pages[0],
            components: [{ ...gallerySchema.pages[0].components[0], layout: 'masonry' as const }],
          },
        ],
      } as unknown as Parameters<typeof startServerWithSchema>[0])
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 3: Paging that loses no record (APP-PAGES-GALLERY-013..015)
  //
  // A gallery pages through `dataSource.pagination` and has no `pagination` key
  // of its own. `pageSize` alone narrows what the grid DRAWS, so the
  // style is what decides whether the rest of the set is reachable at all.
  // These three pin the property that makes the choice safe: whatever is
  // declared, every bound record stays reachable.
  //
  // 015 is the control, and it is what stops 013 and 014 passing vacuously — it
  // proves an absent pager is caused by the config rather than by a gallery that
  // never draws one.
  // ───────────────────────────────────────────────────────────────────────────

  const pagingFields = [
    { name: 'name', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
  ] as const

  /** 15 products against a page size of 12 — one full page and a short second. */
  const fifteenProducts = Array.from({ length: 15 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    return `INSERT INTO products (name, slug) VALUES ('Product ${n}', 'product-${n}')`
  })

  /**
   * The same 15, for a step that is not the first in its test.
   *
   * The leading DELETE is what keeps a multi-step regression honest. A test may
   * restart the server, but it keeps its DATABASE — `startServerWithSchema`
   * reuses the one `executeQuery` already created — so three steps each seeding
   * `fifteenProducts` leave 45 rows in one table, and "page 2 draws the short
   * remainder" silently becomes "page 2 draws twelve more". Each step below
   * restates the set it reasons about rather than inheriting the previous one's.
   *
   * A DELETE rather than the `resetPublicSchema()` its sibling regression opens
   * with, and the difference is the schemas: that one walks sub-stories whose
   * `products` has a different COLUMN SHAPE each time, so the table has to be
   * dropped before the engine can recreate it. All three schemas here declare
   * the same two fields, so only the rows are stale — and a DELETE says that,
   * where a schema drop would imply a change that is not happening.
   */
  const reseedFifteenProducts = ['DELETE FROM products', ...fifteenProducts]

  const numberedSchema = {
    name: 'gallery-numbered-app',
    tables: [
      {
        name: 'products',
        fields: pagingFields,
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '9',
        name: 'paged-gallery',
        path: '/products/paged',
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'products', pagination: { pageSize: 12, style: 'numbered' } },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          },
        ],
      },
    ],
  } as const

  const infiniteSchema = {
    name: 'gallery-infinite-app',
    tables: [
      {
        name: 'products',
        fields: pagingFields,
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '10',
        name: 'scrolling-gallery',
        path: '/products/scrolling',
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'products', pagination: { pageSize: 12, style: 'infinite' } },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          },
        ],
      },
    ],
  } as const

  const unpagedSchema = {
    name: 'gallery-unpaged-app',
    tables: [
      {
        name: 'products',
        fields: pagingFields,
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '11',
        name: 'whole-gallery',
        path: '/products/whole',
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'products' },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-GALLERY-013: style: numbered renders a numbered pager reaching every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a gallery paging 15 products 12 at a time, in the numbered style
      await startServerWithSchema(numberedSchema)
      await executeQuery(fifteenProducts)

      // WHEN: the visitor opens the gallery
      await page.goto('/products/paged')

      // THEN: the first page is drawn, and a pager says so. Without a pager, three products would
      // be present in the table, absent from the page, and nothing on screen would admit it.
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(12)
      const pager = page.getByRole('navigation', { name: /pagination/i })
      await expect(pager).toBeVisible()
      await expect(pager.locator('[aria-current="page"]')).toHaveText('1')

      // AND: this is the numbered style, not the button one
      await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)

      // WHEN: the visitor asks for the second page
      await pager.getByRole('button', { name: '2', exact: true }).click()

      // THEN: the short remainder is drawn and the pager follows the move
      await expect(cards).toHaveCount(3)
      await expect(pager.locator('[aria-current="page"]')).toHaveText('2')
      await expect(page.getByRole('heading', { name: 'Product 15' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GALLERY-014: style: infinite draws no numbered pager and loses no record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a gallery declaring `infinite` over 15 products, 12 to a page.
      // How it loads as the reader scrolls is APP-PAGES-GALLERY-036; this
      // criterion pins what it must never do whether or not the reader scrolls.
      await startServerWithSchema(infiniteSchema)
      await executeQuery(fifteenProducts)

      // WHEN: the visitor opens the gallery
      await page.goto('/products/scrolling')

      // THEN: the first page is drawn as one growing set, not page 1 of a
      // numbered pager
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(12)
      await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)

      // WHEN: the visitor asks for the rest without scrolling, through the Load
      // more control the style keeps
      await page.getByRole('button', { name: /load more/i }).click()

      // THEN: the remainder is appended under the first page — every bound
      // record reachable, none of them hidden behind a gesture
      await expect(cards).toHaveCount(15)
      await expect(page.getByRole('heading', { name: 'Product 01', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Product 15' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GALLERY-015: an omitted pagination draws every record and no pager',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same 15 products, and a gallery declaring no `pagination`
      await startServerWithSchema(unpagedSchema)
      await executeQuery(fifteenProducts)

      // WHEN: the visitor opens the gallery
      await page.goto('/products/whole')

      // THEN: all fifteen are drawn at once — paging is opt-in
      await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(15)

      // AND: no pager and no Load More. This is the control for 013 and 014: it
      // is what makes their pager assertions mean "the declared style drew this"
      // rather than "a gallery always draws one".
      await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GALLERY-016: a gallery whose records the visitor may not read is withheld from the page instead of left on a loading skeleton',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a public showcase page with two galleries — one reading a table
      // with no permissions block (so not readable signed out), one reading a
      // table opened to everyone — each holding one row
      await startServerWithSchema(forbiddenGalleryApp)
      await executeQuery([
        "INSERT INTO products (name, price) VALUES ('Carnet relié main', 38)",
        "INSERT INTO workshops (title) VALUES ('Reliure japonaise')",
      ])
      const productReads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/products/records')) productReads.push(request.url())
      })

      // WHEN: an anonymous visitor opens the page
      await page.goto('/showcase')

      // THEN: the readable gallery draws its row — the page did render its
      // galleries for this visitor (control)
      const galleries = page.locator('[data-component="gallery"]')
      await expect(galleries.getByRole('heading', { name: 'Reliure japonaise' })).toBeVisible()

      // AND: the unreadable gallery is not on the page at all — no second
      // gallery, no skeleton, no empty message standing in for it
      await expect(galleries).toHaveCount(1)
      await expect(page.locator('.animate-pulse')).toHaveCount(0)
      await expect(page.getByText('Aucune création à montrer pour le moment')).toHaveCount(0)

      // AND: nothing of the unreadable table reaches the browser, neither in the
      // served markup nor through a client fetch
      expect(await page.content()).not.toContain('Carnet relié main')
      expect(productReads).toEqual([])
    }
  )

  test(
    'APP-PAGES-GALLERY-017: an avatar in a gallery card draws that card record person',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a register whose card carries `avatar: label $record.holder`
      await startServerWithSchema(gallerySlotsApp)
      await executeQuery(GALLERY_SLOT_ROWS)

      // WHEN: the reader opens the gallery
      await page.goto('/gallery')
      await expect(assetCard(page, 'MacBook Pro 14')).toBeVisible()

      // THEN: each card draws an avatar, named by its type, with its own
      // holder's initials
      const laptopAvatar = assetCard(page, 'MacBook Pro 14').locator(
        '[data-component-type="avatar"]'
      )
      await expect(laptopAvatar).toHaveCount(1)
      await expect(laptopAvatar).toContainText('TF')
      await expect(
        assetCard(page, 'Renault Kangoo van').locator('[data-component-type="avatar"]')
      ).toContainText('NB')
    }
  )

  test(
    'APP-PAGES-GALLERY-018: a qr-code in a gallery card encodes that card record value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same register, whose card carries `qr-code: value $record.asset_tag`
      await startServerWithSchema(gallerySlotsApp)
      await executeQuery(GALLERY_SLOT_ROWS)

      // WHEN: the reader opens the gallery
      await page.goto('/gallery')
      await expect(assetCard(page, 'MacBook Pro 14')).toBeVisible()

      // THEN: each card draws one symbol encoding its own tag
      const laptopQr = assetCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
      await expect(laptopQr).toHaveCount(1)
      await expect(laptopQr).toHaveAttribute('data-qr-value', 'AR-0262')
      await expect(laptopQr.locator('svg')).toHaveCount(1)
      await expect(
        assetCard(page, 'Renault Kangoo van').locator('[data-component-type="qr-code"]')
      ).toHaveAttribute('data-qr-value', 'AR-0118')
    }
  )

  test(
    'APP-PAGES-GALLERY-019: a data component placed in a gallery card is refused at boot, naming the card slot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a gallery whose card carries a list filtered on the signed-in user
      // WHEN: the app boots
      const message = await startServerWithSchema(galleryWithDataComponentApp()).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming the slot and the component type
      expect(message, 'a data component in a card slot must be refused').not.toBe('')
      expect(message).toMatch(/galleryCard\.children/)
      expect(message).toContain('list')
    }
  )

  test(
    'APP-PAGES-GALLERY-020: a card that opens a record is a link to it, stamped as a card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an index of two essays whose cards open /blog/<slug>
      await startServerWithSchema(essayIndexApp)
      await executeQuery(ESSAY_ROWS)

      // WHEN: a reader opens the index
      await page.goto('/')

      // THEN: the gallery draws one card per essay, each stamped as a card
      const cards = page.locator('[data-component-type="gallery"] [data-component-type="card"]')
      await expect(cards).toHaveCount(ESSAYS.length)

      // AND: each card holds a real link to its essay, which a reader can open
      // in a new tab and a crawler can follow
      for (const [index, [title, slug]] of ESSAYS.entries()) {
        const card = cards.nth(index)
        await expect(card, title).toContainText(title)
        await expect(card.locator(`a[href="/blog/${slug}"]`), title).toHaveCount(1)
      }

      // AND: following the first link opens the first essay's address
      await cards.first().locator('a[href]').first().click()
      await expect(page).toHaveURL('/blog/your-app-is-a-config-file')
    }
  )

  test(
    'APP-PAGES-GALLERY-021: an attachment field named as the cover shows that file, never its object text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: two essays whose `cover` attachments are stored files
      await startServerWithSchema(essayIndexApp)
      for (const key of ['cover-config-file.png', 'cover-backup.png']) {
        await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
      }
      await executeQuery(ESSAY_ROWS)

      // WHEN: an anonymous reader opens the index
      await page.goto('/')
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards).toHaveCount(ESSAYS.length)

      // THEN: each card's cover is the stored file, loaded — not "[object Object]"
      for (const [index, [title]] of ESSAYS.entries()) {
        const cover = cards.nth(index).locator('img').first()
        await expect(cover, title).toBeVisible()
        expect(await cover.getAttribute('src'), title).not.toContain('[object Object]')
        await expect
          .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth), {
            message: title,
          })
          .toBeGreaterThan(0)
      }
    }
  )

  // A gallery card's QR is drawn by the same card template as a kanban card's
  // (`APP-PAGES-KANBAN-030`), and a size declared on it means what it means on a page QR.
  const galleryQrSizeApp = {
    ...gallerySlotsApp,
    name: 'gallery-card-qr-size-app',
    pages: [
      {
        name: 'labels',
        path: '/labels',
        meta: { lang: 'en-US', title: 'Labels', description: 'Printable asset labels' },
        components: [
          {
            type: 'gallery',
            dataSource: { table: 'assets' },
            galleryCard: {
              children: [
                { type: 'text', element: 'h3', content: '$record.title' },
                {
                  type: 'qr-code',
                  value: '$record.asset_tag',
                  size: 96,
                  props: { className: 'asset-qr', 'aria-label': 'Asset tag' },
                },
              ],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-GALLERY-022: a qr-code in a gallery card is drawn at the size it declares, as a board card QR is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an asset register whose card QR declares `size: 96`
      await startServerWithSchema(galleryQrSizeApp)
      await executeQuery(GALLERY_SLOT_ROWS)

      // WHEN: the reader opens the labels gallery
      await page.goto('/labels')
      const card = assetCard(page, 'MacBook Pro 14')
      const cardQr = card.locator('[data-component-type="qr-code"]')
      await expect(cardQr).toHaveAttribute('data-qr-value', 'AR-0262')
      const symbol = cardQr.locator('svg')
      await expect(symbol).toHaveCount(1)

      // THEN (control): the class the author wrote reaches the QR host
      await expect(cardQr).toHaveClass(/\basset-qr\b/)

      // AND: the symbol is drawn at 96 px, not stretched to the card's width
      await expect(symbol).toHaveAttribute('width', '96')
      const symbolBox = await symbol.boundingBox()
      const cardBox = await card.boundingBox()
      expect(cardBox?.width ?? 0, 'the card is wider than the symbol').toBeGreaterThan(150)
      expect(symbolBox?.width).toBeCloseTo(96, 0)
      expect(symbolBox?.height).toBeCloseTo(96, 0)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A card click stays on this site (APP-PAGES-GALLERY-023)
  //
  // A navigating card is a link whose address is the card path filled with
  // the record's values, and its hover overlay button follows its own filled
  // path. Like a list item click, both keep only a path on this site: a value
  // of `//evil.example/…`, `https://evil.example/…` or `javascript:…` draws
  // no link and does not navigate.
  // ─────────────────────────────────────────────────────────────────────────

  /** A resources gallery whose card and overlay button both open the record's `page` value. */
  const resourceGalleryApp = {
    name: 'gallery-card-path-safety-app',
    tables: [
      {
        name: 'resources',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'page', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'resources',
        path: '/resources',
        meta: { lang: 'en-US', title: 'Resources', description: 'Team resources' },
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'resources', sort: [{ field: 'id', direction: 'asc' as const }] },
            galleryCard: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              onClick: { type: 'navigate' as const, path: '$record.page' },
              hoverOverlay: {
                children: [
                  {
                    type: 'button',
                    content: 'Open',
                    action: { type: 'navigate', path: '$record.page' },
                  },
                ],
              },
            },
          },
        ],
      },
      {
        name: 'onboarding',
        path: '/handbook/onboarding',
        meta: { lang: 'en-US', title: 'Onboarding', description: 'The onboarding handbook' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Onboarding handbook' },
        ],
      },
    ],
  }

  const RESOURCE_ROWS = [
    "INSERT INTO resources (title, page) VALUES ('Onboarding handbook', '/handbook/onboarding')",
    "INSERT INTO resources (title, page) VALUES ('Partner portal', '//evil.example/phish')",
    "INSERT INTO resources (title, page) VALUES ('Vendor login', 'https://evil.example/login')",
    "INSERT INTO resources (title, page) VALUES ('Quick fix', 'javascript:alert(document.domain)')",
  ]

  /** The three resources whose `page` value is not a path on this site. */
  const OFF_SITE_RESOURCES = ['Partner portal', 'Vendor login', 'Quick fix']

  test(
    'APP-PAGES-GALLERY-023: a card or overlay navigate path whose record value points off-site or at a script neither links nor navigates, while a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a gallery whose card and overlay button open the record's
      // `page` value, with one resource on this site and three whose value
      // leaves it — a protocol-relative address, an absolute one, and a script
      await startServerWithSchema(resourceGalleryApp)
      await executeQuery(RESOURCE_ROWS)
      const exits = await watchOffSiteExits(page)

      // WHEN: the reader opens the gallery
      await page.goto('/resources')
      const gallery = page.locator('[data-component="gallery"]')

      // THEN (control): the on-site card is a link to its page
      await expect(
        galleryCardNamed(page, 'Onboarding handbook').locator('a[href="/handbook/onboarding"]')
      ).toHaveCount(1)

      // AND: no card links off-site or to a script
      await expect(gallery.locator('a[href*="evil.example"]')).toHaveCount(0)
      await expect(gallery.locator('a[href^="javascript:"]')).toHaveCount(0)

      // WHEN: the reader clicks each off-site card, then its overlay button
      for (const title of OFF_SITE_RESOURCES) {
        const card = galleryCardNamed(page, title)
        await card.click()
        await card.hover()
        await card.getByRole('button', { name: 'Open' }).click()
        // THEN: the reader is still on the gallery
        await expect(page, title).toHaveURL(/\/resources$/)
      }

      // WHEN (control): the reader opens the on-site resource from its overlay button
      const onSite = galleryCardNamed(page, 'Onboarding handbook')
      await onSite.hover()
      await onSite.getByRole('button', { name: 'Open' }).click()

      // THEN: it navigates — the overlay button does follow its path
      await expect(page).toHaveURL(/\/handbook\/onboarding$/)
      await expect(page.getByRole('heading', { name: 'Onboarding handbook' })).toBeVisible()

      // AND: no click tried to leave for another site or ran a script
      expect(exits).toEqual([])
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A card click opens the record in a drawer, and nothing else validates
  // (APP-PAGES-GALLERY-024, -025)
  //
  // A gallery card takes the board card's two verbs: `navigate`, and `onClick: { action:
  // 'openSheet', component }`, the shape a board card and a grid row click take. Every other action
  // (`crud`, `toast`, …) is refused at boot.
  // ─────────────────────────────────────────────────────────────────────────

  /** The directory's gallery: each card opens its person in the `person-detail` drawer. */
  const directoryGallery = {
    type: 'gallery' as const,
    dataSource: { table: 'people', sort: [{ field: 'id', direction: 'asc' as const }] },
    galleryCard: {
      children: [{ type: 'text', element: 'h2', content: '$record.name' }],
      onClick: { action: 'openSheet' as const, component: 'person-detail' },
    },
  }

  /** A staff directory whose cards open the person in a drawer on the page. */
  const directoryApp = {
    name: 'gallery-card-drawer-app',
    tables: [
      {
        // Its own id, apart from the resources gallery's table: the rollup
        // boots both apps on one database, and a shared id reads as a rename.
        id: 2,
        name: 'people',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'name', type: 'single-line-text' as const },
          { name: 'role', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'directory',
        path: '/directory',
        meta: { lang: 'en-US', title: 'Directory', description: 'Everyone on the team' },
        components: [
          directoryGallery,
          {
            type: 'sheet' as const,
            id: 'person-detail',
            canEdit: false,
            props: { title: 'Person' },
            dataSource: { table: 'people' },
            recordFields: [
              { name: 'name', type: 'single-line-text', label: 'Name' },
              { name: 'role', type: 'single-line-text', label: 'Role' },
            ],
          },
        ],
      },
    ],
  }

  const PEOPLE_ROWS = [
    "INSERT INTO people (name, role) VALUES ('Nadia Ferreira', 'Treasurer')",
    "INSERT INTO people (name, role) VALUES ('Omar Haddad', 'Head of Finance')",
  ]

  /** The directory with a card click the card cannot perform: a record creation. */
  const directoryWithCrudClickApp = (): AppEncoded => {
    const [page] = directoryApp.pages
    const crudGallery = {
      ...directoryGallery,
      galleryCard: {
        ...directoryGallery.galleryCard,
        onClick: { type: 'crud', operation: 'create', table: 'people' },
      },
    }
    return {
      ...directoryApp,
      pages: [{ ...page, components: [crudGallery, ...page!.components.slice(1)] }],
    } as unknown as AppEncoded
  }

  test(
    'APP-PAGES-GALLERY-024: a card with onClick openSheet opens that record in the named drawer, which stays closed until a card is clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a directory whose cards open the `person-detail` drawer, and
      // two people
      await startServerWithSchema(directoryApp)
      await executeQuery(PEOPLE_ROWS)

      // WHEN: the reader opens the directory
      await page.goto('/directory')
      await expect(galleryCardNamed(page, 'Omar Haddad')).toBeVisible()

      // THEN: the drawer is not open on arrival — it is a target of the cards,
      // not a panel of the page
      await expect(page.getByRole('dialog', { name: 'Person' })).toHaveCount(0)

      // WHEN: the reader clicks Omar's card
      await galleryCardNamed(page, 'Omar Haddad').click()

      // THEN: the drawer opens on Omar, not on the other card's person
      const drawer = page.getByRole('dialog', { name: 'Person' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Omar Haddad')
      await expect(drawer).toContainText('Head of Finance')
      await expect(drawer).not.toContainText('Nadia Ferreira')

      // AND: the address names the record, as a board card click does, so the
      // opened person is a link
      await expect(page).toHaveURL(/[?&]record=2\b/)
    }
  )

  test(
    'APP-PAGES-GALLERY-025: a card onClick other than navigate or openSheet is refused at boot, naming the card click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a directory whose card click would create a record — an action
      // a card click never performs
      // WHEN: the app boots
      // THEN: it is refused, naming the card's click
      await expect(startServerWithSchema(directoryWithCrudClickApp())).rejects.toThrow(/onClick/)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A cover is drawn only from an address a page may load (APP-PAGES-GALLERY-026)
  //
  // A cover naming an attachment field reads the file it holds. A cover typed
  // as text — a URL column, a literal, a `$record.*` template — is drawn only
  // when the filled value is a web address (`http(s)`, without credentials) or
  // a path on this site. A script, an inline document, an address on another
  // site written without its scheme, or a path that escapes the site draws no
  // cover.
  // ─────────────────────────────────────────────────────────────────────────

  /** A photo desk whose gallery cover is the address typed in `photo`. */
  const photoDeskApp = {
    name: 'gallery-cover-safety-app',
    tables: [
      {
        name: 'photos',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'photo', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'photo-desk',
        path: '/photos',
        meta: { lang: 'en-US', title: 'Photo desk', description: 'Photos for the next issue' },
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'photos' },
            galleryCard: {
              coverImage: '$record.photo',
              children: [
                { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              ],
            },
          },
        ],
      },
    ],
  }

  const PHOTO_DESK_ROWS = [
    "INSERT INTO photos (title, photo) VALUES ('Harbour at dawn', 'https://images.example.com/harbour.jpg')",
    "INSERT INTO photos (title, photo) VALUES ('Studio portrait', '/uploads/portrait.png')",
    "INSERT INTO photos (title, photo) VALUES ('Script cover', 'javascript:alert(document.domain)')",
    "INSERT INTO photos (title, photo) VALUES ('Inline page', 'data:text/html,<script>alert(1)</script>')",
    "INSERT INTO photos (title, photo) VALUES ('Mirror site', '//evil.example/x.png')",
    "INSERT INTO photos (title, photo) VALUES ('Backslash host', '/\\evil.example/x.png')",
    "INSERT INTO photos (title, photo) VALUES ('Borrowed login', 'https://user:secret@evil.example/x.png')",
  ]

  test(
    'APP-PAGES-GALLERY-026: a text cover whose record value is a script, an inline document or an address off this site draws no image, while a web address or a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a photo desk whose gallery cover is the address typed in each
      // photo's `photo` column — two a page may load, five it must not
      await startServerWithSchema(photoDeskApp)
      await executeQuery(PHOTO_DESK_ROWS)

      // WHEN: the editor opens the photo desk
      await page.goto('/photos')

      // THEN: the web address and the path on this site are drawn as covers,
      // and the other five cards show no cover at all
      await expectOnlySafeCoversDrawn(page)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A cover loads lazily unless the author marks it eager (APP-PAGES-GALLERY-028)
  //
  // A cover loads lazily by default, like every image that is not a hero, and `galleryCard.loading:
  // eager` fetches it with the page for a gallery whose first cards open the screen.
  // ─────────────────────────────────────────────────────────────────────────

  /** A publication with a front page of lead stories and an archive of older ones. */
  const coverLoadingApp = {
    name: 'gallery-cover-loading-app',
    tables: [
      {
        name: 'stories',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'headline', type: 'single-line-text' as const },
          { name: 'picture', type: 'url' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'front-page',
        path: '/',
        meta: { lang: 'en-US', title: 'Front page', description: 'Lead stories' },
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'stories' },
            galleryCard: {
              coverImage: '$record.picture',
              loading: 'eager' as const,
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.headline' },
              ],
            },
          },
        ],
      },
      {
        name: 'archive',
        path: '/archive',
        meta: { lang: 'en-US', title: 'Archive', description: 'Older stories' },
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'stories' },
            galleryCard: {
              coverImage: '$record.picture',
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.headline' },
              ],
            },
          },
        ],
      },
    ],
  }

  const COVER_LOADING_ROWS = [
    "INSERT INTO stories (headline, picture) VALUES ('Harbour reopens after the storm', 'https://images.example.com/harbour.jpg')",
    "INSERT INTO stories (headline, picture) VALUES ('Night market returns to the square', 'https://images.example.com/market.jpg')",
    "INSERT INTO stories (headline, picture) VALUES ('Library extends its opening hours', 'https://images.example.com/library.jpg')",
  ]

  test(
    'APP-PAGES-GALLERY-028: a gallery cover loads lazily by default, and eagerly when the card declares loading eager',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same three stories shown on a front page whose covers are
      // marked eager, and on an archive that says nothing about loading
      await startServerWithSchema(coverLoadingApp)
      await executeQuery(COVER_LOADING_ROWS)

      // WHEN: a reader opens the archive
      await page.goto('/archive')

      // THEN: every cover waits until it nears the viewport
      expect(await coverLoadingAttributes(page)).toEqual(['lazy', 'lazy', 'lazy'])

      // WHEN: a reader opens the front page
      await page.goto('/')

      // THEN: every cover is fetched with the page
      expect(await coverLoadingAttributes(page)).toEqual(['eager', 'eager', 'eager'])
    }
  )

  // An `image` child of a gallery card naming an attachment field reads the file it holds, exactly
  // as a cover does (`-021`) and as a board card's image child does (`APP-PAGES-KANBAN-038`): both
  // cards are drawn by the one card template.
  const essayIndexWithImageChildApp = {
    ...essayIndexApp,
    pages: [
      {
        ...essayIndexPage,
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'posts', sort: [{ field: 'id', direction: 'asc' as const }] },
            galleryCard: {
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
                { type: 'image' as const, src: '$record.cover', alt: '$record.title' },
              ],
              onClick: { type: 'navigate' as const, path: '/blog/$record.slug' },
            },
          },
        ],
      },
    ],
  }

  /** Each essay's card draws exactly one image: its stored cover, loaded. */
  const expectEachCardImageIsStoredCover = async (page: Page): Promise<void> => {
    const cards = page.locator('[data-component-type="gallery"] [data-component-type="card"]')
    await expect(cards).toHaveCount(ESSAYS.length)
    const keys = ['cover-config-file.png', 'cover-backup.png'] as const
    for (const [index, [title]] of ESSAYS.entries()) {
      const key = keys[index] ?? 'missing-key'
      const image = cards.nth(index).locator('img')
      await expect(image, title).toHaveCount(1)
      const src = (await image.getAttribute('src')) ?? ''
      expect(src, title).not.toContain('[object Object]')
      expect(src, title).toContain(key)
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth), {
          message: title,
        })
        .toBeGreaterThan(0)
    }
  }

  test(
    'APP-PAGES-GALLERY-027: an image child whose source names an attachment field shows the stored file, never its object text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: the essay index, drawing each essay's `cover` attachment as an
      // image child of the card body instead of its cover, both files stored
      await startServerWithSchema(essayIndexWithImageChildApp)
      for (const key of ['cover-config-file.png', 'cover-backup.png']) {
        await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
      }
      await executeQuery(ESSAY_ROWS)

      // WHEN: an anonymous reader opens the index
      await page.goto('/')

      // THEN: each card's one image is that essay's stored cover, loaded
      await expectEachCardImageIsStoredCover(page)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A file that is not an image gives a card no cover (APP-PAGES-GALLERY-029, -030)
  //
  // A card draws a picture only from an image file; any other file gives it no image at all — the
  // card reads as one whose attachment is empty (DEC-231). An attachment is an image when the type
  // recorded with it says so, else when its file name does.
  // ─────────────────────────────────────────────────────────────────────────

  /** A tiny PDF and a Word document: real files a browser cannot draw as an image. */
  const MENU_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  )
  const CONTRACT_DOCX = Buffer.from('504b0304140000000800', 'hex')

  /** A venue kit: each resource carries one stored file, drawn as the card's cover or body image. */
  const venueKitApp = (card: Record<string, unknown>) => ({
    name: 'gallery-non-image-cover-app',
    tables: [
      {
        name: 'resources',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'file', type: 'single-attachment' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'venue-kit',
        path: '/venue-kit',
        meta: { lang: 'en-US', title: 'Venue kit', description: 'Everything a booker needs' },
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'resources' },
            galleryCard: {
              children: [
                { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              ],
              ...card,
            },
          },
        ],
      },
    ],
  })

  /** One photo, one PDF, one Word document — the kit a venue hands a booker. */
  const VENUE_KIT = [
    { title: 'Terrace at dusk', key: 'terrace-dusk.png', body: ONE_PIXEL_PNG, mime: 'image/png' },
    { title: 'Tasting menu', key: 'tasting-menu.pdf', body: MENU_PDF, mime: 'application/pdf' },
    {
      title: 'Booking contract',
      key: 'booking-contract.docx',
      body: CONTRACT_DOCX,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  ] as const

  /** Store every file of the kit, then seed one resource per file. */
  const seedVenueKit = async (
    storage: StorageTestHelper,
    executeQuery: ExecuteQueryFn
  ): Promise<void> => {
    for (const resource of VENUE_KIT) {
      await storage.uploadFile(resource.key, resource.body, resource.mime, 'system')
    }
    await executeQuery(
      VENUE_KIT.map(
        (resource) =>
          `INSERT INTO resources (title, file) VALUES ('${resource.title}', '${resource.key}')`
      )
    )
  }

  test(
    'APP-PAGES-GALLERY-029: a cover naming an attachment field whose file is a PDF or a Word document draws no cover and no broken image, while a card whose file is an image shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: a venue kit whose gallery cover is each resource's `file`
      // attachment — a photo, a PDF menu and a Word contract, all stored
      await startServerWithSchema(venueKitApp({ coverImage: '$record.file' }))
      await seedVenueKit(storage, executeQuery)

      // WHEN: a booker opens the kit
      await page.goto('/venue-kit')

      // THEN: the photo is its card's cover, and the menu's and the contract's cards are drawn with
      // no cover at all, rather than an image that cannot load.
      await expectOnlyTheImageFileDrawn(page)
    }
  )

  test(
    'APP-PAGES-GALLERY-030: an image child naming an attachment field whose file is a PDF or a Word document draws no image, while a card whose file is an image shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: the same kit, drawing each resource's `file` as an image child
      // of the card body instead of its cover
      await startServerWithSchema(
        venueKitApp({
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
            { type: 'image' as const, src: '$record.file', alt: '$record.title' },
          ],
        })
      )
      await seedVenueKit(storage, executeQuery)

      // WHEN: a booker opens the kit
      await page.goto('/venue-kit')

      // THEN: only the photo's card draws an image; the other two draw none
      await expectOnlyTheImageFileDrawn(page)
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: a bounded gallery', () => {
  test(
    'APP-PAGES-GALLERY-031: should draw no more cards than the gallery limit, the first ones in its sort order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: five essays, and a front page bounded to the three newest
      await startServerWithSchema(latestEssaysApp)
      await executeQuery(FIVE_ESSAYS)

      // WHEN: a reader opens the front page
      await page.goto('/')

      // THEN: exactly three cards are drawn — the three newest
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards).toHaveCount(3)
      await expect(galleryCardNamed(page, 'Notes on a quiet release')).toHaveCount(1)
      await expect(galleryCardNamed(page, 'Self-hosting is a maintenance budget')).toHaveCount(1)
      await expect(galleryCardNamed(page, 'The backup you have never restored')).toHaveCount(0)
    }
  )
})

/**
 * `type: carousel` — the shadcn name for the walkable track (APP-PAGES-GALLERY-032..035).
 *
 * `-012` refuses the track's old spelling (`gallery` + `layout: carousel`). These pin the type
 * itself: the gallery's binding, card template and empty state, with no `layout` key, and a refusal
 * naming the replacement for each grid-only key.
 *
 * Typed loosely on purpose: the literal joins the component union with its
 * renderer, and the refusal cases carry keys the type refuses.
 */
const carouselApp = (overrides: Record<string, unknown>) =>
  ({
    name: 'carousel-test-app',
    tables: [
      {
        name: 'products',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'image', type: 'url' },
          { name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'product-track',
        path: '/products',
        components: [
          {
            type: 'carousel',
            dataSource: { table: 'products', sort: [{ field: 'created_at', direction: 'desc' }] },
            galleryCard: {
              coverImage: '$record.image',
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
            },
            emptyMessage: 'No products found',
            ...overrides,
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

const THREE_PRODUCTS = [
  "INSERT INTO products (name, image, created_at) VALUES ('Wireless Mouse', 'https://images.example.com/mouse.jpg', '2025-06-01 10:00:00')",
  "INSERT INTO products (name, image, created_at) VALUES ('Mechanical Keyboard', 'https://images.example.com/keyboard.jpg', '2025-06-10 14:00:00')",
  "INSERT INTO products (name, image, created_at) VALUES ('USB-C Hub', 'https://images.example.com/hub.jpg', '2025-06-15 09:00:00')",
]

/** The carousel's walk: every record is a slide, and its own control advances it. */
const expectEveryProductOnAWalkableTrack = async (page: Page): Promise<void> => {
  const carousel = page.locator('[data-component-type="carousel"]')

  // Every bound record is a slide. A track that drew only the visible slide
  // would cut a bound list without telling the reader.
  await expect(carousel.getByRole('list')).toHaveCount(1)
  await expect(carousel.getByRole('listitem')).toHaveCount(3)
  for (const name of ['Wireless Mouse', 'Mechanical Keyboard', 'USB-C Hub']) {
    await expect(carousel, name).toContainText(name)
  }

  // The track is walked by its own control, and the control is reachable
  // without a pointer — a carousel only an arrow click can advance is
  // unreachable to a keyboard.
  const next = carousel.getByRole('button', { name: /next/i })
  await expect(next).toBeVisible()
  await next.focus()
  await page.keyboard.press('Enter')
  await expect(carousel.getByRole('listitem')).toHaveCount(3)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: the carousel type', () => {
  test(
    'APP-PAGES-GALLERY-032: type: carousel draws every bound record on one track its own controls and the keyboard walk',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a product track declared as `type: carousel` — no `layout` key
      await startServerWithSchema(carouselApp({}))
      await executeQuery(THREE_PRODUCTS)

      // WHEN: a shopper opens the page
      await page.goto('/products')

      // THEN: the three products are slides of one track, walkable by its
      // control and by the keyboard
      await expectEveryProductOnAWalkableTrack(page)
    }
  )

  test(
    'APP-PAGES-GALLERY-033: a carousel bound to a table with no matching record shows its emptyMessage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same track over a table that holds nothing yet
      await startServerWithSchema(carouselApp({}))

      // WHEN: a shopper opens the page
      await page.goto('/products')

      // THEN: the track says so in the words the author chose, and draws no
      // slide — an empty track with arrows would read as a broken page
      const carousel = page.locator('[data-component-type="carousel"]')
      await expect(carousel).toContainText('No products found')
      await expect(carousel.getByRole('listitem')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GALLERY-034: layout on a carousel is refused at boot, saying to drop the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a carousel that still carries the key the old spelling
      // needed — even naming the value it already is
      for (const layout of ['carousel', 'grid'] as const) {
        // THEN: the boot fails, and the message says the key has nothing to do
        await expect(startServerWithSchema(carouselApp({ layout })), layout).rejects.toThrow(
          /`layout`[\s\S]*a `carousel` is always one track; drop the key/
        )
      }
    }
  )

  test(
    'APP-PAGES-GALLERY-035: gridColumns and featured on a carousel are refused at boot, naming type: gallery',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the two keys that only mean something on a grid
      const gridOnly = [
        ['gridColumns', { mobile: 1, lg: 3 }],
        ['featured', 'first'],
      ] as const

      for (const [key, value] of gridOnly) {
        // WHEN: one of them is declared on a carousel
        // THEN: the boot fails, naming the type that keeps it
        await expect(startServerWithSchema(carouselApp({ [key]: value })), key).rejects.toThrow(
          new RegExp(`\`${key}\`[\\s\\S]*\`type: gallery\``)
        )
      }
    }
  )
})

// ---------------------------------------------------------------------------
// Infinite scroll (APP-PAGES-GALLERY-036)
//
// One sentinel is shared by the grid, the gallery, the list and the board: the next page loads as
// the reader scrolls to the last card, through the same offset continuation `loadMore` uses, with a
// focusable "Load more" kept for the keyboard and a polite count of what is loaded. The next page
// is asked for only once the reader has scrolled, so the specs read the shop through a short
// viewport where the cards overflow and the scroll to the last one is real.
// ---------------------------------------------------------------------------

/** A shop gallery of `count` products, 12 to a page, paged by scroll. */
const infiniteGalleryApp = {
  name: 'gallery-infinite-scroll',
  tables: [
    {
      name: 'shop_items',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'price', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'shop',
      name: 'shop',
      path: '/shop',
      meta: { lang: 'en-US', title: 'Shop', description: 'Every item in the shop' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: {
            table: 'shop_items',
            sort: [{ field: 'name', direction: 'asc' as const }],
            pagination: { pageSize: 12, style: 'infinite' as const },
          },
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

/** A viewport short enough that the first page of cards overflows it. */
const SHORT_VIEWPORT = { width: 1280, height: 360 } as const

const SHOP_ITEMS = Array.from(
  { length: 30 },
  (_, i) =>
    `INSERT INTO shop_items (name, price) VALUES ('Item ${String(i + 1).padStart(2, '0')}', ${(i + 1) * 5})`
)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: infinite scroll', () => {
  test(
    'APP-PAGES-GALLERY-036: a gallery whose dataSource pagination style is infinite loads the next page of cards as the reader scrolls to the last one, keeps a Load more control for the keyboard, and announces how many are loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: 30 shop items in a gallery loading 12 at a time by scroll
      await startServerWithSchema(infiniteGalleryApp)
      await executeQuery(SHOP_ITEMS)

      // WHEN: the shop renders, on a screen the first page overflows
      await page.setViewportSize(SHORT_VIEWPORT)
      await page.goto('/shop')
      const cards = page.locator('[data-role="gallery-card"]')

      // THEN: the first page is drawn, with no numbered pager
      await expect(cards).toHaveCount(12)
      await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)

      // WHEN: the reader scrolls to the last card
      await cards.last().scrollIntoViewIfNeeded()

      // THEN: the next twelve are appended under them, in order, and counted
      await expect(cards).toHaveCount(24)
      await expect(cards.nth(12)).toContainText('Item 13')
      await expect(page.getByRole('status')).toContainText('24 of 30 loaded')

      // WHEN: a keyboard reader presses the Load more control
      const loadMore = page.getByRole('button', { name: /load more/i })
      await loadMore.focus()
      await page.keyboard.press('Enter')

      // THEN: the last six are on screen and there is nothing left to ask for
      await expect(cards).toHaveCount(30)
      await expect(cards.last()).toContainText('Item 30')
      await expect(loadMore).toHaveCount(0)
    }
  )
})

// ---------------------------------------------------------------------------
// The gallery on the shadcn/ui anatomy (APP-PAGES-GALLERY-037 to -039)
//
// A design studio's portfolio: each project card leads with its cover and
// names the project and its client. The archive page lists the retired
// projects, of which there are none, so it draws its empty message.
// ---------------------------------------------------------------------------

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const GALLERY_CARD = ['--color-card', '--card'] as const

const portfolioApp = {
  name: 'gallery-anatomy',
  tables: [
    {
      name: 'projects',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'client', type: 'single-line-text' as const },
        { name: 'cover', type: 'single-line-text' as const },
        { name: 'retired', type: 'checkbox' as const },
      ],
    },
  ],
  pages: [
    {
      id: 'portfolio',
      name: 'portfolio',
      path: '/portfolio',
      meta: { lang: 'en-US', title: 'Portfolio', description: 'Our recent projects' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: { table: 'projects', sort: [{ field: 'title', direction: 'asc' as const }] },
          galleryCard: {
            coverImage: '$record.cover',
            aspectRatio: '4:3',
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: '$record.client' },
            ],
          },
        },
      ],
    },
    {
      id: 'archive',
      name: 'archive',
      path: '/archive',
      meta: { lang: 'en-US', title: 'Archive', description: 'Retired projects' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: {
            table: 'projects',
            filter: [{ field: 'retired', operator: 'eq' as const, value: true }],
          },
          emptyMessage: 'No retired project yet. Retire one from the portfolio.',
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

const PORTFOLIO_ROWS = [
  "INSERT INTO projects (title, client, cover, retired) VALUES ('Harbour rebrand', 'Port de Sète', '/covers/harbour.jpg', false)",
  "INSERT INTO projects (title, client, cover, retired) VALUES ('Orchard packaging', 'Vergers du Lot', '/covers/orchard.jpg', false)",
  "INSERT INTO projects (title, client, cover, retired) VALUES ('Theatre season', 'Scène Nationale', '/covers/theatre.jpg', false)",
]

/** The portfolio card naming `title`. */
const portfolioCard = (page: Page, title: string) =>
  page.locator('[data-component="gallery"] [data-role="gallery-card"]').filter({ hasText: title })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: the shadcn/ui anatomy', () => {
  test(
    "APP-PAGES-GALLERY-037: should draw each gallery card as shadcn/ui's Card, its cover bleeding to the top edge and its children in the content",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio portfolio with three projects, each with a cover
      await startServerWithSchema(portfolioApp)
      await executeQuery(PORTFOLIO_ROWS)

      // WHEN: a visitor opens the portfolio
      await page.goto('/portfolio')
      await expect(page.locator('[data-role="gallery-card"]')).toHaveCount(3)

      // THEN: every card is a Card, beside the name it already had
      await expect(page.locator('[data-role="gallery-card"][data-slot="card"]')).toHaveCount(3)

      // AND: the cover is the card's first child and starts at its top edge
      const card = portfolioCard(page, 'Orchard packaging')
      const cover = card.locator('img').first()
      await expect(cover).toHaveAttribute('src', '/covers/orchard.jpg')
      const cardBox = await card.boundingBox()
      const coverBox = await cover.boundingBox()
      expect(Math.abs((coverBox?.y ?? -100) - (cardBox?.y ?? 0))).toBeLessThanOrEqual(1)

      // AND: the project name and its client sit in the card's content
      const content = card.locator('[data-slot="card-content"]')
      await expect(content.getByRole('heading', { name: 'Orchard packaging' })).toBeVisible()
      await expect(content).toContainText('Vergers du Lot')
    }
  )

  test(
    'APP-PAGES-GALLERY-038: should paint a gallery card on the card surface, edged by a ring rather than a border',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio portfolio with three projects
      await startServerWithSchema(portfolioApp)
      await executeQuery(PORTFOLIO_ROWS)

      // WHEN: a visitor opens the portfolio
      await page.goto('/portfolio')
      const card = page.locator('[data-role="gallery-card"][data-slot="card"]').first()
      await expect(card).toBeVisible()

      // THEN: the card is painted the card ground, edged by a ring and no border
      await expectTokenBound(card, 'background-color', GALLERY_CARD)
      await expectBoxShadowDrawn(card, true)
      expect(await card.evaluate((element) => (element as HTMLElement).clientTop)).toBe(0)
    }
  )

  test(
    "APP-PAGES-GALLERY-039: should draw a gallery with no card as shadcn/ui's Empty, its emptyMessage as the title",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three projects, none of them retired
      await startServerWithSchema(portfolioApp)
      await executeQuery(PORTFOLIO_ROWS)

      // WHEN: a visitor opens the archive
      await page.goto('/archive')
      const gallery = page.locator('[data-component="gallery"]')

      // THEN: no card is drawn, and the message is an Empty titled by it
      await expect(gallery.locator('[data-role="gallery-card"]')).toHaveCount(0)
      await expect(gallery.locator('[data-slot="empty"] [data-slot="empty-title"]')).toHaveText(
        'No retired project yet. Retire one from the portfolio.'
      )
    }
  )
})

// ---------------------------------------------------------------------------
// A card arranges its children (APP-PAGES-GALLERY-040)
//
// A recipe box: each card sets the recipe's name beside its cooking time, so
// the author wraps the two in a `flex`. The same recipes are also listed on a
// page whose cards hold their text directly.
// ---------------------------------------------------------------------------

const recipeBoxApp = {
  name: 'gallery-card-layout',
  tables: [
    {
      name: 'recipes',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'minutes', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      id: 'recipes',
      name: 'recipes',
      path: '/recipes',
      meta: { lang: 'en-US', title: 'Recipes', description: 'The recipe box' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: { table: 'recipes', sort: [{ field: 'title', direction: 'asc' as const }] },
          galleryCard: {
            children: [
              {
                type: 'flex' as const,
                children: [
                  { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
                  { type: 'text' as const, element: 'p' as const, content: '$record.minutes min' },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      id: 'plain',
      name: 'plain',
      path: '/recipes/plain',
      meta: { lang: 'en-US', title: 'Recipes', description: 'The recipe box, plainly' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: { table: 'recipes', sort: [{ field: 'title', direction: 'asc' as const }] },
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

const RECIPE_ROWS = [
  "INSERT INTO recipes (title, minutes) VALUES ('Leek and potato soup', 45)",
  "INSERT INTO recipes (title, minutes) VALUES ('Tarte Tatin', 90)",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY: a card arranges its children', () => {
  test(
    'APP-PAGES-GALLERY-040: should draw a flex placed in a gallery card with its children filled from that card record, laid out side by side, as text placed directly in the card is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a recipe box whose cards wrap each recipe's name and cooking
      // time in a flex
      await startServerWithSchema(recipeBoxApp)
      await executeQuery(RECIPE_ROWS)

      // WHEN: a cook opens the recipe box
      await page.goto('/recipes')
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards).toHaveCount(2)

      // THEN: each card's content shows its own recipe's name and time
      const soup = cards.filter({ hasText: 'Leek and potato soup' })
      await expect(soup).toHaveCount(1)
      const content = soup.locator('[data-slot="card-content"]')
      await expect(content.getByRole('heading', { name: 'Leek and potato soup' })).toBeVisible()
      await expect(content.getByText('45 min', { exact: true })).toBeVisible()
      await expect(
        cards.filter({ hasText: 'Tarte Tatin' }).getByText('90 min', { exact: true })
      ).toBeVisible()

      // AND: the two sit side by side, on one row, as the flex lays them out
      const nameBox = await content
        .getByRole('heading', { name: 'Leek and potato soup' })
        .boundingBox()
      const timeBox = await content.getByText('45 min', { exact: true }).boundingBox()
      expect(timeBox?.x ?? 0).toBeGreaterThan((nameBox?.x ?? 0) + (nameBox?.width ?? 0) - 1)

      // AND: no token is left unfilled
      await expect(page.locator('[data-component="gallery"]')).not.toContainText('$record')

      // WHEN (control): the cook opens the page whose cards hold the name directly
      await page.goto('/recipes/plain')

      // THEN: those cards show it too
      await expect(
        page
          .locator('[data-role="gallery-card"] [data-slot="card-content"]')
          .getByRole('heading', { name: 'Tarte Tatin' })
      ).toBeVisible()
    }
  )
})
