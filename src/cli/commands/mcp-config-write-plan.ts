/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The plan of a write: what a person's yes is bound to, over every file it replaces. */

import { createHash } from 'node:crypto'

/** What a candidate is judged as: the files it replaces ({@link plannedText}), and a loss agreed to. */
export interface JudgedPlan {
  readonly plan: string
  readonly acknowledgeDataLoss?: boolean | undefined
  /** Whether it puts an earlier state of the app back. */
  readonly putsBack?: boolean | undefined
}

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** A file of a plan: its path, the digest it was read at, and what it is to hold. */
export interface PlannedFile {
  readonly path: string
  /** None for a file to be created. */
  readonly expectedSha: string | undefined
  /** None for a file to be taken away. */
  readonly content: string | undefined
}

/**
 * The files a write creates, replaces or takes away, as the plan a person says
 * yes to names them: each path with what it held and what it would hold, in
 * path order. A yes to one plan is no yes once any of them changed.
 */
export const plannedText = (files: ReadonlyArray<PlannedFile>): string =>
  files
    .map(({ path, expectedSha, content }) =>
      JSON.stringify([
        path,
        expectedSha?.trim().toLowerCase() ?? null,
        content === undefined ? null : digest(content),
      ])
    )
    .toSorted()
    .join('\n')
