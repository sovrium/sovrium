/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Read-Only Display of Rich-Text & Attachment Fields (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006
 *
 * A `record-field` DISPLAYS a stored record field value READ-ONLY on a page, for the richer field
 * types too. The two neighbours below do not do that job:
 *   - `{ type: 'field', props: { field } }` is a FORM-control wrapper; outside a
 *     form it renders an empty region (`<div data-component="field"></div>`).
 *   - `{ type: 'text', content: '$record.X' }` interpolates a `rich-text` field's
 *     stored HTML as an ESCAPED string (e.g. `&lt;strong&gt;` literal text, never
 *     a real `<strong>` element); `format: markdown` escapes it too (markdown-it
 *     runs with `html: false`). For an `attachment` field it stringifies the JSONB
 *     object to `[object Object]` — there is no read-only attachment display.
 *
 * `{ type: 'record-field', props: { field } }` (see US-006) resolves the bound record's value by
 * the field's DECLARED type and renders it:
 *   - `rich-text` → stored HTML SANITIZED via the canonical `sanitizeRichTextHTML`
 *     (security rule S2) and rendered as real HTML.
 *   - `attachment` family → a read-only download link (file name + url).
 *   - otherwise → plain text.
 */

// A detail page that DISPLAYS a record's rich-text + attachment fields read-only
// via the `record-field` component, bound to a `mode: single` data source.
const readonlyFieldsSchema = {
  name: 'test-app',
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
        // `attachment` is the JSONB single-attachment alias used in tests — it
        // carries `{ key, filename }` so a read-only link can show a file name.
        { name: 'doc', type: 'attachment' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'note-detail',
      path: '/notes/:slug',
      meta: { lang: 'en-US', title: 'Note', description: 'Note detail' },
      components: [
        {
          type: 'container',
          props: { id: 'note-detail' },
          dataSource: { table: 'notes', mode: 'single', param: 'slug' },
          children: [
            {
              type: 'record-field',
              props: { id: 'note-body', field: 'body' },
            },
            {
              type: 'record-field',
              props: { id: 'note-doc', field: 'doc' },
            },
          ],
        },
      ],
    },
  ],
} as const

// A report filed through a hosted form, which stores `{ url, name, size, mimeType }`.
const SITE_REPORT_PDF = Buffer.from('%PDF-1.4\n% Compte rendu de chantier - Lefort\n%%EOF\n')

const siteReportsApp = {
  name: 'site-reports',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'rapports', permissions: { upload: ['admin'], download: ['admin'] } }],
  tables: [
    {
      id: 1,
      name: 'rapports',
      fields: [
        { id: 1, name: 'chantier', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'rapport', type: 'single-attachment' as const, bucket: 'rapports' },
        { id: 3, name: 'annexes', type: 'multiple-attachments' as const, bucket: 'rapports' },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'deposer',
      title: 'Déposer un rapport',
      submitTo: { table: 'rapports' },
      fields: [
        { kind: 'table-field' as const, column: 'chantier', required: true },
        { kind: 'table-field' as const, column: 'rapport' },
      ],
    },
  ],
  pages: [
    {
      name: 'rapport',
      path: '/rapports/:id',
      meta: { lang: 'fr-FR', title: 'Rapport', description: 'Un rapport de chantier' },
      dataSource: { table: 'rapports', mode: 'single', param: 'id' },
      components: [
        { type: 'record-field', props: { id: 'rapport-file', field: 'rapport' } },
        { type: 'record-field', props: { id: 'annexes-files', field: 'annexes' } },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: Read-Only Rich-Text & Attachment Field Display', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-RECORD-DETAIL-021: a record-field bound to a rich-text field renders the stored HTML (not escaped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a detail page with a record-field bound to the rich-text `body`,
      // and a record whose body is rich-text HTML.
      await startServerWithSchema(readonlyFieldsSchema)
      await executeQuery([
        `INSERT INTO notes (slug, body, doc) VALUES ('n1', '<p>Hello <strong>bold</strong> world</p>', '{"key":"f/doc.pdf","filename":"report.pdf"}')`,
      ])

      // WHEN: navigating to the record detail page
      await page.goto('/notes/n1')

      // THEN: the rich-text value renders as REAL HTML — a <strong> element with
      // the text "bold" exists in the DOM (the stored markup is NOT shown as the
      // HTML-escaped literal string `&lt;strong&gt;bold&lt;/strong&gt;`).
      const noteBody = page.locator('#note-body')
      await expect(noteBody).toBeVisible()
      const strong = noteBody.locator('strong')
      await expect(strong).toBeVisible()
      await expect(strong).toHaveText('bold')
      await expect(noteBody).toContainText('Hello bold world')
      // AND: the literal escaped markup must NOT appear as visible text.
      await expect(noteBody).not.toContainText('<strong>')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-022: rich-text record-field sanitizes the stored HTML before display (security S2)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a record whose rich-text body mixes a benign formatting tag with a
      // dangerous <script> tag.
      await startServerWithSchema(readonlyFieldsSchema)
      await executeQuery([
        `INSERT INTO notes (slug, body, doc) VALUES ('n2', '<p>Safe <em>emphasis</em></p><script>window.__pwned = true</script>', '{"key":"f/x.pdf","filename":"x.pdf"}')`,
      ])

      // WHEN: navigating to the record detail page
      await page.goto('/notes/n2')

      // THEN: the value is sanitized via the canonical `sanitizeRichTextHTML` —
      // the benign formatting tag survives as a real element...
      const noteBody = page.locator('#note-body')
      await expect(noteBody).toBeVisible()
      await expect(noteBody.locator('em')).toHaveText('emphasis')

      // ...but the <script> element is stripped: it is not present in the DOM and
      // its side effect never runs.
      await expect(page.locator('#note-body script')).toHaveCount(0)
      const pwned = await page.evaluate(
        () => (window as unknown as { __pwned?: boolean }).__pwned === true
      )
      expect(pwned).toBe(false)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-023: a record-field bound to an attachment field renders a read-only download link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a record with an attachment value carrying a key + filename.
      await startServerWithSchema(readonlyFieldsSchema)
      await executeQuery([
        `INSERT INTO notes (slug, body, doc) VALUES ('n3', '<p>body</p>', '{"key":"f/doc.pdf","filename":"report.pdf"}')`,
      ])

      // WHEN: navigating to the record detail page
      await page.goto('/notes/n3')

      // THEN: the attachment renders as a read-only link showing the file name,
      // pointing at the attachment's download URL — NOT a form input control, and
      // NOT the JSONB object stringified to `[object Object]`.
      const noteDoc = page.locator('#note-doc')
      await expect(noteDoc).toBeVisible()
      await expect(noteDoc).not.toContainText('[object Object]')
      const link = noteDoc.locator('a')
      await expect(link.first()).toBeVisible()
      await expect(link.first()).toContainText('report.pdf')
      // AND: the link targets the stored attachment's download path (key surfaces
      // in the href so the file can actually be fetched).
      await expect(link.first()).toHaveAttribute('href', /doc\.pdf/)
      // AND: it is a read-only display, not an editable input.
      await expect(noteDoc.locator('input')).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE optimized test exercising rich-text-as-HTML + sanitization + attachment link as test.step()
  // sections.

  test(
    'APP-PAGES-RECORD-DETAIL-READONLY-FIELDS-REGRESSION: a detail page displays a rich-text field as sanitized HTML and an attachment as a read-only link',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
    }) => {
      await startServerWithSchema(readonlyFieldsSchema)
      await executeQuery([
        `INSERT INTO notes (slug, body, doc) VALUES ('r1', '<p>Hello <strong>bold</strong></p><script>window.__pwned = true</script>', '{"key":"f/doc.pdf","filename":"report.pdf"}')`,
      ])
      await page.goto('/notes/r1')

      await test.step('APP-PAGES-RECORD-DETAIL-021: rich-text renders as real HTML', async () => {
        const noteBody = page.locator('#note-body')
        await expect(noteBody).toBeVisible()
        await expect(noteBody.locator('strong')).toHaveText('bold')
        await expect(noteBody).not.toContainText('<strong>')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-022: rich-text HTML is sanitized (no script)', async () => {
        await expect(page.locator('#note-body script')).toHaveCount(0)
        const pwned = await page.evaluate(
          () => (window as unknown as { __pwned?: boolean }).__pwned === true
        )
        expect(pwned).toBe(false)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-023: attachment renders as a read-only download link', async () => {
        const noteDoc = page.locator('#note-doc')
        await expect(noteDoc).not.toContainText('[object Object]')
        const link = noteDoc.locator('a').first()
        await expect(link).toBeVisible()
        await expect(link).toContainText('report.pdf')
        await expect(link).toHaveAttribute('href', /doc\.pdf/)
      })

      {
        await test.step('APP-PAGES-RECORD-DETAIL-READONLY-BUCKET-REGRESSION: read-only attachment links honour the declared bucket', async () => {
          await startServerWithSchema(bucketBoundSchema, { freshDatabase: true })
          await executeQuery([`INSERT INTO notes (slug, doc) VALUES ('r2', 'a1b2c3-report.pdf')`])
          await page.goto('/notes/r2')
        })

        await test.step('APP-PAGES-RECORD-DETAIL-024: link targets the declared bucket', async () => {
          const link = page.locator('#note-doc a').first()
          await expect(link).toBeVisible()
          await expect(link).toHaveAttribute('href', /\/api\/buckets\/documents\/files\//)
          await expect(link).not.toHaveAttribute('href', /\/api\/buckets\/system\/files\//)
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DETAIL-READONLY-COLLECTION-REGRESSION: a public collection-bound article renders its stored prose as sanitized HTML', async () => {
          await startServerWithSchema(collectionBoundSchema, { freshDatabase: true })
          await executeQuery([
            `INSERT INTO posts (slug, title, body) VALUES ('config-as-code', 'Your app is a config file', '<p>Every few years the same <strong>argument</strong> comes round.</p><script>window.__pwned = true</script>')`,
          ])
          await page.goto('/posts/config-as-code')
        })

        await test.step('APP-PAGES-RECORD-DETAIL-025: a record-field on a collection-bound page renders the record value instead of an empty region', async () => {
          await expect(page.locator('#post-title')).toHaveText('Your app is a config file')
          const body = page.locator('#post-body')
          await expect(body).not.toBeEmpty()
          await expect(body.locator('strong')).toHaveText('argument')
          await expect(body).not.toContainText('<strong>')
        })

        await test.step('APP-PAGES-RECORD-DETAIL-026: a collection-bound rich-text record-field sanitizes exactly as the single-bound one does (security S2)', async () => {
          await expect(page.locator('#post-body script')).toHaveCount(0)
          expect(
            await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned === true)
          ).toBe(false)
        })
      }

      // ── Story: a file stored by a form or the API reads its name ──
      {
        await test.step('APP-PAGES-RECORD-DETAIL-034: a form-stored attachment reads its file name and serves the file', async () => {
          await startServerWithSchema(siteReportsApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
          await request.post('/api/forms/deposer/submissions', {
            multipart: {
              chantier: 'Maison Lefort',
              rapport: {
                name: 'rapport-lefort.pdf',
                mimeType: 'application/pdf',
                buffer: SITE_REPORT_PDF,
              },
            },
          })
          const stored = await executeQuery('SELECT id FROM rapports WHERE chantier = $1', [
            'Maison Lefort',
          ])
          const id = String((stored.rows[0] as { readonly id: number | string }).id)
          await page.goto(`/rapports/${id}`)
          await expect(page.locator('#rapport-file a')).toHaveText('rapport-lefort.pdf')
        })

        await test.step('APP-PAGES-RECORD-DETAIL-035: a multiple-attachments field lists one named link per file', async () => {
          const upload = await request.post('/api/buckets/rapports/files', {
            multipart: {
              file: { name: 'plan-rdc.pdf', mimeType: 'application/pdf', buffer: SITE_REPORT_PDF },
            },
          })
          const { key } = (await upload.json()) as { key: string }
          const created = await request.post('/api/tables/rapports/records', {
            data: {
              chantier: 'Maison Duval',
              annexes: [{ key, name: 'plan-rdc.pdf', mimeType: 'application/pdf' }],
            },
          })
          const id = String(((await created.json()) as { id: number | string }).id)
          await page.goto(`/rapports/${id}`)
          await expect(page.locator('#annexes-files a')).toHaveText(['plan-rdc.pdf'])
        })
      }

      // ── Story: a person and a linked record read by name ──
      {
        const { user } =
          await test.step('APP-PAGES-RECORD-DETAIL-READONLY-NAMES-REGRESSION: a reader sees a request’s assignee and project by name', async () => {
            await startServerWithSchema(requestFieldsApp, { freshDatabase: true })
            const member = await createAuthenticatedMember({
              email: 'camille.dubois@example.com',
              name: 'Camille Dubois',
            })
            await executeQuery([
              "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
              `INSERT INTO requests (id, title, assignee, project) VALUES (100, 'Rename the export', '${member.user.id}', 3)`,
            ])
            await page.goto('/requests/100')
            return member
          })

        await test.step('APP-PAGES-RECORD-DETAIL-039: the assignee and the project read by name', async () => {
          await expect(page.getByTestId('title')).toHaveText('Rename the export')
          await expect(page.getByTestId('assignee')).toContainText('Camille Dubois')
          await expect(page.getByTestId('assignee')).not.toContainText(user.id)
          await expect(page.getByTestId('project')).toHaveText('Atlas')
        })
      }

      // ── Story: files uploaded with the record, on each engine ──
      for (const engine of BRIEF_ENGINES) {
        const { id, emptyId, keys } =
          await test.step('APP-PAGES-RECORD-DETAIL-041: a collection page lists one serving link per uploaded file', async () => {
            await startServerWithSchema(designBriefsApp({ filesReaders: ['admin'] }), {
              ...engine.options,
              freshDatabase: true,
            })
            await createAuthenticatedAdmin({ email: 'ines.duval@atelier-duval.example' })
            const briefId = await createBrief(page, {
              title: 'Rénovation Maison Duval',
              slug: 'maison-duval',
              files: BRIEF_FILES,
            })
            const empty = await createBrief(page, {
              title: 'Rénovation Maison Duval',
              slug: 'maison-duval-vide',
              files: [],
            })
            const stored = (await (
              await page.request.get(`/api/tables/briefs/records/${briefId}`)
            ).json()) as { fields: { files?: readonly { key: string }[] } }
            await page.goto('/briefs/maison-duval')
            await expectBriefFilesListed(page, 'brief', engine.label)
            return {
              id: briefId,
              emptyId: empty,
              keys: (stored.fields.files ?? []).map((file) => file.key),
            }
          })

        await test.step('APP-PAGES-RECORD-DETAIL-042: a page bound to one record lists the same links', async () => {
          await page.goto(`/fiches/${id}`)
          await expectBriefFilesListed(page, 'fiche', engine.label)
        })

        await test.step('APP-PAGES-RECORD-DETAIL-043: an empty list of files reads as the empty dash', async () => {
          for (const [path, prefix] of [
            ['/briefs/maison-duval-vide', 'brief'],
            [`/fiches/${emptyId}`, 'fiche'],
          ] as const) {
            await page.goto(path)
            const files = page.locator(`#${prefix}-files`)
            await expect(
              files.locator('[data-slot="record-field-empty"]'),
              engine.label
            ).toHaveText('—')
            await expect(files.locator('a'), engine.label).toHaveCount(0)
          }
        })

        await test.step('APP-PAGES-RECORD-DETAIL-044: a reader who may not read the files gets no link and no key', async () => {
          expect(keys, engine.label).toHaveLength(2)
          await signOut()
          await createAuthenticatedMember({ email: 'hugo.martin@atelier-duval.example' })
          await page.goto('/briefs/maison-duval')
          await expect(page.locator('#brief-title'), engine.label).toHaveText(
            'Rénovation Maison Duval'
          )
          await expect(page.locator('#brief-files a'), engine.label).toHaveCount(0)
          const html = await page.content()
          for (const key of keys) expect(html, engine.label).not.toContain(key)
        })
      }

      // ── Story: a many-to-many field on a page bound to one record ──
      {
        const circuitId =
          await test.step('APP-PAGES-RECORD-DETAIL-045: a page bound to one record names each linked record', async () => {
            await startServerWithSchema(trainingApp({ exerciseReaders: ['admin'] }), {
              databaseEngine: 'postgres',
              freshDatabase: true,
            })
            await createAuthenticatedAdmin({ email: 'lea.moreau@studio-training.example' })
            const id = await createCircuit(page)
            await page.goto(`/formats/${id}`)
            await expect(page.locator('#format-name')).toHaveText('Morning circuit')
            const exercises = page.locator('#format-exercises')
            for (const name of CIRCUIT_EXERCISES) await expect(exercises).toContainText(name)
            await expect(exercises).not.toContainText(UNLINKED_EXERCISE)
            await expect(exercises.locator('[data-slot="record-field-empty"]')).toHaveCount(0)
            return id
          })

        await test.step('APP-PAGES-RECORD-DETAIL-046: a component bound to one record names each linked record', async () => {
          await page.goto(`/cards/${circuitId}`)
          await expect(page.locator('#card-name')).toHaveText('Morning circuit')
          const exercises = page.locator('#card-exercises')
          for (const name of CIRCUIT_EXERCISES) await expect(exercises).toContainText(name)
          await expect(exercises).not.toContainText(UNLINKED_EXERCISE)
        })

        await test.step('APP-PAGES-RECORD-DETAIL-047: $record.<many-to-many field> filters a nested list to the linked records', async () => {
          await page.goto(`/formats/${circuitId}/exercises`)
          const list = page.locator('#format-exercise-list')
          for (const name of CIRCUIT_EXERCISES) {
            await expect(list.getByText(name, { exact: true })).toBeVisible()
          }
          await expect(list.getByText(UNLINKED_EXERCISE, { exact: true })).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DETAIL-048: a reader who may not read the linked table sees none of them', async () => {
          await signOut()
          await createAuthenticatedMember({ email: 'tom.girard@studio-training.example' })
          await page.goto(`/formats/${circuitId}`)
          await expect(page.locator('#format-name')).toHaveText('Morning circuit')
          const html = await page.content()
          for (const name of CIRCUIT_EXERCISES) expect(html).not.toContain(name)
        })
      }
    }
  )

  // ── Declared-bucket binding ───────────────────────────────────────────────
  // The read-only link points at the bucket declared on the bound column. Two buckets are declared
  // so a wrong implementation cannot pass by picking the app's only bucket; and the assertions
  // target the bucket SEGMENT of the href rather than the file name, which a /doc\.pdf/ regex
  // matches regardless of which bucket the URL names.

  const bucketBoundSchema = {
    name: 'test-app',
    buckets: [{ name: 'scratch' }, { name: 'documents' }],
    tables: [
      {
        name: 'notes',
        fields: [
          { name: 'slug', type: 'single-line-text' as const },
          { name: 'doc', type: 'single-attachment' as const, bucket: 'documents' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'note-detail',
        path: '/notes/:slug',
        meta: { lang: 'en-US', title: 'Note', description: 'Note detail' },
        components: [
          {
            type: 'container',
            props: { id: 'note-detail' },
            dataSource: { table: 'notes', mode: 'single', param: 'slug' },
            children: [{ type: 'record-field', props: { id: 'note-doc', field: 'doc' } }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-RECORD-DETAIL-024: the read-only attachment link targets the declared bucket',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a record-detail page whose attachment column declares bucket 'documents'
      await startServerWithSchema(bucketBoundSchema)
      await executeQuery([`INSERT INTO notes (slug, doc) VALUES ('n4', 'a1b2c3-report.pdf')`])

      // WHEN: the detail page renders
      await page.goto('/notes/n4')

      // THEN: the download link points at the DECLARED bucket, not the implicit default
      const link = page.locator('#note-doc a').first()
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /\/api\/buckets\/documents\/files\//)
      await expect(link).not.toHaveAttribute('href', /\/api\/buckets\/system\/files\//)
    }
  )

  // ==========================================================================
  // COLLECTION-BOUND PAGES
  //
  // `record-field` renders under an explicit `dataSource: { mode: 'single' }` — the four specs
  // above prove it — and under a page-level `collection:` binding, the shape slug-routed detail
  // pages use.
  //
  // The two bindings inject the record by two different paths, so each is held by its own specs.
  // ==========================================================================

  /**
   * The same read-only display, reached the way a public detail page reaches it:
   * a page-level `collection:` with a slug route, no component-level dataSource
   * anywhere. `$record.title` is rendered alongside as a control — if the whole
   * binding were broken, the heading would be empty too, and these specs would
   * be blaming the wrong component.
   */
  const collectionBoundSchema = {
    name: 'test-app',
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'slug', type: 'single-line-text' as const },
          { name: 'title', type: 'single-line-text' as const },
          { name: 'body', type: 'rich-text' as const },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'post-detail',
        path: '/posts/:slug',
        collection: { table: 'posts', slugField: 'slug' },
        meta: { lang: 'en-US', title: 'Post', description: 'Post detail' },
        components: [
          { type: 'text', element: 'h1', props: { id: 'post-title' }, content: '$record.title' },
          { type: 'record-field', props: { id: 'post-body', field: 'body' } },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-RECORD-DETAIL-025: a record-field on a collection-bound page renders the record value instead of an empty region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a slug-routed collection page carrying a record-field
      await startServerWithSchema(collectionBoundSchema)
      await executeQuery([
        `INSERT INTO posts (slug, title, body) VALUES ('config-as-code', 'Your app is a config file', '<p>Every few years the same <strong>argument</strong> comes round.</p>')`,
      ])

      // WHEN: the article is read
      await page.goto('/posts/config-as-code')

      // THEN: the collection binding itself resolves — the control. Without it,
      // a failure below could not be attributed to `record-field`.
      await expect(page.locator('#post-title')).toHaveText('Your app is a config file')

      // AND: the rich-text renders as real elements, exactly as it does under a single-mode
      // binding.
      const body = page.locator('#post-body')
      const strong = body.locator('strong')
      await expect(strong).toBeVisible()
      await expect(strong).toHaveText('argument')
      await expect(body).toContainText('Every few years the same argument comes round.')

      // AND: the region is not empty. Asserting the text alone would pass on a component that
      // rendered the value somewhere else on the page.
      await expect(body).not.toBeEmpty()

      // AND: the markup is not merely escaped into place.
      await expect(body).not.toContainText('<strong>')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-026: a collection-bound rich-text record-field sanitizes exactly as the single-bound one does (security S2)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a collection-bound article whose stored body mixes benign markup
      // with a script tag and an inline event handler
      await startServerWithSchema(collectionBoundSchema)
      await executeQuery([
        `INSERT INTO posts (slug, title, body) VALUES ('hostile', 'Hostile body', '<p>Safe <em>emphasis</em></p><script>window.__pwned = true</script><p onclick="window.__clicked = true">attr</p>')`,
      ])

      // WHEN: the article is read
      await page.goto('/posts/hostile')

      // THEN: benign formatting survives as a real element
      const body = page.locator('#post-body')
      await expect(body.locator('em')).toHaveText('emphasis')

      // AND: the script is stripped from the DOM and never runs: the same guarantee as `-022`,
      // under this binding.
      await expect(body.locator('script')).toHaveCount(0)
      expect(
        await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned === true)
      ).toBe(false)

      // AND: the inline handler is stripped from the surviving element, not just the script tag.
      const attrParagraph = body.locator('p', { hasText: 'attr' })
      await expect(attrParagraph).not.toHaveAttribute('onclick', /.*/)
      await attrParagraph.click()
      expect(
        await page.evaluate(() => (window as unknown as { __clicked?: boolean }).__clicked === true)
      ).toBe(false)
    }
  )
})

// ============================================================================
// AN ATTACHMENT STORED BY A FORM
//
// `-023` and `-024` seed an attachment as a storage key, or as `{ key, filename }`. A hosted form
// stores `{ url, name, size, mimeType }`: a `record-field` on that value reads the file name and
// opens the file, and a `multiple-attachments` column lists one link per file.
// ============================================================================

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: an attachment stored by a form', () => {
  // The link text is the file name, never the stored JSON.
  test(
    'APP-PAGES-RECORD-DETAIL-034: a record-field on an attachment a form stored reads the file name, never the stored JSON, and its link serves the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, page, executeQuery }) => {
      // GIVEN: a site report filed through the hosted form
      await startServerWithSchema(siteReportsApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const filed = await request.post('/api/forms/deposer/submissions', {
        multipart: {
          chantier: 'Maison Lefort',
          rapport: {
            name: 'rapport-lefort.pdf',
            mimeType: 'application/pdf',
            buffer: SITE_REPORT_PDF,
          },
        },
      })
      expect(filed.status()).toBe(201)
      const stored = await executeQuery('SELECT id FROM rapports WHERE chantier = $1', [
        'Maison Lefort',
      ])
      const id = String((stored.rows[0] as { readonly id: number | string }).id)

      // WHEN: Claire opens the report page
      await page.goto(`/rapports/${id}`)

      // THEN: the field shows one link, reading the file name — not the stored object
      const link = page.locator('#rapport-file a')
      await expect(link).toHaveCount(1)
      await expect(link).toHaveText('rapport-lefort.pdf')
      await expect(page.locator('#rapport-file')).not.toContainText('{')
      await expect(page.locator('#rapport-file')).not.toContainText('mimeType')

      // AND: the link serves the report
      const href = (await link.getAttribute('href')) ?? ''
      expect(href).toMatch(/^\/api\/buckets\/rapports\//)
      const served = await page.request.get(href)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(SITE_REPORT_PDF)).toBe(true)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-035: a record-field on a multiple-attachments column lists one link per file, each reading its name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, page }) => {
      // GIVEN: a report with two appendices, uploaded first
      await startServerWithSchema(siteReportsApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const appendices = []
      for (const name of ['plan-rdc.pdf', 'plan-etage.pdf']) {
        const upload = await request.post('/api/buckets/rapports/files', {
          multipart: { file: { name, mimeType: 'application/pdf', buffer: SITE_REPORT_PDF } },
        })
        expect(upload.status()).toBe(201)
        const { key } = (await upload.json()) as { key: string }
        appendices.push({ key, name, mimeType: 'application/pdf' })
      }
      const created = await request.post('/api/tables/rapports/records', {
        data: { chantier: 'Maison Lefort', annexes: appendices },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: number | string }).id)

      // WHEN: Claire opens the report page
      await page.goto(`/rapports/${id}`)

      // THEN: one link per appendix, each reading its own name
      const links = page.locator('#annexes-files a')
      await expect(links).toHaveText(['plan-rdc.pdf', 'plan-etage.pdf'])
      await expect(page.locator('#annexes-files')).not.toContainText('{')
    }
  )
})

// ============================================================================
// A person and a linked record read by name (APP-PAGES-RECORD-DETAIL-039)
//
// A `record-field` over a `user` field or a `relationship` field reads the same names a description
// list's field entry, the grid and the picker read.
// ============================================================================

/** A request page drawing its assignee and its project as record fields. */
const requestFieldsApp = {
  name: 'request-fields',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'user' as const },
        {
          id: 3,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'request',
      path: '/requests/:id',
      meta: { lang: 'en-GB', title: 'Request', description: 'One request' },
      dataSource: { table: 'requests', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'record-field' as const, props: { field: 'title', 'data-testid': 'title' } },
        { type: 'record-field' as const, props: { field: 'assignee', 'data-testid': 'assignee' } },
        { type: 'record-field' as const, props: { field: 'project', 'data-testid': 'project' } },
      ],
    },
  ],
}

type RequestFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
> & { readonly page: Page }

/** APP-PAGES-RECORD-DETAIL-039, shared by the @spec and the regression. */
const expectRecordFieldsReadNames = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: RequestFixtures) => {
  // GIVEN: a request assigned to Camille Dubois, on the Atlas project (id 3)
  await startServerWithSchema(requestFieldsApp)
  const { user } = await createAuthenticatedMember({
    email: 'camille.dubois@example.com',
    name: 'Camille Dubois',
  })
  await executeQuery([
    "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
    `INSERT INTO requests (id, title, assignee, project) VALUES (100, 'Rename the export', '${user.id}', 3)`,
  ])

  // WHEN: Camille opens the request
  await page.goto('/requests/100')

  // THEN (control): the title field reads as itself
  await expect(page.getByTestId('title')).toHaveText('Rename the export')

  // AND: the assignee field reads as her name, never her account id
  await expect(page.getByTestId('assignee')).toContainText('Camille Dubois')
  await expect(page.getByTestId('assignee')).not.toContainText(user.id)

  // AND: the project field reads as the project's name, never the stored id
  await expect(page.getByTestId('project')).toHaveText('Atlas')
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: a person and a linked record by name', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-039: a record-field on a user field reads the person’s name, and on a relationship field the linked record’s display field, never the stored id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a request assigned to Camille on the Atlas project
      // WHEN: its page loads
      // THEN: the two record fields read Camille Dubois and Atlas
      await expectRecordFieldsReadNames({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})

// ============================================================================
// A list of files uploaded with the record
//
// `-035` seeds a `multiple-attachments` value as objects that already carry a key and a name. A
// record created through the records API with the files inline stores the bare storage keys
// instead, and SQLite hands the page that list as JSON text. `record-field` draws one link per file
// from either.
//
// Each spec runs on SQLite first, then on PostgreSQL.
// ============================================================================

/** A design brief's files, uploaded inline with the brief. */
const BRIEF_FILES = [
  {
    name: 'moodboard.pdf',
    bytes: Buffer.from('%PDF-1.4\n% Moodboard - Maison Duval\n%%EOF\n'),
  },
  {
    name: 'cahier-des-charges.pdf',
    bytes: Buffer.from('%PDF-1.4\n% Cahier des charges - Maison Duval\n%%EOF\n'),
  },
] as const

/** The brief's cover, a single attachment: the control, already one working link. */
const BRIEF_COVER = {
  name: 'facade.pdf',
  bytes: Buffer.from('%PDF-1.4\n% Facade - Maison Duval\n%%EOF\n'),
} as const

/**
 * An interior-design studio's briefs, read on two pages: a collection page per
 * slug, and a page bound to one brief by id. The bucket is private.
 */
const designBriefsApp = (options: { readonly filesReaders?: readonly string[] } = {}) => {
  const children = (prefix: string) => [
    {
      type: 'text' as const,
      element: 'h1' as const,
      props: { id: `${prefix}-title` },
      content: '$record.title',
    },
    { type: 'record-field' as const, props: { id: `${prefix}-files`, field: 'files' } },
    { type: 'record-field' as const, props: { id: `${prefix}-cover`, field: 'cover' } },
  ]
  return {
    name: 'atelier-duval-briefs',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    buckets: [
      {
        name: 'livrables',
        permissions: { upload: ['admin'], download: ['admin', 'member'], delete: ['admin'] },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'briefs',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'slug', type: 'single-line-text' as const, required: true, unique: true },
          { id: 3, name: 'files', type: 'multiple-attachments' as const, bucket: 'livrables' },
          { id: 4, name: 'cover', type: 'single-attachment' as const, bucket: 'livrables' },
        ],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
          ...(options.filesReaders !== undefined
            ? { fields: [{ field: 'files', read: options.filesReaders, write: ['admin'] }] }
            : {}),
        },
      },
    ],
    pages: [
      {
        name: 'brief',
        path: '/briefs/:slug',
        meta: { lang: 'fr-FR', title: 'Brief', description: 'Un brief client' },
        collection: { table: 'briefs', slugField: 'slug' },
        components: children('brief'),
      },
      {
        name: 'fiche',
        path: '/fiches/:id',
        meta: { lang: 'fr-FR', title: 'Fiche', description: 'Une fiche brief' },
        dataSource: { table: 'briefs', mode: 'single' as const, param: 'id' },
        components: children('fiche'),
      },
    ],
  }
}

/** The two engines, SQLite first: it hands the page the stored list as JSON text. */
const BRIEF_ENGINES = [
  { label: 'sqlite', options: { databaseEngine: 'sqlite' as const, mode: 'spawn' as const } },
  { label: 'postgres', options: { databaseEngine: 'postgres' as const } },
] as const

/** Create a brief through the records API, its files inline. Returns its id. */
async function createBrief(
  page: Page,
  brief: {
    readonly title: string
    readonly slug: string
    readonly files: readonly { readonly name: string; readonly bytes: Buffer }[]
  }
): Promise<string> {
  const created = await page.request.post('/api/tables/briefs/records', {
    data: {
      title: brief.title,
      slug: brief.slug,
      ...(brief.files.length > 0 && {
        files: brief.files.map((file) => ({
          name: file.name,
          content: file.bytes.toString('base64'),
          mimeType: 'application/pdf',
        })),
      }),
      cover: {
        name: BRIEF_COVER.name,
        content: BRIEF_COVER.bytes.toString('base64'),
        mimeType: 'application/pdf',
      },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: number | string }).id)
}

/**
 * The files region lists one link per file, each named after its file and
 * serving that file's own bytes; the cover beside it is still one link.
 */
async function expectBriefFilesListed(page: Page, prefix: string, engine: string): Promise<void> {
  // THEN (control): the page is bound to the brief
  await expect(page.locator(`#${prefix}-title`), engine).toHaveText('Rénovation Maison Duval')

  // AND: one link per file, each named after its own file
  const links = page.locator(`#${prefix}-files a`)
  await expect(links, engine).toHaveCount(2)
  await expect(links.nth(0), engine).toHaveText(/moodboard\.pdf$/)
  await expect(links.nth(1), engine).toHaveText(/cahier-des-charges\.pdf$/)

  // AND: the stored list never reaches the reader as text
  await expect(page.locator(`#${prefix}-files`), engine).not.toContainText('[')
  await expect(page.locator(`#${prefix}-files`), engine).not.toContainText('"')

  // AND: each link serves its own file
  for (const [index, file] of BRIEF_FILES.entries()) {
    const href = (await links.nth(index).getAttribute('href')) ?? ''
    expect(href, engine).not.toContain('%5B')
    const served = await page.request.get(href)
    expect(served.status(), `${engine}: ${file.name}`).toBe(200)
    expect(Buffer.from(await served.body()).equals(file.bytes), `${engine}: ${file.name}`).toBe(
      true
    )
  }

  // AND (control): the single attachment is one link to its file
  const cover = page.locator(`#${prefix}-cover a`)
  await expect(cover, engine).toHaveCount(1)
  const served = await page.request.get((await cover.getAttribute('href')) ?? '')
  expect(served.status(), engine).toBe(200)
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: files uploaded with the record', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-041: on a collection page, a record-field on a multiple-attachments field uploaded with the record lists one link per file, each serving its file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const engine of BRIEF_ENGINES) {
        // GIVEN: a brief created with its moodboard and its specification
        // inline, and a cover, on this engine
        await startServerWithSchema(designBriefsApp(), engine.options)
        await createAuthenticatedAdmin({ email: 'ines.duval@atelier-duval.example' })
        await createBrief(page, {
          title: 'Rénovation Maison Duval',
          slug: 'maison-duval',
          files: BRIEF_FILES,
        })

        // WHEN: Inès opens the brief's collection page
        await page.goto('/briefs/maison-duval')

        // THEN: two named links, each serving its file; the cover still one link
        await expectBriefFilesListed(page, 'brief', engine.label)
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-042: on a page bound to one record, a record-field on a multiple-attachments field uploaded with the record lists one link per file, each serving its file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const engine of BRIEF_ENGINES) {
        // GIVEN: the same brief, on this engine
        await startServerWithSchema(designBriefsApp(), engine.options)
        await createAuthenticatedAdmin({ email: 'ines.duval@atelier-duval.example' })
        const id = await createBrief(page, {
          title: 'Rénovation Maison Duval',
          slug: 'maison-duval',
          files: BRIEF_FILES,
        })

        // WHEN: Inès opens the page bound to the brief by its id
        await page.goto(`/fiches/${id}`)

        // THEN: the same two named links as on the collection page
        await expectBriefFilesListed(page, 'fiche', engine.label)
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-043: a record-field on an empty multiple-attachments field draws the empty dash, on a collection page and on a page bound to one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const engine of BRIEF_ENGINES) {
        // GIVEN: a brief created with a cover and no files, on this engine
        await startServerWithSchema(designBriefsApp(), engine.options)
        await createAuthenticatedAdmin({ email: 'ines.duval@atelier-duval.example' })
        const id = await createBrief(page, {
          title: 'Rénovation Maison Duval',
          slug: 'maison-duval',
          files: [],
        })

        for (const [path, prefix] of [
          ['/briefs/maison-duval', 'brief'],
          [`/fiches/${id}`, 'fiche'],
        ] as const) {
          // WHEN: Inès opens the brief
          await page.goto(path)

          // THEN (control): the page is bound to the brief
          await expect(page.locator(`#${prefix}-title`), engine.label).toHaveText(
            'Rénovation Maison Duval'
          )

          // AND: the files read as the empty dash a record-field draws for an
          // empty value, with no link and no stored text
          const files = page.locator(`#${prefix}-files`)
          await expect(files.locator('[data-slot="record-field-empty"]'), engine.label).toHaveText(
            '—'
          )
          await expect(files.locator('a'), engine.label).toHaveCount(0)
          await expect(files, engine.label).not.toContainText('[')
        }
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-044: a reader who may not read the multiple-attachments field gets no link and no storage key, while a reader who may gets one link per file',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      for (const engine of BRIEF_ENGINES) {
        // GIVEN: a brief whose files only admins may read, created by Inès, an admin
        await startServerWithSchema(designBriefsApp({ filesReaders: ['admin'] }), engine.options)
        await createAuthenticatedAdmin({ email: 'ines.duval@atelier-duval.example' })
        const id = await createBrief(page, {
          title: 'Rénovation Maison Duval',
          slug: 'maison-duval',
          files: BRIEF_FILES,
        })
        const stored = (await (
          await page.request.get(`/api/tables/briefs/records/${id}`)
        ).json()) as {
          fields: { files?: readonly { key: string }[] }
        }
        const keys = (stored.fields.files ?? []).map((file) => file.key)
        expect(keys, engine.label).toHaveLength(2)

        // CONTROL: Inès sees one serving link per file — so the absence below is
        // the field rule, not a page that never draws files
        await page.goto('/briefs/maison-duval')
        await expectBriefFilesListed(page, 'brief', engine.label)

        // WHEN: Hugo, a member who may read the brief but not its files, opens it
        await signOut()
        await createAuthenticatedMember({ email: 'hugo.martin@atelier-duval.example' })
        await page.goto('/briefs/maison-duval')

        // THEN: he reads the brief
        await expect(page.locator('#brief-title'), engine.label).toHaveText(
          'Rénovation Maison Duval'
        )

        // AND: the files region offers him no link
        await expect(page.locator('#brief-files a'), engine.label).toHaveCount(0)

        // AND: the page he was served carries neither storage key
        const html = await page.content()
        for (const key of keys) expect(html, engine.label).not.toContain(key)
      }
    }
  )
})

// ============================================================================
// A many-to-many field on a page bound to one record
//
// A record's many-to-many links live in the junction table. The page's own read of the bound record
// carries them as the records API does, so a `record-field` on the field names them and
// `$record.<field>` resolves to their ids. `-039` covers the many-to-one case.
// ============================================================================

/** The exercises a morning circuit links, and one it does not (the control). */
const CIRCUIT_EXERCISES = ['Burpees', 'Jump squats', 'Plank'] as const
const UNLINKED_EXERCISE = 'Rowing'

/**
 * A fitness studio's training formats, each linking its exercises through a
 * many-to-many relationship. `/formats/:id` binds the page to the format and
 * `/formats/:id/exercises` lists the exercises filtered on its links;
 * `/cards/:id` binds only a container inside the page.
 */
const trainingApp = (options: { readonly exerciseReaders?: readonly string[] } = {}) => ({
  name: 'studio-training',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'formats',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'exercises',
          type: 'relationship' as const,
          relatedTable: 'exercises',
          relationType: 'many-to-many' as const,
          reciprocalField: 'formats',
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'exercises',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'formats',
          type: 'relationship' as const,
          relatedTable: 'formats',
          relationType: 'many-to-many' as const,
          reciprocalField: 'exercises',
          displayField: 'name',
        },
      ],
      permissions: {
        read: options.exerciseReaders ?? ('all' as const),
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  pages: [
    {
      name: 'format',
      path: '/formats/:id',
      meta: { lang: 'en-GB', title: 'Format', description: 'One training format' },
      dataSource: { table: 'formats', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'text' as const,
          element: 'h1' as const,
          props: { id: 'format-name' },
          content: '$record.name',
        },
        { type: 'record-field' as const, props: { id: 'format-exercises', field: 'exercises' } },
      ],
    },
    {
      name: 'format-exercises',
      path: '/formats/:id/exercises',
      meta: { lang: 'en-GB', title: 'Exercises', description: 'The exercises of one format' },
      dataSource: { table: 'formats', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'format-exercise-list' },
          dataSource: {
            table: 'exercises',
            filter: [{ field: 'id', operator: 'in' as const, value: '$record.exercises' }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.name' }],
        },
      ],
    },
    {
      name: 'format-card',
      path: '/cards/:id',
      meta: { lang: 'en-GB', title: 'Format card', description: 'One training format card' },
      components: [
        {
          type: 'container' as const,
          props: { id: 'format-card' },
          dataSource: { table: 'formats', mode: 'single' as const, param: 'id' },
          children: [
            {
              type: 'text' as const,
              element: 'h2' as const,
              props: { id: 'card-name' },
              content: '$record.name',
            },
            { type: 'record-field' as const, props: { id: 'card-exercises', field: 'exercises' } },
          ],
        },
      ],
    },
  ],
})

/**
 * Create the morning circuit, then its three exercises linked to it, and one
 * exercise linked to nothing, through the records API. Returns the circuit's id.
 */
async function createCircuit(page: Page): Promise<string> {
  const format = await page.request.post('/api/tables/formats/records', {
    data: { name: 'Morning circuit' },
  })
  expect(format.status(), await format.text()).toBe(201)
  const formatId = String(((await format.json()) as { id: number | string }).id)
  for (const name of CIRCUIT_EXERCISES) {
    const exercise = await page.request.post('/api/tables/exercises/records', {
      data: { name, formats: [formatId] },
    })
    expect(exercise.status(), await exercise.text()).toBe(201)
  }
  const unlinked = await page.request.post('/api/tables/exercises/records', {
    data: { name: UNLINKED_EXERCISE },
  })
  expect(unlinked.status(), await unlinked.text()).toBe(201)

  // CONTROL: the records API reads the three links
  const read = await page.request.get(`/api/tables/formats/records/${formatId}`)
  const { fields } = (await read.json()) as { fields: { exercises?: readonly unknown[] } }
  expect(fields.exercises ?? []).toHaveLength(3)
  return formatId
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: a many-to-many field on a page bound to one record', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-045: on a page bound to one record, a record-field on a many-to-many field shows each linked record by its display field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the morning circuit, linking Burpees, Jump squats and Plank
      await startServerWithSchema(trainingApp())
      await createAuthenticatedAdmin({ email: 'lea.moreau@studio-training.example' })
      const id = await createCircuit(page)

      // WHEN: Léa opens the circuit's page
      await page.goto(`/formats/${id}`)

      // THEN (control): the page is bound to the circuit
      await expect(page.locator('#format-name')).toHaveText('Morning circuit')

      // AND: the exercises field names each linked exercise, and only those
      const exercises = page.locator('#format-exercises')
      for (const name of CIRCUIT_EXERCISES) await expect(exercises).toContainText(name)
      await expect(exercises).not.toContainText(UNLINKED_EXERCISE)

      // AND: it is not the empty dash, nor the stored ids
      await expect(exercises.locator('[data-slot="record-field-empty"]')).toHaveCount(0)
      await expect(exercises).not.toContainText('[')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-046: in a component bound to one record, a record-field on a many-to-many field shows each linked record by its display field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same circuit, read through a container bound to it rather
      // than through the page
      await startServerWithSchema(trainingApp())
      await createAuthenticatedAdmin({ email: 'lea.moreau@studio-training.example' })
      const id = await createCircuit(page)

      // WHEN: Léa opens the circuit's card
      await page.goto(`/cards/${id}`)

      // THEN (control): the container is bound to the circuit
      await expect(page.locator('#card-name')).toHaveText('Morning circuit')

      // AND: the exercises field names each linked exercise, and only those
      const exercises = page.locator('#card-exercises')
      for (const name of CIRCUIT_EXERCISES) await expect(exercises).toContainText(name)
      await expect(exercises).not.toContainText(UNLINKED_EXERCISE)
      await expect(exercises.locator('[data-slot="record-field-empty"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-047: on a page bound to one record, $record.<many-to-many field> resolves to the linked ids, so a nested list filtered on it shows exactly the linked records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the circuit's page, whose exercise list is filtered on
      // `id in $record.exercises`, and an exercise the circuit does not link
      await startServerWithSchema(trainingApp())
      await createAuthenticatedAdmin({ email: 'lea.moreau@studio-training.example' })
      const id = await createCircuit(page)

      // WHEN: Léa opens the circuit's exercise list
      await page.goto(`/formats/${id}/exercises`)

      // THEN: the list shows the three linked exercises
      const list = page.locator('#format-exercise-list')
      for (const name of CIRCUIT_EXERCISES) {
        await expect(list.getByText(name, { exact: true })).toBeVisible()
      }

      // AND: not the exercise the circuit does not link — the filter resolved
      // to the circuit's links, not to nothing or to every row
      await expect(list.getByText(UNLINKED_EXERCISE, { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-048: a reader who may read the record but not the linked table sees none of the linked records, while one who may sees them all',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a studio whose exercises only admins may read, and the circuit
      // Léa, an admin, built
      await startServerWithSchema(trainingApp({ exerciseReaders: ['admin'] }))
      await createAuthenticatedAdmin({ email: 'lea.moreau@studio-training.example' })
      const id = await createCircuit(page)

      // CONTROL: Léa sees the three exercises on the circuit's page — so their
      // absence below is the table rule, not a page that never draws links
      await page.goto(`/formats/${id}`)
      for (const name of CIRCUIT_EXERCISES) {
        await expect(page.locator('#format-exercises')).toContainText(name)
      }

      // WHEN: Tom, a member who may read formats but not exercises, opens it
      await signOut()
      await createAuthenticatedMember({ email: 'tom.girard@studio-training.example' })
      await page.goto(`/formats/${id}`)

      // THEN: he reads the circuit
      await expect(page.locator('#format-name')).toHaveText('Morning circuit')

      // AND: no exercise name reaches the page he was served
      const html = await page.content()
      for (const name of CIRCUIT_EXERCISES) expect(html).not.toContain(name)
    }
  )
})
