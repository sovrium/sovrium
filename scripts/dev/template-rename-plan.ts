/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plan of `bun run template:rename`: the tree in, the whole rename out. Pure, so a
 * refusal is known before the first write and the test needs no template.
 */

import { basename } from 'node:path'
import { templateDirNames, templateNames, type TemplateNaming } from '../lib/template-names'
import {
  CATALOG_PATH,
  TEMPLATE_APPS_DIR,
  TEMPLATE_CATALOGUE,
  TEMPLATE_SPECS_DIR,
  TEMPLATES_ROOT,
} from '../lib/template-root'
import { vendorInSlug, vendorSlug, type TemplateVendor } from '../lib/template-vendors'
import {
  asRecord,
  misreadCatalogue,
  readBack,
  renamedCatalogue,
  topLevelBlock,
} from './template-catalogue-keys'
import {
  judgeLine,
  rewriteLinks,
  rewriteText,
  UNDECIDED_REASONS,
  usesNewId,
  type FileRole,
  type RenameNames,
  type UndecidedReason,
} from './template-rename-text'

export const OVERLAYS_DIR = 'scripts/build/template-sources/overlays'
export const NAMED_BASELINE = 'scripts/baselines/vendor-named-templates.json'

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface RenameOptions {
  readonly oldSlug: string
  readonly jobSlug: string
  /** Files or directories a peer holds, repo-relative. */
  readonly skip: readonly string[]
  readonly dryRun: boolean
}

/** A template of `catalog.json`, as far as the plan reads it. */
export interface CatalogueEntry extends TemplateNaming {
  readonly replaces?: readonly string[]
}

/** What the plan reads from the tree. */
export interface RenameContext {
  /** `catalog.yaml` `order`. */
  readonly order: readonly string[]
  readonly entries: Readonly<Record<string, CatalogueEntry>>
  readonly vendors: readonly TemplateVendor[]
  /** Every tracked path. */
  readonly tracked: readonly string[]
  /** Whether a repo-relative path exists on disk, tracked or not. */
  readonly exists: (path: string) => boolean
  /** The text of a tracked file that may hold one of the names, else `undefined`. */
  readonly read: (path: string) => string | undefined
}

export interface Move {
  readonly from: string
  readonly to: string
}

export interface FileEdit {
  /** Where the file is today; {@link movedPath} gives where it is written. */
  readonly path: string
  readonly count: number
  readonly text: string
}

export interface UndecidedLine {
  readonly path: string
  /** 1-based. */
  readonly line: number
  readonly reason: UndecidedReason
  /** What the report prints. */
  readonly text: string
  /** The whole line, as the rename writes it. */
  readonly source: string
}

/** Files left alone, by the reason they are. */
export interface LeftAlone {
  readonly reason: string
  readonly files: readonly string[]
}

export interface SkippedFile {
  readonly path: string
  readonly lines: readonly { readonly line: number; readonly text: string }[]
}

export interface RenamePlan {
  readonly refusals: readonly string[]
  /** What a merge needs, in order, when the job slug is already a template. */
  readonly mergeSteps: readonly string[]
  readonly moves: readonly Move[]
  readonly edits: readonly FileEdit[]
  readonly skipped: readonly SkippedFile[]
  readonly leftAlone: readonly LeftAlone[]
  readonly undecided: readonly UndecidedLine[]
  readonly importFacts: { readonly lines: number; readonly files: number }
  readonly studyLines: number
  readonly historyLines: number
}

const EMPTY: Omit<RenamePlan, 'refusals' | 'mergeSteps'> = {
  moves: [],
  edits: [],
  skipped: [],
  leftAlone: [],
  undecided: [],
  importFacts: { lines: 0, files: 0 },
  studyLines: 0,
  historyLines: 0,
}

export const under = (path: string, dir: string): boolean =>
  path === dir || path.startsWith(`${dir}/`)

// =============================================================================
// Files nothing here writes
// =============================================================================

const LEFT_ALONE: readonly {
  readonly reason: string
  readonly holds: (path: string) => boolean
}[] = [
  {
    reason: 'frozen snapshot of a release, held to a digest',
    holds: (path) => /^scripts\/baselines\/config-corpus(?:\.json$|\/)/.test(path),
  },
  {
    reason: "pinned capture of a tool's data, held to a digest",
    holds: (path) => under(path, 'scripts/baselines/import-sources'),
  },
  {
    reason: 'published history',
    holds: (path) => /(?:^|\/)(?:CHANGELOG[^/]*|embedded-changelog\.generated\.json)$/.test(path),
  },
  { reason: 'vendored source', holds: (path) => under(path, 'vendor') },
  {
    // Their old slugs are samples of what the vendor list refuses; a job name proves nothing there.
    reason: "names a vendor on purpose, to prove a vendor's name is refused",
    holds: (path) =>
      path === 'scripts/lib/template-vendors.test.ts' ||
      /^scripts\/drift\/check-competitor-names(?:\.test)?\.ts$/.test(path),
  },
  {
    reason: 'dated record',
    holds: (path) => /\d{4}-\d{2}-\d{2}/.test(path) && !path.startsWith('drizzle/'),
  },
]

/** The regeneration that rewrites a generated file, by the path it writes. */
const GENERATED: readonly { readonly holds: (path: string) => boolean; readonly by: string }[] = [
  { holds: (path) => path === CATALOG_PATH, by: 'bun run build:templates' },
  {
    holds: (path) => path === 'docs/architecture/layer-based-architecture/13-file-structure.md',
    by: 'bun run scripts/build/generate-file-structure-doc.ts',
  },
  {
    holds: (path) => /^SPEC-(?:PROGRESS|WARNINGS)\.md$/.test(path),
    by: 'bun run progress (after the merge, never in a lane)',
  },
  {
    holds: (path) => path === 'src/infrastructure/assets/embedded-static-assets.generated.ts',
    by: 'bun run scripts/build/generate-embedded-static-assets.ts',
  },
  { holds: (path) => /\.generated\.[a-z]+$/.test(path), by: 'its own generator' },
]

/** Every command to run after a rename, in order, with what it rewrites. */
export const REGENERATE: readonly { readonly command: string; readonly why: string }[] = [
  { command: 'bun run build:templates', why: 'the template tree and catalog.json' },
  {
    command: 'bun run build:template-design-records',
    why: 'its DESIGN.md, PRODUCT.md, .impeccable/',
  },
  {
    command: 'bun run scripts/build/generate-embedded-static-assets.ts',
    why: 'the paths the binary embeds',
  },
  {
    command: 'bun run build:licenses',
    why: 'the licence notices, where a font names the template that ships it',
  },
  { command: 'bun run build:css-assets', why: 'the class census of the templates' },
  { command: 'bun run build:docs', why: 'the manual, whose guides name the template' },
  {
    command: 'bun run scripts/build/generate-file-structure-doc.ts',
    why: '13-file-structure.md, which lists every directory',
  },
]

/**
 * The one check no lane gate runs: the desktop offers every template by its catalogue words,
 * and its Rust tests name templates by their slugs.
 */
export const DESKTOP_CHECK: readonly string[] = [
  'The desktop offers every template, and `bun run gates:lane` does not run its Rust tests:',
  '  bun run scripts/build/stage-desktop-sidecar.ts --placeholder',
  '  cargo test --manifest-path desktop/src-tauri/Cargo.toml --locked',
]

export const leftAloneReason = (path: string): string | undefined => {
  const kept = LEFT_ALONE.find(({ holds }) => holds(path))
  if (kept !== undefined) return kept.reason
  const generated = GENERATED.find(({ holds }) => holds(path))
  return generated === undefined ? undefined : `generated: ${generated.by}`
}

// =============================================================================
// The template's own sources
// =============================================================================

/** Set one top-level list of names in an `overlay.yaml`, touching no other line. */
export const setNameList = (
  text: string,
  key: string,
  names: readonly string[],
  after: readonly string[]
): string => {
  const line = names.length === 0 ? '' : `${key}: [${names.join(', ')}]\n`
  const flow = new RegExp(`^${key}:[ \\t]*\\[[^\\]]*\\][ \\t]*\\n`, 'm')
  const block = new RegExp(`^${key}:[ \\t]*\\n(?:[ \\t]*- .*\\n)+`, 'm')
  const written = [flow, block].find((pattern) => pattern.test(text))
  if (written !== undefined) return text.replace(written, () => line)
  // A new key goes after the last of its neighbours that is there.
  const lines = text.split('\n')
  const at = lines.findLastIndex((entry) => after.some((name) => entry.startsWith(`${name}:`)))
  return [...lines.slice(0, at + 1), line.trimEnd(), ...lines.slice(at + 1)].join('\n')
}

/** The overlay's text with its two name lists changed, or why it cannot be edited. */
export const editOverlayNames = (
  text: string,
  change: { readonly addFormer?: string; readonly dropReplaced: string }
): { readonly text: string } | { readonly error: string } => {
  const before = asRecord(Bun.YAML.parse(text))
  const listOf = (key: string): readonly string[] =>
    Array.isArray(before[key]) ? before[key].map(String) : []
  const replaces = listOf('replaces').filter((name) => name !== change.dropReplaced)
  const formerly =
    change.addFormer === undefined
      ? listOf('formerly')
      : [...new Set([...listOf('formerly'), change.addFormer])]
  const dropped =
    replaces.length === listOf('replaces').length
      ? text
      : setNameList(text, 'replaces', replaces, [])
  const edited =
    formerly.length === listOf('formerly').length
      ? dropped
      : setNameList(dropped, 'formerly', formerly, ['topics', 'headless', 'importFrom', 'replaces'])
  // Read it back: a shape the two patterns above do not know must not pass for an edit.
  const { replaces: _replaces, formerly: _formerly, ...rest } = before
  const expected = {
    ...rest,
    ...(replaces.length > 0 ? { replaces } : {}),
    ...(formerly.length > 0 ? { formerly } : {}),
  }
  return Bun.deepEquals(asRecord(Bun.YAML.parse(edited)), expected)
    ? { text: edited }
    : { error: 'its `replaces` or `formerly` is written in a shape this command cannot edit' }
}

/** The ratchet of vendor-named templates without one slug. */
export const dropFromBaseline = (text: string, slug: string): string => {
  const names = JSON.parse(text) as readonly string[]
  return `${JSON.stringify(
    names.filter((name) => name !== slug),
    null,
    2
  )}\n`
}

// =============================================================================
// Refusals
// =============================================================================

/**
 * What joining a template into a live one needs, in the order that keeps every
 * intermediate state readable by the generator. Two templates become one, so each step is
 * a choice this command cannot make.
 */
export const mergeSteps = (oldSlug: string, jobSlug: string, dir: string): readonly string[] => [
  `Content: move what \`${jobSlug}\` lacks from ${OVERLAYS_DIR}/${oldSlug}/tree/ into its own tree/ (tables, pages, forms, automations, seed, library), and fold the "Coming from" steps into its template.yaml: \`migrate\` holds one entry per tool, each complete on its own.`,
  `Specs, before the stories: move the criteria worth keeping from ${TEMPLATE_SPECS_DIR}/${dir}/ into ${TEMPLATE_SPECS_DIR}/${jobSlug}/, under ids from \`bun run ids:next APP-TEMPLATE-${jobSlug.toUpperCase()}\`: both number from 001, so a prefix swap collides. Rebuild each @regression. Leave no ${TEMPLATE_SPECS_DIR}/${dir}/: once a directory carries the job slug, spec selection reads that one only.`,
  `Stories: the same for ${TEMPLATE_APPS_DIR}/${dir}/stories.md, with the old-to-new id map applied to decisions.md; move its captures and reviews.`,
  `In ONE edit, because the generator refuses each half alone: delete ${OVERLAYS_DIR}/${oldSlug}/ and its \`order\`, \`ready\` and \`bringIn\` rows in ${TEMPLATE_CATALOGUE}; in the overlay of \`${jobSlug}\`, add the old overlay's \`importFrom\` (a tool has one template, and a fetch scheme needs an owner), its \`replaces\`, its \`formerly\` and \`${oldSlug}\` itself in \`formerly\`.`,
  `\`git rm -r ${TEMPLATES_ROOT}/${oldSlug}\`: the generator cleans the output of overlays that exist, never of one that is gone.`,
  `Lists of templates: remove \`${oldSlug}\` from ${NAMED_BASELINE} and from LAYER_CHILDREN.templates (eslint/layout.ts); drop its rows in README.md, ${TEMPLATES_ROOT}/README.md, src/docs/guides/ and specs/accessibility/rgaa-sweep.spec.ts.`,
  `Pointers to it become \`${jobSlug}\`: the tool's row in desktop/src-tauri/src/start_doors.rs, RETIRED_TO_SUCCESSOR and FORMER_TO_CURRENT in specs/cli/init-aliases.spec.ts, the tables of init-aliases.md and templates-from-a-tool.md, and every \`--template ${oldSlug}\`.`,
  'Regenerate as after a rename, then the two baselines whose rows name a template: `bun run scripts/drift/check-sql-read-shape.ts --update-baseline` (it only removes; add new rows by hand) and `FORMULA_DDL_BASELINE=write bun test src/infrastructure/database/formula/formula-ddl-corpus.test.ts`.',
]

const slugRefusals = (options: RenameOptions, context: RenameContext): readonly string[] => {
  const { oldSlug, jobSlug } = options
  const holder = (key: 'formerly', slug: string): string | undefined =>
    Object.entries(context.entries).find(([, entry]) => entry[key]?.includes(slug))?.[0]
  const renamedTo = holder('formerly', oldSlug)
  const formerOf = holder('formerly', jobSlug)
  const vendor = vendorInSlug(jobSlug, context.vendors)
  return [
    ...(context.order.includes(oldSlug)
      ? context.exists(`${OVERLAYS_DIR}/${oldSlug}/overlay.yaml`)
        ? []
        : [`\`${oldSlug}\` has no overlay under ${OVERLAYS_DIR}/: it is written by hand`]
      : [
          `\`${oldSlug}\` is not a template of ${TEMPLATE_CATALOGUE}` +
            (renamedTo === undefined ? '' : `: it is already a former name of \`${renamedTo}\``),
        ]),
    ...(KEBAB.test(jobSlug) ? [] : [`\`${jobSlug}\` is not kebab-case`]),
    ...(vendor === undefined
      ? []
      : [`\`${jobSlug}\` is named after ${vendor}: name the template for the job it does`]),
    ...(jobSlug.split('-').some((part) => /^alternatives?$/.test(part))
      ? [`\`${jobSlug}\` says what the template replaces: name it for the job it does`]
      : []),
    ...(formerOf === undefined
      ? []
      : [`\`${jobSlug}\` is a former name of \`${formerOf}\`, which still answers to it`]),
  ]
}

/** The template's one directory under a parent, or why there is none to move. */
export const ownDirectory = (
  parent: string,
  options: RenameOptions,
  context: RenameContext
): { readonly name: string } | { readonly error: string } => {
  const names = templateNames(options.oldSlug, context.entries, context.vendors)
  const exists = (name: string): boolean => context.exists(`${parent}/${name}`)
  const [name = options.oldSlug, ...others] = templateDirNames(names, exists)
  if (others.length > 0) {
    return { error: `${parent}/ holds several of its directories: ${[name, ...others].join(', ')}` }
  }
  return exists(name)
    ? { name }
    : { error: `${parent}/ holds no directory of \`${options.oldSlug}\`` }
}

/** Every directory the rename moves, and the storyline spec inside the specs. */
const planMoves = (
  options: RenameOptions,
  dir: string,
  context: RenameContext
): readonly Move[] => {
  const { oldSlug, jobSlug } = options
  const pairs = [
    [`${OVERLAYS_DIR}/${oldSlug}`, `${OVERLAYS_DIR}/${jobSlug}`],
    [`${TEMPLATES_ROOT}/${oldSlug}`, `${TEMPLATES_ROOT}/${jobSlug}`],
    [`${TEMPLATE_SPECS_DIR}/${dir}`, `${TEMPLATE_SPECS_DIR}/${jobSlug}`],
    [`${TEMPLATE_APPS_DIR}/${dir}`, `${TEMPLATE_APPS_DIR}/${jobSlug}`],
  ] as const
  const storyline = `${TEMPLATE_SPECS_DIR}/${dir}/${dir}.spec.ts`
  return [
    ...pairs.filter(([from, to]) => from !== to),
    ...(dir !== jobSlug && context.tracked.includes(storyline)
      ? [
          [
            `${TEMPLATE_SPECS_DIR}/${jobSlug}/${dir}.spec.ts`,
            `${TEMPLATE_SPECS_DIR}/${jobSlug}/${jobSlug}.spec.ts`,
          ] as const,
        ]
      : []),
  ].map(([from, to]) => ({ from, to }))
}

/** Where a file is once the moves ran. */
export const movedPath = (path: string, moves: readonly Move[]): string =>
  moves.reduce(
    (current, { from, to }) =>
      under(current, from) ? `${to}${current.slice(from.length)}` : current,
    path
  )

const skipRefusals = (
  options: RenameOptions,
  moves: readonly Move[],
  context: RenameContext
): readonly string[] => {
  const needed = [TEMPLATE_CATALOGUE, NAMED_BASELINE]
  return options.skip.flatMap((skip) => {
    if (!context.tracked.some((path) => under(path, skip)))
      return [`--skip ${skip}: no such tracked path`]
    const moving = moves.find(({ from }) => under(skip, from) || under(from, skip))
    if (moving !== undefined)
      return [`--skip ${skip}: ${moving.from} moves, so a peer must land it first`]
    return needed.some((path) => under(path, skip))
      ? [`--skip ${skip}: the rename is not one without that file`]
      : []
  })
}

// =============================================================================
// The plan
// =============================================================================

export const roleOf = (path: string, oldSlug: string, dir: string): FileRole => {
  if (under(path, `${TEMPLATE_APPS_DIR}/${dir}/research`)) return 'study'
  if (
    [
      `${OVERLAYS_DIR}/${oldSlug}`,
      `${TEMPLATE_SPECS_DIR}/${dir}`,
      `${TEMPLATE_APPS_DIR}/${dir}`,
    ].some((own) => under(path, own))
  )
    return 'own'
  return path === 'docs/user-stories/decisions.md' || under(path, 'docs/architecture/decisions')
    ? 'decision'
    : 'other'
}

/** The part of a line around what was found, on one short row. Pure. */
export const excerpt = (line: string, at: number, width = 110): string => {
  const start = at < width - 30 ? 0 : at - 40
  const cut = line.slice(start, start + width)
  return `${start > 0 ? '…' : ''}${cut.trim()}${start + width < line.length ? '…' : ''}`
}

/** Whether a line of the template's own overlay is one of its import facts by place. */
export const importPlace = (
  path: string,
  lines: readonly string[]
): ((index: number) => boolean) => {
  if (basename(path) === 'overlay.yaml')
    return (index) => /^(?:importFrom|formerly):/.test(lines[index] ?? '')
  if (basename(path) !== 'template.yaml') return () => false
  const [first, end] = topLevelBlock(lines, 'migrate')
  return (index) => index >= first && index < end
}

interface Scan {
  readonly undecided: readonly UndecidedLine[]
  readonly facts: number
  readonly study: number
  readonly history: number
}

const scanFile = (
  path: string,
  before: string,
  rewritten: { readonly text: string; readonly held: ReadonlyMap<number, UndecidedReason> },
  role: FileRole,
  names: RenameNames
): Scan => {
  const original = before.split('\n')
  const lines = rewritten.text.split('\n')
  const inPlace = role === 'own' ? importPlace(path, lines) : () => false
  const counts = { facts: 0, study: 0, history: 0 }
  const undecided = lines.flatMap((line, index): readonly UndecidedLine[] => {
    const at = (reason: UndecidedReason, column: number): readonly UndecidedLine[] => [
      { path, line: index + 1, reason, text: excerpt(line, column), source: line },
    ]
    const heldFor = rewritten.held.get(index)
    if (heldFor !== undefined) {
      const named = [
        names.oldSlug,
        `former ${names.jobSlug}`,
        `former \`${names.jobSlug}`,
        names.jobSlug,
      ]
      return at(heldFor, Math.max(0, line.indexOf(named.find((name) => line.includes(name)) ?? '')))
    }
    const newId = role === 'decision' ? -1 : usesNewId(original[index] ?? '', names.jobSlug)
    if (newId >= 0) return at('idInUse', newId)
    if (inPlace(index)) {
      counts.facts += 1
      return []
    }
    const verdict = judgeLine(line, lines[index + 1] ?? '', role, names)
    if (verdict.kind === 'undecided') return at(verdict.reason, verdict.at)
    if (verdict.kind === 'import-fact') counts.facts += 1
    if (verdict.kind === 'study') counts.study += 1
    if (verdict.kind === 'history') counts.history += 1
    return []
  })
  return { undecided, ...counts }
}

/** The names the rename turns on, read off the catalogue. */
const namesFor = (options: RenameOptions, dir: string, context: RenameContext): RenameNames => {
  const { oldSlug, jobSlug } = options
  const { importFrom = [], formerly = [] } = context.entries[oldSlug] ?? {}
  const storyline = `${TEMPLATE_SPECS_DIR}/${dir}/${dir}.spec.ts`
  return {
    oldSlug,
    jobSlug,
    dir,
    vendors: context.vendors.filter(
      (vendor) =>
        vendor.importTools.some((tool) => importFrom.includes(tool)) ||
        vendorSlug(vendor.name) === dir
    ),
    importTools: importFrom,
    formerNames: formerly,
    retiredUnder: Object.entries(context.entries).find(([, entry]) =>
      entry.replaces?.includes(jobSlug)
    )?.[0],
    specNameIsUnique: !context.tracked.some(
      (path) => basename(path) === `${dir}.spec.ts` && path !== storyline && !under(path, 'vendor')
    ),
  }
}

interface SourceEdits {
  readonly texts: ReadonlyMap<string, string>
  readonly errors: readonly string[]
}

/** The three source files whose CONTENT says the name: two overlays at most, and the ratchet. */
const planSources = (names: RenameNames, read: (path: string) => string): SourceEdits => {
  const own = `${OVERLAYS_DIR}/${names.oldSlug}/overlay.yaml`
  const holder =
    names.retiredUnder === undefined ? own : `${OVERLAYS_DIR}/${names.retiredUnder}/overlay.yaml`
  const overlays = [...new Set([own, holder])].map((path) => ({
    path,
    result: editOverlayNames(read(path), {
      dropReplaced: names.jobSlug,
      ...(path === own ? { addFormer: names.oldSlug } : {}),
    }),
  }))
  return {
    texts: new Map([
      ...overlays.flatMap(({ path, result }) =>
        'text' in result ? [[path, result.text] as const] : []
      ),
      [NAMED_BASELINE, dropFromBaseline(read(NAMED_BASELINE), names.oldSlug)],
    ]),
    errors: overlays.flatMap(({ path, result }) =>
      'error' in result ? [`${path}: ${result.error}`] : []
    ),
  }
}

/** Every line a rewrite would change or a person must read, for a file nobody touches now. */
const skippedLines = (
  path: string,
  text: string,
  role: FileRole,
  names: RenameNames
): SkippedFile => {
  const rewritten = rewriteText(text, path, role, names)
  const { undecided } = scanFile(path, text, rewritten, role, names)
  const before = text.split('\n')
  const changed = rewritten.text
    .split('\n')
    .flatMap((line, index) => (line === before[index] ? [] : [index + 1]))
  const lines = [...new Set([...changed, ...undecided.map(({ line }) => line)])]
  return {
    path,
    lines: lines
      .toSorted((a, b) => a - b)
      .map((line) => {
        const source = before[line - 1] ?? ''
        return { line, text: excerpt(source, Math.max(0, source.indexOf(names.oldSlug))) }
      }),
  }
}

/** The whole rename, or why it cannot be. Pure over its context. */
export const planRename = (options: RenameOptions, context: RenameContext): RenamePlan => {
  const { oldSlug, jobSlug } = options
  const refuse = (refusals: readonly string[], steps: readonly string[] = []): RenamePlan => ({
    ...EMPTY,
    refusals,
    mergeSteps: steps,
  })

  const early = slugRefusals(options, context)
  if (early.length > 0) return refuse(early)
  const specs = ownDirectory(TEMPLATE_SPECS_DIR, options, context)
  const stories = ownDirectory(TEMPLATE_APPS_DIR, options, context)
  const missing = [specs, stories].flatMap((found) => ('error' in found ? [found.error] : []))
  if ('error' in specs || 'error' in stories) return refuse(missing)
  if (specs.name !== stories.name) {
    return refuse([`its specs are in \`${specs.name}\` and its stories in \`${stories.name}\``])
  }
  const dir = specs.name
  if (context.order.includes(jobSlug)) {
    return refuse(
      [`\`${jobSlug}\` is already a template: this is a merge, not a rename`],
      oldSlug === jobSlug ? [] : mergeSteps(oldSlug, jobSlug, dir)
    )
  }
  const moves = planMoves(options, dir, context)
  const inTheWay = moves
    .filter(({ to }) => context.exists(to))
    .map(({ to }) => `${to} already exists`)
  const late = [
    ...moves
      .slice(0, 2)
      .filter(({ from }) => !context.exists(from))
      .map(({ from }) => `${from} does not exist`),
    ...inTheWay,
    ...skipRefusals(options, moves, context),
  ]
  if (late.length > 0) return refuse(late)

  const names = namesFor(options, dir, context)
  const required = [
    `${OVERLAYS_DIR}/${oldSlug}/overlay.yaml`,
    ...(names.retiredUnder === undefined
      ? []
      : [`${OVERLAYS_DIR}/${names.retiredUnder}/overlay.yaml`]),
    NAMED_BASELINE,
    TEMPLATE_CATALOGUE,
  ].filter((path) => context.read(path) === undefined)
  if (required.length > 0) return refuse(required.map((path) => `${path} cannot be read`))
  const heldBy = options.skip.filter((skip) =>
    under(`${OVERLAYS_DIR}/${names.retiredUnder ?? oldSlug}/overlay.yaml`, skip)
  )
  if (heldBy.length > 0) {
    return refuse(heldBy.map((skip) => `--skip ${skip}: it holds \`${jobSlug}\` in \`replaces\``))
  }

  // The sources first: a name list is edited as written, before any token moves.
  const generated = `${TEMPLATES_ROOT}/${oldSlug}`
  const edits: FileEdit[] = []
  const skipped: SkippedFile[] = []
  const undecided: UndecidedLine[] = []
  const left = new Map<string, string[]>([
    ['generated: bun run build:templates', [`${generated}/`]],
  ])
  const totals = { facts: 0, factFiles: 0, study: 0, history: 0 }
  const sources = planSources(names, (path) => context.read(path) ?? '')
  if (sources.errors.length > 0) return refuse(sources.errors)

  for (const path of context.tracked) {
    const before = context.read(path)
    if (before === undefined || under(path, generated)) continue
    const role = roleOf(path, oldSlug, dir)
    const alone = leftAloneReason(path)
    if (alone !== undefined) {
      const rewritten = rewriteText(before, path, role, names)
      if (rewritten.count + rewritten.held.size > 0)
        left.set(alone, [...(left.get(alone) ?? []), path])
      const links = path.endsWith('.md') ? linkLines(before, path, names) : []
      undecided.push(...links)
      continue
    }
    if (options.skip.some((skip) => under(path, skip))) {
      const lines = skippedLines(path, before, role, names)
      if (lines.lines.length > 0) skipped.push(lines)
      continue
    }
    const source = sources.texts.get(path)
    const rewritten =
      source === undefined
        ? rewriteText(before, path, role, names)
        : { text: source, count: 1, held: new Map<number, UndecidedReason>() }
    if (rewritten.text !== before) {
      edits.push({ path, count: rewritten.count, text: rewritten.text })
    }
    if (path === NAMED_BASELINE) continue
    const scan = scanFile(path, source ?? before, rewritten, role, names)
    undecided.push(
      ...(source === undefined
        ? scan.undecided
        : scan.undecided.filter(({ reason }) => reason !== 'embedded'))
    )
    totals.facts += scan.facts
    totals.factFiles += scan.facts > 0 ? 1 : 0
    totals.study += scan.study
    totals.history += scan.history
  }

  const catalogue = edits.find(({ path }) => path === TEMPLATE_CATALOGUE)
  const misread = misreadCatalogue(
    readBack(catalogue?.text ?? ''),
    renamedCatalogue(context.read(TEMPLATE_CATALOGUE) ?? '', oldSlug, jobSlug)
  )
  if (misread !== undefined) return refuse([misread])
  const reasons = Object.keys(UNDECIDED_REASONS)
  return {
    refusals: [],
    mergeSteps: [],
    moves,
    edits,
    skipped,
    leftAlone: [...left].map(([reason, files]) => ({ reason, files })),
    undecided: undecided.toSorted((a, b) => reasons.indexOf(a.reason) - reasons.indexOf(b.reason)),
    importFacts: { lines: totals.facts, files: totals.factFiles },
    studyLines: totals.study,
    historyLines: totals.history,
  }
}

const collapsed = (line: string): string => line.replaceAll(/[\s-]+/g, ' ').trim()

/**
 * Where a listed line is once the formatter has run over the written files: a shorter name
 * can pull a call back onto one line, which moves every line under it. A line the formatter
 * itself rewrote keeps the number it had. Pure.
 */
export const relocate = (
  undecided: readonly UndecidedLine[],
  formatted: (path: string) => string | undefined
): readonly UndecidedLine[] => {
  const files = Map.groupBy(undecided, ({ path }) => path)
  const linesOf = new Map(
    [...files.keys()].map((path) => [path, formatted(path)?.split('\n').map(collapsed)] as const)
  )
  return undecided.map((entry) => {
    const wanted = collapsed(entry.source)
    const at = (linesOf.get(entry.path) ?? [])
      .flatMap((line, index) => (line === wanted ? [index + 1] : []))
      .toSorted((a, b) => Math.abs(a - entry.line) - Math.abs(b - entry.line))[0]
    return at === undefined ? entry : { ...entry, line: at }
  })
}

/** The links a file nobody rewrites holds into the stories directory that moves. */
const linkLines = (text: string, path: string, names: RenameNames): readonly UndecidedLine[] => {
  // A record inside the directory moves with what it links to.
  if (under(path, `${TEMPLATE_APPS_DIR}/${names.dir}`)) return []
  return text.split('\n').flatMap((line, index) => {
    const { count } = rewriteLinks(line, path, names)
    return count === 0
      ? []
      : [
          {
            path,
            line: index + 1,
            reason: 'link' as const,
            text: excerpt(line, line.indexOf('](')),
            source: line,
          },
        ]
  })
}
