/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Whom the rules judge a write as: her role, read against `exemptRoles`, and her groups. */
export interface RulesWriter {
  readonly role: string
  readonly groups: readonly string[]
}

/**
 * The writer a write road hands the rules: the one named for them alone (an
 * automation's step, whose write is otherwise judged as no person's), else the
 * caller's own role and groups.
 */
export const judgedWriterOf = (input: {
  readonly rulesWriter?: RulesWriter | undefined
  readonly userRole?: string | undefined
  readonly userGroups?: readonly string[] | undefined
}): { readonly userRole?: string; readonly userGroups?: readonly string[] } => {
  const role = input.rulesWriter?.role ?? input.userRole
  const groups = input.rulesWriter?.groups ?? input.userGroups
  return {
    ...(role === undefined ? {} : { userRole: role }),
    ...(groups === undefined ? {} : { userGroups: groups }),
  }
}
