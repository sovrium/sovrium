/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { SHADCN_TOKEN_ROWS } from '../../scripts/drift/check-shadcn-token-contract'
import { uiKitReferenceApp } from './fixtures/reference-app'
import { setDarkMode } from './fixtures/theme'
import type { Page } from '@playwright/test'

// Stays on the spawned server: it boots /ui-kit several times, toggling dark mode
// and ECO_DESIGN_LAYER between boots, and in-process its light-mode token check
// reads DARK values: theme and dark-mode state carry over between in-process boots.

/**
 * Contract test — what the default theme layer is (and is NOT) load-bearing for,
 * proven by booting `/ui-kit` with the layer ON vs `ECO_DESIGN_LAYER=off`
 * (DEC-026).
 *
 * The premise of DEC-026 is that every styled island carries its own design
 * opinion via the `withVarFallback('sv-X', <LIGHT literal>)` pattern. The
 * `<LIGHT literal>` IS the default; the role-variable lookup is the override hook.
 * The default theme layer (`V1_TOKEN_LAYER` / `ROLE_TOKEN_BRIDGE`) is therefore an
 * OVERRIDE SURFACE, not a load-bearing default — for LIGHT mode.
 *
 * ## The boundary this spec pins down (DEC-026 light-only parity)
 *
 * `ECO_DESIGN_LAYER=off` DEMOTES the entire override surface — and the dark-mode
 * cascade lives ENTIRELY inside that surface. The island recipes carry only a
 * LIGHT inline literal (`TOKENS` in `src/presentation/design/css-var.ts`
 * are explicitly the LIGHT defaults); dark is implemented solely by the
 * `:where(.dark,[data-theme=dark])` arm (`V1_ROOT_DARK`) flipping the role
 * variables. Consequences, all intended:
 *
 *   - LIGHT mode: layer-off ≡ layer-on. Islands paint their inline LIGHT
 *     literals either way (the layer only re-asserts the same light values via
 *     the role variables). The default theme layer is genuinely override-only here.
 *
 *   - DARK mode under layer-off: the variables stay LIGHT, NOT the dark cascade,
 *     because the `.dark` arm that re-points them was demoted with the rest of
 *     the override surface. The recipes are
 *     shadcn/ui's own and keep its `dark:` variants verbatim, so an element may
 *     still shift under `.dark` — computed against the light variables. The
 *     contract is therefore stated on the variables: layer-off dark reads the
 *     SAME token-contract variables as layer-off light, and the elements render
 *     DIFFERENTLY from layer-on dark.
 *
 * Therefore dark theming REQUIRES the design/token layer (`ECO_DESIGN_LAYER=on`,
 * the default).
 *
 * ## How this proves the contract DETERMINISTICALLY
 *
 * A whole-viewport pixel compare would be NON-DETERMINISTIC here: the `/ui-kit` overlays cluster
 * auto-opens TWO coincident centered modals (a `dialog` + an `alert-dialog`), and those islands
 * are `React.lazy`, so their `position: fixed` portals append to `document.body` in
 * nondeterministic timing order, and two captures can freeze two different stacking orders.
 *
 * So this spec asserts via **computed-style comparison**. It boots
 * `/ui-kit` twice — once with the layer ON, once with `ECO_DESIGN_LAYER=off` —
 * and for a fixed set of representative prestyled-by-default elements (buttons
 * across every variant/size/state row + inputs across every state) reads the
 * resolved visual computed styles (`background-color`, `color`,
 * `border-*-color`, `border-radius`, `box-shadow`, `outline-color`, `font-*`)
 * via `getComputedStyle`, in both color schemes for both boots.
 *
 * This is deterministic because:
 *   - It targets STABLE inline island elements by role/DOM-order inside their
 *     `ui-kit-{cluster}` containers — never the two coincident centered modals,
 *     so the lazy-portal append-order race is structurally impossible to hit.
 *   - `getComputedStyle` returns the already-resolved cascade value, so the
 *     role-variable override-hook resolution (layer-on) vs the inline `withVarFallback`
 *     literal (layer-off) is compared at the only point that matters: the final
 *     painted value.
 *   - No screenshots, no pixel grids, no `fullPage` stitching, no portal timing.
 *
 * ## Dark-mode emulation
 *
 * Identical to `ui-kit.spec.ts` — Sovrium toggles dark mode via the `.dark`
 * class on `<html>` (set by the {@link setDarkMode} helper).
 */

/**
 * The visual computed-style properties that carry the prestyled-by-default
 * design opinion. Each goes through `withVarFallback` in the island recipes
 * (`button-default-classes.ts`, `input-default-classes.ts`, …), so each is
 * exactly what the contract claims must be layer-independent.
 */
const VISUAL_PROPS = [
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-width',
  'border-bottom-width',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'box-shadow',
  'outline-color',
  'outline-width',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'opacity',
] as const

/**
 * Clusters whose prestyled-by-default elements render INLINE (no portal) and
 * are therefore safe to read deterministically. Overlays/data clusters are
 * intentionally excluded — their portals are the source of the lazy-append
 * nondeterminism this spec is built to avoid.
 *
 * `selector` targets the bare prestyled island elements within each cluster
 * container by DOM tag. DOM order is deterministic, so an index-by-index
 * comparison is stable across boots.
 */
const INLINE_PRESTYLED_TARGETS = [
  { cluster: 'ui-kit-buttons', selector: 'button' },
  { cluster: 'ui-kit-inputs', selector: 'input' },
] as const

interface ElementStyles {
  readonly tag: string
  readonly styles: Readonly<Record<string, string>>
}

/**
 * Read the resolved visual computed styles for every prestyled-by-default inline
 * element in the catalog, grouped per cluster, for the CURRENT color mode of the
 * page. Returns a deterministic, JSON-serializable snapshot keyed by cluster.
 */
const readClusterStyles = (
  page: Page
): Promise<Readonly<Record<string, readonly ElementStyles[]>>> =>
  page.evaluate(
    ({ targets, props }) => {
      const out: Record<string, ElementStyles[]> = {}
      for (const { cluster, selector } of targets) {
        const container = document.querySelector(`[data-testid="${cluster}"]`)
        const elements = container
          ? Array.from(container.querySelectorAll<HTMLElement>(selector))
          : []
        out[cluster] = elements.map((el) => {
          const cs = window.getComputedStyle(el)
          const styles: Record<string, string> = {}
          for (const prop of props) {
            styles[prop] = cs.getPropertyValue(prop)
          }
          return { tag: el.tagName.toLowerCase(), styles }
        })
      }
      return out
    },
    { targets: INLINE_PRESTYLED_TARGETS, props: VISUAL_PROPS as readonly string[] }
  )

/**
 * One shadcn variable as the browser resolves it on the document root.
 *
 * Two readings, because each misses what the other catches: `declared` is the
 * custom property's own computed text (empty when nothing declares it), and
 * `painted` is what a probe PAINTS through `var(--name)` — a colour row through
 * `background-color`, `radius` through `border-top-left-radius`. A declared but
 * invalid value passes the first reading and fails the second, because an
 * invalid `var()` substitution computes to the property's initial value
 * (`rgba(0, 0, 0, 0)`, `0px`).
 */
interface ShadcnVariableReading {
  readonly name: string
  readonly declared: string
  readonly painted: string
}

/** The shadcn row set as the browser resolves it, for the current colour scheme. */
const readShadcnVariables = (page: Page): Promise<readonly ShadcnVariableReading[]> =>
  page.evaluate((rows) => {
    const root = window.getComputedStyle(document.documentElement)
    const probe = document.createElement('span')
    document.body.append(probe)
    const readings = rows.map((name) => {
      probe.removeAttribute('style')
      const isRadius = name === 'radius'
      if (isRadius) probe.style.borderTopLeftRadius = `var(--${name})`
      else probe.style.backgroundColor = `var(--${name})`
      const painted = isRadius
        ? window.getComputedStyle(probe).borderTopLeftRadius
        : window.getComputedStyle(probe).backgroundColor
      return { name, declared: root.getPropertyValue(`--${name}`).trim(), painted }
    })
    probe.remove()
    return readings
  }, SHADCN_TOKEN_ROWS)

/** Every row that does not resolve: declared empty, or painting the initial value. */
const unresolvedShadcnVariables = (readings: readonly ShadcnVariableReading[]): readonly string[] =>
  readings
    .filter(
      (r) =>
        r.declared === '' ||
        r.painted === '' ||
        r.painted === 'rgba(0, 0, 0, 0)' ||
        r.painted === '0px'
    )
    .map((r) => `--${r.name} (declared "${r.declared}", painted "${r.painted}")`)

test.describe('Design System Contract — prestyled-by-default without theme layer', () => {
  test(
    'APP-DESIGN-SYSTEM-CONTRACT-LAYER-OFF-001: /ui-kit ECO_DESIGN_LAYER=off keeps light parity; dark requires the design layer',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app booted twice — once with the default
      //   theme layer ON (the canonical reference) and once with the override
      //   layer demoted via ECO_DESIGN_LAYER=off (the contract baseline).
      // WHEN: /ui-kit is loaded in both color schemes for each boot and the
      //   resolved visual computed styles of every prestyled-by-default inline
      //   element are read.
      // THEN (DEC-026 light-only parity):
      //   1. LIGHT: layer-off ≡ layer-on — the default theme layer is
      //      override-only for light; islands carry their LIGHT literals inline.
      //   2. DARK under layer-off keeps shadcn/ui's LIGHT variables — the `.dark`
      //      arm that re-points them was demoted with the override surface, so
      //      every token-contract variable reads the same in both schemes
      //      (layer-off dark variables ≡ layer-off light variables). The
      //      recipes themselves may carry shadcn's own `dark:` variants
      //      (`dark:bg-input/30`), which compute against those light variables:
      //      that is shadcn's anatomy, not a dark theme.
      //   3. Dark theming REQUIRES the design layer — layer-off dark ≠ layer-on
      //      dark, proving the `.dark` override arm is load-bearing for dark.
      //   The comparison is deterministic because it targets stable inline island
      //   elements (never the coincident centered modal portals) and reads
      //   already-resolved cascade values.

      let withLayerLight: Readonly<Record<string, readonly ElementStyles[]>> = {}
      let withLayerDark: Readonly<Record<string, readonly ElementStyles[]>> = {}
      let withoutLayerLight: Readonly<Record<string, readonly ElementStyles[]>> = {}
      let withoutLayerDark: Readonly<Record<string, readonly ElementStyles[]>> = {}
      let withoutLayerLightVariables: readonly ShadcnVariableReading[] = []
      let withoutLayerDarkVariables: readonly ShadcnVariableReading[] = []

      await test.step('Read computed styles WITH the default theme layer (ECO_DESIGN_LAYER unset → on)', async () => {
        await startServerWithSchema(uiKitReferenceApp)
        await page.goto('/ui-kit')
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
        // Sanity: the prestyled elements we compare must actually exist, or the
        // equality below would be vacuously true.
        await expect(page.getByTestId('ui-kit-buttons').locator('button').first()).toBeVisible()
        await expect(page.getByTestId('ui-kit-inputs').locator('input').first()).toBeVisible()

        await setDarkMode(page, false)
        withLayerLight = await readClusterStyles(page)

        await setDarkMode(page, true)
        withLayerDark = await readClusterStyles(page)
      })

      await test.step('Read computed styles WITHOUT the default theme layer (ECO_DESIGN_LAYER=off)', async () => {
        await startServerWithSchema(uiKitReferenceApp, {
          env: { ECO_DESIGN_LAYER: 'off' },
        })
        await page.goto('/ui-kit')
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
        await expect(page.getByTestId('ui-kit-buttons').locator('button').first()).toBeVisible()
        await expect(page.getByTestId('ui-kit-inputs').locator('input').first()).toBeVisible()

        await setDarkMode(page, false)
        withoutLayerLight = await readClusterStyles(page)

        await setDarkMode(page, true)
        withoutLayerDark = await readClusterStyles(page)
        withoutLayerDarkVariables = await readShadcnVariables(page)

        await setDarkMode(page, false)
        withoutLayerLightVariables = await readShadcnVariables(page)
      })

      await test.step('Assert the light-only contract: light is the same with and without the layer, dark needs the layer', async () => {
        // Guard against a vacuous pass: both boots must have discovered the same
        // set of prestyled elements per cluster.
        for (const { cluster } of INLINE_PRESTYLED_TARGETS) {
          expect(
            withLayerLight[cluster]?.length,
            `light: cluster "${cluster}" should expose prestyled elements with the layer ON`
          ).toBeGreaterThan(0)
          expect(
            withoutLayerLight[cluster]?.length,
            `light: cluster "${cluster}" should expose the same number of prestyled elements with the layer OFF`
          ).toBe(withLayerLight[cluster]?.length)
          expect(
            withoutLayerDark[cluster]?.length,
            `dark: cluster "${cluster}" should expose the same number of prestyled elements with the layer OFF`
          ).toBe(withLayerDark[cluster]?.length)
        }

        // (1) LIGHT-mode parity — the genuine override-only contract.
        // The default theme layer only re-asserts the same LIGHT values islands
        // already carry inline, so layer-off must render IDENTICALLY to layer-on
        // in light mode. `toEqual` on the full per-cluster reading gives a precise
        // element/property-level diff on failure.
        expect(
          withoutLayerLight,
          'light mode: prestyled-by-default islands must render identically with ECO_DESIGN_LAYER=off (DEC-026 override-only contract)'
        ).toEqual(withLayerLight)

        // (2) DARK under layer-off keeps shadcn/ui's LIGHT variables — NOT the
        // dark cascade. The recipes are shadcn's own and carry its `dark:`
        // variants verbatim, so element styles may shift under `.dark` even
        // without the layer; what the demoted layer must NOT do is re-point a
        // variable. Every token-contract variable therefore reads identically
        // in both schemes with the layer off. Guarded against a vacuous pass:
        // the variables must be declared at all (the light root is kept).
        expect(
          withoutLayerLightVariables.find((r) => r.name === 'background')?.declared,
          'light mode WITHOUT the layer must still declare shadcn/ui --background (the light root is kept)'
        ).toBeTruthy()
        expect(
          withoutLayerDarkVariables,
          'dark mode WITHOUT the layer must keep the LIGHT shadcn variables (== layer-off light): the `.dark` arm that re-points them lives in the demoted override surface'
        ).toEqual(withoutLayerLightVariables)

        // (3) Dark theming REQUIRES the design layer. With the layer ON the
        // `.dark` arm re-points the variables, so layer-on dark MUST differ from
        // layer-off dark — proving the override surface is load-bearing for dark
        // (and that assertion (2) above is not a vacuous "dark == light anyway").
        // We assert at least one prestyled element's resolved styles diverge.
        expect(
          withLayerDark,
          'dark mode WITH the layer must differ from dark mode WITHOUT it — dark theming is load-bearing on the design/token layer (ECO_DESIGN_LAYER=on); if these match, the `.dark` override arm is not actually flipping any compared property (DEC-026)'
        ).not.toEqual(withoutLayerDark)
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-CONTRACT-LAYER-OFF-002: every shadcn token-contract variable resolves through its own --name, in light and in dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical reference app on the default theme layer, and the
      // shadcn token contract's row set — the 31 colour variables plus
      // `--radius`, under shadcn's own names, read from the same list the
      // `Shadcn Token Contract` drift gate checks statically
      expect(SHADCN_TOKEN_ROWS.length).toBeGreaterThan(0)
      await startServerWithSchema(uiKitReferenceApp)
      await page.goto('/ui-kit')
      await expect(page.getByTestId('ui-kit-page')).toBeVisible()

      // WHEN: every variable is read in the browser in the light scheme
      await setDarkMode(page, false)
      const light = await readShadcnVariables(page)

      // THEN: each one is declared under its shadcn name and paints a real
      // value through `var(--name)` — the runtime half of the static gate,
      // which reads the generated layer but never a computed style
      expect(light).toHaveLength(SHADCN_TOKEN_ROWS.length)
      expect(unresolvedShadcnVariables(light), 'light: unresolved shadcn variables').toEqual([])

      // WHEN: the dark scheme is activated
      await setDarkMode(page, true)
      const dark = await readShadcnVariables(page)

      // THEN: every variable still resolves — the dark arm re-points the
      // names, it never leaves one undeclared
      expect(unresolvedShadcnVariables(dark), 'dark: unresolved shadcn variables').toEqual([])

      // AND — THE CONTROL that the dark arm is read at all: the page surface
      // re-points between the two schemes
      const lightBackground = light.find((r) => r.name === 'background')?.painted
      const darkBackground = dark.find((r) => r.name === 'background')?.painted
      expect(lightBackground).toBeDefined()
      expect(darkBackground).not.toBe(lightBackground)
    }
  )

  // The file's one regression walks the criteria above, each of which keeps its
  // own @spec test with the detailed failure messages.
  test(
    'APP-DESIGN-SYSTEM-CONTRACT-LAYER-OFF-REGRESSION: the prestyled islands keep light parity without the theme layer, and dark needs it',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-CONTRACT-LAYER-OFF-001: /ui-kit ECO_DESIGN_LAYER=off keeps light parity; dark requires the design layer', async () => {
        const readBoth = async (env: Readonly<Record<string, string>>) => {
          await startServerWithSchema(uiKitReferenceApp, { env })
          await page.goto('/ui-kit')
          await expect(page.getByTestId('ui-kit-page')).toBeVisible()
          await expect(page.getByTestId('ui-kit-buttons').locator('button').first()).toBeVisible()
          await setDarkMode(page, false)
          const light = await readClusterStyles(page)
          const lightVariables = await readShadcnVariables(page)
          await setDarkMode(page, true)
          const dark = await readClusterStyles(page)
          const darkVariables = await readShadcnVariables(page)
          return { light, dark, lightVariables, darkVariables }
        }
        const withLayer = await readBoth({})
        const withoutLayer = await readBoth({ ECO_DESIGN_LAYER: 'off' })
        for (const { cluster } of INLINE_PRESTYLED_TARGETS) {
          expect(withLayer.light[cluster]?.length, cluster).toBeGreaterThan(0)
        }
        expect(withoutLayer.light).toEqual(withLayer.light)
        expect(
          withoutLayer.lightVariables.find((r) => r.name === 'background')?.declared
        ).toBeTruthy()
        expect(withoutLayer.darkVariables).toEqual(withoutLayer.lightVariables)
        expect(withLayer.dark).not.toEqual(withoutLayer.dark)
      })

      await test.step('APP-DESIGN-SYSTEM-CONTRACT-LAYER-OFF-002: every shadcn token-contract variable resolves through its own --name, in light and in dark', async () => {
        await startServerWithSchema(uiKitReferenceApp)
        await page.goto('/ui-kit')
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
        await setDarkMode(page, false)
        const light = await readShadcnVariables(page)
        expect(light).toHaveLength(SHADCN_TOKEN_ROWS.length)
        expect(unresolvedShadcnVariables(light)).toEqual([])
        await setDarkMode(page, true)
        const dark = await readShadcnVariables(page)
        expect(unresolvedShadcnVariables(dark)).toEqual([])
        expect(dark.find((r) => r.name === 'background')?.painted).not.toBe(
          light.find((r) => r.name === 'background')?.painted
        )
      })
    }
  )
})
