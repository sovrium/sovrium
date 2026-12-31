/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import * as Schema from 'effect/Schema'
import {
  CATALOG_CATEGORY_TITLES,
  CATALOG_COMPONENT_CATEGORIES,
  COMPONENT_TYPE_PURPOSES,
  EXCLUDED_TYPES,
  MINIMUM_PURPOSE_LENGTH,
  SHADCN_PARITY,
  catalogedTypesOf,
  isCatalogComponentCategory,
  purposeOfComponentType,
} from './catalog'
import { ComponentTypeSchema } from './component-type-union-definitions'
import { RETIRED_COMPONENT_TYPE_ENTRIES } from './retired-types'
import { ENGINE_COMPONENT_TYPES, UNSTYLEABLE_COMPONENT_TYPES } from '.'

/** Every type the twelve published categories hold, in category order. */
const publishedTypes = (): readonly string[] =>
  CATALOG_COMPONENT_CATEGORIES.flatMap((category) => catalogedTypesOf(category))

describe('published categories', () => {
  /**
   * Exact, because the ORDER is a contract: it is the console's reading order,
   * and sorting or re-ordering this list re-orders the console.
   * `CATALOG_COMPONENT_CATEGORIES` is its sole owner, and this assertion is the
   * only thing holding the order.
   */
  test('publishes the twelve categories in the mockup reading order', () => {
    expect([...CATALOG_COMPONENT_CATEGORIES]).toEqual([
      'interactive',
      'form-controls',
      'data',
      'layout',
      'content',
      'display',
      'navigation',
      'overlays',
      'feedback',
      'structural',
      'specialty',
      'ai',
    ])
  })

  /**
   * `editors`, `custom` and `modules` are absent PERMANENTLY — the first for
   * ADR-022 A3 (its SSR placeholders ship a live submit control and an island
   * that POSTs), the other two because neither has a generic specimen to draw.
   * Asserted as a refusal rather than left to the count above, which would go
   * green if one were added and another dropped.
   */
  test.each(['editors', 'custom', 'modules'])('refuses the %s category', (category) => {
    expect(CATALOG_COMPONENT_CATEGORIES as readonly string[]).not.toContain(category)
    expect(isCatalogComponentCategory(category)).toBe(false)
  })

  test('every published category carries a human-readable title', () => {
    for (const category of CATALOG_COMPONENT_CATEGORIES) {
      expect(CATALOG_CATEGORY_TITLES[category]).toBeTruthy()
    }
    expect(Object.keys(CATALOG_CATEGORY_TITLES).toSorted()).toEqual(
      [...CATALOG_COMPONENT_CATEGORIES].toSorted()
    )
  })

  test('narrows a published category and rejects anything else', () => {
    expect(isCatalogComponentCategory('interactive')).toBe(true)
    expect(isCatalogComponentCategory('')).toBe(false)
    expect(isCatalogComponentCategory('Interactive')).toBe(false)
  })
})

describe('published types', () => {
  /**
   * A FLOOR of 70, not an equality, and that is deliberate.
   *
   * Its job is to catch a category barrel that stops exporting its
   * `*TypeLiteral`s and reports zero: the largest category holds twelve, so any
   * single barrel going silent drops the sum well through 70. The catalogue is
   * DERIVED — a category gains a type the moment the schema does — so an
   * equality here would be a number to edit every time a component type ships,
   * and a check whose failures are resolved by editing the number catches
   * nothing.
   */
  test('publishes enough types that no category barrel has gone silent', () => {
    expect(publishedTypes().length).toBeGreaterThanOrEqual(70)
  })

  test('every category is non-empty and no type is published twice', () => {
    for (const category of CATALOG_COMPONENT_CATEGORIES) {
      expect(catalogedTypesOf(category).length).toBeGreaterThan(0)
    }
    const all = publishedTypes()
    expect(new Set(all).size).toBe(all.length)
  })

  test('reads the literals out of the barrels rather than a hand-written list', () => {
    expect(catalogedTypesOf('interactive')).toContain('button')
    expect(catalogedTypesOf('data')).toContain('table')
    expect(catalogedTypesOf('ai')).toContain('ai-chat')
  })

  test('sorts each category so page order is stable across builds', () => {
    for (const category of CATALOG_COMPONENT_CATEGORIES) {
      const types = catalogedTypesOf(category)
      expect([...types]).toEqual([...types].toSorted((a, b) => a.localeCompare(b)))
    }
  })
})

describe('excluded types (ADR-022 A3 safety line)', () => {
  /**
   * Exact. This one type is the whole of the refusal, and both directions
   * matter: losing it ships a live submit control into a preview frame, and
   * adding a second silently stops drawing a type nobody decided to refuse. The
   * count moving is the thing to notice here, not a constant to relax.
   */
  test('refuses exactly form, questionnaire and spreadsheet', () => {
    expect(Object.keys(EXCLUDED_TYPES).toSorted()).toEqual(['form', 'questionnaire', 'spreadsheet'])
  })

  test('every refused type is a published member of the data category', () => {
    for (const type of Object.keys(EXCLUDED_TYPES)) {
      expect(catalogedTypesOf('data')).toContain(type)
    }
  })

  /**
   * an admin design system spec asserts the same property on the rendered
   * cards. It is restated here because a refused type's reason is all its card
   * carries: one sentence pasted across N types goes false on all N together,
   * and no reader can tell which one it stopped describing. Distinctness over a
   * single entry is trivially true; the guard bites the moment a second unsafe
   * type is catalogued.
   */
  test('each refused type states what IT submits, in its own words', () => {
    const reasons = Object.values(EXCLUDED_TYPES)
    expect(new Set(reasons).size).toBe(reasons.length)
    for (const reason of reasons) {
      expect(reason).toContain('ADR-022 A3 clause 2')
    }
  })
})

describe('purpose lines', () => {
  /**
   * BOTH directions, because this is the one map here that is authored rather
   * than derived from the barrels.
   *
   * A missing line ships a kit row with a blank strip where the only sentence
   * on the page belongs. An ORPHAN line is the quieter half: a type retired
   * from a barrel leaves its sentence behind, nothing reads it, and the next
   * reader takes it for a type that still exists.
   */
  test('every published type has a line, and no line outlives its type', () => {
    expect(Object.keys(COMPONENT_TYPE_PURPOSES).toSorted()).toEqual(publishedTypes().toSorted())
  })

  /**
   * The three degenerate builds a presence check invites, refused by name.
   *
   * A one-word line, a line that only restates the type name, and ONE line
   * repeated across the grid all satisfy "not empty" and tell a reader nothing.
   * The third is the one worth spelling out: a generic "A component of the
   * kit." on all eighty rows passes every other clause in this file, and is
   * exactly what a build under time pressure produces.
   *
   * an admin design system spec asserts the same three properties on the RENDERED
   * rows. They are restated here so a regression is caught by `bun test:unit`
   * in seconds rather than by a browser sweep, and so the floor lives in one
   * place: the E2E reads {@link MINIMUM_PURPOSE_LENGTH} rather than its own 24.
   */
  test('each line is a sentence, not a label or a restated type name', () => {
    const thin = Object.entries(COMPONENT_TYPE_PURPOSES).filter(
      ([type, line]) =>
        line.length < MINIMUM_PURPOSE_LENGTH ||
        line.replace(/\W+/g, '').toLowerCase() === type.replace(/\W+/g, '').toLowerCase()
    )
    expect(thin).toEqual([])
  })

  test('no two types share a line', () => {
    const lines = Object.values(COMPONENT_TYPE_PURPOSES)
    expect(lines.length - new Set(lines).size).toBe(0)
  })

  /**
   * The lookup is what every reader outside this module uses, so it is asserted
   * rather than left to the map — including its answer for a name that is not a
   * component type at all, which a surface joining on an arbitrary string will
   * meet. `tab-panel` is the exemplar: it is not a catalogued type, so a line
   * for it is the exact orphan the test above refuses.
   */
  test('looks a line up by type, and answers undefined for anything else', () => {
    expect(purposeOfComponentType('button')).toBe(COMPONENT_TYPE_PURPOSES['button'])
    expect(purposeOfComponentType('tab-panel')).toBeUndefined()
    expect(purposeOfComponentType('')).toBeUndefined()
  })
})

describe('agreement with the engine type list', () => {
  /**
   * `ENGINE_COMPONENT_TYPES` (the types an operator may restyle) must cover
   * everything the catalogue publishes EXCEPT the types deliberately declared
   * unstyleable: the console draws a specimen for each published type and
   * offers its style slot, so a published type that is neither restyleable nor
   * declared unstyleable is a card whose "customise this" half points at
   * nothing with nowhere saying why.
   *
   * The subtraction is DERIVED from `UNSTYLEABLE_COMPONENT_TYPES` rather than
   * written out here. A literal `['command-palette']` would be a second
   * hand-kept list of the same fact, free to disagree with the first — and the
   * disagreement would surface as this test passing while the console shipped a
   * dead style slot.
   *
   * The converse does not hold and must not be asserted: the engine list also
   * carries `custom`- and `editors`-category types the catalogue refuses.
   */
  test('every published type is restyleable, or is declared unstyleable', () => {
    const engine = new Set<string>(ENGINE_COMPONENT_TYPES)
    const unstyleable = new Set<string>(UNSTYLEABLE_COMPONENT_TYPES)
    expect(publishedTypes().filter((type) => !engine.has(type) && !unstyleable.has(type))).toEqual(
      []
    )
  })

  /**
   * The subtraction above must stay NARROW. Without this, adding a type to
   * `UNSTYLEABLE_COMPONENT_TYPES` would silently excuse it from the check that
   * exists to catch exactly that — and the assertion would decay into "every
   * published type is restyleable or is not", which is true of everything.
   *
   * No published type earns the exemption: the command palette is restyleable,
   * its overlay's panel, rows and keycaps each having an entry. Every
   * unstyleable type (`customHTML`, the four `schema-*` editors) is refused by
   * the catalogue too, so it never reaches a card.
   */
  test('no published type is exempt', () => {
    const engine = new Set<string>(ENGINE_COMPONENT_TYPES)
    expect(publishedTypes().filter((type) => !engine.has(type))).toEqual([])
  })
})

const decodes = Schema.is(ComponentTypeSchema)
const byStatus = (status: string) => SHADCN_PARITY.filter((row) => row.status === status)

describe('SHADCN_PARITY — the typed shadcn/ui census (ADR-045 D12.3)', () => {
  test('68 rows: 43 1:1, 7 renamed, 15 new, 1 stub, 2 documented', () => {
    expect(SHADCN_PARITY).toHaveLength(68)
    expect(
      ['1:1', 'renamed', 'new', 'stub', 'documented'].map((status) => byStatus(status).length)
    ).toEqual([43, 7, 15, 1, 2])
  })

  test('form is the only stub; Direction and Trace the only documented rows', () => {
    expect(byStatus('stub').map((row) => row.literal)).toEqual(['form'])
    expect(byStatus('documented').map((row) => [row.shadcnName, row.literal])).toEqual([
      ['Direction', null],
      ['Trace', null],
    ])
  })

  test('every docs URL is the Base UI tab of a distinct shadcn page', () => {
    for (const row of SHADCN_PARITY) {
      expect(row.docsUrl).toMatch(/^https:\/\/ui\.shadcn\.com\/docs\/components\/base\/[a-z-]+$/)
    }
    expect(new Set(SHADCN_PARITY.map((row) => row.docsUrl)).size).toBe(68)
    expect(new Set(SHADCN_PARITY.map((row) => row.shadcnName)).size).toBe(68)
  })

  test('no alias row: a literal appears once, except the two documented shared pairs', () => {
    // Data Table and Table are one Sovrium `table`; Sonner and Toast one `toast`.
    const literals = SHADCN_PARITY.flatMap((row) => (row.literal === null ? [] : [row.literal]))
    const repeated = [...new Set(literals.filter((l, i) => literals.indexOf(l) !== i))].sort()
    expect(repeated).toEqual(['table', 'toast'])
  })

  test('no row names a retired component type', () => {
    const retired = new Set(RETIRED_COMPONENT_TYPE_ENTRIES.map(([literal]) => literal))
    expect(SHADCN_PARITY.filter((row) => row.literal !== null && retired.has(row.literal))).toEqual(
      []
    )
  })

  test('every 1:1 and stub literal decodes as a ComponentTypeSchema member today', () => {
    expect(
      [...byStatus('1:1'), ...byStatus('stub')].filter((row) => !decodes(row.literal))
    ).toEqual([])
  })

  test('renamed and new literals: the ones that decode are pinned', () => {
    // Exact: the `renamed` and `new` literals that decode. When one more starts
    // decoding, raise this pin to what it measures. Direction and Trace are
    // prose and have no literal.
    const decodingToday = [...byStatus('renamed'), ...byStatus('new')]
      .filter((row) => decodes(row.literal))
      .map((row) => row.literal)
      .toSorted()
    expect(decodingToday).toEqual([
      'aspect-ratio',
      'attachment',
      'bubble',
      'calendar',
      'carousel',
      'code',
      'collapsible',
      'combobox',
      'command',
      'drawer',
      'empty',
      'input-otp',
      'item',
      'label',
      'marker',
      'message',
      'message-scroller',
      'native-select',
      'questionnaire',
      'resizable',
      'separator',
      'sheet',
    ])
  })
})
