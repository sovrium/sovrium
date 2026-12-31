/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text operations that turn a Claude Code file (a rule or a skill) into a
 * page any agent can follow. Pure: no file is read here.
 *
 * A copy says what its source says. The operations therefore do three things
 * and no other: point a link or a name at the page the reader has, reword a
 * Claude Code action as one any tool can take, and leave out a passage that is
 * the maintainer's. The last two are declared per file in `manifest.ts`, word
 * for word, and every one of them must match exactly once or the generation
 * throws: a source reworded under a stale edit is a decision, never a silent
 * change of what a contributor reads.
 */

import { posix } from 'node:path'

/** One exact rewording: `from` occurs once in the source, and becomes `to`. */
export type Edit = readonly [from: string, to: string]

export class InstructionSourceError extends Error {
  override readonly name = 'InstructionSourceError'
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/

export interface SourceParts {
  readonly data: Readonly<Record<string, unknown>>
  readonly body: string
}

/** Split a source into its decoded frontmatter (empty when it has none) and its body. */
export const splitSource = (path: string, text: string): SourceParts => {
  const match = FRONTMATTER.exec(text)
  if (match === null) return { data: {}, body: text }
  const data: unknown = Bun.YAML.parse(match[1] ?? '')
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    throw new InstructionSourceError(`${path}: its frontmatter is not a mapping.`)
  return { data: data as Record<string, unknown>, body: text.slice(match[0].length) }
}

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1

/** Apply each edit; throws when one does not match exactly once. */
export const applyEdits = (path: string, text: string, edits: readonly Edit[]): string =>
  edits.reduce((current, [from, to]) => {
    const count = occurrences(current, from)
    if (count !== 1)
      throw new InstructionSourceError(
        `${path}: the declared edit matches ${count} time(s), not once: ${JSON.stringify(from.slice(0, 90))}. ` +
          'Its source was reworded: update the edit in scripts/lib/agent-instructions/manifest.ts.'
      )
    return current.replace(from, () => to)
  }, text)

const BLOCK_START = /^(?:\s*(?:[-*]|\d+\.)\s|#|\||```|\s*$)/

/**
 * Leave out one block, named by how its first line starts: a bullet, a table
 * row or a paragraph runs to the next one; a heading runs to the next heading
 * of its level or above. Throws when no line, or more than one, starts so.
 */
export const dropBlock = (path: string, text: string, prefix: string): string => {
  const lines = text.split('\n')
  const starts = lines.flatMap((line, index) => (line.startsWith(prefix) ? [index] : []))
  const start = starts[0]
  if (start === undefined || starts.length > 1)
    throw new InstructionSourceError(
      `${path}: ${starts.length} line(s) start with ${JSON.stringify(prefix)}, not one. ` +
        'Update the declared omission in scripts/lib/agent-instructions/manifest.ts.'
    )
  const level = /^(#+) /.exec(prefix)?.[1]?.length
  const ends = (line: string): boolean =>
    level === undefined
      ? BLOCK_START.test(line)
      : (/^(#+) /.exec(line)?.[1]?.length ?? Infinity) <= level
  const offset = lines.slice(start + 1).findIndex(ends)
  const end = offset === -1 ? lines.length : start + 1 + offset
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n')
}

/** Apply `change` to the prose of a markdown text, leaving fenced blocks as they are. */
export const outsideFences = (text: string, change: (prose: string) => string): string =>
  text
    .split(/(^[ ]{0,6}(?:```|~~~)[^\n]*\n[\s\S]*?^[ ]{0,6}(?:```|~~~)[ ]*$)/m)
    .map((part, index) => (index % 2 === 1 ? part : change(part)))
    .join('')

/** Where a repository path is published, or `undefined` when it has no generated copy. */
export type PublishedPath = (repoPath: string) => string | undefined

/** Rebase every relative link from the source's folder to the copy's. */
export const rebaseLinks = (
  text: string,
  source: string,
  target: string,
  published: PublishedPath
): string =>
  text.replace(/\]\((?![a-z]+:|#|\/)([^)\s#]+)(#[^)\s]*)?\)/g, (_all, link: string, hash = '') => {
    const resolved = posix.join(posix.dirname(source), link)
    return `](${posix.relative(posix.dirname(target), published(resolved) ?? resolved)}${hash})`
  })

export interface SkillName {
  readonly name: string
  /** The repository path a reader opens: the playbook, or the skill itself when it has none. */
  readonly path: string
  readonly published: boolean
}

/**
 * Turn "invoke the X skill" and its variants into a link a reader of any tool
 * can follow. A bare backticked name is rewritten only when it holds a hyphen:
 * `docs` or `worktree` alone is a word of the text at least as often as a skill.
 */
export const linkSkills = (text: string, target: string, skills: readonly SkillName[]): string =>
  skills.reduce((current, skill) => {
    const { name } = skill
    const link = `[${name}](${posix.relative(posix.dirname(target), skill.path)})`
    const noun = skill.published ? ' playbook' : ' skill'
    const patterns: readonly (readonly [RegExp, string])[] = [
      [new RegExp(`\\b([Ii])nvoke\\s+(?:the\\s+)?\`${name}\`(?:\\s+skill)?`, 'g'), `$1:${link}`],
      [new RegExp(`\\bthe\\s+\`${name}\`\\s+skill\\b`, 'g'), `the ${link}${noun}`],
      [new RegExp(`\`${name}\`\\s+skill\\b`, 'g'), `${link}${noun}`],
      [new RegExp(`\\bskill\\s+\`${name}\``, 'g'), `${skill.published ? 'playbook ' : ''}${link}`],
      [new RegExp(`\`/${name}\``, 'g'), link],
      [new RegExp(`\\buse ${name}\\b(?!-)`, 'g'), `use ${link}`],
      ...(name.includes('-')
        ? ([[new RegExp(`(?<!\\[)\`${name}\`(?!\\])`, 'g'), link]] as const)
        : []),
    ]
    return patterns
      .reduce((value, [pattern, to]) => value.replace(pattern, to), current)
      .replaceAll(`I:${link}`, `Follow ${link}`)
      .replaceAll(`i:${link}`, `follow ${link}`)
  }, text)

/** The rewordings that hold for every source. */
export const neutralWording = (text: string): string =>
  text
    .replace(/\b(this|This|the|The) skill\b/g, '$1 playbook')
    .replace(/\bUse this skill\b/g, 'Use this playbook')
    .replace(/\bFounder\b/g, 'Maintainer')
    .replace(/\bfounder\b/g, 'maintainer')
    // The session that merges the maintainer's lanes, and the agent that cuts releases.
    .replace(/\bthe router\b/g, 'the maintainer')
    .replace(/`release-manager`/g, 'the maintainer')
    .replace(/`\$ARGUMENTS`/g, 'the argument given')
    // A skill's dynamic context: Claude Code runs the command and pastes its output.
    .replace(/^!`([^`]+?)(?: 2>\/dev\/null)?(?: \|\| true)?`$/gm, 'Run `$1`.')

/** What only Claude Code understands. None of these may be left in a published page. */
const RESIDUE: readonly RegExp[] = [
  /\$ARGUMENTS/,
  /\b(?:EnterWorktree|ExitWorktree|EnterPlanMode|ExitPlanMode|ToolSearch|Shift\+Tab)\b/,
  /\bmcp__/,
  // Named with "in Claude Code" after it, a command says what a reader of another tool lacks.
  /`\/[a-z][a-z-]+`(?! in Claude Code)/,
  /^!`/m,
  /\bpreloaded\b/,
  /\bfounder\b/i,
  /\bmachine(?:-wide)? lock\b/i,
  /\brelease-manager\b/,
  /\brouter\b/i,
]

/** The Claude Code or maintainer-only wording still in `text`, one entry per line that holds some. */
export const residueIn = (text: string): readonly string[] =>
  text
    .split('\n')
    .flatMap((line, index) =>
      RESIDUE.some((pattern) => pattern.test(line)) ? [`line ${index + 1}: ${line.trim()}`] : []
    )
