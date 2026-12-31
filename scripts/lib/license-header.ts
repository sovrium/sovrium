/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The copyright header every licensed source file carries, and the pure logic
 * that detects and adds it. Shared by `bun run license`
 * (`scripts/dev/add-license-headers.ts`, which walks the tree) and the
 * `PostToolUse` hook `scripts/hooks/add-license-header.ts` (which stamps one
 * file the moment an agent writes it), so the two can never disagree on the
 * header's bytes, the files it applies to, or the generated files it skips.
 */

// Copyright span starts at the project's first year and extends to the current
// year. A release run picks up the current year automatically, so headers stay
// accurate without a manual edit. EXISTING_HEADER_PATTERN matches any prior
// single year or range, so a stale span is rewritten in place.
const COPYRIGHT_START_YEAR = 2025
const currentYear = new Date().getFullYear()
const COPYRIGHT_SPAN =
  currentYear > COPYRIGHT_START_YEAR
    ? `${COPYRIGHT_START_YEAR}-${currentYear}`
    : `${COPYRIGHT_START_YEAR}`

export const LICENSE_HEADER = `/**
 * Copyright (c) ${COPYRIGHT_SPAN} ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

`

// Matches any prior copyright header so we can replace it in-place rather than prepending a duplicate.
// Single year (e.g. "2025") or a range (e.g. "2025-2026") is accepted. So is a header with no
// blank line after it: read as missing, it would gain a second header on top of the first.
const EXISTING_HEADER_PATTERN =
  /^\/\*\*\n \* Copyright \(c\) \d{4}(?:-\d{4})? ESSENTIAL SERVICES\n \*\n \* This source code is licensed under the Business Source License 1\.1\n \* found in the LICENSE\.md file in the root directory of this source tree\.\n \*\/\n\n?/

const SHEBANG_PATTERN = /^#!\/usr\/bin\/env bun\n/

// Some GENERATED files emit a `@ts-nocheck` / `eslint-disable` preamble BEFORE
// their copyright block (e.g. generate-css-assets.ts). Such a file already
// carries the generator's header, just not at byte 0 of the body. This pattern
// matches one or more leading `// @ts-nocheck` / `/* eslint-disable ... */`
// lines so the detector can look PAST them for the copyright block and report
// `current` (skip) instead of prepending a duplicate. Defense-in-depth behind
// EXCLUDE_PATTERNS — generated files should already be filtered out upstream.
const GENERATED_PREAMBLE_PATTERN = /^(?:(?:\/\/[^\n]*|\/\* eslint-disable[^\n]*\*\/)\n)+/
const COPYRIGHT_LINE_PATTERN = /^\/\*\*\n \* Copyright \(c\) \d{4}(?:-\d{4})? ESSENTIAL SERVICES\n/

// Glob patterns for files that should carry a license header. Each pattern is
// passed independently to fs.glob so we can mix tree-globs and exact paths.
// NOTE: never add 'vendor/**' - the upstream sources `bun run vendor:fetch` brings
// must keep its own upstream license headers, never the Sovrium BSL header.
export const INCLUDE_PATTERNS = [
  'src/**/*.{ts,tsx,js,jsx}',
  'scripts/**/*.{ts,tsx}',
  'specs/**/*.{ts,tsx}',
  'eslint/**/*.{ts,tsx}',
  'eslint.config.ts',
  // The desktop shell's front end — `desktop/src/**` plus its Vite config.
  //
  // The Rust sources under `desktop/src-tauri/src/` are deliberately NOT here
  // and carry a hand-written `//` header instead: Rust reads `/** … */` as an
  // OUTER DOC COMMENT attached to the item that follows it, so the block header
  // this script emits would document the first `use` statement rather than
  // license the file — and `rustdoc` would publish the licence text as that
  // item's documentation.
  'desktop/src/**/*.{ts,tsx}',
  'desktop/vite.config.ts',
]

// Generated files are OWNED by their generators, which already stamp their own
// copyright header. The license script must never touch them: re-stamping a
// generated file always drifts it from its generator's byte-exact output (which
// the Generated-Assets Drift gate enforces) and, worse, the CSS-assets file
// emits its `@ts-nocheck`/`eslint-disable` preamble BEFORE its copyright block —
// so the header detection below would not find the existing header and would
// PREPEND a duplicate, producing a double header that breaks drift + can shadow
// the `@ts-nocheck` pragma. Excluding them here is the structural fix; the
// preamble-tolerant detection in `inspectHeader` is a second line of defence.
// `src/admin/design/**` is the console's Claude Design reference: an export
// rewritten whole by `bun run design:console` plus a published prototype, never
// source, and `.github/workflows/ci.yml` runs this script at every release (through `cut-release.ts`), so
// without the line a prototype's `.js` would gain a header the next sync reverts.
export const EXCLUDE_PATTERNS = ['**/*.generated.ts', 'src/admin/design/**']

/**
 * True if `relPath` (repo-relative, POSIX separators) matches any EXCLUDE glob.
 * Generated files carry their generator's header and must be skipped entirely.
 */
export const isExcluded = (relPath: string): boolean =>
  EXCLUDE_PATTERNS.some((pattern) => new Bun.Glob(pattern).match(relPath))

/**
 * Splits content into (shebang, body) so the body can be inspected/rewritten
 * independently of an optional shebang line.
 */
export const splitShebang = (content: string): { shebang: string; body: string } => {
  const match = content.match(SHEBANG_PATTERN)
  if (!match) return { shebang: '', body: content }
  return { shebang: match[0], body: content.slice(match[0].length) }
}

/**
 * Returns the current state of the file's header so the writer can decide
 * whether to skip, replace, or prepend.
 */
export const inspectHeader = (
  content: string
): { state: 'current' | 'stale' | 'missing'; staleHeader?: string } => {
  const { body } = splitShebang(content.replace(/\r\n/g, '\n'))

  if (body.startsWith(LICENSE_HEADER)) return { state: 'current' }

  const stale = body.match(EXISTING_HEADER_PATTERN)
  if (stale) return { state: 'stale', staleHeader: stale[0] }

  // Defense-in-depth: a generated file may put a `@ts-nocheck`/`eslint-disable`
  // preamble ABOVE its copyright block. If a copyright header follows that
  // preamble, the file is already licensed — report `current` (never prepend a
  // duplicate, never rewrite a generated file). Primary protection is the
  // EXCLUDE_PATTERNS filter; this only fires for a file that slipped past it.
  const preamble = body.match(GENERATED_PREAMBLE_PATTERN)
  if (preamble && COPYRIGHT_LINE_PATTERN.test(body.slice(preamble[0].length))) {
    return { state: 'current' }
  }

  return { state: 'missing' }
}

/** True when the repository-relative `relPath` must carry the header. */
export const isLicensedPath = (relPath: string): boolean =>
  INCLUDE_PATTERNS.some((pattern) => new Bun.Glob(pattern).match(relPath)) && !isExcluded(relPath)

/**
 * `content` with the header added when it is MISSING; `undefined` when the
 * header is already there, current or stale. A stale year span is the release
 * run's to refresh, not a writer's.
 */
export const withLicenseHeader = (content: string): string | undefined => {
  if (inspectHeader(content).state !== 'missing') return undefined
  const { shebang, body } = splitShebang(content)
  return shebang + LICENSE_HEADER + body
}
