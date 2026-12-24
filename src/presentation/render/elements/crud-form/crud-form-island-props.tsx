/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DATE_FIELD_TYPES, readStoredDate } from '@/domain/models/app/tables/stored-value-service'
import type { CrudFormAction, ResolvedFieldDef } from './crud-form-types'
import type { Component } from '@/domain/models/app/pages/components'
import type { AutoSaveConfig } from '@/domain/models/app/pages/components/auto-save'
import type { FormSectionLayout } from '@/domain/models/app/pages/components/component-types/data/form/sections-service'
import type { FormParts } from '@/presentation/design/form-part-classes'

/** A `main-aside` form's aside: its width (px or rem) and the fields placed in it. */
export interface FormAside {
  readonly width?: string
  readonly fields: readonly string[]
}

/**
 * A form's `layout` and, under `main-aside`, its aside: the `asideWidth` and the
 * fields whose `region` is `aside`. Spread into {@link buildCrudIslandProps}.
 *
 * @param component - The form component, if any.
 */
export function formLayoutProps(component?: Component): {
  readonly layout?: string
  readonly aside?: FormAside
  readonly labelPlacement?: unknown
  readonly stickyActions?: unknown
} {
  const record = (component ?? {}) as {
    readonly labelPlacement?: unknown
    readonly stickyActions?: unknown
  }
  return {
    ...regionLayoutProps(component),
    ...(record.labelPlacement === undefined ? {} : { labelPlacement: record.labelPlacement }),
    ...(record.stickyActions === undefined ? {} : { stickyActions: record.stickyActions }),
  }
}

/** The form's `layout`, and for `main-aside` the aside's width and fields. */
function regionLayoutProps(component?: Component): {
  readonly layout?: string
  readonly aside?: FormAside
} {
  const record = (component ?? {}) as {
    readonly layout?: unknown
    readonly asideWidth?: unknown
    readonly fields?: unknown
  }
  const layout = typeof record.layout === 'string' ? record.layout : undefined
  if (layout !== 'main-aside') return layout === undefined ? {} : { layout }
  const fields = (Array.isArray(record.fields) ? record.fields : []).flatMap((entry) => {
    const { field, region } = (entry ?? {}) as { field?: unknown; region?: unknown }
    return region === 'aside' && typeof field === 'string' ? [field] : []
  })
  const width = typeof record.asideWidth === 'string' ? record.asideWidth : undefined
  return { layout, aside: { fields, ...(width === undefined ? {} : { width }) } }
}

/** A refused save's toast, and whether a save closes the dialog the form sits in. */
const answerExtras = (action: CrudFormAction) => ({
  errorToast: action.onError?.toast,
  close: action.onSuccess?.close,
})

/** What {@link buildCrudIslandProps} serialises: the action, the fields and the form's settings. */
interface CrudIslandPropsInput {
  readonly operation: string
  readonly action: CrudFormAction
  readonly fields: readonly ResolvedFieldDef[]
  readonly record?: Record<string, unknown>
  readonly recordId?: string
  readonly testId?: unknown
  readonly id?: unknown
  /** The author's `props.className`, merged over the form's layout classes. */
  readonly className?: string | undefined
  readonly buttonLabel?: string
  /** A delete button's own `confirm`, the gate drawn before it deletes. */
  readonly confirmGate?: Readonly<Record<string, unknown>>
  /** The gate's Cancel word in the page language, when the confirm names none. */
  readonly confirmCancelLabel?: string
  readonly variant?: string
  readonly layout?: string
  /** `layout: main-aside` — the aside column's width and the fields it holds. */
  readonly aside?: FormAside
  /** The page form's sections, titles localized — drawn by the island as titled groups. */
  readonly sections?: readonly FormSectionLayout[]
  readonly autoSave?: AutoSaveConfig
  /** `form.labelPlacement` and `form.stickyActions`, verbatim. */
  readonly labelPlacement?: unknown
  readonly stickyActions?: unknown
  /** The form's interface strings that differ from English (`form.*`), if any. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The delete button's in-flight word, resolved in the page language. */
  readonly pendingLabel?: string
  /** An edit form's accessible name, its table's singular label resolved. */
  readonly formName?: string
  /** Save an edit by the script, so a refusal lands beside its field (a table with rules). */
  readonly submitInPlace?: boolean
  /** The form parts the island draws itself, once per form; absent when none is declared. */
  readonly formParts?: FormParts
}

/**
 * The record the island is handed, each `date` field as its `YYYY-MM-DD` day:
 * the shape the server-drawn control holds and the records API answers. A day
 * PostgreSQL returned is a `Date`, which serialises as its UTC-midnight instant.
 */
function islandRecordOf(
  fields: readonly ResolvedFieldDef[],
  record: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (record === undefined) return undefined
  const days = fields.filter((field) => DATE_FIELD_TYPES.has(field.type) && field.name in record)
  if (days.length === 0) return record
  return {
    ...record,
    ...Object.fromEntries(days.map(({ name }) => [name, readStoredDate(record[name])])),
  }
}

export function buildCrudIslandProps(ctx: CrudIslandPropsInput): string {
  const { onSuccess } = ctx.action
  const successPage =
    onSuccess?.type === 'successPage'
      ? {
          title: onSuccess.title,
          message: onSuccess.message,
          actions: onSuccess.actions,
          showSummary: onSuccess.showSummary,
          redirect: onSuccess.redirect,
        }
      : undefined
  return JSON.stringify({
    operation: ctx.operation,
    table: ctx.action.table,
    fields: ctx.fields,
    record: islandRecordOf(ctx.fields, ctx.record),
    recordId: ctx.recordId,
    redirectUrl: onSuccess?.navigate,
    successToast: onSuccess?.toast,
    ...answerExtras(ctx.action),
    resetOnSuccess: onSuccess?.type === 'reset',
    preserveFields: onSuccess?.preserveFields,
    successPage,
    confirm: ctx.action.confirm,
    confirmMessage: ctx.action.confirmMessage,
    buttonLabel: ctx.buttonLabel,
    confirmGate: ctx.confirmGate,
    confirmCancelLabel: ctx.confirmCancelLabel,
    variant: ctx.variant,
    layout: ctx.layout,
    ...(ctx.aside === undefined ? {} : { aside: ctx.aside }),
    sections: ctx.sections,
    autoSave: ctx.autoSave,
    labelPlacement: ctx.labelPlacement,
    stickyActions: ctx.stickyActions,
    uiStrings: ctx.uiStrings,
    pendingLabel: ctx.pendingLabel,
    formName: ctx.formName,
    ...(ctx.submitInPlace === true ? { submitInPlace: true } : {}),
    ...(ctx.formParts === undefined ? {} : { formParts: ctx.formParts }),
    'data-testid': ctx.testId,
    id: ctx.id,
    className: ctx.className,
  })
}

/**
 * Reads the optional `autoSave` configuration from a form component's schema.
 *
 * `autoSave` is declared on data-bound components via `dataBoundFields`
 * (sibling of `dataSource`/`action`), so it lives at the component's top
 * level — not inside `props`. Returns `undefined` when the component does
 * not opt into auto-save (preserving the default manual-save behavior).
 */
export function readAutoSaveConfig(component?: Component): AutoSaveConfig | undefined {
  return component !== undefined && 'autoSave' in component ? component.autoSave : undefined
}

/** The island props of a form whose submit runs an automation. */
export function buildAutomationIslandProps(ctx: {
  readonly automationName: string
  readonly inputData: Record<string, unknown> | undefined
  readonly fields: readonly ResolvedFieldDef[]
  readonly redirectUrl: string | undefined
  readonly successToast: unknown
  /** `onError.toast`: shown when the press is refused or the run ends `failed`. */
  readonly errorToast: unknown
  /** The submit's word while the run is on its way. */
  readonly pendingLabel: string | undefined
  readonly buttonLabel: string | undefined
  readonly variant: string | undefined
  readonly testId: unknown
  readonly id: unknown
  readonly className?: string | undefined
  readonly uiStrings: Readonly<Record<string, string>> | undefined
}): string {
  return JSON.stringify({
    operation: 'automation',
    automationName: ctx.automationName,
    inputData: ctx.inputData,
    table: '',
    fields: ctx.fields,
    redirectUrl: ctx.redirectUrl,
    successToast: ctx.successToast,
    errorToast: ctx.errorToast,
    pendingLabel: ctx.pendingLabel,
    buttonLabel: ctx.buttonLabel,
    variant: ctx.variant,
    'data-testid': ctx.testId,
    id: ctx.id,
    className: ctx.className,
    uiStrings: ctx.uiStrings,
  })
}
