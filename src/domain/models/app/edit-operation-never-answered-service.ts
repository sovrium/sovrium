/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a condition asking for "no" leaves out, said in the answer.
 *
 * A yes-or-no detail with no default holds nothing until someone answers it,
 * and a record where nobody did is neither a yes nor a no: it is not found.
 * The person who asked for "no" would expect it there, so the answer names it.
 * A detail that starts at yes or no is always answered: nothing to say. Pure.
 */

import { resolveEntity, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import { resolveConditions } from './edit-operation-condition-service'
import { CHECKBOX_FIELD_TYPES } from './tables/checkbox-literal-service'
import type { EditPlan, OwnerRead, PlanInput } from './edit-operation-plan-service'
import type { Condition, EditOperationDefinition } from '@/domain/models/api/config'

/** The arguments of an operation that selects records, once decoded. */
interface Selecting {
  readonly entity?: string
  readonly if?: readonly Condition[]
}

/** The details `conditions` ask to be "no" that a record may never have had answered. */
const mayBeUnanswered = (
  entity: EntityPart,
  conditions: readonly Condition[]
): readonly FieldPart[] => {
  const resolved = resolveConditions(entity, conditions)
  if (!Array.isArray(resolved)) return []
  return resolved.flatMap(({ field, value }) =>
    value === false &&
    CHECKBOX_FIELD_TYPES.has(field.type) &&
    typeof field.raw['default'] !== 'boolean'
      ? [field]
      : []
  )
}

/**
 * `plan` with one more sentence when the `if` of its call asks for a "no" some
 * records never had: they are not in the page or the figure, and an automation
 * does not act on them.
 */
export const sayingNeverAnswered = (
  plan: EditPlan,
  input: PlanInput,
  operation: EditOperationDefinition['name'],
  args: unknown
): EditPlan => {
  const { parts } = input
  if (plan.kind === 'owner')
    return {
      ...plan,
      then: (owner: OwnerRead) => sayingNeverAnswered(plan.then(owner), input, operation, args),
    }
  const { entity: said, if: conditions } = args as Selecting
  if (plan.kind !== 'write' || said === undefined || conditions === undefined) return plan
  const found = resolveEntity(parts, said)
  if (!('entity' in found)) return plan
  const { entity } = found
  const names = [...new Set(mayBeUnanswered(entity, conditions).map(({ display }) => display))]
  if (names.length === 0) return plan
  const never = `where nobody ever answered ${names.join(' or ')}`
  const left =
    operation === 'add_automation'
      ? `It does not act on ${entity.display.toLowerCase()} ${never}.`
      : `${entity.display} ${never} are not in it.`
  return { ...plan, summary: `${plan.summary} ${left}` }
}
