/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What renaming a kind of thing does to the details named after it. Each one
 * that says the old word follows, but for one that would then be called as
 * another detail of its own kind of thing is: it keeps its label, and the
 * answer names both. One that takes a password's name is kept from every
 * reader in the same write, as renaming that detail alone does.
 */

import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import {
  kindOfType,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { isSecretDetail, renamedSecretWords } from './edit-operation-secret-detail-service'
import { changeWord, type WordChange } from './edit-operation-word-change-service'
import { setFieldValue } from './edit-operation-yaml-service'
import type { LabelsLeft } from './edit-operation-app-labels-service'

/** How a detail reads in the language of the rename. */
type ReadsAs = (field: FieldPart) => string

/** A detail that keeps its label, and the one that has the name it would take. */
interface Clash {
  readonly entity: EntityPart
  readonly field: FieldPart
  readonly other: FieldPart
}

/** The details that would be called as another one of their kind of thing is. */
const clashing = (
  { entities }: Pick<AppParts, 'entities'>,
  read: ReadsAs,
  word: WordChange
): readonly Clash[] =>
  entities.flatMap((entity) => {
    const names = entity.fields.map((field) => ({ field, now: changeWord(read(field), word).text }))
    return names.flatMap(({ field, now }): readonly Clash[] => {
      if (now === read(field)) return []
      const other = names.find(
        (each) =>
          isSameBusinessName(each.now, now) && !isSameBusinessName(read(each.field), read(field))
      )
      return other === undefined ? [] : [{ entity, field, other: other.field }]
    })
  })

/** " client in Invoices keeps its name: Customer is already a detail there.", one sentence for each. */
const keptNameWords = (clashes: readonly Clash[], read: ReadsAs): string =>
  clashes
    .map(
      ({ entity, field, other }) =>
        ` ${read(field)} in ${entity.display} keeps its name: ${read(other)} is already a detail there.`
    )
    .join('')

/** The details that keep their label, and the sentence that says so. */
export const detailsLeft = (
  parts: Pick<AppParts, 'entities'>,
  read: ReadsAs,
  word: WordChange
): { readonly left: LabelsLeft; readonly words: string } => {
  const clashes = clashing(parts, read, word)
  return {
    left: {
      keys: new Set(
        clashes.flatMap(({ field }) =>
          field.written.startsWith('$t:') ? [field.written.slice('$t:'.length)] : []
        )
      ),
      fields: new Set(clashes.map(({ entity, field }) => `${entity.name}.${field.name}`)),
    },
    words: keptNameWords(clashes, read),
  }
}

/**
 * Whether a detail's new name is a password's: it is then kept from every
 * reader in the same write. A rename never makes a write-only detail readable.
 */
export const becomesSecret = (field: FieldPart, to: string): boolean => {
  const kind = kindOfType(field.type)
  return field.raw['writeOnly'] !== true && kind !== undefined && isSecretDetail({ name: to, kind })
}

/** `text`, each detail that took a password's name in it kept from every reader, and the sentence that says so. */
export const withSecretsKept = (
  text: string | undefined,
  before: { readonly parts: Pick<AppParts, 'entities'>; readonly read: ReadsAs },
  after: { readonly parts: Pick<AppParts, 'entities'>; readonly read: ReadsAs }
): { readonly content: string | undefined; readonly words: string } => {
  const secrets = after.parts.entities.flatMap((entity) => {
    const had = before.parts.entities.find(({ name }) => name === entity.name)
    return entity.fields.flatMap((field) => {
      const old = had?.fields.find(({ name }) => name === field.name)
      const label = after.read(field)
      return old !== undefined && before.read(old) !== label && becomesSecret(field, label)
        ? [{ table: entity.name, field: field.name, label }]
        : []
    })
  })
  return {
    content: secrets.reduce<string | undefined>(
      (kept, { table, field }) =>
        kept === undefined ? undefined : setFieldValue(kept, table, field, { writeOnly: true }),
      text
    ),
    words: secrets.length === 0 ? '' : renamedSecretWords(secrets.map(({ label }) => label)),
  }
}
