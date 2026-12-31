/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeAvatarBoxClasses,
  computeAvatarFallbackClasses,
  computeAvatarGroupClasses,
  computeAvatarImageClasses,
  computeAvatarOverflowClasses,
  computeAvatarBadgeClasses,
  computeAvatarStatusClasses,
  computeDescriptionActionClasses,
  computeDescriptionDetailClasses,
  computeDescriptionEmptyClasses,
  computeDescriptionListClasses,
  computeDescriptionRowClasses,
  computeDescriptionTermClasses,
  computeEmptyContentClasses,
  computeEmptyDescriptionClasses,
  computeEmptyHeaderClasses,
  computeEmptyStateContainerClasses,
  computeEmptyStateTitleClasses,
  computeListItemClasses,
  computeRecordFieldValueClasses,
  computeStaticTableBodyClasses,
  computeStaticTableCaptionClasses,
  computeStaticTableCellClasses,
  computeStaticTableContainerClasses,
  computeStaticTableRowClasses,
  computeStaticTableShellClasses,
} from './display-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('display-default-classes', () => {
  test('empty is base-nova: a centred column whose dashed outline appears only with `border`', () => {
    const out = computeEmptyStateContainerClasses()
    expect(out).toContain('flex w-full min-w-0 flex-1 flex-col items-center justify-center')
    expect(out).toContain('border-dashed')
    expect(out).toContain('rounded-xl')
    // base-nova sets the style of a border it does not draw.
    expect(out.split(' ')).not.toContain('border')
  })

  test('empty title, description, header and content read base-nova roles', () => {
    expect(computeEmptyStateTitleClasses()).toContain('text-sm font-medium tracking-tight')
    expect(computeEmptyDescriptionClasses()).toContain('text-muted-foreground')
    expect(computeEmptyHeaderClasses()).toContain('max-w-sm')
    expect(computeEmptyContentClasses()).toContain('gap-2.5')
  })

  test('item passive row is base-nova default: no pointer, hover only for a link', () => {
    const out = computeListItemClasses()
    expect(out).toContain('group/item flex w-full flex-wrap items-center rounded-lg border')
    expect(out).toContain('border-transparent gap-2.5 px-3 py-2.5')
    expect(out).not.toContain('cursor-pointer')
    expect(out.split(' ')).not.toContain('hover:bg-muted')
  })

  test('item interactive row gains the pointer and the muted hover ground', () => {
    const out = computeListItemClasses({ interactive: true })
    expect(out).toContain('cursor-pointer')
    expect(out.split(' ')).toContain('hover:bg-muted')
  })

  test('item selected state sits on the muted ground', () => {
    expect(computeListItemClasses({ state: 'selected' }).split(' ')).toContain('bg-muted')
  })

  test('item disabled state dims + overrides the interactive cursor', () => {
    const out = computeListItemClasses({ state: 'disabled', interactive: true })
    expect(out).toContain('opacity-50')
    expect(out).toContain('cursor-not-allowed')
    expect(out).not.toContain('cursor-pointer')
    expect(out.split(' ')).not.toContain('hover:bg-muted')
  })

  test('static table is base-nova, separated so every row lands on a whole pixel', () => {
    expect(computeStaticTableContainerClasses()).toBe('relative w-full overflow-x-auto')
    const table = computeStaticTableShellClasses()
    expect(table).toContain('w-full caption-bottom')
    expect(table).toContain('border-separate border-spacing-0')
    expect(computeStaticTableBodyClasses()).toBe('[&_tr:last-child>*]:border-0')
    expect(computeStaticTableRowClasses()).toContain('*:border-b')
    expect(computeStaticTableRowClasses()).toContain('hover:bg-muted/50')
    expect(computeStaticTableCaptionClasses()).toContain('text-muted-foreground')
  })

  test('static-table head is medium weight on the foreground ink; a cell takes no weight', () => {
    const head = computeStaticTableCellClasses({ kind: 'header' })
    expect(head).toContain('font-medium')
    expect(head).toContain('text-foreground')
    expect(head).not.toContain('uppercase')
    expect(computeStaticTableCellClasses({ kind: 'data' })).not.toContain('font-medium')
  })

  /**
   * (c) The static table shares the data table's density token, which is what
   * makes the two read as one component family under an authored ladder
   * instead of drifting apart the moment one of them is retuned.
   */
  test('static-table cells take their vertical padding from the density token', () => {
    for (const kind of ['header', 'data'] as const) {
      expect(computeStaticTableCellClasses({ kind })).toContain('py-(--sv-density-row-y)')
    }
  })

  /** (a) …and an explicit author padding still wins over the token. */
  test('an author padding replaces the density-driven cell padding outright', () => {
    const merged = resolveClasses(computeStaticTableCellClasses({ kind: 'data' }), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
    expect(merged).not.toContain('--sv-density-row-y')
  })

  test('each item state produces a distinct, non-empty class list', () => {
    const states = (['default', 'selected', 'disabled'] as const).map((state) =>
      computeListItemClasses({ state })
    )
    expect(new Set(states).size).toBe(states.length)

    for (const classes of states) expect(classes.trim().length).toBeGreaterThan(0)
  })
})

describe('display-default-classes — avatar', () => {
  /**
   * The ladder is the reason the schema refuses a free pixel value: base-nova
   * sizes the root off `data-size`, 24 / 32 / 40px, from one string.
   */
  test('the three rungs are read off data-size', () => {
    const root = computeAvatarBoxClasses({ size: 'default', shape: 'circle' })
    expect(root).toContain('size-8')
    expect(root).toContain('data-[size=sm]:size-6')
    expect(root).toContain('data-[size=lg]:size-10')
  })

  test('shape rounds fully or softens the corners, on the same box', () => {
    const circle = computeAvatarBoxClasses({ size: 'default', shape: 'circle' })
    const square = computeAvatarBoxClasses({ size: 'default', shape: 'square' })
    expect(circle).toContain('rounded-full')
    expect(square).toContain('rounded-md')
    expect(square).toContain('size-8')
  })

  test('the picture and the fallback are clipped to the box they sit in', () => {
    expect(computeAvatarImageClasses({ shape: 'circle' })).toContain('rounded-full')
    expect(computeAvatarImageClasses({ shape: 'square' })).toContain('rounded-md')
    expect(computeAvatarImageClasses({ shape: 'circle' })).toContain('object-cover')
    expect(computeAvatarFallbackClasses({ shape: 'circle' })).toContain('bg-muted')
    expect(computeAvatarFallbackClasses({ shape: 'square' })).toContain('rounded-md')
  })

  /** A group drawn as a plain row is the thing this variant is NOT. */
  test('a group pulls its members back over each other and rings them', () => {
    expect(computeAvatarGroupClasses()).toContain('-space-x-2')
    expect(computeAvatarGroupClasses()).toContain('*:data-[slot=avatar]:ring-2')
    expect(computeAvatarOverflowClasses()).toContain('ring-2 ring-background')
  })

  test('each presence paints a different dot, all out of flow', () => {
    const tones = (['online', 'away', 'busy', 'offline'] as const).map((status) =>
      computeAvatarStatusClasses({ status })
    )
    expect(new Set(tones).size).toBe(tones.length)
    for (const tone of tones) expect(tone).toContain('absolute')
  })

  test('the shadcn badge is the same dot in the primary colour', () => {
    const badge = computeAvatarBadgeClasses()
    expect(badge).toContain('absolute')
    expect(badge).toContain('bg-primary')
    expect(badge.replace(' bg-primary', '')).toBe(
      computeAvatarStatusClasses({ status: 'online' }).replace(' bg-success-solid', '')
    )
  })
})

describe('display-default-classes — description-list', () => {
  /**
   * The two layouts must genuinely differ, or `layout` is an inert key: `rows`
   * puts the detail BESIDE its term in a grid, `stacked` puts it BELOW in a
   * column.
   */
  test('the two layouts read in different directions', () => {
    expect(computeDescriptionRowClasses({ layout: 'rows' })).toContain('grid')
    expect(computeDescriptionRowClasses({ layout: 'stacked' })).toContain('flex-col')
    expect(computeDescriptionListClasses({ layout: 'rows' })).not.toBe(
      computeDescriptionListClasses({ layout: 'stacked' })
    )
  })

  /**
   * Dividers default ON under `rows` — a rule under every row but the last —
   * and are UNREAD under `stacked`, whose pairs are separated by whitespace.
   */
  test('dividers rule a row under `rows`, never the last, and never under `stacked`', () => {
    const ruled = computeDescriptionRowClasses({ layout: 'rows', dividers: true }).split(' ')
    expect(ruled).toContain('*:border-b')
    expect(ruled).toContain('last:*:border-b-0')
    expect(computeDescriptionRowClasses({ layout: 'rows', dividers: false })).toContain(
      'border-b-0'
    )
    expect(computeDescriptionRowClasses({ layout: 'stacked' })).not.toContain('border-b')
  })

  test('terms read small and muted, details small and medium weight', () => {
    expect(computeDescriptionTermClasses()).toBe('text-sm text-muted-foreground')
    const detail = computeDescriptionDetailClasses().split(' ')
    for (const cls of ['text-sm', 'font-medium', 'text-foreground']) expect(detail).toContain(cls)
  })

  test('the row action is the link button, small', () => {
    const action = computeDescriptionActionClasses()
    expect(action).toContain('text-primary')
    expect(action).toContain('hover:underline')
  })

  /**
   * A declared-and-empty detail keeps a box of its own. A collapsed row would
   * tell the reader the fact was never declared.
   */
  test('a detail cell reserves height even when it is empty, and the dash is muted', () => {
    expect(computeDescriptionDetailClasses()).toContain('min-h-5')
    expect(computeDescriptionEmptyClasses()).toContain('text-muted-foreground')
    expect(computeDescriptionEmptyClasses()).toContain('font-normal')
  })

  test('an empty detail cell paints the muted foreground, a filled one the foreground', () => {
    expect(computeDescriptionDetailClasses({ empty: true })).toContain('text-muted-foreground')
    expect(computeDescriptionDetailClasses({ empty: true })).not.toContain(' text-foreground')
    expect(computeDescriptionDetailClasses()).toContain('text-foreground')
  })

  test('no description-list recipe reads a --sv-* hook', () => {
    for (const out of [
      computeDescriptionListClasses({ layout: 'rows' }),
      computeDescriptionRowClasses({ layout: 'rows' }),
      computeDescriptionTermClasses(),
      computeDescriptionDetailClasses({ withAction: true }),
      computeDescriptionEmptyClasses(),
      computeDescriptionActionClasses(),
    ])
      expect(out).not.toContain('--sv-')
  })
})

describe('computeRecordFieldValueClasses', () => {
  /**
   * The whole point of the recipe. An unruled value inherits the document root
   * — the LARGEST step on the page — so "carries a type class at all" is the
   * invariant, not a detail of which class.
   */
  test('a record field value is ruled rather than left to inherit the root', () => {
    const out = computeRecordFieldValueClasses()
    expect(out.split(' ').some((c) => /^text-(xs|sm|base|md)$/.test(c))).toBe(true)
    expect(out.split(' ')).toContain('text-foreground')
  })

  /** An empty value is a muted em dash, so the host mutes its ink while it holds one. */
  test('an empty value turns the host to the muted foreground', () => {
    expect(computeRecordFieldValueClasses().split(' ')).toContain(
      'has-data-[slot=record-field-empty]:text-muted-foreground'
    )
  })

  /** An author class still wins — the recipe is a default, not a floor. */
  test('an author class overrides the step', () => {
    const merged = resolveClasses(computeRecordFieldValueClasses(), undefined, 'text-xs')
    expect(merged).toContain('text-xs')
    expect(merged).not.toContain('text-base')
  })
})
