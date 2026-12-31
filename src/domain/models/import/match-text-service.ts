/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the text of an `import.yaml` says: the one reading of it, for `sovrium
 * import`, which refuses a file it cannot read, and for a running app, which
 * does without one.
 */

import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  collectDecodeProblems,
  type DecodeHints,
} from '@/domain/kernel/config-parsing/decode-problems'
import { formatDecodeReport } from '@/domain/kernel/config-parsing/decode-report-format'
import { importMatchFileSchema, type ImportMatchFile } from './import-match-file'
import type { YamlParser } from '@/domain/models/app/app-content-parsing'

/** What the file says, or its mistakes, a line each. */
export type MatchTextRead =
  { readonly file: ImportMatchFile } | { readonly errors: readonly string[] }

const decode = decodeSafe(importMatchFileSchema)

/** This file is new: it has no key or value an earlier release wrote another way. */
const NO_HINTS: DecodeHints = {
  excessKey: () => undefined,
  retiredComponentType: () => undefined,
  retiredAction: () => undefined,
  retiredValueLines: (lines) => lines,
}

/** One mistake of the file, a key it does not have named by its whole path. */
const problemLines = (
  problem: ReturnType<typeof collectDecodeProblems>[number]
): readonly string[] =>
  problem.kind === 'excess-property'
    ? [
        `  ${[problem.path, problem.key].filter((part) => part !== '').join('.')} is not a key of this file.`,
        ...(problem.suggestion === undefined ? [] : [`    Did you mean '${problem.suggestion}'?`]),
      ]
    : formatDecodeReport([problem], new Map())

/** Read the text of the file, with the YAML parser the caller has. */
export const readMatchText = (text: string, yaml: YamlParser): MatchTextRead => {
  try {
    // An empty file, or one of comments alone, declares nothing.
    const document = yaml.parse(text) ?? {}
    const decoded = decode(document)
    if (decoded.success) return { file: decoded.data }
    const problems = collectDecodeProblems(decoded.error.issue, NO_HINTS, document)
    return { errors: problems.flatMap(problemLines) }
  } catch (error) {
    return { errors: [`  ${error instanceof Error ? error.message : String(error)}`] }
  }
}
