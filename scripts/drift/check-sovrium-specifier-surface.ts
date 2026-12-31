/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium Specifier Surface Drift — every `from 'sovrium'` import in a config tree
 * must be TYPE-ONLY and must name something the shipped declaration actually exports.
 *
 * WHY THIS EXISTS
 * ---------------
 * The CLI spec fixtures author their configs against the bare `sovrium` specifier,
 * as an operator's `app.ts` does. Outside this repo that specifier resolves to the
 * `sovrium.d.ts` written by `sovrium types`; INSIDE this repo it resolves through the
 * `paths` alias in tsconfig.json to `src/index.ts`. Those are two different files, so
 * nothing in the type system makes the in-repo surface agree with the shipped one.
 *
 * The emitter extracts from `src/index.ts` too, but `src/index.ts` is the internal entry point: besides
 * the config types it exports four runtime VALUES (`start`, `build`,
 * `prebuildSearchIndex`, `createAdmin`) and four incidental types. So the in-repo
 * surface is still WIDER than the shipped one, in the one direction that matters most:
 * a value import. `import { start } from 'sovrium'` would typecheck here and then die
 * at boot with `Cannot find package` — precisely the `defineConfig` trap that retiring
 * the npm package existed to kill.
 *
 * This check closes that gap from the consumer side. `check-config-types-declaration.ts`
 * asserts the shipped payload contains no value declarations; this asserts nobody
 * IMPORTS one, or imports a name that payload does not carry.
 *
 * WHY A SCRIPT AND NOT AN ESLINT RULE
 * -----------------------------------
 * `no-restricted-imports` with `allowTypeImports` expresses half of this in one line.
 * It cannot run on the config trees it was written for: `eslint/base.config.ts` keeps
 * config corpora out of the rule set, and the one tree left (`specs/cli/fixtures/`)
 * is two files, which a ten-line script holds as well as a rule would.
 *
 * WHAT IT READS
 * -------------
 * `CONFIG_TYPES_DECLARATION` — the COMMITTED generated module, exactly as
 * `check-config-types-declaration.ts` does. Never `tmp/config-types.d.ts` and never the
 * emitter, so this runs on a clean checkout with no build step.
 *
 * ANTI-VACUITY
 * ------------
 * Two floors, because the honest failure of a text-walking check is to walk nothing
 * and pass. If zero exported names parse out of the declaration, or zero `sovrium`
 * imports are found across the scanned tree, the check FAILS rather than reporting clean —
 * "inspected everything and found nothing" and "inspected nothing" produce identical
 * empty violation lists and mean opposite things.
 *
 * Contract: `runSovriumSpecifierSurfaceDrift()` for the orchestrator,
 * `auditSovriumSpecifierSurface()` as the pure predicate (unit-tested against
 * violating inputs in the sibling `.test.ts`).
 *
 * Skip flag: `--skip-sovrium-surface`.
 */

import { readFileSync } from 'node:fs'
import { Glob } from 'bun'
import { CONFIG_TYPES_DECLARATION } from '@/infrastructure/assets/embedded-config-types.generated'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloors } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

/** Config trees that author against the bare `sovrium` specifier. */
const SCANNED_GLOBS = ['specs/cli/fixtures/**/*.ts'] as const

/**
 * Minimum exported names a usable declaration must yield. The real surface is 18; a
 * parse that returns fewer than this means the extraction regex stopped matching the
 * emitter's output format, at which point every "name not exported" verdict below is
 * noise rather than signal.
 */
const MIN_EXPORTED_NAMES = 10

/**
 * Minimum `from 'sovrium'` imports the scan must find. There are exactly 2, both in the
 * `design-system-app` config fixture (`app.ts` and `config/design.ts`) — so the floor sits AT the measurement: either file losing its import,
 * or the glob ceasing to match, fails the gate rather than shrinking it silently.
 * Raise it when a fixture gains a typed config.
 */
const MIN_IMPORT_SITES = 2

/** `export type X =`, `export interface X`, `export declare const X` — name capture. */
const EXPORTED_NAME_RE =
  /^\s*export\s+(?:declare\s+)?(?:type|interface|const|function|class)\s+([A-Za-z_$][\w$]*)/gm

/**
 * An import statement whose specifier is exactly `sovrium`. Captures the `type`
 * keyword (group 1, absent for a value import) and the clause (group 2).
 *
 * Two properties are load-bearing:
 *
 * 1. **Anchored to line start (`m` flag + `^[ \t]*`).** Unanchored, the lazy clause
 *    happily starts at the word "import" inside a prose comment and runs to the real
 *    `from 'sovrium'` several lines below, reporting a type import as a value import. A real import statement begins its line; the
 *    word inside `// Type-only import (no value import…)` does not, and neither does
 *    a JSDoc line, which begins with `*`.
 * 2. **The clause excludes quotes.** That is what stops a match spanning from an
 *    earlier `import … from 'bun'` across to this specifier: the intervening quotes
 *    terminate the class. It still permits newlines, so a multi-line `{ A, B }` clause
 *    matches.
 *
 * Both quote styles are accepted even though Prettier enforces single — a check that
 * only sees formatted code misses the commit that has not been formatted yet.
 */
const SOVRIUM_IMPORT_RE = /^[ \t]*import\s+(type\s+)?([^;'"]*?)\s*from\s*['"]sovrium['"]/gm

export interface SurfaceViolation {
  readonly file: string
  readonly line: number
  readonly detail: string
}

export interface SurfaceAudit {
  readonly violations: readonly SurfaceViolation[]
  readonly exportedNames: readonly string[]
  readonly importSites: number
}

/** Names the shipped `declare module 'sovrium'` block exports. */
export const parseExportedNames = (declaration: string): readonly string[] => {
  const names = new Set<string>()
  for (const match of declaration.matchAll(EXPORTED_NAME_RE)) {
    const name = match[1]
    if (name !== undefined) names.add(name)
  }
  return [...names].sort()
}

/**
 * Pure predicate. Takes already-read file contents so the unit test can feed it
 * violating inputs without touching disk.
 */
export const auditSovriumSpecifierSurface = (
  files: ReadonlyArray<{ readonly path: string; readonly source: string }>,
  declaration: string
): SurfaceAudit => {
  const exportedNames = parseExportedNames(declaration)
  const known = new Set(exportedNames)
  const violations: SurfaceViolation[] = []
  let importSites = 0

  for (const { path, source } of files) {
    for (const match of source.matchAll(SOVRIUM_IMPORT_RE)) {
      importSites += 1
      const line = source.slice(0, match.index).split('\n').length
      const isTypeOnly = match[1] !== undefined
      const clause = (match[2] ?? '').trim()

      if (!isTypeOnly) {
        violations.push({
          file: path,
          line,
          detail:
            `value import \`import ${clause} from 'sovrium'\` — the binary leaves ` +
            'bare-package specifiers unresolved, so this type-checks and then fails at ' +
            'boot. Use `import type`, which is erased before the binary ever looks.',
        })
        continue
      }

      // `{ A, B as C }` -> the imported names are the left-hand halves.
      const braced = clause.match(/\{([^}]*)\}/)
      if (braced === null) continue // `import type X from 'sovrium'` — no default export to hit
      for (const raw of (braced[1] ?? '').split(',')) {
        const name = raw
          .trim()
          .split(/\s+as\s+/)[0]
          ?.trim()
        if (name === undefined || name === '') continue
        if (!known.has(name)) {
          violations.push({
            file: path,
            line,
            detail:
              `imports '${name}', which the shipped declaration does not export — ` +
              'this resolves in-repo through the tsconfig `sovrium` alias and fails ' +
              'with TS2305 for anyone using a real sovrium.d.ts.',
          })
        }
      }
    }
  }

  return { violations, exportedNames, importSites }
}

export const runSovriumSpecifierSurfaceDrift = (): DriftOutcome => {
  const files: { path: string; source: string }[] = []
  for (const pattern of SCANNED_GLOBS) {
    for (const path of new Glob(pattern).scanSync({ cwd: process.cwd(), onlyFiles: true })) {
      files.push({ path, source: readFileSync(path, 'utf8') })
    }
  }

  const { violations, exportedNames, importSites } = auditSovriumSpecifierSurface(
    files,
    CONFIG_TYPES_DECLARATION
  )

  // ── Anti-vacuity floors ──────────────────────────────────────────────────
  assertFloors([
    {
      check: 'check-sovrium-specifier-surface',
      name: 'exported name(s) parsed from the shipped declaration',
      actual: exportedNames.length,
      min: MIN_EXPORTED_NAMES,
      why: "The emitter's output format changed and this check is now inspecting nothing.",
    },
    {
      check: 'check-sovrium-specifier-surface',
      name: `\`from 'sovrium'\` import(s) across ${files.length} file(s)`,
      actual: importSites,
      min: MIN_IMPORT_SITES,
      why: 'The scan globs stopped matching.',
    },
  ])

  if (violations.length === 0) {
    return { ok: true, report: '' }
  }

  const report = [
    'Sovrium Specifier Surface Drift — a config imports something the binary does not ship.',
    '',
    ...violations.map((v) => `  ${v.file}:${v.line} — ${v.detail}`),
    '',
    `Shipped surface (${exportedNames.length} names): ${exportedNames.join(', ')}`,
    '',
    'To ADD a name to the shipped surface: export it from src/index.ts AND add it to',
    'TYPE_EXPORTS in scripts/build/build-types.ts, then regenerate:',
    '  bun run scripts/build/build-types.ts && bun run scripts/build/generate-embedded-config-types.ts',
    '',
    'A VALUE can never be added. The binary does not resolve bare-package specifiers.',
  ].join('\n')

  return { ok: false, report }
}

if (import.meta.main) {
  try {
    const outcome = runSovriumSpecifierSurfaceDrift()
    if (outcome.ok) {
      console.log("Sovrium Specifier Surface Drift — every `from 'sovrium'` import is shippable")
      process.exit(0)
    }
    printStderr(outcome.report)
    process.exit(1)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-sovrium-specifier-surface failed: ${message}`)
    process.exit(2)
  }
}
