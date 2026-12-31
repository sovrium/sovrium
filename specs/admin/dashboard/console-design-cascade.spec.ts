/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_SHADCN_DARK_VALUES,
  DEFAULT_SHADCN_LIGHT_VALUES,
} from '@/domain/models/app/design/default-design.generated'
import {
  computedBackground,
  computedColor,
  computedShellBackground,
  LOUD_BACKGROUND_HEX,
  LOUD_BACKGROUND_RGB,
  LOUD_FOREGROUND_HEX,
  LOUD_FOREGROUND_RGB,
  LOUD_PRIMARY_HEX,
  resolvedToken,
} from '@/specs/admin/_theme-probes'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the operator's `design` cascading onto the Sovrium console
 *
 * User Story: US-ADMIN-DASHBOARD-CONSOLE-DESIGN-CASCADE
 *
 * ─── THE CLAIM --
 *
 * ADR-022 A4 and ADR-033 D4 both say that *"only the `design` key of the operator's own
 * config cascades into the console — colours, spacing, typography … the Sovrium branded
 * default applies wherever the operator configured nothing."* The console is PREBUILT,
 * `admin: false` disables it, and its default design can be 100% overridden but never
 * removed. `DEC-126` specifies the cascade; these specs read it back.
 *
 * ─── THE ANTI-VACUITY DISCIPLINE --
 *
 *  - **Never assert a console surface's `body` background.** The console puts no
 *    background utility on `body`, so it computes as `rgba(0,0,0,0)` and an assertion
 *    there passes whatever the cascade does.
 *  - **The honest channels are the RESOLVED ROLE TOKEN, the INHERITED TEXT
 *    COLOUR, and a GENUINELY PAINTED element.**
 *  - **Loud, un-Sovrium values only.** Pure red / blue / magenta, a 3.5rem
 *    gutter, a 13px row. Any value the platform default happens to hold would
 *    let "the cascade reached this" pass against a cascade that reached
 *    nothing, because the two readings would simply coincide.
 *
 * ─── THE CONTROL THAT MAKES EVERY POSITIVE ASSERTION MEAN SOMETHING ────────
 *
 * "The console is magenta" is satisfied by a build that repainted the console
 * unconditionally, and by one that broke the reference default. So the file
 * carries two controls rather than one:
 *
 *  1. `-005` boots an app declaring NO design and asserts the console renders
 *     the REFERENCE values — the half that says the Sovrium default applies wherever
 *     the operator configured nothing.
 *  2. Every cascade spec additionally reads a token the operator did NOT
 *     declare (`--card`) and asserts it still resolves to something
 *     that is not the loud value. That is the per-token statement of the same
 *     half: the fallback is per TOKEN in the CSS cascade, not per key in an
 *     object merge.
 *
 * ─── WHY THERE ARE NO PIXEL BASELINES HERE ─────────────────────────────────
 *
 * A cascade is a claim about RESOLVED VALUES, and a screenshot answers it only
 * by proxy while churning on every unrelated design tweak. Computed style is
 * both the more direct reading and the stable one.
 */

/** An operator spacing token no Sovrium default is near. */
const LOUD_GUTTER = '3.5rem'

/**
 * The console body's own gutter at this page's width — its one signed frame,
 * `px-4 lg:px-6`: 16px below 1024px, 24px from it up. The chrome bar keeps 16.
 */
const consoleBodyGutter = (page: Page): number =>
  (page.viewportSize()?.width ?? 0) >= 1024 ? 24 : 16

/** A density ladder whose compact step is nowhere near the platform's. */
const LOUD_DENSITY_ROW_Y = '13px'
const LOUD_DENSITY_CONTROL_H = '41px'
const LOUD_DENSITY_BUTTON_H = '39px'
const LOUD_DENSITY_GAP = '17px'
const LOUD_DENSITY_TEXT = '19px'

/**
 * The class the operator layers onto every engine `button`.
 *
 * `uppercase` and its neighbours are already in the build-time candidate corpus,
 * so their presence in a stylesheet proves nothing. This assertion reads the
 * DOM instead — whether the operator's class reached the console's rendered
 * button — which is discriminating whatever the corpus contains.
 */
const OPERATOR_BUTTON_CLASS = 'tracking-widest'

/**
 * The floor class the operator must not be able to remove.
 *
 * `componentFloorFor('button')` replays the button recipe's own focus block
 * AFTER the operator's classes. Asserting one token of it is enough: the floor
 * is applied as one string, so it is present or it is not.
 */
const BUTTON_FLOOR_CLASS = 'focus-visible:ring-3'

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Console Cascade Admin',
}

/**
 * The console chrome's geometry, read off BOXES rather than computed styles:
 * the top bar's height, how far in from its own right edge (inside its border)
 * the bar's last content ends, and how far in from its left edge the surface
 * body's first content starts — the gutter each one draws. The bar is read at
 * its END because its start holds the sidebar's fold control, for which it
 * reserves room rather than a gutter. A 1px box (a screen-reader-only node,
 * clipped with a -1px margin) is not content and is skipped. `null` when the
 * chrome is not rendered.
 */
async function readChromeGeometry(page: Page): Promise<{
  readonly barHeight: number
  readonly barInsetRight: number | null
  readonly bodyInsetLeft: number | null
} | null> {
  return page.evaluate(() => {
    const insetLeft = (el: Element): number | null => {
      const left = el.getBoundingClientRect().left + el.clientLeft
      const starts = [...el.children]
        .map((child) => child.getBoundingClientRect())
        .filter((box) => box.width > 1 && box.height > 1)
        .map((box) => box.left - left)
      return starts.length === 0 ? null : Math.round(Math.min(...starts))
    }
    const insetRight = (el: Element): number | null => {
      const right = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth
      const ends = [...el.children]
        .map((child) => child.getBoundingClientRect())
        .filter((box) => box.width > 1 && box.height > 1)
        .map((box) => right - box.right)
      return ends.length === 0 ? null : Math.round(Math.min(...ends))
    }
    const bar = document.querySelector('[data-testid="design-system-topbar"]')
    const scroller = document.querySelector('#admin-surface-content')
    if (!bar || !scroller) return null
    const body = [...scroller.children].find((child) => child !== bar)
    return {
      barHeight: Math.round(bar.getBoundingClientRect().height),
      barInsetRight: insetRight(bar),
      bodyInsetLeft: body === undefined ? null : insetLeft(body),
    }
  })
}

/**
 * An auth-enabled operator app declaring a loud design across FOUR families —
 * a colour role, a spacing step, a density step and a component class.
 *
 * Four rather than one because the families reach the console by four different
 * mechanisms — `@theme static` tokens, a `--spacing-*` var, a plain `:root`
 * block, and the renderer's class layer — and a fix that threaded one would
 * leave the other three unwired.
 *
 * `background` / `foreground` / `primary` are the three keys `COLOR_TO_SV_TOKEN`
 * maps onto `--background` / `--foreground` / `--primary`, which is what makes them
 * reach the console's chrome at all. A non-role accent would mint only
 * `--color-<name>`, which the console never reads.
 */
const buildLoudlyDesignedApp = (name: string) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  // One table, so the Records surface exists: it is registered only on an app
  // that declares a table, and `-003` reads the cascade back on it.
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' as const }] }],
  design: {
    colors: {
      background: LOUD_BACKGROUND_HEX,
      foreground: LOUD_FOREGROUND_HEX,
      primary: LOUD_PRIMARY_HEX,
    },
    spacing: { gutter: LOUD_GUTTER },
    density: {
      steps: {
        compact: {
          rowY: LOUD_DENSITY_ROW_Y,
          controlH: LOUD_DENSITY_CONTROL_H,
          buttonH: LOUD_DENSITY_BUTTON_H,
          gap: LOUD_DENSITY_GAP,
          text: LOUD_DENSITY_TEXT,
        },
        cozy: { rowY: '15px', controlH: '43px', buttonH: '37px', gap: '19px', text: '21px' },
        roomy: { rowY: '17px', controlH: '45px', buttonH: '35px', gap: '21px', text: '23px' },
      },
    },
    // `replace: true` is the whole point of this fixture, not decoration. It
    // drops Sovrium's button recipe outright, so the focus ring the console's
    // buttons keep can only have come from the accessibility FLOOR — a layered
    // block would have left the recipe's own identical ring in place and made
    // the floor assertion vacuous.
    components: { button: { parts: { root: OPERATOR_BUTTON_CLASS }, replace: true } },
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
 * The same app with its whole `design` key removed — the reference control.
 *
 * ─── AND THE HOST THE SCHEME SPECS NEED, FOR THE SAME REASON ───────────────
 *
 * No `design` means no `design.colorScheme`, and the single `text` page carries
 * no `theme-toggle`. That is exactly the host on which the console's own scheme
 * has to stand on its own feet: `needsColorSchemeScript` emits the no-FOUC head
 * script when a page declares a toggle OR the design configures `colorScheme`,
 * so a host declaring either would supply the script the console needs, and
 * `-008` .. `-010` would pass without the console declaring anything at all.
 *
 * The `contacts` table is here so one host reaches all four console surface
 * FAMILIES — a records grid lives at `/_admin/records/contacts` only if a table
 * exists. It is inert for `-005`, which reads tokens on `/_admin`.
 */
const buildUndesignedApp = (name: string) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' as const }] }],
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
 * The root-relative address of an operator's self-hosted font stylesheet, as
 * an app names it under `design.typeScale.families` and as its own pages link it.
 */
const OPERATOR_FONT_URL = '/fonts/sheet.css'

/** The stylesheet behind {@link OPERATOR_FONT_URL}: one face, served from the public folder. */
const OPERATOR_FONT_SHEET = `@font-face {
  font-family: 'Acme Sans';
  font-style: normal;
  font-weight: 400;
  src: local('Arial');
}
`

/**
 * An auth-enabled app whose body face is self-hosted through a root-relative
 * stylesheet in its public folder.
 */
const buildSelfHostedFontApp = (name: string) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    typeScale: {
      families: {
        body: { family: 'Acme Sans', fallback: 'system-ui, sans-serif', url: OPERATOR_FONT_URL },
      },
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Home' }],
    },
  ],
})

/** The size classes the small-scale host gives every engine button, each one a size family. */
const OPERATOR_BUTTON_SIZE_CLASSES = ['h-6', 'px-1', 'text-xs'] as const

/** The host's own body step: a small type scale no console default is near. */
const OPERATOR_BODY_STEP = '11px'

/**
 * A host drawing its own surfaces small and tight, and loud in colour.
 *
 * It declares one value in every SIZE family the console must not inherit (a
 * spacing step, a density ladder, a type-scale step and size classes on every
 * engine button) beside two families it must still inherit: a colour role and
 * a body font. The button block is LAYERED (no `replace`), so the recipe's own
 * height stays underneath and a host height that reaches the console visibly
 * wins over it, as it does on the host's own pages.
 */
const buildSmallScaleHostApp = (name: string) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { primary: LOUD_PRIMARY_HEX },
    typeScale: {
      families: { body: { family: 'Acme Sans', fallback: 'system-ui, sans-serif' } },
      steps: { body: { size: OPERATOR_BODY_STEP, lineHeight: 1.4 } },
    },
    spacing: { gutter: LOUD_GUTTER },
    density: {
      steps: {
        compact: {
          rowY: LOUD_DENSITY_ROW_Y,
          controlH: LOUD_DENSITY_CONTROL_H,
          buttonH: LOUD_DENSITY_BUTTON_H,
          gap: LOUD_DENSITY_GAP,
          text: LOUD_DENSITY_TEXT,
        },
        cozy: { rowY: '15px', controlH: '43px', buttonH: '37px', gap: '19px', text: '21px' },
        roomy: { rowY: '17px', controlH: '45px', buttonH: '35px', gap: '21px', text: '23px' },
      },
    },
    components: {
      button: {
        parts: { root: [OPERATOR_BUTTON_CLASS, ...OPERATOR_BUTTON_SIZE_CLASSES].join(' ') },
      },
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Home' }],
    },
  ],
})

/**
 * A host whose density sizes its controls (`controls: scaled`), drawn at one
 * step whose control height is `controlH`, with `body` as its body type step.
 */
const buildScaledHostApp = (
  name: string,
  step: 'roomy' | 'compact',
  controlH: string,
  body: string
) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    typeScale: { steps: { body: { size: body, lineHeight: 1.5 } } },
    density: {
      controls: 'scaled' as const,
      default: step,
      steps: {
        compact: {
          rowY: '6px',
          controlH: step === 'compact' ? controlH : '32px',
          buttonH: '28px',
          gap: '8px',
          text: '13px',
        },
        cozy: { rowY: '8px', controlH: '36px', buttonH: '32px', gap: '10px', text: '14px' },
        roomy: {
          rowY: '12px',
          controlH: step === 'roomy' ? controlH : '40px',
          buttonH: '36px',
          gap: '14px',
          text: '15px',
        },
      },
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Home' }],
    },
  ],
})

/** What a font-size token of the engine's ladder resolves to on the page, in px. */
const engineTextSize = (page: Page, token: string): Promise<string> =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.fontSize = `var(${name})`
    document.body.append(probe)
    const size = getComputedStyle(probe).fontSize
    probe.remove()
    return size
  }, token)

/** The console's own GDPR export button, an engine `button` addressed by its config id. */
const consoleExportButton = (page: Page) => page.locator('#gdpr-export-btn')

/** A rendered control's height, rounded to the pixel, and its computed font size. */
const sizeOf = async (control: Locator): Promise<{ height: number; fontSize: string }> => {
  await expect(control).toBeVisible()
  const box = await control.boundingBox()
  const fontSize = await control.evaluate((element) => getComputedStyle(element).fontSize)
  return { height: Math.round(box?.height ?? 0), fontSize }
}

/**
 * Assert the operator's OWN page renders in the operator's design.
 *
 * Kept even though this file asserts a cascade rather than an absence: it is
 * what distinguishes "the cascade works" from "authored theming broke and
 * everything now falls back to one palette".
 */
const expectOperatorPageDesigned = async (page: Page): Promise<void> => {
  await page.goto('/')
  await expect(page.getByTestId('operator-surface')).toBeVisible()
  expect(await computedBackground(page, '[data-testid="operator-surface"]')).toBe(
    LOUD_BACKGROUND_RGB
  )
}

/**
 * Assert a token the operator did NOT declare still resolves to the Sovrium
 * reference — the per-token half of "the default applies where nothing was
 * configured".
 */
const expectReferenceFallbackIntact = async (page: Page): Promise<void> => {
  const raised = await resolvedToken(page, '--card')
  expect(raised).not.toBe('')
  expect(raised).not.toBe(LOUD_BACKGROUND_HEX)
}

/**
 * The reference surface colour in each scheme, as `--background` resolves.
 *
 * shadcn's `--background` is declared by the default
 * theme layer once under `:root` and once under the dark selector,
 * with the pinned registry snapshot's values. A custom property's computed
 * value is its SUBSTITUTED text, so these are the snapshot's two `background`
 * values themselves — read from the generated contract rather than copied, so
 * a registry re-pin moves them without this file going stale.
 *
 * Both spellings are written down rather than asserting only that the value
 * CHANGED. "It is different in dark" is satisfied by a build that flipped
 * `--background` to anything at all, including a broken token resolving to an empty
 * string or to the wrong end of the ramp. The pair is the claim: a reader who
 * asks for dark gets the dark surface, and a reader who asks for nothing gets
 * the light one.
 */
const REFERENCE_BG_LIGHT = DEFAULT_SHADCN_LIGHT_VALUES.background
const REFERENCE_BG_DARK = DEFAULT_SHADCN_DARK_VALUES.background

/**
 * One operational surface from each family the console builds differently.
 *
 * The four are not four samples of one page. A records grid mounts a lazy
 * island over a synthesized table surface; `/_admin/changelog` is a ledger
 * family with its own list surface, present on every app; `/_admin/api` is a developer reference
 * page built from authored prose rather than from a binding; and `/_admin` is the shell's own root
 * overview. The scheme reaches a document through its `<head>`, and a family whose head is
 * assembled on a different path is a family that can lose it on its own.
 *
 * `/design-system` is deliberately absent: it carries a `theme-toggle`, so it emits the script by
 * itself and can prove nothing about what the console declares.
 */
const SCHEME_SURFACES = [
  { family: 'the records grid', path: '/_admin/records/contacts' },
  { family: 'a ledger surface', path: '/_admin/changelog' },
  { family: 'a developer surface', path: '/_admin/api' },
  { family: 'the console root', path: '/_admin' },
] as const

/** The key the no-FOUC script reads, and the toggle writes, in a reader's browser. */
const SCHEME_STORAGE_KEY = 'theme'

/** What the reader's browser has recorded, if anything. */
const storedScheme = (page: Page): Promise<string | null> =>
  page.evaluate((key: string) => window.localStorage.getItem(key), SCHEME_STORAGE_KEY)

/**
 * Choose a scheme the way a reader does: in the operator's account menu, where
 * the scheme lives, as three radio items (Light, Dark, System). The header carries no
 * scheme control.
 */
const chooseScheme = async (page: Page, name: 'Light' | 'Dark' | 'System'): Promise<void> => {
  await page
    .getByTestId('operator-menu')
    .and(page.getByRole('button'))
    .or(page.getByTestId('operator-menu').getByRole('button'))
    .first()
    .click()
  const choice = page.getByRole('menuitemradio', { name, exact: true })
  await expect(choice).toBeVisible()
  await choice.click()
}

/** Store a scheme choice — or clear it — and reload so the head script re-runs. */
const reloadWithStoredScheme = async (
  page: Page,
  stored: 'dark' | 'light' | null
): Promise<void> => {
  await page.evaluate(
    (input: { readonly key: string; readonly value: string | null }) => {
      if (input.value === null) window.localStorage.removeItem(input.key)
      else window.localStorage.setItem(input.key, input.value)
    },
    { key: SCHEME_STORAGE_KEY, value: stored }
  )
  await page.reload()
}

test.describe('US-ADMIN-DASHBOARD-CONSOLE-DESIGN-CASCADE: the operator design paints the console chrome', () => {
  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-001: should paint the console shell with the operator colour tokens',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a loud design across four families
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-shell'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: The operator's own page renders in it (the positive control)
      await expectOperatorPageDesigned(page)

      // WHEN: The admin opens the console shell
      await page.goto('/_admin')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The console resolves the operator's role tokens.
      //
      // the operator's `design` cascades into the console, and `COLOR_TO_SV_TOKEN` is
      // the mechanism. The operator's spacing step and density ladder are deliberately
      // NOT read here: `-013` asserts the size families.
      expect(await resolvedToken(page, '--background')).toBe(LOUD_BACKGROUND_HEX)
      expect(await resolvedToken(page, '--foreground')).toBe(LOUD_FOREGROUND_HEX)
      expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)

      // AND: The chrome is genuinely PAINTED in them, not merely holding the
      // token. `computedShellBackground` reads the shell root — the element
      // carrying `bg-background text-foreground` — which is the strongest
      // available reading of "the console wears this".
      expect(await computedShellBackground(page)).toBe(LOUD_BACKGROUND_RGB)
      expect(await computedColor(page, 'main')).toBe(LOUD_FOREGROUND_RGB)

      // AND: A token the operator never declared still resolves to Sovrium's
      // reference — the fallback is per TOKEN, not per key.
      await expectReferenceFallbackIntact(page)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-002: should paint the console login page with the operator design, before any session exists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same loud app — and NO session
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-login'), {
        adminBootstrap: ADMIN,
      })

      // WHEN: The public sign-in card is loaded anonymously.
      //
      // A separate surface family from the shell: `/login` is one of the
      // mount's `publicPaths`, reached with no session and rendered from an
      // authored preset page rather than a synthesized surface. A fix that
      // threaded the cascade through the surface builder alone would leave
      // this page — the FIRST Sovrium surface an operator ever sees — on the
      // stock palette.
      await page.goto('/_admin/login')
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

      // THEN: It carries the operator's design too
      expect(await resolvedToken(page, '--background')).toBe(LOUD_BACKGROUND_HEX)
      expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)

      // AND: The undeclared token still falls back to the reference
      await expectReferenceFallbackIntact(page)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-003: should paint an inner Data surface with the operator design',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The same loud app, with an admin signed in
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-data'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: An inner Data surface is opened.
      //
      // The third surface family, and the one every console page shares with
      // none of the others: `/_admin/records` resolves through a synthesized
      // surface app rather than an authored preset page. The shell, the login
      // card and this page are three distinct construction paths, which is why
      // the cascade is read back on all three rather than once.
      await page.goto('/_admin/records')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: It resolves and paints the operator's design
      expect(await resolvedToken(page, '--foreground')).toBe(LOUD_FOREGROUND_HEX)
      expect(await computedColor(page, 'main')).toBe(LOUD_FOREGROUND_RGB)

      // AND: The undeclared token still falls back to the reference
      await expectReferenceFallbackIntact(page)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-004: should apply the operator component classes to a console button WITHOUT letting them remove the accessibility floor',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose `design.components` restyles every engine button
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-floor'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: A console page drawing engine buttons is opened
      await page.goto('/_admin/gdpr')
      await expect(page.getByRole('main')).toBeVisible()
      // Addressed by the config's own stable id. `locator('button').first()`
      // resolves the shell's command-palette TRIGGER — a hand-written island
      // button, not an engine `button` instance, so `design.components.button`
      // legitimately never reaches it and the assertion would read the wrong
      // element.
      const button = page.locator('#gdpr-export-btn')
      await expect(button).toBeVisible()

      // THEN: The operator's class reached the console's own button.
      //
      // Read off the DOM rather than the stylesheet: a class assertion over
      // compiled CSS would pass on any class already in the build-time
      // candidate corpus, whether or not the renderer ever emitted it.
      await expect(button).toHaveClass(new RegExp(`(^|\\s)${OPERATOR_BUTTON_CLASS}(\\s|$)`))

      // AND: THE OPERATOR CANNOT DEGRADE IT. `componentFloorFor('button')`
      // replays the recipe's own focus block AFTER the operator's classes, so
      // the keyboard affordance survives any class list an operator writes.
      // Everything can be overridden; the floor cannot be removed.
      await expect(button).toHaveClass(
        new RegExp(`(^|\\s)${BUTTON_FLOOR_CLASS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`)
      )
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-005: should render the console in the Sovrium reference design when the operator declares none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring NO `design` at all
      await startServerWithSchema(buildUndesignedApp('console-cascade-reference'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The console shell is opened
      await page.goto('/_admin')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: Every role token resolves to something that is NOT the loud
      // value — the reference default, which is never removable.
      //
      // THIS IS THE CONTROL FOR THE WHOLE FILE. Without it, `-001` through
      // `-003` are also satisfied by a build that repainted the console
      // unconditionally, or by one where every token collapsed onto one value.
      for (const token of ['--background', '--foreground', '--primary', '--card']) {
        const value = await resolvedToken(page, token)
        expect(value).not.toBe('')
        expect(value).not.toBe(LOUD_BACKGROUND_HEX)
        expect(value).not.toBe(LOUD_FOREGROUND_HEX)
        expect(value).not.toBe(LOUD_PRIMARY_HEX)
      }

      // AND: The density ladder is the platform's, not an operator's
      expect(await resolvedToken(page, '--sv-density-row-y')).not.toBe(LOUD_DENSITY_ROW_Y)

      // AND: The console is still painted rather than unstyled — an empty
      // cascade would satisfy every `not.toBe` above.
      expect(await computedShellBackground(page)).not.toBe('rgba(0, 0, 0, 0)')
    }
  )

  /**
   * THE HALF THAT IS NOT ABOUT COLOUR.
   *
   * `-001` .. `-005` read the cascade in one direction: the operator's `design`
   * REACHES the console, and the reference applies where they configured
   * nothing. What none of them says is where the cascade STOPS: the `design` key
   * cascades, which is not "the operator lays the console out".
   *
   * The console's chrome bar is 48px including its hairline (the `console-shell`
   * block's `h-12` header, shadcn's dashboard-01 height) and its gutters are 16px, and
   * both numbers are the console's own: an operator declaring `spacing.gutter: 3.5rem`
   * is describing THEIR surfaces. If that step reached the chrome, a 56px gutter would
   * take 112px off the width of every grid in an operator console the operator does not
   * own, on an instance they configured for their own app — and it would look like a
   * Sovrium layout bug rather than like their config.
   *
   * ─── WHAT MAKES THIS NON-VACUOUS ───────────────────────────────────────────
   *
   * "The bar is 48px" is satisfied by a build where the cascade reached nothing
   * at all, which is precisely the bug `-001` exists to catch. So the geometry
   * is read in the SAME DOCUMENT as a loud token. That token is the operator's primary
   * colour: resolving to the loud value proves the operator's design got here, and the
   * bar measuring 48px beside it then says something. Either reading alone says
   * nothing.
   *
   * The fixture shape is `system-config-mount`'s: the console renders the same
   * regardless of the operator's config, so the loud app and the undeclared one
   * are measured against one constant rather than against each other.
   */
  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-006: should keep the console chrome geometry — a 48px bar, a 16px bar gutter and the 16/24px body gutter — whatever spacing step the operator declares',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The loud app, whose `spacing.gutter` is 3.5rem — a step no
      // Sovrium default is near, so a chrome that adopted it says so loudly
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-chrome'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The console shell is opened
      await page.goto('/_admin/users')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The operator's design DID reach this document — its primary
      // colour resolves here. This is the positive control, and without it
      // every number below is satisfied by a cascade that never ran.
      expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)

      // AND: The chrome's own geometry is unmoved by it.
      const chrome = await readChromeGeometry(page)
      expect(chrome?.barHeight).toBe(48)
      expect(chrome?.barInsetRight).toBe(16)
      expect(chrome?.bodyInsetLeft).toBe(consoleBodyGutter(page))

      // AND: the operator's own surface is where their gutter DOES apply. The
      // cascade is not being denied, it is being scoped — and a spec that only
      // asserted the console would read as "the gutter went nowhere".
      await expect(page.getByRole('main')).toBeVisible()
      await expectOperatorPageDesigned(page)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-007: should agree on the resolved tokens across the operator page and the console, whatever their stylesheet URLs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The loud app, with an admin signed in
      await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-tokens'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator's page and the console are each loaded
      await page.goto('/')
      const operatorPrimary = await resolvedToken(page, '--primary')

      await page.goto('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
      const consolePrimary = await resolvedToken(page, '--primary')

      // THEN: They agree on the TOKEN.
      //
      // Deliberately NOT an assertion about the two hrefs. Whether the console
      // and the operator link the same stylesheet URL is an implementation
      // detail of the compile-identity split — the console's sheet still
      // differs by its own pages, its zone map and the scoped design-system
      // layer. If one stylesheet ever served both, the claim this spec makes would be
      // untouched, and a URL assertion would go red for no user-visible reason.
      expect(operatorPrimary).toBe(LOUD_PRIMARY_HEX)
      expect(consolePrimary).toBe(LOUD_PRIMARY_HEX)

      // AND: The stale-hash guarantee holds. Resolving apps BY HASH makes "no app
      // matches" a natural 404, which would leave every visitor holding HTML from a
      // previous deploy staring at an unstyled page.
      const stale = await page.request.get('/assets/output-deadbeef.css')
      expect(stale.status()).toBe(200)
      expect((await stale.text()).length).toBeGreaterThan(0)
    }
  )

  /**
   * THE OTHER HALF OF "THE CONSOLE IS MOUNTED IN SOMEONE ELSE'S APP".
   *
   * `-001` .. `-007` read one direction: what the operator declares reaches the
   * console. `-008` .. `-010` read what happens when the operator declares
   * NOTHING about the scheme, which is the common case.
   *
   * The engine treats an unset `design.colorScheme` as `system` for every app, and
   * emits the script on every page. The console needs no mount default of its own: it
   * inherits the engine default like any app, under whatever the host declares. A host
   * designed for light only declares `design.colorScheme: light`, and the console
   * mounted in it follows. These three read that back as behaviour: the reader's choice
   * is honoured, whatever app the console is mounted in.
   */
  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-008: should reach the dark surface on every operational console family, on a host declaring no colour scheme',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A host declaring no design at all — so no `colorScheme`, and no
      // `theme-toggle` on any of its pages
      await startServerWithSchema(buildUndesignedApp('console-scheme-families'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const surface of SCHEME_SURFACES) {
        // WHEN: The operator opens a surface with nothing stored
        await page.goto(surface.path)
        await expect(page.getByRole('main')).toBeVisible()

        // THEN: It is the light reference surface.
        //
        // THIS READING IS THE CONTROL, and it is why the pair is asserted
        // rather than a flip. A console stuck in dark would satisfy "dark is
        // reachable" on every family while being just as broken as the one
        // stuck in light that this spec exists for.
        expect(await resolvedToken(page, '--background'), `${surface.family} unscheduled`).toBe(
          REFERENCE_BG_LIGHT
        )

        // WHEN: The reader has asked for dark
        await reloadWithStoredScheme(page, 'dark')
        await expect(page.getByRole('main')).toBeVisible()

        // THEN: The surface is dark — read on the RESOLVED TOKEN, which is what
        // every utility on the page paints from. The `dark` class landing on
        // `<html>` is asserted beside it rather than instead of it: the class is
        // the mechanism, and a class applied over a token layer that never
        // declared a dark block would leave the console light under a correct-
        // looking readback.
        expect(await resolvedToken(page, '--background'), `${surface.family} stored dark`).toBe(
          REFERENCE_BG_DARK
        )
        await expect(page.locator('html'), `${surface.family} dark class`).toHaveClass(/dark/)

        // AND: clear it again, so the next family starts from the same place
        // this one did rather than inheriting its answer.
        await reloadWithStoredScheme(page, null)
      }
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-009: should follow the operator system preference when nothing is stored, and let a stored choice override it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The same scheme-less host, and an operator whose OS is dark
      await startServerWithSchema(buildUndesignedApp('console-scheme-preference'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.emulateMedia({ colorScheme: 'dark' })

      // WHEN: An operational surface is opened with nothing stored
      await page.goto('/_admin/records/contacts')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The console is dark without anyone having chosen anything.
      //
      // `'system'` is the half of the declaration that costs the reader
      // nothing: an operator who has set their machine to dark and never
      // visited this console before still gets a dark console the first time.
      expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_DARK)

      // WHEN: The same reader has a stored light preference
      await reloadWithStoredScheme(page, 'light')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The stored choice wins over the OS, which is still dark.
      //
      // Asserted in THIS direction — stored light against a dark OS — for the
      // anti-vacuity reason. Stored dark against a dark OS agrees with the
      // system preference, so it passes on a build that ignores storage
      // entirely. Only a disagreement says which of the two was read.
      expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_LIGHT)
      await expect(page.locator('html')).not.toHaveClass(/dark/)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-010: should settle the scheme in the head, ahead of the stylesheet — as the host page, declaring none, does too',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The scheme-less host, with the reader having chosen dark
      await startServerWithSchema(buildUndesignedApp('console-scheme-no-flash'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await reloadWithStoredScheme(page, 'dark')

      // WHEN: An operational surface is requested fresh
      const response = await page.goto('/_admin/records/contacts')
      const html = (await response?.text()) ?? ''

      // THEN: The scheme script is in the head, BEFORE the stylesheet link.
      //
      // Position rather than timing: a flash is what a reader sees when the
      // stylesheet paints the light surface and a later script repaints it
      // dark, and the ordering in the served document is the thing that
      // decides it. A visual timing assertion would measure the runner's
      // machine.
      const scriptIndex = html.search(
        /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
      )
      const stylesheetIndex = html.search(/<link[^>]+href="\/assets\/output[^"]*\.css"/i)
      const headEnd = html.indexOf('</head>')
      expect(scriptIndex, 'no scheme script in the console document').toBeGreaterThan(-1)
      expect(stylesheetIndex, 'no compiled stylesheet in the console document').toBeGreaterThan(-1)
      expect(scriptIndex).toBeLessThan(stylesheetIndex)
      expect(scriptIndex).toBeLessThan(headEnd)

      // AND: the scheme it settled on is the reader's
      await expect(page.locator('html')).toHaveClass(/dark/)

      // AND — THE CONSOLE IS NO SPECIAL CASE.
      //
      // The host's own page is served by the same renderer from the same head
      // builder, and it declares neither a `colorScheme` nor a `theme-toggle`.
      // An unset scheme is `system` for every app, so it carries the same
      // script in the same place: the console inherits the engine default
      // rather than carrying a mount default of its own.
      const hostResponse = await page.goto('/')
      const hostHtml = (await hostResponse?.text()) ?? ''
      expect(hostHtml.length, 'the host page served nothing to look at').toBeGreaterThan(0)
      const hostScriptIndex = hostHtml.search(
        /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
      )
      expect(hostScriptIndex, 'the host page carries no scheme script').toBeGreaterThan(-1)
      expect(hostScriptIndex).toBeLessThan(hostHtml.indexOf('</head>'))
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-011: the console scheme choice in the account menu repaints the console, records the reader’s choice, and the choice survives a full page load',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the scheme-less host again — no `design`, so no `colorScheme`,
      // and its own single page carries no `theme-toggle`.
      //
      // ─── WHAT THIS ADDS TO `-008` .. `-010` ────────────────────────────────
      //
      // Those three read the scheme back from STORAGE: they write
      // `localStorage.theme` themselves and reload. That is the right way to
      // test the head script, and it says nothing at all about whether a reader
      // has any way to write that key. The console's control is the
      // account menu's Light / Dark / System radios, on every route,
      // and this is the gesture end to end: choose, the console repaints, the
      // choice is recorded, and it is still there after a full document load.
      //
      // The FULL LOAD is the half that matters and the reason this is not an
      // SPA navigation. The console swaps `#admin-surface-content` in place, so
      // an in-app nav never re-runs the no-FOUC head script — the one thing the
      // stored preference has to survive. A spec that navigated by clicking a
      // sidebar row would be green on a console that comes back light on every
      // refresh.
      await startServerWithSchema(buildUndesignedApp('console-scheme-toggle'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The OS is pinned LIGHT for the whole test, so the dark reading below can
      // only have come from the gesture. Left unpinned, a runner whose media
      // defaults to dark would give the same answer with the toggle removed.
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/_admin/users')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN (control): the console starts light, with nothing recorded.
      expect(await resolvedToken(page, '--background'), 'the console did not start light').toBe(
        REFERENCE_BG_LIGHT
      )
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      expect(await storedScheme(page), 'something was recorded before the reader chose').toBeNull()
      const lightShell = await computedShellBackground(page)
      expect(lightShell, 'the console shell is not painted at all').not.toBe('rgba(0, 0, 0, 0)')

      // WHEN: the reader chooses Dark where the chrome offers it — the account
      // menu, the header carrying no scheme control of its own
      await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)
      await chooseScheme(page, 'Dark')

      // THEN: the console is dark — read on the RESOLVED TOKEN, which is what
      // every utility paints from, and on a GENUINELY PAINTED element beside it.
      //
      // Never on `body`: measured `rgba(0, 0, 0, 0)` in BOTH schemes, because
      // the console puts no background utility there and the ground is painted
      // by the shell root. An assertion on `body` passes whatever the toggle
      // does.
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await resolvedToken(page, '--background'), 'the token did not reach dark').toBe(
        REFERENCE_BG_DARK
      )
      const darkShell = await computedShellBackground(page)
      expect(darkShell, 'the shell did not repaint').not.toBe(lightShell)

      // AND: the choice is RECORDED, under the key the head script reads.
      expect(await storedScheme(page), 'the reader\u2019s choice was not recorded').toBe('dark')

      // WHEN: the reader opens another console surface as a FULL document
      await page.goto('/_admin/changelog')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: it comes up dark, without the reader choosing again. This is the
      // whole point of the choice writing to storage rather than to the
      // document: the console remembers.
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await resolvedToken(page, '--background'), 'the choice did not survive a load').toBe(
        REFERENCE_BG_DARK
      )
      expect(await computedShellBackground(page)).toBe(darkShell)

      // WHEN: the reader changes their mind
      await chooseScheme(page, 'Light')

      // THEN: it goes back, and the reversal is recorded too. Asserted as a PAIR
      // rather than as a one-way flip: a control that only ever adds `dark` is a
      // control the reader cannot undo, and every assertion above is satisfied
      // by one.
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_LIGHT)
      expect(await computedShellBackground(page)).toBe(lightShell)
      expect(await storedScheme(page)).toBe('light')

      // AND: the reversal survives a load in its turn.
      await page.goto('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
      expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_LIGHT)
    }
  )

  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-012: a root-relative font stylesheet in design.typeScale.families is linked at its own address on console pages, and loads there',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An operator app self-hosting its body face through a stylesheet
      // in its public folder, named root-relative as the app's own pages use it.
      // Spawned for this one boot: the public folder is read from the
      // environment when the server starts.
      const publicDir = await mkdtemp(join(tmpdir(), 'sovrium-console-font-'))
      await mkdir(join(publicDir, 'fonts'), { recursive: true })
      await writeFile(join(publicDir, 'fonts', 'sheet.css'), OPERATOR_FONT_SHEET, 'utf-8')
      try {
        await startServerWithSchema(buildSelfHostedFontApp('console-cascade-font-url'), {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          env: { SOVRIUM_PUBLIC_DIR: publicDir },
        })
        const refusedStyles: string[] = []
        page.on('console', (message) => {
          if (/Refused to apply style/i.test(message.text())) refusedStyles.push(message.text())
        })

        // AND: The app's own page links the sheet at the address the config
        // names (the positive control: the font url reaches a head at all)
        await page.goto('/')
        await expect(
          page.locator(`head link[rel="stylesheet"][href="${OPERATOR_FONT_URL}"]`)
        ).toHaveCount(1)

        // WHEN: The console's sign-in page is opened, and the sheet requested
        const sheetResponse = page.waitForResponse(
          (response) => new URL(response.url()).pathname === OPERATOR_FONT_URL
        )
        await page.goto('/_admin/login')
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

        // THEN: Its head links the same root address, never one moved under the
        // console's base, where nothing is served
        await expect(
          page.locator(`head link[rel="stylesheet"][href="${OPERATOR_FONT_URL}"]`)
        ).toHaveCount(1)
        await expect(page.locator(`head link[href="/_admin${OPERATOR_FONT_URL}"]`)).toHaveCount(0)

        // AND: The sheet answers 200 as CSS, and the browser applies it
        const loaded = await sheetResponse
        expect(loaded.status()).toBe(200)
        expect(loaded.headers()['content-type']).toContain('text/css')
        expect(refusedStyles).toEqual([])

        // AND: The page's own reference to the console root, which the same
        // walk moves, still lands on the console's base: only the font address
        // is left where the config put it
        await expect(page.locator('[data-admin-base-path="/_admin"]').first()).toBeAttached()
      } finally {
        await rm(publicDir, { recursive: true, force: true })
      }
    }
  )

  /**
   * THE HOST'S SIZES REACH THE CONSOLE (DEC-1689).
   *
   * The console declares no scale of its own: the host's sizes reach it as its colours
   * and fonts do, so a compact or roomy app draws a compact or roomy console. Each
   * presence below is read in the same document as the host's primary colour, and on a
   * control the console draws, so a build that only re-pointed the tokens on the host's
   * own pages cannot satisfy it.
   */
  test(
    "ADMIN-CONSOLE-DESIGN-CASCADE-013: should carry the operator's spacing, density, type-scale steps and component size classes into the console as it carries their colours and fonts",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A host drawing its own surfaces small: an 11px body step, a
      // 13px row padding, a 3.5rem gutter, and every engine button given a
      // 24px height, a 4px inline padding and an extra-small label
      await startServerWithSchema(buildSmallScaleHostApp('console-cascade-sizes'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens a console page drawing an engine button
      await page.goto('/_admin/gdpr')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The host's colour and font reach the console (the positive controls)
      expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
      expect(await resolvedToken(page, '--font-body')).toContain('Acme Sans')

      // AND: So do the host's size families, with the values the host declared
      expect(await resolvedToken(page, '--spacing-gutter')).toBe(LOUD_GUTTER)
      expect(await resolvedToken(page, '--sv-density-row-y')).toBe(LOUD_DENSITY_ROW_Y)
      expect(await resolvedToken(page, '--text-body')).toBe(OPERATOR_BODY_STEP)

      // AND: The console's button carries the host's classes, sizes included,
      // and is drawn at the host's 24px, as on the host's own pages
      const button = consoleExportButton(page)
      await expect(button).toHaveClass(new RegExp(`(^|\\s)${OPERATOR_BUTTON_CLASS}(\\s|$)`))
      for (const sizeClass of OPERATOR_BUTTON_SIZE_CLASSES) {
        await expect(button).toHaveClass(new RegExp(`(^|\\s)${sizeClass}(\\s|$)`))
      }
      expect((await sizeOf(button)).height).toBe(24)
    }
  )

  test(
    "ADMIN-CONSOLE-DESIGN-CASCADE-014: should draw the console at the engine's default scale on a host declaring no design — a button 32px high with its label at the engine's small text size",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A host declaring no design at all
      await startServerWithSchema(buildUndesignedApp('console-default-scale'), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: The size the engine's `text-sm` measures on the host's own page
      await page.goto('/')
      await expect(page.getByTestId('operator-surface')).toBeVisible()
      const hostSmallText = await engineTextSize(page, '--text-sm')

      // WHEN: The admin opens a console page drawing an engine button
      await page.goto('/_admin/gdpr')
      await expect(page.getByRole('main')).toBeVisible()

      // THEN: The button is shadcn's default button as the engine draws it for
      // any app: 32px high, its label at the `text-sm` of the host's own pages
      expect(await sizeOf(consoleExportButton(page))).toEqual({
        height: 32,
        fontSize: hostSmallText,
      })
    }
  )

  test(
    "ADMIN-CONSOLE-DESIGN-CASCADE-015: should draw the console at a host's roomy or compact scale when the host's density sizes its controls",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      for (const [step, controlH, body, expected] of [
        ['roomy', '44px', '1rem', { height: 44, fontSize: '16px' }],
        ['compact', '30px', '0.8125rem', { height: 30, fontSize: '13px' }],
      ] as const) {
        // GIVEN: A host whose density sizes its controls (`controls: scaled`),
        // at its roomy or its compact step, with a body type step of its own
        await startServerWithSchema(
          buildScaledHostApp(`console-scaled-${step}`, step, controlH, body),
          {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: The admin opens a console page drawing an engine button
        await page.goto('/_admin/gdpr')
        await expect(page.getByRole('main')).toBeVisible()

        // THEN: The button is drawn at the host's control height, its label at
        // the host's body step, as on the host's own pages
        expect(await sizeOf(consoleExportButton(page)), step).toEqual(expected)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TESTS (@regression) — SPLIT, and the split is the point.
  //
  // The first covers the cascade end to end from the LOUD app plus the
  // stale-hash guarantee. The reference control (`-005`) needs an app with no
  // `design` at all — a SECOND server — and folding a second boot into that
  // test is what makes a regression slow, so it gets its own sibling instead.
  // Regression coverage is collective across a file's `@regression` tests, so
  // the two together cover every implemented `@spec` id without either paying
  // for the other's fixture.
  // ==========================================================================
  test(
    'ADMIN-CONSOLE-DESIGN-CASCADE-REGRESSION: an operator design paints the whole console without removing its accessibility floor',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      test.setTimeout(150_000)

      await test.step('Setup: boot a loudly-designed app and sign in', async () => {
        await startServerWithSchema(buildLoudlyDesignedApp('console-cascade-regression'), {
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-001: the shell wears the operator colours', async () => {
        await expectOperatorPageDesigned(page)
        await page.goto('/_admin')
        await expect(page.getByRole('main')).toBeVisible()
        expect(await resolvedToken(page, '--background')).toBe(LOUD_BACKGROUND_HEX)
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
        expect(await computedShellBackground(page)).toBe(LOUD_BACKGROUND_RGB)
        await expectReferenceFallbackIntact(page)
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-002: the anonymous login card wears it too', async () => {
        await page.goto('/_admin/login')
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-003: an inner Data surface wears it too', async () => {
        await page.goto('/_admin/records')
        await expect(page.getByRole('main')).toBeVisible()
        expect(await computedColor(page, 'main')).toBe(LOUD_FOREGROUND_RGB)
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-004: the operator button class lands and the focus floor survives', async () => {
        await page.goto('/_admin/gdpr')
        await expect(page.getByRole('main')).toBeVisible()
        const button = page.locator('#gdpr-export-btn')
        await expect(button).toHaveClass(new RegExp(`(^|\\s)${OPERATOR_BUTTON_CLASS}(\\s|$)`))
        await expect(button).toHaveClass(/focus-visible:ring-3/)
      })

      await test.step("ADMIN-CONSOLE-DESIGN-CASCADE-006: the chrome geometry is the console's own — 48px bar, 16px bar gutter, 16/24px body gutter — in the same document where the loud primary resolves", async () => {
        await page.goto('/_admin/users')
        await expect(page.getByRole('main')).toBeVisible()
        // Positive control first: the cascade reached this document.
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
        const chrome = await readChromeGeometry(page)
        expect(chrome?.barHeight).toBe(48)
        expect(chrome?.barInsetRight).toBe(16)
        expect(chrome?.bodyInsetLeft).toBe(consoleBodyGutter(page))
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-007: tokens agree with the operator page, and a stale hash still serves CSS', async () => {
        await page.goto('/')
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
        const stale = await page.request.get('/assets/output-deadbeef.css')
        expect(stale.status()).toBe(200)
      })

      // ── Story: ADMIN-CONSOLE-DESIGN-CASCADE-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-REGRESSION-2: an app declaring no design still gets the Sovrium reference console, painted — Setup: boot an app declaring NO design at all and sign in', async () => {
          await startServerWithSchema(buildUndesignedApp('console-cascade-regression-2'), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-005: the reference default paints the console, and it is not the loud one', async () => {
          await page.goto('/_admin')
          await expect(page.getByRole('main')).toBeVisible()

          // THE CONTROL FOR THE WHOLE FILE. Without it the loud regression above
          // is also satisfied by a build that repainted the console
          // unconditionally, or by one where every token collapsed onto one value.
          for (const token of ['--background', '--foreground', '--primary', '--card']) {
            const value = await resolvedToken(page, token)
            expect(value).not.toBe('')
            expect(value).not.toBe(LOUD_BACKGROUND_HEX)
            expect(value).not.toBe(LOUD_FOREGROUND_HEX)
            expect(value).not.toBe(LOUD_PRIMARY_HEX)
          }
          expect(await resolvedToken(page, '--sv-density-row-y')).not.toBe(LOUD_DENSITY_ROW_Y)

          // Painted rather than unstyled — an empty cascade would satisfy every
          // `not.toBe` above.
          expect(await computedShellBackground(page)).not.toBe('rgba(0, 0, 0, 0)')
        })

        await test.step("ADMIN-CONSOLE-DESIGN-CASCADE-014: on a host declaring no design the console's button is the engine default, 32px high at the host's small text size", async () => {
          await page.goto('/')
          await expect(page.getByTestId('operator-surface')).toBeVisible()
          const hostSmallText = await engineTextSize(page, '--text-sm')
          await page.goto('/_admin/gdpr')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await sizeOf(consoleExportButton(page))).toEqual({
            height: 32,
            fontSize: hostSmallText,
          })
        })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-010: the scheme is settled in the head before the stylesheet, as it is on the host page, which declares none', async () => {
          const response = await page.goto('/_admin/records/contacts')
          const html = (await response?.text()) ?? ''
          const scriptIndex = html.search(
            /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
          )
          const stylesheetIndex = html.search(/<link[^>]+href="\/assets\/output[^"]*\.css"/i)
          expect(scriptIndex).toBeGreaterThan(-1)
          expect(stylesheetIndex).toBeGreaterThan(-1)
          expect(scriptIndex).toBeLessThan(stylesheetIndex)
          expect(scriptIndex).toBeLessThan(html.indexOf('</head>'))

          // The console is no special case: the host, declaring no scheme,
          // carries the same script.
          const hostHtml = (await (await page.goto('/'))?.text()) ?? ''
          expect(
            hostHtml.search(/<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i)
          ).toBeGreaterThan(-1)
        })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-008: a stored dark choice reaches every operational console family, on this scheme-less host', async () => {
          for (const surface of SCHEME_SURFACES) {
            await page.goto(surface.path)
            await expect(page.getByRole('main')).toBeVisible()
            expect(await resolvedToken(page, '--background'), `${surface.family} unscheduled`).toBe(
              REFERENCE_BG_LIGHT
            )

            await reloadWithStoredScheme(page, 'dark')
            await expect(page.getByRole('main')).toBeVisible()
            expect(await resolvedToken(page, '--background'), `${surface.family} stored dark`).toBe(
              REFERENCE_BG_DARK
            )
            await reloadWithStoredScheme(page, null)
          }
        })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-011: the account menu\u2019s scheme choice repaints the console, records the choice, and it survives a full load', async () => {
          await page.emulateMedia({ colorScheme: 'light' })
          await page.goto('/_admin/users')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_LIGHT)
          const lightShell = await computedShellBackground(page)
          expect(lightShell).not.toBe('rgba(0, 0, 0, 0)')

          await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)
          await chooseScheme(page, 'Dark')
          await expect(page.locator('html')).toHaveClass(/dark/)
          expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_DARK)
          expect(await computedShellBackground(page)).not.toBe(lightShell)
          expect(await storedScheme(page)).toBe('dark')

          // A FULL document load, not an SPA nav: the head script is the thing
          // the stored choice has to survive, and an in-app swap never re-runs it.
          await page.goto('/_admin/changelog')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_DARK)

          // Hand the next step the console it expects.
          await reloadWithStoredScheme(page, null)
        })

        await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-009: the OS preference is followed with nothing stored, and a stored choice overrides it', async () => {
          await page.emulateMedia({ colorScheme: 'dark' })
          await page.goto('/_admin/records/contacts')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_DARK)

          // Stored LIGHT against a DARK os — the only direction in which the two
          // disagree, and so the only one that says which was read.
          await reloadWithStoredScheme(page, 'light')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await resolvedToken(page, '--background')).toBe(REFERENCE_BG_LIGHT)

          await reloadWithStoredScheme(page, null)
          await page.emulateMedia({ colorScheme: 'light' })
        })
      }

      await test.step("ADMIN-CONSOLE-DESIGN-CASCADE-013: a small-scale host's spacing, density, type step and button size classes reach the console beside its colour and font", async () => {
        await startServerWithSchema(buildSmallScaleHostApp('console-cascade-sizes-regression'), {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/gdpr')
        await expect(page.getByRole('main')).toBeVisible()
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
        expect(await resolvedToken(page, '--font-body')).toContain('Acme Sans')
        expect(await resolvedToken(page, '--spacing-gutter')).toBe(LOUD_GUTTER)
        expect(await resolvedToken(page, '--sv-density-row-y')).toBe(LOUD_DENSITY_ROW_Y)
        expect(await resolvedToken(page, '--text-body')).toBe(OPERATOR_BODY_STEP)
        const button = consoleExportButton(page)
        await expect(button).toHaveClass(new RegExp(`(^|\\s)${OPERATOR_BUTTON_CLASS}(\\s|$)`))
        for (const sizeClass of OPERATOR_BUTTON_SIZE_CLASSES) {
          await expect(button).toHaveClass(new RegExp(`(^|\\s)${sizeClass}(\\s|$)`))
        }
        expect((await sizeOf(button)).height).toBe(24)
      })

      await test.step("ADMIN-CONSOLE-DESIGN-CASCADE-015: a host's roomy or compact density sizes the console's button, its label at the host's body step", async () => {
        for (const [step, controlH, body, expected] of [
          ['roomy', '44px', '1rem', { height: 44, fontSize: '16px' }],
          ['compact', '30px', '0.8125rem', { height: 30, fontSize: '13px' }],
        ] as const) {
          await startServerWithSchema(
            buildScaledHostApp(`console-scaled-${step}-regression`, step, controlH, body),
            { freshDatabase: true, adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/gdpr')
          await expect(page.getByRole('main')).toBeVisible()
          expect(await sizeOf(consoleExportButton(page)), step).toEqual(expected)
        }
      })

      await test.step('ADMIN-CONSOLE-DESIGN-CASCADE-012: a root-relative font stylesheet in design.typeScale.families is linked at its own address on console pages, and loads there', async () => {
        // Spawned for this one boot: the public folder is read from the
        // environment when the server starts.
        const publicDir = await mkdtemp(join(tmpdir(), 'sovrium-console-font-'))
        await mkdir(join(publicDir, 'fonts'), { recursive: true })
        await writeFile(join(publicDir, 'fonts', 'sheet.css'), OPERATOR_FONT_SHEET, 'utf-8')
        try {
          await startServerWithSchema(
            buildSelfHostedFontApp('console-cascade-font-url-regression'),
            {
              mode: 'spawn',
              freshDatabase: true,
              adminBootstrap: ADMIN,
              env: { SOVRIUM_PUBLIC_DIR: publicDir },
            }
          )
          await page.goto('/')
          await expect(
            page.locator(`head link[rel="stylesheet"][href="${OPERATOR_FONT_URL}"]`)
          ).toHaveCount(1)

          const sheetResponse = page.waitForResponse(
            (response) => new URL(response.url()).pathname === OPERATOR_FONT_URL
          )
          await page.goto('/_admin/login')
          await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
          await expect(
            page.locator(`head link[rel="stylesheet"][href="${OPERATOR_FONT_URL}"]`)
          ).toHaveCount(1)
          await expect(page.locator(`head link[href="/_admin${OPERATOR_FONT_URL}"]`)).toHaveCount(0)

          const loaded = await sheetResponse
          expect(loaded.status()).toBe(200)
          expect(loaded.headers()['content-type']).toContain('text/css')
          await expect(page.locator('[data-admin-base-path="/_admin"]').first()).toBeAttached()
        } finally {
          await rm(publicDir, { recursive: true, force: true })
        }
      })
    }
  )
})
