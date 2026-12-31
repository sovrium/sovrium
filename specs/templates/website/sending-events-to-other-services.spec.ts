/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  MINA,
  apiAs,
  listRecords,
  listRuns,
  recordBy,
  removeMessages,
  runDetail,
  sendContact,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './kestrel'
import type { ReceivedRequest, RunDetail } from './kestrel'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the website template: sending events to other services (area AUT)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-006)
 * Rows: docs/user-stories/template-apps/website/stories.md, AUT-01 to AUT-02
 *
 * A criterion the template meets runs as a test, and the regression folds those
 * criteria; one the template does not meet yet stays `test.fixme`, a `host` row
 * among them (no template can wire it, DEC-1564), and is not in the regression.
 *
 * Two copies boot: one with the studio CRM and the site webhook pointed at a
 * local receiver, and one with neither variable set, as a fresh scaffold runs,
 * where the message is still filed and the post still published, and the run
 * says why nothing was sent.
 */

/** The outside service the template would call, standing in as a local receiver. */
const outside: { url: string; received: readonly ReceivedRequest[] } = { url: '', received: [] }

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-029 — AUT-01 */
async function expectMessageSentToTheCrm(page: Page, url: string): Promise<void> {
  const sent = await sendContact(url, {
    name: 'Hana Ito',
    email: 'hana@tidelight.example',
    message: 'Can you look at our onboarding before the spring launch?',
  })
  expect(sent.status).toBe(201)
  try {
    // Each message reaches the CRM address, with who sent it and what they wrote
    await expect
      .poll(
        () =>
          outside.received.some(
            (r) => r.path === '/crm' && JSON.stringify(r.body).includes('hana@tidelight.example')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await removeMessages(page.request, url, 'hana@tidelight.example')
  }
}

/** APP-TEMPLATE-WEBSITE-030 — AUT-02 */
async function expectPublishedPostAnnounced(page: Page, url: string): Promise<void> {
  const draft = await recordBy(page.request, url, 'posts', ['slug', 'pricing-page'])
  await page.request.patch(`${url}/api/tables/posts/records/${draft.id}`, {
    data: { fields: { status: 'Published', published_at: '2026-11-09' } },
  })
  try {
    // The publication reaches the site webhook, naming the post's address
    await expect
      .poll(
        () =>
          outside.received.some(
            (r) =>
              r.path === '/site' &&
              JSON.stringify(r.body).includes('/blog/pricing-page') &&
              JSON.stringify(r.body).includes('What we learned redesigning a pricing page')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await page.request.patch(`${url}/api/tables/posts/records/${draft.id}`, {
      data: { fields: { status: 'Draft', published_at: draft.fields['published_at'] ?? null } },
    })
  }
}

/** A run of `automation` that ended `status`, once the run history lists one. */
async function settledRun(
  api: APIRequestContext,
  url: string,
  automation: string,
  status: string
): Promise<RunDetail> {
  await expect
    .poll(
      async () =>
        (await listRuns(api, url)).find(
          (run) => run.automationName === automation && run.status === status
        )?.id ?? '',
      { timeout: 30_000 }
    )
    .not.toBe('')
  const run = (await listRuns(api, url)).find(
    (r) => r.automationName === automation && r.status === status
  )
  return runDetail(api, url, String(run?.id))
}

/** The run stopped at its check, said so by the check's name, and sent nothing. */
function expectStoppedAtItsCheck(run: RunDetail, check: string, send: string): void {
  expect(run.steps[0]?.name).toBe(check)
  expect(run.steps.some((step) => step.status === 'failed')).toBe(false)
  expect(run.steps.find((step) => step.name === send)?.status ?? 'skipped').not.toBe('completed')
}

/** APP-TEMPLATE-WEBSITE-029 — AUT-01, without STUDIO_CRM_WEBHOOK_URL */
async function expectMessageFiledWithoutTheCrm(url: string): Promise<void> {
  const sent = await sendContact(url, {
    name: 'Hana Ito',
    email: 'hana.bare@tidelight.example',
    message: 'Can you look at our onboarding before the spring launch?',
  })
  expect(sent.status).toBe(201)
  const mina = await apiAs(url, MINA)
  try {
    // The message is filed for the team as New
    const filed = (await listRecords(mina, url, 'messages')).find(
      (r) => r.fields['email'] === 'hana.bare@tidelight.example'
    )
    expect(filed?.fields['status']).toBe('New')
    // The run skipped the CRM, at the step that checks for its address
    const run = await settledRun(mina, url, 'send-message-to-crm', 'skipped')
    expectStoppedAtItsCheck(run, 'onlyWithAnAddress', 'post')
  } finally {
    await removeMessages(mina, url, 'hana.bare@tidelight.example')
    await mina.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-030 — AUT-02, without SITE_WEBHOOK_URL */
async function expectPostPublishedWithoutTheWebhook(url: string): Promise<void> {
  const mina = await apiAs(url, MINA)
  const draft = await recordBy(mina, url, 'posts', ['slug', 'pricing-page'])
  try {
    const published = await mina.patch(`/api/tables/posts/records/${draft.id}`, {
      data: { fields: { status: 'Published', published_at: '2026-11-09' } },
    })
    expect(published.status()).toBe(200)
    // The post is live all the same
    expect((await fetch(`${url}/blog/pricing-page`)).status).toBe(200)
    // The run skipped the announcement, at the step that checks for the address
    const run = await settledRun(mina, url, 'announce-published-post', 'skipped')
    expectStoppedAtItsCheck(run, 'onlyWithAnAddress', 'post')
  } finally {
    await mina.patch(`/api/tables/posts/records/${draft.id}`, {
      data: { fields: { status: 'Draft', published_at: draft.fields['published_at'] ?? null } },
    })
    await mina.dispose()
  }
}

test.describe('US-TEMPLATE-WEBSITE-006: Sending events to other services', () => {
  const receiver: { close: () => Promise<void> } = { close: async () => undefined }

  test.beforeAll(async () => {
    const started = await startReceiver()
    outside.url = started.url
    outside.received = started.received
    receiver.close = started.close
  })

  const app = useSeededTemplate(() => ({
    STUDIO_CRM_WEBHOOK_URL: `${outside.url}/crm`,
    SITE_WEBHOOK_URL: `${outside.url}/site`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${new URL(outside.url).port}`,
  }))

  // The same template with neither variable set, as a fresh scaffold runs
  const bare = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test.afterAll(async () => {
    await receiver.close()
  })

  test(
    'APP-TEMPLATE-WEBSITE-029: AUT-01 · each contact message reaches the address in STUDIO_CRM_WEBHOOK_URL; without the variable the message is still filed, and the run says it skipped the CRM',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: send-message-to-crm, with STUDIO_CRM_WEBHOOK_URL set on one copy and unset on the other
      // WHEN: a visitor sends the contact form to each
      // THEN: the CRM address receives the message; without it, the message is filed
      // and the run stopped at onlyWithAnAddress
      await expectMessageSentToTheCrm(page, app.url())
      await expectMessageFiledWithoutTheCrm(bare.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-030: AUT-02 · each published post is announced to the address in SITE_WEBHOOK_URL; without the variable the post is still published, and the run says it skipped the announcement',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: announce-published-post, with SITE_WEBHOOK_URL set on one copy and unset on the other
      // WHEN: Mina publishes the pricing page draft on each
      // THEN: the site webhook receives its title and address; without it, the post is
      // live and the run stopped at onlyWithAnAddress
      await expectPublishedPostAnnounced(page, app.url())
      await expectPostPublishedWithoutTheWebhook(bare.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-AUT-REGRESSION: the site tells other services what happened on it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-029: messages to the CRM', async () => {
        await expectMessageSentToTheCrm(page, url)
        await expectMessageFiledWithoutTheCrm(bare.url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-030: publications to the site webhook', async () => {
        await expectPublishedPostAnnounced(page, url)
        await expectPostPublishedWithoutTheWebhook(bare.url())
      })
    }
  )
})
