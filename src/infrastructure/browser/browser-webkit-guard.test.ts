/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkBox,
  clickAt,
  clickElement,
  fillField,
  selectOption,
  uploadFiles,
} from './browser-page-actions'
import { outlinePage } from './browser-page-agent'
import { evaluate } from './browser-page-evaluate'
import { findOne } from './browser-page-find'
import {
  assertCondition,
  capturePage,
  dismissOverlay,
  readValues,
  waitForCondition,
} from './browser-page-reads'
import { newPageState } from './browser-page-state'

const ORDERS = 'https://portal.example.com/orders'
const NEW_ORDER = 'https://portal.example.com/orders/new'
const ELSEWHERE = 'https://elsewhere.example.org/form'

const PIXELS = new Uint8Array([137, 80, 78, 71])

const TARGET = { label: 'Order number' }

const FILL = { target: TARGET, text: 'PO-2041', sensitive: false }

const POINT = { x: 10, y: 10, obscured: false }

/** An expression that runs only at an address: the address, and what runs there. */
const AT = /^location\.href === ("(?:[^"\\]|\\.)*") \? ([\s\S]*) : ""$/

/** What runs there with the mark that proves its answer: the mark, and the expression. */
const MARKED = /^\{ mark: ("[^"]*"), value: ([\s\S]*) \}$/

/** The stamp of the document at an address. */
const stampOf = (address: string): string => `stamp of ${address}`

/** The call that puts a value in a field: the stamp of the document it is meant for, and how. */
const PUT_ON = /\.putOn\(("[^"]*"), ?"(\w+)"/

/** The page method an expression calls, read from its `window.__sovrium.<method>(` tail. */
const methodOf = (expression: string): string | undefined =>
  /window\.__sovrium\.(\w+)\(/.exec(expression)?.[1]

/**
 * A page of the built-in browser, standing at `page.at`. `done` records what
 * ran in it, native inputs included, as `<method> <address>`. `before` runs
 * ahead of a page method or a picture, the address already checked: it is
 * where a test moves the page, or in `after`, which runs once it answered.
 */
const webkitPage = (options: {
  readonly tag?: string
  readonly type?: string
  readonly before?: (method: string, page: WebkitPage) => void
  readonly after?: (method: string, page: WebkitPage) => void
}) => {
  const page: WebkitPage = { at: ORDERS, done: [], filled: '', move: () => undefined }
  const did = (method: string) => {
    page.done.push(`${method} ${page.at}`)
  }
  const answers: Readonly<Record<string, (expression: string) => unknown>> = {
    resolve: () => ({
      count: 1,
      crossOrigin: 0,
      point: POINT,
      tag: options.tag ?? 'INPUT',
      type: options.type,
    }),
    stamp: () => stampOf(page.at),
    read: () => ({ count: 1, values: [`read at ${page.at}`] }),
    href: () => page.at,
    isChecked: () => false,
    selectOption: () => ({ ok: true, options: [] }),
    attachFiles: () => 1,
    filledValueOn: () => ({ field: true, read: page.filled }),
    coversHold: () => true,
    outline: () => ({ title: 'Orders', href: page.at, body: 'button "New order"' }),
  }
  const answer = (expression: string): unknown => {
    if (expression === 'location.href') return page.at
    if (expression === 'document.readyState') return 'complete'
    const method = methodOf(expression)
    if (method === undefined) return JSON.parse(expression)
    const put = PUT_ON.exec(expression)
    if (put !== null) {
      if (JSON.parse(put[1] ?? '""') !== stampOf(page.at)) return null
      page.filled = FILL.text
    }
    did(put?.[2] ?? method)
    const answered = answers[method]?.(expression) ?? true
    options.after?.(method, page)
    return answered
  }
  const view = {
    url: ORDERS,
    evaluate: (expression: string) => {
      const method = methodOf(expression)
      if (method !== undefined) options.before?.(method, page)
      const conditional = AT.exec(expression)
      if (conditional === null) return Promise.resolve(answer(expression))
      const stands = JSON.parse(conditional[1] ?? '""') === page.at
      if (!stands) return Promise.resolve('')
      const marked = MARKED.exec(conditional[2] ?? '')
      return Promise.resolve(
        marked === null
          ? answer(conditional[2] ?? '')
          : { mark: JSON.parse(marked[1] ?? '""'), value: answer(marked[2] ?? '') }
      )
    },
    click: () => Promise.resolve(did('native click')),
    type: () => Promise.resolve(did('native type')),
    screenshot: () => {
      options.before?.('picture', page)
      did('picture')
      return Promise.resolve(PIXELS.buffer)
    },
  }
  const state = newPageState(view as never, undefined, ['portal.example.com'])
  page.move = (to) => {
    page.at = to
    view.url = to
    state.documents += 1
  }
  return { page, state }
}

interface WebkitPage {
  at: string
  readonly done: string[]
  filled: string
  /** Load the document at an address, as the browser records it. */
  move: (to: string) => void
}

/** Move the page once, ahead of the first `method`. */
const movingBefore = (method: string, to: string) => {
  const moved = { done: false }
  return (asked: string, page: WebkitPage) => {
    if (asked !== method || moved.done) return
    moved.done = true
    page.move(to)
  }
}

/** What was done to a page off the list, whatever the step asked it first. */
const doneElsewhere = (page: WebkitPage) => page.done.filter((entry) => entry.endsWith(ELSEWHERE))

const PDF = { name: 'order.pdf', contentType: 'application/pdf', bytes: PIXELS }

describe('an input on the built-in browser', () => {
  test('is made on a page of allowedHosts', async () => {
    const { page, state } = webkitPage({})
    await clickElement(state, TARGET, 500)
    expect(page.done).toContain(`native click ${ORDERS}`)
  })

  test('is not made once the page moved off the list, though its element was found', async () => {
    // How many looks at the page find the element before the input.
    const steps: readonly (readonly [string, number, (state: never) => Promise<unknown>])[] = [
      ['a click', 1, (state) => clickElement(state, TARGET, 500)],
      ['a check', 1, (state) => checkBox(state, TARGET, true, 500)],
      ['a dismiss', 2, (state) => dismissOverlay(state, TARGET, 500)],
      ['a fill', 1, (state) => fillField(state, { ...FILL, timeoutMs: 500 })],
    ]
    for (const [name, looks, play] of steps) {
      const { page, state } = webkitPage({
        after: (method, asked) => {
          const seen = asked.done.filter((entry) => entry.startsWith('resolve')).length
          if (method === 'resolve' && seen === looks) asked.move(ELSEWHERE)
        },
      })
      await expect(play(state as never), name).rejects.toMatchObject({ code: 'host_not_allowed' })
      expect(
        page.done.filter((entry) => entry.startsWith('native')),
        name
      ).toEqual([])
    }
  })

  test('is not made at a point found while the page was still on the list', async () => {
    const { page, state } = webkitPage({})
    const { point } = await findOne(state, TARGET, { timeoutMs: 200 })
    page.move(ELSEWHERE)
    await expect(clickAt(state, point, 500)).rejects.toMatchObject({ code: 'host_not_allowed' })
    expect(doneElsewhere(page)).toEqual([])
  })

  test('hands its locator to no page off the list', async () => {
    const { page, state } = webkitPage({})
    page.move(ELSEWHERE)
    await expect(findOne(state, TARGET, { timeoutMs: 200 })).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    expect(page.done).toEqual([])
  })
})

/** The steps that hand the page a value, by the page method that puts it there. */
const HANDED = {
  insertText: {
    kind: {},
    play: (state: never) => fillField(state, { ...FILL, timeoutMs: 500 }),
  },
  assignValue: {
    kind: { type: 'date' },
    play: (state: never) => fillField(state, { ...FILL, timeoutMs: 500 }),
  },
  selectOption: {
    kind: { tag: 'SELECT' },
    play: (state: never) => selectOption(state, TARGET, 'Express', 500),
  },
  attachFiles: {
    kind: { type: 'file' },
    play: (state: never) => uploadFiles(state, TARGET, [PDF], 500),
  },
  setChecked: {
    kind: { type: 'checkbox' },
    play: (state: never) => checkBox(state, TARGET, true, 500),
  },
} as const

/** The page method a step asks for to put a value there. */
const asked = (method: string): string =>
  method === 'insertText' || method === 'assignValue' ? 'putOn' : method

describe('a value given to a page of the built-in browser', () => {
  test('is put there by a script, never by the native typing', async () => {
    const { page, state } = webkitPage({})
    await HANDED.insertText.play(state as never)
    expect(page.done).toContain(`insertText ${ORDERS}`)
    expect(page.done.some((entry) => entry.startsWith('native type'))).toBe(false)
  })

  test('is not put on a page that moved off the list right after its address was checked', async () => {
    for (const [method, { kind, play }] of Object.entries(HANDED)) {
      const { page, state } = webkitPage({
        ...kind,
        before: movingBefore(asked(method), ELSEWHERE),
      })
      await expect(play(state as never), method).rejects.toMatchObject({ code: 'host_not_allowed' })
      expect(doneElsewhere(page), method).toEqual([])
    }
  })

  test('is put once on a page that moved within the list meanwhile', async () => {
    for (const method of ['selectOption', 'attachFiles', 'setChecked'] as const) {
      const { kind, play } = HANDED[method]
      const { page, state } = webkitPage({ ...kind, before: movingBefore(method, NEW_ORDER) })
      await play(state as never)
      expect(
        page.done.filter((entry) => entry.startsWith(method)),
        method
      ).toEqual([`${method} ${NEW_ORDER}`])
    }
  })
})

describe('a fill whose field moves the page to another listed one', () => {
  test('fails, with nothing typed, whenever the page moved before the typing', async () => {
    for (const how of ['insertText', 'assignValue'] as const) {
      for (const method of ['clearTarget', 'putOn']) {
        const { kind, play } = HANDED[how]
        const { page, state } = webkitPage({ ...kind, before: movingBefore(method, NEW_ORDER) })
        await expect(play(state as never), `${how}, ${method}`).rejects.toMatchObject({
          code: 'step_failed',
          message: expect.stringContaining('nothing was typed'),
        })
        expect(page.filled, `${how}, ${method}`).toBe('')
      }
    }
  })

  test('is done when the page moves only once the value is typed', async () => {
    const { page, state } = webkitPage({
      after: (method, now) => {
        if (method === 'putOn') now.move(NEW_ORDER)
      },
    })
    await HANDED.insertText.play(state as never)
    expect(page.done).toContain(`insertText ${ORDERS}`)
  })
})

/** The steps that read the page, by the page method that reads it. */
const READS = {
  read: (state: never) => readValues(state, { target: TARGET }, 500),
  resolve: (state: never) => waitForCondition(state, { target: TARGET, state: 'visible' }, 500),
  picture: (state: never) => capturePage(state, false),
  outline: (state: never) => outlinePage(state, 1000),
} as const

describe('what is read of a page of the built-in browser', () => {
  test('is kept when the page stays where it is', async () => {
    const { state } = webkitPage({})
    expect(await readValues(state, { target: TARGET }, 500)).toEqual({
      kind: 'one',
      value: `read at ${ORDERS}`,
    })
    expect(await readValues(state, { target: TARGET, all: { limit: 5 } }, 500)).toEqual({
      kind: 'all',
      values: [`read at ${ORDERS}`],
      total: 1,
    })
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(await outlinePage(state, 1000)).toContain(`Address: ${ORDERS}`)
    expect(await assertCondition(state, { target: TARGET, text: 'read at' }, 500)).toBeUndefined()
    expect(await waitForCondition(state, { url: '/orders' }, 500)).toBeUndefined()
  })

  test('costs one short script a look, once the address of the page is proven', async () => {
    const { state } = webkitPage({})
    await waitForCondition(state, { target: TARGET, state: 'visible' }, 500)
    const scripts: string[] = []
    const answers = state.view.evaluate.bind(state.view)
    Object.assign(state.view, {
      evaluate: (expression: string) => {
        scripts.push(expression)
        return answers(expression)
      },
    })
    await waitForCondition(state, { target: TARGET, state: 'visible' }, 500)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).not.toContain('installPageRuntime')
  })

  test('is refused when the page moved off the list right after its address was checked', async () => {
    for (const [method, play] of Object.entries(READS)) {
      const { page, state } = webkitPage({ before: movingBefore(method, ELSEWHERE) })
      await expect(play(state as never), method).rejects.toMatchObject({ code: 'host_not_allowed' })
      // No script can prove a picture: it is drawn, then dropped, its covers taken off.
      expect(doneElsewhere(page), method).toEqual(
        method === 'picture' ? [`picture ${ELSEWHERE}`, `unmask ${ELSEWHERE}`] : []
      )
    }
  })

  test('waits for no address on a page off the list, though it holds the text waited for', async () => {
    const { page, state } = webkitPage({})
    page.move(ELSEWHERE)
    await expect(waitForCondition(state, { url: '/form' }, 200)).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
  })

  test('is not taken from an answer without the mark drawn for the question', async () => {
    const { state } = webkitPage({})
    const answers = state.view.evaluate.bind(state.view)
    Object.assign(state.view, {
      evaluate: (expression: string) =>
        methodOf(expression) === 'read'
          ? Promise.resolve({ mark: 'another', value: { count: 1, values: ['Paid'] } })
          : answers(expression),
    })
    await expect(readValues(state, { target: TARGET }, 200)).rejects.toThrow('could not be read')
  })

  test('is drawn again when the page left and came back while it was pictured', async () => {
    const drawn = { count: 0 }
    const { state } = webkitPage({
      before: (asked, page) => {
        if (asked !== 'picture') return
        drawn.count += 1
        if (drawn.count > 1) return
        // Shown again from history: the same document, with the stamp it was given.
        page.move(ELSEWHERE)
        page.move(ORDERS)
      },
    })
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(drawn.count).toBe(2)
  })

  test('fails with the address the browser recorded when the page never answers', async () => {
    const { page, state } = webkitPage({})
    page.move(ELSEWHERE)
    Object.assign(state.view, { evaluate: () => new Promise(() => undefined) })
    await expect(evaluate(state, 'location.href', 50)).rejects.toThrow(
      `host_not_allowed: the page went to ${ELSEWHERE}`
    )
    page.move(ORDERS)
    await expect(evaluate(state, 'location.href', 50)).rejects.toThrow('did not answer')
  })
})
