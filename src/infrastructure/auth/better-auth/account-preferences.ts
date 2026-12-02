/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account's own engine-owned preferences on `auth.user` — the interface
 * language and the two operator-email switches — declared to Better Auth as
 * `user.additionalFields`, and the write-door guards that decide which values
 * each account may store.
 *
 * One module for the three, because they share one shape: Better Auth stores a
 * DECLARED additional field verbatim once `input: true` lets a client send it,
 * validating its type and nothing more. So every such field needs both halves —
 * the declaration and the guard — and keeping them side by side is what stops
 * a new preference from shipping with the first and not the second.
 */

import { parseSovriumAdmin } from '@/domain/models/process-env/admin'
import { ADMIN_PRESET_LANGUAGES } from '@/infrastructure/assets/embedded-admin-preset.generated'
import { PROFILE_WRITING_ROUTES } from './account-opening-routes'
import {
  acceptedPreferenceLanguages,
  applyLanguagePreferenceGuard,
} from './language-preference-guard'
import {
  applyNotificationPreferenceGuard,
  NOTIFICATION_PREFERENCE_ADDITIONAL_FIELDS,
} from './notification-preference-guard'
import type { App } from '@/domain/models/app'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'
import type { Languages } from '@/domain/models/app/languages/language'
import type { createAuthMiddleware } from 'better-auth/api'

/** The Better Auth `before`-hook context (same derivation as the guards'). */
type AuthMiddlewareCtx = Parameters<typeof createAuthMiddleware>[0] extends (
  ctx: infer C
) => unknown
  ? C
  : never

/**
 * `user.additionalFields`. `language` is nullable and free of a default ("has
 * chosen nothing" is a real state); the two email switches default to `true`,
 * matching their `NOT NULL DEFAULT true` columns.
 */
export const ACCOUNT_PREFERENCE_FIELDS = {
  language: { type: 'string', required: false, input: true },
  ...NOTIFICATION_PREFERENCE_ADDITIONAL_FIELDS,
  // The values an administrator sets (`auth.attributes`). `input: false`: no
  // client door writes them, and `applyAccountAttributesGuard` drops the key
  // from every self-service body before Better Auth would refuse it.
  attributes: { type: 'json', required: false, input: false },
} as const

/**
 * Drop `attributes` from every door that writes an account's own fields — the
 * sign-up, the self-service update and the administrator's create and update
 * — so a person can never set a value that grants her rows (mass assignment),
 * and an administrator writes them only through `set-user-attributes`, which
 * validates and audits them. Dropped rather than refused: the rest of the
 * request is answered as if the key had not been sent.
 */
const applyAccountAttributesGuard = (ctx: AuthMiddlewareCtx): void => {
  const location = PROFILE_WRITING_ROUTES.get(ctx.path)
  if (location === undefined) return
  const body = ctx.body as Record<string, unknown> | undefined
  const holder = location === 'data' ? body?.['data'] : body
  if (typeof holder === 'object' && holder !== null && 'attributes' in holder) {
    delete (holder as Record<string, unknown>)['attributes']
  }
}

/**
 * Run every preference guard for one request. The language guard refuses a
 * language the app does not declare; the notification guard refuses either
 * email switch from an account that is not admin-tier.
 */
export async function applyAccountPreferenceGuards(
  ctx: AuthMiddlewareCtx,
  languages: Languages | undefined,
  app: AdminRoleResolvable
): Promise<void> {
  applyLanguagePreferenceGuard(ctx, languages)
  applyAccountAttributesGuard(ctx)
  await applyNotificationPreferenceGuard(ctx, app)
}

/**
 * The languages of the operator console mounted on this host, or `undefined`
 * when it is not served — the write door accepts them beside the host's own
 * (`acceptedPreferenceLanguages`, a languages spec).
 *
 * The same two switches `buildEmbeddedAppMounts` reads — the app's
 * `admin: false` and the deployment's `SOVRIUM_ADMIN=off` — so the write door
 * and the mount cannot disagree about whether the console exists. The languages
 * themselves are the build-time `ADMIN_PRESET_LANGUAGES`, so the door never
 * decodes the preset to learn them.
 */
const mountedConsoleLanguages = (admin: App['admin'] | undefined): Languages | undefined =>
  parseSovriumAdmin(process.env) === 'off' || admin === false ? undefined : ADMIN_PRESET_LANGUAGES

/**
 * The vocabulary the language guard accepts for this app: its own declared
 * languages plus those of the console mounted on it. One account row serves
 * both apps and each clamps it on its own read, so a value only the console
 * declares is honoured there and ignored by the host.
 */
export const writablePreferenceLanguages = (
  app: { readonly languages?: Languages; readonly admin?: App['admin'] } | undefined
): Languages | undefined =>
  acceptedPreferenceLanguages(app?.languages, mountedConsoleLanguages(app?.admin))
