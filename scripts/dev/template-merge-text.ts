/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `bun run template:merge` does to the TEXT of one file. The words are the rename's
 * (`template-rename-text.ts`); what a merge adds is that the target already exists. So an id
 * goes through the map of survivors, a path through the map of what moved, an entry of the
 * folded template in a list leaves the list the target is already in, and a line that would
 * describe the target twice is left to a person. Pure.
 *
 * A line is written whole or not at all: one reference in it that cannot be decided leaves
 * the others as they were, and the line is reported.
 */

import { posix } from 'node:path'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'
import { TEMPLATE_APPS_DIR, TEMPLATE_SPECS_DIR, TEMPLATES_ROOT } from '../lib/template-root'
import { rewriteIds, type IdHold } from './template-merge-ids'
import {
  judgeLine,
  restoreSortedRuns,
  rewriteText,
  UNDECIDED_REASONS,
  type FileRole,
  type RenameNames,
  type UndecidedReason,
} from './template-rename-text'

/** Why a line is left to a person. The order is the order of the report. */
export const MERGE_REASONS = {
  entry: "An entry of its own beside the target's: join the two, or delete it",
  twin: 'The line would name the target twice',
  idRange: 'Ids as a range, a family or in short: apply the renumbering above by hand',
  droppedId: 'An id that does not survive: delete what it stands for, or the pointer',
  regression: 'A regression the target already has under that name: rebuild it',
  gone: 'A path with no counterpart in the target',
  bareNumber: 'A number that may stand for an old id',
  ...UNDECIDED_REASONS,
} as const
export type MergeReason = 'entry' | 'twin' | 'gone' | 'bareNumber' | IdHold | UndecidedReason

/** Where the paths and ids of the folded template go. */
export interface MergeTargets {
  readonly names: RenameNames
  /** Old id to new, numbered ids and regressions. */
  readonly ids: ReadonlyMap<string, string>
  /** A file or directory of its specs or stories: where it goes, `undefined` when it goes. */
  readonly moved: (path: string) => string | undefined
  /** Whether a path exists in the target's overlay or generated tree. */
  readonly exists: (path: string) => boolean
  /** Its spec files whose name changed, or went (`undefined`), by bare name. */
  readonly specNames: ReadonlyMap<string, string | undefined>
}

export interface MergedLine {
  /** 0-based line it came from. */
  readonly from: number
  readonly text: string
  readonly reason: MergeReason | undefined
  /** Where in the line the reason is. */
  readonly at: number
}

export interface MergedText {
  readonly lines: readonly MergedLine[]
  /** How many references were rewritten or removed. */
  readonly count: number
}

type Step = { readonly line: string; readonly count: number } | { readonly hold: MergeReason }

const PATH_TAIL = '((?:/[\\w-]+(?:\\.[\\w-]+)*)*)'

/** Its specs and stories, by the full path, `template-apps/x` or `templates/x/y.spec.ts`. */
const rewriteOwnPaths = (line: string, { names, moved }: MergeTargets): Step => {
  const dir = escapeRegExp(names.dir)
  let count = 0
  let gone = false
  const place = (whole: string, prefix: string, parent: string, tail: string): string => {
    const to = moved(`${parent}/${names.dir}${tail}`)
    if (to === undefined) {
      gone = true
      return whole
    }
    count += 1
    return `${prefix}${to.slice(parent.length + 1)}`
  }
  const specs = new RegExp(
    `(${escapeRegExp(TEMPLATE_SPECS_DIR)}/|(?<!src/)(?<![\\w/-])templates/(?=${dir}/[\\w-]+\\.spec\\.ts))${dir}(?![\\w-])${PATH_TAIL}`,
    'g'
  )
  const stories = new RegExp(`((?<![\\w-])template-apps/)${dir}(?![\\w-])${PATH_TAIL}`, 'g')
  const rewritten = line
    .replaceAll(specs, (whole, prefix: string, tail: string) =>
      place(whole, prefix, TEMPLATE_SPECS_DIR, tail)
    )
    .replaceAll(stories, (whole, prefix: string, tail: string) =>
      place(whole, prefix, TEMPLATE_APPS_DIR, tail)
    )
  return gone ? { hold: 'gone' } : { line: rewritten, count }
}

/** The bare names of its spec files, in a line of its own files. */
const rewriteSpecNames = (line: string, { specNames }: MergeTargets): Step => {
  let count = 0
  let gone = false
  const rewritten = line.replaceAll(/(?<![\w/-])[\w-]+\.spec\.ts\b/g, (name) => {
    if (!specNames.has(name)) return name
    const next = specNames.get(name)
    gone ||= next === undefined
    count += 1
    return next ?? name
  })
  return gone ? { hold: 'gone' } : { line: rewritten, count }
}

/**
 * The relative links of a Markdown line: those that reach a file that moved, and those of a
 * file that itself moves to another depth.
 */
const rewriteRelativeLinks = (
  line: string,
  path: string,
  newPath: string,
  { names, moved }: MergeTargets
): Step => {
  const home = `${TEMPLATE_APPS_DIR}/${names.dir}`
  let count = 0
  let gone = false
  const rewritten = line.replaceAll(/\]\(([^)\s#:]+)(?=[)#\s])/g, (whole, target: string) => {
    if (target.startsWith('/')) return whole
    const resolved = posix.join(posix.dirname(path), target).replace(/\/$/, '')
    const isOwn = resolved === home || resolved.startsWith(`${home}/`)
    const to = isOwn ? moved(resolved) : resolved
    if (to === undefined) {
      gone = true
      return whole
    }
    if (to === resolved && posix.dirname(path) === posix.dirname(newPath)) return whole
    const next = posix.relative(posix.dirname(newPath), to)
    const same = next === posix.normalize(target).replace(/\/$/, '')
    if (same) return whole
    count += 1
    return `](${next}${target.endsWith('/') ? '/' : ''}`
  })
  return gone ? { hold: 'gone' } : { line: rewritten, count }
}

/** Whether a line of a file that stays as it is links into the stories directory that goes. */
export const linksInto = (line: string, path: string, targets: MergeTargets): boolean => {
  const step = rewriteRelativeLinks(line, path, path, targets)
  return 'hold' in step || step.count > 0
}

/** Whether a line names a file of the folded overlay or tree that the target does not hold. */
const reachesMissingFile = (line: string, { names, exists }: MergeTargets): boolean => {
  const slug = escapeRegExp(names.oldSlug)
  const roots = [
    [new RegExp(`src/templates/${slug}/([\\w./-]+)(?![\\w*{<])`, 'g'), TEMPLATES_ROOT],
    [
      new RegExp(`(?:template-sources/)?overlays/${slug}/([\\w./-]+)(?![\\w*{<])`, 'g'),
      'scripts/build/template-sources/overlays',
    ],
  ] as const
  return roots.some(([pattern, root]) =>
    [...line.matchAll(pattern)].some(
      ([, rest = '']) => !exists(`${root}/${names.jobSlug}/${rest.replace(/[./]+$/, '')}`)
    )
  )
}

const LIST_ITEM = /^\s*(['"])([^'"]+)\1,?$/

/** Whether the quoted name on a line sits in a list, one name per line, that holds `other`. */
const isListedWith = (lines: readonly string[], index: number, other: string): boolean => {
  const nameAt = (at: number): string | undefined => LIST_ITEM.exec(lines[at] ?? '')?.[2]
  const holds = (step: number): boolean => {
    for (let at = index + step; nameAt(at) !== undefined; at += step) {
      if (nameAt(at) === other) return true
    }
    return false
  }
  return holds(-1) || holds(1)
}

/** Whether a line opens what a file says of the folded template: a row, a bullet, a key. */
const opensEntry = (line: string, slug: string): boolean => {
  const name = escapeRegExp(slug)
  return [
    new RegExp(`^\\s*(?:\\||[-*+] |#{1,6} )[\\s[\`*]*${name}(?![\\w-])`),
    new RegExp(`^\\s*['"]?${name}['"]?\\s*:(?:\\s|$)`),
    new RegExp(`^\\s*[{\\s]*(?:slug|template|current|host)\\s*:\\s*['"\`]${name}['"\`]`),
  ].some((pattern) => pattern.test(line))
}

const token = (name: string): RegExp =>
  new RegExp(`(?<![\\w-])${escapeRegExp(name)}(?![\\w-])`, 'g')

/** Lines that say the same once a trailing comment and the spacing are put aside. */
const saying = (line: string): string =>
  line
    .replace(/\s+#\s.*$/, '')
    .replaceAll(/\s+/g, ' ')
    .trim()

/** Every bare three-digit number that opens with 0, outside an id or a longer number. */
const BARE_NUMBER = /(?<![\w.,:-])0\d\d(?![\w-])/

/** A line whose `research/<tool>/` paths, which the merge itself makes, name no tool. */
const withoutRecordPaths = (line: string, { dir, jobSlug }: RenameNames): string =>
  line.replaceAll(
    new RegExp(
      `(${escapeRegExp(`${TEMPLATE_APPS_DIR}/${jobSlug}`)}/[\\w-]+/|\\]\\([\\w./-]*/|\\]\\()${escapeRegExp(dir)}(?=/)`,
      'g'
    ),
    (_whole, prefix: string) => `${prefix}${dir.replaceAll(/./g, '_')}`
  )

/**
 * What a line outside the template's own files must hold for any rule here to apply. A tool
 * may be called by an everyday word (`make`), found in thousands of files: this keeps their
 * other lines out of the rules, each of which reads a line with patterns of its own.
 */
const anyMention = ({ dir, oldSlug, formerNames, importTools, vendors }: RenameNames): RegExp => {
  const names = [
    ...[dir, oldSlug, ...formerNames, ...importTools].map((name) =>
      name.split('-').map(escapeRegExp).join('[-_]')
    ),
    ...vendors.map(({ name }) => escapeRegExp(name)),
  ]
  return new RegExp(`${names.join('|')}|\\bformer\\b`, 'i')
}

/** Rewrite one file of the repository, or one that moves with the merge. Pure. */
export const mergeText = (
  text: string,
  place: { readonly path: string; readonly newPath: string; readonly role: FileRole },
  targets: MergeTargets
): MergedText => {
  const { names } = targets
  const { path, newPath, role } = place
  const before = text.split('\n')
  const said = new Set(before.map(saying))
  const own = role === 'own' || role === 'study'
  const mentions = anyMention(names)
  const matters = (line: string): boolean => own || mentions.test(line)
  const removed = new Set<number>()

  const rewriteLine = (line: string, index: number): Step => {
    if (!matters(line)) return { line, count: 0 }
    if (role !== 'decision' && !own && token(names.oldSlug).test(line)) {
      if (
        LIST_ITEM.exec(line)?.[2] === names.oldSlug &&
        isListedWith(before, index, names.jobSlug)
      ) {
        removed.add(index)
        return { line, count: 1 }
      }
      if (opensEntry(line, names.oldSlug)) return { hold: 'entry' }
    }
    if (role !== 'decision' && reachesMissingFile(line, targets)) return { hold: 'gone' }
    const steps: readonly ((current: string) => Step)[] = [
      (current) =>
        path.endsWith('.md')
          ? rewriteRelativeLinks(current, path, newPath, targets)
          : { line: current, count: 0 },
      (current) => rewriteOwnPaths(current, targets),
      (current) => (own ? rewriteSpecNames(current, targets) : { line: current, count: 0 }),
      (current) => rewriteIds(current, targets.ids, names.dir),
      (current) => {
        const slugs = rewriteText(current, newPath, role, names)
        const [held] = slugs.held.values()
        return held === undefined ? { line: slugs.text, count: slugs.count } : { hold: held }
      },
    ]
    let current = line
    let rewritten = 0
    for (const step of steps) {
      const result = step(current)
      if ('hold' in result) return result
      current = result.line
      rewritten += result.count
    }
    if (rewritten > 0 && !own && role !== 'decision' && token(names.oldSlug).test(line)) {
      const twice = [...current.matchAll(token(names.jobSlug))].length > 1
      const already = [...line.matchAll(token(names.jobSlug))].length > 0
      if ((twice && already) || said.has(saying(current))) return { hold: 'twin' }
    }
    return { line: current, count: rewritten }
  }

  const steps = before.map(rewriteLine)
  const sorted = restoreSortedRuns(
    before,
    steps.map((step, index) => ('hold' in step ? (before[index] ?? '') : step.line))
  )
  const count = steps.reduce((total, step) => total + ('hold' in step ? 0 : step.count), 0)
  const at = (line: string, reason: MergeReason): number => {
    const found =
      reason === 'bareNumber'
        ? line.search(BARE_NUMBER)
        : line.toLowerCase().search(new RegExp(escapeRegExp(names.dir)))
    return Math.max(0, found)
  }
  const lines = sorted.flatMap((line, index): readonly MergedLine[] => {
    if (removed.has(index)) return []
    const step = steps[index]
    const hold = step !== undefined && 'hold' in step ? step.hold : undefined
    if (hold !== undefined) return [{ from: index, text: line, reason: hold, at: at(line, hold) }]
    if (!matters(line)) return [{ from: index, text: line, reason: undefined, at: 0 }]
    const verdict = judgeLine(withoutRecordPaths(line, names), sorted[index + 1] ?? '', role, names)
    if (verdict.kind === 'undecided')
      return [{ from: index, text: line, reason: verdict.reason, at: verdict.at }]
    return own && role !== 'study' && BARE_NUMBER.test(line)
      ? [{ from: index, text: line, reason: 'bareNumber', at: at(line, 'bareNumber') }]
      : [{ from: index, text: line, reason: undefined, at: 0 }]
  })
  return { lines: closeJsonList(path, lines, removed), count }
}

/** A JSON list whose last name went leaves no comma after the one before it. */
const closeJsonList = (
  path: string,
  lines: readonly MergedLine[],
  removed: ReadonlySet<number>
): readonly MergedLine[] =>
  path.endsWith('.json') && removed.size > 0
    ? lines.map((line, index) =>
        /^\s*\]/.test(lines[index + 1]?.text ?? '') && removed.has(line.from + 1)
          ? { ...line, text: line.text.replace(/,\s*$/, '') }
          : line
      )
    : lines
