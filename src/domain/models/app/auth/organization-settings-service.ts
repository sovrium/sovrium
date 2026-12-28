/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What an owner's settings of her organisation are drawn from. */
export interface OrganizationSettings {
  readonly organization: { readonly id: string; readonly name: string }
  /** How many people belong to it: who loses access when it closes. */
  readonly people: number
}

/** The same with the app's name, which keeps its data once it is closed. */
export interface SettingsFacts extends OrganizationSettings {
  readonly appName: string
}

/** The most characters its name may have, as the address that renames it takes them. */
export const ORGANIZATION_NAME_MAX = 100

/** Why a name is not one an organisation may be given; `undefined` for one it may. */
export const organizationNameRefusal = (name: string): 'empty' | 'tooLong' | undefined => {
  const { length } = name.trim()
  if (length === 0) return 'empty'
  return length > ORGANIZATION_NAME_MAX ? 'tooLong' : undefined
}
