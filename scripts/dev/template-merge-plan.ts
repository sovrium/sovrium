/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plan of `bun run template:merge`: the tree in, the whole fold out. Pure, so a refusal
 * is known before the first write and the test needs no template.
 *
 * The target keeps its files. The folded template gives its names and import tools to the
 * target's overlay and its `migrate` entries to the target's manifest, loses its overlay, its
 * generated tree and its rows, and its surviving specs and stories move in beside the target's
 * under new ids. Which survive is a person's answer (`keep`); without it the plan is drawn as
 * if all did, and can only be a dry run.
 */

import { basename, dirname } from 'node:path'
import {
  TEMPLATE_APPS_DIR,
  TEMPLATE_CATALOGUE,
  TEMPLATE_SPECS_DIR,
  TEMPLATES_ROOT,
} from '../lib/template-root'
import { vendorInSlug, vendorSlug } from '../lib/template-vendors'
import { asRecord, foldCatalogue, readBack } from './template-catalogue-keys'
import {
  highestIds,
  idsOf,
  keepRefusals,
  regressionIds,
  renameRegressions,
  renumber,
  specTitles,
  storySections,
  type Keep,
  type SpecTitle,
  type StorySection,
} from './template-merge-ids'
import { joinedText, joinMigrate, type JoinedMigrate } from './template-merge-migrate'
import {
  linksInto,
  mergeText,
  type MergedText,
  type MergeReason,
  type MergeTargets,
} from './template-merge-text'
import {
  dropFromBaseline,
  excerpt,
  leftAloneReason,
  NAMED_BASELINE,
  OVERLAYS_DIR,
  ownDirectory,
  roleOf,
  setNameList,
  under,
  type FileEdit,
  type LeftAlone,
  type Move,
  type RenameContext,
  type SkippedFile,
} from './template-rename-plan'

export interface MergeOptions {
  /** The template that ends. */
  readonly folded: string
  /** The template that takes it in. */
  readonly target: string
  /** What survives, or `undefined` when nobody has said. */
  readonly keep: Keep | undefined
  readonly skip: readonly string[]
  readonly dryRun: boolean
}

/** What the plan reads from the tree. */
export interface MergeContext extends RenameContext {
  /** Whether two tracked files hold the same bytes. */
  readonly same: (a: string, b: string) => boolean
  /** Paths under the folded template's directories that hold uncommitted work. */
  readonly dirty: readonly string[]
}

export interface MergeUndecided {
  /** Where the line is today, and where it will be written. */
  readonly before: { readonly path: string; readonly line: number }
  readonly after: { readonly path: string; readonly line: number }
  readonly reason: MergeReason
  readonly text: string
  /** The whole line, as the merge writes it. */
  readonly source: string
}

/** The files of the folded overlay, against the target's. */
export interface ContentChoice {
  readonly onlyFolded: readonly string[]
  readonly differs: readonly string[]
  readonly same: number
  /** The folded template's "Coming from" entries: those the target took, those it already had. */
  readonly migrate: Pick<JoinedMigrate, 'added' | 'kept'>
}

export interface MergePlan {
  readonly refusals: readonly string[]
  readonly moves: readonly Move[]
  /** Files and directories removed once the moves ran. */
  readonly removals: readonly string[]
  /** Final path, final text. */
  readonly edits: readonly FileEdit[]
  readonly ids: ReadonlyMap<string, string>
  /** The three name lists of the target's overlay, as written. */
  readonly names: Readonly<Record<NameList, readonly string[]>>
  /** What became of the folded template's ready mark and import page. */
  readonly catalogue: readonly string[]
  readonly content: ContentChoice
  readonly stories: readonly StorySection[]
  readonly specs: readonly SpecTitle[]
  /** Moved spec files that hold a `@regression`. */
  readonly regressions: readonly string[]
  readonly skipped: readonly SkippedFile[]
  readonly leftAlone: readonly LeftAlone[]
  readonly undecided: readonly MergeUndecided[]
}

const NAME_LISTS = ['importFrom', 'replaces', 'formerly'] as const
type NameList = (typeof NAME_LISTS)[number]

const EMPTY: Omit<MergePlan, 'refusals'> = {
  moves: [],
  removals: [],
  edits: [],
  ids: new Map(),
  names: { importFrom: [], replaces: [], formerly: [] },
  catalogue: [],
  content: {
    onlyFolded: [],
    differs: [],
    same: 0,
    migrate: { added: [], kept: [] },
  },
  stories: [],
  specs: [],
  regressions: [],
  skipped: [],
  leftAlone: [],
  undecided: [],
}

/** Baselines keyed by template whose rows a merge would double: each has its own refresh. */
export const MERGE_BASELINES: readonly {
  readonly path: string
  readonly command: string
  readonly why: string
}[] = [
  {
    path: 'scripts/baselines/sql-read-shape-fallbacks.json',
    command: 'bun run scripts/drift/check-sql-read-shape.ts --update-baseline',
    why: 'it only removes: add the rows of content you moved in by hand',
  },
  {
    path: 'src/infrastructure/database/formula/formula-ddl-parity.baseline.json',
    command:
      'FORMULA_DDL_BASELINE=write bun test src/infrastructure/database/formula/formula-ddl-corpus.test.ts',
    why: 'the formulas of the templates',
  },
]

// =============================================================================
// Refusals
// =============================================================================

const formerNameOf = (slug: string, context: MergeContext): string | undefined =>
  Object.entries(context.entries).find(([, entry]) => entry.formerly?.includes(slug))?.[0]

const slugRefusals = (options: MergeOptions, context: MergeContext): readonly string[] => {
  const { folded, target } = options
  if (folded === target) return [`\`${folded}\` cannot be folded into itself`]
  const unknown = (slug: string): string => {
    const opens = formerNameOf(slug, context)
    return opens === undefined
      ? `\`${slug}\` is not a template of ${TEMPLATE_CATALOGUE}`
      : `\`${slug}\` is a former name of \`${opens}\`: name that one`
  }
  const lives = (slug: string): boolean => context.order.includes(slug)
  const written = (slug: string): readonly string[] =>
    context.exists(`${OVERLAYS_DIR}/${slug}/overlay.yaml`)
      ? []
      : [`\`${slug}\` has no overlay under ${OVERLAYS_DIR}/: it is written by hand`]
  const vendor = vendorInSlug(target, context.vendors)
  return [
    ...(lives(folded) ? written(folded) : [unknown(folded)]),
    ...(lives(target)
      ? [
          ...written(target),
          ...(vendor === undefined
            ? []
            : [`\`${target}\` is named after ${vendor}: give it the job's name first`]),
        ]
      : [
          formerNameOf(target, context) === undefined
            ? `\`${target}\` is not a template yet. One of the templates it joins takes that name first: ` +
              `\`bun run template:rename <slug> ${target}\`. Commit it, then fold the others`
            : unknown(target),
        ]),
  ]
}

const skipRefusals = (
  options: MergeOptions,
  leaving: readonly string[],
  needed: readonly string[],
  context: MergeContext
): readonly string[] =>
  options.skip.flatMap((skip) => {
    if (!context.tracked.some((path) => under(path, skip)))
      return [`--skip ${skip}: no such tracked path`]
    const gone = leaving.find((dir) => under(skip, dir) || under(dir, skip))
    if (gone !== undefined) return [`--skip ${skip}: ${gone} goes, so a peer must land it first`]
    return needed.some((path) => under(path, skip))
      ? [`--skip ${skip}: the merge is not one without that file`]
      : []
  })

// =============================================================================
// The names
// =============================================================================

type NameLists = MergePlan['names']

const listsOf = (overlay: Readonly<Record<string, unknown>>): NameLists => {
  const list = (key: NameList): readonly string[] =>
    Array.isArray(overlay[key]) ? overlay[key].map(String) : []
  return {
    importFrom: list('importFrom'),
    replaces: list('replaces'),
    formerly: list('formerly'),
  }
}

/** The target's overlay with the folded one's names joined to its own, or why it cannot be. */
export const joinOverlayNames = (
  targetText: string,
  foldedText: string,
  folded: string
): { readonly text: string; readonly names: NameLists } | { readonly error: string } => {
  const before = asRecord(Bun.YAML.parse(targetText))
  const mine = listsOf(before)
  const theirs = listsOf(asRecord(Bun.YAML.parse(foldedText)))
  const names: NameLists = {
    importFrom: [...new Set([...mine.importFrom, ...theirs.importFrom])],
    replaces: [...new Set([...mine.replaces, ...theirs.replaces])],
    formerly: [...new Set([...mine.formerly, ...theirs.formerly, folded])],
  }
  const after: Readonly<Record<NameList, readonly string[]>> = {
    importFrom: ['topics', 'headless'],
    replaces: ['topics', 'headless', 'importFrom'],
    formerly: ['topics', 'headless', 'importFrom', 'replaces'],
  }
  const text = NAME_LISTS.reduce(
    (current, key) =>
      names[key].length === mine[key].length
        ? current
        : setNameList(current, key, names[key], after[key]),
    targetText
  )
  // Read it back: a shape the edit does not know must not pass for one.
  const expected = {
    ...before,
    ...Object.fromEntries(
      NAME_LISTS.filter((key) => names[key].length > 0).map((key) => [key, names[key]])
    ),
  }
  return Bun.deepEquals(readBack(text), expected)
    ? { text, names }
    : { error: 'its lists of names are written in a shape this command cannot edit' }
}

/**
 * Every name either template answers to today must open the target after the merge. The
 * catalogue is what ships and the overlays are what is edited, so a name only the first
 * holds would be lost at the next build.
 */
const lostNames = (
  options: MergeOptions,
  names: NameLists,
  context: MergeContext
): readonly string[] =>
  [options.folded, options.target].flatMap((slug) => {
    const { formerly = [], importFrom = [] } = context.entries[slug] ?? {}
    const lost = [
      ...formerly.filter((name) => !names.formerly.includes(name)),
      ...importFrom.filter((tool) => !names.importFrom.includes(tool)),
    ]
    return lost.map(
      (name) =>
        `\`${name}\` opens \`${slug}\` today and would open nothing: the catalogue has it, ` +
        `${OVERLAYS_DIR}/${slug}/overlay.yaml does not`
    )
  })

// =============================================================================
// Specs and stories
// =============================================================================

/** The first of `name.spec.ts`, `name-2.spec.ts`… that is free. */
const freeSpecName = (name: string, taken: ReadonlySet<string>): string => {
  const stem = name.replace(/\.spec\.ts$/, '')
  for (let nth = 1; ; nth += 1) {
    const candidate = nth === 1 ? name : `${stem}-${nth}.spec.ts`
    if (!taken.has(candidate)) return candidate
  }
}

/** The files a spec reaches by a relative import, themselves included, inside its directory. */
const withHelpers = (
  files: readonly string[],
  all: ReadonlySet<string>,
  read: (path: string) => string | undefined
): ReadonlySet<string> => {
  const reached = new Set(files)
  const queue = [...files]
  while (queue.length > 0) {
    const path = queue.shift() ?? ''
    for (const [, , name = ''] of (read(path) ?? '').matchAll(
      /\b(from|import)\s*\(?\s*['"]\.\/([\w./-]+)['"]/g
    )) {
      const found = [name, `${name}.ts`].map((file) => `${dirname(path)}/${file}`)
      const next = found.find((file) => all.has(file) && !reached.has(file))
      if (next === undefined) continue
      reached.add(next)
      queue.push(next)
    }
  }
  return reached
}

interface Placement {
  readonly moves: readonly Move[]
  readonly removals: readonly string[]
  readonly errors: readonly string[]
}

/** Which spec files move, under which names, and which go. */
const placeSpecs = (
  dir: string,
  target: string,
  kept: ReadonlySet<string>,
  context: MergeContext
): Placement => {
  const from = `${TEMPLATE_SPECS_DIR}/${dir}`
  const to = `${TEMPLATE_SPECS_DIR}/${target}`
  const files = context.tracked.filter((path) => under(path, from))
  const surviving = files.filter(
    (path) =>
      path.endsWith('.spec.ts') &&
      specTitles(context.read(path) ?? '', dir).some(({ id }) => kept.has(id))
  )
  const staying = withHelpers(surviving, new Set(files), context.read)
  const taken = new Set(
    context.tracked.filter((path) => under(path, to)).map((path) => path.slice(to.length + 1))
  )
  const moves: Move[] = []
  const errors: string[] = []
  for (const path of files.filter((file) => staying.has(file))) {
    const name = path.slice(from.length + 1)
    const wanted = name === `${dir}.spec.ts` ? `${target}.spec.ts` : name
    const given = name.endsWith('.spec.ts') ? freeSpecName(wanted, taken) : name
    if (taken.has(given)) errors.push(`${to}/${given} already exists: rename ${path} first`)
    taken.add(given)
    moves.push({ from: path, to: `${to}/${given}` })
  }
  return { moves, removals: files.filter((path) => !staying.has(path)), errors }
}

/** The study, captures and reviews keep their files, one directory deeper: `research/<tool>/`. */
const placeRecords = (dir: string, target: string, context: MergeContext): Placement => {
  const from = `${TEMPLATE_APPS_DIR}/${dir}`
  const to = `${TEMPLATE_APPS_DIR}/${target}`
  const files = context.tracked.filter((path) => under(path, from) && path !== `${from}/stories.md`)
  const moves = [
    ...new Set(
      files.map((path) => {
        const [first = '', ...rest] = path.slice(from.length + 1).split('/')
        return rest.length > 0 ? first : ''
      })
    ),
  ]
    .filter((name) => name !== '')
    .map((name) => ({ from: `${from}/${name}`, to: `${to}/${name}/${dir}` }))
  const loose = files.filter((path) => !path.slice(from.length + 1).includes('/'))
  return {
    moves,
    removals: [`${from}/stories.md`, ...loose],
    errors: moves.filter((move) => context.exists(move.to)).map((move) => `${move.to} exists`),
  }
}

/** Where a path of the folded template goes, `undefined` when it goes away. */
const moverOf =
  (dir: string, target: string, moves: readonly Move[], removals: readonly string[]) =>
  (path: string): string | undefined => {
    const home = `${TEMPLATE_APPS_DIR}/${dir}`
    if (path === `${home}/stories.md`) return `${TEMPLATE_APPS_DIR}/${target}/stories.md`
    if (removals.includes(path)) return undefined
    const move = moves.find(({ from }) => under(path, from))
    if (move !== undefined) return `${move.to}${path.slice(move.from.length)}`
    if (path === home) return `${TEMPLATE_APPS_DIR}/${target}`
    return path === `${TEMPLATE_SPECS_DIR}/${dir}` ? `${TEMPLATE_SPECS_DIR}/${target}` : undefined
  }

// =============================================================================
// The plan
// =============================================================================

const contentChoice = (
  options: MergeOptions,
  context: MergeContext,
  { added, kept }: JoinedMigrate
): ContentChoice => {
  const from = `${OVERLAYS_DIR}/${options.folded}`
  const to = `${OVERLAYS_DIR}/${options.target}`
  const files = context.tracked
    .filter((path) => under(path, `${from}/tree`))
    .map((path) => path.slice(from.length + 1))
  const shared = files.filter((file) => context.exists(`${to}/${file}`))
  const differs = shared.filter((file) => !context.same(`${from}/${file}`, `${to}/${file}`))
  return {
    onlyFolded: files.filter((file) => !shared.includes(file)),
    differs,
    same: shared.length - differs.length,
    migrate: { added, kept },
  }
}

interface Written {
  readonly text: string
  readonly count: number
  readonly undecided: readonly MergeUndecided[]
}

/** One merged text as an edit: its text, and its undecided lines at both addresses. */
const written = (
  merged: MergedText,
  before: { readonly path: string; readonly line: number },
  after: { readonly path: string; readonly line: number }
): Written => ({
  text: merged.lines.map(({ text }) => text).join('\n'),
  count: merged.count,
  undecided: merged.lines.flatMap(({ from, text, reason, at }, index) =>
    reason === undefined
      ? []
      : [
          {
            before: { path: before.path, line: before.line + from },
            after: { path: after.path, line: after.line + index },
            reason,
            text: excerpt(text, at),
            source: text,
          },
        ]
  ),
})

/**
 * A text without the blank lines and `---` rules that end it. Its first line always stays.
 * Read line by line from the end, so it takes linear time on long text.
 */
const withoutClosingRules = (text: string): string => {
  const lines = text.split('\n')
  const last = lines.findLastIndex((line) => !['', '---'].includes(line.trim()))
  return lines.slice(0, Math.max(last, 0) + 1).join('\n')
}

/** The target's stories with the surviving sections after its own. */
const appendStories = (
  targetStories: Written,
  sections: readonly StorySection[],
  paths: { readonly from: string; readonly to: string },
  targets: MergeTargets
): Written =>
  sections.reduce<Written>((current, section) => {
    const head = `${withoutClosingRules(current.text)}\n\n---\n\n`
    const merged = mergeText(
      section.lines.join('\n'),
      { path: paths.from, newPath: paths.to, role: 'own' },
      targets
    )
    const next = written(
      merged,
      { path: paths.from, line: section.start + 1 },
      { path: paths.to, line: head.split('\n').length }
    )
    return {
      text: `${head}${next.text}\n`,
      count: current.count + next.count,
      undecided: [...current.undecided, ...next.undecided],
    }
  }, targetStories)

/** The whole fold, or why it cannot be. Pure over its context. */
export const planMerge = (options: MergeOptions, context: MergeContext): MergePlan => {
  const { folded, target } = options
  const refuse = (refusals: readonly string[]): MergePlan => ({ ...EMPTY, refusals })
  const early = slugRefusals(options, context)
  if (early.length > 0) return refuse(early)

  // The directories: the target's carry its slug, the folded one's may carry its tool's name.
  const dirOf = (parent: string, slug: string) =>
    ownDirectory(parent, { oldSlug: slug, jobSlug: target, skip: [], dryRun: true }, context)
  const found = [TEMPLATE_SPECS_DIR, TEMPLATE_APPS_DIR].flatMap((parent) =>
    [folded, target].map((slug) => ({ parent, slug, own: dirOf(parent, slug) }))
  )
  const misplaced = found.flatMap(({ parent, slug, own }) =>
    'error' in own
      ? [own.error]
      : slug === target && own.name !== target
        ? [`${parent}/${own.name} still holds \`${target}\`: it must carry its slug`]
        : []
  )
  const [specsHome, , storiesHome] = found.map(({ own }) => ('name' in own ? own.name : ''))
  const apart =
    misplaced.length === 0 && specsHome !== storiesHome
      ? [`its specs are in \`${specsHome}\` and its stories in \`${storiesHome}\``]
      : []
  if (misplaced.length + apart.length > 0) return refuse([...misplaced, ...apart])
  const dir = specsHome ?? folded

  const foldedOverlay = `${OVERLAYS_DIR}/${folded}`
  const foldedManifest = `${foldedOverlay}/template.yaml`
  const targetOverlay = `${OVERLAYS_DIR}/${target}/overlay.yaml`
  const targetManifest = `${OVERLAYS_DIR}/${target}/template.yaml`
  const storiesFrom = `${TEMPLATE_APPS_DIR}/${dir}/stories.md`
  const storiesTo = `${TEMPLATE_APPS_DIR}/${target}/stories.md`
  const needed = [targetOverlay, targetManifest, NAMED_BASELINE, TEMPLATE_CATALOGUE, storiesTo]
  const leaving = [
    foldedOverlay,
    `${TEMPLATES_ROOT}/${folded}`,
    `${TEMPLATE_SPECS_DIR}/${dir}`,
    `${TEMPLATE_APPS_DIR}/${dir}`,
  ]
  const unread = [...needed, `${foldedOverlay}/overlay.yaml`, foldedManifest, storiesFrom].filter(
    (path) => context.read(path) === undefined
  )
  const read = (path: string): string => context.read(path) ?? ''
  const late = [
    ...unread.map((path) => `${path} cannot be read`),
    ...(context.dirty.length === 0
      ? []
      : [`uncommitted work would go with \`${folded}\`: commit ${context.dirty.join(', ')} first`]),
    ...skipRefusals(options, leaving, needed, context),
  ]
  if (late.length > 0) return refuse(late)

  const joined = joinOverlayNames(
    read(targetOverlay),
    read(`${foldedOverlay}/overlay.yaml`),
    folded
  )
  if ('error' in joined) return refuse([`${targetOverlay}: ${joined.error}`])
  const migrate = joinMigrate(
    { path: targetManifest, text: read(targetManifest) },
    { path: foldedManifest, text: read(foldedManifest) }
  )
  if ('error' in migrate) return refuse([migrate.error])
  const lost = lostNames(options, joined.names, context)
  if (lost.length > 0) return refuse(lost)

  // What survives, and the numbers it takes.
  const stories = storySections(read(storiesFrom), dir)
  const specFiles = context.tracked.filter(
    (path) => under(path, `${TEMPLATE_SPECS_DIR}/${dir}`) && path.endsWith('.spec.ts')
  )
  const specs = specFiles.flatMap((path) => specTitles(read(path), dir))
  const unsaid =
    options.keep === undefined && !options.dryRun
      ? [
          'nobody has said which specs and stories survive: --dry-run prints the list to choose from, --keep takes it',
        ]
      : []
  const keep = options.keep ?? 'all'
  const refusedKeep = [...unsaid, ...keepRefusals(keep, stories, specs)]
  if (refusedKeep.length > 0) return refuse(refusedKeep)
  const every = [
    ...stories.flatMap(({ id, specs: rows }) => [id, ...rows]),
    ...specs.map(({ id }) => id),
  ]
  const kept = new Set(keep === 'all' ? every : every.filter((id) => keep.has(id)))
  const texts = context.tracked.flatMap((path) => context.read(path) ?? [])
  const placedSpecs = placeSpecs(dir, target, kept, context)
  const placedRecords = placeRecords(dir, target, context)
  const misplacedFiles = [...placedSpecs.errors, ...placedRecords.errors]
  if (misplacedFiles.length > 0) return refuse(misplacedFiles)
  const movedRegressions = placedSpecs.moves.flatMap(({ from }) => {
    const ids = regressionIds(read(from), dir)
    return ids.length === 0 ? [] : [{ from, ids }]
  })
  const takenIds = new Set(texts.flatMap((text) => text.match(idsOf(target)) ?? []))
  const ids = new Map([
    ...renumber([...kept], highestIds(texts, target), dir, target),
    ...renameRegressions(
      movedRegressions.flatMap((file) => file.ids),
      takenIds,
      dir,
      target
    ),
  ])
  const moves = [...placedSpecs.moves, ...placedRecords.moves]
  const removals = [
    foldedOverlay,
    `${TEMPLATES_ROOT}/${folded}`,
    ...placedSpecs.removals,
    ...placedRecords.removals,
  ]
  const moved = moverOf(dir, target, moves, removals)

  const { importFrom = [], formerly = [] } = context.entries[folded] ?? {}
  const targets: MergeTargets = {
    names: {
      oldSlug: folded,
      jobSlug: target,
      dir,
      vendors: context.vendors.filter(
        (vendor) =>
          vendor.importTools.some((tool) => importFrom.includes(tool)) ||
          vendorSlug(vendor.name) === dir
      ),
      importTools: importFrom,
      formerNames: formerly,
      retiredUnder: undefined,
      specNameIsUnique: false,
    },
    ids,
    moved,
    exists: context.exists,
    specNames: new Map(
      specFiles.flatMap((path) => {
        const to = moved(path)
        return to !== undefined && basename(to) === basename(path)
          ? []
          : [[basename(path), to === undefined ? undefined : basename(to)] as const]
      })
    ),
  }

  const catalogue = foldCatalogue(read(TEMPLATE_CATALOGUE), folded, target)
  if ('error' in catalogue) return refuse([catalogue.error])
  const sources = new Map([
    [targetOverlay, joined.text],
    [NAMED_BASELINE, dropFromBaseline(read(NAMED_BASELINE), folded)],
    [TEMPLATE_CATALOGUE, catalogue.text],
  ])

  const edits: FileEdit[] = []
  const skipped: SkippedFile[] = []
  const undecided: MergeUndecided[] = []
  const left = new Map<string, string[]>()
  for (const path of context.tracked) {
    const before = context.read(path)
    if (before === undefined || path === storiesFrom || removals.some((gone) => under(path, gone)))
      continue
    const source = sources.get(path)
    if (source !== undefined) {
      if (source !== before) edits.push({ path, count: 1, text: source })
      continue
    }
    const role = roleOf(path, folded, dir)
    const newPath = role === 'other' || role === 'decision' ? path : (moved(path) ?? path)
    const baseline = MERGE_BASELINES.find((entry) => entry.path === path)
    const alone =
      baseline === undefined ? leftAloneReason(path) : `refreshed by \`${baseline.command}\``
    const joins = path === targetManifest
    const text = joins ? joinedText(migrate.lines) : before
    const merged = mergeText(text, { path, newPath, role }, targets)
    const whole = written(merged, { path, line: 1 }, { path: newPath, line: 1 })
    // An entry that came from the folded manifest is read there until the merge is written.
    const result = joins
      ? {
          ...whole,
          count: whole.count + migrate.added.length,
          undecided: whole.undecided.map((entry) => ({
            ...entry,
            before: migrate.lines[entry.before.line - 1] ?? entry.before,
          })),
        }
      : whole
    if (alone !== undefined) {
      const touched =
        merged.count > 0 || result.undecided.some(({ reason }) => HELD_REFERENCES.has(reason))
      if (touched) left.set(alone, [...(left.get(alone) ?? []), path])
      // A record nobody rewrites can still link into the directory that goes.
      if (newPath === path && path.endsWith('.md'))
        undecided.push(...linkLines(before, path, targets))
      continue
    }
    if (options.skip.some((skip) => under(path, skip))) {
      const lines = skippedLines(before, merged)
      if (lines.length > 0) skipped.push({ path, lines })
      continue
    }
    const final =
      path === storiesTo
        ? appendStories(
            result,
            stories.filter(({ id }) => kept.has(id)),
            { from: storiesFrom, to: storiesTo },
            targets
          )
        : result
    if (final.text !== before) edits.push({ path: newPath, count: final.count, text: final.text })
    undecided.push(...final.undecided)
  }
  return {
    refusals: [],
    moves,
    removals,
    edits,
    ids,
    names: joined.names,
    catalogue: catalogue.notes,
    content: contentChoice(options, context, migrate),
    stories,
    specs,
    regressions: movedRegressions.map(({ from }) => moved(from) ?? from),
    skipped,
    leftAlone: [...left].map(([reason, files]) => ({ reason, files })),
    undecided,
  }
}

/** The reasons that mean the line holds the folded slug, a path or an id of its own. */
const HELD_REFERENCES: ReadonlySet<MergeReason> = new Set([
  'entry',
  'twin',
  'idRange',
  'droppedId',
  'regression',
  'gone',
  'oldName',
])

const linkLines = (text: string, path: string, targets: MergeTargets): readonly MergeUndecided[] =>
  text.split('\n').flatMap((line, index) => {
    if (!linksInto(line, path, targets)) return []
    const at = { path, line: index + 1 }
    const reason = 'link' as const
    return [
      { before: at, after: at, reason, text: excerpt(line, line.indexOf('](')), source: line },
    ]
  })

/** Every line of a file nobody touches now that the merge would change, or leave to a person. */
const skippedLines = (before: string, merged: MergedText): SkippedFile['lines'] => {
  const original = before.split('\n')
  const stays = new Map(merged.lines.map((line) => [line.from, line] as const))
  return original.flatMap((text, index) => {
    const line = stays.get(index)
    return line !== undefined && line.text === text && line.reason === undefined
      ? []
      : [{ line: index + 1, text: excerpt(text, 0) }]
  })
}
