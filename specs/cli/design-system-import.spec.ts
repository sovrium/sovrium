/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { claudeDesignTokensSchema } from '@/domain/models/api/admin/design-system/adapter-claude-design-tokens'
import { figmaDtcgDocumentSchema } from '@/domain/models/api/admin/design-system/adapter-figma-dtcg'
import { styleDictionaryConfigSchema } from '@/domain/models/api/admin/design-system/adapter-style-dictionary'
import {
  tokensStudioSingleFileSchema,
  tokensStudioThemesSchema,
} from '@/domain/models/api/admin/design-system/adapter-tokens-studio'
import {
  designSystemImportReportSchema,
  type DesignSystemImportReport,
} from '@/domain/models/app/design/adapters/import/design-import-report'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium design-system import`
 *
 * Source: docs/user-stories/as-developer/cli/design-system-import.md
 *
 * A file-to-file conversion: it reads a token file a design tool exported —
 * Claude Design, Figma, Tokens Studio (and Penpot), Style Dictionary, DTCG,
 * CSS — maps it onto the app's `design` key through ONE mapper, and either
 * prints the diff (the default) or writes the operator's config file. It is
 * never an editor, never over HTTP, never in the console, never an MCP tool.
 *
 * EACH IMPORT ADAPTER DECODES A REAL EXPORT. What each tool exports is pinned
 * under `ADAPTER_CONTRACTS`, one folder per provider and version; a
 * provider spec reads that pinned sample, so the adapter is proven against
 * what the tool really writes and not against a format remembered from
 * memory.
 *
 * EACH PROVIDER ROUND-TRIPS. Export the bundle, take that provider's adapter
 * file, import it back into the same config: the report must hold no change.
 *
 * OFFLINE BY CONSTRUCTION: every spec runs the CLI against temp files. No
 * server, no database, no session, no network.
 *
 * Decision: ADR-022 amendment A12 (the import command).
 */

/** Where what each tool exports is pinned, one folder per provider and version. */
const ADAPTER_CONTRACTS = join('scripts', 'baselines', 'design-system-adapters')
const CLAUDE_DESIGN = join(ADAPTER_CONTRACTS, 'claude-design', '0.2.47')
const FIGMA = join(ADAPTER_CONTRACTS, 'figma-dtcg', '2026-10-17')
const TOKENS_STUDIO = join(ADAPTER_CONTRACTS, 'tokens-studio', '2.13.0')
const STYLE_DICTIONARY = join(ADAPTER_CONTRACTS, 'style-dictionary', '5.7.0')
const DTCG = join(ADAPTER_CONTRACTS, 'dtcg', '2025.10')

/** The seven formats `--from` accepts, which every refusal must name. */
const ACCEPTED_FORMATS = [
  'claude-design',
  'figma',
  'tokens-studio',
  'style-dictionary',
  'dtcg',
  'css',
  'design-md',
]

/**
 * The app being imported into: a declared light and dark primary, so a
 * source's primary is a CHANGE with a `before`, and everything else it
 * carries is an addition or nothing.
 */
const TARGET_CONFIG = {
  name: 'harbour-ops',
  design: {
    colors: { primary: '#1d4ed8' },
    darkColors: { primary: '#93c5fd' },
  },
}

/**
 * A config declaring every key the import maps losslessly — colour roles,
 * dark colours, radius (one in px, one in rem), spacing, px breakpoints and
 * two families — for the round-trip specs.
 */
const ROUND_TRIP_CONFIG = {
  name: 'harbour-ops',
  design: {
    colors: {
      primary: '#1d4ed8',
      'primary-foreground': '#ffffff',
      background: '#fbfaf7',
      foreground: '#14171b',
      border: '#d4d4d8',
      ring: '#1d4ed8',
      signal: '#d97706',
    },
    darkColors: { primary: '#93c5fd', background: '#0b1220', foreground: '#f4f4f5' },
    radius: { md: '0.625rem', lg: '12px' },
    spacing: { '4': '1rem', '6': '1.5rem' },
    breakpoints: { md: '768px', xl: '1280px' },
    typeScale: {
      families: {
        sans: { family: 'Inter', fallback: 'system-ui, sans-serif' },
        mono: { family: 'JetBrains Mono', fallback: 'monospace' },
      },
    },
  },
}

/** A small CSS source: shadcn variables, a dark override and a Tailwind theme block. */
const BRAND_CSS = `:root {
  --primary: #0f766e;
  --primary-foreground: #f0fdfa;
}

.dark {
  --primary: #5eead4;
}

@theme inline {
  --color-primary: var(--primary);
  --color-signal: #d97706;
  --color-ring: var(--not-declared-here);
  --radius-xl: 1rem;
  --breakpoint-tablet: 48rem;
  --font-display: "Fraunces", Georgia, serif;
}
`

/**
 * A DESIGN.md as a design agent leaves it: token front matter, then the
 * prose body. Four colours (one in oklch, one hex in upper case), a rounded
 * and a spacing scale, five type roles plus one naming no rung, two
 * components, and a top-level key the format does not define.
 */
const HARBOUR_DESIGN_MD = `---
name: Harbour Ops
description: A calm console for planning a harbour's berths. Teal on paper, square corners.
colors:
  primary: '#0F766E'
  primary-foreground: '#f0fdfa'
  signal: 'oklch(0.769 0.188 70.08)'
  background: '#fbfaf7'
typography:
  display:
    fontFamily: "'Fraunces', Georgia, serif"
    fontSize: '3rem'
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: '-0.02em'
  headline:
    fontFamily: "'Fraunces', Georgia, serif"
    fontSize: '2rem'
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: '-0.01em'
  title:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '1.5rem'
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: '0em'
  body:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: '0em'
  label:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '0.75rem'
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: '0.02em'
  control:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '0.8125rem'
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: '0em'
rounded:
  control: '0.375rem'
  card: '14px'
  pill: '9999px'
spacing:
  gutter: '20px'
  section: '72px'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    typography: '{typography.label}'
    rounded: '{rounded.control}'
    height: '36px'
  card:
    backgroundColor: '{colors.background}'
    rounded: '{rounded.card}'
motion:
  fast: '150ms'
---

# Design System: Harbour Ops

## 1. Overview

A berth planner read at a desk, all day. Teal marks the one action a view asks for.

## 2. Colors

- **Primary** (#0F766E): the action of a view, once.
`

/** The sidecar beside it: two dark values, and one colour the front matter never declares. */
const HARBOUR_SIDECAR = {
  schemaVersion: 2,
  generatedAt: '1970-01-01T00:00:00.000Z',
  title: 'Design System: Harbour Ops',
  extensions: {
    colorMeta: {
      primary: { role: 'primary', displayName: 'Primary', dark: '#5EEAD4' },
      background: { role: 'neutral', displayName: 'Background', dark: '#0b1220' },
      signal: { role: 'accent', displayName: 'Signal' },
      'harbour-fog': { role: 'neutral', displayName: 'Harbour Fog', dark: '#1f2937' },
    },
  },
  components: [],
  narrative: {},
}

/** Writes a DESIGN.md into `dir`, and its sidecar at `.impeccable/design.json` when given. */
async function writeDesignRecord(
  dir: string,
  markdown: string,
  sidecar?: unknown
): Promise<string> {
  const path = join(dir, 'DESIGN.md')
  await writeFile(path, markdown, 'utf-8')
  if (sidecar !== undefined) {
    await mkdir(join(dir, '.impeccable'), { recursive: true })
    await writeFile(
      join(dir, '.impeccable', 'design.json'),
      JSON.stringify(sidecar, null, 2),
      'utf-8'
    )
  }
  return path
}

/** The permission bits of a file: its mode without the file type. */
const modeOf = (stats: { readonly mode: number }): number => stats.mode & 0o777

/** A fresh scratch directory per spec. */
async function scratch(): Promise<{
  readonly dir: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-ds-import-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/** Writes `config` as JSON into `dir` and returns its path. */
async function writeJsonConfig(dir: string, config: unknown, name = 'app.json'): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
  return path
}

/** Runs `sovrium design-system import …`. */
function runImport(args: readonly string[], cwd?: string) {
  return captureCliCommand('design-system', ['import', ...args], cwd ? { cwd } : undefined)
}

/** Runs the import with `--json`, expects success, and decodes the report. */
async function expectImportReport(
  source: string,
  configPath: string,
  extra: readonly string[] = []
): Promise<DesignSystemImportReport> {
  const result = await runImport([source, '--config', configPath, '--json', ...extra])
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(designSystemImportReportSchema)(JSON.parse(result.stdout))
}

/** The value a report writes at one `design` leaf, or undefined when it does not touch it. */
function changeAt(report: DesignSystemImportReport, path: string): string | undefined {
  return report.changes.find((change) => change.path === path)?.after
}

/** Every change path of a report. */
function changedPaths(report: DesignSystemImportReport): readonly string[] {
  return report.changes.map((change) => change.path)
}

/** Exports the bundle of `configPath` into `dir/bundle` and returns its path. */
async function expectBundleExport(configPath: string, dir: string): Promise<string> {
  const bundleDir = join(dir, 'bundle')
  const result = await captureCliCommand('design-system', [
    configPath,
    '--format',
    'bundle',
    '--output',
    bundleDir,
  ])
  expect(result.exitCode, result.stderr).toBe(0)
  return bundleDir
}

test.describe('US-CLI-DESIGN-SYSTEM-IMPORT: sovrium design-system import', () => {
  test(
    'CLI-DESIGN-SYSTEM-IMPORT-001: a Claude Design tokens file imports its light and dark colours, lengths and families, reporting what it left out',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned Claude Design export sample — three themes, aliases,
      // a family the contract does not type, a shadow family and text styles
      // both on and off the type-scale ladder — which decodes as the contract
      const source = join(CLAUDE_DESIGN, 'export-sample.tokens.json')
      decodeOrThrow(claudeDesignTokensSchema)(JSON.parse(await readFile(source, 'utf-8')))
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported as a dry run
        const report = await expectImportReport(source, configPath)

        // THEN: It was detected as Claude Design, light and dark were read
        expect(report.source).toEqual(
          expect.objectContaining({ format: 'claude-design', forced: false })
        )
        expect(report.modes).toEqual(['light', 'dark'])

        // AND: The light theme is `colors`, the dark theme `darkColors`
        expect(changeAt(report, 'design.colors.surface')).toBe('#f4f5f7')
        expect(changeAt(report, 'design.darkColors.surface')).toBe('#141619')

        // AND: An alias is resolved to the literal it names
        expect(changeAt(report, 'design.colors.focus')).toBe('#14171b')

        // AND: A dark value equal to what the app already paints in dark — an
        // extension colour keeps its light value there — writes no dark colour
        expect(changeAt(report, 'design.colors.success')).toBe('#0072b2')
        expect(changedPaths(report)).not.toContain('design.darkColors.success')

        // AND: `space-<step>` and `radius-<step>` lose their prefix, and lengths
        // are written in rem at a 16px base
        expect(changeAt(report, 'design.spacing.4')).toBe('1rem')
        expect(changeAt(report, 'design.radius.md')).toBe('0.375rem')

        // AND: A family stack splits into the family and its fallback, and a
        // text style named for a ladder rung becomes that rung
        expect(changeAt(report, 'design.typeScale.families.sans.family')).toBe('ui-sans-serif')
        expect(changeAt(report, 'design.typeScale.steps.body.size')).toBe('1rem')

        // AND: Everything it could not place is reported by name, never
        // dropped: the third theme, the families with no design key, and the
        // text styles that name no rung
        const left = report.unmapped.map((entry) => `${entry.kind}:${entry.token}`)
        expect(left).toContain('mode:high-contrast')
        expect(left.some((entry) => entry.startsWith('family:size'))).toBe(true)
        expect(left.some((entry) => entry.startsWith('family:shadow'))).toBe(true)
        expect(left).toContain('text-style:heading')
        expect(left).toContain('text-style:code')

        // AND: A dry run wrote nothing
        expect(JSON.parse(await readFile(configPath, 'utf-8'))).toEqual(TARGET_CONFIG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-002: a Figma native export imports its colours with aliases resolved, reporting the tokens no group places',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two pinned Figma files — a native export carrying Figma's
      // variable extensions, and Figma's own example with an alias and
      // ungrouped tokens of every type — both decoding as the Figma profile
      const nativeExport = join(FIGMA, 'export-sample.tokens.json')
      const figmaExample = join(FIGMA, 'import-contract.tokens.json')
      for (const file of [nativeExport, figmaExample]) {
        decodeOrThrow(figmaDtcgDocumentSchema)(JSON.parse(await readFile(file, 'utf-8')))
      }
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The native export is imported
        const exported = await expectImportReport(nativeExport, configPath)

        // THEN: Its Figma extensions identify it, one file is one light mode,
        // and the nested variable path becomes one kebab-case colour name
        expect(exported.source.format).toBe('figma')
        expect(exported.modes).toEqual(['light'])
        expect(changeAt(exported, 'design.colors.green-500-100a')).toBe('#228665')

        // WHEN: Figma's own example is imported
        const example = await expectImportReport(figmaExample, configPath)

        // THEN: Hex is lower-cased, and the alias resolves to the same literal
        expect(changeAt(example, 'design.colors.red')).toBe('#e32828')
        expect(changeAt(example, 'design.colors.danger')).toBe('#e32828')

        // AND: A px dimension no radius or spacing group holds, and a duration,
        // are reported rather than guessed into a design key
        const left = example.unmapped.map((entry) => entry.token)
        expect(left).toContain('padding-default')
        expect(left).toContain('transition-duration')
        expect(changedPaths(example).some((path) => path.startsWith('design.spacing'))).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-003: a folder of Figma mode files imports light and dark, with px lengths written back as rem',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A folder of one Figma file per mode, named as Figma exports a
      // mode — the pinned profile files for light and dark
      const { dir, cleanup } = await scratch()

      try {
        const modesDir = join(dir, 'figma-export')
        await mkdir(modesDir)
        await copyFile(
          join(FIGMA, 'emit-profile.light.tokens.json'),
          join(modesDir, 'Light.tokens.json')
        )
        await copyFile(
          join(FIGMA, 'emit-profile.dark.tokens.json'),
          join(modesDir, 'Dark.tokens.json')
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The folder is imported with the format named
        const report = await expectImportReport(modesDir, configPath, ['--from', 'figma'])

        // THEN: The file named for dark is the dark mode, the other light
        expect(report.source).toEqual(expect.objectContaining({ format: 'figma', forced: true }))
        expect(report.modes).toEqual(['light', 'dark'])

        // AND: The declared primary is a change in each mode, with its before
        expect(report.changes).toContainEqual({
          path: 'design.colors.primary',
          before: '#1d4ed8',
          after: '#171717',
        })
        expect(report.changes).toContainEqual({
          path: 'design.darkColors.primary',
          before: '#93c5fd',
          after: '#e5e5e5',
        })

        // AND: px came back as rem at a 16px base — 10px is 0.625rem
        expect(changeAt(report, 'design.radius.md')).toBe('0.625rem')
        expect(changeAt(report, 'design.spacing.4')).toBe('1rem')

        // AND: A single-string family is imported, and a duration is reported
        expect(changeAt(report, 'design.typeScale.families.sans.family')).toBe('Geist')
        expect(report.unmapped.some((entry) => entry.kind === 'token-type')).toBe(true)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-004: a Tokens Studio folder resolves its sets through its themes, importing enabled sets only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned Tokens Studio multi-file folder — `source` sets
      // holding a colour ramp, `enabled` theme sets aliasing it, an rgba()
      // around an alias, a colour modifier, a composition, sizing and shadows,
      // and two themes that share one id
      const folder = join(TOKENS_STUDIO, 'export-sample')
      decodeOrThrow(tokensStudioThemesSchema)(
        JSON.parse(await readFile(join(folder, '$themes.json'), 'utf-8'))
      )
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The folder is imported
        const report = await expectImportReport(folder, configPath)

        // THEN: Its themes identify it, and the theme named for dark is dark
        expect(report.source.format).toBe('tokens-studio')
        expect(report.modes).toEqual(['light', 'dark'])

        // AND: The enabled theme sets are imported, aliases resolved through
        // the source sets
        expect(changeAt(report, 'design.colors.theme-background')).toBe('#fafbfc')
        expect(changeAt(report, 'design.darkColors.theme-background')).toBe('#1b1f24')

        // AND: An alias inside an rgba() expression resolves to the colour at
        // half opacity
        expect(changeAt(report, 'design.colors.theme-background-subtle')).toMatch(
          /^(?:rgba\(250, ?251, ?252, ?0?\.5\)|#fafbfc80)$/
        )

        // AND: A `source` set is read for aliases and NEVER imported: the ramp
        // the themes alias does not become ten app colours
        expect(changedPaths(report).some((path) => path.includes('gray-100'))).toBe(false)

        // AND: The modifier, the composition, sizing and shadows are reported
        const kinds = new Set(report.unmapped.map((entry) => entry.kind))
        expect(kinds).toContain('modifier')
        expect(kinds).toContain('token-type')
        expect(report.unmapped.some((entry) => entry.token.includes('backgroundDark'))).toBe(true)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-005: a Tokens Studio single file resolves aliases across sets and writes the dark colours its dark set states',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned single-file shape — sets as top-level keys beside
      // $themes and $metadata, a light theme enabling two sets, and a dark
      // theme reading them as sources and enabling a `dark` set of its own,
      // which restates `gray` and `background` with their light values
      const source = join(TOKENS_STUDIO, 'import-contract', 'single-file.sample.json')
      decodeOrThrow(tokensStudioSingleFileSchema)(JSON.parse(await readFile(source, 'utf-8')))
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(source, configPath)

        // THEN: An alias chain across sets resolves — `gray` aliases `default`
        // in the same set, which aliases a colour of the foundations set
        expect(report.source.format).toBe('tokens-studio')
        expect(changeAt(report, 'design.colors.default')).toBe('#2b70e8')
        expect(changeAt(report, 'design.colors.gray')).toBe('#2b70e8')
        expect(changeAt(report, 'design.colors.background')).toBe('#e6efff')
        expect(changeAt(report, 'design.colors.neutral-50')).toBe('#2b70e8')

        // AND: The dark set's restatements are stated dark values, read by the
        // same rule as a DTCG dark file: `background` is a neutral role whose
        // dark the platform derives, so its stated value is written; `gray` is
        // an extension colour the app already paints with its light value in
        // dark, so it adds nothing; and the foundations colours, which reach
        // dark only as a source, are never dark decisions
        expect(changedPaths(report).filter((path) => path.startsWith('design.darkColors'))).toEqual(
          ['design.darkColors.background']
        )
        expect(changeAt(report, 'design.darkColors.background')).toBe('#e6efff')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-006: a Style Dictionary legacy token tree imports its colours',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned Style Dictionary source in the legacy value/type form
      const source = join(STYLE_DICTIONARY, 'export-sample-legacy', 'tokens.json')
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(source, configPath)

        // THEN: A value/type tree with no $themes is Style Dictionary, and
        // having no modes it is read as light only
        expect(report.source.format).toBe('style-dictionary')
        expect(report.modes).toEqual(['light'])

        // AND: The leading `colors` group is dropped and the path joined
        expect(changeAt(report, 'design.colors.font-base')).toBe('#111111')
        expect(changeAt(report, 'design.colors.font-secondary')).toBe('#333333')
        expect(changeAt(report, 'design.colors.font-inverse-base')).toBe('#ffffff')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-007: a Style Dictionary DTCG folder imports its colours and reports a group naming no design key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned folder-of-files source in the DTCG form, with a
      // group-level $type and px dimensions under a group called `dimensions`
      const folder = join(STYLE_DICTIONARY, 'export-sample-dtcg', 'tokens')
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The folder is imported as Style Dictionary
        const report = await expectImportReport(folder, configPath, ['--from', 'style-dictionary'])

        // THEN: Every file of the folder is read, and a group-level $type
        // types the tokens beneath it
        expect(report.source).toEqual(
          expect.objectContaining({ format: 'style-dictionary', forced: true })
        )
        expect(changeAt(report, 'design.colors.black')).toBe('#000000')
        expect(changeAt(report, 'design.colors.orange-500')).toBe('#ed8936')

        // AND: `dimensions` names neither radius nor spacing nor breakpoints,
        // so its tokens are reported, never guessed into one
        expect(
          report.unmapped.some(
            (entry) => entry.kind === 'group' && entry.token.startsWith('dimensions')
          )
        ).toBe(true)
        expect(changedPaths(report).some((path) => path.startsWith('design.spacing'))).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-008: a DTCG resolver imports light and dark, and a resolver whose source is missing is refused naming it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pinned resolver — a base set and a `mode` modifier whose
      // dark context adds a dark file with an alias
      const resolver = join(DTCG, 'import-contract', 'example.resolver.json')
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The resolver is imported
        const report = await expectImportReport(resolver, configPath)

        // THEN: The modifier with a dark context gives the two modes
        expect(report.source.format).toBe('dtcg')
        expect(report.modes).toEqual(['light', 'dark'])

        // AND: Each mode's primary is a change, the dark one an alias resolved
        // inside the dark context
        expect(report.changes).toContainEqual({
          path: 'design.colors.primary',
          before: '#1d4ed8',
          after: '#171717',
        })
        expect(report.changes).toContainEqual({
          path: 'design.darkColors.primary',
          before: '#93c5fd',
          after: '#fafafa',
        })
        expect(changeAt(report, 'design.radius.md')).toBe('0.625rem')

        // WHEN: A resolver in the specification's shape is imported whose
        // sources are files that do not sit beside it
        const dangling = join(DTCG, 'export-sample.resolver.json')
        const refused = await runImport([dangling, '--config', configPath])

        // THEN: It is refused naming the missing file, and nothing is written
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('foundation/colors.json')
        expect(JSON.parse(await readFile(configPath, 'utf-8'))).toEqual(TARGET_CONFIG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-009: CSS variables and a Tailwind theme block import colours, dark colours, radius, breakpoints and families',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A stylesheet with shadcn variables under :root and .dark, and a
      // Tailwind v4 theme block referring back to them
      const { dir, cleanup } = await scratch()

      try {
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(cssPath, configPath)

        // THEN: :root is light and .dark is dark
        expect(report.source.format).toBe('css')
        expect(report.modes).toEqual(['light', 'dark'])
        expect(changeAt(report, 'design.colors.primary')).toBe('#0f766e')
        expect(changeAt(report, 'design.colors.primary-foreground')).toBe('#f0fdfa')
        expect(changeAt(report, 'design.darkColors.primary')).toBe('#5eead4')

        // AND: The theme block maps by namespace: a var() to a variable of the
        // same file resolves, and agrees with :root
        expect(changeAt(report, 'design.colors.signal')).toBe('#d97706')
        expect(changeAt(report, 'design.radius.xl')).toBe('1rem')
        expect(changeAt(report, 'design.breakpoints.tablet')).toBe('768px')
        expect(changeAt(report, 'design.typeScale.families.display.family')).toBe('Fraunces')
        expect(changeAt(report, 'design.typeScale.families.display.fallback')).toBe(
          'Georgia, serif'
        )

        // AND: A var() to a variable the file never declares is reported as an
        // alias that does not resolve, never written as a reference
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ kind: 'alias', token: '--color-ring' })
        )
        expect(changedPaths(report)).not.toContain('design.colors.ring')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-010: a dry run writes nothing and prints the design diff and the unmapped report',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config file and a Claude Design export
      const source = join(CLAUDE_DESIGN, 'export-sample.tokens.json')
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)
        const bytesBefore = await readFile(configPath)
        const mtimeBefore = (await stat(configPath)).mtimeMs

        // WHEN: It is imported with no flag, and then with --dry-run
        const implicit = await runImport([source, '--config', configPath])
        const explicit = await runImport([source, '--config', configPath, '--dry-run'])

        // THEN: Both succeed and print the same human-readable report
        expect(implicit.exitCode, implicit.stderr).toBe(0)
        expect(explicit.exitCode, explicit.stderr).toBe(0)
        expect(explicit.stdout).toBe(implicit.stdout)

        // AND: It names each change by its design path and each left-out token
        expect(implicit.stdout).toContain('design.colors.surface')
        expect(implicit.stdout).toContain('#f4f5f7')
        expect(implicit.stdout).toMatch(/unmapped/i)
        expect(implicit.stdout).toContain('high-contrast')
        expect(implicit.stdout).toMatch(/nothing (?:was )?written/i)

        // AND: The config file is untouched, byte for byte
        expect((await readFile(configPath)).equals(bytesBefore)).toBe(true)
        expect((await stat(configPath)).mtimeMs).toBe(mtimeBefore)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-011: colour roles, radius, spacing, breakpoints and families round-trip losslessly through the DTCG export',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring every lossless key — one radius in px, one
      // in rem — exported as a bundle, whose resolver chooses light or dark
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG)
        const bundleDir = await expectBundleExport(configPath, dir)

        // WHEN: The bundle's own resolver is imported back into the same config
        const report = await expectImportReport(
          join(bundleDir, 'tokens', 'sovrium.resolver.json'),
          configPath
        )

        // THEN: Nothing changes. Not the declared colours, not the inherited
        // shadcn defaults the export also carries, not `12px` exported and
        // read back as `0.75rem`, and not a breakpoint the export spells in rem
        expect(report.source.format).toBe('dtcg')
        expect(report.modes).toEqual(['light', 'dark'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-012: text styles on the type-scale ladder are imported and every other text style is reported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DTCG document with three typography tokens, two named for a
      // ladder rung and one named for nothing on the ladder
      const { dir, cleanup } = await scratch()

      try {
        const tokensPath = join(dir, 'type.tokens.json')
        const style = (rem: number, weight: number) => ({
          $type: 'typography',
          $value: {
            fontFamily: ['Inter', 'sans-serif'],
            fontSize: { value: rem, unit: 'rem' },
            fontWeight: weight,
            lineHeight: 1.25,
            letterSpacing: { value: 0, unit: 'px' },
          },
        })
        await writeFile(
          tokensPath,
          JSON.stringify({
            typography: {
              h1: style(2.25, 700),
              caption: style(0.75, 500),
              'hero-xl': style(4.5, 800),
            },
          }),
          'utf-8'
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(tokensPath, configPath)

        // THEN: The rungs it names become those rungs of the ladder
        expect(changeAt(report, 'design.typeScale.steps.h1.size')).toBe('2.25rem')
        expect(changeAt(report, 'design.typeScale.steps.caption.size')).toBe('0.75rem')

        // AND: The style naming no rung is reported, never invented into the
        // nearest rung by size
        expect(
          report.unmapped.some(
            (entry) => entry.kind === 'text-style' && entry.token.includes('hero-xl')
          )
        ).toBe(true)
        expect(changedPaths(report).some((path) => path.includes('hero'))).toBe(false)
        expect(
          changedPaths(report).some((path) => path.startsWith('design.typeScale.steps.display'))
        ).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-013: an input that is not a token file is refused, naming the accepted formats',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config, a real token file, and a package manifest
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')
        const notTokens = join(dir, 'package.json')
        await writeFile(
          notTokens,
          JSON.stringify({
            name: 'harbour-ops',
            version: '1.4.0',
            scripts: { start: 'sovrium start' },
          }),
          'utf-8'
        )

        // AND: A positive control — the command exists and accepts a token file
        expect((await runImport([cssPath, '--config', configPath])).exitCode).toBe(0)

        // WHEN: The package manifest is given as the source
        const result = await runImport([notTokens, '--config', configPath])

        // THEN: It is refused, naming every format the import reads. Read as
        // "no tokens" it would exit 0 with an empty diff, which says the design
        // is already in sync.
        expect(result.exitCode).toBe(1)
        for (const format of ACCEPTED_FORMATS) {
          expect(result.stderr).toContain(format)
        }

        // AND: The app config itself is not a token file either
        const ownConfig = await runImport([configPath, '--config', configPath])
        expect(ownConfig.exitCode).toBe(1)
        expect(JSON.parse(await readFile(configPath, 'utf-8'))).toEqual(TARGET_CONFIG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-014: an input matching two formats is refused naming both, and the from flag settles it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A JSON file that is both a Claude Design token list and a
      // Tokens Studio file, since it carries a `color.tokens` list AND themes
      const { dir, cleanup } = await scratch()

      try {
        const ambiguous = join(dir, 'tokens.json')
        await writeFile(
          ambiguous,
          JSON.stringify({
            color: {
              themes: [{ id: 'light', name: 'Light' }],
              tokens: [{ name: 'primary', value: '#0f766e', usage: 'Call to action fill.' }],
            },
            $themes: [{ id: 'light', name: 'Light', selectedTokenSets: { color: 'enabled' } }],
            $metadata: { tokenSetOrder: ['color'] },
          }),
          'utf-8'
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported with no format named
        const refused = await runImport([ambiguous, '--config', configPath])

        // THEN: It is refused naming both candidates and the flag that settles
        // it — a hidden precedence would import a different design silently
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('claude-design')
        expect(refused.stderr).toContain('tokens-studio')
        expect(refused.stderr).toContain('--from')

        // WHEN: The format is named
        const report = await expectImportReport(ambiguous, configPath, ['--from', 'claude-design'])

        // THEN: It is read as that format, and the report says it was forced
        expect(report.source).toEqual(
          expect.objectContaining({ format: 'claude-design', forced: true })
        )
        expect(changeAt(report, 'design.colors.primary')).toBe('#0f766e')

        // AND: A format the import does not read is refused, naming those it does
        const unknown = await runImport([ambiguous, '--config', configPath, '--from', 'sketch'])
        expect(unknown.exitCode).toBe(1)
        for (const format of ACCEPTED_FORMATS) {
          expect(unknown.stderr).toContain(format)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-015: writing into a YAML or JSON config patches only design, passes validation, and changes nothing the second time',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A YAML config with a comment and a JSON config, and a stylesheet
      const { dir, cleanup } = await scratch()

      try {
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')
        const yamlPath = join(dir, 'app.yaml')
        await writeFile(
          yamlPath,
          [
            '# Harbour ops: the departures board',
            'name: harbour-ops',
            'design:',
            '  colors:',
            "    primary: '#1d4ed8'",
            '  darkColors:',
            "    primary: '#93c5fd'",
            '',
          ].join('\n'),
          'utf-8'
        )
        const jsonPath = await writeJsonConfig(dir, TARGET_CONFIG)

        for (const configPath of [yamlPath, jsonPath]) {
          // WHEN: The stylesheet is written into the config
          const first = await runImport([cssPath, '--config', configPath, '--write'])
          expect(first.exitCode, first.stderr).toBe(0)
          const afterFirst = await readFile(configPath, 'utf-8')

          // THEN: The config validates, and the app now paints the imported colour
          const validated = await captureCliCommand('validate', [configPath])
          expect(validated.exitCode, validated.stderr).toBe(0)
          const exported = await captureCliCommand('design-system', [
            configPath,
            '--format',
            'json',
          ])
          expect(exported.exitCode, exported.stderr).toBe(0)
          const document = JSON.parse(exported.stdout) as {
            color: Record<string, { $value: { hex?: string } }>
          }
          expect(document.color['primary']?.$value.hex?.toLowerCase()).toBe('#0f766e')
          expect(document.color['signal']?.$value.hex?.toLowerCase()).toBe('#d97706')

          // AND: Only `design` moved: the name and the comment survive
          expect(afterFirst).toContain('harbour-ops')
          if (configPath === yamlPath) {
            expect(afterFirst).toContain('# Harbour ops: the departures board')
          }

          // WHEN: The same input is written a second time
          const second = await expectImportReport(cssPath, configPath, ['--write'])

          // THEN: There is nothing to change, and the file is byte-identical
          expect(second.changes).toEqual([])
          expect(await readFile(configPath, 'utf-8')).toBe(afterFirst)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-016: writing for a TypeScript config leaves it untouched and writes a sidecar design file plus a printed import line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A TypeScript config with an inline design, and a stylesheet
      const { dir, cleanup } = await scratch()

      try {
        const tsPath = join(dir, 'app.ts')
        const tsSource = [
          'export default {',
          "  name: 'harbour-ops',",
          "  design: { colors: { primary: '#1d4ed8', signal: '#d97706' } },",
          '}',
          '',
        ].join('\n')
        await writeFile(tsPath, tsSource, 'utf-8')
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')

        // WHEN: The stylesheet is written for the TypeScript config
        const result = await runImport([cssPath, '--config', tsPath, '--write'])

        // THEN: The TypeScript file is not edited, byte for byte — a program
        // is the operator's to change, never a converter's
        expect(result.exitCode, result.stderr).toBe(0)
        expect(await readFile(tsPath, 'utf-8')).toBe(tsSource)

        // AND: A sidecar design.json beside it holds the WHOLE resulting
        // design — the config's own design merged with the import — so
        // swapping the inline block for the sidecar loses nothing
        const sidecar = JSON.parse(await readFile(join(dir, 'design.json'), 'utf-8')) as {
          colors: Record<string, string>
        }
        expect(sidecar.colors['primary']).toBe('#0f766e')
        expect(sidecar.colors['signal']).toBe('#d97706')

        // AND: What to paste is printed: a TypeScript import of the sidecar,
        // which the runtime reads natively, and the property that replaces the
        // inline block. Not a `$ref` include — that resolves in a YAML or JSON
        // config only, and a TypeScript config refuses it.
        const lines = result.stdout.split('\n').map((line) => line.trim())
        expect(lines).toContain("import design from './design.json'")
        expect(lines).toContain('design,')
        expect(result.stdout).not.toContain('$ref')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-017: the printed import line makes the TypeScript config read the sidecar design',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A TypeScript config whose design was written to a sidecar
      const { dir, cleanup } = await scratch()

      try {
        const tsPath = join(dir, 'app.ts')
        const inlineDesign = "  design: { colors: { primary: '#1d4ed8', signal: '#d97706' } },"
        await writeFile(
          tsPath,
          ['export default {', "  name: 'harbour-ops',", inlineDesign, '}', ''].join('\n'),
          'utf-8'
        )
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')
        const report = await expectImportReport(cssPath, tsPath, ['--write'])
        expect(report.written?.sidecar).toMatch(/design\.json$/)
        const importLine = report.written?.importLine ?? ''
        const propertyLine = report.written?.propertyLine ?? ''
        expect(importLine).toBe("import design from './design.json'")
        expect(propertyLine).toBe('design,')

        // WHEN: The operator pastes the printed lines — the import at the top,
        // the property in place of the inline design
        const source = await readFile(tsPath, 'utf-8')
        await writeFile(
          tsPath,
          `${importLine}\n\n${source.replace(inlineDesign, `  ${propertyLine}`)}`,
          'utf-8'
        )

        // THEN: The config validates, and the app paints the imported colour
        // while keeping the colour only the inline design declared
        const validated = await captureCliCommand('validate', [tsPath])
        expect(validated.exitCode, validated.stderr).toBe(0)
        const exported = await captureCliCommand('design-system', [tsPath, '--format', 'json'])
        expect(exported.exitCode, exported.stderr).toBe(0)
        const document = JSON.parse(exported.stdout) as {
          color: Record<string, { $value: { hex?: string } }>
        }
        expect(document.color['primary']?.$value.hex?.toLowerCase()).toBe('#0f766e')
        expect(document.color['signal']?.$value.hex?.toLowerCase()).toBe('#d97706')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-018: components are never imported, and the report counts the ones it found',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Claude Design project folder holding its tokens and two
      // component cards
      const { dir, cleanup } = await scratch()

      try {
        const projectDir = join(dir, 'project')
        await mkdir(join(projectDir, 'components', 'Button'), { recursive: true })
        await mkdir(join(projectDir, 'components', 'Card'), { recursive: true })
        await copyFile(
          join(CLAUDE_DESIGN, 'export-sample.tokens.json'),
          join(projectDir, 'tokens.json')
        )
        await writeFile(
          join(projectDir, 'components', 'Button', 'README.md'),
          '# Button\n\nThe primary action of a view. One per view.\n',
          'utf-8'
        )
        await writeFile(
          join(projectDir, 'components', 'Button', 'preview.html'),
          '<!-- @dsCard group="Actions" height=120 -->\n<div id="root"></div>\n',
          'utf-8'
        )
        await writeFile(
          join(projectDir, 'components', 'Card', 'README.md'),
          '# Card\n\nA raised surface grouping one subject.\n',
          'utf-8'
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The project folder is imported
        const report = await expectImportReport(projectDir, configPath)
        const text = await runImport([projectDir, '--config', configPath])

        // THEN: Its tokens are read, its two components are counted, and none
        // is imported — the kit is an export, the import reads tokens only
        expect(report.source.format).toBe('claude-design')
        expect(report.components).toEqual({ imported: false, found: 2 })
        expect(changeAt(report, 'design.colors.surface')).toBe('#f4f5f7')
        expect(changedPaths(report).some((path) => path.startsWith('design.components'))).toBe(
          false
        )

        // AND: The human-readable report says so
        expect(text.exitCode, text.stderr).toBe(0)
        expect(text.stdout).toMatch(/2 components?/i)
        expect(text.stdout).toMatch(/not imported/i)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-019: a Claude Design round trip through the bundle adapter reports no change on the lossless keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bundle of a config declaring every lossless key
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG)
        const bundleDir = await expectBundleExport(configPath, dir)

        // WHEN: Its Claude Design tokens are imported back into the same config
        const report = await expectImportReport(
          join(bundleDir, 'adapters', 'claude-design', 'project', 'tokens.json'),
          configPath
        )

        // THEN: Detected as Claude Design, both modes read, and nothing changes
        expect(report.source.format).toBe('claude-design')
        expect(report.modes).toEqual(['light', 'dark'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-020: a Figma round trip through the bundle adapter reports no change on the lossless keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bundle of a config declaring every lossless key
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG)
        const bundleDir = await expectBundleExport(configPath, dir)

        // WHEN: Its Figma folder — two px-only mode files — is imported back
        const report = await expectImportReport(join(bundleDir, 'adapters', 'figma'), configPath, [
          '--from',
          'figma',
        ])

        // THEN: Nothing changes. Every length went out in px and came back in
        // rem, which compares equal at a 16px base.
        expect(report.modes).toEqual(['light', 'dark'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-021: a Tokens Studio round trip through the bundle adapter reports no change on the lossless keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bundle of a config declaring every lossless key
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG)
        const bundleDir = await expectBundleExport(configPath, dir)

        // WHEN: Its Tokens Studio file is imported back — the same file Penpot
        // reads, so this is the Penpot round trip too
        const report = await expectImportReport(
          join(bundleDir, 'adapters', 'tokens-studio', 'tokens.json'),
          configPath
        )

        // THEN: Detected as Tokens Studio, both themes read, nothing changes
        expect(report.source.format).toBe('tokens-studio')
        expect(report.modes).toEqual(['light', 'dark'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-022: a Style Dictionary round trip through the bundle adapter reports no change on the lossless keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bundle of a config declaring every lossless key
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG)
        const bundleDir = await expectBundleExport(configPath, dir)

        // WHEN: The source the Style Dictionary config builds from is imported
        // back as Style Dictionary
        const sdConfigPath = join(bundleDir, 'adapters', 'style-dictionary', 'config.json')
        const sdConfig = decodeOrThrow(styleDictionaryConfigSchema)(
          JSON.parse(await readFile(sdConfigPath, 'utf-8'))
        )
        const source = resolve(dirname(sdConfigPath), sdConfig.source[0] ?? '')
        const report = await expectImportReport(source, configPath, ['--from', 'style-dictionary'])

        // THEN: Nothing changes. Style Dictionary has no modes, so only light
        // is read — and an import never removes the dark colours it did not read.
        expect(report.modes).toEqual(['light'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-023: a config that fails validation is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config still using the removed `theme` key, a valid config,
      // and a stylesheet
      const { dir, cleanup } = await scratch()

      try {
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')
        const invalidPath = await writeJsonConfig(
          dir,
          { name: 'harbour-ops', theme: { colors: { primary: '#1d4ed8' } } },
          'invalid.json'
        )
        const invalidBytes = await readFile(invalidPath)
        const validPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // AND: A positive control — a write into a valid config succeeds
        expect((await runImport([cssPath, '--config', validPath, '--write'])).exitCode).toBe(0)

        // WHEN: The same write targets the invalid config
        const result = await runImport([cssPath, '--config', invalidPath, '--write'])

        // THEN: It is refused with the decoder's own message, the verdict
        // `sovrium validate` gives, and the file is left as it was
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`theme` has been removed')
        expect((await readFile(invalidPath)).equals(invalidBytes)).toBe(true)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-024: a URL is refused as a source, the import reads a local path only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config and a local stylesheet
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')

        // AND: A positive control — the same command accepts the local path
        expect((await runImport([cssPath, '--config', configPath])).exitCode).toBe(0)

        // WHEN: A URL is given as the source
        const result = await runImport([
          'https://tokens.example.com/harbour/tokens.json',
          '--config',
          configPath,
        ])

        // THEN: It is refused without fetching anything: the import calls no
        // network, and a remote file changing between two runs would break the
        // idempotence a write promises
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/local (?:file|path)/i)
        expect(JSON.parse(await readFile(configPath, 'utf-8'))).toEqual(TARGET_CONFIG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-025: a full-mode source writes an explicit dark value equal to its light one when the app paints something else in dark',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Claude Design tokens file, which states every token in every
      // theme, keeping its ground and its primary the same in light and dark —
      // an app that stays light-on-light — and an extension colour that does
      // the same
      const { dir, cleanup } = await scratch()

      try {
        const sourcePath = join(dir, 'harbour.tokens.json')
        await writeFile(
          sourcePath,
          JSON.stringify({
            name: 'Harbour',
            version: 1,
            color: {
              themes: [
                { id: 'light', name: 'Light' },
                { id: 'dark', name: 'Dark' },
              ],
              tokens: [
                { name: 'background', value: { light: '#fbfaf7', dark: '#fbfaf7' } },
                { name: 'primary', value: { light: '#0f766e', dark: '#0f766e' } },
                { name: 'signal', value: { light: '#d97706', dark: '#d97706' } },
              ],
            },
          }),
          'utf-8'
        )
        // AND: An app whose dark primary is declared, and whose dark ground is
        // the platform's dark default
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(sourcePath, configPath)

        // THEN: The light values are changes, as before
        expect(report.source.format).toBe('claude-design')
        expect(changeAt(report, 'design.colors.background')).toBe('#fbfaf7')
        expect(changeAt(report, 'design.colors.primary')).toBe('#0f766e')

        // AND: The dark ground the source states is written, although it equals
        // the light one: the app would otherwise keep painting its dark default
        expect(report.changes).toContainEqual({
          path: 'design.darkColors.background',
          after: '#fbfaf7',
        })

        // AND: The declared dark primary is replaced by the stated one, with its before
        expect(report.changes).toContainEqual({
          path: 'design.darkColors.primary',
          before: '#93c5fd',
          after: '#0f766e',
        })

        // AND: An extension colour already keeps its light value in dark, so a
        // dark value equal to it changes nothing and is not written
        expect(changedPaths(report)).not.toContain('design.darkColors.signal')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-026: a layered source writes only the dark tokens its dark layer states, an explicit restatement included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DTCG folder whose dark file is layered over its base: it
      // restates the ground with its light value, gives the primary a dark
      // value, and says nothing of the border, which reaches the dark mode
      // only by inheritance from the base
      const { dir, cleanup } = await scratch()

      try {
        const folder = join(dir, 'tokens')
        await mkdir(folder)
        await writeFile(
          join(folder, 'base.tokens.json'),
          JSON.stringify({
            color: {
              $type: 'color',
              background: { $value: '#fbfaf7' },
              primary: { $value: '#0f766e' },
              border: { $value: '#d4d4d8' },
            },
          }),
          'utf-8'
        )
        await writeFile(
          join(folder, 'dark.tokens.json'),
          JSON.stringify({
            color: {
              $type: 'color',
              background: { $value: '#fbfaf7' },
              primary: { $value: '#5eead4' },
            },
          }),
          'utf-8'
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The folder is imported as DTCG
        const report = await expectImportReport(folder, configPath, ['--from', 'dtcg'])

        // THEN: The base is the light mode
        expect(report.modes).toEqual(['light', 'dark'])
        expect(changeAt(report, 'design.colors.border')).toBe('#d4d4d8')

        // AND: The dark layer's own primary is written
        expect(report.changes).toContainEqual({
          path: 'design.darkColors.primary',
          before: '#93c5fd',
          after: '#5eead4',
        })

        // AND: The ground the dark layer restates is written too: it is stated,
        // and the app paints its dark default there
        expect(changeAt(report, 'design.darkColors.background')).toBe('#fbfaf7')

        // AND: The border the dark layer never states is not written, although
        // the merged dark tree carries its light value and the app paints a
        // different dark border: an inherited value is not a dark decision
        expect(changedPaths(report)).not.toContain('design.darkColors.border')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-027: a radius or spacing length of 1000px or more is written in px, a shorter one in rem',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Claude Design file with a pill radius, one exactly at the
      // threshold, and one just below it
      const { dir, cleanup } = await scratch()

      try {
        const sourcePath = join(dir, 'harbour.tokens.json')
        await writeFile(
          sourcePath,
          JSON.stringify({
            name: 'Harbour',
            version: 1,
            color: {
              themes: [{ id: 'light', name: 'Light' }],
              tokens: [{ name: 'signal', value: { light: '#d97706' } }],
            },
            radius: {
              tokens: [
                { name: 'radius-pill', value: '9999px' },
                { name: 'radius-capsule', value: '1000px' },
                { name: 'radius-wide', value: '999px' },
              ],
            },
          }),
          'utf-8'
        )
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(sourcePath, configPath)

        // THEN: The pill keeps the px an author reads as "fully round", rather
        // than becoming 624.9375rem
        expect(changeAt(report, 'design.radius.pill')).toBe('9999px')

        // AND: 1000px is the threshold, and is kept in px too
        expect(changeAt(report, 'design.radius.capsule')).toBe('1000px')

        // AND: Below it, a length is still written in rem at a 16px base
        expect(changeAt(report, 'design.radius.wide')).toBe('62.4375rem')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-029: a YAML or JSON config the import writes keeps the permission bits it had',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A YAML config only its owner may read (0600) and a JSON config
      // its group may also read (0640), and a CSS file that changes the primary
      const { dir, cleanup } = await scratch()

      try {
        const yamlPath = join(dir, 'app.yaml')
        await writeFile(
          yamlPath,
          ['name: harbour-ops', 'design:', '  colors:', "    primary: '#1d4ed8'", ''].join('\n'),
          'utf-8'
        )
        await chmod(yamlPath, 0o600)
        const jsonPath = await writeJsonConfig(dir, TARGET_CONFIG)
        await chmod(jsonPath, 0o640)
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')

        // WHEN: Each is imported into with --write
        const yamlReport = await expectImportReport(cssPath, yamlPath, ['--write'])
        const jsonReport = await expectImportReport(cssPath, jsonPath, ['--write'])

        // THEN: Both were rewritten with the imported primary...
        expect(yamlReport.written?.config).toMatch(/app\.yaml$/)
        expect(jsonReport.written?.config).toMatch(/app\.json$/)
        expect(await readFile(yamlPath, 'utf-8')).toContain('#0f766e')
        expect(await readFile(jsonPath, 'utf-8')).toContain('#0f766e')

        // AND: ...and each keeps the mode it had, not the default of a new file
        expect(modeOf(await stat(yamlPath))).toBe(0o600)
        expect(modeOf(await stat(jsonPath))).toBe(0o640)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-030: the sidecar design a TypeScript config reads keeps its permission bits when an import rewrites it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A TypeScript config reading the sidecar design an import already
      // wrote, which the operator then restricted to its owner (0600)
      const { dir, cleanup } = await scratch()

      try {
        const tsPath = join(dir, 'app.ts')
        await writeFile(tsPath, "export default { name: 'harbour-ops' }\n", 'utf-8')
        const firstCss = join(dir, 'brand.css')
        await writeFile(firstCss, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')
        const first = await expectImportReport(firstCss, tsPath, ['--write'])
        const sidecar = first.written?.sidecar ?? ''
        expect(sidecar).toMatch(/design\.json$/)
        await writeFile(
          tsPath,
          `${first.written?.importLine ?? ''}\n\nexport default { name: 'harbour-ops', ${first.written?.propertyLine ?? ''} }\n`,
          'utf-8'
        )
        await chmod(sidecar, 0o600)
        const program = await readFile(tsPath, 'utf-8')

        // WHEN: A second import, which changes the primary again, writes it
        const secondCss = join(dir, 'brand-2.css')
        await writeFile(secondCss, ':root {\n  --primary: #b45309;\n}\n', 'utf-8')
        const second = await expectImportReport(secondCss, tsPath, ['--write'])

        // THEN: The sidecar holds the new primary and keeps its 0600
        expect(second.written?.sidecar).toBe(sidecar)
        expect(await readFile(sidecar, 'utf-8')).toContain('#b45309')
        expect(modeOf(await stat(sidecar))).toBe(0o600)

        // AND: The TypeScript config itself is untouched
        expect(await readFile(tsPath, 'utf-8')).toBe(program)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-031: a DESIGN.md imports its colours, and the dark values its sidecar states',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DESIGN.md declaring four colours — one in oklch, one hex in
      // upper case — and its sidecar beside it, giving two of them a dark value
      // and naming a colour the front matter never declares
      const { dir, cleanup } = await scratch()

      try {
        const designPath = await writeDesignRecord(dir, HARBOUR_DESIGN_MD, HARBOUR_SIDECAR)
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The DESIGN.md is imported, its format left to detection
        const report = await expectImportReport(designPath, configPath)

        // THEN: It is read as a DESIGN.md, light from the front matter and dark
        // from the sidecar
        expect(report.source.format).toBe('design-md')
        expect(report.modes).toEqual(['light', 'dark'])

        // AND: Each colour lands under its own name, a hex lower-cased and an
        // oklch() as the file wrote it; the primary the app declares is a change
        expect(report.changes).toContainEqual({
          path: 'design.colors.primary',
          before: '#1d4ed8',
          after: '#0f766e',
        })
        expect(changeAt(report, 'design.colors.primary-foreground')).toBe('#f0fdfa')
        expect(changeAt(report, 'design.colors.signal')).toBe('oklch(0.769 0.188 70.08)')
        expect(changeAt(report, 'design.colors.background')).toBe('#fbfaf7')

        // AND: Only the colours the sidecar gives a dark value get one
        expect(changeAt(report, 'design.darkColors.primary')).toBe('#5eead4')
        expect(changeAt(report, 'design.darkColors.background')).toBe('#0b1220')
        expect(changedPaths(report)).not.toContain('design.darkColors.signal')
        expect(changedPaths(report)).not.toContain('design.darkColors.primary-foreground')

        // AND: The sidecar's colour the front matter lacks is reported, never written
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ kind: 'group', token: 'extensions.colorMeta.harbour-fog' })
        )
        expect(changedPaths(report).some((path) => path.endsWith('harbour-fog'))).toBe(false)

        // WHEN: The same DESIGN.md is imported from a folder with no sidecar
        const alone = join(dir, 'alone')
        await mkdir(alone)
        await copyFile(designPath, join(alone, 'DESIGN.md'))
        const lightOnly = await expectImportReport(join(alone, 'DESIGN.md'), configPath)

        // THEN: Only light is read: the colours still land, and no dark one is written
        expect(lightOnly.source.format).toBe('design-md')
        expect(lightOnly.modes).toEqual(['light'])
        expect(changeAt(lightOnly, 'design.colors.primary')).toBe('#0f766e')
        expect(changedPaths(lightOnly).some((path) => path.startsWith('design.darkColors'))).toBe(
          false
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-032: a DESIGN.md imports its rounded and spacing scales as radius and spacing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DESIGN.md whose `rounded` scale holds a rem corner, a px
      // corner and a pill, and whose `spacing` scale holds two px gaps
      const { dir, cleanup } = await scratch()

      try {
        const designPath = await writeDesignRecord(dir, HARBOUR_DESIGN_MD)
        const configPath = await writeJsonConfig(dir, {
          ...TARGET_CONFIG,
          design: { ...TARGET_CONFIG.design, radius: { card: '0.75rem' } },
        })

        // WHEN: It is imported
        const report = await expectImportReport(designPath, configPath)

        // THEN: `rounded` lands in radius under the same keys, in rem at a 16px
        // base, the declared card corner being a change
        expect(report.changes).toContainEqual({
          path: 'design.radius.card',
          before: '0.75rem',
          after: '0.875rem',
        })
        expect(changeAt(report, 'design.radius.control')).toBe('0.375rem')

        // AND: A pill stays in px, as a pill is written
        expect(changeAt(report, 'design.radius.pill')).toBe('9999px')

        // AND: `spacing` lands in spacing, in rem
        expect(changeAt(report, 'design.spacing.gutter')).toBe('1.25rem')
        expect(changeAt(report, 'design.spacing.section')).toBe('4.5rem')

        // AND: Nothing from either scale is reported as left out
        expect(
          report.unmapped.some(
            (entry) => entry.token.startsWith('rounded') || entry.token.startsWith('spacing')
          )
        ).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-033: a DESIGN.md imports its type roles onto the ladder rungs they name, and its families as faces',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DESIGN.md naming its type roles display, headline, title, body
      // and label, set in Fraunces and Inter, plus a `control` role the ladder
      // has no rung for
      const { dir, cleanup } = await scratch()

      try {
        const designPath = await writeDesignRecord(dir, HARBOUR_DESIGN_MD)
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: It is imported
        const report = await expectImportReport(designPath, configPath)

        // THEN: Each role lands on the rung it names: display, then headline as
        // h1, title as h2, body, and label as caption, with its size, weight,
        // line height and tracking
        expect(changeAt(report, 'design.typeScale.steps.display.size')).toBe('3rem')
        expect(changeAt(report, 'design.typeScale.steps.display.weight')).toBe('700')
        expect(changeAt(report, 'design.typeScale.steps.display.lineHeight')).toBe('1.1')
        expect(changeAt(report, 'design.typeScale.steps.display.letterSpacing')).toBe('-0.02em')
        expect(changeAt(report, 'design.typeScale.steps.h1.size')).toBe('2rem')
        expect(changeAt(report, 'design.typeScale.steps.h2.size')).toBe('1.5rem')
        expect(changeAt(report, 'design.typeScale.steps.body.size')).toBe('1rem')
        expect(changeAt(report, 'design.typeScale.steps.caption.size')).toBe('0.75rem')
        expect(changeAt(report, 'design.typeScale.steps.caption.letterSpacing')).toBe('0.02em')

        // AND: No rung is invented for a role the ladder does not name
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ kind: 'text-style', token: 'typography.control' })
        )
        expect(
          changedPaths(report).some((path) =>
            /^design\.typeScale\.steps\.(?:headline|title|label|control)\./.test(path)
          )
        ).toBe(false)

        // AND: The body role's family is the body face, the display role's the
        // title face, each split into family and fallback
        expect(changeAt(report, 'design.typeScale.families.body.family')).toBe('Inter')
        expect(changeAt(report, 'design.typeScale.families.body.fallback')).toBe(
          'system-ui, sans-serif'
        )
        expect(changeAt(report, 'design.typeScale.families.title.family')).toBe('Fraunces')
        expect(changeAt(report, 'design.typeScale.families.title.fallback')).toBe('Georgia, serif')

        // GIVEN: A second DESIGN.md set in the face the app already inherits,
        // with a role named for a rung itself (h3) and two roles reaching the
        // caption rung: `caption` by name and `label` through the mapping
        const ownRungs = join(dir, 'own-rungs')
        await mkdir(ownRungs)
        const geist = '"\'Geist Variable\', sans-serif"'
        const role = (size: string, weight: number) =>
          `    fontFamily: ${geist}\n    fontSize: '${size}'\n    fontWeight: ${weight}\n` +
          `    lineHeight: 1.4\n    letterSpacing: '0em'\n`
        const secondPath = await writeDesignRecord(
          ownRungs,
          '---\nname: Harbour Ops\ntypography:\n' +
            `  display:\n${role('2.5rem', 600)}` +
            `  body:\n${role('0.875rem', 400)}` +
            `  h3:\n${role('1.125rem', 600)}` +
            `  label:\n${role('0.75rem', 500)}` +
            `  caption:\n${role('0.6875rem', 500)}` +
            '---\n\n# Design System: Harbour Ops\n'
        )

        // WHEN: It is imported
        const second = await expectImportReport(secondPath, configPath)

        // THEN: The role named h3 lands on h3, and the role named caption wins
        // the caption rung over label, which is reported
        expect(changeAt(second, 'design.typeScale.steps.h3.size')).toBe('1.125rem')
        expect(changeAt(second, 'design.typeScale.steps.caption.size')).toBe('0.6875rem')
        expect(second.unmapped).toContainEqual(
          expect.objectContaining({ kind: 'text-style', token: 'typography.label' })
        )

        // AND: A family the app already paints through one of its faces
        // changes no face
        expect(
          changedPaths(second).some((path) => path.startsWith('design.typeScale.families'))
        ).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-IMPORT-034: a DESIGN.md is detected by its front matter, and its components and metadata are reported, never imported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A DESIGN.md carrying two components, its name and description,
      // and a `motion` key the format does not define; a README whose front
      // matter holds no token group; and a stylesheet
      const { dir, cleanup } = await scratch()

      try {
        const designPath = await writeDesignRecord(dir, HARBOUR_DESIGN_MD)
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)
        const readmePath = join(dir, 'README.md')
        await writeFile(
          readmePath,
          '---\nname: Harbour Ops\ndescription: Berth planning for the north quay.\n---\n\n' +
            '# Harbour Ops\n\nRun `sovrium start` to plan the week.\n',
          'utf-8'
        )
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')

        // WHEN: The DESIGN.md is imported without --from
        const report = await expectImportReport(designPath, configPath)

        // THEN: Its front matter names the format
        expect(report.source.format).toBe('design-md')
        expect(report.source.forced).toBe(false)

        // AND: Each component, the name, the description and the undefined key
        // are reported, and nothing reaches design.components
        for (const token of [
          'components.button-primary',
          'components.card',
          'name',
          'description',
          'motion',
        ]) {
          expect(report.unmapped).toContainEqual(expect.objectContaining({ kind: 'group', token }))
        }
        expect(changedPaths(report).some((path) => path.startsWith('design.components'))).toBe(
          false
        )

        // AND: --from design-md reads the same file the same way
        const forced = await expectImportReport(designPath, configPath, ['--from', 'design-md'])
        expect(forced.source.forced).toBe(true)
        expect(forced.changes).toEqual(report.changes)

        // WHEN: The README, whose front matter holds no token group, is the source
        const readme = await runImport([readmePath, '--config', configPath])

        // THEN: It is refused as no token file, naming every format, DESIGN.md included
        expect(readme.exitCode).toBe(1)
        for (const format of ACCEPTED_FORMATS) {
          expect(readme.stderr).toContain(format)
        }

        // AND: --from design-md does not make a stylesheet a DESIGN.md
        const notDesignMd = await runImport([
          cssPath,
          '--config',
          configPath,
          '--from',
          'design-md',
        ])
        expect(notDesignMd.exitCode).toBe(1)
        expect(JSON.parse(await readFile(configPath, 'utf-8'))).toEqual(TARGET_CONFIG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-IMPORT-035: the DESIGN.md the app's own export writes reads back with no change",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring every key a DESIGN.md carries — colours and
      // their dark values, radius, spacing, families and five rungs of the
      // ladder — exported as a DESIGN.md with its sidecar
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, {
          ...ROUND_TRIP_CONFIG,
          design: {
            ...ROUND_TRIP_CONFIG.design,
            typeScale: {
              ...ROUND_TRIP_CONFIG.design.typeScale,
              steps: {
                display: { size: '3rem', lineHeight: 1.1, weight: 700, letterSpacing: '-0.02em' },
                h1: { size: '2rem', lineHeight: 1.2, weight: 600 },
                h2: { size: '1.5rem', lineHeight: 1.3, weight: 600 },
                body: { size: '1rem', lineHeight: 1.5, weight: 400 },
                caption: { size: '0.75rem', lineHeight: 1.4, weight: 500 },
              },
            },
          },
        })
        const designPath = join(dir, 'export', 'DESIGN.md')
        const exported = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'design-md',
          '--output',
          designPath,
        ])
        expect(exported.exitCode, exported.stderr).toBe(0)

        // WHEN: That DESIGN.md is imported back into the same config
        const report = await expectImportReport(designPath, configPath)

        // THEN: It reads as a DESIGN.md with both modes, and nothing changes
        expect(report.source.format).toBe('design-md')
        expect(report.modes).toEqual(['light', 'dark'])
        expect(report.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test covering the 35 @spec tests of this file, in one scratch directory.
  // Each step mirrors its @spec.
  // ==========================================================================
  test(
    'CLI-DESIGN-SYSTEM-IMPORT-REGRESSION: a developer brings a design tool tokens back into the config and reviews the change',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const { dir, cleanup } = await scratch()

      try {
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)
        const cssPath = join(dir, 'brand.css')
        await writeFile(cssPath, BRAND_CSS, 'utf-8')
        const roundTripPath = await writeJsonConfig(dir, ROUND_TRIP_CONFIG, 'round-trip.json')
        const bundleDir = await expectBundleExport(roundTripPath, dir)

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-001: a Claude Design tokens file imports light and dark', async () => {
          const report = await expectImportReport(
            join(CLAUDE_DESIGN, 'export-sample.tokens.json'),
            configPath
          )
          expect(changeAt(report, 'design.colors.surface')).toBe('#f4f5f7')
          expect(changeAt(report, 'design.darkColors.surface')).toBe('#141619')
          expect(report.unmapped.some((entry) => entry.token === 'high-contrast')).toBe(true)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-002: a Figma native export imports with aliases resolved', async () => {
          const report = await expectImportReport(
            join(FIGMA, 'import-contract.tokens.json'),
            configPath
          )
          expect(changeAt(report, 'design.colors.danger')).toBe('#e32828')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-003: a folder of Figma mode files imports light and dark', async () => {
          const modesDir = join(dir, 'figma-export')
          await mkdir(modesDir, { recursive: true })
          await copyFile(
            join(FIGMA, 'emit-profile.light.tokens.json'),
            join(modesDir, 'Light.tokens.json')
          )
          await copyFile(
            join(FIGMA, 'emit-profile.dark.tokens.json'),
            join(modesDir, 'Dark.tokens.json')
          )
          const report = await expectImportReport(modesDir, configPath, ['--from', 'figma'])
          expect(report.modes).toEqual(['light', 'dark'])
          expect(changeAt(report, 'design.radius.md')).toBe('0.625rem')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-004: a Tokens Studio folder imports enabled sets only', async () => {
          const report = await expectImportReport(join(TOKENS_STUDIO, 'export-sample'), configPath)
          expect(changeAt(report, 'design.colors.theme-background')).toBe('#fafbfc')
          expect(changedPaths(report).some((path) => path.includes('gray-100'))).toBe(false)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-005: a Tokens Studio single file resolves aliases across sets', async () => {
          const report = await expectImportReport(
            join(TOKENS_STUDIO, 'import-contract', 'single-file.sample.json'),
            configPath
          )
          expect(changeAt(report, 'design.colors.gray')).toBe('#2b70e8')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-006: a Style Dictionary legacy tree imports its colours', async () => {
          const report = await expectImportReport(
            join(STYLE_DICTIONARY, 'export-sample-legacy', 'tokens.json'),
            configPath
          )
          expect(changeAt(report, 'design.colors.font-base')).toBe('#111111')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-007: a Style Dictionary DTCG folder imports its colours', async () => {
          const report = await expectImportReport(
            join(STYLE_DICTIONARY, 'export-sample-dtcg', 'tokens'),
            configPath,
            ['--from', 'style-dictionary']
          )
          expect(changeAt(report, 'design.colors.black')).toBe('#000000')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-008: a DTCG resolver imports light and dark', async () => {
          const report = await expectImportReport(
            join(DTCG, 'import-contract', 'example.resolver.json'),
            configPath
          )
          expect(changeAt(report, 'design.darkColors.primary')).toBe('#fafafa')
          expect(
            (await runImport([join(DTCG, 'export-sample.resolver.json'), '--config', configPath]))
              .exitCode
          ).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-009: CSS variables and a theme block import', async () => {
          const report = await expectImportReport(cssPath, configPath)
          expect(changeAt(report, 'design.darkColors.primary')).toBe('#5eead4')
          expect(changeAt(report, 'design.breakpoints.tablet')).toBe('768px')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-010: a dry run writes nothing', async () => {
          const before = await readFile(configPath)
          const result = await runImport([cssPath, '--config', configPath, '--dry-run'])
          expect(result.exitCode, result.stderr).toBe(0)
          expect((await readFile(configPath)).equals(before)).toBe(true)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-011: the lossless keys round-trip through the DTCG export', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'tokens', 'sovrium.resolver.json'),
            roundTripPath
          )
          expect(report.changes).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-012: text styles off the ladder are reported', async () => {
          const tokensPath = join(dir, 'type.tokens.json')
          await writeFile(
            tokensPath,
            JSON.stringify({
              typography: {
                'hero-xl': {
                  $type: 'typography',
                  $value: {
                    fontFamily: ['Inter'],
                    fontSize: { value: 4.5, unit: 'rem' },
                    fontWeight: 800,
                    lineHeight: 1.1,
                  },
                },
              },
            }),
            'utf-8'
          )
          const report = await expectImportReport(tokensPath, configPath)
          expect(report.unmapped.some((entry) => entry.kind === 'text-style')).toBe(true)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-013: a file that is not a token file is refused', async () => {
          const notTokens = join(dir, 'package.json')
          await writeFile(
            notTokens,
            JSON.stringify({ name: 'harbour-ops', version: '1.4.0' }),
            'utf-8'
          )
          const result = await runImport([notTokens, '--config', configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('tokens-studio')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-014: an ambiguous input is refused naming both formats', async () => {
          const ambiguous = join(dir, 'ambiguous.json')
          await writeFile(
            ambiguous,
            JSON.stringify({
              color: {
                themes: [{ id: 'light', name: 'Light' }],
                tokens: [{ name: 'primary', value: '#0f766e' }],
              },
              $themes: [{ id: 'light', name: 'Light', selectedTokenSets: { color: 'enabled' } }],
              $metadata: { tokenSetOrder: ['color'] },
            }),
            'utf-8'
          )
          const refused = await runImport([ambiguous, '--config', configPath])
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('claude-design')
          expect(refused.stderr).toContain('tokens-studio')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-015: a write into a JSON config is idempotent', async () => {
          const writePath = await writeJsonConfig(dir, TARGET_CONFIG, 'write.json')
          expect((await runImport([cssPath, '--config', writePath, '--write'])).exitCode).toBe(0)
          const afterFirst = await readFile(writePath, 'utf-8')
          expect((await captureCliCommand('validate', [writePath])).exitCode).toBe(0)
          const second = await expectImportReport(cssPath, writePath, ['--write'])
          expect(second.changes).toEqual([])
          expect(await readFile(writePath, 'utf-8')).toBe(afterFirst)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-016: a TypeScript config is untouched and gets a sidecar', async () => {
          const tsDir = join(dir, 'ts-app')
          await mkdir(tsDir)
          const tsPath = join(tsDir, 'app.ts')
          const tsSource =
            "export default {\n  name: 'harbour-ops',\n  design: { colors: { primary: '#1d4ed8' } },\n}\n"
          await writeFile(tsPath, tsSource, 'utf-8')
          const result = await runImport([cssPath, '--config', tsPath, '--write'])
          expect(result.exitCode, result.stderr).toBe(0)
          expect(await readFile(tsPath, 'utf-8')).toBe(tsSource)
          expect(result.stdout).toContain("import design from './design.json'")
          expect(result.stdout).not.toContain('$ref')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-017: the printed import line makes the TypeScript config read the sidecar', async () => {
          const tsDir = join(dir, 'ts-ref')
          await mkdir(tsDir)
          const tsPath = join(tsDir, 'app.ts')
          const inlineDesign = "  design: { colors: { primary: '#1d4ed8' } },"
          await writeFile(
            tsPath,
            `export default {\n  name: 'harbour-ops',\n${inlineDesign}\n}\n`,
            'utf-8'
          )
          const report = await expectImportReport(cssPath, tsPath, ['--write'])
          const source = await readFile(tsPath, 'utf-8')
          await writeFile(
            tsPath,
            `${report.written?.importLine ?? ''}\n\n${source.replace(inlineDesign, `  ${report.written?.propertyLine ?? ''}`)}`,
            'utf-8'
          )
          expect((await captureCliCommand('validate', [tsPath])).exitCode).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-018: components are counted, never imported', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'adapters', 'claude-design', 'project'),
            configPath
          )
          expect(report.components.imported).toBe(false)
          expect(report.components.found).toBeGreaterThan(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-019: the Claude Design round trip reports no change', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'adapters', 'claude-design', 'project', 'tokens.json'),
            roundTripPath
          )
          expect(report.changes).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-020: the Figma round trip reports no change', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'adapters', 'figma'),
            roundTripPath,
            ['--from', 'figma']
          )
          expect(report.changes).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-021: the Tokens Studio round trip reports no change', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'adapters', 'tokens-studio', 'tokens.json'),
            roundTripPath
          )
          expect(report.changes).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-022: the Style Dictionary round trip reports no change', async () => {
          const report = await expectImportReport(
            join(bundleDir, 'tokens', 'base.tokens.json'),
            roundTripPath,
            ['--from', 'style-dictionary']
          )
          expect(report.changes).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-023: an invalid config is refused before writing', async () => {
          const invalidPath = await writeJsonConfig(
            dir,
            { name: 'harbour-ops', theme: { colors: { primary: '#1d4ed8' } } },
            'invalid.json'
          )
          const result = await runImport([cssPath, '--config', invalidPath, '--write'])
          expect(result.exitCode).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-024: a URL is refused as a source', async () => {
          const result = await runImport([
            'https://tokens.example.com/harbour/tokens.json',
            '--config',
            configPath,
          ])
          expect(result.exitCode).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-025: a full-mode source writes an explicit dark value equal to its light one', async () => {
          const sourcePath = join(dir, 'full-mode.tokens.json')
          await writeFile(
            sourcePath,
            JSON.stringify({
              name: 'Harbour',
              version: 1,
              color: {
                themes: [
                  { id: 'light', name: 'Light' },
                  { id: 'dark', name: 'Dark' },
                ],
                tokens: [
                  { name: 'background', value: { light: '#fbfaf7', dark: '#fbfaf7' } },
                  { name: 'signal', value: { light: '#d97706', dark: '#d97706' } },
                ],
              },
            }),
            'utf-8'
          )
          const report = await expectImportReport(sourcePath, configPath)
          expect(report.changes).toContainEqual({
            path: 'design.darkColors.background',
            after: '#fbfaf7',
          })
          expect(changedPaths(report)).not.toContain('design.darkColors.signal')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-026: a layered source writes only the dark tokens its dark layer states', async () => {
          const folder = join(dir, 'layered')
          await mkdir(folder)
          await writeFile(
            join(folder, 'base.tokens.json'),
            JSON.stringify({
              color: {
                $type: 'color',
                background: { $value: '#fbfaf7' },
                border: { $value: '#d4d4d8' },
              },
            }),
            'utf-8'
          )
          await writeFile(
            join(folder, 'dark.tokens.json'),
            JSON.stringify({ color: { $type: 'color', background: { $value: '#fbfaf7' } } }),
            'utf-8'
          )
          const report = await expectImportReport(folder, configPath, ['--from', 'dtcg'])
          expect(changeAt(report, 'design.darkColors.background')).toBe('#fbfaf7')
          expect(changedPaths(report)).not.toContain('design.darkColors.border')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-027: a length of 1000px or more is written in px', async () => {
          const sourcePath = join(dir, 'pill.tokens.json')
          await writeFile(
            sourcePath,
            JSON.stringify({
              name: 'Harbour',
              version: 1,
              color: {
                themes: [{ id: 'light', name: 'Light' }],
                tokens: [{ name: 'signal', value: { light: '#d97706' } }],
              },
              radius: {
                tokens: [
                  { name: 'radius-pill', value: '9999px' },
                  { name: 'radius-wide', value: '999px' },
                ],
              },
            }),
            'utf-8'
          )
          const report = await expectImportReport(sourcePath, configPath)
          expect(changeAt(report, 'design.radius.pill')).toBe('9999px')
          expect(changeAt(report, 'design.radius.wide')).toBe('62.4375rem')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-028: components are counted by the Claude Design definition, each name once', async () => {
          const projectDir = join(dir, 'counted-project')
          const components = join(projectDir, 'components')
          await mkdir(components, { recursive: true })
          await copyFile(
            join(CLAUDE_DESIGN, 'export-sample.tokens.json'),
            join(projectDir, 'tokens.json')
          )
          const files: Readonly<Record<string, string>> = {
            'Button/README.md': '# Button\n',
            'Card/preview.html': '<div id="root"></div>\n',
            'Card.html': '<div id="root"></div>\n',
            'Tooltip.prompt.md': '# Tooltip\n',
            'forms/Input/Input.html': '<div id="root"></div>\n',
            'bundle.js':
              '/* @ds-bundle: {"format":4,"namespace":"Harbour","components":[{"name":"Button"},{"name":"Dialog"}]} */\n',
            'lib/react.js': '/* packed runtime */\n',
            'Divider/Divider.d.ts': 'export interface DividerProps {}\n',
          }
          for (const [path, text] of Object.entries(files)) {
            await mkdir(dirname(join(components, path)), { recursive: true })
            await writeFile(join(components, path), text, 'utf-8')
          }
          const report = await expectImportReport(projectDir, configPath)
          expect(report.components).toEqual({ imported: false, found: 5 })
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-029: a YAML or JSON config the import writes keeps its permission bits', async () => {
          const modesDir = join(dir, 'kept-modes')
          await mkdir(modesDir, { recursive: true })
          const yamlPath = join(modesDir, 'app.yaml')
          await writeFile(
            yamlPath,
            ['name: harbour-ops', 'design:', '  colors:', "    primary: '#1d4ed8'", ''].join('\n'),
            'utf-8'
          )
          await chmod(yamlPath, 0o600)
          const jsonPath = await writeJsonConfig(modesDir, TARGET_CONFIG)
          await chmod(jsonPath, 0o640)
          const primaryCss = join(modesDir, 'brand.css')
          await writeFile(primaryCss, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')
          await expectImportReport(primaryCss, yamlPath, ['--write'])
          await expectImportReport(primaryCss, jsonPath, ['--write'])
          expect(await readFile(yamlPath, 'utf-8')).toContain('#0f766e')
          expect(await readFile(jsonPath, 'utf-8')).toContain('#0f766e')
          expect(modeOf(await stat(yamlPath))).toBe(0o600)
          expect(modeOf(await stat(jsonPath))).toBe(0o640)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-030: the sidecar design keeps its permission bits when an import rewrites it', async () => {
          const tsDir = join(dir, 'kept-sidecar-mode')
          await mkdir(tsDir, { recursive: true })
          const tsPath = join(tsDir, 'app.ts')
          await writeFile(tsPath, "export default { name: 'harbour-ops' }\n", 'utf-8')
          const firstCss = join(tsDir, 'brand.css')
          await writeFile(firstCss, ':root {\n  --primary: #0f766e;\n}\n', 'utf-8')
          const first = await expectImportReport(firstCss, tsPath, ['--write'])
          const sidecar = first.written?.sidecar ?? ''
          await writeFile(
            tsPath,
            `${first.written?.importLine ?? ''}\n\nexport default { name: 'harbour-ops', ${first.written?.propertyLine ?? ''} }\n`,
            'utf-8'
          )
          await chmod(sidecar, 0o600)
          const secondCss = join(tsDir, 'brand-2.css')
          await writeFile(secondCss, ':root {\n  --primary: #b45309;\n}\n', 'utf-8')
          const second = await expectImportReport(secondCss, tsPath, ['--write'])
          expect(second.written?.sidecar).toBe(sidecar)
          expect(await readFile(sidecar, 'utf-8')).toContain('#b45309')
          expect(modeOf(await stat(sidecar))).toBe(0o600)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-031: a DESIGN.md imports its colours, and the dark values its sidecar states', async () => {
          const recordDir = join(dir, 'design-md')
          await mkdir(recordDir, { recursive: true })
          const designPath = await writeDesignRecord(recordDir, HARBOUR_DESIGN_MD, HARBOUR_SIDECAR)
          const report = await expectImportReport(designPath, configPath)
          expect(report.source.format).toBe('design-md')
          expect(report.modes).toEqual(['light', 'dark'])
          expect(report.changes).toContainEqual({
            path: 'design.colors.primary',
            before: '#1d4ed8',
            after: '#0f766e',
          })
          expect(changeAt(report, 'design.colors.signal')).toBe('oklch(0.769 0.188 70.08)')
          expect(changeAt(report, 'design.darkColors.primary')).toBe('#5eead4')
          expect(changedPaths(report)).not.toContain('design.darkColors.signal')
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ kind: 'group', token: 'extensions.colorMeta.harbour-fog' })
          )
          const alone = join(dir, 'design-md-alone')
          await mkdir(alone, { recursive: true })
          await copyFile(designPath, join(alone, 'DESIGN.md'))
          const lightOnly = await expectImportReport(join(alone, 'DESIGN.md'), configPath)
          expect(lightOnly.modes).toEqual(['light'])
          expect(changedPaths(lightOnly).some((path) => path.startsWith('design.darkColors'))).toBe(
            false
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-032: a DESIGN.md imports its rounded and spacing scales as radius and spacing', async () => {
          const scalesDir = join(dir, 'design-md-scales')
          await mkdir(scalesDir, { recursive: true })
          const designPath = await writeDesignRecord(scalesDir, HARBOUR_DESIGN_MD)
          const scalesConfig = await writeJsonConfig(scalesDir, {
            ...TARGET_CONFIG,
            design: { ...TARGET_CONFIG.design, radius: { card: '0.75rem' } },
          })
          const report = await expectImportReport(designPath, scalesConfig)
          expect(report.changes).toContainEqual({
            path: 'design.radius.card',
            before: '0.75rem',
            after: '0.875rem',
          })
          expect(changeAt(report, 'design.radius.pill')).toBe('9999px')
          expect(changeAt(report, 'design.spacing.gutter')).toBe('1.25rem')
          expect(changeAt(report, 'design.spacing.section')).toBe('4.5rem')
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-033: a DESIGN.md imports its type roles onto the ladder rungs they name, and its families as faces', async () => {
          const typeDir = join(dir, 'design-md-type')
          await mkdir(typeDir, { recursive: true })
          const designPath = await writeDesignRecord(typeDir, HARBOUR_DESIGN_MD)
          const report = await expectImportReport(designPath, configPath)
          expect(changeAt(report, 'design.typeScale.steps.display.size')).toBe('3rem')
          expect(changeAt(report, 'design.typeScale.steps.h1.size')).toBe('2rem')
          expect(changeAt(report, 'design.typeScale.steps.h2.size')).toBe('1.5rem')
          expect(changeAt(report, 'design.typeScale.steps.caption.letterSpacing')).toBe('0.02em')
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ kind: 'text-style', token: 'typography.control' })
          )
          expect(changeAt(report, 'design.typeScale.families.body.family')).toBe('Inter')
          expect(changeAt(report, 'design.typeScale.families.title.family')).toBe('Fraunces')
          const ownRungs = join(typeDir, 'own-rungs')
          await mkdir(ownRungs)
          const geist = '"\'Geist Variable\', sans-serif"'
          const role = (size: string, weight: number) =>
            `    fontFamily: ${geist}\n    fontSize: '${size}'\n    fontWeight: ${weight}\n` +
            `    lineHeight: 1.4\n    letterSpacing: '0em'\n`
          const secondPath = await writeDesignRecord(
            ownRungs,
            '---\nname: Harbour Ops\ntypography:\n' +
              `  display:\n${role('2.5rem', 600)}` +
              `  body:\n${role('0.875rem', 400)}` +
              `  h3:\n${role('1.125rem', 600)}` +
              `  label:\n${role('0.75rem', 500)}` +
              `  caption:\n${role('0.6875rem', 500)}` +
              '---\n'
          )
          const second = await expectImportReport(secondPath, configPath)
          expect(changeAt(second, 'design.typeScale.steps.h3.size')).toBe('1.125rem')
          expect(changeAt(second, 'design.typeScale.steps.caption.size')).toBe('0.6875rem')
          expect(second.unmapped).toContainEqual(
            expect.objectContaining({ kind: 'text-style', token: 'typography.label' })
          )
          expect(
            changedPaths(second).some((path) => path.startsWith('design.typeScale.families'))
          ).toBe(false)
        })

        await test.step('CLI-DESIGN-SYSTEM-IMPORT-034: a DESIGN.md is detected by its front matter, and its components and metadata are reported, never imported', async () => {
          const detectDir = join(dir, 'design-md-detect')
          await mkdir(detectDir, { recursive: true })
          const designPath = await writeDesignRecord(detectDir, HARBOUR_DESIGN_MD)
          const report = await expectImportReport(designPath, configPath)
          expect(report.source.forced).toBe(false)
          for (const token of ['components.button-primary', 'components.card', 'name', 'motion']) {
            expect(report.unmapped).toContainEqual(
              expect.objectContaining({ kind: 'group', token })
            )
          }
          const forced = await expectImportReport(designPath, configPath, ['--from', 'design-md'])
          expect(forced.changes).toEqual(report.changes)
          const readmePath = join(detectDir, 'README.md')
          await writeFile(readmePath, '---\nname: Harbour Ops\n---\n\n# Harbour Ops\n', 'utf-8')
          const readme = await runImport([readmePath, '--config', configPath])
          expect(readme.exitCode).toBe(1)
          expect(readme.stderr).toContain('design-md')
          const notDesignMd = await runImport([
            cssPath,
            '--config',
            configPath,
            '--from',
            'design-md',
          ])
          expect(notDesignMd.exitCode).toBe(1)
        })

        await test.step("CLI-DESIGN-SYSTEM-IMPORT-035: the DESIGN.md the app's own export writes reads back with no change", async () => {
          const roundTripDir = join(dir, 'design-md-round-trip')
          await mkdir(roundTripDir, { recursive: true })
          const exportedConfig = await writeJsonConfig(roundTripDir, {
            ...ROUND_TRIP_CONFIG,
            design: {
              ...ROUND_TRIP_CONFIG.design,
              typeScale: {
                ...ROUND_TRIP_CONFIG.design.typeScale,
                steps: {
                  display: { size: '3rem', lineHeight: 1.1, weight: 700, letterSpacing: '-0.02em' },
                  h1: { size: '2rem', lineHeight: 1.2, weight: 600 },
                  h2: { size: '1.5rem', lineHeight: 1.3, weight: 600 },
                  body: { size: '1rem', lineHeight: 1.5, weight: 400 },
                  caption: { size: '0.75rem', lineHeight: 1.4, weight: 500 },
                },
              },
            },
          })
          const designPath = join(roundTripDir, 'export', 'DESIGN.md')
          const exported = await captureCliCommand('design-system', [
            exportedConfig,
            '--format',
            'design-md',
            '--output',
            designPath,
          ])
          expect(exported.exitCode, exported.stderr).toBe(0)
          const report = await expectImportReport(designPath, exportedConfig)
          expect(report.source.format).toBe('design-md')
          expect(report.modes).toEqual(['light', 'dark'])
          expect(report.changes).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )
})

/**
 * The component count, read the way Claude Design 0.2.47 reads a system.
 *
 * Its components view lists `bundle.js`'s header names, then every
 * `components/<Comp>/` folder holding a `preview.html` or a `README.md`, and
 * it maps three spellings onto that folder: `components/<Comp>.html`,
 * `components/<Comp>.prompt.md`, and design-sync's two-level
 * `components/<group>/<Comp>/<Comp>.html`. Its own folders — `lib/` for the
 * packed runtime and `src/` for sources — are not components. Kept in its own
 * block so that it sits apart from the other import specs.
 */
test.describe('US-CLI-DESIGN-SYSTEM-IMPORT: the component count', () => {
  test(
    'CLI-DESIGN-SYSTEM-IMPORT-028: counts components by the Claude Design definition, each name once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Claude Design project whose components arrive in every shape
      // the format names, two of them twice, beside folders that are not
      // components at all
      const { dir, cleanup } = await scratch()

      try {
        const projectDir = join(dir, 'project')
        const components = join(projectDir, 'components')
        await mkdir(components, { recursive: true })
        await copyFile(
          join(CLAUDE_DESIGN, 'export-sample.tokens.json'),
          join(projectDir, 'tokens.json')
        )
        const files: Readonly<Record<string, string>> = {
          // A card folder with guidelines only, and one with a preview only
          'Button/README.md': '# Button\n\nThe primary action of a view. One per view.\n',
          'Card/preview.html':
            '<!-- @dsCard group="Surfaces" height=160 -->\n<div id="root"></div>\n',
          // The single-file spellings of a card
          'Badge.html': '<!-- @dsCard group="Status" height=80 -->\n<div id="root"></div>\n',
          'Tooltip.prompt.md':
            '# Tooltip\n\nA short label on hover or focus, never the only label.\n',
          'Avatar.prompt.md': '# Avatar\n\nA person, by photo or initials.\n',
          // Card again, by its single-file spelling: the same component
          'Card.html': '<!-- @dsCard group="Surfaces" height=160 -->\n<div id="root"></div>\n',
          // design-sync's two-level layout: `forms/` is a group, not a component
          'forms/Input/Input.html':
            '<!-- @dsCard group="Forms" height=96 -->\n<div id="root"></div>\n',
          'forms/Input/Input.prompt.md': '# Input\n\nOne value, labelled above.\n',
          // The bundle header names Button again, and one component no card shows
          'bundle.js':
            '/* @ds-bundle: {"format":4,"namespace":"Harbour","components":[{"name":"Button"},{"name":"Dialog"}]} */\n' +
            'window.Harbour = {}\n',
          // The format's own folders, and a folder holding only types
          'lib/react.js': '/* packed runtime */\n',
          'src/Button.tsx': 'export const Button = () => null\n',
          'Divider/Divider.d.ts': 'export interface DividerProps {}\n',
        }
        for (const [path, text] of Object.entries(files)) {
          await mkdir(dirname(join(components, path)), { recursive: true })
          await writeFile(join(components, path), text, 'utf-8')
        }
        const configPath = await writeJsonConfig(dir, TARGET_CONFIG)

        // WHEN: The project folder is imported
        const report = await expectImportReport(projectDir, configPath)
        const text = await runImport([projectDir, '--config', configPath])

        // THEN: Seven components are found — Button, Card, Badge, Tooltip,
        // Avatar, Input and Dialog — each counted once, however many shapes
        // it arrived in. Counting folders would give six here (Button, Card,
        // forms, lib, src, Divider) and counting every spelling nine, so the
        // number names the definition the count follows.
        expect(report.source.format).toBe('claude-design')
        expect(report.components).toEqual({ imported: false, found: 7 })

        // AND: The human-readable report gives the same number, and still
        // imports none of them
        expect(text.exitCode, text.stderr).toBe(0)
        expect(text.stdout).toMatch(/\b7 components found, not imported\b/)
        expect(changedPaths(report).some((path) => path.startsWith('design.components'))).toBe(
          false
        )
      } finally {
        await cleanup()
      }
    }
  )
})
