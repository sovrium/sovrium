/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import type { OfferedField, OfferedOperator, RowClasses, RowWords } from './condition-builder'
import type { FilterRowDraft } from './filter-rows'
import type { ReactElement } from 'react'

/**
 * The value control of a condition's row, by its field's kind and operator: a
 * select of a choice field's options or of the `within` windows, a date picker,
 * a number or text box, or the two ends of a `between`. A typed value applies
 * on Enter or when the box is left; a choice, as it is made.
 */

/** The input type a typed value of `kind` takes. */
const inputTypeOf = (kind: OfferedField['kind']): string =>
  kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'

/**
 * A typed value, held as the reader types and applied on Enter or when she
 * leaves the box. A date applies on its picker's change too: a picker has no
 * keystrokes to wait for.
 */
function TypedValue({
  initial,
  type,
  name,
  className,
  marked = true,
  onCommit,
}: {
  readonly initial: string
  readonly type: string
  readonly name: string
  readonly className: string
  readonly marked?: boolean
  readonly onCommit: (value: string) => void
}): ReactElement {
  const [draft, setDraft] = useState(initial)
  const commit = useCallback(() => onCommit(draft), [draft, onCommit])
  return (
    <input
      type={type}
      data-filter-value-input={marked ? '' : undefined}
      aria-label={name}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value)
        if (type === 'date') onCommit(event.target.value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
      onBlur={commit}
      className={className}
    />
  )
}

/** A select of `choices`, applied as soon as one is chosen. */
function ChoiceValue({
  value,
  name,
  choices,
  className,
  onCommit,
}: {
  readonly value: string
  readonly name: string
  readonly choices: readonly { readonly value: string; readonly label?: string }[]
  readonly className: string
  readonly onCommit: (value: string) => void
}): ReactElement {
  return (
    <select
      data-filter-value-input
      aria-label={name}
      value={value}
      onChange={(event) => onCommit(event.target.value)}
      className={className}
    >
      <option value="">—</option>
      {choices.map((choice) => (
        <option
          key={choice.value}
          value={choice.value}
        >
          {choice.label ?? choice.value}
        </option>
      ))}
    </select>
  )
}

/** The two ends of a `between`, From and To, each the kind's own control. */
function RangeValue({
  row,
  field,
  words,
  className,
  onCommit,
}: {
  readonly row: FilterRowDraft
  readonly field: OfferedField
  readonly words: RowWords
  readonly className: string
  readonly onCommit: (value: string) => void
}): ReactElement {
  const comma = row.value.indexOf(',')
  const [from, to] =
    comma < 0 ? [row.value, ''] : [row.value.slice(0, comma), row.value.slice(comma + 1)]
  // A number's two ends are plain boxes, so each reads as the end it is named
  // after; a date's ends keep their picker.
  const type = field.kind === 'date' ? 'date' : 'text'
  return (
    <>
      <TypedValue
        initial={from}
        type={type}
        name={words.from}
        className={className}
        marked={false}
        onCommit={(value) => onCommit(`${value},${to}`)}
      />
      <TypedValue
        initial={to}
        type={type}
        name={words.to}
        className={className}
        marked={false}
        onCommit={(value) => onCommit(`${from},${value}`)}
      />
    </>
  )
}

/** The value control a row's field and operator take. */
/** What a row's value control is drawn from. */
interface ValueControlProps {
  readonly row: FilterRowDraft
  readonly field: OfferedField
  readonly windows: readonly OfferedOperator[]
  readonly words: RowWords
  readonly classes: RowClasses
  readonly onCommitValue: (id: number, value: string) => void
}

export function ValueControl({
  row,
  field,
  windows,
  words,
  classes,
  onCommitValue,
}: ValueControlProps): ReactElement {
  const onCommit = useCallback(
    (value: string) => onCommitValue(row.id, value),
    [onCommitValue, row.id]
  )
  const name = words.value.replace('{field}', () => field.label)
  if (row.operator === 'within') {
    return (
      <ChoiceValue
        value={row.value}
        name={name}
        choices={windows}
        className={classes.control}
        onCommit={onCommit}
      />
    )
  }
  if (row.operator === 'between') {
    return (
      <RangeValue
        row={row}
        field={field}
        words={words}
        className={classes.control}
        onCommit={onCommit}
      />
    )
  }
  if (field.kind === 'select' && field.options !== undefined && field.options.length > 0) {
    return (
      <ChoiceValue
        value={row.value}
        name={name}
        choices={field.options}
        className={classes.control}
        onCommit={onCommit}
      />
    )
  }
  return (
    <TypedValue
      initial={row.value}
      type={inputTypeOf(field.kind)}
      name={name}
      className={classes.control}
      onCommit={onCommit}
    />
  )
}
