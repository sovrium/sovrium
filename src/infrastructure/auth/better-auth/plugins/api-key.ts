/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { apiKey, defaultKeyHasher } from '@better-auth/api-key'
import { APIError } from 'better-auth/api'
import { adminAc, userAc } from 'better-auth/plugins/admin/access'
import { parseStoredApiKeyScope } from '@/domain/models/app/auth/api-key-scope-service'
import { isBanInForce } from '@/domain/models/app/auth/ban-standing-service'
import { API_KEY_NAME_MAX } from '@/domain/models/app/auth/organization-api-keys-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import { countRefusedPresentation, traceExpiredKeys } from '../api-key-tombstones'
import { holdToLimits, keyGone, type KeyLimitPolicies } from './api-key-limits'
import {
  API_KEY_SCOPE_FIELD,
  scopeAndTraceAfterHooks,
  scopeAndTraceBeforeHooks,
} from './api-key-scope'
import type { Auth } from '@/domain/models/app/auth'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { GenericEndpointContext } from '@better-auth/core'
import type { Statements } from 'better-auth/plugins/access'

/**
 * Derive the permission grant a newly-minted key carries, from the ROLE of the
 * user who minted it (the self-service API key design, D10).
 *
 * This is the whole of the D10 mechanism, and it is deliberately *configuration*
 * rather than a hand-rolled derivation in a wrapper route: the plugin accepts
 * `permissions.defaultPermissions` as a function, calls it with the resolved
 * `referenceId` AFTER its own ownership guard has run, and stores the result.
 * A caller-supplied `permissions` payload never reaches here — upstream's
 * `create-api-key.ts` refuses it with 400 (`SERVER_ONLY_PROPERTY`) on any
 * request carrying a `request` or `headers`, which is every request on the call
 * path Sovrium uses. So the grant is a pure function of who asked, not of what
 * they asked for.
 *
 * THE VOCABULARY IS BORROWED, NOT INVENTED. The two values are the vendored
 * `adminAc` / `userAc` statement sets — the same projection
 * `buildRolePermissions` (`plugins/admin.ts`) applies for the admin plane. An
 * admin-equivalent creator's key records the admin statements; everyone else's
 * records the empty user set. Inventing a third vocabulary here would mean two
 * places in `src/` disagreeing about what a role may do.
 *
 * HONEST LIMIT: nothing in Sovrium READS `apikey.permissions` today. The plugin
 * stores it and hands it back from `verifyApiKey`; no Sovrium authorization path
 * consults it. What narrows a key is its `scope` beside it (`api-key-scope.ts`),
 * which is read on every keyed request. The security property this column keeps
 * is the negative one the spec pins: a caller cannot put anything of their own
 * choosing into it.
 */
const permissionsForRole = (roleName: string | null | undefined, authConfig?: Auth): Statements =>
  isAdminEquivalent(roleName ?? '', { auth: authConfig }) ? adminAc.statements : userAc.statements

/**
 * Reject a key whose OWNER is currently banned.
 *
 * THE DEFECT THIS CLOSES. The plugin's `before` hook authenticates a key by
 * FABRICATING `ctx.context.session` from the key row plus a `findUserById`
 * lookup — it never creates a session ROW. Better Auth's banned-user check is a
 * `session.create.before` DATABASE hook, so on this path it never runs, and the
 * hook's own guard throws only `if (!user)` — an assertion of EXISTENCE, not of
 * standing. `banUser` deletes session rows only. A banned user's key therefore
 * kept working with its pre-ban role, and since Sovrium passes no
 * `keyExpiration` its `expiresAt` is `null`, so it kept working indefinitely —
 * silently, while the admin console reported the account as banned.
 *
 * WHY THE CHECK IS READ LIVE HERE rather than cascaded on ban:
 *
 *  1. **No write-ordering window.** A cascade that writes `banned = true` and
 *     then deletes keys leaves a gap in which an in-flight request still
 *     succeeds. A check read at validation time has no such gap.
 *  2. **It covers every ban route by construction.** A cascade would have to be
 *     duplicated in the admin endpoint AND in `AuthRepository.banUser` — and
 *     duplication across routes is the exact mechanism that produced this
 *     defect. This hook is the single gate every keyed request passes through,
 *     whichever Sovrium route ultimately consumes the session.
 *  3. **A ban is reversible.** Better Auth auto-clears one on `banExpires`.
 *     Destroyed keys could never be restored; a suspended one simply resumes.
 *
 * So a ban SUSPENDS the credential — the `auth.api_key` row survives untouched
 * and an unban restores it.
 *
 * WHY IT IS A WRAPPER AND NOT A LINE IN THE HOOK. The `if (!user)` throw lives
 * in vendor code (`@better-auth/api-key`), which `src/` cannot edit. Nor can the
 * check live in a plugin registered after this one: for `ctx.path ===
 * '/get-session'` — which is precisely the path `auth.api.getSession()` takes,
 * and therefore every `x-api-key` request to a Sovrium route — the vendor hook
 * RETURNS the session, and `runBeforeHooks` short-circuits on any return lacking
 * a `context` key, so no later hook runs. Decorating this hook is the only seam
 * that sees every keyed request. `createInternalContext` passes `context.context`
 * through by reference, so the session the vendor just fabricated is readable
 * here the moment its handler resolves.
 *
 * The ban is read by the one rule every gate shares (`isBanInForce`): the
 * column is nullable, and `banned = NULL` means "never banned", exactly as
 * `unbanUser`'s explicit `banned = false` does; a ban whose `banExpires` has
 * passed no longer holds, as Better Auth lifts it at sign-in.
 *
 * 401, matching the anonymous caller (-003) and the revoked key (-004): the
 * credential fails to AUTHENTICATE, so the request is indistinguishable from a
 * credential-less one. The 404 anti-enumeration rule governs object-level
 * authorization, which is a different question. `authMiddleware` catches this
 * throw, leaves `c.var.session` unset, and `requireAuthHandler` answers 401.
 */
type ApiKeyPlugin = ReturnType<typeof apiKey>
type BeforeHook = ApiKeyPlugin['hooks']['before'][number]
type HookInput = Parameters<BeforeHook['handler']>[0]

/** What the key hooks consult: the database, and the application's word on a key's limits. */
export interface ApiKeyHookContext {
  readonly database: DatabaseService
  readonly policies: KeyLimitPolicies
}

const rejectBannedOwner = (hook: BeforeHook, consulted?: ApiKeyHookContext): BeforeHook => ({
  ...hook,
  handler: (async (input: HookInput) => {
    const context = input as {
      readonly headers?: Headers
      readonly context?: {
        readonly session?: { readonly user?: unknown; readonly session?: object }
        readonly adapter?: {
          readonly findOne: (query: {
            readonly model: string
            readonly where: Array<{ field: string; value: string }>
          }) => Promise<unknown>
        }
      }
    }
    const presented = context.headers?.get('x-api-key') ?? undefined
    const result = await presentKey(hook, input, presented, consulted?.database)
    refuseBannedOwner(context.context?.session?.user)
    const session = context.context?.session?.session
    await attachScope(session, context.context?.adapter)
    await holdToLimits(session, consulted?.policies)
    return result
  }) as BeforeHook['handler'],
})

/**
 * Refuse a key whose owner is banned now. A ban's expiry stays on the real
 * clock, as Better Auth lifts it, never on SOVRIUM_DEV_CLOCK
 * (`SOVRIUM_DEV_CLOCK` in `env-vars.docs.md`).
 */
const refuseBannedOwner = (owner: unknown): void => {
  const standing = owner as { readonly banned?: unknown; readonly banExpires?: unknown } | undefined
  if (isBanInForce(standing?.banned, standing?.banExpires, Date.now())) {
    throw new APIError('UNAUTHORIZED', { message: 'User is banned' })
  }
}

/**
 * Run the plugin's own validation of the presented key. Expired keys are traced
 * first, since validating an expired key deletes it; a refusal is counted
 * against the presented key's trace, if it has one (`api-key-tombstones.ts`),
 * and goes on as it was.
 */
const presentKey = async (
  hook: BeforeHook,
  input: HookInput,
  presented: string | undefined,
  database: DatabaseService | undefined
): Promise<unknown> => {
  if (database !== undefined) await bestEffort('expired keys', () => traceExpiredKeys(database))
  try {
    return await hook.handler(input)
  } catch (error) {
    if (database !== undefined && presented !== undefined && presented !== '') {
      const hash = await defaultKeyHasher(presented)
      await bestEffort('refused key', () => countRefusedPresentation(database, hash))
    }
    throw error
  }
}

/** A trace write failing never changes the answer: it is logged, with its cause. */
const bestEffort = async (label: string, write: () => Promise<void>): Promise<void> => {
  try {
    await write()
  } catch (error) {
    logError(`[api-key-trace] ${label} failed; the request goes on`, error)
  }
}

/**
 * Put the key's scope on the session it stands for (`apiKeyScope`), where every
 * consumer of a keyed session reads it: the session's id is the key's id. A key
 * minted before scopes reads as the full scope; one whose scope cannot be read
 * works nowhere. A key whose row cannot be read again (revoked between its
 * validation and this read) is refused as the revoked key it now is: a row
 * that is gone must never read as a key minted before scopes.
 */
const attachScope = async (
  session: object | undefined,
  adapter:
    | {
        readonly findOne: (query: {
          readonly model: string
          readonly where: Array<{ field: string; value: string }>
        }) => Promise<unknown>
      }
    | undefined
): Promise<void> => {
  if (session === undefined) return
  const keyId = (session as { readonly id?: unknown }).id
  if (adapter === undefined || typeof keyId !== 'string') throw keyGone()
  const row = (await adapter.findOne({
    model: 'apikey',
    where: [{ field: 'id', value: keyId }],
  })) as { readonly scope?: unknown; readonly name?: unknown } | null
  if (row === null) throw keyGone()
  Object.assign(session, {
    apiKeyScope: parseStoredApiKeyScope(row.scope ?? null),
    apiKeyName: typeof row.name === 'string' ? row.name : null,
  })
}

/**
 * Build the self-service API-key plugin when `auth.apiKeys` is enabled.
 *
 * Gated exactly like `twoFactor` / `magicLink` / `emailOTP`: absent opt-in means
 * the plugin is not in the array at all, so `/api/auth/api-key/*` answers 404
 * rather than 401 — the surface does not acknowledge its own existence.
 *
 * Three options, and each one is load-bearing:
 *
 *  - **`enableSessionForAPIKeys: true`** is what makes a key AUTHENTICATE.
 *    Without it the plugin's `before` hook never matches: `findApiKeyAndConfig`
 *    opens with `if (!config.enableSessionForAPIKeys) continue`, so an
 *    `x-api-key` header is simply ignored and every keyed request 401s. Upstream
 *    labels the option "not recommended for production" because it mints a
 *    session for a long-lived credential — which is precisely the feature here,
 *    and the reason the credential is hashed at rest, revocable, and scoped to
 *    its creator.
 *  - **`apiKeyHeaders: 'x-api-key'`** (the default, pinned explicitly) keeps the
 *    credential OFF `Authorization: Bearer`. `authMiddleware`'s `Bearer ` branch
 *    rebuilds a Headers containing only `authorization`, discarding the cookie
 *    and any `x-api-key`; it resolves nothing today and must stay that way
 *    rather than becoming a second, unaudited credential path.
 *  - **`permissions.defaultPermissions`** as a FUNCTION — see
 *    {@link permissionsForRole}.
 *  - **`rateLimit: { enabled: false }`** turns OFF a limiter that is on by
 *    default and would otherwise cap EVERY key at **10 requests per 24 hours**
 *    (`apiKey`'s own defaults: `maxRequests: 10`, `timeWindow: 24h`). Nothing
 *    in Sovrium ever set it, so that cap was silently in force on every key
 *    ever issued. It is wrong on both surfaces: on `/api/*` a key has no
 *    documented budget at all, and on `/mcp` there IS one —
 *    `MCP_RATE_LIMIT_PER_MINUTE` / `_PER_DAY`, default 60/min and 5000/day —
 *    which a hidden 10/day silently overrides three orders of magnitude below
 *    what the operator configured. A second limiter that is undocumented,
 *    unconfigurable and answers with a bare 401 rather than a 429 is not a
 *    safety net; it is a failure nobody can diagnose. Sovrium keeps ONE
 *    rate-limit story per surface, and it is Sovrium's own.
 *
 * `references` is left at its default (`'user'`), so `referenceId` is always an
 * `auth.user.id`. That is the assumption the `auth.api_key.reference_id` foreign
 * key encodes, and the reason there is no admin-manages-others path to write.
 *
 * WHAT IS RETURNED IS NOT THE BARE VENDOR PLUGIN. Its `before` hooks are wrapped
 * by {@link rejectBannedOwner}, which is what stops a banned owner's key from
 * authenticating. Options alone cannot express that check — see that function's
 * note for why the seam has to be here. The same seam traces expired keys
 * before the plugin deletes them, counts a refused key against its trace, and
 * puts the key's scope on the session it stands for (`apiKeyScope`), which
 * `authMiddleware` and `/mcp` narrow it by. The model gains the server-only
 * `scope` field, and the key routes the hooks of `api-key-scope.ts`.
 */
export const buildApiKeyPlugin = (authConfig?: Auth, hookContext?: ApiKeyHookContext) => {
  if (!authConfig?.apiKeys) return []

  const plugin = apiKey({
    apiKeyHeaders: 'x-api-key',
    enableSessionForAPIKeys: true,
    maximumNameLength: API_KEY_NAME_MAX,
    rateLimit: { enabled: false },
    // A key minted without `expiresIn` expires one year out. Better Auth reads
    // this value in SECONDS (`getDate(defaultExpiresIn, "sec")` in its create
    // route), although its option's doc comment says milliseconds. A client
    // may still choose its own `expiresIn`, within Better Auth's 1-365 days.
    keyExpiration: { defaultExpiresIn: 365 * 24 * 60 * 60 },
    permissions: {
      defaultPermissions: async (referenceId: string, ctx: GenericEndpointContext) => {
        const user = await ctx.context.internalAdapter.findUserById(referenceId)
        return permissionsForRole((user as { role?: string } | null)?.role, authConfig)
      },
    },
  })

  return [
    {
      ...plugin,
      schema: {
        ...plugin.schema,
        apikey: {
          ...plugin.schema.apikey,
          fields: { ...plugin.schema.apikey.fields, ...API_KEY_SCOPE_FIELD },
        },
      },
      hooks: {
        ...plugin.hooks,
        before: [
          ...plugin.hooks.before.map((hook) => rejectBannedOwner(hook, hookContext)),
          ...scopeAndTraceBeforeHooks(hookContext),
        ],
        after: scopeAndTraceAfterHooks(hookContext?.database),
      },
    },
  ]
}
