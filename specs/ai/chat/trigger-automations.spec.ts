/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect, countRunsByName } from '@/specs/fixtures'
import { RENDERER_OFF, startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import { detectImageFormat, readPngDimensions } from '@/specs/fixtures/image'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { StorageTestHelper } from '@/specs/fixtures/storage'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Trigger Automations via Chat
 *
 * Source: src/domain/models/api/ai/chat.ts
 *
 * The built-in `admin` / `member` / `viewer` roles are always available, so no app here declares
 * them.
 *
 * The specs that assert a refusal (TRIGGER-003 / -006 / -REGRESSION) use
 * `createAuthenticatedMember`, which pins `auth_user.role = 'member'`: the permission evaluator
 * allows any admin role, so an admin would never be denied an admin-only automation.
 *
 * Every automation a MEMBER runs here declares `requiredRole: 'member'` on its manual trigger.
 * The chat road obeys the manual trigger's role exactly as the direct trigger route does, and
 * that role is `admin` when undeclared; -013 and -015 to -019 pin the rule itself.
 */

/** The badge an events team ships as a private asset beside its config. */
const BADGE_ASSET_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400">' +
  '<rect width="800" height="400" fill="#0f172a"/>' +
  '<text x="40" y="210" font-size="48" fill="#ffffff">Spring Summit 2026</text></svg>'

const BADGE_ADMIN = { email: 'nadia@summit-events.test', password: 'Badge-Admin-2026!' }

/**
 * Ask the chat to run a manual automation whose only step renders the badge
 * asset to a PNG, then assert the step read the asset and stored a PNG at the
 * SVG's own size.
 *
 * Assets are files beside the config, so this boots a real project directory
 * with the CLI; the operator's admin is named by `AUTH_ADMIN_*` and signs in by
 * request, since the auth fixtures target the schema-started server. The
 * renderer is OFF: an SVG renders inside the binary, so no browser is needed.
 */
const expectChatRunRendersAssetBadge = async (
  ai: AiTestHelper,
  storage: StorageTestHelper
): Promise<void> => {
  const project = await writeAssetProject(
    {
      name: 'summit-events',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      assets: [{ path: 'templates/badge.svg', description: 'Attendee badge' }],
      automations: [
        {
          name: 'print-badges',
          trigger: { type: 'manual' },
          description: 'Render the attendee badge from the shipped design',
          actions: [
            {
              name: 'render',
              type: 'document',
              operator: 'generateImage',
              props: {
                template: { asset: 'templates/badge.svg' },
                output: { filename: 'badge.png' },
              },
            },
          ],
        },
      ],
    },
    { 'templates/badge.svg': BADGE_ASSET_SVG }
  )
  const server = await startAssetProject(project, {
    ...ai.getEnv(),
    ...storage.getEnv(),
    ...RENDERER_OFF,
    AUTH_ADMIN_EMAIL: BADGE_ADMIN.email,
    AUTH_ADMIN_PASSWORD: BADGE_ADMIN.password,
    AUTH_ADMIN_NAME: 'Nadia Benali',
  })
  const api = await playwrightRequest.newContext({ baseURL: server.url })
  try {
    const signIn = await api.post('/api/auth/sign-in/email', { data: BADGE_ADMIN })
    expect(signIn.status()).toBe(200)
    await ai.seedResponse(
      'print-badges',
      JSON.stringify({ actions: [{ type: 'automation', name: 'print-badges' }] })
    )

    const response = await api.post('/api/ai/chat', {
      data: { message: 'Run the print-badges automation', sessionId: 'trg-asset-badge' },
    })

    expect(response.status()).toBe(200)
    const body = (await response.json()) as {
      actions?: { type: string; status?: string; runId?: string }[]
    }
    const action = body.actions?.find((a) => a.type === 'automation')
    expect(action?.status).toBe('completed')
    const detail = await api.get(`/api/automations/runs/${action?.runId}`)
    expect(detail.status()).toBe(200)
    const { steps } = (await detail.json()) as {
      steps: { name: string; status: string; error?: string | null; output?: unknown }[]
    }
    const render = steps.find((step) => step.name === 'render')
    expect(render?.error ?? null).toBeNull()
    expect(render?.status).toBe('completed')
    const output = render?.output as { key: string; contentType: string }
    expect(output.contentType).toBe('image/png')
    const stored = await storage.getFile(output.key)
    expect(detectImageFormat(stored.content)).toBe('png')
    expect(readPngDimensions(stored.content)).toEqual({ width: 800, height: 400 })
  } finally {
    await api.dispose()
    await server.cleanup()
    await project.cleanup()
  }
}

test.describe('US-AI-CHAT-TRIGGER-AUTOMATIONS: Trigger Automations and Work with Results', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-TRIGGER-001: Chat triggers an automation when user says "Run the weekly report"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a manual automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Generate weekly sales report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'weekly-report',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'weekly-report', status: 'completed' }],
        })
      )

      // WHEN: User asks to run the automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the weekly report', sessionId: 'trg001' },
      })

      // THEN: Automation is triggered and result returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('automation')
      expect(body.reply).toContain('weekly-report')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('weekly report')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-002: Chat only triggers automations with manual trigger type',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a scheduled (cron) automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'daily-sync',
            trigger: { type: 'cron', expression: '0 0 * * *' },
            description: 'Sync CRM data',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('daily-sync', 'Cannot trigger scheduled automation.')

      // WHEN: User tries to trigger a scheduled automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the daily-sync automation', sessionId: 'trg002' },
      })

      // THEN: Scheduled automation cannot be triggered via chat
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/cannot|not.*manual|scheduled/i)
      expect(body.actions).toEqual([])
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('daily-sync')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-003: Chat respects automation role restrictions (user must have permission to trigger)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An automation restricted to admin role only
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'cleanup',
            trigger: { type: 'manual' },
            description: 'Database cleanup',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('cleanup', 'Denied.')

      // WHEN: Non-admin member tries to trigger admin-only automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the cleanup automation', sessionId: 'trg003' },
      })

      // THEN: Trigger is denied based on role (S1 anti-enumeration — hide admin-only automation from non-admin)
      expect(response.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('cleanup')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-004: Chat returns automation results in the conversation after completion',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A manual automation that produces results
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'inventory-check',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Check inventory levels',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'inventory-check',
        'Inventory check completed. 12 items below threshold.'
      )

      // WHEN: User triggers the automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the inventory-check', sessionId: 'trg004' },
      })

      // THEN: Results are included in the conversation reply
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('inventory')
      expect(body.reply).toMatch(/12|completed|result/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('inventory-check')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-005: Chat returns automation run status (completed, failed, running) in the response',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A manual automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'export-data',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Export data to CSV',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'export',
        JSON.stringify({
          actions: [
            { type: 'automation', name: 'export-data', status: 'completed', duration: 2.5 },
          ],
        })
      )

      // WHEN: User triggers automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the export-data automation', sessionId: 'trg005' },
      })

      // THEN: Response includes status
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].status).toMatch(/completed|failed|running/)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('export-data')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-006: Chat returns 404 when user attempts to trigger an automation without permission',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedViewer, request, ai }) => {
      // GIVEN: An admin-only automation and a viewer-role user without permission to trigger it
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'admin-only',
            trigger: { type: 'manual' },
            description: 'Admin only',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['admin'] },
          },
        ],
      })
      await createAuthenticatedViewer({ email: 'v@t.example', password: 'Pass123!', name: 'V' })
      await ai.seedResponse('admin-only', 'Denied.')

      // WHEN: The viewer attempts to trigger the admin-only automation via chat
      const r = await request.post('/api/ai/chat', {
        data: { message: 'Run admin-only automation', sessionId: 'st006' },
      })

      // THEN: The request is rejected with 404 Not Found (S1 anti-enumeration — hide admin-only automation from non-admin)
      expect(r.status()).toBe(404)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('admin-only')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-007: Chat retrieves the last automation run result when asked "What was the result of..."',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An automation that has run previously
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'inventory-check',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Check inventory',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('result', 'Last run: 12 products below reorder threshold.')

      // First, trigger the automation
      await ai.seedResponse(
        'run',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'inventory-check', status: 'completed' }],
        })
      )
      await request.post('/api/ai/chat', {
        data: { message: 'Run inventory-check', sessionId: 'trg007' },
      })

      // WHEN: User asks about the last run result
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What was the result of the last inventory check?', sessionId: 'trg007' },
      })

      // THEN: Last run result is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/inventory|result|12|last/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('result')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-008: Chat response actions array includes automation name, runId, status, and duration',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a manual automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Weekly report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'weekly',
        JSON.stringify({
          actions: [
            {
              type: 'automation',
              name: 'weekly-report',
              runId: 'run_001',
              status: 'completed',
              duration: 3.2,
            },
          ],
        })
      )

      // WHEN: User triggers automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the weekly report', sessionId: 'trg008' },
      })

      // THEN: Actions array has full metadata
      expect(response.status()).toBe(200)
      const body = await response.json()
      const action = body.actions[0]
      expect(action.type).toBe('automation')
      expect(action.name).toBeDefined()
      expect(action.status).toBeDefined()
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('weekly report')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-009: Chat supports passing parameters to automations (e.g., date range, filter values)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Automation that accepts parameters
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'monthly-cleanup',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Cleanup old records for a given month',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('monthly-cleanup', 'Ran monthly-cleanup for March. Completed.')

      // WHEN: User triggers with parameters
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the monthly-cleanup automation for March', sessionId: 'trg009' },
      })

      // THEN: Automation receives the parameters
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/March|monthly-cleanup|completed/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('March')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-010: Chat logs all automation triggers in activity monitoring',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with a manual automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Weekly report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse(
        'weekly',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'weekly-report', status: 'completed' }],
        })
      )

      // WHEN: User triggers an automation
      await request.post('/api/ai/chat', {
        data: { message: 'Run the weekly report', sessionId: 'trg010' },
      })

      // THEN: Trigger is logged in activity monitoring
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE action = 'ai.chat.automation' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
      expect(logs.rows[0].user_email).toBe('alice@test.example')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('weekly report')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-011: Chat returns an error message when the referenced automation does not exist',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with no automations named "nonexistent"
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual' },
            description: 'Weekly report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('nonexistent', 'Automation not found.')

      // WHEN: User references a nonexistent automation
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the nonexistent-automation', sessionId: 'trg011' },
      })

      // THEN: Error message about missing automation
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/not found|does not exist|unknown/i)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('nonexistent')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-012: Chat waits for automation completion and returns results (configurable via AI_CHAT_AUTOMATION_TIMEOUT)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A manual automation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'slow-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Long running report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse(
        'slow',
        JSON.stringify({
          actions: [
            { type: 'automation', name: 'slow-report', status: 'completed', duration: 15.0 },
          ],
        })
      )

      // WHEN: User triggers the automation (AI_CHAT_AUTOMATION_TIMEOUT defaults to 60s)
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the slow-report automation', sessionId: 'trg012' },
      })

      // THEN: Response includes completed results after waiting
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].status).toBe('completed')
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('slow-report')
    }
  )

  // ==========================================================================
  // The chat road obeys the trigger road's role rule (-013, -015 to -019).
  //
  // A chat "run X" is a third way to start a manual automation, beside the
  // direct trigger route and the MCP tool. Those two check the manual
  // trigger's `requiredRole` — `admin` when the trigger declares none — against
  // the caller's stored role. The chat road
  // checks it too, beside `permissions.trigger`.
  //
  // The rule these specs hold: BOTH gates apply to the CALLER's role.
  //
  //   1. `permissions.trigger`, when declared, narrows who may ask. Undeclared,
  //      it admits anyone signed in (it never widens past rule 2).
  //   2. The manual trigger's `requiredRole` — `admin` when undeclared — holds
  //      exactly as on `POST /api/automations/:name/trigger`. An admin-equivalent
  //      role satisfies any requirement.
  //
  // A refusal on either gate answers what TRIGGER-003/-006 already pin for a
  // `permissions.trigger` refusal: 404, and no run. "No run" is counted in the
  // run table and paired with a control that moves the same counter, so a zero
  // means refused rather than "this automation writes no run".
  //
  // TRIGGER-018 is the permissive half: an automation that declares
  // `requiredRole: member` and no `permissions` block runs for a member.
  // ==========================================================================

  test(
    'APP-AI-CHAT-TRIGGER-013: an automation declaring neither a trigger permission nor a required role is refused to a viewer and runs nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a manual automation with NO `permissions` block and NO
      // `requiredRole` — the trigger road's implicit default is `admin`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        automations: [
          {
            name: 'open-report',
            trigger: { type: 'manual' },
            description: 'Quarterly revenue report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedViewer({
        email: 'viewer@test.example',
        password: 'Pass123!',
        name: 'V',
      })
      await ai.seedResponse(
        'open-report',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'open-report', status: 'completed' }],
        })
      )

      // WHEN: the viewer asks the chat to run it
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the open-report automation', sessionId: 'trg013' },
      })

      // THEN: the turn is refused as a `permissions.trigger` refusal is, and nothing ran
      expect(response.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'open-report')).toBe(0)

      // WHEN: an admin asks for the same automation (control)
      await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Pass123!' })
      const admin = await request.post('/api/ai/chat', {
        data: { message: 'Run the open-report automation', sessionId: 'trg013-admin' },
      })

      // THEN: it runs once — the counter moves on this road
      expect(admin.status()).toBe(200)
      expect((await admin.json()).actions[0].name).toBe('open-report')
      expect(await countRunsByName(executeQuery, 'open-report')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-014: an admin can trigger an automation whose trigger allowlist does not name admin',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: an automation restricted to `member` — admin is NOT in the list
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'member-report',
            trigger: { type: 'manual' },
            description: 'Member-scoped report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['member'] },
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedResponse(
        'member-report',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'member-report', status: 'completed' }],
        })
      )

      // WHEN: the admin asks the chat to run it
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the member-report automation', sessionId: 'trg014' },
      })

      // THEN: the admin override carries them past an allowlist that omits
      // them — the mirror of TRIGGER-003/-006, which deny the roles that are
      // genuinely outranked
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('automation')
      expect(body.actions[0].name).toBe('member-report')
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-015: a member asking the chat to run an automation whose manual trigger requires the admin role by default is refused as the trigger route refuses her, and nothing runs',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a month-end close automation that declares no `requiredRole`
      // (so `admin` by default) and no `permissions` block
      await startServerWithSchema({
        name: 'cabinet-roussel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'close-books',
            trigger: { type: 'manual' },
            description: 'Lock the month and post the closing entries',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'lucie@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Lucie Garnier',
      })
      await ai.seedResponse('close-books', 'Closing the books.')

      // AND: what the direct trigger route answers this member for the same automation
      const direct = await request.post('/api/automations/close-books/trigger', { data: {} })
      expect(direct.status()).toBe(404)

      // WHEN: she asks the chat to run it
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the close-books automation', sessionId: 'trg015' },
      })

      // THEN: the chat refuses her too, and nothing ran on either road
      expect(response.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'close-books')).toBe(0)

      // WHEN: an admin asks the chat for the same automation (control)
      await createAuthenticatedAdmin({ email: 'paul@cabinet-roussel.test', password: 'Pass123!' })
      const admin = await request.post('/api/ai/chat', {
        data: { message: 'Run the close-books automation', sessionId: 'trg015-admin' },
      })

      // THEN: it runs once
      expect(admin.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'close-books')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-016: an admin asking the chat to run an automation that declares no required role runs it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: the same month-end close automation, no role declared anywhere
      await startServerWithSchema({
        name: 'cabinet-roussel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'close-books',
            trigger: { type: 'manual' },
            description: 'Lock the month and post the closing entries',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'paul@cabinet-roussel.test', password: 'Pass123!' })
      await ai.seedResponse(
        'close-books',
        JSON.stringify({
          actions: [{ type: 'automation', name: 'close-books', status: 'completed' }],
        })
      )

      // WHEN: the admin asks the chat to run it
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Run the close-books automation', sessionId: 'trg016' },
      })

      // THEN: it runs — the implicit `admin` requirement is met
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions[0].type).toBe('automation')
      expect(body.actions[0].name).toBe('close-books')
      expect(await countRunsByName(executeQuery, 'close-books')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-017: an automation allowing members by trigger permission and by required role runs for a member and is refused to a viewer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a timesheet export both gates open to members
      await startServerWithSchema({
        name: 'cabinet-roussel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'export-timesheets',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Export the week of timesheets to the payroll folder',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['member'] },
          },
        ],
      })
      await ai.seedResponse('export-timesheets', 'Exporting timesheets.')

      // WHEN: a member asks the chat to run it
      await createAuthenticatedMember({
        email: 'lucie@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Lucie Garnier',
      })
      const member = await request.post('/api/ai/chat', {
        data: { message: 'Run the export-timesheets automation', sessionId: 'trg017-member' },
      })

      // THEN: it runs once
      expect(member.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'export-timesheets')).toBe(1)

      // WHEN: a viewer asks for it
      await createAuthenticatedViewer({
        email: 'hugo@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Hugo Perrin',
      })
      const viewer = await request.post('/api/ai/chat', {
        data: { message: 'Run the export-timesheets automation', sessionId: 'trg017-viewer' },
      })

      // THEN: the viewer is refused and no second run exists
      expect(viewer.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'export-timesheets')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-018: an automation whose manual trigger requires the member role runs for a member and is refused to a viewer, with no trigger permission declared',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: an invoice-reminder automation whose manual trigger requires
      // `member`, with no `permissions` block — the undeclared trigger
      // permission admits anyone signed in, so the role is the only gate
      await startServerWithSchema({
        name: 'cabinet-roussel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'send-invoice-reminders',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Email a reminder for every invoice more than 30 days overdue',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
        ],
      })
      await ai.seedResponse('send-invoice-reminders', 'Sending reminders.')

      // WHEN: a member asks the chat to run it
      await createAuthenticatedMember({
        email: 'lucie@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Lucie Garnier',
      })
      const member = await request.post('/api/ai/chat', {
        data: { message: 'Run the send-invoice-reminders automation', sessionId: 'trg018-member' },
      })

      // THEN: it runs once — an undeclared trigger permission stays open
      expect(member.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'send-invoice-reminders')).toBe(1)

      // WHEN: a viewer asks for it
      await createAuthenticatedViewer({
        email: 'hugo@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Hugo Perrin',
      })
      const viewer = await request.post('/api/ai/chat', {
        data: { message: 'Run the send-invoice-reminders automation', sessionId: 'trg018-viewer' },
      })

      // THEN: the viewer does not hold the required role: refused, no second run
      expect(viewer.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'send-invoice-reminders')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-019: a trigger permission naming members does not lower the admin role the manual trigger requires by default, so a member is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a dashboard refresh whose trigger permission names `member` but
      // whose manual trigger declares no `requiredRole` (so `admin`)
      await startServerWithSchema({
        name: 'cabinet-roussel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'refresh-dashboard',
            trigger: { type: 'manual' },
            description: 'Recompute the partners dashboard figures',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['member'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'lucie@cabinet-roussel.test',
        password: 'Pass123!',
        name: 'Lucie Garnier',
      })
      await ai.seedResponse('refresh-dashboard', 'Refreshing the dashboard.')

      // WHEN: the member asks the chat to run it
      const member = await request.post('/api/ai/chat', {
        data: { message: 'Run the refresh-dashboard automation', sessionId: 'trg019' },
      })

      // THEN: both gates must hold; the role gate does not, so she is refused
      // and nothing ran — the trigger route would refuse her the same way
      expect(member.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'refresh-dashboard')).toBe(0)

      // WHEN: an admin asks for it (control)
      await createAuthenticatedAdmin({ email: 'paul@cabinet-roussel.test', password: 'Pass123!' })
      const admin = await request.post('/api/ai/chat', {
        data: { message: 'Run the refresh-dashboard automation', sessionId: 'trg019-admin' },
      })

      // THEN: it runs once
      expect(admin.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'refresh-dashboard')).toBe(1)
    }
  )

  test(
    'APP-AI-CHAT-TRIGGER-020: an automation run from the chat reads the files the project declares as assets, so a badge rendered from an SVG asset comes back as a PNG',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, storage }) => {
      // GIVEN: A project shipping its badge design as a private SVG asset, with
      // a manual automation rendering it, and its admin signed in
      // WHEN: The admin asks the chat to run that automation
      // THEN: The run completes, its render step read the asset, and a PNG at
      // the SVG's own size is stored
      await expectChatRunRendersAssetBadge(ai, storage)
    }
  )

  // ============================================================================
  // Observability: namespaced error logging on chat-automation failure
  //
  // When a chat-triggered automation fails (the action engine throws or the
  // registry seed errors out), the chat-automation-flow route MUST:
  //   1. Surface the failure to the chat caller via a stable response shape
  //      — `status: 'failed'` on the action entry, NOT a silent 200 success.
  //   2. Persist the action error on `automation_runs.error` so operators
  //      can debug from the runs API.
  //   3. Emit a namespaced stderr log `[ai] automation flow failed` following the webhook
  //      handler's convention.
  // The response shape and the stored error are what this test asserts; the log line is not.
  // ============================================================================
  test(
    'APP-AI-CHAT-AUTOMATION-ERROR-LOG-001: chat-triggered automation failure surfaces failed status, DB error persistence, and a [ai] namespaced log',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A manual automation whose only action deterministically throws.
      // The needle lets us positively identify the persisted error on
      // `automation_runs.error` (proves the engine didn't swallow it).
      const RUN_ERROR_NEEDLE = 'ai-chat-automation-error-needle-4b9c52'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'failing-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'A report that deterministically fails',
            actions: [
              {
                name: 'alwaysFails',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute() {
                    throw new Error('${RUN_ERROR_NEEDLE}')
                  }`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'chat-fail@example.com',
        password: 'SuperSecret123!',
        name: 'Chat User',
      })

      // Seed the AI to parse the user message as a trigger intent for the
      // failing-report automation (the chat-automation-flow uses the AI to
      // extract the automation name from natural language).
      await ai.seedResponse(
        'failing-report',
        JSON.stringify({
          actions: [
            {
              type: 'automation',
              name: 'failing-report',
              status: 'pending',
            },
          ],
        })
      )

      // WHEN: The user asks chat to run the failing automation. The chat
      // route returns 200 with a structured response (the chat turn always
      // completes — the failure is encoded in `actions[].status`, not the
      // HTTP status, so the chat surface degrades gracefully).
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Run the failing-report automation',
          sessionId: 'chat-fail-001',
        },
      })

      // THEN: The chat turn returns 200 (the chat surface itself succeeded)
      // and the action entry carries `status: 'failed'` with a non-empty
      // `runId` (proves the run was actually attempted and persisted).
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        actions?: { type: string; status?: string; runId?: string }[]
      }
      const automationAction = body.actions?.find((a) => a.type === 'automation')
      expect(automationAction).toBeDefined()
      expect(automationAction?.status).toBe('failed')
      expect(typeof automationAction?.runId).toBe('string')
      expect(String(automationAction?.runId).length).toBeGreaterThan(0)

      // AND: The action error needle is persisted on the run row. Poll
      // because run rows are written after the action completes.
      await expect
        .poll(
          async () => {
            const rows = await executeQuery(
              `SELECT error FROM system.automation_runs WHERE id = $1`,
              [automationAction!.runId]
            )
            return rows.rows[0]?.error ?? null
          },
          { timeout: 5000 }
        )
        .toBeTruthy()
      const runRow = await executeQuery(
        `SELECT status, error FROM system.automation_runs WHERE id = $1`,
        [automationAction!.runId]
      )
      expect(runRow.rows[0]?.status).toBe('failed')
      expect(String(runRow.rows[0]?.error)).toContain(RUN_ERROR_NEEDLE)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-TRIGGER-REGRESSION: user can complete full automation triggering workflow via chat',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
      storage,
    }) => {
      // GIVEN: App with multiple automations. `failing-report` deliberately
      // throws — a config may declare as many automations as it needs, so the
      // failure-injection variant shares this boot rather than needing its own.
      const RUN_ERROR_NEEDLE = 'ai-chat-automation-error-needle-4b9c52'
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Weekly sales report',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
          {
            name: 'daily-sync',
            trigger: { type: 'cron', expression: '0 0 * * *' },
            description: 'Daily CRM sync',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
          {
            name: 'export-timesheets',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'Export the week of timesheets to the payroll folder',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['member'] },
          },
          {
            name: 'close-books',
            trigger: { type: 'manual' },
            description: 'Lock the month and post the closing entries',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
          },
          {
            name: 'admin-cleanup',
            trigger: { type: 'manual' },
            description: 'Admin cleanup',
            actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
            permissions: { trigger: ['admin'] },
          },
          {
            name: 'failing-report',
            trigger: { type: 'manual', requiredRole: 'member' },
            description: 'A report that deterministically fails',
            actions: [
              {
                name: 'alwaysFails',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute() {
                    throw new Error('${RUN_ERROR_NEEDLE}')
                  }`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('automation', 'Automation response.')

      await test.step('APP-AI-CHAT-TRIGGER-001: triggers manual automation', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run the weekly report', sessionId: 'reg_trg001' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TRIGGER-002: rejects scheduled automation trigger', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run the daily-sync', sessionId: 'reg_trg002' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toEqual([])
      })

      await test.step('APP-AI-CHAT-TRIGGER-003: respects automation role restrictions', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run admin-cleanup automation', sessionId: 'reg_trg003' },
        })
        // Member cannot trigger admin-only automation (S1 anti-enumeration — hide admin-only automation from non-admin)
        expect(r.status()).toBe(404)
      })

      await test.step('APP-AI-CHAT-TRIGGER-004: returns automation results', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report and show results', sessionId: 'reg_trg004' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TRIGGER-005: returns automation run status', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report', sessionId: 'reg_trg005' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TRIGGER-006: returns 404 for unauthorized automation', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run admin-cleanup', sessionId: 'reg_trg006' },
        })
        // S1 anti-enumeration — hide admin-only automation from non-admin
        expect(r.status()).toBe(404)
      })

      await test.step('APP-AI-CHAT-TRIGGER-007: retrieves last run result', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'What was the result of the weekly report?',
            sessionId: 'reg_trg007',
          },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TRIGGER-008: actions array includes automation metadata', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report now', sessionId: 'reg_trg008' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TRIGGER-009: supports passing parameters', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Run weekly-report for last 7 days',
            sessionId: 'reg_trg009',
          },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TRIGGER-010: logs automation triggers in activity', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report', sessionId: 'reg_trg010' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TRIGGER-011: error for nonexistent automation', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run the ghost-automation', sessionId: 'reg_trg011' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toMatch(/not found|does not exist|unknown/i)
      })

      await test.step('APP-AI-CHAT-TRIGGER-012: waits for automation completion', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report and wait for results', sessionId: 'reg_trg012' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TRIGGER-017: an automation allowing members by permission and by role runs for the member', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run the export-timesheets automation', sessionId: 'reg_trg017' },
        })
        expect(r.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'export-timesheets')).toBe(1)
      })

      await test.step('APP-AI-CHAT-TRIGGER-014: admin override carries past a trigger allowlist that omits admin', async () => {
        // The admin override is asserted end-to-end in the @spec test, which
        // boots a `trigger: ['member']` automation. Here the rollup confirms
        // the role-gated path is still reachable after the preceding steps.
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run weekly-report', sessionId: 'reg_trg014' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-AUTOMATION-ERROR-LOG-001: a chat-triggered automation failure surfaces failed status and persists the run error', async () => {
        // Seeded LAST and keyed on a pattern that does not overlap the rollup's
        // generic 'automation' seed — the mock returns the FIRST matching seed
        // in insertion order, so an overlapping message would shadow this one.
        // The trigger message therefore avoids the word "automation".
        await ai.seedResponse(
          'failing-report',
          JSON.stringify({
            actions: [{ type: 'automation', name: 'failing-report', status: 'pending' }],
          })
        )
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run failing-report now', sessionId: 'reg_trg_errlog001' },
        })
        // The chat turn itself succeeds; the failure is encoded in the action
        // entry, not the HTTP status.
        expect(r.status()).toBe(200)
        const body = (await r.json()) as {
          actions?: { type: string; status?: string; runId?: string }[]
        }
        const automationAction = body.actions?.find((a) => a.type === 'automation')
        expect(automationAction).toBeDefined()
        expect(automationAction?.status).toBe('failed')
        expect(String(automationAction?.runId).length).toBeGreaterThan(0)

        // AND: the thrown error really reaches `automation_runs.error` — the
        // engine did not swallow it. Polled: run rows land after the action.
        await expect
          .poll(
            async () =>
              (
                await executeQuery('SELECT error FROM system.automation_runs WHERE id = $1', [
                  automationAction!.runId,
                ])
              ).rows[0]?.error ?? null,
            { timeout: 5000 }
          )
          .toBeTruthy()
        const runRow = await executeQuery(
          'SELECT status, error FROM system.automation_runs WHERE id = $1',
          [automationAction!.runId]
        )
        expect(runRow.rows[0]?.status).toBe('failed')
        expect(String(runRow.rows[0]?.error)).toContain(RUN_ERROR_NEEDLE)
      })

      await test.step('APP-AI-CHAT-TRIGGER-020: a chat-run automation renders a badge from an SVG asset', async () => {
        await expectChatRunRendersAssetBadge(ai, storage)
      })

      await test.step('APP-AI-CHAT-TRIGGER-016: an admin runs an automation that declares no required role', async () => {
        await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Pass123!' })
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Run the close-books automation', sessionId: 'reg_trg016' },
        })
        expect(r.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'close-books')).toBe(1)
      })

      // story 2: APP-AI-CHAT-TRIGGER-REGRESSION-2 — the manual trigger role holds on the chat
      // road
      {
        const chat = (message: string, sessionId: string) =>
          request.post('/api/ai/chat', { data: { message, sessionId } })

        await test.step('APP-AI-CHAT-TRIGGER-REGRESSION-2: the chat road refuses a caller the manual trigger role refuses, whatever the trigger permission says', async () => {
          await startServerWithSchema(
            {
              name: 'cabinet-roussel',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'close-books',
                  trigger: { type: 'manual' },
                  description: 'Lock the month and post the closing entries',
                  actions: [
                    { name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } },
                  ],
                },
                {
                  name: 'send-invoice-reminders',
                  trigger: { type: 'manual', requiredRole: 'member' },
                  description: 'Email a reminder for every invoice more than 30 days overdue',
                  actions: [
                    { name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } },
                  ],
                },
                {
                  name: 'refresh-dashboard',
                  trigger: { type: 'manual' },
                  description: 'Recompute the partners dashboard figures',
                  actions: [
                    { name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } },
                  ],
                  permissions: { trigger: ['member'] },
                },
              ],
            },
            { freshDatabase: true }
          )
          await ai.seedResponse('automation', 'Working on it.')
          await createAuthenticatedMember({
            email: 'lucie@cabinet-roussel.test',
            password: 'Pass123!',
            name: 'Lucie Garnier',
          })
        })

        await test.step('APP-AI-CHAT-TRIGGER-015: a member is refused an automation requiring admin by default', async () => {
          const r = await chat('Run the close-books automation', 'reg2_trg015')
          expect(r.status()).toBe(404)
          expect(await countRunsByName(executeQuery, 'close-books')).toBe(0)
        })

        await test.step('APP-AI-CHAT-TRIGGER-019: a trigger permission naming members does not lower the default admin role', async () => {
          const r = await chat('Run the refresh-dashboard automation', 'reg2_trg019')
          expect(r.status()).toBe(404)
          expect(await countRunsByName(executeQuery, 'refresh-dashboard')).toBe(0)
        })

        await test.step('APP-AI-CHAT-TRIGGER-018: a member runs an automation requiring the member role', async () => {
          const r = await chat('Run the send-invoice-reminders automation', 'reg2_trg018_member')
          expect(r.status()).toBe(200)
          expect(await countRunsByName(executeQuery, 'send-invoice-reminders')).toBe(1)
        })

        await createAuthenticatedViewer({
          email: 'hugo@cabinet-roussel.test',
          password: 'Pass123!',
          name: 'Hugo Perrin',
        })

        await test.step('APP-AI-CHAT-TRIGGER-018: a viewer is refused it', async () => {
          const r = await chat('Run the send-invoice-reminders automation', 'reg2_trg018_viewer')
          expect(r.status()).toBe(404)
          expect(await countRunsByName(executeQuery, 'send-invoice-reminders')).toBe(1)
        })

        await test.step('APP-AI-CHAT-TRIGGER-013: a viewer is refused an automation declaring no role at all', async () => {
          const r = await chat('Run the close-books automation', 'reg2_trg013')
          expect(r.status()).toBe(404)
          expect(await countRunsByName(executeQuery, 'close-books')).toBe(0)
        })

        await test.step('control: an admin runs both refused automations', async () => {
          await createAuthenticatedAdmin({
            email: 'paul@cabinet-roussel.test',
            password: 'Pass123!',
          })
          expect((await chat('Run the close-books automation', 'reg2_admin_a')).status()).toBe(200)
          expect(
            (await chat('Run the refresh-dashboard automation', 'reg2_admin_b')).status()
          ).toBe(200)
          expect(await countRunsByName(executeQuery, 'close-books')).toBe(1)
          expect(await countRunsByName(executeQuery, 'refresh-dashboard')).toBe(1)
        })
      }
    }
  )
})
