/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { componentTypeOptionsResponseSchema } from '@/domain/models/api/admin/design-system/component-types'
import { schemaOptionTree } from '@/domain/models/app/design/schema-option-tree'
import { componentTypeDetail } from './component-detail'
import { componentTypeOptions } from './component-options'
import { listComponentTypes } from './schema'
import type { App } from '@/domain/models/app'

/**
 * An app carrying nothing but the `design` block under test.
 *
 * Cast because the fixture is deliberately PARTIAL: `componentTypeDetail`
 * reaches `app.design` and `app.pages` and nothing else, and spelling a whole
 * valid `App` here would bury the one key each case is about. The cast is what
 * keeps the two arms readable side by side.
 */
const appWithDesign = (design: unknown): App => ({ design }) as unknown as App

describe('componentTypeDetail — configured', () => {
  test('When the app declares no design block at all Then the type is not configured', () => {
    // The resting state of every app that never opened `design`, and the arm
    // the type page prints as `Not configured`.
    expect(componentTypeDetail('button', {} as unknown as App)?.configured).toBe(false)
  })

  test('When the app declares a design block but no components Then the type is not configured', () => {
    // A design block is not a component restyle. An app that only set colours
    // runs `button` on the platform recipe exactly as one with no design does.
    const app = appWithDesign({ colors: { primary: '#111111' } })

    expect(componentTypeDetail('button', app)?.configured).toBe(false)
  })

  test('When the app restyles this type Then it is configured', () => {
    const app = appWithDesign({
      components: { button: { parts: { root: 'rounded-none tracking-tight' } } },
    })

    expect(componentTypeDetail('button', app)?.configured).toBe(true)
  })

  test('When the app restyles a DIFFERENT type Then this type is not configured', () => {
    // The whole reason this is a per-type lookup rather than a
    // "does `design.components` exist" test: an app that restyled `badge` has a
    // components block, and `button` still runs on the platform recipe. Getting
    // this wrong would report every type of such an app as configured.
    const app = appWithDesign({ components: { badge: { parts: { root: 'uppercase' } } } })

    expect(componentTypeDetail('badge', app)?.configured).toBe(true)
    expect(componentTypeDetail('button', app)?.configured).toBe(false)
  })

  test('When the entry is present but EMPTY Then the type is not configured', () => {
    // Presence alone is the cheaper test, and the one that lies: `button: {}`
    // applies no class, so a reader told "configured" would go looking for
    // classes that are not there. Same rule the Overview's declaration ledger
    // applies one level up.
    const app = appWithDesign({ components: { button: {} } })

    expect(componentTypeDetail('button', app)?.configured).toBe(false)
  })

  test('When the entry is a scalar Then the type is not configured rather than counted by character', () => {
    // Unreachable through a decoded config and reachable through a hand-built
    // one. The naive `Object.keys(value).length` reports 5 declared keys for
    // `'x'.repeat(5)` — a positive answer produced by a value that styles
    // nothing.
    const app = appWithDesign({ components: { button: 'rounded-none' } })

    expect(componentTypeDetail('button', app)?.configured).toBe(false)
  })

  test('Whether a type is configured is independent of whether it draws', () => {
    // `configured` sits beside `drawable` and answers a different question: one
    // is about the catalogue, the other about the operator. A refused type the
    // operator restyled must still report the restyle — its config is as real
    // as a drawn type's, which is the same reason its FIELDS are published.
    //
    // The subject is `dialog`. It has to be a type that is BOTH refused and
    // styleable, which is a smaller set than either: `dialog` opens over the
    // whole page and has no resting appearance to draw, and it carries the
    // operator's classes.
    const app = appWithDesign({ components: { dialog: { parts: { root: 'gap-8' } } } })
    const detail = componentTypeDetail('dialog', app)

    expect(detail?.drawable).toBe(false)
    expect(detail?.configured).toBe(true)
  })
})

describe('componentTypeDetail — styleable', () => {
  test('When the engine draws the type Then it is styleable', () => {
    expect(componentTypeDetail('button', {} as unknown as App)?.styleable).toBe(true)
  })

  test('A type whose elements are drawn in the browser is still styleable', () => {
    // `command` emits no server-side markup — only a JSON config block and the
    // runtime that builds its overlay in the browser — yet it draws a panel, a
    // search box, group names, rows and keycaps, and the server resolves its
    // entry's classes into that config block. So `design.components` has a key
    // for it, and the detail must offer it.
    expect(componentTypeDetail('command', {} as unknown as App)?.styleable).toBe(true)
  })

  test('`customHTML` is unstyleable but never reaches this response at all', () => {
    // It is easy to assume otherwise: `UNSTYLEABLE_COMPONENT_TYPES` names only
    // `customHTML`, and it is not catalogued, so the detail route 404s it and
    // it has no type page to carry a chip. The set this field gates is the
    // INTERSECTION of unstyleable and catalogued — empty today — and not the
    // unstyleable list itself.
    expect(componentTypeDetail('customHTML', {} as unknown as App)).toBeUndefined()
  })

  test('A type the catalogue refuses to PREVIEW is still styleable', () => {
    // The disagreement that makes these two separate fields rather than one.
    // `drawable` is about the catalogue's preview frame — an overlay that
    // covers the page has no resting appearance to draw there — and says
    // nothing about whether the type carries the operator's classes. `dialog`
    // does.
    //
    // The two fields disagree for a small set of types, and a subject that
    // quietly joined the drawable side would turn this into an assertion about
    // nothing.
    const detail = componentTypeDetail('dialog', {} as unknown as App)

    expect(detail?.drawable).toBe(false)
    expect(detail?.styleable).toBe(true)
  })

  test('A command palette entry reports both styleable and configured', () => {
    // The pair stays coherent for the palette: an operator who restyles it sees
    // the restyle reported, on a type that offers the key. `configured` under
    // `styleable: false` is the state a surface suppresses, so a palette entry
    // must never land there.
    const app = appWithDesign({ components: { command: { parts: { root: 'p-4' } } } })
    const detail = componentTypeDetail('command', app)

    expect(detail?.styleable).toBe(true)
    expect(detail?.configured).toBe(true)
  })

  /**
   * `drawableStateCount` — how many states can be PAINTED, not how many exist.
   *
   * The two counts answer different questions and the page needs the second
   * one: `stateCount` is a fact about the category's vocabulary, so a type
   * whose specimen the catalogue refuses still reports four (or six) states,
   * passes a `stateCount gt 0` gate, and draws that many cells each holding
   * the same refusal sentence.
   */
  test('A refused type reports zero drawable states, however many its category names', () => {
    // Three refused types, each with a
    // different state count, so a fix that happened to return `stateCount - n`
    // could not pass all three.
    for (const [type, stateCount] of [
      ['record-picker', 6],
      ['language-switcher', 4],
      ['comments', 3],
    ] as const) {
      const detail = componentTypeDetail(type, {} as unknown as App)

      expect(detail?.stateCount, `${type}: its category names states`).toBe(stateCount)
      expect(detail?.drawableStateCount, `${type}: none of them can be drawn`).toBe(0)
    }
  })

  test('A drawable type reports every state its category names', () => {
    // The other half, and the half that stops "drop the section" being read as
    // "drop it everywhere": without it, a gate hardcoded to zero would pass the
    // test above and delete the States section from all 85 pages.
    for (const type of ['button', 'chart', 'accordion'] as const) {
      const detail = componentTypeDetail(type, {} as unknown as App)

      expect(detail?.drawable, `${type}: this half is about the types that DO draw`).toBe(true)
      expect(detail?.drawableStateCount, `${type}: it draws, so every state is drawable`).toBe(
        detail?.stateCount
      )
      expect(
        detail?.stateCount,
        `${type}: with no states, it discriminates nothing`
      ).toBeGreaterThan(0)
    }
  })
})

/**
 * The option read against its own published contract, for the WHOLE catalogue.
 *
 * ─── WHY THE SWEEP IS THE TEST, AND THREE TYPES ARE NOT ────────────────────
 *
 * The response carries `strictKeys`, so a field the walker adds for another
 * reader is refused at the route and served as a 500, but only on a type whose
 * option tree descends into an annotated node. The E2E specs exercise `button`,
 * `table` and `form`, so a per-type test is a coin flip on whether such a field
 * is caught at all.
 *
 * So the unit of the assertion is the catalogue. Both read shapes are swept,
 * because the flat list and a `?group=` response are two projections.
 *
 * Failures are COLLECTED rather than asserted in the loop: `expect` throws, so
 * an in-loop assertion reports the first bad type and leaves the rest unmeasured
 * — which turns "14 types are broken" into "one type is broken" at exactly the
 * moment the count is the useful part of the message.
 */
describe('componentTypeOptions — the published contract', () => {
  const catalogue = listComponentTypes({} as unknown as App).map((item) => item.type)

  test('Every catalogued type decodes as its own response contract, in both read shapes', () => {
    const failures = catalogue.flatMap((type) => {
      const flat = componentTypeOptions(type)
      if (flat === undefined) return []
      const flatFailure = decodeSafe(componentTypeOptionsResponseSchema)(flat).success
        ? []
        : [`${type} (unfiltered)`]
      const groupFailures = flat.groups.flatMap((group) => {
        const narrowed = componentTypeOptions(type, group.key)
        if (narrowed === undefined) return []
        return decodeSafe(componentTypeOptionsResponseSchema)(narrowed).success
          ? []
          : [`${type}?group=${group.key}`]
      })
      return [...flatFailure, ...groupFailures]
    })

    expect(failures, `these reads answer 500: ${failures.join(', ')}`).toEqual([])
  })

  test('The catalogue this sweeps is the real one, so an empty walk cannot pass it', () => {
    // The floor the assertion above needs. A registry that stopped publishing
    // types, or a use case that started answering `undefined`, would satisfy an
    // empty `failures` list while testing nothing at all.
    expect(catalogue.length).toBeGreaterThan(50)
    expect(componentTypeOptions('table')?.items.length).toBeGreaterThan(100)
  })

  test('The walker still carries the prose the projection drops, so this stays a real narrowing', () => {
    // The positive control, and the half that keeps the test honest in BOTH
    // directions. Without it the sweep above also passes once `defaultNote`
    // stops being produced at all — at which point `sovrium docs` has silently
    // lost its stated defaults and nothing here notices.
    const walked = schemaOptionTree('table').items
    expect(
      walked.filter((row) => row.defaultNote !== undefined).length,
      'the walk no longer reads defaultNote — the docs manual reads it, so this is a regression there'
    ).toBeGreaterThan(0)

    const published = componentTypeOptions('table')?.items ?? []
    expect(published.some((row) => 'defaultNote' in row)).toBe(false)
    expect(published.some((row) => 'howTo' in row)).toBe(false)
  })

  test('Narrowing to the contract keeps every field the contract does publish', () => {
    // The other direction: a projection that dropped too much would satisfy
    // every assertion above while emptying the Configuration section.
    const variant = componentTypeOptions('button')?.items.find((row) => row.path === 'variant')

    expect(variant?.kind).toBe('enum')
    expect(variant?.values?.length).toBeGreaterThan(1)
    expect(variant?.value, 'the unfiltered list carries no `value`').toBeUndefined()

    const cut = componentTypeOptions('table')?.items.filter((row) => row.truncated === true) ?? []
    expect(cut.length, 'a depth-cut subtree is published, marked').toBeGreaterThan(0)

    const reached = componentTypeOptions('table')?.items.find((row) => row.path === 'rowHeight')
    expect(reached?.description, 'the schema’s own words survive the projection').toBeDefined()
    expect(reached?.truncated, 'absent, never false, on a row reached in full').toBeUndefined()
  })
})
