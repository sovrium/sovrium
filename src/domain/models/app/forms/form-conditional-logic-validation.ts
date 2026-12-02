/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Compound condition shape read by the checks below. Mirrors
 * `VisibleWhenCondition` from `./visible-when.ts` but kept structural to
 * avoid the schema-import cost in this file.
 */
export type ConditionRuleShape =
  | {
      readonly field: string
      readonly operator: string
      readonly value?: unknown
    }
  | { readonly and: ReadonlyArray<ConditionRuleShape> }
  | { readonly or: ReadonlyArray<ConditionRuleShape> }

interface ConditionalFieldShape {
  readonly kind:
    | 'table-field'
    | 'standalone'
    | 'calculation'
    | 'section'
    | 'signature'
    | 'repeat'
    | 'appointment'
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly visibleWhen?: ConditionRuleShape
  readonly requiredWhen?: ConditionRuleShape
  readonly enabledWhen?: ConditionRuleShape
}

interface ConditionalFormShape {
  readonly name: string
  readonly submitTo: { readonly table?: string }
  readonly fields?: ReadonlyArray<ConditionalFieldShape>
}

interface ConditionalTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string }>
}

/**
 * Conditional-logic cross-validation.
 *
 * Walks every `visibleWhen` / `requiredWhen` rule on every field of every
 * form. Two checks per simple sub-rule:
 *   - referenced `field` must exist in the same form (matched against the
 *     field's submitter-facing identifier — `column` for table-bound,
 *     `name` for standalone / signature / calculation).
 *   - `operator` must be compatible with the referenced field's column
 *     type when the form is bound to a table; ordered operators
 *     (`gt`/`gte`/`lt`/`lte`) require a numeric or date column.
 */

const NUMERIC_DATE_TABLE_TYPES = new Set([
  'number',
  'currency',
  'rating',
  'date',
  'datetime',
  'time',
  'duration',
])

const NUMERIC_DATE_STANDALONE_INPUTS = new Set([
  'number',
  'date',
  'datetime',
  'rating',
  'time',
  'duration',
])

/**
 * Resolve the submitter-facing identifier of a field. Mirrors the helper
 * inside `submit-form.ts` but kept inline here to avoid an application-
 * layer import from the domain layer.
 */
export const fieldSubmitIdentifier = (
  field: Readonly<ConditionalFieldShape>
): string | undefined => {
  if (field.kind === 'table-field') return field.column
  if (field.kind === 'section') return undefined
  // A standalone question, a signature, a calculation and a repeating group answer under their name.
  return field.name
}

/**
 * Walk a (possibly compound) condition and yield every simple sub-rule.
 * Implemented as a flat reduction so callers can feed each leaf rule to
 * the validators below without re-implementing the recursion.
 */
const collectSimpleRules = (
  condition: Readonly<ConditionRuleShape>
): ReadonlyArray<{
  readonly field: string
  readonly operator: string
  readonly value?: unknown
}> => {
  if ('or' in condition) {
    return condition.or.reduce<
      ReadonlyArray<{ readonly field: string; readonly operator: string; readonly value?: unknown }>
    >((acc, child) => [...acc, ...collectSimpleRules(child)], [])
  }
  if ('and' in condition) {
    return condition.and.reduce<
      ReadonlyArray<{ readonly field: string; readonly operator: string; readonly value?: unknown }>
    >((acc, child) => [...acc, ...collectSimpleRules(child)], [])
  }
  return [condition]
}

/**
 * Resolve a table-bound field's column type via lookup against the bound
 * table. Pulled out of `resolveFieldType` so the parent stays under the
 * project's cyclomatic-complexity cap.
 */
const resolveTableBoundType = (
  form: Readonly<ConditionalFormShape>,
  refField: Readonly<ConditionalFieldShape>,
  tables: ReadonlyArray<ConditionalTableShape>
): string | undefined => {
  if (form.submitTo.table === undefined) return undefined
  const table = tables.find((candidate) => candidate.name === form.submitTo.table)
  if (table === undefined) return undefined
  const column = (
    table.fields as ReadonlyArray<{ readonly name: string; readonly type?: string }> | undefined
  )?.find((c) => c.name === refField.column)
  return column?.type
}

/**
 * Resolve the column / standalone "type" string for a field reference
 * inside a form. Returns `undefined` when the field is not declared on
 * the form OR when the form is not bound to a table (table-bound fields
 * inherit their type from the bound column).
 */
const resolveFieldType = (
  form: Readonly<ConditionalFormShape>,
  fieldRef: string,
  tables: ReadonlyArray<ConditionalTableShape>
): { readonly kind: 'table-field' | 'standalone'; readonly type: string } | undefined => {
  const refField = (form.fields ?? []).find(
    (candidate) => fieldSubmitIdentifier(candidate) === fieldRef
  )
  if (refField === undefined) return undefined
  if (refField.kind === 'table-field') {
    const type = resolveTableBoundType(form, refField, tables)
    if (type === undefined) return undefined
    return { kind: 'table-field', type }
  }
  if (refField.kind === 'standalone' && refField.inputType !== undefined) {
    return { kind: 'standalone', type: refField.inputType }
  }
  return undefined
}

const ORDERED_OPERATORS = new Set(['gt', 'gte', 'lt', 'lte'])

/**
 * Every conditional rule must reference a field that exists
 * on the same form.
 */
export const validateConditionalFieldReferences = (
  forms: ReadonlyArray<ConditionalFormShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    const declaredIdentifiers = new Set(
      fields.map((f) => fieldSubmitIdentifier(f)).filter((id): id is string => id !== undefined)
    )
    return fields.reduce<string | undefined>((fieldAcc, field, fieldIndex) => {
      if (fieldAcc !== undefined) return fieldAcc
      const conditions: ReadonlyArray<readonly [string, ConditionRuleShape | undefined]> = [
        ['visibleWhen', field.visibleWhen],
        ['requiredWhen', field.requiredWhen],
        ['enabledWhen', field.enabledWhen],
      ]
      const self = fieldSubmitIdentifier(field)
      return conditions.reduce<string | undefined>((condAcc, [propName, rule]) => {
        if (condAcc !== undefined) return condAcc
        if (rule === undefined) return undefined
        const simpleRules = collectSimpleRules(rule)
        const where = `forms[${formIndex}] '${form.name}' fields[${fieldIndex}] '${self ?? field.kind}'`
        // A field is open on the other answers: its own is sent only while it is.
        if (propName === 'enabledWhen' && simpleRules.some((r) => r.field === self)) {
          return `${where}: enabledWhen reads '${self}', the field itself`
        }
        const missing = simpleRules.find((r) => !declaredIdentifiers.has(r.field))
        if (missing === undefined) return undefined
        return `${where}: ${propName} references unknown field '${missing.field}'`
      }, undefined)
    }, undefined)
  }, undefined)

/**
 * Ordered operators (`gt`/`gte`/`lt`/`lte`) require a numeric
 * or date field. Run after a forms spec so reference validity is already
 * established for any leaf rule we inspect here.
 */
export const validateConditionalOperatorTypes = (
  forms: ReadonlyArray<ConditionalFormShape>,
  tables: ReadonlyArray<ConditionalTableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    return fields.reduce<string | undefined>((fieldAcc, field, fieldIndex) => {
      if (fieldAcc !== undefined) return fieldAcc
      const conditions: ReadonlyArray<readonly [string, ConditionRuleShape | undefined]> = [
        ['visibleWhen', field.visibleWhen],
        ['requiredWhen', field.requiredWhen],
        ['enabledWhen', field.enabledWhen],
      ]
      return conditions.reduce<string | undefined>((condAcc, [propName, rule]) => {
        if (condAcc !== undefined) return condAcc
        if (rule === undefined) return undefined
        const simpleRules = collectSimpleRules(rule)
        const offending = simpleRules.find((r) => {
          if (!ORDERED_OPERATORS.has(r.operator)) return false
          const resolved = resolveFieldType(form, r.field, tables)
          if (resolved === undefined) return false
          if (resolved.kind === 'table-field') return !NUMERIC_DATE_TABLE_TYPES.has(resolved.type)
          return !NUMERIC_DATE_STANDALONE_INPUTS.has(resolved.type)
        })
        if (offending === undefined) return undefined
        const resolved = resolveFieldType(form, offending.field, tables)
        const typeLabel = resolved?.type ?? 'unknown'
        return `forms[${formIndex}] '${form.name}' fields[${fieldIndex}]: ${propName} uses operator '${offending.operator}' on field '${offending.field}' of type '${typeLabel}' — ${offending.operator} requires a numeric or date field`
      }, undefined)
    }, undefined)
  }, undefined)
