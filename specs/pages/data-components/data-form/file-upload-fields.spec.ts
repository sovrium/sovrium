/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for attachment fields on a page form that EDITS a record
 *
 * A page `form` edits a record, and takes no upload options (`accept`, `dropZone`, `maxFiles`): a
 * form that takes files in is a `forms[]` entry placed with `formRef`, specified in
 * specs/forms/file-uploads.spec.ts. This file covers the attachment column on an EDIT form, which
 * draws its default upload control.
 */

/**
 * The drawn height of an element's first line of text, a stand-in for its type
 * size read from layout rather than from its style: two texts set in the same
 * size draw the same line height.
 */
const textHeightOf = (element: Element): number => {
  const range = document.createRange()
  range.selectNodeContents(element)
  const first = Array.from(range.getClientRects()).find((rect) => rect.width > 0)
  return Math.round((first?.height ?? 0) * 100) / 100
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-007: attachment fields on an edit form', () => {
  const uploadSchema = {
    name: 'form-upload-test-app',
    tables: [
      {
        name: 'job_applications',
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          { name: 'email', type: 'email', required: true },
          {
            name: 'resume',
            type: 'single-attachment',
            required: true,
            allowedFileTypes: ['application/pdf', 'application/msword'],
            maxFileSize: 10_485_760,
          },
          {
            name: 'portfolio',
            type: 'multiple-attachments',
            allowedFileTypes: ['image/jpeg', 'image/png', 'application/pdf'],
            maxFileSize: 5_242_880,
            maxFiles: 5,
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '21',
        name: 'edit-application',
        path: '/careers/apply/:id/edit',
        components: [
          {
            type: 'form',
            dataSource: { table: 'job_applications', mode: 'single', param: 'id' },
            fields: [
              { field: 'name', label: 'Full Name' },
              { field: 'email', label: 'Email Address' },
              { field: 'resume', label: 'Resume' },
            ],
            action: { type: 'crud', operation: 'update', table: 'job_applications' },
          },
        ],
      },
    ],
  } as const

  const seedApplication =
    'INSERT INTO job_applications (name, email, resume) VALUES (\'Jane Doe\', \'jane@example.com\', \'{"name": "resume.pdf", "url": "/uploads/resume.pdf", "size": 1024}\')'

  // ── Declared-bucket binding ───────────────────────────────────────────────
  // The upload field targets the bucket declared on the bound column. TWO buckets are declared on
  // purpose: the CRUD-form field resolver has a "single declared bucket" heuristic (used for the
  // rich-text image button), and with only one bucket in the schema that heuristic would make these
  // specs pass without the column binding ever being read.
  //
  // `documents` is declared `public: true` because this app — like every other
  // app in this file — configures no `auth`, and the upload gate
  // (`createHandlePostBucketFile`) 401s on a private bucket with no session.
  // Its `upload: 'all'` states the anonymous upload these specs make.
  // The other specs here upload anonymously only because the IMPLICIT default
  // bucket resolves to `public: !app.auth`; an explicitly declared bucket gets
  // no such treatment, so a private one is simply unwritable in a no-auth app.
  //
  // That asymmetry is intentional (DEC-072): it is a bounded allowance for anonymous form uploads,
  // not a principle. `APP-BUCKETS-PERM-014` pins both halves, and `APP-BUCKETS-PERM-015` documents
  // the explicit way out (`upload: 'all'`).

  const bucketBoundSchema = {
    name: 'form-upload-bucket-app',
    buckets: [
      { name: 'scratch' },
      { name: 'documents', public: true, permissions: { upload: 'all' } },
    ],
    // `job_applications` is carried over unchanged so the regression can boot
    // this schema after `uploadSchema` in one test: the second boot only ADDS
    // `profiles`, where dropping or narrowing a table would be refused.
    tables: [
      ...uploadSchema.tables,
      {
        name: 'profiles',
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          {
            name: 'avatar',
            type: 'single-attachment',
            bucket: 'documents',
            allowedFileTypes: ['image/jpeg'],
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '31',
        name: 'edit-bucket',
        path: '/careers/:id/edit-bucket',
        components: [
          {
            type: 'form',
            dataSource: { table: 'profiles', mode: 'single', param: 'id' },
            fields: [
              { field: 'name', label: 'Full Name' },
              { field: 'avatar', label: 'Avatar' },
            ],
            action: { type: 'crud', operation: 'update', table: 'profiles' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-037: edit mode pre-fills file inputs with existing attachment data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form bound to an existing job application with attachments
      await startServerWithSchema({
        ...uploadSchema,
        pages: [
          {
            id: '21',
            name: 'edit-application',
            path: '/careers/apply/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'job_applications', mode: 'single', param: 'id' },
                action: { type: 'crud', operation: 'update', table: 'job_applications' },
              },
            ],
          },
        ],
      })

      // AND: a job application record exists with a resume attachment
      await executeQuery(
        'INSERT INTO job_applications (name, email, resume) VALUES (\'Jane Doe\', \'jane@example.com\', \'{"name": "resume.pdf", "url": "/uploads/resume.pdf", "size": 1024}\')'
      )

      // WHEN: user navigates to the edit form
      await page.goto('/careers/apply/1/edit')

      // THEN: the existing resume filename is displayed
      await expect(page.getByText('resume.pdf')).toBeVisible()

      // THEN: the name and email fields are pre-filled
      await expect(page.getByLabel(/full name|name/i)).toHaveValue('Jane Doe')
      await expect(page.getByLabel(/email/i)).toHaveValue('jane@example.com')
    }
  )

  // The attachment field labels itself as every other field does: its label at the size of the
  // other labels, its "Upload complete" line no larger.

  test(
    'APP-PAGES-FORM-077: an attachment field labels itself at the size of every other field label, and its upload status reads no larger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form over an application that already carries a resume
      await startServerWithSchema({
        ...uploadSchema,
        pages: [
          {
            id: '21',
            name: 'edit-application',
            path: '/careers/apply/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'job_applications', mode: 'single', param: 'id' },
                fields: [
                  { field: 'name', label: 'Full Name' },
                  { field: 'email', label: 'Email Address' },
                  { field: 'resume', label: 'Resume' },
                ],
                action: { type: 'crud', operation: 'update', table: 'job_applications' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        'INSERT INTO job_applications (name, email, resume) VALUES (\'Jane Doe\', \'jane@example.com\', \'{"name": "resume.pdf", "url": "/uploads/resume.pdf", "size": 1024}\')'
      )

      // WHEN: the editor opens it
      await page.goto('/careers/apply/1/edit')
      await expect(page.getByText('resume.pdf')).toBeVisible()

      // THEN: the Resume label is drawn at the size the Full Name label is
      const fontSizeOf = (text: string) =>
        page
          .locator('label')
          .filter({ hasText: new RegExp(`^\\s*${text}`) })
          .first()
          .evaluate(textHeightOf)
      const nameLabel = await fontSizeOf('Full Name')
      const resumeLabel = await fontSizeOf('Resume')
      expect(nameLabel).toBeGreaterThan(0)
      expect(resumeLabel).toBe(nameLabel)

      // AND: its upload status line is no larger than a label
      const status = page.getByTestId('upload-progress')
      await expect(status).toHaveText('Upload complete')
      const statusSize = await status.evaluate(textHeightOf)
      expect(statusSize).toBeLessThanOrEqual(nameLabel)
    }
  )

  test(
    'APP-PAGES-FORM-063: the upload targets the bucket declared on the bound column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form whose attachment column declares bucket 'documents'
      await startServerWithSchema(bucketBoundSchema)
      await executeQuery("INSERT INTO profiles (name) VALUES ('Jane Doe')")
      await page.goto('/careers/1/edit-bucket')

      // WHEN: the user selects a file
      const uploadRequest = page.waitForRequest(
        (req) => req.method() === 'POST' && /\/api\/buckets\/[^/]+\/files$/.test(req.url())
      )
      await page.locator('input[type="file"][name="avatar"]').setInputFiles({
        name: 'avatar.jpeg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('jpeg-data'),
      })

      // THEN: the upload is POSTed to the DECLARED bucket, not the implicit default
      const request = await uploadRequest
      expect(new URL(request.url()).pathname).toBe('/api/buckets/documents/files')

      // AND: the preview the field renders back points at that same bucket
      const preview = page.locator('img[data-preview], img[alt="avatar.jpeg"]').first()
      await expect(preview).toBeVisible()
      await expect(preview).toHaveAttribute('src', /\/api\/buckets\/documents\/files\//)
      await expect(preview).not.toHaveAttribute('src', /\/api\/buckets\/system\/files\//)
    }
  )

  test(
    'APP-PAGES-FORM-064: edit mode renders an existing attachment against the declared bucket',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form over a record whose attachment column already holds a
      // bare storage key (the shape `single-attachment` persists)
      await startServerWithSchema(bucketBoundSchema)
      await executeQuery(
        "INSERT INTO profiles (name, avatar) VALUES ('Jane Doe', 'a1b2c3-avatar.jpg')"
      )

      // WHEN: the user opens the edit form
      await page.goto('/careers/1/edit-bucket')

      // THEN: the seeded attachment previews against the declared bucket
      const preview = page.locator('img[data-preview]').first()
      await expect(preview).toBeVisible()
      await expect(preview).toHaveAttribute('src', /\/api\/buckets\/documents\/files\//)
      await expect(preview).not.toHaveAttribute('src', /\/api\/buckets\/system\/files\//)
    }
  )

  test(
    'APP-PAGES-FORM-FILEUPLOAD-REGRESSION: user can complete full file upload fields workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form over an application that already carries a resume
      await startServerWithSchema(uploadSchema)
      await executeQuery(seedApplication)
      await page.goto('/careers/apply/1/edit')

      await test.step('APP-PAGES-FORM-037: edit mode pre-fills file inputs with existing attachment data', async () => {
        await expect(page.getByText('resume.pdf')).toBeVisible()
        await expect(page.getByLabel(/full name|name/i)).toHaveValue('Jane Doe')
        await expect(page.getByLabel(/email/i)).toHaveValue('jane@example.com')
      })

      await test.step('APP-PAGES-FORM-077: an attachment field labels itself at the size of every other field label, and its upload status reads no larger', async () => {
        const sizeOf = (locator: ReturnType<typeof page.locator>) => locator.evaluate(textHeightOf)
        const nameLabel = await sizeOf(
          page
            .locator('label')
            .filter({ hasText: /^\s*Full Name/ })
            .first()
        )
        const resumeLabel = await sizeOf(
          page
            .locator('label')
            .filter({ hasText: /^\s*Resume/ })
            .first()
        )
        expect(resumeLabel).toBe(nameLabel)
        expect(await sizeOf(page.getByTestId('upload-progress'))).toBeLessThanOrEqual(nameLabel)
      })

      // The declared-bucket steps need their own table shape, so they run on a
      // second boot in the same test.
      await startServerWithSchema(bucketBoundSchema)
      await executeQuery(
        "INSERT INTO profiles (name, avatar) VALUES ('Jane Doe', 'a1b2c3-avatar.jpg')"
      )
      await page.goto('/careers/1/edit-bucket')

      await test.step('APP-PAGES-FORM-064: edit mode renders an existing attachment against the declared bucket', async () => {
        const preview = page.locator('img[data-preview]').first()
        await expect(preview).toBeVisible()
        await expect(preview).toHaveAttribute('src', /\/api\/buckets\/documents\/files\//)
      })

      // A second record with no avatar yet, so the upload is a first upload.
      await executeQuery("INSERT INTO profiles (name) VALUES ('John Roe')")
      await page.goto('/careers/2/edit-bucket')

      await test.step('APP-PAGES-FORM-063: the upload targets the bucket declared on the bound column', async () => {
        const uploadRequest = page.waitForRequest(
          (req) => req.method() === 'POST' && /\/api\/buckets\/[^/]+\/files$/.test(req.url())
        )
        await page.locator('input[type="file"][name="avatar"]').setInputFiles({
          name: 'avatar.jpeg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from('jpeg-data'),
        })
        const request = await uploadRequest
        expect(new URL(request.url()).pathname).toBe('/api/buckets/documents/files')
      })
    }
  )
})
