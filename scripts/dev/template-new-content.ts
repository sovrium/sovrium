/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The FILE content `bun run template:new` writes (`scripts/dev/template-new.ts`): the
 * category study's skeleton and the draft coverage record as Markdown, and the
 * `overlay.yaml` preview. Nothing here reaches a terminal but the preview, so `CLI Voice
 * Drift` lists this file as content-only: a Markdown table separator and a row of dashes
 * are the formatter's shapes, not terminal rules.
 */

import {
  COVERAGE_COLUMNS,
  COVERAGE_DRAFT_MARKER,
  COVERAGE_METHOD_VERSION,
  coverageFigures,
  readCoverageRecord,
  type CoverageTableName,
} from '../lib/coverage-record'
import { markdownTable } from '../lib/markdown-table'
import { DASH } from '../lib/template-record'

/** A tool of the category, as the scaffold knows it before the study. */
export interface ScaffoldTool {
  /** The `sovrium import --from` name, or the one it would have. */
  readonly key: string
  /** The vendor's name when `vendors.yaml` holds it, else the key. */
  readonly name: string
  /** Whether `sovrium import` reads it today. */
  readonly imported: boolean
}

export interface ContentOptions {
  readonly slug: string
  readonly tools: readonly ScaffoldTool[]
  /** `YYYY-MM-DD`. */
  readonly today: string
}

/** The study's sections (template-apps README, "The category study"), and what each holds. */
const STUDY_SECTIONS: readonly (readonly [string, string])[] = [
  [
    'The job',
    'who does it, how often, what starts it and what ends it, the words that person uses',
  ],
  [
    'Core screens',
    'five to eight screens the tools share, in words, each ending "Sovrium reading: <shadcn blocks>"; no screenshot',
  ],
  [
    'Objects and fields',
    'what the tools keep, merged into one list: object, field, which tools have it, Sovrium field type',
  ],
  ['Views per object', 'the views offered for each object, and by which tools'],
  ['Daily flows', 'what a person does every day, step by step: the source of the core jobs'],
  ['Empty and onboarding states', 'what a new account shows before it holds data'],
  [
    'Vocabulary',
    "each tool's word → the template's word, in English and French; coined names are replaced, never reused",
  ],
  ['What is not reproduced', 'brand, pricing, vendor-specific panels'],
  [
    'Problems users report',
    'at least five, one row each: the problem in our own words, about the job and not the vendor; the tools it was read about; often, sometimes or rare. No quote, no name, no link to one person',
  ],
  ['Mapping table', 'concept → Sovrium config key → shadcn block'],
  [
    'Import ground truth, per tool',
    'what the import reads and what it only reports, quoted from the manual, or what its public API offers when the adapter is still to write',
  ],
  [
    'Demo proposal',
    'the fictional business and the signature feature that keep it distinct from the other templates',
  ],
  ['Open questions', 'what public sources could not settle'],
]

/** The empty study skeleton, §0 stamped "not started". Pure. */
export const renderStudy = ({ slug, tools, today }: ContentOptions): string =>
  [
    `# Category study: ${slug} (not started)`,
    '',
    `Laid by \`bun run template:new\` on ${today}. The method is the engine repository's`,
    '`docs/user-stories/template-apps/README.md`, "The category study": public sources only, never',
    'signed in, no screenshot and no copied text. The coverage record is [`coverage.md`](coverage.md).',
    '',
    '## 0. Provenance',
    '',
    markdownTable(
      ['Item', 'Value'],
      [
        ['Status', 'not started'],
        ['Tools', tools.map((tool) => `${tool.name} (\`${tool.key}\`)`).join(', ')],
        ['Date', DASH],
        ['Accounts', 'none: no account was used'],
        ['Sources', `${DASH} (each with its URL, the date read and its conditions of use as read)`],
        ['Unread', `${DASH} (and why)`],
      ]
    ),
    '',
    ...STUDY_SECTIONS.flatMap(([title, holds], index) => [
      `## ${index + 1}. ${title}`,
      '',
      `_Not written yet: ${holds}._`,
      '',
    ]),
  ].join('\n')

const block = (name: CoverageTableName, rows: readonly (readonly string[])[]): string =>
  [
    `<!-- coverage:${name}:start -->`,
    '',
    markdownTable(COVERAGE_COLUMNS[name], rows),
    '',
    `<!-- coverage:${name}:end -->`,
  ].join('\n')

/** The draft coverage record: the tools, no other row, figures recomputed. Pure. */
export const renderCoverageDraft = ({ slug, tools, today }: ContentOptions): string => {
  const render = (figures: readonly (readonly string[])[]): string =>
    [
      COVERAGE_DRAFT_MARKER,
      '',
      `# Coverage record: ${slug}`,
      '',
      `> **Draft**, laid by \`bun run template:new\` on ${today}: nothing is inventoried or graded yet.`,
      '> The method is the engine repository\'s `docs/user-stories/template-apps/README.md`, "The coverage',
      '> record". Remove the marker line above when the inventory is frozen. These are',
      '> working notes, no part of the change.',
      '',
      markdownTable(
        ['Item', 'Value'],
        [
          ['Template', slug],
          ['Method version', String(COVERAGE_METHOD_VERSION)],
          ['Inventory frozen', 'not yet'],
          ['Graded against', 'not yet'],
        ]
      ),
      '',
      '## 1. Tools',
      '',
      block(
        'tools',
        tools.map((tool) => [tool.key, tool.name, tool.imported ? 'yes' : 'no'])
      ),
      '',
      ...(
        [
          ['2. Sources', 'sources'],
          ['3. Problems', 'problems'],
          ['4. Core jobs', 'jobs'],
          ['5. Features', 'features'],
        ] as const
      ).flatMap(([title, name]) => [`## ${title}`, '', block(name, []), '']),
      '## 6. Figures',
      '',
      block('figures', figures),
      '',
      'Over no row yet: `bun run coverage:figures <this file>` prints the block to paste.',
      '',
      '## 7. What to close',
      '',
      '_Not written yet: what the template promises not to do (PROMISE-1…), then the missing features worth',
      'closing, heaviest first, with their cost. When the law asks something of the job, its duties go here,',
      'between the `coverage:duties` markers; when it asks nothing, say so._',
      '',
    ].join('\n')
  return render(
    coverageFigures(readCoverageRecord(render([]))).map((figure) =>
      COVERAGE_COLUMNS.figures.map((column) => figure[column])
    )
  )
}

export interface OverlayOptions {
  readonly slug: string
  readonly archetype: string
  readonly category: string
  /** The keys the import reads; the others join once their adapter ships. */
  readonly importFrom: readonly string[]
  /** The needs a template can answer, from which `jobs.need` picks one. */
  readonly needs: readonly string[]
}

/** The `overlay.yaml` the build phase starts from, printed, never written. Pure. */
export const renderOverlayPreview = (options: OverlayOptions): string =>
  [
    `archetype: ${options.archetype}`,
    "name: '<the job, in plain words>'",
    "description: '<the demo business>: <what it does, one line>.'",
    `category: ${options.category}`,
    `topics: ['sovrium', 'template', 'self-hosted', '${options.category}']`,
    `importFrom: [${options.importFrom.join(', ')}]`,
    'jobs:',
    `  need: <${options.needs.join(' | ')}>`,
    '  en:',
    "    name: '<the job, in plain words>'",
    "    does: '<what a person does with it, one sentence>'",
    '  fr:',
    "    name: '<le travail, en mots simples>'",
    "    does: '<ce que la personne en fait, une phrase>'",
  ].join('\n')
