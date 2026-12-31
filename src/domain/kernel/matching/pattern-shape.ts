/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The structural check of a regular expression an author gives, for every
 * place the kernel's linear matcher runs it: at most 256 characters, valid
 * ECMAScript syntax without flags, no back-reference and no look-around. A
 * quantified group that itself holds a quantifier costs the linear matcher
 * nothing more, so it is read here; {@link hasNestedQuantifier} names it for
 * the one place a pattern runs on another engine (a table formula, run by the
 * database), which refuses it beside this check.
 */

/** The most characters a pattern may hold. */
export const PATTERN_MAX_CHARACTERS = 256

/** A back-reference: `\1` to `\9`, or a named one `\k<name>`. */
const BACK_REFERENCE = /\\[1-9]|\\k</

/** A look-ahead or look-behind group. */
const LOOK_AROUND = /\(\?<?[=!]/

/** Is the pattern valid ECMAScript, read without flags? */
const compiles = (pattern: string): boolean => {
  try {
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- compiled only to learn whether the author's pattern is valid syntax, never run against any text; the structural checks above it bound what can backtrack
    return new RegExp(pattern).source.length >= 0
  } catch {
    return false
  }
}

interface Scan {
  /** Whether each open group holds a quantifier so far, innermost last. */
  readonly groups: readonly boolean[]
  /** Whether the group closed just before the current character held a quantifier. */
  readonly closedQuantified: boolean
  readonly inClass: boolean
  readonly escaped: boolean
  readonly nested: boolean
}

const QUANTIFIERS = new Set(['*', '+', '?', '{'])

/** A group opens, or closes passing its quantifier to the group around it. */
const scanGroup = (scan: Scan, character: string): Scan => {
  if (character === '(')
    return { ...scan, groups: [...scan.groups, false], closedQuantified: false }
  const inner = scan.groups.at(-1) ?? false
  const rest = scan.groups.slice(0, -1)
  // A quantifier inside an inner group is inside its outer group too.
  const outer = inner && rest.length > 0 ? [...rest.slice(0, -1), true] : rest
  return { ...scan, groups: outer, closedQuantified: inner }
}

/** A quantifier: nested when it follows a group that held one, else it marks its group. */
const scanQuantifier = (scan: Scan): Scan => {
  if (scan.closedQuantified) return { ...scan, nested: true }
  const groups = scan.groups.length === 0 ? scan.groups : [...scan.groups.slice(0, -1), true]
  return { ...scan, groups, closedQuantified: false }
}

/** An escape, a character class, or an ordinary character: nothing quantified. */
const scanPlain = (scan: Scan, character: string): Scan => {
  if (scan.escaped) return { ...scan, escaped: false, closedQuantified: false }
  if (scan.inClass) return { ...scan, inClass: character !== ']' }
  return {
    ...scan,
    escaped: character === '\\',
    inClass: character === '[',
    closedQuantified: false,
  }
}

/** Inside an escape or a character class, or opening one: nothing there quantifies. */
const isLiteralContext = (scan: Scan, character: string): boolean =>
  scan.escaped || scan.inClass || character === '\\' || character === '['

/** One character of the scan for a quantified group holding a quantifier. */
const scanCharacter = (scan: Scan, character: string, previous: string, rest: string): Scan => {
  if (scan.nested) return scan
  if (isLiteralContext(scan, character)) return scanPlain(scan, character)
  if (character === '(' || character === ')') return scanGroup(scan, character)
  const quantifies =
    QUANTIFIERS.has(character) &&
    !(character === '?' && previous === '(') &&
    (character !== '{' || COUNT.test(rest))
  return quantifies ? scanQuantifier(scan) : scanPlain(scan, character)
}

/** A valid counted repeat at the start of a text; any other `{` is a literal, as JavaScript reads it without `u`. */
const COUNT = /^\{\d+(?:,\d*)?\}/

/** Does the pattern quantify a group that already holds a quantifier (`(a+)+`)? */
export const hasNestedQuantifier = (pattern: string): boolean => {
  const characters = [...pattern]
  return characters.reduce<Scan>(
    (scan, character, index) =>
      scanCharacter(scan, character, characters[index - 1] ?? '', characters.slice(index).join('')),
    { groups: [], closedQuantified: false, inClass: false, escaped: false, nested: false }
  ).nested
}

/** Whether an author's `pattern` may be run. */
export const isRunnablePattern = (pattern: string): boolean =>
  [...pattern].length <= PATTERN_MAX_CHARACTERS &&
  !BACK_REFERENCE.test(pattern) &&
  !LOOK_AROUND.test(pattern) &&
  compiles(pattern)
