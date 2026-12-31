/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mount's two OPERATOR merges, and the invariants that bound each.
 *
 * Both exist for one surface — the design-system Components page, which draws
 * the operator's own templates by reference — and both are only expressible
 * here, because this is the single place that holds the operator's app and the
 * console's at once. A config page can NAME a template; it cannot put one into
 * the app that renders it.
 *
 * What is asserted is the BOUND rather than the merge. That a template arrives
 * is what the E2E specs read off the rendered page; what they cannot see is the
 * order it arrives in, or the language table it arrives beside — and both of
 * those are the difference between a documentation surface and one an operator
 * can repaint Sovrium's own furniture through.
 */

import { describe, expect, test } from 'bun:test'
import { buildEmbeddedAppMounts, synthesiseMountSurface } from './embedded-app-mount'
import type { MountSurfaceInput } from './embedded-app-mount'
import type { EmbeddedAppMount } from '@/application/ports/contracts/embedded-app-mount'
import type { App } from '@/domain/models/app'

/** The path the two merges are scoped to — the Components index. */
const COMPONENTS_PATH = '/design-system/components'

/** A name BOTH apps declare, which is what makes the ordering assertion real. */
const COLLIDING_NAME = 'site-header'

/** A translation key both apps declare, for the same reason. */
const COLLIDING_KEY = 'nav.services'

const consoleApp = (): App =>
  ({
    name: 'console',
    components: [
      { name: COLLIDING_NAME, type: 'container', element: 'div', children: [] },
      { name: 'console-only', type: 'container', element: 'div', children: [] },
    ],
    languages: {
      default: 'en',
      supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
      detectBrowser: false,
      translations: { en: { [COLLIDING_KEY]: 'Console services', 'console.only': 'Console' } },
    },
    pages: [],
  }) as unknown as App

const operatorApp = (): App =>
  ({
    name: 'operator',
    components: [
      { name: COLLIDING_NAME, type: 'container', element: 'div', children: [] },
      { name: 'operator-only', type: 'container', element: 'div', children: [] },
    ],
    languages: {
      default: 'fr',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { [COLLIDING_KEY]: 'Operator services', 'operator.only': 'Operator' },
        fr: { [COLLIDING_KEY]: 'Services opérateur' },
      },
    },
    pages: [],
  }) as unknown as App

const mount = (): EmbeddedAppMount =>
  ({
    basePath: '/_admin',
    presetApp: consoleApp(),
    publicPaths: new Set<string>(),
  }) as unknown as EmbeddedAppMount

const outcomeFor = async (mountPath: string): Promise<{ kind: string; app?: App }> => {
  const input = {
    mount: mount(),
    operatorApp: operatorApp(),
    scopedApp: consoleApp(),
    mountPath,
    request: { canEdit: true, canAdministerAccounts: true },
  } as unknown as MountSurfaceInput
  return (await synthesiseMountSurface(input)) as unknown as { kind: string; app?: App }
}

/**
 * The merged app for a path, and a HARD FAILURE when nothing was merged.
 *
 * `kind: 'none'` yields no app at all, so every `not.toContain` below would
 * pass for the worst possible reason — the shape a vacuous assertion takes on
 * this seam. Asserting the kind is what makes an absence mean "merged, and this
 * name is not in it" rather than "nothing ran".
 */
const surfaceFor = async (mountPath: string): Promise<App> => {
  const outcome = await outcomeFor(mountPath)
  expect(outcome.kind, `${mountPath}: nothing was merged, so an absence proves nothing`).toBe('app')
  return outcome.app as App
}

/** The names of an app's templates, in declaration order. */
const namesOf = (app: App): readonly string[] =>
  ((app.components ?? []) as readonly { readonly name?: string }[]).flatMap((component) =>
    typeof component.name === 'string' ? [component.name] : []
  )

describe('synthesiseMountSurface — the operator components merge', () => {
  test('CONSOLE definitions come FIRST, so an operator cannot shadow the chrome', async () => {
    // `renderComponentReference` takes the FIRST match, so order IS the
    // authorisation rule here. An operator who names a template after a piece
    // of Sovrium's chrome must not be able to have the console render theirs as
    // its own furniture — on a page whose content they control. (A specimen's
    // `indexTemplatesByName` takes the LAST, so a card draws the operator's.)
    const names = namesOf(await surfaceFor(COMPONENTS_PATH))
    expect(names).toContain('operator-only')
    expect(names.indexOf(COLLIDING_NAME)).toBe(0)
    expect(names.indexOf('console-only')).toBeLessThan(names.indexOf('operator-only'))
  })

  test('merges on the sub-route too, and NOWHERE else', async () => {
    // The surface is TWO routes — the index and the bookmarkable expanded card
    // — so a gate written for one leaves the other drawing "Component not
    // found" on the page whose entire purpose is showing the component.
    expect(namesOf(await surfaceFor(`${COMPONENTS_PATH}/${COLLIDING_NAME}`))).toContain(
      'operator-only'
    )
    // And every other console path merges NOTHING — asserted as the outcome
    // kind rather than as a missing name, because `none` carries no app and an
    // absence read off one would be satisfied by a merge that never ran. This
    // is the half a page-level fix would fail: merging wholesale would satisfy
    // the two above and quietly hand every console surface the operator's
    // templates.
    expect((await outcomeFor('/design-system/foundations')).kind).toBe('none')
    expect((await outcomeFor('/env')).kind).toBe('none')
    // A deeper segment names no card and is about to 404, so it merges nothing.
    expect((await outcomeFor(`${COMPONENTS_PATH}/a/b`)).kind).toBe('none')
  })
})

describe('synthesiseMountSurface — the operator languages merge', () => {
  test('borrows only a SUPPORTED code, and the console keeps its own keys', async () => {
    const app = await surfaceFor(COMPONENTS_PATH)
    const languages = app.languages as
      | { readonly translations?: Readonly<Record<string, Readonly<Record<string, string>>>> }
      | undefined
    const tables = languages?.translations ?? {}

    // The operator's own key arrives — without it the page prints `$t:` keys as
    // body text.
    expect(tables['en']?.['operator.only']).toBe('Operator')

    // A colliding key stays the CONSOLE's. An author override outranks the
    // built-in interpreter strings, so a borrowed table reaches every shared
    // page component the console dogfoods; losing this is how an operator
    // repaints Sovrium's furniture.
    expect(tables['en']?.[COLLIDING_KEY]).toBe('Console services')

    // And the console's OWN table survives: the preset carries its whole chrome
    // vocabulary there.
    expect(tables['en']?.['console.only']).toBe('Console')

    // A code the console does not support is left behind, so a French
    // operator's table cannot reach the console at all.
    expect(tables['fr']).toBeUndefined()
  })

  test('leaves the console’s own locale declaration alone', async () => {
    const languages = (await surfaceFor(COMPONENTS_PATH)).languages as
      | { readonly default?: string; readonly supported?: readonly { readonly code: string }[] }
      | undefined
    // `default`, `supported` and `detectBrowser` stay the console's — the
    // operator here declares `fr` as its default, and honouring that would hand
    // an operator on a French app a half-translated console.
    expect(languages?.default).toBe('en')
    expect((languages?.supported ?? []).map((entry) => entry.code)).toEqual(['en'])
  })

  test('merges nothing on any other path', async () => {
    // Same reading as the components sibling: the discriminator is that NO app
    // is synthesised at all, which is stronger than a missing key on one.
    expect((await outcomeFor('/design-system/voice')).kind).toBe('none')
  })
})

/** An operator font stylesheet, root-relative to the operator's own site. */
const FONT_URL = '/fonts/sheet.css'

const presetWithLinks = (): App =>
  ({
    name: 'console',
    pages: [
      {
        name: 'login',
        path: '/login',
        components: [
          { type: 'link', href: '/forgot-password', content: 'Forgot?' },
          { type: 'container', props: { 'data-admin-base-path': '/' }, children: [] },
          { type: 'button', action: { type: 'navigate', path: '/profile' } },
          { type: 'navigation', items: [{ label: 'Home', url: '/' }] },
        ],
      },
    ],
  }) as unknown as App

const operatorWithFont = (): App =>
  ({
    name: 'operator',
    design: {
      typeScale: {
        families: { body: { family: 'Acme Sans', fallback: 'system-ui', url: FONT_URL } },
      },
    },
    pages: [],
  }) as unknown as App

const mountedPreset = (): Record<string, unknown> => {
  const [mounted] = buildEmbeddedAppMounts(operatorWithFont(), presetWithLinks, 'on')
  expect(mounted, 'the console is mounted').toBeDefined()
  return mounted!.presetApp as unknown as Record<string, unknown>
}

describe('buildEmbeddedAppMounts — the operator design is never walked as navigation', () => {
  test('a cascaded font url keeps the address the operator wrote', () => {
    const design = mountedPreset()['design'] as {
      typeScale: { families: { body: { url: string } } }
    }
    expect(design.typeScale.families.body.url).toBe(FONT_URL)
  })

  test("every navigation value of the console's own pages still moves onto the base", () => {
    const serialised = JSON.stringify(mountedPreset()['pages'])
    expect(serialised).toContain('"href":"/_admin/forgot-password"')
    expect(serialised).toContain('"data-admin-base-path":"/_admin"')
    expect(serialised).toContain('"path":"/_admin/profile"')
    expect(serialised).toContain('"url":"/_admin"')
    // A page route is matched after the base is stripped, so it is never moved.
    expect(serialised).toContain('"path":"/login"')
  })
})
