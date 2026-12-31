/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ENGINE_COMPONENT_TYPES, TEXT_ELEMENTS } from '../engine-component-types'
import {
  COMPONENT_STATES,
  COMPONENT_STATE_VARIANTS,
  ComponentStyleSchema,
  DesignComponentsSchema,
  TextComponentStyleSchema,
  applyActiveSectionVariant,
  applyComponentStateVariant,
  componentClassesCandidates,
  designComponentClassCandidates,
} from './components'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignComponentsSchema)(input, { onExcessProperty: 'error' })

const decodeStyle = (input: unknown): unknown =>
  Schema.decodeUnknownSync(ComponentStyleSchema)(input, { onExcessProperty: 'error' })

describe('ENGINE_COMPONENT_TYPES', () => {
  test('excludes the type with no engine-owned element to style', () => {
    // A real, styleable-looking type an author could reach for, which is what
    // makes the exclusion worth asserting. Types that do not exist at all are
    // not listed: asserting their absence would be unfailable rather than
    // protective.
    const types: readonly string[] = ENGINE_COMPONENT_TYPES
    expect(types).not.toContain('customHTML')
  })

  test('carries the command palette, whose overlay the engine draws', () => {
    const types: readonly string[] = ENGINE_COMPONENT_TYPES
    expect(types).toContain('command')
  })

  test('carries the ordinary engine types', () => {
    const types: readonly string[] = ENGINE_COMPONENT_TYPES
    for (const included of ['button', 'table', 'dialog', 'card', 'input', 'text']) {
      expect(types).toContain(included)
    }
  })

  test('holds no duplicates', () => {
    // `allComponents` is keyed by type literal, and two entries may share a
    // fields record. A repeated literal would collapse silently inside the
    // `Schema.Struct` built from this list, so the dedup is asserted rather
    // than assumed.
    expect(new Set(ENGINE_COMPONENT_TYPES).size).toBe(ENGINE_COMPONENT_TYPES.length)
  })

  test('is not empty, and the schema exposes one key per type', () => {
    // A floor, not an exact count: the type set grows. What must hold is that
    // the derivation produced something and that nothing was lost between the
    // list and the Struct built from it.
    expect(ENGINE_COMPONENT_TYPES.length).toBeGreaterThan(50)
    // `markdown` and `consent-banner` are the two keys that are not engine types:
    // the first styles articles, the second the banner every page carries.
    expect(Object.keys(DesignComponentsSchema.fields).toSorted()).toEqual(
      [...ENGINE_COMPONENT_TYPES, 'markdown', 'consent-banner'].toSorted()
    )
  })
})

describe('DesignComponentsSchema', () => {
  test('accepts the consent banner by its parts, and refuses a part it does not draw', () => {
    const banner = {
      'consent-banner': {
        parts: { root: 'rounded-none', title: 'font-serif', action: 'uppercase' },
      },
    }
    expect(decode(banner)).toEqual(banner)
    expect(() => decode({ 'consent-banner': { parts: { acceptButton: 'bg-green-600' } } })).toThrow(
      /acceptButton is not a part of consent-banner/
    )
  })

  test('round-trips classes on a part', () => {
    const styles = { button: { parts: { root: 'rounded-none tracking-tight' } } }

    expect(decode(styles)).toEqual(styles)
  })

  test('NAMES an unknown component type rather than dropping it', () => {
    // The whole reason this is a closed Struct. An Effect v4 `Schema.Record`
    // deletes an entry whose key fails the key schema — no error, under any
    // option — so `buton` would decode clean and style nothing.
    expect(() => decode({ buton: { parts: { root: 'rounded-none' } } })).toThrow(/buton/)
  })

  test('refuses a type the engine does not draw', () => {
    expect(() => decode({ customHTML: { parts: { root: 'p-4' } } })).toThrow(/customHTML/)
    expect(() => decode({ 'schema-json-editor': { parts: { root: 'p-4' } } })).toThrow(
      /schema-json-editor/
    )
  })

  test('an empty block is legal — declaring the key and styling nothing is a real state', () => {
    expect(decode({})).toEqual({})
  })

  test("`markdown` decodes the shape a page's `markdown.classes` takes", () => {
    const styles = {
      markdown: {
        parts: { heading2: 'mt-12', calloutNote: 'border-l-4' },
        states: { current: { navLink: 'font-medium' } },
      },
    }

    expect(decode(styles)).toEqual(styles)
  })

  test('refuses a part the type does not draw, naming the parts it has', () => {
    expect(() => decode({ code: { parts: { copyButton: 'x' } } })).toThrow(
      /copyButton is not a part of code\. Its parts are: root, frame, caption, copy/
    )
  })

  test('`text.elements` round-trips a class list per element', () => {
    const styles = { text: { parts: { root: 'mt-2' }, elements: { h2: 'mt-8', span: 'italic' } } }

    expect(decode(styles)).toEqual(styles)
  })

  test('`text.elements` refuses an element a text cannot draw, by name', () => {
    expect(() => decode({ text: { elements: { h7: 'tracking-widest' } } })).toThrow(/h7/)
  })

  test('`elements` is refused on any type other than `text`', () => {
    expect(() => decode({ button: { elements: { h2: 'rounded-none' } } })).toThrow(/elements/)
  })

  test('`text.elements` accepts every element a text draws', () => {
    for (const element of TEXT_ELEMENTS) {
      const styles = { text: { elements: { [element]: 'mt-4' } } }
      expect(decode(styles)).toEqual(styles)
    }
  })

  test('only the `text` key takes the text style schema', () => {
    expect(DesignComponentsSchema.fields.text).not.toBe(DesignComponentsSchema.fields.button)
    expect(TextComponentStyleSchema.fields.elements).toBeDefined()
  })
})

describe('ComponentStyleSchema', () => {
  test('round-trips parts, variants, states and replace together', () => {
    const style = {
      parts: { root: 'rounded-none', label: 'font-medium' },
      variants: { destructive: { root: 'border-2' } },
      states: { hover: { root: 'bg-neutral-800' }, disabled: { root: 'opacity-40' } },
      replace: true,
    }

    expect(decodeStyle(style)).toEqual(style)
  })

  test('`replace` is absent rather than defaulted, so the resolver can tell it apart', () => {
    expect(decodeStyle({ parts: { root: 'p-8' } })).toEqual({ parts: { root: 'p-8' } })
  })

  test('refuses a state outside the closed vocabulary', () => {
    expect(() => decodeStyle({ states: { hovered: { root: 'bg-neutral-800' } } })).toThrow(
      /hovered/
    )
  })

  test('refuses a render-computed state, which has no variant to apply', () => {
    // Recorded in executable form: `loading` and `pressed` are deliberately
    // out, because the renderer branches on them rather than the cascade. If
    // renderer support lands, THIS TEST MUST BE INVERTED, not deleted quietly.
    expect(() => decodeStyle({ states: { loading: { root: 'opacity-60' } } })).toThrow(/loading/)
  })

  test('refuses a state class list that repeats its own state prefix', () => {
    // `hover:hover:bg-…` generates no CSS. Silently accepting it is the failure
    // mode this catches — the operator sees a valid config and no hover style.
    expect(() => decodeStyle({ states: { hover: { root: 'hover:bg-neutral-800' } } })).toThrow(
      /hover:bg-neutral-800/
    )
  })

  test('keeps a responsive prefix legal inside a state', () => {
    // Only the FIRST variant segment is checked: the engine prefixes the whole
    // token, so `md:bg-x` under `hover` becomes `hover:md:bg-x`.
    const style = { states: { hover: { root: 'md:bg-neutral-800' } } }

    expect(decodeStyle(style)).toEqual(style)
  })

  test('inherits the class-list safety check on every layer', () => {
    // `TailwindClassListSchema` refuses asset-fetching constructs inside an
    // arbitrary value. That must hold at all three depths, not just the first.
    const fetching = 'bg-[url(https://example.invalid/x.png)]'
    expect(() => decodeStyle({ parts: { root: fetching } })).toThrow()
    expect(() => decodeStyle({ variants: { default: { root: fetching } } })).toThrow()
    expect(() => decodeStyle({ states: { hover: { root: fetching } } })).toThrow()
  })

  test('every state name maps to exactly one Tailwind variant', () => {
    expect(COMPONENT_STATES.length).toBe(Object.keys(COMPONENT_STATE_VARIANTS).length)
    expect(new Set(Object.values(COMPONENT_STATE_VARIANTS)).size).toBe(COMPONENT_STATES.length)
  })
})

describe('applyComponentStateVariant', () => {
  test('adds the state variant to every token', () => {
    expect(applyComponentStateVariant('hover', 'opacity-90 bg-black')).toBe(
      'hover:opacity-90 hover:bg-black'
    )
  })

  test('`focusVisible` becomes `focus-visible:`, not `focusVisible:`', () => {
    // The one name whose key and variant differ. Getting it wrong emits a
    // variant Tailwind does not know, which generates no CSS and fails silently.
    expect(applyComponentStateVariant('focusVisible', 'ring-0')).toBe('focus-visible:ring-0')
  })

  test('a responsive prefix is kept, with the state in front of it', () => {
    expect(applyComponentStateVariant('hover', 'md:bg-x')).toBe('hover:md:bg-x')
  })

  test('collapses whitespace rather than emitting an empty token', () => {
    expect(applyComponentStateVariant('hover', '  a   b  ')).toBe('hover:a hover:b')
    expect(applyComponentStateVariant('hover', '')).toBe('')
  })
})

describe('designComponentClassCandidates', () => {
  test('harvests parts, variants and states across every declared type', () => {
    const candidates = designComponentClassCandidates({
      button: {
        parts: { root: 'rounded-none tracking-tight' },
        variants: { destructive: { root: 'border-2' } },
        states: { hover: { root: 'opacity-90' } },
      },
      table: { parts: { header: 'font-bold' } },
    })
    expect([...candidates].sort()).toEqual([
      'border-2',
      'font-bold',
      'hover:opacity-90',
      'rounded-none',
      'tracking-tight',
    ])
  })

  test('harvests `text.elements`, so an element rule reaches the stylesheet', () => {
    expect(
      designComponentClassCandidates({ text: { elements: { h2: 'section-mark mt-8' } } })
    ).toEqual(['section-mark', 'mt-8'])
  })

  test('a state token is harvested WITH its prefix — the whole point of the walk', () => {
    // The class that reaches the element and the class offered to the CSS
    // engine must be the same string. If they diverge, the element carries a
    // utility the stylesheet never emitted and nothing paints.
    expect(
      designComponentClassCandidates({ button: { states: { focusVisible: { root: 'ring-0' } } } })
    ).toEqual(['focus-visible:ring-0'])
  })

  test('is total over junk — it runs before decode on the precompiled-CSS path', () => {
    expect(designComponentClassCandidates(undefined)).toEqual([])
    expect(designComponentClassCandidates(null)).toEqual([])
    expect(designComponentClassCandidates({ button: null })).toEqual([])
    expect(designComponentClassCandidates({ button: { parts: { root: 42 } } })).toEqual([])
    expect(designComponentClassCandidates({ button: { states: { nope: { root: 'a' } } } })).toEqual(
      []
    )
  })
})

describe('applyActiveSectionVariant', () => {
  test('prefixes every token with the scroll-spy variant', () => {
    expect(applyActiveSectionVariant('border-primary  text-primary')).toBe(
      'data-[active=true]:border-primary data-[active=true]:text-primary'
    )
  })

  test('an absent or empty part yields no class', () => {
    expect(applyActiveSectionVariant(undefined)).toBe('')
    expect(applyActiveSectionVariant('')).toBe('')
  })
})

describe('componentClassesCandidates', () => {
  test('harvests an active-section part under the scroll-spy variant, as the renderer writes it', () => {
    const candidates = componentClassesCandidates({
      markdown: { classes: { parts: { tocLinkActive: 'text-primary' } } },
    })
    expect(candidates).toContain('data-[active=true]:text-primary')
  })

  test('harvests a toc component’s linkActive part under the scroll-spy variant', () => {
    const candidates = componentClassesCandidates([
      { type: 'toc', classes: { parts: { linkActive: 'font-semibold' } } },
    ])
    expect(candidates).toContain('data-[active=true]:font-semibold')
  })

  test('harvests a node’s own classes and a markdown page’s classes, states prefixed', () => {
    const candidates = componentClassesCandidates([
      {
        components: [
          {
            type: 'sidebar',
            classes: { parts: { link: 'h-8' }, states: { current: { link: 'bg-primary-subtle' } } },
          },
        ],
        markdown: { classes: { parts: { heading2: 'text-[24px]' } } },
      },
    ])
    expect(candidates).toContain('h-8')
    expect(candidates).toContain('aria-[current=page]:bg-primary-subtle')
    expect(candidates).toContain('text-[24px]')
  })

  test('returns nothing for a config without classes', () => {
    expect(componentClassesCandidates([{ components: [{ type: 'text' }] }])).toEqual([])
  })
})
