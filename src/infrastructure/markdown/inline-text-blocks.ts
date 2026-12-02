/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a line of guidance takes beyond markdown-it's inline rules: the
 * `++underline++` inline rule, and the bulleted and numbered lists drawn
 * around the inline renderer's output.
 *
 * The rule is written here rather than taken from a plugin: it is the one span
 * the subset adds, and its reading (`underlineAt`) is shared with the plain
 * text of a page's meta description. The lists are read by line
 * (`splitTextBlocks`), not by markdown-it's list rule, because a guidance list
 * never nests, may follow a plain line with no blank line between, and ends at
 * the first plain line.
 */

import {
  splitTextBlocks,
  underlineAt,
  underlineMarksOf,
  type TextBlock,
  type UnderlineMarks,
} from '@/domain/kernel/markdown/text-blocks'

/** The slice of markdown-it's inline state the underline rule reads and moves. */
export interface UnderlineState {
  readonly src: string
  pos: number
  posMax: number
  push(type: string, tag: string, nesting: number): unknown
  readonly md: { readonly inline: { tokenize(state: UnderlineState): void } }
  /** The render's own environment, where the marks of its text are kept for its other spans. */
  readonly env?: Record<string, unknown>
}

/** Where the marks of the text being rendered are kept in its environment. */
const MARKS_KEY = 'sovriumUnderlineMarks'

/**
 * The underline marks of `state.src`, read once per rendered text and kept in
 * the render's environment, so each opener costs a binary search rather than a
 * scan of its line.
 */
const marksOf = (state: UnderlineState): UnderlineMarks => {
  const kept = state.env?.[MARKS_KEY] as
    { readonly src: string; readonly marks: UnderlineMarks } | undefined
  if (kept?.src === state.src) return kept.marks
  const marks = underlineMarksOf(state.src)
  if (state.env !== undefined) state.env[MARKS_KEY] = { src: state.src, marks }
  return marks
}

/**
 * The `underline` inline rule: `++text++` on one line becomes `<u>text</u>`,
 * its words still read by the other inline rules (bold, links, code).
 */
export const underlineRule = (state: UnderlineState, silent: boolean): boolean => {
  if (!state.src.startsWith('++', state.pos)) return false
  const span = underlineAt(state.src, state.pos, marksOf(state))
  if (span === undefined || span.end > state.posMax) return false
  if (!silent) {
    const max = state.posMax
    state.pos = span.inner
    state.posMax = span.close
    // eslint-disable-next-line no-restricted-syntax -- markdown-it's token stream is pushed through its own state API, not an array of ours
    state.push('u_open', 'u', 1)
    state.md.inline.tokenize(state)
    // eslint-disable-next-line no-restricted-syntax -- markdown-it's token stream is pushed through its own state API, not an array of ours
    state.push('u_close', 'u', -1)
    state.posMax = max
  }
  state.pos = span.end
  return true
}

/** One block as HTML, each line of it rendered by `inline`. */
const blockHtml = (block: TextBlock, inline: (source: string) => string): string => {
  if (block.kind === 'text') return `<p>${inline(block.source)}</p>`
  const items = block.items.map((item) => `<li>${inline(item)}</li>`).join('')
  if (block.kind === 'bullets') return `<ul>${items}</ul>`
  return block.start === 1
    ? `<ol>${items}</ol>`
    : `<ol start="${String(block.start)}">${items}</ol>`
}

/**
 * `source` as HTML: exactly `inline(source)` when it holds no list line, so a
 * text written before lists existed renders byte for byte as it did; else each
 * run of plain lines a `<p>` and each list a `<ul>` or an `<ol>`.
 */
export const renderTextBlocks = (source: string, inline: (source: string) => string): string => {
  const blocks = splitTextBlocks(source)
  const [only] = blocks
  if (blocks.length === 1 && only?.kind === 'text') return inline(source)
  return blocks.map((block) => blockHtml(block, inline)).join('')
}
