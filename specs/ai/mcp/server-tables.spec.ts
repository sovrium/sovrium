/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for User-Defined Tables as MCP Tools
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-tables.md
 *
 * Validates that every table a caller's role may use is exposed as MCP tools, one per operation
 * the table permissions admit her to, with no AI-specific key in the config; that tool names
 * follow `{appName}_{tableName}_{op}`; and that the field rules decide what the tools read and
 * write, as for the records API. A config declaring `aiAccess` is refused at validation.
 */

/**
 * A contact book every signed-in account may read and change: the five
 * operations are open to an admin and to a member alike.
 */
const contactsForEveryone = {
  name: 'contacts',
  fields: [
    { name: 'name', type: 'single-line-text' as const },
    { name: 'email', type: 'email' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
    delete: 'authenticated' as const,
  },
}

/** A payroll only admins may use: a member's role may not even read it. */
const payrollForAdmins = {
  name: 'payroll',
  fields: [
    { name: 'employee', type: 'single-line-text' as const },
    { name: 'gross_cents', type: 'number' as const },
  ],
  permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
}

/** Orders a member may read and list, but only an admin may create, update or delete. */
const ordersReadByMembers = {
  name: 'orders',
  fields: [
    { name: 'amount_cents', type: 'number' as const },
    { name: 'status', type: 'single-select' as const, options: ['pending', 'paid'] },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: ['admin'],
    update: ['admin'],
    delete: ['admin'],
  },
}

/** Employees every account may read and file, whose salary only admins read and write. */
const employeesWithSalary = {
  name: 'employees',
  fields: [
    { name: 'name', type: 'single-line-text' as const },
    { name: 'salary', type: 'number' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
  },
}

/** The text blocks of a tool answer, joined. */
const answerText = (result: { content: readonly { type: string; text?: string }[] }): string =>
  result.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('')

/** Fixtures the spaced-table-name criterion drives. */
type SpacedTableFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'startServerWithSchema' | 'mcpClient' | 'createAuthenticatedAdmin' | 'createApiKey'
>

/**
 * APP-AI-MCP-TABLES-015: a table whose name holds a space (`Open Deals`) is
 * exposed as tools whose names carry an underscore in its place
 * (`crm_Open_Deals_create`), and those tools work.
 *
 * A tool name is `{appName}_{tableName}_{operation}`, and a table name may hold spaces. MCP
 * limits tool names to letters, digits, `_`, `-` and `.`, and an AI client refuses the whole tool
 * list over one name outside that set.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectSpacedTableToolsToBeNamedForMcp = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
}: SpacedTableFixtures): Promise<void> => {
  await startServerWithSchema(
    {
      name: 'crm',
      auth: MCP_AUTH,
      tables: [
        {
          name: 'Open Deals',
          fields: [{ name: 'title', type: 'single-line-text' }],
        },
      ],
    },
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin()
  const key = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(key.key))

  const { tools } = await mcpClient.listTools()
  const names = tools.map((tool) => tool.name)
  expect(names).toEqual(expect.arrayContaining(['crm_Open_Deals_create', 'crm_Open_Deals_list']))
  for (const name of names) {
    expect(name, `tool name ${JSON.stringify(name)} breaks the MCP name rule`).toMatch(
      /^[A-Za-z0-9_.-]{1,128}$/
    )
  }
  // The table is still called by its own name wherever a person reads it.
  expect(tools.find((tool) => tool.name === 'crm_Open_Deals_list')?.description).toContain(
    'Open Deals'
  )

  const created = await mcpClient.callTool('crm_Open_Deals_create', { title: 'Acme renewal' })
  expect(created.isError).not.toBe(true)
  const listed = await mcpClient.callTool('crm_Open_Deals_list', { limit: 5 })
  expect(listed.isError).not.toBe(true)
  expect(
    listed.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('')
  ).toContain('Acme renewal')
}

test.describe('US-AI-MCP-SERVER-TABLES: Expose every table a user may use as MCP tools', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-TABLES-001: with no AI-specific key, every table a member may read is in her tools/list, and a table her role may not read is not',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: a CRM whose contacts every signed-in account may read and whose
      // payroll only admins may read; no table carries an AI-specific key
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, tables: [contactsForEveryone, payrollForAdmins] },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const key = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the member's AI lists its tools
      const { tools } = await mcpClient.listTools()
      const names = tools.map((tool) => tool.name)

      // THEN: the contacts she may read are tools
      expect(names).toEqual(expect.arrayContaining(['crm_contacts_list', 'crm_contacts_read']))

      // AND: the payroll her role may not read is not
      expect(names.filter((name) => name.startsWith('crm_payroll_'))).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-TABLES-002: a config declaring aiAccess on a table is refused at validation, naming the key as removed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contacts table carrying the removed `aiAccess` key, in each of its three forms
      // (held in variables: the key is not in the schema)
      const optedIn = { ...contactsForEveryone, aiAccess: true }
      const optedOut = { ...contactsForEveryone, aiAccess: false }
      const narrowed = {
        ...contactsForEveryone,
        aiAccess: { operations: ['read', 'list'] as const },
      }

      // WHEN: the app boots with each of them
      // THEN: each is refused at validation, the message naming `aiAccess` as removed
      for (const legacy of [optedIn, optedOut, narrowed]) {
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH, tables: [legacy] },
            { env: { MCP_ENABLED: 'true' } }
          ),
          JSON.stringify(legacy.aiAccess)
        ).rejects.toThrow(/aiAccess[\s\S]*removed|removed[\s\S]*aiAccess/i)
      }
    }
  )

  test(
    'APP-AI-MCP-TABLES-003: a table whose permissions admit the caller to every operation exposes all five tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: contacts every signed-in account may read, create, update and
      // delete, with no AI-specific key
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, tables: [contactsForEveryone] },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const key = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()

      // THEN: All 5 CRUD tools are present
      const tableTools = tools
        .filter((t) => t.name.startsWith('crm_contacts_'))
        .map((t) => t.name)
        .sort()
      expect(tableTools).toEqual([
        'crm_contacts_create',
        'crm_contacts_delete',
        'crm_contacts_list',
        'crm_contacts_read',
        'crm_contacts_update',
      ])
    }
  )

  test(
    'APP-AI-MCP-TABLES-004: a table a member may read but not change exposes only its read and list tools to her, and calling create answers Tool not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: orders a member may read and list, that only an admin may change
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, tables: [ordersReadByMembers] },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const key = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the member's AI lists its tools
      const { tools } = await mcpClient.listTools()

      // THEN: only the read and list tools are hers
      const tableTools = tools
        .filter((t) => t.name.startsWith('crm_orders_'))
        .map((t) => t.name)
        .sort()
      expect(tableTools).toEqual(['crm_orders_list', 'crm_orders_read'])

      // AND WHEN: it calls the create tool anyway
      const refused = await mcpClient.callToolRaw('crm_orders_create', {
        data: { amount_cents: 4200, status: 'pending' },
      })

      // THEN: the server answers it has no such tool
      expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
        'Tool not found: crm_orders_create'
      )
    }
  )

  test(
    'APP-AI-MCP-TABLES-005: tool name follows {appName}_{tableName}_{operation} (snake_case)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An app named 'crm' with a table named 'sales-pipeline' (kebab-case)
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'sales_pipeline',
              fields: [{ name: 'stage', type: 'single-line-text' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()

      // THEN: The tool name uses the exact app + table name with operation suffix
      expect(mcpClient.findTool(tools, 'crm_sales_pipeline_list')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-TABLES-007: with no AI-specific key, a field the role may not read is absent from the read and list tools, and a create naming a field it may not write is refused as the records API refuses it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      request,
    }) => {
      // GIVEN: employees every account may read and file, whose salary only
      // admins read and write, with Carol on file
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, tables: [employeesWithSalary] },
        { env: { MCP_ENABLED: 'true' } }
      )
      await executeQuery(
        "INSERT INTO employees (id, name, salary) VALUES (1, 'Carol Petit', 80000)"
      )
      await createAuthenticatedMember()
      const key = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the member's AI lists the employees and reads Carol
      const listed = answerText(await mcpClient.callTool('crm_employees_list', { limit: 10 }))
      const read = answerText(await mcpClient.callTool('crm_employees_read', { id: 1 }))

      // THEN: Carol is there, without her salary
      for (const answer of [listed, read]) {
        expect(answer).toContain('Carol Petit')
        expect(answer).not.toContain('80000')
        expect(answer).not.toContain('salary')
      }

      // AND WHEN: the member files Dan with a salary, through the records API and over MCP
      const rest = await request.post('/api/tables/employees/records', {
        headers: { 'x-api-key': key.key },
        data: { fields: { name: 'Dan Moreau', salary: 1 } },
      })
      const mcp = await mcpClient.callToolRaw('crm_employees_create', {
        data: { name: 'Dan Moreau', salary: 1 },
      })

      // THEN: both refuse it, the tool with the records API's not-found answer
      expect(rest.ok()).toBe(false)
      expect(mcpClient.expectJsonRpcError(mcp, -32_603).error.message).toBe('Resource not found')

      // AND: nothing was written
      const dan = await executeQuery(
        "SELECT COUNT(*) AS n FROM employees WHERE name = 'Dan Moreau'"
      )
      expect(Number(dan.rows[0]?.['n'])).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-TABLES-010: tools/call create inserts a record and returns the created row',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A table with create exposed
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'tasks',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'done', type: 'checkbox' },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: An MCP client calls the create tool
      const result = await mcpClient.callTool('crm_tasks_create', {
        title: 'Write the spec',
        done: false,
      })

      // THEN: The result contains the inserted row's values
      expect(result.isError).not.toBe(true)
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('Write the spec')
    }
  )

  test(
    'APP-AI-MCP-TABLES-011: tools/call list returns one page of records, sized by limit and started at offset',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A populated table
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', 'bob@example.com'), ('Carol', 'carol@example.com')"
      )
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: An MCP client requests the first page of 2 records
      const result = await mcpClient.callTool('crm_contacts_list', {
        limit: 2,
        offset: 0,
      })

      // THEN: Exactly the first 2 records are returned
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('Alice')
      expect(text).toContain('Bob')
      expect(text).not.toContain('Carol') // pagination respected
    }
  )

  test(
    'APP-AI-MCP-TABLES-012: tools/call delete performs soft-delete (sets deleted_at)',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A table with one record and delete exposed
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      const inserted = await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Dave', 'dave@example.com') RETURNING id"
      )
      const recordId = (inserted as unknown as { id: number | string }).id
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: An MCP client calls the delete tool
      const result = await mcpClient.callTool('crm_contacts_delete', { id: recordId })
      expect(result.isError).not.toBe(true)

      // THEN: The row is still in PostgreSQL but `deleted_at` is set (soft-delete)
      const after = (await executeQuery('SELECT id, deleted_at FROM contacts WHERE id = $1', [
        recordId,
      ])) as unknown as { id: number | string; deleted_at: string | null }
      expect(after.deleted_at).not.toBeNull()
    }
  )

  // The list tool advertises `limit` as 1 to 100. The records API refuses a
  // page size outside that range, and a negative offset, with 400; the list
  // tool must refuse the same values instead of reading whatever page size it
  // is handed (`limit: 0` included).
  test(
    'APP-AI-MCP-TABLES-021: the list tool refuses a limit outside 1 to 100 and a negative offset as invalid params, with the records API wording, as the records API refuses them',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three contacts and an admin key (the admin signed in, so
      // `request` is hers)
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', 'bob@example.com'), ('Carol', 'carol@example.com')"
      )
      await mcpClient.connect('http', asApiKey(key.key))

      for (const [args, wording] of [
        [{ limit: 0 }, 'Invalid limit: 0. Must be an integer between 1 and 100.'],
        [{ limit: 101 }, 'Invalid limit: 101. Must be an integer between 1 and 100.'],
        [{ limit: 2.5 }, 'Invalid limit: 2.5. Must be an integer between 1 and 100.'],
        [{ offset: -1 }, 'Invalid offset: -1. Must be an integer of 0 or greater.'],
      ] as const) {
        // AND: the records API refuses that page with 400 and this wording
        const query = new URLSearchParams(
          Object.entries(args).map(([name, value]) => [name, String(value)])
        )
        const rest = await request.get(`/api/tables/contacts/records?${query.toString()}`)
        expect(rest.status(), JSON.stringify(args)).toBe(400)
        expect(((await rest.json()) as { message?: string }).message).toBe(wording)

        // WHEN: the list tool is asked for the same page
        const refused = await mcpClient.callToolRaw('crm_contacts_list', args)

        // THEN: it is refused as invalid params, with the same wording, and lists nothing
        const error = mcpClient.expectJsonRpcError(refused, -32_602).error
        expect(error.message, JSON.stringify(args)).toBe(wording)
        expect(JSON.stringify(refused)).not.toContain('alice@example.com')
      }

      // AND (positive control): the edges of the range are answered
      const largest = await mcpClient.callTool('crm_contacts_list', { limit: 100, offset: 0 })
      const largestText = largest.content.map((part) => part.text ?? '').join('')
      expect(largestText).toContain('Carol')
      const smallest = await mcpClient.callTool('crm_contacts_list', { limit: 1, offset: 2 })
      const smallestText = smallest.content.map((part) => part.text ?? '').join('')
      expect(smallestText).toContain('Carol')
      expect(smallestText).not.toContain('Alice')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // The records API answers every database-side failure through one sanitiser:
  // a status and a fixed, client-safe sentence — never the driver's own text,
  // the constraint name, or the caller's value echoed back. A write tool is the
  // same write reached over another transport, so it owes the same answer.
  test(
    'APP-AI-MCP-TABLES-013: a write tool that fails in the database answers the records API sanitised message, never the driver text',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a subscribers table whose email is unique, and one subscriber
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'subscribers',
              fields: [
                { name: 'full_name', type: 'single-line-text' },
                { name: 'email', type: 'email', unique: true },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await executeQuery(
        "INSERT INTO subscribers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
      )

      // AND: the records API's answers to a duplicate email and to a malformed
      // record id — the wording to mirror. A malformed id names no record, so the
      // records API answers it 404, as it answers a key no record holds
      // (API-TABLES-RECORDS-DELETE-021).
      const restDuplicate = await request.post('/api/tables/subscribers/records', {
        data: { fields: { full_name: 'Ada again', email: 'ada@analytical.example' } },
      })
      expect(restDuplicate.status()).toBe(409)
      const duplicateMessage = ((await restDuplicate.json()) as { message: string }).message
      const restBadId = await request.patch('/api/tables/subscribers/records/x1-drop', {
        data: { fields: { full_name: 'Grace Hopper' } },
      })
      expect(restBadId.status()).toBe(404)
      const badIdMessage = ((await restBadId.json()) as { message: string }).message

      // WHEN: an MCP client creates a second subscriber with the same email,
      // then updates a record by a malformed id
      await mcpClient.connect('http', asApiKey(key.key))
      const duplicate = await mcpClient.callToolRaw('crm_subscribers_create', {
        full_name: 'Ada Byron',
        email: 'ada@analytical.example',
      })
      const badId = await mcpClient.callToolRaw('crm_subscribers_update', {
        id: 'x1-drop',
        full_name: 'Grace Hopper',
      })

      // THEN: each call fails with the records API's sanitised sentence
      expect(mcpClient.expectJsonRpcError(duplicate, -32_603).error.message).toBe(duplicateMessage)
      expect(mcpClient.expectJsonRpcError(badId, -32_603).error.message).toBe(badIdMessage)

      // AND: neither answer carries driver text or echoes the caller's id
      const wire = JSON.stringify([duplicate, badId])
      expect(wire).not.toMatch(/duplicate key|violates|constraint|SQLSTATE|subscribers_email/i)
      expect(wire).not.toContain('x1-drop')

      // AND: no second row was written
      const rows = await executeQuery('SELECT COUNT(*) AS n FROM subscribers')
      expect(Number(rows.rows[0]?.n)).toBe(1)
    }
  )

  test(
    'APP-AI-MCP-TABLES-014: a create tool rejects a value the field type rejects, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a subscribers table with an email field
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'subscribers',
              fields: [
                { name: 'full_name', type: 'single-line-text' },
                { name: 'email', type: 'email', unique: true },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // AND: the records API refuses a malformed email with 422 — the answer to mirror
      const rest = await request.post('/api/tables/subscribers/records', {
        data: { fields: { full_name: 'Charles Babbage', email: 'charles at difference engine' } },
      })
      expect(rest.status()).toBe(422)
      const restMessage = ((await rest.json()) as { message: string }).message

      // WHEN: an MCP client creates a subscriber with the same malformed email
      await mcpClient.connect('http', asApiKey(key.key))
      const refused = await mcpClient.callToolRaw('crm_subscribers_create', {
        full_name: 'Charles Babbage',
        email: 'charles at difference engine',
      })

      // THEN: the call is refused as invalid params, with the records API's sentence
      expect(mcpClient.expectJsonRpcError(refused, -32_602).error.message).toBe(restMessage)

      // AND: nothing was written
      const rows = await executeQuery('SELECT COUNT(*) AS n FROM subscribers')
      expect(Number(rows.rows[0]?.n)).toBe(0)

      // AND (positive control): a well-formed email is created
      await mcpClient.callTool('crm_subscribers_create', {
        full_name: 'Charles Babbage',
        email: 'charles@difference.example',
      })
      const after = await executeQuery('SELECT email FROM subscribers')
      expect(after.rows).toEqual([{ email: 'charles@difference.example' }])
    }
  )

  test(
    'APP-AI-MCP-TABLES-019: an update tool naming a formula, a rollup or an autonumber field, or clearing one with null, is refused as invalid params naming it, as the records API refuses it, and writes nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a billing desk exposed to the AI, with an autonumber, a formula and a rollup
      // WHEN: the update tools name a computed field, or clear one with null
      // THEN: each call is refused as invalid params naming it, and writes nothing
      await expectComputedFieldUpdateToBeRefused({
        startServerWithSchema,
        mcpClient,
        executeQuery,
        createAuthenticatedAdmin,
        createApiKey,
      })
    }
  )

  // DEC-770: an internal error is the one tool failure whose cause is Sovrium's. The operator's
  // AI reads the tool result, so the result is where it learns how to report it: by following the
  // `sovrium-report-issue` skill, never by being handed an issue address. The table is dropped
  // under the running app, so the failure is genuine; a duplicate is the control — the caller's
  // own conflict, which points at no report.
  test(
    'APP-AI-MCP-TABLES-018: a tool that meets an internal error tells the AI to follow the sovrium-report-issue skill and names the request, without an issue address or driver text',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a subscribers table with a unique email, and one subscriber
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'subscribers',
              fields: [
                { name: 'full_name', type: 'single-line-text' },
                { name: 'email', type: 'email', unique: true },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))
      await mcpClient.callTool('crm_subscribers_create', {
        full_name: 'Ada Lovelace',
        email: 'ada@analytical.example',
      })

      // WHEN: the caller creates a duplicate — their own conflict
      const duplicate = await mcpClient.callToolRaw('crm_subscribers_create', {
        full_name: 'Ada Byron',
        email: 'ada@analytical.example',
      })

      // THEN: refused, and no report is suggested for the caller's own mistake
      const conflict = mcpClient.expectJsonRpcError(duplicate, -32_603).error.message
      expect(conflict).not.toContain('sovrium-report-issue')

      // WHEN: the table is dropped under the running app, and the AI lists it
      await executeQuery('DROP TABLE subscribers CASCADE')
      const broken = await mcpClient.callToolRaw('crm_subscribers_list', {})

      // THEN: an internal error that names the skill to follow and the request
      const message = mcpClient.expectJsonRpcError(broken, -32_603).error.message
      expect(message).toContain('sovrium-report-issue')
      expect(message).toMatch(/request id[: ]+\S+/i)

      // AND: no address of the issue tracker, and nothing the database said
      const wire = JSON.stringify(broken)
      expect(wire).not.toContain('github.com')
      expect(wire).not.toMatch(/relation|does not exist|SQLSTATE|no such table/i)
    }
  )

  test(
    'APP-AI-MCP-TABLES-REGRESSION: end-to-end tables-as-tools workflow, every table its user may use',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      request,
      webhook,
    }) => {
      // SHARED SETUP: A multi-table CRM app with admin + member tokens, and no
      // AI-specific key anywhere.
      // - contacts: every account may use all five operations (covers -003, -012)
      // - payroll: admins only (covers -001)
      // - orders: members read and list only (covers -004)
      // - sales_pipeline: snake_case naming (-005)
      // - employees: salary for admins only (-007)
      // - tasks: create happy path (-010)
      // - team_contacts: list with paging (-011)
      test.setTimeout(120_000)

      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            contactsForEveryone,
            payrollForAdmins,
            ordersReadByMembers,
            {
              name: 'sales_pipeline',
              fields: [{ name: 'stage', type: 'single-line-text' }],
            },
            employeesWithSalary,
            {
              name: 'tasks',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'done', type: 'checkbox' },
              ],
            },
            {
              name: 'team_contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      await test.step('APP-AI-MCP-TABLES-001: a member sees every table she may read', async () => {
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const names = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(names).toEqual(expect.arrayContaining(['crm_contacts_list', 'crm_contacts_read']))
        expect(names.filter((name) => name.startsWith('crm_payroll_'))).toEqual([])
      })

      await test.step('APP-AI-MCP-TABLES-003: every operation admitted gives all five tools', async () => {
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const { tools } = await mcpClient.listTools()
        const tableTools = tools
          .filter((t) => t.name.startsWith('crm_contacts_'))
          .map((t) => t.name)
          .sort()
        expect(tableTools).toEqual([
          'crm_contacts_create',
          'crm_contacts_delete',
          'crm_contacts_list',
          'crm_contacts_read',
          'crm_contacts_update',
        ])
      })

      await test.step('APP-AI-MCP-TABLES-004: read-only permissions give only read and list', async () => {
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const { tools } = await mcpClient.listTools()
        const tableTools = tools
          .filter((t) => t.name.startsWith('crm_orders_'))
          .map((t) => t.name)
          .sort()
        expect(tableTools).toEqual(['crm_orders_list', 'crm_orders_read'])
        const refused = await mcpClient.callToolRaw('crm_orders_create', {
          data: { amount_cents: 4200, status: 'pending' },
        })
        expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
          'Tool not found: crm_orders_create'
        )
      })

      await test.step('APP-AI-MCP-TABLES-005: tool name follows {appName}_{tableName}_{operation} (snake_case)', async () => {
        // WHEN: tools/list is fetched
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: The tool name uses the exact app + table name with operation suffix
        expect(mcpClient.findTool(tools, 'crm_sales_pipeline_list')).toBeDefined()
      })

      await test.step('APP-AI-MCP-TABLES-007: the field rules decide what the tools read and write', async () => {
        await executeQuery(
          "INSERT INTO employees (id, name, salary) VALUES (1, 'Carol Petit', 80000)"
        )
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const listed = answerText(await mcpClient.callTool('crm_employees_list', { limit: 10 }))
        expect(listed).toContain('Carol Petit')
        expect(listed).not.toContain('80000')
        const mcp = await mcpClient.callToolRaw('crm_employees_create', {
          data: { name: 'Dan Moreau', salary: 1 },
        })
        expect(mcpClient.expectJsonRpcError(mcp, -32_603).error.message).toBe('Resource not found')
      })

      await test.step('APP-AI-MCP-TABLES-010: tools/call create inserts a record and returns the created row', async () => {
        // WHEN: An MCP client calls the create tool on tasks
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_tasks_create', {
          title: 'Write the spec',
          done: false,
        })
        // THEN: The result contains the inserted row's values
        expect(result.isError).not.toBe(true)
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('Write the spec')
      })

      await test.step('APP-AI-MCP-TABLES-011: tools/call list returns one page of records, sized by limit and started at offset', async () => {
        // GIVEN: Seed three rows in team_contacts
        await executeQuery(
          "INSERT INTO team_contacts (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', 'bob@example.com'), ('Carol', 'carol@example.com')"
        )
        // WHEN: List the first page of 2 records
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_team_contacts_list', {
          limit: 2,
          offset: 0,
        })
        // THEN: Exactly the first 2 records
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('Alice')
        expect(text).toContain('Bob')
        expect(text).not.toContain('Carol') // pagination respected
      })

      // Same server and team_contacts rows as -011.
      await test.step('APP-AI-MCP-TABLES-021: the list tool refuses a limit outside 1 to 100 and a negative offset as invalid params, with the records API wording, as the records API refuses them', async () => {
        await mcpClient.connect('http', asApiKey(adminKey.key))
        for (const [args, wording] of [
          [{ limit: 0 }, 'Invalid limit: 0. Must be an integer between 1 and 100.'],
          [{ limit: 101 }, 'Invalid limit: 101. Must be an integer between 1 and 100.'],
          [{ limit: 2.5 }, 'Invalid limit: 2.5. Must be an integer between 1 and 100.'],
          [{ offset: -1 }, 'Invalid offset: -1. Must be an integer of 0 or greater.'],
        ] as const) {
          // AND: the records API refuses that page with 400 and this wording
          const query = new URLSearchParams(
            Object.entries(args).map(([name, value]) => [name, String(value)])
          )
          const rest = await request.get(`/api/tables/team_contacts/records?${query.toString()}`)
          expect(rest.status(), JSON.stringify(args)).toBe(400)
          expect(((await rest.json()) as { message?: string }).message).toBe(wording)
          // THEN: the list tool refuses it as invalid params, in the same words
          const refused = await mcpClient.callToolRaw('crm_team_contacts_list', args)
          const error = mcpClient.expectJsonRpcError(refused, -32_602).error
          expect(error.message, JSON.stringify(args)).toBe(wording)
          expect(JSON.stringify(refused)).not.toContain('alice@example.com')
        }
        // AND (control): the edges of the range are answered
        const smallest = await mcpClient.callTool('crm_team_contacts_list', { limit: 1, offset: 2 })
        const smallestText = smallest.content.map((part) => part.text ?? '').join('')
        expect(smallestText).toContain('Carol')
        expect(smallestText).not.toContain('Alice')
      })

      await test.step('APP-AI-MCP-TABLES-012: tools/call delete performs soft-delete (sets deleted_at)', async () => {
        // GIVEN: A contacts row to soft-delete
        const inserted = (await executeQuery(
          "INSERT INTO contacts (name, email) VALUES ('Dave', 'dave@example.com') RETURNING id"
        )) as unknown as { id: number | string }
        // WHEN: An MCP client calls the delete tool
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_contacts_delete', { id: inserted.id })
        expect(result.isError).not.toBe(true)
        // THEN: The row remains but deleted_at is set (soft-delete)
        const after = (await executeQuery('SELECT id, deleted_at FROM contacts WHERE id = $1', [
          inserted.id,
        ])) as unknown as { id: number | string; deleted_at: string | null }
        expect(after.deleted_at).not.toBeNull()
      })

      await test.step('APP-AI-MCP-TABLES-002: a config still declaring aiAccess on a table is refused, naming the key as removed', async () => {
        const legacy = { ...contactsForEveryone, aiAccess: true }
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH, tables: [legacy] },
            { env: { MCP_ENABLED: 'true' } }
          )
        ).rejects.toThrow(/aiAccess[\s\S]*removed|removed[\s\S]*aiAccess/i)
      })

      // ── Story 2: APP-AI-MCP-TABLES-REGRESSION-2
      {
        await test.step('APP-AI-MCP-TABLES-REGRESSION-2: a failing write tool answers as the records API does', async () => {
          await startServerWithSchema(
            {
              name: 'crm',
              auth: MCP_AUTH,
              tables: [
                {
                  name: 'subscribers',
                  fields: [
                    { name: 'full_name', type: 'single-line-text' },
                    { name: 'email', type: 'email', unique: true },
                  ],
                },
              ],
            },
            { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
          )
          await createAuthenticatedAdmin()
          const key = await createApiKey({ name: 'mcp-admin' })
          await executeQuery(
            "INSERT INTO subscribers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
          )
          await mcpClient.connect('http', asApiKey(key.key))
        })

        await test.step('APP-AI-MCP-TABLES-013: a write tool that fails in the database answers the records API sanitised message, never the driver text', async () => {
          const restDuplicate = await request.post('/api/tables/subscribers/records', {
            data: { fields: { full_name: 'Ada again', email: 'ada@analytical.example' } },
          })
          const duplicateMessage = ((await restDuplicate.json()) as { message: string }).message
          const restBadId = await request.patch('/api/tables/subscribers/records/x1-drop', {
            data: { fields: { full_name: 'Grace Hopper' } },
          })
          const badIdMessage = ((await restBadId.json()) as { message: string }).message
          const duplicate = await mcpClient.callToolRaw('crm_subscribers_create', {
            full_name: 'Ada Byron',
            email: 'ada@analytical.example',
          })
          const badId = await mcpClient.callToolRaw('crm_subscribers_update', {
            id: 'x1-drop',
            full_name: 'Grace Hopper',
          })
          expect(mcpClient.expectJsonRpcError(duplicate, -32_603).error.message).toBe(
            duplicateMessage
          )
          expect(mcpClient.expectJsonRpcError(badId, -32_603).error.message).toBe(badIdMessage)
          const wire = JSON.stringify([duplicate, badId])
          expect(wire).not.toMatch(/duplicate key|violates|constraint|SQLSTATE|subscribers_email/i)
          expect(wire).not.toContain('x1-drop')
        })

        await test.step('APP-AI-MCP-TABLES-014: a create tool rejects a value the field type rejects, as the records API does', async () => {
          const rest = await request.post('/api/tables/subscribers/records', {
            data: {
              fields: { full_name: 'Charles Babbage', email: 'charles at difference engine' },
            },
          })
          const restMessage = ((await rest.json()) as { message: string }).message
          const refused = await mcpClient.callToolRaw('crm_subscribers_create', {
            full_name: 'Charles Babbage',
            email: 'charles at difference engine',
          })
          expect(mcpClient.expectJsonRpcError(refused, -32_602).error.message).toBe(restMessage)
          const rows = await executeQuery(
            "SELECT COUNT(*) AS n FROM subscribers WHERE full_name = 'Charles Babbage'"
          )
          expect(Number(rows.rows[0]?.n)).toBe(0)
        })

        // Last of this story: it drops the table under the running app.
        await test.step('APP-AI-MCP-TABLES-018: a tool that meets an internal error tells the AI to follow the sovrium-report-issue skill and names the request, without an issue address or driver text', async () => {
          const duplicate = await mcpClient.callToolRaw('crm_subscribers_create', {
            full_name: 'Ada Byron',
            email: 'ada@analytical.example',
          })
          expect(mcpClient.expectJsonRpcError(duplicate, -32_603).error.message).not.toContain(
            'sovrium-report-issue'
          )
          await executeQuery('DROP TABLE subscribers CASCADE')
          const broken = await mcpClient.callToolRaw('crm_subscribers_list', {})
          const message = mcpClient.expectJsonRpcError(broken, -32_603).error.message
          expect(message).toContain('sovrium-report-issue')
          expect(message).toMatch(/request id[: ]+\S+/i)
          const wire = JSON.stringify(broken)
          expect(wire).not.toContain('github.com')
          expect(wire).not.toMatch(/relation|does not exist|SQLSTATE|no such table/i)
        })
      }

      // ── Story 3: APP-AI-MCP-TABLES-REGRESSION-3
      {
        await test.step('APP-AI-MCP-TABLES-REGRESSION-3: developer exposes a table named with a space to an MCP client — APP-AI-MCP-TABLES-015: a spaced table name becomes an underscore in its tool names', async () => {
          await expectSpacedTableToolsToBeNamedForMcp({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            mcpClient,
            createAuthenticatedAdmin,
            createApiKey,
          })
        })
      }

      // ── Story 4: APP-AI-MCP-TABLES-REGRESSION-4
      {
        await test.step('APP-AI-MCP-TABLES-REGRESSION-4: an MCP read never answers with a trashed row — APP-AI-MCP-TABLES-016: a trashed row leaves the list and read tools', async () => {
          await expectTrashedRowToLeaveTheMcpReadTools({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            mcpClient,
            createAuthenticatedAdmin,
            createApiKey,
          })
        })
      }

      // ── Story 5: APP-AI-MCP-TABLES-REGRESSION-5
      {
        await test.step('APP-AI-MCP-TABLES-REGRESSION-5: an MCP update fires what a records-API update fires — APP-AI-MCP-TABLES-017: the update webhook and the record-update automation fire', async () => {
          await expectMcpUpdateToFireItsSideEffects({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            mcpClient,
            request,
            webhook,
            createAuthenticatedAdmin,
            createApiKey,
          })
        })
      }

      // ── Story 6: APP-AI-MCP-TABLES-019
      {
        await test.step('APP-AI-MCP-TABLES-019: an update tool naming a formula, a rollup or an autonumber field, or clearing one with null, is refused as invalid params naming it, as the records API refuses it, and writes nothing', async () => {
          await expectComputedFieldUpdateToBeRefused({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            mcpClient,
            executeQuery,
            createAuthenticatedAdmin,
            createApiKey,
          })
        })
      }

      // ── Story 7: APP-AI-MCP-TABLES-020
      {
        await test.step('APP-AI-MCP-TABLES-020: the create and update tools clean a rich-text field and check a url field as the records API does, refusing an address that is not a web address as invalid params and writing nothing', async () => {
          await expectMcpWritesToKeepRecordValueRules({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            mcpClient,
            executeQuery,
            createAuthenticatedAdmin,
            createApiKey,
          })
        })
      }

      // ── Story 8: APP-AI-MCP-TABLES-022
      {
        await test.step('APP-AI-MCP-TABLES-022: a delete tool blocked by a restrict link is answered as an error carrying the records API sentence, never as a success, and the row stays', async () => {
          await startServerWithSchema(RESTRICTED_SHOP_APP, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          await executeQuery([
            "INSERT INTO customers (name) VALUES ('Alice Moreau'), ('Bruno Lefevre')",
            'INSERT INTO orders (total, customer_id) VALUES (89.90, 1)',
          ])
          await createAuthenticatedAdmin({ email: 'ines@shop.example' })
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          const rest = await request.delete('/api/tables/customers/records/1')
          expect(rest.status()).toBe(400)
          const restBody = (await rest.json()) as { message?: string }
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const blocked = await mcpClient.callToolRaw('shop_customers_delete', { id: 1 })
          const refusal = mcpClient.expectJsonRpcError(blocked, -32_603)
          expect(refusal.error.message).toBe(restBody.message)
          expect(refusal.error.data).toEqual({ code: 'CONFLICT' })
          const alice = await executeQuery('SELECT deleted_at FROM customers WHERE id = 1')
          expect(alice.rows).toEqual([{ deleted_at: null }])
          const deleted = await mcpClient.callTool('shop_customers_delete', { id: 2 })
          expect(deleted.isError).not.toBe(true)
        })
      }
    }
  )

  test(
    'APP-AI-MCP-TABLES-015: a table named with a space is exposed as tools with an underscore in its place',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a table named `Open Deals`, with MCP on
      // WHEN: a client lists the tools and calls two of them
      // THEN: the tools are `crm_Open_Deals_create` and `crm_Open_Deals_list`,
      //       every tool name keeps to the MCP name rule, and both calls work
      await expectSpacedTableToolsToBeNamedForMcp({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })
    }
  )
})

/**
 * Update an invoice and its client through the MCP update tools naming a
 * computed field, then assert each call is refused as invalid params with the
 * records API's sentence and writes nothing (`APP-AI-MCP-TABLES-019`).
 */
const expectComputedFieldUpdateToBeRefused = async ({
  startServerWithSchema,
  mcpClient,
  executeQuery,
  createAuthenticatedAdmin,
  createApiKey,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
>): Promise<void> => {
  // GIVEN: a billing desk exposed to the AI, with an autonumber invoice
  // number and a formula total on the invoice, and a rollup of what the
  // client owes; Northwind Traders owing on one invoice of 100
  await startServerWithSchema(
    {
      name: 'crm',
      auth: MCP_AUTH,
      tables: [
        {
          name: 'clients',
          fields: [
            { name: 'name', type: 'single-line-text' },
            {
              name: 'invoices',
              type: 'relationship',
              relatedTable: 'invoices',
              relationType: 'one-to-many',
              foreignKey: 'client_id',
            },
            {
              name: 'outstanding',
              type: 'rollup',
              relationshipField: 'invoices',
              relatedField: 'amount',
              aggregation: 'sum',
            },
          ],
        },
        {
          name: 'invoices',
          fields: [
            { name: 'invoice_number', type: 'autonumber' },
            { name: 'note', type: 'single-line-text' },
            { name: 'amount', type: 'integer' },
            {
              name: 'amount_with_tax',
              type: 'formula',
              formula: 'amount * 1.2',
              resultType: 'decimal',
            },
            {
              name: 'client_id',
              type: 'relationship',
              relatedTable: 'clients',
              relationType: 'many-to-one',
            },
          ],
        },
      ],
    },
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin()
  const key = await createApiKey({ name: 'mcp-admin' })
  await executeQuery([
    "INSERT INTO clients (id, name) VALUES (1, 'Northwind Traders')",
    "INSERT INTO invoices (id, note, amount, client_id) VALUES (1, 'Net 30', 100, 1)",
  ])
  /** The invoice and its client as stored, numbers read as numbers. */
  const stored = async () => {
    const invoice = await executeQuery(
      'SELECT note, amount, invoice_number, amount_with_tax FROM invoices WHERE id = 1'
    )
    const client = await executeQuery('SELECT name, outstanding FROM clients WHERE id = 1')
    const i = invoice.rows[0]!
    const c = client.rows[0]!
    return {
      note: i.note,
      amount: Number(i.amount),
      invoice_number: Number(i.invoice_number),
      amount_with_tax: Number(i.amount_with_tax),
      name: c.name,
      outstanding: Number(c.outstanding),
    }
  }
  const before = await stored()
  expect(before).toEqual({
    note: 'Net 30',
    amount: 100,
    invoice_number: 1,
    amount_with_tax: 120,
    name: 'Northwind Traders',
    outstanding: 100,
  })

  // WHEN: the AI updates a record with an ordinary edit and a computed
  // field — a value of each kind, and a null clearing one
  await mcpClient.connect('http', asApiKey(key.key))
  const calls = [
    { tool: 'crm_invoices_update', args: { note: 'Paid', invoice_number: 4200 } },
    { tool: 'crm_clients_update', args: { name: 'Northwind Ltd', outstanding: 0 } },
    { tool: 'crm_clients_update', args: { name: 'Northwind Ltd', outstanding: null } },
    { tool: 'crm_invoices_update', args: { note: 'Paid', amount_with_tax: 0 } },
  ]
  for (const call of calls) {
    const field = Object.keys(call.args)[1]!
    const refused = await mcpClient.callToolRaw(call.tool, { id: '1', ...call.args })

    // THEN: refused as invalid params, with the records API's sentence
    expect(mcpClient.expectJsonRpcError(refused, -32_602).error.message).toBe(
      `Cannot write to readonly field '${field}'`
    )

    // AND: nothing the call carried was written
    expect(await stored()).toEqual(before)
  }

  // AND (positive control): the same edit without the computed field is applied
  await mcpClient.callTool('crm_invoices_update', { id: '1', note: 'Paid', amount: 150 })
  expect(await stored()).toMatchObject({ note: 'Paid', amount: 150, amount_with_tax: 180 })
}

/**
 * Move a contact to the trash through the MCP delete tool, then assert the
 * list tool omits it and the read tool answers it as missing
 * (`APP-AI-MCP-TABLES-016`).
 */
const expectTrashedRowToLeaveTheMcpReadTools = async ({
  startServerWithSchema,
  executeQuery,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
>): Promise<void> => {
  // GIVEN: a contacts table whose list, read and delete tools are exposed, with two contacts
  await startServerWithSchema(
    {
      name: 'crm',
      auth: MCP_AUTH,
      tables: [
        {
          name: 'contacts',
          fields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'email', type: 'email' },
          ],
        },
      ],
    },
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin()
  const key = await createApiKey({ name: 'mcp-admin' })
  await executeQuery(
    "INSERT INTO contacts (id, name, email) VALUES (1, 'Erin Keller', 'erin@example.com'), (2, 'Hugo Lambert', 'hugo@example.com')"
  )
  await mcpClient.connect('http', asApiKey(key.key))

  // WHEN: the client moves Hugo to the trash
  const deleted = await mcpClient.callTool('crm_contacts_delete', { id: 2 })
  expect(deleted.isError).not.toBe(true)
  const stamped = (await executeQuery('SELECT deleted_at FROM contacts WHERE id = 2')).rows
  expect(stamped[0]?.['deleted_at']).not.toBeNull()

  // THEN (control): the list tool still answers Erin
  const listed = await mcpClient.callTool('crm_contacts_list', { limit: 10 })
  const listText = listed.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
  expect(listText).toContain('Erin Keller')

  // AND: it omits the trashed contact
  expect(listText).not.toContain('Hugo Lambert')

  // AND: the read tool answers the trashed contact as missing, as the records API does
  const read = await mcpClient.callToolRaw('crm_contacts_read', { id: 2 })
  expect(mcpClient.expectJsonRpcError(read, -32_603).error.message).toBe('Resource not found')
  expect(JSON.stringify(read)).not.toContain('Hugo Lambert')
}

test.describe('US-AI-MCP-SERVER-TABLES: an MCP read never answers with a trashed row', () => {
  test(
    'APP-AI-MCP-TABLES-016: after an MCP delete moves a row to the trash, the list tool omits it and the read tool answers it as missing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: two contacts exposed to an MCP client
      // WHEN: the client moves one to the trash
      // THEN: the list tool omits it and the read tool answers it as missing
      await expectTrashedRowToLeaveTheMcpReadTools({
        startServerWithSchema,
        executeQuery,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })
    }
  )
})

// An MCP update tool is the same write as a records-API PATCH reached over
// another transport, so it owes the same side effects: the table's `update`
// webhooks and the automations triggered by a record update.
const expectMcpUpdateToFireItsSideEffects = async ({
  startServerWithSchema,
  mcpClient,
  request,
  webhook,
  createAuthenticatedAdmin,
  createApiKey,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'request'
  | 'webhook'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
>): Promise<void> => {
  // GIVEN: a deals table that notifies a CRM receiver on every update and
  // logs each stage change in deal_events through a record-update automation
  await startServerWithSchema(
    {
      name: 'crm',
      auth: MCP_AUTH,
      tables: [
        {
          id: 1,
          name: 'deals',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'stage', type: 'single-line-text' },
          ],
          webhooks: [
            {
              name: 'notify-crm',
              url: webhook.getEndpointUrl(),
              events: ['update'],
              enabled: true,
            },
          ],
        },
        {
          id: 2,
          name: 'deal_events',
          fields: [
            { id: 1, name: 'deal', type: 'single-line-text' },
            { id: 2, name: 'from_stage', type: 'single-line-text' },
            { id: 3, name: 'to_stage', type: 'single-line-text' },
          ],
        },
      ],
      automations: [
        {
          name: 'log-stage-change',
          trigger: { type: 'record', table: 'deals', events: ['update'] },
          actions: [
            {
              name: 'logEvent',
              type: 'record',
              operator: 'create',
              props: {
                table: 'deal_events',
                data: {
                  deal: '{{trigger.data.record.title}}',
                  from_stage: '{{trigger.data.previousRecord.stage}}',
                  to_stage: '{{trigger.data.record.stage}}',
                },
              },
            },
          ],
        },
      ],
    },
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin({ email: 'nadia@crm.example' })
  const key = await createApiKey({ name: 'mcp-sales-assistant' })
  const created = await request.post('/api/tables/deals/records', {
    data: { fields: { title: 'Acme renewal', stage: 'proposal' } },
  })
  expect(created.status()).toBe(201)
  const dealId = ((await created.json()) as { id: number | string }).id

  const eventsFor = async (toStage: string) => {
    const response = await request.get('/api/tables/deal_events/records')
    const body = (await response.json()) as {
      records: readonly { fields: Record<string, unknown> }[]
    }
    return body.records.filter((r) => r.fields['to_stage'] === toStage)
  }

  // POSITIVE CONTROL: a records-API update fires both — so a missing effect
  // below is the MCP path, not the webhook or the automation configuration
  const patched = await request.patch(`/api/tables/deals/records/${dealId}`, {
    data: { fields: { stage: 'negotiation' } },
  })
  expect(patched.status()).toBe(200)
  await webhook.waitForWebhook((p) => p.rawBody.includes('negotiation'))
  await expect.poll(async () => (await eventsFor('negotiation')).length).toBe(1)

  // WHEN: an MCP client moves the same deal to the next stage
  await mcpClient.connect('http', asApiKey(key.key))
  await mcpClient.callTool('crm_deals_update', { id: dealId, stage: 'won' })

  // THEN: the update webhook reaches the receiver for that change
  const delivered = await webhook.waitForWebhook((p) => p.rawBody.includes('won'))
  expect(delivered.rawBody).toContain('Acme renewal')

  // AND: the record-update automation ran and logged the change from the
  // stage it left to the one it reached
  await expect
    .poll(async () => (await eventsFor('won')).map((r) => r.fields))
    .toEqual([
      expect.objectContaining({
        deal: 'Acme renewal',
        from_stage: 'negotiation',
        to_stage: 'won',
      }),
    ])
}

test.describe('US-AI-MCP-SERVER-TABLES: an MCP update fires what a records-API update fires', () => {
  test(
    'APP-AI-MCP-TABLES-017: an MCP update fires the table update webhook and the record-update automation, as a records-API update does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      webhook,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a deals table with an update webhook and a record-update automation
      // WHEN: an MCP client updates a deal
      // THEN: the webhook and the automation fire, as for a records-API update
      await expectMcpUpdateToFireItsSideEffects({
        startServerWithSchema,
        mcpClient,
        request,
        webhook,
        createAuthenticatedAdmin,
        createApiKey,
      })
    }
  )
})

test.describe('US-AI-MCP-SERVER-TABLES: an MCP write keeps the records API’s value rules', () => {
  test(
    'APP-AI-MCP-TABLES-020: the create and update tools clean a rich-text field and check a url field as the records API does, refusing an address that is not a web address as invalid params and writing nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: a newsroom whose assistant writes articles over MCP with an admin key
      // WHEN: the create and update tools send markup and non-web source addresses
      // THEN: markup is cleaned as the records API cleans it, and a non-web address is refused as invalid params
      await expectMcpWritesToKeepRecordValueRules({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      })
    }
  )
})

/** The script link's body once stored: the address dropped, the link's `rel` added. */
const CLEANED_TIMETABLE_BODY = '<p>See the <a rel="noopener noreferrer nofollow">timetable</a>.</p>'

/**
 * Draft and edit an article through the MCP create and update tools, then
 * assert a rich-text body is stored cleaned and a script or inline-data
 * address is refused as invalid params with the records API's sentence, and
 * writes nothing (`APP-AI-MCP-TABLES-020`).
 */
const expectMcpWritesToKeepRecordValueRules = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
>): Promise<void> => {
  // GIVEN: a newsroom whose assistant drafts articles over MCP with an admin key
  await startServerWithSchema(
    {
      name: 'newsroom',
      auth: MCP_AUTH,
      tables: [
        {
          id: 1,
          name: 'articles',
          fields: [
            { id: 1, name: 'headline', type: 'single-line-text' },
            { id: 2, name: 'body', type: 'rich-text' },
            { id: 3, name: 'source', type: 'url' },
          ],
        },
      ],
    },
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@newsroom.example' })
  const key = await createApiKey({ name: 'newsroom-assistant' })
  await mcpClient.connect('http', asApiKey(key.key))
  const stored = async () =>
    (await executeQuery('SELECT id, body, source FROM articles ORDER BY id')).rows as {
      id: number | string
      body: string | null
      source: string | null
    }[]

  // WHEN: the assistant drafts an article whose body carries a script and a handler
  const created = await mcpClient.callTool('newsroom_articles_create', {
    headline: 'Harbour reopens',
    body: '<p>Harbour <strong>reopens</strong>.</p><script>window.__mcp = 1</script><p onclick="window.__mcp = 2">Read more</p>',
    source: 'https://port.example/notice',
  })

  // THEN: the article is stored with its body cleaned
  expect(created.isError).not.toBe(true)
  const [article] = await stored()
  expect(article?.body).toBe('<p>Harbour <strong>reopens</strong>.</p><p>Read more</p>')

  // WHEN: the assistant updates the body with a script link
  await mcpClient.callTool('newsroom_articles_update', {
    id: article?.id,
    body: '<p>See the <a href="javascript:alert(1)">timetable</a>.</p>',
  })

  // THEN: the update is stored cleaned too
  expect((await stored())[0]?.body).toBe(CLEANED_TIMETABLE_BODY)

  // WHEN: the assistant cites a script address, on create and on update
  const refusedCreate = await mcpClient.callToolRaw('newsroom_articles_create', {
    headline: 'Night ferry',
    source: 'javascript:alert(1)',
  })
  const refusedUpdate = await mcpClient.callToolRaw('newsroom_articles_update', {
    id: article?.id,
    source: 'data:text/html,<p>Notice</p>',
  })

  // THEN: both are refused as invalid params with the url field's message
  for (const refused of [refusedCreate, refusedUpdate]) {
    expect(mcpClient.expectJsonRpcError(refused, -32_602).error.message).toBe(
      "Invalid URL format for field 'source'"
    )
  }

  // AND: nothing was written by either
  expect(await stored()).toEqual([
    {
      id: article?.id,
      body: CLEANED_TIMETABLE_BODY,
      source: 'https://port.example/notice',
    },
  ])
}

/** A shop whose customers cannot be deleted while they still have orders. */
const RESTRICTED_SHOP_APP = {
  name: 'shop',
  auth: MCP_AUTH,
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'total', type: 'decimal' as const },
        {
          id: 2,
          name: 'customer_id',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
          onDelete: 'restrict' as const,
        },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
}

test.describe('US-AI-MCP-SERVER-TABLES: a delete the records API refuses is refused over MCP', () => {
  // The records API refuses to delete a row other rows still point at through a `restrict` link:
  // 400 CONFLICT, with a sentence that says why. The delete tool answers an error in the records
  // API's words, never a SUCCESS holding `success: false`, which an AI client can read as
  // "deleted" (DEC-1714).
  test(
    'APP-AI-MCP-TABLES-022: a delete tool blocked by a restrict link is answered as an error carrying the records API sentence, never as a success, and the row stays',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: two customers, one of them with an order, and an admin's key
      await startServerWithSchema(RESTRICTED_SHOP_APP, { env: { MCP_ENABLED: 'true' } })
      await executeQuery([
        "INSERT INTO customers (name) VALUES ('Alice Moreau'), ('Bruno Lefevre')",
        'INSERT INTO orders (total, customer_id) VALUES (89.90, 1)',
      ])
      await createAuthenticatedAdmin({ email: 'ines@shop.example' })
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // AND (control): the records API refuses to delete Alice, and says why
      const rest = await request.delete('/api/tables/customers/records/1')
      expect(rest.status()).toBe(400)
      const restBody = (await rest.json()) as { message?: string; code?: string }
      expect(restBody.code).toBe('CONFLICT')

      // WHEN: the admin deletes Alice through the delete tool
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const blocked = await mcpClient.callToolRaw('shop_customers_delete', { id: 1 })

      // THEN: the answer is a JSON-RPC error carrying the records API's sentence
      const refusal = mcpClient.expectJsonRpcError(blocked, -32_603)
      expect(refusal.error.message).toBe(restBody.message)
      expect(refusal.error.message).toBe(
        'Cannot delete record: child records exist and onDelete is set to restrict'
      )
      expect(refusal.error.data).toEqual({ code: 'CONFLICT' })

      // AND: Alice is still on file, and her order still points at her
      const alice = await executeQuery('SELECT name, deleted_at FROM customers WHERE id = 1')
      expect(alice.rows).toEqual([{ name: 'Alice Moreau', deleted_at: null }])
      const order = await executeQuery('SELECT customer_id FROM orders')
      expect(order.rows.map((row) => Number(row.customer_id))).toEqual([1])

      // AND (positive control): Bruno, who has no order, is deleted with a success
      const deleted = await mcpClient.callTool('shop_customers_delete', { id: 2 })
      expect(deleted.isError).not.toBe(true)
      const bruno = await executeQuery('SELECT deleted_at FROM customers WHERE id = 2')
      expect(bruno.rows[0]?.deleted_at).not.toBeNull()
    }
  )
})
