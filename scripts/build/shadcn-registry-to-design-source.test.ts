/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { SOURCE_PATH } from './generate-default-design'
import { SHADCN_REGISTRY_DIR } from './pull-shadcn-registry'
import {
  ACCESSIBILITY_FLOOR,
  SHADCN_RADIUS_LADDER,
  RETIRED_SV_ROLE_TWINS,
  chartHex,
  readShadcnRegistrySnapshot,
  shadcnRegistryToDesignSource,
  type ShadcnRegistrySnapshot,
} from './shadcn-registry-to-design-source'
import { SOVRIUM_DESIGN_REMAINDER as REMAINDER } from './sovrium-design-remainder'
import type { BlockItem, DefaultDesignSource, TokenBlock } from './design-source-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')

const snapshot = readShadcnRegistrySnapshot()
// The annotation IS the type assertion: the transformer's output must be a
// DefaultDesignSource, the object the generator consumes, or this file does
// not typecheck.
const output: DefaultDesignSource = shadcnRegistryToDesignSource(snapshot, REMAINDER)

const neutral = JSON.parse(
  readFileSync(join(REPO_ROOT, SHADCN_REGISTRY_DIR, 'colors/neutral.json'), 'utf8')
) as {
  readonly cssVarsV4: {
    readonly light: Readonly<Record<string, string>>
    readonly dark: Readonly<Record<string, string>>
  }
}

/** The shadcn-named declarations of a block (the remainder's `--sv-*` set aside). */
const declarations = (block: TokenBlock): ReadonlyMap<string, string> =>
  new Map(
    block.items.flatMap((item: BlockItem) =>
      item.kind === 'decl' &&
      typeof item.value === 'string' &&
      item.property.startsWith('--') &&
      !item.property.startsWith('--sv-')
        ? [[item.property, item.value] as const]
        : []
    )
  )

/** The `{ alias }` declarations of a block, as `var(--x)` text. */
const aliases = (block: TokenBlock): ReadonlyMap<string, string> =>
  new Map(
    block.items.flatMap((item: BlockItem) =>
      item.kind === 'decl' && typeof item.value === 'object' && 'alias' in item.value
        ? [[item.property, `var(--${item.value.alias})`] as const]
        : []
    )
  )

const keysDeep = (value: unknown): readonly string[] =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.keys(value).toSorted()
    : []

describe('readShadcnRegistrySnapshot', () => {
  test('reads the version the manifest pins', () => {
    expect(snapshot.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  test('reads 32 light variables (radius included) and 31 dark ones', () => {
    expect(Object.keys(snapshot.light)).toHaveLength(32)
    expect(Object.keys(snapshot.light)).toContain('radius')
    expect(Object.keys(snapshot.dark)).toHaveLength(31)
    expect(Object.keys(snapshot.dark)).not.toContain('radius')
  })
})

describe('shadcnRegistryToDesignSource', () => {
  test('returns the DefaultDesignSource shape: the remainder completed by the snapshot', () => {
    expect(keysDeep(output)).toEqual(
      [...keysDeep(REMAINDER), 'designColorVars', 'shadcnNames'].toSorted()
    )
    expect(keysDeep(output.scales)).toEqual(keysDeep(REMAINDER.scales))
    expect(keysDeep(output.v1)).toEqual(['dark', 'light'])
    for (const block of [
      output.v1.light,
      output.v1.dark,
      output.roleBridge,
      output.colorRegistrations,
    ]) {
      expect(typeof block.selector).toBe('string')
      expect(Array.isArray(block.items)).toBe(true)
    }
  })

  test('maps every light variable of cssVarsV4, radius included (32)', () => {
    const light = declarations(output.v1.light)
    const names = Object.keys(neutral.cssVarsV4.light)
    expect(names).toHaveLength(32)
    expect([...light.keys()].toSorted()).toEqual(names.map((name) => `--${name}`).toSorted())
  })

  test('maps every dark variable of cssVarsV4 (31)', () => {
    const dark = declarations(output.v1.dark)
    const names = Object.keys(neutral.cssVarsV4.dark)
    expect(names).toHaveLength(31)
    expect([...dark.keys()].toSorted()).toEqual(names.map((name) => `--${name}`).toSorted())
  })

  test('emits every non-chart value exactly as the snapshot spells it, bar the accessibility floor', () => {
    for (const [scheme, block] of [
      ['light', output.v1.light],
      ['dark', output.v1.dark],
    ] as const) {
      const emitted = declarations(block)
      const floor: Readonly<Record<string, string>> = ACCESSIBILITY_FLOOR[scheme]
      for (const [name, value] of Object.entries(neutral.cssVarsV4[scheme])) {
        if (/^chart-\d+$/.test(name)) continue
        expect(emitted.get(`--${name}`)).toBe(floor[name] ?? value)
      }
    }
  })

  test('raises exactly six values to the accessibility floor, each away from the snapshot', () => {
    const floored = (['light', 'dark'] as const).flatMap((scheme) =>
      Object.entries(ACCESSIBILITY_FLOOR[scheme]).map(([name, value]) => ({ scheme, name, value }))
    )
    expect(floored.map(({ scheme, name }) => `${scheme}:${name}`)).toEqual([
      'light:muted-foreground',
      'light:input',
      'light:destructive',
      'light:ring',
      'light:sidebar-ring',
      'dark:input',
    ])
    for (const { scheme, name, value } of floored) {
      expect(neutral.cssVarsV4[scheme][name]).toBeDefined()
      expect(neutral.cssVarsV4[scheme][name]).not.toBe(value)
    }
  })

  test('refuses a floor on a variable the snapshot does not declare', () => {
    const missing: ShadcnRegistrySnapshot = {
      ...snapshot,
      light: Object.fromEntries(
        Object.entries(snapshot.light).filter(([name]) => name !== 'input')
      ),
    }
    expect(() => shadcnRegistryToDesignSource(missing, REMAINDER)).toThrow(/ACCESSIBILITY_FLOOR/)
  })

  test("keeps the dark block on the extensions' selector, whose specificity is load-bearing", () => {
    expect(output.v1.light.selector).toBe(':root')
    expect(output.v1.dark.selector).toBe(REMAINDER.v1.dark.selector)
  })

  test('registers one --color-<name> per colour variable, and none for radius', () => {
    const registered = aliases(output.colorRegistrations)
    const colours = Object.keys(neutral.cssVarsV4.light).filter((name) => name !== 'radius')
    // Derived, not pinned: the snapshot's colour variables plus the aliases the
    // remainder registers itself (`--color-error` on `destructive`). A literal
    // count would go stale the first time the remainder gains one.
    const remainderAliases = [...aliases(REMAINDER.colorRegistrations).keys()]
    expect(colours.length).toBeGreaterThan(20)
    expect(registered.size).toBe(
      new Set([...colours.map((name) => `--color-${name}`), ...remainderAliases]).size
    )
    expect(registered.get('--color-error')).toBe('var(--destructive)')
    for (const name of colours) expect(registered.get(`--color-${name}`)).toBe(`var(--${name})`)
    expect(registered.has('--color-radius')).toBe(false)
  })

  test("lands font-geist.json's family in the sans stack, and the registry's Geist Mono in mono", () => {
    const fontGeist = JSON.parse(
      readFileSync(join(REPO_ROOT, SHADCN_REGISTRY_DIR, 'font-geist.json'), 'utf8')
    ) as { readonly font: { readonly family: string } }
    expect(output.scales.fontFamilies['sans']?.family).toBe(fontGeist.font.family)
    expect(output.scales.fontFamilies['sans']?.family).toBe("'Geist Variable', sans-serif")
    expect(output.scales.fontFamilies['mono']?.family).toBe("'Geist Mono Variable', monospace")
    // `display` is not a shadcn family; it passes through.
    expect(output.scales.fontFamilies['display']).toEqual(REMAINDER.scales.fontFamilies['display'])
  })

  test('emits the radius ladder computed from --radius, with the snapshot value as its fallback', () => {
    const radius = neutral.cssVarsV4.light['radius'] ?? ''
    for (const [step, value] of Object.entries(SHADCN_RADIUS_LADDER)) {
      expect(output.scales.radii[step]).toBe(
        value.replace('var(--radius)', `var(--radius, ${radius})`)
      )
    }
    // The Sovrium steps the ladder does not name pass through, in ladder order.
    expect(Object.keys(output.scales.radii)).toEqual([
      'none',
      'sm',
      'base',
      'md',
      'lg',
      'xl',
      '2xl',
      '3xl',
      '4xl',
      'full',
    ])
    expect(declarations(output.v1.light).get('--radius')).toBe(neutral.cssVarsV4.light['radius'])
  })

  test('emits no retired --sv-* role in any block: the alias layer left in P10', () => {
    const blocks = [
      output.roleBridge,
      output.v1.light,
      output.v1.dark,
      output.neutralFloor.light,
      output.neutralFloor.dark,
    ]
    for (const block of blocks) {
      expect(aliases(block).size).toBe(0)
      const properties = block.items.flatMap((item) =>
        item.kind === 'decl' ? [item.property] : []
      )
      for (const role of Object.keys(RETIRED_SV_ROLE_TWINS)) {
        expect(properties).not.toContain(`--sv-${role}`)
      }
    }
    // The table survives as data: each retired role still names its shadcn twin.
    expect(RETIRED_SV_ROLE_TWINS['bg']).toBe('background')
    expect(RETIRED_SV_ROLE_TWINS['error-solid']).toBe('destructive')
    expect(RETIRED_SV_ROLE_TWINS['focus-ring']).toBe('ring')
  })

  test('passes every field it does not complete through unchanged', () => {
    expect(output.density).toBe(REMAINDER.density)
    expect(output.legacyAliases).toBe(REMAINDER.legacyAliases)
    expect(output.scales.spacings).toBe(REMAINDER.scales.spacings)
    expect(output.inherited.colorRoleNames).toBe(REMAINDER.inherited.colorRoleNames)
  })

  test('derives the font stacks the console prints from the snapshot families', () => {
    expect(output.inherited.fontStacks).toEqual({
      sans: ['Geist Variable', 'sans-serif'],
      mono: ['Geist Mono Variable', 'monospace'],
    })
  })

  test('maps every shadcn colour name, and each Sovrium twin key, onto a shadcn variable', () => {
    expect(output.designColorVars['background']).toBe('background')
    expect(output.designColorVars['sidebar-ring']).toBe('sidebar-ring')
    expect(output.designColorVars['background-raised']).toBe('card')
    expect(output.designColorVars['foreground-muted']).toBe('muted-foreground')
    expect(output.designColorVars['error']).toBe('destructive')
    expect(output.designColorVars['success']).toBeUndefined()
  })

  test('appends the shadcn utilities to the safelist and the shadcn keys to the catalogue', () => {
    const utilities = output.safelist.colorUtilities.flatMap((item) =>
      item.kind === 'utility' ? [item.name] : []
    )
    for (const name of ['bg-secondary', 'text-card-foreground', 'border-input', 'ring-ring']) {
      expect(utilities).toContain(name)
    }
    expect(new Set(utilities).size).toBe(utilities.length)
    const keys = output.tokenCatalogue.flatMap((item) => (item.kind === 'token' ? [item.key] : []))
    for (const key of ['background', 'cardForeground', 'chart1', 'radius', 'sidebarRing']) {
      expect(keys).toContain(key)
    }
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('refuses a retired-role twin that names a variable the snapshot does not declare', () => {
    const withoutRing: ShadcnRegistrySnapshot = {
      ...snapshot,
      light: Object.fromEntries(Object.entries(snapshot.light).filter(([name]) => name !== 'ring')),
    }
    expect(() => shadcnRegistryToDesignSource(withoutRing, REMAINDER)).toThrow(/--ring/)
  })
})

describe('chart hues', () => {
  test('are emitted as #rrggbb in both schemes', () => {
    for (const block of [output.v1.light, output.v1.dark]) {
      const emitted = declarations(block)
      for (const slot of [1, 2, 3, 4, 5]) {
        expect(emitted.get(`--chart-${slot}`)).toMatch(/^#[0-9a-f]{6}$/)
      }
    }
  })

  test('convert oklch exactly to the 8-bit sRGB byte (pinned against L^3 for the achromatic snapshot)', () => {
    // base-nova neutral's chart hues are achromatic, so linear sRGB is L^3 on
    // every channel; the bytes below were computed that way independently of
    // srgbHex, then gamma-encoded and rounded.
    expect(declarations(output.v1.light).get('--chart-1')).toBe('#d4d4d4') // oklch(0.87 0 0)
    expect(declarations(output.v1.light).get('--chart-2')).toBe('#737373') // oklch(0.556 0 0)
    expect(declarations(output.v1.light).get('--chart-3')).toBe('#525252') // oklch(0.439 0 0)
    expect(declarations(output.v1.light).get('--chart-4')).toBe('#404040') // oklch(0.371 0 0)
    expect(declarations(output.v1.light).get('--chart-5')).toBe('#262626') // oklch(0.269 0 0)
  })

  test('a chromatic hue converts too, and lands within the 8-bit quantisation', () => {
    // The palette chart-1 Sovrium ships today: oklch(0.62 0.14 250) -> #398ad6.
    expect(chartHex('--chart-1', 'oklch(0.62 0.14 250)')).toBe('#398ad6')
  })

  test('refuses a hue sRGB cannot hold rather than clamping it', () => {
    expect(() => chartHex('--chart-1', 'oklch(0.9 0.4 145)')).toThrow(/no faithful #rrggbb/)
  })
})

describe('the radius ladder is the pinned shadcn package', () => {
  test('every step is still spelled this way in the installed @shadcn/registry', () => {
    const dist = join(REPO_ROOT, 'node_modules/@shadcn/registry/dist')
    const sources = readdirSync(dist)
      .filter((file) => file.endsWith('.js'))
      .map((file) => readFileSync(join(dist, file), 'utf8'))
      .join('\n')
    for (const [step, value] of Object.entries(SHADCN_RADIUS_LADDER)) {
      const key = /^\d/.test(step) ? `"${step}"` : step
      expect(sources).toContain(`${key}:"${value}"`)
    }
  })
})

describe('the generator reads the snapshot', () => {
  test('its one source path is the snapshot manifest', () => {
    expect(SOURCE_PATH).toBe(`${SHADCN_REGISTRY_DIR}/manifest.json`)
  })
})
