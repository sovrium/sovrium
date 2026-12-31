/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts: the list is shadcn/ui's item group in one outlined
 * shell, its rows small items on role utilities, its badge the shared badge
 * recipe and its empty state the shared empty recipe. It does not restate
 * every class.
 */

import { describe, expect, test } from 'bun:test'
import { computeBadgeClasses } from './badge-default-classes'
import {
  computeEmptyHeaderClasses,
  computeEmptyStateContainerClasses,
  computeEmptyStateTitleClasses,
} from './display-default-classes'
import {
  LIST_EMPTY_PART_CLASSES,
  LIST_TEXT_COLUMN_CLASSES,
  computeListBadgeClasses,
  computeListDividerClasses,
  computeListEmptyClasses,
  computeListHighlightClasses,
  computeListItemClasses,
  computeListLoadMoreClasses,
  computeListMetaClasses,
  computeListSeparatorClasses,
  computeListShellClasses,
  computeListSubtitleClasses,
  computeListThumbClasses,
  computeListTitleClasses,
} from './list-default-classes'

const ALL = [
  computeListShellClasses(),
  computeListItemClasses(),
  computeListSeparatorClasses(),
  computeListDividerClasses(),
  computeListThumbClasses(),
  computeListTitleClasses(),
  computeListSubtitleClasses(),
  computeListMetaClasses(),
  computeListHighlightClasses(),
  computeListLoadMoreClasses(),
].join(' ')

describe('the list shell', () => {
  test('is one outline in the border colour, clipped to its radius', () => {
    const out = computeListShellClasses().split(' ')
    expect(out).toContain('border')
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-lg')
    expect(out).toContain('overflow-hidden')
  })

  test('resets the browser list affordances — the shell is a real <ul>', () => {
    expect(computeListShellClasses()).toContain('list-none')
    expect(computeListShellClasses()).toContain('p-0')
  })

  test('reads no legacy token', () => {
    expect(ALL).not.toContain('--sv-')
    expect(ALL).not.toContain('var(')
  })
})

describe('a row', () => {
  test('is a small item painted the muted surface under the pointer', () => {
    const out = computeListItemClasses().split(' ')
    expect(out).toContain('hover:bg-muted')
    expect(out).toContain('px-3')
    expect(out).toContain('py-2.5')
    expect(out).toContain('min-w-0')
  })

  test('anchors its separator, which lies across its foot in the border colour', () => {
    expect(computeListItemClasses()).toContain('relative')
    const separator = computeListSeparatorClasses().split(' ')
    expect(separator).toContain('absolute')
    expect(separator).toContain('bottom-0')
    expect(separator).toContain('h-px')
    expect(separator).toContain('bg-border')
  })

  test('the media is the small item`s 32px image box, muted while it loads', () => {
    const out = computeListThumbClasses().split(' ')
    expect(out).toContain('size-8')
    expect(out).toContain('bg-muted')
    expect(out).toContain('[&_img]:object-cover')
  })

  test('the content takes the free width and lets the title truncate', () => {
    expect(LIST_TEXT_COLUMN_CLASSES).toContain('flex-1')
    expect(LIST_TEXT_COLUMN_CLASSES).toContain('min-w-0')
    expect(computeListTitleClasses()).toContain('truncate')
    expect(computeListTitleClasses()).toContain('font-medium')
  })

  test('the description and the metadata are muted', () => {
    expect(computeListSubtitleClasses()).toContain('text-muted-foreground')
    expect(computeListMetaClasses()).toContain('text-muted-foreground')
  })

  test('the badge is the shared secondary badge, unshrunk', () => {
    expect(computeListBadgeClasses()).toContain(computeBadgeClasses({ variant: 'secondary' }))
    expect(computeListBadgeClasses()).toContain('shrink-0')
  })
})

describe('the empty list', () => {
  test('holds the shared Empty recipe`s strings, unchanged', () => {
    expect(computeEmptyStateContainerClasses()).toBe(computeListEmptyClasses())
    expect(computeEmptyHeaderClasses()).toBe(LIST_EMPTY_PART_CLASSES.header)
    expect(computeEmptyStateTitleClasses()).toBe(LIST_EMPTY_PART_CLASSES.title)
  })
})

describe('the load-more footer', () => {
  test('attaches to the list above with a rule in the border colour', () => {
    const out = computeListLoadMoreClasses().split(' ')
    expect(out).toContain('border-t')
    expect(out).toContain('border-border')
  })
})
