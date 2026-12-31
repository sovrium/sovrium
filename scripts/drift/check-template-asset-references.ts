#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Template Asset References — every root-relative asset path a demo template's
 * config names (`/lumen-tour.mp4`, `/fonts/inter.css`) is a file of that
 * template's `public/` folder AND a key of the embedded template manifest, or
 * a path the engine serves itself.
 *
 * ## Why this check exists
 *
 * Three form templates (`hiring`, `staff-requests` and one since folded into
 * `registrations`) pointed a form at a video under `public/` that was never
 * committed: the root `.gitignore` ignores `*.mp4`/`*.webm`. `sovrium dev`
 * reads the disk, where the file sat,
 * so the author saw it play; an installed template, built from the embedded
 * manifest, answered 404. Neither half alone catches it: the disk had the file,
 * and the manifest is only correct about what it holds, not about what the
 * config asks for. This joins the two.
 *
 * ## What it reads
 *
 *   - every template directory under `src/templates/` that holds an
 *     `app.yaml`, its `app*.yaml` and every `config/**` YAML file, PARSED
 *     (`Bun.YAML`), so a path quoted in a comment is not a reference;
 *   - every string value of those documents, for root-relative tokens with a
 *     file extension (`/a/b.png`, also inside `url(/a.css)` or prose); a
 *     route without an extension (`/blog/:slug`) is not an asset;
 *   - the keys of `TEMPLATE_FILES` in
 *     `src/infrastructure/assets/embedded-static-assets.generated.ts`, a literal
 *     complete in that one file (importing it would make every listed file an
 *     import a missing one breaks).
 *
 * An agent's knowledge document path (`knowledge.documents[].path`) is a file
 * of the app root, not of `public/`, and is looked up there.
 *
 * A path the engine answers itself is listed in {@link ENGINE_SERVED}, each
 * row naming the route that serves it. ENFORCING, no baseline. Skip flag:
 * `--skip-template-asset-references`.
 *
 * Not covered: `seed/` data and `template.yaml` (the index entry, not the
 * app), a path built at runtime from a field value, and whether the bytes play.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { TEMPLATE_ROOT_FILE } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-template-asset-references'
export const TEMPLATES_DIR = 'src/templates'
export const MANIFEST_PATH = 'src/infrastructure/assets/embedded-static-assets.generated.ts'

/** A path the engine serves itself, with the route that does. */
interface EngineServed {
  readonly pattern: RegExp
  readonly servedBy: string
}

export const ENGINE_SERVED: readonly EngineServed[] = [
  { pattern: /^\/api\//, servedBy: 'the engine API (src/presentation/api/)' },
  {
    pattern: /^\/forms\/[^/]+\/qr\.svg$/,
    servedBy: 'GET /forms/:name/qr.svg (src/presentation/api/forms/routes.ts)',
  },
  { pattern: /^\/forms\/embed\.js$/, servedBy: 'GET /forms/embed.js (forms/routes.ts)' },
  { pattern: /^\/agents\/embed\.js$/, servedBy: 'GET /agents/embed.js (agents/embed-routes.ts)' },
  {
    pattern: /^\/(llms|llms-full|robots)\.txt$|^\/sitemap\.xml$/,
    servedBy: 'the SEO routes (src/presentation/api/pages/seo-routes.ts)',
  },
]

/**
 * A root-relative path with an extension, at the start of a string or after a
 * delimiter (space, quote, `(`, `=`, `,`), never after a host (`https://x/a.png`)
 * nor a route parameter (`/forms/:name/qr.svg` yields nothing).
 */
const ASSET_TOKEN =
  /(?:^|[\s("'=,[])(\/[A-Za-z0-9_\-.~%][A-Za-z0-9_\-.~%/]*\.[A-Za-z0-9]{1,8})(?=$|[\s)"'?#,;:!\]]|\.(?:\s|$))/g

/** The root-relative asset paths a string names. Pure. */
export const assetPaths = (text: string): readonly string[] =>
  [...text.matchAll(ASSET_TOKEN)]
    .map((match) => match[1] ?? '')
    .filter((path) => path !== '' && !path.startsWith('//'))

/** A string value of a parsed YAML document and the dotted key path that holds it. */
export interface KeyedString {
  readonly key: string
  readonly value: string
}

/** Every string value of a parsed YAML document, depth first, with its key path. Pure. */
export const stringValues = (value: unknown, key = ''): readonly KeyedString[] => {
  if (typeof value === 'string') return [{ key, value }]
  if (Array.isArray(value)) return value.flatMap((item, i) => stringValues(item, `${key}.${i}`))
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([name, item]) => stringValues(item, `${key}.${name}`))
  }
  return []
}

/**
 * Keys whose path is a file of the APP (rooted at the template directory, read
 * by the engine), not a URL under `public/`: an agent's knowledge documents.
 */
const APP_FILE_KEY = /\.knowledge\.documents\.\d+\.path$/

/** Where a referenced path must exist: the template's `public/`, or its app root. Pure. */
export const referenceRoot = (key: string): 'public' | 'app' =>
  APP_FILE_KEY.test(key) ? 'app' : 'public'

/** The engine route that serves `path`, or `undefined` when the template must ship it. Pure. */
export const engineServer = (path: string): string | undefined =>
  ENGINE_SERVED.find((row) => row.pattern.test(path))?.servedBy

/** One referenced path, where it was named, and the root it must exist under. */
export interface AssetReference {
  readonly template: string
  readonly file: string
  readonly path: string
  readonly root: 'public' | 'app'
}

export interface AssetFinding extends AssetReference {
  readonly missing: readonly ('disk' | 'manifest')[]
}

/** The manifest key of a reference (`<template>/public/a.png`, `<template>/knowledge/a.md`). Pure. */
export const manifestKey = (reference: AssetReference): string =>
  `${reference.template}${reference.root === 'public' ? '/public' : ''}${decodeURI(reference.path)}`

/**
 * The findings for a set of references: a path neither engine-served nor both
 * on disk under `public/` and keyed in the manifest. Pure over its inputs.
 */
export const findMissingAssets = (
  references: readonly AssetReference[],
  onDisk: (reference: AssetReference) => boolean,
  manifest: ReadonlySet<string>
): readonly AssetFinding[] =>
  references.flatMap((reference) => {
    if (engineServer(reference.path) !== undefined) return []
    const missing = [
      ...(onDisk(reference) ? [] : (['disk'] as const)),
      ...(manifest.has(manifestKey(reference)) ? [] : (['manifest'] as const)),
    ]
    return missing.length === 0 ? [] : [{ ...reference, missing }]
  })

/** The keys of `TEMPLATE_FILES` in the generated manifest's text. Pure. */
export const manifestKeys = (source: string): ReadonlySet<string> => {
  const start = source.indexOf('export const TEMPLATE_FILES = {')
  if (start < 0) return new Set()
  const end = source.indexOf('\n}', start)
  const block = source.slice(start, end < 0 ? undefined : end)
  return new Set([...block.matchAll(/^\s*"([^"]+)":/gm)].map((match) => match[1] ?? ''))
}

// ── canaries ────────────────────────────────────────────────────────────────

interface CanaryInput {
  readonly yaml: string
  readonly disk: readonly string[]
  readonly manifest: readonly string[]
}

const flagsInput = (input: CanaryInput): boolean => {
  const references = stringValues(Bun.YAML.parse(input.yaml)).flatMap(({ key, value }) =>
    assetPaths(value).map((path): AssetReference => ({
      template: 'demo',
      file: 'app.yaml',
      path,
      root: referenceRoot(key),
    }))
  )
  return (
    findMissingAssets(
      references,
      (reference) => input.disk.includes(reference.path),
      new Set(input.manifest.map((path) => `demo${path}`))
    ).length > 0
  )
}

export const TEMPLATE_ASSET_CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'a video on disk the manifest never embedded',
    input: { yaml: 'video:\n  src: /tour.mp4\n', disk: ['/tour.mp4'], manifest: [] },
    expect: 'flag',
    why: 'An ignored file on disk passes again, the exact 404 an installed template served.',
  },
  {
    name: 'a path inside css url() missing everywhere',
    input: { yaml: "style: 'background: url(/hero.avif)'\n", disk: [], manifest: [] },
    expect: 'flag',
    why: 'A path inside a value is no longer read, so only bare-string references are checked.',
  },
  {
    name: 'a shipped image',
    input: { yaml: 'logo: /logo.svg\n', disk: ['/logo.svg'], manifest: ['/public/logo.svg'] },
    expect: 'silent',
    why: 'A file both on disk and embedded is reported, so every template would fail.',
  },
  {
    name: "the engine's form QR code and llms.txt",
    input: {
      yaml: 'a: /forms/apply/qr.svg\nb: /llms.txt\nc: /api/openapi.json\n',
      disk: [],
      manifest: [],
    },
    expect: 'silent',
    why: 'Engine-served paths are no longer exempt, so a template may not link its own QR code.',
  },
  {
    name: 'a route, a full URL and a comment',
    input: {
      yaml: '# /commented.png\nhref: /blog/first-post\nimage: https://cdn.example/x.png\n',
      disk: [],
      manifest: [],
    },
    expect: 'silent',
    why: 'Routes, other hosts or YAML comments read as asset references, so the check cries wolf.',
  },
  {
    name: "an agent's knowledge document shipped at the app root",
    input: {
      yaml: 'knowledge:\n  documents:\n    - { path: /knowledge/a.md, label: A }\n',
      disk: ['/knowledge/a.md'],
      manifest: ['/knowledge/a.md'],
    },
    expect: 'silent',
    why: 'A knowledge path is looked up under public/ again, where it never is.',
  },
  {
    name: "an agent's knowledge document shipped only under public/",
    input: {
      yaml: 'knowledge:\n  documents:\n    - { path: /knowledge/a.md, label: A }\n',
      disk: ['/knowledge/a.md'],
      manifest: ['/public/knowledge/a.md'],
    },
    expect: 'flag',
    why: 'A knowledge document is no longer checked at the app root, so a missing one passes.',
  },
]

// ── the tree ────────────────────────────────────────────────────────────────

const yamlFiles = (dir: string): readonly string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => join(dir, name))
    : []

/** Every template's config files and the asset references in them. */
export const readTemplateReferences = (
  root: string = REPO_ROOT
): {
  readonly templates: readonly string[]
  readonly files: number
  readonly strings: number
  readonly references: readonly AssetReference[]
} => {
  const templatesDir = join(root, TEMPLATES_DIR)
  const templates = readdirSync(templatesDir)
    .filter((name) => statSync(join(templatesDir, name)).isDirectory())
    .filter((name) => existsSync(join(templatesDir, name, 'app.yaml')))
    .toSorted()
  let files = 0
  let strings = 0
  const references: AssetReference[] = []
  for (const template of templates) {
    const dir = join(templatesDir, template)
    const appFiles = readdirSync(dir)
      .filter((name) => TEMPLATE_ROOT_FILE.test(name))
      .map((name) => join(dir, name))
    for (const file of [...appFiles, ...yamlFiles(join(dir, 'config'))]) {
      files += 1
      const values = stringValues(Bun.YAML.parse(readFileSync(file, 'utf8')))
      strings += values.length
      const relative = file.slice(root.length + 1)
      for (const { key, value } of values) {
        for (const path of assetPaths(value)) {
          references.push({ template, file: relative, path, root: referenceRoot(key) })
        }
      }
    }
  }
  return { templates, files, strings, references }
}

/** Turn the findings into the gate's verdict. Pure. */
export const evaluateTemplateAssets = (
  findings: readonly AssetFinding[],
  referenced: number
): DriftOutcome =>
  findings.length === 0
    ? {
        ok: true,
        report: `Template Asset References: ${referenced} asset reference(s), each shipped or engine-served.`,
      }
    : {
        ok: false,
        report: [
          `Template Asset References: ${findings.length} referenced asset(s) a template does not ship:`,
          '',
          ...findings.map(
            (f) =>
              `  ${f.file}: ${f.path} (${f.root === 'public' ? 'public/' : 'app root'} file missing from ${f.missing.join(' and ')})`
          ),
          '',
          '  An installed template is built from the embedded manifest (public/ for a URL, the',
          '  app root for an agent knowledge path), so a file missing there answers 404 even',
          '  though `sovrium dev` reads it off the disk.',
          '  Commit the file under the template overlay (check the root .gitignore does not',
          '  ignore it), regenerate the manifest with',
          '  `bun run scripts/build/generate-embedded-static-assets.ts`, or drop the reference.',
          '  A path the ENGINE serves belongs in ENGINE_SERVED with the route that serves it.',
        ].join('\n'),
      }

export const runTemplateAssetReferences = (root: string = REPO_ROOT): DriftOutcome => {
  runCanaries(CHECK, TEMPLATE_ASSET_CANARIES, flagsInput)
  const tree = readTemplateReferences(root)
  const manifest = manifestKeys(readFileSync(join(root, MANIFEST_PATH), 'utf8'))
  assertFloors([
    {
      check: CHECK,
      name: 'template(s) with an app.yaml',
      actual: tree.templates.length,
      min: 10,
      why: 'The template walk collapsed (src/templates/ moved), so "all shipped" would mean "read nothing".',
    },
    {
      check: CHECK,
      name: 'template config YAML file(s) parsed',
      actual: tree.files,
      min: 100,
      why: 'The config walk stopped reaching config/**, so references there go unread.',
    },
    {
      check: CHECK,
      name: 'TEMPLATE_FILES key(s) in the manifest',
      actual: manifest.size,
      min: 500,
      why: 'The manifest block was renamed or reshaped, so every reference would read as missing (or the parse silently empty).',
    },
  ])
  const findings = findMissingAssets(
    tree.references,
    (reference) =>
      existsSync(
        join(
          root,
          TEMPLATES_DIR,
          reference.template,
          reference.root === 'public' ? 'public' : '',
          decodeURI(reference.path)
        )
      ),
    manifest
  )
  censusLine('Template Asset References', [
    `${tree.templates.length} template(s), ${tree.files} YAML file(s), ${tree.strings} string value(s), ${tree.references.length} asset reference(s), ${manifest.size} manifest key(s)`,
    `${ENGINE_SERVED.length} engine-served pattern(s)`,
    canaryCensus(TEMPLATE_ASSET_CANARIES),
    'not covered: seed/ data, template.yaml, paths built at runtime',
  ])
  return evaluateTemplateAssets(findings, tree.references.length)
}

if (import.meta.main) {
  const outcome = runTemplateAssetReferences()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
