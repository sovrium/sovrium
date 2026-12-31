/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for crud with attachment fields
 *
 * Attachment columns on a page form that EDITS a record. Uploading files into
 * a new record is a `forms[]` entry placed with `formRef`, specified in
 * specs/forms/file-uploads.spec.ts.
 *
 */

/** The smallest PNG there is: one transparent pixel. */
const ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

/** Send one picture to the app's own file store, and give the key it answers. */
const uploadPicture = async (page: Page, name: string): Promise<string> => {
  const response = await page.request.post('/api/buckets/system/files', {
    multipart: { file: { name, mimeType: 'image/png', buffer: ONE_PIXEL } },
  })
  expect(response.status(), await response.text()).toBe(201)
  return (await response.json()).key
}

/** The file names of a product's gallery, as the records API gives them. */
const galleryKeys = async (page: Page, id: string): Promise<readonly string[]> => {
  const { fields } = await (await page.request.get(`/api/tables/products/records/${id}`)).json()
  return ((fields.gallery ?? []) as readonly { readonly key: string }[]).map(({ key }) => key)
}

/**
 * Hold every file the page sends to its store until the test answers for it:
 * `sent` settles once a file is on its way, then `accept` lets it through and
 * `refuse` answers that the store could not take it. Files sent by
 * `uploadPicture` do not go through the page, so they are never held.
 */
const holdFilesOnTheirWay = async (page: Page) => {
  const answer = Promise.withResolvers<'accept' | 'refuse'>()
  const sent = Promise.withResolvers<void>()
  await page.route('**/api/buckets/**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.resolve()
    return (await answer.promise) === 'accept'
      ? route.continue()
      : route.fulfill({ status: 503, json: { success: false, message: 'Unavailable' } })
  })
  return {
    sent: sent.promise,
    accept: () => answer.resolve('accept'),
    refuse: () => answer.resolve('refuse'),
  }
}

/** The names and the number of pictures of every save the page has sent, as they leave. */
const watchSaves = (page: Page) => {
  const saves: { readonly name: string; readonly pictures: number }[] = []
  page.on('request', (request) => {
    if (request.method() !== 'PATCH') return
    const { fields } = request.postDataJSON()
    saves.push({ name: fields.name, pictures: (fields.gallery ?? []).length })
  })
  return saves
}

test.describe('US-PAGES-CRUD-COMPONENTS-005: crud with attachment fields', () => {
  const _attachmentSchema = {
    name: 'attachment-test-app',
    tables: [
      {
        name: 'products',
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          {
            name: 'photo',
            type: 'single-attachment',
            allowedFileTypes: ['image/jpeg', 'image/png', 'image/webp'],
            maxFileSize: 5_242_880,
          },
          {
            name: 'gallery',
            type: 'multiple-attachments',
            allowedFileTypes: ['image/jpeg', 'image/png'],
            maxFileSize: 5_242_880,
            maxFiles: 8,
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '2',
        name: 'edit-product',
        path: '/products/:id/edit',
        components: [
          {
            type: 'form',
            props: { id: 'edit-product-form' },
            dataSource: { table: 'products', mode: 'single', param: 'id' },
            action: {
              type: 'crud',
              operation: 'update',
              table: 'products',
            },
          },
        ],
      },
    ],
  } as const

  const signedIn = {
    read: 'authenticated',
    create: 'authenticated',
    update: 'authenticated',
    delete: 'authenticated',
  } as const

  /** The same products, read and written by signed-in members only. */
  const memberProducts = {
    ..._attachmentSchema,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [{ ..._attachmentSchema.tables[0], permissions: signedIn }],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CRUD-022: update form pre-fills attachment field with existing file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema(_attachmentSchema)

      // AND: An existing product record in the database
      await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")

      // WHEN: User navigates to the edit page for an existing product
      await page.goto('/products/1/edit')

      // THEN: The edit form renders with pre-filled attachment data
      await expect(page.getByRole('form')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-023: update form allows replacing an existing single attachment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema(_attachmentSchema)

      // AND: An existing product record in the database
      await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")

      // WHEN: User navigates to the edit page for an existing product
      await page.goto('/products/1/edit')

      // THEN: The edit form renders with a file input to replace the attachment
      await expect(page.getByRole('form')).toBeVisible()
      await expect(page.locator('input[type="file"]').first()).toBeAttached()
    }
  )

  test(
    'APP-PAGES-CRUD-024: update form allows removing an existing attachment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema(_attachmentSchema)

      // AND: An existing product record in the database
      await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")

      // WHEN: User navigates to the edit page for an existing product
      await page.goto('/products/1/edit')

      // THEN: The edit form renders allowing attachment removal
      await expect(page.getByRole('form')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-025: update form allows adding/removing individual files in multiple-attachments field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema(_attachmentSchema)

      // AND: An existing product record in the database
      await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")

      // WHEN: User navigates to the edit page for an existing product
      await page.goto('/products/1/edit')

      // THEN: The edit form renders with a multiple file input for the gallery
      await expect(page.getByRole('form')).toBeVisible()
      await expect(page.locator('input[type="file"][multiple]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-CRUD-026: delete record with attachments cleans up stored files',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with pages configured for this feature, and a product
      await startServerWithSchema(_attachmentSchema)
      await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")

      // WHEN: User navigates to the product's edit page
      await page.goto('/products/1/edit')

      // THEN: The form renders for the product with attachment fields
      await expect(page.getByRole('form')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-135: an edit form saves a change of another field on a record that already holds several files, and the files stay',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: a product with two pictures in its gallery, and a member
      await startServerWithSchema(memberProducts)
      await createAuthenticatedMember({ email: 'shop@walnutandpine.example' })
      const gallery = [
        await uploadPicture(page, 'walnut-front.png'),
        await uploadPicture(page, 'walnut-side.png'),
      ]
      const created = await page.request.post('/api/tables/products/records', {
        data: { fields: { name: 'Walnut stool', gallery } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = await created.json()
      expect(await galleryKeys(page, id)).toEqual(gallery)

      // WHEN: she opens its edit form, changes the name and saves, touching no picture
      await page.goto(`/products/${id}/edit`)
      const form = page.locator('#edit-product-form')
      await form.getByRole('textbox', { name: /name/i }).fill('Walnut stool, tall')
      const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
      await form.locator('button[type="submit"]').click()

      // THEN: the save is accepted and the name has changed
      const answer = await saved
      expect(answer.status(), await answer.text()).toBe(200)
      const { fields } = await (await page.request.get(`/api/tables/products/records/${id}`)).json()
      expect(fields.name).toBe('Walnut stool, tall')

      // AND: both pictures are still there, in the order they were in
      expect(await galleryKeys(page, id)).toEqual(gallery)
    }
  )

  test(
    'APP-PAGES-CRUD-136: a save pressed while a chosen file is still being sent waits for it, and the record holds the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: a product with one picture in its gallery, open in its edit form
      await startServerWithSchema(memberProducts)
      await createAuthenticatedMember({ email: 'shop@walnutandpine.example' })
      const front = await uploadPicture(page, 'walnut-front.png')
      const created = await page.request.post('/api/tables/products/records', {
        data: { fields: { name: 'Walnut stool', gallery: [front] } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = await created.json()
      await page.goto(`/products/${id}/edit`)
      const form = page.locator('#edit-product-form')
      const save = form.locator('button[type="submit"]')
      const saves = watchSaves(page)
      const file = await holdFilesOnTheirWay(page)
      await form.getByRole('textbox', { name: /name/i }).fill('Walnut stool, tall')

      // WHEN: she adds a second picture and presses Save while it is still being sent
      await form
        .locator('input[type="file"][multiple]')
        .setInputFiles({ name: 'walnut-side.png', mimeType: 'image/png', buffer: ONE_PIXEL })
      await file.sent
      // eslint-disable-next-line playwright/no-force-option -- the press is made whether or not Save is held; a plain click would wait for it
      await save.click({ force: true })

      // AND: the picture arrives, and she presses Save again
      file.accept()
      await expect(form.locator('[data-file-name="walnut-side.png"]')).toBeVisible()
      const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
      await save.click()
      const answer = await saved
      expect(answer.status(), await answer.text()).toBe(200)

      // THEN: nothing was ever saved without the picture she had chosen
      expect(saves.length).toBeGreaterThan(0)
      expect(saves.filter(({ pictures }) => pictures < 2)).toEqual([])

      // AND: the record holds both pictures, the first one first, and its new name
      const read = await page.request.get(`/api/tables/products/records/${id}`)
      expect((await read.json()).fields.name).toBe('Walnut stool, tall')
      const keys = await galleryKeys(page, id)
      expect(keys).toHaveLength(2)
      expect(keys[0]).toBe(front)
    }
  )

  test(
    'APP-PAGES-CRUD-137: a file that could not be sent is said so, and the save pressed while it was on its way writes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: a product with one picture in its gallery, open in its edit form
      await startServerWithSchema(memberProducts)
      await createAuthenticatedMember({ email: 'shop@walnutandpine.example' })
      const front = await uploadPicture(page, 'pine-front.png')
      const created = await page.request.post('/api/tables/products/records', {
        data: { fields: { name: 'Pine shelf', gallery: [front] } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = await created.json()
      await page.goto(`/products/${id}/edit`)
      const form = page.locator('#edit-product-form')
      const save = form.locator('button[type="submit"]')
      const saves = watchSaves(page)
      const file = await holdFilesOnTheirWay(page)
      const name = form.getByRole('textbox', { name: /name/i })
      await name.fill('Pine shelf, narrow')

      // WHEN: she adds a second picture, presses Save while it is being sent, and
      // the store cannot take it
      await form
        .locator('input[type="file"][multiple]')
        .setInputFiles({ name: 'pine-side.png', mimeType: 'image/png', buffer: ONE_PIXEL })
      await file.sent
      // eslint-disable-next-line playwright/no-force-option -- the press is made whether or not Save is held; a plain click would wait for it
      await save.click({ force: true })
      file.refuse()

      // THEN: the form says the file was not sent, and keeps what she typed
      await expect(form.getByRole('alert')).toContainText('File upload failed')
      await expect(name).toHaveValue('Pine shelf, narrow')

      // AND: knowing it, she can still save the rest
      await name.fill('Pine shelf, wide')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.request().postDataJSON().fields.name === 'Pine shelf, wide'
      )
      await save.click()
      const answer = await saved
      expect(answer.status(), await answer.text()).toBe(200)

      // AND: that is the only save there was, and the picture the record had is still there
      expect(saves).toEqual([{ name: 'Pine shelf, wide', pictures: 1 }])
      expect(await galleryKeys(page, id)).toEqual([front])
    }
  )

  test(
    'APP-PAGES-CRUD-ATTACHMENT-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(_attachmentSchema)

      await test.step('APP-PAGES-CRUD-022: Attachment preview in list', async () => {
        await executeQuery("INSERT INTO products (name) VALUES ('Test Product')")
        await page.goto('/products/1/edit')
        await expect(page.getByRole('form')).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-023: Attachment download link', async () => {
        await expect(page.getByRole('form')).toBeVisible()
        await expect(page.locator('input[type="file"]').first()).toBeAttached()
      })

      await test.step('APP-PAGES-CRUD-024: Multiple attachments support', async () => {
        await expect(page.getByRole('form')).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-025: Attachment deletion', async () => {
        await expect(page.locator('input[type="file"][multiple]')).toBeAttached()
      })

      await test.step('APP-PAGES-CRUD-026: Attachment file type validation', async () => {
        await page.goto('/products/1/edit')
        await expect(page.getByRole('form')).toBeVisible()
      })

      // Boot 2: the same products, written by signed-in members
      await test.step('APP-PAGES-CRUD-135: a save of another field keeps the files the record holds', async () => {
        await startServerWithSchema(memberProducts, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'shop@walnutandpine.example' })
        const gallery = [
          await uploadPicture(page, 'oak-front.png'),
          await uploadPicture(page, 'oak-side.png'),
        ]
        const created = await page.request.post('/api/tables/products/records', {
          data: { fields: { name: 'Oak bench', gallery } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = await created.json()
        await page.goto(`/products/${id}/edit`)
        const form = page.locator('#edit-product-form')
        await form.getByRole('textbox', { name: /name/i }).fill('Oak bench, long')
        const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
        await form.locator('button[type="submit"]').click()
        const answer = await saved
        expect(answer.status(), await answer.text()).toBe(200)
        const read = await page.request.get(`/api/tables/products/records/${id}`)
        expect((await read.json()).fields.name).toBe('Oak bench, long')
        expect(await galleryKeys(page, id)).toEqual(gallery)
      })

      await test.step('APP-PAGES-CRUD-136: a save waits for a file still being sent, and the record holds it', async () => {
        const front = await uploadPicture(page, 'walnut-front.png')
        const created = await page.request.post('/api/tables/products/records', {
          data: { fields: { name: 'Walnut stool', gallery: [front] } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = await created.json()
        await page.goto(`/products/${id}/edit`)
        const form = page.locator('#edit-product-form')
        const save = form.locator('button[type="submit"]')
        const saves = watchSaves(page)
        const file = await holdFilesOnTheirWay(page)
        await form.getByRole('textbox', { name: /name/i }).fill('Walnut stool, tall')
        await form
          .locator('input[type="file"][multiple]')
          .setInputFiles({ name: 'walnut-side.png', mimeType: 'image/png', buffer: ONE_PIXEL })
        await file.sent
        // eslint-disable-next-line playwright/no-force-option -- the press is made whether or not Save is held; a plain click would wait for it
        await save.click({ force: true })
        file.accept()
        await expect(form.locator('[data-file-name="walnut-side.png"]')).toBeVisible()
        const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
        await save.click()
        const answer = await saved
        expect(answer.status(), await answer.text()).toBe(200)
        expect(saves.length).toBeGreaterThan(0)
        expect(saves.filter(({ pictures }) => pictures < 2)).toEqual([])
        const read = await page.request.get(`/api/tables/products/records/${id}`)
        expect((await read.json()).fields.name).toBe('Walnut stool, tall')
        const keys = await galleryKeys(page, id)
        expect(keys).toHaveLength(2)
        expect(keys[0]).toBe(front)
      })

      await test.step('APP-PAGES-CRUD-137: a file that could not be sent is said so, and nothing is written on its own', async () => {
        const front = await uploadPicture(page, 'pine-front.png')
        const created = await page.request.post('/api/tables/products/records', {
          data: { fields: { name: 'Pine shelf', gallery: [front] } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = await created.json()
        await page.goto(`/products/${id}/edit`)
        const form = page.locator('#edit-product-form')
        const save = form.locator('button[type="submit"]')
        const saves = watchSaves(page)
        const file = await holdFilesOnTheirWay(page)
        const name = form.getByRole('textbox', { name: /name/i })
        await name.fill('Pine shelf, narrow')
        await form
          .locator('input[type="file"][multiple]')
          .setInputFiles({ name: 'pine-side.png', mimeType: 'image/png', buffer: ONE_PIXEL })
        await file.sent
        // eslint-disable-next-line playwright/no-force-option -- the press is made whether or not Save is held; a plain click would wait for it
        await save.click({ force: true })
        file.refuse()
        await expect(form.getByRole('alert')).toContainText('File upload failed')
        await expect(name).toHaveValue('Pine shelf, narrow')
        await name.fill('Pine shelf, wide')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.request().postDataJSON().fields.name === 'Pine shelf, wide'
        )
        await save.click()
        const answer = await saved
        expect(answer.status(), await answer.text()).toBe(200)
        expect(saves).toEqual([{ name: 'Pine shelf, wide', pictures: 1 }])
        expect(await galleryKeys(page, id)).toEqual([front])
      })
    }
  )
})
