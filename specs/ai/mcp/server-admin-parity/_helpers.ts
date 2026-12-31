/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { asApiKey } from '@/specs/fixtures/mcp'
import type {
  JsonRpcResponse,
  McpCallToolResult,
  McpTestHelper,
  McpToolDefinition,
} from '@/specs/fixtures/mcp'
import type { ApiKeyResult, AuthResult, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * Shared helpers for the admin read parity specs (`US-AI-MCP-SERVER-ADMIN-PARITY-*`).
 *
 * The first four lines are copied from `specs/ai/mcp/server-admin-reads.spec.ts`
 * rather than imported: importing a spec module registers its tests a second
 * time inside the importing file. The rest is what every parity area needs —
 * the admin, member and viewer keys, the admin audit trail read back through
 * the admin endpoint, and the two-sided role check.
 *
 * Every criterion-bearing helper below is named `expect*`. The `expect` prefix
 * is load-bearing: `check-progress.ts` counts a test with no `expect…(` call as
 * a False Green the moment it leaves `.fixme()`, and a helper named `assert*`
 * would leave its callers with none.
 */

/** The admin of every parity app — the person whose key reads and whose session reads the audit log. */
export const ADMIN_PERSON = {
  email: 'ines@crm.example',
  password: 'AdminPass123!',
  name: 'Ines Duval',
} as const

/** The member every area refuses. */
export const MEMBER_PERSON = {
  email: 'omar@crm.example',
  password: 'MemberPass123!',
  name: 'Omar Said',
} as const

/** The viewer every area refuses. */
export const VIEWER_PERSON = {
  email: 'lea@crm.example',
  password: 'ViewerPass123!',
  name: 'Lea Martin',
} as const

/** The text a tool answered, joined across its text parts. */
export const textOf = (result: McpCallToolResult): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/** The JSON body a tool answered — the mirrored route's own body, by contract. */
export const jsonOf = (result: McpCallToolResult): unknown => JSON.parse(textOf(result))

/** Call `name` and parse the JSON it answered. */
export const callJson = async (
  mcpClient: McpTestHelper,
  name: string,
  args: Record<string, unknown> = {}
): Promise<unknown> => jsonOf(await mcpClient.callTool(name, args))

/** The JSON-RPC error a refused or failed call answered, or `undefined` when it succeeded. */
export const rpcErrorOf = (
  response: JsonRpcResponse<McpCallToolResult>
): { readonly code: number; readonly message: string } | undefined =>
  'error' in response ? response.error : undefined

/** One admin audit-log entry, as `GET /api/admin/audit-log` answers it. */
export interface AuditEntry {
  readonly action: string
  readonly actor: { readonly id: string | null; readonly role?: string }
  readonly resource: { readonly type: string; readonly id?: string }
  readonly result: string
  readonly transport: string
}

/**
 * The admin audit-log entries attributed to `actorId`, read with the admin's
 * page session. The audit-log endpoint writes no audit event of its own, so
 * reading the trail does not grow it.
 */
export const auditEntriesOf = async (
  request: APIRequestContext,
  actorId: string
): Promise<ReadonlyArray<AuditEntry>> => {
  const response = await request.get(
    `/api/admin/audit-log?actorId=${encodeURIComponent(actorId)}&limit=200`
  )
  const body = (await response.json()) as { readonly items?: ReadonlyArray<AuditEntry> }
  return (body.items ?? []).filter((entry) => entry.actor.id === actorId)
}

/**
 * The READ audit entries attributed to `actorId`: every `*.queried` event plus
 * the body-reveal event. Sign-in, key minting and the other writes a spec
 * provokes while setting up are filtered out, so a count below is a count of
 * reads.
 */
export const readAuditOf = async (
  request: APIRequestContext,
  actorId: string
): Promise<ReadonlyArray<AuditEntry>> =>
  (await auditEntriesOf(request, actorId)).filter(
    (entry) => entry.action.endsWith('.queried') || entry.action.endsWith('.revealed')
  )

/** The keys of a member and a viewer, minted BEFORE the admin so the page session ends on the admin. */
export interface LesserKeys {
  readonly member: string
  readonly viewer: string
}

/**
 * Sign a member and a viewer up and mint each an API key. Call it FIRST: each
 * fixture leaves the page session on the person it created, and the admin's
 * session must be the last one standing to read the audit log.
 */
export const mintLesserKeys = async (fx: {
  readonly createAuthenticatedMember: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly createAuthenticatedViewer: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly createApiKey: (data?: { name?: string }) => Promise<ApiKeyResult>
}): Promise<LesserKeys> => {
  await fx.createAuthenticatedMember(MEMBER_PERSON)
  const member = await fx.createApiKey({ name: 'mcp-member' })
  await fx.createAuthenticatedViewer(VIEWER_PERSON)
  const viewer = await fx.createApiKey({ name: 'mcp-viewer' })
  return { member: member.key, viewer: viewer.key }
}

/** Sign the admin in on the page session and mint the admin's API key. */
export const bootAdmin = async (fx: {
  readonly createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly createApiKey: (data?: { name?: string }) => Promise<ApiKeyResult>
}): Promise<{ readonly adminId: string; readonly adminKey: string }> => {
  const admin = await fx.createAuthenticatedAdmin(ADMIN_PERSON)
  const key = await fx.createApiKey({ name: 'mcp-admin' })
  return { adminId: admin.user.id, adminKey: key.key }
}

/**
 * Assert an admin credential is offered every one of `names`, each marked
 * read-only, non-destructive and idempotent.
 */
export const expectAdminOffered = (
  mcpClient: McpTestHelper,
  tools: ReadonlyArray<McpToolDefinition>,
  names: ReadonlyArray<string>
): void => {
  const offered = new Set(tools.map((tool) => tool.name))
  expect(
    names.filter((name) => !offered.has(name)),
    'admin read tools missing from tools/list'
  ).toEqual([])
  for (const name of names) {
    const tool = mcpClient.findTool(tools, name)!
    expect(tool.annotations?.readOnlyHint, `${name} readOnlyHint`).toBe(true)
    expect(tool.annotations?.destructiveHint, `${name} destructiveHint`).toBe(false)
    expect(tool.annotations?.idempotentHint, `${name} idempotentHint`).toBe(true)
  }
}

/**
 * Assert that neither the member nor the viewer key is offered any of the
 * `calls` tools, that calling each by name is refused, and that no refusal
 * carries one of the `secrets` the admin would have read.
 *
 * `positiveControl` is a data tool both roles ARE offered: a list from which
 * the admin tools are missing proves nothing if it is empty.
 */
export const expectHiddenAndRefusedForLesserRoles = async (
  mcpClient: McpTestHelper,
  keys: LesserKeys,
  options: {
    readonly calls: ReadonlyArray<readonly [string, Record<string, unknown>]>
    readonly positiveControl: string
    readonly secrets: ReadonlyArray<string>
  }
): Promise<void> => {
  const names = new Set(options.calls.map(([name]) => name))
  for (const [role, key] of [
    ['member', keys.member],
    ['viewer', keys.viewer],
  ] as const) {
    await mcpClient.connect('http', asApiKey(key))
    const { tools } = await mcpClient.listTools()
    expect(
      tools.map((tool) => tool.name).filter((name) => names.has(name)),
      `${role} is offered no admin read tool`
    ).toEqual([])
    expect(mcpClient.findTool(tools, options.positiveControl), `${role} control`).toBeDefined()
    for (const [name, args] of options.calls) {
      const denied = await mcpClient.callToolRaw(name, args)
      expect(rpcErrorOf(denied), `${role} ${name} is refused`).toBeDefined()
      const answer = JSON.stringify(denied)
      for (const secret of options.secrets) {
        expect(answer, `${role} ${name} leaks nothing`).not.toContain(secret)
      }
    }
  }
}

/**
 * Assert two calls on a parametrised tool — an unknown value and a malformed
 * one — both fail with the same not-found error, so the shape of a value
 * reveals nothing about what exists.
 */
export const expectIndistinguishableNotFound = (
  unknown: JsonRpcResponse<McpCallToolResult>,
  malformed: JsonRpcResponse<McpCallToolResult>
): void => {
  const unknownError = rpcErrorOf(unknown)
  expect(unknownError?.message).toMatch(/not found/i)
  expect(rpcErrorOf(malformed)).toEqual(unknownError)
}
