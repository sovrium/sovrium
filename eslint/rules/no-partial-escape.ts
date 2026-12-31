/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-partial-escape`
 *
 * Bans the "escape ONE character with a backslash" shape —
 * `.replace(/<char>/g, '\\<char>')` — outside the canonical escaper modules,
 * because it leaves the backslash itself unescaped.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Escaping goes through one canonical helper per grammar, never through a
 * replace at the call site. `\` is a metacharacter in every grammar this repo
 * escapes into — SQL `LIKE` patterns, GFM table cells, regular expressions — so
 * a value that already contains a backslash survives the replace and re-enters
 * the output as a live escape. Concretely, for `.replace(/\|/g, '\\|')` over a
 * markdown cell:
 *
 *     input     a\|b
 *     output    a\\|b
 *     GFM reads  an escaped BACKSLASH, then a LIVE column separator
 *
 * So the one input that looks already-escaped is precisely the input that
 * splits the row. The identical mechanism turns `\_` in a SQL `LIKE` pattern
 * back into a live single-character wildcard.
 *
 * WHAT IT MATCHES (purely syntactic — no type information)
 * -------------------------------------------------------
 * A `.replace` / `.replaceAll` whose FIRST argument denotes exactly one
 * character (a single-character regex literal such as `/\|/g` or `/_/g`, or a
 * one-character string literal such as `':'`) and whose SECOND argument is a
 * string literal whose VALUE is a backslash followed by that same character.
 *
 * Flags are deliberately not required. A non-global escape is strictly worse
 * than a global one — it escapes only the FIRST occurrence.
 *
 * TWO EXEMPTIONS, BOTH STRUCTURAL RATHER THAN A LIST
 * --------------------------------------------------
 * 1. THE MATCHED CHARACTER IS THE BACKSLASH ITSELF. `.replace(/\\/g, '\\\\')`
 *    is the correct escape, not the defect — it is the very step whose absence
 *    the rule complains about.
 *
 * 2. AN EARLIER LINK OF THE SAME CALL CHAIN ESCAPES THE BACKSLASH. Walking
 *    left through `callee.object`, if any prior `.replace` matched `\` and
 *    doubled it, every later single-character escape in that chain is sound
 *    because the backslashes were already neutralised. This is what makes
 *
 *        text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
 *
 *    (the PDF literal-string escape, inlined in the unit test as its own
 *    sample) a CONTROL CASE that must stay silent rather than a false positive
 *    to be disabled. The walk is over the whole chain, not one level: the
 *    third link's guarantee comes from the first. The live site of the same
 *    shape is `escapeForTemplateLiteral`
 *    (`scripts/build/generate-embedded-config-types.ts`).
 *
 * An UNESCAPING chain (`.replace(/\\\\/g, '\\')` — two backslashes to one) is
 * never matched in the first place: its pattern is not a single character.
 *
 * WHY NOT A `no-restricted-syntax` SELECTOR
 * -----------------------------------------
 * Two reasons, and the first alone is decisive. `no-restricted-syntax` is
 * declared six times across `eslint/`, is `'off'` for `scripts/**` and for
 * tests, and is re-declared at `warn` for every `.tsx` — flat config is
 * last-write-wins, so a selector would be silently DEAD exactly where these
 * sites live. Second, the chain walk and the escaped-character decoding above
 * are not expressible as a selector at all.
 *
 * THE CANONICAL ESCAPERS
 * ----------------------
 * The defining modules are exempt by PATH, since they are where the escaping is
 * supposed to happen:
 *   - `escapeLikeMetacharacters` — `@/domain/kernel/sql/sql-formatting`
 *   - `escapeMarkdownTableCell`  — `@/domain/kernel/markdown/markdown-escaping`
 *   - `escapeRegExp`             — `@/domain/kernel/sanitize/escape-regexp`
 * All three already use a character CLASS with a function replacement, so none
 * matches this rule's shape anyway; the path exemption states the intent and
 * keeps a future rewrite of a helper from tripping over its own rule.
 */

import type { Rule } from 'eslint'

/** `String.prototype` members that perform a search-and-replace. */
const REPLACE_METHODS = new Set(['replace', 'replaceAll'])

/**
 * Modules that DEFINE canonical escaping. Matched as path suffixes so the rule
 * works from any working directory.
 *
 * THREE entries for three files, under `src/domain/kernel/` (`markdown/`,
 * `sanitize/`, `sql/`).
 *
 * A stale entry here claims a file that no longer exists — the exact shape
 * `Boundary Pattern Liveness` catches for element patterns and nothing catches
 * for a rule-local path pin. `no-partial-escape.test.ts` does NOT close that
 * gap: `linter.verify` takes the filename as a string and never reads the disk,
 * so the test pins the exemption's BEHAVIOUR and is green against a path that
 * does not exist. Nothing reports these three once a file moves: re-point them by
 * hand.
 */
const ESCAPER_MODULES: readonly string[] = [
  'src/domain/kernel/markdown/markdown-escaping.ts',
  'src/domain/kernel/sanitize/escape-regexp.ts',
  'src/domain/kernel/sql/sql-formatting.ts',
]

/**
 * Any ESTree node, typed structurally.
 *
 * Deliberately NOT `estree.Node`: `@types/estree` is only a transitive
 * dependency of `eslint`, so importing it directly trips the Knip
 * unlisted-dependency check.
 */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/**
 * The single character a replace PATTERN matches, or `undefined` when the
 * pattern matches anything other than exactly one literal character.
 *
 * Handles the three spellings that appear in practice:
 *   `/_/`   -> `_`      a bare one-character pattern
 *   `/\|/`  -> `|`      an escaped metacharacter
 *   `/\\/`  -> `\`      an escaped backslash (matches ONE backslash)
 *
 * Anything longer — a character class (`/[\\%_]/`), an alternation, a
 * multi-character sequence, or an unescaping pattern such as `/\\\\/` — yields
 * `undefined`, so the rule never fires on it.
 *
 * Exported for direct unit testing: this decoding is the rule's whole
 * precision, and a test that could only reach it through `linter.verify` would
 * be testing the wrong thing.
 */
export const singleMatchedCharacter = (pattern: string): string | undefined => {
  if (pattern.length === 1) return pattern === '\\' ? undefined : pattern
  if (pattern.length === 2 && pattern.startsWith('\\')) return pattern.charAt(1)
  return undefined
}

/** The one character a replace's FIRST argument matches, if exactly one. */
const matchedCharacterOf = (argument: AnyNode | undefined): string | undefined => {
  if (!argument || argument.type !== 'Literal') return undefined
  const regex = argument['regex'] as { readonly pattern?: string } | undefined
  if (regex?.pattern !== undefined) return singleMatchedCharacter(regex.pattern)
  const value = argument['value']
  return typeof value === 'string' && value.length === 1 ? value : undefined
}

/** True when a replace's SECOND argument is the string `\` + `character`. */
const isBackslashEscapeOf = (argument: AnyNode | undefined, character: string): boolean => {
  if (!argument || argument.type !== 'Literal') return false
  // A regex literal is also a `Literal`; only a genuine string replacement counts.
  if (argument['regex'] !== undefined) return false
  return argument['value'] === `\\${character}`
}

/** The character a `.replace(...)` node escapes with a backslash, if it does. */
const escapedCharacterOf = (node: AnyNode): string | undefined => {
  if (node.type !== 'CallExpression') return undefined
  const callee = node['callee'] as AnyNode | undefined
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return undefined
  const property = callee['property'] as AnyNode | undefined
  if (!property || property.type !== 'Identifier') return undefined
  if (!REPLACE_METHODS.has(property['name'] as string)) return undefined

  const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
  const character = matchedCharacterOf(args[0])
  if (character === undefined) return undefined
  return isBackslashEscapeOf(args[1], character) ? character : undefined
}

/**
 * True when any EARLIER link of this call chain already escaped the backslash.
 *
 * Walks left through `callee.object` for the whole chain — the third link's
 * safety is established by the first, so a one-level check would report the
 * `\)` link of the correct three-step PDF literal-string escape.
 *
 * Exported for direct unit testing.
 */
export const chainEscapesBackslashFirst = (node: AnyNode): boolean => {
  const callee = node['callee'] as AnyNode | undefined
  const object = callee?.['object'] as AnyNode | undefined
  if (!object || object.type !== 'CallExpression') return false
  if (escapedCharacterOf(object) === '\\') return true
  return chainEscapesBackslashFirst(object)
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow single-character backslash escaping that leaves the backslash itself unescaped; require a canonical escaper.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/pre-launch-security-checklist.md',
    },
    schema: [],
    messages: {
      partialEscape:
        "Escapes `{{character}}` with a backslash but never escapes the backslash itself, so this escaping is incomplete (CodeQL `js/incomplete-sanitization`). A value already containing `\\` survives this replace and re-enters the output as a LIVE escape — `a\\{{character}}b` becomes `a\\\\{{character}}b`, which the target grammar reads as an escaped backslash followed by an unescaped `{{character}}`. So the input that looks already-escaped is the one that breaks. Two correct forms: call the canonical escaper for this grammar — `escapeLikeMetacharacters` (`@/domain/kernel/sql/sql-formatting`, and emit the matching `ESCAPE` clause), `escapeMarkdownTableCell` (`@/domain/kernel/markdown/markdown-escaping`), or `escapeRegExp` (`@/domain/kernel/sanitize/escape-regexp`) — or escape `\\` FIRST in this same chain (`.replace(/\\\\/g, '\\\\\\\\')` before the rest, as `escapeForTemplateLiteral` in `scripts/build/generate-embedded-config-types.ts` does). A hand-rolled per-call-site escape is how 14 `js/incomplete-multi-character-sanitization` and 5 `js/bad-tag-filter` alerts were previously earned.",
    },
  },

  create(context) {
    const filename = context.filename.replaceAll('\\', '/')
    if (ESCAPER_MODULES.some((module) => filename.endsWith(module))) return {}

    return {
      CallExpression(node) {
        const candidate = node as unknown as AnyNode
        const character = escapedCharacterOf(candidate)
        if (character === undefined) return
        // Escaping the backslash IS the missing step, never the defect.
        if (character === '\\') return
        if (chainEscapesBackslashFirst(candidate)) return

        context.report({ node, messageId: 'partialEscape', data: { character } })
      },
    }
  },
}

export default rule
