/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, countSubmissionsByFormName } from '@/specs/fixtures'
import { expectInFlight, holdRequests, watchDismissal } from '@/specs/fixtures/in-flight'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Browser, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// ── The design system's Select, driven as a reader drives it ──
//
// A choice field is the Select: a combobox trigger (`data-name` = the field)
// opening a listbox whose options carry their stored value in `data-value`,
// and a hidden input carrying the field's `name`, its value and its
// `required` — the value the form submits and the browser validates.

/** A choice field's Select trigger, found by the name of the field it answers. */
const choiceTrigger = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`[role="combobox"][data-name="${name}"]`)

/** The listbox a Select trigger opened. */
const openListbox = (trigger: Locator): Locator => trigger.page().getByRole('listbox')

/** Open a Select and read its options in order — stored value and label — then close it again. */
async function optionsOf(
  trigger: Locator
): Promise<{ readonly value: string; readonly label: string }[]> {
  await trigger.click()
  const listbox = openListbox(trigger)
  await expect(listbox).toBeVisible()
  // The list loads on demand: read it once its options are drawn
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const options = await listbox.getByRole('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute('data-value') ?? '',
      label: (element.textContent ?? '').trim(),
    }))
  )
  await trigger.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return options
}

/** The labels of a Select's real options — its leading "no answer" option left out. */
async function realLabels(trigger: Locator): Promise<string[]> {
  return (await optionsOf(trigger)).filter((option) => option.value !== '').map((o) => o.label)
}

/** Choose a Select's option by the stored value it carries. */
async function pickValue(trigger: Locator, value: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).locator(`[role="option"][data-value="${value}"]`).click()
}

/** Choose a Select's option by its label. */
async function pickLabel(trigger: Locator, label: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).getByRole('option', { name: label, exact: true }).click()
}

/**
 * E2E Tests for a Native Dialog Wrapping a Form via `formRef` (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/dialog-wrapping-a-form.md
 * User Story: US-PAGES-DIALOG-WRAPPING-A-FORM
 *
 * The optional `formRef` of a `dialog` (`overlays/dialog.ts`) lets it wrap a top-level
 * `app.forms[]` form declaratively — the native "modal form" pattern — instead of forcing an app to
 * inject a `<style>` modal + inline mount scripts.
 *
 * DIALOG-FORMREF-001/002/003 (feature existence — body has the form, Esc /
 * backdrop close) hold because `formRef` resolves server-side into the dialog's `childrenHtml`
 * (`form-ref-resolver.ts` `expandDialogFormRef`).
 *
 * DIALOG-FORMREF-004/005 (chrome/layout) guard how a form reads once it sits
 * inside a dialog rather than on its own `.form-page`:
 *   - 004: the embedded form's header is not cramped. `.form-description` carries
 *     a `-mt-3` pull designed for the standalone `.form-page` shell's `gap-6`
 *     flex, which the dialog body never renders; applied in a dialog it drags the
 *     description up under the title. 004 asserts the description sits BELOW the dialog's own
 *     header with a real, positive gap, so the standalone-only pull stays out of
 *     the embedded path. (Inside a titled dialog the form's own title is not repeated, DEC-181.)
 *   - 005: the submit button sits at the END of the form (bottom-right), where a
 *     dialog's primary action belongs, rather than hugging the left edge the
 *     standalone layout's `sm:self-start` would give it. 005 asserts its right
 *     edge meets the form's right content edge.
 *   Both leave the standalone `.form-page` layout untouched. An "equal edge
 *   spacing" target (bottom gap ≈ side padding) is intentionally NOT asserted.
 *
 * DIALOG-FORMREF-006/007/008 (submission) guard that a form inside a dialog
 * submits through its configured action, exactly as it does on a page. The
 * dialog island injects its server-rendered body (`childrenHtml`) only when it
 * opens, so that body has to be brought to life at that moment rather than at
 * page load:
 *   - 006: an inline `children` form with a `crud` action is a
 *     `data-island="crud-form"` marker that must be mounted when the dialog
 *     opens. Otherwise its `<form>` stays the server-drawn skeleton — a POST
 *     form whose submit is disabled until its island takes over — so the
 *     reader can fill it but never send it, instead of the `fetch` POST to
 *     `/api/tables/<table>/records`.
 *   - 007: a `formRef` form carries its form runtime as an inline `<script>`,
 *     which does not execute when inserted as HTML. The runtime must be run for
 *     the injected body, or the form's native `method="POST"` navigates the
 *     document instead of submitting with `fetch`.
 *   - 008: closing and reopening the dialog must not leave two live form roots
 *     behind: one submit sends one request and creates one record.
 *   Each asserts on the request's RESOURCE TYPE (`fetch`) and on the absence of
 *   any document request, not only on the created row. A native POST can still
 *   create the row, so a database check alone would pass on the broken path.
 *   The dialog is TRIGGER-controlled (`interactions.click.modal`) so it mounts
 *   CLOSED: its body does not exist at page load, so nothing the page's first
 *   pass does can reach it. What protects an injected form instead is the form
 *   itself and the dialog that injects it: every form the engine draws is a
 *   POST form, a create skeleton draws its submit disabled until its island
 *   takes over, a `formRef` form posts to its own native route, and the dialog
 *   (`live-injected-markup.ts`) holds back a native submit on the island forms
 *   it injects until it has mounted them in the same pass.
 */

const subscribersTable = {
  id: 1,
  name: 'subscribers',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const newClientForm = {
  id: 1,
  name: 'new-client',
  title: 'New client',
  submitTo: { table: 'subscribers' },
  display: { submitLabel: 'Save client' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
  ],
  onSuccess: { type: 'toast' as const, message: 'Saved!' },
}

// A page with a trigger button opening a dialog that wraps the standalone
// `new-client` form via `formRef`.
const dialogFormRefSchema = {
  name: 'test-app',
  tables: [subscribersTable],
  forms: [newClientForm],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-new-client-btn',
            label: 'New client',
            interactions: { click: { modal: 'new-client-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: {
            id: 'new-client-dialog',
            title: 'New client',
            description: 'Create a new client record.',
          },
          formRef: 'new-client',
        },
      ],
    },
  ],
} as const

// A form that declares BOTH a title AND a description, so the embedded body
// renders `.form-title` + `.form-description` — the two elements whose spacing
// DIALOG-FORMREF-004 measures. (The `new-client` form above has no description,
// so it cannot exercise the header-cramping contract.)
const newSubscriberForm = {
  id: 2,
  name: 'new-subscriber',
  title: 'Subscriber details',
  description: 'We only use this to send you the weekly digest. Unsubscribe anytime.',
  submitTo: { table: 'subscribers' },
  display: { submitLabel: 'Add subscriber' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
  ],
  onSuccess: { type: 'toast' as const, message: 'Saved!' },
}

// A page whose dialog wraps the DESCRIBED form via `formRef`, used by the
// chrome/layout refinement tests (DIALOG-FORMREF-004/005).
const describedDialogFormRefSchema = {
  name: 'test-app',
  tables: [subscribersTable],
  forms: [newSubscriberForm],
  pages: [
    {
      name: 'subscribe',
      path: '/subscribe',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-new-subscriber-btn',
            label: 'New subscriber',
            interactions: { click: { modal: 'new-subscriber-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: {
            id: 'new-subscriber-dialog',
            title: 'New subscriber',
            description: 'Create a new subscriber record.',
          },
          formRef: 'new-subscriber',
        },
      ],
    },
  ],
} as const

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

// A header action button opening a TRIGGER-controlled dialog (mounts closed)
// whose body is an INLINE `children` form EDITING the page's contact through a
// `crud` update action — the page form's own job inside a modal. (Adding a
// contact from a dialog is a `forms[]` entry placed with formRef, below.)
const inlineEditFormDialogSchema = {
  name: 'test-app',
  tables: [contactsTable],
  pages: [
    {
      name: 'contact',
      path: '/contacts/:id',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-edit-contact-btn',
            label: 'Edit contact',
            interactions: { click: { modal: 'edit-contact-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: {
            id: 'edit-contact-dialog',
            title: 'Edit contact',
            description: 'Correct someone in your address book.',
          },
          children: [
            {
              type: 'form',
              props: { id: 'edit-contact-form' },
              dataSource: { table: 'contacts', mode: 'single', param: 'id' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'contacts',
                onSuccess: { toast: { message: 'Contact saved' } },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

// ─────────────────────────────────────────────────────────────────────────────
// A form declared by reference renders wherever the dialog sits
// (APP-PAGES-DIALOG-FORMREF-009..012)
//
// `expandFormRefs` (`src/presentation/render/forms/form-ref-resolver.ts`) walks the page's
// components at any depth: a dialog placed in the page header, one container down, and a `{ type:
// form, formRef }` in a dialog's `children` both draw the form's fields.
// ─────────────────────────────────────────────────────────────────────────────

/** The header toolbar a page puts its "New client" action in. */
const nestedDialogFormRefSchema = {
  name: 'test-app',
  tables: [subscribersTable],
  forms: [newClientForm],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      components: [
        {
          type: 'container',
          element: 'header',
          props: { className: 'flex items-center justify-between' },
          children: [
            { type: 'text', element: 'h1', content: 'Clients' },
            {
              type: 'button',
              props: {
                id: 'open-new-client-btn',
                label: 'New client',
                interactions: { click: { modal: 'new-client-dialog' } },
              },
            },
            {
              type: 'dialog',
              props: {
                id: 'new-client-dialog',
                title: 'New client',
                description: 'Create a new client record.',
              },
              formRef: 'new-client',
            },
          ],
        },
      ],
    },
  ],
} as const

/** A dialog whose `children` embed the form by reference. */
const formRefInDialogChildrenSchema = {
  name: 'test-app',
  tables: [subscribersTable],
  forms: [newClientForm],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-new-client-btn',
            label: 'New client',
            interactions: { click: { modal: 'new-client-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'new-client-dialog', title: 'New client' },
          children: [
            { type: 'text', element: 'p', content: 'Clients get a welcome email once saved.' },
            { type: 'form', formRef: 'new-client' },
          ],
        },
      ],
    },
  ],
} as const

const leadsTable = {
  id: 2,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'plan', type: 'single-select' as const, options: ['Solo', 'Team'] },
    { id: 3, name: 'company', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A lead form whose `company` field only shows for the Team plan. */
const newLeadForm = {
  id: 3,
  name: 'new-lead',
  title: 'New lead',
  submitTo: { table: 'leads' },
  display: { submitLabel: 'Save lead' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'plan' },
    {
      kind: 'table-field' as const,
      column: 'company',
      visibleWhen: { field: 'plan', operator: 'eq' as const, value: 'Team' },
    },
  ],
  onSuccess: { type: 'toast' as const, message: 'Lead saved' },
}

const nestedConditionalDialogSchema = {
  name: 'test-app',
  tables: [leadsTable],
  forms: [newLeadForm],
  pages: [
    {
      name: 'leads',
      path: '/leads',
      components: [
        {
          type: 'container',
          element: 'header',
          children: [
            {
              type: 'button',
              props: {
                id: 'open-new-lead-btn',
                label: 'New lead',
                interactions: { click: { modal: 'new-lead-dialog' } },
              },
            },
            {
              type: 'dialog',
              props: { id: 'new-lead-dialog', title: 'New lead' },
              formRef: 'new-lead',
            },
          ],
        },
      ],
    },
  ],
} as const

// ─────────────────────────────────────────────────────────────────────────────
// A referenced form over typed columns: empty answers, refusals, the title
// (APP-PAGES-DIALOG-FORMREF-013..017)
//
// A form posts an untouched control as `""`, a value a relationship, user, number, date or status
// column refuses: an optional field left blank is stored empty, whatever its type. A refusal is
// told inside the dialog, beside the field it names, never as a toast behind the modal. And the
// form does not repeat its own title under the dialog's.
// ─────────────────────────────────────────────────────────────────────────────

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const accountsTable = {
  id: 3,
  name: 'accounts',
  permissions: FULL_ACCESS,
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
}

/** A deal carries one column of every type a create dialog leaves optional. */
const dealsTable = {
  id: 4,
  name: 'deals',
  permissions: FULL_ACCESS,
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'account',
      type: 'relationship' as const,
      relatedTable: 'accounts',
      relationType: 'many-to-one' as const,
      displayField: 'name',
    },
    { id: 3, name: 'owner', type: 'user' as const },
    { id: 4, name: 'seats', type: 'number' as const },
    { id: 5, name: 'value', type: 'currency' as const, currency: 'EUR', precision: 2 },
    {
      id: 6,
      name: 'probability',
      type: 'percentage' as const,
      precision: 0,
      min: 0,
      max: 100,
    },
    { id: 7, name: 'close_date', type: 'date' as const },
    { id: 8, name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
    {
      id: 9,
      name: 'phase',
      type: 'status' as const,
      options: [{ value: 'Open' }, { value: 'Closed' }],
    },
    { id: 10, name: 'contact_email', type: 'email' as const, unique: true },
  ],
}

/**
 * "Add deal": the name is required, every other answer is optional. It asks for no owner and no
 * phase — those two have forms of their own below.
 */
const addDealForm = {
  id: 4,
  name: 'add-deal',
  title: 'Add deal',
  submitTo: { table: 'deals' },
  display: { submitLabel: 'Add deal' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Deal', required: true },
    { kind: 'table-field' as const, column: 'account', label: 'Account' },
    { kind: 'table-field' as const, column: 'seats', label: 'Seats' },
    { kind: 'table-field' as const, column: 'value', label: 'Value' },
    { kind: 'table-field' as const, column: 'probability', label: 'Probability' },
    { kind: 'table-field' as const, column: 'close_date', label: 'Expected close' },
    { kind: 'table-field' as const, column: 'stage', label: 'Stage' },
    { kind: 'table-field' as const, column: 'contact_email', label: 'Contact email' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Deal added' },
}

/** "Log a deal": a name and its phase, a `status` column. */
const logDealForm = {
  id: 5,
  name: 'log-deal',
  title: 'Log a deal',
  submitTo: { table: 'deals' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Deal', required: true },
    { kind: 'table-field' as const, column: 'phase', label: 'Phase' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Deal logged' },
}

/** "Assign a deal": a name and its owner, a `user` column. */
const assignDealForm = {
  id: 6,
  name: 'assign-deal',
  title: 'Assign a deal',
  access: { require: 'authenticated' as const },
  submitTo: { table: 'deals' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Deal', required: true },
    { kind: 'table-field' as const, column: 'owner', label: 'Owner' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Deal assigned' },
}

/** A button opening a dialog that wraps `formRef`. */
const dialogOpening = (id: string, label: string, title: string, formRef: string) => [
  {
    type: 'button',
    props: { id: `open-${id}-btn`, label, interactions: { click: { modal: `${id}-dialog` } } },
  },
  { type: 'dialog', props: { id: `${id}-dialog`, title }, formRef },
]

/** The pipeline page: one dialog per form. */
const addDealDialogSchema = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [accountsTable, dealsTable],
  forms: [addDealForm, logDealForm, assignDealForm],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        ...dialogOpening('new-deal', 'New deal', 'New deal', 'add-deal'),
        ...dialogOpening('log-deal', 'Log a deal', 'Log a deal', 'log-deal'),
        ...dialogOpening('assign-deal', 'Assign a deal', 'Assign a deal', 'assign-deal'),
      ],
    },
  ],
} as const

/** A window tall enough to hold the whole "Add deal" dialog without scrolling it. */
const TALL_WINDOW = { width: 1280, height: 1400 } as const

/** The optional columns of a deal, read back as stored. */
const READ_DEAL_ANSWERS = (name: string) =>
  `SELECT account, seats::float AS seats, value::float AS value, probability::float AS probability, close_date::text AS close_date, stage, contact_email FROM deals WHERE name = '${name}'`

/** The same described form, once in a dialog WITHOUT a title of its own. */
const untitledDialogFormRefSchema = {
  name: 'test-app',
  tables: [subscribersTable],
  forms: [newSubscriberForm],
  pages: [
    {
      name: 'subscribe',
      path: '/subscribe',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-new-subscriber-btn',
            label: 'New subscriber',
            interactions: { click: { modal: 'new-subscriber-dialog' } },
          },
        },
        { type: 'dialog', props: { id: 'new-subscriber-dialog' }, formRef: 'new-subscriber' },
      ],
    },
  ],
} as const

/**
 * Record, from the moment it is called, every document request the page makes
 * and every POST it sends to `apiPath`. A form that submits through its action
 * produces a `fetch`/`xhr` POST to `apiPath` and NO document request; a native
 * browser submit produces a document request (a GET carrying the field values
 * as a query string, or a document POST) instead.
 */
function trackSubmissions(page: Page, apiPath: string) {
  const apiPosts: string[] = []
  const documentRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document') {
      documentRequests.push(`${request.method()} ${url.pathname}${url.search}`)
      return
    }
    if (request.method() === 'POST' && url.pathname === apiPath) {
      apiPosts.push(`${request.resourceType()} ${url.pathname}`)
    }
  })
  return { apiPosts, documentRequests }
}

/**
 * Three short note forms and a page that draws `inDialogs` of them, each in its
 * own trigger-opened dialog, plus, when `outside` is set, a fourth note form
 * placed on the page itself (APP-PAGES-DIALOG-FORMREF-026/027, DEC-1366). The
 * forms are as small as a form gets, so the page's weight is the runtime's.
 */
const noteForm = (n: number) => ({
  id: n + 1,
  name: `note-${n}`,
  title: `Note ${n}`,
  submitTo: { storeSubmission: true },
  display: { submitLabel: `Save note ${n}` },
  fields: [
    {
      kind: 'standalone' as const,
      // A name of its own: two forms naming a field alike draw the same element id, which is not
      // what these specs are about.
      name: `body_${n}`,
      inputType: 'short-text' as const,
      label: `Body ${n}`,
      required: true,
    },
  ],
  onSuccess: { type: 'toast' as const, message: `Note ${n} saved` },
})

const notesPageSchema = ({
  inDialogs,
  outside = false,
}: {
  readonly inDialogs: number
  readonly outside?: boolean
}) => {
  const dialogNotes = Array.from({ length: inDialogs }, (_, i) => i + 1)
  return {
    name: 'test-app',
    forms: [noteForm(0), ...[1, 2, 3].map(noteForm)],
    pages: [
      {
        name: 'notes',
        path: '/notes',
        components: [
          { type: 'text', element: 'h1', content: 'Site notes' },
          ...(outside ? [{ type: 'form', formRef: 'note-0' }] : []),
          ...dialogNotes.flatMap((n) => [
            {
              type: 'button',
              props: {
                id: `open-note-${n}`,
                label: `Write note ${n}`,
                interactions: { click: { modal: `note-${n}-dialog` } },
              },
            },
            {
              type: 'dialog',
              props: { id: `note-${n}-dialog`, title: `Note ${n}` },
              children: [{ type: 'form', formRef: `note-${n}` }],
            },
          ]),
        ],
      },
    ],
  }
}

/**
 * The criterion of APP-PAGES-DIALOG-FORMREF-027 on the notes page already
 * served with note-0 outside and notes 1 to 3 in dialogs: each form posts once,
 * through its runtime, to its own endpoint, and note-0 still posts natively
 * without JavaScript. Shared by the @spec and the regression step.
 */
async function expectEachNoteFormPostsToItsOwnEndpoint({
  page,
  browser,
  executeQuery,
}: {
  readonly page: Page
  readonly browser: Browser
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  await page.goto('/notes')
  const posts = (n: number) => trackSubmissions(page, `/api/forms/note-${n}/submissions`)
  const outsidePosts = posts(0)
  const secondPosts = posts(2)
  const thirdPosts = posts(3)

  // WHEN: the visitor saves the note on the page itself
  await page.getByLabel('Body 0').fill('Gate code changed to 4471')
  await page.getByRole('button', { name: 'Save note 0' }).click()

  // THEN: it posts once, through its runtime, to its own endpoint
  await expect
    .poll(() => ({ ...outsidePosts }), { timeout: 5000 })
    .toEqual({ apiPosts: ['fetch /api/forms/note-0/submissions'], documentRequests: [] })

  // WHEN: she opens the second and then the third dialog and saves each note
  for (const [n, label] of [
    [2, 'Scaffolding inspected'],
    [3, 'Skip collected'],
  ] as const) {
    await page.locator(`#open-note-${n}`).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(`Body ${n}`).fill(label)
    await dialog.getByRole('button', { name: `Save note ${n}` }).click()
    await expect(page.getByText(`Note ${n} saved`)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
  }

  // THEN: each dialog form posted once, through its runtime, to its own
  // endpoint, and nothing navigated
  expect({ ...secondPosts }).toEqual({
    apiPosts: ['fetch /api/forms/note-2/submissions'],
    documentRequests: [],
  })
  expect({ ...thirdPosts }).toEqual({
    apiPosts: ['fetch /api/forms/note-3/submissions'],
    documentRequests: [],
  })
  expect(new URL(page.url()).pathname).toBe('/notes')

  // AND: each submission was filed under its own form, and the unopened note-1 got none
  for (const [name, count] of [
    ['note-0', 1],
    ['note-1', 0],
    ['note-2', 1],
    ['note-3', 1],
  ] as const) {
    expect(await countSubmissionsByFormName(executeQuery, name), name).toBe(count)
  }

  // WHEN: a visitor whose browser runs no scripts saves the note on the page
  const noScript = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    javaScriptEnabled: false,
  })
  try {
    const still = await noScript.newPage()
    await still.goto('/notes')
    await still.getByLabel('Body 0').fill('Delivery moved to Thursday')
    await still.getByRole('button', { name: 'Save note 0' }).click()

    // THEN: the browser posts the form itself, and the note is filed
    await expect.poll(() => countSubmissionsByFormName(executeQuery, 'note-0')).toBe(2)
  } finally {
    await noScript.close()
  }
}

/** The served HTML of `path`, as the bytes of its decoded body. */
async function servedHtmlBytes(page: Page, path: string): Promise<{ bytes: number; html: string }> {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  return { bytes: Buffer.byteLength(html, 'utf8'), html }
}

/** The opening comment of the form runtime, which every inline copy of it carries. */
const FORM_RUNTIME_SIGNATURE = 'Prefer the config and form beside THIS script'

test.describe('US-PAGES-DIALOG-WRAPPING-A-FORM: Native dialog wrapping a form via formRef', () => {
  test(
    'APP-PAGES-DIALOG-FORMREF-001: opening the dialog shows the referenced form fields and submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a button that opens a dialog wrapping the new-client form
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')

      // WHEN: the user clicks the trigger button
      await page.locator('#open-new-client-btn').click()

      // THEN: the dialog appears and its body contains the referenced form's
      // fields (name + email) and submit button — resolved from app.forms[]
      // server-side via formRef, NOT an empty/SSR-placeholder body.
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('New client')
      await expect(dialog.locator('[name="name"]')).toBeVisible()
      await expect(dialog.locator('[name="email"]')).toBeVisible()
      await expect(dialog.locator('button[type="submit"]')).toBeVisible()
      // AND: the referenced form's configured submit label is used.
      await expect(dialog.locator('button[type="submit"]')).toHaveText('Save client')
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-002: Escape closes the form-wrapping dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog wrapping the referenced form
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('[name="name"]')).toBeVisible()

      // WHEN: the user presses Escape
      await page.keyboard.press('Escape')

      // THEN: the dialog (and its embedded form) is dismissed
      await expect(page.getByRole('dialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-003: clicking the backdrop overlay closes the form-wrapping dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog wrapping the referenced form
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('[name="email"]')).toBeVisible()

      // WHEN: the user clicks outside the dialog (on the overlay backdrop)
      const overlay = page.locator('[data-radix-dialog-overlay], [data-overlay]')
      await overlay.waitFor({ state: 'visible' })
      await overlay.click({ position: { x: 10, y: 10 } })

      // THEN: the dialog is dismissed
      await expect(page.getByRole('dialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-004: the embedded form description is not cramped — it sits below the dialog header with adequate separation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dialog wrapping a form that declares BOTH a title and a
      // description, so the embedded body renders `.form-title` + `.form-description`.
      await startServerWithSchema(describedDialogFormRefSchema)
      await page.goto('/subscribe')

      // WHEN: the user opens the dialog
      await page.locator('#open-new-subscriber-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // THEN: the form's description renders, and it sits BELOW the dialog's
      // own header with a real, positive vertical gap — it is NOT pulled up by
      // the standalone-only `-mt-3` (-12px), which would collapse it onto the heading above it.
      // Inside a dialog that declares a title the form's own title is not repeated (DEC-181,
      // APP-PAGES-DIALOG-FORMREF-016), so the element above the form's
      // description is the dialog's description.
      const dialogDescription = dialog.getByText('Create a new subscriber record.')
      const description = dialog.locator('.form-description')
      await expect(dialogDescription).toBeVisible()
      await expect(description).toBeVisible()
      await expect(description).toContainText('weekly digest')

      const headerBox = await dialogDescription.boundingBox()
      const descriptionBox = await description.boundingBox()
      expect(headerBox, 'dialog description must have a bounding box').not.toBeNull()
      expect(descriptionBox, 'form description must have a bounding box').not.toBeNull()

      const headerBottom = headerBox!.y + headerBox!.height
      const gap = descriptionBox!.y - headerBottom
      expect(
        gap,
        'form description must sit clearly below the dialog header, not overlap it'
      ).toBeGreaterThanOrEqual(4)
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-005: the embedded form submit button is end-aligned (bottom-right), not left-aligned',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog wrapping the described form
      await startServerWithSchema(describedDialogFormRefSchema)
      await page.goto('/subscribe')
      await page.locator('#open-new-subscriber-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      const form = dialog.locator('form[data-form-name="new-subscriber"]')
      const submit = form.locator('button[type="submit"]')
      await expect(submit).toBeVisible()
      await expect(submit).toHaveText('Add subscriber')

      // WHEN: we measure the submit button against the form's content box
      const formBox = await form.boundingBox()
      const submitBox = await submit.boundingBox()
      expect(formBox, 'embedded form must have a bounding box').not.toBeNull()
      expect(submitBox, 'submit button must have a bounding box').not.toBeNull()

      const formRight = formBox!.x + formBox!.width
      const submitRight = submitBox!.x + submitBox!.width
      const rightGap = formRight - submitRight
      const leftGap = submitBox!.x - formBox!.x

      // THEN: the submit button's right edge sits at the form's right content
      // edge (self-end / bottom-right), NOT flush to the left: rightGap ≈ 0 and clearly smaller
      // than leftGap. Assert both the crisp edge contract and the relative ordering so the check is
      // robust to whatever alignment mechanism is used (self-end / ml-auto / justify-end).
      expect(
        rightGap,
        'submit button right edge must sit at the form right content edge'
      ).toBeLessThanOrEqual(2)
      expect(
        rightGap,
        'submit button must be right-aligned (right gap smaller than left gap)'
      ).toBeLessThan(leftGap)
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-006: an inline edit form inside a trigger-opened dialog saves by script on its record and never puts its values in the URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a contact page whose "Edit contact" button opens a
      // trigger-controlled dialog (mounted CLOSED) holding an inline crud-update
      // form on that contact
      await startServerWithSchema(inlineEditFormDialogSchema)
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
      )
      await page.goto('/contacts/1')
      const submissions = trackSubmissions(page, '/api/tables/contacts/records/1')

      // WHEN: the user opens the dialog, corrects the form and submits it
      await page.locator('#open-edit-contact-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('[name="name"]').fill('Ada Lovelace')
      await dialog.locator('[name="email"]').fill('ada@example.com')
      const saved = page.waitForRequest(
        (request) =>
          request.method() === 'PATCH' &&
          new URL(request.url()).pathname === '/api/tables/contacts/records/1'
      )
      await dialog.locator('button[type="submit"]').click()

      // THEN: the edit form saves by script on its own record — a PATCH, the
      // page staying where it is — and never navigates, neither as a GET
      // carrying the field values in a query string nor as a document POST.
      // (The native POST stays in the markup for a reader without JavaScript,
      // held by APP-PAGES-WRITE-REFRESH-FORMS-002.)
      await saved
      expect(submissions.documentRequests, 'saving must not navigate the page').toEqual([])
      // AND: the reader is still on the contact, with no query string.
      await expect(page).toHaveURL(/\/contacts\/1$/)
      // AND: the record holds the correction. Polled: the request above is
      // observed when it is SENT, before the server has committed the update.
      await expect
        .poll(
          async () => (await executeQuery('SELECT name, email FROM contacts WHERE id = 1')).rows
        )
        .toEqual([{ name: 'Ada Lovelace', email: 'ada@example.com' }])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-007: a formRef form inside a trigger-opened dialog submits through its form runtime fetch, never a native browser navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the trigger-opened dialog wrapping the `new-client` form via formRef
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')
      const submissions = trackSubmissions(page, '/api/forms/new-client/submissions')

      // WHEN: the user opens the dialog, fills the form and submits it
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('[name="name"]').fill('Grace Hopper')
      await dialog.locator('[name="email"]').fill('grace@example.com')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the form runtime posts the submission with fetch — exactly one
      // request to the form's submissions endpoint, not a document POST.
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the formRef form inside the dialog must submit through its runtime (fetch POST /api/forms/new-client/submissions), not a native browser navigation',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/new-client/submissions'], documentRequests: [] })
      // AND: the page never navigated.
      expect(new URL(page.url()).pathname).toBe('/clients')
      expect(new URL(page.url()).search).toBe('')
      // AND: the submission reached the form's table (polled, as above).
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT name, email FROM subscribers WHERE email = 'grace@example.com'"
              )
            ).rows
        )
        .toEqual([{ name: 'Grace Hopper', email: 'grace@example.com' }])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-008: opening, closing with Escape, reopening and submitting sends exactly one request and creates exactly one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the trigger-opened dialog placing the `new-client` form with formRef
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')
      const submissions = trackSubmissions(page, '/api/forms/new-client/submissions')

      // WHEN: the user opens the dialog, dismisses it with Escape, reopens it,
      // fills the form and submits once
      await page.locator('#open-new-client-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('[name="name"]').fill('Katherine Johnson')
      await dialog.locator('[name="email"]').fill('katherine@example.com')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the submission goes through the form runtime...
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the reopened dialog form must submit through its runtime (fetch POST /api/forms/new-client/submissions)',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/new-client/submissions'], documentRequests: [] })
      // ...exactly once. A second form root left behind by the first opening
      // would handle the SAME submit event, so its request is issued alongside
      // the first one: by the time the first insert is readable, a duplicate
      // would already be recorded here.
      await expect
        .poll(async () => {
          const result = await executeQuery(
            "SELECT name FROM subscribers WHERE email = 'katherine@example.com'"
          )
          return result.rows.length
        })
        .toBeGreaterThanOrEqual(1)
      expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
      expect(submissions.documentRequests, 'submitting must not navigate the page').toEqual([])
      // AND: exactly one record was created.
      const result = await executeQuery(
        "SELECT name FROM subscribers WHERE email = 'katherine@example.com'"
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test exercising open → form-body present → close, then the
  // embedded-form chrome refinements. Consolidates the feature-existence @spec
  // tests (001–003) AND the chrome/layout refinement @spec tests (004–005) as test.step() sections
  // (formRef resolves into the dialog body, the embedded/dialog path drops the standalone-only
  // `-mt-3` so the description clears the title, and the submit button is end-aligned) — and then
  // the submission @spec tests (006–008): a form inside a dialog submits through its action, once,
  // with no native browser navigation.
  // ==========================================================================

  test(
    'APP-PAGES-DIALOG-FORMREF-009: a formRef dialog placed inside a container shows the referenced form fields with their labels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the new-client dialog declared inside the page header container
      await startServerWithSchema(nestedDialogFormRefSchema)
      await page.goto('/clients')

      // WHEN: the user opens it from the header button
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // THEN: the referenced form is there, field by field, each with its label,
      // and its submit carries the form's own label
      await expect(dialog.getByLabel('Name')).toBeVisible()
      await expect(dialog.getByLabel('Email')).toBeVisible()
      await expect(dialog.locator('button[type="submit"]')).toHaveText('Save client')
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-010: a form embedded by formRef in the children of a dialog shows its fields with their labels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dialog whose children are a sentence and `{ type: form, formRef: new-client }`
      await startServerWithSchema(formRefInDialogChildrenSchema)
      await page.goto('/clients')

      // WHEN: the user opens the dialog
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // THEN (control): the authored sentence beside the form renders, so the
      // dialog body itself is there
      await expect(dialog).toContainText('Clients get a welcome email once saved.')

      // THEN: the embedded form renders its fields and its submit
      await expect(dialog.getByLabel('Name')).toBeVisible()
      await expect(dialog.getByLabel('Email')).toBeVisible()
      await expect(dialog.locator('button[type="submit"]')).toHaveText('Save client')
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-011: submitting the form of a formRef dialog placed inside a container creates the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the header-nested new-client dialog, open
      await startServerWithSchema(nestedDialogFormRefSchema)
      await page.goto('/clients')
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // WHEN: the user fills it and saves
      await dialog.getByLabel('Name').fill('Ada Lovelace')
      await dialog.getByLabel('Email').fill('ada@analytical.example')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the client exists, read back through the records API
      await expect
        .poll(async () => {
          const response = await request.get('/api/tables/subscribers/records')
          const body = (await response.json()) as {
            records: { fields: { name: string; email: string } }[]
          }
          return body.records.map((record) => record.fields.email)
        })
        .toEqual(['ada@analytical.example'])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-012: a visibleWhen rule on a referenced form still applies inside a dialog placed in a container',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the new-lead dialog in the header; `company` shows only for the Team plan
      await startServerWithSchema(nestedConditionalDialogSchema)
      await page.goto('/leads')
      await page.locator('#open-new-lead-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel('Name')).toBeVisible()

      // THEN: with no plan chosen, the company field is hidden
      await expect(dialog.getByLabel('Company')).toBeHidden()

      // WHEN: the user picks the Team plan
      await pickValue(dialog.getByRole('combobox', { name: 'Plan' }), 'Team')

      // THEN: the company field appears
      await expect(dialog.getByLabel('Company')).toBeVisible()

      // WHEN: the user switches to Solo
      await pickValue(dialog.getByRole('combobox', { name: 'Plan' }), 'Solo')

      // THEN: it hides again
      await expect(dialog.getByLabel('Company')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-REGRESSION: open a dialog that wraps a form, dismiss it, then submit a form inside a dialog',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      browser,
      executeQuery,
      request,
      createAuthenticatedUser,
    }) => {
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')

      await test.step('APP-PAGES-DIALOG-FORMREF-001: opening shows the referenced form fields + submit', async () => {
        await page.locator('#open-new-client-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog.locator('[name="name"]')).toBeVisible()
        await expect(dialog.locator('[name="email"]')).toBeVisible()
        await expect(dialog.locator('button[type="submit"]')).toHaveText('Save client')
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-002: Escape closes the form-wrapping dialog', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-003: clicking the backdrop dismisses the form-wrapping dialog', async () => {
        // Re-opening is safe: the Escape-close assertion above has already run,
        // and the FORMREF-004 step below re-opens a dialog anyway.
        await page.locator('#open-new-client-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog.locator('[name="email"]')).toBeVisible()

        const overlay = page.locator('[data-radix-dialog-overlay], [data-overlay]')
        await overlay.waitFor({ state: 'visible' })
        await overlay.click({ position: { x: 10, y: 10 } })
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-007: a formRef form inside the dialog submits through its runtime fetch', async () => {
        // The new-client formRef dialog the story booted, freshly loaded so it mounts closed.
        await startServerWithSchema(dialogFormRefSchema, { reuseIfSame: true })
        await page.goto('/clients')
        const submissions = trackSubmissions(page, '/api/forms/new-client/submissions')
        await page.locator('#open-new-client-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await dialog.locator('[name="name"]').fill('Grace Hopper')
        await dialog.locator('[name="email"]').fill('grace@example.com')
        await dialog.locator('button[type="submit"]').click()
        await expect
          .poll(() => ({ ...submissions }), {
            message:
              'the formRef form inside the dialog must submit through its runtime (fetch POST /api/forms/new-client/submissions)',
            timeout: 5000,
          })
          .toEqual({ apiPosts: ['fetch /api/forms/new-client/submissions'], documentRequests: [] })
        await expect
          .poll(
            async () =>
              (await executeQuery("SELECT name FROM subscribers WHERE email = 'grace@example.com'"))
                .rows.length
          )
          .toBe(1)
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-008: after open, Escape and reopen, the dialog form is live exactly once', async () => {
        await startServerWithSchema(dialogFormRefSchema, { reuseIfSame: true })
        await page.goto('/clients')
        const submissions = trackSubmissions(page, '/api/forms/new-client/submissions')
        await page.locator('#open-new-client-btn').click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
        await page.locator('#open-new-client-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await dialog.locator('[name="name"]').fill('Katherine Johnson')
        await dialog.locator('[name="email"]').fill('katherine@example.com')
        await dialog.locator('button[type="submit"]').click()
        await expect
          .poll(() => ({ ...submissions }), {
            message:
              'the reopened dialog form must submit through its runtime (fetch POST /api/forms/new-client/submissions)',
            timeout: 5000,
          })
          .toEqual({ apiPosts: ['fetch /api/forms/new-client/submissions'], documentRequests: [] })
        await expect
          .poll(async () => {
            const result = await executeQuery(
              "SELECT name FROM subscribers WHERE email = 'katherine@example.com'"
            )
            return result.rows.length
          })
          .toBeGreaterThanOrEqual(1)
        expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
        expect(submissions.documentRequests, 'submitting must not navigate the page').toEqual([])
        const result = await executeQuery(
          "SELECT name FROM subscribers WHERE email = 'katherine@example.com'"
        )
        expect(result.rows).toHaveLength(1)
        // Leave /clients: the stories below open the same address on a fresh
        // boot, and a same-URL navigation from a page whose form just
        // submitted must not stand in for a cold load.
        await page.goto('about:blank')
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-004: the embedded form description is not cramped — it sits below the dialog header', async () => {
        // A described form exercises the spacing the standalone-only `-mt-3` would collapse in a
        // dialog.
        await startServerWithSchema(describedDialogFormRefSchema)
        await page.goto('/subscribe')
        await page.locator('#open-new-subscriber-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        const header = dialog.getByText('Create a new subscriber record.')
        const description = dialog.locator('.form-description')
        await expect(header).toBeVisible()
        await expect(description).toBeVisible()
        const headerBox = await header.boundingBox()
        const descriptionBox = await description.boundingBox()
        const gap = descriptionBox!.y - (headerBox!.y + headerBox!.height)
        expect(
          gap,
          'form description must sit clearly below the dialog header, not overlap it'
        ).toBeGreaterThanOrEqual(4)
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-005: the embedded form submit button is end-aligned (bottom-right)', async () => {
        // The described-form dialog is still open from the previous step.
        const form = page.getByRole('dialog').locator('form[data-form-name="new-subscriber"]')
        const submit = form.locator('button[type="submit"]')
        await expect(submit).toBeVisible()
        await expect(submit).toHaveText('Add subscriber')
        const formBox = await form.boundingBox()
        const submitBox = await submit.boundingBox()
        const formRight = formBox!.x + formBox!.width
        const submitRight = submitBox!.x + submitBox!.width
        const rightGap = formRight - submitRight
        const leftGap = submitBox!.x - formBox!.x
        expect(
          rightGap,
          'submit button right edge sits at the form right content edge'
        ).toBeLessThanOrEqual(2)
        expect(
          rightGap,
          'submit button is right-aligned (right gap smaller than left gap)'
        ).toBeLessThan(leftGap)
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-006: an inline edit form inside the dialog saves by script on its record and never puts its values in the URL', async () => {
        // A trigger-controlled dialog (mounts closed) holding an inline edit form.
        await startServerWithSchema(inlineEditFormDialogSchema)
        await executeQuery(
          "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
        )
        await page.goto('/contacts/1')
        const submissions = trackSubmissions(page, '/api/tables/contacts/records/1')
        await page.locator('#open-edit-contact-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await dialog.locator('[name="name"]').fill('Ada Lovelace')
        await dialog.locator('[name="email"]').fill('ada@example.com')
        const saved = page.waitForRequest(
          (request) =>
            request.method() === 'PATCH' &&
            new URL(request.url()).pathname === '/api/tables/contacts/records/1'
        )
        await dialog.locator('button[type="submit"]').click()
        await saved
        expect(submissions.documentRequests, 'saving must not navigate the page').toEqual([])
        await expect(page).toHaveURL(/\/contacts\/1$/)
        await expect
          .poll(
            async () => (await executeQuery('SELECT name, email FROM contacts WHERE id = 1')).rows
          )
          .toEqual([{ name: 'Ada Lovelace', email: 'ada@example.com' }])
      })

      await test.step('APP-PAGES-DIALOG-FORMREF-022: the declared toast is shown once on the page it saves from', async () => {
        await expect(page.getByText('Contact saved', { exact: true })).toBeVisible()
        await page.reload()
        await expect(page.locator('#open-edit-contact-btn')).toBeVisible()
        await expect(page.getByText('Contact saved', { exact: true })).toHaveCount(0)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-DIALOG-FORMREF-REGRESSION-2: a form declared once is used from a header dialog and from inside a dialog body — APP-PAGES-DIALOG-FORMREF-009: the header dialog shows the fields', async () => {
          await startServerWithSchema(nestedDialogFormRefSchema, { freshDatabase: true })
          await page.goto('/clients')
          await page.locator('#open-new-client-btn').click()
          const dialog = page.getByRole('dialog')
          await expect(dialog.getByLabel('Name')).toBeVisible()
          await expect(dialog.getByLabel('Email')).toBeVisible()
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-011: saving it creates the client', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByLabel('Name').fill('Ada Lovelace')
          await dialog.getByLabel('Email').fill('ada@analytical.example')
          await dialog.locator('button[type="submit"]').click()
          await expect
            .poll(async () => {
              const body = (await (
                await request.get('/api/tables/subscribers/records')
              ).json()) as {
                records: { fields: { email: string } }[]
              }
              return body.records.map((record) => record.fields.email)
            })
            .toEqual(['ada@analytical.example'])
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-010: a formRef in dialog children shows the fields', async () => {
          await startServerWithSchema(formRefInDialogChildrenSchema)
          await page.goto('/clients')
          await page.locator('#open-new-client-btn').click()
          await expect(page.getByRole('dialog').getByLabel('Email')).toBeVisible()
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-012: visibleWhen still applies', async () => {
          // The leads app no longer declares `subscribers`, and a boot never drops
          // a populated table — empty the client saved above first.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(nestedConditionalDialogSchema)
          await page.goto('/leads')
          await page.locator('#open-new-lead-btn').click()
          const dialog = page.getByRole('dialog')
          await expect(dialog.getByLabel('Company')).toBeHidden()
          await pickValue(dialog.getByRole('combobox', { name: 'Plan' }), 'Team')
          await expect(dialog.getByLabel('Company')).toBeVisible()
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        const { user, dialog } =
          await test.step('APP-PAGES-DIALOG-FORMREF-REGRESSION-3: a create dialog saves a half-answered record, explains a refusal, offers the owners and reads under one title', async () => {
            await startServerWithSchema(addDealDialogSchema, { freshDatabase: true })
            await executeQuery(
              "INSERT INTO deals (name, contact_email) VALUES ('Harbor renewal', 'ops@harbor.example')"
            )
            const { user } = await createAuthenticatedUser({
              email: 'camille.roux@harbor.example',
              name: 'Camille Roux',
            })
            await page.setViewportSize(TALL_WINDOW)
            const dialog = page.getByRole('dialog')

            return { user, dialog }
          })

        await test.step('APP-PAGES-DIALOG-FORMREF-013: optional answers left empty are stored empty', async () => {
          await page.goto('/deals')
          await page.locator('#open-new-deal-btn').click()
          await dialog.getByLabel('Deal').fill('Kestrel pilot')
          await dialog.locator('button[type="submit"]').click()
          await expect
            .poll(async () => (await executeQuery(READ_DEAL_ANSWERS('Kestrel pilot'))).rows)
            .toEqual([
              {
                account: null,
                seats: null,
                value: null,
                probability: null,
                close_date: null,
                stage: null,
                contact_email: null,
              },
            ])
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-014: a refused submission names its field inside the dialog', async () => {
          await page.goto('/deals')
          await page.locator('#open-new-deal-btn').click()
          await dialog.getByLabel('Deal').fill('Harbor expansion')
          await dialog.getByLabel('Contact email').fill('ops@harbor.example')
          await dialog.locator('button[type="submit"]').click()
          await expect(dialog.locator('[data-field-error="contact_email"]')).toBeVisible()
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-015: a status column is a select of its options', async () => {
          await page.goto('/deals')
          await page.locator('#open-log-deal-btn').click()
          expect(await optionsOf(choiceTrigger(dialog, 'phase'))).toHaveLength(3)
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-024: the create dialog draws the date picker and the Select, and stores the picked day and stage', async () => {
          await page.goto('/deals')
          await page.locator('#open-new-deal-btn').click()
          await expect(dialog.locator('input[type="date"]')).toHaveCount(0)
          await expect(dialog.locator('select')).toHaveCount(0)
          const close = dialog.getByRole('textbox', { name: 'Expected close' })
          await close.fill('11/03/2026')
          await dialog.getByRole('button', { name: 'Pick a date' }).click()
          const calendar = page.getByRole('grid')
          await calendar.locator('button[data-day="2026-11-30"]').click()
          await expect(calendar).toBeHidden()
          await expect(close).toHaveValue('11/30/2026')
          await pickValue(dialog.getByRole('combobox', { name: 'Stage' }), 'Won')
          await dialog.getByLabel('Deal').fill('Northwind pilot')
          await dialog.locator('button[type="submit"]').click()
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT close_date::text AS close_date, stage FROM deals WHERE name = 'Northwind pilot'"
                  )
                ).rows
            )
            .toEqual([{ close_date: '2026-11-30', stage: 'Won' }])
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-025: the calendar near the bottom of the dialog opens wholly inside a 1280×800 window', async () => {
          await page.setViewportSize({ width: 1280, height: 800 })
          await page.goto('/deals')
          await page.locator('#open-new-deal-btn').click()
          const close = dialog.getByRole('textbox', { name: 'Expected close' })
          await close.fill('11/03/2026')
          await close.scrollIntoViewIfNeeded()
          await dialog.getByRole('button', { name: 'Pick a date' }).click()
          const calendar = page.getByRole('dialog', { name: 'Choose date' })
          await expect(calendar.getByRole('grid')).toBeVisible()
          const panel = await calendar.boundingBox()
          expect(panel?.y ?? -1).toBeGreaterThanOrEqual(0)
          expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(800)
          await calendar.locator('button[data-day="2026-11-30"]').click()
          await expect(close).toHaveValue('11/30/2026')
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-018: a user column offers the accounts by name', async () => {
          await page.goto('/deals')
          await page.locator('#open-assign-deal-btn').click()
          await dialog.getByLabel('Deal').fill('Harbor pilot')
          await pickLabel(dialog.getByRole('combobox', { name: 'Owner' }), 'Camille Roux')
          await dialog.locator('button[type="submit"]').click()
          await expect
            .poll(
              async () =>
                (await executeQuery("SELECT owner FROM deals WHERE name = 'Harbor pilot'")).rows
            )
            .toEqual([{ owner: user.id }])
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-016: a titled dialog shows its own title once', async () => {
          await emptyAppTables(executeQuery)
          // Re-boot: this story's described dialog, after the add-deal app above
          await startServerWithSchema(describedDialogFormRefSchema)
          await page.goto('/subscribe')
          await page.locator('#open-new-subscriber-btn').click()
          const titled = page.getByRole('dialog', { name: 'New subscriber' })
          await expect(titled.getByRole('heading')).toHaveCount(1)
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-017: an untitled dialog takes the form title', async () => {
          await startServerWithSchema(untitledDialogFormRefSchema)
          await page.goto('/subscribe')
          await page.locator('#open-new-subscriber-btn').click()
          await expect(page.getByRole('dialog', { name: 'Subscriber details' })).toBeVisible()
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-DIALOG-FORMREF-REGRESSION-4: a reader leaves a form dialog by its named close button or by Cancel — APP-PAGES-DIALOG-FORMREF-019: the close button is named and closes', async () => {
          await startServerWithSchema(dialogFormRefSchema, { freshDatabase: true })
          await page.goto('/clients')
          await page.locator('#open-new-client-btn').click()
          const dialog = page.getByRole('dialog', { name: 'New client' })
          await dialog.getByRole('button', { name: 'Close', exact: true }).click()
          await expect(page.getByRole('dialog')).toHaveCount(0)
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-020: Annuler closes without creating a record', async () => {
          await startServerWithSchema(frenchDialogFormRefSchema)
          await page.goto('/clients')
          await page.locator('#open-new-client-btn').click()
          const dialog = page.getByRole('dialog')
          await dialog.locator('[name="name"]').fill('Atelier Brunet')
          await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
          await expect(page.getByRole('dialog')).toHaveCount(0)
          const result = await executeQuery('SELECT name FROM subscribers')
          expect(result.rows).toHaveLength(0)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        const { opener } =
          await test.step('APP-PAGES-DIALOG-FORMREF-REGRESSION-5: a keyboard reader leaves a form dialog three ways and lands back on its opener', async () => {
            await startServerWithSchema(frenchDialogFormRefSchema, { freshDatabase: true })
            await page.goto('/clients')
            const opener = page.locator('#open-new-client-btn')

            return { opener }
          })

        await test.step('APP-PAGES-DIALOG-FORMREF-021: Enter on Annuler, Escape and Space on Fermer each close and return focus', async () => {
          for (const leave of ['Annuler', 'Escape', 'Fermer'] as const) {
            await opener.focus()
            await page.keyboard.press('Enter')
            const dialog = page.getByRole('dialog')
            await expect(dialog.locator('[name="name"]')).toBeVisible()
            if (leave === 'Escape') {
              await page.keyboard.press('Escape')
            } else {
              await dialog.getByRole('button', { name: leave, exact: true }).focus()
              await page.keyboard.press(leave === 'Annuler' ? 'Enter' : 'Space')
            }
            await expect(page.getByRole('dialog'), leave).toHaveCount(0)
            await expect(opener, leave).toBeFocused()
          }
        })
      }

      {
        await test.step('APP-PAGES-DIALOG-FORMREF-REGRESSION-6: a form dialog waits for its submission — APP-PAGES-DIALOG-FORMREF-023: Escape and the backdrop wait, Close and Cancel are disabled', async () => {
          await startServerWithSchema(dialogFormRefSchema, { freshDatabase: true })
          const submissions = await holdRequests(page, NEW_CLIENT_SUBMISSIONS)
          await page.goto('/clients')
          await page.locator('#open-new-client-btn').click()
          const dialog = page.getByRole('dialog', { name: 'New client' })
          await dialog.locator('[name="name"]').fill('Atelier Brunet')
          await dialog.locator('[name="email"]').fill('contact@atelier-brunet.example')
          const submit = dialog.locator('button[type="submit"]')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          const dismissed = await watchDismissal(page, '[role="dialog"]')
          await page.keyboard.press('Escape')
          expect(await dismissed()).toBe(false)
          await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()
          await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
          submissions.release()
          await expect(page.getByRole('dialog')).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-DIALOG-FORMREF-026: a page with three form dialogs carries the form runtime at most once, and weighs no more than a page with one form dialog plus the two extra forms own markup and config', async () => {
          await startServerWithSchema(notesPageSchema({ inDialogs: 1, outside: true }), {
            freshDatabase: true,
          })
          const one = await servedHtmlBytes(page, '/notes')
          await startServerWithSchema(notesPageSchema({ inDialogs: 3, outside: true }), {
            freshDatabase: true,
          })
          const three = await servedHtmlBytes(page, '/notes')
          for (const name of ['note-1', 'note-2', 'note-3']) expect(three.html).toContain(name)
          const copies = three.html.split(FORM_RUNTIME_SIGNATURE).length - 1
          expect(
            copies,
            'inline copies of the form runtime on a page of three form dialogs'
          ).toBeLessThanOrEqual(1)
          expect(
            three.bytes - one.bytes,
            `served HTML grew from ${one.bytes} to ${three.bytes} bytes for two more short forms`
          ).toBeLessThan(40_000)
        })

        await test.step('APP-PAGES-DIALOG-FORMREF-027: three form dialogs and a form outside them each post once to their own endpoint, and the outside form posts natively without JavaScript', async () => {
          // The three-dialog page the step above booted, nothing posted yet
          await startServerWithSchema(notesPageSchema({ inDialogs: 3, outside: true }), {
            reuseIfSame: true,
          })
          await expectEachNoteFormPostsToItsOwnEndpoint({ page, browser, executeQuery })
        })
      }
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-013: optional answers left empty in a referenced form create the row with those columns empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the pipeline page, one account on file, Camille signed in, and a
      // window tall enough for the whole form
      await startServerWithSchema(addDealDialogSchema)
      await executeQuery("INSERT INTO accounts (name) VALUES ('Harbor Studio')")
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })
      await page.setViewportSize(TALL_WINDOW)

      // WHEN (control): she adds a deal answering every question
      await page.goto('/deals')
      await page.locator('#open-new-deal-btn').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Deal').fill('Harbor renewal')
      await pickLabel(dialog.getByRole('combobox', { name: 'Account' }), 'Harbor Studio')
      await dialog.getByLabel('Seats').fill('12')
      await dialog.getByLabel('Value').fill('48500')
      await dialog.getByLabel('Probability').fill('60')
      await dialog.getByLabel('Expected close').fill('2026-11-30')
      await pickValue(dialog.getByRole('combobox', { name: 'Stage' }), 'Won')
      await dialog.getByLabel('Contact email').fill('ops@harbor.example')
      await dialog.locator('button[type="submit"]').click()

      // THEN (control): the answered deal is stored with every answer — the
      // form, the dialog and the submission endpoint all work
      await expect
        .poll(async () => (await executeQuery(READ_DEAL_ANSWERS('Harbor renewal'))).rows, {
          message: 'the fully answered deal must be created',
        })
        .toEqual([
          {
            account: 1,
            seats: 12,
            value: 48_500,
            probability: 60,
            close_date: '2026-11-30',
            stage: 'Won',
            contact_email: 'ops@harbor.example',
          },
        ])

      // WHEN: she adds a second deal answering only its name
      await page.goto('/deals')
      await page.locator('#open-new-deal-btn').click()
      await dialog.getByLabel('Deal').fill('Kestrel pilot')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the deal is created, and every question she left blank is stored
      // empty — not refused because an untouched control was posted as ""
      await expect
        .poll(async () => (await executeQuery(READ_DEAL_ANSWERS('Kestrel pilot'))).rows, {
          message: 'a deal answering only its name must be created with its other columns empty',
        })
        .toEqual([
          {
            account: null,
            seats: null,
            value: null,
            probability: null,
            close_date: null,
            stage: null,
            contact_email: null,
          },
        ])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-014: a submission the server refuses shows its error inside the dialog, on the field it refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a deal already on file for ops@harbor.example — the contact email
      // is unique on the deals table
      await startServerWithSchema(addDealDialogSchema)
      await executeQuery(
        "INSERT INTO deals (name, contact_email) VALUES ('Harbor renewal', 'ops@harbor.example')"
      )
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })
      await page.setViewportSize(TALL_WINDOW)

      // WHEN: she adds another deal with the same contact email
      await page.goto('/deals')
      await page.locator('#open-new-deal-btn').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Deal').fill('Harbor expansion')
      await dialog.getByLabel('Contact email').fill('ops@harbor.example')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the dialog stays open and says why, under the field it refused
      await expect(dialog).toBeVisible()
      const fieldError = dialog.locator('[data-field-error="contact_email"]')
      await expect(fieldError).toBeVisible()
      await expect(fieldError).not.toBeEmpty()

      // AND: nothing was written
      const rows = await executeQuery(
        "SELECT name FROM deals WHERE contact_email = 'ops@harbor.example'"
      )
      expect(rows.rows).toEqual([{ name: 'Harbor renewal' }])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-015: a status column in a referenced form is a select of its options, and left untouched stores nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the "Log a deal" dialog, whose Phase is a status column (Open, Closed)
      await startServerWithSchema(addDealDialogSchema)
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })

      // WHEN: Camille opens it
      await page.goto('/deals')
      await page.locator('#open-log-deal-btn').click()
      const dialog = page.getByRole('dialog')

      // THEN: Phase is a select offering nothing, Open and Closed
      expect((await optionsOf(choiceTrigger(dialog, 'phase'))).map((o) => o.value)).toEqual([
        '',
        'Open',
        'Closed',
      ])

      // WHEN: she saves a deal without choosing a phase
      await dialog.getByLabel('Deal').fill('Kestrel pilot')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the deal is stored, its phase empty
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT phase FROM deals WHERE name = 'Kestrel pilot'")).rows
        )
        .toEqual([{ phase: null }])
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-016: a dialog with its own title shows that title once and not the title of the form it wraps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dialog titled "New subscriber" wrapping the form titled
      // "Subscriber details"
      await startServerWithSchema(describedDialogFormRefSchema)

      // WHEN: the visitor opens it
      await page.goto('/subscribe')
      await page.locator('#open-new-subscriber-btn').click()
      const dialog = page.getByRole('dialog', { name: 'New subscriber' })
      await expect(dialog).toBeVisible()

      // THEN (control): the form's fields and its own description are there
      await expect(dialog.getByLabel('Email')).toBeVisible()
      await expect(dialog.locator('.form-description')).toContainText('weekly digest')

      // THEN: one heading, the dialog's — the form's title is not repeated under it
      await expect(dialog.getByRole('heading')).toHaveCount(1)
      await expect(dialog.getByRole('heading')).toHaveText('New subscriber')
      await expect(dialog.getByText('Subscriber details')).toHaveCount(0)

      // AND: the same form on its own page keeps its title
      await page.goto('/forms/new-subscriber')
      await expect(page.getByRole('heading', { name: 'Subscriber details' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-017: a dialog without a title takes the title of the form it wraps as its heading, once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dialog declaring no title, wrapping "Subscriber details"
      await startServerWithSchema(untitledDialogFormRefSchema)

      // WHEN: the visitor opens it
      await page.goto('/subscribe')
      await page.locator('#open-new-subscriber-btn').click()

      // THEN: the dialog is named by the form's title, which is its one heading
      const dialog = page.getByRole('dialog', { name: 'Subscriber details' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading')).toHaveCount(1)
      await expect(dialog.getByRole('heading')).toHaveText('Subscriber details')
      await expect(dialog.getByLabel('Email')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-018: a user column in a referenced form offers the accounts by name and stores the one chosen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: two accounts, Jonas and Camille; Camille signed in on the
      // "Assign a deal" dialog, whose Owner is a user column
      await startServerWithSchema(addDealDialogSchema)
      const jonas = await createAuthenticatedUser({
        email: 'jonas.weber@harbor.example',
        name: 'Jonas Weber',
      })
      await signOut()
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })

      // WHEN: she opens it
      await page.goto('/deals')
      await page.locator('#open-assign-deal-btn').click()
      const dialog = page.getByRole('dialog')
      const owner = dialog.getByRole('combobox', { name: 'Owner' })

      // THEN: the owner picker names both accounts
      const accounts = await realLabels(owner)
      expect(accounts).toContain('Jonas Weber')
      expect(accounts).toContain('Camille Roux')

      // WHEN: she assigns a deal to Jonas
      await dialog.getByLabel('Deal').fill('Harbor renewal')
      await pickLabel(owner, 'Jonas Weber')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the deal stores his account id
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT owner FROM deals WHERE name = 'Harbor renewal'")).rows
        )
        .toEqual([{ owner: jonas.user.id }])

      // WHEN: she logs a second deal and leaves the owner blank
      await page.goto('/deals')
      await page.locator('#open-assign-deal-btn').click()
      await dialog.getByLabel('Deal').fill('Kestrel pilot')
      await dialog.locator('button[type="submit"]').click()

      // THEN: it is stored with no owner, not refused
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT owner FROM deals WHERE name = 'Kestrel pilot'")).rows
        )
        .toEqual([{ owner: null }])
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // A form dialog's close button and Cancel (019–020)
  //
  // A `dialog` hosting a form draws a named close button in its header and a Cancel beside the
  // submit, both by default and labelled from the interpreter's dictionary, with no key to declare
  // (DEC-244 point 7b).
  // ───────────────────────────────────────────────────────────────────────────

  /** The new-client dialog on a French page, so the dictionary is observable. */
  const frenchDialogFormRefSchema = {
    ...dialogFormRefSchema,
    languages: {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
    },
    pages: [
      {
        ...dialogFormRefSchema.pages[0],
        meta: { lang: 'fr', title: 'Clients', description: 'Les clients du cabinet' },
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-FORMREF-019: a form dialog has a close button named from the dictionary, which closes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the new-client dialog on an English page
      await startServerWithSchema(dialogFormRefSchema)
      await page.goto('/clients')

      // WHEN: the reader opens it
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog', { name: 'New client' })
      await expect(dialog.locator('[name="name"]')).toBeVisible()

      // THEN: a close button is named "Close" — a screen reader does not hear "✕"
      const close = dialog.getByRole('button', { name: 'Close', exact: true })
      await expect(close).toHaveCount(1)

      // AND: it sits in the header, level with the title, above the first field
      const closeBox = await close.boundingBox()
      const titleBox = await dialog.getByText('New client', { exact: true }).first().boundingBox()
      const fieldBox = await dialog.locator('[name="name"]').boundingBox()
      expect(closeBox?.y ?? 0).toBeLessThan((titleBox?.y ?? 0) + (titleBox?.height ?? 0))
      expect((closeBox?.y ?? 0) + (closeBox?.height ?? 0)).toBeLessThan(fieldBox?.y ?? 0)

      // WHEN: the reader presses it
      await close.click()

      // THEN: the dialog closes
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-020: a form dialog offers Cancel beside the submit, which closes it without creating a record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the new-client dialog on a French page
      await startServerWithSchema(frenchDialogFormRefSchema)
      await page.goto('/clients')

      // WHEN: the reader opens it and fills the form
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('[name="name"]').fill('Atelier Brunet')
      await dialog.locator('[name="email"]').fill('contact@atelier-brunet.example')

      // THEN: the actions row holds "Annuler" beside the submit, to its left,
      // on the same line
      const cancel = dialog.getByRole('button', { name: 'Annuler', exact: true })
      const submit = dialog.locator('button[type="submit"]')
      await expect(cancel).toHaveCount(1)
      await expect(cancel).toHaveAttribute('type', 'button')
      const cancelBox = await cancel.boundingBox()
      const submitBox = await submit.boundingBox()
      expect((cancelBox?.x ?? 0) + (cancelBox?.width ?? 0)).toBeLessThanOrEqual(submitBox?.x ?? 0)
      expect(Math.abs((cancelBox?.y ?? 0) - (submitBox?.y ?? 0))).toBeLessThanOrEqual(4)

      // AND (dictionary): the close button is "Fermer" on this page
      await expect(dialog.getByRole('button', { name: 'Fermer', exact: true })).toHaveCount(1)

      // WHEN: the reader presses Annuler
      await cancel.click()

      // THEN: the dialog closes and nothing was created
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const result = await executeQuery('SELECT name FROM subscribers')
      expect(result.rows).toHaveLength(0)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Leaving a form dialog from the keyboard (021)
  //
  // 019 and 020 press the close button and Cancel with a pointer. From the keyboard, Enter on
  // Cancel, Escape, and Space on the named close button each close the dialog, and focus returns to
  // the button that opened it (DEC-247 point 13). A guard, so a later change to the dialog's
  // buttons cannot strand a keyboard reader inside it or drop their place on the page.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DIALOG-FORMREF-021: from the keyboard, Enter on Cancel, Escape and Space on the close button each close a form dialog and return focus to the button that opened it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the new-client dialog on a French page
      await startServerWithSchema(frenchDialogFormRefSchema)
      await page.goto('/clients')
      const opener = page.locator('#open-new-client-btn')

      /** Open the dialog from the keyboard and wait for its first field. */
      const openFromKeyboard = async () => {
        await opener.focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('dialog').locator('[name="name"]')).toBeVisible()
        return page.getByRole('dialog')
      }

      // WHEN: the reader fills a field, moves to Annuler and presses Enter
      let dialog = await openFromKeyboard()
      await dialog.locator('[name="name"]').fill('Atelier Brunet')
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).focus()
      await page.keyboard.press('Enter')

      // THEN: the dialog closes, nothing is created, and focus is back on the opener
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(opener).toBeFocused()
      expect((await executeQuery('SELECT name FROM subscribers')).rows).toHaveLength(0)

      // WHEN: the reader opens it again and presses Escape
      await openFromKeyboard()
      await page.keyboard.press('Escape')

      // THEN: it closes and focus is back on the opener
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(opener).toBeFocused()

      // WHEN: the reader opens it again, moves to the close button and presses Space
      dialog = await openFromKeyboard()
      await dialog.getByRole('button', { name: 'Fermer', exact: true }).focus()
      await page.keyboard.press('Space')

      // THEN: it closes and focus is back on the opener
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(opener).toBeFocused()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // The success toast survives the document POST (022)
  //
  // An edit form that declares a toast and no `navigate` submits as a document
  // POST (006): that is what lets it work before the page's script runs. The browser then lands on
  // a NEW page, so the toast the form declared is shown on the page the POST lands on — carried
  // once through the session as a flash, read and cleared by the next render, so a reload does not
  // repeat it.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DIALOG-FORMREF-022: an edit form with a success toast and no navigate shows the toast once on the page its POST lands on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact page whose dialog holds an edit form declaring
      // `onSuccess: { toast: { message: 'Contact saved' } }` and no navigate
      await startServerWithSchema(inlineEditFormDialogSchema)
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
      )
      await page.goto('/contacts/1')
      await expect(page.getByText('Contact saved', { exact: true })).toHaveCount(0)

      // WHEN: the user corrects the contact in the dialog and saves
      await page.locator('#open-edit-contact-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('[name="name"]').fill('Ada Lovelace')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the browser lands back on the contact (the POST of 006), the
      // record holds the correction — the control that the save happened...
      await expect(page).toHaveURL(/\/contacts\/1$/)
      await expect
        .poll(async () => (await executeQuery('SELECT name FROM contacts WHERE id = 1')).rows)
        .toEqual([{ name: 'Ada Lovelace' }])

      // ...and the toast the form declared is shown on that page
      await expect(page.getByText('Contact saved', { exact: true })).toBeVisible()

      // AND: it is shown once — a reload of the same page does not repeat it
      await page.reload()
      await expect(page.locator('#open-edit-contact-btn')).toBeVisible()
      await expect(page.getByText('Contact saved', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-023: while a form dialog is sending, Escape and the backdrop leave it open, and its Close and Cancel are disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the New client dialog, its submission held open
      await startServerWithSchema(dialogFormRefSchema)
      const submissions = await holdRequests(page, NEW_CLIENT_SUBMISSIONS)
      await page.goto('/clients')
      await page.locator('#open-new-client-btn').click()
      const dialog = page.getByRole('dialog', { name: 'New client' })
      await expect(dialog.locator('[name="name"]')).toBeVisible()

      // WHEN: the reader saves a client, then presses Escape while it is sending
      await dialog.locator('[name="name"]').fill('Atelier Brunet')
      await dialog.locator('[name="email"]').fill('contact@atelier-brunet.example')
      const submit = dialog.locator('button[type="submit"]')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.keyboard.press('Escape')

      // THEN: the dialog did not start to close
      expect(await dismissed()).toBe(false)

      // WHEN: the backdrop is clicked
      await page.locator('[data-overlay]').click({ position: { x: 10, y: 10 } })

      // THEN: it is still open, and its Close and Cancel are disabled while it sends
      expect(await dismissed()).toBe(false)
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()

      // WHEN: the client is saved
      submissions.release()

      // THEN: the saved form dialog closes itself, as it does after any save —
      // the reader's dismissals were held, the dialog's own close was not
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const result = await executeQuery(
        "SELECT name FROM subscribers WHERE name = 'Atelier Brunet'"
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  // ── The create dialog draws the design system's date picker and select ──
  //
  // In a create dialog a date is the date picker (a box typed in the page's date format, with a
  // calendar beside it) and a choice is the Select (a combobox opening a listbox of the options);
  // both still submit the stored value.

  test(
    'APP-PAGES-DIALOG-FORMREF-024: a create dialog draws a date column as the date picker and a choice column as the Select, never the browser controls, and stores what was picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the pipeline page and Camille signed in, the window tall enough
      // for the whole "Add deal" form
      await startServerWithSchema(addDealDialogSchema)
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })
      await page.setViewportSize(TALL_WINDOW)

      // WHEN: she opens "Add deal"
      await page.goto('/deals')
      await page.locator('#open-new-deal-btn').click()
      const dialog = page.getByRole('dialog', { name: 'New deal' })
      await expect(dialog.getByLabel('Deal')).toBeVisible()

      // THEN: neither the browser's date input nor its drop-down is drawn
      await expect(dialog.locator('input[type="date"]')).toHaveCount(0)
      await expect(dialog.locator('select')).toHaveCount(0)

      // AND: Expected close is the date picker — a box named after the field
      // and a calendar button beside it
      const close = dialog.getByRole('textbox', { name: 'Expected close' })
      await expect(close).toHaveAttribute('data-component-type', 'date-picker')

      // WHEN: she types the day in the page's format, then opens the calendar
      await close.fill('11/03/2026')
      await dialog.getByRole('button', { name: 'Pick a date' }).click()

      // THEN: the calendar opens on that month, the typed day chosen
      const calendar = page.getByRole('grid')
      await expect(calendar).toBeVisible()
      await expect(calendar.locator('button[data-day="2026-11-03"]')).toHaveAttribute(
        'data-selected-single',
        'true'
      )

      // WHEN: she picks the 30th from it
      await calendar.locator('button[data-day="2026-11-30"]').click()

      // THEN: the calendar closes and the box reads the picked day in the page's format
      await expect(calendar).toBeHidden()
      await expect(close).toHaveValue('11/30/2026')

      // AND: Stage is the Select — a combobox opening its options, the
      // stored value submitted under the field's name
      const stage = dialog.getByRole('combobox', { name: 'Stage' })
      await stage.click()
      const options = page.getByRole('listbox')
      await expect(options.getByRole('option', { name: 'Prospect' })).toBeVisible()
      await expect(options.getByRole('option', { name: 'Won' })).toBeVisible()
      await options.getByRole('option', { name: 'Won' }).click()
      await expect(stage).toHaveText(/Won/)

      // WHEN: she names the deal and adds it
      await dialog.getByLabel('Deal').fill('Harbor renewal')
      await dialog.locator('button[type="submit"]').click()

      // THEN: the deal is stored with the picked day and stage
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT close_date::text AS close_date, stage FROM deals WHERE name = 'Harbor renewal'"
              )
            ).rows,
          { message: 'the deal must store the picked day and stage' }
        )
        .toEqual([{ close_date: '2026-11-30', stage: 'Won' }])
    }
  )

  // ── The calendar of a field near the bottom of a dialog stays on screen ──
  //
  // In the "Add deal" dialog at 1280×800, the Expected close calendar has no room below its box.
  // The calendar flips above the box, or shifts, like the other popups do, so all of it can be read
  // and pressed.

  test(
    'APP-PAGES-DIALOG-FORMREF-025: the calendar of a date field near the bottom of a form dialog opens wholly inside a 1280×800 window, and its last week can be picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: the pipeline page in a 1280×800 window, and Camille signed in
      await startServerWithSchema(addDealDialogSchema)
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })
      const viewport = { width: 1280, height: 800 }
      await page.setViewportSize(viewport)

      // WHEN: she opens "Add deal" and brings Expected close into view
      await page.goto('/deals')
      await page.locator('#open-new-deal-btn').click()
      const dialog = page.getByRole('dialog', { name: 'New deal' })
      const close = dialog.getByRole('textbox', { name: 'Expected close' })
      await close.fill('11/03/2026')
      await close.scrollIntoViewIfNeeded()
      const box = await close.boundingBox()
      expect(box, 'the Expected close box is laid out').not.toBeNull()

      // AND: she opens its calendar
      await dialog.getByRole('button', { name: 'Pick a date' }).click()
      const calendar = page.getByRole('dialog', { name: 'Choose date' })
      await expect(calendar.getByRole('grid')).toBeVisible()
      const panel = await calendar.boundingBox()
      expect(panel, 'the calendar is laid out').not.toBeNull()

      // AND (precondition): below the box there is less room than the calendar
      // needs, so a calendar that only ever opens downward would overflow
      expect((box?.y ?? 0) + (box?.height ?? 0) + (panel?.height ?? 0)).toBeGreaterThan(
        viewport.height
      )

      // THEN: the whole calendar lies inside the window
      expect(panel?.y ?? -1).toBeGreaterThanOrEqual(0)
      expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(viewport.height)
      expect(panel?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((panel?.x ?? 0) + (panel?.width ?? 0)).toBeLessThanOrEqual(viewport.width)

      // AND: the month's last day can be picked, and is what the box then holds
      await calendar.locator('button[data-day="2026-11-30"]').click()
      await expect(calendar).toBeHidden()
      await expect(close).toHaveValue('11/30/2026')
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-026: a page with three form dialogs carries the form runtime at most once, and weighs no more than a page with one form dialog plus the two extra forms own markup and config',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a site-notes page with ONE note form in a dialog
      await startServerWithSchema(notesPageSchema({ inDialogs: 1, outside: true }))
      const one = await servedHtmlBytes(page, '/notes')

      // WHEN: the same page draws THREE note forms, each in its own dialog
      await startServerWithSchema(notesPageSchema({ inDialogs: 3, outside: true }), {
        freshDatabase: true,
      })
      const three = await servedHtmlBytes(page, '/notes')

      // THEN (control): the three forms' configs are all on the page, so the
      // weighing is of the page that holds them
      for (const name of ['note-1', 'note-2', 'note-3']) expect(three.html).toContain(name)

      // AND: the form runtime is carried at most once, not once per form
      const copies = three.html.split(FORM_RUNTIME_SIGNATURE).length - 1
      expect(
        copies,
        'inline copies of the form runtime on a page of three form dialogs'
      ).toBeLessThanOrEqual(1)

      // AND: two more forms add their own markup and config only (about 12 KB
      // each once escaped into their dialog's props), never another copy of
      // the runtime, which weighs about 90 KB escaped
      expect(
        three.bytes - one.bytes,
        `served HTML grew from ${one.bytes} to ${three.bytes} bytes for two more short forms`
      ).toBeLessThan(40_000)
    }
  )

  test(
    'APP-PAGES-DIALOG-FORMREF-027: on a page with three form dialogs and a form outside them, each form binds its own config and posts once to its own endpoint, and the outside form still posts natively without JavaScript',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the site-notes page with note-0 on the page and notes 1 to 3 in dialogs
      await startServerWithSchema(notesPageSchema({ inDialogs: 3, outside: true }))
      // WHEN: she saves the note on the page, then the notes of the second and
      // third dialogs, and a visitor with no scripts saves the page note again
      // THEN: each form posted once, through its runtime, to its own endpoint,
      // and the scriptless visitor's browser posted the page form itself
      await expectEachNoteFormPostsToItsOwnEndpoint({ page, browser, executeQuery })
    }
  )
})

// The embedded form posts with its surface in the query (`?surface=embed`), so match it too
const NEW_CLIENT_SUBMISSIONS = /\/api\/forms\/new-client\/submissions(\?|$)/
