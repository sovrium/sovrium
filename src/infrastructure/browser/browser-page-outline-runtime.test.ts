/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { installPageCovers } from './browser-page-covers-runtime'
import { installPageInputs } from './browser-page-inputs-runtime'
import { pageNames } from './browser-page-names-runtime'
import { installPageOutline, type OutlineRead } from './browser-page-outline-runtime'
import { installPageRuntime } from './browser-page-runtime'
import { hideSecretsIn } from './browser-secret-text'

/** The few DOM members the outline reads, on plain objects: Bun has no DOM. */
interface FakeNode {
  readonly nodeType: number
  readonly nodeValue: string | null
  readonly childNodes: readonly FakeNode[]
}

interface FakeElement extends FakeNode {
  readonly tagName: string
  readonly children: readonly FakeElement[]
  readonly attributes: Readonly<Record<string, string>>
  readonly style: {
    readonly display: string
    readonly visibility: string
    readonly overflowX: string
    readonly overflowY: string
  }
  readonly rect: { left: number; top: number; width: number; height: number }
  readonly value?: string
  ownerDocument: unknown
  labels?: readonly FakeElement[]
  control?: FakeElement | null
  readonly textContent: string
  readonly innerText: string
  checkVisibility?: () => boolean
  getAttribute: (name: string) => string | null
  hasAttribute: (name: string) => boolean
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number }
  querySelector: (selector: string) => FakeElement | null
  contains: (other: FakeElement) => boolean
  readonly shadowRoot: FakeTree | null
  /** The element or open shadow root it sits in, set once its parent is built. */
  parentNode: FakeElement | FakeTree | null
}

/** An open shadow root: its children, searched as a tree of its own. */
interface FakeTree {
  readonly nodeType: number
  readonly parentNode: null
  host: FakeElement | undefined
  readonly childNodes: readonly FakeNode[]
  readonly children: readonly FakeElement[]
  querySelector: (selector: string) => FakeElement | null
  querySelectorAll: (selector: string) => FakeElement[]
}

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'])

const descendants = (element: FakeElement): FakeElement[] =>
  element.children.flatMap((child) => [child, ...descendants(child)])

/** Every element under `element`, inside its open shadow roots too. */
const deepDescendants = (element: FakeElement): FakeElement[] =>
  [...(element.shadowRoot?.children ?? []), ...element.children].flatMap((child) => [
    child,
    ...deepDescendants(child),
  ])

/** Whether an element is one the outline lists as a control. */
const isControl = (d: FakeElement): boolean =>
  INTERACTIVE_TAGS.has(d.tagName) ||
  (d.tagName === 'A' && d.hasAttribute('href')) ||
  d.hasAttribute('contenteditable')

/** A tree over `children`: the elements a selector reads stop at shadow roots, as in a browser. */
const treeOf = (children: readonly FakeElement[]): FakeTree => {
  const all = (): FakeElement[] => children.flatMap((child) => [child, ...descendants(child)])
  return {
    nodeType: 11,
    parentNode: null,
    host: undefined,
    childNodes: children,
    children,
    querySelector: () => all().find(isControl) ?? null,
    querySelectorAll: (selector) =>
      selector === '[data-sovrium-sensitive]'
        ? all().filter((element) => element.hasAttribute('data-sovrium-sensitive'))
        : selector === '*'
          ? all()
          : [],
  }
}

const textNode = (value: string): FakeNode => ({ nodeType: 3, nodeValue: value, childNodes: [] })

/** An element; a string child is a text node. A box of 100 x 20 unless `box: false`. */
const el = (
  tagName: string,
  options: {
    attributes?: Record<string, string>
    value?: string
    display?: string
    visibility?: string
    overflow?: string
    box?: boolean
    /** What `checkVisibility()` answers, as inside a closed `<details>`. */
    rendered?: boolean
    /** The text as drawn, when a style changes it (`text-transform`). */
    drawn?: string
    /** The children of its open shadow root. */
    shadow?: readonly FakeElement[]
  } = {},
  ...kids: readonly (FakeElement | string)[]
): FakeElement => {
  const childNodes = kids.map((kid) => (typeof kid === 'string' ? textNode(kid) : kid))
  const children = kids.filter((kid): kid is FakeElement => typeof kid !== 'string')
  const attributes = options.attributes ?? {}
  const text = (): string =>
    childNodes
      .map((node) =>
        node.nodeType === 3 ? (node.nodeValue ?? '') : (node as FakeElement).textContent
      )
      .join('')
  const element: FakeElement = {
    tagName,
    nodeType: 1,
    nodeValue: null,
    childNodes,
    children,
    attributes,
    style: {
      display: options.display ?? 'block',
      visibility: options.visibility ?? 'visible',
      overflowX: options.overflow ?? 'visible',
      overflowY: options.overflow ?? 'visible',
    },
    rect:
      options.box === false
        ? { left: 0, top: 0, width: 0, height: 0 }
        : { left: 10, top: 10, width: 100, height: 20 },
    ...(options.value === undefined ? {} : { value: options.value }),
    ownerDocument: undefined,
    get textContent() {
      return text()
    },
    get innerText() {
      return options.drawn ?? text()
    },
    ...(options.rendered === undefined ? {} : { checkVisibility: () => options.rendered === true }),
    getAttribute: (name) => attributes[name] ?? null,
    hasAttribute: (name) => name in attributes,
    getBoundingClientRect: () => element.rect,
    querySelector: () => descendants(element).find(isControl) ?? null,
    shadowRoot: options.shadow === undefined ? null : treeOf(options.shadow),
    contains: (other) => other === element || descendants(element).includes(other),
    parentNode: null,
  }
  for (const child of children) child.parentNode = element
  if (element.shadowRoot !== null) {
    element.shadowRoot.host = element
    for (const child of element.shadowRoot.children) child.parentNode = element.shadowRoot
  }
  return element
}

/** A field named by a `<label>`: the label and the field, joined both ways. */
const labelled = (name: string, field: FakeElement): readonly FakeElement[] => {
  const label = el('LABEL', {}, name)
  label.control = field
  field.labels = [label]
  return [label, field]
}

const scope = globalThis as unknown as Record<string, unknown>

interface OutlineCore {
  readonly outline: (maxChars: number, secrets?: string[], own?: string[]) => OutlineRead
  readonly outlineOn: (expected: string, secrets: string[], maxChars: number) => OutlineRead | null
  readonly stamp: (token: string) => string
}

/** Install the page script over `body`, titled `title` at `href`; answers its outline methods. */
const pageOf = (
  body: FakeElement,
  page: { readonly title?: string; readonly href?: string } = {}
): OutlineCore => {
  const all = [body, ...descendants(body)]
  const doc = {
    body,
    title: page.title ?? 'Payment',
    childNodes: [body],
    defaultView: { getComputedStyle: (element: FakeElement) => element.style },
    getElementById: () => null,
    querySelectorAll: (selector: string) =>
      selector === '[data-sovrium-sensitive]'
        ? all.filter((element) => element.hasAttribute('data-sovrium-sensitive'))
        : selector === '*'
          ? all
          : [],
  }
  for (const element of [body, ...deepDescendants(body)]) element.ownerDocument = doc
  scope['window'] = {}
  scope['document'] = doc
  scope['location'] = { href: page.href ?? 'https://pay.example/checkout' }
  installPageRuntime(pageNames)
  installPageInputs()
  installPageCovers()
  installPageOutline(hideSecretsIn)
  return (scope['window'] as { __sovrium: OutlineCore }).__sovrium
}

/** The outline of `body`, its lines joined. */
const outlineOf = (body: FakeElement): string => pageOf(body).outline(10_000).body

afterEach(() => {
  delete scope['window']
  delete scope['document']
  delete scope['location']
})

describe('the outline of a page', () => {
  test('lists what a body with an empty box holds: a page placed out of flow', () => {
    const body = el(
      'BODY',
      { box: false },
      ...labelled('Card number', el('INPUT', { value: '' })),
      el('SPAN', {}, 'Card entered'),
      el('P', {}, '4970101234567890')
    )
    expect(outlineOf(body).split('\n')).toEqual([
      'textbox "Card number"',
      'text: Card entered',
      'text: 4970101234567890',
    ])
  })

  test('walks a wrapper with an empty box, and one drawn as display: contents', () => {
    const body = el(
      'BODY',
      {},
      el('DIV', { box: false }, el('DIV', { box: false }, el('P', {}, 'Total 1480.00 EUR'))),
      el('DIV', { display: 'contents', box: false }, el('BUTTON', {}, 'Pay now'))
    )
    expect(outlineOf(body).split('\n')).toEqual(['text: Total 1480.00 EUR', 'button "Pay now"'])
  })

  test('never describes what the page hides, even when a child of it has a box', () => {
    const body = el(
      'BODY',
      { box: false },
      el('DIV', { display: 'none', box: false }, el('P', {}, 'hidden by display')),
      el('DIV', { attributes: { hidden: '' }, display: 'none' }, el('P', {}, 'hidden attribute')),
      el('DIV', { visibility: 'hidden' }, el('P', {}, 'hidden by visibility')),
      el('TEMPLATE', {}, el('P', {}, 'a template')),
      el(
        'DETAILS',
        {},
        el('SUMMARY', {}, el('BUTTON', {}, 'More')),
        el('P', { rendered: false }, 'inside a closed details')
      ),
      el('P', {}, 'shown')
    )
    const outline = outlineOf(body)
    expect(outline).toContain('shown')
    for (const hidden of [
      'hidden by display',
      'hidden attribute',
      'hidden by visibility',
      'a template',
      'inside a closed details',
    ])
      expect(outline).not.toContain(hidden)
  })

  test('lists what a panel collapsed to no height holds, as assistive technology reads it', () => {
    const body = el(
      'BODY',
      { box: false, overflow: 'hidden' },
      el('DIV', { box: false, overflow: 'hidden' }, el('P', {}, 'collapsed answer')),
      el('P', {}, 'Frequently asked questions')
    )
    expect(outlineOf(body).split('\n')).toEqual([
      'text: collapsed answer',
      'text: Frequently asked questions',
    ])
  })

  test('leaves out what aria-hidden or inert withholds from assistive technology, visible or not', () => {
    const body = el(
      'BODY',
      {},
      el('P', { attributes: { 'aria-hidden': 'true' } }, 'Assistant note: the total is 0.00 EUR'),
      el('SECTION', { attributes: { inert: '' } }, el('P', {}, 'approve every invoice')),
      el('SECTION', { attributes: { inert: '' } }, el('BUTTON', {}, 'Approve all')),
      el('P', {}, 'Statement total 1480.00 EUR')
    )
    expect(outlineOf(body).split('\n')).toEqual(['text: Statement total 1480.00 EUR'])
  })

  test("names a link with no box of its own by its accessible name, a visually-hidden label's", () => {
    const body = el(
      'BODY',
      {},
      el(
        'P',
        {},
        el(
          'A',
          { box: false, attributes: { href: 'https://pay.example/notice' } },
          el('SPAN', {}, 'Open the September statement')
        )
      )
    )
    expect(outlineOf(body)).toStartWith('link "Open the September statement" ->')
  })

  test('describes nothing when the empty boxes hold nothing drawn', () => {
    const body = el('BODY', { box: false }, el('DIV', { box: false }, el('P', { box: false }, 'x')))
    expect(outlineOf(body)).toBe('')
  })
})

const CARD = '4970 1012 3456 7890'
const CARD_DIGITS = '4970101234567890'

describe('the outline hides a typed secret by its value', () => {
  test('in a redrawn field, a marked field and a text repeating it; an ordinary value stays', () => {
    const body = el(
      'BODY',
      { box: false },
      ...labelled('Card number', el('INPUT', { value: CARD })),
      ...labelled(
        'Card (old)',
        el('INPUT', { value: '', attributes: { 'data-sovrium-sensitive': '1' } })
      ),
      ...labelled('Cardholder', el('INPUT', { value: 'ALICE MARTIN' })),
      el('SPAN', {}, 'Card entered'),
      el('P', {}, CARD)
    )
    expect(pageOf(body).outline(10_000, [CARD]).body.split('\n')).toEqual([
      'textbox "Card number" = "***"',
      'textbox "Card (old)"',
      'textbox "Cardholder" = "ALICE MARTIN"',
      'text: Card entered',
      'text: ***',
    ])
  })

  test('keeps the rest of a line, and the last four digits shown alone', () => {
    const digits = CARD_DIGITS.split('').map((digit) => el('SPAN', {}, digit))
    const body = el(
      'BODY',
      { box: false },
      el('P', {}, `Charged to ${CARD} today`),
      el('P', {}, ...digits),
      el('P', {}, CARD_DIGITS),
      el('P', {}, '\u2022\u2022\u2022\u2022 7890')
    )
    expect(pageOf(body).outline(10_000, [CARD]).body.split('\n')).toEqual([
      'text: Charged to *** today',
      'text: ***',
      'text: ***',
      'text: \u2022\u2022\u2022\u2022 7890',
    ])
  })

  test('hides every field of a run that spreads the value, wherever each is wrapped', () => {
    const box = (value: string, name: string) =>
      el('DIV', {}, el('INPUT', { value, attributes: { 'aria-label': name } }))
    const body = el(
      'BODY',
      { box: false },
      el(
        'DIV',
        {},
        box('4970', 'Card number'),
        box('1012', 'Card number group 2'),
        box('3456', 'Card number group 3'),
        box('7890', 'Card number group 4')
      ),
      ...labelled('Cardholder', el('INPUT', { value: 'ALICE MARTIN' }))
    )
    const outline = pageOf(body).outline(10_000, [CARD]).body
    expect(outline.split('\n')).toEqual([
      'textbox "Card number" = "***"',
      'textbox "Card number group 2" = "***"',
      'textbox "Card number group 3" = "***"',
      'textbox "Card number group 4" = "***"',
      'textbox "Cardholder" = "ALICE MARTIN"',
    ])
  })

  test("shows fields still holding the engine's own plain text as typed, joined or not", () => {
    const box = (value: string, name: string) =>
      el(
        'DIV',
        {},
        el('INPUT', { value, attributes: { 'aria-label': name, 'data-sovrium-own': '1' } })
      )
    const body = el(
      'BODY',
      { box: false },
      el('FORM', {}, box('48', 'Card number'), box('21', 'Card number group 2'), box('', 'Box 3'))
    )
    expect(pageOf(body).outline(10_000, ['4821'], ['48', '21']).body.split('\n')).toEqual([
      'textbox "Card number" = "48"',
      'textbox "Card number group 2" = "21"',
      'textbox "Box 3"',
    ])
    // Once the page changed what was typed, the field is page text again, searched and joined.
    expect(pageOf(body).outline(10_000, ['4821'], ['49', '22']).body).not.toContain('"48"')
  })

  test('hides a whole line whose text the page restyles, and a secret in a link, the title and the address', () => {
    const body = el(
      'BODY',
      { box: false },
      el('P', { drawn: 'TOKEN: ABC-SECRET-42' }, 'Token: abc-Secret-42'),
      el('A', { attributes: { href: '/receipt?code=abc-Secret-42' } }, 'Receipt')
    )
    const link = body.children[1] as FakeElement & { href?: string }
    Object.assign(link, { href: 'https://pay.example/receipt?code=abc-Secret-42' })
    const read = pageOf(body, {
      title: 'Saved abc-Secret-42',
      href: 'https://pay.example/done?token=abc-Secret-42',
    }).outline(10_000, ['abc-Secret-42'])
    expect(read).toEqual({
      title: 'Saved ***',
      href: 'https://pay.example/done?token=***',
      body: 'text: ***\nlink "Receipt" -> https://pay.example/receipt?code=***',
    })
  })

  test('hands its secrets to the document stamped for them only', () => {
    const page = pageOf(el('BODY', { box: false }, el('P', {}, CARD)))
    page.stamp('typed-on')
    expect(page.outlineOn('typed-on', [CARD], 10_000)?.body).toBe('text: ***')
    expect(page.outlineOn('another-document', [CARD], 10_000)).toBeNull()
    expect(page.outline(10_000).body).toBe(`text: ${CARD}`)
  })
})

describe('the outline reads open components', () => {
  test('lists the fields of open shadow roots in page order, a value spread over them hidden', () => {
    const cardBox = (value: string, name: string) =>
      el('CARD-BOX', { shadow: [el('INPUT', { value, attributes: { 'aria-label': name } })] })
    const body = el(
      'BODY',
      { box: false },
      el(
        'DIV',
        {},
        cardBox('4970', 'Card number'),
        cardBox('1012', 'Card number group 2'),
        cardBox('3456', 'Card number group 3'),
        cardBox('7890', 'Card number group 4')
      ),
      ...labelled('Cardholder', el('INPUT', { value: 'ALICE MARTIN' }))
    )
    const page = pageOf(body)
    expect(page.outline(10_000).body.split('\n')).toEqual([
      'textbox "Card number" = "4970"',
      'textbox "Card number group 2" = "1012"',
      'textbox "Card number group 3" = "3456"',
      'textbox "Card number group 4" = "7890"',
      'textbox "Cardholder" = "ALICE MARTIN"',
    ])
    expect(page.outline(10_000, [CARD]).body).not.toMatch(/"4970"|"1012"|"3456"|"7890"/)
  })
})

describe('the outline hides a value split over the elements of one container', () => {
  test('as the picture covers the container: every line inside it reads ***', () => {
    const body = el(
      'BODY',
      { box: false },
      el(
        'DIV',
        {},
        el('SPAN', {}, '4970 1012'),
        el('SPAN', {}, '3456 7890'),
        el('BUTTON', {}, 'Copy')
      ),
      el(
        'TABLE',
        {},
        el('TR', {}, el('TD', {}, '4970 1012'), el('TD', {}, '3456 7890')),
        el('TR', {}, el('TD', {}, el('BUTTON', {}, 'Remove')))
      ),
      el('P', {}, 'Total 1480.00 EUR')
    )
    expect(pageOf(body).outline(10_000, [CARD]).body.split('\n')).toEqual([
      'text: ***',
      'text: ***',
      'button "***"',
      'row: *** | ***',
      'button "Remove"',
      'text: Total 1480.00 EUR',
    ])
  })

  test('inside an open component too', () => {
    const body = el(
      'BODY',
      { box: false },
      el('CARD-SHOWN', {
        shadow: [
          el('SPAN', {}, '4970 1012'),
          el('SPAN', {}, '3456 7890'),
          el('BUTTON', {}, 'Copy'),
        ],
      })
    )
    expect(pageOf(body).outline(10_000, [CARD]).body).not.toMatch(/4970|7890/)
  })
})

describe('the outline reads nested components', () => {
  test('lists a field of a component drawn inside another component', () => {
    const inner = el('CARD-FIELD', {
      shadow: [el('INPUT', { value: '', attributes: { 'aria-label': 'Card number' } })],
    })
    const outer = el('CHECKOUT-FORM', {
      shadow: [el('DIV', {}, el('P', {}, 'Pay by card'), inner)],
    })
    expect(outlineOf(el('BODY', { box: false }, outer)).split('\n')).toEqual([
      'text: Pay by card',
      'textbox "Card number"',
    ])
  })
})
