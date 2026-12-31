/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words a component's configuration is written with, read off the schemas:
 * what tells a config key from a field of the same name
 * (`island-props-key-rules.ts`).
 */

import { astOf, propertyNamesByHolder } from '@/domain/kernel/config-parsing/schema-ast'
import { ComponentSchema } from '@/domain/models/app/pages/components'
import { FieldsSchema } from '@/domain/models/app/tables/fields/field'
import { isSystemFieldName } from '@/domain/models/app/tables/system-fields'
import type { ReaderFieldScope } from './island-props-reader-scope'

/** The words the engine alone writes in how a field reads and is edited. */
const ENGINE_WORDS: readonly string[] = [
  'canCreateRelated',
  'clock',
  'drawnAs',
  'drawnOptions',
  'durationUnit',
  'edit',
  'glue',
  'hasDefault',
  'mark',
  'paint',
  'paints',
  'recipe',
]

interface ConfigWords {
  /** The words a component declares, by the key whose object declares them. */
  readonly byHolder: ReadonlyMap<string, ReadonlySet<string>>
  readonly all: ReadonlySet<string>
}

const wordsOf = (schema: unknown): ConfigWords['byHolder'] => {
  const root = astOf(schema)
  return root === undefined ? new Map() : propertyNamesByHolder(root)
}

/** Read off the schemas once, when a hidden name first meets a key. */
const read: { words?: ConfigWords } = {}

function configWords(): ConfigWords {
  if (read.words !== undefined) return read.words
  const byHolder = wordsOf(ComponentSchema)
  const declared = [...byHolder.values(), ...wordsOf(FieldsSchema).values()]
  // eslint-disable-next-line functional/immutable-data -- the memo write IS the cache: the words are a pure function of the schemas
  read.words = {
    byHolder,
    all: new Set([...declared.flatMap((words) => [...words]), ...ENGINE_WORDS]),
  }
  return read.words
}

/** Whether `key` is a word a component, or a field, is configured with (`content`, `precision`…). */
export const isConfigWord = (key: string): boolean => configWords().all.has(key)

/** Whether a component declares `key` in the object, or the objects of the list, under `holder`. */
export const isWordUnder = (key: string, holder: string | undefined): boolean =>
  holder !== undefined && configWords().byHolder.get(holder)?.has(key) === true

/**
 * Whether an object holds a key its table does not explain: no field, no system
 * column, no option value or label. Such an object is no map of the table's fields.
 */
export const holdsForeignKey = (object: object, scope: ReaderFieldScope): boolean =>
  Object.keys(object).some(
    (key) =>
      !key.startsWith('_') &&
      !isSystemFieldName(key) &&
      scope.fieldNames?.has(key) !== true &&
      scope.terms?.has(key) !== true
  )
