/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `formRef` — Reference Top-Level Form from a Data-Form Component
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF
 *
 * Covers the in-page-component contract for top-level forms: a `type: 'form'` component referencing
 * `app.forms[].name` via `formRef`. Mutual exclusion with `dataSource`/`fields`, host-page access
 * composition, and the shared submitTo pipeline.
 */

const subscribersTable = {
  id: 1,
  name: 'subscribers',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

const newsletterForm = {
  id: 1,
  name: 'newsletter',
  title: 'Subscribe to our newsletter',
  submitTo: { table: 'subscribers' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
  ],
  onSuccess: { type: 'toast' as const, message: 'Subscribed!' },
}

// Built-in roles `admin`/`member`/`viewer` are always available — declaring
// them as custom `roles` conflicts with the built-ins and fails schema decode.
// Auth is configured with the email/password strategy only.
const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

// The submit-button label a page-form component overrides via `props.label`.
// Deliberately NOT a substring of `newsletterForm.title` ('Subscribe to our
// newsletter'), so an assertion on it cannot be satisfied by the title and can
// therefore tell an honored override apart from a discarded one.
const SUBMIT_OVERRIDE = 'Join the list'

// ─── The composer ───────────────────────────────────────────────────────────
//
// A `formRef` form drawn as the box at the foot of a conversation
// (`presentation: composer`) and appending what it sends to the bound
// `message-scroller` on the same page (`appendTo`). The channel is filled from
// the page's record with `inlinePrefill` + `lockPrefill`, so the member chooses
// nothing but what they write. The scroller's own behaviour is specified in
// `specs/design-system/component-types/layout/message-scroller.spec.ts`; these
// specs pin only what the composer adds to it.

const channelsTable = {
  id: 2,
  name: 'channels',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
  permissions: { read: 'authenticated' as const },
}

const channelMessagesTable = {
  id: 3,
  name: 'messages',
  fields: [
    { id: 1, name: 'body', type: 'long-text' as const },
    {
      id: 2,
      name: 'channel',
      type: 'relationship' as const,
      relatedTable: 'channels',
      relationType: 'many-to-one' as const,
    },
    { id: 3, name: 'voice_note', type: 'single-attachment' as const },
    { id: 4, name: 'gif', type: 'url' as const },
    { id: 5, name: 'author', type: 'created-by' as const },
    { id: 6, name: 'created_at', type: 'created-at' as const },
  ],
  permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
}

const newMessageForm = {
  id: 2,
  name: 'new-message',
  title: 'New message',
  access: { require: 'authenticated' as const },
  submitTo: { table: 'messages' },
  fields: [
    { kind: 'table-field' as const, column: 'body', label: 'Message' },
    { kind: 'table-field' as const, column: 'channel', hidden: true },
    {
      kind: 'table-field' as const,
      column: 'voice_note',
      label: 'Voice note',
      accept: 'audio/*',
      recordAudio: {},
    },
    { kind: 'table-field' as const, column: 'gif', hidden: true },
  ],
}

/** The composer, appended to the channel feed, with its channel locked to the page's record. */
const composer = (extra: Record<string, unknown> = {}) => ({
  type: 'form',
  formRef: 'new-message',
  presentation: 'composer',
  appendTo: 'channel-feed',
  inlinePrefill: { prefill: { channel: '$parent.id' }, lockPrefill: true },
  ...extra,
})

const GIPHY_KEY = 'giphy-e2e-7f3a9c1d'

const composerApp = (
  composerComponent: Record<string, unknown>,
  connections: readonly ReturnType<typeof giphyConnection>[] = []
) => ({
  name: 'atelier-marceau-chat',
  auth: authConfig,
  env: [{ key: 'GIPHY_API_KEY', default: GIPHY_KEY }],
  ...(connections.length > 0 ? { connections } : {}),
  tables: [channelsTable, channelMessagesTable],
  forms: [newMessageForm],
  pages: [
    {
      name: 'channel',
      path: '/channels/:id',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: 'Channel', description: 'One channel of the workshop' },
      dataSource: { table: 'channels', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'message-scroller',
          height: '320px',
          autoScroll: true,
          props: { id: 'channel-feed', 'data-testid': 'channel-feed' },
          dataSource: {
            table: 'messages',
            filter: [{ field: 'channel', operator: 'eq', value: '$param.id' }],
            sort: [{ field: 'created_at', direction: 'asc' }],
          },
          authorField: 'author',
          dayField: 'created_at',
          children: [
            {
              type: 'message',
              timestamp: '$record.created_at',
              children: [
                { type: 'bubble', content: '$record.body' },
                { type: 'image', props: { src: '$record.gif', alt: 'GIF' } },
              ],
            },
          ],
        },
        composerComponent,
      ],
    },
  ],
})

/** The GIPHY connection as `sovrium library add connection/giphy` installs it, its base URL at the mock server. */
const giphyConnection = (mockServer: MockServer) => ({
  name: 'giphy',
  type: 'apiKey' as const,
  label: 'GIPHY',
  props: { key: '$env.GIPHY_API_KEY', query: 'api_key' },
  baseUrl: mockServer.getApiUrl('giphy'),
  operations: [
    {
      name: 'search',
      method: 'GET' as const,
      path: '/v1/gifs/search',
      params: {
        q: { in: 'query' as const, type: 'string' as const, required: true as const },
        limit: { in: 'query' as const, type: 'integer' as const },
        rating: { in: 'query' as const, type: 'string' as const },
      },
    },
    {
      name: 'get',
      method: 'GET' as const,
      path: '/v1/gifs/{gif_id}',
      params: { gif_id: { in: 'path' as const, type: 'string' as const, required: true as const } },
    },
  ] as const,
})

/** A real 1×1 GIF89a (43 bytes), so an `<img>` that draws it has a natural width. */
const TINY_GIF = Uint8Array.from(
  Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
)

/** The two applause GIFs of the "bravo" search: provider id, title, sizes. */
const BRAVO_GIFS = [
  {
    id: 'xT9IgG50Fb7Mi0prBC',
    title: 'Applause Bravo GIF',
    size: ['480', '270'],
    thumb: ['200', '113'],
  },
  {
    id: 'l3q2XhfQ8oCkm1Ts4',
    title: 'Standing Ovation GIF',
    size: ['480', '360'],
    thumb: ['200', '150'],
  },
] as const

/**
 * Serve every "bravo" GIF and its small rendition from the mock server as real
 * GIF bytes, at the media addresses the search answer names. Only the app's
 * server ever fetches them: the browser is handed the app's own addresses.
 */
const seedGiphyMedia = async (mockServer: MockServer): Promise<void> => {
  for (const gif of BRAVO_GIFS) {
    await mockServer.seedFile(`giphy/media/${gif.id}/giphy.gif`, TINY_GIF, 'image/gif')
    await mockServer.seedFile(`giphy/media/${gif.id}/200w.gif`, TINY_GIF, 'image/gif')
  }
}

/** One GIPHY search answer, as the provider shapes it, its media at the mock server. */
const giphyBravo = (mockServer: MockServer) => ({
  data: BRAVO_GIFS.map((gif) => ({
    id: gif.id,
    title: gif.title,
    images: {
      original: {
        url: mockServer.getFileUrl(`giphy/media/${gif.id}/giphy.gif`),
        width: gif.size[0],
        height: gif.size[1],
      },
      fixed_width: {
        url: mockServer.getFileUrl(`giphy/media/${gif.id}/200w.gif`),
        width: gif.thumb[0],
        height: gif.thumb[1],
      },
    },
  })),
  pagination: { total_count: 2, count: 2, offset: 0 },
  meta: { status: 200, msg: 'OK', response_id: 'e2e' },
})

/** Count the channel's messages, by SQL. */
const messageCount = async (
  executeQuery: (sql: string) => Promise<{ rows: unknown[] }>
): Promise<number> =>
  Number(
    ((await executeQuery('SELECT count(*)::int AS n FROM messages')).rows[0] as { n: number }).n
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF: Reference Top-Level Form via formRef', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-FORM-FORMREF-001: formRef referencing an unknown forms[].name fails app schema validation naming page, component, and missing form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A page with a form component pointing at a non-existent formRef "ghost-form"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'unknown-formref-app',
          tables: [subscribersTable],
          forms: [newsletterForm],
          pages: [
            {
              name: 'landing',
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
      ).rejects.toThrow(/landing.*formRef.*ghost-form/)
      // THEN: Error names the page, the component, and the missing form
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-002: when formRef is set, the component renders the referenced form with all its behavior intact',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app with a multi-step top-level form referenced from a landing page
      await startServerWithSchema({
        name: 'inherit-behavior-app',
        tables: [
          {
            ...subscribersTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'newsletter',
            title: 'Subscribe',
            submitTo: { table: 'subscribers' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            steps: [
              { id: 'who', fields: ['name'] },
              { id: 'contact', fields: ['email'] },
            ],
            onSuccess: { type: 'toast', message: 'Welcome' },
          },
        ],
        pages: [
          {
            name: 'landing',
            path: '/',
            components: [{ type: 'form', formRef: 'newsletter' } as never],
          },
        ],
      })

      // WHEN: Visitor loads the landing page
      const response = await request.get('/')
      // THEN: Multi-step rendering is present (step "who" visible, "contact" deferred)
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toMatch(/Next|Continue|step/i)
      expect(html).toContain('Subscribe')
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-003: formRef + dataSource OR fields on the same component fails validation with a single conflict error, and fieldGroups is refused outright',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const baseSchema = {
        name: 'mut-excl-app',
        tables: [subscribersTable],
        forms: [newsletterForm],
      }

      // GIVEN: formRef + dataSource — schema rejects with a single conflict error
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          ...baseSchema,
          pages: [
            {
              name: 'landing',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'newsletter',
                  dataSource: { table: 'subscribers' },
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/formRef.*mutually exclusive.*dataSource/)

      // GIVEN: formRef + inline fields[] — schema rejects
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          ...baseSchema,
          pages: [
            {
              name: 'landing',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'newsletter',
                  fields: [{ field: 'name' }],
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/formRef.*mutually exclusive.*fields/)

      // GIVEN: formRef + fieldGroups[] — the page form no longer declares field
      // groups (they belong to the referenced forms[] entry), so the key is refused
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          ...baseSchema,
          pages: [
            {
              name: 'landing',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'newsletter',
                  fieldGroups: [{ label: 'Group', fields: ['name'] }],
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/fieldGroups/)
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-004: only display-layer overrides (props/responsive/visibility) are honored; layout and action overrides are ignored with a warning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Two page-form components referencing the SAME top-level form.
      //
      //  - `visible-embed` carries the display overrides under test plus a
      //    `layout` override that must be ignored. Its `visibility` names
      //    `when: 'unauthenticated'`, which ADMITS the anonymous visitor below,
      //    so the overrides are observable in the rendered HTML.
      //  - `gated-embed` carries a `visibility` that EXCLUDES that same visitor.
      //
      // Two components rather than one because the criterion asserts `visibility` is honored, and
      // "honored" has two directions: admitting and excluding. One component can only demonstrate
      // one of them, and the excluding direction cannot coexist with an assertion that the form
      // rendered. A single component carrying `visibility: { roles: ['member'] }` would ask for
      // both at once from an anonymous request: honoring it drops the component (`expandFormRefs`
      // skips a formRef hidden for the session, form-ref-resolver.ts), so the render assertion
      // could never hold.
      await startServerWithSchema({
        name: 'overrides-app',
        tables: [
          {
            ...subscribersTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [newsletterForm],
        pages: [
          {
            name: 'landing',
            path: '/',
            components: [
              {
                type: 'form',
                formRef: 'newsletter',
                props: {
                  label: SUBMIT_OVERRIDE,
                  variant: 'primary',
                  'data-testid': 'visible-embed',
                },
                responsive: { mobile: { props: { className: 'stack' } } },
                visibility: { when: 'unauthenticated' },
                layout: 'two-column',
              } as never,
              {
                type: 'form',
                formRef: 'newsletter',
                props: { 'data-testid': 'gated-embed' },
                visibility: { roles: ['member'] },
              } as never,
            ],
          },
        ],
      })

      // WHEN: An anonymous visitor loads the landing page.
      const response = await request.get('/')
      // THEN: The page boots despite the unsupported `layout` override — it is
      // ignored, not a decode failure.
      expect(response.status()).toBe(200)
      const html = await response.text()

      // THEN: `props.label` reaches the submit button.
      //
      // The literal is deliberately NOT a substring of the form's own title ('Subscribe to our
      // newsletter'). Asserting `toContain('Subscribe')` would match the TITLE, and hold whether or
      // not `props.label` was read at all. Anchored on the submit `<button>` so the match cannot
      // come from an attribute or an unrelated node.
      expect(html).toMatch(
        new RegExp(`<button[^>]*type="submit"[^>]*>\\s*${SUBMIT_OVERRIDE}\\s*</button>`)
      )
      // AND: the form's own `display.submitLabel` default is not ALSO emitted —
      // the override replaces it rather than rendering beside it.
      expect(html).not.toContain('>Submit<')

      // THEN: `props.variant` reaches the wrapper as a display override.
      expect(html).toContain('data-variant="primary"')
      expect(html).toContain('embedded-form--primary')

      // THEN: `visibility` is honored in BOTH directions — the admitting embed
      // rendered, the excluding one did not reach the HTML at all.
      expect(html).toContain('data-testid="visible-embed"')
      expect(html).not.toContain('gated-embed')

      // THEN: the ignored `layout: 'two-column'` did not reshape the embedded
      // form — its structure still comes from `forms[]`, whose layout is flat.
      expect(html).not.toContain('two-column')
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-005: host page access applies via formRef; the same form remains independently public at /forms/{name}',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app with an authenticated page that embeds the public newsletter form
      await startServerWithSchema({
        name: 'access-compose-app',
        auth: authConfig,
        tables: [subscribersTable],
        forms: [newsletterForm],
        pages: [
          {
            name: 'private',
            path: '/private',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [{ type: 'form', formRef: 'newsletter' } as never],
          },
        ],
      })

      // WHEN: Anonymous visitor hits the private page
      const privatePage = await request.get('/private')
      // THEN: 401/302 (host page gate denies)
      expect([302, 401]).toContain(privatePage.status())

      // WHEN: Anonymous visitor hits the canonical /forms/newsletter route
      const direct = await request.get('/forms/newsletter')
      // THEN: 200 (the form's own access remains the default public)
      expect(direct.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-006: submitting the embedded form executes the top-level form submitTo + onSuccess pipeline (one bound table row)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: An app with the newsletter form embedded on the landing page
      await startServerWithSchema({
        name: 'submit-shared-app',
        tables: [
          {
            ...subscribersTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [newsletterForm],
        pages: [
          {
            name: 'landing',
            path: '/',
            components: [{ type: 'form', formRef: 'newsletter' } as never],
          },
        ],
      })

      // WHEN: A submission lands at the canonical endpoint (page-embedded forms post here)
      const submission = await request.post('/api/forms/newsletter/submissions', {
        data: { name: 'Embed', email: 'embed@example.com' },
        headers: { Referer: '/' },
      })
      // THEN: 201 success
      expect(submission.status()).toBe(201)

      // THEN: Exactly one row in subscribers
      const subs = await executeQuery(
        'SELECT count(*)::int AS n FROM subscribers WHERE email = $1',
        ['embed@example.com']
      )
      expect((subs.rows[0] as { n: number }).n).toBe(1)

      // Whether an embedded submission ALSO writes a ledger row is the forms
      // feature's rule (no row by default, a row with `storeSubmission: true`
      // or `availability.maxSubmissions`), specified once in
      // specs/forms/embedded-in-pages.spec.ts — not restated here.
    }
  )

  // A page form that embeds a hosted form by reference is still a `form` to a reader of the page:
  // the element standing for it is stamped `form`, never `customHTML`.
  const supportHomeApp = {
    name: 'formref-stamp-app',
    tables: [
      {
        ...subscribersTable,
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    forms: [newsletterForm],
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Help centre', description: 'Ask us anything' },
        components: [
          { type: 'text', element: 'h1', content: 'How can we help?' },
          { type: 'form', formRef: 'newsletter', props: { id: 'home-signup' } } as never,
        ],
      },
    ],
  }

  test(
    'APP-PAGES-FORM-FORMREF-007: a page form that embeds a hosted form by reference is named `form`, once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a help-centre home page embedding the newsletter form by `formRef`
      await startServerWithSchema(supportHomeApp)

      // WHEN: the page is opened
      await page.goto('/')

      // THEN (control): the referenced form is drawn where the author put it
      const embedded = page.locator('#home-signup[data-form-ref="newsletter"]')
      await expect(embedded).toHaveCount(1)
      await expect(embedded).toContainText('Subscribe to our newsletter')
      await expect(embedded.locator('input[name="email"]')).toBeVisible()

      // AND: the element standing for it is named the type the author wrote
      await expect(embedded).toHaveAttribute('data-component-type', 'form')

      // AND: nothing on the page names it as a raw HTML block, and one element names the form
      await expect(page.locator('[data-component-type="customHTML"]')).toHaveCount(0)
      await expect(page.locator('[data-component-type="form"]')).toHaveCount(1)
    }
  )

  // ============================================================================
  // The composer — a formRef form drawn at the foot of a conversation
  // ============================================================================

  test(
    'APP-PAGES-FORM-FORMREF-008: a composer sends on Enter, clears its box and the message appears in the conversation at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the #atelier channel page, its conversation and its composer
      await startServerWithSchema(composerApp(composer()))
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      await page.goto('/channels/1')
      const box = page.getByRole('textbox', { name: 'Message' })
      await expect(box).toBeVisible()

      // AND: the channel is not a field the member is offered
      await expect(page.getByRole('combobox', { name: /channel/i })).toHaveCount(0)

      // WHEN: Camille types a message and presses Enter
      await box.fill('The linen for the Dubois order has arrived.')
      await box.press('Enter')

      // THEN: the turn is in the conversation and the box is empty again
      await expect(
        page.getByTestId('channel-feed').getByText('The linen for the Dubois order has arrived.')
      ).toBeVisible()
      await expect(box).toHaveValue('')

      // AND: one record was created, in the page's channel
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT channel FROM messages WHERE body = 'The linen for the Dubois order has arrived.'"
              )
            ).rows
        )
        .toEqual([{ channel: 1 }])
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-009: Shift+Enter in a composer adds a line break and sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the composer of the #atelier channel
      await startServerWithSchema(composerApp(composer()))
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      await page.goto('/channels/1')
      const box = page.getByRole('textbox', { name: 'Message' })

      // WHEN: Camille writes a first line, presses Shift+Enter, and writes a second
      await box.pressSequentially('Order for Thursday:')
      await box.press('Shift+Enter')
      await box.pressSequentially('twelve sheets of kraft')

      // THEN: the box holds both lines, and nothing was sent
      await expect(box).toHaveValue('Order for Thursday:\ntwelve sheets of kraft')
      expect(await messageCount(executeQuery)).toBe(0)
      await expect(page.getByTestId('channel-feed').getByText('Order for Thursday:')).toHaveCount(0)

      // WHEN: Enter is pressed
      await box.press('Enter')

      // THEN: one message holds both lines
      await expect.poll(() => messageCount(executeQuery)).toBe(1)
      const stored = await executeQuery('SELECT body FROM messages')
      expect((stored.rows[0] as { body: string }).body).toBe(
        'Order for Thursday:\ntwelve sheets of kraft'
      )
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-010: a file attached from the composer, or a voice note it records, is saved with the message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a composer whose form takes a voice note, recordable in the browser
      await startServerWithSchema(composerApp(composer()))
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      await page.goto('/channels/1')

      // WHEN: Camille opens the attach button, which holds the form's other fields
      await page.getByRole('button', { name: 'Attach' }).click()

      // THEN: the voice note can be recorded or picked as a file
      await expect(page.getByRole('button', { name: 'Record audio' })).toBeVisible()

      // WHEN: she picks a recording, writes a line and sends
      await page.getByLabel('Voice note').setInputFiles({
        name: 'press-noise.webm',
        mimeType: 'audio/webm',
        buffer: Buffer.from('1a45dfa3a34286810142f7810142f2810442f381084282847765626d', 'hex'),
      })
      const box = page.getByRole('textbox', { name: 'Message' })
      await box.fill('Listen to the press, it squeaks again.')
      await box.press('Enter')

      // THEN: the message is stored with the recording attached
      await expect
        .poll(async () => {
          const rows = (
            await executeQuery(
              "SELECT voice_note FROM messages WHERE body = 'Listen to the press, it squeaks again.'"
            )
          ).rows as { voice_note: unknown }[]
          return JSON.stringify(rows[0]?.voice_note ?? null)
        })
        .toContain('press-noise.webm')
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-011: a message the server refuses is withdrawn from the conversation and its error shown in the composer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the #atelier channel — and the channel then removed, so the
      // locked channel the composer sends no longer exists (422 on submit)
      await startServerWithSchema(composerApp(composer()))
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      await page.goto('/channels/1')
      const box = page.getByRole('textbox', { name: 'Message' })
      await expect(box).toBeVisible()
      await executeQuery('DELETE FROM channels WHERE id = 1')

      // WHEN: Camille sends a message
      const answer = page.waitForResponse((response) =>
        response.url().includes('/api/forms/new-message/submissions')
      )
      await box.fill('Is anyone still here?')
      await box.press('Enter')

      // THEN: the server refuses it
      expect((await answer).status()).toBe(422)

      // AND: the turn shown at once is withdrawn, the error is shown in the
      // composer, and her text is kept so she can send it again
      const feed = page.getByTestId('channel-feed')
      await expect(feed.getByText('Is anyone still here?')).toHaveCount(0)
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(box).toHaveValue('Is anyone still here?')
      expect(await messageCount(executeQuery)).toBe(0)
    }
  )

  // ============================================================================
  // The composer's GIF picker
  // ============================================================================

  test(
    'APP-PAGES-FORM-FORMREF-012: a member searches GIFs from the composer and the one picked is posted, the search, the thumbnails and the GIF all served by the app with a key the browser never sees',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, mockServer }) => {
      // GIVEN: a composer with a GIF picker on the GIPHY connection, whose
      // search answers two applause GIFs for "bravo", their media held by the provider
      await seedGiphyMedia(mockServer)
      await mockServer.seedResponse('giphy/v1/gifs/search', giphyBravo(mockServer), 200, {
        query: { q: 'bravo' },
      })
      await startServerWithSchema(
        composerApp(composer({ gif: { connection: 'giphy', field: 'gif' } }), [
          giphyConnection(mockServer),
        ])
      )
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      const providerOrigin = new URL(mockServer.getFileUrl('giphy')).origin
      const browserRequests: string[] = []
      page.on('request', (request) => browserRequests.push(request.url()))
      const apiResponses: Response[] = []
      page.on('response', (response) => {
        if (response.url().includes('/api/')) apiResponses.push(response)
      })
      await page.goto('/channels/1')
      const appOrigin = new URL(page.url()).origin
      const pickedGif = `${appOrigin}/api/connections/giphy/gifs/xT9IgG50Fb7Mi0prBC`

      // WHEN: Camille opens the GIF picker and searches "bravo"
      await page.getByRole('button', { name: 'GIF' }).click()
      await page.getByRole('searchbox', { name: 'Search GIFs' }).fill('bravo')

      // THEN: each result's thumbnail is drawn from the app, never from the provider
      const firstResult = page.getByRole('button', { name: 'Applause Bravo GIF' })
      const thumbnail = firstResult.locator('img[src^="/api/connections/giphy/gifs/"]')
      await expect(thumbnail).toHaveCount(1)
      await expect
        .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0)

      // WHEN: she picks the first result
      await firstResult.click()

      // THEN: a message is posted in the channel, its GIF the app's own address of the picked GIF
      await expect
        .poll(async () => (await executeQuery('SELECT gif, channel FROM messages')).rows)
        .toEqual([{ gif: pickedGif, channel: 1 }])

      // AND: the turn draws the GIF from that address, and it loads
      const postedGif = page.getByTestId('channel-feed').locator(`img[src="${pickedGif}"]`)
      await expect(postedGif).toBeVisible()
      await expect
        .poll(() => postedGif.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0)

      // AND: the search reached the provider from the server, with the
      // operator's key in the query string GIPHY reads
      const providerRequests = await mockServer.getApiRequests()
      const searches = providerRequests.filter((r) => r.path.endsWith('/giphy/v1/gifs/search'))
      expect(searches).toHaveLength(1)
      expect(searches[0]!.search).toContain('q=bravo')
      expect(searches[0]!.search).toContain(`api_key=${GIPHY_KEY}`)

      // AND: the server fetched the picked GIF and its thumbnail from the provider's media host…
      expect(
        providerRequests.some((r) => r.path.endsWith('/giphy/media/xT9IgG50Fb7Mi0prBC/giphy.gif'))
      ).toBe(true)
      expect(
        providerRequests.some((r) => r.path.endsWith('/giphy/media/xT9IgG50Fb7Mi0prBC/200w.gif'))
      ).toBe(true)

      // …while the browser never contacted the provider at all
      expect(browserRequests.length).toBeGreaterThan(0)
      expect(browserRequests.filter((url) => url.startsWith(providerOrigin))).toEqual([])

      // AND: the key reached the browser nowhere — not in the page, not in any answer
      expect(await page.content()).not.toContain(GIPHY_KEY)
      const browserTraffic = await Promise.all(
        apiResponses.map((response) => response.text().catch(() => ''))
      )
      expect(browserTraffic.join('\n')).not.toContain(GIPHY_KEY)
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-013: a composer with no GIF connection draws no GIF button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the same composer without `gif`
      await startServerWithSchema(composerApp(composer()))
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })

      // WHEN: the channel opens
      await page.goto('/channels/1')

      // THEN: the composer is drawn — the control the absence stands on — and has no GIF button
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Attach' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'GIF' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FORM-FORMREF-014: a GIF search the provider fails shows an error and posts nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, mockServer }) => {
      // GIVEN: a GIF picker whose provider answers 503 for every search
      await mockServer.seedResponse(
        'giphy/v1/gifs/search',
        { meta: { status: 503, msg: 'Service Unavailable' } },
        503
      )
      await startServerWithSchema(
        composerApp(composer({ gif: { connection: 'giphy', field: 'gif' } }), [
          giphyConnection(mockServer),
        ])
      )
      await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
      await createAuthenticatedUser({
        name: 'Camille Martin',
        email: 'camille.martin@atelier-marceau.example',
      })
      await page.goto('/channels/1')

      // WHEN: Camille searches "bravo"
      await page.getByRole('button', { name: 'GIF' }).click()
      await page.getByRole('searchbox', { name: 'Search GIFs' }).fill('bravo')

      // THEN: the search reached the provider, an error is shown in the picker,
      // no result is offered, and nothing is posted
      await expect
        .poll(async () =>
          (await mockServer.getApiRequests()).some((r) => r.path.endsWith('/giphy/v1/gifs/search'))
        )
        .toBe(true)
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Applause Bravo GIF' })).toHaveCount(0)
      expect(await messageCount(executeQuery)).toBe(0)
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  test(
    'APP-PAGES-FORM-FORMREF-REGRESSION: validation, mutual exclusion, access composition, and shared submission pipeline',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      page,
      createAuthenticatedUser,
      mockServer,
    }) => {
      await test.step('APP-PAGES-FORM-FORMREF-001 + APP-PAGES-FORM-FORMREF-002 + APP-PAGES-FORM-FORMREF-005 + APP-PAGES-FORM-FORMREF-006: Boot an app with a public form referenced from a public landing page, an authenticated private page, and a multi-step sibling', async () => {
        await startServerWithSchema({
          name: 'formref-regression',
          auth: authConfig,
          tables: [subscribersTable],
          forms: [
            newsletterForm,
            {
              id: 2,
              name: 'newsletter-steps',
              title: 'Subscribe',
              submitTo: { table: 'subscribers' },
              layout: 'multi-step' as const,
              fields: [
                { kind: 'table-field' as const, column: 'name', required: true },
                { kind: 'table-field' as const, column: 'email', required: true },
              ],
              steps: [
                { id: 'who', fields: ['name'] },
                { id: 'contact', fields: ['email'] },
              ],
              onSuccess: { type: 'toast' as const, message: 'Welcome' },
            },
          ],
          pages: [
            {
              name: 'landing',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'newsletter',
                  props: { label: 'Subscribe' },
                } as never,
              ],
            },
            {
              name: 'stepped',
              path: '/stepped',
              components: [{ type: 'form', formRef: 'newsletter-steps' } as never],
            },
            {
              name: 'members',
              path: '/members',
              access: { require: 'authenticated', redirectTo: '/login' },
              components: [{ type: 'form', formRef: 'newsletter' } as never],
            },
          ],
        })
        const booted = await request.get('/')
        expect(booted.status()).toBe(200)
      })

      await test.step("APP-PAGES-FORM-FORMREF-002: an embedded formRef keeps the referenced form's own multi-step behaviour", async () => {
        const response = await request.get('/stepped')
        expect(response.status()).toBe(200)
        const html = await response.text()
        expect(html).toMatch(/Next|Continue|step/i)
        expect(html).toContain('Subscribe')
      })

      await test.step('Public landing page renders the embedded form anonymously', async () => {
        const r = await request.get('/')
        expect(r.status()).toBe(200)
        const html = await r.text()
        expect(html).toContain('Subscribe')
      })

      await test.step('APP-PAGES-FORM-FORMREF-005: Authenticated page denies anonymous, but /forms/newsletter remains public', async () => {
        const member = await request.get('/members')
        expect([302, 401]).toContain(member.status())
        const direct = await request.get('/forms/newsletter')
        expect(direct.status()).toBe(200)
      })

      await test.step('APP-PAGES-FORM-FORMREF-006: submitting the embedded form executes the top-level form submitTo + onSuccess pipeline (one bound table row)', async () => {
        const r = await request.post('/api/forms/newsletter/submissions', {
          data: { name: 'Reg', email: 'reg@example.com' },
          headers: { Referer: '/' },
        })
        expect(r.status()).toBe(201)

        const subs = await executeQuery(
          'SELECT count(*)::int AS n FROM subscribers WHERE email = $1',
          ['reg@example.com']
        )
        expect((subs.rows[0] as { n: number }).n).toBe(1)
      })

      await test.step('APP-PAGES-FORM-FORMREF-004: display-layer overrides reach the embedded form — props.label replaces the submit label, props.variant reaches the wrapper, visibility admits and excludes, and an unsupported layout override is ignored rather than fatal', async () => {
        // Re-boot on the SAME `subscribers` table (identical field list, so
        // table identity is unchanged and the re-boot is not read as a
        // destructive column drop) with two components referencing the one
        // form: `visible-embed` admits the anonymous visitor and carries the
        // overrides under test, `gated-embed` excludes that same visitor.
        await startServerWithSchema({
          name: 'formref-regression-overrides',
          tables: [
            {
              ...subscribersTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [newsletterForm],
          pages: [
            {
              name: 'landing',
              path: '/',
              components: [
                {
                  type: 'form',
                  formRef: 'newsletter',
                  props: {
                    label: SUBMIT_OVERRIDE,
                    variant: 'primary',
                    'data-testid': 'visible-embed',
                  },
                  responsive: { mobile: { props: { className: 'stack' } } },
                  visibility: { when: 'unauthenticated' },
                  layout: 'two-column',
                } as never,
                {
                  type: 'form',
                  formRef: 'newsletter',
                  props: { 'data-testid': 'gated-embed' },
                  visibility: { roles: ['member'] },
                } as never,
              ],
            },
          ],
        })

        // The unsupported `layout` override is ignored, not a decode failure.
        const response = await request.get('/')
        expect(response.status()).toBe(200)
        const html = await response.text()

        // `props.label` reaches the submit button. Anchored on the `<button>`
        // and on a literal absent from the form's own title, so the match
        // cannot come from the heading or from an attribute.
        expect(html).toMatch(
          new RegExp(`<button[^>]*type="submit"[^>]*>\\s*${SUBMIT_OVERRIDE}\\s*</button>`)
        )
        expect(html).not.toContain('>Submit<')

        // `props.variant` reaches the wrapper as a display override.
        expect(html).toContain('data-variant="primary"')
        expect(html).toContain('embedded-form--primary')

        // `visibility` honored in BOTH directions.
        expect(html).toContain('data-testid="visible-embed"')
        expect(html).not.toContain('gated-embed')

        // The ignored `layout: 'two-column'` did not reshape the embedded form.
        expect(html).not.toContain('two-column')
      })

      await test.step('APP-PAGES-FORM-FORMREF-003: formRef + dataSource OR fields on the same component fails validation with a single conflict error, and fieldGroups is refused outright', async () => {
        const baseSchema = {
          name: 'formref-regression-mut-excl',
          tables: [subscribersTable],
          forms: [newsletterForm],
        }

        await expect(
          startServerWithSchema({
            ...baseSchema,
            pages: [
              {
                name: 'landing',
                path: '/',
                components: [
                  {
                    type: 'form',
                    formRef: 'newsletter',
                    dataSource: { table: 'subscribers' },
                  } as never,
                ],
              },
            ],
          })
        ).rejects.toThrow(/formRef.*mutually exclusive.*dataSource/)

        await expect(
          startServerWithSchema({
            ...baseSchema,
            pages: [
              {
                name: 'landing',
                path: '/',
                components: [
                  { type: 'form', formRef: 'newsletter', fields: [{ field: 'name' }] } as never,
                ],
              },
            ],
          })
        ).rejects.toThrow(/formRef.*mutually exclusive.*fields/)

        await expect(
          startServerWithSchema({
            ...baseSchema,
            pages: [
              {
                name: 'landing',
                path: '/',
                components: [
                  {
                    type: 'form',
                    formRef: 'newsletter',
                    fieldGroups: [{ label: 'Group', fields: ['name'] }],
                  } as never,
                ],
              },
            ],
          })
        ).rejects.toThrow(/fieldGroups/)
      })

      {
        await test.step('APP-PAGES-FORM-FORMREF-REGRESSION-2: a reader finds the embedded form named as a form', async () => {
          await startServerWithSchema(supportHomeApp, { freshDatabase: true })
          await page.goto('/')
        })

        await test.step('APP-PAGES-FORM-FORMREF-007: the embedded form is named `form`, once', async () => {
          await expect(page.locator('#home-signup[data-form-ref="newsletter"]')).toHaveAttribute(
            'data-component-type',
            'form'
          )
          await expect(page.locator('[data-component-type="customHTML"]')).toHaveCount(0)
        })
      }

      // A reboot: the #atelier channel with its conversation and a composer
      // without a GIF picker. -011 removes the channel, so it runs last here.
      {
        const box = page.getByRole('textbox', { name: 'Message' })
        const feed = page.getByTestId('channel-feed')

        await test.step('APP-PAGES-FORM-FORMREF-013: a composer with no GIF connection draws no GIF button', async () => {
          await startServerWithSchema(composerApp(composer()), { freshDatabase: true })
          await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
          await createAuthenticatedUser({
            name: 'Camille Martin',
            email: 'camille.martin@atelier-marceau.example',
          })
          await page.goto('/channels/1')
          await expect(box).toBeVisible()
          await expect(page.getByRole('button', { name: 'Attach' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'GIF' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-FORM-FORMREF-008: Enter sends, the box clears and the turn appears at once', async () => {
          await expect(page.getByRole('combobox', { name: /channel/i })).toHaveCount(0)
          await box.fill('The linen for the Dubois order has arrived.')
          await box.press('Enter')
          await expect(feed.getByText('The linen for the Dubois order has arrived.')).toBeVisible()
          await expect(box).toHaveValue('')
          await expect.poll(() => messageCount(executeQuery)).toBe(1)
        })

        await test.step('APP-PAGES-FORM-FORMREF-009: Shift+Enter adds a line break and sends nothing', async () => {
          await box.pressSequentially('Order for Thursday:')
          await box.press('Shift+Enter')
          await box.pressSequentially('twelve sheets of kraft')
          await expect(box).toHaveValue('Order for Thursday:\ntwelve sheets of kraft')
          expect(await messageCount(executeQuery)).toBe(1)
          await box.press('Enter')
          await expect.poll(() => messageCount(executeQuery)).toBe(2)
        })

        await test.step('APP-PAGES-FORM-FORMREF-010: a voice note attached from the composer is saved with the message', async () => {
          await page.getByRole('button', { name: 'Attach' }).click()
          await expect(page.getByRole('button', { name: 'Record audio' })).toBeVisible()
          await page.getByLabel('Voice note').setInputFiles({
            name: 'press-noise.webm',
            mimeType: 'audio/webm',
            buffer: Buffer.from('1a45dfa3a34286810142f7810142f2810442f381084282847765626d', 'hex'),
          })
          await box.fill('Listen to the press, it squeaks again.')
          await box.press('Enter')
          await expect
            .poll(async () => {
              const rows = (
                await executeQuery(
                  "SELECT voice_note FROM messages WHERE body = 'Listen to the press, it squeaks again.'"
                )
              ).rows as { voice_note: unknown }[]
              return JSON.stringify(rows[0]?.voice_note ?? null)
            })
            .toContain('press-noise.webm')
        })

        await test.step('APP-PAGES-FORM-FORMREF-011: a refused message is withdrawn and its error shown, the text kept', async () => {
          // The channel removed (its messages first, which hold it): the
          // locked channel the composer sends no longer exists.
          await executeQuery('DELETE FROM messages')
          await executeQuery('DELETE FROM channels WHERE id = 1')
          const answer = page.waitForResponse((response) =>
            response.url().includes('/api/forms/new-message/submissions')
          )
          await box.fill('Is anyone still here?')
          await box.press('Enter')
          expect((await answer).status()).toBe(422)
          await expect(feed.getByText('Is anyone still here?')).toHaveCount(0)
          await expect(page.getByRole('alert')).toBeVisible()
          await expect(box).toHaveValue('Is anyone still here?')
          expect(await messageCount(executeQuery)).toBe(0)
        })
      }

      // A reboot: the composer with its GIF picker on the GIPHY connection.
      {
        await test.step('APP-PAGES-FORM-FORMREF-012: a picked GIF is posted, searched by the server and served by the app', async () => {
          await seedGiphyMedia(mockServer)
          await mockServer.seedResponse('giphy/v1/gifs/search', giphyBravo(mockServer), 200, {
            query: { q: 'bravo' },
          })
          await startServerWithSchema(
            composerApp(composer({ gif: { connection: 'giphy', field: 'gif' } }), [
              giphyConnection(mockServer),
            ]),
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO channels (name) VALUES ('atelier')")
          await createAuthenticatedUser({
            name: 'Camille Martin',
            email: 'camille.martin@atelier-marceau.example',
          })
          const providerOrigin = new URL(mockServer.getFileUrl('giphy')).origin
          const browserRequests: string[] = []
          page.on('request', (sent) => browserRequests.push(sent.url()))
          await page.goto('/channels/1')
          const pickedGif = `${new URL(page.url()).origin}/api/connections/giphy/gifs/xT9IgG50Fb7Mi0prBC`
          await page.getByRole('button', { name: 'GIF' }).click()
          await page.getByRole('searchbox', { name: 'Search GIFs' }).fill('bravo')
          const firstResult = page.getByRole('button', { name: 'Applause Bravo GIF' })
          await expect(firstResult.locator('img[src^="/api/connections/giphy/gifs/"]')).toHaveCount(
            1
          )
          await firstResult.click()
          await expect
            .poll(async () => (await executeQuery('SELECT gif, channel FROM messages')).rows)
            .toEqual([{ gif: pickedGif, channel: 1 }])
          await expect(
            page.getByTestId('channel-feed').locator(`img[src="${pickedGif}"]`)
          ).toBeVisible()
          const searches = (await mockServer.getApiRequests()).filter((r) =>
            r.path.endsWith('/giphy/v1/gifs/search')
          )
          expect(searches[0]!.search).toContain(`api_key=${GIPHY_KEY}`)
          expect(browserRequests.filter((url) => url.startsWith(providerOrigin))).toEqual([])
          expect(await page.content()).not.toContain(GIPHY_KEY)
        })

        await test.step('APP-PAGES-FORM-FORMREF-014: a search the provider fails shows an error and posts nothing', async () => {
          await mockServer.seedResponse(
            'giphy/v1/gifs/search',
            { meta: { status: 503, msg: 'Service Unavailable' } },
            503,
            { query: { q: 'encore' } }
          )
          const search = page.getByRole('searchbox', { name: 'Search GIFs' })
          if (!(await search.isVisible())) await page.getByRole('button', { name: 'GIF' }).click()
          await search.fill('encore')
          await expect(page.getByRole('alert')).toBeVisible()
          await expect(page.getByRole('button', { name: 'Applause Bravo GIF' })).toHaveCount(0)
          expect(await messageCount(executeQuery)).toBe(1)
        })
      }
    }
  )
})
