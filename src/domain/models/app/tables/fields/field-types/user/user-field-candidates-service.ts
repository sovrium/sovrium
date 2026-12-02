/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { accountIdsOf } from '@/domain/models/app/tables/user-list-field-service'

/**
 * Who a `user` field may name (`candidates: { roles }`), read off a declared
 * field, and which of the accounts a write names are NEW to the record — the
 * only ones the rule judges. A value already stored stays, whoever it names:
 * the rule constrains the next write, it never rewrites what is held.
 */

/** The structural shape these readers take off a declared field. */
interface LooseField {
  readonly name: string
  readonly type?: string
  readonly allowMultiple?: unknown
  readonly candidates?: unknown
}

/** A `user` field that names who it may hold. */
export interface CandidateField {
  readonly name: string
  /** The roles whose accounts the field may name; never empty. */
  readonly roles: readonly string[]
}

/** The roles `field` limits itself to, or `undefined` when it names none (or is no `user` field). */
export const candidateRolesOf = (
  field: Readonly<LooseField> | undefined
): readonly string[] | undefined => {
  if (field === undefined || field.type !== 'user') return undefined
  const { candidates } = field
  if (typeof candidates !== 'object' || candidates === null) return undefined
  const { roles } = candidates as { readonly roles?: unknown }
  if (!Array.isArray(roles)) return undefined
  const named = roles.filter((role): role is string => typeof role === 'string' && role !== '')
  return named.length === 0 ? undefined : [...new Set(named)]
}

/** The `user` fields of `fields` that name who they may hold. */
export const candidateFieldsOf = (
  fields: readonly Readonly<LooseField>[] | undefined
): readonly CandidateField[] =>
  (fields ?? []).flatMap((field) => {
    const roles = candidateRolesOf(field)
    return roles === undefined ? [] : [{ name: field.name, roles }]
  })

/**
 * The accounts `written` names that `held` does not: what a write newly puts
 * in the field. One account or a list alike; a blank names no one, and a held
 * value of either shape counts.
 */
export const newlyNamedAccounts = (written: unknown, held: unknown): readonly string[] => {
  const kept = new Set(accountIdsOf(held))
  return accountIdsOf(written).filter((id) => !kept.has(id))
}

/**
 * Whether an account standing as `standing` may be newly named by a field
 * limited to `roles`: its stored role is listed and it may still act (not
 * banned). An account that does not exist has no standing, so it is not.
 */
export const isCandidateAccount = (
  roles: readonly string[],
  standing: { readonly role: string | undefined; readonly active: boolean } | undefined
): boolean =>
  standing !== undefined &&
  standing.active &&
  standing.role !== undefined &&
  roles.includes(standing.role)
