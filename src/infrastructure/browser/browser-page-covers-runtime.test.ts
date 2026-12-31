/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { installPageCovers } from './browser-page-covers-runtime'
import { installPageInputs } from './browser-page-inputs-runtime'

/** The few DOM members the covers read, on plain objects: Bun has no DOM. */
interface FakeNode {
  readonly nodeType: number
  readonly nodeValue: string | null
  readonly childNodes: readonly FakeNode[]
}

interface FakeElement extends FakeNode {
  readonly name: string
  readonly tagName: string
  readonly value?: string
  readonly type?: string
  readonly shadowRoot?: { readonly childNodes: readonly FakeNode[] }
  rect: { left: number; top: number; width: number; height: number }
  hasAttribute: (name: string) => boolean
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number }
}

const textNode = (value: string): FakeNode => ({ nodeType: 3, nodeValue: value, childNodes: [] })

let placed = 0

/** An element; a string child is a text node. */
const el = (
  name: string,
  tagName: string,
  options: {
    value?: string
    type?: string
    marked?: boolean
    /** Marked as holding a plain text the engine typed into it. */
    own?: boolean
    shadow?: readonly (FakeNode | string)[]
    /** The form the field belongs to, as `form=` names it. */
    form?: FakeElement
  } = {},
  ...children: readonly (FakeNode | string)[]
): FakeElement => {
  placed += 1
  const kids = (list: readonly (FakeNode | string)[]) =>
    list.map((child) => (typeof child === 'string' ? textNode(child) : child))
  const element: FakeElement = {
    name,
    tagName,
    nodeType: 1,
    nodeValue: null,
    ...(options.value === undefined ? {} : { value: options.value }),
    ...(options.type === undefined ? {} : { type: options.type }),
    ...(options.shadow === undefined ? {} : { shadowRoot: { childNodes: kids(options.shadow) } }),
    ...(options.form === undefined ? {} : { form: options.form }),
    childNodes: kids(children),
    rect: { left: placed * 10, top: 8, width: 100, height: 20 },
    hasAttribute: (attribute) =>
      (attribute === 'data-sovrium-sensitive' && options.marked === true) ||
      (attribute === 'data-sovrium-own' && options.own === true),
    getBoundingClientRect: () => element.rect,
  }
  return element
}

const scope = globalThis as unknown as Record<string, unknown>

/** Every element under `nodes`, shadow roots included, in page order. */
const allElements = (nodes: readonly FakeNode[]): FakeElement[] =>
  nodes.flatMap((node) => {
    if (node.nodeType !== 1) return []
    const element = node as FakeElement
    return [
      element,
      ...allElements(element.shadowRoot?.childNodes ?? []),
      ...allElements(element.childNodes),
    ]
  })

/** A document whose body holds `body`. */
const docOf = (body: readonly FakeNode[]) => {
  const html = el('html', 'HTML', {}, el('body', 'BODY', {}, ...body))
  return {
    childNodes: [html],
    querySelectorAll: (selector: string) =>
      selector === '[data-sovrium-sensitive]'
        ? allElements([html]).filter((element) => element.hasAttribute('data-sovrium-sensitive'))
        : [],
  }
}

/**
 * Install the page script over a top document holding `body` (and same-origin
 * frames holding `frames`); answers its methods and the elements each covers
 * call was drawn over, read back by position.
 */
const pageWith = (
  body: readonly FakeNode[],
  frames: readonly { readonly body: readonly FakeNode[]; readonly x: number }[] = []
) => {
  const covers: { style: { cssText: string }; remove: () => void }[] = []
  const docs = [
    { doc: docOf(body), x: 0, y: 0 },
    ...frames.map((frame) => ({ doc: docOf(frame.body), x: frame.x, y: 0 })),
  ]
  scope['window'] = {
    __sovrium: {
      target: () => undefined,
      norm: (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim(),
      documents: () => ({ docs }),
    },
  }
  scope['document'] = {
    createElement: () => {
      const cover = {
        style: { cssText: '' },
        setAttribute: () => undefined,
        remove: () => {
          covers.splice(covers.indexOf(cover), 1)
        },
      }
      covers.push(cover)
      return cover
    },
    documentElement: { appendChild: () => undefined },
    querySelectorAll: (selector: string) => (selector === '[data-sovrium-mask]' ? [...covers] : []),
  }
  installPageInputs()
  installPageCovers()
  const core = (
    scope['window'] as {
      __sovrium: {
        mask: (values?: string[], own?: string[]) => unknown
        maskOn: (expected: string, values: string[]) => unknown
        coversHold: (values?: string[]) => unknown
        coversHoldOn: (expected: string, values: string[]) => unknown
        stamp: (token: string) => string
        unmask: () => unknown
      }
    }
  ).__sovrium
  const elements = docs.flatMap(({ doc, x }) =>
    allElements(doc.childNodes).map((element) => ({ element, x }))
  )
  /** The names of the elements the covers were drawn over. */
  const covered = (): string[] =>
    covers.map(({ style }) => {
      const left = Number(/left:([\d.]+)px/.exec(style.cssText)?.[1])
      return elements.find(({ element, x }) => x + element.rect.left === left)?.element.name ?? '?'
    })
  return { ...core, covers, covered }
}

afterEach(() => {
  delete scope['window']
  delete scope['document']
})

const CARD = '4970 1012 3456 7890'
const CARD_DIGITS = '4970101234567890'

describe('the covers of a picture', () => {
  test('cover a marked field, a field holding a typed secret and a text repeating it', () => {
    const page = pageWith([
      el('marked', 'INPUT', { value: '', marked: true }),
      el('redrawn', 'INPUT', { value: CARD }),
      el('echo', 'P', {}, CARD),
      el('holder', 'INPUT', { value: 'ALICE MARTIN' }),
      el('label', 'LABEL', {}, 'Card number'),
    ])
    expect(page.mask([CARD])).toBe(3)
    expect(page.covered().toSorted()).toEqual(['echo', 'marked', 'redrawn'])
  })

  test('cover a value drawn one character per element by the element holding them all', () => {
    const digits = CARD_DIGITS.split('').map((digit, i) =>
      el(`digit-${String(i)}`, 'SPAN', {}, digit)
    )
    const page = pageWith([
      el('label', 'SPAN', {}, 'Card entered'),
      el('digits', 'P', {}, ...digits),
    ])
    expect(page.mask([CARD])).toBe(1)
    expect(page.covered()).toEqual(['digits'])
  })

  test('find a value without its spaces, with invisible characters, or in another Unicode form', () => {
    const page = pageWith([
      el('joined', 'P', {}, CARD_DIGITS),
      el('zero-width', 'P', {}, '4970\u200B1012\u200C3456\uFEFF7890'),
      el('composed', 'P', {}, 'mot de passe: caf\u00E9-42'),
      el('other', 'P', {}, '4970 1012 3456'),
    ])
    expect(page.mask([CARD, 'cafe\u0301-42'])).toBe(3)
    expect(page.covered().toSorted()).toEqual(['composed', 'joined', 'zero-width'])
  })

  test('leave the last four digits shown alone visible: a fragment is not the secret', () => {
    const page = pageWith([el('last-four', 'P', {}, '\u2022\u2022\u2022\u2022 7890')])
    expect(page.mask([CARD])).toBe(0)
  })

  test('keep the case: a value written in another case is not the one typed', () => {
    const page = pageWith([el('shout', 'P', {}, 'HUNTER-TWO')])
    expect(page.mask(['hunter-two'])).toBe(0)
  })

  test('cover the innermost element only, not the long text around it', () => {
    const article = el(
      'article',
      'ARTICLE',
      {},
      el('intro', 'P', {}, 'Your order 1048 ships on Monday from the Lyon depot.'),
      el('code', 'P', {}, 'Door code: ', el('value', 'B', {}, '731'), ', valid today.'),
      el('outro', 'P', {}, 'Thank you for ordering from us; reply to this mail with questions.')
    )
    const page = pageWith([el('main', 'MAIN', {}, article)])
    expect(page.mask(['731'])).toBe(1)
    expect(page.covered()).toEqual(['value'])
  })

  test('cover the smallest element a value runs across, not its ancestors', () => {
    const page = pageWith([
      el(
        'section',
        'SECTION',
        {},
        el('heading', 'H2', {}, 'Saved token'),
        el('token', 'P', {}, el('head', 'SPAN', {}, 'tok_9f3'), el('tail', 'SPAN', {}, 'a71c'))
      ),
    ])
    expect(page.mask(['tok_9f3a71c'])).toBe(1)
    expect(page.covered()).toEqual(['token'])
  })

  test('cover every field of one group whose values, joined, hold the value', () => {
    const page = pageWith([
      el(
        'groups',
        'DIV',
        {},
        el('group-1', 'INPUT', { value: '4970' }),
        el('group-2', 'INPUT', { value: '1012' }),
        el('group-3', 'INPUT', { value: '3456' }),
        el('group-4', 'INPUT', { value: '7890' })
      ),
    ])
    expect(page.mask([CARD])).toBe(4)
  })

  test('cover only the fields of a group that hold part of the value', () => {
    const page = pageWith([
      el('card', 'INPUT', { value: CARD }),
      el('holder', 'INPUT', { value: 'ALICE MARTIN' }),
      el('expiry', 'INPUT', { value: '09/29' }),
    ])
    expect(page.mask([CARD])).toBe(1)
    expect(page.covered()).toEqual(['card'])
  })

  test('join only the fields that show their value, and cover only those a place runs over', () => {
    const page = pageWith([
      el(
        'groups',
        'DIV',
        {},
        el('before', 'INPUT', { value: '1111' }),
        el('group-1', 'INPUT', { value: '4970' }),
        el('token', 'INPUT', { value: 'csrf-a8', type: 'hidden' }),
        el('group-2', 'INPUT', { value: '1012' }),
        el('remember', 'INPUT', { value: 'on', type: 'checkbox' }),
        el('group-3', 'INPUT', { value: '3456' }),
        el('group-4', 'INPUT', { value: '7890' }),
        el('after', 'INPUT', { value: '2222' })
      ),
    ])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered().toSorted()).toEqual(['group-1', 'group-2', 'group-3', 'group-4'])
  })

  test('join the fields of one form however each is wrapped, and leave the next field visible', () => {
    const wrapped = ['4970', '1012', '3456', '7890'].map((value, k) =>
      el(`wrap-${String(k + 1)}`, 'DIV', {}, el(`group-${String(k + 1)}`, 'INPUT', { value }))
    )
    const page = pageWith([
      el(
        'form',
        'FORM',
        {},
        el('groups', 'DIV', {}, ...wrapped),
        el('holder', 'INPUT', { value: 'ALICE MARTIN' })
      ),
    ])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered().toSorted()).toEqual(['group-1', 'group-2', 'group-3', 'group-4'])
  })

  test("neither search nor join a field still holding the engine's own plain text", () => {
    const boxes = [
      el('box-1', 'INPUT', { value: '48', own: true }),
      el('box-2', 'INPUT', { value: '21', own: true }),
      el('box-3', 'INPUT', { value: '' }),
    ]
    expect(pageWith([el('form', 'FORM', {}, ...boxes)]).mask(['4821'], ['48', '21'])).toBe(0)
    // Without the engine's word for them, the same boxes spell the code and are covered.
    const page = pageWith([el('form', 'FORM', {}, ...boxes)])
    expect(page.mask(['4821'], [])).toBe(2)
  })

  test('search a field again once the page changed what the engine typed, and end a run at an own field', () => {
    const page = pageWith([
      el(
        'form',
        'FORM',
        {},
        el('reformatted', 'INPUT', { value: '4821', own: true }),
        el('a', 'INPUT', { value: '48' }),
        el('mine', 'INPUT', { value: 'x', own: true }),
        el('b', 'INPUT', { value: '21' })
      ),
    ])
    expect(page.mask(['4821'], ['48 21', 'x'])).toBe(1)
    expect(page.covered()).toEqual(['reformatted'])
  })

  test("never take a field marked for a credential as the engine's own text", () => {
    const page = pageWith([el('card', 'INPUT', { value: '4821', marked: true, own: true })])
    expect(page.mask(['4821'], ['4821'])).toBe(1)
  })

  test('join the wrapped fields of the page outside any form', () => {
    const wrapped = ['4970', '1012', '3456', '7890'].map((value, k) =>
      el(`wrap-${String(k + 1)}`, 'DIV', {}, el(`group-${String(k + 1)}`, 'INPUT', { value }))
    )
    const page = pageWith([...wrapped, el('holder', 'INPUT', { value: 'ALICE MARTIN' })])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered()).not.toContain('holder')
  })

  test('cover the shortest run of fields that holds the value, not a field before it', () => {
    const page = pageWith([
      el(
        'form',
        'FORM',
        {},
        el('wrap-0', 'DIV', {}, el('reference', 'INPUT', { value: '4970' })),
        ...['4970', '1012', '3456', '7890'].map((value, k) =>
          el(`wrap-${String(k + 1)}`, 'DIV', {}, el(`group-${String(k + 1)}`, 'INPUT', { value }))
        )
      ),
    ])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered()).not.toContain('reference')
  })

  test('never join the fields of two forms', () => {
    const page = pageWith([
      el(
        'first',
        'FORM',
        {},
        el('a', 'INPUT', { value: '4970' }),
        el('b', 'INPUT', { value: '1012' })
      ),
      el(
        'second',
        'FORM',
        {},
        el('c', 'INPUT', { value: '3456' }),
        el('d', 'INPUT', { value: '7890' })
      ),
    ])
    expect(page.mask([CARD])).toBe(0)
  })

  test('never join a field outside a form with the fields of a form', () => {
    const page = pageWith([
      el('a', 'INPUT', { value: '4970' }),
      el(
        'form',
        'FORM',
        {},
        el('b', 'INPUT', { value: '1012' }),
        el('c', 'INPUT', { value: '3456' }),
        el('d', 'INPUT', { value: '7890' })
      ),
    ])
    expect(page.mask([CARD])).toBe(0)
  })

  test('join the fields of one form each inside a component of its own, in page order', () => {
    const boxes = ['4970', '1012', '3456', '7890'].map((value, k) => {
      const field = el(`group-${String(k + 1)}`, 'INPUT', { value })
      // The second and fourth boxes are components; the others sit in the form itself.
      return k % 2 === 1
        ? el(`box-${String(k + 1)}`, 'CARD-BOX', { shadow: [el('frame', 'DIV', {}, field)] })
        : el(`box-${String(k + 1)}`, 'DIV', {}, field)
    })
    const page = pageWith([
      el('form', 'FORM', {}, ...boxes, el('holder', 'INPUT', { value: 'ALICE MARTIN' })),
    ])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered().toSorted()).toEqual(['group-1', 'group-2', 'group-3', 'group-4'])
  })

  test('join a field with the form `form=` names, wherever it sits', () => {
    const form = el(
      'form',
      'FORM',
      {},
      ...['4970', '1012', '3456'].map((value, k) =>
        el(`wrap-${String(k + 1)}`, 'DIV', {}, el(`group-${String(k + 1)}`, 'INPUT', { value }))
      )
    )
    const page = pageWith([form, el('group-4', 'INPUT', { value: '7890', form })])
    expect(page.mask([CARD])).toBe(4)
    expect(page.covered().toSorted()).toEqual(['group-1', 'group-2', 'group-3', 'group-4'])
  })

  test('look inside open shadow roots, and cover the host of text a shadow root holds itself', () => {
    const page = pageWith([
      el('host', 'CARD-FIELD', {
        shadow: [
          el('inner', 'INPUT', { value: CARD }),
          el('echo', 'SPAN', {}, '4970', '1012 3456 7890'),
        ],
      }),
      el('bare-host', 'TOKEN-VIEW', { shadow: ['hunter-two'] }),
    ])
    expect(page.mask([CARD, 'hunter-two'])).toBe(3)
    expect(page.covered().toSorted()).toEqual(['bare-host', 'echo', 'inner'])
  })

  test('look inside the frames of the same site, at their offset', () => {
    const page = pageWith(
      [el('top', 'P', {}, 'Payment')],
      [{ body: [el('framed', 'P', {}, el('a', 'SPAN', {}, '4970 1012'), ' 3456 7890')], x: 300 }]
    )
    expect(page.mask([CARD])).toBe(1)
    expect(page.covered()).toEqual(['framed'])
  })

  test('do not read the text of scripts and styles', () => {
    const page = pageWith([
      el('script', 'SCRIPT', {}, `const card = '${CARD}'`),
      el('style', 'STYLE', {}, `.x::after { content: '${CARD}' }`),
    ])
    expect(page.mask([CARD])).toBe(0)
  })

  test('answer only a count, and draw no secret into a cover', () => {
    const page = pageWith([el('echo', 'P', {}, `Paid with ${CARD}`)])
    const answer = page.mask([CARD])
    expect(answer).toBe(1)
    expect(JSON.stringify(page.covers)).not.toContain('4970')
    expect(typeof page.coversHold([CARD])).toBe('boolean')
  })

  test('cover only the marked fields when no secret was typed', () => {
    const page = pageWith([
      el('marked', 'INPUT', { value: 'x', marked: true }),
      el('echo', 'P', {}, CARD),
    ])
    expect(page.mask([])).toBe(1)
    expect(page.mask()).toBe(1)
  })

  test('draw one cover per element, however often it holds a value', () => {
    const page = pageWith([el('echo', 'P', {}, CARD, ' and again ', CARD)])
    expect(page.mask([CARD, CARD])).toBe(1)
  })
})

describe('after the picture, the covers', () => {
  test('hold while the page shows the same values in the same places', () => {
    const page = pageWith([el('echo', 'P', {}, CARD)])
    page.mask([CARD])
    expect(page.coversHold([CARD])).toBe(true)
  })

  test('do not hold once a covered element moved', () => {
    const echo = el('echo', 'P', {}, CARD)
    const page = pageWith([echo])
    page.mask([CARD])
    echo.rect = { ...echo.rect, top: 300 }
    expect(page.coversHold([CARD])).toBe(false)
  })

  test('do not hold once the page removed a cover', () => {
    const page = pageWith([el('echo', 'P', {}, CARD)])
    page.mask([CARD])
    page.covers[0]?.remove()
    expect(page.coversHold([CARD])).toBe(false)
  })

  test('do not hold once the page shows the value somewhere new', () => {
    const late = el('late', 'P', {}, 'Loading')
    const page = pageWith([el('echo', 'P', {}, CARD), late])
    page.mask([CARD])
    ;(late.childNodes as FakeNode[]).splice(0, 1, textNode(CARD))
    expect(page.coversHold([CARD])).toBe(false)
  })

  test('do not hold on a document that drew none, nor on another document', () => {
    const page = pageWith([el('echo', 'P', {}, CARD)])
    expect(page.coversHold([CARD])).toBe(false)
    page.stamp('typed-here')
    expect(page.maskOn('typed-here', [CARD])).toBe(1)
    expect(page.coversHoldOn('typed-elsewhere', [CARD])).toBe(false)
    expect(page.coversHoldOn('typed-here', [CARD])).toBe(true)
    page.unmask()
    expect(page.coversHold([CARD])).toBe(false)
  })
})

describe('the stamp of a document', () => {
  test('lets the covers search for the secrets only on the document stamped as expected', () => {
    const page = pageWith([el('echo', 'P', {}, CARD)])
    page.stamp('typed-here')
    expect(page.maskOn('typed-elsewhere', [CARD])).toBe(-1)
    expect(page.covers).toHaveLength(0)
    expect(page.maskOn('typed-here', [CARD])).toBe(1)
  })

  test('a document never stamped is no document secrets were typed on', () => {
    const page = pageWith([el('echo', 'P', {}, CARD)])
    expect(page.maskOn('typed-here', [CARD])).toBe(-1)
  })
})
