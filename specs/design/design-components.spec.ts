/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `design.components`, the colour-value surface and the typed
 * homes for ramps, role values and the numeric ladders
 *
 * User Story: US-DESIGN-DESIGN-COMPONENTS
 * Source: src/domain/models/app/design/components.ts (the key)
 *         src/domain/models/app/design/ramps.ts (colour ramps)
 *         src/domain/models/app/design/spacing.ts (the spacing ladder)
 *         src/domain/models/app/design/motion.ts (the motion ladders)
 *         src/domain/models/app/design/color-roles.ts (role values)
 *         src/domain/models/app/design/colors.ts (what a colour value may be)
 *
 * `props.className` restyles ONE node. `design.components` restyles every
 * instance of an engine component type across the app, without repeating a
 * class list at every call site.
 *
 * Four promises, and the last two are the ones that make the key safe to hand
 * to an operator:
 *
 *   1. **Declaring nothing changes nothing.** An empty `design` renders the
 *      same page as no `design` at all.
 *   2. **A declared class reaches the component**, server-side and after the
 *      island takes over — one class list, one look, no hydration snap.
 *   3. **A FLOOR the operator cannot remove.** `focus-visible:ring-0` is a
 *      legal class list and a real accessibility regression, so the floor is
 *      applied AFTER the operator's classes and wins.
 *   4. **A mistake is NAMED.** An unknown component type, an unknown state, a
 *      doubled state prefix and an unresolvable ramp reference are all refused
 *      at boot rather than accepted and applied to nothing.
 *
 * Every negative below carries its positive control, for the reason
 * `class-override.spec.ts` states: an absence assertion passes just as happily
 * when the whole feature stopped applying.
 */

/** A page with two buttons — one named for the assertion, one as the control. */
const twoButtonPage = {
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Home', description: 'Component styles' },
  components: [
    { type: 'button' as const, children: ['Save'] },
    { type: 'button' as const, children: ['Cancel'] },
  ],
}

/**
 * A page with one select — a type whose focusable element is its TRIGGER, not
 * its root.
 *
 * Used by `-008` and `-009`, which cover the per-part half of the accessibility
 * floor. `select` stands in for the whole class: `checkbox`, `switch`,
 * `date-picker`, `slider`, `tabs` and the overlays are all in the same
 * position, and a floor keyed by type covers them the same way.
 */
const selectPage = {
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Home', description: 'Component styles' },
  components: [
    {
      type: 'select' as const,
      props: { id: 'plan-select', 'data-testid': 'plan-select', label: 'Plan' },
      options: [
        { label: 'Starter', value: 'starter' },
        { label: 'Pro', value: 'pro' },
      ],
      defaultValue: 'starter',
    },
  ],
}

/**
 * A `design.components` block the schema must REFUSE, cast past the compiler.
 *
 * The closed Struct makes an unknown type a compile error as well — that is
 * most of why it is a Struct, and it is a second, independent guard. But a
 * config written in YAML never meets the compiler, so the RUNTIME refusal is
 * the one an operator actually hits, and it can only be asserted from a value
 * the compiler has been told to stop looking at.
 */
const refused = (block: Readonly<Record<string, unknown>>): never => block as never

/** The SSR body, taken off the wire rather than off the hydrated DOM. */
const serverBody = async (request: {
  get: (url: string) => Promise<{ text: () => Promise<string> }>
}): Promise<string> => {
  const html = await (await request.get('/')).text()
  // The BODY only: a stylesheet URL carries a content hash, and comparing the
  // whole document would turn a CSS-pipeline change into a rendering failure.
  // The body is the rendered surface, which is what this promise is about.
  return /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html
}

/** An intranet whose sidebar folds to icons below `lg` and into a drawer below `md`. */
const intranet = (sidebar: Readonly<Record<string, unknown>>) => ({
  name: 'intranet',
  design: { components: { sidebar } },
  pages: [
    {
      name: 'handbook',
      path: '/',
      meta: { lang: 'en-US', title: 'Handbook', description: 'Team handbook' },
      components: [
        {
          type: 'sidebar' as const,
          rail: { below: 'lg' as const },
          drawer: { below: 'md' as const, label: 'Team menu' },
          groups: [
            {
              label: 'Team',
              items: [
                { label: 'Directory', href: '/directory' },
                { label: 'Announcements', href: '/announcements' },
              ],
            },
          ],
        },
      ],
    },
  ],
})

/** An account page whose settings tabs fill the remaining height. */
const settings = (tabs: Readonly<Record<string, unknown>>) => ({
  name: 'account-settings',
  design: { components: { tabs } },
  pages: [
    {
      name: 'settings',
      path: '/',
      meta: { lang: 'en-US', title: 'Settings', description: 'Account settings' },
      components: [
        {
          type: 'tabs' as const,
          layout: 'fill' as const,
          defaultTab: 'profile',
          panels: [
            { id: 'profile', label: 'Profile', body: 'Name, photo and time zone' },
            { id: 'billing', label: 'Billing', body: 'Plan, invoices and payment method' },
          ],
        },
      ],
    },
  ],
})

/** An element's classes, as a sorted set. */
/** Press Tab until `target` holds the focus, the keyboard path `:focus-visible` reads. */
const tabTo = async (on: Page, target: Locator): Promise<void> => {
  for (let press = 0; press < 12; press += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await on.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

const classesOf = async (locator: Locator): Promise<readonly string[]> =>
  ((await locator.getAttribute('class')) ?? '').split(/\s+/).filter(Boolean).sort()

/** An element's letter-spacing as a fraction of its font size (`normal` reads 0). */
const trackingRatioOf = async (locator: Locator): Promise<number> =>
  locator.evaluate((element) => {
    const style = globalThis.getComputedStyle(element)
    const spacing = Number.parseFloat(style.letterSpacing)
    return Number.isNaN(spacing) ? 0 : spacing / Number.parseFloat(style.fontSize)
  })

/** The tab set's root: the wrapper before the island mounts, `Tabs.Root` after. */
const tabsRoot = (on: Page): Locator => on.locator('[data-island="tabs"] > div').first()

/**
 * A page of section titles: two `h2`, an `h3`, a paragraph and an element-less
 * text — the five places an `elements` rule could wrongly reach.
 */
const articlePage = {
  name: 'guide',
  path: '/',
  meta: { lang: 'en-US', title: 'Guide', description: 'Section titles' },
  components: [
    { type: 'text' as const, element: 'h2' as const, content: 'Install' },
    { type: 'text' as const, element: 'p' as const, content: 'Download the binary first.' },
    { type: 'text' as const, element: 'h2' as const, content: 'Configure' },
    { type: 'text' as const, element: 'h3' as const, content: 'Environment' },
    { type: 'text' as const, content: 'Last reviewed in October.' },
  ],
}

/**
 * Two collection articles (`specs/fixtures/content/docs-frame`: `install` and
 * `deploy`, each with h2 sections) and one page whose markdown is written
 * inline — the two ways a markdown page is drawn. `own` is the inline page's
 * own `markdown.classes`, when the spec needs one.
 */
const articlesApp = (
  components: { readonly markdown: { readonly parts: Readonly<Record<string, string>> } },
  own?: { readonly parts: Readonly<Record<string, string>> }
) => ({
  name: 'articles',
  design: { components },
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      contentDir: {
        directory: 'specs/fixtures/content/docs-frame',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, labelFrom: 'title', groupBy: 'category' },
      },
      markdown: { layout: 'docs' as const },
      components: [{ type: 'text' as const, element: 'span' as const, content: 'Acme Docs' }],
    },
    {
      id: '2',
      name: 'changelog',
      path: '/changelog',
      markdown: {
        content: '# Changelog\n\n## October\n\nThe binary verifies its own update.\n',
        layout: 'prose' as const,
        ...(own === undefined ? {} : { classes: own }),
      },
      components: [{ type: 'text' as const, element: 'span' as const, content: 'Acme Notes' }],
    },
  ],
})

/** Write `config` to a temp file and run `sovrium validate` on it. */
const validate = async (config: object): Promise<{ exitCode: number | null; output: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** One `code` block on the home page. */
const codePage = {
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Home', description: 'Part names' },
  components: [{ type: 'code' as const, content: 'name: my-app', props: { language: 'yaml' } }],
}

test.describe('US-DESIGN-DESIGN-COMPONENTS: per-engine-type component styling', () => {
  test(
    'APP-DESIGN-COMPONENTS-001: an empty `design` renders exactly what no `design` renders',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, booted with no `design` key at all
      await startServerWithSchema({ name: 'no-design-app', pages: [twoButtonPage] })
      const baseline = await serverBody(page.request)

      // WHEN: the identical app declares an EMPTY design block
      await startServerWithSchema({
        name: 'no-design-app',
        design: {},
        pages: [twoButtonPage],
      })
      const withEmptyDesign = await serverBody(page.request)

      // THEN: the rendered body is byte-identical. Declaring the key and
      // styling nothing must cost nothing — an operator opening the door has
      // not yet walked through it.
      expect(withEmptyDesign).toBe(baseline)

      // AND — THE CONTROL. The same comparison against an app that DOES
      // declare a style must differ. Without it, this test passes just as
      // happily if the two renders were identically broken, or if the
      // comparison were reading an empty string both times.
      await startServerWithSchema({
        name: 'no-design-app',
        design: { components: { button: { parts: { root: 'rounded-none' } } } },
        pages: [twoButtonPage],
      })
      const withStyles = await serverBody(page.request)

      expect(withStyles).not.toBe(baseline)
      expect(withStyles).toContain('rounded-none')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-002: a declared class reaches the component server-side and survives hydration',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app styling two engine types — `button`, which is rendered
      // server-side and never re-rendered, and `tabs`, which mounts a client
      // island over its own SSR markup.
      //
      // Both halves are needed. The button proves the class is EMITTED; the
      // tabs prove the client does not throw it away, which is the failure a
      // server-only assertion cannot see and which reads to a user as the page
      // flickering into a different design.
      await startServerWithSchema({
        name: 'component-styles-app',
        design: {
          components: {
            button: { parts: { root: 'rounded-none' } },
            tabs: { parts: { root: 'rounded-none' } },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Component styles' },
            components: [
              { type: 'button', children: ['Save'] },
              {
                type: 'tabs',
                tabsOrientation: 'horizontal',
                defaultTab: 'first',
                panels: [
                  { id: 'first', label: 'First', body: 'First panel body' },
                  { id: 'second', label: 'Second', body: 'Second panel body' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the server renders the page
      const serverHtml = await (await page.request.get('/')).text()

      // THEN: the class is in the SSR markup for both types
      expect(serverHtml).toContain('rounded-none')

      await page.goto('/')

      // AND: the button carries it in the live DOM, with a square corner to
      // prove the class RESOLVED rather than merely being present as text
      const button = page.getByRole('button', { name: 'Save' })
      await expect(button).toHaveClass(/rounded-none/)
      await expect(button).toHaveCSS('border-top-left-radius', '0px')

      // WHEN: the tabs island takes over — proved by a client-only behaviour,
      // not by a marker: switching panels is something the SSR markup cannot do
      await page.getByRole('tab', { name: 'Second' }).click()
      await expect(page.getByText('Second panel body')).toBeVisible()

      // THEN: the class is STILL there after the client re-render. A hydration
      // that recomputed the class list from the recipe alone would drop it
      // here and nowhere else.
      // The tab set's root is the element the island mounts inside its host,
      // and the host is the element that names the type (DEC-211).
      await expect(page.locator('[data-component-type="tabs"] > div').first()).toHaveClass(
        /rounded-none/
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-003: the accessibility floor beats an operator who removes the focus ring',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an operator who has declared away the focus ring. `ring-0` is a
      // legal class list and an entirely plausible thing to write while tuning
      // a button — and it is the single most damaging class an operator can
      // ship, because a keyboard user simply loses the page.
      await startServerWithSchema({
        name: 'floor-app',
        design: {
          components: {
            button: {
              parts: { root: 'rounded-none' },
              states: { focusVisible: { root: 'ring-0' } },
            },
          },
        },
        pages: [twoButtonPage],
      })

      await page.goto('/')
      const save = page.getByRole('button', { name: 'Save' })

      // FIRST — THE DELIVERY CONTROL, and it has to come first. The ring assertions
      // below would pass for the wrong reason if the operator's block were never
      // applied: the recipe's own `focus-visible:ring-2` would still be painting,
      // and a missing floor would look identical. Asserting that the SAME block's
      // other class took effect is what makes the ring assertion mean "applied and
      // overruled" rather than "never applied".
      await expect(save).toHaveCSS('border-top-left-radius', '0px')

      // BEFORE: the resting shadow, which proves the assertion channel reads a
      // real CHANGE rather than a value that is always present
      const resting = await save.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )

      // WHEN: the button is focused BY KEYBOARD — `:focus-visible` is the
      // keyboard path, so a `.focus()` call would not exercise the rule.
      // Twice: the page's first focusable is the skip link the shell renders
      // ahead of `<main>`, and the two buttons follow it.
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(save).toBeFocused()

      const focused = await save.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )

      // THEN: a ring is painted anyway. The operator's `ring-0` is applied and
      // then OVERRULED, because the floor is a layer after theirs rather than
      // part of the recipe they replaced.
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-004: an unknown component type and a doubled state prefix are refused at boot',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a correct block, booted first as the POSITIVE CONTROL — without
      // it, the two refusals below would pass just as well if `design.components`
      // were rejected wholesale
      await startServerWithSchema({
        name: 'component-styles-app',
        design: { components: { button: { states: { hover: { root: 'opacity-90' } } } } },
        pages: [twoButtonPage],
      })
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

      // WHEN: the block names a component type the engine does not draw
      // THEN: boot is refused, quoting the key back. A `Schema.Record` would
      // have DELETED this entry with no error and served an app that ignored
      // every class under it.
      await expect(
        startServerWithSchema({
          name: 'typo-type-app',
          design: { components: refused({ buton: { parts: { root: 'rounded-none' } } }) },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/buton/)

      // WHEN: a state class list repeats its own state prefix
      // THEN: boot is refused. `hover:hover:bg-…` generates no CSS at all, so
      // accepting it would hand the operator a valid config and no hover style.
      await expect(
        startServerWithSchema({
          name: 'doubled-prefix-app',
          design: {
            components: { button: { states: { hover: { root: 'hover:opacity-90' } } } },
          },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/hover:opacity-90/)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-005: `replace: true` drops the recipe, and omitting it layers over the recipe',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      const styles = { parts: { root: 'p-2' } }

      // GIVEN: the operator layers over the recipe — the default
      await startServerWithSchema({
        name: 'layered-app',
        design: { components: { button: styles } },
        pages: [twoButtonPage],
      })
      await page.goto('/')
      const layered = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)

      // THEN: the recipe's own surface is still painted. This is the CONTROL:
      // it proves the recipe paints a background at all, so the absence
      // asserted below is a real removal rather than a feature that never ran.
      expect(layered).not.toBe('rgba(0, 0, 0, 0)')

      // WHEN: the same block declares `replace: true`
      await startServerWithSchema({
        name: 'replaced-app',
        design: { components: { button: { ...styles, replace: true } } },
        pages: [twoButtonPage],
      })
      await page.goto('/')
      const replaced = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)

      // THEN: the recipe's surface is gone — this is the escape hatch for a
      // default that is wrong in KIND rather than in degree
      expect(replaced).not.toBe(layered)

      // AND: the operator's own class still applies, so `replace` dropped the
      // DEFAULTS and not the block that declared it
      await expect(page.getByRole('button', { name: 'Save' })).toHaveCSS('padding', '8px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-006: `oklch()` is a colour value; `var()` is refused, and the message says why',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a palette written in the space Sovrium's own ramps use
      await startServerWithSchema({
        name: 'oklch-app',
        design: { colors: { signature: 'oklch(0.56 0.12 250)' } },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Colours' },
            components: [
              { type: 'text', element: 'p', props: { className: 'text-signature' }, content: 'Hi' },
            ],
          },
        ],
      })

      // WHEN: the stylesheet is fetched
      await page.goto('/')
      const css = await (await page.request.get('/assets/output.css')).text()

      // THEN: the value reached the token channel verbatim. Accepting the
      // format and then dropping the value would be the worse outcome, so the
      // readback is the emitted declaration rather than a clean boot.
      expect(css).toContain('oklch(0.56 0.12 250)')

      // WHEN: the same palette is written as a `var()` reference instead
      // THEN: boot is refused, and the message names the alternative. Refusing
      // without naming it sends the author hunting for a syntax fix when the
      // answer is a different key.
      await expect(
        startServerWithSchema({
          name: 'var-colour-app',
          design: { colors: { signature: 'var(--primary)' } },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/design\.colorRoles\[role\]\.value/)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-007: ramps, role values and the numeric ladders decode, and an unresolved reference is named',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      const ramps = {
        neutral: { '50': 'oklch(0.985 0 0)', '500': 'oklch(0.56 0 0)', '950': 'oklch(0.14 0 0)' },
        info: { '50': 'neutral-50', '500': 'neutral-500' },
      }

      // GIVEN: the three shapes the default palette needs — a ramp, a ramp
      // that ALIASES another ramp, roles expressed as references with a dark
      // counterpart, and the numeric spacing keys `theme.spacing` cannot hold
      await startServerWithSchema({
        name: 'typed-homes-app',
        design: {
          ramps,
          spacing: { '0': '0px', px: '1px', '0-5': '0.125rem' },
          colorRoles: {
            background: { value: 'neutral-50', dark: 'neutral-950', usage: 'Page ground.' },
            accent: { value: 'info-500', usage: 'One accent per viewport.' },
          },
        },
        pages: [twoButtonPage],
      })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: it boots and serves. A clean boot with the block declared is the whole
      // claim here; what the declarations paint has its own criteria.
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

      // WHEN: a role points at a ramp nothing declares. The reference is
      // well-FORMED — `neutrl-500` names a real step position — so the shape
      // check passes it and only the cross-key rule can catch it. That is the
      // case worth pinning: a malformed reference is caught by the schema one
      // line from where it was written, whereas this one is only wrong in
      // relation to a block somewhere else in the file.
      // THEN: boot is refused, naming the reference and listing the ramps that
      // exist. An unresolved reference reaches CSS as a variable nothing
      // defines: the surface paints the initial value, in silence.
      await expect(
        startServerWithSchema({
          name: 'dangling-ref-app',
          design: { ramps, colorRoles: { background: { value: 'neutrl-500' } } },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/neutrl-500[\s\S]*Declared ramps: info, neutral/)

      // AND: a reference whose STEP is outside the closed ladder is caught by
      // the schema itself, one line from where it was written
      await expect(
        startServerWithSchema({
          name: 'bad-step-app',
          design: { ramps, colorRoles: { background: { value: 'neutral-250' } } },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/neutral-250/)
    }
  )

  // ─── THE PER-PART FLOOR ───────────────────────────────────────────────────
  //
  // `-003` proves the floor for a type whose focusable element IS the component
  // root. Four types are in that position — `button`, `input`, `textarea`,
  // `link` — and `componentFloorFor` covers exactly those four, because
  // flooring any other type's root would be inert decoration.
  //
  // A `select` is the other shape: it paints its ring on the trigger, an inner
  // element no `className` reaches, so an operator writing
  // `design.components.select.parts.trigger` — or a `focusVisible` state aimed
  // at it, or `replace: true` — reaches past the root floor. The two criteria
  // below are `-003` one level down: the same guarantee, on the part that
  // actually takes keyboard focus.
  //
  // Each leads with a DELIVERY CONTROL rather than with the ring, and that
  // ordering is load-bearing for the reason `-003` gives: a ring assertion
  // passes just as happily when the operator's whole declaration never arrived,
  // because the recipe's own ring is still painting. Asserting that the SAME
  // block's other class took effect is what makes the ring assertion mean
  // "applied and overruled".

  test(
    'APP-DESIGN-COMPONENTS-008: the accessibility floor covers a focusable part that is not the component root',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an operator who has declared away the focus ring on a SELECT's
      // trigger. Same shape as `-003`'s `ring-0` on a button, and just as plausible
      // to write while tuning a control — but aimed at a part rather than the root.
      await startServerWithSchema({
        name: 'part-floor-app',
        design: {
          components: {
            select: {
              parts: { trigger: 'rounded-none' },
              states: { focusVisible: { trigger: 'ring-0' } },
            },
          },
        },
        pages: [selectPage],
      })

      await page.goto('/')
      const trigger = page.getByTestId('plan-select').getByRole('combobox')
      await expect(trigger).toBeVisible()

      // FIRST — THE DELIVERY CONTROL, and it has to come first for the reason `-003`
      // gives: the ring assertion below would pass for the wrong reason if the block
      // never arrived, because the recipe's own focus block would still be painting
      // and a missing floor would look identical. Asserting that the SAME block's
      // other class took effect is what makes the ring assertion mean "applied and
      // overruled" rather than "never applied".
      await expect(trigger).toHaveCSS('border-top-left-radius', '0px')

      // BEFORE: the resting shadow, so the assertion channel is reading a real
      // CHANGE rather than a value that is always present
      const resting = await trigger.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )

      // WHEN: the trigger is focused BY KEYBOARD. `:focus-visible` is the
      // keyboard path, so a `.focus()` call would not exercise the rule. The
      // page's first focusable is the skip link the shell renders ahead of
      // `<main>`, so the count is not assumed — Tab until the trigger has it.
      for (
        let index = 0;
        index < 6 && !(await trigger.evaluate((el) => el === document.activeElement));
        index += 1
      ) {
        await page.keyboard.press('Tab')
      }
      await expect(trigger).toBeFocused()

      const focused = await trigger.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )

      // THEN: a ring is painted anyway. The operator's `ring-0` is applied to
      // the trigger and then OVERRULED, because the floor reaches the part it
      // was aimed at rather than only the root.
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-009: `replace: true` drops the recipe from a non-root part but not its focus ring',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the case that needs the floor MOST, and the reason the floor is
      // a separate layer rather than part of the recipe. `-005` settles that
      // `replace: true` drops Sovrium's own recipe; `-003` settles that it
      // never drops the floor. Both are asserted on the root only.
      //
      // With `replace: true` there is no recipe focus block left to paint by
      // accident, so this criterion cannot pass for the wrong reason — whatever ring
      // appears here can only have come from a floor. That makes it the sharper of
      // the two, and it is the one that needs `replace` forwarded to the island at
      // all.
      await startServerWithSchema({
        name: 'part-replace-app',
        design: {
          components: {
            select: {
              replace: true,
              parts: { trigger: 'rounded-none border px-3 py-2' },
            },
          },
        },
        pages: [selectPage],
      })

      // WHEN: the page is rendered and the trigger is reached by keyboard
      await page.goto('/')
      const trigger = page.getByTestId('plan-select').getByRole('combobox')
      await expect(trigger).toBeVisible()

      // THE DELIVERY CONTROL: the replacement classes reached the trigger.
      // Without this, a trigger rendering nothing at all would satisfy every
      // assertion below.
      await expect(trigger).toHaveCSS('border-top-left-radius', '0px')

      const resting = await trigger.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )

      for (
        let index = 0;
        index < 6 && !(await trigger.evaluate((el) => el === document.activeElement));
        index += 1
      ) {
        await page.keyboard.press('Tab')
      }
      await expect(trigger).toBeFocused()

      // THEN: the ring survives the recipe being dropped. A keyboard user does
      // not lose the control because its operator preferred their own look.
      const focused = await trigger.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-010: `replace: true` on `item` drops the row recipe and keeps only the declared classes, as it already does for `button`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose operator replaces BOTH the item recipe and the
      // button recipe with a class of their own. The button is the reference:
      // `-005` settles that `replace: true` drops its recipe, and the manual
      // promises the same of every type the key accepts.
      const itemPage = {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Home', description: 'Item replace' },
        components: [
          {
            type: 'item' as const,
            children: [
              { type: 'text' as const, element: 'span' as const, content: 'Quarterly report' },
            ],
          },
          { type: 'button' as const, children: ['Open report'] },
        ],
      }
      const itemClassOf = async (): Promise<string> =>
        (await page.locator('[data-slot="item"]').first().getAttribute('class')) ?? ''

      await startServerWithSchema({
        name: 'item-replace-app',
        design: {
          components: {
            item: { replace: true, parts: { root: 'report-row' } },
            button: { replace: true, parts: { root: 'report-button' } },
          },
        },
        pages: [itemPage],
      })

      // WHEN: the page is rendered
      await page.goto('/')
      const replaced = await itemClassOf()

      // THEN: the declared class reached the item root — the delivery control,
      // without which every absence below would pass on a row that rendered
      // nothing at all.
      expect(replaced.split(/\s+/)).toContain('report-row')

      // AND: none of the default item recipe survives. These four are the
      // recipe's shape (corner, border, padding), not the accessibility floor.
      for (const recipeClass of ['rounded-lg', 'border-transparent', 'px-3', 'py-2.5']) {
        expect(replaced.split(/\s+/)).not.toContain(recipeClass)
      }

      // AND: the button behaves the same — the reference behaviour.
      const button = page.getByRole('button', { name: 'Open report' })
      await expect(button).toHaveClass(/(^|\s)report-button(\s|$)/)
      await expect(button).not.toHaveClass(/(^|\s)rounded-lg(\s|$)/)

      // AND — THE CONTROL. Without `replace`, the same class is LAYERED on the
      // recipe, which is what makes the absence above mean something: the
      // recipe classes are really there when nothing asks for them to go.
      await startServerWithSchema({
        name: 'item-replace-app',
        design: { components: { item: { parts: { root: 'report-row' } } } },
        pages: [itemPage],
      })
      await page.goto('/')
      const layered = (await itemClassOf()).split(/\s+/)
      expect(layered).toContain('report-row')
      expect(layered).toContain('rounded-lg')
      expect(layered).toContain('px-3')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-011: `replace: true` on `sidebar` drops the box recipe and keeps its rail and its phone drawer',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet whose sidebar folds to icons below `lg` and into a
      // drawer below `md`, and whose operator replaces the sidebar's look with
      // a panel class of their own
      const sidebarClassOf = async (): Promise<readonly string[]> =>
        ((await page.locator('[data-slot="sidebar"]').first().getAttribute('class')) ?? '').split(
          /\s+/
        )
      await startServerWithSchema(intranet({ replace: true, parts: { root: 'handbook-rail' } }))

      // WHEN: the page is opened on a laptop
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const replaced = await sidebarClassOf()

      // THEN: the declared class reached the sidebar box — the delivery control
      expect(replaced).toContain('handbook-rail')

      // AND: the box's own look (its ground and its ink) is gone
      expect(replaced).not.toContain('bg-sidebar')
      expect(replaced).not.toContain('text-sidebar-foreground')

      // AND: what makes the sidebar work stays: the rail still narrows the box
      // between `md` and `lg`
      expect(replaced).toContain('md:max-lg:w-14')

      // WHEN: the same page is read on a phone and the reader opens the menu
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')
      const menu = page.getByRole('button', { name: 'Team menu' })
      await menu.click()

      // THEN: the drawer opens with the navigation inside it
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('link', { name: 'Directory' })).toBeVisible()

      // AND: it closes again, handing focus back to the menu button
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(menu).toHaveAttribute('aria-expanded', 'false')

      // AND — THE CONTROL. Without `replace` the same class is LAYERED on the
      // recipe, so the ground and the ink above are really there when nothing
      // asks for them to go.
      await startServerWithSchema(intranet({ parts: { root: 'handbook-rail' } }))
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const layered = await sidebarClassOf()
      expect(layered).toContain('handbook-rail')
      expect(layered).toContain('bg-sidebar')
      expect(layered).toContain('text-sidebar-foreground')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-012: `replace: true` on `tabs` drops the list and panel recipes after hydration, keeps the layout fill, and the root carries the same classes before and after the island mounts',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: an account page whose settings tabs fill the remaining height,
      // and whose operator replaces the tabs' look with classes of their own
      const parts = { root: 'settings-tabs', list: 'settings-strip', panel: 'settings-pane' }
      await startServerWithSchema(settings({ replace: true, parts }))

      // WHEN: the page is read as the server sent it, before any script runs
      await page.goto('/')
      const origin = new URL(page.url()).origin
      const serverContext = await browser.newContext({ javaScriptEnabled: false })
      const serverPage = await serverContext.newPage()
      await serverPage.goto(`${origin}/`)
      const serverRoot = await classesOf(tabsRoot(serverPage))
      await serverContext.close()

      // AND: after the island has mounted
      await expect(page.getByRole('tablist')).toBeVisible()
      const hydratedRoot = await classesOf(tabsRoot(page))

      // THEN: the root carries the declared class and the fill layout on both
      // halves, and the same class set — the page does not snap on mount
      expect(serverRoot).toContain('settings-tabs')
      expect(serverRoot).toEqual(expect.arrayContaining(['flex-1', 'min-h-0']))
      expect(hydratedRoot).toEqual(serverRoot)

      // AND: the strip keeps only the declared classes — its underline recipe is gone
      const strip = await classesOf(page.getByRole('tablist'))
      expect(strip).toContain('settings-strip')
      expect(strip).not.toContain('border-b')
      expect(strip).not.toContain('border-border')

      // AND: so does the panel — its padding recipe is gone
      const pane = await classesOf(page.getByRole('tabpanel'))
      expect(pane).toContain('settings-pane')
      expect(pane).not.toContain('py-4')

      // AND — THE CONTROL. Without `replace` the same classes are LAYERED on
      // the recipes, so the underline and the padding above are really there
      // when nothing asks for them to go.
      await startServerWithSchema(settings({ parts }))
      await page.goto('/')
      await expect(page.getByRole('tablist')).toBeVisible()
      const layeredStrip = await classesOf(page.getByRole('tablist'))
      expect(layeredStrip).toEqual(expect.arrayContaining(['settings-strip', 'border-b']))
      const layeredPane = await classesOf(page.getByRole('tabpanel'))
      expect(layeredPane).toEqual(expect.arrayContaining(['settings-pane', 'py-4']))
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-013: `text.elements.h2` adds its classes to every text drawn as an h2, and to no other element',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page of section titles, and an app that marks every h2 — and,
      // as the CONTROL, gives every text a root class, which proves the `text`
      // block reaches all five nodes before any absence below is read
      await startServerWithSchema({
        name: 'section-titles-app',
        design: {
          components: {
            text: {
              parts: { root: 'guide-text' },
              elements: { h2: 'section-mark tracking-widest' },
            },
          },
        },
        pages: [articlePage],
      })

      // WHEN: the page is read
      await page.goto('/')
      const install = page.getByRole('heading', { level: 2, name: 'Install' })
      const configure = page.getByRole('heading', { level: 2, name: 'Configure' })
      const environment = page.getByRole('heading', { level: 3, name: 'Environment' })
      const paragraph = page.getByText('Download the binary first.')
      const bare = page.getByText('Last reviewed in October.')

      // THEN: both h2 carry the element's classes, and the stylesheet emits them
      // (a class the CSS harvest never saw would sit on the element and paint
      // nothing, so the computed tracking is read rather than the class alone).
      // `tracking-widest` is 0.1em; the base heading styles track headings
      // tighter, so "not normal" would prove nothing — the ratio does.
      for (const heading of [install, configure]) {
        expect(await classesOf(heading)).toEqual(
          expect.arrayContaining(['guide-text', 'section-mark', 'tracking-widest'])
        )
        expect(await trackingRatioOf(heading)).toBeCloseTo(0.1, 2)
      }

      // AND: the h3, the paragraph and the element-less text carry the root
      // class but not the h2's
      for (const other of [environment, paragraph, bare]) {
        const classes = await classesOf(other)
        expect(classes).toContain('guide-text')
        expect(classes).not.toContain('section-mark')
        expect(await trackingRatioOf(other)).not.toBeCloseTo(0.1, 2)
      }
    }
  )

  test(
    "APP-DESIGN-COMPONENTS-014: an element's classes layer after the type's root and before the instance's own classes, which still win",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: three conflicting top margins — the type's root (8px), the h2
      // element (32px), and on two of the h2 nodes the instance's own: its
      // `classes` (16px) and its `className` (4px)
      await startServerWithSchema({
        name: 'margin-layers-app',
        design: {
          components: { text: { parts: { root: 'mt-2' }, elements: { h2: 'mt-8' } } },
        },
        pages: [
          {
            name: 'guide',
            path: '/',
            meta: { lang: 'en-US', title: 'Guide', description: 'Layering' },
            components: [
              { type: 'text' as const, element: 'p' as const, content: 'Read this first.' },
              { type: 'text' as const, element: 'h2' as const, content: 'Install' },
              {
                type: 'text' as const,
                element: 'h2' as const,
                content: 'Upgrade',
                classes: { parts: { root: 'mt-4' } },
              },
              {
                type: 'text' as const,
                element: 'h2' as const,
                content: 'Uninstall',
                props: { className: 'mt-1' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is read
      await page.goto('/')

      // THEN: the paragraph takes the type's root margin — the CONTROL that the
      // root layer is there to be beaten
      await expect(page.getByText('Read this first.')).toHaveCSS('margin-top', '8px')

      // AND: a plain h2 takes the element's margin, which beats the root's
      const install = page.getByRole('heading', { level: 2, name: 'Install', exact: true })
      await expect(install).toHaveCSS('margin-top', '32px')
      expect(await classesOf(install)).not.toContain('mt-2')

      // AND: an h2 with its own `classes` takes those, which beat the element's
      await expect(page.getByRole('heading', { level: 2, name: 'Upgrade' })).toHaveCSS(
        'margin-top',
        '16px'
      )

      // AND: an h2 with its own `className` takes that, which beats them all
      await expect(page.getByRole('heading', { level: 2, name: 'Uninstall' })).toHaveCSS(
        'margin-top',
        '4px'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-015: an element a text cannot draw is refused at boot naming the elements it draws, and `elements` on another type is refused',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a correct `elements` block, booted first as the POSITIVE CONTROL —
      // without it, the refusals below would pass just as well if the key were
      // refused wholesale
      await startServerWithSchema({
        name: 'elements-app',
        design: { components: { text: { elements: { blockquote: 'border-l-4' } } } },
        pages: [articlePage],
      })
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 2, name: 'Install' })).toBeVisible()

      // WHEN: the block names an element no `text` draws
      // THEN: boot is refused, quoting the key back AND naming the elements a
      // text does draw, so the author learns the fix from the message
      const typo = startServerWithSchema({
        name: 'typo-element-app',
        design: { components: refused({ text: { elements: { h7: 'tracking-widest' } } }) },
        pages: [articlePage],
      })
      await expect(typo).rejects.toThrow(/h7/)
      await expect(typo).rejects.toThrow(/blockquote/)

      // WHEN: `elements` is written on a type other than `text`
      // THEN: boot is refused naming the key — a button draws one element, and an
      // accepted-but-ignored key there would be a silent no-op
      await expect(
        startServerWithSchema({
          name: 'button-elements-app',
          design: { components: refused({ button: { elements: { h2: 'rounded-none' } } }) },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/elements/)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-016: `design.components.markdown` restyles the prose of every markdown page and collection article, set once for the app',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that sizes every article section at 26px and gives every
      // note callout a 4px left border, ONCE, with no page saying so
      await startServerWithSchema(
        articlesApp({
          markdown: { parts: { heading2: 'text-[26px]', calloutNote: 'border-l-4' } },
        })
      )

      // WHEN: the first collection article is read
      await page.goto('/docs/install')

      // THEN: its sections are 26px and its note callout carries the border
      await expect(page.getByRole('heading', { level: 2, name: 'Download the binary' })).toHaveCSS(
        'font-size',
        '26px'
      )
      await expect(
        page.locator('[data-component="alert"][data-type="note"]', { hasText: 'System Settings' })
      ).toHaveCSS('border-left-width', '4px')

      // AND: its title is untouched — the CONTROL that the size comes from the
      // `heading2` part rather than from every heading on the page
      await expect(page.getByRole('heading', { level: 1, name: 'Install' })).not.toHaveCSS(
        'font-size',
        '26px'
      )

      // WHEN: the second article of the collection is read
      await page.goto('/docs/deploy')

      // THEN: its sections are 26px too
      await expect(page.getByRole('heading', { level: 2, name: 'Choose a database' })).toHaveCSS(
        'font-size',
        '26px'
      )

      // WHEN: the page whose markdown is written inline is read
      await page.goto('/changelog')

      // THEN: its section is 26px as well — one rule for every way an article is drawn
      await expect(page.getByRole('heading', { level: 2, name: 'October' })).toHaveCSS(
        'font-size',
        '26px'
      )
    }
  )

  test(
    "APP-DESIGN-COMPONENTS-017: a page's own `markdown.classes` layers after `design.components.markdown` and wins a conflict, on that page only",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the app sizes every article section at 26px and spaces it 48px
      // from what precedes it; the inline page sizes ITS sections at 20px
      await startServerWithSchema(
        articlesApp(
          { markdown: { parts: { heading2: 'mt-12 text-[26px]' } } },
          { parts: { heading2: 'text-[20px]' } }
        )
      )

      // WHEN: the page with its own `markdown.classes` is read
      await page.goto('/changelog')
      const october = page.getByRole('heading', { level: 2, name: 'October' })

      // THEN: its own size wins the conflict
      await expect(october).toHaveCSS('font-size', '20px')

      // AND: the app's rule it does not contradict still applies — the page
      // layers over the app's block, it does not replace it
      await expect(october).toHaveCSS('margin-top', '48px')

      // WHEN: a collection article, which says nothing of its own, is read
      await page.goto('/docs/install')

      // THEN: it keeps the app's size — the page's override stayed on its page
      await expect(page.getByRole('heading', { level: 2, name: 'Download the binary' })).toHaveCSS(
        'font-size',
        '26px'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-018: a part a component does not have is refused by validate and at boot, under parts and under a variant, naming the component, the part and its parts',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a configuration naming an unknown part — `frame` is a part of a code
      // block, `copyButton` is not (its copy button is the `copy` part)
      const reported = {
        name: 'part-names-app',
        design: {
          components: { code: { parts: { copyButton: 'copyprobe', frame: 'frameprobe' } } },
        },
        pages: [codePage],
      }

      // WHEN: `sovrium validate` reads it
      const verdict = await validate(reported)

      // THEN: it fails, naming the component, the part, and the parts a code
      // block does have — the fix is in the message
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('copyButton')
      expect(verdict.output).toContain('code')
      for (const part of ['root', 'frame', 'caption', 'copy']) {
        expect(verdict.output).toMatch(new RegExp(`\\b${part}\\b`))
      }

      // AND: the server refuses to boot on it, with the same names
      await expect(startServerWithSchema(reported)).rejects.toThrow(/copyButton/)

      // WHEN: the same mistake is written under a variant of another type
      // THEN: it is refused too — `h2` is not a part of `text` (its elements
      // are `text.elements`), whatever variant it sits under
      await expect(
        startServerWithSchema({
          name: 'variant-part-app',
          design: { components: { text: { variants: { muted: { h2: 'tracking-widest' } } } } },
          pages: [articlePage],
        })
      ).rejects.toThrow(/h2/)

      // WHEN: the mistake is removed — THE CONTROL that the refusal is about the
      // part name, not about the block
      const corrected = {
        ...reported,
        design: { components: { code: { parts: { frame: 'frameprobe' } } } },
      }

      // THEN: validate passes, the server boots, and `frame` reaches the code
      // block's frame
      expect((await validate(corrected)).exitCode).toBe(0)
      await startServerWithSchema(corrected)
      await page.goto('/')
      await expect(page.locator('figure').first()).toHaveClass(/\bframeprobe\b/)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-019: every part the engine draws is accepted, including the copy part of a code block, the active link of a table of contents and the prose parts',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app naming EVERY part each component draws beyond its root — the
      // census of the renderers. A registry that forgot one of these would refuse a
      // config that styles a real element, which is worse than silence.
      const prose = {
        heading1: 'p-heading1',
        heading2: 'p-heading2',
        heading3: 'p-heading3',
        paragraph: 'p-paragraph',
        listItem: 'p-list-item',
        list: 'p-list',
        table: 'p-table',
        link: 'p-link',
        quote: 'p-quote',
        image: 'p-image',
        codeBlock: 'p-code-block',
        inlineCode: 'p-inline-code',
        codeFrame: 'p-code-frame',
        codeCaption: 'p-code-caption',
        codeCopy: 'p-code-copy',
        lead: 'p-lead',
        callout: 'p-callout',
        calloutInfo: 'p-callout-info',
        calloutNote: 'p-callout-note',
        calloutTip: 'p-callout-tip',
        calloutWarning: 'p-callout-warning',
        calloutDanger: 'p-callout-danger',
      }
      const gallery = {
        root: 'g',
        grid: 'g-grid',
        card: 'g-card',
        cover: 'g-cover',
        body: 'g-body',
      }
      const everyPart = {
        name: 'every-part-app',
        design: {
          components: {
            code: { parts: { root: 'c', frame: 'c-frame', caption: 'c-caption', copy: 'c-copy' } },
            toc: { parts: { linkActive: 'toc-active' } },
            carousel: { parts: gallery },
            gallery: { parts: gallery },
            'event-calendar': {
              parts: {
                event: 'cal-event',
                day: 'cal-day',
                dayNumber: 'cal-day-number',
                columnHeader: 'cal-column-header',
                toolbar: 'cal-toolbar',
              },
            },
            'file-preview': { parts: { stage: 'fp-stage', toolbar: 'fp-toolbar' } },
            form: {
              parts: {
                title: 'f-title',
                description: 'f-description',
                body: 'f-body',
                label: 'f-label',
                input: 'f-input',
                submit: 'f-submit',
                error: 'f-error',
              },
            },
            kpi: { parts: { value: 'kpi-value' } },
            'language-switcher': { parts: { link: 'ls-link' } },
            list: {
              parts: {
                list: 'l-list',
                item: 'l-item',
                title: 'l-title',
                subtitle: 'l-subtitle',
                meta: 'l-meta',
              },
            },
            'record-field': { parts: prose },
            select: {
              parts: { trigger: 's-trigger', label: 's-label', icon: 's-icon', list: 's-list' },
            },
            sidebar: {
              parts: {
                inner: 'sb-inner',
                nav: 'sb-nav',
                groupLabel: 'sb-group-label',
                link: 'sb-link',
                badge: 'sb-badge',
              },
              states: { current: { link: 'sb-current' } },
            },
            stepper: {
              parts: { rail: 'st-rail', step: 'st-step', panel: 'st-panel', footer: 'st-footer' },
            },
            table: {
              parts: {
                caption: 't-caption',
                header: 't-header',
                row: 't-row',
                cell: 't-cell',
                chip: 't-chip',
              },
            },
            tabs: { parts: { list: 'tb-list', panel: 'tb-panel' } },
            text: { parts: prose },
            markdown: {
              parts: {
                ...prose,
                frame: 'md-frame',
                sidebar: 'md-sidebar',
                navGroup: 'md-nav-group',
                navGroupLabel: 'md-nav-group-label',
                navLink: 'md-nav-link',
                menuButton: 'md-menu-button',
                toc: 'md-toc',
                tocLinkActive: 'md-toc-active',
                article: 'md-article',
                articleHeader: 'md-article-header',
                articleActions: 'md-article-actions',
                articleLinks: 'md-article-links',
                lastUpdated: 'md-last-updated',
              },
              states: { current: { navLink: 'md-current' } },
            },
          },
        },
        pages: [codePage],
      }

      // WHEN: `sovrium validate` reads it
      const verdict = await validate(everyPart)

      // THEN: it passes, with nothing to say about a part name
      expect(verdict.exitCode).toBe(0)

      // AND: the server boots on it, and the parts named most recently still
      // reach their elements
      await startServerWithSchema(everyPart)
      await page.goto('/')
      await expect(page.locator('figure').first()).toHaveClass(/\bc-frame\b/)
      await expect(page.locator('[data-slot="code-block-copy-button"]').first()).toHaveClass(
        /\bc-copy\b/
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-020: a part a component does not have is refused under a state, as it is under parts',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the CONTROL — a code block whose copy button darkens on hover,
      // through a part the code block has
      await startServerWithSchema({
        name: 'state-parts-app',
        design: { components: { code: { states: { hover: { copy: 'opacity-100' } } } } },
        pages: [codePage],
      })
      await page.goto('/')
      await expect(page.locator('figure').first()).toBeVisible()

      // WHEN: the same state names a part a code block does not have
      const config = {
        name: 'state-typo-app',
        design: { components: { code: { states: { hover: { copyButton: 'opacity-100' } } } } },
        pages: [codePage],
      }

      // THEN: validate fails, naming the part and the parts a code block has
      const verdict = await validate(config)
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('copyButton')
      expect(verdict.output).toMatch(/\bcopy\b/)

      // AND: boot is refused the same way
      await expect(startServerWithSchema(config)).rejects.toThrow(/copyButton/)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-021: a text with `element: kbd` is drawn as a `<kbd>` and takes `text.elements.kbd`, not `text.elements.span`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a help page naming the key that closes a dialog, beside a plain
      // span of text, in an app that styles every kbd and every span apart
      await startServerWithSchema({
        name: 'keyboard-help-app',
        design: {
          components: {
            text: {
              parts: { root: 'help-text' },
              elements: { kbd: 'key-mark uppercase', span: 'span-mark italic' },
            },
          },
        },
        pages: [
          {
            name: 'help',
            path: '/',
            meta: { lang: 'en-US', title: 'Keyboard help', description: 'Shortcuts' },
            components: [
              {
                type: 'text',
                element: 'kbd',
                content: 'esc',
                props: { 'data-testid': 'close-key' },
              },
              {
                type: 'text',
                content: 'closes the dialog without saving',
                props: { 'data-testid': 'close-hint' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is read
      await page.goto('/')
      const key = page.getByTestId('close-key')
      const hint = page.getByTestId('close-hint')

      // THEN: the key is drawn as the element it names, not a span
      expect(await key.evaluate((element) => element.tagName)).toBe('KBD')

      // AND: the CONTROL — the element-less text is a span that takes the span
      // entry and the stylesheet paints it, so the span entry is live
      expect(await hint.evaluate((element) => element.tagName)).toBe('SPAN')
      expect(await classesOf(hint)).toEqual(expect.arrayContaining(['help-text', 'span-mark']))
      await expect(hint).toHaveCSS('font-style', 'italic')

      // AND: the key takes the kbd entry, painted by the stylesheet, and not
      // the span entry
      const keyClasses = await classesOf(key)
      expect(keyClasses).toEqual(expect.arrayContaining(['help-text', 'key-mark', 'uppercase']))
      expect(keyClasses).not.toContain('span-mark')
      await expect(key).toHaveCSS('text-transform', 'uppercase')
      await expect(key).not.toHaveCSS('font-style', 'italic')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-022: an author’s keyboard outline on a link or a button draws, and the engine’s own focus indicator stays where the author drew none',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a handbook page whose author draws a 2px outline, offset by
      // 3px, around the focused link and button, and leaves a second link and
      // a second button to the engine
      const outline =
        'focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-foreground'
      const handbook = (own: string | undefined) => ({
        name: 'handbook',
        path: '/',
        meta: { lang: 'en-US', title: 'Handbook', description: 'Team handbook' },
        components: [
          {
            type: 'link' as const,
            content: 'Read the guide',
            props: { href: '/guide', ...(own === undefined ? {} : { className: own }) },
          },
          {
            type: 'button' as const,
            children: ['Save draft'],
            props: own === undefined ? {} : { className: own },
          },
          { type: 'link' as const, content: 'Pricing', props: { href: '/pricing' } },
          { type: 'button' as const, children: ['Cancel'] },
        ],
      })
      await startServerWithSchema({ name: 'outline-app', pages: [handbook(outline)] })
      await page.goto('/')

      // WHEN: a keyboard user tabs to the link, then to the button
      // THEN: each draws the author's outline: solid, 2px, offset by 3px
      for (const target of [
        page.getByRole('link', { name: 'Read the guide' }),
        page.getByRole('button', { name: 'Save draft' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
        await expect(target).toHaveCSS('outline-offset', '3px')
      }

      // AND: where the author drew no outline, the engine's own indicator
      // still shows — an underline on the link, a ring on the button
      const pricing = page.getByRole('link', { name: 'Pricing' })
      await tabTo(page, pricing)
      expect(await pricing.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
        'underline'
      )
      const cancel = page.getByRole('button', { name: 'Cancel' })
      await tabTo(page, cancel)
      expect(await cancel.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')

      // AND: a mouse press draws no keyboard outline
      const save = page.getByRole('button', { name: 'Save draft' })
      await save.click()
      await expect(save).toBeFocused()
      await expect(save).not.toHaveCSS('outline-style', 'solid')

      // WHEN: the same outline is set once for the app, on every link and
      // every button
      await startServerWithSchema(
        {
          name: 'outline-app',
          design: {
            components: {
              link: { parts: { root: outline } },
              button: { parts: { root: outline } },
            },
          },
          pages: [handbook(undefined)],
        },
        { freshDatabase: true }
      )
      await page.goto('/')

      // THEN: the keyboard outline draws on the link and on the button
      for (const target of [
        page.getByRole('link', { name: 'Read the guide' }),
        page.getByRole('button', { name: 'Save draft' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
      }
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-023: the invalid state follows the refusal the form reports, not the browser’s constraint check',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio journal's sign-up, whose design marks a refused
      // control with a 4px border, and whose address and email are both
      // already taken by Ada
      await startServerWithSchema({
        name: 'studio-journal',
        design: {
          components: { form: { states: { invalid: { input: 'border-4 border-solid' } } } },
        },
        tables: [
          {
            id: 1,
            name: 'subscribers',
            fields: [
              { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
              { id: 2, name: 'slug', type: 'single-line-text' as const, unique: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'join',
            title: 'Get the journal',
            submitTo: { table: 'subscribers' },
            onSuccess: {
              type: 'successPage' as const,
              title: 'You are on the list',
              message: 'The next issue lands on the first Monday of the month.',
            },
            fields: [
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
              { kind: 'table-field' as const, column: 'slug', label: 'Address' },
            ],
          },
        ],
        pages: [
          {
            name: 'journal',
            path: '/journal',
            meta: { lang: 'en-US', title: 'Journal', description: 'The studio journal' },
            components: [{ type: 'form' as const, formRef: 'join' }],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO subscribers (email, slug) VALUES ('ada@analytical.example', 'ada-lovelace')"
      )

      // WHEN: the page loads, the required email still empty
      await page.goto('/journal')
      const email = page.getByLabel('Email')
      const address = page.getByLabel('Address')
      await expect(email).toBeVisible()

      // THEN: nothing has been refused, so no control wears the invalid style
      await expect(email).not.toHaveCSS('border-top-width', '4px')
      await expect(address).not.toHaveCSS('border-top-width', '4px')

      // WHEN: the visitor sends an address Ada already holds
      await email.fill('ada.king@analytical.example')
      await address.fill('ada-lovelace')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the refused address wears the invalid style, the accepted email does not
      await expect(address).toHaveAttribute('aria-invalid', 'true')
      await expect(address).toHaveCSS('border-top-width', '4px')
      await expect(email).not.toHaveCSS('border-top-width', '4px')

      // WHEN: she corrects the address and resends, now with Ada's email
      await address.fill('ada-king')
      await email.fill('ada@analytical.example')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the style left the address with its refusal, and marks the email
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toHaveCSS('border-top-width', '4px')
      await expect(address).not.toHaveAttribute('aria-invalid', 'true')
      await expect(address).not.toHaveCSS('border-top-width', '4px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-024: a link whose author or app removes the underline on keyboard focus is not underlined there and still shows the engine’s focus ring, and a link that says nothing keeps the engine’s focus underline',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that styles every link (so the engine's focus floor is
      // armed), a navigation link whose author never underlines it, at rest,
      // on hover or on keyboard focus, and a footer link that sets no focus
      // style of its own
      const header = (design: Record<string, unknown> | undefined, own: string | undefined) => ({
        name: 'studio-site',
        ...(design === undefined ? {} : { design }),
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Studio', description: 'A small design studio' },
            components: [
              {
                type: 'link' as const,
                content: 'Our work',
                props: { href: '/work', ...(own === undefined ? {} : { className: own }) },
              },
              { type: 'link' as const, content: 'Contact us', props: { href: '/contact' } },
            ],
          },
        ],
      })
      await startServerWithSchema(
        header(
          { components: { link: { parts: { root: 'font-medium' } } } },
          'no-underline hover:no-underline focus-visible:no-underline'
        )
      )

      // WHEN: the page renders
      await page.goto('/')
      const nav = page.getByRole('link', { name: 'Our work' })

      // THEN: the engine adds no focus underline the author's own class removed
      const navClasses = await classesOf(nav)
      expect(navClasses).toContain('focus-visible:no-underline')
      expect(navClasses).not.toContain('focus-visible:underline')

      // AND: on keyboard focus the link is still not underlined, and the
      // engine's focus ring still marks it, so keyboard focus stays visible
      await tabTo(page, nav)
      expect(await nav.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none')
      expect(await nav.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')

      // AND (control): the link that says nothing keeps the engine's focus underline
      const contact = page.getByRole('link', { name: 'Contact us' })
      expect(await classesOf(contact)).toContain('focus-visible:underline')
      await tabTo(page, contact)
      expect(await contact.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
        'underline'
      )

      // WHEN: the app's link recipe is underlined at rest and drops the
      // underline on keyboard focus, for every link
      await startServerWithSchema(
        header(
          {
            components: {
              link: {
                parts: { root: 'underline' },
                states: { focusVisible: { root: 'no-underline' } },
              },
            },
          },
          undefined
        ),
        { freshDatabase: true }
      )
      await page.goto('/')

      // THEN: both links are underlined at rest and neither is on keyboard
      // focus, where the engine's focus ring marks them instead
      for (const name of ['Our work', 'Contact us']) {
        const link = page.getByRole('link', { name })
        expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
          'underline'
        )
        expect(await classesOf(link)).not.toContain('focus-visible:underline')
        await tabTo(page, link)
        expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none')
        expect(await link.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')
      }
    }
  )
})

/** One page of the reach criteria below. */
const reachPage = (
  name: string,
  path: string,
  components: readonly Readonly<Record<string, unknown>>[]
) => ({
  name,
  path,
  meta: { lang: 'en-US', title: name, description: `The ${name} page` },
  components,
})

/** A computed style property of the first element a locator resolves. */
const styleOf = (locator: Locator, property: string): Promise<string> =>
  locator.evaluate(
    (element, name) => globalThis.getComputedStyle(element).getPropertyValue(name),
    property
  )

/**
 * The shadow layers of an element that draw a ring: a spread above zero in a
 * colour that is not transparent, as `{ color, spread }`. A focus ring and its
 * offset band are such layers; a soft drop shadow (no spread) is not.
 */
const ringLayersOf = (
  locator: Locator
): Promise<readonly { readonly color: string; readonly spread: number }[]> =>
  locator.evaluate((element) => {
    const shadow = globalThis.getComputedStyle(element).boxShadow
    if (shadow === 'none') return []
    return shadow.split(/,(?![^(]*\))/).flatMap((layer) => {
      const color = /^\s*((?:rgba?|oklch|oklab|color|hsla?)\([^)]*\))/.exec(layer)?.[1] ?? ''
      const lengths = layer
        .slice(color.length + layer.indexOf(color))
        .trim()
        .split(/\s+/)
        .map((length) => Number.parseFloat(length))
      const spread = lengths[3] ?? 0
      const transparent = /\/\s*0\)$|,\s*0\)$/.test(color) || color === ''
      return spread > 0 && !transparent ? [{ color, spread }] : []
    })
  })

/**
 * Waits until a focused element shows a focus indicator someone can see: an
 * outline with a width, a style and a colour that is not see-through, or a
 * ring (a shadow layer with a spread, in a colour that is not transparent).
 */
const expectVisibleFocusIndicator = async (target: Locator, name: string): Promise<void> => {
  await expect
    .poll(
      async () => {
        const outline = await target.evaluate((element) => {
          const style = globalThis.getComputedStyle(element)
          const colour = style.outlineColor
          const seeThrough = colour === 'transparent' || /\/\s*0\)$|,\s*0\)$/.test(colour)
          return (
            style.outlineStyle !== 'none' &&
            Number.parseFloat(style.outlineWidth) > 0 &&
            !seeThrough
          )
        })
        return outline || (await ringLayersOf(target)).length > 0
      },
      { message: `${name} shows where focus is` }
    )
    .toBe(true)
}

/**
 * Asserts that `earlier` and `later` are both in an element's class list, in
 * that order: the layer order the manual promises (the entry, then the node's
 * own `props.className`).
 */
const expectClassOrder = async (
  locator: Locator,
  earlier: string,
  later: string
): Promise<void> => {
  const tokens = ((await locator.getAttribute('class')) ?? '').split(/\s+/).filter(Boolean)
  expect(tokens, `class list of the element`).toContain(earlier)
  expect(tokens, `class list of the element`).toContain(later)
  expect(tokens.indexOf(earlier)).toBeLessThan(tokens.indexOf(later))
}

/** The gap between a trigger and the panel it opened, whichever side the panel is on. */
const gapBetween = async (
  trigger: Locator,
  panel: Locator
): Promise<{ readonly side: 'top' | 'bottom'; readonly gap: number }> => {
  const triggerBox = await trigger.boundingBox()
  const panelBox = await panel.boundingBox()
  expect(triggerBox, 'the trigger is drawn').not.toBeNull()
  expect(panelBox, 'the panel is drawn').not.toBeNull()
  const t = triggerBox as NonNullable<typeof triggerBox>
  const p = panelBox as NonNullable<typeof panelBox>
  return p.y + p.height <= t.y + 0.5
    ? { side: 'top', gap: Math.round((t.y - (p.y + p.height)) * 10) / 10 }
    : { side: 'bottom', gap: Math.round((p.y - (t.y + t.height)) * 10) / 10 }
}

test.describe('US-DESIGN-DESIGN-COMPONENTS: an entry reaches every instance of its type', () => {
  test(
    'APP-DESIGN-COMPONENTS-025: should apply the variant entry of a badge and an alert for the variant they render in, and the default entry when none is set, as for a button',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invoicing desk whose design draws every badge, alert and button
      // with a 2px rule, and widens it per variant: 3px by default, 5px for
      // destructive, 7px for success, 9px for warning
      await startServerWithSchema({
        name: 'invoice-desk',
        design: {
          components: {
            badge: {
              parts: { root: 'border-solid border-[2px]' },
              variants: {
                default: { root: 'border-[3px]' },
                destructive: { root: 'border-[5px]' },
                success: { root: 'border-[7px]' },
              },
            },
            alert: {
              parts: { root: 'border-solid border-[2px]' },
              variants: {
                default: { root: 'border-[3px]' },
                destructive: { root: 'border-[5px]' },
                warning: { root: 'border-[9px]' },
              },
            },
            button: {
              parts: { root: 'border-solid border-[2px]' },
              variants: {
                default: { root: 'border-[3px]' },
                destructive: { root: 'border-[5px]' },
              },
            },
          },
        },
        pages: [
          reachPage('invoices', '/', [
            { type: 'badge', badgeVariant: 'destructive', content: 'Overdue' },
            { type: 'badge', badgeVariant: 'success', content: 'Paid' },
            { type: 'badge', content: 'Draft' },
            {
              type: 'alert',
              alertVariant: 'destructive',
              title: 'Refused.',
              content: 'The card was declined.',
            },
            {
              type: 'alert',
              alertVariant: 'warning',
              title: 'Due soon.',
              content: 'Invoice 1043 is still unpaid.',
            },
            { type: 'alert', title: 'Sent.', content: 'Invoice 1044 went to the client.' },
            { type: 'button', variant: 'destructive', label: 'Delete invoice' },
            { type: 'button', label: 'Send reminder' },
          ]),
        ],
      })

      // WHEN: the accountant opens the invoices page
      await page.goto('/')
      const badge = (text: string) =>
        page.locator('[data-component-type="badge"]', { hasText: text })
      const alert = (text: string) =>
        page.locator('[data-component-type="alert"]', { hasText: text })

      // THEN: a destructive button takes its variant's width over the part's: the control
      await expect(page.getByRole('button', { name: 'Delete invoice' })).toHaveCSS(
        'border-top-width',
        '5px'
      )

      // AND: each badge takes the entry of the variant it renders in
      await expect(badge('Overdue')).toHaveCSS('border-top-width', '5px')
      await expect(badge('Paid')).toHaveCSS('border-top-width', '7px')

      // AND: each alert takes the entry of the variant it renders in
      await expect(alert('Refused.')).toHaveCSS('border-top-width', '5px')
      await expect(alert('Due soon.')).toHaveCSS('border-top-width', '9px')

      // AND: a badge, an alert and a button with no variant set render in the
      // default variant, and take its entry
      await expect(badge('Draft')).toHaveCSS('border-top-width', '3px')
      await expect(alert('Sent.')).toHaveCSS('border-top-width', '3px')
      await expect(page.getByRole('button', { name: 'Send reminder' })).toHaveCSS(
        'border-top-width',
        '3px'
      )

      // AND: the part's style still reaches them (the variant layers on it)
      await expect(badge('Overdue')).toHaveCSS('border-top-style', 'solid')
      await expect(alert('Refused.')).toHaveCSS('border-top-style', 'solid')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-026: should put the comments entry on the root of a thread and of a count, and the thread’s own classes after it',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order desk whose design squares every comments box and draws
      // it with a 3px rule, and whose order page also dashes that one thread
      await startServerWithSchema({
        name: 'order-desk',
        design: {
          components: {
            comments: { parts: { root: 'rounded-none border-solid border-[3px]' } },
            button: { parts: { root: 'rounded-none' } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            permissions: { read: 'all', create: 'all', comment: 'all' },
            comments: { guestComments: true, guestEmailRequired: false, moderation: 'auto' },
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          reachPage('order', '/', [
            {
              type: 'comments',
              table: 'orders',
              recordId: '1',
              title: 'Comments',
              props: { className: 'border-dashed' },
            },
            { type: 'comments', table: 'orders', recordId: '1', display: 'count' },
            { type: 'button', label: 'Ship order' },
          ]),
        ],
      })
      const created = await page.request.post('/api/tables/orders/records', {
        data: { fields: { title: 'Order 1043' } },
      })
      expect(created.status()).toBe(201)

      // WHEN: the page is served, before any script runs
      const html = await (await page.request.get('/')).text()
      const roots = [
        ...html.matchAll(/<(?:section|span)[^>]*data-component-type="comment(?:s|-count)"[^>]*>/g),
      ].map((match) => match[0])

      // THEN: both roots carry the entry in the server markup, the thread its own class too
      expect(roots).toHaveLength(2)
      for (const root of roots) expect(root).toContain('border-[3px]')
      expect(roots.filter((root) => root.includes('border-dashed'))).toHaveLength(1)

      // WHEN: a guest asks a question and the page is opened in a browser
      await page.goto('/')
      const posted = await page.request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Can the order ship on Monday?', guestName: 'Ada Lovelace' },
        headers: { origin: new URL(page.url()).origin },
      })
      expect(posted.status()).toBeLessThan(300)
      await page.reload()
      const thread = page.locator('[data-component-type="comments"]', { hasText: 'Comments' })
      await expect(thread.getByText('Can the order ship on Monday?')).toBeVisible()

      // THEN: the mounted thread keeps the entry, then its own class, on its root
      await expectClassOrder(thread, 'border-[3px]', 'border-dashed')
      await expect(thread).toHaveCSS('border-top-width', '3px')
      await expect(thread).toHaveCSS('border-top-style', 'dashed')
      await expect(thread).toHaveCSS('border-top-left-radius', '0px')

      // AND: the count's root takes the entry too
      const count = page.locator('[data-island="comment-count"]')
      await expect(count).toHaveCount(1)
      await expect(count).toHaveCSS('border-top-width', '3px')

      // AND: the button beside them still takes its own entry
      await expect(page.getByRole('button', { name: 'Ship order' })).toHaveCSS(
        'border-top-left-radius',
        '0px'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-027: should put the progress and skeleton entries on their roots, before their own classes, so a track painted in `muted` can be recoloured',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an import screen on an app whose quiet surfaces are white, so the
      // empty part of a progress bar and every skeleton block would be white on
      // white; the design paints the track and the blocks a light grey
      await startServerWithSchema({
        name: 'import-screen',
        design: {
          colors: { muted: '#ffffff' },
          components: {
            progress: { parts: { root: '[&_[data-slot=progress-track]]:bg-[#e5e5e5] max-w-md' } },
            skeleton: { parts: { root: 'bg-[#e5e5e5]' } },
            badge: { parts: { root: 'rounded-none' } },
          },
        },
        pages: [
          reachPage('import', '/', [
            {
              type: 'progress',
              progressValue: 60,
              showLabel: true,
              props: { label: 'Import', className: 'mt-6' },
            },
            {
              type: 'skeleton',
              skeletonWidth: '200px',
              skeletonHeight: '20px',
              props: { className: 'mt-4' },
            },
            { type: 'badge', content: 'Importing' },
          ]),
        ],
      })

      // WHEN: the operator watches the import
      await page.goto('/')
      const progress = page.locator('[data-slot="progress"]')
      const skeleton = page.locator('.animate-pulse')
      await expect(progress).toHaveCount(1)
      await expect(skeleton).toHaveCount(1)

      // THEN: each root carries its entry, then its own class
      await expectClassOrder(progress, 'max-w-md', 'mt-6')
      await expectClassOrder(skeleton, 'bg-[#e5e5e5]', 'mt-4')

      // AND: the track and the block are grey, not the white `muted`
      await expect(progress.locator('[data-slot="progress-track"]')).toHaveCSS(
        'background-color',
        'rgb(229, 229, 229)'
      )
      await expect(skeleton).toHaveCSS('background-color', 'rgb(229, 229, 229)')

      // AND: the badge beside them still takes its entry
      await expect(page.locator('[data-component-type="badge"]')).toHaveCSS(
        'border-top-left-radius',
        '0px'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-028: should draw a field specimen as a `field-specimen`, with its entry and then its own classes on its root',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a brand kit's form page showing how a customer name field looks,
      // whose design frames every specimen with a 3px rule and squares every
      // input, and whose page pads this specimen
      await startServerWithSchema({
        name: 'brand-kit',
        design: {
          components: {
            input: { parts: { root: 'rounded-none' } },
            'field-specimen': { parts: { root: 'border-solid border-[3px]' } },
          },
        },
        pages: [
          reachPage('fields', '/', [
            {
              type: 'field-specimen',
              fieldType: 'single-line-text',
              label: 'Customer',
              props: { className: 'p-6' },
            },
            { type: 'input', props: { name: 'customer', placeholder: 'Ada Lovelace' } },
          ]),
        ],
      })

      // WHEN: the designer opens the page
      await page.goto('/')
      const specimen = page.locator('[data-field-specimen="single-line-text"]')
      await expect(specimen).toHaveCount(1)

      // THEN: the specimen names itself for what it is
      await expect(specimen).toHaveAttribute('data-component-type', 'field-specimen')

      // AND: its root carries the entry, then its own class
      await expectClassOrder(specimen, 'border-[3px]', 'p-6')
      await expect(specimen).toHaveCSS('border-top-width', '3px')
      await expect(specimen).toHaveCSS('padding-top', '24px')

      // AND: the plain input still takes the input entry
      await expect(page.getByPlaceholder('Ada Lovelace')).toHaveCSS('border-top-left-radius', '0px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-029: should define a colour token for a role with a value, following a ramp step when it names one, and its dark value in dark mode',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a publisher whose ink is a role with a literal value and a dark
      // value, whose accent ink follows a plum ramp step, and whose brand colour
      // is declared in the palette (the control)
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', brand: '#0b6b6b' },
          darkColors: { brand: '#5fd4d4' },
          ramps: { plum: { '500': '#8a1c7c' } },
          colorRoles: {
            ink: {
              value: '#123d82',
              dark: '#9fb8e8',
              usage: 'Body links and rules. Never a fill.',
            },
            'accent-ink': { value: 'plum-500', usage: 'Pull quotes only.' },
          },
        },
        pages: [
          reachPage('article', '/', [
            {
              type: 'text',
              element: 'p',
              content: 'Read the full report',
              props: { className: 'text-ink border-4 border-solid border-ink' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'The harbour reopened in spring.',
              props: { className: 'text-accent-ink' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'Subscribe',
              props: { className: 'text-brand border-4 border-solid border-brand' },
            },
          ]),
        ],
      })

      // WHEN: a reader opens the article in light mode
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      const paragraph = (text: string) => page.locator('p', { hasText: text })

      // THEN: the palette colour paints, the control
      await expect(paragraph('Subscribe')).toHaveCSS('color', 'rgb(11, 107, 107)')

      // AND: the literal role paints its text and its border
      await expect(paragraph('Read the full report')).toHaveCSS('color', 'rgb(18, 61, 130)')
      await expect(paragraph('Read the full report')).toHaveCSS(
        'border-top-color',
        'rgb(18, 61, 130)'
      )

      // AND: the ramp role paints in the step it follows
      await expect(paragraph('The harbour reopened in spring.')).toHaveCSS(
        'color',
        'rgb(138, 28, 124)'
      )

      // WHEN: a reader opens it with a dark system preference
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')

      // THEN: the palette colour paints its dark value, the control that dark mode is on
      await expect(paragraph('Subscribe')).toHaveCSS('color', 'rgb(95, 212, 212)')

      // AND: the literal role paints its dark value
      await expect(paragraph('Read the full report')).toHaveCSS('color', 'rgb(159, 184, 232)')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-030: should compile the entries of the types the app draws, on any page, and none of an entry whose type nothing draws',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual brochure site that places headings, links and a date
      // picker, with a brand kit carrying entries for those types and for three
      // types no page draws (a kanban, a matrix, a gallery), each entry with a
      // padding of its own
      await startServerWithSchema({
        name: 'harbour-brochure',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
        },
        design: {
          components: {
            text: { parts: { root: 'pt-[13px]' } },
            link: { parts: { root: 'pt-[17px]' } },
            'date-picker': { parts: { root: 'pt-[19px]' } },
            kanban: { parts: { root: 'pt-[23px]' } },
            matrix: { parts: { root: 'pt-[29px]' } },
            gallery: { parts: { root: 'pt-[31px]' } },
          },
        },
        pages: [
          reachPage('home', '/', [
            { type: 'text', element: 'h1', content: 'Harbour tours' },
            { type: 'link', content: 'Book a tour', props: { href: '/book' } },
          ]),
          reachPage('book', '/book', [
            { type: 'text', element: 'h1', content: 'Book a tour' },
            { type: 'date-picker', props: { name: 'day' } },
          ]),
        ],
      })

      // WHEN: a visitor opens the home page, then the booking page
      await page.goto('/en/')
      await expect(page.getByRole('heading', { name: 'Harbour tours' })).toHaveCSS(
        'padding-top',
        '13px'
      )
      const stylesheet = await page.evaluate(async () => {
        const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*=".css"]')
        return link === null ? '' : (await fetch(link.href)).text()
      })

      // THEN: the stylesheet carries the entries of the types the pages place,
      // the date picker's included though the home page does not draw it
      expect(stylesheet).toContain('pt-\\[13px\\]')
      expect(stylesheet).toContain('pt-\\[17px\\]')
      expect(stylesheet).toContain('pt-\\[19px\\]')

      // AND: none of the entries for types nothing draws
      expect(stylesheet).not.toContain('pt-\\[23px\\]')
      expect(stylesheet).not.toContain('pt-\\[29px\\]')
      expect(stylesheet).not.toContain('pt-\\[31px\\]')

      // AND: the date picker, drawn in the browser, is styled by its entry
      await page.goto('/en/book')
      await expect(page.locator('[data-component-type="date-picker"]').first()).toHaveCSS(
        'padding-top',
        '19px'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-031: should not copy into a page of a multilingual app the entries of types it does not draw',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same bilingual brochure, its brand kit carrying an entry for a
      // kanban no page draws beside the heading's entry
      await startServerWithSchema({
        name: 'harbour-brochure',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
        },
        design: {
          components: {
            text: { parts: { root: 'tracking-[0.013em]' } },
            kanban: { parts: { root: 'tracking-[0.023em] gap-[23px]' } },
          },
        },
        pages: [
          reachPage('home', '/', [{ type: 'text', element: 'h1', content: 'Harbour tours' }]),
        ],
      })

      // WHEN: the English home page is served
      const html = await (await page.request.get('/en/')).text()

      // THEN: the heading carries its entry, so the page does carry entry classes
      expect(html).toContain('tracking-[0.013em]')

      // AND: nothing in the page repeats the kanban's entry
      expect(html).not.toContain('tracking-[0.023em]')
      expect(html).not.toContain('gap-[23px]')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-032: should style the buttons, toggle group and menu the engine draws in a calendar, a filter bar and a spreadsheet with the shared entries, under the host’s own part',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an events office whose design draws every button with a solid 3px
      // rule, spaces every toggle group, squares every menu, and dashes the
      // buttons of the calendar's toolbar through the calendar's own part
      await startServerWithSchema({
        name: 'events-office',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        design: {
          components: {
            button: { parts: { root: 'border-solid border-[3px]' } },
            'toggle-group': { parts: { root: 'gap-[6px]' } },
            'context-menu': { parts: { root: 'rounded-none' } },
            'event-calendar': { parts: { toolbar: '[&_[data-slot=button]]:border-dashed' } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'events',
            permissions: { read: 'all', create: 'all' },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'starts_at', type: 'datetime' },
            ],
          },
          {
            id: 2,
            name: 'items',
            permissions: { read: 'all' },
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'decimal' },
            ],
          },
          {
            id: 3,
            name: 'budgets',
            permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'workbook', type: 'sheet' },
            ],
          },
        ],
        pages: [
          reachPage('calendar', '/', [
            { type: 'button', label: 'New event' },
            {
              type: 'event-calendar',
              dataSource: { table: 'events' },
              dateField: 'starts_at',
              labelField: 'title',
              defaultView: 'month',
            },
          ]),
          reachPage('filters', '/filters', [
            {
              type: 'filter-bar',
              publishes: { bindTo: 'items-filter' },
              fields: [{ name: 'amount', label: 'Amount', kind: 'number' }],
            },
            {
              type: 'table',
              dataSource: { table: 'items', bindTo: 'items-filter', sharedFilter: {} },
            },
          ]),
          reachPage('budget', '/budgets/:id', [
            { type: 'spreadsheet', table: 'budgets', record: '$param.id', field: 'workbook' },
          ]),
        ],
      })

      // WHEN: the coordinator opens the calendar
      await page.goto('/')

      // THEN: the placed button takes the button entry, the control
      await expect(page.getByRole('button', { name: 'New event' })).toHaveCSS(
        'border-top-width',
        '3px'
      )

      // AND: the toolbar's buttons take the button entry, and the calendar's own
      // part still wins the style it sets
      const calendar = page.locator('[data-component-type="event-calendar"]')
      for (const name of ['Previous period', 'Next period', 'Today']) {
        const button = calendar.getByRole('button', { name })
        await expect(button).toHaveCSS('border-top-width', '3px')
        await expect(button).toHaveCSS('border-top-style', 'dashed')
      }

      // AND: the view switcher takes the toggle-group entry
      await expect(calendar.locator('[data-slot="toggle-group"]')).toHaveCSS('column-gap', '6px')

      // WHEN: an analyst opens the filter bar's panel
      await page.goto('/filters')
      const add = page.getByRole('button', { name: 'Add filter' })
      await add.click()
      const panel = page.getByRole('dialog', { name: 'Add filter' })
      await expect(panel).toBeVisible()

      // THEN: « Add filter » and the panel's « Add a condition » take the button entry
      await expect(add).toHaveCSS('border-top-width', '3px')
      await expect(panel.getByRole('button', { name: 'Add a condition' })).toHaveCSS(
        'border-top-width',
        '3px'
      )

      // WHEN: the finance lead signs in and opens a budget
      await createAuthenticatedAdmin({
        email: 'ines.morel@harbour-events.example',
        password: 'HarbourEvents-Ines-2027!',
        name: 'Inès Morel',
      })
      const created = await page.request.post('/api/tables/budgets/records', {
        data: { fields: { name: 'Spring season' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      await page.goto(`/budgets/${id}`)
      const sheet = page.locator('[data-component-type="spreadsheet"]')

      // THEN: Find, Format and Data take the button entry
      for (const name of ['Find', 'Format', 'Data']) {
        await expect(sheet.getByRole('button', { name, exact: true })).toHaveCSS(
          'border-top-width',
          '3px'
        )
      }

      // AND: the open Format menu takes the context-menu entry
      await sheet.getByRole('button', { name: 'Format', exact: true }).click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu).toHaveCSS('border-top-left-radius', '0px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-033: should mark the side a date picker’s and a filter bar’s panel opened on, so one entry gives the same gap above and below',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bookings page whose date picker and filter bar sit under a tall
      // introduction, and whose design keeps each panel 8px from its trigger on
      // the side it opens on
      const gap =
        '[&_[data-slot=popover-content]]:data-[side=top]:mb-2 [&_[data-slot=popover-content]]:data-[side=bottom]:mt-2'
      await startServerWithSchema({
        name: 'harbour-bookings',
        design: {
          components: {
            'date-picker': { parts: { root: gap } },
            'filter-bar': { parts: { root: gap } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'bookings',
            permissions: { read: 'all' },
            fields: [
              { id: 1, name: 'guest', type: 'single-line-text' },
              { id: 2, name: 'party_size', type: 'decimal' },
            ],
          },
        ],
        pages: [
          reachPage('day', '/', [
            { type: 'container', props: { className: 'h-[700px]' } },
            { type: 'date-picker', props: { name: 'day' } },
          ]),
          reachPage('bookings', '/bookings', [
            { type: 'container', props: { className: 'h-[700px]' } },
            {
              type: 'filter-bar',
              publishes: { bindTo: 'bookings-filter' },
              fields: [{ name: 'party_size', label: 'Party size', kind: 'number' }],
            },
            {
              type: 'table',
              dataSource: { table: 'bookings', bindTo: 'bookings-filter', sharedFilter: {} },
            },
          ]),
        ],
      })

      for (const { path, trigger, panelOf } of [
        {
          path: '/',
          trigger: (on: Page) =>
            on.locator('[data-component-type="date-picker"]').getByRole('button').first(),
          panelOf: (on: Page) => on.locator('[data-slot="popover-content"]'),
        },
        {
          path: '/bookings',
          trigger: (on: Page) => on.getByRole('button', { name: 'Add filter' }),
          panelOf: (on: Page) => on.getByRole('dialog', { name: 'Add filter' }),
        },
      ]) {
        // WHEN: the panel opens in a short window, with no room under its trigger
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(path)
        await trigger(page).scrollIntoViewIfNeeded()
        await trigger(page).click()
        const above = panelOf(page)
        await expect(above).toBeVisible()
        await expect.poll(async () => (await gapBetween(trigger(page), above)).side).toBe('top')

        // THEN: it says it opened above, and sits 8px from its trigger
        await expect(above).toHaveAttribute('data-side', 'top')
        expect((await gapBetween(trigger(page), above)).gap).toBeCloseTo(8, 0)

        // WHEN: it opens in a tall window, with room under its trigger
        await page.setViewportSize({ width: 1280, height: 1400 })
        await page.goto(path)
        await trigger(page).click()
        const below = panelOf(page)
        await expect(below).toBeVisible()
        await expect.poll(async () => (await gapBetween(trigger(page), below)).side).toBe('bottom')

        // THEN: it says it opened below, and sits 8px from its trigger
        await expect(below).toHaveAttribute('data-side', 'bottom')
        expect((await gapBetween(trigger(page), below)).gap).toBeCloseTo(8, 0)
      }
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-034: should let an entry win without `!` over the engine’s placement styles of a button in a container, a marquee row and a matrix table’s row line',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an operations wiki whose design makes every button 56px tall,
      // starts every marquee row at its start edge, and draws every matrix row
      // line in its muted grey, over three engine styles that set the same things
      await startServerWithSchema({
        name: 'ops-wiki',
        design: {
          colors: { border: '#1b1614', 'muted-foreground': '#6b6765' },
          components: {
            button: { parts: { root: 'min-h-[56px]' } },
            marquee: {
              parts: {
                root: '[&_[data-marquee-group]]:justify-start [&_[data-marquee-group]]:min-w-0',
              },
            },
            matrix: { parts: { root: '[&_tr]:border-b [&_tr]:border-muted-foreground' } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'teams',
            permissions: { read: 'all', create: 'all' },
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'services',
            permissions: { read: 'all', create: 'all' },
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
          {
            id: 3,
            name: 'ownerships',
            permissions: { read: 'all', create: 'all' },
            fields: [
              {
                id: 1,
                name: 'team',
                type: 'relationship',
                relatedTable: 'teams',
                relationType: 'many-to-one',
              },
              {
                id: 2,
                name: 'service',
                type: 'relationship',
                relatedTable: 'services',
                relationType: 'many-to-one',
              },
              { id: 3, name: 'ops', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          reachPage('home', '/', [
            { type: 'button', label: 'Page the on-call' },
            { type: 'container', children: [{ type: 'button', label: 'Open the runbook' }] },
            {
              type: 'marquee',
              children: [
                { type: 'text', element: 'p', content: 'Database maintenance Sunday 02:00' },
                { type: 'text', element: 'p', content: 'Records API on the new cluster' },
              ],
            },
            {
              type: 'matrix',
              dataSource: {
                nodes: [
                  { table: 'teams', kind: 'team', labelField: 'name' },
                  { table: 'services', kind: 'service', labelField: 'name' },
                ],
                edges: [
                  { table: 'ownerships', fromField: 'team', toField: 'service', opsField: 'ops' },
                ],
              },
              rows: { kinds: ['service'] },
              columns: { kinds: ['team'] },
              cell: { glyph: 'ops-label', opsField: 'ops' },
              label: 'Who works on what',
            },
          ]),
        ],
      })
      const create = async (table: string, fields: Readonly<Record<string, unknown>>) => {
        const response = await page.request.post(`/api/tables/${table}/records`, {
          data: { fields },
        })
        expect(response.status(), await response.text()).toBe(201)
        return ((await response.json()) as { id: string | number }).id
      }
      const finance = await create('teams', { name: 'Finance' })
      const operations = await create('teams', { name: 'Operations' })
      const database = await create('services', { name: 'Database' })
      const recordsApi = await create('services', { name: 'Records API' })
      await create('ownerships', { team: finance, service: recordsApi, ops: 'read' })
      await create('ownerships', { team: operations, service: database, ops: 'read' })

      // WHEN: the on-call engineer opens the wiki
      await page.goto('/')

      // THEN: the button inside the container is as tall as the one outside it
      await expect(page.getByRole('button', { name: 'Page the on-call' })).toHaveCSS(
        'min-height',
        '56px'
      )
      await expect(page.getByRole('button', { name: 'Open the runbook' })).toHaveCSS(
        'min-height',
        '56px'
      )

      // AND: the marquee row starts at its start edge with no minimum width.
      // The row is as wide as its items once its minimum goes, so no item's
      // position tells a start row from the engine's spaced one: the computed
      // alignment does. Chromium reports a computed `flex-start` as
      // `flow-start`; either spelling is the start edge, and the engine's own
      // `space-around` is neither.
      const group = page.locator('[data-marquee-group]').first()
      await expect
        .poll(() => styleOf(group, 'justify-content'), { message: 'the marquee row alignment' })
        .toMatch(/^(?:flex|flow)-start$/)
      await expect(group).toHaveCSS('min-width', '0px')

      // AND: each matrix table row shows the row's grey line, which no cell covers
      const twin = page.locator('table[data-matrix-twin]')
      const row = twin.locator('tbody tr').first()
      await expect(row).toHaveCSS('border-bottom-color', 'rgb(107, 103, 101)')
      const cell = row.locator('th, td').first()
      const cellLine = {
        width: await styleOf(cell, 'border-bottom-width'),
        color: await styleOf(cell, 'border-bottom-color'),
      }
      expect(
        cellLine.width === '0px' || cellLine.color === 'rgb(107, 103, 101)',
        `a cell draws its own line: ${JSON.stringify(cellLine)}`
      ).toBe(true)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-035: should carry the entry, then the own classes, on the root of a switch, a calendar, a select and an accordion in the page as served, before any script runs, as once mounted',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a booking page whose design draws a 3px rule around every switch,
      // calendar, select and accordion, and whose page dashes each of them: a
      // control drawn as a placeholder until it mounts (switch, calendar), a
      // control the server already draws for real (select), and a disclosure
      // (accordion)
      const entry = 'border-solid border-[3px]'
      await startServerWithSchema({
        name: 'room-booking',
        design: {
          components: {
            switch: { parts: { root: entry } },
            calendar: { parts: { root: entry } },
            select: { parts: { root: entry } },
            accordion: { parts: { root: entry } },
          },
        },
        pages: [
          reachPage('book', '/', [
            {
              type: 'switch',
              props: { name: 'projector', label: 'Projector', className: 'border-dashed' },
            },
            { type: 'calendar', props: { className: 'border-dashed' } },
            {
              type: 'select',
              options: [
                { label: 'Harbour room', value: 'harbour' },
                { label: 'Garden room', value: 'garden' },
              ],
              props: { name: 'room', label: 'Room', className: 'border-dashed' },
            },
            {
              type: 'accordion',
              accordionType: 'single',
              props: { className: 'border-dashed' },
              children: [
                {
                  type: 'container',
                  props: { id: 'catering' },
                  content: { title: 'Catering', body: 'Coffee and pastries at 9:00.' },
                },
              ],
            },
          ]),
        ],
      })
      const types = ['switch', 'calendar', 'select', 'accordion'] as const

      // WHEN: the page is served, before any script runs
      const html = await (await page.request.get('/')).text()

      // THEN: each type's root in the server markup (its island host, or the
      // first element drawn inside it) carries the entry, then its own class
      for (const type of types) {
        const host = new RegExp(
          `<div[^>]*data-component-type="${type}"[^>]*>\\s*(<[a-z][a-z0-9-]*[^>]*>)?`
        ).exec(html)
        expect(host, `the ${type} is drawn in the server markup`).not.toBeNull()
        const [hostTag = '', firstChild = ''] = host ?? []
        const ordered = [hostTag.slice(0, hostTag.indexOf('>') + 1), firstChild].some((tag) => {
          const tokens = (/\bclass="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
          const at = tokens.indexOf('border-[3px]')
          return at !== -1 && at < tokens.indexOf('border-dashed')
        })
        expect(ordered, `the ${type}'s server root carries the entry, then its own class`).toBe(
          true
        )
      }

      // WHEN: the page is opened in a browser and every island mounts
      await page.goto('/')
      await expect(page.getByText('Catering')).toBeVisible()

      // THEN: each mounted root still carries the entry, then its own class
      for (const type of types) {
        const mounted = page
          .locator(`[data-component-type="${type}"]`)
          .locator('xpath=descendant-or-self::*[contains(@class, "border-dashed")]')
          .first()
        await expectClassOrder(mounted, 'border-[3px]', 'border-dashed')
      }
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-036: should apply a badge’s mode entry after its tone entry, the mode winning where both set the same thing',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shipping board whose design squares every success badge with
      // a 7px rule, and draws every status badge with a 5px rule
      await startServerWithSchema({
        name: 'shipping-board',
        design: {
          components: {
            badge: {
              parts: { root: 'border-solid border-[2px]' },
              variants: {
                success: { root: 'rounded-none border-[7px]' },
                status: { root: 'border-[5px]' },
              },
            },
          },
        },
        pages: [
          reachPage('shipments', '/', [
            { type: 'badge', variant: 'status', status: 'Live', props: { 'data-testid': 'live' } },
            {
              type: 'badge',
              badgeVariant: 'success',
              variant: 'status',
              status: 'Shipped',
              props: { 'data-testid': 'shipped' },
            },
            {
              type: 'badge',
              badgeVariant: 'success',
              content: 'Paid',
              props: { 'data-testid': 'paid' },
            },
          ]),
        ],
      })

      // WHEN: the dispatcher opens the shipments page
      await page.goto('/')

      // THEN: a status badge with no tone takes its mode's entry
      await expect(page.getByTestId('live')).toHaveCSS('border-top-width', '5px')

      // AND: a success status badge takes both: its tone's corners, and its
      // mode's rule where the two disagree
      const shipped = page.getByTestId('shipped')
      await expect(shipped).toHaveCSS('border-top-width', '5px')
      await expect(shipped).toHaveCSS('border-top-left-radius', '0px')

      // AND: a success badge in no mode keeps its tone's entry alone
      await expect(page.getByTestId('paid')).toHaveCSS('border-top-width', '7px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-037: should refuse a colour role whose name is not a colour name, by validate and at boot, naming it',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a publisher whose ink role was typed with a capital and a space,
      // and a second one whose name carries punctuation and further text
      const typed = {
        name: 'publisher',
        design: { colorRoles: { 'Brand Ink': { value: '#123d82', usage: 'Body links.' } } },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      }
      const punctuated = {
        ...typed,
        design: { colorRoles: { 'ink;} p{color:#ff0000': { value: '#123d82' } } },
      }

      // WHEN: `sovrium validate` reads each
      for (const [config, name] of [
        [typed, 'Brand Ink'],
        [punctuated, 'ink;} p{color:#ff0000'],
      ] as const) {
        const verdict = await validate(config)

        // THEN: it fails, naming the role and the shape a colour name has
        expect(verdict.exitCode, name).not.toBe(0)
        expect(verdict.output, name).toContain(`'${name}'`)
        expect(verdict.output, name).toContain('kebab-case')
      }

      // AND: the server refuses to boot on it, naming it
      await expect(startServerWithSchema(punctuated)).rejects.toThrow(/ink;\} p\{color/)

      // WHEN: the role is named as a colour name — THE CONTROL that the refusal
      // is about the name, not about a role with a value
      const corrected = {
        ...typed,
        design: { colorRoles: { 'brand-ink': { value: '#123d82', usage: 'Body links.' } } },
        pages: [
          reachPage('article', '/', [
            { type: 'text', content: 'Read the report', props: { className: 'text-brand-ink' } },
          ]),
        ],
      }

      // THEN: validate passes, the server boots, and the role paints its colour
      expect((await validate(corrected)).exitCode).toBe(0)
      await startServerWithSchema(corrected)
      await page.goto('/')
      await expect(page.getByText('Read the report')).toHaveCSS('color', 'rgb(18, 61, 130)')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-038: should refuse a ramp step that leads back to itself, by validate and at boot, naming the loop',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a publisher whose plum step follows the berry step, which follows
      // the plum step, and whose accent ink follows the plum step
      const looping = {
        name: 'publisher',
        design: {
          ramps: { plum: { '500': 'berry-500' }, berry: { '500': 'plum-500' } },
          colorRoles: { 'accent-ink': { value: 'plum-500', usage: 'Pull quotes only.' } },
        },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      }

      // WHEN: `sovrium validate` reads it
      const verdict = await validate(looping)

      // THEN: it fails, naming the steps of the loop in order
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('plum-500 → berry-500 → plum-500')

      // AND: the server refuses to boot on it
      await expect(startServerWithSchema(looping)).rejects.toThrow(/berry-500/)

      // WHEN: the berry step ends at a colour — THE CONTROL that a chain of two
      // steps is accepted
      const ended = {
        ...looping,
        design: {
          ...looping.design,
          ramps: { plum: { '500': 'berry-500' }, berry: { '500': '#8a1c7c' } },
        },
      }

      // THEN: validate passes
      expect((await validate(ended)).exitCode).toBe(0)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-039: should paint a role’s dark value for a palette colour with no dark value, and refuse a role with only a dark value on a name the palette does not declare',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a publisher whose palette declares its brand colour with no dark
      // value, and whose brand role gives it one
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', brand: '#0b6b6b' },
          colorRoles: { brand: { dark: '#5fd4d4', usage: 'Calls to action.' } },
        },
        pages: [
          reachPage('article', '/', [
            { type: 'text', content: 'Subscribe', props: { className: 'text-brand' } },
          ]),
        ],
      })
      const subscribe = page.getByText('Subscribe')

      // WHEN: a reader opens the article in light mode
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')

      // THEN: the palette's own value paints
      await expect(subscribe).toHaveCSS('color', 'rgb(11, 107, 107)')

      // WHEN: a reader opens it with a dark system preference
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')

      // THEN: the role's dark value paints, the palette having none
      await expect(subscribe).toHaveCSS('color', 'rgb(95, 212, 212)')

      // WHEN: a role carries only a dark value on a name the palette does not declare
      const darkOnly = {
        name: 'publisher',
        design: {
          colors: { brand: '#0b6b6b' },
          colorRoles: { ink: { dark: '#9fb8e8', usage: 'Body links.' } },
        },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      }
      const verdict = await validate(darkOnly)

      // THEN: it is refused as a role naming a colour the palette does not declare
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain("'ink'")
      expect(verdict.output).toContain('design.colors')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-040: should tint an alert with the colour a role defines for its tone, as it is tinted by a palette colour',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a publisher whose palette declares its success colour, and whose
      // warning colour is defined by a role only
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { success: '#15803d' },
          colorRoles: { warning: { value: '#b45309', usage: 'Deadlines close to passing.' } },
        },
        pages: [
          reachPage('article', '/', [
            {
              type: 'alert',
              props: { variant: 'success' },
              title: 'Printed.',
              content: 'The winter issue is at the printer.',
            },
            {
              type: 'alert',
              props: { variant: 'warning' },
              title: 'Due soon.',
              content: 'The spring issue goes to print on Friday.',
            },
          ]),
        ],
      })

      // WHEN: a reader opens the article
      await page.goto('/')
      const alert = (title: string) => page.getByRole('alert').filter({ hasText: title })

      // THEN: the success alert is tinted with the palette colour, the control
      await expect(alert('Printed.')).toHaveCSS('border-top-color', 'rgb(21, 128, 61)')

      // AND: the warning alert is tinted with the warning colour the role defines
      await expect(alert('Due soon.')).toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-041: should tint an alert whose `alertVariant` names a colour the design declares, as it tints one whose `props.variant` names it',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a facilities desk whose palette declares its warning colour and
      // the light ground under it, with three alerts: one in the documented
      // `alertVariant`, one naming the tone in `props.variant`, and one naming none
      await startServerWithSchema({
        name: 'facilities-desk',
        design: { colors: { warning: '#b45309', 'warning-light': '#fef3c7' } },
        pages: [
          reachPage('notices', '/', [
            {
              type: 'alert',
              alertVariant: 'warning',
              title: 'Badge renewal due.',
              content: 'Office badges expire on the 31st.',
            },
            {
              type: 'alert',
              props: { variant: 'warning' },
              title: 'Lift out of service.',
              content: 'Use the east stairs until Thursday.',
            },
            {
              type: 'alert',
              title: 'Kitchen restocked.',
              content: 'Fresh coffee on the second floor.',
            },
          ]),
        ],
      })

      // WHEN: a member reads the notices
      await page.goto('/')
      const alert = (title: string) => page.getByRole('alert').filter({ hasText: title })

      // THEN: the alert naming the tone in `props.variant` is tinted: the control
      await expect(alert('Lift out of service.')).toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
      await expect(alert('Lift out of service.')).toHaveCSS(
        'background-color',
        'rgb(254, 243, 199)'
      )

      // AND: the alert naming it in `alertVariant` takes the same tint
      await expect(alert('Badge renewal due.')).toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
      await expect(alert('Badge renewal due.')).toHaveCSS('background-color', 'rgb(254, 243, 199)')

      // AND: the alert naming no tone draws untinted
      await expect(alert('Kitchen restocked.')).toBeVisible()
      await expect(alert('Kitchen restocked.')).not.toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
      await expect(alert('Kitchen restocked.')).not.toHaveCSS(
        'background-color',
        'rgb(254, 243, 199)'
      )
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-042: should let a card and a KPI entry’s padding win without `!` over the engine’s block padding, with a footer too, and a card’s own `className` win over the entry',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a finance dashboard whose design pads every card and every KPI
      // tile 24px on all four sides, with a card that has a footer, a card that
      // has none, a card padding itself 32px through its own `className`, and a
      // KPI tile counting open invoices
      await startServerWithSchema({
        name: 'finance-dashboard',
        design: {
          components: {
            card: { parts: { root: 'p-6' } },
            kpi: { parts: { root: 'p-6' } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            permissions: { read: 'all', create: 'all' },
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        pages: [
          reachPage('dashboard', '/', [
            {
              type: 'card',
              title: 'Quarterly revenue',
              props: { 'data-testid': 'revenue-card' },
              children: [{ type: 'text', content: 'Up 12% on the last quarter.' }],
              footer: [{ type: 'button', label: 'Open the report' }],
            },
            {
              type: 'card',
              props: { 'data-testid': 'notes-card' },
              children: [{ type: 'text', content: 'Two suppliers asked for earlier payment.' }],
            },
            {
              type: 'card',
              title: 'Board pack',
              props: { 'data-testid': 'board-card', className: 'p-8' },
              children: [{ type: 'text', content: 'Due to the board on the 20th.' }],
              footer: [{ type: 'button', label: 'Download the pack' }],
            },
            {
              type: 'kpi',
              label: 'Open invoices',
              props: { 'data-testid': 'invoices-kpi' },
              dataSource: { table: 'invoices' },
              kpiAggregate: { function: 'count' },
            },
          ]),
        ],
      })
      for (const reference of ['INV-2041', 'INV-2042', 'INV-2043']) {
        const response = await page.request.post('/api/tables/invoices/records', {
          data: { fields: { reference } },
        })
        expect(response.status(), await response.text()).toBe(201)
      }
      const padding = (testId: string) =>
        page.getByTestId(testId).evaluate((element) => {
          const style = globalThis.getComputedStyle(element)
          return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
        })

      // WHEN: the finance lead opens the dashboard
      await page.goto('/')
      await expect(page.getByTestId('invoices-kpi')).toContainText('3')

      // THEN: the card without a footer is padded 24px on all four sides
      await expect
        .poll(() => padding('notes-card'), { message: 'the card without a footer' })
        .toEqual(['24px', '24px', '24px', '24px'])

      // AND: the card with a footer is too, its bottom included
      await expect
        .poll(() => padding('revenue-card'), { message: 'the card with a footer' })
        .toEqual(['24px', '24px', '24px', '24px'])

      // AND: the KPI tile is padded 24px above and below
      await expect
        .poll(async () => (await padding('invoices-kpi')).filter((_, side) => side % 2 === 0), {
          message: 'the KPI tile',
        })
        .toEqual(['24px', '24px'])

      // AND: the card with its own `className` keeps its own 32px on all four sides
      await expect
        .poll(() => padding('board-card'), { message: 'the card with its own className' })
        .toEqual(['32px', '32px', '32px', '32px'])
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-043: should let an event calendar entry draw a line under every day without `!`, the last week included, over the calendar’s own stylesheet',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an editorial calendar whose design draws a line in the app's
      // ink under every day of the month grid
      await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
      await startServerWithSchema({
        name: 'editorial-calendar',
        design: {
          colors: { foreground: '#1b1614' },
          components: { 'event-calendar': { parts: { day: 'border-b border-foreground' } } },
        },
        tables: [
          {
            id: 1,
            name: 'pieces',
            permissions: { read: 'all', create: 'all' },
            fields: [
              { id: 1, name: 'headline', type: 'single-line-text' },
              { id: 2, name: 'publish_on', type: 'date' },
            ],
          },
        ],
        pages: [
          reachPage('calendar', '/', [
            {
              type: 'event-calendar',
              dataSource: { table: 'pieces' },
              dateField: 'publish_on',
              labelField: 'headline',
              defaultView: 'month',
            },
          ]),
        ],
      })
      const piece = await page.request.post('/api/tables/pieces/records', {
        data: { fields: { headline: 'Autumn pricing note', publish_on: '2026-10-06' } },
      })
      expect(piece.status(), await piece.text()).toBe(201)

      // WHEN: the editor reads the month on a desktop
      await page.setViewportSize({ width: 1280, height: 1000 })
      await page.goto('/')
      await expect(page.getByText('Autumn pricing note')).toBeVisible()
      const days = page.getByRole('cell', { name: /^[A-Z][a-z]+ \d{1,2}, 2026$/ })
      await expect(days.first()).toBeVisible()

      // THEN: a day in the middle of the month carries the line: the control
      const midMonth = page.getByRole('cell', { name: 'October 14, 2026', exact: true })
      await expect(midMonth).toHaveCSS('border-bottom-width', '1px')
      await expect(midMonth).toHaveCSS('border-bottom-color', 'rgb(27, 22, 20)')

      // AND: every day of the grid does, the days of the last week included
      const lines = await days.evaluateAll((cells) =>
        cells.map((cell) => {
          const style = globalThis.getComputedStyle(cell)
          return {
            day: cell.getAttribute('aria-label') ?? cell.textContent ?? '',
            line: `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`,
          }
        })
      )
      expect(lines.length, 'the days of the month grid').toBeGreaterThanOrEqual(35)
      expect(lines.filter((cell) => cell.line !== '1px solid rgb(27, 22, 20)')).toEqual([])
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-044: should paint no band of the background colour around a focused control, an entry’s own outline being its only indicator, and give the engine’s indicator back to an entry that removes it',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a brand kit's showcase page on a white ground, whose controls sit
      // on a muted band, and whose design draws a 2px outline offset by 4px
      // around every focused link and button
      const outline = 'outline-2 outline-offset-4 outline-solid outline-foreground'
      const showcase = (button: Readonly<Record<string, unknown>>) => ({
        name: 'brand-kit',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', muted: '#ebe8e3' },
          components: {
            link: { states: { focusVisible: { root: outline } } },
            button,
          },
        },
        pages: [
          reachPage('showcase', '/', [
            {
              type: 'container',
              props: { className: 'bg-muted p-6 flex gap-6' },
              children: [
                { type: 'link', content: 'Brand guidelines', props: { href: '/guidelines' } },
                { type: 'button', children: ['Download the kit'] },
              ],
            },
            { type: 'code', content: 'npm install @brand/tokens' },
          ]),
        ],
      })
      await startServerWithSchema(showcase({ states: { focusVisible: { root: outline } } }))
      await page.goto('/')

      // WHEN: a keyboard user tabs to the link, then to the button
      // THEN: each draws the design's outline, and no shadow ring around it
      for (const target of [
        page.getByRole('link', { name: 'Brand guidelines' }),
        page.getByRole('button', { name: 'Download the kit' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
        await expect(target).toHaveCSS('outline-offset', '4px')
        await expect
          .poll(() => ringLayersOf(target), { message: 'an outline-only indicator' })
          .toEqual([])
      }

      // WHEN: the reader tabs to the code block's copy button and to the skip
      // link, which take no entry
      // THEN: each shows an indicator, and none paints the white ground as a band
      for (const target of [
        page.locator('[data-slot="code-block-copy-button"]'),
        page.getByRole('link', { name: /skip to/i }),
      ]) {
        await tabTo(page, target)
        await expectVisibleFocusIndicator(target, 'the focused control')
        await expect
          .poll(async () =>
            (await ringLayersOf(target)).filter((ring) => ring.color === 'rgb(255, 255, 255)')
          )
          .toEqual([])
      }

      // WHEN: the design removes the button's outline instead
      await startServerWithSchema(showcase({ states: { focusVisible: { root: 'outline-0' } } }), {
        freshDatabase: true,
      })
      await page.goto('/')
      const download = page.getByRole('button', { name: 'Download the kit' })
      await tabTo(page, download)

      // THEN: the engine's own indicator marks the focused button, with no
      // band of the ground around it
      await expect
        .poll(async () => (await ringLayersOf(download)).length, { message: 'the engine ring' })
        .toBeGreaterThan(0)
      await expect
        .poll(async () =>
          (await ringLayersOf(download)).filter((ring) => ring.color === 'rgb(255, 255, 255)')
        )
        .toEqual([])
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-045: should style the command palette’s panel, search box, group names, rows, keycaps and highlighted row from `design.components.command`, on a placed palette and the built-in one',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a brand kit whose palette is square with a heavy border, a tall
      // search box, capitalised group names, roomy rows, underlined keycaps and
      // an italic highlighted row; one page places a palette of its own, the
      // other leaves the reader the built-in one
      await startServerWithSchema({
        name: 'brand-kit',
        design: {
          components: {
            command: {
              parts: {
                root: 'border-4 rounded-none',
                input: 'h-12',
                groupLabel: 'uppercase',
                item: 'min-h-11',
                shortcut: 'underline',
              },
              states: { selected: { item: 'italic' } },
            },
          },
        },
        pages: [
          reachPage('workspace', '/', [
            { type: 'text', element: 'h1', content: 'Workspace' },
            {
              type: 'command',
              groups: [
                {
                  label: 'Go to',
                  items: [
                    { label: 'Invoices', href: '/invoices', shortcut: ['G', 'I'] },
                    { label: 'Customers', href: '/customers', shortcut: ['G', 'C'] },
                  ],
                },
              ],
            },
          ]),
          reachPage('reports', '/reports', [{ type: 'text', element: 'h1', content: 'Reports' }]),
        ],
      })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Workspace', level: 1 })).toBeVisible()

      // WHEN: the reader opens the placed palette with the keyboard
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('option', { name: /Invoices/ })).toBeVisible()

      // THEN: the panel, the search box, the group name, the rows and the
      // keycaps take the entry's parts
      await expect(palette).toHaveCSS('border-top-width', '4px')
      await expect(palette).toHaveCSS('border-top-left-radius', '0px')
      await expect(palette.locator('[data-slot="command-input"]')).toHaveCSS('height', '48px')
      await expect(palette.locator('[cmdk-group-heading]').first()).toHaveCSS(
        'text-transform',
        'uppercase'
      )
      const rows = palette.locator('[data-slot="command-item"]')
      await expect(rows.first()).toHaveCSS('min-height', '44px')
      await expect(palette.locator('[data-slot="command-shortcut"]').first()).toHaveCSS(
        'text-decoration-line',
        'underline'
      )

      // AND: the highlighted row alone is italic, and moving the highlight
      // moves the style with it
      const invoices = rows.filter({ hasText: 'Invoices' })
      const customers = rows.filter({ hasText: 'Customers' })
      await expect(invoices).toHaveAttribute('data-selected', 'true')
      await expect(invoices).toHaveCSS('font-style', 'italic')
      await expect(customers).toHaveCSS('font-style', 'normal')
      // The arrow keys go to the search box, which takes the focus one
      // animation frame after it mounts
      await expect(palette.getByRole('combobox')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(customers).toHaveAttribute('data-selected', 'true')
      await expect(customers).toHaveCSS('font-style', 'italic')
      await expect(invoices).toHaveCSS('font-style', 'normal')

      // WHEN: on a page with no palette of its own, the reader opens the
      // built-in one
      await page.keyboard.press('Escape')
      await page.goto('/reports')
      await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const builtIn = page.getByRole('dialog', { name: 'Command palette' })
      await expect(builtIn).toBeVisible()

      // THEN: its panel and its search box take the same entry
      await expect(builtIn).toHaveCSS('border-top-width', '4px')
      await expect(builtIn.locator('[data-slot="command-input"]')).toHaveCSS('height', '48px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-046: should carry the label of a tab, a toggle-group item and a toggle in `data-label`, as served and once mounted, so a class reading `attr(data-label)` keeps a heavier current tab from moving its neighbours',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an account page whose design sets the current tab in semibold and
      // reserves each tab's semibold width with an invisible copy of its label
      const tab = '[&_[role=tab]]'
      const reserve = [
        `${tab}:flex-col`,
        `${tab}:after:content-[attr(data-label)]`,
        `${tab}:after:block`,
        `${tab}:after:h-0`,
        `${tab}:after:invisible`,
        `${tab}:after:overflow-hidden`,
        `${tab}:after:font-semibold`,
        '[&_[role=tab][aria-selected=true]]:font-semibold',
      ].join(' ')
      const account = {
        name: 'account',
        design: { components: { tabs: { parts: { list: reserve } } } },
        pages: [
          reachPage('account', '/', [
            {
              type: 'tabs',
              defaultTab: 'summary',
              panels: [
                { id: 'summary', label: 'Summary', body: 'Balance and next payment' },
                { id: 'invoices', label: 'Invoices', body: 'Twelve invoices this year' },
                { id: 'notes', label: 'Notes', body: 'Two notes from the account manager' },
              ],
            },
            {
              type: 'toggle-group',
              toggleType: 'single',
              options: [
                { label: 'Monthly', value: 'monthly' },
                { label: 'Yearly', value: 'yearly' },
              ],
            },
            { type: 'toggle', pressed: false, props: { label: 'Paperless' } },
          ]),
        ],
      }

      // AND: the class reading the label is a valid config, while a class
      // reading any other attribute is still refused
      expect((await validate(account)).exitCode).toBe(0)
      const otherRead = await validate({
        ...account,
        design: { components: { tabs: { parts: { list: `${tab}:after:content-[attr(title)]` } } } },
      })
      expect(otherRead.exitCode).not.toBe(0)
      expect(otherRead.output).toContain('`attr(`')

      await startServerWithSchema(account)

      // WHEN: the page is served, before any script runs
      const served = await serverBody(page.request)

      // THEN: each tab and the toggle carry their label (a toggle group serves
      // a placeholder, and labels its items once mounted)
      for (const label of ['Summary', 'Invoices', 'Notes', 'Paperless']) {
        expect(served, `data-label of ${label}`).toContain(`data-label="${label}"`)
      }

      // WHEN: the page is mounted
      await page.goto('/')

      // THEN: the tabs, each toggle-group item and the toggle carry them
      await expect(page.getByRole('tab', { name: 'Notes' })).toHaveAttribute('data-label', 'Notes')
      await expect(
        page.locator('[data-slot="toggle-group-item"]').filter({ hasText: 'Yearly' })
      ).toHaveAttribute('data-label', 'Yearly')
      await expect(page.locator('[data-slot="toggle"]')).toHaveAttribute('data-label', 'Paperless')

      // WHEN: the reader switches from the first tab to the second
      const notes = page.getByRole('tab', { name: 'Notes' })
      const before = (await notes.boundingBox())?.x
      const invoices = page.getByRole('tab', { name: 'Invoices' })
      await invoices.click()

      // THEN: the new current tab is set heavier, and the tab after it has not moved
      await expect(invoices).toHaveAttribute('aria-selected', 'true')
      await expect(invoices).toHaveCSS('font-weight', '600')
      expect(before).toBeDefined()
      expect((await notes.boundingBox())?.x).toBe(before)
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-047: should mark current the list row and the board card that open the page being read, and give them the list’s and the board’s `states.current` entry, and no other row or card',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order desk whose order page lists every order beside a board
      // of them by status, each row and card opening its order; the design
      // rules a bar beside the current row and an outline around the current card
      await startServerWithSchema({
        name: 'order-desk',
        design: {
          components: {
            list: { states: { current: { item: 'border-l-4 border-l-foreground' } } },
            kanban: { states: { current: { card: 'outline-2 outline-solid outline-foreground' } } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'orders',
            permissions: { read: 'all', create: 'all' },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'status',
                options: [{ value: 'new' }, { value: 'paid' }, { value: 'late' }],
              },
            ],
          },
        ],
        pages: [
          reachPage('order', '/orders/:id', [
            {
              type: 'list',
              props: { 'data-testid': 'order-list' },
              dataSource: { table: 'orders' },
              onRowClick: { type: 'navigate', path: '/orders/$record.id' },
              listDisplay: { itemTemplate: { title: '$record.title' } },
            },
            {
              type: 'kanban',
              dataSource: { table: 'orders' },
              kanbanGroupBy: { field: 'status' },
              card: {
                onClick: { type: 'navigate', path: '/orders/$record.id' },
                children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              },
            },
          ]),
        ],
      })
      const ids: Record<string, string> = {}
      for (const [title, status] of [
        ['Harbour Café, 40 crates', 'new'],
        ['Nordic Bakery, 12 crates', 'paid'],
        ['Lindqvist Hotel, 75 crates', 'late'],
      ] as const) {
        const created = await page.request.post('/api/tables/orders/records', {
          data: { fields: { title, status } },
        })
        expect(created.status(), await created.text()).toBe(201)
        ids[title] = String(((await created.json()) as { id: string | number }).id)
      }

      // WHEN: the reader opens the Nordic Bakery order
      await page.goto(`/orders/${ids['Nordic Bakery, 12 crates']}`)
      const list = page.getByTestId('order-list')
      const row = (title: string) => list.locator('[data-slot="item"]').filter({ hasText: title })
      await expect(row('Harbour Café, 40 crates')).toBeVisible()
      const currentMark = '[aria-current="page"]'

      // THEN: the row that opens it is marked current, takes the bar, and is
      // the only row that does
      const nordicRow = row('Nordic Bakery, 12 crates')
      await expect(
        nordicRow.locator(`xpath=self::*[@aria-current="page"] | .//*[@aria-current="page"]`)
      ).toHaveCount(1)
      await expect(nordicRow).toHaveCSS('border-left-width', '4px')
      await expect(list.locator(currentMark)).toHaveCount(1)
      await expect(row('Harbour Café, 40 crates')).toHaveCSS('border-left-width', '0px')

      // AND: the card that opens it is marked current and takes the outline,
      // and the other cards take neither
      const card = (title: string) => page.locator('[data-card]').filter({ hasText: title })
      await expect(card('Lindqvist Hotel, 75 crates')).toBeVisible()
      await expect(card('Nordic Bakery, 12 crates')).toHaveAttribute('aria-current', 'page')
      await expect(card('Nordic Bakery, 12 crates')).toHaveCSS('outline-style', 'solid')
      await expect(card('Lindqvist Hotel, 75 crates')).not.toHaveAttribute('aria-current', 'page')
      await expect(card('Lindqvist Hotel, 75 crates')).toHaveCSS('outline-style', 'none')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-048: should draw a placed toast’s `title` in an element of its own before the message, a status toast’s icon hidden from assistive technology, and the `toast` entry’s `icon`, `title` and `description` parts on them',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French invoicing app whose design sets a toast's title in bold
      // over a smaller message, with a larger icon, and whose page confirms an
      // invoice was sent, its title a translated key
      await startServerWithSchema({
        name: 'invoicing',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          translations: { fr: { 'toast.sent': 'Envoyée.' } },
        },
        design: {
          components: {
            toast: {
              parts: { icon: 'size-6', title: 'font-bold', description: 'text-xs' },
            },
          },
        },
        pages: [
          {
            name: 'invoice',
            path: '/',
            meta: { lang: 'fr-FR', title: 'Facture 1043', description: 'La facture 1043' },
            components: [
              { type: 'text', element: 'h1', content: 'Facture 1043' },
              {
                type: 'toast',
                toastVariant: 'success',
                title: '$t:toast.sent',
                content: 'La facture 1043 est partie chez Harbour Café.',
              },
            ],
          },
        ],
      })

      // WHEN: the reader opens the invoice
      await page.goto('/')
      const toast = page.locator('[data-placed-toast]')
      await expect(toast).toBeVisible()

      // THEN: the title is drawn translated, in an element of its own, before
      // the message
      const title = toast.locator('[data-slot="toast-title"]')
      const message = toast.locator('[data-slot="toast-description"]')
      await expect(title).toHaveText('Envoyée.')
      await expect(message).toHaveText('La facture 1043 est partie chez Harbour Café.')
      expect(
        await title.evaluate(
          (element, other) =>
            other !== null &&
            (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          await message.elementHandle()
        )
      ).toBe(true)
      await expect(toast).not.toContainText('$t:')

      // AND: the success toast draws its icon, hidden from assistive technology
      const icon = toast.locator('[data-slot="toast-icon"]')
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')

      // AND: the entry's parts reach the icon, the title and the message
      await expect(icon).toHaveCSS('width', '24px')
      await expect(title).toHaveCSS('font-weight', '700')
      await expect(message).toHaveCSS('font-size', '12px')
    }
  )

  test(
    'APP-DESIGN-COMPONENTS-049: should show the translated `title` of a toast an action raises on success, in an element of its own before the message, as a placed toast does',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an address book whose contact page saves an edit and confirms it
      // with a toast titled by a translated key
      await startServerWithSchema({
        name: 'address-book',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'toast.saved': 'Saved.' } },
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          reachPage('contact', '/contacts/:id', [
            {
              type: 'form',
              props: { id: 'edit-contact-form' },
              dataSource: { table: 'contacts', mode: 'single', param: 'id' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'contacts',
                onSuccess: {
                  toast: {
                    title: '$t:toast.saved',
                    message: 'Ada Lovelace is up to date.',
                    variant: 'success',
                  },
                },
              },
            },
          ]),
        ],
      })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
      )

      // WHEN: the reader corrects the contact's name and saves
      await page.goto('/contacts/1')
      await page.locator('[name="name"]').fill('Ada Lovelace')
      await page.locator('#edit-contact-form button[type="submit"]').click()

      // THEN: the save went through and raised its toast
      await expect(page.getByText('Ada Lovelace is up to date.')).toBeVisible()

      // AND: the toast shows its translated title, in an element of its own,
      // before the message
      const message = page
        .locator('[data-slot="toast-description"]')
        .filter({ hasText: 'Ada Lovelace is up to date.' })
      await expect(message).toBeVisible()
      const title = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Saved.' })
      await expect(title).toBeVisible()
      expect(
        await title.evaluate(
          (element, other) =>
            other !== null &&
            (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          await message.elementHandle()
        )
      ).toBe(true)
      await expect(page.getByText('$t:toast.saved')).toHaveCount(0)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression) ONE OPTIMIZED test verifying the criteria hold together — covers:
// no-op empty design, class delivery through SSR and hydration, the accessibility floor on a
// component root AND on a focusable inner part, boot refusals, `replace` (button, select, item,
// sidebar, tabs), oklch acceptance and the typed homes, `text.elements`,
// `design.components.markdown`, the refusal of an unknown part name and a text drawn as a `<kbd>`,
// an author's keyboard outline, the invalid state and a link's focus underline giving way to the
// author and the app, and an entry reaching every instance of its type (variants, comments,
// progress, skeleton, field specimen, a badge's mode) and the primitives the engine draws inside a
// calendar, a filter bar and a spreadsheet, and the roots of island-hosted controls as served, a
// colour role's value painting its token, a role's dark value filling the palette's, an alert
// tinted by a role or its alertVariant, a card's and a KPI's padding, an event calendar's day line,
// the refusal of a role named unlike a colour and of a ramp loop, a stylesheet carrying only the
// entries of types the app draws, and the side a placed panel opened on
//
// MULTI-SERVER by necessity, not by preference: several criteria assert that a config is REFUSED or
// that two BOOTS differ, and neither can be folded into one setup server — a config that refuses to
// boot has no page to render, and a comparison needs both sides. The two per-part steps add two
// more boots for the narrower reason that they style a different engine type on a different page.
// ============================================================================

test(
  'APP-DESIGN-COMPONENTS-REGRESSION: an operator restyles every button in the app, cannot remove the focus ring, and is named for every mistake that would otherwise be silent',
  { tag: ['@regression', '@domain:design'] },
  async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
    // Some thirty boots, one per refusal or comparison (see the header): past
    // the default 180 s on a loaded machine.
    test.setTimeout(360_000)
    const ramps = {
      neutral: { '50': 'oklch(0.985 0 0)', '500': 'oklch(0.56 0 0)', '950': 'oklch(0.14 0 0)' },
      info: { '50': 'neutral-50', '500': 'neutral-500' },
    }

    let baseline = ''

    await test.step('Setup: the same page with no `design` key, as the no-op baseline', async () => {
      await startServerWithSchema({ name: 'design-components-app', pages: [twoButtonPage] })
      baseline = await serverBody(page.request)
    })

    await test.step('APP-DESIGN-COMPONENTS-001: an empty `design` renders the same body', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: {},
        pages: [twoButtonPage],
      })
      expect(await serverBody(page.request)).toBe(baseline)
    })

    await test.step('Setup: the operator declares a full design block', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: {
          colors: { signature: 'oklch(0.56 0.12 250)' },
          ramps,
          spacing: { '0': '0px', px: '1px', '0-5': '0.125rem' },
          colorRoles: {
            background: { value: 'neutral-50', dark: 'neutral-950', usage: 'Page ground.' },
          },
          components: {
            button: {
              parts: { root: 'rounded-none' },
              states: { focusVisible: { root: 'ring-0' } },
            },
          },
        },
        pages: [twoButtonPage],
      })
      await page.goto('/')
    })

    await test.step('APP-DESIGN-COMPONENTS-002: the declared class reaches the button and resolves', async () => {
      const save = page.getByRole('button', { name: 'Save' })
      await expect(save).toHaveClass(/rounded-none/)
      await expect(save).toHaveCSS('border-top-left-radius', '0px')
      // The control button carries it too — this styles a TYPE, not a node.
      await expect(page.getByRole('button', { name: 'Cancel' })).toHaveClass(/rounded-none/)
    })

    await test.step('APP-DESIGN-COMPONENTS-003: the floor beats the removed focus ring', async () => {
      const save = page.getByRole('button', { name: 'Save' })
      // The delivery control is the preceding step's `rounded-none` assertion:
      // without it these two reads pass on the recipe's own ring.
      const resting = await save.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )
      // Twice — the shell's skip link is the first focusable on the page.
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(save).toBeFocused()
      const focused = await save.evaluate(
        (element) => globalThis.getComputedStyle(element).boxShadow
      )
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    })

    await test.step('APP-DESIGN-COMPONENTS-006: the oklch palette reached the stylesheet', async () => {
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain('oklch(0.56 0.12 250)')
    })

    await test.step('APP-DESIGN-COMPONENTS-007: ramps, role values and the numeric ladders serve', async () => {
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
    })

    await test.step('APP-DESIGN-COMPONENTS-005: `replace: true` drops the recipe surface', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: { components: { button: { parts: { root: 'p-2' } } } },
        pages: [twoButtonPage],
      })
      await page.goto('/')
      const layered = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)
      expect(layered).not.toBe('rgba(0, 0, 0, 0)')

      await startServerWithSchema({
        name: 'design-components-app',
        design: { components: { button: { parts: { root: 'p-2' }, replace: true } } },
        pages: [twoButtonPage],
      })
      await page.goto('/')
      const replaced = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)
      expect(replaced).not.toBe(layered)
    })

    await test.step('APP-DESIGN-COMPONENTS-004: an unknown type and a doubled prefix are refused', async () => {
      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: { components: refused({ buton: { parts: { root: 'rounded-none' } } }) },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/buton/)

      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: {
            components: { button: { states: { hover: { root: 'hover:opacity-90' } } } },
          },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/hover:opacity-90/)
    })

    await test.step('APP-DESIGN-COMPONENTS-006b: a `var()` colour is refused, naming the alternative', async () => {
      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: { colors: { signature: 'var(--primary)' } },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/design\.colorRoles\[role\]\.value/)
    })

    await test.step('APP-DESIGN-COMPONENTS-007b: an unresolved ramp reference is named', async () => {
      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: { ramps, colorRoles: { background: { value: 'neutrl-500' } } },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/neutrl-500[\s\S]*Declared ramps: info, neutral/)
    })

    // The last two steps leave the button behind: the per-part floor is only
    // observable on a type whose focusable element is NOT its root, so they
    // style a `select` and read its trigger.
    const trigger = page.getByTestId('plan-select').getByRole('combobox')
    const ringOf = async (): Promise<string> =>
      trigger.evaluate((element) => globalThis.getComputedStyle(element).boxShadow)
    const focusByKeyboard = async (): Promise<void> => {
      for (
        let index = 0;
        index < 6 && !(await trigger.evaluate((el) => el === document.activeElement));
        index += 1
      ) {
        await page.keyboard.press('Tab')
      }
      await expect(trigger).toBeFocused()
    }

    await test.step('APP-DESIGN-COMPONENTS-008: the floor covers a non-root focusable part', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: {
          components: {
            select: {
              parts: { trigger: 'rounded-none' },
              states: { focusVisible: { trigger: 'ring-0' } },
            },
          },
        },
        pages: [selectPage],
      })
      await page.goto('/')
      await expect(trigger).toBeVisible()
      // The delivery control first — see the `@spec` arm for why the ring
      // assertion means nothing without it.
      await expect(trigger).toHaveCSS('border-top-left-radius', '0px')
      const resting = await ringOf()
      await focusByKeyboard()
      const focused = await ringOf()
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    })

    await test.step('APP-DESIGN-COMPONENTS-009: `replace: true` drops the recipe, not the ring', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: {
          components: {
            select: { replace: true, parts: { trigger: 'rounded-none border px-3 py-2' } },
          },
        },
        pages: [selectPage],
      })
      await page.goto('/')
      await expect(trigger).toBeVisible()
      await expect(trigger).toHaveCSS('border-top-left-radius', '0px')
      const resting = await ringOf()
      await focusByKeyboard()
      const focused = await ringOf()
      expect(focused).not.toBe(resting)
      expect(focused).not.toBe('none')
    })

    await test.step('APP-DESIGN-COMPONENTS-010: `replace: true` on `item` drops the row recipe', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: { components: { item: { replace: true, parts: { root: 'report-row' } } } },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Item replace' },
            components: [
              {
                type: 'item' as const,
                children: [
                  { type: 'text' as const, element: 'span' as const, content: 'Quarterly report' },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/')
      const classes = (
        (await page.locator('[data-slot="item"]').first().getAttribute('class')) ?? ''
      ).split(/\s+/)
      expect(classes).toContain('report-row')
      for (const recipeClass of ['rounded-lg', 'border-transparent', 'px-3', 'py-2.5']) {
        expect(classes).not.toContain(recipeClass)
      }
    })

    await test.step('APP-DESIGN-COMPONENTS-011: `replace: true` on `sidebar` drops the box look, keeps rail and drawer', async () => {
      await startServerWithSchema(intranet({ replace: true, parts: { root: 'handbook-rail' } }))
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const box = await classesOf(page.locator('[data-slot="sidebar"]').first())
      expect(box).toEqual(expect.arrayContaining(['handbook-rail', 'md:max-lg:w-14']))
      expect(box).not.toContain('bg-sidebar')
      expect(box).not.toContain('text-sidebar-foreground')

      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')
      const menu = page.getByRole('button', { name: 'Team menu' })
      await menu.click()
      await expect(page.getByRole('dialog').getByRole('link', { name: 'Directory' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(menu).toHaveAttribute('aria-expanded', 'false')
      await page.setViewportSize({ width: 1280, height: 720 })
    })

    await test.step('APP-DESIGN-COMPONENTS-012: `replace: true` on `tabs` drops the list and panel recipes, root unchanged by hydration', async () => {
      const parts = { root: 'settings-tabs', list: 'settings-strip', panel: 'settings-pane' }
      await startServerWithSchema(settings({ replace: true, parts }))
      await page.goto('/')
      const serverContext = await browser.newContext({ javaScriptEnabled: false })
      const serverPage = await serverContext.newPage()
      await serverPage.goto(page.url())
      const serverRoot = await classesOf(tabsRoot(serverPage))
      await serverContext.close()
      await expect(page.getByRole('tablist')).toBeVisible()
      const hydratedRoot = await classesOf(tabsRoot(page))
      expect(hydratedRoot).toEqual(expect.arrayContaining(['settings-tabs', 'flex-1', 'min-h-0']))
      expect(hydratedRoot).toEqual(serverRoot)
      const strip = await classesOf(page.getByRole('tablist'))
      expect(strip).toContain('settings-strip')
      expect(strip).not.toContain('border-b')
      const pane = await classesOf(page.getByRole('tabpanel'))
      expect(pane).toContain('settings-pane')
      expect(pane).not.toContain('py-4')
    })

    await test.step('APP-DESIGN-COMPONENTS-013: `text.elements.h2` styles every h2 and no other element', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: {
          components: {
            text: {
              parts: { root: 'guide-text' },
              elements: { h2: 'section-mark tracking-widest' },
            },
          },
        },
        pages: [articlePage],
      })
      await page.goto('/')
      const install = page.getByRole('heading', { level: 2, name: 'Install' })
      expect(await classesOf(install)).toEqual(
        expect.arrayContaining(['guide-text', 'section-mark', 'tracking-widest'])
      )
      expect(await trackingRatioOf(install)).toBeCloseTo(0.1, 2)
      for (const other of [
        page.getByRole('heading', { level: 3, name: 'Environment' }),
        page.getByText('Last reviewed in October.'),
      ]) {
        const classes = await classesOf(other)
        expect(classes).toContain('guide-text')
        expect(classes).not.toContain('section-mark')
      }
    })

    await test.step('APP-DESIGN-COMPONENTS-014: an element layers after the root and under the instance', async () => {
      await startServerWithSchema({
        name: 'design-components-app',
        design: { components: { text: { parts: { root: 'mt-2' }, elements: { h2: 'mt-8' } } } },
        pages: [
          {
            name: 'guide',
            path: '/',
            meta: { lang: 'en-US', title: 'Guide', description: 'Layering' },
            components: [
              { type: 'text' as const, element: 'p' as const, content: 'Read this first.' },
              { type: 'text' as const, element: 'h2' as const, content: 'Install' },
              {
                type: 'text' as const,
                element: 'h2' as const,
                content: 'Upgrade',
                classes: { parts: { root: 'mt-4' } },
              },
            ],
          },
        ],
      })
      await page.goto('/')
      await expect(page.getByText('Read this first.')).toHaveCSS('margin-top', '8px')
      await expect(page.getByRole('heading', { level: 2, name: 'Install' })).toHaveCSS(
        'margin-top',
        '32px'
      )
      await expect(page.getByRole('heading', { level: 2, name: 'Upgrade' })).toHaveCSS(
        'margin-top',
        '16px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-015: an unknown element and `elements` on another type are refused', async () => {
      const typo = startServerWithSchema({
        name: 'design-components-app',
        design: { components: refused({ text: { elements: { h7: 'tracking-widest' } } }) },
        pages: [articlePage],
      })
      await expect(typo).rejects.toThrow(/h7/)
      await expect(typo).rejects.toThrow(/blockquote/)
      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: { components: refused({ button: { elements: { h2: 'rounded-none' } } }) },
          pages: [twoButtonPage],
        })
      ).rejects.toThrow(/elements/)
    })

    await test.step('APP-DESIGN-COMPONENTS-016: `design.components.markdown` styles every article once', async () => {
      await startServerWithSchema(
        articlesApp({ markdown: { parts: { heading2: 'mt-12 text-[26px]' } } })
      )
      await page.goto('/docs/install')
      await expect(page.getByRole('heading', { level: 2, name: 'Download the binary' })).toHaveCSS(
        'font-size',
        '26px'
      )
      await page.goto('/changelog')
      await expect(page.getByRole('heading', { level: 2, name: 'October' })).toHaveCSS(
        'font-size',
        '26px'
      )
    })

    await test.step("APP-DESIGN-COMPONENTS-017: a page's own `markdown.classes` wins on that page only", async () => {
      await startServerWithSchema(
        articlesApp(
          { markdown: { parts: { heading2: 'mt-12 text-[26px]' } } },
          { parts: { heading2: 'text-[20px]' } }
        )
      )
      await page.goto('/changelog')
      const october = page.getByRole('heading', { level: 2, name: 'October' })
      await expect(october).toHaveCSS('font-size', '20px')
      await expect(october).toHaveCSS('margin-top', '48px')
      await page.goto('/docs/install')
      await expect(page.getByRole('heading', { level: 2, name: 'Download the binary' })).toHaveCSS(
        'font-size',
        '26px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-018: an unknown part is refused by validate and at boot, naming the parts', async () => {
      const reported = {
        name: 'design-components-app',
        design: {
          components: { code: { parts: { copyButton: 'copyprobe', frame: 'frameprobe' } } },
        },
        pages: [codePage],
      }
      const verdict = await validate(reported)
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('copyButton')
      for (const part of ['root', 'frame', 'caption', 'copy']) {
        expect(verdict.output).toMatch(new RegExp(`\\b${part}\\b`))
      }
      await expect(startServerWithSchema(reported)).rejects.toThrow(/copyButton/)
      await expect(
        startServerWithSchema({
          name: 'design-components-app',
          design: { components: { text: { variants: { muted: { h2: 'tracking-widest' } } } } },
          pages: [articlePage],
        })
      ).rejects.toThrow(/h2/)
    })

    await test.step('APP-DESIGN-COMPONENTS-019: every part the engine draws is accepted', async () => {
      const corrected = {
        name: 'design-components-app',
        design: {
          components: {
            code: { parts: { frame: 'c-frame', copy: 'c-copy' } },
            toc: { parts: { linkActive: 'toc-active' } },
            markdown: { parts: { codeCopy: 'p-code-copy', tocLinkActive: 'md-toc-active' } },
          },
        },
        pages: [codePage],
      }
      expect((await validate(corrected)).exitCode).toBe(0)
      await startServerWithSchema(corrected)
      await page.goto('/')
      await expect(page.locator('figure').first()).toHaveClass(/\bc-frame\b/)
      await expect(page.locator('[data-slot="code-block-copy-button"]').first()).toHaveClass(
        /\bc-copy\b/
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-020: an unknown part is refused under a state', async () => {
      const config = {
        name: 'design-components-app',
        design: { components: { code: { states: { hover: { copyButton: 'opacity-100' } } } } },
        pages: [codePage],
      }
      const verdict = await validate(config)
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('copyButton')
      await expect(startServerWithSchema(config)).rejects.toThrow(/copyButton/)
    })

    await test.step('APP-DESIGN-COMPONENTS-021: a text with `element: kbd` is drawn as a kbd and takes the kbd entry', async () => {
      await startServerWithSchema({
        name: 'keyboard-help-app',
        design: {
          components: {
            text: {
              parts: { root: 'help-text' },
              elements: { kbd: 'key-mark uppercase', span: 'span-mark italic' },
            },
          },
        },
        pages: [
          {
            name: 'help',
            path: '/',
            meta: { lang: 'en-US', title: 'Keyboard help', description: 'Shortcuts' },
            components: [
              {
                type: 'text',
                element: 'kbd',
                content: 'esc',
                props: { 'data-testid': 'close-key' },
              },
              {
                type: 'text',
                content: 'closes the dialog without saving',
                props: { 'data-testid': 'close-hint' },
              },
            ],
          },
        ],
      })
      await page.goto('/')
      const key = page.getByTestId('close-key')
      const hint = page.getByTestId('close-hint')
      expect(await key.evaluate((element) => element.tagName)).toBe('KBD')
      expect(await hint.evaluate((element) => element.tagName)).toBe('SPAN')
      expect(await classesOf(hint)).toEqual(expect.arrayContaining(['help-text', 'span-mark']))
      await expect(hint).toHaveCSS('font-style', 'italic')
      const keyClasses = await classesOf(key)
      expect(keyClasses).toEqual(expect.arrayContaining(['help-text', 'key-mark', 'uppercase']))
      expect(keyClasses).not.toContain('span-mark')
      await expect(key).toHaveCSS('text-transform', 'uppercase')
      await expect(key).not.toHaveCSS('font-style', 'italic')
    })

    await test.step('APP-DESIGN-COMPONENTS-022: an author’s keyboard outline draws, and the engine’s indicator stays where none is drawn', async () => {
      const outline =
        'focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-foreground'
      const handbook = (own: string | undefined) => ({
        name: 'handbook',
        path: '/',
        meta: { lang: 'en-US', title: 'Handbook', description: 'Team handbook' },
        components: [
          {
            type: 'link' as const,
            content: 'Read the guide',
            props: { href: '/guide', ...(own === undefined ? {} : { className: own }) },
          },
          {
            type: 'button' as const,
            children: ['Save draft'],
            props: own === undefined ? {} : { className: own },
          },
          { type: 'link' as const, content: 'Pricing', props: { href: '/pricing' } },
          { type: 'button' as const, children: ['Cancel'] },
        ],
      })
      await startServerWithSchema({ name: 'outline-app', pages: [handbook(outline)] })
      await page.goto('/')
      for (const target of [
        page.getByRole('link', { name: 'Read the guide' }),
        page.getByRole('button', { name: 'Save draft' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
        await expect(target).toHaveCSS('outline-offset', '3px')
      }
      const pricing = page.getByRole('link', { name: 'Pricing' })
      await tabTo(page, pricing)
      expect(await pricing.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
        'underline'
      )
      const cancel = page.getByRole('button', { name: 'Cancel' })
      await tabTo(page, cancel)
      expect(await cancel.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')
      const save = page.getByRole('button', { name: 'Save draft' })
      await save.click()
      await expect(save).toBeFocused()
      await expect(save).not.toHaveCSS('outline-style', 'solid')

      await startServerWithSchema(
        {
          name: 'outline-app',
          design: {
            components: {
              link: { parts: { root: outline } },
              button: { parts: { root: outline } },
            },
          },
          pages: [handbook(undefined)],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      for (const target of [
        page.getByRole('link', { name: 'Read the guide' }),
        page.getByRole('button', { name: 'Save draft' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
      }
    })

    await test.step('APP-DESIGN-COMPONENTS-023: the invalid state follows the refusal the form reports', async () => {
      await startServerWithSchema(
        {
          name: 'studio-journal',
          design: {
            components: { form: { states: { invalid: { input: 'border-4 border-solid' } } } },
          },
          tables: [
            {
              id: 1,
              name: 'subscribers',
              fields: [
                { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
                { id: 2, name: 'slug', type: 'single-line-text' as const, unique: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
          forms: [
            {
              id: 1,
              name: 'join',
              title: 'Get the journal',
              submitTo: { table: 'subscribers' },
              onSuccess: {
                type: 'successPage' as const,
                title: 'You are on the list',
                message: 'The next issue lands on the first Monday of the month.',
              },
              fields: [
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                { kind: 'table-field' as const, column: 'slug', label: 'Address' },
              ],
            },
          ],
          pages: [
            {
              name: 'journal',
              path: '/journal',
              meta: { lang: 'en-US', title: 'Journal', description: 'The studio journal' },
              components: [{ type: 'form' as const, formRef: 'join' }],
            },
          ],
        },
        { freshDatabase: true }
      )
      await executeQuery(
        "INSERT INTO subscribers (email, slug) VALUES ('ada@analytical.example', 'ada-lovelace')"
      )
      await page.goto('/journal')
      const email = page.getByLabel('Email')
      const address = page.getByLabel('Address')
      await expect(email).toBeVisible()
      await expect(email).not.toHaveCSS('border-top-width', '4px')
      await expect(address).not.toHaveCSS('border-top-width', '4px')
      await email.fill('ada.king@analytical.example')
      await address.fill('ada-lovelace')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(address).toHaveAttribute('aria-invalid', 'true')
      await expect(address).toHaveCSS('border-top-width', '4px')
      await expect(email).not.toHaveCSS('border-top-width', '4px')
      await address.fill('ada-king')
      await email.fill('ada@analytical.example')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toHaveCSS('border-top-width', '4px')
      await expect(address).not.toHaveAttribute('aria-invalid', 'true')
      await expect(address).not.toHaveCSS('border-top-width', '4px')
    })

    await test.step('APP-DESIGN-COMPONENTS-024: a link’s focus underline gives way to the author and the app, and the focus ring still marks it', async () => {
      const studio = (design: Record<string, unknown>, own: string | undefined) => ({
        name: 'studio-site',
        design,
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Studio', description: 'A small design studio' },
            components: [
              {
                type: 'link' as const,
                content: 'Our work',
                props: { href: '/work', ...(own === undefined ? {} : { className: own }) },
              },
              { type: 'link' as const, content: 'Contact us', props: { href: '/contact' } },
            ],
          },
        ],
      })
      await startServerWithSchema(
        studio(
          { components: { link: { parts: { root: 'font-medium' } } } },
          'no-underline hover:no-underline focus-visible:no-underline'
        ),
        { freshDatabase: true }
      )
      await page.goto('/')
      const nav = page.getByRole('link', { name: 'Our work' })
      expect(await classesOf(nav)).not.toContain('focus-visible:underline')
      await tabTo(page, nav)
      expect(await nav.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none')
      expect(await nav.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')
      const contact = page.getByRole('link', { name: 'Contact us' })
      await tabTo(page, contact)
      expect(await contact.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
        'underline'
      )

      await startServerWithSchema(
        studio(
          {
            components: {
              link: {
                parts: { root: 'underline' },
                states: { focusVisible: { root: 'no-underline' } },
              },
            },
          },
          undefined
        ),
        { freshDatabase: true }
      )
      await page.goto('/')
      for (const name of ['Our work', 'Contact us']) {
        const link = page.getByRole('link', { name })
        expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain(
          'underline'
        )
        await tabTo(page, link)
        expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none')
        expect(await link.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')
      }
    })

    // The three server-drawn criteria below share ONE boot: their designs name
    // disjoint types, the badge excepted, whose two entries compose.
    await test.step('Setup: an import desk drawing badges, alerts, buttons, a progress bar, a skeleton and a field specimen', async () => {
      await startServerWithSchema(
        {
          name: 'invoice-desk',
          design: {
            colors: { muted: '#ffffff' },
            components: {
              badge: {
                parts: { root: 'border-solid border-[2px] rounded-none' },
                variants: {
                  default: { root: 'border-[3px]' },
                  destructive: { root: 'border-[5px]' },
                  success: { root: 'border-[7px] border-dotted' },
                  status: { root: 'border-[5px]' },
                },
              },
              alert: {
                parts: { root: 'border-solid border-[2px]' },
                variants: {
                  default: { root: 'border-[3px]' },
                  destructive: { root: 'border-[5px]' },
                  warning: { root: 'border-[9px]' },
                },
              },
              button: {
                parts: { root: 'border-solid border-[2px]' },
                variants: {
                  default: { root: 'border-[3px]' },
                  destructive: { root: 'border-[5px]' },
                },
              },
              progress: {
                parts: { root: '[&_[data-slot=progress-track]]:bg-[#e5e5e5] max-w-md' },
              },
              skeleton: { parts: { root: 'bg-[#e5e5e5]' } },
              input: { parts: { root: 'rounded-none' } },
              'field-specimen': { parts: { root: 'border-solid border-[3px]' } },
            },
          },
          pages: [
            reachPage('invoices', '/', [
              { type: 'badge', badgeVariant: 'destructive', content: 'Overdue' },
              { type: 'badge', badgeVariant: 'success', content: 'Paid' },
              { type: 'badge', content: 'Draft' },
              {
                type: 'badge',
                variant: 'status',
                status: 'Live',
                props: { 'data-testid': 'live' },
              },
              {
                type: 'badge',
                badgeVariant: 'success',
                variant: 'status',
                status: 'Shipped',
                props: { 'data-testid': 'shipped' },
              },
              {
                type: 'alert',
                alertVariant: 'destructive',
                title: 'Refused.',
                content: 'The card was declined.',
              },
              {
                type: 'alert',
                alertVariant: 'warning',
                title: 'Due soon.',
                content: 'Invoice 1043 is still unpaid.',
              },
              { type: 'alert', title: 'Sent.', content: 'Invoice 1044 went to the client.' },
              { type: 'button', variant: 'destructive', label: 'Delete invoice' },
              { type: 'button', label: 'Send reminder' },
              {
                type: 'progress',
                progressValue: 60,
                showLabel: true,
                props: { label: 'Import', className: 'mt-6' },
              },
              {
                type: 'skeleton',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
                props: { className: 'mt-4' },
              },
              {
                type: 'field-specimen',
                fieldType: 'single-line-text',
                label: 'Customer',
                props: { className: 'p-6' },
              },
              { type: 'input', props: { name: 'customer', placeholder: 'Ada Lovelace' } },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
    })

    await test.step('APP-DESIGN-COMPONENTS-025: a badge, an alert and a button take the entry of the variant they render in, `default` when none is set', async () => {
      const badge = (text: string) =>
        page.locator('[data-component-type="badge"]', { hasText: text })
      const alert = (text: string) =>
        page.locator('[data-component-type="alert"]', { hasText: text })
      await expect(page.getByRole('button', { name: 'Delete invoice' })).toHaveCSS(
        'border-top-width',
        '5px'
      )
      await expect(badge('Overdue')).toHaveCSS('border-top-width', '5px')
      await expect(badge('Paid')).toHaveCSS('border-top-width', '7px')
      await expect(alert('Refused.')).toHaveCSS('border-top-width', '5px')
      await expect(alert('Due soon.')).toHaveCSS('border-top-width', '9px')
      await expect(badge('Draft')).toHaveCSS('border-top-width', '3px')
      await expect(alert('Sent.')).toHaveCSS('border-top-width', '3px')
      await expect(page.getByRole('button', { name: 'Send reminder' })).toHaveCSS(
        'border-top-width',
        '3px'
      )
      await expect(badge('Overdue')).toHaveCSS('border-top-style', 'solid')
      await expect(alert('Refused.')).toHaveCSS('border-top-style', 'solid')
    })

    await test.step('APP-DESIGN-COMPONENTS-036: a badge in a mode takes its tone’s entry, then its mode’s, the mode winning a conflict', async () => {
      await expect(page.getByTestId('live')).toHaveCSS('border-top-width', '5px')
      const shipped = page.getByTestId('shipped')
      await expect(shipped).toHaveCSS('border-top-width', '5px')
      await expect(shipped).toHaveCSS('border-top-style', 'dotted')
      await expect(page.locator('[data-component-type="badge"]', { hasText: 'Paid' })).toHaveCSS(
        'border-top-width',
        '7px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-027: the progress and skeleton entries sit on their roots, before their own classes', async () => {
      const progress = page.locator('[data-slot="progress"]')
      const skeleton = page.locator('.animate-pulse')
      await expectClassOrder(progress, 'max-w-md', 'mt-6')
      await expectClassOrder(skeleton, 'bg-[#e5e5e5]', 'mt-4')
      await expect(progress.locator('[data-slot="progress-track"]')).toHaveCSS(
        'background-color',
        'rgb(229, 229, 229)'
      )
      await expect(skeleton).toHaveCSS('background-color', 'rgb(229, 229, 229)')
      await expect(page.locator('[data-component-type="badge"]').first()).toHaveCSS(
        'border-top-left-radius',
        '0px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-028: a field specimen is drawn as a `field-specimen`, its entry then its own classes on its root', async () => {
      const specimen = page.locator('[data-field-specimen="single-line-text"]')
      await expect(specimen).toHaveAttribute('data-component-type', 'field-specimen')
      await expectClassOrder(specimen, 'border-[3px]', 'p-6')
      await expect(specimen).toHaveCSS('border-top-width', '3px')
      await expect(specimen).toHaveCSS('padding-top', '24px')
      await expect(page.getByPlaceholder('Ada Lovelace')).toHaveCSS('border-top-left-radius', '0px')
    })

    await test.step('APP-DESIGN-COMPONENTS-026: the comments entry reaches the thread and the count, server-drawn and mounted', async () => {
      await startServerWithSchema(
        {
          name: 'order-desk',
          design: {
            components: {
              comments: { parts: { root: 'rounded-none border-solid border-[3px]' } },
              button: { parts: { root: 'rounded-none' } },
            },
          },
          tables: [
            {
              id: 1,
              name: 'orders',
              permissions: { read: 'all', create: 'all', comment: 'all' },
              comments: { guestComments: true, guestEmailRequired: false, moderation: 'auto' },
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            reachPage('order', '/', [
              {
                type: 'comments',
                table: 'orders',
                recordId: '1',
                title: 'Comments',
                props: { className: 'border-dashed' },
              },
              { type: 'comments', table: 'orders', recordId: '1', display: 'count' },
              { type: 'button', label: 'Ship order' },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const created = await page.request.post('/api/tables/orders/records', {
        data: { fields: { title: 'Order 1043' } },
      })
      expect(created.status()).toBe(201)
      const html = await (await page.request.get('/')).text()
      const roots = [
        ...html.matchAll(/<(?:section|span)[^>]*data-component-type="comment(?:s|-count)"[^>]*>/g),
      ].map((match) => match[0])
      expect(roots).toHaveLength(2)
      for (const root of roots) expect(root).toContain('border-[3px]')
      expect(roots.filter((root) => root.includes('border-dashed'))).toHaveLength(1)
      await page.goto('/')
      const posted = await page.request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Can the order ship on Monday?', guestName: 'Ada Lovelace' },
        headers: { origin: new URL(page.url()).origin },
      })
      expect(posted.status()).toBeLessThan(300)
      await page.reload()
      const thread = page.locator('[data-component-type="comments"]', { hasText: 'Comments' })
      await expect(thread.getByText('Can the order ship on Monday?')).toBeVisible()
      await expectClassOrder(thread, 'border-[3px]', 'border-dashed')
      await expect(thread).toHaveCSS('border-top-width', '3px')
      await expect(thread).toHaveCSS('border-top-style', 'dashed')
      await expect(thread).toHaveCSS('border-top-left-radius', '0px')
      const count = page.locator('[data-island="comment-count"]')
      await expect(count).toHaveCount(1)
      await expect(count).toHaveCSS('border-top-width', '3px')
      await expect(page.getByRole('button', { name: 'Ship order' })).toHaveCSS(
        'border-top-left-radius',
        '0px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-032: the buttons, toggle group and menu the engine draws take the shared entries, under the host’s part', async () => {
      await startServerWithSchema(
        {
          name: 'events-office',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          design: {
            components: {
              button: { parts: { root: 'border-solid border-[3px]' } },
              'toggle-group': { parts: { root: 'gap-[6px]' } },
              'context-menu': { parts: { root: 'rounded-none' } },
              'event-calendar': { parts: { toolbar: '[&_[data-slot=button]]:border-dashed' } },
            },
          },
          tables: [
            {
              id: 1,
              name: 'events',
              permissions: { read: 'all', create: 'all' },
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'starts_at', type: 'datetime' },
              ],
            },
            {
              id: 2,
              name: 'items',
              permissions: { read: 'all' },
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'amount', type: 'decimal' },
              ],
            },
            {
              id: 3,
              name: 'budgets',
              permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'workbook', type: 'sheet' },
              ],
            },
          ],
          pages: [
            reachPage('calendar', '/', [
              { type: 'button', label: 'New event' },
              {
                type: 'event-calendar',
                dataSource: { table: 'events' },
                dateField: 'starts_at',
                labelField: 'title',
                defaultView: 'month',
              },
            ]),
            reachPage('filters', '/filters', [
              {
                type: 'filter-bar',
                publishes: { bindTo: 'items-filter' },
                fields: [{ name: 'amount', label: 'Amount', kind: 'number' }],
              },
              {
                type: 'table',
                dataSource: { table: 'items', bindTo: 'items-filter', sharedFilter: {} },
              },
            ]),
            reachPage('budget', '/budgets/:id', [
              { type: 'spreadsheet', table: 'budgets', record: '$param.id', field: 'workbook' },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'New event' })).toHaveCSS(
        'border-top-width',
        '3px'
      )
      const calendar = page.locator('[data-component-type="event-calendar"]')
      for (const name of ['Previous period', 'Next period', 'Today']) {
        const button = calendar.getByRole('button', { name })
        await expect(button).toHaveCSS('border-top-width', '3px')
        await expect(button).toHaveCSS('border-top-style', 'dashed')
      }
      await expect(calendar.locator('[data-slot="toggle-group"]')).toHaveCSS('column-gap', '6px')

      await page.goto('/filters')
      const add = page.getByRole('button', { name: 'Add filter' })
      await add.click()
      const panel = page.getByRole('dialog', { name: 'Add filter' })
      await expect(panel).toBeVisible()
      await expect(add).toHaveCSS('border-top-width', '3px')
      await expect(panel.getByRole('button', { name: 'Add a condition' })).toHaveCSS(
        'border-top-width',
        '3px'
      )

      await createAuthenticatedAdmin({
        email: 'ines.morel@harbour-events.example',
        password: 'HarbourEvents-Ines-2027!',
        name: 'Inès Morel',
      })
      const created = await page.request.post('/api/tables/budgets/records', {
        data: { fields: { name: 'Spring season' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      await page.goto(`/budgets/${id}`)
      const sheet = page.locator('[data-component-type="spreadsheet"]')
      for (const name of ['Find', 'Format', 'Data']) {
        await expect(sheet.getByRole('button', { name, exact: true })).toHaveCSS(
          'border-top-width',
          '3px'
        )
      }
      await sheet.getByRole('button', { name: 'Format', exact: true }).click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu).toHaveCSS('border-top-left-radius', '0px')
    })

    await test.step('APP-DESIGN-COMPONENTS-035: a switch, a calendar, a select and an accordion carry the entry, then their own classes, on their root as served and once mounted', async () => {
      const entry = 'border-solid border-[3px]'
      await startServerWithSchema(
        {
          name: 'room-booking',
          design: {
            components: {
              switch: { parts: { root: entry } },
              calendar: { parts: { root: entry } },
              select: { parts: { root: entry } },
              accordion: { parts: { root: entry } },
            },
          },
          pages: [
            reachPage('book', '/', [
              {
                type: 'switch',
                props: { name: 'projector', label: 'Projector', className: 'border-dashed' },
              },
              { type: 'calendar', props: { className: 'border-dashed' } },
              {
                type: 'select',
                options: [
                  { label: 'Harbour room', value: 'harbour' },
                  { label: 'Garden room', value: 'garden' },
                ],
                props: { name: 'room', label: 'Room', className: 'border-dashed' },
              },
              {
                type: 'accordion',
                accordionType: 'single',
                props: { className: 'border-dashed' },
                children: [
                  {
                    type: 'container',
                    props: { id: 'catering' },
                    content: { title: 'Catering', body: 'Coffee and pastries at 9:00.' },
                  },
                ],
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const types = ['switch', 'calendar', 'select', 'accordion'] as const
      const html = await (await page.request.get('/')).text()
      for (const type of types) {
        const host = new RegExp(
          `<div[^>]*data-component-type="${type}"[^>]*>\\s*(<[a-z][a-z0-9-]*[^>]*>)?`
        ).exec(html)
        expect(host, `the ${type} is drawn in the server markup`).not.toBeNull()
        const [hostTag = '', firstChild = ''] = host ?? []
        const ordered = [hostTag.slice(0, hostTag.indexOf('>') + 1), firstChild].some((tag) => {
          const tokens = (/\bclass="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
          const at = tokens.indexOf('border-[3px]')
          return at !== -1 && at < tokens.indexOf('border-dashed')
        })
        expect(ordered, `the ${type}'s server root carries the entry, then its own class`).toBe(
          true
        )
      }
      await page.goto('/')
      await expect(page.getByText('Catering')).toBeVisible()
      for (const type of types) {
        const mounted = page
          .locator(`[data-component-type="${type}"]`)
          .locator('xpath=descendant-or-self::*[contains(@class, "border-dashed")]')
          .first()
        await expectClassOrder(mounted, 'border-[3px]', 'border-dashed')
      }
    })

    await test.step('APP-DESIGN-COMPONENTS-029: a role with a value paints its colour token, through a ramp step, and its dark value in dark mode', async () => {
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', brand: '#0b6b6b' },
          darkColors: { brand: '#5fd4d4' },
          ramps: { plum: { '500': '#8a1c7c' } },
          colorRoles: {
            ink: { value: '#123d82', dark: '#9fb8e8', usage: 'Body links and rules.' },
            'accent-ink': { value: 'plum-500', usage: 'Pull quotes only.' },
          },
        },
        pages: [
          reachPage('article', '/', [
            {
              type: 'text',
              element: 'p',
              content: 'Read the full report',
              props: { className: 'text-ink border-4 border-solid border-ink' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'The harbour reopened in spring.',
              props: { className: 'text-accent-ink' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'Subscribe',
              props: { className: 'text-brand' },
            },
          ]),
        ],
      })
      const paragraph = (text: string) => page.locator('p', { hasText: text })
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      await expect(paragraph('Subscribe')).toHaveCSS('color', 'rgb(11, 107, 107)')
      await expect(paragraph('Read the full report')).toHaveCSS('color', 'rgb(18, 61, 130)')
      await expect(paragraph('Read the full report')).toHaveCSS(
        'border-top-color',
        'rgb(18, 61, 130)'
      )
      await expect(paragraph('The harbour reopened in spring.')).toHaveCSS(
        'color',
        'rgb(138, 28, 124)'
      )
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')
      await expect(paragraph('Subscribe')).toHaveCSS('color', 'rgb(95, 212, 212)')
      await expect(paragraph('Read the full report')).toHaveCSS('color', 'rgb(159, 184, 232)')
      await page.emulateMedia({ colorScheme: 'light' })
    })

    await test.step('APP-DESIGN-COMPONENTS-039: a role’s dark value paints a palette colour with no dark value; a dark-only role must name a palette colour', async () => {
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', brand: '#0b6b6b' },
          colorRoles: { brand: { dark: '#5fd4d4', usage: 'Calls to action.' } },
        },
        pages: [
          reachPage('article', '/', [
            { type: 'text', content: 'Subscribe', props: { className: 'text-brand' } },
          ]),
        ],
      })
      const subscribe = page.getByText('Subscribe')
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      await expect(subscribe).toHaveCSS('color', 'rgb(11, 107, 107)')
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')
      await expect(subscribe).toHaveCSS('color', 'rgb(95, 212, 212)')
      await page.emulateMedia({ colorScheme: 'light' })
      const verdict = await validate({
        name: 'publisher',
        design: {
          colors: { brand: '#0b6b6b' },
          colorRoles: { ink: { dark: '#9fb8e8', usage: 'Body links.' } },
        },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      })
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain("'ink'")
      expect(verdict.output).toContain('design.colors')
    })

    await test.step('APP-DESIGN-COMPONENTS-040: an alert is tinted by the colour a role defines for its tone, as by a palette colour', async () => {
      await startServerWithSchema({
        name: 'publisher',
        design: {
          colors: { success: '#15803d' },
          colorRoles: { warning: { value: '#b45309', usage: 'Deadlines close to passing.' } },
        },
        pages: [
          reachPage('article', '/', [
            {
              type: 'alert',
              props: { variant: 'success' },
              title: 'Printed.',
              content: 'The winter issue is at the printer.',
            },
            {
              type: 'alert',
              props: { variant: 'warning' },
              title: 'Due soon.',
              content: 'The spring issue goes to print on Friday.',
            },
          ]),
        ],
      })
      await page.goto('/')
      const alert = (title: string) => page.getByRole('alert').filter({ hasText: title })
      await expect(alert('Printed.')).toHaveCSS('border-top-color', 'rgb(21, 128, 61)')
      await expect(alert('Due soon.')).toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
    })

    await test.step('APP-DESIGN-COMPONENTS-041: an alert whose alertVariant names a declared colour is tinted as one whose props.variant names it', async () => {
      await startServerWithSchema({
        name: 'facilities-desk',
        design: { colors: { warning: '#b45309', 'warning-light': '#fef3c7' } },
        pages: [
          reachPage('notices', '/', [
            {
              type: 'alert',
              alertVariant: 'warning',
              title: 'Badge renewal due.',
              content: 'Office badges expire on the 31st.',
            },
            {
              type: 'alert',
              props: { variant: 'warning' },
              title: 'Lift out of service.',
              content: 'Use the east stairs until Thursday.',
            },
            {
              type: 'alert',
              title: 'Kitchen restocked.',
              content: 'Fresh coffee on the second floor.',
            },
          ]),
        ],
      })
      await page.goto('/')
      const alert = (title: string) => page.getByRole('alert').filter({ hasText: title })
      for (const title of ['Lift out of service.', 'Badge renewal due.']) {
        await expect(alert(title)).toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
        await expect(alert(title)).toHaveCSS('background-color', 'rgb(254, 243, 199)')
      }
      await expect(alert('Kitchen restocked.')).toBeVisible()
      await expect(alert('Kitchen restocked.')).not.toHaveCSS('border-top-color', 'rgb(180, 83, 9)')
      await expect(alert('Kitchen restocked.')).not.toHaveCSS(
        'background-color',
        'rgb(254, 243, 199)'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-042: a card and a KPI entry’s padding win over the engine’s block padding, with a footer too, and a card’s own className wins over the entry', async () => {
      await startServerWithSchema(
        {
          name: 'finance-dashboard',
          design: {
            components: {
              card: { parts: { root: 'p-6' } },
              kpi: { parts: { root: 'p-6' } },
            },
          },
          tables: [
            {
              id: 1,
              name: 'invoices',
              permissions: { read: 'all', create: 'all' },
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            },
          ],
          pages: [
            reachPage('dashboard', '/', [
              {
                type: 'card',
                title: 'Quarterly revenue',
                props: { 'data-testid': 'revenue-card' },
                children: [{ type: 'text', content: 'Up 12% on the last quarter.' }],
                footer: [{ type: 'button', label: 'Open the report' }],
              },
              {
                type: 'card',
                props: { 'data-testid': 'notes-card' },
                children: [{ type: 'text', content: 'Two suppliers asked for earlier payment.' }],
              },
              {
                type: 'card',
                title: 'Board pack',
                props: { 'data-testid': 'board-card', className: 'p-8' },
                children: [{ type: 'text', content: 'Due to the board on the 20th.' }],
                footer: [{ type: 'button', label: 'Download the pack' }],
              },
              {
                type: 'kpi',
                label: 'Open invoices',
                props: { 'data-testid': 'invoices-kpi' },
                dataSource: { table: 'invoices' },
                kpiAggregate: { function: 'count' },
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      for (const reference of ['INV-2041', 'INV-2042', 'INV-2043']) {
        const response = await page.request.post('/api/tables/invoices/records', {
          data: { fields: { reference } },
        })
        expect(response.status(), await response.text()).toBe(201)
      }
      const padding = (testId: string) =>
        page.getByTestId(testId).evaluate((element) => {
          const style = globalThis.getComputedStyle(element)
          return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
        })
      await page.goto('/')
      await expect(page.getByTestId('invoices-kpi')).toContainText('3')
      for (const card of ['notes-card', 'revenue-card']) {
        await expect
          .poll(() => padding(card), { message: card })
          .toEqual(['24px', '24px', '24px', '24px'])
      }
      await expect
        .poll(async () => (await padding('invoices-kpi')).filter((_, side) => side % 2 === 0), {
          message: 'the KPI tile',
        })
        .toEqual(['24px', '24px'])
      await expect
        .poll(() => padding('board-card'), { message: 'the card with its own className' })
        .toEqual(['32px', '32px', '32px', '32px'])
      // The next boots declare no invoices: an emptied table may be dropped.
      await executeQuery('DELETE FROM invoices')
    })

    await test.step('APP-DESIGN-COMPONENTS-037: a role whose name is not a colour name is refused by validate and at boot, naming it', async () => {
      const typed = {
        name: 'publisher',
        design: { colorRoles: { 'Brand Ink': { value: '#123d82', usage: 'Body links.' } } },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      }
      const punctuated = {
        ...typed,
        design: { colorRoles: { 'ink;} p{color:#ff0000': { value: '#123d82' } } },
      }
      for (const [config, name] of [
        [typed, 'Brand Ink'],
        [punctuated, 'ink;} p{color:#ff0000'],
      ] as const) {
        const verdict = await validate(config)
        expect(verdict.exitCode, name).not.toBe(0)
        expect(verdict.output, name).toContain(`'${name}'`)
        expect(verdict.output, name).toContain('kebab-case')
      }
      await expect(startServerWithSchema(punctuated)).rejects.toThrow(/ink;\} p\{color/)
      const corrected = {
        ...typed,
        design: { colorRoles: { 'brand-ink': { value: '#123d82', usage: 'Body links.' } } },
        pages: [
          reachPage('article', '/', [
            { type: 'text', content: 'Read the report', props: { className: 'text-brand-ink' } },
          ]),
        ],
      }
      expect((await validate(corrected)).exitCode).toBe(0)
      await startServerWithSchema(corrected)
      await page.goto('/')
      await expect(page.getByText('Read the report')).toHaveCSS('color', 'rgb(18, 61, 130)')
    })

    await test.step('APP-DESIGN-COMPONENTS-038: a ramp step that leads back to itself is refused by validate and at boot, naming the loop', async () => {
      const looping = {
        name: 'publisher',
        design: {
          ramps: { plum: { '500': 'berry-500' }, berry: { '500': 'plum-500' } },
          colorRoles: { 'accent-ink': { value: 'plum-500', usage: 'Pull quotes only.' } },
        },
        pages: [reachPage('article', '/', [{ type: 'text', content: 'Read the report' }])],
      }
      const verdict = await validate(looping)
      expect(verdict.exitCode).not.toBe(0)
      expect(verdict.output).toContain('plum-500 → berry-500 → plum-500')
      await expect(startServerWithSchema(looping)).rejects.toThrow(/berry-500/)
      const ended = {
        ...looping,
        design: {
          ...looping.design,
          ramps: { plum: { '500': 'berry-500' }, berry: { '500': '#8a1c7c' } },
        },
      }
      expect((await validate(ended)).exitCode).toBe(0)
    })

    await test.step('Setup: a bilingual brochure with entries for the types it places and for types nothing places', async () => {
      await startServerWithSchema({
        name: 'harbour-brochure',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
        },
        design: {
          components: {
            text: { parts: { root: 'pt-[13px] tracking-[0.013em]' } },
            link: { parts: { root: 'pt-[17px]' } },
            'date-picker': { parts: { root: 'pt-[19px]' } },
            kanban: { parts: { root: 'pt-[23px] tracking-[0.023em] gap-[23px]' } },
            matrix: { parts: { root: 'pt-[29px]' } },
            gallery: { parts: { root: 'pt-[31px]' } },
          },
        },
        pages: [
          reachPage('home', '/', [
            { type: 'text', element: 'h1', content: 'Harbour tours' },
            { type: 'link', content: 'Book a tour', props: { href: '/book' } },
          ]),
          reachPage('book', '/book', [
            { type: 'text', element: 'h1', content: 'Book a tour' },
            { type: 'date-picker', props: { name: 'day' } },
          ]),
        ],
      })
    })

    await test.step('APP-DESIGN-COMPONENTS-030: the stylesheet carries the entries of the types the app draws, and none of the others', async () => {
      await page.goto('/en/')
      await expect(page.getByRole('heading', { name: 'Harbour tours' })).toHaveCSS(
        'padding-top',
        '13px'
      )
      const stylesheet = await page.evaluate(async () => {
        const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*=".css"]')
        return link === null ? '' : (await fetch(link.href)).text()
      })
      expect(stylesheet).toContain('pt-\\[13px\\]')
      expect(stylesheet).toContain('pt-\\[17px\\]')
      expect(stylesheet).toContain('pt-\\[19px\\]')
      expect(stylesheet).not.toContain('pt-\\[23px\\]')
      expect(stylesheet).not.toContain('pt-\\[29px\\]')
      expect(stylesheet).not.toContain('pt-\\[31px\\]')
      await page.goto('/en/book')
      await expect(page.locator('[data-component-type="date-picker"]').first()).toHaveCSS(
        'padding-top',
        '19px'
      )
    })

    await test.step('APP-DESIGN-COMPONENTS-031: a page of the multilingual app copies no entry of a type it does not draw', async () => {
      const html = await (await page.request.get('/en/')).text()
      expect(html).toContain('tracking-[0.013em]')
      expect(html).not.toContain('tracking-[0.023em]')
      expect(html).not.toContain('gap-[23px]')
    })

    await test.step('APP-DESIGN-COMPONENTS-033: a date picker’s and a filter bar’s panel say the side they opened on, one entry giving the same gap on both', async () => {
      const gap =
        '[&_[data-slot=popover-content]]:data-[side=top]:mb-2 [&_[data-slot=popover-content]]:data-[side=bottom]:mt-2'
      await startServerWithSchema(
        {
          name: 'harbour-bookings',
          design: {
            components: {
              'date-picker': { parts: { root: gap } },
              'filter-bar': { parts: { root: gap } },
            },
          },
          tables: [
            {
              id: 1,
              name: 'bookings',
              permissions: { read: 'all' },
              fields: [
                { id: 1, name: 'guest', type: 'single-line-text' },
                { id: 2, name: 'party_size', type: 'decimal' },
              ],
            },
          ],
          pages: [
            reachPage('day', '/', [
              { type: 'container', props: { className: 'h-[700px]' } },
              { type: 'date-picker', props: { name: 'day' } },
            ]),
            reachPage('bookings', '/bookings', [
              { type: 'container', props: { className: 'h-[700px]' } },
              {
                type: 'filter-bar',
                publishes: { bindTo: 'bookings-filter' },
                fields: [{ name: 'party_size', label: 'Party size', kind: 'number' }],
              },
              {
                type: 'table',
                dataSource: { table: 'bookings', bindTo: 'bookings-filter', sharedFilter: {} },
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      for (const { path, trigger, panelOf } of [
        {
          path: '/',
          trigger: (on: Page) =>
            on.locator('[data-component-type="date-picker"]').getByRole('button').first(),
          panelOf: (on: Page) => on.locator('[data-slot="popover-content"]'),
        },
        {
          path: '/bookings',
          trigger: (on: Page) => on.getByRole('button', { name: 'Add filter' }),
          panelOf: (on: Page) => on.getByRole('dialog', { name: 'Add filter' }),
        },
      ]) {
        for (const { height, side } of [
          { height: 800, side: 'top' },
          { height: 1400, side: 'bottom' },
        ] as const) {
          await page.setViewportSize({ width: 1280, height })
          await page.goto(path)
          await trigger(page).scrollIntoViewIfNeeded()
          await trigger(page).click()
          const panel = panelOf(page)
          await expect(panel).toBeVisible()
          await expect.poll(async () => (await gapBetween(trigger(page), panel)).side).toBe(side)
          await expect(panel).toHaveAttribute('data-side', side)
          expect((await gapBetween(trigger(page), panel)).gap).toBeCloseTo(8, 0)
        }
      }
      await page.setViewportSize({ width: 1280, height: 720 })
    })

    await test.step('APP-DESIGN-COMPONENTS-034: an entry wins without `!` over the placement styles of a button, a marquee row and a matrix row line', async () => {
      await startServerWithSchema(
        {
          name: 'ops-wiki',
          design: {
            colors: { border: '#1b1614', 'muted-foreground': '#6b6765' },
            components: {
              button: { parts: { root: 'min-h-[56px]' } },
              marquee: {
                parts: {
                  root: '[&_[data-marquee-group]]:justify-start [&_[data-marquee-group]]:min-w-0',
                },
              },
              matrix: { parts: { root: '[&_tr]:border-b [&_tr]:border-muted-foreground' } },
            },
          },
          tables: [
            {
              id: 1,
              name: 'teams',
              permissions: { read: 'all', create: 'all' },
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
            {
              id: 2,
              name: 'services',
              permissions: { read: 'all', create: 'all' },
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
            {
              id: 3,
              name: 'ownerships',
              permissions: { read: 'all', create: 'all' },
              fields: [
                {
                  id: 1,
                  name: 'team',
                  type: 'relationship',
                  relatedTable: 'teams',
                  relationType: 'many-to-one',
                },
                {
                  id: 2,
                  name: 'service',
                  type: 'relationship',
                  relatedTable: 'services',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'ops', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            reachPage('home', '/', [
              { type: 'button', label: 'Page the on-call' },
              { type: 'container', children: [{ type: 'button', label: 'Open the runbook' }] },
              {
                type: 'marquee',
                children: [
                  { type: 'text', element: 'p', content: 'Database maintenance Sunday 02:00' },
                  { type: 'text', element: 'p', content: 'Records API on the new cluster' },
                ],
              },
              {
                type: 'matrix',
                dataSource: {
                  nodes: [
                    { table: 'teams', kind: 'team', labelField: 'name' },
                    { table: 'services', kind: 'service', labelField: 'name' },
                  ],
                  edges: [
                    { table: 'ownerships', fromField: 'team', toField: 'service', opsField: 'ops' },
                  ],
                },
                rows: { kinds: ['service'] },
                columns: { kinds: ['team'] },
                cell: { glyph: 'ops-label', opsField: 'ops' },
                label: 'Who works on what',
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const create = async (table: string, fields: Readonly<Record<string, unknown>>) => {
        const response = await page.request.post(`/api/tables/${table}/records`, {
          data: { fields },
        })
        expect(response.status(), await response.text()).toBe(201)
        return ((await response.json()) as { id: string | number }).id
      }
      const finance = await create('teams', { name: 'Finance' })
      const operations = await create('teams', { name: 'Operations' })
      const database = await create('services', { name: 'Database' })
      const recordsApi = await create('services', { name: 'Records API' })
      await create('ownerships', { team: finance, service: recordsApi, ops: 'read' })
      await create('ownerships', { team: operations, service: database, ops: 'read' })

      // WHEN: the on-call engineer opens the wiki
      await page.goto('/')

      // THEN: the button inside the container is as tall as the one outside it
      await expect(page.getByRole('button', { name: 'Page the on-call' })).toHaveCSS(
        'min-height',
        '56px'
      )
      await expect(page.getByRole('button', { name: 'Open the runbook' })).toHaveCSS(
        'min-height',
        '56px'
      )

      // AND: the marquee row starts at its start edge with no minimum width.
      // The row is as wide as its items once its minimum goes, so no item's
      // position tells a start row from the engine's spaced one: the computed
      // alignment does. Chromium reports a computed `flex-start` as
      // `flow-start`; either spelling is the start edge, and the engine's own
      // `space-around` is neither.
      const group = page.locator('[data-marquee-group]').first()
      await expect
        .poll(() => styleOf(group, 'justify-content'), { message: 'the marquee row alignment' })
        .toMatch(/^(?:flex|flow)-start$/)
      await expect(group).toHaveCSS('min-width', '0px')

      // AND: each matrix table row shows the row's grey line, which no cell covers
      const twin = page.locator('table[data-matrix-twin]')
      const row = twin.locator('tbody tr').first()
      await expect(row).toHaveCSS('border-bottom-color', 'rgb(107, 103, 101)')
      const cell = row.locator('th, td').first()
      const cellLine = {
        width: await styleOf(cell, 'border-bottom-width'),
        color: await styleOf(cell, 'border-bottom-color'),
      }
      expect(
        cellLine.width === '0px' || cellLine.color === 'rgb(107, 103, 101)',
        `a cell draws its own line: ${JSON.stringify(cellLine)}`
      ).toBe(true)
    })

    await test.step('APP-DESIGN-COMPONENTS-043: an event calendar entry draws a line under every day without !, the last week included, over the calendar’s own stylesheet', async () => {
      await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
      await startServerWithSchema(
        {
          name: 'editorial-calendar',
          design: {
            colors: { foreground: '#1b1614' },
            components: { 'event-calendar': { parts: { day: 'border-b border-foreground' } } },
          },
          tables: [
            {
              id: 1,
              name: 'pieces',
              permissions: { read: 'all', create: 'all' },
              fields: [
                { id: 1, name: 'headline', type: 'single-line-text' },
                { id: 2, name: 'publish_on', type: 'date' },
              ],
            },
          ],
          pages: [
            reachPage('calendar', '/', [
              {
                type: 'event-calendar',
                dataSource: { table: 'pieces' },
                dateField: 'publish_on',
                labelField: 'headline',
                defaultView: 'month',
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const piece = await page.request.post('/api/tables/pieces/records', {
        data: { fields: { headline: 'Autumn pricing note', publish_on: '2026-10-06' } },
      })
      expect(piece.status(), await piece.text()).toBe(201)
      await page.setViewportSize({ width: 1280, height: 1000 })
      await page.goto('/')
      await expect(page.getByText('Autumn pricing note')).toBeVisible()
      const days = page.getByRole('cell', { name: /^[A-Z][a-z]+ \d{1,2}, 2026$/ })
      await expect(days.first()).toBeVisible()
      const midMonth = page.getByRole('cell', { name: 'October 14, 2026', exact: true })
      await expect(midMonth).toHaveCSS('border-bottom-width', '1px')
      await expect(midMonth).toHaveCSS('border-bottom-color', 'rgb(27, 22, 20)')
      const lines = await days.evaluateAll((cells) =>
        cells.map((cell) => {
          const style = globalThis.getComputedStyle(cell)
          return `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`
        })
      )
      expect(lines.length, 'the days of the month grid').toBeGreaterThanOrEqual(35)
      expect(lines.filter((line) => line !== '1px solid rgb(27, 22, 20)')).toEqual([])
    })

    await test.step('APP-DESIGN-COMPONENTS-046: a tab, a toggle-group item and a toggle carry their label in `data-label`, served and mounted, and a class reading it keeps the next tab still', async () => {
      const tab = '[&_[role=tab]]'
      const reserve = [
        `${tab}:flex-col`,
        `${tab}:after:content-[attr(data-label)]`,
        `${tab}:after:block`,
        `${tab}:after:h-0`,
        `${tab}:after:invisible`,
        `${tab}:after:overflow-hidden`,
        `${tab}:after:font-semibold`,
        '[&_[role=tab][aria-selected=true]]:font-semibold',
      ].join(' ')
      const account = {
        name: 'account',
        design: { components: { tabs: { parts: { list: reserve } } } },
        pages: [
          reachPage('account', '/', [
            {
              type: 'tabs',
              defaultTab: 'summary',
              panels: [
                { id: 'summary', label: 'Summary', body: 'Balance and next payment' },
                { id: 'invoices', label: 'Invoices', body: 'Twelve invoices this year' },
                { id: 'notes', label: 'Notes', body: 'Two notes from the account manager' },
              ],
            },
            {
              type: 'toggle-group',
              toggleType: 'single',
              options: [
                { label: 'Monthly', value: 'monthly' },
                { label: 'Yearly', value: 'yearly' },
              ],
            },
            { type: 'toggle', pressed: false, props: { label: 'Paperless' } },
          ]),
        ],
      }
      expect((await validate(account)).exitCode).toBe(0)
      const otherRead = await validate({
        ...account,
        design: { components: { tabs: { parts: { list: `${tab}:after:content-[attr(title)]` } } } },
      })
      expect(otherRead.exitCode).not.toBe(0)
      expect(otherRead.output).toContain('`attr(`')
      await startServerWithSchema(account, { freshDatabase: true })
      const served = await serverBody(page.request)
      for (const label of ['Summary', 'Invoices', 'Notes', 'Paperless']) {
        expect(served, `data-label of ${label}`).toContain(`data-label="${label}"`)
      }
      await page.goto('/')
      await expect(page.getByRole('tab', { name: 'Notes' })).toHaveAttribute('data-label', 'Notes')
      await expect(
        page.locator('[data-slot="toggle-group-item"]').filter({ hasText: 'Yearly' })
      ).toHaveAttribute('data-label', 'Yearly')
      await expect(page.locator('[data-slot="toggle"]')).toHaveAttribute('data-label', 'Paperless')
      const notes = page.getByRole('tab', { name: 'Notes' })
      const before = (await notes.boundingBox())?.x
      const invoices = page.getByRole('tab', { name: 'Invoices' })
      await invoices.click()
      await expect(invoices).toHaveAttribute('aria-selected', 'true')
      await expect(invoices).toHaveCSS('font-weight', '600')
      expect(before).toBeDefined()
      expect((await notes.boundingBox())?.x).toBe(before)
    })

    await test.step('APP-DESIGN-COMPONENTS-047: the list row and the board card that open the page being read are marked current and take the entry’s `current` state, and no other', async () => {
      await startServerWithSchema(
        {
          name: 'order-desk',
          design: {
            components: {
              list: { states: { current: { item: 'border-l-4 border-l-foreground' } } },
              kanban: {
                states: { current: { card: 'outline-2 outline-solid outline-foreground' } },
              },
            },
          },
          tables: [
            {
              id: 1,
              name: 'orders',
              permissions: { read: 'all', create: 'all' },
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'status',
                  type: 'status',
                  options: [{ value: 'new' }, { value: 'paid' }, { value: 'late' }],
                },
              ],
            },
          ],
          pages: [
            reachPage('order', '/orders/:id', [
              {
                type: 'list',
                props: { 'data-testid': 'order-list' },
                dataSource: { table: 'orders' },
                onRowClick: { type: 'navigate', path: '/orders/$record.id' },
                listDisplay: { itemTemplate: { title: '$record.title' } },
              },
              {
                type: 'kanban',
                dataSource: { table: 'orders' },
                kanbanGroupBy: { field: 'status' },
                card: {
                  onClick: { type: 'navigate', path: '/orders/$record.id' },
                  children: [{ type: 'text', element: 'h3', content: '$record.title' }],
                },
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const ids: Record<string, string> = {}
      for (const [title, status] of [
        ['Harbour Café, 40 crates', 'new'],
        ['Nordic Bakery, 12 crates', 'paid'],
        ['Lindqvist Hotel, 75 crates', 'late'],
      ] as const) {
        const created = await page.request.post('/api/tables/orders/records', {
          data: { fields: { title, status } },
        })
        expect(created.status(), await created.text()).toBe(201)
        ids[title] = String(((await created.json()) as { id: string | number }).id)
      }
      await page.goto(`/orders/${ids['Nordic Bakery, 12 crates']}`)
      const list = page.getByTestId('order-list')
      const row = (title: string) => list.locator('[data-slot="item"]').filter({ hasText: title })
      await expect(row('Harbour Café, 40 crates')).toBeVisible()
      const nordicRow = row('Nordic Bakery, 12 crates')
      await expect(
        nordicRow.locator(`xpath=self::*[@aria-current="page"] | .//*[@aria-current="page"]`)
      ).toHaveCount(1)
      await expect(nordicRow).toHaveCSS('border-left-width', '4px')
      await expect(list.locator('[aria-current="page"]')).toHaveCount(1)
      await expect(row('Harbour Café, 40 crates')).toHaveCSS('border-left-width', '0px')
      const card = (title: string) => page.locator('[data-card]').filter({ hasText: title })
      await expect(card('Lindqvist Hotel, 75 crates')).toBeVisible()
      await expect(card('Nordic Bakery, 12 crates')).toHaveAttribute('aria-current', 'page')
      await expect(card('Nordic Bakery, 12 crates')).toHaveCSS('outline-style', 'solid')
      await expect(card('Lindqvist Hotel, 75 crates')).not.toHaveAttribute('aria-current', 'page')
      await expect(card('Lindqvist Hotel, 75 crates')).toHaveCSS('outline-style', 'none')
    })

    await test.step('APP-DESIGN-COMPONENTS-044: a focused control shows no band of the ground, an entry’s outline is its only mark, and an entry that removes it gets the ring back', async () => {
      const outline = 'outline-2 outline-offset-4 outline-solid outline-foreground'
      const showcase = (button: Readonly<Record<string, unknown>>) => ({
        name: 'brand-kit',
        design: {
          colors: { background: '#ffffff', foreground: '#1b1614', muted: '#ebe8e3' },
          components: { link: { states: { focusVisible: { root: outline } } }, button },
        },
        pages: [
          reachPage('showcase', '/', [
            {
              type: 'container',
              props: { className: 'bg-muted p-6 flex gap-6' },
              children: [
                { type: 'link', content: 'Brand guidelines', props: { href: '/guidelines' } },
                { type: 'button', children: ['Download the kit'] },
              ],
            },
            { type: 'code', content: 'npm install @brand/tokens' },
          ]),
        ],
      })
      await startServerWithSchema(showcase({ states: { focusVisible: { root: outline } } }), {
        freshDatabase: true,
      })
      await page.goto('/')
      for (const target of [
        page.getByRole('link', { name: 'Brand guidelines' }),
        page.getByRole('button', { name: 'Download the kit' }),
      ]) {
        await tabTo(page, target)
        await expect(target).toHaveCSS('outline-style', 'solid')
        await expect(target).toHaveCSS('outline-width', '2px')
        await expect(target).toHaveCSS('outline-offset', '4px')
        await expect
          .poll(() => ringLayersOf(target), { message: 'an outline-only indicator' })
          .toEqual([])
      }
      for (const target of [
        page.locator('[data-slot="code-block-copy-button"]'),
        page.getByRole('link', { name: /skip to/i }),
      ]) {
        await tabTo(page, target)
        await expectVisibleFocusIndicator(target, 'the focused control')
        await expect
          .poll(async () =>
            (await ringLayersOf(target)).filter((ring) => ring.color === 'rgb(255, 255, 255)')
          )
          .toEqual([])
      }
      await startServerWithSchema(showcase({ states: { focusVisible: { root: 'outline-0' } } }), {
        freshDatabase: true,
      })
      await page.goto('/')
      const download = page.getByRole('button', { name: 'Download the kit' })
      await tabTo(page, download)
      await expect
        .poll(async () => (await ringLayersOf(download)).length, { message: 'the engine ring' })
        .toBeGreaterThan(0)
      await expect
        .poll(async () =>
          (await ringLayersOf(download)).filter((ring) => ring.color === 'rgb(255, 255, 255)')
        )
        .toEqual([])
    })

    await test.step('APP-DESIGN-COMPONENTS-045: `design.components.command` styles the palette’s panel, search box, group names, rows, keycaps and highlighted row, placed or built-in', async () => {
      await startServerWithSchema(
        {
          name: 'brand-kit',
          design: {
            components: {
              command: {
                parts: {
                  root: 'border-4 rounded-none',
                  input: 'h-12',
                  groupLabel: 'uppercase',
                  item: 'min-h-11',
                  shortcut: 'underline',
                },
                states: { selected: { item: 'italic' } },
              },
            },
          },
          pages: [
            reachPage('workspace', '/', [
              { type: 'text', element: 'h1', content: 'Workspace' },
              {
                type: 'command',
                groups: [
                  {
                    label: 'Go to',
                    items: [
                      { label: 'Invoices', href: '/invoices', shortcut: ['G', 'I'] },
                      { label: 'Customers', href: '/customers', shortcut: ['G', 'C'] },
                    ],
                  },
                ],
              },
            ]),
            reachPage('reports', '/reports', [{ type: 'text', element: 'h1', content: 'Reports' }]),
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Workspace', level: 1 })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('option', { name: /Invoices/ })).toBeVisible()
      await expect(palette).toHaveCSS('border-top-width', '4px')
      await expect(palette).toHaveCSS('border-top-left-radius', '0px')
      await expect(palette.locator('[data-slot="command-input"]')).toHaveCSS('height', '48px')
      await expect(palette.locator('[cmdk-group-heading]').first()).toHaveCSS(
        'text-transform',
        'uppercase'
      )
      const rows = palette.locator('[data-slot="command-item"]')
      await expect(rows.first()).toHaveCSS('min-height', '44px')
      await expect(palette.locator('[data-slot="command-shortcut"]').first()).toHaveCSS(
        'text-decoration-line',
        'underline'
      )
      const invoices = rows.filter({ hasText: 'Invoices' })
      const customers = rows.filter({ hasText: 'Customers' })
      await expect(invoices).toHaveAttribute('data-selected', 'true')
      await expect(invoices).toHaveCSS('font-style', 'italic')
      await expect(customers).toHaveCSS('font-style', 'normal')
      await expect(palette.getByRole('combobox')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(customers).toHaveAttribute('data-selected', 'true')
      await expect(customers).toHaveCSS('font-style', 'italic')
      await expect(invoices).toHaveCSS('font-style', 'normal')
      await page.keyboard.press('Escape')
      await page.goto('/reports')
      await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const builtIn = page.getByRole('dialog', { name: 'Command palette' })
      await expect(builtIn).toBeVisible()
      await expect(builtIn).toHaveCSS('border-top-width', '4px')
      await expect(builtIn.locator('[data-slot="command-input"]')).toHaveCSS('height', '48px')
    })

    await test.step('APP-DESIGN-COMPONENTS-048: a placed toast draws its translated title before the message, a status icon hidden from assistive technology, and the entry’s parts', async () => {
      await startServerWithSchema(
        {
          name: 'invoicing',
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            translations: { fr: { 'toast.sent': 'Envoyée.' } },
          },
          design: {
            components: {
              toast: { parts: { icon: 'size-6', title: 'font-bold', description: 'text-xs' } },
            },
          },
          pages: [
            {
              name: 'invoice',
              path: '/',
              meta: { lang: 'fr-FR', title: 'Facture 1043', description: 'La facture 1043' },
              components: [
                { type: 'text', element: 'h1', content: 'Facture 1043' },
                {
                  type: 'toast',
                  toastVariant: 'success',
                  title: '$t:toast.sent',
                  content: 'La facture 1043 est partie chez Harbour Café.',
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      const toast = page.locator('[data-placed-toast]')
      await expect(toast).toBeVisible()
      const title = toast.locator('[data-slot="toast-title"]')
      const message = toast.locator('[data-slot="toast-description"]')
      await expect(title).toHaveText('Envoyée.')
      await expect(message).toHaveText('La facture 1043 est partie chez Harbour Café.')
      expect(
        await title.evaluate(
          (element, other) =>
            other !== null &&
            (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          await message.elementHandle()
        )
      ).toBe(true)
      await expect(toast).not.toContainText('$t:')
      const icon = toast.locator('[data-slot="toast-icon"]')
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
      await expect(icon).toHaveCSS('width', '24px')
      await expect(title).toHaveCSS('font-weight', '700')
      await expect(message).toHaveCSS('font-size', '12px')
    })

    await test.step('APP-DESIGN-COMPONENTS-049: a toast an action raises on success shows its translated title before the message', async () => {
      await startServerWithSchema(
        {
          name: 'address-book',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: { en: { 'toast.saved': 'Saved.' } },
          },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'email', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            reachPage('contact', '/contacts/:id', [
              {
                type: 'form',
                props: { id: 'edit-contact-form' },
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'contacts',
                  onSuccess: {
                    toast: {
                      title: '$t:toast.saved',
                      message: 'Ada Lovelace is up to date.',
                      variant: 'success',
                    },
                  },
                },
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
      )
      await page.goto('/contacts/1')
      await page.locator('[name="name"]').fill('Ada Lovelace')
      await page.locator('#edit-contact-form button[type="submit"]').click()
      await expect(page.getByText('Ada Lovelace is up to date.')).toBeVisible()
      const message = page
        .locator('[data-slot="toast-description"]')
        .filter({ hasText: 'Ada Lovelace is up to date.' })
      await expect(message).toBeVisible()
      const title = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Saved.' })
      await expect(title).toBeVisible()
      expect(
        await title.evaluate(
          (element, other) =>
            other !== null &&
            (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          await message.elementHandle()
        )
      ).toBe(true)
      await expect(page.getByText('$t:toast.saved')).toHaveCount(0)
    })
  }
)
