/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import { extractTokenFromUrl } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the Approval → Register Roundtrip (platform-level pattern)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-APPROVAL-REGISTER
 *
 * Composes the existing approval (request) + auth (createUser) + email (send) actions into a
 * single pause-resume automation: an admin request fires a `request-access` automation whose
 * FIRST action is an `approval` (which PAUSES the run per DEC-037), followed by `auth:
 * createUser` (provisions the requester WITHOUT a password) and `email: send` (delivers a
 * password-reset link). On approval via the run-scoped endpoint `POST
 * /api/automations/runs/:runId/approvals/:approvalId/approve` the run RESUMES: createUser runs
 * and the reset-password invitation is delivered. The requester then completes registration
 * through Better Auth's `emailAndPassword` reset-password token flow (`request-password-reset` →
 * email token → `reset-password` → `sign-in/email`).
 *
 * The createUser-on-resume host wiring + the reset-password invitation delivery are provided by
 * the pause-resume engine (the run resumes the persisted trigger context, so the createUser +
 * email actions after the approval run with the original `{{trigger.data.*}}` props), the
 * existing `auth: createUser` handler (provisions a password-less user via Better Auth's admin
 * createUser), and the `email: send` handler.
 *
 * Token→credentials mechanism (why reset-password, not magic-link): `createUser` provisions a
 * user with NO usable password (the `password` prop is omitted, so Better Auth auto-generates one
 * the requester never learns). The `emailAndPassword` strategy — already declared by this app —
 * ships `POST /api/auth/request-password-reset` (delivers a token via the `sendResetPassword`
 * email callback) and `POST /api/auth/reset-password` (`{ token, newPassword }`), which CREATES
 * the credential account on first use for a password-less user. This mechanism ends with the
 * requester holding a password they can sign in with.
 */

const roundtripApp = {
  name: 'approval-register-test',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'access_requests',
      fields: [
        { name: 'email', type: 'single-line-text' as const, required: true },
        {
          name: 'status',
          type: 'single-select' as const,
          options: ['pending', 'approved', 'rejected'],
          default: 'pending',
          required: true,
        },
      ],
    },
  ],
  automations: [
    {
      // ONE pause-resume automation (DEC-037): approval FIRST (pauses the run),
      // then createUser + the reset-password invite — both withheld until an
      // admin approves via the run-scoped endpoint.
      name: 'request-access',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'requireApproval',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins',
            message: 'Approve access for {{trigger.data.email}}?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
        {
          name: 'createUser',
          type: 'auth' as const,
          operator: 'createUser' as const,
          props: {
            // No `password` prop: the requester is provisioned WITHOUT a usable
            // password and completes setup via the reset-password token below.
            email: '{{trigger.data.email}}',
            name: '{{trigger.data.email}}',
            role: 'member',
          },
        },
        {
          name: 'sendInvite',
          type: 'email' as const,
          operator: 'send' as const,
          props: {
            to: '{{trigger.data.email}}',
            subject: "You're approved — set your password",
            // The invite links to the reset-password flow. The host delivers the token via the
            // sendResetPassword email callback: the requester opens it, sets a password, and
            // signs in.
            body: '<p>Welcome! <a href="http://localhost/reset-password">Set your password</a>.</p>',
          },
        },
      ],
    },
  ],
} as const

/**
 * Resolve the run id from the webhook trigger response and locate the pending
 * approval-request row FK'd to that paused run (per DEC-037 the row carries the
 * paused `run_id`). Mirrors the locate-pending pattern in `approval.spec.ts`.
 */
async function triggerAndLocatePendingApproval(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<{ runId: string; approvalId: string }> {
  const trigger = await request.post('/api/automations/request-access/webhook', {
    data: { email },
  })
  expect(trigger.status()).toBe(200)
  const triggerBody = await trigger.json()
  const runId = (triggerBody.id ?? triggerBody.runId) as string
  expect(runId).toBeTruthy()

  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests
     WHERE message LIKE $1 AND status = 'pending'
     ORDER BY created_at DESC LIMIT 1`,
    [`%${email}%`]
  )
  expect(pending.rows).toHaveLength(1)
  const approvalId = pending.rows[0]?.id as string
  return { runId, approvalId }
}

/**
 * The two messages a requester receives, told apart by subject.
 *
 * Each test writes to its own address (`mailpit.email`, namespaced by the test id), waits through
 * the test-scoped mailbox, and names the message it wants by its subject, so the wait polls until
 * THAT message arrives, within the helper's bounded budget.
 */
const isInvitation =
  (to: string) => (email: { To: ReadonlyArray<{ Address: string }>; Subject: string }) =>
    email.To[0]?.Address === to && email.Subject.includes('approved')

const isPasswordReset =
  (to: string) => (email: { To: ReadonlyArray<{ Address: string }>; Subject: string }) =>
    email.To[0]?.Address === to && email.Subject.startsWith('Reset your')

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL-REGISTER: Request → approve → register roundtrip', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REGISTER-001: a request fires an approval that pauses the run before createUser',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an invitation-only app with the single pause-resume automation
      await startAuthenticatedServerWithSchema(roundtripApp)
      await createAuthenticatedAdmin()

      // WHEN: a requester asks for access (the approval pauses the run)
      const response = await request.post('/api/automations/request-access/webhook', {
        data: { email: 'newuser@test.example' },
      })
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.status).toBe('pending')

      // THEN: a pending approval row exists AND the downstream createUser has NOT
      // run — the run paused (DEC-037). Without a real pause, createUser would
      // fire immediately and provision the user before any admin approved.
      const pending = await executeQuery(
        `SELECT count(*)::int AS c FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'`,
        ['%newuser@test.example%']
      )
      expect(pending.rows[0]?.c).toBeGreaterThanOrEqual(1)

      const users = await executeQuery(
        'SELECT count(*)::int AS c FROM auth.user WHERE email = $1',
        ['newuser@test.example']
      )
      expect(users.rows[0]?.c).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REGISTER-002: approving the request resumes the run and createUser provisions the requester',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a request paused on its approval
      await startAuthenticatedServerWithSchema(roundtripApp)
      await createAuthenticatedAdmin()
      const { runId, approvalId } = await triggerAndLocatePendingApproval(
        request,
        executeQuery,
        'newuser@test.example'
      )

      // WHEN: an admin approves via the run-scoped endpoint (DEC-037), resuming the run
      const approveRes = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approveRes.status()).toBe(200)

      // THEN: the run resumes — createUser provisions a real Better Auth user.
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            'SELECT count(*)::int AS c FROM auth.user WHERE email = $1',
            ['newuser@test.example']
          )
          return rows.rows[0]?.c
        })
        .toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REGISTER-003: approving the request delivers a reset-password invitation email',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a request paused on its approval, for a requester with an
      // address of this test's own
      await startAuthenticatedServerWithSchema(roundtripApp)
      await createAuthenticatedAdmin()
      const requester = mailpit.email('newuser')
      const { runId, approvalId } = await triggerAndLocatePendingApproval(
        request,
        executeQuery,
        requester
      )

      // WHEN: an admin approves, resuming the run (createUser + sendInvite run)
      const approveRes = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approveRes.status()).toBe(200)

      // THEN: the requester receives an invitation email linking to the
      // reset-password flow (the token-delivery mechanism for a password-less
      // createUser user).
      const email = await mailpit.waitForEmail(isInvitation(requester))
      expect(email.Subject).toContain('approved')
      expect(email.HTML).toContain('/reset-password')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REGISTER-004: the requester completes registration via the reset-password token and signs in',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an approved request that resumed and provisioned a password-less user
      await startAuthenticatedServerWithSchema(roundtripApp)
      await createAuthenticatedAdmin()
      const requester = mailpit.email('newuser')
      const { runId, approvalId } = await triggerAndLocatePendingApproval(
        request,
        executeQuery,
        requester
      )
      const approveRes = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approveRes.status()).toBe(200)
      // The resumed run provisions the user (REGISTER-002).
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            'SELECT count(*)::int AS c FROM auth.user WHERE email = $1',
            [requester]
          )
          return rows.rows[0]?.c
        })
        .toBe(1)

      // WHEN: the requester completes registration through the reset-password
      // token flow — request a reset, extract the token from the delivered email,
      // and set a password.
      const resetRequest = await request.post('/api/auth/request-password-reset', {
        data: { email: requester },
      })
      expect(resetRequest.status()).toBe(200)

      const email = await mailpit.waitForEmail(isPasswordReset(requester))
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      const reset = await request.post('/api/auth/reset-password', {
        data: { token, newPassword: 'NewUserPass2026!' },
      })
      expect(reset.status()).toBe(200)

      // THEN: the requester can sign in with the password they set (registration
      // completed end to end).
      const signIn = await request.post('/api/auth/sign-in/email', {
        data: { email: requester, password: 'NewUserPass2026!' },
      })
      expect(signIn.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REGISTER-REGRESSION: request → pause → approve → resume → createUser → reset-password invite → register → sign in',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      await startAuthenticatedServerWithSchema(roundtripApp)
      await createAuthenticatedAdmin()
      const requester = mailpit.email('newuser')

      let runId = ''
      let approvalId = ''

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REGISTER-001: the request pauses the run before createUser', async () => {
        const response = await request.post('/api/automations/request-access/webhook', {
          data: { email: requester },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.status).toBe('pending')
        runId = (body.id ?? body.runId) as string
        expect(runId).toBeTruthy()

        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests
           WHERE message LIKE $1 AND status = 'pending'
           ORDER BY created_at DESC LIMIT 1`,
          [`%${requester}%`]
        )
        expect(pending.rows).toHaveLength(1)
        approvalId = pending.rows[0]?.id as string

        // Downstream createUser withheld while paused.
        const users = await executeQuery(
          'SELECT count(*)::int AS c FROM auth.user WHERE email = $1',
          [requester]
        )
        expect(users.rows[0]?.c).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REGISTER-002: approval resumes the run and createUser provisions the user', async () => {
        const approveRes = await request.post(
          `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
        )
        expect(approveRes.status()).toBe(200)
        await expect
          .poll(async () => {
            const rows = await executeQuery(
              'SELECT count(*)::int AS c FROM auth.user WHERE email = $1',
              [requester]
            )
            return rows.rows[0]?.c
          })
          .toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REGISTER-003: a reset-password invitation email is delivered', async () => {
        const email = await mailpit.waitForEmail(isInvitation(requester))
        expect(email.HTML).toContain('/reset-password')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REGISTER-004: the requester completes registration via the reset-password token and signs in', async () => {
        const resetRequest = await request.post('/api/auth/request-password-reset', {
          data: { email: requester },
        })
        expect(resetRequest.status()).toBe(200)
        const email = await mailpit.waitForEmail(isPasswordReset(requester))
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()

        const reset = await request.post('/api/auth/reset-password', {
          data: { token, newPassword: 'NewUserPass2026!' },
        })
        expect(reset.status()).toBe(200)

        const signIn = await request.post('/api/auth/sign-in/email', {
          data: { email: requester, password: 'NewUserPass2026!' },
        })
        expect(signIn.status()).toBe(200)
      })
    }
  )
})
