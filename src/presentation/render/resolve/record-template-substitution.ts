/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { fillKeyedEntry, mapStringsFillingAddresses } from '@/domain/kernel/url/action-url'
import {
  isRecordFieldRef,
  printableRecordFields,
  substituteRecordVars,
  withRecordText,
} from '@/domain/models/app/pages/substitute-record-vars'
import { toInertTemplateValue } from '@/presentation/design/session-template'
import { fillRecordIntoTypedField } from '@/presentation/render/elements/button-navigate-action'
import { derivedFieldsStamp, fieldItemStamp, filledDetailOf } from './description-field-stamps'
import { editSelectRecordPatch } from './edit-select-record'
import { readerZoneCurrentLabelOf, readerZoneDetailOf } from './reader-zone-substitution'
import { fillAddress, isAddressProp } from './record-address-attributes'
import { avatarRungsOf } from './record-avatar-rungs'
import {
  substituteRecordInCrumbs,
  substituteRecordInPanels,
  withCrumbText,
} from './record-crumb-text'
import type { ConfirmObject } from '@/domain/models/app/pages/components/confirm-gate'

/**
 * `$record.*` template substitution for the non-prop/content/children surfaces of
 * a collection-bound component: a `fetch` action, another action's `inputData`
 * map, a form's `fields[].defaultValue` and the rest of what
 * {@link buildRecordTemplatePatch} fills.
 */

/**
 * Map every string value of a key→value map through a `$record.*`
 * substitution, at every depth — a value inside a nested object or a list is
 * filled as a top-level one is — leaving non-string leaves untouched.
 *
 * The substitution function stays INJECTED even though both callers reach the
 * same implementation — the page renderer re-exports
 * the domain's `substituteRecordVars` and the button renderer imports it
 * directly. It is injected because this loop has no business knowing which
 * substitutor its caller wants, and an inlined import would silently re-fix
 * that choice here.
 *
 * Both `substituteRecordInProps` / `substituteRecordInAction` (here) and the
 * automation-button renderer's `resolveInputDataRecordVars` share this loop.
 */
export function substituteRecordInInputData(
  inputData: Readonly<Record<string, unknown>>,
  record: Readonly<Record<string, unknown>>,
  substitute: (value: string, record: Readonly<Record<string, unknown>>) => string
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputData).map(([key, value]) => [
      key,
      mapStringsDeep(value, (text) => substitute(text, record)),
    ])
  )
}

/**
 * The constructs a record-supplied style declaration may not introduce.
 *
 * The same four `validateTailwindClassList` refuses inside an arbitrary class
 * value, for the same reason and minus `@import`, which a style declaration
 * cannot express. A style value cannot introduce a selector, but `url(` in one
 * is still a request to a third party made on the reader's behalf out of a value
 * the operator never saw.
 */
const EXTERNAL_REFERENCE = /url\(|image-set\(|attr\(|expression\(/i

/**
 * Substitute a style object's leaves, dropping any DECLARATION whose value came
 * from the record and smuggles an external reference.
 *
 * The declaration and not the element: losing a whole row to one bad value
 * leaves an operator with nothing to look at and no idea why.
 *
 * Only a value the record supplied is checked. A style the OPERATOR authored is
 * their own config and is left exactly as written — the exposure this closes is
 * a table field, which is the one row value an operator does not author.
 */
function substituteRecordInStyle(style: unknown, record: Record<string, unknown>): unknown {
  if (!isRecord(style)) {
    return mapStringsDeep(style, (value) => substituteRecordVars(value, record))
  }
  return Object.fromEntries(
    Object.entries(style).flatMap(([property, value]) => {
      if (typeof value !== 'string') return [[property, value] as const]
      const resolved = substituteRecordVars(value, record)
      const fromRecord = value.includes('$record.')
      if (fromRecord && EXTERNAL_REFERENCE.test(resolved)) return []
      return [[property, resolved] as const]
    })
  )
}

/**
 * An alert dialog's `confirmText` filled from the record, every filled value
 * inert like a confirm's `matchValue`: the browser resolves `$session` in this
 * text, and only a token the author wrote may be resolved. Every road that
 * fills a component from a record (a record page, a single-record binding, a
 * row template, and the same key under `props`) fills it here.
 */
const fillConfirmText = (text: string, record: Record<string, unknown>): string =>
  substituteRecordVars(text, printableRecordFields(record), toInertTemplateValue)

/**
 * Substitute `$record.*` tokens in every string LEAF of a props map.
 *
 * Deep, and it has to be. `props` is the one surface a row template has for
 * carrying a per-row VALUE — a bar drawn at its own width has nowhere else to
 * put it, since a config page has no arithmetic and no class it could compose
 * per row — and `style` is a nested object. A top-level-only pass would leave
 * `style: { width: '$record.value' }` in the response as literal text, which is
 * the failure mode that looks most like success: the element draws, at its
 * default size.
 *
 * Enumerating the keys a value is useful in would mean the pass silently stops
 * covering each new one, so `$param` and `$record` alike reach every leaf.
 *
 * An address a request is sent to, wherever a prop carries one (a fetch
 * action's `url`, an `actionUrl`, an `uploadAction`), and an `endpoint`, take
 * each value as ONE value — a prop of that name included (`fillKeyedEntry`).
 */
export function substituteRecordInProps(
  props: Record<string, unknown>,
  record: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(props).flatMap(([key, value]) => {
      // An address the record would open and the check refuses leaves the props.
      if (isAddressProp(key) && typeof value === 'string') {
        const address = fillAddress(key, value, (str) => substituteRecordVars(str, record))
        return address === undefined ? [] : [[key, address] as const]
      }
      return [
        [
          key,
          key === 'style'
            ? substituteRecordInStyle(value, record)
            : key === 'confirmText' && typeof value === 'string'
              ? fillConfirmText(value, record)
              : fillKeyedEntry(key, value, (str, encode) =>
                  substituteRecordVars(str, record, encode)
                ),
        ] as const,
      ]
    })
  )
}

/**
 * Substitute `$record.*` tokens inside an action. A `fetch` action is filled
 * whole, as a row fills its own (`record-typed-fields.ts`): the address it
 * requests, each value ONE value of it, its body, its file name and what its
 * outcomes say. The browser holds no record for such a button, so a token left
 * here would be sent as written. A `navigate` action has its path filled from
 * any field of the record, as a row's is. Any other action has its `inputData` map
 * filled (an automation's), and is returned unchanged when it has none.
 * Non-string values pass through untouched.
 */
function substituteRecordInAction(action: unknown, record: Record<string, unknown>): unknown {
  if (action === null || typeof action !== 'object') return action
  // A clipboard copy keeps the stored value, from the record already projected
  // for its reader: a field she may not read copies as empty.
  const { type, value } = action as { readonly type?: unknown; readonly value?: unknown }
  if (type === 'clipboard' && typeof value === 'string') {
    return { ...action, value: substituteRecordVars(value, record) }
  }
  if (type === 'fetch') {
    const printable = printableRecordFields(record)
    return mapStringsFillingAddresses(action, (text, encode) =>
      substituteRecordVars(text, printable, encode)
    )
  }
  if (type === 'navigate') {
    return fillRecordIntoTypedField('action', action, (text, encode) =>
      substituteRecordVars(text, record, encode)
    )
  }
  const { inputData } = action as { inputData?: unknown }
  if (!isRecord(inputData)) return action
  const substituted = substituteRecordInInputData(inputData, record, substituteRecordVars)
  return { ...action, inputData: substituted }
}

/**
 * Substitute `$record.*` tokens inside a form's `fields[]` (today: the
 * `defaultValue` of a hidden field that carries a parent FK). Returns `undefined`
 * when `fields` is not an array (so the caller can skip the spread).
 */
function substituteRecordInFields(fields: unknown, record: Record<string, unknown>): unknown {
  if (!Array.isArray(fields)) return undefined
  return fields.map((field) => {
    if (field === null || typeof field !== 'object') return field
    const { defaultValue } = field as { defaultValue?: unknown }
    if (typeof defaultValue !== 'string') return field
    return {
      ...field,
      defaultValue: substituteRecordVars(defaultValue, record),
    }
  })
}

/**
 * Substitute `$record.*` in a `confirm` gate: the string prompt, or every string
 * of the object form, its labels included. Filled from the record the
 * page was handed, which is already projected for its reader, so a field she
 * may not read fills with nothing and never reaches the served HTML. An escaped
 * `\$record.x` prints as the token; a `$session.*` token is left for the client
 * gate, which resolves it from the caller's own session. The title and message
 * are prose and print a value formatted; the phrase keeps the stored value, so
 * it is typable from what is stored. A record VALUE filled
 * into `matchValue` is made inert (`toInertTemplateValue`), so the browser asks
 * for it exactly as written: its `$session.` text is not resolved for the
 * reader, its brackets stay, and a trailing `\` escapes no author token. A field holding an
 * object prints its own token, as it does in page text, never `[object Object]`.
 * `undefined` when the component declares no confirm.
 */
function substituteRecordInConfirm(confirm: unknown, raw: Record<string, unknown>): unknown {
  const record = printableRecordFields(raw)
  const prose = withRecordText(record)
  if (typeof confirm === 'string') return substituteRecordVars(confirm, prose)
  if (confirm === null || typeof confirm !== 'object') return undefined
  const fill = (value: unknown): unknown =>
    typeof value === 'string' ? substituteRecordVars(value, prose) : value
  // The app config was decoded at boot: an object gate is a `ConfirmObject`.
  const { title, message, input } = confirm as ConfirmObject
  const matchValue = input?.matchValue
  // Every other leaf (`confirmLabel`, `cancelLabel`, `input.label`) keeps the
  // stored value — the label naming the phrase must print what is typed.
  const stored = mapStringsDeep(confirm, (value) =>
    substituteRecordVars(value, record)
  ) as ConfirmObject
  return {
    ...stored,
    ...(title !== undefined && { title: fill(title) }),
    ...(message !== undefined && { message: fill(message) }),
    ...(matchValue !== undefined && {
      input: {
        ...stored.input,
        matchValue:
          typeof matchValue === 'string'
            ? substituteRecordVars(matchValue, record, toInertTemplateValue)
            : matchValue,
      },
    }),
  }
}

/**
 * Build the spreadable `{ action?, fields?, confirmText? }` patch for a
 * collection-template component — substituting `$record.*` in a `fetch` action
 * or another action's `inputData`, a form's `fields[].defaultValue`, an alert
 * dialog's `confirmText` (the name a reader types to confirm a delete), a
 * button's `confirm` gate, a derived breadcrumb's `currentLabel` (the record's
 * own name ending the trail) and an enumerated trail's `breadcrumbItems` labels.
 * Keys are present only when there is something to spread, so the caller can
 * `...patch` without clobbering absent fields.
 */
export function buildRecordTemplatePatch(
  component: {
    readonly action?: unknown
    readonly fields?: unknown
    readonly confirmText?: unknown
    readonly confirm?: unknown
    readonly currentLabel?: unknown
    readonly breadcrumbItems?: unknown
    readonly type?: string
    readonly items?: unknown
    readonly panels?: unknown
  },
  record: Record<string, unknown>,
  tableName?: string
): {
  action?: unknown
  fields?: unknown
  confirmText?: string
  confirm?: unknown
  currentLabel?: string
  breadcrumbItems?: unknown
  items?: unknown
  /** A button picker's filled action and its record's value (`edit-select-record.ts`). */
  readonly [key: string]: unknown
} {
  const items = withDescriptionFieldValues(component, record, tableName)
  const action = substituteRecordInAction(component.action, record)
  const fields = substituteRecordInFields(component.fields, record)
  const confirm = substituteRecordInConfirm(component.confirm, record)
  const { confirmText, currentLabel } = component
  const breadcrumbItems = substituteRecordInCrumbs(component.breadcrumbItems, record)
  const panels = substituteRecordInPanels(component.panels, record)
  return {
    ...(action !== undefined && { action }),
    ...(fields !== undefined && { fields }),
    ...(confirm !== undefined && { confirm }),
    ...(typeof confirmText === 'string' && { confirmText: fillConfirmText(confirmText, record) }),
    ...(typeof currentLabel === 'string' && {
      currentLabel: substituteRecordVars(currentLabel, withCrumbText(record)),
      ...readerZoneCurrentLabelOf(currentLabel, withCrumbText(record)),
    }),
    ...(breadcrumbItems !== undefined && { breadcrumbItems }),
    ...(items !== undefined && { items }),
    ...(panels !== undefined && { panels }),
    ...editSelectRecordPatch(component, record),
    ...avatarRungsOf(component, record),
  }
}

/**
 * What a text entry that names a `format` hands the renderer: the STORED value
 * to format, never the prose its detail would print — formatting a date already
 * written out for reading would format text. A detail that is one
 * `$record.<field>` reference carries that field's value and name, so the
 * renderer reads its zone and currency as the grid column does; any other
 * detail carries its stored-value text.
 */
function formatSourceOf(
  detail: unknown,
  format: unknown,
  record: Record<string, unknown>,
  tableName: string | undefined
): Readonly<Record<string, unknown>> {
  if (typeof format !== 'string' || typeof detail !== 'string') return {}
  const table = tableName === undefined ? {} : { _recordTable: tableName }
  if (!isRecordFieldRef(detail)) {
    return { _formatValue: substituteRecordVars(detail, record), ...table }
  }
  const fieldName = detail.slice('$record.'.length)
  return { _formatValue: record[fieldName] ?? null, _formatField: fieldName, ...table }
}

/**
 * A `description-list`'s entries filled from the bound record. An entry naming a
 * `field` carries the record's value and table on to the renderer, which draws
 * it BY ITS TYPE — the hand-off a `record-field` gets from
 * `injectRecordFieldValue`. A text entry's `detail` is prose and prints a value
 * formatted, unless it names a `format`, which reads the stored value
 * ({@link formatSourceOf}); every other string keeps the stored value. A
 * `fieldsFrom: table` entry carries every field the record holds for the
 * reader (`derivedFieldsStamp`).
 */
export function withDescriptionFieldValues(
  component: { readonly type?: string; readonly items?: unknown },
  record: Record<string, unknown>,
  tableName: string | undefined
): readonly unknown[] | undefined {
  if (component.type !== 'description-list' || !Array.isArray(component.items)) return undefined
  const prose = withRecordText(record)
  return component.items.map((item: unknown) => {
    if (item === null || typeof item !== 'object') return item
    const { field, detail, format, fieldsFrom } = item as {
      readonly field?: unknown
      readonly detail?: unknown
      readonly format?: unknown
      readonly fieldsFrom?: unknown
    }
    if (fieldsFrom === 'table') return derivedFieldsStamp(record, prose, tableName)
    return {
      ...(mapStringsDeep(item, (value) => substituteRecordVars(value, record)) as object),
      ...(typeof detail === 'string' &&
        filledDetailOf(detail, substituteRecordVars(detail, prose))),
      ...readerZoneDetailOf(detail, prose),
      ...formatSourceOf(detail, format, record, tableName),
      ...(typeof field === 'string' && fieldItemStamp(field, record, prose, tableName)),
    }
  })
}

/**
 * A component's PROSE typed field filled from the record: a confirm's title and
 * message and a breadcrumb's `currentLabel` print a value formatted, as page
 * text does. `undefined` for every other key, which keeps the stored value.
 */
export function fillProseField(
  key: string,
  value: unknown,
  record: Record<string, unknown>
): unknown {
  if (key === 'confirm') return substituteRecordInConfirm(value, record)
  if (key === 'confirmText' && typeof value === 'string') return fillConfirmText(value, record)
  if (key === 'currentLabel' && typeof value === 'string') {
    return substituteRecordVars(value, withCrumbText(record))
  }
  return undefined
}
