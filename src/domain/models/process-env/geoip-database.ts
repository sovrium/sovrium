/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GEOIP_DATABASE` — the path of the operator's country database, a file in
 * the MaxMind format (GeoLite2 Country, GeoIP2 Country, or any file of that
 * shape). A form's `access.countries` reads the visitor's country from it.
 *
 * An operator input, so it lives in the environment beside
 * `TRUSTED_PROXY_HOPS`, which decides whose address is looked up. Unset or
 * blank means no database: every form with a country rule is then closed,
 * since a block list that silently stopped blocking would be a gate failing
 * open.
 *
 * Pure: the environment is a parameter.
 */

/** The variable's name, so a caller can quote it without spelling it again. */
export const GEOIP_DATABASE_VAR = 'GEOIP_DATABASE'

/** The database's path, or `undefined` when the variable is unset or blank. */
export const readGeoipDatabasePath = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = env[GEOIP_DATABASE_VAR]?.trim() ?? ''
  return raw === '' ? undefined : raw
}

/**
 * The warning a server prints while forms with a country rule cannot read a
 * database: it names the variable and the forms, never an address.
 */
export const closedCountryFormsWarning = (
  path: string | undefined,
  forms: readonly string[]
): string =>
  `${GEOIP_DATABASE_VAR} ${path === undefined ? 'is not set' : 'names a file that cannot be read as a country database'}, so every form with a country rule answers every visitor as an unknown form: ${forms.join(', ')}. Set ${GEOIP_DATABASE_VAR} to the path of a MaxMind-format country database.`
