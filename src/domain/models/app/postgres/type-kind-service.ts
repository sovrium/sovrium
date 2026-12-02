/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** PostgreSQL's object identifier types beside `oid` itself. */
const OBJECT_IDENTIFIER_TYPES: ReadonlySet<string> = new Set([
  'oid',
  'regclass',
  'regcollation',
  'regconfig',
  'regdictionary',
  'regnamespace',
  'regoper',
  'regoperator',
  'regproc',
  'regprocedure',
  'regrole',
  'regtype',
])

/** What the catalogue says of a type, as `pg_type` holds it. */
export interface CatalogueType {
  /** `typtype`: b base, c composite, d domain, e enum, p pseudo, r range, m multirange. */
  readonly kind: string
  readonly name: string
  /** For a composite: whether it is a table's row type. */
  readonly tableRow: boolean
}

/**
 * Why a column or a domain base may not be of this type, as the sentence says
 * it, or `undefined` when it may: a column takes a base, enum, domain, range or
 * multirange type, and none of the object identifier types.
 */
export const refusedTypeKind = (type: CatalogueType): string | undefined => {
  if (type.kind === 'c') return type.tableRow ? "a table's row type" : 'a composite type'
  if (type.kind === 'p') return 'a pseudo-type'
  return OBJECT_IDENTIFIER_TYPES.has(type.name) ? 'an object identifier type' : undefined
}
