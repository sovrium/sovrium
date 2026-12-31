/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A detail named for a password, as the edit operations add or rename it: a
 * text whose name holds password, passcode or mot de passe (or their plurals)
 * as whole words is stored write-only, so nobody, the admin included, reads it
 * back. The name is read after joined words are split where a small letter
 * meets a capital ("MotDePasse", "portalPassword"), hyphens, underscores, dots
 * and slashes are read as spaces, and capitals are ignored. The list is closed
 * so a model can predict the answer from the word it wrote: a passport number,
 * a passage, a season pass, `mdp`, `pwd` or a passphrase are ordinary details.
 */

import type { FieldKind } from '@/domain/models/api/config'

/** Whole words that name a password, in English and in French, singular or plural. */
const SECRET_WORDS =
  /(?:^|[^\p{L}\p{N}])(?:passwords?|passcodes?|mots? de passe)(?:$|[^\p{L}\p{N}])/u

/** The kinds a write-only detail can be: text, short or long. */
const TEXT_KINDS: ReadonlySet<FieldKind> = new Set<FieldKind>(['text', 'long-text'])

/** A name as the password words are matched against: joined words split, separators as spaces. */
const wordsOfName = (name: string): string =>
  name
    .normalize('NFC')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/[-_./]/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()

/** Whether a detail named `name` is a password. */
export const isSecretName = (name: string): boolean => SECRET_WORDS.test(wordsOfName(name))

/** Whether a detail of `kind` named `name` is stored write-only. */
export const isSecretDetail = (spec: {
  readonly name: string
  readonly kind: FieldKind
}): boolean => TEXT_KINDS.has(spec.kind) && isSecretName(spec.name)

/** Where the accounts' own passwords are, said whenever a detail is kept write-only. */
const OWN_PASSWORD_WORDS =
  'People who sign in to the app already have their own password, built in.'

/** "Password is", "Password and Door code are". */
const namedWithVerb = (labels: readonly string[]): string =>
  labels.length === 1
    ? `${labels[0] ?? ''} is`
    : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1) ?? ''} are`

/** What an answer says of the details stored write-only; nothing when there are none. */
export const secretDetailsWords = (labels: readonly string[]): string => {
  if (labels.length === 0) return ''
  return ` ${namedWithVerb(labels)} stored and never shown back, to anyone. ${OWN_PASSWORD_WORDS}`
}

/** The same of the details an operation built, those stored write-only among them. */
export const secretFieldsWords = (fields: readonly Readonly<Record<string, unknown>>[]): string =>
  secretDetailsWords(
    fields.filter((field) => field['writeOnly'] === true).map((field) => String(field['label']))
  )

/** What a rename that made a detail write-only says of the values it already holds. */
export const renamedSecretWords = (labels: readonly string[]): string =>
  ` ${namedWithVerb(labels)} now stored and never shown back, to anyone: the values already kept stay stored, unchanged, and are no longer shown back to anyone. ${OWN_PASSWORD_WORDS}`
