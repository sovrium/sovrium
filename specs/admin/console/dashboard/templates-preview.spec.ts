/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the console's read-only **Templates** page — the app's
 * template assets listed, each rendered with its sample data in a sandboxed
 * frame (US-ADMIN-CONSOLE-DASHBOARD-TEMPLATES-PREVIEW).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/templates-preview.md
 * These specs pin BEHAVIOUR through roles and `data-testid`s only, so the copy pass can reword
 * every label without touching them.
 *
 * Templates are files beside the config, so every spec boots a real project
 * directory (`writeAssetProject` + `startAssetProject`) and signs its
 * bootstrapped admin in (`signInToProject`); the authentication fixtures are
 * bound to `startServerWithSchema` and cannot reach a project server.
 */

import { test, expect } from '@/specs/fixtures'
import {
  RENDERER_OFF,
  buildDocx,
  startAssetProject,
  wParagraph,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import {
  PROJECT_ADMIN_ENV,
  signInContextToProject,
  signInToProject,
} from '@/specs/fixtures/project-session'
import type { AssetProject } from '@/specs/fixtures/documents'
import type { ProjectSession } from '@/specs/fixtures/project-session'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const SAMPLE = { invoice: { number: 'SAMPLE-0001', customer: 'Sample Customer SARL' } }

/** A project shipping an invoice, a reminder email, a Word contract, a logo and a data file. */
const project = (mockImageUrl = 'images/logo.png'): Promise<AssetProject> =>
  writeAssetProject(
    {
      name: 'billing-app',
      auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
      assets: [
        { path: 'templates/invoice.html', description: 'Invoice layout, A4', sampleData: SAMPLE },
        { path: 'templates/reminder-email.html', sampleData: SAMPLE },
        { path: 'templates/blank.html' },
        { path: 'templates/contract.docx', description: 'Client contract' },
        { path: 'images/logo.png' },
        { path: 'samples/extra.json' },
      ],
      automations: [
        {
          name: 'mail-reminder',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'mail',
              type: 'email',
              operator: 'send',
              props: {
                to: 'accounts@atelier-dupont.example',
                subject: 'Reminder',
                template: { asset: 'templates/reminder-email.html' },
              },
            },
          ],
        },
      ],
    },
    {
      'templates/invoice.html':
        '<h1 id="title">Invoice {{invoice.number}}</h1><p>Billed to {{invoice.customer}}</p>' +
        "<script>document.getElementById('title').textContent = 'SCRIPT RAN'</script>" +
        `<img src="${mockImageUrl}">`,
      'templates/reminder-email.html':
        '<style>.due { color: #b91c1c; }</style><p class="due">Invoice {{invoice.number}} is overdue.</p>',
      'templates/blank.html': '<h1>Invoice {{invoice.number}}</h1>',
      'templates/contract.docx': buildDocx({
        body: wParagraph('Contract for {{invoice.customer}}'),
      }),
      'images/logo.png': makeTestPng(120, 40),
      'samples/extra.json': '{}',
    }
  )

/** Boot a project with its admin, and return the server and a signed-in session. */
const boot = async (p: AssetProject, storageEnv: Record<string, string>) => {
  const server = await startAssetProject(p, {
    ...storageEnv,
    ...RENDERER_OFF,
    ...PROJECT_ADMIN_ENV,
  })
  const session = await signInToProject(server.url)
  return { server, session }
}

const apiGet = (url: string, session: ProjectSession | undefined, path: string) =>
  fetch(`${url}${path}`, { headers: session ? { cookie: session.cookie } : {} })

/** Open one template the way an operator does: its row in the gallery. */
const openFromGallery = async (page: Page, serverUrl: string, path: string): Promise<void> => {
  await page.goto(`${serverUrl}/_admin/templates`)
  await page.getByTestId(`template-row-${path}`).click()
  await expect(page.getByTestId('template-preview')).toBeVisible()
}

/**
 * The preview's title block under the header: a template that declares a
 * description reads it there, once, as a sentence; one that declares none writes
 * nothing there — its path is already the header's subline, so it is never
 * printed again.
 */
const expectPreviewTitle = async (page: Page, description: string | null): Promise<void> => {
  const title = page.getByTestId('template-preview-title')
  if (description === null) {
    // Nothing is written there: no sentence, and never the path a second time
    await expect(title.locator('p')).toHaveCount(0)
    expect((await title.allInnerTexts()).join('').trim()).toBe('')
    return
  }
  await expect(title).toHaveCount(1)
  await expect(title.locator('p')).toHaveText(description)
  await expect(title.getByRole('heading', { level: 2 })).toHaveCount(0)
}

/** `admin.templates.preview.blurb`, verbatim from the console catalog. */
const PREVIEW_BLURB = 'rendered with its sample data, the way an automation sends it.'

/**
 * `-013`: the preview page is headed by the template's label, and the line
 * under the heading reads its path in a monospaced face, a middle dot, then
 * what the page shows.
 */
const expectPageHeading = async (page: Page, label: string, path: string): Promise<void> => {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(label)
  const subline = page
    .getByRole('main')
    .getByText(PREVIEW_BLURB, { exact: true })
    .locator('xpath=..')
  await expect(subline).toHaveText(`${path} · ${PREVIEW_BLURB}`)
  const pathPart = subline.getByText(path, { exact: true })
  await expect(pathPart).toHaveCount(1)
  expect(
    await pathPart.evaluate((node) => getComputedStyle(node).fontFamily),
    'the path reads in a monospaced face'
  ).toMatch(/mono/i)
}

const encodePath = (assetPath: string): string =>
  assetPath.split('/').map(encodeURIComponent).join('/')

/**
 * A project for the preview path: two templates under `templates/`, one under
 * `mail/`, and a root-level `invoice.html` whose declared path is the short name
 * `templates/invoice.html` would take — so `invoice.html` names two candidates,
 * the exact declared path must win, and `templates/invoice.html` must keep its
 * declared path as its preview path rather than list a name that opens the
 * other template.
 */
const previewPathProject = (): Promise<AssetProject> =>
  writeAssetProject(
    {
      name: 'billing-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      assets: [
        { path: 'templates/invoice.html', description: 'Invoice layout, A4', sampleData: SAMPLE },
        { path: 'templates/blank.html' },
        { path: 'mail/welcome.html', sampleData: SAMPLE },
        { path: 'invoice.html', description: 'Legacy invoice, kept at the project root' },
      ],
    },
    {
      'templates/invoice.html':
        '<h1 id="title">Invoice {{invoice.number}}</h1><p>Billed to {{invoice.customer}}</p>' +
        "<script>document.getElementById('title').textContent = 'SCRIPT RAN'</script>",
      'templates/blank.html': '<h1>Blank invoice {{invoice.number}}</h1>',
      'mail/welcome.html': '<p>Welcome aboard, {{invoice.customer}}.</p>',
      'invoice.html': '<h1>Legacy root invoice</h1>',
    }
  )

/** A console message the sandboxed preview frame logs when it blocks a script. */
const BLOCKED_SCRIPT = /Blocked script execution/

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TEMPLATES-PREVIEW: Preview the app templates with their sample data', () => {
  test(
    'ADMIN-DASHBOARD-TEMPLATES-001: The templates page lists every template asset with its kind and description, and no font, image or data asset',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin on a project shipping four templates, a logo and a data file
      const p = await project()
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin opens the templates page
        await page.goto(`${server.url}/_admin/templates`)

        // THEN: Each template has a row carrying its kind, and its description when it has one
        for (const path of [
          'templates/invoice.html',
          'templates/reminder-email.html',
          'templates/blank.html',
          'templates/contract.docx',
        ]) {
          await expect(page.getByTestId(`template-row-${path}`)).toBeVisible()
        }
        await expect(
          page
            .getByTestId('template-row-templates/invoice.html')
            .locator('[data-template-kind="html"]')
        ).toHaveText('HTML')
        await expect(page.getByTestId('template-row-templates/invoice.html')).toContainText(
          'Invoice layout, A4'
        )
        await expect(page.getByTestId('template-row-templates/contract.docx')).toContainText('docx')

        // AND: The logo and the data file are not templates, so they are absent
        await expect(page.getByTestId('template-row-images/logo.png')).toHaveCount(0)
        await expect(page.getByTestId('template-row-samples/extra.json')).toHaveCount(0)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-002: A template opens rendered with its sample data in a sandboxed frame, titled by its description over its path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin and the invoice template with its sample data
      const p = await project()
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin opens the invoice template
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)

        // THEN: The preview frame grants nothing and shows the filled template
        const frame = page.getByTestId('template-preview')
        await expect(frame).toHaveAttribute('sandbox', '')
        const preview = page.frameLocator('[data-testid="template-preview"]')
        await expect(preview.getByText('Billed to Sample Customer SARL')).toBeVisible()

        // AND: Opened from its gallery row, the preview says what the template
        // is FOR — its declared description, once, under the header that names
        // it and gives its path, the address an automation names it by
        await openFromGallery(page, server.url, 'templates/invoice.html')
        await expectPreviewTitle(page, 'Invoice layout, A4')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-003: A script in a previewed template never runs, and a remote image it names is never requested',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage, mockServer }) => {
      // GIVEN: The invoice template naming a remote image, beside its script
      const p = await project(mockServer.getFileUrl('tracker.png'))
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin previews it
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)

        // THEN: The title is the template's, not the script's
        const preview = page.frameLocator('[data-testid="template-preview"]')
        await expect(preview.getByRole('heading', { name: 'Invoice SAMPLE-0001' })).toBeVisible()
        await expect(preview.getByText('SCRIPT RAN')).toHaveCount(0)

        // AND: The remote image was requested neither by the server nor by the browser
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-004: A template without sample data renders with empty values, the page says it has no sample data, and it is titled by its path alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: A template that declares no sampleData
      const p = await project()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin previews it
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/blank.html')}`)

        // THEN: It renders with empty values, and the page says why
        await expect(page.getByTestId('template-no-sample')).toBeVisible()

        // AND: Opened from its gallery row, a template that declares no
        // description is titled by its path, printed once rather than as a
        // heading AND a caption
        await openFromGallery(page, server.url, 'templates/blank.html')
        await expectPreviewTitle(page, null)
        const preview = page.frameLocator('[data-testid="template-preview"]')
        await expect(preview.getByRole('heading', { name: 'Invoice' })).toBeVisible()
        const response = await apiGet(
          server.url,
          session,
          `/api/admin/templates/preview?path=${encodeURIComponent('templates/blank.html')}`
        )
        expect((await response.json()).usedSampleData).toBe(false)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-005: An email template is previewed as it is delivered, its style rules inlined and its style block gone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ storage }) => {
      // GIVEN: The reminder email, styled with a style block, read by email/send
      const p = await project()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        // WHEN: Its preview is asked for
        const response = await apiGet(
          server.url,
          session,
          `/api/admin/templates/preview?path=${encodeURIComponent('templates/reminder-email.html')}`
        )

        // THEN: It is the HTML email/send would deliver
        expect(response.status).toBe(200)
        const preview = await response.json()
        expect(preview.rendersAs).toBe('email')
        expect(preview.content).toMatch(/class="due"[^>]*style="[^"]*color:\s*#b91c1c/)
        expect(preview.content).not.toContain('<style')
        expect(preview.content).toContain('Invoice SAMPLE-0001 is overdue.')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-006: A Word template shows no preview and names the render command to produce it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: The Word contract template
      const p = await project()
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin opens it
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/contract.docx')}`)

        // THEN: No frame, and the command that renders it is shown
        await expect(page.getByTestId('template-preview')).toHaveCount(0)
        await expect(page.getByTestId('template-render-command')).toContainText(
          'sovrium render templates/contract.docx --out'
        )
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-007: The page offers no way to change a template, and the templates API answers 404 to any write',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin on a template's page
      const p = await project()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)
        await expect(page.getByTestId('template-preview')).toBeVisible()

        // WHEN: The admin looks for a way to change it
        const main = page.getByRole('main')
        // THEN: There is nothing to type into, upload or save
        await expect(main.getByRole('textbox')).toHaveCount(0)
        await expect(main.locator('[contenteditable="true"]')).toHaveCount(0)
        await expect(main.locator('input[type="file"]')).toHaveCount(0)
        await expect(
          main.getByRole('button', { name: /save|enregistrer|upload|téléverser/i })
        ).toHaveCount(0)

        // AND: Every write verb on both routes is a 404, as an admin
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
          for (const path of [
            '/api/admin/templates',
            `/api/admin/templates/preview?path=${encodeURIComponent('templates/invoice.html')}`,
          ]) {
            const response = await fetch(`${server.url}${path}`, {
              method,
              headers: {
                cookie: session.cookie,
                'Content-Type': 'application/json',
                Origin: server.url,
              },
              body:
                method === 'DELETE' ? undefined : JSON.stringify({ content: '<h1>Changed</h1>' }),
            })
            expect(response.status).toBe(404)
          }
        }
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-008: A member gets 404 on the templates page and on both templates API routes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ storage }) => {
      // GIVEN: A member who signed up on the app, beside its admin
      const p = await project()
      const { server, session: admin } = await boot(p, storage.getEnv())
      try {
        const member = {
          email: 'clerk@atelier-dupont.example',
          password: 'MemberPass123!',
          name: 'Clerk',
        }
        const signUp = await fetch(`${server.url}/api/auth/sign-up/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: server.url },
          body: JSON.stringify(member),
        })
        expect(signUp.ok).toBe(true)
        const memberSession = await signInToProject(server.url, {
          email: member.email,
          password: member.password,
        })
        const previewPath = `/api/admin/templates/preview?path=${encodeURIComponent('templates/invoice.html')}`

        // WHEN: The member opens the page and calls both routes
        const pageStatus = (await apiGet(server.url, memberSession, '/_admin/templates')).status

        // THEN: The member is answered 404 everywhere
        expect(pageStatus).toBe(404)
        expect((await apiGet(server.url, memberSession, '/api/admin/templates')).status).toBe(404)
        expect((await apiGet(server.url, memberSession, previewPath)).status).toBe(404)

        // AND: So is an anonymous caller
        expect((await apiGet(server.url, undefined, '/api/admin/templates')).status).toBe(404)

        // AND: The admin reaches both routes (the positive control)
        expect((await apiGet(server.url, admin, '/api/admin/templates')).status).toBe(200)
        expect((await apiGet(server.url, admin, previewPath)).status).toBe(200)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-009: Each listed template carries a preview path without its templates folder prefix, a template outside that folder or whose short name another template declares keeps its declared path, and every preview path opens its own template',
    { tag: ['@spec', '@domain:admin'] },
    async ({ storage }) => {
      // GIVEN: An admin on a project with templates inside and outside `templates/`
      const p = await previewPathProject()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        // WHEN: The admin lists the templates
        const response = await apiGet(server.url, session, '/api/admin/templates')
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
          templates: { path: string; previewPath?: string }[]
        }
        const previewPathOf = (path: string) =>
          body.templates.find((template) => template.path === path)?.previewPath

        // THEN: A template under `templates/` is addressed without that prefix
        expect(previewPathOf('templates/blank.html')).toBe('blank.html')

        // AND: A template elsewhere keeps its declared path, folder and all
        expect(previewPathOf('mail/welcome.html')).toBe('mail/welcome.html')
        expect(previewPathOf('invoice.html')).toBe('invoice.html')

        // AND: `templates/invoice.html` cannot take `invoice.html`, which the
        // root asset declares — the short name would open the other template —
        // so it keeps its declared path
        expect(previewPathOf('templates/invoice.html')).toBe('templates/invoice.html')

        // AND: Every listed preview path opens the very template it is listed for
        for (const template of body.templates) {
          const preview = await apiGet(
            server.url,
            session,
            `/api/admin/templates/preview?path=${encodeURIComponent(template.previewPath ?? '')}`
          )
          expect(preview.status, `${template.path} by its preview path`).toBe(200)
          expect(((await preview.json()) as { path: string }).path).toBe(template.path)
        }
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-010: A template opens by its preview path as it does by its declared path, and an exact declared path wins when both name a template',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin, `templates/blank.html`, and two templates both reachable
      // as `invoice.html` — the root asset by its declared path, the one under
      // `templates/` by its preview path
      const p = await previewPathProject()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        // WHEN: The admin previews the blank invoice by its preview path
        const byPreviewPath = await apiGet(
          server.url,
          session,
          `/api/admin/templates/preview?path=${encodeURIComponent('blank.html')}`
        )

        // THEN: It renders the template under `templates/`, naming its declared path
        expect(byPreviewPath.status).toBe(200)
        const blank = (await byPreviewPath.json()) as { path: string; content?: string }
        expect(blank.path).toBe('templates/blank.html')
        expect(blank.content).toContain('Blank invoice')

        // AND: The declared path still opens the same template
        const byDeclaredPath = await apiGet(
          server.url,
          session,
          `/api/admin/templates/preview?path=${encodeURIComponent('templates/blank.html')}`
        )
        expect(((await byDeclaredPath.json()) as { path: string }).path).toBe(
          'templates/blank.html'
        )

        // WHEN: The admin previews `invoice.html`, which two templates answer to
        const ambiguous = await apiGet(
          server.url,
          session,
          `/api/admin/templates/preview?path=${encodeURIComponent('invoice.html')}`
        )

        // THEN: The asset declared at exactly that path wins
        const root = (await ambiguous.json()) as { path: string; content?: string }
        expect(root.path).toBe('invoice.html')
        expect(root.content).toContain('Legacy root invoice')

        // AND: The console page at the short address shows the template preview
        await signInContextToProject(page.context(), server.url)
        await page.goto(`${server.url}/_admin/templates/blank.html`)
        const preview = page.frameLocator('[data-testid="template-preview"]')
        await expect(preview.getByRole('heading', { name: 'Blank invoice' })).toBeVisible()
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-011: Previewing a template logs no blocked-script error from the sandboxed frame, even when the template carries a script',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin, an invoice template carrying a script, and a template without one
      const p = await previewPathProject()
      const { server } = await boot(p, storage.getEnv())
      const blocked: string[] = []
      page.on('console', (message) => {
        if (BLOCKED_SCRIPT.test(message.text())) blocked.push(message.text())
      })
      try {
        await signInContextToProject(page.context(), server.url)
        const preview = page.frameLocator('[data-testid="template-preview"]')

        // WHEN: The admin previews the invoice
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)

        // THEN: The preview shows the template, its script not run
        await expect(preview.getByRole('heading', { name: 'Invoice SAMPLE-0001' })).toBeVisible()
        await expect(preview.getByText('SCRIPT RAN')).toHaveCount(0)

        // WHEN: The admin previews the template that has no script
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/blank.html')}`)
        await expect(preview.getByRole('heading', { name: 'Blank invoice' })).toBeVisible()

        // THEN: Neither preview logged a blocked script
        expect(blocked).toEqual([])
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  /**
   * ADMIN-DASHBOARD-TEMPLATES-012
   *
   * The gallery and the preview have no word for a template but its path, so
   * a template without a `description` would be headed `templates/reminder-email.html`.
   * A form's list item already carries its name made readable (`label`); a template
   * asset gets the same, from its file name, with no config key.
   */
  test(
    'ADMIN-DASHBOARD-TEMPLATES-012: Each listed template carries a label — its file name without folder or extension, its words split and the first capitalised — whether or not it declares a description',
    { tag: ['@spec', '@domain:admin'] },
    async ({ storage }) => {
      // GIVEN: An admin on the billing project, whose templates are described
      // or not
      const p = await project()
      const { server, session } = await boot(p, storage.getEnv())
      try {
        // WHEN: The admin lists the templates
        const response = await apiGet(server.url, session, '/api/admin/templates')
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
          templates: { path: string; label?: string; description?: string }[]
        }
        const labelOf = (path: string) => body.templates.find((t) => t.path === path)?.label

        // THEN: Each template is named by its file, made readable
        expect(labelOf('templates/reminder-email.html')).toBe('Reminder email')
        expect(labelOf('templates/blank.html')).toBe('Blank')
        expect(labelOf('templates/contract.docx')).toBe('Contract')

        // AND: A described template keeps its description beside the label,
        // the two being different facts
        expect(labelOf('templates/invoice.html')).toBe('Invoice')
        expect(body.templates.find((t) => t.path === 'templates/invoice.html')?.description).toBe(
          'Invoice layout, A4'
        )
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-013: The preview page is headed by the template’s label, over its path in a monospaced face and what the page shows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin on the billing project, whose reminder email declares
      // no description
      const p = await project()
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin opens the reminder email's preview
        await page.goto(
          `${server.url}/_admin/templates/${encodePath('templates/reminder-email.html')}`
        )

        // THEN: The page is headed by the label the templates read gives it,
        // never by its raw path
        await expectPageHeading(page, 'Reminder email', 'templates/reminder-email.html')

        // AND: A described template is headed by its label too — its
        // description belongs to the preview's own title
        await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)
        await expectPageHeading(page, 'Invoice', 'templates/invoice.html')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  /**
   * Loaded by its address the preview page is headed by the template's label
   * (`-013`); reached from its gallery row, the in-console navigation carries
   * the row's preview path, so the heading matches the listed template by
   * either its preview path or its declared path.
   */
  test(
    'ADMIN-DASHBOARD-TEMPLATES-014: Reached from its gallery row, the preview page is headed by the template’s label as it is when loaded by its address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, storage }) => {
      // GIVEN: An admin on the billing project's templates gallery
      const p = await project()
      const { server } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)

        // WHEN: The admin opens the reminder email from its row
        await openFromGallery(page, server.url, 'templates/reminder-email.html')

        // THEN: The page is headed by its label, over its path and what it shows
        await expectPageHeading(page, 'Reminder email', 'templates/reminder-email.html')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TEMPLATES-REGRESSION: An admin reviews an invoice and a reminder email with their sample data, and a member cannot reach either',
    { tag: '@regression' },
    async ({ page, storage, mockServer }) => {
      const p = await project(mockServer.getFileUrl('tracker.png'))
      const { server, session } = await boot(p, storage.getEnv())
      try {
        await signInContextToProject(page.context(), server.url)
        const preview = page.frameLocator('[data-testid="template-preview"]')

        await test.step('ADMIN-DASHBOARD-TEMPLATES-001: The templates page lists every template asset with its kind and description, and no font, image or data asset', async () => {
          await page.goto(`${server.url}/_admin/templates`)
          await expect(page.getByTestId('template-row-templates/invoice.html')).toContainText(
            'Invoice layout, A4'
          )
          await expect(page.getByTestId('template-row-images/logo.png')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-012: Each listed template carries a label — its file name without folder or extension, made readable — whether or not it declares a description', async () => {
          const response = await apiGet(server.url, session, '/api/admin/templates')
          expect(response.status).toBe(200)
          const body = (await response.json()) as {
            templates: { path: string; label?: string; description?: string }[]
          }
          const labelOf = (path: string) => body.templates.find((t) => t.path === path)?.label
          expect(labelOf('templates/reminder-email.html')).toBe('Reminder email')
          expect(labelOf('templates/blank.html')).toBe('Blank')
          expect(labelOf('templates/contract.docx')).toBe('Contract')
          expect(labelOf('templates/invoice.html')).toBe('Invoice')
          expect(body.templates.find((t) => t.path === 'templates/invoice.html')?.description).toBe(
            'Invoice layout, A4'
          )
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-002: A template opens rendered with its sample data in a sandboxed frame, titled by its description over its path', async () => {
          await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)
          await expect(page.getByTestId('template-preview')).toHaveAttribute('sandbox', '')
          await expect(preview.getByText('Billed to Sample Customer SARL')).toBeVisible()
          await openFromGallery(page, server.url, 'templates/invoice.html')
          await expectPreviewTitle(page, 'Invoice layout, A4')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-013: The preview page is headed by the template’s label, over its path in a monospaced face and what the page shows', async () => {
          await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)
          await expectPageHeading(page, 'Invoice', 'templates/invoice.html')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-003: A script in a previewed template never runs, and a remote image it names is never requested', async () => {
          await expect(preview.getByText('SCRIPT RAN')).toHaveCount(0)
          expect(await mockServer.getApiRequests()).toHaveLength(0)
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-014: Reached from its gallery row, the preview page is headed by the template’s label as it is when loaded by its address', async () => {
          await openFromGallery(page, server.url, 'templates/reminder-email.html')
          await expectPageHeading(page, 'Reminder email', 'templates/reminder-email.html')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-004: A template without sample data renders with empty values, the page says it has no sample data, and it is titled by its path alone', async () => {
          await page.goto(`${server.url}/_admin/templates/${encodePath('templates/blank.html')}`)
          await expect(page.getByTestId('template-no-sample')).toBeVisible()
          await openFromGallery(page, server.url, 'templates/blank.html')
          await expectPreviewTitle(page, null)
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-005: An email template is previewed as it is delivered, its style rules inlined and its style block gone', async () => {
          const response = await apiGet(
            server.url,
            session,
            `/api/admin/templates/preview?path=${encodeURIComponent('templates/reminder-email.html')}`
          )
          const body = await response.json()
          expect(body.rendersAs).toBe('email')
          expect(body.content).not.toContain('<style')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-006: A Word template shows no preview and names the render command to produce it', async () => {
          await page.goto(`${server.url}/_admin/templates/${encodePath('templates/contract.docx')}`)
          await expect(page.getByTestId('template-render-command')).toContainText('sovrium render')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-007: The page offers no way to change a template, and the templates API answers 404 to any write', async () => {
          const response = await fetch(`${server.url}/api/admin/templates`, {
            method: 'POST',
            headers: {
              cookie: session.cookie,
              'Content-Type': 'application/json',
              Origin: server.url,
            },
            body: '{}',
          })
          expect(response.status).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-008: A member gets 404 on the templates page and on both templates API routes', async () => {
          const member = {
            email: 'clerk@atelier-dupont.example',
            password: 'MemberPass123!',
            name: 'Clerk',
          }
          await fetch(`${server.url}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: server.url },
            body: JSON.stringify(member),
          })
          const memberSession = await signInToProject(server.url, {
            email: member.email,
            password: member.password,
          })
          expect((await apiGet(server.url, memberSession, '/api/admin/templates')).status).toBe(404)
        })
      } finally {
        await server.cleanup()
        await p.cleanup()
      }

      // The preview-path steps need their own project: a root-level `invoice.html`
      // whose declared path is the short name `templates/invoice.html` would take.
      const shortPaths = await previewPathProject()
      const second = await boot(shortPaths, storage.getEnv())
      const blocked: string[] = []
      page.on('console', (message) => {
        if (BLOCKED_SCRIPT.test(message.text())) blocked.push(message.text())
      })
      try {
        await signInContextToProject(page.context(), second.server.url)
        const preview = page.frameLocator('[data-testid="template-preview"]')
        const { server, session } = second

        await test.step('ADMIN-DASHBOARD-TEMPLATES-009: Each listed template carries a preview path without its templates folder prefix, a template outside that folder or whose short name another template declares keeps its declared path, and every preview path opens its own template', async () => {
          const body = (await (
            await apiGet(server.url, session, '/api/admin/templates')
          ).json()) as { templates: { path: string; previewPath?: string }[] }
          const previewPathOf = (path: string) =>
            body.templates.find((template) => template.path === path)?.previewPath
          expect(previewPathOf('templates/blank.html')).toBe('blank.html')
          expect(previewPathOf('templates/invoice.html')).toBe('templates/invoice.html')
          expect(previewPathOf('mail/welcome.html')).toBe('mail/welcome.html')
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-010: A template opens by its preview path as it does by its declared path, and an exact declared path wins when both name a template', async () => {
          const root = (await (
            await apiGet(
              server.url,
              session,
              `/api/admin/templates/preview?path=${encodeURIComponent('invoice.html')}`
            )
          ).json()) as { path: string }
          expect(root.path).toBe('invoice.html')
          await page.goto(`${server.url}/_admin/templates/blank.html`)
          await expect(preview.getByRole('heading', { name: 'Blank invoice' })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TEMPLATES-011: Previewing a template logs no blocked-script error from the sandboxed frame, even when the template carries a script', async () => {
          await page.goto(`${server.url}/_admin/templates/${encodePath('templates/invoice.html')}`)
          await expect(preview.getByRole('heading', { name: 'Invoice SAMPLE-0001' })).toBeVisible()
          expect(blocked).toEqual([])
        })
      } finally {
        await second.server.cleanup()
        await shortPaths.cleanup()
      }
    }
  )
})
