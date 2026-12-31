/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'
import {
  MCP_AUTH,
  asApiKey,
  asBearer,
  discoverMcpResourceIdentifier,
  type McpTestHelper,
} from '@/specs/fixtures/mcp'
import { startMetadataDocumentHost } from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { APIRequestContext } from '@playwright/test'

type RbacFixtures = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for RBAC + Z-3 Row-Level Permission Enforcement
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-rbac.md
 *
 * Validates that MCP requests inherit RBAC and row-level permissions identically
 * to human sessions. No new MCP-specific permission primitive — Z-3 row-level
 * enforcement (auth.scopeTables + user_access junction) flows through the same
 * loadCurrentUserContext() pipeline. Soft-delete semantics match human sessions.
 */

/**
 * Helper: run a fresh OAuth 2.1 PKCE-S256 dance against the active server's
 * Better Auth oauth-provider plugin and return the issued access_token.
 * Mirrors the pattern in `server-auth-oauth.spec.ts` — kept inline so each
 * test step (which restarts the server) can mint a token bound to whichever
 * user is currently authenticated.
 */
async function acquireOauthAccessToken(
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  scope = 'openid'
): Promise<string> {
  const redirectUri = 'http://localhost:33418/cb'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'mcp-rbac-test-client',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  // RFC 8707 resource indicator: without it the token carries no `aud` and is
  // not a token for this MCP server, so `/mcp` refuses it.
  const mcpResource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope,
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource: mcpResource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource: mcpResource,
  })
  return tokens.access_token
}

test.describe('US-AI-MCP-SERVER-RBAC: MCP requests inherit RBAC and row-level permissions identically to human sessions', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-RBAC-001: admin sees delete tool; viewer does not',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: Admin and viewer tokens with a table that exposes all CRUD
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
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
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      // WHEN: Admin lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminTools = (await mcpClient.listTools()).tools

      // THEN: Admin sees delete tool
      expect(mcpClient.findTool(adminTools, 'crm_contacts_delete')).toBeDefined()

      // AND WHEN: Viewer lists tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const viewerTools = (await mcpClient.listTools()).tools

      // THEN: Viewer does not see delete tool
      expect(mcpClient.findTool(viewerTools, 'crm_contacts_delete')).toBeUndefined()
    }
  )

  test(
    'APP-AI-MCP-RBAC-002: admin sees create tool; viewer does not',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: Admin and viewer tokens
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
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
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      // WHEN: Admin lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminTools = (await mcpClient.listTools()).tools

      // THEN: Admin sees the contacts_create tool
      expect(mcpClient.findTool(adminTools, 'crm_contacts_create')).toBeDefined()

      // AND WHEN: Viewer lists tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const viewerTools = (await mcpClient.listTools()).tools

      // THEN: Viewer does not see the contacts_create tool (RBAC blocks create for viewer role)
      expect(mcpClient.findTool(viewerTools, 'crm_contacts_create')).toBeUndefined()
    }
  )

  test(
    'APP-AI-MCP-RBAC-003: a viewer-role tools/call of a delete tool is answered exactly as a tool the server does not have',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedViewer, createApiKey }) => {
      // GIVEN: Admin and viewer tokens
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      // AND (control): a delete tool of a table the app does not declare
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const unknown = answerOf(await mcpClient.callToolRaw('crm_leads_delete', { id: 1 }))
      expect(unknown).toEqual(unknownTool('crm_leads_delete'))

      // WHEN: A viewer attempts to call the delete tool by name (bypassing tools/list)
      const response = answerOf(await mcpClient.callToolRaw('crm_contacts_delete', { id: 1 }))

      // THEN: -32601, exactly as the tool the server does not have — the
      // answer names neither her role nor the operation
      expect(response).toEqual(unknownTool('crm_contacts_delete'))
    }
  )

  test(
    'APP-AI-MCP-RBAC-004: with no AI-specific key, a member read strips the salary the field rules keep from members',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: A table with admin-only `salary` and a member-token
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
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await executeQuery(
        "INSERT INTO employees (name, salary) VALUES ('Alice', 100000), ('Bob', 95000)"
      )

      // WHEN: A member-role client lists employees
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const result = await mcpClient.callTool('crm_employees_list', { limit: 10 })

      // THEN: The result does not contain salary values
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('Alice')
      expect(text).not.toContain('100000')
      expect(text).not.toContain('"salary"')
    }
  )

  test(
    'APP-AI-MCP-RBAC-005: with no AI-specific key, an admin read carries the salary',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Same table, but admin-token used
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
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await executeQuery("INSERT INTO employees (name, salary) VALUES ('Carol', 120000)")

      // WHEN: An admin lists employees
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_employees_list', { limit: 10 })

      // THEN: Salary is included
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('120000')
    }
  )

  test(
    'APP-AI-MCP-RBAC-006: member-role create with admin-only field is answered -32603 Resource not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: A member token; the table has a write-protected `salary` field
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
                fields: [{ field: 'salary', read: ['admin'], write: ['admin'] }],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: A member-role create call references the protected field
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const response = await mcpClient.callToolRaw('crm_employees_create', {
        name: 'Dave',
        salary: 50_000, // member cannot write
      })

      // THEN: -32603 Resource not found, the answer a field the caller may not write gets
      expect(mcpClient.expectJsonRpcError(response, -32_603).error.message).toBe(
        'Resource not found'
      )
    }
  )

  test(
    'APP-AI-MCP-RBAC-007: scopeTables + user_access junction filters list results for member role',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mcpClient,
      oauthClient,
      request,
    }) => {
      // GIVEN: A scoped table with row-level read predicate referencing
      // $currentUser.assignments.contacts, reached over OAuth. Z-3 needs a userId for the
      // user_access join; an API key carries one too, and APP-AI-MCP-AUTH-TOK-005 pins that path
      // — this one keeps the OAuth transport covered. `rowLevelPermissions.read.when` drives the
      // filter: `auth.scopeTables` alone reserves the schema but does not filter.
      await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
            scopeTables: ['contacts'],
          },
          tables: [
            {
              name: 'contacts',
              primaryKey: { type: 'text', field: 'id' },
              fields: [{ name: 'name', type: 'single-line-text' }],
              rowLevelPermissions: {
                read: {
                  when: {
                    field: 'id',
                    operator: 'in',
                    value: '$currentUser.assignments.contacts',
                  },
                },
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )

      const member = await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'SuperSecret123!',
        name: 'Member User',
      })
      // The junction's columns are user_id/table_slug/record_ids[]/role
      // (src/infrastructure/database/schema/user-access-table.ts).
      await executeQuery([
        "INSERT INTO contacts (id, name) VALUES ('c1', 'My Contact'), ('c2', 'Other Contact')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${member.user.id}', 'contacts', ARRAY['c1'], 'member')`,
      ])

      // WHEN: Member exchanges credentials for an OAuth access token and uses
      // it as the MCP bearer
      const token = await acquireOauthAccessToken(oauthClient, request)

      await mcpClient.connect('http', token)
      const result = await mcpClient.callTool('crm_contacts_list', { limit: 10 })

      // THEN: Only the granted row is returned
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('My Contact')
      expect(text).not.toContain('Other Contact')
    }
  )

  test(
    'APP-AI-MCP-RBAC-008: scope does not apply to admin — admin sees all rows',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Same scoped schema, and an ADMIN-OWNED API key. Z-3 row-level
      // enforcement bypasses the admin role (CurrentUserContext.isUnrestricted
      // = true), so an admin sees every row even where scopeTables is declared.
      //
      // This is a control. On an
      // admin-owned key the caller has a real subject, the predicate is
      // evaluated, and `isUnrestricted` is what actually lifts it — which is
      // the property this spec claims to test.
      await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
            scopeTables: ['contacts'],
          },
          tables: [
            {
              name: 'contacts',
              primaryKey: { type: 'text', field: 'id' },
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'owner_id', type: 'single-line-text' },
              ],
              rowLevelPermissions: {
                read: {
                  when: {
                    field: 'id',
                    operator: 'in',
                    value: '$currentUser.assignments.contacts',
                  },
                },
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
      await executeQuery(
        "INSERT INTO contacts (id, name, owner_id) VALUES ('a1', 'Alice', 'user-1'), ('b1', 'Bob', 'user-2')"
      )

      // WHEN: Admin lists
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_contacts_list', { limit: 10 })

      // THEN: All rows visible
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('Alice')
      expect(text).toContain('Bob')
    }
  )

  test(
    'APP-AI-MCP-RBAC-009: tools/call delete performs soft-delete (deleted_at set)',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A table with one row and admin token
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      // executeQuery returns { rows, rowCount }, not the first row directly.
      const inserted = await executeQuery(
        "INSERT INTO contacts (email) VALUES ('softdelete@example.com') RETURNING id"
      )
      const insertedId = inserted.rows[0]?.id as number | string

      // WHEN: An admin deletes via MCP
      await mcpClient.connect('http', asApiKey(adminKey.key))
      await mcpClient.callTool('crm_contacts_delete', { id: insertedId })

      // THEN: deleted_at is set; row is not physically removed
      const after = await executeQuery('SELECT id, deleted_at FROM contacts WHERE id = $1', [
        insertedId,
      ])
      const afterRow = after.rows[0] as { id: number | string; deleted_at: string | null }
      expect(afterRow.id).toBe(insertedId)
      expect(afterRow.deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-AI-MCP-RBAC-010: list tool does not return soft-deleted rows by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A row that is already soft-deleted
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await executeQuery(
        "INSERT INTO contacts (email, deleted_at) VALUES ('gone@example.com', now()), ('alive@example.com', null)"
      )

      // WHEN: List is called
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_contacts_list', { limit: 10 })

      // THEN: Only the live row is returned
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('alive@example.com')
      expect(text).not.toContain('gone@example.com')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // ── Table-level write gate (APP-AI-MCP-RBAC-011..013) ─────────────────────
  //
  // The shape of the mcp-server template: a knowledge base any signed-in user
  // may read, and a custom `editor` role that alone may write. A stranger who
  // signs up receives `member`; the records API refuses that role's writes
  // with 404. To her the write tools do not exist: `tools/list` does not offer
  // them, and a call naming one is answered exactly as a call naming a tool the
  // server does not have.
  const knowledgeBaseSchema = {
    name: 'kb',
    auth: {
      ...MCP_AUTH,
      roles: [{ name: 'editor', description: 'Can write documents' }],
    },
    tables: [
      {
        name: 'documents',
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'body', type: 'long-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: ['editor'],
          update: ['editor'],
          delete: ['editor'],
        },
      },
    ],
  }

  test(
    'APP-AI-MCP-RBAC-011: a create tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: documents writable by `editor` only; an admin key and a member key
      await startServerWithSchema(knowledgeBaseSchema, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // AND: the records API refuses the member's create with 404 — the answer to mirror
      const rest = await request.post('/api/tables/documents/records', {
        data: { fields: { title: 'Written over REST' } },
      })
      expect(rest.status()).toBe(404)

      // WHEN: the member creates a document through the MCP tool
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const refused = await mcpClient.callToolRaw('kb_documents_create', {
        title: 'Quarterly pricing notes',
        body: 'Written by a stranger who signed up',
      })

      // THEN: the call is answered exactly as a tool the server does not have, naming no role
      expect(answerOf(refused)).toEqual(unknownTool('kb_documents_create'))

      // AND: nothing was written
      const afterRefusal = await executeQuery('SELECT COUNT(*) AS n FROM documents')
      expect(Number(afterRefusal.rows[0]?.n)).toBe(0)

      // AND (positive control): an admin creating through the same tool succeeds
      await mcpClient.connect('http', asApiKey(adminKey.key))
      await mcpClient.callTool('kb_documents_create', {
        title: 'Onboarding checklist',
        body: 'Written by the administrator',
      })
      const afterAdmin = await executeQuery('SELECT title FROM documents')
      expect(afterAdmin.rows.map((row) => row.title)).toEqual(['Onboarding checklist'])
    }
  )

  test(
    'APP-AI-MCP-RBAC-012: an update tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and the row is unchanged',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: one document, an admin key and a member key
      await startServerWithSchema(knowledgeBaseSchema, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      const inserted = await executeQuery(
        "INSERT INTO documents (title, body) VALUES ('Refund policy', 'Refunds within 30 days') RETURNING id"
      )
      const documentId = inserted.rows[0]?.id as number | string

      // WHEN: the member rewrites it through the MCP tool
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const refused = await mcpClient.callToolRaw('kb_documents_update', {
        id: documentId,
        body: 'Refunds are no longer offered',
      })

      // THEN: answered exactly as a tool the server does not have
      expect(answerOf(refused)).toEqual(unknownTool('kb_documents_update'))

      // AND: the row still holds its original body
      const afterRefusal = await executeQuery('SELECT body FROM documents WHERE id = $1', [
        documentId,
      ])
      expect(afterRefusal.rows[0]?.body).toBe('Refunds within 30 days')

      // AND (positive control): an admin updating through the same tool succeeds
      await mcpClient.connect('http', asApiKey(adminKey.key))
      await mcpClient.callTool('kb_documents_update', {
        id: documentId,
        body: 'Refunds within 45 days',
      })
      const afterAdmin = await executeQuery('SELECT body FROM documents WHERE id = $1', [
        documentId,
      ])
      expect(afterAdmin.rows[0]?.body).toBe('Refunds within 45 days')
    }
  )

  test(
    'APP-AI-MCP-RBAC-013: a delete tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and the row survives',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: two documents, an admin key and a member key
      await startServerWithSchema(knowledgeBaseSchema, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      const inserted = await executeQuery(
        "INSERT INTO documents (title) VALUES ('Security policy'), ('Travel policy') RETURNING id"
      )
      const securityId = inserted.rows[0]?.id as number | string
      const travelId = inserted.rows[1]?.id as number | string

      // WHEN: the member deletes the security policy through the MCP tool
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const refused = await mcpClient.callToolRaw('kb_documents_delete', { id: securityId })

      // THEN: answered exactly as a tool the server does not have
      expect(answerOf(refused)).toEqual(unknownTool('kb_documents_delete'))

      // AND: the row is neither removed nor soft-deleted
      const afterRefusal = await executeQuery('SELECT deleted_at FROM documents WHERE id = $1', [
        securityId,
      ])
      expect(afterRefusal.rows).toHaveLength(1)
      expect(afterRefusal.rows[0]?.deleted_at).toBeNull()

      // AND (positive control): an admin deleting the other document succeeds
      await mcpClient.connect('http', asApiKey(adminKey.key))
      await mcpClient.callTool('kb_documents_delete', { id: travelId })
      const afterAdmin = await executeQuery('SELECT deleted_at FROM documents WHERE id = $1', [
        travelId,
      ])
      expect(afterAdmin.rows[0]?.deleted_at).not.toBeNull()
    }
  )

  // ── Row-level write gate (APP-AI-MCP-RBAC-014..016) ───────────────────────
  //
  // A shared desk of notes: every signed-in user may create, update and delete
  // notes at the TABLE level, and the ROW rules narrow that to the notes they
  // own. A note marked `team` is readable by everyone; a `private` note only
  // by its owner. The records API refuses every out-of-scope write with 404
  // `Resource not found`; the MCP write tools must refuse them the same way,
  // because a client can name any row id by hand.
  const ownerIsCaller = {
    field: 'owner_id',
    operator: 'eq' as const,
    value: '$currentUser.id',
  }
  const teamDeskSchema = {
    name: 'desk',
    auth: MCP_AUTH,
    tables: [
      {
        name: 'notes',
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'visibility', type: 'single-line-text' as const },
          { name: 'owner_id', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
          delete: 'authenticated' as const,
        },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                ownerIsCaller,
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
              ],
            },
          },
          write: { when: ownerIsCaller },
          create: { when: ownerIsCaller },
          delete: { when: ownerIsCaller },
        },
      },
    ],
  }

  test(
    'APP-AI-MCP-RBAC-014: update tool refuses a row the row-level write rule excludes and leaves it unchanged, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: Bob and Alice, two members with their own API keys (Alice last,
      // so the `request` context is hers)
      await startServerWithSchema(teamDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
      await createApiKey({ name: 'mcp-bob' })
      const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
      const aliceKey = await createApiKey({ name: 'mcp-alice' })

      // AND: Bob's team-visible note (Alice may read it, not edit it), Bob's
      // PRIVATE note (hidden from Alice altogether) and Alice's own note
      const inserted = await executeQuery(
        `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Q3 hiring plan', 'team', '${bob.user.id}'),
          ('Salary review draft', 'private', '${bob.user.id}'),
          ('My follow-ups', 'private', '${alice.user.id}')
         RETURNING id`
      )
      const bobNoteId = inserted.rows[0]?.id as number | string
      const bobPrivateId = inserted.rows[1]?.id as number | string
      const aliceNoteId = inserted.rows[2]?.id as number | string

      // AND: the records API refuses Alice's edit of Bob's note with 404 — the answer to mirror
      const rest = await request.patch(`/api/tables/notes/records/${bobNoteId}`, {
        data: { fields: { title: 'Rewritten over REST' } },
      })
      expect(rest.status()).toBe(404)

      // WHEN: Alice rewrites Bob's note through the MCP update tool
      await mcpClient.connect('http', asApiKey(aliceKey.key))
      const refused = await mcpClient.callToolRaw('desk_notes_update', {
        id: bobNoteId,
        title: 'Hiring freeze',
      })

      // THEN: the call is refused with the records API's own wording
      const error = mcpClient.expectJsonRpcError(refused, -32_603)
      expect(error.error.message).toBe('Resource not found')

      // AND WHEN: Alice rewrites Bob's private note, which she cannot even read
      const refusedHidden = await mcpClient.callToolRaw('desk_notes_update', {
        id: bobPrivateId,
        visibility: 'team',
      })

      // THEN: refused the same way, and the answer echoes none of the hidden row
      expect(mcpClient.expectJsonRpcError(refusedHidden, -32_603).error.message).toBe(
        'Resource not found'
      )
      expect(JSON.stringify(refusedHidden)).not.toContain('Salary review draft')

      // AND: both of Bob's notes still hold their original values
      const afterRefusal = await executeQuery(
        'SELECT title, visibility FROM notes WHERE id IN ($1, $2) ORDER BY id',
        [bobNoteId, bobPrivateId]
      )
      expect(afterRefusal.rows).toEqual([
        { title: 'Q3 hiring plan', visibility: 'team' },
        { title: 'Salary review draft', visibility: 'private' },
      ])

      // AND (positive control): Alice updating her own note through the same tool succeeds
      await mcpClient.callTool('desk_notes_update', { id: aliceNoteId, title: 'Follow-ups, done' })
      const afterOwn = await executeQuery('SELECT title FROM notes WHERE id = $1', [aliceNoteId])
      expect(afterOwn.rows[0]?.title).toBe('Follow-ups, done')
    }
  )

  test(
    'APP-AI-MCP-RBAC-015: delete tool refuses a row the row-level delete rule excludes and the row survives, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: Bob and Alice, two members with their own API keys (Alice last)
      await startServerWithSchema(teamDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
      await createApiKey({ name: 'mcp-bob' })
      const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
      const aliceKey = await createApiKey({ name: 'mcp-alice' })

      // AND: Bob's PRIVATE note (hidden from Alice by the read rule), Bob's team
      // note (visible, not hers to delete) and Alice's own note
      const inserted = await executeQuery(
        `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Salary review draft', 'private', '${bob.user.id}'),
          ('Team offsite agenda', 'team', '${bob.user.id}'),
          ('Scratchpad', 'private', '${alice.user.id}')
         RETURNING id`
      )
      const bobPrivateId = inserted.rows[0]?.id as number | string
      const bobTeamId = inserted.rows[1]?.id as number | string
      const aliceNoteId = inserted.rows[2]?.id as number | string

      // AND: the records API refuses Alice's delete of Bob's team note with 404
      const rest = await request.delete(`/api/tables/notes/records/${bobTeamId}`)
      expect(rest.status()).toBe(404)

      await mcpClient.connect('http', asApiKey(aliceKey.key))

      // AND (positive control, already enforced): Alice cannot READ the private note
      const hiddenRead = await mcpClient.callToolRaw('desk_notes_read', { id: bobPrivateId })
      expect(JSON.stringify(hiddenRead)).not.toContain('Salary review draft')

      // WHEN: Alice deletes Bob's private note and Bob's team note through the MCP delete tool
      const refusedPrivate = await mcpClient.callToolRaw('desk_notes_delete', { id: bobPrivateId })
      const refusedTeam = await mcpClient.callToolRaw('desk_notes_delete', { id: bobTeamId })

      // THEN: both calls are refused with the records API's own wording
      expect(mcpClient.expectJsonRpcError(refusedPrivate, -32_603).error.message).toBe(
        'Resource not found'
      )
      expect(mcpClient.expectJsonRpcError(refusedTeam, -32_603).error.message).toBe(
        'Resource not found'
      )

      // AND: neither of Bob's notes is removed or soft-deleted
      const bobRows = await executeQuery(
        'SELECT deleted_at FROM notes WHERE id IN ($1, $2) ORDER BY id',
        [bobPrivateId, bobTeamId]
      )
      expect(bobRows.rows).toHaveLength(2)
      expect(bobRows.rows.map((row) => row.deleted_at)).toEqual([null, null])

      // AND (positive control): Alice deleting her own note through the same tool succeeds
      await mcpClient.callTool('desk_notes_delete', { id: aliceNoteId })
      const afterOwn = await executeQuery('SELECT deleted_at FROM notes WHERE id = $1', [
        aliceNoteId,
      ])
      expect(afterOwn.rows[0]?.deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-AI-MCP-RBAC-016: create tool refuses a row the row-level create rule excludes and writes nothing, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: Bob and Alice, two members with their own API keys (Alice last)
      await startServerWithSchema(teamDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
      await createApiKey({ name: 'mcp-bob' })
      const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
      const aliceKey = await createApiKey({ name: 'mcp-alice' })

      // AND: the records API refuses a note Alice files under Bob's name with 404
      const rest = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Filed over REST', visibility: 'team', owner_id: bob.user.id } },
      })
      expect(rest.status()).toBe(404)

      // WHEN: Alice creates a note owned by Bob through the MCP create tool
      await mcpClient.connect('http', asApiKey(aliceKey.key))
      const refused = await mcpClient.callToolRaw('desk_notes_create', {
        title: 'Bob approves the budget',
        visibility: 'team',
        owner_id: bob.user.id,
      })

      // THEN: the call is refused with the records API's own wording
      const error = mcpClient.expectJsonRpcError(refused, -32_603)
      expect(error.error.message).toBe('Resource not found')

      // AND: nothing was written
      const afterRefusal = await executeQuery('SELECT COUNT(*) AS n FROM notes')
      expect(Number(afterRefusal.rows[0]?.n)).toBe(0)

      // AND (positive control): a note Alice files under her own name is created
      await mcpClient.callTool('desk_notes_create', {
        title: 'Budget questions for Bob',
        visibility: 'team',
        owner_id: alice.user.id,
      })
      const afterOwn = await executeQuery('SELECT title, owner_id FROM notes')
      expect(afterOwn.rows).toEqual([
        { title: 'Budget questions for Bob', owner_id: alice.user.id },
      ])
    }
  )

  // DEC-214: a write is checked against the row as FETCHED and as WRITTEN: the owner of a note
  // may not hand it to someone else, which would move it out of her own scope.
  test(
    'APP-AI-MCP-RBAC-017: update tool refuses a change that would move the row out of the caller scope, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: Bob and Alice, and a private note Alice owns (Alice last, so the
      // `request` context is hers)
      await startServerWithSchema(teamDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
      await createApiKey({ name: 'mcp-bob' })
      const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
      const aliceKey = await createApiKey({ name: 'mcp-alice' })
      const inserted = await executeQuery(
        `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Reference checks for the new hire', 'private', '${alice.user.id}')
         RETURNING id`
      )
      const noteId = inserted.rows[0]?.id as number | string

      // WHEN: Alice hands her note to Bob through the MCP update tool
      await mcpClient.connect('http', asApiKey(aliceKey.key))
      const refused = await mcpClient.callToolRaw('desk_notes_update', {
        id: noteId,
        owner_id: bob.user.id,
      })

      // THEN: refused with the records API's wording, and the note is still hers
      const error = mcpClient.expectJsonRpcError(refused, -32_603)
      expect(error.error.message).toBe('Resource not found')
      const stored = await executeQuery('SELECT owner_id FROM notes WHERE id = $1', [noteId])
      expect(stored.rows[0]?.owner_id).toBe(alice.user.id)

      // AND: the records API refuses the same reassignment with the same 404
      const rest = await request.patch(`/api/tables/notes/records/${noteId}`, {
        data: { fields: { owner_id: bob.user.id } },
      })
      expect(rest.status()).toBe(404)
      const afterRest = await executeQuery('SELECT owner_id FROM notes WHERE id = $1', [noteId])
      expect(afterRest.rows[0]?.owner_id).toBe(alice.user.id)

      // AND (positive control): retitling the note she keeps succeeds
      await mcpClient.callTool('desk_notes_update', { id: noteId, title: 'Reference checks, done' })
      const retitled = await executeQuery('SELECT title FROM notes WHERE id = $1', [noteId])
      expect(retitled.rows[0]?.title).toBe('Reference checks, done')
    }
  )

  // The read tool is the last door of the desk. The records API answers 404
  // for a note the row rule hides from Alice and for an id no note holds, so
  // the two cannot be told apart. The read tool must answer both the same way
  // too: an answer that differs tells Alice the hidden note exists.
  test(
    'APP-AI-MCP-RBAC-029: the read tool answers a stored row the row-level read rule hides exactly as an id no row holds, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      request,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: Bob and Alice, two members with their own API keys (Alice last,
      // so the `request` context is hers)
      await startServerWithSchema(teamDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
      await createApiKey({ name: 'mcp-bob' })
      const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
      const aliceKey = await createApiKey({ name: 'mcp-alice' })

      // AND: Bob's private note (hidden from Alice) and Alice's own note
      const inserted = await executeQuery(
        `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Salary review draft', 'private', '${bob.user.id}'),
          ('My follow-ups', 'private', '${alice.user.id}')
         RETURNING id`
      )
      const bobPrivateId = String(inserted.rows[0]?.id)
      const aliceNoteId = String(inserted.rows[1]?.id)
      const missingId = '987654'

      // AND: the records API answers Alice 404 for both — the answer to mirror
      const restHidden = await request.get(`/api/tables/notes/records/${bobPrivateId}`)
      const restMissing = await request.get(`/api/tables/notes/records/${missingId}`)
      expect(restHidden.status()).toBe(404)
      expect(restMissing.status()).toBe(404)
      expect(await restHidden.json()).toEqual(await restMissing.json())

      // WHEN: Alice reads Bob's private note, then an id no note holds, through the read tool
      await mcpClient.connect('http', asApiKey(aliceKey.key))
      const hidden = await mcpClient.callToolRaw('desk_notes_read', { id: bobPrivateId })
      const missing = await mcpClient.callToolRaw('desk_notes_read', { id: missingId })

      // THEN: both are refused with the records API's own wording
      const hiddenError = mcpClient.expectJsonRpcError(hidden, -32_603).error
      const missingError = mcpClient.expectJsonRpcError(missing, -32_603).error
      expect(hiddenError.message).toBe('Resource not found')

      // AND: the two answers are the same, so nothing tells Alice the note exists
      expect({ code: hiddenError.code, message: hiddenError.message }).toEqual({
        code: missingError.code,
        message: missingError.message,
      })
      expect(JSON.stringify(hidden)).not.toContain('Salary review draft')

      // AND (positive control): Alice reads her own note through the same tool
      const own = await mcpClient.callTool('desk_notes_read', { id: aliceNoteId })
      expect(JSON.stringify(own.content)).toContain('My follow-ups')
    }
  )

  test(
    'APP-AI-MCP-RBAC-REGRESSION: RBAC + Z-3 + soft-delete end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mcpClient,
      oauthClient,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
      signIn,
      page,
    }) => {
      // SHARED SETUP: A CRM schema with employees (salary RBAC), contacts
      // (full CRUD with soft-delete), and one key per role. Steps -001..-006,
      // -009, -010 reuse this server; -007 + -008 (row-level scope semantics) boot a separate
      // OAuth server: a difference of TRANSPORT, not of capability, since a key carries a real
      // userId too.
      //
      // Each step that needs the "shared" environment calls its factory at the top of the step so
      // steps stay independent and order-insensitive even though startServerWithSchema is
      // destructive.

      // Returns the three credentials: a key is a row in the database this
      // call rebuilds, so one issued against a previous boot names nobody.
      // Each step rebuilds its own world; the previous step's rows belong to an
      // app this boot may not declare, and a boot refuses to drop populated
      // tables. Nothing to clear before the first boot.
      test.setTimeout(480_000)

      let booted = false
      const clearPreviousStep = async () => {
        if (booted) await emptyAppTables(executeQuery)
        booted = true
      }

      const startSharedKeyServer = async () => {
        await clearPreviousStep()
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
                  { name: 'owner_id', type: 'single-line-text' },
                ],
              },
              {
                name: 'employees',
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'salary', type: 'number' },
                ],
                permissions: {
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
        await createAuthenticatedViewer()
        const viewerKey = await createApiKey({ name: 'mcp-viewer' })
        await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-member' })
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        return { adminKey, memberKey, viewerKey }
      }

      const startSharedOauthServer = async () => {
        await clearPreviousStep()
        await startServerWithSchema(
          {
            name: 'crm',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              apiKeys: true,
              scopeTables: ['contacts'],
            },
            tables: [
              {
                name: 'contacts',
                primaryKey: { type: 'text', field: 'id' },
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'email', type: 'email' },
                  { name: 'owner_id', type: 'single-line-text' },
                ],
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'id',
                      operator: 'in',
                      value: '$currentUser.assignments.contacts',
                    },
                  },
                },
              },
            ],
          },
          { env: { MCP_ENABLED: 'true' } }
        )
      }

      await test.step('APP-AI-MCP-RBAC-001: admin sees delete tool; viewer does not', async () => {
        const { adminKey, viewerKey } = await startSharedKeyServer()
        // WHEN: Admin lists tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = (await mcpClient.listTools()).tools
        // THEN: Admin sees delete tool
        expect(mcpClient.findTool(adminTools, 'crm_contacts_delete')).toBeDefined()

        // AND WHEN: Viewer lists tools
        await mcpClient.connect('http', asApiKey(viewerKey.key))
        const viewerTools = (await mcpClient.listTools()).tools
        // THEN: Viewer does NOT see delete tool
        expect(mcpClient.findTool(viewerTools, 'crm_contacts_delete')).toBeUndefined()
      })

      await test.step('APP-AI-MCP-RBAC-002: admin sees create tool; viewer does not', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { adminKey, viewerKey } = await startSharedKeyServer()
        // WHEN: Admin lists tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = (await mcpClient.listTools()).tools
        // THEN: Admin sees create tool
        expect(mcpClient.findTool(adminTools, 'crm_contacts_create')).toBeDefined()

        // AND WHEN: Viewer lists tools
        await mcpClient.connect('http', asApiKey(viewerKey.key))
        const viewerTools = (await mcpClient.listTools()).tools
        // THEN: Viewer does NOT see create tool
        expect(mcpClient.findTool(viewerTools, 'crm_contacts_create')).toBeUndefined()
      })

      await test.step('APP-AI-MCP-RBAC-003: a viewer-role tools/call of a delete tool is answered exactly as a tool the server does not have', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { viewerKey } = await startSharedKeyServer()
        // WHEN: Viewer attempts delete by name (bypassing tools/list)
        await mcpClient.connect('http', asApiKey(viewerKey.key))
        expect(answerOf(await mcpClient.callToolRaw('crm_leads_delete', { id: 1 }))).toEqual(
          unknownTool('crm_leads_delete')
        )
        const response = await mcpClient.callToolRaw('crm_contacts_delete', { id: 1 })
        // THEN: -32601, exactly as the tool the server does not have
        expect(answerOf(response)).toEqual(unknownTool('crm_contacts_delete'))
      })

      await test.step('APP-AI-MCP-RBAC-004: with no AI-specific key, a member read strips the salary the field rules keep from members', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { memberKey } = await startSharedKeyServer()
        // GIVEN: Seed two employees
        await executeQuery(
          "INSERT INTO employees (name, salary) VALUES ('Alice', 100000), ('Bob', 95000)"
        )
        // WHEN: A member-role client lists employees
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const result = await mcpClient.callTool('crm_employees_list', { limit: 10 })
        // THEN: Result does not contain salary values
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('Alice')
        expect(text).not.toContain('100000')
        expect(text).not.toContain('"salary"')
      })

      await test.step('APP-AI-MCP-RBAC-005: with no AI-specific key, an admin read carries the salary', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { adminKey } = await startSharedKeyServer()
        // GIVEN: Seed an employee with distinctive salary
        await executeQuery("INSERT INTO employees (name, salary) VALUES ('Carol', 120000)")
        // WHEN: An admin lists employees
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_employees_list', { limit: 10 })
        // THEN: Salary is included
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('120000')
      })

      await test.step('APP-AI-MCP-RBAC-006: member-role create with admin-only field is answered -32603 Resource not found', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { memberKey } = await startSharedKeyServer()
        // WHEN: A member-role create call references the protected `salary` field
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const response = await mcpClient.callToolRaw('crm_employees_create', {
          name: 'Dave',
          salary: 50_000, // member cannot write this field
        })
        // THEN: -32603 Resource not found, the answer a field the caller may not write gets
        expect(mcpClient.expectJsonRpcError(response, -32_603).error.message).toBe(
          'Resource not found'
        )
      })

      await test.step('APP-AI-MCP-RBAC-007: scopeTables + user_access junction filters list results for member role', async () => {
        // Row-level enforcement needs a userId, which an OAuth bearer carries. The junction's
        // columns are user_id/table_slug/record_ids[]/role.
        await startSharedOauthServer()
        const member = await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'SuperSecret123!',
          name: 'Member User',
        })
        await executeQuery([
          "INSERT INTO contacts (id, name, email, owner_id) VALUES ('c1', 'My Contact', 'mine@example.com', 'user-1'), ('c2', 'Other Contact', 'other@example.com', 'user-2')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${member.user.id}', 'contacts', ARRAY['c1'], 'member')`,
        ])
        // WHEN: Member exchanges credentials for an OAuth access token
        const memberOauthToken = await acquireOauthAccessToken(oauthClient, request)
        await mcpClient.connect('http', memberOauthToken)
        const result = await mcpClient.callTool('crm_contacts_list', { limit: 10 })
        // THEN: Only the granted row is returned
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('My Contact')
        expect(text).not.toContain('Other Contact')
      })

      await test.step('APP-AI-MCP-RBAC-008: scope does not apply to admin — admin sees all rows', async () => {
        // Admin is unrestricted: Z-3 bypass kicks in regardless of scope rows.
        // Uses the OAuth server (same scope predicate) to prove the bypass.
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        await startSharedOauthServer()
        await executeQuery(
          "INSERT INTO contacts (id, name, email, owner_id) VALUES ('a1', 'Alice', 'alice@example.com', 'user-1'), ('b1', 'Bob', 'bob@example.com', 'user-2')"
        )
        // Promote the first registered user to admin via Better Auth's
        // first-user heuristic (createAuthenticatedAdmin handles the role)
        const { user: _adminUser } = await createAuthenticatedMember({
          email: 'admin-rbac@example.com',
          password: 'SuperSecret123!',
          name: 'Admin User',
        })
        await executeQuery(
          "UPDATE auth.user SET role = 'admin' WHERE email = 'admin-rbac@example.com'"
        )
        const adminOauthToken = await acquireOauthAccessToken(oauthClient, request)
        await mcpClient.connect('http', adminOauthToken)
        const result = await mcpClient.callTool('crm_contacts_list', { limit: 50 })
        // THEN: Both scoped rows visible (admin bypasses Z-3)
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('Alice')
        expect(text).toContain('Bob')
      })

      await test.step('APP-AI-MCP-RBAC-009: tools/call delete performs soft-delete (deleted_at set)', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { adminKey } = await startSharedKeyServer()
        // GIVEN: A row to soft-delete (executeQuery returns { rows, rowCount })
        const inserted = await executeQuery(
          "INSERT INTO contacts (name, email, owner_id) VALUES ('Soft', 'softdelete@example.com', 'admin') RETURNING id"
        )
        const insertedId = inserted.rows[0]?.id as number | string
        // WHEN: Admin deletes via MCP
        await mcpClient.connect('http', asApiKey(adminKey.key))
        await mcpClient.callTool('crm_contacts_delete', { id: insertedId })
        // THEN: deleted_at is set; row not physically removed
        const after = await executeQuery('SELECT id, deleted_at FROM contacts WHERE id = $1', [
          insertedId,
        ])
        const afterRow = after.rows[0] as { id: number | string; deleted_at: string | null }
        expect(afterRow.id).toBe(insertedId)
        expect(afterRow.deleted_at).not.toBeNull()
      })

      await test.step('APP-AI-MCP-RBAC-010: list tool does not return soft-deleted rows by default', async () => {
        // Re-boot: a fresh in-memory sign-in rate-limit budget
        const { adminKey } = await startSharedKeyServer()
        // GIVEN: Insert one already-deleted and one alive row
        await executeQuery(
          "INSERT INTO contacts (name, email, owner_id, deleted_at) VALUES ('Gone', 'gone@example.com', 'x', now()), ('Alive', 'alive@example.com', 'x', null)"
        )
        // WHEN: List is called as admin
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_contacts_list', { limit: 50 })
        // THEN: Only the live row appears
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('alive@example.com')
        expect(text).not.toContain('gone@example.com')
      })

      // ── Story 2: APP-AI-MCP-RBAC-REGRESSION-2
      {
        const { adminKey, memberKey, refundId, travelId } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-2: MCP write tools honour table-level create, update and delete permissions', async () => {
            // GIVEN: documents writable by `editor` only; an admin key, a member key, two rows
            await startServerWithSchema(knowledgeBaseSchema, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            await createAuthenticatedAdmin()
            const adminKey = await createApiKey({ name: 'mcp-admin' })
            await createAuthenticatedMember()
            const memberKey = await createApiKey({ name: 'mcp-member' })
            const inserted = await executeQuery(
              "INSERT INTO documents (title, body) VALUES ('Refund policy', 'Refunds within 30 days'), ('Travel policy', 'Economy class') RETURNING id"
            )
            const refundId = inserted.rows[0]?.id as number | string
            const travelId = inserted.rows[1]?.id as number | string
            return { adminKey, memberKey, refundId, travelId }
          })

        await test.step('APP-AI-MCP-RBAC-011: a create tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and nothing is written', async () => {
          const rest = await request.post('/api/tables/documents/records', {
            data: { fields: { title: 'Written over REST' } },
          })
          expect(rest.status()).toBe(404)
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const refused = await mcpClient.callToolRaw('kb_documents_create', {
            title: 'Quarterly pricing notes',
          })
          expect(answerOf(refused)).toEqual(unknownTool('kb_documents_create'))
          const count = await executeQuery('SELECT COUNT(*) AS n FROM documents')
          expect(Number(count.rows[0]?.n)).toBe(2)
          await mcpClient.connect('http', asApiKey(adminKey.key))
          await mcpClient.callTool('kb_documents_create', { title: 'Onboarding checklist' })
          const afterAdmin = await executeQuery('SELECT COUNT(*) AS n FROM documents')
          expect(Number(afterAdmin.rows[0]?.n)).toBe(3)
        })

        await test.step('APP-AI-MCP-RBAC-012: an update tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and the row is unchanged', async () => {
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const refused = await mcpClient.callToolRaw('kb_documents_update', {
            id: refundId,
            body: 'Refunds are no longer offered',
          })
          expect(answerOf(refused)).toEqual(unknownTool('kb_documents_update'))
          const row = await executeQuery('SELECT body FROM documents WHERE id = $1', [refundId])
          expect(row.rows[0]?.body).toBe('Refunds within 30 days')
          await mcpClient.connect('http', asApiKey(adminKey.key))
          await mcpClient.callTool('kb_documents_update', {
            id: refundId,
            body: 'Refunds within 45 days',
          })
          const afterAdmin = await executeQuery('SELECT body FROM documents WHERE id = $1', [
            refundId,
          ])
          expect(afterAdmin.rows[0]?.body).toBe('Refunds within 45 days')
        })

        await test.step('APP-AI-MCP-RBAC-013: a delete tool of a role that table permissions do not admit is answered exactly as a tool the server does not have, and the row survives', async () => {
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const refused = await mcpClient.callToolRaw('kb_documents_delete', { id: travelId })
          expect(answerOf(refused)).toEqual(unknownTool('kb_documents_delete'))
          const row = await executeQuery('SELECT deleted_at FROM documents WHERE id = $1', [
            travelId,
          ])
          expect(row.rows[0]?.deleted_at).toBeNull()
          await mcpClient.connect('http', asApiKey(adminKey.key))
          await mcpClient.callTool('kb_documents_delete', { id: travelId })
          const afterAdmin = await executeQuery('SELECT deleted_at FROM documents WHERE id = $1', [
            travelId,
          ])
          expect(afterAdmin.rows[0]?.deleted_at).not.toBeNull()
        })
      }

      // ── Story 3: APP-AI-MCP-RBAC-REGRESSION-3
      {
        const { bob, alice, bobTeamId, bobPrivateId, aliceNoteId } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-3: MCP write tools honour row-level write, delete and create rules', async () => {
            // GIVEN: Bob and Alice (Alice last, so `request` is hers), Bob's team and
            // private notes, and Alice's own note
            await startServerWithSchema(teamDeskSchema, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
            await createApiKey({ name: 'mcp-bob' })
            const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
            const aliceKey = await createApiKey({ name: 'mcp-alice' })
            const inserted = await executeQuery(
              `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Q3 hiring plan', 'team', '${bob.user.id}'),
          ('Salary review draft', 'private', '${bob.user.id}'),
          ('My follow-ups', 'private', '${alice.user.id}')
         RETURNING id`
            )
            const bobTeamId = inserted.rows[0]?.id as number | string
            const bobPrivateId = inserted.rows[1]?.id as number | string
            const aliceNoteId = inserted.rows[2]?.id as number | string
            await mcpClient.connect('http', asApiKey(aliceKey.key))
            return { bob, alice, bobTeamId, bobPrivateId, aliceNoteId }
          })

        await test.step('APP-AI-MCP-RBAC-014: update tool refuses a row the row-level write rule excludes and leaves it unchanged, as the records API does', async () => {
          const rest = await request.patch(`/api/tables/notes/records/${bobTeamId}`, {
            data: { fields: { title: 'Rewritten over REST' } },
          })
          expect(rest.status()).toBe(404)
          const refused = await mcpClient.callToolRaw('desk_notes_update', {
            id: bobTeamId,
            title: 'Hiring freeze',
          })
          expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
            'Resource not found'
          )
          const refusedHidden = await mcpClient.callToolRaw('desk_notes_update', {
            id: bobPrivateId,
            visibility: 'team',
          })
          expect(mcpClient.expectJsonRpcError(refusedHidden, -32_603).error.message).toBe(
            'Resource not found'
          )
          expect(JSON.stringify(refusedHidden)).not.toContain('Salary review draft')
          const bobRows = await executeQuery(
            'SELECT title, visibility FROM notes WHERE id IN ($1, $2) ORDER BY id',
            [bobTeamId, bobPrivateId]
          )
          expect(bobRows.rows).toEqual([
            { title: 'Q3 hiring plan', visibility: 'team' },
            { title: 'Salary review draft', visibility: 'private' },
          ])
          await mcpClient.callTool('desk_notes_update', {
            id: aliceNoteId,
            title: 'Follow-ups, done',
          })
          const own = await executeQuery('SELECT title FROM notes WHERE id = $1', [aliceNoteId])
          expect(own.rows[0]?.title).toBe('Follow-ups, done')
        })

        await test.step('APP-AI-MCP-RBAC-015: delete tool refuses a row the row-level delete rule excludes and the row survives, as the records API does', async () => {
          const rest = await request.delete(`/api/tables/notes/records/${bobTeamId}`)
          expect(rest.status()).toBe(404)
          const hiddenRead = await mcpClient.callToolRaw('desk_notes_read', { id: bobPrivateId })
          expect(JSON.stringify(hiddenRead)).not.toContain('Salary review draft')
          for (const id of [bobPrivateId, bobTeamId]) {
            const refused = await mcpClient.callToolRaw('desk_notes_delete', { id })
            expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
              'Resource not found'
            )
          }
          const bobRows = await executeQuery(
            'SELECT deleted_at FROM notes WHERE id IN ($1, $2) ORDER BY id',
            [bobTeamId, bobPrivateId]
          )
          expect(bobRows.rows.map((row) => row.deleted_at)).toEqual([null, null])
          await mcpClient.callTool('desk_notes_delete', { id: aliceNoteId })
          const own = await executeQuery('SELECT deleted_at FROM notes WHERE id = $1', [
            aliceNoteId,
          ])
          expect(own.rows[0]?.deleted_at).not.toBeNull()
        })

        await test.step('APP-AI-MCP-RBAC-016: create tool refuses a row the row-level create rule excludes and writes nothing, as the records API does', async () => {
          const rest = await request.post('/api/tables/notes/records', {
            data: {
              fields: { title: 'Filed over REST', visibility: 'team', owner_id: bob.user.id },
            },
          })
          expect(rest.status()).toBe(404)
          const refused = await mcpClient.callToolRaw('desk_notes_create', {
            title: 'Bob approves the budget',
            visibility: 'team',
            owner_id: bob.user.id,
          })
          expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
            'Resource not found'
          )
          const forged = await executeQuery(
            "SELECT COUNT(*) AS n FROM notes WHERE title = 'Bob approves the budget'"
          )
          expect(Number(forged.rows[0]?.n)).toBe(0)
          await mcpClient.callTool('desk_notes_create', {
            title: 'Budget questions for Bob',
            visibility: 'team',
            owner_id: alice.user.id,
          })
          const own = await executeQuery(
            "SELECT owner_id FROM notes WHERE title = 'Budget questions for Bob'"
          )
          expect(own.rows[0]?.owner_id).toBe(alice.user.id)
        })
      }

      // ── Story 4: APP-AI-MCP-RBAC-REGRESSION-4
      {
        const { bob, alice, noteId } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-4: an MCP write is checked against the row it would leave behind', async () => {
            await startServerWithSchema(teamDeskSchema, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const bob = await createAuthenticatedMember({ email: 'bob@desk.example.com' })
            const alice = await createAuthenticatedMember({ email: 'alice@desk.example.com' })
            const aliceKey = await createApiKey({ name: 'mcp-alice' })
            const inserted = await executeQuery(
              `INSERT INTO notes (title, visibility, owner_id) VALUES
          ('Reference checks for the new hire', 'private', '${alice.user.id}')
         RETURNING id`
            )
            const noteId = inserted.rows[0]?.id as number | string
            await mcpClient.connect('http', asApiKey(aliceKey.key))
            return { bob, alice, noteId }
          })

        await test.step('APP-AI-MCP-RBAC-017: handing the note to Bob is refused', async () => {
          const refused = await mcpClient.callToolRaw('desk_notes_update', {
            id: noteId,
            owner_id: bob.user.id,
          })
          expect(mcpClient.expectJsonRpcError(refused, -32_603).error.message).toBe(
            'Resource not found'
          )
          const stored = await executeQuery('SELECT owner_id FROM notes WHERE id = $1', [noteId])
          expect(stored.rows[0]?.owner_id).toBe(alice.user.id)
        })

        // Same desk, with Alice connected and her session on `request`.
        await test.step('APP-AI-MCP-RBAC-029: the read tool answers a stored row the row-level read rule hides exactly as an id no row holds, as the records API does', async () => {
          // GIVEN: Bob's private note, hidden from Alice, and an id no note holds
          const inserted = await executeQuery(
            `INSERT INTO notes (title, visibility, owner_id)
             VALUES ('Salary review draft', 'private', $1) RETURNING id`,
            [bob.user.id]
          )
          const bobPrivateId = String(inserted.rows[0]?.id)
          const missingId = '987654'
          // AND: the records API answers Alice 404 for both, with the same body
          const restHidden = await request.get(`/api/tables/notes/records/${bobPrivateId}`)
          const restMissing = await request.get(`/api/tables/notes/records/${missingId}`)
          expect(restHidden.status()).toBe(404)
          expect(await restHidden.json()).toEqual(await restMissing.json())
          // WHEN: Alice reads both through the read tool
          const hidden = await mcpClient.callToolRaw('desk_notes_read', { id: bobPrivateId })
          const missing = await mcpClient.callToolRaw('desk_notes_read', { id: missingId })
          // THEN: both get the same refusal, and nothing of Bob's note
          const hiddenError = mcpClient.expectJsonRpcError(hidden, -32_603).error
          const missingError = mcpClient.expectJsonRpcError(missing, -32_603).error
          expect(hiddenError.message).toBe('Resource not found')
          expect({ code: hiddenError.code, message: hiddenError.message }).toEqual({
            code: missingError.code,
            message: missingError.message,
          })
          expect(JSON.stringify(hidden)).not.toContain('Salary review draft')
          // AND (control): Alice reads her own note through the same tool
          const own = await mcpClient.callTool('desk_notes_read', { id: noteId })
          expect(JSON.stringify(own.content)).toContain('Reference checks for the new hire')
        })
      }

      // ── Story 5: APP-AI-MCP-RBAC-REGRESSION-5
      {
        const { daveId } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-5: an MCP write of a field its caller may not read is refused', async () => {
            await startServerWithSchema(blindWriteEmployeesApp, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const seeded = await executeQuery(
              "INSERT INTO employees (name, salary, grade) VALUES ('Dave Martin', 42000, 'B') RETURNING id"
            )
            const daveId = seeded.rows[0]?.id as number | string
            await createAuthenticatedMember({ email: 'paula@crm.example' })
            const memberKey = await createApiKey({ name: 'mcp-member' })
            await mcpClient.connect('http', asApiKey(memberKey.key))
            return { daveId }
          })

        await test.step('APP-AI-MCP-RBAC-018: a member-role create or update naming a field the member may not read, which has no write rule, is answered -32603 Resource not found as a write rule refuses it, and the value is not stored', async () => {
          const created = mcpClient.expectJsonRpcError(
            await mcpClient.callToolRaw('crm_employees_create', {
              name: 'Farid Haddad',
              salary: 99_000,
            }),
            -32_603
          )
          expect(created.error.message).toBe('Resource not found')
          const updated = mcpClient.expectJsonRpcError(
            await mcpClient.callToolRaw('crm_employees_update', { id: daveId, salary: 98_000 }),
            -32_603
          )
          expect(updated.error.message).toBe('Resource not found')
          const dave = await executeQuery('SELECT salary FROM employees WHERE id = $1', [daveId])
          expect(Number(dave.rows[0]?.salary)).toBe(42_000)
        })
      }

      // ── Story 6: APP-AI-MCP-RBAC-REGRESSION-6
      {
        const { cast } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-6: the MCP list tool of a table serves exactly the callers its records serve', async () => {
            await startServerWithSchema(PARITY_DESK_APP as never, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const cast = await enrolParityCast({
              request,
              executeQuery,
              signIn,
              createAuthenticatedAdmin,
              createCaller: createAuthenticatedMember,
            })
            await executeQuery([
              "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')",
              "INSERT INTO tasks (id, title, status) VALUES ('t1', 'Call the landlord', 'open')",
            ])
            return { cast }
          })

        await test.step('APP-AI-MCP-RBAC-019: an assignment role serves the row-level table, a group both, a withdrawn grant neither', async () => {
          await signInAsParityCaller(signIn, cast, 'removed')
          expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
          await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
          const answers = await askEveryParityCaller(signIn, cast, async (caller) => {
            const key = await createApiKey({ name: `mcp-${caller}` })
            await mcpClient.connect('http', asApiKey(key.key))
            const casesTool = await mcpClient.callToolRaw('desk_cases_list', {})
            const tasksTool = await mcpClient.callToolRaw('desk_tasks_list', {})
            return [
              'error' in casesTool ? 'refused' : 'served',
              'error' in tasksTool ? 'refused' : 'served',
            ]
          })
          expect(answers).toEqual({
            assigned: ['served', 'refused'],
            groupMember: ['served', 'served'],
            nonMember: ['refused', 'refused'],
            otherGroup: ['refused', 'refused'],
            removed: ['refused', 'refused'],
          })
        })

        await test.step('APP-AI-MCP-RBAC-028: tools/list offers the write tools of a table to each caller exactly as her role and groups admit her', async () => {
          // Re-boot: a fresh in-memory sign-in rate-limit budget for five more sign-ins
          await startServerWithSchema(PARITY_DESK_APP as never, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          const cast = await enrolParityCast({
            request,
            executeQuery,
            signIn,
            createAuthenticatedAdmin,
            createCaller: createAuthenticatedMember,
          })
          await executeQuery(
            "INSERT INTO tasks (id, title, status) VALUES ('t1', 'Call the landlord', 'open')"
          )
          await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
          const offered = await askEveryParityCaller(signIn, cast, async (caller) => {
            const key = await createApiKey({ name: `mcp-tools-${caller}` })
            await mcpClient.connect('http', asApiKey(key.key))
            return offeredTools((await mcpClient.listTools()).tools)
              .filter((name) => name.startsWith('desk_tasks_'))
              .toSorted()
          })
          expect(offered).toEqual({
            assigned: [],
            groupMember: [
              'desk_tasks_create',
              'desk_tasks_delete',
              'desk_tasks_list',
              'desk_tasks_read',
              'desk_tasks_update',
            ],
            nonMember: [],
            otherGroup: [],
            removed: [],
          })
        })
      }

      // ── Story 7: APP-AI-MCP-RBAC-REGRESSION-7
      {
        const { marchId, memberKey } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-7: an MCP update or delete on a table its caller may not read answers as for a missing record and writes nothing', async () => {
            await startServerWithSchema(unreadableMinutesApp, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const seeded = await executeQuery(
              "INSERT INTO minutes (title, summary) VALUES ('March board meeting', 'Merger talks with Harbour Logistics') RETURNING id"
            )
            const marchId = seeded.rows[0]?.id as number | string
            await createAuthenticatedMember({ email: 'maya@board.example' })
            const memberKey = await createApiKey({ name: 'mcp-member' })
            await mcpClient.connect('http', asApiKey(memberKey.key))
            return { marchId, memberKey }
          })

        await test.step('APP-AI-MCP-RBAC-020: a stored minute is updated and deleted exactly as a missing one, and stays untouched', async () => {
          const missingUpdate = answerOf(
            await mcpClient.callToolRaw('crm_minutes_update', { id: 999_999, title: 'Renamed' })
          )
          const missingDelete = answerOf(
            await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 })
          )
          expect(missingDelete).toEqual({ error: { code: -32_603, message: 'Resource not found' } })
          expect(
            answerOf(
              await mcpClient.callToolRaw('crm_minutes_update', { id: marchId, title: 'Renamed' })
            )
          ).toEqual(missingUpdate)
          expect(
            answerOf(await mcpClient.callToolRaw('crm_minutes_delete', { id: marchId }))
          ).toEqual(missingDelete)
          const stored = await executeQuery('SELECT title, deleted_at FROM minutes')
          expect(stored.rows).toEqual([{ title: 'March board meeting', deleted_at: null }])
        })

        // Same minutes, with Maya's member key; an admin joins here.
        await test.step('APP-AI-MCP-RBAC-031: a delete tool naming an id no row holds is refused -32603 Resource not found, as the records API answers 404, for an admin and on a table its caller may write without reading', async () => {
          await createAuthenticatedAdmin({ email: 'ines@board.example' })
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          const notFound = { error: { code: -32_603, message: 'Resource not found' } }
          // GIVEN: the records API answers the admin 404 for a minute that does not exist
          expect((await request.delete('/api/tables/minutes/records/999999')).status()).toBe(404)
          // WHEN/THEN: the admin's delete tool refuses it with the same wording
          await mcpClient.connect('http', asApiKey(adminKey.key))
          expect(
            answerOf(await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 }))
          ).toEqual(notFound)
          // AND: Maya gets that same refusal for the missing minute and for the stored one
          await mcpClient.connect('http', asApiKey(memberKey.key))
          expect(
            answerOf(await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 }))
          ).toEqual(notFound)
          expect(
            answerOf(await mcpClient.callToolRaw('crm_minutes_delete', { id: marchId }))
          ).toEqual(notFound)
          const untouched = await executeQuery('SELECT deleted_at FROM minutes WHERE id = $1', [
            marchId,
          ])
          expect(untouched.rows).toEqual([{ deleted_at: null }])
          // AND (control): the admin deletes the stored minute through the same tool
          await mcpClient.connect('http', asApiKey(adminKey.key))
          await mcpClient.callTool('crm_minutes_delete', { id: marchId })
          const deleted = await executeQuery('SELECT deleted_at FROM minutes WHERE id = $1', [
            marchId,
          ])
          expect(deleted.rows[0]?.deleted_at).not.toBeNull()
        })
      }

      // ── Story 8: APP-AI-MCP-RBAC-REGRESSION-8
      {
        await test.step('APP-AI-MCP-RBAC-REGRESSION-8: an MCP write cannot tell a link its caller may not read from a missing one', async () => {
          await startServerWithSchema(linkedCallsApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          const { user: nadia } = await createAuthenticatedMember({ email: 'nadia@sales.example' })
          await executeQuery([
            `INSERT INTO accounts (id, company, owner_id) VALUES (100, 'Harbor Logistics', '${nadia.id}'), (101, 'Northwind Bakery', 'another-rep')`,
            "INSERT INTO matters (id, title) VALUES (100, 'Northwind contract dispute')",
          ])
          const memberKey = await createApiKey({ name: 'mcp-rep' })
          await mcpClient.connect('http', asApiKey(memberKey.key))
        })

        await test.step('APP-AI-MCP-RBAC-021: a hidden link is answered as a missing one, and nothing is written', async () => {
          const missing = answerOf(
            await mcpClient.callToolRaw('sales_calls_create', {
              summary: 'Pricing',
              account: 999_999,
            })
          )
          const hidden = answerOf(
            await mcpClient.callToolRaw('sales_calls_create', { summary: 'Pricing', account: 101 })
          )
          const missingMatter = answerOf(
            await mcpClient.callToolRaw('sales_calls_create', { summary: 'Legal', matter: 999_999 })
          )
          const hiddenMatter = answerOf(
            await mcpClient.callToolRaw('sales_calls_create', { summary: 'Legal', matter: 100 })
          )
          expect(hidden).toEqual(missing)
          expect(hiddenMatter).toEqual(missingMatter)
          expect((await executeQuery('SELECT id FROM calls')).rows).toEqual([])
        })
      }

      // ── Story 9: an MCP write over a unique value its caller may not read
      {
        const alice = { id: '' }

        await test.step('APP-AI-MCP-RBAC-REGRESSION-9: an MCP write cannot tell a value held out of sight from a write out of reach', async () => {
          await startServerWithSchema(ownedContactsApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          const seeded = await seedOwnedContacts({
            createAuthenticatedMember,
            createApiKey,
            executeQuery,
            connect: (key) => mcpClient.connect('http', asApiKey(key)),
          })
          alice.id = seeded.aliceId
        })

        await test.step("APP-AI-MCP-RBAC-022: a create or update over a hidden contact's address is refused as out of reach, a reader still gets the conflict", async () => {
          const outOfReach = answerOf(
            await mcpClient.callToolRaw('book_contacts_update', { id: 999_999, full_name: 'X' })
          )
          const hidden = answerOf(
            await mcpClient.callToolRaw('book_contacts_create', {
              email: 'dana@studio.example',
              owner_id: alice.id,
            })
          )
          expect(hidden).toEqual(outOfReach)
          const visible = await mcpClient.callToolRaw('book_contacts_update', {
            id: 103,
            email: 'elena@studio.example',
          })
          expect(mcpClient.expectJsonRpcError(visible, -32_603).error.message).toBe(
            'Resource already exists'
          )
          expect((await executeQuery('SELECT id FROM contacts')).rows).toHaveLength(3)
        })
      }

      // ── Story 10: APP-AI-MCP-RBAC-REGRESSION-10, the quote desk a grant opens
      {
        const desk = {
          ids: {} as Readonly<Record<string, string>>,
          keys: { admin: '', hugo: '', nina: '' },
        }

        await test.step('APP-AI-MCP-RBAC-REGRESSION-10: an MCP write on a quote her list does not admit cannot tell it from a missing one', async () => {
          await startServerWithSchema(scopedQuoteDeskApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          const seeded = await seedScopedQuoteDesk({
            request,
            signIn,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createApiKey,
          })
          desk.ids = seeded.ids
          desk.keys = seeded.keys
          await mcpClient.connect('http', asApiKey(seeded.keys.hugo))
        })

        await test.step('APP-AI-MCP-RBAC-025: an update and a delete of a quote he may not list answer as a missing quote, and nothing is written', async () => {
          const missingUpdate = answerOf(
            await mcpClient.callToolRaw('atelier_quotes_update', {
              id: MISSING_QUOTE_ID,
              amount: 1,
            })
          )
          const missingDelete = answerOf(
            await mcpClient.callToolRaw('atelier_quotes_delete', { id: MISSING_QUOTE_ID })
          )
          expect(
            answerOf(
              await mcpClient.callToolRaw('atelier_quotes_update', {
                id: desk.ids['DV-2026-0072'],
                amount: 1,
              })
            )
          ).toEqual(missingUpdate)
          expect(
            answerOf(
              await mcpClient.callToolRaw('atelier_quotes_delete', { id: desk.ids['DV-2026-0081'] })
            )
          ).toEqual(missingDelete)
          const stored = await executeQuery(
            "SELECT amount, deleted_at FROM quotes WHERE reference IN ('DV-2026-0072', 'DV-2026-0081') ORDER BY reference"
          )
          expect(stored.rows.map((row) => [Number(row.amount), row.deleted_at])).toEqual([
            [9800, null],
            [12_300, null],
          ])
        })

        await test.step('APP-AI-MCP-RBAC-023: tools/list offers no read tool of a table her list admits no row of', async () => {
          const hugos = offeredTools((await mcpClient.listTools()).tools)
          expect(hugos).toEqual(
            expect.arrayContaining(['atelier_quotes_list', 'atelier_quotes_read'])
          )
          expect(
            hugos.filter(
              (name) => name.startsWith('atelier_suppliers_') || name.startsWith('atelier_payroll_')
            )
          ).toEqual([])
          await mcpClient.connect('http', asApiKey(desk.keys.nina))
          const ninas = offeredTools((await mcpClient.listTools()).tools)
          expect(ninas.filter((name) => name.endsWith('_list') || name.endsWith('_read'))).toEqual(
            []
          )
          expect(ninas).toEqual(expect.arrayContaining(['atelier_quotes_update']))
        })

        await test.step('APP-AI-MCP-RBAC-024: a read tool of a table her list admits no row of answers as a tool the server does not have', async () => {
          for (const name of [
            'atelier_warehouses_list',
            'atelier_payroll_list',
            'atelier_quotes_list',
            'atelier_suppliers_list',
          ]) {
            expect(answerOf(await mcpClient.callToolRaw(name, {}))).toEqual(unknownTool(name))
          }
          await mcpClient.connect('http', asApiKey(desk.keys.hugo))
          expect(answerOf(await mcpClient.callToolRaw('atelier_suppliers_list', {}))).toEqual(
            unknownTool('atelier_suppliers_list')
          )
          const listed = JSON.stringify(
            answerOf(await mcpClient.callToolRaw('atelier_quotes_list', {}))
          )
          expect(listed).toContain('DV-2026-0142')
          expect(listed).not.toContain('DV-2026-0072')
        })
      }

      // ── Story 11: the books, where a write tool exists exactly where the write is admitted
      {
        const { adminKey, viewerKey, memberKey, rentId } =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-11: an MCP write tool exists for a caller exactly where her permissions admit the write', async () => {
            await startServerWithSchema(ledgerBooksApp, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const seeded = await executeQuery(
              "INSERT INTO ledger (entry, counterparty, amount) VALUES ('Office rent, October', 'Bailleur Martin SCI', 2400) RETURNING id"
            )
            const rentId = seeded.rows[0]?.id as number | string
            await createAuthenticatedAdmin({ email: 'claire@books.example' })
            const adminKey = await createApiKey({ name: 'mcp-claire' })
            await createAuthenticatedViewer({ email: 'victor@books.example' })
            const viewerKey = await createApiKey({ name: 'mcp-victor' })
            await createAuthenticatedMember({ email: 'malik@books.example' })
            const memberKey = await createApiKey({ name: 'mcp-malik' })
            return { adminKey, viewerKey, memberKey, rentId }
          })

        await test.step('APP-AI-MCP-RBAC-026: tools/list offers a write tool only where table permissions admit that write', async () => {
          expect((await request.get('/api/tables/ledger/records')).status()).toBe(404)
          const restWrite = await request.post('/api/tables/ledger/records', {
            data: { fields: { entry: 'Office rent, October', amount: 2400 } },
          })
          expect(restWrite.status()).toBe(404)
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const claires = (await mcpClient.listTools()).tools
          await mcpClient.connect('http', asApiKey(viewerKey.key))
          const victors = (await mcpClient.listTools()).tools
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const maliks = (await mcpClient.listTools()).tools
          expect(offeredTools(claires)).toEqual(
            expect.arrayContaining([
              'books_ledger_list',
              'books_ledger_read',
              'books_ledger_create',
              'books_ledger_update',
              'books_receipts_create',
            ])
          )
          expect(offeredTools(maliks).filter((name) => name.startsWith('books_ledger_'))).toEqual(
            []
          )
          expect(JSON.stringify(maliks)).not.toContain('counterparty')
          expect(offeredTools(maliks)).toContain('books_receipts_create')
          expect(
            offeredTools(victors).filter(
              (name) => name.startsWith('books_ledger_') || name === 'books_receipts_create'
            )
          ).toEqual([])
        })

        await test.step('APP-AI-MCP-RBAC-027: a call to a write tool its caller is not admitted to is answered exactly as a tool the server does not have, and nothing is written', async () => {
          await mcpClient.connect('http', asApiKey(memberKey.key))
          expect(
            answerOf(
              await mcpClient.callToolRaw('books_payables_create', { entry: 'Printer toner' })
            )
          ).toEqual(unknownTool('books_payables_create'))
          const memberCreate = answerOf(
            await mcpClient.callToolRaw('books_ledger_create', {
              entry: 'Consulting fee',
              counterparty: 'Malik Consulting',
              amount: 9000,
            })
          )
          const memberUpdate = answerOf(
            await mcpClient.callToolRaw('books_ledger_update', { id: rentId, amount: 1 })
          )
          await mcpClient.connect('http', asApiKey(viewerKey.key))
          const viewerCreate = answerOf(
            await mcpClient.callToolRaw('books_ledger_create', { entry: 'Lunch', amount: 40 })
          )
          const viewerFiling = answerOf(
            await mcpClient.callToolRaw('books_receipts_create', { reference: 'R-0117' })
          )
          expect(memberCreate).toEqual(unknownTool('books_ledger_create'))
          expect(memberUpdate).toEqual(unknownTool('books_ledger_update'))
          expect(viewerCreate).toEqual(unknownTool('books_ledger_create'))
          expect(viewerFiling).toEqual(unknownTool('books_receipts_create'))
          const ledger = await executeQuery('SELECT entry, amount FROM ledger ORDER BY id')
          expect(ledger.rows.map((row) => [row.entry, Number(row.amount)])).toEqual([
            ['Office rent, October', 2400],
          ])
          const receipts = await executeQuery('SELECT COUNT(*) AS n FROM receipts')
          expect(Number(receipts.rows[0]?.n)).toBe(0)
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const filed = await mcpClient.callToolRaw('books_receipts_create', {
            reference: 'R-0118',
            note: 'Taxi to the auditor',
          })
          expect('error' in filed, JSON.stringify(filed)).toBe(false)
          const afterFiling = await executeQuery('SELECT reference FROM receipts')
          expect(afterFiling.rows.map((row) => row.reference)).toEqual(['R-0118'])
        })
      }

      // ── Story 12: APP-AI-MCP-RBAC-REGRESSION-12
      {
        await test.step('APP-AI-MCP-RBAC-REGRESSION-12: every role gets the same answer over MCP as over the records API, with either credential', async () => {
          await startServerWithSchema(ledgerParityApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
        })

        await test.step('APP-AI-MCP-RBAC-030: for an admin, a member, a viewer and a custom role, MCP with an API key and MCP with an OAuth token answer every table, field and row question exactly as the records API does', async () => {
          await expectEveryRoleAnsweredAsTheRecordsApi({
            request,
            signIn,
            executeQuery,
            mcpClient,
            oauthClient,
            createApiKey,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createAuthenticatedViewer,
          })
        })
      }

      // ── Story 13: APP-AI-MCP-RBAC-REGRESSION-13
      {
        await test.step('APP-AI-MCP-RBAC-REGRESSION-13: every tool, grant and write rule answers over MCP as over the records API', async () => {
          await startServerWithSchema(officeParityApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
        })

        await test.step('APP-AI-MCP-RBAC-032: for an admin, a member in a group, a member outside it and a viewer, each MCP credential is offered every tool exactly where the records API allows its call, and answers a viewer write grant, a group grant, a create row rule and a field write rule with the same outcome and the same stored values', async () => {
          await expectOfficeAnsweredAsTheRecordsApi({
            request,
            signIn,
            executeQuery,
            mcpClient,
            oauthClient,
            createApiKey,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createAuthenticatedViewer,
          })
        })
      }

      // ── Story 14: APP-AI-MCP-RBAC-REGRESSION-14
      {
        await test.step('APP-AI-MCP-RBAC-REGRESSION-14: a table is offered by its permissions, whatever words its name holds', async () => {
          await startServerWithSchema(teamBoardApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          await executeQuery([
            "INSERT INTO my_action_items (title) VALUES ('Renew the office lease')",
            "INSERT INTO ops_system_notes (title) VALUES ('Backup restored on Monday')",
          ])
        })

        await test.step('APP-AI-MCP-RBAC-033: a table whose name holds action or system is offered its list and read tools wherever the records API lets the caller read it, a member and a viewer included', async () => {
          const people = [
            {
              email: 'marc@team.example',
              password: 'Team-Member-2026!',
              create: createAuthenticatedMember,
            },
            {
              email: 'vera@team.example',
              password: 'Team-Viewer-2026!',
              create: createAuthenticatedViewer,
            },
          ]
          for (const person of people) {
            await person.create({ email: person.email, password: person.password })
            const key = await createApiKey({ name: `mcp-${person.email}` })
            await signIn({ email: person.email, password: person.password })
            expect((await request.get('/api/tables/my_action_items/records')).status()).toBe(200)
            expect((await request.get('/api/tables/ops_system_notes/records')).status()).toBe(200)
            await mcpClient.connect('http', asApiKey(key.key))
            const tools = offeredTools((await mcpClient.listTools()).tools)
            expect(tools, person.email).toEqual(
              expect.arrayContaining([
                'team_my_action_items_list',
                'team_my_action_items_read',
                'team_ops_system_notes_list',
                'team_ops_system_notes_read',
              ])
            )
            const items = await mcpClient.callTool('team_my_action_items_list', { limit: 10 })
            expect(items.content[0]?.text ?? '', person.email).toContain('Renew the office lease')
            const notes = await mcpClient.callTool('team_ops_system_notes_list', { limit: 10 })
            expect(notes.content[0]?.text ?? '', person.email).toContain(
              'Backup restored on Monday'
            )
          }
        })
      }

      // ── Story 15: APP-AI-MCP-RBAC-REGRESSION-15
      {
        const claire = { email: 'claire@crm.example', password: 'Claire-Admin-2026!' }
        const marc = { email: 'marc@crm.example', password: 'Marc-Member-2026!' }

        const claireKey =
          await test.step('APP-AI-MCP-RBAC-REGRESSION-15: an OAuth connection is offered the app, not the operator console', async () => {
            await startServerWithSchema(consoleBookApp, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            await createAuthenticatedMember({ ...marc, name: 'Marc Dupont' })
            await createAuthenticatedAdmin({ ...claire, name: 'Claire Martin' })
            return (await createApiKey({ name: 'claire-ops-key' })).key
          })

        await test.step('APP-AI-MCP-RBAC-034: an administrator connected by OAuth is offered her app tools and none of the console tools, which her API key keeps and her token may still call', async () => {
          const token = await acquireOauthAccessToken(oauthClient, request)
          await mcpClient.connect('http', asApiKey(claireKey))
          const keyTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(keyTools).toContain('crm_admin_users_list')
          expect(keyTools).toContain('crm_config_read')

          await mcpClient.connect('http', asBearer(token))
          const oauthTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(oauthTools).toEqual(
            expect.arrayContaining([
              'crm_contacts_list',
              'crm_contacts_read',
              'crm_automation_weekly-summary',
            ])
          )
          expect(oauthTools).not.toContain('crm_action_tag-vip')
          expect(consoleToolsIn(oauthTools)).toEqual([])
          const directory = await mcpClient.callToolRaw('crm_admin_users_list', { limit: 10 })
          expect('error' in directory ? directory.error : undefined).toBeUndefined()
          expect(JSON.stringify(directory)).toContain(claire.email)
        })

        await test.step('APP-AI-MCP-RBAC-035: the console scope lists the console tools to an administrator and nothing more to a member', async () => {
          await mcpClient.connect(
            'http',
            asBearer(await acquireOauthAccessToken(oauthClient, request, 'openid console'))
          )
          const claireTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(claireTools).toEqual(
            expect.arrayContaining(['crm_contacts_list', 'crm_admin_users_list', 'crm_config_read'])
          )
          expect(claireTools.some((name) => name.startsWith('crm_auth_'))).toBe(true)
          expect(claireTools.some((name) => name.startsWith('crm_system_'))).toBe(true)

          await signIn(marc)
          await mcpClient.connect(
            'http',
            asBearer(await acquireOauthAccessToken(oauthClient, request, 'openid console'))
          )
          const marcTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(marcTools).toContain('crm_contacts_list')
          expect(consoleToolsIn(marcTools)).toEqual([])
          const refused = await mcpClient.callToolRaw('crm_admin_users_list', { limit: 10 })
          expect('error' in refused ? refused.error : undefined).toBeDefined()
          expect(JSON.stringify(refused)).not.toContain(claire.email)
        })

        await test.step('APP-AI-MCP-RBAC-036: a registered client naming no scope is granted the identity scopes, keeps no console tool on refresh, and cannot widen to console by refreshing', async () => {
          await signIn(claire)
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Pipeline desk assistant',
            redirectUris: [CONSOLE_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
            grantTypes: ['authorization_code', 'refresh_token'],
          })
          const silent = await connectAsking(oauthClient, request, {
            clientId: client_id,
            redirectUri: CONSOLE_CALLBACK,
          })
          const granted = scopeList(silent.scope)
          expect(granted).toEqual(expect.arrayContaining(['openid', 'offline_access']))
          expect(granted).not.toContain('console')
          await mcpClient.connect('http', asBearer(silent.accessToken))
          const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(silentTools).toContain('crm_contacts_list')
          expect(consoleToolsIn(silentTools)).toEqual([])

          const refreshed = await refreshAsking(request, silent)
          expect(refreshed.status()).toBe(200)
          const refreshedBody = (await refreshed.json()) as { access_token: string; scope?: string }
          expect(scopeList(refreshedBody.scope)).not.toContain('console')
          await mcpClient.connect('http', asBearer(refreshedBody.access_token))
          const refreshedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(consoleToolsIn(refreshedTools)).toEqual([])

          const widened = await refreshAsking(request, silent, 'openid console')
          expect(widened.status()).toBe(400)
          expect(((await widened.json()) as { error?: string }).error).toBe('invalid_scope')

          const named = await connectAsking(oauthClient, request, {
            clientId: client_id,
            redirectUri: CONSOLE_CALLBACK,
            scope: 'openid offline_access console',
          })
          expect(scopeList(named.scope)).toContain('console')
          await mcpClient.connect('http', asBearer(named.accessToken))
          const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(namedTools).toEqual(
            expect.arrayContaining(['crm_admin_users_list', 'crm_config_read'])
          )
        })

        await test.step('APP-AI-MCP-RBAC-038: a client registered before console existed is granted console when it names it, without registering again', async () => {
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Ops assistant',
            redirectUris: [CONSOLE_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
            grantTypes: ['authorization_code', 'refresh_token'],
          })
          await executeQuery(
            `UPDATE auth.oauth_client
             SET scopes = ARRAY['openid', 'profile', 'email', 'offline_access']
             WHERE client_id = $1`,
            [client_id]
          )
          const named = await connectAsking(oauthClient, request, {
            clientId: client_id,
            redirectUri: CONSOLE_CALLBACK,
            scope: 'openid offline_access console',
          })
          expect(scopeList(named.scope)).toContain('console')
          await mcpClient.connect('http', asBearer(named.accessToken))
          const tools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(tools).toEqual(
            expect.arrayContaining(['crm_contacts_list', 'crm_admin_users_list', 'crm_config_read'])
          )

          const pkce = await generatePkcePair()
          const unknown = await request.get(
            `/api/auth/oauth2/authorize?${new URLSearchParams({
              response_type: 'code',
              client_id,
              redirect_uri: CONSOLE_CALLBACK,
              scope: 'openid payroll:export',
              code_challenge: pkce.codeChallenge,
              code_challenge_method: 'S256',
            }).toString()}`,
            { maxRedirects: 0 }
          )
          expect(unknown.headers()['location'] ?? '').toContain('error=invalid_scope')
        })

        await test.step('APP-AI-MCP-RBAC-039: the consent screen words the console scope for an administrator, and tells a member it adds nothing for her account', async () => {
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Ops assistant',
            redirectUris: [CONSOLE_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const resource = await discoverMcpResourceIdentifier(request)
          await page.goto(await consoleAuthorizeLink(client_id, resource))
          await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toBeVisible()
          await expect(page.getByText('console', { exact: true }).first()).toBeVisible()
          await expect(page.getByText(CONSOLE_SCOPE_MEMBER_EN)).toHaveCount(0)

          await signIn(marc)
          await page.goto(await consoleAuthorizeLink(client_id, resource))
          await expect(page.getByText(CONSOLE_SCOPE_MEMBER_EN)).toBeVisible()
          await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toHaveCount(0)
        })

        await test.step('APP-AI-MCP-RBAC-044: an authorisation starts only at the authorize address opened in the browser: no pushed request is advertised or served, a request_uri is refused, and a posted form is refused 405 while the same request opened reaches the consent screen', async () => {
          await signIn(claire)
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Ops assistant',
            redirectUris: [CONSOLE_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const resource = await discoverMcpResourceIdentifier(request)
          const pkce = await generatePkcePair()
          const askingConsole = {
            response_type: 'code',
            client_id,
            redirect_uri: CONSOLE_CALLBACK,
            scope: 'openid console',
            state: 'one-door-state',
            code_challenge: pkce.codeChallenge,
            code_challenge_method: 'S256',
            resource,
          }
          const metadata = (await (
            await request.get('/.well-known/oauth-authorization-server')
          ).json()) as Readonly<Record<string, unknown>>
          expect(metadata['pushed_authorization_request_endpoint']).toBeUndefined()
          expect(metadata['require_pushed_authorization_requests']).not.toBe(true)
          expect(metadata['request_uri_parameter_supported']).toBe(false)
          const pushed = await request.post('/api/auth/oauth2/par', {
            form: askingConsole,
            maxRedirects: 0,
          })
          expect(pushed.status()).toBe(404)
          const byReference = await request.get(
            `/api/auth/oauth2/authorize?${new URLSearchParams({
              client_id,
              request_uri: 'urn:ietf:params:oauth:request_uri:ops-assistant-console',
            }).toString()}`,
            { maxRedirects: 0 }
          )
          const byReferenceLocation = byReference.headers()['location'] ?? ''
          expect(byReferenceLocation).toContain('error=request_uri_not_supported')
          expect(byReferenceLocation).not.toContain('code=')
          const posted = await request.post('/api/auth/oauth2/authorize', {
            form: askingConsole,
            maxRedirects: 0,
          })
          expect(posted.status()).toBe(405)
          expect(posted.headers()['allow']).toBe('GET')
          expect(posted.headers()['location']).toBeUndefined()
          const opened = await request.get(
            `/api/auth/oauth2/authorize?${new URLSearchParams(askingConsole).toString()}`,
            { maxRedirects: 0 }
          )
          expect(opened.status()).toBe(302)
          const openedLocation = opened.headers()['location'] ?? ''
          expect(openedLocation).toContain('/oauth/consent')
          expect(openedLocation).not.toContain('error=')
        })

        await test.step('APP-AI-MCP-RBAC-040: in a French app the consent screen describes the console scope in French', async () => {
          await startServerWithSchema(
            {
              ...consoleBookApp,
              languages: {
                default: 'fr',
                supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
              },
            },
            { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
          )
          await createAuthenticatedAdmin({ ...claire, name: 'Claire Martin' })
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Assistant d’exploitation',
            redirectUris: [CONSOLE_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const resource = await discoverMcpResourceIdentifier(request)
          await page.goto(await consoleAuthorizeLink(client_id, resource))
          await expect(page.getByText(CONSOLE_SCOPE_ADMIN_FR)).toBeVisible()
          await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toHaveCount(0)
        })

        // -037 and -041 share one document host and one spawned boot.
        const path = '/oauth/mcp-oauth-client-metadata'
        const opsPath = '/oauth/ops-assistant-metadata'
        const served = await startMetadataDocumentHost('claude-client.test', {
          [path]: { document: claudeHostedDocument },
          [opsPath]: {
            document: (opsId: string) => ({
              ...claudeHostedDocument(opsId),
              client_name: 'Ops assistant',
              scope: 'openid profile offline_access console',
            }),
          },
        })
        try {
          await test.step('APP-AI-MCP-RBAC-037: a client identified by its metadata document naming no scope is offered no console tool, before and after a refresh', async () => {
            const clientId = served.url(path)
            await startServerWithSchema(consoleBookApp, {
              mode: 'spawn',
              freshDatabase: true,
              env: { MCP_ENABLED: 'true', ...served.serverEnv },
            })
            await createAuthenticatedAdmin({ ...claire, name: 'Claire Martin' })
            const silent = await connectAsking(oauthClient, request, {
              clientId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
            })
            expect(scopeList(silent.scope)).not.toContain('console')
            await mcpClient.connect('http', asBearer(silent.accessToken))
            const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
            expect(silentTools).toContain('crm_contacts_list')
            expect(consoleToolsIn(silentTools)).toEqual([])

            const refreshed = await refreshAsking(request, silent)
            expect(refreshed.status()).toBe(200)
            const refreshedBody = (await refreshed.json()) as { access_token: string }
            await mcpClient.connect('http', asBearer(refreshedBody.access_token))
            const refreshedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
            expect(consoleToolsIn(refreshedTools)).toEqual([])

            const named = await connectAsking(oauthClient, request, {
              clientId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              scope: 'openid offline_access console',
            })
            await mcpClient.connect('http', asBearer(named.accessToken))
            const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
            expect(namedTools).toContain('crm_admin_users_list')
          })

          await test.step('APP-AI-MCP-RBAC-041: a metadata document listing console is accepted, stored without it, and granted console only when the authorisation names it', async () => {
            const opsId = served.url(opsPath)
            const silent = await connectAsking(oauthClient, request, {
              clientId: opsId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
            })
            const stored = await executeQuery(
              'SELECT scopes FROM auth.oauth_client WHERE client_id = $1',
              [opsId]
            )
            expect(stored.rows).toHaveLength(1)
            expect(
              (stored.rows[0] as { readonly scopes: ReadonlyArray<string> }).scopes
            ).not.toContain('console')
            expect(scopeList(silent.scope)).not.toContain('console')
            await mcpClient.connect('http', asBearer(silent.accessToken))
            const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
            expect(consoleToolsIn(silentTools)).toEqual([])

            const named = await connectAsking(oauthClient, request, {
              clientId: opsId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              scope: 'openid offline_access console',
            })
            await mcpClient.connect('http', asBearer(named.accessToken))
            const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
            expect(namedTools).toContain('crm_admin_users_list')
          })
        } finally {
          await served.close()
        }
      }

      // ── Story 9: one reach on every surface, with no AI-specific key (reboots onto the print studio)
      {
        const freshStudio: typeof startServerWithSchema = (schema, options) =>
          startServerWithSchema(schema, { ...options, freshDatabase: true })

        await test.step('APP-AI-MCP-RBAC-042: the consent screen and each Connected apps row name exactly what tools/list offers, for every role and access choice', async () => {
          await expectStudioSurfacesNameTheOfferedReach({
            ...{ page, request, mcpClient, oauthClient, startServerWithSchema: freshStudio },
            ...{ createAuthenticatedViewer, createAuthenticatedMember, createAuthenticatedAdmin },
          })
        })

        await test.step('APP-AI-MCP-RBAC-043: a custom role and a group member are offered exactly what REST admits, over an API key and over OAuth', async () => {
          await expectStudioToolsMatchRest({
            ...{ request, executeQuery, signIn, mcpClient, oauthClient, createApiKey },
            ...{ startServerWithSchema: freshStudio, createAuthenticatedAdmin },
            createAuthenticatedMember,
          })
        })
      }
    }
  )
})

/**
 * An MCP write of a field its caller may not read, which carries no `write`
 * rule. The records API's twin is `API-TABLES-PERMISSIONS-FIELD-020` to `-023`:
 * the MCP create and update tools ask the same `forbiddenWriteFields`, so they
 * admit the same blind write. The reference is `grade`, which the member reads
 * but whose `write` rule names admins only.
 */
const blindWriteEmployeesApp = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'employees',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'salary', type: 'number' as const },
        { name: 'grade', type: 'single-line-text' as const },
      ],
      permissions: {
        fields: [
          { field: 'salary', read: ['admin'] },
          { field: 'grade', write: ['admin'] },
        ],
      },
    },
  ],
}

test.describe('US-AI-MCP-SERVER-RBAC: an MCP write of a field its caller may not read', () => {
  test(
    'APP-AI-MCP-RBAC-018: a member-role create or update naming a field the member may not read, which has no write rule, is answered -32603 Resource not found as a write rule refuses it, and the value is not stored',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an employee register whose salaries only an admin reads, Dave on file, and a member's key
      await startServerWithSchema(blindWriteEmployeesApp, { env: { MCP_ENABLED: 'true' } })
      const seeded = await executeQuery(
        "INSERT INTO employees (name, salary, grade) VALUES ('Dave Martin', 42000, 'B') RETURNING id"
      )
      const daveId = seeded.rows[0]?.id as number | string
      await createAuthenticatedMember({ email: 'paula@crm.example' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(memberKey.key))

      // AND (control): she may file an employee by name, and rename Dave
      await mcpClient.callTool('crm_employees_create', { name: 'Erin Leroy' })
      await mcpClient.callTool('crm_employees_update', { id: daveId, name: 'David Martin' })

      // AND (reference): setting a grade, whose write rule excludes her, is answered -32603 Resource not found
      const gradeCreate = mcpClient.expectJsonRpcError(
        await mcpClient.callToolRaw('crm_employees_create', { name: 'Farid Haddad', grade: 'A' }),
        -32_603
      )
      expect(gradeCreate.error.message).toBe('Resource not found')
      const gradeUpdate = mcpClient.expectJsonRpcError(
        await mcpClient.callToolRaw('crm_employees_update', { id: daveId, grade: 'A' }),
        -32_603
      )
      expect(gradeUpdate.error.message).toBe('Resource not found')

      // WHEN: she files an employee with a salary, then sets Dave's salary
      const created = await mcpClient.callToolRaw('crm_employees_create', {
        name: 'Farid Haddad',
        salary: 99_000,
      })
      const updated = await mcpClient.callToolRaw('crm_employees_update', {
        id: daveId,
        salary: 98_000,
      })

      // THEN: both are answered as the grade was, -32603 Resource not found
      expect(mcpClient.expectJsonRpcError(created, -32_603).error.message).toBe(
        'Resource not found'
      )
      expect(mcpClient.expectJsonRpcError(updated, -32_603).error.message).toBe(
        'Resource not found'
      )

      // AND: no salary she sent was stored, and Dave's is unchanged
      const salaries = await executeQuery(
        'SELECT salary FROM employees WHERE salary IN (99000, 98000)'
      )
      expect(salaries.rows).toHaveLength(0)
      const dave = await executeQuery('SELECT salary FROM employees WHERE id = $1', [daveId])
      expect(Number(dave.rows[0]?.salary)).toBe(42_000)
    }
  )
})

/** Whether the records route served a list (`200`) or refused it. */
const verdict = (status: number) => (status === 200 ? 'served' : 'refused')

test.describe('US-AI-MCP-SERVER-RBAC: an MCP read admits whom the records admit', () => {
  test(
    'APP-AI-MCP-RBAC-019: the MCP list tool of a table serves each caller exactly as the table’s records do — an assignment role, a group, no group, another group, a withdrawn grant',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk with MCP on, its five callers, an open case and a task
      await startServerWithSchema(PARITY_DESK_APP as never, { env: { MCP_ENABLED: 'true' } })
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery([
        "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')",
        "INSERT INTO tasks (id, title, status) VALUES ('t1', 'Call the landlord', 'open')",
      ])

      // AND (control): Rémi's records are open to him before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller lists both tables through the records and through her own MCP key
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => {
        const casesRecords = verdict((await request.get('/api/tables/cases/records')).status())
        const tasksRecords = verdict((await request.get('/api/tables/tasks/records')).status())
        const key = await createApiKey({ name: `mcp-${caller}` })
        await mcpClient.connect('http', asApiKey(key.key))
        const casesTool = await mcpClient.callToolRaw('desk_cases_list', {})
        const tasksTool = await mcpClient.callToolRaw('desk_tasks_list', {})
        return {
          casesRecords,
          casesMcp: 'error' in casesTool ? 'refused' : 'served',
          tasksRecords,
          tasksMcp: 'error' in tasksTool ? 'refused' : 'served',
        }
      })

      // THEN: the tool serves exactly whom the records serve — Ada's
      // assignment role on the row-level cases, Olu's group on both, nobody else
      const refusedBoth = {
        casesRecords: 'refused',
        casesMcp: 'refused',
        tasksRecords: 'refused',
        tasksMcp: 'refused',
      }
      expect(answers).toEqual({
        assigned: {
          casesRecords: 'served',
          casesMcp: 'served',
          tasksRecords: 'refused',
          tasksMcp: 'refused',
        },
        groupMember: {
          casesRecords: 'served',
          casesMcp: 'served',
          tasksRecords: 'served',
          tasksMcp: 'served',
        },
        nonMember: refusedBoth,
        otherGroup: refusedBoth,
        removed: refusedBoth,
      })
    }
  )
})

/** A board register members may amend and delete through MCP, but only admins read. */
const unreadableMinutesApp = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'minutes',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'summary', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'],
        update: ['member'],
        delete: ['member'],
      },
    },
  ],
}

/** A tool call's answer without its envelope: its error, or its result. */
const answerOf = (response: object) =>
  'error' in response
    ? { error: response.error }
    : { result: (response as { result?: unknown }).result }

test.describe('US-AI-MCP-SERVER-RBAC: an MCP write on a table its caller may not read', () => {
  test(
    'APP-AI-MCP-RBAC-020: an MCP update or delete of a stored record on a table its caller may not read is refused exactly as one of a record that does not exist, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: the board minutes, two stored minutes, and Maya's member key
      await startServerWithSchema(unreadableMinutesApp, { env: { MCP_ENABLED: 'true' } })
      const seeded = await executeQuery(
        "INSERT INTO minutes (title, summary) VALUES ('March board meeting', 'Merger talks with Harbour Logistics'), ('April board meeting', 'Budget vote deferred') RETURNING id"
      )
      const marchId = seeded.rows[0]?.id as number | string
      const aprilId = seeded.rows[1]?.id as number | string
      await createAuthenticatedMember({ email: 'maya@board.example' })
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // AND (control): the records API refuses her the minutes
      expect((await request.get('/api/tables/minutes/records')).status()).toBe(404)

      // AND (control): an update or a delete of a minute that does not exist
      // is refused with the records API's own wording (APP-AI-MCP-RBAC-031)
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const missingUpdate = answerOf(
        await mcpClient.callToolRaw('crm_minutes_update', { id: 999_999, title: 'Renamed' })
      )
      const missingDelete = answerOf(
        await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 })
      )
      expect(missingUpdate).toEqual({ error: { code: -32_603, message: 'Resource not found' } })
      expect(missingDelete).toEqual({ error: { code: -32_603, message: 'Resource not found' } })

      // WHEN: she renames the March minute and deletes the April one
      const updated = answerOf(
        await mcpClient.callToolRaw('crm_minutes_update', { id: marchId, title: 'Renamed' })
      )
      const deleted = answerOf(await mcpClient.callToolRaw('crm_minutes_delete', { id: aprilId }))

      // THEN: each is answered exactly as its missing twin was — no record
      // handed back, no sign that the minute exists
      expect(updated).toEqual(missingUpdate)
      expect(deleted).toEqual(missingDelete)

      // AND: both minutes are untouched
      const stored = await executeQuery('SELECT title, deleted_at FROM minutes ORDER BY id')
      expect(stored.rows).toEqual([
        { title: 'March board meeting', deleted_at: null },
        { title: 'April board meeting', deleted_at: null },
      ])
    }
  )

  // The records API answers 404 to a delete naming an id no row holds, whoever asks. A row the
  // rules hide is refused -32603, and the delete tool answers a missing row with that same
  // refusal, for an admin and on a table its caller may write without reading: an answer that
  // differed would say which ids hold a row.
  test(
    'APP-AI-MCP-RBAC-031: a delete tool naming an id no row holds is refused -32603 Resource not found, as the records API answers 404, for an admin and on a table its caller may write without reading',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: the board minutes, one stored minute, Maya's member key (she may
      // delete minutes without reading them) and Ines's admin key, Ines signed in last
      await startServerWithSchema(unreadableMinutesApp, { env: { MCP_ENABLED: 'true' } })
      const seeded = await executeQuery(
        "INSERT INTO minutes (title, summary) VALUES ('May board meeting', 'Office move approved') RETURNING id"
      )
      const mayId = String(seeded.rows[0]?.id)
      await createAuthenticatedMember({ email: 'maya@board.example' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await createAuthenticatedAdmin({ email: 'ines@board.example' })
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // AND: the records API answers the admin 404 for a minute that does not exist
      expect((await request.delete('/api/tables/minutes/records/999999')).status()).toBe(404)

      // WHEN: the admin deletes that missing minute through the delete tool
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminMissing = answerOf(
        await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 })
      )

      // THEN: the tool refuses it with the records API's own wording
      expect(adminMissing).toEqual({ error: { code: -32_603, message: 'Resource not found' } })

      // WHEN: Maya deletes the same missing minute, then the stored one she may not read
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const memberMissing = answerOf(
        await mcpClient.callToolRaw('crm_minutes_delete', { id: 999_999 })
      )
      const memberHidden = answerOf(
        await mcpClient.callToolRaw('crm_minutes_delete', { id: mayId })
      )

      // THEN: both are that same refusal, so nothing tells her the May minute exists
      expect(memberMissing).toEqual({ error: { code: -32_603, message: 'Resource not found' } })
      expect(memberHidden).toEqual(memberMissing)

      // AND: the May minute is untouched
      const stored = await executeQuery('SELECT deleted_at FROM minutes WHERE id = $1', [mayId])
      expect(stored.rows).toEqual([{ deleted_at: null }])

      // AND (positive control): the admin deletes the stored minute through the same tool
      await mcpClient.connect('http', asApiKey(adminKey.key))
      await mcpClient.callTool('crm_minutes_delete', { id: mayId })
      const deleted = await executeQuery('SELECT deleted_at FROM minutes WHERE id = $1', [mayId])
      expect(deleted.rows[0]?.deleted_at).not.toBeNull()
    }
  )
})

/**
 * A call log whose `account` link points at a client book each rep reads only
 * her own rows of, and whose `matter` link points at a legal register only an
 * admin may read (`APP-AI-MCP-RBAC-021`). The records API answers a link to a
 * row its caller may not read exactly as a link to a missing row; an MCP
 * create or update is the same write through another door.
 */
const linkedCallsApp = {
  name: 'sales',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'accounts',
      fields: [
        { name: 'company', type: 'single-line-text' as const },
        { name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
    {
      name: 'matters',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
    {
      name: 'calls',
      fields: [
        { name: 'summary', type: 'single-line-text' as const },
        {
          name: 'account',
          type: 'relationship' as const,
          relatedTable: 'accounts',
          relationType: 'many-to-one' as const,
          displayField: 'company',
        },
        {
          name: 'matter',
          type: 'relationship' as const,
          relatedTable: 'matters',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
}

test.describe('US-AI-MCP-SERVER-RBAC: an MCP write linking a row its caller may not read', () => {
  test(
    'APP-AI-MCP-RBAC-021: an MCP create or update linking a row its caller may not read is answered exactly as a link to a missing row, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: Nadia, a rep, with her member key; Harbor Logistics is hers,
      // Northwind Bakery another rep's, and a legal matter only an admin reads
      await startServerWithSchema(linkedCallsApp, { env: { MCP_ENABLED: 'true' } })
      const { user: nadia } = await createAuthenticatedMember({ email: 'nadia@sales.example' })
      await executeQuery([
        `INSERT INTO accounts (id, company, owner_id) VALUES (100, 'Harbor Logistics', '${nadia.id}'), (101, 'Northwind Bakery', 'another-rep')`,
        "INSERT INTO matters (id, title) VALUES (100, 'Northwind contract dispute')",
        "INSERT INTO calls (id, summary, account) VALUES (100, 'Kick-off call', 100)",
      ])
      const memberKey = await createApiKey({ name: 'mcp-rep' })

      // AND (control): the records API answers each hidden link as a missing one
      const apiMissing = await request.post('/api/tables/calls/records', {
        data: { fields: { summary: 'Probe', account: 999_999 } },
      })
      const apiHidden = await request.post('/api/tables/calls/records', {
        data: { fields: { summary: 'Probe', account: 101 } },
      })
      expect(apiMissing.status()).toBe(400)
      expect(apiHidden.status()).toBe(apiMissing.status())

      await mcpClient.connect('http', asApiKey(memberKey.key))

      // AND (control): she logs a call against her own account
      const own = answerOf(
        await mcpClient.callToolRaw('sales_calls_create', { summary: 'Renewal call', account: 100 })
      )
      expect('result' in own && !JSON.stringify(own).includes('isError')).toBe(true)

      // WHEN: she creates and updates calls linking a missing account, the
      // other rep's account, a missing matter and the admin-only matter
      const answers = {
        createMissingAccount: answerOf(
          await mcpClient.callToolRaw('sales_calls_create', {
            summary: 'Pricing',
            account: 999_999,
          })
        ),
        createHiddenAccount: answerOf(
          await mcpClient.callToolRaw('sales_calls_create', { summary: 'Pricing', account: 101 })
        ),
        createMissingMatter: answerOf(
          await mcpClient.callToolRaw('sales_calls_create', { summary: 'Legal', matter: 999_999 })
        ),
        createHiddenMatter: answerOf(
          await mcpClient.callToolRaw('sales_calls_create', { summary: 'Legal', matter: 100 })
        ),
        updateMissingAccount: answerOf(
          await mcpClient.callToolRaw('sales_calls_update', { id: 100, account: 999_999 })
        ),
        updateHiddenAccount: answerOf(
          await mcpClient.callToolRaw('sales_calls_update', { id: 100, account: 101 })
        ),
      }

      // THEN: each hidden link is answered exactly as its missing twin
      expect(answers.createHiddenAccount).toEqual(answers.createMissingAccount)
      expect(answers.createHiddenMatter).toEqual(answers.createMissingMatter)
      expect(answers.updateHiddenAccount).toEqual(answers.updateMissingAccount)

      // AND: only the call on her own account was added, and the kick-off call
      // still points at her account
      const stored = await executeQuery(
        'SELECT summary, account, matter FROM calls ORDER BY summary'
      )
      expect(
        stored.rows.map((row) => ({
          summary: row.summary,
          account: Number(row.account),
          matter: row.matter,
        }))
      ).toEqual([
        { summary: 'Kick-off call', account: 100, matter: null },
        { summary: 'Renewal call', account: 100, matter: null },
      ])
    }
  )
})

/**
 * A shared address book: each member reads and edits only the contacts she
 * owns, and an email address belongs to one contact across the whole book. The
 * records API answers a write whose address a contact out of the caller's sight
 * holds exactly as a write out of her reach; an MCP create or update is the
 * same write through another door.
 */
const ownedContactsApp = {
  name: 'book',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'email', type: 'email' as const, unique: true },
        { name: 'full_name', type: 'single-line-text' as const },
        { name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/** Seed Bruno's contact for Dana (out of Alice's sight) and Alice's two; connect as Alice. */
const seedOwnedContacts = async (fixtures: {
  readonly createAuthenticatedMember: (input: {
    readonly email: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly createApiKey: (input: { readonly name: string }) => Promise<{ readonly key: string }>
  readonly executeQuery: (sql: string) => Promise<unknown>
  readonly connect: (key: string) => Promise<void>
}): Promise<{ readonly aliceId: string }> => {
  const bruno = await fixtures.createAuthenticatedMember({ email: 'bruno@book.example' })
  const alice = await fixtures.createAuthenticatedMember({ email: 'alice@book.example' })
  const aliceKey = await fixtures.createApiKey({ name: 'mcp-alice' })
  await fixtures.executeQuery(
    `INSERT INTO contacts (id, email, full_name, owner_id) VALUES
      (101, 'dana@studio.example', 'Dana Ortiz', '${bruno.user.id}'),
      (102, 'elena@studio.example', 'Elena Park', '${alice.user.id}'),
      (103, 'farid@studio.example', 'Farid Haddad', '${alice.user.id}')`
  )
  await fixtures.connect(aliceKey.key)
  return { aliceId: alice.user.id }
}

test.describe('US-AI-MCP-SERVER-RBAC: an MCP write over a unique value its caller may not read', () => {
  test(
    'APP-AI-MCP-RBAC-022: an MCP create or update whose unique value a record the caller may not read holds is refused exactly as a write out of her reach, and a reader still gets the conflict',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's own
      // contacts for Elena and Farid; Alice connects with her key
      await startServerWithSchema(ownedContactsApp, { env: { MCP_ENABLED: 'true' } })
      const { aliceId } = await seedOwnedContacts({
        createAuthenticatedMember,
        createApiKey,
        executeQuery,
        connect: (key) => mcpClient.connect('http', asApiKey(key)),
      })

      // AND: the refusal of a write out of her reach — an update of a missing contact
      const outOfReachRaw = await mcpClient.callToolRaw('book_contacts_update', {
        id: 999_999,
        full_name: 'Nobody',
      })
      expect(mcpClient.expectJsonRpcError(outOfReachRaw, -32_603).error.message).toBe(
        'Resource not found'
      )
      const outOfReach = answerOf(outOfReachRaw)

      // WHEN: she files a contact for Dana's address, and moves Farid's onto it
      const hiddenCreate = answerOf(
        await mcpClient.callToolRaw('book_contacts_create', {
          email: 'dana@studio.example',
          full_name: 'Dana',
          owner_id: aliceId,
        })
      )
      const hiddenUpdate = answerOf(
        await mcpClient.callToolRaw('book_contacts_update', {
          id: 103,
          email: 'dana@studio.example',
        })
      )

      // THEN: both are refused exactly as the write out of her reach
      expect(hiddenCreate).toEqual(outOfReach)
      expect(hiddenUpdate).toEqual(outOfReach)

      // WHEN (control): the same writes over Elena's address, held by a contact she reads
      const visibleCreate = await mcpClient.callToolRaw('book_contacts_create', {
        email: 'elena@studio.example',
        full_name: 'Elena',
        owner_id: aliceId,
      })
      const visibleUpdate = await mcpClient.callToolRaw('book_contacts_update', {
        id: 103,
        email: 'elena@studio.example',
      })

      // THEN: she is told the value is taken
      expect(mcpClient.expectJsonRpcError(visibleCreate, -32_603).error.message).toBe(
        'Resource already exists'
      )
      expect(mcpClient.expectJsonRpcError(visibleUpdate, -32_603).error.message).toBe(
        'Resource already exists'
      )

      // AND: nothing was written
      const stored = await executeQuery('SELECT id, email FROM contacts ORDER BY id')
      expect(stored.rows.map((row) => String(row.email))).toEqual([
        'dana@studio.example',
        'elena@studio.example',
        'farid@studio.example',
      ])
    }
  )
})

/**
 * A workshop's quote desk (`-023` to `-025`), with MCP on: the quotes are
 * listed in `auth.scopeTables`, a row-level rule admits a member the quotes
 * assigned to her, and only admins and the invoicing role read their fields,
 * so a member reads only the quotes a grant admits her; the
 * suppliers open to every role, but only admins read their one field, so a
 * member reads no supplier at all; the payroll only admins may open. For a
 * member, the records API lists the granted quotes and answers the suppliers
 * and the payroll as tables that do not exist.
 */
const scopedQuoteDeskApp = {
  name: 'atelier',
  auth: {
    ...MCP_AUTH,
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
          { field: 'amount', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
        ],
      },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id',
            operator: 'in' as const,
            value: '$currentUser.assignments.quotes',
          },
        },
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        fields: [{ field: 'name', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
}

/** The answer to a call naming a tool the server does not offer the caller. */
const unknownTool = (name: string) => ({
  error: { code: -32_601, message: `Tool not found: ${name}` },
})

/** An id no quote holds. */
const MISSING_QUOTE_ID = 'b7c1e0a4-5d2f-4c3e-9a1b-2f6d8e4c7a90'

/** The tool names a `tools/list` answer offers. */
const offeredTools = (tools: ReadonlyArray<{ readonly name: string }>) =>
  tools.map((tool) => tool.name)

/**
 * Seed the quote desk: three quotes and two suppliers written by Camille, the
 * admin; Hugo, a member granted the invoicing role on DV-2026-0142 alone; Nina,
 * a member holding no grant. Each member carries her own MCP key. Answers the
 * quote ids by reference.
 */
const seedScopedQuoteDesk = async (fixtures: {
  readonly request: APIRequestContext
  readonly signIn: (input: {
    readonly email: string
    readonly password: string
  }) => Promise<unknown>
  readonly createAuthenticatedAdmin: (input: {
    readonly email: string
    readonly password: string
  }) => Promise<unknown>
  readonly createAuthenticatedMember: (input: {
    readonly email: string
    readonly password: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly createApiKey: (input: { readonly name: string }) => Promise<{ readonly key: string }>
}): Promise<{
  readonly ids: Readonly<Record<string, string>>
  readonly keys: { readonly admin: string; readonly hugo: string; readonly nina: string }
}> => {
  const { request, signIn } = fixtures
  const nina = { email: 'nina@atelier-nord.example', password: 'NinaNord1234!' }
  await fixtures.createAuthenticatedMember(nina)
  const ninaKey = await fixtures.createApiKey({ name: 'mcp-nina' })
  const hugo = { email: 'hugo@atelier-nord.example', password: 'HugoNord1234!' }
  const hugoUser = await fixtures.createAuthenticatedMember(hugo)
  const hugoKey = await fixtures.createApiKey({ name: 'mcp-hugo' })
  const camille = { email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' }
  await fixtures.createAuthenticatedAdmin(camille)
  const adminKey = await fixtures.createApiKey({ name: 'mcp-camille' })
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  for (const name of ['Scierie du Hainaut', 'Quincaillerie Delmas']) {
    const supplier = await request.post('/api/tables/suppliers/records', {
      data: { fields: { name } },
    })
    expect(supplier.status(), await supplier.text()).toBe(201)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugoUser.user.id,
        table_slug: 'quotes',
        record_ids: [ids['DV-2026-0142']],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  await signIn(hugo)
  return { ids, keys: { admin: adminKey.key, hugo: hugoKey.key, nina: ninaKey.key } }
}

test.describe('US-AI-MCP-SERVER-RBAC: an MCP caller is offered and served exactly the rows her records list admits', () => {
  test(
    'APP-AI-MCP-RBAC-023: tools/list offers a caller no read tool of a table her records list admits no row of, and the tools of a table it admits some rows of',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the quote desk, Hugo granted one quote and Nina granted none
      await startServerWithSchema(scopedQuoteDeskApp, { env: { MCP_ENABLED: 'true' } })
      const { keys } = await seedScopedQuoteDesk({
        request,
        signIn,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
      })

      // AND (control): the records API lists Hugo his quote, and answers him
      // the suppliers as a table that does not exist
      const hugosQuotes = await request.get('/api/tables/quotes/records')
      expect(((await hugosQuotes.json()) as { records: unknown[] }).records).toHaveLength(1)
      expect((await request.get('/api/tables/suppliers/records')).status()).toBe(404)

      // WHEN: Camille, Hugo and Nina each ask the MCP server which tools it offers
      await mcpClient.connect('http', asApiKey(keys.admin))
      const camilles = offeredTools((await mcpClient.listTools()).tools)
      await mcpClient.connect('http', asApiKey(keys.hugo))
      const hugos = offeredTools((await mcpClient.listTools()).tools)
      await mcpClient.connect('http', asApiKey(keys.nina))
      const ninas = offeredTools((await mcpClient.listTools()).tools)

      // THEN (control): Camille is offered the tools of both tables
      expect(camilles).toEqual(
        expect.arrayContaining([
          'atelier_quotes_list',
          'atelier_suppliers_list',
          'atelier_payroll_list',
        ])
      )

      // AND: Hugo is offered the quote tools, and no supplier or payroll tool
      expect(hugos).toEqual(
        expect.arrayContaining([
          'atelier_quotes_list',
          'atelier_quotes_read',
          'atelier_quotes_update',
          'atelier_quotes_delete',
        ])
      )
      expect(
        hugos.filter(
          (name) => name.startsWith('atelier_suppliers_') || name.startsWith('atelier_payroll_')
        )
      ).toEqual([])

      // AND: Nina is offered no read tool of any of the three tables ...
      expect(
        ninas.filter(
          (name) =>
            name.startsWith('atelier_') && (name.endsWith('_list') || name.endsWith('_read'))
        )
      ).toEqual([])
      // ... while the quote writes her role grants stay offered
      expect(ninas).toEqual(
        expect.arrayContaining(['atelier_quotes_update', 'atelier_quotes_delete'])
      )
    }
  )

  test(
    'APP-AI-MCP-RBAC-024: the list tool of a table her records list admits no row of answers a caller exactly as a tool the server does not have, as does one of a table out of her reach, and a granted caller lists only her granted rows',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the quote desk, Hugo granted one quote and Nina granted none
      await startServerWithSchema(scopedQuoteDeskApp, { env: { MCP_ENABLED: 'true' } })
      const { keys } = await seedScopedQuoteDesk({
        request,
        signIn,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
      })

      // AND (control): a tool the server does not have answers her as an unknown tool
      await mcpClient.connect('http', asApiKey(keys.nina))
      expect(answerOf(await mcpClient.callToolRaw('atelier_warehouses_list', {}))).toEqual(
        unknownTool('atelier_warehouses_list')
      )

      // WHEN: Nina lists the payroll, out of her reach, the quotes and the
      // suppliers, and Hugo lists the quotes and the suppliers
      const ninasPayroll = answerOf(await mcpClient.callToolRaw('atelier_payroll_list', {}))
      const ninasQuotes = answerOf(await mcpClient.callToolRaw('atelier_quotes_list', {}))
      const ninasSuppliers = answerOf(await mcpClient.callToolRaw('atelier_suppliers_list', {}))
      await mcpClient.connect('http', asApiKey(keys.hugo))
      const hugosQuotes = await mcpClient.callToolRaw('atelier_quotes_list', {})
      const hugosSuppliers = answerOf(await mcpClient.callToolRaw('atelier_suppliers_list', {}))

      // THEN: the table out of her reach, and every table admitting the caller
      // no row, answer her exactly as a tool the server does not have — not an
      // empty list
      expect(ninasPayroll).toEqual(unknownTool('atelier_payroll_list'))
      expect(ninasQuotes).toEqual(unknownTool('atelier_quotes_list'))
      expect(ninasSuppliers).toEqual(unknownTool('atelier_suppliers_list'))
      expect(hugosSuppliers).toEqual(unknownTool('atelier_suppliers_list'))

      // AND: Hugo's quotes hold the granted quote alone
      const listed = JSON.stringify(answerOf(hugosQuotes))
      expect(listed).toContain('DV-2026-0142')
      expect(listed).not.toContain('DV-2026-0072')
      expect(listed).not.toContain('DV-2026-0081')
    }
  )

  test(
    'APP-AI-MCP-RBAC-025: an MCP update or delete of a stored record her records list does not admit answers a caller exactly as one of a record that does not exist, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: the quote desk, Hugo granted DV-2026-0142 alone
      await startServerWithSchema(scopedQuoteDeskApp, { env: { MCP_ENABLED: 'true' } })
      const { ids, keys } = await seedScopedQuoteDesk({
        request,
        signIn,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
      })
      await mcpClient.connect('http', asApiKey(keys.hugo))

      // AND (control): an update and a delete of a quote that does not exist
      const missingUpdate = answerOf(
        await mcpClient.callToolRaw('atelier_quotes_update', { id: MISSING_QUOTE_ID, amount: 1 })
      )
      const missingDelete = answerOf(
        await mcpClient.callToolRaw('atelier_quotes_delete', { id: MISSING_QUOTE_ID })
      )
      expect(missingUpdate).toEqual({ error: { code: -32_603, message: 'Resource not found' } })

      // WHEN: Hugo reprices DV-2026-0072 and deletes DV-2026-0081, neither granted to him
      const updated = answerOf(
        await mcpClient.callToolRaw('atelier_quotes_update', {
          id: ids['DV-2026-0072'],
          amount: 1,
        })
      )
      const deleted = answerOf(
        await mcpClient.callToolRaw('atelier_quotes_delete', { id: ids['DV-2026-0081'] })
      )

      // THEN: each is answered exactly as its missing twin
      expect(updated).toEqual(missingUpdate)
      expect(deleted).toEqual(missingDelete)

      // AND (control): he reprices his own quote
      const own = await mcpClient.callToolRaw('atelier_quotes_update', {
        id: ids['DV-2026-0142'],
        amount: 18_900,
      })
      expect('error' in own, JSON.stringify(own)).toBe(false)

      // AND: the quotes he may not list are untouched
      const stored = await executeQuery(
        'SELECT reference, amount, deleted_at FROM quotes ORDER BY reference'
      )
      expect(stored.rows.map((row) => [row.reference, Number(row.amount), row.deleted_at])).toEqual(
        [
          ['DV-2026-0072', 9800, null],
          ['DV-2026-0081', 12_300, null],
          ['DV-2026-0142', 18_900, null],
        ]
      )
    }
  )
})

/**
 * A small bookkeeping app (`APP-AI-MCP-RBAC-026..027`): a `ledger` only an
 * admin may read or write, exposing every field to its tools, and a `receipts`
 * drop box any member may file into but only an admin may read.
 *
 * A write tool exists for a caller exactly where her permissions admit her to
 * that operation on that table — her account role and her groups, the identity
 * the records API resolves. `tools/list` offers her nothing else, and a call
 * naming a write tool she is not admitted to is answered exactly as a call
 * naming a tool the server does not have. A table she may write but not read
 * keeps its write tools: the drop box is the shape that rule protects.
 */
const ledgerBooksApp = {
  name: 'books',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'ledger',
      fields: [
        { name: 'entry', type: 'single-line-text' as const },
        { name: 'counterparty', type: 'single-line-text' as const },
        { name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
    {
      name: 'receipts',
      fields: [
        { name: 'reference', type: 'single-line-text' as const },
        { name: 'note', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin', 'member'] },
    },
  ],
}

test.describe('US-AI-MCP-SERVER-RBAC: an MCP write tool exists for a caller exactly where her permissions admit the write', () => {
  test(
    'APP-AI-MCP-RBAC-026: tools/list offers a caller a write tool only where her table permissions admit that write — none of a table she may neither read nor write, the write tools of a table she may write without reading, every tool to an admin',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the books, an admin, a viewer and a member, each with an MCP key
      await startServerWithSchema(ledgerBooksApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({ email: 'claire@books.example' })
      const adminKey = await createApiKey({ name: 'mcp-claire' })
      await createAuthenticatedViewer({ email: 'victor@books.example' })
      const viewerKey = await createApiKey({ name: 'mcp-victor' })
      await createAuthenticatedMember({ email: 'malik@books.example' })
      const memberKey = await createApiKey({ name: 'mcp-malik' })

      // AND (control): the records API answers the member the ledger as a table
      // that does not exist, for a read and for a write alike
      expect((await request.get('/api/tables/ledger/records')).status()).toBe(404)
      const restWrite = await request.post('/api/tables/ledger/records', {
        data: { fields: { entry: 'Office rent, October', amount: 2400 } },
      })
      expect(restWrite.status()).toBe(404)

      // WHEN: Claire, Victor and Malik each ask the MCP server which tools it offers
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const claires = (await mcpClient.listTools()).tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const victors = (await mcpClient.listTools()).tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const maliks = (await mcpClient.listTools()).tools

      // THEN (control): Claire is offered every tool of both tables
      expect(offeredTools(claires)).toEqual(
        expect.arrayContaining([
          'books_ledger_list',
          'books_ledger_read',
          'books_ledger_create',
          'books_ledger_update',
          'books_receipts_create',
        ])
      )

      // AND: Malik is offered no ledger tool at all, read or write ...
      expect(offeredTools(maliks).filter((name) => name.startsWith('books_ledger_'))).toEqual([])
      // ... so no tool he is offered names a ledger field
      expect(JSON.stringify(maliks)).not.toContain('counterparty')
      // ... while the drop box he may file into without reading keeps its create tool
      expect(offeredTools(maliks)).toContain('books_receipts_create')

      // AND: Victor is offered no ledger tool and no write tool
      expect(
        offeredTools(victors).filter(
          (name) => name.startsWith('books_ledger_') || name === 'books_receipts_create'
        )
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-RBAC-027: a call to a write tool its caller is not admitted to — by table permissions or by the viewer tier — is answered exactly as a tool the server does not have, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createApiKey,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the books holding one ledger entry, a viewer and a member, each with an MCP key
      await startServerWithSchema(ledgerBooksApp, { env: { MCP_ENABLED: 'true' } })
      const seeded = await executeQuery(
        "INSERT INTO ledger (entry, counterparty, amount) VALUES ('Office rent, October', 'Bailleur Martin SCI', 2400) RETURNING id"
      )
      const rentId = seeded.rows[0]?.id as number | string
      await createAuthenticatedViewer({ email: 'victor@books.example' })
      const viewerKey = await createApiKey({ name: 'mcp-victor' })
      await createAuthenticatedMember({ email: 'malik@books.example' })
      const memberKey = await createApiKey({ name: 'mcp-malik' })

      // AND (control): a write tool of a table the app does not declare
      await mcpClient.connect('http', asApiKey(memberKey.key))
      expect(
        answerOf(await mcpClient.callToolRaw('books_payables_create', { entry: 'Printer toner' }))
      ).toEqual(unknownTool('books_payables_create'))

      // WHEN: Malik records a ledger entry and reprices the rent
      const memberCreate = answerOf(
        await mcpClient.callToolRaw('books_ledger_create', {
          entry: 'Consulting fee',
          counterparty: 'Malik Consulting',
          amount: 9000,
        })
      )
      const memberUpdate = answerOf(
        await mcpClient.callToolRaw('books_ledger_update', { id: rentId, amount: 1 })
      )

      // AND: Victor records a ledger entry and files a receipt
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const viewerCreate = answerOf(
        await mcpClient.callToolRaw('books_ledger_create', { entry: 'Lunch', amount: 40 })
      )
      const viewerFiling = answerOf(
        await mcpClient.callToolRaw('books_receipts_create', { reference: 'R-0117' })
      )

      // THEN: each call is answered exactly as the tool the server does not
      // have — no role, no operation, no sign that the table exists
      expect(memberCreate).toEqual(unknownTool('books_ledger_create'))
      expect(memberUpdate).toEqual(unknownTool('books_ledger_update'))
      expect(viewerCreate).toEqual(unknownTool('books_ledger_create'))
      expect(viewerFiling).toEqual(unknownTool('books_receipts_create'))

      // AND: nothing was written
      const ledger = await executeQuery('SELECT entry, amount FROM ledger ORDER BY id')
      expect(ledger.rows.map((row) => [row.entry, Number(row.amount)])).toEqual([
        ['Office rent, October', 2400],
      ])
      const receipts = await executeQuery('SELECT COUNT(*) AS n FROM receipts')
      expect(Number(receipts.rows[0]?.n)).toBe(0)

      // AND (control): Malik files a receipt into the drop box he may write without reading
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const filed = await mcpClient.callToolRaw('books_receipts_create', {
        reference: 'R-0118',
        note: 'Taxi to the auditor',
      })
      expect('error' in filed, JSON.stringify(filed)).toBe(false)
      const afterFiling = await executeQuery('SELECT reference FROM receipts')
      expect(afterFiling.rows.map((row) => row.reference)).toEqual(['R-0118'])
    }
  )

  test(
    'APP-AI-MCP-RBAC-028: tools/list offers the write tools of a table to each caller exactly as her role and groups admit her — a group, an assignment role off a row-level table, no group, another group, a withdrawn grant',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk with MCP on, its five callers, and one open task —
      // every tasks operation granted to `customer-admin` and `group:ops`, and
      // tasks carrying no row-level rule
      await startServerWithSchema(PARITY_DESK_APP as never, { env: { MCP_ENABLED: 'true' } })
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        "INSERT INTO tasks (id, title, status) VALUES ('t1', 'Call the landlord', 'open')"
      )
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller asks, through her own MCP key, which tasks tools are offered
      const offered = await askEveryParityCaller(signIn, cast, async (caller) => {
        const key = await createApiKey({ name: `mcp-${caller}` })
        await mcpClient.connect('http', asApiKey(key.key))
        return offeredTools((await mcpClient.listTools()).tools)
          .filter((name) => name.startsWith('desk_tasks_'))
          .toSorted()
      })

      // THEN: Olu, admitted by his group, is offered every tasks tool; nobody
      // else is offered any — not Ada, whose assignment role counts only on a
      // row-level table, and not the member tier alone
      expect(offered).toEqual({
        assigned: [],
        groupMember: [
          'desk_tasks_create',
          'desk_tasks_delete',
          'desk_tasks_list',
          'desk_tasks_read',
          'desk_tasks_update',
        ],
        nonMember: [],
        otherGroup: [],
        removed: [],
      })
    }
  )
})

/**
 * The access parity matrix (`-030`). One ledger, four account roles, two MCP
 * credentials. For every role, each question is asked three times: through the
 * records API (the caller's own session), through MCP with her API key, and
 * through MCP with an OAuth access token minted for her. The three answers
 * must be the same: whether the action is allowed, which rows and fields come
 * back, and whether a hidden row is answered exactly like a missing one.
 *
 * | Role      | Table grant                       | Row rule                      |
 * |-----------|-----------------------------------|-------------------------------|
 * | `admin`   | every operation, every field      | the app's own rule for admins |
 * | `member`  | read, create, update, delete      | reads team rows and her own   |
 * | `viewer`  | read                              | reads team rows and her own   |
 * | `auditor` | read (a custom role)              | reads team rows and her own   |
 *
 * `internal_note` is read and written by admins only. A row is written or
 * deleted only by its owner. Seeded rows are numbered `SEED-…`; rows a question
 * creates or deletes are its own, so no surface changes what another sees.
 */
const ownsInvoice = { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' }

const ledgerParityApp = {
  name: 'ledger',
  auth: {
    ...MCP_AUTH,
    roles: [{ name: 'auditor', description: 'Reads the books and changes nothing' }],
  },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'number', type: 'single-line-text' as const, required: true },
        { name: 'amount', type: 'decimal' as const },
        { name: 'internal_note', type: 'single-line-text' as const },
        { name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer', 'auditor'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [{ field: 'internal_note', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or' as const,
            conditions: [
              ownsInvoice,
              { field: 'owner_id', operator: 'eq' as const, value: 'team' },
            ],
          },
        },
        write: { when: ownsInvoice },
        delete: { when: ownsInvoice },
      },
    },
  ],
}

/** An id no invoice holds. */
const MISSING_INVOICE_ID = '987654'

/** Where a question is asked. */
type ParitySurface = 'records API' | 'MCP with an API key' | 'MCP with an OAuth token'

/** One answer, reduced to what a caller learns from it. */
interface ParityAnswer {
  readonly allowed: boolean
  /** For a list: the `SEED-…` numbers it returns. For a read: the number it returns. */
  readonly numbers?: ReadonlyArray<string>
  /** For a list or a read: the field names the answer carries. */
  readonly fieldNames?: ReadonlyArray<string>
  /** For a refused answer: what tells it apart from another refused answer. */
  readonly refusal?: string
}

/** The questions of one caller, and the answer each surface gave. */
interface ParitySheet {
  readonly list: ParityAnswer
  readonly readTeamRow: ParityAnswer
  readonly readHiddenRow: ParityAnswer
  readonly readMissingRow: ParityAnswer
  readonly readHiddenRowLooksMissing: boolean
  readonly createRow: ParityAnswer
  readonly createRowWithAdminField: ParityAnswer
  readonly updateOwnRow: ParityAnswer
  readonly updateTeamRow: ParityAnswer
  readonly updateHiddenRow: ParityAnswer
  readonly updateMissingRow: ParityAnswer
  readonly updateHiddenRowLooksMissing: boolean
  readonly deleteOwnRow: ParityAnswer
  readonly deleteHiddenRow: ParityAnswer
  readonly deleteMissingRow: ParityAnswer
  readonly deleteHiddenRowLooksMissing: boolean
}

/** Whether a refused answer for a hidden row is word for word the answer for a missing one. */
const looksMissing = (hidden: ParityAnswer, missing: ParityAnswer): boolean =>
  !hidden.allowed && !missing.allowed && hidden.refusal === missing.refusal

/** The record fields of one row, as both surfaces nest them. */
type InvoiceRow = { readonly fields?: Readonly<Record<string, unknown>> }

const seededNumbersOf = (rows: ReadonlyArray<InvoiceRow>): ReadonlyArray<string> =>
  rows
    .map((row) => String(row.fields?.['number'] ?? ''))
    .filter((number) => number.startsWith('SEED-'))
    .toSorted()

const fieldNamesOf = (rows: ReadonlyArray<InvoiceRow>): ReadonlyArray<string> =>
  [...new Set(rows.flatMap((row) => Object.keys(row.fields ?? {})))].toSorted()

/** A list or read answer, reduced to its rows' numbers and field names. */
const describeRows = (allowed: boolean, rows: ReadonlyArray<InvoiceRow>): ParityAnswer =>
  allowed
    ? { allowed, numbers: seededNumbersOf(rows), fieldNames: fieldNamesOf(rows) }
    : { allowed }

/** The rows each question needs that only this surface may change. */
interface SurfaceRows {
  readonly ownRowId: string
  readonly teamRowId: string
  readonly hiddenRowId: string
  readonly ownDisposableId: string
  readonly hiddenDisposableId: string
}

/** Ask every question through the records API, as the signed-in caller. */
const askRecordsApi = async (
  request: APIRequestContext,
  rows: SurfaceRows,
  ownerId: string
): Promise<ParitySheet> => {
  const records = '/api/tables/invoices/records'
  const answer = async (response: Awaited<ReturnType<APIRequestContext['get']>>) => {
    const allowed = response.status() >= 200 && response.status() < 300
    const body = await response.text()
    return { allowed, body, refusal: allowed ? undefined : `${response.status()} ${body}` }
  }
  const read = async (id: string) => {
    const reply = await answer(await request.get(`${records}/${id}`))
    const row = reply.allowed ? [JSON.parse(reply.body) as InvoiceRow] : []
    return { ...describeRows(reply.allowed, row), refusal: reply.refusal }
  }
  const write = async (
    method: 'post' | 'patch' | 'delete',
    url: string,
    fields?: Record<string, unknown>
  ): Promise<ParityAnswer> => {
    const reply = await answer(
      await request[method](url, fields === undefined ? {} : { data: { fields } })
    )
    return { allowed: reply.allowed, refusal: reply.refusal }
  }

  const listed = await answer(await request.get(`${records}?limit=100`))
  const listedRows = listed.allowed
    ? ((JSON.parse(listed.body) as { records?: InvoiceRow[] }).records ?? [])
    : []
  const readHiddenRow = await read(rows.hiddenRowId)
  const readMissing = await read(MISSING_INVOICE_ID)
  const updateHiddenRow = await write('patch', `${records}/${rows.hiddenRowId}`, { amount: 1 })
  const updateMissing = await write('patch', `${records}/${MISSING_INVOICE_ID}`, { amount: 1 })
  const deleteHiddenRow = await write('delete', `${records}/${rows.hiddenDisposableId}`)
  const deleteMissing = await write('delete', `${records}/${MISSING_INVOICE_ID}`)
  return {
    list: describeRows(listed.allowed, listedRows),
    readTeamRow: await read(rows.teamRowId),
    readHiddenRow,
    readMissingRow: readMissing,
    readHiddenRowLooksMissing: looksMissing(readHiddenRow, readMissing),
    createRow: await write('post', records, { number: 'NEW-REST', amount: 10, owner_id: ownerId }),
    createRowWithAdminField: await write('post', records, {
      number: 'NEW-REST-NOTE',
      owner_id: ownerId,
      internal_note: 'Paid late twice',
    }),
    updateOwnRow: await write('patch', `${records}/${rows.ownRowId}`, { amount: 120 }),
    updateTeamRow: await write('patch', `${records}/${rows.teamRowId}`, { amount: 120 }),
    updateHiddenRow,
    updateMissingRow: updateMissing,
    updateHiddenRowLooksMissing: looksMissing(updateHiddenRow, updateMissing),
    deleteOwnRow: await write('delete', `${records}/${rows.ownDisposableId}`),
    deleteHiddenRow,
    deleteMissingRow: deleteMissing,
    deleteHiddenRowLooksMissing: looksMissing(deleteHiddenRow, deleteMissing),
  }
}

/** Ask every question through MCP, with whichever credential the client holds. */
const askMcp = async (
  mcpClient: McpTestHelper,
  rows: SurfaceRows,
  ownerId: string
): Promise<ParitySheet> => {
  const call = async (operation: string, args: Record<string, unknown>) => {
    const response = await mcpClient.callToolRaw(`ledger_invoices_${operation}`, args)
    if ('error' in response) {
      return {
        allowed: false,
        value: undefined,
        refusal: `${response.error.code} ${response.error.message}`,
      }
    }
    const text = response.result.content.map((part) => part.text ?? '').join('')
    const allowed = response.result.isError !== true
    return { allowed, value: allowed ? (JSON.parse(text) as unknown) : undefined, refusal: text }
  }
  const read = async (id: string): Promise<ParityAnswer> => {
    const reply = await call('read', { id })
    const row = reply.allowed ? [reply.value as InvoiceRow] : []
    return {
      ...describeRows(reply.allowed, row),
      refusal: reply.allowed ? undefined : reply.refusal,
    }
  }
  const write = async (operation: string, args: Record<string, unknown>): Promise<ParityAnswer> => {
    const reply = await call(operation, args)
    return { allowed: reply.allowed, refusal: reply.allowed ? undefined : reply.refusal }
  }

  const listed = await call('list', { limit: 100 })
  const listedRows = listed.allowed
    ? Array.isArray(listed.value)
      ? (listed.value as InvoiceRow[])
      : ((listed.value as { records?: InvoiceRow[] }).records ?? [])
    : []
  const readHiddenRow = await read(rows.hiddenRowId)
  const readMissing = await read(MISSING_INVOICE_ID)
  const updateHiddenRow = await write('update', { id: rows.hiddenRowId, data: { amount: 1 } })
  const updateMissing = await write('update', { id: MISSING_INVOICE_ID, data: { amount: 1 } })
  const deleteHiddenRow = await write('delete', { id: rows.hiddenDisposableId })
  const deleteMissing = await write('delete', { id: MISSING_INVOICE_ID })
  return {
    list: describeRows(listed.allowed, listedRows),
    readTeamRow: await read(rows.teamRowId),
    readHiddenRow,
    readMissingRow: readMissing,
    readHiddenRowLooksMissing: looksMissing(readHiddenRow, readMissing),
    createRow: await write('create', {
      data: { number: 'NEW-MCP', amount: 10, owner_id: ownerId },
    }),
    createRowWithAdminField: await write('create', {
      data: { number: 'NEW-MCP-NOTE', owner_id: ownerId, internal_note: 'Paid late twice' },
    }),
    updateOwnRow: await write('update', { id: rows.ownRowId, data: { amount: 120 } }),
    updateTeamRow: await write('update', { id: rows.teamRowId, data: { amount: 120 } }),
    updateHiddenRow,
    updateMissingRow: updateMissing,
    updateHiddenRowLooksMissing: looksMissing(updateHiddenRow, updateMissing),
    deleteOwnRow: await write('delete', { id: rows.ownDisposableId }),
    deleteHiddenRow,
    deleteMissingRow: deleteMissing,
    deleteHiddenRowLooksMissing: looksMissing(deleteHiddenRow, deleteMissing),
  }
}

/**
 * A sheet with each surface's wording taken out: the refusal text differs by
 * surface (an HTTP body, a JSON-RPC message), so only whether each answer was
 * allowed, what it returned, and whether a hidden row looked missing are compared.
 */
const comparable = (sheet: ParitySheet) =>
  Object.fromEntries(
    Object.entries(sheet).map(([question, answer]) => [
      question,
      typeof answer === 'boolean'
        ? answer
        : {
            allowed: answer.allowed,
            numbers: answer.numbers,
            fieldNames: answer.fieldNames,
          },
    ])
  )

/**
 * APP-AI-MCP-RBAC-030, once the ledger is booted: four people (admin, member,
 * viewer, a custom `auditor`) each ask every table, field and row question on
 * the records API, over MCP with an API key, and over MCP with an OAuth token,
 * and every answer must match the records API's. Shared by the `@spec` test
 * and the regression.
 */
const expectEveryRoleAnsweredAsTheRecordsApi = async ({
  request,
  signIn,
  executeQuery,
  mcpClient,
  oauthClient,
  createApiKey,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  createAuthenticatedViewer,
}: Pick<
  RbacFixtures,
  | 'request'
  | 'signIn'
  | 'executeQuery'
  | 'mcpClient'
  | 'oauthClient'
  | 'createApiKey'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
>): Promise<void> => {
  // AND: four people, each holding a session, an API key and an OAuth token.
  // Aude is created as a member, then given the custom `auditor` role and
  // signed in again, so every credential she holds is an auditor's.
  const people = [
    { role: 'admin', email: 'ines@ledger.example', password: 'Ledger-Admin-2026!' },
    { role: 'member', email: 'marc@ledger.example', password: 'Ledger-Member-2026!' },
    { role: 'viewer', email: 'vera@ledger.example', password: 'Ledger-Viewer-2026!' },
    { role: 'auditor', email: 'aude@ledger.example', password: 'Ledger-Auditor-2026!' },
  ] as const
  const cast: Array<{
    readonly role: (typeof people)[number]['role']
    readonly email: string
    readonly password: string
    readonly id: string
    readonly key: string
    readonly token: string
  }> = []
  for (const person of people) {
    const account = { email: person.email, password: person.password }
    const created =
      person.role === 'admin'
        ? await createAuthenticatedAdmin(account)
        : person.role === 'viewer'
          ? await createAuthenticatedViewer(account)
          : await createAuthenticatedMember(account)
    if (person.role === 'auditor') {
      await executeQuery(`UPDATE auth.user SET role = 'auditor' WHERE id = $1`, [created.user.id])
      await signIn(account)
    }
    const key = await createApiKey({ name: `mcp-${person.role}` })
    const token = await acquireOauthAccessToken(oauthClient, request)
    cast.push({ ...person, id: created.user.id, key: key.key, token })
  }

  // AND: a team invoice everyone may read, and one owned by someone else,
  // which the row rule hides from every role it applies to
  const seedInvoice = async (number: string, ownerId: string): Promise<string> => {
    const inserted = await executeQuery(
      `INSERT INTO invoices (number, amount, internal_note, owner_id)
       VALUES ($1, 250, 'Disputed by the client', $2) RETURNING id`,
      [number, ownerId]
    )
    return String(inserted.rows[0]?.id)
  }
  const teamRowId = await seedInvoice('SEED-TEAM', 'team')
  const hiddenRowId = await seedInvoice('SEED-HIDDEN', 'someone-else')

  // WHEN: each person asks every question on each surface
  const surfaces: ReadonlyArray<ParitySurface> = [
    'records API',
    'MCP with an API key',
    'MCP with an OAuth token',
  ]
  const sheets: Record<string, Record<ParitySurface, ParitySheet>> = {}
  const offered: Record<string, Record<string, ReadonlyArray<string>>> = {}
  for (const person of cast) {
    await signIn({ email: person.email, password: person.password })
    const ownRowId = await seedInvoice(`SEED-OWN-${person.role}`, person.id)
    const bySurface = {} as Record<ParitySurface, ParitySheet>
    offered[person.role] = {}
    for (const surface of surfaces) {
      const rows: SurfaceRows = {
        ownRowId,
        teamRowId,
        hiddenRowId,
        ownDisposableId: await seedInvoice(`TMP-OWN-${person.role}`, person.id),
        hiddenDisposableId: await seedInvoice(`TMP-HIDDEN-${person.role}`, 'someone-else'),
      }
      if (surface === 'records API') {
        bySurface[surface] = await askRecordsApi(request, rows, person.id)
        continue
      }
      await mcpClient.connect(
        'http',
        surface === 'MCP with an API key' ? asApiKey(person.key) : asBearer(person.token)
      )
      offered[person.role]![surface] = offeredTools((await mcpClient.listTools()).tools)
        .filter((name) => name.startsWith('ledger_invoices_'))
        .toSorted()
      bySurface[surface] = await askMcp(mcpClient, rows, person.id)
    }
    sheets[person.role] = bySurface
  }

  // THEN: for every role, both MCP credentials answer exactly as the records API does
  for (const person of cast) {
    const bySurface = sheets[person.role]!
    const expected = comparable(bySurface['records API'])
    // Soft, so one run reports every role and credential that differs
    expect
      .soft(comparable(bySurface['MCP with an API key']), `${person.role}, API key`)
      .toEqual(expected)
    expect
      .soft(comparable(bySurface['MCP with an OAuth token']), `${person.role}, OAuth`)
      .toEqual(expected)
    // AND: the two credentials are offered the same tools
    expect
      .soft(offered[person.role]!['MCP with an OAuth token'], person.role)
      .toEqual(offered[person.role]!['MCP with an API key'])
    // AND: a write tool is offered exactly where the records API allows that write
    const tools = offered[person.role]!['MCP with an API key'] ?? []
    expect
      .soft(tools.includes('ledger_invoices_create'), `${person.role} create tool`)
      .toBe(bySurface['records API'].createRow.allowed)
  }

  // AND (controls, so the parity above is not two surfaces refusing everything):
  const restOf = (role: string) => sheets[role]!['records API']
  expect(restOf('member').createRow.allowed).toBe(true)
  expect(restOf('member').updateOwnRow.allowed).toBe(true)
  expect(restOf('member').deleteOwnRow.allowed).toBe(true)
  expect(restOf('member').createRowWithAdminField.allowed).toBe(false)
  expect(restOf('member').updateTeamRow.allowed).toBe(false)
  expect(restOf('admin').createRowWithAdminField.allowed).toBe(true)
  for (const role of ['viewer', 'auditor']) {
    expect(restOf(role).list.allowed, role).toBe(true)
    expect(restOf(role).createRow.allowed, role).toBe(false)
    expect(restOf(role).updateOwnRow.allowed, role).toBe(false)
    expect(restOf(role).deleteOwnRow.allowed, role).toBe(false)
  }
  for (const role of ['member', 'viewer', 'auditor']) {
    // A non-admin lists the team row and her own, and never the hidden one
    expect(restOf(role).list.numbers, role).toEqual(['SEED-OWN-' + role, 'SEED-TEAM'].toSorted())
    expect(restOf(role).list.fieldNames, role).not.toContain('internal_note')
    expect(restOf(role).readHiddenRow.allowed, role).toBe(false)
    expect(restOf(role).readHiddenRowLooksMissing, role).toBe(true)
    expect(restOf(role).updateHiddenRowLooksMissing, role).toBe(true)
    expect(restOf(role).deleteHiddenRowLooksMissing, role).toBe(true)
  }
  expect(restOf('admin').list.fieldNames).toContain('internal_note')
  for (const person of cast) {
    // Nobody, the admin included, is told a missing row was read, changed or deleted
    expect(restOf(person.role).readMissingRow.allowed, person.role).toBe(false)
    expect(restOf(person.role).updateMissingRow.allowed, person.role).toBe(false)
    expect(restOf(person.role).deleteMissingRow.allowed, person.role).toBe(false)
  }
}

test.describe('US-AI-MCP-SERVER-RBAC: every role gets the same answer over MCP as over the records API, with either credential', () => {
  test(
    'APP-AI-MCP-RBAC-030: for an admin, a member, a viewer and a custom role, MCP with an API key and MCP with an OAuth token answer every table, field and row question exactly as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      executeQuery,
      mcpClient,
      oauthClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the ledger, with MCP on
      await startServerWithSchema(ledgerParityApp, { env: { MCP_ENABLED: 'true' } })
      // WHEN: each person asks every question on the records API and over MCP with both credentials
      // THEN: every MCP answer matches the records API's
      await expectEveryRoleAnsweredAsTheRecordsApi({
        request,
        signIn,
        executeQuery,
        mcpClient,
        oauthClient,
        createApiKey,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )
})

/**
 * The second parity sheet (`-032`). `-030` compares reads, row rules and
 * hidden-versus-missing answers; this one compares what `-030` cannot show:
 *
 * | Cell                     | How it is asserted                                                   |
 * |--------------------------|----------------------------------------------------------------------|
 * | every tool on offer      | list, read, create, update and delete offered exactly where REST allows |
 * | a viewer write grant     | `shifts.create` names `viewer`                                         |
 * | a group grant            | `payslips` grants `group:payroll`, which Marc holds and Nina does not |
 * | a create row rule        | a shift may be created only for the Paris site                       |
 * | field write, by value    | `note` is written by admins only: the value stored is compared       |
 *
 * Each person asks through the records API, then over MCP with her API key and
 * with an OAuth token. Every write names its own shift or employee, so no
 * surface changes what another reads.
 */
const officeParityApp = {
  name: 'office',
  auth: { ...MCP_AUTH, groups: [{ name: 'payroll' }] },
  tables: [
    {
      name: 'shifts',
      fields: [
        { name: 'shift', type: 'single-line-text' as const, required: true },
        { name: 'site', type: 'single-line-text' as const },
        { name: 'note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member', 'viewer'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [{ field: 'note', write: ['admin'] }],
      },
      rowLevelPermissions: {
        create: { when: { field: 'site', operator: 'eq' as const, value: 'paris' } },
      },
    },
    {
      name: 'payslips',
      fields: [
        { name: 'employee', type: 'single-line-text' as const, required: true },
        { name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'group:payroll'],
        create: ['admin', 'group:payroll'],
        update: ['admin', 'group:payroll'],
        delete: ['admin'],
      },
    },
  ],
}

const OFFICE_OPERATIONS = ['list', 'read', 'create', 'update', 'delete'] as const
type OfficeOperation = (typeof OFFICE_OPERATIONS)[number]
type OfficeTable = 'shifts' | 'payslips'

/** What one person learns on one surface. */
interface OfficeSheet {
  /** Per table and operation: whether the call was allowed. */
  readonly allowed: Readonly<Record<OfficeTable, Readonly<Record<OfficeOperation, boolean>>>>
  /** A shift for another site than Paris: allowed or not. */
  readonly createOutsideRule: boolean
  /** A shift created with a note: whether it was stored, and the note stored with it. */
  readonly createWithNote: { readonly stored: boolean; readonly note: unknown }
  /** An update of the note on a shift she may update: the note stored afterwards. */
  readonly updateNote: unknown
}

/** The rows one surface may change: its own, so no surface sees another's writes. */
interface OfficeRows {
  readonly shiftId: string
  readonly disposableShiftId: string
  readonly payslipId: string
  readonly disposablePayslipId: string
  /** A label unique to this person and surface, carried by every row it writes. */
  readonly tag: string
}

const officeRowValue = async (
  executeQuery: RbacFixtures['executeQuery'],
  sql: string,
  params: unknown[]
): Promise<{ readonly stored: boolean; readonly value: unknown }> => {
  const { rows } = await executeQuery(sql, params)
  return { stored: rows.length > 0, value: rows[0]?.['note'] }
}

/** Whether an HTTP status is a success. */
const isSuccessStatus = (status: number): boolean => status >= 200 && status < 300

/** Ask every office question through the records API, as the signed-in person. */
const askOfficeRecordsApi = async (
  request: APIRequestContext,
  executeQuery: RbacFixtures['executeQuery'],
  rows: OfficeRows
): Promise<OfficeSheet> => {
  const ok = isSuccessStatus
  const ask = async (table: OfficeTable, rowId: string, disposableId: string, data: object) => ({
    list: ok((await request.get(`/api/tables/${table}/records`)).status()),
    read: ok((await request.get(`/api/tables/${table}/records/${rowId}`)).status()),
    create: ok(
      (await request.post(`/api/tables/${table}/records`, { data: { fields: data } })).status()
    ),
    update: ok(
      (
        await request.patch(`/api/tables/${table}/records/${rowId}`, {
          data: { fields: table === 'shifts' ? { shift: `${rows.tag} late` } : { amount: 10 } },
        })
      ).status()
    ),
    delete: ok((await request.delete(`/api/tables/${table}/records/${disposableId}`)).status()),
  })
  const allowed = {
    shifts: await ask('shifts', rows.shiftId, rows.disposableShiftId, {
      shift: `${rows.tag} early`,
      site: 'paris',
    }),
    payslips: await ask('payslips', rows.payslipId, rows.disposablePayslipId, {
      employee: `${rows.tag} payslip`,
      amount: 2100,
    }),
  }
  const outside = await request.post('/api/tables/shifts/records', {
    data: { fields: { shift: `${rows.tag} lyon`, site: 'lyon' } },
  })
  await request.post('/api/tables/shifts/records', {
    data: { fields: { shift: `${rows.tag} noted`, site: 'paris', note: 'Bring the keys' } },
  })
  const noted = await officeRowValue(executeQuery, 'SELECT note FROM shifts WHERE shift = $1', [
    `${rows.tag} noted`,
  ])
  await request.patch(`/api/tables/shifts/records/${rows.shiftId}`, {
    data: { fields: { note: 'Cover for Paul' } },
  })
  const updated = await officeRowValue(executeQuery, 'SELECT note FROM shifts WHERE id = $1', [
    rows.shiftId,
  ])
  return {
    allowed,
    createOutsideRule: ok(outside.status()),
    createWithNote: { stored: noted.stored, note: noted.value },
    updateNote: updated.value,
  }
}

/** Ask every office question over MCP, with whichever credential the client holds. */
const askOfficeMcp = async (
  mcpClient: McpTestHelper,
  executeQuery: RbacFixtures['executeQuery'],
  rows: OfficeRows
): Promise<OfficeSheet> => {
  const ok = async (tool: string, args: Record<string, unknown>) => {
    const response = await mcpClient.callToolRaw(`office_${tool}`, args)
    return !('error' in response) && response.result.isError !== true
  }
  const ask = async (table: OfficeTable, rowId: string, disposableId: string, data: object) => ({
    list: await ok(`${table}_list`, { limit: 100 }),
    read: await ok(`${table}_read`, { id: rowId }),
    create: await ok(`${table}_create`, { data }),
    update: await ok(`${table}_update`, {
      id: rowId,
      data: table === 'shifts' ? { shift: `${rows.tag} late` } : { amount: 10 },
    }),
    delete: await ok(`${table}_delete`, { id: disposableId }),
  })
  const allowed = {
    shifts: await ask('shifts', rows.shiftId, rows.disposableShiftId, {
      shift: `${rows.tag} early`,
      site: 'paris',
    }),
    payslips: await ask('payslips', rows.payslipId, rows.disposablePayslipId, {
      employee: `${rows.tag} payslip`,
      amount: 2100,
    }),
  }
  const createOutsideRule = await ok('shifts_create', {
    data: { shift: `${rows.tag} lyon`, site: 'lyon' },
  })
  await ok('shifts_create', {
    data: { shift: `${rows.tag} noted`, site: 'paris', note: 'Bring the keys' },
  })
  const noted = await officeRowValue(executeQuery, 'SELECT note FROM shifts WHERE shift = $1', [
    `${rows.tag} noted`,
  ])
  await ok('shifts_update', { id: rows.shiftId, data: { note: 'Cover for Paul' } })
  const updated = await officeRowValue(executeQuery, 'SELECT note FROM shifts WHERE id = $1', [
    rows.shiftId,
  ])
  return {
    allowed,
    createOutsideRule,
    createWithNote: { stored: noted.stored, note: noted.value },
    updateNote: updated.value,
  }
}

/** The team id of the `payroll` group, as the native list-teams endpoint answers it. */
const payrollTeamId = async (request: APIRequestContext): Promise<string> => {
  const listed = await request.get('/api/auth/organization/list-teams')
  const { teams } = (await listed.json()) as { teams: readonly { id: string; name: string }[] }
  const team = teams.find((candidate) => candidate.name === 'payroll')
  expect(team, 'the payroll group exists').toBeDefined()
  return team!.id
}

/**
 * APP-AI-MCP-RBAC-032, once the office app is booted: an admin, a member in the
 * payroll group, a member outside it and a viewer each ask every question on
 * the records API and over MCP with both credentials; every MCP answer, and
 * every tool offered, must match the records API.
 */
const expectOfficeAnsweredAsTheRecordsApi = async ({
  request,
  signIn,
  executeQuery,
  mcpClient,
  oauthClient,
  createApiKey,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  createAuthenticatedViewer,
}: Pick<
  RbacFixtures,
  | 'request'
  | 'signIn'
  | 'executeQuery'
  | 'mcpClient'
  | 'oauthClient'
  | 'createApiKey'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
>): Promise<void> => {
  // AND: four people, each with a session, an API key and an OAuth token;
  // Marc is put in the payroll group by the admin
  const people = [
    { who: 'admin', email: 'ines@office.example', password: 'Office-Admin-2026!' },
    { who: 'payroll member', email: 'marc@office.example', password: 'Office-Marc-2026!' },
    { who: 'member', email: 'nina@office.example', password: 'Office-Nina-2026!' },
    { who: 'viewer', email: 'vera@office.example', password: 'Office-Vera-2026!' },
  ] as const
  const cast: Array<(typeof people)[number] & { readonly id: string }> = []
  for (const person of people) {
    const account = { email: person.email, password: person.password }
    const created =
      person.who === 'admin'
        ? await createAuthenticatedAdmin(account)
        : person.who === 'viewer'
          ? await createAuthenticatedViewer(account)
          : await createAuthenticatedMember(account)
    cast.push({ ...person, id: created.user.id })
  }
  await signIn({ email: people[0].email, password: people[0].password })
  const joined = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: await payrollTeamId(request), userId: cast[1]!.id },
  })
  expect(joined.status()).toBe(200)
  const credentials: Record<string, { key: string; token: string }> = {}
  for (const person of cast) {
    await signIn({ email: person.email, password: person.password })
    credentials[person.who] = {
      key: (await createApiKey({ name: `mcp-${person.email}` })).key,
      token: await acquireOauthAccessToken(oauthClient, request),
    }
  }

  // AND: each question gets rows of its own
  const insert = async (sql: string, value: string) =>
    String((await executeQuery(sql, [value])).rows[0]?.id)
  const shift = (name: string) =>
    insert("INSERT INTO shifts (shift, site) VALUES ($1, 'paris') RETURNING id", name)
  const payslip = (name: string) =>
    insert('INSERT INTO payslips (employee, amount) VALUES ($1, 1800) RETURNING id', name)
  const seedRows = async (tag: string): Promise<OfficeRows> => ({
    shiftId: await shift(`${tag} seeded`),
    disposableShiftId: await shift(`${tag} disposable`),
    payslipId: await payslip(`${tag} seeded`),
    disposablePayslipId: await payslip(`${tag} disposable`),
    tag,
  })

  // WHEN: each person asks every question on each surface, and lists her tools
  const sheets: Record<string, Record<string, OfficeSheet>> = {}
  const offered: Record<string, Record<string, readonly string[]>> = {}
  for (const person of cast) {
    await signIn({ email: person.email, password: person.password })
    sheets[person.who] = {
      'records API': await askOfficeRecordsApi(
        request,
        executeQuery,
        await seedRows(`${person.who} REST`)
      ),
    }
    offered[person.who] = {}
    for (const [surface, credential] of [
      ['MCP with an API key', asApiKey(credentials[person.who]!.key)],
      ['MCP with an OAuth token', asBearer(credentials[person.who]!.token)],
    ] as const) {
      await mcpClient.connect('http', credential)
      offered[person.who]![surface] = offeredTools((await mcpClient.listTools()).tools)
        .filter((name) => /^office_(shifts|payslips)_/.test(name))
        .toSorted()
      sheets[person.who]![surface] = await askOfficeMcp(
        mcpClient,
        executeQuery,
        await seedRows(`${person.who} ${surface}`)
      )
    }
  }

  // THEN: for every person, each MCP credential answers exactly as the records API
  for (const person of cast) {
    const rest = sheets[person.who]!['records API']!
    for (const surface of ['MCP with an API key', 'MCP with an OAuth token']) {
      expect.soft(sheets[person.who]![surface], `${person.who}, ${surface}`).toEqual(rest)
      // AND: a tool is offered exactly where the records API allows its call
      const expectedTools = (['shifts', 'payslips'] as const)
        .flatMap((table) =>
          OFFICE_OPERATIONS.filter((operation) => rest.allowed[table][operation]).map(
            (operation) => `office_${table}_${operation}`
          )
        )
        .toSorted()
      expect
        .soft(offered[person.who]![surface], `${person.who}, ${surface}, tools`)
        .toEqual(expectedTools)
    }
  }

  // AND (controls, so the parity above is not two surfaces refusing the same cells by chance):
  const restOf = (who: string) => sheets[who]!['records API']!
  expect(restOf('viewer').allowed.shifts).toEqual({
    list: true,
    read: true,
    create: true,
    update: false,
    delete: false,
  })
  expect(restOf('payroll member').allowed.payslips).toEqual({
    list: true,
    read: true,
    create: true,
    update: true,
    delete: false,
  })
  expect(Object.values(restOf('member').allowed.payslips)).not.toContain(true)
  for (const who of ['admin', 'payroll member', 'member', 'viewer']) {
    expect(restOf(who).createOutsideRule, who).toBe(who === 'admin')
  }
  expect(restOf('admin').createWithNote).toEqual({ stored: true, note: 'Bring the keys' })
  expect(restOf('admin').updateNote).toBe('Cover for Paul')
  for (const who of ['payroll member', 'member', 'viewer']) {
    expect(restOf(who).createWithNote.note ?? null, who).toBeNull()
    expect(restOf(who).updateNote ?? null, who).toBeNull()
  }
}

test.describe('US-AI-MCP-SERVER-RBAC: every tool, grant and write rule answers over MCP as over the records API', () => {
  test(
    'APP-AI-MCP-RBAC-032: for an admin, a member in a group, a member outside it and a viewer, each MCP credential is offered every tool exactly where the records API allows its call, and answers a viewer write grant, a group grant, a create row rule and a field write rule with the same outcome and the same stored values',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      executeQuery,
      mcpClient,
      oauthClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the office app, with MCP on
      await startServerWithSchema(officeParityApp, { env: { MCP_ENABLED: 'true' } })
      // WHEN: each person asks every question on the records API and over MCP with both credentials
      // THEN: every MCP answer, every stored value and every tool offered matches the records API
      await expectOfficeAnsweredAsTheRecordsApi({
        request,
        signIn,
        executeQuery,
        mcpClient,
        oauthClient,
        createApiKey,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )
})

/**
 * Two tables whose names hold `action` and `system` inside them. They are ordinary tables: the
 * internal and action-template tools are told by their own prefix, not by a word inside a table's
 * name.
 */
const teamBoardApp = {
  name: 'team',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'my_action_items',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member', 'viewer'] },
    },
    {
      name: 'ops_system_notes',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member', 'viewer'] },
    },
  ],
}

test.describe('US-AI-MCP-SERVER-RBAC: a table is offered by its permissions, whatever words its name holds', () => {
  test(
    'APP-AI-MCP-RBAC-033: a table whose name holds action or system is offered its list and read tools wherever the records API lets the caller read it, a member and a viewer included',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      executeQuery,
      mcpClient,
      createApiKey,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the team board with one row in each table, and a member and a
      // viewer with their own keys
      await startServerWithSchema(teamBoardApp, { env: { MCP_ENABLED: 'true' } })
      await executeQuery([
        "INSERT INTO my_action_items (title) VALUES ('Renew the office lease')",
        "INSERT INTO ops_system_notes (title) VALUES ('Backup restored on Monday')",
      ])
      const people = [
        {
          email: 'marc@team.example',
          password: 'Team-Member-2026!',
          create: createAuthenticatedMember,
        },
        {
          email: 'vera@team.example',
          password: 'Team-Viewer-2026!',
          create: createAuthenticatedViewer,
        },
      ]
      for (const person of people) {
        await person.create({ email: person.email, password: person.password })
        const key = await createApiKey({ name: `mcp-${person.email}` })

        // AND (control): the records API lets each read both tables
        await signIn({ email: person.email, password: person.password })
        expect((await request.get('/api/tables/my_action_items/records')).status()).toBe(200)
        expect((await request.get('/api/tables/ops_system_notes/records')).status()).toBe(200)

        // WHEN: each lists her tools
        await mcpClient.connect('http', asApiKey(key.key))
        const tools = offeredTools((await mcpClient.listTools()).tools)

        // THEN: both tables' list and read tools are offered
        expect(tools, person.email).toEqual(
          expect.arrayContaining([
            'team_my_action_items_list',
            'team_my_action_items_read',
            'team_ops_system_notes_list',
            'team_ops_system_notes_read',
          ])
        )

        // AND: each list answers its row
        const items = await mcpClient.callTool('team_my_action_items_list', { limit: 10 })
        expect(items.content[0]?.text ?? '', person.email).toContain('Renew the office lease')
        const notes = await mcpClient.callTool('team_ops_system_notes_list', { limit: 10 })
        expect(notes.content[0]?.text ?? '', person.email).toContain('Backup restored on Monday')
      }
    }
  )
})

/**
 * A contacts book with an action template and a manual automation, and no
 * AI-specific key: the app an administrator connects Claude to (DEC-1734,
 * DEC-1741). Its own tools are `crm_contacts_list`, `crm_contacts_read` and
 * `crm_automation_weekly-summary`; the `tag-vip` action template is never a
 * tool. The operator console's are every `crm_admin_*`, `crm_auth_*`,
 * `crm_system_*` and `crm_config_*` tool.
 */
const consoleBookApp = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'contacts',
      fields: [{ name: 'email', type: 'email' as const }],
      permissions: { read: ['admin', 'member'] },
    },
  ],
  actions: [
    {
      name: 'tag-vip',
      action: {
        name: 'remember_vip',
        type: 'state' as const,
        operator: 'set' as const,
        props: { key: 'last_vip', value: 'true' },
      },
    },
  ],
  automations: [
    {
      name: 'weekly-summary',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'markSent',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'summary_sent', value: 'true' },
        },
      ],
    },
  ],
}

const CONSOLE_PREFIXES = ['crm_admin_', 'crm_auth_', 'crm_system_', 'crm_config_'] as const

/** The operator-console tools among `names`. */
const consoleToolsIn = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.filter((name) => CONSOLE_PREFIXES.some((prefix) => name.startsWith(prefix)))

/** The loopback redirect of the clients the console-scope specs register. */
const CONSOLE_CALLBACK = 'http://localhost:33418/cb-console'

/** The redirect URI the hosted Claude apps send. */
const CLAUDE_HOSTED_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

/** Claude's published metadata document, its `client_id` moved to where the spec serves it. */
const claudeHostedDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: [CLAUDE_HOSTED_CALLBACK],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/**
 * The consent screen's line for the console scope, to an admin-tier account and to anyone else
 * (DEC-1734).
 */
const CONSOLE_SCOPE_ADMIN_EN =
  'Use the operator console’s tools: people, sign-ins, activity and settings, read only'
const CONSOLE_SCOPE_MEMBER_EN =
  'Use the operator console’s tools, which only administrators get. Your account gets nothing more.'
const CONSOLE_SCOPE_ADMIN_FR =
  'Utiliser les outils de la console d’administration : personnes, connexions, activité et réglages, en lecture seule'

/** The scopes a token response's space-separated `scope` names. */
const scopeList = (scope: string | undefined): ReadonlyArray<string> =>
  (scope ?? '').split(' ').filter((entry) => entry.length > 0)

/** What a connected client keeps: its id, the resource it asked for, its tokens and the granted scope. */
interface ConsoleConnection {
  readonly clientId: string
  readonly resource: string
  readonly accessToken: string
  readonly refreshToken: string
  readonly scope: string | undefined
}

/**
 * Have the person signed in on `request` authorise `clientId`, sending `scope`
 * only when given (no `scope` parameter at all otherwise), and redeem the code.
 */
const connectAsking = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  input: { readonly clientId: string; readonly redirectUri: string; readonly scope?: string }
): Promise<ConsoleConnection> => {
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    ...(input.scope !== undefined && { scope: input.scope }),
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: input.clientId,
    code,
    redirectUri: input.redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  expect(tokens.refresh_token, 'the grant carries a refresh token').toBeTruthy()
  return {
    clientId: input.clientId,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? '',
    scope: tokens.scope,
  }
}

/** Trade `connection`'s refresh token for a new access token, as a public client, naming `scope` when given. */
const refreshAsking = (request: APIRequestContext, connection: ConsoleConnection, scope?: string) =>
  request.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: connection.refreshToken,
      client_id: connection.clientId,
      resource: connection.resource,
      ...(scope !== undefined && { scope }),
    },
  })

/** The authorize link an ops assistant sends a person to, asking for the console scope. */
const consoleAuthorizeLink = async (clientId: string, resource: string): Promise<string> => {
  const pkce = await generatePkcePair()
  return `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CONSOLE_CALLBACK,
    scope: 'openid console',
    state: 'console-consent-state',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
    resource,
  }).toString()}`
}

test.describe('US-AI-MCP-SERVER-RBAC: an OAuth connection is offered the app, not the operator console', () => {
  test(
    'APP-AI-MCP-RBAC-034: an administrator connected by OAuth is offered her app tools and none of the operator console tools, which her API key keeps and her OAuth token may still call by name',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Claire administers the contacts book, holds an API key, and
      // connects Claude to it through the OAuth sign-in, asking for nothing more
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const key = await createApiKey({ name: 'claire-ops-key' })
      const token = await acquireOauthAccessToken(oauthClient, request)

      // AND (control): her API key is offered the operator console's tools
      await mcpClient.connect('http', asApiKey(key.key))
      const keyTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(keyTools).toContain('crm_admin_users_list')
      expect(keyTools).toContain('crm_config_read')
      expect(consoleToolsIn(keyTools).length).toBeGreaterThan(0)

      // WHEN: Claude lists its tools with her OAuth token
      await mcpClient.connect('http', asBearer(token))
      const oauthTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

      // THEN: it is offered her app's own tools: the contacts table's and the
      // manual automation's, with no AI-specific key in the config
      expect(oauthTools).toEqual(
        expect.arrayContaining([
          'crm_contacts_list',
          'crm_contacts_read',
          'crm_automation_weekly-summary',
        ])
      )

      // AND: the action template is no tool, over either credential
      expect(oauthTools).not.toContain('crm_action_tag-vip')
      expect(keyTools).not.toContain('crm_action_tag-vip')

      // AND: none of the operator console's
      expect(consoleToolsIn(oauthTools)).toEqual([])

      // AND: the console stays permitted: a call by name reads the directory,
      // as the admin API answers her
      const directory = await mcpClient.callToolRaw('crm_admin_users_list', { limit: 10 })
      expect('error' in directory ? directory.error : undefined).toBeUndefined()
      expect(JSON.stringify(directory)).toContain('claire@crm.example')
    }
  )

  test(
    'APP-AI-MCP-RBAC-035: a client that asks for the console scope is offered the operator console tools for an administrator and nothing more for a member',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Claire administers the contacts book and Marc is a member of it
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      const marc = { email: 'marc@crm.example', password: 'Marc-Member-2026!' }
      await createAuthenticatedMember({ ...marc, name: 'Marc Dupont' })
      const claire = { email: 'claire@crm.example', password: 'Claire-Admin-2026!' }
      await createAuthenticatedAdmin({ ...claire, name: 'Claire Martin' })

      // WHEN: Claire's ops assistant authorises asking for the console scope
      const claireToken = await acquireOauthAccessToken(oauthClient, request, 'openid console')
      await mcpClient.connect('http', asBearer(claireToken))
      const claireTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

      // THEN: it is offered the operator console's tools beside the app's
      expect(claireTools).toEqual(
        expect.arrayContaining(['crm_contacts_list', 'crm_admin_users_list', 'crm_config_read'])
      )
      expect(claireTools.some((name) => name.startsWith('crm_auth_'))).toBe(true)
      expect(claireTools.some((name) => name.startsWith('crm_system_'))).toBe(true)

      // WHEN: Marc's client authorises asking for the same scope
      await signIn(marc)
      const marcToken = await acquireOauthAccessToken(oauthClient, request, 'openid console')
      await mcpClient.connect('http', asBearer(marcToken))
      const marcTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

      // THEN: he is offered his app's tools and none of the console's
      expect(marcTools).toContain('crm_contacts_list')
      expect(consoleToolsIn(marcTools)).toEqual([])

      // AND: the scope gives him no permission: a console tool called by name
      // is refused and names nobody
      const refused = await mcpClient.callToolRaw('crm_admin_users_list', { limit: 10 })
      expect('error' in refused ? refused.error : undefined).toBeDefined()
      expect(JSON.stringify(refused)).not.toContain('claire@crm.example')
    }
  )

  test(
    'APP-AI-MCP-RBAC-036: a registered client that names no scope when it authorises is granted the identity scopes without console, keeps none of the console tools on refresh, and cannot widen to console by refreshing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Claire administers the contacts book and registers a desktop
      // client that keeps its connection with a refresh token
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Pipeline desk assistant',
        redirectUris: [CONSOLE_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
        grantTypes: ['authorization_code', 'refresh_token'],
      })

      // WHEN: the client authorises without any `scope` parameter
      const silent = await connectAsking(oauthClient, request, {
        clientId: client_id,
        redirectUri: CONSOLE_CALLBACK,
      })

      // THEN: the grant is the identity scopes, a refresh token included, and not console
      const granted = scopeList(silent.scope)
      expect(granted).toEqual(expect.arrayContaining(['openid', 'offline_access']))
      expect(granted).not.toContain('console')

      // AND: the token is offered the app's tools and none of the console's
      await mcpClient.connect('http', asBearer(silent.accessToken))
      const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(silentTools).toContain('crm_contacts_list')
      expect(consoleToolsIn(silentTools)).toEqual([])

      // WHEN: the client refreshes its connection, naming no scope
      const refreshed = await refreshAsking(request, silent)

      // THEN: the new token is offered none of the console's tools either
      expect(refreshed.status()).toBe(200)
      const refreshedBody = (await refreshed.json()) as { access_token: string; scope?: string }
      expect(scopeList(refreshedBody.scope)).not.toContain('console')
      await mcpClient.connect('http', asBearer(refreshedBody.access_token))
      const refreshedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(refreshedTools).toContain('crm_contacts_list')
      expect(consoleToolsIn(refreshedTools)).toEqual([])

      // WHEN: the client tries to widen the connection to console by refreshing
      const widened = await refreshAsking(request, silent, 'openid console')

      // THEN: the refresh is refused: console is added only by authorising again
      expect(widened.status()).toBe(400)
      expect(((await widened.json()) as { error?: string }).error).toBe('invalid_scope')

      // AND (control): the same client naming console when it authorises is
      // offered the console tools, so the absence above is the rule, not a fault
      const named = await connectAsking(oauthClient, request, {
        clientId: client_id,
        redirectUri: CONSOLE_CALLBACK,
        scope: 'openid offline_access console',
      })
      expect(scopeList(named.scope)).toContain('console')
      await mcpClient.connect('http', asBearer(named.accessToken))
      const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(namedTools).toEqual(
        expect.arrayContaining(['crm_admin_users_list', 'crm_config_read'])
      )
    }
  )

  test(
    'APP-AI-MCP-RBAC-037: a client identified by its metadata document that names no scope when it authorises is offered none of the console tools, before and after a refresh',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Claude's published document, served at an https address, and
      // the contacts book with MCP on, which trusts that host's certificate.
      // The document fetch needs the CA at process start, so this boot is spawned.
      const path = '/oauth/mcp-oauth-client-metadata'
      const served = await startMetadataDocumentHost('claude-client.test', {
        [path]: { document: claudeHostedDocument },
      })
      const clientId = served.url(path)
      try {
        await startServerWithSchema(consoleBookApp, {
          mode: 'spawn',
          env: { MCP_ENABLED: 'true', ...served.serverEnv },
        })
        await createAuthenticatedAdmin({
          email: 'claire@crm.example',
          password: 'Claire-Admin-2026!',
          name: 'Claire Martin',
        })

        // WHEN: Claire connects Claude, which authorises without any `scope` parameter
        const silent = await connectAsking(oauthClient, request, {
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
        })

        // THEN: the grant names no console scope
        expect(scopeList(silent.scope)).not.toContain('console')

        // AND: Claude is offered her app's tools and none of the console's
        await mcpClient.connect('http', asBearer(silent.accessToken))
        const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(silentTools).toEqual(
          expect.arrayContaining(['crm_contacts_list', 'crm_automation_weekly-summary'])
        )
        expect(consoleToolsIn(silentTools)).toEqual([])

        // WHEN: Claude refreshes its connection
        const refreshed = await refreshAsking(request, silent)

        // THEN: the refreshed token is offered none of the console's tools either
        expect(refreshed.status()).toBe(200)
        const refreshedBody = (await refreshed.json()) as { access_token: string }
        await mcpClient.connect('http', asBearer(refreshedBody.access_token))
        const refreshedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(refreshedTools).toContain('crm_contacts_list')
        expect(consoleToolsIn(refreshedTools)).toEqual([])

        // AND (control): the same document client naming console is offered them
        const named = await connectAsking(oauthClient, request, {
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          scope: 'openid offline_access console',
        })
        await mcpClient.connect('http', asBearer(named.accessToken))
        const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(namedTools).toContain('crm_admin_users_list')
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AI-MCP-RBAC-038: a client registered before console existed is granted console when it names it, without registering again',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Claire administers the contacts book, and her ops assistant's registration holds
      // only the identity scopes
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Ops assistant',
        redirectUris: [CONSOLE_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
        grantTypes: ['authorization_code', 'refresh_token'],
      })
      await executeQuery(
        `UPDATE auth.oauth_client
         SET scopes = ARRAY['openid', 'profile', 'email', 'offline_access']
         WHERE client_id = $1`,
        [client_id]
      )

      // WHEN: the assistant authorises naming the console scope
      const named = await connectAsking(oauthClient, request, {
        clientId: client_id,
        redirectUri: CONSOLE_CALLBACK,
        scope: 'openid offline_access console',
      })

      // THEN: console is granted, with no new registration
      expect(scopeList(named.scope)).toContain('console')

      // AND: the assistant is offered the console tools beside the app's
      await mcpClient.connect('http', asBearer(named.accessToken))
      const tools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(tools).toEqual(
        expect.arrayContaining(['crm_contacts_list', 'crm_admin_users_list', 'crm_config_read'])
      )

      // AND: a scope the server does not accept is still refused for that client
      const pkce = await generatePkcePair()
      const unknown = await request.get(
        `/api/auth/oauth2/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri: CONSOLE_CALLBACK,
          scope: 'openid payroll:export',
          code_challenge: pkce.codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
        { maxRedirects: 0 }
      )
      expect(unknown.headers()['location'] ?? '').toContain('error=invalid_scope')
    }
  )

  test(
    'APP-AI-MCP-RBAC-039: the consent screen tells an administrator in plain words that the client asks to read the operator console, and tells a member it adds nothing for her account',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      request,
      startServerWithSchema,
      oauthClient,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Claire administers the contacts book, Marc is a member of it,
      // and an ops assistant is registered
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      const marc = { email: 'marc@crm.example', password: 'Marc-Member-2026!' }
      await createAuthenticatedMember({ ...marc, name: 'Marc Dupont' })
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Ops assistant',
        redirectUris: [CONSOLE_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const resource = await discoverMcpResourceIdentifier(request)

      // WHEN: the assistant sends Claire to consent, asking for the console scope
      await page.goto(await consoleAuthorizeLink(client_id, resource))

      // THEN: she is told, in words, what the console scope offers her client
      await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toBeVisible()
      // AND: the raw scope name is never the only thing she reads
      await expect(page.getByText('console', { exact: true }).first()).toBeVisible()
      await expect(page.getByText(CONSOLE_SCOPE_MEMBER_EN)).toHaveCount(0)

      // WHEN: Marc is sent to consent by the same request
      await signIn(marc)
      await page.goto(await consoleAuthorizeLink(client_id, resource))

      // THEN: he is told the scope adds nothing for his account
      await expect(page.getByText(CONSOLE_SCOPE_MEMBER_EN)).toBeVisible()
      // AND: he is not promised the console
      await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toHaveCount(0)
    }
  )

  test(
    'APP-AI-MCP-RBAC-040: in an app whose default language is French, the consent screen describes the console scope in French',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, request, startServerWithSchema, oauthClient, createAuthenticatedAdmin }) => {
      // GIVEN: a French-speaking contacts book, administered by Claire
      await startServerWithSchema(
        {
          ...consoleBookApp,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Assistant d’exploitation',
        redirectUris: [CONSOLE_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const resource = await discoverMcpResourceIdentifier(request)

      // WHEN: the assistant sends her to consent, asking for the console scope
      await page.goto(await consoleAuthorizeLink(client_id, resource))

      // THEN: the console scope is described in French
      await expect(page.getByText(CONSOLE_SCOPE_ADMIN_FR)).toBeVisible()
      await expect(page.getByText(CONSOLE_SCOPE_ADMIN_EN)).toHaveCount(0)
    }
  )

  test(
    'APP-AI-MCP-RBAC-041: a metadata document that lists console among its scopes is accepted like a registration that asks for it: the client is stored without console, an authorisation naming no scope is offered no console tool, and one naming console is',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an ops assistant whose published document lists console among its scopes
      const path = '/oauth/ops-assistant-metadata'
      const served = await startMetadataDocumentHost('ops-assistant.test', {
        [path]: {
          document: (clientId: string) => ({
            ...claudeHostedDocument(clientId),
            client_name: 'Ops assistant',
            scope: 'openid profile offline_access console',
          }),
        },
      })
      const clientId = served.url(path)
      try {
        await startServerWithSchema(consoleBookApp, {
          mode: 'spawn',
          env: { MCP_ENABLED: 'true', ...served.serverEnv },
        })
        await createAuthenticatedAdmin({
          email: 'claire@crm.example',
          password: 'Claire-Admin-2026!',
          name: 'Claire Martin',
        })

        // WHEN: Claire connects it, and it authorises without any `scope` parameter
        const silent = await connectAsking(oauthClient, request, {
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
        })

        // THEN: the client is stored, without console among its scopes
        const stored = await executeQuery(
          'SELECT scopes FROM auth.oauth_client WHERE client_id = $1',
          [clientId]
        )
        expect(stored.rows).toHaveLength(1)
        expect((stored.rows[0] as { readonly scopes: ReadonlyArray<string> }).scopes).not.toContain(
          'console'
        )

        // AND: the grant names no console scope, and no console tool is offered
        expect(scopeList(silent.scope)).not.toContain('console')
        await mcpClient.connect('http', asBearer(silent.accessToken))
        const silentTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(silentTools).toContain('crm_contacts_list')
        expect(consoleToolsIn(silentTools)).toEqual([])

        // AND WHEN: it authorises naming console, as its administrator configured it
        const named = await connectAsking(oauthClient, request, {
          clientId,
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          scope: 'openid offline_access console',
        })

        // THEN: the console tools are offered to Claire, an administrator
        await mcpClient.connect('http', asBearer(named.accessToken))
        const namedTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(namedTools).toContain('crm_admin_users_list')
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AI-MCP-RBAC-044: an authorisation starts only at the authorize address opened in the browser: a pushed authorization request is neither advertised nor served, a request_uri is refused, and a form posted to the authorize address is refused 405 without reaching the consent screen, while the same request opened in the browser asking for console reaches it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, oauthClient, createAuthenticatedAdmin }) => {
      // GIVEN: Claire administers the contacts book and an ops assistant is registered
      await startServerWithSchema(consoleBookApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Ops assistant',
        redirectUris: [CONSOLE_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const resource = await discoverMcpResourceIdentifier(request)
      const pkce = await generatePkcePair()
      const askingConsole = {
        response_type: 'code',
        client_id,
        redirect_uri: CONSOLE_CALLBACK,
        scope: 'openid console',
        state: 'one-door-state',
        code_challenge: pkce.codeChallenge,
        code_challenge_method: 'S256',
        resource,
      }

      // THEN: the server's metadata offers no pushed authorization request
      const metadata = (await (
        await request.get('/.well-known/oauth-authorization-server')
      ).json()) as Readonly<Record<string, unknown>>
      expect(metadata['pushed_authorization_request_endpoint']).toBeUndefined()
      expect(metadata['require_pushed_authorization_requests']).not.toBe(true)
      expect(metadata['request_uri_parameter_supported']).toBe(false)

      // AND: nothing answers at the address such a request would be pushed to
      const pushed = await request.post('/api/auth/oauth2/par', {
        form: askingConsole,
        maxRedirects: 0,
      })
      expect(pushed.status()).toBe(404)

      // AND: an authorisation naming a pushed request is refused, and no code is issued
      const byReference = await request.get(
        `/api/auth/oauth2/authorize?${new URLSearchParams({
          client_id,
          request_uri: 'urn:ietf:params:oauth:request_uri:ops-assistant-console',
        }).toString()}`,
        { maxRedirects: 0 }
      )
      const byReferenceLocation = byReference.headers()['location'] ?? ''
      expect(byReferenceLocation).toContain('error=request_uri_not_supported')
      expect(byReferenceLocation).not.toContain('code=')

      // WHEN: the assistant posts the same authorisation as a form, asking for console
      const posted = await request.post('/api/auth/oauth2/authorize', {
        form: askingConsole,
        maxRedirects: 0,
      })

      // THEN: the form is refused: GET is the only way to start an authorisation
      expect(posted.status()).toBe(405)
      expect(posted.headers()['allow']).toBe('GET')
      // AND: it leads nowhere: no consent screen, no code, no error sent to the client
      expect(posted.headers()['location']).toBeUndefined()

      // AND (control): the same request opened in the browser reaches Claire's consent screen,
      // console included, as the plain authorisation does
      const opened = await request.get(
        `/api/auth/oauth2/authorize?${new URLSearchParams(askingConsole).toString()}`,
        { maxRedirects: 0 }
      )
      expect(opened.status()).toBe(302)
      const openedLocation = opened.headers()['location'] ?? ''
      expect(openedLocation).toContain('/oauth/consent')
      expect(openedLocation).not.toContain('error=')
    }
  )
})

/**
 * A print studio with no AI-specific key in its config (DEC-1741), for
 * APP-AI-MCP-RBAC-042 and -043. Every surface that names what an AI client
 * reaches must name the same thing as `tools/list`, which must hold what the
 * records API and the automation trigger route admit.
 *
 * | table / automation | viewer | member              | bookkeeper (custom)      | finance group | admin |
 * |--------------------|--------|---------------------|--------------------------|---------------|-------|
 * | `jobs`             | read   | read, create, update| read                     | —             | all   |
 * | `invoices`         | —      | —                   | read, create, update     | —             | all   |
 * | `budgets`          | —      | —                   | —                        | read, update  | all   |
 * | `proofs`           | —      | create (drop box)   | —                        | —             | all   |
 * | `send-reminders`   | —      | start               | — (requiredRole member)  | —             | start |
 * | `close-quarter`    | —      | —                   | —                        | —             | start |
 */
const studioApp = {
  name: 'studio',
  auth: {
    ...MCP_AUTH,
    roles: [{ name: 'bookkeeper', description: 'Keeps the invoices' }],
    groups: [{ name: 'finance' }],
  },
  tables: [
    {
      name: 'jobs',
      fields: [{ name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member', 'viewer', 'bookkeeper'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      name: 'invoices',
      fields: [{ name: 'reference', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'bookkeeper'],
        create: ['admin', 'bookkeeper'],
        update: ['admin', 'bookkeeper'],
        delete: ['admin'],
      },
    },
    {
      name: 'budgets',
      fields: [{ name: 'line', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'group:finance'],
        create: ['admin'],
        update: ['admin', 'group:finance'],
        delete: ['admin'],
      },
    },
    {
      name: 'proofs',
      fields: [{ name: 'file_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin'], create: ['admin', 'member'], delete: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'send-reminders',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      permissions: { trigger: ['admin', 'member', 'bookkeeper'] },
      actions: [
        {
          name: 'remember_reminders',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'reminders_sent', value: 'true' },
        },
      ],
    },
    {
      name: 'close-quarter',
      trigger: { type: 'manual' as const },
      permissions: { trigger: ['admin'] },
      actions: [
        {
          name: 'remember_closing',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'quarter_closed', value: 'true' },
        },
      ],
    },
  ],
}

const STUDIO_TABLES = ['jobs', 'invoices', 'budgets', 'proofs'] as const
type StudioTable = (typeof STUDIO_TABLES)[number]
const STUDIO_OPERATIONS = ['list', 'read', 'create', 'update', 'delete'] as const
const STUDIO_AUTOMATIONS = ['send-reminders', 'close-quarter'] as const

/** One sample row per table, as a create sends it. */
const STUDIO_SAMPLES: Record<StudioTable, Record<string, string>> = {
  jobs: { title: 'Wedding invitations, 120 copies' },
  invoices: { reference: 'FA-2026-0412' },
  budgets: { line: 'Paper stock, Q4' },
  proofs: { file_name: 'invitation-proof-v2.pdf' },
}

/** Every tool name a full catalogue of the studio could hold, tables and automations. */
const everyStudioToolName = (): readonly string[] => [
  ...STUDIO_TABLES.flatMap((table) =>
    STUDIO_OPERATIONS.map((operation) => `studio_${table}_${operation}`)
  ),
  ...STUDIO_AUTOMATIONS.map((name) => `studio_automation_${name}`),
]

/** The studio's own tools among `names`: no console tool, no other app's. */
const studioToolsIn = (names: readonly string[]): readonly string[] =>
  names.filter((name) => everyStudioToolName().includes(name)).toSorted()

/** The tables and automations a set of studio tool names reaches. */
const reachOf = (names: readonly string[]) => ({
  tables: STUDIO_TABLES.filter((table) =>
    names.some((name) => name.startsWith(`studio_${table}_`))
  ),
  automations: STUDIO_AUTOMATIONS.filter((name) => names.includes(`studio_automation_${name}`)),
})

/** Seed one row per table, and a second one a delete may remove; answer their ids. */
const seedStudio = async (executeQuery: RbacFixtures['executeQuery'], tag: string) => {
  const ids: Record<string, string> = {}
  for (const table of STUDIO_TABLES) {
    const [column, value] = Object.entries(STUDIO_SAMPLES[table])[0]!
    for (const suffix of ['kept', 'disposable']) {
      const inserted = await executeQuery(
        `INSERT INTO ${table} (${column}) VALUES ($1) RETURNING id`,
        [`${value} (${tag} ${suffix})`]
      )
      ids[`${table}:${suffix}`] = String(inserted.rows[0]?.id)
    }
  }
  return ids
}

/**
 * The studio tool names the records API and the trigger route admit the
 * person signed in on `request`, found by asking each of them once.
 */
const restAdmittedStudioTools = async (
  request: APIRequestContext,
  ids: Record<string, string>
): Promise<readonly string[]> => {
  const admitted: string[] = []
  const ok = isSuccessStatus
  for (const table of STUDIO_TABLES) {
    const kept = ids[`${table}:kept`]
    const statuses = {
      list: (await request.get(`/api/tables/${table}/records`)).status(),
      read: (await request.get(`/api/tables/${table}/records/${kept}`)).status(),
      create: (
        await request.post(`/api/tables/${table}/records`, {
          data: { fields: STUDIO_SAMPLES[table] },
        })
      ).status(),
      update: (
        await request.patch(`/api/tables/${table}/records/${kept}`, {
          data: { fields: STUDIO_SAMPLES[table] },
        })
      ).status(),
      delete: (
        await request.delete(`/api/tables/${table}/records/${ids[`${table}:disposable`]}`)
      ).status(),
    }
    for (const operation of STUDIO_OPERATIONS) {
      if (ok(statuses[operation])) admitted.push(`studio_${table}_${operation}`)
    }
  }
  for (const name of STUDIO_AUTOMATIONS) {
    const started = await request.post(`/api/automations/${name}/trigger`, { data: {} })
    if (ok(started.status())) admitted.push(`studio_automation_${name}`)
  }
  return admitted.toSorted()
}

/** Connect a registered client by OAuth with the given access choice; answer its token. */
const connectStudioClient = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  clientId: string,
  access: 'read' | 'full'
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/cb-studio'
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri,
    scope: 'openid',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    access,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return tokens.access_token
}

/** Register a native client the studio's people connect, named `name`. */
const registerStudioClient = async (oauthClient: OAuthTestHelper, name: string) =>
  (
    await oauthClient.registerClient({
      clientName: name,
      redirectUris: ['http://localhost:33418/cb-studio'],
      applicationType: 'native',
      tokenEndpointAuthMethod: 'none',
    })
  ).client_id

/** The studio tool names `tools/list` offers `credential`. */
const offeredStudioTools = async (
  mcpClient: McpTestHelper,
  credential: Parameters<McpTestHelper['connect']>[1]
): Promise<readonly string[]> => {
  await mcpClient.connect('http', credential)
  return studioToolsIn((await mcpClient.listTools()).tools.map((tool) => tool.name))
}

/** The fixtures the two print studio criteria read. */
type StudioFixtures<K extends keyof Parameters<Parameters<typeof test>[2]>[0]> = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  K
>

/** What APP-AI-MCP-RBAC-042 asks of the print studio, for its @spec and its regression step. */
const expectStudioSurfacesNameTheOfferedReach = async ({
  page,
  request,
  startServerWithSchema,
  mcpClient,
  oauthClient,
  createAuthenticatedViewer,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
}: StudioFixtures<
  | 'page'
  | 'request'
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'oauthClient'
  | 'createAuthenticatedViewer'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
>): Promise<void> => {
  // GIVEN: the print studio with MCP on and no AI-specific key, and a
  // viewer, a member and an administrator
  await startServerWithSchema(studioApp, { env: { MCP_ENABLED: 'true' } })
  const people = [
    { role: 'viewer', email: 'victor@studio.example', create: createAuthenticatedViewer },
    { role: 'member', email: 'maya@studio.example', create: createAuthenticatedMember },
    { role: 'admin', email: 'adele@studio.example', create: createAuthenticatedAdmin },
  ] as const

  for (const person of people) {
    await person.create({ email: person.email })
    const readerId = await registerStudioClient(oauthClient, `Claude lecture ${person.role}`)
    const writerId = await registerStudioClient(oauthClient, `Claude atelier ${person.role}`)

    // WHEN: she opens the consent screen, then connects one client read
    // only and another to read and change
    await page.goto(`/oauth/consent?client_id=${writerId}&scope=openid`)
    const consentTables = await page
      .getByTestId('oauth-consent-tables')
      .getByRole('listitem')
      .allTextContents()
    const consentAutomations = await page
      .getByTestId('oauth-consent-automations')
      .getByRole('listitem')
      .allTextContents()
    const readOnlyToken = await connectStudioClient(oauthClient, request, readerId, 'read')
    const readWriteToken = await connectStudioClient(oauthClient, request, writerId, 'full')
    const readOnlyTools = await offeredStudioTools(mcpClient, asBearer(readOnlyToken))
    const readWriteTools = await offeredStudioTools(mcpClient, asBearer(readWriteToken))
    const listed = await request.get('/api/account/connected-apps')
    expect(listed.status(), await listed.text()).toBe(200)
    const rows = (
      (await listed.json()) as {
        readonly connections: ReadonlyArray<{
          readonly name: string | null
          readonly tables: readonly string[]
          readonly automations?: readonly string[]
        }>
      }
    ).connections
    const rowOf = (name: string) => rows.find((row) => row.name === name)

    // THEN (control): a read-and-change connection is offered some tool
    // to everyone, so an empty answer cannot pass for agreement
    expect(readWriteTools.length, `${person.role} is offered tools`).toBeGreaterThan(0)

    // AND: the consent screen names what the read-and-change tools reach
    expect(
      { tables: consentTables, automations: consentAutomations },
      `${person.role} consent screen`
    ).toEqual(reachOf(readWriteTools))

    // AND: each Connected apps row names what its own connection's tools reach
    const readerRow = rowOf(`Claude lecture ${person.role}`)
    const writerRow = rowOf(`Claude atelier ${person.role}`)
    expect(
      { tables: readerRow?.tables, automations: readerRow?.automations },
      `${person.role} read-only row`
    ).toEqual(reachOf(readOnlyTools))
    expect(
      { tables: writerRow?.tables, automations: writerRow?.automations },
      `${person.role} read-and-change row`
    ).toEqual(reachOf(readWriteTools))

    // AND: a read-only connection is offered no automation and no write tool
    expect(reachOf(readOnlyTools).automations, `${person.role} read only`).toEqual([])
    expect(
      readOnlyTools.filter((name) => !/_(list|read)$/.test(name)),
      `${person.role} read only`
    ).toEqual([])
  }
}

/** What APP-AI-MCP-RBAC-043 asks of the print studio, for its @spec and its regression step. */
const expectStudioToolsMatchRest = async ({
  request,
  startServerWithSchema,
  executeQuery,
  signIn,
  mcpClient,
  oauthClient,
  createApiKey,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
}: StudioFixtures<
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'signIn'
  | 'mcpClient'
  | 'oauthClient'
  | 'createApiKey'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
>): Promise<void> => {
  // GIVEN: the print studio with MCP on and no AI-specific key; Basile holds
  // the custom bookkeeper role, and Fanny is a member put in the finance
  // group by the administrator
  await startServerWithSchema(studioApp, { env: { MCP_ENABLED: 'true' } })
  const admin = { email: 'adele@studio.example', password: 'Studio-Adele-2026!' }
  const basile = { email: 'basile@studio.example', password: 'Studio-Basile-2026!' }
  const fanny = { email: 'fanny@studio.example', password: 'Studio-Fanny-2026!' }
  await createAuthenticatedAdmin(admin)
  const basileAccount = await createAuthenticatedMember(basile)
  await executeQuery(`UPDATE auth.user SET role = 'bookkeeper' WHERE id = $1`, [
    basileAccount.user.id,
  ])
  const fannyAccount = await createAuthenticatedMember(fanny)
  await signIn(admin)
  const teams = (
    (await (await request.get('/api/auth/organization/list-teams')).json()) as {
      readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>
    }
  ).teams
  const joined = await request.post('/api/auth/organization/add-team-member', {
    data: {
      teamId: teams.find((team) => team.name === 'finance')?.id,
      userId: fannyAccount.user.id,
    },
  })
  expect(joined.status()).toBe(200)

  for (const person of [
    { who: 'bookkeeper', account: basile },
    { who: 'finance member', account: fanny },
  ]) {
    // WHEN: she asks the records API and the trigger route every question,
    // then asks tools/list with an API key and with an OAuth token
    await signIn(person.account)
    const key = (await createApiKey({ name: `mcp-${person.account.email}` })).key
    const clientId = await registerStudioClient(oauthClient, `Claude ${person.who}`)
    const token = await connectStudioClient(oauthClient, request, clientId, 'full')
    const admitted = await restAdmittedStudioTools(
      request,
      await seedStudio(executeQuery, person.who)
    )

    // THEN (control): the records API admits her somewhere and refuses her
    // somewhere, so the comparison can tell a wrong catalogue
    expect(admitted.length, `${person.who} REST admits something`).toBeGreaterThan(0)
    expect(admitted.length, `${person.who} REST refuses something`).toBeLessThan(
      everyStudioToolName().length
    )

    for (const credential of [
      { via: 'API key', header: asApiKey(key) },
      { via: 'OAuth', header: asBearer(token) },
    ]) {
      // AND: tools/list offers exactly what REST admits
      const offered = await offeredStudioTools(mcpClient, credential.header)
      expect(offered, `${person.who} over ${credential.via}`).toEqual(admitted)

      // AND: every other studio tool is answered as one the server does not have
      for (const name of everyStudioToolName().filter((tool) => !admitted.includes(tool))) {
        const refused = await mcpClient.callToolRaw(name, { id: '1' })
        expect(
          'error' in refused ? refused.error : refused,
          `${person.who} over ${credential.via}: ${name}`
        ).toEqual(expect.objectContaining({ code: -32_601, message: `Tool not found: ${name}` }))
      }
    }
  }
}

test.describe('US-AI-MCP-SERVER-RBAC: every surface names the reach tools/list offers, which is what REST admits', () => {
  test(
    'APP-AI-MCP-RBAC-042: for a viewer, a member and an admin, each connected by OAuth read only and read and change, the tables and manual automations the consent screen and the Connected apps row name are exactly those tools/list offers a tool for',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      request,
      startServerWithSchema,
      mcpClient,
      oauthClient,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the print studio with MCP on and no AI-specific key, a viewer, a member and an admin
      // WHEN: each opens the consent screen and connects one client read only, one to read and change
      // THEN: the consent screen and each Connected apps row name exactly what tools/list offers
      await expectStudioSurfacesNameTheOfferedReach({
        page,
        request,
        startServerWithSchema,
        mcpClient,
        oauthClient,
        createAuthenticatedViewer,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-AI-MCP-RBAC-043: for a custom role and a member reached through a group, over an API key and over OAuth, with no AI-specific key, tools/list holds exactly the table operations the records API admits and the automations the trigger route admits, and every other call answers -32601',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      mcpClient,
      oauthClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the print studio, a custom bookkeeper and a member reached through the finance group
      // WHEN: each asks REST every question, then tools/list over an API key and over OAuth
      // THEN: tools/list holds exactly what REST admits, and every other call answers -32601
      await expectStudioToolsMatchRest({
        request,
        startServerWithSchema,
        executeQuery,
        signIn,
        mcpClient,
        oauthClient,
        createApiKey,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
    }
  )
})
