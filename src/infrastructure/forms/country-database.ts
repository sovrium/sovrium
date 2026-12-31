/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync, statSync } from 'node:fs'
import { isIP } from 'node:net'
import { Reader, type CountryResponse } from 'mmdb-lib'
import {
  closedCountryFormsWarning,
  readGeoipDatabasePath,
} from '@/domain/models/process-env/geoip-database'
import { logWarning } from '@/infrastructure/logging/logger'
import type { CountryReading } from '@/domain/models/app/forms/form-access-gate-service'

/**
 * The operator's country database (`GEOIP_DATABASE`), read with `mmdb-lib`.
 *
 * One per served config: each server opens its own when it serves a config
 * (at boot and on each reload), so two servers in one process never read each
 * other's file. A lookup checks the file's modification time at most once
 * every few seconds and reads it anew when it moved. A file that cannot be
 * read never stops the server: the forms with a country rule are closed
 * (every lookup answers `unavailable`) and one warning names the variable and
 * those forms, never an address. Nothing about a visitor is kept: the address
 * is looked up and dropped.
 *
 * An address the gate cannot place is `unavailable`, which every country rule
 * refuses: a client address that is not an IP address (a proxy's `unknown`,
 * the key of a request an automation makes to the app itself) and a lookup
 * that fails. An IPv4 address written as IPv6 (`::ffff:198.51.100.20`) is
 * looked up as the IPv4 address. A file that covers only IPv4 places no IPv6
 * address.
 */

/** How long a lookup trusts the last check of the file's modification time. */
const RECHECK_MS = 5000

/** What a lookup reads: the record of an address, or a throw for one it cannot read. */
export interface CountryLookup {
  readonly get: (address: string) => CountryResponse | null | undefined
  /** The address family the file covers: `4` (IPv4 only) or `6` (both). */
  readonly ipVersion: number
}

/** How a database file is read: its modification time, and its records. */
export interface CountryFileReader {
  readonly modifiedAt: (path: string) => number | undefined
  readonly load: (path: string) => CountryLookup
}

type Database =
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly path: string; readonly mtimeMs: number | undefined }
  | {
      readonly kind: 'open'
      readonly path: string
      readonly mtimeMs: number
      readonly lookup: CountryLookup
    }

/** The country database of one served config. */
export interface CountryDatabase {
  /** The country the database places `address` in, `country` first, then `registered_country`. */
  readonly read: (address: string) => CountryReading
}

const FILE_READER: CountryFileReader = {
  modifiedAt: (path) => {
    try {
      return statSync(path).mtimeMs
    } catch {
      return undefined
    }
  },
  load: (path) => {
    const reader = new Reader<CountryResponse>(readFileSync(path))
    return { get: (address) => reader.get(address), ipVersion: reader.metadata.ipVersion }
  },
}

/** The IPv4 address an IPv4-mapped IPv6 address carries, else the address as written. */
const unmapped = (address: string): string =>
  /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)?.[1] ?? address

/**
 * Whether `lookup` can place `ip`: an IP address, and not an IPv6 address in a
 * file covering only IPv4 (which reads it by its first 32 bits, not a country).
 */
const placeable = (ip: string, lookup: CountryLookup): boolean => {
  const family = isIP(ip)
  return family !== 0 && !(family === 6 && lookup.ipVersion === 4)
}

/**
 * Open the database at `path` (`undefined`: none is set) for the config whose
 * forms named in `gatedForms` have a country rule, warning when those forms
 * are closed for want of it.
 */
export const makeCountryDatabase = (
  path: string | undefined,
  gatedForms: readonly string[],
  files: CountryFileReader = FILE_READER
): CountryDatabase => {
  const open = (at: string | undefined): Database => {
    if (at === undefined) return { kind: 'none' }
    const mtimeMs = files.modifiedAt(at)
    if (mtimeMs === undefined) return { kind: 'failed', path: at, mtimeMs }
    try {
      return { kind: 'open', path: at, mtimeMs, lookup: files.load(at) }
    } catch {
      return { kind: 'failed', path: at, mtimeMs }
    }
  }
  const warnWhenClosed = (database: Database): void => {
    if (database.kind === 'open' || gatedForms.length === 0) return
    logWarning(
      `[forms] ${closedCountryFormsWarning(database.kind === 'none' ? undefined : database.path, gatedForms)}`
    )
  }
  const state = { database: open(path), checkedAt: Date.now() }
  warnWhenClosed(state.database)

  /** Read the file again when its modification time moved since it was read. */
  const reloadWhenChanged = (): void => {
    const { database } = state
    if (database.kind === 'none' || Date.now() - state.checkedAt < RECHECK_MS) return
    state.checkedAt = Date.now()
    if (files.modifiedAt(database.path) === database.mtimeMs) return
    state.database = open(database.path)
    warnWhenClosed(state.database)
  }

  return {
    read: (address) => {
      reloadWhenChanged()
      const { database } = state
      if (database.kind !== 'open') return { kind: 'unavailable' }
      const ip = unmapped(address)
      if (!placeable(ip, database.lookup)) return { kind: 'unavailable' }
      try {
        const record = database.lookup.get(ip)
        const country = record?.country?.iso_code ?? record?.registered_country?.iso_code
        return { kind: 'read', country }
      } catch {
        // A lookup that fails places the address nowhere the gate can judge.
        return { kind: 'unavailable' }
      }
    },
  }
}

/** The database `GEOIP_DATABASE` names, for a config whose forms named in `gatedForms` have a country rule. */
export const openCountryDatabase = (gatedForms: readonly string[]): CountryDatabase =>
  makeCountryDatabase(readGeoipDatabasePath(process.env), gatedForms)
