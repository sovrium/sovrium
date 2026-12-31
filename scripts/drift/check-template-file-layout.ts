#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Template File Layout: every part of every shipped template is in the file the
 * one project layout gives it (ADR-273 D1, DEC-2173 A1).
 *
 * ## Why this check exists
 *
 * An app built with an AI, one opened from a bundle and one begun from a
 * template are written in the same files, so an AI that has worked on one knows
 * where everything is in the next. The engine writes that layout on every road
 * but one: a template is written by hand, in its overlay.
 *
 * ## The layout is imported, never restated
 *
 * `src/domain/models/app/app-file-layout.ts` says which keys have a file per
 * member, which have one file, and what each file is called. This check holds no
 * key and no folder of its own: a key that gains a file there turns red here on
 * every template that has not moved it, with no edit to this file. The canaries
 * are built from the same lists, one per key, so a key this reader does not
 * reach throws. A key the module gives no file to stays in the root file.
 *
 * ## What it reads
 *
 * What SHIPS, `src/templates/<slug>/`, not the overlays it is generated from: it
 * is the only tree that holds the hand-written starter, the files an archetype
 * brings and the overlays' own, composed. Every root file of a template is held,
 * `app.yaml` and any `app.<variant>.yaml` beside it. A red line names the file a
 * person EDITS: the overlay's, or the archetype's when the overlay takes it from
 * there, or the template itself when no overlay writes it. That the two trees
 * agree is `Generated Assets Drift`'s to say.
 *
 * ENFORCING against a drain-only baseline
 * (`scripts/baselines/template-file-layout.json`). Skip flag:
 * `--skip-template-file-layout`. Contract: the `Template File Layout` paragraph
 * of `docs/architecture/quality-gates.md`.
 *
 * Not covered: what is under `library/` (it keeps the place `sovrium library
 * add` gives it), the pieces a page includes, and a file nothing names.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import * as Schema from 'effect/Schema'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { includeOf } from '@/domain/kernel/config-parsing/ref-write-back'
import {
  comparedPlace,
  LAYOUT_MEMBER_KEYS,
  LAYOUT_SINGLE_KEYS,
  memberPlaceOf,
  singlePlaceOf,
} from '@/domain/models/app/app-file-layout'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  diffAgainstBaseline,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { excludeRuntimeArtefacts, REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { TEMPLATE_ROOT_FILE } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Template File Layout'
const CHECK = 'check-template-file-layout'
const TEMPLATES_DIR = 'src/templates'
const SOURCES_DIR = 'scripts/build/template-sources'
const LAYOUT_MODULE = 'src/domain/models/app/app-file-layout.ts'
export const BASELINE_PATH = 'scripts/baselines/template-file-layout.json'

/** The folder `sovrium library add` installs in, whose files keep their place. */
const LIBRARY = 'library/'

/** What the layout module says, as this check asks it. */
export interface FileLayout {
  readonly memberKeys: readonly string[]
  readonly singleKeys: readonly string[]
  memberPlaceOf(key: string, name: string, isTaken: (place: string) => boolean): string
  singlePlaceOf(key: string, isTaken: (place: string) => boolean): string
  comparedPlace(place: string): string
}

/** The one layout, straight from its module. */
export const THE_LAYOUT: FileLayout = {
  memberKeys: LAYOUT_MEMBER_KEYS,
  singleKeys: LAYOUT_SINGLE_KEYS,
  memberPlaceOf,
  singlePlaceOf,
  comparedPlace,
}

/** A template: its YAML files, by path from its folder. */
export interface Template {
  readonly slug: string
  readonly files: ReadonlyMap<string, string>
}

/** A part that is not in the file the layout gives it. */
export interface Misplaced {
  readonly slug: string
  /** The root file that names the part. */
  readonly root: string
  /** `tables/clients`, or `auth` for a key kept in one file. */
  readonly part: string
  /** The file the part is written in today, from the template's folder. */
  readonly at: string
  /** What is wrong, completing "the file `at`: ". */
  readonly fault: string
}

/** What one reading of the templates saw. */
export interface Reading {
  readonly roots: number
  /** Parts of a key the layout gives files to, in their place or not. */
  readonly parts: number
  /** Parts the library installed, whose place is not judged. */
  readonly installed: number
  readonly misplaced: readonly Misplaced[]
}

/** The id a part is known by in the baseline. */
export const partId = ({ slug, root, part }: Misplaced): string => `${slug}/${root}#${part}`

/** What the file of a member is named after: its name, or the id of one that has none. */
const calledOf = (member: unknown): string | undefined =>
  isRecord(member)
    ? [member['name'], member['id']].find((said) => typeof said === 'string')
    : undefined

/** One root file of a template, held to `layout`. Pure. */
const readRoot = (template: Template, root: string, layout: FileLayout): Reading => {
  const read = (path: string): unknown => Bun.YAML.parse(template.files.get(path) ?? 'null')
  const targetOf = (ref: string): string => posix.join(posix.dirname(root), ref)
  // A place another file stands at is not free, so `person-2.yaml` is right beside `Person.yaml`.
  const takenBeside = (path: string | undefined) => {
    const others = new Set(
      [...template.files.keys()].filter((file) => file !== path).map(layout.comparedPlace)
    )
    return (place: string): boolean => others.has(layout.comparedPlace(place))
  }
  const app = read(root)
  const misplaced: Misplaced[] = []
  let parts = 0
  let installed = 0
  const report = (part: string, at: string, fault: string): void => {
    misplaced.push({ slug: template.slug, root, part, at, fault })
  }

  for (const [key, value] of Object.entries(isRecord(app) ? app : {})) {
    const include = includeOf(value)
    const at = include === undefined ? undefined : targetOf(include)
    if (layout.memberKeys.includes(key)) {
      if (!Array.isArray(value)) {
        parts += 1
        report(key, at ?? root, `the list of \`${key}\` belongs in ${root}, one line per file`)
        continue
      }
      for (const [index, member] of value.entries()) {
        const ref = includeOf(member)
        const file = ref === undefined ? undefined : targetOf(ref)
        if (file?.startsWith(LIBRARY) === true) {
          installed += 1
          continue
        }
        parts += 1
        if (file !== undefined && !template.files.has(file)) {
          report(`${key}/${file}`, root, `\`${key}\` names ${file}, which is not there`)
          continue
        }
        const name = calledOf(file === undefined ? member : read(file))
        if (name === undefined) {
          report(`${key}/${String(index)}`, file ?? root, `a part of \`${key}\` has no name`)
          continue
        }
        const place = layout.memberPlaceOf(key, name, takenBeside(file))
        if (file !== place) {
          report(`${key}/${name}`, file ?? root, `\`${name}\` of \`${key}\` belongs in ${place}`)
        }
      }
    } else if (layout.singleKeys.includes(key)) {
      // A word (`analytics: true`) fills no file: it stays where its key is.
      if (!isRecord(value) && !Array.isArray(value)) continue
      parts += 1
      const place = layout.singlePlaceOf(key, takenBeside(at))
      if (at !== place) report(key, at ?? root, `\`${key}\` belongs in ${place}`)
      else if (!template.files.has(at)) report(key, root, `\`${key}\` names ${at}, not there`)
    } else if (at !== undefined) {
      report(key, at, `\`${key}\` belongs in ${root}: the layout gives it no file`)
    }
  }
  return { roots: 1, parts, installed, misplaced }
}

/** Every root file of every template, held to `layout`. Pure. */
export const readLayout = (
  templates: readonly Template[],
  layout: FileLayout = THE_LAYOUT
): Reading =>
  templates
    .flatMap((template) =>
      [...template.files.keys()]
        .filter((path) => TEMPLATE_ROOT_FILE.test(path))
        .map((root) => readRoot(template, root, layout))
    )
    .reduce(
      (all, one) => ({
        roots: all.roots + one.roots,
        parts: all.parts + one.parts,
        installed: all.installed + one.installed,
        misplaced: [...all.misplaced, ...one.misplaced],
      }),
      { roots: 0, parts: 0, installed: 0, misplaced: [] }
    )

// ── canaries ────────────────────────────────────────────────────────────────

const probe = (files: Readonly<Record<string, unknown>>): Template => ({
  slug: 'probe',
  files: new Map(Object.entries(files).map(([path, tree]) => [path, Bun.YAML.stringify(tree)])),
})

const free = (): boolean => false

/**
 * One pair per key the layout names, so a key added there and not read here
 * throws, plus the shapes the reader has to tell apart.
 */
export const canariesOf = (layout: FileLayout): readonly Canary<Template>[] => {
  const members = layout.memberKeys.flatMap((key): readonly Canary<Template>[] => {
    const place = layout.memberPlaceOf(key, 'one', free)
    return [
      {
        name: `a member of ${key} written in the root file`,
        input: probe({ 'app.yaml': { [key]: [{ name: 'one' }] } }),
        expect: 'flag',
        why: `${key} is a key of the layout this reader does not reach.`,
      },
      {
        name: `a member of ${key} in its file`,
        input: probe({ 'app.yaml': { [key]: [{ $ref: `./${place}` }] }, [place]: { name: 'one' } }),
        expect: 'silent',
        why: 'A part in its place is reported, so every template would fail.',
      },
    ]
  })
  const singles = layout.singleKeys.map((key): Canary<Template> => ({
    name: `${key} written in the root file`,
    input: probe({ 'app.yaml': { [key]: { a: 1 } } }),
    expect: 'flag',
    why: `${key} is a key of the layout this reader does not reach.`,
  }))
  const key = layout.memberKeys[0] ?? ''
  const folder = posix.dirname(layout.memberPlaceOf(key, 'one', free))
  return [
    ...members,
    ...singles,
    {
      name: 'a file that is not called as the thing is stored',
      input: probe({
        'app.yaml': { [key]: [{ $ref: `./${folder}/site-visits.yaml` }] },
        [`${folder}/site-visits.yaml`]: { name: 'site_visits' },
      }),
      expect: 'flag',
      why: 'The commonest fault of the 66 (38 of them) passes again.',
    },
    {
      name: 'a file in a folder below the one of its key',
      input: probe({
        'app.yaml': { [key]: [{ $ref: `./${folder}/orders/one.yaml` }] },
        [`${folder}/orders/one.yaml`]: { name: 'one' },
      }),
      expect: 'flag',
      why: 'Only the last step of a path is compared, so a subfolder passes.',
    },
    {
      name: 'a part written in the root file of a variant',
      input: probe({ 'app.yaml': {}, 'app.postgres.yaml': { [key]: [{ name: 'one' }] } }),
      expect: 'flag',
      why: 'Only app.yaml is read, so the second root file of a template is never held.',
    },
    {
      name: 'a part the library installed',
      input: probe({
        'app.yaml': { [key]: [{ $ref: './library/block/hero.yaml' }] },
        'library/block/hero.yaml': { name: 'hero' },
      }),
      expect: 'silent',
      why: 'An installed part is told to leave the place `sovrium library add` gives it.',
    },
    {
      name: 'a key the layout gives no file to, in the root file',
      input: probe({ 'app.yaml': { 'no-such-key': { a: 1 } } }),
      expect: 'silent',
      why: 'The root file may no longer keep what the layout leaves in it.',
    },
  ]
}

// ── the tree ────────────────────────────────────────────────────────────────

/** Every template folder and the YAML in it, a booted template's own data left out. */
export const readTemplates = (root: string = REPO_ROOT): readonly Template[] => {
  const templatesDir = join(root, TEMPLATES_DIR)
  return readdirSync(templatesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
    .map((slug) => {
      const dir = join(templatesDir, slug)
      const paths = walkSync({
        root: dir,
        extensions: ['.yaml', '.yml'],
        filter: excludeRuntimeArtefacts,
      })
      return {
        slug,
        files: new Map(
          paths.map((path) => [toPosixPath(relative(dir, path)), readFileSync(path, 'utf8')])
        ),
      }
    })
}

/**
 * The file a person edits for `path` of a template, repository-relative: the
 * overlay's, the archetype's when the overlay takes the file from there, or the
 * shipped one when no overlay writes the template.
 */
export const editedFile = (slug: string, path: string, root: string = REPO_ROOT): string => {
  const overlay = `${SOURCES_DIR}/overlays/${slug}`
  if (!existsSync(join(root, overlay))) return `${TEMPLATES_DIR}/${slug}/${path}`
  const own = `${overlay}/tree/${path}`
  if (existsSync(join(root, own))) return own
  const index = join(root, overlay, 'overlay.yaml')
  const said: unknown = existsSync(index) ? Bun.YAML.parse(readFileSync(index, 'utf8')) : undefined
  const archetype = isRecord(said) ? said['archetype'] : undefined
  const shared = `${SOURCES_DIR}/archetypes/${String(archetype)}/tree/${path}`
  return existsSync(join(root, shared)) ? shared : own
}

const Baseline = Schema.Struct({
  $comment: Schema.String,
  rows: Schema.Array(Schema.Struct({ part: Schema.String, reason: Schema.String })),
})

const readRows = (root: string): typeof Baseline.Type =>
  readBaseline(join(root, BASELINE_PATH), Baseline, {
    check: CHECK,
    updateCommand: `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`,
  })

/** The verdict over what was read, the parts of the baseline left out. Pure but for `edited`. */
export const evaluateLayout = (
  { misplaced, parts, roots }: Reading,
  baselined: readonly string[],
  edited: (slug: string, path: string) => string
): DriftOutcome => {
  const { added, removed } = diffAgainstBaseline(misplaced.map(partId), baselined)
  const drained =
    removed.length === 0
      ? []
      : [
          `  In place now, still in ${BASELINE_PATH}: ${removed.join(', ')}.`,
          `  Drop them: bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`,
        ]
  if (added.length === 0) {
    return {
      ok: true,
      report: [
        `${TAG}: ${String(parts)} part(s) of ${String(roots)} root file(s), each in the file the layout gives it, ${String(baselined.length - removed.length)} baselined aside.`,
        ...drained,
      ].join('\n'),
    }
  }
  const fresh = new Set(added)
  return {
    ok: false,
    report: [
      `${TAG}: ${String(added.length)} part(s) of a template out of the one project layout:`,
      '',
      ...misplaced
        .filter((each) => fresh.has(partId(each)))
        .map(
          (each) =>
            `  ${edited(each.slug, each.at)}: ${each.fault}${each.at === each.root ? '' : ` (named by ${each.root})`}`
        ),
      '',
      '  Fix: move the part to the file its line names (from the folder of the root file), name that',
      '  file there with a `$ref`, then `bun run build:templates` (a path under src/templates/ is',
      '  written by hand: edit it where it is).',
      `  The layout is ${LAYOUT_MODULE}. Never change it, nor the baseline, to pass.`,
      ...drained,
    ].join('\n'),
  }
}

/** The templates the catalogue ships, by slug. */
const catalogued = (root: string): readonly string[] =>
  Object.keys(JSON.parse(readFileSync(join(root, TEMPLATES_DIR, 'catalog.json'), 'utf8')) as object)

export const runTemplateFileLayout = (
  options: { readonly root?: string; readonly layout?: FileLayout } = {}
): DriftOutcome => {
  const { root = REPO_ROOT, layout = THE_LAYOUT } = options
  const canaries = canariesOf(layout)
  runCanaries(CHECK, canaries, (template) => readLayout([template], layout).misplaced.length > 0)

  const templates = readTemplates(root)
  const reading = readLayout(templates, layout)
  const read = new Set(templates.filter(({ files }) => files.has('app.yaml')).map((t) => t.slug))
  const shipped = catalogued(root)
  assertFloors([
    {
      check: CHECK,
      name: 'key(s) the layout gives a file',
      actual: layout.memberKeys.length + layout.singleKeys.length,
      // A floor; the table only grows.
      min: 11,
      why: `${LAYOUT_MODULE} no longer lists its keys where this check reads them, so nothing has a place to be out of.`,
    },
    {
      check: CHECK,
      name: 'template(s) in the catalogue',
      actual: shipped.length,
      // A floor.
      min: 10,
      why: 'src/templates/catalog.json was reshaped, so the templates to read are unknown.',
    },
    {
      check: CHECK,
      name: 'catalogued template(s) read, each with an app.yaml',
      actual: shipped.filter((slug) => read.has(slug)).length,
      min: shipped.length,
      why: 'A shipped template was not read, or its root file has another name.',
    },
    {
      check: CHECK,
      name: 'part(s) seen',
      actual: reading.parts,
      // A floor.
      min: 400,
      why: 'The reader stopped finding the lists of the root files, so "each in its place" holds over nothing.',
    },
  ])
  const rows = readRows(root).rows.map(({ part }) => part)
  censusLine(TAG, [
    `${String(templates.length)} template(s), ${String(reading.roots)} root file(s), ${String(layout.memberKeys.length)} key(s) with a file per member and ${String(layout.singleKeys.length)} with one file, ${String(reading.parts)} part(s)`,
    `${String(reading.misplaced.length)} out of place, ${String(rows.length)} baselined (ENFORCING)`,
    canaryCensus(canaries),
    `not covered: ${String(reading.installed)} part(s) under library/, the pieces a page includes, a file nothing names`,
  ])
  return evaluateLayout(reading, rows, (slug, path) => editedFile(slug, path, root))
}

if (import.meta.main) {
  if (baselineUpdateRequested(process.argv.slice(2))) {
    // Drain only: a row leaves once its part is in place; none is added.
    const now = new Set(readLayout(readTemplates()).misplaced.map(partId))
    const baseline = readRows(REPO_ROOT)
    const rows = baseline.rows.filter(({ part }) => now.has(part))
    writeBaseline(join(REPO_ROOT, BASELINE_PATH), { ...baseline, rows })
    console.log(`${TAG}: ${String(rows.length)} row(s) kept in ${BASELINE_PATH}.`)
    process.exit(0)
  }
  const outcome = runTemplateFileLayout()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
