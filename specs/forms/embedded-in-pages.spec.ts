/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countSubmissionsByFormName, expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Forms Embedded in Pages
 *
 * User Story: US-FORMS-EMBEDDED-IN-PAGES
 *
 * Covers the page form component with formRef: <name>: rendering, validation
 * cross-checks, mutual exclusion with inline modes, display-only overrides,
 * host-page access semantics, and shared submission path.
 *
 * Also the boundary between the two form surfaces: `formRef` is the only way
 * to add a record from inside an app page, so a page form that would create
 * one on its own — a `crud` create action, a wizard, field groups, conditional
 * or upload options on its fields, an in-place `inlinePrefill` — is refused
 * when the config is validated, naming its `forms[]` home. And the ledger rule
 * that goes with it: a submission made through an embed writes its table row
 * but no ledger row unless the form asks for one with
 * `submitTo.storeSubmission: true`, except on a form with a submission cap.
 */

/**
 * A small project tracker, the shape every boundary spec validates: a project
 * page that shows one record, and the tasks added from it.
 */
const trackerTables = [
  {
    id: 1,
    name: 'projects',
    fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 2,
    name: 'tasks',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text', required: true },
      { id: 2, name: 'kind', type: 'single-select', options: ['bug', 'chore'] },
      { id: 3, name: 'steps_to_reproduce', type: 'long-text' },
      { id: 4, name: 'brief', type: 'single-attachment' },
      { id: 5, name: 'screenshots', type: 'multiple-attachments' },
      {
        id: 6,
        name: 'project',
        type: 'relationship',
        relatedTable: 'projects',
        displayField: 'name',
      },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
]

/** The tracker with one page form on the project page. */
const trackerWithPageForm = (form: Record<string, unknown>) => ({
  name: 'project-tracker',
  tables: trackerTables,
  forms: [
    {
      id: 1,
      name: 'new-task',
      title: 'New task',
      submitTo: { table: 'tasks' },
      fields: [
        { kind: 'table-field', column: 'title', required: true },
        { kind: 'table-field', column: 'project' },
      ],
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [{ type: 'form', ...form }],
    },
  ],
})

/**
 * Validate `config` with the CLI and assert it is refused with every phrase in
 * `mustSay` — the removed key or shape AND where its job went.
 */
async function expectValidateRefuses(
  config: Record<string, unknown>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Validate `config` with the CLI and assert it is accepted (the positive control). */
async function expectValidateAccepts(config: Record<string, unknown>): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Fill the shared contact form's two fields and press its submit, in the browser. */
async function submitContactForm(page: Page, name: string, email: string): Promise<void> {
  await page.getByLabel(/^name/i).fill(name)
  await page.getByLabel(/^email/i).fill(email)
  await page.getByRole('button', { name: /submit/i }).click()
}

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

const sharedForm = {
  id: 1,
  name: 'contact',
  title: 'Contact Sales',
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
  ],
}

/**
 * A public idea box: a form that declares no `access`, writing to a table
 * whose grants name only `admin`, placed on the home page. The form is an
 * intake its author opened to everyone — `/forms/idees` serves it to a
 * signed-out visitor and its submission endpoint files her idea as the system
 * actor — so the home page offers her the same form.
 */
const publicIdeaBox = {
  name: 'embed-repro',
  tables: [
    {
      id: 1,
      name: 'ideas',
      fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'idees',
      title: 'Une idée ?',
      submitTo: { table: 'ideas' },
      fields: [
        { kind: 'table-field' as const, column: 'message', label: 'Ton idée', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'PAGE-HOME' },
        { type: 'form', formRef: 'idees', props: { headingLevel: 'h2' } },
      ],
    },
  ],
}

/**
 * An idea box a signed-in team reads and adds to, where only an admin may read
 * or write the triage note. The form lists the note, so the box offers it to
 * the admin; a viewer reads the table, may add an idea, and is never named the
 * note.
 */
const teamIdeaBox = {
  name: 'team-idea-box',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'ideas',
      fields: [
        { id: 1, name: 'message', type: 'long-text' as const, required: true },
        { id: 2, name: 'triage_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'viewer'],
        create: ['admin', 'viewer'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'triage_note', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'idees',
      title: 'Une idée ?',
      submitTo: { table: 'ideas' },
      fields: [
        { kind: 'table-field' as const, column: 'message', label: 'Ton idée', required: true },
        { kind: 'table-field' as const, column: 'triage_note', label: 'Note de tri' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'form', formRef: 'idees', props: { headingLevel: 'h2' } }],
    },
  ],
}

/**
 * A site-incident box a member reports into but may not list
 * (`APP-FORMS-342`): only an admin reads the incidents, so the table admits a
 * member no row, while her role may still create one. Her own field rules give
 * her the place (read and write), the account of what happened (write only:
 * she files it, she does not read it back) — and nothing of the triage note,
 * which only an admin reads or writes. The form lists all three.
 */
const incidentBox = {
  name: 'site-incident-box',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'incidents',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'account', type: 'long-text' as const },
        { id: 3, name: 'triage_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin', 'member'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'site', read: ['admin', 'member'], write: ['admin', 'member'] },
          { field: 'account', read: ['admin'], write: ['admin', 'member'] },
          { field: 'triage_note', read: ['admin'], write: ['admin'] },
        ],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'report-incident',
      title: 'Report an incident',
      submitTo: { table: 'incidents' },
      fields: [
        { kind: 'table-field' as const, column: 'site', label: 'Site', required: true },
        { kind: 'table-field' as const, column: 'account', label: 'What happened' },
        { kind: 'table-field' as const, column: 'triage_note', label: 'Triage note' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'form', formRef: 'report-incident', props: { headingLevel: 'h2' } }],
    },
  ],
}

/**
 * The same box, its form now asking for the triage note (`APP-FORMS-343`):
 * the note is required of whoever the form offers it to — an admin — and of
 * no reader it is never offered to.
 */
const incidentBoxTriageRequired = {
  ...incidentBox,
  name: 'site-incident-box-triage-required',
  forms: [
    {
      id: 1,
      name: 'report-incident',
      title: 'Report an incident',
      submitTo: { table: 'incidents' },
      fields: [
        { kind: 'table-field' as const, column: 'site', label: 'Site', required: true },
        { kind: 'table-field' as const, column: 'account', label: 'What happened' },
        {
          kind: 'table-field' as const,
          column: 'triage_note',
          label: 'Triage note',
          required: true,
        },
      ],
    },
  ],
}

// ── P9 + P8 shared schemas (referenced by both @spec and @regression) ───────

// P9 title/label: a bilingual app (default 'en') whose `contact` form title and
// submit label are `$t:` tokens, embedded on per-locale pages.
const embedI18nTitleSchema = {
  name: 'embed-i18n-title-app',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { contactTitle: 'Contact Sales', contactSubmit: 'Send' },
      fr: { contactTitle: 'Contactez-nous', contactSubmit: 'Envoyer' },
    },
  },
  forms: [
    {
      id: 1,
      name: 'contact',
      title: '$t:contactTitle',
      display: { submitLabel: '$t:contactSubmit' },
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
  pages: [
    {
      name: 'contact-en',
      path: '/en/contact',
      components: [{ type: 'form', formRef: 'contact' } as never],
    },
    {
      name: 'contact-fr',
      path: '/fr/contact',
      components: [{ type: 'form', formRef: 'contact' } as never],
    },
  ],
}

// P9 onSuccess: a bilingual app whose `contact` form declares an onSuccess
// successPage with `$t:` title/message resolved server-side into runtime config.
const embedI18nOnSuccessSchema = {
  name: 'embed-i18n-onsuccess-app',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { contactDone: 'Thanks!', contactDoneMsg: 'We will be in touch shortly.' },
      fr: { contactDone: 'Bien reçu', contactDoneMsg: 'Nous vous répondrons bientôt.' },
    },
  },
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
      onSuccess: {
        type: 'successPage' as const,
        title: '$t:contactDone',
        message: '$t:contactDoneMsg',
      },
    },
  ],
  pages: [
    {
      name: 'contact-en',
      path: '/en/contact',
      components: [{ type: 'form', formRef: 'contact' } as never],
    },
    {
      name: 'contact-fr',
      path: '/fr/contact',
      components: [{ type: 'form', formRef: 'contact' } as never],
    },
  ],
}

// P8 heading level: a page with its OWN hero <h1> plus an embedded formRef that
// opts into `props.headingLevel: 'h2'` so the form title is not a second <h1>.
const embedHeadingLevelSchema = {
  name: 'embed-heading-level-app',
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [sharedForm],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'Welcome' },
        { type: 'form', formRef: 'contact', props: { headingLevel: 'h2' } } as never,
      ],
    },
  ],
}

// P8 default: the same form via formRef with NO headingLevel. An embedded title
// defaults to <h2>: the <h1> belongs to the host page, and only a form on its own
// `/forms/<name>` page heads it with an <h1>.
const embedDefaultHeadingSchema = {
  name: 'embed-default-heading-app',
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [sharedForm],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'form', formRef: 'contact' } as never],
    },
  ],
}

// Embedded title size (APP-FORMS-238): a pricing page with its own hero <h1>
// and the contact form embedded as a section, its title demoted to <h3>.
const embedH3HeadingSchema = {
  name: 'embed-h3-heading-app',
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [sharedForm],
  pages: [
    {
      name: 'tarifs',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'Tarifs' },
        { type: 'form', formRef: 'contact', props: { headingLevel: 'h3' } } as never,
      ],
    },
  ],
}

/** The computed font size of one element, in pixels. */
async function fontSizeOf(locator: Locator): Promise<number> {
  return locator.evaluate((element) => parseFloat(window.getComputedStyle(element).fontSize))
}

// ── One <h1> per page: an embedded form title is a section heading ───────────
//
// An embedded title defaults to <h2> whatever the form's layout, `props.headingLevel`
// still decides when it is written, and a form on its own `/forms/<name>` page keeps
// its <h1>.

/** An admissions site: a classic, a multi-step and a one-question form, each placed under a page hero. */
const admissionsSite = {
  name: 'admissions-site',
  tables: [
    {
      id: 1,
      name: 'applications',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
        { id: 3, name: 'programme', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'brochure',
      title: 'Request the brochure',
      submitTo: { table: 'applications' },
      fields: [
        { kind: 'table-field' as const, column: 'full_name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
    {
      id: 2,
      name: 'apply',
      title: 'Apply for the MSc',
      submitTo: { table: 'applications' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'full_name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'programme' },
      ],
      steps: [
        { id: 'you', title: 'About you', fields: ['full_name', 'email'] },
        { id: 'programme', title: 'Your programme', fields: ['programme'] },
      ],
    },
    {
      id: 3,
      name: 'quiz',
      title: 'Which programme fits you?',
      submitTo: { table: 'applications' },
      layout: 'one-question' as const,
      fields: [
        { kind: 'table-field' as const, column: 'full_name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'brochure-page',
      path: '/brochure',
      meta: { lang: 'en-GB', title: 'Brochure', description: 'Get the brochure' },
      components: [
        { type: 'text', element: 'h1', content: 'Master of Science in Marketing' },
        { type: 'form', formRef: 'brochure' },
      ],
    },
    {
      name: 'apply-page',
      path: '/apply',
      meta: { lang: 'en-GB', title: 'Apply', description: 'Apply for the MSc' },
      components: [
        { type: 'text', element: 'h1', content: 'Admissions 2027' },
        { type: 'form', formRef: 'apply' },
      ],
    },
    {
      name: 'quiz-page',
      path: '/quiz',
      meta: { lang: 'en-GB', title: 'Quiz', description: 'Find your programme' },
      components: [
        { type: 'text', element: 'h1', content: 'Find your programme' },
        { type: 'form', formRef: 'quiz' },
      ],
    },
    {
      name: 'press-page',
      path: '/press',
      meta: { lang: 'en-GB', title: 'Press', description: 'Press enquiries' },
      components: [{ type: 'form', formRef: 'brochure', props: { headingLevel: 'h1' } }],
    },
  ],
}

/** The page keeps exactly one <h1>, its own, and heads the form with an <h2>. */
async function expectOneH1AndAFormH2(page: Page, path: string, hero: string, formTitle: string) {
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hero)
  await expect(page.getByRole('heading', { level: 2, name: formTitle })).toBeVisible()
}

test.describe('US-FORMS-EMBEDDED-IN-PAGES: Embedded Forms', () => {
  test(
    'APP-FORMS-078: page component { type: form, formRef } renders the top-level form inline',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A page that embeds the contact form via formRef
      await startServerWithSchema({
        name: 'embed-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [sharedForm],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'form',
                formRef: 'contact',
              } as never,
            ],
          },
        ],
      })

      // WHEN: We render the home page
      const r = await request.get('/')
      expect(r.status()).toBe(200)
      const html = await r.text()

      // THEN: The contact form fields render inline within the page
      expect(html).toContain('Contact Sales')
      expect(html).toMatch(/<input[^>]+name="name"/)
      expect(html).toMatch(/<input[^>]+name="email"/)
    }
  )

  test(
    'APP-FORMS-079: formRef referencing unknown name fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A page that references "ghost-form" which is not in app.forms[]
      // WHEN: The schema validator runs at server boot
      await expect(
        startServerWithSchema({
          name: 'unknown-formref-app',
          tables: [leadsTable],
          forms: [sharedForm],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'ghost-form',
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/home.*formRef.*ghost-form/)
    }
  )

  test(
    'APP-FORMS-080: formRef + dataSource on same component fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A page-form component with both formRef AND dataSource set
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'mut-excl-ds-app',
          tables: [leadsTable],
          forms: [sharedForm],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'contact',
                  dataSource: { table: 'leads' },
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/formRef.*mutually exclusive.*dataSource/)
    }
  )

  test(
    'APP-FORMS-081: formRef + inline fields[] fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A page-form component with both formRef AND inline fields[]
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'mut-excl-fields-app',
          tables: [leadsTable],
          forms: [sharedForm],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'contact',
                  fields: [{ field: 'name' }],
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/formRef.*mutually exclusive.*fields/)
    }
  )

  test(
    'APP-FORMS-082: fieldGroups on a page form is refused, even beside a formRef, and points at forms[].fieldGroups',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a project page whose formRef component carries field groups, which a
      // page form does not draw itself
      const config = trackerWithPageForm({
        formRef: 'new-task',
        fieldGroups: [{ label: 'Task', fields: ['title'] }],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the key and its forms[] home
      await expectValidateRefuses(config, [
        '`fieldGroups` has been removed',
        '`forms[].fieldGroups`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-083: formRef component honors only display-level overrides; other props warn',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A formRef component with both display overrides AND a layout override.
      // The display override (`props.variant`) is honored on the wrapping element,
      // while structural overrides like `responsive` (a separate concern from the
      // referenced form's own layout) flow through but do not change the embedded
      // form's structure — the form's fields/steps come from `forms[].fields`.
      await startServerWithSchema({
        name: 'display-overrides-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [sharedForm],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'form',
                formRef: 'contact',
                props: { variant: 'compact' },
                responsive: { mobile: { props: { className: 'stack' } } },
              } as never,
            ],
          },
        ],
      })

      // WHEN: Page renders
      const r = await request.get('/')
      expect(r.status()).toBe(200)
      const html = await r.text()

      // THEN: The compact variant marker is present
      expect(html).toMatch(/data-variant="compact"|class="[^"]*compact[^"]*"/)
    }
  )

  test(
    "APP-FORMS-084: host page's access rules apply to embedded form; standalone /forms/{name} unaffected",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app where /private requires auth and embeds the contact form
      // (built-in roles `admin`/`member` are always available — no custom roles
      //  needed; declaring them as custom would conflict with the built-ins.)
      await startServerWithSchema({
        name: 'access-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [leadsTable],
        forms: [sharedForm],
        pages: [
          {
            name: 'private',
            path: '/private',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: Anon visitor hits the private page
      const protectedPage = await request.get('/private')
      // THEN: Redirected/blocked (401 or 302 to /login)
      expect([302, 401]).toContain(protectedPage.status())

      // BUT: The standalone canonical route is still public
      const direct = await request.get('/forms/contact')
      expect(direct.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-085: a submission made through an embedded form writes its table row and no ledger row when the form does not ask for one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app whose home page embeds the contact form, which writes to
      // `leads` and says nothing about the submission ledger
      await startServerWithSchema({
        name: 'shared-submit-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [sharedForm],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: a visitor fills and submits the embedded form on the home page
      await page.goto('/')
      await submitContactForm(page, 'Ines Moreau', 'ines.moreau@example.com')

      // THEN: the row lands in the bound table, exactly once
      await expect
        .poll(async () => {
          const leads = await executeQuery(
            'SELECT count(*)::int AS n FROM leads WHERE email = $1',
            ['ines.moreau@example.com']
          )
          return (leads.rows[0] as { n: number }).n
        })
        .toBe(1)

      // AND: nothing lands in the submission ledger — an in-app submission is
      // not an intake for the Submissions inbox
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
    }
  )

  test(
    'APP-FORMS-165: an embedded formRef resolves its $t: title and submit label per the active URL locale of the host page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a bilingual app (default 'en') with a `contact` form whose title
      //        and submit label are `$t:` tokens, embedded via formRef on two
      //        per-locale pages. The `/:lang/` prefix on `/fr/contact` sets the
      //        host page's active language to `fr`.
      await startServerWithSchema(embedI18nTitleSchema)

      // WHEN: the French page renders (SSR)
      const fr = await (await request.get('/fr/contact')).text()

      // THEN: the embedded form's title + submit label resolve to French, and
      //       the default-locale English title does NOT leak through.
      expect(fr).toContain('Contactez-nous')
      expect(fr).toMatch(/Envoyer<\/button>/)
      // The RENDERED form title must be the French value, not the default-locale
      // English one, and the raw `$t:` token must not leak. (A blanket
      // `not.toContain('Contact Sales')` would fail on the page's
      // language-switcher config, which legitimately serializes the FULL
      // translation catalog — including the English value — for client-side
      // switching. Mirrors the standalone i18n spec, which asserts the raw token
      // is absent rather than the alternate-language value.)
      expect(fr).not.toMatch(/<h1[^>]*class="form-title"[^>]*>Contact Sales<\/h1>/)
      expect(fr).not.toContain('$t:contactTitle')

      // AND: the English page still resolves English (guard against regressing
      //      the default locale)
      const en = await (await request.get('/en/contact')).text()
      expect(en).toContain('Contact Sales')
      expect(en).toMatch(/Send<\/button>/)
    }
  )

  test(
    'APP-FORMS-166: an embedded formRef resolves onSuccess $t: strings server-side per the active locale into the runtime config',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a bilingual app whose embedded `contact` form declares an
      //        onSuccess successPage with `$t:` title/message. The embedded form
      //        mounts the client runtime, so its config is serialized server-side
      //        into a `<script data-form-config>` JSON block in the SSR HTML.
      //
      // The `$t:` tokens are resolved against the active locale BEFORE the config is
      // serialized (`buildFormRuntimeConfig` in
      // src/presentation/render/forms/form-runtime.tsx).
      await startServerWithSchema(embedI18nOnSuccessSchema)

      // WHEN: the French page renders (SSR)
      const fr = await (await request.get('/fr/contact')).text()

      // THEN: the serialized onSuccess strings are the French resolutions, and
      //       the raw `$t:` tokens never leak into the runtime config.
      expect(fr).toContain('Bien reçu')
      expect(fr).not.toContain('$t:contactDone')
      expect(fr).not.toContain('$t:contactDoneMsg')

      // AND: the English page resolves the English onSuccess strings
      const en = await (await request.get('/en/contact')).text()
      expect(en).toContain('Thanks!')
      expect(en).not.toContain('$t:contactDone')
    }
  )

  test(
    'APP-FORMS-167: props.headingLevel on the formRef component demotes the embedded form title heading (opt-in)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page with its OWN hero <h1> AND an embedded formRef that opts
      //        into `props.headingLevel: 'h2'` so the form title does not create
      //        a second <h1> on the page.
      await startServerWithSchema(embedHeadingLevelSchema)

      // WHEN: the page renders (SSR)
      const html = await (await request.get('/')).text()

      // THEN: the form title renders as <h2 class="form-title">, NOT an <h1>
      expect(html).toMatch(/<h2[^>]*class="form-title"[^>]*>Contact Sales<\/h2>/)
      expect(html).not.toMatch(/<h1[^>]*class="form-title"/)

      // AND: the page's only <h1> is the hero (exactly one <h1>)
      expect(html).toMatch(/<h1[^>]*>Welcome<\/h1>/)
      expect(html.match(/<h1[\s>]/g) ?? []).toHaveLength(1)

      // AND: the opt-in hint must NOT leak onto the wrapper <div> as a DOM attr
      expect(html).not.toContain('headingLevel')
      expect(html).not.toContain('headinglevel')
    }
  )

  test(
    'APP-FORMS-168: without props.headingLevel an embedded form title renders as an <h2>, never a second page <h1>',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page embedding the contact form via formRef with NO headingLevel
      await startServerWithSchema(embedDefaultHeadingSchema)

      // WHEN: the page renders (SSR)
      const html = await (await request.get('/')).text()

      // THEN: the form title is an <h2 class="form-title"> — a section of the
      // host page, not its top heading.
      expect(html).toMatch(/<h2[^>]*class="form-title"[^>]*>Contact Sales<\/h2>/)
      expect(html).not.toMatch(/<h1[^>]*class="form-title"/)

      // AND: the same form on its own page still heads it with an <h1>
      const standalone = await (await request.get('/forms/contact')).text()
      expect(standalone).toMatch(/<h1[^>]*class="form-title"[^>]*>Contact Sales<\/h1>/)
    }
  )

  test(
    'APP-FORMS-238: an embedded form title demoted to h3 renders smaller than the same form title on its standalone page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A product page with its own hero heading and, in a side column,
      // the contact form embedded with `props.headingLevel: 'h3'` — the form is
      // a section of the page, not the page
      await startServerWithSchema(embedH3HeadingSchema)

      // GIVEN: The same form's title on its standalone page, where it IS the
      // page heading and takes the display size
      await page.goto('/forms/contact')
      const standaloneTitle = page.locator('.form-title')
      await expect(standaloneTitle).toHaveText('Contact Sales')
      const standaloneSize = await fontSizeOf(standaloneTitle)

      // WHEN: A visitor opens the product page
      await page.goto('/')

      // THEN: The embedded title is the demoted h3 the author asked for
      // (POSITIVE CONTROL: the size below is measured on the right element)
      const embeddedTitle = page.locator('h3.form-title')
      await expect(embeddedTitle).toHaveText('Contact Sales')

      // AND: It renders smaller than the standalone page title — its size
      // follows its heading level, not the standalone page's display size
      const embeddedSize = await fontSizeOf(embeddedTitle)
      expect(embeddedSize).toBeLessThan(standaloneSize)

      // AND: It does not outsize the page's own hero heading
      const heroSize = await fontSizeOf(page.getByRole('heading', { level: 1, name: 'Tarifs' }))
      expect(embeddedSize).toBeLessThan(heroSize)
    }
  )

  // -- An embedded formRef gets the SAME client runtime as a standalone form: it
  // submits through the runtime and honors `onSuccess.redirect` (navigates to `url`).
  // APP-FORMS-085 above verifies that the submission lands in the ledger + table; this
  // one verifies the redirect. --

  test(
    "APP-FORMS-164: embedded formRef honors the form's onSuccess.redirect (navigates to url, not back to the host page)",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page embedding a formRef whose top-level form declares
      // onSuccess: { type: redirect, url: /done }, plus a /done landing page.
      await startServerWithSchema({
        name: 'embed-redirect-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'single-line-text' as const, required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-form',
            title: 'Lead Form',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
            onSuccess: { type: 'redirect', url: '/done' },
          },
        ],
        pages: [
          {
            name: 'capture',
            path: '/capture',
            components: [{ type: 'form', formRef: 'lead-form' } as never],
          },
          {
            name: 'done',
            path: '/done',
            components: [{ type: 'text', element: 'h1', content: 'Thank you' }],
          },
        ],
      })

      // WHEN: the user fills and submits the embedded form in the browser
      await page.goto('/capture')
      await page.getByLabel(/email/i).fill('lead@example.com')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the form's onSuccess.redirect is honored — the browser navigates
      // to /done (NOT a 303 back to /capture, the Referer).
      await expect(page).toHaveURL(/\/done$/, { timeout: 10_000 })
      await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // Two form surfaces, one job each. `formRef` is the only bridge that adds a
  // record from an app page, so the page form's own create slice is refused at
  // validation, each refusal naming its `forms[]` home. Each refused key gets its own
  // criterion so a refusal that loses its message names the key.
  // ──────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-262: a page form carrying a crud create action is refused and pointed at forms[] and formRef, while an edit form still validates',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: the project page adds a task with a form declared in place
      const createInPlace = trackerWithPageForm({
        dataSource: { table: 'tasks' },
        fields: [{ field: 'title' }],
        action: {
          type: 'crud',
          operation: 'create',
          table: 'tasks',
          onSuccess: { toast: { message: 'Task added', variant: 'success' } },
        },
      })

      // WHEN: the config is validated
      // THEN: it is refused, and the message says where adding a record lives
      await expectValidateRefuses(createInPlace, [
        'operation: create',
        '`forms[]`',
        '`submitTo.table`',
        '`formRef`',
      ])

      // AND (control): the same page editing its own record still validates —
      // `crud` stays on the page form for an update
      await expectValidateAccepts({
        ...trackerWithPageForm({
          dataSource: { table: 'projects', mode: 'single', param: 'id' },
          fields: [{ field: 'name' }],
          action: { type: 'crud', operation: 'update', table: 'projects' },
        }),
      })
    }
  )

  test(
    'APP-FORMS-263: a page form carrying a wizard is refused and pointed at a multi-step forms[] entry',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a page form that splits its fields into two wizard steps
      const config = trackerWithPageForm({
        formRef: 'new-task',
        wizard: {
          steps: [
            { label: 'What', fields: ['title'] },
            { label: 'Where', fields: ['project'] },
          ],
        },
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming `layout: multi-step` and `steps[]`
      await expectValidateRefuses(config, [
        '`wizard` has been removed',
        '`layout: multi-step` and `steps[]`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-264: visibleWhen on a page form field is refused and pointed at forms[].fields[].visibleWhen',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form that shows the reproduction steps only for a bug
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [
          { field: 'kind' },
          {
            field: 'steps_to_reproduce',
            visibleWhen: { field: 'kind', operator: 'eq', value: 'bug' },
          },
        ],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the same key on a forms[] field
      await expectValidateRefuses(config, [
        '`visibleWhen` has been removed',
        '`forms[].fields[].visibleWhen`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-265: requiredWhen on a page form field is refused and pointed at forms[].fields[].requiredWhen',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form that requires reproduction steps for a bug
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [
          { field: 'kind' },
          {
            field: 'steps_to_reproduce',
            requiredWhen: { field: 'kind', operator: 'eq', value: 'bug' },
          },
        ],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the same key on a forms[] field
      await expectValidateRefuses(config, [
        '`requiredWhen` has been removed',
        '`forms[].fields[].requiredWhen`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-266: disabledWhen on a page form field is refused and pointed at forms[].fields[].visibleWhen',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form that locks the title once the task is a chore
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [
          { field: 'kind' },
          { field: 'title', disabledWhen: { field: 'kind', operator: 'eq', value: 'chore' } },
        ],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the visibility rule of a forms[] field
      await expectValidateRefuses(config, [
        '`disabledWhen` has been removed',
        '`forms[].fields[].visibleWhen`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-267: accept on a page form field is refused and pointed at a forms[] attachment field',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form that narrows the brief upload to PDF files
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [{ field: 'brief', accept: '.pdf' }],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the attachment field of a forms[] entry
      await expectValidateRefuses(config, [
        '`accept` has been removed',
        '`forms[].fields[].accept`',
        '`formRef`',
      ])

      // AND (control): the same attachment column without the option still
      // validates — an edit form keeps drawing its default upload control
      await expectValidateAccepts(
        trackerWithPageForm({
          dataSource: { table: 'tasks', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'tasks' },
          fields: [{ field: 'brief' }],
        })
      )
    }
  )

  test(
    'APP-FORMS-268: dropZone on a page form field is refused and pointed at a forms[] attachment field',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form that asks for a drag-and-drop area on the screenshots
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [{ field: 'screenshots', dropZone: true }],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the attachment field of a forms[] entry
      await expectValidateRefuses(config, [
        '`dropZone` has been removed',
        '`forms[].fields[].dropZone`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-269: maxFiles on a page form field is refused and pointed at a forms[] attachment field',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an edit form capping the screenshots at three files
      const config = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [{ field: 'screenshots', maxFiles: 3 }],
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the attachment field of a forms[] entry
      await expectValidateRefuses(config, [
        '`maxFiles` has been removed',
        '`forms[].fields[].maxFiles`',
        '`formRef`',
      ])
    }
  )

  test(
    'APP-FORMS-270: inlinePrefill on a page form declared in place is refused, and still accepted on a formRef embed',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a page form with no formRef that prefills the parent project
      const inPlace = trackerWithPageForm({
        dataSource: { table: 'tasks', mode: 'single', param: 'id' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
        fields: [{ field: 'title' }, { field: 'project' }],
        inlinePrefill: { prefill: { project: '$parent.id' }, lockPrefill: true },
      })

      // WHEN: the config is validated
      // THEN: it is refused, saying inlinePrefill belongs to a formRef embed
      await expectValidateRefuses(inPlace, [
        '`inlinePrefill` applies only to a form placed with `formRef`',
        '`forms[]`',
      ])

      // AND (control): the same prefill on the component that places the
      // new-task form validates — that is how the embed receives $parent.id
      await expectValidateAccepts(
        trackerWithPageForm({
          formRef: 'new-task',
          inlinePrefill: { prefill: { project: '$parent.id' }, lockPrefill: true },
        })
      )
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // The submission ledger, read by surface. Omitted, `storeSubmission` stores
  // on the form's own route and not through an embed; `true` stores on both;
  // a capped form stores everywhere because the cap is counted in the ledger.
  // APP-FORMS-085 above is the embed-without-a-row criterion.
  // ──────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-271: a submission made through an embedded form lands in the ledger when the form sets storeSubmission: true',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact form asks for its embedded submissions to be stored
      // too, and the home page embeds it
      await startServerWithSchema({
        name: 'stored-embed-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [{ ...sharedForm, submitTo: { table: 'leads', storeSubmission: true } }],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: a visitor submits the embedded form on the home page
      await page.goto('/')
      await submitContactForm(page, 'Hugo Lambert', 'hugo.lambert@example.com')

      // THEN: the submission lands in the ledger, once, beside its table row
      await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'hugo.lambert@example.com',
      ])
      expect((leads.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    "APP-FORMS-272: a submission made on the form's own route still lands in the ledger when the form says nothing about it",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact form, which says nothing about the ledger, is both
      // embedded on the home page and served on its own route
      await startServerWithSchema({
        name: 'own-route-ledger-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [sharedForm],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: a visitor submits it on its own route, /forms/contact
      await page.goto('/forms/contact')
      await submitContactForm(page, 'Lea Garnier', 'lea.garnier@example.com')

      // THEN: the submission lands in the ledger and in the bound table
      await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'lea.garnier@example.com',
      ])
      expect((leads.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-273: an embedded form with a submission cap writes its ledger row on every embedded submission, and the cap counts it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: a beta waitlist capped at one place, saying nothing about the
      // ledger, embedded on the home page
      await startServerWithSchema({
        name: 'capped-embed-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [{ ...sharedForm, availability: { maxSubmissions: 1 } }],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: the one place is taken through the embedded form
      await page.goto('/')
      await submitContactForm(page, 'Noah Petit', 'noah.petit@example.com')

      // THEN: the embedded submission wrote its ledger row — the cap is
      // counted by reserving that row, so it is written whatever the surface
      await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)

      // AND: the cap counted it — the next submission is refused as over the limit
      const overCap = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Late', email: 'late@example.com' },
      })
      expect(overCap.status()).toBe(403)
      expect((await overCap.json()).error).toBe('submission limit reached')
    }
  )

  test(
    'APP-FORMS-274: an embedded submission that wrote no ledger row leaves $submission.id empty in its success message',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact form quotes the submission id in its success
      // message, and the home page embeds it without asking for the ledger
      await startServerWithSchema({
        name: 'embed-submission-id-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            ...sharedForm,
            onSuccess: {
              type: 'successPage',
              title: 'Thanks',
              message: 'Reference: [$submission.id]',
            },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
        ],
      })

      // WHEN: a visitor submits the embedded form
      await page.goto('/')
      await submitContactForm(page, 'Chloe Martin', 'chloe.martin@example.com')

      // THEN: the success message shows an empty reference — no ledger row,
      // so no id to quote, and never the literal token
      await expect(page.getByText('Reference: []')).toBeVisible()
      await expect(page.getByText('$submission.id')).toHaveCount(0)
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
    }
  )

  test(
    'APP-FORMS-295: a signed-out visitor is offered an embedded public form bound to a table she may not create in, exactly as its own page offers it, and her idea is filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: a public idea box (no `access`) writing to a table whose grants
      // name only `admin`, embedded on the home page
      await startServerWithSchema(publicIdeaBox as never)

      // AND (control): its own page serves the form to a signed-out visitor
      const own = await request.get('/forms/idees')
      expect(own.status()).toBe(200)
      expect(await own.text()).toContain('<form')

      // WHEN: a signed-out visitor opens the home page
      await page.goto('/')

      // THEN: the embed draws the form as its own page does — its title, its
      // field and its submit — not an empty container
      await expect(page.getByRole('heading', { level: 1, name: 'PAGE-HOME' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Une idée ?' })).toBeVisible()
      await expect(page.getByLabel('Ton idée')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible()

      // WHEN: she writes her idea and submits it from the home page
      await page.getByLabel('Ton idée').fill('Un composteur dans la cour')
      const submitted = page.waitForResponse(
        (r) => r.url().includes('/api/forms/idees/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the submission path accepts it, as it does from the form's own
      // page, and her idea is in the table
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery('SELECT message FROM ideas')
      expect(rows.rows).toEqual([{ message: 'Un composteur dans la cour' }])
    }
  )

  test(
    'APP-FORMS-296: an embedded form names a signed-in viewer no field she may neither read nor write, while an admin is offered it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: a team idea box whose triage note only an admin may read or
      // write, embedded on the home page
      await startServerWithSchema(teamIdeaBox as never)

      // AND (control): an admin is offered the idea and the triage note
      await createAuthenticatedAdmin({ email: 'ines@ideas.example', name: 'Ines' })
      await page.goto('/')
      await expect(page.getByLabel('Ton idée')).toBeVisible()
      await expect(page.getByLabel('Note de tri')).toBeVisible()

      // WHEN: Vera, a viewer the table lets read and add ideas, opens the page
      await createAuthenticatedViewer({ email: 'vera@ideas.example', name: 'Vera' })
      await page.goto('/')

      // THEN: she is offered the form and her idea field
      await expect(page.getByRole('heading', { level: 2, name: 'Une idée ?' })).toBeVisible()
      await expect(page.getByLabel('Ton idée')).toBeVisible()

      // AND: the page names the triage note nowhere — no input, no label, no
      // attribute, nothing in the markup her browser received
      await expect(page.getByLabel('Note de tri')).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain('triage_note')
      expect(html).not.toContain('Note de tri')
    }
  )

  test(
    'APP-FORMS-342: an embedded form on a table that admits a create-only reader no row offers her only the fields her role may read or write, names her no other, and still files her report',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the site-incident box, which only an admin lists, embedded on
      // the home page
      await startServerWithSchema(incidentBox as never)

      // AND (control): an admin is offered all three fields
      await createAuthenticatedAdmin({ email: 'ines@site-ops.example', name: 'Ines' })
      await page.goto('/')
      await expect(page.getByLabel('Triage note')).toBeVisible()

      // WHEN: Malik, a member the table admits no incident, opens the page
      await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })

      // AND (control): the records API answers him the incidents as a table
      // that does not exist
      expect((await request.get('/api/tables/incidents/records')).status()).toBe(404)
      await page.goto('/')

      // THEN: he is offered the form, the place he reads and writes, and the
      // account he writes without reading back
      await expect(
        page.getByRole('heading', { level: 2, name: 'Report an incident' })
      ).toBeVisible()
      await expect(page.getByLabel('Site')).toBeVisible()
      await expect(page.getByLabel('What happened')).toBeVisible()

      // AND: the page names the triage note nowhere — no input, no label, and
      // nothing in the markup or the form's payload his browser received
      await expect(page.getByLabel('Triage note')).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain('triage_note')
      expect(html).not.toContain('Triage note')

      // AND: the form's own page offers him the same fields and names him no other
      await page.goto('/forms/report-incident')
      await expect(page.getByLabel('What happened')).toBeVisible()
      await expect(page.getByLabel('Triage note')).toHaveCount(0)
      expect(await page.content()).not.toContain('triage_note')
      await page.goto('/')

      // WHEN: he reports the incident from the home page
      await page.getByLabel('Site').fill('Quai 4, Port-Saint-Louis')
      await page.getByLabel('What happened').fill('A forklift clipped the loading ramp at 06:40.')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/report-incident/submissions') &&
          r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: his report is filed, without a triage note
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery('SELECT site, account, triage_note FROM incidents')
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]).toMatchObject({
        site: 'Quai 4, Port-Saint-Louis',
        account: 'A forklift clipped the loading ramp at 06:40.',
      })
      expect(rows.rows[0].triage_note ?? '').toBe('')
    }
  )

  test(
    'APP-FORMS-343: a required field a reader is never offered does not stop her submission, and stays required of the reader it is offered to',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the site-incident box whose form requires the triage note,
      // embedded on the home page
      await startServerWithSchema(incidentBoxTriageRequired as never)

      // AND (control): Ines, an admin, is offered the triage note, and a
      // report she files without one is refused as missing it
      await createAuthenticatedAdmin({ email: 'ines@site-ops.example', name: 'Ines' })
      const withoutNote = await request.post('/api/forms/report-incident/submissions', {
        data: { site: 'Hangar 2, Fos-sur-Mer', account: 'A pallet fell from rack C.' },
      })
      expect(withoutNote.status()).toBe(400)
      expect(JSON.stringify(await withoutNote.json())).toMatch(/triage_note.*required/i)

      // WHEN: Malik, a member offered only the place and the account, opens
      // the home page and reports an incident
      await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })
      await page.goto('/')
      await expect(page.getByLabel('Triage note')).toHaveCount(0)
      await page.getByLabel('Site').fill('Quai 4, Port-Saint-Louis')
      await page.getByLabel('What happened').fill('A forklift clipped the loading ramp at 06:40.')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/report-incident/submissions') &&
          r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: his report is filed, though the form requires a note he was
      // never offered
      expect((await submitted).status()).toBe(201)

      // AND: the incidents hold his report alone — the admin's report without
      // a note was never filed
      const rows = await executeQuery('SELECT site, account, triage_note FROM incidents')
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]).toMatchObject({
        site: 'Quai 4, Port-Saint-Louis',
        account: 'A forklift clipped the loading ramp at 06:40.',
      })
      expect(rows.rows[0].triage_note ?? '').toBe('')
    }
  )

  test(
    'APP-FORMS-344: a value posted for a field the form does not offer its submitter is answered as a value for a field the form does not declare, and is stored nowhere',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the site-incident box, whose form offers Malik, a member, the
      // place and the account but not the triage note
      await startServerWithSchema(incidentBox as never)
      await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })

      // WHEN: he posts, by hand, a report carrying a triage note
      const withHiddenField = await request.post('/api/forms/report-incident/submissions', {
        data: {
          site: 'Quai 4, Port-Saint-Louis',
          account: 'A forklift clipped the loading ramp at 06:40.',
          triage_note: 'Closed: duplicate of last week',
        },
      })

      // AND: a report carrying, under a name the form does not declare, the same words
      const withUndeclaredField = await request.post('/api/forms/report-incident/submissions', {
        data: {
          site: 'Quai 5, Port-Saint-Louis',
          account: 'The same forklift scraped the second ramp at 07:10.',
          escalation: 'Closed: duplicate of last week',
        },
      })

      // THEN: the two posts are answered alike — same status, same shape
      expect(withUndeclaredField.status()).toBe(201)
      expect(withHiddenField.status()).toBe(withUndeclaredField.status())
      expect(Object.keys(await withHiddenField.json()).sort()).toEqual(
        Object.keys(await withUndeclaredField.json()).sort()
      )

      // AND: both reports are filed, and the triage note of neither holds the words
      const rows = await executeQuery('SELECT site, triage_note FROM incidents ORDER BY site')
      expect(rows.rows.map((row) => row.site)).toEqual([
        'Quai 4, Port-Saint-Louis',
        'Quai 5, Port-Saint-Louis',
      ])
      expect(rows.rows.map((row) => row.triage_note ?? '')).toEqual(['', ''])

      // AND: the submission ledger, which records both reports, holds the
      // words nowhere either
      const ledger = await executeQuery(
        `SELECT * FROM system.form_submissions WHERE form_name = 'report-incident'`
      )
      expect(ledger.rows).toHaveLength(2)
      expect(JSON.stringify(ledger.rows)).toContain('Quai 4, Port-Saint-Louis')
      expect(JSON.stringify(ledger.rows)).not.toContain('duplicate of last week')
    }
  )

  test(
    'APP-FORMS-EMBEDDED-IN-PAGES-REGRESSION: formRef render and submit',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, page }) => {
      test.setTimeout(120_000)

      // Covers: APP-FORMS-078 to APP-FORMS-084, APP-FORMS-144, APP-FORMS-155,
      //         APP-FORMS-164 to APP-FORMS-167 and APP-FORMS-238. The defaults,
      //         boundary and ledger stories, and the reader, heading and width
      //         stories, are the two regressions split off below it.

      // The i18n/heading-level steps re-boot with different table shapes, so the
      // public schema is reset between surfaces (mirrors the publishing
      // regression) to avoid a prior surface's `leads` shape leaking forward.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
        ])
      }

      await test.step('APP-FORMS-078 + APP-FORMS-083: Boot a page that embeds the contact form with a display-level override', async () => {
        await startServerWithSchema({
          name: 'embed-regression',
          tables: [
            {
              ...leadsTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [sharedForm],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'contact',
                  props: { variant: 'compact' },
                  responsive: { mobile: { props: { className: 'stack' } } },
                } as never,
              ],
            },
          ],
        })
        const booted = await request.get('/')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-078: the page component renders the referenced form inline', async () => {
        const r = await request.get('/')
        expect(r.status()).toBe(200)
        const html = await r.text()
        expect(html).toContain('Contact Sales')
      })

      await test.step('APP-FORMS-083: the display-level variant override reaches the rendered wrapper', async () => {
        const html = await (await request.get('/')).text()
        expect(html).toMatch(/data-variant="compact"|class="[^"]*compact[^"]*"/)
      })

      await test.step('APP-FORMS-165: embedded formRef localizes $t: title/submit label per host-page locale', async () => {
        await resetPublicSchema()
        await startServerWithSchema(embedI18nTitleSchema)
        const fr = await (await request.get('/fr/contact')).text()
        expect(fr).toContain('Contactez-nous')
        expect(fr).toMatch(/Envoyer<\/button>/)
        expect(fr).not.toMatch(/<h1[^>]*class="form-title"[^>]*>Contact Sales<\/h1>/)
        const en = await (await request.get('/en/contact')).text()
        expect(en).toContain('Contact Sales')
        expect(en).toMatch(/Send<\/button>/)
      })

      await test.step('APP-FORMS-166: embedded formRef resolves onSuccess $t: server-side into runtime config', async () => {
        await resetPublicSchema()
        await startServerWithSchema(embedI18nOnSuccessSchema)
        const fr = await (await request.get('/fr/contact')).text()
        expect(fr).toContain('Bien reçu')
        expect(fr).not.toContain('$t:contactDone')
        const en = await (await request.get('/en/contact')).text()
        expect(en).toContain('Thanks!')
      })

      await test.step('APP-FORMS-167: props.headingLevel demotes the embedded form title heading', async () => {
        await resetPublicSchema()
        await startServerWithSchema(embedHeadingLevelSchema)
        const html = await (await request.get('/')).text()
        expect(html).toMatch(/<h2[^>]*class="form-title"[^>]*>Contact Sales<\/h2>/)
        expect(html).not.toMatch(/<h1[^>]*class="form-title"/)
        expect(html.match(/<h1[\s>]/g) ?? []).toHaveLength(1)
        expect(html).not.toContain('headingLevel')
      })

      await test.step('APP-FORMS-155: embedded formRef resolves $query prefill against the host page URL', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'embed-query-prefill-regression-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'lead',
              title: 'Lead',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field' as const, column: 'email', required: true },
                { kind: 'standalone' as const, name: 'campaign', inputType: 'short-text' as const },
              ],
              prefill: { campaign: '$query.campaign' },
            },
          ],
          pages: [
            {
              name: 'lp',
              path: '/lp',
              components: [{ type: 'form', formRef: 'lead' } as never],
            },
          ],
        })
        const present = await (await request.get('/lp?campaign=spring-2026')).text()
        expect(present).toContain('value="spring-2026"')
        const absent = await (await request.get('/lp')).text()
        expect(absent).not.toContain('$query.campaign')
      })

      await test.step("APP-FORMS-084: the host page's access rule gates the embedded form while /forms/{name} stays public", async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'embed-access-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [leadsTable],
          forms: [sharedForm],
          pages: [
            {
              name: 'private',
              path: '/private',
              access: { require: 'authenticated', redirectTo: '/login' },
              components: [{ type: 'form', formRef: 'contact' } as never],
            },
          ],
        })
        const gated = await request.get('/private')
        expect([302, 401]).toContain(gated.status())
        const direct = await request.get('/forms/contact')
        expect(direct.status()).toBe(200)
      })

      await test.step('APP-FORMS-079: a formRef naming a form that does not exist is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'embed-regression-unknown-formref',
            tables: [leadsTable],
            forms: [sharedForm],
            pages: [
              {
                name: 'home',
                path: '/',
                components: [{ type: 'form', formRef: 'ghost-form' } as never],
              },
            ],
          })
        ).rejects.toThrow(/home.*formRef.*ghost-form/)
      })

      await test.step('APP-FORMS-080: formRef and dataSource on the same component are rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'embed-regression-mut-excl-ds',
            tables: [leadsTable],
            forms: [sharedForm],
            pages: [
              {
                name: 'home',
                path: '/',
                components: [
                  { type: 'form', formRef: 'contact', dataSource: { table: 'leads' } } as never,
                ],
              },
            ],
          })
        ).rejects.toThrow(/formRef.*mutually exclusive.*dataSource/)
      })

      await test.step('APP-FORMS-081: formRef and an inline fields[] on the same component are rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'embed-regression-mut-excl-fields',
            tables: [leadsTable],
            forms: [sharedForm],
            pages: [
              {
                name: 'home',
                path: '/',
                components: [
                  { type: 'form', formRef: 'contact', fields: [{ field: 'name' }] } as never,
                ],
              },
            ],
          })
        ).rejects.toThrow(/formRef.*mutually exclusive.*fields/)
      })

      await test.step('APP-FORMS-082: fieldGroups on a page form is refused, even beside a formRef, and points at forms[].fieldGroups', async () => {
        await expectValidateRefuses(
          trackerWithPageForm({
            formRef: 'new-task',
            fieldGroups: [{ label: 'Task', fields: ['title'] }],
          }),
          ['`fieldGroups` has been removed', '`forms[].fieldGroups`', '`formRef`']
        )
      })

      // ── Story 1: embedded formRef honors onSuccess.redirect

      {
        await test.step('APP-FORMS-EMBEDDED-REDIRECT-REGRESSION: embedded formRef honors onSuccess.redirect', async () => {
          await startServerWithSchema(
            {
              name: 'embed-redirect-regression-app',
              tables: [
                {
                  id: 1,
                  name: 'leads',
                  fields: [
                    { id: 1, name: 'email', type: 'single-line-text' as const, required: true },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'lead-form',
                  title: 'Lead Form',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
                  onSuccess: { type: 'redirect', url: '/done' },
                },
              ],
              pages: [
                {
                  name: 'capture',
                  path: '/capture',
                  components: [{ type: 'form', formRef: 'lead-form' } as never],
                },
                {
                  name: 'done',
                  path: '/done',
                  components: [{ type: 'text', element: 'h1', content: 'Thank you' }],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step("APP-FORMS-164: embedded formRef honors the form's onSuccess.redirect", async () => {
          await page.goto('/capture')
          await page.getByLabel(/email/i).fill('lead@example.com')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(page).toHaveURL(/\/done$/, { timeout: 10_000 })
          await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
        })

        await test.step('APP-FORMS-144: embedded form resolves onSuccess.redirect.url $t: per host-page locale', async () => {
          await startServerWithSchema({
            name: 'embed-redirect-i18n-regression-app',
            tables: [
              {
                id: 1,
                name: 'leads',
                fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              ],
              translations: {
                en: { contactRedirect: '/en/merci' },
                fr: { contactRedirect: '/fr/merci' },
              },
            },
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
                onSuccess: {
                  type: 'redirect',
                  url: '$t:contactRedirect',
                } as never,
              },
            ],
            pages: [
              {
                name: 'contact-fr',
                path: '/fr/contact',
                components: [{ type: 'form', formRef: 'contact' } as never],
              },
              {
                name: 'merci-fr',
                path: '/fr/merci',
                components: [{ type: 'text', element: 'h1', content: 'Merci FR' }],
              },
            ],
          })
          await page.goto('/fr/contact')
          await page.getByLabel(/email/i).fill('lead@example.com')
          await page.getByRole('button', { name: /submit|send|envoyer/i }).click()
          await expect(page).toHaveURL(/\/fr\/merci$/, { timeout: 10_000 })
        })
      }

      // ── Story 2: an embedded form title scales with its heading level

      {
        await test.step('APP-FORMS-EMBEDDED-TITLE-SIZE-REGRESSION: an embedded form title scales with its heading level', async () => {
          await startServerWithSchema(embedH3HeadingSchema, { freshDatabase: true })
        })

        await test.step('APP-FORMS-238: an embedded h3 form title renders smaller than the standalone page title', async () => {
          await page.goto('/forms/contact')
          const standaloneSize = await fontSizeOf(page.locator('.form-title'))
          await page.goto('/')
          const embeddedTitle = page.locator('h3.form-title')
          await expect(embeddedTitle).toHaveText('Contact Sales')
          expect(await fontSizeOf(embeddedTitle)).toBeLessThan(standaloneSize)
        })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 91s — one regression of 30 boots ran 55-91 s alone and 2.0 min under file load against 120 s; the defaults, boundary and ledger stories are split off so each of the three finishes inside a third of its timeout
  test(
    'APP-FORMS-EMBEDDED-DEFAULTS-LEDGER-REGRESSION: an embedded form starts from its own defaults, refuses to write on its own and stores what its home decides',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, page }) => {
      test.setTimeout(120_000)

      // ── Story 3: an embedded form starts from its own defaults, and an inline prefill overrides only what it names

      {
        const expectSubmittedAsItStands = async (): Promise<void> => {
          const submitted = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/voice-note/submissions') &&
              r.request().method() === 'POST'
          )
          await page.locator('button[type="submit"]').click()
          expect((await submitted).status()).toBe(201)
        }

        await test.step('APP-FORMS-EMBEDDED-DEFAULTS-REGRESSION: an embedded form starts from its own defaults, and an inline prefill overrides only what it names — APP-FORMS-240: an embedded form with no inlinePrefill starts from its own field defaults', async () => {
          await startServerWithSchema(contactPageEmbedding('embed-defaults-regression-plain', {}), {
            freshDatabase: true,
          })
          await executeQuery("INSERT INTO crm_contacts (id, full_name) VALUES (4, 'Marie Curie')")
          await page.goto('/contacts/4')
          await expect(page.locator('input[name="title"]')).toHaveValue('Voice note')
          await expectSubmittedAsItStands()
          const rows = await executeQuery('SELECT title, kind FROM crm_notes')
          expect(rows.rows).toEqual([{ title: 'Voice note', kind: 'Voice note' }])
        })

        await test.step('APP-FORMS-239: an embedded form with an inlinePrefill still starts from its own field defaults', async () => {
          await startServerWithSchema(
            contactPageEmbedding('embed-defaults-regression-prefill', {
              inlinePrefill: { prefill: { contact: '$parent.id' }, lockPrefill: true },
            })
          )
          // The re-boot keeps this test's database: Marie is still there, and the
          // previous step's note is cleared so this step reads only its own.
          await executeQuery('DELETE FROM crm_notes')
          await page.goto('/contacts/4')
          await expect(page.locator('input[name="title"]')).toHaveValue('Voice note')
          await expectSubmittedAsItStands()
          const rows = await executeQuery('SELECT title, kind, contact FROM crm_notes')
          expect(rows.rows.map((row) => [row.title, row.kind, String(row.contact)])).toEqual([
            ['Voice note', 'Voice note', '4'],
          ])
        })

        await test.step('APP-FORMS-241: an inlinePrefill wins over a field default only on the keys it names', async () => {
          await startServerWithSchema(
            contactPageEmbedding('embed-defaults-regression-precedence', {
              inlinePrefill: {
                prefill: { contact: '$parent.id', title: 'Phone call' },
                lockPrefill: true,
              },
            })
          )
          // The re-boot keeps this test's database: Marie is still there, and the
          // previous step's note is cleared so this step reads only its own.
          await executeQuery('DELETE FROM crm_notes')
          await page.goto('/contacts/4')
          await expectSubmittedAsItStands()
          const rows = await executeQuery('SELECT title, kind FROM crm_notes')
          expect(rows.rows).toEqual([{ title: 'Phone call', kind: 'Voice note' }])
        })

        await test.step('APP-FORMS-363: an inlinePrefill naming a hidden field with a defaultValue stores the inline value, and the form on its own page still stores the default', async () => {
          await startServerWithSchema(
            contactPageEmbedding('embed-defaults-regression-hidden', {
              inlinePrefill: { prefill: { contact: '$parent.id', kind: 'Phone call' } },
            })
          )
          // The re-boot keeps this test's database: Marie is still there, and the
          // previous step's note is cleared so this step reads only its own.
          await executeQuery('DELETE FROM crm_notes')
          await page.goto('/contacts/4')
          await expect(page.locator('input[name="kind"][type="hidden"]')).toHaveValue('Phone call')
          await expectSubmittedAsItStands()
          const fromContactPage = await executeQuery('SELECT kind, contact FROM crm_notes')
          expect(fromContactPage.rows.map((row) => [row.kind, String(row.contact)])).toEqual([
            ['Phone call', '4'],
          ])
          await page.goto('/forms/voice-note')
          await expectSubmittedAsItStands()
          const all = await executeQuery('SELECT kind FROM crm_notes ORDER BY id')
          expect(all.rows).toEqual([{ kind: 'Phone call' }, { kind: 'Voice note' }])
        })
      }

      // ── Story: the page form never creates a record — formRef is the bridge

      {
        await test.step('APP-FORMS-EMBEDDED-BOUNDARY-REGRESSION: a page form that would add a record on its own is refused, each refusal naming its forms[] home — APP-FORMS-262: a crud create action is refused while an edit form validates', async () => {
          await expectValidateRefuses(
            trackerWithPageForm({
              dataSource: { table: 'tasks' },
              fields: [{ field: 'title' }],
              action: { type: 'crud', operation: 'create', table: 'tasks' },
            }),
            ['operation: create', '`forms[]`', '`submitTo.table`', '`formRef`']
          )
          await expectValidateAccepts(
            trackerWithPageForm({
              dataSource: { table: 'projects', mode: 'single', param: 'id' },
              fields: [{ field: 'name' }],
              action: { type: 'crud', operation: 'update', table: 'projects' },
            })
          )
        })

        await test.step('APP-FORMS-263: a wizard is refused and pointed at a multi-step forms[] entry', async () => {
          await expectValidateRefuses(
            trackerWithPageForm({
              formRef: 'new-task',
              wizard: { steps: [{ label: 'What', fields: ['title'] }] },
            }),
            ['`wizard` has been removed', '`layout: multi-step` and `steps[]`']
          )
        })

        const editTask = (fields: readonly Record<string, unknown>[]) =>
          trackerWithPageForm({
            dataSource: { table: 'tasks', mode: 'single', param: 'id' },
            action: { type: 'crud', operation: 'update', table: 'tasks' },
            fields,
          })
        const bugOnly = { field: 'kind', operator: 'eq', value: 'bug' }

        await test.step('APP-FORMS-264: visibleWhen on a page form field is refused', async () => {
          await expectValidateRefuses(
            editTask([{ field: 'kind' }, { field: 'steps_to_reproduce', visibleWhen: bugOnly }]),
            ['`visibleWhen` has been removed', '`forms[].fields[].visibleWhen`']
          )
        })

        await test.step('APP-FORMS-265: requiredWhen on a page form field is refused', async () => {
          await expectValidateRefuses(
            editTask([{ field: 'kind' }, { field: 'steps_to_reproduce', requiredWhen: bugOnly }]),
            ['`requiredWhen` has been removed', '`forms[].fields[].requiredWhen`']
          )
        })

        await test.step('APP-FORMS-266: disabledWhen on a page form field is refused', async () => {
          await expectValidateRefuses(
            editTask([{ field: 'kind' }, { field: 'title', disabledWhen: bugOnly }]),
            ['`disabledWhen` has been removed', '`forms[].fields[].visibleWhen`']
          )
        })

        await test.step('APP-FORMS-267: accept on a page form field is refused; the bare attachment column still validates', async () => {
          await expectValidateRefuses(editTask([{ field: 'brief', accept: '.pdf' }]), [
            '`accept` has been removed',
            '`forms[].fields[].accept`',
          ])
          await expectValidateAccepts(editTask([{ field: 'brief' }]))
        })

        await test.step('APP-FORMS-268: dropZone on a page form field is refused', async () => {
          await expectValidateRefuses(editTask([{ field: 'screenshots', dropZone: true }]), [
            '`dropZone` has been removed',
            '`forms[].fields[].dropZone`',
          ])
        })

        await test.step('APP-FORMS-269: maxFiles on a page form field is refused', async () => {
          await expectValidateRefuses(editTask([{ field: 'screenshots', maxFiles: 3 }]), [
            '`maxFiles` has been removed',
            '`forms[].fields[].maxFiles`',
          ])
        })

        await test.step('APP-FORMS-270: inlinePrefill is refused in place and accepted on a formRef embed', async () => {
          const prefill = { prefill: { project: '$parent.id' }, lockPrefill: true }
          await expectValidateRefuses(
            trackerWithPageForm({
              dataSource: { table: 'tasks', mode: 'single', param: 'id' },
              action: { type: 'crud', operation: 'update', table: 'tasks' },
              fields: [{ field: 'title' }],
              inlinePrefill: prefill,
            }),
            ['`inlinePrefill` applies only to a form placed with `formRef`']
          )
          await expectValidateAccepts(
            trackerWithPageForm({ formRef: 'new-task', inlinePrefill: prefill })
          )
        })
      }

      // ── Story: the submission ledger, read by surface

      {
        const embeddingHome = (name: string, form: Record<string, unknown>) => ({
          name,
          tables: [
            {
              ...leadsTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
          forms: [form as never],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'form', formRef: 'contact' } as never],
            },
          ],
        })

        await test.step('APP-FORMS-EMBEDDED-LEDGER-REGRESSION: what reaches the ledger depends on where the form was submitted — APP-FORMS-271: an embedded form with storeSubmission: true stores its submission', async () => {
          await startServerWithSchema(
            embeddingHome('ledger-regression-stored', {
              ...sharedForm,
              submitTo: { table: 'leads', storeSubmission: true },
            }),
            { freshDatabase: true }
          )
          await page.goto('/')
          await submitContactForm(page, 'Hugo Lambert', 'hugo.lambert@example.com')
          await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
        })

        await test.step("APP-FORMS-272: a submission on the form's own route stores by default", async () => {
          await startServerWithSchema(embeddingHome('ledger-regression-own-route', sharedForm), {
            freshDatabase: true,
          })
          await page.goto('/forms/contact')
          await submitContactForm(page, 'Lea Garnier', 'lea.garnier@example.com')
          await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
        })

        await test.step('APP-FORMS-273: a capped form stores its embedded submission and the cap counts it', async () => {
          await startServerWithSchema(
            embeddingHome('ledger-regression-capped', {
              ...sharedForm,
              availability: { maxSubmissions: 1 },
            }),
            { freshDatabase: true }
          )
          await page.goto('/')
          await submitContactForm(page, 'Noah Petit', 'noah.petit@example.com')
          await expect.poll(() => countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
          const overCap = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Late', email: 'late@example.com' },
          })
          expect(overCap.status()).toBe(403)
        })

        await test.step('APP-FORMS-085: an embedded submission writes its table row and no ledger row', async () => {
          await startServerWithSchema(embeddingHome('ledger-regression-embedded', sharedForm), {
            freshDatabase: true,
          })
          await page.goto('/')
          await submitContactForm(page, 'Ines Moreau', 'ines.moreau@example.com')
          await expect
            .poll(async () => {
              const leads = await executeQuery(
                'SELECT count(*)::int AS n FROM leads WHERE email = $1',
                ['ines.moreau@example.com']
              )
              return (leads.rows[0] as { n: number }).n
            })
            .toBe(1)
          expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
        })

        await test.step('APP-FORMS-274: no ledger row leaves $submission.id empty in the success message', async () => {
          await startServerWithSchema(
            embeddingHome('ledger-regression-submission-id', {
              ...sharedForm,
              onSuccess: {
                type: 'successPage',
                title: 'Thanks',
                message: 'Reference: [$submission.id]',
              },
            }),
            { freshDatabase: true }
          )
          await page.goto('/')
          await submitContactForm(page, 'Chloe Martin', 'chloe.martin@example.com')
          await expect(page.getByText('Reference: []')).toBeVisible()
        })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 91s — one regression of 30 boots ran 55-91 s alone and 2.0 min under file load against 120 s; the reader, public idea box, heading and width stories are split off so each of the three finishes inside a third of its timeout
  test(
    'APP-FORMS-EMBEDDED-READER-HEADING-REGRESSION: an embedded form offers each reader what she may see, and titles and lays itself out where it is placed',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      test.setTimeout(120_000)

      // ── Story: an embed names its reader no field she may neither read nor write
      {
        await test.step('APP-FORMS-EMBEDDED-READER-REGRESSION: an embedded form offers each reader only what she may see — APP-FORMS-296: a viewer is not named the triage note an admin is offered', async () => {
          await startServerWithSchema(teamIdeaBox as never, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'ines@ideas.example', name: 'Ines' })
          await page.goto('/')
          await expect(page.getByLabel('Note de tri')).toBeVisible()
          await createAuthenticatedViewer({ email: 'vera@ideas.example', name: 'Vera' })
          await page.goto('/')
          await expect(page.getByLabel('Ton idée')).toBeVisible()
          await expect(page.getByLabel('Note de tri')).toHaveCount(0)
          expect(await page.content()).not.toContain('triage_note')
          // The form's own page names her the note no more than the embed does
          await page.goto('/forms/idees')
          await expect(page.getByLabel('Ton idée')).toBeVisible()
          expect(await page.content()).not.toContain('triage_note')
        })

        await test.step('APP-FORMS-342: a create-only member the incidents admit no row is offered, embedded and on the form page, only the fields she may read or write, and files her report', async () => {
          await startServerWithSchema(incidentBox as never, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })
          for (const path of ['/', '/forms/report-incident']) {
            await page.goto(path)
            await expect(page.getByLabel('What happened'), path).toBeVisible()
            await expect(page.getByLabel('Triage note'), path).toHaveCount(0)
            expect(await page.content(), path).not.toContain('triage_note')
          }
          await page.goto('/')
          await page.getByLabel('Site').fill('Quai 4, Port-Saint-Louis')
          const submitted = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/report-incident/submissions') &&
              r.request().method() === 'POST'
          )
          await page.getByRole('button', { name: 'Submit' }).click()
          expect((await submitted).status()).toBe(201)
        })

        await test.step('APP-FORMS-344: a value posted for a field the form does not offer its submitter is answered as a value for a field the form does not declare, and is stored nowhere', async () => {
          const withHiddenField = await request.post('/api/forms/report-incident/submissions', {
            data: {
              site: 'Quai 4, Port-Saint-Louis',
              account: 'A forklift clipped the loading ramp at 06:40.',
              triage_note: 'Closed: duplicate of last week',
            },
          })
          const withUndeclaredField = await request.post('/api/forms/report-incident/submissions', {
            data: {
              site: 'Quai 5, Port-Saint-Louis',
              account: 'The same forklift scraped the second ramp at 07:10.',
              escalation: 'Closed: duplicate of last week',
            },
          })
          expect(withUndeclaredField.status()).toBe(201)
          expect(withHiddenField.status()).toBe(withUndeclaredField.status())
          expect(Object.keys(await withHiddenField.json()).sort()).toEqual(
            Object.keys(await withUndeclaredField.json()).sort()
          )
          const rows = await executeQuery(
            "SELECT site, triage_note FROM incidents WHERE coalesce(account, '') <> '' ORDER BY site"
          )
          expect(rows.rows.map((row) => row.site)).toEqual([
            'Quai 4, Port-Saint-Louis',
            'Quai 5, Port-Saint-Louis',
          ])
          expect(rows.rows.map((row) => row.triage_note ?? '')).toEqual(['', ''])
          const ledger = await executeQuery(
            `SELECT * FROM system.form_submissions WHERE form_name = 'report-incident'`
          )
          expect(JSON.stringify(ledger.rows)).toContain('Quai 5, Port-Saint-Louis')
          expect(JSON.stringify(ledger.rows)).not.toContain('duplicate of last week')
        })

        await test.step('APP-FORMS-343: a required field a reader is never offered does not stop her submission, and stays required of the reader it is offered to', async () => {
          await startServerWithSchema(incidentBoxTriageRequired as never, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'ines@site-ops.example', name: 'Ines' })
          const withoutNote = await request.post('/api/forms/report-incident/submissions', {
            data: { site: 'Hangar 2, Fos-sur-Mer', account: 'A pallet fell from rack C.' },
          })
          expect(withoutNote.status()).toBe(400)
          expect(JSON.stringify(await withoutNote.json())).toMatch(/triage_note.*required/i)
          await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })
          await page.goto('/')
          await expect(page.getByLabel('Triage note')).toHaveCount(0)
          await page.getByLabel('Site').fill('Quai 4, Port-Saint-Louis')
          await page
            .getByLabel('What happened')
            .fill('A forklift clipped the loading ramp at 06:40.')
          const submitted = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/report-incident/submissions') &&
              r.request().method() === 'POST'
          )
          await page.getByRole('button', { name: 'Submit' }).click()
          expect((await submitted).status()).toBe(201)
          const rows = await executeQuery('SELECT site, account, triage_note FROM incidents')
          expect(rows.rows).toHaveLength(1)
          expect(rows.rows[0]).toMatchObject({
            site: 'Quai 4, Port-Saint-Louis',
            account: 'A forklift clipped the loading ramp at 06:40.',
          })
          expect(rows.rows[0].triage_note ?? '').toBe('')
        })
      }

      // ── Story: a public form embedded on a page is offered to a signed-out visitor as its own page offers it
      {
        await test.step('APP-FORMS-295: a signed-out visitor is offered the public idea box on the home page, and her idea is filed', async () => {
          await startServerWithSchema(publicIdeaBox as never, { freshDatabase: true })
          await page.context().clearCookies()
          expect(await (await request.get('/forms/idees')).text()).toContain('<form')
          await page.goto('/')
          await expect(page.getByRole('heading', { level: 2, name: 'Une idée ?' })).toBeVisible()
          await page.getByLabel('Ton idée').fill('Un composteur dans la cour')
          const submitted = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/idees/submissions') && r.request().method() === 'POST'
          )
          await page.getByRole('button', { name: 'Submit' }).click()
          expect((await submitted).status()).toBe(201)
          const rows = await executeQuery('SELECT message FROM ideas')
          expect(rows.rows).toEqual([{ message: 'Un composteur dans la cour' }])
        })
      }

      {
        // APP-FORMS-EMBEDDED-HEADING-REGRESSION, on the same boot
        await test.step('APP-FORMS-EMBEDDED-HEADING-REGRESSION + APP-FORMS-168: without headingLevel an embedded form title is an <h2>', async () => {
          await startServerWithSchema(embedDefaultHeadingSchema, { freshDatabase: true })
          const html = await (await request.get('/')).text()
          expect(html).toMatch(/<h2[^>]*class="form-title"[^>]*>Contact Sales<\/h2>/)
          expect(html).not.toMatch(/<h1[^>]*class="form-title"/)
        })

        await test.step('APP-FORMS-324: each layout placed under a hero titles itself with an <h2>', async () => {
          await startServerWithSchema(admissionsSite, { freshDatabase: true })
          await expectOneH1AndAFormH2(
            page,
            '/brochure',
            'Master of Science in Marketing',
            'Request the brochure'
          )
          await expectOneH1AndAFormH2(page, '/apply', 'Admissions 2027', 'Apply for the MSc')
          await expectOneH1AndAFormH2(
            page,
            '/quiz',
            'Find your programme',
            'Which programme fits you?'
          )
        })

        await test.step('APP-FORMS-325: headingLevel h1 is kept, and a form page is headed by an <h1>', async () => {
          await page.goto('/press')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Request the brochure')
          await page.goto('/forms/apply')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Apply for the MSc')
        })
      }

      // ── Story: an embedded form takes its className on the element that names it
      {
        await test.step('APP-FORMS-354: props.className lands on the element naming the form, and classes.parts.body lays out the inner form', async () => {
          await startServerWithSchema(newsletterColumnSite, { freshDatabase: true })
          const html = await (await request.get('/')).text()
          const wrapperTag = /<div\b[^>]*data-component-type="form"[^>]*>/.exec(html)?.[0] ?? ''
          const wrapperClasses = (/\sclass="([^"]*)"/.exec(wrapperTag)?.[1] ?? '').split(/\s+/)
          for (const token of ['mx-auto', 'max-w-xl', 'px-6', '[&amp;_.form-title]:sr-only'])
            expect(wrapperClasses).toContain(token)
          const formClasses = (/<form\b[^>]*\sclass="([^"]*)"/.exec(html)?.[1] ?? '').split(/\s+/)
          expect(formClasses).not.toContain('px-6')
          for (const token of ['grid', 'grid-cols-2', 'gap-4']) expect(formClasses).toContain(token)
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto('/')
          const wrapper = page.locator('[data-component-type="form"]')
          expect((await wrapper.boundingBox())?.width ?? 0).toBeLessThanOrEqual(576)
          await expect(wrapper.locator('.form-title')).toHaveCount(1)
          expect(
            await wrapper.locator('.form-title').evaluate((node) => getComputedStyle(node).position)
          ).toBe('absolute')
        })

        await test.step('APP-FORMS-362: a formRef form with no width of its own fills its container as a block, never a shrink-wrapped customHTML element', async () => {
          await startServerWithSchema(fieldNotebookSite, { freshDatabase: true })
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto('/notes')
          const inCard = page.locator('#notebook-card > [data-component-type="form"]')
          await expect(inCard).toBeVisible()
          const card = await measureEmbeddedForm(inCard)
          expect(card.wrapperWidth).toBeGreaterThanOrEqual(card.contentWidth - 1)
          expect(card.formWidth).toBeGreaterThanOrEqual(card.contentWidth - 1)
          expect(card.shrinkWrapped).toEqual([])
          await expect(inCard).not.toHaveAttribute('data-component', 'customHTML')
        })
      }
    }
  )

  test(
    'APP-FORMS-144: an embedded form resolves onSuccess.redirect.url $t: server-side per host-page locale',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app whose embedded `contact` form redirects to a $t:
      // key that resolves to a locale-specific path (/en/merci vs /fr/merci),
      // embedded on per-locale pages with matching landing pages.
      await startServerWithSchema({
        name: 'embed-redirect-i18n-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: {
            en: { contactRedirect: '/en/merci' },
            fr: { contactRedirect: '/fr/merci' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
            onSuccess: { type: 'redirect', url: '$t:contactRedirect' } as never,
          },
        ],
        pages: [
          {
            name: 'contact-en',
            path: '/en/contact',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
          {
            name: 'contact-fr',
            path: '/fr/contact',
            components: [{ type: 'form', formRef: 'contact' } as never],
          },
          {
            name: 'merci-en',
            path: '/en/merci',
            components: [{ type: 'text', element: 'h1', content: 'Merci EN' }],
          },
          {
            name: 'merci-fr',
            path: '/fr/merci',
            components: [{ type: 'text', element: 'h1', content: 'Merci FR' }],
          },
        ],
      })

      // WHEN: the visitor submits the embedded form on the FRENCH page
      await page.goto('/fr/contact')
      await page.getByLabel(/email/i).fill('lead@example.com')
      await page.getByRole('button', { name: /submit|send|envoyer/i }).click()

      // THEN: the $t: redirect resolved to the French path server-side → lands on
      // /fr/merci.
      await expect(page).toHaveURL(/\/fr\/merci$/, { timeout: 10_000 })

      // AND: the English page resolves the English redirect path
      await page.goto('/en/contact')
      await page.getByLabel(/email/i).fill('lead2@example.com')
      await page.getByRole('button', { name: /submit|send|envoyer/i }).click()
      await expect(page).toHaveURL(/\/en\/merci$/, { timeout: 10_000 })
    }
  )

  test(
    'APP-FORMS-155: an embedded formRef resolves $query prefill against the host page URL',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a landing page embedding a lead form whose `campaign` field prefills
      // from $query.campaign.
      await startServerWithSchema({
        name: 'embed-query-prefill-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead',
            title: 'Lead',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field' as const, column: 'email', required: true },
              { kind: 'standalone' as const, name: 'campaign', inputType: 'short-text' as const },
            ],
            prefill: { campaign: '$query.campaign' },
          },
        ],
        pages: [
          {
            name: 'lp',
            path: '/lp',
            components: [{ type: 'form', formRef: 'lead' } as never],
          },
        ],
      })

      // WHEN: a visitor arrives at the HOST page with ?campaign=spring-2026
      const present = await (await request.get('/lp?campaign=spring-2026')).text()

      // THEN: the embedded form's campaign field is prefilled from the host page's
      // query, matching the standalone route's APP-FORMS-149 behavior.
      expect(present).toContain('value="spring-2026"')

      // AND: with no campaign param the field renders empty (never the literal token)
      const absent = await (await request.get('/lp')).text()
      expect(absent).not.toContain('$query.campaign')
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // An embedded form keeps its own field defaults
  //
  // A top-level form's fields may declare a `defaultValue`. The standalone
  // `/forms/<name>` page starts from them; so must the same form embedded by
  // `formRef` — with or without an `inlinePrefill`. An `inlinePrefill` names
  // the keys it sets, and wins on those keys only: every other field keeps the
  // default its form declares.
  // ──────────────────────────────────────────────────────────────────────────

  const voiceNoteTables = [
    {
      id: 31,
      name: 'crm_contacts',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: 'all' as const,
        delete: 'all' as const,
        fields: [{ field: 'full_name', read: 'all' as const }],
      },
    },
    {
      id: 32,
      name: 'crm_notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'kind', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'contact',
          type: 'relationship' as const,
          relatedTable: 'crm_contacts',
          displayField: 'full_name',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ]

  /** A voice-note form whose visible title and hidden kind both default. */
  const voiceNoteForm = {
    id: 31,
    name: 'voice-note',
    title: 'Voice note',
    submitTo: { table: 'crm_notes' },
    fields: [
      { kind: 'table-field' as const, column: 'title', required: true, defaultValue: 'Voice note' },
      { kind: 'table-field' as const, column: 'kind', hidden: true, defaultValue: 'Voice note' },
      { kind: 'table-field' as const, column: 'contact' },
    ],
  }

  /** The contact record page, `/contacts/:id`, embedding the voice-note form. */
  function contactPageEmbedding(name: string, embed: Record<string, unknown>) {
    return {
      name,
      tables: voiceNoteTables,
      forms: [voiceNoteForm],
      pages: [
        {
          name: 'contact-detail',
          path: '/contacts/:id',
          dataSource: { table: 'crm_contacts', mode: 'single' as const, param: 'id' },
          components: [{ type: 'form', formRef: 'voice-note', ...embed } as never],
        },
      ],
    }
  }

  test(
    'APP-FORMS-239: an embedded form with an inlinePrefill still starts from its own field defaults',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact page embedding the voice-note form, whose inline
      // prefill names only the `contact` link
      await startServerWithSchema(
        contactPageEmbedding('embed-defaults-with-prefill-app', {
          inlinePrefill: { prefill: { contact: '$parent.id' }, lockPrefill: true },
        })
      )
      await executeQuery("INSERT INTO crm_contacts (id, full_name) VALUES (4, 'Marie Curie')")

      // WHEN: Marie's page is opened
      await page.goto('/contacts/4')

      // THEN: the title starts from the form's own default, exactly as it does
      // on the standalone page
      await expect(page.locator('input[name="title"]')).toHaveValue('Voice note')

      // WHEN: the note is submitted without touching the title
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/voice-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the submission is accepted, carrying both defaults and the link
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery('SELECT title, kind, contact FROM crm_notes')
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]?.title).toBe('Voice note')
      expect(rows.rows[0]?.kind).toBe('Voice note')
      expect(String(rows.rows[0]?.contact)).toBe('4')
    }
  )

  test(
    'APP-FORMS-240: an embedded form with no inlinePrefill starts from its own field defaults',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact page embedding the voice-note form with no prefill at all
      await startServerWithSchema(contactPageEmbedding('embed-defaults-plain-app', {}))
      await executeQuery("INSERT INTO crm_contacts (id, full_name) VALUES (4, 'Marie Curie')")

      // WHEN: the page is opened
      await page.goto('/contacts/4')

      // THEN: the title starts from the form's own default
      await expect(page.locator('input[name="title"]')).toHaveValue('Voice note')

      // WHEN: the note is submitted without touching the title
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/voice-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the stored note carries the defaulted title and hidden kind
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery('SELECT title, kind FROM crm_notes')
      expect(rows.rows).toEqual([{ title: 'Voice note', kind: 'Voice note' }])
    }
  )

  test(
    'APP-FORMS-241: an inlinePrefill wins over a field default only on the keys it names',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact page embedding the voice-note form whose inline
      // prefill sets the title to "Phone call" and the link, but says nothing
      // about the hidden kind
      await startServerWithSchema(
        contactPageEmbedding('embed-defaults-precedence-app', {
          inlinePrefill: {
            prefill: { contact: '$parent.id', title: 'Phone call' },
            lockPrefill: true,
          },
        })
      )
      await executeQuery("INSERT INTO crm_contacts (id, full_name) VALUES (4, 'Marie Curie')")

      // WHEN: the page is opened and the note submitted as it stands
      await page.goto('/contacts/4')
      await expect(page.locator('input[name="title"][type="hidden"]')).toHaveValue('Phone call')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/voice-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the named key takes the prefill, the unnamed one keeps its default
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery('SELECT title, kind, contact FROM crm_notes')
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]?.title).toBe('Phone call')
      expect(rows.rows[0]?.kind).toBe('Voice note')
      expect(String(rows.rows[0]?.contact)).toBe('4')
    }
  )

  // The submission keeps the inline value the page draws into the hidden input, never
  // the field's `defaultValue`.
  test(
    'APP-FORMS-363: an inlinePrefill naming a hidden field with a defaultValue stores the inline value, and the form on its own page still stores the default',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Marie's contact page embeds the voice-note form, and its inline
      // prefill files the note as a phone call, a value the form keeps in its
      // hidden `kind` field, which otherwise defaults to "Voice note"
      await startServerWithSchema(
        contactPageEmbedding('embed-hidden-default-prefill-app', {
          inlinePrefill: { prefill: { contact: '$parent.id', kind: 'Phone call' } },
        })
      )
      await executeQuery("INSERT INTO crm_contacts (id, full_name) VALUES (4, 'Marie Curie')")

      // WHEN: Marie's page is opened
      await page.goto('/contacts/4')

      // THEN (control): the page renders the inline value into the hidden input
      await expect(page.locator('input[name="kind"][type="hidden"]')).toHaveValue('Phone call')

      // WHEN: the note is submitted as it stands
      const fromPage = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/voice-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the stored note is a phone call, the value the page rendered
      expect((await fromPage).status()).toBe(201)
      const fromContactPage = await executeQuery('SELECT kind, contact FROM crm_notes')
      expect(fromContactPage.rows).toHaveLength(1)
      expect(fromContactPage.rows[0]?.kind).toBe('Phone call')
      expect(String(fromContactPage.rows[0]?.contact)).toBe('4')

      // WHEN: the same form is submitted from its own page, which names no prefill
      await page.goto('/forms/voice-note')
      const fromOwnPage = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/voice-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: that note keeps the default its form declares
      expect((await fromOwnPage).status()).toBe(201)
      const all = await executeQuery('SELECT kind FROM crm_notes ORDER BY id')
      expect(all.rows).toEqual([{ kind: 'Phone call' }, { kind: 'Voice note' }])
    }
  )
})

test.describe('US-FORMS-EMBEDDED-IN-PAGES: an embedded form title never adds a second <h1>', () => {
  test(
    'APP-FORMS-324: a classic, a multi-step and a one-question form placed under a page hero each title themselves with an <h2>, and each page keeps exactly one <h1>',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an admissions site placing three forms of three layouts, each
      // under the hero <h1> of its page, none declaring a heading level
      await startServerWithSchema(admissionsSite)

      // WHEN: a visitor opens each page
      // THEN: each page has one <h1>, its hero, and the form title is an <h2>
      await expectOneH1AndAFormH2(
        page,
        '/brochure',
        'Master of Science in Marketing',
        'Request the brochure'
      )
      await expectOneH1AndAFormH2(page, '/apply', 'Admissions 2027', 'Apply for the MSc')
      await expectOneH1AndAFormH2(page, '/quiz', 'Find your programme', 'Which programme fits you?')
    }
  )

  // An author who asks for an <h1>, and a form on its own page, keep it: only the
  // default of an embedded form is an <h2>.
  test(
    'APP-FORMS-325: an embedded form that declares headingLevel h1 keeps its <h1>, and a form on its own page is headed by an <h1>',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the admissions site, whose press page places the brochure form as
      // its only content with `headingLevel: 'h1'`
      await startServerWithSchema(admissionsSite)

      // WHEN: a visitor opens the press page
      await page.goto('/press')

      // THEN: the author's choice stands — the form title is the page's <h1>
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Request the brochure')

      // WHEN: they open each form on its own page
      // THEN: the form title heads it with an <h1>, whatever its layout
      for (const [name, title] of [
        ['brochure', 'Request the brochure'],
        ['apply', 'Apply for the MSc'],
        ['quiz', 'Which programme fits you?'],
      ] as const) {
        await page.goto(`/forms/${name}`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
      }
    }
  )
})

/**
 * A studio newsletter page: a narrow centred column for the sign-up form, whose
 * own title is kept for assistive technology only — the page's hero already
 * says what the form is for. The form's fields are laid out two by two through
 * `classes.parts.body`, the part that styles the `<form>` itself.
 */
const newsletterColumnSite = {
  name: 'studio-newsletter',
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'first_name', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'follow',
      title: 'Follow the studio',
      submitTo: { table: 'subscribers' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email address', required: true },
        { kind: 'table-field' as const, column: 'first_name', label: 'First name' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Studio notes', description: 'A letter from the studio' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Notes from the studio' },
        {
          type: 'form' as const,
          formRef: 'follow',
          props: {
            className: 'mx-auto w-full max-w-xl px-6 [&_.form-title]:sr-only',
          },
          classes: { parts: { body: 'grid grid-cols-2 gap-4' } },
        },
      ],
    },
  ],
}

test.describe('US-FORMS-EMBEDDED-IN-PAGES: an embedded form takes its className on the element that names it', () => {
  test(
    'APP-FORMS-354: props.className on a formRef component lands on the element carrying data-component-type="form", which holds the form title, so the title sits inside the author layout and an author selector reaches it, while classes.parts.body still lays out the inner form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio newsletter page, whose embedded sign-up form declares a
      // narrow centred column and hides its own title from sight
      await startServerWithSchema(newsletterColumnSite)

      // WHEN: the page is served
      const html = await (await page.request.get('/')).text()

      // THEN: the element naming the component carries every declared class
      const wrapperTag = /<div\b[^>]*data-component-type="form"[^>]*>/.exec(html)?.[0] ?? ''
      const wrapperClasses = (/\sclass="([^"]*)"/.exec(wrapperTag)?.[1] ?? '').split(/\s+/)
      for (const token of ['mx-auto', 'w-full', 'max-w-xl', 'px-6', '[&amp;_.form-title]:sr-only'])
        expect(wrapperClasses).toContain(token)

      // AND: the inner <form> does not carry them a second time — the column's
      // padding is applied once — and keeps the part classes laid on it
      const formClasses = (/<form\b[^>]*\sclass="([^"]*)"/.exec(html)?.[1] ?? '').split(/\s+/)
      expect(formClasses).not.toContain('max-w-xl')
      expect(formClasses).not.toContain('px-6')
      for (const token of ['grid', 'grid-cols-2', 'gap-4']) expect(formClasses).toContain(token)

      // WHEN: a visitor opens it in a wide window
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const wrapper = page.locator('[data-component-type="form"]')
      await expect(wrapper).toBeVisible()

      // THEN: the column is narrow and centred, and the form sits inside it
      const column = await wrapper.boundingBox()
      expect(column?.width ?? 0).toBeLessThanOrEqual(576)
      expect(column?.x ?? 0).toBeGreaterThan(300)
      const form = await wrapper.locator('form').boundingBox()
      expect(form?.x ?? 0).toBeGreaterThanOrEqual(column?.x ?? 0)

      // AND: the form title is inside that element, hidden from sight by the
      // author's selector, and still the page's section heading for a screen reader
      const title = wrapper.locator('.form-title')
      await expect(title).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 2, name: 'Follow the studio' })).toHaveCount(
        1
      )
      const box = await title.evaluate((node) => {
        const style = getComputedStyle(node)
        return { position: style.position, width: node.getBoundingClientRect().width }
      })
      expect(box.position).toBe('absolute')
      expect(box.width).toBeLessThanOrEqual(1)

      // AND: the fields still sit two by two, as the body part declares
      const email = await page.getByLabel(/email address/i).boundingBox()
      const firstName = await page.getByLabel(/first name/i).boundingBox()
      expect(Math.abs((email?.y ?? 0) - (firstName?.y ?? 1000))).toBeLessThan(4)
    }
  )
})

/**
 * A field notebook: a note form embedded twice, once in a fixed-width card on
 * the page and once in the dialog the « Add a note » button opens. Neither
 * placement gives the form a width of its own, so it takes its container's.
 */
const fieldNotebookSite = {
  name: 'field-notebook',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', label: 'Title', type: 'single-line-text' as const },
        { id: 2, name: 'body', label: 'Body', type: 'long-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-note',
      title: 'New note',
      submitTo: { table: 'notes' },
      fields: [
        { kind: 'table-field' as const, column: 'title' },
        { kind: 'table-field' as const, column: 'body' },
      ],
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Field notebook', description: 'Notes from the field' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Field notebook' },
        {
          type: 'container' as const,
          props: { id: 'notebook-card', className: 'w-[600px] border p-4' },
          children: [{ type: 'form' as const, formRef: 'new-note' }],
        },
        {
          type: 'button' as const,
          action: { action: 'openDialog' as const, component: 'add-note' },
          children: ['Add a note'],
        },
        {
          type: 'dialog' as const,
          props: { id: 'add-note', title: 'Add a note' },
          children: [{ type: 'form' as const, formRef: 'new-note' }],
        },
      ],
    },
  ],
}

/**
 * Measure an embedded form against the element it is placed in: the wrapper
 * naming the form, the inner `<form>`, the parent's content-box width, and
 * whether the wrapper is laid out `inline-block` or named `customHTML`.
 */
async function measureEmbeddedForm(wrapper: Locator) {
  return wrapper.evaluate((node) => {
    const parent = node.parentElement as HTMLElement
    const parentStyle = getComputedStyle(parent)
    const contentWidth =
      parent.clientWidth -
      parseFloat(parentStyle.paddingLeft) -
      parseFloat(parentStyle.paddingRight)
    const form = node.querySelector('form') as HTMLElement
    const shrinkWrapped = [
      ...(getComputedStyle(node).display === 'inline-block' ? ['inline-block'] : []),
      ...(node.getAttribute('data-component') === 'customHTML' ? ['customHTML'] : []),
    ]
    return {
      contentWidth,
      wrapperWidth: node.getBoundingClientRect().width,
      formWidth: form.getBoundingClientRect().width,
      shrinkWrapped,
    }
  })
}

test.describe('US-FORMS-EMBEDDED-IN-PAGES: an embedded form fills the element it is placed in', () => {
  test(
    'APP-FORMS-362: a formRef form with no width of its own fills its container and its dialog body, as a block, and is never drawn as a shrink-wrapped customHTML element',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the field notebook, whose note form sits in a 600px card and in a
      // dialog, neither placement giving the form a width
      await startServerWithSchema(fieldNotebookSite)

      // WHEN: a visitor opens the notebook in a wide window
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/notes')
      const inCard = page.locator('#notebook-card > [data-component-type="form"]')
      await expect(inCard).toBeVisible()

      // THEN: the form spans the card's content width (600px less its border
      // and padding), the wrapper and the <form> alike
      const card = await measureEmbeddedForm(inCard)
      expect(card.contentWidth).toBeGreaterThan(500)
      expect(card.wrapperWidth).toBeGreaterThanOrEqual(card.contentWidth - 1)
      expect(card.formWidth).toBeGreaterThanOrEqual(card.contentWidth - 1)

      // AND: the element naming the form is a block, never the inline-block
      // shell of a customHTML component
      expect(card.shrinkWrapped).toEqual([])
      await expect(inCard).not.toHaveAttribute('data-component', 'customHTML')

      // WHEN: the visitor opens the « Add a note » dialog
      await page.getByRole('button', { name: 'Add a note' }).click()
      const dialog = page.getByRole('dialog', { name: 'Add a note' })
      await expect(dialog).toBeVisible()
      const inDialog = dialog.locator('[data-component-type="form"]')
      await expect(inDialog).toBeVisible()
      // The dialog opens with a zoom: measure once it has settled, so a box
      // still scaled by the transition is not read as narrower than its body
      await dialog.evaluate((node) =>
        Promise.all(node.getAnimations({ subtree: true }).map((animation) => animation.finished))
      )

      // THEN: the same form spans the dialog body, and its inputs with it
      const body = await measureEmbeddedForm(inDialog)
      expect(body.contentWidth).toBeGreaterThan(250)
      expect(body.wrapperWidth).toBeGreaterThanOrEqual(body.contentWidth - 1)
      expect(body.formWidth).toBeGreaterThanOrEqual(body.contentWidth - 1)
      expect(body.shrinkWrapped).toEqual([])
      const title = await inDialog.getByLabel('Title').boundingBox()
      expect(title?.width ?? 0).toBeGreaterThan(body.contentWidth * 0.8)
    }
  )
})
