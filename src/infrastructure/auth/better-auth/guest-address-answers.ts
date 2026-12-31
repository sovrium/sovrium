/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The auth library's answers about accounts, read with "no address" for an
 * account without one (a guest's, one made by a texted code or a wallet).
 *
 * The store keeps the engine's placeholder in the address column of such an
 * account; every account the library answers with (the session read, the
 * sign-in and sign-up answers, the administrator's list and lookups, the
 * organization's members, whose `user` carries only an id, a name, an
 * `email` and an image) reads `null` for it. The rule reads the VALUE: an
 * `email` key holding the engine's placeholder reads `null` wherever it sits,
 * whatever the shape around it. Typed text can never be one (every road that
 * takes an address refuses that domain), and no other key is touched, so
 * text a person typed is never rewritten.
 *
 * Mounted only when the app makes accounts without an address (the anonymous, the phone
 * or the wallet strategy); any other app's answers are left alone.
 */

import { createAuthMiddleware } from 'better-auth/api'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  makesAddresslessAccounts,
  type PhoneApp,
} from '@/domain/models/app/auth/phone-sign-in-service'
import type { BetterAuthPlugin } from 'better-auth'

/** Whether `value` is a plain object a walk may read into. */
const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype

/**
 * `value` with every `email` holding the engine's placeholder read `null`;
 * the same reference when nothing changed, so an answer with no account
 * without an address is passed on as it was.
 */
export const withReadableAccountAddresses = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    const read = value.map(withReadableAccountAddresses)
    return read.every((entry, index) => entry === value[index]) ? value : read
  }
  if (!isPlainObject(value)) return value
  const entries = Object.entries(value).map(([key, entry]) => {
    if (key === 'email' && typeof entry === 'string' && readableAddress(entry) === null) {
      return [key, readableAddress(entry)] as const
    }
    return [key, withReadableAccountAddresses(entry)] as const
  })
  return entries.every(([key, entry]) => entry === value[key]) ? value : Object.fromEntries(entries)
}

/**
 * The plugin reading the library's answers, or none when the app makes no
 * account without an address. Registered last, so every other `after` hook
 * reads the answer the library made.
 */
export const buildGuestAddressAnswersPlugin = (
  app: PhoneApp | undefined
): readonly BetterAuthPlugin[] =>
  app === undefined || !makesAddresslessAccounts(app)
    ? []
    : [
        {
          id: 'sovrium-addressless-answers',
          hooks: {
            after: [
              {
                matcher: () => true,
                handler: createAuthMiddleware(async (ctx) => {
                  const { returned } = ctx.context as { readonly returned?: unknown }
                  // A raw Response, an error or a redirect carries no account read here.
                  if (returned instanceof Response || returned instanceof Error) return undefined
                  const read = withReadableAccountAddresses(returned)
                  return read === returned
                    ? undefined
                    : ctx.json(read as Readonly<Record<string, unknown>>)
                }),
              },
            ],
          },
        },
      ]
