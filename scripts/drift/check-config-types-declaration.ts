#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Config Types Declaration Drift — the embedded `declare module 'sovrium'`
 * payload must declare TYPES ONLY, never a runtime value.
 *
 * WHY THIS IS A GATE AND NOT A CONVENTION
 * ---------------------------------------
 * The alternative shape was built and measured. A declaration exporting BOTH
 * `AppConfig` and a `defineConfig` helper gives **tsc exit 0 and binary exit
 * 1**: `import type` is erased at transpile time so the binary never resolves
 * the specifier, while a VALUE import survives transpile and dies with
 * `Cannot find package` — even with the package installed beside `app.ts`,
 * because the binary leaves bare-package specifiers unresolved.
 *
 * So the failure this guard prevents is not "an extra export". It is a config
 * that type-checks, ships, and only then refuses to boot — strictly worse than
 * a plain failure, because it defers the error past the point where the author
 * is looking. Keeping values out makes a value import unreachable BY
 * CONSTRUCTION: it fails type-check for the ordinary reason that no such export
 * exists, in the editor, before anything runs.
 *
 * WHAT IT READS
 * -------------
 * The `CONFIG_TYPES_DECLARATION` string exported by
 * `src/infrastructure/assets/embedded-config-types.generated.ts` — i.e. the
 * bytes `sovrium types` actually writes, not the emitter that produced them.
 * Reading the shipped artifact rather than its generator is deliberate: a
 * generator that stops running, or runs against a stale input, is precisely the
 * drift worth catching.
 *
 * It imports that module rather than parsing the file, because the file itself
 * legitimately contains `export const CONFIG_TYPES_DECLARATION` — a
 * naive grep over the FILE would flag the guard's own container. The predicates
 * must run over the declaration's CONTENT, which only the import gives exactly.
 *
 * FLOORS (anti-vacuity)
 * ---------------------
 * "No value exports" is satisfied perfectly by an EMPTY declaration, which
 * would also make `tsc` exit 0 on any config at all. So the size floor and the
 * required-identifier list below are not decoration: without them this check
 * would go green on the one output that silently destroys type safety.
 *
 * Contract: `runConfigTypesDeclarationDrift()` for the orchestrator,
 * `auditConfigTypesDeclaration()` as the pure predicate (unit-tested against
 * violating inputs in the sibling `.test.ts`).
 *
 * Skip flag: `--skip-config-types-drift`.
 */

import {
  CONFIG_TSCONFIG,
  CONFIG_TYPES_DECLARATION,
} from '@/infrastructure/assets/embedded-config-types.generated'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { floorViolationMessage } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

const REGENERATE_COMMAND = [
  'bun run scripts/build/build-types.ts',
  'bun run scripts/build/generate-embedded-config-types.ts',
].join(' && ')

/**
 * Minimum plausible size of the declaration, in characters. The real payload is
 * ~185 000; anything under this floor means type extraction produced a stub,
 * which would type-check vacuously.
 */
const MIN_DECLARATION_CHARS = 20_000

/** Identifiers a usable declaration must expose. `CLI-PACKAGING-TYPES-001` pins both. */
const REQUIRED_IDENTIFIERS = ['AppConfig', 'CodeContext'] as const

/**
 * Value-declaration shapes, each paired with the reason it is fatal.
 * `export declare const` covers an ambient value; the bare `export const` form
 * covers a declaration emitted as plain TS rather than as ambient; the
 * unexported `declare` forms cover a value introduced into module scope without
 * being exported (still a runtime symbol the binary cannot provide).
 */
const VALUE_DECLARATION_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] =
  [
    {
      label: 'export declare const/function/var/let/class',
      pattern: /export\s+declare\s+(const|function|var|let|class)\b/,
    },
    {
      label: 'export const/function/var/let/class',
      pattern: /export\s+(const|function|var|let|class)\b/,
    },
    {
      label: 'declare const/function/var/let/class',
      pattern: /\bdeclare\s+(const|function|var|let|class)\b/,
    },
  ]

/**
 * Every module specifier left in the declaration that an author's directory
 * cannot resolve: an import type, an import/re-export clause, or any quoted `@/`
 * path alias. The ambient `declare module 'sovrium'` itself is not a specifier.
 */
export const findUnresolvedSpecifiers = (declaration: string): readonly string[] => [
  ...new Set(
    [
      ...declaration.matchAll(/import\(\s*["'][^"']*["']\s*\)/g),
      ...declaration.matchAll(/^\s*(?:import|export)\b[^\n]*\bfrom\s*["'][^"']*["']/gm),
      ...declaration.matchAll(/["']@\/[^"']*["']/g),
    ].map((match) => match[0].trim())
  ),
]

export interface DeclarationAudit {
  readonly violations: readonly string[]
}

/**
 * Pure predicate over the declaration text. Exported so the unit test can feed
 * it a VIOLATING input — a guard whose failure path is never exercised is not a
 * guard, it is a comment.
 */
export const auditConfigTypesDeclaration = (
  declaration: string,
  tsconfig: string
): DeclarationAudit => {
  const violations: string[] = []

  // ── Anti-vacuity floors ────────────────────────────────────────────────
  // Reported rather than thrown: the remaining checks below still have
  // something useful to say about a stub, and aborting here would hide them.
  const belowFloor = floorViolationMessage({
    check: 'config-types-declaration',
    name: 'character(s) of emitted declaration',
    actual: declaration.length,
    min: MIN_DECLARATION_CHARS,
    why: 'Type extraction produced a stub, and a stub type-checks vacuously — every config in the repository would validate against it.',
  })
  if (belowFloor !== null) violations.push(belowFloor)
  if (!declaration.includes(`declare module 'sovrium'`)) {
    violations.push(
      `declaration does not open \`declare module 'sovrium'\` — the bare specifier is unresolvable`
    )
  }
  for (const identifier of REQUIRED_IDENTIFIERS) {
    if (!declaration.includes(identifier)) {
      violations.push(`declaration is missing the '${identifier}' type`)
    }
  }

  // ── The load-bearing property: TYPES ONLY ──────────────────────────────
  for (const { label, pattern } of VALUE_DECLARATION_PATTERNS) {
    if (pattern.test(declaration)) {
      violations.push(
        `declaration contains a runtime VALUE declaration (${label}) — this type-checks ` +
          'clean and then fails at boot with `Cannot find package`'
      )
    }
  }
  if (declaration.includes('defineConfig')) {
    violations.push(
      "declaration mentions 'defineConfig' — the retired value helper must not reappear"
    )
  }

  // ── Self-containment ───────────────────────────────────────────────────
  // `sovrium.d.ts` lands in a directory with no package and no `@/` alias, and
  // the shipped tsconfig sets `skipLibCheck: true` — so a reference to a module
  // outside the declaration resolves to nothing and degrades to `any` with no
  // diagnostic. 0.33.0 shipped `import("@/domain/models/app").FileRef` this way.
  // Same predicate as `findUnresolvedSpecifiers` in the emitter; duplicated so
  // the build and this check stay independent of each other.
  const unresolved = findUnresolvedSpecifiers(declaration)
  if (unresolved.length > 0) {
    violations.push(
      `declaration names ${unresolved.length} module specifier(s) an author cannot resolve ` +
        `(${unresolved.slice(0, 5).join(', ')}) — each degrades to \`any\` under skipLibCheck`
    )
  }

  // ── The tsconfig half of the contract ──────────────────────────────────
  // Without a tsconfig whose DEFAULT glob pulls sovrium.d.ts into the program,
  // tsc cannot resolve 'sovrium' at all and every config fails with TS2307.
  // A narrow `include`/`files` is the specific way that breaks, so it is the
  // specific thing asserted. CLI-PACKAGING-TYPES-004 pins the dependency.
  for (const forbidden of ['"include"', '"files"']) {
    if (tsconfig.includes(forbidden)) {
      violations.push(
        `tsconfig sets ${forbidden} — that drops sovrium.d.ts from the default glob, ` +
          "so 'sovrium' resolves to nothing (TS2307) or to a stale node_modules copy"
      )
    }
  }
  if (!tsconfig.includes('"compilerOptions"')) {
    violations.push('tsconfig has no "compilerOptions" — it is not a usable tsconfig.json')
  }

  return { violations }
}

export const runConfigTypesDeclarationDrift = (): DriftOutcome => {
  const { violations } = auditConfigTypesDeclaration(CONFIG_TYPES_DECLARATION, CONFIG_TSCONFIG)

  if (violations.length === 0) {
    return { ok: true, report: '' }
  }

  const report = [
    'Config Types Declaration Drift — the embedded `sovrium types` payload is invalid.',
    '',
    ...violations.map((v) => `  ${v}`),
    '',
    'Source of truth: scripts/build/build-types.ts (the emitter).',
    'Regenerate the embedded payload with:',
    `  ${REGENERATE_COMMAND}`,
    '',
    'If a VALUE export was added deliberately: it cannot ship. The binary leaves',
    "bare-package specifiers unresolved, so `import { x } from 'sovrium'` type-checks",
    'and then dies at boot. Express the helper as a TYPE, or drop it.',
  ].join('\n')

  return { ok: false, report }
}

if (import.meta.main) {
  const outcome = runConfigTypesDeclarationDrift()
  if (outcome.ok) {
    console.log('Config Types Declaration Drift — embedded payload is types-only')
    process.exit(0)
  }
  printStderr(outcome.report)
  process.exit(1)
}
