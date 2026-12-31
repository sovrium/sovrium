/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A small, conservative reader of the shell command lines the `Bash` tool runs,
 * for the PreToolUse hooks under `scripts/hooks/`.
 *
 * It is NOT a shell. It splits a command line into simple commands (segments)
 * at `&&`, `||`, `;`, `|`, `|&`, `&`, newlines and subshell parentheses, and
 * reads each segment's words, leading `NAME=value` assignments and
 * redirections. Quotes and backslashes are honoured; a here-document body is
 * skipped (and kept, for the one caller that reads a commit message from it).
 *
 * The contract every caller relies on: what it cannot read with certainty it
 * marks, never guesses.
 *   - A word holding a parameter expansion, a command substitution, a backtick
 *     or an unquoted glob is `dynamic`: its runtime value is unknown, so no hook
 *     may treat it as a path.
 *   - A line it cannot tokenise at all (an unterminated quote, an unbalanced
 *     substitution) yields `undefined`, and every hook reads `undefined` as
 *     ALLOW. The hooks fail open; this reader is where "ambiguous" is decided.
 */

import { isAbsolute, resolve } from 'node:path'

export interface Word {
  /** The word with quotes removed. Meaningless when `dynamic`. */
  readonly text: string
  /** True when the runtime value cannot be known from the text. */
  readonly dynamic: boolean
}

export interface Redirect {
  /** The operator as written, file-descriptor prefix included (`>`, `>>`, `2>`, `&>`, `<`, `<<`). */
  readonly op: string
  readonly target: Word
  /** The body of a here-document, for `<<` / `<<-`. */
  readonly heredoc?: string
}

export interface Segment {
  /** Leading `NAME=value` words, before the command word. */
  readonly assignments: readonly { readonly name: string; readonly value: Word }[]
  /** Command word and arguments, reserved words (`then`, `do`, `!`, `{`…) removed. */
  readonly words: readonly Word[]
  readonly redirects: readonly Redirect[]
  /** The operator that ENDS this segment: `&&`, `||`, `;`, `|`, `&`, `(`, `)` or `` at the end. */
  readonly next: string
  /** True when the segment opens a subshell, i.e. it is the empty segment before `(`. */
  readonly opensSubshell: boolean
  /** The reserved words removed from its start (`while`, `until`, `do`, `!`…), in order. */
  readonly keywords: readonly string[]
}

const RESERVED_LEADING: ReadonlySet<string> = new Set([
  'then',
  'do',
  'else',
  'elif',
  'if',
  'while',
  'until',
  '!',
  '{',
  'time',
])

const RESERVED_ALONE: ReadonlySet<string> = new Set(['fi', 'done', '}', 'esac'])

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

interface RawToken {
  readonly kind: 'word' | 'op'
  readonly text: string
  readonly dynamic: boolean
  /** True when any character of the word was quoted (so `=` and globs are literal). */
  readonly quoted: boolean
}

/** Characters that end an unquoted word. */
const isBreak = (ch: string): boolean => /[\s;&|()<>]/.test(ch)

/**
 * Skip a `$( … )` starting at `start` (the index of `$`). Returns the index
 * after the closing parenthesis, or -1 when it is unbalanced. Here-documents
 * inside it are skipped whole, since their bodies are free text.
 */
const skipSubstitution = (src: string, start: number): number => {
  let depth = 0
  let i = start + 1
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === "'") {
      const end = src.indexOf("'", i + 1)
      if (end === -1) return -1
      i = end + 1
      continue
    }
    if (ch === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const after = readHeredocDelimiter(src, i + 2)
      if (after !== undefined) {
        const bodyEnd = findHeredocEnd(src, after.end, after.delimiter)
        if (bodyEnd === -1) return -1
        i = bodyEnd
        continue
      }
    }
    if (ch === '(') depth += 1
    if (ch === ')') {
      depth -= 1
      if (depth === 0) return i + 1
    }
    i += 1
  }
  return -1
}

/** Read the delimiter after `<<` / `<<-`; `end` is the index after it. */
const readHeredocDelimiter = (
  src: string,
  start: number
): { readonly delimiter: string; readonly end: number } | undefined => {
  let i = start
  if (src[i] === '-') i += 1
  while (src[i] === ' ' || src[i] === '\t') i += 1
  const match = /^(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][A-Za-z0-9_]*))/.exec(src.slice(i))
  if (match === null) return undefined
  const delimiter = match[1] ?? match[2] ?? match[3]
  if (delimiter === undefined) return undefined
  return { delimiter, end: i + match[0].length }
}

/**
 * Index just after the here-document terminator line, searching from `from`
 * (the rest of the line holding `<<`, then the body). -1 when absent.
 */
const findHeredocEnd = (src: string, from: number, delimiter: string): number => {
  const lineEnd = src.indexOf('\n', from)
  if (lineEnd === -1) return -1
  let cursor = lineEnd + 1
  while (cursor <= src.length) {
    const next = src.indexOf('\n', cursor)
    const line = src.slice(cursor, next === -1 ? src.length : next)
    if (line.replace(/^\t+/, '') === delimiter) return next === -1 ? src.length : next
    if (next === -1) return -1
    cursor = next + 1
  }
  return -1
}

interface Tokenised {
  readonly tokens: readonly RawToken[]
  /** Here-document bodies, keyed by the index of their `<<` operator token. */
  readonly heredocs: ReadonlyMap<number, string>
}

const tokenise = (src: string): Tokenised | undefined => {
  const tokens: RawToken[] = []
  const heredocs = new Map<number, string>()
  const pendingHeredocs: { tokenIndex: number; delimiter: string }[] = []
  let i = 0

  const flushHeredocs = (): boolean => {
    // Called at a newline: the bodies of every here-document opened on the
    // line just ended follow now, in order.
    for (const pending of pendingHeredocs) {
      const bodyStart = i
      let cursor = i
      let found = false
      while (cursor <= src.length) {
        const next = src.indexOf('\n', cursor)
        const line = src.slice(cursor, next === -1 ? src.length : next)
        if (line.replace(/^\t+/, '') === pending.delimiter) {
          heredocs.set(pending.tokenIndex, src.slice(bodyStart, cursor))
          i = next === -1 ? src.length : next + 1
          found = true
          break
        }
        if (next === -1) break
        cursor = next + 1
      }
      if (!found) return false
    }
    pendingHeredocs.length = 0
    return true
  }

  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\n') {
      tokens.push({ kind: 'op', text: ';', dynamic: false, quoted: false })
      i += 1
      if (!flushHeredocs()) return undefined
      continue
    }
    if (ch === ' ' || ch === '\t') {
      i += 1
      continue
    }
    if (ch === '#') {
      const next = src.indexOf('\n', i)
      i = next === -1 ? src.length : next
      continue
    }
    // Operators.
    const three = src.slice(i, i + 3)
    const two = src.slice(i, i + 2)
    if (two === '<<' && three !== '<<<') {
      const after = readHeredocDelimiter(src, i + 2)
      if (after === undefined) return undefined
      tokens.push({ kind: 'op', text: '<<', dynamic: false, quoted: false })
      pendingHeredocs.push({ tokenIndex: tokens.length - 1, delimiter: after.delimiter })
      tokens.push({ kind: 'word', text: after.delimiter, dynamic: false, quoted: true })
      i = after.end
      continue
    }
    const fdRedirect = /^(\d*|&)(>>|>\||>&|>|<&|<<<|<)/.exec(src.slice(i))
    if (fdRedirect !== null && (fdRedirect[1] === '' || /[\s;&|(]/.test(src[i - 1] ?? ' '))) {
      tokens.push({ kind: 'op', text: fdRedirect[0], dynamic: false, quoted: false })
      i += fdRedirect[0].length
      continue
    }
    if (two === '&&' || two === '||' || two === '|&' || two === ';;') {
      tokens.push({
        kind: 'op',
        text: two === '|&' ? '|' : two === ';;' ? ';' : two,
        dynamic: false,
        quoted: false,
      })
      i += 2
      continue
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '(' || ch === ')') {
      tokens.push({ kind: 'op', text: ch, dynamic: false, quoted: false })
      i += 1
      continue
    }

    // A word.
    let text = ''
    let dynamic = false
    let quoted = false
    while (i < src.length && !isBreak(src[i]!)) {
      const c = src[i]!
      if (c === '\\') {
        if (src[i + 1] === '\n') {
          i += 2
          continue
        }
        if (i + 1 >= src.length) return undefined
        text += src[i + 1]
        quoted = true
        i += 2
        continue
      }
      if (c === "'") {
        const end = src.indexOf("'", i + 1)
        if (end === -1) return undefined
        text += src.slice(i + 1, end)
        quoted = true
        i = end + 1
        continue
      }
      if (c === '"') {
        quoted = true
        i += 1
        let closed = false
        while (i < src.length) {
          const d = src[i]!
          if (d === '"') {
            closed = true
            i += 1
            break
          }
          if (d === '\\' && i + 1 < src.length && /["\\$`\n]/.test(src[i + 1]!)) {
            if (src[i + 1] !== '\n') text += src[i + 1]
            i += 2
            continue
          }
          if (d === '$' && src[i + 1] === '(') {
            const end = skipSubstitution(src, i)
            if (end === -1) return undefined
            text += src.slice(i, end)
            dynamic = true
            i = end
            continue
          }
          if (d === '`') {
            const end = src.indexOf('`', i + 1)
            if (end === -1) return undefined
            text += src.slice(i, end + 1)
            dynamic = true
            i = end + 1
            continue
          }
          if (d === '$' && /[A-Za-z_{0-9@*#?$!-]/.test(src[i + 1] ?? '')) dynamic = true
          text += d
          i += 1
        }
        if (!closed) return undefined
        continue
      }
      if (c === '$' && src[i + 1] === '(') {
        const end = skipSubstitution(src, i)
        if (end === -1) return undefined
        text += src.slice(i, end)
        dynamic = true
        i = end
        continue
      }
      if (c === '`') {
        const end = src.indexOf('`', i + 1)
        if (end === -1) return undefined
        text += src.slice(i, end + 1)
        dynamic = true
        i = end + 1
        continue
      }
      if (c === '$' && /[A-Za-z_{0-9@*#?$!-]/.test(src[i + 1] ?? '')) dynamic = true
      if (c === '*' || c === '?' || c === '[') dynamic = true
      text += c
      i += 1
    }
    tokens.push({ kind: 'word', text, dynamic, quoted })
  }
  if (pendingHeredocs.length > 0 && !flushHeredocs()) return undefined
  return { tokens, heredocs }
}

const SEPARATORS: ReadonlySet<string> = new Set(['&&', '||', ';', '|', '&', '(', ')'])

/** Expand a leading `~` / `~/` the way the shell does for an unquoted word. */
const expandTilde = (word: RawToken, home: string): Word => {
  if (!word.quoted && (word.text === '~' || word.text.startsWith('~/'))) {
    return { text: home + word.text.slice(1), dynamic: word.dynamic }
  }
  return { text: word.text, dynamic: word.dynamic }
}

/**
 * Split a command line into segments. `undefined` when the line cannot be
 * read with certainty; every caller treats that as "allow".
 */
export const parseCommand = (
  command: string,
  home: string = process.env['HOME'] ?? ''
): readonly Segment[] | undefined => {
  const tokenised = tokenise(command)
  if (tokenised === undefined) return undefined
  const { tokens, heredocs } = tokenised

  const segments: Segment[] = []
  let words: Word[] = []
  let assignments: { name: string; value: Word }[] = []
  let redirects: Redirect[] = []
  let keywords: string[] = []

  const close = (next: string): void => {
    const opensSubshell = next === '(' && words.length === 0 && assignments.length === 0
    if (
      words.length > 0 ||
      assignments.length > 0 ||
      redirects.length > 0 ||
      next === '(' ||
      next === ')'
    ) {
      segments.push({ assignments, words, redirects, next, opensSubshell, keywords })
      // A keyword alone on its line (`until` then a newline) stays with the next command.
      keywords = []
    }
    words = []
    assignments = []
    redirects = []
  }

  for (let t = 0; t < tokens.length; t += 1) {
    const token = tokens[t]!
    if (token.kind === 'op' && SEPARATORS.has(token.text)) {
      close(token.text)
      continue
    }
    if (token.kind === 'op') {
      const target = tokens[t + 1]
      if (target === undefined || target.kind !== 'word') return undefined
      const heredoc = heredocs.get(t)
      redirects.push({
        op: token.text,
        target: expandTilde(target, home),
        ...(heredoc === undefined ? {} : { heredoc }),
      })
      t += 1
      continue
    }
    if (words.length === 0 && !token.quoted && ASSIGNMENT.test(token.text)) {
      const eq = token.text.indexOf('=')
      assignments.push({
        name: token.text.slice(0, eq),
        value: { text: token.text.slice(eq + 1), dynamic: token.dynamic },
      })
      continue
    }
    if (words.length === 0 && !token.quoted && RESERVED_LEADING.has(token.text)) {
      keywords.push(token.text)
      continue
    }
    if (words.length === 0 && !token.quoted && RESERVED_ALONE.has(token.text)) continue
    words.push(expandTilde(token, home))
  }
  close('')
  return segments
}

/** The last path component, for matching a command word given as a path. */
export const commandName = (word: Word | undefined): string | undefined => {
  if (word === undefined || word.dynamic) return undefined
  const slash = word.text.lastIndexOf('/')
  return slash === -1 ? word.text : word.text.slice(slash + 1)
}

/**
 * The segment's words with a leading `env [-i] [NAME=value…]`, `command`,
 * `exec`, `nohup`, `time`, `caffeinate [-flags]` or `sudo` launcher removed,
 * and the env assignments it carried. What remains starts at the real command.
 */
export const unwrapLaunchers = (
  segment: Segment
): { readonly words: readonly Word[]; readonly envAssignments: readonly string[] } => {
  let { words } = segment
  const envAssignments: string[] = segment.assignments.map((a) => a.name)
  for (;;) {
    const head = commandName(words[0])
    if (head === 'env') {
      let k = 1
      while (k < words.length) {
        const w = words[k]!
        if (!w.dynamic && ASSIGNMENT.test(w.text)) {
          envAssignments.push(w.text.slice(0, w.text.indexOf('=')))
          k += 1
          continue
        }
        if (!w.dynamic && w.text.startsWith('-')) {
          k += w.text === '-u' ? 2 : 1
          continue
        }
        break
      }
      words = words.slice(k)
      continue
    }
    if (
      head === 'command' ||
      head === 'exec' ||
      head === 'nohup' ||
      head === 'time' ||
      head === 'sudo'
    ) {
      words = words.slice(1)
      continue
    }
    if (head === 'caffeinate') {
      let k = 1
      while (k < words.length && !words[k]!.dynamic && words[k]!.text.startsWith('-')) k += 1
      words = words.slice(k)
      continue
    }
    return { words, envAssignments }
  }
}

/**
 * The inner command of `sh -c '…'` / `bash -c` / `zsh -c`, when it is a static
 * string; `undefined` otherwise.
 */
export const innerShellCommand = (words: readonly Word[]): string | undefined => {
  const head = commandName(words[0])
  if (head !== 'sh' && head !== 'bash' && head !== 'zsh') return undefined
  const flag = words.findIndex((w, k) => k > 0 && !w.dynamic && /^-[a-z]*c[a-z]*$/.test(w.text))
  if (flag === -1) return undefined
  const inner = words[flag + 1]
  return inner === undefined || inner.dynamic ? undefined : inner.text
}

/**
 * Every segment of a command line, with `sh -c '…'` bodies parsed in place
 * (to a fixed depth). `undefined` when any level cannot be read.
 */
export const flattenSegments = (command: string, depth = 0): readonly Segment[] | undefined => {
  const segments = parseCommand(command)
  if (segments === undefined) return undefined
  if (depth >= 3) return segments
  const out: Segment[] = []
  for (const segment of segments) {
    const inner = innerShellCommand(unwrapLaunchers(segment).words)
    if (inner === undefined) {
      out.push(segment)
      continue
    }
    const nested = flattenSegments(inner, depth + 1)
    if (nested === undefined) return undefined
    out.push(...nested)
  }
  return out
}

/**
 * The repository a `git` invocation acts on and its subcommand, following
 * `-C`. `undefined` for `--git-dir` / `--work-tree`, which this guard does not
 * model.
 */
export const gitInvocation = (
  args: readonly Word[],
  cwd: string | undefined
):
  | {
      readonly repo: string | undefined
      readonly sub: string | undefined
      readonly rest: readonly Word[]
    }
  | undefined => {
  let repo = cwd
  for (let k = 0; k < args.length; k += 1) {
    const w = args[k]!
    if (w.dynamic) return { repo: undefined, sub: undefined, rest: [] }
    if (w.text === '-C') {
      const dir = args[k + 1]
      if (dir === undefined || dir.dynamic) return { repo: undefined, sub: undefined, rest: [] }
      repo =
        repo === undefined && !isAbsolute(dir.text) ? undefined : resolve(repo ?? '/', dir.text)
      k += 1
      continue
    }
    if (w.text === '-c') {
      k += 1
      continue
    }
    if (w.text.startsWith('--git-dir') || w.text.startsWith('--work-tree')) return undefined
    if (w.text.startsWith('-')) continue
    return { repo, sub: w.text, rest: args.slice(k + 1) }
  }
  return { repo, sub: undefined, rest: [] }
}

export interface LocatedSegment {
  readonly segment: Segment
  /** The directory the segment runs in, or `undefined` once a `cd` could not be followed. */
  readonly cwd: string | undefined
}

/**
 * Pair every segment with the directory it runs in, following `cd` / `pushd`
 * from `startCwd`. A `cd` to a dynamic or `-` target makes the cwd unknown
 * from there on; a subshell's `cd` is undone when the subshell closes.
 */
export const locateSegments = (
  segments: readonly Segment[],
  startCwd: string,
  resolvePath: (base: string, path: string) => string,
  home: string = process.env['HOME'] ?? ''
): readonly LocatedSegment[] => {
  const stack: (string | undefined)[] = []
  let cwd: string | undefined = startCwd
  const out: LocatedSegment[] = []
  for (const segment of segments) {
    out.push({ segment, cwd })
    const { words } = unwrapLaunchers(segment)
    const head = commandName(words[0])
    if (head === 'cd' || head === 'pushd') {
      const args = words.slice(1).filter((w) => w.dynamic || !/^-[LPe@]+$/.test(w.text))
      const target = args[0]
      if (target === undefined) cwd = head === 'cd' ? home : cwd
      else if (target.dynamic || target.text === '-' || cwd === undefined) cwd = undefined
      else cwd = resolvePath(cwd, target.text)
    }
    if (segment.next === '(') stack.push(cwd)
    if (segment.next === ')') cwd = stack.length > 0 ? stack.pop() : undefined
  }
  return out
}
