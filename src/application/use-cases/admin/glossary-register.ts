/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read behind `GET /api/admin/glossary`: the words and rules an app's
 * glossary declares, the vocabulary its owner's assistant writes in.
 *
 * A projection of the decoded `App` and nothing else, like the decisions
 * register beside it: no repository, no driver, no environment. What an entry
 * stands for is said in the app's own labels (`Clients`, `Invoices › Due
 * date`), resolved here so the console never joins it.
 *
 * The order is the configuration's: ordering is a reading choice that belongs
 * to the surface making it. A glossary is bounded by the configuration that
 * declares it, so the whole of it is the window and `total` its true size.
 * An app declaring none answers an empty list and three zeroes.
 */

import { Effect } from 'effect'
import type { AdminGlossaryCatalogResponse } from '@/domain/models/api/admin/glossary/catalog'
import type { App } from '@/domain/models/app'
import type { GlossaryEntry } from '@/domain/models/app/glossary'

type WireEntry = AdminGlossaryCatalogResponse['entries'][number]

/** A kind of thing by its plural label, and one of its details after it. */
const tableWords = (app: App, tableName: string, fieldName: string | undefined): string => {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const kind = table?.labelPlural ?? table?.label ?? tableName
  if (fieldName === undefined) return kind
  const field = table?.fields.find((candidate) => candidate.name === fieldName)
  return `${kind} › ${field?.label ?? fieldName}`
}

/** A page by its title. */
const pageWords = (app: App, pageName: string): string =>
  app.pages?.find((candidate) => candidate.name === pageName)?.meta?.title ?? pageName

/** What an entry points at, in the app's own labels; `undefined` when it points at nothing. */
const standsFor = (app: App, entry: GlossaryEntry): string | undefined => {
  if (entry.table !== undefined) return tableWords(app, entry.table, entry.field)
  if (entry.page !== undefined) return pageWords(app, entry.page)
  return entry.role === undefined ? undefined : `Role › ${entry.role}`
}

/** One declared entry, flat, for the wire. */
const toWireEntry = (app: App, entry: GlossaryEntry): WireEntry => {
  const pointer = standsFor(app, entry)
  const shared = {
    ...(pointer === undefined ? {} : { standsFor: pointer }),
    avoid: 'term' in entry ? [...(entry.avoid ?? [])] : [],
  }
  return 'term' in entry
    ? {
        kind: 'term',
        text: entry.term,
        ...(entry.meaning === undefined ? {} : { meaning: entry.meaning }),
        ...shared,
      }
    : { kind: 'rule', text: entry.rule, ...shared }
}

/**
 * Read the declared glossary, with its three flat counts derived from the list,
 * so the list and the counts can never disagree.
 */
export const readGlossaryRegister = (
  app: App
): Effect.Effect<AdminGlossaryCatalogResponse, never, never> =>
  Effect.sync(() => {
    const entries = (app.glossary ?? []).map((entry) => toWireEntry(app, entry))
    const terms = entries.filter((entry) => entry.kind === 'term').length
    return { entries, total: entries.length, terms, rules: entries.length - terms }
  }).pipe(Effect.withSpan('admin.read-glossary-register'))
