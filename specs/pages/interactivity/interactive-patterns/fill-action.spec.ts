/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `fill` client action — writing a record's text into a form
 * control on the same page (a messaging composer with reusable scripts).
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL
 * Schema: src/domain/models/app/pages/components/action-client.ts → FillActionSchema
 *   src/domain/models/app/pages/components/action.ts → ActionSchema (a button
 *   anywhere), ListRowClickActionSchema (a list item click)
 *
 * The page is the composer of the request: a list of saved scripts beside an
 * embedded "New message" form whose `body` is a textarea. Three triggers write
 * into it — the list's `onRowClick`, an "Insert" button drawn in each row of a
 * row-template list, and a standalone button elsewhere on the page — and one
 * more targets a standalone `textarea` component directly.
 */

/** The saved scripts the composer offers. Ids are pinned so `$record.id` reads are stable. */
const SCRIPT_ROWS = [
  "INSERT INTO scripts (id, title, content) VALUES (100, 'Follow-up', 'Just checking in on the proposal I sent last week.')",
  "INSERT INTO scripts (id, title, content) VALUES (101, 'Meeting request', 'Would you have twenty minutes on Thursday for a quick call?')",
]

const FOLLOW_UP = 'Just checking in on the proposal I sent last week.'
const MEETING = 'Would you have twenty minutes on Thursday for a quick call?'

const scriptsTable = {
  id: 1,
  name: 'scripts',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'content', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const messagesTable = {
  id: 2,
  name: 'messages',
  fields: [{ id: 1, name: 'body', type: 'long-text' as const, required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The composer: a top-level form writing to `messages`, its `body` labelled "Message". */
const newMessageForm = {
  id: 1,
  name: 'new-message',
  title: 'New message',
  submitTo: { table: 'messages' },
  display: { submitLabel: 'Send' },
  fields: [{ kind: 'table-field' as const, column: 'body', label: 'Message' }],
  onSuccess: { type: 'toast' as const, message: 'Message sent' },
}

/** A scripts list whose item click fills the composer's message, in the given mode. */
const scriptsList = (mode?: 'replace' | 'append') => ({
  type: 'list' as const,
  props: { id: 'scripts', 'aria-label': 'Scripts' },
  dataSource: { table: 'scripts', sort: [{ field: 'title', direction: 'asc' as const }] },
  listDisplay: { itemTemplate: { title: '$record.title' } },
  onRowClick: {
    type: 'fill' as const,
    target: 'composer',
    field: 'body',
    value: '$record.content',
    ...(mode === undefined ? {} : { mode }),
  },
})

/** The composer placed on the page under the id every `fill` targets. */
const composer = { type: 'form' as const, props: { id: 'composer' }, formRef: 'new-message' }

/** One inbox page holding `components`, over the scripts and messages tables. */
const inboxApp = (components: readonly unknown[]) =>
  ({
    name: 'composer-fill-app',
    tables: [scriptsTable, messagesTable],
    forms: [newMessageForm],
    pages: [
      {
        id: '1',
        name: 'inbox',
        path: '/inbox',
        meta: { lang: 'en-US', title: 'Inbox', description: 'Reply to a lead' },
        components,
      },
    ],
  }) as const

/** The composer's message box. */
const messageBox = (page: Page) => page.getByRole('textbox', { name: 'Message' })

/** A scripts-list item, found by its title. */
const scriptItem = (page: Page, title: string) =>
  page
    .getByRole('list', { name: 'Scripts', exact: true })
    .getByRole('listitem')
    .filter({ hasText: title })

/** Every console error and uncaught page error, from the moment of the call. */
const watchErrors = (page: Page): string[] => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

/**
 * A deals page whose record drawer has one footer button running `action`, as
 * a JSON config string for `sovrium validate`.
 */
const drawerFooterConfig = (action: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({
    name: 'drawer-footer-fill-app',
    tables: [
      {
        name: 'deals',
        fields: [{ name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'deals',
        path: '/deals',
        components: [
          {
            type: 'sheet',
            id: 'deal-detail',
            dataSource: { table: 'deals' },
            recordFields: [{ name: 'title', type: 'single-line-text' }],
            actions: [{ label: 'Use title', action }],
          },
          { type: 'textarea', props: { id: 'notes', label: 'Notes', name: 'notes' } },
        ],
      },
    ],
  })

/** Run `sovrium validate` on a config string, always removing the temp file. */
const validateConfig = async (
  config: string
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(config, 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL: fill a form field from a record', () => {
  test(
    'APP-PAGES-INTERACTIVE-FILL-001: clicking a list item whose onRowClick is a fill writes that item value into the targeted form field, replacing what it held',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a scripts list whose item click fills the composer message (default mode: replace)
      await startServerWithSchema(inboxApp([scriptsList(), composer]))
      await executeQuery(SCRIPT_ROWS)
      await page.goto('/inbox')
      await expect(messageBox(page)).toHaveValue('')

      // WHEN: the setter clicks the "Follow-up" script
      await scriptItem(page, 'Follow-up').click()

      // THEN: the message box holds that script's content
      await expect(messageBox(page)).toHaveValue(FOLLOW_UP)

      // WHEN: the setter changes their mind and clicks "Meeting request"
      await scriptItem(page, 'Meeting request').click()

      // THEN: the new script replaces the first one rather than following it
      await expect(messageBox(page)).toHaveValue(MEETING)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-002: with mode append the value is added after the text already typed, and the field keeps the focus with the cursor at its end',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same composer, its scripts appended rather than replacing
      await startServerWithSchema(inboxApp([scriptsList('append'), composer]))
      await executeQuery(SCRIPT_ROWS)
      await page.goto('/inbox')

      // AND: the setter has started the message by hand
      await messageBox(page).fill('Hi Claire, ')

      // WHEN: they click the "Follow-up" script
      await scriptItem(page, 'Follow-up').click()

      // THEN: the script follows what they typed, exactly as written
      const expected = `Hi Claire, ${FOLLOW_UP}`
      await expect(messageBox(page)).toHaveValue(expected)

      // AND: the message box has the focus, the cursor after the inserted text,
      // so the setter can keep typing where the script ends
      await expect(messageBox(page)).toBeFocused()
      const cursor = await messageBox(page).evaluate((el: HTMLTextAreaElement) => [
        el.selectionStart,
        el.selectionEnd,
      ])
      expect(cursor).toEqual([expected.length, expected.length])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-003: a filled field fires an input event, and submitting the form sends the filled text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the composer, and a listener counting the input events its form sees
      await startServerWithSchema(inboxApp([scriptsList(), composer]))
      await executeQuery(SCRIPT_ROWS)
      await page.goto('/inbox')
      await page.evaluate(() => {
        const form = document.querySelector('form[data-form-name="new-message"]')
        const counter = { inputs: 0 }
        ;(window as unknown as { fillProbe: typeof counter }).fillProbe = counter
        form?.addEventListener('input', () => {
          counter.inputs += 1
        })
      })

      // WHEN: the setter clicks the "Meeting request" script
      await scriptItem(page, 'Meeting request').click()
      await expect(messageBox(page)).toHaveValue(MEETING)

      // THEN: the form heard the change the way it hears typing — one bubbling input event
      const inputs = await page.evaluate(
        () => (window as unknown as { fillProbe: { inputs: number } }).fillProbe.inputs
      )
      expect(inputs).toBe(1)

      // WHEN: they send the message without touching it
      await page.getByRole('button', { name: 'Send' }).click()
      await expect(page.getByText('Message sent')).toBeVisible()

      // THEN: the stored message is the script's text
      const stored = await executeQuery('SELECT body FROM messages')
      expect(stored.rows.map((row: { body: string }) => row.body)).toEqual([MEETING])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-004: a button drawn in each row of a list template fills the form with that row value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a scripts list drawn from a row template, each row carrying an "Insert" button
      await startServerWithSchema(
        inboxApp([
          {
            type: 'list',
            props: { id: 'script-rows', 'aria-label': 'Scripts' },
            dataSource: { table: 'scripts', sort: [{ field: 'title', direction: 'asc' }] },
            children: [
              { type: 'text', content: '$record.title' },
              {
                type: 'button',
                content: 'Insert',
                action: {
                  type: 'fill',
                  target: 'composer',
                  field: 'body',
                  value: '$record.content',
                },
              },
            ],
          },
          composer,
        ])
      )
      await executeQuery(SCRIPT_ROWS)
      await page.goto('/inbox')

      // WHEN: the setter presses "Insert" on the "Meeting request" row
      await scriptItem(page, 'Meeting request').getByRole('button', { name: 'Insert' }).click()

      // THEN: the message box holds that row's script, not the other row's
      await expect(messageBox(page)).toHaveValue(MEETING)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-005: a standalone button elsewhere on the page fills the form with a literal value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a "Sign off" button in the page toolbar, outside any list
      await startServerWithSchema(
        inboxApp([
          {
            type: 'button',
            content: 'Sign off',
            action: {
              type: 'fill',
              target: 'composer',
              field: 'body',
              value: 'Best regards, Nadia',
              mode: 'append',
            },
          },
          composer,
        ])
      )
      await page.goto('/inbox')
      await messageBox(page).fill('Thanks for your time. ')

      // WHEN: the setter presses "Sign off"
      await page.getByRole('button', { name: 'Sign off' }).click()

      // THEN: the signature follows the message
      await expect(messageBox(page)).toHaveValue('Thanks for your time. Best regards, Nadia')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-006: a fill whose target is a standalone textarea component writes into it without naming a field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quick-reply textarea on its own, and a scripts list filling it
      await startServerWithSchema(
        inboxApp([
          {
            ...scriptsList(),
            onRowClick: { type: 'fill', target: 'reply-box', value: '$record.content' },
          },
          { type: 'textarea', props: { id: 'reply-box', label: 'Quick reply', name: 'reply' } },
        ])
      )
      await executeQuery(SCRIPT_ROWS)
      await page.goto('/inbox')

      // WHEN: the setter clicks the "Follow-up" script
      await scriptItem(page, 'Follow-up').click()

      // THEN: the quick-reply box holds it
      await expect(page.getByRole('textbox', { name: 'Quick reply' })).toHaveValue(FOLLOW_UP)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-007: a fill whose target is not on the page at click time does nothing and reports no error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the composer inside a dialog that is closed, so its form is not in the page yet,
      // and a second list filling a quick-reply box that IS on the page (the positive control)
      await startServerWithSchema(
        inboxApp([
          scriptsList(),
          {
            ...scriptsList(),
            props: { id: 'quick-scripts', 'aria-label': 'Quick scripts' },
            onRowClick: { type: 'fill', target: 'reply-box', value: '$record.content' },
          },
          { type: 'textarea', props: { id: 'reply-box', label: 'Quick reply', name: 'reply' } },
          {
            type: 'button',
            props: {
              id: 'compose-btn',
              label: 'Compose',
              interactions: { click: { modal: 'compose-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'compose-dialog', title: 'Compose' },
            children: [composer],
          },
        ])
      )
      await executeQuery(SCRIPT_ROWS)
      const errors = watchErrors(page)
      await page.goto('/inbox')

      // WHEN: the setter clicks a script whose fill targets the closed composer
      await scriptItem(page, 'Follow-up').click()

      // AND (control): clicks a script whose fill targets the quick-reply box on the page
      await page
        .getByRole('list', { name: 'Quick scripts' })
        .getByRole('listitem')
        .filter({ hasText: 'Meeting request' })
        .click()

      // THEN: the control fill ran — the runtime is live
      await expect(page.getByRole('textbox', { name: 'Quick reply' })).toHaveValue(MEETING)

      // AND: the fill with no target on the page left no trace — the page is
      // still here, nothing was logged, and the composer opens empty
      expect(errors).toEqual([])
      await expect(page).toHaveURL(/\/inbox$/)
      await page.getByRole('button', { name: 'Compose' }).click()
      await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Message' })).toHaveValue(
        ''
      )
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-008: a fill whose target names no component id on its page is refused at startup, naming the target',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a scripts list filling "composr" — a typo for the composer's id
      const misspelled = inboxApp([
        { ...scriptsList(), onRowClick: { type: 'fill', target: 'composr', value: 'x' } },
        composer,
      ])

      // WHEN: the server starts with it
      // THEN: the config is refused, naming the target that matches nothing
      await expect(startServerWithSchema(misspelled)).rejects.toThrow(/fill[\s\S]*'composr'/)

      // AND (control): the same page with the target spelled right boots
      await startServerWithSchema(inboxApp([scriptsList(), composer]))
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FILL-009: validate refuses a fill on a drawer footer action, naming the slot and the actions it accepts',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a record drawer whose footer button would fill the notes box with the deal title
      const fillOnFooter = drawerFooterConfig({
        type: 'fill',
        target: 'notes',
        value: '$record.title',
      })

      // WHEN: the author validates the config
      const refused = await validateConfig(fillOnFooter)

      // THEN: it is refused at the footer slot, which lists the actions it accepts — fill not among them
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('Expected RecordDrawerFooterAction')
      expect(refused.stderr).toContain('at pages[0].components[0].actions[0].action')
      expect(refused.stderr).toMatch(/Accepted variants: .*Fetch Action, Open Sheet Action/)
      expect(refused.stderr).not.toContain('Fill Action')

      // AND (control): the same footer button running a fetch validates
      const accepted = await validateConfig(
        drawerFooterConfig({ type: 'fetch', method: 'POST', url: '/api/x/$record.id' })
      )
      expect(accepted.exitCode).toBe(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Generated from 9 @spec tests: the composer filled from a list click, a row
  // button and a toolbar button; a missing target; a misspelled target; a fill
  // refused on a drawer footer.
  // ============================================================================

  test(
    'APP-PAGES-INTERACTIVE-FILL-REGRESSION: a setter composes a reply from saved scripts, a row button and a signature',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // ── Story 1: one inbox carrying every trigger
      {
        await test.step('Setup: start the inbox with every fill trigger', async () => {
          await startServerWithSchema(
            inboxApp([
              scriptsList(),
              {
                ...scriptsList(),
                props: { id: 'quick-scripts', 'aria-label': 'Quick scripts' },
                onRowClick: { type: 'fill', target: 'reply-box', value: '$record.content' },
              },
              {
                type: 'list',
                props: { id: 'script-rows', 'aria-label': 'Script rows' },
                dataSource: { table: 'scripts', sort: [{ field: 'title', direction: 'asc' }] },
                children: [
                  { type: 'text', content: '$record.title' },
                  {
                    type: 'button',
                    content: 'Insert',
                    action: {
                      type: 'fill',
                      target: 'composer',
                      field: 'body',
                      value: '$record.content',
                      mode: 'append',
                    },
                  },
                ],
              },
              {
                type: 'button',
                content: 'Sign off',
                action: {
                  type: 'fill',
                  target: 'composer',
                  field: 'body',
                  value: ' Best regards, Nadia',
                  mode: 'append',
                },
              },
              { type: 'textarea', props: { id: 'reply-box', label: 'Quick reply', name: 'reply' } },
              composer,
            ])
          )
          await executeQuery(SCRIPT_ROWS)
          await page.goto('/inbox')
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-001: a list item click replaces the message', async () => {
          await scriptItem(page, 'Follow-up').click()
          await expect(messageBox(page)).toHaveValue(FOLLOW_UP)
          await scriptItem(page, 'Meeting request').click()
          await expect(messageBox(page)).toHaveValue(MEETING)
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-004: a row button fills with its own row', async () => {
          await messageBox(page).fill('')
          const rows = page.getByRole('list', { name: 'Script rows' }).getByRole('listitem')
          await rows
            .filter({ hasText: 'Meeting request' })
            .getByRole('button', { name: 'Insert' })
            .click()
          await expect(messageBox(page)).toHaveValue(MEETING)
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-002: append follows typed text and keeps the cursor at the end', async () => {
          await messageBox(page).fill('Hi Claire, ')
          const rows = page.getByRole('list', { name: 'Script rows' }).getByRole('listitem')
          await rows
            .filter({ hasText: 'Follow-up' })
            .getByRole('button', { name: 'Insert' })
            .click()
          const expected = `Hi Claire, ${FOLLOW_UP}`
          await expect(messageBox(page)).toHaveValue(expected)
          await expect(messageBox(page)).toBeFocused()
          const cursor = await messageBox(page).evaluate((el: HTMLTextAreaElement) => [
            el.selectionStart,
            el.selectionEnd,
          ])
          expect(cursor).toEqual([expected.length, expected.length])
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-005: a toolbar button appends a literal signature', async () => {
          await page.getByRole('button', { name: 'Sign off' }).click()
          await expect(messageBox(page)).toHaveValue(`Hi Claire, ${FOLLOW_UP} Best regards, Nadia`)
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-006: a fill reaches a standalone textarea', async () => {
          await page
            .getByRole('list', { name: 'Quick scripts' })
            .getByRole('listitem')
            .filter({ hasText: 'Follow-up' })
            .click()
          await expect(page.getByRole('textbox', { name: 'Quick reply' })).toHaveValue(FOLLOW_UP)
        })

        await test.step('APP-PAGES-INTERACTIVE-FILL-003: the form hears an input event and sends the filled text', async () => {
          await page.evaluate(() => {
            const form = document.querySelector('form[data-form-name="new-message"]')
            const counter = { inputs: 0 }
            ;(window as unknown as { fillProbe: typeof counter }).fillProbe = counter
            form?.addEventListener('input', () => {
              counter.inputs += 1
            })
          })
          await scriptItem(page, 'Meeting request').click()
          await expect(messageBox(page)).toHaveValue(MEETING)
          const inputs = await page.evaluate(
            () => (window as unknown as { fillProbe: { inputs: number } }).fillProbe.inputs
          )
          expect(inputs).toBe(1)
          await page.getByRole('button', { name: 'Send' }).click()
          await expect(page.getByText('Message sent')).toBeVisible()
          const stored = await executeQuery('SELECT body FROM messages')
          expect(stored.rows.map((row: { body: string }) => row.body)).toEqual([MEETING])
        })
      }

      // ── Story 2: the composer sits in a closed dialog
      {
        await test.step('APP-PAGES-INTERACTIVE-FILL-007: a fill with no target on the page does nothing and logs nothing', async () => {
          await startServerWithSchema(
            inboxApp([
              scriptsList(),
              {
                type: 'button',
                props: {
                  id: 'compose-btn',
                  label: 'Compose',
                  interactions: { click: { modal: 'compose-dialog' } },
                },
              },
              {
                type: 'dialog',
                props: { id: 'compose-dialog', title: 'Compose' },
                children: [composer],
              },
            ]),
            { freshDatabase: true }
          )
          await executeQuery(SCRIPT_ROWS)
          const errors = watchErrors(page)
          await page.goto('/inbox')
          await scriptItem(page, 'Follow-up').click()
          expect(errors).toEqual([])
          await expect(page).toHaveURL(/\/inbox$/)
          await page.getByRole('button', { name: 'Compose' }).click()
          await expect(
            page.getByRole('dialog').getByRole('textbox', { name: 'Message' })
          ).toHaveValue('')
        })
      }

      // ── Story 3: a misspelled target
      {
        await test.step('APP-PAGES-INTERACTIVE-FILL-008: a target naming no component is refused at startup', async () => {
          await expect(
            startServerWithSchema(
              inboxApp([
                { ...scriptsList(), onRowClick: { type: 'fill', target: 'composr', value: 'x' } },
                composer,
              ]),
              { freshDatabase: true }
            )
          ).rejects.toThrow(/fill[\s\S]*'composr'/)
        })
      }

      // ── Story 4: a fill where it never runs
      {
        await test.step('APP-PAGES-INTERACTIVE-FILL-009: validate refuses a fill on a drawer footer', async () => {
          const refused = await validateConfig(
            drawerFooterConfig({ type: 'fill', target: 'notes', value: '$record.title' })
          )
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('at pages[0].components[0].actions[0].action')
          expect(refused.stderr).not.toContain('Fill Action')
        })
      }
    }
  )
})
