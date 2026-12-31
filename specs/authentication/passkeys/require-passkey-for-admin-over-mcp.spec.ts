/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { activeDialect } from '@/specs/fixtures/default-database'
import {
  asApiKey,
  discoverMcpResourceIdentifier,
  type JsonRpcResponse,
  type McpCallToolResult,
} from '@/specs/fixtures/mcp'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import {
  PASSKEY_SERVER_ENV,
  passkeyPages,
  registerPasskeyFromAccountPage,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator, type VirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { sqlFor } from '@/specs/helpers/account-erasure'
import type { APIRequestContext, Page } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for the admin passkey requirement on the MCP surface
 *
 * Source story: docs/user-stories/as-developer/authentication/passkeys.md (US-AUTH-PASSKEYS-003)
 * Decision: DEC-313
 * Schema: src/domain/models/app/auth/passkeys.ts (`auth.passkeys.requireForAdmin`)
 *
 * The rule DEC-313 sets, and the four families it covers (each named by one
 * representative tool below):
 *
 *   acme_admin_users_list            admin reads (`{app}_admin_*`)
 *   acme_auth_user_list              internals (`{app}_auth_*`, `{app}_system_*`)
 *   acme_system_ai_tool_calls_list   the tool-call ledger
 *   acme_config_read                 the config read tools (`{app}_config_*`)
 *
 * Under `requireForAdmin`, an admin-tier credential reaches them only when it
 * is an OAuth access token issued from a session the admin opened with a
 * passkey. An API key never qualifies, whichever session minted it: it is a
 * long-lived bearer secret that outlives that session, and the HTTP admin plane refuses every key.
 * Everything else an admin's key could do — the app's own tables — is untouched.
 *
 * `notes` is an ordinary table, with no AI-specific key, and the POSITIVE CONTROL for every
 * absence: a credential that is not offered the admin tools must still be
 * offered, and answered by, `acme_notes_list` — otherwise the absence would be
 * an authentication failure answering an empty catalogue.
 */

const OPERATOR = {
  email: 'adele.robert@acme.example',
  password: 'Mimosa-Rive-63!',
  name: 'Adèle Robert',
} as const

/** The note the operator's credentials read back through the table tool. */
const LEASE_NOTE = 'Renew the Lyon office lease before 30 November'

const NOTES_TOOL = 'acme_notes_list'

/** One representative tool per admin-only family, with arguments it accepts. */
const ADMIN_ONLY_CALLS = [
  ['acme_admin_users_list', { limit: 10 }],
  ['acme_auth_user_list', { limit: 10 }],
  ['acme_system_ai_tool_calls_list', { limit: 10 }],
  ['acme_config_read', {}],
] as const

const ADMIN_ONLY_TOOLS: ReadonlyArray<string> = ADMIN_ONLY_CALLS.map(([name]) => name)

/** The back office with MCP on, API keys on, and the admin passkey requirement as given. */
const backOffice = (requireForAdmin: boolean) =>
  ({
    name: 'acme',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      apiKeys: true,
      passkeys: { requireForAdmin },
    },
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
        permissions: { read: 'authenticated' },
      },
    ],
    pages: passkeyPages,
  }) as const

/** A colleague of the operator, a plain member who owns the task of -008. */
const MEMBER = {
  email: 'yanis.morel@acme.example',
  password: 'Tilleul-Gare-29!',
  name: 'Yanis Morel',
} as const

/** The back office whose tasks belong to people, and an automation that reads them back (-008). */
const taskOffice = (requireForAdmin: boolean) => {
  const office = backOffice(requireForAdmin)
  return {
    ...office,
    tables: [
      ...office.tables,
      {
        id: 2,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'owner', type: 'user' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    automations: [
      {
        name: 'read-tasks',
        trigger: { type: 'manual', label: 'Read the tasks', requiredRole: 'member' },
        actions: [{ name: 'found', type: 'record', operator: 'list', props: { table: 'tasks' } }],
      },
    ],
  } as const
}

const READ_TASKS_TOOL = 'acme_automation_read-tasks'

/**
 * The same office with an agent that opens accounts, gives roles and bans, and
 * an automation its author wrote, which an administrator starts by hand to open
 * the account of a new starter (-009).
 */
const staffedOffice = (requireForAdmin: boolean) => {
  const office = taskOffice(requireForAdmin)
  return {
    ...office,
    agents: [
      {
        name: 'staff-desk',
        role: 'member',
        systemPrompt: 'You look after the accounts of the people who work here.',
        tools: {
          tables: ['notes'],
          actions: ['auth.createUser', 'auth.assignRole', 'auth.banUser'],
        },
      },
    ],
    automations: [
      ...office.automations,
      {
        name: 'welcome-lea',
        trigger: { type: 'manual', label: 'Welcome Léa', requiredRole: 'admin' },
        actions: [
          {
            name: 'open',
            type: 'auth',
            operator: 'createUser',
            props: {
              email: 'lea.fontaine@acme.example',
              name: 'Léa Fontaine',
              password: 'Genet-Marine-47!',
            },
          },
        ],
      },
    ],
  } as const
}

/** The automations people start by hand in that office, as MCP names them. */
const OFFICE_AUTOMATION_TOOLS = ['acme_automation_read-tasks', 'acme_automation_welcome-lea']

/** -009: beside the app's tables, the connected client is offered its automations and nothing else. */
const expectOnlyTheAppsOwnTools = async (mcpClient: Fixtures['mcpClient']): Promise<void> => {
  const { tools } = await mcpClient.listTools()
  const names = tools.map((tool) => tool.name)
  expect(names).toContain(NOTES_TOOL)
  expect(names.filter((name) => !/^acme_(notes|tasks)_/.test(name)).toSorted()).toEqual(
    OFFICE_AUTOMATION_TOOLS
  )
}

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/** Yanis, a member, files the task he owns, and signs out (-008). */
const fileTaskOfMember = async (
  page: Page,
  createAuthenticatedMember: Fixtures['createAuthenticatedMember']
): Promise<void> => {
  const { user } = await createAuthenticatedMember(MEMBER)
  const filed = await page.request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Renew the office lease', owner: user.id } },
  })
  expect(filed.status()).toBe(201)
  await page.context().clearCookies()
}

/** Boot the back office on `localhost` (WebAuthn refuses an IP) with the operator bootstrapped. */
const bootBackOffice = async (
  fx: Pick<Fixtures, 'startServerWithSchema' | 'executeQuery'>,
  options: {
    readonly requireForAdmin: boolean
    readonly exposeInternals?: boolean
    readonly freshDatabase?: boolean
    readonly office?: typeof backOffice | typeof taskOffice | typeof staffedOffice
  }
): Promise<void> => {
  await fx.startServerWithSchema((options.office ?? backOffice)(options.requireForAdmin), {
    adminBootstrap: OPERATOR,
    ...(options.freshDatabase === true ? { freshDatabase: true } : {}),
    env: {
      ...PASSKEY_SERVER_ENV,
      MCP_ENABLED: 'true',
      // Who may register a client is not what these specs are about: any client may.
      SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true',
      ...(options.exposeInternals === false ? { MCP_EXPOSE_INTERNALS: 'false' } : {}),
    },
  })
  await fx.executeQuery(`INSERT INTO notes (title) VALUES ('${LEASE_NOTE}')`)
}

/** Sign the operator in with her password, register a passkey, and sign in again with it. */
const signInOperatorWithPasskey = async (page: Page, signIn: Fixtures['signIn']): Promise<void> => {
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  await page.context().clearCookies()
  await signInWithPasskey(page)
}

/**
 * An OAuth access token for `/mcp`, authorised from the session the page
 * currently holds — the session it is bound to through its `sid`.
 */
const authoriseMcpClient = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/cb'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'acme-ops-assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid console',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return tokens.access_token
}

/** The text a tool answered, joined across its text parts. */
const textOf = (result: McpCallToolResult): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/** The JSON-RPC error of a refused call, or `undefined` when the call was answered. */
const errorOf = (
  response: JsonRpcResponse<McpCallToolResult>
): { readonly code: number; readonly message: string } | undefined =>
  'error' in response ? response.error : undefined

/**
 * Assert the connected credential is held to the table tools: not offered any
 * admin-only tool, refused each one by name with the actionable passkey message
 * and no row, yet still answered by the notes tool.
 */
const expectHeldToTableTools = async (mcpClient: Fixtures['mcpClient']): Promise<void> => {
  const { tools } = await mcpClient.listTools()
  const names = tools.map((tool) => tool.name)
  expect(names.filter((name) => ADMIN_ONLY_TOOLS.includes(name))).toEqual([])
  expect(names).toContain(NOTES_TOOL)

  for (const [name, args] of ADMIN_ONLY_CALLS) {
    const refused = await mcpClient.callToolRaw(name, args)
    const error = errorOf(refused)
    expect(error?.code, name).toBe(-32_603)
    expect(error?.message, name).toContain(name)
    expect(error?.message, name).toMatch(/passkey/i)
    expect(JSON.stringify(refused), name).not.toContain(OPERATOR.email)
  }

  expect(textOf(await mcpClient.callTool(NOTES_TOOL, { limit: 10 }))).toContain(LEASE_NOTE)
}

/**
 * Assert the connected credential is admitted to the admin-only tools: each is
 * offered and answers — the directory read naming the operator.
 */
const expectAdmittedToAdminTools = async (mcpClient: Fixtures['mcpClient']): Promise<void> => {
  const { tools } = await mcpClient.listTools()
  const names = tools.map((tool) => tool.name)
  expect(names.filter((name) => ADMIN_ONLY_TOOLS.includes(name)).sort()).toEqual(
    [...ADMIN_ONLY_TOOLS].sort()
  )

  for (const [name, args] of ADMIN_ONLY_CALLS) {
    expect(errorOf(await mcpClient.callToolRaw(name, args)), name).toBeUndefined()
  }
  const directory = await mcpClient.callTool('acme_admin_users_list', { limit: 10 })
  expect(textOf(directory)).toContain(OPERATOR.email)
}

test.describe('US-AUTH-PASSKEYS-003: Require Passkey for Admin Over MCP', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-PASSKEYS-MCP-001: under requireForAdmin an admin API key minted from a password session is not offered the admin-only tools and is refused them by name, yet keeps the table tools',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery, signIn, createApiKey, mcpClient }) => {
      // GIVEN: requireForAdmin, and an API key the operator minted from her password session
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: true })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const passwordKey = await createApiKey({ name: 'ops-assistant' })

      // WHEN: an MCP client connects with that key
      await mcpClient.connect('http', asApiKey(passwordKey.key))

      // THEN: no admin-only tool is offered, each is refused by name with a
      // message naming the passkey requirement and no row, and the notes tool
      // still answers the note
      await expectHeldToTableTools(mcpClient)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-002: an admin API key minted from a passkey session is refused the admin-only tools all the same, as the HTTP admin plane refuses it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn, createApiKey, mcpClient }) => {
      // GIVEN: requireForAdmin, the operator signed in with a passkey, and a key minted from that session
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: true })
      await signInOperatorWithPasskey(page, signIn)
      const passkeyMintedKey = await createApiKey({ name: 'ops-assistant' })

      // WHEN: the key knocks on the HTTP twin of the directory read
      const httpWithKey = await page.request.get('/api/admin/users', {
        headers: { 'x-api-key': passkeyMintedKey.key },
      })

      // THEN: the HTTP admin plane answers the key 404 — a key is no passkey —
      // while the passkey session itself reads the same route
      expect(httpWithKey.status()).toBe(404)
      expect((await page.request.get('/api/admin/users')).status()).toBe(200)

      // WHEN: an MCP client connects with the same key
      await mcpClient.connect('http', asApiKey(passkeyMintedKey.key))

      // THEN: MCP holds it to the table tools exactly as HTTP does
      await expectHeldToTableTools(mcpClient)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-003: an OAuth access token authorised from the admin password session is not offered the admin-only tools and is refused them by name, yet keeps the table tools',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, signIn, oauthClient, mcpClient }) => {
      // GIVEN: requireForAdmin, and the operator authorising an MCP client from her password session
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: true })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const passwordToken = await authoriseMcpClient(oauthClient, request)

      // WHEN: the client connects with that access token
      await mcpClient.connect('http', passwordToken)

      // THEN: it is held to the table tools, with the passkey message on every refusal
      await expectHeldToTableTools(mcpClient)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-004: an OAuth access token authorised from a passkey session is offered the admin-only tools and may call them',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: requireForAdmin, and the operator authorising an MCP client from a passkey session
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: true })
      await signInOperatorWithPasskey(page, signIn)
      const passkeyToken = await authoriseMcpClient(oauthClient, request)

      // WHEN: the client connects with that access token
      await mcpClient.connect('http', passkeyToken)

      // THEN: every admin-only family is offered and answers, the directory naming the operator
      await expectAdmittedToAdminTools(mcpClient)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-005: without requireForAdmin an admin API key minted from a password session keeps every admin-only tool',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, executeQuery, signIn, createApiKey, mcpClient }) => {
      // GIVEN: passkeys on but not required for admins, and a key minted from the password session
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: false })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const passwordKey = await createApiKey({ name: 'ops-assistant' })

      // WHEN: an MCP client connects with that key
      await mcpClient.connect('http', asApiKey(passwordKey.key))

      // THEN: nothing changed — every admin-only family is offered and answers
      await expectAdmittedToAdminTools(mcpClient)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-006: with MCP_EXPOSE_INTERNALS off a password key is refused on the passkey requirement first, and a passkey token on the switch',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createApiKey,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: requireForAdmin with internals off, a key from the password session,
      // then a token from a passkey session
      await bootBackOffice(
        { startServerWithSchema, executeQuery },
        { requireForAdmin: true, exposeInternals: false }
      )
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const passwordKey = await createApiKey({ name: 'ops-assistant' })
      await page.context().clearCookies()
      await signInOperatorWithPasskey(page, signIn)
      const passkeyToken = await authoriseMcpClient(oauthClient, request)

      // WHEN: the password key calls the directory read
      await mcpClient.connect('http', asApiKey(passwordKey.key))
      const unproven = errorOf(await mcpClient.callToolRaw('acme_admin_users_list', { limit: 10 }))

      // THEN: the refusal names the passkey requirement — the operator's switch
      // is not disclosed to a credential that has not proven a passkey
      expect(unproven?.code).toBe(-32_603)
      expect(unproven?.message).toMatch(/passkey/i)

      // WHEN: the passkey token calls the same read, then the config read
      await mcpClient.connect('http', passkeyToken)
      const switchedOff = errorOf(
        await mcpClient.callToolRaw('acme_admin_users_list', { limit: 10 })
      )
      const config = await mcpClient.callToolRaw('acme_config_read', {})

      // THEN: the directory read is refused on the switch, without the passkey
      // wording, and the config read — which the switch never governed — answers
      expect(switchedOff?.code).toBe(-32_603)
      expect(switchedOff?.message).toContain('acme_admin_users_list')
      expect(switchedOff?.message).not.toMatch(/passkey/i)
      expect(errorOf(config)).toBeUndefined()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-007: the console MCP tools listing answers 404 to an admin password session and lists the admin tools to a passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: requireForAdmin, and the operator signed in with her password
      await bootBackOffice({ startServerWithSchema, executeQuery }, { requireForAdmin: true })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // WHEN: the password session asks the console for the admin tool category
      const held = await page.request.get('/api/admin/mcp/tools?category=admin')

      // THEN: 404, as for every admin door
      expect(held.status()).toBe(404)

      // WHEN: she signs in again with a passkey and asks again
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)
      await page.context().clearCookies()
      await signInWithPasskey(page)
      const listed = await page.request.get('/api/admin/mcp/tools?category=admin')

      // THEN: the listing answers the directory read among the admin tools
      expect(listed.status()).toBe(200)
      const body = (await listed.json()) as {
        readonly tools: ReadonlyArray<{ readonly name: string }>
      }
      expect(body.tools.map((tool) => tool.name)).toContain('acme_admin_users_list')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-MCP-008: an automation run by an admin API key answers people by name without their address, as a member reads it, and whole to a token authorised from a passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createApiKey,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: requireForAdmin, a task Yanis owns, and a key the operator minted
      // from her password session
      await bootBackOffice(
        { startServerWithSchema, executeQuery },
        { requireForAdmin: true, office: taskOffice }
      )
      await fileTaskOfMember(page, createAuthenticatedMember)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const passwordKey = await createApiKey({ name: 'ops-assistant' })

      // WHEN: an MCP client runs the automation with that key
      await mcpClient.connect('http', asApiKey(passwordKey.key))
      const read = textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))

      // THEN: it names Yanis without his address
      expect(read).toContain(MEMBER.name)
      expect(read).not.toContain(MEMBER.email)

      // WHEN (control): a client authorised from her passkey session runs it
      await signInOperatorWithPasskey(page, signIn)
      await mcpClient.connect('http', await authoriseMcpClient(oauthClient, request))

      // THEN: it reads his address
      expect(textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))).toContain(MEMBER.email)

      // WHEN (control): the app offers passkeys without requiring them, and a
      // client runs it with the key
      await bootBackOffice(
        { startServerWithSchema, executeQuery },
        { requireForAdmin: false, office: taskOffice }
      )
      await mcpClient.connect('http', asApiKey(passwordKey.key))

      // THEN: it reads his address
      expect(textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))).toContain(MEMBER.email)
    }
  )

  test(
    "APP-AUTH-PASSKEYS-MCP-009: no tool of an admin API key or of a token authorised from her password session opens an account, gives a role or bans, except an automation the app's author wrote for it, which follows her role",
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createApiKey,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: requireForAdmin, an agent that opens accounts, an automation that opens
      // Léa's when an administrator starts it, and the operator's key and token, both
      // from her password session
      await bootBackOffice(
        { startServerWithSchema, executeQuery },
        { requireForAdmin: true, office: staffedOffice }
      )
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const { key } = await createApiKey({ name: 'ops-assistant' })
      const token = await authoriseMcpClient(oauthClient, request)

      // WHEN: a client connects with the token, then with the key
      // THEN: each is offered the app's tables and its automations, and nothing else
      await mcpClient.connect('http', token)
      await expectOnlyTheAppsOwnTools(mcpClient)
      await mcpClient.connect('http', asApiKey(key))
      await expectOnlyTheAppsOwnTools(mcpClient)

      // WHEN: the client starts the automation with the key
      await mcpClient.callTool('acme_automation_welcome-lea', {})

      // THEN: the account its author wrote it for is opened, a member's
      const opened = await executeQuery(
        `SELECT role FROM ${sqlFor(activeDialect()).auth('user')} WHERE email = 'lea.fontaine@acme.example'`
      )
      expect(opened.rows).toEqual([{ role: 'member' }])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-PASSKEYS-MCP-REGRESSION: an operator AI client reaches the admin tools only through a passkey-authorised token while keys keep the table tools',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createApiKey,
      oauthClient,
      mcpClient,
    }) => {
      await bootBackOffice(
        { startServerWithSchema, executeQuery },
        { requireForAdmin: true, office: staffedOffice }
      )
      await fileTaskOfMember(page, createAuthenticatedMember)
      // The step-004 authenticator holds a credential only the first database knows,
      // and Chrome allows one internal authenticator per page: it is removed before
      // a fresh database registers a passkey on a fresh one.
      let authenticator: VirtualAuthenticator | undefined

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      await test.step('APP-AUTH-PASSKEYS-MCP-001: a password-minted admin key keeps only the table tools', async () => {
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const passwordKey = (await createApiKey({ name: 'ops-assistant' })).key
        await mcpClient.connect('http', asApiKey(passwordKey))
        await expectHeldToTableTools(mcpClient)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-008: an automation run with a password-minted admin key names people without their address', async () => {
        const read = textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))
        expect(read).toContain(MEMBER.name)
        expect(read).not.toContain(MEMBER.email)
      })

      await test.step("APP-AUTH-PASSKEYS-MCP-009: that key is offered the app's tables and automations alone, and starts the one that opens an account", async () => {
        await expectOnlyTheAppsOwnTools(mcpClient)
        await mcpClient.callTool('acme_automation_welcome-lea', {})
        const opened = await executeQuery(
          `SELECT role FROM ${sqlFor(activeDialect()).auth('user')} WHERE email = 'lea.fontaine@acme.example'`
        )
        expect(opened.rows).toEqual([{ role: 'member' }])
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-003: a password-authorised token keeps only the table tools', async () => {
        await mcpClient.connect('http', await authoriseMcpClient(oauthClient, request))
        await expectHeldToTableTools(mcpClient)
      })

      await test.step("APP-AUTH-PASSKEYS-MCP-009: that token is offered the app's tables and automations alone", async () => {
        await expectOnlyTheAppsOwnTools(mcpClient)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-007: the console listing holds the password session at the door', async () => {
        expect((await page.request.get('/api/admin/mcp/tools?category=admin')).status()).toBe(404)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-004: a passkey-authorised token reaches the admin tools', async () => {
        authenticator = await addVirtualAuthenticator(page)
        await registerPasskeyFromAccountPage(page)
        await page.context().clearCookies()
        await signInWithPasskey(page)
        await mcpClient.connect('http', await authoriseMcpClient(oauthClient, request))
        await expectAdmittedToAdminTools(mcpClient)
        expect((await page.request.get('/api/admin/mcp/tools?category=admin')).status()).toBe(200)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-008: the same run by a passkey-authorised token is told whole', async () => {
        expect(textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))).toContain(MEMBER.email)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-002: a passkey-minted key is still only a key', async () => {
        const passkeyMintedKey = (await createApiKey({ name: 'ops-assistant-2' })).key
        await mcpClient.connect('http', asApiKey(passkeyMintedKey))
        await expectHeldToTableTools(mcpClient)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-006: with internals off the passkey requirement is answered first', async () => {
        await bootBackOffice(
          { startServerWithSchema, executeQuery },
          { requireForAdmin: true, exposeInternals: false, freshDatabase: true }
        )
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await mcpClient.connect(
          'http',
          asApiKey((await createApiKey({ name: 'ops-assistant' })).key)
        )
        const unproven = errorOf(
          await mcpClient.callToolRaw('acme_admin_users_list', { limit: 10 })
        )
        expect(unproven?.message).toMatch(/passkey/i)
        await page.context().clearCookies()
        await authenticator?.remove()
        await signInOperatorWithPasskey(page, signIn)
        await mcpClient.connect('http', await authoriseMcpClient(oauthClient, request))
        const switchedOff = errorOf(
          await mcpClient.callToolRaw('acme_admin_users_list', { limit: 10 })
        )
        expect(switchedOff?.message).not.toMatch(/passkey/i)
        expect(errorOf(await mcpClient.callToolRaw('acme_config_read', {}))).toBeUndefined()
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-005: without the requirement a password key keeps every admin tool', async () => {
        await bootBackOffice(
          { startServerWithSchema, executeQuery },
          { requireForAdmin: false, freshDatabase: true, office: taskOffice }
        )
        await page.context().clearCookies()
        await fileTaskOfMember(page, createAuthenticatedMember)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await mcpClient.connect(
          'http',
          asApiKey((await createApiKey({ name: 'ops-assistant' })).key)
        )
        await expectAdmittedToAdminTools(mcpClient)
      })

      await test.step('APP-AUTH-PASSKEYS-MCP-008: without the requirement a run by a password key is told whole', async () => {
        expect(textOf(await mcpClient.callTool(READ_TASKS_TOOL, {}))).toContain(MEMBER.email)
      })
    }
  )
})
