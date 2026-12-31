/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The roles a row-level rule does not narrow (`rowLevelPermissions.<op>.exemptRoles`).
 *
 * Every door that applies a row rule reads the operation's `when` and judges
 * it with the two evaluators of `row-level-evaluator-service.ts` (one in SQL,
 * one in memory). So the exemption lives IN the rule those doors read: when the
 * server loads an app, {@link withRowRuleExemptions} wraps each `when` that
 * has `exemptRoles` in a one-branch group carrying the roles under a symbol,
 * and both evaluators answer "every row" for a reader holding one of them
 * ({@link exemptsFromRowRule}). A door that applies the rule applies the
 * exemption identically; a door that does not apply the rule never sees it.
 *
 * Who is exempt: a signed-in reader whose ACCOUNT role is listed. A signed-out
 * visitor holds no role and is never exempt; an account with no role, or a role
 * the app does not declare, matches no entry (validation refuses an undeclared
 * entry), so a missing role grants nothing. The role is read from the context a
 * door resolves per request, so a demotion applies from the next request. The
 * table's permissions are untouched: the exemption lifts the row condition only.
 *
 * The roles are carried under a symbol so they never reach a serialised
 * configuration: a copy that drops them is narrowed, never widened.
 */

import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import type { RowLevelPermissions, RowLevelWhen } from './permissions'

/** Where a wrapped rule carries its exempt roles. */
const EXEMPT_ROLES: unique symbol = Symbol.for('sovrium.rowRuleExemptRoles')

type ExemptCarrier = { readonly [EXEMPT_ROLES]?: readonly string[] }

const OPERATIONS = ['read', 'write', 'create', 'delete'] as const

/** One operation's rule with its `when` wrapped, when it names exempt roles. */
const wrapOperation = <
  R extends { readonly when: RowLevelWhen; readonly exemptRoles?: readonly string[] },
>(
  rule: R | undefined
): R | undefined => {
  if (rule?.exemptRoles === undefined || rule.exemptRoles.length === 0) return rule
  // Already carried: an app derived twice is wrapped once.
  if ((rule.when as ExemptCarrier)[EXEMPT_ROLES] !== undefined) return rule
  const when = { logic: 'or' as const, conditions: [rule.when], [EXEMPT_ROLES]: rule.exemptRoles }
  return { ...rule, when }
}

/**
 * Row rules with each exempting operation wrapped, so both evaluators honour
 * its `exemptRoles` ({@link withRowRuleExemptions}). A bucket's file
 * conditions are carried the same way, being written in the same language.
 */
export const carryExemptRoles = (rlp: RowLevelPermissions): RowLevelPermissions =>
  Object.fromEntries(
    Object.entries(rlp).map(([operation, rule]) =>
      (OPERATIONS as readonly string[]).includes(operation)
        ? [operation, wrapOperation(rule as Parameters<typeof wrapOperation>[0])]
        : [operation, rule]
    )
  ) as RowLevelPermissions

/** Whether a table declares an exemption on any operation. */
const declaresExemption = (rlp: RowLevelPermissions | undefined): boolean =>
  OPERATIONS.some((operation) => (rlp?.[operation]?.exemptRoles?.length ?? 0) > 0)

/**
 * The app as the server runs it: each row rule naming `exemptRoles` wrapped so
 * both evaluators honour the exemption. An app with none is returned as is.
 */
export const withRowRuleExemptions = <
  A extends {
    readonly tables?:
      ReadonlyArray<{ readonly rowLevelPermissions?: RowLevelPermissions | undefined }> | undefined
  },
>(
  app: A
): A => {
  if (!(app.tables ?? []).some((table) => declaresExemption(table.rowLevelPermissions))) return app
  return {
    ...app,
    tables: (app.tables ?? []).map((table) =>
      declaresExemption(table.rowLevelPermissions)
        ? { ...table, rowLevelPermissions: carryExemptRoles(table.rowLevelPermissions!) }
        : table
    ),
  }
}

/**
 * Whether the reader is exempt from this rule: it was wrapped with exempt roles
 * and she is signed in under one of them.
 */
export const exemptsFromRowRule = (
  when: RowLevelWhen,
  reader: {
    readonly role: string
    readonly userId?: string | undefined
    readonly signedOut?: boolean | undefined
  }
): boolean => {
  // A visitor is never exempt, whatever placeholder role her request carries.
  if (reader.signedOut === true || reader.userId === GUEST_USER_ID) return false
  if (reader.role === SIGNED_OUT_VISITOR_ROLE) return false
  const roles = (when as ExemptCarrier)[EXEMPT_ROLES]
  return roles !== undefined && roles.includes(reader.role)
}
