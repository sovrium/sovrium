/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which fields of a table an import may tell its reader about, and which a file
 * of hers may fill. The button that offers the fields and the server that
 * matches a file's columns both ask here, so neither names what the other keeps.
 */

import {
  asFieldReader,
  isFieldReadableByCaller,
  isFieldReadableUnderFieldRules,
} from './field-read-filter-service'
import { forbiddenWriteFields, type FieldWriter } from './field-write-permission-service'
import { isFillableByFile } from './import-fillable-field-service'
import { writeOnlyFieldNames } from './write-only-field-service'
import type { App } from '@/domain/models/app'

type Table = NonNullable<App['tables']>[number]

/** The fields of one table, as an import knows them for one reader. */
export interface ImportReaderFields {
  /** Those she may know of. A field she may not read is not in it. */
  readonly known: ReadonlySet<string>
  /** Those of {@link known} a column of her file may fill. */
  readonly fillable: ReadonlySet<string>
}

/**
 * The fields of `table` as an import knows them for `caller`. One she may read
 * and not change is known and takes nothing. A write-only field keeps its value
 * from everyone and its name from nobody the ordinary field rules admit: whoever
 * may set it fills it from a file, as she does in a form.
 */
export const importFieldsFor = (
  app: App,
  table: Table,
  caller: FieldWriter
): ImportReaderFields => {
  const names = Object.fromEntries(table.fields.map(({ name }) => [name, undefined]))
  const kept = new Set(forbiddenWriteFields(app, table.name, caller, names))
  const writeOnly = new Set(writeOnlyFieldNames(app, table.name))
  const isKnown = (name: string): boolean =>
    writeOnly.has(name)
      ? isFieldReadableUnderFieldRules(app, table.name, asFieldReader(app, caller), name)
      : isFieldReadableByCaller(app, table.name, caller, name)
  const known = table.fields.filter(({ name }) => isKnown(name))
  return {
    known: new Set(known.map(({ name }) => name)),
    fillable: new Set(
      known.filter((field) => isFillableByFile(field) && !kept.has(field.name)).map((f) => f.name)
    ),
  }
}
