/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `bun run setup` puts in a contributor's `.claude/settings.local.json`,
 * the gitignored file Claude Code applies over the committed settings (and reads
 * from the main checkout in every linked worktree).
 *
 * - `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`, alone: every subagent runs on the
 *   session's own model, whatever `model:` an agent file or an Agent call names.
 *   Without it an agent file that pins a model decides what a contributor pays
 *   for: `CLAUDE_CODE_SUBAGENT_MODEL` by itself ranks below that field.
 *   https://code.claude.com/docs/en/sub-agents.md, "Run every subagent on one
 *   model"; Claude Code 2.1.257 or later.
 * - `permissions.deny: ["Agent(<name>)"]` for the two agents that only make sense
 *   with the maintainer's rights. Same page, "Disable specific subagents".
 *
 * Imports nothing: `setup` loads it before `node_modules` exists.
 */

/** The variable that puts every subagent on one model, and the one naming that model. */
export const FORCE_MODEL_KEY = 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'
export const SUBAGENT_MODEL_KEY = 'CLAUDE_CODE_SUBAGENT_MODEL'

/** The first Claude Code release that reads {@link FORCE_MODEL_KEY}. */
export const FORCE_MODEL_SINCE = '2.1.257'

/** The agents a contributor is not offered. */
export const MAINTAINER_AGENTS: readonly string[] = ['release-manager', 'issue-triager']

type Json = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type LocalSettings =
  | { readonly kind: 'write'; readonly text: string }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'malformed' }

/**
 * The file's next text. Only adds: a model variable the person set, at any
 * value, is left alone, and so is every other key. A file that is not the
 * expected shape is reported, never rewritten. Pure.
 */
export const completeLocalSettings = (existing: string | undefined): LocalSettings => {
  let settings: unknown = {}
  try {
    if (existing !== undefined && existing.trim() !== '') settings = JSON.parse(existing)
  } catch {
    return { kind: 'malformed' }
  }
  if (!isObject(settings)) return { kind: 'malformed' }
  const env = settings['env'] ?? {}
  const permissions = settings['permissions'] ?? {}
  if (!isObject(env) || !isObject(permissions)) return { kind: 'malformed' }
  const deny = permissions['deny'] ?? []
  if (!Array.isArray(deny)) return { kind: 'malformed' }

  const modelChosen = FORCE_MODEL_KEY in env || SUBAGENT_MODEL_KEY in env
  const missing = MAINTAINER_AGENTS.map((name) => `Agent(${name})`).filter(
    (rule) => !deny.includes(rule)
  )
  if (modelChosen && missing.length === 0) return { kind: 'unchanged' }
  const next = {
    ...settings,
    env: modelChosen ? env : { ...env, [FORCE_MODEL_KEY]: '1' },
    permissions: { ...permissions, deny: [...deny, ...missing] },
  }
  return { kind: 'write', text: `${JSON.stringify(next, null, 2)}\n` }
}
