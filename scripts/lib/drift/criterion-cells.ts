/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hits in the user-story text the manual's Behaviour lists publish, located at
 * their source.
 *
 * The cells come from `renderedBehaviourCells`
 * (`scripts/build/generate-embedded-docs.ts`), the generator's own selection,
 * so a gate reading them judges exactly the published wording. Each hit is
 * reported as the user-story file, the line of its table row (or of the
 * story's `## US-` heading for a title) and the id to search for.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RenderedBehaviourCell } from '../../build/generate-embedded-docs'
import type { Canary } from './canaries'

const DASH = '\u2014'

/** One hit in a rendered criterion cell or story title. */
export interface CriterionHit {
  readonly file: string
  /** 1-based line of the row (or heading) in the user-story file; 0 when not found. */
  readonly line: number
  /** The row's spec id, or the story id for a title. */
  readonly id: string
}

/** The line holding a cell: its table row, or the story's heading for a title. */
const lineOfCell = (root: string, cell: RenderedBehaviourCell): number => {
  const lines = readFileSync(join(root, cell.file), 'utf8').split('\n')
  const found =
    cell.kind === 'title'
      ? lines.findIndex((line) => line.startsWith(`## ${cell.story}:`))
      : lines.findIndex((line) => new RegExp(`^\\|\\s*${cell.specId ?? ''}\\s*\\|`).test(line))
  return found + 1
}

/** One {@link CriterionHit} per match `find` reports in each cell's rendered text. */
export const findCriterionHits = (
  root: string,
  cells: readonly RenderedBehaviourCell[],
  find: (text: string) => readonly unknown[]
): readonly CriterionHit[] =>
  cells.flatMap((cell) =>
    find(cell.text).map(() => ({
      file: cell.file,
      line: lineOfCell(root, cell),
      id: cell.kind === 'title' ? cell.story : (cell.specId ?? cell.story),
    }))
  )

/** The Spaced Em Dash Drift failure for the criterion source, which has no baseline. */
export const formatCriterionHits = (hits: readonly CriterionHit[]): string =>
  [
    `${hits.length} spaced em dash(es) in user-story text the manual's Behaviour lists publish:`,
    ...hits.map((hit) => `  ${hit.file}:${hit.line} ${hit.id}`),
    '',
    '  This source has no baseline. Rewrite the criterion by the same ladder, keeping its',
    '  option names, routes, values and commands. A dash in quoted product copy or a code',
    '  span is exempt; if the copy itself must change, that is a product string change.',
  ].join('\n')

/**
 * The criterion source's canaries, as cell text. `check-spaced-em-dash.ts`
 * runs them through its criterion reader with the rest of its canaries.
 */
export const CRITERION_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a spaced dash in criterion prose',
    input: `THEN the row saves ${DASH} and the grid refreshes`,
    expect: 'flag',
    why: 'the criterion source no longer reads prose, so every Behaviour list is unchecked.',
  },
  {
    name: 'quoted product copy in a criterion',
    input: `It shows "Session ended ${DASH} sign in." and \u00AB <app> ${DASH} Records \u00BB`,
    expect: 'silent',
    why: 'the quote mask broke, so a criterion quoting what the product shows fails.',
  },
  {
    name: 'an apostrophe beside criterion prose',
    input: `The operator's list ${DASH} and the users' rows`,
    expect: 'flag',
    why: 'an apostrophe opens a quote again and hides the prose after it.',
  },
  {
    name: 'prose between two quotes in a criterion',
    input: `"Save" ${DASH} then "Close"`,
    expect: 'flag',
    why: 'quote pairing spans across the prose between two quotes.',
  },
  {
    name: 'an unclosed quote in a criterion',
    input: `It says "wait ${DASH} and nothing closes it`,
    expect: 'flag',
    why: 'an unclosed quote masks the rest of the cell.',
  },
]
