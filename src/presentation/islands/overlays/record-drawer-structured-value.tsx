/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record drawer's structured value (US-PAGES-OVERLAYS-009 CAP-3): a field
 * with a non-`text` `renderAs` renders a read-only block — json, list,
 * key-value or code — instead of an editable text input, so nested data reads
 * readably rather than mangling to `[object Object]` under `String(value)`.
 *
 * A key-value block names each key by the entry's `keyLabels`, else in
 * sentence case (`retry_after` reads « Retry after »), and reads a list of
 * plain values as a list in the page language (`a, b, and c`). The entry's
 * `valueLabels` names the plain values it prints, at any depth and each item of
 * a list, never a key; a value it leaves out prints as stored. The stored
 * value keeps its keys and its values.
 */

import { readableName } from '@/domain/models/app/auth/readable-name-service'
import { computeTableEmptyValueClasses } from '@/presentation/design/table-body-default-classes'
import { resolvePageLocale } from '../runtime/page-locale'
import type { ReactElement } from 'react'

type RawRecord = Record<string, unknown>

/** The words a key reads under: the entry's label for it, else the key in sentence case. */
type KeyLabeller = (key: string) => string

/**
 * A labeller over an entry's `keyLabels`. Own keys only: a stored key named
 * `constructor` or `toString` must not read the map's prototype.
 */
const keyLabeller =
  (keyLabels: Readonly<Record<string, string>> | undefined): KeyLabeller =>
  (key) =>
    keyLabels !== undefined && Object.hasOwn(keyLabels, key)
      ? (keyLabels[key] ?? readableName(key))
      : readableName(key)

/** The words a plain value prints as: the entry's label for it, else the value as stored. */
type ValueLabeller = (value: string) => string

/** A labeller over an entry's `valueLabels`, own keys only, like {@link keyLabeller}. */
const valueLabeller =
  (valueLabels: Readonly<Record<string, string>> | undefined): ValueLabeller =>
  (value) =>
    valueLabels !== undefined && Object.hasOwn(valueLabels, value)
      ? (valueLabels[value] ?? value)
      : value

/** The labeller of a block with no `valueLabels`: every value as stored. */
const asStored: ValueLabeller = (value) => value

/** A list holding only strings, numbers and booleans. */
const isPlainList = (value: unknown): value is ReadonlyArray<string | number | boolean> =>
  Array.isArray(value) &&
  value.every((item) => ['string', 'number', 'boolean'].includes(typeof item))

/** A list of plain values joined as a list in the page language, its values as stored. */
const joinedList = (
  values: ReadonlyArray<string | number | boolean>,
  labelOf: ValueLabeller
): string => {
  const items = values.map((value) => labelOf(String(value)))
  try {
    return new Intl.ListFormat(resolvePageLocale(), {
      type: 'conjunction',
      style: 'long',
    }).format(items)
  } catch {
    return items.join(', ')
  }
}

/** Parse a JSON string into its structured value; leave non-JSON / non-string untouched. */
function coerceStructured(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** Render a leaf readably; serialize a nested object/array instead of `[object Object]`. */
function formatScalar(value: unknown, labelOf: ValueLabeller = asStored): string {
  if (value === null || value === undefined) return ''
  if (isPlainList(value)) return joinedList(value, labelOf)
  if (typeof value === 'object') return JSON.stringify(value)
  return labelOf(String(value))
}

/** One labelled `name: value` line inside a list item or a key-value block. */
function PairLine({
  name,
  value,
}: {
  readonly name: string
  readonly value: unknown
}): ReactElement {
  return (
    <span className="text-foreground text-sm">
      <span className="text-muted-foreground">{name}</span>
      {`: ${formatScalar(value)}`}
    </span>
  )
}

/** Labelled key/value lines of one object (a list item or a key-value object). */
function renderObjectPairs(value: unknown): ReactElement[] {
  if (typeof value !== 'object' || value === null) {
    return [
      <span
        key="_scalar"
        className="text-foreground text-sm"
      >
        {formatScalar(value)}
      </span>,
    ]
  }
  return Object.entries(value as RawRecord).map(([key, val]) => (
    <PairLine
      key={key}
      name={key}
      value={val}
    />
  ))
}

/** The mark a key holding nothing prints: the dash an empty grid cell prints, muted. */
const EMPTY_MARK = <span className={computeTableEmptyValueClasses()}>—</span>

/** Whether a leaf holds nothing: absent, `null` or the empty text. */
const isEmptyLeaf = (value: unknown): boolean =>
  value === undefined || value === null || value === ''

/**
 * One `term → value` pair of a key-value block: the term above, the value under
 * it, or the empty mark. A group's pairs sit one step in (`nested`).
 */
function TermPairs({
  entries,
  labelOf,
  valueOf,
  nested = false,
}: {
  readonly entries: ReadonlyArray<readonly [string, unknown]>
  readonly labelOf: KeyLabeller
  readonly valueOf: ValueLabeller
  readonly nested?: boolean
}) {
  return (
    <dl
      className={nested ? 'border-border flex flex-col gap-3 border-l pl-3' : 'flex flex-col gap-3'}
    >
      {entries.map(([name, val]) => (
        <div
          key={name}
          className="flex flex-col gap-0.5"
        >
          <dt className="text-muted-foreground text-xs font-medium">{labelOf(name)}</dt>
          <dd className="text-foreground text-sm break-words whitespace-pre-wrap">
            {isEmptyLeaf(val) ? EMPTY_MARK : formatScalar(val, valueOf)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * An object as a key-value block: each key a term over its value, and a key
 * holding an object of its own a titled group of those — a form's section and
 * the answers under it. The plain pairs come first, then the groups, each in
 * its own order.
 */
function KeyValueBlock({
  data,
  labelOf,
  valueOf,
}: {
  readonly data: unknown
  readonly labelOf: KeyLabeller
  readonly valueOf: ValueLabeller
}): ReactElement {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return <div className="flex flex-col gap-1">{renderObjectPairs(data)}</div>
  }
  const entries = Object.entries(data as RawRecord)
  const isGroup = (val: unknown): val is RawRecord =>
    typeof val === 'object' && val !== null && !Array.isArray(val)
  const pairs = entries.filter(([, val]) => !isGroup(val))
  const groups = entries.filter((entry): entry is [string, RawRecord] => isGroup(entry[1]))
  return (
    <div className="flex flex-col gap-3">
      {pairs.length > 0 && (
        <TermPairs
          entries={pairs}
          labelOf={labelOf}
          valueOf={valueOf}
        />
      )}
      {groups.map(([title, group]) => (
        <div
          key={title}
          role="group"
          aria-label={labelOf(title)}
          className="flex flex-col gap-1"
        >
          <p className="text-muted-foreground text-xs font-medium">{labelOf(title)}</p>
          <TermPairs
            entries={Object.entries(group)}
            labelOf={labelOf}
            valueOf={valueOf}
            nested
          />
        </div>
      ))}
    </div>
  )
}

const PRE_CLASS = 'text-foreground overflow-auto text-sm'

/** Array-of-objects → a readable `<ul>` list, one labelled item per element. */
function StructuredList({ data }: { readonly data: unknown }): ReactElement {
  if (!Array.isArray(data)) {
    return <pre className={PRE_CLASS}>{JSON.stringify(data, undefined, 2)}</pre>
  }
  return (
    <ul className="flex flex-col gap-2">
      {data.map((item, index) => (
        <li
          key={index}
          className="border-border flex flex-col gap-1 rounded border p-2"
        >
          {renderObjectPairs(item)}
        </li>
      ))}
    </ul>
  )
}

/** Render a field value via its `renderAs` selector. */
export function StructuredValue({
  renderAs,
  value,
  keyLabels,
  valueLabels,
}: {
  readonly renderAs: string
  /** The stored value; a JSON string is parsed into the structure it holds. */
  readonly value: unknown
  /** A key-value block's words for its keys, already resolved server-side. */
  readonly keyLabels?: Readonly<Record<string, string>> | undefined
  /** A key-value block's words for the plain values it prints, already resolved server-side. */
  readonly valueLabels?: Readonly<Record<string, string>> | undefined
}): ReactElement {
  const data = coerceStructured(value)
  if (renderAs === 'list') return <StructuredList data={data} />
  if (renderAs === 'key-value') {
    return (
      <KeyValueBlock
        data={data}
        labelOf={keyLabeller(keyLabels)}
        valueOf={valueLabeller(valueLabels)}
      />
    )
  }
  if (renderAs === 'code') {
    return (
      <pre className={PRE_CLASS}>
        {typeof data === 'string' ? data : JSON.stringify(data, undefined, 2)}
      </pre>
    )
  }
  // `json` (and any future structured default): pretty-print as indented JSON.
  return <pre className={PRE_CLASS}>{JSON.stringify(data, undefined, 2)}</pre>
}
