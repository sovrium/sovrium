/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
  EXCLUDED_TYPES,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the design-system SCHEMA endpoints
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-SCHEMA-ENDPOINTS
 *
 *   GET /api/admin/schema/component-types        — the catalogue, as rows
 *   GET /api/admin/schema/component-types/:type  — one type's fields
 *   GET /api/admin/design-system/provenance — not served (shadcn is the design system); -005/-006
 *   assert the 404 GET /api/admin/design-system.json?flat=1 — the token document, as rows
 *
 * Source: src/domain/models/api/admin/design-system/component-types.ts
 *
 * ─── WHY ENDPOINTS AND NOT BUILDERS ─────────────────────────────────────────
 *
 * The console pages that consume these are declarative config, and a config
 * page binds rows through a `dataSource.system` — an endpoint, a `rowsKey`, a
 * `totalKey`. Every response is therefore the SAME `{ items, total }` envelope
 * the rest of the console already speaks, so a page binds one with no extra
 * declaration at all. That is the assertion `-001` and `-010` both turn on.
 *
 * ─── THE COUNTS ARE DERIVED, NEVER COPIED ───────────────────────────────────
 *
 * `EXPECTED_TYPES` reads the registry rather than pinning a number. A copied
 * count goes stale silently the day a component type is added.
 *
 * ─── THE ANTI-ENUMERATION 404s NEED THEIR POSITIVE CONTROL ──────────────────
 *
 * A 404 for "this route does not exist" is byte-identical to a 404 for "you may
 * not have this" — that indistinguishability is the whole point of standing
 * rule S1, and it means an unauthorised-caller assertion passes trivially
 * against a server that never mounted the route. Every 404 test below proves an
 * admin gets 200 on the same path FIRST.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Schema Admin' }

const LIST_PATH = '/api/admin/schema/component-types'
const detailPath = (type: string): string => `${LIST_PATH}/${type}`
/** The FIELD catalogue — a sibling read under `/schema/`, not under the one above. */
const FIELD_TYPES_PATH = '/api/admin/schema/field-types'
const PROVENANCE_PATH = '/api/admin/design-system/provenance'
const DOCUMENT_PATH = '/api/admin/design-system.json'

/**
 * Every type the registry publishes, derived from the domain.
 *
 * Includes the types the catalogue REFUSES to draw: a refused type is listed
 * with its reason, never hidden. Hiding it would read as "this type does not
 * exist", which is false and leaves the author nothing to act on.
 */
const EXPECTED_TYPES: readonly string[] = CATALOG_COMPONENT_CATEGORIES.flatMap((category) =>
  catalogedTypesOf(category)
)

/**
 * The STATES strip the design console draws on each type page.
 *
 * ─── WHY A TABLE HERE AND NOT A DERIVATION ─────────────────────────────────
 *
 * Which states a type has is a product decision, not a property anything in the
 * schema can be asked for. A `switch` draws `checked` and a `slider` does not,
 * though both are `form-controls` and both are booleans-with-a-thumb to a type
 * walker. This table is the convention, the types that deliberately draw nothing
 * included.
 * Anything the endpoint publishes beyond it is invented, and anything it
 * publishes short of it is a blank strip on a page that promises one.
 *
 * ─── THE ORDER IS PART OF THE CONTRACT ─────────────────────────────────────
 *
 * A strip is read left to right and `default` is its leftmost cell, so a set
 * comparison would pass on a strip that opened with `disabled`. Compared as a
 * sequence for that reason.
 */
const CONVENTION_STRIPS: Readonly<Record<string, readonly string[]>> = {
  // interactive
  button: ['default', 'hover', 'focus', 'disabled'],
  'button-group': ['default', 'hover', 'focus', 'disabled'],
  link: ['default', 'hover', 'focus', 'disabled'],
  'theme-toggle': ['default', 'hover', 'focus', 'disabled'],
  // It has no type entry in `state-vocabulary.ts`, so it takes its category's strip,
  // unlike `notification-bell`, whose category has none. All four cells are states the
  // control has: an outline button, disabled at runtime while a privacy signal holds it
  // off. No specimen draws them.
  'consent-choice': ['default', 'hover', 'focus', 'disabled'],
  // form-controls
  checkbox: ['default', 'hover', 'focus', 'checked', 'disabled'],
  'code-editor': ['default', 'focus', 'disabled'],
  // `open` sits SECOND, beside `default`, because the pair is one question — is
  // the calendar down or not — and reading it after the pointer states would put
  // the control's two resting shapes at opposite ends of the strip. Three types
  // carry it and no others (the two pickers here and `dropdown-menu` below),
  // which is the line `ADMIN-DESIGN-SYSTEM-132` holds from the rendered side.
  'date-picker': ['default', 'open', 'hover', 'focus', 'invalid', 'disabled'],
  'date-range-picker': ['default', 'open', 'hover', 'focus', 'invalid', 'disabled'],
  field: ['default', 'hover', 'focus', 'invalid', 'disabled'],
  input: ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'input-otp': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'input-group': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'radio-group': ['default', 'focus', 'disabled'],
  'record-picker': ['default', 'focus', 'loading', 'empty', 'invalid', 'disabled'],
  'rich-text-editor': ['default', 'focus', 'disabled'],
  select: ['default', 'hover', 'focus', 'invalid', 'disabled'],
  combobox: ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'native-select': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  slider: ['default', 'hover', 'focus', 'disabled'],
  switch: ['default', 'hover', 'focus', 'checked', 'disabled'],
  textarea: ['default', 'hover', 'focus', 'invalid', 'disabled'],
  toggle: ['default', 'hover', 'focus', 'pressed', 'disabled'],
  'toggle-group': ['default', 'hover', 'focus', 'disabled'],
  // data
  chart: ['default', 'loading'],
  'event-calendar': ['default', 'loading'],
  'filter-bar': ['default', 'hover', 'focus', 'active', 'empty'],
  form: ['default', 'focus', 'invalid', 'disabled'],
  gallery: ['default', 'loading'],
  carousel: ['default', 'loading'],
  kanban: ['default', 'loading'],
  kpi: ['default', 'loading'],
  list: ['default', 'loading'],
  table: ['default', 'row hover', 'row selected', 'loading', 'empty'],
  // layout
  sidebar: ['default', 'hover', 'focus', 'active'],
  // content
  code: ['default', 'hover', 'focus', 'active'],
  'search-input': ['default', 'hover', 'focus', 'disabled'],
  toc: ['default', 'hover', 'active'],
  // display
  accordion: ['default', 'hover', 'focus', 'active'],
  item: ['default', 'hover', 'selected'],
  tabs: ['default', 'hover', 'focus', 'selected', 'disabled'],
  timeline: ['default', 'loading'],
  // navigation
  breadcrumb: ['default', 'hover', 'focus', 'disabled'],
  command: ['default', 'hover', 'focus', 'empty'],
  'context-menu': ['default', 'hover', 'disabled'],
  'dropdown-menu': ['default', 'open', 'hover', 'focus', 'disabled'],
  menubar: ['default', 'hover', 'focus'],
  'navigation-menu': ['default', 'hover', 'focus', 'active'],
  pagination: ['default', 'hover', 'focus', 'disabled'],
  // feedback
  progress: ['default', 'complete'],
  // specialty
  comments: ['default', 'empty', 'loading'],
  'file-upload': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'language-switcher': ['default', 'hover', 'focus', 'disabled'],
  'number-input': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  'reorderable-list': ['default', 'hover', 'active'],
  'time-picker': ['default', 'hover', 'focus', 'invalid', 'disabled'],
  // ai
  'ai-chat': ['idle', 'streaming', 'error'],
}

/**
 * The types the convention draws NO strip on, and the reason it is a list.
 *
 * "Its rendering does not change under any condition worth a cell" is a claim
 * about the component, not about the table having been filled in yet — a
 * `separator` has no states at all, and a `tooltip` is its own appearance. An
 * endpoint answering `[]` for these is right, and the only way to say so is to
 * name them: a missing key and a deliberate emptiness are the same silence.
 *
 * Their siblings are the discriminating half. `alert` and `badge` sit in
 * `interactive` beside `button`, which draws four cells — so no table keyed by
 * CATEGORY can be right about all three at once.
 *
 * ─── `graph` AND `matrix` ARE HERE, AND NOT BESIDE THEIR `data` SIBLINGS --
 *
 * The reason is a fact about the components: every data type that draws `['default',
 * 'loading']` fetches from the browser, and these two do not. Both resolve their read
 * one pass earlier, server-side — `graph-resolver.ts` and `matrix-graph-resolver.ts`
 * hand the finished projection to the renderer — so the drawing and its accessible twin
 * are both in the FIRST response and there is no moment at which either is loading.
 * Publishing `loading` on them would put a cell on the strip naming a state the
 * component cannot be in.
 *
 * Nor can any other cell be reached: the catalogue REPORTS both rather than
 * drawing them (`needs-data-source` — the platform's specimen fixture publishes
 * rows, not nodes and edges), so there is no bound specimen for an `empty` or a
 * `default` to be drawn from. `[]` is the true answer, and naming it here is
 * what keeps it from being the silence this list exists to break.
 */
const NO_STRIP_TYPES: readonly string[] = [
  // Six types that publish no strip: `[]` is named here rather than left as a gap.
  'file-preview',
  'map',
  'rating',
  'signature-pad',
  'stepper',
  'tree',
  // Nine more, under shadcn's names, that publish no strip. `calendar` is shadcn's day
  // grid; the event calendar is `event-calendar`, above.
  'aspect-ratio',
  'attachment',
  'calendar',
  'collapsible',
  'label',
  'marker',
  'message',
  'message-scroller',
  'questionnaire',
  // `notification-bell` (navigation) has no type entry in `state-vocabulary.ts`, so it
  // falls through `navigation` — a category with no strip of its own — to `[]`.
  'notification-bell',
  // `backlinks` (navigation) and `spreadsheet` (data) are the same: no type entry in
  // `state-vocabulary.ts`, and neither category draws a strip, so both publish `[]`.
  'backlinks',
  'spreadsheet',
  // The four organization blocks (specialty) are the same: no type entry in
  // `state-vocabulary.ts`, and a category with no strip of its own, so each publishes
  // `[]`.
  'organization-api-keys',
  'organization-people',
  'organization-settings',
  'organization-switcher',
  // interactive
  'alert',
  'badge',
  // data
  'graph',
  'matrix',
  // layout
  'bubble',
  'card',
  'container',
  'flex',
  'grid',
  'resizable',
  // content
  'audio',
  'icon',
  'iframe',
  'image',
  'kbd',
  'qr-code',
  'text',
  'video',
  // display
  'avatar',
  'description-list',
  'empty',
  'marquee',
  'record-field',
  'scroll-area',
  'swatch',
  // overlays
  'alert-dialog',
  'dialog',
  'drawer',
  'hover-card',
  'popover',
  'sheet',
  'toast',
  'tooltip',
  // feedback
  'skeleton',
  'spinner',
  // structural
  'separator',
  'spacer',
  // specialty
  'field-specimen',
  'preview',
  'specimen',
]

/**
 * Every state a still specimen can only DEPICT, wherever it appears.
 *
 * The rule is the state's own nature rather than the type it hangs on: a
 * pointer or keyboard state cannot be forced from markup on a `button` any more
 * than on a `tabs`, and a transient — a fetch in flight, a token stream — is
 * gone before a screenshot resolves. Everything else in the vocabulary is
 * reached by a real binding the renderer reads (`disabled`, `aria-invalid`,
 * `checked`, a selection field, a source returning no rows) and is therefore
 * RENDERED: the element on screen is the element in that state.
 *
 * Written once here rather than repeated beside every cell, because it is one rule and
 * a per-cell literal would let two cells disagree about it.
 */
const DEPICTED_STATES: ReadonlySet<string> = new Set([
  'hover',
  'focus',
  'active',
  'pressed',
  'row hover',
  'loading',
  'streaming',
  // A popup's real home is a portal or a client-side branch reached by an
  // interaction, and a still document enters neither. The specimen draws the
  // popup's OWN markup, so its appearance is real — but its POSITION is the
  // console's arrangement and its MODALITY is dropped, so the drawing is a
  // depiction under any reading of the word (DEC-146).
  'open',
])

/**
 * A type named in `EXCLUDED_TYPES`, listed with its own sentence rather than
 * hidden.
 *
 * ─── THIS IS NOT THE SAME FACT AS "NOT DRAWN" --
 *
 * `form` is in `EXCLUDED_TYPES` because its BOUND modes emit a live submit control,
 * which is also why a `specimen` may not be pointed at it by name or by value
 * (`SPECIMEN_REFUSED_TYPES`). Its BARE mode carries no action and no submit path — the
 * shape ADR-022 A3 clause 1 names in so many words — so the catalogue draws that, and
 * the type reports `drawable: true`.
 *
 * So the two properties are separate, and each criterion names the one it is actually
 * about: this constant for the LISTING's `excludedReason`, and {@link UNDRAWN_TYPE} for
 * a detail response that carries no canvas.
 */
const REFUSED_TYPE = 'form'

/**
 * A type the catalogue genuinely does not DRAW — served, with its reason.
 *
 * `dialog` opens as a modal over the whole page and makes the rest of the
 * document inert while it is open, so it has no resting appearance to put in a
 * preview frame. Unlike `form` it is refused by the catalogue itself, which is
 * what makes `drawable: false` and a `refusalReason` true of it.
 */
const UNDRAWN_TYPE = 'dialog'

/**
 * A REAL component type belonging to a category the catalogue withholds.
 *
 * `customHTML` is schema-accepted and renderer-backed — an author can write it — but
 * its category `custom` is absent from
 * {@link CATALOG_COMPONENT_CATEGORIES}, because a component that renders the
 * operator's own HTML has no generic specimen to draw. That is what makes it
 * the right subject here: the registry KNOWS this name and still serves no
 * detail for it, so the 404 below distinguishes "withheld" from "served"
 * rather than restating the `buton` typo one line above.
 */
const UNPUBLISHED_TYPE = 'customHTML'

/** The accent the operator declares, so the `app` provenance layer is unmistakably theirs. */
const OPERATOR_BUTTON_CLASS = 'rounded-none'

/** An app whose operator has restyled exactly one engine type. */
const buildStyledApp = () => ({
  name: 'design-system-schema-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    components: { button: { parts: { root: OPERATOR_BUTTON_CLASS } } },
  },
})

/** An app declaring nothing about design — the common case. */
const buildBareApp = () => ({
  name: 'design-system-schema-bare-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

/**
 * An app writing `button` on TWO routes and `badge` on one.
 *
 * The counts `-014` asserts are a function of THIS config, so the fixture has to
 * make them discriminate: two different figures and a type nobody writes, or a
 * projection returning a constant would pass.
 */
const buildUsageApp = () => ({
  name: 'design-system-schema-usage-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Landing' },
      components: [
        { type: 'button', content: 'Start' },
        { type: 'badge', content: 'New' },
      ],
    },
    {
      name: 'pricing',
      path: '/pricing',
      meta: { lang: 'en-US', title: 'Pricing', description: 'Plans' },
      components: [{ type: 'button', content: 'Buy' }],
    },
  ],
})

/** One type's purpose line, out of a catalogue listing. */
const purposeOf = (
  rows: readonly { readonly type: string; readonly purpose: string }[],
  type: string
): string | undefined => rows.find((row) => row.type === type)?.purpose

test.describe('US-ADMIN-DESIGN-SYSTEM-SCHEMA-ENDPOINTS: the console reads the schema over the wire', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-001: should list every catalogued component type in the shared rows envelope',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app that declares nothing about design —
      // the catalogue describes what the ENGINE can draw, so it must not depend
      // on the operator having configured anything.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue is fetched
      const response = await page.request.get(LIST_PATH)

      // THEN: It answers 200 JSON
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/json')

      // AND: The envelope is `{ items, total }` — the shape `dataSource.system`
      // binds with no extra declaration, since `rowsKey` already defaults to
      // `items`. A bespoke key here would make every console page carry a
      // `rowsKey` line to say the same thing.
      const body = (await response.json()) as { items?: unknown; total?: unknown }
      expect(Array.isArray(body.items)).toBe(true)

      // AND: It carries the WHOLE catalogue, derived from the domain rather
      // than pinned to a number
      const items = body.items as readonly { type: string; category: string }[]
      expect(items.map((item) => item.type).toSorted()).toEqual([...EXPECTED_TYPES].toSorted())
      expect(body.total).toBe(EXPECTED_TYPES.length)

      // AND: Every published category is represented — the kit index groups by
      // category, so a category that listed nothing would render an empty
      // heading
      expect(new Set(items.map((item) => item.category)).size).toBe(
        CATALOG_COMPONENT_CATEGORIES.length
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-002: should list a refused type WITH its own reason rather than hiding it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue is fetched
      const body = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; excludedReason?: string; href?: string }[]
      }

      // THEN: The refused type is PRESENT, carrying the reason it is not drawn.
      // Its absence would read as "this type does not exist", which is false.
      const refused = body.items.find((item) => item.type === REFUSED_TYPE)
      expect(refused).toBeDefined()
      expect(refused?.excludedReason).toBe(EXCLUDED_TYPES[REFUSED_TYPE])

      // AND: A drawn type carries no reason at all — the field is the row's
      // only signal, so it must not be present-and-empty on a type that is fine
      const drawn = body.items.find((item) => item.type === 'button')
      expect(drawn).toBeDefined()
      expect(drawn?.excludedReason).toBeUndefined()

      // AND: No row carries a link. The engine's catalogue is documented by `sovrium
      // docs`, and there is no per-type page under `/design-system/ui-kit/<type>` for a
      // row to lead to.
      for (const item of body.items) {
        expect(item.href ?? '', `${item.type} links into the retired kit`).not.toContain('/ui-kit/')
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-003: should read one type’s fields out of its schema, variant axis lifted out',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The detail of `button` is fetched — the type that carries the
      // clearest variant axis in the catalogue
      const response = await page.request.get(detailPath('button'))
      expect(response.status()).toBe(200)

      const detail = (await response.json()) as {
        type: string
        category: string
        own: readonly {
          name: string
          accepts: string
          members?: readonly string[]
          defaultValue?: string
          hasDefault: boolean
        }[]
        shared: readonly { name: string }[]
        variant?: { name: string; members?: readonly string[] }
      }

      // THEN: It identifies the type and its category
      expect(detail.type).toBe('button')
      expect(detail.category).toBe('interactive')

      // AND: The variant axis is REPORTED as such, with its members — the one
      // thing an author cannot obtain without opening the schema
      expect(detail.variant).toBeDefined()
      expect(detail.variant?.members?.length ?? 0).toBeGreaterThan(1)

      // AND: It is ALSO still in the props table. The page draws a variants
      // matrix from `variant` and a props table from `own`; a reader scanning
      // the table still needs to see that the property exists.
      expect(detail.own.map((field) => field.name)).toContain(detail.variant?.name)

      // AND: `shared` carries module NAMES, not their fields — the module
      // documents itself once rather than once per catalogued type.
      //
      // ─── AS ROWS --
      //
      // `rowsKey` is a flat `body[key]` lookup that hands a row template a RECORD, and
      // `$record.<field>` names a field of one — so a bare `string[]` expands into rows
      // with no fields at all and every reference in the template resolves to nothing.
      // The names would arrive and be unprintable.
      //
      // Both halves are asserted: a row, and a row carrying ONLY the name.
      expect(detail.shared.length).toBeGreaterThan(0)
      for (const module of detail.shared) {
        expect(typeof module).toBe('object')
        expect(typeof module.name).toBe('string')
        expect(Object.keys(module)).toEqual(['name'])
      }

      // AND — THE DEFAULT COLUMN'S GATE, which is the second half of the same
      // constraint. `defaultValue` is ABSENT where a field declares none, and
      // `visibility.record` carries nine value comparisons and NO presence
      // operator — so a page cannot ask whether the key arrived. `hasDefault`
      // restates the presence as a value it CAN compare, and the two must agree
      // on every field or the Default cell prints the wrong branch.
      expect(detail.own.length).toBeGreaterThan(0)
      for (const field of detail.own) {
        expect(typeof field.hasDefault).toBe('boolean')
        expect(field.hasDefault).toBe(field.defaultValue !== undefined)
      }

      // AND: The gate DISCRIMINATES somewhere in the catalogue. Every field on
      // `button` is optional with no decoding default, so this file would pass
      // a `hasDefault` hard-wired to `false`. `code-element.copy` is the single
      // field in the whole catalogue that declares one, which makes it the only
      // available positive control — and without it the assertion above is
      // satisfied by a constant.
      const copyResponse = await page.request.get(detailPath('code'))
      expect(copyResponse.status()).toBe(200)
      const copyDetail = (await copyResponse.json()) as {
        own: readonly { name: string; defaultValue?: string; hasDefault: boolean }[]
      }
      const copy = copyDetail.own.find((field) => field.name === 'copy')
      expect(copy, '`code.copy` is the catalogue’s only declared default').toBeDefined()
      expect(copy?.hasDefault).toBe(true)
      expect(copy?.defaultValue).toBe('true')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-011: should publish the STATE vocabulary of a type’s category, each state naming its source',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const statesOf = async (type: string) => {
        const response = await page.request.get(detailPath(type))
        expect(response.status()).toBe(200)
        return ((await response.json()) as { states: readonly { state: string; source: string }[] })
          .states
      }

      // WHEN: The detail of an interactive type is fetched
      const interactive = await statesOf('button')

      // THEN: It names the states that type can be shown in. A config-expressed row
      // template cannot import a console module to ask.
      expect(interactive.map((entry) => entry.state)).toContain('hover')
      expect(interactive.map((entry) => entry.state)).toContain('disabled')

      // AND: Each state says where its drawing comes from. `:hover` cannot be
      // forced from markup, so its row is a DEPICTION; `disabled` is a real
      // attribute the renderer reads, so that row IS the element in that state.
      // A page that could not tell them apart would present a drawing with the
      // authority of a rendering.
      expect(interactive.find((entry) => entry.state === 'hover')?.source).toBe('depicted')
      expect(interactive.find((entry) => entry.state === 'disabled')?.source).toBe('rendered')

      // AND: A category that draws no states answers EMPTY rather than omitting
      // the key. Ten of the twelve categories are in that state, so absence
      // would be the common case and a reader could not tell it from "the
      // endpoint does not publish this".
      expect(await statesOf('container')).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-012: should publish the variant and size axes FLAT, and their widths on the list row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      type Axis = readonly { value: string; field: string }[]
      const detailOf = async (type: string) =>
        (await (await page.request.get(detailPath(type))).json()) as {
          variants: Axis
          sizes: Axis
          variant?: { name: string; members?: readonly string[] }
        }

      // WHEN: The detail of the type with the clearest variant axis is fetched
      const button = await detailOf('button')

      // THEN: The axis is a FLAT array of rows. `rowsKey` is a flat
      // `body[key]` lookup and `$record.<field>` admits no dots, so the members
      // nested under `variant.members` are unreachable from a config page —
      // which is exactly what a variant matrix and a sizes row are made of.
      expect(button.variants.length).toBeGreaterThan(1)
      expect(button.variants.map((row) => row.value)).toContain('destructive')
      expect(button.sizes.length).toBeGreaterThan(1)

      // AND: Each row names the FIELD it is written on. The introspector LIFTS
      // whichever field carries a closed union, so a page that assumed
      // `variant` would print the wrong config for a type spelling it
      // otherwise.
      expect(button.variants.every((row) => row.field === button.variant?.name)).toBe(true)

      // AND: The nested form is beside it — the props table needs to show the property
      // exists.
      expect(button.variant?.members).toEqual(button.variants.map((row) => row.value))

      // AND: A type with no axis answers EMPTY, never absent. `container` has
      // no variants; `qr-code`'s `size` is a NUMBER, and publishing that as an
      // axis would put a sizes row on a card with no sizes to show.
      expect((await detailOf('container')).variants).toEqual([])
      expect((await detailOf('qr-code')).sizes).toEqual([])

      // WHEN: The LIST is fetched
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly {
          type: string
          variantCount: number
          sizeCount: number
          stateCount: number
        }[]
      }

      // THEN: Every row carries the three widths, so a card can say "only the
      // axes this type actually has" without opening its detail page
      const buttonRow = list.items.find((row) => row.type === 'button')
      expect(buttonRow?.variantCount).toBe(button.variants.length)
      expect(buttonRow?.sizeCount).toBe(button.sizes.length)
      expect(buttonRow?.stateCount).toBeGreaterThan(0)

      // AND: Most rows carry zero of each — the counts discriminate, which is
      // the whole point of putting them on the card. Without this half the
      // assertions above pass against a projection that claimed an axis for
      // every type.
      expect(list.items.filter((row) => row.variantCount > 0).length).toBeLessThan(
        list.items.length / 2
      )
      expect(list.items.filter((row) => row.stateCount === 0).length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-013: should tell a card whether to carry a canvas, and what to stamp in its place',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue is listed
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly {
          type: string
          drawable: boolean
          specimenState: string
          refusalReason?: string
        }[]
      }

      // THEN: Every row says both — the GATE a `visibility.record` reads, and
      // the LITERAL the wrapper stamps into `data-design-specimen-state`.
      // Deriving either from the other needs an `if` no config page has.
      const drawn = list.items.filter((row) => row.drawable)
      const refused = list.items.filter((row) => !row.drawable)
      expect(drawn.length).toBeGreaterThan(0)
      expect(refused.length, 'nothing is refused — the gate discriminates nothing').toBeGreaterThan(
        0
      )

      // AND: The two agree, always. A card gating on one and stamping the other
      // would draw a canvas labelled `refused`.
      expect(drawn.every((row) => row.specimenState === 'drawn')).toBe(true)
      expect(refused.every((row) => row.specimenState === 'refused')).toBe(true)

      // AND: A refused row carries the catalogue's own SENTENCE where it has
      // one, which is what the card shows instead of the canvas
      expect(refused.some((row) => (row.refusalReason?.length ?? 0) > 0)).toBe(true)

      // AND: A drawn row carries NO reason. An empty reason under a canvas
      // reads as a rendering failure, so it is absent rather than blank.
      expect(drawn.every((row) => row.refusalReason === undefined)).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-014: should carry the props count for every type and the usage count for this app, on the list row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin over an app writing `button` on two routes and `badge`
      // on one
      await startServerWithSchema(buildUsageApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue list is fetched
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly {
          type: string
          propCount: number
          pageCount: number
          variantCount: number
          stateCount: number
        }[]
      }
      const rowOf = (type: string) => list.items.find((row) => row.type === type)

      // THEN — THE PROPS COUNT ANSWERS FOR EVERY TYPE, and that is the point of
      // it. The three axis counts are zero on many types, so a card built from them
      // alone would carry a blank line under each of those. Every catalogued type has
      // at least one field, its own or from a shared module, which is what makes
      // omitting an absent axis safe.
      expect(list.items.length).toBeGreaterThanOrEqual(80)
      expect(list.items.filter((row) => row.propCount === 0)).toEqual([])

      // AND: it DISCRIMINATES rather than being a constant. `separator` is among
      // the leanest types in the catalogue — its `props` bag, the `classes`
      // every component takes, its `orientation` and its `label`, so exactly
      // 4 — and `table` is among the
      // richest. Without this half, a projection returning the same number for
      // every type passes the assertion above.
      expect(rowOf('separator')?.propCount).toBe(4)
      expect(rowOf('table')?.propCount).toBeGreaterThan(5)

      // AND — THE USAGE COUNT IS A JOIN, and it is this app's own answer.
      // A row template binds ONE rows source, so a card reading the catalogue
      // cannot also read the usage ledger and match by name; the join has to
      // arrive done or the card cannot say `3 pages` at all.
      expect(rowOf('button')?.pageCount).toBe(2)
      expect(rowOf('badge')?.pageCount).toBe(1)

      // AND: a type nobody writes is `0`, never absent — the card is drawn for
      // it either way, and an absent figure would make "unused" and "not a
      // type" the same answer.
      expect(rowOf('qr-code')?.pageCount).toBe(0)

      // AND — IT FOLLOWS THE CONFIG. The same endpoint, a different app, a
      // different answer: this is what separates a real join from a constant
      // baked into the catalogue, which is a BUILD constant everywhere else in
      // this response.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; propCount: number; pageCount: number }[]
      }
      expect(bare.items.find((row) => row.type === 'button')?.pageCount).toBe(0)

      // AND: the props count did NOT move with the app — it is a fact about the
      // schema, and a projection reading it off the config would drift here.
      expect(bare.items.find((row) => row.type === 'separator')?.propCount).toBe(4)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-019: should carry on every list row the one line that says what its type is for',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin over an app declaring nothing about design — a purpose
      // is a fact about the SCHEMA, so it must not vary with the operator's
      // config
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHY THE ROW CARRIES PROSE AT ALL --
      //
      // A meta line of AXIS COUNTS answers "how many shapes does this have", which is
      // not the question an author opens a catalogue with, and reads zero on many types
      // (`-014`).
      //
      // A sentence is the only thing that answers "when would I reach for this rather
      // than the one below it", and no config page could compose one per type — which
      // is the same reason `refusalReason` crosses the wire beside its machine value.

      // WHEN: The catalogue list is fetched
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; purpose: string }[]
      }

      // THEN — THE SWEEP IS OVER A REAL POPULATION, which is what stops every
      // clause below passing over an empty list
      expect(list.items.length).toBeGreaterThanOrEqual(80)

      // AND: EVERY row carries one. This is the half the axis counts could not
      // do, so an implementation that publishes the field only where it is
      // convenient leaves a blank strip.
      const missing = list.items.filter((row) => (row.purpose ?? '').trim() === '')
      expect(missing.map((row) => row.type)).toEqual([])

      // AND: it is a SENTENCE, not a label and not the type name again. Both
      // degenerate builds satisfy "not empty" and teach a reader nothing.
      const thin = list.items.filter(
        (row) =>
          row.purpose.length < 24 ||
          row.purpose.replace(/\W+/g, '').toLowerCase() ===
            row.type.replace(/\W+/g, '').toLowerCase()
      )
      expect(thin.map((row) => row.type)).toEqual([])

      // AND — THEY ARE NOT ONE SENTENCE REPEATED, which is the clause a
      // presence check cannot make: a generic "A component of the kit." on every row
      // passes everything above.
      const lines = list.items.map((row) => row.purpose)
      expect(lines.length - new Set(lines).size).toBe(0)

      // AND: it is a BUILD fact, not an app fact. The same endpoint over an app
      // that writes components everywhere answers the same lines — a projection
      // reading anything off the config would drift here, exactly as `-014`'s
      // `propCount` control proves for the props count.
      await startServerWithSchema(buildUsageApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const second = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; purpose: string }[]
      }
      expect(purposeOf(second.items, 'button')).toBe(purposeOf(list.items, 'button'))

      // AND: a REFUSED type carries one too. `form` is not drawn, and the line
      // saying what it is for is the whole of what its card can teach.
      expect((purposeOf(list.items, 'form') ?? '').length).toBeGreaterThan(24)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-015: should carry on the detail everything a one-page type template cannot compute — the gates, this app’s usage, the siblings and the snippet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Detail = {
        type: string
        variants: readonly unknown[]
        sizes: readonly unknown[]
        states: readonly unknown[]
        variantCount: number
        sizeCount: number
        stateCount: number
        pageCount: number
        routes: readonly { route: string }[]
        siblings: readonly { type: string }[]
        snippet?: string
        drawnProps?: string
        drawable: boolean
        hasVariantsOrStates: boolean
        refusalState?: string
      }
      const detailOf = async (type: string) =>
        (await (await page.request.get(`${LIST_PATH}/${type}`)).json()) as Detail

      // GIVEN: An admin over an app writing `button` on two routes and `badge`
      // on one
      await startServerWithSchema(buildUsageApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The detail of a rich type is read
      const button = await detailOf('button')

      // THEN — THE COUNTS ARE THE GATES, and they are not the arrays restated
      // for convenience. `visibility.record` compares a field against a SCALAR
      // and has neither a length nor a presence operator, so `variants.length`
      // is unreachable from a page where `variantCount gt 0` is not — and the
      // criterion the type page must satisfy is `toHaveCount(0)` for a type with
      // no variant union, so the section must be ABSENT rather than empty.
      expect(button.variantCount).toBe(button.variants.length)
      expect(button.sizeCount).toBe(button.sizes.length)
      expect(button.stateCount).toBe(button.states.length)
      expect(button.variantCount).toBeGreaterThan(0)

      // AND — THE ONE GATE THAT IS A DISJUNCTION, which no count above can be.
      //
      // Variants and states share ONE section: a variant matrix draws its
      // states as columns, and a type with no variant union draws them as a row
      // instead — two shapes of one exhibit, under one heading, reached by one
      // rail entry. So the section exists when EITHER count is non-zero, and
      // `visibility.record` ANDs its operators over a SINGLE field. There is no
      // `or`, so the disjunction is resolved here or nowhere.
      //
      // The four shapes below are the whole population: both axes, variants only,
      // states only, neither. Each is asserted because each is a way for a one-field
      // gate to be wrong: `variantCount gt 0` alone silently drops the states-only
      // types, and `stateCount gt 0` alone the variants-only ones.
      expect(button.hasVariantsOrStates).toBe(true) // 7 variants, 4 states
      const variantsOnly = await detailOf('image')
      expect(variantsOnly.variantCount).toBeGreaterThan(0)
      expect(variantsOnly.stateCount).toBe(0)
      expect(variantsOnly.hasVariantsOrStates).toBe(true)
      const statesOnly = await detailOf('input')
      expect(statesOnly.variantCount).toBe(0)
      expect(statesOnly.stateCount).toBeGreaterThan(0)
      expect(statesOnly.hasVariantsOrStates).toBe(true)
      const neither = await detailOf('separator')
      expect(neither.variantCount).toBe(0)
      expect(neither.stateCount).toBe(0)
      // The FALSE case, and the reason this is a gate rather than a decoration:
      // most types answer here, and each of their pages must omit the section entirely
      // rather than head an empty one.
      expect(neither.hasVariantsOrStates).toBe(false)

      // AND: they DISCRIMINATE. Without this half every assertion above passes
      // against a projection that returns the array length of whatever it was
      // handed, including a constant.
      const text = await detailOf('text')
      expect(text.variantCount).toBe(0)
      expect(text.variants).toEqual([])
      const separator = await detailOf('separator')
      expect(separator.stateCount).toBe(0)

      // AND — THIS APP'S OWN USAGE, as ROWS. A bare `string[]` yields rows that
      // are strings, and `$record.<name>` can name a field of a record but not a
      // string, so the routes would arrive unprintable. `variants` and `sizes` are rows
      // for the same reason.
      expect(button.routes.map((row) => row.route).toSorted()).toEqual(['/', '/pricing'])
      expect(button.pageCount).toBe(2)

      // AND: a type nobody writes carries an EMPTY list and a zero, never an
      // absence — the count is what gates the honest empty state, because an
      // empty list and a read that failed look identical to a page.
      const unused = await detailOf('qr-code')
      expect(unused.routes).toEqual([])
      expect(unused.pageCount).toBe(0)

      // AND — THE SIBLINGS EXCLUDE THE TYPE ITSELF, which is the one filter a
      // page cannot apply: `visibility.record` compares a row field against a
      // literal, and the literal here is the page's own route parameter.
      expect(button.siblings.map((row) => row.type)).not.toContain('button')
      expect(button.siblings.length).toBeGreaterThan(0)
      // A sibling carries no link: there is no kit page for it to lead to.
      expect(button.siblings.every((row) => !Object.hasOwn(row, 'href'))).toBe(true)

      // AND: every sibling is in the SAME category — the relation the section
      // claims — checked against the sibling's own detail rather than against
      // this response's word for it.
      const first = button.siblings[0]?.type ?? ''
      expect((await detailOf(first)).siblings.map((row) => row.type)).toContain('button')

      // AND — THE SNIPPET IS THE DRAWN SPECIMEN SERIALISED, admitted under
      // DEC-117 as a mechanical serialization: a config page has no string
      // operations with which to walk a component tree at all.
      expect(button.snippet).toContain('type: button')

      // AND: it is ABSENT for a type nothing draws. Config that produces nothing,
      // offered for copying, is worse than no config block.
      const refused = await detailOf('dialog')
      expect(refused.drawable).toBe(false)
      expect(refused.snippet).toBeUndefined()

      // AND — THE MACHINE-READABLE HALF OF THE SNIPPET, absent on the same
      // terms and present on the same terms.
      //
      // `snippet` is what a reader copies; `drawnProps` is what a checker
      // compares it against. Both are projections of ONE object — the
      // specimen's own component definition — which is the entire anti-drift
      // guarantee: a config block written by hand beside a specimen drifts
      // SILENTLY, because nothing renders it and so nothing disagrees when the
      // props change.
      //
      // A config page cannot produce this half: it would have to walk a
      // component tree and serialise it, and a config page has no string
      // operations at all. So the projection arrives as a field.
      expect(refused.drawnProps).toBeUndefined()
      expect(button.drawnProps).toBeDefined()
      const drawn = JSON.parse(button.drawnProps ?? '{}') as Record<string, unknown>
      expect(Object.keys(drawn).length).toBeGreaterThan(0)

      // AND: the two agree, prop for prop. This is the pairing itself, asserted
      // on the wire rather than on the page — every prop the specimen was drawn
      // with appears in the config offered for copying.
      for (const [key, value] of Object.entries(drawn)) {
        expect(button.snippet, `prop '${key}' was drawn but is not in the snippet`).toContain(key)
        expect(button.snippet).toContain(String(value))
      }

      // AND: that refusal carries the catalogue's own machine value, which is
      // what a card and a page stamp — `drawn | refused` is the binary and has
      // no room for the reason.
      //
      // `record-field` is the discriminator: `needs-data-source` is a genuinely
      // different reason from the overlay's, so the pair still proves the field varies
      // rather than being one constant for everything refused.
      expect(refused.refusalState).toBe('not-previewable')
      expect((await detailOf('record-field')).refusalState).toBe('needs-data-source')
      expect(button.refusalState).toBeUndefined()

      // AND — THE USAGE HALF FOLLOWS THE CONFIG while the schema half does not.
      // Same endpoint, a different app: this is what separates a real join from
      // a constant baked into a catalogue that is a BUILD constant everywhere
      // else in this response.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = await detailOf('button')
      expect(bare.pageCount).toBe(0)
      expect(bare.routes).toEqual([])
      expect(bare.variantCount).toBe(button.variantCount)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-016: should carry the refusal REASON as a machine value on every listed type that has one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin over an app that declares nothing about design — the
      // catalogue is a build constant and must not depend on the operator
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue list is fetched
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly {
          type: string
          drawable: boolean
          specimenState: string
          refusalState?: string
          refusalReason?: string
        }[]
      }
      const rowOf = (type: string) => list.items.find((row) => row.type === type)

      // THEN: The three refusal vocabularies are all published, because a card
      // needs all three and can derive none of them from the others. `drawable`
      // is the BOOLEAN a `visibility.record` gate reads; `specimenState` is the
      // `drawn | refused` binary; `refusalState` is the REASON as the value the
      // card stamps into `data-design-specimen-state`, which the binary has no
      // room for.
      expect(rowOf('dialog')?.drawable).toBe(false)
      expect(rowOf('dialog')?.specimenState).toBe('refused')
      expect(rowOf('dialog')?.refusalState).toBe('not-previewable')

      // AND: it DISCRIMINATES across the vocabulary rather than being one
      // constant for everything refused — a projection collapsing the reasons
      // would pass a single-value assertion.
      //
      // TWO values, not three. `no-renderer` is the third published literal and
      // it has ZERO members in the shipped catalogue. That is the state's HEALTHY value
      // — it names a DEFECT, a type the schema accepts with no renderer behind it — so
      // the literal stays in the vocabulary and this clause samples the two that are
      // occupied. `ADMIN-DESIGN-SYSTEM-028` guarantees a member of the empty class
      // cannot appear unnoticed.
      expect(rowOf('record-field')?.refusalState).toBe('needs-data-source')
      expect(
        new Set(list.items.map((row) => row.refusalState).filter((state) => state !== undefined))
          .size,
        'every refused type reports the same reason — the field has collapsed'
      ).toBeGreaterThan(1)

      // AND: a DRAWN type carries none — absent, not an empty string, which a
      // card would stamp as a real-looking state.
      expect(rowOf('button')?.drawable).toBe(true)
      expect(rowOf('button')).not.toHaveProperty('refusalState')

      // AND: the state travels WITH the sentence. Both are read off the same
      // record, so a card that has a state to stamp always has a reason to print
      // beside it — the pairing is what stops a card rendering a bare machine
      // value where a reader expects an explanation.
      const stated = list.items.filter((row) => row.refusalState !== undefined)
      expect(stated.length).toBeGreaterThan(5)
      expect(stated.filter((row) => row.refusalReason === undefined)).toEqual([])

      // AND: every stated row is a refused one — a drawn type with a refusal
      // state would be the two halves disagreeing.
      expect(stated.filter((row) => row.drawable)).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-017: should list every FIELD type in the rows envelope, with the category boundary a form needs to head each group',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin over an app that declares ONE table with one field —
      // deliberately not the six-field fixture, because the whole claim of this
      // read is that it does not depend on the operator's tables
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The field catalogue is read
      const response = await page.request.get(FIELD_TYPES_PATH)
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        items: readonly {
          type: string
          category: string
          categoryTitle: string
          firstInCategory: boolean
        }[]
        total: number
      }

      // THEN: The shared rows envelope, so a page binds it through
      // `dataSource.system` with no extra declaration — `rowsKey` defaults to
      // `items`.
      expect(body.total).toBe(body.items.length)
      expect(body.items.length).toBeGreaterThan(0)

      // AND: Every row names a type, its category, and that category's heading.
      // The heading rides on EVERY row rather than arriving once, because a row
      // template sees only its own row.
      for (const item of body.items) {
        expect(item.type.length).toBeGreaterThan(0)
        expect(item.category.length).toBeGreaterThan(0)
        expect(item.categoryTitle.length).toBeGreaterThan(0)
      }

      // AND — THE GROUP BOUNDARY, which is the field this read exists for.
      //
      // A composed form is ONE binding drawing every control and heading each
      // category once. A page cannot decide where a group starts: no access to
      // the previous row, no comparison across rows, no arithmetic. So the
      // boundary arrives as a fact, and the heading is a sibling node gated
      // `firstInCategory eq true`.
      //
      // Exactly one `true` per category, and it is the FIRST row of that
      // category in this response — both halves, because a flag on the right
      // number of rows in the wrong places heads the form mid-group.
      const categories = [...new Set(body.items.map((item) => item.category))]
      expect(body.items.filter((item) => item.firstInCategory)).toHaveLength(categories.length)
      for (const category of categories) {
        const rows = body.items.filter((item) => item.category === category)
        expect(rows[0]?.firstInCategory, `${category} does not open its own group`).toBe(true)
        expect(
          rows.slice(1).some((item) => item.firstInCategory),
          `${category} opens a second time mid-group`
        ).toBe(false)
      }

      // AND: The rows are GROUPED — a category's rows are contiguous. Without
      // this the flag could be correct while the form drew one heading and then
      // interleaved nine categories under it.
      const groupBreaks = body.items.reduce(
        (breaks, item, index) =>
          index === 0 || body.items[index - 1]?.category !== item.category ? breaks + 1 : breaks,
        0
      )
      expect(groupBreaks).toBe(categories.length)

      // AND: A category's heading is the SAME on every row of it — a page
      // printing `$record.categoryTitle` on the first row would otherwise head
      // groups inconsistently depending on which row opened them.
      for (const category of categories) {
        const titles = new Set(
          body.items.filter((item) => item.category === category).map((item) => item.categoryTitle)
        )
        expect(titles.size, `${category} carries more than one heading`).toBe(1)
      }

      // AND — IT IS A BUILD CONSTANT, which is the confidentiality bound as
      // much as a caching one. The catalogue describes what a table MAY
      // declare, never what this instance's tables do: it carries no table
      // name, no column name, and no count of anything the operator wrote.
      const serialised = JSON.stringify(body)
      expect(serialised).not.toContain('contacts')
      expect(serialised).not.toContain('_field')

      // AND: A second app answers identically. Same endpoint, a different
      // config — this is what separates a schema projection from a config read,
      // and it is the assertion that would fail first if a join were added.
      await startServerWithSchema(buildUsageApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const second = await (await page.request.get(FIELD_TYPES_PATH)).json()
      expect(second).toEqual(body)
    }
  )

  /**
   * The two facts that turn a list of names into a drawing.
   *
   * ─── WHY THEY CANNOT BE THE PAGE'S JOB ──────────────────────────────────
   *
   * The catalogue's rows have no table and no record behind them, and the
   * console is forbidden to bind one. So a page drawing one control per field type has
   * nothing for any of them to hold, and no way to know which of them an author would
   * never type into. Hand-writing both, for each of them, in a config, is the
   * transcription the catalogue exists to disprove.
   *
   * ─── THE POPULATION IS THE CRITERION ────────────────────────────────────
   *
   * Asserted over EVERY row rather than a sample. A per-family default with one
   * family missed draws a column of blank controls, and a sample of five would
   * miss it — which is the failure mode a derived table has that a hand-written
   * one does not.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-023: should carry a sample value and a read-only flag on every field-type row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin over an app whose own tables say nothing about this —
      // the same bare app `-017` reads, because this is a schema projection
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The field catalogue is read
      const response = await page.request.get(FIELD_TYPES_PATH)
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        items: readonly {
          type: string
          category: string
          sampleValue: string
          readOnly: boolean
        }[]
      }
      expect(body.items.length).toBeGreaterThan(0)

      // THEN: Every row carries a non-empty sample value, as a STRING.
      //
      // A string for every type because its only consumer is a
      // `field-specimen`'s `value`, which is one. The type assertion is not
      // pedantry: a number published for `integer` would bind as `[object
      // Object]` or not at all, and the control would draw empty while the
      // response looked correct.
      for (const item of body.items) {
        expect(typeof item.sampleValue, `${item.type} sample value is not a string`).toBe('string')
        expect(item.sampleValue, `${item.type} has no sample value`).not.toBe('')
      }

      // AND: The values are TYPED to their family, not one word repeated.
      //
      // The positive control on the whole mechanism. One "Sample" per row would satisfy
      // every assertion above and draw a date control empty, an email control invalid
      // and a checkbox unchecked — which is precisely what a per-family table exists to
      // prevent.
      const valueOf = (type: string) => body.items.find((item) => item.type === type)?.sampleValue
      expect(valueOf('email')).toContain('@')
      expect(valueOf('url')).toMatch(/^https?:\/\//)
      expect(valueOf('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(valueOf('checkbox')).toBe('true')
      expect(valueOf('integer')).toMatch(/^-?\d+$/)

      // AND: Read-only is a BOOLEAN on every row, and it discriminates.
      //
      // Both polarities asserted from the population rather than from a list of
      // names: a flag that is true everywhere greys out the whole catalogue,
      // and one that is false everywhere invites an author to type into a
      // formula. Either is satisfied by a constant, and neither is caught by
      // checking the type alone.
      for (const item of body.items) {
        expect(typeof item.readOnly, `${item.type} read-only is not a boolean`).toBe('boolean')
      }
      expect(body.items.some((item) => item.readOnly)).toBe(true)
      expect(body.items.some((item) => !item.readOnly)).toBe(true)

      // AND: It classifies the three families it is made of — a computed type,
      // a platform-stamped one, and an AI one — and leaves a type an author
      // does type into writable.
      //
      // Named exemplars here, one per family, because the derivation is three
      // rules stitched together and a sweep cannot tell which of them broke.
      const readOnlyOf = (type: string) => body.items.find((item) => item.type === type)?.readOnly
      expect(readOnlyOf('formula'), 'a computed type is offered for editing').toBe(true)
      expect(readOnlyOf('created-at'), 'a stamped type is offered for editing').toBe(true)
      expect(readOnlyOf('ai-summary'), 'an AI type is offered for editing').toBe(true)
      expect(readOnlyOf('single-line-text'), 'a plain text field is drawn read-only').toBe(false)

      // AND: Both members are a projection of the schema, not of the config.
      // A second app with different tables answers identically — the assertion
      // that would fail first if either member were ever computed from a row.
      await startServerWithSchema(buildUsageApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const second = (await (await page.request.get(FIELD_TYPES_PATH)).json()) as typeof body
      expect(second.items.map((item) => [item.type, item.sampleValue, item.readOnly])).toEqual(
        body.items.map((item) => [item.type, item.sampleValue, item.readOnly])
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-004: should document a REFUSED type and 404 only a name the catalogue does not publish',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // ─── DEC-121: THE LINE IS CATALOGUED, NOT DRAWABLE --
      //
      // The LISTING publishes every catalogued name with its own refusal sentence, by
      // design — hiding one would read as "this type does not exist", which is false —
      // so the detail of a catalogued type is served, `form` included.
      //
      // The bound is the preview FRAME (ADR-022 A3): nothing may draw. That is
      // `drawable: false`, and it is asserted below.

      // GIVEN: An admin signed in — the most privileged caller, so a 404 below
      // means the resource is not served rather than that the caller was refused
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: a drawn type IS served on this shape of path.
      // Without it, the 404s below pass against a server with no detail route.
      const drawn = await page.request.get(detailPath('button'))
      expect(drawn.status()).toBe(200)
      expect(((await drawn.json()) as { drawable: boolean }).drawable).toBe(true)

      // WHEN: The detail of a type the catalogue refuses to DRAW is requested
      // THEN: 200 — it is a catalogued type, and its fields are as real as any
      //
      // The subject is {@link UNDRAWN_TYPE} and not {@link REFUSED_TYPE}: "named in
      // EXCLUDED_TYPES" and "carries no canvas" are different questions, and this one
      // is about the second.
      const refused = await page.request.get(detailPath(UNDRAWN_TYPE))
      expect(refused.status()).toBe(200)
      const body = (await refused.json()) as {
        drawable: boolean
        refusalReason?: string
        own: readonly unknown[]
      }

      // AND: it says it does not draw, and WHY — the two facts a page needs to
      // carry the sentence where the canvas would be
      expect(body.drawable).toBe(false)
      expect((body.refusalReason ?? '').length).toBeGreaterThan(20)

      // AND — THE HALF THAT KEEPS THIS FROM BEING A 200-SHAPED 404. The refusal
      // is about the frame, not the schema, so the type's own fields are
      // published in full. A `drawable: false` that also emptied `own` would
      // satisfy every assertion above and document nothing.
      expect(body.own.length).toBeGreaterThan(0)

      // WHEN: A name the catalogue does not publish is requested
      // THEN: 404 — and BOTH kinds answer the same way, so a caller cannot
      // separate "typo" from "withheld category"
      expect((await page.request.get(detailPath('buton'))).status()).toBe(404)
      expect((await page.request.get(detailPath(UNPUBLISHED_TYPE))).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-005: should answer the retired class-provenance read with the 404 an unknown path gets, even for an admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin — the most privileged caller, so a 404 here means there is no
      // such route rather than that the caller was refused — on an app whose operator
      // restyled `button`
      await startServerWithSchema(buildStyledApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the schema reads beside it still answer this
      // caller, so the 404 below cannot be a server that mounted nothing
      expect((await page.request.get(LIST_PATH)).status()).toBe(200)
      expect((await page.request.get(detailPath('button'))).status()).toBe(200)

      // WHEN: The provenance read is asked for, with and without its parameters
      const retired = await Promise.all(
        [
          `${PROVENANCE_PATH}?type=button&part=root`,
          `${PROVENANCE_PATH}?type=badge`,
          PROVENANCE_PATH,
        ].map(async (path) => {
          const response = await page.request.get(path)
          return { path, status: response.status(), body: await response.text() }
        })
      )
      const neverExisted = await page.request.get('/api/admin/design-system/no-such-read')

      // THEN: Each is the SAME 404 a path that never existed gets. shadcn/ui is
      // the design system; an app's own customisation stays readable in its
      // `design.components` block.
      expect(neverExisted.status()).toBe(404)
      for (const answer of retired) {
        expect(answer.status, `${answer.path} still answers`).toBe(404)
        expect(answer.body).toBe(await neverExisted.text())
        expect(answer.body).not.toContain(OPERATOR_BUTTON_CLASS)
        expect(answer.body).not.toMatch(/"chain"/)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-006: should publish no class-provenance operation in the API description, while the catalogue operations stay',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin, who may read the published API description
      await startServerWithSchema(buildStyledApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The API description is read
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const paths = Object.keys(
        ((await response.json()) as { readonly paths: Record<string, unknown> }).paths
      )

      // THEN: The catalogue reads are described — the POSITIVE CONTROL, so an
      // empty document cannot satisfy the absence below
      expect(paths).toContain(LIST_PATH)
      expect(paths.some((path) => path.startsWith(`${LIST_PATH}/`))).toBe(true)

      // AND: No operation describes a provenance read. A description that advertised
      // one would hand every generated client a route that 404s.
      expect(paths.filter((path) => path.includes('provenance'))).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-007: should flatten the token document to rows ONLY when asked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildStyledApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The document is fetched WITHOUT the flag
      const plain = await page.request.get(DOCUMENT_PATH)
      expect(plain.status()).toBe(200)
      const plainBody = await plain.text()

      // THEN: It is still the DTCG document, unchanged in kind — a console
      // convenience must never reshape a published standard format
      const document = JSON.parse(plainBody) as Record<string, unknown>
      expect(document['$description']).toBeDefined()
      expect(document['color']).toBeDefined()
      expect(document['$extensions']).toBeDefined()
      expect(document['items']).toBeUndefined()
      expect(document['total']).toBeUndefined()

      // AND: An unrelated query param does not reshape it either — the
      // projection is opt-in by NAME, not by "any query string present"
      expect(await (await page.request.get(`${DOCUMENT_PATH}?unrelated=1`)).text()).toBe(plainBody)

      // WHEN: The flag is passed
      const flat = await page.request.get(`${DOCUMENT_PATH}?flat=1`)
      expect(flat.status()).toBe(200)

      // THEN: The SAME tokens come back as rows, in the shared envelope
      const rows = (await flat.json()) as {
        items: readonly { path: string; value: string; inherited: boolean; overridden: boolean }[]
        total: number
      }
      expect(rows.items.length).toBeGreaterThan(0)
      expect(rows.total).toBe(rows.items.length)

      // AND: Each row is addressed by its dotted path within the document, so
      // the table and the tree describe one thing
      const paths = rows.items.map((row) => row.path)
      expect(paths.some((path) => path.startsWith('color.'))).toBe(true)

      // AND: Inheritance is reported, which is the fact an author cannot learn
      // by reading their own config — and the counter the console's overview
      // page is built from
      expect(rows.items.some((row) => row.inherited)).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-008: should answer anonymous and non-admin callers with 404 on every schema read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: An app with the schema reads mounted behind the admin tier
      await startServerWithSchema(buildStyledApp(), { adminBootstrap: ADMIN })

      const paths = [
        LIST_PATH,
        detailPath('button'),
        // Under `/schema/` but NOT under `/schema/component-types/`, so it
        // inherits neither guard line and needs its own — which is exactly why
        // it is swept here rather than assumed covered.
        FIELD_TYPES_PATH,
        `${DOCUMENT_PATH}?flat=1`,
      ]

      // THE POSITIVE CONTROL FIRST, and it is load-bearing here more than
      // anywhere else in this file: without it every 404 below would pass
      // identically against a server that never mounted these routes at all.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const path of paths) {
        expect((await page.request.get(path)).status()).toBe(200)
      }
      await signOut()

      // WHEN: An anonymous caller requests any of them
      // THEN: 404 — a 401 or 403 would confirm the route exists, which is the
      // enumeration standing rule S1 exists to prevent
      for (const path of paths) {
        expect((await page.request.get(path)).status()).toBe(404)
      }

      // WHEN: A signed-in MEMBER (not admin) requests them
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })

      // THEN: Still 404 — indistinguishable from "no such route"
      for (const path of paths) {
        expect((await page.request.get(path)).status()).toBe(404)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-009: should expose NO write route on any schema read path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in — the most privileged caller, so a 404 here
      // means the route does not exist rather than that the caller was refused
      await startServerWithSchema(buildStyledApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the read works for this caller, so every absence
      // below means "no write route" rather than "no route".
      expect((await page.request.get(LIST_PATH)).status()).toBe(200)

      // WHEN/THEN: No mutating verb is answered on any of them. ADR-022 A2 puts
      // authoring outside the self-hosted product: reading the schema is
      // observability, writing it would make the console a config editor.
      for (const path of [LIST_PATH, detailPath('button'), PROVENANCE_PATH]) {
        // 403 OK: any non-2xx would do here — the claim is that nothing is
        // WRITTEN, and a rejected write is a write that did not happen.
        expect((await page.request.post(path, { data: {} })).status()).toBeGreaterThanOrEqual(400)
        expect((await page.request.put(path, { data: {} })).status()).toBeGreaterThanOrEqual(400)
        expect((await page.request.delete(path)).status()).toBeGreaterThanOrEqual(400)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-010: should feed a console page through `dataSource.system` with no extra declaration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose own page binds the catalogue endpoint the way a
      // console page does — endpoint only, letting `rowsKey` default.
      //
      // THIS IS THE ASSERTION THE ENVELOPE CHOICE EXISTS FOR. `-001` proves the
      // response has the right SHAPE; this proves the shape is the one the
      // component layer actually binds.
      await startServerWithSchema(
        {
          ...buildBareApp(),
          pages: [
            {
              name: 'Kit',
              path: '/kit',
              meta: { lang: 'en-US', title: 'Kit', description: 'Component types' },
              components: [
                {
                  type: 'table',
                  dataSource: { system: { endpoint: LIST_PATH, totalKey: 'total' } },
                  columns: [
                    { field: 'type', label: 'Type' },
                    { field: 'category', label: 'Category' },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The rows arrive and render — `button` is drawn from the endpoint
      await expect(page.getByRole('cell', { name: 'button', exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-018: should publish the variants × states matrix as FLAT cells, each naming both axes and one run marked as the state exhibit, empty when either axis is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Detail = {
        variants: readonly { value: string }[]
        states: readonly { state: string; source: string }[]
        cells: readonly { variant: string; state: string; source: string; exhibit: boolean }[]
        variantCount: number
        stateCount: number
      }
      const detailOf = async (type: string) =>
        (await (await page.request.get(detailPath(type))).json()) as Detail

      // GIVEN: An admin over an app that declares nothing about design — the
      // matrix is a property of the SCHEMA, not of the operator's config.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The detail of a type carrying BOTH axes is read
      const button = await detailOf('button')

      // THEN — EVERY CELL NAMES BOTH AXES, which is the entire reason the field
      // exists. The matrix cell a type page must address is
      // `design-system-specimen-<type>-<variant>-<state>`, composed from the
      // variant AND the state — and no nesting of `variants` inside `states`
      // can produce a row that carries both.
      //
      // `APP-PAGES-SYSTEM-ROWS-TEMPLATE-007` says the inner record REPLACES the outer
      // inside an inner template rather than merging with it, so a cell beneath a
      // nested binding can name one axis or the other and never both.
      expect(button.cells.length).toBeGreaterThan(0)
      for (const cell of button.cells) {
        expect(button.variants.map((entry) => entry.value)).toContain(cell.variant)
        expect(button.states.map((entry) => entry.state)).toContain(cell.state)
      }

      // AND: it is the FULL product, not a sample of it — and it agrees with the
      // two counts published beside it, which is the invariant that would break
      // first if the cells were ever computed from a second read of the axes
      // rather than from the arrays this same response publishes.
      expect(button.cells).toHaveLength(button.variantCount * button.stateCount)
      expect(new Set(button.cells.map((cell) => `${cell.variant}/${cell.state}`)).size).toBe(
        button.cells.length
      )

      // AND — THE ORDER IS VARIANTS OUTER, STATES INNER. It is contract and not
      // an accident of iteration: it is the drawn matrix's own layout, one row
      // per variant with the states as its columns, so a page rendering these
      // rows as received reproduces that layout without declaring a sort it has
      // no operator for.
      const firstVariant = button.variants[0]?.value ?? ''
      expect(firstVariant).not.toBe('')
      const firstRun = button.cells.slice(0, button.stateCount)
      expect(firstRun.map((cell) => cell.state)).toEqual(button.states.map((entry) => entry.state))
      expect(firstRun.every((cell) => cell.variant === firstVariant)).toBe(true)

      // AND — THE STATE SOURCE RIDES ON THE CELL, not only on `states`. A page
      // renders CELLS and cannot join two arrays, so without this a matrix
      // would present a depicted `hover` exactly as it presents a rendered
      // `disabled` — claiming the renderer produced a state it never saw.
      for (const cell of button.cells) {
        expect(button.states.find((entry) => entry.state === cell.state)?.source).toBe(cell.source)
      }
      expect(new Set(button.cells.map((cell) => cell.source))).toEqual(
        new Set(button.states.map((entry) => entry.source))
      )

      // AND — ONE RUN IS THE STATE EXHIBIT, and it is the FIRST variant's.
      //
      // `data-design-state` answers "which states does this type have", and
      // `ADMIN-DESIGN-SYSTEM-098` pins each answer at `toHaveCount(1)`. A page
      // stamping every cell reports `button`'s four states seven times each,
      // and a page cannot select the first row for itself: `visibility.record`
      // compares one named field against a literal, with nothing positional,
      // and the row-expansion runtime injects no implicit index. So the flag has
      // to arrive on the row, exactly as `source` does.
      //
      // Asserted PER STATE rather than as a total, because a total is satisfied
      // by a projection marking two cells of one state and none of another.
      for (const { state } of button.states) {
        expect(
          button.cells.filter((cell) => cell.exhibit && cell.state === state),
          `state '${state}' is exhibited by other than exactly one cell`
        ).toHaveLength(1)
      }

      // AND: The exhibit is one WHOLE run, and it is the run of `variants[0]` —
      // the same row the drawn matrix marks. Read against the published axis
      // rather than against the word `default`: every catalogued type carrying
      // both axes may spell its first variant `default`, so a reading end gating on
      // that word would mark nothing at all for a type that spells its first variant
      // otherwise.
      expect(
        new Set(button.cells.filter((cell) => cell.exhibit).map((cell) => cell.variant))
      ).toEqual(new Set([firstVariant]))
      expect(button.cells.filter((cell) => cell.exhibit)).toHaveLength(button.stateCount)

      // AND: every other run is NOT the exhibit — the half that stops all of the
      // above passing against a projection that marked every cell `true`
      expect(
        button.cells.filter((cell) => cell.variant !== firstVariant).some((cell) => cell.exhibit),
        'a cell outside the first variant’s run claims to be the exhibit'
      ).toBe(false)

      // AND — EMPTY WHEN EITHER AXIS IS EMPTY, asserted on BOTH halves. A
      // variants-only type is the one that discriminates: the DRAWING side
      // substitutes a synthetic `default` column for it so that something is
      // drawn, and publishing that substitution would put a state on the wire
      // its category does not have.
      const variantsOnly = await detailOf('image')
      expect(variantsOnly.variantCount).toBeGreaterThan(0)
      expect(variantsOnly.stateCount).toBe(0)
      expect(variantsOnly.cells).toEqual([])

      const statesOnly = await detailOf('input')
      expect(statesOnly.variantCount).toBe(0)
      expect(statesOnly.stateCount).toBeGreaterThan(0)
      expect(statesOnly.cells).toEqual([])

      // AND: the common case — neither axis, so no matrix. EMPTY and never absent,
      // because a page cannot tell "this type has no matrix" from "the matrix did not
      // arrive" and would head an empty section for both.
      const neither = await detailOf('separator')
      expect(neither.cells).toEqual([])

      // AND — THE CELLS DISCRIMINATE BETWEEN TYPES. Without this half every
      // assertion above passes against a projection returning one constant
      // matrix for the whole catalogue: `button` and `progress` both carry two
      // axes, and they are not the same two — seven variants by four states
      // against three by two.
      //
      // `alert` could not stand here: `-027` requires it to publish no strip, so its
      // matrix is empty. `progress` holds both axes, and its first variant is `bar`
      // rather than `default`, which the exhibit clause below turns on.
      const progress = await detailOf('progress')
      expect(progress.cells.length).toBeGreaterThan(0)
      expect(progress.cells.map((cell) => cell.variant)).not.toEqual(
        button.cells.map((cell) => cell.variant)
      )
      // Including the exhibit: it is that type's OWN first variant, so a
      // projection marking a variant name it learned from `button` fails here
      const progressExhibit = progress.variants[0]?.value ?? ''
      expect(progressExhibit).not.toBe(firstVariant)
      expect(
        new Set(progress.cells.filter((cell) => cell.exhibit).map((cell) => cell.variant))
      ).toEqual(new Set([progressExhibit]))
    }
  )

  /**
   * The per-category count, in the shape a badge can read.
   *
   * The console's navigation column draws twelve disclosure rows, one per category,
   * each carrying the size of what it is about to open. The count is derived live and
   * never authored, because the catalogue moves.
   *
   * `SidebarBadgeSource` is `{ endpoint, valuePath }` and `valuePath` is a DOT PATH
   * into the response envelope. The per-category figures in `categories: [{ slug,
   * title, count }]` are an ARRAY, which a dot path cannot index by slug.
   *
   * `categoryCounts` is the second SHAPE of the same figure, as `usageRowSchema`
   * publishes `routes` as a bare `string[]` for a caller AND `routeRows` for a config
   * page: one derivation (`componentTypeCategories`), two shapes, so the two can never
   * disagree.
   *
   * `?category=` narrowing `total` would be worse: twelve badges would mean twelve full
   * catalogue reads, each writing its own audit row.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-020: should publish the per-category counts under a dot path a sidebar badge can address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app declaring nothing about design — the
      // catalogue is the engine's, so the counts must not depend on config
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue is fetched
      const body = (await (await page.request.get(LIST_PATH)).json()) as {
        readonly total: number
        readonly categories: readonly { slug: string; title: string; count: number }[]
        readonly categoryCounts?: Readonly<Record<string, number>>
      }

      // THEN: The counts are published keyed by slug, as an OBJECT.
      expect(
        body.categoryCounts,
        'the response publishes no `categoryCounts`, so no badge can address a category'
      ).toBeDefined()
      expect(Array.isArray(body.categoryCounts)).toBe(false)

      // AND: Every category the response lists has an entry, so no row in the
      // nav column is left without a count while its neighbours have one
      for (const category of body.categories) {
        expect(body.categoryCounts?.[category.slug], `no count for '${category.slug}'`).toBe(
          category.count
        )
      }
      expect(Object.keys(body.categoryCounts ?? {}).toSorted()).toEqual(
        body.categories.map((category) => category.slug).toSorted()
      )

      // AND: The twelve add up to the one. The kit index draws `total` in its
      // header while the column beside it draws the parts, and a reader who
      // adds the parts up must land on the header.
      expect(Object.values(body.categoryCounts ?? {}).reduce((sum, count) => sum + count, 0)).toBe(
        body.total
      )

      // AND — THE MECHANISM, NOT JUST THE SHAPE. A badge resolves its figure by
      // walking a dot path, so the test walks one the same way
      // (`sidebar-badge-island.tsx` splits on `.` and reduces). A slug carrying
      // a dot would silently split into two hops and resolve nothing, which is
      // why the keys are asserted to hold none.
      for (const category of body.categories) {
        expect(category.slug, 'a slug with a dot cannot be reached by a dot path').not.toContain(
          '.'
        )
        const resolved = `categoryCounts.${category.slug}`
          .split('.')
          .reduce<unknown>(
            (node, key) =>
              node !== null && typeof node === 'object'
                ? (node as Record<string, unknown>)[key]
                : undefined,
            body
          )
        expect(
          typeof resolved,
          `valuePath 'categoryCounts.${category.slug}' resolved nothing`
        ).toBe('number')
      }
    }
  )

  /**
   * A type page binds the DETAIL read, so a field published only on the summary is a
   * field the page cannot reach.
   *
   * Each type page opens with the one sentence saying what its type is FOR, so
   * `purpose` is on the detail record as well as on the summary row (`-019` pins it
   * there).
   *
   * The criterion that matters is not that the field exists but that it is the SAME
   * sentence: two endpoints entitled to describe one type differently is a drift with
   * no mechanism to catch it, which is why both read `COMPONENT_TYPE_PURPOSES` through
   * one helper.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-021: should publish on the detail record the same purpose line the summary carries',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app declaring nothing about design
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue and one type's detail are both read
      const listed = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; purpose: string }[]
      }
      const detail = (await (await page.request.get(detailPath('select'))).json()) as {
        purpose?: string
      }

      // THEN: The detail carries the line at all
      expect(detail.purpose, 'the detail record publishes no purpose').toBeDefined()
      expect((detail.purpose ?? '').length).toBeGreaterThan(0)

      // AND — THE ANTI-DRIFT CRITERION. It is the SAME sentence the summary
      // publishes, read from the same source rather than written twice.
      expect(detail.purpose).toBe(purposeOf(listed.items, 'select'))

      // AND: it holds for a type in another category, so this is the contract
      // and not one lucky row
      const badgeDetail = (await (await page.request.get(detailPath('badge'))).json()) as {
        purpose?: string
      }
      expect(badgeDetail.purpose).toBe(purposeOf(listed.items, 'badge'))
      expect(badgeDetail.purpose).not.toBe(detail.purpose)
    }
  )

  /**
   * The `Used on` row shows the first six routes and says how many it left behind.
   *
   * The cap is a CHOICE and the remainder is a FACT, and DEC-117 draws the line
   * between them: the console decides how many chips fit on its own page, and
   * the server does the arithmetic config has no operator for. So the cap
   * travels IN as `?routesLimit=` — the API never learns what six means — and
   * `routesMore` comes back.
   *
   * The alternative was a `limit` on the rows binding, which puts the choice in
   * the right place and still cannot produce the label: `pageCount` minus a cap
   * needs subtraction, `$record.` names a field, and there is no arithmetic in a
   * page. A cap without a remainder draws six routes and silently implies there
   * are six.
   *
   * `pageCount` deliberately does NOT move. It is the count of routes in the
   * APP; `routes` is what this response carried. A reader looking at "6" beside
   * a list of six would otherwise have no way to know it was cut.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-022: should cap the route list on request and report how many it left behind',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app writing `button` on EIGHT routes, so a cap of
      // six leaves a remainder that cannot be confused with zero or with one
      await startServerWithSchema(
        {
          name: 'route-cap-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
          pages: Array.from({ length: 8 }, (_, i) => ({
            id: String(i + 1),
            name: `page-${i + 1}`,
            path: i === 0 ? '/' : `/page-${i + 1}`,
            meta: { lang: 'en-US', title: `Page ${i + 1}`, description: 'A page' },
            components: [{ type: 'button' as const, label: 'Go' }],
          })),
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the detail is read with a cap
      const capped = (await (
        await page.request.get(`${detailPath('button')}?routesLimit=6`)
      ).json()) as {
        pageCount: number
        routes: readonly unknown[]
        routesMore?: number
      }

      // THEN: six routes come back
      expect(capped.routes).toHaveLength(6)

      // AND: the remainder is published, because a page cannot subtract
      expect(capped.routesMore, 'no remainder was published').toBe(2)

      // AND — THE FIELD THAT MUST NOT MOVE. `pageCount` is a fact about the
      // APP, not about this response. If a cap changed it, a reader could not
      // tell a capped list of six from an app that really uses six.
      expect(capped.pageCount).toBe(8)

      // WHEN: the same detail is read with no cap
      const full = (await (await page.request.get(detailPath('button'))).json()) as {
        pageCount: number
        routes: readonly unknown[]
        routesMore?: number
      }

      // THEN: everything comes back, and the remainder is ZERO rather than
      // absent — a page gates the overflow label on this number, and an absent
      // field and a remainder of zero draw the same picture while only one of
      // them is testable
      expect(full.routes).toHaveLength(8)
      expect(full.routesMore).toBe(0)
      expect(full.pageCount).toBe(8)
    }
  )

  // ── State vocabulary: per-TYPE resolution, and the two reaches --
  //
  // The members of one category do not share one strip — `table` draws five cells,
  // `chart` two, `form` four, all three in `data` — so no category-keyed table can
  // express it.
  //
  // -024: resolution is per type with the category as FALLBACK, which serves the types
  // that genuinely share one strip: `button` and `button-group` need no row of their
  // own.
  //
  // -025 and -026 are the two reaches beside a recipe's own props. `propsWithRecipe`
  // (`catalog-specimens/index.ts`) merges a recipe's `props` and `style` into the
  // COMPONENT's own props and nothing else — so `empty`, reached by the data source
  // returning no rows, has a reach of its own, and `row selected`, a state of a row
  // INSIDE the component, has a scope.

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-024: should resolve states per TYPE, falling back to the category',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const statesOf = async (type: string): Promise<readonly string[]> => {
        const response = await page.request.get(detailPath(type))
        expect(response.status(), `${type} detail`).toBe(200)
        return ((await response.json()) as { states: readonly { state: string }[] }).states.map(
          (entry) => entry.state
        )
      }

      // WHEN: Two members of the SAME category are read — `chart` and `table` are both
      // `data`
      const chart = await statesOf('chart')
      const table = await statesOf('table')

      // POSITIVE CONTROL — both must publish a non-empty strip before "they
      // differ" means anything. Two empty arrays differ from nothing.
      expect(chart.length, 'chart publishes a strip').toBeGreaterThan(0)
      expect(table.length, 'table publishes a strip').toBeGreaterThan(0)

      // THEN: they publish DIFFERENT strips, which a category-keyed lookup
      // cannot do — this is the whole criterion. The convention draws two cells on
      // `chart` and five on `table`.
      expect(table).not.toEqual(chart)
      expect(table.length).toBeGreaterThan(chart.length)
      expect(table).toContain('empty')
      expect(chart).not.toContain('empty')

      // AND: the category FALLBACK still serves a type with no entry of its own.
      // `button` and `button-group` are both `interactive` and genuinely share
      // one strip; per-type resolution must not orphan the second.
      expect(await statesOf('button-group')).toEqual(await statesOf('button'))

      // AND: a type in no table at all still answers EMPTY rather than omitting
      // the key — the guarantee -011 already pins, restated here because the fallback
      // chain is what could break it.
      expect(await statesOf('container')).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-025: should publish a zero-row data state as rendered, not depicted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the detail of a data view carrying both a zero-row state and a
      // transient one is fetched
      const response = await page.request.get(detailPath('table'))
      expect(response.status()).toBe(200)
      const states = (
        (await response.json()) as {
          states: readonly { state: string; source: string }[]
        }
      ).states
      const sourceOf = (state: string): string | undefined =>
        states.find((entry) => entry.state === state)?.source

      // POSITIVE CONTROL — both states must be published before their sources
      // can be contrasted. An absent state yields `undefined` from both lookups
      // and would make the comparison below vacuously true.
      expect(states.map((entry) => entry.state)).toContain('empty')
      expect(states.map((entry) => entry.state)).toContain('loading')

      // THEN: `empty` is RENDERED. It is reached by the data source returning no
      // rows — the console already does exactly this for real, with
      // `query: { rows: '0' }` on the specimen endpoint. Filing it as a
      // depiction would publish a drawing with the authority of a rendering,
      // which is the distinction the `source` field exists to keep.
      expect(sourceOf('empty')).toBe('rendered')

      // AND: `loading` stays DEPICTED, and the contrast is the point. A fetch in
      // flight is a transient the console cannot hold still, so its cell is
      // honestly a picture — where `empty` is not.
      expect(sourceOf('loading')).toBe('depicted')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-026: should name the SCOPE a state applies to, so a row state is not read as a component state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the detail of the one type whose strip mixes component-scoped and
      // row-scoped states is fetched
      const response = await page.request.get(detailPath('table'))
      expect(response.status()).toBe(200)
      const states = (
        (await response.json()) as {
          states: readonly { state: string; source: string; scope?: string }[]
        }
      ).states
      const entryOf = (state: string) => states.find((item) => item.state === state)

      // POSITIVE CONTROL — the two states being distinguished must both exist
      expect(entryOf('row selected'), 'row selected is published').toBeDefined()
      expect(entryOf('default'), 'default is published').toBeDefined()

      // THEN: a row-scoped state SAYS SO. A recipe's `props` and `style` are
      // merged into the COMPONENT, so without a scope a consumer reads "a row is
      // selected" as "the table is selected" — and a `style` recipe for it would
      // paint the entire table rather than one row.
      expect(entryOf('row selected')?.scope).toBe('row')

      // AND: a component-scoped state is explicitly `component` rather than
      // absent. Most published states are component-scoped, so absence would be
      // the common case and a reader could not tell it from "this endpoint does
      // not publish a scope at all".
      expect(entryOf('default')?.scope).toBe('component')

      // AND: scope is ORTHOGONAL to source — a row state can be reached for real
      // (selection is a binding) or only depicted (hover is a pointer state).
      // Collapsing the two axes would lose one of them.
      expect(entryOf('row selected')?.source).toBe('rendered')
      expect(entryOf('row hover')?.scope).toBe('row')
      expect(entryOf('row hover')?.source).toBe('depicted')
    }
  )

  // ── The vocabulary at CATALOGUE scale --
  //
  // -027 is the data: every catalogued type publishes the convention's strip. -028 is
  // the claim the data makes about itself: that how each cell is REACHED is published
  // truthfully for every type.

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-027: should publish, for every catalogued type, exactly the strip the console draws — and nothing for the types it draws none on',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app that declares nothing about design.
      // The strip describes what the ENGINE draws, so it cannot depend on the
      // operator having configured a thing.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL, BEFORE ANY READ — the transcription must cover the
      // registry exactly. A table that had quietly dropped a type would make
      // every sweep below pass by not looking at it, which is the failure mode
      // a hand-maintained list beside a growing schema always has.
      expect(
        [...Object.keys(CONVENTION_STRIPS), ...NO_STRIP_TYPES].toSorted(),
        'the convention table and the registry have come apart'
      ).toEqual([...EXPECTED_TYPES].toSorted())

      // AND — the table must be VARIED, or "publishes exactly the convention"
      // would be satisfied by an endpoint that answered one strip to everything.
      expect(
        new Set(Object.values(CONVENTION_STRIPS).map((strip) => strip.join('|'))).size,
        'the convention draws too few distinct strips for the parity below to mean anything'
      ).toBeGreaterThan(10)

      // WHEN: The catalogue is listed — one read that carries a width for every type
      const listed = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; stateCount: number }[]
      }

      // THEN: Every type's published width is the convention's, the ones that draw
      // nothing included. `stateCount` is what a card reads to omit the strip entirely,
      // so a type answering 4 where the convention draws 0 renders a section of
      // invented cells.
      const widthOf = new Map(listed.items.map((item) => [item.type, item.stateCount]))
      for (const type of EXPECTED_TYPES) {
        expect(widthOf.get(type), `${type}: published state count`).toBe(
          (CONVENTION_STRIPS[type] ?? []).length
        )
      }

      // AND: Each type that draws a strip publishes its own cells, IN ORDER. The width
      // above cannot see a strip that carries the right number of the wrong states, and
      // a reader meets these left to right.
      for (const [type, strip] of Object.entries(CONVENTION_STRIPS)) {
        const response = await page.request.get(detailPath(type))
        expect(response.status(), `${type} detail`).toBe(200)
        const { states } = (await response.json()) as {
          states: readonly { state: string }[]
        }
        expect(
          states.map((entry) => entry.state),
          `${type}: published strip`
        ).toEqual(strip)
      }

      // AND — THE PAIR NO CATEGORY-KEYED TABLE CAN PRODUCE. `alert` and `button`
      // are both `interactive`; one draws four cells and the other draws none.
      // A fallback that answered `alert` with its category's strip would publish
      // `hover`, `focus` and `disabled` on a component that has no such states,
      // as `depicted` and `rendered` respectively — with the full authority the
      // `source` field exists to carry.
      const stripOf = async (type: string): Promise<readonly string[]> => {
        const response = await page.request.get(detailPath(type))
        expect(response.status(), `${type} detail`).toBe(200)
        return ((await response.json()) as { states: readonly { state: string }[] }).states.map(
          (entry) => entry.state
        )
      }
      expect(await stripOf('button'), 'the sibling control drew nothing').toHaveLength(4)
      expect(await stripOf('alert')).toEqual([])
      expect(await stripOf('badge')).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-028: should publish the REACH of every cell truthfully across the whole catalogue, never a pointer state as rendered',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Every type that draws a strip is read
      const published: { type: string; state: string; source: string; scope: string }[] = []
      for (const type of Object.keys(CONVENTION_STRIPS)) {
        const response = await page.request.get(detailPath(type))
        expect(response.status(), `${type} detail`).toBe(200)
        const { states } = (await response.json()) as {
          states: readonly { state: string; source: string; scope: string }[]
        }
        for (const entry of states) published.push({ type, ...entry })
      }

      // POSITIVE CONTROL — both halves of each axis must actually occur, or the
      // sweeps below hold for a vocabulary that only ever says one word.
      expect(new Set(published.map((cell) => cell.source)), 'one source is never used').toEqual(
        new Set(['rendered', 'depicted'])
      )
      expect(new Set(published.map((cell) => cell.scope)), 'one scope is never used').toEqual(
        new Set(['component', 'row'])
      )

      // THEN: A state a still specimen can only DRAW says so, everywhere it
      // appears. No type can force `:hover` from markup. Publishing one as `rendered`
      // would tell a reader that a hover cell is as trustworthy as a disabled one.
      //
      // The number of types carrying `hover` is asserted as a FLOOR, because a change
      // that halved the hover population would leave every loop below green over the
      // survivors.
      const hoverTypes = published.filter((cell) => cell.state === 'hover')
      expect(
        new Set(hoverTypes.map((cell) => cell.type)).size,
        'the hover population collapsed, so the reach sweep below holds over a fraction of the catalogue'
      ).toBeGreaterThanOrEqual(36)

      for (const cell of published) {
        expect(cell.source, `${cell.type}/${cell.state}: reach`).toBe(
          DEPICTED_STATES.has(cell.state) ? 'depicted' : 'rendered'
        )
      }

      // AND: Scope is said on every cell, and it is said from the state rather
      // than guessed from the type — `table` is the only type with rows to name,
      // and every other cell in the catalogue is the component's own.
      for (const cell of published) {
        expect(cell.scope, `${cell.type}/${cell.state}: scope`).toBe(
          cell.state.startsWith('row ') ? 'row' : 'component'
        )
      }

      // AND — THE DISCRIMINATING PAIR, inside one strip. `input` draws `hover`
      // and `invalid` side by side: the first cannot be reached from markup and
      // the second is `aria-invalid` on the element itself. A vocabulary that
      // stamped one source per TYPE would have to be wrong about one of them.
      const inputCells = published.filter((cell) => cell.type === 'input')
      expect(inputCells.find((cell) => cell.state === 'hover')?.source).toBe('depicted')
      expect(inputCells.find((cell) => cell.state === 'invalid')?.source).toBe('rendered')
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the four schema reads work together.
// See each @spec above for its full criterion.
//
// ─── THE ORDER IS LOAD-BEARING ──────────────────────────────────────────────
//
// `-008` signs OUT and then signs in as a member, so it runs LAST: every step
// before it needs the admin session, and re-establishing it mid-run would make
// each step depend on the one before rather than on the server.
// ============================================================================

test(
  'ADMIN-DESIGN-SYSTEM-SCHEMA-REGRESSION: an admin can read the catalogue, one type and the flat tokens',
  { tag: ['@regression', '@domain:admin'] },
  async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
    test.setTimeout(60_000)

    await test.step('Setup: an app whose operator has restyled one engine type', async () => {
      // GIVEN: The styled app plus a page binding the catalogue the way a
      // console page does — one server covering every read below
      await startServerWithSchema(
        {
          ...buildStyledApp(),
          pages: [
            {
              name: 'Kit',
              path: '/kit',
              meta: { lang: 'en-US', title: 'Kit', description: 'Component types' },
              components: [
                {
                  type: 'table',
                  dataSource: { system: { endpoint: LIST_PATH, totalKey: 'total' } },
                  columns: [
                    { field: 'type', label: 'Type' },
                    { field: 'category', label: 'Category' },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-001: List the catalogue in the rows envelope', async () => {
      const body = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; category: string }[]
        total: number
      }
      expect(body.items.map((item) => item.type).toSorted()).toEqual([...EXPECTED_TYPES].toSorted())
      expect(body.total).toBe(EXPECTED_TYPES.length)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-019: every row says in one line what its type is for', async () => {
      const body = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; purpose: string }[]
      }
      expect(body.items.filter((item) => (item.purpose ?? '').trim() === '')).toEqual([])
      const lines = body.items.map((item) => item.purpose)
      expect(lines.length - new Set(lines).size).toBe(0)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-002: List a refused type with its own reason', async () => {
      const body = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; excludedReason?: string; href?: string }[]
      }
      expect(body.items.find((item) => item.type === REFUSED_TYPE)?.excludedReason).toBe(
        EXCLUDED_TYPES[REFUSED_TYPE]
      )
      expect(body.items.filter((item) => (item.href ?? '').includes('/ui-kit/'))).toEqual([])
    })

    await test.step("ADMIN-DESIGN-SYSTEM-SCHEMA-003: Read one type's fields and its variant axis", async () => {
      const detail = (await (await page.request.get(detailPath('button'))).json()) as {
        type: string
        shared: readonly { name: string }[]
        own: readonly { defaultValue?: string; hasDefault: boolean }[]
        variant?: { members?: readonly string[] }
      }
      expect(detail.type).toBe('button')
      expect(detail.variant?.members?.length ?? 0).toBeGreaterThan(1)
      expect(detail.shared.length).toBeGreaterThan(0)
      // Rows, so a row template can name a field of one — see `-003` for why.
      expect(detail.shared.every((module) => typeof module.name === 'string')).toBe(true)
      // The presence of `defaultValue`, restated as a value a gate can compare.
      expect(
        detail.own.every((field) => field.hasDefault === (field.defaultValue !== undefined))
      ).toBe(true)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-004: Document a refused type, 404 an unpublished one', async () => {
      const refused = await page.request.get(detailPath(UNDRAWN_TYPE))
      expect(refused.status()).toBe(200)
      const refusedBody = (await refused.json()) as { drawable: boolean; refusalReason?: string }
      expect(refusedBody.drawable).toBe(false)
      expect((refusedBody.refusalReason ?? '').length).toBeGreaterThan(20)
      expect((await page.request.get(detailPath('buton'))).status()).toBe(404)
      expect((await page.request.get(detailPath(UNPUBLISHED_TYPE))).status()).toBe(404)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-005: Answer the retired class-provenance read with the 404 an unknown path gets', async () => {
      const neverExisted = await page.request.get('/api/admin/design-system/no-such-read')
      const retired = await page.request.get(`${PROVENANCE_PATH}?type=button&part=root`)
      expect(retired.status()).toBe(404)
      expect(await retired.text()).toBe(await neverExisted.text())
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-006: Publish no class-provenance operation in the API description', async () => {
      const paths = Object.keys(
        (
          (await (await page.request.get('/api/openapi.json')).json()) as {
            readonly paths: Record<string, unknown>
          }
        ).paths
      )
      expect(paths).toContain(LIST_PATH)
      expect(paths.filter((path) => path.includes('provenance'))).toEqual([])
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-007: Flatten the token document only when asked', async () => {
      const plainBody = await (await page.request.get(DOCUMENT_PATH)).text()
      const document = JSON.parse(plainBody) as Record<string, unknown>
      expect(document['items']).toBeUndefined()
      expect(await (await page.request.get(`${DOCUMENT_PATH}?unrelated=1`)).text()).toBe(plainBody)

      const rows = (await (await page.request.get(`${DOCUMENT_PATH}?flat=1`)).json()) as {
        items: readonly { path: string; inherited: boolean }[]
        total: number
      }
      expect(rows.total).toBe(rows.items.length)
      expect(rows.items.some((row) => row.path.startsWith('color.'))).toBe(true)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-009: Expose no write route on any read path', async () => {
      // 403 OK: any non-2xx satisfies the claim — nothing is WRITTEN, and a
      // rejected write is a write that did not happen.
      expect((await page.request.post(LIST_PATH, { data: {} })).status()).toBeGreaterThanOrEqual(
        400
      )
      expect(
        (await page.request.put(PROVENANCE_PATH, { data: {} })).status()
      ).toBeGreaterThanOrEqual(400)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-010: Feed a page through `dataSource.system`', async () => {
      await page.goto('/kit')
      await expect(page.getByRole('cell', { name: 'button', exact: true })).toBeVisible()
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-013: Tell a card whether to carry a canvas', async () => {
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { drawable: boolean; specimenState: string }[]
      }
      expect(
        list.items.every((row) => row.specimenState === (row.drawable ? 'drawn' : 'refused'))
      ).toBe(true)
      expect(list.items.some((row) => !row.drawable)).toBe(true)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-014: A props count for every type, and this app’s usage count', async () => {
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; propCount: number; pageCount: number }[]
      }
      expect(list.items.filter((row) => row.propCount === 0)).toEqual([])
      expect(list.items.find((row) => row.type === 'separator')?.propCount).toBe(4)
      // This session's app declares no pages, so nothing is used — the figure
      // follows the config rather than the catalogue.
      expect(list.items.find((row) => row.type === 'button')?.pageCount).toBe(0)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-012: Publish the axes flat, with their widths on the list row', async () => {
      const detail = (await (await page.request.get(detailPath('button'))).json()) as {
        variants: readonly { value: string; field: string }[]
      }
      expect(detail.variants.map((row) => row.value)).toContain('destructive')
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; variantCount: number }[]
      }
      expect(list.items.find((row) => row.type === 'button')?.variantCount).toBe(
        detail.variants.length
      )
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-011: Publish a category’s state vocabulary', async () => {
      const detail = (await (await page.request.get(detailPath('button'))).json()) as {
        states: readonly { state: string; source: string }[]
      }
      expect(detail.states.find((entry) => entry.state === 'hover')?.source).toBe('depicted')
      expect(detail.states.find((entry) => entry.state === 'disabled')?.source).toBe('rendered')
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-018: Publish the matrix as flat cells naming both axes', async () => {
      const detail = (await (await page.request.get(detailPath('button'))).json()) as {
        variants: readonly { value: string }[]
        states: readonly { state: string }[]
        cells: readonly { variant: string; state: string; source: string; exhibit: boolean }[]
        variantCount: number
        stateCount: number
      }
      // Both axes on one row is the whole point: the cell a page must address is
      // `design-system-specimen-<type>-<variant>-<state>`, and a nested row
      // template replaces the outer row with the inner rather than merging them.
      expect(detail.cells).toHaveLength(detail.variantCount * detail.stateCount)
      expect(detail.cells.some((cell) => cell.variant !== '' && cell.state !== '')).toBe(true)
      expect(detail.cells.some((cell) => cell.source === 'depicted')).toBe(true)

      // And ONE run carries the state exhibit — the first variant's, which is
      // what keeps `ADMIN-DESIGN-SYSTEM-098`'s `toHaveCount(1)` per state true
      // for a page that has no positional operator of its own.
      for (const { state } of detail.states) {
        expect(detail.cells.filter((cell) => cell.exhibit && cell.state === state)).toHaveLength(1)
      }
      expect(
        new Set(detail.cells.filter((cell) => cell.exhibit).map((cell) => cell.variant))
      ).toEqual(new Set([detail.variants[0]?.value ?? '']))

      // And EMPTY when either axis is — the common case, never absent.
      const bare = (await (await page.request.get(detailPath('separator'))).json()) as {
        cells: readonly unknown[]
      }
      expect(bare.cells).toEqual([])
    })

    // The three below ride on this session's ONE server rather than on the
    // fixtures their `@spec` siblings boot, and that is honest for a reason
    // specific to these reads: the catalogue and the field catalogue are BUILD
    // CONSTANTS, identical on every instance whatever the operator declared. So
    // the styled app answers them exactly as the bare one does. The only half
    // that genuinely needs another fixture is `-015`'s USAGE — `routes` and
    // `pageCount` are functions of the operator's pages — and it stays in
    // `-015` itself, where a two-route app makes the numbers discriminating.

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-015: The detail carries the gates, the siblings and the snippet a one-page template cannot compute', async () => {
      const detail = (await (await page.request.get(detailPath('button'))).json()) as {
        variants: readonly unknown[]
        sizes: readonly unknown[]
        states: readonly unknown[]
        variantCount: number
        sizeCount: number
        stateCount: number
        siblings: readonly { type: string }[]
        snippet?: string
        drawnProps?: string
        hasVariantsOrStates: boolean
      }

      // The counts ARE the gates, not the arrays restated: `visibility.record`
      // compares a field against a SCALAR and has no length operator, so
      // `variants.length` is unreachable from a page where `variantCount gt 0`
      // is not.
      expect(detail.variantCount).toBe(detail.variants.length)
      expect(detail.sizeCount).toBe(detail.sizes.length)
      expect(detail.stateCount).toBe(detail.states.length)
      expect(detail.variantCount).toBeGreaterThan(0)
      expect(detail.hasVariantsOrStates).toBe(true)

      // The siblings exclude self, and none carries a link.
      expect(detail.siblings.length).toBeGreaterThan(0)
      expect(detail.siblings.map((row) => row.type)).not.toContain('button')
      expect(detail.siblings.every((row) => !Object.hasOwn(row, 'href'))).toBe(true)

      // The snippet is what a reader copies, and it names the type it is for.
      expect(detail.snippet).toContain('type: button')
      expect(detail.drawnProps).toBeDefined()
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-016: Every refused type carries its reason as a machine value, and the vocabulary discriminates', async () => {
      const list = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly {
          type: string
          drawable: boolean
          specimenState: string
          refusalState?: string
        }[]
      }
      const rowOf = (type: string) => list.items.find((row) => row.type === type)

      // Three vocabularies, because a card needs all three and can derive none
      // from the others: the boolean a `visibility.record` gate reads, the
      // drawn/refused binary, and the REASON the card stamps into
      // `data-design-specimen-state`.
      expect(rowOf('dialog')?.drawable).toBe(false)
      expect(rowOf('dialog')?.specimenState).toBe('refused')
      expect(rowOf('dialog')?.refusalState).toBe('not-previewable')

      // And it DISCRIMINATES — a projection collapsing the vocabulary onto one
      // constant would satisfy the three assertions above on their own.
      expect(rowOf('record-field')?.refusalState).toBe('needs-data-source')
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-017: The field catalogue answers in the rows envelope, one group boundary per category', async () => {
      const response = await page.request.get(FIELD_TYPES_PATH)
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        items: readonly { type: string; category: string; firstInCategory: boolean }[]
        total: number
      }

      // The shared rows envelope — `rowsKey` defaults to `items`, so a page
      // binds it through `dataSource.system` with no extra declaration.
      expect(body.items.length).toBeGreaterThan(0)
      expect(body.total).toBe(body.items.length)

      // The group boundary is the field this read exists for: a page cannot see
      // the previous row, so exactly one `true` per category AND it is that
      // category's FIRST row — both halves, because the right number of flags in
      // the wrong places heads the form mid-group.
      const categories = [...new Set(body.items.map((item) => item.category))]
      expect(body.items.filter((item) => item.firstInCategory)).toHaveLength(categories.length)
      for (const category of categories) {
        const rows = body.items.filter((item) => item.category === category)
        expect(rows[0]?.firstInCategory, `${category} does not open its own group`).toBe(true)
        expect(
          rows.slice(1).some((item) => item.firstInCategory),
          `${category} opens a second time mid-group`
        ).toBe(false)
      }
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-008: Answer 404 to anonymous and member callers', async () => {
      // Runs LAST: it drops the admin session. Every 200 above is the positive
      // control that makes these 404s mean "refused" rather than "not mounted".
      const paths = [LIST_PATH, detailPath('button')]
      await signOut()
      for (const path of paths) {
        expect((await page.request.get(path)).status()).toBe(404)
      }

      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })
      for (const path of paths) {
        expect((await page.request.get(path)).status()).toBe(404)
      }
    })

    // ── Story: ADMIN-DESIGN-SYSTEM-SCHEMA-REGRESSION-2 ──
    {
      const detailOf = async (type: string) => {
        const response = await page.request.get(detailPath(type))
        expect(response.status(), `${type} detail`).toBe(200)
        return (await response.json()) as {
          states: readonly { state: string; source: string; scope?: string }[]
        }
      }

      const { table, chart, entryOf, sourceOf } =
        await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-REGRESSION-2: an admin reads two types of one category and gets two different, honestly-sourced strips', async () => {
          await startServerWithSchema(buildBareApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          const table = await detailOf('table')
          const chart = await detailOf('chart')

          // Hoisted out of the steps: an arrow declared inside a `test.step` trips
          // `unicorn/consistent-function-scoping`, and both steps read the same strip.
          const entryOf = (state: string) => table.states.find((item) => item.state === state)
          const sourceOf = (state: string): string | undefined => entryOf(state)?.source
          return { table, chart, entryOf, sourceOf }
        })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-024: states resolve per TYPE, falling back to the category', async () => {
        expect(table.states.length).toBeGreaterThan(0)
        expect(chart.states.length).toBeGreaterThan(0)
        expect(table.states.map((entry) => entry.state)).not.toEqual(
          chart.states.map((entry) => entry.state)
        )
        expect((await detailOf('button-group')).states).toEqual((await detailOf('button')).states)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-025: a zero-row data state is rendered, a transient is depicted', async () => {
        expect(sourceOf('empty')).toBe('rendered')
        expect(sourceOf('loading')).toBe('depicted')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-026: a row-scoped state names its scope', async () => {
        expect(entryOf('row selected')?.scope).toBe('row')
        expect(entryOf('row selected')?.source).toBe('rendered')
        expect(entryOf('default')?.scope).toBe('component')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-027: every catalogued type publishes the convention’s strip, and only it', async () => {
        // The transcription and the registry agree, before either is read.
        expect([...Object.keys(CONVENTION_STRIPS), ...NO_STRIP_TYPES].toSorted()).toEqual(
          [...EXPECTED_TYPES].toSorted()
        )
        const listed = (await (await page.request.get(LIST_PATH)).json()) as {
          items: readonly { type: string; stateCount: number }[]
        }
        const widthOf = new Map(listed.items.map((item) => [item.type, item.stateCount]))
        for (const type of EXPECTED_TYPES) {
          expect(widthOf.get(type), `${type}: published state count`).toBe(
            (CONVENTION_STRIPS[type] ?? []).length
          )
        }
        // Two members of one category, one drawing a strip and one drawing none —
        // the answer no category-keyed table can give.
        expect((await detailOf('alert')).states).toEqual([])
        expect((await detailOf('button')).states).toHaveLength(4)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-028: a pointer cell is published as depicted wherever it appears', async () => {
        const input = await detailOf('input')
        expect(input.states.map((entry) => entry.state)).toEqual(CONVENTION_STRIPS['input'])
        for (const entry of input.states) {
          expect(entry.source, `input/${entry.state}: reach`).toBe(
            DEPICTED_STATES.has(entry.state) ? 'depicted' : 'rendered'
          )
          expect(entry.scope, `input/${entry.state}: scope`).toBe('component')
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-023: every field-type row carries a sample value and a read-only flag', async () => {
        const fieldTypes = (await (await page.request.get(FIELD_TYPES_PATH)).json()) as {
          items: readonly { type: string; sampleValue: string; readOnly: boolean }[]
        }
        expect(fieldTypes.items.length).toBeGreaterThan(0)
        for (const item of fieldTypes.items) {
          // A STRING, because its only consumer is a `field-specimen`'s `value`:
          // a number published for `integer` binds as nothing and the control
          // draws empty while the response looks correct.
          expect(typeof item.sampleValue, `${item.type} sample value is not a string`).toBe(
            'string'
          )
          expect(item.sampleValue, `${item.type} has no sample value`).not.toBe('')
          expect(typeof item.readOnly, `${item.type} read-only is not a boolean`).toBe('boolean')
        }

        // The values are TYPED to their family — the positive control on the
        // whole mechanism, since one word repeated satisfies everything above.
        const valueOf = (type: string) =>
          fieldTypes.items.find((item) => item.type === type)?.sampleValue
        expect(valueOf('email')).toContain('@')
        expect(valueOf('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(valueOf('integer')).toMatch(/^-?\d+$/)

        // AND the flag DISCRIMINATES, both polarities read off the population: a
        // flag true everywhere greys the catalogue out, false everywhere invites
        // an author to type into a formula, and a constant satisfies neither.
        expect(fieldTypes.items.some((item) => item.readOnly)).toBe(true)
        expect(fieldTypes.items.some((item) => !item.readOnly)).toBe(true)
        const readOnlyOf = (type: string) =>
          fieldTypes.items.find((item) => item.type === type)?.readOnly
        expect(readOnlyOf('formula'), 'a computed type is offered for editing').toBe(true)
        expect(readOnlyOf('created-at'), 'a stamped type is offered for editing').toBe(true)
        expect(readOnlyOf('single-line-text'), 'a plain text field is drawn read-only').toBe(false)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-020: the per-category counts are published under a dot path a sidebar badge can address', async () => {
        const listed = (await (await page.request.get(LIST_PATH)).json()) as {
          readonly total: number
          readonly categories: readonly { slug: string; count: number }[]
          readonly categoryCounts?: Readonly<Record<string, number>>
        }
        expect(
          listed.categoryCounts,
          'the response publishes no `categoryCounts`, so no badge can address a category'
        ).toBeDefined()
        expect(Array.isArray(listed.categoryCounts)).toBe(false)

        // No row in the nav column is left countless while its neighbours have one.
        expect(Object.keys(listed.categoryCounts ?? {}).toSorted()).toEqual(
          listed.categories.map((category) => category.slug).toSorted()
        )
        for (const category of listed.categories) {
          expect(listed.categoryCounts?.[category.slug], `no count for '${category.slug}'`).toBe(
            category.count
          )
          // A slug carrying a dot would silently split into two hops and resolve
          // nothing, because a badge walks its `valuePath` by splitting on `.`.
          expect(category.slug, 'a slug with a dot cannot be reached by a dot path').not.toContain(
            '.'
          )
        }
        // AND the parts add up to the header a reader sees beside them.
        expect(Object.values(listed.categoryCounts ?? {}).reduce((sum, n) => sum + n, 0)).toBe(
          listed.total
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-021: the detail record carries the same purpose line the summary publishes', async () => {
        const listed = (await (await page.request.get(LIST_PATH)).json()) as {
          items: readonly { type: string; purpose: string }[]
        }
        const select = (await (await page.request.get(detailPath('select'))).json()) as {
          purpose?: string
        }
        expect(select.purpose, 'the detail record publishes no purpose').toBeDefined()
        // THE ANTI-DRIFT CRITERION: the SAME sentence, read from one source
        // rather than written twice — two endpoints entitled to describe one
        // type differently is a drift with no mechanism to catch it.
        expect(select.purpose).toBe(purposeOf(listed.items, 'select'))

        const badge = (await (await page.request.get(detailPath('badge'))).json()) as {
          purpose?: string
        }
        expect(badge.purpose).toBe(purposeOf(listed.items, 'badge'))
        // Two categories, so this is the contract rather than one lucky row.
        expect(badge.purpose).not.toBe(select.purpose)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-022: the route list caps on request and reports how many it left behind', async () => {
        // Reboots LAST: `button` has to be written on EIGHT routes, so a cap of
        // six leaves a remainder confusable with neither zero nor one.
        await startServerWithSchema(
          {
            name: 'route-cap-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] as const },
            pages: Array.from({ length: 8 }, (_, i) => ({
              id: String(i + 1),
              name: `page-${i + 1}`,
              path: i === 0 ? '/' : `/page-${i + 1}`,
              meta: { lang: 'en-US', title: `Page ${i + 1}`, description: 'A page' },
              components: [{ type: 'button' as const, label: 'Go' }],
            })),
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const capped = (await (
          await page.request.get(`${detailPath('button')}?routesLimit=6`)
        ).json()) as { pageCount: number; routes: readonly unknown[]; routesMore?: number }
        expect(capped.routes).toHaveLength(6)
        // The remainder is published because a page cannot subtract.
        expect(capped.routesMore, 'no remainder was published').toBe(2)
        // AND `pageCount` must NOT move: it is a fact about the APP, so a cap
        // changing it would make a capped six indistinguishable from a real six.
        expect(capped.pageCount).toBe(8)

        const full = (await (await page.request.get(detailPath('button'))).json()) as {
          pageCount: number
          routes: readonly unknown[]
          routesMore?: number
        }
        expect(full.routes).toHaveLength(8)
        // ZERO rather than absent — a page gates its overflow label on this
        // number, and the two draw the same picture while only one is testable.
        expect(full.routesMore).toBe(0)
      })
    }
  }
)
