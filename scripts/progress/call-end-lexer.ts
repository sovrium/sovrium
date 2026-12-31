/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Punctuators after which a `/` starts a regex literal rather than a division:
 * every operator, and every opener or separator. `)`, `]`, `}` of an
 * expression, a string's closing quote and an identifier are NOT here — after
 * those an operand has just ended, so a `/` divides. `>` is here for the arrow
 * `=>`: read as code, the `(` in the class of `(block) => /(^|[\s,(]):root\b/`
 * would unbalance the call, and a correctly tagged spec would be reported as
 * `MISSING_TAG`.
 */
// One literal per punctuator, not one spread string: CLI Voice Drift reads a
// multi-character literal holding `!` as prose (T35 #1), and a single-glyph
// literal is the vocabulary's own definition, which it skips.
const REGEX_PRECEDERS = new Set([
  ...['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';'],
  ...['+', '-', '*', '%', '~', '^', '<', '>'],
  '', // start of input
])

/** Keywords after which an operand, hence a regex, is expected. */
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
])

const isIdentifierChar = (char: string | undefined) => char !== undefined && /[\w$]/.test(char)

/** The identifier ending at `end` (inclusive). */
function wordEndingAt(content: string, end: number): string {
  let start = end
  while (start > 0 && isIdentifierChar(content[start - 1])) start--
  return content.slice(start, end + 1)
}

/**
 * Index just past the `)` that closes the call whose name starts at `start`
 * (e.g. the `test(` of a spec), or `-1` when the parentheses never balance.
 *
 * A small JavaScript lexer, because counting parentheses is only sound once
 * strings, comments and regex literals are skipped. The hard case is a
 * template literal NESTED inside another one's interpolation —
 * `` `${url()}${pathOf(icon, `${url()}/`)}` `` — which a lexer treating a
 * backtick as a plain toggle reads as two strings with CODE in between: the
 * inner `${url()}/` then looks like the start of a regex, the regex swallows
 * the rest of the file, the parentheses never balance, and a correctly tagged
 * test is reported as `MISSING_TAG`. So template literals keep a stack of open
 * `${` interpolations, each closed by the `}` at the brace depth it opened at,
 * and a regex literal can never span a line: one that reaches a newline was a
 * division all along.
 *
 * Whether a `/` opens a regex is the usual "previous significant token"
 * heuristic: {@link REGEX_PRECEDERS} and {@link REGEX_KEYWORDS}.
 */
export function findCallEnd(content: string, start: number): number {
  const interpolationDepths: number[] = [] // brace depth at which each open `${` closes
  let inTemplate = false
  let braceDepth = 0
  let parenDepth = 0
  let seenParen = false
  let lastSignificant = ''
  let lastSignificantAt = -1
  const { length } = content

  const regexMayStart = () =>
    REGEX_PRECEDERS.has(lastSignificant) ||
    (isIdentifierChar(lastSignificant) &&
      REGEX_KEYWORDS.has(wordEndingAt(content, lastSignificantAt)))

  for (let i = start; i < length; i++) {
    const char = content[i]
    const next = content[i + 1]

    if (inTemplate) {
      if (char === '\\') {
        i++
      } else if (char === '`') {
        inTemplate = false
        lastSignificant = '`'
      } else if (char === '$' && next === '{') {
        interpolationDepths.push(braceDepth)
        inTemplate = false
        lastSignificant = '{'
        i++
      }
      continue
    }

    if (char === '/' && next === '/') {
      const newline = content.indexOf('\n', i)
      if (newline < 0) return -1
      i = newline
      continue
    }
    if (char === '/' && next === '*') {
      const close = content.indexOf('*/', i + 2)
      if (close < 0) return -1
      i = close + 1
      continue
    }
    if (char === '/' && regexMayStart()) {
      const end = regexLiteralEnd(content, i)
      if (end >= 0) {
        i = end
        // A regex is an operand: a `/` right after it (or its flags) divides.
        lastSignificant = '/'
        lastSignificantAt = i
        continue
      }
      // No closing slash on this line: it was a division.
    }
    if (char === "'" || char === '"') {
      let j = i + 1
      while (j < length && content[j] !== char && content[j] !== '\n') {
        j += content[j] === '\\' ? 2 : 1
      }
      i = j
      lastSignificant = char
      continue
    }
    if (char === '`') {
      inTemplate = true
      continue
    }
    switch (char) {
      case '{':
        braceDepth++
        break
      case '}':
        if (interpolationDepths.at(-1) === braceDepth) {
          interpolationDepths.pop()
          inTemplate = true
          continue
        }
        braceDepth--
        break
      case '(':
        parenDepth++
        seenParen = true
        break
      case ')':
        parenDepth--
        if (seenParen && parenDepth === 0) return i + 1
        break
    }
    if (char !== undefined && !/\s/.test(char)) {
      lastSignificant = char
      lastSignificantAt = i
    }
  }
  return -1
}

/** Index of the slash closing the regex literal opened at `start`, or -1 if none on that line. */
function regexLiteralEnd(content: string, start: number): number {
  let inClass = false
  for (let j = start + 1; j < content.length; j++) {
    const char = content[j]
    if (char === '\n') return -1
    if (char === '\\') {
      j++
    } else if (inClass) {
      if (char === ']') inClass = false
    } else if (char === '[') {
      inClass = true
    } else if (char === '/') {
      return j
    }
  }
  return -1
}
