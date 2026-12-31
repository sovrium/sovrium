/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * MCP Test Helper for E2E Testing
 *
 * Wraps Playwright's `request` (HTTP transport) to drive a Sovrium-mounted MCP
 * server without each spec duplicating the per-request wire-format glue.
 *
 * ## Protocol era: modern (`2026-07-28`) — there is NO handshake
 *
 * ADR-029 pins Sovrium at protocol revision `2026-07-28` with
 * `legacy: "reject"`. That revision is a different ERA, not a version bump:
 *
 * | Legacy (≤ `2025-11-25`)              | Modern (`2026-07-28`+)                      |
 * | ------------------------------------ | ------------------------------------------- |
 * | `initialize` negotiates a session    | **No `initialize`** — it is not a method    |
 * | Capabilities declared once, at setup | Declared **per request**, in `_meta`        |
 * | `serverInfo` in the initialize body  | In the response `_meta`                     |
 * | Version pinned by the handshake      | Advertised by `server/discover`             |
 *
 * The SDK states the rule directly (`shared/protocolEras.ts`): *"modern
 * (2026-07-28 and later; no `initialize` — servers advertise versions via
 * `server/discover` and every request carries a `_meta` envelope)"*, and
 * `server/discover` is **optional for clients** — *"Clients MAY call it but are
 * not required to — version negotiation can also happen inline via the
 * per-request `_meta` envelope"* (`core/src/schemas.ts`, `DiscoverRequestSchema`).
 *
 * **This is why there is no `initialize()` method here and why nothing in this
 * fixture emulates one.** A `.initialize()` that wrapped `server/discover`
 * would make every spec assert a handshake requirement the protocol does not
 * have; one that synthesized a result locally would make every version
 * assertion compare a fixture literal against itself — unfailable by
 * construction, which is what `sovrium/no-vacuous-assertion` exists to reject.
 * Specs that need the advertisement call {@link McpTestHelper.discover}
 * deliberately; specs that just need a tool call go straight to it.
 *
 * Per-spec usage:
 *
 * ```typescript
 * test('APP-AI-MCP-...', { tag: ['@spec', '@domain:ai'] }, async ({
 *   startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey,
 * }) => {
 *   await startServerWithSchema(
 *     { name: 'crm', auth: MCP_AUTH, tables: [{ name: 'contacts', fields: [...] }] },
 *     { env: { MCP_ENABLED: 'true' } }
 *   )
 *   await mcpClient.connect('http', asApiKey(key))
 *   // No handshake: `tools/list` is the first request on the wire.
 *   const { tools } = await mcpClient.listTools()
 *   expect(mcpClient.findTool(tools, 'crm_contacts_list')).toBeDefined()
 * })
 * ```
 *
 * The fixture also exposes JSON-RPC error matching helpers so specs can assert
 * specific error codes (-32601 method not found, -32602 invalid params,
 * -32603 internal error) without re-parsing the envelope each time.
 *
 * stdio transport is supported as a stretch path for IDE-integration specs;
 * most specs use HTTP because Playwright's `request` is already wired into
 * the per-test server URL via the `request` fixture.
 */

// ---------------------------------------------------------------------------
// Modern-era wire vocabulary (protocol revision 2026-07-28)
// ---------------------------------------------------------------------------

/**
 * The protocol revision this client speaks, sent on every request.
 *
 * Deliberately NOT re-exported for specs to assert against: an assertion that compares
 * a server response to the same constant the client just sent is unfailable. Specs pin
 * the version with a literal.
 */
const CLIENT_PROTOCOL_VERSION = '2026-07-28'

/**
 * Reserved `_meta` keys of the per-request envelope (SDK `core/src/constants.ts`).
 *
 * Module-local, not exported: `buildMcpRequestMeta` is the only legitimate producer of
 * the envelope, and a spec that re-assembled one from these keys would be
 * re-implementing the fixture rather than using it. The response key below IS read by
 * specs and is exported.
 */
const PROTOCOL_VERSION_META_KEY = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_INFO_META_KEY = 'io.modelcontextprotocol/clientInfo'
const CLIENT_CAPABILITIES_META_KEY = 'io.modelcontextprotocol/clientCapabilities'
/** Reserved `_meta` key of a RESPONSE, carrying server identity (spec PR #3002). */
export const SERVER_INFO_META_KEY = 'io.modelcontextprotocol/serverInfo'

/**
 * Methods whose body carries a `params.name` / `params.uri` the `Mcp-Name`
 * header must mirror (SEP-2243 § Standard Request Headers). Sovrium only
 * serves `tools/call` of these, but the full map is mirrored so a spec that
 * exercises another method is not silently unheadered.
 */
const MCP_NAME_HEADER_SOURCE: Readonly<Record<string, 'name' | 'uri'>> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
}

const BASE64_SENTINEL_PREFIX = '=?base64?'
const BASE64_SENTINEL_SUFFIX = '?='

/**
 * Whether a value cannot ride as a plain ASCII HTTP field value (RFC 9110
 * §5.5) and must be wrapped in the Base64 sentinel. Mirrors the SDK's
 * `needsBase64`.
 */
const needsBase64 = (value: string): boolean => {
  if (value.length === 0) return true
  if (value.startsWith(BASE64_SENTINEL_PREFIX) && value.endsWith(BASE64_SENTINEL_SUFFIX))
    return true
  if (value !== value.trim()) return true
  for (const char of value) {
    const code = char.codePointAt(0)
    if (code === undefined) return true
    if (code === 0x09 || (code >= 0x20 && code <= 0x7e)) continue
    return true
  }
  return false
}

/** Encode an `Mcp-Name` header value per the SEP-2243 value-encoding rules. */
const encodeMcpHeaderValue = (value: string): string => {
  if (!needsBase64(value)) return value
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCodePoint(byte)
  return `${BASE64_SENTINEL_PREFIX}${btoa(binary)}${BASE64_SENTINEL_SUFFIX}`
}

/**
 * Build the per-request `_meta` envelope for a modern-era request.
 *
 * `protocolVersion` and `clientCapabilities` are REQUIRED
 * (`REQUIRED_ENVELOPE_KEYS`, SDK `wire/rev2026-07-28/codec.ts`);
 * `clientInfo` is SHOULD — servers must not require it — and is sent because
 * a real client sends it.
 *
 * Exported so the specs that hand-roll a raw `request.post('/mcp', …)` — to assert
 * malformed-envelope, wrong-method-header, or transport-level behaviour the helper
 * deliberately cannot express — build the same envelope from one definition rather than
 * from hand-copied literals.
 */
export const buildMcpRequestMeta = (
  overrides?: Record<string, unknown>
): Record<string, unknown> => ({
  [PROTOCOL_VERSION_META_KEY]: CLIENT_PROTOCOL_VERSION,
  [CLIENT_CAPABILITIES_META_KEY]: {},
  [CLIENT_INFO_META_KEY]: { name: 'sovrium-e2e-test-client', version: '0.0.0' },
  ...overrides,
})

/**
 * Build a complete modern-era JSON-RPC request body: the caller's params with
 * the `_meta` envelope merged in.
 */
export const buildMcpRequestBody = (
  id: number,
  method: string,
  params?: Record<string, unknown>
): Record<string, unknown> => ({
  jsonrpc: '2.0',
  id,
  method,
  params: { ...params, _meta: buildMcpRequestMeta() },
})

/**
 * Build the standard modern-era request headers.
 *
 * `MCP-Protocol-Version` is cross-checked against the body envelope, and
 * `Mcp-Method` is REQUIRED and cross-checked against the body's method; a
 * mismatch or an absence is rejected with `-32020` by the inbound classifier
 * before dispatch. `Mcp-Name` is required for `tools/call`.
 */
export const buildMcpRequestHeaders = (
  method: string,
  params?: Record<string, unknown>,
  credential?: McpCredential
): Record<string, string> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'MCP-Protocol-Version': CLIENT_PROTOCOL_VERSION,
    'Mcp-Method': method,
  }
  const nameSource = MCP_NAME_HEADER_SOURCE[method]
  if (nameSource !== undefined) {
    const value = params?.[nameSource]
    if (typeof value === 'string') {
      headers['Mcp-Name'] = encodeMcpHeaderValue(value)
    }
  }
  return { ...headers, ...credentialHeaders(credential) }
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

/**
 * A credential presented to `/mcp`, and the HEADER it rides on.
 *
 * The header is not decoration — it is the dispatch key. `/mcp` selects its
 * verifier from which header is present, so `asApiKey(k)` and `asBearer(k)`
 * carry the same string down two different code paths. That is exactly what
 * `APP-AI-MCP-AUTH-TOK-006` pins: an API key sent as a Bearer token
 * authenticates nothing, mirroring `API-AUTH-API-KEYS-008` on the `/api/*`
 * surface. Encoding the header in the type is what stops a spec asserting one
 * path while exercising the other.
 *
 * A bare `string` is accepted wherever an `McpCredential` is, and means Bearer. The
 * OAuth call sites use it, since they do not make the distinction.
 */
export type McpCredential =
  | string
  | { readonly kind: 'bearer'; readonly token: string }
  | { readonly kind: 'apiKey'; readonly key: string }

/** Present an API key on the header `/mcp` verifies it on. */
export const asApiKey = (key: string): McpCredential => ({ kind: 'apiKey', key })

/**
 * Present a credential on `Authorization: Bearer`. Used by the OAuth path, and
 * by the negative spec that sends an API KEY here to prove it does not
 * authenticate — stating that intent in the call rather than in a comment.
 */
export const asBearer = (token: string): McpCredential => ({ kind: 'bearer', token })

const credentialHeaders = (credential?: McpCredential): Record<string, string> => {
  if (credential === undefined) return {}
  if (typeof credential === 'string') return { Authorization: `Bearer ${credential}` }
  if (credential.kind === 'apiKey') return { 'x-api-key': credential.key }
  return { Authorization: `Bearer ${credential.token}` }
}

// ---------------------------------------------------------------------------
// JSON-RPC types
// ---------------------------------------------------------------------------

export interface JsonRpcSuccess<T> {
  readonly jsonrpc: '2.0'
  readonly id: number
  readonly result: T
}

export interface JsonRpcError {
  readonly jsonrpc: '2.0'
  readonly id: number | null
  readonly error: {
    readonly code: number
    readonly message: string
    readonly data?: unknown
  }
}

export type JsonRpcResponse<T> = JsonRpcSuccess<T> | JsonRpcError

export interface McpToolDefinition {
  readonly name: string
  /** The tool's human-readable display name (MCP `title`), when the server states one. */
  readonly title?: string
  readonly description?: string
  readonly inputSchema: {
    readonly type: 'object'
    readonly properties?: Record<string, unknown>
    readonly required?: ReadonlyArray<string>
  }
  readonly annotations?: {
    readonly readOnlyHint?: boolean
    readonly destructiveHint?: boolean
    readonly idempotentHint?: boolean
    readonly openWorldHint?: boolean
  }
}

/**
 * The result of `server/discover` (SDK `DiscoverResultSchema`).
 *
 * Two differences from the `InitializeResult` of the older protocol, both load-bearing
 * for the specs:
 *
 * 1. `supportedVersions: string[]` replaces `protocolVersion: string`. The
 *    server ADVERTISES an era subset rather than counter-offering one
 *    negotiated version, and the advertisement *"only ever contains modern
 *    revisions"* (`shared/protocolEras.ts`).
 * 2. There is **no `serverInfo` body field**. Server identity is in
 *    `_meta['io.modelcontextprotocol/serverInfo']` (spec PR #3002).
 */
export interface McpDiscoverResult {
  readonly supportedVersions: ReadonlyArray<string>
  readonly capabilities: {
    readonly tools?: {
      readonly listChanged?: boolean
    }
  }
  readonly instructions?: string
  readonly _meta?: {
    readonly [SERVER_INFO_META_KEY]?: McpServerImplementation
  }
}

/**
 * The MCP `Implementation` a server stamps under
 * `_meta['io.modelcontextprotocol/serverInfo']`: `name` and `version` are
 * required, the display fields are optional.
 */
export interface McpServerImplementation {
  readonly name: string
  readonly version: string
  readonly title?: string
  readonly description?: string
  readonly websiteUrl?: string
  readonly icons?: ReadonlyArray<{
    readonly src: string
    readonly mimeType?: string
    readonly sizes?: ReadonlyArray<string>
  }>
}

export interface McpListToolsResult {
  readonly tools: ReadonlyArray<McpToolDefinition>
  readonly nextCursor?: string
}

export interface McpCallToolResult {
  readonly content: ReadonlyArray<{
    readonly type: 'text' | 'image' | 'resource'
    readonly text?: string
    readonly data?: string
    readonly mimeType?: string
  }>
  readonly isError?: boolean
  readonly structuredContent?: unknown
}

// ---------------------------------------------------------------------------
// Helper class
// ---------------------------------------------------------------------------

export type McpTransport = 'http' | 'stdio'

export interface McpClientOptions {
  /**
   * The Hono mount path. Defaults to `/mcp` to match `MCP_MOUNT_PATH` default.
   * Override when a spec sets `MCP_MOUNT_PATH=/api/mcp` or similar.
   */
  readonly mountPath?: string
}

/**
 * Per-test MCP client helper. Constructed by the `mcpClient` fixture in
 * `specs/fixtures.ts`; not instantiated directly from spec bodies.
 */
export class McpTestHelper {
  private readonly request: APIRequestContext
  private requestId = 0
  private credential: McpCredential | undefined = undefined
  private mountPath: string = '/mcp'

  constructor(request: APIRequestContext) {
    this.request = request
  }

  /**
   * Configure the client for subsequent calls. HTTP transport stores the
   * credential and replays it on every request — a bare string, or an
   * `asBearer(...)` / `asApiKey(...)` value, which decides WHICH header it
   * rides on and therefore which verifier `/mcp` reaches.
   *
   * stdio transport throws — HTTP covers the MCP user stories' acceptance criteria.
   */
  async connect(
    transport: McpTransport,
    token?: McpCredential,
    options?: McpClientOptions
  ): Promise<void> {
    if (transport === 'stdio') {
      // stdio transport runs the CLI as a child process and pipes JSON-RPC over
      // stdin/stdout. For test isolation, this requires a separate server-spawn
      // path that stdio specs orchestrate explicitly. The HTTP transport
      // (which is the MCP_TRANSPORT default and covers nearly all specs) is
      // the supported path here.
      throw new Error(
        'mcpClient.connect: stdio transport not supported via this fixture. ' +
          'stdio specs must spawn the CLI directly with MCP_TRANSPORT=stdio and ' +
          'pipe JSON-RPC over the child process stdin/stdout.'
      )
    }
    this.credential = token
    if (options?.mountPath !== undefined) {
      this.mountPath = options.mountPath
    }
  }

  /**
   * Send `server/discover` and return the server's advertisement.
   *
   * **This is not a handshake and is not required before other calls.** It
   * establishes no session and the server may not infer anything from it —
   * *"Servers must not infer capabilities from prior requests"*
   * (`CLIENT_CAPABILITIES_META_KEY`, SDK `core/src/constants.ts`). Call it only
   * when the advertisement itself is the thing under test; otherwise issue
   * `tools/list` / `tools/call` directly.
   */
  async discover(): Promise<McpDiscoverResult> {
    const response = await this.rpc<McpDiscoverResult>('server/discover', {})
    return this.unwrapResult(response, 'server/discover')
  }

  /**
   * The server identity stamped on a `server/discover` response, or
   * `undefined` when the server did not stamp one.
   *
   * Reads `_meta['io.modelcontextprotocol/serverInfo']` rather than a body
   * field, because the modern revision has no `serverInfo` in the result body.
   * Returning `undefined` rather than throwing is deliberate: a spec asserting
   * that Sovrium DOES stamp its identity must be able to fail on the absence
   * rather than die on a property read. The whole stamped object is returned,
   * not a `{ name, version }` projection, so a spec can assert the optional
   * display fields (`title`, `description`, `websiteUrl`, `icons`) too.
   */
  serverInfo(result: McpDiscoverResult): McpServerImplementation | undefined {
    return result._meta?.[SERVER_INFO_META_KEY]
  }

  /**
   * Send `tools/list` and return the tool catalog. The result is the parsed
   * `result` body — callers can pass it to `findTool()` to look up by name.
   */
  async listTools(): Promise<McpListToolsResult> {
    const response = await this.rpc<McpListToolsResult>('tools/list', {})
    return this.unwrapResult(response, 'tools/list')
  }

  /**
   * Send `tools/call` and return the parsed tool result. Throws on JSON-RPC
   * error — use `callToolRaw()` to inspect error envelopes directly.
   */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallToolResult> {
    const response = await this.rpc<McpCallToolResult>('tools/call', {
      name,
      arguments: args,
    })
    return this.unwrapResult(response, 'tools/call')
  }

  /**
   * Send `tools/call` and return the raw JSON-RPC envelope without
   * unwrapping. Use when the spec needs to assert on error codes / messages.
   */
  async callToolRaw(
    name: string,
    args: Record<string, unknown>
  ): Promise<JsonRpcResponse<McpCallToolResult>> {
    return this.rpc<McpCallToolResult>('tools/call', { name, arguments: args })
  }

  /**
   * Issue a **pre-protocol** HTTP request to the mount path: no `_meta`
   * envelope, no `Mcp-Method` header, no JSON-RPC payload unless the caller
   * supplies one.
   *
   * This is deliberate, not an oversight. It exists for the gates that fire
   * BEFORE protocol classification — 401 with no `Authorization`, 404 when
   * `MCP_ENABLED` is false, the rate-limit rejection — where adding an
   * envelope would push the request through layers the assertion is not about
   * and could turn a transport-gate spec into a protocol-validation spec.
   *
   * For anything that must reach dispatch, use {@link buildMcpRequestBody} and
   * {@link buildMcpRequestHeaders} (or the typed helpers above) so the request
   * carries a valid envelope.
   */
  async rawHttp(method: 'GET' | 'POST' = 'POST', body?: unknown): Promise<APIResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...credentialHeaders(this.credential),
    }
    if (method === 'GET') {
      return this.request.get(this.mountPath, { headers })
    }
    return this.request.post(this.mountPath, {
      headers,
      data: body ?? {},
    })
  }

  /**
   * Lookup helper for tools/list results — returns the matching tool or
   * undefined. Avoids a one-liner `tools.find(t => t.name === n)` in every
   * spec.
   */
  findTool(tools: ReadonlyArray<McpToolDefinition>, name: string): McpToolDefinition | undefined {
    return tools.find((tool) => tool.name === name)
  }

  /**
   * Assert the response is a JSON-RPC error with the given code. Throws if
   * the response is a success or carries a different error code.
   *
   * Common codes:
   *   -32700 parse error
   *   -32600 invalid request
   *   -32601 method not found
   *   -32602 invalid params
   *   -32603 internal error (sovrium-side authorization / rate-limit failures)
   */
  expectJsonRpcError<T>(response: JsonRpcResponse<T>, code: number): JsonRpcError {
    if (!('error' in response)) {
      throw new Error(
        `Expected JSON-RPC error code ${code}, but response is a success: ${JSON.stringify(response)}`
      )
    }
    if (response.error.code !== code) {
      throw new Error(
        `Expected JSON-RPC error code ${code}, got ${response.error.code} (${response.error.message})`
      )
    }
    return response
  }

  /**
   * Send a JSON-RPC request to the mount path with the configured bearer
   * token. Increments `id` per call so callers can correlate request/response
   * even when multiple in-flight calls are issued in a single spec.
   */
  private async rpc<T>(
    method: string,
    params: Record<string, unknown>
  ): Promise<JsonRpcResponse<T>> {
    this.requestId += 1
    const response = await this.request.post(this.mountPath, {
      headers: buildMcpRequestHeaders(method, params, this.credential),
      data: buildMcpRequestBody(this.requestId, method, params),
    })

    const body = (await response.json()) as JsonRpcResponse<T>
    return body
  }

  private unwrapResult<T>(response: JsonRpcResponse<T>, method: string): T {
    if ('error' in response) {
      throw new Error(
        `JSON-RPC ${method} failed: code=${response.error.code} message="${response.error.message}"`
      )
    }
    return response.result
  }
}

/**
 * The `auth` block an MCP-enabled app needs, and the shape every MCP spec boots with.
 *
 * `MCP_ENABLED=true` requires `app.auth` (DEC-095): both credentials `/mcp`
 * accepts are Better Auth plugins, so an app without it offers nobody a way to
 * authenticate and the boot refuses rather than mounting an unreachable route.
 * `apiKeys` is what makes `/api/auth/api-key/*` exist, and therefore what lets
 * a spec issue the credential it will present.
 *
 * Spec usage:
 *
 * ```typescript
 * await startServerWithSchema(
 *   { name: 'crm', auth: MCP_AUTH, tables: [...] },
 *   { env: { MCP_ENABLED: 'true' } }
 * )
 * await createAuthenticatedAdmin()
 * const key = await createApiKey({ name: 'mcp-admin' })
 * await mcpClient.connect('http', asApiKey(key.key))
 * ```
 */
export const MCP_AUTH = {
  strategies: [{ type: 'emailAndPassword' as const }],
  apiKeys: true,
} as const

/**
 * Discover the MCP endpoint's protected-resource identifier (RFC 9728 §3).
 *
 * MCP clients must name the resource they want a token for — RFC 8707 resource
 * indicators are how a token becomes audience-bound to this MCP server rather
 * than to the authorization server at large. A token minted without it carries
 * no `aud`, and `/mcp` refuses it.
 *
 * The identifier is derived from the server's base URL at boot, which a spec
 * cannot predict when the harness starts the server on port 0. Reading it from
 * the metadata document is both stable and the flow a real client follows.
 */
export const discoverMcpResourceIdentifier = async (
  request: APIRequestContext
): Promise<string> => {
  const response = await request.get('/.well-known/oauth-protected-resource')
  if (!response.ok()) {
    throw new Error(
      `discoverMcpResourceIdentifier: expected 200 from /.well-known/oauth-protected-resource, got ${response.status()}`
    )
  }
  const body = (await response.json()) as { resource?: unknown }
  if (typeof body.resource !== 'string' || body.resource.length === 0) {
    throw new Error(
      `discoverMcpResourceIdentifier: metadata document has no usable "resource": ${JSON.stringify(body)}`
    )
  }
  return body.resource
}
