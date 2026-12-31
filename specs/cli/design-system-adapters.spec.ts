/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { srgbHex } from '@/domain/kernel/color/color-contrast'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { claudeDesignIndexSchema } from '@/domain/models/api/admin/design-system/adapter-claude-design-index'
import { claudeDesignTokensSchema } from '@/domain/models/api/admin/design-system/adapter-claude-design-tokens'
import { designMdFrontMatterSchema } from '@/domain/models/api/admin/design-system/adapter-design-md'
import { designMdSidecarSchema } from '@/domain/models/api/admin/design-system/adapter-design-md-sidecar'
import { figmaDtcgDocumentSchema } from '@/domain/models/api/admin/design-system/adapter-figma-dtcg'
import { styleDictionaryConfigSchema } from '@/domain/models/api/admin/design-system/adapter-style-dictionary'
import {
  tokensStudioSingleFileSchema,
  tokensStudioTokenSetSchema,
} from '@/domain/models/api/admin/design-system/adapter-tokens-studio'
import { PLATFORM_TYPE_LADDER } from '@/domain/models/app/design/inherited-tokens'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the provider adapters of the design-system bundle
 *
 * Source: docs/user-stories/as-developer/cli/design-system-adapters.md
 *
 * `sovrium design-system --format bundle` writes, under `adapters/`, the file
 * each design tool reads: Claude Design's `tokens.json`, Figma's two mode
 * files, Tokens Studio's sets and themes (which Penpot also reads), and a
 * Style Dictionary `config.json`. Every adapter is a projection of the
 * bundle's own `tokens/` documents, never a second builder.
 *
 * EACH ADAPTER TARGETS A PINNED CONTRACT. The target formats are pinned under
 * `ADAPTER_CONTRACTS`, one folder per provider and version. Every spec
 * first decodes that pinned sample with the adapter's schema — the positive
 * control that the schema describes the real format, and not a format
 * remembered from memory — and only then decodes what the bundle wrote.
 *
 * OFFLINE BY CONSTRUCTION, like every `sovrium design-system` output: no
 * server, no database, no session.
 *
 * Decision: ADR-022 amendment A11 (the portable design-system bundle).
 */

/** Where the target formats are pinned, one folder per provider and version. */
const ADAPTER_CONTRACTS = join('scripts', 'baselines', 'design-system-adapters')

/**
 * A config with a real light AND dark palette, a role carrying usage prose, a
 * rem radius and spacing step, a px breakpoint, a family with a fallback, and
 * a duration in milliseconds — every value an adapter has to convert.
 */
const HARBOUR_CONFIG = {
  name: 'harbour-ops',
  design: {
    colors: {
      primary: '#1d4ed8',
      'primary-foreground': '#ffffff',
      background: '#ffffff',
      foreground: '#0a0a0a',
      signal: '#d97706',
    },
    darkColors: {
      primary: '#93c5fd',
      'primary-foreground': '#0b1220',
      background: '#0a0a0a',
      foreground: '#fafafa',
    },
    colorRoles: {
      primary: {
        usage: 'Primary call to action fill. One per view.',
        pairsWith: 'primary-foreground',
      },
      signal: { usage: 'Delays and warnings on the departures board.' },
    },
    radius: { md: '0.625rem' },
    spacing: { '4': '1rem' },
    breakpoints: { md: '768px' },
    typeScale: { families: { sans: { family: 'Geist', fallback: 'system-ui, sans-serif' } } },
    motion: { durations: { fast: '150ms' } },
  },
}

/**
 * The same app declaring no type scale and no spacing: what it renders with is
 * the platform's own — its inherited Geist faces, its text utility ladder and
 * its spacing utilities.
 */
const BARE_CONFIG = {
  name: 'harbour-ops',
  design: {
    colors: HARBOUR_CONFIG.design.colors,
    darkColors: HARBOUR_CONFIG.design.darkColors,
    colorRoles: HARBOUR_CONFIG.design.colorRoles,
    radius: HARBOUR_CONFIG.design.radius,
  },
}

/**
 * The index a Design System artifact kept in files reads first, in the
 * shape `claude-design/0.2.47/facts.md` states.
 */
const CLAUDE_DESIGN_INDEX_SAMPLE = {
  v: 3,
  layout: 'files',
  createdOnFiles: { v: 1, at: '2026-10-01T09:00:00Z' },
  title: 'Harbour',
  namespace: 'Harbour',
  libraries: [
    { name: 'react', version: '18' },
    { name: 'react-dom', version: '18' },
  ],
  sections: {},
  groups: ['Marks', 'Icons'],
  assetGroups: { Marks: { name: 'Marks', tile: 'l', order: [], files: {} } },
  blobs: {},
  docs: { readme: 'project/README.md', sections: [] },
}

/**
 * What a published system may hold as a FILE under `assets/`: text only. Every
 * picture, video, sound or PDF there is an upload the index names by blob id,
 * which a folder written to disk cannot carry.
 */
const TEXT_ASSET_EXTENSIONS = /\.(?:md|json|txt|csv)$/

/**
 * Entries of `components/` that are not component folders: the stylesheet,
 * the bundle script, the types, the libraries, and the cover.
 */
const NON_COMPONENT_ENTRIES = new Set(['bundle.css', 'bundle.js', 'index.d.ts', 'lib', 'Cover'])

/** The adapters the bundle carries, in the order the manifest lists them. */
const ADAPTER_NAMES = ['claude-design', 'design-md', 'figma', 'style-dictionary', 'tokens-studio']

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf-8')) as unknown
}

/** Every file under `root`, as `/`-separated paths relative to it, sorted. */
async function listFiles(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort()
}

/** A DTCG-style tree flattened to `path → token` for every leaf carrying `$value`. */
function flattenTokens(
  node: unknown,
  prefix: readonly string[] = []
): ReadonlyMap<string, { readonly $type?: string; readonly $value: unknown }> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return new Map()
  const record = node as Record<string, unknown>
  if ('$value' in record) {
    return new Map([[prefix.join('.'), record as { $type?: string; $value: unknown }]])
  }
  return new Map(
    Object.entries(record)
      .filter(([key]) => !key.startsWith('$'))
      .flatMap(([key, child]) => [...flattenTokens(child, [...prefix, key])])
  )
}

/** The hex of a DTCG colour token value, lower-cased. */
function hexOf(value: unknown): string | undefined {
  const hex = (value as { hex?: unknown } | undefined)?.hex
  return typeof hex === 'string' ? hex.toLowerCase() : undefined
}

/**
 * The sRGB hex of a colour, lower-cased, whatever its notation: a DTCG colour
 * object (its `hex` when it carries one, else its components in their own
 * space) or a CSS literal such as Claude Design's `oklch(…)`. Colours compare
 * by this value, because the platform's own colours are Oklch with no `hex`
 * while Figma and Tokens Studio must write sRGB. `undefined` means the colour
 * is outside the sRGB gamut, so it has no faithful hex to compare.
 */
function srgbOf(value: unknown): string | undefined {
  if (typeof value === 'string') return srgbHex(value)?.toLowerCase()
  const colour = value as
    { hex?: unknown; colorSpace?: unknown; components?: readonly unknown[] } | undefined
  if (typeof colour?.hex === 'string') return colour.hex.toLowerCase()
  if (typeof colour?.colorSpace !== 'string' || colour.components === undefined) return undefined
  const literal =
    colour.colorSpace === 'srgb'
      ? `rgb(${colour.components.map((channel) => Number(channel) * 255).join(' ')})`
      : `${colour.colorSpace}(${colour.components.join(' ')})`
  return srgbHex(literal)?.toLowerCase()
}

/** Exports the bundle for `config` into a fresh directory and returns it. */
async function expectBundleExport(config: unknown): Promise<{
  readonly bundleDir: string
  readonly cleanup: () => Promise<void>
}> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  const outputRoot = await mkdtemp(join(tmpdir(), 'sovrium-ds-adapters-'))
  const bundleDir = join(outputRoot, 'design-system')
  const result = await captureCliCommand('design-system', [
    configPath,
    '--format',
    'bundle',
    '--output',
    bundleDir,
  ])
  expect(result.exitCode, result.stderr).toBe(0)
  return {
    bundleDir,
    cleanup: async () => {
      await cleanupTempConfigFile(configPath)
      await rm(outputRoot, { recursive: true, force: true })
    },
  }
}

/**
 * CLI-DESIGN-SYSTEM-ADAPTERS-006, shared by its @spec and its regression step:
 * the adapters are projections of the bundle's `tokens/`, listed in the
 * manifest, byte-stable across exports, and follow a changed colour.
 */
async function expectAdaptersDerivedFromBundleTokens(): Promise<void> {
  // GIVEN: Two exports of the same config, and one of a config whose
  // primary colour changed
  const first = await expectBundleExport(HARBOUR_CONFIG)
  const second = await expectBundleExport(HARBOUR_CONFIG)
  const recoloured = await expectBundleExport({
    ...HARBOUR_CONFIG,
    design: {
      ...HARBOUR_CONFIG.design,
      colors: { ...HARBOUR_CONFIG.design.colors, primary: '#0f766e' },
    },
  })

  try {
    // WHEN: The first bundle's manifest and adapter files are read
    const manifest = (await readJson(join(first.bundleDir, 'manifest.json'))) as {
      adapters: readonly string[]
      files: readonly { path: string; sha256: string; role: string }[]
    }
    const adapterFiles = (await listFiles(join(first.bundleDir, 'adapters'))).map(
      (path) => `adapters/${path}`
    )

    // THEN: The manifest names the five adapters, and lists every adapter
    // file with the adapter role and the hash of the bytes on disk
    expect([...manifest.adapters].sort()).toEqual(ADAPTER_NAMES)
    for (const path of adapterFiles) {
      const entry = manifest.files.find((file) => file.path === path)
      expect(entry?.role, path).toBe('adapter')
      const bytes = await readFile(join(first.bundleDir, path))
      expect(entry?.sha256, path).toBe(new Bun.CryptoHasher('sha256').update(bytes).digest('hex'))
    }

    // AND: The adapter values ARE the bundle token values: every colour of
    // the light and dark token documents reaches Figma and Claude Design
    // unchanged
    const base = flattenTokens(await readJson(join(first.bundleDir, 'tokens', 'base.tokens.json')))
    const darkDoc = flattenTokens(
      await readJson(join(first.bundleDir, 'tokens', 'dark.tokens.json'))
    )
    const figmaLight = flattenTokens(
      await readJson(join(first.bundleDir, 'adapters', 'figma', 'light.tokens.json'))
    )
    const figmaDark = flattenTokens(
      await readJson(join(first.bundleDir, 'adapters', 'figma', 'dark.tokens.json'))
    )
    const claude = decodeOrThrow(claudeDesignTokensSchema)(
      await readJson(join(first.bundleDir, 'adapters', 'claude-design', 'project', 'tokens.json'))
    )
    const colours = [...base].filter(([path]) => path.startsWith('color.'))
    expect(colours.length).toBeGreaterThan(0)
    const compared: string[] = []
    for (const [path, token] of colours) {
      const name = path.slice('color.'.length)
      // An Oklch colour outside the sRGB gamut has no faithful hex, and
      // DEC-656 point 4 compares colours by sRGB hex, so it is skipped
      // rather than compared with a clamped neighbour.
      const lightHex = srgbOf(token.$value)
      if (lightHex !== undefined) {
        expect(srgbOf(figmaLight.get(path)?.$value), `figma light ${path}`).toBe(lightHex)
        const claudeValue = claude.color.tokens.find((candidate) => candidate.name === name)?.value
        const claudeLight = typeof claudeValue === 'string' ? claudeValue : claudeValue?.['light']
        expect(srgbOf(claudeLight), `claude design ${name}`).toBe(lightHex)
        compared.push(path)
      }
      const darkHex = srgbOf(darkDoc.get(path)?.$value)
      if (darkHex !== undefined) {
        expect(srgbOf(figmaDark.get(path)?.$value), `figma dark ${path}`).toBe(darkHex)
      }
    }
    // The authored colours and the platform's inherited Oklch defaults
    // both took part: the comparison is not vacuous on either kind
    expect(compared).toContain('color.primary')
    expect(compared).toContain('color.signal')
    expect(
      compared.filter((path) => hexOf(base.get(path)?.$value) === undefined).length
    ).toBeGreaterThan(0)

    // AND: The same config gives the same adapter bytes, file for file —
    // a design tool re-importing an unchanged export sees no change
    expect(await listFiles(join(second.bundleDir, 'adapters'))).toEqual(
      await listFiles(join(first.bundleDir, 'adapters'))
    )
    for (const path of adapterFiles) {
      expect(
        (await readFile(join(second.bundleDir, path))).equals(
          await readFile(join(first.bundleDir, path))
        ),
        path
      ).toBe(true)
    }

    // AND: A changed config colour reaches every adapter — nothing is
    // hard-coded, so a value found in an adapter was projected, not kept
    const recolouredFigma = flattenTokens(
      await readJson(join(recoloured.bundleDir, 'adapters', 'figma', 'light.tokens.json'))
    )
    expect(hexOf(recolouredFigma.get('color.primary')?.$value)).toBe('#0f766e')
    const recolouredClaude = await readFile(
      join(recoloured.bundleDir, 'adapters', 'claude-design', 'project', 'tokens.json'),
      'utf-8'
    )
    expect(recolouredClaude).toContain('#0f766e')
    expect(
      await readFile(
        join(recoloured.bundleDir, 'adapters', 'tokens-studio', 'tokens.json'),
        'utf-8'
      )
    ).toContain('#0f766e')
  } finally {
    await first.cleanup()
    await second.cleanup()
    await recoloured.cleanup()
  }
}

/**
 * CLI-DESIGN-SYSTEM-ADAPTERS-014, shared by its @spec and its regression step:
 * the Claude Design project of `bundleDir` ships the `components/bundle.js` its
 * index namespace promises, and the script runs with no library loaded.
 */
async function expectClaudeDesignBundleScript(page: Page, bundleDir: string): Promise<void> {
  // WHEN: The project's index, its component folders and its bundle
  // script are read
  const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
  const files = await listFiles(projectDir)
  const index = decodeOrThrow(claudeDesignIndexSchema)(
    await readJson(join(projectDir, 'design-system.json'))
  )
  const componentNames = [
    ...new Set(
      files.filter((path) => path.startsWith('components/')).map((path) => path.split('/')[1] ?? '')
    ),
  ]
    .filter((name) => !NON_COMPONENT_ENTRIES.has(name))
    .sort()

  // THEN: The script the index's namespace promises is there. Without
  // it the page prints "Previews can't run: components/bundle.js is
  // missing." and draws every card static, and a static row is clipped
  // at its marker height instead of growing to fit the preview
  expect(index.namespace).toBe('HarbourOps')
  expect(files).toContain('components/bundle.js')
  const bundle = await readFile(join(projectDir, 'components', 'bundle.js'), 'utf-8')

  // AND: Its line-1 header is format 4, names the index's namespace,
  // and lists exactly the component folders — never the cover, which
  // the header would turn into an ordinary component
  const header = JSON.parse(
    /^\/\* @ds-bundle: (\{.*\}) \*\/$/.exec(bundle.split('\n')[0] ?? '')?.[1] ?? 'null'
  ) as {
    readonly format: number
    readonly namespace: string
    readonly components: readonly { readonly name: string }[]
  } | null
  expect(header, 'bundle header').not.toBeNull()
  expect(header?.format).toBe(4)
  expect(header?.namespace).toBe(index.namespace)
  expect(header?.components.map((component) => component.name).sort()).toEqual(componentNames)
  expect(header?.components.map((component) => component.name)).not.toContain('Cover')

  // AND: It is safe to inline and stays offline: the page and every
  // consumer inline it in a <script>, so it holds no literal that would
  // end or escape that element, and it imports and fetches nothing
  expect(bundle).not.toMatch(/<\/script/i)
  expect(bundle).not.toContain('<!--')
  expect(bundle).not.toMatch(/(?:^|[;\s])import\s*[\s{('"*]/m)
  expect(bundle).not.toMatch(/https?:\/\/|\bfetch\s*\(|XMLHttpRequest/)

  // AND: Run as a classic script in a page holding only the libraries
  // the index lists (none), it throws nothing and assigns
  // window[namespace], holding every component its header names
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<!doctype html><html><head></head><body></body></html>')
  await page.addScriptTag({ content: bundle })
  const assigned = await page.evaluate((namespace) => {
    const value = (window as unknown as Record<string, unknown>)[namespace]
    return typeof value === 'object' && value !== null ? Object.keys(value) : null
  }, index.namespace)
  expect(errors).toEqual([])
  expect(assigned, `window.${index.namespace}`).not.toBeNull()
  expect(assigned).toEqual(expect.arrayContaining(componentNames))
}

/**
 * CLI-DESIGN-SYSTEM-ADAPTERS-015, shared by its @spec and its regression step:
 * the cover of `fitsBundleDir` (harbour-ops) is side by side, and the cover of
 * a name too wide for the text zone takes the top band.
 */
async function expectClaudeDesignCoverLayout(page: Page, fitsBundleDir: string): Promise<void> {
  // GIVEN: A second bundle: northwind-logistics-platform, too wide for the
  // 440 px text zone even at 64 px
  const wide = await expectBundleExport({
    ...BARE_CONFIG,
    name: 'northwind-logistics-platform',
  })

  /** The cover laid out by a browser at the type's one 960 px layout, measured from its root. */
  const measureCover = async (bundleDir: string, appName: string) => {
    const cover = await readFile(
      join(
        bundleDir,
        'adapters',
        'claude-design',
        'project',
        'components',
        'Cover',
        'preview.html'
      ),
      'utf-8'
    )
    const markerHeight = Number(/^<!-- @dsCard height=(\d+) -->/.exec(cover)?.[1])
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.setContent(`<!doctype html><html><body style="margin:0">${cover}</body></html>`)
    const geometry = await page.evaluate((name) => {
      const root = document.querySelector('#root') ?? document.body.firstElementChild
      if (root === null) return null
      const origin = root.getBoundingClientRect()
      const holders = [...root.querySelectorAll<HTMLElement>('*')].filter(
        (element) =>
          !(element instanceof SVGElement) &&
          element.innerText.replace(/\s+/g, ' ').replace(/- /g, '-').trim() === name
      )
      const nameElement = holders.at(-1)
      if (nameElement === undefined) return null
      const nameBox = nameElement.getBoundingClientRect()
      const texts = [...root.querySelectorAll<HTMLElement>('*')].filter(
        (element) =>
          !(element instanceof SVGElement) &&
          element.children.length === 0 &&
          element.innerText.trim().length > 0
      )
      const tagline = texts[texts.indexOf(nameElement) + 1]
      const shapes = [
        ...root.querySelectorAll(
          'svg rect, svg circle, svg ellipse, svg path, svg line, svg polygon, svg polyline'
        ),
      ].map((shape) => {
        const box = shape.getBoundingClientRect()
        return { left: box.left - origin.left, bottom: box.bottom - origin.top }
      })
      return {
        rootHeight: Math.max(origin.height, root.scrollHeight),
        name: {
          left: nameBox.left - origin.left,
          top: nameBox.top - origin.top,
          right: nameBox.right - origin.left,
          bottom: nameBox.bottom - origin.top,
          fontSize: Number.parseFloat(getComputedStyle(nameElement).fontSize),
        },
        tagline:
          tagline === undefined
            ? null
            : {
                top: tagline.getBoundingClientRect().top - origin.top,
                text: tagline.innerText.trim(),
                fontSize: Number.parseFloat(getComputedStyle(tagline).fontSize),
              },
        shapes,
      }
    }, appName)
    return { markerHeight, geometry }
  }

  try {
    // WHEN: The harbour-ops cover is rendered at 960 px
    const side = await measureCover(fitsBundleDir, 'harbour-ops')

    // THEN: The name is on the cover, inset from the left edge by at least
    // a 16 px step — not touching the frame
    expect(side.geometry, 'harbour-ops name').not.toBeNull()
    expect(side.geometry?.name.left ?? 0).toBeGreaterThanOrEqual(16)

    // AND: It is set from 64 to 120 px and its line fits the 440 px zone
    expect(side.geometry?.name.fontSize ?? 0).toBeGreaterThanOrEqual(64)
    expect(side.geometry?.name.fontSize ?? 0).toBeLessThanOrEqual(120)
    expect(side.geometry?.name.right ?? Infinity).toBeLessThanOrEqual(480)

    // AND: One tagline line sits under it at 13 to 14 px
    expect(side.geometry?.tagline, 'tagline').not.toBeNull()
    expect(side.geometry?.tagline?.top ?? 0).toBeGreaterThanOrEqual(
      (side.geometry?.name.bottom ?? Infinity) - 1
    )
    expect(side.geometry?.tagline?.fontSize ?? 0).toBeGreaterThanOrEqual(13)
    expect(side.geometry?.tagline?.fontSize ?? 0).toBeLessThanOrEqual(14)

    // AND: The tagline is the system's identity sentence, which the brand
    // book under the cover no longer repeats
    expect(side.geometry?.tagline?.text).toBe(
      'The design system of harbour-ops, exported from its Sovrium config.'
    )

    // AND: Every colour block and pattern unit sits right of x = 480, so
    // nothing crosses the name or the tagline
    expect(side.geometry?.shapes.length ?? 0).toBeGreaterThanOrEqual(3)
    for (const shape of side.geometry?.shapes ?? []) {
      expect(shape.left).toBeGreaterThanOrEqual(479.5)
    }

    // AND: The whole cover fits the card height its marker asks for, from
    // 240 to 360 px, so nothing is cut off
    expect(side.markerHeight).toBeGreaterThanOrEqual(240)
    expect(side.markerHeight).toBeLessThanOrEqual(360)
    expect(side.geometry?.rootHeight ?? Infinity).toBeLessThanOrEqual(side.markerHeight)

    // WHEN: The northwind-logistics-platform cover is rendered at 960 px
    const band = await measureCover(wide.bundleDir, 'northwind-logistics-platform')

    // THEN: Its blocks form one band across the top, 96 to 120 px tall,
    // and the name sits beneath it, inset, at most 64 px, within the width
    expect(band.geometry, 'northwind name').not.toBeNull()
    expect(band.geometry?.shapes.length ?? 0).toBeGreaterThanOrEqual(3)
    const bandBottom = Math.max(...(band.geometry?.shapes ?? []).map((shape) => shape.bottom))
    expect(bandBottom).toBeGreaterThanOrEqual(96)
    expect(bandBottom).toBeLessThanOrEqual(120.5)
    expect(band.geometry?.name.top ?? 0).toBeGreaterThanOrEqual(bandBottom)
    expect(band.geometry?.name.left ?? 0).toBeGreaterThanOrEqual(16)
    expect(band.geometry?.name.fontSize ?? Infinity).toBeLessThanOrEqual(64)
    expect(band.geometry?.name.right ?? Infinity).toBeLessThanOrEqual(
      960 - (band.geometry?.name.left ?? 0)
    )
    expect(band.geometry?.rootHeight ?? Infinity).toBeLessThanOrEqual(band.markerHeight)
  } finally {
    await wide.cleanup()
  }
}

test.describe('US-CLI-DESIGN-SYSTEM-ADAPTERS: provider adapters of the design-system bundle', () => {
  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-001: Claude Design tokens decode against contract 0.2.47 with light and dark themes, a usage per token and no CSS reference',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned contract 0.2.47 decodes with the adapter schema — the
      // positive control that the schema describes what the artifact reads
      const contract = join(ADAPTER_CONTRACTS, 'claude-design', '0.2.47')
      decodeOrThrow(claudeDesignTokensSchema)(
        await readJson(join(contract, 'import-contract.tokens.json'))
      )
      decodeOrThrow(claudeDesignTokensSchema)(
        await readJson(join(contract, 'export-sample.tokens.json'))
      )

      // AND: A config with a light and a dark palette, exported as a bundle
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The Claude Design adapter's tokens file is read
        const tokensPath = join(bundleDir, 'adapters', 'claude-design', 'project', 'tokens.json')
        const raw = await readFile(tokensPath, 'utf-8')

        // THEN: It decodes against the same contract
        const tokens = decodeOrThrow(claudeDesignTokensSchema)(JSON.parse(raw))
        expect(tokens.name).toBe('harbour-ops')

        // AND: Light and dark are two themes of ONE list, light first — the
        // first theme is the one a plain-string value belongs to
        expect(tokens.color.themes.map((theme) => theme.id)).toEqual(['light', 'dark'])
        const primary = tokens.color.tokens.find((token) => token.name === 'primary')
        expect(primary?.value).toEqual({ light: '#1d4ed8', dark: '#93c5fd' })

        // AND: The usage prose of a declared colour role is the token usage
        expect(primary?.usage).toBe('Primary call to action fill. One per view.')
        expect(tokens.color.tokens.find((token) => token.name === 'signal')?.usage).toBe(
          'Delays and warnings on the departures board.'
        )

        // AND: EVERY token carries a non-empty usage. The artifact shows it as
        // the rule beside the swatch; a token without one is a value with no
        // rule, which is what an agent then guesses at.
        const everyToken = [
          ...tokens.color.tokens,
          ...(tokens.spacing?.tokens ?? []),
          ...(tokens.radius?.tokens ?? []),
        ]
        for (const token of everyToken) {
          expect(token.usage?.trim().length ?? 0, `usage of ${token.name}`).toBeGreaterThan(0)
        }

        // AND: Lengths are named by family and step, and keep the bundle unit
        expect(tokens.spacing?.tokens.find((token) => token.name === 'space-4')?.value).toBe('1rem')
        expect(tokens.radius?.tokens.find((token) => token.name === 'radius-md')?.value).toBe(
          '0.625rem'
        )
        expect(tokens.type?.families['sans']).toContain('Geist')

        // AND: No CSS reference anywhere. The artifact drops a `var()` or a
        // `color-mix()` value silently — the token simply vanishes from the
        // page — so the adapter must resolve every value to a literal.
        expect(raw).not.toContain('var(')
        expect(raw).not.toContain('color-mix(')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-002: the Claude Design project carries a brand book and one offline card per drawn component',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle exported from a config whose catalogue draws a button
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The Claude Design project folder is listed
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const files = await listFiles(projectDir)

        // THEN: The brand book is there, opening straight into its prose: the
        // cover the page shows above it already carries the name, so it has
        // no name heading of its own
        expect(files).toContain('README.md')
        expect(await readFile(join(projectDir, 'README.md'), 'utf-8')).toMatch(/^[A-Z]/)

        // AND: Each component is a folder named as an ASCII identifier — the
        // artifact refuses any other component folder name — holding its
        // guidelines and its live preview. The stylesheet, a bundle script,
        // the types, the libraries and the cover sit in `components/` too and
        // are not components: the format names each of those paths itself.
        const componentNames = [
          ...new Set(
            files
              .filter((path) => path.startsWith('components/'))
              .map((path) => path.split('/')[1] ?? '')
          ),
        ].filter((name) => !NON_COMPONENT_ENTRIES.has(name))
        expect(componentNames).toContain('Button')
        for (const name of componentNames) {
          expect(name).toMatch(/^[A-Za-z_$][A-Za-z0-9_$]*$/)
          expect(files).toContain(`components/${name}/README.md`)
          expect(files).toContain(`components/${name}/preview.html`)
        }

        // AND: Every preview opens with the card marker the artifact reads on
        // line 1, and loads nothing from the network nor embeds base64 — the
        // card must render the day a CDN moves, and the bundle already holds
        // its fonts and images as files
        for (const name of componentNames) {
          const preview = await readFile(
            join(projectDir, 'components', name, 'preview.html'),
            'utf-8'
          )
          expect(preview.split('\n')[0], `${name} marker`).toMatch(/^<!-- @dsCard\b/)
          expect(preview, `${name} network`).not.toMatch(/(?:src|href)\s*=\s*["']?https?:/i)
          expect(preview, `${name} base64`).not.toContain(';base64,')
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-003: the Figma files use px and seconds, one file per mode, with the same token paths and types in each',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned Figma profile and Figma's own import example decode
      // with the adapter schema
      const contract = join(ADAPTER_CONTRACTS, 'figma-dtcg', '2026-10-17')
      for (const file of [
        'import-contract.tokens.json',
        'emit-profile.light.tokens.json',
        'emit-profile.dark.tokens.json',
      ]) {
        decodeOrThrow(figmaDtcgDocumentSchema)(await readJson(join(contract, file)))
      }

      // AND: The bundle of a config holding rem lengths and a ms duration
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The Figma adapter folder is read
        const figmaDir = join(bundleDir, 'adapters', 'figma')

        // THEN: It is exactly one file per mode — Figma imports one mode per file
        expect(await listFiles(figmaDir)).toEqual(['dark.tokens.json', 'light.tokens.json'])
        const lightRaw = await readFile(join(figmaDir, 'light.tokens.json'), 'utf-8')
        const darkRaw = await readFile(join(figmaDir, 'dark.tokens.json'), 'utf-8')
        const light = flattenTokens(decodeOrThrow(figmaDtcgDocumentSchema)(JSON.parse(lightRaw)))
        const dark = flattenTokens(decodeOrThrow(figmaDtcgDocumentSchema)(JSON.parse(darkRaw)))

        // AND: Both files hold the SAME token paths with the SAME types. Figma
        // creates a variable only for a token present in every file with one
        // $type; a path missing from the dark file is a variable that silently
        // never gets a dark mode.
        expect([...dark.keys()].sort()).toEqual([...light.keys()].sort())
        for (const [path, token] of light) {
          expect(dark.get(path)?.$type, path).toBe(token.$type)
        }

        // AND: rem became px at a 16px base, and ms became seconds
        expect(light.get('radius.md')?.$value).toEqual({ value: 10, unit: 'px' })
        expect(light.get('spacing.4')?.$value).toEqual({ value: 16, unit: 'px' })
        expect(light.get('duration.fast')?.$value).toEqual({ value: 0.15, unit: 's' })
        expect(lightRaw).not.toContain('"rem"')
        expect(lightRaw).not.toContain('"ms"')

        // AND: One family per token, and each mode carries its own palette
        expect(light.get('font.sans')?.$value).toBe('Geist')
        expect(hexOf(light.get('color.primary')?.$value)).toBe('#1d4ed8')
        expect(hexOf(dark.get('color.primary')?.$value)).toBe('#93c5fd')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-004: the Tokens Studio file decodes against its contract, with a theme per mode over sets its order names',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned single-file shapes decode with the adapter schemas —
      // the reserved entries with one schema, every set with the other
      const contract = join(ADAPTER_CONTRACTS, 'tokens-studio', '2.13.0', 'import-contract')
      for (const file of ['single-file.sample.json', 'emit-sample.tokens.json']) {
        const sample = (await readJson(join(contract, file))) as Record<string, unknown>
        decodeOrThrow(tokensStudioSingleFileSchema)(sample)
        for (const [name, set] of Object.entries(sample)) {
          if (!name.startsWith('$')) decodeOrThrow(tokensStudioTokenSetSchema)(set)
        }
      }

      // AND: The bundle of a config with a light and a dark palette
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The Tokens Studio adapter is read
        const file = (await readJson(
          join(bundleDir, 'adapters', 'tokens-studio', 'tokens.json')
        )) as Record<string, unknown>
        const reserved = decodeOrThrow(tokensStudioSingleFileSchema)(file)
        const sets = new Map(Object.entries(file).filter(([name]) => !name.startsWith('$')))
        for (const [name, set] of sets) {
          decodeOrThrow(tokensStudioTokenSetSchema)(set)
          // THEN: Every set is named by the order — a set the order omits is
          // one the plugin and Penpot apply at an undefined position
          expect(reserved.$metadata.tokenSetOrder, name).toContain(name)
        }

        // AND: Exactly one theme per mode, each choosing only sets that exist
        expect(reserved.$themes).toHaveLength(2)
        for (const theme of reserved.$themes) {
          for (const setName of Object.keys(theme.selectedTokenSets)) {
            expect(sets.has(setName), `${theme.name} selects ${setName}`).toBe(true)
          }
        }

        // AND: The light theme paints the light primary and the dark theme
        // the dark one, reading the sets each theme enables, in set order
        const paintedPrimary = (themeName: RegExp): readonly string[] => {
          const theme = reserved.$themes.find((candidate) => themeName.test(candidate.name))
          return reserved.$metadata.tokenSetOrder
            .filter((setName) => theme?.selectedTokenSets[setName] === 'enabled')
            .flatMap((setName) => [...flattenTokens(sets.get(setName))])
            .filter(
              ([path, token]) => path.split('.').at(-1) === 'primary' && token.$type === 'color'
            )
            .map(([, token]) => String(token.$value).toLowerCase())
        }
        expect(paintedPrimary(/light/i).at(-1)).toBe('#1d4ed8')
        expect(paintedPrimary(/dark/i).at(-1)).toBe('#93c5fd')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-005: the Style Dictionary config decodes against its contract and builds from the bundle own tokens',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned upstream config and the emit sample decode with the
      // adapter schema
      const contract = join(ADAPTER_CONTRACTS, 'style-dictionary', '5.7.0', 'import-contract')
      decodeOrThrow(styleDictionaryConfigSchema)(
        await readJson(join(contract, 'config.upstream.json'))
      )
      decodeOrThrow(styleDictionaryConfigSchema)(
        await readJson(join(contract, 'emit-sample.config.json'))
      )

      // AND: A bundle
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The Style Dictionary adapter is read
        const configPath = join(bundleDir, 'adapters', 'style-dictionary', 'config.json')
        const config = decodeOrThrow(styleDictionaryConfigSchema)(await readJson(configPath))

        // THEN: Its first source is the bundle's own light token document,
        // resolved relative to the config — so `style-dictionary build` run on
        // the bundle builds from the tokens every other adapter came from
        const sources = config.source.map((source) => resolve(dirname(configPath), source))
        expect(sources[0]).toBe(resolve(bundleDir, 'tokens', 'base.tokens.json'))
        expect((await stat(sources[0] ?? '')).isFile()).toBe(true)

        // AND: No source climbs out of the bundle. A config reaching outside
        // would build from whatever happens to sit beside the bundle on the
        // machine it was copied to.
        for (const source of sources) {
          expect(relative(bundleDir, source).startsWith('..'), source).toBe(false)
        }
        expect(Object.keys(config.platforms).length).toBeGreaterThan(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-006: every adapter is derived from the bundle tokens, listed in the manifest, and byte-identical across exports',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two exports of the same config, and one whose primary colour changed
      // WHEN: Each bundle's manifest, tokens and adapter files are read
      // THEN: Every adapter colour equals its token's sRGB value, every adapter
      // file is in the manifest with its hash, the bytes repeat across exports,
      // and the changed colour reaches every adapter
      await expectAdaptersDerivedFromBundleTokens()
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-007: the Style Dictionary dark config builds the dark tokens under .dark, from inside the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned dark emit sample decodes with the adapter schema —
      // the shape Style Dictionary 5.7.0 documents for a second run whose
      // `css/variables` output is scoped by `options.selector`
      const contract = join(ADAPTER_CONTRACTS, 'style-dictionary', '5.7.0', 'import-contract')
      const darkSample = decodeOrThrow(styleDictionaryConfigSchema)(
        await readJson(join(contract, 'emit-sample.config.dark.json'))
      )
      const lightSample = decodeOrThrow(styleDictionaryConfigSchema)(
        await readJson(join(contract, 'emit-sample.config.json'))
      )

      // AND: A bundle of a config declaring a real dark palette
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The two Style Dictionary configs and the manifest are read
        const adapterDir = join(bundleDir, 'adapters', 'style-dictionary')
        const darkPath = join(adapterDir, 'config.dark.json')
        const dark = decodeOrThrow(styleDictionaryConfigSchema)(await readJson(darkPath))
        const light = decodeOrThrow(styleDictionaryConfigSchema)(
          await readJson(join(adapterDir, 'config.json'))
        )
        const manifest = (await readJson(join(bundleDir, 'manifest.json'))) as {
          files: readonly { path: string; role: string }[]
        }

        // THEN: The dark config IS the pinned dark sample: the dark token
        // document as its only source, one `css/variables` file
        // (`variables.dark.css`) whose selector is `.dark` — the class the app
        // toggles — in place of the default `:root`
        expect(dark).toEqual(darkSample)

        // AND: Its source resolves to the bundle's own dark document, which is
        // a file of the bundle, and nothing it reads climbs out of the bundle.
        // The dark document is a complete token set, so the run resolves on
        // its own without reading the light one.
        const sources = dark.source.map((source) => resolve(dirname(darkPath), source))
        expect(sources).toEqual([resolve(bundleDir, 'tokens', 'dark.tokens.json')])
        for (const source of sources) {
          expect(relative(bundleDir, source).startsWith('..'), source).toBe(false)
          expect((await stat(source)).isFile(), source).toBe(true)
        }

        // AND: The light config is unchanged — still the light sample, with the
        // dark document NOT added to its sources, where its colours would
        // override the light ones under the same names
        expect(light).toEqual(lightSample)

        // AND: The manifest lists the dark config as an adapter file, so the
        // bundle's checksum covers it
        expect(
          manifest.files.find((file) => file.path === 'adapters/style-dictionary/config.dark.json')
            ?.role
        ).toBe('adapter')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-008: the Claude Design project carries the index the artifact reads first, with no clock in it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The index the 0.2.47 type documents decodes with the adapter
      // schema — the positive control that the schema describes the real file
      decodeOrThrow(claudeDesignIndexSchema)(CLAUDE_DESIGN_INDEX_SAMPLE)

      // AND: A bundle exported from a config named harbour-ops
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The project's index is read
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const index = decodeOrThrow(claudeDesignIndexSchema)(
          await readJson(join(projectDir, 'design-system.json'))
        )

        // THEN: It carries the marker, so the page opens the folder as a
        // system kept in files rather than as an empty one
        expect(index.v).toBe(3)
        expect(index.layout).toBe('files')

        // AND: The system is named harbour-ops, and its namespace is that
        // name as an identifier. The brand book does not repeat the name or
        // its identity sentence: the page shows the cover, which carries
        // both, directly above it
        const readme = await readFile(join(projectDir, 'README.md'), 'utf-8')
        expect(readme).not.toMatch(/^# /m)
        expect(readme).not.toContain(`The design system of ${index.title}`)
        expect(index.title).toBe('harbour-ops')
        expect(index.namespace).toBe('HarbourOps')

        // AND: It lists no library: the component bundle script (-014) runs
        // on its own, so the previews load none
        expect(index.libraries).toEqual([])

        // AND: No asset is named: a folder written to disk cannot upload, and
        // an asset record without the blob id of its upload is no record
        expect(index.groups).toEqual([])
        expect(index.assetGroups).toEqual({})

        // AND: What the page owns is handed over empty, pointing at the brand book
        expect(index.sections).toEqual({})
        expect(index.blobs).toEqual({})
        expect(index.docs).toEqual({ readme: 'project/README.md', sections: [] })

        // AND: Nothing in it reads the clock. Its one date is the Unix epoch,
        // the reproducible-build convention for "no date", and it names no
        // last change, which the page writes on its first save. That is what
        // keeps a second export byte-identical (-006).
        expect(index.createdOnFiles).toEqual({ v: 1, at: '1970-01-01T00:00:00Z' })
        expect(index.lastChange).toBeUndefined()
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-009: the Claude Design project carries a cover drawn from the system own tokens',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle exported from a config whose brand colours are a
      // primary blue and a signal amber
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The project's cover folder is read
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const files = await listFiles(projectDir)
        const cover = await readFile(
          join(projectDir, 'components', 'Cover', 'preview.html'),
          'utf-8'
        )

        // THEN: The folder is bare. A README or a types file beside the
        // preview makes Cover an ordinary component, and the system then has
        // no cover above its brand book
        expect(files.filter((path) => path.startsWith('components/Cover/'))).toEqual([
          'components/Cover/preview.html',
        ])

        // AND: Line 1 is the cover's card marker: no group, a height from 240
        // to 360 px
        const marker = /^<!-- @dsCard height=(\d+) -->$/.exec(cover.split('\n')[0] ?? '')
        expect(marker, 'cover marker').not.toBeNull()
        const height = Number(marker?.[1])
        expect(height).toBeGreaterThanOrEqual(240)
        expect(height).toBeLessThanOrEqual(360)

        // AND: It is one inline SVG plus the name as text: no image, offline,
        // no base64
        expect(cover.match(/<svg\b/g)).toHaveLength(1)
        expect(cover).not.toMatch(/<img\b/i)
        expect(cover).not.toMatch(/(?:src|href)\s*=\s*["']?https?:/i)
        expect(cover).not.toContain(';base64,')
        expect(cover).toMatch(/>\s*harbour-ops\s*</)

        // AND: Every colour is a token. The fills are three to five token
        // variables, the brand's primary among them, and no colour is written
        // as a literal — so dark mode repaints the cover from the same file
        const fills = new Set(
          [...cover.matchAll(/fill\s*:\s*var\(--([A-Za-z0-9-]+)\)/g)].map((match) => match[1])
        )
        expect(fills.size).toBeGreaterThanOrEqual(3)
        expect(fills.size).toBeLessThanOrEqual(5)
        expect([...fills]).toContain('primary')
        expect(cover).not.toMatch(/(?:fill|stroke)\s*[:=]\s*["']?#/i)
        expect(cover).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\(/i)

        // AND: One layout at 960 px, scaled by the page: nothing responsive
        expect(cover).not.toMatch(/@media|@container/)
        expect(cover).not.toMatch(/\d(?:vw|vh|cqw|cqh)\b/)

        // AND: The derivation is kept as a comment inside the SVG, naming the
        // blocks, their arrangement, the pattern and the scales it used
        const derivation = /<svg\b[^>]*>\s*<!--([\s\S]*?)-->/.exec(cover)?.[1] ?? ''
        for (const label of ['blocks:', 'arrangement:', 'pattern:', 'scales:']) {
          expect(derivation, label).toContain(label)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-010: the Claude Design tokens name each font by its path under fonts/, and every named file is there',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle exported from a config that inherits the platform's
      // Geist faces, whose files the bundle copies into the project
      const { bundleDir, cleanup } = await expectBundleExport(BARE_CONFIG)

      try {
        // WHEN: The project's tokens are read
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const tokens = decodeOrThrow(claudeDesignTokensSchema)(
          await readJson(join(projectDir, 'tokens.json'))
        )
        const fonts = tokens.type?.fonts ?? []

        // THEN: There are faces to check — the comparison is not vacuous
        expect(fonts.length).toBeGreaterThan(0)

        // AND: Each face names its file by its path under the project, the
        // spelling the type's own example uses, and that file is in the project
        for (const font of fonts) {
          expect(font.file, font.family).toMatch(/^fonts\/[^/]+\.woff2$/)
          expect((await stat(join(projectDir, font.file))).isFile(), font.file).toBe(true)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-011: the kit stylesheet is the project components/bundle.css, which the page preloads, and no preview links it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle whose kit draws every component with its stylesheet
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The project folder and its previews are read
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const files = await listFiles(projectDir)
        const previews = files.filter((path) => path.endsWith('/preview.html'))

        // THEN: The stylesheet is at the one path the format gives it, and
        // nothing is left at a path the format does not name
        expect(files).toContain('components/bundle.css')
        expect(files.filter((path) => path.startsWith('styles/'))).toEqual([])

        // AND: The page preloads that file into every preview frame, so no
        // preview links a stylesheet of its own
        expect(previews.length).toBeGreaterThan(0)
        for (const path of previews) {
          const preview = await readFile(join(projectDir, path), 'utf-8')
          expect(preview, path).not.toMatch(/<link\b[^>]*rel=["']?stylesheet/i)
        }

        // AND: The stylesheet declares no font face. The faces come from
        // `tokens.json`, which the page turns into one `@font-face` each, and
        // a relative `url()` in a preloaded sheet would not resolve from the
        // preview frame. Nor does it hold the literal that ends the `<style>`
        // the page inlines it into.
        const stylesheet = await readFile(join(projectDir, 'components', 'bundle.css'), 'utf-8')
        expect(stylesheet.trim().length).toBeGreaterThan(0)
        expect(stylesheet).not.toMatch(/@font-face/i)
        expect(stylesheet).not.toMatch(/<\/style/i)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-012: the Claude Design project holds no binary asset, and its media cards render without one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle whose kit draws the image, video and audio specimens
      // with the platform's sample media
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The bundle's own assets and the project folder are listed
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const files = await listFiles(projectDir)

        // THEN: The bundle itself still ships the sample media for every
        // other reader — the positive control that there was media to leave out
        const bundleAssets = await listFiles(join(bundleDir, 'assets'))
        expect(bundleAssets).toEqual(
          expect.arrayContaining(['sample-chime.mp3', 'sample-motion.webm', 'sample-still.avif'])
        )

        // AND: The project holds no picture, video or sound as a file. A
        // published system holds those only as uploads its index names by blob
        // id, and the format accepts neither AVIF nor MP3 at all
        const binaries = files.filter(
          (path) => path.startsWith('assets/') && !TEXT_ASSET_EXTENSIONS.test(path)
        )
        expect(binaries).toEqual([])

        // AND: The media specimens keep their cards, marker first, and no card
        // points at a file the project does not hold
        for (const name of ['Image', 'Video', 'Audio']) {
          expect(files, name).toContain(`components/${name}/preview.html`)
        }
        for (const path of files.filter((candidate) => candidate.endsWith('/preview.html'))) {
          const preview = await readFile(join(projectDir, path), 'utf-8')
          expect(preview.split('\n')[0], path).toMatch(/^<!-- @dsCard\b/)
          expect(preview, path).not.toMatch(/assets\//)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-013: an app declaring no type scale or spacing is told so in the brand book, and no platform default becomes its token',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bundle exported from a config declaring no type scale and no
      // spacing step
      const { bundleDir, cleanup } = await expectBundleExport(BARE_CONFIG)

      try {
        // WHEN: The project's brand book and tokens, and the bundle's own
        // token document, are read
        const projectDir = join(bundleDir, 'adapters', 'claude-design', 'project')
        const readme = await readFile(join(projectDir, 'README.md'), 'utf-8')
        const tokens = decodeOrThrow(claudeDesignTokensSchema)(
          await readJson(join(projectDir, 'tokens.json'))
        )
        const base = (await readJson(join(bundleDir, 'tokens', 'base.tokens.json'))) as {
          typography?: Record<string, unknown>
          spacing?: Record<string, unknown>
        }

        // THEN: No platform default is passed off as a token of this app: the
        // bundle's type and spacing groups hold what the app declared, which is
        // nothing, and so do the adapter's
        expect(base.typography ?? {}).toEqual({})
        expect(base.spacing ?? {}).toEqual({})
        expect(tokens.type?.groups ?? []).toEqual([])
        expect(tokens.spacing?.tokens ?? []).toEqual([])

        // AND: The brand book says what the text renders at instead: a Type
        // section with one row per rung of the platform's text utility ladder,
        // its size and its leading
        const type = /\n## Type\n([\s\S]*?)(?=\n## |$)/.exec(readme)?.[1] ?? ''
        expect(type.length, 'Type section').toBeGreaterThan(0)
        for (const [utility, size, leading] of PLATFORM_TYPE_LADDER) {
          expect(type, utility).toMatch(
            new RegExp(`\\|\\s*\`${utility}\`\\s*\\|\\s*${size}px\\s*\\|\\s*${leading}px\\s*\\|`)
          )
        }

        // AND: A Spacing section says the app declares no spacing step and
        // spaces with the platform's utilities, so a reader does not invent a scale
        const spacing = /\n## Spacing\n([\s\S]*?)(?=\n## |$)/.exec(readme)?.[1] ?? ''
        expect(spacing.trim().length, 'Spacing section').toBeGreaterThan(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-014: the Claude Design project ships the components/bundle.js its index namespace promises, so the previews run live and grow to fit',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A bundle exported from a config whose catalogue draws a button
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: The project's index, component folders and bundle script are read
        // THEN: The script is there, its header names the index namespace and
        // every component folder, it is safe to inline and offline, and run
        // with no library it assigns window[namespace] holding every component
        await expectClaudeDesignBundleScript(page, bundleDir)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-015: the Claude Design cover sets the name bottom-left with an inset beside the colour blocks, or under a top band when the name is too wide',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A bundle of harbour-ops, a name that fits the 440 px text zone
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        // WHEN: Its cover, and the cover of a name too wide for the zone, are
        // rendered at 960 px
        // THEN: harbour-ops sits bottom-left, inset, 64 to 120 px, with one
        // tagline under it and every block right of x = 480; the wide name sits
        // under a 96 to 120 px band, at most 64 px, within the width
        await expectClaudeDesignCoverLayout(page, bundleDir)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-016: in an app declaring several languages, the Claude Design brand book names the default language beside the pronoun',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A French-first app that also ships English, addressing the reader as `tu`
      const { bundleDir, cleanup } = await expectBundleExport({
        ...HARBOUR_CONFIG,
        languages: {
          default: 'fr',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
            { code: 'en', locale: 'en-GB', label: 'English' },
          ],
        },
        design: { ...HARBOUR_CONFIG.design, voice: { pronoun: 'tu' } },
      })

      try {
        // WHEN: The project's brand book is read
        const readme = await readFile(
          join(bundleDir, 'adapters', 'claude-design', 'project', 'README.md'),
          'utf-8'
        )

        // THEN: The instruction says which language it is an instruction for
        expect(readme).toContain('Address the reader as "tu" (fr).')

        // AND: The bundle's own brief says the same thing
        expect(await readFile(join(bundleDir, 'DESIGN.md'), 'utf-8')).toContain(
          '- Address the reader as: tu (fr)'
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-017: the bundle carries a design-md adapter, the DESIGN.md --format design-md prints and its sidecar, decoding and listed in the manifest',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The harbour-ops config, exported as a bundle and printed as a DESIGN.md
      const configPath = await createTempConfigFile(JSON.stringify(HARBOUR_CONFIG), 'json')
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)

      try {
        const printed = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'design-md',
        ])
        expect(printed.exitCode, printed.stderr).toBe(0)

        // WHEN: The bundle's design-md adapter folder and its manifest are read
        const adapterDir = join(bundleDir, 'adapters', 'design-md')
        const designMd = await readFile(join(adapterDir, 'DESIGN.md'), 'utf-8')
        const manifest = (await readJson(join(bundleDir, 'manifest.json'))) as {
          adapters: readonly string[]
          files: readonly { path: string; role: string }[]
        }

        // THEN: The DESIGN.md is the one `--format design-md` prints, byte for
        // byte, so the bundle and the command never describe two systems
        expect(designMd).toBe(printed.stdout)

        // AND: Its front matter and its sidecar decode against their contracts
        const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(designMd)?.[1]
        expect(frontMatter).toBeDefined()
        const decoded = decodeOrThrow(designMdFrontMatterSchema)(Bun.YAML.parse(frontMatter ?? ''))
        expect(decoded.name).toBe(HARBOUR_CONFIG.name)
        decodeOrThrow(designMdSidecarSchema)(
          await readJson(join(adapterDir, '.impeccable', 'design.json'))
        )

        // AND: The folder holds those two files and nothing else: no surface
        // brief and no PRODUCT.md, which would name files the bundle does not have
        expect(await listFiles(adapterDir)).toEqual(['.impeccable/design.json', 'DESIGN.md'])

        // AND: The manifest names the adapter and lists both files as adapter files
        expect(manifest.adapters).toContain('design-md')
        for (const path of ['DESIGN.md', '.impeccable/design.json']) {
          const entry = manifest.files.find((file) => file.path === `adapters/design-md/${path}`)
          expect(entry?.role, path).toBe('adapter')
        }
      } finally {
        await cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test covering the GREEN @spec tests above, on ONE exported bundle;
  // every step is folded here with the @spec it mirrors.
  // ==========================================================================
  test(
    'CLI-DESIGN-SYSTEM-ADAPTERS-REGRESSION: a developer exports the bundle and finds each design tool file ready to load',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      const { bundleDir, cleanup } = await expectBundleExport(HARBOUR_CONFIG)
      const bare = await expectBundleExport(BARE_CONFIG)
      const adaptersDir = join(bundleDir, 'adapters')
      const projectDir = join(adaptersDir, 'claude-design', 'project')
      const bareProjectDir = join(bare.bundleDir, 'adapters', 'claude-design', 'project')

      try {
        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-001: Claude Design tokens decode with light and dark themes', async () => {
          const raw = await readFile(
            join(adaptersDir, 'claude-design', 'project', 'tokens.json'),
            'utf-8'
          )
          const tokens = decodeOrThrow(claudeDesignTokensSchema)(JSON.parse(raw))
          expect(tokens.color.themes.map((theme) => theme.id)).toEqual(['light', 'dark'])
          expect(tokens.color.tokens.every((token) => (token.usage?.trim().length ?? 0) > 0)).toBe(
            true
          )
          expect(raw).not.toContain('var(')
          expect(raw).not.toContain('color-mix(')
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-002: the Claude Design project carries a brand book and offline cards', async () => {
          const projectDir = join(adaptersDir, 'claude-design', 'project')
          const files = await listFiles(projectDir)
          expect(files).toContain('README.md')
          expect(files).toContain('components/Button/preview.html')
          const preview = await readFile(
            join(projectDir, 'components', 'Button', 'preview.html'),
            'utf-8'
          )
          expect(preview.split('\n')[0]).toMatch(/^<!-- @dsCard\b/)
          expect(preview).not.toMatch(/(?:src|href)\s*=\s*["']?https?:/i)
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-008: the Claude Design project carries its index, with no clock in it', async () => {
          decodeOrThrow(claudeDesignIndexSchema)(CLAUDE_DESIGN_INDEX_SAMPLE)
          const index = decodeOrThrow(claudeDesignIndexSchema)(
            await readJson(join(projectDir, 'design-system.json'))
          )
          expect(index.title).toBe('harbour-ops')
          expect(index.namespace).toBe('HarbourOps')
          const readme = await readFile(join(projectDir, 'README.md'), 'utf-8')
          expect(readme).not.toMatch(/^# /m)
          expect(readme).not.toContain('The design system of harbour-ops')
          // No library: the component bundle script (-014) runs on its own
          expect(index.libraries).toEqual([])
          expect(index.assetGroups).toEqual({})
          expect(index.docs).toEqual({ readme: 'project/README.md', sections: [] })
          expect(index.createdOnFiles).toEqual({ v: 1, at: '1970-01-01T00:00:00Z' })
          expect(index.lastChange).toBeUndefined()
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-014: the Claude Design project ships the bundle script its namespace promises', async () => {
          await expectClaudeDesignBundleScript(page, bundleDir)
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-009: the Claude Design project carries a cover drawn from its tokens', async () => {
          const files = await listFiles(projectDir)
          expect(files.filter((path) => path.startsWith('components/Cover/'))).toEqual([
            'components/Cover/preview.html',
          ])
          const cover = await readFile(
            join(projectDir, 'components', 'Cover', 'preview.html'),
            'utf-8'
          )
          const height = Number(
            /^<!-- @dsCard height=(\d+) -->$/.exec(cover.split('\n')[0] ?? '')?.[1]
          )
          expect(height).toBeGreaterThanOrEqual(240)
          expect(height).toBeLessThanOrEqual(360)
          expect(cover.match(/<svg\b/g)).toHaveLength(1)
          expect(cover).toMatch(/>\s*harbour-ops\s*</)
          const fills = new Set(
            [...cover.matchAll(/fill\s*:\s*var\(--([A-Za-z0-9-]+)\)/g)].map((match) => match[1])
          )
          expect(fills.size).toBeGreaterThanOrEqual(3)
          expect(fills.size).toBeLessThanOrEqual(5)
          expect([...fills]).toContain('primary')
          expect(cover).not.toMatch(/(?:fill|stroke)\s*[:=]\s*["']?#/i)
          expect(cover).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\(/i)
          expect(cover).not.toMatch(/@media|@container|<img\b|;base64,/i)
          const derivation = /<svg\b[^>]*>\s*<!--([\s\S]*?)-->/.exec(cover)?.[1] ?? ''
          for (const label of ['blocks:', 'arrangement:', 'pattern:', 'scales:']) {
            expect(derivation, label).toContain(label)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-015: the Claude Design cover sets the name bottom-left with an inset, or under a top band', async () => {
          await expectClaudeDesignCoverLayout(page, bundleDir)
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-011: the kit stylesheet is components/bundle.css, and no preview links it', async () => {
          const files = await listFiles(projectDir)
          expect(files).toContain('components/bundle.css')
          expect(files.filter((path) => path.startsWith('styles/'))).toEqual([])
          for (const path of files.filter((candidate) => candidate.endsWith('/preview.html'))) {
            const preview = await readFile(join(projectDir, path), 'utf-8')
            expect(preview, path).not.toMatch(/<link\b[^>]*rel=["']?stylesheet/i)
          }
          const stylesheet = await readFile(join(projectDir, 'components', 'bundle.css'), 'utf-8')
          expect(stylesheet.trim().length).toBeGreaterThan(0)
          expect(stylesheet).not.toMatch(/@font-face|<\/style/i)
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-012: the Claude Design project holds no binary asset, and its media cards render without one', async () => {
          expect(await listFiles(join(bundleDir, 'assets'))).toEqual(
            expect.arrayContaining(['sample-chime.mp3', 'sample-motion.webm', 'sample-still.avif'])
          )
          const files = await listFiles(projectDir)
          expect(
            files.filter((path) => path.startsWith('assets/') && !TEXT_ASSET_EXTENSIONS.test(path))
          ).toEqual([])
          for (const name of ['Image', 'Video', 'Audio']) {
            expect(files, name).toContain(`components/${name}/preview.html`)
          }
          for (const path of files.filter((candidate) => candidate.endsWith('/preview.html'))) {
            const preview = await readFile(join(projectDir, path), 'utf-8')
            expect(preview.split('\n')[0], path).toMatch(/^<!-- @dsCard\b/)
            expect(preview, path).not.toMatch(/assets\//)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-010: the Claude Design tokens name each font by its path under fonts/', async () => {
          const tokens = decodeOrThrow(claudeDesignTokensSchema)(
            await readJson(join(bareProjectDir, 'tokens.json'))
          )
          const fonts = tokens.type?.fonts ?? []
          expect(fonts.length).toBeGreaterThan(0)
          for (const font of fonts) {
            expect(font.file, font.family).toMatch(/^fonts\/[^/]+\.woff2$/)
            expect((await stat(join(bareProjectDir, font.file))).isFile(), font.file).toBe(true)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-013: an app declaring no type scale or spacing is told so in the brand book', async () => {
          const readme = await readFile(join(bareProjectDir, 'README.md'), 'utf-8')
          const tokens = decodeOrThrow(claudeDesignTokensSchema)(
            await readJson(join(bareProjectDir, 'tokens.json'))
          )
          const base = (await readJson(join(bare.bundleDir, 'tokens', 'base.tokens.json'))) as {
            typography?: Record<string, unknown>
            spacing?: Record<string, unknown>
          }
          expect(base.typography ?? {}).toEqual({})
          expect(base.spacing ?? {}).toEqual({})
          expect(tokens.type?.groups ?? []).toEqual([])
          expect(tokens.spacing?.tokens ?? []).toEqual([])
          const type = /\n## Type\n([\s\S]*?)(?=\n## |$)/.exec(readme)?.[1] ?? ''
          for (const [utility, size, leading] of PLATFORM_TYPE_LADDER) {
            expect(type, utility).toMatch(
              new RegExp(`\\|\\s*\`${utility}\`\\s*\\|\\s*${size}px\\s*\\|\\s*${leading}px\\s*\\|`)
            )
          }
          const spacing = /\n## Spacing\n([\s\S]*?)(?=\n## |$)/.exec(readme)?.[1] ?? ''
          expect(spacing.trim().length).toBeGreaterThan(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-003: Figma files use px and seconds, one per mode', async () => {
          const figmaDir = join(adaptersDir, 'figma')
          expect(await listFiles(figmaDir)).toEqual(['dark.tokens.json', 'light.tokens.json'])
          const light = flattenTokens(
            decodeOrThrow(figmaDtcgDocumentSchema)(
              await readJson(join(figmaDir, 'light.tokens.json'))
            )
          )
          const dark = flattenTokens(
            decodeOrThrow(figmaDtcgDocumentSchema)(
              await readJson(join(figmaDir, 'dark.tokens.json'))
            )
          )
          expect([...dark.keys()].sort()).toEqual([...light.keys()].sort())
          expect(light.get('radius.md')?.$value).toEqual({ value: 10, unit: 'px' })
          expect(light.get('duration.fast')?.$value).toEqual({ value: 0.15, unit: 's' })
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-004: the Tokens Studio file decodes with a theme per mode', async () => {
          const file = (await readJson(
            join(adaptersDir, 'tokens-studio', 'tokens.json')
          )) as Record<string, unknown>
          const reserved = decodeOrThrow(tokensStudioSingleFileSchema)(file)
          expect(reserved.$themes).toHaveLength(2)
          for (const [name, set] of Object.entries(file)) {
            if (name.startsWith('$')) continue
            decodeOrThrow(tokensStudioTokenSetSchema)(set)
            expect(reserved.$metadata.tokenSetOrder).toContain(name)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-005: the Style Dictionary config builds from the bundle tokens', async () => {
          const configPath = join(adaptersDir, 'style-dictionary', 'config.json')
          const config = decodeOrThrow(styleDictionaryConfigSchema)(await readJson(configPath))
          expect(resolve(dirname(configPath), config.source[0] ?? '')).toBe(
            resolve(bundleDir, 'tokens', 'base.tokens.json')
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-007: the Style Dictionary dark config builds the dark tokens under .dark', async () => {
          const darkPath = join(adaptersDir, 'style-dictionary', 'config.dark.json')
          const dark = decodeOrThrow(styleDictionaryConfigSchema)(await readJson(darkPath))
          expect(dark).toEqual(
            decodeOrThrow(styleDictionaryConfigSchema)(
              await readJson(
                join(
                  ADAPTER_CONTRACTS,
                  'style-dictionary',
                  '5.7.0',
                  'import-contract',
                  'emit-sample.config.dark.json'
                )
              )
            )
          )
          expect(dark.source.map((source) => resolve(dirname(darkPath), source))).toEqual([
            resolve(bundleDir, 'tokens', 'dark.tokens.json'),
          ])
          const manifest = (await readJson(join(bundleDir, 'manifest.json'))) as {
            files: readonly { path: string; role: string }[]
          }
          expect(
            manifest.files.find(
              (file) => file.path === 'adapters/style-dictionary/config.dark.json'
            )?.role
          ).toBe('adapter')
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-017: the design-md adapter is the printed DESIGN.md and its sidecar, listed in the manifest', async () => {
          const configPath = await createTempConfigFile(JSON.stringify(HARBOUR_CONFIG), 'json')
          try {
            const printed = await captureCliCommand('design-system', [
              configPath,
              '--format',
              'design-md',
            ])
            expect(printed.exitCode, printed.stderr).toBe(0)
            const adapterDir = join(adaptersDir, 'design-md')
            const designMd = await readFile(join(adapterDir, 'DESIGN.md'), 'utf-8')
            expect(designMd).toBe(printed.stdout)
            const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(designMd)?.[1] ?? ''
            expect(decodeOrThrow(designMdFrontMatterSchema)(Bun.YAML.parse(frontMatter)).name).toBe(
              HARBOUR_CONFIG.name
            )
            decodeOrThrow(designMdSidecarSchema)(
              await readJson(join(adapterDir, '.impeccable', 'design.json'))
            )
            expect(await listFiles(adapterDir)).toEqual(['.impeccable/design.json', 'DESIGN.md'])
            const manifest = (await readJson(join(bundleDir, 'manifest.json'))) as {
              adapters: readonly string[]
              files: readonly { path: string; role: string }[]
            }
            expect(manifest.adapters).toContain('design-md')
            for (const path of ['DESIGN.md', '.impeccable/design.json']) {
              expect(
                manifest.files.find((file) => file.path === `adapters/design-md/${path}`)?.role,
                path
              ).toBe('adapter')
            }
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-006: every adapter is derived from the bundle tokens and byte-identical across exports', async () => {
          await expectAdaptersDerivedFromBundleTokens()
        })

        await test.step('CLI-DESIGN-SYSTEM-ADAPTERS-016: several languages name the default beside the pronoun in the brand book', async () => {
          const bilingual = await expectBundleExport({
            ...HARBOUR_CONFIG,
            languages: {
              default: 'fr',
              supported: [
                { code: 'fr', locale: 'fr-FR', label: 'Français' },
                { code: 'en', locale: 'en-GB', label: 'English' },
              ],
            },
            design: { ...HARBOUR_CONFIG.design, voice: { pronoun: 'tu' } },
          })
          try {
            const readme = await readFile(
              join(bilingual.bundleDir, 'adapters', 'claude-design', 'project', 'README.md'),
              'utf-8'
            )
            expect(readme).toContain('Address the reader as "tu" (fr).')
            expect(await readFile(join(bilingual.bundleDir, 'DESIGN.md'), 'utf-8')).toContain(
              '- Address the reader as: tu (fr)'
            )
          } finally {
            await bilingual.cleanup()
          }
        })
      } finally {
        await cleanup()
        await bare.cleanup()
      }
    }
  )
})
