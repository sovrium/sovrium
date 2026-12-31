/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FIGMA_PLUGIN_PROJECTS,
  cleanFileCount,
  evaluateFigmaPluginDrift,
  type ProgramRun,
} from './check-figma-plugin-drift'

const clean = (project: string, files = 20): ProgramRun => ({
  project,
  exitCode: 0,
  output: `✓ No type errors in ${files} files [50.00ms]`,
})

const GREEN = {
  manifestPresent: true,
  runs: FIGMA_PLUGIN_PROJECTS.map((project) => clean(project)),
  pin: '1.142.0',
  fixtureVersions: ['1.142.0'],
}

describe('cleanFileCount', () => {
  test("reads bun check's clean summary, thousands separators included", () => {
    expect(cleanFileCount('✓ No type errors in 9,632 files [8.27s]')).toBe(9632)
    expect(cleanFileCount('x.ts(1,1): error TS2322: nope\nFound 1 error in 1 file')).toBeUndefined()
  })
})

describe('evaluateFigmaPluginDrift', () => {
  test('passes when every program is clean and the pin has a fixture', () => {
    expect(evaluateFigmaPluginDrift(GREEN).ok).toBe(true)
  })

  test('fails on a program with a type error, naming it and carrying the output', () => {
    const outcome = evaluateFigmaPluginDrift({
      ...GREEN,
      runs: [
        clean('figma-plugin/tsconfig.json'),
        {
          project: 'figma-plugin/tsconfig.ui.json',
          exitCode: 1,
          output: "src/ui.ts(3,1): error TS2304: Cannot find name 'figma'.",
        },
      ],
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('figma-plugin/tsconfig.ui.json does not type-check (exit 1)')
    expect(outcome.report).toContain('TS2304')
  })

  test('fails on exit 0 with no summary, and on a program that checked almost nothing', () => {
    expect(
      evaluateFigmaPluginDrift({
        ...GREEN,
        runs: [{ project: 'figma-plugin/tsconfig.json', exitCode: 0, output: '' }],
      }).ok
    ).toBe(false)
    const vacuous = evaluateFigmaPluginDrift({
      ...GREEN,
      runs: [clean('figma-plugin/tsconfig.json', 2)],
    })
    expect(vacuous.ok).toBe(false)
    expect(vacuous.report).toContain('below the floor')
  })

  test('fails on a typings pin with no fixture folder', () => {
    const outcome = evaluateFigmaPluginDrift({ ...GREEN, pin: '1.143.0' })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('pins only 1.142.0')
    expect(evaluateFigmaPluginDrift({ ...GREEN, pin: undefined }).ok).toBe(false)
  })

  test('fails closed when the plugin manifest is gone', () => {
    expect(evaluateFigmaPluginDrift({ ...GREEN, manifestPresent: false, runs: [] }).ok).toBe(false)
  })
})
