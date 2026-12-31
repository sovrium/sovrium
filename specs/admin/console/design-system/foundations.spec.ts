/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { INHERITED_FONT_TOKENS } from '@/domain/models/app/design/inherited-tokens.generated'
import {
  APP_SCOPE,
  computedBackground,
  computedShellBackground,
  resolvedTokenOn,
} from '@/specs/admin/_theme-probes'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the FOUNDATIONS panel of the design-system console
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-FOUNDATIONS
 *
 * `specs/admin/console/design-system/console.spec.ts` owns the FRAME — the nav row, the
 * theme isolation, the 404 guard, the confidentiality bound. This file owns
 * what the Foundations page puts inside the app scope.
 *
 * ─── ONE SCHEME AXIS, AND ONE PLACE THE ARTIFACT LIVES --
 *
 * The console page IS the artifact: there is no standalone
 * `${CONSOLE_PATH}/preview/<section>` route and no `Open full page` link. See the
 * `FOUNDATIONS_CONSOLE_PATH` note for the `:root` trap that decides where a token is
 * read.
 *
 * The section has ONE scheme axis, the console's own: a second control setting the
 * scheme on the app SCOPE alone would disagree with a stored theme. `-073` specifies it.
 *
 * `?scheme=dark` survives as a DEEP LINK only, and `-010` and `-057` use it: it sets the
 * section's one scheme axis for one request rather than a second axis of its own.
 *
 * ─── A SWATCH SHIPS BOTH SCHEMES ────────────────────────────────────
 *
 * The server cannot know a client-side stored theme, so each chip renders a
 * `[data-design-scheme="light"]` block and a `[data-design-scheme="dark"]` one
 * and CSS hides the other. Three idioms therefore say nothing here: `toContainText` on a
 * chip, a bare `[data-design-contrast]` locator, and `toHaveCount(0)` on the
 * dark-contrast note. `VISIBLE_SCHEME_BLOCK` carries the full reasoning; every affected
 * assertion names it at its own call site.
 *
 * ─── THE CORRECTNESS DEFECT RANKS ABOVE EVERY RICHNESS CRITERION ────────────
 *
 * A swatch that repaints while its printed label does not — near-black under a label
 * reading the light value — is well-formed, confident and wrong. A design system that
 * lies about its own values is worse than one that is thin, which is why
 * `-010` and `-011` come first and the seven richness specs after them.
 *
 * ─── `-010` SPECS THE INVARIANT, NOT ONE SHAPE ────────────────────────────────
 *
 * The DTCG document is SINGLE-MODE by design, so two shapes are possible: build a second
 * document from the dark palette, or print both values as a labelled pair. `-010`
 * asserts only that **the value a swatch prints is the value it paints**, which either
 * shape satisfies. It deliberately does NOT assert the absence of the light value,
 * because that would outlaw the pair.
 *
 * ─── ONE HOOK PER SPECIMEN, AND WHY IT IS THE ELEMENT ITSELF ────────────────
 *
 * Every specimen carries `data-testid="design-system-<kind>-<token>"` ON THE
 * PAINTED ELEMENT, not on a wrapper around it. That is not a convenience: the
 * whole claim of `-010` is a pairing of what one element PAINTS with what the
 * same element PRINTS, and a wrapper would let a build satisfy each half on a
 * different node. Labels sit ON the swatch, so the swatch is the coloured surface and
 * the labels are inside it. Author `data-testid` beats the renderer default
 * (`buildTestId`, `props-builder.ts`).
 *
 * ─── HOW A SPECIMEN CAN PAINT AN AUTHOR-DECLARED TOKEN AT ALL ───────────────
 *
 * A runtime-composed `bg-${name}` never enters the Tailwind candidate corpus
 * and is dropped from the compiled CSS with NO error, in dev and in the
 * binary alike. An arbitrary `style` object, by contrast, survives: the props
 * builder strips only `animation` and `style`, then re-attaches `style`
 * merged. So `signature` can be painted without minting a utility and without
 * a new component primitive (DEC-025 Rule #1 holds).
 *
 * ─── VACUITY ────────────────────────────────────────────────────────────────
 *
 * Every spec below pairs its claim with a positive control, because a page
 * that renders NOTHING satisfies most of them for free: "no light value in
 * dark mode" is trivially true on an empty document, and so is "no swatch
 * label painted with the page background". The controls are the assertions
 * that make the claims mean something — they are not decoration, and removing
 * one turns its spec into a tautology.
 *
 * No `toHaveScreenshot` and no `toMatchAriaSnapshot`, on any surface
 * (`docs/architecture/testing-strategy/19-per-platform-snapshots.md`).
 */

const ADMIN = {
  email: 'foundations-admin@example.com',
  password: 'AdminPass123!',
  name: 'Foundations Admin',
}

const CONSOLE_PATH = '/_admin/design-system'

/**
 * The console pages this file reads.
 *
 * The artifact IS the console page: there is no standalone preview document.
 *
 * ─── WHERE A TOKEN IS READ, WHICH IS THE TRAP --
 *
 * On a console page `:root` carries SOVRIUM's chrome theme and the operator's tokens
 * live under `[data-design-app-scope]` — the scoped layer's dark arm is emitted at
 * `.dark [data-design-app-scope]` (`DESIGN_SCOPE_DARK_SELECTOR`,
 * `scoped-theme-layer.ts`). A root read would answer about the CHROME and pass for the
 * wrong reason, so every operator-token read in this file is `resolvedTokenOn(page,
 * APP_SCOPE, …)`. The only root reads are in `-073`, where the chrome IS the subject.
 */
const FOUNDATIONS_CONSOLE_PATH = `${CONSOLE_PATH}/foundations`
const VOICE_CONSOLE_PATH = `${CONSOLE_PATH}/voice`
const EXPORT_PATH = '/api/admin/design-system.json'

/**
 * The section pages this file's fixture is served — the population `-073`
 * sweeps for the one scheme toggle.
 *
 * Three, because Components and Brand exist only where the app declares
 * templates and the identity half of `design`, and `buildFoundationsApp`
 * declares neither: on this fixture those two paths answer 404, which
 * `ADMIN-DESIGN-SYSTEM-005` and the page gates (`-276`, `-277`) assert. A
 * sweep reading zero toggles on a 404 would report it as a missing control.
 * There is no UI kit page and no `For agents` page; `ADMIN-DESIGN-SYSTEM-004` asserts
 * their absence for an admin too.
 *
 * Every page here comes from one builder and the shell appends its toggle for
 * every page kind, so the sweep needs no second builder's output to be honest.
 */
const CONSOLE_PAGE_KINDS: readonly string[] = [
  CONSOLE_PATH,
  `${CONSOLE_PATH}/foundations`,
  `${CONSOLE_PATH}/voice`,
]

/**
 * Admin pages OUTSIDE the section, where no section-owned scheme toggle is drawn either.
 *
 * What this list is FOR is a name guard. `design-system-scheme-toggle` is counted ZERO
 * here and inside the section alike, and the shell deliberately keeps a name of its own
 * (`shell.ts` says why). Renaming a shell control onto that testid would push the count
 * above zero on every route. The zero is always PAIRED with a positive count of the
 * shell's own scheme choice, because a count of zero on its own is satisfied by a page
 * that rendered nothing.
 */
const NON_SECTION_ADMIN_PAGES: readonly string[] = ['/_admin', '/_admin/users']

/** The `$extensions` namespace the Sovrium guidance layer rides in. */
const EXTENSION_KEY = 'com.sovrium.design-system'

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

const DARK = {
  background: '#001133',
  foreground: '#ccddff',
  primary: '#33ff99',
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
 * The fixture app: a loud palette in both schemes, plus one declaration of
 * every kind the foundations panel is supposed to render — including shadows,
 * breakpoints beyond the declared one, the dark palette, and the two the export flags
 * as discarded (`fonts.body.lineHeight` is inert, `fonts.body.letterSpacing` is
 * unmappable).
 */
const buildFoundationsApp = () => ({
  name: 'design-system-foundations-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { ...LIGHT },
    darkColors: { ...DARK },
    spacing: { gap: '8px', section: '4rem' },
    radius: { card: '10px', pill: '9999px' },
    elevation: { md: '0 4px 6px -1px rgb(0 0 0 / 0.1)' },
    breakpoints: { md: '900px' },
    typeScale: {
      families: {
        body: {
          family: 'Georgia',
          fallback: 'serif',
          lineHeight: '1.6',
          letterSpacing: '0.02em',
        },
        heading: { family: 'Courier New', fallback: 'monospace' },
      },
    },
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
 * A declared type ladder — three steps, each with a distinctive size.
 *
 * ─── THERE IS NO INHERITED TYPE SCALE, AND THAT IS THE POINT OF `-052` ──────
 *
 * `inherited-tokens.ts` carries INHERITED_* tables for colour, radius,
 * duration, font, spacing and breakpoint, and deliberately none for typography.
 * So `document.typography` is `{}` for an app that declares no `typeScale`, and
 * the app renders at Tailwind's own defaults. Two consequences this fixture
 * exists to hold apart:
 *
 *  - WITH a declaration, the ladder is a projection of `document.typography`
 *    and must match it step for step.
 *  - WITHOUT one, there is nothing honest to draw, and the panel must say so
 *    by name rather than invent a ladder. `buildFoundationsApp` is that case —
 *    it declares fonts and no `typeScale`.
 */
const TYPE_SCALE = {
  h1: { size: '2.75rem', lineHeight: 1.15, weight: 600 },
  body: { size: '0.9375rem', lineHeight: 1.55 },
  caption: { size: '0.6875rem', lineHeight: 1.4 },
} as const

/**
 * The foundations app colouring three code syntax roles (`-316`), each from a
 * colour of its own palette that clears the 4.5:1 floor a code role must reach
 * on the code block in both schemes. `function` is left to the default colours.
 */
const buildCodeRolesApp = () => {
  const app = buildFoundationsApp()
  return {
    ...app,
    name: 'design-system-code-roles-app',
    design: {
      ...app.design,
      colors: { ...app.design.colors, clay: '#8a2f12', moss: '#2f5a2a', slate: '#3d4451' },
      darkColors: { ...app.design.darkColors, clay: '#f2a37f', moss: '#9fd18f', slate: '#c4cad6' },
      code: { tokens: { keyword: 'clay', string: 'moss', comment: 'slate' } },
    },
  }
}

/** One declared code role's row in the Foundations Code section. */
const codeRoleRow = (page: Page, role: string) => page.getByTestId(`design-system-code-${role}`)

const buildTypeScaleApp = () => ({
  name: 'type-scale-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    typeScale: {
      steps: {
        h1: { ...TYPE_SCALE.h1 },
        body: { ...TYPE_SCALE.body },
        caption: { ...TYPE_SCALE.caption },
      },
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
 * A palette carrying one pair that PASSES WCAG AA and one that fails it.
 *
 * Both halves are required. A page that printed a constant "AA" badge passes a
 * fixture whose every pair passes; a page that printed a constant failure
 * passes a fixture whose every pair fails. The two-sided fixture is what makes
 * the badge an assertion about a computation.
 *
 * The ratios are not written down here — `wcagContrast` below computes them
 * from these hexes by the published formula, so the spec's expectation is
 * derived independently of whatever the implementation does.
 */
const CONTRAST = {
  background: '#ffffff',
  foreground: '#111111',
  /** A brand fill. A fill is not read as text, so it carries no badge (`-315`). */
  primary: '#cbd0cc',
  /** The ground `muted-foreground` is measured on. */
  muted: '#f5f5f5',
  /**
   * Deliberately too light on its muted ground: secondary text nobody can read,
   * a real, common, silent accessibility bug, and a TEXT role, so it is graded.
   */
  'muted-foreground': '#b8b8b8',
} as const

const buildContrastApp = () => ({
  name: 'contrast-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: {
      background: CONTRAST.background,
      foreground: CONTRAST.foreground,
      primary: CONTRAST.primary,
      muted: CONTRAST.muted,
      'muted-foreground': CONTRAST['muted-foreground'],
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
 * An app that declares NOTHING in the `design` block — the common case.
 *
 * Every other fixture in this file declares one of everything so a populated
 * panel can be judged in a single render. That is the right shape for asking
 * "does a declaration reach the surface", and the WRONG shape for asking "does
 * an app that declared nothing still learn what it ships" — which is the
 * question `-016` already settled for breakpoints and `-066`/`-067`/`-068`
 * settle for elevation and motion.
 *
 * A fixture declaring shadows cannot fail the way the shipped apps fail:
 * an ordinary app declares no `theme.shadows` and no
 * `theme.animations`, so the sections keyed off those declarations are exactly
 * the sections their operators never see.
 */
const buildInheritedApp = () => ({
  name: 'design-system-inherited-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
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
 * A brand palette in shadcn's own names, declared LIGHT ONLY (`-285`…`-289`).
 *
 * A brown primary, its white ink, a warm accent, and no dark colour at all. One key is
 * written in Sovrium's older vocabulary on purpose — `background-raised` — because its
 * shadcn twin is `card`, and the page must show it as `card`, declared.
 *
 * `secondary` is declared too, so the pairing criterion has a second
 * `*-foreground` whose ground is not the page.
 */
const ATELIER = {
  primary: '#7c4a1e',
  'primary-foreground': '#ffffff',
  secondary: '#e8ddd0',
  accent: '#f5efe6',
  'background-raised': '#fbf8f3',
} as const

/** `#7c4a1e` in Oklch, rounded: the hue a derived shade must keep. */
const ATELIER_PRIMARY_OKLCH = { l: 0.459, c: 0.089, h: 58.8 } as const

/** The ink the engine derives for a light surface declared without its foreground. */
const DERIVED_DARK_INK = '#09090b'

/** shadcn's default `accent-foreground`, which a derived ink replaces. */
const PLATFORM_ACCENT_FOREGROUND = '#171717'

/** The platform's own hover shade, which a brand primary must not hover to. */
const PLATFORM_PRIMARY_HOVER = 'oklch(0.272 0 0)'

/**
 * The colour roles the Foundations page lists, in shadcn's own names and its
 * `globals.css` order. Sidebar and chart variables are drawn elsewhere.
 */
const SHADCN_COLOR_ORDER = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'border',
  'input',
  'ring',
] as const

/** Sovrium's older role names, listed only when the app declares the key itself. */
const RETIRED_COLOR_NAMES = [
  'background-subtle',
  'background-raised',
  'background-overlay',
  'foreground-muted',
  'foreground-subtle',
  'foreground-inverse',
  'primary-hover',
  'primary-active',
  'error',
  'success',
  'warning',
  'info',
] as const

/**
 * The shadcn base-nova DARK defaults a light-only app falls back to, for the
 * three roles `-289` reads. Written down rather than imported: the spec's
 * expectation must not move when the table it checks does.
 */
const SHADCN_DARK_DEFAULTS = {
  background: 'oklch(0.145 0 0)',
  foreground: 'oklch(0.985 0 0)',
  card: 'oklch(0.205 0 0)',
} as const

const buildAtelierPaletteApp = () => ({
  name: 'atelier-palette-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: { colors: { ...ATELIER } },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { className: 'text-primary', 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})

/**
 * An app declaring two of Sovrium's semantic extension roles, and not the
 * third (`-019`): `success` and `info` are listed, `warning` is not.
 */
const DECLARED_SEMANTIC = { success: '#1f7a4d', info: '#2563eb' } as const

const buildDeclaredSemanticApp = () => ({
  ...buildAtelierPaletteApp(),
  name: 'declared-semantic-app',
  design: { colors: { ...ATELIER, ...DECLARED_SEMANTIC } },
})

/**
 * The Oklch lightness, chroma and hue a computed `oklch(L C H)` string spells,
 * or `undefined` for any other spelling — so a caller comparing hues fails
 * loudly on an `rgb()` rather than comparing two `NaN`s.
 */
const oklchParts = (value: string): { l: number; c: number; h: number } | undefined => {
  const match = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/.exec(value.trim())
  if (match === null) return undefined
  const lightness = Number(match[1]) / (match[2] === '%' ? 100 : 1)
  return { l: lightness, c: Number(match[3]), h: Number(match[4]) }
}

/**
 * Four easing curves, each a visibly different SHAPE.
 *
 * Chosen so no two share a control point and none matches a platform default:
 * a drawing that ignored the config and plotted `--ease-*` would reproduce
 * none of these, and a drawing that plotted the wrong one of the four would
 * miss on the first ratio.
 */
const EASINGS = {
  gentle: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
  snappy: 'cubic-bezier(0.5, 0, 0.75, 0)',
  swoop: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
  overshoot: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
} as const

const buildEasingApp = () => ({
  name: 'design-system-easing-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    motion: { easings: { ...EASINGS } },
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

/** The one platform curve the override fixture replaces, and what it replaces it with. */
const OVERRIDDEN_EASING = { name: 'default', value: 'cubic-bezier(0.9, 0.1, 0.1, 0.9)' } as const

/**
 * An app that redefines exactly ONE of the four platform curves.
 *
 * The other three are what make it an override test rather than a declaration
 * test: `{ ...INHERITED, ...declared }` keeps them and a naive `declared`-only
 * read drops them, and the two are indistinguishable on an app that declares
 * all four.
 */
const buildEasingOverrideApp = () => ({
  name: 'design-system-easing-override-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    motion: { easings: { [OVERRIDDEN_EASING.name]: OVERRIDDEN_EASING.value } },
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
 * There is deliberately NO out-of-gamut fixture here.
 *
 * `ColorValueSchema` admits only hex, `rgb(`/`rgba(` and `hsl(`/`hsla(`, and every one
 * of those notations is sRGB — so no app-declared colour can sit outside the gamut, and
 * the state is unreachable from a config by construction. The behaviour is pinned as a
 * unit test on the pure function instead
 * (`src/domain/kernel/color/color-contrast.test.ts`). See the note at the end of
 * `-077`.
 */

/**
 * Oklch → sRGB, by the published Oklab matrices and the sRGB transfer function.
 *
 * Computed here rather than imported, for the reason `wcagContrast` below is:
 * a spec that imported the helper would assert the page calls the function it
 * calls, and would agree with it while both were wrong. Returns `undefined`
 * when any channel falls outside `[0, 1]`, because that is precisely the case
 * where no hex is a faithful equivalent.
 */
const srgbFromOklch = (value: string): readonly number[] | undefined => {
  const match = value.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (match === null) return undefined
  const lightness = Number(match[1])
  const chroma = Number(match[2])
  const hue = (Number(match[3]) * Math.PI) / 180

  const a = chroma * Math.cos(hue)
  const b = chroma * Math.sin(hue)
  const long = (lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3
  const medium = (lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3
  const short = (lightness - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3

  const linear = [
    4.076_741_662_1 * long - 3.307_711_591_3 * medium + 0.230_969_929_2 * short,
    -1.268_438_004_6 * long + 2.609_757_401_1 * medium - 0.341_319_396_5 * short,
    -0.004_196_086_3 * long - 0.703_418_614_7 * medium + 1.707_614_701 * short,
  ]
  if (linear.some((channel) => channel < -0.000_001 || channel > 1.000_001)) return undefined

  return linear.map((channel) => {
    const clamped = Math.min(1, Math.max(0, channel))
    const encoded = clamped <= 0.003_130_8 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
    return Math.round(encoded * 255)
  })
}

/** The `#rrggbb` a channel triple spells, upper-case. */
const hexOf = (channels: readonly number[]): string =>
  `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase()

/** The `#RRGGBB` an in-gamut `oklch()` value spells — `#` alone when it is out of gamut. */
const hexOfOklch = (oklch: string): string => hexOf(srgbFromOklch(oklch) ?? [])

/**
 * ─── WHY NONE OF THE MOTION CRITERIA READS A CSS VARIABLE ───────────────────
 *
 * `--shadow-*`, `--duration-*` and `--ease-*` are all registered in `@theme`
 * blocks (`V1_THEME_NONCOLOR_REGISTRATIONS`), and Tailwind v4 drops a theme
 * variable no generated utility references. Nothing on the Foundations page
 * uses a `shadow-md` / `duration-fast` / `ease-enter` utility, so all three
 * read back as `''` from the live cascade.
 *
 * Each criterion therefore takes the strongest oracle actually available to
 * it: `-067` reads `document.duration` (the export merges the inherited
 * table); `-068` declares its own curves and reads them back out of
 * `unmappable`; `-066` has neither and so claims disclosure and scale rather
 * than values, leaving value fidelity to `-015`.
 */

/**
 * The four control-point ratios of a `cubic-bezier(x1, y1, x2, y2)` value.
 *
 * Returns `undefined` for anything that is not a four-argument cubic-bezier, so
 * a caller asserting on the result fails loudly rather than comparing
 * `undefined` to `undefined`.
 */
const bezierControlPoints = (value: string): readonly number[] | undefined => {
  const match = value.match(/cubic-bezier\(([^)]+)\)/)
  if (match === null) return undefined
  const parts = (match[1] ?? '').split(',').map((part) => Number(part.trim()))
  return parts.length === 4 && parts.every((part) => Number.isFinite(part)) ? parts : undefined
}

/**
 * The control-point ratios an SVG cubic path ENCODES, recovered from its own
 * endpoints.
 *
 * ─── WHY THE RATIOS AND NOT THE COORDINATES ────────────────────────────────
 *
 * `-068`'s claim is that the drawing is DERIVED from the token, so that moving
 * `theme.animations.easing.enter` moves the curve. Asserting the literal `d`
 * would pin the viewBox, the 64x40 plot area and the 4px inset of one
 * particular drawing — an implementation that plotted the same curve in a
 * different box would be correct and would fail.
 *
 * Normalising each control point against the path's OWN start and end recovers
 * the bezier's four ratios from any linear plot, so the assertion survives a
 * re-scale and still fails on a hardcoded or wrong curve.
 *
 * `M x0 y0 C c1x c1y, c2x c2y, x1 y1` — y is inverted because SVG grows
 * downward and an easing plot grows upward.
 */
const pathControlPoints = (d: string): readonly number[] | undefined => {
  const numbers = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]))
  if (numbers.length < 8) return undefined
  const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = numbers as unknown as readonly number[]
  const spanX = (x1 ?? 0) - (x0 ?? 0)
  const spanY = (y0 ?? 0) - (y1 ?? 0)
  if (spanX === 0 || spanY === 0) return undefined
  return [
    ((c1x ?? 0) - (x0 ?? 0)) / spanX,
    ((y0 ?? 0) - (c1y ?? 0)) / spanY,
    ((c2x ?? 0) - (x0 ?? 0)) / spanX,
    ((y0 ?? 0) - (c2y ?? 0)) / spanY,
  ]
}

/**
 * WCAG 2.x relative-luminance contrast, computed from two sRGB hexes.
 *
 * Written out here rather than imported so the expectation is INDEPENDENT of
 * the implementation: importing the production helper would make this spec
 * assert only that the page calls the function it calls.
 *
 * Note for the implementer: `contrastRatio` in
 * `src/domain/kernel/color/option-chip-color.ts` is HEX-ONLY, and the
 * platform's own tokens are `oklch(...)`. A new pure domain utility handling
 * oklch (plus hex and rgb) is the missing piece — `src/domain/kernel/color/`,
 * not `src/domain/models/app/`, so no AppSchema surface changes.
 */
const srgbChannel = (value: number): number =>
  value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
  return 0.2126 * srgbChannel(r ?? 0) + 0.7152 * srgbChannel(g ?? 0) + 0.0722 * srgbChannel(b ?? 0)
}

const wcagContrast = (hexA: string, hexB: string): number => {
  const [light, dark] = [relativeLuminance(hexA), relativeLuminance(hexB)].toSorted((a, b) => b - a)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

/**
 * The subtree on the Foundations console page that carries the OPERATOR's
 * design system.
 *
 * The page is `/_admin/design-system/foundations`, NOT the section root: under
 * the IA revision the root became an Overview that summarises and links, and
 * draws no scope at all (`ADMIN-DESIGN-SYSTEM-008`).
 *
 * The operator's system renders flat in the console document, under a scoped token
 * layer.
 */
const foundationsScope = (page: Page) => page.locator(APP_SCOPE)

/**
 * The scheme block a reader can actually SEE inside a swatch chip.
 *
 * ─── WHY A SWATCH HOLDS TWO OF EVERYTHING ───────────────────────────────
 *
 * The server cannot know a client-side stored theme, so a chip ships BOTH
 * schemes and CSS picks: `[data-design-scheme="light"]` carries `dark:hidden`,
 * `[data-design-scheme="dark"]` carries `hidden dark:block`. Each block holds
 * that scheme's notations, its copy scopes, its `data-design-color-gamut` and its
 * contrast badge.
 *
 * Three consequences every assertion below has to respect, and each one makes a plain
 * locator say the wrong thing:
 *
 *  - `[data-design-contrast="x"]` matches TWO elements, so a bare
 *    `page.locator(...)` is a strict-mode violation and a `toHaveCount(1)`
 *    fails for a reason that has nothing to do with the claim.
 *  - `textContent` includes `display:none` subtrees, so `toContainText` on a
 *    chip is satisfied by BOTH values in BOTH schemes and DISCRIMINATES
 *    NOTHING. `innerText` excludes them, which is why every printed-value
 *    assertion here reads visible text.
 *  - `innerText()` of a hidden element is the empty string, so a `.first()`
 *    that happens to land on the hidden block reads `''` and matches nothing.
 *
 * `:visible` is Playwright's own pseudo-class and is the right scoping because
 * the claim is about what a reader sees, not about which of two blocks the
 * renderer emitted first.
 */
const VISIBLE_SCHEME_BLOCK = '[data-design-scheme]:visible'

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

/**
 * Whether a computed colour carries no chroma — a grey, by any spelling.
 *
 * Two spellings, because the browser picks one and the choice is not ours:
 * a neutral declared in oklch serializes back as `oklch(L 0 0)`, while the
 * same grey reached through an sRGB fallback comes back as `rgb(n, n, n)`.
 * Reading "is this achromatic" rather than "is it this exact string" is what
 * lets the assertion survive a re-stepped ramp, which is the whole reason the
 * restraint is asserted as a property instead of as a pair of literals.
 */
const isAchromatic = (color: string): boolean => {
  const oklch = /^oklch\(\s*[\d.]+%?\s+0(?:\.0+)?\s+/.exec(color)
  if (oklch !== null) return true
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  return rgb !== null && rgb[1] === rgb[2] && rgb[2] === rgb[3]
}

/** Every rendered width inside a specimen, in whole pixels. */
const renderedWidths = (page: Page, selector: string): Promise<readonly number[]> =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => [
      ...new Set(
        [element, ...element.querySelectorAll('*')].map((node) =>
          Math.round(node.getBoundingClientRect().width)
        )
      ),
    ])

/**
 * The operator's account menu in the console sidebar, where the scheme choice
 * lives: three radio items, Light, Dark and System, and no scheme control anywhere in
 * the header.
 *
 * Addressed by the menu's own testid rather than as "the first dropdown menu":
 * a design-system page can draw dropdown-menu SPECIMENS inside the app scope,
 * and document order is not a sentence about which menu is the operator's.
 */
const accountMenuTrigger = (page: Page) =>
  page
    .getByTestId('operator-menu')
    .and(page.getByRole('button'))
    .or(page.getByTestId('operator-menu').getByRole('button'))
    .first()

/** The scheme choice in the open account menu, by its visible name. */
const schemeChoice = (page: Page, name: 'Light' | 'Dark' | 'System') =>
  page.getByRole('menuitemradio', { name, exact: true })

/** Opens the account menu and waits for its scheme radios. */
const openAccountMenu = async (page: Page): Promise<void> => {
  await accountMenuTrigger(page).click()
  await expect(schemeChoice(page, 'System')).toBeVisible()
}

/** The `data-testid` of every specimen of one kind on the page. */
const specimenTokens = (page: Page, kind: string): Promise<readonly string[]> =>
  page.evaluate(
    (prefix) =>
      [...document.querySelectorAll(`[data-testid^="${prefix}"]`)]
        .map((node) => node.getAttribute('data-testid')?.slice(prefix.length) ?? '')
        .filter(Boolean)
        .sort(),
    `design-system-${kind}-`
  )

/**
 * One row of the breakpoints ledger, by the breakpoint's name.
 *
 * Breakpoints are the one family drawn as a table rather than a specimen — a
 * threshold has no shape to cast — so a row is read through its cells, not
 * through a per-specimen `data-testid`. The table is a client island: its rows
 * arrive after hydration, which the web-first assertions on this locator wait
 * for.
 */
/**
 * Scroll to the Breakpoints section, as a reader does: its ledger is a data
 * table island that mounts once it is seen, and it sits far below the fold.
 */
const scrollToBreakpoints = (page: Page): Promise<void> =>
  page.getByRole('heading', { name: 'Breakpoints', level: 2 }).scrollIntoViewIfNeeded()

const breakpointRow = (page: Page, leaf: string) =>
  page
    .locator('[data-design-breakpoint-list]')
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: leaf, exact: true }) })

/** Every breakpoint name the ledger lists, read off its `Breakpoint` column. */
const breakpointLeaves = async (page: Page): Promise<readonly string[]> => {
  const ledger = page.locator('[data-design-breakpoint-list]')
  const headers = await ledger.getByRole('columnheader').allInnerTexts()
  // A header's text also carries its sort glyph, so it is matched by its start.
  const column = headers.findIndex((header) => header.trim().startsWith('Breakpoint'))
  expect(column).toBeGreaterThanOrEqual(0)
  const rows = ledger.getByRole('row').filter({ has: page.getByRole('cell') })
  const names = await rows.evaluateAll(
    (nodes, index) =>
      nodes.map((row) => row.querySelectorAll('td')[index]?.textContent?.trim() ?? ''),
    column
  )
  return names.filter(Boolean).sort()
}

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-FOUNDATIONS: the foundations panel shows the tokens, and tells the truth about them', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-010: should print the value a swatch paints in the scheme it is being read in, in the text a reader can see',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a light palette AND a dark one that differs on
      // every token, so "printed the wrong scheme's value" is visible rather
      // than inferred
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Foundations page is opened and its panel read in the
      // DEFAULT (light) scheme
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(foundationsScope(page)).toHaveCount(1)

      // The swatch a reader SEES, and the value it names in the text they can
      // read. `innerText` rather than `textContent`, for the reason
      // `VISIBLE_SCHEME_BLOCK` records: a chip ships both schemes and hides one, so
      // `textContent` contains both values in both schemes.
      const swatchVisibleText = (token: string): Promise<string> =>
        page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-${token}"]`).innerText()

      // THEN — THE POSITIVE CONTROL, and the half that makes the dark
      // assertions mean anything. In light the panel is already honest: the
      // cascade carries the light value, the swatch paints it, and the swatch
      // prints it. A build that rendered an empty specimen would fail here
      // rather than sail through the dark assertions below.
      expect(await resolvedTokenOn(page, APP_SCOPE, '--background')).toBe(LIGHT.background)
      expect(
        await computedBackground(
          page,
          `${APP_SCOPE} [data-testid="design-system-swatch-background"]`
        )
      ).toBe(RGB.lightBackground)

      // AND — THE LIGHT HALF OF THE CLAIM, THE MIRROR OF THE DARK ONE. Both directions
      // are asserted because the two-block chip makes ONE-directional honesty free: a
      // build that always shows both values satisfies "the dark value is named in dark"
      // and is still telling the reader two things at once.
      expect((await swatchVisibleText('background')).toLowerCase()).toContain(LIGHT.background)
      expect(
        (await swatchVisibleText('background')).toLowerCase(),
        'the light swatch shows the dark value beside the light one'
      ).not.toContain(DARK.background)

      // WHEN: The same page is opened as a `?scheme=dark` deep link.
      //
      // ─── THE DARK ARM READS THE SCOPE --
      //
      // `?scheme=` is a deep link that sets the section's ONE scheme axis for one
      // request (`requestedColorSchemeScript`). The token is read on the scope: on a
      // console page `:root` is Sovrium's chrome, and reading it here would assert the
      // wrong subtree.
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(foundationsScope(page)).toHaveCount(1)
      const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
      expect(isDark, 'the deep link did not put the section into dark').toBe(true)

      // THEN — TWO MORE CONTROLS. The scoped cascade flipped, and the swatch
      // GENUINELY REPAINTED. Both can hold while the words do not move, which is why
      // the claim below is separate.
      expect(await resolvedTokenOn(page, APP_SCOPE, '--background')).toBe(DARK.background)
      expect(
        await computedBackground(
          page,
          `${APP_SCOPE} [data-testid="design-system-swatch-background"]`
        )
      ).toBe(RGB.darkBackground)

      // AND — THE CLAIM, ON VISIBLE TEXT.
      //
      // The dark page's swatch must name the dark value: painting near-black under a
      // label reading bright red would be the page moving without its words.
      //
      // Both values are in the DOM, as two scheme blocks with one hidden, so
      // `textContent` contains both on every page in every scheme and a `toContainText`
      // here would be satisfied by the wrong label. Visible text is what the reader
      // gets and what has to be right.
      //
      // Compared case-folded: which spelling a hex is printed in is `-077`'s claim, and
      // folding here keeps THIS criterion about the VALUE.
      expect((await swatchVisibleText('background')).toLowerCase()).toContain(DARK.background)
      expect(
        (await swatchVisibleText('background')).toLowerCase(),
        'the dark swatch still names the light value in the text a reader sees'
      ).not.toContain(LIGHT.background)

      // AND: A second token, so the claim is about the mechanism rather than
      // about one lucky specimen
      expect(
        await computedBackground(page, `${APP_SCOPE} [data-testid="design-system-swatch-primary"]`)
      ).toBe(RGB.darkPrimary)
      expect((await swatchVisibleText('primary')).toLowerCase()).toContain(DARK.primary)
      expect((await swatchVisibleText('primary')).toLowerCase()).not.toContain(LIGHT.primary)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-011: should disclose the declarations the engine received and discarded rather than dropping them silently',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose config carries one declaration of each discarded
      // kind — an INERT field (validated, then read by nothing) and an
      // UNMAPPABLE one (shipped, but with no faithful DTCG form)
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The export is read
      const document_ = await fetchDocument(page)
      const guidance = (document_ as Record<string, Record<string, Record<string, unknown>>>)[
        '$extensions'
      ]?.[EXTENSION_KEY] as
        | {
            readonly unmappable?: Record<string, string>
            readonly inert?: readonly { path: string }[]
          }
        | undefined

      // THEN — THE POSITIVE CONTROL. The export DOES flag these, so the console
      // assertions below are about a real omission and not about an app that
      // declared nothing. Without this the whole spec passes against a config
      // with no fonts and no shadows. (A dark palette is not filed here: the export
      // carries it as a document of its own, `?mode=dark`.)
      const inertPaths = (guidance?.inert ?? []).map((entry) => entry.path)
      expect(inertPaths).toContain('design.typeScale.families.body.lineHeight')
      const unmappableKeys = Object.keys(guidance?.unmappable ?? {})
      expect(unmappableKeys).toContain('design.typeScale.families.body.letterSpacing')
      expect(unmappableKeys).toContain('design.elevation.md')

      // WHEN: The operator reads the foundations panel instead of the export
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const surface = page.getByTestId('preview-surface')

      // THEN: The inert declaration is named, WITH the value the author wrote.
      //
      // The one thing the operator most needs is that `lineHeight` reaches nothing and
      // can stop being maintained; the surface built for humans says so as well as the
      // JSON does.
      await expect(surface).toContainText('lineHeight')
      await expect(surface).toContainText('1.6')

      // AND: So is the unmappable one. It SHIPS — the reader must not conclude
      // from its absence that Sovrium ignored it.
      await expect(surface).toContainText('letterSpacing')
      await expect(surface).toContainText('0.02em')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-012: should paint every colour token in the document, with each label sitting on its swatch',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose palette includes a non-role brand accent
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The document is read, then the panel that claims to render it
      const document_ = await fetchDocument(page)
      const tokens = Object.keys(
        (document_ as unknown as { readonly color: Record<string, unknown> }).color
      ).sort()

      // THE POSITIVE CONTROL: the document really does carry a palette far
      // larger than the ten-entry allowlist. Without it the equality below is
      // satisfied by an app that happens to declare ten tokens. The floor is 15, below
      // what this fixture carries, on purpose — a control that trips on unrelated token
      // churn stops being a control and becomes maintenance, and anything above 10
      // already makes the point.
      expect(tokens.length).toBeGreaterThan(15)
      expect(tokens).toContain('signature')

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: EVERY token is painted, not ten of them.
      //
      // A fixed list of roles would demote the rest, the brand accent among them, to
      // value rows. A design system whose most important colour is the one it will not
      // show is not a design system.
      expect(await specimenTokens(page, 'swatch')).toEqual(tokens)

      // AND: The brand accent paints its declared colour, rather than merely
      // appearing. This is the assertion the candidate-corpus trap breaks: a
      // runtime-composed `bg-signature` compiles to nothing and paints nothing,
      // with no error anywhere.
      expect(await computedBackground(page, '[data-testid="design-system-swatch-signature"]')).toBe(
        RGB.signature
      )

      // AND: The labels sit ON the swatch.
      //
      // Chips painted `bg-background` would punch the page background through the very
      // colour being labelled. Nothing inside a swatch may paint the page background.
      //
      // ─── SCOPED TO THE VISIBLE SCHEME BLOCK, AND NOT AS A CONVENIENCE ─────
      //
      // `paintedColors` walks `querySelectorAll('*')`, which reaches into a
      // `display:none` subtree and resolves its computed background against the
      // CURRENT cascade. So the hidden dark block's own chips would report the
      // light background and trip this assertion for a reason that has nothing
      // to do with a label sitting off its swatch — a false RED on a correct
      // page, which is worse than no assertion. The claim is about what a reader sees.
      const insideSwatch = await paintedColors(
        page,
        `[data-testid="design-system-swatch-signature"] ${VISIBLE_SCHEME_BLOCK}`
      )
      expect(insideSwatch).not.toContain(RGB.lightBackground)

      // AND — THE CONTROL that keeps the scoping honest: there IS a visible
      // block to read. A selector matching nothing makes `paintedColors` throw
      // rather than pass, but a block that rendered empty would satisfy the
      // absence above for free.
      await expect(
        page.locator(`[data-testid="design-system-swatch-signature"] ${VISIBLE_SCHEME_BLOCK}`)
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-013: should render each spacing token as a bar at the width the token actually measures',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two spacing steps an order of magnitude apart
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The foundations panel is read
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('design-system-spacing-gap')).toBeVisible()
      await expect(page.getByTestId('design-system-spacing-section')).toBeVisible()

      // THEN: Each specimen is a bar at the token's REAL width, not a row of
      // text saying what the width would be. `4rem` is 64px at the root font
      // size, and a spacing scale is a thing you judge by looking at the gaps.
      expect(await renderedWidths(page, '[data-testid="design-system-spacing-gap"]')).toContain(8)
      expect(await renderedWidths(page, '[data-testid="design-system-spacing-section"]')).toContain(
        64
      )

      // AND — THE CONTROL against a specimen that happens to be 8px wide for an
      // unrelated reason: the larger token draws a visibly larger bar. A value
      // table satisfies neither of these, and two bars of equal width satisfy
      // neither the scale nor the point of drawing them.
      const gapWidths = await renderedWidths(page, '[data-testid="design-system-spacing-gap"]')
      const sectionWidths = await renderedWidths(
        page,
        '[data-testid="design-system-spacing-section"]'
      )
      expect(Math.max(...sectionWidths)).toBeGreaterThan(Math.max(...gapWidths))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-014: should render each radius token as a real rounded shape at the declared radius',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a moderate radius and a pill, on top of the
      // seven the v1 layer supplies for free
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const document_ = await fetchDocument(page)
      const tokens = Object.keys(
        (document_ as unknown as { readonly radius: Record<string, unknown> }).radius
      ).sort()

      // THE POSITIVE CONTROL: the radius group is the inherited scale PLUS the
      // author's, so a specimen per token is a real claim about coverage
      expect(tokens).toContain('card')
      expect(tokens).toContain('none')

      // WHEN: The foundations panel is read
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: One shape per token, and each shape is genuinely rounded to its
      // own value — the difference between `none` and `full` is the whole
      // content of a radius scale, and a value table renders both identically.
      expect(await specimenTokens(page, 'radius')).toEqual(tokens)
      expect(
        await computedValues(page, '[data-testid="design-system-radius-card"]', 'border-radius')
      ).toContain('10px')
      expect(
        await computedValues(page, '[data-testid="design-system-radius-pill"]', 'border-radius')
      ).toContain('9999px')

      // AND — THE CONTROL against every specimen inheriting one radius from a
      // shared card class: the flat token really is flat
      expect(
        await computedValues(page, '[data-testid="design-system-radius-none"]', 'border-radius')
      ).toContain('0px')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-015: should render each declared shadow as a real elevated card even though the document has no shadow group',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring one shadow
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The export is read
      const document_ = await fetchDocument(page)

      // THEN — THE CONTROL THAT DEFINES THE WORK. DTCG requires a decomposed
      // five-part shadow, so v1 emits NO shadow group rather than a malformed
      // one, and files the raw CSS under `unmappable`. That is correct and
      // stays correct — which is exactly why the specimen cannot be a
      // projection of the document like every other section.
      expect(document_).not.toHaveProperty('shadow')
      const unmappable = (
        document_ as unknown as {
          readonly $extensions: Record<string, { readonly unmappable?: Record<string, string> }>
        }
      ).$extensions[EXTENSION_KEY]?.unmappable
      expect(unmappable?.['design.elevation.md']).toBe('0 4px 6px -1px rgb(0 0 0 / 0.1)')

      // WHEN: The foundations panel is read
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('design-system-shadow-md')).toBeVisible()

      // THEN: The shadow is CAST, on a real surface. Elevation is the one token
      // family that cannot be read off a value table at all — the string
      // `0 4px 6px -1px rgb(0 0 0 / 0.1)` tells an operator nothing about
      // whether their cards lift.
      const shadows = await computedValues(
        page,
        '[data-testid="design-system-shadow-md"]',
        'box-shadow'
      )
      expect(shadows.some((value) => value !== 'none' && value.includes('4px'))).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-016: should render the responsive thresholds the app ships with, including the ones it never declared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app overriding exactly ONE breakpoint and inheriting the rest
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The foundations panel is read
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the declaration reaches the surface
      await scrollToBreakpoints(page)
      await expect(breakpointRow(page, 'md')).toContainText('900px')

      // AND — THE CLAIM: so do the thresholds the author never wrote.
      //
      // Like every other group in `projectTokenGroups`, `breakpoint` merges an
      // `INHERITED_*` layer under the author's declarations: the common app declares
      // none and still responds at Tailwind's. Inheritance is precisely what an author
      // cannot learn by reading their own config, which is what this console is for.
      await expect(breakpointRow(page, 'lg')).toBeVisible()
      await expect(breakpointRow(page, 'lg')).toContainText(/\d+(px|rem)/)

      // AND: The group is a scale rather than the single override
      const rendered = await breakpointLeaves(page)
      expect(rendered.length).toBeGreaterThan(1)
      expect(rendered).toContain('md')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-017: should carry a specimen sentence per declared font face, set in that face, in the foundations panel',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two visually unmistakable faces
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The foundations panel is read.
      //
      // The specimen must read a token: hardcoded Tailwind sizes would demonstrate
      // Sovrium's ramp rather than the operator's face.
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('design-system-font-body')).toBeVisible()
      await expect(page.getByTestId('design-system-font-heading')).toBeVisible()

      // THEN: Each specimen is SET in the face it names. A stack printed as
      // text is a string; a sentence rendered in the face is the only thing
      // that answers "what does my app read like?".
      const bodyFaces = await computedValues(
        page,
        '[data-testid="design-system-font-body"]',
        'font-family'
      )
      expect(bodyFaces.some((face) => face.includes('Georgia'))).toBe(true)
      const headingFaces = await computedValues(
        page,
        '[data-testid="design-system-font-heading"]',
        'font-family'
      )
      expect(headingFaces.some((face) => face.includes('Courier New'))).toBe(true)

      // AND — THE CONTROL against both specimens simply inheriting the page
      // font: the two faces genuinely differ from one another
      expect(bodyFaces).not.toEqual(headingFaces)

      // AND: It is a SENTENCE, not the family name repeated. A specimen has to
      // be long enough to show how the face behaves across a line.
      await expect(page.getByTestId('design-system-font-body')).toContainText(/(\S+\s+){5}\S+/)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-063: should show only the inherited font families the runtime ships, and no serif specimen',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The foundations app, which declares two faces of its own
      // (`body`, `heading`) on top of whatever the platform hands it
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The foundations panel is read
      await page.goto(FOUNDATIONS_CONSOLE_PATH)

      // THEN — THE POSITIVE CONTROL, READ FIRST. The two families the engine
      // genuinely emits are drawn. Without this, every absence below would pass
      // identically against a page that rendered no inherited specimen at all,
      // which is a different defect wearing the same result.
      await expect(page.getByTestId('design-system-font-sans')).toBeVisible()
      await expect(page.getByTestId('design-system-font-mono')).toBeVisible()

      // AND: There is no serif specimen.
      //
      // ADR-024 ships no serif face: there is no `--font-serif`, so a serif specimen
      // would offer the operator a family their app cannot paint. A specimen is the
      // most persuasive form that lie can take: it is a sentence set in a face, which
      // reads as proof the face is available.
      await expect(page.getByTestId('design-system-font-serif')).toHaveCount(0)

      // AND: A serif face is not NAMED by any specimen either. Each one prints `${name}
      // · ${stack}` as visible text, so a build that dropped the `serif` KEY while
      // leaving `Source Serif 4` inside another stack's fallback chain would pass the
      // assertion above and still tell the reader the face is there. The inherited sans
      // family's own name is this clause's control — it proves the stacks are printed
      // at all, without which the absence below would be about an empty string. It is
      // read off the generated token contract, not copied, so the default face can move
      // with the registry snapshot without this control going stale.
      const inheritedSans = INHERITED_FONT_TOKENS['sans']?.[0] ?? ''
      expect(inheritedSans).not.toBe('')
      const specimens = await page.locator('[data-testid^="design-system-font-"]').allInnerTexts()
      expect(specimens.join('\n')).toContain(inheritedSans)
      expect(specimens.join('\n')).not.toContain('Source Serif')

      // AND — THE COUNT. Four specimens: two inherited, two declared. This pins
      // the absolute number rather than only the absence, so removing serif by
      // removing the whole inherited layer — which would satisfy every
      // assertion above except the control — fails here instead of shipping.
      await expect(page.locator('[data-testid^="design-system-font-"]')).toHaveCount(4)
    }
  )

  // ─── THE SEMANTIC EXTENSION ROLES --
  //
  // The Foundations page lists shadcn's own roles (`-286`, ADR-045), and `success`,
  // `warning` and `info` are Sovrium extension keys with no shadcn twin: an app that
  // never declared them is not shown them at all. The claim is the one the extension
  // roles carry: listed where declared, named beside the value declared, in both
  // schemes.
  test(
    'ADMIN-DESIGN-SYSTEM-019: should list a semantic extension role — success, warning, info — only where the app declares it, naming it beside the value it declares in both schemes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring `success` and `info`, and not `warning`
      await startServerWithSchema(buildDeclaredSemanticApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The colour section is read in light
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The two declared roles are listed, each naming itself and
      // printing the value it declared
      for (const [role, hex] of Object.entries(DECLARED_SEMANTIC)) {
        const painted = page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`)
        await expect(painted, `the declared ${role} is listed`).toHaveCount(1)
        await expect(painted.locator(VISIBLE_SCHEME_BLOCK)).toContainText(new RegExp(hex, 'i'))
        await expect(painted).toContainText(role)
      }

      // AND: The undeclared one is not — an inherited grey is not this app's
      await expect(
        page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-warning"]`)
      ).toHaveCount(0)

      // WHEN: The same section is read in dark
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: A declared light-only role keeps its declared value in dark
      for (const [role, hex] of Object.entries(DECLARED_SEMANTIC)) {
        await expect(
          page
            .locator(`${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`)
            .locator(VISIBLE_SCHEME_BLOCK)
        ).toContainText(new RegExp(hex, 'i'))
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-052: should render the type ladder from the declared typography tokens, and say so by name when there is none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring three type-scale steps
      await startServerWithSchema(buildTypeScaleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE ORACLE. The ladder is a projection of `document.typography`, so the
      // document is what it must agree with — and reading it here rather than
      // hard-coding the steps means the assertion follows the projection if a
      // step is ever renamed.
      const document_ = await fetchDocument(page)
      const typography = (document_ as unknown as { readonly typography: Record<string, unknown> })
        .typography
      expect(Object.keys(typography)).toEqual(['h1', 'body', 'caption'])

      // WHEN: The foundations panel is opened
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: One row per DECLARED step, and no others.
      //
      // Four hardcoded Tailwind sizes — `text-2xl`, `text-lg`, `text-sm`, `text-xs` —
      // would not be this app's scale, nor any app's, and an author reading them would
      // conclude their declaration was applied when it was not. An exact step list is
      // what rules them out: four extra rows survive a `toContainText` sweep.
      const steps = page.locator('[data-design-type-step]')
      await expect(steps).toHaveCount(3)
      for (const step of ['h1', 'body', 'caption'] as const) {
        await expect(page.locator(`[data-design-type-step="${step}"]`)).toBeVisible()
      }

      // AND: Each specimen is SET at the size it names. A ladder listing
      // `2.75rem` in a table while rendering every row at the same size shows
      // a scale without demonstrating one.
      const rendered = await page
        .locator('[data-design-type-step="h1"] [data-design-type-specimen]')
        .evaluate((el) => getComputedStyle(el).fontSize)
      expect(rendered).toBe('44px') // 2.75rem at the 16px root
      await expect(page.locator('[data-design-type-step="h1"]')).toContainText(TYPE_SCALE.h1.size)

      // AND: The utility an author writes is named beside it. Knowing `h1` is
      // 2.75rem is less useful than knowing that writing `text-h1` produces it
      // with the leading and weight attached — the markdown export already
      // takes this position, and the console should not disagree with it.
      await expect(page.locator('[data-design-type-step="h1"]')).toContainText('text-h1')

      // WHEN: An app that declares NO type scale is opened.
      //
      // THE CONSTRAINT THAT MAKES THIS SPEC HONEST. There is no inherited type
      // scale: `inherited-tokens.ts` has INHERITED_* tables for colour, radius,
      // duration, font, spacing and breakpoint, and none for typography. So
      // `document.typography` is `{}` and the truthful answer is "you declared
      // none, and the platform ladder is in force" — not a ladder borrowed from
      // somewhere and presented as this app's.
      //
      // ─── WHY THIS FIXTURE ───────────
      //
      // `buildFoundationsApp` declares `design.typeScale.FAMILIES` and no
      // `steps`, and that is the discriminating case rather than an accident:
      // an operator who has chosen their fonts has still chosen no ladder, and
      // is exactly the reader who needs telling what their text renders at.
      //
      // Gating the disclosure on the PRESENCE of the `typeScale` key, which `families`
      // alone satisfies, would render the section empty: no steps, no sentence, no
      // link, no platform ladder. The gate is the layer's own COUNT —
      // `inGroup('typography')`, the number of steps. Families are already their own
      // layer (`fonts`, at `declaredAt: 'typeScale.families'`), so reading them as a
      // type-scale declaration counts one key twice.
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = await fetchDocument(page)
      expect(
        Object.keys(
          (bare as unknown as { readonly typography: Record<string, unknown> }).typography
        )
      ).toEqual([])

      await page.goto(FOUNDATIONS_CONSOLE_PATH)

      // THEN: No DECLARED step is drawn, and the panel names the key that
      // would produce one — the actionable half, and the one a blank region
      // omits. This assertion is what stops a borrowed ladder being presented as this
      // app's declaration.
      await expect(page.locator('[data-design-type-step]')).toHaveCount(0)
      const disclosure = page.getByTestId('design-system-type-scale')
      await expect(disclosure).toBeVisible()
      await expect(disclosure).toContainText('design.typeScale')

      // AND — THE PLATFORM LADDER IS SHOWN, WHICH DOES NOT CONTRADICT THE ASSERTION
      // ABOVE.
      //
      // The principle being protected is "never tell an operator they declared
      // something they did not". Showing the PLATFORM ladder does not cross
      // it, because the absence is stated in the same breath — the disclosure
      // above is asserted first, on the same page, and the rows are a separate
      // hook (`data-design-platform-step`) from the declared one. What the
      // reader gets is the true answer to "so what size is my text": the
      // ladder the utilities actually resolve to, with the absence named.
      //
      // Withholding it would leave an operator with a stated gap and no way to learn
      // what their own page renders at.
      const platformSteps = page.locator('[data-design-platform-step]')

      // THE WHOLE LADDER, read off the page rather than from a list written
      // here. `/type-ladder` publishes every rung "in ascending size order" and
      // the section draws all of them, so a hard-coded subset would let a rung
      // silently leave the ladder — which is precisely what a namespace change
      // does. The rungs are asserted against the DOM, and the two Tailwind does
      // not have are then named explicitly below.
      // Waited for before it is READ: the ladder binds its own data source,
      // separate from the disclosure asserted above, so a bare `evaluateAll`
      // can win the race and return `[]` — which would fail here rather than
      // where the real defect is, and intermittently.
      await expect(platformSteps.first()).toBeVisible()
      const rungs = await platformSteps.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-design-platform-step') ?? '')
      )
      expect(rungs.length, 'the platform ladder draws no rows').toBeGreaterThan(3)
      expect(new Set(rungs).size, 'a rung is drawn twice').toBe(rungs.length)

      // AND — THE DISCRIMINATOR. `2xs` and `md` are rungs Tailwind ships no
      // name for, so their presence is what separates Sovrium's own ladder from
      // Tailwind's defaults. A ladder emitted outside the `--text-*` namespace is read
      // by no utility, and every `text-*` would resolve to Tailwind's table instead.
      // That failure is invisible to a printed-equals-computed check — the console
      // would simply print Tailwind's numbers — and visible here.
      //
      // The ten rungs Tailwind names take Tailwind's own size and leading (DEC-1689),
      // so for those ten the two tables agree and only the two Sovrium-only rungs can
      // tell them apart. That makes these two assertions the whole discriminator, not
      // half of it. No size is pinned here: every rung is read printed against computed
      // below.
      expect(rungs, 'text-2xs is missing: the ladder is not Sovrium’s own').toContain('2xs')
      expect(rungs, 'text-md is missing: the ladder is not Sovrium’s own').toContain('md')

      for (const step of rungs) {
        const row = page.locator(`[data-design-platform-step="${step}"]`)
        await expect(row, `no platform ladder row for text-${step}`).toHaveCount(1)

        // THE ORACLE, AND IT IS COMPUTED STYLE BY NECESSITY. There is no
        // inherited typography table, and while this app DOES override
        // `--text-*` — that is what the platform ladder now is — an override
        // reaches the page as a Tailwind theme variable rather than as anything
        // the config, the export or the cascade can be asked about. So nothing
        // readable can say what `text-base` resolves to. The only honest source
        // is a real element carrying the real utility.
        //
        // Which is why the next two clauses are not decoration: the row must
        // carry the CLASS and must not carry an inline `font-size`. Without
        // them a build could print `16 / 24` and set the row with an inline
        // 16px, and printed-equals-computed would hold while the utility
        // resolved to something else entirely.
        await expect(row).toHaveClass(new RegExp(`(^|\\s)text-${step}(\\s|$)`))
        expect(
          await row.evaluate((element) => (element as HTMLElement).style.fontSize),
          `text-${step} is set inline rather than by its utility`
        ).toBe('')

        const [size, leading] = await row.evaluate((element) => {
          const computed = globalThis.getComputedStyle(element)
          return [
            Number.parseFloat(computed.fontSize),
            Number.parseFloat(computed.lineHeight),
          ] as const
        })
        expect(size, `text-${step} resolves to nothing`).toBeGreaterThan(0)

        // AND: The printed readout is those numbers. A ladder that lists a
        // size while rendering every row the same shows a scale without
        // demonstrating one.
        const printed = (await row.innerText()).match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/)
        expect(printed, `text-${step} prints no size / leading pair`).not.toBeNull()
        expect(Number(printed?.[1]), `printed size for text-${step}`).toBeCloseTo(size, 0)
        if (Number.isFinite(leading)) {
          expect(Number(printed?.[2]), `printed leading for text-${step}`).toBeCloseTo(leading, 0)
        }
      }

      // AND — THE CONTROL against every row sharing one size, which would
      // satisfy every assertion above if the readout were also constant. A
      // twelve-rung ladder has twelve distinct sizes, so this is exact rather
      // than a floor: two rungs collapsing onto one size is a real defect that
      // a `> 3` threshold would wave through.
      const sizes = await platformSteps.evaluateAll((elements) =>
        elements.map((element) => globalThis.getComputedStyle(element).fontSize)
      )
      expect(new Set(sizes).size, 'two platform rungs render at the same size').toBe(rungs.length)

      // AND — the ladder ASCENDS, which is the one property that makes it a
      // ladder rather than a list. Read in DOM order, because that is the order
      // the endpoint promises and the order a reader scans.
      const ascending = sizes.map((size) => Number.parseFloat(size))
      expect(ascending, 'the platform ladder is not in ascending size order').toEqual(
        [...ascending].sort((a, b) => a - b)
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-053: should compute the contrast ratio of each colour pair and flag the ones that fail AA',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose palette carries one passing pair and one failing
      // one
      await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the foundations panel and reads the palette
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // The expectations, computed here by the published WCAG formula so the
      // assertion is independent of whatever the page computes with
      const passing = wcagContrast(CONTRAST.foreground, CONTRAST.background)
      const failing = wcagContrast(CONTRAST['muted-foreground'], CONTRAST.muted)
      expect(passing).toBeGreaterThan(4.5)
      expect(failing).toBeLessThan(4.5)

      // THEN: The ratio is PRINTED beside the pair, and it is the real one.
      //
      // A design system that shows a palette without saying which pairs are
      // legible has handed the operator the exact information they cannot act
      // on: the pair that fails looks fine to the person who chose it, and
      // nothing on the page disagrees.
      //
      // ─── EVERY BADGE LOCATOR IS `:visible`-SCOPED, AND HAS TO BE ──────────
      //
      // A chip ships both scheme blocks and each carries its own badge, so
      // `[data-design-contrast="foreground"]` matches TWO elements. A bare
      // `page.locator(...).innerText()` is a strict-mode violation, and the
      // hidden one reads back as the empty string — so an unscoped locator
      // fails on infrastructure grounds rather than on the claim. Read in
      // LIGHT, where exactly the light block is visible.
      const badge = (role: string) => page.locator(`[data-design-contrast="${role}"]:visible`)

      // THE CONTROL ON THE SCOPING ITSELF: exactly ONE badge per role is
      // visible. This is not bookkeeping — a build that showed both blocks at
      // once would print two contradictory ratios for one pair, which is the
      // two-values-at-once defect `-010` closes, one section down.
      await expect(badge('foreground')).toHaveCount(1)
      await expect(badge('muted-foreground')).toHaveCount(1)

      const readRatio = async (role: string): Promise<number> => {
        const text = await badge(role).innerText()
        const match = text.match(/(\d+(?:\.\d+)?)\s*:\s*1/)
        expect(match, `no ratio printed for ${role}`).not.toBeNull()
        return Number(match?.[1])
      }
      expect(await readRatio('foreground')).toBeCloseTo(passing, 1)
      expect(await readRatio('muted-foreground')).toBeCloseTo(failing, 1)

      // AND — THE TWO-SIDED ASSERTION. A page printing a constant `AA` badge
      // passes a fixture whose every pair passes; one printing a constant
      // failure passes the opposite fixture. Only a palette carrying both, with
      // the two verdicts DIFFERING, says the verdict is computed.
      await expect(badge('foreground')).toHaveAttribute('data-design-contrast-level', /AA|AAA/)
      await expect(badge('muted-foreground')).toHaveAttribute('data-design-contrast-level', 'fail')

      // AND: The ground it was computed against is NAMED. A bare "4.7:1" is
      // unreadable without knowing what the pair was measured on, and the
      // scheme is the thing that moves — `-010` records what happens when a
      // printed value and the scheme it was computed in come apart. Naming the
      // ground is the cheap half of not repeating that.
      await expect(badge('foreground')).toHaveAttribute(
        'data-design-contrast-against',
        'background'
      )
      // and the failing text is measured on the ground it is drawn on, its own
      // muted fill, not on the page
      await expect(badge('muted-foreground')).toHaveAttribute(
        'data-design-contrast-against',
        'muted'
      )
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-057: should account for every dark swatch's contrast with a ratio, or with the one reason there is none",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const note = page.getByTestId('design-system-dark-contrast-note')
      const swatches = page.locator('[data-testid^="design-system-swatch-"]')

      // ─── THE NOTE'S DOM PRESENCE AND ITS VISIBILITY ARE TWO GATES ─────
      //
      // The server cannot know a client-side stored theme, so the note ships
      // whenever the app declares no `darkColors` and is revealed by CSS in
      // dark (`hidden dark:block`). Three states, and the criterion is about
      // the middle one:
      //
      //   no darkColors + light  → in the DOM, HIDDEN
      //   no darkColors + dark   → in the DOM, VISIBLE   ← the claim
      //   darkColors  + either   → absent from the DOM entirely
      //
      // So `toHaveCount(0)` is right for the third state and WRONG for the
      // first: it would fail on a correct page. `toBeHidden()` is the assertion that
      // says what the first state actually is.
      //
      // The ratios are read `:visible` for the same reason `-053`'s badges are:
      // the light block's badges stay in the DOM in dark, so an unscoped count
      // can never reach zero and the whole criterion would go vacuous.
      const visibleRatios = page.locator('[data-design-contrast]:visible')

      // GIVEN: An app that declares a palette and NO dark colours — the common
      // case, and the one this criterion exists for
      await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: in the light scheme this page MEASURES.
      //
      // Without it, every assertion below is satisfied by a panel that never
      // computed a ratio in any scheme — "the badges are absent in dark" would
      // be true of a page with no contrast feature at all, and the criterion
      // would be about nothing. `-053` owns what the ratio SAYS; this proves
      // only that ratios exist here, so their absence below is a state.
      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      expect(await swatches.count()).toBeGreaterThan(0)
      expect(await visibleRatios.count()).toBeGreaterThan(0)

      // AND: In LIGHT the reason is not shown. It is in the DOM — this app
      // declares no dark colours — and hidden, which is the state the table
      // above calls out. Asserting `toHaveCount(0)` here would fail on a correct page.
      await expect(note).toBeHidden()

      // WHEN: The same panel is read in the dark scheme
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE INVARIANT: a swatch that shows a value accounts for its
      // contrast. A measured ratio, or a stated reason. Never neither.
      //
      // This is the failure it pins, and it is a failure of DISCLOSURE rather
      // than of computation: the values print, nothing is measured, and the
      // badge silently disappears. Removing the badge without saying so leaves
      // the reader a swatch, a value, and no account of its contrast — from
      // which the only available conclusion is that the ratio was fine.
      //
      // ─── STATED AS EITHER ARM --
      //
      // `-289` gives a light-only app's dark swatch the platform dark default it falls
      // back to, and MEASURES it, so the ratio is the account and the note has nothing
      // to excuse. The invariant is the same either way, so it is asserted as the
      // disjunction rather than as the arm that happens to ship today; `-289` pins
      // which arm.
      expect(await swatches.count()).toBeGreaterThan(0)
      const measuredInDark = await visibleRatios.count()
      const reasonShown = await note.isVisible()
      expect(
        measuredInDark > 0 || reasonShown,
        'a dark swatch shows a value and no account of its contrast'
      ).toBe(true)

      // AND: A reason, when it is the account, is ONE line (ADR-024: state it
      // once, where the reader meets the state), names the key that would fill
      // the gap so the reader can act on it, and names it BARE — backticks are
      // markup in a config file, not in a caption
      expect(await note.count()).toBeLessThanOrEqual(1)
      const reason = reasonShown ? await note.innerText() : ''
      expect(!reasonShown || reason.includes('design.darkColors')).toBe(true)
      expect(reason).not.toContain('`')

      // WHEN: An app that DOES declare dark colours is read in the same scheme
      //
      // THE SECOND ARM, and the one that makes the first mean something. The
      // assertions above are equally satisfied by a panel that shows the note
      // unconditionally, or that never draws a ratio in dark at all — both of
      // which trade a silent omission for a permanent excuse.
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The ratios are there, measured against the DARK values, and the
      // reason is absent because there is nothing to excuse.
      //
      // `toHaveCount(0)` and not `toBeHidden()` here, and the difference is the
      // whole point of the three-state table above: an app that DECLARES dark
      // colours never ships the note at all, so its absence from the DOM is the
      // right assertion and a hidden note would be a defect.
      expect(await visibleRatios.count()).toBeGreaterThan(0)
      await expect(note).toHaveCount(0)

      // ─── WHAT THIS CRITERION DELIBERATELY DOES NOT COVER ──────────────────
      //
      // The PARTIAL case: an app declaring SOME dark colours. Its roles that
      // fall back to the platform cascade still lose their badges while the
      // declared ones keep theirs, so the shipped sentence — "this app declares
      // no dark colours" — would be false of it. The disclosure is gated on
      // `scheme === 'dark' && no declared dark colours` for exactly that
      // reason, and this spec asserts the two states that exist rather than
      // generalising over one whose wording has not been written. When that
      // copy exists it earns its own criterion; widening this one to reach it
      // would pin a sentence nobody has approved.
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-280: should never print or paint a light value as the dark one on an app that declares no dark palette',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const swatches = page.locator(`${APP_SCOPE} [data-testid^="design-system-swatch-"]`)
      const swatch = (token: string) =>
        page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-${token}"]`)

      // GIVEN: An app that declares no `design` at all — so no `darkColors` —
      // the shape of the standalone console preview
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND — THE POSITIVE CONTROL, read in LIGHT: every swatch prints a value
      // in its light block, and the raised surface paints a colour. Without it,
      // every absence below passes on a grid that prints nothing in any scheme.
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const tokens = await swatches.evaluateAll((nodes) =>
        nodes.map((node) =>
          (node.getAttribute('data-testid') ?? '').replace(/^design-system-swatch-/, '')
        )
      )
      expect(tokens.length, 'the Foundations page drew no swatch').toBeGreaterThan(0)
      expect(tokens).toContain('card')
      const lightText = new Map<string, string>()
      for (const token of tokens) {
        const text = (await swatch(token).locator(VISIBLE_SCHEME_BLOCK).innerText()).trim()
        expect(text, `the ${token} swatch prints no light value`).not.toBe('')
        lightText.set(token, text)
      }
      const raisedInLight = await computedBackground(
        page,
        `${APP_SCOPE} [data-testid="design-system-swatch-card"]`
      )

      // WHEN: The same page is read in the dark scheme
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      expect(
        await page.evaluate(() => document.documentElement.classList.contains('dark')),
        'the deep link did not put the section into dark'
      ).toBe(true)

      // THEN — THE PRINTED HALF. The dark block of a swatch must not fall back to the
      // light value (`$record.dark|$record.value`): a `background` chip would then read
      // `oklch(1 0 0)` — white — on a surface painted near-black. This app declared no
      // dark value, so there is no dark value to print: the block says where the colour
      // comes from instead, and never repeats the light value as if it had been
      // measured in dark.
      for (const token of tokens) {
        const darkBlock = swatch(token).locator(VISIBLE_SCHEME_BLOCK)
        await expect(darkBlock, `the ${token} swatch shows no dark block`).toHaveAttribute(
          'data-design-scheme',
          'dark'
        )
        const darkText = (await darkBlock.innerText()).trim()
        expect(darkText, `the ${token} swatch prints its light value in dark`).not.toBe(
          lightText.get(token)
        )
      }

      // AND — THE PAINTED HALF. A token with no dark registration must not be painted
      // with its LIGHT literal (the swatch's `var(--color-…, <light>)` fallback), which
      // would draw the raised surface white in the dark scheme. A swatch with nothing
      // to show in dark paints nothing rather than the wrong thing.
      const raisedInDark = await computedBackground(
        page,
        `${APP_SCOPE} [data-testid="design-system-swatch-card"]`
      )
      expect(raisedInDark, 'the raised surface is painted with its light value in dark').not.toBe(
        raisedInLight
      )

      // The app that DOES declare a dark palette keeps printing and painting its
      // own dark values — `-010` holds that arm, with the same deep link.
    }
  )

  // -- THE PALETTE IN SHADCN'S NAMES
  //
  // What Foundations says about a light-only brand palette: each swatch is filled with
  // its colour rather than framing a white card; the list speaks shadcn's vocabulary;
  // `primary-foreground` is measured against the primary it sits on, not against the
  // page; the hover and pressed shades are shades of the colour the app chose; and the
  // dark half prints the value the app falls back to. `-285`…`-289`, one each. --

  test(
    'ADMIN-DESIGN-SYSTEM-285: should fill each swatch with its colour, so the colour covers the swatch rather than framing a card',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A brown primary and a warm accent, declared light-only
      await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Foundations page is opened
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      for (const role of ['primary', 'accent'] as const) {
        const selector = `${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`

        // THEN — THE POSITIVE CONTROL: the swatch paints the declared colour
        // at all. Without it a swatch painting nothing passes the coverage
        // measure below by having no surface to cover.
        await expect(page.locator(selector)).toHaveCount(1)
        const own = await computedBackground(page, selector)
        expect(own, `${role} paints nothing`).not.toBe('rgba(0, 0, 0, 0)')

        // AND — THE CLAIM: at most a third of the swatch is covered by
        // descendants painting ANOTHER colour. A name and values drawn in a `bg-card`
        // chip filling most of the swatch would leave the colour showing as a border; a
        // filled swatch carries its labels on
        // the colour itself and leaves only small marks (a contrast badge) in
        // another paint.
        const covered = await page.locator(selector).evaluate((element) => {
          const fill = globalThis.getComputedStyle(element).backgroundColor
          const box = element.getBoundingClientRect()
          const foreign = [...element.querySelectorAll('*')].filter((node) => {
            const colour = globalThis.getComputedStyle(node).backgroundColor
            if (colour === fill || colour === 'rgba(0, 0, 0, 0)') return false
            const rect = node.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          })
          // Only outermost foreign boxes count, so nested paints are not summed twice
          const outermost = foreign.filter(
            (node) => !foreign.some((other) => other !== node && other.contains(node))
          )
          const area = outermost.reduce((sum, node) => {
            const rect = node.getBoundingClientRect()
            return sum + rect.width * rect.height
          }, 0)
          return area / (box.width * box.height)
        })
        expect(covered, `${role}: the colour frames a card instead of filling`).toBeLessThan(1 / 3)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-286: should list the colours in shadcn’s names and order, show an older author key under its shadcn twin, and list no retired name the app did not declare',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A palette declared in shadcn's names, plus `background-raised`
      // — an older key whose shadcn twin is `card`
      await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Foundations page is opened
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The colour swatches are exactly shadcn's eighteen roles, in
      // `globals.css` order — read in DOM order, not sorted, because the order
      // is half the claim
      const listed = await page
        .locator(`${APP_SCOPE} [data-testid^="design-system-swatch-"]`)
        .evaluateAll((nodes) =>
          nodes.map((node) =>
            (node.getAttribute('data-testid') ?? '').replace(/^design-system-swatch-/, '')
          )
        )
      expect(listed).toEqual([...SHADCN_COLOR_ORDER])

      // AND: No older Sovrium name is listed — this app declares none of them except
      // `background-raised`, which has a twin
      for (const retired of RETIRED_COLOR_NAMES) {
        expect(listed, `${retired} is listed on an app that did not declare it`).not.toContain(
          retired
        )
      }

      // AND: `background-raised` is shown as `card`, with the value the author
      // declared — the twin is the author's colour, not the platform's white
      await expect(
        page
          .locator(`${APP_SCOPE} [data-testid="design-system-swatch-card"]`)
          .locator(VISIBLE_SCHEME_BLOCK)
      ).toContainText(new RegExp(ATELIER['background-raised'], 'i'))

      // AND — THE OTHER HALF: an extension key the app DOES declare is listed,
      // after the shadcn roles rather than in place of one
      await startServerWithSchema(buildDeclaredSemanticApp(), {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const withExtensions = await page
        .locator(`${APP_SCOPE} [data-testid^="design-system-swatch-"]`)
        .evaluateAll((nodes) =>
          nodes.map((node) =>
            (node.getAttribute('data-testid') ?? '').replace(/^design-system-swatch-/, '')
          )
        )
      expect(withExtensions.slice(0, SHADCN_COLOR_ORDER.length)).toEqual([...SHADCN_COLOR_ORDER])
      expect(withExtensions).toContain('success')
      expect(withExtensions).toContain('info')
      expect(withExtensions).not.toContain('warning')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-287: should measure each foreground against the colour it sits on, and name that colour on the badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: White ink on a brown primary — a pair that passes AA, and whose
      // ink would read "1:1, fails AA" if measured against a white page
      await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const onPrimary = wcagContrast(ATELIER['primary-foreground'], ATELIER.primary)
      expect(onPrimary).toBeGreaterThan(4.5)

      // WHEN: The Foundations page is read in light
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const badge = (role: string) =>
        page.locator(`${APP_SCOPE} [data-design-contrast="${role}"]:visible`)

      // THEN: `primary-foreground` is measured on `primary`, says so, and its
      // ratio is the real one for that pair
      await expect(badge('primary-foreground')).toHaveCount(1)
      await expect(badge('primary-foreground')).toHaveAttribute(
        'data-design-contrast-against',
        'primary'
      )
      const printed = (await badge('primary-foreground').innerText()).match(
        /(\d+(?:\.\d+)?)\s*:\s*1/
      )
      expect(printed, 'no ratio printed for primary-foreground').not.toBeNull()
      expect(Number(printed?.[1])).toBeCloseTo(onPrimary, 1)
      await expect(badge('primary-foreground')).toHaveAttribute(
        'data-design-contrast-level',
        /AA|AAA/
      )
      expect(await badge('primary-foreground').innerText()).toContain('primary')

      // AND: Every other `*-foreground` names its own fill, never the page
      for (const ground of ['secondary', 'accent', 'card', 'muted'] as const) {
        await expect(badge(`${ground}-foreground`)).toHaveAttribute(
          'data-design-contrast-against',
          ground
        )
      }

      // AND — THE CONTROL: a text role that is not a `*-foreground` ink is
      // still measured against the page, so a badge naming `primary` everywhere
      // is caught. `destructive` is that role: a fill like `primary` carries no
      // badge at all (`-315`), so it cannot be the control.
      await expect(badge('destructive')).toHaveAttribute(
        'data-design-contrast-against',
        'background'
      )
      await expect(badge('foreground')).toHaveAttribute(
        'data-design-contrast-against',
        'background'
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-303: should print and measure the foreground ink the engine derives for a declared surface, not the platform default it replaced',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A cream accent declared without its foreground, so the engine
      // derives a dark ink for it rather than keeping shadcn's default
      await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(ATELIER).not.toHaveProperty('accent-foreground')

      // WHEN: The Foundations page is read in light
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(foundationsScope(page)).toHaveCount(1)

      // CONTROL: the ink the app paints on its accent is the derived near-black,
      // and it is not the platform default, which the swatch must not print
      const painted = (await resolvedTokenOn(page, APP_SCOPE, '--accent-foreground')).toLowerCase()
      expect(painted).toBe(DERIVED_DARK_INK)
      expect(painted).not.toBe(PLATFORM_ACCENT_FOREGROUND)

      // THEN: the swatch prints the ink that is painted, in the text a reader sees
      const swatch = page.locator(
        `${APP_SCOPE} [data-testid="design-system-swatch-accent-foreground"]`
      )
      const printed = (await swatch.locator(VISIBLE_SCHEME_BLOCK).innerText()).toLowerCase()
      expect(printed).toContain(DERIVED_DARK_INK)
      expect(printed, 'the swatch prints the platform default').not.toContain(
        PLATFORM_ACCENT_FOREGROUND
      )

      // AND: its contrast is measured for that ink on the accent
      const badge = page.locator(`${APP_SCOPE} [data-design-contrast="accent-foreground"]:visible`)
      const ratio = (await badge.innerText()).match(/(\d+(?:\.\d+)?)\s*:\s*1/)
      expect(ratio, 'no ratio printed for accent-foreground').not.toBeNull()
      expect(Number(ratio?.[1])).toBeCloseTo(wcagContrast(DERIVED_DARK_INK, ATELIER.accent), 1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-288: should derive the hover and pressed shades of a declared primary from that primary when the app declares neither',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A brown primary, and no `primary-hover` or `primary-active`
      await startServerWithSchema(buildAtelierPaletteApp())

      // WHEN: One of the app's own pages is opened — the shades are the app's,
      // so they are read where the app paints, not on a console page
      await page.goto('/')
      await expect(page.getByTestId('operator-surface')).toBeVisible()
      const shade = (name: string) =>
        page.evaluate(
          (property) =>
            globalThis.getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
          name
        )

      for (const name of ['--sv-primary-hover', '--sv-primary-active']) {
        const value = await shade(name)

        // THEN: The shade is not the platform's near-black grey
        expect(value, `${name} is unset`).not.toBe('')
        expect(value, `${name} is the platform's grey`).not.toBe(PLATFORM_PRIMARY_HOVER)
        expect(isAchromatic(value), `${name} carries no colour`).toBe(false)

        // AND: It is a shade OF the primary — the same hue and chroma, a
        // different lightness. A derivation from any other colour, or a fixed
        // brand-agnostic tint, misses the hue.
        const parts = oklchParts(value)
        expect(parts, `${name} is not spelled in oklch: ${value}`).toBeDefined()
        expect(Math.abs((parts?.h ?? 0) - ATELIER_PRIMARY_OKLCH.h)).toBeLessThan(3)
        expect(Math.abs((parts?.c ?? 0) - ATELIER_PRIMARY_OKLCH.c)).toBeLessThan(0.01)
        expect(Math.abs((parts?.l ?? 0) - ATELIER_PRIMARY_OKLCH.l)).toBeGreaterThan(0.02)
      }

      // AND: Hover and pressed are two shades, not one
      expect(await shade('--sv-primary-hover')).not.toBe(await shade('--sv-primary-active'))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-289: should print, in dark, the shadcn default each undeclared colour falls back to and measure it, ink a translucent default for the colour it shows over the dark background, and keep a light-only colour’s own value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A palette declared light-only — no `darkColors` at all
      await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Foundations page is read in dark
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const darkBlock = (role: string) =>
        page
          .locator(`${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`)
          .locator(VISIBLE_SCHEME_BLOCK)

      // THEN: An undeclared role prints the shadcn dark default it falls back
      // to, marked as the platform's
      for (const role of ['background', 'foreground'] as const) {
        await expect(darkBlock(role)).toHaveAttribute('data-design-scheme', 'dark')
        await expect(darkBlock(role)).toContainText(SHADCN_DARK_DEFAULTS[role])
        await expect(darkBlock(role)).toHaveAttribute('data-design-value-source', 'platform')
      }

      // AND: A colour declared light-only keeps its light value in dark —
      // marked as kept, so it is not read as a dark value someone chose
      await expect(darkBlock('primary')).toContainText(new RegExp(ATELIER.primary, 'i'))
      await expect(darkBlock('primary')).toHaveAttribute('data-design-value-source', 'light')

      // AND: No swatch answers with a non-answer
      await expect(page.locator(APP_SCOPE)).not.toContainText('not measured here')

      // AND: Dark contrast is MEASURED. `foreground` on `background` is the
      // platform's own pair, computed here from its two defaults; white ink on
      // the kept brown primary is the author's pair, the same in both schemes.
      const platformPair = wcagContrast(
        hexOfOklch(SHADCN_DARK_DEFAULTS.foreground),
        hexOfOklch(SHADCN_DARK_DEFAULTS.background)
      )
      const authorPair = wcagContrast(ATELIER['primary-foreground'], ATELIER.primary)
      const ratioOf = async (role: string): Promise<number> => {
        const badge = page.locator(`${APP_SCOPE} [data-design-contrast="${role}"]:visible`)
        await expect(badge, `${role} carries no dark ratio`).toHaveCount(1)
        const match = (await badge.innerText()).match(/(\d+(?:\.\d+)?)\s*:\s*1/)
        expect(match, `${role} prints no ratio in dark`).not.toBeNull()
        return Number(match?.[1])
      }
      expect(await ratioOf('foreground')).toBeCloseTo(platformPair, 1)
      expect(await ratioOf('primary-foreground')).toBeCloseTo(authorPair, 1)

      // AND: A TRANSLUCENT default is inked for what it looks like on its
      // scheme's background, not for the opaque colour it is mixed from. In
      // dark, `border` and `input` fall back to white at 10 % and 40 % — over
      // the near-black dark background they read near-black, so the label on
      // their swatch takes the LIGHT ink. Inked as opaque white, the label would print
      // near-black on a near-black card and could not be read.
      type ColorRow = {
        readonly leaf: string
        readonly ink?: string
        readonly darkInk?: string
        readonly darkValue?: string
      }
      const tokens = await page.request.get('/api/admin/design-system/tokens?group=color')
      expect(tokens.status()).toBe(200)
      const colorRows = ((await tokens.json()) as { readonly items: readonly ColorRow[] }).items
      const colorRow = (leaf: string): ColorRow | undefined =>
        colorRows.find((row) => row.leaf === leaf)
      for (const [leaf, alpha] of [
        ['border', '10%'],
        ['input', '40%'],
      ] as const) {
        // Positive control: the dark fallback really is translucent white
        expect(colorRow(leaf)?.darkValue, `${leaf} dark fallback`).toMatch(
          new RegExp(`^oklch\\(1 0 0 / ${alpha}\\)$`)
        )
        expect(colorRow(leaf)?.darkInk, `${leaf} dark ink`).toBe('#FFFFFF')
        // The light scheme's opaque light grey keeps the dark ink
        expect(colorRow(leaf)?.ink, `${leaf} light ink`).toBe('#0A0A0A')
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-066: should cast the elevation scale an app SHIPS, including the steps it never declared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares no shadows at all
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL. An inherited breakpoint (`-016`) rendering here
      // proves the panel renders for an app that declares nothing, and that it
      // discloses an inherited scale.
      await scrollToBreakpoints(page)
      await expect(breakpointRow(page, 'lg')).toBeVisible()

      // ─── WHY THERE IS NO VALUE ORACLE IN THIS CRITERION ───────────────────
      //
      // The other token families can be checked against a source: colour,
      // radius, breakpoint and duration all reach `document.*`, and a DECLARED
      // shadow reaches `unmappable` — which is what `-015` measures against.
      // An INHERITED shadow reaches neither. `--shadow-*` is registered in an
      // `@theme` block and Tailwind drops an unreferenced theme variable from
      // the compiled CSS, so reading the cascade back yields `''`; and the
      // DTCG document has no shadow group at all, deliberately (`-015` asserts
      // `not.toHaveProperty('shadow')`).
      //
      // So this criterion claims DISCLOSURE and SCALE, and leaves value
      // fidelity to `-015`, which already owns it for the declared case.
      // Asserting the literals here would make this spec the fourth
      // transcription of the elevation ramp — the exact defect the console
      // exists to remove — and it would go green while the engine emitted
      // something else.

      // AND — THE CLAIM: elevation is disclosed the same way.
      //
      // `unmappable['design.elevation.*']` is empty for this app, so the steps come
      // from the inherited layer. Elevation is the family that can least afford a
      // table: an operator cannot read
      // `0 4px 12px rgb(0 0 0 / 0.06)` and know whether their cards lift.
      //
      // Three steps, and the ladder is enumerated here rather than counted so
      // that adding a fourth is a deliberate edit: a step earns its place by
      // naming a situation a surface is in — resting, anchored to a trigger,
      // floating free of it — not by filling a gap in a size ladder.
      const rendered = await specimenTokens(page, 'shadow')
      for (const step of ['sm', 'md', 'lg']) {
        expect(rendered, `no elevation specimen for ${step}`).toContain(step)
      }

      // AND: Each step CASTS a real shadow rather than printing its string.
      // Elevation is the one family that cannot be read off a value table at
      // all — `0 4px 12px rgb(0 0 0 / 0.06)` tells an operator nothing about
      // whether their cards lift.
      for (const step of ['sm', 'md', 'lg']) {
        const cast = await computedValues(
          page,
          `[data-testid="design-system-shadow-${step}"]`,
          'box-shadow'
        )
        expect(cast.some((value) => value !== 'none' && value !== '')).toBe(true)
      }

      // AND — THE CONTROL against three specimens sharing one card class,
      // which would satisfy every assertion above while drawing one shadow
      // three times. A scale is only a scale if its ends differ.
      //
      // The ends are `sm` and `lg`. Both must RESOLVE as well as differ: two
      // locators matching nothing would hand this assertion `undefined` on
      // both sides, and `expect(undefined).not.toBe(undefined)` fails — but
      // for the wrong reason, and a reader debugging it would look at the
      // ramp rather than at the testids.
      const [smallest] = await computedValues(
        page,
        '[data-testid="design-system-shadow-sm"]',
        'box-shadow'
      )
      const [largest] = await computedValues(
        page,
        '[data-testid="design-system-shadow-lg"]',
        'box-shadow'
      )
      expect(smallest, 'no `sm` elevation specimen to read').toBeDefined()
      expect(largest, 'no `lg` elevation specimen to read').toBeDefined()
      expect(smallest).not.toBe(largest)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-067: should name each motion duration as its own specimen at the value the engine emits',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring no animations — durations reach it purely by
      // inheritance
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the values are on the page.
      //
      // `document.duration` merges `INHERITED_DURATION_TOKENS`, so every step has a
      // value. What this criterion asks is that each one carry the hook every other
      // token family on this page has, which is what lets a reader, a rail entry and a
      // spec address one step rather than a block of text.
      await expect(page.getByTestId('preview-surface')).toContainText('slow')

      // AND — THE CLAIM: each step is addressable, and prints the value the
      // export publishes for it.
      //
      // THE ORACLE IS THE DOCUMENT, not a literal and not the cascade.
      // `--duration-*` is registered in an `@theme` block and nothing on this
      // page uses a `duration-*` utility, so Tailwind tree-shakes it out of the
      // compiled CSS and reading it back yields `''`. `document.duration` is
      // the same projection the export serves and merges `INHERITED_DURATION_TOKENS`,
      // so agreeing with it is the same console-and-export invariant `-047` holds on
      // the Overview.
      const document_ = await fetchDocument(page)
      const durations = (
        document_ as unknown as {
          readonly duration: Record<string, { readonly $value: { value: number; unit: string } }>
        }
      ).duration
      // The ladder is three steps — fast, base, slow — and the count is
      // asserted exactly rather than as a floor, because a floor is satisfied
      // by a projection that has silently gained a step as much as by one that
      // is correct.
      expect(Object.keys(durations)).toHaveLength(3)

      const rendered = await specimenTokens(page, 'duration')
      for (const step of Object.keys(durations)) {
        expect(rendered, `no duration specimen for ${step}`).toContain(step)
      }

      for (const step of ['fast', 'slow']) {
        const token = durations[step]
        expect(token, `the export publishes no ${step} duration`).toBeDefined()
        await expect(page.getByTestId(`design-system-duration-${step}`)).toContainText(
          `${token?.$value.value}${token?.$value.unit}`
        )
      }

      // AND — THE CONTROL against a panel printing one duration under every
      // name: the ends of the scale differ. Both sides must be present as well
      // as different, or the assertion passes on two `undefined`s that a
      // renamed step would produce.
      expect(durations['fast']?.$value.value).toBeDefined()
      expect(durations['slow']?.$value.value).toBeDefined()
      expect(durations['fast']?.$value.value).not.toBe(durations['slow']?.$value.value)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-068: should draw each easing curve from its own control points, so a declared curve draws itself',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring four easings of its own, each a DIFFERENT
      // shape, so a drawing that ignored the config could not coincidentally
      // look right
      await startServerWithSchema(buildEasingApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the declarations reached the engine.
      //
      // `cubic-bezier(x1, y1, x2, y2)` maps exactly onto DTCG's four-number
      // `cubicBezier`, so a parseable curve is a TOKEN and its `$value` IS the four
      // control points: nothing has to be parsed back out of a string to read them.
      // Reading it first means "the page draws no curve" is a fact about the page
      // rather than about the config.
      const document_ = await fetchDocument(page)
      const easing =
        (
          document_ as unknown as {
            readonly easing?: Record<string, { readonly $value?: readonly number[] }>
          }
        ).easing ?? {}

      const declaredFor = (name: string): readonly number[] | undefined => easing[name]?.$value

      for (const name of Object.keys(EASINGS)) {
        expect(declaredFor(name), `${name} never reached the export`).toBeDefined()
      }

      // AND — THE CLAIM. A duration is a number and reads fine as one; a curve
      // is a shape and does not. `cubic-bezier(0.3, 0, 0.1, 1.1)` and
      // `cubic-bezier(0.4, 0, 1, 1)` are four digits apart on the page and
      // opposite in the hand, and no operator has ever chosen between them by
      // reading them.
      const rendered = await specimenTokens(page, 'easing')
      for (const name of Object.keys(EASINGS)) {
        expect(rendered, `no easing specimen for ${name}`).toContain(name)
      }

      // AND — THE ASSERTION THAT MAKES IT A DRAWING OF *THIS* CURVE.
      //
      // Four hand-drawn paths would satisfy everything above and would rot the
      // first time an app declared its own easing. Recovering the ratios from the
      // path's OWN endpoints asserts derivation without pinning the plot geometry, so a
      // correct drawing in a different box still passes.
      for (const name of Object.keys(EASINGS)) {
        const declared = declaredFor(name)
        const d = await page
          .locator(`[data-testid="design-system-easing-${name}"] path[d*="C"]`)
          .last()
          .getAttribute('d')
        const drawn = pathControlPoints(d ?? '')
        expect(drawn, `the ${name} specimen draws no cubic path`).toBeDefined()

        for (const [index, ratio] of (declared ?? []).entries()) {
          expect(drawn?.[index], `${name} control point ${index}`).toBeCloseTo(ratio, 2)
        }
      }

      // ─── WHAT THIS CRITERION COVERS, AND WHAT `-076` ADDS ─────────────────
      //
      // This one owns the DECLARED case, where the token gives the drawing a real
      // oracle. `-076` owns the inherited case and the override ordering.
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-069: should name the pairing a contrast ratio was measured against in the text a reader can see',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A palette with one passing pair and one failing one
      await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL, and the reason this criterion is not
      // already covered by `-053`.
      //
      // The ground is in the markup too: `contrastBadge` writes
      // `data-design-contrast-against` and a `title`, and `-053` asserts the attribute.
      // Both are invisible. A `title` needs a hover the operator has no reason to
      // attempt, and an attribute needs devtools — so with those alone a reader would
      // see `4.85:1 AA` and not the one fact that makes a ratio actionable.
      //
      // `:visible`-scoped, like every badge locator in this file, because the chip has
      // two scheme blocks: the attribute is on BOTH, and this criterion is about the
      // one a reader is looking at.
      const badge = page.locator('[data-design-contrast="foreground"]:visible')
      await expect(badge).toHaveCount(1)
      await expect(badge).toHaveAttribute('data-design-contrast-against', 'background')

      // AND — THE CLAIM: the pairing is in the VISIBLE text, and it names the
      // token it was measured against
      expect(await badge.innerText()).toContain('background')

      // AND: the ratio is still there beside it — this criterion ADDS the
      // pairing rather than trading the number for it
      expect(await badge.innerText()).toMatch(/\d+(\.\d+)?\s*:\s*1/)

      // AND — THE CONTROL against a badge that prints the word "background"
      // unconditionally. `destructive` is measured against the same ground
      // here, so the discriminating case is a role whose ground is NOT the page: a
      // fill's ink pairs with its own fill. `-053` owns the computation; this
      // owns its disclosure, so it asserts only that what is shown is what was
      // measured — the two are read from one element and compared.
      // Asserted in two steps rather than through a null-coalesce: `toContain(against
      // ?? ' ')` SILENTLY PASSES when the attribute is missing, because a badge text
      // almost always contains a space.
      const shown = await badge.innerText()
      const against = await badge.getAttribute('data-design-contrast-against')
      expect(against, 'the badge names no ground to measure against').not.toBeNull()
      expect(shown).toContain(String(against))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-070: should let an operator copy a token value through a named copy control at least 24 × 24 px, without shipping a second copy handler',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose palette carries a distinctive brand accent
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the value is on the page to begin with.
      //
      // A token value is the single thing an operator came here to take away — into a
      // config, a stylesheet, or an agent brief.
      const swatch = page.getByTestId('design-system-swatch-signature')
      await expect(swatch).toBeVisible()

      // AND — THE CLAIM, stated as the MARKUP CONTRACT rather than as a
      // clipboard read.
      //
      // `copyCodeScript` (`page-body-scripts.tsx`) is concatenated into every
      // page unconditionally and is a delegated `document` click handler keyed
      // on three generic selectors — a `[data-code-copy-scope]` ancestor, a
      // `[data-copy-code]` button, and a `[data-copy-target]` payload. None of
      // them is code-specific. So the affordance is markup the config surface
      // can already emit, and asserting the contract is what pins it there:
      // a clipboard assertion would pass equally well against a NEW island,
      // which is the outcome this criterion exists to prevent.
      //
      // ─── SCOPED TO THE VISIBLE SCHEME BLOCK, FOR A CONCRETE REASON ────────
      //
      // A chip carries copy scopes in BOTH scheme blocks, and `innerText()` of a
      // `display:none` element is the EMPTY STRING. An unscoped `scopes.first()` that
      // landed on the hidden block would read `''`, and the payload assertions below
      // would fail while the page was correct. Scoping also states the real claim: the
      // value a reader can see is the value they can take away.
      const scopes = swatch.locator(`${VISIBLE_SCHEME_BLOCK} [data-code-copy-scope]`)
      expect(await scopes.count()).toBeGreaterThan(0)

      // AND: Every scope is WELL FORMED — one button, one target. The handler
      // reads the scope's FIRST `[data-copy-target]`, so a scope holding two
      // would leave the second copyable by nothing while looking identical to
      // a working control.
      for (const scope of await scopes.all()) {
        await expect(scope.locator('[data-copy-code]')).toHaveCount(1)
        await expect(scope.locator('[data-copy-target]')).toHaveCount(1)
      }

      // AND — THE CONTROL ITSELF: each copy button is a target a pointer can
      // hit and a name a screen reader can announce. At least 24 × 24 px is the
      // WCAG 2.2 target-size floor (2.5.8); the name says WHICH value it copies,
      // since a swatch carries several. And the button carries no visible text
      // beyond its icon: a bare lowercase "copy" word set in 10 px type beside
      // the value reads as part of the value, and repeats on every row.
      for (const scope of await scopes.all()) {
        const control = scope.locator('[data-copy-code]')
        const box = await control.boundingBox()
        expect(box, 'the copy control is not laid out').not.toBeNull()
        expect(box!.width, 'copy control width').toBeGreaterThanOrEqual(24)
        expect(box!.height, 'copy control height').toBeGreaterThanOrEqual(24)
        await expect(control).toHaveAccessibleName(/\S/)
        expect((await control.innerText()).trim(), 'copy control visible text').toBe('')
        expect(await control.locator('svg').count(), 'copy control icon').toBeGreaterThan(0)
      }

      // AND: The payload the handler would read is the VALUE, not the name — a
      // scope whose target wrapped both spans would copy `signature #4A5C3F`.
      const target = scopes.first().locator('[data-copy-target]')
      expect((await target.innerText()).trim()).not.toContain('signature')
      expect(await target.innerText()).toMatch(/#|oklch|rgb/)

      // AND — THE BOUND THAT KEEPS THIS FREE. Two gates hold the island budget
      // (`Island Payload Budget`, `Island Drift`) and neither is skippable; a
      // copy button that mounted an island would spend the whole page's budget
      // on a clipboard write the platform already performs.
      await expect(swatch.locator('[data-island]')).toHaveCount(0)

      // ─── WHY THE COUNTS ARE PER-SCOPE AND NOT PER-SWATCH ──────────────────
      //
      // `-077` gives a swatch two notations, and the delegated handler reads the
      // scope's FIRST `[data-copy-target]` — so two values under one scope would leave
      // the second copyable by nothing while looking identical to a working control.
      // The invariant is the one asserted above: every scope carries exactly one button
      // and exactly one target, and the target holds a value rather than a name.

      // AND — EACH NAME IS UNIQUE ON THE PAGE. A name built from the value alone
      // repeats wherever two tokens share a value (`Copy the hex value (#FFFFFF)`
      // up to five times on a default palette), so a screen-reader user listing
      // the page's buttons hears the same control five times and cannot tell
      // which token each one copies. The name carries the token AND the value.
      const background = page.locator(
        `${APP_SCOPE} [data-testid="design-system-swatch-background"] ${VISIBLE_SCHEME_BLOCK}`
      )
      await expect(
        background.getByRole('button', {
          name: /^Copy the hex value of background \(#[0-9A-F]{6}\)$/,
        })
      ).toHaveCount(1)
      await expect(
        background.getByRole('button', {
          name: /^Copy the declared value of background \(.+\)$/,
        })
      ).toHaveCount(1)
      const visibleCopyNames = async (): Promise<readonly string[]> =>
        page
          .locator('[data-copy-code]:visible')
          .evaluateAll((controls) =>
            controls.map((control) => control.getAttribute('aria-label') ?? '')
          )
      const names = await visibleCopyNames()
      expect(names.length, 'the page shows copy controls').toBeGreaterThan(1)
      expect(
        names.filter((name, index) => names.indexOf(name) !== index),
        'visible copy controls sharing an accessible name'
      ).toEqual([])

      // AND: the same holds for an operator who reads French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      await expect(
        background.getByRole('button', {
          name: /^Copier la valeur hex de background \(#[0-9A-F]{6}\)$/,
        })
      ).toHaveCount(1)
      await expect(
        background.getByRole('button', {
          name: /^Copier la valeur déclarée de background \(.+\)$/,
        })
      ).toHaveCount(1)
      const frenchNames = await visibleCopyNames()
      expect(
        frenchNames.filter((name, index) => frenchNames.indexOf(name) !== index),
        'visible copy controls sharing an accessible name, in French'
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-307: should centre each swatch copy icon inside its button through the button recipe itself, with no display override on the control',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose palette carries a distinctive brand accent
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const swatch = page.getByTestId('design-system-swatch-signature')
      const controls = swatch.locator(`${VISIBLE_SCHEME_BLOCK} [data-copy-code]`)
      expect(await controls.count(), 'the swatch shows copy controls').toBeGreaterThan(0)

      for (const control of await controls.all()) {
        const name = (await control.getAttribute('aria-label')) ?? 'copy control'
        await expect(control.locator('svg')).toBeVisible()

        // THEN: Each icon-only copy button lays its icon out as a flex box (it
        // sits in a flex row, so an inline flex box computes as `flex`; the
        // contentless placeholder's `inline-block` would compute as `block`)
        // with the icon at its centre, within a pixel on each axis — the
        // reading an operator sees, whatever class list produced it
        const geometry = await control.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const icon = element.querySelector('svg')!.getBoundingClientRect()
          return {
            display: getComputedStyle(element).display,
            dx: Math.abs(box.left + box.width / 2 - (icon.left + icon.width / 2)),
            dy: Math.abs(box.top + box.height / 2 - (icon.top + icon.height / 2)),
          }
        })
        expect(geometry.display, `${name} display`).toMatch(/^(inline-)?flex$/)
        expect(geometry.dx, `${name} horizontal offset of its icon`).toBeLessThanOrEqual(1)
        expect(geometry.dy, `${name} vertical offset of its icon`).toBeLessThanOrEqual(1)

        // AND: The centring is the engine's, not a per-control override: the
        // control carries no important display utility of its own
        expect(await control.getAttribute('class'), `${name} class list`).not.toMatch(
          /(^|\s)(inline-flex!|!inline-flex)(\s|$)/
        )
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-076: should draw the three easing curves every app inherits, and let a declared curve replace only its own',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares no easing
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL. `-066` establishes that a family the engine emits
      // for every app is disclosed even though the DTCG document cannot carry it.
      // Elevation renders here by inheritance; easing must too.
      expect(await specimenTokens(page, 'shadow')).toContain('md')

      // AND — THE CLAIM. The engine ships three curves for every app, declared or not
      // (`INHERITED_EASING_TOKENS` in
      // `src/domain/models/app/design/inherited-tokens.ts`), and an app that declares
      // none still has them. A curve the app carries but the panel does not draw is a
      // curve its operator cannot see.
      //
      // Three curves, and they are named rather than counted: a curve exists
      // to say how a thing arrives or leaves, and a fourth that only says
      // "more so" is a value an author reaches for by accident.
      const rendered = await specimenTokens(page, 'easing')
      for (const name of ['default', 'enter', 'exit']) {
        expect(rendered, `no easing specimen for ${name}`).toContain(name)
      }

      // AND — THE CONTROL against three copies of one curve, which is what a
      // section that drew a placeholder would look like. The inherited values
      // have no oracle — no DTCG group, and `--ease-*` is tree-shaken out of
      // the cascade — so this criterion asserts that they DIFFER rather than
      // what each one is, exactly as `-066` does for elevation. The declared
      // half of the pair (`-068`) is where a value is checked.
      const drawn = await Promise.all(
        ['default', 'enter', 'exit'].map((name) =>
          page
            .locator(`[data-testid="design-system-easing-${name}"] path[d*="C"]`)
            .last()
            .getAttribute('d')
        )
      )
      for (const [index, d] of drawn.entries()) {
        expect(pathControlPoints(d ?? ''), `curve ${index} is not a cubic path`).toBeDefined()
      }
      expect(new Set(drawn).size, 'the inherited curves are drawn identically').toBe(3)

      // GIVEN: An app that redefines exactly ONE of the four
      await startServerWithSchema(buildEasingOverrideApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The panel is read again
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: The declared curve is DRAWN AT ITS DECLARED VALUE — the derived
      // oracle `-068` established, applied to the override
      const declared = bezierControlPoints(OVERRIDDEN_EASING.value)
      const overridden = pathControlPoints(
        (await page
          .locator(`[data-testid="design-system-easing-${OVERRIDDEN_EASING.name}"] path[d*="C"]`)
          .last()
          .getAttribute('d')) ?? ''
      )
      expect(overridden, 'the overridden curve draws no cubic path').toBeDefined()
      for (const [index, ratio] of (declared ?? []).entries()) {
        expect(overridden?.[index], `override control point ${index}`).toBeCloseTo(ratio, 2)
      }

      // AND — THE ORDERING CLAIM: the others SURVIVE. A section reading only
      // the declared bucket would show one curve where the app ships three,
      // and would look correct to anyone who had not counted.
      // `{ ...INHERITED, ...declared }` is what shadows already do.
      //
      // `buildEasingOverrideApp` declares `default` alone, so `enter` and
      // `exit` are what carry this assertion — the override itself proves
      // nothing about the merge.
      const afterOverride = await specimenTokens(page, 'easing')
      for (const name of ['default', 'enter', 'exit']) {
        expect(afterOverride, `${name} was lost to the override`).toContain(name)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-077: should print each colour in hex as well as oklch, and refuse a hex for a colour sRGB cannot hold',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring no palette, so every swatch carries an
      // INHERITED value — and the inherited palette is written in oklch, which
      // is why this gap is invisible to a fixture that declares hex
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: one notation is already there. The gap is
      // the SECOND one, not the swatch.
      const swatch = page.getByTestId('design-system-swatch-background')
      expect(await swatch.innerText()).toMatch(/oklch\(/)

      // AND — THE CLAIM. An operator pastes a colour into a stylesheet, a
      // design tool or a ticket, and most of those still speak hex; a console that
      // printed only oklch would make the reader do a conversion it already does
      // internally, on every contrast measurement.
      //
      // The expectation is COMPUTED here from the published Oklab matrices,
      // not read off the page and not imported, for the reason `wcagContrast`
      // is: a spec that imported the helper would agree with it while both
      // were wrong.
      const oklch = (await swatch.innerText()).match(/oklch\([^)]*\)/)?.[0] ?? ''
      const channels = srgbFromOklch(oklch)
      expect(channels, `${oklch} should be inside sRGB`).toBeDefined()

      // Compared WITHOUT case-folding, because the case is part of the
      // decision: the console prints `#FAFAFA`, and a hex an operator copies into a
      // stylesheet beside Sovrium's own should not arrive in a third spelling. Folding
      // both sides would let either spelling pass.
      expect(await swatch.innerText()).toContain(hexOf(channels ?? []))

      // AND: The swatch records that its hex is a faithful equivalent.
      //
      // Asserted as STATE and not as wording, like `-057`'s disclosure. It is
      // deliberately ONE-SIDED here — see the note at the end of this test for
      // why the other side cannot be reached from a config.
      //
      // ─── THE ATTRIBUTE IS ON THE SCHEME BLOCK, NOT ON THE CHIP --
      //
      // It has to be: a chip names TWO values, and a chip-level gamut verdict would be
      // one attribute standing for two conversions that can differ — a light value
      // inside sRGB and a dark one outside it would have to share a single answer. One
      // verdict per printed notation is the only shape that can be true, so the
      // attribute lives with the block that prints it.
      const visibleBlock = swatch.locator(VISIBLE_SCHEME_BLOCK)
      await expect(visibleBlock).toHaveCount(1)
      await expect(visibleBlock).toHaveAttribute('data-design-color-gamut', 'srgb')

      // AND: EACH notation is independently copyable.
      //
      // Deliberate: one button beside two values cannot say which one it took, and a
      // reader who wanted hex and silently got oklch has been given the wrong thing by
      // a control that looked right. The delegated handler reads the scope's FIRST
      // `[data-copy-target]`, so two values under one scope is not a shape that works —
      // it is one copyable value and one decoration.
      //
      // TWO, counted inside the VISIBLE block. The chip holds four scopes (two
      // notations x two schemes) and an unscoped `toHaveCount(2)` would fail on a
      // correct page — while a `toHaveCount(4)` would pass on a build that showed both
      // schemes at once, which is the defect next door.
      const scopes = visibleBlock.locator('[data-code-copy-scope]')
      await expect(scopes).toHaveCount(2)
      const copied = await Promise.all(
        (await scopes.all()).map(async (scope) =>
          (await scope.locator('[data-copy-target]').innerText()).trim()
        )
      )
      expect(copied.some((value) => value.startsWith('#'))).toBe(true)
      expect(copied.some((value) => value.startsWith('oklch('))).toBe(true)

      // ─── WHY THERE IS NO OUT-OF-GAMUT ARM --
      //
      // A colour Oklch can name and sRGB cannot hold is never given a clamped hex. That
      // state is UNREACHABLE FROM A CONFIG, by construction: `ColorValueSchema`
      // (`src/domain/models/app/design/colors.ts`) admits only `#rrggbb`, `#rrggbbaa`,
      // `rgb(`, `rgba(`, `hsl(` and `hsla(`, and EVERY ONE OF THOSE NOTATIONS IS sRGB.
      // The inherited palette cannot reach it either: its neutrals are chroma 0, and
      // `error` (`oklch(0.53 0.195 25)`) converts inside the gamut.
      //
      // The behaviour is pinned at `src/domain/kernel/color/color-contrast.test.ts`
      // ("REFUSES a hex for a colour sRGB cannot hold"), plus the gamut boundary, so a
      // refusal too eager to spell pure white or pure black fails there too.
      //
      // `srgbFromOklch` in THIS file still returns `undefined` for an out-of-gamut
      // input, which is what makes the `toBeDefined()` guard above a real assertion
      // rather than a formality.
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-304: should print a translucent colour’s hex with its alpha, as eight digits, and an opaque one as six',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring no palette, so `border` and `input` inherit
      // their dark values — white at 10 % and at 40 % — and every other swatch
      // an opaque colour
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator reads the colour tokens
      type ColorRow = {
        readonly leaf: string
        readonly hex?: string
        readonly darkValue?: string
        readonly darkHex?: string
      }
      const tokens = await page.request.get('/api/admin/design-system/tokens?group=color')
      expect(tokens.status()).toBe(200)
      const rows = ((await tokens.json()) as { readonly items: readonly ColorRow[] }).items
      const row = (leaf: string): ColorRow | undefined => rows.find((each) => each.leaf === leaf)

      // THEN — THE POSITIVE CONTROL: the dark fallbacks really are translucent
      expect(row('border')?.darkValue).toBe('oklch(1 0 0 / 10%)')
      expect(row('input')?.darkValue).toBe('oklch(1 0 0 / 40%)')

      // AND — THE CLAIM: their hex carries the alpha, as upper-case eight-digit
      // hex. `#FFFFFF` alone is opaque white, which neither of them paints.
      expect(row('border')?.darkHex).toBe('#FFFFFF1A')
      expect(row('input')?.darkHex).toBe('#FFFFFF66')

      // AND: an opaque colour keeps six digits, in both schemes
      expect(row('border')?.hex).toMatch(/^#[0-9A-F]{6}$/)
      expect(row('background')?.darkHex).toMatch(/^#[0-9A-F]{6}$/)

      // WHEN: The operator reads the Foundations panel in dark
      await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN: the border swatch prints the eight-digit hex, and never the
      // opaque white it is not
      const border = page.getByTestId('design-system-swatch-border').locator(VISIBLE_SCHEME_BLOCK)
      await expect(border).toContainText('#FFFFFF1A')
      expect(await border.innerText()).not.toMatch(/#FFFFFF(?![0-9A-F])/)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-071: should link the key that publishes a ladder, and disclose no size sitting outside the platform one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares no type scale — the common case
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL, and the boundary this criterion respects.
      //
      // `-052` owns that an app declaring no scale is TOLD SO by name, and owns the
      // ladder's own contents. This criterion does not restate that; it owns the two
      // claims `-052` leaves: that the named key is REACHABLE, and that the ladder is
      // the WHOLE answer.
      const section = page.getByTestId('design-system-type-scale')
      await expect(section).toContainText('design.typeScale')

      // AND — THE FIRST CLAIM: the key is a LINK, not a sentence.
      //
      // ADR-022 keeps this console read-only, so the affordance is navigation
      // to the documentation of the key — the one move available to a reader
      // who has just been told their app declares nothing.
      const cta = section.getByRole('link')
      await expect(cta).toHaveCount(1)
      await expect(cta).toHaveAttribute('href', /.+/)

      // AND — THE SECOND CLAIM: NO SIZE OUTSIDE THE LADDER.
      //
      // The component recipes name ladder RUNGS rather than rem literals, so the
      // section must show no size outside the platform rungs. A block of pinned
      // literals would mean the recipes had drifted off the ladder, and an operator who
      // declared a scale would see a table header ignore it.
      //
      // THE POSITIVE CONTROL FIRST, because this is an absence: a section that failed
      // to render at all would satisfy it trivially.
      const sectionText = await section.innerText()
      expect(sectionText, 'the type-scale section rendered nothing to assert on').toMatch(
        /\d+\s*\/\s*\d+/
      )

      // AND: no rem literal anywhere in it. The ladder prints CSS pixels, so a
      // `rem` in this section can only be a size quoted outside the rungs.
      expect(sectionText, 'a size is disclosed outside the platform ladder').not.toMatch(/[\d.]rem/)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-072: should head Foundations as eight properties, one design key each, in the order the canvas draws them, Code after Motion',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares nothing, so every region below is reached
      // by inheritance and none of them can be present merely because the
      // fixture declared it
      await startServerWithSchema(buildInheritedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations panel
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()

      // THEN — THE POSITIVE CONTROL: the page is headed at all
      const headings = page.getByTestId('preview-surface').getByRole('heading', { level: 2 })
      expect(await headings.count()).toBeGreaterThan(2)

      // ─── ONE HEADING PER PROPERTY --
      //
      // Each heading names a KEY to configure, never a RENDERING: `Type scale` and
      // `Emphasis` are both `design.typeScale`, and `Surfaces` is what
      // `design.elevation` is for. The type ladder, the emphasis trio and the article
      // specimen all sit inside `Type`, and the surface stack inside `Elevation`; a
      // `Measure` block mixing spacing, radius, breakpoints and durations is not a
      // property either, since nothing generalises over them and a rail cannot enter a
      // block with no heading. The landmark clause at the foot is what stops a build
      // satisfying the count by deleting content.
      const titles = await headings.allInnerTexts()
      const named = titles.map((title) => title.trim())

      // `Code` (`design.code`) sits after Motion: like Motion it is drawn over time by
      // a component, and Breakpoints stays last.
      const REGIONS = [
        'Colour',
        'Type',
        'Space',
        'Shape',
        'Elevation',
        'Motion',
        'Code',
        'Breakpoints',
      ] as const
      for (const heading of REGIONS) {
        expect(named, `no region headed ${heading}`).toContain(heading)
      }

      // AND: There is no `Measure`, and none of the three headings that named a
      // rendering rather than a key
      for (const heading of ['Measure', 'Type scale', 'Surfaces', 'Emphasis']) {
        expect(named, `'${heading}' names a rendering, not a design key`).not.toContain(heading)
      }

      // AND — EIGHT, EXACTLY. The count is the claim: a page carrying the eight
      // above plus a stray ninth satisfies every clause so far.
      expect(named, `Foundations heads ${named.length} regions: ${named.join(', ')}`).toHaveLength(
        REGIONS.length
      )

      // AND — THE ORDER, which is the half a heading list cannot express.
      // Colour first because it is what a reader came for; then type; then the
      // three that describe a box, loosest to tightest — space, shape,
      // elevation; motion after everything that is still; breakpoints last,
      // because they are the only one about the window rather than the page.
      const order = (heading: string): number => named.indexOf(heading)
      for (let index = 1; index < REGIONS.length; index++) {
        const previous = REGIONS[index - 1] ?? ''
        const current = REGIONS[index] ?? ''
        expect(order(previous), `${previous} is drawn after ${current}`).toBeLessThan(
          order(current)
        )
      }

      // AND — EACH REGION DRAWS ITS OWN THING, which is what stops seven empty
      // headings passing. One landmark per region, chosen as the thing that
      // region exists to show:
      //
      //  - Colour: the role table — both schemes side by side with their
      //    contrast — plus the data series, the one place hue is designed, and
      //    the monochrome state vocabulary beside it, because ADR-024 has state
      //    read by glyph and wording with only error carrying colour.
      //  - Type: the ladder, one row per step.
      //  - Space: the density demo, the only thing on this page that shows a
      //    token CHANGING a component rather than being one.
      //  - Shape: the radius ladder. Elevation: the shadow stack.
      //  - Motion: the durations and the curves. `-067` and `-076` own their
      //    values; this asserts both halves are on the page at all.
      //  - Breakpoints: the thresholds.
      const region = (id: string) => page.locator(`[data-design-section="${id}"]`)
      for (const [id, landmark] of [
        ['colour', '[data-design-role-table]'],
        ['colour', '[data-design-series]'],
        ['colour', '[data-design-state-vocabulary]'],
        ['type', '[data-design-type-ladder]'],
        ['space', '[data-design-density-demo]'],
        ['shape', '[data-design-radius-ladder]'],
        ['elevation', '[data-design-elevation-stack]'],
        ['motion', '[data-design-durations]'],
        ['motion', '[data-design-easing-curves]'],
        ['breakpoints', '[data-design-breakpoint-list]'],
      ] as const) {
        await expect(
          region(id).locator(landmark),
          `the '${id}' region draws no ${landmark}`
        ).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-073: should let the operator switch scheme from the account menu on every design-system page, with no scheme control of its own or in the header',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the Foundations page
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the Foundations page of the console
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(foundationsScope(page)).toHaveCount(1)

      // THEN — THE POSITIVE CONTROL, and it is what makes every absence below
      // an assertion rather than a tautology. A page that rendered nothing
      // would satisfy "the frame label is gone" for free.
      await expect(
        page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-background"]`)
      ).toBeVisible()

      // AND: No caption calls the page a preview. The specimens ARE the page, so a
      // label such as `Live preview — this app's theme` would describe a container that
      // does not exist.
      await expect(page.getByText(/Live preview/i)).toHaveCount(0)

      // ─── ONE CONTROL FOR ONE AXIS --
      //
      // No `Light` / `Dark` link pair carrying `?scheme=` is drawn, and no `Open full
      // page` link. A pair setting `?scheme=` on the app SCOPE alone, while the console
      // chrome follows `localStorage.theme`, would be two inputs to two subtrees: with
      // a stored dark theme the reader would meet near-white cards on a near-black
      // shell.
      //
      // `-010` and `-057` deep-link with `?scheme=`, which sets the SAME axis for one
      // request rather than a second one of its own.
      //
      // The pair's ABSENCE is asserted, not merely the control's presence: "a control
      // exists" is satisfied by a page that also carries such a pair.
      await expect(page.getByRole('link', { name: /^Light$/i })).toHaveCount(0)
      await expect(page.getByRole('link', { name: /^Dark$/i })).toHaveCount(0)
      await expect(page.getByRole('link', { name: /Open full page/i })).toHaveCount(0)

      // ─── WHERE THE SCHEME CONTROL LIVES --
      //
      // The scheme is chosen in the operator's account menu, as three radio items
      // (Light, Dark, System), which `ADMIN-DASHBOARD-DATA-NAV-018` pins for the
      // console as a whole. This criterion says that from every design-system page the
      // operator can switch the scheme, that one control drives one axis, and that the
      // section declares no control of its own.
      //
      // THEN: no scheme toggle is drawn in the header, under either testid it could
      // carry. Each absence is PAIRED, page by page, with the account menu's radios,
      // because a count of zero is satisfied by a page that rendered nothing.
      for (const path of CONSOLE_PAGE_KINDS) {
        await page.goto(path)
        await expect(
          page.getByTestId('admin-scheme-toggle'),
          `${path}: the header still carries a scheme toggle`
        ).toHaveCount(0)
        await expect(
          page.getByTestId('design-system-scheme-toggle'),
          `${path}: the section declared a scheme toggle of its own again`
        ).toHaveCount(0)
        await openAccountMenu(page)
        await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
        await page.keyboard.press('Escape')
      }

      // WHEN: The operator chooses Dark in the account menu, on Foundations
      //
      // THEN: The document flips AND BOTH HALVES REPAINT. The class alone is
      // satisfied by a build that changed a class and repainted nothing, and
      // the scope alone is satisfied by two axes, `?scheme=` painting the app scope
      // while the stored theme paints the chrome. So both backgrounds are measured,
      // before and after, on the page that carries both subtrees.
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(foundationsScope(page)).toHaveCount(1)
      const chromeBefore = await computedShellBackground(page)
      const scopeBefore = await computedBackground(
        page,
        `${APP_SCOPE} [data-testid="preview-surface"]`
      )
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
        false
      )

      await openAccountMenu(page)
      await expect(schemeChoice(page, 'System')).toHaveAttribute('aria-checked', 'true')
      await schemeChoice(page, 'Dark').click()

      await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
      expect(
        await computedShellBackground(page),
        'choosing Dark left the console chrome in its light background'
      ).not.toBe(chromeBefore)
      expect(
        await computedBackground(page, `${APP_SCOPE} [data-testid="preview-surface"]`),
        'choosing Dark left the app scope in its light background'
      ).not.toBe(scopeBefore)

      // AND: The choice is stored where the page's one theme runtime reads it,
      // so a reload keeps it, and the menu reports it on the next opening
      expect(await page.evaluate(() => globalThis.localStorage.getItem('theme'))).toBe('dark')
      await page.reload()
      await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
      await openAccountMenu(page)
      await expect(schemeChoice(page, 'Dark')).toHaveAttribute('aria-checked', 'true')

      // AND: Choosing Light returns BOTH halves together. Without this, every
      // assertion above is satisfied by a one-way switch.
      await schemeChoice(page, 'Light').click()
      await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
      expect(await computedShellBackground(page)).toBe(chromeBefore)
      expect(await computedBackground(page, `${APP_SCOPE} [data-testid="preview-surface"]`)).toBe(
        scopeBefore
      )
      expect(await page.evaluate(() => globalThis.localStorage.getItem('theme'))).toBe('light')

      // AND — THE RENAME GUARD outside the section: neither testid is drawn on a
      // console page with no design system on it, paired with the account menu's radios
      // on the same page.
      for (const path of NON_SECTION_ADMIN_PAGES) {
        await page.goto(path)
        await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)
        await expect(page.getByTestId('design-system-scheme-toggle')).toHaveCount(0)
        await openAccountMenu(page)
        await expect(page.getByRole('menuitemradio')).toHaveCount(3)
        await page.keyboard.press('Escape')
      }
      await page.evaluate(() => globalThis.localStorage.removeItem('theme'))
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-315: a contrast badge sits only on a role meant to be read as text: foreground, each *-foreground, and destructive, never on a surface or a line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose palette the panel prints
      await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the Foundations panel in light
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(page.getByTestId('preview-surface')).toBeVisible()
      const badge = (role: string) => page.locator(`[data-design-contrast="${role}"]:visible`)

      // THEN: a text role is graded
      await expect(badge('foreground')).toHaveCount(1)
      await expect(badge('primary-foreground')).toHaveCount(1)
      await expect(badge('destructive')).toHaveCount(1)

      // AND: a role nobody reads as text is not, where a background-on-background
      // ratio could only ever print a failure that means nothing
      for (const role of [
        'card',
        'popover',
        'primary',
        'secondary',
        'muted',
        'accent',
        'border',
        'input',
        'ring',
      ]) {
        await expect(badge(role), `${role} carries no contrast badge`).toHaveCount(0)
      }
    }
  )

  // ─── THE CODE SECTION ─────────────────────────────────────
  //
  // `design.code.tokens` colours each syntax role of every code block from a colour
  // token. The section reads the tokens read's `code` group, one row per declared role.
  test(
    'ADMIN-DESIGN-SYSTEM-316: a Code section lists each syntax role design.code.tokens colours, naming its colour token and showing its colour in light and dark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app colouring keyword, string and comment from its palette
      await startServerWithSchema(buildCodeRolesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the Foundations page and reaches its Code section
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      const heading = page.getByRole('heading', { name: 'Code', level: 2 })
      await heading.scrollIntoViewIfNeeded()
      await expect(heading).toBeVisible()

      // THEN: one row per declared role, naming the role and the token painting it
      await expect(codeRoleRow(page, 'keyword')).toBeVisible()
      await expect(codeRoleRow(page, 'keyword')).toContainText('keyword')
      await expect(codeRoleRow(page, 'keyword')).toContainText('clay')
      await expect(codeRoleRow(page, 'string')).toContainText('moss')
      await expect(codeRoleRow(page, 'comment')).toContainText('slate')

      // AND: each shows its colour in both schemes, as the token paints it
      await expect(codeRoleRow(page, 'keyword')).toContainText('#8A2F12')
      await expect(codeRoleRow(page, 'keyword')).toContainText('#F2A37F')

      // AND: a role the app left out gets no row: it keeps the default colours
      await expect(codeRoleRow(page, 'function')).toHaveCount(0)
      await expect(page.locator('[data-testid^="design-system-code-"]')).toHaveCount(3)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-317: without design.code the Code section says code blocks use the default colours and lists no role',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the foundations app, which colours no code role
      await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the Foundations page and reaches its Code section
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      const heading = page.getByRole('heading', { name: 'Code', level: 2 })
      await heading.scrollIntoViewIfNeeded()

      // THEN: the section is there, and says the default code colours apply
      await expect(heading).toBeVisible()
      await expect(
        page
          .locator('section')
          .filter({ has: heading })
          .getByText(/default colours/i)
      ).toBeVisible()

      // AND: no role row is drawn
      await expect(page.locator('[data-testid^="design-system-code-"]')).toHaveCount(0)
    }
  )

  /**
   * A step's `below.sm` is the size the app sets that step at on a phone, and
   * the scoped specimen has to show it on a phone too (DEC-1424). The scoped layer
   * re-declares each step's `--text-<step>` under the scope, and the narrow-screen
   * override with it. The query is the viewport's, exactly as in the app: below the
   * app's `sm` breakpoint (Tailwind's 40rem when the app declares none), rebinding the
   * variables under the scope selector only.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-318: should set a step declaring a narrow-screen size at that size on a narrow screen, and at its own size on a wide one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose display step is 3.5rem (56px), and 40px with a
      // 1.4 leading below the sm breakpoint
      await startServerWithSchema(
        {
          ...buildTypeScaleApp(),
          name: 'narrow-type-scale-app',
          design: {
            typeScale: {
              steps: {
                display: {
                  size: '3.5rem',
                  lineHeight: 1.1,
                  below: { sm: { size: '40px', lineHeight: 1.4 } },
                },
                body: { ...TYPE_SCALE.body },
              },
            },
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const specimen = page.locator('[data-design-type-step="display"] [data-design-type-specimen]')

      // WHEN: the operator reads the Foundations panel on a 390 px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(specimen).toBeVisible()

      // THEN: the display specimen is set at the narrow size and leading
      const narrow = await specimen.evaluate((el) => {
        const style = getComputedStyle(el)
        return { size: style.fontSize, leading: style.lineHeight }
      })
      expect(narrow).toEqual({ size: '40px', leading: '56px' })

      // WHEN: the same panel is read on a 1440 px screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(FOUNDATIONS_CONSOLE_PATH)
      await expect(specimen).toBeVisible()

      // THEN: the specimen is set at the step's own size (3.5rem at the 16px root)
      await expect.poll(() => specimen.evaluate((el) => getComputedStyle(el).fontSize)).toBe('56px')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test covering the 12 @spec tests above.
  //
  // One boot for the bulk of them: those specs read the SAME fixture app,
  // because the app is built to declare one of everything precisely so the
  // panel can be judged in a single render. The reboots are pushed to the tail
  // (`-057`, then `-053` and `-052`), each of which needs a palette or a scale
  // the shared fixture deliberately does not declare.
  //
  // NO snapshot assertion of any kind — see the file header for the blanket rule.
  // ==========================================================================
  test(
    'ADMIN-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION: an operator reads a foundations panel of specimens whose printed values match what they paint',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      test.setTimeout(100_000)

      await test.step('Setup: boot an app declaring one token of every kind, in both schemes', async () => {
        await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-012: every colour token is painted, labels on the swatch', async () => {
        const document_ = await fetchDocument(page)
        const tokens = Object.keys(
          (document_ as unknown as { readonly color: Record<string, unknown> }).color
        ).sort()
        // shadcn's eighteen roles plus the declared extension — the `@spec` twin's floor
        expect(tokens.length).toBeGreaterThan(15)
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        expect(await specimenTokens(page, 'swatch')).toEqual(tokens)
        expect(
          await computedBackground(page, '[data-testid="design-system-swatch-signature"]')
        ).toBe(RGB.signature)
        // Scoped to the VISIBLE scheme block, exactly as the `@spec` twin is:
        // `paintedColors` walks into `display:none` subtrees and resolves their
        // backgrounds against the current cascade, so the hidden dark block
        // would trip this on a correct page.
        expect(
          await paintedColors(
            page,
            `[data-testid="design-system-swatch-signature"] ${VISIBLE_SCHEME_BLOCK}`
          )
        ).not.toContain(RGB.lightBackground)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-013: spacing renders as bars at true width', async () => {
        expect(await renderedWidths(page, '[data-testid="design-system-spacing-gap"]')).toContain(8)
        expect(
          await renderedWidths(page, '[data-testid="design-system-spacing-section"]')
        ).toContain(64)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-014: radii render as real shapes', async () => {
        expect(
          await computedValues(page, '[data-testid="design-system-radius-card"]', 'border-radius')
        ).toContain('10px')
        expect(
          await computedValues(page, '[data-testid="design-system-radius-none"]', 'border-radius')
        ).toContain('0px')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-015: shadows render as elevated cards', async () => {
        const shadows = await computedValues(
          page,
          '[data-testid="design-system-shadow-md"]',
          'box-shadow'
        )
        expect(shadows.some((value) => value !== 'none' && value.includes('4px'))).toBe(true)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-016: inherited breakpoints are shown beside the declared one', async () => {
        await scrollToBreakpoints(page)
        await expect(breakpointRow(page, 'md')).toContainText('900px')
        await expect(breakpointRow(page, 'lg')).toBeVisible()
        // The inherited threshold must print a THRESHOLD. Visibility alone is
        // satisfied by an empty specimen, which is the whole defect `-016`
        // exists to catch — so the regression carries the same value assertion
        // the `@spec` makes at its own claim.
        await expect(breakpointRow(page, 'lg')).toContainText(/\d+(px|rem)/)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-017: each face carries a specimen set in that face', async () => {
        const bodyFaces = await computedValues(
          page,
          '[data-testid="design-system-font-body"]',
          'font-family'
        )
        expect(bodyFaces.some((face) => face.includes('Georgia'))).toBe(true)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-063: the inherited families are the shipped two, with no serif', async () => {
        await expect(page.getByTestId('design-system-font-sans')).toBeVisible()
        await expect(page.getByTestId('design-system-font-mono')).toBeVisible()
        await expect(page.getByTestId('design-system-font-serif')).toHaveCount(0)
        await expect(page.locator('[data-testid^="design-system-font-"]')).toHaveCount(4)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-011: discarded declarations are disclosed', async () => {
        const surface = page.getByTestId('preview-surface')
        await expect(surface).toContainText('lineHeight')
        await expect(surface).toContainText('letterSpacing')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-010: a dark deep link prints the value it paints, in visible text', async () => {
        await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
        // The scope, not `:root`: on a console page `:root` is Sovrium's chrome
        // theme and the operator's tokens live under the app scope.
        expect(await resolvedTokenOn(page, APP_SCOPE, '--background')).toBe(DARK.background)
        expect(
          await computedBackground(
            page,
            `${APP_SCOPE} [data-testid="design-system-swatch-background"]`
          )
        ).toBe(RGB.darkBackground)
        // `innerText`, not `toContainText`: a chip ships both scheme blocks and
        // hides one, so `textContent` contains BOTH values in BOTH schemes and
        // `toContainText` would pass on the wrong label.
        const visible = (
          await page
            .locator(`${APP_SCOPE} [data-testid="design-system-swatch-background"]`)
            .innerText()
        ).toLowerCase()
        expect(visible).toContain(DARK.background)
        expect(visible).not.toContain(LIGHT.background)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-018: the four voice moments render as live states', async () => {
        await page.goto(VOICE_CONSOLE_PATH)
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
        await expect(
          page.locator(
            '[data-testid="design-system-state-loading"] [role="status"], [data-testid="design-system-state-loading"][role="status"], [data-testid="design-system-state-loading"] [aria-busy="true"], [data-testid="design-system-state-loading"][aria-busy="true"]'
          )
        ).not.toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-057: a dark swatch carries its ratio, or the one reason it has none', async () => {
        const note = page.getByTestId('design-system-dark-contrast-note')
        // `:visible`, because the light scheme block's badges stay in the DOM in
        // dark — an unscoped count can never reach zero and the step would go
        // vacuous. See the three-state table on the `@spec` twin.
        const visibleRatios = page.locator('[data-design-contrast]:visible')

        // This app DECLARES dark colours, so the ratios are measurable and
        // there is nothing to excuse — the note is absent from the DOM outright
        await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
        expect(await visibleRatios.count()).toBeGreaterThan(0)
        await expect(note).toHaveCount(0)

        // An app that declares none gets the reason instead — the reboot is
        // last in this test precisely because it replaces the fixture
        await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // In LIGHT the note ships and is HIDDEN, which is the state a bare
        // `toHaveCount(0)` would mis-report as a defect
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(note).toBeHidden()

        await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
        expect(
          await page.locator('[data-testid^="design-system-swatch-"]').count()
        ).toBeGreaterThan(0)
        // A ratio, or the one reason there is none — either arm, see the
        // `@spec` twin; `-289` pins which one ships
        const reasonShown = await note.isVisible()
        expect((await visibleRatios.count()) > 0 || reasonShown).toBe(true)
        expect(await note.count()).toBeLessThanOrEqual(1)
        const reason = reasonShown ? await note.innerText() : ''
        expect(!reasonShown || reason.includes('design.darkColors')).toBe(true)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-280: with no dark palette declared, a dark swatch never repeats its light value as the dark one', async () => {
        // Still in dark, on the contrast fixture, which declares no `darkColors`
        const darkBlock = page
          .locator(`${APP_SCOPE} [data-testid="design-system-swatch-background"]`)
          .locator(VISIBLE_SCHEME_BLOCK)
        await expect(darkBlock).toHaveAttribute('data-design-scheme', 'dark')
        // The dark block gives an account of its own. This fixture DECLARES its
        // `background` light-only, and a neutral is not kept in dark, so that
        // account is the platform default, marked `platform`; the
        // never-repeat-the-light-value claim is the `@spec`'s, on an app
        // declaring nothing.
        expect((await darkBlock.innerText()).trim()).not.toBe('')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-053: every colour pair carries its real ratio, and the one that fails AA is flagged as failing', async () => {
        // The contrast fixture the step above rebooted onto is the TWO-SIDED
        // one — one pair passes AA, one fails — and it is read here in the
        // LIGHT scheme, which is where both pairs are measurable at all.
        const passing = wcagContrast(CONTRAST.foreground, CONTRAST.background)
        const failing = wcagContrast(CONTRAST['muted-foreground'], CONTRAST.muted)
        expect(passing).toBeGreaterThan(4.5)
        expect(failing).toBeLessThan(4.5)

        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(page.getByTestId('preview-surface')).toBeVisible()

        // The ratio printed beside each pair is the REAL one, checked against
        // the published WCAG formula computed here rather than against
        // whatever the page computes with.
        //
        // `:visible`-scoped throughout: the badge exists in both scheme blocks,
        // so an unscoped locator is a strict-mode violation and the hidden one
        // reads back as the empty string. Exactly one visible per role is
        // asserted first — two at once would print two contradictory ratios for
        // one pair.
        const badge = (role: string) => page.locator(`[data-design-contrast="${role}"]:visible`)
        await expect(badge('foreground')).toHaveCount(1)
        await expect(badge('muted-foreground')).toHaveCount(1)

        const readRatio = async (role: string): Promise<number> => {
          const text = await badge(role).innerText()
          const match = text.match(/(\d+(?:\.\d+)?)\s*:\s*1/)
          expect(match, `no ratio printed for ${role}`).not.toBeNull()
          return Number(match?.[1])
        }
        expect(await readRatio('foreground')).toBeCloseTo(passing, 1)
        expect(await readRatio('muted-foreground')).toBeCloseTo(failing, 1)

        // The two verdicts must DIFFER. A page printing a constant `AA` badge
        // satisfies a fixture whose every pair passes; only a differing pair
        // says the verdict is computed.
        await expect(badge('foreground')).toHaveAttribute('data-design-contrast-level', /AA|AAA/)
        await expect(badge('muted-foreground')).toHaveAttribute(
          'data-design-contrast-level',
          'fail'
        )

        // AND the ground the ratio was measured on is NAMED — a bare "4.7:1"
        // is unreadable without it, and the scheme is the thing that moves.
        await expect(badge('foreground')).toHaveAttribute(
          'data-design-contrast-against',
          'background'
        )
        await expect(badge('muted-foreground')).toHaveAttribute(
          'data-design-contrast-against',
          'muted'
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-052: the type ladder is the declared scale, and an app with none is told so by name', async () => {
        // THE NEGATIVE HALF FIRST, on the fixture already booted: the contrast
        // app declares no `typeScale`, and there is no inherited one to fall
        // back on, so the truthful answer is "you declared none" rather than a
        // ladder borrowed from somewhere and shown as this app's.
        const bare = await fetchDocument(page)
        expect(
          Object.keys(
            (bare as unknown as { readonly typography: Record<string, unknown> }).typography
          )
        ).toEqual([])
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(page.locator('[data-design-type-step]')).toHaveCount(0)
        const disclosure = page.getByTestId('design-system-type-scale')
        await expect(disclosure).toBeVisible()
        await expect(disclosure).toContainText('design.typeScale')

        // THE POSITIVE HALF: an app that DOES declare one gets exactly its own
        // steps, and no others — four extra hardcoded Tailwind sizes survive a
        // `toContainText` sweep, which is the defect an exact count rules out.
        await startServerWithSchema(buildTypeScaleApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const declared = await fetchDocument(page)
        expect(
          Object.keys(
            (declared as unknown as { readonly typography: Record<string, unknown> }).typography
          )
        ).toEqual(['h1', 'body', 'caption'])

        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(page.getByTestId('preview-surface')).toBeVisible()
        await expect(page.locator('[data-design-type-step]')).toHaveCount(3)

        // AND each specimen is SET at the size it names: a ladder that prints
        // `2.75rem` while rendering every row identically shows a scale
        // without demonstrating one.
        const rendered = await page
          .locator('[data-design-type-step="h1"] [data-design-type-specimen]')
          .evaluate((el) => getComputedStyle(el).fontSize)
        expect(rendered).toBe('44px') // 2.75rem at the 16px root
        await expect(page.locator('[data-design-type-step="h1"]')).toContainText(TYPE_SCALE.h1.size)
        await expect(page.locator('[data-design-type-step="h1"]')).toContainText('text-h1')
      })

      // ── Story: ADMIN-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION-2 ──
      {
        await test.step('ADMIN-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION-2: an operator reads eight headed regions and finds the elevation, motion and type facts their app actually ships — boot an app that declares nothing, and read what it inherits', async () => {
          await startServerWithSchema(buildInheritedApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(page.getByTestId('preview-surface')).toBeVisible()
        })

        await test.step('ADMIN-DESIGN-SYSTEM-072: eight regions, one design key each, in the canvas order', async () => {
          const headings = page.getByTestId('preview-surface').getByRole('heading', { level: 2 })
          const named = (await headings.allInnerTexts()).map((title) => title.trim())
          expect(named).toEqual([
            'Colour',
            'Type',
            'Space',
            'Shape',
            'Elevation',
            'Motion',
            'Code',
            'Breakpoints',
          ])

          // The landmark clause: seven empty headings satisfy the list above
          for (const [id, landmark] of [
            ['colour', '[data-design-role-table]'],
            ['space', '[data-design-density-demo]'],
            ['motion', '[data-design-easing-curves]'],
          ] as const) {
            await expect(
              page.locator(`[data-design-section="${id}"] ${landmark}`),
              `the '${id}' region draws no ${landmark}`
            ).toHaveCount(1)
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-066: the inherited elevation scale is cast, and it is a scale', async () => {
          const rendered = await specimenTokens(page, 'shadow')
          for (const step of ['sm', 'md', 'lg']) {
            expect(rendered, `no elevation specimen for ${step}`).toContain(step)
          }
          const [smallest] = await computedValues(
            page,
            '[data-testid="design-system-shadow-sm"]',
            'box-shadow'
          )
          const [largest] = await computedValues(
            page,
            '[data-testid="design-system-shadow-lg"]',
            'box-shadow'
          )
          expect(smallest, 'no `sm` elevation specimen to read').toBeDefined()
          expect(largest, 'no `lg` elevation specimen to read').toBeDefined()
          expect(smallest).not.toBe(largest)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-067: each duration is its own specimen at the exported value', async () => {
          const document_ = await fetchDocument(page)
          const durations = (
            document_ as unknown as {
              readonly duration: Record<
                string,
                { readonly $value: { value: number; unit: string } }
              >
            }
          ).duration
          const rendered = await specimenTokens(page, 'duration')
          for (const step of Object.keys(durations)) {
            expect(rendered, `no duration specimen for ${step}`).toContain(step)
          }
          const fast = durations['fast']
          await expect(page.getByTestId('design-system-duration-fast')).toContainText(
            `${fast?.$value.value}${fast?.$value.unit}`
          )
        })

        await test.step('ADMIN-DESIGN-SYSTEM-076: the inherited easing curves are drawn, and they differ', async () => {
          const rendered = await specimenTokens(page, 'easing')
          for (const name of ['default', 'enter', 'exit']) {
            expect(rendered, `no easing specimen for ${name}`).toContain(name)
          }
          const drawn = await Promise.all(
            ['default', 'enter', 'exit'].map((name) =>
              page
                .locator(`[data-testid="design-system-easing-${name}"] path[d*="C"]`)
                .last()
                .getAttribute('d')
            )
          )
          expect(new Set(drawn).size, 'the inherited curves are drawn identically').toBe(3)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-077: an inherited oklch token also prints, and copies, its hex', async () => {
          const swatch = page.getByTestId('design-system-swatch-background')
          const oklch = (await swatch.innerText()).match(/oklch\([^)]*\)/)?.[0] ?? ''
          const channels = srgbFromOklch(oklch)
          expect(channels, `${oklch} should be inside sRGB`).toBeDefined()
          expect((await swatch.innerText()).toUpperCase()).toContain(hexOf(channels ?? []))

          // The gamut verdict lives on the SCHEME BLOCK, not the chip root: a chip
          // names two values, and one attribute cannot stand for two conversions that
          // may differ.
          const visibleBlock = swatch.locator(VISIBLE_SCHEME_BLOCK)
          await expect(visibleBlock).toHaveCount(1)
          await expect(visibleBlock).toHaveAttribute('data-design-color-gamut', 'srgb')

          // Two copy scopes in the VISIBLE block — the chip holds four (two
          // notations x two schemes), and `innerText()` of a hidden target is the
          // empty string, so an unscoped read finds nothing to assert on.
          const scopes = visibleBlock.locator('[data-code-copy-scope]')
          await expect(scopes).toHaveCount(2)
          const copied = await Promise.all(
            (await scopes.all()).map(async (scope) =>
              (await scope.locator('[data-copy-target]').innerText()).trim()
            )
          )
          expect(copied.some((value) => value.startsWith('#'))).toBe(true)
          expect(copied.some((value) => value.startsWith('oklch('))).toBe(true)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-304: a translucent colour prints an eight-digit hex, an opaque one six', async () => {
          const tokens = await page.request.get('/api/admin/design-system/tokens?group=color')
          expect(tokens.status()).toBe(200)
          const rows = (
            (await tokens.json()) as {
              readonly items: readonly { readonly leaf: string; readonly darkHex?: string }[]
            }
          ).items
          const darkHex = (leaf: string) => rows.find((each) => each.leaf === leaf)?.darkHex
          expect(darkHex('border')).toBe('#FFFFFF1A')
          expect(darkHex('input')).toBe('#FFFFFF66')
          expect(darkHex('background')).toMatch(/^#[0-9A-F]{6}$/)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-071: the key is a link, and no size sits outside the ladder', async () => {
          const section = page.getByTestId('design-system-type-scale')
          await expect(section.getByRole('link')).toHaveCount(1)
          // The positive control before the absence — see the `@spec` arm.
          const sectionText = await section.innerText()
          expect(sectionText).toMatch(/\d+\s*\/\s*\d+/)
          expect(sectionText).not.toMatch(/[\d.]rem/)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-073: the scheme radios of the account menu repaint both halves, and no header or section control is drawn', async () => {
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(foundationsScope(page)).toHaveCount(1)
          await expect(page.getByText(/Live preview/i)).toHaveCount(0)

          // No `Light · Dark · Open full page` toolbar. Its absence is asserted, not
          // merely the scheme choice's presence: two controls for one axis can
          // disagree.
          await expect(page.getByRole('link', { name: /^Light$/i })).toHaveCount(0)
          await expect(page.getByRole('link', { name: /^Dark$/i })).toHaveCount(0)
          await expect(page.getByRole('link', { name: /Open full page/i })).toHaveCount(0)

          // No scheme toggle in the header under either testid; the scheme is the
          // account menu's, paired here so the zeros are not satisfied by an empty
          // page. See the `@spec` arm.
          await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)
          await expect(page.getByTestId('design-system-scheme-toggle')).toHaveCount(0)

          // Choosing Dark repaints CHROME and SCOPE together — the one-axis
          // claim, read as paint rather than as a class
          const chromeBefore = await computedShellBackground(page)
          const scopeBefore = await computedBackground(
            page,
            `${APP_SCOPE} [data-testid="preview-surface"]`
          )
          await openAccountMenu(page)
          await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
          await schemeChoice(page, 'Dark').click()
          await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
          expect(await computedShellBackground(page)).not.toBe(chromeBefore)
          expect(
            await computedBackground(page, `${APP_SCOPE} [data-testid="preview-surface"]`)
          ).not.toBe(scopeBefore)
          expect(await page.evaluate(() => globalThis.localStorage.getItem('theme'))).toBe('dark')

          // And neither testid is drawn on a page with no design system
          // on it, paired with the account menu's radios on that page
          await page.goto('/_admin')
          await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)
          await expect(page.getByTestId('design-system-scheme-toggle')).toHaveCount(0)
          await openAccountMenu(page)
          await expect(page.getByRole('menuitemradio')).toHaveCount(3)
          await page.keyboard.press('Escape')

          // ─── CLEAN UP THE STORED THEME, AND THIS IS NOT HOUSEKEEPING ────────
          //
          // Choosing Dark above WROTE `localStorage.theme = 'dark'`, which is the
          // point of it — and storage outlives a `startServerWithSchema` reboot,
          // because the browser context is the same origin throughout the test.
          // Left set, every later step in this regression would read a DARK page:
          // `-069`'s badge would name the dark ground and `-070`'s copy target
          // would hold the dark value, and both would fail against a correct
          // build. The one-axis ruling is exactly what makes this contamination
          // possible — under two axes a stored theme moved only the chrome.
          await page.evaluate(() => globalThis.localStorage.removeItem('theme'))
        })

        await test.step('ADMIN-DESIGN-SYSTEM-068: a declared easing curve draws itself', async () => {
          await startServerWithSchema(buildEasingApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(page.getByTestId('preview-surface')).toBeVisible()

          const document_ = await fetchDocument(page)
          // The `easing` token group, not `unmappable`: a parseable curve is a token,
          // and its `$value` is already the four control points. See
          // `ADMIN-DESIGN-SYSTEM-068`.
          const easing =
            (
              document_ as unknown as {
                readonly easing?: Record<string, { readonly $value?: readonly number[] }>
              }
            ).easing ?? {}

          for (const name of Object.keys(EASINGS)) {
            const declared = easing[name]?.$value
            expect(declared, `${name} never reached the export`).toBeDefined()
            const d = await page
              .locator(`[data-testid="design-system-easing-${name}"] path[d*="C"]`)
              .last()
              .getAttribute('d')
            const drawn = pathControlPoints(d ?? '')
            expect(drawn, `the ${name} specimen draws no cubic path`).toBeDefined()
            for (const [index, ratio] of (declared ?? []).entries()) {
              expect(drawn?.[index], `${name} control point ${index}`).toBeCloseTo(ratio, 2)
            }
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-069: a ratio names the pairing it was measured against', async () => {
          // Re-boot: the foundations app over this story's database, after the easing app above
          await startServerWithSchema(buildFoundationsApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(page.getByTestId('preview-surface')).toBeVisible()

          // `:visible`-scoped: the badge exists in both scheme blocks.
          const badge = page.locator('[data-design-contrast="foreground"]:visible')
          await expect(badge).toHaveCount(1)
          const shown = await badge.innerText()
          expect(shown).toMatch(/\d+(\.\d+)?\s*:\s*1/)
          // Asserted in two steps rather than through a null-coalesce: a `?? ' '` form
          // SILENTLY PASSES when the attribute is missing, because badge text almost
          // always contains a space. See the `@spec` twin.
          const against = await badge.getAttribute('data-design-contrast-against')
          expect(against, 'the badge names no ground to measure against').not.toBeNull()
          expect(shown).toContain(String(against))
        })

        await test.step('ADMIN-DESIGN-SYSTEM-070: a token value is copyable through a named control at least 24 × 24 px, and mounts no island', async () => {
          const swatch = page.getByTestId('design-system-swatch-signature')

          // Per-SCOPE well-formedness, visible-scoped — matching the `@spec`
          // twin. The invariant is "each scope holds exactly one button and exactly one
          // target", because the delegated handler reads only the FIRST target.
          const scopes = swatch.locator(`${VISIBLE_SCHEME_BLOCK} [data-code-copy-scope]`)
          expect(await scopes.count()).toBeGreaterThan(0)
          for (const scope of await scopes.all()) {
            await expect(scope.locator('[data-copy-code]')).toHaveCount(1)
            await expect(scope.locator('[data-copy-target]')).toHaveCount(1)
            // Each copy control is at least 24 × 24 px, named, and carries no
            // visible text beyond its icon
            const control = scope.locator('[data-copy-code]')
            const box = await control.boundingBox()
            expect(box, 'the copy control is not laid out').not.toBeNull()
            expect(box!.width, 'copy control width').toBeGreaterThanOrEqual(24)
            expect(box!.height, 'copy control height').toBeGreaterThanOrEqual(24)
            await expect(control).toHaveAccessibleName(/\S/)
            expect((await control.innerText()).trim(), 'copy control visible text').toBe('')
            expect(await control.locator('svg').count(), 'copy control icon').toBeGreaterThan(0)
          }
          await expect(swatch.locator('[data-island]')).toHaveCount(0)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-317: without design.code the Code section says the default colours apply and lists no role', async () => {
          // Same boot: the foundations app colours no code role
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          const heading = page.getByRole('heading', { name: 'Code', level: 2 })
          await heading.scrollIntoViewIfNeeded()
          await expect(heading).toBeVisible()
          await expect(
            page
              .locator('section')
              .filter({ has: heading })
              .getByText(/default colours/i)
          ).toBeVisible()
          await expect(page.locator('[data-testid^="design-system-code-"]')).toHaveCount(0)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-285: a swatch is filled with its colour, not a frame around a card', async () => {
          await startServerWithSchema(buildAtelierPaletteApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(page.getByTestId('preview-surface')).toBeVisible()
          const selector = `${APP_SCOPE} [data-testid="design-system-swatch-primary"]`
          expect(await computedBackground(page, selector)).not.toBe('rgba(0, 0, 0, 0)')
          // No descendant paints another colour over most of the swatch
          const covered = await page.locator(selector).evaluate((element) => {
            const fill = globalThis.getComputedStyle(element).backgroundColor
            const box = element.getBoundingClientRect()
            const foreign = [...element.querySelectorAll('*')].filter((node) => {
              const colour = globalThis.getComputedStyle(node).backgroundColor
              const rect = node.getBoundingClientRect()
              return (
                colour !== fill && colour !== 'rgba(0, 0, 0, 0)' && rect.width * rect.height > 0
              )
            })
            const outermost = foreign.filter(
              (node) => !foreign.some((other) => other !== node && other.contains(node))
            )
            const area = outermost.reduce((sum, node) => {
              const rect = node.getBoundingClientRect()
              return sum + rect.width * rect.height
            }, 0)
            return area / (box.width * box.height)
          })
          expect(covered).toBeLessThan(1 / 3)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-286: the colours are shadcn’s, in order, an older key shown under its twin', async () => {
          const listed = await page
            .locator(`${APP_SCOPE} [data-testid^="design-system-swatch-"]`)
            .evaluateAll((nodes) =>
              nodes.map((node) =>
                (node.getAttribute('data-testid') ?? '').replace(/^design-system-swatch-/, '')
              )
            )
          expect(listed).toEqual([...SHADCN_COLOR_ORDER])
          await expect(
            page
              .locator(`${APP_SCOPE} [data-testid="design-system-swatch-card"]`)
              .locator(VISIBLE_SCHEME_BLOCK)
          ).toContainText(new RegExp(ATELIER['background-raised'], 'i'))
        })

        await test.step('ADMIN-DESIGN-SYSTEM-287: a foreground is measured on the colour it sits on', async () => {
          const badge = page.locator(
            `${APP_SCOPE} [data-design-contrast="primary-foreground"]:visible`
          )
          await expect(badge).toHaveAttribute('data-design-contrast-against', 'primary')
          const printed = (await badge.innerText()).match(/(\d+(?:\.\d+)?)\s*:\s*1/)
          expect(Number(printed?.[1])).toBeCloseTo(
            wcagContrast(ATELIER['primary-foreground'], ATELIER.primary),
            1
          )
        })

        await test.step('ADMIN-DESIGN-SYSTEM-303: an undeclared foreground prints and measures the ink the engine derives for its declared surface', async () => {
          const painted = (
            await resolvedTokenOn(page, APP_SCOPE, '--accent-foreground')
          ).toLowerCase()
          expect(painted).toBe(DERIVED_DARK_INK)
          const printed = (
            await page
              .locator(`${APP_SCOPE} [data-testid="design-system-swatch-accent-foreground"]`)
              .locator(VISIBLE_SCHEME_BLOCK)
              .innerText()
          ).toLowerCase()
          expect(printed).toContain(DERIVED_DARK_INK)
          expect(printed).not.toContain(PLATFORM_ACCENT_FOREGROUND)
          const ratio = (
            await page
              .locator(`${APP_SCOPE} [data-design-contrast="accent-foreground"]:visible`)
              .innerText()
          ).match(/(\d+(?:\.\d+)?)\s*:\s*1/)
          expect(Number(ratio?.[1])).toBeCloseTo(wcagContrast(DERIVED_DARK_INK, ATELIER.accent), 1)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-289: in dark, an undeclared colour prints the platform default, a light-only one keeps its value', async () => {
          await page.goto(`${FOUNDATIONS_CONSOLE_PATH}?scheme=dark`)
          await expect(page.getByTestId('preview-surface')).toBeVisible()
          const darkBlock = (role: string) =>
            page
              .locator(`${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`)
              .locator(VISIBLE_SCHEME_BLOCK)
          await expect(darkBlock('background')).toContainText(SHADCN_DARK_DEFAULTS.background)
          await expect(darkBlock('background')).toHaveAttribute(
            'data-design-value-source',
            'platform'
          )
          await expect(darkBlock('primary')).toHaveAttribute('data-design-value-source', 'light')
          await expect(page.locator(APP_SCOPE)).not.toContainText('not measured here')
        })

        await test.step('ADMIN-DESIGN-SYSTEM-288: the hover and pressed shades are shades of the declared primary', async () => {
          await page.goto('/')
          await expect(page.getByTestId('operator-surface')).toBeVisible()
          for (const name of ['--sv-primary-hover', '--sv-primary-active']) {
            const value = await page.evaluate(
              (property) =>
                globalThis
                  .getComputedStyle(document.documentElement)
                  .getPropertyValue(property)
                  .trim(),
              name
            )
            expect(value).not.toBe(PLATFORM_PRIMARY_HOVER)
            const parts = oklchParts(value)
            expect(parts, `${name} is not spelled in oklch: ${value}`).toBeDefined()
            expect(Math.abs((parts?.h ?? 0) - ATELIER_PRIMARY_OKLCH.h)).toBeLessThan(3)
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-019 + ADMIN-DESIGN-SYSTEM-286: a declared extension role is listed after shadcn’s, an undeclared one is not', async () => {
          await startServerWithSchema(buildDeclaredSemanticApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(FOUNDATIONS_CONSOLE_PATH)
          await expect(page.getByTestId('preview-surface')).toBeVisible()
          for (const [role, hex] of Object.entries(DECLARED_SEMANTIC)) {
            const painted = page.locator(
              `${APP_SCOPE} [data-testid="design-system-swatch-${role}"]`
            )
            await expect(painted).toHaveCount(1)
            await expect(painted.locator(VISIBLE_SCHEME_BLOCK)).toContainText(new RegExp(hex, 'i'))
          }
          await expect(
            page.locator(`${APP_SCOPE} [data-testid="design-system-swatch-warning"]`)
          ).toHaveCount(0)
        })
      }

      await test.step('ADMIN-DESIGN-SYSTEM-307: should centre each swatch copy icon inside its button through the button recipe itself, with no display override on the control', async () => {
        // GIVEN: An app whose palette carries a distinctive brand accent
        await startServerWithSchema(buildFoundationsApp(), {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: The operator opens the Foundations panel
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(page.getByTestId('preview-surface')).toBeVisible()
        const swatch = page.getByTestId('design-system-swatch-signature')
        const controls = swatch.locator(`${VISIBLE_SCHEME_BLOCK} [data-copy-code]`)
        expect(await controls.count(), 'the swatch shows copy controls').toBeGreaterThan(0)

        for (const control of await controls.all()) {
          const name = (await control.getAttribute('aria-label')) ?? 'copy control'
          await expect(control.locator('svg')).toBeVisible()

          // THEN: Each icon-only copy button lays its icon out as a flex box (it
          // sits in a flex row, so an inline flex box computes as `flex`; the
          // contentless placeholder's `inline-block` would compute as `block`)
          // with the icon at its centre, within a pixel on each axis — the
          // reading an operator sees, whatever class list produced it
          const geometry = await control.evaluate((element) => {
            const box = element.getBoundingClientRect()
            const icon = element.querySelector('svg')!.getBoundingClientRect()
            return {
              display: getComputedStyle(element).display,
              dx: Math.abs(box.left + box.width / 2 - (icon.left + icon.width / 2)),
              dy: Math.abs(box.top + box.height / 2 - (icon.top + icon.height / 2)),
            }
          })
          expect(geometry.display, `${name} display`).toMatch(/^(inline-)?flex$/)
          expect(geometry.dx, `${name} horizontal offset of its icon`).toBeLessThanOrEqual(1)
          expect(geometry.dy, `${name} vertical offset of its icon`).toBeLessThanOrEqual(1)

          // AND: The centring is the engine's, not a per-control override: the
          // control carries no important display utility of its own
          expect(await control.getAttribute('class'), `${name} class list`).not.toMatch(
            /(^|\s)(inline-flex!|!inline-flex)(\s|$)/
          )
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-315: a contrast badge sits only on a role meant to be read as text: foreground, each *-foreground, and destructive, never on a surface or a line', async () => {
        // GIVEN: an app whose palette the panel prints
        await startServerWithSchema(buildContrastApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the operator opens the Foundations panel in light
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(page.getByTestId('preview-surface')).toBeVisible()
        const badge = (role: string) => page.locator(`[data-design-contrast="${role}"]:visible`)

        // THEN: a text role is graded
        await expect(badge('foreground')).toHaveCount(1)
        await expect(badge('primary-foreground')).toHaveCount(1)
        await expect(badge('destructive')).toHaveCount(1)

        // AND: a role nobody reads as text is not, where a background-on-background
        // ratio could only ever print a failure that means nothing
        for (const role of [
          'card',
          'popover',
          'primary',
          'secondary',
          'muted',
          'accent',
          'border',
          'input',
          'ring',
        ]) {
          await expect(badge(role), `${role} carries no contrast badge`).toHaveCount(0)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-316: a Code section lists each declared syntax role with its colour token and its colour in light and dark', async () => {
        // Re-boot: the only fixture colouring code roles
        await startServerWithSchema(buildCodeRolesApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        const heading = page.getByRole('heading', { name: 'Code', level: 2 })
        await heading.scrollIntoViewIfNeeded()
        await expect(heading).toBeVisible()
        await expect(codeRoleRow(page, 'keyword')).toContainText('keyword')
        await expect(codeRoleRow(page, 'keyword')).toContainText('clay')
        await expect(codeRoleRow(page, 'keyword')).toContainText('#8A2F12')
        await expect(codeRoleRow(page, 'keyword')).toContainText('#F2A37F')
        await expect(codeRoleRow(page, 'string')).toContainText('moss')
        await expect(codeRoleRow(page, 'comment')).toContainText('slate')
        await expect(codeRoleRow(page, 'function')).toHaveCount(0)
        await expect(page.locator('[data-testid^="design-system-code-"]')).toHaveCount(3)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-318: a step declaring a narrow-screen size is set at it on a narrow screen and at its own size on a wide one', async () => {
        // Re-boot: the only fixture whose display step declares `below.sm`
        await startServerWithSchema(
          {
            ...buildTypeScaleApp(),
            name: 'narrow-type-scale-app',
            design: {
              typeScale: {
                steps: {
                  display: {
                    size: '3.5rem',
                    lineHeight: 1.1,
                    below: { sm: { size: '40px', lineHeight: 1.4 } },
                  },
                  body: { ...TYPE_SCALE.body },
                },
              },
            },
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const specimen = page.locator(
          '[data-design-type-step="display"] [data-design-type-specimen]'
        )
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(specimen).toBeVisible()
        const narrow = await specimen.evaluate((el) => {
          const style = getComputedStyle(el)
          return { size: style.fontSize, leading: style.lineHeight }
        })
        expect(narrow).toEqual({ size: '40px', leading: '56px' })
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(FOUNDATIONS_CONSOLE_PATH)
        await expect(specimen).toBeVisible()
        await expect
          .poll(() => specimen.evaluate((el) => getComputedStyle(el).fontSize))
          .toBe('56px')
      })
    }
  )
})
