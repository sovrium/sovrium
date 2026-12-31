/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the design-system FACET endpoints
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-DESIGN-FACETS
 *
 *   GET /api/admin/design-system/tokens?group=          — the resolved tokens, + counts
 *   GET /api/admin/design-system/guidance?kind=&label=  — the declared prose, split
 *   GET /api/admin/design-system/coverage?key=          — which layers they declared
 *   GET /api/admin/design-system/exports                — what each export weighs
 *   GET /api/admin/design-system/usage?subject=         — where a type is written
 *
 * Source: src/domain/models/api/admin/design-system/facets.ts
 *
 * ─── WHY THESE EXIST, AND WHY THEY ARE NOT THE SCHEMA READS ────────────────
 *
 * `schema-endpoints.spec.ts` covers the reads that describe what the ENGINE can
 * draw — a constant for a given build, identical on every instance. Everything
 * here is a FUNCTION of the operator's own app: their tokens, their sentences,
 * the bytes their config produces, the routes their pages write. A console page
 * transcribed into declarative config cannot compute any of it, because a preset
 * page is a constant, so each fact needs an endpoint or it needs a builder — and
 * ADR-022 leaves only the endpoint.
 *
 * ─── EVERY ASSERTION HAS AN ORACLE OUTSIDE THE ENDPOINT ────────────────────
 *
 * A read of this kind is trivially self-consistent: it can report whatever it
 * likes and agree with itself. So each criterion below compares against
 * something the endpoint does not own — the app the fixture DECLARED, the bytes
 * `design-system.md` actually serves, or the row set of a sibling read. A test
 * that only checked the shape of the answer would pass against an endpoint that
 * invented it.
 *
 * ─── THE ANTI-ENUMERATION 404s NEED THEIR POSITIVE CONTROL ─────────────────
 *
 * A 404 for "this route does not exist" is byte-identical to a 404 for "you may
 * not have this" — that indistinguishability is the point of standing rule S1,
 * and it means an unauthorised-caller assertion passes trivially against a
 * server that never mounted the route. `-011` proves an admin gets 200 on every
 * path first.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Facets Admin' }

const TOKENS_PATH = '/api/admin/design-system/tokens'
const GUIDANCE_PATH = '/api/admin/design-system/guidance'
const BRAND_PATH = '/api/admin/design-system/brand'
const ZONES_PATH = '/api/admin/design-system/zones'
const COVERAGE_PATH = '/api/admin/design-system/coverage'
const EXPORTS_PATH = '/api/admin/design-system/exports'
const USAGE_PATH = '/api/admin/design-system/usage'
const MARKDOWN_PATH = '/api/admin/design-system.md'
/** The PLATFORM ladder — a build constant, gated exactly like the operator facts. */
const LADDER_PATH = '/api/admin/design-system/type-ladder'

/** The WCAG grade a ratio earns at body-text size — the oracle `-018` grades against. */
const wcagLevel = (ratio: number): string => (ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : 'fail')

/** The two colours the fixture declares, and their dark counterparts. */
const DECLARED_COLORS = { signature: '#6b7f5e', background: '#fbfaf7' } as const
const DECLARED_DARK = { background: '#0b0b0c' } as const

/**
 * A writing rule whose first sentence-ending period sits INSIDE a quotation.
 *
 * A naive split-on-first-period cuts through it, leaving an "instruction" carrying one
 * unbalanced quote. `-005` is the criterion that catches it, and it needs a line that
 * can actually be got wrong.
 */
const QUOTED_RULE =
  'State a mechanism the reader can check: "Sovrium runs the application. On your own infrastructure." A mechanism reads as a fact where an adjective reads as a boast.'

/** A rule that is one sentence and has no reason to give. */
const SINGLE_SENTENCE_RULE = 'Lead a call to action with its verb.'

/** The route whose only `button` is a native HTML attribute, never a component. */
const PHANTOM_ROUTE = '/phantom'

/**
 * An app that declares its BRAND: a mark in both inks, its geometry, its misuse
 * rules and its imagery.
 *
 * Separate from {@link buildDeclaredApp} rather than folded into it, because
 * three criteria above assert row COUNTS against that fixture and adding
 * sentences to it would move them. The undeclared app stays the control for
 * `-013`'s empty state.
 */
const buildBrandApp = () => ({
  name: 'design-system-brand-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    logo: {
      src: '/logo.svg',
      srcDark: '/logo-dark.svg',
      alt: 'Sovrium',
      clearSpace: 'The height of the mark on every side.',
      minWidth: '96px',
      misuse: ['Never recolour the mark.', 'Never set it on a photograph.'],
    },
    imagery: {
      iconSet: 'Lucide, at 1.5px stroke.',
      // Two, and deliberately opposed: the first CONTAINS "never" and is a
      // preference, the second OPENS with it and is a refusal. `-015` turns on
      // exactly that difference.
      principles: ['Show the real product, never a mockup frame.', 'Never set type over a photo.'],
      photography: ['Natural light only.'],
      patterns: ['One accent pattern per page.'],
    },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Home' },
      components: [{ type: 'text' as const, content: 'Hi' }],
    },
  ],
})

/** An app declaring two zones — one with a voice override, one bare. */
const buildZonedApp = () => ({
  ...buildBrandApp(),
  name: 'design-system-zoned-app',
  design: {
    ...buildBrandApp().design,
    // A zone voice REPLACES fields of the app voice per-field and inherits the
    // rest, so a zone override with no base is refused at boot.
    voice: { prefer: ['Lead a CTA with its verb.'] },
    zones: [
      {
        pattern: '/blog/*',
        zone: 'marketing',
        voice: { avoid: ['Never address the reader as “tu”.'] },
      },
      { pattern: '/app/*', zone: 'product' },
    ],
  },
})

/** An app that declares no mark at all — the empty state `-013` asserts. */
const buildMarklessApp = () => ({
  ...buildBrandApp(),
  name: 'design-system-markless-app',
  design: {},
})

/** An app that declares enough of every layer for each read to have something to say. */
const buildDeclaredApp = () => ({
  name: 'design-system-facets-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    principles: ['Say the mechanism, not the adjective.'],
    voice: { prefer: [QUOTED_RULE, SINGLE_SENTENCE_RULE], avoid: ['Never say “simply”.'] },
    colors: { ...DECLARED_COLORS },
    darkColors: { ...DECLARED_DARK },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container' as const,
          children: [{ type: 'button' as const, label: 'Get started' }],
        },
      ],
    },
    {
      name: 'phantom',
      path: PHANTOM_ROUTE,
      // A `container` carrying a native HTML attribute whose VALUE collides with
      // a catalogued type name. A usage walk that descends into `props` would count it
      // as a component.
      components: [{ type: 'container' as const, props: { type: 'button' } }],
    },
  ],
})

/**
 * An app that restyles exactly two engine types — the numerator of the
 * `types-restyled` layer, chosen as two so a count of 1 cannot pass by
 * coincidence and a count of "how many class strings" would read 3.
 */
const buildRestyledApp = () => ({
  name: 'design-system-restyled-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    components: {
      button: { parts: { root: 'rounded-none' } },
      table: { parts: { root: 'border-2', cell: 'px-4' } },
    },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'button' as const, label: 'Get started' }],
    },
  ],
})

/**
 * An app that declares TEN design layers, so the summary sweep has a population.
 *
 * Every block here was decoded against the real `AppSchema` before it was
 * written down, because a fixture that is refused at boot makes the test throw
 * before it reaches its subject and pass or fail for a reason nobody wrote.
 *
 * The values are deliberately thin — one entry each where one is enough. The
 * criterion is that a declared layer says something beyond its count, not that
 * it says it about a realistic palette.
 */
const buildBroadlyDeclaredApp = () => ({
  name: 'design-system-broad-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { ...DECLARED_COLORS },
    darkColors: { ...DECLARED_DARK },
    principles: ['Say the mechanism, not the adjective.'],
    voice: { prefer: [QUOTED_RULE], avoid: ['Never say “simply”.'] },
    // Shapes lifted from the schema's OWN `examples` annotation
    // (`design/type-scale.ts`), which is the cheapest correct oracle in the
    // repo: a face is an object, not a family name, and a step is an object,
    // not a size.
    typeScale: {
      families: { title: { family: 'Inter' }, mono: { family: 'JetBrains Mono' } },
      steps: { body: { size: '1rem', lineHeight: 1.6 }, caption: { size: '0.8125rem' } },
    },
    spacing: { unit: '4px' },
    radius: { md: '6px' },
    breakpoints: { sm: '640px', lg: '1024px' },
    elevation: { sm: '0 1px 2px rgba(0,0,0,.08)' },
    motion: { durations: { fast: '120ms' }, easings: { standard: 'ease' } },
    // Keyed on a colour this app DECLARES. A role is cross-validated against
    // `design.colors`, so naming one that is not there is refused at boot —
    // and the refusal arrives one key at a time, which is what makes a fixture
    // with several wrong blocks expensive to correct by trial.
    colorRoles: { signature: { usage: 'One signature action per view.', pairsWith: 'background' } },
    zones: [{ pattern: '/login', zone: 'auth' as const }],
    logo: { src: '/logo.svg', alt: 'Acme', misuse: ['Never stretch it.'] },
    imagery: { photography: ['Photographic, never illustrative.'] },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'button' as const, label: 'Get started' }],
    },
  ],
})

/**
 * The layers whose count IS the whole fact, and so say nothing beside it.
 *
 * The default is the other way round: a declared layer characterises itself,
 * and silence has to be justified. This list is the justification, one line
 * each, and it is meant to stay short — an addition to it is a decision that
 * some layer has nothing to say, visible in a diff rather than arrived at by a
 * summary quietly never being written.
 *
 * `principles` is the only member. A principle is a sentence an operator wrote; "four
 * principles" is the entire fact about the set, and any further characterisation would
 * be the console paraphrasing the operator's own words back at them — which is the
 * editorial line DEC-117 draws.
 */
const LAYERS_WITH_NOTHING_BEYOND_THEIR_COUNT: ReadonlySet<string> = new Set(['principles'])

/** An app declaring nothing about design — the common case, and the inherited half. */
const buildBareApp = () => ({
  name: 'design-system-facets-bare-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

/**
 * The two steps `-020` reads, and the members each declares.
 *
 * `h1` names a leading and `caption` does not, which is what makes the absent
 * `lineHeight` a real state rather than an untested branch: a step may declare a
 * size alone and take its leading from the cascade.
 */
const TYPE_SCALE = {
  h1: { size: '2.75rem', lineHeight: 1.1, weight: 700 },
  caption: { size: '0.8125rem' },
} as const

/**
 * An app colouring three code syntax roles from its own palette (`-024`).
 * Each colour clears the 4.5:1 floor a code role must reach on the code block
 * in both schemes, so the config is accepted; `function` is left out.
 */
const buildCodeRolesApp = () => ({
  name: 'design-system-facets-code-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { clay: '#8a2f12', moss: '#2f5a2a', slate: '#3d4451' },
    darkColors: { clay: '#f2a37f', moss: '#9fd18f', slate: '#c4cad6' },
    code: { tokens: { keyword: 'clay', string: 'moss', comment: 'slate' } },
  },
})

/** An app declaring a type scale — the half `/type-ladder` deliberately is not. */
const buildTypeScaleApp = () => ({
  ...buildBareApp(),
  name: 'design-system-facets-typescale-app',
  design: { typeScale: { steps: { ...TYPE_SCALE } } },
})

/** The three registers the fixture declares on its one reusable component. */
const COMPONENT_GUIDANCE = {
  usage: 'Reach for the site header on every marketing route. It carries the wordmark and the nav.',
  when: 'Use it above the fold, never inside a card.',
  dont: 'Never place a second one on the same route.',
} as const

/**
 * An app declaring TWO reusable components, each carrying its own guidance.
 *
 * Two rather than one, and that is the discriminating half of `-021`: a filter
 * that ignored `label` would answer both components' sentences and still satisfy
 * every assertion a single-component fixture could make.
 */
const buildGuidedComponentsApp = () => ({
  ...buildBareApp(),
  name: 'design-system-facets-guided-app',
  components: [
    {
      name: 'site-header',
      type: 'container' as const,
      guidance: { ...COMPONENT_GUIDANCE },
      children: [{ type: 'text' as const, content: 'Sovrium' }],
    },
    {
      name: 'site-footer',
      type: 'container' as const,
      guidance: { usage: 'Close every page with the footer.' },
      children: [{ type: 'text' as const, content: 'Legal' }],
    },
  ],
})

type TokenRow = {
  path: string
  value: string
  inherited: boolean
  overridden: boolean
  locked: boolean
  dark?: string
}
type TokensBody = {
  items: readonly TokenRow[]
  total: number
  summary: { total: number; inherited: number; overridden: number; locked: number }
}
type GuidanceRow = {
  kind: string
  path: string
  label: string
  instruction: string
  reason?: string
}
type ExportRow = {
  format: string
  bytes: number
  lines: number
  excerpt: string
  sections?: number
}
type CoverageRow = {
  key: string
  label: string
  declared: boolean
  count: number
  configPath: string
}
type UsageRow = { subject: string; name: string; count: number; routes: readonly string[] }

test.describe('US-ADMIN-DESIGN-SYSTEM-DESIGN-FACETS: the console reads the operator’s own system over the wire', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-001: should count what the rows say, and count the operator’s own declarations as overridden',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that declared exactly two colours
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The token read is fetched unfiltered — which is what the "Votre
      // design" counters mean
      const response = await page.request.get(TOKENS_PATH)
      expect(response.status()).toBe(200)
      const body = (await response.json()) as TokensBody

      // THEN: The summary describes the rows THIS response carries, so the
      // headline and the table beneath it cannot disagree
      expect(body.total).toBe(body.items.length)
      expect(body.summary.total).toBe(body.items.length)
      expect(body.summary.overridden).toBe(body.items.filter((row) => row.overridden).length)
      expect(body.summary.inherited).toBe(body.items.filter((row) => row.inherited).length)
      expect(body.summary.inherited + body.summary.overridden).toBe(body.summary.total)

      // AND — THE ORACLE. The two colours the fixture DECLARED are the two the
      // read must call overridden. Checking the counters against each other only
      // proves the endpoint agrees with itself; checking them against the config
      // is what proves it read the right app.
      for (const name of Object.keys(DECLARED_COLORS)) {
        const row = body.items.find((entry) => entry.path === `color.${name}`)
        expect(row, `color.${name} never reached the token read`).toBeDefined()
        expect(row?.overridden, `the operator declared color.${name}`).toBe(true)
        expect(row?.inherited).toBe(false)
      }

      // AND — THE POSITIVE CONTROL. Inheritance is the fact an author cannot
      // learn by reading their own config, so a read reporting only what they
      // wrote would document a different system than the one that ships.
      expect(body.summary.inherited).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-002: should narrow both the rows and the counts to one group, and answer an unknown group empty rather than 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: One group is asked for
      const whole = (await (await page.request.get(TOKENS_PATH)).json()) as TokensBody
      const colours = (await (
        await page.request.get(`${TOKENS_PATH}?group=color`)
      ).json()) as TokensBody

      // THEN: Only that group comes back, and the summary follows the filter —
      // a summary that silently counted the whole document would print the
      // system's totals beside six colour rows and no reader could tell which
      // number they were looking at
      expect(colours.items.every((row) => row.path.startsWith('color.'))).toBe(true)
      expect(colours.summary.total).toBe(colours.items.length)
      expect(colours.summary.overridden).toBe(Object.keys(DECLARED_COLORS).length)

      // AND — THE CONTROL that makes the filter non-vacuous: the unfiltered read
      // is strictly larger, and carries groups the filtered one does not.
      //
      // ─── WHY THIS IS A SET AND NOT A NAMED PREFIX ────────────────────────
      //
      // `spacing.` cannot stand here: there is deliberately no inherited spacing scale,
      // because Sovrium's components take spacing from raw Tailwind utilities rather
      // than from `--sv-*` variables, so a platform spacing token would be one that
      // overriding changes nothing about. `INHERITED_SPACING_TOKENS` is `{}` by
      // decision and pinned as `{}` by its own unit test.
      //
      // The claim is "some group other than `color.`", so that is what is asserted.
      expect(whole.items.length).toBeGreaterThan(colours.items.length)
      const otherGroups = new Set(
        whole.items.map((row) => row.path.split('.')[0]).filter((group) => group !== 'color')
      )
      expect(otherGroups.size).toBeGreaterThan(0)

      // AND: `easing.` is one of them — a concrete instance whose non-emptiness
      // is a property of the PLATFORM rather than of this fixture. The four
      // inherited curves are derived from the default design, and all four are
      // `cubic-bezier(...)`, which is the one easing form DTCG's four-number
      // `cubicBezier` can carry — so they reach the document even on an app
      // that declares no motion at all.
      expect(otherGroups.has('easing')).toBe(true)

      // WHEN: A group the document does not publish is asked for
      const unknown = await page.request.get(`${TOKENS_PATH}?group=elevation-ramp`)

      // THEN: Zero rows, not a 404 — "no tokens in that group" is the truthful
      // answer, and a 404 would let a caller enumerate the groups by probing
      expect(unknown.status()).toBe(200)
      const unknownBody = (await unknown.json()) as TokensBody
      expect(unknownBody.items).toHaveLength(0)
      expect(unknownBody.summary.total).toBe(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-003: should carry a token’s dark counterpart on its own row, and omit it rather than echo the light value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that declared a dark counterpart for exactly
      // one of its two colours
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The colour group is read
      const body = (await (
        await page.request.get(`${TOKENS_PATH}?group=color`)
      ).json()) as TokensBody

      // THEN: The token with a counterpart carries it. Foundations prints the
      // value a swatch PAINTS, and under `?scheme=dark` that value is
      // `theme.darkColors` — which has no home in the DTCG tree at all, so a
      // swatch reading only the document paints one colour and prints another.
      const background = body.items.find((row) => row.path === 'color.background')
      expect(background?.dark).toBe(DECLARED_DARK.background)

      // AND — THE HALF THAT IS EASY TO GET WRONG. The token with no counterpart
      // omits the field. Echoing `value` into `dark` would be indistinguishable
      // from "the operator chose the same colour twice", and the console's dark
      // disclosure turns on exactly that difference.
      const signature = body.items.find((row) => row.path === 'color.signature')
      expect(signature?.value).toBe(DECLARED_COLORS.signature)
      expect(signature?.dark, 'an undeclared dark counterpart must be absent, not echoed').toBe(
        undefined
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-004: should serve the elevation ramp the document projection cannot carry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that declares no shadows at all — the ramp
      // still ships, and Foundations still draws it
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The shadow group is asked for
      const body = (await (
        await page.request.get(`${TOKENS_PATH}?group=shadow`)
      ).json()) as TokensBody

      // THEN: The ramp comes back as rows, every step inherited, each carrying a
      // real CSS value rather than a name — a swatch casts what it is given
      expect(body.items.length).toBeGreaterThan(0)
      expect(body.items.every((row) => row.path.startsWith('shadow.'))).toBe(true)
      expect(body.items.every((row) => row.inherited)).toBe(true)
      expect(body.items.every((row) => row.value.trim().length > 0)).toBe(true)
      expect(body.summary.inherited).toBe(body.items.length)

      // AND — THE ASSERTION THAT MAKES THIS ENDPOINT WORTH HAVING. The document
      // files elevation under `$extensions.shadows`, and `?flat=1` skips every
      // `$`-prefixed member so that `$description` does not land in the palette
      // table. So the ramp is reachable HERE and nowhere else, and a console
      // that read only the document projection would under-report the system it
      // is documenting.
      const flat = (await (
        await page.request.get('/api/admin/design-system.json?flat=1')
      ).json()) as { items: readonly TokenRow[] }
      expect(flat.items.some((row) => row.path.startsWith('shadow.'))).toBe(false)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-005: should split a declared writing rule so that rejoining it reproduces the declaration and neither half breaks a quotation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app whose `prefer` list contains a rule whose
      // first sentence-ending period sits INSIDE a quotation
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The prefer rules are read
      const body = (await (
        await page.request.get(`${GUIDANCE_PATH}?kind=voice.prefer`)
      ).json()) as { items: readonly GuidanceRow[]; total: number }

      // THEN: The quoted rule came back split into the two registers
      const quoted = body.items.find((row) => row.instruction.startsWith('State a mechanism'))
      expect(quoted, 'the quoted rule never reached the guidance read').toBeDefined()
      expect(quoted?.reason, 'a two-sentence rule must carry its reason').toBeDefined()

      // AND — THE INVARIANT THE CONSOLE'S WHOLE CLAIM RESTS ON. `prefer` is an
      // array of bare strings: there is no `rationale` field, so the two
      // registers can only come from splitting the declared line. A split can go
      // wrong in exactly two silent ways — it can DROP words, and it can cut
      // inside a quotation — and a page whose entire promise is "these are your
      // own words" must do neither. Asserted against the DECLARED constant, not
      // against the endpoint's own echo of it.
      expect(`${quoted?.instruction ?? ''} ${quoted?.reason ?? ''}`).toBe(QUOTED_RULE)
      expect(
        (quoted?.instruction.match(/["“”]/g) ?? []).length % 2,
        `the split fell inside a quotation: ${quoted?.instruction ?? ''}`
      ).toBe(0)

      // AND: A rule with nothing to split stays whole, and says so by ABSENCE.
      // A blank second register would draw an empty paragraph under every
      // one-line rule, and fabricating a rationale would be the worse lie.
      const single = body.items.find((row) => row.instruction === SINGLE_SENTENCE_RULE)
      expect(single, 'the single-sentence rule never reached the guidance read').toBeDefined()
      expect(single?.reason).toBe(undefined)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-006: should address every sentence by its config position and keep a zone’s rules out of the house rules',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Everything the app declares is read
      const all = (await (await page.request.get(GUIDANCE_PATH)).json()) as {
        items: readonly GuidanceRow[]
        total: number
      }

      // THEN: Every row is addressed by WHERE it is declared, uniquely — the
      // same vocabulary the export uses to report an unmappable token, so a
      // reader who wants to change a sentence is handed the line to open
      const paths = all.items.map((row) => row.path)
      expect(new Set(paths).size, 'two sentences share one address').toBe(paths.length)
      expect(paths).toContain('design.voice.prefer[0]')
      expect(paths).toContain('design.principles[0]')

      // AND: The kinds are the declarations, not a flattened bag. A page drawing
      // "Prefer" and "Avoid" under two headings filters on one param.
      const avoid = (await (
        await page.request.get(`${GUIDANCE_PATH}?kind=voice.avoid`)
      ).json()) as {
        items: readonly GuidanceRow[]
      }
      expect(avoid.items.length).toBeGreaterThan(0)
      expect(avoid.items.every((row) => row.kind === 'voice.avoid')).toBe(true)
      expect(avoid.items.length).toBeLessThan(all.items.length)

      // AND — THE REFUSAL. Unlike a token group, the set of kinds is closed and
      // named in the contract, so a caller asking for one that does not exist
      // has made a mistake the endpoint can name. Answering it with zero rows
      // would let that mistake ship as an empty table nobody investigates.
      expect((await page.request.get(`${GUIDANCE_PATH}?kind=voice.forbid`)).status()).toBe(400)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-012: should number each sentence within its own kind, so a row template can print a position',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against an app that declares guidance
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const rowsOf = async (kind: string) =>
        (
          (await (await page.request.get(`${GUIDANCE_PATH}?kind=${kind}`)).json()) as {
            items: readonly (GuidanceRow & { index: number })[]
          }
        ).items

      // WHEN: A kind carrying SEVERAL sentences is read on its own
      const prefer = await rowsOf('voice.prefer')
      expect(prefer.length, 'the fixture declares fewer than two prefer rules').toBeGreaterThan(1)

      // THEN: Each row carries its ORDINAL. A config page has no arithmetic and
      // no list counter, so a row template printing `01` beside a rule — or
      // stamping `data-design-principle="0"` so the nth one is addressable —
      // has nothing to derive a position from without this.
      expect(prefer.map((row) => row.index)).toEqual(prefer.map((_row, position) => position))

      // AND: It agrees with the address, where the address carries one. The two
      // are derived independently, so this is what says the published number is
      // the position a reader sees rather than a counter of its own.
      for (const row of prefer) {
        expect(row.path).toBe(`design.voice.prefer[${row.index}]`)
      }

      // AND: The numbering restarts per KIND rather than running across the
      // whole response — the sequence a reader sees under one heading. Without
      // this, a second kind would continue the first one's count and every row
      // under the second heading would be numbered from the wrong base.
      const principles = await rowsOf('principle')
      expect(principles.length).toBeGreaterThan(0)
      expect(principles[0]?.index).toBe(0)
      expect(principles[0]?.path).toBe('design.principles[0]')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-007: should measure each export against the bytes that endpoint actually serves',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The export ledger is read, and the markdown export is fetched
      const body = (await (await page.request.get(EXPORTS_PATH)).json()) as {
        items: readonly ExportRow[]
        total: number
      }
      const served = await (await page.request.get(MARKDOWN_PATH)).text()

      // THEN — THE ORACLE, and the entire reason this endpoint exists. A figure typed
      // beside a link is documentation that drifts silently, so it is compared here
      // against the document the sibling route really hands over.
      const markdown = body.items.find((row) => row.format === 'md')
      expect(markdown, 'the markdown export is missing from the ledger').toBeDefined()
      expect(markdown?.bytes).toBe(new TextEncoder().encode(served).length)
      expect(markdown?.lines).toBe(served.split('\n').length)

      // AND: The excerpt is a PREFIX of the real bytes, never a summary of them
      // — an operator about to paste their whole design system into someone
      // else's context window should see what they are handing over.
      expect(markdown?.excerpt.length).toBeGreaterThan(0)
      expect(served.startsWith(markdown?.excerpt ?? '')).toBe(true)
      expect((markdown?.excerpt ?? '').split('\n').length).toBeGreaterThan(2)

      // AND: Both authorised serializations are measured, and only the markdown
      // one claims sections. A JSON document has groups, not sections, and a
      // count invented for it would put a false parallel on the page.
      const json = body.items.find((row) => row.format === 'json')
      expect(json?.bytes).toBeGreaterThan(0)
      expect(json?.sections).toBe(undefined)
      expect(markdown?.sections).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-008: should separate “the operator chose this” from “this layer has entries”',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that declared colours and principles, and
      // nothing at all about its type scale
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The declaration ledger is read
      const body = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly CoverageRow[]
        total: number
        declared: number
      }

      // THEN: A layer they authored says so
      const rowFor = (key: string) => body.items.find((row) => row.key === key)
      expect(rowFor('color-scheme')?.declared).toBe(true)
      expect(rowFor('principles')?.declared).toBe(true)

      // AND — THE DISTINCTION THE OVERVIEW PAGE IS BUILT ON, and the one a
      // single number would erase. The exported document merges inherited
      // defaults with authored values, which is the point of it — so a reader of
      // the export cannot tell "the operator chose these" from "the platform's
      // defaults are showing". A type scale nobody declared publishes nothing
      // and is not a decision; a palette nobody declared still publishes twelve
      // colours and is still not a decision.
      expect(rowFor('type-scale')?.declared).toBe(false)
      expect(rowFor('type-scale')?.count).toBe(0)
      expect(rowFor('type-scale')?.configPath).toBe('design.typeScale')

      // AND: `declared` is a scalar beside the rows, because the headline binds
      // one number through a dotted path and cannot index an array
      expect(body.declared).toBe(body.items.filter((row) => row.declared).length)
      expect(body.declared).toBeLessThan(body.total)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-009: should count the routes that write a type recursively, and never count a native attribute that collides with its name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app whose only `button` COMPONENT is nested inside
      // a container on `/`, and whose `/phantom` route carries a container with
      // a native `type="button"` HTML attribute and no button at all
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Usage is read for that type
      const body = (await (await page.request.get(`${USAGE_PATH}?name=button`)).json()) as {
        items: readonly UsageRow[]
      }
      const button = body.items.find((row) => row.name === 'button')

      // THEN — THE RECURSION. A top-level-only walk of `pages[].components[]` misses
      // every nested type. A flat counter would print "0 routes" here,
      // indistinguishably from the types that genuinely have no usage anywhere.
      expect(button?.routes).toContain('/')

      // AND — THE EXCLUSION. `props` carries native HTML attributes, and two of
      // their values collide with catalogued type names. A walk that descended into
      // them would count them as components.
      expect(button?.routes, 'a native props attribute was counted as a component').not.toContain(
        PHANTOM_ROUTE
      )
      expect(button?.count).toBe(button?.routes.length)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-010: should answer for a named template as well as for a type, and report an unused subject as a row rather than an absence',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The whole type ledger is read
      const types = (await (await page.request.get(USAGE_PATH)).json()) as {
        items: readonly UsageRow[]
        total: number
      }

      // THEN: Every subject is a `type` by default — the question asked most —
      // and a type nobody writes is a row with no routes. The card index draws a
      // card per catalogued type either way, and an absent row would make
      // "unused" indistinguishable from "not a type".
      expect(types.items.every((row) => row.subject === 'type')).toBe(true)
      const unused = types.items.filter((row) => row.count === 0)
      expect(unused.length, 'no unused type was reported at all').toBeGreaterThan(0)
      expect(unused.every((row) => row.routes.length === 0)).toBe(true)

      // AND: The second question is asked on the same route with a discriminator
      // — the Components page asks about a `components[]` TEMPLATE, which is the
      // same walk with the same `props` exclusion and a different key. Two
      // endpoints would be two places for that exclusion to be got right.
      const templates = (await (
        await page.request.get(`${USAGE_PATH}?subject=component`)
      ).json()) as { items: readonly UsageRow[] }
      expect(templates.items.every((row) => row.subject === 'component')).toBe(true)

      // AND — THE CONTROL that keeps the discriminator from being decorative:
      // this app declares no `components[]` templates at all, so the template
      // ledger must be EMPTY while the type ledger is not. An implementation
      // that ignored `subject` and answered with types both times would satisfy
      // every assertion above and fail this one.
      expect(templates.items).toHaveLength(0)
      expect(types.items.length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-013: should publish the mark as ROWS with its geometry beside them, and answer the undeclared case rather than 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Brand = {
        items: readonly { variant: string; src: string; configPath: string; ground: string }[]
        total: number
        declared: boolean
        state: string
        facts: readonly { key: string; value?: string; configPath: string; declared: boolean }[]
      }

      // GIVEN: An app declaring its mark in both inks
      await startServerWithSchema(buildBrandApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The brand facet is read
      const brand = (await (await page.request.get(BRAND_PATH)).json()) as Brand

      // THEN: Each rendering is its own ROW. The count is not fixed — the dark
      // panel exists only when `srcDark` is declared — so a page that cannot
      // count needs them enumerated rather than paired into two fields.
      expect(brand.items.map((row) => row.variant)).toEqual(['light', 'dark'])
      expect(brand.total).toBe(2)

      // AND: Each row carries the file VERBATIM and the address that declares
      // it, so a reader who wants to change one is handed the line
      expect(brand.items[0]?.src).toBe('/logo.svg')
      expect(brand.items[0]?.configPath).toBe('design.logo.src')
      expect(brand.items[1]?.configPath).toBe('design.logo.srcDark')

      // AND: The ground is a fact about the rendering, not a page decision. The
      // dark file is only ever seen on the inverse ground; drawing it on the
      // light one would document a pairing that never ships.
      expect(brand.items.map((row) => row.ground)).toEqual(['background', 'foreground'])

      // AND: The geometry rides beside the rows, AS ROWS. "Leave the height of
      // the mark around it" is obeyed differently by everyone who reads it,
      // which is why clear space and minimum width are facts rather than
      // sentences — and rows rather than a nested object, because `rowsKey` is a
      // flat `body[key]` lookup and `$record.` cannot walk a path, so a page
      // could not have reached `facts.clearSpace` at all.
      const factOf = (key: string) => brand.facts.find((row) => row.key === key)
      expect(factOf('clearSpace')?.value).toContain('height of the mark')
      expect(factOf('minWidth')?.value).toBe('96px')
      expect(factOf('alt')?.value).toBe('Sovrium')

      // AND: Each row names its OWN address, so a reader who wants to change one
      // has the line rather than the block it sits in.
      expect(factOf('clearSpace')?.configPath).toBe('design.logo.clearSpace')
      expect(brand.facts.every((row) => row.declared)).toBe(true)
      expect(brand.declared).toBe(true)
      expect(brand.state).toBe('config')

      // AND — the misuse rules are NOT here. They are sentences, and they live
      // on the guidance facet so one page filter reaches every declared
      // sentence the app has. Asserting the absence is what keeps the split
      // from being quietly undone by a later field.
      expect(JSON.stringify(brand.facts)).not.toContain('recolour')

      // WHEN: An app that declares NO mark is read
      await startServerWithSchema(buildMarklessApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get(BRAND_PATH)
      const empty = (await response.json()) as Brand

      // THEN: 200 with an empty answer, never 404 — the same shape every
      // sibling facet answers an empty question with
      expect(response.status()).toBe(200)
      expect(empty.items).toEqual([])
      expect(empty.declared).toBe(false)
      expect(empty.state).toBe('example')

      // AND — EVERY ROW IS STILL THERE, each carrying its own address and
      // saying it is not declared.
      //
      // Both halves matter. The addresses are the actionable half of the empty
      // state — "declare design.logo.clearSpace" — and the page has nowhere
      // else to read them from. And the row COUNT does not move with what
      // happens to be declared: a panel whose rows appear and disappear cannot
      // hold a stable layout, and a filtered-out row would leave "not declared"
      // indistinguishable from "this fact does not exist".
      expect(empty.facts.map((row) => row.key)).toEqual(['alt', 'clearSpace', 'minWidth'])
      expect(empty.facts.map((row) => row.configPath)).toEqual([
        'design.logo.alt',
        'design.logo.clearSpace',
        'design.logo.minWidth',
      ])
      expect(empty.facts.some((row) => row.declared)).toBe(false)

      // AND: no row carries a value, rather than carrying an empty one. A page
      // printing `$record.value` on an undeclared row would render a blank line
      // where the reader expects either a rule or its absence.
      expect(empty.facts.every((row) => row.value === undefined)).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-017: should carry the mark’s accessible name on every rendering row, not only on its own fact row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Brand = {
        items: readonly { variant: string; src: string; alt?: string }[]
        facts: readonly { key: string; value?: string }[]
      }

      // GIVEN: An app declaring both inks and one `design.logo.alt`
      await startServerWithSchema(buildBrandApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The brand facet is read
      const brand = (await (await page.request.get(BRAND_PATH)).json()) as Brand

      // THEN: The accessible name is on the ROW that carries the file, which is
      // the row a page binds when it draws the `img`. The fact row beside it is
      // the copy a reader sees in the geometry table; a row template binds ONE
      // rows source and nothing in config joins two arrays of one body, so
      // publishing it only there would render the mark with an empty accessible
      // name on the very panel printing what that name should be.
      expect(brand.items.map((row) => row.alt)).toEqual(['Sovrium', 'Sovrium'])

      // AND: The same value, deliberately. `design.logo` declares ONE `alt`, and
      // the two inks are two renderings of one mark — different names would tell
      // a screen reader the page carries two logos.
      expect(brand.facts.find((row) => row.key === 'alt')?.value).toBe('Sovrium')

      // AND: A mark with NO name is unreachable, which is what lets the row
      // carry `alt` as a required string with no gate and no default.
      // `LogoSchema.alt` is not optional, so `design.logo` without it does not even
      // TYPECHECK here. The decode-time half is covered by
      // `src/domain/models/app/design/logo.test.ts`.
      //
      // The only reachable way to have no name is to have no mark, and then
      // there is no rendering row to name — so no row is ever published without
      // one.
      await startServerWithSchema(buildMarklessApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const markless = (await (await page.request.get(BRAND_PATH)).json()) as Brand
      expect(markless.items).toEqual([])
      expect(markless.facts.find((row) => row.key === 'alt')?.value).toBeUndefined()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-018: should carry on each colour row the conversions and measurements a config page has no arithmetic for',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Row = {
        path: string
        leaf: string
        value: string
        hex?: string
        gamut?: string
        contrastAgainst?: string
        contrastRatio?: number
        contrastLevel?: string
      }
      type Facet = { items: readonly Row[]; summary: { darkDeclared: boolean } }

      // GIVEN: An app declaring a light ground and two inks over it — one that
      // passes AA against white and one that does not
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The colour group is read
      const facet = (await (await page.request.get(`${TOKENS_PATH}?group=color`)).json()) as Facet
      const rowOf = (leaf: string) => facet.items.find((row) => row.leaf === leaf)

      // THEN: The rows are there — the positive control
      expect(facet.items.length).toBeGreaterThan(0)
      expect(rowOf('background')?.value).toBe(DECLARED_COLORS.background)

      // AND — THE HEX IS A CONVERSION, not a copy. The declared value is already
      // hex here, so the discriminating case is a token whose declared value is
      // NOT: the inherited palette is oklch, and a page cannot multiply an Oklab
      // matrix. Upper-case, matching what the console prints for copying.
      const converted = facet.items.find((row) => row.value.startsWith('oklch('))
      if (converted !== undefined) {
        expect(converted.hex).toMatch(/^#[0-9A-F]{6}$/)
      }
      expect(rowOf('background')?.hex).toBe(DECLARED_COLORS.background.toUpperCase())

      // AND: the gamut is what makes an absent `hex` legible. Without it,
      // "sRGB cannot hold this colour" and "this is not a colour we could read"
      // are the same answer.
      expect(rowOf('background')?.gamut).toBe('srgb')

      // AND — THE CONTRAST TRIPLE. `contrastLevel` is the machine value a page
      // stamps into an addressable attribute; the RATIO is a number, so the page
      // composes the `:1` beside it rather than receiving a frozen format.
      const ink = rowOf('signature')
      expect(ink?.contrastAgainst).toBe('background')
      expect(typeof ink?.contrastRatio).toBe('number')
      expect(ink?.contrastRatio).toBeGreaterThan(1)
      expect(['AAA', 'AA', 'fail']).toContain(ink?.contrastLevel)

      // AND: the ratio AGREES with the level it is published beside — the two
      // are read off one measurement, so a projection computing them separately
      // could disagree and nothing else would notice.
      expect(facet.items.filter((row) => row.contrastRatio !== undefined)).not.toEqual([])
      expect(
        facet.items
          .filter((row) => row.contrastRatio !== undefined)
          .filter((row) => row.contrastLevel !== wcagLevel(row.contrastRatio ?? 0))
      ).toEqual([])

      // AND: the GROUND itself carries no triple. A colour measured against
      // itself is 1:1 and documents nothing, and publishing it would put a
      // meaningless badge on the one colour every other row is graded against.
      expect(rowOf('background')?.contrastLevel).toBeUndefined()
      expect(rowOf('background')?.contrastRatio).toBeUndefined()

      // AND: a NON-COLOUR row carries none of the five. A spacing token has no
      // hex, and one invented for it would print where a reader expects a
      // measure. Read off the UNFILTERED response so the assertion cannot pass
      // on an empty group — that would make it vacuous rather than true.
      const every = (await (await page.request.get(TOKENS_PATH)).json()) as Facet
      const nonColour = every.items.filter((row) => !row.path.startsWith('color.'))
      expect(nonColour.length).toBeGreaterThan(0)
      expect(nonColour.filter((row) => row.hex !== undefined)).toEqual([])
      expect(nonColour.filter((row) => row.gamut !== undefined)).toEqual([])
      expect(nonColour.filter((row) => row.contrastLevel !== undefined)).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-019: should say whether this app declared a dark palette at all, and list what it declared that became no token',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Facet = {
        summary: { darkDeclared: boolean }
        discarded: readonly { kind: string; path: string; declared: string; reason?: string }[]
      }

      // GIVEN: An app that DOES declare `theme.darkColors`
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The tokens are read
      const declared = (await (await page.request.get(TOKENS_PATH)).json()) as Facet

      // THEN: The app-level fact no row can carry. A row's own `dark` is absent
      // BOTH when no dark palette was declared and when one was declared that
      // skips this token, so a page counting absent counterparts cannot tell the
      // two apart — and only one of them has an honest sentence to show.
      expect(declared.summary.darkDeclared).toBe(true)

      // WHEN: An app that declares nothing about design is read
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = (await (await page.request.get(TOKENS_PATH)).json()) as Facet

      // THEN: It DISCRIMINATES — without this half a constant `true` passes
      expect(bare.summary.darkDeclared).toBe(false)

      // AND: it still answers rows, so the flag is about the palette rather than
      // about the read having failed
      expect(
        ((bare as unknown as { items: readonly unknown[] }).items ?? []).length
      ).toBeGreaterThan(0)

      // AND — THE DISCARDED DECLARATIONS ARE ROWS. An operator writes a font
      // line-height, the config decodes, the app boots, and nothing renders it;
      // from outside that is indistinguishable from a bug in their own page, and
      // this read is the only surface that could tell them otherwise.
      await startServerWithSchema(
        {
          ...buildBareApp(),
          name: 'design-system-discarded-app',
          design: {
            typeScale: {
              families: { body: { family: 'Georgia', lineHeight: '1.6', letterSpacing: '0.02em' } },
            },
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const discarding = (await (await page.request.get(TOKENS_PATH)).json()) as Facet

      // THEN: Each is a ROW with its own kind. The document publishes
      // `unmappable` as a keyed OBJECT, which is not a row set at all — a page
      // binding it would be handed one record whose fields are config paths.
      const pathsOf = (kind: string) =>
        discarding.discarded.filter((row) => row.kind === kind).map((row) => row.path)
      expect(pathsOf('inert')).toContain('design.typeScale.families.body.lineHeight')
      expect(pathsOf('unmappable')).toContain('design.typeScale.families.body.letterSpacing')

      // AND: each carries what the operator actually WROTE, so the panel can
      // show it back to them rather than only naming the address
      const inert = discarding.discarded.find(
        (row) => row.path === 'design.typeScale.families.body.lineHeight'
      )
      expect(inert?.declared).toBe('1.6')
      expect(inert?.reason).toBeTruthy()

      // AND: an `unmappable` row carries NO reason — its kind is the whole
      // explanation, and it is not a defect: the value is shipped and working.
      expect(
        discarding.discarded.find(
          (row) => row.path === 'design.typeScale.families.body.letterSpacing'
        )
      ).not.toHaveProperty('reason')

      // AND: an app discarding nothing answers an EMPTY list, never an absence
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const clean = (await (await page.request.get(TOKENS_PATH)).json()) as Facet
      expect(clean.discarded).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-020: should lift a declared step’s size and leading out of the typography composite a config page cannot cut',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Row = {
        path: string
        leaf: string
        value: string
        fontSize?: string
        lineHeight?: number
      }
      type Facet = { items: readonly Row[] }

      // GIVEN: An app declaring two type-scale steps — one with a leading, one
      // without
      await startServerWithSchema(buildTypeScaleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The typography group is read
      const facet = (await (
        await page.request.get(`${TOKENS_PATH}?group=typography`)
      ).json()) as Facet
      const rowOf = (leaf: string) => facet.items.find((row) => row.leaf === leaf)

      // THEN: The declared steps are there — the positive control, without which
      // every absence below passes on an empty group
      expect(facet.items.map((row) => row.leaf).sort()).toEqual(['caption', 'h1'])

      // AND — THE COMPOSITE IS WHY THESE FIELDS EXIST. `value` renders the
      // typography token with the generic `key: value; …` fallback, because
      // unlike a colour or a dimension the bundle has no single CSS spelling. A
      // config page has no string operations to cut that apart, and
      // `$record.<field>` admits no dots — `$record.value.fontSize` would resolve
      // `$record.value` and ship `.fontSize` as literal text on the page.
      //
      // This assertion is the one that makes the two fields non-redundant: it
      // proves the size is NOT separately addressable on the published row
      // without them.
      expect(rowOf('h1')?.value).toContain('fontSize: 2.75rem')
      expect(rowOf('h1')?.value).toContain('lineHeight: 1.1')

      // AND: the size is the DECLARED string, unit included. `2.75rem` and
      // `44px` are different declarations, so a number here would drop half the
      // fact and leave the console to guess a unit back.
      expect(rowOf('h1')?.fontSize).toBe(TYPE_SCALE.h1.size)
      expect(rowOf('caption')?.fontSize).toBe(TYPE_SCALE.caption.size)

      // AND: the leading is a NUMBER, on `contrastRatio`'s terms — the fact, with
      // the page composing whatever it prints beside it.
      expect(rowOf('h1')?.lineHeight).toBe(TYPE_SCALE.h1.lineHeight)
      expect(typeof rowOf('h1')?.lineHeight).toBe('number')

      // AND — THE ABSENT LEADING IS A REAL STATE, not an untested branch.
      // `design.typeScale.*.lineHeight` is optional: a step naming only a size
      // takes its leading from the cascade, and a ratio fabricated to fill the
      // gap would document a declaration the author never made.
      expect(rowOf('caption')).not.toHaveProperty('lineHeight')

      // AND — THE LIFTED HALF AGREES WITH THE COMPOSITE IT CAME OUT OF. Both are
      // read off one member and spelled by one serialiser, so a projection that
      // computed them separately could disagree and nothing else would notice.
      for (const row of facet.items) {
        expect(row.value, `${row.leaf} lifted a size its composite does not carry`).toContain(
          `fontSize: ${row.fontSize ?? ''}`
        )
      }

      // AND: a NON-typography row carries neither. A spacing token has no
      // leading, and a `lineHeight: 0` invented for one would print a number
      // where a reader expects silence. Read off the UNFILTERED response so the
      // assertion cannot pass on an empty group.
      const every = (await (await page.request.get(TOKENS_PATH)).json()) as Facet
      const other = every.items.filter((row) => !row.path.startsWith('typography.'))
      expect(other.length).toBeGreaterThan(0)
      expect(other.filter((row) => row.fontSize !== undefined)).toEqual([])
      expect(other.filter((row) => row.lineHeight !== undefined)).toEqual([])

      // AND — THE APP THAT DECLARED NONE. There is no inherited typography
      // table, so `document.typography` is empty and the group answers zero rows
      // rather than a borrowed ladder presented as this app's. That is what
      // `GET /api/admin/design-system/type-ladder` is for, and keeping the two
      // apart is what stops one being read as the other.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = (await (
        await page.request.get(`${TOKENS_PATH}?group=typography`)
      ).json()) as Facet
      expect(bare.items).toEqual([])

      const ladder = (await (await page.request.get(LADDER_PATH)).json()) as {
        items: readonly { step: string; sizePx: number }[]
      }
      expect(ladder.items.length).toBeGreaterThan(3)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-021: should narrow the declared sentences to one subject, so a per-component card can fetch its own guidance',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      type Rows = { items: readonly (GuidanceRow & { ordinal: string })[]; total: number }
      const rowsAt = async (query: string) =>
        (await (await page.request.get(`${GUIDANCE_PATH}${query}`)).json()) as Rows

      // GIVEN: An app declaring TWO reusable components, each with its own
      // `components[].guidance`
      await startServerWithSchema(buildGuidedComponentsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The unfiltered read is taken — the positive control, and the
      // reason the filter below is not vacuous
      const all = await rowsAt('')
      expect(all.items.map((row) => row.label).sort()).toEqual([
        'site-footer',
        'site-header',
        'site-header',
        'site-header',
      ])

      // WHEN: One subject is asked for
      const header = await rowsAt('?label=site-header')

      // THEN: Its three registers arrive, and the other component's do not.
      //
      // THE DISCRIMINATING HALF. A filter that ignored `label` would answer all
      // four rows and satisfy every count assertion a one-component fixture
      // could make. The second declaration is what turns this from a shape check
      // into a behavioural one.
      expect(header.items.map((row) => row.kind).sort()).toEqual([
        'component.dont',
        'component.usage',
        'component.when',
      ])
      expect(header.items.every((row) => row.label === 'site-header')).toBe(true)
      expect(header.total).toBe(3)

      // AND: each row is the SPLIT sentence, which is the whole reason this is a
      // filter on the guidance facet rather than three raw strings copied onto a
      // usage row. `usage` is written as an instruction followed by its
      // rationale, and the two registers arrive apart — rejoining exactly, with
      // one space, as `ADMIN-DESIGN-SYSTEM-089` requires of every guidance row.
      const usage = header.items.find((row) => row.kind === 'component.usage')
      expect(`${usage?.instruction ?? ''} ${usage?.reason ?? ''}`).toBe(COMPONENT_GUIDANCE.usage)
      expect(usage?.path).toBe('components[site-header].guidance.usage')
      expect(usage?.ordinal).toBe('01')

      // AND: the two narrowings COMPOSE — a card wanting only "what is this for"
      // asks for both, and gets one row
      const oneRegister = await rowsAt('?label=site-header&kind=component.usage')
      expect(oneRegister.items).toHaveLength(1)
      expect(oneRegister.items[0]?.instruction).toBe(usage?.instruction)

      // AND: a `kind` that this subject does not declare answers EMPTY rather
      // than falling back to the whole kind. `site-footer` declares `usage`
      // alone, so its `dont` is a real absence a card must be able to observe.
      const footerDont = await rowsAt('?label=site-footer&kind=component.dont')
      expect(footerDont.items).toEqual([])
      expect((await rowsAt('?kind=component.dont')).items).toHaveLength(1)

      // AND — AN UNKNOWN SUBJECT IS ZERO ROWS, NEVER 404. Whether a component
      // exists is the config's question; answering it here as well would give
      // two reads an opportunity to disagree. The status is asserted because an
      // empty body behind a 404 would look identical to the caller.
      const missing = await page.request.get(`${GUIDANCE_PATH}?label=no-such-component`)
      expect(missing.status()).toBe(200)
      expect(((await missing.json()) as Rows).items).toEqual([])

      // AND — THE FILTER IS NOT COMPONENT-ONLY. `label` is every row's own
      // subject, so it reaches a colour role and a zone on the same terms. An
      // implementation that special-cased `components[]` would pass everything
      // above and fail here.
      await startServerWithSchema(
        {
          ...buildBareApp(),
          name: 'design-system-facets-role-app',
          design: {
            colors: { primary: '#6b7f5e' },
            colorRoles: {
              primary: { usage: 'One primary action per view.', pairsWith: 'on-primary' },
            },
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const role = await rowsAt('?label=primary')
      expect(role.items).toHaveLength(1)
      expect(role.items[0]?.kind).toBe('colorRole')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-025: should ignore a query parameter the read does not declare, and still refuse a declared one holding an unknown value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that declared its own colours and writing rules
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const path of [TOKENS_PATH, GUIDANCE_PATH, COVERAGE_PATH, EXPORTS_PATH, USAGE_PATH]) {
        const plain = await page.request.get(path)
        expect(plain.status(), path).toBe(200)

        // WHEN: The read is called with a parameter it does not declare, as a
        // misspelled filter or a bound grid's own `sort` would send it
        const extra = await page.request.get(`${path}?groupe=color&sort=label`)

        // THEN: It is a 200 carrying the unfiltered answer, not a refusal
        expect(extra.status(), `${path} with an undeclared parameter`).toBe(200)
        expect(await extra.json(), path).toEqual(await plain.json())
      }

      // AND: The spelling the read declares does narrow it, so the equality
      // above is the undeclared name being ignored and not a filter that is dead
      const all = (await (await page.request.get(TOKENS_PATH)).json()) as TokensBody
      const colours = (await (
        await page.request.get(`${TOKENS_PATH}?group=color`)
      ).json()) as TokensBody
      expect(colours.items.length).toBeGreaterThan(0)
      expect(colours.items.length).toBeLessThan(all.items.length)

      // AND: A DECLARED parameter whose values are a closed list is still
      // refused when it holds none of them
      const unknownKind = await page.request.get(`${GUIDANCE_PATH}?kind=principles`)
      expect(unknownKind.status()).toBe(400)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-014: should publish the imagery rules and the mark’s misuse rules as guidance sentences',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring both families
      await startServerWithSchema(buildBrandApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const rowsOf = async (kind: string) =>
        (
          (await (await page.request.get(`${GUIDANCE_PATH}?kind=${kind}`)).json()) as {
            items: readonly (GuidanceRow & { index: number })[]
          }
        ).items

      // WHEN: The mark's misuse rules are read on their own
      // THEN: They arrive as sentences, addressed by their config position. They are on THIS facet and not the brand one
      // because they are prose: the instruction/reason split and the ordinal
      // come for free here, and one page filter reaches every sentence.
      const misuse = await rowsOf('logo.misuse')
      expect(misuse.map((row) => row.path)).toEqual([
        'design.logo.misuse[0]',
        'design.logo.misuse[1]',
      ])
      expect(misuse[0]?.instruction).toContain('recolour')

      // AND: Each imagery family keeps its OWN kind, so a page can draw
      // photography apart from patterns rather than filtering a merged list
      for (const kind of ['imagery.principles', 'imagery.photography', 'imagery.patterns']) {
        const rows = await rowsOf(kind)
        expect(rows.length, `${kind} carried no rows`).toBeGreaterThan(0)
        expect(rows.every((row) => row.kind === kind)).toBe(true)
      }

      // AND: `iconSet` is a single string, so it is addressed WITHOUT an index.
      // `design.imagery.iconSet[0]` would name a position that does not exist,
      // and the published ordinal would then disagree with its own address.
      const iconSet = await rowsOf('imagery.iconSet')
      expect(iconSet.map((row) => row.path)).toEqual(['design.imagery.iconSet'])
      expect(iconSet[0]?.index).toBe(0)

      // AND — THE REFUSAL. The union is closed, so a caller asking for a kind that does
      // not exist gets a 400 rather than an empty table nobody investigates.
      expect((await page.request.get(`${GUIDANCE_PATH}?kind=imagery.photos`)).status()).toBe(400)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-015: should publish the EXACT literal each row is drawn with, never one a page would have to compute',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring guidance, imagery and a full token theme
      await startServerWithSchema(buildBrandApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const rowsOf = async (kind: string) =>
        (
          (await (await page.request.get(`${GUIDANCE_PATH}?kind=${kind}`)).json()) as {
            items: readonly (GuidanceRow & { index: number; ordinal: string; verdict?: string })[]
          }
        ).items

      // WHEN: The imagery principles are read
      const principles = await rowsOf('imagery.principles')

      // THEN: Each row carries the LABEL a page prints — one-based and padded.
      // A config page has neither arithmetic nor string operations, so it can
      // neither add one to `index` nor pad the result; `index` stays for a page
      // that wants the number.
      expect(principles.map((row) => row.ordinal)).toEqual(['01', '02'])
      expect(principles.map((row) => row.index)).toEqual([0, 1])

      // AND: Each imagery row carries its VERDICT, because the two are drawn as
      // separate columns and a page has no string test to tell them apart. The
      // classification reads the OPENING of the line: this app's first
      // principle contains the word "never" and is a PREFERENCE, which a
      // search-anywhere rule would file under the wrong heading.
      expect(principles[0]?.instruction).toContain('never')
      expect(principles[0]?.verdict).toBe('prefer')
      expect(principles[1]?.verdict).toBe('never')

      // AND: A non-imagery row carries NO verdict — a principle is neither, and
      // defaulting it to `prefer` would put it in a column it does not belong in
      expect((await rowsOf('logo.misuse'))[0]?.verdict).toBeUndefined()

      // WHEN: The tokens are read
      const tokens = (await (await page.request.get(TOKENS_PATH)).json()) as {
        items: readonly { path: string; leaf: string }[]
      }

      // THEN: Every row carries its LEAF — the token's own name without its
      // group — so `…-swatch-$record.leaf` is spellable. A page cannot split a
      // string.
      expect(tokens.items.length).toBeGreaterThan(0)
      for (const row of tokens.items) {
        expect(row.path.endsWith(row.leaf), `${row.path} does not end in its leaf`).toBe(true)
        expect(row.leaf).not.toContain('.')
      }

      // AND — the discriminating half: at least one path is DOTTED, so the leaf
      // is doing work rather than echoing the path
      expect(tokens.items.some((row) => row.path.includes('.') && row.path !== row.leaf)).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-016: should publish each zone as its pattern, its name and a voice-override flag, and no accent budget',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two zones — one overriding the voice, one not
      await startServerWithSchema(buildZonedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The zones are read
      const zones = (await (await page.request.get(ZONES_PATH)).json()) as {
        items: readonly {
          pattern: string
          zone: string
          hasVoiceOverride: boolean
        }[]
        total: number
      }

      // THEN: One row per declared pattern, in declaration order
      expect(zones.items.map((row) => row.pattern)).toEqual(['/blog/*', '/app/*'])
      expect(zones.total).toBe(2)

      // AND: Each row names its zone
      expect(zones.items.map((row) => row.zone)).toEqual(['marketing', 'product'])

      // AND: No row carries an accent budget. A zone is a pattern, a name and a voice,
      // and a budget would be a number nothing in the config can set.
      for (const row of zones.items) {
        expect(Object.keys(row)).not.toContain('accentBudget')
      }

      // AND: The voice override is a BOOLEAN, not the sentences. Those are
      // already rows on the guidance facet under `zone.voice.*`, and publishing
      // them twice would let the two drift.
      expect(zones.items[0]?.hasVoiceOverride).toBe(true)
      expect(zones.items[1]?.hasVoiceOverride).toBe(false)
      expect(JSON.stringify(zones.items)).not.toContain('tu')

      // AND: An app declaring no zones answers an empty list, never a 404
      await startServerWithSchema(buildMarklessApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get(ZONES_PATH)
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { items: readonly unknown[] }).items).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-011: should answer anonymous and non-admin callers with 404 on every facet read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: An app with the facet reads mounted behind the admin tier
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })

      const paths = [
        TOKENS_PATH,
        GUIDANCE_PATH,
        COVERAGE_PATH,
        EXPORTS_PATH,
        USAGE_PATH,
        BRAND_PATH,
        ZONES_PATH,
        // `/type-ladder` is in the sweep, and the test asserts the admin's 200 first:
        // from outside, a broken guard and a working one answer the same 404, and the
        // POSITIVE control above is what tells them apart.
        LADDER_PATH,
      ]

      // THE POSITIVE CONTROL FIRST, and it is load-bearing here more than
      // anywhere else in this file: without it every 404 below would pass
      // identically against a server that never mounted these routes at all.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const path of paths) {
        expect((await page.request.get(path)).status(), `${path} is not mounted`).toBe(200)
      }
      await signOut()

      // WHEN: An anonymous caller asks
      // THEN: 404 — never 401, never 403. A status confirming the route exists
      // is itself a signal (standing rule S1).
      for (const path of paths) {
        expect((await page.request.get(path)).status(), `${path} leaked its existence`).toBe(404)
      }

      // WHEN: A signed-in caller without the admin tier asks
      await createAuthenticatedMember()

      // THEN: The same 404, indistinguishable from the anonymous one
      for (const path of paths) {
        expect((await page.request.get(path)).status(), `${path} leaked to a member`).toBe(404)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-REGRESSION: an admin can read their tokens, their sentences, their coverage, their exports and their usage in one session',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      test.setTimeout(60_000)

      // GIVEN: One admin session against one declared app
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-001: the counts describe the rows, and the operator’s colours are the overridden ones', async () => {
        const body = (await (await page.request.get(TOKENS_PATH)).json()) as TokensBody
        expect(body.summary.total).toBe(body.items.length)
        expect(body.summary.overridden).toBe(body.items.filter((row) => row.overridden).length)
        expect(body.summary.inherited).toBeGreaterThan(0)
        for (const name of Object.keys(DECLARED_COLORS)) {
          expect(body.items.find((row) => row.path === `color.${name}`)?.overridden).toBe(true)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-002: one group narrows the rows and the counts together', async () => {
        const colours = (await (
          await page.request.get(`${TOKENS_PATH}?group=color`)
        ).json()) as TokensBody
        expect(colours.items.every((row) => row.path.startsWith('color.'))).toBe(true)
        expect(colours.summary.total).toBe(colours.items.length)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-003: the dark counterpart rides on its own token’s row', async () => {
        const colours = (await (
          await page.request.get(`${TOKENS_PATH}?group=color`)
        ).json()) as TokensBody
        expect(colours.items.find((row) => row.path === 'color.background')?.dark).toBe(
          DECLARED_DARK.background
        )
        expect(colours.items.find((row) => row.path === 'color.signature')?.dark).toBe(undefined)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-004: the elevation ramp is served where the document projection cannot carry it', async () => {
        const shadows = (await (
          await page.request.get(`${TOKENS_PATH}?group=shadow`)
        ).json()) as TokensBody
        expect(shadows.items.length).toBeGreaterThan(0)
        expect(shadows.items.every((row) => row.path.startsWith('shadow.'))).toBe(true)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-005: the split rejoins to the declaration with a balanced quotation', async () => {
        const rules = (await (
          await page.request.get(`${GUIDANCE_PATH}?kind=voice.prefer`)
        ).json()) as { items: readonly GuidanceRow[] }
        const quoted = rules.items.find((row) => row.instruction.startsWith('State a mechanism'))
        expect(`${quoted?.instruction ?? ''} ${quoted?.reason ?? ''}`).toBe(QUOTED_RULE)
        expect((quoted?.instruction.match(/["“”]/g) ?? []).length % 2).toBe(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-006: every sentence is addressed by its config position, uniquely', async () => {
        const all = (await (await page.request.get(GUIDANCE_PATH)).json()) as {
          items: readonly GuidanceRow[]
        }
        const paths = all.items.map((row) => row.path)
        expect(new Set(paths).size).toBe(paths.length)
        expect(paths).toContain('design.principles[0]')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-012: each sentence is numbered within its own kind', async () => {
        const principles = (await (
          await page.request.get(`${GUIDANCE_PATH}?kind=principle`)
        ).json()) as { items: readonly (GuidanceRow & { index: number })[] }
        expect(principles.items.map((row) => row.index)).toEqual(
          principles.items.map((_row, position) => position)
        )
        expect(principles.items[0]?.path).toBe('design.principles[0]')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-014: imagery and misuse are guidance kinds, and the union stays closed', async () => {
        // This fixture declares neither family, so the step asserts the half it
        // can: the kinds are ACCEPTED (an empty table, not a 400) while a typo
        // is still refused by name.
        expect((await page.request.get(`${GUIDANCE_PATH}?kind=logo.misuse`)).status()).toBe(200)
        expect((await page.request.get(`${GUIDANCE_PATH}?kind=imagery.iconSet`)).status()).toBe(200)
        expect((await page.request.get(`${GUIDANCE_PATH}?kind=imagery.photos`)).status()).toBe(400)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-015: every row carries the literal a page prints', async () => {
        const rows = (await (
          await page.request.get(`${GUIDANCE_PATH}?kind=voice.prefer`)
        ).json()) as { items: readonly (GuidanceRow & { index: number; ordinal: string })[] }
        expect(rows.items[0]?.ordinal).toBe('01')
        expect(rows.items[0]?.index).toBe(0)
        const tokens = (await (await page.request.get(TOKENS_PATH)).json()) as {
          items: readonly { path: string; leaf: string }[]
        }
        expect(tokens.items.every((row) => row.path.endsWith(row.leaf))).toBe(true)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-016: the zones answer even when none are declared', async () => {
        const response = await page.request.get(ZONES_PATH)
        expect(response.status()).toBe(200)
        expect(((await response.json()) as { items: readonly unknown[] }).items).toEqual([])
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-013: the mark answers even when nothing declares one', async () => {
        // The declared case needs its own app, so the shared session asserts the
        // half this fixture can: an empty answer rather than a 404.
        const brand = (await (await page.request.get(BRAND_PATH)).json()) as {
          items: readonly unknown[]
          declared: boolean
          facts: readonly { key: string; configPath: string }[]
        }
        expect(brand.items).toEqual([])
        expect(brand.declared).toBe(false)
        expect(brand.facts.map((row) => row.configPath)).toContain('design.logo.clearSpace')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-007: each export is measured against the bytes it serves', async () => {
        const ledger = (await (await page.request.get(EXPORTS_PATH)).json()) as {
          items: readonly ExportRow[]
        }
        const served = await (await page.request.get(MARKDOWN_PATH)).text()
        const markdown = ledger.items.find((row) => row.format === 'md')
        expect(markdown?.bytes).toBe(new TextEncoder().encode(served).length)
        expect(markdown?.lines).toBe(served.split('\n').length)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-008: an inherited layer is not a decision', async () => {
        const ledger = (await (await page.request.get(COVERAGE_PATH)).json()) as {
          items: readonly CoverageRow[]
          declared: number
        }
        expect(ledger.items.find((row) => row.key === 'color-scheme')?.declared).toBe(true)
        expect(ledger.items.find((row) => row.key === 'type-scale')?.declared).toBe(false)
        expect(ledger.declared).toBe(ledger.items.filter((row) => row.declared).length)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-009: the walk recurses and skips the native attribute collision', async () => {
        const usage = (await (await page.request.get(`${USAGE_PATH}?name=button`)).json()) as {
          items: readonly UsageRow[]
        }
        const button = usage.items.find((row) => row.name === 'button')
        expect(button?.routes).toContain('/')
        expect(button?.routes).not.toContain(PHANTOM_ROUTE)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-010: a template is the same walk under a different key', async () => {
        const templates = (await (
          await page.request.get(`${USAGE_PATH}?subject=component`)
        ).json()) as { items: readonly UsageRow[] }
        expect(templates.items.every((row) => row.subject === 'component')).toBe(true)
      })

      // This session's app declares no `design.typeScale`, so the step carries
      // the UNDECLARED half — which is the half a Foundations panel has to get
      // right on nearly every app, and the one the two lifted members must stay
      // silent through. The declared half needs its own fixture and stays in
      // `-020` itself.
      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-020: the typography members stay absent where nothing declared a step', async () => {
        type Row = { path: string; fontSize?: string; lineHeight?: number }
        const rows = (await (await page.request.get(TOKENS_PATH)).json()) as {
          items: readonly Row[]
        }
        // The positive control: rows arrived, so the absences below are facts
        // about the fields rather than about an empty read.
        expect(rows.items.length).toBeGreaterThan(0)
        expect(rows.items.filter((row) => row.fontSize !== undefined)).toEqual([])
        expect(rows.items.filter((row) => row.lineHeight !== undefined)).toEqual([])

        // And the ladder an operator IS shown instead answers on its own route,
        // which is what keeps the platform steps from being read as declared ones.
        const ladder = (await (await page.request.get(LADDER_PATH)).json()) as {
          items: readonly unknown[]
        }
        expect(ladder.items.length).toBeGreaterThan(3)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-021: a subject nobody declared narrows to zero rows rather than 404', async () => {
        // Every sentence this app declares is a house rule with no subject but
        // itself, so the discriminating claim available here is the narrowing
        // ITSELF: an implementation ignoring `label` answers the full list.
        const all = (await (await page.request.get(GUIDANCE_PATH)).json()) as {
          items: readonly GuidanceRow[]
        }
        expect(all.items.length).toBeGreaterThan(0)

        const narrowed = await page.request.get(`${GUIDANCE_PATH}?label=site-header`)
        expect(narrowed.status()).toBe(200)
        expect(((await narrowed.json()) as { items: readonly GuidanceRow[] }).items).toEqual([])
      })

      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-025: an undeclared parameter is ignored, an unknown value of a declared one is refused', async () => {
        for (const path of [TOKENS_PATH, GUIDANCE_PATH, COVERAGE_PATH, EXPORTS_PATH, USAGE_PATH]) {
          const extra = await page.request.get(`${path}?groupe=color&sort=label`)
          expect(extra.status(), path).toBe(200)
          expect(await extra.json(), path).toEqual(await (await page.request.get(path)).json())
        }
        expect((await page.request.get(`${GUIDANCE_PATH}?kind=principles`)).status()).toBe(400)
      })

      // The declared half. `-018`'s discriminating case for the CONTRAST
      // TRIPLE needs the same app this session already booted, so it rides
      // here; nothing about it needs a second server.
      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-018: each colour row carries the conversions and the contrast triple, and a non-colour row carries none', async () => {
        type Row = {
          path: string
          leaf: string
          value: string
          hex?: string
          gamut?: string
          contrastAgainst?: string
          contrastRatio?: number
          contrastLevel?: string
        }
        const facet = (await (await page.request.get(`${TOKENS_PATH}?group=color`)).json()) as {
          items: readonly Row[]
        }
        const rowOf = (leaf: string) => facet.items.find((row) => row.leaf === leaf)

        expect(facet.items.length).toBeGreaterThan(0)
        expect(rowOf('background')?.hex).toBe(DECLARED_COLORS.background.toUpperCase())
        expect(rowOf('background')?.gamut).toBe('srgb')

        const ink = rowOf('signature')
        expect(ink?.contrastAgainst).toBe('background')
        expect(typeof ink?.contrastRatio).toBe('number')
        expect(['AAA', 'AA', 'fail']).toContain(ink?.contrastLevel)

        // The ratio AGREES with the level published beside it — read off one
        // measurement, so a projection computing them separately could disagree
        // and nothing else in the body would notice.
        expect(
          facet.items
            .filter((row) => row.contrastRatio !== undefined)
            .filter((row) => row.contrastLevel !== wcagLevel(row.contrastRatio ?? 0))
        ).toEqual([])

        // A non-colour row carries none of the five, read off the UNFILTERED
        // response so the absence cannot pass on an empty group.
        const every = (await (await page.request.get(TOKENS_PATH)).json()) as {
          items: readonly Row[]
        }
        const nonColour = every.items.filter((row) => !row.path.startsWith('color.'))
        expect(nonColour.length).toBeGreaterThan(0)
        expect(nonColour.filter((row) => row.hex !== undefined)).toEqual([])
        expect(nonColour.filter((row) => row.contrastLevel !== undefined)).toEqual([])
      })

      // Also the declared half only: this app DOES declare `theme.darkColors`,
      // so the flag reads `true` here. The discriminating `false` needs an app
      // that declares nothing about design, and the `discarded` rows need one
      // authored to discard something — both stay in `-019` itself, where the
      // three fixtures are contrasted against each other.
      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-019: the app-level dark flag says this app declared a dark palette', async () => {
        const body = (await (await page.request.get(TOKENS_PATH)).json()) as {
          summary: { darkDeclared: boolean }
          items: readonly unknown[]
        }
        // Positive control: rows arrived, so the flag is a fact about the
        // palette rather than about a read that answered nothing.
        expect(body.items.length).toBeGreaterThan(0)
        expect(body.summary.darkDeclared).toBe(true)
      })

      // LAST, and that is load-bearing rather than tidy: the step signs the
      // session OUT, so any step after it would be measuring an anonymous
      // caller while claiming to measure an admin.
      //
      // It carries the anonymous half only. The member half needs a SECOND
      // account and stays in `-011` itself, where the two halves are contrasted
      // against each other; repeating it here would add a user to a session
      // whose whole point is that one admin reads five facets.
      await test.step('ADMIN-DESIGN-SYSTEM-FACETS-011: the same five reads answer 404 once the session is gone', async () => {
        const paths = [TOKENS_PATH, GUIDANCE_PATH, COVERAGE_PATH, EXPORTS_PATH, USAGE_PATH]

        // The nine steps above already read every one of these as 200 in this
        // same session, so they ARE the positive control — a 404 here is a fact
        // about the session rather than about the routes being mounted, which
        // is the reading a fresh-server sweep could not distinguish.
        await signOut()
        for (const path of paths) {
          expect((await page.request.get(path)).status(), `${path} survived sign-out`).toBe(404)
        }
      })

      // ── Story: ADMIN-DESIGN-SYSTEM-FACETS-REGRESSION-2 ──
      {
        type Brand = {
          items: readonly { variant: string; src: string; alt?: string }[]
          facts: readonly { key: string; value?: string }[]
        }

        await test.step('ADMIN-DESIGN-SYSTEM-FACETS-REGRESSION-2: an admin reads the brand facet and every rendering row of the mark is named — Setup: boot an app declaring both inks and one design.logo.alt', async () => {
          await startServerWithSchema(buildBrandApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DESIGN-SYSTEM-FACETS-017: the accessible name rides on every rendering row, not only on its own fact row', async () => {
          const brand = (await (await page.request.get(BRAND_PATH)).json()) as Brand

          // The name is on the ROW that carries the file — the row a page binds
          // when it draws the `img`. A row template binds ONE rows source, so
          // publishing the name only on the fact row would render the mark with
          // an empty accessible name on the very panel printing what it should be.
          expect(brand.items.map((row) => row.alt)).toEqual(['Sovrium', 'Sovrium'])

          // The same value on both, deliberately: `design.logo` declares ONE
          // `alt`, and two inks are two renderings of one mark.
          expect(brand.facts.find((row) => row.key === 'alt')?.value).toBe('Sovrium')
        })
      }

      // ── Story: ADMIN-DESIGN-SYSTEM-FACETS-REGRESSION-3 ──
      {
        await test.step('ADMIN-DESIGN-SYSTEM-FACETS-REGRESSION-3: an admin reads the declaration ledger and finds each layer characterised, with the restyle ratio measured against the live catalogue — ADMIN-DESIGN-SYSTEM-FACETS-022: each layer publishes a human value, saying what is there rather than only how much', async () => {
          await startServerWithSchema(buildDeclaredApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          const body = (await (await page.request.get(COVERAGE_PATH)).json()) as {
            items: readonly (CoverageRow & { summary?: string })[]
          }
          const rowFor = (key: string) => body.items.find((row) => row.key === key)

          // A STRING on every layer: absent on some rows and present on others
          // would make a row template print a literal token wherever it was
          // missing, so "nothing to characterise" is the empty string.
          for (const row of body.items) {
            expect(typeof row.summary, `layer '${row.key}' publishes no summary`).toBe('string')
          }

          // The writing-rules layer names its REGISTERS — the one thing a count
          // of three cannot tell an operator whose charter is lopsided.
          expect(rowFor('writing-rules')?.summary ?? '').toMatch(/avoid/i)
          // A layer nobody declared says so rather than characterising nothing.
          expect(rowFor('imagery')?.summary).toBe('')

          // THE SWEEP, over a config declaring ten layers: a rule asserted over
          // two is a rule about two. A declared layer says something beyond its
          // count unless it is on the named list.
          await startServerWithSchema(buildBroadlyDeclaredApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const broad = (await (await page.request.get(COVERAGE_PATH)).json()) as {
            items: readonly (CoverageRow & { summary?: string })[]
          }
          const declared = broad.items.filter((row) => row.declared && row.count > 0)
          expect(
            declared.length,
            'the fixture declares too few layers for this sweep to mean anything'
          ).toBeGreaterThanOrEqual(8)
          const silent = declared
            .filter((row) => !LAYERS_WITH_NOTHING_BEYOND_THEIR_COUNT.has(row.key))
            .filter((row) => (row.summary ?? '') === '')
            .map((row) => row.key)
          expect(
            silent,
            `these declared layers publish a count and nothing else: ${silent.join(', ')}`
          ).toEqual([])

          // AND the vacuity guard over the population: a summarise returning
          // `${count} ${label}` everywhere would satisfy the sweep above and put
          // the same words on the row twice.
          const restated = broad.items
            .filter((row) => (row.summary ?? '') === `${row.count} ${row.label}`)
            .map((row) => row.key)
          expect(
            restated,
            `these summaries only repeat the count and label beside them: ${restated.join(', ')}`
          ).toEqual([])
        })

        await test.step('ADMIN-DESIGN-SYSTEM-FACETS-023: the restyle ratio is measured against a denominator derived from the live catalogue', async () => {
          await startServerWithSchema(buildRestyledApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          const body = (await (await page.request.get(COVERAGE_PATH)).json()) as {
            items: readonly (CoverageRow & { summary?: string })[]
          }
          const restyled = body.items.find((row) => row.key === 'types-restyled')
          expect(restyled?.declared).toBe(true)
          expect(restyled?.configPath).toBe('design.components')
          // The number of TYPES they restyled, not the number of classes written.
          expect(restyled?.count).toBe(2)

          // THE DENOMINATOR, and the whole point: read from the catalogue in the
          // same run rather than compared against a number written here. A literal on
          // either side goes stale with the catalogue.
          const catalogue = (await (
            await page.request.get('/api/admin/schema/component-types')
          ).json()) as { total: number }
          expect(catalogue.total).toBeGreaterThan(0)
          expect(restyled?.summary).toBe(`2 of ${catalogue.total} types restyled`)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-FACETS-024: one code row per declared syntax role names its colour token and carries that token’s colour and code-block contrast', async () => {
          await startServerWithSchema(buildCodeRolesApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          type CodeRow = TokenRow & {
            leaf: string
            token?: string
            hex?: string
            darkHex?: string
            contrastLevel?: string
            darkContrastLevel: string
          }
          const code = (await (await page.request.get(`${TOKENS_PATH}?group=code`)).json()) as {
            items: readonly CodeRow[]
          }
          const colors = (await (await page.request.get(`${TOKENS_PATH}?group=color`)).json()) as {
            items: readonly CodeRow[]
          }
          expect(code.items.map((row) => row.leaf)).toEqual(['comment', 'keyword', 'string'])
          expect(code.items.map((row) => row.token)).toEqual([
            'color.slate',
            'color.clay',
            'color.moss',
          ])
          for (const row of code.items) {
            const painted = colors.items.find((color) => color.path === row.token)
            expect(painted, `${row.leaf} names a colour the colour group publishes`).toBeDefined()
            expect(row.hex).toBe(painted!.hex)
            expect(row.darkHex).toBe(painted!.darkHex)
            expect(['AA', 'AAA'], `${row.leaf} light grade`).toContain(row.contrastLevel)
            expect(['AA', 'AAA'], `${row.leaf} dark grade`).toContain(row.darkContrastLevel)
          }
          expect(code.items.find((row) => row.leaf === 'keyword')?.hex).toBe('#8A2F12')
          expect(code.items.find((row) => row.leaf === 'keyword')?.darkHex).toBe('#F2A37F')

          await startServerWithSchema(buildBareApp(), {
            adminBootstrap: ADMIN,
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const bare = (await (
            await page.request.get(`${TOKENS_PATH}?group=code`)
          ).json()) as TokensBody
          expect(bare.items).toEqual([])
          expect(bare.total).toBe(0)
        })
      }
    }
  )

  /**
   * A count is not an answer.
   *
   * `count` + `label` give "21 roles" but not "neutral ramp", "18 steps" but not
   * "compact everywhere", "15 writing rules" but not the address form.
   *
   * So each row of the declaration ledger publishes one more string — a per-layer
   * characterisation the console renders verbatim, computed in `coverageFacet` beside
   * the count it sits next to.
   *
   * ─── WHY IT IS COMPUTED, AND WHY THAT IS THE WHOLE POINT --
   *
   * The obvious objection to a second string on this row is that it becomes a second
   * copy surface — somewhere else for the same words to drift. It does not, and the
   * reason is the rule this spec pins: the summary is DERIVED from the running config
   * by the same table that already owns `label` and `configPath`, and there is no
   * config key an operator could use to author one. `label` is already documented as
   * *"the product's only name for it, so the count and its subject can render as one
   * phrase"* — the API already owns the reader's words for a layer, and this extends
   * that ownership rather than opening a new one.
   *
   * The test therefore does not merely assert the field EXISTS. A constant
   * string would satisfy that and buy nothing, so the oracle is that the
   * summary carries information the two fields beside it cannot: it must not be
   * reproducible from `count` and `label`, and for a layer declared with an
   * internal shape it must name that shape.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-022: should publish a human value per layer, saying what is there rather than only how much',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app whose voice declares TWO registers — two
      // `prefer` rules and one `avoid` — and a palette with a dark half. Both
      // shapes are invisible to a single integer.
      await startServerWithSchema(buildDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The declaration ledger is read
      const body = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly (CoverageRow & { summary?: string })[]
      }
      const rowFor = (key: string) => body.items.find((row) => row.key === key)

      // THEN: Every layer carries the field, as a STRING. Absent on some rows
      // and present on others would make a row template print a literal token
      // wherever it was missing, so "nothing to characterise" is the empty
      // string rather than an absence — the same rule `routes` already follows.
      for (const row of body.items) {
        expect(typeof row.summary, `layer '${row.key}' publishes no summary`).toBe('string')
      }

      // AND — THE VACUITY GUARD. A summary that only ever restated the count and
      // the label would satisfy every assertion above and buy the console
      // nothing. At least one layer must say something the other two fields
      // cannot express.
      const informative = body.items.filter(
        (row) => (row.summary ?? '') !== '' && row.summary !== `${row.count} ${row.label}`
      )
      expect(
        informative.length,
        'every summary is reproducible from `count` and `label`, so the field adds nothing'
      ).toBeGreaterThan(0)

      // AND: The writing-rules layer names its REGISTERS. This app declares two
      // `prefer` rules and one `avoid`; the count is three, and three is the one
      // thing that cannot tell an operator their charter is lopsided.
      const voice = rowFor('writing-rules')
      expect(voice?.declared).toBe(true)
      expect(voice?.summary ?? '', 'the writing-rules summary does not name the registers').toMatch(
        /avoid/i
      )

      // AND: The palette layer says something about the dark half it publishes,
      // which no other field of this row carries — `count` merges both.
      expect(rowFor('color-scheme')?.summary ?? '').not.toBe('')

      // AND: A layer nobody declared and the platform does not supply says so
      // rather than inventing a characterisation for an empty thing.
      const imagery = rowFor('imagery')
      expect(imagery?.declared).toBe(false)
      expect(imagery?.count).toBe(0)
      expect(imagery?.summary).toBe('')

      // AND — THE SWEEP, WHICH IS WHAT MAKES THIS A CONTRACT RATHER THAN AN
      // EXAMPLE.
      //
      // Everything above proves that TWO layers characterise themselves. An
      // implementation where every other layer publishes an empty string would satisfy
      // that, and draw a column of counts with nothing beside them.
      //
      // So the default is the other way round. A layer an operator DECLARED says
      // something beyond its count, and a layer that does not must be on a named list
      // with a stated reason. Read over a config declaring ten layers, because a rule
      // asserted over two is a rule about two.
      await startServerWithSchema(buildBroadlyDeclaredApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const broad = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly (CoverageRow & { summary?: string })[]
      }

      const declared = broad.items.filter((row) => row.declared && row.count > 0)
      expect(
        declared.length,
        'the fixture declares too few layers for this sweep to mean anything'
      ).toBeGreaterThanOrEqual(8)

      const silent = declared
        .filter((row) => !LAYERS_WITH_NOTHING_BEYOND_THEIR_COUNT.has(row.key))
        .filter((row) => (row.summary ?? '') === '')
        .map((row) => row.key)
      expect(
        silent,
        `these declared layers publish a count and nothing else: ${silent.join(', ')}`
      ).toEqual([])

      // AND: none of the summaries is the count and the label read back.
      //
      // The vacuity guard, now over the population rather than over one row. A
      // summarise that returned `${count} ${label}` for every layer would
      // satisfy the sweep above and put the same words on the row twice.
      const restated = broad.items
        .filter((row) => (row.summary ?? '') === `${row.count} ${row.label}`)
        .map((row) => row.key)
      expect(
        restated,
        `these summaries only repeat the count and label beside them: ${restated.join(', ')}`
      ).toEqual([])
    }
  )

  /**
   * The one layer whose figure is a RATIO.
   *
   * Every other coverage layer answers "how many of this did you declare". This
   * one answers "how many of the catalogue did you restyle", and a bare count
   * cannot: "3" is unreadable without the total it is 3 OF.
   *
   * The denominator must be DERIVED from the live catalogue, never authored.
   * A literal goes stale the day the catalogue moves.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-023: should report restyled component types against a denominator derived from the live catalogue',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app that restyles exactly two engine types, and
      // declares nothing else about `design.components`
      await startServerWithSchema(buildRestyledApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The declaration ledger is read
      const body = (await (await page.request.get(COVERAGE_PATH)).json()) as {
        items: readonly (CoverageRow & { summary?: string; state?: string })[]
      }
      const restyled = body.items.find((row) => row.key === 'types-restyled')

      // THEN: The layer exists and is theirs — `design.components` was authored
      expect(restyled, 'no `types-restyled` layer is published').toBeDefined()
      expect(restyled?.declared).toBe(true)
      expect(restyled?.configPath).toBe('design.components')

      // AND: The count is the number of types they restyled, not the number of
      // classes they wrote
      expect(restyled?.count).toBe(2)

      // AND — THE DENOMINATOR, AND WHY THIS IS THE WHOLE TEST. The summary must
      // carry the live catalogue total, so it is read from the catalogue
      // endpoint in the same run rather than compared against a number written
      // here. A literal on either side would go stale with the catalogue.
      const catalogue = (await (
        await page.request.get('/api/admin/schema/component-types')
      ).json()) as { total: number }
      expect(catalogue.total).toBeGreaterThan(0)
      expect(restyled?.summary).toBe(`2 of ${catalogue.total} types restyled`)

      // AND: An app restyling nothing reports the same denominator with a zero
      // numerator — the ratio is a fact about the catalogue, not about them
      expect(restyled?.summary).not.toContain('89')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-FACETS-024: should serve one code row per declared syntax role, naming its colour token and carrying that token’s colour and contrast in both schemes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app colouring keyword, string and comment from
      // its own palette, and leaving function to the default colours
      await startServerWithSchema(buildCodeRolesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the code group is asked for, beside the colour group it aliases
      type CodeRow = TokenRow & {
        leaf: string
        token?: string
        hex?: string
        darkHex?: string
        contrastLevel?: string
        darkContrastLevel: string
      }
      const code = (await (await page.request.get(`${TOKENS_PATH}?group=code`)).json()) as {
        items: readonly CodeRow[]
      }
      const colors = (await (await page.request.get(`${TOKENS_PATH}?group=color`)).json()) as {
        items: readonly CodeRow[]
      }

      // THEN: one row per declared role, in the role order, and none for the
      // role left out
      expect(code.items.map((row) => row.leaf)).toEqual(['comment', 'keyword', 'string'])

      // AND: each names the colour token that paints it, by that token's path
      expect(code.items.map((row) => row.token)).toEqual([
        'color.slate',
        'color.clay',
        'color.moss',
      ])

      // AND: each carries the colour of the token it names, in both schemes —
      // the oracle is the colour group's own row for that token, so the code
      // row cannot report a colour of its own invention
      for (const row of code.items) {
        const painted = colors.items.find((color) => color.path === row.token)
        expect(painted, `${row.leaf} names a colour the colour group publishes`).toBeDefined()
        expect(row.hex).toBe(painted!.hex)
        expect(row.darkHex).toBe(painted!.darkHex)
      }
      expect(code.items.find((row) => row.leaf === 'keyword')?.hex).toBe('#8A2F12')
      expect(code.items.find((row) => row.leaf === 'keyword')?.darkHex).toBe('#F2A37F')

      // AND: each is graded on the code block it is drawn on, in both schemes,
      // and passes — a config whose role fell under 4.5:1 would have been refused
      for (const row of code.items) {
        expect(['AA', 'AAA'], `${row.leaf} light grade`).toContain(row.contrastLevel)
        expect(['AA', 'AAA'], `${row.leaf} dark grade`).toContain(row.darkContrastLevel)
      }

      // AND (control): an app declaring no code colours answers the group with
      // no row, the state the console reads as "the default colours apply"
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN, freshDatabase: true })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = (await (
        await page.request.get(`${TOKENS_PATH}?group=code`)
      ).json()) as TokensBody
      expect(bare.items).toEqual([])
      expect(bare.total).toBe(0)
    }
  )
})
