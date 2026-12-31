/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  DESIGN_MD_COMPONENT_PROPERTIES,
  DESIGN_MD_SECTIONS,
  designMdFrontMatterSchema,
  type DesignMdFrontMatter,
} from '@/domain/models/api/admin/design-system/adapter-design-md'
import {
  designMdSidecarSchema,
  type DesignMdSidecar,
} from '@/domain/models/api/admin/design-system/adapter-design-md-sidecar'
import {
  surfaceBriefFrontMatterSchema,
  surfaceModeSchema,
  type SurfaceBriefFrontMatter,
} from '@/domain/models/api/admin/design-system/adapter-design-md-surface-brief'
import { INHERITED_DARK_COLOR_TOKENS } from '@/domain/models/app/design/inherited-tokens'
import {
  formatColorValue,
  type DtcgColorValue,
} from '@/domain/models/app/design/token-value-dtcg-service'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the `sovrium design-system` CLI command
 *
 * Source: docs/user-stories/as-developer/cli/design-system.md
 *
 * The third projection of `buildDesignSystem(app)`, beside `sovrium schema`
 * and `sovrium validate`. It is the one that makes the design system genuinely
 * useful to an agent: `sovrium design-system --output DESIGN.md` writes a file
 * beside `app.ts` that `CLAUDE.md` can reference, so "build me a pricing page
 * for this app" produces something on-brand on the first attempt — because the
 * rules were handed over rather than guessed.
 *
 * OFFLINE BY CONSTRUCTION. Unlike the two HTTP projections this needs no
 * server, no database and no session — it reads a config file and prints. That
 * is what lets it run in a pre-commit hook or a CI step, and it is why
 * `CLI-DESIGN-SYSTEM-004` runs it against a committed multi-file `app.ts`
 * (`specs/cli/fixtures/design-system-app/`) rather than a temp JSON file.
 *
 * Decision: ADR-022 amendments A2 and A3.
 */

/**
 * A committed multi-file TypeScript config, shaped like an operator's own
 * `app.ts`: type-only `sovrium` import, design block in a sibling module, a
 * `signature` accent, and a required `PAYMENTS_SECRET_KEY` in `env`.
 */
const FIXTURE_APP_TS = 'specs/cli/fixtures/design-system-app/app.ts'

/** A secret value that must never reach the brief an operator pastes into an agent. */
const FIXTURE_SECRET = 'sk_live_design_system_fixture_4f2a'

/** A config declaring a full design system, written to a temp file per test. */
const DESIGN_CONFIG = JSON.stringify({
  name: 'cli-design-system-app',
  design: {
    colors: { signature: '#6b7f5e', 'signature-fg': '#4a5c3f' },
    spacing: { section: '4rem' },
    typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
    principles: ['Restraint over ornament'],
    voice: {
      pronoun: 'tu',
      avoid: ['No exclamation marks in product chrome.'],
      tone: { error: 'State the constraint, then offer two ways forward.' },
    },
    colorRoles: { signature: { usage: 'One accent per viewport.', pairsWith: 'signature-fg' } },
  },
})

/** A voice with a zone that departs from it, the two pronouns `languages` is judged against. */
const VOICE_WITH_ZONE = {
  voice: { pronoun: 'tu', avoid: ['No exclamation marks in product chrome.'] },
  zones: [
    { pattern: '/app/*', zone: 'product' },
    { pattern: 'everything else', zone: 'marketing', voice: { pronoun: 'vous' } },
  ],
}

/** A French-first app that also ships English, where a bare `tu` is half true. */
const BILINGUAL_VOICE_CONFIG = JSON.stringify({
  name: 'cli-design-system-bilingual-app',
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'en', locale: 'en-GB', label: 'English' },
    ],
  },
  design: VOICE_WITH_ZONE,
})

/** The same voice in an app written in French alone. */
const FRENCH_ONLY_VOICE_CONFIG = JSON.stringify({
  name: 'cli-design-system-french-app',
  languages: { default: 'fr', supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }] },
  design: VOICE_WITH_ZONE,
})

/** The same voice in an app that declares no `languages` key at all. */
const NO_LANGUAGES_VOICE_CONFIG = JSON.stringify({
  name: 'cli-design-system-no-languages-app',
  design: VOICE_WITH_ZONE,
})

/** The document's Sovrium guidance layer, read from the `--format json` output. */
const guidanceOf = (stdout: string): Record<string, unknown> =>
  (JSON.parse(stdout) as { $extensions: Record<string, Record<string, unknown>> }).$extensions[
    'com.sovrium.design-system'
  ] ?? {}

/** The dark background and primary the dark-mode specs follow end to end. Chromatic, so no default can produce them. */
const DARK_BACKGROUND = '#0b0b0c'
const DARK_PRIMARY = '#a3b899'
const LIGHT_PRIMARY = '#6b7f5e'

/** A config declaring a light primary and a dark palette over it. */
const DARK_DESIGN_CONFIG = JSON.stringify({
  name: 'cli-design-system-dark-app',
  design: {
    colors: { primary: LIGHT_PRIMARY, signature: '#6b7f5e' },
    darkColors: { background: DARK_BACKGROUND, primary: DARK_PRIMARY },
    spacing: { section: '4rem' },
    principles: ['Restraint over ornament'],
    voice: { avoid: ['No exclamation marks in product chrome.'] },
  },
})

/** A config declaring a light palette and no dark colour at all. */
const LIGHT_ONLY_CONFIG = JSON.stringify({
  name: 'cli-design-system-light-only-app',
  design: { colors: { primary: LIGHT_PRIMARY } },
})

/** A token document's colour group, keyed by token name. */
type ColourGroup = Record<string, { readonly $type: string; readonly $value: { hex?: string } }>

/** The same group read with its full DTCG colour value, for formatting a cell. */
type ColourValueGroup = Record<string, { readonly $value: DtcgColorValue }>

/**
 * The rows of the brief's "Colour tokens" table, keyed by token, with the two
 * value cells read by POSITION under the `Token | Light | Dark | …` header.
 * Answers an empty map when the section or that header is absent, so a brief
 * with a one-value table fails on the header assertion rather than here.
 */
const colourTableRows = (
  brief: string
): ReadonlyMap<string, { readonly light: string; readonly dark: string }> => {
  const lines = brief.split('\n')
  const start = lines.indexOf('## Colour tokens')
  if (start === -1) return new Map()
  const table = lines
    .slice(start + 1)
    .filter((line, index, all) => all.slice(0, index + 1).every((seen) => !seen.startsWith('## ')))
    .filter((line) => line.startsWith('|'))
  if (table[0] !== '| Token | Light | Dark | Usage | Pairs with |') return new Map()
  return new Map(
    table.slice(2).map((row) => {
      const cells = row
        .slice(1, -1)
        .split(' | ')
        .map((value) => value.trim())
      return [cells[0] ?? '', { light: cells[1] ?? '', dark: cells[2] ?? '' }] as const
    })
  )
}

/**
 * An app that uses three radii, one spacing step, one breakpoint and one
 * duration of its own, and inherits every other step of each ladder.
 */
const MEASURE_LADDERS_CONFIG = JSON.stringify({
  name: 'cli-design-system-three-radii-app',
  design: {
    radius: { sm: '0.375rem', md: '0.5rem', lg: '0.5rem', xl: '0.5rem' },
    spacing: { section: '4rem' },
    breakpoints: { md: '800px' },
    motion: { durations: { fast: '120ms' } },
  },
})

/** Each merged ladder: its brief heading, its token group, and the steps the config above declares. */
const MEASURE_LADDERS: readonly (readonly [string, string, readonly string[]])[] = [
  ['Radius tokens', 'radius', ['sm', 'md', 'lg', 'xl']],
  ['Spacing tokens', 'spacing', ['section']],
  ['Breakpoint tokens', 'breakpoint', ['md']],
  ['Duration tokens', 'duration', ['fast']],
]

/** The header and body cells of the first table under a `## <title>` heading of the brief. */
const measureTable = (
  brief: string,
  title: string
): {
  readonly lead: string
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
} => {
  const lines = brief.split('\n')
  const start = lines.indexOf(`## ${title}`)
  if (start === -1) return { lead: '', header: [], rows: [] }
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  const section = lines.slice(start + 1, end === -1 ? undefined : end)
  const firstRow = section.findIndex((line) => line.startsWith('|'))
  const lead = section.slice(0, firstRow === -1 ? undefined : firstRow).join(' ')
  const cells = section
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .slice(1, -1)
        .split(' | ')
        .map((cell) => cell.trim())
    )
  return { lead, header: cells[0] ?? [], rows: cells.slice(2) }
}

/**
 * A committed multi-file YAML config for the DESIGN.md export
 * (`CLI-DESIGN-SYSTEM-015` to `-021`): one page per file, a declared light and
 * dark accent, a six-rung type ladder with a title face, and four zones, one
 * per way a surface brief's Mode is inferred.
 */
const DESIGN_MD_APP_DIR = 'specs/cli/fixtures/design-md-app'

/** What the generated marker comment, right after the front matter, opens with. */
const GENERATED_MARKER = '<!-- sovrium:generated design-md'

/** The fixed text of the `## Do's and Don'ts` section, before its narrative block. */
const DOS_AND_DONTS = [
  "How this design changes: in the app's `design` key, in `design.components` for a component everywhere it appears, and in a component's `classes` or `className` for one place. Then regenerate this file with `sovrium design-system --format design-md --output DESIGN.md`.",
  '',
  '### Do:',
  '',
  "- **Do** change a colour, radius, spacing step or type rung in the app's `design` key, then regenerate this file.",
  '- **Do** restyle a component everywhere through `design.components`.',
  '- **Do** adjust one element through its `classes` or `className`, with the token utilities this file names.',
  '- **Do** build pages from shadcn/ui components, by their shadcn names.',
  '- **Do** refer to colours, radii and spacing by the token names in the front matter.',
  '',
  "### Don't:",
  '',
  "- **Don't** write a CSS, HTML or font file: the Sovrium binary renders every page and does not load one.",
  "- **Don't** invent a new visual world: this app is shadcn/ui base-nova on Base UI.",
  "- **Don't** paste a literal colour or size into a page: name its token.",
  "- **Don't** edit this file outside its narrative blocks: the next export rewrites it.",
].join('\n')

/** A DESIGN.md split into its decoded front matter and the markdown body under it. */
const splitDesignMd = (
  text: string
): { readonly frontMatter: DesignMdFrontMatter; readonly body: string } => {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)
  if (match === null) throw new Error('No YAML front matter at the top of the DESIGN.md')
  return {
    frontMatter: decodeOrThrow(designMdFrontMatterSchema)(Bun.YAML.parse(match[1] ?? '')),
    body: match[2] ?? '',
  }
}

/** The lines of one `## <heading>` section of a markdown body, heading excluded. */
const sectionText = (body: string, heading: string): string => {
  const lines = body.split('\n')
  const start = lines.indexOf(`## ${heading}`)
  if (start === -1) return ''
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim()
}

/** The opening and closing lines of the narrative block of one section. */
const narrativeBegin = (section: string): string =>
  `<!-- sovrium:narrative:begin section="${section}" -->`
const NARRATIVE_END = '<!-- sovrium:narrative:end -->'

/** A surface brief split into its decoded front matter and its Mode line, if any. */
const readSurfaceBrief = async (
  path: string
): Promise<{
  readonly frontMatter: SurfaceBriefFrontMatter
  readonly body: string
  readonly mode: string | undefined
}> => {
  const text = await readFile(path, 'utf-8')
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)
  if (match === null) throw new Error(`No YAML front matter in ${path}`)
  const body = match[2] ?? ''
  return {
    frontMatter: decodeOrThrow(surfaceBriefFrontMatterSchema)(Bun.YAML.parse(match[1] ?? '')),
    body,
    mode: /^Mode: (.+)$/m.exec(body)?.[1]?.trim(),
  }
}

/**
 * A copy of the fixture project in a fresh temp directory, so DESIGN.md can be
 * written beside its `app.yaml` the way an operator writes it, and every
 * surface brief names page files relative to that folder.
 */
const copyDesignMdProject = async (): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-design-md-'))
  await cp(DESIGN_MD_APP_DIR, dir, { recursive: true })
  return {
    dir,
    configPath: join(dir, 'app.yaml'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

/** Export a config as a DESIGN.md written to `output`, with any further flags. */
const exportDesignMd = (configPath: string, output: string, ...extra: readonly string[]) =>
  captureCliCommand('design-system', [
    configPath,
    '--format',
    'design-md',
    '--output',
    output,
    ...extra,
  ])

/** The light and dark token documents of a config, read through `--format json`. */
const tokenDocumentsOf = async (
  configPath: string
): Promise<{ readonly light: ColourValueGroup; readonly dark: ColourValueGroup }> => {
  const light = await captureCliCommand('design-system', [configPath, '--format', 'json'])
  const dark = await captureCliCommand('design-system', [
    configPath,
    '--format',
    'json',
    '--mode',
    'dark',
  ])
  return {
    light: (JSON.parse(light.stdout) as { color: ColourValueGroup }).color,
    dark: (JSON.parse(dark.stdout) as { color: ColourValueGroup }).color,
  }
}

test.describe('US-CLI-DESIGN-SYSTEM: sovrium design-system', () => {
  test(
    'CLI-DESIGN-SYSTEM-001: prints an llms.txt-shaped markdown brief to stdout by default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config file declaring a design system
      const configPath = await createTempConfigFile(DESIGN_CONFIG, 'json')

      try {
        // WHEN: The command runs with no flags
        const result = await captureCliCommand('design-system', [configPath])

        // THEN: It succeeds and writes the brief to stdout.
        //
        // MARKDOWN IS THE DEFAULT, not JSON, because the default consumer is a
        // model reading a context window — the format the command exists for.
        // Piping it into a file or a prompt should need no flag.
        expect(result.exitCode).toBe(0)
        const lines = result.stdout.split('\n').filter((line) => line.trim().length > 0)
        expect(lines[0]).toMatch(/^# \S/)
        expect(lines[1]).toMatch(/^> \S/)

        // AND: The rules an agent must obey are in it
        expect(result.stdout).toContain('Restraint over ornament')
        expect(result.stdout).toContain('No exclamation marks in product chrome.')
        expect(result.stdout).toContain('#6b7f5e')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-002: prints a DTCG JSON document with --format json',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same config
      const configPath = await createTempConfigFile(DESIGN_CONFIG, 'json')

      try {
        // WHEN: The command runs with --format json
        const result = await captureCliCommand('design-system', [configPath, '--format', 'json'])

        // THEN: stdout is parseable JSON in DTCG 2025.10 shape — and ONLY that,
        // so the command can be piped into `jq` without a filter step
        expect(result.exitCode).toBe(0)
        const document = JSON.parse(result.stdout) as Record<string, unknown>

        const colours = document['color'] as Record<
          string,
          { $type: string; $value: { hex?: string } }
        >
        expect(colours['signature']?.$type).toBe('color')
        // The object colour value, not the legacy bare hex string
        expect(typeof colours['signature']?.$value).toBe('object')
        expect(colours['signature']?.$value.hex).toBe('#6b7f5e')

        // AND: The guidance layer rides in the reverse-domain extension key
        expect(document['$extensions']).toHaveProperty(['com.sovrium.design-system'])
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-003: writes to a file with --output, creating parent directories',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config file and a target path inside a directory that does
      // NOT exist yet — `sovrium schema --output` already creates parents, and
      // a sibling command that did not would be a gratuitous difference
      const configPath = await createTempConfigFile(DESIGN_CONFIG, 'json')
      const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ds-'))
      const outputPath = join(outputDir, 'nested', 'DESIGN.md')

      try {
        // WHEN: The command runs with --output
        const result = await captureCliCommand('design-system', [
          configPath,
          '--output',
          outputPath,
        ])

        // THEN: It reports where it wrote, and stdout is NOT the document —
        // one destination per run, so a redirect cannot silently duplicate it
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain(outputPath)
        expect(result.stdout).not.toContain('Restraint over ornament')

        // AND: The file holds the brief
        const written = await readFile(outputPath, 'utf-8')
        expect(written).toMatch(/^# \S/m)
        expect(written).toContain('Restraint over ornament')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outputDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-004: runs offline against a multi-file app.ts config and names its accent',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a committed multi-file `app.ts` declaring the `signature` accent
      // in a sibling design module, and a required secret that IS set in the
      // environment
      //
      // WHEN: The command runs against it with no server and no database
      const result = await captureCliCommand('design-system', [FIXTURE_APP_TS], {
        env: { PAYMENTS_SECRET_KEY: FIXTURE_SECRET },
      })

      // THEN: It produces a non-empty brief naming that accent.
      //
      // This is the spec that proves the command is genuinely offline and
      // resolves an operator-shaped `.ts` config graph from disk, rather than
      // working only against a single inline JSON object.
      expect(result.exitCode).toBe(0)
      expect(result.stdout.length).toBeGreaterThan(0)
      expect(result.stdout).toContain('signature')
      expect(result.stdout).toContain('One accent per viewport')

      // AND: It carries no resolved env value — the same confidentiality bound
      // the HTTP projections hold, asserted on the surface an operator is most
      // likely to paste into a shared context window
      expect(result.stdout).not.toContain(FIXTURE_SECRET)
      expect(result.stdout).not.toContain('sk_live')
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-005: refuses an unknown --format rather than silently defaulting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config
      const configPath = await createTempConfigFile(DESIGN_CONFIG, 'json')

      try {
        // THE POSITIVE CONTROL FIRST: the command EXISTS and succeeds on a
        // supported format. Without it, every assertion below is satisfied by
        // a binary that has no `design-system` command at all — an unknown
        // subcommand also exits 1, so the exit code alone proves nothing.
        const supported = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        expect(supported.exitCode).toBe(0)

        // WHEN: An unsupported format is requested
        const result = await captureCliCommand('design-system', [configPath, '--format', 'yaml'])

        // THEN: It refuses, naming the accepted values.
        //
        // Silently falling back to markdown would be the worse failure: a CI
        // step asking for `yaml` and receiving markdown exits 0 and writes the
        // wrong file, and nobody looks again.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('--format')
        expect(result.stderr).toMatch(/md|markdown/)
        expect(result.stderr).toContain('json')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-006: refuses a config that fails validation instead of exporting a partial system',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config that AppSchema rejects — here the removed `theme`
      // block, which is exactly what an author who has not migrated still has
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'invalid-design-app',
          theme: { colors: { signature: '#6b7f5e' } },
        }),
        'json'
      )

      try {
        // THE POSITIVE CONTROL: the command exists and exits 0 on a VALID
        // config. An unknown subcommand exits 1 too, so without this the
        // refusal assertion below cannot tell "refused the config" from
        // "never had the command".
        const validPath = await createTempConfigFile(DESIGN_CONFIG, 'json')
        try {
          expect((await captureCliCommand('design-system', [validPath])).exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(validPath)
        }

        // WHEN: The command runs
        const result = await captureCliCommand('design-system', [configPath])

        // THEN: It refuses with the decoder's own message.
        //
        // Exporting from an unvalidated config would produce a design system
        // describing an app that cannot boot — handed to an agent, that is a
        // brief for building against a config nobody runs.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`theme` has been removed')
        expect(result.stderr).toContain('`design.colors`')
        expect(result.stdout).not.toMatch(/^# /m)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-007: prints the dark token document with --mode dark, leaving the light output unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a light primary and a dark palette over it
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')

      try {
        // WHEN: The token document is printed with no mode, in light, and in dark
        const unmoded = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        const light = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'light',
        ])
        const dark = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'dark',
        ])

        // THEN: All three succeed
        expect(unmoded.exitCode).toBe(0)
        expect(light.exitCode).toBe(0)
        expect(dark.exitCode).toBe(0)

        // AND: Asking for light by name prints exactly what asking for nothing
        // prints. Tooling that already reads the file is not asked to change,
        // which is why a mode is a flag and not a shape change.
        expect(light.stdout).toBe(unmoded.stdout)

        // AND: The light document still carries the LIGHT palette
        const lightDocument = JSON.parse(unmoded.stdout) as Record<string, unknown>
        const lightColours = lightDocument['color'] as ColourGroup
        expect(lightColours['primary']?.$value.hex).toBe(LIGHT_PRIMARY)

        // AND: The dark document carries the declared dark colours, as DTCG
        // object colours
        const darkDocument = JSON.parse(dark.stdout) as Record<string, unknown>
        const darkColours = darkDocument['color'] as ColourGroup
        expect(darkColours['background']?.$type).toBe('color')
        expect(darkColours['background']?.$value.hex).toBe(DARK_BACKGROUND)
        expect(darkColours['primary']?.$value.hex).toBe(DARK_PRIMARY)

        // AND: The dark palette has left the light document — it no longer
        // rides there as a value the format could not hold
        expect(unmoded.stdout).not.toContain(DARK_BACKGROUND)

        // AND: It is the SAME shape — the same groups, the same colour names —
        // and only colours change: a mode has no other dimension to vary on
        expect(Object.keys(darkDocument).toSorted()).toEqual(Object.keys(lightDocument).toSorted())
        expect(Object.keys(darkColours).toSorted()).toEqual(Object.keys(lightColours).toSorted())
        for (const group of Object.keys(lightDocument).filter((key) => key !== 'color')) {
          expect(darkDocument[group], `the ${group} group changed with the mode`).toEqual(
            lightDocument[group]
          )
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-008: prints the inherited dark palette for an app that declares no dark colours, and refuses an unknown mode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a light palette and no `darkColors` at all,
      // and — as the ORACLE — a config whose LIGHT colours are the inherited
      // dark values. Reading both through the same projection compares
      // colour objects the exporter built itself, rather than re-deriving the
      // DTCG form of an `oklch(...)` string in the spec.
      const configPath = await createTempConfigFile(LIGHT_ONLY_CONFIG, 'json')
      const oraclePath = await createTempConfigFile(
        JSON.stringify({
          name: 'cli-design-system-dark-oracle',
          design: { colors: { ...INHERITED_DARK_COLOR_TOKENS } },
        }),
        'json'
      )

      try {
        // WHEN: The dark document is printed
        const dark = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'dark',
        ])
        const oracle = await captureCliCommand('design-system', [oraclePath, '--format', 'json'])

        // THEN: It succeeds
        expect(dark.exitCode).toBe(0)
        expect(oracle.exitCode).toBe(0)

        // AND: Every shadcn colour role the app left alone carries the inherited
        // dark value. An app with no dark colours still HAS a dark mode — it
        // paints the shadcn dark palette — so an empty or light-valued dark
        // document would describe a theme the app does not paint.
        const darkColours = (JSON.parse(dark.stdout) as Record<string, unknown>)[
          'color'
        ] as ColourGroup
        const oracleColours = (JSON.parse(oracle.stdout) as Record<string, unknown>)[
          'color'
        ] as ColourGroup
        // The declared brand primary, and the text drawn on it, are the two
        // roles the dark scheme does NOT repaint: a brand colour declared for
        // light only keeps its light value in dark (APP-THEME-DARK-COLORS-009),
        // so the document says so rather than naming a colour the app never shows.
        const kept = new Set(['primary', 'primary-foreground'])
        expect(darkColours['primary']?.$value.hex).toBe(LIGHT_PRIMARY)
        const roles = Object.keys(INHERITED_DARK_COLOR_TOKENS).filter((role) => !kept.has(role))
        expect(roles.length).toBeGreaterThan(10)
        for (const role of roles) {
          expect(
            darkColours[role]?.$value,
            `color.${role} is not the inherited dark value`
          ).toEqual(oracleColours[role]?.$value)
        }

        // AND: An unknown mode is refused, naming the two it accepts. Read as
        // light, it would exit 0 and write the wrong file — the reason an
        // unknown `--format` is refused too.
        const unknown = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'sepia',
        ])
        expect(unknown.exitCode).toBe(1)
        expect(unknown.stderr).toContain('--mode')
        expect(unknown.stderr).toContain('light')
        expect(unknown.stderr).toContain('dark')
        expect(unknown.stdout).not.toContain('"color"')
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(oraclePath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-009: refuses --mode unless --format json, since the brief and the bundle already describe both schemes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a dark palette, and a parent directory for a
      // bundle that must NOT be written
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      const outputParent = await mkdtemp(join(tmpdir(), 'sovrium-ds-mode-refusal-'))
      const bundleDir = join(outputParent, 'design-system')

      try {
        // THE POSITIVE CONTROL: `--mode` is a real flag and succeeds where it
        // belongs. Without it, every refusal below is satisfied by a binary
        // that rejects `--mode` everywhere, or has no such flag at all.
        const json = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'dark',
        ])
        expect(json.exitCode).toBe(0)
        expect(json.stdout).toContain(DARK_BACKGROUND)

        // WHEN: `--mode` is given with the default markdown brief, with
        // `--format md` named, and with `--format bundle`
        const unnamed = await captureCliCommand('design-system', [configPath, '--mode', 'dark'])
        const markdown = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'md',
          '--mode',
          'light',
        ])
        const bundle = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'bundle',
          '--mode',
          'dark',
          '--output',
          bundleDir,
        ])

        // THEN: Each is refused with the same sentence, which says what the flag
        // is for and why the other two formats do not take it.
        //
        // Ignoring the flag would be the worse failure: a CI step asking for a dark
        // brief exits 0 holding the two-scheme brief, believes it has a dark-only one,
        // and nobody looks again.
        for (const [label, result] of [
          ['the default brief', unnamed],
          ['--format md', markdown],
          ['--format bundle', bundle],
        ] as const) {
          expect(result.exitCode, `${label} accepted --mode`).toBe(1)
          expect(result.stderr, label).toContain('selects the JSON token document')
          expect(result.stderr, label).toContain(
            'the markdown brief and the bundle describe both schemes'
          )
          expect(result.stdout, `${label} still printed a brief`).not.toMatch(/^# /m)
        }

        // AND: The refused bundle wrote nothing — a half-written directory
        // beside the config is the kind of artefact a later run trusts
        expect(await readdir(outputParent)).toEqual([])
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outputParent, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-010: the markdown brief gives every colour role its light and its dark value side by side',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a light primary and a dark palette over it.
      // The two chromatic dark values cannot come from any default, so a Dark
      // column filled from the light palette or the inherited one fails here.
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')

      try {
        // WHEN: The brief is printed, and — as the ORACLE — both token
        // documents. Reading the expected cells off the documents the exporter
        // built itself means the spec never re-derives the dark cascade.
        const brief = await captureCliCommand('design-system', [configPath])
        const light = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        const dark = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--mode',
          'dark',
        ])
        expect(brief.exitCode).toBe(0)
        expect(light.exitCode).toBe(0)
        expect(dark.exitCode).toBe(0)

        // THEN: The colour table has a Light and a Dark column, in that order,
        // between the token name and its usage rule
        const header = brief.stdout
          .split('\n')
          .find((line) => line.startsWith('| Token |') && line.includes('Pairs with'))
        expect(header).toBe('| Token | Light | Dark | Usage | Pairs with |')

        // AND: A sentence tells the reader what the Dark column is: the colours
        // the app paints under `.dark`
        expect(brief.stdout).toMatch(/Dark column[^\n]*`\.dark`/)

        // AND: There is ONE row per colour role — the dark scheme is a second
        // value of the same role, never a second table or a second row
        const lightColours = (JSON.parse(light.stdout) as Record<string, unknown>)[
          'color'
        ] as ColourValueGroup
        const darkColours = (JSON.parse(dark.stdout) as Record<string, unknown>)[
          'color'
        ] as ColourValueGroup
        const rows = colourTableRows(brief.stdout)
        expect([...rows.keys()].toSorted()).toEqual(Object.keys(lightColours).toSorted())

        // AND: Each row's Light cell is the light document's value and its Dark
        // cell the dark document's — the brief and the token files describe the
        // same two schemes
        for (const [token, cells] of rows) {
          const lightValue = lightColours[token]?.$value
          const darkValue = darkColours[token]?.$value
          expect(lightValue, `${token} is missing from the light document`).toBeDefined()
          expect(darkValue, `${token} is missing from the dark document`).toBeDefined()
          if (lightValue === undefined || darkValue === undefined) continue
          expect(cells.light, `${token} light`).toBe(formatColorValue(lightValue))
          expect(cells.dark, `${token} dark`).toBe(formatColorValue(darkValue))
        }

        // AND: The declared dark colours are the ones painted, and the light
        // primary keeps its own column
        expect(rows.get('background')?.dark).toBe(DARK_BACKGROUND)
        expect(rows.get('primary')).toEqual({ light: LIGHT_PRIMARY, dark: DARK_PRIMARY })
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-011: the markdown brief says, for every radius, spacing, breakpoint and duration step, whether the config declared it or the platform supplied it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app that deliberately uses three radii, one spacing step,
      // one breakpoint and one duration, and inherits every other step
      const configPath = await createTempConfigFile(MEASURE_LADDERS_CONFIG, 'json')

      try {
        // WHEN: The brief is printed, and the token document as the ORACLE of
        // which steps the app ships
        const brief = await captureCliCommand('design-system', [configPath])
        const json = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        expect(brief.exitCode, brief.stderr).toBe(0)
        expect(json.exitCode, json.stderr).toBe(0)
        const document = JSON.parse(json.stdout) as Record<string, Record<string, unknown>>

        for (const [title, group, declared] of MEASURE_LADDERS) {
          const table = measureTable(brief.stdout, title)

          // THEN: The table carries a Provenance column after the value, as
          // the Shadow table does
          expect(table.header, title).toEqual(['Token', 'Value', 'Provenance'])

          // AND: A sentence above the table says what the two words mean
          expect(table.lead, `${title} does not explain its Provenance column`).toMatch(
            /`inherited`/
          )
          expect(table.lead, `${title} does not explain its Provenance column`).toMatch(
            /`declared`/
          )

          // AND: It lists every step the app ships, the inherited ones too
          expect(
            table.rows.map((row) => row[0]).toSorted(),
            `${title} lists other steps than the token document`
          ).toEqual(Object.keys(document[group] ?? {}).toSorted())

          // AND: A step reads `declared` exactly when the config wrote it, and
          // `inherited` otherwise
          for (const [step, , provenance] of table.rows) {
            expect(provenance, `${title} ${step}`).toBe(
              declared.includes(step ?? '') ? 'declared' : 'inherited'
            )
          }
        }

        // AND: The step that contradicts the app's own radius ladder is named
        // as the platform's, not the app's
        const radius = measureTable(brief.stdout, 'Radius tokens')
        expect(radius.rows.find((row) => row[0] === 'base')).toEqual(['base', '4px', 'inherited'])
        expect(radius.rows.find((row) => row[0] === 'sm')).toEqual(['sm', '0.375rem', 'declared'])
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-012: the DTCG document marks every radius, spacing, breakpoint and duration token as declared or inherited under the Sovrium extension key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same app, three radii, one spacing step, one breakpoint
      // and one duration of its own over the platform's ladders
      const configPath = await createTempConfigFile(MEASURE_LADDERS_CONFIG, 'json')

      try {
        // WHEN: The token document is printed, in each mode
        for (const mode of ['light', 'dark'] as const) {
          const result = await captureCliCommand('design-system', [
            configPath,
            '--format',
            'json',
            '--mode',
            mode,
          ])
          expect(result.exitCode, result.stderr).toBe(0)
          const document = JSON.parse(result.stdout) as Record<
            string,
            Record<string, { readonly $extensions?: Record<string, { provenance?: string }> }>
          >

          for (const [title, group, declared] of MEASURE_LADDERS) {
            const tokens = document[group] ?? {}

            // THE POSITIVE CONTROL: the group holds inherited steps as well as
            // declared ones, so a flag on each is a real distinction
            expect(Object.keys(tokens).length, `${mode} ${title}`).toBeGreaterThanOrEqual(
              declared.length
            )

            // THEN: Every token says who chose it, under the extension key a
            // DTCG tool preserves without understanding, and says it truly
            for (const [step, token] of Object.entries(tokens)) {
              expect(
                token.$extensions?.['com.sovrium.design-system']?.provenance,
                `${mode} ${group}.${step}`
              ).toBe(declared.includes(step) ? 'declared' : 'inherited')
            }
          }

          // AND: The radius the app never chose is flagged as the platform's
          expect(
            document['radius']?.['base']?.$extensions?.['com.sovrium.design-system']?.provenance
          ).toBe('inherited')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-013: in an app declaring several languages, the brief names the default language beside the pronoun, and the document carries it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A French-first app that also ships English, addressing the
      // reader as `tu`, with a zone that says `vous`
      const configPath = await createTempConfigFile(BILINGUAL_VOICE_CONFIG, 'json')

      try {
        // WHEN: The brief and the token document are printed
        const brief = await captureCliCommand('design-system', [configPath])
        const json = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        expect(brief.exitCode, brief.stderr).toBe(0)
        expect(json.exitCode, json.stderr).toBe(0)

        // THEN: The instruction says which language it is an instruction for,
        // so an agent writing the English half is not told to say `tu`
        expect(brief.stdout).toContain('- Address the reader as: tu (fr)')

        // AND: A zone's line is qualified the same way: it replaces the app's
        // pronoun in that same language
        expect(brief.stdout).toContain('pronoun: vous (fr)')

        // AND: The structured values stay what the config declares, with the
        // language beside them, since the brief is a projection of this document
        const guidance = guidanceOf(json.stdout)
        expect(guidance['voiceLanguage']).toBe('fr')
        expect(guidance['voice']).toMatchObject({ pronoun: 'tu' })
        expect(guidance['zones']).toContainEqual(
          expect.objectContaining({ zone: 'marketing', voice: { pronoun: 'vous' } })
        )
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-014: an app with one language, or none declared, prints the pronoun bare and names no language',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      for (const config of [FRENCH_ONLY_VOICE_CONFIG, NO_LANGUAGES_VOICE_CONFIG]) {
        // GIVEN: An app with no second language for the pronoun to be misread in
        const configPath = await createTempConfigFile(config, 'json')

        try {
          // WHEN: The brief and the token document are printed
          const brief = await captureCliCommand('design-system', [configPath])
          const json = await captureCliCommand('design-system', [configPath, '--format', 'json'])
          expect(brief.exitCode, brief.stderr).toBe(0)
          expect(json.exitCode, json.stderr).toBe(0)

          // THEN: The line is bare, and no language is invented
          expect(brief.stdout.split('\n')).toContain('- Address the reader as: tu')
          expect(brief.stdout).toMatch(/pronoun: vous \|/)
          expect(guidanceOf(json.stdout)).not.toHaveProperty('voiceLanguage')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-015: --format design-md prints a DESIGN.md with token front matter that decodes, the eight sections in order and the generated marker',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A multi-file config declaring colours, a type ladder and four zones

      // WHEN: The design system is printed as a DESIGN.md
      const result = await captureCliCommand('design-system', [
        join(DESIGN_MD_APP_DIR, 'app.yaml'),
        '--format',
        'design-md',
      ])

      // THEN: It succeeds, and stdout opens with YAML front matter that decodes
      // against the strict seven-key contract, named after the app
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout.startsWith('---\n')).toBe(true)
      const { frontMatter, body } = splitDesignMd(result.stdout)
      expect(frontMatter.name).toBe('harbour-studio')
      expect(frontMatter.description.length).toBeGreaterThan(0)

      // AND: The first thing under the front matter is the generated marker
      const firstLine = body.split('\n').find((line) => line.trim().length > 0)
      expect(firstLine?.startsWith(GENERATED_MARKER)).toBe(true)

      // AND: The body's sections are exactly the eight the format names, in
      // its order and spelled as it spells them, because tools match headings
      const headings = body.split('\n').filter((line) => line.startsWith('## '))
      expect(headings).toEqual(DESIGN_MD_SECTIONS.map((section) => `## ${section.heading}`))

      // AND: Each section closes with its own narrative block, empty when
      // generated, and no block appears twice
      for (const section of DESIGN_MD_SECTIONS) {
        const text = sectionText(body, section.heading)
        expect(text.endsWith(`${narrativeBegin(section.id)}\n${NARRATIVE_END}`), section.id).toBe(
          true
        )
        expect(body.split(narrativeBegin(section.id)).length - 1, section.id).toBe(1)
      }
      expect(body.split(NARRATIVE_END).length - 1).toBe(DESIGN_MD_SECTIONS.length)
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-016: the DESIGN.md colors carry every light colour, and the sidecar gives each its dark value and whether it was declared or inherited',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project, declaring `primary` and `signature` in
      // both schemes and inheriting every other colour from the platform
      const project = await copyDesignMdProject()

      try {
        // WHEN: The DESIGN.md and its sidecar are written beside the config,
        // and the two token documents are read for comparison
        const result = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          join(project.dir, 'DESIGN.md'),
        ])
        expect(result.exitCode, result.stderr).toBe(0)
        const { frontMatter } = splitDesignMd(
          await readFile(join(project.dir, 'DESIGN.md'), 'utf-8')
        )
        const sidecar: DesignMdSidecar = decodeOrThrow(designMdSidecarSchema)(
          JSON.parse(await readFile(join(project.dir, '.impeccable', 'design.json'), 'utf-8'))
        )
        const { light, dark } = await tokenDocumentsOf(project.configPath)

        // THEN: `colors` holds every colour the app paints in light, under its
        // token name, in the notation the token document gives it — and no other
        expect(Object.keys(frontMatter.colors).sort()).toEqual(Object.keys(light).sort())
        for (const [name, token] of Object.entries(light)) {
          expect(frontMatter.colors[name], name).toBe(formatColorValue(token.$value))
        }
        expect(frontMatter.colors['primary']).toBe('#1f4e79')

        // AND: The sidecar describes the same colours, each with the value the
        // app paints under `.dark`
        expect(Object.keys(sidecar.extensions.colorMeta).sort()).toEqual(Object.keys(light).sort())
        for (const [name, token] of Object.entries(dark)) {
          expect(sidecar.extensions.colorMeta[name]?.dark, name).toBe(
            formatColorValue(token.$value)
          )
        }
        expect(sidecar.extensions.colorMeta['primary']?.dark).toBe('#8fb3d9')

        // AND: A declared colour says so and names the key that set it; an
        // inherited one says so and names none
        expect(sidecar.extensions.colorMeta['primary']).toMatchObject({
          provenance: 'declared',
          source: 'design.colors.primary',
        })
        expect(sidecar.extensions.colorMeta['signature']?.provenance).toBe('declared')
        expect(sidecar.extensions.colorMeta['border']?.provenance).toBe('inherited')
        expect(sidecar.extensions.colorMeta['border']?.source).toBeUndefined()
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-017: the DESIGN.md names type rungs by role, display, headline from h1, title from h2, body and label from caption, other rungs by their own names, mono in the sidecar',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project declaring display, h1, h2, lead, body and
      // caption, with `display` set in the Fraunces title face
      const project = await copyDesignMdProject()
      const bareConfigPath = await createTempConfigFile(LIGHT_ONLY_CONFIG, 'json')

      try {
        // WHEN: The DESIGN.md and its sidecar are written
        const result = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          join(project.dir, 'DESIGN.md'),
        ])
        expect(result.exitCode, result.stderr).toBe(0)
        const { typography } = splitDesignMd(
          await readFile(join(project.dir, 'DESIGN.md'), 'utf-8')
        ).frontMatter
        const sidecar = decodeOrThrow(designMdSidecarSchema)(
          JSON.parse(await readFile(join(project.dir, '.impeccable', 'design.json'), 'utf-8'))
        )

        // THEN: The five format roles are read from their rungs, with each
        // rung's own measures
        expect(typography['display']).toMatchObject({
          fontSize: '3.5rem',
          fontWeight: 700,
          lineHeight: 1.05,
        })
        expect(typography['display']?.fontFamily).toContain('Fraunces')
        expect(typography['headline']).toMatchObject({
          fontSize: '2.25rem',
          fontWeight: 600,
          lineHeight: 1.15,
        })
        expect(typography['title']?.fontSize).toBe('1.5rem')
        expect(typography['body']).toMatchObject({ fontSize: '1rem', lineHeight: 1.6 })
        expect(typography['label']).toMatchObject({ fontSize: '0.8125rem', lineHeight: 1.4 })

        // AND: A rung the format has no role for keeps its own name, and no
        // rung appears twice under its Sovrium name
        expect(typography['lead']?.fontSize).toBe('1.25rem')
        expect(Object.keys(typography)).not.toContain('h1')
        expect(Object.keys(typography)).not.toContain('h2')
        expect(Object.keys(typography)).not.toContain('caption')

        // AND: Only the declared rungs appear, and a rung with no face of its own names none: the faces are described in the sidecar
        expect(Object.keys(typography).sort()).toEqual([
          'body',
          'display',
          'headline',
          'label',
          'lead',
          'title',
        ])
        expect(typography['body']?.fontFamily).toBeUndefined()
        expect(sidecar.extensions.typographyMeta['sans']?.fontFamily).toContain('Geist')

        // AND: The sidecar says which rung each renamed role came from, and
        // describes the monospace face no role carries
        expect(sidecar.extensions.typographyMeta['headline']?.rung).toBe('h1')
        expect(sidecar.extensions.typographyMeta['title']?.rung).toBe('h2')
        expect(sidecar.extensions.typographyMeta['label']?.rung).toBe('caption')
        expect(sidecar.extensions.typographyMeta['mono']?.fontFamily).toContain('Geist Mono')

        // AND: An app declaring no rung gets no text role: no size or face the platform chose is passed off as its own
        const bare = await captureCliCommand('design-system', [
          bareConfigPath,
          '--format',
          'design-md',
        ])
        expect(bare.exitCode, bare.stderr).toBe(0)
        const bareTypography = splitDesignMd(bare.stdout).frontMatter.typography
        expect(bareTypography).toEqual({})
      } finally {
        await project.cleanup()
        await cleanupTempConfigFile(bareConfigPath)
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-018: --format design-md --output writes DESIGN.md, then its sidecar beside it, and a PRODUCT.md only when the folder has none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project with no DESIGN.md, sidecar or PRODUCT.md,
      // and a second copy whose PRODUCT.md someone already wrote
      const project = await copyDesignMdProject()
      const recorded = await copyDesignMdProject()
      const ownProductMd = '# Product\n\nHarbour Studio serves its own clients; written by hand.\n'
      await writeFile(join(recorded.dir, 'PRODUCT.md'), ownProductMd, 'utf-8')

      try {
        // WHEN: The DESIGN.md is written beside each config
        const designMdPath = join(project.dir, 'DESIGN.md')
        const result = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          designMdPath,
        ])
        const printed = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
        ])
        const second = await captureCliCommand('design-system', [
          recorded.configPath,
          '--format',
          'design-md',
          '--output',
          join(recorded.dir, 'DESIGN.md'),
        ])

        // THEN: It reports where it wrote, and stdout is not the file
        expect(result.exitCode, result.stderr).toBe(0)
        expect(result.stdout).toContain(designMdPath)
        expect(result.stdout).not.toContain(GENERATED_MARKER)

        // AND: The file is exactly what `--format design-md` prints
        expect(await readFile(designMdPath, 'utf-8')).toBe(printed.stdout)

        // AND: The sidecar sits beside it, decodes, and is never older than the
        // file it extends, so a reader comparing the two never sees it stale
        const sidecarPath = join(project.dir, '.impeccable', 'design.json')
        decodeOrThrow(designMdSidecarSchema)(JSON.parse(await readFile(sidecarPath, 'utf-8')))
        expect((await stat(sidecarPath)).mtimeMs).toBeGreaterThanOrEqual(
          (await stat(designMdPath)).mtimeMs
        )

        // AND: A PRODUCT.md is written where none existed: the product record a
        // design agent reads first, saying what the config says and marking the
        // rest as not recorded rather than inventing it
        const productMd = await readFile(join(project.dir, 'PRODUCT.md'), 'utf-8')
        expect(productMd.startsWith('# Product\n\n<!-- impeccable:product-schema 1 -->\n')).toBe(
          true
        )
        expect(productMd).toContain('## Platform\n\nweb\n')
        expect(sectionText(productMd, 'Stack')).toContain('app.yaml')
        expect(sectionText(productMd, 'Stack')).toContain('shadcn/ui')
        expect(sectionText(productMd, 'Users')).toContain('Not recorded yet')
        expect(sectionText(productMd, 'Product Purpose')).toContain(
          "A small design studio's client portal"
        )
        expect(productMd).not.toMatch(
          /\b(?:DEC|GD)-\d+|\bUS-[A-Z]|\bgit\.(?!example\.)[a-z0-9-]+\.[a-z]{2,}/
        )

        // AND: A PRODUCT.md that already exists is left exactly as it was
        expect(second.exitCode, second.stderr).toBe(0)
        expect(await readFile(join(recorded.dir, 'PRODUCT.md'), 'utf-8')).toBe(ownProductMd)
      } finally {
        await project.cleanup()
        await recorded.cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-019: --output writes one surface brief per zone, naming its page files and the Mode its name or pattern implies, and never replaces a brief',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project, whose four zones each own their page files
      const project = await copyDesignMdProject()
      // AND: An app whose two zones share the one file holding every page
      const sharedPath = await createTempConfigFile(
        JSON.stringify({
          name: 'cli-design-md-one-file-app',
          design: {
            zones: [
              { pattern: '/app/*', zone: 'product' },
              { pattern: 'everything else', zone: 'marketing' },
            ],
          },
          pages: [
            {
              name: 'dashboard',
              path: '/app/dashboard',
              components: [{ type: 'text', element: 'h1', content: 'Your projects' }],
            },
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Design that ships' }],
            },
          ],
        }),
        'json'
      )
      const sharedDir = join(sharedPath, '..')

      try {
        // WHEN: The DESIGN.md is written beside each config
        const result = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          join(project.dir, 'DESIGN.md'),
        ])
        const shared = await captureCliCommand('design-system', [
          sharedPath,
          '--format',
          'design-md',
          '--output',
          join(sharedDir, 'DESIGN.md'),
        ])
        expect(result.exitCode, result.stderr).toBe(0)
        expect(shared.exitCode, shared.stderr).toBe(0)

        // THEN: There is one brief per zone, each named after its slug, and the
        // slug is the zone's first page file, relative to the DESIGN.md folder
        const surfacesDir = join(project.dir, '.impeccable', 'surfaces')
        const files = (await readdir(surfacesDir)).sort()
        expect(files).toEqual([
          'config-pages-dashboard-yaml.md',
          'config-pages-guide-yaml.md',
          'config-pages-home-yaml.md',
          'config-pages-studio-yaml.md',
        ])
        const briefs = new Map(
          await Promise.all(
            files.map(
              async (file) =>
                [
                  file.replace(/\.md$/, ''),
                  await readSurfaceBrief(join(surfacesDir, file)),
                ] as const
            )
          )
        )
        for (const [slug, brief] of briefs) {
          expect(brief.frontMatter.slug).toBe(slug)
          expect(brief.body).toContain('## Scope and mode')
        }

        // AND: A zone named for a product surface is Operate, and lists every
        // file of its pages, the first as its target
        const product = briefs.get('config-pages-dashboard-yaml')
        expect(product?.frontMatter.primary_target).toBe('config/pages/dashboard.yaml')
        expect(product?.frontMatter.related_targets).toEqual(['config/pages/settings.yaml'])
        expect(product?.mode).toBe('Operate')
        expect(product?.body).toContain('product')

        // AND: A zone whose name says nothing is read from its pattern: under
        // `/docs/` it is Read
        expect(briefs.get('config-pages-guide-yaml')?.mode).toBe('Read')

        // AND: A zone named for a persuasive surface is Persuade
        const marketing = briefs.get('config-pages-home-yaml')
        expect(marketing?.mode).toBe('Persuade')
        expect(marketing?.frontMatter.related_targets).toEqual(['config/pages/pricing.yaml'])

        // AND: When neither the name nor the pattern says, the brief says the
        // Mode was not inferred instead of guessing one
        const atelierMode = briefs.get('config-pages-studio-yaml')?.mode
        expect(atelierMode).toMatch(/^not inferred/)
        for (const slug of ['config-pages-dashboard-yaml', 'config-pages-guide-yaml']) {
          decodeOrThrow(surfaceModeSchema)(briefs.get(slug)?.mode)
        }

        // AND: Zones sharing one page file get no brief, and the command says so
        const sharedBriefs = await readdir(join(sharedDir, '.impeccable', 'surfaces')).catch(
          () => []
        )
        expect(sharedBriefs).toEqual([])
        const sharedOutput = `${shared.stdout}\n${shared.stderr}`
        expect(sharedOutput).toContain('product')
        expect(sharedOutput).toContain('marketing')

        // AND: A brief someone completed is never replaced by the next export
        const completedPath = join(surfacesDir, 'config-pages-dashboard-yaml.md')
        const completed = `${await readFile(completedPath, 'utf-8')}\nAudience: studio clients checking a project.\n`
        await writeFile(completedPath, completed, 'utf-8')
        const rerun = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          join(project.dir, 'DESIGN.md'),
        ])
        expect(rerun.exitCode, rerun.stderr).toBe(0)
        expect(await readFile(completedPath, 'utf-8')).toBe(completed)
      } finally {
        await project.cleanup()
        await cleanupTempConfigFile(sharedPath)
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-020: the DESIGN.md components use only the eight properties and name declared tokens, and the body ends with the fixed Do's and Don'ts",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project
      const project = await copyDesignMdProject()

      try {
        // WHEN: The DESIGN.md and its sidecar are written
        const result = await captureCliCommand('design-system', [
          project.configPath,
          '--format',
          'design-md',
          '--output',
          join(project.dir, 'DESIGN.md'),
        ])
        expect(result.exitCode, result.stderr).toBe(0)
        const { frontMatter, body } = splitDesignMd(
          await readFile(join(project.dir, 'DESIGN.md'), 'utf-8')
        )
        const sidecar = decodeOrThrow(designMdSidecarSchema)(
          JSON.parse(await readFile(join(project.dir, '.impeccable', 'design.json'), 'utf-8'))
        )

        // THEN: The front matter draws the shadcn/ui anatomy from the tokens:
        // the primary button is filled with the primary colour
        const components = Object.entries(frontMatter.components)
        expect(components.length).toBeGreaterThan(0)
        expect(frontMatter.components['button-primary']?.backgroundColor).toBe('{colors.primary}')

        // AND: Every component uses only the eight properties the format
        // allows, and every token it names by reference is declared in the file
        const groups: Record<string, Record<string, unknown>> = {
          colors: frontMatter.colors,
          typography: frontMatter.typography,
          rounded: frontMatter.rounded,
          spacing: frontMatter.spacing,
        }
        for (const [name, component] of components) {
          for (const [property, value] of Object.entries(component)) {
            expect(DESIGN_MD_COMPONENT_PROPERTIES as readonly string[], name).toContain(property)
            const reference = /^\{([a-z]+)\.([^{}]+)\}$/.exec(String(value))
            if (reference !== null) {
              expect(
                groups[reference[1] ?? '']?.[reference[2] ?? ''],
                `${name}.${property}`
              ).toBeDefined()
            }
          }
        }

        // AND: The Overview opens by saying what renders the app and on what
        const overview = sectionText(body, 'Overview')
        expect(overview).toContain('rendered by the Sovrium binary')
        expect(overview).toContain('shadcn/ui base-nova on Base UI')

        // AND: The Do's and Don'ts are the fixed text, word for word, then the
        // section's narrative block
        expect(sectionText(body, "Do's and Don'ts")).toBe(
          `${DOS_AND_DONTS}\n\n${narrativeBegin('dos-and-donts')}\n${NARRATIVE_END}`
        )

        // AND: The sidecar carries the same Do's and Don'ts, line for line, and
        // a snippet per component a design tool can render on its own
        expect(sidecar.narrative.dos).toEqual(
          DOS_AND_DONTS.split('\n')
            .filter((line) => line.startsWith('- **Do**'))
            .map((line) => line.slice(2))
        )
        expect(sidecar.narrative.donts).toEqual(
          DOS_AND_DONTS.split('\n')
            .filter((line) => line.startsWith("- **Don't**"))
            .map((line) => line.slice(2))
        )
        expect(sidecar.components.length).toBeGreaterThan(0)
        for (const component of sidecar.components) {
          expect(component.html, component.name).toMatch(/class="ds-[a-z0-9-]+/)
          expect(component.css, component.name).toContain('var(--')
        }
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-021: a second export is byte-identical and keeps the narrative blocks, a DESIGN.md without the marker needs --force, and --mode and --pages are refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A copy of the project, and a folder holding someone's own DESIGN.md
      const project = await copyDesignMdProject()
      const handWritten = await copyDesignMdProject()
      const ownDesignMd = '# Our design\n\nWritten by hand, before any export.\n'
      await writeFile(join(handWritten.dir, 'DESIGN.md'), ownDesignMd, 'utf-8')
      const designMdPath = join(project.dir, 'DESIGN.md')
      const sidecarPath = join(project.dir, '.impeccable', 'design.json')
      try {
        // WHEN: The project is exported twice
        expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)
        const firstDesignMd = await readFile(designMdPath, 'utf-8')
        const firstSidecar = await readFile(sidecarPath, 'utf-8')
        expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)

        // THEN: Both files are the same bytes: no clock, no engine version and
        // no path of this machine in either, so a committed export only changes
        // when the design does
        expect(await readFile(designMdPath, 'utf-8')).toBe(firstDesignMd)
        expect(await readFile(sidecarPath, 'utf-8')).toBe(firstSidecar)
        expect(decodeOrThrow(designMdSidecarSchema)(JSON.parse(firstSidecar)).generatedAt).toBe(
          '1970-01-01T00:00:00Z'
        )
        for (const written of [firstDesignMd, firstSidecar]) {
          expect(written).not.toContain(project.dir)
          expect(written).not.toContain(process.cwd())
        }

        // WHEN: Someone writes inside the Colors narrative block, and the
        // project is exported again
        const emptyColorsBlock = `${narrativeBegin('colors')}\n${NARRATIVE_END}`
        const roles = '### Roles\n\n- **Signature** marks one accent per viewport, never a fill.'
        const completed = firstDesignMd.replace(
          emptyColorsBlock,
          `${narrativeBegin('colors')}\n${roles}\n${NARRATIVE_END}`
        )
        expect(completed).not.toBe(firstDesignMd)
        await writeFile(designMdPath, completed, 'utf-8')
        expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)

        // THEN: What was written inside the block survives, and nothing else moved
        expect(await readFile(designMdPath, 'utf-8')).toBe(completed)

        // WHEN: The export is aimed at a DESIGN.md the command did not write
        const refused = await exportDesignMd(
          handWritten.configPath,
          join(handWritten.dir, 'DESIGN.md')
        )

        // THEN: It is refused, and the file is left as it was
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('--force')
        expect(await readFile(join(handWritten.dir, 'DESIGN.md'), 'utf-8')).toBe(ownDesignMd)

        // AND: With --force it is replaced by a generated one
        const forced = await exportDesignMd(
          handWritten.configPath,
          join(handWritten.dir, 'DESIGN.md'),
          '--force'
        )
        expect(forced.exitCode, forced.stderr).toBe(0)
        expect(await readFile(join(handWritten.dir, 'DESIGN.md'), 'utf-8')).toContain(
          GENERATED_MARKER
        )

        // AND: `--mode` and `--pages` are refused, as for the brief, and a
        // refused export writes nothing
        const fresh = await mkdtemp(join(tmpdir(), 'sovrium-design-md-refused-'))
        try {
          const moded = await exportDesignMd(
            project.configPath,
            join(fresh, 'DESIGN.md'),
            '--mode',
            'dark'
          )
          const paged = await exportDesignMd(
            project.configPath,
            join(fresh, 'DESIGN.md'),
            '--pages'
          )
          expect(moded.exitCode).toBe(1)
          expect(paged.exitCode).toBe(1)
          expect(await readdir(fresh)).toEqual([])
        } finally {
          await rm(fresh, { recursive: true, force: true })
        }
      } finally {
        await project.cleanup()
        await handWritten.cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-022: exports a colour a role defines as the token it paints, in light and dark, and leaves the palette’s own value where a name is in both',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a publisher whose palette declares its brand colour with no dark
      // value, whose ink is defined by a role only, and whose brand role gives
      // the brand colour its dark value
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'publisher',
          design: {
            colors: { brand: '#0b6b6b' },
            colorRoles: {
              ink: { value: '#123d82', dark: '#9fb8e8', usage: 'Body links and rules.' },
              brand: { dark: '#5fd4d4', usage: 'Calls to action.' },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: the design system is exported as tokens, in light and in dark
        const { light, dark } = await tokenDocumentsOf(configPath)

        // THEN: the palette colour is exported with its own value, the control
        expect(light['brand']?.$value.hex).toBe('#0b6b6b')

        // AND: the colour the role defines is a token with the value it paints
        expect(light['ink']?.$value.hex).toBe('#123d82')

        // AND: in dark, the role's dark values are the tokens the site paints
        expect(dark['ink']?.$value.hex).toBe('#9fb8e8')
        expect(dark['brand']?.$value.hex).toBe('#5fd4d4')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test covering the 20 @spec tests above.
  // Multi-config by necessity: the refusal specs each need their own
  // deliberately-wrong input.
  // ==========================================================================
  test(
    'CLI-DESIGN-SYSTEM-REGRESSION: a developer can export the design system beside their config, in either format',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const configPath = await createTempConfigFile(DESIGN_CONFIG, 'json')
      const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ds-regression-'))
      const project = await copyDesignMdProject()
      const designMdPath = join(project.dir, 'DESIGN.md')
      const sidecarPath = join(project.dir, '.impeccable', 'design.json')
      const readWritten = async () => ({
        ...splitDesignMd(await readFile(designMdPath, 'utf-8')),
        sidecar: decodeOrThrow(designMdSidecarSchema)(
          JSON.parse(await readFile(sidecarPath, 'utf-8'))
        ),
      })

      try {
        await test.step('CLI-DESIGN-SYSTEM-001: markdown brief on stdout by default', async () => {
          const result = await captureCliCommand('design-system', [configPath])
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toMatch(/^# \S/m)
          expect(result.stdout).toContain('Restraint over ornament')
        })

        await test.step('CLI-DESIGN-SYSTEM-002: DTCG JSON with --format json', async () => {
          const result = await captureCliCommand('design-system', [configPath, '--format', 'json'])
          expect(result.exitCode).toBe(0)
          const document = JSON.parse(result.stdout) as Record<string, unknown>
          expect(document['$extensions']).toHaveProperty(['com.sovrium.design-system'])
        })

        await test.step('CLI-DESIGN-SYSTEM-003: --output writes the file', async () => {
          const outputPath = join(outputDir, 'nested', 'DESIGN.md')
          const result = await captureCliCommand('design-system', [
            configPath,
            '--output',
            outputPath,
          ])
          expect(result.exitCode).toBe(0)
          expect(await readFile(outputPath, 'utf-8')).toContain('Restraint over ornament')
        })

        await test.step('CLI-DESIGN-SYSTEM-004: runs offline against a multi-file app.ts config and names its accent', async () => {
          const result = await captureCliCommand('design-system', [FIXTURE_APP_TS], {
            env: { PAYMENTS_SECRET_KEY: FIXTURE_SECRET },
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('signature')
          expect(result.stdout).toContain('One accent per viewport')
          expect(result.stdout).not.toContain(FIXTURE_SECRET)
        })

        await test.step('CLI-DESIGN-SYSTEM-005: an unknown --format is refused', async () => {
          const result = await captureCliCommand('design-system', [configPath, '--format', 'yaml'])
          expect(result.exitCode).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-006: an invalid config is refused', async () => {
          const invalidPath = await createTempConfigFile(
            JSON.stringify({
              name: 'invalid-design-app',
              theme: { colors: { signature: '#6b7f5e' } },
            }),
            'json'
          )
          try {
            const result = await captureCliCommand('design-system', [invalidPath])
            expect(result.exitCode).toBe(1)
          } finally {
            await cleanupTempConfigFile(invalidPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-007: --mode dark prints the dark document, light stays unchanged', async () => {
          const darkPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
          try {
            const unmoded = await captureCliCommand('design-system', [darkPath, '--format', 'json'])
            const light = await captureCliCommand('design-system', [
              darkPath,
              '--format',
              'json',
              '--mode',
              'light',
            ])
            const dark = await captureCliCommand('design-system', [
              darkPath,
              '--format',
              'json',
              '--mode',
              'dark',
            ])
            expect(dark.exitCode).toBe(0)
            expect(light.stdout).toBe(unmoded.stdout)
            expect(unmoded.stdout).not.toContain(DARK_BACKGROUND)
            const darkColours = (JSON.parse(dark.stdout) as Record<string, unknown>)[
              'color'
            ] as ColourGroup
            expect(darkColours['background']?.$value.hex).toBe(DARK_BACKGROUND)
            expect(darkColours['primary']?.$value.hex).toBe(DARK_PRIMARY)
          } finally {
            await cleanupTempConfigFile(darkPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-008: an app with no dark colours gets the inherited dark palette; an unknown mode is refused', async () => {
          const lightOnlyPath = await createTempConfigFile(LIGHT_ONLY_CONFIG, 'json')
          try {
            const dark = await captureCliCommand('design-system', [
              lightOnlyPath,
              '--format',
              'json',
              '--mode',
              'dark',
            ])
            expect(dark.exitCode).toBe(0)
            const darkColours = (JSON.parse(dark.stdout) as Record<string, unknown>)[
              'color'
            ] as ColourGroup
            expect(darkColours['primary']?.$value.hex).toBe(LIGHT_PRIMARY)
            expect(darkColours['background']?.$value).toBeDefined()
            const unknown = await captureCliCommand('design-system', [
              lightOnlyPath,
              '--format',
              'json',
              '--mode',
              'sepia',
            ])
            expect(unknown.exitCode).toBe(1)
            expect(unknown.stderr).toContain('--mode')
          } finally {
            await cleanupTempConfigFile(lightOnlyPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-009: --mode is refused outside --format json, and a refused bundle writes nothing', async () => {
          const darkPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
          const bundleDir = join(outputDir, 'refused-bundle')
          try {
            const markdown = await captureCliCommand('design-system', [darkPath, '--mode', 'dark'])
            const bundle = await captureCliCommand('design-system', [
              darkPath,
              '--format',
              'bundle',
              '--mode',
              'dark',
              '--output',
              bundleDir,
            ])
            for (const result of [markdown, bundle]) {
              expect(result.exitCode).toBe(1)
              expect(result.stderr).toContain(
                'the markdown brief and the bundle describe both schemes'
              )
            }
            expect(await readdir(outputDir)).not.toContain('refused-bundle')
          } finally {
            await cleanupTempConfigFile(darkPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-010: the brief gives each colour role its light and dark value on one row', async () => {
          const darkPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
          try {
            const brief = await captureCliCommand('design-system', [darkPath])
            expect(brief.exitCode).toBe(0)
            expect(brief.stdout).toContain('| Token | Light | Dark | Usage | Pairs with |')
            expect(brief.stdout).toMatch(/Dark column[^\n]*`\.dark`/)
            const rows = colourTableRows(brief.stdout)
            expect(rows.get('background')?.dark).toBe(DARK_BACKGROUND)
            expect(rows.get('primary')).toEqual({ light: LIGHT_PRIMARY, dark: DARK_PRIMARY })
          } finally {
            await cleanupTempConfigFile(darkPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-022: a colour a role defines is the token it paints, in light and dark, and the palette keeps its own value', async () => {
          const rolePath = await createTempConfigFile(
            JSON.stringify({
              name: 'publisher',
              design: {
                colors: { brand: '#0b6b6b' },
                colorRoles: {
                  ink: { value: '#123d82', dark: '#9fb8e8', usage: 'Body links and rules.' },
                  brand: { dark: '#5fd4d4', usage: 'Calls to action.' },
                },
              },
            }),
            'json'
          )
          try {
            const { light, dark } = await tokenDocumentsOf(rolePath)
            expect(light['brand']?.$value.hex).toBe('#0b6b6b')
            expect(light['ink']?.$value.hex).toBe('#123d82')
            expect(dark['ink']?.$value.hex).toBe('#9fb8e8')
            expect(dark['brand']?.$value.hex).toBe('#5fd4d4')
          } finally {
            await cleanupTempConfigFile(rolePath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-013: several languages name the default beside the pronoun', async () => {
          const voicePath = await createTempConfigFile(BILINGUAL_VOICE_CONFIG, 'json')
          try {
            const brief = await captureCliCommand('design-system', [voicePath])
            const json = await captureCliCommand('design-system', [voicePath, '--format', 'json'])
            expect(brief.exitCode, brief.stderr).toBe(0)
            expect(json.exitCode, json.stderr).toBe(0)
            expect(brief.stdout).toContain('- Address the reader as: tu (fr)')
            expect(brief.stdout).toContain('pronoun: vous (fr)')
            const guidance = guidanceOf(json.stdout)
            expect(guidance['voiceLanguage']).toBe('fr')
            expect(guidance['voice']).toMatchObject({ pronoun: 'tu' })
            expect(guidance['zones']).toContainEqual(
              expect.objectContaining({ zone: 'marketing', voice: { pronoun: 'vous' } })
            )
          } finally {
            await cleanupTempConfigFile(voicePath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-014: one language or none prints the pronoun bare', async () => {
          for (const config of [FRENCH_ONLY_VOICE_CONFIG, NO_LANGUAGES_VOICE_CONFIG]) {
            const voicePath = await createTempConfigFile(config, 'json')
            try {
              const brief = await captureCliCommand('design-system', [voicePath])
              expect(brief.exitCode, brief.stderr).toBe(0)
              expect(brief.stdout.split('\n')).toContain('- Address the reader as: tu')
              expect(brief.stdout).toMatch(/pronoun: vous \|/)
            } finally {
              await cleanupTempConfigFile(voicePath)
            }
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-011 + CLI-DESIGN-SYSTEM-012: every radius, spacing, breakpoint and duration step says who chose it, in the brief and in both token documents', async () => {
          const laddersPath = await createTempConfigFile(MEASURE_LADDERS_CONFIG, 'json')
          try {
            const brief = await captureCliCommand('design-system', [laddersPath])
            expect(brief.exitCode, brief.stderr).toBe(0)
            for (const mode of ['light', 'dark'] as const) {
              const json = await captureCliCommand('design-system', [
                laddersPath,
                '--format',
                'json',
                '--mode',
                mode,
              ])
              expect(json.exitCode, json.stderr).toBe(0)
              const document = JSON.parse(json.stdout) as Record<
                string,
                Record<string, { readonly $extensions?: Record<string, { provenance?: string }> }>
              >
              for (const [title, group, declared] of MEASURE_LADDERS) {
                const tokens = document[group] ?? {}
                for (const [step, token] of Object.entries(tokens)) {
                  expect(
                    token.$extensions?.['com.sovrium.design-system']?.provenance,
                    `${mode} ${group}.${step}`
                  ).toBe(declared.includes(step) ? 'declared' : 'inherited')
                }
                if (mode === 'dark') continue
                const table = measureTable(brief.stdout, title)
                expect(table.header, title).toEqual(['Token', 'Value', 'Provenance'])
                expect(table.lead, title).toMatch(
                  /`inherited`[\s\S]*`declared`|`declared`[\s\S]*`inherited`/
                )
                expect(table.rows.map((row) => row[0]).toSorted(), title).toEqual(
                  Object.keys(tokens).toSorted()
                )
                for (const [step, , provenance] of table.rows) {
                  expect(provenance, `${title} ${step}`).toBe(
                    declared.includes(step ?? '') ? 'declared' : 'inherited'
                  )
                }
              }
            }
            const radius = measureTable(brief.stdout, 'Radius tokens')
            expect(radius.rows.find((row) => row[0] === 'base')).toEqual([
              'base',
              '4px',
              'inherited',
            ])
          } finally {
            await cleanupTempConfigFile(laddersPath)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-015: --format design-md prints token front matter, the marker and the eight sections', async () => {
          const result = await captureCliCommand('design-system', [
            project.configPath,
            '--format',
            'design-md',
          ])
          expect(result.exitCode, result.stderr).toBe(0)
          const { frontMatter, body } = splitDesignMd(result.stdout)
          expect(frontMatter.name).toBe('harbour-studio')
          const firstLine = body.split('\n').find((line) => line.trim().length > 0)
          expect(firstLine?.startsWith(GENERATED_MARKER)).toBe(true)
          expect(body.split('\n').filter((line) => line.startsWith('## '))).toEqual(
            DESIGN_MD_SECTIONS.map((section) => `## ${section.heading}`)
          )
          for (const section of DESIGN_MD_SECTIONS) {
            expect(
              sectionText(body, section.heading).endsWith(
                `${narrativeBegin(section.id)}\n${NARRATIVE_END}`
              ),
              section.id
            ).toBe(true)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-018: --output writes DESIGN.md, then its sidecar, and a PRODUCT.md only where none exists', async () => {
          const recorded = await copyDesignMdProject()
          const ownProductMd = '# Product\n\nWritten by hand.\n'
          await writeFile(join(recorded.dir, 'PRODUCT.md'), ownProductMd, 'utf-8')
          try {
            const result = await exportDesignMd(project.configPath, designMdPath)
            expect(result.exitCode, result.stderr).toBe(0)
            expect(result.stdout).toContain(designMdPath)
            expect(result.stdout).not.toContain(GENERATED_MARKER)
            const printed = await captureCliCommand('design-system', [
              project.configPath,
              '--format',
              'design-md',
            ])
            expect(await readFile(designMdPath, 'utf-8')).toBe(printed.stdout)
            expect((await stat(sidecarPath)).mtimeMs).toBeGreaterThanOrEqual(
              (await stat(designMdPath)).mtimeMs
            )
            const productMd = await readFile(join(project.dir, 'PRODUCT.md'), 'utf-8')
            expect(
              productMd.startsWith('# Product\n\n<!-- impeccable:product-schema 1 -->\n')
            ).toBe(true)
            expect(sectionText(productMd, 'Product Purpose')).toContain(
              "A small design studio's client portal"
            )
            const second = await exportDesignMd(
              recorded.configPath,
              join(recorded.dir, 'DESIGN.md')
            )
            expect(second.exitCode, second.stderr).toBe(0)
            expect(await readFile(join(recorded.dir, 'PRODUCT.md'), 'utf-8')).toBe(ownProductMd)
          } finally {
            await recorded.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-016: colors carry every light colour; the sidecar gives its dark value and provenance', async () => {
          const { frontMatter, sidecar } = await readWritten()
          const { light, dark } = await tokenDocumentsOf(project.configPath)
          expect(Object.keys(frontMatter.colors).sort()).toEqual(Object.keys(light).sort())
          for (const [name, token] of Object.entries(light)) {
            expect(frontMatter.colors[name], name).toBe(formatColorValue(token.$value))
          }
          for (const [name, token] of Object.entries(dark)) {
            expect(sidecar.extensions.colorMeta[name]?.dark, name).toBe(
              formatColorValue(token.$value)
            )
          }
          expect(sidecar.extensions.colorMeta['primary']).toMatchObject({
            dark: '#8fb3d9',
            provenance: 'declared',
            source: 'design.colors.primary',
          })
          expect(sidecar.extensions.colorMeta['border']?.provenance).toBe('inherited')
          expect(sidecar.extensions.colorMeta['border']?.source).toBeUndefined()
        })

        await test.step('CLI-DESIGN-SYSTEM-017: type rungs are named by role, faces in the sidecar, and a bare app gets no text role', async () => {
          const { frontMatter, sidecar } = await readWritten()
          const { typography } = frontMatter
          expect(typography['display']).toMatchObject({ fontSize: '3.5rem', fontWeight: 700 })
          expect(typography['display']?.fontFamily).toContain('Fraunces')
          expect(typography['headline']?.fontSize).toBe('2.25rem')
          expect(typography['title']?.fontSize).toBe('1.5rem')
          expect(typography['label']?.fontSize).toBe('0.8125rem')
          expect(typography['lead']?.fontSize).toBe('1.25rem')
          expect(typography['body']?.fontFamily).toBeUndefined()
          expect(Object.keys(typography)).not.toContain('h1')
          expect(sidecar.extensions.typographyMeta['sans']?.fontFamily).toContain('Geist')
          expect(sidecar.extensions.typographyMeta['headline']?.rung).toBe('h1')
          expect(sidecar.extensions.typographyMeta['mono']?.fontFamily).toContain('Geist Mono')
          const barePath = await createTempConfigFile(LIGHT_ONLY_CONFIG, 'json')
          try {
            const bare = await captureCliCommand('design-system', [
              barePath,
              '--format',
              'design-md',
            ])
            expect(bare.exitCode, bare.stderr).toBe(0)
            const bareTypography = splitDesignMd(bare.stdout).frontMatter.typography
            expect(bareTypography).toEqual({})
          } finally {
            await cleanupTempConfigFile(barePath)
          }
        })

        await test.step("CLI-DESIGN-SYSTEM-020: components use the eight properties and declared tokens; the Do's and Don'ts are fixed", async () => {
          const { frontMatter, body, sidecar } = await readWritten()
          expect(frontMatter.components['button-primary']?.backgroundColor).toBe('{colors.primary}')
          const groups: Record<string, Record<string, unknown>> = {
            colors: frontMatter.colors,
            typography: frontMatter.typography,
            rounded: frontMatter.rounded,
            spacing: frontMatter.spacing,
          }
          for (const [name, component] of Object.entries(frontMatter.components)) {
            for (const [property, value] of Object.entries(component)) {
              expect(DESIGN_MD_COMPONENT_PROPERTIES as readonly string[], name).toContain(property)
              const reference = /^\{([a-z]+)\.([^{}]+)\}$/.exec(String(value))
              if (reference !== null) {
                expect(groups[reference[1] ?? '']?.[reference[2] ?? ''], name).toBeDefined()
              }
            }
          }
          expect(sectionText(body, 'Overview')).toContain('shadcn/ui base-nova on Base UI')
          expect(sectionText(body, "Do's and Don'ts")).toBe(
            `${DOS_AND_DONTS}\n\n${narrativeBegin('dos-and-donts')}\n${NARRATIVE_END}`
          )
          expect(sidecar.narrative.dos?.length).toBeGreaterThan(0)
          for (const component of sidecar.components) {
            expect(component.html, component.name).toMatch(/class="ds-[a-z0-9-]+/)
            expect(component.css, component.name).toContain('var(--')
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-019: one surface brief per zone with its files and Mode, none for shared files, never replaced', async () => {
          const surfacesDir = join(project.dir, '.impeccable', 'surfaces')
          expect((await readdir(surfacesDir)).sort()).toEqual([
            'config-pages-dashboard-yaml.md',
            'config-pages-guide-yaml.md',
            'config-pages-home-yaml.md',
            'config-pages-studio-yaml.md',
          ])
          const product = await readSurfaceBrief(
            join(surfacesDir, 'config-pages-dashboard-yaml.md')
          )
          expect(product.frontMatter.primary_target).toBe('config/pages/dashboard.yaml')
          expect(product.frontMatter.related_targets).toEqual(['config/pages/settings.yaml'])
          expect(product.mode).toBe('Operate')
          expect(
            (await readSurfaceBrief(join(surfacesDir, 'config-pages-guide-yaml.md'))).mode
          ).toBe('Read')
          expect(
            (await readSurfaceBrief(join(surfacesDir, 'config-pages-home-yaml.md'))).mode
          ).toBe('Persuade')
          expect(
            (await readSurfaceBrief(join(surfacesDir, 'config-pages-studio-yaml.md'))).mode
          ).toMatch(/^not inferred/)
          const sharedPath = await createTempConfigFile(
            JSON.stringify({
              name: 'cli-design-md-one-file-app',
              design: {
                zones: [
                  { pattern: '/app/*', zone: 'product' },
                  { pattern: 'everything else', zone: 'marketing' },
                ],
              },
              pages: [
                { name: 'dashboard', path: '/app/dashboard', components: [] },
                { name: 'home', path: '/', components: [] },
              ],
            }),
            'json'
          )
          try {
            const sharedDir = join(sharedPath, '..')
            const shared = await exportDesignMd(sharedPath, join(sharedDir, 'DESIGN.md'))
            expect(shared.exitCode, shared.stderr).toBe(0)
            expect(
              await readdir(join(sharedDir, '.impeccable', 'surfaces')).catch(() => [])
            ).toEqual([])
            expect(`${shared.stdout}\n${shared.stderr}`).toContain('marketing')
          } finally {
            await cleanupTempConfigFile(sharedPath)
          }
          const completedPath = join(surfacesDir, 'config-pages-dashboard-yaml.md')
          const completed = `${await readFile(completedPath, 'utf-8')}\nAudience: studio clients.\n`
          await writeFile(completedPath, completed, 'utf-8')
          expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)
          expect(await readFile(completedPath, 'utf-8')).toBe(completed)
        })

        await test.step('CLI-DESIGN-SYSTEM-021: reruns are byte-identical and keep the narrative; a foreign DESIGN.md needs --force; --mode and --pages are refused', async () => {
          const firstDesignMd = await readFile(designMdPath, 'utf-8')
          const firstSidecar = await readFile(sidecarPath, 'utf-8')
          expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)
          expect(await readFile(designMdPath, 'utf-8')).toBe(firstDesignMd)
          expect(await readFile(sidecarPath, 'utf-8')).toBe(firstSidecar)
          expect(firstSidecar).not.toContain(project.dir)
          const completed = firstDesignMd.replace(
            `${narrativeBegin('colors')}\n${NARRATIVE_END}`,
            `${narrativeBegin('colors')}\n### Roles\n\n- **Signature** marks one accent.\n${NARRATIVE_END}`
          )
          await writeFile(designMdPath, completed, 'utf-8')
          expect((await exportDesignMd(project.configPath, designMdPath)).exitCode).toBe(0)
          expect(await readFile(designMdPath, 'utf-8')).toBe(completed)
          const handWritten = join(outputDir, 'hand-written', 'DESIGN.md')
          await mkdir(dirname(handWritten), { recursive: true })
          await writeFile(handWritten, '# Our design\n', 'utf-8')
          const refused = await exportDesignMd(project.configPath, handWritten)
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--force')
          expect(await readFile(handWritten, 'utf-8')).toBe('# Our design\n')
          expect((await exportDesignMd(project.configPath, handWritten, '--force')).exitCode).toBe(
            0
          )
          expect(await readFile(handWritten, 'utf-8')).toContain(GENERATED_MARKER)
          const fresh = join(outputDir, 'refused')
          await mkdir(fresh)
          const moded = await exportDesignMd(
            project.configPath,
            join(fresh, 'DESIGN.md'),
            '--mode',
            'dark'
          )
          const paged = await exportDesignMd(
            project.configPath,
            join(fresh, 'DESIGN.md'),
            '--pages'
          )
          expect(moded.exitCode).toBe(1)
          expect(paged.exitCode).toBe(1)
          expect(await readdir(fresh)).toEqual([])
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outputDir, { recursive: true, force: true })
        await project.cleanup()
      }
    }
  )
})
