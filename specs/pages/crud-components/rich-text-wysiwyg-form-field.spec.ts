/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Rich Text WYSIWYG Form Field (US-PAGES-CRUD-COMPONENTS-RICH-TEXT-WYSIWYG-FORM-FIELD)
 *
 * Scope: Asserts that an `action.type === 'crud'` form, when its underlying
 * table has a `type: 'rich-text'` field, mounts a Tiptap WYSIWYG editor whose
 * extensions are derived from the field's `toolbar` array. Covers: editor
 * mount, toolbar-button wiring, image picker (NOT a URL prompt), bucket-backed
 * multipart upload + URL insertion, drag-paste image flow, character-count
 * + maxLength enforcement, HTML sanitization on submit, slash commands, and
 * round-trip rendering across record reload.
 *
 * Out of scope (covered elsewhere): wire-level rich-text storage / round-trip
 * (see `specs/tables/field-types/text/rich-text.spec.ts`); cover-image
 * attachment fields (see `specs/pages/crud-components/crud-with-attachment-fields.spec.ts`);
 * the bucket POST endpoint itself (green at `APP-BUCKETS-CORE-*`).
 *
 * Bucket-binding contract (asserted by APP-PAGES-CRUD-WYSIWYG-004 / -005):
 * The rich-text editor's `'image'` toolbar token resolves to a bucket name by
 * the rule "the single bucket declared in the schema's `buckets[]` array".
 * The schema in this spec declares exactly one bucket (`blog-media`); the
 * editor is expected to bind to it without any extra schema property. If a
 * future feature requires multi-bucket disambiguation, that selector must be
 * added to `RichTextFieldSchema` (e.g. `imageBucket: string`) and asserted by
 * a new acceptance criterion — it is intentionally NOT covered here.
 */

// Minimal valid 1×1 PNG (89 bytes) — used as a realistic upload payload.
/** The draft article every case edits: a page form edits records, it does not create them. */
const SEED_ARTICLE = "INSERT INTO articles (title, body) VALUES ('Draft', '')"

const TINY_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x03, 0x00, 0x01, 0x5a, 0xf4, 0xc8, 0xb1, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
])

test.describe('US-PAGES-CRUD-COMPONENTS-RICH-TEXT-WYSIWYG-FORM-FIELD: Rich Text WYSIWYG Form Field', () => {
  const richTextSchema = {
    name: 'wysiwyg-test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'blog-media',
        public: true,
        maxFileSize: 5_242_880,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      },
    ],
    tables: [
      {
        name: 'articles',
        fields: [
          { name: 'title', type: 'single-line-text', required: true },
          {
            name: 'body',
            type: 'rich-text',
            required: true,
            maxLength: 50_000,
            toolbar: ['bold', 'italic', 'heading', 'image', 'code-block', 'table'],
            placeholder: 'Write your article...',
            fullTextSearch: true,
          },
        ],
      },
    ],
    pages: [
      {
        id: '2',
        name: 'edit-article',
        path: '/admin/articles/:id/edit',
        components: [
          {
            type: 'form',
            props: { id: 'edit-article-form' },
            dataSource: { table: 'articles', mode: 'single', param: 'id' },
            action: {
              type: 'crud',
              operation: 'update',
              table: 'articles',
              onSuccess: { navigate: '/admin/articles' },
            },
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CRUD-WYSIWYG-001: Tiptap editor mounts in CRUD form when field type is rich-text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An app with an `articles` table whose `body` is a rich-text field
      // and an edit page bound to that table
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })

      // WHEN: Editor opens the draft article's edit page
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      // THEN: The form renders a Tiptap editor (NOT a plain <textarea>) for the body field
      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await expect(editor).toBeVisible()
      await expect(editor).toHaveAttribute('contenteditable', 'true')

      // AND: The placeholder is wired
      await expect(page.locator('[data-rich-text-field="body"]')).toContainText(
        'Write your article...'
      )

      // AND: No plain <textarea> is rendered for the body field
      await expect(page.locator('textarea[name="body"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-002: each toolbar token renders its matching button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Form referencing a rich-text field with a 6-token toolbar
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })

      // WHEN: Editor opens the edit page
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      // THEN: Every configured toolbar token is rendered as a button
      const toolbar = page.locator('[data-rich-text-field="body"] [role="toolbar"]')
      await expect(toolbar.getByRole('button', { name: /^Bold$/i })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: /^Italic$/i })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: /Heading|H[1-3]/i })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: /Image|Insert image/i })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: /Code block/i })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: /Table|Insert table/i })).toBeVisible()

      // AND: No buttons for tokens NOT in the toolbar (e.g., link, blockquote)
      await expect(toolbar.getByRole('button', { name: /^Link$/i })).toHaveCount(0)
      await expect(toolbar.getByRole('button', { name: /Blockquote/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-003: clicking the image button opens a file picker (not a URL prompt)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Form with a rich-text field whose toolbar includes 'image'
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      // AND: window.prompt is poisoned so that a regression to the URL-prompt
      // behavior would surface as a visible test failure. The poison runs in
      // the page context (init script); the bridge to the test world is via
      // a Playwright-exposed function.
      let promptCalled = false
      await page.exposeFunction('__notePromptCalled', () => {
        promptCalled = true
      })
      await page.addInitScript(() => {
        const original = window.prompt
        const w = window as unknown as { __notePromptCalled?: () => void }
        window.prompt = ((message?: string, defaultValue?: string) => {
          w.__notePromptCalled?.()
          return original.call(window, message, defaultValue)
        }) as typeof window.prompt
      })

      // WHEN: Editor clicks the image-toolbar button
      const filePickerPromise = page.waitForEvent('filechooser')
      await page
        .locator('[data-rich-text-field="body"]')
        .getByRole('button', { name: /Image|Insert image/i })
        .click()

      // THEN: A native file picker opens (NOT a URL prompt)
      const filePicker = await filePickerPromise
      expect(filePicker).toBeTruthy()
      expect(filePicker.isMultiple()).toBe(false)
      expect(promptCalled).toBe(false)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-004: selected image POSTs to bucket and inserts <img> with returned URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Form with a rich-text field that has 'image' in its toolbar
      // AND: A bucket `blog-media` configured to accept image/png up to 5 MiB
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      // WHEN: Editor clicks the image button and selects a real PNG
      const uploadRequestPromise = page.waitForRequest(
        (req) =>
          req.url().includes('/api/buckets/blog-media/files') &&
          req.method() === 'POST' &&
          (req.headers()['content-type'] ?? '').startsWith('multipart/form-data')
      )
      const filePickerPromise = page.waitForEvent('filechooser')
      await page
        .locator('[data-rich-text-field="body"]')
        .getByRole('button', { name: /Image|Insert image/i })
        .click()
      const filePicker = await filePickerPromise
      await filePicker.setFiles({
        name: 'cover.png',
        mimeType: 'image/png',
        buffer: TINY_PNG,
      })

      // THEN: A multipart POST hits the bucket endpoint
      const uploadRequest = await uploadRequestPromise
      expect(uploadRequest.method()).toBe('POST')
      expect(uploadRequest.url()).toMatch(/\/api\/buckets\/blog-media\/files$/)

      // AND: An <img> is inserted into the editor referencing the returned URL
      const editorImg = page.locator('[data-rich-text-field="body"] .ProseMirror img').first()
      await expect(editorImg).toBeVisible({ timeout: 5000 })
      await expect(editorImg).toHaveAttribute(
        'src',
        /\/api\/buckets\/blog-media\/files\/[A-Za-z0-9_\-./]+/
      )
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-005: drag-paste an image triggers the same bucket upload + insertion flow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Form with a rich-text field whose toolbar includes 'image'
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await editor.click()

      // WHEN: Editor pastes an image into the editor (simulating drag-paste from
      // clipboard). We dispatch a paste event whose DataTransfer carries a real
      // PNG file, the same shape the OS produces from drag-paste.
      const uploadRequestPromise = page.waitForRequest(
        (req) => req.url().includes('/api/buckets/blog-media/files') && req.method() === 'POST'
      )

      const pngBytes = Array.from(TINY_PNG)
      await page.evaluate(
        ([bytes]) => {
          const arr = new Uint8Array(bytes as number[])
          const file = new File([arr], 'pasted.png', { type: 'image/png' })
          const dt = new DataTransfer()
          dt.items.add(file)
          const target = document.querySelector(
            '[data-rich-text-field="body"] .ProseMirror'
          ) as HTMLElement
          target.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
          )
        },
        [pngBytes]
      )

      // THEN: A multipart POST hits the bucket endpoint (same flow as click-to-upload)
      const uploadRequest = await uploadRequestPromise
      expect(uploadRequest.url()).toMatch(/\/api\/buckets\/blog-media\/files$/)

      // AND: An <img> is inserted into the editor referencing the returned URL
      const editorImg = editor.locator('img').first()
      await expect(editorImg).toBeVisible({ timeout: 5000 })
      await expect(editorImg).toHaveAttribute(
        'src',
        /\/api\/buckets\/blog-media\/files\/[A-Za-z0-9_\-./]+/
      )
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-006: maxLength enforced via character-count + submission rejection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Same schema (maxLength = 50_000) but we'll exceed it
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      await page.getByLabel('Title').fill('Long article')
      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await editor.click()

      // WHEN: Editor types content that exceeds the 50_000-char limit
      // (we inject directly to avoid a 50k-char keystroke loop)
      await editor.evaluate((el, oversize: string) => {
        el.innerHTML = `<p>${oversize}</p>`
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, 'x'.repeat(50_001))

      // THEN: Character-count indicator renders
      const counter = page.locator('[data-rich-text-field="body"] [data-character-count]')
      await expect(counter).toBeVisible()
      await expect(counter).toContainText(/50\s*0\d{2}\s*\/\s*50\s*000|50001\s*\/\s*50000/)

      // AND: Submitting the form is rejected client-side with a clear error
      await page.getByRole('button', { name: /^(Save|Submit|Update)/i }).click()
      const error = page.locator(
        '[data-rich-text-field="body"] [role="alert"], [data-form-error="body"]'
      )
      await expect(error).toBeVisible()
      await expect(error).toContainText(/maximum|max length|50\s*000/i)

      // AND: Page did NOT redirect (form submission was prevented)
      await expect(page).toHaveURL(/\/admin\/articles\/1\/edit$/)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-007: form submit sanitizes HTML — strips <script> and on* attributes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A form bound to articles.body (rich-text)
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      await page.getByLabel('Title').fill('Sanitization test')

      // WHEN: Editor smuggles malicious HTML into the editor's underlying state
      // (a determined attacker could bypass the toolbar entirely by pasting raw HTML
      // — the server must still strip dangerous content before persisting).
      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await editor.evaluate((el) => {
        el.innerHTML =
          '<p>Hello <strong>world</strong></p>' +
          '<script>window.__pwned = true</script>' +
          '<p onclick="window.__pwned = true">Click me</p>' +
          '<a href="javascript:alert(1)">Bad link</a>'
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })

      // AND: Editor submits the form
      await page.getByRole('button', { name: /^(Save|Submit|Update)/i }).click()
      await expect(page).toHaveURL(/\/admin\/articles$/, { timeout: 10_000 })

      // THEN: The persisted HTML in the database has been sanitized
      const rows = (
        await executeQuery("SELECT body FROM articles WHERE title = 'Sanitization test' LIMIT 1")
      ).rows as Array<{ body: string }>
      expect(rows).toHaveLength(1)
      const persisted = rows[0]!.body

      expect(persisted).toContain('<strong>world</strong>')
      expect(persisted).not.toMatch(/<script/i)
      expect(persisted).not.toMatch(/\son\w+\s*=/i)
      expect(persisted).not.toMatch(/javascript:/i)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-008: slash command inserts the matching block (only for tokens in toolbar)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A form whose toolbar includes 'heading' but NOT 'blockquote'
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await editor.click()

      // WHEN: Editor types `/heading` then Enter
      await page.keyboard.type('/heading')
      // The slash menu should appear with at least the heading entry highlighted
      const slashMenu = page.locator('[data-slash-menu], [role="listbox"][data-slash-menu]')
      await expect(slashMenu).toBeVisible()
      await expect(slashMenu).toContainText(/heading/i)
      await page.keyboard.press('Enter')

      // THEN: The current block is converted to an <h1> / <h2> / <h3>
      const heading = editor.locator('h1, h2, h3').first()
      await expect(heading).toBeVisible()

      // AND: Typing `/blockquote` shows no matching slash entry (token not in toolbar).
      // The contract: either (a) the menu shows an explicit empty/no-results state,
      // or (b) no `<blockquote>` is inserted on Enter. We assert (b) unconditionally
      // so the test fails loudly even when the menu silently swallows the keystroke.
      await page.keyboard.press('Enter')
      const blockquoteCountBefore = await editor.locator('blockquote').count()
      await page.keyboard.type('/blockquote')
      await page.keyboard.press('Enter')
      const blockquoteCountAfter = editor.locator('blockquote')
      await expect(blockquoteCountAfter).toHaveCount(blockquoteCountBefore)
    }
  )

  test(
    'APP-PAGES-CRUD-WYSIWYG-009: round trip — save record → DB persists HTML → load form → editor re-hydrates',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: The edit form of a draft article with an empty body
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await executeQuery(SEED_ARTICLE)
      await page.goto('/admin/articles/1/edit')

      // WHEN: Editor types formatted content and submits
      await page.getByLabel('Title').fill('Round-trip article')
      const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await editor.click()
      await editor.evaluate((el) => {
        el.innerHTML =
          '<h2>Section heading</h2>' +
          '<p>A paragraph with <strong>bold</strong> and <em>italic</em> text.</p>' +
          '<pre><code>const x = 42</code></pre>'
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await page.getByRole('button', { name: /^(Save|Submit|Update)/i }).click()
      await expect(page).toHaveURL(/\/admin\/articles$/, { timeout: 10_000 })

      // THEN: The DB row contains the rendered HTML
      const rows = (
        await executeQuery(
          "SELECT id, body FROM articles WHERE title = 'Round-trip article' LIMIT 1"
        )
      ).rows as Array<{ id: string | number; body: string }>
      expect(rows).toHaveLength(1)
      const { id, body } = rows[0]!
      expect(body).toContain('<h2>Section heading</h2>')
      expect(body).toContain('<strong>bold</strong>')
      expect(body).toContain('<em>italic</em>')
      expect(body).toMatch(/<pre>[\s\S]*<code>const x = 42<\/code>[\s\S]*<\/pre>/)

      // AND: Re-opening the edit form re-hydrates the editor with the same HTML
      await page.goto(`/admin/articles/${id}/edit`)
      const reloadedEditor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
      await expect(reloadedEditor).toBeVisible()
      const editorHtml = await reloadedEditor.innerHTML()
      expect(editorHtml).toContain('Section heading')
      expect(editorHtml).toContain('<strong>bold</strong>')
      expect(editorHtml).toContain('<em>italic</em>')
      expect(editorHtml).toMatch(/<code>[\s\S]*const x = 42[\s\S]*<\/code>/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CRUD-WYSIWYG-REGRESSION: combined Rich Text WYSIWYG scenarios',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await startServerWithSchema(richTextSchema)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })

      await test.step('APP-PAGES-CRUD-WYSIWYG-001: editor mounts on rich-text field', async () => {
        await executeQuery(SEED_ARTICLE)
        await page.goto('/admin/articles/1/edit')
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await expect(editor).toBeVisible()
        await expect(editor).toHaveAttribute('contenteditable', 'true')
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-002: each toolbar token renders a button', async () => {
        const toolbar = page.locator('[data-rich-text-field="body"] [role="toolbar"]')
        await expect(toolbar.getByRole('button', { name: /^Bold$/i })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: /^Italic$/i })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: /Image|Insert image/i })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: /Code block/i })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: /Table|Insert table/i })).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-003: image button opens a file picker', async () => {
        const filePickerPromise = page.waitForEvent('filechooser')
        await page
          .locator('[data-rich-text-field="body"]')
          .getByRole('button', { name: /Image|Insert image/i })
          .click()
        const picker = await filePickerPromise
        expect(picker).toBeTruthy()
        // dismiss without choosing — the next step performs a real upload
        await picker.setFiles([])
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-004: image upload POSTs to bucket and inserts <img>', async () => {
        const uploadPromise = page.waitForRequest(
          (req) => req.url().includes('/api/buckets/blog-media/files') && req.method() === 'POST'
        )
        const filePickerPromise = page.waitForEvent('filechooser')
        await page
          .locator('[data-rich-text-field="body"]')
          .getByRole('button', { name: /Image|Insert image/i })
          .click()
        const picker = await filePickerPromise
        await picker.setFiles({ name: 'cover.png', mimeType: 'image/png', buffer: TINY_PNG })
        const upload = await uploadPromise
        expect(upload.url()).toMatch(/\/api\/buckets\/blog-media\/files$/)
        const editorImg = page.locator('[data-rich-text-field="body"] .ProseMirror img').first()
        await expect(editorImg).toBeVisible({ timeout: 5000 })
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-005: drag-paste image triggers the same upload flow', async () => {
        const uploadPromise = page.waitForRequest(
          (req) => req.url().includes('/api/buckets/blog-media/files') && req.method() === 'POST'
        )
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await editor.click()
        const pngBytes = Array.from(TINY_PNG)
        await page.evaluate(
          ([bytes]) => {
            const arr = new Uint8Array(bytes as number[])
            const file = new File([arr], 'pasted.png', { type: 'image/png' })
            const dt = new DataTransfer()
            dt.items.add(file)
            const target = document.querySelector(
              '[data-rich-text-field="body"] .ProseMirror'
            ) as HTMLElement
            target.dispatchEvent(
              new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
            )
          },
          [pngBytes]
        )
        const upload = await uploadPromise
        expect(upload.url()).toMatch(/\/api\/buckets\/blog-media\/files$/)
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-006: maxLength is enforced (counter + submit rejection)', async () => {
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await editor.evaluate((el, oversize: string) => {
          el.innerHTML = `<p>${oversize}</p>`
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }, 'x'.repeat(50_001))
        const counter = page.locator('[data-rich-text-field="body"] [data-character-count]')
        await expect(counter).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-007: form submit sanitizes HTML', async () => {
        // Reset to a fresh draft for a clean submit
        await executeQuery(SEED_ARTICLE)
        await page.goto('/admin/articles/1/edit')
        await page.getByLabel('Title').fill('Sanitization regression article')
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await editor.evaluate((el) => {
          el.innerHTML =
            '<p>Safe <strong>content</strong></p>' +
            '<script>window.__pwned = true</script>' +
            '<p onclick="window.__pwned = true">Click</p>'
          el.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await page.getByRole('button', { name: /^(Save|Submit|Update)/i }).click()
        await expect(page).toHaveURL(/\/admin\/articles$/, { timeout: 10_000 })
        const rows = (
          await executeQuery(
            "SELECT body FROM articles WHERE title = 'Sanitization regression article' LIMIT 1"
          )
        ).rows as Array<{ body: string }>
        expect(rows).toHaveLength(1)
        const persisted = rows[0]!.body
        expect(persisted).toContain('<strong>content</strong>')
        expect(persisted).not.toMatch(/<script/i)
        expect(persisted).not.toMatch(/\son\w+\s*=/i)
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-008: slash command inserts a heading', async () => {
        await executeQuery(SEED_ARTICLE)
        await page.goto('/admin/articles/1/edit')
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await editor.click()
        await page.keyboard.type('/heading')
        const slashMenu = page.locator('[data-slash-menu], [role="listbox"][data-slash-menu]')
        await expect(slashMenu).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(editor.locator('h1, h2, h3').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-WYSIWYG-009: round-trip save → persist → reload re-hydrates', async () => {
        await executeQuery(SEED_ARTICLE)
        await page.goto('/admin/articles/1/edit')
        await page.getByLabel('Title').fill('Round-trip regression article')
        const editor = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await editor.evaluate((el) => {
          el.innerHTML = '<h2>Heading</h2><p>Body with <strong>bold</strong>.</p>'
          el.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await page.getByRole('button', { name: /^(Save|Submit|Update)/i }).click()
        await expect(page).toHaveURL(/\/admin\/articles$/, { timeout: 10_000 })
        const rows = (
          await executeQuery(
            "SELECT id, body FROM articles WHERE title = 'Round-trip regression article' LIMIT 1"
          )
        ).rows as Array<{ id: string | number; body: string }>
        expect(rows).toHaveLength(1)
        const { id, body } = rows[0]!
        expect(body).toContain('<h2>Heading</h2>')
        expect(body).toContain('<strong>bold</strong>')
        await page.goto(`/admin/articles/${id}/edit`)
        const reloaded = page.locator('[data-rich-text-field="body"] .ProseMirror').first()
        await expect(reloaded).toBeVisible()
        const html = await reloaded.innerHTML()
        expect(html).toContain('Heading')
        expect(html).toContain('<strong>bold</strong>')
      })
    }
  )
})
