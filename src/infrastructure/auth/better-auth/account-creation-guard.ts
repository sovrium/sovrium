/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { stripHtmlToText } from '@/domain/kernel/sanitize/html-sanitization'
import { isGuestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { isReservedAccountId } from '@/domain/models/app/auth/guest-session'
import {
  isUnreachableAddress,
  unreachableAddressRefusal,
} from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import { findDeclaredLanguage } from '@/domain/models/app/languages/language-detection'
import { ADMIN_CREATE_USER_PATH, ADMIN_UPDATE_USER_PATH } from './account-opening-routes'
import { avatarRefusal } from './avatar-url-guard'
import { stripsNameOn } from './display-name-guard'
import { languageRefusal } from './language-preference-guard'
import { NOTIFICATION_PREFERENCE_FIELDS, preferenceRefusal } from './notification-preference-guard'
import type { Languages } from '@/domain/models/app/languages/language'

/**
 * The profile rules every NEW account obeys, whichever road creates it.
 *
 * The request guards (`avatar-url-guard.ts`, `display-name-guard.ts`,
 * `language-preference-guard.ts`, `notification-preference-guard.ts`) each
 * know the doors by path, and a door they do not list writes past them: an
 * email-code sign-up stores the `image`, `language` and operator-email
 * switches of its body, and a code or link sign-up stores a marked-up `name`.
 * The row about to be written is the one place every creating road passes, so
 * the same rules run there too, from the `user.create.before` database hook.
 * The request guards stay, for the answer they give before any work is done.
 */

/**
 * `false` when the account about to be written has no address its owner can
 * reach (none, or the `….placeholder.invalid` one the auth library invents
 * for a provider that returned no address): the creation fails as the
 * provider fails for any other reason, on every road, so no such account and
 * no session for it ever exist. `undefined` lets the creation go on.
 */
export const refuseUnreachableAccount = (
  user: Readonly<Record<string, unknown>>
): false | undefined => (isUnreachableAddress(user['email']) ? false : undefined)

/** The body of a request, as the address reads read it. */
type Body = Readonly<Record<string, unknown>> | undefined

/**
 * The roads that write an account's address, and where each reads the
 * address it writes: an administrator's creation and change of an account,
 * and a person's change of her own address (by link or by mailed code).
 * SCIM writes an address only when it provisions an account: a change of a
 * provisioned user (`PATCH`, `PUT`) leaves the address as it is.
 */
export const ADDRESS_WRITING_ROADS: Readonly<Record<string, (body: Body) => unknown>> = {
  [ADMIN_CREATE_USER_PATH]: (body) => body?.['email'],
  '/admin/update-user': (body) => (body?.['data'] as Body)?.['email'],
  '/change-email': (body) => body?.['newEmail'],
  '/email-otp/request-email-change': (body) => body?.['newEmail'],
  '/email-otp/change-email': (body) => body?.['newEmail'],
}

/**
 * A road that writes an account's address, told why before anything is
 * written: `400` saying the address cannot be reached (blank, or on the
 * reserved `.invalid` domain, the engine's placeholder included), the answer
 * an account creation gives. Only for a request the endpoint admits (`admits`:
 * its own session and permission checks, or the server's own call): anyone
 * else gets the endpoint's own answer, whatever the address. Every account
 * creation is held besides by {@link refuseUnreachableAccount} where the
 * account is written.
 */
export const applyUnreachableAddressRequestGuard = async <
  Ctx extends { readonly path: string; readonly body?: unknown },
>(
  ctx: Ctx,
  admits: (ctx: Ctx) => Promise<boolean>
): Promise<void> => {
  const addressOf = ADDRESS_WRITING_ROADS[ctx.path]
  if (addressOf === undefined) return
  const email = addressOf(ctx.body as Body)
  // No address at all: the endpoint's own body check answers that (and a
  // change of an account that leaves its address alone sends none).
  if (typeof email !== 'string') return
  const message = unreachableAddressRefusal(email)
  if (message === undefined || !(await admits(ctx))) return
  throw APIError.from('BAD_REQUEST', { message, code: 'EMAIL_UNREACHABLE' })
}

/**
 * The administrators' doors whose `data` record is written into the account
 * as given: its creation and its change.
 */
const ACCOUNT_DATA_ROADS: ReadonlySet<string> = new Set([
  ADMIN_CREATE_USER_PATH,
  ADMIN_UPDATE_USER_PATH,
])

/** The refusal of an account id the caller chose: the id is always the engine's. */
const chosenAccountIdRefusal = (): APIError =>
  APIError.from('BAD_REQUEST', {
    message: "An account's id is chosen by the server: `id` cannot be given in `data`.",
    code: 'ACCOUNT_ID_NOT_ACCEPTED',
  })

/**
 * An `id` in the `data` of an administrator's creation or change of an
 * account, refused before anything is written (`400`, naming `id`): the
 * record is stored as given, so the id would become the stored account's, or
 * replace it. Never dropped silently, so a caller learns its value was not
 * taken. Only for a request the endpoint admits (`admits`): anyone else gets
 * the endpoint's own answer.
 */
export const applyChosenAccountIdRequestGuard = async <
  Ctx extends { readonly path: string; readonly body?: unknown },
>(
  ctx: Ctx,
  admits: (ctx: Ctx) => Promise<boolean>
): Promise<void> => {
  if (!ACCOUNT_DATA_ROADS.has(ctx.path)) return
  const data = (ctx.body as Body)?.['data']
  if (typeof data !== 'object' || data === null || !Object.hasOwn(data, 'id')) return
  if (await admits(ctx)) throw chosenAccountIdRefusal()
}

/**
 * The last guard on every road that creates an account: one about to be
 * written under an id the engine reserves for itself is refused (`400`),
 * whichever road it came by. Every road lets the engine choose the id, so
 * this holds should one ever take an id from elsewhere.
 */
export const refuseReservedAccountId = (user: Readonly<Record<string, unknown>>): void => {
  if (isReservedAccountId(user['id'])) throw chosenAccountIdRefusal()
}

/**
 * An account update writing an address in the engine's placeholder domain,
 * refused whatever road it came by (`400`): only the creation of an account
 * without an address holds one, never a change. A defence behind every road's
 * own refusal of the reserved domain.
 */
export const refusePlaceholderAddressUpdate = (data: Readonly<Record<string, unknown>>): void => {
  if (!isGuestPlaceholderAddress(data['email'])) return
  throw APIError.from('BAD_REQUEST', {
    message: 'This address cannot receive mail.',
    code: 'EMAIL_UNREACHABLE',
  })
}

/** The request a creation runs in, as the database hook receives it. */
export interface CreationRequest {
  readonly path?: string
}

/**
 * A road whose profile comes from an identity provider rather than from the
 * caller: a social or federated sign-in, a provisioning call. Its picture is
 * the provider's, not a value the person typed, and it keeps it.
 */
const isFederatedRoad = (path: string): boolean =>
  path.includes('/callback') ||
  path.startsWith('/sign-in/social') ||
  path.startsWith('/sign-in/oauth2') ||
  path.startsWith('/sso/') ||
  path.startsWith('/one-tap') ||
  path.startsWith('/scim/')

/** `true` when `value` is set: neither absent nor an explicit clear. */
const isSet = (value: unknown): boolean => value !== undefined && value !== null

/** Refuse an avatar the caller chose, outside the roads whose picture is the provider's. */
const refuseChosenAvatar = (user: Readonly<Record<string, unknown>>, path: string): void => {
  if (isSet(user['image']) && !isFederatedRoad(path)) throw avatarRefusal()
}

/** Refuse a language neither the app nor the console mounted on it declares. */
const refuseUndeclaredLanguage = (
  { language }: Readonly<Record<string, unknown>>,
  languages: Languages | undefined
): void => {
  if (!isSet(language)) return
  if (typeof language === 'string' && findDeclaredLanguage(languages, language) !== undefined) {
    return
  }
  throw languageRefusal()
}

/** Refuse an operator-email switch away from its default, outside the administrators' door. */
const refuseOperatorSwitch = (user: Readonly<Record<string, unknown>>, path: string): void => {
  if (path === ADMIN_CREATE_USER_PATH) return
  const changed = NOTIFICATION_PREFERENCE_FIELDS.some(
    (field) => user[field] !== undefined && user[field] !== true
  )
  if (changed) throw preferenceRefusal()
}

/**
 * The account `user` as it may be stored, or a 400 when it breaks a rule.
 *
 * - `name`: markup is stripped and entities decoded, once: a path the request
 *   guard already cleaned (`display-name-guard.ts`) is left as it left it.
 * - `image`: refused when the caller sent one, outside the federated roads.
 * - `language`: refused unless the app (or the console mounted on it) declares it.
 * - the operator-email switches: refused at any value but their default `true`,
 *   except through the administrators' own door.
 *
 * A creation outside any request (a seed, the config's own accounts) is the
 * server's own write and passes unchanged.
 */
export const guardCreatedAccount = (
  user: Readonly<Record<string, unknown>>,
  request: CreationRequest | null,
  languages: Languages | undefined
): Readonly<Record<string, unknown>> => {
  const path = request?.path
  if (path === undefined) return user
  refuseChosenAvatar(user, path)
  refuseUndeclaredLanguage(user, languages)
  refuseOperatorSwitch(user, path)
  // Cleaned once per creation: a path the request guard already cleaned keeps
  // its name as that pass left it.
  const { name } = user
  return typeof name === 'string' && !stripsNameOn(path)
    ? { ...user, name: stripHtmlToText(name) }
    : user
}
