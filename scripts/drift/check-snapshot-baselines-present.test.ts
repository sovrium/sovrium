/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BASELINE_SETS,
  baselineFileName,
  constStringArray,
  evaluatePresence,
  isGatedSpecSource,
  literalCallArgs,
  measurePresence,
  sharedLiteralNames,
  snapshotDirOf,
  type BaselineSet,
} from './check-snapshot-baselines-present'

const COMPONENT_SPEC = 'specs/design-system/component-types/baselines.spec.ts'
const COMPONENT_DIR = snapshotDirOf(COMPONENT_SPEC)
const COMPONENT_SOURCE = `
  requireSnapshotGate()
  await expectCategoryStructure(page, 'feedback')
  await expectCategoryPixels(page, 'feedback')
`
const componentSet = BASELINE_SETS.find((s) => s.spec === COMPONENT_SPEC) as BaselineSet

const componentFiles = (types: readonly string[]): Set<string> =>
  new Set(
    types.flatMap((type) =>
      [`feedback-${type}.aria.yml`, `feedback-${type}-light.png`, `feedback-${type}-dark.png`].map(
        (name) => `${COMPONENT_DIR}/${baselineFileName(name)}`
      )
    )
  )

const run = (paths: readonly string[], baselines: Set<string>) =>
  measurePresence({
    gatedSpecs: [{ path: COMPONENT_SPEC, source: COMPONENT_SOURCE }],
    baselines,
    ctx: { referencePagePaths: paths },
    sets: [componentSet],
  })

describe('baselineFileName / snapshotDirOf', () => {
  test('follow the snapshotPathTemplate for both kinds', () => {
    expect(baselineFileName('ui-kit.aria.yml')).toBe('ui-kit-chromium-linux.aria.yml')
    expect(baselineFileName('ui-kit-default-dark.png')).toBe(
      'ui-kit-default-dark-chromium-linux.png'
    )
    expect(snapshotDirOf('specs/theming/baselines.spec.ts')).toBe(
      'specs/theming/__snapshots__/baselines.spec.ts-snapshots'
    )
  })
})

describe('source readers', () => {
  test('constStringArray reads a literal list and refuses an absent one', () => {
    expect(constStringArray("const PAGES = ['a', 'b'] as const", 'PAGES')).toEqual(['a', 'b'])
    expect(() => constStringArray('const OTHER = []', 'PAGES')).toThrow()
  })

  test('literalCallArgs dedupes and refuses no call', () => {
    expect(literalCallArgs("f(page, 'x'); f(page, 'x'); f(page, 'y')", 'f')).toEqual(['x', 'y'])
    expect(() => literalCallArgs('nothing', 'f')).toThrow()
  })

  test('sharedLiteralNames reads name:, toHaveScreenshot and the dark/light pair', () => {
    const source = [
      "toMatchAriaSnapshot({ name: 'page.aria.yml' })",
      "toHaveScreenshot('hero.png')",
      "toHaveScreenshot(`kit-${dark ? 'dark' : 'light'}.png`)",
      "{ name: 'not-a-baseline' }",
    ].join('\n')
    expect([...sharedLiteralNames(source)].sort()).toEqual(
      ['hero.png', 'kit-dark.png', 'kit-light.png', 'page.aria.yml'].sort()
    )
  })

  test('isGatedSpecSource matches the call, not a mention in prose', () => {
    expect(isGatedSpecSource('  requireSnapshotGate()\n')).toBe(true)
    expect(isGatedSpecSource(' * calls `requireSnapshotGate()` in prose')).toBe(false)
  })
})

describe('measurePresence + evaluatePresence', () => {
  const paths = ['/component-types/feedback/progress', '/component-types/feedback/spinner']

  test('a complete set passes', () => {
    const result = run(paths, componentFiles(['progress', 'spinner']))
    expect(result.expected).toBe(6)
    expect(evaluatePresence(result).ok).toBe(true)
  })

  test('a deleted baseline file fails naming the type and the file', () => {
    const files = componentFiles(['progress', 'spinner'])
    files.delete(`${COMPONENT_DIR}/feedback-spinner-dark-chromium-linux.png`)
    const outcome = evaluatePresence(run(paths, files))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('feedback-spinner-dark-chromium-linux.png')
    expect(outcome.report).toContain('gh workflow run update-snapshots.yml')
    expect(outcome.report).toContain(`-f spec='${COMPONENT_SPEC}'`)
  })

  test('a new catalogue type with no baseline fails naming the new type', () => {
    const outcome = evaluatePresence(
      run([...paths, '/component-types/feedback/meter'], componentFiles(['progress', 'spinner']))
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('feedback-meter-chromium-linux.aria.yml')
    expect(outcome.report).toContain('feedback-meter-light-chromium-linux.png')
  })

  test('an enumerated set of another spec gaining a member is reported the same way', () => {
    const spec = 'specs/admin/console/baselines.spec.ts'
    const set = BASELINE_SETS.find((s) => s.spec === spec) as BaselineSet
    const source =
      "requireSnapshotGate()\nconst DESIGN_SYSTEM_PAGES = ['foundations', 'motion'] as const"
    const result = measurePresence({
      gatedSpecs: [{ path: spec, source }],
      baselines: new Set([
        `${snapshotDirOf(spec)}/design-system-foundations-chromium-linux.aria.yml`,
      ]),
      ctx: { referencePagePaths: [] },
      sets: [set],
    })
    expect(result.missing.map((m) => m.file)).toEqual([
      `${snapshotDirOf(spec)}/design-system-motion-chromium-linux.aria.yml`,
    ])
  })

  test('an unregistered gated spec fails', () => {
    const result = measurePresence({
      gatedSpecs: [{ path: 'specs/new/baselines.spec.ts', source: 'requireSnapshotGate()' }],
      baselines: new Set(),
      ctx: { referencePagePaths: [] },
      sets: [],
    })
    expect(result.unregistered).toEqual(['specs/new/baselines.spec.ts'])
    expect(evaluatePresence(result).ok).toBe(false)
  })

  test('a derivation that reads nothing fails instead of expecting zero files', () => {
    const result = run([], new Set())
    expect(result.broken.length).toBe(1)
    expect(evaluatePresence(result).ok).toBe(false)
  })
})
