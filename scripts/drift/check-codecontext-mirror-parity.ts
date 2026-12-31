#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CodeContext Mirror Parity — the `CodeContext` shape is hand-maintained in
 * THREE places, and this check holds them in agreement.
 *
 * THE THREE MIRRORS
 * -----------------
 *   1. `src/domain/models/config-types/code-context.ts` — the declaration
 *      `src/index.ts` re-exports, which is the config-type surface the
 *      `tsconfig.json` `sovrium` path alias points at and the file the emitter
 *      (#3) reads. A re-export is not a mirror, which is why the count is three
 *      and not four.
 *   2. `CODE_CONTEXT_PRELUDE` in `src/infrastructure/automations/typescript-validator/`
 *      — **the boot gate**. Source text fed to tsc as a virtual lib when
 *      type-checking every operator `execute()` body: the text asset
 *      `code-context-prelude.d.ts.txt` that `layer.ts` imports `with { type: 'text' }`,
 *      or the inline template literal in `layer.ts` while the asset is absent
 *      (`scripts/lib/drift/code-context-prelude.ts` resolves which).
 *   3. `scripts/build/build-types.ts` → the `lines.push(…)` block inside
 *      `extractTypes()` — the EMITTER for the published declaration.
 *
 * The duplication is structural rather than sloppy: #2 must be a string because
 * it is handed to tsc as source text, and #3 is the one hand-written exception
 * in an emitter that otherwise derives everything through the Compiler API.
 *
 * WHO READS THE EMITTED COPY
 * -------------------------------------
 * #3's output is what EVERY TypeScript config author gets:
 * `scripts/build/generate-embedded-config-types.ts` wraps it as
 * `declare module 'sovrium'` and the binary writes it out via `sovrium types`.
 *
 * WHY THE FAILURE MODE IS ASYMMETRIC AND NASTY
 * --------------------------------------------
 * If #2 keeps a property #1 dropped, an operator body reading it **passes
 * startup validation** and then throws `TypeError: Cannot read properties of
 * undefined` at request time — i.e. the drift silently disables the very
 * guarantee the boot gate exists to provide (misconfiguration must surface at
 * boot, never on a hit). `APP-AUTOMATION-ACTION-CODE-TS-004` does NOT catch it:
 * it asserts that a MISSING property is rejected, never that an EXTRA one is.
 *
 * The reverse direction is milder but still wrong: a property present in #1/#3
 * and absent from #2 is autocompleted in the author's editor and then rejected
 * at boot with `Property 'x' does not exist on type 'CodeContext'`.
 *
 * WHY THE MIRRORS ARE READ AS TEXT
 * --------------------------------
 * A type has no runtime representation, and two of the three copies are not
 * types at all (one is a template string, one is a list of string literals), so
 * the assertion has to recover property names from source. The parsing is
 * narrow and SELF-CHECKING: each mirror must yield at least
 * `MIN_PROPERTIES` names, so a regex that silently stops matching collapses to
 * a set the guard REJECTS rather than a green empty-vs-empty comparison.
 *
 * SCOPE: property NAMES at the top level of the interface, both ways, across
 * all three. Not types, not JSDoc. Type drift within a shared name is a
 * narrower risk covered by the validator's own tests.
 *
 * This check is READ-ONLY on `layer.ts` and its prelude asset.
 *
 * Skip flag: `--skip-codecontext-parity`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { PRELUDE_ASSET, readPrelude, VALIDATOR_SOURCE } from '../lib/drift/code-context-prelude'
import { floorViolationMessage } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

/** Fewest top-level properties a correctly-parsed mirror can have. Real count is 5. */
const MIN_PROPERTIES = 4

const resolveProjectRoot = (): string => process.env['CWD_OVERRIDE'] ?? process.cwd()

interface Mirror {
  readonly label: string
  readonly path: string
  /** Recover the `interface CodeContext { … }` body text from the file's source. */
  readonly extractBody: (source: string) => string | null
  /**
   * Read the mirror's source when it is not simply `path`. Mirror 2 uses it: the
   * prelude is either a text asset beside `layer.ts` or inline in it, and
   * `readPrelude` resolves which (failing on an asset `layer.ts` does not import).
   */
  readonly readSource?: (root: string) =>
    | { readonly ok: true; readonly source: string; readonly path: string }
    | {
        readonly ok: false
        readonly reason: string
      }
}

// ---------------------------------------------------------------------------
// Body extraction (one strategy per mirror — they are three different media)
// ---------------------------------------------------------------------------

/**
 * Slice the balanced `{ … }` body that follows `marker` in `source`.
 * Brace-counting rather than a regex, because `CodeContext` nests object types
 * (`actions`, `log`, `run`) and a lazy `[^}]*}` would stop at the first inner
 * brace.
 */
const sliceBalancedBody = (source: string, marker: string): string | null => {
  const markerIndex = source.indexOf(marker)
  if (markerIndex === -1) return null
  const open = source.indexOf('{', markerIndex)
  if (open === -1) return null

  // Imperative brace scanner: a fold carrying (depth, index) reads far worse
  // than the loop, and `eslint/scripts.config.ts` does not load
  // eslint-plugin-functional, so `let` is permitted here.
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, i)
    }
  }
  return null
}

/**
 * Mirror 1 & 2: the interface body sits verbatim in the source (2 inside its
 * text asset, or inside the inline template literal before the asset existed).
 */
const extractInterfaceBody = (source: string): string | null =>
  sliceBalancedBody(source, 'interface CodeContext')

/**
 * Mirror 3: the interface is EMITTED, one `lines.push(…)` per source line.
 * Recover the emitted text by pulling the string-literal argument out of every
 * `lines.push` between the opening and closing markers, then re-running the
 * ordinary interface extractor over the reconstruction.
 *
 * The scan is over the whole slice rather than line-by-line, and accepts BOTH
 * quote styles, because the emitter wraps long lines across several source
 * lines and switches to double quotes when the payload contains an apostrophe.
 * A line-oriented single-quote-only scan silently DROPS those pushes — and the
 * ones it drops include `'  } & Record<…>'`, which closes the `actions` object,
 * so the reconstruction comes back unbalanced and the extractor returns null.
 * (Measured: that was this function's first shape, and it failed exactly so.)
 */
const extractEmittedInterfaceBody = (source: string): string | null => {
  const startMarker = "lines.push('export interface CodeContext {')"
  const start = source.indexOf(startMarker)
  if (start === -1) return null
  const end = source.indexOf("lines.push('}')", start)
  if (end === -1) return null

  const slice = source.slice(start, end)
  const pushed = [
    ...slice.matchAll(
      /lines\.push\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)\s*,?\s*\)/g
    ),
  ].map((m) =>
    (m[1] ?? m[2] ?? m[3] ?? '')
      .replaceAll("\\'", "'")
      .replaceAll('\\"', '"')
      // A TEMPLATE push interpolates a type the emitter expands at build time
      // (`} & ${expandExport('CodeContextActions')}`). Its expansion is not
      // available here and is not what this check compares — only top-level
      // property names are. Substituting a token keeps the braces BALANCED,
      // which is the property the reconstruction depends on: drop the line
      // instead and the `actions` object never closes, the whole slice comes
      // back unbalanced, and the extractor returns null for the entire mirror.
      .replace(/\$\{[^}]*\}/g, 'unknown')
  )

  if (pushed.length === 0) return null

  // Drop the emitted `export interface CodeContext {` opener and re-wrap, so the
  // shared balanced-brace extractor can do the rest.
  const body = pushed.slice(1).join('\n')
  return extractInterfaceBody(`interface CodeContext {\n${body}\n}`)
}

const MIRRORS: readonly Mirror[] = [
  {
    // `extractInterfaceBody` anchors on the FIRST literal `interface CodeContext`
    // in the file. The JSDoc above the declaration must therefore never contain that
    // exact phrase, or the slice starts in the comment. It does not today; preserve
    // that when editing it.
    label: 'config-types/code-context.ts (re-exported by the `sovrium` alias target)',
    path: join('src', 'domain', 'models', 'config-types', 'code-context.ts'),
    extractBody: extractInterfaceBody,
  },
  {
    label: 'typescript-validator CODE_CONTEXT_PRELUDE (BOOT GATE)',
    path: PRELUDE_ASSET,
    extractBody: extractInterfaceBody,
    readSource: (root) => {
      const reading = readPrelude(root)
      return reading.ok
        ? { ok: true, source: reading.text, path: reading.origin }
        : { ok: false, reason: reading.reason }
    },
  },
  {
    label: 'scripts/build/build-types.ts lines.push block (declaration emitter)',
    path: join('scripts', 'build', 'build-types.ts'),
    extractBody: extractEmittedInterfaceBody,
  },
]

// ---------------------------------------------------------------------------
// Property-name extraction
// ---------------------------------------------------------------------------

/** Strip block and line comments so a `readonly x:` inside JSDoc is never counted. */
const stripComments = (text: string): string =>
  text.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/\/\/[^\n]*/g, '')

/**
 * Top-level `readonly <name>:` members of an interface body.
 *
 * Depth-tracked: `actions`, `log` and `run` nest object types whose own members
 * are also spelled `readonly …`, and counting those would make the three
 * mirrors disagree for a reason that is not drift.
 */
export const topLevelPropertyNames = (body: string): ReadonlySet<string> => {
  const source = stripComments(body)
  const names = new Set<string>()
  let depth = 0
  let cursor = 0

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '{' || ch === '(') {
      if (depth === 0) {
        const segment = source.slice(cursor, i)
        const match = segment.match(/readonly\s+([A-Za-z_$][\w$]*)\s*\??\s*:\s*$/)
        if (match !== null) names.add(match[1]!)
      }
      depth += 1
    } else if (ch === '}' || ch === ')') {
      depth -= 1
      cursor = i + 1
    } else if ((ch === ';' || ch === '\n') && depth === 0) {
      const segment = source.slice(cursor, i)
      const match = segment.match(/readonly\s+([A-Za-z_$][\w$]*)\s*\??\s*:/)
      if (match !== null) names.add(match[1]!)
      cursor = i + 1
    }
  }
  return names
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface MirrorReading {
  readonly label: string
  readonly names: ReadonlySet<string>
}

export interface ParityAudit {
  readonly violations: readonly string[]
}

/**
 * Pure predicate over already-read mirrors. Exported so the unit test can feed
 * DIVERGING inputs — a parity check that has never seen a divergence has proven
 * nothing about what it does when it meets one.
 */
export const auditMirrorParity = (readings: readonly MirrorReading[]): ParityAudit => {
  const violations: string[] = []

  // ── Anti-vacuity: a broken parser must FAIL, not compare empty to empty ──
  for (const { label, names } of readings) {
    // Reported rather than thrown: this check collects every violation and
    // renders them together, and aborting on the first would hide the rest.
    // The SENTENCE still comes from the kit, which is the half a copy gets
    // wrong — see `floorViolationMessage`.
    const belowFloor = floorViolationMessage({
      check: 'codecontext-mirror-parity',
      name: `propert${names.size === 1 ? 'y' : 'ies'} parsed from ${label}`,
      actual: names.size,
      min: MIN_PROPERTIES,
      why: 'The extractor broke: a mirror that parses as almost-empty compares clean against every other almost-empty one.',
    })
    if (belowFloor !== null) violations.push(belowFloor)
  }
  if (violations.length > 0) return { violations }

  // ── Two-way parity, every pair ──────────────────────────────────────────
  const union = new Set(readings.flatMap((r) => [...r.names]))
  for (const name of [...union].toSorted()) {
    const present = readings.filter((r) => r.names.has(name))
    if (present.length === readings.length) continue
    const missing = readings.filter((r) => !r.names.has(name))
    violations.push(
      `'${name}' is present in [${present.map((r) => r.label).join(', ')}] ` +
        `but ABSENT from [${missing.map((r) => r.label).join(', ')}]`
    )
  }

  return { violations }
}

export const runCodeContextMirrorParity = (): DriftOutcome => {
  const root = resolveProjectRoot()

  const readings: MirrorReading[] = []
  const readErrors: string[] = []

  for (const mirror of MIRRORS) {
    const read = mirror.readSource?.(root) ?? {
      ok: true as const,
      source: readFileSync(join(root, mirror.path), 'utf8'),
      path: mirror.path,
    }
    if (!read.ok) {
      readErrors.push(`could not read ${mirror.label}: ${read.reason}`)
      continue
    }
    const body = mirror.extractBody(read.source)
    if (body === null) {
      readErrors.push(
        `could not locate the CodeContext body in ${read.path} (${mirror.label}) — ` +
          'the mirror moved or was renamed; update the extractor in ' +
          'scripts/drift/check-codecontext-mirror-parity.ts'
      )
      continue
    }
    readings.push({ label: mirror.label, names: topLevelPropertyNames(body) })
  }

  const violations =
    readErrors.length > 0 ? readErrors : [...auditMirrorParity(readings).violations]

  if (violations.length === 0) {
    return { ok: true, report: '' }
  }

  const report = [
    'CodeContext Mirror Parity — the three hand-maintained CodeContext copies disagree.',
    '',
    ...violations.map((v) => `  ${v}`),
    '',
    'All three must be edited together:',
    ...MIRRORS.map((m) => `  - ${m.path}  (${m.label})`),
    `    (the prelude falls back to the inline binding in ${VALIDATOR_SOURCE} while the asset is absent)`,
    '',
    'The boot gate (CODE_CONTEXT_PRELUDE) is the dangerous one: if it keeps a',
    'property the others dropped, an operator body reading that property PASSES startup',
    'validation and throws TypeError at request time — the drift disables the very',
    'guarantee the startup gate exists to provide.',
  ].join('\n')

  return { ok: false, report }
}

if (import.meta.main) {
  const outcome = runCodeContextMirrorParity()
  if (outcome.ok) {
    console.log('CodeContext Mirror Parity — all three copies agree')
    process.exit(0)
  }
  printStderr(outcome.report)
  process.exit(1)
}
