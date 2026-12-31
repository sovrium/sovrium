/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Failure-path coverage for Config Types Declaration Drift.
 *
 * The green case is asserted last and is the least interesting: a guard that has
 * only ever been shown passing has demonstrated nothing about what it does when
 * it meets the defect it exists to catch. Every case below feeds
 * `auditConfigTypesDeclaration` an input that MUST be rejected, including the
 * two that would otherwise sail through — an EMPTY declaration (no value
 * exports to find) and a narrow-`include` tsconfig (a perfectly valid JSON file
 * that silently drops `sovrium.d.ts` from the program).
 */

import { describe, expect, test } from 'bun:test'
import {
  CONFIG_TSCONFIG,
  CONFIG_TYPES_DECLARATION,
} from '@/infrastructure/assets/embedded-config-types.generated'
import {
  auditConfigTypesDeclaration,
  findUnresolvedSpecifiers,
  runConfigTypesDeclarationDrift,
} from './check-config-types-declaration'

/** A minimal declaration that satisfies every floor, so each test varies ONE thing. */
const validDeclaration = [
  "declare module 'sovrium' {",
  '  export type AppConfig = { name: string; description?: string }',
  '  export interface CodeContext { readonly inputData: Record<string, unknown> }',
  // Pad past the size floor without introducing any value declaration.
  `  // ${'x'.repeat(25_000)}`,
  '}',
].join('\n')

const validTsconfig = '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n'

const violations = (declaration: string, tsconfig = validTsconfig): readonly string[] =>
  auditConfigTypesDeclaration(declaration, tsconfig).violations

describe('auditConfigTypesDeclaration — the fixture itself is clean', () => {
  test('accepts a well-formed types-only declaration', () => {
    expect(violations(validDeclaration)).toEqual([])
  })
})

describe('auditConfigTypesDeclaration — rejects runtime VALUE declarations', () => {
  // This is the exact shape build-types.ts emitted before the retirement. It
  // type-checks clean (tsc exit 0) and then fails at boot (binary exit 1).
  test('rejects `export declare const` — the historical defineConfig shape', () => {
    const bad = validDeclaration.replace(
      "declare module 'sovrium' {",
      "declare module 'sovrium' {\n  export declare const helper: <T>(config: T) => T"
    )
    const found = violations(bad)
    expect(found.length).toBeGreaterThan(0)
    expect(found.join('\n')).toContain('runtime VALUE declaration')
  })

  test.each([
    ['export const', '  export const helper = 1'],
    ['export function', '  export function helper() {}'],
    ['export let', '  export let helper = 1'],
    ['export var', '  export var helper = 1'],
    ['export class', '  export class Helper {}'],
    ['bare declare const', '  declare const helper: number'],
    ['bare declare function', '  declare function helper(): void'],
  ])('rejects %s', (_label, line) => {
    const bad = validDeclaration.replace(
      "declare module 'sovrium' {",
      `declare module 'sovrium' {\n${line}`
    )
    expect(violations(bad).join('\n')).toContain('runtime VALUE declaration')
  })

  test("rejects any mention of 'defineConfig', even as a type", () => {
    const bad = validDeclaration.replace(
      "declare module 'sovrium' {",
      "declare module 'sovrium' {\n  export type defineConfig = never"
    )
    expect(violations(bad).join('\n')).toContain('defineConfig')
  })
})

describe('auditConfigTypesDeclaration — anti-vacuity floors', () => {
  // Without this floor the check would go green on the ONE output that silently
  // destroys type safety: an empty declaration has no value exports either, and
  // makes tsc exit 0 on literally any config.
  test('rejects an empty declaration', () => {
    const found = violations('')
    expect(found.length).toBeGreaterThan(0)
    expect(found.join('\n')).toContain('below the')
  })

  test('rejects a stub that is well-formed but far too small', () => {
    const found = violations("declare module 'sovrium' {\n  export type AppConfig = any\n}")
    expect(found.join('\n')).toContain('Type extraction produced a stub')
  })

  test('rejects a declaration that is not scoped to the bare `sovrium` specifier', () => {
    const bad = validDeclaration.replace("declare module 'sovrium' {", 'export {}\n{')
    expect(violations(bad).join('\n')).toContain("declare module 'sovrium'")
  })

  test.each(['AppConfig', 'CodeContext'])('rejects a declaration missing %s', (identifier) => {
    const bad = validDeclaration.replaceAll(identifier, 'Renamed')
    expect(violations(bad).join('\n')).toContain(`missing the '${identifier}' type`)
  })
})

describe('auditConfigTypesDeclaration — the tsconfig half', () => {
  // A narrow `include` is valid JSON and a valid tsconfig; it just drops
  // sovrium.d.ts from the default glob, after which every config fails TS2307
  // (or silently resolves a stale node_modules/sovrium). Nothing but this
  // predicate catches it.
  test.each(['include', 'files'])('rejects a tsconfig that sets %s', (key) => {
    const bad = `{\n  "compilerOptions": { "strict": true },\n  "${key}": ["app.ts"]\n}\n`
    expect(violations(validDeclaration, bad).join('\n')).toContain(`tsconfig sets "${key}"`)
  })

  test('rejects a tsconfig with no compilerOptions', () => {
    expect(violations(validDeclaration, '{}\n').join('\n')).toContain('no "compilerOptions"')
  })
})

/** The valid fixture with one extra line inside the module block. */
const withLine = (line: string): string =>
  validDeclaration.replace("declare module 'sovrium' {", `declare module 'sovrium' {\n  ${line}`)

describe('auditConfigTypesDeclaration — self-containment', () => {
  // Under skipLibCheck this shape resolves to nothing, so every property typed
  // with it would silently become `any`.
  test('rejects an import type through the @/ path alias', () => {
    const found = violations(
      withLine('export type Action = { output: import("@/domain/models/app").DocumentOutput }')
    )
    expect(found.join('\n')).toContain('cannot resolve')
    expect(found.join('\n')).toContain('import("@/domain/models/app")')
  })

  test('rejects a relative import type — nothing sits beside sovrium.d.ts', () => {
    const found = violations(
      withLine(
        'export type F = import("./domain/models/app/forms/visible-when").VisibleWhenCondition'
      )
    )
    expect(found.join('\n')).toContain('cannot resolve')
  })

  test('rejects an import clause inside the module', () => {
    expect(violations(withLine("import type { Schema } from 'effect'")).join('\n')).toContain(
      'cannot resolve'
    )
  })
})

describe('runConfigTypesDeclarationDrift — the committed payload', () => {
  test('the shipped payload passes', () => {
    const outcome = runConfigTypesDeclarationDrift()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })

  // Pins that the check is reading the REAL artifact, not a fixture: if these
  // stop holding, the assertion above has quietly become vacuous.
  test('the shipped payload is a real, non-trivial ambient declaration', () => {
    expect(CONFIG_TYPES_DECLARATION.length).toBeGreaterThan(100_000)
    expect(CONFIG_TYPES_DECLARATION).toContain("declare module 'sovrium'")
    expect(CONFIG_TYPES_DECLARATION).toContain('AppConfig')
    expect(CONFIG_TYPES_DECLARATION).toContain('CodeContext')
  })

  test('the shipped payload names no module outside itself', () => {
    expect(findUnresolvedSpecifiers(CONFIG_TYPES_DECLARATION)).toEqual([])
  })

  test('the shipped tsconfig sets no include/files', () => {
    expect(CONFIG_TSCONFIG).toContain('"compilerOptions"')
    expect(CONFIG_TSCONFIG).not.toContain('"include"')
    expect(CONFIG_TSCONFIG).not.toContain('"files"')
  })
})
