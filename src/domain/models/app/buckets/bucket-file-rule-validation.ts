/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusals a table row rule earns from the app around it, applied to a
 * bucket's file conditions, which are written in the same language. Each
 * names a value a file condition can never use as its author meant, so the
 * condition would narrow with no word said; `sovrium validate` and the boot
 * refuse it, on an app with `auth` or without:
 *
 * - an exempt role the app does not declare (it exempts nobody);
 * - an attribute `auth.attributes` does not declare (it is never set);
 * - the active scope (`$currentUser.activeAssignment`), which no file
 *   condition resolves;
 * - the assignments of a table the app does not declare;
 * - `eq` or `neq` against the assignments of a table, which hold a list;
 * - any `$currentUser` value on an app with no `auth` block, where nobody is
 *   ever signed in.
 *
 * A `$currentUser` value in a spelling the engine does not resolve is the
 * table rules' collector's (`collectCurrentUserReferenceProblems`), which
 * reads bucket file conditions as positions of its own.
 */

import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import { attributeNamesOfRule } from '@/domain/models/app/tables/row-level-evaluator-service'
import { currentUserPathOf } from '@/domain/models/app/tables/row-rule-types-validation'
import type { BucketFileRules } from './permissions'

interface FileRulesCheckedApp {
  readonly auth?:
    | {
        readonly roles?: ReadonlyArray<{ readonly name: string }> | undefined
        readonly attributes?: ReadonlyArray<{ readonly name: string }> | undefined
      }
    | undefined
  readonly tables?: ReadonlyArray<{ readonly name: string }> | undefined
  readonly buckets?:
    | ReadonlyArray<{
        readonly name: string
        readonly permissions?: { readonly fileRules?: BucketFileRules | undefined } | undefined
      }>
    | undefined
}

const ACTIONS = ['upload', 'download', 'delete'] as const

/** One comparison of a condition: the field, the operator and each value it compares with. */
interface Leaf {
  readonly field: string
  readonly operator: string
  readonly values: readonly unknown[]
}

/** Every comparison under a condition, at any depth of its `and`/`or` groups. */
const leavesOf = (node: unknown): readonly Leaf[] => {
  if (typeof node !== 'object' || node === null) return []
  const record = node as Readonly<Record<string, unknown>>
  if (Array.isArray(record['conditions'])) return record['conditions'].flatMap(leavesOf)
  if (typeof record['field'] !== 'string' || typeof record['operator'] !== 'string') return []
  const { field, operator, value } = record
  return [{ field, operator, values: [value].flat() }]
}

/** The refusal one compared value earns, or `undefined`. */
const valueProblem = (
  leaf: Leaf,
  value: unknown,
  scope: {
    readonly where: string
    readonly app: FileRulesCheckedApp
    readonly tables: ReadonlySet<string>
  }
): string | undefined => {
  const path = currentUserPathOf(value)
  if (path === undefined) return undefined
  const { where, app } = scope
  if (app.auth === undefined) {
    return `${where} names $currentUser, but the app has no auth block, so nobody is ever signed in and the condition admits no file — add auth, or compare with a literal value.`
  }
  if (path.kind === 'activeAssignment') {
    return `${where} names $currentUser.activeAssignment, which no file condition resolves — use $currentUser.assignments.<table> to compare with the records the person is assigned to.`
  }
  if (path.kind !== 'assignment') return undefined
  const named = `$currentUser.assignments.${path.tableSlug}${path.role === undefined ? '' : `.${path.role}`}`
  if (!scope.tables.has(path.tableSlug)) {
    return `${where} reads ${named}, but the app declares no table "${path.tableSlug}" — name a table the app declares.`
  }
  if (leaf.operator === 'eq' || leaf.operator === 'neq') {
    return `${where} compares ${leaf.field} with ${leaf.operator} against ${named}, which holds a list of record ids — use in.`
  }
  return undefined
}

/** The first refusal a bucket's file conditions earn from the app, or `undefined`. */
export const validateBucketFileRuleReferences = (app: FileRulesCheckedApp): string | undefined => {
  const roles = new Set<string>([...BUILT_IN_ROLES, ...(app.auth?.roles ?? []).map((r) => r.name)])
  const attributes = new Set((app.auth?.attributes ?? []).map((attribute) => attribute.name))
  const tables = new Set((app.tables ?? []).map((table) => table.name))
  return (app.buckets ?? [])
    .flatMap((bucket) =>
      ACTIONS.flatMap((action) => {
        const rule = bucket.permissions?.fileRules?.[action]
        if (rule === undefined) return []
        const where = `Bucket "${bucket.name}": fileRules.${action}`
        const values = leavesOf(rule.when).flatMap((leaf) =>
          leaf.values.flatMap((value) => {
            const problem = valueProblem(leaf, value, { where, app, tables })
            return problem === undefined ? [] : [problem]
          })
        )
        const exempt = (rule.exemptRoles ?? [])
          .filter((role) => !roles.has(role))
          .map(
            (role) =>
              `${where}.exemptRoles names "${role}", a role the app does not declare (declared: ${[...roles].join(', ')}) — an undeclared role exempts nobody.`
          )
        const unset = attributeNamesOfRule(rule.when)
          .filter((name) => !attributes.has(name))
          .map(
            (name) =>
              `${where} reads $currentUser.attributes.${name}, an attribute auth.attributes does not declare — declare it, or read one that is declared.`
          )
        return [...values, ...exempt, ...unset]
      })
    )
    .find((message) => message !== undefined)
}
