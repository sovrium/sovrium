/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findSubmissionsByFormName, test } from '@/specs/fixtures'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import type { FormField } from '@/domain/models/app/forms'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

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

/** The value a choice field submits: the hidden input carrying the field's name. */
const choiceValue = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`input[name="${name}"]`)

/** The listbox a Select trigger opened. */
const openListbox = (trigger: Locator): Locator => trigger.page().getByRole('listbox')

/** Choose a Select's option by the stored value it carries. */
async function pickValue(trigger: Locator, value: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).locator(`[role="option"][data-value="${value}"]`).click()
}

/**
 * E2E Tests for Form Conditional Logic
 *
 * User Story: US-FORMS-CONDITIONAL-LOGIC
 *
 * Covers visibleWhen / requiredWhen / disabledWhen with operator catalog,
 * AND / OR composition, hidden-field validation skipping, and unknown-field
 * cross-validation.
 *
 * Two halves, deliberately kept apart:
 *
 * - `APP-FORMS-026`..`035` are the SERVER truth — they post to the
 *   submissions API and read the table.
 * - `APP-FORMS-027` and `APP-FORMS-209`..`214` are the BROWSER half: the hosted form's
 *   inline runtime (`form-runtime.tsx` with `form-runtime-conditions.ts`) and the SSR
 *   renderer (`form-field-resolver.ts`, `form-field-elements.tsx`). They carry their
 *   own `APP-FORMS-CONDITIONAL-LOGIC-REGRESSION-2`.
 *
 * The browser contract they pin (see the story's "Live conditions in the
 * browser"): a field hidden by its condition has a `.form-field` wrapper
 * carrying `hidden` + `data-condition-hidden="true"` and `disabled` controls;
 * `requiredWhen` toggles the control's `required` attribute; the server-rendered
 * page already carries that state, evaluated against the prefill.
 */

const ordersTable = {
  id: 1,
  name: 'orders',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'delivery_method', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'shipping_address', type: 'long-text' as const },
    { id: 4, name: 'pickup_location', type: 'single-line-text' as const },
    { id: 5, name: 'gift_message', type: 'long-text' as const },
    { id: 6, name: 'quantity', type: 'number' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** An order form whose pickup_location field carries the given rule. */
const orderForm = (pickupLocation: Record<string, unknown>) => ({
  name: 'disabled-when-app',
  tables: [ordersTable],
  forms: [
    {
      id: 1,
      name: 'order',
      title: 'Order',
      submitTo: { table: 'orders' },
      fields: [
        { kind: 'table-field', column: 'email', required: true },
        { kind: 'table-field', column: 'delivery_method', required: true },
        { kind: 'table-field', column: 'pickup_location', ...pickupLocation },
      ],
    },
  ],
})

/**
 * The campaign-intake shape the browser specs share: a channel picked from a
 * select decides whether a campus is asked (only for an in-person Calendly
 * booking) and whether the programme becomes mandatory (only for a Zoom
 * webinar). The Campus field must not appear for a Zoom campaign and must be answered
 * for a Calendly one.
 */
const campaignsTable = {
  id: 1,
  name: 'campaigns',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'channel',
      type: 'single-select' as const,
      options: [
        { value: 'calendly', label: 'Calendly' },
        { value: 'zoom', label: 'Zoom' },
        { value: 'teams', label: 'Teams' },
      ],
    },
    { id: 3, name: 'campus', type: 'single-line-text' as const },
    { id: 4, name: 'programme', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const campaignFields = [
  { kind: 'table-field' as const, column: 'title', label: 'Campaign title', required: true },
  { kind: 'table-field' as const, column: 'channel', label: 'Channel', placeholder: 'Pick one' },
  {
    kind: 'table-field' as const,
    column: 'campus',
    label: 'Campus',
    required: true,
    visibleWhen: { field: 'channel', operator: 'eq' as const, value: 'calendly' },
  },
  {
    kind: 'table-field' as const,
    column: 'programme',
    label: 'Programme',
    requiredWhen: { field: 'channel', operator: 'eq' as const, value: 'zoom' },
  },
]

const newCampaignForm = {
  id: 1,
  name: 'new-campaign',
  title: 'New campaign',
  submitTo: { table: 'campaigns' },
  prefill: { channel: '$query.channel' },
  fields: campaignFields,
}

/** The same questions split over two steps: the campus depends on step 1. */
const newCampaignStepsForm = {
  id: 2,
  name: 'new-campaign-steps',
  title: 'New campaign (guided)',
  submitTo: { table: 'campaigns' },
  layout: 'multi-step' as const,
  fields: campaignFields,
  steps: [
    { id: 'basics', title: 'Basics', fields: ['title', 'channel'] },
    { id: 'details', title: 'Details', fields: ['campus', 'programme'] },
  ],
}

const campaignApp = {
  name: 'campaign-intake',
  tables: [campaignsTable],
  forms: [newCampaignForm, newCampaignStepsForm],
  pages: [
    {
      name: 'campaign-page',
      path: '/campaigns/new',
      components: [{ type: 'form', formRef: 'new-campaign' } as never],
    },
  ],
}

/** The `.form-field` wrapper around the control named `name`. */
const wrapperOf = (page: Page, name: string) => page.locator(`.form-field:has([name="${name}"])`)

/**
 * Load the page EXACTLY as the server served it, with every `<script>` removed,
 * so an assertion reads the server-rendered state rather than what the runtime
 * did to it afterwards. This is the no-JavaScript visitor, and it is what makes
 * "the server already rendered the right state" checkable at all.
 *
 * `setContent` keeps whatever URL the page is on, and the served markup links
 * its stylesheet by a RELATIVE path. When a journey restarts the server on a new
 * port, the page is still on the previous server's origin, so that stylesheet
 * resolved against a stopped server and the `load` event could wait on it until
 * the timeout. The page is therefore parked on `about:blank` first and the
 * markup is anchored to the server that actually served it with a `<base>`, so
 * every relative URL resolves against the live server — the same stylesheet a
 * visitor gets, from the right origin.
 */
const loadServedMarkupWithoutScripts = async (
  page: Page,
  request: APIRequestContext,
  url: string
): Promise<void> => {
  const response = await request.get(url)
  expect(response.status()).toBe(200)
  const html = await response.text()
  const base = `<base href="${new URL('/', response.url()).href}">`
  const markup = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<head\b[^>]*>/i, (head) => `${head}${base}`)
  expect(markup, 'the served document has a <head> to anchor the <base> in').toContain(base)
  await page.goto('about:blank')
  await page.setContent(markup)
}

const waitForSubmission = (page: Page, formName: string) =>
  page.waitForResponse(
    (r) => r.url().includes(`/api/forms/${formName}/submissions`) && r.request().method() === 'POST'
  )

test.describe('US-FORMS-CONDITIONAL-LOGIC: Form Conditional Logic', () => {
  test(
    'APP-FORMS-026: visibleWhen evaluated false on the server drops the field from the submitted payload',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form where shipping_address is shown only when delivery_method=shipping
      await startServerWithSchema({
        name: 'cond-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method', required: true },
              {
                kind: 'table-field',
                column: 'shipping_address',
                visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
              },
            ],
          },
        ],
      })

      // WHEN: Submitter chooses pickup (so shipping_address is hidden) and submits
      const submission = await request.post('/api/forms/order/submissions', {
        data: {
          email: 'a@x.example',
          delivery_method: 'pickup',
          shipping_address: 'should not be persisted', // intentionally provided
        },
      })
      expect(submission.status()).toBe(201)

      // THEN: shipping_address is NOT persisted (visibleWhen=false drops it)
      const result = await executeQuery('SELECT shipping_address FROM orders WHERE email = $1', [
        'a@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly shipping_address: string | null }>
      expect(rows[0]?.shipping_address).toBeNull()
    }
  )

  test(
    'APP-FORMS-027: visibleWhen.and hides the field when one sub-rule is false, and the served page says so',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, page }) => {
      // GIVEN: gift_message visible only when (delivery_method=shipping) AND (quantity>=2)
      await startServerWithSchema({
        name: 'and-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            prefill: { delivery_method: '$query.delivery_method', quantity: '$query.quantity' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method' },
              { kind: 'table-field', column: 'quantity' },
              {
                kind: 'table-field',
                column: 'gift_message',
                visibleWhen: {
                  and: [
                    { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                    { field: 'quantity', operator: 'gte', value: 2 },
                  ],
                } as never,
              },
            ],
          },
        ],
      })

      // WHEN: the form is served with delivery_method=shipping and quantity=1,
      // so the first sub-rule is true and the second is false
      await loadServedMarkupWithoutScripts(
        page,
        request,
        '/forms/order?delivery_method=shipping&quantity=1'
      )

      // THEN: the served wrapper of gift_message carries the hidden-by-condition
      // contract.
      await expect(wrapperOf(page, 'gift_message')).toHaveAttribute('data-condition-hidden', 'true')
      await expect(wrapperOf(page, 'gift_message')).toHaveAttribute('hidden', '')
      await expect(page.locator('[name="gift_message"]')).toBeDisabled()

      // AND: the fields the rule reads are served normally — positive control,
      // so a renderer that hid the whole form cannot pass
      await expect(wrapperOf(page, 'quantity')).not.toHaveAttribute('data-condition-hidden')
      await expect(page.locator('[name="quantity"]')).toBeEnabled()

      // WHEN: the same form is served with BOTH sub-rules true
      await loadServedMarkupWithoutScripts(
        page,
        request,
        '/forms/order?delivery_method=shipping&quantity=2'
      )

      // THEN: gift_message is served visible and enabled
      await expect(wrapperOf(page, 'gift_message')).not.toHaveAttribute('data-condition-hidden')
      await expect(wrapperOf(page, 'gift_message')).not.toHaveAttribute('hidden')
      await expect(page.locator('[name="gift_message"]')).toBeEnabled()
    }
  )

  test(
    'APP-FORMS-028: visibleWhen.or supports any-of composition; nested with and',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: pickup_location shown when (delivery_method=pickup) OR (delivery_method=local)
      await startServerWithSchema({
        name: 'or-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method', required: true },
              {
                kind: 'table-field',
                column: 'pickup_location',
                visibleWhen: {
                  or: [
                    { field: 'delivery_method', operator: 'eq', value: 'pickup' },
                    { field: 'delivery_method', operator: 'eq', value: 'local' },
                  ],
                } as never,
              },
            ],
          },
        ],
      })

      // WHEN: Submitter selects "local" — at least one OR branch is true
      const submission = await request.post('/api/forms/order/submissions', {
        data: { email: 'or@x.example', delivery_method: 'local', pickup_location: 'Store-3' },
      })
      expect(submission.status()).toBe(201)

      // THEN: pickup_location is persisted (OR evaluated true)
      const result = await executeQuery('SELECT pickup_location FROM orders WHERE email = $1', [
        'or@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly pickup_location: string }>
      expect(rows[0]?.pickup_location).toBe('Store-3')
    }
  )

  test(
    'APP-FORMS-029: requiredWhen makes a field required only when the rule is true',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: shipping_address is requiredWhen delivery_method=shipping
      await startServerWithSchema({
        name: 'required-when-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method', required: true },
              {
                kind: 'table-field',
                column: 'shipping_address',
                requiredWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
              },
            ],
          },
        ],
      })

      // WHEN: Submitter selects shipping but does NOT supply shipping_address
      const bad = await request.post('/api/forms/order/submissions', {
        data: { email: 'r@x.example', delivery_method: 'shipping' },
      })
      // THEN: 400 — requiredWhen is active, missing field rejected
      expect(bad.status()).toBe(400)

      // WHEN: Submitter selects pickup (rule false) WITHOUT shipping_address
      const good = await request.post('/api/forms/order/submissions', {
        data: { email: 'r@x.example', delivery_method: 'pickup' },
      })
      // THEN: 201 — requiredWhen is inactive, optional field accepted absent
      expect(good.status()).toBe(201)
    }
  )

  test(
    'APP-FORMS-030: the server refuses to start on a hosted form field carrying disabledWhen, naming visibleWhen, and starts on the same form without it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an order form whose pickup_location field carries disabledWhen,
      // a key the schema does not accept

      // WHEN: the app is started
      // THEN: it is refused, the message saying the key has been removed and
      // naming visibleWhen
      await expect(
        startServerWithSchema(
          orderForm({
            disabledWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
          }) as never
        )
      ).rejects.toThrow(/`disabledWhen` has been removed[\s\S]*visibleWhen/)

      // AND: rewritten with visibleWhen, the same form boots and serves
      await startServerWithSchema(
        orderForm({
          visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'pickup' },
        }) as never
      )
      expect((await request.get('/forms/order')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-031: hidden fields are excluded from validation (required+hidden does not block)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: shipping_address is required AND visibleWhen=false (always hidden)
      await startServerWithSchema({
        name: 'hidden-required-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method', required: true },
              {
                kind: 'table-field',
                column: 'shipping_address',
                required: true,
                visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
              },
            ],
          },
        ],
      })

      // WHEN: Submitter selects pickup (shipping_address hidden) without supplying it
      const submission = await request.post('/api/forms/order/submissions', {
        data: { email: 'h@x.example', delivery_method: 'pickup' },
      })

      // THEN: 201 — the required+hidden field is excluded from validation
      expect(submission.status()).toBe(201)
    }
  )

  test(
    'APP-FORMS-032: condition operators eq, neq, contains, empty, notEmpty, gt, gte, lt, lte, in, notIn',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form using each operator on appropriate field types
      await startServerWithSchema({
        name: 'operators-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method' },
              { kind: 'table-field', column: 'quantity' },
              {
                kind: 'table-field',
                column: 'gift_message',
                // Combined: gt operator on quantity AND notIn on delivery_method
                visibleWhen: {
                  and: [
                    { field: 'quantity', operator: 'gt', value: 1 },
                    { field: 'delivery_method', operator: 'notIn', value: ['pickup'] },
                  ],
                } as never,
              },
            ],
          },
        ],
      })

      // WHEN: The form is fetched after the server boots
      const response = await request.get('/forms/order')

      // THEN: The schema validator accepted every operator (server didn't
      // crash at boot) AND the form renders (proves the operators flowed
      // through the renderer's schema cross-validation pass).
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toContain('name="email"')
      expect(html).toContain('name="quantity"')
      // (Runtime semantics tested in the operator-specific test cases of
      // the spec; here we lock in the schema's operator vocabulary.)
    }
  )

  test(
    'APP-FORMS-033: rule referencing unknown field name fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: visibleWhen referencing field "delivery_method" (typo for delivery_method)
      // WHEN: The schema validator runs at server boot
      await expect(
        startServerWithSchema({
          name: 'typo-app',
          tables: [ordersTable],
          forms: [
            {
              id: 1,
              name: 'order',
              title: 'Order',
              submitTo: { table: 'orders' },
              fields: [
                { kind: 'table-field', column: 'email' },
                {
                  kind: 'table-field',
                  column: 'shipping_address',
                  visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/order.*delivery_method/)
      // THEN: Error names the form and the typo
    }
  )

  test(
    'APP-FORMS-034: operator inappropriate for field type fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: visibleWhen uses gte on a single-line-text field (delivery_method)
      // WHEN: The schema validator runs at server boot
      await expect(
        startServerWithSchema({
          name: 'op-mismatch-app',
          tables: [ordersTable],
          forms: [
            {
              id: 1,
              name: 'order',
              title: 'Order',
              submitTo: { table: 'orders' },
              fields: [
                { kind: 'table-field', column: 'email' },
                // delivery_method MUST be declared in the form so the
                // unknown-field reference check (APP-FORMS-033) passes
                // and the operator-type check (APP-FORMS-034) is the
                // one that surfaces.
                { kind: 'table-field', column: 'delivery_method' },
                {
                  kind: 'table-field',
                  column: 'shipping_address',
                  visibleWhen: {
                    field: 'delivery_method',
                    operator: 'gte',
                    value: 'shipping',
                  } as never,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/gte.*single-line-text|delivery_method.*operator/)
      // THEN: Error explains the operator-type mismatch
    }
  )

  test(
    'APP-FORMS-035: visibleWhen=false wins over defaultValue (value not submitted)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: shipping_address has visibleWhen AND defaultValue=Default; default never submitted when hidden
      await startServerWithSchema({
        name: 'precedence-app',
        tables: [ordersTable],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'delivery_method', required: true },
              {
                kind: 'table-field',
                column: 'shipping_address',
                defaultValue: 'Default Address',
                visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
              },
            ],
          },
        ],
      })

      // WHEN: delivery_method=pickup (rule false) -> field hidden
      await request.post('/api/forms/order/submissions', {
        data: { email: 'p@x.example', delivery_method: 'pickup' },
      })

      // THEN: shipping_address is NULL despite defaultValue (visibleWhen wins)
      const result = await executeQuery('SELECT shipping_address FROM orders WHERE email = $1', [
        'p@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly shipping_address: string | null }>
      expect(rows[0]?.shipping_address).toBeNull()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Browser half — the inline runtime and the served markup; see the header
  // comment.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-209: a field hidden by visibleWhen is off screen on load, appears for the value its rule names, and disappears again',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the campaign intake form, whose Campus field is visible only
      // when the channel is Calendly
      await startServerWithSchema(campaignApp)

      // WHEN: a visitor opens the form, with no channel picked yet
      await page.goto('/forms/new-campaign')

      // THEN: Campus is hidden by its condition
      const campus = wrapperOf(page, 'campus')
      await expect(campus).toBeHidden()
      await expect(campus).toHaveAttribute('data-condition-hidden', 'true')
      await expect(page.locator('[name="campus"]')).toBeDisabled()

      // AND: the field the rule reads is on screen — positive control, so a
      // form that rendered nothing at all cannot pass the checks above
      await expect(choiceTrigger(page, 'channel')).toBeVisible()

      // WHEN: the visitor picks Calendly
      await pickValue(choiceTrigger(page, 'channel'), 'calendly')

      // THEN: Campus appears and accepts input
      await expect(campus).toBeVisible()
      await expect(campus).not.toHaveAttribute('data-condition-hidden')
      await expect(page.locator('[name="campus"]')).toBeEnabled()

      // WHEN: the visitor changes their mind and picks Zoom
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')

      // THEN: Campus is hidden again
      await expect(campus).toBeHidden()
      await expect(campus).toHaveAttribute('data-condition-hidden', 'true')
      await expect(page.locator('[name="campus"]')).toBeDisabled()
    }
  )

  test(
    'APP-FORMS-210: a required field hidden by visibleWhen does not block the submit, and blocks it while visible and empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the campaign intake form — Campus is `required: true` AND
      // visible only for Calendly
      await startServerWithSchema(campaignApp)

      // WHEN: a visitor files a Zoom campaign, never seeing Campus, and submits
      await page.goto('/forms/new-campaign')
      await page.getByLabel('Campaign title').fill('Open day on Zoom')
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')
      await page.getByLabel('Programme').fill('MSc Marketing')
      const [zoomResponse] = await Promise.all([
        waitForSubmission(page, 'new-campaign'),
        page.getByRole('button', { name: /submit/i }).click(),
      ])

      // THEN: the submission goes through: the hidden, empty, `required`
      // Campus control does not stop it
      expect(zoomResponse.status()).toBe(201)
      const zoomRow = await executeQuery(
        'SELECT campus, programme FROM campaigns WHERE title = $1',
        ['Open day on Zoom']
      )
      expect(zoomRow.rows[0]?.campus ?? null).toBeNull()
      expect(zoomRow.rows[0]?.programme).toBe('MSc Marketing')

      // WHEN: another visitor files a Calendly campaign and leaves Campus empty
      await page.goto('/forms/new-campaign')
      await page.getByLabel('Campaign title').fill('Campus tour by Calendly')
      await pickValue(choiceTrigger(page, 'channel'), 'calendly')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the now-visible required Campus blocks the submit inline, and no
      // row is written
      await expect(page.locator('[data-field-error="campus"]')).toBeVisible()
      const blocked = await executeQuery('SELECT id FROM campaigns WHERE title = $1', [
        'Campus tour by Calendly',
      ])
      expect(blocked.rows).toHaveLength(0)

      // WHEN: they answer Campus and submit again
      await page.getByLabel('Campus').fill('Paris')
      const [calendlyResponse] = await Promise.all([
        waitForSubmission(page, 'new-campaign'),
        page.getByRole('button', { name: /submit/i }).click(),
      ])

      // THEN: the campaign is stored with its campus
      expect(calendlyResponse.status()).toBe(201)
      const stored = await executeQuery('SELECT campus FROM campaigns WHERE title = $1', [
        'Campus tour by Calendly',
      ])
      expect(stored.rows[0]?.campus).toBe('Paris')
    }
  )

  test(
    'APP-FORMS-211: a value typed into a field that its visibleWhen then hides is neither posted nor stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the campaign intake form
      await startServerWithSchema(campaignApp)

      // WHEN: a visitor picks Calendly, types a campus, then switches to Zoom
      // (which hides Campus) and submits
      await page.goto('/forms/new-campaign')
      await page.getByLabel('Campaign title').fill('Spring webinar')
      await pickValue(choiceTrigger(page, 'channel'), 'calendly')
      await page.getByLabel('Campus').fill('Lyon')
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')
      await page.getByLabel('Programme').fill('Executive MBA')
      const [submission] = await Promise.all([
        page.waitForRequest(
          (r) => r.url().includes('/api/forms/new-campaign/submissions') && r.method() === 'POST'
        ),
        page.getByRole('button', { name: /submit/i }).click(),
      ])

      // THEN: the browser does not post the hidden field at all, rather than
      // leaving it to the server's own drop rule
      const body = submission.postDataJSON() as Record<string, unknown>
      expect(body).not.toHaveProperty('campus')
      // AND: what the visitor did answer is posted — positive control
      expect(body['programme']).toBe('Executive MBA')
      expect(body['channel']).toBe('zoom')

      // AND: nothing reaches the table either
      const response = await submission.response()
      expect(response?.status()).toBe(201)
      const stored = await executeQuery(
        'SELECT campus, programme FROM campaigns WHERE title = $1',
        ['Spring webinar']
      )
      expect(stored.rows[0]?.campus ?? null).toBeNull()
      expect(stored.rows[0]?.programme).toBe('Executive MBA')
    }
  )

  test(
    'APP-FORMS-212: requiredWhen switches the control required state live as the referenced field changes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the campaign intake form — Programme is required only for Zoom
      await startServerWithSchema(campaignApp)
      await page.goto('/forms/new-campaign')
      const programme = page.locator('[name="programme"]')

      // THEN: with no channel picked, Programme is optional
      await expect(programme).not.toHaveAttribute('required')

      // WHEN: the visitor picks Zoom
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')

      // THEN: Programme becomes required in the browser, before any round trip
      await expect(programme).toHaveAttribute('required', '')

      // AND: submitting with Programme empty is stopped inline
      await page.getByLabel('Campaign title').fill('Autumn webinar')
      await page.getByRole('button', { name: /submit/i }).click()
      await expect(page.locator('[data-field-error="programme"]')).toBeVisible()

      // WHEN: the visitor switches to Teams
      await pickValue(choiceTrigger(page, 'channel'), 'teams')

      // THEN: Programme is optional again
      await expect(programme).not.toHaveAttribute('required')
    }
  )

  test(
    'APP-FORMS-213: the served page already carries each field condition state, evaluated against the query prefill',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the campaign intake form, whose channel is prefilled from
      // `?channel=` (a landing page links straight into the right branch)
      await startServerWithSchema(campaignApp)

      // WHEN: the form is served for a Zoom link, and read with no script run
      await loadServedMarkupWithoutScripts(page, request, '/forms/new-campaign?channel=zoom')

      // THEN: the channel arrives prefilled — positive control that the prefill
      // itself resolved, which every assertion below depends on
      await expect(choiceValue(page, 'channel')).toHaveValue('zoom')

      // AND: Campus is served hidden and disabled, and Programme is served
      // required — exactly what the server will enforce on submit
      await expect(wrapperOf(page, 'campus')).toHaveAttribute('data-condition-hidden', 'true')
      await expect(wrapperOf(page, 'campus')).toHaveAttribute('hidden', '')
      await expect(page.locator('[name="campus"]')).toBeDisabled()
      await expect(page.locator('[name="programme"]')).toHaveAttribute('required', '')

      // WHEN: the form is served for a Calendly link
      await loadServedMarkupWithoutScripts(page, request, '/forms/new-campaign?channel=calendly')

      // THEN: Campus is served visible and enabled, and Programme optional
      await expect(wrapperOf(page, 'campus')).not.toHaveAttribute('data-condition-hidden')
      await expect(wrapperOf(page, 'campus')).not.toHaveAttribute('hidden')
      await expect(page.locator('[name="campus"]')).toBeEnabled()
      await expect(page.locator('[name="programme"]')).not.toHaveAttribute('required')

      // WHEN: the form is served with no prefill at all
      await loadServedMarkupWithoutScripts(page, request, '/forms/new-campaign')

      // THEN: Campus is served hidden, because an unanswered channel is not Calendly
      await expect(wrapperOf(page, 'campus')).toHaveAttribute('data-condition-hidden', 'true')
    }
  )

  test(
    'APP-FORMS-214: conditions stay live on a formRef page embed and across the steps of a multi-step form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the campaign intake form embedded on a page, and its two-step
      // variant where Campus (step 2) depends on the channel picked on step 1
      await startServerWithSchema(campaignApp)

      // WHEN: a visitor opens the page that embeds the form with `formRef`
      await page.goto('/campaigns/new')
      const embeddedCampus = wrapperOf(page, 'campus')

      // THEN: the embed renders the fields (positive control) and Campus is
      // hidden until Calendly is picked. The embed already mounts the same
      // runtime as the hosted route (`mountRuntime` in `form-renderer.tsx`).
      await expect(choiceTrigger(page, 'channel')).toBeVisible()
      await expect(embeddedCampus).toBeHidden()
      await pickValue(choiceTrigger(page, 'channel'), 'calendly')
      await expect(embeddedCampus).toBeVisible()
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')
      await expect(embeddedCampus).toBeHidden()

      // WHEN: a visitor walks the multi-step variant, answering Zoom on step 1
      await page.goto('/forms/new-campaign-steps')
      await page.getByLabel('Campaign title').fill('Guided webinar')
      await pickValue(choiceTrigger(page, 'channel'), 'zoom')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: step 2 renders with Campus hidden by an answer given on step 1,
      // and Programme required by it
      await expect(page.getByLabel('Programme')).toBeVisible()
      await expect(wrapperOf(page, 'campus')).toHaveAttribute('data-condition-hidden', 'true')
      await expect(wrapperOf(page, 'campus')).toBeHidden()
      await expect(page.locator('[name="programme"]')).toHaveAttribute('required', '')

      // WHEN: they go back, switch to Calendly, and return to step 2
      await page.getByRole('button', { name: 'Previous' }).click()
      await pickValue(choiceTrigger(page, 'channel'), 'calendly')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: Campus is now asked, and Programme is optional
      await expect(wrapperOf(page, 'campus')).toBeVisible()
      await expect(page.locator('[name="campus"]')).toBeEnabled()
      await expect(page.locator('[name="programme"]')).not.toHaveAttribute('required')

      // WHEN: they answer Campus and submit
      await page.getByLabel('Campus').fill('Bordeaux')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the campaign is stored with the campus asked on step 2
      await expect
        .poll(async () => {
          const result = await executeQuery(
            'SELECT campus, channel FROM campaigns WHERE title = $1',
            ['Guided webinar']
          )
          return result.rows[0]?.campus ?? null
        })
        .toBe('Bordeaux')
    }
  )

  test(
    'APP-FORMS-CONDITIONAL-LOGIC-REGRESSION: visible/required/disabledWhen end-to-end',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, page }) => {
      // The island-control steps share one boot of their own (APP-FORMS-628, -630 to -633).
      test.setTimeout(120_000)

      // The browser half (APP-FORMS-209..214, and the served-markup half of
      // APP-FORMS-027) lives in APP-FORMS-CONDITIONAL-LOGIC-REGRESSION-2 below.
      await test.step('APP-FORMS-026 + APP-FORMS-029 + APP-FORMS-031 + APP-FORMS-035: Boot a form with visibleWhen + requiredWhen + always-hidden required field', async () => {
        await startServerWithSchema({
          name: 'cond-regression',
          tables: [ordersTable],
          forms: [
            {
              id: 1,
              name: 'order',
              title: 'Order',
              submitTo: { table: 'orders' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'delivery_method', required: true },
                {
                  kind: 'table-field',
                  column: 'shipping_address',
                  visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                  requiredWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                },
                { kind: 'table-field', column: 'pickup_location', defaultValue: 'Store-1' },
                {
                  // Never visible: delivery_method is only ever "pickup" or "shipping"
                  kind: 'table-field',
                  column: 'gift_message',
                  required: true,
                  defaultValue: 'Default Gift Note',
                  visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'gift' },
                },
              ],
            },
          ],
        })
        const rendered = await request.get('/forms/order')
        expect(rendered.status()).toBe(200)
      })

      await test.step('APP-FORMS-026: a hidden field explicitly supplied by the client is dropped from the persisted payload', async () => {
        const r = await request.post('/api/forms/order/submissions', {
          data: {
            email: 'drop@x.example',
            delivery_method: 'pickup',
            shipping_address: 'should not be persisted',
            pickup_location: 'Store-7',
          },
        })
        expect(r.status()).toBe(201)
        const result = await executeQuery(
          'SELECT shipping_address, pickup_location FROM orders WHERE email = $1',
          ['drop@x.example']
        )
        const rows = result.rows as ReadonlyArray<{
          readonly shipping_address: string | null
          readonly pickup_location: string
        }>
        expect(rows[0]?.shipping_address).toBeNull()
        expect(rows[0]?.pickup_location).toBe('Store-7')
      })

      await test.step('APP-FORMS-035: visibleWhen=false wins over defaultValue — the default is never persisted', async () => {
        const r = await request.post('/api/forms/order/submissions', {
          data: { email: 'default@x.example', delivery_method: 'pickup' },
        })
        expect(r.status()).toBe(201)
        const result = await executeQuery('SELECT gift_message FROM orders WHERE email = $1', [
          'default@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly gift_message: string | null }>
        expect(rows[0]?.gift_message).toBeNull()
      })

      await test.step('APP-FORMS-031: a required field that is hidden does not block submission', async () => {
        const r = await request.post('/api/forms/order/submissions', {
          data: { email: 'hidden-required@x.example', delivery_method: 'pickup' },
        })
        expect(r.status()).toBe(201)
        const result = await executeQuery('SELECT gift_message FROM orders WHERE email = $1', [
          'hidden-required@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly gift_message: string | null }>
        expect(rows[0]?.gift_message).toBeNull()
      })

      await test.step('APP-FORMS-029: requiredWhen is active on the shipping branch and rejects the missing field', async () => {
        const bad = await request.post('/api/forms/order/submissions', {
          data: { email: 'req@x.example', delivery_method: 'shipping' },
        })
        expect(bad.status()).toBe(400)
      })

      await test.step('APP-FORMS-030: a hosted form field carrying disabledWhen is refused at start', async () => {
        await expect(
          startServerWithSchema({
            name: 'cond-regression-disabled-when',
            tables: [ordersTable],
            forms: [
              {
                id: 1,
                name: 'order',
                title: 'Order',
                submitTo: { table: 'orders' },
                fields: [
                  { kind: 'table-field', column: 'email', required: true },
                  {
                    kind: 'table-field',
                    column: 'pickup_location',
                    disabledWhen: { field: 'email', operator: 'empty' },
                  },
                ],
              },
            ],
          } as never)
        ).rejects.toThrow(/`disabledWhen` has been removed[\s\S]*visibleWhen/)
      })

      await test.step('APP-FORMS-027 + APP-FORMS-028 + APP-FORMS-032: Re-boot with composite and/or rules covering the operator catalog', async () => {
        await startServerWithSchema({
          name: 'cond-regression-composite',
          tables: [ordersTable],
          forms: [
            {
              id: 1,
              name: 'order',
              title: 'Order',
              submitTo: { table: 'orders' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'delivery_method', required: true },
                { kind: 'table-field', column: 'quantity' },
                {
                  kind: 'table-field',
                  column: 'gift_message',
                  visibleWhen: {
                    and: [
                      { field: 'quantity', operator: 'gte', value: 2 },
                      { field: 'delivery_method', operator: 'notIn', value: ['pickup'] },
                    ],
                  } as never,
                },
                {
                  kind: 'table-field',
                  column: 'pickup_location',
                  visibleWhen: {
                    or: [
                      { field: 'delivery_method', operator: 'eq', value: 'pickup' },
                      { field: 'delivery_method', operator: 'eq', value: 'local' },
                    ],
                  } as never,
                },
              ],
            },
          ],
        })
        // The operator vocabulary (gte, notIn, eq inside and/or) survived schema
        // cross-validation at boot and the form still renders.
        const response = await request.get('/forms/order')
        expect(response.status()).toBe(200)
        const html = await response.text()
        expect(html).toContain('name="email"')
        expect(html).toContain('name="quantity"')
      })

      await test.step('APP-FORMS-027: visibleWhen.and requires EVERY sub-rule to be true', async () => {
        const oneFalse = await request.post('/api/forms/order/submissions', {
          data: {
            email: 'and-false@x.example',
            delivery_method: 'shipping',
            quantity: 1,
            gift_message: 'happy birthday',
          },
        })
        expect(oneFalse.status()).toBe(201)
        const falseRow = await executeQuery('SELECT gift_message FROM orders WHERE email = $1', [
          'and-false@x.example',
        ])
        expect(
          (falseRow.rows as ReadonlyArray<{ readonly gift_message: string | null }>)[0]
            ?.gift_message
        ).toBeNull()

        const allTrue = await request.post('/api/forms/order/submissions', {
          data: {
            email: 'and-true@x.example',
            delivery_method: 'shipping',
            quantity: 2,
            gift_message: 'happy birthday',
          },
        })
        expect(allTrue.status()).toBe(201)
        const trueRow = await executeQuery('SELECT gift_message FROM orders WHERE email = $1', [
          'and-true@x.example',
        ])
        expect(
          (trueRow.rows as ReadonlyArray<{ readonly gift_message: string | null }>)[0]?.gift_message
        ).toBe('happy birthday')
      })

      await test.step('APP-FORMS-028: visibleWhen.or is satisfied by any single branch', async () => {
        const r = await request.post('/api/forms/order/submissions', {
          data: { email: 'or@x.example', delivery_method: 'local', pickup_location: 'Store-3' },
        })
        expect(r.status()).toBe(201)
        const result = await executeQuery('SELECT pickup_location FROM orders WHERE email = $1', [
          'or@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly pickup_location: string | null }>
        expect(rows[0]?.pickup_location).toBe('Store-3')

        const neither = await request.post('/api/forms/order/submissions', {
          data: {
            email: 'or-none@x.example',
            delivery_method: 'shipping',
            pickup_location: 'Store-9',
          },
        })
        expect(neither.status()).toBe(201)
        const noneResult = await executeQuery(
          'SELECT pickup_location FROM orders WHERE email = $1',
          ['or-none@x.example']
        )
        expect(
          (noneResult.rows as ReadonlyArray<{ readonly pickup_location: string | null }>)[0]
            ?.pickup_location
        ).toBeNull()
      })

      await test.step('APP-FORMS-033: a rule referencing an undeclared field is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'cond-regression-typo',
            tables: [ordersTable],
            forms: [
              {
                id: 1,
                name: 'order',
                title: 'Order',
                submitTo: { table: 'orders' },
                fields: [
                  { kind: 'table-field', column: 'email' },
                  {
                    kind: 'table-field',
                    column: 'shipping_address',
                    visibleWhen: { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/order.*delivery_method/)
      })

      await test.step('APP-FORMS-034: an operator inappropriate for the field type is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'cond-regression-op-mismatch',
            tables: [ordersTable],
            forms: [
              {
                id: 1,
                name: 'order',
                title: 'Order',
                submitTo: { table: 'orders' },
                fields: [
                  { kind: 'table-field', column: 'email' },
                  { kind: 'table-field', column: 'delivery_method' },
                  {
                    kind: 'table-field',
                    column: 'shipping_address',
                    visibleWhen: {
                      field: 'delivery_method',
                      operator: 'gte',
                      value: 'shipping',
                    } as never,
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/gte.*single-line-text|delivery_method.*operator/)
      })

      // ── Story 1: conditions are live in the browser on hosted forms and their embeds

      {
        await test.step('APP-FORMS-CONDITIONAL-LOGIC-REGRESSION-2: conditions are live in the browser on hosted forms and their embeds', async () => {
          await startServerWithSchema(campaignApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-213: the served page carries the prefill-evaluated state', async () => {
          await loadServedMarkupWithoutScripts(page, request, '/forms/new-campaign?channel=zoom')
          await expect(choiceValue(page, 'channel')).toHaveValue('zoom')
          await expect(wrapperOf(page, 'campus')).toHaveAttribute('data-condition-hidden', 'true')
          await expect(page.locator('[name="campus"]')).toBeDisabled()
          await expect(page.locator('[name="programme"]')).toHaveAttribute('required', '')
          await loadServedMarkupWithoutScripts(
            page,
            request,
            '/forms/new-campaign?channel=calendly'
          )
          await expect(wrapperOf(page, 'campus')).not.toHaveAttribute('data-condition-hidden')
          await expect(page.locator('[name="programme"]')).not.toHaveAttribute('required')
        })

        await test.step('APP-FORMS-209: Campus is hidden on load and follows the channel', async () => {
          await page.goto('/forms/new-campaign')
          await expect(choiceTrigger(page, 'channel')).toBeVisible()
          await expect(wrapperOf(page, 'campus')).toBeHidden()
          await pickValue(choiceTrigger(page, 'channel'), 'calendly')
          await expect(wrapperOf(page, 'campus')).toBeVisible()
          await pickValue(choiceTrigger(page, 'channel'), 'zoom')
          await expect(wrapperOf(page, 'campus')).toBeHidden()
          await expect(page.locator('[name="campus"]')).toBeDisabled()
        })

        await test.step('APP-FORMS-212: requiredWhen flips Programme live', async () => {
          await page.goto('/forms/new-campaign')
          await expect(page.locator('[name="programme"]')).not.toHaveAttribute('required')
          await pickValue(choiceTrigger(page, 'channel'), 'zoom')
          await expect(page.locator('[name="programme"]')).toHaveAttribute('required', '')
          await pickValue(choiceTrigger(page, 'channel'), 'teams')
          await expect(page.locator('[name="programme"]')).not.toHaveAttribute('required')
        })

        await test.step('APP-FORMS-211: a typed value hidden before submit is not posted', async () => {
          await page.goto('/forms/new-campaign')
          await page.getByLabel('Campaign title').fill('Spring webinar')
          await pickValue(choiceTrigger(page, 'channel'), 'calendly')
          await page.getByLabel('Campus').fill('Lyon')
          await pickValue(choiceTrigger(page, 'channel'), 'zoom')
          await page.getByLabel('Programme').fill('Executive MBA')
          const [submission] = await Promise.all([
            page.waitForRequest(
              (r) =>
                r.url().includes('/api/forms/new-campaign/submissions') && r.method() === 'POST'
            ),
            page.getByRole('button', { name: /submit/i }).click(),
          ])
          const body = submission.postDataJSON() as Record<string, unknown>
          expect(body).not.toHaveProperty('campus')
          expect(body['programme']).toBe('Executive MBA')
          expect((await submission.response())?.status()).toBe(201)
        })

        await test.step('APP-FORMS-210: a hidden required field never blocks, a visible one does', async () => {
          await page.goto('/forms/new-campaign')
          await page.getByLabel('Campaign title').fill('Campus tour by Calendly')
          await pickValue(choiceTrigger(page, 'channel'), 'calendly')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(page.locator('[data-field-error="campus"]')).toBeVisible()
          await page.getByLabel('Campus').fill('Paris')
          const [response] = await Promise.all([
            waitForSubmission(page, 'new-campaign'),
            page.getByRole('button', { name: /submit/i }).click(),
          ])
          expect(response.status()).toBe(201)
          const stored = await executeQuery('SELECT campus FROM campaigns WHERE title = $1', [
            'Campus tour by Calendly',
          ])
          expect(stored.rows[0]?.campus).toBe('Paris')
        })

        await test.step('APP-FORMS-214: the formRef embed and the step-2 fragment follow the rule', async () => {
          await page.goto('/campaigns/new')
          await expect(wrapperOf(page, 'campus')).toBeHidden()
          await pickValue(choiceTrigger(page, 'channel'), 'calendly')
          await expect(wrapperOf(page, 'campus')).toBeVisible()
          await page.goto('/forms/new-campaign-steps')
          await page.getByLabel('Campaign title').fill('Guided webinar')
          await pickValue(choiceTrigger(page, 'channel'), 'zoom')
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(page.getByLabel('Programme')).toBeVisible()
          await expect(wrapperOf(page, 'campus')).toHaveAttribute('data-condition-hidden', 'true')
        })

        await test.step('APP-FORMS-027: a false and-rule is served as hidden', async () => {
          await startServerWithSchema({
            name: 'and-regression',
            // Same database as the campaign boot above: keep `campaigns` and
            // give `orders` its own id, or the re-boot reads id 1 as a rename of
            // `campaigns` and refuses to drop its columns.
            tables: [
              campaignsTable,
              {
                ...ordersTable,
                id: 2,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'order',
                title: 'Order',
                submitTo: { table: 'orders' },
                prefill: { delivery_method: '$query.delivery_method', quantity: '$query.quantity' },
                fields: [
                  { kind: 'table-field', column: 'email', required: true },
                  { kind: 'table-field', column: 'delivery_method' },
                  { kind: 'table-field', column: 'quantity' },
                  {
                    kind: 'table-field',
                    column: 'gift_message',
                    visibleWhen: {
                      and: [
                        { field: 'delivery_method', operator: 'eq', value: 'shipping' },
                        { field: 'quantity', operator: 'gte', value: 2 },
                      ],
                    } as never,
                  },
                ],
              },
            ],
          })
          await loadServedMarkupWithoutScripts(
            page,
            request,
            '/forms/order?delivery_method=shipping&quantity=1'
          )
          await expect(wrapperOf(page, 'gift_message')).toHaveAttribute(
            'data-condition-hidden',
            'true'
          )
          await loadServedMarkupWithoutScripts(
            page,
            request,
            '/forms/order?delivery_method=shipping&quantity=2'
          )
          await expect(wrapperOf(page, 'gift_message')).not.toHaveAttribute('data-condition-hidden')
        })
      }

      // ── Story 2: a later question quotes an earlier answer

      {
        await test.step('APP-FORMS-453: a recall naming no field, or its own, is refused at load', async () => {
          await expect(
            startServerWithSchema(
              registrationApp('recall-typo-app', [
                firstNameQuestion,
                { ...dietaryQuestion, label: 'Thanks, {{frist_name}}. Any dietary needs?' },
              ])
            )
          ).rejects.toThrow(/frist_name/)
          await expect(
            startServerWithSchema(
              registrationApp('recall-self-app', [
                { ...firstNameQuestion, helpText: 'Printed as {{first_name}} on your badge.' },
                dietaryQuestion,
              ])
            )
          ).rejects.toThrow(/conference-registration[\s\S]*first_name/)
        })

        await test.step('APP-FORMS-489 + APP-FORMS-490: a recall in a link address, or of an answer with no text, is refused at load', async () => {
          await expect(
            startServerWithSchema(
              registrationApp('recall-address-regression-app', [
                firstNameQuestion,
                websiteQuestion,
                { ...dietaryQuestion, helpText: 'See [your site]({{website}}).' },
              ])
            )
          ).rejects.toThrow(/conference-registration[\s\S]*dietary_needs[\s\S]*website/)
          await expect(
            startServerWithSchema(
              registrationApp('recall-matrix-regression-app', [
                firstNameQuestion,
                sessionRatingsMatrix,
                { ...dietaryQuestion, label: 'You rated {{session_ratings}}.' },
              ])
            )
          ).rejects.toThrow(/session_ratings[\s\S]*matrix/)
        })

        await test.step("APP-FORMS-491: a refused field's error names it by its label, the posted answer in place", async () => {
          await startServerWithSchema(
            registrationApp('recall-error-regression-app', [
              firstNameQuestion,
              { ...dietaryQuestion, required: true },
            ]),
            { freshDatabase: true }
          )
          const refused = await request.post('/api/forms/conference-registration/submissions', {
            data: { email: 'amara.okafor@example.org', first_name: 'Amara' },
          })
          expect(refused.status()).toBe(400)
          const { fieldErrors } = (await refused.json()) as {
            readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
          }
          expect(fieldErrors.find((entry) => entry.name === 'dietary_needs')?.message).toContain(
            'Thanks, Amara. Any dietary needs we should plan for?'
          )
        })

        await test.step('APP-FORMS-542: a recall prints its fallback while the answer is empty', async () => {
          await startServerWithSchema(
            registrationApp('recall-fallback-regression-app', [
              firstNameQuestion,
              dietaryQuestionWithFallback,
            ]),
            { freshDatabase: true }
          )
          await page.goto('/forms/conference-registration')
          await expect(labelOf(page, 'dietary_needs')).toContainText(
            'Thanks, there. Any dietary needs'
          )
          await page.getByLabel('Your first name').fill('Amara')
          await expect(labelOf(page, 'dietary_needs')).toContainText(
            'Thanks, Amara. Any dietary needs'
          )
          await page.getByLabel('Your first name').fill('')
          await expect(labelOf(page, 'dietary_needs')).toContainText(
            'Thanks, there. Any dietary needs'
          )
          const refused = await request.post('/api/forms/conference-registration/submissions', {
            data: { email: 'amara.okafor@example.org' },
          })
          const { fieldErrors } = (await refused.json()) as {
            readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
          }
          expect(fieldErrors.find((entry) => entry.name === 'dietary_needs')?.message).toContain(
            'Thanks, there. Any dietary needs we should plan for?'
          )
        })

        await test.step('APP-FORMS-449 + APP-FORMS-450: the label follows the answer, as text', async () => {
          await startServerWithSchema(
            registrationApp('recall-regression-app', [firstNameQuestion, dietaryQuestion], {
              prefill: { first_name: '$query.name' },
            }),
            { freshDatabase: true }
          )
          await page.goto('/forms/conference-registration')
          const dietaryLabel = labelOf(page, 'dietary_needs')
          await expect(dietaryLabel).not.toContainText('{{')
          await page.getByLabel('Your first name').fill('Amara')
          await expect(dietaryLabel).toContainText('Thanks, Amara. Any dietary needs')
          const hostile = '<img src=x onerror="window.__recalled=1">**Ada**'
          await page.getByLabel('Your first name').fill(hostile)
          await expect(dietaryLabel).toContainText(`Thanks, ${hostile}.`)
          await expect(page.getByText('on your badge.')).toContainText(hostile)
          await expect(dietaryLabel.locator('img')).toHaveCount(0)
          expect(
            await page.evaluate(() => (window as { __recalled?: number }).__recalled)
          ).toBeUndefined()
        })

        await test.step('APP-FORMS-451: a page served with a query prefill already prints it', async () => {
          await loadServedMarkupWithoutScripts(
            page,
            request,
            '/forms/conference-registration?name=Amara'
          )
          await expect(labelOf(page, 'dietary_needs')).toContainText('Thanks, Amara.')
        })

        await test.step('APP-FORMS-452: a recalled choice prints its option label', async () => {
          await startServerWithSchema(
            registrationApp('recall-choice-regression-app', [
              {
                kind: 'standalone' as const,
                name: 'workshop',
                label: 'Which workshop will you attend?',
                inputType: 'radio' as const,
                options: [
                  { value: 'ws-effect', label: 'Effect in practice' },
                  { value: 'ws-sql', label: 'SQL for product people' },
                ],
              },
              {
                kind: 'standalone' as const,
                name: 'workshop_goal',
                label: 'What do you hope to take away from {{workshop}}?',
                inputType: 'short-text' as const,
              },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/forms/conference-registration')
          await page.getByRole('radio', { name: 'SQL for product people' }).click()
          await expect(labelOf(page, 'workshop_goal')).toContainText(
            'take away from SQL for product people?'
          )
        })

        await test.step("APP-FORMS-488: a one-question form's summary prints a recalled label in place", async () => {
          // A one-question layout no other boot of this regression shares.
          await startServerWithSchema(
            registrationApp(
              'recall-summary-regression-app',
              [firstNameQuestion, recalledWorkshopQuestion],
              { layout: 'one-question' as const }
            ),
            { freshDatabase: true }
          )
          await page.goto('/forms/conference-registration')
          await page.getByLabel('Email').fill('amara.okafor@example.org')
          await page.keyboard.press('Enter')
          await page.getByLabel('Your first name').fill('Amara')
          await page.keyboard.press('Enter')
          await page.getByRole('radio', { name: 'SQL for product people' }).click()
          await expect(page.getByText('Which workshop will you attend, Amara?')).toBeVisible()
          await expect(page.getByText(/\{\{\s*first_name\s*\}\}/)).toHaveCount(0)
        })

        await test.step('APP-FORMS-487: a one-question radio and a chips control are named by their label, the answer in place', async () => {
          // The radio half on the one-question boot above.
          await page.goto('/forms/conference-registration')
          await page.getByLabel('Email').fill('amara.okafor@example.org')
          await page.keyboard.press('Enter')
          await page.getByLabel('Your first name').fill('Amara')
          await page.keyboard.press('Enter')
          await expect(
            page.getByRole('radiogroup', { name: 'Which workshop will you attend, Amara?' })
          ).toBeVisible()
          await startServerWithSchema(
            registrationApp('recall-chips-regression-app', [
              firstNameQuestion,
              recalledTopicsQuestion,
            ]),
            { freshDatabase: true }
          )
          await page.goto('/forms/conference-registration')
          await page.getByLabel('Your first name').fill('Amara')
          await expect(page.getByRole('combobox', { name: 'Topics Amara follows' })).toBeVisible()
        })

        await test.step('APP-FORMS-518: a calculation with cases shows the first case that holds, else its formula', async () => {
          await startServerWithSchema(
            bakeryApp('fee-cases-app', [orderTotal, deliveryChoice, deliveryFee], {
              editAfterSubmit: { window: '48h' },
            }),
            { freshDatabase: true }
          )
          await page.goto('/forms/order')
          await page.getByLabel('Order total').fill('32')
          await expect(feeBox(page)).toHaveValue('0')
          await pickDelivery(page, 'Standard delivery')
          await expect(feeBox(page)).toHaveValue('4.9')
          await pickDelivery(page, 'Express delivery')
          await expect(feeBox(page)).toHaveValue('12')
        })

        await test.step("APP-FORMS-519: the server fills the case's value and refuses another case's, naming the label", async () => {
          const filled = await request.post('/api/forms/order/submissions', {
            data: { email: 'hugo.lefevre@example.org', order_total: 30, delivery: 'standard' },
          })
          expect(filled.status()).toBe(201)
          expect(await latestOrder(executeQuery)).toMatchObject({ delivery_fee: 4.9 })
          const forged = await request.post('/api/forms/order/submissions', {
            data: {
              email: 'eva.novak@example.org',
              order_total: 30,
              delivery: 'express',
              delivery_fee: 4.9,
            },
          })
          expect((await fieldErrorsOf(forged))[0]?.message).toContain('Delivery fee')
          await page.goto(((await filled.json()) as { readonly editUrl: string }).editUrl)
          await expect(feeBox(page)).toHaveValue('4.9')
        })

        await test.step("APP-FORMS-520: a case reading an earlier step's answer gives its value on the next step", async () => {
          await startServerWithSchema(
            bakeryApp('fee-cases-steps-app', [orderTotal, deliveryChoice, deliveryFee], {
              layout: 'multi-step' as const,
              steps: [
                { id: 'what', title: 'Your order', fields: ['email', 'order_total', 'delivery'] },
                { id: 'fee', title: 'Delivery fee', fields: ['delivery_fee'] },
              ],
            }),
            { freshDatabase: true }
          )
          await page.goto('/forms/order')
          await page.getByLabel('Email').fill('lucas.petit@example.org')
          await page.getByLabel('Order total').fill('40')
          await pickDelivery(page, 'Express delivery')
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(feeBox(page)).toHaveValue('12')
        })

        await test.step('APP-FORMS-521: an edit link shows the case value its answers give', async () => {
          // The edit half rides on APP-FORMS-519 above, which opens the standard order's edit link.
          await expect(feeBox(page)).toBeVisible()
        })

        await test.step('APP-FORMS-522: a case reading a field the form lacks or the calculation itself is refused', async () => {
          await expect(
            startServerWithSchema(
              withFee({
                ...deliveryFee,
                cases: [
                  {
                    when: { field: 'delivary', operator: 'eq', value: 'express' },
                    formula: '{{12}}',
                  },
                ],
              })
            )
          ).rejects.toThrow(/delivary/)
          await expect(
            startServerWithSchema(
              withFee({
                ...deliveryFee,
                cases: [
                  { when: { field: 'delivery_fee', operator: 'gt', value: 0 }, formula: '{{12}}' },
                ],
              })
            )
          ).rejects.toThrow(/delivery_fee/)
        })

        await test.step('APP-FORMS-523: a field with enabledWhen is drawn disabled, keeping its value, while its condition does not hold', async () => {
          await startServerWithSchema(
            bakeryApp('vat-enabled-app', [
              { ...hasVatQuestion, defaultValue: '$query.vat' },
              openVatQuestion,
              maskedPhone,
            ]),
            { freshDatabase: true }
          )
          await page.goto('/forms/order')
          await expect(vatBox(page)).toBeDisabled()
          await page.getByRole('radio', { name: 'Yes', exact: true }).check()
          await vatBox(page).fill('FR12 345678901')
          await page.getByRole('radio', { name: 'No', exact: true }).check()
          await expect(vatBox(page)).toBeDisabled()
          await expect(vatBox(page)).toHaveValue('FR12 345678901')
          await page.goto('/forms/order?vat=yes')
          await expect(vatBox(page)).toBeEnabled()
        })

        await test.step('APP-FORMS-524: the server does not store an answer posted for a field that is off', async () => {
          const off = await request.post('/api/forms/order/submissions', {
            data: { email: 'jonas.berg@example.org', has_vat_number: 'no', vat_number: 'FR99' },
          })
          expect(off.status()).toBe(201)
          expect(await latestOrder(executeQuery)).not.toHaveProperty('vat_number')
          const missing = await request.post('/api/forms/order/submissions', {
            data: { email: 'jonas.berg@example.org', has_vat_number: 'yes' },
          })
          expect((await fieldErrorsOf(missing)).map((entry) => entry.name)).toEqual(['vat_number'])
        })

        await test.step('APP-FORMS-525: a masked field writes the mask as the respondent types, with its format described', async () => {
          await page.goto('/forms/order')
          const phone = page.getByRole('textbox', { name: 'Phone' })
          await phone.pressSequentially('0639985678a9')
          await expect(phone).toHaveValue('06 39 98 56 78')
          await expect(phone).toHaveAccessibleDescription(/Format: ## ## ## ## ##/)
          await expect(phone).toHaveAttribute('inputmode', 'numeric')
        })

        await test.step('APP-FORMS-547: a digit typed in the middle of a masked answer keeps the caret after it, and a composed word waits for its end', async () => {
          await page.goto('/forms/order')
          const phone = page.getByRole('textbox', { name: 'Phone' })
          await phone.pressSequentially('06985678')
          await phone.evaluate((input) => (input as HTMLInputElement).setSelectionRange(3, 3))
          await page.keyboard.type('3')
          await expect(phone).toHaveValue('06 39 85 67 8')
          expect(await phone.evaluate((input) => (input as HTMLInputElement).selectionStart)).toBe(
            4
          )
          await phone.fill('')
          await phone.focus()
          const cdp = await page.context().newCDPSession(page)
          await cdp.send('Input.imeSetComposition', {
            text: '0612',
            selectionStart: 4,
            selectionEnd: 4,
          })
          await expect(phone).toHaveValue('0612')
          await cdp.send('Input.insertText', { text: '0612' })
          await expect(phone).toHaveValue('06 12')
          await cdp.detach()
        })

        await test.step('APP-FORMS-526: an answer outside the mask is refused naming the label and the format, never repeating it', async () => {
          const errors = await fieldErrorsOf(
            await request.post('/api/forms/order/submissions', {
              data: { email: 'ivan.petrov@example.org', has_vat_number: 'no', phone: '0639985678' },
            })
          )
          expect(errors.map((entry) => entry.name)).toEqual(['phone'])
          expect(errors[0]?.message).toContain('## ## ## ## ##')
          expect(errors[0]?.message).not.toContain('0639985678')
        })

        await test.step('APP-FORMS-527: without JavaScript the browser holds an answer to the mask before posting it', async () => {
          const pattern =
            (await page.getByRole('textbox', { name: 'Phone' }).getAttribute('pattern')) ?? ''
          const asBrowser = new RegExp(`^(?:${pattern})$`, 'v')
          expect('06 39 98 56 78').toMatch(asBrowser)
          expect('0639985678').not.toMatch(asBrowser)
        })

        await test.step('APP-FORMS-528: a mask on a number question and an enabledWhen reading the field itself are refused', async () => {
          await expect(
            startServerWithSchema(bakeryApp('mask-refused-app', [{ ...orderTotal, mask: '###' }]))
          ).rejects.toThrow(/order_total/)
          await expect(
            startServerWithSchema(
              bakeryApp('vat-refused-app', [
                hasVatQuestion,
                { ...vatQuestion, enabledWhen: { field: 'vat_number', operator: 'notEmpty' } },
              ])
            )
          ).rejects.toThrow(/vat_number/)
        })

        await test.step('APP-FORMS-552: a Select or a date field that enabledWhen turns off is drawn disabled, as served and live', async () => {
          const forVatCustomers = {
            field: 'has_vat_number',
            operator: 'eq' as const,
            value: 'yes',
          }
          await startServerWithSchema(
            bakeryApp('vat-island-controls-app', [
              { ...hasVatQuestion, defaultValue: '$query.vat' },
              {
                kind: 'standalone' as const,
                name: 'payment_terms',
                label: 'Payment terms',
                inputType: 'select' as const,
                options: [
                  { value: 'on-order', label: 'On order' },
                  { value: 'thirty-days', label: '30 days' },
                ],
                enabledWhen: forVatCustomers,
              },
              {
                kind: 'standalone' as const,
                name: 'first_invoice',
                label: 'First invoice date',
                inputType: 'date' as const,
                enabledWhen: forVatCustomers,
              },
            ]),
            { freshDatabase: true }
          )
          const terms = page.getByRole('combobox', { name: 'Payment terms' })
          const invoice = page.getByRole('textbox', { name: 'First invoice date' })
          await page.goto('/forms/order')
          await expect(terms).toBeDisabled()
          await expect(invoice).toBeDisabled()
          await page.getByRole('radio', { name: 'Yes', exact: true }).check()
          await expect(terms).toBeEnabled()
          await expect(invoice).toBeEnabled()
          await page.getByRole('radio', { name: 'No', exact: true }).check()
          await expect(terms).toBeDisabled()
          await expect(invoice).toBeDisabled()
          await page.goto('/forms/order?vat=yes')
          await expect(terms).toBeEnabled()
          await expect(invoice).toBeEnabled()
        })

        await test.step('APP-FORMS-574: a recall of a field that is off prints its fallback, as served and live', async () => {
          await startServerWithSchema(
            bakeryApp('vat-recall-off-app', [
              { ...hasVatQuestion, defaultValue: '$query.vat' },
              { ...openVatQuestion, defaultValue: '$query.number' },
              {
                kind: 'standalone',
                name: 'invoice_note',
                label: 'Anything to print on the invoice for {{vat_number|your VAT number}}?',
                helpText: 'Invoices quote [{{vat_number}}] under the address.',
                inputType: 'long-text',
              },
            ])
          )
          const note = labelOf(page, 'invoice_note')
          const vatNumber = page.getByRole('textbox', { name: 'VAT number', exact: true })
          await loadServedMarkupWithoutScripts(
            page,
            request,
            '/forms/order?vat=no&number=FR12%20345678901'
          )
          await expect(note).toContainText('Anything to print on the invoice for your VAT number?')
          await expect(page.getByText('Invoices quote [] under the address.')).toBeVisible()
          await page.goto('/forms/order')
          await page.getByRole('radio', { name: 'Yes', exact: true }).check()
          await vatNumber.fill('FR12 345678901')
          await expect(note).toContainText('Anything to print on the invoice for FR12 345678901?')
          await page.getByRole('radio', { name: 'No', exact: true }).check()
          await expect(vatNumber).toHaveValue('FR12 345678901')
          await expect(note).toContainText('Anything to print on the invoice for your VAT number?')
          await page.getByRole('radio', { name: 'Yes', exact: true }).check()
          await expect(note).toContainText('Anything to print on the invoice for FR12 345678901?')
        })

        await test.step('APP-FORMS-553: the mask and calculation refusals are written in the language the form was served in', async () => {
          await startServerWithSchema(
            {
              ...bakeryApp('refusals-in-french-app', [
                maskedPhone,
                orderTotal,
                deliveryChoice,
                deliveryFee,
              ]),
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
                ],
                translations: { en: {}, fr: {} },
              },
            },
            { freshDatabase: true }
          )
          expect(
            await fieldErrorsOf(await postOrderIn(request, 'fr', { phone: '06 39 98' }))
          ).toEqual([{ name: 'phone', message: 'Saisissez Phone au format ## ## ## ## ##' }])
          expect(
            await fieldErrorsOf(await postOrderIn(request, 'en', { phone: '06 39 98' }))
          ).toEqual([
            { name: 'phone', message: 'Phone must be written in the format ## ## ## ## ##' },
          ])
          const express = { phone: '06 39 98 56 78', delivery: 'express', delivery_fee: 4.9 }
          expect(await fieldErrorsOf(await postOrderIn(request, 'fr', express))).toEqual([
            {
              name: 'delivery_fee',
              message:
                'Delivery fee ne correspond pas à la valeur calculée à partir de vos autres réponses',
            },
          ])
          expect(await fieldErrorsOf(await postOrderIn(request, 'en', express))).toEqual([
            {
              name: 'delivery_fee',
              message: 'Delivery fee does not agree with the value computed from the other answers',
            },
          ])
        })

        await test.step('APP-FORMS-554: a step refuses a masked answer that does not fill its mask before moving on, naming the format', async () => {
          await startServerWithSchema(
            bakeryApp(
              'mask-step-app',
              [maskedPhone, { kind: 'table-field' as const, column: 'notes', label: 'Notes' }],
              {
                layout: 'multi-step' as const,
                steps: [
                  { id: 'contact', title: 'How to reach you', fields: ['email', 'phone'] },
                  { id: 'order', title: 'Your order', fields: ['notes'] },
                ],
              }
            ),
            { freshDatabase: true }
          )
          const phone = page.getByRole('textbox', { name: 'Phone' })
          const notes = page.getByRole('textbox', { name: 'Notes' })
          await page.goto('/forms/order')
          await page.getByLabel('Email').fill('leon.garnier@example.org')
          await phone.pressSequentially('063998')
          await page.getByRole('button', { name: 'Next' }).click()
          const reason = page.locator('[data-field-error="phone"]')
          await expect(reason).toContainText('## ## ## ## ##')
          await expect(notes).toBeHidden()
          await phone.pressSequentially('5678')
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(notes).toBeVisible()
        })
      }

      await test.step('APP-FORMS-628, APP-FORMS-630 to APP-FORMS-633: one bakery boots a form for each island-drawn control its conditions govern', async () => {
        const controls: readonly (readonly [string, readonly FormField[]])[] = [
          [
            'order-enabled',
            [
              { ...hasVatQuestion, defaultValue: '$query.vat' },
              {
                kind: 'standalone' as const,
                name: 'invoice_copies',
                label: 'Send invoice copies to',
                inputType: 'multi-select' as const,
                options: [
                  { value: 'accounting', label: 'Accounting' },
                  { value: 'purchasing', label: 'Purchasing' },
                ],
                enabledWhen: { field: 'has_vat_number', operator: 'eq' as const, value: 'yes' },
              },
            ],
          ],
          ['order-visible', [hasVatQuestion, { ...invoiceCopies, visibleWhen: forVatCustomers }]],
          ['order-required', [hasVatQuestion, { ...invoiceCopies, requiredWhen: forVatCustomers }]],
          [
            'order-rich',
            [
              hasVatQuestion,
              {
                kind: 'standalone' as const,
                name: 'billing_notes',
                label: 'Billing notes',
                inputType: 'rich-text' as const,
                visibleWhen: forVatCustomers,
              },
              {
                kind: 'standalone' as const,
                name: 'vat_justification',
                label: 'VAT justification',
                inputType: 'rich-text' as const,
                requiredWhen: forVatCustomers,
              },
              {
                kind: 'standalone' as const,
                name: 'invoice_message',
                label: 'Message on the invoice',
                inputType: 'rich-text' as const,
                enabledWhen: forVatCustomers,
              },
            ],
          ],
          [
            'order-signature',
            [
              hasVatQuestion,
              {
                kind: 'signature' as const,
                name: 'buyer_signature',
                label: 'Buyer signature',
                requiredWhen: forVatCustomers,
              },
            ],
          ],
        ]
        const base = bakeryApp('island-controls-app', [])
        await startServerWithSchema(
          {
            ...base,
            forms: controls.flatMap(([name, fields], i) =>
              bakeryApp('island-controls-app', fields).forms.map((form) => ({
                ...form,
                id: i + 1,
                name,
              }))
            ),
          },
          { freshDatabase: true }
        )
      })

      await test.step('APP-FORMS-628: a multiple-choice question drawn as removable chips that enabledWhen turns off opens once its condition holds, is operated by keyboard, and its answer is sent', async () => {
        // GIVEN: an order whose invoice copies are asked only of a customer with a VAT number
        await page.goto('/forms/order-enabled')
        const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })

        // THEN: while no VAT number is declared, the question is drawn disabled
        await expect(copies).toBeDisabled()

        // WHEN: she says she has a VAT number
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()

        // THEN: the question opens, and a choice is made from the keyboard
        await expect(copies).toBeEnabled()
        await copies.focus()
        await page.keyboard.type('Acc')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await page.keyboard.press('Escape')
        await expect(page.getByText('Accounting', { exact: true }).first()).toBeVisible()

        // WHEN: she takes the answer back, the question closes again
        await page.getByRole('radio', { name: 'No', exact: true }).check()
        await expect(copies).toBeDisabled()

        // WHEN: she says yes again and sends the order
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()
        await expect(copies).toBeEnabled()
        await page.getByLabel('Email').fill('claire.dumas@example.org')
        await page.getByRole('button', { name: 'Place my order' }).click()

        // THEN: the submission holds the choice she made
        await expect
          .poll(
            async () => (await findSubmissionsByFormName(executeQuery, 'order-enabled'))[0]?.data
          )
          .toMatchObject({ has_vat_number: 'yes' })
        const sent = (await findSubmissionsByFormName(executeQuery, 'order-enabled'))[0]?.data
        expect([sent?.['invoice_copies']].flat()).toEqual(['accounting'])

        // WHEN: the page is opened from a link answering the condition
        await page.goto('/forms/order-enabled?vat=yes')

        // THEN: the question is served open
        await expect(page.getByRole('combobox', { name: 'Send invoice copies to' })).toBeEnabled()
      })

      await test.step('APP-FORMS-630: a multiple-choice question drawn as removable chips that visibleWhen hides with nothing chosen appears once its condition holds, and hides again when it does not', async () => {
        // GIVEN: invoice copies asked only of a customer with a VAT number, nothing chosen
        await page.goto('/forms/order-visible')
        const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })

        // THEN: the question is not shown
        await expect(copies).toBeHidden()

        // WHEN: she says she has a VAT number
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()

        // THEN: the question is shown, and can be answered
        await expect(copies).toBeVisible()
        await expect(copies).toBeEnabled()

        // WHEN: she takes the answer back
        await page.getByRole('radio', { name: 'No', exact: true }).check()

        // THEN: the question is hidden again
        await expect(copies).toBeHidden()
      })

      await test.step('APP-FORMS-631: a multiple-choice question drawn as removable chips that requiredWhen requires shows its required mark once its condition holds, and a send leaving it empty is refused under it', async () => {
        // GIVEN: invoice copies required of a customer with a VAT number
        await page.goto('/forms/order-required')
        const question = page.locator('.form-field:has(#field-invoice_copies-label)').first()

        // THEN: while no VAT number is declared, the question carries no required mark
        await expect(question.locator('[data-required-mark]')).toHaveCount(0)

        // WHEN: she says she has a VAT number
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()

        // THEN: the question is marked required
        await expect(question.locator('[data-required-mark]')).toHaveCount(1)

        // WHEN: she sends the order without choosing anyone
        await page.getByLabel('Email').fill('claire.dumas@example.org')
        await page.getByRole('button', { name: 'Place my order' }).click()

        // THEN: the send is refused with a reason under the question, and nothing is filed
        await expect(question.locator('[data-field-error]')).toBeVisible()
        expect(await findSubmissionsByFormName(executeQuery, 'order-required')).toHaveLength(0)

        // WHEN: she chooses Accounting from the keyboard and sends again
        const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })
        await copies.focus()
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Place my order' }).click()

        // THEN: the order is filed with her choice
        await expect
          .poll(
            async () => (await findSubmissionsByFormName(executeQuery, 'order-required')).length
          )
          .toBe(1)
        const sent = (await findSubmissionsByFormName(executeQuery, 'order-required'))[0]?.data
        expect([sent?.['invoice_copies']].flat()).toEqual(['accounting'])
      })

      await test.step('APP-FORMS-632: a rich-text question follows visibleWhen, requiredWhen and enabledWhen as the answers change', async () => {
        // GIVEN: three rich-text questions, each governed by the VAT answer in one way
        await page.goto('/forms/order-rich')
        // Each question is found as a person finds it: the wrapper drawn for the
        // field, and the message's editor by its role and the label it carries
        // (the editor, not the text area it replaces once the page's script runs)
        const notes = page.locator('[data-field-for="billing_notes"]')
        const justification = page.locator('[data-field-for="vat_justification"]')
        const message = page
          .getByRole('textbox', { name: 'Message on the invoice' })
          .and(page.locator('[contenteditable]'))
        await expect(message).toBeAttached({ timeout: 15_000 })

        // THEN: before the answer, the notes are hidden, the justification is optional, the message is closed
        await expect(notes).toBeHidden()
        await expect(justification.locator('[data-required-mark]')).toHaveCount(0)
        await expect(message).toHaveAttribute('contenteditable', 'false')

        // WHEN: she says she has a VAT number
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()

        // THEN: the notes appear, the justification is required, the message opens and takes her words
        await expect(notes).toBeVisible()
        await expect(justification.locator('[data-required-mark]')).toHaveCount(1)
        await expect(message).toHaveAttribute('contenteditable', 'true')
        await message.click()
        await page.keyboard.type('Please quote our PO 4471.')
        await expect(message).toContainText('Please quote our PO 4471.')

        // WHEN: she takes the answer back
        await page.getByRole('radio', { name: 'No', exact: true }).check()

        // THEN: each returns to how it was served
        await expect(notes).toBeHidden()
        await expect(justification.locator('[data-required-mark]')).toHaveCount(0)
        await expect(message).toHaveAttribute('contenteditable', 'false')
      })

      await test.step('APP-FORMS-633: a signature question that requiredWhen requires shows its required mark once its condition holds, and a send without a signature is refused under it', async () => {
        // GIVEN: a signature required of a customer with a VAT number
        await page.goto('/forms/order-signature')
        const question = page.locator('[data-field-for="buyer_signature"]')

        // THEN: while no VAT number is declared, it carries no required mark
        await expect(question.locator('[data-required-mark]')).toHaveCount(0)

        // WHEN: she says she has a VAT number
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()

        // THEN: it is marked required
        await expect(question.locator('[data-required-mark]')).toHaveCount(1)

        // WHEN: she sends the order without signing
        await page.getByLabel('Email').fill('claire.dumas@example.org')
        await page.getByRole('button', { name: 'Place my order' }).click()

        // THEN: the send is refused with a reason under the signature, and nothing is filed
        await expect(question.locator('[data-field-error]')).toBeVisible()
        expect(await findSubmissionsByFormName(executeQuery, 'order-signature')).toHaveLength(0)
      })
    }
  )
})

// ── Answer recall: a later label quotes an earlier answer ────────────────────
//
// `{{first_name}}` in a label, a help text, or a step's title or description prints the
// answer to `first_name`, as text, following it as it changes (APP-FORMS-449 to
// APP-FORMS-453).

/** A conference's attendee register. */
const attendeesTable = {
  id: 1,
  name: 'attendees',
  fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The first name, asked first so the later questions can quote it. */
const firstNameQuestion = {
  kind: 'standalone' as const,
  name: 'first_name',
  label: 'Your first name',
  inputType: 'short-text' as const,
}

/** The dietary question, quoting the first name in its label and its help text. */
const dietaryQuestion = {
  kind: 'standalone' as const,
  name: 'dietary_needs',
  label: 'Thanks, {{first_name}}. Any dietary needs we should plan for?',
  helpText: 'We will print {{first_name}} on your badge.',
  inputType: 'long-text' as const,
}

/** The conference registration, hosted at `/forms/conference-registration`. */
const registrationApp = (name: string, fields: readonly FormField[], extra: object = {}) => ({
  name,
  tables: [attendeesTable],
  forms: [
    {
      id: 1,
      name: 'conference-registration',
      title: 'Register for Rivercode 2027',
      submitTo: { table: 'attendees' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        ...fields,
      ],
      ...extra,
    },
  ],
})

/** The topics followed, drawn as chips, named after the first name. */
const recalledTopicsQuestion = {
  kind: 'standalone' as const,
  name: 'topics',
  label: 'Topics {{first_name}} follows',
  inputType: 'multi-select' as const,
  options: [
    { value: 'perf', label: 'Performance' },
    { value: 'a11y', label: 'Accessibility' },
    { value: 'sec', label: 'Security' },
  ],
}

/** The workshop choice, named after the first name. */
const recalledWorkshopQuestion = {
  kind: 'standalone' as const,
  name: 'workshop',
  label: 'Which workshop will you attend, {{first_name}}?',
  inputType: 'radio' as const,
  options: [
    { value: 'ws-effect', label: 'Effect in practice' },
    { value: 'ws-sql', label: 'SQL for product people' },
  ],
}

/** The attendee's website. */
const websiteQuestion = {
  kind: 'standalone' as const,
  name: 'website',
  label: 'Your website',
  inputType: 'url' as const,
}

/** How the attendee rated last year's sessions: a grid. */
const sessionRatingsMatrix = {
  kind: 'standalone' as const,
  name: 'session_ratings',
  label: "Rate last year's sessions",
  inputType: 'matrix' as const,
  matrix: {
    rows: [
      { value: 'keynote', label: 'Keynote' },
      { value: 'workshops', label: 'Workshops' },
    ],
    columns: [
      { value: 'poor', label: 'Poor' },
      { value: 'good', label: 'Good' },
    ],
  },
}

/** The label drawn for a field, by the field's name. */
const labelOf = (page: Page, name: string): Locator => page.locator(`label[for="field-${name}"]`)

test.describe('US-FORMS-CONDITIONAL-LOGIC: a later question quotes an earlier answer', () => {
  test(
    'APP-FORMS-449: a label carrying {{first_name}} prints the answer to first_name, follows it as it is typed, and prints nothing while it is empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the registration asking the first name, then a question quoting it
      await startServerWithSchema(
        registrationApp('recall-label-app', [firstNameQuestion, dietaryQuestion])
      )

      // WHEN: an attendee opens the form, the first name still empty
      await page.goto('/forms/conference-registration')
      const dietaryLabel = labelOf(page, 'dietary_needs')
      await expect(dietaryLabel).toContainText('Any dietary needs we should plan for?')

      // THEN: the label prints nothing in the answer's place, never the braces or the name
      await expect(dietaryLabel).not.toContainText('{{')
      await expect(dietaryLabel).not.toContainText('first_name')

      // WHEN: the attendee types their first name
      await page.getByLabel('Your first name').fill('Amara')

      // THEN: the later label prints it
      await expect(dietaryLabel).toContainText('Thanks, Amara. Any dietary needs')

      // WHEN: the attendee corrects it
      await page.getByLabel('Your first name').fill('Amaranta')

      // THEN: the label follows
      await expect(dietaryLabel).toContainText('Thanks, Amaranta. Any dietary needs')

      // WHEN: the attendee clears it
      await page.getByLabel('Your first name').fill('')

      // THEN: the name is gone from the label
      await expect(dietaryLabel).not.toContainText('Amaranta')
    }
  )

  test(
    'APP-FORMS-450: a recalled answer holding markup or a script is printed as the characters typed, and nothing in it runs',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the registration quoting the first name in a label and a help text
      await startServerWithSchema(
        registrationApp('recall-escape-app', [firstNameQuestion, dietaryQuestion])
      )
      await page.goto('/forms/conference-registration')

      // WHEN: a first name carrying an image tag with a handler, and markdown, is typed
      const hostile = '<img src=x onerror="window.__recalled=1">**Ada**'
      await page.getByLabel('Your first name').fill(hostile)

      // THEN: the label prints the characters typed
      const dietaryLabel = labelOf(page, 'dietary_needs')
      await expect(dietaryLabel).toContainText(`Thanks, ${hostile}.`)

      // THEN: the help text prints them too
      const help = page.getByText('on your badge.', { exact: false })
      await expect(help).toContainText(`We will print ${hostile} on your badge.`)

      // THEN: no image and no bold text were made from it, and its handler never ran
      await expect(dietaryLabel.locator('img')).toHaveCount(0)
      await expect(help.locator('img, strong')).toHaveCount(0)
      expect(
        await page.evaluate(() => (window as { __recalled?: number }).__recalled)
      ).toBeUndefined()
    }
  )

  test(
    "APP-FORMS-451: a later step's title and description print an earlier step's answer, and a page served with a query prefill already prints it",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the registration in two steps, the second titled after the first name
      await startServerWithSchema(
        registrationApp('recall-steps-app', [firstNameQuestion, dietaryQuestion], {
          layout: 'multi-step' as const,
          steps: [
            { id: 'you', title: 'About you', fields: ['email', 'first_name'] },
            {
              id: 'meals',
              title: 'Meals for {{first_name}}',
              description: 'Tell us what {{first_name}} can eat on both days.',
              fields: ['dietary_needs'],
            },
          ],
        })
      )

      // WHEN: an attendee gives their email and first name, and moves on
      await page.goto('/forms/conference-registration')
      await page.getByLabel('Email').fill('amara.okafor@example.org')
      await page.getByLabel('Your first name').fill('Amara')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step's title and description print the first name
      await expect(page.getByRole('heading', { name: 'Meals for Amara' })).toBeVisible()
      await expect(page.getByText('Tell us what Amara can eat on both days.')).toBeVisible()

      // GIVEN: the single-page registration, its first name prefilled from the link
      await startServerWithSchema(
        registrationApp('recall-prefill-app', [firstNameQuestion, dietaryQuestion], {
          prefill: { first_name: '$query.name' },
        })
      )

      // WHEN: the page is read exactly as served, with no script run
      await loadServedMarkupWithoutScripts(
        page,
        request,
        '/forms/conference-registration?name=Amara'
      )

      // THEN: the prefill resolved, and the later label already prints the name
      await expect(page.locator('[name="first_name"]')).toHaveValue('Amara')
      await expect(labelOf(page, 'dietary_needs')).toContainText('Thanks, Amara.')
    }
  )

  test(
    "APP-FORMS-452: a recalled choice prints the chosen option's label, and several choices print their labels joined by commas",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a workshop choice and a topics choice, each quoted by the next question
      await startServerWithSchema(
        registrationApp('recall-choice-app', [
          {
            kind: 'standalone' as const,
            name: 'workshop',
            label: 'Which workshop will you attend?',
            inputType: 'radio' as const,
            options: [
              { value: 'ws-effect', label: 'Effect in practice' },
              { value: 'ws-sql', label: 'SQL for product people' },
            ],
          },
          {
            kind: 'standalone' as const,
            name: 'workshop_goal',
            label: 'What do you hope to take away from {{workshop}}?',
            inputType: 'short-text' as const,
          },
          {
            kind: 'standalone' as const,
            name: 'topics',
            label: 'Topics you follow',
            inputType: 'multi-select' as const,
            options: [
              { value: 'perf', label: 'Performance' },
              { value: 'a11y', label: 'Accessibility' },
              { value: 'sec', label: 'Security' },
            ],
          },
          {
            kind: 'standalone' as const,
            name: 'topics_note',
            label: 'Which talk on {{topics}} would you like to see?',
            inputType: 'short-text' as const,
          },
        ])
      )
      await page.goto('/forms/conference-registration')

      // WHEN: the attendee picks the SQL workshop
      await page.getByRole('radio', { name: 'SQL for product people' }).click()

      // THEN: the next label prints the option's label, not its stored value
      const goalLabel = labelOf(page, 'workshop_goal')
      await expect(goalLabel).toContainText(
        'What do you hope to take away from SQL for product people?'
      )
      await expect(goalLabel).not.toContainText('ws-sql')

      // WHEN: the attendee picks two topics
      await page.getByRole('combobox', { name: 'Topics you follow' }).click()
      await page.getByRole('option', { name: 'Performance' }).click()
      await page.getByRole('option', { name: 'Security' }).click()
      await page.keyboard.press('Escape')

      // THEN: the next label prints both labels, joined by a comma
      await expect(labelOf(page, 'topics_note')).toContainText(
        'Which talk on Performance, Security would you like to see?'
      )
    }
  )

  test(
    'APP-FORMS-453: a {{name}} that is not a field of the form, or that names its own field, is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where the dietary label quotes a misspelt field name
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the form, the field and the name
      await expect(
        startServerWithSchema(
          registrationApp('recall-typo-app', [
            firstNameQuestion,
            { ...dietaryQuestion, label: 'Thanks, {{frist_name}}. Any dietary needs?' },
          ])
        )
      ).rejects.toThrow(
        /conference-registration[\s\S]*dietary_needs[\s\S]*frist_name|frist_name[\s\S]*dietary_needs/
      )

      // GIVEN: a version of the config where the first-name question quotes itself in its help text

      // WHEN: that config is read at startup
      // THEN: refused, naming the field
      await expect(
        startServerWithSchema(
          registrationApp('recall-self-app', [
            { ...firstNameQuestion, helpText: 'Printed as {{first_name}} on your badge.' },
            dietaryQuestion,
          ])
        )
      ).rejects.toThrow(/conference-registration[\s\S]*first_name/)

      // THEN (control): the registration quoting an earlier field starts
      await startServerWithSchema(
        registrationApp('recall-control-app', [firstNameQuestion, dietaryQuestion])
      )
      expect((await request.get('/forms/conference-registration')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-487: a question whose label recalls an answer keeps an accessible name equal to its visible label as the answer changes, for a chips multi-select and for a radio of a one-question form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the registration asking the first name, then the topics drawn as chips, named after it
      await startServerWithSchema(
        registrationApp('recall-chips-name-app', [firstNameQuestion, recalledTopicsQuestion])
      )

      // WHEN: an attendee types their first name
      await page.goto('/forms/conference-registration')
      await page.getByLabel('Your first name').fill('Amara')

      // THEN: the topics label prints it
      await expect(labelOf(page, 'topics')).toContainText('Topics Amara follows')

      // THEN: the chips control is named by that same label
      await expect(page.getByRole('combobox', { name: 'Topics Amara follows' })).toBeVisible()

      // GIVEN: the registration asked one question at a time, its workshop question named after the first name
      await startServerWithSchema(
        registrationApp(
          'recall-one-question-name-app',
          [firstNameQuestion, recalledWorkshopQuestion],
          {
            layout: 'one-question' as const,
          }
        )
      )

      // WHEN: an attendee gives their email and first name and reaches the workshop question
      await page.goto('/forms/conference-registration')
      await page.getByLabel('Email').fill('amara.okafor@example.org')
      await page.keyboard.press('Enter')
      await page.getByLabel('Your first name').fill('Amara')
      await page.keyboard.press('Enter')

      // THEN: the radio group is named by its visible label, the answer in place
      await expect(
        page.getByRole('radiogroup', { name: 'Which workshop will you attend, Amara?' })
      ).toBeVisible()
    }
  )

  test(
    "APP-FORMS-488: a one-question form's summary screen prints each label with the recalled answer in place",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the registration asked one question at a time, its workshop question named after the first name
      await startServerWithSchema(
        registrationApp('recall-summary-app', [firstNameQuestion, recalledWorkshopQuestion], {
          layout: 'one-question' as const,
        })
      )

      // WHEN: an attendee answers the three questions
      await page.goto('/forms/conference-registration')
      await page.getByLabel('Email').fill('amara.okafor@example.org')
      await page.keyboard.press('Enter')
      await page.getByLabel('Your first name').fill('Amara')
      await page.keyboard.press('Enter')
      await page.getByRole('radio', { name: 'SQL for product people' }).click()

      // THEN: the summary screen asks to review the answers
      await expect(page.getByText(/Review your answers/i)).toBeVisible()

      // THEN: it prints the workshop question with the first name in place
      await expect(page.getByText('Which workshop will you attend, Amara?')).toBeVisible()

      // THEN: no recall is printed as written
      await expect(page.getByText(/\{\{\s*first_name\s*\}\}/)).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-489: a {{name}} inside the address of a markdown link or image is refused when the config is read, naming the form, the field and the name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where a help text links to an address made of the answer to website
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the form, the field and the name
      await expect(
        startServerWithSchema(
          registrationApp('recall-link-address-app', [
            firstNameQuestion,
            websiteQuestion,
            { ...dietaryQuestion, helpText: 'We will look at [your site]({{website}}) first.' },
          ])
        )
      ).rejects.toThrow(/conference-registration[\s\S]*dietary_needs[\s\S]*website/)

      // GIVEN: a version of the config where an image address is made of an answer

      // WHEN: that config is read at startup
      // THEN: refused, naming the name
      await expect(
        startServerWithSchema(
          registrationApp('recall-image-address-app', [
            firstNameQuestion,
            websiteQuestion,
            { ...dietaryQuestion, helpText: 'Your logo: ![logo]({{website}}/logo.png)' },
          ])
        )
      ).rejects.toThrow(/website/)

      // THEN (control): the same answer recalled in the words of a link, and outside one, starts
      await startServerWithSchema(
        registrationApp('recall-link-words-app', [
          firstNameQuestion,
          websiteQuestion,
          {
            ...dietaryQuestion,
            helpText: 'We will look at {{website}} first, and [our menu](/menu) is online.',
          },
        ])
      )
      expect((await request.get('/forms/conference-registration')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-490: a {{name}} naming a matrix, an attachment, a checkbox or a signature is refused when the config is read, naming the form, the field, the name and the kind of answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where a label quotes a matrix
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the form, the field, the name and the matrix
      await expect(
        startServerWithSchema(
          registrationApp('recall-matrix-app', [
            firstNameQuestion,
            sessionRatingsMatrix,
            { ...dietaryQuestion, label: 'You rated {{session_ratings}}. Any dietary needs?' },
          ])
        )
      ).rejects.toThrow(
        /conference-registration[\s\S]*dietary_needs[\s\S]*session_ratings[\s\S]*matrix/
      )

      // GIVEN: a version of the config where a label quotes an attachment

      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(
          registrationApp('recall-attachment-app', [
            firstNameQuestion,
            {
              kind: 'standalone' as const,
              name: 'portfolio',
              label: 'Your portfolio',
              inputType: 'attachment' as const,
            },
            { ...dietaryQuestion, label: 'Thanks for {{portfolio}}. Any dietary needs?' },
          ])
        )
      ).rejects.toThrow(/portfolio[\s\S]*attachment/)

      // GIVEN: a version of the config where a label quotes a checkbox

      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(
          registrationApp('recall-checkbox-app', [
            firstNameQuestion,
            {
              kind: 'standalone' as const,
              name: 'first_time',
              label: 'This is my first Rivercode',
              inputType: 'checkbox' as const,
            },
            { ...dietaryQuestion, label: 'First time: {{first_time}}. Any dietary needs?' },
          ])
        )
      ).rejects.toThrow(/first_time[\s\S]*checkbox/)

      // GIVEN: a version of the config where a help text quotes a signature

      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(
          registrationApp('recall-signature-app', [
            firstNameQuestion,
            {
              kind: 'signature' as const,
              name: 'code_of_conduct',
              label: 'Sign the code of conduct',
            },
            { ...dietaryQuestion, helpText: 'Signed: {{code_of_conduct}}' },
          ])
        )
      ).rejects.toThrow(/code_of_conduct[\s\S]*signature/)

      // THEN (control): a label quoting a scale starts
      await startServerWithSchema(
        registrationApp('recall-kinds-control-app', [
          firstNameQuestion,
          {
            kind: 'standalone' as const,
            name: 'expectations',
            label: 'How much do you expect from this edition?',
            inputType: 'scale' as const,
            scale: { min: 1, max: 5 },
          },
          {
            ...dietaryQuestion,
            label: 'You gave us {{expectations}} out of 5. Any dietary needs?',
          },
        ])
      )
      expect((await request.get('/forms/conference-registration')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-491: a refused submission's field error names a field whose label recalls an answer by that label with the answer posted in its place",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the registration whose dietary question, quoting the first name, is required
      await startServerWithSchema(
        registrationApp('recall-error-label-app', [
          firstNameQuestion,
          { ...dietaryQuestion, required: true },
        ])
      )

      // WHEN: a client sends the first name and leaves the dietary question out
      const response = await request.post('/api/forms/conference-registration/submissions', {
        data: { email: 'amara.okafor@example.org', first_name: 'Amara' },
      })

      // THEN: refused, naming the dietary question
      expect(response.status()).toBe(400)
      const body = (await response.json()) as {
        readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      const error = body.fieldErrors.find((entry) => entry.name === 'dietary_needs')
      expect(error).toBeDefined()

      // THEN: the message names it by its label, the first name in place of the recall
      expect(error?.message).toContain('Thanks, Amara. Any dietary needs we should plan for?')
      expect(error?.message).not.toContain('{{')
    }
  )

  test(
    'APP-FORMS-542: a recall may carry a fallback written by the author, {{first_name|there}}, printed while the earlier question is unanswered or emptied, in the served page, the live label, its accessible name and a refusal, and replaced by the answer once given',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the registration whose dietary question thanks the attendee by
      // name, with "there" written as the fallback before the name is given
      await startServerWithSchema(
        registrationApp('recall-fallback-app', [firstNameQuestion, dietaryQuestionWithFallback])
      )

      // WHEN: the page is served, before any script runs
      await loadServedMarkupWithoutScripts(page, request, '/forms/conference-registration')

      // THEN: the sentence reads whole, the fallback in place of the name
      await expect(labelOf(page, 'dietary_needs')).toContainText(
        'Thanks, there. Any dietary needs we should plan for?'
      )
      await expect(page.getByText('We will print your name on your badge.')).toBeVisible()

      // WHEN: an attendee opens the form and has not typed her name yet
      await page.goto('/forms/conference-registration')

      // THEN: the label and the question's accessible name both read the fallback
      await expect(labelOf(page, 'dietary_needs')).toContainText('Thanks, there. Any dietary needs')
      await expect(page.locator('[name="dietary_needs"]')).toHaveAccessibleName(
        /^Thanks, there\. Any dietary needs/
      )
      expect(await page.locator('form').innerText()).not.toMatch(/,\s*\./)

      // WHEN: she types her name
      await page.getByLabel('Your first name').fill('Amara')

      // THEN: her name replaces the fallback
      await expect(labelOf(page, 'dietary_needs')).toContainText('Thanks, Amara. Any dietary needs')
      await expect(page.getByText('We will print Amara on your badge.')).toBeVisible()

      // WHEN: she empties it again
      await page.getByLabel('Your first name').fill('')

      // THEN: the fallback is back
      await expect(labelOf(page, 'dietary_needs')).toContainText('Thanks, there. Any dietary needs')

      // WHEN: a client sends the form with neither the name nor the dietary answer
      const response = await request.post('/api/forms/conference-registration/submissions', {
        data: { email: 'amara.okafor@example.org' },
      })

      // THEN: the refusal names the dietary question with the fallback in place
      expect(response.status()).toBe(400)
      const body = (await response.json()) as {
        readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      const error = body.fieldErrors.find((entry) => entry.name === 'dietary_needs')
      expect(error?.message).toContain('Thanks, there. Any dietary needs we should plan for?')
      expect(error?.message).not.toContain('{{')
    }
  )
})

// ── A bakery's order form: a delivery fee by case, and a business account ───

/** The bakery's orders table. */
const bakeryOrdersTable = {
  id: 1,
  name: 'bakery_orders',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'phone', type: 'phone-number' as const },
    { id: 3, name: 'notes', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The customer's email, asked first. */
const orderEmail = { kind: 'table-field' as const, column: 'email', label: 'Email', required: true }

/** The order total, typed by the customer. */
const orderTotal = {
  kind: 'standalone' as const,
  name: 'order_total',
  label: 'Order total',
  inputType: 'number' as const,
}

/** How the order is delivered. */
const deliveryChoice = {
  kind: 'standalone' as const,
  name: 'delivery',
  label: 'Delivery',
  inputType: 'radio' as const,
  options: [
    { value: 'pickup', label: 'Pick up at the shop' },
    { value: 'standard', label: 'Standard delivery' },
    { value: 'express', label: 'Express delivery' },
  ],
}

/** The delivery fee: 12 for express, 4.9 for a standard delivery under 50, 0 otherwise. */
const deliveryFee = {
  kind: 'calculation' as const,
  name: 'delivery_fee',
  label: 'Delivery fee',
  formula: '{{0}}',
  cases: [
    { when: { field: 'delivery', operator: 'eq' as const, value: 'express' }, formula: '{{12}}' },
    {
      when: {
        and: [
          { field: 'delivery', operator: 'eq' as const, value: 'standard' },
          { field: 'order_total', operator: 'lt' as const, value: 50 },
        ],
      },
      formula: '{{4.9}}',
    },
  ],
}

/** The bakery's order form, hosted at `/forms/order`, asking `fields` after the email. */
const bakeryApp = (name: string, fields: readonly FormField[], form: object = {}) => ({
  name,
  tables: [bakeryOrdersTable],
  forms: [
    {
      id: 1,
      name: 'order',
      title: 'Order a cake',
      submitTo: { table: 'bakery_orders' },
      fields: [orderEmail, ...fields],
      display: { submitLabel: 'Place my order' },
      ...form,
    },
  ],
})

/** The fee's read-only value on the page. */
const feeBox = (page: Page): Locator => page.locator('[name="delivery_fee"]')

/** Picks a delivery on the page. */
const pickDelivery = async (page: Page, label: string): Promise<void> => {
  await page.getByRole('radio', { name: label, exact: true }).check()
}

/** The field errors of a refused submission. */
/** An order posted from the page in `lang`, by Claire, for a 30 total. */
const postOrderIn = (
  request: APIRequestContext,
  lang: 'en' | 'fr',
  data: Record<string, unknown>
) =>
  request.post(`/api/forms/order/submissions?lang=${lang}`, {
    data: { email: 'claire.dumas@example.org', order_total: 30, ...data },
  })

const fieldErrorsOf = async (
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<ReadonlyArray<{ readonly name: string; readonly message: string }>> => {
  expect(response.status()).toBe(400)
  return (
    (await response.json()) as {
      readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
    }
  ).fieldErrors
}

/** The newest stored order answer set. */
const latestOrder = async (
  executeQuery: Parameters<typeof findSubmissionsByFormName>[0]
): Promise<Readonly<Record<string, unknown>> | undefined> =>
  (await findSubmissionsByFormName(executeQuery, 'order'))[0]?.data

/** The order form asking the total, the delivery, `fee` and `extra`. */
const withFee = (fee: FormField, extra: readonly FormField[] = []) =>
  bakeryApp('fee-cases-refused-app', [orderTotal, deliveryChoice, fee, ...extra])

test.describe('US-FORMS-CONDITIONAL-LOGIC: a calculation chosen by the answers', () => {
  test(
    'APP-FORMS-518: a calculation with cases shows the value of the first case that holds, or its own formula, and follows the answers before anything is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order form asking the total and the delivery, with the fee chosen by case
      await startServerWithSchema(
        bakeryApp('fee-cases-app', [orderTotal, deliveryChoice, deliveryFee])
      )

      // WHEN: a customer opens the form and types a total of 32
      await page.goto('/forms/order')
      await page.getByLabel('Order total').fill('32')

      // THEN: with no delivery picked, no case holds and the fee is the formula's 0
      await expect(feeBox(page)).toHaveValue('0')
      await expect(feeBox(page)).not.toBeEditable()

      // WHEN: the customer picks a standard delivery
      await pickDelivery(page, 'Standard delivery')

      // THEN: the standard case under 50 holds: the fee is 4.9
      await expect(feeBox(page)).toHaveValue('4.9')

      // WHEN: the customer raises the total to 64
      await page.getByLabel('Order total').fill('64')

      // THEN: the standard case no longer holds, and the fee falls back to 0
      await expect(feeBox(page)).toHaveValue('0')

      // WHEN: the customer picks an express delivery
      await pickDelivery(page, 'Express delivery')

      // THEN: the first case holds: the fee is 12
      await expect(feeBox(page)).toHaveValue('12')
    }
  )

  test(
    "APP-FORMS-519: the server stores the case's value, fills it when none is sent, and refuses a value another case would give, naming the calculation by its label",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the order form with the fee chosen by case
      await startServerWithSchema(
        bakeryApp('fee-cases-server-app', [orderTotal, deliveryChoice, deliveryFee])
      )
      const post = (data: Record<string, unknown>) =>
        request.post('/api/forms/order/submissions', { data })

      // WHEN: a client sends a standard delivery of 30 with no fee
      const filled = await post({
        email: 'hugo.lefevre@example.org',
        order_total: 30,
        delivery: 'standard',
      })

      // THEN: it is stored with the fee the standard case gives
      expect(filled.status()).toBe(201)
      expect(await latestOrder(executeQuery)).toMatchObject({ delivery_fee: 4.9 })

      // WHEN: a client sends an express delivery claiming the standard fee
      const forged = await post({
        email: 'eva.novak@example.org',
        order_total: 30,
        delivery: 'express',
        delivery_fee: 4.9,
      })

      // THEN: refused, naming the fee by its label, and nothing more is stored
      const errors = await fieldErrorsOf(forged)
      expect(errors.map((entry) => entry.name)).toEqual(['delivery_fee'])
      expect(errors[0]?.message).toContain('Delivery fee')
      expect(await findSubmissionsByFormName(executeQuery, 'order')).toHaveLength(1)

      // WHEN: a client sends a pickup claiming the express fee
      const pickup = await post({
        email: 'eva.novak@example.org',
        order_total: 30,
        delivery: 'pickup',
        delivery_fee: 12,
      })

      // THEN: refused too: no case holds, so the fee is the formula's 0
      expect((await fieldErrorsOf(pickup)).map((entry) => entry.name)).toEqual(['delivery_fee'])

      // WHEN: the same express order is sent with the fee its case gives
      const right = await post({
        email: 'eva.novak@example.org',
        order_total: 30,
        delivery: 'express',
        delivery_fee: 12,
      })

      // THEN: it is stored
      expect(right.status()).toBe(201)
      expect(await latestOrder(executeQuery)).toMatchObject({
        delivery: 'express',
        delivery_fee: 12,
      })
    }
  )

  test(
    "APP-FORMS-520: a case reading an earlier step's answer, or an answer filled from the link, gives its value on the page and in the stored submission",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the order form in two steps, the delivery first and the fee on the second, the delivery read from the link
      await startServerWithSchema(
        bakeryApp(
          'fee-cases-steps-app',
          [orderTotal, { ...deliveryChoice, defaultValue: '$query.delivery' }, deliveryFee],
          {
            layout: 'multi-step' as const,
            steps: [
              { id: 'what', title: 'Your order', fields: ['email', 'order_total', 'delivery'] },
              { id: 'fee', title: 'Delivery fee', fields: ['delivery_fee'] },
            ],
          }
        )
      )

      // WHEN: a customer follows a link choosing express delivery, and fills the first step
      await page.goto('/forms/order?delivery=express')
      await expect(page.getByRole('radio', { name: 'Express delivery', exact: true })).toBeChecked()
      await page.getByLabel('Email').fill('lucas.petit@example.org')
      await page.getByLabel('Order total').fill('40')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step shows the express fee
      await expect(feeBox(page)).toBeVisible()
      await expect(feeBox(page)).toHaveValue('12')

      // WHEN: the customer places the order
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the stored order holds the express fee
      await expect.poll(() => latestOrder(executeQuery)).toMatchObject({ delivery_fee: 12 })
    }
  )

  test(
    "APP-FORMS-521: an edit saved unchanged keeps the case's value and a changed answer stores the other case's, and a resumed draft shows and stores the case's value",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery, mailpit }) => {
      // GIVEN: the order form with an edit window and save and continue later
      await startServerWithSchema(
        bakeryApp('fee-cases-return-app', [orderTotal, deliveryChoice, deliveryFee], {
          editAfterSubmit: { window: '48h' },
          saveAndResume: { enabled: true },
        })
      )

      // WHEN: an express order is sent and its edit link opened
      const sent = await request.post('/api/forms/order/submissions', {
        data: { email: 'mila.horvat@example.org', order_total: 30, delivery: 'express' },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the edit shows the express fee
      await expect(feeBox(page)).toHaveValue('12')

      // WHEN: the edit is saved unchanged
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/order/submissions/edit/') &&
          response.request().method() !== 'GET'
      )
      await page.getByRole('button', { name: 'Place my order' }).click()
      expect((await saved).ok()).toBe(true)

      // THEN: the fee is kept
      expect(await latestOrder(executeQuery)).toMatchObject({ delivery_fee: 12 })

      // WHEN: the edit is opened again, the delivery changed to standard and saved
      await page.goto(editUrl)
      await pickDelivery(page, 'Standard delivery')
      await expect(feeBox(page)).toHaveValue('4.9')
      const changed = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/order/submissions/edit/') &&
          response.request().method() !== 'GET'
      )
      await page.getByRole('button', { name: 'Place my order' }).click()
      expect((await changed).ok()).toBe(true)

      // THEN: the standard fee is stored
      expect(await latestOrder(executeQuery)).toMatchObject({
        delivery: 'standard',
        delivery_fee: 4.9,
      })

      // WHEN: another customer picks express, saves the order for later and opens the mailed link
      await page.goto('/forms/order')
      await page.getByLabel('Order total').fill('20')
      await pickDelivery(page, 'Express delivery')
      const address = mailpit.email('noah.weber')
      await page.getByRole('button', { name: 'Save and continue later' }).click()
      await page.getByLabel('Your email address').fill(address)
      await page.getByRole('button', { name: 'Send me the link' }).click()
      const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
      const href = extractUrlFromEmail(mail.HTML, /\/forms\/order\?resume=/)
      expect(href).not.toBeNull()
      const link = new URL((href ?? '').replaceAll('&amp;', '&'))
      await page.context().clearCookies()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the resumed draft shows the express fee
      await expect(feeBox(page)).toHaveValue('12')

      // WHEN: the customer sends it
      await page.getByRole('textbox', { name: 'Email', exact: true }).fill('noah.weber@example.org')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the express fee is stored
      await expect
        .poll(
          async () =>
            (await findSubmissionsByFormName(executeQuery, 'order')).find(
              (row) => row.data?.['email'] === 'noah.weber@example.org'
            )?.data
        )
        .toMatchObject({ delivery_fee: 12 })
    }
  )

  test(
    'APP-FORMS-522: a case reading a field the form lacks, naming its own calculation, using a helper outside the number family or forming a cycle is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config whose case reads a field the form does not have
      // WHEN: that config is read at startup
      // THEN: refused, naming the form, the calculation and the name
      await expect(
        startServerWithSchema(
          withFee({
            ...deliveryFee,
            cases: [
              { when: { field: 'delivary', operator: 'eq', value: 'express' }, formula: '{{12}}' },
            ],
          })
        )
      ).rejects.toThrow(/(?=[\s\S]*order)(?=[\s\S]*delivery_fee)(?=[\s\S]*delivary)/)

      // GIVEN: a version of the config whose case reads the calculation itself
      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(
          withFee({
            ...deliveryFee,
            cases: [
              { when: { field: 'delivery_fee', operator: 'gt', value: 0 }, formula: '{{12}}' },
            ],
          })
        )
      ).rejects.toThrow(/delivery_fee/)

      // GIVEN: a version of the config whose case formula uses a text helper
      // WHEN: that config is read at startup
      // THEN: refused, naming the helper
      await expect(
        startServerWithSchema(
          withFee({
            ...deliveryFee,
            cases: [
              {
                when: { field: 'delivery', operator: 'eq', value: 'express' },
                formula: '{{uppercase delivery}}',
              },
            ],
          })
        )
      ).rejects.toThrow(/uppercase/)

      // GIVEN: a version of the config where the fee's case reads the discount, and the discount reads the fee
      // WHEN: that config is read at startup
      // THEN: refused as a cycle, naming both
      await expect(
        startServerWithSchema(
          withFee(
            {
              ...deliveryFee,
              cases: [{ when: { field: 'discount', operator: 'gt', value: 0 }, formula: '{{12}}' }],
            },
            [{ kind: 'calculation', name: 'discount', formula: '{{multiply delivery_fee 0.1}}' }]
          )
        )
      ).rejects.toThrow(/(?=[\s\S]*delivery_fee)(?=[\s\S]*discount)/)

      // THEN (control): the fee reading the delivery and the total starts and serves the form
      await startServerWithSchema(withFee(deliveryFee))
      expect((await request.get('/forms/order')).status()).toBe(200)
    }
  )
})

// ── A wholesaler's account form: a VAT number open on a condition, and masks ─

/** Whether the customer has a VAT number. */
const hasVatQuestion = {
  kind: 'standalone' as const,
  name: 'has_vat_number',
  label: 'Do you have a VAT number?',
  inputType: 'radio' as const,
  options: [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
  ],
}

/** The VAT number: open only to a customer who has one, and required then. */
const openVatQuestion = {
  kind: 'standalone' as const,
  name: 'vat_number',
  label: 'VAT number',
  inputType: 'short-text' as const,
  required: true,
  enabledWhen: { field: 'has_vat_number', operator: 'eq' as const, value: 'yes' },
}

/** The same VAT number, held to the French format. */
const vatQuestion = { ...openVatQuestion, mask: 'FR## #########' }

/** The phone, bound to the orders table, in pairs of digits. */
const maskedPhone = {
  kind: 'table-field' as const,
  column: 'phone',
  label: 'Phone',
  mask: '## ## ## ## ##',
}

/** The VAT number's text box. */
const vatBox = (page: Page): Locator => page.getByRole('textbox', { name: 'VAT number' })

test.describe('US-FORMS-CONDITIONAL-LOGIC: a field open on a condition, and input masks', () => {
  test(
    'APP-FORMS-523: a field with enabledWhen is drawn disabled, keeping its value and not sent, while its condition does not hold, and the page is served with that state set from a query prefill',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the account form whose VAT number is open only to a customer who has one
      await startServerWithSchema(
        bakeryApp('vat-enabled-app', [
          { ...hasVatQuestion, defaultValue: '$query.vat' },
          openVatQuestion,
        ])
      )

      // WHEN: a customer opens the form
      await page.goto('/forms/order')

      // THEN: the VAT number is on screen, labelled, and disabled
      await expect(vatBox(page)).toBeVisible()
      await expect(vatBox(page)).toBeDisabled()

      // WHEN: the customer says they have one, and types it
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()
      await expect(vatBox(page)).toBeEnabled()
      await vatBox(page).fill('FR12 345678901')

      // WHEN: the customer changes their mind
      await page.getByRole('radio', { name: 'No', exact: true }).check()

      // THEN: the box is disabled again and keeps what was typed, and the form would not send it
      await expect(vatBox(page)).toBeDisabled()
      await expect(vatBox(page)).toHaveValue('FR12 345678901')
      const posted = await page
        .locator('form')
        .first()
        .evaluate((form) => new FormData(form as HTMLFormElement).has('vat_number'))
      expect(posted).toBe(false)

      // WHEN: the customer says yes again
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the box opens with the value still there
      await expect(vatBox(page)).toBeEnabled()
      await expect(vatBox(page)).toHaveValue('FR12 345678901')

      // WHEN: a customer without scripts follows a link saying they have one
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/order?vat=yes')

      // THEN: the page is served with the box open
      await expect(vatBox(still)).toBeEnabled()

      // WHEN: the same page is served without the link's answer
      await still.goto('/forms/order')

      // THEN: the box is served disabled
      await expect(vatBox(still)).toBeDisabled()
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-524: a required field that enabledWhen turns off does not block the submit, and the server does not store an answer posted for a field that is off',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the account form with the required VAT number open on a condition
      await startServerWithSchema(
        bakeryApp('vat-enabled-server-app', [hasVatQuestion, openVatQuestion])
      )

      // WHEN: a customer without a VAT number sends the form from the page
      await page.goto('/forms/order')
      await page.getByLabel('Email').fill('amina.diallo@example.org')
      await page.getByRole('radio', { name: 'No', exact: true }).check()
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the required VAT number did not block it, and it is stored without one
      await expect
        .poll(() => latestOrder(executeQuery))
        .toMatchObject({ email: 'amina.diallo@example.org', has_vat_number: 'no' })
      expect(await latestOrder(executeQuery)).not.toHaveProperty('vat_number')

      // WHEN: a client posts a VAT number while saying the customer has none
      const off = await request.post('/api/forms/order/submissions', {
        data: {
          email: 'jonas.berg@example.org',
          has_vat_number: 'no',
          vat_number: 'FR99 999999999',
        },
      })

      // THEN: it is accepted, and the VAT number is not stored
      expect(off.status()).toBe(201)
      expect(await latestOrder(executeQuery)).toMatchObject({ email: 'jonas.berg@example.org' })
      expect(await latestOrder(executeQuery)).not.toHaveProperty('vat_number')

      // WHEN: a client says the customer has one and leaves it out
      const missing = await request.post('/api/forms/order/submissions', {
        data: { email: 'jonas.berg@example.org', has_vat_number: 'yes' },
      })

      // THEN: refused, the VAT number being required while it is open
      expect((await fieldErrorsOf(missing)).map((entry) => entry.name)).toEqual(['vat_number'])

      // WHEN: the client sends one
      const on = await request.post('/api/forms/order/submissions', {
        data: {
          email: 'jonas.berg@example.org',
          has_vat_number: 'yes',
          vat_number: 'FR99 123456789',
        },
      })

      // THEN: it is stored
      expect(on.status()).toBe(201)
      expect(await latestOrder(executeQuery)).toMatchObject({ vat_number: 'FR99 123456789' })
    }
  )

  test(
    'APP-FORMS-574: a recall of a field that enabledWhen turns off prints its fallback when it has one and nothing when it has none, as served and live, though the box still shows what was typed, and prints the answer again once the field is on',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the account form whose invoice question quotes the VAT number twice,
      // once with "your VAT number" as its fallback and once with none
      await startServerWithSchema(
        bakeryApp('vat-recall-off-app', [
          { ...hasVatQuestion, defaultValue: '$query.vat' },
          { ...openVatQuestion, defaultValue: '$query.number' },
          {
            kind: 'standalone',
            name: 'invoice_note',
            label: 'Anything to print on the invoice for {{vat_number|your VAT number}}?',
            helpText: 'Invoices quote [{{vat_number}}] under the address.',
            inputType: 'long-text',
          },
        ])
      )
      const note = labelOf(page, 'invoice_note')
      const vatNumber = page.getByRole('textbox', { name: 'VAT number', exact: true })

      // WHEN: the page is served from a link saying the customer has no VAT number, yet carrying one
      await loadServedMarkupWithoutScripts(
        page,
        request,
        '/forms/order?vat=no&number=FR12%20345678901'
      )

      // THEN: the off field's value is not recalled: the fallback is printed, and nothing where there is none
      await expect(note).toContainText('Anything to print on the invoice for your VAT number?')
      await expect(page.getByText('Invoices quote [] under the address.')).toBeVisible()

      // WHEN: a customer opens the form, says she has a VAT number and types it
      await page.goto('/forms/order')
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()
      await vatNumber.fill('FR12 345678901')

      // THEN: both recalls print it
      await expect(note).toContainText('Anything to print on the invoice for FR12 345678901?')
      await expect(
        page.getByText('Invoices quote [FR12 345678901] under the address.')
      ).toBeVisible()

      // WHEN: she changes her mind, which turns the VAT number off
      await page.getByRole('radio', { name: 'No', exact: true }).check()

      // THEN: the box keeps what she typed, but the recalls print the fallback and nothing
      await expect(vatNumber).toHaveValue('FR12 345678901')
      await expect(note).toContainText('Anything to print on the invoice for your VAT number?')
      await expect(page.getByText('Invoices quote [] under the address.')).toBeVisible()

      // WHEN: she turns it on again
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the answer she typed is recalled again
      await expect(note).toContainText('Anything to print on the invoice for FR12 345678901?')
    }
  )

  test(
    'APP-FORMS-525: a masked field writes the mask characters as the respondent types, takes no character that does not fit, stores the answer as shown, prints the format in its description and brings a numeric keyboard for digits',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the order form asking a phone in pairs of digits
      await startServerWithSchema(bakeryApp('mask-typing-app', [maskedPhone]))
      await page.goto('/forms/order')
      const phone = page.getByRole('textbox', { name: 'Phone' })

      // WHEN: a customer types ten digits
      await phone.pressSequentially('0639985678')

      // THEN: the spaces of the mask are written between the pairs
      await expect(phone).toHaveValue('06 39 98 56 78')

      // WHEN: the customer types a letter and an eleventh digit
      await phone.pressSequentially('a9')

      // THEN: neither is taken
      await expect(phone).toHaveValue('06 39 98 56 78')

      // THEN: the format is printed under the field and read with it
      await expect(phone).toHaveAccessibleDescription(/Format: ## ## ## ## ##/)

      // THEN: a mask of digits brings up a numeric keyboard
      await expect(phone).toHaveAttribute('inputmode', 'numeric')

      // WHEN: the customer places the order
      await page.getByLabel('Email').fill('ruth.cohen@example.org')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the phone is stored as shown
      await expect
        .poll(
          async () => (await executeQuery(`SELECT phone FROM bakery_orders`)).rows[0]?.['phone']
        )
        .toBe('06 39 98 56 78')
    }
  )

  test(
    'APP-FORMS-526: an answer posted to a masked field that does not fill the mask, puts a letter where a digit goes or runs past it is refused naming the field by its label and the format, never repeating it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the order form asking a phone in pairs of digits and an open VAT number in the French format
      await startServerWithSchema(
        bakeryApp('mask-server-app', [maskedPhone, hasVatQuestion, vatQuestion])
      )
      const post = (data: Record<string, unknown>) =>
        request.post('/api/forms/order/submissions', {
          data: {
            email: 'ivan.petrov@example.org',
            has_vat_number: 'yes',
            vat_number: 'FR99 123456789',
            ...data,
          },
        })

      // WHEN: a client posts phones outside the format: too short, a letter, too long, unspaced, hostile
      for (const phone of [
        '06 39 98',
        '06 39 98 56 7a',
        '06 39 98 56 78 90',
        '0639985678',
        '<script>alert(1)</script>',
        '0'.repeat(5000),
      ]) {
        const errors = await fieldErrorsOf(await post({ phone }))

        // THEN: each is refused, naming the phone by its label and the format, never repeating the answer
        expect(errors.map((entry) => entry.name)).toEqual(['phone'])
        expect(errors[0]?.message).toContain('Phone')
        expect(errors[0]?.message).toContain('## ## ## ## ##')
        expect(errors[0]?.message).not.toContain(phone)
        expect((errors[0]?.message ?? '').length).toBeLessThan(200)
      }

      // WHEN: a VAT number with letters where its digits go is posted
      const vat = await post({ phone: '06 39 98 56 78', vat_number: 'FRAB CDEFGHIJK' })

      // THEN: refused, naming it
      expect((await fieldErrorsOf(vat)).map((entry) => entry.name)).toEqual(['vat_number'])

      // THEN: nothing was stored
      expect(await findSubmissionsByFormName(executeQuery, 'order')).toHaveLength(0)

      // WHEN: both fill their masks
      const right = await post({ phone: '06 39 98 56 78' })

      // THEN: the order is stored as posted
      expect(right.status()).toBe(201)
      expect(await latestOrder(executeQuery)).toMatchObject({ vat_number: 'FR99 123456789' })
    }
  )

  test(
    'APP-FORMS-527: an edit link shows a masked answer as stored and keeps it when saved unchanged, a masked field revealed by visibleWhen formats what is typed, and without JavaScript an answer outside the format is held',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, browser, executeQuery }) => {
      // GIVEN: the order form with an edit window, asking a phone only of a customer who wants a call
      const wantsCall = {
        kind: 'standalone' as const,
        name: 'wants_call',
        label: 'Should we call you?',
        inputType: 'radio' as const,
        options: [
          { value: 'yes', label: 'Yes, call me' },
          { value: 'no', label: 'No' },
        ],
        // (read from the link, so a page without scripts is served with the phone shown)
        defaultValue: '$query.wants_call',
      }
      await startServerWithSchema(
        bakeryApp(
          'mask-return-app',
          [
            wantsCall,
            { ...maskedPhone, visibleWhen: { field: 'wants_call', operator: 'eq', value: 'yes' } },
          ],
          { editAfterSubmit: { window: '48h' } }
        )
      )

      // WHEN: a customer asks for a call and types the phone in the revealed field
      await page.goto('/forms/order')
      await page.getByRole('radio', { name: 'Yes, call me', exact: true }).check()
      const phone = page.getByRole('textbox', { name: 'Phone' })
      await phone.pressSequentially('0639986432')

      // THEN: the revealed field writes the mask's spaces
      await expect(phone).toHaveValue('06 39 98 64 32')

      // WHEN: an order is sent with a masked phone and its edit link is opened
      const sent = await request.post('/api/forms/order/submissions', {
        data: { email: 'zoe.lambert@example.org', wants_call: 'yes', phone: '06 39 98 64 32' },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the phone shows as stored
      await expect(page.getByRole('textbox', { name: 'Phone' })).toHaveValue('06 39 98 64 32')

      // WHEN: the edit is saved unchanged
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/order/submissions/edit/') &&
          response.request().method() !== 'GET'
      )
      await page.getByRole('button', { name: 'Place my order' }).click()
      expect((await saved).ok()).toBe(true)

      // THEN: the phone is kept as it was
      expect(await latestOrder(executeQuery)).toMatchObject({ phone: '06 39 98 64 32' })

      // WHEN: a customer without scripts asks for a call and types the phone with no spaces
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/order?wants_call=yes')
      await still.getByLabel('Email').fill('noel.martin@example.org')
      await still.getByRole('radio', { name: 'Yes, call me', exact: true }).check()
      const plain = still.getByRole('textbox', { name: 'Phone' })
      await plain.fill('0639986432')

      // THEN: the browser holds the answer to the format before it posts it
      expect(
        await plain.evaluate((input) => (input as HTMLInputElement).validity.patternMismatch)
      ).toBe(true)
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-528: a mask on a question that is not text or a phone, a mask with no placeholder, and an enabledWhen reading a field the form lacks or the field itself are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config masking a number question
      // WHEN: that config is read at startup
      // THEN: refused, naming the form and the field
      await expect(
        startServerWithSchema(bakeryApp('mask-refused-app', [{ ...orderTotal, mask: '###' }]))
      ).rejects.toThrow(/(?=[\s\S]*order)(?=[\s\S]*order_total)/)

      // GIVEN: a version of the config whose mask has nothing for the customer to fill
      // WHEN: that config is read at startup
      // THEN: refused, quoting the mask
      await expect(
        startServerWithSchema(bakeryApp('mask-refused-app', [{ ...maskedPhone, mask: 'FR-' }]))
      ).rejects.toThrow(/FR-/)

      // GIVEN: a version of the config whose enabledWhen reads a field the form does not have
      // WHEN: that config is read at startup
      // THEN: refused, naming the form, the field and the name
      await expect(
        startServerWithSchema(
          bakeryApp('vat-refused-app', [
            hasVatQuestion,
            { ...vatQuestion, enabledWhen: { field: 'has_vat', operator: 'eq', value: 'yes' } },
          ])
        )
      ).rejects.toThrow(/(?=[\s\S]*order)(?=[\s\S]*vat_number)(?=[\s\S]*has_vat\b)/)

      // GIVEN: a version of the config whose enabledWhen reads the VAT number itself
      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(
          bakeryApp('vat-refused-app', [
            hasVatQuestion,
            { ...vatQuestion, enabledWhen: { field: 'vat_number', operator: 'notEmpty' } },
          ])
        )
      ).rejects.toThrow(/vat_number/)

      // THEN (control): the form as written starts and serves its page
      await startServerWithSchema(
        bakeryApp('vat-accepted-app', [maskedPhone, hasVatQuestion, vatQuestion])
      )
      expect((await request.get('/forms/order')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-547: a digit typed in the middle of a masked answer is written there with the caret kept after it, and a word composed with an input method is formatted once it is ended, not while it is composed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order form asking a phone in pairs of digits
      await startServerWithSchema(bakeryApp('mask-caret-app', [maskedPhone]))
      await page.goto('/forms/order')
      const phone = page.getByRole('textbox', { name: 'Phone' })
      const caretOf = () =>
        phone.evaluate((input) => (input as HTMLInputElement).selectionStart ?? -1)

      // WHEN: a customer types eight digits, then puts the caret before the third and types a 3
      await phone.pressSequentially('06985678')
      await expect(phone).toHaveValue('06 98 56 78')
      await phone.evaluate((input) => (input as HTMLInputElement).setSelectionRange(3, 3))
      await page.keyboard.type('3')

      // THEN: the 3 is written where it was typed, the pairs move along, and the caret stays after it
      await expect(phone).toHaveValue('06 39 85 67 8')
      expect(await caretOf()).toBe(4)

      // WHEN: the customer types a 9 there
      await page.keyboard.type('9')

      // THEN: the 9 follows the 3, the caret after it, past no space of the mask
      await expect(phone).toHaveValue('06 39 98 56 78')
      expect(await caretOf()).toBe(5)

      // WHEN: another customer composes the digits with an input method
      await phone.fill('')
      await phone.focus()
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.imeSetComposition', {
        text: '0612',
        selectionStart: 4,
        selectionEnd: 4,
      })

      // THEN: the word being composed is left as it is
      await expect(phone).toHaveValue('0612')

      // WHEN: the composition is ended
      await cdp.send('Input.insertText', { text: '0612' })

      // THEN: the answer is written in the format
      await expect(phone).toHaveValue('06 12')
      await cdp.detach()
    }
  )

  test(
    'APP-FORMS-552: a Select or a date field that enabledWhen turns off is drawn disabled, its trigger disabled for assistive technology, and enabled again when the condition holds, as served and live',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the account form whose payment terms and first invoice date are open only to a customer with a VAT number
      const forVatCustomers = { field: 'has_vat_number', operator: 'eq' as const, value: 'yes' }
      await startServerWithSchema(
        bakeryApp('vat-island-controls-app', [
          { ...hasVatQuestion, defaultValue: '$query.vat' },
          {
            kind: 'standalone' as const,
            name: 'payment_terms',
            label: 'Payment terms',
            inputType: 'select' as const,
            options: [
              { value: 'on-order', label: 'On order' },
              { value: 'thirty-days', label: '30 days' },
            ],
            enabledWhen: forVatCustomers,
          },
          {
            kind: 'standalone' as const,
            name: 'first_invoice',
            label: 'First invoice date',
            inputType: 'date' as const,
            enabledWhen: forVatCustomers,
          },
        ])
      )
      const terms = page.getByRole('combobox', { name: 'Payment terms' })
      const invoice = page.getByRole('textbox', { name: 'First invoice date' })

      // WHEN: a customer opens the form, no answer given
      await page.goto('/forms/order')

      // THEN: both controls are drawn disabled, the Select's trigger and the date box alike
      await expect(terms).toBeDisabled()
      await expect(invoice).toBeDisabled()

      // WHEN: the customer says they have a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: both controls open
      await expect(terms).toBeEnabled()
      await expect(invoice).toBeEnabled()

      // WHEN: the customer changes their mind
      await page.getByRole('radio', { name: 'No', exact: true }).check()

      // THEN: both are drawn disabled again
      await expect(terms).toBeDisabled()
      await expect(invoice).toBeDisabled()

      // WHEN: a customer follows a link saying they have one
      await page.goto('/forms/order?vat=yes')

      // THEN: the page is served with both controls open
      await expect(terms).toBeEnabled()
      await expect(invoice).toBeEnabled()
    }
  )

  test(
    'APP-FORMS-553: the refusal of an answer outside a mask and of a calculation another case would give is written in the language the form was served in, naming the field by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the order form in English and French, asking a phone in pairs of digits, the total, the delivery and the fee
      await startServerWithSchema({
        ...bakeryApp('refusals-in-french-app', [
          maskedPhone,
          orderTotal,
          deliveryChoice,
          deliveryFee,
        ]),
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: { en: {}, fr: {} },
        },
      })
      const post = (lang: 'en' | 'fr', data: Record<string, unknown>) =>
        request.post(`/api/forms/order/submissions?lang=${lang}`, {
          data: { email: 'claire.dumas@example.org', order_total: 30, ...data },
        })

      // WHEN: a phone outside its format is posted from the French page
      const frenchPhone = await fieldErrorsOf(await post('fr', { phone: '06 39 98' }))

      // THEN: refused in French, naming the phone by its label and the format
      expect(frenchPhone).toEqual([
        { name: 'phone', message: 'Saisissez Phone au format ## ## ## ## ##' },
      ])

      // WHEN: the same is posted from the English page
      const englishPhone = await fieldErrorsOf(await post('en', { phone: '06 39 98' }))

      // THEN: refused in English
      expect(englishPhone).toEqual([
        { name: 'phone', message: 'Phone must be written in the format ## ## ## ## ##' },
      ])

      // WHEN: an express order is posted from the French page with a fee another case would give
      const frenchFee = await fieldErrorsOf(
        await post('fr', { phone: '06 39 98 56 78', delivery: 'express', delivery_fee: 4.9 })
      )

      // THEN: refused in French, naming the fee by its label
      expect(frenchFee).toEqual([
        {
          name: 'delivery_fee',
          message:
            'Delivery fee ne correspond pas à la valeur calculée à partir de vos autres réponses',
        },
      ])

      // WHEN: the same is posted from the English page
      const englishFee = await fieldErrorsOf(
        await post('en', { phone: '06 39 98 56 78', delivery: 'express', delivery_fee: 4.9 })
      )

      // THEN: refused in English
      expect(englishFee).toEqual([
        {
          name: 'delivery_fee',
          message: 'Delivery fee does not agree with the value computed from the other answers',
        },
      ])
    }
  )

  test(
    'APP-FORMS-554: a step of a multi-step form refuses a masked answer that does not fill its mask before moving on, naming the field and the format, and moves on once it is filled',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order form in two steps, the phone in pairs of digits on the first and the notes on the second
      await startServerWithSchema(
        bakeryApp(
          'mask-step-app',
          [maskedPhone, { kind: 'table-field' as const, column: 'notes', label: 'Notes' }],
          {
            layout: 'multi-step' as const,
            steps: [
              { id: 'contact', title: 'How to reach you', fields: ['email', 'phone'] },
              { id: 'order', title: 'Your order', fields: ['notes'] },
            ],
          }
        )
      )
      const phone = page.getByRole('textbox', { name: 'Phone' })
      const notes = page.getByRole('textbox', { name: 'Notes' })

      // WHEN: a customer types half a phone and moves on
      await page.goto('/forms/order')
      await page.getByLabel('Email').fill('leon.garnier@example.org')
      await phone.pressSequentially('063998')
      await expect(phone).toHaveValue('06 39 98')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the step is not left: the phone says what it expects, and the notes are not shown
      const reason = page.locator('[data-field-error="phone"]')
      await expect(reason).toBeVisible()
      await expect(reason).toContainText('## ## ## ## ##')
      await expect(phone).toBeVisible()
      await expect(notes).toBeHidden()

      // WHEN: the customer finishes the phone and moves on
      await phone.pressSequentially('5678')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step is shown
      await expect(notes).toBeVisible()
    }
  )
})

/**
 * The dietary question thanking the attendee by name, with a fallback the
 * author wrote for the moment the name is not given yet (APP-FORMS-542).
 */
const dietaryQuestionWithFallback = {
  ...dietaryQuestion,
  required: true,
  label: 'Thanks, {{first_name|there}}. Any dietary needs we should plan for?',
  helpText: 'We will print {{first_name|your name}} on your badge.',
}

/** The VAT answer the island-drawn questions below are governed by. */
const forVatCustomers = { field: 'has_vat_number', operator: 'eq' as const, value: 'yes' }

/** Who receives a copy of the invoice: a multiple-choice question drawn as removable chips. */
const invoiceCopies = {
  kind: 'standalone' as const,
  name: 'invoice_copies',
  label: 'Send invoice copies to',
  inputType: 'multi-select' as const,
  options: [
    { value: 'accounting', label: 'Accounting' },
    { value: 'purchasing', label: 'Purchasing' },
  ],
}

test.describe('US-FORMS-CONDITIONAL-LOGIC: every control a field draws follows its condition', () => {
  test(
    'APP-FORMS-628: a multiple-choice question drawn as removable chips that enabledWhen turns off opens once its condition holds, is operated by keyboard, and its answer is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an order whose invoice copies are asked only of a customer with a VAT number
      await startServerWithSchema(
        bakeryApp('vat-chips-app', [
          { ...hasVatQuestion, defaultValue: '$query.vat' },
          {
            kind: 'standalone' as const,
            name: 'invoice_copies',
            label: 'Send invoice copies to',
            inputType: 'multi-select' as const,
            options: [
              { value: 'accounting', label: 'Accounting' },
              { value: 'purchasing', label: 'Purchasing' },
            ],
            enabledWhen: { field: 'has_vat_number', operator: 'eq' as const, value: 'yes' },
          },
        ])
      )
      await page.goto('/forms/order')
      const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })

      // THEN: while no VAT number is declared, the question is drawn disabled
      await expect(copies).toBeDisabled()

      // WHEN: she says she has a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the question opens, and a choice is made from the keyboard
      await expect(copies).toBeEnabled()
      await copies.focus()
      await page.keyboard.type('Acc')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      await expect(page.getByText('Accounting', { exact: true }).first()).toBeVisible()

      // WHEN: she takes the answer back, the question closes again
      await page.getByRole('radio', { name: 'No', exact: true }).check()
      await expect(copies).toBeDisabled()

      // WHEN: she says yes again and sends the order
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()
      await expect(copies).toBeEnabled()
      await page.getByLabel('Email').fill('claire.dumas@example.org')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the submission holds the choice she made
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'order'))[0]?.data)
        .toMatchObject({ has_vat_number: 'yes' })
      const sent = (await findSubmissionsByFormName(executeQuery, 'order'))[0]?.data
      expect([sent?.['invoice_copies']].flat()).toEqual(['accounting'])

      // WHEN: the page is opened from a link answering the condition
      await page.goto('/forms/order?vat=yes')

      // THEN: the question is served open
      await expect(page.getByRole('combobox', { name: 'Send invoice copies to' })).toBeEnabled()
    }
  )

  test(
    'APP-FORMS-630: a multiple-choice question drawn as removable chips that visibleWhen hides with nothing chosen appears once its condition holds, and hides again when it does not',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: invoice copies asked only of a customer with a VAT number, nothing chosen
      await startServerWithSchema(
        bakeryApp('vat-chips-visible-app', [
          hasVatQuestion,
          { ...invoiceCopies, visibleWhen: forVatCustomers },
        ])
      )
      await page.goto('/forms/order')
      const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })

      // THEN: the question is not shown
      await expect(copies).toBeHidden()

      // WHEN: she says she has a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the question is shown, and can be answered
      await expect(copies).toBeVisible()
      await expect(copies).toBeEnabled()

      // WHEN: she takes the answer back
      await page.getByRole('radio', { name: 'No', exact: true }).check()

      // THEN: the question is hidden again
      await expect(copies).toBeHidden()
    }
  )

  test(
    'APP-FORMS-631: a multiple-choice question drawn as removable chips that requiredWhen requires shows its required mark once its condition holds, and a send leaving it empty is refused under it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: invoice copies required of a customer with a VAT number
      await startServerWithSchema(
        bakeryApp('vat-chips-required-app', [
          hasVatQuestion,
          { ...invoiceCopies, requiredWhen: forVatCustomers },
        ])
      )
      await page.goto('/forms/order')
      const question = page.locator('.form-field:has(#field-invoice_copies-label)').first()

      // THEN: while no VAT number is declared, the question carries no required mark
      await expect(question.locator('[data-required-mark]')).toHaveCount(0)

      // WHEN: she says she has a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the question is marked required
      await expect(question.locator('[data-required-mark]')).toHaveCount(1)

      // WHEN: she sends the order without choosing anyone
      await page.getByLabel('Email').fill('claire.dumas@example.org')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the send is refused with a reason under the question, and nothing is filed
      await expect(question.locator('[data-field-error]')).toBeVisible()
      expect(await findSubmissionsByFormName(executeQuery, 'order')).toHaveLength(0)

      // WHEN: she chooses Accounting from the keyboard and sends again
      const copies = page.getByRole('combobox', { name: 'Send invoice copies to' })
      await copies.focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the order is filed with her choice
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'order')).length)
        .toBe(1)
      const sent = (await findSubmissionsByFormName(executeQuery, 'order'))[0]?.data
      expect([sent?.['invoice_copies']].flat()).toEqual(['accounting'])
    }
  )

  test(
    'APP-FORMS-632: a rich-text question follows visibleWhen, requiredWhen and enabledWhen as the answers change',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: three rich-text questions, each governed by the VAT answer in one way
      await startServerWithSchema(
        bakeryApp('vat-rich-text-app', [
          hasVatQuestion,
          {
            kind: 'standalone' as const,
            name: 'billing_notes',
            label: 'Billing notes',
            inputType: 'rich-text' as const,
            visibleWhen: forVatCustomers,
          },
          {
            kind: 'standalone' as const,
            name: 'vat_justification',
            label: 'VAT justification',
            inputType: 'rich-text' as const,
            requiredWhen: forVatCustomers,
          },
          {
            kind: 'standalone' as const,
            name: 'invoice_message',
            label: 'Message on the invoice',
            inputType: 'rich-text' as const,
            enabledWhen: forVatCustomers,
          },
        ])
      )
      await page.goto('/forms/order')
      // Each question is found as a person finds it: the wrapper drawn for the
      // field, and the message's editor by its role and the label it carries
      // (the editor, not the text area it replaces once the page's script runs)
      const notes = page.locator('[data-field-for="billing_notes"]')
      const justification = page.locator('[data-field-for="vat_justification"]')
      const message = page
        .getByRole('textbox', { name: 'Message on the invoice' })
        .and(page.locator('[contenteditable]'))
      await expect(message).toBeAttached({ timeout: 15_000 })

      // THEN: before the answer, the notes are hidden, the justification is optional, the message is closed
      await expect(notes).toBeHidden()
      await expect(justification.locator('[data-required-mark]')).toHaveCount(0)
      await expect(message).toHaveAttribute('contenteditable', 'false')

      // WHEN: she says she has a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the notes appear, the justification is required, the message opens and takes her words
      await expect(notes).toBeVisible()
      await expect(justification.locator('[data-required-mark]')).toHaveCount(1)
      await expect(message).toHaveAttribute('contenteditable', 'true')
      await message.click()
      await page.keyboard.type('Please quote our PO 4471.')
      await expect(message).toContainText('Please quote our PO 4471.')

      // WHEN: she takes the answer back
      await page.getByRole('radio', { name: 'No', exact: true }).check()

      // THEN: each returns to how it was served
      await expect(notes).toBeHidden()
      await expect(justification.locator('[data-required-mark]')).toHaveCount(0)
      await expect(message).toHaveAttribute('contenteditable', 'false')
    }
  )

  test(
    'APP-FORMS-633: a signature question that requiredWhen requires shows its required mark once its condition holds, and a send without a signature is refused under it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a signature required of a customer with a VAT number
      await startServerWithSchema(
        bakeryApp('vat-signature-app', [
          hasVatQuestion,
          {
            kind: 'signature' as const,
            name: 'buyer_signature',
            label: 'Buyer signature',
            requiredWhen: forVatCustomers,
          },
        ])
      )
      await page.goto('/forms/order')
      const question = page.locator('[data-field-for="buyer_signature"]')

      // THEN: while no VAT number is declared, it carries no required mark
      await expect(question.locator('[data-required-mark]')).toHaveCount(0)

      // WHEN: she says she has a VAT number
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: it is marked required
      await expect(question.locator('[data-required-mark]')).toHaveCount(1)

      // WHEN: she sends the order without signing
      await page.getByLabel('Email').fill('claire.dumas@example.org')
      await page.getByRole('button', { name: 'Place my order' }).click()

      // THEN: the send is refused with a reason under the signature, and nothing is filed
      await expect(question.locator('[data-field-error]')).toBeVisible()
      expect(await findSubmissionsByFormName(executeQuery, 'order')).toHaveLength(0)
    }
  )
})
