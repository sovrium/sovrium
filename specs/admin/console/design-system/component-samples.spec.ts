/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { FrameLocator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the Components page's viewport frames — each template drawn in
 * its MAIN state, on a sample synthesised from config
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-COMPONENT-SAMPLES
 * Source: src/application/use-cases/design/component-frame.ts (the frame app),
 *         src/presentation/api/admin/mounted-app-routes.ts (`handleComponentFrame`)
 *
 * A template's own page (`/_admin/design-system/components/<name>`) frames it at
 * three widths, each frame a document of its own served from
 * `/_admin/design-system/component-frame/<name>`. Four library blocks have a DEGENERATE
 * state a frame must not draw: the code step as "Your sign-in has expired", the
 * invitation page and the record history as nothing at all, and the record editor as
 * the literal `Edit $record.title` above no field. A reader reviewing those would be
 * reviewing the blocks' failure modes.
 *
 * The fixture below declares the same four blocks inline, on a `projects` table, and
 * pages embedding each — so the spec does not depend on a template's files.
 *
 * ─── THE SAMPLE CONSTRAINTS (ADR-022 A2/A3), WHICH EVERY CRITERION HONOURS ───
 *
 *  1. The sample is SYNTHESISED FROM CONFIG — the table's field definitions,
 *     the app's display name, the invitation's documented shape. It is never
 *     read from a record or a user: `-302` seeds a real project, whose history
 *     carries the admin's real name, and asserts neither reaches any frame, and
 *     that no frame document reads the records API at all.
 *  2. NOTHING IN A FRAME WRITES. Every form a frame draws is inert: `-302`
 *     submits each of them — the code, the invitation's accept and decline,
 *     the record editor's Save — and asserts no frame document sent a single
 *     request other than a GET.
 *  3. A sample is clearly a sample. That is the frame's business — it is
 *     reached only from the console, is `noindex`, and carries no real data by
 *     (1) — and is not asserted here beyond (1): how the page labels it is the
 *     surface's copy, not a behaviour.
 *
 * The frame document is pinned to `en-US` by construction (`framePage`), so the
 * engine copy it draws is asserted in English only.
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  // The name the real project's history is written under — the one value
  // `-302` proves never reaches a frame.
  name: 'Hélène Marchetti',
}

const CONSOLE_ROOT = '/_admin/design-system'
const APP_LABEL = 'Northwind Studio'

/** A project that really exists, created through the API so its history is real. */
const REAL_PROJECT_TITLE = 'Harbour office fit-out'

const TWO_FACTOR = 'auth-two-factor'
const INVITATION = 'auth-invitation-accept'
const HISTORY = 'record-history'
const EDIT_SECTIONS = 'record-edit-sections'

/** A text node, as the library blocks write one. */
const text = (element: 'h1' | 'h2' | 'p' | 'span', content: string, className?: string) => ({
  type: 'text' as const,
  element,
  ...(className === undefined ? {} : { props: { className } }),
  content,
})

/** The brand line every auth block opens with. */
const brand = { type: 'text' as const, element: 'span' as const, content: '$app.label' }

/** One `label  value` row of the invitation card. */
const factRow = (label: string, value: string) => ({
  type: 'flex' as const,
  props: { className: 'flex items-baseline justify-between gap-4 py-2' },
  children: [text('span', label), text('span', value)],
})

/** One branch of the invitation card, shown for one `$invitation.status`. */
const invitationBranch = (status: 'pending' | 'expired' | 'invalid', children: unknown[]) => ({
  type: 'flex' as const,
  props: { className: 'flex flex-col gap-6' },
  children,
  visibility: { condition: { field: '$invitation.status', operator: 'eq', value: status } },
})

/** A line of the history list, shown for one `action`. */
const historyLine = (action: string, words: string) => ({
  type: 'text' as const,
  element: 'span' as const,
  visibility: { record: { field: 'action', eq: action } },
  content: words,
})

const componentSamplesApp = {
  name: 'northwind-studio',
  displayName: APP_LABEL,
  auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'status',
          options: [
            { value: 'Active', color: '#2f6f4e' },
            { value: 'On hold', color: '#9a6b00' },
            { value: 'Closed', color: '#6f6668' },
          ],
        },
        { id: 3, name: 'client', type: 'single-line-text' },
        { id: 4, name: 'budget', type: 'currency', currency: 'EUR' },
        { id: 5, name: 'due_date', type: 'date' },
        { id: 6, name: 'description', type: 'long-text' },
        {
          id: 7,
          name: 'category',
          type: 'single-select',
          options: [{ value: 'Design' }, { value: 'Build' }, { value: 'Support' }],
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
  components: [
    // The second sign-in step: the code, a recovery code folded under a link.
    {
      name: TWO_FACTOR,
      type: 'container',
      element: 'section',
      children: [
        {
          type: 'container',
          props: { className: 'flex w-full max-w-96 flex-col gap-6' },
          children: [
            brand,
            text('h1', 'Enter your code', 'text-2xl font-semibold tracking-tight'),
            text(
              'p',
              'Open your authenticator app and type the six-digit code for $app.label.',
              'text-sm text-muted-foreground'
            ),
            {
              type: 'form',
              action: {
                type: 'auth',
                method: 'verifyTwoFactor',
                factor: 'totp',
                trustDevice: true,
                submitLabel: 'Verify',
                onSuccess: { navigate: '/' },
              },
            },
            {
              type: 'button',
              variant: 'ghost',
              label: 'Use a recovery code instead',
              props: { 'aria-controls': 'auth-two-factor-recovery' },
              interactions: { click: { toggleElement: '#auth-two-factor-recovery' } },
            },
            {
              type: 'container',
              props: { id: 'auth-two-factor-recovery', style: { display: 'none' } },
              children: [
                {
                  type: 'form',
                  action: {
                    type: 'auth',
                    method: 'verifyTwoFactor',
                    factor: 'backupCode',
                    submitLabel: 'Verify recovery code',
                    onSuccess: { navigate: '/' },
                  },
                },
              ],
            },
            {
              type: 'link',
              props: { href: '/sign-in' },
              content: 'Back to sign in',
            },
          ],
        },
      ],
    },
    // The page an invitation link opens: three branches on its status.
    {
      name: INVITATION,
      type: 'container',
      element: 'section',
      children: [
        {
          type: 'container',
          props: { className: 'flex w-full max-w-104 flex-col gap-6' },
          children: [
            brand,
            invitationBranch('pending', [
              text(
                'h1',
                '$invitation.inviter.name invited you to $invitation.workspace',
                'text-2xl font-semibold tracking-tight'
              ),
              text(
                'p',
                'Accept to join with the email the invitation was sent to. The link works for seven days after it was sent.'
              ),
              {
                type: 'flex',
                props: { className: 'flex flex-col divide-y divide-border' },
                children: [
                  factRow('Email', '$invitation.email'),
                  factRow('Role', '$invitation.role'),
                ],
              },
              {
                type: 'form',
                action: {
                  type: 'auth',
                  method: 'acceptInvitation',
                  submitLabel: 'Accept and join',
                  onSuccess: { navigate: '/' },
                },
              },
              {
                type: 'form',
                action: {
                  type: 'auth',
                  method: 'declineInvitation',
                  submitLabel: 'Decline',
                  submitVariant: 'secondary',
                  onSuccess: { navigate: '/sign-in' },
                },
              },
            ]),
            invitationBranch('expired', [
              text('h1', 'This invitation has expired'),
              text('p', 'Ask the person who invited you to send a new one.'),
            ]),
            invitationBranch('invalid', [
              text('h1', 'This invitation link is not valid'),
              text('p', 'It may have been mistyped or already used. Ask for a new invitation.'),
            ]),
          ],
        },
      ],
    },
    // A record's change history, read from the history endpoint of the record
    // the page is about.
    {
      name: HISTORY,
      type: 'container',
      element: 'section',
      props: { 'aria-label': 'History' },
      children: [
        text('h2', 'History', 'text-sm font-semibold'),
        {
          type: 'list',
          props: { 'aria-label': 'Changes' },
          dataSource: {
            system: {
              endpoint: '/api/tables/projects/records/$record.id/history',
              rowsKey: 'history',
              idKey: 'createdAt',
              query: { sort: 'createdAt:desc', limit: 20 },
            },
          },
          listDisplay: { emptyMessage: 'No change recorded yet.' },
          children: [
            {
              type: 'flex',
              props: { className: 'flex items-baseline justify-between gap-4 py-2.5' },
              children: [
                {
                  type: 'flex',
                  props: { className: 'flex min-w-0 flex-wrap gap-x-1' },
                  children: [
                    {
                      type: 'text',
                      element: 'span',
                      props: { className: 'font-medium' },
                      content: '$record.userName',
                    },
                    historyLine('create', ' created this record'),
                    historyLine('update', ' edited this record'),
                    historyLine('delete', ' deleted this record'),
                    historyLine('restore', ' restored this record'),
                  ],
                },
                {
                  type: 'record-field',
                  props: { field: 'createdAt', className: 'shrink-0 text-sm' },
                  format: 'relative-date',
                },
              ],
            },
          ],
        },
      ],
    },
    // The record editor: the record's title in the heading, its fields in
    // three titled sections.
    {
      name: EDIT_SECTIONS,
      type: 'container',
      element: 'section',
      props: { className: 'mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6' },
      children: [
        text('h1', 'Edit $record.title', 'text-2xl font-semibold tracking-tight text-foreground'),
        {
          type: 'form',
          dataSource: { table: 'projects', mode: 'single', param: 'id' },
          labelPlacement: 'side',
          stickyActions: true,
          action: {
            type: 'crud',
            operation: 'update',
            table: 'projects',
            submitLabel: 'Save',
            onSuccess: { toast: { message: 'Changes saved.', variant: 'success' } },
          },
          sections: [
            {
              title: 'Basics',
              description: 'What the project is called and where it stands.',
              fields: ['title', 'status', 'category'],
            },
            {
              title: 'Client and budget',
              description: 'Who it is for and what it may cost.',
              fields: ['client', 'budget', 'due_date'],
            },
            {
              title: 'Description',
              description: 'Anything the team should know.',
              fields: ['description'],
            },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: APP_LABEL }],
    },
    { name: 'two-step', path: '/two-step', components: [{ component: TWO_FACTOR }] },
    {
      name: 'invite',
      path: '/accept-invitation',
      invitation: {},
      components: [{ component: INVITATION }],
    },
    {
      name: 'project',
      path: '/projects/:id',
      access: { require: 'authenticated', redirectTo: '/sign-in' },
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [{ component: HISTORY }],
    },
    {
      name: 'project-edit',
      path: '/projects/:id/edit',
      access: { require: 'authenticated', redirectTo: '/sign-in' },
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [{ component: EDIT_SECTIONS }],
    },
  ],
} as const

/** The document one viewport frame of a template's page draws. */
const viewportFrame = (page: Page, label: 'desktop' | 'tablet' | 'mobile'): FrameLocator =>
  page.frameLocator(`[data-design-viewport-frame="${label}"] iframe`)

/** Open a template's own page and wait until its three frames are attached. */
async function openTemplatePage(page: Page, name: string): Promise<void> {
  await page.goto(`${CONSOLE_ROOT}/components/${name}`)
  await expect(
    page.locator('[data-design-viewport-frame] iframe[data-design-viewport-document]')
  ).toHaveCount(3)
}

/**
 * Every request a FRAME document sends — never the console page's own — as
 * `METHOD /path`. A request from a worker has no frame and is skipped.
 */
function recordFrameTraffic(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    try {
      if (request.frame() === page.mainFrame()) return
    } catch {
      return
    }
    seen.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })
  return seen
}

/** The computed font size of each heading of a level in a frame, in px. */
const headingSizes = (frame: FrameLocator, level: 'h1' | 'h2'): Promise<number[]> =>
  frame
    .locator(level)
    .evaluateAll((nodes) => nodes.map((node) => Number.parseFloat(getComputedStyle(node).fontSize)))

/** The 2FA frame draws the code step, not the lapsed-sign-in notice. */
async function expectCodeStep(frame: FrameLocator): Promise<void> {
  const body = frame.locator('body')
  await expect(frame.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible()
  await expect(frame.getByLabel('Verification code')).toBeVisible()
  await expect(frame.getByRole('button', { name: 'Verify', exact: true })).toBeVisible()
  await expect(frame.getByRole('button', { name: 'Use a recovery code instead' })).toBeVisible()
  await expect(body).not.toContainText('Your sign-in has expired')
  await expect(body).not.toContainText('$app.label')
}

/** The invitation frame draws the pending branch alone, on sample facts. */
async function expectPendingInvitation(frame: FrameLocator): Promise<void> {
  const body = frame.locator('body')
  await expect(frame.getByRole('heading', { level: 1 })).toHaveText(
    new RegExp(`^\\S.* invited you to ${APP_LABEL}$`)
  )
  const words = await body.innerText()
  expect(words, 'the Email row carries an address').toMatch(/Email\s+\S+@\S+\.\S+/)
  expect(words, 'the Role row carries a role').toMatch(/Role\s+\S+/)
  await expect(frame.getByRole('button', { name: 'Accept and join' })).toBeVisible()
  await expect(frame.getByRole('button', { name: 'Decline' })).toBeVisible()
  await expect(body).not.toContainText('This invitation has expired')
  await expect(body).not.toContainText('This invitation link is not valid')
  await expect(body).not.toContainText('$invitation')
}

/** The history frame draws a few entries, each a sentence about the record. */
async function expectHistoryEntries(frame: FrameLocator): Promise<void> {
  const body = frame.locator('body')
  const entries = frame.getByRole('list', { name: 'Changes' }).getByRole('listitem')
  await expect.poll(() => entries.count(), { message: 'a few history entries' }).toBeGreaterThan(1)
  for (const entry of await entries.all()) {
    await expect(entry).toContainText(/(created|edited|deleted|restored) this record/)
  }
  await expect(body).not.toContainText('No change recorded yet.')
  await expect(body).not.toContainText('$record')
}

/** The editor frame names a sample record and lays its fields out in their sections. */
async function expectEditorOnSample(frame: FrameLocator): Promise<void> {
  const body = frame.locator('body')
  await expect(frame.getByRole('heading', { level: 1 })).toHaveText(/^Edit \S/)
  await expect(body).not.toContainText('$record')
  const basics = frame.getByRole('group', { name: 'Basics' })
  await expect(basics.getByLabel(/^title$/i)).toBeVisible()
  await expect(basics.getByLabel(/^status$/i)).toBeVisible()
  await expect(basics.getByLabel(/^category$/i)).toBeVisible()
  const client = frame.getByRole('group', { name: 'Client and budget' })
  await expect(client.getByLabel(/^client$/i)).toBeVisible()
  await expect(client.getByLabel(/^budget$/i)).toBeVisible()
  await expect(client.getByLabel(/^due date$/i)).toBeVisible()
  await expect(
    frame.getByRole('group', { name: 'Description' }).getByLabel(/^description$/i)
  ).toBeVisible()
}

/** No section heading of the editor is drawn larger than its page heading. */
async function expectSectionHeadingsNotAboveTitle(frame: FrameLocator): Promise<void> {
  const [title] = await headingSizes(frame, 'h1')
  const sections = await headingSizes(frame, 'h2')
  expect(title, 'the editor draws its page heading').toBeGreaterThan(0)
  expect(sections, 'the editor draws its three section headings').toHaveLength(3)
  for (const size of sections) {
    expect(size, 'a section heading is not larger than the page heading').toBeLessThanOrEqual(
      title ?? 0
    )
  }
}

/**
 * An app with three templates of its own: a named site header and a named
 * console-topbar (a name the console also gives one of ITS templates), both
 * reviewable parts, and a transparent page frame, which is furniture.
 */
const listingApp = {
  name: 'northwind-studio',
  displayName: APP_LABEL,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  components: [
    {
      name: 'site-header',
      type: 'container',
      element: 'header',
      children: [{ type: 'text', element: 'p', content: 'Northwind Studio — projects' }],
    },
    {
      name: 'console-topbar',
      type: 'container',
      children: [{ type: 'text', element: 'p', content: 'Northwind weekly news' }],
    },
    {
      name: 'page-frame',
      type: 'container',
      render: 'transparent',
      props: { className: 'mx-auto max-w-5xl px-6' },
      children: '$children',
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-GB', title: 'Projects', description: 'Every studio project' },
      components: [
        { component: 'site-header' },
        { component: 'console-topbar' },
        {
          component: 'page-frame',
          children: [{ type: 'text', element: 'h1', content: 'Projects' }],
        },
      ],
    },
  ],
} as const

/** The templates the Components index offers a way into, by name, in order. */
const listedTemplates = async (page: Page): Promise<readonly string[]> => [
  ...new Set(
    await page
      .locator('[data-testid^="design-system-component-nav-"]')
      .evaluateAll((links) =>
        links.map((link) =>
          (link.getAttribute('data-testid') ?? '').replace('design-system-component-nav-', '')
        )
      )
  ),
]

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-COMPONENT-SAMPLES: each template framed in its main state', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-308: should frame the two-step code block on its code entry, with the code field and Verify, never the lapsed sign-in notice',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring the code-step block, embedded on its /two-step page
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the block's own page
      await openTemplatePage(page, TWO_FACTOR)

      // THEN: Every width draws the step a reader is shown when a sign-in waits
      // for its code — the code field, Verify, the recovery-code offer — and
      // not the notice a lapsed sign-in gets, which is the block's edge case
      for (const width of ['desktop', 'tablet', 'mobile'] as const) {
        await expectCodeStep(viewportFrame(page, width))
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-298: should frame the invitation block on a pending invitation from sample facts, with its Email and Role and both answers, and neither other branch',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring the invitation block, embedded on its invitation page
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the block's own page
      await openTemplatePage(page, INVITATION)

      // THEN: The frame draws the pending branch — "<someone> invited you to
      // <this app>", an address on the Email row, a role on the Role row, and
      // the Accept and Decline answers — on a sample invitation, since the
      // frame has no token and no invitation to look up
      const frame = viewportFrame(page, 'desktop')
      await expectPendingInvitation(frame)

      // AND: The narrowest width draws the same branch, not an empty card
      await expect(viewportFrame(page, 'mobile').getByRole('heading', { level: 1 })).toHaveText(
        new RegExp(`invited you to ${APP_LABEL}$`)
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-299: should frame the record-history block with a few sample entries, never its empty state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring the history block, embedded on a project page
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the block's own page
      await openTemplatePage(page, HISTORY)

      // THEN: The list carries more than one entry, each a sentence about the
      // record, and the frame says neither "No change recorded yet." nor a raw
      // `$record` token
      await expectHistoryEntries(viewportFrame(page, 'desktop'))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-300: should frame the record editor on a sample record, its heading naming it and its fields labelled inside their sections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring the sectioned editor over its projects table
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the block's own page
      await openTemplatePage(page, EDIT_SECTIONS)

      // THEN: The heading reads "Edit <a sample title>" — no `$record` token
      // anywhere in the frame — and each declared field is labelled inside the
      // section that lists it: Basics, Client and budget, Description
      await expectEditorOnSample(viewportFrame(page, 'desktop'))
      await expectEditorOnSample(viewportFrame(page, 'mobile'))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-301: should draw no section heading of the framed record editor larger than its page heading',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring the sectioned editor, whose sections each carry
      // a title the form draws as a level-2 heading under the page's level-1
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the block's own page
      await openTemplatePage(page, EDIT_SECTIONS)

      // THEN: At every width, each section heading's computed size is at most
      // the page heading's — a level-2 heading drawn larger than the level-1
      // above it inverts the order a reader takes the page in (WCAG 1.3.1)
      for (const width of ['desktop', 'tablet', 'mobile'] as const) {
        await expectSectionHeadingsNotAboveTitle(viewportFrame(page, width))
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-302: should draw every framed sample from config alone, reading no record and no user, and leave every framed form inert',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a real project, created by the admin through the
      // records API, so a history exists under her real name
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/projects/records', {
        data: { title: REAL_PROJECT_TITLE, client: 'Port of Antwerp', status: 'Active' },
      })
      expect(created.status(), 'the real project is created').toBe(201)
      const traffic = recordFrameTraffic(page)

      // WHEN: The admin opens each block's page and submits every form a frame
      // draws — the code, the invitation's two answers, the editor's Save
      await openTemplatePage(page, TWO_FACTOR)
      const code = viewportFrame(page, 'desktop')
      await code.getByLabel('Verification code').fill('123456')
      await code.getByRole('button', { name: 'Verify', exact: true }).click()

      await openTemplatePage(page, INVITATION)
      const invitation = viewportFrame(page, 'desktop')
      await invitation.getByRole('button', { name: 'Accept and join' }).click()
      await invitation.getByRole('button', { name: 'Decline' }).click()

      await openTemplatePage(page, HISTORY)
      const history = viewportFrame(page, 'desktop')
      await expectHistoryEntries(history)

      await openTemplatePage(page, EDIT_SECTIONS)
      const editor = viewportFrame(page, 'desktop')
      await expectEditorOnSample(editor)
      // The editor's Save waits for a change, as on the operator's own page
      await editor.getByLabel(/^title$/i).fill('A changed title')
      await editor.getByRole('button', { name: 'Save' }).click()

      // THEN: No frame shows the real project or the name its history is
      // written under — the history and the editor drew a sample, not the
      // first record they could find
      for (const frame of [history, editor]) {
        await expect(frame.locator('body')).not.toContainText(REAL_PROJECT_TITLE)
        await expect(frame.locator('body')).not.toContainText(ADMIN.name)
      }

      // AND: No frame document read the records API, and none sent anything
      // but a GET — every framed form was submitted and none of them wrote
      expect(
        traffic.filter((entry) => entry.includes('/api/tables/')),
        'a frame read the records API'
      ).toEqual([])
      expect(
        traffic.filter((entry) => !entry.startsWith('GET ')),
        'a framed form sent a write'
      ).toEqual([])

      // AND: The real project is as the admin left it
      const read = await page.request.get('/api/tables/projects/records')
      expect(read.status()).toBe(200)
      expect(JSON.stringify(await read.json())).toContain(REAL_PROJECT_TITLE)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-309: should never draw the dev-mode notice inside a viewport frame, even on a host whose own pages show it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The app booted in dev mode — the env that pins the
      // "Dev" panel to the bottom-left of every page the app serves. Spawned
      // for this boot alone: the dev-mode env is read once, when the server starts.
      await startServerWithSchema(componentSamplesApp, {
        adminBootstrap: ADMIN,
        mode: 'spawn',
        env: {
          SOVRIUM_DEV_MODE: 'on',
          SOVRIUM_DEV_NAME: 'Northwind',
          SOVRIUM_DEV_URL: 'https://sovrium.com/apps/northwind',
          SOVRIUM_DEV_EMAIL: 'demo@example.com',
          SOVRIUM_DEV_PASSWORD: 'demo',
        },
      })

      // AND: The host's own page really does show the notice, so its absence
      // below is the frame's doing and not an instance that shows none
      await page.goto('/two-step')
      await expect(page.getByTestId('dev-notice')).toBeVisible()

      // WHEN: The admin opens the block's own page in the design-system console
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openTemplatePage(page, TWO_FACTOR)

      // THEN: Every width draws the block and nothing the hosting environment
      // adds around it — a frame shows the operator's template, and a panel
      // pinned over a 375px frame hides the block it is meant to review
      for (const width of ['desktop', 'tablet', 'mobile'] as const) {
        const frame = viewportFrame(page, width)
        await expectCodeStep(frame)
        await expect(frame.getByTestId('dev-notice')).toHaveCount(0)
        await expect(frame.getByText('Northwind — development', { exact: true })).toHaveCount(0)
        await expect(frame.getByText('Sign in with', { exact: true })).toHaveCount(0)
      }

      // AND: The frame document itself carries no notice, so no width — and no
      // reader opening the frame address on its own — can meet one
      const framed = await page.request.get(`${CONSOLE_ROOT}/component-frame/${TWO_FACTOR}`)
      expect(framed.status()).toBe(200)
      expect(await framed.text()).not.toContain('data-testid="dev-notice"')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-311: should leave a transparent template off the Components index and answer 404 on its page, while the app’s other templates are listed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with two named templates and one transparent page frame
      await startServerWithSchema(listingApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the Components index
      await page.goto(`${CONSOLE_ROOT}/components`)

      // THEN: The two named templates are listed and the page frame is not
      await expect.poll(() => listedTemplates(page)).toEqual(['site-header', 'console-topbar'])

      // AND: The page frame has no page of its own, while a listed one does
      // (the control: the 404 is about the transparent template)
      expect((await page.request.get(`${CONSOLE_ROOT}/components/page-frame`)).status()).toBe(404)
      expect((await page.request.get(`${CONSOLE_ROOT}/components/site-header`)).status()).toBe(200)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-312: should list the app’s templates only on the Components pages, never one of the console’s own',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The console mounted on an app declaring one template of its own
      await startServerWithSchema(
        {
          ...listingApp,
          components: [listingApp.components[0]],
          pages: [{ ...listingApp.pages[0], components: [{ component: 'site-header' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the Components index
      await page.goto(`${CONSOLE_ROOT}/components`)

      // THEN: It lists that one template, and none of the templates the
      // console declares for its own pages
      await expect.poll(() => listedTemplates(page)).toEqual(['site-header'])
      for (const own of [
        'console-topbar',
        'console-data-page-header',
        'console-empty-state-card',
        'console-audit-row',
      ]) {
        expect((await page.request.get(`${CONSOLE_ROOT}/components/${own}`)).status(), own).toBe(
          404
        )
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-313: should draw the app’s template on its Components pages when the app names it like one of the console’s own',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a `console-topbar` of its own, a name the
      // console also gives the sticky bar it declares for its pages
      await startServerWithSchema(
        {
          ...listingApp,
          components: listingApp.components.slice(0, 2),
          pages: [
            {
              ...listingApp.pages[0],
              components: [{ component: 'site-header' }, { component: 'console-topbar' }],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the Components index
      await page.goto(`${CONSOLE_ROOT}/components`)

      // THEN: The card for `console-topbar` draws the app's template
      const card = page.locator(
        '[data-design-section="design-system-app-component-console-topbar"]'
      )
      await expect(card).toContainText('Northwind weekly news')

      // AND: The other card draws its own template (the control: the cards
      // draw the app's templates at all)
      await expect(
        page.locator('[data-design-section="design-system-app-component-site-header"]')
      ).toContainText('Northwind Studio — projects')

      // WHEN: The template's own page is opened
      await openTemplatePage(page, 'console-topbar')

      // THEN: Every width draws the app's template too
      for (const width of ['desktop', 'tablet', 'mobile'] as const) {
        await expect(viewportFrame(page, width).locator('body')).toContainText(
          'Northwind weekly news'
        )
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-COMPONENT-SAMPLES-REGRESSION:an operator reviews four app-starter blocks, each framed in the state its users meet',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one boot serves every step: the same app, the same admin
      await startServerWithSchema(componentSamplesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/projects/records', {
        data: { title: REAL_PROJECT_TITLE, client: 'Port of Antwerp', status: 'Active' },
      })
      expect(created.status()).toBe(201)
      const traffic = recordFrameTraffic(page)

      await test.step('ADMIN-DESIGN-SYSTEM-308: the code step, with its field and Verify', async () => {
        await openTemplatePage(page, TWO_FACTOR)
        await expectCodeStep(viewportFrame(page, 'desktop'))
        await expectCodeStep(viewportFrame(page, 'mobile'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-298: a pending invitation, on sample facts', async () => {
        await openTemplatePage(page, INVITATION)
        await expectPendingInvitation(viewportFrame(page, 'desktop'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-299: a few history entries', async () => {
        await openTemplatePage(page, HISTORY)
        await expectHistoryEntries(viewportFrame(page, 'desktop'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-300: the editor on a sample record, its fields in their sections', async () => {
        await openTemplatePage(page, EDIT_SECTIONS)
        await expectEditorOnSample(viewportFrame(page, 'desktop'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-301: no section heading above the page heading', async () => {
        await expectSectionHeadingsNotAboveTitle(viewportFrame(page, 'desktop'))
        await expectSectionHeadingsNotAboveTitle(viewportFrame(page, 'mobile'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-302: no record read, no user shown, nothing written', async () => {
        const editor = viewportFrame(page, 'desktop')
        // The editor's Save waits for a change, as on the operator's own page
        await editor.getByLabel(/^title$/i).fill('A changed title')
        await editor.getByRole('button', { name: 'Save' }).click()
        await expect(editor.locator('body')).not.toContainText(REAL_PROJECT_TITLE)
        await expect(editor.locator('body')).not.toContainText(ADMIN.name)
        expect(traffic.filter((entry) => entry.includes('/api/tables/'))).toEqual([])
        expect(traffic.filter((entry) => !entry.startsWith('GET '))).toEqual([])
      })

      // A REBOOT STEP: an app declaring two named templates — one named like the
      // console's own topbar — and one transparent page frame.
      await test.step('ADMIN-DESIGN-SYSTEM-311: a transparent template is off the Components index, and its page answers 404', async () => {
        await startServerWithSchema(listingApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)
        await expect.poll(() => listedTemplates(page)).toEqual(['site-header', 'console-topbar'])
        expect((await page.request.get(`${CONSOLE_ROOT}/components/page-frame`)).status()).toBe(404)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-313: the card of a template named like the console’s own draws the app’s', async () => {
        await expect(
          page.locator('[data-design-section="design-system-app-component-console-topbar"]')
        ).toContainText('Northwind weekly news')
        await openTemplatePage(page, 'console-topbar')
        await expect(viewportFrame(page, 'desktop').locator('body')).toContainText(
          'Northwind weekly news'
        )
      })

      // A REBOOT STEP: an app declaring one template of its own, the console
      // mounted on it, so its index lists that one and none of the console's.
      await test.step('ADMIN-DESIGN-SYSTEM-312: the Components index lists the app’s templates, never the console’s', async () => {
        await startServerWithSchema(
          {
            ...listingApp,
            components: [listingApp.components[0]],
            pages: [{ ...listingApp.pages[0], components: [{ component: 'site-header' }] }],
          },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)
        await expect.poll(() => listedTemplates(page)).toEqual(['site-header'])
        expect((await page.request.get(`${CONSOLE_ROOT}/components/console-topbar`)).status()).toBe(
          404
        )
      })

      // A REBOOT STEP, last: the same app served in dev mode. Spawned,
      // because the dev-mode env is read once, when the server starts.
      await test.step('ADMIN-DESIGN-SYSTEM-309: no frame draws the dev-mode notice its host shows', async () => {
        await startServerWithSchema(componentSamplesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
          mode: 'spawn',
          env: {
            SOVRIUM_DEV_MODE: 'on',
            SOVRIUM_DEV_NAME: 'Northwind',
            SOVRIUM_DEV_EMAIL: 'demo@example.com',
            SOVRIUM_DEV_PASSWORD: 'demo',
          },
        })
        await page.goto('/two-step')
        await expect(page.getByTestId('dev-notice')).toBeVisible()
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await openTemplatePage(page, TWO_FACTOR)
        for (const width of ['desktop', 'mobile'] as const) {
          await expectCodeStep(viewportFrame(page, width))
          await expect(viewportFrame(page, width).getByTestId('dev-notice')).toHaveCount(0)
        }
      })
    }
  )
})
