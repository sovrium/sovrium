/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentSchema } from '../..'
import { SpecimenTypeLiteral, specimenFields } from './specimen'

/**
 * Decoded through the FULL component union rather than through a local struct.
 *
 * `component` is a suspended reference to that union, so a local
 * `Schema.Struct({ type, ...specimenFields })` would resolve the same schema by
 * a different route and could pass while the registered branch failed. This
 * decodes exactly what a config file decodes.
 */
const decode = Schema.decodeUnknownSync(ComponentSchema)

/**
 * A decoded specimen holding a component. `component` is injected into the branch
 * by `buildComponentUnion`, like `children`, so the derived branch type does not
 * carry it; these tests pin that the decode keeps it.
 */
interface SpecimenWithComponent {
  readonly component: { readonly type: string; readonly children?: readonly unknown[] }
  readonly showSnippet?: boolean
  readonly showProvenance?: boolean
}

const specimenWithComponent = (decoded: unknown): SpecimenWithComponent =>
  decoded as SpecimenWithComponent
/** The decode error a specimen produces for one inner component, or '' if it decodes. */
const messageFor = (inner: Record<string, unknown>): string => {
  try {
    decode({ type: 'specimen', component: inner })
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('SpecimenTypeLiteral', () => {
  test('decodes the literal value "specimen"', () => {
    expect(Schema.decodeSync(SpecimenTypeLiteral)('specimen')).toBe('specimen')
  })

  test('rejects a near miss', () => {
    expect(() => Schema.decodeUnknownSync(SpecimenTypeLiteral)('specimens')).toThrow()
  })
})

describe('specimenFields', () => {
  test('takes the component it draws through a field the barrel injects', () => {
    // `component` is INJECTED by the barrel rather than declared in the bag —
    // see the type's own doc — so its absence here is the contract, and the
    // decode is what proves the field nonetheless exists.
    expect('component' in specimenFields).toBe(false)
    expect(() => decode({ type: 'specimen', component: { type: 'button' } })).not.toThrow()
  })

  test('takes a NAMED subject instead, from a field declared in the bag', () => {
    // The asymmetry is the point: `subject` holds a type NAME, so it needs
    // nothing from the component union and can be declared where the type is.
    expect('subject' in specimenFields).toBe(true)
    const decoded = decode({ type: 'specimen', subject: { type: 'button' } }) as {
      subject?: { type: string }
    }
    expect(decoded.subject?.type).toBe('button')
  })

  test('leaves "exactly one of the two" to a rule one level up', () => {
    // Neither field can state it: no schema node has both in view, because one
    // is injected by the barrel and the other declared here. So the branch
    // accepts both degenerate shapes and
    // `design-console-component-validation.ts` refuses them — which is where
    // that assertion lives, and it is asserted there rather than restated here.
    expect(() => decode({ type: 'specimen' })).not.toThrow()
    expect(() =>
      decode({ type: 'specimen', component: { type: 'button' }, subject: { type: 'badge' } })
    ).not.toThrow()
  })

  test('still refuses a subject whose name is EMPTY, in either vocabulary', () => {
    // The field-level half of the subject rule — an empty name is decidable
    // here, where membership in a catalogue is not.
    expect(() => decode({ type: 'specimen', subject: { type: '' } })).toThrow()
    expect(() => decode({ type: 'specimen', subject: { component: '' } })).toThrow()
  })

  test('accepts an EMPTY subject at the field level, and leaves it to the validator', () => {
    // `type` is optional because `component` is its alternative, so "a subject
    // names exactly one of the two" is not expressible on this node — the same
    // reason `component` vs `subject` is not: no single schema node sees both
    // sides of the choice.
    //
    // So it decodes here and is refused at BOOT by
    // `design-console-component-validation.ts`, which is already where the
    // outer mutual exclusion lives. One rule family answering "what does this
    // specimen draw", not two that could disagree.
    expect(() => decode({ type: 'specimen', subject: {} })).not.toThrow()
    expect(() =>
      decode({ type: 'specimen', subject: { type: 'button', component: 'site-header' } })
    ).not.toThrow()
  })

  test('accepts a subject naming the operator’s own template', () => {
    const decoded = decode({ type: 'specimen', subject: { component: 'site-header' } }) as {
      subject: { component?: string }
    }
    expect(decoded.subject.component).toBe('site-header')
  })

  test('draws an ordinary component, declared exactly as it would be on a page', () => {
    const decoded = specimenWithComponent(
      decode({
        type: 'specimen',
        component: { type: 'button', label: 'Save', props: { className: 'rounded-none' } },
        showSnippet: true,
        showProvenance: true,
      })
    )

    expect(decoded.component.type).toBe('button')
    expect(decoded.showSnippet).toBe(true)
    expect(decoded.showProvenance).toBe(true)
  })

  test('draws a component that itself holds children', () => {
    const decoded = specimenWithComponent(
      decode({
        type: 'specimen',
        component: { type: 'card', children: [{ type: 'text', content: 'Body' }] },
      })
    )

    expect(decoded.component.children).toHaveLength(1)
  })

  test('labels parts using the SAME vocabulary `design.components` uses', () => {
    const decoded = decode({
      type: 'specimen',
      component: { type: 'button', label: 'Save' },
      annotations: [
        { part: 'root', label: 'The button itself' },
        { part: 'icon', label: 'Optional leading mark' },
      ],
    }) as { annotations?: readonly { part: string; label: string }[] }

    expect(decoded.annotations?.map((a) => a.part)).toEqual(['root', 'icon'])
  })

  test('refuses a callout that points at nothing or says nothing', () => {
    expect(() =>
      decode({
        type: 'specimen',
        component: { type: 'button' },
        annotations: [{ part: '', label: 'x' }],
      })
    ).toThrow()
    expect(() =>
      decode({
        type: 'specimen',
        component: { type: 'button' },
        annotations: [{ part: 'root', label: '' }],
      })
    ).toThrow()
  })
})

describe('the specimen refusal — a preview frame may carry no write path', () => {
  test.each(['form'])(
    'refuses to draw `%s`, naming the decision rather than just failing',
    (refused) => {
      // ADR-022 A3 clause 2. The type emits a live submit control
      // unconditionally, in both of its modes, so drawing it inside a specimen
      // would put a working write control on a read-only console page.
      //
      // The message is asserted, not merely the throw: an author who is told
      // only "invalid" will try a different spelling, whereas one who is told
      // why will show the form on a page of its own.
      expect(() => decode({ type: 'specimen', component: { type: refused } })).toThrow(
        /preview frame may carry no write path \(ADR-022 A3 clause 2\)/
      )
    }
  )

  test('refuses a write path at ANY depth, not only at the top', () => {
    // The hazard is the FRAME, not the outermost element: a form nested three
    // levels inside a card is the same live write control. A top-level-only
    // check would pass this and put a working submit button on a read-only
    // console page.
    expect(() =>
      decode({
        type: 'specimen',
        component: {
          type: 'card',
          children: [{ type: 'container', children: [{ type: 'form' }] }],
        },
      })
    ).toThrow(/preview frame may carry no write path/)
  })

  test('refuses to draw another `specimen`, for a different reason', () => {
    // Not unsafe — unbounded. Each level projects its snippet from the literal
    // below it, so a two-level specimen's snippet contains a specimen and
    // nothing in the shape stops the nesting.
    expect(() =>
      decode({
        type: 'specimen',
        component: { type: 'specimen', component: { type: 'button' } },
      })
    ).toThrow(/cannot draw another `specimen`/)
  })

  test('the two refusals do not share a sentence', () => {
    // A sentence written once and pasted across N refusals goes false on all N
    // together, and no reader can tell which one it stopped describing.
    const write = messageFor({ type: 'form' })
    const nested = messageFor({ type: 'specimen', component: { type: 'button' } })
    expect(write).not.toBe('')
    expect(nested).not.toBe('')
    expect(write).not.toBe(nested)
  })

  test('still draws every type it does NOT refuse — the positive control', () => {
    // Without this, every assertion above would pass identically against a
    // `component` field that refused everything.
    for (const type of ['button', 'table', 'input', 'alert']) {
      expect(() => decode({ type: 'specimen', component: { type } })).not.toThrow()
    }
  })
})

/** A specimen naming an operator template, with whatever viewport is passed. */
const withViewport = (viewport: unknown): Record<string, unknown> => ({
  type: 'specimen',
  subject: { component: 'site-header' },
  viewport,
})

describe('specimenFields.viewport', () => {
  test('is absent by default, so every existing specimen keeps drawing inline', () => {
    // A specimen that declares no viewport means "draw this in the host
    // document". A required field here would refuse every config that declares
    // none.
    const decoded = decode({ type: 'specimen', subject: { component: 'site-header' } }) as {
      viewport?: unknown
    }
    expect(decoded.viewport).toBeUndefined()
  })

  test('takes the width the subject is re-rendered at', () => {
    const decoded = decode(withViewport({ width: 375 })) as { viewport?: { width: number } }
    expect(decoded.viewport?.width).toBe(375)
  })

  test('refuses a width that could not be a viewport', () => {
    // Zero and negative are not widths. A fraction is refused because a CSS
    // pixel viewport is an integer count, and admitting 375.5 would make the
    // frame's own width unequal to the number the page prints beside it.
    expect(() => decode(withViewport({ width: 0 }))).toThrow()
    expect(() => decode(withViewport({ width: -375 }))).toThrow()
    expect(() => decode(withViewport({ width: 375.5 }))).toThrow()
  })

  test('requires the width — a viewport with no width frames nothing', () => {
    expect(() => decode(withViewport({}))).toThrow()
  })

  test('is a STRUCT, so a bare number is refused rather than guessed at', () => {
    // The shape argument from the type's own doc, asserted: a scalar would read
    // as a count at a glance and would leave no room for a second axis.
    expect(() => decode(withViewport(375))).toThrow()
  })

  test('leaves "requires `subject.component`" to the rule one level up', () => {
    // Same seam as the mutual-exclusion rule above, and for a related reason:
    // the refusal wants to name WHICH subject was meant, and a union-member
    // mismatch cannot. `design-console-component-validation.ts` owns it, and it
    // is asserted there rather than restated here.
    expect(() =>
      decode({ type: 'specimen', subject: { type: 'button' }, viewport: { width: 375 } })
    ).not.toThrow()
  })

  test('still decodes the three widths the console draws — the positive control', () => {
    // Without this, every refusal above would pass identically against a
    // `viewport` field that refused everything.
    for (const width of [1280, 768, 375]) {
      expect(() => decode(withViewport({ width }))).not.toThrow()
    }
  })
})
