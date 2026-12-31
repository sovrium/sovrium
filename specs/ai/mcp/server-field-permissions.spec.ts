/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Field-Level Permissions over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-field-permissions.md
 *
 * A table tool reads and writes exactly the fields its caller's role may, through
 * the field rules the records API applies (`permissions.fields`). No AI-specific
 * key narrows or widens them: an admin's AI reaches the admin's fields, a
 * member's AI never sees what the member may not.
 */

/**
 * A customer file whose identity number and birth date only admins read and
 * write. Every signed-in account may read and file customers.
 */
const customersTable = {
  name: 'customers',
  fields: [
    { name: 'name', type: 'single-line-text' as const },
    { name: 'email', type: 'email' as const },
    { name: 'ssn', type: 'single-line-text' as const },
    { name: 'dob', type: 'date' as const },
    { name: 'notes', type: 'long-text' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
    fields: [
      { field: 'ssn', read: ['admin'], write: ['admin'] },
      { field: 'dob', read: ['admin'], write: ['admin'] },
    ],
  },
}

/** A CRM holding the customer file, with MCP on and no AI-specific key. */
const customersApp = { name: 'crm', auth: MCP_AUTH, tables: [customersTable] }

/** Alice's row, filed directly so both roles read the same record. */
const INSERT_ALICE =
  "INSERT INTO customers (name, email, ssn, dob, notes) VALUES ('Alice Martin', 'alice@example.com', '000-22-3333', '1990-01-01', 'Prefers email')"

/** The JSON a tool call returns in its text blocks. */
const toolText = (result: { content: readonly { type: string; text?: string }[] }): string =>
  result.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('')

test.describe('US-AI-MCP-SERVER-FIELD-PERMISSIONS: An AI reads and writes exactly the fields its user may', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-FIELDS-003: with no AI-specific key, an admin’s list and read tools return the fields the field rules let admins read',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a customer file whose ssn and dob only admins read, no table
      // carrying an AI-specific key, and Alice on file
      await startServerWithSchema(customersApp, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(INSERT_ALICE)
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin's AI lists the customers, then reads Alice
      const listed = toolText(await mcpClient.callTool('crm_customers_list', { limit: 10 }))
      const read = toolText(await mcpClient.callTool('crm_customers_read', { id: 1 }))

      // THEN: both answers carry ssn and dob beside every other field
      for (const answer of [listed, read]) {
        expect(answer).toContain('Alice Martin')
        expect(answer).toContain('alice@example.com')
        expect(answer).toContain('Prefers email')
        expect(answer).toContain('000-22-3333')
        expect(answer).toContain('1990-01-01')
      }
    }
  )

  test(
    'APP-AI-MCP-FIELDS-004: with no AI-specific key, an admin’s create naming an admin-only field is written, and a member’s is answered Resource not found and writes nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the customer file, whose ssn only admins write, an admin and a member
      await startServerWithSchema(customersApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: the admin's AI files Bob with his identity number
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const filed = await mcpClient.callToolRaw('crm_customers_create', {
        data: { name: 'Bob Lefebvre', email: 'bob@example.com', ssn: '999-88-7777' },
      })

      // THEN: Bob is on file with his identity number
      expect('error' in filed).toBe(false)
      const bob = await executeQuery("SELECT ssn FROM customers WHERE name = 'Bob Lefebvre'")
      expect(bob.rows[0]?.['ssn']).toBe('999-88-7777')

      // WHEN: the member's AI files Chloe with an identity number she may not write
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const refused = await mcpClient.callToolRaw('crm_customers_create', {
        data: { name: 'Chloe Dubois', email: 'chloe@example.com', ssn: '000-55-6666' },
      })

      // THEN: she is answered as the records API answers her, and nothing is written
      expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
        'Resource not found'
      )
      const chloe = await executeQuery(
        "SELECT COUNT(*) AS n FROM customers WHERE name = 'Chloe Dubois'"
      )
      expect(Number(chloe.rows[0]?.['n'])).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-FIELDS-006: a member’s list and read tools return records without the fields the field rules keep from members, and with every field she may read',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the customer file with Alice on file, and a member
      await startServerWithSchema(customersApp, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(INSERT_ALICE)
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(memberKey.key))

      // WHEN: the member's AI lists the customers, then reads Alice
      const listed = toolText(await mcpClient.callTool('crm_customers_list', { limit: 10 }))
      const read = toolText(await mcpClient.callTool('crm_customers_read', { id: 1 }))

      // THEN: both carry what she may read, and neither ssn nor dob
      for (const answer of [listed, read]) {
        expect(answer).toContain('Alice Martin')
        expect(answer).toContain('alice@example.com')
        expect(answer).toContain('Prefers email')
        expect(answer).not.toContain('000-22-3333')
        expect(answer).not.toContain('1990-01-01')
        expect(answer).not.toContain('ssn')
        expect(answer).not.toContain('dob')
      }
    }
  )

  test(
    'APP-AI-MCP-FIELDS-008: the table tools advertise no field names, so a create or update naming a field the table does not declare is answered to a member exactly as one naming a field she may not write, and an admin who reads every field is told which field it does not declare',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: an employee register whose salary only admins read and write,
      // its create and update tools advertising no field names
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'employees',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'salary', type: 'number' },
              ],
              permissions: {
                read: 'authenticated',
                create: 'authenticated',
                update: 'authenticated',
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await executeQuery("INSERT INTO employees (id, name, salary) VALUES (7, 'Carol', 80000)")
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(memberKey.key))

      // AND (control): the member may file an employee by name
      const filed = await mcpClient.callToolRaw('crm_employees_create', { data: { name: 'Dana' } })
      expect('error' in filed).toBe(false)

      // WHEN: she files one with the salary she may not write, then one with a
      // bonus the table does not declare
      const hidden = await mcpClient.callToolRaw('crm_employees_create', {
        data: { name: 'Eli', salary: 1 },
      })
      const undeclared = await mcpClient.callToolRaw('crm_employees_create', {
        data: { name: 'Eli', bonus: 1 },
      })

      // THEN: the two errors are the same
      const hiddenError = mcpClient.expectJsonRpcError(hidden, -32_603)
      expect(mcpClient.expectJsonRpcError(undeclared, -32_603).error).toEqual(hiddenError.error)

      // WHEN/THEN: an update of Carol answers the two alike
      const updateHidden = await mcpClient.callToolRaw('crm_employees_update', {
        id: '7',
        data: { salary: 1 },
      })
      const updateUndeclared = await mcpClient.callToolRaw('crm_employees_update', {
        id: '7',
        data: { bonus: 1 },
      })
      const updateHiddenError = mcpClient.expectJsonRpcError(updateHidden, -32_603)
      expect(mcpClient.expectJsonRpcError(updateUndeclared, -32_603).error).toEqual(
        updateHiddenError.error
      )

      // WHEN: the admin, who reads every field, files one with the bonus
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const told = await mcpClient.callToolRaw('crm_employees_create', {
        data: { name: 'Eli', bonus: 1 },
      })

      // THEN: she is told which field the table does not declare
      const toldError = mcpClient.expectJsonRpcError(told, -32_602)
      expect(toldError.error.message).toContain("Field 'bonus' is not declared on this table")

      // AND: no Eli was filed, and Carol's salary is unchanged
      const eli = await executeQuery("SELECT COUNT(*) AS n FROM employees WHERE name = 'Eli'")
      expect(Number(eli.rows[0]?.['n'])).toBe(0)
      const carol = await executeQuery('SELECT salary FROM employees WHERE id = 7')
      expect(Number(carol.rows[0]?.['salary'])).toBe(80_000)
    }
  )

  test(
    'APP-AI-MCP-FIELDS-009: a create or update naming a column the engine keeps, which the table does not declare, is refused with -32602 naming it, to a member and to an admin, before any field permission, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the employee register whose salary only admins read and write
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'employees',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'salary', type: 'number' },
              ],
              permissions: {
                read: 'authenticated',
                create: 'authenticated',
                update: 'authenticated',
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await executeQuery("INSERT INTO employees (id, name, salary) VALUES (7, 'Carol', 80000)")
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      const columns = [
        ['created_at', '2020-01-01T00:00:00.000Z'],
        ['deleted_at', '2020-01-01T00:00:00.000Z'],
        ['created_by', 'someone-else'],
        ['deleted_by', 'someone-else'],
      ] as const

      // AND (control): the update tool already refuses Carol's id by name
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const renumbered = await mcpClient.callToolRaw('crm_employees_update', {
        id: '7',
        data: { id: 9 },
      })
      expect(mcpClient.expectJsonRpcError(renumbered, -32_602).error.message).toContain(
        "Cannot write to readonly field 'id'"
      )

      for (const key of [memberKey.key, adminKey.key]) {
        await mcpClient.connect('http', asApiKey(key))
        for (const [column, value] of columns) {
          // WHEN: the caller files an employee, and updates Carol, naming the column
          const created = await mcpClient.callToolRaw('crm_employees_create', {
            data: { name: 'Eli', [column]: value },
          })
          const updated = await mcpClient.callToolRaw('crm_employees_update', {
            id: '7',
            data: { [column]: value },
          })

          // THEN: both are refused with -32602 naming the column
          for (const answer of [created, updated]) {
            expect(mcpClient.expectJsonRpcError(answer, -32_602).error.message).toContain(
              `Cannot write to readonly field '${column}'`
            )
          }
        }
      }

      // WHEN: the member's update also names the salary she may not write
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const withHidden = await mcpClient.callToolRaw('crm_employees_update', {
        id: '7',
        data: { salary: 1, deleted_at: '2020-01-01T00:00:00.000Z' },
      })

      // THEN: the column the engine keeps is judged first
      expect(mcpClient.expectJsonRpcError(withHidden, -32_602).error.message).toContain(
        "Cannot write to readonly field 'deleted_at'"
      )

      // AND: no Eli was filed, and Carol is live with her salary unchanged
      const eli = await executeQuery("SELECT COUNT(*) AS n FROM employees WHERE name = 'Eli'")
      expect(Number(eli.rows[0]?.['n'])).toBe(0)
      const carol = await executeQuery('SELECT salary, deleted_at FROM employees WHERE id = 7')
      expect(Number(carol.rows[0]?.['salary'])).toBe(80_000)
      expect(carol.rows[0]?.['deleted_at'] ?? null).toBeNull()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-FIELDS-REGRESSION: an AI reads and writes exactly the fields its user may, end to end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // SHARED SETUP: the customer file (ssn and dob for admins only) and the
      // staff register (salary for admins only), with no AI-specific key.
      test.setTimeout(120_000)

      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            customersTable,
            {
              name: 'staff',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'salary', type: 'number' },
              ],
              permissions: {
                read: 'authenticated',
                create: 'authenticated',
                update: 'authenticated',
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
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
      await executeQuery(INSERT_ALICE)
      await executeQuery("INSERT INTO staff (id, name, salary) VALUES (7, 'Carol', 80000)")

      await test.step('APP-AI-MCP-FIELDS-003: an admin reads the admin-only fields', async () => {
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const listed = toolText(await mcpClient.callTool('crm_customers_list', { limit: 10 }))
        const read = toolText(await mcpClient.callTool('crm_customers_read', { id: 1 }))
        for (const answer of [listed, read]) {
          expect(answer).toContain('000-22-3333')
          expect(answer).toContain('1990-01-01')
        }
      })

      await test.step('APP-AI-MCP-FIELDS-004: an admin writes an admin-only field, a member may not', async () => {
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const filed = await mcpClient.callToolRaw('crm_customers_create', {
          data: { name: 'Bob Lefebvre', email: 'bob@example.com', ssn: '999-88-7777' },
        })
        expect('error' in filed).toBe(false)
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const refused = await mcpClient.callToolRaw('crm_customers_create', {
          data: { name: 'Chloe Dubois', email: 'chloe@example.com', ssn: '000-55-6666' },
        })
        expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
          'Resource not found'
        )
        const chloe = await executeQuery(
          "SELECT COUNT(*) AS n FROM customers WHERE name = 'Chloe Dubois'"
        )
        expect(Number(chloe.rows[0]?.['n'])).toBe(0)
      })

      await test.step('APP-AI-MCP-FIELDS-006: a member never reads the admin-only fields', async () => {
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const listed = toolText(await mcpClient.callTool('crm_customers_list', { limit: 10 }))
        const read = toolText(await mcpClient.callTool('crm_customers_read', { id: 1 }))
        for (const answer of [listed, read]) {
          expect(answer).toContain('Alice Martin')
          expect(answer).not.toContain('000-22-3333')
          expect(answer).not.toContain('1990-01-01')
        }
      })

      await test.step('APP-AI-MCP-FIELDS-008: the table tools advertise no field names, so a create or update naming a field the table does not declare is answered to a member exactly as one naming a field she may not write, and an admin who reads every field is told which field it does not declare', async () => {
        // Same boot: `staff` advertises no field names; only admins use its salary.
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const hidden = await mcpClient.callToolRaw('crm_staff_create', {
          data: { name: 'Eli', salary: 1 },
        })
        const undeclared = await mcpClient.callToolRaw('crm_staff_create', {
          data: { name: 'Eli', bonus: 1 },
        })
        const hiddenError = mcpClient.expectJsonRpcError(hidden, -32_603)
        expect(mcpClient.expectJsonRpcError(undeclared, -32_603).error).toEqual(hiddenError.error)
        const updateHidden = await mcpClient.callToolRaw('crm_staff_update', {
          id: '7',
          data: { salary: 1 },
        })
        const updateUndeclared = await mcpClient.callToolRaw('crm_staff_update', {
          id: '7',
          data: { bonus: 1 },
        })
        expect(mcpClient.expectJsonRpcError(updateUndeclared, -32_603).error).toEqual(
          mcpClient.expectJsonRpcError(updateHidden, -32_603).error
        )
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const told = await mcpClient.callToolRaw('crm_staff_create', {
          data: { name: 'Eli', bonus: 1 },
        })
        expect(mcpClient.expectJsonRpcError(told, -32_602).error.message).toContain(
          "Field 'bonus' is not declared on this table"
        )
        const eli = await executeQuery("SELECT COUNT(*) AS n FROM staff WHERE name = 'Eli'")
        expect(Number(eli.rows[0]?.['n'])).toBe(0)
        const carol = await executeQuery('SELECT salary FROM staff WHERE id = 7')
        expect(Number(carol.rows[0]?.['salary'])).toBe(80_000)
      })

      await test.step('APP-AI-MCP-FIELDS-009: a create or update naming a column the engine keeps, which the table does not declare, is refused with -32602 naming it, to a member and to an admin, before any field permission, and nothing is written', async () => {
        // Same boot: `staff`, whose salary only admins read and write.
        const columns = [
          ['created_at', '2020-01-01T00:00:00.000Z'],
          ['deleted_at', '2020-01-01T00:00:00.000Z'],
          ['created_by', 'someone-else'],
          ['deleted_by', 'someone-else'],
        ] as const
        for (const key of [memberKey.key, adminKey.key]) {
          await mcpClient.connect('http', asApiKey(key))
          for (const [column, value] of columns) {
            const created = await mcpClient.callToolRaw('crm_staff_create', {
              data: { name: 'Eli', [column]: value },
            })
            const updated = await mcpClient.callToolRaw('crm_staff_update', {
              id: '7',
              data: { [column]: value },
            })
            for (const answer of [created, updated]) {
              expect(mcpClient.expectJsonRpcError(answer, -32_602).error.message).toContain(
                `Cannot write to readonly field '${column}'`
              )
            }
          }
        }
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const withHidden = await mcpClient.callToolRaw('crm_staff_update', {
          id: '7',
          data: { salary: 1, deleted_at: '2020-01-01T00:00:00.000Z' },
        })
        expect(mcpClient.expectJsonRpcError(withHidden, -32_602).error.message).toContain(
          "Cannot write to readonly field 'deleted_at'"
        )
        const eli = await executeQuery("SELECT COUNT(*) AS n FROM staff WHERE name = 'Eli'")
        expect(Number(eli.rows[0]?.['n'])).toBe(0)
        const carol = await executeQuery('SELECT salary, deleted_at FROM staff WHERE id = 7')
        expect(Number(carol.rows[0]?.['salary'])).toBe(80_000)
        expect(carol.rows[0]?.['deleted_at'] ?? null).toBeNull()
      })
    }
  )
})
