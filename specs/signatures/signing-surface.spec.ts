/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SIGNING_NOT_FOUND_BODY } from '@/domain/models/api/signatures/error'
import { test, expect } from '@/specs/fixtures'
import {
  CONTRACT_PDF,
  contextFor,
  createContract,
  mailIdsOf,
  openSigningSession,
  sendContract,
  sha256Of,
  signInSession,
  signingApp,
  signingLinkFor,
  storedSignatureOf,
} from './_signing-app'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the signing page a link opens
 *
 * Source: docs/user-stories/as-end-user/signatures/signing-surface.md
 * User Story: US-SIGNATURES-SIGNING-SURFACE
 * Spec ID prefix: APP-SIGNATURES-SURFACE-NNN
 *
 * What a signing link opens: the page and its `$signing` context, the signing
 * screens and their copy, the exchange of a link for a signing session, and the
 * sign and decline endpoints that session opens.
 */

test.use({ serverMode: 'inprocess' })

test.describe('US-SIGNATURES-SIGNING-SURFACE: Sign a document from the link I received', () => {
  test(
    'APP-SIGNATURES-SURFACE-001: a valid link opens the signing page without sign-in, drops the token from the address and sends no referrer',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent for signature
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
      const link = await signingLinkFor(mailpit, 'ada')

      // WHEN: Ada opens her link in a browser with no session
      const context = await contextFor(browser, link)
      const page = await context.newPage()
      const response = await page.goto(link)

      // THEN: the signing page is shown, its address no longer carries the token
      await expect(
        page.getByRole('heading', { name: 'Sign your employment contract' })
      ).toBeVisible()
      expect(new URL(page.url()).pathname).not.toBe(link)
      expect(page.url()).not.toContain(link.split('/').at(-1) as string)

      // THEN: the page asks the browser to send no referrer
      expect(response?.headers()['referrer-policy']).toBe('no-referrer')
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-002: unknown, expired, used and revoked links answer 404 with identical bodies',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: three contracts sent in parallel, then one expired, one signed, one withdrawn
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const expiredId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId: expiredId },
      })
      const expiredRequest = (await sent.json()).output.requestId as string
      const expiredLink = await signingLinkFor(mailpit, 'ada')
      await executeQuery(
        "UPDATE system.signature_requests SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1",
        [expiredRequest]
      )
      const seen1 = await mailIdsOf(mailpit)

      const usedId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId: usedId } })
      const usedLink = await signingLinkFor(mailpit, 'ada', seen1)
      const used = await openSigningSession(browser, usedLink)
      await signInSession(used.page, 'Ada Lovelace')
      await used.context.close()
      const seen2 = await mailIdsOf(mailpit)

      const revokedId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', {
        data: { recordId: revokedId },
      })
      const revokedLink = await signingLinkFor(mailpit, 'ada', seen2)
      await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId: revokedId, reason: 'Superseded' },
      })

      // WHEN: each link, and one nobody issued, is requested
      const answers = await Promise.all(
        [expiredLink, usedLink, revokedLink, '/sign/' + 'x'.repeat(43)].map((path) =>
          request.get(path, { maxRedirects: 0 })
        )
      )

      // THEN: all four answer 404 with the same body
      expect(answers.map((a) => a.status())).toEqual([404, 404, 404, 404])
      const bodies = await Promise.all(answers.map((a) => a.text()))
      expect(new Set(bodies).size).toBe(1)
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-003: a signing session opened before its request ended answers sign and decline with the same not-found body as no session at all',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a parallel request, Grace's signing session open, and then the contract withdrawn
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const grace = await openSigningSession(browser, await signingLinkFor(mailpit, 'grace'))
      await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId, reason: 'Superseded' },
      })

      // WHEN: Grace signs, then declines, in the session she still holds
      const signed = await signInSession(grace.page, 'Grace Hopper')
      const declined = await grace.page.request.post('/api/signatures/decline', { data: {} })
      const origin = new URL(grace.page.url()).origin
      const held = [await signed.json(), await declined.json()]
      await grace.context.close()

      // WHEN: a browser with no signing session at all signs
      const stranger = await browser.newContext({ baseURL: origin })
      const bare = await stranger.request.post('/api/signatures/sign', {
        multipart: { consent: 'true', method: 'typed', typedName: 'Grace Hopper' },
      })
      const bareBody = await bare.json()
      await stranger.close()

      // THEN: all three answer 404 with the one not-found body
      expect([signed.status(), declined.status(), bare.status()]).toEqual([404, 404, 404])
      for (const body of [...held, bareBody]) {
        expect(body).toEqual(SIGNING_NOT_FOUND_BODY)
      }
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-SURFACE-REGRESSION: a signer opens her link, and a stale link reveals nothing',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
      const link = await signingLinkFor(mailpit, 'ada')

      await test.step('APP-SIGNATURES-SURFACE-001: the link opens the page without sign-in', async () => {
        const { context, page } = await openSigningSession(browser, link)
        await expect(
          page.getByRole('heading', { name: 'Sign your employment contract' })
        ).toBeVisible()
        await context.close()
      })

      await test.step('APP-SIGNATURES-SURFACE-002: a withdrawn link answers 404', async () => {
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId, reason: 'Superseded' },
        })
        expect((await request.get(link, { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('APP-SIGNATURES-SURFACE-003: a session held past the withdrawal answers not found', async () => {
        const seen3 = await mailIdsOf(mailpit)
        const heldId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, heldId)
        const held = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada', seen3))
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId: heldId, reason: 'Superseded' },
        })
        const signed = await signInSession(held.page, 'Ada Lovelace')
        const body = await signed.json()
        await held.context.close()
        expect(signed.status()).toBe(404)
        expect(body).toEqual(SIGNING_NOT_FOUND_BODY)
      })

      await test.step('APP-SIGNATURES-SURFACE-004: a link is exchanged for a lax http-only cookie and a token-less address', async () => {
        const seen4 = await mailIdsOf(mailpit)
        await sendContract(request, await createContract(request, mailpit, await CONTRACT_PDF()))
        const fresh = await signingLinkFor(mailpit, 'ada', seen4)
        const exchanged = await request.get(fresh, { maxRedirects: 0 })
        expect(exchanged.status()).toBe(303)
        const location = exchanged.headers()['location'] as string
        expect(location).not.toContain(fresh.split('/').at(-1) as string)
        expect(exchanged.headers()['referrer-policy']).toBe('no-referrer')
        const cookie = exchanged.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')
          ?.value as string
        expect(cookie).toMatch(/;\s*HttpOnly/i)
        expect(cookie).toMatch(/;\s*SameSite=Lax/i)
        const stranger = await contextFor(browser, fresh)
        const bare = await stranger.request.get(location, { maxRedirects: 0 })
        const bareBody = await bare.text()
        await stranger.close()
        const unknown = await request.get(`/sign/${'x'.repeat(43)}`, { maxRedirects: 0 })
        expect(bare.status()).toBe(404)
        expect(bareBody).toBe(await unknown.text())
      })

      await test.step('APP-SIGNATURES-SURFACE-010: a withdrawn link shows the neutral page', async () => {
        const context = await contextFor(browser, link)
        const page = await context.newPage()
        const answer = await page.goto(link)
        expect(answer?.status()).toBe(404)
        expect(answer?.headers()['referrer-policy']).toBe('no-referrer')
        await expect(page.locator('[data-signing-state="link-invalid"]')).toBeVisible()
        const html = await page.content()
        for (const named of [
          'employment_contract',
          'Sign your employment contract',
          'Ada Lovelace',
        ]) {
          expect(html).not.toContain(named)
        }
        await context.close()
      })

      // The signing page reading $signing and holding a pad and a button, and an automation
      // mailing HR a decline reason.
      const surface = signingPageWith([
        shown('signer', '$signing.signer.displayName'),
        shown('statement', '$signing.statement'),
        shown('status', '$signing.request.status'),
        shown('signer-status', '$signing.signer.status'),
        shown('title', '$signing.record.title'),
        shown('manager-email', '$signing.record.manager_email'),
        shown('document', '$signing.document.url'),
        { type: 'signature-pad', field: 'employee_signature', statement: '$signing.statement' },
        CALL_ME_BUTTON,
      ])
      await startServerWithSchema(
        {
          ...surface,
          automations: [
            ...(surface.automations ?? []),
            CALL_SIGNER,
            {
              name: 'tell-hr',
              trigger: { type: 'signature', flow: 'employment_contract', event: 'declined' },
              actions: [
                {
                  name: 'mail',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: mailpit.email('hr'),
                    subject: 'A contract was declined',
                    template: { inline: '<p>Reason: {{reason}}</p>' },
                    data: { reason: '{{trigger.signature.reason}}' },
                  },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await createAuthenticatedAdmin()
      const seen5 = await mailIdsOf(mailpit)
      const padId = await createContract(request, mailpit, await CONTRACT_PDF())
      const padRequest = String(
        (await (await sendContract(request, padId)).json()).output.requestId
      )
      const padLink = await signingLinkFor(mailpit, 'ada', seen5)

      await test.step('APP-SIGNATURES-SURFACE-009: the signing page is never an ordinary page', async () => {
        const opened = await request.get(`/sign/${'a'.repeat(43)}`, { maxRedirects: 0 })
        expect(opened.status()).toBe(404)
        const html = await opened.text()
        expect(html).not.toContain('data-testid="signer"')
        expect(html).not.toContain('Ada Lovelace')
      })

      await test.step('APP-SIGNATURES-SURFACE-015: a button of the signing page runs for its signer alone', async () => {
        await expectTheButtonToAnswerItsSignerAlone(browser, padLink, request)
      })

      await request.patch(`/api/tables/contracts/records/${padId}`, {
        data: { fields: { title: 'Senior engineer, permanent contract (revised)' } },
      })
      const ada = await openSigningSession(browser, padLink)

      await test.step('APP-SIGNATURES-SURFACE-005: the page reads the signer, the frozen statement, the status and a listed field', async () => {
        await expect(ada.page.getByTestId('signer')).toHaveText('Ada Lovelace')
        await expect(ada.page.getByTestId('statement')).toHaveText(FROZEN_STATEMENT)
        await expect(ada.page.getByTestId('status')).toHaveText('sent')
        await expect(ada.page.getByTestId('title')).toHaveText(
          'Senior engineer, permanent contract (revised)'
        )
      })

      await test.step('APP-SIGNATURES-SURFACE-006: an unlisted field renders nothing and the session reads no record', async () => {
        await expect(ada.page.getByTestId('manager-email')).toHaveCount(0)
        expect(await ada.page.content()).not.toContain(mailpit.email('grace'))
        const read = await ada.page.request.get(`/api/tables/contracts/records/${padId}`)
        expect(read.status()).toBe(401)
      })

      await test.step('APP-SIGNATURES-SURFACE-007: the document address serves the frozen copy in the session only', async () => {
        const status = await (await request.get(`/api/signatures/requests/${padRequest}`)).json()
        const address = (await ada.page.getByTestId('document').textContent()) as string
        const inSession = await ada.page.request.get(address)
        expect(inSession.status()).toBe(200)
        expect(inSession.headers()['content-type']).toContain('application/pdf')
        expect(sha256Of(await inSession.body())).toBe(status.documentHash)
        const stranger = await contextFor(browser, padLink)
        expect((await stranger.request.get(address)).status()).toBe(404)
        await stranger.close()
      })

      await test.step('APP-SIGNATURES-SURFACE-008: the pad signs through the flow as the session signer', async () => {
        const pad = ada.page.locator('[data-slot="signature-pad"]')
        await expect(pad.locator('[data-slot="signature-pad-statement"]')).toHaveText(
          FROZEN_STATEMENT
        )
        await pad.getByRole('button', { name: 'Type your name instead' }).click()
        await pad.getByLabel('Full name').fill('Ada Lovelace')
        const signed = ada.page.waitForResponse((answer) =>
          answer.url().endsWith('/api/signatures/sign')
        )
        await pad.getByRole('button', { name: 'Sign', exact: true }).click()
        expect((await signed).status()).toBe(200)
        expect(await storedSignatureOf(executeQuery, padId, 'employee_signature')).toMatchObject({
          version: 2,
          method: 'typed',
          statement: FROZEN_STATEMENT,
        })
      })

      await test.step('APP-SIGNATURES-SURFACE-011: once signed, the page reads her as signed with no pad', async () => {
        await ada.page.reload()
        await expect(ada.page.getByTestId('signer-status')).toHaveText('signed')
        await expect(ada.page.locator('[data-signature-well]')).toHaveCount(0)
        await ada.context.close()
      })

      await test.step('APP-SIGNATURES-SURFACE-012: a drawn mark is stored under the name she was sent the request under', async () => {
        const seen6 = await mailIdsOf(mailpit)
        const drawnId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, drawnId)
        await request.patch(`/api/tables/contracts/records/${drawnId}`, {
          data: { fields: { employee_name: 'Ada King' } },
        })
        const drawer = await openSigningSession(
          browser,
          await signingLinkFor(mailpit, 'ada', seen6)
        )
        expect((await signDrawnInSession(drawer.page)).status()).toBe(200)
        await drawer.context.close()
        expect(
          (await storedSignatureOf(executeQuery, drawnId, 'employee_signature'))?.signerName
        ).toBe('Ada Lovelace')
      })

      await test.step('APP-SIGNATURES-SURFACE-013: hostile names, titles and reasons print as text', async () => {
        const hostile = '<img src=x onerror="window.__pwned=1" id="pwn">'
        const hostileId = await createContract(request, mailpit, await CONTRACT_PDF())
        await request.patch(`/api/tables/contracts/records/${hostileId}`, {
          data: { fields: { employee_name: `${hostile}Ada`, title: `${hostile}Senior engineer` } },
        })
        const seen7 = await mailIdsOf(mailpit)
        await sendContract(request, hostileId)
        const invitation = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('ada') && !seen7.includes(e.ID)
        )
        const reader = await openSigningSession(
          browser,
          await signingLinkFor(mailpit, 'ada', seen7)
        )
        expect(await reader.page.getByTestId('signer').textContent()).toContain('<img')
        expect(await reader.page.getByTestId('title').textContent()).toContain('<img')
        await expect(reader.page.locator('#pwn')).toHaveCount(0)
        expect(
          await reader.page.evaluate(() => (window as { __pwned?: number }).__pwned)
        ).toBeUndefined()
        const declined = await reader.page.request.post('/api/signatures/decline', {
          data: { reason: `${hostile}Not agreed.` },
        })
        await reader.context.close()
        expect(declined.status()).toBe(200)
        const toHr = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('hr'))
        for (const mail of [invitation, toHr]) expect(mail.HTML).not.toContain('<img src=x')
        expect(toHr.HTML).toContain('&lt;img')
      })

      // A reboot: the receipt names a table only for a signer who may read it
      await test.step('APP-SIGNATURES-SURFACE-014: a signature names the contract it wrote', async () => {
        const seen = await mailIdsOf(mailpit)
        await startServerWithSchema(readableContractsApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const readable = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, readable)
        await expectSigningNamesTheSignedRecord(
          browser,
          await signingLinkFor(mailpit, 'ada', seen),
          readable
        )
      })
    }
  )
})

// ─── The signing page itself ────────────────────────────────────────────────
//
// What the page a link opens renders and allows: the cookie exchange, the
// `$signing` context its components read, what it may read of the record, the
// frozen document it serves, a `signature-pad` in flow mode, and the neutral
// page every invalid link shows. These criteria assert roles, state names and values, never copy.

/** A one-pixel PNG: the smallest drawing the sign endpoint accepts as a mark. */
const DRAWING = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

/** Sign with a drawn mark inside an open signing session; the raw answer. */
const signDrawnInSession = (page: Page) =>
  page.request.post('/api/signatures/sign', {
    multipart: {
      consent: 'true',
      method: 'drawn',
      image: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
    },
  })

/** The frozen statement Ada and Grace are shown for the contract `createContract` makes. */
const FROZEN_STATEMENT =
  'I have read and accept the contract "Senior engineer, permanent contract".'

/** The HR app, its signing page carrying `components`. */
const signingPageWith = (
  components: NonNullable<ReturnType<typeof signingApp>['pages']>[number]['components']
): ReturnType<typeof signingApp> => ({
  ...signingApp(),
  pages: [{ name: 'contract_signing', path: '/sign/:token', components }],
})

/** A paragraph showing `content`, findable by `testId`. */
const shown = (testId: string, content: string) => ({
  type: 'text' as const,
  element: 'p' as const,
  content,
  props: { 'data-testid': testId },
})

/** A button of the signing page asking for a call, and the automation it starts. */
const CALL_ME_BUTTON = {
  type: 'button' as const,
  content: 'Call me before I sign',
  action: { type: 'automation' as const, name: 'call-signer' },
}
const CALL_SIGNER = {
  name: 'call-signer',
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'done',
      type: 'flow' as const,
      operator: 'stop' as const,
      props: { status: 'success' as const },
    },
  ],
}

/** The HR app, its signing page carrying a button that asks for a call, beside who signs. */
const callMeBackApp = (): ReturnType<typeof signingApp> => {
  const app = signingPageWith([shown('signer', '$signing.signer.displayName'), CALL_ME_BUTTON])
  return {
    ...app,
    automations: [...(app.automations ?? []), CALL_SIGNER],
  }
}

/** APP-SIGNATURES-SURFACE-015: the button of her signing page runs for her, and for nobody outside her session. */
const expectTheButtonToAnswerItsSignerAlone = async (
  browser: Browser,
  link: string,
  outside: APIRequestContext
): Promise<void> => {
  const press = (name: string) =>
    outside.post(`/api/automations/${name}/form-action`, { data: { origin: 'page' } })
  const { context, page } = await openSigningSession(browser, link)
  await expect(page.getByTestId('signer')).toHaveText('Ada Lovelace')
  const answering = page.waitForResponse('**/api/automations/call-signer/form-action')
  await page.getByRole('button', { name: 'Call me before I sign' }).click()
  expect((await answering).status()).toBe(200)
  await context.close()

  const answer = await press('call-signer')
  const unknown = await press('no-such-automation')
  expect(answer.status()).toBe(404)
  expect(await answer.text()).toBe(await unknown.text())
}

/** The HR app with its contracts open to every reader, so a signer may read the contract she signs. */
const readableContractsApp = (): ReturnType<typeof signingApp> => {
  const app = signingApp()
  return {
    ...app,
    tables: (app.tables ?? []).map((table) =>
      table.name === 'contracts' ? { ...table, permissions: { read: 'all' as const } } : table
    ),
  }
}

/** Sign Ada's link by typed name, sending `mutationId`; the write receipt the answer carries. */
const receiptOfSigning = async (
  browser: Browser,
  link: string,
  mutationId: string
): Promise<{ readonly tables: readonly { table: string; ids?: readonly string[] }[] }> => {
  const { context, page } = await openSigningSession(browser, link)
  const signed = await page.request.post('/api/signatures/sign', {
    headers: { 'X-Sovrium-Mutation-Id': mutationId },
    multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' },
  })
  await context.close()
  expect(signed.status()).toBe(200)
  const raw = signed.headers()['x-sovrium-wrote']
  expect(raw, 'the sign answer carries no X-Sovrium-Wrote').toBeDefined()
  return JSON.parse(String(raw)) as { tables: { table: string; ids?: string[] }[] }
}

/** APP-SIGNATURES-SURFACE-014: a signer who may read her contract is told the record she signed. */
const expectSigningNamesTheSignedRecord = async (
  browser: Browser,
  link: string,
  recordId: string
): Promise<void> => {
  const receipt = await receiptOfSigning(browser, link, 'm-sign-ada')
  expect(receipt.tables.map((entry) => entry.table)).toEqual(['contracts'])
  expect(receipt.tables[0]?.ids).toEqual([recordId])
}

test.describe('US-SIGNATURES-SIGNING-SURFACE: The signing page a link opens', () => {
  test(
    'APP-SIGNATURES-SURFACE-004: a link is exchanged for a short http-only signing cookie and a redirect to an address without the token',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      const token = link.split('/').at(-1) as string

      // WHEN: her link is requested without following the redirect
      const exchanged = await request.get(link, { maxRedirects: 0 })

      // THEN: it redirects to an address of the signing page that carries no token and no query
      expect(exchanged.status()).toBe(303)
      const location = exchanged.headers()['location'] as string
      expect(location).toMatch(/^\/sign\//)
      expect(location).not.toContain(token)
      expect(location).not.toContain('?')
      expect(exchanged.headers()['referrer-policy']).toBe('no-referrer')

      // THEN: the cookie it sets is http-only, same-site lax, and lives thirty minutes at most
      const cookie = exchanged.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')
        ?.value as string
      expect(cookie).toMatch(/;\s*HttpOnly/i)
      expect(cookie).toMatch(/;\s*SameSite=Lax/i)
      expect(cookie).toMatch(/;\s*Path=\//i)
      const maxAge = Number(/Max-Age=(\d+)/i.exec(cookie)?.[1])
      expect(maxAge).toBeGreaterThan(0)
      expect(maxAge).toBeLessThanOrEqual(30 * 60)
      expect(cookie).not.toContain(token)

      // WHEN: a browser without that cookie opens the token-less address
      const stranger = await contextFor(browser, link)
      const bare = await stranger.request.get(location, { maxRedirects: 0 })
      const bareBody = await bare.text()
      await stranger.close()

      // THEN: it gets the not-found answer, as for a link nobody issued
      const unknown = await request.get(`/sign/${'x'.repeat(43)}`, { maxRedirects: 0 })
      expect(bare.status()).toBe(404)
      expect(bareBody).toBe(await unknown.text())
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-005: components of the signing page read the signer, the frozen statement, the request and the listed record fields as $signing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a signing page showing the signer, the statement, the request status and the contract title
      await startServerWithSchema(
        signingPageWith([
          shown('signer', '$signing.signer.displayName'),
          shown('statement', '$signing.statement'),
          shown('status', '$signing.request.status'),
          shown('title', '$signing.record.title'),
        ])
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)

      // WHEN: the contract title is edited after sending, and Ada opens her link
      await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { title: 'Senior engineer, permanent contract (revised)' } },
      })
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )

      // THEN: she reads her name, the statement as frozen at send, the request status and the listed field
      await expect(page.getByTestId('signer')).toHaveText('Ada Lovelace')
      await expect(page.getByTestId('statement')).toHaveText(FROZEN_STATEMENT)
      await expect(page.getByTestId('status')).toHaveText('sent')
      await expect(page.getByTestId('title')).toHaveText(
        'Senior engineer, permanent contract (revised)'
      )
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-006: the signing page reads no record field the flow does not list, and the signing session opens no record read',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a signing page that tries to show fields the flow does not list in surface.fields
      await startServerWithSchema(
        signingPageWith([
          shown('title', '$signing.record.title'),
          shown('employee-email', '$signing.record.employee_email'),
          shown('manager', '$signing.record.manager_name'),
          shown('manager-email', '$signing.record.manager_email'),
        ])
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )

      // WHEN: Ada's page renders, and her session asks the records API for the contract
      await expect(page.getByTestId('title')).toHaveText('Senior engineer, permanent contract')
      const html = await page.content()
      const read = await page.request.get(`/api/tables/contracts/records/${recordId}`)

      // THEN: the unlisted fields render nothing, nothing of them is in the page, and the
      // records API answers the session as anonymous: a signing session is no sign-in
      for (const testId of ['employee-email', 'manager', 'manager-email']) {
        await expect(page.getByTestId(testId)).toHaveCount(0)
      }
      await context.close()
      expect(html).not.toContain(mailpit.email('ada'))
      expect(html).not.toContain(mailpit.email('grace'))
      expect(html).not.toContain('Grace Hopper')
      expect(read.status()).toBe(401)
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-007: $signing.document.url serves the frozen copy the request fingerprinted, inside the signing session only',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a signing page printing the document address, and Ada's contract sent
      await startServerWithSchema(signingPageWith([shown('document', '$signing.document.url')]))
      await createAuthenticatedAdmin()
      const original = await CONTRACT_PDF()
      const recordId = await createContract(request, mailpit, original)
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const link = await signingLinkFor(mailpit, 'ada')
      const { context, page } = await openSigningSession(browser, link)

      // WHEN: Ada's session downloads the document, and a browser without her session tries the same address
      const address = (await page.getByTestId('document').textContent()) as string
      const inSession = await page.request.get(address)
      const bytes = await inSession.body()
      await context.close()
      const stranger = await contextFor(browser, link)
      const outside = await stranger.request.get(address)
      await stranger.close()

      // THEN: she receives the frozen copy, whose fingerprint the request reports, not the uploaded file
      expect(inSession.status()).toBe(200)
      expect(inSession.headers()['content-type']).toContain('application/pdf')
      expect(sha256Of(bytes)).toBe(status.documentHash)
      expect(sha256Of(bytes)).not.toBe(sha256Of(original))

      // THEN: outside her session the address answers not found
      expect(outside.status()).toBe(404)
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-008: a signature pad on the signing page signs through the flow, as the signer of the session, on the frozen document',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a signing page holding a signature pad showing the frozen statement
      await startServerWithSchema(
        signingPageWith([
          { type: 'signature-pad', field: 'employee_signature', statement: '$signing.statement' },
        ])
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )
      const posts: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST') posts.push(new URL(sent.url()).pathname)
      })

      // WHEN: Ada types her name in the pad and signs
      const pad = page.locator('[data-slot="signature-pad"]')
      await expect(pad.locator('[data-slot="signature-pad-statement"]')).toHaveText(
        FROZEN_STATEMENT
      )
      await pad.getByRole('button', { name: 'Type your name instead' }).click()
      await pad.getByLabel('Full name').fill('Ada Lovelace')
      const signed = page.waitForResponse((answer) => answer.url().endsWith('/api/signatures/sign'))
      await pad.getByRole('button', { name: 'Sign', exact: true }).click()
      expect((await signed).status()).toBe(200)
      await context.close()

      // THEN: the pad posted to the flow's sign endpoint and never to the field signing route
      expect(posts).toContain('/api/signatures/sign')
      expect(posts.filter((path) => path.includes('/records/'))).toEqual([])

      // THEN: her field holds the flow's value on the frozen document, and the request moved on
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const value = await storedSignatureOf(executeQuery, recordId, 'employee_signature')
      expect(value).toMatchObject({
        version: 2,
        method: 'typed',
        statement: FROZEN_STATEMENT,
        documentHash: status.documentHash,
      })
      expect(status.status).toBe('in-progress')
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-009: the signing page is never served as an ordinary page, not even to a signed-in admin',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent, and an admin signed in
      await startServerWithSchema(signingPageWith([shown('signer', '$signing.signer.displayName')]))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      await signingLinkFor(mailpit, 'ada')

      // WHEN: the admin opens the signing page with a token nobody issued
      const opened = await request.get(`/sign/${'a'.repeat(43)}`, { maxRedirects: 0 })

      // THEN: she gets the not-found page, and none of the page's components
      expect(opened.status()).toBe(404)
      const html = await opened.text()
      expect(html).not.toContain('data-testid="signer"')
      expect(html).not.toContain('Ada Lovelace')
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-010: every invalid link shows one neutral page, which names no request, flow or signer',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent, then withdrawn
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId, reason: 'Superseded' },
      })

      // WHEN: Ada opens her withdrawn link in a browser
      const context = await contextFor(browser, link)
      const page = await context.newPage()
      const answer = await page.goto(link)

      // THEN: a page in the link-invalid state is shown, sending no referrer
      expect(answer?.status()).toBe(404)
      expect(answer?.headers()['content-type']).toContain('text/html')
      expect(answer?.headers()['referrer-policy']).toBe('no-referrer')
      await expect(page.locator('[data-signing-state="link-invalid"]')).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

      // THEN: nothing on it names the contract, the flow or the signer
      const html = await page.content()
      for (const named of [
        'employment_contract',
        'Sign your employment contract',
        'Ada Lovelace',
        'Senior engineer',
        'Superseded',
      ]) {
        expect(html).not.toContain(named)
      }
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-011: once she has signed, her signing page shows her as signed and offers no pad',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a signing page showing the signer's status beside a signature pad
      await startServerWithSchema(
        signingPageWith([
          shown('signer-status', '$signing.signer.status'),
          { type: 'signature-pad', field: 'employee_signature', statement: '$signing.statement' },
        ])
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )
      await expect(page.getByTestId('signer-status')).toHaveText('sent')

      // WHEN: Ada signs in her session and reloads the page
      expect((await signInSession(page, 'Ada Lovelace')).status()).toBe(200)
      await page.reload()

      // THEN: the page reads her as signed and the pad has no well to draw in
      await expect(page.getByTestId('signer-status')).toHaveText('signed')
      await expect(page.locator('[data-signature-well]')).toHaveCount(0)
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-012: a mark drawn on the signing page is stored under the name the request was sent to her under, never the name of her place in the flow',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent, then her name on the record edited
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { employee_name: 'Ada King' } },
      })
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )

      // WHEN: she signs with a drawn mark, which carries no typed name
      const signed = await signDrawnInSession(page)
      await context.close()

      // THEN: the stored value names her as the request was sent to her, not the flow's "employee"
      expect(signed.status()).toBe(200)
      expect(await storedSignatureOf(executeQuery, recordId, 'employee_signature')).toMatchObject({
        version: 2,
        method: 'drawn',
        signerName: 'Ada Lovelace',
      })
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-013: a hostile display name, title and decline reason are printed as text on the signing page and in every mail, and never run',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a signing page showing the signer and the title, and an automation mailing HR the decline reason
      const hostile = '<img src=x onerror="window.__pwned=1" id="pwn">'
      const base = signingPageWith([
        shown('signer', '$signing.signer.displayName'),
        shown('title', '$signing.record.title'),
        { type: 'signature-pad', field: 'employee_signature', statement: '$signing.statement' },
      ])
      await startServerWithSchema({
        ...base,
        automations: [
          ...(base.automations ?? []),
          {
            name: 'tell-hr',
            trigger: { type: 'signature', flow: 'employment_contract', event: 'declined' },
            actions: [
              {
                name: 'mail',
                type: 'email',
                operator: 'send',
                props: {
                  to: mailpit.email('hr'),
                  subject: 'A contract was declined',
                  template: { inline: '<p>Reason: {{reason}}</p>' },
                  data: { reason: '{{trigger.signature.reason}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { employee_name: `${hostile}Ada`, title: `${hostile}Senior engineer` } },
      })
      const seen = await mailIdsOf(mailpit)
      await sendContract(request, recordId)

      // WHEN: Ada opens her link, reads the page, and declines with a hostile reason
      const invitation = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('ada') && !seen.includes(e.ID)
      )
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada', seen)
      )
      const signerText = await page.getByTestId('signer').textContent()
      const titleText = await page.getByTestId('title').textContent()
      await expect(page.locator('#pwn')).toHaveCount(0)
      const pwned = await page.evaluate(() => (window as { __pwned?: number }).__pwned)
      const declined = await page.request.post('/api/signatures/decline', {
        data: { reason: `${hostile}Not agreed.` },
      })
      await context.close()
      const toHr = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('hr'))

      // THEN: the page prints the name and the title as text, with no element injected and nothing run
      expect(signerText).toContain('<img')
      expect(titleText).toContain('<img')
      expect(pwned).toBeUndefined()

      // THEN: the decline is accepted, and neither mail carries the markup as markup
      expect(declined.status()).toBe(200)
      for (const mail of [invitation, toHr]) {
        expect(mail.HTML).not.toContain('<img src=x')
      }
      expect(toHr.HTML).toContain('&lt;img')
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-014: a signature answers which record it wrote, naming the contract for a signer who may read it and no table for one who may not',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent, the contracts open to every reader
      await startServerWithSchema(readableContractsApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')

      // WHEN: she signs from her link, sending a mutation id
      // THEN: the answer names the contract and the one record she signed
      await expectSigningNamesTheSignedRecord(browser, link, recordId)

      // GIVEN (control): the same contract on the HR app, whose contracts a signer may not read
      const seen = await mailIdsOf(mailpit)
      await startServerWithSchema(signingApp(), { freshDatabase: true })
      await createAuthenticatedAdmin()
      const hidden = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, hidden)

      // WHEN: she signs it the same way
      const receipt = await receiptOfSigning(
        browser,
        await signingLinkFor(mailpit, 'ada', seen),
        'm-sign-hidden'
      )

      // THEN: the answer names no table: she may not read the record it changed
      expect(receipt.tables).toEqual([])
    }
  )

  test(
    'APP-SIGNATURES-SURFACE-015: a button of the signing page that starts an automation runs for the signer in her session, and answers anyone outside it, a signed-in admin included, as an unknown automation',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ browser, request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a signing page with a button that asks for a call, Ada's contract sent
      await startServerWithSchema(callMeBackApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')

      // WHEN: Ada presses it on her signing page, and the admin sends the same press
      // THEN: it runs for Ada alone, as expectTheButtonToAnswerItsSignerAlone asserts
      await expectTheButtonToAnswerItsSignerAlone(browser, link, request)
    }
  )
})
