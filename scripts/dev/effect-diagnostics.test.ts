/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { effectDiagnosticsVerdict } from './effect-diagnostics'

const run = (summary: string, checked = 'Checked 1200 files out of 1300 files.') =>
  `${checked}\n${summary}\n`

describe('effectDiagnosticsVerdict', () => {
  test('a clean run passes', () => {
    expect(effectDiagnosticsVerdict(run('0 errors, 0 warnings and 0 messages.'), 0)).toBeUndefined()
  })

  test('warnings and messages fail even though the CLI exits 0', () => {
    expect(effectDiagnosticsVerdict(run('0 errors, 2 warnings and 0 messages.'), 0)).toContain(
      'Every severity fails this gate'
    )
    expect(effectDiagnosticsVerdict(run('0 errors, 0 warnings and 1 message.'), 0)).toContain(
      '1 message(s)'
    )
  })

  test('a killed run says so, instead of blaming the configuration', () => {
    const verdict = effectDiagnosticsVerdict('', 137)
    expect(verdict).toContain('killed')
    expect(verdict).not.toContain('language-service')
  })

  test('a run that checked zero files fails', () => {
    expect(
      effectDiagnosticsVerdict(
        run('0 errors, 0 warnings and 0 messages.', 'Checked 0 files out of 1300 files.'),
        0
      )
    ).toContain('inspected 0 files')
  })

  test('output with no summary line fails', () => {
    expect(effectDiagnosticsVerdict('Checked 10 files out of 10 files.\n', 0)).toContain(
      'no `N errors, N warnings and N messages.` summary'
    )
  })

  test('a non-zero exit behind a clean summary fails', () => {
    expect(effectDiagnosticsVerdict(run('0 errors, 0 warnings and 0 messages.'), 3)).toContain(
      'exited 3'
    )
  })
})
