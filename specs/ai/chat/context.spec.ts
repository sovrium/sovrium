/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Chat Context Awareness
 *
 * Source: src/domain/models/api/ai/chat.ts
 */

test.describe('US-AI-CHAT-CONTEXT: Context Awareness', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CONTEXT-001: Context includes table names, field names, and field types for all tables the user can access',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with two tables and an authenticated member user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-select', options: ['open', 'closed'] },
            ],
          },
          {
            id: 2,
            name: 'customers',
            fields: [
              { id: 3, name: 'name', type: 'single-line-text' },
              { id: 4, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse('tickets', 'Here is the ticket data.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show me all tickets', sessionId: 'ctx001' },
      })

      // THEN: The AI context includes table schemas with field names and types
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      expect(aiRequests).toHaveLength(1)
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('tickets')
      expect(systemPrompt).toContain('title')
      expect(systemPrompt).toContain('single-line-text')
      expect(systemPrompt).toContain('customers')
      expect(systemPrompt).toContain('email')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-002: Context includes field-level access indicators (read, read-write, none) per user role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A table with field-level permissions configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'salary', type: 'number' },
              { id: 3, name: 'department', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      await ai.seedResponse('employees', 'Employee data.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'List employees', sessionId: 'ctx002' },
      })

      // THEN: Context includes access level per field
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('salary')
      expect(systemPrompt).toMatch(/read/)
      expect(systemPrompt).toContain('department')
      expect(systemPrompt).toMatch(/read-write/)
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-003: Context excludes tables the user has no permission to access',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A member role with no access to the "secrets" table.
      // `createAuthenticatedMember` pins `auth_user.role = 'member'` with a
      // direct DB write, then re-authenticates so the session carries it.
      // The non-admin role is load-bearing: `canReadTable` grants admins read
      // on every table unconditionally ("Admin override: admins always have
      // read access", `domain/validators/permission-evaluators.ts`), so an
      // admin would see the admin-only table and defeat the exclusion this
      // spec asserts. Nothing promotes a signup implicitly — Better Auth
      // assigns every sign-up `defaultRole ?? 'member'` (`plugins/admin.ts`) —
      // so the fixture states the role the assertion depends on instead of
      // leaning on that default.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'public-info',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'secrets',
            fields: [{ id: 2, name: 'value', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('info', 'Public info.')

      // WHEN: Member sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What data do I have access to?', sessionId: 'ctx003' },
      })

      // THEN: Context includes public-info but NOT secrets
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('public-info')
      expect(systemPrompt).not.toContain('secrets')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-004: Context excludes fields the user has no permission to read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A member role with no read access to the "ssn" field. The sensitive `ssn` lives in
      // an admin-only "employee-ssn" table (`permissions: { read: ['admin'] }`), so the member
      // cannot read it, while the readable "name" stays in the member-visible "employees" table.
      // `createAuthenticatedMember` pins `auth_user.role = 'member'` (direct DB write +
      // re-sign-in) so the caller never reaches `canReadTable`'s unconditional admin read, which
      // would expose `ssn`.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'employee-ssn',
            fields: [{ id: 2, name: 'ssn', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('employees', 'Employee data.')

      // WHEN: Member sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show employee info', sessionId: 'ctx004' },
      })

      // THEN: Context includes "name" but NOT "ssn"
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('name')
      expect(systemPrompt).not.toContain('ssn')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-005: Context includes available automation names and descriptions (only triggerable ones)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with manual and scheduled automations
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual' },
            description: 'Generate weekly sales report',
            actions: [
              {
                name: 'logReport',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() {}' },
              },
            ],
          },
          {
            name: 'daily-sync',
            trigger: { type: 'cron', expression: '0 0 * * *' },
            description: 'Sync CRM data',
            actions: [
              {
                name: 'logSync',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() {}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('automations', 'Automation info.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What automations can I run?', sessionId: 'ctx005' },
      })

      // THEN: Context includes the manual automation but indicates the scheduled one cannot be triggered
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('weekly-report')
      expect(systemPrompt).toContain('Generate weekly sales report')
      expect(systemPrompt).toMatch(/canTrigger.*true|triggerable/)
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-006: Context includes pageContext when chat is used from a page component',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a page that scopes to specific tables
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'invoices', fields: [{ id: 2, name: 'amount', type: 'number' }] },
        ],
        pages: [
          {
            path: '/support',
            name: 'Support Dashboard',
            allowedTables: ['tickets'],
            components: [],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('support', 'Support data.')

      // WHEN: User sends chat from the support page
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'How many open tickets?',
          sessionId: 'ctx006',
          pageContext: { page: 'support', allowedTables: ['tickets'] },
        },
      })

      // THEN: Context includes pageContext with the allowed tables scope
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('support')
      expect(systemPrompt).toContain('tickets')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-007: Context does NOT include raw record data (records are queried on demand)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with a table containing records
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('John Doe', 'john@example.com')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('contacts', 'Contact info.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Tell me about contacts', sessionId: 'ctx007' },
      })

      // THEN: The system prompt does NOT contain actual record data
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).not.toContain('John Doe')
      expect(systemPrompt).not.toContain('john@example.com')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-008: Context does NOT include user credentials, tokens, or environment variables',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({
        email: 'u@test.example',
        password: 'SecurePass123!',
        name: 'User',
      })
      await ai.seedResponse('security', 'No sensitive data.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show me my account details', sessionId: 'ctx008' },
      })

      // THEN: The system prompt does NOT contain passwords, tokens, or env vars
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).not.toContain('SecurePass123!')
      expect(systemPrompt).not.toContain('AUTH_SECRET')
      expect(systemPrompt).not.toContain('DATABASE_URL')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-009: Context includes single-select and multi-select field options for accurate filtering',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Table with select fields that have predefined options
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high', 'critical'],
              },
              {
                id: 3,
                name: 'tags',
                type: 'multi-select',
                options: ['bug', 'feature', 'support', 'billing'],
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', 'Ticket info.')

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show high priority tickets', sessionId: 'ctx009' },
      })

      // THEN: Context includes the select option values
      expect(response.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      const systemPrompt = aiRequests[0]!.systemPrompt
      expect(systemPrompt).toContain('low')
      expect(systemPrompt).toContain('medium')
      expect(systemPrompt).toContain('high')
      expect(systemPrompt).toContain('critical')
      expect(systemPrompt).toContain('bug')
      expect(systemPrompt).toContain('feature')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-010: Context is regenerated per-request to reflect current user permissions (not cached stale)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: User sends two requests (permissions may differ between them)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tasks', 'Task data.')

      // WHEN: User sends two consecutive requests
      const response1 = await request.post('/api/ai/chat', {
        data: { message: 'List tasks', sessionId: 'ctx010a' },
      })
      const response2 = await request.post('/api/ai/chat', {
        data: { message: 'Show tasks again', sessionId: 'ctx010b' },
      })

      // THEN: Both requests generated fresh context (2 separate AI calls)
      expect(response1.status()).toBe(200)
      expect(response2.status()).toBe(200)
      const aiRequests = await ai.getRequests()
      expect(aiRequests).toHaveLength(2)
      // Both should have context with "tasks" table
      expect(aiRequests[0]!.systemPrompt).toContain('tasks')
      expect(aiRequests[1]!.systemPrompt).toContain('tasks')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CONTEXT-REGRESSION: user can complete full context awareness workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Comprehensive app with tables, permissions, automations, and pages. Authenticated
      // as a `member` (via `createAuthenticatedMember`, which pins `auth_user.role = 'member'`
      // and re-signs-in) so the admin-only tables below are genuinely excluded — `canReadTable`
      // short-circuits to true for any admin role, which would defeat the CONTEXT-003 /
      // CONTEXT-004 exclusions. The sensitive `ssn` field lives in its own admin-only
      // "employee-ssn" table so it is non-readable for the member (CONTEXT-004), as in the
      // standalone spec.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high', 'critical'],
              },
            ],
          },
          {
            id: 2,
            name: 'admin-secrets',
            fields: [{ id: 4, name: 'value', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
          {
            id: 3,
            name: 'employee-ssn',
            fields: [{ id: 3, name: 'ssn', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
        automations: [
          {
            name: 'weekly-report',
            trigger: { type: 'manual' },
            description: 'Generate weekly sales report',
            actions: [
              {
                name: 'logReport',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() {}' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (title, priority) VALUES ('Bug fix', 'high')")
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('context', 'Context response.')

      await test.step('APP-AI-CHAT-CONTEXT-001: includes table schemas', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'What tables do I have?', sessionId: 'reg_ctx001' },
        })
        expect(r.status()).toBe(200)
        const aiReqs = await ai.getRequests()
        expect(aiReqs[aiReqs.length - 1]!.systemPrompt).toContain('tickets')
      })

      await test.step('APP-AI-CHAT-CONTEXT-002: includes field access levels', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).toContain('title')
        expect(prompt).toContain('priority')
      })

      await test.step('APP-AI-CHAT-CONTEXT-003: excludes inaccessible tables', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).not.toContain('admin-secrets')
      })

      await test.step('APP-AI-CHAT-CONTEXT-004: excludes inaccessible fields', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).not.toContain('ssn')
      })

      await test.step('APP-AI-CHAT-CONTEXT-005: includes triggerable automations', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).toContain('weekly-report')
      })

      await test.step('APP-AI-CHAT-CONTEXT-007: no raw record data in context', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).not.toContain('Bug fix')
      })

      await test.step('APP-AI-CHAT-CONTEXT-008: no credentials in context', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).not.toContain('Pass123!')
        expect(prompt).not.toContain('AUTH_SECRET')
      })

      await test.step('APP-AI-CHAT-CONTEXT-009: includes select options', async () => {
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).toContain('low')
        expect(prompt).toContain('critical')
      })

      await test.step('APP-AI-CHAT-CONTEXT-006: page context scopes tables', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Show tickets for support page',
            sessionId: 'reg_ctx006',
            pageContext: { page: 'support', allowedTables: ['tickets'] },
          },
        })
        expect(r.status()).toBe(200)
        const aiReqs = await ai.getRequests()
        const prompt = aiReqs[aiReqs.length - 1]!.systemPrompt
        expect(prompt).toContain('tickets')
      })

      await test.step('APP-AI-CHAT-CONTEXT-010: fresh context per request', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show me tickets again', sessionId: 'reg_ctx010' },
        })
        expect(r.status()).toBe(200)
        const aiReqs = await ai.getRequests()
        expect(aiReqs.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-CHAT-CONTEXT-011: the context names no table the records list admits the reader no row of', async () => {
        await startServerWithSchema(grantedQuotesContextApp, { freshDatabase: true })
        const nina = { email: 'nina@atelier-nord.example', password: 'NinaNord1234!', name: 'Nina' }
        await createAuthenticatedViewer(nina)
        const lucas = { email: 'lucas@atelier-nord.example', password: 'LucasNord1234!' }
        const lucasUser = await createAuthenticatedViewer({ ...lucas, name: 'Lucas Roux' })
        await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference: 'DV-2026-0142', amount: 18_450 } },
        })
        const quoteId = ((await quote.json()) as { readonly id: string | number }).id
        await request.post('/api/tables/suppliers/records', {
          data: { fields: { iban_number: 'FR76 3000 6000 0112 3456 7890 189' } },
        })
        const grant = await request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: lucasUser.user.id,
              table_slug: 'quotes',
              record_ids: [String(quoteId)],
              role: 'accounting-read',
            },
          },
        })
        expect(grant.status(), await grant.text()).toBe(201)
        await ai.seedResponse('hello', 'Hello.')
        const promptOf = async (sessionId: string) => {
          const r = await request.post('/api/ai/chat', { data: { message: 'hello', sessionId } })
          expect(r.status()).toBe(200)
          return (await ai.getRequests()).at(-1)!.systemPrompt
        }
        await signIn(lucas)
        const lucasPrompt = await promptOf('reg-ctx011-l')
        expect(lucasPrompt).toContain('reference')
        expect(lucasPrompt).not.toContain('suppliers')
        expect(lucasPrompt).not.toContain('iban_number')
        await signIn(nina)
        const ninaPrompt = await promptOf('reg-ctx011-n')
        expect(ninaPrompt).not.toContain('quotes')
        expect(ninaPrompt).not.toContain('suppliers')
      })

      await test.step('APP-AI-CHAT-CONTEXT-012: the context names only the fields the records list shows the reader', async () => {
        // A different config (a cost centre only admins read): its own boot
        await startServerWithSchema(costedQuotesContextApp, { freshDatabase: true })
        const ines = { email: 'ines@atelier-nord.example', password: 'InesNord1234!' }
        await createAuthenticatedMember({ ...ines, name: 'Inès' })
        const lucas = { email: 'lucas@atelier-nord.example', password: 'LucasNord1234!' }
        const lucasUser = await createAuthenticatedViewer({ ...lucas, name: 'Lucas Roux' })
        const camille = { email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' }
        await createAuthenticatedAdmin({ ...camille, name: 'Camille' })
        const quote = await request.post('/api/tables/quotes/records', {
          data: {
            fields: { reference: 'DV-2026-0142', amount: 18_450, cost_center: 'CC-LYO-3307' },
          },
        })
        const quoteId = ((await quote.json()) as { readonly id: string | number }).id
        const grant = await request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: lucasUser.user.id,
              table_slug: 'quotes',
              record_ids: [String(quoteId)],
              role: 'accounting-read',
            },
          },
        })
        expect(grant.status(), await grant.text()).toBe(201)
        await ai.seedResponse('hello', 'Hello.')
        const promptOf = async (sessionId: string) => {
          const r = await request.post('/api/ai/chat', { data: { message: 'hello', sessionId } })
          expect(r.status()).toBe(200)
          return (await ai.getRequests()).at(-1)!.systemPrompt
        }
        expect(await promptOf('reg-ctx012-a')).toContain('cost_center')
        await signIn(ines)
        const inesPrompt = await promptOf('reg-ctx012-m')
        expect(inesPrompt).toContain('amount')
        expect(inesPrompt).not.toContain('cost_center')
        await signIn(lucas)
        const lucasPrompt = await promptOf('reg-ctx012-l')
        expect(lucasPrompt).toContain('amount')
        expect(lucasPrompt).not.toContain('cost_center')
      })
    }
  )
})

/**
 * A workshop (`-011`) whose quotes are listed in `auth.scopeTables` — the
 * viewer role reads no field of a quote by the built-in defaults, so a viewer
 * reads only the quotes a grant admits — beside suppliers every role may open
 * but whose every field only admins and members read. For a viewer, the
 * records API lists the quotes a grant admits him, and answers the suppliers
 * as a table that does not exist.
 */
const grantedQuotesContextApp = {
  name: 'atelier-nord-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'iban_number', type: 'single-line-text' as const }],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        fields: [{ field: 'iban_number', read: ['admin', 'member'] }],
      },
    },
  ],
} as const

/**
 * The same workshop (`-012`) with a cost centre on each quote that only admins
 * read. The reference and the amount are read by admins, members and the
 * `accounting-read` role a grant hands out, so a viewer reads no field of a
 * quote herself and a grant opens those two to her, never the cost centre.
 */
const costedQuotesContextApp = {
  ...grantedQuotesContextApp,
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
        { id: 3, name: 'cost_center', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'reference', read: ['admin', 'member', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'member', 'accounting-read'] },
          { field: 'cost_center', read: ['admin'], write: ['admin'] },
        ],
      },
    },
  ],
} as const

test.describe('US-AI-CHAT-CONTEXT: the context names only the tables the reader can list', () => {
  test(
    'APP-AI-CHAT-CONTEXT-011: the context names no table the records list admits the reader no row of, and describes a scope table a grant opens to her',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: one quote and one supplier, Lucas, a viewer granted the quote,
      // and Nina, a viewer holding no grant
      await startServerWithSchema(grantedQuotesContextApp)
      const nina = { email: 'nina@atelier-nord.example', password: 'NinaNord1234!', name: 'Nina' }
      await createAuthenticatedViewer(nina)
      const lucas = {
        email: 'lucas@atelier-nord.example',
        password: 'LucasNord1234!',
        name: 'Lucas Roux',
      }
      const lucasUser = await createAuthenticatedViewer(lucas)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const quote = await request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'DV-2026-0142', amount: 18_450 } },
      })
      expect(quote.status(), await quote.text()).toBe(201)
      const quoteId = ((await quote.json()) as { readonly id: string | number }).id
      const supplier = await request.post('/api/tables/suppliers/records', {
        data: { fields: { iban_number: 'FR76 3000 6000 0112 3456 7890 189' } },
      })
      expect(supplier.status(), await supplier.text()).toBe(201)
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucasUser.user.id,
            table_slug: 'quotes',
            record_ids: [String(quoteId)],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // WHEN: Lucas, then Nina, each send the chat a message
      await ai.seedResponse('hello', 'Hello.')
      await signIn(lucas)
      const lucasQuotes = await request.get('/api/tables/quotes/records')
      const lucasSuppliers = await request.get('/api/tables/suppliers/records')
      expect(
        (
          await request.post('/api/ai/chat', { data: { message: 'hello', sessionId: 'ctx011-l' } })
        ).status()
      ).toBe(200)
      const lucasPrompt = (await ai.getRequests()).at(-1)!.systemPrompt
      await signIn(nina)
      const ninaQuotes = await request.get('/api/tables/quotes/records')
      expect(
        (
          await request.post('/api/ai/chat', { data: { message: 'hello', sessionId: 'ctx011-n' } })
        ).status()
      ).toBe(200)
      const ninaPrompt = (await ai.getRequests()).at(-1)!.systemPrompt

      // CONTROL: the records API lists Lucas his quote and refuses him the
      // suppliers, and refuses Nina the quotes, each as a table that does not exist
      expect(((await lucasQuotes.json()) as { records: unknown[] }).records).toHaveLength(1)
      expect(lucasSuppliers.status()).toBe(404)
      expect(ninaQuotes.status()).toBe(404)

      // THEN: Lucas's context describes the quotes and their fields ...
      expect(lucasPrompt).toContain('quotes')
      expect(lucasPrompt).toContain('reference')
      // ... and names no supplier table nor its field
      expect(lucasPrompt).not.toContain('suppliers')
      expect(lucasPrompt).not.toContain('iban_number')

      // AND: Nina's context names neither table
      expect(ninaPrompt).not.toContain('quotes')
      expect(ninaPrompt).not.toContain('reference')
      expect(ninaPrompt).not.toContain('suppliers')
      expect(ninaPrompt).not.toContain('iban_number')
    }
  )

  test(
    'APP-AI-CHAT-CONTEXT-012: of a table the reader lists, the context names only the fields her records list shows her, those she reads herself and those a grant on one of its rows opens to her',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: a quote whose cost centre only admins read, Inès, a member who
      // reads the other fields of every quote, Lucas, a viewer reading no field
      // of a quote but granted this one, and Camille, an admin
      await startServerWithSchema(costedQuotesContextApp)
      const ines = { email: 'ines@atelier-nord.example', password: 'InesNord1234!', name: 'Inès' }
      await createAuthenticatedMember(ines)
      const lucas = {
        email: 'lucas@atelier-nord.example',
        password: 'LucasNord1234!',
        name: 'Lucas Roux',
      }
      const lucasUser = await createAuthenticatedViewer(lucas)
      const camille = {
        email: 'camille@atelier-nord.example',
        password: 'CamilleNord1234!',
        name: 'Camille',
      }
      await createAuthenticatedAdmin(camille)
      const quote = await request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'DV-2026-0142', amount: 18_450, cost_center: 'CC-LYO-3307' } },
      })
      expect(quote.status(), await quote.text()).toBe(201)
      const quoteId = ((await quote.json()) as { readonly id: string | number }).id
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucasUser.user.id,
            table_slug: 'quotes',
            record_ids: [String(quoteId)],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
      await ai.seedResponse('hello', 'Hello.')
      const listedFieldsAndPrompt = async (
        person: { readonly email: string; readonly password: string },
        sessionId: string
      ) => {
        await signIn(person)
        const list = await request.get('/api/tables/quotes/records')
        expect(list.status(), await list.text()).toBe(200)
        const records = ((await list.json()) as { records: { fields: Record<string, unknown> }[] })
          .records
        const asked = await request.post('/api/ai/chat', { data: { message: 'hello', sessionId } })
        expect(asked.status()).toBe(200)
        return {
          fields: Object.keys(records[0]!.fields),
          prompt: (await ai.getRequests()).at(-1)!.systemPrompt ?? '',
        }
      }

      // WHEN: Inès, Lucas and Camille each send the chat a message
      const member = await listedFieldsAndPrompt(ines, 'ctx012-member')
      const granted = await listedFieldsAndPrompt(lucas, 'ctx012-granted')
      const admin = await listedFieldsAndPrompt(camille, 'ctx012-admin')

      // CONTROL: the records list shows Inès and Lucas the reference and the
      // amount but no cost centre, and shows Camille the cost centre
      expect(member.fields).toEqual(expect.arrayContaining(['reference', 'amount']))
      expect(member.fields).not.toContain('cost_center')
      expect(granted.fields).toEqual(expect.arrayContaining(['reference', 'amount']))
      expect(granted.fields).not.toContain('cost_center')
      expect(admin.fields).toContain('cost_center')

      // THEN: Inès's context describes the quotes with the fields she reads,
      // and names no cost centre
      expect(member.prompt).toContain('quotes')
      expect(member.prompt).toContain('reference')
      expect(member.prompt).toContain('amount')
      expect(member.prompt).not.toContain('cost_center')

      // AND: Lucas's context describes the fields his grant opens, and names
      // no cost centre
      expect(granted.prompt).toContain('reference')
      expect(granted.prompt).toContain('amount')
      expect(granted.prompt).not.toContain('cost_center')

      // AND (control): Camille's context names the cost centre
      expect(admin.prompt).toContain('cost_center')
    }
  )
})
