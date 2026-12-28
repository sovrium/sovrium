/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import { Context as EffectContext } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { servesMcpHttpTools } from '@/domain/models/process-env/mcp-http-tools'
import {
  publishedDomainContext,
  type RequestContext,
} from '@/infrastructure/logging/request-effect'
import {
  authenticateMcpRequest,
  readBearerToken,
  type McpAuthInstance,
  type McpTokenRuntime,
  type McpAuthOutcome,
  type McpCaller,
} from '@/presentation/api/mcp/auth'
import { loadAutomationStanding } from '@/presentation/api/mcp/automation-call'
import {
  announceIgnoredConfigWrite,
  parseAndValidateMcpEnv,
} from '@/presentation/api/mcp/mount-env'
import {
  buildRateLimitExceededResponse,
  checkMcpRateLimit,
  deriveMcpCallerKey,
  recordMcpRequest,
  withRateLimitHeaders,
  type McpRateLimitConfig,
} from '@/presentation/api/mcp/rate-limit'
import { mcpServerIdentityOf } from '@/presentation/api/mcp/server-identity'
import { filterToolsForCaller } from '@/presentation/api/mcp/tool-visibility'
import { selfCallOf } from '@/presentation/api/runtime/self-call'
import { loopRefusalStatus } from './loop-refusal-status'
import { McpRouteServer } from './mcp-route-server'
import { mcpDoorFor } from './request-gate'
import { answeringAsCalled, serveToolCatalog } from './served-tools'
import { compileEveryServableTool, compileToolCatalog } from './tool-catalog'
import { dispatchForRequest, dispatchToolsCall } from './tool-dispatch'
import type { McpDispatchContext } from './tool-dispatch'
import type { AdminReadHostFactory } from '@/application/ports/services/admin-read-host'
import type { App } from '@/domain/models/app'
import type { ResolvedMcpEnvConfig } from '@/domain/models/process-env/mcp'
import type { ReadStatusDocument } from '@/presentation/api/mcp/config-tools'
import type { OAuthRefusalAnswers } from '@/presentation/api/runtime/oauth-caller-standing'
import type { Context, Hono } from 'hono'

// JSON-RPC 2.0 spec uses `null` for the request id when the server cannot
// determine it (parse error, missing id). The project lints against `null`,
// so we centralize the only legitimate null in this module behind a typed
// constant — JSON.parse('null') keeps ESLint quiet without changing the
// wire-format value.
const JSONRPC_NULL_ID = JSON.parse('null') as null

/**
 * MCP server route mounting (the AI MCP server requirement, M-1 keystone).
 *
 * Mounts a JSON-RPC 2.0 endpoint at `MCP_MOUNT_PATH` (default `/mcp`) when
 * `MCP_ENABLED=true`. Default-off: with `MCP_ENABLED` unset the route is
 * never registered and any request to `/mcp` falls through to the catch-all
 * 404 handler.
 *
 * Protocol era: the current revision, plus every older revision the SDK
 * speaks, through its stateless legacy leg (`legacy: 'stateless'`). The current
 * revision has no `initialize` and no session: every request carries its own
 * `_meta` envelope plus `Mcp-Method`, and `server/discover` advertises only the
 * current revision. An older client opens with
 * `initialize` and is answered in its own revision, one request at a time, with
 * no session id; both legs are built by the same factory from the same
 * authenticated caller, so the two eras cannot see different tools.
 *
 * Credentials: an API key on `x-api-key` or an OAuth access token on
 * `Authorization: Bearer`, whichever is present; both are Better Auth plugins,
 * so `MCP_ENABLED=true` requires `app.auth`.
 *
 * Validation runs at startup (before the route is mounted) so a misconfigured
 * deployment fails fast on `bun run start`, never serving an unauthed surface:
 *  - `MCP_ENABLED=true` without `app.auth` → throw
 *  - A still-set `MCP_TOKEN_*`, or `MCP_AUTH_STRATEGY=token` → throw
 *  - A non-positive rate limit → throw (Schema decode error)
 *
 * @param honoApp - Hono application instance to extend (passed through unchanged when MCP is disabled)
 * @param app - Application schema; used to read `app.name`, `app.version`, its tables and its automations
 * @param authInstance - The Better Auth instance `createHonoApp` built for this app; the credential verifier both header paths run through
 * @param env - Process env source (defaults to this server's `ProcessEnv`); injectable for tests
 * @returns Hono app with the MCP route registered, or the input unchanged when disabled
 * @throws Error when validation fails (descriptive message printed by the fault branch of start.ts)
 */
/**
 * This boot's catalogue as clients are shown it. The served-name check covers
 * every tool the instance could serve, so turning a switch on
 * (`MCP_EXPOSE_INTERNALS`) can never stop it booting.
 */
const servedCatalogOf = (app: App, config: ResolvedMcpEnvConfig) =>
  serveToolCatalog(app, compileToolCatalog(app, config), compileEveryServableTool(app))

/**
 * What the SERVER supplies to the MCP mount, as one bag.
 *
 * `domainContext` is the resolved services; `authInstance` is the Better Auth
 * instance the resource server verifies bearer tokens against. Bundled rather
 * than passed as two more positional arguments because `setupMcpRoutes` is at
 * the project-wide `max-params` limit, and because both come from the same
 * place — `createHonoApp`, which owns them both.
 */
export interface McpMountDeps {
  readonly domainContext: RequestContext
  readonly authInstance?: McpAuthInstance | undefined
  /** The auth runtime's token checks over that instance; present exactly when it is. */
  readonly tokenRuntime?: McpTokenRuntime | undefined
  /**
   * The hash this instance publishes as `X-Sovrium-Config`, for
   * `{app}_config_read` ([internal ref] A8 surface 9).
   */
  readonly configHash?: string | undefined
  /**
   * Read the status document a running instance publishes, for
   * `{app}_config_status`.
   *
   * Injected rather than imported: `status-file.ts` is `infrastructure-server`,
   * which stays closed to routes. Absent — in a test that mounts the routes
   * directly — the tool reports `not-running`, which is the truthful answer for
   * a mount that was never told where to look.
   */
  readonly readStatusDocument?: ReadStatusDocument | undefined
  /**
   * Build the host an admin read tool answers against — the same builder the
   * admin HTTP routes use, so a tool and its route read the same process
   * facts. Injected because it belongs to the admin slug, which an MCP route
   * may not import.
   */
  readonly makeAdminReadHost: AdminReadHostFactory
  /**
   * Set when the operator streams security events: told of each OAuth access
   * token a network rule ignored here, as the account gate is of a key.
   */
  readonly refusedHere?: OAuthRefusalAnswers['refusedHere']
}

/**
 * What every request on this mount dispatches against: the served catalogue
 * and its names, the server's identity, the switches the environment set, and
 * the services the server supplied.
 */
const dispatchContextOf = (
  app: App,
  config: ResolvedMcpEnvConfig,
  deps: McpMountDeps,
  env: ProcessEnvShape
): McpDispatchContext => {
  const { tools, names: toolNames } = servedCatalogOf(app, config)
  return {
    tools,
    toolNames,
    serverInfo: mcpServerIdentityOf(app, env),
    app,
    auditEnabled: config.auditEnabled,
    exposeInternals: config.exposeInternals,
    domainContext: deps.domainContext,
    makeAdminReadHost: deps.makeAdminReadHost,
    configToolsDeps: {
      app,
      processEnv: env,
      configHash: deps.configHash ?? '',
      readStatusDocument: deps.readStatusDocument ?? (async () => undefined),
    },
  }
}

export function setupMcpRoutes(
  honoApp: Readonly<Hono>,
  app: App,
  deps: McpMountDeps,
  env: ProcessEnvShape = EffectContext.get(deps.domainContext, ProcessEnv)
): Readonly<Hono> {
  const auth =
    deps.authInstance === undefined || deps.tokenRuntime === undefined
      ? undefined
      : { instance: deps.authInstance, tokens: deps.tokenRuntime }
  const authenticateOnly: McpAuthenticate = (c) =>
    authenticateMcpRequest(c, auth, app, deps.refusedHere)
  // BEFORE the env decode and before the `enabled` gate, so the notice reaches
  // an operator whatever else their MCP configuration says. A8 bound 2 is about
  // tool REGISTRATION rather than about booting: an HTTP-served instance boots
  // and serves normally with this flag set, it simply compiles no write tool.
  // What it must not do is swallow the variable — an operator who set it on a
  // deployed server believes they enabled config writes over the network, and
  // they did not.
  announceIgnoredConfigWrite(env)
  const config = parseAndValidateMcpEnv(app, env)
  // MCP off, or on over stdio (a local client spawns `sovrium mcp`): the HTTP
  // route is intentionally NOT mounted, so clients hitting it get 404. The
  // pages that name what the tools reach ask the same predicate.
  if (!servesMcpHttpTools(config)) return honoApp

  const dispatchContext = dispatchContextOf(app, config, deps, env)
  // streamable-http: POST handles JSON-RPC, GET upgrades to SSE per the MCP
  // spec (server-initiated notifications). Today the SSE stream stays empty
  // (capabilities advertise listChanged: false), but the Content-Type contract
  // matters for clients that probe transport before issuing POSTs.
  // One handler for the lifetime of the mount. The per-request MCP `Server` is
  // built by the factory below, which reads the already-authenticated caller
  // out of the pass-through `authInfo` the Hono handler supplies — that is how
  // per-caller `tools/list` filtering survives a shared handler.
  const mcpHandler = createMcpHandler(
    (ctx) =>
      buildMcpServer(
        readCallerFromAuthInfo(ctx.authInfo),
        dispatchForRequest(dispatchContext, ctx.authInfo)
      ),
    // `stateless`: an older-revision request is served by a fresh server from the
    // same factory, connected to a session-less transport. It runs only after
    // `handleMcpRequest` has passed the door, authenticated, rate-limited and
    // handed over the caller, exactly as a current request does.
    { legacy: 'stateless' }
  )

  // The door (`request-gate.ts`): only what carries no token this server signed
  // is counted per address; a genuine token is held to its account's MCP budget.
  const limits = { perMinute: config.rateLimitPerMinute, perDay: config.rateLimitPerDay }
  const mount = { path: config.mountPath, limits }
  const door = mcpDoorFor(honoApp, mount, authenticateOnly, auth)
  return (honoApp as Hono)
    .use(config.mountPath, loopRefusalStatus)
    .post(config.mountPath, async (c) => handleMcpRequest(c, config, mcpHandler, door))
    .get(config.mountPath, async (c) => handleMcpSseGet(c, door))
    .delete(config.mountPath, async (c) => handleMcpDelete(c, door))
}

/**
 * Build the per-request MCP server.
 *
 * The low-level `Server` (as {@link McpRouteServer}) is used rather than `McpServer` deliberately.
 * `McpServer.registerTool` converts every handler outcome — including a thrown
 * `ProtocolError` — into a `CallToolResult` with `isError: true`, so a JSON-RPC
 * protocol error becomes structurally unreachable from a tool. Sovrium's RBAC
 * and field-permission denials are specified AS protocol errors
 * (an AI MCP RBAC spec → -32603, AN AI MCP RBAC SPEC → -32602, 16
 * assertions across six spec files), and a single `tools/call` request handler
 * is also what lets the layered resolver chain stay one ordered function
 * rather than N independent registrations. Both properties come from `Server`.
 *
 * A second consequence, worth stating because it removes a whole class of
 * work: `tools/list` here returns the compiler's JSON Schema verbatim, so no
 * Standard-Schema/zod conversion sits in the path at all.
 */

const buildMcpServer = (caller: McpCaller, dispatch: McpDispatchContext): McpRouteServer => {
  const server = new McpRouteServer(dispatch.serverInfo, {
    // `listChanged: false` declares Sovrium does NOT push tool-list-change
    // notifications (no `notifications/tools/list_changed`). Clients that
    // respect it skip subscribing; clients that don't simply never get a push.
    capabilities: { tools: { listChanged: false } },
  })

  server.setRequestHandler('tools/list', async () => {
    const standing = await loadAutomationStanding(dispatch.domainContext, caller)
    return {
      // `CompiledTool` already IS the wire shape (`tool-compiler.ts` emits
      // `inputSchema: { type: 'object', … }` JSON Schema). The cast only bridges
      // the readonly-array variance the SDK's mutable `Tool[]` does not accept.
      // Offered under the names a client accepts (`served-tools.ts`).
      tools: (await filterToolsForCaller(dispatch, caller, standing)).map((tool) => ({
        ...tool,
        name: dispatch.toolNames.servedOf(tool.name),
      })) as never,
    }
  })

  server.setRequestHandler('tools/call', async (request) => {
    const { params } = request as { readonly params?: unknown }
    // Same readonly-array variance bridge as `tools/list`: the value IS the
    // wire shape, only its immutability annotation differs.
    return answeringAsCalled(dispatch.toolNames, params, async () =>
      dispatchToolsCall({ params, dispatch, caller })
    ) as never
  })

  return server
}

/**
 * Recover the authenticated caller from the SDK's pass-through `authInfo`.
 *
 * `handleMcpRequest` always populates it before delegating, so the fallback is
 * unreachable in practice. It fails CLOSED: a `viewer` holding a read key, so it
 * is offered no write whatever a table grants viewers, rather than defaulting
 * to `member`, because a widened tool surface is exactly the failure mode
 * [internal ref] names as its riskiest gap.
 */
/**
 * The credential gate bound to one app: a request in, a caller or a refusal
 * out. Bound to the app because the role bridge reads its ladder, so the app's
 * top role maps onto the MCP admin tier beside the built-in `admin`.
 */
type McpAuthenticate = (c: Context) => Promise<McpAuthOutcome>

const readCallerFromAuthInfo = (authInfo: { readonly extra?: unknown } | undefined): McpCaller => {
  const extra = authInfo?.extra as { readonly caller?: McpCaller } | undefined
  return extra?.caller ?? { role: 'viewer', userId: undefined, readOnly: true }
}

const handleMcpSseGet = async (c: Context, authenticate: McpAuthenticate): Promise<Response> => {
  const auth = await authenticate(c)
  if (!auth.ok) return auth.response
  // Minimal SSE body: comment line opens the stream and prevents proxy
  // buffering; no events are pushed until downstream specs add notifications.
  return new Response(': connected\n\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}

/**
 * `DELETE` is how an older-revision client ends its session. This endpoint never opens
 * one, so the answer is `405` naming the methods it does take, after the same
 * credential gate as every other method: an anonymous caller learns nothing
 * beyond the `401` challenge.
 */
const handleMcpDelete = async (c: Context, authenticate: McpAuthenticate): Promise<Response> => {
  const auth = await authenticate(c)
  if (!auth.ok) return auth.response
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32_000, message: 'Method not allowed: this endpoint keeps no session.' },
      id: JSONRPC_NULL_ID,
    }),
    { status: 405, headers: { 'Content-Type': 'application/json', Allow: 'GET, POST' } }
  )
}

const handleMcpRequest = async (
  c: Context,
  config: ResolvedMcpEnvConfig,
  mcpHandler: McpHttpHandler,
  authenticate: McpAuthenticate
): Promise<Response> => {
  // Credential gate. An `x-api-key` is verified as a Better Auth API key; an
  // `Authorization: Bearer` goes to the MCP resource server. Either way the
  // outcome is a caller with a real `userId`.
  const auth = await authenticate(c)
  if (!auth.ok) return auth.response
  const { caller } = auth

  // Per-caller rate limiting (M-12). Pre-flight the budget BEFORE the handler
  // parses anything so a malformed payload from an exhausted caller still
  // yields a 429.
  const callerKey = deriveMcpCallerKey(caller)
  const rateLimitConfig: McpRateLimitConfig = {
    perMinute: config.rateLimitPerMinute,
    perDay: config.rateLimitPerDay,
  }
  const limitCheck = checkMcpRateLimit(callerKey, rateLimitConfig)
  if (limitCheck.exceeded) {
    return buildRateLimitExceededResponse(c, JSONRPC_NULL_ID, limitCheck)
  }
  recordMcpRequest(callerKey)
  // Re-evaluate post-record so the headers reflect the budget AFTER this
  // request lands (matches GitHub's API convention: Remaining counts what the
  // caller has LEFT, not what was available at request time).
  const postRecord = checkMcpRateLimit(callerKey, rateLimitConfig)

  // Hand the request to the SDK handler. `authInfo` is strictly pass-through —
  // the handler never reads headers or verifies tokens itself — so it is the
  // sanctioned channel for carrying the caller Sovrium already authenticated.
  const response = await mcpHandler.fetch(c.req.raw, {
    authInfo: {
      // Bearer only. An API key is deliberately NOT echoed here: `authInfo` is
      // pass-through state the SDK hands to tool code, and a long-lived
      // credential does not belong in it.
      token: readBearerToken(c) ?? '',
      clientId: caller.userId ?? 'mcp-caller',
      scopes: [],
      // A request a run of the app sent to itself also carries what a run it starts
      // inherits from the asking run (`selfCallOf`), as the trigger route hands it.
      extra: {
        caller,
        domainContext: publishedDomainContext(c),
        ...selfCallOf(c, { answered: true }),
      },
    },
  })

  // Rate-limit headers must ride on the SDK's Response. `c.header(...)` only
  // decorates responses Hono itself builds, so setting them on the context
  // would silently drop them here.
  return withRateLimitHeaders(response, postRecord.headers)
}
