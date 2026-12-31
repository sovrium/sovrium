/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  REPORT_CEILING,
  formatMessageReport,
  formatProblemReport,
  problemCountLine,
} from './app-config-report-service'
import type { ReportFiles } from './app-config-report-service'
import type { DecodeFinding } from '@/domain/kernel/config-parsing/decode-findings'

const missingKey = (path: string): DecodeFinding => ({
  kind: 'decoder-message',
  path,
  lines: ['Missing key', `  at ${path}`],
})

const FILES: ReportFiles = {
  root: 'app.yaml',
  refSources: new Map([['pages[0]', '/project/pages/home.yaml']]),
  label: (sourcePath) => sourcePath.replace('/project/', ''),
}

describe('problemCountLine', () => {
  test('speaks in the singular for one problem and the plural otherwise', () => {
    expect(problemCountLine(1)).toBe('1 problem')
    expect(problemCountLine(3)).toBe('3 problems')
  })
})

describe('formatProblemReport', () => {
  test('heads the list with the count and groups problems under their file, root first', () => {
    const report = formatProblemReport(
      [missingKey('pages[0].name'), missingKey('tables[0].name')],
      FILES
    )
    expect(report).toEqual([
      '2 problems',
      '',
      'app.yaml',
      '  Missing key',
      '    at tables[0].name',
      '',
      'pages/home.yaml',
      '  Missing key',
      '    at pages[0].name',
    ])
  })

  test('lists bare problems when the config came from no file', () => {
    const report = formatProblemReport([missingKey('name')], {
      root: undefined,
      refSources: new Map(),
      label: (path) => path,
    })
    expect(report).toEqual(['1 problem', '', '  Missing key', '    at name'])
  })

  test('prints the first problems up to the ceiling and counts the rest', () => {
    const findings = Array.from({ length: REPORT_CEILING + 3 }, (_, index) =>
      missingKey(`tables[${index}].name`)
    )
    const report = formatProblemReport(findings, FILES)
    expect(report[0]).toBe(`${REPORT_CEILING + 3} problems`)
    expect(report.at(-1)).toBe('and 3 more problems')
    expect(report.join('\n')).toContain(`tables[${REPORT_CEILING - 1}]`)
    expect(report.join('\n')).not.toContain(`tables[${REPORT_CEILING}]`)
  })
})

describe('formatMessageReport', () => {
  test('counts unlocated messages and indents each under the count', () => {
    expect(formatMessageReport(['First rule broken', 'Second rule broken'])).toEqual([
      '2 problems',
      '',
      '  First rule broken',
      '  Second rule broken',
    ])
  })

  test('says one more problem in the singular', () => {
    const messages = Array.from({ length: REPORT_CEILING + 1 }, (_, index) => `rule ${index}`)
    expect(formatMessageReport(messages).at(-1)).toBe('and 1 more problem')
  })
})
