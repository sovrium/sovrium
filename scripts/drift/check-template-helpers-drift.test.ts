/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Template Helper Drift check.
 *
 * The two extractors are the fragile half of this check: they read the
 * `*_HELPERS` category constants and the `registerHelper(...)` call sites off
 * the real TypeScript AST, never from a regex, for the reason the file's own
 * docblock gives — a regex over `registerHelper\(` silently misses a renamed
 * receiver and reports green. The synthetic corpus below is sized well past
 * the check's own anti-vacuity floors (`MIN_HELPER_CONSTANTS`,
 * `MIN_DECLARED_HELPERS`, `MIN_REGISTERED_HELPERS`) specifically so the three
 * assertions (missing / undeclared / duplicate) actually run rather than
 * being short-circuited by the floor guard meant for a COLLAPSED extractor.
 *
 * `extractDeclaredHelpers` and `extractRegisteredHelpers` moved from a local
 * `ts.createSourceFile` call to the shared `parseModule` during this pass —
 * a pure kit swap here, since both real source files already parse
 * identically under the fixed (extension-derived) script kind and the
 * previous default.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  DECLARED_SOURCE,
  REGISTERED_SOURCE,
  extractDeclaredHelpers,
  extractRegisteredHelpers,
  runTemplateHelpersDrift,
} from './check-template-helpers-drift'

// =============================================================================
// The finding shape — extraction
// =============================================================================

describe('extractDeclaredHelpers', () => {
  test('reads every string literal in a `*_HELPERS` array, tagged with its constant', () => {
    const source = "export const TEXT_HELPERS = ['upper', 'lower'] as const\n"
    expect(extractDeclaredHelpers(source)).toEqual([
      { name: 'upper', constant: 'TEXT_HELPERS' },
      { name: 'lower', constant: 'TEXT_HELPERS' },
    ])
  })

  test('excludes the `ALL_HELPERS` aggregate by name', () => {
    // ALL_HELPERS is a spread of the category constants, not a declaration —
    // including it would double-count every helper and make "declared exactly
    // once" impossible to satisfy.
    const source = [
      "export const TEXT_HELPERS = ['upper'] as const",
      'export const ALL_HELPERS = [...TEXT_HELPERS] as const',
    ].join('\n')
    const declared = extractDeclaredHelpers(source)
    expect(declared.map((d) => d.constant)).toEqual(['TEXT_HELPERS'])
  })

  test('silently skips a non-literal element rather than under-reporting the whole array', () => {
    // Only string literals are resolvable statically. A computed element
    // (here, a spread) cannot be read, and the literal siblings around it must
    // still be found.
    const source = "export const TEXT_HELPERS = ['upper', ...OTHER, 'lower'] as const\n"
    expect(extractDeclaredHelpers(source).map((d) => d.name)).toEqual(['upper', 'lower'])
  })

  test('a constant not shaped like `*_HELPERS` is not a declaration', () => {
    const source = "export const HELPER_NAMES = ['upper'] as const\n"
    expect(extractDeclaredHelpers(source)).toEqual([])
  })
})

describe('extractRegisteredHelpers', () => {
  test('reads every `registerHelper` call regardless of receiver name', () => {
    // The receiver is deliberately NOT pinned to a particular identifier —
    // pinning it would turn a harmless rename into a silent green.
    const source = [
      'export function register(engine: Hbs): void {',
      "  engine.registerHelper('upper', (s) => s.toUpperCase())",
      "  hbs.registerHelper('lower', (s) => s.toLowerCase())",
      '}',
    ].join('\n')
    expect(extractRegisteredHelpers(source)).toEqual(['upper', 'lower'])
  })

  test('a call to a different method is not a registration', () => {
    const source = "hbs.registerPartial('upper', (s) => s)\n"
    expect(extractRegisteredHelpers(source)).toEqual([])
  })

  test('a non-literal first argument is silently skipped', () => {
    const source = [
      'hbs.registerHelper(computedName, () => {})',
      "hbs.registerHelper('lower', () => {})",
    ].join('\n')
    expect(extractRegisteredHelpers(source)).toEqual(['lower'])
  })
})

// =============================================================================
// A synthetic corpus, sized past the anti-vacuity floors — exercises the
// three census assertions (missing / undeclared / duplicate) without
// depending on the real 131-helper surface
// =============================================================================

const CATEGORIES = [
  'textHelper',
  'dateHelper',
  'numberHelper',
  'arrayHelper',
  'objectHelper',
  'miscHelper',
]

/** 11 names per category (66 total, comfortably past `MIN_DECLARED_HELPERS`). */
const namesFor = (category: string): readonly string[] =>
  Array.from({ length: 11 }, (_, i) => `${category}${i}`)

const buildDeclaredSource = (): string =>
  CATEGORIES.map((category, i) => {
    const constant = `${category.replace(/Helper$/, '').toUpperCase()}_HELPERS`
    const names = [...namesFor(category)]
    // Plant one duplicate: the first category's helper 0 also appears in the
    // second category's array, so exactly one name is declared twice.
    if (i === 1) names.push(`${CATEGORIES[0]}0`)
    return `export const ${constant} = [${names.map((n) => `'${n}'`).join(', ')}] as const`
  }).join('\n')

const buildRegisteredSource = (): string => {
  const lines = ['export function register(hbs: Hbs): void {']
  for (const category of CATEGORIES) {
    // Register only the first 10 of each category's 11 declared names — the
    // 11th (index 10) is the planted MISSING helper, one per category.
    for (const name of namesFor(category).slice(0, 10)) {
      lines.push(`  hbs.registerHelper('${name}', () => {})`)
    }
  }
  // Two registered names that appear in no category constant — planted
  // UNDECLARED helpers.
  lines.push("  hbs.registerHelper('phantomHelperA', () => {})")
  lines.push("  hbs.registerHelper('phantomHelperB', () => {})")
  lines.push('}')
  return lines.join('\n')
}

/** Writes the synthetic corpus at the exact paths the check reads, under a fresh temp root. */
const writeSyntheticCorpus = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-template-helpers-drift-'))
  const declaredPath = join(root, DECLARED_SOURCE)
  const registeredPath = join(root, REGISTERED_SOURCE)
  mkdirSync(join(declaredPath, '..'), { recursive: true })
  mkdirSync(join(registeredPath, '..'), { recursive: true })
  writeFileSync(declaredPath, buildDeclaredSource())
  writeFileSync(registeredPath, buildRegisteredSource())
  return root
}

describe('runTemplateHelpersDrift over a synthetic corpus', () => {
  test('reports exactly the planted missing, undeclared and duplicate helpers', async () => {
    const root = writeSyntheticCorpus()
    try {
      const outcome = await runTemplateHelpersDrift(root)
      expect(outcome.ok).toBe(false)
      // One missing helper per category (the 11th, never registered).
      expect(outcome.report).toContain(
        `Template Helper Drift: ${CATEGORIES.length} declared helper(s) the engine never registers`
      )
      expect(outcome.report).toContain(`${CATEGORIES[0]}10`)
      // Two registered names declared nowhere.
      expect(outcome.report).toContain(
        'Template Helper Drift: 2 registered helper(s) missing from the declared surface'
      )
      expect(outcome.report).toContain('phantomHelperA')
      expect(outcome.report).toContain('phantomHelperB')
      // One name declared in two categories.
      expect(outcome.report).toContain(
        'Template Helper Drift: 1 helper(s) declared in more than one constant'
      )
      expect(outcome.report).toContain(`${CATEGORIES[0]}0`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a corpus with none of the three defects is reported clean', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-template-helpers-drift-clean-'))
    try {
      const declaredPath = join(root, DECLARED_SOURCE)
      const registeredPath = join(root, REGISTERED_SOURCE)
      mkdirSync(join(declaredPath, '..'), { recursive: true })
      mkdirSync(join(registeredPath, '..'), { recursive: true })
      const declared = CATEGORIES.map((category) => {
        const constant = `${category.replace(/Helper$/, '').toUpperCase()}_HELPERS`
        return `export const ${constant} = [${namesFor(category)
          .map((n) => `'${n}'`)
          .join(', ')}] as const`
      }).join('\n')
      const registered = [
        'export function register(hbs: Hbs): void {',
        ...CATEGORIES.flatMap((category) =>
          namesFor(category).map((name) => `  hbs.registerHelper('${name}', () => {})`)
        ),
        '}',
      ].join('\n')
      writeFileSync(declaredPath, declared)
      writeFileSync(registeredPath, registered)

      const outcome = await runTemplateHelpersDrift(root)
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toContain('are registered, and all')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// =============================================================================
// The anti-vacuity floors — a collapsed extractor must not report clean
// =============================================================================

describe('the anti-vacuity floors', () => {
  test('a corpus far too small to be real is reported, never silently clean', async () => {
    // Below every one of MIN_HELPER_CONSTANTS / MIN_DECLARED_HELPERS /
    // MIN_REGISTERED_HELPERS — the shape a renamed constant or a restructured
    // file would produce. `ok: false` here is the check catching its OWN
    // breakage, not a census finding, which is why the report says "below the
    // floor" rather than naming a helper.
    const root = mkdtempSync(join(tmpdir(), 'sovrium-template-helpers-drift-tiny-'))
    try {
      const declaredPath = join(root, DECLARED_SOURCE)
      const registeredPath = join(root, REGISTERED_SOURCE)
      mkdirSync(join(declaredPath, '..'), { recursive: true })
      mkdirSync(join(registeredPath, '..'), { recursive: true })
      writeFileSync(declaredPath, "export const TEXT_HELPERS = ['upper'] as const\n")
      writeFileSync(registeredPath, "hbs.registerHelper('upper', () => {})\n")

      const outcome = await runTemplateHelpersDrift(root)
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('below the floor of')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// =============================================================================
// REGRESSION — the real repository
// =============================================================================

describe('runTemplateHelpersDrift against the real repository', () => {
  test('every declared helper is registered and every registered helper is declared once', async () => {
    const outcome = await runTemplateHelpersDrift()
    expect(outcome.ok).toBe(true)
  })
})
