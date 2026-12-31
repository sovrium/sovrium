/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Make data stores a scenario uses, as report notes.
 *
 * A data store is a keyed table Make hosts; its `datastore:*` modules add to
 * it, read it and search it. A blueprint names a store only by its id
 * (`parameters.datastore`): neither its structure nor its records are in it.
 * So the import reports each store once, however many modules use it, in the
 * `tables` domain, with the way to bring its records in: export the store as
 * CSV from Make, then import that file. The modules themselves stay TODO
 * steps, since the table they would read is unknown until the CSV is in.
 *
 * Every module is visited, including those inside a router's routes, a
 * branch or an error handler; a module's `mapper`, `parameters` and
 * `metadata` hold values, not modules, and are not walked.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isMakeModule } from './make-piece-service'
import type { ImportReport } from '../import-report'

type Unmapped = ImportReport['unmapped'][number]

/** The keys of a module that hold values rather than nested modules. */
const VALUE_KEYS: ReadonlySet<string> = new Set(['mapper', 'parameters', 'metadata'])

/** The store a data store module names, or `undefined` for any other module. */
const storeOf = (value: unknown): string | undefined => {
  if (!isMakeModule(value) || !value.module.startsWith('datastore:')) return undefined
  const parameters = isRecord(value['parameters']) ? value['parameters'] : {}
  const id = parameters['datastore']
  return typeof id === 'number' || (typeof id === 'string' && id !== '') ? String(id) : 'unnamed'
}

/** Every store a document's modules use, in the order they are met, repeats included. */
const storesIn = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) return value.flatMap(storesIn)
  if (!isRecord(value)) return []
  const own = storeOf(value)
  const nested = Object.entries(value)
    .filter(([key]) => !(isMakeModule(value) && VALUE_KEYS.has(key)))
    .flatMap(([, child]) => storesIn(child))
  return own === undefined ? nested : [own, ...nested]
}

const noteFor = (store: string): Unmapped => ({
  domain: 'tables',
  source: `Make data store ${store}`,
  kind: 'other',
  reason:
    "The data store's structure and records were not in the blueprint, so they are not imported. To bring its records, give `sovrium import` a CSV of them: `sovrium import <file>.csv` creates the table and its records.",
  fallback: 'not imported; the modules that use it are TODO steps',
})

/** One note per data store the documents' modules use, in the order the stores are first met. */
export const makeDataStoreNotes = (
  documents: readonly { readonly json: unknown }[]
): readonly Unmapped[] =>
  [...new Set(documents.flatMap((document) => storesIn(document.json)))].map(noteFor)
