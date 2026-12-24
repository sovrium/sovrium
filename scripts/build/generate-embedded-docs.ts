/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Codegen: ship the in-binary manual inside the compiled binary.
 *
 * Two generated modules, because they answer two questions and rot on two
 * different triggers:
 *
 * 1. `embedded-docs.generated.ts` — every `*.docs.md` fragment and every
 *    `src/docs/**` article, imported `with { type: 'file' }`. Bun embeds the
 *    bytes and hands back a path: the real one in dev, a `$bunfs/...` one in the
 *    binary, and `Bun.file()` reads either. It rots when a fragment is added,
 *    moved or deleted.
 * 2. `embedded-docs-behaviour.generated.ts` — per article, the user stories it
 *    cites and their ✅ acceptance criteria. It rots when an AC CELL is edited,
 *    which is the whole point: `Generated Assets Drift` then fails until the
 *    payload is regenerated, so the manual's Behaviour block cannot describe a
 *    criterion the product contract no longer states.
 *
 * ## Why the prose is not inlined
 *
 * A `with { type: 'file' }` import costs the file's bytes and nothing else. The
 * alternative — emitting the markdown as string literals — would put the whole
 * corpus into a `.ts` file, and `scripts/build/generate-css-assets.ts` harvests
 * Tailwind candidates out of `src/**` *.ts* including comment prose. Inlined
 * documentation would add several thousand false candidates to the CSS corpus
 * and move `generated-css-assets.generated.ts` on every docs edit. The same reasoning is
 * why this file emits NO prose into its own comments.
 *
 * ## What "✅" means, and what it does not
 *
 * A ✅ row means the spec is AUTHORED and is not `test.fixme()`. `bun run
 * progress` never runs Playwright, so "passing" remains what the CI E2E run
 * asserts ([internal ref] D9). `fixme` rows are omitted from the payload entirely —
 * the manual must not describe behaviour whose spec is a placeholder — and
 * counted in this script's own output so the omission is visible.
 *
 * Regenerate after adding a fragment or editing an acceptance criterion:
 *   bun run build:docs
 * (also run automatically by `build:binary`.)
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECTIONS } from '@/docs/sections'
import { printFailure } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { generatedModuleHeader, renderFileImports } from '../lib/embedded-file-module'
import { RECORD_ID } from '../lib/internal-reference'
import { posixRelative } from '../lib/posix-path'
import { parseUserStorySections, type AcceptanceCriterionRow } from '../lib/user-story-criteria'
import { PERSONA_STORY_ROOTS } from '../lib/user-story-personas'

/**
 * The two modules this generator writes, root-parameterized.
 *
 * Exported because `build-binary.ts` reads them rather than regenerating them
 * wherever the user-story corpus is absent (see {@link storyCorpusRootsPresent}),
 * and two spellings of "the committed payload" is exactly the drift that would
 * make that branch verify a file nothing produces.
 */
export const docsPayloadPaths = (
  root: string
): { readonly manifest: string; readonly behaviour: string } => {
  const assets = join(root, 'src', 'infrastructure', 'assets')
  return {
    manifest: join(assets, 'embedded-docs.generated.ts'),
    behaviour: join(assets, 'embedded-docs-behaviour.generated.ts'),
  }
}

const { manifest: DOCS_OUT, behaviour: BEHAVIOUR_OUT } = docsPayloadPaths(REPO_ROOT)

/** Import paths in the generated files are relative to `src/infrastructure/assets/`. */
const REL_ROOT = '../../..'

/**
 * The user-story roots the Behaviour blocks are drawn from.
 *
 * `business-apps/` is deliberately absent: those stories describe Sovrium's own
 * apps — the website, the partner app — not the platform the binary ships, so
 * they are out of the coverage denominator and out of the manual. The persona
 * folders come from the one shared list, so the coverage gate and this
 * generator cannot disagree about which stories exist.
 */
export const STORY_ROOTS: readonly string[] = PERSONA_STORY_ROOTS

/**
 * Which of {@link STORY_ROOTS} exist under `root` — the question that decides
 * whether this generator can run at all.
 *
 * The public mirror carries no `[internal ref]` tree and must not: the user stories are
 * an internal product contract. So on the mirror this returns nothing, and
 * `build-binary.ts` builds the manual from the committed payload instead of
 * calling this generator. It returns the PRESENT roots rather than a boolean
 * because a partial corpus is neither state, and silently treating it as either
 * would ship a manual missing whole personas' behaviour.
 *
 * The walk itself must keep throwing on a missing directory — an unknown corpus
 * is not an empty one — so the decision belongs here, before the walk, and never
 * in a `catch` around it.
 */
export const storyCorpusRootsPresent = (root: string): readonly string[] =>
  STORY_ROOTS.filter((storyRoot) => existsSync(join(root, storyRoot)))

// ---------------------------------------------------------------------------
// 1. The fragments
// ---------------------------------------------------------------------------

/**
 * Every documentation file the binary ships, sorted by repo-relative path.
 *
 * Two shapes, by [internal ref]'s placement rule: `*.docs.md` co-located with the code
 * it documents, anywhere under `src/`, and the cross-cutting articles under
 * `src/docs/`. Sorted so the generated module is a function of the tree and not
 * of the order a directory walk happened to return.
 *
 * Exported and root-parameterized so the collection is testable against a
 * synthetic tree without writing the committed manifest.
 */
export const collectDocFiles = (root: string): readonly string[] => {
  const fragments = walkSync({ root: join(root, 'src'), extensions: ['.md'] })
  return fragments
    .map((absolute) => posixRelative(root, absolute))
    .filter((path) => path.endsWith('.docs.md') || path.startsWith('src/docs/'))
    .toSorted((a, b) => a.localeCompare(b))
}

// ---------------------------------------------------------------------------
// 2. The behaviour payload
// ---------------------------------------------------------------------------

/** One story as the manual renders it: a heading and its ✅ criteria. */
export interface BehaviourStory {
  readonly id: string
  readonly title: string
  readonly criteria: readonly string[]
}

/** One article's Behaviour block, before it is serialized. */
export interface BehaviourArticle {
  readonly slug: string
  readonly stories: readonly BehaviourStory[]
}

/** What one generation run measured, for the console line. */
export interface BehaviourCensus {
  readonly articles: number
  readonly storiesCited: number
  readonly storiesResolved: number
  readonly criteria: number
  readonly fixmeOmitted: number
  /** `stories:` ids naming no `## US-` heading. Reported, never guessed at. */
  readonly unresolved: readonly string[]
  /** Distinct cells (titles and criteria) whose internal ids were stripped. */
  readonly stripped: readonly StrippedCell[]
  /** Stripped cells that may not ship — the generator fails on any. */
  readonly rejected: readonly (StrippedCell & { readonly problem: string })[]
}

/** One cell the render-time strip changed. */
export interface StrippedCell {
  readonly story: string
  readonly original: string
  readonly stripped: string
}

// ---------------------------------------------------------------------------
// Internal ids, stripped at render time
// ---------------------------------------------------------------------------

/**
 * An acceptance criterion is written for a reader INSIDE the repository, and
 * some cite the spec or story that asserts them: "(control for …-010)",
 * "see US-… for auto-save behaviour", "per …-006". In the manual those point at
 * trees the binary does not carry, so they are removed as the cell is rendered.
 * The user-story corpus keeps them; it is where they mean something.
 *
 * The id grammar is {@link RECORD_ID}: the one the release canary refuses in
 * public prose, minus ADR ids until the one criterion they would empty is reworded. The scaffolding around an id goes with it, in three passes,
 * narrowest first:
 *
 *   1. Inside a parenthetical, the CLAUSE holding the id — clauses split on
 *      `;`, ` — ` and `, ` outside code spans — and the whole parenthetical
 *      when every clause held one. "(S1 anti-enumeration preserved — control
 *      for X)" keeps "(S1 anti-enumeration preserved)".
 *   2. A trailing "per X" / "see X" lead, with the id.
 *   3. Any SENTENCE still holding an id. "Superseded by X, which asserts …"
 *      reads as nothing once X is gone, so the whole sentence leaves.
 *
 * Then {@link strippedCellProblem} judges the result, and the generator FAILS
 * the build on any cell it rejects: an emptied criterion, a dangling "see",
 * an empty pair of parentheses, or an id the passes could not place. A cell
 * that cannot be cleaned mechanically is reworded at its source, never
 * published half-stripped.
 */
const ID_TOKEN = String.raw`\`?(?:${RECORD_ID.source})(?:(?:\.\.|,\s?)[0-9]{3})*\`?`

const hasInternalId = (text: string): boolean => RECORD_ID.test(text)

/**
 * Split `text` at `separators` that sit outside a code span, keeping each
 * separator with the segment it precedes, so `join('')` restores the input.
 */
const splitOutsideCode = (text: string, separator: RegExp): readonly string[] => {
  const parts: string[] = []
  let current = ''
  let inCode = false
  let index = 0
  while (index < text.length) {
    const char = text[index] ?? ''
    if (char === '`') inCode = !inCode
    const match = inCode ? null : separator.exec(text.slice(index))
    if (match !== null && match.index === 0 && current !== '') {
      parts.push(current)
      current = match[0]
      index += match[0].length
      continue
    }
    current += char
    index += 1
  }
  if (current !== '') parts.push(current)
  return parts
}

const CLAUSE_SEPARATOR = /^(?:;\s*|\s+—\s+|,\s+)/

/** Pass 1: the id-bearing clauses of every parenthetical. */
const stripParentheticals = (cell: string): string =>
  cell.replace(/\s*\(([^()]*)\)/g, (whole: string, inner: string) => {
    if (!hasInternalId(inner)) return whole
    const kept = splitOutsideCode(inner, CLAUSE_SEPARATOR).filter(
      (clause) => !hasInternalId(clause)
    )
    if (kept.length === 0) return ''
    const text = kept.join('').replace(CLAUSE_SEPARATOR, '')
    return `${whole.match(/^\s*/)?.[0] ?? ''}(${text})`
  })

/** Pass 2: a "per X" / "see X" lead hanging off the end of a clause. */
const stripLeads = (cell: string): string =>
  cell.replace(new RegExp(String.raw`\s+(?:per|see|cf\.?)\s+${ID_TOKEN}(?=[.;,]|$)`, 'g'), '')

/** Pass 3's unit: a cell split into sentences, outside code spans. */
const sentences = (cell: string): readonly string[] => {
  const pieces = splitOutsideCode(cell, /^\s+(?=[A-Z*`])/)
  const out: string[] = []
  let pending = ''
  for (const piece of pieces) {
    pending += piece
    if (/[.!?]$/.test(pending.trimEnd())) {
      out.push(pending)
      pending = ''
    }
  }
  if (pending !== '') out.push(pending)
  return out
}

const tidy = (cell: string): string =>
  cell
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/[\s,;:—]+$/, '')
    .trim()

/** Remove every internal id, and the scaffolding around it, from one cell. */
export const stripInternalIds = (cell: string): string => {
  if (!hasInternalId(cell)) return cell
  const leadsGone = stripLeads(stripParentheticals(cell))
  const kept = sentences(leadsGone).filter((sentence) => !hasInternalId(sentence))
  return tidy(kept.join(''))
}

const DANGLING_END =
  /\b(?:see|per|cf|by|for|is|are|was|via|of|the|a|an|and|or|to|with|which|complementing)$/i

/**
 * Why a stripped cell may not ship, or `null` when it reads clean. Exported for
 * the test that holds every cell the corpus actually strips.
 */
export const strippedCellProblem = (original: string, stripped: string): string | null => {
  if (stripped === original) return null
  if (stripped.trim() === '') return 'nothing is left once its ids are removed'
  if (hasInternalId(stripped)) return 'an id survived the strip'
  if (/\(\s*\)/.test(stripped)) return 'an empty pair of parentheses is left'
  if (DANGLING_END.test(stripped.replace(/[.!?]$/, ''))) return 'it ends on a dangling word'
  return null
}

/**
 * Every `## US-` section under {@link STORY_ROOTS}, keyed by id.
 *
 * A duplicate id is a defect in the corpus rather than in this reader — the
 * coverage analysis errors on it — so the FIRST occurrence wins here and the
 * generator does not arbitrate.
 */
/** One indexed story: its heading, its rows, and the document it was read from. */
export interface IndexedStory {
  readonly title: string
  readonly criteria: readonly AcceptanceCriterionRow[]
  /** Repo-relative POSIX path of the user-story document holding the `## US-` heading. */
  readonly file: string
}

export const readStoryIndex = (root: string): ReadonlyMap<string, IndexedStory> =>
  new Map(
    STORY_ROOTS.flatMap((storyRoot) =>
      walkSync({ root: join(root, storyRoot), extensions: ['.md'] }).flatMap((absolute) =>
        parseUserStorySections(readFileSync(absolute, 'utf8')).map(
          (section) =>
            [
              section.id,
              {
                title: section.title,
                criteria: section.criteria,
                file: posixRelative(root, absolute),
              },
            ] as const
        )
      )
    ).toReversed()
  )

/**
 * One story exactly as the manual renders it: the title and every complete
 * row, each passed through {@link stripInternalIds}. The single definition of
 * "what reaches a Behaviour block", shared by {@link buildBehaviour} and
 * {@link renderedBehaviourCells}, so the payload and anything that audits it
 * can never select different text.
 */
const renderStory = (
  story: IndexedStory
): {
  readonly title: string
  readonly criteria: readonly { readonly specId: string; readonly text: string }[]
} => ({
  title: stripInternalIds(story.title),
  criteria: story.criteria
    .filter((row) => row.complete)
    .map((row) => ({ specId: row.specId, text: stripInternalIds(row.criterion) })),
})

/** One piece of text a Behaviour block renders, with where it is authored. */
export interface RenderedBehaviourCell {
  readonly story: string
  /** Repo-relative path of the user-story document. */
  readonly file: string
  /** `title` for the story heading, otherwise the row's spec id. */
  readonly kind: 'title' | 'criterion'
  readonly specId?: string
  /** The text as the manual publishes it (internal ids already stripped). */
  readonly text: string
}

/**
 * Every DISTINCT piece of text the Behaviour payload renders: the title and
 * complete criteria of each story some article cites, once per story however
 * many articles cite it. For gates that judge the published wording at its
 * source (the Spaced Em Dash Drift criterion corpus).
 */
export const renderedBehaviourCells = (root: string): readonly RenderedBehaviourCell[] => {
  const index = readStoryIndex(root)
  const cited = new Set(
    SECTIONS.flatMap((section) => section.articles.flatMap((article) => [...article.stories]))
  )
  return [...cited].toSorted().flatMap((id): readonly RenderedBehaviourCell[] => {
    const story = index.get(id)
    if (story === undefined) return []
    const rendered = renderStory(story)
    return [
      { story: id, file: story.file, kind: 'title', text: rendered.title },
      ...rendered.criteria.map((row) => ({
        story: id,
        file: story.file,
        kind: 'criterion' as const,
        specId: row.specId,
        text: row.text,
      })),
    ]
  })
}

/** The Behaviour payload for every registered article, canonically sorted. */
export const buildBehaviour = (
  root: string
): { readonly articles: readonly BehaviourArticle[]; readonly census: BehaviourCensus } => {
  const index = readStoryIndex(root)

  const articles = SECTIONS.flatMap((section) => section.articles)
    .map((article) => ({
      slug: article.slug,
      stories: [...article.stories].toSorted().flatMap((id): readonly BehaviourStory[] => {
        const story = index.get(id)
        if (story === undefined) return []
        const rendered = renderStory(story)
        return [{ id, title: rendered.title, criteria: rendered.criteria.map((row) => row.text) }]
      }),
    }))
    .toSorted((a, b) => a.slug.localeCompare(b.slug))

  // The census is derived from the SAME data the payload is, rather than
  // tallied while building it. A counter incremented inside the walk is a
  // second implementation of the same arithmetic, and the one that goes wrong
  // is always the one nobody reads — here it would understate the corpus while
  // the payload itself was correct, which reads as a shrinking manual.
  const cited = SECTIONS.flatMap((section) =>
    section.articles.flatMap((article) => [...article.stories])
  )
  const resolved = cited.flatMap((id) => {
    const story = index.get(id)
    return story === undefined ? [] : [story]
  })

  // Judged per DISTINCT cell over the stories the manual cites, from the corpus
  // rather than from the payload, so a cell cited by two articles is one cell.
  const strippedByKey = new Map(
    [...new Set(cited)].flatMap((id) => {
      const story = index.get(id)
      if (story === undefined) return []
      const cells = [
        story.title,
        ...story.criteria.filter((row) => row.complete).map((row) => row.criterion),
      ]
      return cells.flatMap((original) => {
        const after = stripInternalIds(original)
        return after === original
          ? []
          : [[`${id}\u0000${original}`, { story: id, original, stripped: after }] as const]
      })
    })
  )
  const stripped = [...strippedByKey.values()].toSorted(
    (a, b) => a.story.localeCompare(b.story) || a.original.localeCompare(b.original)
  )

  return {
    articles,
    census: {
      articles: articles.length,
      storiesCited: cited.length,
      storiesResolved: resolved.length,
      criteria: resolved.reduce(
        (total, story) => total + story.criteria.filter((row) => row.complete).length,
        0
      ),
      fixmeOmitted: resolved.reduce(
        (total, story) => total + story.criteria.filter((row) => !row.complete).length,
        0
      ),
      unresolved: [...new Set(cited.filter((id) => !index.has(id)))].toSorted(),
      stripped,
      rejected: stripped.flatMap((cell) => {
        const problem = strippedCellProblem(cell.original, cell.stripped)
        return problem === null ? [] : [{ ...cell, problem }]
      }),
    },
  }
}

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

const GENERATED_HEADER = (what: string): string =>
  generatedModuleHeader('scripts/build/generate-embedded-docs.ts', what)

/** The fragment manifest module, as text. */
export const renderDocsModule = (paths: readonly string[]): string => {
  const { imports, identifierOf } = renderFileImports(paths, { prefix: '_d', relRoot: REL_ROOT })
  const entries = paths
    .map((path) => `  ${JSON.stringify(path)}: ${identifierOf(path)},`)
    .join('\n')
  return `${GENERATED_HEADER(
    "Each `with { type: 'file' }` import embeds the file into the compiled binary\n" +
      '// and resolves to its on-disk path in dev/bundled mode.'
  )}
${imports}

export const EMBEDDED_DOCS = {
${entries}
}
`
}

/** The behaviour payload module, as text. */
export const renderBehaviourModule = (articles: readonly BehaviourArticle[]): string => {
  const entries = articles
    .map((article) => {
      const stories = article.stories
        .map(
          (story) =>
            `    {\n      id: ${JSON.stringify(story.id)},\n` +
            `      title: ${JSON.stringify(story.title)},\n` +
            `      criteria: [\n${story.criteria
              .map((criterion) => `        ${JSON.stringify(criterion)},`)
              .join('\n')}\n      ],\n    },`
        )
        .join('\n')
      return `  ${JSON.stringify(article.slug)}: [\n${stories}\n  ],`
    })
    .join('\n')
  return `${GENERATED_HEADER(
    'Per article: the user stories it cites and their authored, non-fixme\n' +
      '// acceptance criteria. Regenerated by `bun run build:docs`.'
  )}
export const EMBEDDED_DOCS_BEHAVIOUR = {
${entries}
}
`
}

if (import.meta.main) {
  const paths = collectDocFiles(REPO_ROOT)
  const { articles, census } = buildBehaviour(REPO_ROOT)

  // Judged BEFORE anything is written: a rejected cell must not leave a
  // half-stripped payload on disk for the next build to embed.
  if (census.rejected.length > 0) {
    printFailure({
      headline: `${census.rejected.length} acceptance criteri(on/a) would not read as a sentence once their internal ids are stripped.`,
      detail: census.rejected.map(
        (cell) =>
          `${cell.story}: ${cell.problem}\n    before: ${cell.original}\n    after:  ${cell.stripped}`
      ),
      guidance:
        'Reword the cell in its user story so the sentence stands without the id — the manual never ships a half-stripped criterion.',
    })
    process.exit(1)
  }

  writeFileSync(DOCS_OUT, renderDocsModule(paths))
  writeFileSync(BEHAVIOUR_OUT, renderBehaviourModule(articles))

  // The two counts are computed BEFORE the template literal, not inside it.
  // `CLI Voice Drift` reads the whole interpolation as operator-facing text, so
  // a `!` negation in there trips T35#1 — the rule is right that an operator
  // should never read an exclamation mark, and wrong only about this one being
  // one. Hoisting is cheaper than an exemption and reads better anyway.
  const crossCutting = paths.filter((path) => path.startsWith('src/docs/')).length
  const coLocated = paths.length - crossCutting
  console.log(
    `embedded-docs.generated.ts — ${paths.length} documentation file(s) ` +
      `(${crossCutting} cross-cutting, ${coLocated} co-located)`
  )
  console.log(
    `embedded-docs-behaviour.generated.ts — ${census.articles} article(s), ` +
      `${census.storiesResolved} of ${census.storiesCited} cited stor(y/ies) resolved, ` +
      `${census.criteria} criteri(on/a), ${census.fixmeOmitted} omitted as not-yet-authored` +
      (census.unresolved.length > 0
        ? `\n  UNRESOLVED stories: ${census.unresolved.join(', ')}`
        : '')
  )
  console.log(
    `  ${census.stripped.length} criteri(on/a) had internal ids stripped at render time, ` +
      `${census.rejected.length} rejected`
  )
  const unresolvedCount = census.unresolved.length
  if (unresolvedCount > 0) {
    printFailure({
      headline: `${unresolvedCount} cited user stor(y/ies) name no \`## US-\` heading, so the manual's Behaviour block would be silently short.`,
      detail: census.unresolved,
      guidance: `Correct the \`stories:\` entry in its section manifest, or add the story under one of ${STORY_ROOTS.join(', ')}.`,
    })
    process.exit(1)
  }
}
