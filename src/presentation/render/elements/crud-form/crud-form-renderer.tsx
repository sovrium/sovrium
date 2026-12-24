/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { tableLabel } from '@/domain/models/app/tables/table-display-name-service'
import { computeFormLayoutClasses } from '../../../design/forms-default-classes'
import { resolveClasses } from '../../../design/resolve-classes'
import { omitInternalMarkers } from '../../props/internal-marker-props'
import { controlFieldDefs } from './crud-form-control-fields'
import { buildResolvedFieldDefs, updateFieldDefsForReader } from './crud-form-field-resolver'
import {
  buildAutomationIslandProps,
  buildCrudIslandProps,
  formLayoutProps,
  readAutoSaveConfig,
} from './crud-form-island-props'
import { applyRecordLocks, withHeldLabels } from './crud-form-record-locks'
import { readFormSections, renderSectionedFields } from './crud-form-sections'
import { renderSkeletonField, renderUpdateSkeletonField } from './crud-form-skeleton'
import { withWriteOnlyControls, writeOnlyNamesOf } from './crud-form-write-only'
import { crudFormParts } from './island-form-parts'
import type { ElementProps } from '../html-element-renderer'
import type {
  AutomationFormAction,
  CrudFieldOverride,
  CrudFormAction,
  CrudFormRenderContext,
  ResolvedFieldDef,
} from './crud-form-types'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/**
 * Localize a label/placeholder string through the page language + app
 * translations. Resolves `$t:key` references server-side and passes plain
 * strings through unchanged. Mirrors the auth-form `localize` helper.
 */
function localize(text: string, context: CrudFormRenderContext): string {
  const { lang, languages } = context
  return resolveTranslationPattern(text, lang ?? languages?.default ?? '', languages)
}

/**
 * The form's own interface strings in the page language: one default label
 * for the server-rendered button, and the `form.*` strings that differ from
 * English for the island (absent on an English page).
 */
function formString(key: string, context: CrudFormRenderContext): string {
  return resolveInterpreterString(
    key,
    context.lang ?? context.languages?.default,
    context.languages
  )
}

/**
 * The island's own strings, where they differ from English: the form's words,
 * its actions', the rate-limited notice's, the rich-text field's and the
 * pickers', the shared coercion rule's refusal words (`datatable.takes*`) and
 * a select's empty row (`select.placeholder`).
 */
function formUiStrings(
  context: CrudFormRenderContext
): Readonly<Record<string, string>> | undefined {
  const { lang, languages } = context
  return resolveInterpreterStringOverrides(
    [
      'form.',
      'action.',
      'rateLimit.',
      'richText.',
      'picker.',
      'datePicker.',
      'datatable.takes',
      'select.placeholder',
    ],
    lang ?? languages?.default,
    languages
  )
}

/**
 * The author's `id`, `data-testid` and `className` belong to the `<form>` a
 * reader fills in, not the island host around it: the island draws them on its
 * own form, so a host carrying them too would give one page two elements per
 * name. The `className` is merged over the form's layout classes, or is
 * already inside the form's finished `body` part when the app declares one.
 */
function formNames(
  props: ElementProps,
  body?: string
): {
  readonly id?: string
  readonly 'data-testid'?: string
  readonly className: string
} {
  const { id, 'data-testid': testId, className } = props
  return {
    className:
      body ?? resolveClasses(computeFormLayoutClasses(), undefined, authorClass(className)),
    ...(typeof id === 'string' && { id }),
    ...(typeof testId === 'string' && { 'data-testid': testId }),
  }
}

const authorClass = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/** The island host's attributes: the element props minus the names the form carries. */
function hostProps(props: ElementProps): ElementProps {
  const {
    id: _id,
    'data-testid': _testId,
    className: _className,
    ...rest
  } = omitInternalMarkers(props)
  return rest
}

/**
 * Apply action-level `fields[]` label/placeholder overrides onto the resolved
 * field set, then localize every label + placeholder (and the override values,
 * which may themselves be `$t:key` references) through the page language.
 *
 * Overrides target a field by `name` (the table column name); fields not listed
 * keep their localized table-derived label, and a choice field's option labels
 * are localized too. Always runs so a built-in `$t:key` label is localized.
 */
function applyCrudFieldOverrides(
  fields: readonly ResolvedFieldDef[],
  overrides: readonly CrudFieldOverride[] | undefined,
  context: CrudFormRenderContext
): readonly ResolvedFieldDef[] {
  const overrideByName = new Map((overrides ?? []).map((o) => [o.name, o] as const))
  return fields.map((field) => {
    const override = overrideByName.get(field.name)
    const displayLabel = localize(override?.label ?? field.displayLabel, context)
    const rawPlaceholder = override?.placeholder ?? field.placeholder
    const placeholder = rawPlaceholder !== undefined ? localize(rawPlaceholder, context) : undefined
    const options = field.options?.map((o) => ({ ...o, label: localize(o.label, context) }))
    return { ...field, displayLabel, options, ...(placeholder !== undefined && { placeholder }) }
  })
}

// ---------------------------------------------------------------------------
// Update form
// ---------------------------------------------------------------------------

function buildUpdateFormAction(tableName: string, recordId: string): string {
  return recordId
    ? `/api/tables/${tableName}/records/${recordId}/update`
    : `/api/tables/${tableName}/records/update`
}

/** The form's declared `layout`, if any. */
function readLayout(component?: Component): string | undefined {
  const layout = component !== undefined && 'layout' in component ? component.layout : undefined
  return typeof layout === 'string' ? layout : undefined
}

/**
 * The fields an update form renders an input for: every resolved field but the
 * ones the resolver marked unreadable for this visitor (`_unreadableFields`,
 * `resolve/read-plan-gates.ts`). The form never received their values, and
 * an input it rendered anyway would be submitted empty over the stored value.
 */
function readableFieldDefs(
  fields: readonly ResolvedFieldDef[],
  unreadable: unknown,
  writeOnly: ReadonlySet<string>
): readonly ResolvedFieldDef[] {
  if (!Array.isArray(unreadable) || unreadable.length === 0) return fields
  // A write-only field is unread by everyone, and drawn empty: set-or-replace.
  const withheld = new Set((unreadable as readonly string[]).filter((n) => !writeOnly.has(n)))
  return fields.filter((field) => !withheld.has(field.name))
}

export function renderCrudUpdateForm(
  props: ElementProps,
  action: CrudFormAction,
  tables?: Tables,
  component?: Component,
  buckets?: Buckets,
  context: CrudFormRenderContext = {}
): ReactElement {
  const record = isRecord(props._record) ? props._record : {}
  const isReadOnly = props._readOnly === true
  const table = tables?.find((t) => t.name === action.table)
  const resolvedFields = withWriteOnlyControls(
    updateFieldDefsForReader(
      readableFieldDefs(
        buildResolvedFieldDefs(tables, action.table, component, buckets),
        props._unreadableFields,
        writeOnlyNamesOf(table)
      ),
      { table, component, readOnly: isReadOnly }
    ),
    { table, record, context }
  )
  // The form is named after ONE record's table, as its people read it.
  const formName = `Edit ${tableLabel(table ?? { name: action.table }, (text) => localize(text, context))}`
  const rawFields = applyCrudFieldOverrides(resolvedFields, action.fields, context)
  const submitBtn = readSubmitButtonProps(action, context, component)
  const restProps = omitInternalMarkers(props)
  // PG-04: when the page filter detects that the
  // synthesized CRUD update would be denied by table-level update permissions,
  // it stamps `_readOnly: true` on the component's props. Propagate that to
  // every skeleton field as `disabled: true` (rendering the inputs disabled
  // but still visible) and suppress the Save button so the form can't even
  // attempt a submit.
  const locked = isReadOnly
    ? rawFields.map((f) => ({ ...f, disabled: true }))
    : applyRecordLocks(rawFields, record)
  const { fields, formParts } = crudFormParts(
    withHeldLabels(locked, props._heldLabels),
    context.designStyles,
    authorClass(restProps['className'])
  )
  const recordId = String(record['id'] ?? '')
  const layout = readLayout(component)
  const sections = readFormSections(component, (text) => localize(text, context))
  const islandProps = buildCrudIslandProps({
    operation: 'update',
    action,
    fields,
    record,
    recordId,
    testId: restProps['data-testid'],
    id: restProps['id'],
    className: authorClass(restProps['className']),
    buttonLabel: submitBtn.label,
    variant: submitBtn.variant,
    ...formLayoutProps(component),
    sections,
    autoSave: readAutoSaveConfig(component),
    uiStrings: formUiStrings(context),
    formName,
    // A table's business rules can refuse a save the form could not foresee
    // (the record changed since the page was read): the script save shows that
    // refusal beside the field it names, where a native post could only answer
    // with the refusal itself.
    submitInPlace: (table?.rules ?? []).length > 0,
    ...(formParts === undefined ? {} : { formParts }),
  })
  const formAction = buildUpdateFormAction(action.table, recordId)

  return (
    <div
      {...hostProps(restProps)}
      data-island="crud-form"
      data-island-props={islandProps}
    >
      <form
        aria-label={formName}
        {...formNames(restProps, formParts?.body)}
        method="POST"
        action={formAction}
        data-action-type="crud"
        data-action-method="update"
        data-action-table={action.table}
        {...(layout && { 'data-layout': layout })}
        {...(action.onSuccess?.navigate && {
          'data-on-success-redirect': action.onSuccess.navigate,
        })}
        noValidate
      >
        <input
          type="hidden"
          name="_redirect"
          value={action.onSuccess?.navigate ?? ''}
        />
        {renderSectionedFields(fields, sections, (f) => renderUpdateSkeletonField(f, record))}
        {!isReadOnly && (
          <button type="submit">{submitBtn.label ?? formString('form.update', context)}</button>
        )}
      </form>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Automation form
// ---------------------------------------------------------------------------

export function renderAutomationForm(
  props: ElementProps,
  action: AutomationFormAction,
  tables?: Tables,
  component?: Component,
  buckets?: Buckets,
  context: CrudFormRenderContext = {}
): ReactElement {
  const dataSource =
    component !== undefined && 'dataSource' in component ? component.dataSource : undefined
  const tableName =
    dataSource !== undefined && 'table' in dataSource ? (dataSource.table ?? '') : ''
  // Bound to no table, the form draws the fields that declare their own control.
  const resolved =
    tableName === ''
      ? controlFieldDefs(component)
      : buildResolvedFieldDefs(tables, tableName, component, buckets)
  const fields = applyCrudFieldOverrides(resolved, undefined, context) // labels in the page language
  // No action-level submit label: an action naming only the table falls back to props.label.
  const submitBtn = readSubmitButtonProps(
    { type: 'automation', operation: 'automation', table: tableName },
    context,
    component
  )
  const uiStrings = formUiStrings(context)
  const islandProps = buildAutomationIslandProps({
    automationName: action.name,
    inputData: action.inputData,
    fields,
    redirectUrl: action.onSuccess?.navigate,
    successToast: action.onSuccess?.toast,
    errorToast: action.onError?.toast,
    pendingLabel: action.pendingLabel,
    buttonLabel: submitBtn.label,
    variant: submitBtn.variant,
    testId: props['data-testid'],
    id: props.id,
    className: authorClass(props.className),
    uiStrings,
  })

  return (
    <div
      {...hostProps(props)}
      data-island="crud-form"
      data-island-props={islandProps}
    >
      {/* SSR skeleton, replaced by the island: an automation is triggered over
          JSON only, so the submit waits disabled for
          the island and the form posts, never GETs. */}
      <form
        aria-label={`Submit ${action.name}`}
        {...formNames(props)}
        method="post"
        data-action-type="automation"
        data-action-automation={action.name}
        noValidate
      >
        {fields.map((field) => renderSkeletonField(field, uiStrings))}
        <div
          data-error-summary
          hidden
        />
        <button
          type="submit"
          disabled
          {...(submitBtn.variant && { 'data-variant': submitBtn.variant })}
        >
          {submitBtn.label ?? formString('form.submit', context)}
        </button>
      </form>
    </div>
  )
}

/**
 * Resolves the submit-button label + variant for a CRUD form.
 *
 * Precedence for the label: action-level `submitLabel` (localized, may be a
 * `$t:key`) → form component's `props.label` (localized) → the built-in
 * fallback (handled at the call site via `label ?? 'Create'`/`'Update'`).
 * `variant` comes from the form component's `props` block. Mirrors the
 * auth-form `submitLabel` precedence.
 */
function readSubmitButtonProps(
  action: CrudFormAction,
  context: CrudFormRenderContext,
  component?: Component
): {
  readonly label?: string
  readonly variant?: string
} {
  const componentProps = component?.props ?? {}
  const propsLabel = componentProps['label']
  const rawLabel = action.submitLabel ?? (typeof propsLabel === 'string' ? propsLabel : undefined)
  return {
    label: rawLabel !== undefined ? localize(rawLabel, context) : undefined,
    variant: typeof componentProps['variant'] === 'string' ? componentProps['variant'] : undefined,
  }
}
