/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * ONE definition of "how long is this file", shared by every reader.
 *
 * ## Why it is shared
 *
 * Two readers with two definitions, one counting RAW lines and the other CODE
 * lines against a ceiling of the same number, would disagree on every heavily
 * commented file: two different measurements wearing one number.
 *
 * ## What it counts
 *
 * Exactly what ESLint's `max-lines` counts under `skipBlankLines` and
 * `skipComments`, which is the rule this count agrees with. A line is code
 * unless it is blank, a line comment, inside a block comment, or a
 * continuation line of one. Deliberately lexical rather than a parse: it runs
 * over the whole tree per gate invocation, and the ceilings are a budget
 * rather than a proof.
 *
 * The one known imprecision, stated because it is a difference from ESLint and
 * not a bug to fix: a line whose CODE trails a block-comment close is skipped,
 * since the scan resumes at the next line. No file in either tree has that
 * shape, and adding a tokenizer to catch it would trade a real cost for a
 * hypothetical one.
 */

/** Code lines only — the basis `max-lines` uses (`skipBlankLines`, `skipComments`). */
export const countCodeLines = (text: string): number => {
  let count = 0
  let inBlock = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    if (inBlock) {
      if (line.includes('*/')) inBlock = false
      continue
    }
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) inBlock = true
      continue
    }
    if (line.startsWith('//') || line.startsWith('*')) continue
    count += 1
  }
  return count
}

/**
 * PHYSICAL lines — what `wc -l` prints and what a reader scrolls past, and the
 * ONE measure of a file-size ceiling (`.claude/rules/layout.md` rule 12).
 *
 * Why physical rather than {@link countCodeLines}: the code-line count is what
 * ESLint's `max-lines` reads, which is not the measure a reviewer uses. A
 * thousand-line file whose six hundred comment lines `max-lines` skips is still
 * a thousand lines to read, review and merge — and in this repository, where the
 * comments are long by policy, the code-line count hides most of the problem.
 * Physical lines also cannot be gamed by turning code into commentary.
 *
 * `countCodeLines` stays, because two rules read it on purpose: the
 * `barrel-over-60` cap (a barrel's licence header and doc comment are not what
 * the cap is about) and ESLint's `max-lines`, which with the SAME numbers is a
 * strictly weaker editor-time preview — code lines never exceed physical ones,
 * so `max-lines` can never fail a file the ceiling gate passes.
 *
 * A trailing newline does not open a line: `'a\nb\n'` is two lines, like `wc -l`
 * on a file whose last line is terminated, and `'a\nb'` is two lines too.
 */
export const countPhysicalLines = (text: string): number => {
  if (text === '') return 0
  const breaks = text.split('\n').length - 1
  return text.endsWith('\n') ? breaks : breaks + 1
}
