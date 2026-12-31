/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Access-request census: every request that carries a body is either read whole
 * (a name its route does not know is refused) or listed here with why it may
 * drop one.
 *
 * A request that gives somebody an access, a link or a role, or sends data to
 * somebody, and that can LIMIT what it gives, is read whole: a limit under a
 * misspelt name would otherwise be dropped, and the access made without it.
 * Whether a new route is one of those is a decision, so a route nobody decided
 * on fails here. The two ways in:
 *
 * - the engine's own routes, read off the source of `src/presentation/` and
 *   `src/infrastructure/server/`, so that a route mounted only by some option
 *   is seen like any other;
 * - the endpoints of every plugin of the sign-in library the engine can mount,
 *   read off the library itself, so that a version bringing one is seen too.
 *
 * To answer a red: does the request give something, and can it say less than
 * all of it? Then give its contract `strictKeysAnnotation` and refuse the name
 * through `unknownNameIn`, and list it in {@link READ_WHOLE}. If not, list it
 * under the reason that is true of it.
 *
 * Not its subject: a GET (its parameters bound what the caller herself reads),
 * and the tools an AI client calls, which run with the caller's own rights and
 * give no access, no link and no role.
 */

import { join } from 'node:path'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { optionsFor } from '@/domain/kernel/config-parsing/decode'
import { createLinkRequestSchema, updateLinkRequestSchema } from '@/domain/models/api/admin/links'
import { adminUserGroupsUpdateRequestSchema } from '@/domain/models/api/admin/users/groups'
import { connectedAppAccessRequestSchema } from '@/domain/models/api/auth/connected-apps'
import { createInviteLinkBodySchema } from '@/domain/models/api/auth/invite-links'
import { LIBRARY_REQUESTS } from '@/domain/models/api/auth/library-requests'
import { signBatchRequestSchema, signRequestSchema } from '@/domain/models/api/buckets/files'
import { connectionCredentialRequestBodySchema } from '@/domain/models/api/connections/connections'
import { emailExportRequestSchema } from '@/domain/models/api/tables/export'
import { updateGrantRequestSchema } from '@/domain/models/api/tables/records'
import { createRecordShareRequestSchema } from '@/domain/models/api/tables/shares'
import { buildAuthPlugins } from '@/infrastructure/auth/better-auth/auth'
import { createEmailHandlers } from '@/infrastructure/auth/better-auth/email-handlers'
import type { Schema } from 'effect'

/** The engine's routes read whole, each with the contract it is read by. */
const READ_WHOLE: Readonly<Record<string, Schema.Top>> = {
  'POST BASE_PATH (auth/invite-link-routes.ts)': createInviteLinkBodySchema,
  'POST /api/tables/:tableId/records/:recordId/shares': createRecordShareRequestSchema,
  'PATCH /api/tables/user_access/records/:grantId': updateGrantRequestSchema,
  'POST /api/tables/:tableId/export/email': emailExportRequestSchema,
  'POST /api/buckets/:bucketName/sign': signRequestSchema,
  'POST /api/buckets/:bucketName/sign/batch': signBatchRequestSchema,
  'POST /api/connections/:name/credential-requests': connectionCredentialRequestBodySchema,
  'POST /api/admin/links': createLinkRequestSchema,
  'PATCH /api/admin/links/:slug': updateLinkRequestSchema,
  'PATCH /api/account/connected-apps/:id': connectedAppAccessRequestSchema,
  'PUT /api/admin/users/:userId/groups': adminUserGroupsUpdateRequestSchema,
}

/** The engine's other routes, by why a name they do not know may be dropped. */
const MAY_DROP_A_NAME: Readonly<Record<string, readonly string[]>> = {
  'gives a role, and requires it: a misspelt one is refused as missing': [
    'POST /api/auth/admin/invite-user',
    'PATCH /api/auth/admin/users/:id',
    'POST /api/organizations/:id/invitations',
    'PATCH /api/organizations/:id/members/:memberId',
  ],
  'checks each name against the fields declared, and refuses the others': [
    'POST /api/auth/admin/set-user-attributes',
    'POST /api/tables/user_access/records',
    'POST /api/tables/:tableId/records',
    'PATCH /api/tables/:tableId/records/:recordId',
    'POST /api/tables/:tableId/records/:recordId/update',
    'POST /api/tables/:tableId/records/batch',
    'PATCH /api/tables/:tableId/records/batch',
    'POST /api/tables/:tableId/records/bulk-update',
    'POST /api/tables/:tableId/records/upsert',
    'POST /api/tables/:tableId/records/import',
    'POST /api/tables/:tableId/records/import/check',
  ],
  'offers no limit: what it gives is the same whatever the body says': [
    'POST /api/admin/design-system/shares',
    'POST /api/admin/invitations/:id/resend',
    'POST TOKEN_ROUTE (tables/calendar-feed-routes.ts)',
    'POST /api/organizations',
    'POST /api/organizations/active',
    'POST /api/auth/organization/add-team-member',
    'POST /api/admin/connections/:id/authorize',
    'POST /api/connections/:name/authorize',
  ],
  'asks for an access or answers a request for one: what is given is decided by the app, and the answer is required':
    [
      'POST BASE_PATH (auth/access-request-routes.ts)',
      'POST `${BASE_PATH}/:id/approve` (auth/access-request-routes.ts)',
      'POST `${BASE_PATH}/:id/decline` (auth/access-request-routes.ts)',
      'POST ACCESS_REQUEST_EMAIL_PATH (auth/access-request-email-routes.ts)',
      'POST /api/automations/runs/:runId/approvals/:approvalId/approve',
      'POST /api/automations/runs/:runId/approvals/:approvalId/reject',
      'POST APPROVAL_EMAIL_PATH (automations/approval-email-routes.ts)',
      'POST /api/agents/:name/approvals/:id/approve',
      'POST /api/agents/:name/approvals/:id/reject',
      'POST /api/ai/chat/approvals/:approvalId',
      'POST /api/ai/chat/elicitations/:elicitationId',
    ],
  'takes up an access another request made: its limits are already set': [
    'POST /api/auth/admin/accept-invitation',
    'POST /api/organizations/invitations/:invitationId/accept',
    'POST `${INVITE_LINK_PATH_PREFIX}/:secret` (auth/invite-link-routes.ts)',
    'POST /api/admin/bootstrap/claim',
    'POST /api/auth/session/refresh',
    'POST /api/pages/unlock',
    'POST /api/forms/:name/unlock',
    'PUT /api/buckets/:bucketName/signed',
    'POST /l/:token',
  ],
  "narrows the caller's own view, and requires the record it narrows to": [
    'POST /api/session/active-scope/:tableSlug',
  ],
  'ends or takes back an access, or a wait for one': [
    'POST /api/account/delete',
    'POST /api/auth/revoke-session',
    'POST /api/auth/decline-invitation',
    'POST /api/auth/organization/delete-team',
    'POST /api/organizations/:id/close',
    'POST /api/organizations/:id/leave',
    'POST /api/admin/organizations/:id/close',
    'POST /api/admin/organizations/:id/erase',
    'POST /api/admin/connections/:id/disconnect',
    'POST /api/admin/mcp/clients/:id/disconnect',
    'POST /api/admin/links/:slug/disable',
    'POST /api/email/unsubscribe',
  ],
  'reopens what an administrator closed, as it was, and reads no body': [
    'POST /api/admin/links/:slug/enable',
  ],
  'a published standard, which tells a server to ignore a name it does not know': [
    'POST /api/auth/oauth2/introspect',
    'ON USERINFO_PATH (auth/oauth-userinfo-standing.ts)',
    'POST config.mountPath (mcp/routes.ts)',
    'POST path (auth/scim-groups.ts)',
    'PUT `${path}/:id` (auth/scim-groups.ts)',
    'PATCH `${path}/:id` (auth/scim-groups.ts)',
    'POST path (auth/scim-users.ts)',
    'PUT `${path}/:id` (auth/scim-users.ts)',
    'PATCH `${path}/:id` (auth/scim-users.ts)',
    'POST /api/:project/envelope',
    'POST /api/:project/envelope/',
    'POST /v1/logs',
  ],
  'mounts other handlers: each path it serves is judged on its own': [
    'ON /api/auth/*',
    'POST path (auth/oauth-consent-doors.ts)',
    'ON path (middleware/api-ip-ceiling.ts)',
  ],
  'the payload is the app’s own: it goes to an automation, a function or a form that declares it': [
    'ON /api/automations/:name/webhook',
    'ON /fn/*',
    'POST /api/automations/:name/email',
    'POST /api/automations/:name/trigger',
    'POST /api/automations/:name/form-action',
    'POST /api/database-functions/:name',
    'POST /api/forms/:name/submissions',
    'POST /forms/:name',
    'POST form.path (forms/routes.ts)',
    'POST /api/forms/:name/drafts',
    'PUT /api/forms/:name/autosave',
    'PUT /api/forms/:name/submissions/edit/:token',
    'POST /api/forms/:name/submissions/edit/:token',
    'POST /api/forms/:name/steps/:stepId/advance',
    'POST /api/forms/:name/steps/:stepId/keep',
    'POST /api/forms/:name/draft/reset',
    'POST /api/forms/:name/check',
    'POST /api/forms/:name/booking/:token/cancel',
    'POST /api/forms/:name/booking/:token/reschedule',
  ],
  'runs as the caller and gives nobody an access': [
    'POST /api/account/avatar',
    'PATCH /api/organizations/:id',
    'POST /api/admin/automations/:name/pause',
    'POST /api/admin/automations/:name/resume',
    'POST /api/admin/automations/runs/:runId/retry',
    'POST /api/automations/:name/runs/:id/replay',
    'POST /api/automations/runs/:id/replay',
    'POST /api/automations/runs/:id/cancel',
    'POST /api/admin/buckets/:bucketName/files',
    'POST /api/buckets/:bucketName/files',
    'POST /api/admin/forms/:formName/submissions/_bulk',
    'POST EXPORT_PATH (admin/inbound-mail-routes.ts)',
    'POST ERASE_PATH (admin/inbound-mail-routes.ts)',
    'POST ERASURES_PATH (signatures/routes.ts)',
    'POST /api/agents/:name/chat',
    'POST /api/agents/:name/embed/chat',
    'POST /api/agents/:name/execute',
    'POST /api/agents/:name/schedule/trigger',
    'POST /api/ai/agents/:name/chat',
    'POST /api/ai/agents/:name/recall',
    'POST /api/ai/chat',
    'POST /api/ai/chat/attachments',
    'POST /api/ai/chat/stop',
    'POST /api/ai/chat/stream',
    'POST /api/ai/conversations/:sessionId/messages/:messageId/edit',
    'POST /api/ai/conversations/:sessionId/messages/:messageId/regenerate',
    'POST /api/ai/drafts',
    'POST /api/ai/rag/rebuild',
    'POST /api/ai/rag/search',
    'POST /api/ai/summaries',
    'POST /api/ai/transcriptions',
    'POST /api/analytics/click',
    'POST /api/analytics/collect',
    'POST /api/favorites',
    'POST /api/recent',
    'PUT /api/view-state/:key',
    'PUT /api/notifications/preferences',
    'POST /api/notifications/:id/read',
    'POST /api/notifications/read-all',
    'POST BATCH_READS_PATH (tables/batch-reads.ts)',
    'POST /api/tables/:tableId/proposals',
    'POST /api/tables/:tableId/proposals/dismiss',
    'POST /api/tables/:tableId/records/:recordId/buttons/:fieldName',
    'POST /api/tables/:tableId/records/:recordId/comments',
    'PATCH /api/tables/:tableId/records/:recordId/comments/:commentId',
    'POST /api/tables/:tableId/records/:recordId/comments/read',
    'POST /api/tables/:tableId/records/:recordId/delete',
    'POST /api/tables/:tableId/records/:recordId/duplicate',
    'PUT /api/tables/:tableId/records/:recordId/history/:entryId/label',
    'POST /api/tables/:tableId/records/:recordId/history/:entryId/restore',
    'POST /api/tables/:tableId/records/:recordId/read',
    'POST /api/tables/:tableId/records/:recordId/restore',
    'POST /api/tables/:tableId/records/:recordId/sheets/:field/operations',
    'POST /api/tables/:tableId/records/import/columns',
    'POST /api/tables/:tableId/records/batch/delete',
    'POST /api/tables/:tableId/records/batch/restore',
    'POST /api/tables/:tableId/records/bulk-delete',
    'POST /api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId/retry',
    'POST /api/tables/:tableId/webhooks/:webhookName/test',
  ],
  'signs or declines what the signer was asked to: the request she answers sets the terms': [
    'POST /api/tables/:tableId/records/:recordId/signatures/:field',
    'POST CHALLENGE_PATH (signatures/routes.ts)',
    'POST SIGN_PATH (signatures/routes.ts)',
    'POST DECLINE_PATH (signatures/routes.ts)',
  ],
  'the internal scheduler’s, behind its own token': [
    'POST /api/account/purge-due',
    'POST /api/account/retention-due',
    'POST /api/internal/analytics/retention-due',
    'POST /api/internal/auth/prune-expired',
    'POST /api/internal/automations/expire-approvals',
    'POST /api/internal/automations/prune-runs',
    'POST /api/internal/automations/reap-interrupted',
    'POST /api/internal/automations/remind-approvals',
    'POST /api/internal/automations/resume-delayed-runs',
    'POST /api/internal/automations/sweep-browser-artifacts',
    'POST /api/internal/notifications/automation-rollup',
    'POST /api/internal/notifications/retention-due',
    'POST /api/internal/notifications/weekly-digest',
    'POST /api/internal/tables/retention-due',
    'POST /api/internal/tables/templates-due',
    'POST /api/internal/webhooks/deliver-due',
  ],
}

/** The library's other endpoints, by why a name they do not know may be dropped. */
const LIBRARY_MAY_DROP_A_NAME: Readonly<Record<string, readonly string[]>> = {
  'gives a role, and requires it: a misspelt one is refused as missing': [
    '/admin/set-role',
    '/organization/invite-member',
    '/organization/update-member-role',
  ],
  'offers no limit: what it gives is the same whatever the body says': [
    '/admin/impersonate-user',
    '/admin/set-user-password',
    '/organization/create',
    '/organization/create-team',
    '/organization/add-team-member',
    '/organization/set-active',
    '/organization/set-active-team',
  ],
  'signs a person in by a proof other than a password, for as long as the app says': [
    '/sign-in/anonymous',
    '/sign-in/email-otp',
    '/sign-in/magic-link',
    '/sign-in/sso',
    '/sign-in/wallet',
    '/wallet/nonce',
    '/callback/:id',
    '/passkey/verify-authentication',
    '/phone-number/send-otp',
    '/phone-number/verify',
    '/email-otp/send-verification-otp',
    '/email-otp/check-verification-otp',
    '/email-otp/verify-email',
    '/sso/saml2/sp/acs/:providerId',
  ],
  'asks a provider for scopes: a misspelt list is the default one of the app': [
    '/sign-in/social',
    '/link-social',
  ],
  'checks a second factor: a misspelt trustDevice leaves the device untrusted': [
    '/two-factor/verify-totp',
    '/two-factor/verify-otp',
    '/two-factor/verify-backup-code',
    '/two-factor/send-otp',
  ],
  'closes, ends or takes back': [
    '/admin/ban-user',
    '/admin/remove-user',
    '/admin/revoke-user-session',
    '/admin/revoke-user-sessions',
    '/admin/stop-impersonating',
    '/api-key/delete',
    '/delete-anonymous-user',
    '/delete-user',
    '/device/deny',
    '/oauth2/delete-client',
    '/oauth2/end-session',
    '/oauth2/end-session/confirm',
    '/organization/cancel-invitation',
    '/organization/delete',
    '/organization/leave',
    '/organization/reject-invitation',
    '/organization/remove-member',
    '/organization/remove-team',
    '/organization/remove-team-member',
    '/passkey/delete-passkey',
    '/revoke-other-sessions',
    '/revoke-session',
    '/revoke-sessions',
    '/sign-out',
    '/sso/saml2/logout/:providerId',
    '/sso/saml2/sp/slo/:providerId',
    '/two-factor/disable',
    '/unlink-account',
  ],
  'reopens what an administrator closed, as it was': ['/admin/unban-user', '/two-factor/unlock'],
  'takes up an access another request made: its limits are already set': [
    '/organization/accept-invitation',
    '/get-session',
    '/get-access-token',
    '/refresh-token',
  ],
  "changes or proves the caller's own account": [
    '/change-email',
    '/email-otp/change-email',
    '/email-otp/request-email-change',
    '/email-otp/request-password-reset',
    '/email-otp/reset-password',
    '/forget-password/email-otp',
    '/request-password-reset',
    '/reset-password',
    '/send-verification-email',
    '/update-session',
    '/update-user',
    '/verify-password',
    '/passkey/update-passkey',
    '/passkey/verify-registration',
    '/two-factor/enable',
    '/two-factor/generate-backup-codes',
    '/two-factor/get-totp-uri',
  ],
  'reads or renames, and gives nobody an access': [
    '/admin/has-permission',
    '/admin/list-user-sessions',
    '/organization/check-slug',
    '/organization/has-permission',
    '/organization/update',
    '/organization/update-team',
    '/oauth2/public-client-prelogin',
  ],
  'a published standard, which tells a server to ignore a name it does not know': [
    '/oauth2/authorize',
    '/oauth2/continue',
    '/oauth2/introspect',
    '/oauth2/register',
    '/oauth2/revoke',
    '/oauth2/token',
    '/oauth2/userinfo',
  ],
  'closed: the server answers 404, or never hands out a session there': [
    '/oauth2/update-consent',
    '/oauth2/delete-consent',
    '/device/token',
  ],
  'makes a new secret or key for a client, with the limits it has': [
    '/oauth2/client/rotate-keys',
    '/oauth2/client/rotate-secret',
  ],
}

const listed = (reasons: Readonly<Record<string, readonly string[]>>): readonly string[] =>
  Object.values(reasons).flat()

// ── The engine's routes, off the source ─────────────────────────────────────

const SOURCE = join(import.meta.dir, '../..')
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm
/** `.post('/path'`, `.put(PATH`, `.on(['GET', 'POST'], '/path'`: the method, or the list of them, and the path. */
const REGISTRATION =
  /\.(?:(post|put|patch)|on)(?:<[^(]*>)?\(\s*(?:(\[[^\]]*\]|'[A-Z]+')\s*,\s*)?('[^']*'|`[^`]*`|[^,)]+)/g

/** Every registration of a route with a body in one file: its method and its path, or the name the path goes by. */
const registrationsIn = (file: string, source: string): readonly string[] =>
  [...source.replace(COMMENTS, '').matchAll(REGISTRATION)].flatMap(
    ([, method, methods = '', path = '']) => {
      if (method === undefined && !/POST|PUT|PATCH|\.\.\./.test(methods)) return []
      const shown = path.startsWith("'")
        ? path.slice(1, -1)
        : `${path.trim()} (${file.replace('presentation/api/', '')})`
      return [`${method?.toUpperCase() ?? 'ON'} ${shown}`]
    }
  )

const engineRoutes = async (): Promise<readonly string[]> => {
  const files = [...new Bun.Glob('**/*.ts').scanSync(SOURCE)].filter(
    (file) =>
      /^(presentation|infrastructure\/server)\//.test(file) &&
      !file.startsWith('presentation/islands/') &&
      !file.endsWith('.test.ts')
  )
  const found = await Promise.all(
    files.map(async (file) => registrationsIn(file, await Bun.file(join(SOURCE, file)).text()))
  )
  return [...new Set(found.flat())]
}

// ── The library's endpoints, off the library ────────────────────────────────

/** Every plugin an app can turn on, the platform provider included (read from the environment). */
const EVERYTHING = {
  strategies: [
    { type: 'emailAndPassword' },
    { type: 'magicLink' },
    { type: 'oauth', providers: ['google'] },
    { type: 'anonymous', role: 'guest' },
    { type: 'phone', allowSignUp: true },
    { type: 'wallet', chains: ['ethereum', 'solana'] },
  ],
  roles: [{ name: 'guest', level: 5 }],
  twoFactor: { issuer: 'Cabinet', phone: true },
  emailTemplates: { emailOtp: { subject: 'Your code', text: 'Your code is $otp' } },
  apiKeys: true,
  passkeys: true,
  oauthServer: true,
  deviceAuthorization: true,
  organizations: {},
  sso: [
    {
      id: 'okta',
      type: 'oidc',
      label: 'Okta',
      domains: ['cabinet.example'],
      oidc: { issuer: 'https://idp.example', clientId: 'id', clientSecret: 'secret' },
    },
  ],
} as never

const PLATFORM_ENV = {
  SOVRIUM_PLATFORM_SSO_ISSUER: 'https://cloud.sovrium.com/api/auth',
  SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-atelier-crm-3k9q',
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-9d1f7a2c5e',
} as const

/** Every endpoint of the library that takes a body over HTTP, whatever plugin brings it. */
const libraryEndpoints = (): readonly string[] => {
  const auth = betterAuth({
    database: memoryAdapter({ oauthResource: [] }),
    logger: { disabled: true },
    secret: 'unit-test-secret-of-forty-characters-long!!',
    baseURL: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    plugins: buildAuthPlugins(createEmailHandlers(EVERYTHING, 'Cabinet'), EVERYTHING) as never,
  })
  const endpoints = Object.values(
    auth.api as Record<
      string,
      {
        readonly path?: string
        readonly options?: {
          readonly method?: string | string[]
          readonly metadata?: { readonly SERVER_ONLY?: boolean }
        }
      }
    >
  )
  return [
    ...new Set(
      endpoints.flatMap(({ path, options }) =>
        path !== undefined &&
        options?.metadata?.SERVER_ONLY !== true &&
        [options?.method ?? []].flat().some((method) => method !== 'GET')
          ? [path]
          : []
      )
    ),
  ].toSorted()
}

const undecided = (found: readonly string[], known: readonly string[]): readonly string[] =>
  found.filter((one) => !known.includes(one))

const twice = (names: readonly string[]): readonly string[] =>
  names.filter((name, index) => names.indexOf(name) !== index)

describe('access-request census', () => {
  const saved = Object.fromEntries(Object.keys(PLATFORM_ENV).map((key) => [key, process.env[key]]))
  beforeAll(() => Object.assign(process.env, PLATFORM_ENV))
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const engineKnown = [...Object.keys(READ_WHOLE), ...listed(MAY_DROP_A_NAME)]
  const libraryKnown = [...Object.keys(LIBRARY_REQUESTS), ...listed(LIBRARY_MAY_DROP_A_NAME)]

  test('every route of the engine that takes a body is read whole or listed with its reason', async () => {
    const routes = await engineRoutes()
    // Floor: the scan is blind if routes stopped being registered this way.
    expect(routes.length).toBeGreaterThan(150)
    expect(undecided(routes, engineKnown)).toEqual([])
  })

  test('every endpoint of the sign-in library that takes a body is read whole or listed with its reason', () => {
    const endpoints = libraryEndpoints()
    expect(endpoints.length).toBeGreaterThan(80)
    expect(undecided(endpoints, libraryKnown)).toEqual([])
  })

  test('every contract listed as read whole refuses a name it does not know', () => {
    const lenient = [
      ...Object.entries(READ_WHOLE),
      ...Object.entries(LIBRARY_REQUESTS).map(([path, contract]) => [path, contract([])] as const),
    ].filter(([, contract]) => optionsFor(contract).onExcessProperty !== 'error')
    expect(lenient.map(([path]) => path)).toEqual([])
  })

  test('no entry is stale, and none is listed twice', async () => {
    expect(undecided(engineKnown, await engineRoutes())).toEqual([])
    expect(undecided(libraryKnown, libraryEndpoints())).toEqual([])
    expect([...twice(engineKnown), ...twice(libraryKnown)]).toEqual([])
  })

  test('canary: a new route is seen, however it is written, and a commented one is not', () => {
    const source = `
      // .post('/api/commented', handler)
      hono
        .post('/api/passes', (c) => mint(c))
        .patch(\n          '/api/passes/:id', change)
        .put(PASS_PATH, replace)
        .on(['GET', 'POST'], '/api/passes/open', open)
        .on('DELETE', '/api/passes/:id', end)
        .get('/api/passes', list)`
    expect(undecided(registrationsIn('presentation/api/passes.ts', source), engineKnown)).toEqual([
      'POST /api/passes',
      'PATCH /api/passes/:id',
      'PUT PASS_PATH (passes.ts)',
      'ON /api/passes/open',
    ])
  })
})
