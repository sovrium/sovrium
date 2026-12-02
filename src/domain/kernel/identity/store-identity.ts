/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name of a store: which store bytes are kept on, as an owed delete, a
 * catalog row, an audit entry and a log line write it. One grammar:
 *
 * - `local:<id>` — a local store by the mark its folder keeps (`<id>` a
 *   lowercase UUID), whatever path the folder is reached at;
 * - `local:<directory>` — a local folder with no mark yet, by its resolved
 *   directory (and every row written before folders were marked);
 * - `s3:<host[:port]>/<bucket>` — an object store, never a credential;
 * - `bytea` — the database's own, which owes no delete anywhere;
 * - `<provider>:unknown-location` — a debt whose store could not be named,
 *   which no configured store matches.
 *
 * A {@link StoreIdentity} is one a constructor below built: the store a server
 * is configured with, or a mark read from a folder. A name a record holds is a
 * plain string, compared through the predicates, which never reinterpret it.
 */

import type { Brand } from 'effect'

/** A store's name, built by one of this module's constructors. */
export type StoreIdentity = Brand.Branded<string, 'StoreIdentity'>

/** The one place a string becomes a {@link StoreIdentity}: every constructor goes through it. */
const named = (identity: string): StoreIdentity => identity as StoreIdentity

/** The prefix of every local store's name. */
const LOCAL = 'local:'

/** The location of a debt whose store could not be named. */
const UNKNOWN_LOCATION = 'unknown-location'

/** A store id: a lowercase UUID, as `crypto.randomUUID()` writes it. */
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * A store's name read back from where one of these constructors wrote it (a
 * folder's mark just written, the catalog, the ledger): taken as written,
 * never reinterpreted.
 */
export const recordedStoreIdentity = (name: string): StoreIdentity => named(name)

/** The identity a file kept in the database records: it owes no delete anywhere. */
export const DATABASE_STORE_IDENTITY: StoreIdentity = named('bytea')

/** The local store a mark's id names; `undefined` when `id` is not a store id. */
export const markStoreIdentity = (id: string): StoreIdentity | undefined =>
  STORE_ID.test(id) ? named(`${LOCAL}${id}`) : undefined

/** Whether `identity` names a local store by its mark (`local:<id>`), not by a path. */
export const isStoreMark = (identity: string | null | undefined): identity is StoreIdentity =>
  identity !== null &&
  identity !== undefined &&
  identity.startsWith(LOCAL) &&
  STORE_ID.test(identity.slice(LOCAL.length))

/**
 * Whether two store identities are certainly two stores: only two marks that
 * differ. Any other pair (an object store's endpoint, a folder's path, an
 * unknown location) may be one store under two names, and is read as one, so
 * no delete ever reaches a live file because a store was given a second name.
 */
export const areDifferentStores = (
  first: string | null | undefined,
  second: string | null | undefined
): boolean => isStoreMark(first) && isStoreMark(second) && first !== second

/** A local folder with no mark yet, by its directory, already resolved. */
export const localPathStoreIdentity = (resolvedDirectory: string): StoreIdentity =>
  named(`${LOCAL}${resolvedDirectory}`)

/** The directory or mark id a local store's name carries; `undefined` for any other store. */
export const localLocationOf = (identity: string): string | undefined =>
  identity.startsWith(LOCAL) ? identity.slice(LOCAL.length) : undefined

/** An endpoint's host (and port), without the scheme, a user name, a path or a query. */
const endpointHost = (endpoint: string): string => {
  try {
    return new URL(endpoint).host
  } catch {
    return 'unparsed-endpoint'
  }
}

/** The identity of an object store: its endpoint's host and its bucket. */
export const s3StoreIdentity = (endpoint: string, bucket: string): StoreIdentity =>
  named(`s3:${endpointHost(endpoint)}/${bucket}`)

/** The name of a debt of `provider` whose store could not be named: no configured store matches it. */
export const unknownLocationStore = (provider: string): StoreIdentity =>
  named(`${provider}:${UNKNOWN_LOCATION}`)

/** Whether `identity` is a debt whose store could not be named ({@link unknownLocationStore}). */
export const isUnknownLocationStore = (identity: string): boolean =>
  identity.endsWith(`:${UNKNOWN_LOCATION}`)

/** The provider a store's name begins with (`local`, `s3`); a name with no colon is its own. */
export const providerOfStore = (identity: string): string => identity.split(':')[0] ?? identity
