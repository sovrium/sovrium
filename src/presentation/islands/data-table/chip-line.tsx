/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One line of chips: the chips that fit the column, then a « +N » chip
 * counting the values it does not show and naming them. Every cell that draws
 * several values as chips draws them here — linked records, a multi-select's
 * options, an array's entries, AI tags, a sheet's names, several files.
 *
 * A grid row is one line. Wrapped chips grew a 36px row to 49–83px, so the
 * line is measured instead: every chip is drawn once to learn its width, then
 * the ones past the column's edge leave, and the « +N » chip takes their place.
 * A chip that leaves the line stays in the document, hidden: the value is
 * still one chip per entry, never a count standing in for what it counts.
 *
 * The line sits in a one-track grid sized `minmax(0, <natural width>)`: the
 * column still asks the table for room for every chip (the max-content the
 * auto table layout reads), but never refuses to narrow (its min-content is 0).
 * The natural width is measured with every chip present and kept, so hiding a
 * chip never shrinks what the column asks for, which would narrow it again.
 *
 * Only the chips are a `span` inside a `span`, as a cell's chips always were:
 * the frame and the holder of the hidden chips are `div`s, so a reading of the
 * cell's chips (`span > span`) finds the chips and nothing around them.
 *
 * A phone row is not a grid row: its item grows with what it holds, so there
 * (`ChipsWrapContext`) the chips wrap, every one of them drawn.
 */

import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  computeArrayChipClasses,
  computeArrayChipsWrapClasses,
  computeChipLineClasses,
  computeLinkedRecordPillClasses,
} from '../../design/cell-affordances-default-classes'
import { chipWordsClasses } from './chip-words'
import { ChipsWrapContext } from './chip-wrap-context'
import type { ReactNode, RefObject } from 'react'

type Fit = {
  /** The values this fit was measured for. */
  readonly key: string
  /** Chips drawn. */
  readonly shown: number
  /** The line's width with every chip on it, in px. */
  readonly natural: number
}

const fitCount = (
  widths: readonly number[],
  available: number,
  moreWidth: number,
  gap: number
): number => {
  const all = widths.reduce((sum, width, i) => sum + width + (i > 0 ? gap : 0), 0)
  if (all <= available + 0.5) return widths.length
  const room = available - moreWidth - gap
  const fitted = widths.reduce(
    (acc, width, i) => {
      const end = acc.end + width + (i > 0 ? gap : 0)
      return acc.open && end <= room
        ? { end, count: acc.count + 1, open: true }
        : { ...acc, open: false }
    },
    { end: 0, count: 0, open: true }
  )
  // The first chip always stays: it shrinks and truncates rather than leave
  // a cell showing nothing but a count.
  return Math.max(1, fitted.count)
}

/**
 * A chip its column cuts names its full value as its title; a chip that fits
 * carries none, as a cell that fits carries none. Every chip is read before
 * any is written, so the line lays out once, and a title already right stays.
 */
function nameClippedChips(line: HTMLElement): void {
  const names = Array.from(
    line.querySelectorAll<HTMLElement>(':scope > [data-chip-text]'),
    (chip) => ({
      chip,
      title: chip.scrollWidth > chip.clientWidth + 1 ? (chip.textContent ?? '') : undefined,
    })
  )
  names.forEach(({ chip, title }) => {
    if (chip.getAttribute('title') === (title ?? null)) return
    if (title === undefined) chip.removeAttribute('title')
    else chip.setAttribute('title', title)
  })
}

/**
 * The fit of one line of chips for `key`: the chips' widths are read on the
 * render where `key` is new (no fit yet, so every chip is drawn), then each
 * resize of the line fits them again from those widths.
 */
function useChipFit(
  key: string,
  total: number
): { readonly lineRef: RefObject<HTMLSpanElement | null>; readonly fit: Fit | undefined } {
  const lineRef = useRef<HTMLSpanElement>(null)
  const measureRef = useRef<() => void>(() => undefined)
  const [fit, setFit] = useState<Fit | undefined>(undefined)
  const current = fit?.key === key ? fit : undefined

  useLayoutEffect(() => {
    const line = lineRef.current
    if (line === null) return undefined
    const widths = Array.from(line.children).map((chip) => chip.getBoundingClientRect().width)
    const gap = parseFloat(window.getComputedStyle(line).columnGap) || 0
    const natural = Math.ceil(line.scrollWidth)
    const measure = (): void => {
      nameClippedChips(line)
      const more = line.querySelector<HTMLElement>('[data-chip-more]')
      const moreWidth = more === null ? 32 : more.getBoundingClientRect().width
      const shown = fitCount(widths, line.clientWidth, moreWidth, gap)
      setFit((prev) =>
        prev?.key === key && prev.shown === shown && prev.natural === natural
          ? prev
          : { key, shown, natural }
      )
    }
    measureRef.current = measure
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(line)
    return () => observer.disconnect()
  }, [key])

  // The « +N » chip's own width is known only once it is drawn: measure again.
  const shownNow = current?.shown
  useLayoutEffect(() => {
    if (shownNow !== undefined && shownNow < total) measureRef.current()
    if (lineRef.current !== null) nameClippedChips(lineRef.current)
  }, [shownNow, total])

  return { lineRef, fit: current }
}

export interface ChipLineProps {
  /** Each chip's text, in order: what the « +N » chip names for the hidden ones. */
  readonly names: readonly string[]
  /** The chips, one per name, already keyed. */
  readonly chips: readonly ReactNode[]
  /** The « +N » chip's class: the chips' own. */
  readonly moreClassName: string
  /** Marks the « +N » chip carries besides its own (`data-linked-more`). */
  readonly moreMarks?: Readonly<Record<string, string>>
  /** The container the chips wrap in on a phone row. */
  readonly wrapClassName: string
  /** The space between two chips on the line. */
  readonly gap?: 'gap-1' | 'gap-1.5'
}

/** Draw `chips` as one line, with a « +N » chip for those past the column's edge. */
export function ChipLine(props: ChipLineProps): ReactNode {
  const { names, chips } = props
  const wraps = useContext(ChipsWrapContext)
  const { lineRef, fit } = useChipFit(names.join('\u0000'), names.length)
  const natural = fit?.natural
  const frame = useMemo(
    () => ({
      gridTemplateColumns:
        natural === undefined ? 'minmax(0, max-content)' : `minmax(0, ${String(natural)}px)`,
    }),
    [natural]
  )
  if (wraps) return <span className={props.wrapClassName}>{chips}</span>
  const shown = fit?.shown ?? names.length
  const hidden = names.slice(shown)

  return (
    <div
      className="grid min-w-0"
      style={frame}
    >
      <span
        ref={lineRef}
        className={computeChipLineClasses(props.gap)}
      >
        {chips.slice(0, shown)}
        {hidden.length > 0 ? (
          <span
            role="img"
            aria-label={`+${String(hidden.length)}: ${hidden.join(', ')}`}
            title={hidden.join(', ')}
            className={props.moreClassName}
            data-chip-more=""
            {...props.moreMarks}
          >
            {`+${String(hidden.length)}`}
          </span>
        ) : undefined}
        {hidden.length > 0 ? <div hidden>{chips.slice(shown)}</div> : undefined}
      </span>
    </div>
  )
}

/** A line of value chips (options, entries, sheet names), the « +N » chip drawn as they are. */
export function ValueChipLine(props: {
  readonly names: readonly string[]
  readonly chips: readonly ReactNode[]
}): ReactNode {
  return (
    <ChipLine
      {...props}
      moreClassName={computeArrayChipClasses()}
      wrapClassName={computeArrayChipsWrapClasses()}
    />
  )
}

/** The « +N » chip of a line of linked records, told apart from a value line's. */
const LINKED_MORE = { 'data-linked-more': '' } as const

/** A line of linked-record pills, each marked `data-linked-record`. */
export function LinkedRecordChips({ entries }: { readonly entries: readonly string[] }): ReactNode {
  const pill = computeLinkedRecordPillClasses()
  return (
    <ChipLine
      names={entries}
      chips={entries.map((entry, i) => (
        <span
          key={`linked-${String(i)}`}
          className={chipWordsClasses(pill)}
          data-linked-record=""
          data-chip-text=""
        >
          {entry}
        </span>
      ))}
      moreClassName={pill}
      moreMarks={LINKED_MORE}
      wrapClassName={computeArrayChipsWrapClasses()}
    />
  )
}
