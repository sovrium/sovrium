/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read one flow collection of a YAML text (`{ … }` or `[ … ]`, over one line or
 * many, JSON included) as offsets: where it closes, and where each of its own
 * entries starts and ends.
 *
 * Offsets rather than values, because the reader is asked by an editor: an
 * entry that does not change is copied as the person wrote it, its quotes, its
 * inner spacing and its nested collections included. The comments between the
 * entries are kept beside the entry they belong to. Nested collections are
 * walked over, never opened. Text no YAML reader would accept is `undefined`.
 */

/** A stretch of the text, `[start, end)`. */
export interface TextSpan {
  readonly start: number
  readonly end: number
}

/** One entry of a flow collection: a `key: value` pair, or an item of a list. */
export interface FlowEntry extends TextSpan {
  /** The key as written, quotes included; `undefined` for an item of a list. */
  readonly key: TextSpan | undefined
  /** What follows the key, or the whole item; `undefined` when a key holds nothing. */
  readonly value: TextSpan | undefined
  /** The comment lines, and the blank lines between two entries (`''`), written above it. */
  readonly above: readonly string[]
  /** The comment closing its line. */
  readonly beside: string | undefined
}

/** A flow collection: `end` is the offset after its closing bracket. */
export interface FlowCollection extends TextSpan {
  readonly kind: 'mapping' | 'sequence'
  readonly entries: readonly FlowEntry[]
  /** The comments written after the last entry. */
  readonly below: readonly string[]
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the scan walks the text once by index and appends each entry as it completes; a functional fold would copy the entries read so far at each token, and recursion would exhaust the stack on a whole configuration written as one collection */

/** An entry being read. */
interface OpenEntry {
  start: number
  end: number
  keyEnd: number | undefined
  valueStart: number | undefined
  above: string[]
  beside: string | undefined
  /** The comments on the lines after it, when no comma follows it. */
  later: string[]
}

const newEntry = (above: string[]): OpenEntry => ({
  start: -1,
  end: -1,
  keyEnd: undefined,
  valueStart: undefined,
  above,
  beside: undefined,
  later: [],
})

const closed = (entry: Readonly<OpenEntry>, isMapping: boolean): FlowEntry => {
  const { start, end, keyEnd, valueStart, above, beside } = entry
  const isBareKey = isMapping && keyEnd === undefined
  return {
    start,
    end,
    key: isMapping ? { start, end: keyEnd ?? end } : undefined,
    value: isBareKey || valueStart === undefined ? undefined : { start: valueStart, end },
    above,
    beside,
  }
}

/** One token of the text: what it is, and the offset after it. */
interface Token {
  readonly kind: 'space' | 'comment' | 'comma' | 'colon' | 'open' | 'close' | 'quoted' | 'run'
  readonly end: number
}

/** What each token opens with, tried in this order. */
const TOKENS: readonly (readonly [Token['kind'], RegExp])[] = [
  ['space', /\s+/y],
  ['comment', /#[^\n]*/y],
  ['comma', /,/y],
  ['open', /[{[]/y],
  ['close', /[}\]]/y],
  ['quoted', /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|'[^']*(?:''[^']*)*'/y],
  // A `:` belongs to an unquoted run unless a space or a bracket follows it.
  ['run', /(?:[^\s,[\]{}:]+|:(?![\s,[\]{}]|$))+/y],
  ['colon', /:/y],
]

/**
 * The token at `index`; `undefined` at the end of the text, or on a quote
 * nothing closes. `previous` is the last one that was not a space: a quote
 * inside an unquoted run is a letter of it, and a `:` right after a quoted text
 * is the key's, with no space after it.
 */
const tokenAt = (text: string, index: number, previous: Token['kind']): Token | undefined => {
  const char = text[index] ?? ''
  if (previous === 'quoted' && char === ':') return { kind: 'colon', end: index + 1 }
  const isQuote = previous !== 'run' && /["']/.test(char)
  const skipped = isQuote ? 'run' : 'quoted'
  return TOKENS.values()
    .filter(([kind]) => kind !== skipped)
    .map(([kind, pattern]): Token => {
      pattern.lastIndex = index
      return { kind, end: pattern.test(text) ? pattern.lastIndex : index }
    })
    .find(({ end }) => end > index)
}

/** Reads the entries of one collection, one token at a time. */
class FlowReader {
  /** The offset of the next token. */
  index: number
  /** The last token read that was not a space or a comment. */
  previous: Token['kind'] = 'open'
  /** How many brackets are open: none once the collection is closed. */
  depth = 1
  private readonly entries: FlowEntry[] = []
  private pending: string[] = []
  private entry: OpenEntry = newEntry([])
  /** Whether the line being read is the one the last token ended on. */
  private isOnEntryLine = false

  constructor(
    private readonly text: string,
    private readonly start: number,
    private readonly isMapping: boolean
  ) {
    this.index = start + 1
  }

  /** Take the next token. What a nested collection holds is walked over: its end lengthens the entry. */
  take({ kind, end }: Token): void {
    const start = this.index
    this.index = end
    if (kind === 'close') this.depth -= 1
    if (this.depth === 0) this.finish()
    if (this.depth === 1) this.read(kind, start, end)
    if (kind === 'open') this.depth += 1
    if (kind !== 'space' && kind !== 'comment') this.previous = kind
  }

  /** The collection read, once closed; `undefined` when another bracket closed it. */
  collection(): FlowCollection | undefined {
    if ((this.text[this.index - 1] === '}') !== this.isMapping) return undefined
    return {
      kind: this.isMapping ? 'mapping' : 'sequence',
      start: this.start,
      end: this.index,
      entries: this.entries,
      below: this.pending.filter((line) => line !== ''),
    }
  }

  private read(kind: Token['kind'], start: number, end: number): void {
    switch (kind) {
      case 'space':
        return this.space(start, end)
      case 'comment':
        return this.comment(this.text.slice(start, end).trimEnd())
      case 'comma':
        return this.finish()
      case 'colon':
        return this.colon(start)
      case 'open':
      case 'close':
      case 'quoted':
      case 'run':
        return this.token(start, end)
    }
  }

  private space(start: number, end: number): void {
    const breaks = this.text.slice(start, end).split('\n').length - 1
    if (breaks > 0) this.isOnEntryLine = false
    if (breaks > 1 && this.entry.start === -1 && this.entries.length > 0) this.pending.push('')
  }

  private comment(said: string): void {
    const { entry } = this
    const last = this.entries.at(-1)
    const isRead = entry.start !== -1 && (!this.isMapping || entry.valueStart !== undefined)
    if (isRead && this.isOnEntryLine) entry.beside = said
    else if (isRead) entry.later.push(said)
    else if (entry.start === -1 && this.isOnEntryLine && last !== undefined)
      this.entries[this.entries.length - 1] = { ...last, beside: said }
    else this.pending.push(said)
  }

  /** The `:` after a key. A list item holding one (`[a: 1]`) is kept whole. */
  private colon(index: number): void {
    const { entry } = this
    if (this.isMapping && entry.keyEnd === undefined && entry.start !== -1) {
      entry.keyEnd = entry.end
      return
    }
    this.token(index, index + 1)
  }

  private token(start: number, end: number): void {
    const { entry } = this
    if (entry.start === -1) {
      entry.start = start
      if (!this.isMapping) entry.valueStart = start
    } else if (entry.keyEnd !== undefined && entry.valueStart === undefined) {
      entry.valueStart = start
    }
    entry.end = end
    entry.beside = undefined
    entry.later = []
    this.isOnEntryLine = true
  }

  /** The end of an entry: a comma, or the closing bracket. */
  private finish(): void {
    const { entry } = this
    if (entry.start === -1) return
    this.entries.push(closed({ ...entry, above: this.pending }, this.isMapping))
    this.pending = entry.later
    this.entry = newEntry([])
  }
}

/** The flow collection opening at `start` of `text`, or `undefined` when none reads there. */
export const scanFlow = (text: string, start: number): FlowCollection | undefined => {
  const opening = text[start]
  if (opening !== '{' && opening !== '[') return undefined
  const reader = new FlowReader(text, start, opening === '{')
  while (reader.depth > 0) {
    const token = tokenAt(text, reader.index, reader.previous)
    if (token === undefined) return undefined
    reader.take(token)
  }
  return reader.collection()
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- end of the scan */
