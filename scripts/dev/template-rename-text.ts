/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `bun run template:rename` does to the TEXT of one file: which tokens it rewrites,
 * which lines it hands to a person, which names it leaves as import facts. Pure; the plan
 * over the whole repository is `template-rename-plan.ts`.
 *
 * The rule behind every pattern here: a template is named for the job it does, and a
 * tool's name is an import fact. So only a token that can mean nothing but the TEMPLATE is
 * rewritten (its slug, its directories, its id prefix); the tool's bare name never is.
 */

import { posix } from 'node:path'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'
import { TEMPLATE_APPS_DIR, TEMPLATE_SPECS_DIR } from '../lib/template-root'
import type { TemplateVendor } from '../lib/template-vendors'

/** The names one rename turns on. */
export interface RenameNames {
  /** `tool-alternative`. */
  readonly oldSlug: string
  /** `bakery`. */
  readonly jobSlug: string
  /** The directory of its specs and of its stories today: `tool`. */
  readonly dir: string
  /** The vendors whose tools the template imports from. */
  readonly vendors: readonly TemplateVendor[]
  /** Its `sovrium import` tools. */
  readonly importTools: readonly string[]
  /** The names the old slug already took over (`formerly`). */
  readonly formerNames: readonly string[]
  /** The template whose `replaces` holds the job slug, when it is a retired name. */
  readonly retiredUnder: string | undefined
  /** Whether `<dir>.spec.ts` names one file only in the repository. */
  readonly specNameIsUnique: boolean
}

/** Why a line is left to a person. The order is the order of the report. */
export const UNDECIDED_REASONS = {
  retired: 'The job slug is written as a RETIRED name; it is a live template now',
  former: 'A table of former names: the old slug needs a row of its own',
  oldName: 'The line speaks of the slug as an old name, so it was not rewritten',
  embedded: 'The old slug inside a longer word',
  idInUse: 'The new id prefix is already written here',
  specName: 'A spec file name that several files carry',
  link: 'A link from a dated record into a directory that moved',
  speaks: 'The template is still called by the tool',
  key: 'A key or a quoted name that stands for the template',
  own: "The tool's name in the template's own files, import facts aside",
  formerJob:
    'Prose about the FORMER template of that name, true of its day: read it, most can stay',
} as const
export type UndecidedReason = keyof typeof UNDECIDED_REASONS

/** How a file is treated. */
export type FileRole =
  /** The template's overlay, specs or stories. */
  | 'own'
  /** The study of the tool, under the stories: it is about the tool. */
  | 'study'
  /** A decision record: its ids and paths follow, its prose is of its day. */
  | 'decision'
  | 'other'

/** What a line's leftover names amount to. */
export type LineVerdict =
  | { readonly kind: 'none' }
  /** The tool named as a tool. */
  | { readonly kind: 'import-fact' }
  | { readonly kind: 'history' }
  | { readonly kind: 'study' }
  | { readonly kind: 'undecided'; readonly reason: UndecidedReason; readonly at: number }

export interface RewrittenText {
  readonly text: string
  /** How many references were rewritten. */
  readonly count: number
  /** Lines left as they were for a person, by index. */
  readonly held: ReadonlyMap<number, UndecidedReason>
}

const oneOf = (words: readonly string[]): string =>
  `(?:${[...new Set(words)].map((word) => escapeRegExp(word)).join('|')})`

/** A name as a whole token: `x` in `"x"` and `a/x/b`, never in `x-2`. */
const wholeToken = (name: string, flags = ''): RegExp =>
  new RegExp(`(?<![\\w-])${escapeRegExp(name)}(?![\\w-])`, flags)

const upperId = (slug: string): string => slug.toUpperCase()

/** `Tool-alternative`, `Some Tool-alternative`: the old slug spelled with the tool's capitals. */
const spelledSlugSource = ({ vendors }: RenameNames): string | undefined =>
  vendors.length === 0
    ? undefined
    : `(?<![\\w-])(?:${vendors
        .flatMap(({ name }) => [name, name.replaceAll(' ', '-')])
        .map((name) => escapeRegExp(name))
        .join('|')})-alternative(?![\\w-])`

const capitalised = (slug: string): string => slug.charAt(0).toUpperCase() + slug.slice(1)

interface Rewrite {
  readonly pattern: RegExp
  readonly replace: (match: string, ...groups: readonly string[]) => string
}

/** The tokens that can only mean the template, longest form first. */
const rewritesFor = (names: RenameNames, role: FileRole): readonly Rewrite[] => {
  const { oldSlug, jobSlug, dir } = names
  const dirSource = escapeRegExp(dir)
  const spelled = spelledSlugSource(names)
  const paths: readonly Rewrite[] = [
    {
      // The storyline spec, wherever its directory is spelled out.
      pattern: new RegExp(
        `(?<!src/)(?<![\\w-])templates/${dirSource}/${dirSource}\\.spec\\.ts`,
        'g'
      ),
      replace: () => `templates/${jobSlug}/${jobSlug}.spec.ts`,
    },
    {
      pattern: new RegExp(
        `(${escapeRegExp(TEMPLATE_SPECS_DIR)}/|(?<![\\w-])template-apps/)${dirSource}(?![\\w-])`,
        'g'
      ),
      replace: (_match, parent = '') => `${parent}${jobSlug}`,
    },
    {
      // `templates/<dir>/x.spec.ts`: relative to `specs/`, never `src/templates/`.
      pattern: new RegExp(
        `(?<!src/)(?<![\\w-])templates/${dirSource}(?=/[\\w-]+\\.spec\\.ts)`,
        'g'
      ),
      replace: () => `templates/${jobSlug}`,
    },
    {
      pattern: new RegExp(
        `(?<![A-Z0-9-])((?:APP|US)-TEMPLATE-)${escapeRegExp(upperId(dir))}(?![A-Z0-9])`,
        'g'
      ),
      replace: (_match, prefix = '') => `${prefix}${upperId(jobSlug)}`,
    },
    {
      // The same ids as Markdown anchors.
      pattern: new RegExp(`(#(?:app|us)-template-)${dirSource}(?![a-z0-9])`, 'g'),
      replace: (_match, prefix = '') => `${prefix}${jobSlug}`,
    },
  ]
  if (role === 'decision') return paths
  return [
    ...paths,
    { pattern: wholeToken(oldSlug, 'g'), replace: () => jobSlug },
    ...(spelled === undefined
      ? []
      : [
          {
            pattern: new RegExp(`(^#+ )?${spelled}`, 'g'),
            replace: (_match: string, heading?: string) =>
              heading === undefined ? jobSlug : `${heading}${capitalised(jobSlug)}`,
          },
        ]),
  ]
}

/** The bare `<dir>.spec.ts`, with no path before it. */
const bareSpecName = (dir: string): RegExp =>
  new RegExp(`(?<![\\w/-])${escapeRegExp(dir)}\\.spec\\.ts`, 'g')

const templateId = (dir: string): RegExp =>
  new RegExp(`(?<![A-Z0-9-])(?:APP|US)-TEMPLATE-${escapeRegExp(upperId(dir))}(?![A-Z0-9])`)

/**
 * Whether a line writes `job` as a name of its own: quoted, a map key, or a table cell that
 * holds names only. The everyday word (`projects`, `events`) in a sentence is not one.
 */
const writesAsName = (line: string, job: string): boolean => {
  const source = escapeRegExp(job)
  if (new RegExp(`['"\`]${source}['"\`]|^\\s*${source}:\\s`).test(line)) return true
  return (
    line.trimStart().startsWith('|') &&
    line
      .split('|')
      .map((cell) => cell.replaceAll(/[`*]/g, '').trim())
      .some(
        (cell) =>
          /^[a-z0-9-]+(?:, [a-z0-9-]+)*$/.test(cell) &&
          cell.split(', ').some((name) => name === job)
      )
  )
}

/** Whether a line treats the job slug as a name nothing answers to any more. */
const writesJobAsRetired = (line: string, names: RenameNames): boolean => {
  const { jobSlug, retiredUnder } = names
  if (retiredUnder === undefined) return false
  const job = escapeRegExp(jobSlug)
  return (
    (wholeToken(retiredUnder).test(line) && writesAsName(line, jobSlug)) ||
    new RegExp(`--template['"]?,? ['"]?${job}(?![\\w-])`).test(line) ||
    new RegExp(`(?<![\\w-])sovrium/${job}-template(?![\\w-])`).test(line)
  )
}

/** "the former `bakery` template": the one the name belonged to before. */
const formerJob = (jobSlug: string): RegExp =>
  new RegExp(`\\bformer \`?${escapeRegExp(jobSlug)}\`? template\\b`)

const OLD_NAME_WORDS = /\b(?:old|former|formerly|retired|renamed|merged)\b/i

/** Why a line that holds the old slug must not be rewritten, if it must not. */
const holdReason = (line: string, names: RenameNames): UndecidedReason | undefined => {
  if (writesJobAsRetired(line, names)) return 'retired'
  if (names.retiredUnder !== undefined && formerJob(names.jobSlug).test(line)) return 'formerJob'
  return wholeToken(names.oldSlug).test(line) && OLD_NAME_WORDS.test(line) ? 'oldName' : undefined
}

/** Re-point the Markdown links that resolve into the stories directory. */
export const rewriteLinks = (
  line: string,
  path: string,
  names: RenameNames
): { readonly line: string; readonly count: number } => {
  const from = `${TEMPLATE_APPS_DIR}/${names.dir}`
  let count = 0
  const rewritten = line.replaceAll(/\]\(([^)\s#:]+)/g, (match, target: string) => {
    const resolved = posix.join(posix.dirname(path), target)
    if (target.startsWith('/') || !(resolved === from || resolved.startsWith(`${from}/`)))
      return match
    const moved = target.replace(
      new RegExp(`(^|/)${escapeRegExp(names.dir)}(?=/|$)`),
      `$1${names.jobSlug}`
    )
    if (moved === target) return match
    count += 1
    return `](${moved}`
  })
  return { line: rewritten, count }
}

/** A comment set in a column after a command (`cmd   # what it does`) stays in its column. */
const keepCommentColumn = (before: string, after: string): string => {
  const column = / {2,}(?=# )/
  if (before === after || !column.test(before)) return after
  return after.replace(column, (gap) =>
    ' '.repeat(Math.max(1, gap.length + before.length - after.length))
  )
}

/** Rewrite every decidable reference in one file. The line count never changes. Pure. */
export const rewriteText = (
  text: string,
  path: string,
  role: FileRole,
  names: RenameNames
): RewrittenText => {
  const rewrites = rewritesFor(names, role)
  const bareSpec = bareSpecName(names.dir)
  const id = templateId(names.dir)
  const held = new Map<number, UndecidedReason>()
  let count = 0
  const lines = text.split('\n').map((line, index) => {
    const reason = role === 'decision' ? undefined : holdReason(line, names)
    if (reason !== undefined) {
      held.set(index, reason)
      return line
    }
    const specIsOurs = names.specNameIsUnique || role === 'own' || id.test(line)
    const links = path.endsWith('.md') ? rewriteLinks(line, path, names) : { line, count: 0 }
    count += links.count
    const tokens = rewrites.reduce(
      (current, { pattern, replace }) =>
        current.replaceAll(pattern, (match, ...groups) => {
          count += 1
          return replace(match, ...(groups.slice(0, -2) as string[]))
        }),
      links.line
    )
    const renamed = tokens.replaceAll(bareSpec, (match) => {
      if (!specIsOurs) return match
      count += 1
      return `${names.jobSlug}.spec.ts`
    })
    return keepCommentColumn(line, renamed)
  })
  return { text: restoreSortedRuns(text.split('\n'), lines).join('\n'), count, held }
}

const LIST_ITEM = /^(\s*)((['"])[^'"]+\3)(,?)$/

/**
 * A list of names written one per line and sorted (`eslint/layout.ts`) stays sorted once
 * one name in it changed. A list that was not sorted keeps its order. Pure.
 */
export const restoreSortedRuns = (
  before: readonly string[],
  after: readonly string[]
): readonly string[] => {
  const result = [...after]
  for (let start = 0; start < after.length; start += 1) {
    if (!LIST_ITEM.test(after[start] ?? '')) continue
    let end = start
    while (end < after.length && LIST_ITEM.test(after[end] ?? '')) end += 1
    const items = (lines: readonly string[]): readonly string[] =>
      lines.slice(start, end).map((line) => LIST_ITEM.exec(line)?.[2] ?? '')
    const was = items(before)
    const now = items(after)
    if (was.join() === was.toSorted().join() && now.join() !== now.toSorted().join()) {
      now.toSorted().forEach((item, offset) => {
        const [, indent = '', , , comma = ''] = LIST_ITEM.exec(after[start + offset] ?? '') ?? []
        result[start + offset] = `${indent}${item}${comma}`
      })
    }
    start = end
  }
  return result
}

// =============================================================================
// What is left on a line
// =============================================================================

/**
 * Where a line names the tool, or -1. A vendor whose name is an everyday word counts in its
 * `onlyAs` forms, as a capitalised word a sentence does not open with, and as a quoted or
 * hyphenated lower-case token; `make a copy` is none of those.
 */
export const toolMention = (line: string, names: RenameNames): number => {
  const everyday = names.vendors.some((vendor) => vendor.onlyAs !== undefined)
  const display = names.vendors.map((vendor) => vendor.name)
  const patterns = everyday
    ? [
        new RegExp(
          `(?<![\\w-])${oneOf(names.vendors.flatMap((vendor) => vendor.onlyAs ?? []))}(?![\\w-])`,
          'i'
        ),
        new RegExp(`(?<=[\\p{Ll}\\p{N},;):] )${oneOf(display)}(?![\\w-])`, 'u'),
        new RegExp(`(?<![\\w-])${oneOf(display)}(?=['’]s|[- ]alternative)`),
        new RegExp(`(?<=['"\`/-])${escapeRegExp(names.dir)}(?=['"\`/-])`),
        new RegExp(`(?<=['"\`])${escapeRegExp(names.dir)}-[\\w-]+`),
      ]
    : [new RegExp(`(?<![\\w])${oneOf([...display, names.dir])}(?![\\w])`, 'i')]
  const found = patterns.map((pattern) => line.search(pattern)).filter((at) => at >= 0)
  return found.length === 0 ? -1 : Math.min(...found)
}

/** Where a line calls the TEMPLATE by the tool ("Tool alternative", "the tool template"), or -1. */
export const speaksOfTemplate = (line: string, names: RenameNames): number => {
  const everyday = names.vendors.some((vendor) => vendor.onlyAs !== undefined)
  const display = oneOf(names.vendors.map((vendor) => vendor.name))
  const either = oneOf([names.dir, ...names.vendors.map((vendor) => vendor.name)])
  const what = '(?:templates?|demo|overlay)(?![\\w-])'
  const patterns = [
    new RegExp(`(?<![\\w-])${display}[- ]alternative(?![\\w-])`),
    new RegExp(`\\balternatives? to [^.;|]{0,40}?${display}(?![\\w-])`),
    new RegExp(`\\b(?:the|a|this|that|each|every|former) [\`*'"]*${either}[\`*'"]* ${what}`, 'i'),
    ...(everyday
      ? [new RegExp(`(?<=[:(|] )${escapeRegExp(names.dir)} ${what}`)]
      : [new RegExp(`(?<![\\w/.-])[\`*'"]*${escapeRegExp(names.dir)}[\`*'"]* ${what}`)]),
  ]
  const found = patterns.map((pattern) => line.search(pattern)).filter((at) => at >= 0)
  return found.length === 0 ? -1 : Math.min(...found)
}

/** Where a line uses `<dir>` as the template's key or quoted name, or -1. */
const standsForTemplate = (line: string, next: string, names: RenameNames): number => {
  const dir = escapeRegExp(names.dir)
  const slugFollows = new RegExp(`['"]${oneOf([names.oldSlug, names.jobSlug])}['"]`).test(next)
  const key = line.search(new RegExp(`(?<![\\w-])['"]?${dir}['"]?: \\{\\s*$`))
  if (key >= 0 && slugFollows) return key
  const quoted = line.search(new RegExp(`['"\`]${dir}['"\`]`))
  return quoted >= 0 &&
    /(?:\b|_)(?:host|slug)s?\b|template/i.test(line) &&
    !/import|--from/i.test(line)
    ? quoted
    : -1
}

/** Whether a line that names the tool says where data comes from. */
export const isImportFact = (line: string, names: RenameNames): boolean => {
  const tools = oneOf([names.dir, ...names.importTools])
  const display = oneOf(names.vendors.map((vendor) => vendor.name))
  return (
    /\bimport|\bfetch|\bmigrat|--from\b|_TOKEN\b|\bscheme\b|\bvendor server\b/i.test(line) ||
    new RegExp(`(?<![\\w-])${tools}:[\\w<{$/]`).test(line) ||
    new RegExp(`(?<![\\w-])${tools}\\.(?:com|io|app|so|dev)\\b`, 'i').test(line) ||
    new RegExp(`\\b(?:calls|fake|real) ${display}(?![\\w-])`).test(line) ||
    new RegExp(`\\b(?:a|an|the|my|own) ${display} [\\w ]*\\b(?:lands?|served)\\b`).test(line) ||
    new RegExp(`\\bbring(?:s|ing)? [\\w ]*\\b${display}(?![\\w-])`).test(line)
  )
}

/** Judge what a rewritten line still says. Pure. */
export const judgeLine = (
  line: string,
  next: string,
  role: FileRole,
  names: RenameNames
): LineVerdict => {
  const undecided = (reason: UndecidedReason, at: number): LineVerdict => ({
    kind: 'undecided',
    reason,
    at,
  })
  if (role !== 'decision') {
    const embedded = line.search(
      new RegExp(`${names.oldSlug.split('-').map(escapeRegExp).join('[-_]')}`, 'i')
    )
    if (embedded >= 0) return undecided('embedded', embedded)
    const former = names.formerNames
      .map((name) =>
        line.search(
          new RegExp(
            `^\\s*['"]?${escapeRegExp(name)}['"]?: ['"]${escapeRegExp(names.jobSlug)}['"],?\\s*$`
          )
        )
      )
      .find((at) => at >= 0)
    if (former !== undefined) return undecided('former', former)
    if (!names.specNameIsUnique) {
      const spec = line.search(bareSpecName(names.dir))
      if (spec >= 0) return undecided('specName', spec)
    }
  }
  const mention = toolMention(line, names)
  const speaks = speaksOfTemplate(line, names)
  if (role === 'study') return mention >= 0 ? { kind: 'study' } : { kind: 'none' }
  if (role === 'decision')
    return speaks >= 0
      ? { kind: 'history' }
      : mention >= 0
        ? { kind: 'import-fact' }
        : { kind: 'none' }
  if (speaks >= 0) return undecided('speaks', speaks)
  if (role === 'own') {
    if (mention < 0) return { kind: 'none' }
    return isImportFact(line, names) ? { kind: 'import-fact' } : undecided('own', mention)
  }
  const stands = standsForTemplate(line, next, names)
  if (stands >= 0) return undecided('key', stands)
  return mention >= 0 ? { kind: 'import-fact' } : { kind: 'none' }
}

/** Whether a line already writes an id under the new prefix. */
export const usesNewId = (line: string, jobSlug: string): number => line.search(templateId(jobSlug))
