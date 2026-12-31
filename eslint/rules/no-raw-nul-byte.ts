/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-raw-nul-byte`
 *
 * Bans a raw NUL byte (U+0000) in the SOURCE TEXT of a linted file.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A NUL byte in a text file is invisible and contagious. Five tracked sources
 * in this repository carried one before the tree was swept, and the damage was
 * not the byte itself — it was what the byte did to every tool that reads the
 * file afterwards:
 *
 *   - `rg` (and `grep`) classify a file containing a NUL as BINARY and stop
 *     printing matches for it. A 10,500-line source became invisible to every
 *     subsequent search, so a grep over the repository returned a confidently
 *     WRONG answer rather than an error. That is the worst failure shape a
 *     search tool has: silent, total, and indistinguishable from "no matches".
 *   - Most editors and most diff views render it as nothing at all, so review
 *     cannot catch it and `git diff` shows a line that looks identical to the
 *     one beside it.
 *   - It survives copy-paste, so one contaminated file seeds the next.
 *
 * Nothing else in the toolchain reports it. `tsc` accepts a NUL inside a string
 * literal, Prettier round-trips it, and the drift gates read the same bytes
 * through the same search tools that go quiet. The lint pass is the only place
 * that reads every source file as TEXT and has somewhere to put a finding.
 *
 * WHAT IT MATCHES
 * ---------------
 * The raw byte anywhere in a file that PARSES — inside a string literal, inside
 * a line or block comment, inside prose in a doc comment. It does NOT match the
 * two-character ESCAPE sequence for NUL, which is ordinary source text that
 * produces a NUL at runtime and is a legitimate thing to write. The distinction
 * is the whole point: the escape is readable and reviewable, the raw byte is
 * neither.
 *
 * SCOPE BOUNDARY: a NUL in CODE position — outside any string or comment — is
 * not valid TypeScript, so the parser rejects the file and no rule runs on it.
 * That case surfaces as a FATAL parse error instead, which is still a loud lint
 * failure, just a different message; the byte cannot slip through either way.
 * `no-raw-nul-byte.test.ts` asserts that split rather than assuming it. What
 * this rule uniquely adds is the parseable cases — strings and comments — which
 * is where all five real occurrences in this repository lived, and which
 * nothing else reports.
 *
 * WHY THERE IS NO EXEMPTION LIST
 * ------------------------------
 * There is no legitimate reason for a raw NUL in a linted source file, so an
 * allow-list would only ever launder a defect. The rule's own test builds the
 * byte at runtime, so even its fixtures need no suppression.
 *
 * WHY NOT `no-control-regex` OR A DRIFT CHECK
 * -------------------------------------------
 * `no-control-regex` governs control characters inside REGULAR EXPRESSIONS, not
 * the file's bytes, and it would miss all five real cases. A drift check would
 * work, but it would have to re-walk the tree that ESLint has already read and
 * parsed; this costs one `indexOf` per file on text the linter is holding
 * anyway.
 */

import type { Rule } from 'eslint'

/**
 * The raw NUL byte, built numerically ON PURPOSE.
 *
 * Writing it as a backslash escape has twice produced a RAW NUL on disk when
 * the edit passed through a tool that interpreted the escape — the exact defect
 * this rule exists to catch, reintroduced by the rule that catches it.
 * `String.fromCharCode` cannot be mis-transcribed that way.
 */
const NUL = String.fromCharCode(0)

/**
 * The offset of the first raw NUL in `text`, or -1 when there is none.
 *
 * Exported for direct unit testing: a test that could only reach this through
 * `linter.verify` would have to build a NUL-bearing fixture to assert the
 * NEGATIVE cases too, and the negative cases are the ones worth isolating.
 */
export const findFirstNulOffset = (text: string): number => text.indexOf(NUL)

/** How many raw NUL bytes `text` holds. */
export const countNulBytes = (text: string): number => {
  let count = 0
  let index = text.indexOf(NUL)
  while (index !== -1) {
    count += 1
    index = text.indexOf(NUL, index + 1)
  }
  return count
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow a raw NUL byte (U+0000) in source text; it makes ripgrep treat the file as binary and silently skip every later match.',
      recommended: true,
    },
    schema: [],
    messages: {
      rawNulByte:
        'Contains {{count}} raw NUL byte(s) (U+0000), the first at line {{line}} column {{column}}. A NUL makes `rg` and `grep` classify this file as BINARY and stop reporting matches in it, so every later search over the repository returns a confidently wrong answer instead of an error — and the byte is invisible in editors and diffs, so review cannot catch it. Delete it. If a NUL is genuinely needed at runtime, write the escape sequence (which this rule permits) or `String.fromCharCode(0)`, never the raw byte.',
    },
  },

  create(context) {
    return {
      Program(node) {
        const text = context.sourceCode.getText()
        const offset = findFirstNulOffset(text)
        if (offset === -1) return

        const loc = context.sourceCode.getLocFromIndex(offset)
        context.report({
          node,
          loc: { start: loc, end: loc },
          messageId: 'rawNulByte',
          data: {
            count: String(countNulBytes(text)),
            line: String(loc.line),
            column: String(loc.column + 1),
          },
        })
      },
    }
  },
}

export default rule
