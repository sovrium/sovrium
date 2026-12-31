/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ASSIGNED_COUNTRY_CODES, expiryInstant } from './form-access-gate-service'

/**
 * The rules a form's country gate and role expiry must keep, checked when the
 * config is read, each refusal naming the form:
 *
 * - `access.countries` writes `block` or `allow`, exactly one, and every code
 *   it names is an assigned ISO 3166-1 alpha-2 code (`UK` and `EU` are not);
 * - `access.expires` needs `require` to be a list of roles, names only roles
 *   of that list, each once, and each `on` names a real day or instant.
 *
 * The shapes (capital letters, list lengths, the date's pattern) are the
 * schema's; these are the rules it cannot express.
 */

interface GatedForm {
  readonly name: string
  readonly access?:
    | {
        readonly require?: unknown
        readonly countries?: {
          readonly block?: readonly string[] | undefined
          readonly allow?: readonly string[] | undefined
        }
        readonly expires?: readonly { readonly role: string; readonly on: string }[]
      }
    | undefined
}

const countryRefusals = (form: GatedForm): readonly string[] => {
  const countries = form.access?.countries
  if (countries === undefined) return []
  const { block, allow } = countries
  if (block !== undefined && allow !== undefined) {
    return [
      `Form "${form.name}": access.countries takes block or allow, not both; write the one list that says who is admitted`,
    ]
  }
  if (block === undefined && allow === undefined) {
    return [`Form "${form.name}": access.countries needs a block or an allow list`]
  }
  const listName = block === undefined ? 'allow' : 'block'
  return (block ?? allow ?? [])
    .filter((code) => !ASSIGNED_COUNTRY_CODES.has(code))
    .map(
      (code) =>
        `Form "${form.name}": access.countries.${listName} names "${code}", which is not an assigned ISO 3166-1 alpha-2 country code`
    )
}

const expiryRefusals = (form: GatedForm): readonly string[] => {
  const expires = form.access?.expires
  if (expires === undefined) return []
  const require = form.access?.require
  if (!Array.isArray(require)) {
    return [
      `Form "${form.name}": access.expires ends a role's access, so access.require must be a list of roles`,
    ]
  }
  const roles = require as readonly unknown[]
  return expires.flatMap((entry, index) => {
    if (!roles.includes(entry.role)) {
      return [
        `Form "${form.name}": access.expires names the role "${entry.role}", which access.require does not list`,
      ]
    }
    if (expires.findIndex((other) => other.role === entry.role) !== index) {
      return [`Form "${form.name}": access.expires names the role "${entry.role}" twice`]
    }
    return Number.isNaN(expiryInstant(entry.on))
      ? [
          `Form "${form.name}": access.expires gives the role "${entry.role}" the date "${entry.on}", which names no day; write it as 2026-12-31`,
        ]
      : []
  })
}

/**
 * Every refusal of a form's country gate or role expiry, in form order; empty
 * when every form keeps the rules.
 */
export const validateFormAccessGates = (app: {
  readonly forms?: readonly GatedForm[] | undefined
}): readonly string[] =>
  (app.forms ?? []).flatMap((form) => [...countryRefusals(form), ...expiryRefusals(form)])
