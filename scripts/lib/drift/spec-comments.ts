/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The comment prose of a TypeScript file, as line-bounded spans.
 *
 * ## Why a spec's comments are documentation, and why nothing was reading them
 *
 * A `specs/**` file carries two kinds of writing about the tree. Its `Source:`
 * header is a machine-readable pointer, owned by
 * `check-spec-source-header-drift.ts` with its own baseline. Everything else —
 * the GIVEN/WHEN/THEN commentary, the paragraph explaining why an assertion is
 * shaped the way it is, the note saying where the real defect lives — is prose,
 * and it names source paths constantly.
 *
 * Spec comments name hundreds of `src/…` and `scripts/…` paths. `Path Reference
 * Drift` reads markdown and cannot see one of them; the `Source:` gate reads
 * its own header field only.
 *
 * ## Why spans rather than lines
 *
 * Two callers need this, and only one of them can work with whole lines:
 *
 *   - the **gate** extracts references and needs a line number;
 *   - the **rewriter** must change a moved path inside a comment while leaving
 *     the code on the same line alone. `expect(x).toBe('src/a')  // see src/a`
 *     has a path on each side of the `//`, and only one of them is prose.
 *
 * So the unit is a span: a line, and the half-open column range the comment text
 * occupies on it. A block comment yields one span per line it covers.
 *
 * ## String awareness, and its stated limit
 *
 * `'http://example.com'` contains `//`. A scanner that did not track quotes
 * would call the rest of that line a comment. So single, double and template
 * quotes are tracked, with backslash escapes honoured.
 *
 * The limit, stated rather than hidden: a `${…}` interpolation inside a template
 * literal is treated as ordinary template text, and a regex literal containing
 * `//` is treated as code that opens a comment. Neither shape appears in
 * `specs/**` today, and both fail SAFE for the rewriter — a missed span means a
 * path is left for a human, never that a string is rewritten.
 */

/** One line's worth of comment text, as a half-open column range. */
export interface CommentSpan {
  /** 1-based, matching every other line number in the drift kit. */
  readonly line: number
  /** 0-based column where the comment TEXT starts (after `//` or `/*`). */
  readonly start: number
  /** 0-based column one past the last character of the comment text. */
  readonly end: number
}

const isEscaped = (line: string, index: number): boolean => {
  let backslashes = 0
  for (let at = index - 1; at >= 0 && line[at] === '\\'; at -= 1) backslashes += 1
  return backslashes % 2 === 1
}

/**
 * Every comment span in a TypeScript source, in document order.
 *
 * Pure and line-oriented: the scanner carries exactly two pieces of state across
 * lines — whether a block comment is open, and nothing else. A template literal
 * that spans lines is deliberately NOT carried across, because an unterminated
 * quote on one line is far more likely to be a scanner limitation than a real
 * multi-line string containing a `//`, and resetting per line keeps a single
 * odd line from swallowing the rest of the file.
 */
export const commentSpans = (source: string): readonly CommentSpan[] => {
  const spans: CommentSpan[] = []
  let inBlock = false

  source.split('\n').forEach((raw, index) => {
    const line = index + 1
    let at = 0

    if (inBlock) {
      const close = raw.indexOf('*/')
      if (close === -1) {
        spans.push({ line, start: 0, end: raw.length })
        return
      }
      spans.push({ line, start: 0, end: close })
      at = close + 2
      inBlock = false
    }

    let quote: string | undefined

    while (at < raw.length) {
      const character = raw[at] as string

      if (quote !== undefined) {
        if (character === quote && !isEscaped(raw, at)) quote = undefined
        at += 1
        continue
      }

      if (character === "'" || character === '"' || character === '`') {
        quote = character
        at += 1
        continue
      }

      if (character === '/' && raw[at + 1] === '/') {
        spans.push({ line, start: at + 2, end: raw.length })
        return
      }

      if (character === '/' && raw[at + 1] === '*') {
        const close = raw.indexOf('*/', at + 2)
        if (close === -1) {
          spans.push({ line, start: at + 2, end: raw.length })
          inBlock = true
          return
        }
        spans.push({ line, start: at + 2, end: close })
        at = close + 2
        continue
      }

      at += 1
    }
  })

  return spans
}

/** The text of each span, paired with its line. Convenience for a reader. */
export const commentText = (
  source: string
): readonly { readonly line: number; readonly text: string }[] => {
  const lines = source.split('\n')
  return commentSpans(source).map((span) => ({
    line: span.line,
    text: (lines[span.line - 1] ?? '').slice(span.start, span.end),
  }))
}

/**
 * Rewrite only the comment text of a source, leaving every line's code intact.
 *
 * `skipLines` is how a caller keeps a field that another gate owns out of the
 * edit — in practice the `Source:` header, whose lines belong to
 * `check-spec-source-header-drift.ts`.
 *
 * Spans on one line are applied right-to-left so an earlier span's length change
 * cannot move a later span's columns.
 */
export const rewriteComments = (
  source: string,
  transform: (text: string) => string,
  skipLines: ReadonlySet<number> = new Set()
): string => {
  const lines = source.split('\n')
  const byLine = new Map<number, CommentSpan[]>()
  for (const span of commentSpans(source)) {
    if (skipLines.has(span.line)) continue
    byLine.set(span.line, [...(byLine.get(span.line) ?? []), span])
  }

  for (const [line, spans] of byLine) {
    let text = lines[line - 1] ?? ''
    for (const span of [...spans].sort((a, b) => b.start - a.start)) {
      const replaced = transform(text.slice(span.start, span.end))
      text = `${text.slice(0, span.start)}${replaced}${text.slice(span.end)}`
    }
    lines[line - 1] = text
  }

  return lines.join('\n')
}
