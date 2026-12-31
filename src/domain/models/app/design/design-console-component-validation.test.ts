/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogedFieldTypes } from '../tables/fields/field-types/catalog'
import { DEFAULT_SCALE_VALUES } from './default-design.generated'
import { validateAllDesignConsoleComponents } from './design-console-component-validation'

/** An app whose only page carries the given components. */
const appWith = (components: readonly unknown[], rest: Record<string, unknown> = {}) => ({
  pages: [{ name: 'Kit', path: '/kit', components }],
  ...rest,
})

/** A plotted easing curve: a `swatch` in its curve variant. */
const curve = (token: string) => ({ type: 'swatch', variant: 'curve', token })

describe('an app with nothing to check', () => {
  test('passes when there are no pages at all', () => {
    expect(validateAllDesignConsoleComponents({})).toBe(true)
  })

  test('passes when no page plots a curve', () => {
    expect(validateAllDesignConsoleComponents(appWith([{ type: 'text', content: 'Hi' }]))).toBe(
      true
    )
  })
})

describe('a token that names an inherited curve', () => {
  /**
   * Read off the generated scale table rather than written out, so this test
   * fails if the module's derivation stops matching the source it derives from
   * — which is the only way the hand-free list could go wrong.
   */
  const inherited = Object.keys(DEFAULT_SCALE_VALUES)
    .filter((key) => key.startsWith('ease-'))
    .map((key) => key.slice('ease-'.length))

  test('the platform ships more than one, so the sweep below is not a loop over nothing', () => {
    expect(inherited.length).toBeGreaterThan(1)
  })

  test.each(inherited)('resolves `%s` on an app that declares no theme at all', (name) => {
    expect(validateAllDesignConsoleComponents(appWith([curve(name)]))).toBe(true)
  })

  test.each(inherited)('resolves the custom-property spellings of `%s`', (name) => {
    expect(validateAllDesignConsoleComponents(appWith([curve(`--ease-${name}`)]))).toBe(true)
    expect(validateAllDesignConsoleComponents(appWith([curve(`--sv-ease-${name}`)]))).toBe(true)
  })
})

describe('a token that names a declared curve', () => {
  const declared = { motion: { easings: { swoop: 'cubic-bezier(0.05, 0.7, 0.1, 1)' } } }

  test('resolves through `design.motion.easings`', () => {
    expect(
      validateAllDesignConsoleComponents(appWith([curve('swoop')], { design: declared }))
    ).toBe(true)
  })

  test('does NOT resolve on an app that declares nothing — the negative control', () => {
    // Without this, both assertions above would pass against a validator that
    // accepted every name it was given.
    expect(validateAllDesignConsoleComponents(appWith([curve('swoop')]))).not.toBe(true)
  })
})

describe('a token that names nothing', () => {
  test('is refused, naming the token and what the author may do instead', () => {
    const error = validateAllDesignConsoleComponents(appWith([curve('smoooth')]))
    expect(error).toContain('"smoooth"')
    expect(error).toContain('design.motion.easings')
  })

  test('lists the inherited names, so the author can pick one without leaving the message', () => {
    const error = validateAllDesignConsoleComponents(appWith([curve('smoooth')]))
    // The message offers the curves that exist. A name it cannot offer does not
    // belong in the set an author is told to pick from.
    for (const name of ['default', 'enter', 'exit']) {
      expect(error).toContain(name)
    }
  })

  test('is found wherever it is nested, not only at the top of a page', () => {
    // The hazard is the declaration, not its depth: a curve inside a card
    // inside a grid draws the same empty box.
    const nested = appWith([
      { type: 'container', children: [{ type: 'card', children: [curve('smoooth')] }] },
    ])
    expect(validateAllDesignConsoleComponents(nested)).not.toBe(true)
  })

  test('is found inside the component a specimen draws', () => {
    expect(
      validateAllDesignConsoleComponents(appWith([{ type: 'specimen', component: curve('nope') }]))
    ).not.toBe(true)
  })
})

describe('a cubic-bezier written out', () => {
  test('is admitted without resolving against anything', () => {
    // Four control points are not a snapshot OF a token — they ARE the curve,
    // so there is no indirection left to drift. It is also the only way to draw
    // a curve the app does not declare.
    expect(
      validateAllDesignConsoleComponents(appWith([curve('cubic-bezier(0.4, 0, 0.2, 1)')]))
    ).toBe(true)
  })

  test('accepts a y ordinate that overshoots — the platform ships one', () => {
    // `emphasized` peaks at 1.1. Clamping y would refuse a curve the engine
    // itself moves on.
    expect(
      validateAllDesignConsoleComponents(appWith([curve('cubic-bezier(0.3, 0, 0.1, 1.1)')]))
    ).toBe(true)
  })

  test.each([
    ['cubic-bezier(0.4, 0, 0.2)', 'three numbers is not a cubic'],
    ['cubic-bezier(0.4, 0, x, 1)', 'a non-numeric ordinate'],
    ['cubic-bezier(1.5, 0, 0.2, 1)', 'an x ordinate outside 0..1'],
    ['cubic-bezier(0.4, 0, -0.2, 1)', 'a negative x ordinate'],
  ])('refuses `%s` — %s', (token) => {
    // Every one of these describes a timing function a browser rejects
    // outright, so the app would move on its fallback while the page drew the
    // curve the author was told about.
    const error = validateAllDesignConsoleComponents(appWith([curve(token)]))
    expect(error).not.toBe(true)
    expect(error).toContain('four finite numbers')
  })
})

describe('a specimen draws exactly one thing', () => {
  test('accepts a written-out component', () => {
    expect(
      validateAllDesignConsoleComponents(
        appWith([{ type: 'specimen', component: { type: 'button' } }])
      )
    ).toBe(true)
  })

  test('accepts a named subject', () => {
    expect(
      validateAllDesignConsoleComponents(
        appWith([{ type: 'specimen', subject: { type: 'button' } }])
      )
    ).toBe(true)
  })

  test('refuses both together — one would be silently discarded', () => {
    const error = validateAllDesignConsoleComponents(
      appWith([{ type: 'specimen', component: { type: 'button' }, subject: { type: 'badge' } }])
    )
    expect(error).toContain('mutually exclusive')
  })

  test('refuses neither — a frame with nothing in it', () => {
    expect(validateAllDesignConsoleComponents(appWith([{ type: 'specimen' }]))).toContain(
      'nothing to draw'
    )
  })

  test('finds a specimen nested inside a container, not only at the top', () => {
    expect(
      validateAllDesignConsoleComponents(
        appWith([{ type: 'container', children: [{ type: 'specimen' }] }])
      )
    ).not.toBe(true)
  })
})

/** An app whose only page sits at `path` and draws one named-subject specimen. */
const pageDrawing = (path: string, subjectType: string) => ({
  pages: [
    { name: 'Kit', path, components: [{ type: 'specimen', subject: { type: subjectType } }] },
  ],
})

describe('a named subject', () => {
  test('accepts a catalogued type', () => {
    expect(validateAllDesignConsoleComponents(pageDrawing('/kit', 'table'))).toBe(true)
  })

  test('refuses an uncatalogued one — the typo a kit page would show as a hole', () => {
    const error = validateAllDesignConsoleComponents(pageDrawing('/kit', 'buton'))
    expect(error).toContain('"buton"')
    expect(error).toContain('not a catalogued component type')
  })

  test.each(['form', 'specimen'])(
    'refuses `%s` by name for the same reason it is refused by value',
    (refused) => {
      // The write-path refusal is about the preview FRAME (ADR-022 A3 clause 2),
      // not about how the type was reached — so naming it is the same hazard as
      // writing it out, and `specimen` stays unbounded either way.
      const error = validateAllDesignConsoleComponents(pageDrawing('/kit', refused))
      expect(error).toContain(`\`${refused}\``)
      expect(error).toContain('not about how the type was reached')
    }
  )

  test('accepts `$param.type` when the path declares that segment', () => {
    expect(validateAllDesignConsoleComponents(pageDrawing('/kit/:type', '$param.type'))).toBe(true)
  })

  test('refuses `$param.type` when the path declares no such segment', () => {
    // The subject would resolve to nothing on EVERY url rather than failing on
    // one, which is the silence this rule exists to break.
    const error = validateAllDesignConsoleComponents(pageDrawing('/kit', '$param.type'))
    expect(error).toContain('"$param.type"')
    expect(error).toContain('":type" segment')
  })

  test('does NOT check a `$param` subject against the catalogue', () => {
    // Its value is a URL segment rather than a config fact. An unknown or
    // refused segment is a request-time 404, for the anti-enumeration reason —
    // so a route param named after a refused type is still a valid config.
    expect(validateAllDesignConsoleComponents(pageDrawing('/kit/:form', '$param.form'))).toBe(true)
  })
})

describe('a value that is wholly a `$record.` reference', () => {
  test('defers the subject catalogue test — the name is a row fact, not a config fact', () => {
    // The literal text `$record.type` is not a catalogued type and never will
    // be. Testing it at boot would refuse every row template before one was
    // written. The resolved value is checked at row expansion instead.
    expect(validateAllDesignConsoleComponents(pageDrawing('/kit', '$record.type'))).toBe(true)
  })

  test('defers the easing resolution test for the same reason', () => {
    expect(validateAllDesignConsoleComponents(appWith([curve('$record.easing')]))).toBe(true)
  })

  test('still refuses a TEMPLATE that merely contains a reference', () => {
    // `ease-$record.name` is a string with a reference in it, not a deferred
    // value — every check that applied to it before still applies, and it names
    // no curve.
    const error = validateAllDesignConsoleComponents(appWith([curve('ease-$record.name')]))
    expect(error).toContain('names no easing curve')
  })

  test('still refuses a subject template that merely contains a reference', () => {
    const error = validateAllDesignConsoleComponents(pageDrawing('/kit', 'btn-$record.type'))
    expect(error).toContain('not a catalogued component type')
  })
})

/** One page whose only component is a specimen with the given subject. */
const drawing = (subject: Record<string, unknown>) => ({
  pages: [{ name: 'Kit', path: '/kit', components: [{ type: 'specimen', subject }] }],
})

describe('an axis named on a subject', () => {
  test.each(['variant', 'size', 'state'])('accepts %s beside a subject', (axis) => {
    // The MEMBERSHIP test is not made here — it happens at row expansion,
    // beside the unknown-type refusal that already lives there.
    expect(validateAllDesignConsoleComponents(drawing({ type: 'button', [axis]: 'x' }))).toBe(true)
  })

  test('has NO axis rule of its own, because every bad shape is refused earlier', () => {
    // `subject.type` is required by the struct, so an axis always arrives with
    // a type — and a `subject` beside a written-out `component` is already
    // mutually exclusive. A third refusal here would be unreachable code that
    // reads as coverage.
    const bothForms = validateAllDesignConsoleComponents({
      pages: [
        {
          name: 'Kit',
          path: '/kit',
          components: [
            {
              type: 'specimen',
              component: { type: 'badge' },
              subject: { type: 'button', variant: 'destructive' },
            },
          ],
        },
      ],
    })
    expect(bothForms).toContain('mutually exclusive')
  })

  test('reports the MORE fundamental defect when a specimen draws neither', () => {
    // An axis with no subject type and no component is two defects at once, and
    // the author is told about the frame with nothing in it — fixing the second
    // alone would leave the page still empty.
    expect(validateAllDesignConsoleComponents(drawing({ variant: 'destructive' }))).toContain(
      'nothing to draw'
    )
  })
})

describe('which component the message is about', () => {
  test('reports the FIRST offender rather than the last', () => {
    const error = validateAllDesignConsoleComponents(
      appWith([curve('enter'), curve('first-bad'), curve('second-bad')])
    )
    expect(error).toContain('"first-bad"')
    expect(error).not.toContain('"second-bad"')
  })
})

/** One page holding a single `field-specimen` at `path`. */
const fieldPage = (fieldType: string, path = '/kit') => ({
  pages: [{ name: 'Kit', path, components: [{ type: 'field-specimen', fieldType }] }],
})

describe('a `field-specimen` names a catalogued field type', () => {
  test('admits every field type the domain registers', () => {
    // The whole population rather than a sample, because the rule's value is
    // that it cannot go out of step with the schema: a type the catalogue
    // registers and the validator refuses is a page an author cannot write.
    for (const fieldType of catalogedFieldTypes()) {
      expect(validateAllDesignConsoleComponents(fieldPage(fieldType)), fieldType).toBe(true)
    }
  })

  test('refuses a name the catalogue does not publish, and says which', () => {
    const error = validateAllDesignConsoleComponents(fieldPage('long_text'))
    expect(error).toContain('long_text')
    expect(error).toContain('not a catalogued table field type')
  })

  test('refuses a COMPONENT type name — the two catalogues are disjoint', () => {
    // The failure this rule exists for is an author reaching for `specimen`'s
    // vocabulary on the wrong component. `table` is a real component type
    // and not a field type, so the message has to name it rather than shrug.
    expect(validateAllDesignConsoleComponents(fieldPage('table'))).toContain('table')
  })

  test('stands down for a `$record.` reference — the value is a row fact', () => {
    // Same deferral the subject rule takes, and for the identical reason: the
    // value names a column of a row that does not exist until the template is
    // expanded, so testing it here would compare the literal text
    // `$record.type` against the catalogue and refuse every row template ever
    // written. The resolved value is checked at row expansion, in place.
    expect(validateAllDesignConsoleComponents(fieldPage('$record.type'))).toBe(true)
  })

  test('accepts a `$param.` reference the page can supply, and refuses one it cannot', () => {
    // The half that IS a config fact even when the value is not: whether the
    // route can ever produce the segment. A specimen naming `$param.field` on a
    // path with no `:field` resolves to nothing on every URL, which is a
    // permanently empty control rather than a request-time 404.
    expect(validateAllDesignConsoleComponents(fieldPage('$param.field', '/kit/:field'))).toBe(true)
    const error = validateAllDesignConsoleComponents(fieldPage('$param.field', '/kit'))
    expect(error).toContain('declares no ":field" segment')
  })

  test('finds a field specimen nested anywhere in the tree', () => {
    // The walk is loose-typed and recursive precisely so a specimen inside a
    // container's children — which is where every one of them actually sits, in
    // a composed form — is not invisible to the rule.
    const nested = validateAllDesignConsoleComponents({
      pages: [
        {
          name: 'Kit',
          path: '/kit',
          components: [
            {
              type: 'container',
              children: [
                { type: 'container', children: [{ type: 'field-specimen', fieldType: 'nope' }] },
              ],
            },
          ],
        },
      ],
    })
    expect(nested).toContain('nope')
  })

  test('reports a specimen defect before a field-specimen one on the same page', () => {
    // Both rules run over one page and only the first error is returned. The
    // order is stated so it is a decision rather than an accident of the code:
    // a `specimen` with nothing to draw is a frame with a hole in it, which a
    // reader meets before they read any control inside it.
    const both = validateAllDesignConsoleComponents({
      pages: [
        {
          name: 'Kit',
          path: '/kit',
          components: [
            { type: 'specimen' },
            { type: 'field-specimen', fieldType: 'not-a-field-type' },
          ],
        },
      ],
    })
    expect(both).toContain('nothing to draw')
  })
})

/** One page holding a single `specimen` with the given subject. */
const subjectPage = (subject: Readonly<Record<string, unknown>>) => ({
  pages: [{ name: 'Kit', path: '/kit', components: [{ type: 'specimen', subject }] }],
})

describe('a specimen subject names exactly one vocabulary', () => {
  test('accepts a subject naming the operator’s own template', () => {
    expect(validateAllDesignConsoleComponents(subjectPage({ component: 'site-header' }))).toBe(true)
  })

  test('refuses a subject naming BOTH an engine type and a template', () => {
    // Both answer "what is drawn", so one would be silently discarded along
    // with the snippet projected from it — the same argument the outer
    // `component` vs `subject` rule makes, one level down.
    const error = validateAllDesignConsoleComponents(
      subjectPage({ type: 'button', component: 'site-header' })
    )
    expect(error).toContain('mutually exclusive')
  })

  test('refuses a subject naming NEITHER', () => {
    // Decodable, since `type` is optional, so this rule is what refuses it.
    expect(validateAllDesignConsoleComponents(subjectPage({}))).toContain('nothing to draw')
  })

  test('does NOT check a template name against `components[]`', () => {
    // The same deferral a `$param` subject takes, for a sharper reason: under
    // an admin mount the templates being documented belong to the OPERATOR's
    // app, which the preset cannot see at decode time. A boot-time membership
    // test would refuse every console page that draws one.
    expect(validateAllDesignConsoleComponents(subjectPage({ component: 'nothing-declared' }))).toBe(
      true
    )
  })

  test('still refuses an uncatalogued `type`, so the deferral is specific', () => {
    // Without this the test above is indistinguishable from a rule that stopped
    // checking subjects altogether.
    expect(validateAllDesignConsoleComponents(subjectPage({ type: 'buton' }))).toContain('buton')
  })
})

/** One page holding a single `specimen` built from the given fields. */
const viewportPage = (specimen: Readonly<Record<string, unknown>>) => ({
  pages: [{ name: 'Kit', path: '/kit', components: [{ type: 'specimen', ...specimen }] }],
})

describe('a `viewport` requires `subject.component`', () => {
  test('accepts a viewport beside one of the operator’s own templates', () => {
    expect(
      validateAllDesignConsoleComponents(
        viewportPage({ subject: { component: 'site-header' }, viewport: { width: 375 } })
      )
    ).toBe(true)
  })

  test('refuses a viewport beside an engine `subject.type`, naming the subject it saw', () => {
    // A catalogue specimen is one control drawn from illustrative props, so a
    // framed re-render spends a document to draw the same picture — which is
    // worse than not drawing it, because three identical pictures under three
    // width headings answer the reader wrongly rather than leaving the question
    // open. The message has to name the subject, or the author reads a rule
    // about a field they can see and a subject they have to go and find.
    const error = validateAllDesignConsoleComponents(
      viewportPage({ subject: { type: 'button' }, viewport: { width: 375 } })
    )
    expect(error).toContain('button')
    expect(error).toContain('subject.component')
  })

  test('refuses a viewport beside a written-out `component`', () => {
    // The harder half: the framed document resolves its subject by NAME against
    // `components[]`, so an inline tree leaves the frame route with nothing to
    // look up. Refusing at decode time is what keeps that from becoming a blank
    // frame at request time.
    const error = validateAllDesignConsoleComponents(
      viewportPage({ component: { type: 'text', content: 'inline' }, viewport: { width: 768 } })
    )
    expect(error).toContain('viewport')
    expect(error).toContain('components[]')
  })

  test('leaves a specimen with NO viewport alone, so the gate is specific', () => {
    // Without this, "refuses a `subject.type`" is indistinguishable from a rule
    // that refuses every named engine subject.
    expect(validateAllDesignConsoleComponents(viewportPage({ subject: { type: 'button' } }))).toBe(
      true
    )
  })
})

describe('the variant is what selects the gate', () => {
  // The variant selects the gate, not the type NAME: `swatch` with `variant:
  // 'curve'` is the public spelling of a curve, and every test above writes it.
  // What is pinned here is the other half: the gate must NOT fire on a swatch
  // that is painting a colour.

  test('leaves a COLOUR swatch alone — its token is not an easing name', () => {
    // The variant is what makes it a curve. A colour swatch naming a ramp step
    // must not be graded against the easing vocabulary.
    expect(
      validateAllDesignConsoleComponents(appWith([{ type: 'swatch', token: 'neutral-500' }]))
    ).toBe(true)
  })
})
