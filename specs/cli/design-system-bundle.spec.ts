/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  componentKitManifestSchema,
  designSystemBundleManifestSchema,
} from '@/domain/models/api/admin/design-system'
import { INHERITED_DARK_COLOR_TOKENS } from '@/domain/models/app/design/inherited-tokens'
import {
  CATALOG_COMPONENT_CATEGORIES,
  EXCLUDED_TYPES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium design-system --format bundle`
 *
 * Source: docs/user-stories/as-developer/cli/design-system-bundle.md
 *
 * The portable bundle: one directory holding the brief, an `llms.txt`, the
 * DTCG token documents for both colour modes with their resolver, the shadcn
 * theme CSS and a Tailwind `@theme`, and a rendered component kit — written
 * offline, beside the config, for a design tool or an assistant to import.
 *
 * Its own file because the story is its own: the bundle is a different
 * deliverable from the two single-document formats `design-system.spec.ts`
 * covers, and the progress gate maps this story to this path. No server is
 * booted here — every test runs the CLI against a temp config.
 */

/** The dark background and primaries the bundle specs follow. Chromatic, so no default can produce them. */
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

/** A token document's colour group, keyed by token name. */
type ColourGroup = Record<string, { readonly $type: string; readonly $value: { hex?: string } }>

/** Every component type the catalogue publishes, derived so a new type is expected on the next run. */
const ALL_CATALOGUED_TYPES: readonly string[] = CATALOG_COMPONENT_CATEGORIES.flatMap((category) =>
  catalogedTypesOf(category)
)

/** The files the bundle layout promises, whatever the config declares. */
const BUNDLE_LAYOUT = [
  'DESIGN.md',
  'llms.txt',
  'tokens/base.tokens.json',
  'tokens/dark.tokens.json',
  'tokens/sovrium.resolver.json',
  'css/theme.css',
  'css/tailwind.css',
  'components/manifest.json',
  'components/kit.css',
  'components/index.html',
] as const

/** Every file under a directory, as `/`-separated paths relative to it, sorted. */
const listFiles = async (root: string): Promise<readonly string[]> => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(root.length + 1)
        .replaceAll('\\', '/')
    )
    .toSorted()
}

/** The SHA-256 of a file, lower-case hex. */
const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** The flat `selector { declarations }` blocks of a stylesheet, nested at-rules unwrapped. */
const cssBlocks = (css: string): readonly { readonly selector: string; readonly body: string }[] =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? '').trim(),
    body: match[2] ?? '',
  }))

/** Export the bundle of a config into a fresh directory, returning that directory. */
const exportBundle = async (
  configPath: string,
  options?: { readonly env?: Record<string, string> }
): Promise<{
  readonly dir: string
  readonly result: Awaited<ReturnType<typeof captureCliCommand>>
}> => {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-ds-bundle-'))
  const dir = join(parent, 'design-system')
  const result = await captureCliCommand(
    'design-system',
    [configPath, '--format', 'bundle', '--output', dir],
    options
  )
  return { dir, result }
}

/** The bytes of the brand's self-hosted faces: compared byte for byte, so any unique bytes do. */
const BRAND_SANS_BYTES = 'quayside-sans-woff2-v1'
const BRAND_MONO_BYTES = 'quayside-mono-woff2-v1'

/** The brand stylesheet `public/` serves, its faces addressed from the site root. */
const BRAND_STYLESHEET = `@font-face {
  font-family: 'Quayside Sans';
  src: url('/fonts/quayside-sans.woff2') format('woff2');
  font-weight: 100 900;
}
@font-face {
  font-family: 'Quayside Mono';
  src: url('/fonts/quayside-mono.woff2') format('woff2');
  font-weight: 400;
}
`

/** A config whose `faces` are each self-hosted through the brand stylesheet. */
const brandedConfig = (faces: Readonly<Record<string, string>>): string =>
  JSON.stringify({
    name: 'cli-design-system-branded-app',
    design: {
      colors: { primary: LIGHT_PRIMARY },
      typeScale: {
        families: Object.fromEntries(
          Object.entries(faces).map(([face, family]) => [
            face,
            {
              family,
              fallback: face === 'mono' ? 'monospace' : 'sans-serif',
              url: '/assets/brand.css',
            },
          ])
        ),
      },
    },
  })

/** Write the brand stylesheet and its two face files into the config's `public/`. */
const writeBrandFaces = async (configPath: string): Promise<void> => {
  const publicDir = join(dirname(configPath), 'public')
  await mkdir(join(publicDir, 'assets'), { recursive: true })
  await mkdir(join(publicDir, 'fonts'), { recursive: true })
  await writeFile(join(publicDir, 'assets', 'brand.css'), BRAND_STYLESHEET, 'utf-8')
  await writeFile(join(publicDir, 'fonts', 'quayside-sans.woff2'), BRAND_SANS_BYTES, 'utf-8')
  await writeFile(join(publicDir, 'fonts', 'quayside-mono.woff2'), BRAND_MONO_BYTES, 'utf-8')
}

/** The `url(…)` targets of every `@font-face` rule of a stylesheet naming a family. */
const faceSources = (css: string, family: string): readonly string[] =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)]
    .map((match) => match[1] ?? '')
    .filter((body) => body.includes(family))
    .flatMap((body) =>
      [...body.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((url) => url[1] ?? '')
    )

/** A spaced em dash, written as the character or as an HTML entity. */
const SPACED_EM_DASH = /\s(?:—|&mdash;|&#8212;|&#x2014;)\s/i

/** The bytes of a self-hosted IBM Plex face, and the stylesheet that loads it. */
const PLEX_SANS_BYTES = 'plex-sans-woff2-v1'
const PLEX_STYLESHEET = `@font-face {
  font-family: 'IBM Plex Sans';
  src: url('/fonts/plex-sans.woff2') format('woff2');
  font-weight: 400;
}
`

/** A stylesheet with its `@font-face` rules taken out: what is left is what resolves a face. */
const withoutFaceRules = (css: string): string => css.replaceAll(/@font-face\s*\{[^}]*\}/g, '')

/** The families a stylesheet declares an `@font-face` for, each once. */
const declaredFaceFamilies = (css: string): readonly string[] => [
  ...new Set(
    [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap((match) => {
      const family = /font-family\s*:\s*["']?([^;"']+)/i.exec(match[1] ?? '')?.[1]?.trim()
      return family === undefined ? [] : [family]
    })
  ),
]

/**
 * The bundle files a stylesheet's faces for `family` point at, relative to the
 * bundle. A source that is absolute, remote, or climbs out of the bundle
 * resolves to nothing, since it is not a file a designer is handed.
 */
const carriedFaceFiles = async (
  dir: string,
  stylesheet: string,
  family: string
): Promise<readonly (string | undefined)[]> => {
  const css = await readFile(join(dir, stylesheet), 'utf-8')
  return faceSources(css, family).map((source) => {
    if (/^(?:[a-z]+:|\/)/i.test(source)) return undefined
    const resolved = posix.normalize(posix.join(posix.dirname(stylesheet), source))
    return resolved.startsWith('../') ? undefined : resolved
  })
}

/**
 * A docs site whose brand colours its code (`-015` to `-018`): four of the
 * seven syntax roles named after a colour token, each legible on the code block
 * in both schemes, and `constant`, `function`, `variable` left to the default
 * pair. The same palette without `design.code` is the control.
 */
const BRAND_CODE_COLORS = {
  primary: '#3b82f6',
  clay: '#9a3b1f',
  forest: '#2f6b4f',
  lichen: '#4a6b5c',
  iris: '#5b4a8a',
} as const
const BRAND_CODE_DARK_COLORS = {
  clay: '#f0a487',
  forest: '#86c9a5',
  lichen: '#a8b5ad',
  iris: '#b7a6e6',
} as const
const BRAND_CODE_TOKENS = {
  comment: 'lichen',
  keyword: 'clay',
  string: 'forest',
  tag: 'iris',
} as const
const ROLES_LEFT_OUT = ['constant', 'function', 'variable'] as const

/** The docs site's config, with `design.code` or without it. */
const codeColouredConfig = (withCode: boolean): string =>
  JSON.stringify({
    name: 'atelier-verdier-docs',
    design: {
      colorScheme: 'system',
      colors: BRAND_CODE_COLORS,
      darkColors: BRAND_CODE_DARK_COLORS,
      ...(withCode && { code: { tokens: BRAND_CODE_TOKENS } }),
    },
  })

/** A token document, read loosely: the groups a code-role export touches. */
type CodeTokenDocument = Record<string, unknown> & {
  readonly color: ColourGroup
  readonly code?: Record<string, { readonly $type: string; readonly $value: string }>
}

/** The token document of one mode, parsed. */
const readTokenDocument = async (dir: string, mode: 'base' | 'dark'): Promise<CodeTokenDocument> =>
  JSON.parse(await readFile(join(dir, `tokens/${mode}.tokens.json`), 'utf-8')) as CodeTokenDocument

/** The `## <title>` section of a markdown brief, up to the next `## `, or `undefined`. */
const markdownSection = (markdown: string, title: string): string | undefined => {
  const start = markdown.indexOf(`\n## ${title}\n`)
  if (start === -1) return undefined
  const end = markdown.indexOf('\n## ', start + 1)
  return markdown.slice(start + 1, end === -1 ? undefined : end + 1)
}

/** A stylesheet's lines with every code-role line taken out and blank runs collapsed. */
const withoutCodeRoleLines = (css: string): string =>
  css
    .split('\n')
    .filter((line) => !/--code-|\.tok-/.test(line))
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')

test.describe('US-CLI-DESIGN-SYSTEM-BUNDLE: sovrium design-system --format bundle', () => {
  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-001: writes the bundle with --format bundle, every manifest entry matching its file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a dark palette, and an output directory that
      // does not exist yet
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir

        // THEN: It succeeds and reports where it wrote, printing no document
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain(dir)
        expect(result.stdout).not.toContain('Restraint over ornament')

        // AND: The manifest decodes against its contract and names the app and
        // both colour modes
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf-8'))
        )
        expect(manifest.app.name).toBe('cli-design-system-dark-app')
        expect([...manifest.modes].toSorted()).toEqual(['dark', 'light'])

        // AND: Every file the layout promises is there and listed
        const listed = manifest.files.map((file) => file.path)
        for (const path of BUNDLE_LAYOUT) {
          expect(listed, `${path} is not in the manifest`).toContain(path)
        }

        // AND: The manifest is the bundle's own checksum. Every entry's size and
        // SHA-256 match the bytes on disk, and every file on disk but the
        // manifest itself is listed — a file the manifest does not know about
        // is one a consumer cannot verify.
        for (const file of manifest.files) {
          const bytes = new Uint8Array(await readFile(join(dir, file.path)))
          expect(bytes.byteLength, `${file.path} size`).toBe(file.bytes)
          expect(sha256Of(bytes), `${file.path} digest`).toBe(file.sha256)
        }
        expect((await listFiles(dir)).filter((path) => path !== 'manifest.json')).toEqual(
          [...listed].toSorted()
        )

        // AND: The light tokens are byte for byte the `--format json` document,
        // and the brief is the `--format md` brief. One builder, so the bundle
        // cannot describe a different design system than the two exports do.
        const json = await captureCliCommand('design-system', [configPath, '--format', 'json'])
        const markdown = await captureCliCommand('design-system', [configPath])
        expect((await readFile(join(dir, 'tokens/base.tokens.json'), 'utf-8')).trimEnd()).toBe(
          json.stdout.trimEnd()
        )
        expect((await readFile(join(dir, 'DESIGN.md'), 'utf-8')).trimEnd()).toBe(
          markdown.stdout.trimEnd()
        )

        // AND: The dark tokens carry the declared dark colour, and the resolver
        // names both mode documents
        const darkDocument = JSON.parse(
          await readFile(join(dir, 'tokens/dark.tokens.json'), 'utf-8')
        ) as Record<string, unknown>
        expect((darkDocument['color'] as ColourGroup)['background']?.$value.hex).toBe(
          DARK_BACKGROUND
        )
        const resolver = await readFile(join(dir, 'tokens/sovrium.resolver.json'), 'utf-8')
        expect(() => JSON.parse(resolver)).not.toThrow()
        expect(resolver).toContain('base.tokens.json')
        expect(resolver).toContain('dark.tokens.json')
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-002: refuses a non-empty output directory without --force, touching nothing in it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config, and an output directory that already holds a
      // file of the operator's own
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-ds-occupied-'))
      const occupied = join(parent, 'design-system')
      await mkdir(occupied, { recursive: true })
      await writeFile(join(occupied, 'notes.txt'), 'keep me', 'utf-8')

      try {
        // THE POSITIVE CONTROL FIRST: the command exists and exports into a
        // fresh directory. An unknown flag or subcommand also exits 1, so
        // without this the refusal below proves nothing.
        const fresh = await exportBundle(configPath)
        expect(fresh.result.exitCode).toBe(0)
        await rm(dirname(fresh.dir), { recursive: true, force: true })

        // WHEN: The bundle is exported into the occupied directory
        const refused = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'bundle',
          '--output',
          occupied,
        ])

        // THEN: It refuses, naming the flag that would let it through.
        //
        // A bundle is many files. Written over a directory that already holds
        // others, it leaves a mixture nobody can tell apart from a clean
        // export.
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('--force')

        // AND: Nothing in the directory was touched — no manifest, no partial
        // bundle, and the operator's file as it was
        expect(await listFiles(occupied)).toEqual(['notes.txt'])
        expect(await readFile(join(occupied, 'notes.txt'), 'utf-8')).toBe('keep me')

        // WHEN: The operator says they mean it
        const forced = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'bundle',
          '--output',
          occupied,
          '--force',
        ])

        // THEN: The bundle is written, and a file the bundle does not own is
        // left where it was — `--force` overwrites the bundle's files, it does
        // not empty a directory the operator may have pointed at by mistake
        expect(forced.exitCode).toBe(0)
        const files = await listFiles(occupied)
        expect(files).toContain('manifest.json')
        expect(files).toContain('notes.txt')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(parent, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-003: writes shadcn :root and .dark variables to css/theme.css and a Tailwind @theme to css/tailwind.css',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a light primary and a dark palette
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode).toBe(0)

        const theme = await readFile(join(dir, 'css/theme.css'), 'utf-8')
        const blocks = cssBlocks(theme)
        const rootBody = blocks
          .filter((block) => /(^|[\s,(]):root\b/.test(block.selector))
          .map((block) => block.body)
          .join('\n')
        const darkBody = blocks
          .filter((block) => /(^|[\s,(])\.dark\b/.test(block.selector))
          .map((block) => block.body)
          .join('\n')

        // THEN: The light variables sit under `:root` and the dark ones under
        // `.dark`, the selectors a shadcn project and its tooling read
        expect(rootBody.length, 'theme.css has no :root block').toBeGreaterThan(0)
        expect(darkBody.length, 'theme.css has no .dark block').toBeGreaterThan(0)

        // AND: Every shadcn colour role is declared in BOTH modes. The bundle is
        // portable, so its stylesheet carries the whole palette — inherited and
        // declared — rather than only what this app overrode
        for (const role of Object.keys(INHERITED_DARK_COLOR_TOKENS)) {
          expect(rootBody, `--${role} is missing from :root`).toMatch(new RegExp(`--${role}\\s*:`))
          expect(darkBody, `--${role} is missing from .dark`).toMatch(new RegExp(`--${role}\\s*:`))
        }
        expect(rootBody).toMatch(/--radius\s*:/)

        // AND: The declared values are the ones painted, each in its own mode
        expect(rootBody).toMatch(new RegExp(`--primary\\s*:\\s*${LIGHT_PRIMARY}`, 'i'))
        expect(darkBody).toMatch(new RegExp(`--primary\\s*:\\s*${DARK_PRIMARY}`, 'i'))
        expect(darkBody).toMatch(new RegExp(`--background\\s*:\\s*${DARK_BACKGROUND}`, 'i'))
        expect(rootBody).not.toContain(DARK_BACKGROUND)

        // AND: The Tailwind v4 stylesheet registers the colours as `@theme`
        // utilities, so `bg-primary` works in a project that imports it
        const tailwind = await readFile(join(dir, 'css/tailwind.css'), 'utf-8')
        expect(tailwind).toMatch(/@theme\b[^{]*\{[^}]*--color-primary\s*:/)
        expect(tailwind).toMatch(/@theme\b[^{]*\{[^}]*--color-background\s*:/)
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-004: draws one kit page per drawn catalogue type and lists every undrawn type with its own reason',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a design system
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode).toBe(0)

        // THEN: The kit manifest decodes against its contract
        const kit = decodeOrThrow(componentKitManifestSchema)(
          JSON.parse(await readFile(join(dir, 'components/manifest.json'), 'utf-8'))
        )

        // AND: It accounts for the WHOLE catalogue, each type exactly once.
        // Derived from the registry, so a type added to the domain is one the
        // kit is expected to carry on the next run.
        expect(kit.types.map((entry) => entry.type).toSorted()).toEqual(
          [...ALL_CATALOGUED_TYPES].toSorted()
        )

        const drawn = kit.types.filter((entry) => entry.renders)
        const undrawn = kit.types.filter((entry) => !entry.renders)

        // AND: The everyday controls are drawn, and every type that would put a
        // live write control in a static page is NOT — listed with its own
        // sentence rather than left out, because leaving it out would read as
        // "this type does not exist"
        for (const type of ['button', 'input', 'card', 'badge']) {
          expect(
            drawn.map((entry) => entry.type),
            `${type} is not drawn`
          ).toContain(type)
        }
        for (const type of Object.keys(EXCLUDED_TYPES)) {
          expect(
            undrawn.map((entry) => entry.type),
            `${type} is drawn`
          ).toContain(type)
        }
        const reasons = undrawn.map((entry) => ('reason' in entry ? entry.reason : ''))
        expect(new Set(reasons).size, 'two undrawn types share one reason').toBe(reasons.length)

        // AND: Every drawn type's page exists, is listed in the bundle manifest
        // as a kit file, draws each of its variants, and draws them in dark too
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf-8'))
        )
        const kitFiles = manifest.files.filter((file) => file.role === 'kit').map((f) => f.path)
        for (const entry of drawn) {
          if (!('page' in entry)) continue
          expect(kitFiles, `${entry.page} is not a listed kit file`).toContain(entry.page)
          const page = await readFile(join(dir, entry.page), 'utf-8')
          for (const variant of entry.variants) {
            expect(page, `${entry.type} page does not draw ${variant}`).toContain(variant)
          }
          expect(page, `${entry.type} page draws no dark mode`).toMatch(
            /class="[^"]*\bdark\b|data-theme="dark"/
          )
        }

        // AND: The gallery links every drawn page and no undrawn one
        const index = await readFile(join(dir, 'components/index.html'), 'utf-8')
        for (const entry of drawn) {
          expect(index, `the gallery does not link ${entry.type}`).toContain(`${entry.type}.html`)
        }
        for (const entry of undrawn) {
          expect(index).not.toContain(`href="${entry.type}.html"`)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-007: draws the sheet, dialog, alert dialog and drawer as kit pages, each overlay open inside its own frame in light and dark, with no script to open it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a design system
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode).toBe(0)
        const kit = decodeOrThrow(componentKitManifestSchema)(
          JSON.parse(await readFile(join(dir, 'components/manifest.json'), 'utf-8'))
        )

        // THEN: The four overlays a console opens most are drawn, not listed
        // as undrawn: a designer working from the kit sees the panel a row
        // click opens and the confirm a delete asks
        const overlays = {
          sheet: 'sheet-content',
          dialog: 'dialog-content',
          'alert-dialog': 'alert-dialog-content',
          drawer: 'drawer-content',
        } as const
        for (const [type, contentSlot] of Object.entries(overlays)) {
          const entry = kit.types.find((candidate) => candidate.type === type)
          expect(entry, `${type} is not in the kit`).toBeDefined()
          expect(entry?.renders, `${type} is still undrawn`).toBe(true)
          if (entry === undefined || !('page' in entry)) continue

          // AND: Its page draws the overlay OPEN, its content slot present —
          // the frame holds it, so it sits in the kit rather than over it
          const page = await readFile(join(dir, entry.page), 'utf-8')
          expect(page, `${type} draws no ${contentSlot}`).toContain(`data-slot="${contentSlot}"`)
          expect(page, `${type} is not drawn open`).toMatch(/data-state="open"|data-open/)

          // AND: In dark too
          expect(page, `${type} page draws no dark mode`).toMatch(
            /class="[^"]*\bdark\b|data-theme="dark"/
          )

          // AND: Nothing opens it: a static kit page carries no script
          expect(page, `${type} page carries a script`).not.toMatch(/<script\b/i)
        }

        // AND: The gallery links each of the four pages
        const index = await readFile(join(dir, 'components/index.html'), 'utf-8')
        for (const type of Object.keys(overlays)) {
          expect(index, `the gallery does not link ${type}`).toContain(`${type}.html`)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-005: loads no network resource and embeds no base64 in any kit page or stylesheet',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring a design system
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode).toBe(0)

        const files = await listFiles(dir)
        const pages = files.filter((path) => /\.(html|css)$/.test(path))

        // THE POSITIVE CONTROL: there ARE kit pages and stylesheets to inspect,
        // so the absences below are not satisfied by an empty kit
        expect(pages.filter((path) => path.endsWith('.html')).length).toBeGreaterThan(10)
        expect(pages).toContain('components/kit.css')

        for (const path of pages) {
          const text = await readFile(join(dir, path), 'utf-8')

          // THEN: Nothing is fetched from the network. The kit is opened
          // offline, archived, and handed to tools that may have no network; a
          // page pulling a font from a CDN renders differently the day the CDN
          // moves.
          expect(text, `${path} loads a network resource`).not.toMatch(
            /\b(?:src|srcset)\s*=\s*["']?(?:https?:)?\/\//i
          )
          expect(text, `${path} links a network stylesheet`).not.toMatch(
            /<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\//i
          )
          expect(text, `${path} imports over the network`).not.toMatch(
            /(?:url\(|@import)\s*["']?(?:https?:)?\/\//i
          )

          // AND: Nothing is inlined as base64 — the bundle already holds every
          // font and image as a file a tool can lift out
          expect(text, `${path} embeds base64`).not.toMatch(/;base64,/i)

          // AND: Every local file a stylesheet points at is in the bundle, so
          // "offline" is not achieved by pointing at nothing
          for (const match of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
            const target = match[1] ?? ''
            if (target.startsWith('#') || target.startsWith('data:')) continue
            const resolved = join(dirname(path), target).replaceAll('\\', '/')
            expect(files, `${path} points at ${target}, which the bundle lacks`).toContain(resolved)
          }
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-006: carries no env value and no table data in any file of the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose config declares an env variable and a table,
      // whose seed directory holds a record, and whose environment SETS the
      // variable — every route by which operator data could reach the bundle
      const secret = 'sk_live_bundle_fixture_9c1e'
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'cli-design-system-confidential-app',
          env: [{ key: 'STRIPE_KEY', description: 'Payment provider key', required: false }],
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          design: { colors: { signature: '#6b7f5e' } },
        }),
        'json'
      )
      const seedDir = join(dirname(configPath), 'seed')
      await mkdir(seedDir, { recursive: true })
      await writeFile(
        join(seedDir, 'contacts.yaml'),
        'records:\n  - key: confidential\n    fields:\n      name: Confidential Contact Name\n',
        'utf-8'
      )
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported with the secret in the environment
        const { dir, result } = await exportBundle(configPath, { env: { STRIPE_KEY: secret } })
        bundleDir = dir
        expect(result.exitCode).toBe(0)

        // THEN: No file of the bundle carries the env value, the variable's
        // name, or the record. A design system describes how an app looks, not
        // what is in it, and this directory is made to be handed to someone
        // else.
        const files = await listFiles(dir)
        const contents = await Promise.all(
          files.map(async (path) => ({ path, text: await readFile(join(dir, path), 'latin1') }))
        )
        for (const { path, text } of contents) {
          expect(text, `${path} carries the env value`).not.toContain(secret)
          expect(text, `${path} names the env variable`).not.toContain('STRIPE_KEY')
          expect(text, `${path} carries table data`).not.toContain('Confidential Contact Name')
        }

        // AND: The positive control — the bundle DOES carry the design system,
        // so the absences cannot be satisfied by an empty export
        expect(contents.some(({ text }) => text.includes('#6b7f5e'))).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-008: a face self-hosted through typeScale.families url is carried with every file its stylesheet loads, the kit stylesheet loads it from inside the bundle, and two exports stay byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config whose body face is the brand's own, served by a
      // stylesheet in public/ that loads two face files
      const configPath = await createTempConfigFile(
        brandedConfig({ body: 'Quayside Sans', mono: 'Quayside Mono' }),
        'json'
      )
      await writeBrandFaces(configPath)
      const bundleDirs: string[] = []

      try {
        // WHEN: The bundle is exported, twice
        const first = await exportBundle(configPath)
        bundleDirs.push(first.dir)
        const second = await exportBundle(configPath)
        bundleDirs.push(second.dir)
        expect(first.result.exitCode, first.result.stderr).toBe(0)
        expect(second.result.exitCode, second.result.stderr).toBe(0)
        const files = await listFiles(first.dir)

        // THEN: The kit stylesheet declares both brand faces, each pointing at
        // a file under fonts/ that holds the brand's own bytes, so the kit
        // renders in the brand face offline, on a machine without it
        for (const [family, bytes] of [
          ['Quayside Sans', BRAND_SANS_BYTES],
          ['Quayside Mono', BRAND_MONO_BYTES],
        ] as const) {
          const carried = await carriedFaceFiles(first.dir, 'components/kit.css', family)
          expect(carried, `components/kit.css declares no @font-face for ${family}`).not.toEqual([])
          for (const path of carried) {
            expect(path, `${family} is pointed outside the bundle`).toMatch(/^fonts\//)
            expect(files).toContain(path)
            expect(await readFile(join(first.dir, path as string), 'utf-8'), family).toBe(bytes)
          }
        }

        // AND: Every carried file is listed in the manifest like any other
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          JSON.parse(await readFile(join(first.dir, 'manifest.json'), 'utf-8'))
        )
        const listed = manifest.files.map((file) => file.path)
        for (const path of files.filter((candidate) => candidate.startsWith('fonts/'))) {
          expect(listed, `${path} is not in the manifest`).toContain(path)
        }

        // AND: The two exports are the same bundle, file for file
        const secondFiles = await listFiles(second.dir)
        expect(secondFiles).toEqual(files)
        for (const path of files) {
          expect(
            sha256Of(new Uint8Array(await readFile(join(second.dir, path)))),
            `${path} differs between two exports`
          ).toBe(sha256Of(new Uint8Array(await readFile(join(first.dir, path)))))
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        for (const dir of bundleDirs) await rm(dirname(dir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-009: when the app self-hosts every face the kit names, the platform Geist files are left out of the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config whose sans and mono faces, the two the kit names, are
      // both the brand's own
      const configPath = await createTempConfigFile(
        brandedConfig({ sans: 'Quayside Sans', mono: 'Quayside Mono' }),
        'json'
      )
      await writeBrandFaces(configPath)
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)

        // THE POSITIVE CONTROL: the kit does name the brand faces, so Geist is
        // unused because the app replaced it, not because the kit is empty
        const kit = await readFile(join(dir, 'components/kit.css'), 'utf-8')
        expect(kit).toMatch(/--font-sans:\s*'?Quayside Sans/)
        expect(kit).toMatch(/--font-mono:\s*'?Quayside Mono/)

        // THEN: No Geist file is shipped, anywhere in the bundle, and no
        // stylesheet declares a Geist face
        const files = await listFiles(dir)
        expect(files.filter((path) => /geist/i.test(path))).toEqual([])
        for (const path of files.filter((candidate) => candidate.endsWith('.css'))) {
          expect(
            faceSources(await readFile(join(dir, path), 'utf-8'), 'Geist'),
            `${path} declares a Geist face`
          ).toEqual([])
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-010: a face whose url is remote is not fetched, the export names it as not carried, and the bundle is still written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config whose title face is loaded from a font host
      const remote = 'https://fonts.quayside.example/css/display.css'
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'cli-design-system-remote-face-app',
          design: {
            colors: { primary: LIGHT_PRIMARY },
            typeScale: {
              families: {
                title: { family: 'Quayside Display', fallback: 'serif', url: remote },
              },
            },
          },
        }),
        'json'
      )
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir

        // THEN: The export succeeds, and its output names the family and the
        // address it was not carried from, so the designer knows the kit
        // falls back for that face
        expect(result.exitCode, result.stderr).toBe(0)
        const output = `${result.stdout}\n${result.stderr}`
        const line = output.split('\n').find((candidate) => candidate.includes('Quayside Display'))
        expect(line, `the output does not name the remote face:\n${output}`).toBeDefined()
        expect(line).toContain(remote)

        // AND: Nothing of the remote face is in the bundle: no stylesheet
        // imports or points at it, and no file was fetched for it
        const files = await listFiles(dir)
        for (const path of files.filter((candidate) => /\.(?:css|html)$/.test(candidate))) {
          expect(await readFile(join(dir, path), 'utf-8'), path).not.toContain(remote)
        }
        expect(files.filter((path) => /display\.css|quayside/i.test(path))).toEqual([])
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-011: no text the bundle writes uses a spaced em dash, so an app whose voice bans it is not contradicted by its own design system',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose voice bans the spaced em dash, and whose config
      // holds none, so every one the bundle carries was written by the engine.
      // It also declares a dark logo, an icon set and one inert setting, so
      // the brief writes each of the lines the engine words around them
      const rule = 'Never a spaced em dash in anything a human reads.'
      const config = JSON.stringify({
        name: 'quiet-voice',
        design: {
          colors: { primary: LIGHT_PRIMARY },
          voice: { avoid: [rule] },
          logo: { src: '/brand/mark.svg', srcDark: '/brand/mark-dark.svg', alt: 'Quiet Voice' },
          imagery: { iconSet: 'Lucide' },
          typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
        },
      })
      expect(config).not.toMatch(SPACED_EM_DASH)
      const configPath = await createTempConfigFile(config, 'json')
      const brandDir = join(dirname(configPath), 'public', 'brand')
      await mkdir(brandDir, { recursive: true })
      await writeFile(join(brandDir, 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
      await writeFile(join(brandDir, 'mark-dark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)

        // THE POSITIVE CONTROL: the brief does hand the rule over, and the
        // kit does carry the catalogue's prose, so a clean scan is the engine
        // keeping the rule rather than a bundle with nothing in it to read
        const brief = await readFile(join(dir, 'DESIGN.md'), 'utf-8')
        expect(brief).toContain(rule)
        expect(brief).toContain('/brand/mark-dark.svg')
        expect(brief).toContain('Lucide')
        expect(brief).toContain('design.typeScale.families.body.lineHeight')
        const index = await readFile(join(dir, 'components/index.html'), 'utf-8')
        expect(index).toContain('record-picker')

        // THEN: Not one text file of the bundle, the brief, the index, the
        // tokens, the stylesheets, the kit pages and every adapter's files
        // alike, carries a spaced em dash
        const files = await listFiles(dir)
        const texts = files.filter((path) => /\.(?:md|txt|html|css|json)$/.test(path))
        expect(texts).toEqual(expect.arrayContaining(['DESIGN.md', 'llms.txt']))
        const hits: string[] = []
        for (const path of texts) {
          const text = await readFile(join(dir, path), 'utf-8')
          for (const match of text.matchAll(new RegExp(SPACED_EM_DASH.source, 'g'))) {
            const at = match.index ?? 0
            hits.push(`${path}: …${text.slice(Math.max(0, at - 30), at + 30)}…`)
          }
        }
        expect(hits, `${hits.length} spaced em dash(es):\n${hits.slice(0, 20).join('\n')}`).toEqual(
          []
        )
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-012: a mono family declared without a url retires Geist Mono, and the kit declares and ships only the faces its own rules resolve to',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app set in IBM Plex: its body face self-hosted through a
      // stylesheet in public/, its mono face named with no url at all
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'plex-only',
          design: {
            typeScale: {
              families: {
                body: {
                  family: 'IBM Plex Sans',
                  fallback: 'system-ui, sans-serif',
                  url: '/fonts/plex.css',
                },
                mono: { family: 'IBM Plex Mono', fallback: 'ui-monospace, monospace' },
              },
            },
          },
        }),
        'json'
      )
      const publicFonts = join(dirname(configPath), 'public', 'fonts')
      await mkdir(publicFonts, { recursive: true })
      await writeFile(join(publicFonts, 'plex.css'), PLEX_STYLESHEET, 'utf-8')
      await writeFile(join(publicFonts, 'plex-sans.woff2'), PLEX_SANS_BYTES, 'utf-8')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)
        const kit = await readFile(join(dir, 'components/kit.css'), 'utf-8')
        const files = await listFiles(dir)

        // THE POSITIVE CONTROL: the kit's monospace variable is the app's
        // face, and the self-hosted Plex face is carried, so a missing Geist
        // Mono is the app having replaced it rather than a kit with no faces
        expect(kit).toMatch(/--font-mono:\s*'?IBM Plex Mono/)
        const plex = await carriedFaceFiles(dir, 'components/kit.css', 'IBM Plex Sans')
        expect(plex).not.toEqual([])
        for (const path of plex) expect(files).toContain(path)

        // THEN: Geist Mono is gone from the whole bundle: no file of it, and
        // no stylesheet declaring its face
        expect(files.filter((path) => /geist-mono/i.test(path))).toEqual([])
        for (const path of files.filter((candidate) => candidate.endsWith('.css'))) {
          expect(
            faceSources(await readFile(join(dir, path), 'utf-8'), 'Geist Mono'),
            `${path} declares a Geist Mono face`
          ).toEqual([])
        }

        // AND: Every face the kit declares is one a rule of the kit resolves
        // to. Geist stays exactly as long as the kit still sets text in it
        // (its sans variable names Geist while only `body` is declared), and
        // no face is declared that nothing draws
        for (const family of declaredFaceFamilies(kit)) {
          expect(
            withoutFaceRules(kit),
            `components/kit.css declares a face for ${family} that no rule resolves to`
          ).toContain(family)
        }

        // AND: Every font file the bundle ships at fonts/ is one a face of
        // the kit loads
        const loaded = new Set(
          declaredFaceFamilies(kit).flatMap((family) =>
            faceSources(kit, family).map((source) =>
              posix.normalize(posix.join('components', source))
            )
          )
        )
        for (const path of files.filter((candidate) => candidate.startsWith('fonts/'))) {
          expect(loaded, `${path} is shipped but no face of the kit loads it`).toContain(path)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-013: when the app names its own sans and mono families without a url, neither Geist face nor file is in the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose sans and mono faces, the two the kit names, are
      // both its own, named without a stylesheet to carry
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'plex-installed',
          design: {
            typeScale: {
              families: {
                sans: { family: 'IBM Plex Sans', fallback: 'system-ui, sans-serif' },
                mono: { family: 'IBM Plex Mono', fallback: 'ui-monospace, monospace' },
              },
            },
          },
        }),
        'json'
      )
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)

        // THE POSITIVE CONTROL: both of the kit's font variables name the
        // app's faces, so nothing in the kit is set in Geist any more
        const kit = await readFile(join(dir, 'components/kit.css'), 'utf-8')
        expect(kit).toMatch(/--font-sans:\s*'?IBM Plex Sans/)
        expect(kit).toMatch(/--font-mono:\s*'?IBM Plex Mono/)
        expect(withoutFaceRules(kit)).not.toContain('Geist')

        // THEN: No Geist file is shipped, anywhere in the bundle, and no
        // stylesheet declares a Geist face
        const files = await listFiles(dir)
        expect(files.filter((path) => /geist/i.test(path))).toEqual([])
        for (const path of files.filter((candidate) => candidate.endsWith('.css'))) {
          expect(
            faceSources(await readFile(join(dir, path), 'utf-8'), 'Geist'),
            `${path} declares a Geist face`
          ).toEqual([])
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-014: css/theme.css declares a --font-* variable for every declared family, with the stack the tokens carry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app naming all four of its faces, none of them a platform face
      const families = {
        sans: { family: 'Quayside Sans', fallback: 'system-ui, sans-serif' },
        mono: { family: 'Quayside Mono', fallback: 'ui-monospace, monospace' },
        body: { family: 'Quayside Text', fallback: 'Georgia, serif' },
        title: { family: 'Quayside Display', fallback: 'serif' },
      }
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'cli-design-system-four-faces-app',
          design: { colors: { primary: LIGHT_PRIMARY }, typeScale: { families } },
        }),
        'json'
      )
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)

        // THE POSITIVE CONTROL: the tokens carry the four declared stacks, so
        // the export knows every family the stylesheet is asked to name
        const tokens = JSON.parse(
          await readFile(join(dir, 'tokens/base.tokens.json'), 'utf-8')
        ) as {
          readonly font?: Record<string, { readonly $value: readonly string[] }>
        }
        for (const [face, { family }] of Object.entries(families)) {
          expect(tokens.font?.[face]?.$value[0], `tokens carry no ${face} family`).toBe(family)
        }

        const theme = await readFile(join(dir, 'css/theme.css'), 'utf-8')
        const rootBody = cssBlocks(theme)
          .filter((block) => /(^|[\s,(]):root\b/.test(block.selector))
          .map((block) => block.body)
          .join('\n')

        // THEN: `:root` declares one `--font-<face>` per declared family, so a
        // design tool importing only the theme stylesheet sets the app's type
        for (const [face, { family }] of Object.entries(families)) {
          const declared = new RegExp(`--font-${face}\\s*:\\s*([^;]+);`).exec(rootBody)?.[1]
          expect(declared, `css/theme.css declares no --font-${face}`).toBeDefined()

          // AND: Its value is the stack the tokens carry: the family first,
          // then every fallback, in order
          const stack = (declared ?? '')
            .split(',')
            .map((part) => part.trim().replaceAll(/^["']|["']$/g, ''))
          expect(stack[0]).toBe(family)
          expect(stack).toEqual(tokens.font?.[face]?.$value)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-015: with `design.code.tokens`, both token documents carry a `code` group aliasing each coloured role to its colour token',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A docs site colouring four syntax roles from its brand tokens
      const configPath = await createTempConfigFile(codeColouredConfig(true), 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)
        const base = await readTokenDocument(dir, 'base')
        const dark = await readTokenDocument(dir, 'dark')

        for (const [mode, document] of [
          ['base', base],
          ['dark', dark],
        ] as const) {
          // THEN: Each coloured role is a colour token aliasing the colour
          // token the design names, the DTCG way
          for (const [role, token] of Object.entries(BRAND_CODE_TOKENS)) {
            expect(document.code?.[role], `${mode} carries no code.${role}`).toEqual(
              expect.objectContaining({ $type: 'color', $value: `{color.${token}}` })
            )
            // AND: The alias resolves inside the same document
            expect(document.color[token], `${mode} cannot resolve {color.${token}}`).toBeDefined()
          }

          // AND: A role the design leaves to the default pair is not exported
          for (const role of ROLES_LEFT_OUT) {
            expect(document.code?.[role], `${mode} exports code.${role}`).toBeUndefined()
          }
        }

        // AND: Resolved through each mode's own colour group, the keyword is
        // clay's light value in the light document and its dark value in the dark one
        expect(base.color['clay']?.$value.hex?.toLowerCase()).toBe(BRAND_CODE_COLORS.clay)
        expect(dark.color['clay']?.$value.hex?.toLowerCase()).toBe(BRAND_CODE_DARK_COLORS.clay)
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-016: with `design.code.tokens`, css/theme.css maps each coloured role to its colour token in both modes and paints its `tok-<role>` class, and css/tailwind.css registers it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same docs site colouring four syntax roles
      const configPath = await createTempConfigFile(codeColouredConfig(true), 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)
        const theme = await readFile(join(dir, 'css/theme.css'), 'utf-8')
        const blocks = cssBlocks(theme)
        const bodyOf = (scope: RegExp): string =>
          blocks
            .filter((block) => scope.test(block.selector))
            .map((block) => block.body)
            .join('\n')
        const rootBody = bodyOf(/(^|[\s,(]):root\b/)
        const darkBody = bodyOf(/(^|[\s,(])\.dark\b/)

        for (const [role, token] of Object.entries(BRAND_CODE_TOKENS)) {
          // THEN: `:root` and `.dark` each map the role to the token's own
          // variable, so the role follows the token into the dark scheme
          const mapping = new RegExp(`--code-${role}\\s*:\\s*var\\(--${token}\\)\\s*;`)
          expect(rootBody, `:root does not map --code-${role}`).toMatch(mapping)
          expect(darkBody, `.dark does not map --code-${role}`).toMatch(mapping)

          // AND: A rule paints the role's class with the role's variable
          const painted = blocks.some(
            (block) =>
              new RegExp(`\\.tok-${role}\\b`).test(block.selector) &&
              new RegExp(`color\\s*:\\s*var\\(--code-${role}\\)`).test(block.body)
          )
          expect(painted, `no rule paints .tok-${role} with var(--code-${role})`).toBe(true)
        }

        // AND: A role left to the default pair gets no variable and no rule
        for (const role of ROLES_LEFT_OUT) {
          expect(theme).not.toContain(`--code-${role}`)
          expect(theme).not.toMatch(new RegExp(`\\.tok-${role}\\b`))
        }

        // AND: The Tailwind entry registers each coloured role as a colour utility
        const tailwind = await readFile(join(dir, 'css/tailwind.css'), 'utf-8')
        for (const role of Object.keys(BRAND_CODE_TOKENS)) {
          expect(tailwind).toMatch(
            new RegExp(`--color-code-${role}\\s*:\\s*var\\(--code-${role}\\)\\s*;`)
          )
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-017: with `design.code.tokens`, DESIGN.md has a Code tokens section naming, for each coloured role, its colour token, its light and dark value and its class',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same docs site colouring four syntax roles
      const configPath = await createTempConfigFile(codeColouredConfig(true), 'json')
      let bundleDir: string | undefined

      try {
        // WHEN: The bundle is exported and an assistant reads the brief
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir
        expect(result.exitCode, result.stderr).toBe(0)
        const brief = await readFile(join(dir, 'DESIGN.md'), 'utf-8')

        // THEN: The brief has a Code tokens section
        const section = markdownSection(brief, 'Code tokens')
        expect(section, 'DESIGN.md has no "## Code tokens" section').toBeDefined()

        // AND: One table row per coloured role names the role, its token, the
        // token's light and dark values and the class its spans carry
        for (const [role, token] of Object.entries(BRAND_CODE_TOKENS)) {
          const row = (section ?? '')
            .split('\n')
            .find((line) => line.startsWith('|') && line.includes(`\`tok-${role}\``))
          expect(row, `no row for the ${role} role`).toBeDefined()
          const cells = (row ?? '').toLowerCase()
          expect(cells).toContain(role)
          expect(cells).toContain(token)
          expect(cells).toContain(BRAND_CODE_COLORS[token])
          expect(cells).toContain(BRAND_CODE_DARK_COLORS[token])
        }

        // AND: A role left to the default pair has no row
        for (const role of ROLES_LEFT_OUT) {
          expect(section ?? '').not.toContain(`tok-${role}`)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-018: with no `design.code`, the tokens, the stylesheets and the brief carry no code role, and `design.code` adds only its own entries to them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The docs site with the same palette and no `design.code`, and
      // the same site colouring its code
      const plainPath = await createTempConfigFile(codeColouredConfig(false), 'json')
      const codedPath = await createTempConfigFile(codeColouredConfig(true), 'json')
      const dirs: string[] = []

      try {
        // WHEN: Both bundles are exported
        const plain = await exportBundle(plainPath)
        dirs.push(plain.dir)
        const coded = await exportBundle(codedPath)
        dirs.push(coded.dir)
        expect(plain.result.exitCode, plain.result.stderr).toBe(0)
        expect(coded.result.exitCode, coded.result.stderr).toBe(0)

        // THEN: Without `design.code`, no token document has a `code` group,
        // no stylesheet a code-role variable or rule, and the brief no Code tokens section
        for (const mode of ['base', 'dark'] as const) {
          expect(Object.keys(await readTokenDocument(plain.dir, mode))).not.toContain('code')
        }
        for (const stylesheet of ['css/theme.css', 'css/tailwind.css']) {
          const css = await readFile(join(plain.dir, stylesheet), 'utf-8')
          expect(css, `${stylesheet} carries a code role`).not.toMatch(
            /--code-|--color-code-|\.tok-/
          )
        }
        const plainBrief = await readFile(join(plain.dir, 'DESIGN.md'), 'utf-8')
        expect(markdownSection(plainBrief, 'Code tokens')).toBeUndefined()

        // AND: `design.code` changes each of them by its own entries only:
        // the token documents differ by the `code` group alone ...
        for (const mode of ['base', 'dark'] as const) {
          const { code: _code, ...rest } = await readTokenDocument(coded.dir, mode)
          expect(rest, `${mode}.tokens.json differs beyond its code group`).toEqual(
            await readTokenDocument(plain.dir, mode)
          )
        }
        // ... the stylesheets by their code-role lines alone ...
        for (const stylesheet of ['css/theme.css', 'css/tailwind.css']) {
          expect(
            withoutCodeRoleLines(await readFile(join(coded.dir, stylesheet), 'utf-8')),
            `${stylesheet} differs beyond its code-role lines`
          ).toBe(withoutCodeRoleLines(await readFile(join(plain.dir, stylesheet), 'utf-8')))
        }
        // ... and the brief by its Code tokens section alone
        const codedBrief = await readFile(join(coded.dir, 'DESIGN.md'), 'utf-8')
        const section = markdownSection(codedBrief, 'Code tokens') ?? ''
        expect(codedBrief.replace(section, '')).toBe(plainBrief)
      } finally {
        await cleanupTempConfigFile(plainPath)
        await cleanupTempConfigFile(codedPath)
        for (const dir of dirs) await rm(dirname(dir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-019: a colour role resolving to its own light and dark values exports, and both token documents carry the two values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A brand whose primary role resolves to its own green in each
      // scheme, a config `sovrium validate` accepts
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'quayside-roles',
          design: {
            colors: { primary: '#1f7d38', 'primary-foreground': '#ffffff' },
            colorRoles: {
              primary: {
                value: '#1f7d38',
                dark: '#3fa35a',
                usage: 'Primary actions only. Never body text.',
              },
            },
          },
        }),
        'json'
      )
      let bundleDir: string | undefined

      try {
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)

        // WHEN: The bundle is exported
        const { dir, result } = await exportBundle(configPath)
        bundleDir = dir

        // THEN: It is written
        expect(result.exitCode, result.stdout + result.stderr).toBe(0)
        expect(result.stdout + result.stderr).not.toContain('Nothing was written')

        // AND: Each token document carries the role with both values and its usage
        for (const mode of ['base', 'dark'] as const) {
          const document = await readTokenDocument(dir, mode)
          const extension = (document['$extensions'] as Record<string, unknown> | undefined)?.[
            'com.sovrium.design-system'
          ] as { readonly colorRoles?: Record<string, unknown> } | undefined
          expect(extension?.colorRoles?.['primary'], `${mode} carries no primary role`).toEqual(
            expect.objectContaining({
              value: '#1f7d38',
              dark: '#3fa35a',
              usage: 'Primary actions only. Never body text.',
            })
          )
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        if (bundleDir !== undefined) await rm(dirname(bundleDir), { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test covering the @spec tests above: one export serves every
  // step, the refusal included — the export's own directory is non-empty.
  // ==========================================================================
  test(
    'CLI-DESIGN-SYSTEM-BUNDLE-REGRESSION: a developer exports the design system as one portable bundle',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const configPath = await createTempConfigFile(DARK_DESIGN_CONFIG, 'json')
      const { dir, result } = await exportBundle(configPath)

      try {
        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-001: the bundle is written and every manifest entry matches its file', async () => {
          expect(result.exitCode).toBe(0)
          const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
            JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf-8'))
          )
          for (const file of manifest.files) {
            const bytes = new Uint8Array(await readFile(join(dir, file.path)))
            expect(sha256Of(bytes), `${file.path} digest`).toBe(file.sha256)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-002: a non-empty directory is refused without --force', async () => {
          const refused = await captureCliCommand('design-system', [
            configPath,
            '--format',
            'bundle',
            '--output',
            dir,
          ])
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--force')
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-003: the theme CSS declares :root and .dark', async () => {
          const blocks = cssBlocks(await readFile(join(dir, 'css/theme.css'), 'utf-8'))
          const darkBody = blocks
            .filter((block) => /(^|[\s,(])\.dark\b/.test(block.selector))
            .map((block) => block.body)
            .join('\n')
          expect(darkBody).toMatch(new RegExp(`--background\\s*:\\s*${DARK_BACKGROUND}`, 'i'))
          expect(await readFile(join(dir, 'css/tailwind.css'), 'utf-8')).toMatch(/@theme\b/)
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-004: the kit accounts for the whole catalogue', async () => {
          const kit = decodeOrThrow(componentKitManifestSchema)(
            JSON.parse(await readFile(join(dir, 'components/manifest.json'), 'utf-8'))
          )
          expect(kit.types.map((entry) => entry.type).toSorted()).toEqual(
            [...ALL_CATALOGUED_TYPES].toSorted()
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-007: the four overlays are drawn open in their frames, light and dark, with no script', async () => {
          const kit = decodeOrThrow(componentKitManifestSchema)(
            JSON.parse(await readFile(join(dir, 'components/manifest.json'), 'utf-8'))
          )
          for (const type of ['sheet', 'dialog', 'alert-dialog', 'drawer']) {
            const entry = kit.types.find((candidate) => candidate.type === type)
            expect(entry?.renders, `${type} is still undrawn`).toBe(true)
            if (entry === undefined || !('page' in entry)) continue
            const page = await readFile(join(dir, entry.page), 'utf-8')
            expect(page, type).toContain(`data-slot="${type}-content"`)
            expect(page, type).toMatch(/data-state="open"|data-open/)
            expect(page, type).toMatch(/class="[^"]*\bdark\b|data-theme="dark"/)
            expect(page, type).not.toMatch(/<script\b/i)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-005: no kit page loads a network resource or embeds base64', async () => {
          const text = await readFile(join(dir, 'components/index.html'), 'utf-8')
          expect(text).not.toMatch(/\b(?:src|srcset)\s*=\s*["']?(?:https?:)?\/\//i)
          expect(text).not.toMatch(/;base64,/i)
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-006: no file carries an env value', async () => {
          for (const path of await listFiles(dir)) {
            expect(await readFile(join(dir, path), 'latin1')).not.toContain('sk_live')
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-008 + CLI-DESIGN-SYSTEM-BUNDLE-009: self-hosted faces are carried and Geist is left out', async () => {
          const branded = await createTempConfigFile(
            brandedConfig({ sans: 'Quayside Sans', mono: 'Quayside Mono' }),
            'json'
          )
          await writeBrandFaces(branded)
          const exported = await exportBundle(branded)
          try {
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            const files = await listFiles(exported.dir)
            for (const family of ['Quayside Sans', 'Quayside Mono']) {
              const carried = await carriedFaceFiles(exported.dir, 'components/kit.css', family)
              expect(carried, family).not.toEqual([])
              for (const path of carried) expect(files).toContain(path)
            }
            expect(files.filter((path) => /geist/i.test(path))).toEqual([])
          } finally {
            await cleanupTempConfigFile(branded)
            await rm(dirname(exported.dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-010: a remote face is named, never fetched', async () => {
          const remote = 'https://fonts.quayside.example/css/display.css'
          const remoteConfig = await createTempConfigFile(
            JSON.stringify({
              name: 'cli-design-system-remote-face-app',
              design: {
                typeScale: {
                  families: {
                    title: { family: 'Quayside Display', fallback: 'serif', url: remote },
                  },
                },
              },
            }),
            'json'
          )
          const exported = await exportBundle(remoteConfig)
          try {
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            const line = `${exported.result.stdout}\n${exported.result.stderr}`
              .split('\n')
              .find((candidate) => candidate.includes('Quayside Display'))
            expect(line).toContain(remote)
            const css = await readFile(join(exported.dir, 'components/kit.css'), 'utf-8')
            expect(css).not.toContain(remote)
          } finally {
            await cleanupTempConfigFile(remoteConfig)
            await rm(dirname(exported.dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-011: no text file of the bundle carries a spaced em dash', async () => {
          const texts = (await listFiles(dir)).filter((path) =>
            /\.(?:md|txt|html|css|json)$/.test(path)
          )
          expect(texts).toEqual(expect.arrayContaining(['DESIGN.md', 'components/index.html']))
          const hits: string[] = []
          for (const path of texts) {
            if (SPACED_EM_DASH.test(await readFile(join(dir, path), 'utf-8'))) hits.push(path)
          }
          expect(hits).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-012: a mono family named without a url retires Geist Mono, and every face and file the kit carries is one it draws', async () => {
          const plexConfig = await createTempConfigFile(
            JSON.stringify({
              name: 'plex-only',
              design: {
                typeScale: {
                  families: {
                    body: {
                      family: 'IBM Plex Sans',
                      fallback: 'system-ui, sans-serif',
                      url: '/fonts/plex.css',
                    },
                    mono: { family: 'IBM Plex Mono', fallback: 'ui-monospace, monospace' },
                  },
                },
              },
            }),
            'json'
          )
          const publicFonts = join(dirname(plexConfig), 'public', 'fonts')
          await mkdir(publicFonts, { recursive: true })
          await writeFile(join(publicFonts, 'plex.css'), PLEX_STYLESHEET, 'utf-8')
          await writeFile(join(publicFonts, 'plex-sans.woff2'), PLEX_SANS_BYTES, 'utf-8')
          const exported = await exportBundle(plexConfig)
          try {
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            const kit = await readFile(join(exported.dir, 'components/kit.css'), 'utf-8')
            const files = await listFiles(exported.dir)
            expect(kit).toMatch(/--font-mono:\s*'?IBM Plex Mono/)
            expect(
              await carriedFaceFiles(exported.dir, 'components/kit.css', 'IBM Plex Sans')
            ).not.toEqual([])
            expect(files.filter((path) => /geist-mono/i.test(path))).toEqual([])
            for (const family of declaredFaceFamilies(kit)) {
              expect(withoutFaceRules(kit), family).toContain(family)
            }
            const loaded = new Set(
              declaredFaceFamilies(kit).flatMap((family) =>
                faceSources(kit, family).map((source) =>
                  posix.normalize(posix.join('components', source))
                )
              )
            )
            for (const path of files.filter((candidate) => candidate.startsWith('fonts/'))) {
              expect(loaded, path).toContain(path)
            }
          } finally {
            await cleanupTempConfigFile(plexConfig)
            await rm(dirname(exported.dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-013: sans and mono named without a url leave no Geist face or file', async () => {
          const installedConfig = await createTempConfigFile(
            JSON.stringify({
              name: 'plex-installed',
              design: {
                typeScale: {
                  families: {
                    sans: { family: 'IBM Plex Sans', fallback: 'system-ui, sans-serif' },
                    mono: { family: 'IBM Plex Mono', fallback: 'ui-monospace, monospace' },
                  },
                },
              },
            }),
            'json'
          )
          const exported = await exportBundle(installedConfig)
          try {
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            const kit = await readFile(join(exported.dir, 'components/kit.css'), 'utf-8')
            expect(kit).toMatch(/--font-sans:\s*'?IBM Plex Sans/)
            const files = await listFiles(exported.dir)
            expect(files.filter((path) => /geist/i.test(path))).toEqual([])
            for (const path of files.filter((candidate) => candidate.endsWith('.css'))) {
              expect(
                faceSources(await readFile(join(exported.dir, path), 'utf-8'), 'Geist'),
                path
              ).toEqual([])
            }
          } finally {
            await cleanupTempConfigFile(installedConfig)
            await rm(dirname(exported.dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-014: css/theme.css declares a --font-* variable per declared family, with the stack the tokens carry', async () => {
          const families = {
            sans: { family: 'Quayside Sans', fallback: 'system-ui, sans-serif' },
            mono: { family: 'Quayside Mono', fallback: 'ui-monospace, monospace' },
            body: { family: 'Quayside Text', fallback: 'Georgia, serif' },
            title: { family: 'Quayside Display', fallback: 'serif' },
          }
          const fourFacesConfig = await createTempConfigFile(
            JSON.stringify({
              name: 'cli-design-system-four-faces-app',
              design: { colors: { primary: LIGHT_PRIMARY }, typeScale: { families } },
            }),
            'json'
          )
          const exported = await exportBundle(fourFacesConfig)
          try {
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            const tokens = JSON.parse(
              await readFile(join(exported.dir, 'tokens/base.tokens.json'), 'utf-8')
            ) as {
              readonly font?: Record<string, { readonly $value: readonly string[] }>
            }
            const theme = await readFile(join(exported.dir, 'css/theme.css'), 'utf-8')
            const rootBody = cssBlocks(theme)
              .filter((block) => /(^|[\s,(]):root\b/.test(block.selector))
              .map((block) => block.body)
              .join('\n')
            for (const [face, { family }] of Object.entries(families)) {
              expect(tokens.font?.[face]?.$value[0], `tokens carry no ${face} family`).toBe(family)
              const declared = new RegExp(`--font-${face}\\s*:\\s*([^;]+);`).exec(rootBody)?.[1]
              expect(declared, `css/theme.css declares no --font-${face}`).toBeDefined()
              const stack = (declared ?? '')
                .split(',')
                .map((part) => part.trim().replaceAll(/^["']|["']$/g, ''))
              expect(stack).toEqual(tokens.font?.[face]?.$value)
            }
          } finally {
            await cleanupTempConfigFile(fourFacesConfig)
            await rm(dirname(exported.dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-015 + CLI-DESIGN-SYSTEM-BUNDLE-016 + CLI-DESIGN-SYSTEM-BUNDLE-017: design.code reaches the tokens, the stylesheets and the brief', async () => {
          const codedPath = await createTempConfigFile(codeColouredConfig(true), 'json')
          let codedDir: string | undefined
          try {
            const coded = await exportBundle(codedPath)
            codedDir = coded.dir
            expect(coded.result.exitCode, coded.result.stderr).toBe(0)
            const base = await readTokenDocument(coded.dir, 'base')
            const dark = await readTokenDocument(coded.dir, 'dark')
            for (const document of [base, dark]) {
              for (const [role, token] of Object.entries(BRAND_CODE_TOKENS)) {
                expect(document.code?.[role]).toEqual(
                  expect.objectContaining({ $type: 'color', $value: `{color.${token}}` })
                )
                expect(document.color[token]).toBeDefined()
              }
              for (const role of ROLES_LEFT_OUT) expect(document.code?.[role]).toBeUndefined()
            }
            expect(base.color['clay']?.$value.hex?.toLowerCase()).toBe(BRAND_CODE_COLORS.clay)
            expect(dark.color['clay']?.$value.hex?.toLowerCase()).toBe(BRAND_CODE_DARK_COLORS.clay)

            const theme = await readFile(join(coded.dir, 'css/theme.css'), 'utf-8')
            const blocks = cssBlocks(theme)
            const bodyOf = (scope: RegExp): string =>
              blocks
                .filter((block) => scope.test(block.selector))
                .map((block) => block.body)
                .join('\n')
            const rootBody = bodyOf(/(^|[\s,(]):root\b/)
            const darkBody = bodyOf(/(^|[\s,(])\.dark\b/)
            const tailwind = await readFile(join(coded.dir, 'css/tailwind.css'), 'utf-8')
            const brief = await readFile(join(coded.dir, 'DESIGN.md'), 'utf-8')
            const section = markdownSection(brief, 'Code tokens')
            expect(section).toBeDefined()
            for (const [role, token] of Object.entries(BRAND_CODE_TOKENS)) {
              const mapping = new RegExp(`--code-${role}\\s*:\\s*var\\(--${token}\\)\\s*;`)
              expect(rootBody).toMatch(mapping)
              expect(darkBody).toMatch(mapping)
              expect(
                blocks.some(
                  (block) =>
                    new RegExp(`\\.tok-${role}\\b`).test(block.selector) &&
                    new RegExp(`color\\s*:\\s*var\\(--code-${role}\\)`).test(block.body)
                )
              ).toBe(true)
              expect(tailwind).toMatch(
                new RegExp(`--color-code-${role}\\s*:\\s*var\\(--code-${role}\\)\\s*;`)
              )
              const row = (section ?? '')
                .split('\n')
                .find((line) => line.startsWith('|') && line.includes(`\`tok-${role}\``))
              const cells = (row ?? '').toLowerCase()
              expect(cells).toContain(role)
              expect(cells).toContain(token)
              expect(cells).toContain(BRAND_CODE_COLORS[token])
              expect(cells).toContain(BRAND_CODE_DARK_COLORS[token])
            }
            for (const role of ROLES_LEFT_OUT) {
              expect(theme).not.toContain(`--code-${role}`)
              expect(theme).not.toMatch(new RegExp(`\\.tok-${role}\\b`))
              expect(section ?? '').not.toContain(`tok-${role}`)
            }
          } finally {
            await cleanupTempConfigFile(codedPath)
            if (codedDir !== undefined)
              await rm(dirname(codedDir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-018: no design.code leaves no code role, and design.code adds only its own entries', async () => {
          const plainPath = await createTempConfigFile(codeColouredConfig(false), 'json')
          const codedPath = await createTempConfigFile(codeColouredConfig(true), 'json')
          const dirs: string[] = []
          try {
            const plain = await exportBundle(plainPath)
            dirs.push(plain.dir)
            const coded = await exportBundle(codedPath)
            dirs.push(coded.dir)
            expect(plain.result.exitCode, plain.result.stderr).toBe(0)
            expect(coded.result.exitCode, coded.result.stderr).toBe(0)
            for (const mode of ['base', 'dark'] as const) {
              const plainTokens = await readTokenDocument(plain.dir, mode)
              expect(Object.keys(plainTokens)).not.toContain('code')
              const { code: _code, ...rest } = await readTokenDocument(coded.dir, mode)
              expect(rest).toEqual(plainTokens)
            }
            for (const stylesheet of ['css/theme.css', 'css/tailwind.css']) {
              const plainCss = await readFile(join(plain.dir, stylesheet), 'utf-8')
              expect(plainCss).not.toMatch(/--code-|--color-code-|\.tok-/)
              expect(
                withoutCodeRoleLines(await readFile(join(coded.dir, stylesheet), 'utf-8'))
              ).toBe(withoutCodeRoleLines(plainCss))
            }
            const plainBrief = await readFile(join(plain.dir, 'DESIGN.md'), 'utf-8')
            expect(markdownSection(plainBrief, 'Code tokens')).toBeUndefined()
            const codedBrief = await readFile(join(coded.dir, 'DESIGN.md'), 'utf-8')
            const section = markdownSection(codedBrief, 'Code tokens') ?? ''
            expect(codedBrief.replace(section, '')).toBe(plainBrief)
          } finally {
            await cleanupTempConfigFile(plainPath)
            await cleanupTempConfigFile(codedPath)
            for (const dir of dirs) await rm(dirname(dir), { recursive: true, force: true })
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-BUNDLE-019: a colour role with its own light and dark values exports, and both token documents carry them', async () => {
          const rolesPath = await createTempConfigFile(
            JSON.stringify({
              name: 'quayside-roles',
              design: {
                colors: { primary: '#1f7d38', 'primary-foreground': '#ffffff' },
                colorRoles: {
                  primary: {
                    value: '#1f7d38',
                    dark: '#3fa35a',
                    usage: 'Primary actions only. Never body text.',
                  },
                },
              },
            }),
            'json'
          )
          let rolesDir: string | undefined
          try {
            const exported = await exportBundle(rolesPath)
            rolesDir = exported.dir
            expect(exported.result.exitCode, exported.result.stderr).toBe(0)
            for (const mode of ['base', 'dark'] as const) {
              const document = await readTokenDocument(exported.dir, mode)
              const extension = (document['$extensions'] as Record<string, unknown> | undefined)?.[
                'com.sovrium.design-system'
              ] as { readonly colorRoles?: Record<string, unknown> } | undefined
              expect(extension?.colorRoles?.['primary'], `${mode} carries no primary role`).toEqual(
                expect.objectContaining({
                  value: '#1f7d38',
                  dark: '#3fa35a',
                  usage: 'Primary actions only. Never body text.',
                })
              )
            }
          } finally {
            await cleanupTempConfigFile(rolesPath)
            if (rolesDir !== undefined)
              await rm(dirname(rolesDir), { recursive: true, force: true })
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(dirname(dir), { recursive: true, force: true })
      }
    }
  )
})
