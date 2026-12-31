/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the VOICE page of the design-system console
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-VOICE
 * Source: src/admin/config/pages/design-system/voice.ts
 *
 * The criteria are `-018`, `-044`, `-088`..`-092`.
 *
 * ─── WHAT THIS FILE OWNS ────────────────────────────────────────────────────
 *
 * The rules a WRITER follows: what this app believes, how it addresses a
 * reader, what it refuses to say, and how its register moves per moment and per
 * zone. An author asking "what may I paint this?" and one asking "how do I word
 * this?" are two people on two different days, which is why colour roles and imagery
 * are in `brand.spec.ts` and these are here.
 *
 * ─── `-092` SWEEPS BOTH GUIDANCE PAGES, AND LIVES HERE ──────────────────────
 *
 * It asserts across Brand AND Voice that no worked example is drawn, so it needs
 * `BRAND_PATH` and `buildImageryOnlyApp` even though it is a Voice criterion. A sweep
 * belongs to one story or it belongs to none; splitting it per page would leave a
 * worked example added to one page alone uncovered by construction, which is the whole
 * reason it is a sweep.
 */
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'voice-admin@example.com',
  password: 'AdminPass123!',
  name: 'Voice Admin',
}

const CONSOLE_PATH = '/_admin/design-system'

/**
 * The Voice page of the console.
 *
 * The two `getComputedStyle` helpers — `paintedColors` and `computedValues` — take a
 * SELECTOR and walk that element's own subtree, and every call site passes a
 * `design-system-state-*` testid that the page renders inside the app scope, so they
 * read paint out of the operator's subtree. A root read would answer about SOVRIUM's
 * chrome theme instead: on a console page the operator's tokens are emitted under
 * `[data-design-app-scope]`.
 */
const VOICE_PATH = `${CONSOLE_PATH}/voice`
const EXPORT_PATH = '/api/admin/design-system.json'

/** The `$extensions` namespace the Sovrium guidance layer rides in. */
const EXTENSION_KEY = 'com.sovrium.design-system'

/** The Brand page — `-092`'s second guidance page. */
const BRAND_PATH = `${CONSOLE_PATH}/brand`

/**
 * The declared palette, light and dark, chosen so every pair is loud and
 * unambiguous. `signature` is the important one: it is NOT a key in
 * `COLOR_TO_SV_TOKEN`, so it is exactly the class of token a fixed list of roles cannot
 * paint — an app's own brand accent.
 */
const LIGHT = {
  background: '#ff0000',
  foreground: '#0000ff',
  primary: '#ff00ff',
  error: '#dd0022',
  signature: '#4a5c3f',
} as const

const RGB = {
  lightBackground: 'rgb(255, 0, 0)',
  darkBackground: 'rgb(0, 17, 51)',
  darkPrimary: 'rgb(51, 255, 153)',
  signature: 'rgb(74, 92, 63)',
  error: 'rgb(221, 0, 34)',
} as const

/** The four voice moments the page renders as LIVE states. */
const TONE = {
  empty: 'Nothing here yet. Add your first contact to get started.',
  loading: 'Fetching your contacts. This takes a moment on a cold instance.',
  error: 'That contact could not be saved. Check the email field, then try again.',
  success: 'Contact saved. It is visible to everyone on your team.',
} as const

/**
 * An app declaring a palette and a tone rule for each of the five moments.
 *
 * Purpose-built rather than reusing the Foundations fixture. That app declares spacing,
 * radii, shadows, breakpoints, fonts and a dark palette, and this criterion reads none
 * of them — it reads the five tone lines and the ERROR COLOUR, because its
 * discriminating assertion is that the error moment is painted in the error role rather
 * than set in body copy like every other sentence on the page.
 *
 * The palette is carried whole rather than trimmed to `error` alone: a voice
 * preview rendered against a one-colour theme is not the surface an operator
 * reads, and the spare roles cost nothing.
 */
const buildVoiceToneApp = () => ({
  name: 'voice-tone',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { ...LIGHT },
    voice: {
      pronoun: 'you',
      tone: { ...TONE, destructive: 'Deleting 3 contacts. This cannot be undone.' },
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { className: 'bg-background text-foreground', 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})

/**
 * The imagery rules of an app whose `design` key declares NOTHING ELSE.
 *
 * Every string is distinctive enough that finding it on the page cannot be a
 * coincidence with boilerplate copy.
 */
const IMAGERY = {
  iconSet: 'Phosphor (regular weight)',
  principles: ['Show the product working, never a metaphor for it.'],
  photography: ['No stock photography, ever.'],
  patterns: ['A single paper-grain texture at 4% opacity, one surface per screen.'],
} as const

/**
 * An app declaring `design.imagery` and NO other guidance key.
 *
 * The shape is the whole point. This app declares a considered imagery policy and
 * nothing else, so an emptiness check that lists a few keys by hand would tell it that
 * it declared nothing. It is also a realistic app: a brand with an icon set and a
 * photography rule but no written voice is common.
 */
const buildImageryOnlyApp = () => ({
  name: 'imagery-only',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    imagery: {
      iconSet: IMAGERY.iconSet,
      principles: [...IMAGERY.principles],
      photography: [...IMAGERY.photography],
      patterns: [...IMAGERY.patterns],
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})

/**
 * The same app with a voice of one word. The Voice page is served only where
 * the app declares `design.voice`, so a spec reading what that page says about
 * UNDECLARED voice keys needs the key itself present and nothing under it.
 */
const withBareVoice = <T extends { readonly design: Readonly<Record<string, unknown>> }>(
  app: T
): T => ({ ...app, design: { ...app.design, voice: { pronoun: 'you' } } })

/**
 * One app voice and one zone that departs from it.
 *
 * The shape is chosen so the two failure modes are DISTINGUISHABLE on the page.
 *
 *  - The portal zone overrides `pronoun` and `avoid` and says nothing about
 *    `prefer`. Under the declared per-FIELD semantics its effective `prefer` is
 *    still the app's; under whole-object replacement it would be nothing. A
 *    fixture where the zone restated every field could not tell those apart.
 *  - The marketing zone declares NO `voice` at all, so it is a zone that does
 *    not differ — the control on "which zones differ", which a render that
 *    simply prints the `zones` array would get wrong.
 *
 * Every string is distinctive enough that finding it on the page cannot be a
 * coincidence with boilerplate copy, and the two pronouns are different words
 * rather than different casings so `toContainText` cannot match the wrong one.
 */
const BASE_VOICE = {
  pronoun: 'you',
  prefer: ['Lead a CTA with its verb: Deploy, Save, Delete.'],
  avoid: ['No unverifiable percentages in a headline.'],
} as const

/**
 * Three RANKED convictions. The ranking is the point: `-088` asserts the
 * ordinals are bound to their own rows, which a one-principle fixture cannot
 * distinguish from a page that prints `01` beside everything.
 */
const VOICE_PRINCIPLES = [
  'Restraint over ornament, on every surface.',
  'The visitor is the hero and the product is the guide.',
  'If an idea needs decoration to land, it is not yet understood.',
] as const

/**
 * Two writing rules, each an instruction followed by its reason — the shape
 * every entry in a public website's own `prefer` is written in.
 *
 * `quoted` is the one that matters. Its first sentence-ending period sits
 * INSIDE a quotation, so a naive split-on-first-period cuts the line mid-quote
 * and produces an instruction carrying one unbalanced `"`. That is the exact
 * shape of the shipped entry beginning "State a mechanism the reader can
 * check:", and it is why `-089` asserts a quote-balance invariant rather than
 * trusting the split.
 */
const VOICE_RULES = {
  simple: 'Lead a CTA with its verb. A verb tells the reader what happens next.',
  quoted:
    'State a mechanism the reader can check: "Sovrium runs the application. On your own ' +
    'infrastructure." A mechanism reads as a fact, and a figure nobody can reproduce reads as a claim.',
} as const

/** An app whose writing rules each carry their reason in the same declared line. */
const buildRationaleVoiceApp = () => ({
  name: 'rationale-voice',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    voice: {
      pronoun: 'you',
      prefer: [VOICE_RULES.simple, VOICE_RULES.quoted],
      avoid: ['Never an exclamation mark in product chrome. It reads as a sales voice.'],
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})

/**
 * The heading every "Not configured" card carries, VERBATIM.
 *
 * A guidance page never stands in for an undeclared key by DRAWING one: a page whose
 * entire claim is that everything on it was read from the operator's config cannot also
 * carry Sovrium's copy, however well captioned. It draws a dashed card naming the key
 * that is not configured, with a link to the article that explains it.
 *
 * So `-092` asserts there is no demonstration, and that each undeclared key says so in
 * its own name. The absence is guarded by the cards: a page that failed to render
 * satisfies "no worked examples" for free.
 */
const expectNotConfiguredCard = async (scope: Locator, configKey: string): Promise<void> => {
  const card = scope.locator(`[data-design-not-configured="${configKey}"]`)
  await expect(card, `no 'Not configured' card for ${configKey}`).toHaveCount(1)
  await expect(card, `the ${configKey} card does not name its state`).toContainText(
    /not configured/i
  )
  // The way OUT of the card, and the half a caption never had: an undeclared
  // key is only actionable if the reader can find out what declaring it does.
  await expect(
    card.getByRole('link'),
    `the ${configKey} card offers no link to the article that explains it`
  ).toHaveCount(1)
  await expect(
    scope.locator('[data-design-worked-example]'),
    `${configKey} still draws a worked example beside its 'Not configured' card`
  ).toHaveCount(0)
}

const PORTAL_VOICE = {
  pronoun: 'vous',
  avoid: ['No marketing superlatives behind auth.'],
} as const

const ZONES = {
  portal: { pattern: '/portal/*', zone: 'product' },
  marketing: { pattern: 'everything else', zone: 'marketing' },
} as const

/**
 * An app whose `design.voice` has a per-zone override.
 *
 * Two zones, one overriding the voice and one inheriting it, is the shape a
 * REAL two-register app takes, not a synthetic minimum.
 *
 * The portal pronoun deliberately differs from the app pronoun: rule 5a refuses
 * a zone override that merely restates `design.voice.pronoun`, so a fixture
 * that repeated `you` would fail at decode rather than at the console.
 */
const buildZonedVoiceApp = () => ({
  name: 'zoned-voice',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    // Three RANKED principles, which `-088` needs and which no existing assertion on
    // this fixture reads.
    principles: [...VOICE_PRINCIPLES],
    voice: {
      pronoun: BASE_VOICE.pronoun,
      prefer: [...BASE_VOICE.prefer],
      avoid: [...BASE_VOICE.avoid],
    },
    zones: [
      {
        pattern: ZONES.portal.pattern,
        zone: ZONES.portal.zone,
        voice: { pronoun: PORTAL_VOICE.pronoun, avoid: [...PORTAL_VOICE.avoid] },
      },
      {
        pattern: ZONES.marketing.pattern,
        zone: ZONES.marketing.zone,
      },
    ],
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})

/** The DTCG document the console is supposed to be a rendering of. */
const fetchDocument = async (page: Page): Promise<Record<string, never>> => {
  const response = await page.request.get(EXPORT_PATH)
  expect(response.status()).toBe(200)
  return (await response.json()) as Record<string, never>
}

/**
 * Every computed background colour inside a specimen, the element itself
 * included.
 *
 * Reads a SUBTREE rather than a single node on purpose: which descendant
 * carries the paint is an implementation choice, while "this colour appears
 * somewhere inside this specimen" is the claim. The one place a single node is
 * asserted instead is the swatch, where the element identity is load-bearing.
 */
const paintedColors = (page: Page, selector: string): Promise<readonly string[]> =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => [
      ...new Set(
        [element, ...element.querySelectorAll('*')].map(
          (node) => globalThis.getComputedStyle(node).backgroundColor
        )
      ),
    ])

/** Every computed value of one CSS property inside a specimen. */
const computedValues = (
  page: Page,
  selector: string,
  property: string
): Promise<readonly string[]> =>
  page
    .locator(selector)
    .first()
    .evaluate(
      (element, name) => [
        ...new Set(
          [element, ...element.querySelectorAll('*')].map((node) =>
            globalThis.getComputedStyle(node).getPropertyValue(name)
          )
        ),
      ],
      property
    )

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-VOICE: the voice page shows the rules a writer follows here', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-018: should render the empty, loading, error and success moments as live states rather than prose rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a tone rule for each moment
      await startServerWithSchema(buildVoiceToneApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The voice panel is read
      await page.goto(VOICE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: Each of the four moments is a rendered STATE carrying the rule that
      // governs it.
      //
      // Weak on its own: a testid on a row of prose would satisfy it. It is here
      // because a specimen that dropped the author's own words would be worse than such
      // a row; the two assertions below carry the claim that these are STATES.
      for (const [moment, rule] of Object.entries(TONE)) {
        const state = page.getByTestId(`design-system-state-${moment}`)
        await expect(state).toBeVisible()
        await expect(state).toContainText(rule)
      }

      // AND: The error state is actually painted in the error role.
      //
      // THE ASSERTION THAT MAKES "live state" MEAN SOMETHING. A design system that
      // states "error is loud" in prose set at the same weight as everything else has
      // demonstrated nothing.
      const errorPaints = await paintedColors(page, '[data-testid="design-system-state-error"]')
      const errorTexts = await computedValues(
        page,
        '[data-testid="design-system-state-error"]',
        'color'
      )
      expect([...errorPaints, ...errorTexts]).toContain(RGB.error)

      // AND: The loading state is announced as one.
      //
      // The second discriminator, and the one a paragraph cannot fake: a
      // loading moment that carries no `role="status"` and no `aria-busy` is a
      // sentence about loading, not a specimen of it — and the voice section is
      // where an operator goes to see what "loading" looks and sounds like
      // here, screen reader included.
      await expect(
        page.locator(
          '[data-testid="design-system-state-loading"] [role="status"], [data-testid="design-system-state-loading"][role="status"], [data-testid="design-system-state-loading"] [aria-busy="true"], [data-testid="design-system-state-loading"][aria-busy="true"]'
        )
      ).not.toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-044: should show the app voice and the zones that depart from it, field by field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a base `design.voice` and one zone overriding two of
      // its fields — one app with a public register and a portal register behind auth.
      await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN — THE POSITIVE CONTROL, and the reason the assertions below are
      // about the CONSOLE rather than about the fixture.
      //
      // It asserts the BASE voice, not the zones: a failure here means the fixture
      // never reached the extension at all — a mistyped key, a decode that fell over,
      // an app that booted as something else. Every assertion after it is then reading
      // a document that is known to be this app's.
      //
      // `design.zones` cannot serve as its own control: a fixture typo and a missing
      // projection would fail identically, which is precisely the trap this control
      // exists to avoid.
      const document_ = await fetchDocument(page)
      const guidance = (
        document_ as unknown as {
          readonly $extensions: Record<
            string,
            {
              readonly voice?: { readonly pronoun?: string }
              readonly zones?: readonly {
                readonly pattern?: string
                readonly zone?: string
                readonly voice?: { readonly pronoun?: string; readonly avoid?: readonly string[] }
              }[]
            }
          >
        }
      ).$extensions[EXTENSION_KEY]
      expect(guidance?.voice?.pronoun).toBe(BASE_VOICE.pronoun)

      // AND: The zone map reached the document the console renders.
      //
      // `voiceSection` reads its guidance out of `document.$extensions`, so the
      // console CANNOT show a zone the projection does not carry. This is a
      // layer of its own, not a restatement of the screen assertions below: the
      // projection and the wire contract both carry `zones`.
      expect(guidance?.zones).toBeDefined()
      const portal = guidance?.zones?.find((entry) => entry.pattern === ZONES.portal.pattern)
      expect(portal?.voice?.pronoun).toBe(PORTAL_VOICE.pronoun)
      expect(portal?.voice?.avoid).toContain(PORTAL_VOICE.avoid[0])

      // WHEN: The operator opens the panel that renders the guidance half of
      // the design system
      await page.goto(VOICE_PATH)
      const surface = page.getByTestId('preview-surface')
      await expect(surface).toBeVisible()

      // THEN: The app-level base is still stated as the base.
      //
      // A per-field override REPLACES a field for the routes its zone governs
      // and leaves the app default governing everything else, so a panel that
      // showed only the override would be describing one zone as the whole app.
      // The marketing zone in this fixture declares no voice precisely so that
      // `you` remains the correct answer for most of the app.
      //
      // Read off `preview-surface` rather than off a `design-system-voice`
      // hook, deliberately: demanding a testid here would make this spec fail for a
      // reason that has nothing to do with zones.
      await expect(surface).toContainText(BASE_VOICE.pronoun)
      await expect(surface).toContainText(BASE_VOICE.prefer[0])

      // AND: The zone that departs is named, with WHERE it applies and WHAT it
      // changes. "Some zones override the voice" is not usable guidance — a
      // writer needs the route pattern to know whether the page in front of
      // them is governed by it.
      const zones = page.getByTestId('design-system-zones')
      await expect(zones).toBeVisible()
      await expect(zones).toContainText(ZONES.portal.pattern)
      await expect(zones).toContainText(PORTAL_VOICE.pronoun)
      await expect(zones).toContainText(PORTAL_VOICE.avoid[0])

      // AND — THE ASSERTION THAT PINS PER-FIELD RATHER THAN WHOLE-OBJECT.
      //
      // The portal zone declares no `prefer`, so the app's `prefer` still governs
      // `/portal/*`. Two wrong renders are ruled out here, and they are wrong in
      // opposite directions:
      //
      //  - Restating the base `prefer` inside the zone entry presents an
      //    inherited rule as an override, so an author who later edits
      //    `design.voice.prefer` reads a page saying the zone has its own.
      //  - Saying nothing at all leaves a reader with a zone whose only rules
      //    are the two it overrode, which IS whole-object replacement — the
      //    reading that silently drops `avoid`, where the destructive guidance
      //    lives (`design/zones.ts`, ZoneVoiceOverrideSchema).
      //
      // So: the zone entry does not restate the base line, and the panel shows that the
      // fields it does not name still apply.
      await expect(zones).not.toContainText(BASE_VOICE.prefer[0])

      // ─── SHOWN, NOT STATED --
      //
      // The second half of that pair is DEMONSTRATED by the shape of the panel: all
      // four voice fields are presented as labelled groups, and the two this zone does
      // not override are drawn EMPTY rather than omitted. A reader sees `Zone prefers`
      // with no rule under it: the zone changed nothing here, so the app's rule still
      // governs.
      //
      // The reading this clause exists to rule out is whole-object replacement, and a
      // build that reached it would render only the two fields the zone names: `Zone
      // prefers` and `Zone tone` would be ABSENT, not empty, and the loop below fails.
      // A match on a sentence containing "inherit" could not tell those two renders
      // apart.
      for (const field of [
        /zone addresses the reader as/i,
        /zone prefers/i,
        /zone avoids/i,
        /zone tone/i,
      ]) {
        await expect(
          zones,
          `the zones panel omits a voice field instead of drawing it empty: ${field.source}`
        ).toContainText(field)
      }

      // AND — THE EMPTINESS ITSELF, which is the half a label list cannot
      // carry. `Zone prefers` is followed immediately by the next field's
      // label, with no rule between them: this zone declares no `prefer`, and
      // the panel says so by showing the field with nothing in it. Fails in
      // both directions — omit the group and there is no match, restate the
      // base rule inside it and the text between the two labels breaks it.
      const panelText = (await zones.innerText()).replace(/\s+/g, ' ').trim()
      expect(panelText, 'the zone field this app never overrides is not drawn empty').toMatch(
        /zone prefers zone avoids/i
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-088: should number the principles, so a reader can cite one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring three ranked principles
      await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Voice panel is read
      await page.goto(VOICE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the principles themselves render.
      //
      // Anchored on the declared TEXT rather than on a testid: a control resting on the
      // ordinal hook would report "no principles" when all three render fine and merely
      // carry no ordinal.
      const surface = page.getByTestId('preview-surface')
      for (const principle of VOICE_PRINCIPLES) {
        await expect(surface, 'a declared principle is missing').toContainText(principle)
      }

      // AND — THE CLAIM. `design.principles` is an ORDERED array and the order
      // is the author's ranking, which an unnumbered list throws away: a reader
      // cannot tell a ranked list from an unordered one, and cannot cite "the
      // second principle" in a review without counting. The page numbers them 01, 02,
      // 03.
      const ordinals = page.locator('[data-design-principle-ordinal]')
      await expect(ordinals).toHaveCount(VOICE_PRINCIPLES.length)
      await expect(ordinals).toHaveText(['01', '02', '03'])

      // AND — THE CONTROL against three ordinals attached to the wrong rows: the
      // first ordinal's own row carries the first declared principle
      await expect(
        page.locator('[data-design-principle="0"]'),
        'the ordinals are not bound to their principles'
      ).toContainText(VOICE_PRINCIPLES[0])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-089: should set each writing rule against its reason, without inventing a word or losing one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose rules carry a reason after the instruction — the
      // shape every entry in a public website's own `prefer` is written in
      await startServerWithSchema(buildRationaleVoiceApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Voice panel is read
      await page.goto(VOICE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the rules reach the page WHOLE.
      //
      // The declared line is asserted verbatim, on the surface rather than through a
      // hook of the split. It is also the strongest possible control for what follows:
      // the split below must not lose a word, and this is the page proving it has every
      // word to begin with.
      const surface = page.getByTestId('preview-surface')
      await expect(surface).toContainText(VOICE_RULES.simple)
      await expect(surface).toContainText(VOICE_RULES.quoted)

      // AND — THE FIRST CLAIM: prefer and avoid are set ACROSS from each other,
      // which is how a writer reads them and not how the config stores them
      await expect(page.locator('[data-design-voice-verdict="prefer"]')).toBeVisible()
      await expect(page.locator('[data-design-voice-verdict="avoid"]')).toBeVisible()

      // AND — THE SECOND CLAIM: each rule shows its instruction and its reason
      // as two registers, so the sentence a writer must obey is not delivered
      // as the opening clause of a paragraph about why
      const rows = page.locator('[data-design-voice-rule]')
      expect(await rows.count()).toBeGreaterThan(1)

      // AND — THE INVARIANT THAT MAKES THE SPLIT SAFE, and it is the reason
      // this criterion is not simply "render two spans".
      //
      // `GuidanceLineSchema` is a bare string: there is no `rationale` field, so
      // the two registers can only come from splitting the declared line. A
      // split can go wrong in exactly two ways, and both are silent — it can
      // DROP words, and it can cut inside a quoted phrase, which is how
      // a public website's "State a mechanism the reader can check: '...'" entry
      // would break. So: rejoining the halves must reproduce the declaration
      // exactly, and neither half may carry an unbalanced quote.
      for (const row of await rows.all()) {
        const instruction = (
          await row.locator('[data-design-voice-instruction]').innerText()
        ).trim()
        const reason = await row
          .locator('[data-design-voice-reason]')
          .count()
          .then(async (count) =>
            count === 0 ? '' : (await row.locator('[data-design-voice-reason]').innerText()).trim()
          )

        const rejoined = `${instruction} ${reason}`.replace(/\s+/g, ' ').trim()
        const declared = (await row.innerText()).replace(/\s+/g, ' ').trim()
        expect(rejoined, 'the split dropped or invented words').toBe(declared)

        const quotes = (instruction.match(/["“”]/g) ?? []).length
        expect(quotes % 2, `the split fell inside a quotation: ${instruction}`).toBe(0)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-090: should hold only the app own words — no fact-and-claim demonstration written by Sovrium, and no In practice entry in the rail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a voice
      await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Voice panel is read
      await page.goto(VOICE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the declared rules are on the page, so
      // the absences below are the page declining, not a page that drew
      // nothing.
      await expect(page.getByTestId('preview-surface')).toContainText(BASE_VOICE.pronoun)
      await expect(page.getByTestId('preview-surface')).toContainText(BASE_VOICE.prefer[0])

      // AND — THE CLAIM, AND IT IS AN ABSENCE. A Voice page reads what the app declares
      // and nothing else: no "In practice" pair of sentences about Sovrium, because no
      // config key holds one.
      await expect(page.getByTestId('design-system-in-practice')).toHaveCount(0)
      await expect(page.locator('[data-design-practice]')).toHaveCount(0)
      await expect(page.getByText('Sovrium runs the application')).toHaveCount(0)
      await expect(page.getByText('Reads as a claim', { exact: true })).toHaveCount(0)

      // AND: the rail offers no way to such a section
      await expect(page.getByRole('link', { name: 'In practice', exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-091: should show what a tone declaration renders as, to an app that declares none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a voice and NO tone
      await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Voice panel is read
      await page.goto(VOICE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the app really declares none, so the
      // absence below is the fixture's state and not a rendering failure
      await expect(page.locator('[data-testid^="design-system-state-"]')).toHaveCount(0)

      // AND — THE CLAIM. A section the page dropped would leave a reader unable to tell
      // "not declared" from "not supported", which is what `-041` rules out for the
      // logo.
      const tone = page.getByTestId('design-system-tone')
      await expect(tone).toBeVisible()
      await expect(tone).toContainText('design.voice.tone')

      // AND: It says so in the key's own name, with a way to read about it —
      // rather than drawing a specimen tone the operator never wrote.
      await expectNotConfiguredCard(tone, 'design.voice.tone')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-092: should draw no worked example on a guidance page, naming each undeclared key instead, and an undeclared zone map in one line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring almost nothing, so every "Not configured" card on these
      // two pages shows. It declares a voice of one word — the pronoun — because the
      // Voice page exists only where the app declares a voice; everything a voice can
      // hold beyond it (tone, principles, rules) stays undeclared.
      await startServerWithSchema(withBareVoice(buildImageryOnlyApp()), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Both guidance pages are read
      //
      // THEN: Neither draws a worked example.
      //
      // A SWEEP and not three separate clauses, because the risk this criterion guards
      // is the worked example added later to one page alone. Asserting it inside each
      // of `-084`, `-090` and `-091` would leave that one uncovered by construction.
      //
      // The population is TWO guidance pages, and the floor is asserted: a sweep over
      // one of them is exactly the shape that lets the other ship unswept.
      const guidancePages = [BRAND_PATH, VOICE_PATH]
      expect(guidancePages, 'the two-page guidance sweep collapsed to a single page').toHaveLength(
        2
      )

      let total = 0
      for (const path of guidancePages) {
        // THE POSITIVE CONTROL: both pages render. Without it, every assertion below is
        // satisfied by two pages that 404.
        await page.goto(path)
        await expect(page.getByTestId('preview-surface')).toBeVisible()

        // THE CLAIM. A guidance page draws nothing of Sovrium's own and captions it; it
        // draws only what the operator declared, and names what they did not.
        await expect(
          page.locator('[data-design-worked-example]'),
          `${path} still draws a worked example`
        ).toHaveCount(0)

        // THE GUARD ON THE ABSENCE. Every `toHaveCount(0)` above is satisfied
        // by a page that failed to render, so the cards are what make the sweep
        // mean something: each page owes at least one, on an app declaring
        // neither colour roles nor a tone.
        total += await page.locator('[data-design-not-configured]').count()
      }

      // AND — THE OTHER HALF OF THE CLAIM. Both guidance pages owe a card:
      // Brand's colour roles (`-084`) and Voice's tone (`-091`), on an app that
      // declares neither.
      expect(total, "no 'Not configured' card was found on either guidance page").toBeGreaterThan(1)

      // AND: this app declares no zone map, so the Voice page's zone section
      // reads one line saying so — not a zone table with no rows, and not the
      // four zone-override field groups with nothing under them. `-044` is the
      // control: on a zoned app the same section draws the table and the four
      // groups.
      await page.goto(VOICE_PATH)
      const zones = page.getByTestId('design-system-zones')
      await expect(zones).toBeVisible()
      await expect(zones).toContainText('No zone declared. This app reads in one register.')
      await expect(zones.getByRole('table')).toHaveCount(0)
      for (const field of [
        /zone addresses the reader as/i,
        /zone prefers/i,
        /zone avoids/i,
        /zone tone/i,
      ]) {
        await expect(zones, `an undeclared zone map still draws ${field.source}`).not.toContainText(
          field
        )
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-278: should answer 404 on the Voice page, and point nowhere at it, for an app declaring no voice',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The two-register app with its voice taken away — principles and
      // zones stay, so the Brand page still has a zone section that could link
      // to a Voice page. The zone-level voice overrides go with the base voice:
      // an override of nothing is not a config.
      const zoned = buildZonedVoiceApp()
      const { voice: _voice, ...designWithoutVoice } = zoned.design
      await startServerWithSchema(
        {
          ...zoned,
          design: {
            ...designWithoutVoice,
            zones: zoned.design.zones.map(({ pattern, zone }) => ({ pattern, zone })),
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: Brand is served — the app declares principles
      // and zones — and draws its zone section.
      await page.goto(BRAND_PATH)
      const zones = page.getByTestId('design-system-zones')
      await expect(zones).toBeVisible()

      // WHEN: The Voice page is requested by its address
      const voice = await page.request.get(VOICE_PATH)

      // THEN: It answers 404, as an unknown path does
      expect(voice.status()).toBe(404)

      // AND: Nothing in the section leads there — not the zone section's
      // cross-reference, and not the Overview's list of pages
      await expect(zones.getByRole('link', { name: /voice/i })).toHaveCount(0)
      await page.goto(CONSOLE_PATH)
      await expect(page.getByTestId('design-system-card-brand')).toBeVisible()
      await expect(page.getByTestId('design-system-card-voice')).toHaveCount(0)
    }
  )

  // -- REGRESSION TEST (@regression)
  //
  // Coverage is collective over the steps below. The zoned fixture is the one it boots
  // first, and each other app is a reboot of its own. --
  test(
    'ADMIN-DESIGN-SYSTEM-VOICE-REGRESSION: an operator whose app has a two-register voice reads the base and the zone that departs from it',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('Setup: boot an app with a base voice and one zone overriding two of its fields', async () => {
        await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-092: every worked example on both guidance pages says it is one', async () => {
        let total = 0
        for (const path of [BRAND_PATH, VOICE_PATH]) {
          await page.goto(path)
          await expect(page.getByTestId('preview-surface')).toBeVisible()
          await expect(page.locator('[data-design-worked-example]')).toHaveCount(0)
          total += await page.locator('[data-design-not-configured]').count()
        }
        expect(total, "no 'Not configured' card was found on either guidance page").toBeGreaterThan(
          1
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-018: the four moments render as live states, painted in their role', async () => {
        await startServerWithSchema(buildVoiceToneApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(VOICE_PATH)

        for (const [moment, rule] of Object.entries(TONE)) {
          await expect(page.getByTestId(`design-system-state-${moment}`)).toContainText(rule)
        }
        const errorPaints = await paintedColors(page, '[data-testid="design-system-state-error"]')
        const errorTexts = await computedValues(
          page,
          '[data-testid="design-system-state-error"]',
          'color'
        )
        expect([...errorPaints, ...errorTexts]).toContain(RGB.error)

        // Re-boot the zoned app, so the step below keeps the subject the setup
        // gave it. A regression that leaves a foreign fixture standing turns
        // every later step into an assertion about the wrong app.
        await startServerWithSchema(buildZonedVoiceApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-044: the base voice and the per-zone departure both render, field by field', async () => {
        const document_ = await fetchDocument(page)
        const guidance = (
          document_ as unknown as {
            readonly $extensions: Record<
              string,
              {
                readonly voice?: { readonly pronoun?: string }
                readonly zones?: readonly {
                  readonly pattern?: string
                  readonly voice?: { readonly pronoun?: string }
                }[]
              }
            >
          }
        ).$extensions[EXTENSION_KEY]
        expect(guidance?.voice?.pronoun).toBe(BASE_VOICE.pronoun)
        expect(
          guidance?.zones?.find((entry) => entry.pattern === ZONES.portal.pattern)?.voice?.pronoun
        ).toBe(PORTAL_VOICE.pronoun)

        await page.goto(VOICE_PATH)
        const surface = page.getByTestId('preview-surface')
        await expect(surface).toContainText(BASE_VOICE.pronoun)
        await expect(surface).toContainText(BASE_VOICE.prefer[0])

        const zones = page.getByTestId('design-system-zones')
        await expect(zones).toContainText(ZONES.portal.pattern)
        await expect(zones).toContainText(PORTAL_VOICE.pronoun)
        await expect(zones).toContainText(PORTAL_VOICE.avoid[0])
        // The inherited line is attributed to the base, not to the zone, and the panel
        // shows that rather than saying it: every voice field is a labelled group, and
        // the one this zone never overrides is drawn empty between its neighbours
        // instead of being omitted.
        await expect(zones).not.toContainText(BASE_VOICE.prefer[0])
        await expect(zones).toContainText(/zone prefers/i)
        expect((await zones.innerText()).replace(/\s+/g, ' ').trim()).toMatch(
          /zone prefers zone avoids/i
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-088: the principles are numbered, and bound to their own rows', async () => {
        const ordinals = page.locator('[data-design-principle-ordinal]')
        await expect(ordinals).toHaveText(['01', '02', '03'])
        await expect(page.locator('[data-design-principle="0"]')).toContainText(VOICE_PRINCIPLES[0])
      })

      await test.step('ADMIN-DESIGN-SYSTEM-090: the page holds only the app own words, with no Sovrium demonstration', async () => {
        await expect(page.getByTestId('preview-surface')).toContainText(BASE_VOICE.prefer[0])
        await expect(page.getByTestId('design-system-in-practice')).toHaveCount(0)
        await expect(page.getByText('Sovrium runs the application')).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'In practice', exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-091: an app declaring no tone is shown what one renders as', async () => {
        const tone = page.getByTestId('design-system-tone')
        await expect(tone).toContainText('design.voice.tone')
        await expectNotConfiguredCard(tone, 'design.voice.tone')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-089: each writing rule is set against its reason, losing no word', async () => {
        await startServerWithSchema(buildRationaleVoiceApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(VOICE_PATH)

        await expect(page.locator('[data-design-voice-verdict="prefer"]')).toBeVisible()
        await expect(page.locator('[data-design-voice-verdict="avoid"]')).toBeVisible()

        for (const row of await page.locator('[data-design-voice-rule]').all()) {
          const instruction = (
            await row.locator('[data-design-voice-instruction]').innerText()
          ).trim()
          const reasons = await row.locator('[data-design-voice-reason]').count()
          const reason =
            reasons === 0
              ? ''
              : (await row.locator('[data-design-voice-reason]').innerText()).trim()

          expect(`${instruction} ${reason}`.replace(/\s+/g, ' ').trim()).toBe(
            (await row.innerText()).replace(/\s+/g, ' ').trim()
          )
          expect((instruction.match(/["“”]/g) ?? []).length % 2).toBe(0)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-278: an app declaring no voice has no Voice page and no link to one', async () => {
        const zoned = buildZonedVoiceApp()
        const { voice: _voice, ...designWithoutVoice } = zoned.design
        await startServerWithSchema(
          {
            ...zoned,
            design: {
              ...designWithoutVoice,
              zones: zoned.design.zones.map(({ pattern, zone }) => ({ pattern, zone })),
            },
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(BRAND_PATH)
        const zones = page.getByTestId('design-system-zones')
        await expect(zones).toBeVisible()
        expect((await page.request.get(VOICE_PATH)).status()).toBe(404)
        await expect(zones.getByRole('link', { name: /voice/i })).toHaveCount(0)
      })
    }
  )
})
