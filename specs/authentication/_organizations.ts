/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
  type McpCredential,
} from '@/specs/fixtures/mcp'
import { generatePkcePair, OAuthTestHelper } from '@/specs/fixtures/oauth'
import {
  insertRow,
  tableReference,
  type SceneOrganization,
} from '@/specs/fixtures/organizations-core'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * What the specs of customer organisations share, beside the scene itself
 * (`specs/fixtures/organizations.ts`): reading the contract's answers and
 * filing records through the records API, as the person who owns them.
 *
 * Records are created through the API rather than with `seedRecord`, so a spec
 * about who sees what fails on what was served, not on a column the scene
 * would have written.
 */

/** `GET /api/organizations`. */
export interface MyOrganizations {
  readonly organizations: readonly {
    readonly id: string
    readonly name: string
    readonly role: string
  }[]
  readonly active: string | null
  readonly canCreate: boolean
}

/** One of `GET /api/organizations/{id}/members`. */
export interface OrganizationMember {
  readonly id: string
  readonly userId: string
  readonly name: string | null
  readonly email: string
  readonly role: string
  readonly joinedAt: string
}

/** The JSON of an answer that succeeded; the message says what came instead. */
export const readJson = async <Body>(request: APIRequestContext, path: string): Promise<Body> => {
  const response = await request.get(path)
  const text = await response.text()
  expect(response.status(), `GET ${path}: ${text.slice(0, 300)}`).toBe(200)
  return JSON.parse(text) as Body
}

/** The person's own list of organisations. */
export const myOrganizations = (person: ScenePerson): Promise<MyOrganizations> =>
  readJson<MyOrganizations>(person.request, '/api/organizations')

/** The people of an organisation, as one of them reads it. */
export const membersOf = async (
  person: ScenePerson,
  { id }: SceneOrganization
): Promise<readonly OrganizationMember[]> =>
  (
    await readJson<{ readonly members: readonly OrganizationMember[] }>(
      person.request,
      `/api/organizations/${id}/members`
    )
  ).members

/** The address of one person's membership, read by somebody who sees the list. */
export const membershipPath = async (
  reader: ScenePerson,
  organization: SceneOrganization,
  person: ScenePerson
): Promise<string> => {
  const membership = (await membersOf(reader, organization)).find(
    ({ userId }) => userId === person.userId
  )
  expect(membership, `${person.name} is listed in ${organization.name}`).toBeDefined()
  return `/api/organizations/${organization.id}/members/${membership?.id}`
}

/** File a record through the records API, and give its address back. */
export const fileRecord = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const response = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  const text = await response.text()
  expect(response.ok(), `filing in ${table}: ${response.status()} ${text.slice(0, 300)}`).toBe(true)
  return `/api/tables/${table}/records/${(JSON.parse(text) as { readonly id: string | number }).id}`
}

/** The value of one field in every record the caller lists. */
export const listed = async (
  request: APIRequestContext,
  table: string,
  field: string
): Promise<readonly unknown[]> =>
  (
    await readJson<{
      readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
    }>(request, `/api/tables/${table}/records?limit=100`)
  ).records.map(({ fields }) => fields[field])

/** An answer as its reader sees it. */
export const observed = async (response: APIResponse) => ({
  status: response.status(),
  body: await response.text(),
})

/**
 * End every membership of a person by writing the database, as a restored copy
 * or a repair by hand does: nothing the routes end with a membership (keys,
 * connected clients) is ended here.
 */
export const endMembershipInDatabase = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  { userId }: ScenePerson
): Promise<void> => {
  const { rowCount } = await executeQuery(
    `DELETE FROM ${tableReference(dialect, 'auth.member')} WHERE user_id = '${userId}'`
  )
  expect(rowCount, 'she belonged somewhere').toBeGreaterThan(0)
}

/** {@link endMembershipInDatabase} for ONE organisation: she still belongs to her others. */
export const endMembershipIn = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  { id }: SceneOrganization,
  { userId }: ScenePerson
): Promise<void> => {
  const { rowCount } = await executeQuery(
    `DELETE FROM ${tableReference(dialect, 'auth.member')} WHERE user_id = '${userId}' AND organization_id = '${id}'`
  )
  expect(rowCount, 'she belonged to it').toBe(1)
}

/** Close an organisation by writing the database: its keys and its connected clients stay. */
export const closeInDatabase = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  { id }: SceneOrganization
): Promise<void> => {
  const { sql, params } = insertRow(dialect, 'system.organization_closures', {
    organization_id: id,
    closed_at: new Date(),
  })
  // Its key is `organization_id`: there is no `id` to give back.
  await executeQuery(sql.replace(/ RETURNING id$/, ''), [...params])
}

/** How many organisations carry this name, whatever a route says. */
export const countNamed = async (scene: TenantScene, name: string): Promise<number> =>
  (await scene.rows('auth.organization', { name })).length

/** The loopback callback a registered native client listens on. */
export const LOOPBACK_CALLBACK = 'http://localhost:33418/callback'

/** A program connected to a person's account, and the tokens it holds. */
export interface ConnectedClient {
  readonly clientId: string
  readonly resource: string
  readonly accessToken: string
  readonly refreshToken: string
}

/** Register a public native client, as an AI tool on a computer does. */
export const registerClient = async (oauthClient: OAuthTestHelper, name: string): Promise<string> =>
  (
    await oauthClient.registerClient({
      clientName: name,
      redirectUris: [LOOPBACK_CALLBACK],
      applicationType: 'native',
      tokenEndpointAuthMethod: 'none',
      grantTypes: ['authorization_code', 'refresh_token'],
    })
  ).client_id

/** Open the consent a client asks for, and give back the query the decision repeats. */
export const askConsent = async (
  request: APIRequestContext,
  input: { readonly clientId: string; readonly resource: string; readonly codeChallenge: string }
): Promise<string> => {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    state: 'state-of-the-desk',
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    resource: input.resource,
  })
  const asked = await request.get(`/api/auth/oauth2/authorize?${query.toString()}`)
  const location = new URL(asked.headers()['location'] ?? '', 'http://localhost')
  expect(location.pathname, 'the consent screen is asked for').toBe('/oauth/consent')
  return location.search.slice(1)
}

/**
 * Connect a client to a person's account for one of her organisations: she
 * consents naming it, and the client trades its code for tokens.
 */
export const connectClient = async (
  oauthClient: OAuthTestHelper,
  person: ScenePerson,
  organization: SceneOrganization,
  name = 'Claude'
): Promise<ConnectedClient> => {
  const clientId = await registerClient(oauthClient, name)
  const resource = await discoverMcpResourceIdentifier(person.request)
  const pkce = await generatePkcePair()
  const { code } = await new OAuthTestHelper(person.request).getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    organization: organization.id,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri: LOOPBACK_CALLBACK,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return {
    clientId,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? '',
  }
}

/** One call to the MCP endpoint, by whoever holds the credential. */
export const callMcp = (
  bare: APIRequestContext,
  credential: McpCredential,
  method: string,
  params: Record<string, unknown> = {}
): Promise<APIResponse> =>
  bare.post('/mcp', {
    headers: buildMcpRequestHeaders(method, params, credential),
    data: buildMcpRequestBody(1, method, params),
  })

/** What `sovrium validate` answers about an app: no server, no database. */
const validate = async (app: unknown) => {
  const path = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path], {
      timeout: 90_000,
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** `sovrium validate` refuses the app, and its message holds each of these. */
export const expectRefusedByValidate = async (
  app: unknown,
  words: readonly string[],
  label: string
): Promise<void> => {
  const { exitCode, output } = await validate(app)
  expect(exitCode, `${label} was accepted: ${output}`).toBe(1)
  for (const word of words) expect(output, label).toContain(word)
}

/** `sovrium validate` accepts the app; gives the warnings it prints beside. */
export const expectAcceptedByValidate = async (
  app: unknown,
  label = 'the app as written'
): Promise<readonly string[]> => {
  const { exitCode, output } = await validate(app)
  expect(exitCode, `${label}: ${output}`).toBe(0)
  return output.split('\n').filter((line) => line.startsWith('Warning:'))
}
