/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which store an owed byte delete belongs to (`owed-deletes.ts`).
 *
 * A delete is owed on the store that held the bytes, and only that store can
 * carry it out: a server moved to another bucket or directory finds nothing at
 * the key, and must not take that for the delete being done. So each ledger
 * entry records the store's IDENTITY — its provider and its location — and a
 * retry acts only on the entries of the store the server is configured with.
 *
 * The identity is written to the ledger and named in log lines, so it carries
 * no credential: an object store is its endpoint's host and its bucket (never
 * the access key, the secret, a signed URL, or a user name in the endpoint),
 * a local store the id its folder's mark holds (`store-mark.ts`), or its
 * resolved directory while the folder has no mark yet.
 */

import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  DATABASE_STORE_IDENTITY,
  isStoreMark,
  localLocationOf,
  localPathStoreIdentity,
  s3StoreIdentity,
  unknownLocationStore,
  type StoreIdentity,
} from '@/domain/kernel/identity/store-identity'
import {
  parseStorageEnvConfig,
  type StorageEnvConfig,
} from '@/domain/models/process-env/storage/storage'
import { CLAIM_PROVIDER_PREFIX } from './catalog-claim'
import { readLocalMark } from './store-mark'
import type { SpellingStore } from './catalog-guards'

/** A store that keeps bytes outside the catalog, and the identity its owed deletes carry. */
export type OwingStore = SpellingStore & { readonly identity: StoreIdentity }

/**
 * `path` through every symbolic link of its deepest existing ancestor, so a
 * directory not created yet resolves to the path it will have once it is.
 */
const realOrPending = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realOrPending(parent), basename(path))
  }
}

/**
 * The identity of a local store: its directory, resolved, and through any
 * symbolic link to the directory it names, so a setting rewritten to another
 * spelling of the same directory (relative, with a trailing slash, through a
 * link) keeps its debts. A directory not created yet resolves as it will be
 * once created (a restore names the folder it is about to write).
 */
export const localStoreIdentity = (directory: string): StoreIdentity =>
  localPathStoreIdentity(realOrPending(resolve(directory)))

/**
 * The store a local folder is: the mark it keeps, or, while it has none yet,
 * its resolved directory. `undefined` when its mark cannot be trusted (it
 * cannot be read, or is not a store id): no store is taken for it then.
 */
export const localFolderIdentity = (directory: string): StoreIdentity | undefined => {
  const mark = readLocalMark(directory)
  if (mark.kind === 'mark') return mark.identity
  return mark.kind === 'absent' ? localStoreIdentity(directory) : undefined
}

/**
 * A store an operator typed, named as the server would name it: a local
 * directory as the store its folder is (its mark, or its path resolved through
 * its links, so a trailing slash, a relative path or a symbolic link to the
 * configured directory reads as that directory); a mark, any other identity,
 * and a local debt with no location, unchanged.
 */
export const canonicalStoreIdentity = (store: string): string => {
  const directory = localLocationOf(store)
  if (directory === undefined || isStoreMark(store)) return store
  return directory === '' || store === unknownLocationStore('local')
    ? store
    : (localFolderIdentity(directory) ?? localStoreIdentity(directory))
}

/** The provider a catalog row's `storage_provider` names; a claim reads as the provider it settles to. */
export const providerOfRow = (storageProvider: string): string =>
  storageProvider.startsWith(CLAIM_PROVIDER_PREFIX)
    ? (storageProvider.slice(CLAIM_PROVIDER_PREFIX.length).split(':')[0] ?? '')
    : storageProvider

/** The store a resolved storage configuration names; `undefined` for a folder whose mark cannot be trusted. */
const storeOfConfig = (config: StorageEnvConfig): ConfiguredStore | undefined => {
  if (config.provider === 's3') {
    return { provider: 's3', identity: s3StoreIdentity(config.endpoint, config.bucket) }
  }
  if (config.provider === 'local') {
    const identity = localFolderIdentity(config.directory)
    return identity === undefined ? undefined : { provider: 'local', identity }
  }
  // The bytes-in-database provider owes nothing: no entry ever carries its identity.
  return { provider: config.provider, identity: DATABASE_STORE_IDENTITY }
}

/** The store a server is configured with: its provider, and the identity its debts carry. */
export interface ConfiguredStore {
  readonly provider: string
  readonly identity: StoreIdentity
}

/**
 * The store `env` configures, as the storage layer resolves it (a local
 * folder by its mark); `undefined` when the configuration, or the folder's
 * mark, cannot be read, so no entry is taken for its own.
 */
export const configuredStore = (
  env: Readonly<Record<string, string | undefined>> = process.env
): ConfiguredStore | undefined => {
  try {
    return storeOfConfig(parseStorageEnvConfig(env))
  } catch {
    return undefined
  }
}

/** The local folder `env` configures for uploads; `undefined` for another provider or an unreadable setting. */
export const configuredLocalDirectory = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined => {
  try {
    const config = parseStorageEnvConfig(env)
    return config.provider === 'local' ? config.directory : undefined
  } catch {
    return undefined
  }
}

/**
 * The store a row's bytes are owed on: the store the row recorded when it was
 * written (`recorded`). A row written before stores were recorded falls back
 * to the configured store when it was written by its provider; otherwise to
 * the row's provider with an unknown location, which no configured store
 * matches, so the debt stays owed and counted rather than being cleared by a
 * store that never held the bytes.
 */
export const owingStoreOf = (
  storageProvider: string,
  configured?: ConfiguredStore,
  recorded?: string | null
): string => {
  if (recorded !== undefined && recorded !== null && recorded !== '') return recorded
  const provider = providerOfRow(storageProvider)
  return configured !== undefined && configured.provider === provider
    ? configured.identity
    : unknownLocationStore(provider)
}
