/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The skill registry, `.claude/SKILLS.md` (harness-context §4), read by
 * Instruction Budget (`scripts/drift/check-instruction-budget.ts`): every skill
 * directory has exactly one row, the row states the invocation mode its
 * frontmatter gives, and every row names a skill that exists.
 */
import type { Canary } from './canaries'

/** How a skill can be started, as its frontmatter says and its registry row must repeat. */
export type Invocation = 'model and user' | 'user only' | 'model only'
const INVOCATIONS: readonly Invocation[] = ['model and user', 'user only', 'model only']
/** One `.claude/SKILLS.md` row: a table line opening with the skill's backticked name. */
export interface RegistryRow {
  readonly name: string
  readonly invocation: Invocation | undefined
}

export const REGISTRY_PATH = '.claude/SKILLS.md'
const REGISTRY_ROW = /^\|\s*`([a-z0-9][a-z0-9-]*)`\s*\|(.*)$/

/** The registry's rows (harness-context §4): each skill's name and the invocation cell it states. */
export const registryRows = (text: string): readonly RegistryRow[] =>
  text.split('\n').flatMap((line) => {
    const match = REGISTRY_ROW.exec(line.trim())
    if (match === null) return []
    const cells = new Set((match[2] ?? '').split('|').map((cell) => cell.trim()))
    return [
      {
        name: match[1] ?? '',
        invocation: INVOCATIONS.find((mode) => cells.has(mode)),
      },
    ]
  })

/** F9 and harness-context §4: `disable-model-invocation` wins, then `user-invocable: false`. */
export const invocationOf = (data: Record<string, unknown> | undefined): Invocation =>
  data?.['disable-model-invocation'] === true
    ? 'user only'
    : data?.['user-invocable'] === false
      ? 'model only'
      : 'model and user'

/**
 * Harness-context §4: every skill directory has exactly one `.claude/SKILLS.md`
 * row stating its invocation mode, and every row names a skill that exists.
 */
export const registryFindings = (
  skills: readonly { readonly name: string; readonly invocation: Invocation }[],
  registry: readonly RegistryRow[] | undefined
): readonly string[] => {
  if (registry === undefined)
    return [`${REGISTRY_PATH} is missing: it lists every skill (harness-context §4).`]
  const rows = registry
  const fix = `add or fix its row in ${REGISTRY_PATH} in the same commit (harness-context §4)`
  return [
    ...skills.flatMap((skill) => {
      const own = rows.filter((row) => row.name === skill.name)
      if (own.length === 0) return [`.claude/skills/${skill.name}/: no registry row; ${fix}.`]
      if (own.length > 1)
        return [`${REGISTRY_PATH}: \`${skill.name}\` has ${own.length} rows; keep one.`]
      return own[0]?.invocation === skill.invocation
        ? []
        : [
            `${REGISTRY_PATH}: \`${skill.name}\` states "${own[0]?.invocation ?? 'no invocation'}", its frontmatter says "${skill.invocation}"; ${fix}.`,
          ]
    }),
    ...rows
      .filter((row) => !skills.some((skill) => skill.name === row.name))
      .map(
        (row) =>
          `${REGISTRY_PATH}: row \`${row.name}\` names no .claude/skills/ directory; remove it.`
      ),
  ]
}

const canary = (
  name: string,
  input: string,
  expect: 'flag' | 'silent',
  why: string
): Canary<string> => ({ name, input, expect, why })

/** Each `why` names what the gate stops seeing if the verdict flips. */
export const REGISTRY_CANARIES: readonly Canary<string>[] = [
  canary('row', '| `do-it` | Does it. | model and user |', 'flag', 'every registry row.'),
  canary('header', '| Skill | Purpose |', 'silent', 'a header read as a skill.'),
  canary('prose', 'See `do-it` for that.', 'silent', 'a mention read as a row.'),
]
