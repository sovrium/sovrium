/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Forms cross-validation
 *
 * Bundled into a single helper to keep the AppSchema `.pipe()` chain short
 * (TypeScript's deep-instantiation depth limit is hit when too many
 * `Schema.filter` calls stack on top of `Schema.Struct`).
 *
 * Each rule short-circuits with a string error message when violated;
 * returns `true` when all rules pass.
 */

import { claimedPagePaths, type DeclaredPagePath } from '@/domain/kernel/matching/localized-path'
import { validateTranslatedFormAddresses } from './form-address-validation'
import { validateFormAnswerRecalls } from './form-answer-recall-validation'
import { validateFormBusyTimes } from './form-appointment-busy-validation'
import { validateFormAppointments } from './form-appointment-validation'
import { validateFormAutocompleteHints } from './form-autocomplete-validation'
import { validateCalculationFormulas } from './form-calculation-validation'
import { validateFormClassifications } from './form-classification-validation'
import {
  fieldSubmitIdentifier,
  validateConditionalFieldReferences,
  validateConditionalOperatorTypes,
  type ConditionRuleShape,
} from './form-conditional-logic-validation'
import { validateFormCreatePaths } from './form-create-path-validation'
import { validateFormDateRanges } from './form-date-range-validation'
import { validateFormEndings } from './form-endings-validation'
import { isReferenceDefaultValue } from './form-field-helpers'
import { validateFormFileCaptures } from './form-file-capture-validation'
import { validateFormLookupDefaults } from './form-lookup-default-validation'
import { validateFormMasks } from './form-mask-validation'
import { validateFormOptionConditions } from './form-option-condition-validation'
import { validateFormOptionSources } from './form-option-source-validation'
import { validateFormOptionSubsets } from './form-option-subset-validation'
import { validateFormPasswords } from './form-password-validation'
import { validateFormPictureChoices } from './form-picture-choice-validation'
import { validateFormPlaces } from './form-place-validation'
import { validateFormQuestionShapes } from './form-question-shape-validation'
import { validateFormQuestionWidths } from './form-question-width-validation'
import { validateFormRichTextColumns } from './form-rich-text-validation'
import { validateFormSettings } from './form-settings-validation'
import { validateFormSheetFields } from './form-sheet-field-validation'
import { validateFormShuffles } from './form-shuffle-validation'
import { validateFormTakenMessages } from './form-taken-message-validation'

/**
 * Per-field shape used for cross-validation. The discriminated `kind`
 * preserves the runtime shape so we can lookup `column` / `name` without
 * paying the cost of importing FormFieldSchema's full type tree here.
 */
interface FormFieldShape {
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
  readonly formula?: string
  readonly defaultValue?: string | number | boolean | { readonly lookup: unknown }
  readonly hidden?: boolean
  readonly visibleWhen?: ConditionRuleShape
  readonly requiredWhen?: ConditionRuleShape
  readonly enabledWhen?: ConditionRuleShape
}

interface FormStepShape {
  readonly id: string
  readonly fields: ReadonlyArray<string>
  readonly visibleWhen?: ConditionRuleShape
  readonly goToWhen?: ReadonlyArray<{
    readonly when: ConditionRuleShape
    readonly goTo: string
  }>
}

interface FormShape {
  readonly id: number
  readonly name: string
  readonly path?: string
  readonly submitTo: {
    readonly table?: string
    readonly automation?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
  readonly fields?: ReadonlyArray<FormFieldShape>
  readonly layout?: 'single-page' | 'multi-step' | 'one-question'
  readonly steps?: ReadonlyArray<FormStepShape>
}

interface TableFieldShape {
  readonly name: string
}

interface TableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<TableFieldShape>
}

interface PageShape {
  readonly name: string
  readonly path: DeclaredPagePath
  /** A page's entries: components, and references, which carry no `type`. */
  readonly components?: ReadonlyArray<object>
}

interface AppForFormsValidation {
  readonly forms?: ReadonlyArray<FormShape>
  readonly pages?: ReadonlyArray<PageShape>
  readonly components?: ReadonlyArray<unknown>
  readonly tables?: ReadonlyArray<TableShape>
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly triggers?: ReadonlyArray<unknown>
  }>
  readonly languages?: Parameters<typeof validateTranslatedFormAddresses>[0]['languages']
  readonly env?: ReadonlyArray<{ readonly key: string }>
}

/**
 * Find the first duplicate value in an array using a key extractor.
 * Returns [priorIndex, currentIndex, key] when a duplicate is found, or undefined.
 *
 * Uses a single reduce pass with an accumulator carrying the seen-map and an
 * optional duplicate hit. Once a duplicate is found, subsequent iterations
 * are no-ops (preserves first-duplicate semantics without early-exit loops).
 */
const findFirstDuplicate = <T, K>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => K
): readonly [number, number, K] | undefined => {
  type Acc = {
    readonly seen: ReadonlyMap<K, number>
    readonly hit: readonly [number, number, K] | undefined
  }
  const init: Acc = { seen: new Map<K, number>(), hit: undefined }
  return items.reduce<Acc>((acc, item, index) => {
    if (acc.hit !== undefined) return acc
    const key = keyOf(item)
    const prior = acc.seen.get(key)
    if (prior !== undefined) {
      return { seen: acc.seen, hit: [prior, index, key] }
    }
    // Build the next seen-map immutably: create a new Map from concatenated
    // entries so no mutation method (.set) is invoked on a Map reference.
    const nextSeen: ReadonlyMap<K, number> = new Map<K, number>([...acc.seen, [key, index]])
    return { seen: nextSeen, hit: undefined }
  }, init).hit
}

/**
 * Validate name uniqueness across forms[].
 */
const validateNameUniqueness = (forms: ReadonlyArray<FormShape>): string | undefined => {
  if (forms.length < 2) return undefined
  const dup = findFirstDuplicate(forms, (f) => f.name)
  if (dup === undefined) return undefined
  const [prior, index, name] = dup
  return `forms[].name '${name}' is duplicated at forms[${prior}] and forms[${index}]`
}

/**
 * Validate id uniqueness across forms[].
 */
const validateIdUniqueness = (forms: ReadonlyArray<FormShape>): string | undefined => {
  if (forms.length < 2) return undefined
  const dup = findFirstDuplicate(forms, (f) => f.id)
  if (dup === undefined) return undefined
  const [prior, index, id] = dup
  return `forms[].id ${id} is duplicated at forms[${prior}] (name '${forms[prior]?.name}') and forms[${index}] (name '${forms[index]?.name}')`
}

/**
 * Validate path uniqueness across forms[] and across pages[].
 */
const validatePathUniqueness = (
  forms: ReadonlyArray<FormShape>,
  pages: ReadonlyArray<PageShape>
): string | undefined => {
  // First: detect duplicate paths within forms[] (skip undefined paths).
  // findFirstDuplicate compares keys with Map equality; mark forms with
  // undefined paths using a unique symbol so they never collide.
  const dup = findFirstDuplicate(forms, (f): string | symbol => f.path ?? Symbol('no-path'))
  if (dup !== undefined) {
    const [prior, index, key] = dup
    if (typeof key === 'string') {
      return `forms[].path '${key}' is duplicated at forms[${prior}] (name '${forms[prior]?.name}') and forms[${index}] (name '${forms[index]?.name}')`
    }
  }

  // Then: detect form-vs-page path collisions. Page paths have already been
  // validated for uniqueness at the page level by AppSchema; only form-vs-page
  // collisions need checking here.
  return claimedPagePaths(pages).reduce<string | undefined>((acc, claim) => {
    if (acc !== undefined) return acc
    const formIndex = forms.findIndex((f) => f.path === claim.path)
    if (formIndex >= 0) {
      const form = forms[formIndex]
      return `Path collision: forms[${formIndex}] (name '${form?.name}') and pages[${claim.index}] (name '${claim.page.name}') both claim path '${claim.path}'`
    }
    return undefined
  }, undefined)
}

/**
 * Validate submitTo.table cross-references.
 */
const validateSubmitToTable = (
  forms: ReadonlyArray<FormShape>,
  tableNames: ReadonlySet<string>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, index) => {
    if (acc !== undefined) return acc
    const target = form.submitTo.table
    if (target !== undefined && !tableNames.has(target)) {
      return `forms[${index}] '${form.name}': submitTo.table '${target}' does not match any tables[].name`
    }
    return undefined
  }, undefined)

/**
 * Validate submitTo.automation cross-references.
 */
const validateSubmitToAutomation = (
  forms: ReadonlyArray<FormShape>,
  automationNames: ReadonlySet<string>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, index) => {
    if (acc !== undefined) return acc
    const target = form.submitTo.automation
    if (target !== undefined && !automationNames.has(target)) {
      return `forms[${index}] '${form.name}': submitTo.automation '${target}' does not match any automations[].name`
    }
    return undefined
  }, undefined)

interface FormComponentLocator {
  readonly pageIndex: number
  readonly page: PageShape
  readonly componentIndex: number
  readonly component: object
}

/**
 * Build a "mutually exclusive with inline X, Y" suffix listing whichever of
 * dataSource/fields are present on the component.
 */
const inlineConflictsSuffix = (
  component: Readonly<Record<string, unknown>>
): string | undefined => {
  const conflicts = ['dataSource', 'fields'].filter((key) => component[key] !== undefined)
  return conflicts.length === 0 ? undefined : conflicts.join(', ')
}

/**
 * Validate a single form component on a page.
 */
const validateFormComponent = (
  locator: FormComponentLocator,
  formNames: ReadonlySet<string>
): string | undefined => {
  const { pageIndex, page, componentIndex } = locator
  const component = locator.component as Readonly<Record<string, unknown>>
  if (component['type'] !== 'form') return undefined
  const { formRef } = component
  if (typeof formRef !== 'string') return undefined
  if (!formNames.has(formRef)) {
    return `pages[${pageIndex}] '${page.name}' components[${componentIndex}]: formRef '${formRef}' does not match any forms[].name`
  }
  const conflicts = inlineConflictsSuffix(component)
  if (conflicts === undefined) return undefined
  return `pages[${pageIndex}] '${page.name}' components[${componentIndex}]: formRef '${formRef}' is mutually exclusive with inline ${conflicts}`
}

/**
 * Validate page form components: `formRef` must reference an existing form,
 * AND `formRef` is mutually exclusive with the inline `dataSource`/`fields`
 * definition.
 */
const validatePageFormRefs = (
  pages: ReadonlyArray<PageShape>,
  formNames: ReadonlySet<string>
): string | undefined =>
  pages.reduce<string | undefined>((pageAcc, page, pageIndex) => {
    if (pageAcc !== undefined) return pageAcc
    if (!page.components) return undefined
    return page.components.reduce<string | undefined>((compAcc, component, componentIndex) => {
      if (compAcc !== undefined) return compAcc
      return validateFormComponent({ pageIndex, page, componentIndex, component }, formNames)
    }, undefined)
  }, undefined)

/**
 * Extract the submitter-facing identifier from a form field. Returns
 * undefined for kinds that have no identifier (sections, calculations have
 * no submitter input — calculations have a name but it's not tied to user
 * input the same way).
 */
const fieldIdentifier = (field: Readonly<FormFieldShape>): string | undefined => {
  if (field.kind === 'table-field') return field.column
  if (
    field.kind === 'standalone' ||
    field.kind === 'signature' ||
    field.kind === 'calculation' ||
    field.kind === 'repeat'
  ) {
    return field.name
  }
  return undefined
}

/**
 * Validate that table-bound fields reference existing columns and that
 * `kind: 'table-field'` is only used when `submitTo.table` is configured.
 */
const validateTableFieldColumns = (
  forms: ReadonlyArray<FormShape>,
  tables: ReadonlyArray<TableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    return fields.reduce<string | undefined>((fieldAcc, field, fieldIndex) => {
      if (fieldAcc !== undefined) return fieldAcc
      if (field.kind !== 'table-field') return undefined
      // `kind: 'table-field'` requires `submitTo.table`.
      if (form.submitTo.table === undefined) {
        return `forms[${formIndex}] '${form.name}' fields[${fieldIndex}]: kind 'table-field' requires submitTo.table to be set`
      }
      // The referenced column must exist on the bound table.
      const table = tables.find((candidate) => candidate.name === form.submitTo.table)
      if (table === undefined) {
        // submitTo.table existence is checked by validateSubmitToTable already;
        // skip here so the more-specific table-not-found error wins first.
        return undefined
      }
      const columnExists =
        field.column !== undefined &&
        (table.fields ?? []).some((tableField) => tableField.name === field.column)
      if (!columnExists) {
        return `forms[${formIndex}] '${form.name}' fields[${fieldIndex}]: column '${field.column}' does not exist on table '${table.name}'`
      }
      return undefined
    }, undefined)
  }, undefined)

/**
 * Validate that every `submitTo.mapping` target column exists on the bound
 * `submitTo.table`. A typo such as `{ fullName: 'ghost_column' }` would
 * otherwise flow through the form-submission program and crash at the SQL
 * layer; catching it at app-load time gives the operator a precise error
 * naming the form, the source field, and the missing target column.
 *
 * Skipped when `submitTo.table` is unset (mapping is meaningless without a
 * table) or when the bound table itself does not exist (the more-specific
 * `validateSubmitToTable` error wins first).
 */
const validateSubmitToMappingTargets = (
  forms: ReadonlyArray<FormShape>,
  tables: ReadonlyArray<TableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const { mapping, table: tableName } = form.submitTo
    if (mapping === undefined) return undefined
    if (tableName === undefined) return undefined
    const table = tables.find((candidate) => candidate.name === tableName)
    if (table === undefined) return undefined
    const tableColumnNames = new Set((table.fields ?? []).map((f) => f.name))
    return Object.entries(mapping).reduce<string | undefined>(
      (entryAcc, [sourceField, targetColumn]) => {
        if (entryAcc !== undefined) return entryAcc
        if (tableColumnNames.has(targetColumn)) return undefined
        return `forms[${formIndex}] '${form.name}': submitTo.mapping for form field '${sourceField}' targets column '${targetColumn}' which does not exist on table '${tableName}'`
      },
      undefined
    )
  }, undefined)

/**
 * Validate that field identifiers (column for table-field, name for
 * standalone/signature/calculation) are unique within a single form. This
 * catches both same-kind duplicates ('comment' standalone twice) AND
 * cross-kind collisions (table-field 'email' alongside standalone 'email').
 */
const validateFieldNameUniqueness = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    if (fields.length < 2) return undefined
    // findFirstDuplicate compares keys via Map equality. Use a unique symbol
    // for fields that have no identifier (sections) so they never collide.
    const dup = findFirstDuplicate(fields, (f): string | symbol => {
      const id = fieldIdentifier(f)
      return id ?? Symbol('no-identifier')
    })
    if (dup === undefined) return undefined
    const [prior, index, key] = dup
    if (typeof key === 'string') {
      return `forms[${formIndex}] '${form.name}' fields: identifier '${key}' is duplicated at fields[${prior}] and fields[${index}]`
    }
    return undefined
  }, undefined)

/**
 * Validate that `defaultValue` matches the field's input type for kinds
 * where we can statically determine the expected JS type. Only the
 * standalone kind is checked here — table-field defaults are coerced
 * against the table column's type at submission time.
 */
const validateDefaultValueTypes = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    return fields.reduce<string | undefined>((fieldAcc, field, fieldIndex) => {
      if (fieldAcc !== undefined) return fieldAcc
      if (field.kind !== 'standalone') return undefined
      if (field.defaultValue === undefined) return undefined
      // Allow $-prefixed references; they resolve at submit time.
      if (isReferenceDefaultValue(field.defaultValue)) return undefined
      const expectedJsType = ((): string | undefined => {
        switch (field.inputType) {
          case 'number':
          case 'rating':
            return 'number'
          case 'checkbox':
            return 'boolean'
          default:
            return undefined
        }
      })()
      if (expectedJsType === undefined) return undefined
      const actualType = typeof field.defaultValue
      if (actualType === expectedJsType) return undefined
      return `forms[${formIndex}] '${form.name}' fields[${fieldIndex}] '${field.name ?? ''}': inputType '${field.inputType}' expects a ${expectedJsType} defaultValue but received ${actualType} '${String(field.defaultValue)}'`
    }, undefined)
  }, undefined)

/**
 * `layout: 'multi-step'` requires `steps[]` to be non-empty.
 * The schema's `Schema.Array(...).pipe(Schema.minItems(1))` already rejects
 * an explicit empty array, but `steps[]` is `optional`, so a missing `steps`
 * key alongside `layout: 'multi-step'` slips through; this rule closes that
 * gap with a focused error message.
 */
const validateMultiStepRequiresSteps = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    if (form.layout !== 'multi-step') return undefined
    const steps = form.steps ?? []
    if (steps.length === 0) {
      return `forms[${formIndex}] '${form.name}': layout 'multi-step' requires steps[] to be non-empty`
    }
    return undefined
  }, undefined)

/**
 * Step ids must be unique within `steps[]`. Walks each form's
 * `steps[]` and reports the first duplicate, naming both occurrences.
 */
const validateStepIdUniqueness = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const steps = form.steps ?? []
    if (steps.length < 2) return undefined
    const dup = findFirstDuplicate(steps, (step) => step.id)
    if (dup === undefined) return undefined
    const [prior, index, id] = dup
    return `forms[${formIndex}] '${form.name}' steps: duplicate step id '${id}' at steps[${prior}] and steps[${index}]`
  }, undefined)

/**
 * Every entry in `step.fields[]` must match a top-level form
 * field's submitter-facing identifier (column for table-bound, name for
 * standalone / signature / calculation). Reports the first unknown reference,
 * naming the step id and the missing field.
 */
const validateStepFieldNames = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const steps = form.steps ?? []
    if (steps.length === 0) return undefined
    const fields = form.fields ?? []
    const declared = new Set<string>(
      fields.map((f) => fieldSubmitIdentifier(f)).filter((id): id is string => id !== undefined)
    )
    return steps.reduce<string | undefined>((stepAcc, step, stepIndex) => {
      if (stepAcc !== undefined) return stepAcc
      const missing = step.fields.find((name) => !declared.has(name))
      if (missing === undefined) return undefined
      return `forms[${formIndex}] '${form.name}' steps[${stepIndex}] '${step.id}': field '${missing}' is not declared in fields[]`
    }, undefined)
  }, undefined)

/**
 * Every `goToWhen[].goTo` must reference an existing
 * `step.id` in the same form. A self-reference is allowed (matches a
 * declared id and is documented as a "no-op" pattern).
 */
const validateGoToWhenTargets = (forms: ReadonlyArray<FormShape>): string | undefined =>
  forms.reduce<string | undefined>((acc, form, formIndex) => {
    if (acc !== undefined) return acc
    const steps = form.steps ?? []
    if (steps.length === 0) return undefined
    const stepIds = new Set(steps.map((s) => s.id))
    return steps.reduce<string | undefined>((stepAcc, step, stepIndex) => {
      if (stepAcc !== undefined) return stepAcc
      const rules = step.goToWhen ?? []
      return rules.reduce<string | undefined>((ruleAcc, rule, ruleIndex) => {
        if (ruleAcc !== undefined) return ruleAcc
        if (stepIds.has(rule.goTo)) return undefined
        return `forms[${formIndex}] '${form.name}' steps[${stepIndex}] '${step.id}' goToWhen[${ruleIndex}].goTo '${rule.goTo}' does not match any step id`
      }, undefined)
    }, undefined)
  }, undefined)

/**
 * Run all forms cross-validation rules.
 *
 * Rules are evaluated in order via short-circuit reduce; the first rule that
 * returns a string error wins. Returns `true` when all rules pass.
 */
export const validateAllFormsReferences = (app: AppForFormsValidation): string | true => {
  const forms = app.forms ?? []
  const pages = app.pages ?? []
  const tables = app.tables ?? []
  const tableNames = new Set(tables.map((t) => t.name))
  const automationNames = new Set((app.automations ?? []).map((a) => a.name))
  const formNames = new Set(forms.map((f) => f.name))

  const rules: ReadonlyArray<() => string | undefined> = [
    () => validateNameUniqueness(forms),
    () => validateIdUniqueness(forms),
    () => validatePathUniqueness(forms, pages),
    () => validateSubmitToTable(forms, tableNames),
    () => validateSubmitToAutomation(forms, automationNames),
    () => validatePageFormRefs(pages, formNames),
    // The page form never creates a record: `formRef` is the only bridge.
    () => validateFormCreatePaths(app),
    () => validateTableFieldColumns(forms, tables),
    () => validateSubmitToMappingTargets(forms, tables),
    // A sheet is edited by a spreadsheet component, never asked for by a form.
    () => validateFormSheetFields(forms, tables),
    () => validateFieldNameUniqueness(forms),
    () => validateDefaultValueTypes(forms),
    // A date range: two date columns, and an answer no condition, calculation or recall reads.
    () => validateFormDateRanges(forms, tables),
    () => validateFormLookupDefaults(forms, tables),
    () => validateConditionalFieldReferences(forms),
    () => validateConditionalOperatorTypes(forms, tables),
    () => validateMultiStepRequiresSteps(forms),
    () => validateStepIdUniqueness(forms),
    () => validateStepFieldNames(forms),
    () => validateGoToWhenTargets(forms),
    // A calculation reads only its form's fields, through number helpers, without a cycle.
    () => validateCalculationFormulas(forms),
    // Choices read from a table: structure first, then what a form may publish.
    () => validateFormOptionSources(app),
    // A field's `options` narrows its select column: each listed value the column's, once.
    () => validateFormOptionSubsets(forms, tables, pages),
    // An option offered on a condition reads another answer of the form.
    () => validateFormOptionConditions(forms),
    // A picture choice: every option pictured, on a radio or a set.
    () => validateFormPictureChoices(forms),
    () => validateFormShuffles(forms, tables),
    () => validateFormQuestionShapes(forms, tables),
    // A mask writes a fixed text: a short text or a phone only.
    () => validateFormMasks(forms, tables),
    // `{{name}}` in a label, a help text or a step prints an answer the form asks for.
    () => validateFormAnswerRecalls(forms, tables),
    // A `$t:` address a form sends its visitor to, checked in every language.
    () => validateTranslatedFormAddresses(app),
    () => validateFormAutocompleteHints(app),
    () => validateFormTakenMessages(forms, tables),
    () => validateFormSettings(forms, tables),
    () => validateFormEndings(forms),
    () => validateFormFileCaptures(forms, tables),
    () => validateFormQuestionWidths(forms),
    () => validateFormPlaces(forms, tables),
    // The label is written by the server only, into a text column of the form's table.
    () => validateFormClassifications(forms, tables),
    // A password is kept as a hash in a write-only column, and nothing of the form reads it.
    () => validateFormPasswords(forms, tables, app.automations),
    // A standalone rich-text question writes cleaned HTML into a rich-text column only.
    () => validateFormRichTextColumns(forms, tables),
    // A booking: its table's fields and seat index, its email question, slots that never overlap.
    () => validateFormAppointments(forms, tables) ?? validateFormBusyTimes(forms, app.env),
  ]

  const firstError = rules.reduce<string | undefined>((acc, rule) => acc ?? rule(), undefined)
  return firstError ?? true
}
