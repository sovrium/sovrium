/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What may not go into an issue: title, body or comment.
 *
 * - {@link secretFindings} — anything shaped like a secret (the Committed
 *   Secrets catalogue).
 * - {@link scrubFindings} — what a public issue may not say: everything the
 *   `Public Content` gate refuses in the tree (`public-content-rules.ts`), an
 *   agent's name.
 *
 * {@link publicFindings} is both, and what every caller applies.
 *
 * A path (`specs/…`, `docs/…`, `.claude/…`) and an id (a spec, a story, a
 * decision) are welcome on a public issue: the reader has the same tree, and
 * "make this spec pass" cannot be asked without naming the spec.
 *
 * Shared by `scripts/dev/file-issue.ts` and `scripts/dev/relabel-issues.ts`, so
 * a comment posted by either goes through the same grammar.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { scanContent, scanPasswordAssignments } from '../quality/check-env-secrets-patterns'
import { PUBLIC_CONTENT_RULES, scanText } from './drift/public-content-rules'
import { REPO_ROOT } from './drift/walk'

/** Every line of `content` shaped like a secret. Pure. Never echoes it. */
export const secretFindings = (content: string): readonly string[] =>
  [...scanContent('issue', content), ...scanPasswordAssignments('issue', content)].map(
    (finding) => `line ${finding.line}: looks like a secret (${finding.patternId})`
  )

/** No file of the tree has this name, so no path allowance of the gate applies to an issue. */
const NO_PATH = 'issue'

/** Every reason `content` may not go into a public issue. Pure. */
export const scrubFindings = (
  content: string,
  agentNames: readonly string[]
): readonly string[] => [
  ...scanText(NO_PATH, content).map(
    ({ rule, line }) => `line ${line}: ${rule} (${PUBLIC_CONTENT_RULES[rule].refuses})`
  ),
  ...content.split('\n').flatMap((line, index): readonly string[] => {
    const at = `line ${index + 1}`
    const agent = agentNames.find((name) => line.includes(name))
    return [...(agent === undefined ? [] : [`${at}: names the agent "${agent}"`])]
  }),
]

/** The agent names to keep out of public prose, read from `.claude/agents/`. */
export const loadAgentNames = (root: string = REPO_ROOT): readonly string[] => {
  try {
    return readdirSync(join(root, '.claude', 'agents'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => file.slice(0, -'.md'.length))
  } catch {
    return []
  }
}

/** Every reason `content` may not be posted: secrets first, then the public scrub. Pure. */
export const publicFindings = (
  content: string,
  agentNames: readonly string[]
): readonly string[] => [...secretFindings(content), ...scrubFindings(content, agentNames)]
