/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ValueControl } from './filter-row-value'
import type { FilterRowDraft } from './filter-rows'
import type { ReactElement, RefObject } from 'react'

/**
 * One condition's row of the rows panel: a group named « Condition N » holding
 * a Field select (the fields the server offers this reader), an Operator select
 * (the operators of that field's kind, the server's closed list), the value
 * control the kind takes, and « Remove condition ». From the second row on it
 * opens with the « and / or » of the whole set: the second row carries the
 * choice, later rows read the chosen word.
 *
 * Part of the panel's lazy chunk, so it imports nothing the bar's own chunk
 * holds: the words, the offered fields and the classes arrive as props, and
 * the only module it shares with the bar is a type.
 *
 * A complete row applies at once: a choice in a select applies it, and a typed
 * value applies on Enter or when the reader leaves the box, never at each
 * keystroke, so the subscribers read once per condition she means.
 */

/** An operator as the row offers it: its token and its words. */
export interface OfferedOperator {
  readonly value: string
  readonly label: string
}

/** A field as the row offers it, its operators worded in the page language. */
export interface OfferedField {
  readonly name: string
  readonly label: string
  readonly kind: 'text' | 'number' | 'date' | 'select'
  readonly options?: readonly { readonly value: string; readonly label?: string }[]
  readonly operators: readonly OfferedOperator[]
}

/** The panel's words in the page language. */
export interface RowWords {
  readonly condition: string
  readonly field: string
  readonly operator: string
  readonly value: string
  readonly removeCondition: string
  readonly combine: string
  readonly and: string
  readonly or: string
  readonly from: string
  readonly to: string
  readonly addCondition: string
  readonly reset: string
}

/** The panel's classes, resolved by the bar. */
export interface RowClasses {
  readonly rows: string
  readonly row: string
  readonly lead: string
  readonly combine: string
  readonly control: string
  readonly remove: string
  readonly addRow: string
  readonly reset: string
  readonly footer: string
}

/** What a row changes, by its id. */
export interface RowEdits {
  readonly onChooseField: (id: number, name: string) => void
  readonly onChooseOperator: (id: number, operator: string) => void
  readonly onCommitValue: (id: number, value: string) => void
  readonly onRemoveRow: (id: number) => void
  readonly onCombinator: (combinator: 'and' | 'or') => void
}

interface FilterRowProps extends RowEdits {
  readonly row: FilterRowDraft
  readonly index: number
  readonly combinator: 'and' | 'or'
  readonly fields: readonly OfferedField[]
  readonly windows: readonly OfferedOperator[]
  readonly words: RowWords
  readonly classes: RowClasses
  readonly fieldRef?: RefObject<HTMLSelectElement | null>
}

/** The cross of « Remove condition »: lucide's `x`. */
function CrossGlyph(): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-3.5"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

/** The row's lead: nothing on the first row, the choice on the second, its word after. */
function Lead({
  index,
  combinator,
  words,
  classes,
  onCombinator,
}: Pick<
  FilterRowProps,
  'index' | 'combinator' | 'words' | 'classes' | 'onCombinator'
>): ReactElement {
  if (index === 0) return <span className={classes.lead} />
  if (index > 1) return <span className={classes.lead}>{words[combinator]}</span>
  return (
    <select
      data-filter-combinator
      aria-label={words.combine}
      value={combinator}
      onChange={(event) => onCombinator(event.target.value === 'or' ? 'or' : 'and')}
      className={classes.combine}
    >
      <option value="and">{words.and}</option>
      <option value="or">{words.or}</option>
    </select>
  )
}

/** The row's Field select: the offered fields, by their label. */
function FieldSelect({
  row,
  fields,
  words,
  classes,
  fieldRef,
  onChooseField,
}: Pick<
  FilterRowProps,
  'row' | 'fields' | 'words' | 'classes' | 'fieldRef' | 'onChooseField'
>): ReactElement {
  return (
    <select
      ref={fieldRef}
      data-filter-field-select
      aria-label={words.field}
      value={row.field ?? ''}
      onChange={(event) => onChooseField(row.id, event.target.value)}
      className={classes.control}
    >
      <option value="">—</option>
      {fields.map((offered) => (
        <option
          key={offered.name}
          value={offered.name}
          data-filter-field-option={offered.name}
        >
          {offered.label}
        </option>
      ))}
    </select>
  )
}

/** The row's Operator select: its field's operators, none before a field is chosen. */
function OperatorSelect({
  row,
  field,
  words,
  classes,
  onChooseOperator,
}: Pick<FilterRowProps, 'row' | 'words' | 'classes' | 'onChooseOperator'> & {
  readonly field: OfferedField | undefined
}): ReactElement {
  return (
    <select
      data-filter-operator-select
      aria-label={words.operator}
      value={row.operator ?? ''}
      disabled={field === undefined}
      onChange={(event) => onChooseOperator(row.id, event.target.value)}
      className={classes.control}
    >
      {field === undefined && <option value="">—</option>}
      {field?.operators.map((operator) => (
        <option
          key={operator.value}
          value={operator.value}
          data-filter-operator-option={operator.value}
        >
          {operator.label}
        </option>
      ))}
    </select>
  )
}

/** One condition's row. */
export function FilterRow(props: FilterRowProps): ReactElement {
  const { row, index, fields, words, classes } = props
  const field = fields.find((candidate) => candidate.name === row.field)
  return (
    <div
      role="group"
      aria-label={words.condition.replace('{n}', () => String(index + 1))}
      data-filter-row
      data-slot="filter-bar-row"
      className={classes.row}
    >
      <Lead {...props} />
      <FieldSelect {...props} />
      <OperatorSelect
        {...props}
        field={field}
      />
      {field !== undefined && (
        <ValueControl
          // A new field or operator starts the value again, its typed draft too.
          key={`${field.name}:${row.operator ?? ''}`}
          {...props}
          field={field}
        />
      )}
      <button
        type="button"
        aria-label={words.removeCondition}
        data-slot="button"
        data-variant="ghost"
        onClick={() => props.onRemoveRow(row.id)}
        className={classes.remove}
      >
        <CrossGlyph />
      </button>
    </div>
  )
}
