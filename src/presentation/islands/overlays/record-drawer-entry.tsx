/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useQueryClient } from '@tanstack/react-query'
import { withDisplayLabels } from '@/domain/models/app/pages/substitute-record-vars'
import { readRecordPath } from '@/domain/models/app/tables/record-path-service'
import { useFieldLineIds } from '../parts/crud-form/field-id-scope'
import { AiRefinementMarker } from '../runtime/ai-refinement-marker'
import { readAiRefinementStatus } from '../runtime/ai-refinement-status'
import { RecordButton, type RecordButtonConfig } from '../runtime/record-button'
import { ChoiceField } from './record-drawer-choice-input'
import { isChoiceField, isLinkField } from './record-drawer-choices'
import { entryProps } from './record-drawer-entry-field'
import { isStructured } from './record-drawer-field'
import { LinkField } from './record-drawer-link-input'
import { ReadOnlyValue } from './record-drawer-read-only-value'
import { StructuredValue } from './record-drawer-structured-value'
import { TypedField } from './record-drawer-typed-input'
import type { RecordDrawerField, RawRecord } from './record-drawer-field'
import type { ReactElement, ReactNode } from 'react'

/**
 * One record-drawer entry as the reader sees it: its heading and guidance,
 * its control or read-only value, a structured block for nested data, the
 * AI refinement status and a field-level button.
 */

/**
 * The entry's heading: its resolved display name, or the RAW `name` verbatim.
 *
 * Raw on purpose — humanizing here would restyle every panel heading in every
 * already-shipped app with no config edit. The form control's fallback humanizes
 * and this one does not; that difference is the contract, not an oversight.
 */
function entryLabel(field: RecordDrawerField): string {
  return field.label ?? field.name
}

/** One entry's guidance line, or nothing when the entry carries no description. */
function EntryDescription({ field }: { readonly field: RecordDrawerField }) {
  const { description } = useFieldLineIds(field.name)
  if (field.description === undefined) return undefined
  return (
    <span
      id={description}
      className="text-muted-foreground text-sm"
    >
      {field.description}
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// CAP-3 — structured field display
// ──────────────────────────────────────────────────────────────────────────────

/** A read-only structured field block (never a text input) — for a `renderAs` field. */
export function StructuredFieldDisplay({
  field,
  value,
}: {
  readonly field: RecordDrawerField
  readonly value: unknown
}): ReactElement {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{entryLabel(field)}</span>
      <StructuredValue
        renderAs={field.renderAs ?? 'json'}
        keyLabels={field.keyLabels}
        valueLabels={field.valueLabels}
        value={value}
      />
      <EntryDescription field={field} />
    </div>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// Editable text field
// ──────────────────────────────────────────────────────────────────────────────

/** What one editable entry is drawn from. */
interface FieldInputProps {
  readonly field: RecordDrawerField
  readonly value: string
  /** The record has not loaded yet — the control is inert until it has. */
  readonly disabled: boolean
  readonly onChange: (name: string, value: string) => void
  /** Why the value was refused, when it was. */
  readonly error?: string | undefined
  /** Every value of the record as edited so far: what a link's `selection` reads. */
  readonly values?: Readonly<Record<string, string>>
  /** The value as the records API answered it: an attachment's addresses ride on it. */
  readonly stored?: unknown
}

/** A single schema-derived editable form control (one per editable non-structured field). */
export function FieldInput({
  field,
  value,
  disabled,
  onChange,
  error,
  values,
  stored,
}: FieldInputProps): ReactElement {
  if (isLinkField(field)) {
    return (
      <LinkField
        field={field}
        label={entryLabel(field)}
        value={value}
        disabled={disabled}
        onChange={onChange}
        error={error}
        {...(values && { values })}
      >
        <EntryDescription field={field} />
      </LinkField>
    )
  }
  if (isChoiceField(field)) {
    return (
      <ChoiceField
        field={field}
        label={entryLabel(field)}
        value={value}
        disabled={disabled}
        onChange={onChange}
        error={error}
      >
        <EntryDescription field={field} />
      </ChoiceField>
    )
  }
  return (
    <TypedField
      field={field}
      label={entryLabel(field)}
      value={value}
      disabled={disabled}
      onChange={onChange}
      error={error}
      stored={stored}
      {...(values && { values })}
    >
      <EntryDescription field={field} />
    </TypedField>
  )
}

/**
 * One entry of a READ-ONLY drawer (a system-detail binding, or a `canEdit:
 * false` drawer): its heading a term of the drawer's description list, and its
 * value the detail after it.
 */
export function ReadOnlyEntry({
  field,
  children,
}: {
  readonly field: RecordDrawerField
  readonly children: ReactNode
}): ReactElement {
  return (
    <div {...entryProps(field.name)}>
      <dt className="text-muted-foreground">{entryLabel(field)}</dt>
      <dd className="flex flex-col gap-1">{children}</dd>
    </div>
  )
}

/**
 * A read-only entry's value: a `data-field`-tagged span, drawn as the grid
 * draws the same field (queryable / maskable), never a disabled text input.
 */
function ReadOnlyFieldValue({
  field,
  value,
}: {
  readonly field: RecordDrawerField
  readonly value: unknown
}): ReactElement {
  return (
    <span
      data-field={field.name}
      className="text-foreground"
    >
      <ReadOnlyValue
        type={field.type}
        value={value}
        label={entryLabel(field)}
        {...{ currency: field.currency, decimalMark: field.decimalMark }}
        weekday={field.weekday}
        timeZone={field.timeZone}
        format={field.format}
        paints={field.paints}
        valueLabels={field.valueLabels}
      />
    </span>
  )
}

/**
 * The AI refinement status beside a value that has one, and a reviewed
 * field's waiting proposal as text. The drawer offers no Accept or Dismiss.
 */
export function RefinementStatus({
  record,
  field,
}: {
  readonly record: RawRecord
  readonly field: RecordDrawerField
}): ReactElement {
  // An AI-computed value whose refinement failed reads exactly like a refined
  // one. The status rides in on the very response this drawer already parsed,
  // so nothing new is fetched to say so — and the drawer has room to say it.
  return (
    <AiRefinementMarker
      status={readAiRefinementStatus(record, field.name)}
      placement="inline"
    />
  )
}

/** A button field: an action on the loaded record, never an input. */
export function FieldButton({
  field,
  config,
  record,
  table,
  strings,
}: {
  readonly field: RecordDrawerField
  readonly config: RecordButtonConfig
  readonly record: RawRecord
  readonly table?: string
  /** The `action.*` words in the page language, where they differ from English. */
  readonly strings?: Readonly<Record<string, string>>
}): ReactElement {
  // A run that wrote the record is shown in the open sheet: its record is read again.
  const queryClient = useQueryClient()
  const reread = () =>
    void queryClient.invalidateQueries({ queryKey: ['record-drawer', 'table-record'] })
  return (
    <RecordButton
      config={config}
      fieldName={field.name}
      record={record}
      onInvoked={reread}
      {...(table === undefined ? {} : { table })}
      {...(strings === undefined ? {} : { strings })}
      {...(record['id'] === undefined ? {} : { recordId: String(record['id']) })}
    />
  ) as ReactElement
}

/**
 * A write-only entry: its heading and whether a value is set, read from the
 * loaded record's `_writeOnly` block — nothing until the record has arrived.
 * In a read-only sheet it is a term and its detail of the sheet's description
 * list, like every other field there; the stored value is never drawn.
 */
export function PresenceEntry({
  field,
  presence,
  record,
  readOnly = false,
}: {
  readonly field: RecordDrawerField
  readonly presence: NonNullable<RecordDrawerField['presence']>
  readonly record: RawRecord
  readonly readOnly?: boolean
}): ReactElement {
  const stored = (record['_writeOnly'] as Readonly<Record<string, unknown>> | undefined)?.[
    field.name
  ]
  const text = stored === undefined ? '' : stored === true ? presence.set : presence.unset
  if (readOnly) {
    return (
      <ReadOnlyEntry field={field}>
        <span
          data-field={field.name}
          className="text-foreground"
        >
          {text}
        </span>
      </ReadOnlyEntry>
    )
  }
  return (
    <div {...entryProps(field.name)}>
      <span className="text-muted-foreground">{entryLabel(field)}</span>
      <span
        data-field={field.name}
        className="text-foreground"
      >
        {text}
      </span>
    </div>
  )
}

/** What a read-only entry's detail holds: an action, a structured block or the value. */
export function ReadOnlyDetail({
  field,
  record,
  table,
}: {
  readonly field: RecordDrawerField
  readonly record: RawRecord
  readonly table?: string
}): ReactElement {
  if (field.button) {
    return (
      <FieldButton
        field={field}
        config={field.button}
        record={record}
        {...(table === undefined ? {} : { table })}
      />
    )
  }
  if (isStructured(field)) {
    return (
      <>
        <StructuredValue
          renderAs={field.renderAs ?? 'json'}
          keyLabels={field.keyLabels}
          valueLabels={field.valueLabels}
          value={readRecordPath(record, field.name)}
        />
        <EntryDescription field={field} />
      </>
    )
  }
  return (
    <>
      <ReadOnlyFieldValue
        field={field}
        value={readRecordPath(withDisplayLabels(record), field.name)}
      />
      <EntryDescription field={field} />
      <RefinementStatus
        record={record}
        field={field}
      />
    </>
  )
}

/**
 * The visible mark beside a value an AI field wrote. Text, not an image: the
 * AI refinement status beside it is the `role="img"` badge, and the two say
 * different things — who wrote the value, and how its refinement went.
 */
function AiValueMark({ type }: { readonly type: string }): ReactElement | undefined {
  if (!type.startsWith('ai-')) return undefined
  return (
    <span
      data-ai-value=""
      className="border-border text-muted-foreground rounded border px-1 text-xs font-medium"
    >
      AI
    </span>
  )
}

/**
 * An editable drawer's entry for a field the reader does not write — one her
 * role may not write, or a computed, AI or stamped one: its heading, then its
 * value as a read-only drawer draws it, never an input.
 */
export function ReadValueEntry({
  field,
  record,
  table,
}: {
  readonly field: RecordDrawerField
  readonly record: RawRecord
  readonly table?: string
}): ReactElement {
  return (
    <div {...entryProps(field.name)}>
      <span className="text-muted-foreground flex items-center gap-2">
        {entryLabel(field)}
        <AiValueMark type={field.type} />
      </span>
      <ReadOnlyDetail
        field={field}
        record={record}
        {...(table === undefined ? {} : { table })}
      />
    </div>
  )
}
