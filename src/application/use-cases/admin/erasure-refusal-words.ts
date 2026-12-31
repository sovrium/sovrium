/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why the erasure of a customer organisation asked for in the console did not
 * finish, and what to do about it, in the administrator's language: the tables
 * holding it, the stores out of reach or the number of files left. The
 * operator's command keeps sentences of its own (`organization-erasure-service.ts`).
 * And why closing or erasing one did not start: another name, or her passkey first.
 */

import { Effect } from 'effect'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveOperatorLanguageOrEnglish, type ConsoleLanguage } from './operator-language'
import type { AccountRepository } from '@/application/ports/repositories/auth/account-repository'
import type { OrganizationErased } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import type { AdminReadRequest } from '@/application/use-cases/admin/admin-read-operation'
import type { organizationErasureRefusalReasons } from '@/domain/models/api/auth/organization-surfaces'
import type { App } from '@/domain/models/app'
import type { RequiredLinkHeld } from '@/domain/models/app/auth/organization-erasure-service'

/** An erasure that did not finish. */
export type UnfinishedErasure = Extract<
  OrganizationErased,
  { readonly kind: 'open' | 'held' | 'out-of-reach' | 'unfinished' }
>

/** What the answer says of it: the word a program reads, and the sentence a person does. */
export interface ErasureRefusal {
  readonly reason: (typeof organizationErasureRefusalReasons)[number]
  readonly message: string
}

/** One of the engine's sentences about an erasure, its placeholders filled. */
type Say = (key: string, values?: Readonly<Record<string, string | number>>) => string

/** The tables holding it, and whether one record does or several. */
const linkedMessage = (links: readonly RequiredLinkHeld[], say: Say): string => {
  const what = links
    .map(({ table, fields, records }) =>
      say(records === 1 ? 'record' : 'records', {
        count: records,
        table,
        fields: fields.join(', '),
      })
    )
    .join(', ')
  const several = links.reduce((sum, { records }) => sum + records, 0) !== 1
  return say(several ? 'linked' : 'linkedOne', { what })
}

/** The refusal of `erasure`, worded in `language` as the app rewords the engine. */
export const erasureRefusalIn = (
  erasure: UnfinishedErasure,
  language: ConsoleLanguage,
  languages: App['languages']
): ErasureRefusal => {
  const say: Say = (key, values = {}) =>
    fillPlaceholders(
      resolveInterpreterString(`organizations.erasure.${key}`, language, languages),
      values
    )
  switch (erasure.kind) {
    case 'open':
      return { reason: 'open', message: say('open') }
    case 'held':
      return { reason: 'linked', message: linkedMessage(erasure.links, say) }
    case 'out-of-reach':
      return {
        reason: 'store-out-of-reach',
        message: say('storeOutOfReach', {
          stores: erasure.stores.map((store) => say('store', { store })).join(', '),
        }),
      }
    case 'unfinished':
      return {
        reason: 'files-left',
        message: say(erasure.files === 1 ? 'fileLeft' : 'filesLeft', { count: erasure.files }),
      }
  }
}

/** The same, in the language the administrator's console is composed in. */
export const phraseErasureRefusal = (
  app: App,
  request: Pick<AdminReadRequest, 'actorUserId' | 'preferredLanguage'>,
  erasure: UnfinishedErasure
): Effect.Effect<ErasureRefusal, never, AccountRepository> =>
  resolveOperatorLanguageOrEnglish(request).pipe(
    Effect.map((language) => erasureRefusalIn(erasure, language, app.languages)),
    Effect.withSpan('admin.phrase-erasure-refusal')
  )

/** What stands before either act: the name typed is not its own, or her passkey comes first. */
export type EndingHeldBack = 'other-name' | 'passkey-needed'

const HELD_BACK_KEYS: Readonly<Record<EndingHeldBack, string>> = {
  'other-name': 'organizations.ending.otherName',
  'passkey-needed': 'organizations.ending.passkeyNeeded',
}

/** Why closing or erasing one did not start, in the language her console is composed in. */
export const phraseEndingHeldBack = (
  app: App,
  request: Pick<AdminReadRequest, 'actorUserId' | 'preferredLanguage'>,
  heldBack: EndingHeldBack
): Effect.Effect<string, never, AccountRepository> =>
  resolveOperatorLanguageOrEnglish(request).pipe(
    Effect.map((language) =>
      resolveInterpreterString(HELD_BACK_KEYS[heldBack], language, app.languages)
    ),
    Effect.withSpan('admin.phrase-ending-held-back')
  )
