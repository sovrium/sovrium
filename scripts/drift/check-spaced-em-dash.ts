#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spaced Em Dash Drift: a ratchet on the spaced em dash in the in-binary manual
 * and in the text the design-system bundle writes.
 *
 * The manual is reader-facing copy on every site that republishes
 * `sovrium docs --export`, and the spaced em dash is the pause of generated
 * prose. The manual does not use it; the rule and
 * its ladder (split the sentence, promote or cut the aside, a colon, a comma,
 * parentheses last) live in `docs/architecture/patterns/reference-prose.md` §3.
 *
 * ## What counts
 *
 * One occurrence per em dash (U+2014, or `&mdash;` / `&#8212;` in markdown)
 * with whitespace on at least one side: an ordinary space, a tab, a line break
 * (a soft wrap renders as a space), a no-break space, a thin, hair, figure or
 * narrow no-break space.
 *
 * ## The classifier: who owns a piece of text
 *
 * A dash is judged where its text is AUTHORED, so every source is classified
 * ({@link sourceKindOf}) before it is read:
 *
 *   - `manual-markdown`: `src/docs/**\/*.md` (the articles) and
 *     `src/**\/*.docs.md` (the fragments). Prose rule.
 *   - `annotation`: the `description`, `defaultNote` and `howTo` annotations
 *     under `src/domain/models/` and `src/docs/sections/` (an article's
 *     manifest `description`), read off the PARSED file: every string
 *     literal in the property's initializer, with a `+` chain of literals
 *     joined first so a dash split across two literals is still one dash.
 *     Prose rule.
 *   - `written-runtime`: the generators of the design-system bundle
 *     ({@link WRITTEN_RUNTIME_FILES}). EVERY string and template literal of
 *     the file is read off the AST, so a code comment never counts. These
 *     literals are the prose the bundle writes to disk, so the prose rule
 *     binds them too.
 *   - `criterion`: the user-story text the manual's Behaviour lists publish,
 *     selected by the generator's own `renderedBehaviourCells`
 *     (`scripts/build/generate-embedded-docs.ts`): the title and every complete
 *     criterion of each story an article cites, internal ids stripped, exactly
 *     as rendered. A criterion states what the product SHOWS, so on top of the
 *     code mask its QUOTED copy (`"…"`, `“…”`, `« … »`, `'…'`, `‘…’`, paired
 *     structurally by `maskQuotedCopy` in `scripts/lib/drift/quoted-copy.ts`)
 *     is a quote too. This source has NO baseline: any hit fails.
 *
 * Inside any of the three, a CODE region is a QUOTE, not prose: a fenced
 * block or an inline code span in markdown, and an inline code span inside an
 * annotation or a written literal ({@link maskCode}). The manual quotes what
 * the engine prints verbatim (`Error: ... — nothing was written.`), and that
 * quote must stay byte-equal to the runtime string. The dash in it belongs to
 * the string the engine prints, which is judged where it is defined: by
 * `check-cli-voice.ts` T19 for the terminal, by this gate for the bundle.
 *
 * Not counted: an unspaced dash (`2020—2026`, a compound), the hyphen, a dash
 * inside a code region, and a bare `—` that is the whole content of a
 * markdown table cell (`| — |`, the empty-value placeholder
 * `voice-and-microcopy.md` prescribes).
 *
 * ## The ratchet
 *
 * `scripts/baselines/spaced-em-dash.json` holds a count per file. A file whose
 * count RISES fails, and so does a file absent from the baseline that gains its
 * first one; the failure names every occurrence's file and line. A count that
 * FALLS is slack, never a failure. `--update-baseline` lowers the baseline and
 * refuses to write while any file is above its frozen count, so the baseline
 * only ever goes down. When it is `{}` the rule holds everywhere. There is no
 * ignore list.
 *
 * The criterion source sits outside the ratchet: it never enters the baseline,
 * and one spaced dash in a rendered cell fails the gate, naming the user-story
 * file, line and spec id.
 *
 * Not covered: a criterion cell no article cites or not yet complete (it is
 * not published), runtime strings
 * outside the bundle generators (`check-cli-voice.ts` T19 holds the terminal;
 * other interface strings are a separate follow-up), an annotation whose text
 * is a named constant rather than a literal, and the spaced en dash.
 *
 * Usage:
 *   bun run scripts/drift/check-spaced-em-dash.ts                    # check against the baseline
 *   bun run scripts/drift/check-spaced-em-dash.ts --list [path...]   # every occurrence, file:line
 *   bun run scripts/drift/check-spaced-em-dash.ts --update-baseline  # lower the baseline to the tree
 *
 * Exit codes: 0 no file above its baseline, 1 otherwise.
 *
 * Wiring: registered in the Global Drift Check gate as "Spaced Em Dash Drift"
 * (`scripts/quality/check-drift.ts`). Skip flag: `--skip-spaced-em-dash`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import * as Schema from 'effect/Schema'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { renderedBehaviourCells, type RenderedBehaviourCell } from '../build/generate-embedded-docs'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import {
  CRITERION_CANARIES,
  findCriterionHits,
  formatCriterionHits,
  type CriterionHit,
} from '../lib/drift/criterion-cells'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { maskQuotedCopy } from '../lib/drift/quoted-copy'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-spaced-em-dash'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'spaced-em-dash.json')

const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

export const LIST_COMMAND = `bun run scripts/drift/${CHECK}.ts --list`

/** The annotation keys that are manual prose (ADR-035 D1). */
export const ANNOTATION_KEYS: ReadonlySet<string> = new Set(['description', 'defaultNote', 'howTo'])

/**
 * The generators of the design-system bundle: every literal in them is text the
 * bundle WRITES (DESIGN.md, the catalogue, the drawn pages), so all of them are
 * read, not only the annotation keys. Each pattern carries a floor of one file,
 * so a rename that drops a generator out of scope fails instead of passing.
 */
export const WRITTEN_RUNTIME_FILES: readonly RegExp[] = [
  /^src\/application\/use-cases\/design\/kit\.ts$/,
  /^src\/application\/use-cases\/design\/page-draw\.ts$/,
  /^src\/domain\/models\/app\/design\/design-system-[a-z-]+-service\.ts$/,
  /^src\/domain\/models\/app\/pages\/components\/component-types\/catalog\.ts$/,
]

export type SourceKind = 'manual-markdown' | 'annotation' | 'written-runtime'

/** Which rule reads a repo-relative path, or `undefined` when this gate does not. */
export const sourceKindOf = (path: string): SourceKind | undefined => {
  if (path.endsWith('.docs.md') || (path.startsWith('src/docs/') && path.endsWith('.md'))) {
    return 'manual-markdown'
  }
  if (WRITTEN_RUNTIME_FILES.some((pattern) => pattern.test(path))) return 'written-runtime'
  if (
    // The manual's section manifests: each article's `description` is printed in the index.
    (path.startsWith('src/domain/models/') || path.startsWith('src/docs/sections/')) &&
    path.endsWith('.ts') &&
    !path.endsWith('.generated.ts') &&
    !/\.test\.tsx?$/.test(path)
  ) {
    return 'annotation'
  }
  return undefined
}

// =============================================================================
// The predicate
// =============================================================================

/**
 * Whitespace that makes a dash "spaced": space, tab, line breaks, no-break
 * space, figure, punctuation, thin and hair spaces, narrow no-break space.
 */
const SPACE = '[ \\t\\r\\n\\u00A0\\u2007\\u2008\\u2009\\u200A\\u202F]'

/** One match per em dash with whitespace on at least one side. */
/** U+2014, held in a constant so no literal in this file carries two of them. */
const DASH = '\u2014'

const SPACED_DASH = new RegExp(`(?<=${SPACE})${DASH}|${DASH}(?=${SPACE})`, 'g')

/** The whole content of a markdown table cell: the empty-value placeholder. */
const TABLE_PLACEHOLDER = /(?<=\|[ \t\u00A0]*)\u2014(?=[ \t\u00A0]*\|)/g

// =============================================================================
// Code regions are quotes
// =============================================================================

/** Non-whitespace filler: a masked character can neither be nor space a dash. */
const FILL = '\u0001'

const blank = (text: string): string => text.replace(/[^\n]/g, FILL)

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Blank every fenced code block (CommonMark: an unclosed fence runs to the end). */
const maskFences = (text: string): string => {
  const lines = text.split('\n')
  const masked = lines.reduce<{ readonly out: readonly string[]; readonly open?: string }>(
    (acc, line) => {
      const fence = FENCE.exec(line)?.[1]
      if (acc.open === undefined) {
        return fence === undefined
          ? { out: [...acc.out, line] }
          : { out: [...acc.out, blank(line)], open: fence }
      }
      const closes =
        fence !== undefined &&
        fence[0] === acc.open[0] &&
        fence.length >= acc.open.length &&
        line.trim() === fence
      return closes
        ? { out: [...acc.out, blank(line)] }
        : { out: [...acc.out, blank(line)], open: acc.open }
    },
    { out: [] }
  )
  return masked.out.join('\n')
}

/** A backtick run, its content up to a blank line, and a closing run of the same length. */
const INLINE_CODE = /(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?)(?<!`)\1(?!`)/g

/**
 * Blank every code region, keeping each character's index and every line break,
 * so a hit's line still points at the source. A code region QUOTES text the
 * engine prints; the dash in it is judged where that text is defined.
 */
export const maskCode = (text: string): string =>
  maskFences(text).replace(INLINE_CODE, (span) => blank(span))

export interface Hit {
  /** 1-based line within the text the hit was found in. */
  readonly line: number
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split('\n').length

/** Every spaced em dash in a piece of prose, with its 1-based line. */
export const findSpacedDashes = (text: string): readonly Hit[] =>
  [...text.matchAll(SPACED_DASH)].map((match) => ({ line: lineAt(text, match.index) }))

/** Markdown: entities normalised, table placeholders exempt. */
export const findInMarkdown = (text: string): readonly Hit[] => {
  const normalised = maskCode(text).replace(/&mdash;|&#8212;|&#x2014;/gi, (entity) =>
    // Pad to the entity's length with no-whitespace filler so indices and lines hold.
    DASH.padEnd(entity.length, '\u0001')
  )
  return [...normalised.matchAll(SPACED_DASH)]
    .filter((match) => {
      const lineStart = normalised.lastIndexOf('\n', match.index) + 1
      const lineEnd = normalised.indexOf('\n', match.index)
      const line = normalised.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
      // A row may hold the placeholder in one cell and prose in another: compare positions.
      return ![...line.matchAll(TABLE_PLACEHOLDER)].some(
        (cell) => cell.index === match.index - lineStart
      )
    })
    .map((match) => ({ line: lineAt(normalised, match.index) }))
}

/** A rendered criterion or story title: code spans and quoted product copy are quotes. */
export const findInCriterion = (text: string): readonly Hit[] =>
  findInMarkdown(maskQuotedCopy(maskCode(text)))

// =============================================================================
// Annotations
// =============================================================================

interface Piece {
  readonly text: string
  /** 1-based line of the piece's first character. */
  readonly line: number
}

const lineOfNode = (sf: ts.SourceFile, node: ts.Node): number =>
  sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

/** The literal text of a string-like node; an interpolation becomes a non-space filler. */
const literalText = (node: ts.Node): string | undefined => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('\u0001')
  }
  return undefined
}

const flattenPlus = (node: ts.Expression): readonly ts.Expression[] => {
  const inner = ts.isParenthesizedExpression(node) ? node.expression : node
  return ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken
    ? [...flattenPlus(inner.left), ...flattenPlus(inner.right)]
    : [inner]
}

/** Every piece of prose under an annotation's initializer. */
const piecesOf = (sf: ts.SourceFile, node: ts.Node): readonly Piece[] => {
  const direct = literalText(node)
  if (direct !== undefined) {
    // A literal nested in an interpolation is a piece of its own.
    const nested = ts.isTemplateExpression(node)
      ? node.templateSpans.flatMap((span) => piecesOf(sf, span.expression))
      : []
    return [{ text: direct, line: lineOfNode(sf, node) }, ...nested]
  }

  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    // Join each run of adjacent literals, so `'a ' + '— b'` is read as one string.
    const operands = flattenPlus(node)
    const runs = operands.reduce<{ readonly done: readonly Piece[]; readonly run?: Piece }>(
      (acc, operand) => {
        const text = literalText(operand)
        if (text !== undefined) {
          const run =
            acc.run === undefined
              ? { text, line: lineOfNode(sf, operand) }
              : { text: acc.run.text + text, line: acc.run.line }
          return { done: acc.done, run }
        }
        const closed = acc.run === undefined ? acc.done : [...acc.done, acc.run]
        return { done: [...closed, ...piecesOf(sf, operand)] }
      },
      { done: [] }
    )
    return runs.run === undefined ? runs.done : [...runs.done, runs.run]
  }

  const children: ts.Node[] = []
  ts.forEachChild(node, (child) => {
    children.push(child)
  })
  return children.flatMap((child) => piecesOf(sf, child))
}

const propertyName = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined

export interface AnnotationScan {
  readonly hits: readonly Hit[]
  /** How many `description` / `defaultNote` / `howTo` properties were read. */
  readonly annotations: number
}

/** Every spaced em dash inside a `description` / `defaultNote` / `howTo` initializer. */
export const findInAnnotations = (path: string, text: string): AnnotationScan => {
  const sf = parseModule(path, text)
  const found: Piece[] = []
  let annotations = 0
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) {
      const name = propertyName(node.name)
      if (name !== undefined && ANNOTATION_KEYS.has(name)) {
        annotations += 1
        found.push(...piecesOf(sf, node.initializer))
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { annotations, hits: hitsIn(found) }
}

/** Hits in pieces of literal text, code spans masked, lines mapped back to the source. */
const hitsIn = (pieces: readonly Piece[]): readonly Hit[] =>
  pieces.flatMap((piece) =>
    findSpacedDashes(maskCode(piece.text)).map((hit) => ({ line: piece.line + hit.line - 1 }))
  )

export interface LiteralScan {
  readonly hits: readonly Hit[]
  /** How many pieces of literal text were read. */
  readonly literals: number
}

/** Every spaced em dash in ANY string or template literal of the file; comments are not read. */
export const findInLiterals = (path: string, text: string): LiteralScan => {
  const sf = parseModule(path, text)
  const pieces = piecesOf(sf, sf)
  return { literals: pieces.length, hits: hitsIn(pieces) }
}

// =============================================================================
// Corpus
// =============================================================================

export interface Corpus {
  /** Absolute paths, each read by the rule its {@link SourceKind} names. */
  readonly markdown: readonly string[]
  readonly annotations: readonly string[]
  readonly written?: readonly string[]
  /** The Behaviour-list text the manual renders from the user stories. */
  readonly criteria?: readonly RenderedBehaviourCell[]
  /** The root the census reports paths against (default: the repository). */
  readonly root?: string
}

const toPosixRelative = (root: string, absolute: string): string =>
  relative(root, absolute).split(sep).join('/')

export const collectCorpus = (root: string = REPO_ROOT): Corpus => {
  const files = walkSync({
    root: join(root, 'src'),
    extensions: ['.md', '.ts'],
    excludeTests: true,
  })
  const ofKind = (kind: SourceKind): readonly string[] =>
    files.filter((absolute) => sourceKindOf(toPosixRelative(root, absolute)) === kind)
  return {
    root,
    markdown: ofKind('manual-markdown'),
    annotations: ofKind('annotation'),
    written: ofKind('written-runtime'),
    criteria: renderedBehaviourCells(root),
  }
}

export interface Census {
  /** Repo-relative path → the line of every hit, files with none omitted. */
  readonly byFile: Readonly<Record<string, readonly number[]>>
  readonly markdownFiles: number
  readonly annotationFiles: number
  readonly annotations: number
  /** The bundle generators read, and how many literal pieces they held. */
  readonly writtenFiles: readonly string[]
  readonly literals: number
  /** Rendered criterion cells and titles read, and every hit in them (no baseline). */
  readonly criterionCells: number
  readonly criterionHits: readonly CriterionHit[]
}

export const takeCensus = (corpus: Corpus = collectCorpus()): Census => {
  const rel = (absolute: string): string => toPosixRelative(corpus.root ?? REPO_ROOT, absolute)
  const markdown = corpus.markdown.map(
    (absolute) => [rel(absolute), findInMarkdown(readFileSync(absolute, 'utf8'))] as const
  )
  const scans = corpus.annotations.map(
    (absolute) =>
      [rel(absolute), findInAnnotations(absolute, readFileSync(absolute, 'utf8'))] as const
  )
  const written = (corpus.written ?? []).map(
    (absolute) => [rel(absolute), findInLiterals(absolute, readFileSync(absolute, 'utf8'))] as const
  )
  const entries = [
    ...markdown,
    ...scans.map(([file, scan]) => [file, scan.hits] as const),
    ...written.map(([file, scan]) => [file, scan.hits] as const),
  ]
  return {
    byFile: Object.fromEntries(
      entries.flatMap(([file, hits]) =>
        hits.length > 0 ? [[file, hits.map((hit) => hit.line)]] : []
      )
    ),
    markdownFiles: corpus.markdown.length,
    annotationFiles: corpus.annotations.length,
    annotations: scans.reduce((sum, [, scan]) => sum + scan.annotations, 0),
    writtenFiles: written.map(([file]) => file),
    literals: written.reduce((sum, [, scan]) => sum + scan.literals, 0),
    criterionCells: corpus.criteria?.length ?? 0,
    criterionHits: findCriterionHits(
      corpus.root ?? REPO_ROOT,
      corpus.criteria ?? [],
      findInCriterion
    ),
  }
}

const countsOf = (census: Census): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(census.byFile).map(([file, lines]) => [file, lines.length]))

// =============================================================================
// Ratchet
// =============================================================================

const BaselineShape = Schema.Record(Schema.String, Schema.Int)

type Baseline = Readonly<Record<string, number>>

export interface Rise {
  readonly file: string
  readonly frozen: number
  readonly now: number
  readonly lines: readonly number[]
}

export interface Comparison {
  readonly rises: readonly Rise[]
  /** How far the tree sits below the baseline, summed over files that fell. */
  readonly slack: number
}

export const compareToBaseline = (
  current: Readonly<Record<string, readonly number[]>>,
  baseline: Baseline
): Comparison => {
  const rises = Object.entries(current)
    .flatMap(([file, lines]) => {
      const frozen = baseline[file] ?? 0
      return lines.length > frozen ? [{ file, frozen, now: lines.length, lines }] : []
    })
    .toSorted((a, b) => a.file.localeCompare(b.file))
  const slack = Object.entries(baseline).reduce(
    (total, [file, frozen]) => total + Math.max(0, frozen - (current[file]?.length ?? 0)),
    0
  )
  return { rises, slack }
}

export const formatRises = (rises: readonly Rise[]): string =>
  [
    `${rises.length} manual or bundle source file(s) carry more spaced em dashes than the baseline allows:`,
    ...rises.flatMap((rise) => [
      `  ${rise.file}: ${rise.frozen} -> ${rise.now}`,
      ...rise.lines.map((line) => `    ${rise.file}:${line}`),
    ]),
    '',
    '  The manual drops the spaced em dash (reference-prose.md §3). Split the sentence, promote',
    '  or cut the aside, or use a colon, a comma or parentheses, in that order.',
    '  The baseline only ever goes down; it is never raised to admit a new dash.',
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

export interface CanaryInput {
  readonly kind: 'markdown' | 'annotation' | 'written' | 'criterion'
  readonly text: string
}

const hitsFor = (input: CanaryInput): readonly Hit[] => {
  if (input.kind === 'markdown') return findInMarkdown(input.text)
  if (input.kind === 'annotation') return findInAnnotations('canary.ts', input.text).hits
  if (input.kind === 'criterion') return findInCriterion(input.text)
  return findInLiterals('canary.ts', input.text).hits
}

export const classify = (input: CanaryInput): boolean => hitsFor(input).length > 0

export const CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'a spaced em dash in a fragment',
    input: {
      kind: 'markdown',
      text: `The roadmap follows real projects ${DASH} so APIs change.\n`,
    },
    expect: 'flag',
    why: 'the predicate no longer sees the plain form, so every count reads zero.',
  },
  {
    name: 'a no-break space before the dash',
    input: { kind: 'markdown', text: `One file\u00A0${DASH} one app.\n` },
    expect: 'flag',
    why: 'the space class lost the no-break space, the form a French-typeset copy carries.',
  },
  {
    name: 'a thin space after the dash',
    input: { kind: 'markdown', text: `One file ${DASH}\u2009one app.\n` },
    expect: 'flag',
    why: 'the space class lost the thin space.',
  },
  {
    name: 'a dash at a soft line wrap',
    input: {
      kind: 'markdown',
      text: `One file declares the app${DASH}\nand the binary runs it.\n`,
    },
    expect: 'flag',
    why: 'a dash before a soft wrap renders spaced, and the line break stopped counting as space.',
  },
  {
    name: 'an HTML entity',
    input: { kind: 'markdown', text: 'One file &mdash; one app.\n' },
    expect: 'flag',
    why: 'the entity is no longer normalised, so a dash written as `&mdash;` passes.',
  },
  {
    name: 'an unspaced range and a compound',
    input: {
      kind: 'markdown',
      text: `From 2020${DASH}2026, a well-known self${DASH}hosted tool.\n`,
    },
    expect: 'silent',
    why: 'the predicate flags every em dash, spaced or not, which the rule never asked for.',
  },
  {
    name: 'the empty-cell placeholder',
    input: { kind: 'markdown', text: `| \`AI_API_KEY\` | ${DASH} | Provider key |\n` },
    expect: 'silent',
    why: 'the table placeholder exemption broke, so every option table fails.',
  },
  {
    name: 'a spaced dash in a description annotation',
    input: { kind: 'annotation', text: `Schema.String.annotate({ description: 'A ${DASH} B' })\n` },
    expect: 'flag',
    why: 'annotations are no longer read, so a third of the manual is unchecked.',
  },
  {
    name: 'a dash split across a + chain in howTo',
    input: { kind: 'annotation', text: `const a = { howTo: 'Use it ' + '${DASH} or not.' }\n` },
    expect: 'flag',
    why: 'adjacent literals are no longer joined, so a wrapped annotation hides its dash.',
  },
  {
    name: 'a spaced dash outside the annotation keys',
    input: {
      kind: 'annotation',
      text: `const a = { title: 'A ${DASH} B', message: 'x ${DASH} y' }\n`,
    },
    expect: 'silent',
    why: 'the scan reads every string in the model files rather than the three annotation keys.',
  },
  {
    name: 'a quoted runtime line in a fenced block',
    input: {
      kind: 'markdown',
      text: `\`\`\`\nError: no dump ${DASH} nothing was written.\n\`\`\`\n`,
    },
    expect: 'silent',
    why: 'fenced blocks are read as prose again, so a verbatim quote of engine output fails.',
  },
  {
    name: 'a quoted runtime line in an inline code span',
    input: {
      kind: 'markdown',
      text: `The page says \`Expired ${DASH} start again.\` and stops.\n`,
    },
    expect: 'silent',
    why: 'inline code spans are read as prose again.',
  },
  {
    name: 'prose beside a code span',
    input: { kind: 'markdown', text: `Run \`sovrium dev\` ${DASH} it watches the file.\n` },
    expect: 'flag',
    why: 'the code mask leaks past the closing backtick and swallows the prose after it.',
  },
  {
    name: 'a spaced dash in a bundle generator literal',
    input: { kind: 'written', text: `const line = \`## \${title} ${DASH} tokens\`\n` },
    expect: 'flag',
    why: 'the bundle generators are no longer read, so DESIGN.md text is unchecked.',
  },
  {
    name: 'a literal nested in an interpolation',
    input: { kind: 'written', text: `const a = \`\${ok ? 'A ${DASH} B' : ''}\`\n` },
    expect: 'flag',
    why: 'a literal inside a template interpolation is no longer visited.',
  },
  {
    name: 'a spaced dash in a generator comment',
    input: { kind: 'written', text: `// Tokens ${DASH} then roles.\nconst a = 'clean'\n` },
    expect: 'silent',
    why: 'the literal reader reads comments, which are not bundle text.',
  },
  ...CRITERION_CANARIES.map((canary) => ({
    ...canary,
    input: { kind: 'criterion' as const, text: canary.input },
  })),
]

/** Manual files. The manual only grows. */
export const MIN_MARKDOWN_FILES = 300

/** Annotations under `src/domain/models/`. */
export const MIN_ANNOTATIONS = 7500

/** Literal pieces in the bundle generator files. */
export const MIN_WRITTEN_LITERALS = 1200

/** Rendered cells: criteria and titles. */
export const MIN_CRITERION_CELLS = 15_000

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly corpus?: Corpus
  readonly baselinePath?: string
}

export interface RunResult extends DriftOutcome {
  readonly total: number
}

export const runSpacedEmDash = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, CANARIES, classify)

  const census = takeCensus(options.corpus ?? collectCorpus())
  if (options.corpus === undefined) {
    assertFloors([
      {
        check: CHECK,
        name: 'manual markdown file(s) (src/docs/**/*.md and src/**/*.docs.md)',
        actual: census.markdownFiles,
        min: MIN_MARKDOWN_FILES,
        why: 'the walk lost the manual, and an empty corpus has no dash to count.',
      },
      {
        check: CHECK,
        name: 'description/defaultNote/howTo annotation(s) under src/domain/models/',
        actual: census.annotations,
        min: MIN_ANNOTATIONS,
        why: 'the annotation reader stopped matching, so the schema prose is unchecked.',
      },
      ...WRITTEN_RUNTIME_FILES.map((pattern) => ({
        check: CHECK,
        name: `bundle generator file(s) matching ${pattern.source}`,
        actual: census.writtenFiles.filter((file) => pattern.test(file)).length,
        min: 1,
        why: 'a generator was renamed or moved, so the text it writes left the gate silently.',
      })),
      {
        check: CHECK,
        name: 'literal piece(s) in the bundle generators',
        actual: census.literals,
        min: MIN_WRITTEN_LITERALS,
        why: 'the literal reader stopped matching, so the bundle text is unchecked.',
      },
      {
        check: CHECK,
        name: "rendered criterion cell(s) and title(s) of the manual's Behaviour lists",
        actual: census.criterionCells,
        min: MIN_CRITERION_CELLS,
        why: 'the selection lost the user stories, so the Behaviour lists are unchecked.',
      },
    ])
  }

  const counts = countsOf(census)
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  const counted = `${total} spaced em dash(es) across ${Object.keys(counts).length} file(s)`
  const baselinePath = options.baselinePath ?? BASELINE_PATH

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })
      : undefined
    const rises = existing === undefined ? [] : compareToBaseline(census.byFile, existing).rises
    if (rises.length > 0) {
      return {
        ok: false,
        total,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatRises(rises)}`,
      }
    }
    writeBaseline(baselinePath, counts)
    return { ok: true, total, report: `Wrote the baseline: ${counted}.` }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const frozen = Object.values(baseline).reduce((sum, count) => sum + count, 0)
  const { rises, slack } = compareToBaseline(census.byFile, baseline)

  censusLine('spaced-em-dash', [
    `read ${census.markdownFiles} manual markdown file(s), ${census.annotations} annotation(s) ` +
      `in ${census.annotationFiles} model file(s) and ${census.literals} literal(s) ` +
      `in ${census.writtenFiles.length} bundle generator(s); code regions are quotes`,
    `read ${census.criterionCells} rendered criterion cell(s) and title(s), no baseline, ` +
      `quoted copy is a quote: ${census.criterionHits.length} hit(s)`,
    counted,
    `baseline holds ${frozen}, slack ${slack}`,
    canaryCensus(CANARIES),
    `occurrences: ${LIST_COMMAND}`,
    'not covered: unpublished criterion cells, runtime strings outside the bundle generators (the terminal is CLI Voice T19), annotations held in named constants, the spaced en dash',
  ])

  const reports = [
    ...(rises.length === 0 ? [] : [formatRises(rises)]),
    ...(census.criterionHits.length === 0 ? [] : [formatCriterionHits(census.criterionHits)]),
  ]
  return {
    ok: reports.length === 0,
    total: total + census.criterionHits.length,
    report: reports.join('\n\n'),
  }
}

/** `--list [path...]`: every occurrence as `file:line`, optionally under the given prefixes. */
export const listOccurrences = (census: Census, prefixes: readonly string[]): readonly string[] =>
  Object.entries(census.byFile)
    .filter(([file]) => prefixes.length === 0 || prefixes.some((prefix) => file.startsWith(prefix)))
    .toSorted(([a], [b]) => a.localeCompare(b))
    .flatMap(([file, lines]) => lines.map((line) => `${file}:${line}`))
    .concat(
      census.criterionHits
        .filter((hit) => prefixes.length === 0 || prefixes.some((p) => hit.file.startsWith(p)))
        .map((hit) => `${hit.file}:${hit.line} ${hit.id}`)
    )

const main = (argv: readonly string[]): number => {
  if (argv.includes('--list')) {
    const prefixes = argv.filter((arg) => !arg.startsWith('--'))
    const lines = listOccurrences(takeCensus(), prefixes)
    console.log(lines.join('\n'))
    console.log(`${lines.length} spaced em dash(es)`)
    return 0
  }
  const outcome = runSpacedEmDash({ rewriteBaseline: baselineUpdateRequested(argv) })
  if (outcome.report !== '') printStderr(outcome.report)
  console.log(`Spaced em dashes in the manual's and the bundle's source: ${outcome.total}`)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
