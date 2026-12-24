/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema, SchemaGetter } from 'effect'
import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { ConfigWriteFromString, configWriteIsOn } from './mcp-write-mode'
import { resolveBindHost } from './server-lifecycle'

/**
 * MCP environment configuration.
 *
 * Mounts the MCP server route, picks transport, sets rate limits, and toggles
 * audit + admin internals exposure.
 *
 * Authentication is NOT configured here. `/mcp` dispatches on the header a
 * request carries — `x-api-key` to the API-key verifier, `Authorization:
 * Bearer` to the OAuth resource server — so there is no strategy to select and
 * no credential to declare. Both are Better Auth plugins, which is why
 * `MCP_ENABLED=true` requires `app.auth`.
 *
 * Following the env-var pattern established by DATABASE_URL, STORAGE_PROVIDER,
 * AUTH_SECRET, and AI_PROVIDER: infrastructure concerns are operator
 * config (env vars), schema-author concerns are app/business intent. What an
 * AI client may do is what its signed-in user may do: the tables' and the
 * automations' own `permissions` decide it.
 *
 * Default: MCP_ENABLED=false. Operator must explicitly opt in.
 *
 * Env vars:
 *   MCP_ENABLED, MCP_TRANSPORT, MCP_MOUNT_PATH,
 *   MCP_RATE_LIMIT_PER_MINUTE, MCP_RATE_LIMIT_PER_DAY,
 *   MCP_AUDIT_ENABLED, MCP_EXPOSE_INTERNALS, MCP_CONFIRM_DESTRUCTIVE,
 *   MCP_CONFIG_WRITE
 *
 * Retired (refused at boot when MCP_ENABLED=true — see `validateMcpEnv`):
 *   MCP_TOKEN_ADMIN, MCP_TOKEN_MEMBER, MCP_TOKEN_VIEWER,
 *   MCP_AUTH_STRATEGY=token
 */

// ---------------------------------------------------------------------------
// Helper: BooleanFromString — env vars are always strings
// ---------------------------------------------------------------------------

/** The three spellings {@link BooleanFromString} decodes as `true`. */
const TRUTHY_ENV_VALUES: ReadonlySet<string> = new Set(['true', 'TRUE', '1'])

const BooleanFromString = Schema.Literals(['true', 'false', 'TRUE', 'FALSE', '1', '0']).pipe(
  Schema.decodeTo(Schema.Boolean, {
    decode: SchemaGetter.transform(
      (s: 'true' | 'false' | 'TRUE' | 'FALSE' | '1' | '0') =>
        s === 'true' || s === 'TRUE' || s === '1'
    ),
    encode: SchemaGetter.transform((b: boolean) => (b ? ('true' as const) : ('false' as const))),
  })
)

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const McpTransportSchema = Schema.Literals(['stdio', 'streamable-http'])
export type McpTransport = typeof McpTransportSchema.Type

export const McpEnvSchema = Schema.Struct({
  enabled: Schema.optional(
    BooleanFromString.pipe(
      Schema.annotate({
        description:
          'Master switch: the server only mounts the /mcp route when true (MCP_ENABLED). Default: false.',
      })
    )
  ),
  transport: Schema.optional(
    McpTransportSchema.pipe(
      Schema.annotate({
        description:
          'Transport choice (MCP_TRANSPORT). streamable-http for remote clients (Claude Desktop, ChatGPT Dev Mode), stdio for local IDE integration. Default: streamable-http.',
      })
    )
  ),
  mountPath: Schema.optional(
    Schema.String.pipe(
      Schema.check(Schema.isPattern(/^\/[a-z0-9\-/]*$/)),
      Schema.annotate({
        description:
          'Hono route prefix when transport=streamable-http (MCP_MOUNT_PATH). Default: /mcp.',
      })
    )
  ),
  rateLimitPerMinute: Schema.optional(
    Schema.FiniteFromString.pipe(
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0)),
      Schema.annotate({
        description: 'Per-token requests per minute (MCP_RATE_LIMIT_PER_MINUTE). Default: 60.',
      })
    )
  ),
  rateLimitPerDay: Schema.optional(
    Schema.FiniteFromString.pipe(
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0)),
      Schema.annotate({
        description: 'Per-token requests per day (MCP_RATE_LIMIT_PER_DAY). Default: 5000.',
      })
    )
  ),
  auditEnabled: Schema.optional(
    BooleanFromString.pipe(
      Schema.annotate({
        description:
          'Log every tool call to system.ai_tool_calls + activity stream (MCP_AUDIT_ENABLED). Default: true. Disabling is permitted for compliance edge cases but strongly discouraged.',
      })
    )
  ),
  exposeInternals: Schema.optional(
    BooleanFromString.pipe(
      Schema.annotate({
        description:
          'Expose auth + system pgSchema tables read-only to admin role, and the admin read tools that answer what the admin API answers (MCP_EXPOSE_INTERNALS). Default: true. Toggle to false to remove both families from tools/list and refuse them by name, including for admins.',
      })
    )
  ),
  confirmDestructive: Schema.optional(
    BooleanFromString.pipe(
      Schema.annotate({
        description:
          'Accepted and no longer read (MCP_CONFIRM_DESTRUCTIVE): update, delete and automation tools are always compiled with destructiveHint=true. Default: true.',
      })
    )
  ),
  configWrite: Schema.optional(
    ConfigWriteFromString.pipe(
      Schema.annotate({
        description:
          'Register the stdio config WRITE tools (MCP_CONFIG_WRITE): the edit operations, and with `files` or a true value the whole-file config tools beside them. Default: false. Honoured only by `sovrium mcp` AND only when the project directory was named explicitly; an HTTP-served instance registers no write tool whatever this says.',
      })
    )
  ),
})

export type McpEnvConfig = Schema.Schema.Type<typeof McpEnvSchema>

// ---------------------------------------------------------------------------
// Defaults — applied after decode for fields the operator did not set
// ---------------------------------------------------------------------------

export const MCP_ENV_DEFAULTS = {
  enabled: false,
  transport: 'streamable-http' as const,
  mountPath: '/mcp',
  rateLimitPerMinute: 60,
  rateLimitPerDay: 5000,
  auditEnabled: true,
  exposeInternals: true,
  confirmDestructive: true,
  configWrite: false,
} as const

// ---------------------------------------------------------------------------
// Resolve helper — applies defaults, returns a fully-populated config
// ---------------------------------------------------------------------------

export type ResolvedMcpEnvConfig = {
  readonly enabled: boolean
  readonly transport: McpTransport
  readonly mountPath: string
  readonly rateLimitPerMinute: number
  readonly rateLimitPerDay: number
  readonly auditEnabled: boolean
  readonly exposeInternals: boolean
  readonly confirmDestructive: boolean
  readonly configWrite: boolean
}

export const resolveMcpEnv = (parsed: McpEnvConfig): ResolvedMcpEnvConfig => ({
  enabled: parsed.enabled ?? MCP_ENV_DEFAULTS.enabled,
  transport: parsed.transport ?? MCP_ENV_DEFAULTS.transport,
  mountPath: parsed.mountPath ?? MCP_ENV_DEFAULTS.mountPath,
  rateLimitPerMinute: parsed.rateLimitPerMinute ?? MCP_ENV_DEFAULTS.rateLimitPerMinute,
  rateLimitPerDay: parsed.rateLimitPerDay ?? MCP_ENV_DEFAULTS.rateLimitPerDay,
  auditEnabled: parsed.auditEnabled ?? MCP_ENV_DEFAULTS.auditEnabled,
  exposeInternals: parsed.exposeInternals ?? MCP_ENV_DEFAULTS.exposeInternals,
  confirmDestructive: parsed.confirmDestructive ?? MCP_ENV_DEFAULTS.confirmDestructive,
  configWrite: parsed.configWrite ?? MCP_ENV_DEFAULTS.configWrite,
})

/**
 * Whether `MCP_CONFIG_WRITE` asks for the stdio write tools.
 *
 * Read standalone rather than through {@link parseMcpEnvConfig} because the two
 * callers cannot afford that function's failure mode. `sovrium mcp` boots no
 * server and never looks at `MCP_TRANSPORT` or `MCP_MOUNT_PATH`, so a stray
 * value in one of those must not make the verb throw before it has answered a
 * single request; and the HTTP boot notice below has to be printable on the way
 * to the very refusal a decode failure would otherwise pre-empt.
 *
 * It is NOT a rule of {@link validateMcpEnv}: every rule there fails the boot,
 * and this variable must not ([internal ref] A8 bound 2 is about tool REGISTRATION —
 * an HTTP instance carrying the flag boots and serves, it simply compiles no
 * write tool).
 *
 * @public
 */
export const parseMcpConfigWrite = (env: Readonly<Record<string, string | undefined>>): boolean =>
  configWriteIsOn(env.MCP_CONFIG_WRITE)

/** `MCP_ENABLED` as the schema decodes it, read alone: sign-in needs the switch only. */
export const parseMcpEnabled = (env: Readonly<Record<string, string | undefined>>): boolean =>
  TRUTHY_ENV_VALUES.has(env.MCP_ENABLED ?? '')

/**
 * What an HTTP-served instance tells an operator who set `MCP_CONFIG_WRITE`.
 *
 * The one thing this must not be is silent: the operator believes they enabled
 * config writes over the network, and they did not. It names the variable AND
 * where the tools do live, so the notice is actionable rather than merely
 * disapproving.
 *
 * @public
 */
export const MCP_CONFIG_WRITE_IGNORED_NOTICE =
  '[mcp] MCP_CONFIG_WRITE is set, but the config write tools are stdio-only and are never ' +
  'registered on an HTTP-served instance. Run `sovrium mcp --project <dir>` to use them.'

// ---------------------------------------------------------------------------
// Validation — startup checks beyond decode (cross-field rules)
// ---------------------------------------------------------------------------

/** Env vars retired by the retirement of the MCP static tokens, and the names an operator will recognise. */
const RETIRED_TOKEN_VARS = ['MCP_TOKEN_ADMIN', 'MCP_TOKEN_MEMBER', 'MCP_TOKEN_VIEWER'] as const

/**
 * Cross-rule validation that cannot be expressed inside the decode schema.
 * Run at server startup *after* decode succeeds. Returns `undefined` when the
 * config is valid, or a human-readable error message when it is not; the
 * caller decides how to surface it (throwing at startup is the typical
 * choice).
 *
 * Every rule below is scoped to `MCP_ENABLED=true`, deliberately. A retired
 * var on an instance that never mounts `/mcp` authorizes nothing, and failing
 * a whole app's boot over an inert string would be hostile. `MCP_ENABLED`
 * defaults to `false`, so the blast radius is exactly the instances that opted
 * in — and those operators need to act, not to read a warning.
 *
 * The four rules:
 *
 *  1. **A still-set `MCP_TOKEN_*` refuses the boot.** These are read off the
 *     RAW env rather than off the decoded config, because the fields no longer
 *     exist on the schema at all: keeping them just to reject them would fail a
 *     short leftover with a message about a length constraint on a var that no
 *     longer means anything. Silently ignoring them is the worst available
 *     outcome — the operator believes `/mcp` is authenticated by the secret
 *     they issued when it is authenticated by something else entirely. A
 *     refusal puts the failure where the change was made.
 *  2. **`MCP_AUTH_STRATEGY=token` refuses the boot**, for the same reason and
 *     with the same scoping. `oauth2` is accepted as a documented no-op: it
 *     asks for what it now always gets, so refusing a correct config would be
 *     gratuitous.
 *  3. **An `http` `BASE_URL` on a host that is not loopback refuses the boot.**
 *     An MCP access token works like a password, and over plain http it can be
 *     read on the way. The sign-in library refuses this origin too, but in
 *     words that never name the setting to change, so the refusal is made here
 *     first, naming `BASE_URL`. `SOVRIUM_ALLOW_INSECURE` does not lift it:
 *     the sign-in library would refuse the same origin anyway.
 *  4. **`MCP_ENABLED=true` requires `app.auth`.** Both surviving credentials
 *     are Better Auth plugins, so an app without `app.auth` offers no way for
 *     anyone to authenticate to `/mcp`; leaving the route open on such an
 *     instance is strictly worse than the tokens it replaces. The message keeps
 *     naming `app.auth` — this rule subsumes the former
 *     `oauth2 && !authConfigured` branch that an AI MCP auth OAuth spec pins.
 */
export const validateMcpEnv = (
  config: ResolvedMcpEnvConfig,
  context?: {
    readonly authConfigured?: boolean
    readonly env?: NodeJS.ProcessEnv
  }
): string | undefined => {
  if (!config.enabled) return undefined

  const env = context?.env
  const stillSet = env === undefined ? [] : RETIRED_TOKEN_VARS.filter((name) => env[name])
  if (stillSet.length > 0) {
    return `${stillSet.join(', ')} is set, but the MCP static tokens were removed. They had no user identity, so the row-level user_access tier never ran for a token-authenticated caller. Issue an API key instead (app.auth.apiKeys) and present it on the x-api-key header, then unset ${stillSet.join(', ')}.`
  }

  if (env?.MCP_AUTH_STRATEGY === 'token') {
    return 'MCP_AUTH_STRATEGY=token names a strategy that no longer exists. /mcp now dispatches on the header a request carries: x-api-key is verified as an API key, Authorization: Bearer as an OAuth access token. Unset MCP_AUTH_STRATEGY (oauth2 is still accepted as a deprecated no-op).'
  }

  return mcpBaseUrlRefusal(env ?? {}) ?? missingAuthRefusal(context?.authConfigured)
}

/** Rule 4 of {@link validateMcpEnv}: MCP needs `app.auth`. */
const missingAuthRefusal = (authConfigured: boolean | undefined): string | undefined =>
  authConfigured === false
    ? 'MCP_ENABLED=true requires app.auth to be configured. Both MCP credentials — API keys and OAuth access tokens — are Better Auth plugins, so without app.auth nobody can authenticate to /mcp. Either configure app.auth or unset MCP_ENABLED.'
    : undefined

/**
 * Why MCP may not start on this `BASE_URL`, or `undefined` when it may: an
 * `http` address on a host that is not loopback. Rule 3 of
 * {@link validateMcpEnv}; whether MCP is on is the caller's question.
 *
 * @public
 */
export const mcpBaseUrlRefusal = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = plainHttpPublicBaseUrl(env)
  return raw === undefined
    ? undefined
    : `MCP_ENABLED=true needs BASE_URL to be the public https address people reach, and "${raw}" is plain http on a host that is not loopback. Sign-in tokens would cross the network unencrypted. ${HTTPS_BASE_URL_FIX}`
}

/**
 * The same refusal with MCP off: sign-in includes an OAuth server that refuses
 * a plain-http public address either way.
 *
 * @public
 */
export const signInBaseUrlRefusal = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = plainHttpPublicBaseUrl(env)
  return raw === undefined
    ? undefined
    : `Sign-in (app.auth) needs BASE_URL to be the public https address people reach, and "${raw}" is plain http on a host that is not loopback. The OAuth server that sign-in includes refuses to start on it, and SOVRIUM_ALLOW_INSECURE does not change that. ${HTTPS_BASE_URL_FIX}`
}

const HTTPS_BASE_URL_FIX = // the fix both refusals end on
  'Set BASE_URL to the https address of this deployment (an http address is accepted only for localhost, 127.x.x.x or ::1).'

/** `BASE_URL` as written when it is plain http on a host that is not loopback, else `undefined`. */
const plainHttpPublicBaseUrl = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = env['BASE_URL']?.trim() ?? ''
  const url = raw === '' || !URL.canParse(raw) ? undefined : new URL(raw)
  return url?.protocol === 'http:' && !isLoopbackHostname(url.hostname) ? raw : undefined
}

/**
 * The boot gate for a plain-http public `BASE_URL`, run where the sign-in
 * library's MCP plugin is built (`plugins/oauth-server.ts`). That plugin is
 * built for every app with sign-in, MCP on or off, and refuses this origin in
 * words that never name `BASE_URL`. So the refusal is made here first: rule 3
 * of {@link validateMcpEnv} when MCP is on, the sign-in wording when it is off.
 * It refuses exactly the origins the plugin would refuse.
 *
 * @throws Error carrying {@link mcpBaseUrlRefusal} or {@link signInBaseUrlRefusal}.
 * @public
 */
export const parseOAuthServerBaseUrl = (
  env: Readonly<Record<string, string | undefined>>
): void => {
  const refusal = parseMcpEnabled(env) ? mcpBaseUrlRefusal(env) : signInBaseUrlRefusal(env)
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  if (refusal !== undefined) throw new Error(refusal)
}

/**
 * The warning an MCP boot prints when `BASE_URL` is unset but the server listens
 * beyond loopback (`SOVRIUM_BIND_HOST=0.0.0.0`, for instance), or `undefined`
 * when there is nothing to say. Such a server has no fixed public address to
 * write into its sign-in tokens, so it starts (the operator may be testing) and
 * says what to set. One line, so it reads as one warning.
 *
 * @public
 */
export const mcpBaseUrlNotice = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  if ((env['BASE_URL']?.trim() ?? '') !== '') return undefined
  if (isLoopbackHostname(resolveBindHost(env).host)) return undefined
  return '[mcp] BASE_URL is not set, and this server listens beyond loopback. MCP sign-in tokens name the address in BASE_URL: set it to the public https address people reach, or remote MCP clients will not be able to sign in.'
}

// ---------------------------------------------------------------------------
// Parse from process.env
// ---------------------------------------------------------------------------

export const parseMcpEnvConfig = (
  env: Readonly<Record<string, string | undefined>>
): McpEnvConfig =>
  Schema.decodeUnknownSync(McpEnvSchema)({
    enabled: env.MCP_ENABLED,
    transport: env.MCP_TRANSPORT,
    mountPath: env.MCP_MOUNT_PATH,
    rateLimitPerMinute: env.MCP_RATE_LIMIT_PER_MINUTE,
    rateLimitPerDay: env.MCP_RATE_LIMIT_PER_DAY,
    auditEnabled: env.MCP_AUDIT_ENABLED,
    exposeInternals: env.MCP_EXPOSE_INTERNALS,
    confirmDestructive: env.MCP_CONFIRM_DESTRUCTIVE,
    configWrite: env.MCP_CONFIG_WRITE,
  })
