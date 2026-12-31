/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answerDrawnParts,
  changed,
  holdsTyping,
  redrawAnnounced,
  redrawAnswerDrawn,
} from './apply-write-answer-drawn'

/** A field of a form saved (`saved`) or not since it was typed in. */
const field = (held: Readonly<Record<string, unknown>>, saved = false) => ({
  ...held,
  closest: () => (saved ? {} : null),
})

/** A part of the page holding `fields`. */
const partOf = (fields: readonly unknown[]) => ({
  contains: () => false,
  querySelectorAll: () => fields,
})

describe('what someone typed and has not saved', () => {
  test('a text field holding another value than the one it was drawn with', () => {
    expect(changed(field({ type: 'text', value: 'Ines M', defaultValue: 'Ines' }))).toBe(true)
    expect(changed(field({ type: 'text', value: 'Ines', defaultValue: 'Ines' }))).toBe(false)
  })

  test('a box ticked, and a choice made, since the page was drawn', () => {
    expect(changed(field({ type: 'checkbox', checked: true, defaultChecked: false }))).toBe(true)
    const options = [
      { selected: false, defaultSelected: true },
      { selected: true, defaultSelected: false },
    ]
    expect(changed(field({ options }))).toBe(true)
    expect(changed(field({ options: [{ selected: true, defaultSelected: true }] }))).toBe(false)
  })

  test('nothing in a form whose send was accepted, nor in a hidden field', () => {
    expect(changed(field({ type: 'text', value: 'sent', defaultValue: '' }, true))).toBe(false)
    expect(changed(field({ type: 'hidden', value: 'a', defaultValue: 'b' }))).toBe(false)
  })

  test('a part holding one such field is never drawn again; a part holding none may be', () => {
    const typed = field({ type: 'text', value: 'half a sent', defaultValue: '' })
    const untouched = field({ type: 'text', value: '', defaultValue: '' })
    expect(holdsTyping(partOf([untouched, typed]), null)).toBe(true)
    expect(holdsTyping(partOf([untouched]), null)).toBe(false)
  })

  test('a part holding the focus of a text field is never drawn again', () => {
    const active = { matches: () => true } as unknown as Element
    expect(holdsTyping({ ...partOf([]), contains: () => true }, active)).toBe(true)
    expect(holdsTyping(partOf([]), active)).toBe(false)
  })
})

describe('what the server drew from an endpoint, after a write naming no table', () => {
  test('outside a browser nothing is read, and no document is ever loaded', async () => {
    const reads: number[] = []
    await redrawAnswerDrawn(() => Promise.resolve(void reads.push(1)))
    expect(reads).toEqual([])
  })
})

/** A page holding one marked part, its navigation running (`navigates`) or not. */
const pageWithPart = (navigates: boolean): Document => {
  const part = {
    getAttribute: () => 'region_0123456789',
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
  }
  return {
    documentElement: { hasAttribute: () => navigates },
    querySelector: () => part,
    querySelectorAll: () => [part],
    getElementById: () => null,
  } as unknown as Document
}

describe('who draws the marked parts of a page again', () => {
  test('the write runtime, on a page whose navigation does not run', () => {
    expect(answerDrawnParts(pageWithPart(false))).toHaveLength(1)
  })

  test('the navigation alone, on a page where it runs: no page is read twice for one write', () => {
    expect(answerDrawnParts(pageWithPart(true))).toHaveLength(0)
    expect(answerDrawnParts(pageWithPart(true), true)).toHaveLength(1)
  })
})

/** Two share links, as the console's design-system page lists them, and the list once one is revoked. */
const TWO_LINKS = '<div data-design-share="1">Link 1</div><div data-design-share="2">Link 2</div>'
const ONE_LINK = '<div data-design-share="1">Link 1</div>'

/**
 * A console mounted on the app (its content region, no marked part) listing
 * share links in `#design-system-share-list`, on screen as `document`, with
 * the page read again answering `fresh`.
 */
function consoleWithShareList(fresh: string) {
  const list = {
    id: 'design-system-share-list',
    innerHTML: TWO_LINKS,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    dispatchEvent: () => true,
  }
  const content = { querySelectorAll: () => [list] }
  const page = {
    documentElement: { hasAttribute: () => false },
    querySelector: () => null,
    getElementById: (id: string) => (id === 'admin-surface-content' ? content : null),
  } as unknown as Document
  const readAgain = {
    getElementById: (id: string) => (id === list.id ? { innerHTML: fresh } : null),
  }
  const reads: number[] = []
  const read = () => {
    reads.push(1)
    return Promise.resolve(readAgain as unknown as Document)
  }
  return { list, page, read, reads }
}

/** Run `body` with `page` as the browser's document. */
async function onPage(page: Document, body: () => Promise<void>): Promise<void> {
  const scope = globalThis as { document?: unknown }
  const before = scope.document
  scope.document = page
  try {
    await body()
  } finally {
    scope.document = before
  }
}

describe('a write announced on a mounted console, its answer naming no table', () => {
  test('a revoked share link leaves the list the server draws, with no refetch line', async () => {
    const { list, page, read, reads } = consoleWithShareList(ONE_LINK)
    await onPage(page, () =>
      redrawAnnounced({ receipt: '{"tables":[]}', mutationId: 'revoke-1' }, read)
    )
    expect(reads).toHaveLength(1)
    expect(list.innerHTML).toBe(ONE_LINK)
  })

  test('heard by the navigation and the write runtime alike, the write is read for once', async () => {
    const { page, read, reads } = consoleWithShareList(ONE_LINK)
    await onPage(page, async () => {
      await redrawAnnounced({ receipt: '{"tables":[]}', mutationId: 'revoke-2' }, read)
      await redrawAnswerDrawn(read, false, { mutationId: 'revoke-2' })
    })
    expect(reads).toHaveLength(1)
  })

  test('a write naming a table, or announced without a receipt, reads nothing', async () => {
    const { list, page, read, reads } = consoleWithShareList(ONE_LINK)
    await onPage(page, async () => {
      await redrawAnnounced({ receipt: '{"tables":[{"table":"tasks"}]}', mutationId: 'w-1' }, read)
      await redrawAnnounced(undefined, read)
    })
    expect(reads).toEqual([])
    expect(list.innerHTML).toBe(TWO_LINKS)
  })
})

describe('a write answered incomplete, naming no table: her own picture changed', () => {
  test('what the page fills from her session is filled again, on a page drawing no part', async () => {
    const filled: string[] = []
    const page = {
      documentElement: {
        hasAttribute: () => false,
        dispatchEvent: (event: Event) => Boolean(filled.push(event.type)),
      },
      querySelector: () => null,
      getElementById: () => null,
    } as unknown as Document
    const reads: number[] = []
    const read = () => Promise.resolve(void reads.push(1))
    await onPage(page, async () => {
      await redrawAnnounced(
        { receipt: '{"tables":[],"incomplete":true}', mutationId: 'pic-1' },
        read
      )
      await redrawAnnounced(
        { receipt: '{"tables":[],"incomplete":true}', mutationId: 'pic-1' },
        read
      )
      await redrawAnnounced({ receipt: '{"tables":[]}', mutationId: 'share-1' }, read)
    })
    expect(filled).toEqual(['sovrium:fill-session'])
    expect(reads).toEqual([])
  })
})
