/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parsePositiveIntEnv } from './positive-int-env'

/**
 * `AUTH_ORGANIZATIONS_PER_PERSON` — how many customer organisations one person
 * may belong to, in an app declaring `auth.organizations`. Unset: no limit.
 *
 * An operator's setting, not the app's: it bounds what one account can create
 * on this instance. A value that is not a whole number above zero refuses the
 * boot, so an operator who meant a limit never runs without one.
 */

/** The variable's name. */
export const ORGANIZATIONS_PER_PERSON_VAR = 'AUTH_ORGANIZATIONS_PER_PERSON'

/**
 * Resolve the variable for the boot gate: `undefined` when unset or blank.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   above zero.
 */
export const parseOrganizationsPerPerson = (
  env: Readonly<Record<string, string | undefined>>
): number | undefined => {
  const raw = env[ORGANIZATIONS_PER_PERSON_VAR]
  if (raw === undefined || raw.trim() === '') return undefined
  const value = parsePositiveIntEnv(raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${ORGANIZATIONS_PER_PERSON_VAR} must be a whole number of organisations above zero; "${raw.trim()}" is not one.`
    )
  }
  return value
}
