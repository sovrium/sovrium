/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { autofillHintOverlay } from '@/domain/models/app/forms/form-autofill-hint-service'
import { fieldNamesMatch } from '@/domain/models/app/tables/field-name-matching'
import { selectionEntryOf } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { resolveTypedColumnConfig } from '@/presentation/design/field-control-attributes'
import {
  declaredFieldDescription,
  declaredFieldLabel,
  resolveDisplayDescription,
  resolveDisplayLabel,
} from '@/presentation/design/field-display'
import { fieldWidgetOf, showsDeclaredDefault } from '@/presentation/design/field-type-behavior'
import { humanizeFieldName } from '@/presentation/design/string-utils'
import { readColumnOptions } from '@/presentation/render/forms/form-table-field'
import {
  callerTableOf,
  readableFieldsOf,
  writableFieldsOf,
} from '@/presentation/render/props/caller-table-inputs'
import { stampedWritableWriteOnly } from '@/presentation/render/props/writable-write-only-fields'
import type { ResolvedFieldDef } from './crud-form-types'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Component } from '@/domain/models/app/pages/components'
import type { FormFieldConfig } from '@/domain/models/app/pages/components/component-types/data/form'
import type { Tables } from '@/domain/models/app/tables'
import type { FieldType } from '@/domain/models/app/tables/fields'

/**
 * Read a table field's schema-declared `default` as a form default value.
 *
 * Restricted to the field types whose control can legitimately show it (choice
 * controls — see `showsDeclaredDefault`) and to scalar values: an array default
 * (`multi-select`) has no single-control representation. Everything else keeps
 * its default in the column's `DEFAULT` clause, which applies when the untouched
 * field is omitted from the write.
 */
function declaredDefaultOf(
  tableField: Readonly<Record<string, unknown>> & { readonly type: string },
  fieldType: string
): string | number | boolean | undefined {
  if (!showsDeclaredDefault(fieldType)) return undefined
  const value = tableField['default']
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  return undefined
}

/** Column types that accept a column-level `bucket` binding. */
const ATTACHMENT_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
])

/**
 * Field-type pass-through props extracted from the table-schema field object.
 *
 * Rich-text fields carry `toolbar`, `maxLength`, `placeholder`. Code fields
 * carry `language`, `lineNumbers`, `tabSize`, `minLines`, `maxLines`. Barcode
 * fields carry `format`. We extract a superset here and let the renderer
 * (downstream) ignore irrelevant keys.
 */
type FieldTypePassthrough = {
  readonly placeholder?: string
  readonly maxLength?: number
  readonly toolbar?: readonly string[]
  readonly language?: string
  readonly lineNumbers?: boolean
  readonly tabSize?: number
  readonly minLines?: number
  readonly maxLines?: number
  readonly format?: string
}

function extractFieldTypePassthrough(f: Readonly<Record<string, unknown>>): FieldTypePassthrough {
  return {
    // Not a display concern: `format` is what tells the submit pipeline that
    // this column carries a CHECK an untouched '' would fail.
    format: typeof f['format'] === 'string' ? (f['format'] as string) : undefined,
    placeholder: typeof f['placeholder'] === 'string' ? (f['placeholder'] as string) : undefined,
    maxLength: typeof f['maxLength'] === 'number' ? (f['maxLength'] as number) : undefined,
    toolbar: Array.isArray(f['toolbar']) ? (f['toolbar'] as readonly string[]) : undefined,
    language: typeof f['language'] === 'string' ? (f['language'] as string) : undefined,
    lineNumbers: typeof f['lineNumbers'] === 'boolean' ? (f['lineNumbers'] as boolean) : undefined,
    tabSize: typeof f['tabSize'] === 'number' ? (f['tabSize'] as number) : undefined,
    minLines: typeof f['minLines'] === 'number' ? (f['minLines'] as number) : undefined,
    maxLines: typeof f['maxLines'] === 'number' ? (f['maxLines'] as number) : undefined,
  }
}

/**
 * The per-field overrides a form's `fields[]` entry contributes.
 *
 * `label` and `description` are deliberately ABSENT here: both are resolved once
 * in {@link resolveFieldDef} through the shared `resolveDisplayLabel` /
 * `resolveDisplayDescription`, because the form entry is only the FIRST rung of
 * a three-rung order (entry override -> the field's own value -> this surface's
 * fallback) and this function cannot see the other two.
 */
function resolveCfgOverrides(cfg: FormFieldConfig) {
  return {
    placeholder: cfg.placeholder,
    readOnly: cfg.readOnly,
    disabled: cfg.disabled,
    // Conditional: an absent form-level default must NOT clobber the
    // table field's schema-declared `default`.
    ...(cfg.defaultValue !== undefined && { defaultValue: cfg.defaultValue }),
    ...(cfg.minLength !== undefined && { minLength: cfg.minLength }),
    hidden: cfg.hidden,
  }
}

/**
 * The control's display name + guidance, resolved in one place.
 *
 * Order for both: the form entry's override, then the field's own value, then
 * THIS surface's fallback — the HUMANIZED name for the label (the drawer and the
 * column header keep the raw one, deliberately), and nothing at all for the
 * description, so an undescribed control emits no help-text node.
 */
function resolveDisplayProps(
  tf: Readonly<Record<string, unknown>>,
  cfg: FormFieldConfig | undefined,
  fallbackLabel: string
): { readonly displayLabel: string; readonly description?: string } {
  const description = resolveDisplayDescription(cfg?.description, declaredFieldDescription(tf))
  return {
    displayLabel: resolveDisplayLabel(cfg?.label, declaredFieldLabel(tf), fallbackLabel),
    ...(description === undefined ? {} : { description }),
  }
}

/**
 * The file field uploads to — and previews from — the bucket DECLARED
 * on the bound column, not the built-in `system` and not the "single declared
 * bucket" heuristic used for the rich-text image button (which is wrong the
 * moment an app declares two buckets).
 */
function resolveAttachmentBucket(
  fieldType: string,
  tf: Readonly<Record<string, unknown>>
): string | undefined {
  if (!ATTACHMENT_FIELD_TYPES.has(fieldType)) return undefined
  const { bucket } = tf
  return typeof bucket === 'string' && bucket.length > 0 ? bucket : undefined
}

/**
 * The upload size cap, read off the TABLE column.
 *
 * Deliberately NOT gated on {@link ATTACHMENT_FIELD_TYPES} — unlike
 * {@link resolveAttachmentBucket} — because a column of any type that declares
 * `maxFileSize` has always had it forwarded, and narrowing that here would be a
 * silent behaviour change dressed up as a refactor.
 */
function resolveMaxFileSize(tf: Readonly<Record<string, unknown>>): number | undefined {
  return typeof tf['maxFileSize'] === 'number' ? (tf['maxFileSize'] as number) : undefined
}

/** The accepted-MIME allowlist, read off the TABLE column. Ungated, as above. */
function resolveAllowedFileTypes(
  tf: Readonly<Record<string, unknown>>
): readonly string[] | undefined {
  const value = tf['allowedFileTypes']
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
    ? (value as readonly string[])
    : undefined
}

/**
 * A relationship's `allowMultiple` as written, else as the schema defaults it:
 * true for a many-to-many relation, which holds several links whether or not
 * its column says so.
 */
function allowMultipleOf(tf: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (typeof tf['allowMultiple'] === 'boolean') return { allowMultiple: tf['allowMultiple'] }
  return tf['relationType'] === 'many-to-many' ? { allowMultiple: true } : {}
}

/**
 * Carry a `relationship` column's picker configuration onto the resolved field
 * def, so the form renders a real record picker instead of a text box (it
 * once posted the typed LABEL as the foreign key); and a `user` column with
 * `candidates` its table, so its picker reads that field's directory only.
 *
 * Empty for every other type; a `selection` travels as its meta only (`selectionEntryOf`).
 * `canCreateRelated`, a per-session answer, is stamped by the data-source resolver.
 */
function resolveRelationshipConfig(
  fieldType: string,
  tf: Readonly<Record<string, unknown>>,
  tableName: string | undefined
): Record<string, unknown> {
  const forUser = tf['candidates'] && tableName ? { directoryTable: tableName } : {}
  if (fieldType === 'user') return forUser
  if (fieldType !== 'relationship') return {}
  const stringProp = (key: string) => (typeof tf[key] === 'string' ? { [key]: tf[key] } : {})
  return {
    ...stringProp('relatedTable'),
    ...stringProp('displayField'),
    ...stringProp('relationType'),
    ...allowMultipleOf(tf),
    ...(typeof tf['maxLinked'] === 'number' ? { maxLinked: tf['maxLinked'] } : {}),
    ...(tableName === undefined ? {} : selectionEntryOf(tableName, tf)),
  }
}

/**
 * Carry a `type: 'button'` field's own config onto the resolved field def, so
 * the form renders the declared action instead of a text box. Returns an empty
 * overlay for every other type so the caller spreads it unconditionally.
 */
function resolveButtonConfig(
  fieldType: string,
  tf: Record<string, unknown>
): Record<string, unknown> {
  if (fieldType !== 'button') return {}
  return {
    button: {
      label: tf['label'],
      action: tf['action'],
      ...(tf['url'] === undefined ? {} : { url: tf['url'] }),
      ...(tf['automation'] === undefined ? {} : { automation: tf['automation'] }),
      ...(tf['visibleWhen'] === undefined ? {} : { visibleWhen: tf['visibleWhen'] }),
      // The `disabledWhen` itself stays on the server: the form draws the
      // verdict its record carries (`_disabled`), and only the reason is shown.
      ...(tf['disabledReason'] === undefined ? {} : { disabledReason: tf['disabledReason'] }),
    },
  }
}

/**
 * The column as this form offers it: a field entry's own `options` narrows a
 * choice column to that list, in its order and with its labels — an entry
 * naming no label keeps the column's own for that value.
 */
function withFieldOptions<T extends { readonly type: string }>(
  tableField: T,
  cfg: FormFieldConfig | undefined
): T & { readonly options?: unknown } {
  if (cfg?.options === undefined) return tableField
  const declared = (tableField as { readonly options?: unknown }).options
  const own = Array.isArray(declared)
    ? (declared as readonly { readonly value?: unknown; readonly label?: unknown }[])
    : []
  const options = cfg.options.map((entry) => ({
    value: entry.value,
    label: entry.label ?? own.find((option) => option.value === entry.value)?.label ?? entry.value,
  }))
  return { ...tableField, options }
}

export function resolveFieldDef(
  tableField: { readonly name: string; readonly type: string; readonly required?: boolean },
  cfg: FormFieldConfig | undefined,
  imageBucket: string | undefined,
  tableName?: string
): ResolvedFieldDef {
  // Each option as `{ value, label }`, read as a `formRef` form reads it; the
  // renderer translates a `$t:` label in the page language.
  const options = readColumnOptions(withFieldOptions(tableField, cfg), undefined, undefined)
  const fallbackLabel = humanizeFieldName(tableField.name)
  const passthrough = extractFieldTypePassthrough(tableField)
  // imageBucket is only meaningful for rich-text; including it on every type
  // is harmless because the field renderer reads it conditionally.
  const richTextBucket = tableField.type === 'rich-text' ? imageBucket : undefined
  // maxFileSize, allowedFileTypes and bucket are defined on the table column.
  const tf = tableField
  const maxFileSize = resolveMaxFileSize(tf)
  const allowedFileTypes = resolveAllowedFileTypes(tf)
  const attachmentBucket = resolveAttachmentBucket(tableField.type, tf)
  // The domain deliberately admits unrecognized field types (UnknownFieldSchema),
  // so `type` is a plain `string` here. Assert it into the union at this single
  // boundary; every consumer routes through the defensive
  // `fieldTypeBehavior()` accessor, which degrades an unknown type to a text box.
  const fieldType = tableField.type as FieldType
  // A choice field's declared `default` is what the record will actually carry,
  // so the control preselects it up front. Overridden below by a form-level
  // `fields[].defaultValue` when one is configured.
  const declaredDefault = declaredDefaultOf(tableField, fieldType)
  return {
    name: tableField.name,
    type: fieldType,
    required: tableField.required,
    options,
    ...resolveDisplayProps(tf, cfg, fallbackLabel),
    ...(declaredDefault !== undefined && { defaultValue: declaredDefault }),
    ...passthrough,
    ...(richTextBucket && { imageBucket: richTextBucket }),
    ...(maxFileSize !== undefined && { maxFileSize }),
    ...(allowedFileTypes !== undefined && { allowedFileTypes }),
    ...(attachmentBucket !== undefined && { bucket: attachmentBucket }),
    ...resolveButtonConfig(tableField.type, tf),
    ...resolveRelationshipConfig(tableField.type, tf, tableName),
    ...resolveTypedColumnConfig(tableField.type, tf),
    ...(cfg ? resolveCfgOverrides(cfg) : undefined),
    ...autofillHintOverlay(tableField.type, cfg?.autocomplete),
    ...textControlOf(cfg),
  }
}

/**
 * The author's `control` a table-bound form honours: a text column drawn
 * masked or as a multi-line box, a checkbox column drawn as a switch. A control
 * the column cannot hold is refused when the config is read
 * (`table-control-validation.ts`).
 */
const textControlOf = (
  cfg: FormFieldConfig | undefined
): { readonly control?: 'password' | 'textarea' | 'switch' } =>
  cfg?.control === 'password' || cfg?.control === 'textarea' || cfg?.control === 'switch'
    ? { control: cfg.control }
    : {}

/**
 * Reads the optional `fields[]` array from a form component definition.
 *
 * When present, the array filters and orders the rendered fields and provides
 * per-field overrides (label, placeholder, readOnly, defaultValue, hidden).
 */
function getFieldsConfig(component?: Component): readonly FormFieldConfig[] | undefined {
  if (!component) return undefined
  const { fields } = component as { readonly fields?: readonly FormFieldConfig[] }
  return fields && fields.length > 0 ? fields : undefined
}

/**
 * Build the ordered, resolved list of fields to render.
 *
 * - When `fields[]` is configured, ONLY those fields are rendered, in the given
 *   order. Each is enriched with the matching table-schema info (type, options).
 * - When `fields[]` is omitted, every table field is rendered using auto-derived
 *   labels (humanized field names).
 *
 * Field name matching is case/separator-insensitive: `firstName` matches
 * `first_name` and vice-versa. That folding is the SHARED
 * `fieldNamesMatch` — the config validator resolves `fields[].field` through the
 * same definition, so a config this resolver renders can never be refused at
 * boot for naming a field it found perfectly well.
 */
export function buildResolvedFieldDefs(
  tables: Tables | undefined,
  tableName: string,
  component?: Component,
  buckets?: Buckets
): readonly ResolvedFieldDef[] {
  const tableSchema = tables?.find((t) => t.name === tableName)
  const tableFields = tableSchema?.fields ?? []
  const fieldsConfig = getFieldsConfig(component)
  // Rich-text image-button bucket binding: the contract is "the single bucket
  // declared in the schema's buckets[] array" (asserted by
  // A pages CRUD wysiwyg spec). When zero or more than one bucket is
  // declared, no implicit binding happens — the editor falls back to a
  // server-default bucket.
  const imageBucket = buckets && buckets.length === 1 ? buckets[0]!.name : undefined

  const editable = tableFields.filter((tf) => fieldWidgetOf(tf.type) !== 'none') // not a sheet
  if (fieldsConfig) {
    return fieldsConfig.flatMap((cfg) => {
      const tf = editable.find((t) => fieldNamesMatch(t.name, cfg.field))
      if (!tf) return []
      return [resolveFieldDef(tf, cfg, imageBucket, tableName)]
    })
  }

  return editable.map((tf) => resolveFieldDef(tf, undefined, imageBucket, tableName))
}

/**
 * The fields an UPDATE form renders a control for, from the per-reader answer
 * the page stamped (`props._callerTable`): a control only for a field
 * she may write — the records API's own write predicate, which names no field
 * she may not read. A form the page drew read-only (`readOnly`: the table's
 * `update` refuses her) shows every field she may READ, disabled, instead.
 * Unchanged without a stamp, or when the table is not declared.
 */
export function updateFieldDefsForReader(
  defs: readonly ResolvedFieldDef[],
  ctx: {
    readonly table: Tables[number] | undefined
    readonly component: Component | undefined
    readonly readOnly: boolean
  }
): readonly ResolvedFieldDef[] {
  const callerTable = ctx.component === undefined ? undefined : callerTableOf(ctx.component)
  if (callerTable === undefined || ctx.table === undefined) return defs
  const kept = new Set(
    ctx.readOnly
      ? readableFieldsOf(ctx.table, callerTable)
      : [...writableFieldsOf(callerTable), ...stampedWritableWriteOnly(ctx.component ?? {})]
  )
  return defs.filter((def) => kept.has(def.name))
}
