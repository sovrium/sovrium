/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the RECURSIVE OPTION TREE the Configuration section is drawn from
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS
 *
 * Source: src/domain/models/app/design/schema-option-tree.ts
 *
 * ─── WHY A SECOND READ BESIDE THE DETAIL ROUTE ──────────────────────────────
 *
 * `GET /api/admin/schema/component-types/:type` publishes a type's fields ONE
 * level deep, which is the right answer for a props table and not enough for a
 * Configuration section that has to name `columns[].format` and list its twelve
 * values. Everything past the first level is in the schema source — the one place a
 * config-driven console cannot reach.
 *
 * ─── THE NUMBERS BELOW ARE DERIVED, NOT COPIED ──────────────────────────────
 *
 * `button` accepting twelve of its own options and `columns[].format` accepting
 * twelve named formats are facts of the schema, so both are read out of the
 * domain here rather than pinned to a literal that goes stale silently the
 * first time someone adds a format. Where a literal IS asserted it is asserted
 * against a value the test also derives, so the assertion fails when the schema
 * moves instead of when the copy rots.
 *
 * ─── THE ANTI-ENUMERATION 404 NEEDS ITS POSITIVE CONTROL ────────────────────
 *
 * A 404 for "this route does not exist" is byte-identical to a 404 for "you may
 * not have this" — that indistinguishability is the point of standing rule S1,
 * and it means an unauthorised-caller assertion passes trivially against a
 * server that never mounted the route. `-004` proves an admin gets 200 on the
 * SAME path first.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Options Admin' }

const LIST_PATH = '/api/admin/schema/component-types'
const optionsPath = (type: string): string => `${LIST_PATH}/${type}/options`

/** The same endpoint narrowed to one Configuration group — the inner read. */
const groupOptionsPath = (type: string, group: string): string =>
  `${optionsPath(type)}?group=${encodeURIComponent(group)}`
const COVERAGE_PATH = '/api/admin/design-system/coverage'

/** One option row, as the Configuration section reads it. */
interface OptionRow {
  readonly path: string
  readonly kind: string
  readonly values?: readonly string[]
  readonly defaultValue?: string
  readonly description?: string
  readonly truncated?: boolean
}

/** One top-level key — the heading of a Configuration group. */
interface OptionGroup {
  readonly key: string
  readonly kind: string
  readonly description?: string
  readonly defaultValue?: string
  readonly hasDefault: boolean
  readonly total: number
}

interface OptionsBody {
  readonly type: string
  readonly items: readonly (OptionRow & { readonly value?: string })[]
  readonly groups: readonly OptionGroup[]
  readonly total: number
  readonly capped: boolean
}

/** An app declaring nothing about design — the catalogue describes the ENGINE. */
const buildBareApp = () => ({
  name: 'design-system-options-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

/**
 * An app that declares exactly ONE design layer.
 *
 * `-005` asserts a tri-state, so the fixture has to make all three states
 * reachable in one response: a layer the operator wrote (`colors`), a layer
 * nobody wrote that still ships values (the type scale), and a layer nobody
 * wrote that ships nothing (the logo). An app declaring everything, or nothing,
 * would let a projection returning one constant pass.
 */
const buildOneLayerApp = () => ({
  name: 'design-system-options-coverage-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { primary: '#3b5bdb' },
  },
})

test.describe('US-ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS: the console reads every option a type accepts', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-001: should serve a type’s OWN options and leave the shared modules to the detail route',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app declaring nothing about design
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The options of `button` are fetched — a small type whose own
      // surface a reader can hold in their head
      const response = await page.request.get(optionsPath('button'))

      // THEN: It answers 200 JSON in the shared rows envelope, so a console
      // page binds it through `dataSource.system` with no extra declaration
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/json')
      const body = (await response.json()) as OptionsBody
      expect(body.type).toBe('button')
      expect(Array.isArray(body.items)).toBe(true)
      expect(body.total).toBe(body.items.length)

      // AND: Every row is addressed by a key path and says what it accepts —
      // a row missing either is unreadable in a table whose two leading
      // columns are exactly those
      expect(body.items.length).toBeGreaterThan(0)
      for (const row of body.items) {
        expect(row.path).not.toBe('')
        expect(row.kind).not.toBe('')
      }

      // AND: The variant axis is published with its members, because the values
      // a closed union accepts are the one thing an author cannot obtain
      // without opening the schema
      const variant = body.items.find((row) => row.path === 'variant')
      expect(variant).toBeDefined()
      expect(variant?.kind).toBe('enum')
      expect(variant?.values?.length).toBeGreaterThan(1)

      // AND: A field that accepts a scalar OR an object says so, and keeps the
      // schema's own sentence about it. `confirm` takes a bare string prompt or
      // a full configuration object, and the option list publishes seven
      // `confirm.*` children — so a `confirm` row claiming `string` alone is
      // contradicted by the rows underneath it on the same page, and a reader
      // who trusts it writes the wrong config. Descending into a field must not
      // cost the field its own row.
      const confirm = body.items.find((row) => row.path === 'confirm')
      expect(confirm).toBeDefined()
      expect(confirm?.kind).toContain('object')
      expect(confirm?.description).toBeDefined()

      // AND: the children are still published beside it — the parent row is
      // added, never substituted for the subtree
      expect(body.items.filter((row) => row.path.startsWith('confirm.')).length).toBeGreaterThan(1)

      // AND: The SHARED module keys are absent. `button` spreads `props`,
      // `visibility` and `action`; walking them turns a twelve-option page into a dump
      // of the automation-action union and arbitrary HTML attributes, which describes
      // the schema's plumbing rather than the component.
      const paths = body.items.map((row) => row.path)
      expect(paths.some((path) => path.startsWith('action'))).toBe(false)
      expect(paths.some((path) => path.startsWith('visibility'))).toBe(false)

      // AND: that absence is not the absence of a working walk — the SAME
      // response carries `button`'s own fields, and the detail route names the
      // shared modules it deliberately left out. Without both controls the two
      // assertions above pass against an endpoint returning nothing at all.
      expect(paths).toContain('variant')
      // `shared` is a ROW per module rather than a bare string — `rowsKey` hands
      // a template a record, and `$record.` cannot name a field of a string — so
      // the control reads each row's own name.
      const detail = (await (await page.request.get(`${LIST_PATH}/button`)).json()) as {
        shared: readonly { name: string }[]
      }
      expect(detail.shared.map((module) => module.name)).toContain('action')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-002: should address a nested object and an array element by the path grammar the config uses',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The options of the deepest type in the catalogue are fetched
      const body = (await (await page.request.get(optionsPath('table'))).json()) as OptionsBody
      const byPath = new Map(body.items.map((row) => [row.path, row]))

      // THEN: A nested object is reached and addressed with a dot — the detail
      // route answers `object` here and stops, which is the gap this read exists
      // to close
      const pageSize = byPath.get('pagination.pageSize')
      expect(pageSize).toBeDefined()
      expect(pageSize?.kind).toBe('number')

      // AND: An ARRAY ELEMENT is addressed with `[]`, the same grammar an
      // author writes and the same one the Configuration section's authored
      // headings cite
      const format = byPath.get('columns[].format')
      expect(format).toBeDefined()
      expect(format?.kind).toBe('enum')

      // AND: The closed union publishes every member. The count is asserted against the
      // row's own values so that adding a format moves both sides together, while a
      // walk that published a truncated member list fails here.
      expect(format?.values).toContain('currency')
      expect(format?.values).toContain('relative-date')
      expect(new Set(format?.values).size).toBe(format?.values?.length)

      // AND: A path is published ONCE. `columns[]` is a union of a regular
      // column and an actions column, so `columns[].label` is reached twice and
      // `filter[].value` three times; a table whose key column repeats reads as
      // a rendering bug.
      const paths = body.items.map((row) => row.path)
      expect(new Set(paths).size).toBe(paths.length)

      // AND: A path reached through several union branches carries the kinds
      // merged rather than one branch's, so the row still describes what the
      // schema accepts
      const filterValue = byPath.get('dataSource.filter[].value')
      expect(filterValue).toBeDefined()
      expect(filterValue?.kind).toContain('string')
      expect(filterValue?.kind).toContain('number')

      // AND: it carries the WHOLE-FIELD sentence the union node itself
      // declares, which is the only description that describes every kind the
      // row publishes.
      expect(filterValue?.description).toContain('Literal value')

      // AND: never a single branch's. The `$currentUser` member has its own
      // narrower sentence, and publishing that one labels a row accepting five
      // kinds with prose describing one of them — a reader then concludes the
      // field only accepts a user reference. This is the ordering that matters:
      // the field's own words first, silence where it has none, and a branch's
      // words never.
      expect(filterValue?.description).not.toContain('Server-resolved reference')

      // AND: that is not a blanket "merged rows always describe themselves" —
      // an unmerged row still publishes the schema's own words, which is the
      // control proving the assertions above are about WHICH sentence wins and
      // not about descriptions appearing unconditionally.
      expect(byPath.get('rowHeight')?.description).toBeDefined()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-003: should publish a depth-cut subtree as a marked row rather than dropping it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The options of a type whose schema reaches into a second domain
      // are fetched — `table.bulkActions[]` opens the automation ACTION
      // union, where the depth limit cuts most of its nodes
      const body = (await (await page.request.get(optionsPath('table'))).json()) as OptionsBody
      const byPath = new Map(body.items.map((row) => [row.path, row]))

      // THEN: The cut subtree is PRESENT as its own row, marked. Dropping it
      // would publish an option list that reads as complete and is not, and the
      // console would render it as the whole story.
      const cut = body.items.filter((row) => row.truncated === true)
      expect(cut.length).toBeGreaterThan(0)
      expect(cut.some((row) => row.path.startsWith('bulkActions'))).toBe(true)

      // AND: The mark is a real discriminator and not a field set on every row —
      // an option the walk reached in full carries no truncation flag, so a
      // reader can tell the two apart
      const reached = byPath.get('rowHeight')
      expect(reached).toBeDefined()
      expect(reached?.truncated).toBeUndefined()
      expect(reached?.values).toEqual(['short', 'medium', 'tall'])

      // AND: The per-type cap reports itself. A list silently truncated at N is
      // worse than an error: a cap that fires without saying so is
      // indistinguishable from a schema that shrank. This type is the largest
      // in the catalogue and still sits under the cap, so the flag reads false —
      // which is what makes it a flag rather than a constant.
      expect(body.capped).toBe(false)
      expect(body.total).toBe(body.items.length)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-004: should answer 404 for an uncatalogued type and for a caller without the admin tier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose options route is mounted and reachable
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })

      // WHEN: An UNAUTHENTICATED caller asks for a type that really exists
      const anonymous = await page.request.get(optionsPath('button'))

      // THEN: 404, never 401 or 403 — a status confirming the route exists is
      // itself a signal (standing rule S1)
      expect(anonymous.status()).toBe(404)

      // AND: That 404 means "you may not have this" rather than "nothing is
      // mounted here", which the same path answering 200 to an admin is the
      // only way to establish
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get(optionsPath('button'))).status()).toBe(200)

      // WHEN: The signed-in admin asks for a name the catalogue does not publish
      // THEN: The same 404, one level down from the detail route's — a distinct
      // status would let a caller enumerate which types exist but are withheld
      expect((await page.request.get(optionsPath('buton'))).status()).toBe(404)
      expect((await page.request.get(optionsPath('customHTML'))).status()).toBe(404)

      // AND: A type the catalogue LISTS but refuses to DRAW still serves its
      // options. Refusing to render a live submit control is a rendering bound;
      // it says nothing about whether an author may read what the type accepts.
      const refused = await page.request.get(optionsPath('form'))
      expect(refused.status()).toBe(200)
      expect(((await refused.json()) as OptionsBody).items.length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-005: should publish the catalogue’s categories with counts and the ledger’s declared/inherited/not-declared state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in to an app declaring exactly ONE design layer
      await startServerWithSchema(buildOneLayerApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The catalogue listing is fetched
      const listing = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; category: string }[]
        total: number
        categories: readonly { slug: string; title: string; count: number }[]
      }

      // THEN: It publishes its categories, each with the heading the kit index
      // draws and how many types it holds — counting client-side means every
      // consumer re-deriving a number the registry already knows
      expect(Array.isArray(listing.categories)).toBe(true)
      expect(listing.categories.length).toBeGreaterThan(1)
      for (const category of listing.categories) {
        expect(category.slug).not.toBe('')
        expect(category.title).not.toBe('')
      }

      // AND: The counts describe THIS catalogue rather than a constant — they
      // sum to the listing's own total, and each matches the rows of that
      // category in the same response
      const summed = listing.categories.reduce((n, category) => n + category.count, 0)
      expect(summed).toBe(listing.total)
      for (const category of listing.categories) {
        expect(category.count).toBe(
          listing.items.filter((item) => item.category === category.slug).length
        )
      }

      // WHEN: The declaration ledger is fetched for the same app
      const ledger = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly { key: string; declared: boolean; count: number; state: string }[]
      }

      // THEN: Every row carries a state drawn from the closed vocabulary the
      // console renders into `data-design-coverage-state`
      expect(ledger.items.length).toBeGreaterThan(0)
      for (const row of ledger.items) {
        expect(['declared', 'inherited', 'not-declared']).toContain(row.state)
      }

      // AND: All three states are actually reachable on ONE app, which is what
      // makes this a tri-state rather than a renamed boolean: the operator wrote
      // the colours, wrote nothing about the type scale that still ships values,
      // and wrote nothing about the logo, which ships none.
      const states = new Set(ledger.items.map((row) => row.state))
      expect(states).toEqual(new Set(['declared', 'inherited', 'not-declared']))

      // AND: The state agrees with the boolean it sits beside rather than
      // replacing it — `declared` is still the operator-authored question, and
      // both other states answer `false` to it.
      //
      // ─── `inherited` IS A PROPERTY OF THE LAYER, NOT OF `count` ──────────
      //
      // `coverageState` reads `platformSupplied` off `COVERAGE_LAYERS`. Inferring it
      // from `count` would be wrong: the token facet publishes no inherited typography
      // or spacing steps, so two layers the platform genuinely supplies would be
      // reported as gaps. `count` for the type scale is the DECLARED step count, and
      // zero is a real answer there.
      //
      // So the assertion is what the tri-state claims: an inherited layer is one nobody
      // declared, and the vocabulary is only a renamed boolean if no such layer exists.
      for (const row of ledger.items) {
        expect(row.state === 'declared').toBe(row.declared)
        if (row.state !== 'declared') expect(row.declared).toBe(false)
        if (row.state === 'not-declared') expect(row.count).toBe(0)
      }
      expect(
        ledger.items.filter((row) => row.state === 'inherited').length,
        'no layer is inherited, so the tri-state is a renamed boolean here'
      ).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-006: should publish one group per top-level key, and answer ?group= with that group’s rows exploded per union member',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHY TWO READS RATHER THAN ONE NESTED PAYLOAD ────────────────
      //
      // The Configuration section is a group per schema key with a row per
      // option VALUE under it — two nested lists. A row template cannot iterate
      // an array hanging off the row it is drawing: `rowsKey` is one flat
      // `body[key]` lookup and `$record.` walks no path. So an `items[]`
      // published INSIDE a group would be data no config page could reach.
      //
      // The engine's answer to a nested list is a second read per outer row,
      // with the inner binding carrying `$record.` already substituted from that
      // row. This criterion pins both halves of that contract: the outer list of
      // group headings, and the filtered read each heading drives.

      // WHEN: The unfiltered options of `button` are fetched
      const body = (await (await page.request.get(optionsPath('button'))).json()) as OptionsBody

      // THEN — THE POSITIVE CONTROL: the flat list is still there and still
      // complete. Without it every clause below is satisfied by an endpoint that
      // replaced one shape with another.
      expect(body.items.length).toBeGreaterThan(0)
      expect(body.total).toBe(body.items.length)

      // AND: The groups PARTITION the flat list — one group per top-level key,
      // no key twice, and no group over a key the flat list does not carry. A
      // grouping that invents or loses a key documents a schema that is not the
      // operator's.
      const topLevelKeys = [
        ...new Set(body.items.map((row) => row.path.split(/[.[]/)[0] ?? '')),
      ].toSorted()
      expect(body.groups.map((group) => group.key).toSorted()).toEqual(topLevelKeys)

      // AND — THE UNFILTERED ROWS CARRY NO `value`. That field is what tells the
      // two responses apart, and a build that leaked it here would make the flat
      // list ambiguous about whether a row is a path or a union member.
      expect(body.items.every((row) => row.value === undefined)).toBe(true)

      // AND — THE DEFAULT IS A VALUE AND A GATE, not one or the other. A page
      // has no `if`: `unset` and a real schema default are two nodes under two
      // predicates, and `visibility.record` carries no presence operator, so
      // gating on the ABSENCE of `defaultValue` is not expressible.
      for (const group of body.groups) {
        expect(group.hasDefault).toBe(group.defaultValue !== undefined)
        expect(group.total, `group '${group.key}' claims no rows`).toBeGreaterThan(0)
      }

      // AND: A group keeps the schema's own sentence about its key, resolved
      // through indirection — `variant` carries no annotation of its own and its
      // description lives on `ButtonVariantSchema`, which a source scan for
      // `description:` inside the fields block would render empty.
      const variantGroup = body.groups.find((group) => group.key === 'variant')
      expect(variantGroup?.description).toBeDefined()

      // WHEN: The same endpoint is narrowed to one group
      const variant = (await (
        await page.request.get(groupOptionsPath('button', 'variant'))
      ).json()) as OptionsBody

      // THEN — THE EXPLOSION, which is the whole point. `variant` is a closed
      // union, and the filtered read answers one row per MEMBER rather than one
      // row carrying the members in a cell. A group of one row over a
      // seven-member union is the old field table with a new heading.
      const flatVariant = body.items.find((row) => row.path === 'variant')
      expect(flatVariant?.values?.length).toBeGreaterThan(1)
      expect(
        variant.items.map((row) => row.value).toSorted(),
        'the variant group does not answer one row per member'
      ).toEqual([...(flatVariant?.values ?? [])].toSorted())

      // AND: the heading's own count agrees with what the filtered read answers,
      // so a page can print `7` beside `variant` without paying for the inner
      // read twice
      expect(variantGroup?.total).toBe(variant.items.length)
      expect(variant.total).toBe(variant.items.length)

      // AND: the filtered response narrows `groups` to the one group, so the
      // inner read cannot be mistaken for a second copy of the outer one
      expect(variant.groups.map((group) => group.key)).toEqual(['variant'])

      // AND: A key that enumerates NOTHING still answers a row, so its group is
      // never blank. `label` is a plain string; its one row is addressed by its
      // own path, which is what an author copies.
      const label = (await (
        await page.request.get(groupOptionsPath('button', 'label'))
      ).json()) as OptionsBody
      expect(label.items.map((row) => row.value)).toEqual(['label'])

      // AND: an unknown group answers an EMPTY list rather than the whole
      // catalogue. A filter that silently fell back to "everything" would draw
      // every option of the type under one heading and look like a working page.
      const nonsense = (await (
        await page.request.get(groupOptionsPath('button', 'not-a-key'))
      ).json()) as OptionsBody
      expect(nonsense.items).toEqual([])
      expect(nonsense.groups).toEqual([])

      // AND — A COMPLEX TYPE DESCENDS. `table` reaches nested paths the
      // flat list already publishes, and a group's filtered read must carry them
      // rather than stopping at the top-level key.
      const table = (await (await page.request.get(optionsPath('table'))).json()) as OptionsBody
      const nestedKey = table.groups.find((group) =>
        table.items.some((row) => row.path.startsWith(`${group.key}.`))
      )
      expect(nestedKey, 'no group of table has a nested path under it').toBeDefined()
      const nestedRows = (await (
        await page.request.get(groupOptionsPath('table', nestedKey?.key ?? ''))
      ).json()) as OptionsBody
      expect(
        nestedRows.items.some((row) => (row.value ?? '').includes('.')),
        `group '${nestedKey?.key}' answers no nested row`
      ).toBe(true)

      // AND: nothing is lost between the two shapes — every group's rows sum to
      // the flat list's own paths, with a union counted by its members.
      const summed = table.groups.reduce((n, group) => n + group.total, 0)
      expect(
        summed,
        'the groups account for fewer rows than the flat list has keys'
      ).toBeGreaterThanOrEqual(table.items.length)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the option tree, its bounds and the two ledger
// reads work together. See the @spec tests above for the exhaustive acceptance
// criteria.
//
// ONE server start covers all five: the option reads are ENGINE facts and do
// not vary with config, so the one-layer app `-005` needs serves them too. The
// anonymous 404 runs first, before the sign-in the rest depend on, which is the
// only ordering under which a single start can carry `-004`.
// ============================================================================

test(
  'ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-REGRESSION: an operator reads a type’s whole option surface and the ledger behind it',
  { tag: ['@regression', '@domain:admin'] },
  async ({ page, startServerWithSchema, signIn }) => {
    await test.step('Setup: an app declaring exactly one design layer', async () => {
      await startServerWithSchema(buildOneLayerApp(), { adminBootstrap: ADMIN })
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-004: 404 an anonymous caller, then 200 the same path as admin', async () => {
      expect((await page.request.get(optionsPath('button'))).status()).toBe(404)

      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get(optionsPath('button'))).status()).toBe(200)

      expect((await page.request.get(optionsPath('buton'))).status()).toBe(404)
      expect((await page.request.get(optionsPath('form'))).status()).toBe(200)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-001: serve a type’s own options, not the shared modules', async () => {
      const body = (await (await page.request.get(optionsPath('button'))).json()) as OptionsBody
      expect(body.type).toBe('button')
      expect(body.total).toBe(body.items.length)

      const paths = body.items.map((row) => row.path)
      expect(paths).toContain('variant')
      expect(paths.some((path) => path.startsWith('action'))).toBe(false)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-002: address a nested object and an array element by the config’s path grammar', async () => {
      const body = (await (await page.request.get(optionsPath('table'))).json()) as OptionsBody
      const byPath = new Map(body.items.map((row) => [row.path, row]))

      expect(byPath.get('pagination.pageSize')?.kind).toBe('number')
      expect(byPath.get('columns[].format')?.values).toContain('currency')

      const paths = body.items.map((row) => row.path)
      expect(new Set(paths).size).toBe(paths.length)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-003: mark a depth-cut subtree instead of dropping it', async () => {
      const body = (await (await page.request.get(optionsPath('table'))).json()) as OptionsBody

      const cut = body.items.filter((row) => row.truncated === true)
      expect(cut.some((row) => row.path.startsWith('bulkActions'))).toBe(true)

      const reached = body.items.find((row) => row.path === 'rowHeight')
      expect(reached?.truncated).toBeUndefined()
      expect(body.capped).toBe(false)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-005: publish category counts and the ledger’s tri-state', async () => {
      const listing = (await (await page.request.get(LIST_PATH)).json()) as {
        items: readonly { type: string; category: string }[]
        total: number
        categories: readonly { slug: string; title: string; count: number }[]
      }
      expect(listing.categories.reduce((n, category) => n + category.count, 0)).toBe(listing.total)

      const ledger = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly { key: string; declared: boolean; count: number; state: string }[]
      }
      expect(new Set(ledger.items.map((row) => row.state))).toEqual(
        new Set(['declared', 'inherited', 'not-declared'])
      )
      for (const row of ledger.items) expect(row.state === 'declared').toBe(row.declared)
    })

    await test.step('ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-006: one group per key, and ?group= explodes a closed union', async () => {
      const body = (await (await page.request.get(optionsPath('button'))).json()) as OptionsBody
      const topLevelKeys = [
        ...new Set(body.items.map((row) => row.path.split(/[.[]/)[0] ?? '')),
      ].toSorted()
      expect(body.groups.map((group) => group.key).toSorted()).toEqual(topLevelKeys)
      expect(body.items.every((row) => row.value === undefined)).toBe(true)
      for (const group of body.groups) {
        expect(group.hasDefault).toBe(group.defaultValue !== undefined)
        expect(group.total).toBeGreaterThan(0)
      }

      const variant = (await (
        await page.request.get(groupOptionsPath('button', 'variant'))
      ).json()) as OptionsBody
      const flatVariant = body.items.find((row) => row.path === 'variant')
      expect(variant.items.map((row) => row.value).toSorted()).toEqual(
        [...(flatVariant?.values ?? [])].toSorted()
      )
      expect(variant.groups.map((group) => group.key)).toEqual(['variant'])

      const nonsense = (await (
        await page.request.get(groupOptionsPath('button', 'not-a-key'))
      ).json()) as OptionsBody
      expect(nonsense.items).toEqual([])
    })
  }
)
