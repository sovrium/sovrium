/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How an instruction file is read by the harness: its size as `wc` counts it,
 * the paths that scope a rule, and the bare `@path` that imports a file. Pure
 * text in, a fact out; `Instruction Budget` applies the ceilings. The facts
 * cited as F<n> are docs/architecture/patterns/harness-context.md §1.
 */

import type { Canary } from './canaries'

/** Characters as `wc -m` counts them: code points, not UTF-16 units. */
export const chars = (text: string): number => {
  let count = 0
  for (const _ of text) count += 1
  return count
}

/** Lines as `wc -l` counts them: newline characters. */
export const lines = (text: string): number => text.split('\n').length - 1

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/** The decoded frontmatter: `undefined` when there is none, `'unparseable'` when YAML refuses it. */
export const frontmatterOf = (
  text: string
): Record<string, unknown> | 'unparseable' | undefined => {
  const match = FRONTMATTER.exec(text)
  if (match === null) return undefined
  try {
    const value: unknown = Bun.YAML.parse(match[1] ?? '')
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : 'unparseable'
  } catch {
    return 'unparseable'
  }
}

export type RuleScope =
  | { readonly kind: 'always' }
  | { readonly kind: 'unparseable' }
  | { readonly kind: 'scoped'; readonly paths: readonly string[] }

/** F6: only a parsed, non-empty `paths:` list scopes a rule; anything else loads always. */
export const ruleScope = (text: string): RuleScope => {
  const data = frontmatterOf(text)
  if (data === 'unparseable') return { kind: 'unparseable' }
  const paths = data?.['paths']
  const list = typeof paths === 'string' ? [paths] : Array.isArray(paths) ? paths : []
  const strings = list.filter((p): p is string => typeof p === 'string' && p.length > 0)
  return strings.length === 0 ? { kind: 'always' } : { kind: 'scoped', paths: strings }
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/

/**
 * Every bare `@token` that would read as an import (F5): at the start of a line
 * or after whitespace, outside fenced blocks and code spans, and shaped like a
 * path (a `/`, a file extension, or a leading `~` or `.`). A `@regression` tag
 * or an e-mail address is not one.
 */
export const bareImports = (
  text: string
): readonly { readonly line: number; readonly token: string }[] => {
  const found: { line: number; token: string }[] = []
  const all = text.split('\n')
  let fence: string | undefined
  let paragraph: { start: number; text: string[] } = { start: 0, text: [] }
  const flush = (): void => {
    const joined = paragraph.text
      .join('\n')
      .replace(/(`+)[\s\S]*?\1/g, (span) => span.replace(/[^\n]/g, ' '))
    joined.split('\n').forEach((line, offset) => {
      for (const match of line.matchAll(/(?:^|\s)@([^\s)\]>,;]+)/g)) {
        const token = (match[1] ?? '').replace(/[.:!?]+$/, '')
        if (/\/|\.[A-Za-z0-9]+$|^[~.]/.test(token))
          found.push({ line: paragraph.start + offset + 1, token: `@${token}` })
      }
    })
    paragraph = { start: 0, text: [] }
  }
  all.forEach((line, index) => {
    const opener = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      if (opener !== undefined && opener[0] === fence[0] && opener.length >= fence.length)
        fence = undefined
      return
    }
    if (opener !== undefined) {
      flush()
      fence = opener
      return
    }
    if (line.trim() === '') return flush()
    if (paragraph.text.length === 0) paragraph.start = index
    paragraph.text.push(line)
  })
  flush()
  return found
}

// =============================================================================
// Canaries
// =============================================================================

const probe = (
  name: string,
  input: string,
  expect: 'flag' | 'silent',
  why: string
): Canary<string> => ({ name, input, expect, why })

/** Each `why` names what the gate stops seeing if the verdict flips. */
export const IMPORT_CANARIES: readonly Canary<string>[] = [
  probe('in prose', 'Read @docs/x.md first.', 'flag', 'the 360k-character import shape.'),
  probe('line start', '@.claude/rules/a.md', 'flag', 'the commonest import form.'),
  probe('code span', 'See `@docs/x.md` here.', 'silent', 'every backticked pointer.'),
  probe('fence', '```\n@docs/x.md\n```', 'silent', 'every fenced example.'),
  probe('e-mail', 'Write to license@sovrium.com.', 'silent', 'an address read as an import.'),
  probe('tag', 'the @regression tier', 'silent', 'a test tag read as an import.'),
  probe('the one import', '@AGENTS.md', 'flag', 'the import CLAUDE.md is built on.'),
]
export const SCOPE_CANARIES: readonly Canary<string>[] = [
  probe(
    'no frontmatter',
    '# Rule\n',
    'flag',
    'an unscoped rule left out of the always-loaded set.'
  ),
  probe('broken YAML', '---\npaths: ["a/**"\n---\n', 'flag', 'F6: a broken rule loads always.'),
  probe('scoped', '---\npaths: ["src/**"]\n---\n', 'silent', 'a scoped rule counted as always.'),
]
