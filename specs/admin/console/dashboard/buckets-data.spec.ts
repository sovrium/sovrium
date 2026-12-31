/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard global Data-tab **Files page** —
 * the operational bucket file browser in the pure data console at
 * `/_admin/files` (US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV / US-ADMIN-BUCKETS-FILES).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/buckets-data.md
 * Source: src/admin/config/pages/data/buckets.ts
 *
 * The sidebar's auto-expanded Files disclosure is the authoritative bucket list. A bare
 * `/_admin/files` 302-REDIRECTS to the FIRST bucket's file browser
 * (`/_admin/files/{first}`), and the selected bucket's `admin-bucket-files` island mounts
 * FULL-WIDTH — no left rail, no "Choose an item" pick prompt. Bucket selection happens in
 * the SIDEBAR (the Files disclosure's child links, `data-nav-files-{name}`).
 *
 * Buckets always have at least one bucket to open: when the operator declares no
 * `app.buckets`, the file browser offers the single built-in **system** bucket
 * (uploads land there regardless of config). So unlike tables/forms, the bare
 * page NEVER renders a whole-page empty state — the redirect always fires.
 *
 * The file browser reads the EXISTING admin file-list endpoint — record DATA, no
 * config editing:
 *   list GET /api/admin/buckets/:bucketName/files
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clickRowAction } from '@/specs/admin/_row-actions'
import {
  elementTop,
  expectGridFlowsInContentColumn,
  expectHeaderHeldThroughContentScroll,
} from '@/specs/admin/console/_helpers'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import { waitForAnswer } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

// An app declaring one bucket. Files exists only where the app declares a
// bucket — the built-in `system` bucket alone (uploads land there regardless of
// config) does not make the destination appear. Once it does, `system` is still
// the FIRST object the browser lists, so the bare page redirects to it.
const bucketsApp = {
  name: 'admin-dashboard-buckets-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'documents' }],
} as const

/**
 * Bytes that ARE what `name` says. An upload is typed by its content, so a
 * `.png` must carry PNG bytes and a `.pdf` PDF bytes, or it is stored (or
 * refused) as the text its filler reads as. The real file is padded to `size`
 * (never cut below it); any other name gets `size` bytes of `fill`.
 */
const fileBytes = (name: string, size: number, fill: string): Buffer => {
  const real = name.endsWith('.png')
    ? makeTestPng(2, 1)
    : name.endsWith('.pdf')
      ? makeTestPdf([name])
      : Buffer.alloc(0)
  const padding = Math.max(0, size - real.length)
  return Buffer.concat([real, Buffer.alloc(padding, real.length === 0 ? fill : ' ')])
}

/**
 * Upload one small text file to the system bucket, failing loudly.
 *
 * Declared up here rather than beside the search block that first needed it,
 * because the fill-geometry specs below need it too and a second copy under
 * another name would be the same seed pretending to be two.
 */
const uploadFile = async (page: Page, name: string): Promise<void> => {
  const res = await page.request.post('/api/buckets/system/files', {
    multipart: { file: { name, mimeType: 'text/plain', buffer: fileBytes(name, 32, 'A') } },
  })
  expect(res.status()).toBe(201)
}

/**
 * Fill the system bucket with enough files that the list overflows its own box.
 *
 * THE COUNT IS THE CONTROL, not scenery. A bucket holding fewer files than fit
 * on screen is the honest edge of `layout: 'fill'` — the grid leaves visible
 * space below the last row rather than collapsing, which is what filling MEANS
 * with a short list — but it is also a bucket on which "the column does not
 * scroll", "the foot is on screen" and "the header did not move" are all true
 * for free, on a surface where the feature is entirely absent. Thirty files is
 * comfortably past what a 900px viewport holds under the quota tile and the
 * upload control.
 */
const seedOverflowingBucket = async (page: Page): Promise<void> => {
  for (let index = 0; index < 30; index++) {
    await uploadFile(page, `ledger-${String(index).padStart(3, '0')}.txt`)
  }
}

/**
 * An app declaring TWO buckets, so a bucket's own usage and the instance total
 * are different numbers. On an app with one bucket holding every byte the two
 * tiles would agree, and a tile reading the wrong endpoint would pass.
 */
const twoBucketsApp = {
  name: 'admin-dashboard-two-buckets-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'documents' }, { name: 'photos' }],
} as const

/**
 * Server options for a fresh local store on a fresh database, so the instance
 * total is exactly the bytes the test uploads. Both halves are needed: the
 * totals are read from the file catalog in the database, so a fresh store
 * directory alone would still count every file an earlier step catalogued on
 * the same database, and a fresh temp directory keeps out the peers' objects
 * left in the shared MinIO bucket the default fixture points at.
 */
const freshLocalStore = async () => ({
  adminBootstrap: ADMIN,
  freshDatabase: true,
  useStorage: false,
  env: {
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: await mkdtemp(join(tmpdir(), 'sovrium-bucket-usage-')),
  },
})

/** Upload `bytes` bytes to a declared bucket, failing loudly. */
const uploadSized = async (
  page: Page,
  bucket: string,
  name: string,
  bytes: number
): Promise<void> => {
  const res = await page.request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: fileBytes(name, bytes, 'D') },
    },
  })
  expect(res.status()).toBe(201)
}

/** One usage tile of a bucket page, found by its label. */
const usageTile = (page: Page, label: 'This bucket' | 'All buckets') =>
  page.locator('[data-component="kpi"]').filter({ hasText: label })

/**
 * An app whose three buckets declare DIFFERENT rules, so each part of the
 * rules line is proven to follow its own declaration rather than appearing
 * wholesale:
 *
 * - `invoices` declares all three — public, a size cap, and the types it takes;
 * - `scans` is private and declares only a size cap, so it must show the cap
 *   and nothing else (no badge, no "Accepts");
 * - `drafts` declares none of them, so it has no rules to show at all.
 *
 * With only `invoices` and `drafts`, a renderer printing every part whenever
 * ANY rule is declared would pass.
 */
const rulesApp = {
  name: 'admin-dashboard-bucket-rules-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    {
      name: 'invoices',
      public: true,
      maxFileSize: 10_485_760,
      allowedMimeTypes: ['image/png', 'image/jpeg', 'application/pdf'],
    },
    { name: 'scans', maxFileSize: 2_097_152 },
    { name: 'drafts' },
  ],
} as const

/**
 * A joinery's two buckets, named in kebab case as bucket names must be. A
 * bucket declares no label, so the console reads each by its name made
 * readable: « Quote documents », « Site photos » (`-009`).
 */
const joineryBucketsApp = {
  name: 'admin-dashboard-joinery-buckets-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'quote-documents' }, { name: 'site-photos' }],
} as const

/** A bucket page's rules line: whether the bucket is public. */
const bucketRules = (page: Page) => page.getByTestId('admin-bucket-rules')

/**
 * A bucket page's upload: the compact « Upload files » trigger at the end of
 * the search row, with the line stating what the bucket takes beside it. It
 * draws no drop zone, so a refusal reaches the operator as a toast.
 */
const uploadControl = (page: Page) => page.locator('#admin-bucket-upload')

/** Pick `file` through the bucket page's « Upload files », as the operator's file dialog would. */
const pickFile = async (
  page: Page,
  file: { readonly name: string; readonly mimeType: string; readonly bytes: number }
): Promise<void> => {
  await uploadControl(page)
    .locator('input[type="file"]')
    .setInputFiles({
      name: file.name,
      mimeType: file.mimeType,
      buffer: fileBytes(file.name, file.bytes, 'S'),
    })
}

/** The toasts on screen, by variant. */
const toasts = (page: Page, variant?: 'success' | 'destructive' | 'error') =>
  page.locator(variant === undefined ? '[data-toast]' : `[data-toast][data-variant="${variant}"]`)

/**
 * Wait until a bucket page has finished reading its own data, so an ABSENCE
 * asserted afterwards is an answer rather than a page still loading. The
 * usage tile reads the same admin bucket API family the rules line does.
 */
const waitForBucketPage = async (page: Page): Promise<void> => {
  await expect(page.getByRole('region', { name: 'File browser' })).toBeVisible()
  await expect(usageTile(page, 'This bucket')).toContainText(/\d/)
}

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA — the GLOBAL Data-tab Files PAGE.
//
// The bucket file browser, reached from the top-level Data tab (`/_admin/files`).
// A bare `/_admin/files` 302-REDIRECTS to the first bucket's file browser (the built-in
// `system` bucket when none are declared), and the selected bucket's
// `admin-bucket-files` island mounts FULL-WIDTH — no left rail, no "Choisir un item"
// pick prompt. Bucket selection happens in the SIDEBAR (the Files disclosure child
// links).
test.describe('US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: global Data-tab Files page (full-width file browser)', () => {
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-001: /_admin/files 302-redirects to the system bucket file browser full-width (no in-pane rail, no pick prompt)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares no buckets (the built-in `system`
      // bucket is always offered — uploads land there regardless of config)
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the bare global Data-tab Files page
      await page.goto('/_admin/files')

      // THEN: it 302-redirects to the FIRST (built-in `system`) bucket's file browser and
      // mounts that bucket's file browser FULL-WIDTH
      await expect(page).toHaveURL('/_admin/files/system')
      await expect(page.getByRole('region', { name: 'File browser' })).toBeVisible()

      // AND: the authoritative bucket list is the sidebar's auto-expanded Files
      // disclosure — asserted positively below.

      // AND: the Files sidebar row is the active row (URL-derived through the redirect)
      await expect(
        page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-files')
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-002: selecting a bucket from the sidebar disclosure mounts its file browser scoped to it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Files page (the bare /_admin/files redirected to
      // the `system` bucket; the Files sidebar disclosure auto-expands, exposing
      // its bucket list)
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/files/system')

      // WHEN: the admin (re-)selects the system bucket from the SIDEBAR disclosure
      // child list (there is no in-pane rail)
      const filesLoad = page.waitForRequest((req) =>
        /\/api\/admin\/buckets\/system\/files(\?|$)/.test(req.url())
      )
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      await dataNav.getByTestId('data-nav-files-system').click()

      // THEN: the URL tracks the selection and the file browser mounts FULL-WIDTH + loads its files
      await expect(page).toHaveURL('/_admin/files/system')
      await filesLoad
      await expect(page.getByRole('region', { name: 'File browser' })).toBeVisible()

      // AND: the selected sidebar child link is the active one (URL-derived); no in-pane rail exists
      await expect(dataNav.getByTestId('data-nav-files-system')).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-003: the selected bucket page breadcrumb reads Admin Dashboard Buckets App / Files / {bucket}',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who deep-links a bucket's global Data-tab file browser
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the system bucket's file-browser page renders
      await page.goto('/_admin/files/system')

      // THEN: the breadcrumb anchors the page brand-home → Files → bucket
      // (the home crumb is the brand label, title-cased from the app name; deep
      // pages carry no intermediate "Data" crumb)
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(
        breadcrumb.getByRole('link', { name: 'Admin Dashboard Buckets App' })
      ).toHaveAttribute('href', '/_admin')
      await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
      await expect(breadcrumb.getByRole('link', { name: 'Files' })).toHaveAttribute(
        'href',
        '/_admin/files'
      )
      await expect(breadcrumb).toContainText(/system/i)
    }
  )

  // ==========================================================================
  // The file list follows its files.
  //
  // The file list sizes to its rows, like every console grid, and the page around it
  // scrolls. Two claims are asserted of that shape: the last file is reachable and the
  // controls above the list keep their place (-004), and the column heads stay with the
  // files they label (-005).
  //
  // WHAT IS ASSERTED IS GEOMETRY, never a class name and never which element
  // owns `overflow`. The probes are shared from `_helpers.ts`.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-004: the file list follows its files — it owns no scroller of its own, scrolling the page reaches the last file, and the upload control keeps its place above it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a bucket holding more files than fit on screen
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOverflowingBucket(page)

      // WHEN: the system bucket's file browser renders, with its rows in it —
      // waited on a ROW, since the region is visible while the island is still
      // a skeleton holding no `<table>` at all
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser).toBeVisible()
      await expect(browser.getByRole('row', { name: /ledger-029/ })).toBeVisible()

      // THEN: the upload control is on screen at rest — the files below it do
      // not push it away
      const uploadTop = await elementTop(page.locator('input[type="file"]').first())
      expect(
        uploadTop,
        'the upload control was pushed off the top of the viewport'
      ).toBeGreaterThan(0)

      // AND: the list is as tall as its files, and scrolling the page around it
      // brings the last file whole into view
      await expectGridFlowsInContentColumn(page, {
        grid: browser,
        lastRow: browser.locator('tbody tr').last(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-005: the column header stays in place while the page scrolls the files under it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same overflowing bucket
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOverflowingBucket(page)
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser.getByRole('row', { name: /ledger-029/ })).toBeVisible()

      // WHEN: the operator scrolls the page down by four hundred pixels
      // THEN: the files travel up and the column heads stay above them
      await expectHeaderHeldThroughContentScroll({
        grid: browser,
        header: browser.locator('thead'),
        firstRow: browser.locator('tbody tr').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-006: a declared bucket page shows its own size beside the total of every bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two declared buckets holding different amounts — 200 KB of
      // documents and 50 KB of photos — on a store that holds nothing else.
      await startServerWithSchema(twoBucketsApp, await freshLocalStore())
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadSized(page, 'documents', 'bail-commercial.pdf', 200 * 1024)
      await uploadSized(page, 'photos', 'facade-rue-oberkampf.pdf', 50 * 1024)

      // WHEN: the operator opens the `documents` bucket.
      await page.goto('/_admin/files/documents')

      // THEN: "This bucket" is what THIS bucket holds, and "All buckets" is
      // the instance total the deployment-wide storage cap is measured
      // against — two different figures, side by side.
      await expect(usageTile(page, 'This bucket')).toContainText('200 KB')
      await expect(usageTile(page, 'All buckets')).toContainText('250 KB')

      // WHEN: the operator opens the `photos` bucket.
      await page.goto('/_admin/files/photos')

      // THEN: its own figure follows the bucket, while the instance total
      // stays put — the control that "This bucket" is not one number pasted on
      // every bucket page.
      await expect(usageTile(page, 'This bucket')).toContainText('50 KB')
      await expect(usageTile(page, 'All buckets')).toContainText('250 KB')
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-RULES-001: a bucket that declares its rules states that it is public, once, on its rules line, and a file over its size cap or of a type it does not take is refused in a message naming the file',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an `invoices` bucket declared public, capped at 10 MB a file,
      // and accepting only PNG, JPEG and PDF.
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens that bucket's file browser.
      await page.goto('/_admin/files/invoices')
      await waitForBucketPage(page)

      // THEN: the rules line says the bucket is public
      const rules = bucketRules(page)
      await expect(rules).toBeVisible()
      await expect(rules.getByTestId('admin-bucket-public')).toHaveText('Public')

      // AND: never as MIME types, and never the cap in bytes
      for (const raw of ['Accepts', 'application/pdf', 'image/png', '10485760']) {
        await expect(rules).not.toContainText(raw)
      }

      // AND: the upload is the « Upload files » button in the search row
      await expect(
        page
          .getByRole('toolbar', { name: 'Search and filters', exact: true })
          .getByRole('button', { name: 'Upload files', exact: true })
      ).toHaveCount(1)
      await expect(uploadControl(page)).toHaveText('Upload files')

      // WHEN: the operator picks an 11 MB scan of the year's statements
      await pickFile(page, {
        name: 'releves-2025.pdf',
        mimeType: 'application/pdf',
        bytes: 11 * 1_048_576,
      })

      // THEN: a message names the file and says it is over the cap
      const refusal = toasts(page)
        .filter({ hasText: 'releves-2025.pdf' })
        .filter({ hasText: /too large/ })
      await expect(refusal).toBeVisible()
      await expect(refusal).toContainText('10')

      // WHEN: the operator picks a text note, a type the bucket does not take
      await pickFile(page, { name: 'notes-chantier.txt', mimeType: 'text/plain', bytes: 200 })

      // THEN: it is refused too, in a message naming it. (It says the upload
      // failed, not that the type is not taken: the server's refusal does not
      // reach the message.)
      await expect(
        toasts(page)
          .filter({ hasText: 'notes-chantier.txt' })
          .filter({ hasText: /upload/ })
      ).toBeVisible()

      // AND: neither file was uploaded
      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser.getByText('releves-2025.pdf')).toHaveCount(0)
      await expect(browser.getByText('notes-chantier.txt')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-RULES-002: each rule appears only when the bucket declares it — a private bucket with a size cap shows no rules line, refuses a file over its cap in a message, and takes a file under it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a private `scans` bucket that declares a 2 MB cap and nothing
      // else.
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens it.
      await page.goto('/_admin/files/scans')
      await waitForBucketPage(page)

      // THEN: a private bucket has nothing to state, so no line is shown
      await expect(bucketRules(page)).toBeHidden()
      await expect(page.getByTestId('admin-bucket-public')).toHaveCount(0)

      // WHEN: the operator picks a 3 MB scan
      await pickFile(page, {
        name: 'kbis-atelier.pdf',
        mimeType: 'application/pdf',
        bytes: 3 * 1_048_576,
      })

      // THEN: it is refused, in a message naming it and the 2 MB cap
      const refusal = toasts(page).filter({ hasText: 'kbis-atelier.pdf' })
      await expect(refusal).toContainText(/too large/)
      await expect(refusal).toContainText('2')

      // WHEN: the operator picks a 40 KB scan instead — the control that the
      // cap, not the upload, refused the first one
      await pickFile(page, {
        name: 'rib-atelier.pdf',
        mimeType: 'application/pdf',
        bytes: 40 * 1024,
      })

      // THEN: it is uploaded and listed
      await expect(toasts(page).filter({ hasText: 'File added' })).toBeVisible()
      await expect(
        page
          .getByRole('region', { name: 'File browser' })
          .getByRole('row', { name: /rib-atelier\.pdf/ })
      ).toBeVisible()
      await expect(
        page.getByRole('region', { name: 'File browser' }).getByText('kbis-atelier.pdf')
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-RULES-003: a private bucket declaring no rules, and the built-in system bucket, show no rules line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same app, whose `drafts` bucket declares no rule at all.
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Positive control on the same server: the line exists where rules are
      // declared, so its absence below is not a feature that never renders.
      await page.goto('/_admin/files/invoices')
      await expect(bucketRules(page)).toBeVisible()

      // WHEN: the operator opens `drafts`, and the page has read its data.
      await page.goto('/_admin/files/drafts')
      await waitForBucketPage(page)

      // THEN: there is nothing to state, so no line is shown — not an empty
      // strip, not a "no rules" placeholder.
      await expect(bucketRules(page)).toBeHidden()
      await expect(page.getByText('per file')).toHaveCount(0)
      await expect(page.getByText('Accepts')).toHaveCount(0)

      // WHEN: the operator opens the built-in system bucket, which is not
      // declared in the app and so has no declared rules.
      await page.goto('/_admin/files/system')
      await waitForBucketPage(page)

      // THEN: it shows no rules line either.
      await expect(bucketRules(page)).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-RULES-004: the rules line, the upload and its refusal follow the operator’s language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the `invoices` bucket, and an operator who reads French.
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/files/invoices')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])

      // WHEN: the operator opens the bucket again.
      await page.goto('/_admin/files/invoices')

      // THEN: the line reads in French, and so does the upload
      const rules = bucketRules(page)
      await expect(rules.getByTestId('admin-bucket-public')).toHaveText('Public')
      await expect(
        page
          .getByRole('toolbar', { name: 'Recherche et filtres', exact: true })
          .getByRole('button', { name: 'Envoyer des fichiers', exact: true })
      ).toHaveCount(1)
      await expect(uploadControl(page)).toHaveText('Envoyer des fichiers')

      // WHEN: she picks a file over the bucket's 10 MB cap
      await pickFile(page, {
        name: 'releves-2025.pdf',
        mimeType: 'application/pdf',
        bytes: 11 * 1_048_576,
      })

      // THEN: the refusal is in French, and not in English beside it
      const refusal = toasts(page).filter({ hasText: 'releves-2025.pdf' })
      await expect(refusal).toContainText('trop volumineux')
      await expect(refusal).not.toContainText('too large')

      // AND: the line states no rule in either language
      for (const repeated of ['Accepte', 'Accepts', 'application/pdf', 'par fichier', 'per file']) {
        await expect(rules).not.toContainText(repeated)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-007: the upload says what the bucket takes before the operator tries, in words — its types and its size cap — and never “up to 1 file”',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an `invoices` bucket taking PNG, JPEG and PDF up to 10 MB a file
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens its file browser
      await page.goto('/_admin/files/invoices')
      await waitForBucketPage(page)

      // THEN: beside « Upload files » the page names the types a person knows
      // them by, and the cap as a size
      const region = page.getByRole('toolbar', { name: 'Search and filters', exact: true })
      for (const word of ['PNG', 'JPEG', 'PDF', '10 MB']) {
        await expect(region).toContainText(word)
      }

      // AND: not the MIME types, and not a count of one file
      await expect(region).not.toContainText('application/pdf')
      await expect(region).not.toContainText('up to 1 file')

      // WHEN: she opens the `drafts` bucket, which declares no rule
      await page.goto('/_admin/files/drafts')
      await waitForBucketPage(page)

      // THEN: it states no type and no cap it does not have
      await expect(uploadControl(page)).toBeVisible()
      await expect(region).not.toContainText('MB')
      await expect(region).not.toContainText('up to 1 file')
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-008: the file browser switches between a list and a grid of cards, and in the grid an image file shows its thumbnail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the `invoices` bucket holding a site photo and a signed quote
      await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // A 1×1 PNG, small enough to inline, real enough for a browser to decode.
      const pixel = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      )
      for (const file of [
        { name: 'releve-tremie.png', mimeType: 'image/png', buffer: pixel },
        {
          name: 'DV-2026-0139-signe.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
        },
      ]) {
        const uploaded = await page.request.post('/api/buckets/invoices/files', {
          multipart: { file },
        })
        expect(uploaded.status(), await uploaded.text()).toBe(201)
      }
      await page.goto('/_admin/files/invoices')
      await waitForBucketPage(page)

      // THEN: the browser opens on the list, and offers the grid beside it
      const layout = page.getByRole('tablist', { name: 'Layout' })
      await expect(layout.getByRole('tab', { name: 'List' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('cell', { name: 'releve-tremie.png', exact: true })).toBeVisible()

      // WHEN: the operator switches to the grid
      await layout.getByRole('tab', { name: 'Grid' }).click()

      // THEN: each file is a card named by the file
      const photo = page.getByRole('listitem').filter({ hasText: 'releve-tremie.png' })
      const quote = page.getByRole('listitem').filter({ hasText: 'DV-2026-0139-signe.pdf' })
      await expect(photo).toBeVisible()
      await expect(quote).toBeVisible()

      // AND: the image's card shows the image itself, decoded, and the PDF's shows none
      const thumbnail = photo.getByRole('img', { name: 'releve-tremie.png' })
      await expect(thumbnail).toBeVisible()
      await expect
        .poll(() => thumbnail.evaluate((image) => (image as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0)
      await expect(quote.getByRole('img', { name: 'DV-2026-0139-signe.pdf' })).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — ONE optimized workflow over the bespoke admin Files
  // page. It also uploads a file and exercises the file-row mode:download config
  // action. Single-dialect (postgres): the download is a storage-layer gesture, and the
  // dialect-sensitive admin file-list read stays covered on BOTH engines by the
  // FILE-BROWSER-REGRESSION below.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-009: the Files list and the breadcrumb name each bucket by its name made readable, never by its identifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a joinery whose buckets are `quote-documents` and `site-photos`,
      // and its admin
      await startServerWithSchema(joineryBucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin lists the buckets the console reads
      const listed = (await (await page.request.get('/api/admin/buckets')).json()) as {
        readonly items: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }

      // THEN: each bucket carries its name made readable beside its identifier
      const labels = new Map(listed.items.map(({ name, label }) => [name, label]))
      expect(labels.get('quote-documents')).toBe('Quote documents')
      expect(labels.get('site-photos')).toBe('Site photos')
      expect(labels.get('system')).toBe('System')

      // WHEN: the admin opens the quote documents
      await page.goto('/_admin/files/quote-documents')
      await waitForBucketPage(page)

      // THEN: the Files list names each bucket readably, its link and test id
      // keeping the identifier
      const quoteDocuments = page.getByTestId('data-nav-files-quote-documents')
      await expect(quoteDocuments).toHaveText('Quote documents')
      await expect(quoteDocuments).toHaveAttribute('href', '/_admin/files/quote-documents')
      await expect(page.getByTestId('data-nav-files-site-photos')).toHaveText('Site photos')

      // AND: the breadcrumb's last crumb names the open bucket the same way
      await expect(page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')).toHaveText(
        'Quote documents'
      )

      // AND: no bucket identifier reaches the Files list
      await expect(
        page
          .locator('[data-testid^="data-nav-files-"]')
          .filter({ hasText: /quote-documents|site-photos/ })
      ).toHaveCount(0)
    }
  )

  eachDialect('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-REGRESSION', (dialect) => {
    test(
      'ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-REGRESSION: a bare page redirects to the system bucket file browser full-width, the breadcrumb resolves, the sidebar disclosure re-selects it, and a file-row mode:download fires a native download to the public buckets API',
      { tag: ['@regression', '@domain:admin'] },
      async ({ startServerWithSchema, page, signIn }) => {
        test.setTimeout(60_000)

        if (dialect === 'postgres') {
          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-001: the bare page redirects to the system bucket file browser full-width (no in-pane rail)', async () => {
            await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/files')
            // Redirects to the first (built-in system) bucket and mounts it full-width — no in-pane rail.
            await expect(page).toHaveURL('/_admin/files/system')
            await expect(page.getByRole('region', { name: 'File browser' })).toBeVisible()
            // The authoritative bucket list is the sidebar's auto-expanded Files
            // disclosure — asserted POSITIVELY, mirroring the PAGE-001 @spec: the Files
            // row is the active row through the redirect. (A `toHaveCount(0)` on an
            // in-pane rail would be vacuous, since no such rail exists to render.)
            await expect(
              page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-files')
            ).toHaveAttribute('aria-current', 'page')
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-003: the breadcrumb reads Admin Dashboard Buckets App / Files / system', async () => {
            const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
            await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
            await expect(breadcrumb.getByRole('link', { name: 'Files' })).toHaveAttribute(
              'href',
              '/_admin/files'
            )
            await expect(breadcrumb).toContainText(/system/i)
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-002: selecting the bucket from the sidebar disclosure (re-)mounts its file browser', async () => {
            const dataNav = page.getByRole('navigation', { name: 'Console' })
            await dataNav.getByTestId('data-nav-files-system').click()
            await expect(page).toHaveURL('/_admin/files/system')
            await expect(page.getByRole('region', { name: 'File browser' })).toBeVisible()
            await expect(dataNav.getByTestId('data-nav-files-system')).toHaveAttribute(
              'aria-current',
              'page'
            )
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-001 + ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-002: a file-row Download is a config mode:download action firing a native browser download to the PUBLIC /api/buckets/* namespace (arbitrary target path, not /api/admin/*)', async () => {
            // Upload a file so the browser has a row to download.
            const upload = await page.request.post('/api/buckets/system/files', {
              multipart: {
                file: {
                  name: 'rapport.pdf',
                  mimeType: 'application/pdf',
                  buffer: makeTestPdf(['PDF bytes for the merged download step']),
                },
              },
            })
            expect(upload.status()).toBe(201)
            await page.goto('/_admin/files/system')
            const browser = page.getByRole('region', { name: 'File browser' })
            await expect(browser).toBeVisible()
            await expect(
              browser
                .getByRole('row', { name: /rapport\.pdf/ })
                .locator('td[data-field="mimeType"]')
            ).toHaveText('PDF')

            const downloadReq = page.waitForRequest((req) =>
              /\/api\/buckets\/system\/files\//.test(req.url())
            )
            const download = page.waitForEvent('download')
            await clickRowAction(browser.getByRole('row', { name: /rapport\.pdf/ }), 'Download')
            const req = await downloadReq
            const file = await download
            expect(file.suggestedFilename()).toContain('rapport')
            expect(req.url()).toContain('/api/buckets/system/files/')
            expect(req.url()).not.toContain('/api/admin/')
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-001 + ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-003: the toolbar offers a search box that narrows the list, and a dead-end term names the term back', async () => {
            const browser = page.getByRole('region', { name: 'File browser' })
            const box = browser.getByRole('searchbox', { name: 'Search files' })
            await expect(box).toBeVisible()

            // It narrows to a real match…
            await box.fill('rapport')
            await expect(browser.getByRole('row', { name: /rapport\.pdf/ })).toBeVisible()

            // …and answers the SEARCH, in the operator's own words, when nothing matches
            await box.fill('zzz-nothing-here')
            await expect(browser.getByRole('status')).toContainText(
              'No file matches “zzz-nothing-here”'
            )
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-004: the box stops at the 200 characters a console search accepts', async () => {
            const browser = page.getByRole('region', { name: 'File browser' })
            const box = browser.getByRole('searchbox', { name: 'Search files' })
            const pasted = 'rapport '.padEnd(201, 'x')
            await box.fill('')
            await box.focus()
            await page.keyboard.insertText(pasted)
            await expect(box).toHaveValue(pasted.slice(0, 200))
            await box.fill('rapport')
            await expect(browser.getByRole('row', { name: /rapport\.pdf/ })).toBeVisible()
          })

          // LAST: this step seeds 31 more files into the shared bucket, so nothing
          // after it could still assert on a short file list. The seed SIZE is the
          // point — a needle on page one is found by an in-memory filter and would
          // prove nothing about the search reaching past the page.
          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-002: the box finds a file that lies beyond the page of rows the grid holds', async () => {
            // The needle goes in FIRST, so the newest-first grid pushes it past the
            // 25-row page it loads.
            await uploadFile(page, 'quarterly-forecast-needle.txt')
            for (let index = 0; index < 30; index++) {
              await uploadFile(page, `bulk-${String(index).padStart(3, '0')}.txt`)
            }
            await page.goto('/_admin/files/system')
            const browser = page.getByRole('region', { name: 'File browser' })

            // Control in two halves: the grid genuinely loaded rows, AND the needle
            // is genuinely out of its reach. Without the first an unmounted grid
            // passes the absence check; without the second the search below could
            // succeed for a file that was on screen all along.
            await expect(browser.getByRole('row', { name: /bulk-029/ })).toBeVisible()
            await expect(browser.getByRole('row', { name: /needle/ })).toHaveCount(0)

            await browser.getByRole('searchbox', { name: 'Search files' }).fill('needle')

            // The search covers the BUCKET rather than the page the grid happened
            // to be holding.
            await expect(
              browser.getByRole('row', { name: /quarterly-forecast-needle\.txt/ })
            ).toBeVisible()
          })

          // AFTER the seed above, deliberately: the bucket now holds more files
          // than a 900px viewport shows, which is the state in which "the last
          // file is reachable" means anything at all.
          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-004: the file list follows its files, and the page scrolls to the last one', async () => {
            await page.goto('/_admin/files/system')
            const browser = page.getByRole('region', { name: 'File browser' })
            await expect(browser).toBeVisible()
            await expect(browser.getByRole('row', { name: /bulk-029/ })).toBeVisible()
            await expectGridFlowsInContentColumn(page, {
              grid: browser,
              lastRow: browser.locator('tbody tr').last(),
            })
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-005: the column header stays in place while the page scrolls the files under it', async () => {
            const browser = page.getByRole('region', { name: 'File browser' })
            await expectHeaderHeldThroughContentScroll({
              grid: browser,
              header: browser.locator('thead'),
              firstRow: browser.locator('tbody tr').first(),
            })
          })

          // LAST, on a fresh boot: the usage tiles need two declared buckets of
          // different sizes on an otherwise empty store, which the system-only app
          // the steps above share cannot provide.
          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-006: a declared bucket page shows its own size beside the total of every bucket', async () => {
            await startServerWithSchema(twoBucketsApp, await freshLocalStore())
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await uploadSized(page, 'documents', 'bail-commercial.pdf', 200 * 1024)
            await uploadSized(page, 'photos', 'facade-rue-oberkampf.pdf', 50 * 1024)
            await page.goto('/_admin/files/documents')
            await expect(usageTile(page, 'This bucket')).toContainText('200 KB')
            await expect(usageTile(page, 'All buckets')).toContainText('250 KB')
          })

          // On its own boot: the rules line needs buckets that declare different
          // rules, which neither app above does.
          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-RULES-001 + ADMIN-DASHBOARD-BUCKETS-DATA-RULES-002 + ADMIN-DASHBOARD-BUCKETS-DATA-RULES-003 + ADMIN-DASHBOARD-BUCKETS-DATA-RULES-004: a public bucket says so once, a file over the cap is refused in a message, a file under it is taken, in the operator’s language, and a bucket declaring nothing shows no line', async () => {
            await startServerWithSchema(rulesApp, { adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })

            await page.goto('/_admin/files/invoices')
            const rules = bucketRules(page)
            await expect(rules.getByTestId('admin-bucket-public')).toHaveText('Public')
            for (const raw of ['Accepts', 'application/pdf', '10485760']) {
              await expect(rules).not.toContainText(raw)
            }
            await pickFile(page, {
              name: 'releves-2025.pdf',
              mimeType: 'application/pdf',
              bytes: 11 * 1_048_576,
            })
            await expect(
              toasts(page)
                .filter({ hasText: 'releves-2025.pdf' })
                .filter({ hasText: /too large/ })
            ).toBeVisible()

            await page.goto('/_admin/files/scans')
            await waitForBucketPage(page)
            await expect(rules).toBeHidden()
            await pickFile(page, {
              name: 'rib-atelier.pdf',
              mimeType: 'application/pdf',
              bytes: 40 * 1024,
            })
            await expect(
              page
                .getByRole('region', { name: 'File browser' })
                .getByRole('row', { name: /rib-atelier\.pdf/ })
            ).toBeVisible()

            await page.goto('/_admin/files/drafts')
            await waitForBucketPage(page)
            await expect(rules).toBeHidden()

            await page.goto('/_admin/files/system')
            await waitForBucketPage(page)
            await expect(rules).toBeHidden()

            await page
              .context()
              .addCookies([
                { name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin },
              ])
            await page.goto('/_admin/files/invoices')
            await expect(rules.getByTestId('admin-bucket-public')).toHaveText('Public')
            await expect(uploadControl(page)).toHaveText('Envoyer des fichiers')
            await pickFile(page, {
              name: 'releves-2025.pdf',
              mimeType: 'application/pdf',
              bytes: 11 * 1_048_576,
            })
            await expect(
              toasts(page)
                .filter({ hasText: 'releves-2025.pdf' })
                .filter({ hasText: 'trop volumineux' })
            ).toBeVisible()
            await expect(rules).not.toContainText('Accepte')
            await page.context().clearCookies({ name: 'sovrium_language' })
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-007: beside « Upload files » the page names the types and the cap the bucket takes, and states none a bucket does not have', async () => {
            await page.goto('/_admin/files/invoices')
            await waitForBucketPage(page)
            const region = page.getByRole('toolbar', { name: 'Search and filters', exact: true })
            for (const word of ['PNG', 'JPEG', 'PDF', '10 MB']) {
              await expect(region).toContainText(word)
            }
            await expect(region).not.toContainText('application/pdf')
            await expect(region).not.toContainText('up to 1 file')

            await page.goto('/_admin/files/drafts')
            await waitForBucketPage(page)
            await expect(uploadControl(page)).toBeVisible()
            await expect(region).not.toContainText('MB')
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-008: the file browser switches to a grid of cards, and an image card shows its thumbnail', async () => {
            const pixel = Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
              'base64'
            )
            for (const file of [
              { name: 'releve-tremie.png', mimeType: 'image/png', buffer: pixel },
              {
                name: 'DV-2026-0139-signe.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
              },
            ]) {
              const uploaded = await page.request.post('/api/buckets/invoices/files', {
                multipart: { file },
              })
              expect(uploaded.status(), await uploaded.text()).toBe(201)
            }
            await page.goto('/_admin/files/invoices')
            await waitForBucketPage(page)
            const layout = page.getByRole('tablist', { name: 'Layout' })
            await expect(layout.getByRole('tab', { name: 'List' })).toHaveAttribute(
              'aria-selected',
              'true'
            )
            await layout.getByRole('tab', { name: 'Grid' }).click()
            const photo = page.getByRole('listitem').filter({ hasText: 'releve-tremie.png' })
            const quote = page.getByRole('listitem').filter({ hasText: 'DV-2026-0139-signe.pdf' })
            const thumbnail = photo.getByRole('img', { name: 'releve-tremie.png' })
            await expect(thumbnail).toBeVisible()
            await expect
              .poll(() => thumbnail.evaluate((image) => (image as HTMLImageElement).naturalWidth))
              .toBeGreaterThan(0)
            await expect(quote).toBeVisible()
            await expect(quote.getByRole('img', { name: 'DV-2026-0139-signe.pdf' })).toHaveCount(0)
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-009: the Files list and the breadcrumb name each bucket by its name made readable', async () => {
            await startServerWithSchema(joineryBucketsApp, { adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/files/quote-documents')
            await waitForBucketPage(page)
            await expect(page.getByTestId('data-nav-files-quote-documents')).toHaveText(
              'Quote documents'
            )
            await expect(page.getByTestId('data-nav-files-site-photos')).toHaveText('Site photos')
            await expect(
              page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')
            ).toHaveText('Quote documents')
          })
        }

        // ── Story: ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-REGRESSION ──
        {
          const { recordsHits } =
            await test.step(`ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-REGRESSION: an admin opens a config-expressed bucket file browser (system-source table + quota kpi), browses + downloads a file, and finds no write affordances on ${dialect}`, async () => {
              const recordsHits: string[] = []
              page.on('request', (req) => {
                if (req.method() === 'GET' && /\/api\/tables\/.+\/records/.test(req.url())) {
                  recordsHits.push(req.url())
                }
              })
              return { recordsHits }
            })

          await test.step('Setup: boot the config file-browser app + sign in admin + upload one file', async () => {
            await startServerWithSchema(fileBrowserApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const upload = await page.request.post('/api/buckets/system/files', {
              multipart: {
                file: {
                  name: 'rapport.pdf',
                  mimeType: 'application/pdf',
                  buffer: makeTestPdf(['PDF bytes for the file-browser regression']),
                },
              },
            })
            expect(upload.status()).toBe(201)
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-001: the system-source table fetches the admin file-list endpoint and renders file rows', async () => {
            const filesRequest = page.waitForRequest((req) =>
              /\/api\/admin\/buckets\/system\/files(\?|$)/.test(req.url())
            )
            await page.goto('/files')
            await filesRequest
            const grid = page.getByRole('table')
            await expect(grid).toBeVisible()
            await expect(page.getByRole('columnheader', { name: 'Fichier' })).toBeVisible()
            await expect(grid).toContainText('rapport.pdf')
            expect(recordsHits).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-003: the quota kpi reads totals.totalBytes from the overview endpoint', async () => {
            await expect(page.getByText('Stockage utilisé', { exact: true })).toBeVisible()
            await expect(page.locator('[data-component="kpi"]').first()).toContainText(/\d/)
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-002: the actions-column download fires a native download to the public buckets API', async () => {
            const grid = page.getByRole('table')
            const download = page.waitForEvent('download')
            const downloadReq = page.waitForRequest((req) =>
              /\/api\/buckets\/system\/files\//.test(req.url())
            )
            await grid
              .getByRole('row', { name: /rapport\.pdf/ })
              .getByRole('button', { name: 'Télécharger' })
              .click()
            const req = await downloadReq
            const file = await download
            expect(file.suggestedFilename()).toContain('rapport')
            expect(req.url()).toContain('/api/buckets/system/files/')
            expect(req.url()).not.toContain('/api/admin/')
          })

          await test.step('ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-004: the file table exposes no record-write affordances (read-only)', async () => {
            await expect(
              page.getByRole('table').locator('td[data-field]', { hasText: 'rapport.pdf' })
            ).toBeVisible()
            await expect(page.getByRole('table').locator('tr[data-add-row]')).toHaveCount(0)
            await expect(
              page.getByRole('button', { name: /Importer|Import CSV|Import a file/i })
            ).toHaveCount(0)
          })
        }
      }
    )
  })
})

// -- THE FILE SEARCH BOX — `-SEARCH-*`
//
// The affordance the page copy promises ("search, sort, filter by type"). The toolbar
// gates the searchbox on the `search` BLOCK, not on the `toolbar: { search: true }`
// flag, so a surface declaring only the flag would offer every control except the one
// its heading names — which is why a presence assertion belongs here.
//
// The reach matters as much as the presence. The grid holds ONE page (25 rows) of a
// genuinely paginated bucket, and the search covers the bucket. The deciding spec seeds
// past that page on purpose: a needle on page one would be found by an in-memory filter
// and prove nothing.
//
// These assert what the operator SEES — never which layer filtered, nor the
// query-string plumbing. --

test.describe('US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: the file browser search box', () => {
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-001: the File browser offers a search box, and it narrows the file list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the system bucket's file browser holding two files
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadFile(page, 'quarterly-forecast.txt')
      await uploadFile(page, 'holiday-roster.txt')
      await page.goto('/_admin/files/system')

      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser).toBeVisible()
      await expect(browser.getByRole('row', { name: /quarterly-forecast/ })).toBeVisible()
      await expect(browser.getByRole('row', { name: /holiday-roster/ })).toBeVisible()

      // WHEN: the operator looks for the search affordance the page copy above
      // the browser promises ("search, sort, filter by type"), and types a word
      // from one of the two file names into it
      const box = browser.getByRole('searchbox', { name: 'Search files' })
      await expect(box).toBeVisible()
      await box.fill('roster')

      // THEN: the box exists AND it narrows the list. Both halves are the same promise:
      // a box that rendered but did nothing would break it as surely as no box at all.
      await expect(browser.getByRole('row', { name: /holiday-roster/ })).toBeVisible()
      await expect(browser.getByRole('row', { name: /quarterly-forecast/ })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-004: the box stops at the 200 characters a console search accepts, so a pasted line never turns the file list into an error',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the system bucket's file browser holding two files
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadFile(page, 'quarterly-forecast.txt')
      await uploadFile(page, 'holiday-roster.txt')
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      const box = browser.getByRole('searchbox', { name: 'Search files' })
      await expect(box).toBeVisible()

      // WHEN: the operator pastes a 201-character line copied from a log
      const pasted = 'holiday-roster '.padEnd(201, 'x')
      await box.focus()
      await page.keyboard.insertText(pasted)

      // THEN: the box holds its first 200 characters
      await expect(box).toHaveValue(pasted.slice(0, 200))

      // AND: the box still searches: a word from a file name finds that file alone
      await box.fill('roster')
      await expect(browser.getByRole('row', { name: /holiday-roster/ })).toBeVisible()
      await expect(browser.getByRole('row', { name: /quarterly-forecast/ })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-002: the box finds a file that lies beyond the page of rows the grid holds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: 31 files where the ONE carrying the search term was uploaded
      // FIRST. The browser reads newest-first, so that file is the oldest and
      // sits well past the 25-row page the grid loads — absent from every row
      // the client ever holds.
      //
      // The seed size is the whole point, as it is for the endpoint-level
      // ADMIN-BUCKETS-FILES-010: a needle on page one is found by an in-memory
      // filter, so a smaller seed would prove nothing about the search reaching past
      // the page.
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadFile(page, 'quarterly-forecast-needle.txt')
      for (let index = 0; index < 30; index++) {
        await uploadFile(page, `bulk-${String(index).padStart(3, '0')}.txt`)
      }
      await page.goto('/_admin/files/system')

      const browser = page.getByRole('region', { name: 'File browser' })

      // Control, in two halves: the grid genuinely loaded rows, AND the needle
      // is genuinely out of its reach. Without the first an unmounted grid
      // would pass the absence check; without the second the search below could
      // succeed for a file that was on screen all along.
      await expect(browser.getByRole('row', { name: /bulk-029/ })).toBeVisible()
      await expect(browser.getByRole('row', { name: /needle/ })).toHaveCount(0)

      // WHEN: the operator looks for the file by name
      await browser.getByRole('searchbox', { name: 'Search files' }).fill('needle')

      // THEN: it is found. The search covers the bucket rather than the page
      // the grid happened to be holding, so a file uploaded weeks ago is one
      // query away instead of unreachable.
      await expect(
        browser.getByRole('row', { name: /quarterly-forecast-needle\.txt/ })
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-003: a term matching no file says so and names the term',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a bucket holding one file
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadFile(page, 'quarterly-forecast.txt')
      await page.goto('/_admin/files/system')

      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser.getByRole('row', { name: /quarterly-forecast/ })).toBeVisible()

      // WHEN: the operator searches for something the bucket does not hold
      await browser.getByRole('searchbox', { name: 'Search files' }).fill('zzz-nothing-here')

      // THEN: the grid answers the SEARCH, echoing the term back so the
      // operator can see which question was answered. The `{query}` token being
      // resolved is the assertion: an unresolved placeholder would show the
      // operator the configuration rather than their own words.
      const noMatch = browser.getByRole('status')
      await expect(noMatch).toContainText('No file matches “zzz-nothing-here”')
      await expect(noMatch).not.toContainText('{query}')
    }
  )
})

// -- US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA (`-SYSTEM-ACTION-*`) — the file browser's
// per-row download gesture as a config `fetch` action.
//
// `FetchActionSchema` (src/domain/models/app/pages/components/action.ts) carries the
// download as a `mode: download` action whose `url` targets the PUBLIC
// `/api/buckets/:name/files/:key` namespace — proving the action `url` is unrestricted (it
// reaches the public buckets API, not only `/api/admin/*`). It is a native browser
// download, not a fetch+toast. --
test.describe('US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: file download converted onto a config fetch action', () => {
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-001: a file-row Download gesture is a config fetch action with mode: download (native browser download, not fetch+toast)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Files page with one uploaded file in the system bucket
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes for the download conversion spec']),
          },
        },
      })
      expect(upload.status()).toBe(201)
      // AND: an image beside it, and a file whose type the console has no word for
      for (const [name, mimeType] of [
        ['logo.png', 'image/png'],
        ['notes.md', 'text/markdown'],
      ] as const) {
        const extra = await page.request.post('/api/buckets/system/files', {
          multipart: { file: { name, mimeType, buffer: fileBytes(name, 64, 'n') } },
        })
        expect(extra.status()).toBe(201)
      }
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser).toBeVisible()

      // AND: the Type column names what each file IS in a reader's words — a
      // stored media type is the machine's spelling — and a type with no word
      // prints as stored rather than vanishing
      const typeOf = (name: RegExp) =>
        browser.getByRole('row', { name }).locator('td[data-field="mimeType"]')
      await expect(typeOf(/rapport\.pdf/)).toHaveText('PDF')
      await expect(typeOf(/logo\.png/)).toHaveText('PNG image')
      await expect(typeOf(/notes\.md/)).toHaveText('text/markdown')

      // WHEN: the admin clicks the file row's Download gesture. A `mode: download`
      // config action triggers a NATIVE browser download — a `download` event fires,
      // NOT a background fetch that paints a toast.
      const download = page.waitForEvent('download')
      await clickRowAction(browser.getByRole('row', { name: /rapport\.pdf/ }), 'Download')

      // THEN: the download resolves with the file's name (download-mode capability)
      const file = await download
      expect(file.suggestedFilename()).toContain('rapport')
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-002: the download action targets the PUBLIC /api/buckets/* namespace (arbitrary target path, not /api/admin/*)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Files page with one uploaded file
      await startServerWithSchema(bucketsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes for the arbitrary-target spec']),
          },
        },
      })
      expect(upload.status()).toBe(201)
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      await expect(browser).toBeVisible()

      // WHEN: the admin downloads the file; capture the download's request URL
      const downloadReq = page.waitForRequest((req) =>
        /\/api\/buckets\/system\/files\//.test(req.url())
      )
      const download = page.waitForEvent('download')
      await clickRowAction(browser.getByRole('row', { name: /rapport\.pdf/ }), 'Download')
      const req = await downloadReq
      await download

      // THEN: the action `url` reached the PUBLIC buckets API (`/api/buckets/*`), proving
      // the target path is unrestricted — NOT routed through an `/api/admin/*` proxy.
      expect(req.url()).toContain('/api/buckets/system/files/')
      expect(req.url()).not.toContain('/api/admin/')
    }
  )
})

// The download workflow runs in the file's one regression above, which uploads a file
// and exercises the file-row mode:download config action (native download → public
// /api/buckets/* namespace). The dialect-sensitive admin file-list read is covered on
// BOTH engines by the FILE-BROWSER-REGRESSION below.

// -- US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA (`-FILE-BROWSER-*`) — the WHOLE read-only
// file-browser SURFACE composed from existing Sovrium components, with no component
// type of its own:
//
// - the FILE TABLE is a `table` bound to `dataSource.system` over `GET
//   /api/admin/buckets/:name/files`, normalizing the `{ items, totalBytes }` envelope
//   (rowsKey 'items', idKey 'key'); app.tables cross-validation is skipped (columns
//   describe the endpoint, not a table);
//
// - the PER-FILE DOWNLOAD is the table `actions` column carrying the `mode: download`
//   `fetch` action to the PUBLIC `/api/buckets/:name/files/:key`;
//
// - the STORAGE QUOTA is a `kpi` bound to `dataSource.system` over `GET
//   /api/admin/buckets/overview`, reading the `totals.totalBytes` scalar.
//
// The specs boot a STANDALONE config app that EXPRESSES the file browser, with an admin
// signed in so the page's client-side fetches reach the admin-gated
// `/api/admin/buckets/*` endpoints (S1 returns 404 only for non-admin/unauth). --

// A config app whose `/files` page expresses the bucket file browser entirely in
// Sovrium config: a quota `kpi` (system source over the overview endpoint) and a
// file `table` (system source over the admin file-list endpoint) whose
// `actions` column carries the `mode: download` action to the PUBLIC buckets API. No
// declared tables — the columns/value-path describe the endpoint envelopes, so
// `app.tables` cross-validation is skipped for both system sources.
const fileBrowserApp = {
  name: 'admin-dashboard-file-browser-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'files',
      name: 'files',
      path: '/files',
      meta: { lang: 'fr-FR', title: 'Fichiers', description: 'Explorateur de fichiers' },
      components: [
        {
          // Storage-quota indicator — a pre-computed scalar from the overview endpoint.
          type: 'kpi',
          label: 'Stockage utilisé',
          dataSource: {
            system: {
              endpoint: '/api/admin/buckets/overview',
              valuePath: 'totals.totalBytes',
            },
          },
          kpiFormat: { type: 'bytes' },
        },
        {
          // File table — rows fed from the admin file-list endpoint, NOT a DB table.
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/buckets/system/files',
              rowsKey: 'items',
              idKey: 'key',
            },
          },
          columns: [
            { field: 'filename', label: 'Fichier' },
            { field: 'mimeType', label: 'Type' },
            { field: 'size', label: 'Taille', align: 'right', format: 'compact' },
            { field: 'createdAt', label: 'Modifié', format: 'short-date' },
            {
              type: 'actions',
              label: '',
              actions: [
                {
                  label: 'Télécharger',
                  icon: 'download',
                  // Download mode → native browser download of the PUBLIC bucket file
                  // route (arbitrary target path, not /api/admin/*).
                  action: {
                    type: 'fetch',
                    mode: 'download',
                    url: '/api/buckets/system/files/$record.key',
                    filename: '$record.filename',
                  },
                },
              ],
            },
          ],
          emptyMessage: 'Aucun fichier',
        },
      ],
    },
  ],
} as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: file browser composed from a system-source table + quota kpi', () => {
  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-001: the file table is a system-source table that fetches /api/admin/buckets/:name/files and renders file rows (never /api/tables/*)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a config app whose `/files` page expresses the file
      // browser as a system-source table, with one uploaded file in the
      // default bucket (so the admin file-list endpoint returns a row).
      await startServerWithSchema(fileBrowserApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes for the file-browser surface spec']),
          },
        },
      })
      expect(upload.status()).toBe(201)

      // Record every records-API GET so we can assert the system-source grid NEVER
      // falls through to /api/tables/:t/records (the columns describe the endpoint
      // envelope, not a declared table).
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/.+\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the page mounts, the grid must hit the configured admin file-list endpoint
      const filesRequest = page.waitForRequest((req) =>
        /\/api\/admin\/buckets\/system\/files(\?|$)/.test(req.url())
      )
      await page.goto('/files')
      await filesRequest

      // THEN: the grid renders its file-row columns + the uploaded file, and never
      // hit the DB-table records endpoint (app.tables cross-validation skipped).
      const grid = page.getByRole('table')
      await expect(grid).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Fichier' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Type' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Taille' })).toBeVisible()
      await expect(grid).toContainText('rapport.pdf')
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-002: each file row carries an actions-column download control through the mode:download action (browse + download from one config surface)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the config file browser with one uploaded file
      await startServerWithSchema(fileBrowserApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes for the file-browser download composition']),
          },
        },
      })
      expect(upload.status()).toBe(201)
      await page.goto('/files')
      const grid = page.getByRole('table')
      await expect(grid).toBeVisible()
      await expect(grid).toContainText('rapport.pdf')

      // WHEN: clicking the file row's actions-column download control. The actions
      // column composes the `mode: download` action onto the system-source rows, firing
      // a NATIVE browser download to the PUBLIC buckets API.
      const download = page.waitForEvent('download')
      const downloadReq = page.waitForRequest((req) =>
        /\/api\/buckets\/system\/files\//.test(req.url())
      )
      await grid
        .getByRole('row', { name: /rapport\.pdf/ })
        .getByRole('button', { name: 'Télécharger' })
        .click()
      const req = await downloadReq
      const file = await download

      // THEN: the download resolves to the file (download-mode capability) and the
      // request reached the PUBLIC `/api/buckets/*` namespace (arbitrary target path).
      expect(file.suggestedFilename()).toContain('rapport')
      expect(req.url()).toContain('/api/buckets/system/files/')
      expect(req.url()).not.toContain('/api/admin/')
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-003: the storage-quota indicator is a system-source kpi reading totals.totalBytes from /api/admin/buckets/overview',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin + one uploaded file, so the pre-computed totals.totalBytes
      // on the overview endpoint is > 0
      await startServerWithSchema(fileBrowserApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes that move the storage quota above zero']),
          },
        },
      })
      expect(upload.status()).toBe(201)

      // WHEN: the page opens, the quota tile starts from the overview endpoint's
      // answer (NOT a DB-table aggregation), whichever door brought it — inside
      // the page or by a read of its own — and reads totals.totalBytes via valuePath
      const overview = waitForAnswer(page, '/api/admin/buckets/overview')
      await page.goto('/files')
      const answer = await overview
      expect(answer.status).toBe(200)
      expect(answer.body).toMatchObject({ totals: { totalBytes: expect.any(Number) } })

      // THEN: the quota KPI tile renders its label + a resolved numeric scalar (a
      // digit means the value-path resolved, not the calm em-dash placeholder)
      await expect(page.getByText('Stockage utilisé', { exact: true })).toBeVisible()
      const tile = page.locator('[data-component="kpi"]').first()
      await expect(tile).toBeVisible()
      await expect(tile).toContainText(/\d/)
    }
  )

  test(
    'ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-004: the system-source file table is read-only — no create/import/inline-edit affordances, browse + download only',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the config file browser with one uploaded file
      await startServerWithSchema(fileBrowserApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const upload = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport.pdf',
            mimeType: 'application/pdf',
            buffer: makeTestPdf(['PDF bytes for the read-only file-browser spec']),
          },
        },
      })
      expect(upload.status()).toBe(201)

      // WHEN: the read-only file browser renders
      await page.goto('/files')
      const grid = page.getByRole('table')
      await expect(grid).toBeVisible()

      // THEN: none of the DB-table write affordances exist (a system source is
      // read-only — there is no records table to write to)
      // The file's row is drawn, so the grid has mounted before the negatives
      await expect(grid.locator('td[data-field]', { hasText: 'rapport.pdf' })).toBeVisible()
      await expect(grid.locator('tr[data-add-row]')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /Importer|Import CSV|Import a file/i })
      ).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: /Select|Sélectionner/i })).toHaveCount(0)
      // Cells are not inline-editable: double-clicking a value opens no editor.
      await grid.getByRole('cell').first().dblclick()
      await expect(page.getByRole('textbox')).toHaveCount(0)

      // AND: the read+download affordance remains — the actions-column download
      // control stays available (browse + download is the read-only MVP surface)
      await expect(grid.getByRole('button', { name: 'Télécharger' }).first()).toBeVisible()
    }
  )
})
