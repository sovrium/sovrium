/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { componentTypeDetailSchema } from './component-types-detail'

describe('componentTypeDetailSchema', () => {
  const detail = {
    type: 'button',
    category: 'interactive',
    title: 'Interactive',
    // The same line the summary row carries: a type page binds the DETAIL read,
    // so a purpose published only on the summary is one it cannot reach.
    purpose: 'A thing a reader clicks to make something happen.',
    own: [{ name: 'label', accepts: 'string', hasDefault: false }],
    shared: [{ name: 'props' }, { name: 'visibility' }],
    variants: [{ value: 'destructive', field: 'variant' }],
    sizes: [{ value: 'sm', field: 'size' }],
    states: [
      { state: 'default', source: 'rendered' },
      { state: 'hover', source: 'depicted' },
    ],
    cells: [
      { variant: 'destructive', state: 'default', source: 'rendered', exhibit: true },
      { variant: 'destructive', state: 'hover', source: 'depicted', exhibit: true },
    ],
    drawable: true,
    variantCount: 1,
    sizeCount: 1,
    stateCount: 2,
    // Equal to `stateCount` here because this fixture DRAWS. The two diverge
    // only where the catalogue refuses a specimen, which is the whole point of
    // the field and is pinned in its own test below.
    drawableStateCount: 2,
    hasVariantsOrStates: true,
    configured: false,
    styleable: true,
    pageCount: 3,
    routes: [{ route: '/pricing' }],
    // Zero — never absent — when nothing was cut. A page gates its overflow
    // label on this number, and an absent field and a remainder of zero draw
    // the same picture while only one of them is testable.
    routesMore: 0,
    siblings: [{ type: 'checkbox' }],
    siblingCount: 1,
    snippet: 'type: button\nvariant: destructive',
    drawnProps: '{"variant":"destructive","label":"Delete"}',
  }

  test('refuses a detail omitting the sibling count', () => {
    // Exact parity with `pageCount` beside `routes`: there is no length
    // operator, so without the count the "only type in its category" empty
    // state has no gate and falls back to restating a registry fact in config
    // (`category eq 'ai'`), which goes wrong silently the day a second AI type
    // is catalogued.
    const { siblingCount: _dropped, ...withoutCount } = detail
    expect(decodeSafe(componentTypeDetailSchema)(withoutCount).success).toBe(false)
  })

  test('accepts `0` siblings for the only type in its category', () => {
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, siblings: [], siblingCount: 0 }).success
    ).toBe(true)
  })

  test('accepts a type declaring no variant and no size', () => {
    // Roughly six of eighty-five types carry a variant axis. Absence is the
    // common case, not a gap.
    expect(decodeSafe(componentTypeDetailSchema)(detail).success).toBe(true)
  })

  test('accepts a type whose variant axis is lifted out of its own fields', () => {
    const variant = {
      name: 'variant',
      accepts: 'default | destructive',
      members: ['default', 'destructive'],
      title: 'Button Variant',
      hasDefault: false,
    }
    const decoded = decodeSafe(componentTypeDetailSchema)({
      ...detail,
      own: [...detail.own, variant],
      variant,
    })
    expect(decoded.success).toBe(true)
  })

  test.each(['variants', 'sizes'])(
    'requires `%s` FLAT, empty rather than absent for a type with no such axis',
    (key) => {
      // Flat because a row template reaches its data through `$record.<field>`,
      // whose grammar admits no dots: the members nested under
      // `variant.members` are unreachable from a config page, which is what a
      // variant matrix and a sizes row are made of.
      const { [key]: _omitted, ...without } = detail as Record<string, unknown>
      expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)
      expect(decodeSafe(componentTypeDetailSchema)({ ...detail, [key]: [] }).success).toBe(true)
    }
  )

  test('an axis row names the FIELD it is written on, never assuming `variant`', () => {
    // The introspector LIFTS whichever field carries a closed union, so a type
    // spelling its axis otherwise would have the wrong config printed for it.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        variants: [{ value: 'destructive' }],
      }).success
    ).toBe(false)
  })

  test('requires `states`, EMPTY rather than absent for a category that draws none', () => {
    // The two are different facts and only one is true: ten of the twelve
    // categories draw no states, while "nobody published states" would be a
    // claim about the endpoint. Absent is refused so a reader never has to
    // guess which they are looking at.
    const { states: _omitted, ...withoutStates } = detail
    expect(decodeSafe(componentTypeDetailSchema)(withoutStates).success).toBe(false)
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, states: [] }).success).toBe(true)
  })

  test('requires `cells`, EMPTY rather than absent when either axis is empty', () => {
    // On `states`' terms exactly. 71 of the 91 catalogued types have no matrix
    // at all, and a page that could not tell "no matrix" from "the matrix did
    // not arrive" would head an empty section for both.
    const { cells: _omitted, ...withoutCells } = detail
    expect(decodeSafe(componentTypeDetailSchema)(withoutCells).success).toBe(false)
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, cells: [] }).success).toBe(true)
  })

  test('a cell carries BOTH axes, the state source and the exhibit flag, and nothing else', () => {
    // Both axes on one row is the entire reason the field exists: the cell's
    // identifier is composed from the variant AND the state, and a nested row
    // template replaces the outer row with the inner rather than merging them.
    // A cell missing either axis cannot name itself.
    //
    // `exhibit` is required on the same terms as `source`: it is what lets a
    // page mark ONE run's state cells, which an admin design system spec pins at
    // one per state. Optional, it would default to absent on the row a page
    // gates on — and the gate would silently match nothing.
    const cell = { variant: 'destructive', state: 'disabled', source: 'rendered', exhibit: false }
    for (const dropped of ['variant', 'state', 'source', 'exhibit'] as const) {
      const { [dropped]: _omitted, ...partial } = cell
      expect(
        decodeSafe(componentTypeDetailSchema)({ ...detail, cells: [partial] }).success,
        `a cell without '${dropped}' was accepted`
      ).toBe(false)
    }
    // AND the positive control, without which every refusal above passes
    // against a schema that rejects any cell at all.
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, cells: [cell] }).success).toBe(true)
    // AND `exhibit` is a BOOLEAN, not the variant name a reading end might have
    // been tempted to compare against — the shape is what makes the flag
    // positional rather than nominal.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        cells: [{ ...cell, exhibit: 'default' }],
      }).success
    ).toBe(false)
    // AND the vocabulary is the resolver's two words, not any string: a third
    // value would let a matrix claim a provenance the renderer has no meaning
    // for.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        cells: [{ ...cell, source: 'simulated' }],
      }).success
    ).toBe(false)
    // AND the row is CLOSED — an implementer cannot smuggle a rendering recipe
    // onto the wire beside the two published axes.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        cells: [{ ...cell, style: { backgroundColor: 'red' } }],
      }).success
    ).toBe(false)
  })

  test('accepts a REFUSED type, carrying its reason and its fields (DEC-121)', () => {
    // The detail of a type the catalogue LISTS but will not draw. `drawable`
    // false, a reason in place of the canvas — and `own` still populated, which
    // is the whole point: the refusal is about the preview frame, not about the
    // schema, so the fields stay documented.
    const refused = {
      ...detail,
      type: 'form',
      drawable: false,
      refusalReason: 'Renders a live submit control; a preview frame may carry no write path.',
    }
    expect(decodeSafe(componentTypeDetailSchema)(refused).success).toBe(true)
  })

  test('requires `drawable` — a card cannot default the gate it reads', () => {
    const { drawable: _omitted, ...withoutDrawable } = detail
    expect(decodeSafe(componentTypeDetailSchema)(withoutDrawable).success).toBe(false)
  })

  test('requires `configured`, and carries BOTH arms', () => {
    // Required rather than optional, and that is the whole point of publishing
    // it: an absent field leaves a page defaulting the answer, and the only
    // default available is "not configured" — which is confidently wrong for
    // every app that DID restyle the type, on the one line of the page that is
    // about the reader's own config.
    const { configured: _omitted, ...without } = detail
    expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)

    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, configured: false }).success).toBe(
      true
    )
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, configured: true }).success).toBe(
      true
    )
  })

  test('requires `styleable`, and carries BOTH arms', () => {
    // The gate that tells a `configured: false` gap apart from a
    // `configured: false` non-question. Absent, a surface offering the key to
    // write has nothing to suppress on, and points the two keyless types at
    // config AppSchema refuses.
    const { styleable: _omitted, ...without } = detail
    expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)

    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, styleable: true }).success).toBe(true)
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, styleable: false }).success).toBe(
      true
    )
  })

  test('accepts a refused type reporting states it cannot draw — zero of however many exist', () => {
    // The shape the field exists for, and the one `stateCount` alone cannot
    // express: `record-picker` distinguishes six states and can paint none of
    // them, so a `stateCount gt 0` gate keeps a heading over six copies of the
    // same refusal sentence. The two counts must be free to disagree.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        drawable: false,
        stateCount: 6,
        drawableStateCount: 0,
      }).success
    ).toBe(true)
  })

  test.each([
    'variantCount',
    'sizeCount',
    'stateCount',
    'drawableStateCount',
    'pageCount',
  ] as const)(
    'requires `%s` — the gate a page reads to omit a section, which it cannot default',
    (key) => {
      const { [key]: _omitted, ...without } = detail
      expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)
      // `0` is a real answer and the common one; it is what makes the section
      // ABSENT rather than empty.
      expect(decodeSafe(componentTypeDetailSchema)({ ...detail, [key]: 0 }).success).toBe(true)
    }
  )

  test.each(['routes', 'siblings'] as const)(
    'requires `%s`, and accepts it EMPTY — an absent array and an empty one are different facts',
    (key) => {
      const { [key]: _omitted, ...without } = detail
      expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)
      expect(decodeSafe(componentTypeDetailSchema)({ ...detail, [key]: [] }).success).toBe(true)
    }
  )

  test('refuses a bare string array of routes — a row template cannot name a string', () => {
    // `rowsKey` hands a template a RECORD and `$record.` addresses a field of
    // it, so routes published as strings would arrive and be unprintable.
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, routes: ['/pricing'] }).success).toBe(
      false
    )
  })

  test('accepts a refusal STATE from the catalogue vocabulary, and refuses one outside it', () => {
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, refusalState: 'no-renderer' }).success
    ).toBe(true)
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, refusalState: 'refused' }).success
    ).toBe(false)
  })

  test('accepts a refused type carrying no snippet — there is no specimen to serialise', () => {
    const { snippet: _omitted, ...withoutSnippet } = detail
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...withoutSnippet,
        drawable: false,
        refusalState: 'not-previewable',
      }).success
    ).toBe(true)
  })

  test('refuses a state source outside the published pair', () => {
    // `rendered` vs `depicted` is the honest half — whether the element IS in
    // the state or is drawn to look like it. A third word would let a page
    // present a drawing as a rendering.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        states: [{ state: 'hover', source: 'simulated' }],
      }).success
    ).toBe(false)
  })

  test('carries shared modules as ROWS, and refuses a bare string list', () => {
    // Rows and not strings, and both directions are asserted: `rowsKey` is a
    // flat `body[key]` lookup that hands a row template a RECORD, so a
    // `string[]` expands into rows with no fields and every `$record.` in the
    // template resolves to nothing. The names arrive and are unprintable.
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, shared: [{ name: 'props' }] }).success
    ).toBe(true)
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, shared: ['props', 'visibility'] }).success
    ).toBe(false)
  })

  test('carries shared module NAMES and not their fields — a row is one string', () => {
    // The module documents itself once. Repeating its fields under every type
    // that spreads it would be one sentence eighty-five times over, and would
    // bury the handful of rows that actually differ per type.
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...detail,
        shared: [{ name: 'props', accepts: 'string' }],
      }).success
    ).toBe(false)
  })

  test('requires `hasVariantsOrStates`, and it is a DISJUNCTION of the two counts', () => {
    // The one section whose presence a config page cannot decide for itself:
    // variants and states share a heading, so it is drawn when EITHER count is
    // non-zero, and `visibility.record` ANDs its operators over ONE field.
    //
    // Some catalogued types carry both axes, some variants only, some states
    // only. Gating on one count alone loses the pages of the other axis, and
    // two sibling gates draw the entry TWICE on the types that carry both —
    // `button` among them, which is the type the rail criterion pins at an
    // exact entry list.
    const { hasVariantsOrStates: _omitted, ...without } = detail
    expect(decodeSafe(componentTypeDetailSchema)(without).success).toBe(false)

    // Each of the three live shapes decodes, so the field can carry the answer
    // the page needs in every one of them.
    const shapes = [
      { variantCount: 7, stateCount: 4, hasVariantsOrStates: true }, // button
      { variantCount: 4, stateCount: 0, hasVariantsOrStates: true }, // image
      { variantCount: 0, stateCount: 4, hasVariantsOrStates: true }, // input
      { variantCount: 0, stateCount: 0, hasVariantsOrStates: false }, // divider
    ]
    for (const shape of shapes) {
      expect(decodeSafe(componentTypeDetailSchema)({ ...detail, ...shape }).success).toBe(true)
    }
  })

  test('accepts `drawnProps` as a JSON string, and refuses the object it serialises', () => {
    // A STRING because it is stamped verbatim into an attribute, and because a
    // config page has no way to serialise an object it was handed. Publishing
    // the object would move the serialisation to a page that cannot do it.
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, drawnProps: '{"variant":"outline"}' })
        .success
    ).toBe(true)
    expect(
      decodeSafe(componentTypeDetailSchema)({ ...detail, drawnProps: { variant: 'outline' } })
        .success
    ).toBe(false)
  })

  test('accepts a refused type carrying neither snippet nor drawnProps', () => {
    // The two are the readable and the machine-readable projection of ONE
    // definition, so they are absent together: nothing was drawn, so there is
    // neither config to copy nor props to compare it against.
    const { snippet: _snippet, drawnProps: _drawn, ...withoutBoth } = detail
    expect(
      decodeSafe(componentTypeDetailSchema)({
        ...withoutBoth,
        drawable: false,
        refusalState: 'not-previewable',
      }).success
    ).toBe(true)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(componentTypeDetailSchema)({ ...detail, excludedReason: 'x' }).success).toBe(
      false
    )
  })
})
