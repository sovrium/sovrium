/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the BRAND page of the design-system console
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-BRAND
 * Source: src/admin/config/pages/design-system/brand.ts
 *
 * The IDs are shared with `foundations.spec.ts`: `-041`, `-051` and `-083`..`-086` are
 * this page's.
 *
 * ─── WHAT THIS FILE OWNS ────────────────────────────────────────────────────
 *
 * The identity an app DECLARED: its mark, the roles its colours play, the
 * pictures it permits, and the zones its routes fall into. Foundations
 * owns the token VALUES; this page owns what they are FOR.
 *
 * ─── FIXTURES ARE DUPLICATED, NOT IMPORTED ──────────────────────────────────
 *
 * `buildImageryOnlyApp` and `IMAGERY` also exist in `voice.spec.ts`, which
 * needs them for `-092`'s cross-page sweep. A shared fixture imported between
 * spec files couples two suites to one shape and makes either unable to evolve
 * its own input without breaking the other; a duplicated one is honest about
 * being two inputs that happen to agree today.
 */
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'brand-admin@example.com',
  password: 'AdminPass123!',
  name: 'Brand Admin',
}

const CONSOLE_PATH = '/_admin/design-system'
const EXPORT_PATH = '/api/admin/design-system.json'

/** The `$extensions` namespace the Sovrium guidance layer rides in. */
const EXTENSION_KEY = 'com.sovrium.design-system'

/**
 * The Brand page of the console.
 *
 * Every criterion below runs against the CONSOLE page, which is where an operator meets
 * this content. A console page paints Sovrium's chrome theme on `:root` and re-emits
 * the operator's tokens under `[data-design-app-scope]`, so every assertion is a
 * content assertion scoped by `data-testid` to a subtree rendered INSIDE that scope,
 * each fronted by a `preview-surface` positive control.
 */
const BRAND_PATH = `${CONSOLE_PATH}/brand`

/**
 * The Zones section, its ledger read. The ledger is an island, and an island
 * mounts when it can be seen: the section sits far below the fold, so it is
 * brought into reach first, as a reader scrolling to it would.
 */
const zonesSection = async (page: Page): Promise<Locator> => {
  await waitForIslandReady(page, '[data-testid="design-system-zones"] [data-island]')
  return page.getByTestId('design-system-zones')
}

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
 * A fully-declared brand identity — the state NO app in this repo has.
 *
 * An app commonly declares `voice`, `principles`, `imagery` and `colorRoles`
 * and no `design.logo`. So the shipped apps exercise only the ABSENT case,
 * and every assertion about a rendered mark, its clear-space rule, its minimum
 * width and its misuse list needs a fixture that declares one. `-041` covers
 * the absent case on the same page.
 *
 * Every string is distinctive enough that finding it on the page cannot be a
 * coincidence with boilerplate copy.
 */
const BRAND = {
  logoSrc: '/logos/quire-wordmark-ink.svg',
  logoSrcDark: '/logos/quire-wordmark-paper.svg',
  alt: 'Quire',
  /**
   * PROSE, and the spec is written around that being deliberate.
   *
   * `design.logo.clearSpace` is `Schema.String` with a min-length check — the
   * schema's own comment says it is "deliberately PROSE and not a dimension",
   * because a charter states clear space RELATIVE to the mark and a single
   * number would force the author to publish one placement's answer as the
   * rule. The Brand page may draw a generic exclusion outline as illustration;
   * it must print this sentence and must never claim a computed offset.
   */
  clearSpace: 'Leave clear space equal to the height of the Q on all four sides.',
  minWidth: '96px',
  misuse: [
    'Never re-colour the mark.',
    'Never set the mark on the signature accent.',
    'Never redraw the counter of the Q.',
  ],
  roleUsage: 'The one accent. Marketing surfaces only, never a state.',
  roleValue: '#5a6b4f',
} as const

const buildBrandedApp = () => ({
  name: 'branded-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { signature: BRAND.roleValue, 'signature-fg': '#3e4a37' },
    logo: {
      src: BRAND.logoSrc,
      srcDark: BRAND.logoSrcDark,
      alt: BRAND.alt,
      clearSpace: BRAND.clearSpace,
      minWidth: BRAND.minWidth,
      misuse: [...BRAND.misuse],
    },
    colorRoles: {
      signature: { usage: BRAND.roleUsage, pairsWith: 'signature-fg' },
    },
    zones: [
      { pattern: '/*', zone: 'marketing' },
      { pattern: '/app/*', zone: 'product' },
    ],
    // A voice of one word, so the Voice page the zone section links to EXISTS:
    // it is served only where `design.voice` is declared, and a link from here
    // into a 404 is what `-086`'s "a way there" would otherwise be asserting.
    voice: { pronoun: 'you' },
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
 * The label every worked-example block carries, VERBATIM.
 *
 * The one string on these pages that stops a reader mistaking a demonstration
 * for their own declaration, on a surface whose whole claim is that everything
 * on it was read from their config. `-092` sweeps for it and compares without
 * normalising, because a paraphrase is a different promise.
 */
const expectNotConfiguredCard = async (scope: Locator, configKey: string): Promise<void> => {
  const card = scope.locator(`[data-design-not-configured="${configKey}"]`)
  await expect(card, `no 'Not configured' card for ${configKey}`).toHaveCount(1)
  await expect(card, `the ${configKey} card does not name its state`).toContainText(
    /not configured/i
  )
  await expect(
    card.getByRole('link'),
    `the ${configKey} card offers no link to the article that explains it`
  ).toHaveCount(1)
  await expect(
    scope.locator('[data-design-worked-example]'),
    `${configKey} still draws a worked example beside its 'Not configured' card`
  ).toHaveCount(0)
}

/** The DTCG document the console is supposed to be a rendering of. */
const fetchDocument = async (page: Page): Promise<Record<string, never>> => {
  const response = await page.request.get(EXPORT_PATH)
  expect(response.status()).toBe(200)
  return (await response.json()) as Record<string, never>
}

/** One colour read off the running page, rasterised to 8-bit RGB plus alpha. */
type Ink = readonly [number, number, number, number]

/** Every colour one do/don't pair needs, read in ONE pass of the live page. */
interface VerdictInk {
  /** `color` of the note under the `dont` tile — the verdict a reader must not skim. */
  readonly dontNote: Ink
  /** `border-top-color` of the `dont` tile itself. */
  readonly dontBorder: Ink
  /** `color` of the note under the `do` twin — the contrast control. */
  readonly doNote: Ink
  /** The four tokens the two tiles are supposed to tell apart, resolved IN SCOPE. */
  readonly errorFg: Ink
  readonly errorBorder: Ink
  readonly foreground: Ink
  readonly border: Ink
}

/**
 * Read the ink of one do/don't pair, and of the four tokens it must distinguish.
 *
 * ─── WHY A RASTERISER, AND NOT A STRING COMPARE ─────────────────────────────
 *
 * Computed colours on this console do not serialise consistently. A theme token
 * comes back as `rgb(240, 200, 189)` while an inherited page colour comes back
 * as `oklch(0.14 0 0)` — Chrome serialises in the space the value was DECLARED
 * in, and the `--color-*` palette and the `--sv-*` ramps are authored in
 * different ones. So `getComputedStyle(a).color === getComputedStyle(b).color`
 * is false for two colours that are the same paint, and the `/rgba?\(/` parse
 * `_theme-probes.ts` uses returns `null` for half of them. Painting each colour
 * into a 1x1 canvas and reading the pixel back is exact, space-agnostic, and
 * cannot silently return nothing.
 *
 * That lesson is `specs/admin/_legibility-probes.ts`'s. Its `contrastReadingsWithin` is
 * not reused here because it answers a different question — a WCAG ratio of a
 * foreground against the fill behind it — and this criterion needs colour IDENTITY
 * between a painted element and a named token. Sharing would mean widening that probe's
 * return shape for one caller; a small local reader is the smaller commitment.
 *
 * ─── WHY THE TOKENS ARE RESOLVED AND NOT HARDCODED ──────────────────────────
 *
 * A literal would pin a palette VALUE, which is a design decision free to move, and the
 * next legitimate palette change would turn this red for a reason that has nothing to
 * do with what it asserts. The probe resolves each token through a throwaway element
 * appended INSIDE the tile, so every value is read in exactly the cascade the tile is
 * painted in — which matters on a console page, where `:root` carries Sovrium's chrome
 * theme and the operator's tokens are re-emitted under `[data-design-app-scope]`.
 */
const readVerdictInk = (page: Page, attribute: string): Promise<VerdictInk> =>
  page.evaluate((attribute: string): VerdictInk => {
    // Playwright serialises this function and evaluates it in the PAGE, so it
    // may close over nothing from this module and the helpers must be declared
    // inside it. Hoisting any of them would leave it undefined in the browser
    // and the probe would throw `ReferenceError` on its first call.
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('the verdict-ink probe could not obtain a 2d context')

    const rasterise = (css: string): Ink => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = '#000000'
      try {
        context.fillStyle = css
      } catch {
        throw new Error(`the verdict-ink probe could not paint '${css}'`)
      }
      context.fillRect(0, 0, 1, 1)
      const data = context.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, (data[3] ?? 0) / 255]
    }

    const tileFor = (verdict: string): Element => {
      const found = globalThis.document.querySelector(`[${attribute}="${verdict}"]`)
      if (!found) throw new Error(`no [${attribute}="${verdict}"] tile on the page`)
      return found
    }

    /**
     * The tile's verdict note: its LAST text-bearing span.
     *
     * A tile is a framed specimen followed by its note, and the frame carries a
     * span of its own, so "the last one" is the note and "the only one" is not.
     * A throw here names the tile's own markup, which is what keeps a selector
     * failure distinguishable from a colour failure.
     */
    const noteOf = (scope: Element): Element => {
      const spans = [...scope.querySelectorAll('span')].filter((span) =>
        [...span.childNodes].some(
          (node) => node.nodeType === 3 && (node.textContent ?? '').trim().length > 0
        )
      )
      const last = spans.at(-1)
      if (!last) throw new Error(`no text-bearing span inside ${scope.outerHTML.slice(0, 240)}`)
      return last
    }

    const dont = tileFor('dont')
    const probe = globalThis.document.createElement('span')
    probe.style.display = 'none'
    dont.append(probe)
    const token = (name: string): Ink => {
      const declared = globalThis.getComputedStyle(probe).getPropertyValue(name).trim()
      if (declared === '')
        throw new Error(`${name} is not registered in the cascade the misuse tile is painted in`)
      probe.style.setProperty('color', `var(${name})`)
      return rasterise(globalThis.getComputedStyle(probe).color)
    }
    const errorFg = token('--color-error-fg')
    const errorBorder = token('--color-error-border')
    const foreground = token('--color-foreground')
    const border = token('--color-border')
    probe.remove()

    return {
      dontNote: rasterise(globalThis.getComputedStyle(noteOf(dont)).color),
      dontBorder: rasterise(globalThis.getComputedStyle(dont).borderTopColor),
      doNote: rasterise(globalThis.getComputedStyle(noteOf(tileFor('do'))).color),
      errorFg,
      errorBorder,
      foreground,
      border,
    }
  }, attribute)

/** The two do/don't pairs this page draws, and the attribute each is found by. */
const VERDICT_PAIRS = [
  ['the mark misuse pair', 'data-design-mark-example'],
  ['the imagery misuse pair', 'data-design-imagery-example'],
] as const

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-BRAND: the brand page shows the identity this app declared', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-041: should render the imagery rules of an app that declares imagery and nothing else',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose `design` key carries ONLY `imagery`
      await startServerWithSchema(buildImageryOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN — THE POSITIVE CONTROL, and the half that makes everything below
      // an assertion about the CONSOLE rather than about the fixture. The
      // export already reads `imagery` (`design-system.ts` emits it, and the markdown
      // charter renders it), so if this passes and the page assertions fail, the
      // declaration reached the document and stopped before the screen. Without it a
      // mistyped fixture would fail identically and be read as the same defect.
      const document_ = await fetchDocument(page)
      const guidance = (
        document_ as unknown as {
          readonly $extensions: Record<string, { readonly imagery?: Record<string, unknown> }>
        }
      ).$extensions[EXTENSION_KEY]
      expect(guidance?.imagery).toMatchObject({ iconSet: IMAGERY.iconSet })

      // WHEN: The operator opens the BRAND panel.
      //
      // Imagery is an IDENTITY rule — what a picture on this app may be — not a writing
      // rule. It sits beside the mark, the colour roles and the zone map, which is the
      // company it belongs in.
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The page does not claim the app declared nothing.
      //
      // An emptiness check written by hand over a few keys would tell this app "Nothing
      // declared yet" — a statement the config on disk contradicts, which is the same
      // *well-formed, confident and wrong* class as `-010`. The check has to be derived
      // from the keys the panel actually RENDERS.
      await expect(page.getByTestId('preview-surface')).not.toContainText('Nothing declared yet')

      // AND: The rules themselves are on the page. Asserting only the absence
      // above would be satisfied by deleting the empty state, which would
      // leave the operator with a blank panel instead of a wrong one.
      const imagery = page.getByTestId('design-system-imagery')
      await expect(imagery).toBeVisible()
      await expect(imagery).toContainText(IMAGERY.iconSet)
      await expect(imagery).toContainText(IMAGERY.principles[0])
      await expect(imagery).toContainText(IMAGERY.photography[0])
      await expect(imagery).toContainText(IMAGERY.patterns[0])

      // AND — THE ABSENT-LOGO CASE, which is the one every shipped app is in.
      //
      // No shipped app declares `design.logo`, so
      // this is the state an operator actually meets, and the page has to be
      // honest about it: no mark drawn, and a disclosure naming the key that
      // would produce one. A blank region here reads as a rendering failure,
      // and an invented placeholder mark would be a design system that lies.
      await expect(page.locator('[data-design-logo]')).toHaveCount(0)
      const logoDisclosure = page.getByTestId('design-system-logo')
      await expect(logoDisclosure).toBeVisible()
      await expect(logoDisclosure).toContainText('design.logo')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-051: should render the declared mark, its placement rules and its colour roles on the Brand panel',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a full brand identity.
      //
      // `design.logo` reaches `$extensions` and the markdown charter; this is where it
      // reaches a page.
      await startServerWithSchema(buildBrandedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL, read from the export first: the declaration
      // reached the document. If this passes and the page assertions fail, the
      // logo stopped between the projection and the screen. Without it, a mistyped
      // fixture fails identically and reads as the same defect.
      const document_ = await fetchDocument(page)
      const guidance = (
        document_ as unknown as {
          readonly $extensions: Record<
            string,
            {
              readonly logo?: { readonly src?: string; readonly clearSpace?: string }
              readonly colorRoles?: Record<string, { readonly usage?: string }>
            }
          >
        }
      ).$extensions[EXTENSION_KEY]
      expect(guidance?.logo?.src).toBe(BRAND.logoSrc)
      expect(guidance?.colorRoles?.['signature']?.usage).toBe(BRAND.roleUsage)

      // WHEN: The operator opens the Brand panel
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The mark is DRAWN, in both variants, with its accessible name.
      //
      // Drawn and not merely listed as a path: a charter that prints
      // `/logos/quire-wordmark-ink.svg` beside the word "logo" has told the
      // reader nothing they could not have read in the config file, and the
      // one question a brand page answers is what the mark looks like here.
      const logo = page.getByTestId('design-system-logo')
      await expect(logo).toBeVisible()
      await expect(logo.locator(`img[src="${BRAND.logoSrc}"]`)).toBeVisible()
      await expect(logo.locator(`img[src="${BRAND.logoSrc}"]`)).toHaveAttribute('alt', BRAND.alt)
      await expect(logo.locator(`img[src="${BRAND.logoSrcDark}"]`)).toHaveCount(1)

      // AND — CLEAR SPACE IS PRINTED VERBATIM, AND NOT TRANSLATED INTO A
      // NUMBER.
      //
      // `clearSpace` is a free-text RULE (`design/logo.ts`: "deliberately PROSE
      // and not a dimension"). A page may draw a generic exclusion outline as
      // illustration; it must not claim a measured offset, because it has no
      // number to measure — the rule is relative to the mark and survives the
      // mark being resized, which a single px value would not.
      await expect(logo).toContainText(BRAND.clearSpace)

      // AND: `minWidth` IS a number, and the one a consumer can enforce — so
      // it is printed as the value it is
      await expect(logo).toContainText(BRAND.minWidth)

      // AND: Every misuse rule is on the page. This is the half a reader is
      // most likely to be looking for, and the half a "logo: see config" line
      // silently drops.
      for (const rule of BRAND.misuse) {
        await expect(logo).toContainText(rule)
      }

      // AND — THE COLOUR-ROLE HALF.
      //
      // A role says what a colour is FOR. That is identity, not writing, and
      // it belongs beside the mark rather than beside the tone-of-voice table.
      const roles = page.getByTestId('design-system-color-roles')
      await expect(roles).toBeVisible()
      await expect(roles).toContainText(BRAND.roleUsage)
      await expect(roles).toContainText('signature-fg')

      // AND: The zone map is here too, while the per-zone VOICE stays on the
      // Voice panel (`-044`). The two halves of `design.zones` answer
      // different questions — which routes form a zone, and how it addresses a
      // reader — and each belongs with its own kind. A zone carries no accent budget,
      // so none is printed.
      const zones = await zonesSection(page)
      await expect(zones).toContainText('/app/*')
      await expect(zones).toContainText(/marketing/i)
      await expect(zones).toContainText(/product/i)
      await expect(zones).not.toContainText(/budget/i)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-083: should show what a declared mark publishes, as a worked example, to an app that declares none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring imagery and NO logo
      await startServerWithSchema(buildImageryOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand panel is read
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the honest absence is already there.
      // `-041` pins it, and this criterion does not weaken it — a worked
      // example must never be mistakable for the operator's own declaration.
      const mark = page.getByTestId('design-system-logo')
      await expect(mark).toBeVisible()
      await expect(mark).toContainText('design.logo')

      // AND — THE FIRST CLAIM: the two states are switchable, as LINKS.
      //
      // An absence sentence tells an author they declared nothing; it does not
      // tell them what declaring would GET them, which is the question that
      // actually blocks the declaration. The chips name both states so the
      // reader knows which one they are looking at — the same job the verbatim
      // label does inside the block, done in the page's own navigation.
      const states = page.getByTestId('design-system-mark-states')
      await expect(states.getByRole('link', { name: /Your config/i })).toHaveCount(1)
      await expect(states.getByRole('link', { name: /Worked example/i })).toHaveCount(1)
      await expect(states.locator('[aria-current="true"]')).toHaveCount(1)

      // AND — THE SECOND CLAIM: the worked example DRAWS the two facts a mark
      // declaration carries that prose cannot convey — the clear space around
      // it and the size below which it may not be reproduced
      const lockup = page.getByTestId('design-system-mark-lockup')
      await expect(lockup).toBeVisible()
      await expect(lockup).toContainText(/clear space/i)
      await expect(lockup).toContainText(/96px|minWidth/)

      // AND: A do/don't pair, because a misuse rule is a picture. The two tiles
      // are asserted as OPPOSED state, not by their wording, so a rewrite of
      // either caption cannot turn this red.
      const tiles = page.locator('[data-design-mark-example]')
      const verdicts = await tiles.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-design-mark-example'))
      )
      expect(verdicts, 'no correct-use tile').toContain('do')
      expect(verdicts, 'no misuse tile').toContain('dont')

      // AND: The public placement rules are reachable — the console documents
      // the declaration, the public page documents the placement
      await expect(mark.getByRole('link', { name: /brand/i })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-084: should name the colour-role key an app has not declared, rather than drawing one for it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring no colour roles
      await startServerWithSchema(buildImageryOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand panel is read
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the absence is stated and the key named.
      const roles = page.getByTestId('design-system-color-roles')
      await expect(roles).toBeVisible()
      await expect(roles).toContainText('design.colorRoles')

      // AND — THE CLAIM.
      //
      // This page's whole claim is that everything on it was read from the operator's
      // config, and a page cannot also carry Sovrium's invented colour roles however
      // carefully it labels them.
      //
      // The answer is the true one rather than the careful one — say the key is
      // not configured, and link to the article that says what declaring it
      // does. An author who wants to see the four columns reads the docs, on a
      // page that is theirs.
      await expectNotConfiguredCard(roles, 'design.colorRoles')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-085: should set the imagery rules against what they refuse, and show one of each',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring imagery rules
      await startServerWithSchema(buildImageryOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand panel is read
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the declared rules reach the page. `-041`
      // pins this; it is here so the opposition below is a rearrangement of
      // real content rather than an empty frame.
      const imagery = page.getByTestId('design-system-imagery')
      await expect(imagery).toContainText(IMAGERY.photography[0])

      // AND — THE CLAIM: prefer and never are set ACROSS from each other.
      //
      // `design.imagery` groups by SOURCE — principles, photography, patterns
      // — which is how the config is written and not how the rule is read. A
      // writer deciding whether a screenshot may be tilted needs the refusal
      // beside the preference, and three stacked lists make them hunt for it.
      // Sovrium's own rules are already written as oppositions: "screenshots of
      // real running apps" against "mockup frames, perspective, device bezels".
      const columns = page.locator('[data-design-imagery-verdict]')
      const verdicts = await columns.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-design-imagery-verdict'))
      )
      expect(verdicts, 'no prefer column').toContain('prefer')
      expect(verdicts, 'no never column').toContain('never')

      // AND: One visual pair, because "no device bezels" is a rule about
      // pictures and reads as one only when it is shown
      const tiles = page.locator('[data-design-imagery-example]')
      const examples = await tiles.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-design-imagery-example'))
      )
      expect(examples, 'no correct-imagery tile').toContain('do')
      expect(examples, 'no misuse tile').toContain('dont')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-086: should list each zone by its pattern and name, with no accent budget, and make the voice half reachable rather than merely mentioned',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two zones under different names, so a page
      // printing one zone for every route fails
      await startServerWithSchema(buildBrandedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand panel is read
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: each zone is listed by its pattern and
      // its name, and the two names differ on this fixture
      const zones = await zonesSection(page)
      await expect(zones).toContainText('/*')
      await expect(zones).toContainText('/app/*')
      await expect(zones).toContainText(/marketing/i)
      await expect(zones).toContainText(/product/i)

      // AND: a zone carries no accent budget, so the section prints none — no budget
      // word, no chip naming one. Read after the positive control above, so an empty
      // section cannot pass it.
      await expect(zones).not.toContainText(/budget/i)

      // AND — THE CLAIM, and it is small on purpose. The zones and the
      // sentence pointing at the Voice page already render. What matters is
      // the one thing that sentence promises: a way THERE. A cross-reference
      // a reader has to navigate by hand is a footnote, not a link, and this
      // console is a set of pages whose whole job is leading an operator
      // between them.
      const toVoice = zones.getByRole('link', { name: /voice/i })
      await expect(toVoice).toHaveCount(1)
      await expect(toVoice).toHaveAttribute('href', /\/voice$/)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-263: should paint a misuse tile in the error tokens rather than in the page’s own ink',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The app whose Brand page draws both do/don't pairs — the mark's
      // misuse pair (`-083`) and the imagery one (`-085`) — on one boot
      await startServerWithSchema(buildImageryOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand panel is read
      await page.goto(BRAND_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE CLAIM, and it is about PAINT rather than about markup.
      //
      // `-083` and `-085` already pin that both tiles exist and carry opposed
      // verdicts. They say nothing about how the `dont` half reads, and the
      // `dont` half is the one a reader must not skim past: a misuse rule set
      // in the same ink as the surrounding prose is a sentence, not a refusal.
      //
      // Neither would see a class that emits nothing. Tailwind v4 mints a `text-X` /
      // `border-X` utility only where a `--color-X` custom property is REGISTERED. The
      // palette registers `--color-error-bg`, `-border`, `-fg`, `-solid` and the
      // numbered ramp — and no bare `--color-error`. So `text-error` and `border-error`
      // would emit NO CSS RULE AT ALL: the note would inherit the page's foreground and
      // the border fall back to `currentColor`, the same ink again.
      //
      // A bare `--color-error` is deliberately not registered. The name is already READ
      // by the default theme layer as the author override slot for `--destructive`, so
      // registering it as a role token would silently repaint every app's error solid;
      // the tiles ask for the two role tokens that exist instead.
      for (const [label, attribute] of VERDICT_PAIRS) {
        await test.step(label, async () => {
          const ink = await readVerdictInk(page, attribute)

          // THE VACUITY GUARD, first, because every assertion below is an
          // inequality between two tokens and a palette that painted them the
          // same colour would make the whole criterion pass on a broken page.
          expect(
            ink.errorFg,
            `${label}: the error ink and the page ink are the same colour, so nothing below can fail`
          ).not.toEqual(ink.foreground)
          expect(
            ink.errorBorder,
            `${label}: the error border and the neutral border are the same colour`
          ).not.toEqual(ink.border)
          expect(
            ink.errorBorder,
            `${label}: the error border and the page ink are the same colour, so a currentColor fallback would read as correct`
          ).not.toEqual(ink.foreground)

          // THE POSITIVE CONTROL: the `do` twin reads in the neutral ink, so a
          // probe that returned the error tone for everything would fail here
          expect(
            ink.doNote,
            `${label}: the correct-use note is painted in the error ink`
          ).not.toEqual(ink.errorFg)

          // THE VERDICT NOTE: error ink, and specifically not the page's own
          expect(
            ink.dontNote,
            `${label}: the misuse note is painted in the page's own ink, not the error ink`
          ).not.toEqual(ink.foreground)
          expect(
            ink.dontNote,
            `${label}: the misuse note does not resolve --color-error-fg`
          ).toEqual(ink.errorFg)

          // THE TILE BORDER: the error border, and specifically neither the
          // neutral border NOR the page ink: a `currentColor` fallback is the page ink,
          // so a check against the neutral border alone would pass on it
          expect(
            ink.dontBorder,
            `${label}: the misuse tile's border is the neutral border`
          ).not.toEqual(ink.border)
          expect(
            ink.dontBorder,
            `${label}: the misuse tile's border fell back to currentColor`
          ).not.toEqual(ink.foreground)
          expect(
            ink.dontBorder,
            `${label}: the misuse tile's border does not resolve --color-error-border`
          ).toEqual(ink.errorBorder)
        })
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-264: should point every Not configured card on the Brand and Voice pages at the published manual, never at a path under the console',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares imagery but no mark, no colour roles and no
      // tone, so both pages draw Not configured cards. Its voice is one word —
      // the pronoun — because the Voice page exists only where a voice is
      // declared at all.
      await startServerWithSchema(withBareVoice(buildImageryOnlyApp()), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const path of [BRAND_PATH, `${CONSOLE_PATH}/voice`]) {
        // WHEN: The page is opened
        await page.goto(path)
        const links = page.locator('[data-design-not-configured] a')

        // THEN: There is at least one card to read (an empty set passes anything)
        expect(await links.count(), `${path} drew no Not configured card`).toBeGreaterThan(0)

        // THEN: Every card links to the manual on sovrium.com. A relative
        // `/en/docs/...` href is prefixed by the mount into `/_admin/en/docs/...`,
        // which the console answers with 404.
        for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
          expect(href, `${path}: a card links to ${href}`).toMatch(
            /^https:\/\/sovrium\.com\/en\/docs\/[a-z0-9-]+$/
          )
        }
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-277: should answer 404 on the Brand page, and list no Brand row, for an app whose design declares tokens and no identity',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose `design` sets colours and nothing of its identity —
      // no mark, no colour roles, no imagery, no principles, no zones. Tokens
      // are a theme, not a brand.
      await startServerWithSchema(
        {
          name: 'tokens-only-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          design: { colors: { primary: BRAND.roleValue } },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the section serves this admin, and Foundations —
      // the page every app has — renders. A 404 below would otherwise be the
      // same answer as a console that is not mounted at all.
      expect((await page.request.get(`${CONSOLE_PATH}/foundations`)).status()).toBe(200)

      // WHEN: The Brand page is requested by its address
      const brand = await page.request.get(BRAND_PATH)

      // THEN: It answers 404, exactly as an unknown path does — never a page of
      // "Not configured" cards about an identity the app never claimed
      expect(brand.status()).toBe(404)

      // AND: The section's Overview offers no row leading there
      await page.goto(CONSOLE_PATH)
      await expect(page.getByTestId('design-system-card-foundations')).toBeVisible()
      await expect(page.getByTestId('design-system-card-brand')).toHaveCount(0)
    }
  )

  // -- SPLIT REGRESSION SIBLING (@regression) — the Brand panel
  //
  // Regression step coverage is COLLECTIVE across a file's `@regression` siblings, so
  // this sibling covers the Brand panel alone, `-041` and `-051` sharing one page and
  // one boot. --
  test(
    'ADMIN-DESIGN-SYSTEM-BRAND-REGRESSION: an operator reads the brand identity — the mark, its rules, its roles — and an imagery-only app is not told it declared nothing',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('Setup: boot an app whose design key carries only imagery and a one-word voice', async () => {
        // The voice is there for `-264`'s second page alone: Voice is served
        // only where a voice is declared, and nothing on Brand reads it.
        await startServerWithSchema(withBareVoice(buildImageryOnlyApp()), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-041: imagery-only guidance renders on Brand, and the panel does not claim emptiness', async () => {
        await page.goto(BRAND_PATH)
        const surface = page.getByTestId('preview-surface')
        await expect(surface).toBeVisible()
        await expect(surface).not.toContainText('Nothing declared yet')

        const imagery = page.getByTestId('design-system-imagery')
        await expect(imagery).toContainText(IMAGERY.iconSet)
        await expect(imagery).toContainText(IMAGERY.photography[0])

        // No mark declared, so none drawn — and the key that would produce one
        // is named rather than the region left blank
        await expect(page.locator('[data-design-logo]')).toHaveCount(0)
        await expect(page.getByTestId('design-system-logo')).toContainText('design.logo')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-083: the mark shows what declaring one would publish', async () => {
        const states = page.getByTestId('design-system-mark-states')
        await expect(states.getByRole('link', { name: /Worked example/i })).toHaveCount(1)
        await expect(page.getByTestId('design-system-mark-lockup')).toContainText(/clear space/i)

        const verdicts = await page
          .locator('[data-design-mark-example]')
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('data-design-mark-example'))
          )
        expect(verdicts).toContain('do')
        expect(verdicts).toContain('dont')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-084: undeclared colour roles are named, not demonstrated', async () => {
        await expectNotConfiguredCard(
          page.getByTestId('design-system-color-roles'),
          'design.colorRoles'
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-085: the imagery rules are set against what they refuse', async () => {
        const verdicts = await page
          .locator('[data-design-imagery-verdict]')
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('data-design-imagery-verdict'))
          )
        expect(verdicts).toContain('prefer')
        expect(verdicts).toContain('never')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-263: both misuse tiles are painted in the error tokens, not the page ink', async () => {
        // Before the re-boot below, because both pairs render on the
        // imagery-only app and the branded fixture would pay a second boot for
        // nothing. The vacuity guard travels with the claim: an inequality
        // between two tokens the palette had merged would pass on a dead page.
        for (const [, attribute] of VERDICT_PAIRS) {
          const ink = await readVerdictInk(page, attribute)
          expect(ink.errorFg).not.toEqual(ink.foreground)
          expect(ink.errorBorder).not.toEqual(ink.foreground)
          expect(ink.dontNote).toEqual(ink.errorFg)
          expect(ink.dontBorder).toEqual(ink.errorBorder)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-092: the page draws no worked example, and names what is undeclared', async () => {
        await expect(page.locator('[data-design-worked-example]')).toHaveCount(0)
        // The guard: an absence on a page that failed to render is free.
        expect(await page.locator('[data-design-not-configured]').count()).toBeGreaterThan(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-264: every card on Brand and Voice links to sovrium.com, not under /_admin', async () => {
        for (const path of [BRAND_PATH, `${CONSOLE_PATH}/voice`]) {
          await page.goto(path)
          const links = page.locator('[data-design-not-configured] a')
          expect(await links.count()).toBeGreaterThan(0)
          for (const href of await links.evaluateAll((as) =>
            as.map((a) => a.getAttribute('href'))
          )) {
            expect(href).toMatch(/^https:\/\/sovrium\.com\/en\/docs\/[a-z0-9-]+$/)
          }
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-051: a declared mark renders with its placement rules and colour roles', async () => {
        await startServerWithSchema(buildBrandedApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(BRAND_PATH)

        const logo = page.getByTestId('design-system-logo')
        await expect(logo.locator(`img[src="${BRAND.logoSrc}"]`)).toHaveAttribute('alt', BRAND.alt)
        await expect(logo).toContainText(BRAND.clearSpace)
        await expect(logo).toContainText(BRAND.minWidth)
        await expect(logo).toContainText(BRAND.misuse[0])
        await expect(page.getByTestId('design-system-color-roles')).toContainText(BRAND.roleUsage)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-086: each zone is listed with no accent budget, and the voice half is reachable', async () => {
        const zones = await zonesSection(page)
        await expect(zones).toContainText(/marketing/i)
        await expect(zones).toContainText(/product/i)
        await expect(zones).not.toContainText(/budget/i)
        await expect(zones.getByRole('link', { name: /voice/i })).toHaveAttribute(
          'href',
          /\/voice$/
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-277: an app whose design is tokens only has no Brand page', async () => {
        await startServerWithSchema(
          {
            name: 'tokens-only-app',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            design: { colors: { primary: BRAND.roleValue } },
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await page.request.get(`${CONSOLE_PATH}/foundations`)).status()).toBe(200)
        expect((await page.request.get(BRAND_PATH)).status()).toBe(404)
        await page.goto(CONSOLE_PATH)
        await expect(page.getByTestId('design-system-card-brand')).toHaveCount(0)
      })
    }
  )
})
