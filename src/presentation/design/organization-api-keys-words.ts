/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { usableLocale } from '@/domain/kernel/format/usable-locale'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { OrganizationApiKey } from '@/domain/models/app/auth/organization-api-keys-service'

/**
 * The words of the API keys of an organisation, each under its key in the
 * engine's catalogue less `organizations.`. The server resolves them in the
 * page language, the author's own first, and hands them to the browser.
 */

/** What anybody of the organisation reads: her own keys, and what makes and ends one. */
export const KEYS_MEMBER_WORDS = [
  'apiKeys.titleMine',
  'apiKeys.introMine',
  'apiKeys.columns.name',
  'apiKeys.columns.mayDo',
  'apiKeys.columns.created',
  'apiKeys.unnamed',
  'apiKeys.mayDo.readOnly',
  'apiKeys.mayDo.everythingYours',
  'apiKeys.mayDo.records',
  'apiKeys.mayDo.automations',
  'apiKeys.mayDo.mcpOnly',
  'apiKeys.mayDo.apiOnly',
  'apiKeys.create',
  'apiKeys.empty.title',
  'apiKeys.empty.body',
  'apiKeys.new.title',
  'apiKeys.new.intro',
  'apiKeys.new.fields.name',
  'apiKeys.new.fields.mayDo',
  'apiKeys.new.nameEmpty',
  'apiKeys.new.submit',
  'apiKeys.new.failed.title',
  'apiKeys.made.title',
  'apiKeys.made.body',
  'apiKeys.made.field',
  'apiKeys.made.copy',
  'apiKeys.made.copied',
  'apiKeys.made.copyFailed',
  'apiKeys.made.done',
  'apiKeys.revoke',
  'apiKeys.revokeNamed',
  'apiKeys.revokeAsk.title',
  'apiKeys.revokeAsk.bodyMine',
  'apiKeys.revokeAsk.keep',
  'apiKeys.revokeAsk.confirm',
  'failed.title',
  'failed.body',
] as const

/** What only an owner reads. A member's page holds none of it. */
export const KEYS_OWNER_WORDS = [
  'apiKeys.title',
  'apiKeys.intro',
  'apiKeys.columns.holder',
  'apiKeys.columns.lastUsed',
  'apiKeys.never',
  'apiKeys.mayDo.everythingTheirs',
  'apiKeys.revokeAsk.body',
  'people.noLongerOwner',
] as const

/** The engine's own word the block borrows, by the key it has there. */
export const KEYS_BORROWED_WORDS = { cancel: 'dialog.cancel' } as const

/** Every word of the block. */
export type OrganizationApiKeysWord =
  | (typeof KEYS_MEMBER_WORDS)[number]
  | (typeof KEYS_OWNER_WORDS)[number]
  | keyof typeof KEYS_BORROWED_WORDS

/** The words as the block carries them: an owner's whole, a member's her part of them. */
export type OrganizationApiKeysWords = Readonly<Record<OrganizationApiKeysWord, string>>

/** What a key is called, and whether that is its own name. */
export const nameOfKey = (
  { name }: Pick<OrganizationApiKey, 'name'>,
  words: OrganizationApiKeysWords
): { readonly said: string; readonly named: boolean } => {
  const own = name?.trim() ?? ''
  return own === '' ? { said: words['apiKeys.unnamed'], named: false } : { said: own, named: true }
}

type MayDoWords = Pick<
  OrganizationApiKeysWords,
  Extract<OrganizationApiKeysWord, `apiKeys.mayDo.${string}`>
>

/** What a key is held to besides records, or nothing: reading, or reading and starting some automations. */
const limitOf = (
  { access, automations }: ApiKeyScopeAnswer,
  words: MayDoWords,
  locale: string
): string | undefined => {
  if (access === 'read') return words['apiKeys.mayDo.readOnly']
  if (automations === undefined) return undefined
  const names = new Intl.ListFormat(usableLocale(locale), { type: 'conjunction' })
  return fillPlaceholders(words['apiKeys.mayDo.automations'], {
    automations: names.format(automations),
  })
}

/** The records a key is held to; after another limit, as the rest of its sentence. */
const recordsOf = (table: string, template: string, after: boolean, locale: string): string => {
  const begun = after ? template.charAt(0).toLocaleLowerCase(usableLocale(locale)) : undefined
  return fillPlaceholders(begun === undefined ? template : begun + template.slice(1), { table })
}

/**
 * What a key may do, in one sentence: what limits it, or everything its holder
 * can do, `yours` or theirs; then the one door it works through, when the other
 * is closed to it.
 */
export const mayDoSentence = (
  scope: ApiKeyScopeAnswer,
  yours: boolean,
  words: MayDoWords,
  locale: string
): string => {
  const limit = limitOf(scope, words, locale)
  const records =
    scope.records === undefined
      ? undefined
      : recordsOf(scope.records.table, words['apiKeys.mayDo.records'], limit !== undefined, locale)
  const limits = [limit, records].filter((said) => said !== undefined)
  const mayDo =
    limits.length === 0
      ? words[yours ? 'apiKeys.mayDo.everythingYours' : 'apiKeys.mayDo.everythingTheirs']
      : limits.join(', ')
  if (scope.surfaces.length !== 1) return mayDo
  const door = scope.surfaces[0] === 'mcp' ? 'apiKeys.mayDo.mcpOnly' : 'apiKeys.mayDo.apiOnly'
  return fillPlaceholders(words[door], { mayDo })
}
