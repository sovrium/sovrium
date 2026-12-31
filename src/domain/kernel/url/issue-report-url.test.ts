/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REDACTED_REPORT_VALUE } from '@/domain/kernel/sanitize/issue-report-redaction'
import {
  DROPDOWN_MIRROR,
  ENVIRONMENT_BLOCK_HEADING,
  ISSUE_FORM_DROPDOWN_OPTIONS,
  ISSUE_FORM_FIELD_IDS,
  MAX_ISSUE_REPORT_URL_LENGTH,
  REPORTED_FRAME_COUNT,
  SECURITY_ADVISORY_URL,
  TRUNCATION_MARKER,
  buildIssueReportUrl,
  computeErrorSignature,
  formatIssueTitle,
  hasStackFrames,
  reportedStackFrames,
} from './issue-report-url'

const BRIEF = ['acceptance-criteria', 'affected-paths', 'verification', 'out-of-scope', 'related']
const CHECKBOXES = ['validated', 'ai-drafted']

const paramsOf = (url: string): URLSearchParams => new URL(url).searchParams

describe('ISSUE_FORM_FIELD_IDS', () => {
  test('lists the bug form fields in form order', () => {
    expect([...ISSUE_FORM_FIELD_IDS['bug.yml']] as string[]).toEqual([
      'version',
      'last-good-version',
      'install-channel',
      'database',
      'os',
      'domain',
      'bug-kind',
      'repro-config',
      'steps',
      'expected',
      'actual',
      'logs',
      'frequency',
      'workaround',
      ...BRIEF,
      ...CHECKBOXES,
    ])
  })

  test('lists each feature and task form, every one ending with the brief and checkboxes', () => {
    expect([...ISSUE_FORM_FIELD_IDS['feature-config-option.yml']] as string[]).toEqual([
      'domain',
      'problem',
      'schema-node',
      'sketch',
      'defaults',
      'audience',
      'docs-impact',
      ...BRIEF,
      ...CHECKBOXES,
    ])
    expect([...ISSUE_FORM_FIELD_IDS['feature-engine-primitive.yml']] as string[]).toEqual([
      'domain',
      'problem',
      'why-not-composable',
      'runtime-surface',
      'security-impact',
      'performance-impact',
      ...BRIEF,
      ...CHECKBOXES,
    ])
    expect([...ISSUE_FORM_FIELD_IDS['feature-recipe.yml']] as string[]).toEqual([
      'domain',
      'use-case',
      'primitives',
      'gap',
      'delivery',
      ...BRIEF,
      ...CHECKBOXES,
    ])
    expect([...ISSUE_FORM_FIELD_IDS['task.yml']] as string[]).toEqual([
      'domain',
      'goal',
      'scope',
      'definition-of-done',
      ...BRIEF,
      ...CHECKBOXES,
    ])
  })

  test('has no duplicate id within a form', () => {
    Object.values(ISSUE_FORM_FIELD_IDS).forEach((ids) => {
      expect(new Set(ids).size).toBe(ids.length)
    })
  })
})

describe('SECURITY_ADVISORY_URL', () => {
  test('points at the private advisory form', () => {
    expect(SECURITY_ADVISORY_URL).toBe('https://github.com/sovrium/sovrium/security/advisories/new')
  })
})

describe('buildIssueReportUrl', () => {
  test('targets the form with its title and fields, in form order', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 'validate: TypeError [sig:0a1b2c3d]',
      fields: { logs: 'boom', version: '0.40.0', os: 'macOS 15' },
    })
    expect(url.startsWith('https://github.com/sovrium/sovrium/issues/new?template=bug.yml&')).toBe(
      true
    )
    expect([...paramsOf(url).keys()]).toEqual(['template', 'title', 'version', 'os', 'logs'])
    expect(paramsOf(url).get('title')).toBe('validate: TypeError [sig:0a1b2c3d]')
    expect(paramsOf(url).get('version')).toBe('0.40.0')
  })

  test('percent-encodes values so they decode back intact', () => {
    const steps = '1. run `sovrium start` & wait\n2. open /a?b=c#d +x'
    const url = buildIssueReportUrl({ form: 'bug.yml', title: 'T & U', fields: { steps } })
    expect(url).not.toContain(' ')
    expect(url).not.toContain('\n')
    expect(paramsOf(url).get('steps')).toBe(steps)
    expect(paramsOf(url).get('title')).toBe('T & U')
  })

  test('omits empty fields', () => {
    const url = buildIssueReportUrl({ form: 'task.yml', title: 't', fields: { goal: '' } })
    expect(paramsOf(url).has('goal')).toBe(false)
  })

  test('rejects an id the form does not declare, at compile time and at run time', () => {
    const url = buildIssueReportUrl({
      form: 'task.yml',
      title: 't',
      // @ts-expect-error `logs` belongs to the bug form, not the task form
      fields: { logs: 'x', goal: 'g' },
    })
    expect(paramsOf(url).has('logs')).toBe(false)
    expect(paramsOf(url).get('goal')).toBe('g')
  })

  test('redacts every value, the title included', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 'start failed for ops@example.com',
      fields: { logs: 'DATABASE_URL=postgres://app:hunter2@db.internal:5432/app' },
    })
    expect(url).not.toContain('hunter2')
    expect(url).not.toContain('ops%40example.com')
    expect(paramsOf(url).get('logs')).toBe(`DATABASE_URL=${REDACTED_REPORT_VALUE}`)
  })

  test('never exceeds the length budget, truncating logs first', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 'crash',
      fields: { logs: 'x'.repeat(20_000), steps: 'short steps' },
    })
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_REPORT_URL_LENGTH)
    expect(paramsOf(url).get('logs')?.endsWith(TRUNCATION_MARKER)).toBe(true)
    expect(paramsOf(url).get('steps')).toBe('short steps')
  })

  test('then truncates the longest remaining text, with the visible marker', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 'crash',
      fields: { logs: 'l'.repeat(4000), actual: 'a'.repeat(9000), expected: 'e'.repeat(3000) },
    })
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_REPORT_URL_LENGTH)
    expect(paramsOf(url).get('logs')).toBe(TRUNCATION_MARKER)
    expect(paramsOf(url).get('actual')?.endsWith(TRUNCATION_MARKER)).toBe(true)
  })

  test('holds the budget with multi-byte text and an oversized title', () => {
    const url = buildIssueReportUrl({
      form: 'feature-recipe.yml',
      title: 'é'.repeat(5000),
      fields: { 'use-case': '日本語😀'.repeat(3000), gap: 'ü'.repeat(3000) },
    })
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_REPORT_URL_LENGTH)
    expect(() => decodeURIComponent(url)).not.toThrow()
  })

  test('leaves a link under the budget untouched', () => {
    const url = buildIssueReportUrl({ form: 'bug.yml', title: 't', fields: { logs: 'ok' } })
    expect(url).not.toContain(encodeURIComponent(TRUNCATION_MARKER))
  })
})

describe('dropdown values', () => {
  test('pins the exact option strings the forms declare', () => {
    expect(ISSUE_FORM_DROPDOWN_OPTIONS['install-channel']).toEqual([
      'Binary',
      'Desktop app',
      'Docker',
      'Homebrew',
      'Scoop',
      'Built from source',
    ])
    expect(ISSUE_FORM_DROPDOWN_OPTIONS.database).toEqual(['SQLite', 'PostgreSQL'])
    expect(ISSUE_FORM_DROPDOWN_OPTIONS.frequency).toEqual([
      'Every time',
      'Sometimes',
      'Happened once',
    ])
    expect(ISSUE_FORM_DROPDOWN_OPTIONS.audience).toEqual([
      'The operator (configuration and /_admin)',
      "The app's end users",
      'Both',
    ])
    expect(ISSUE_FORM_DROPDOWN_OPTIONS.delivery).toEqual([
      'A library recipe (sovrium library)',
      'A starter template (sovrium init)',
      'Not sure',
    ])
  })

  test('rejects a value outside a fixed dropdown at compile time', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 't',
      // @ts-expect-error `binary` is not an install-channel option (`Binary` is)
      fields: { 'install-channel': 'binary' },
    })
    expect(paramsOf(url).get('install-channel')).toBe('binary')
  })

  test('still sends each dropdown as its own param', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 't',
      fields: { 'install-channel': 'Desktop app', database: 'PostgreSQL', domain: 'tables' },
    })
    expect(paramsOf(url).get('install-channel')).toBe('Desktop app')
    expect(paramsOf(url).get('database')).toBe('PostgreSQL')
    expect(paramsOf(url).get('domain')).toBe('tables')
  })

  test('mirrors the bug dropdowns into an Environment block at the head of steps', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 't',
      fields: {
        steps: '1. run sovrium start',
        'install-channel': 'Docker',
        database: 'SQLite',
        domain: 'tables',
        'bug-kind': 'regression',
        frequency: 'Every time',
      },
    })
    expect(paramsOf(url).get('steps')).toBe(
      [
        `${ENVIRONMENT_BLOCK_HEADING}:`,
        '- install-channel: Docker',
        '- database: SQLite',
        '- domain: tables',
        '- bug-kind: regression',
        '- frequency: Every time',
        '',
        '1. run sovrium start',
      ].join('\n')
    )
  })

  test('creates the mirror field when it was empty, and leaves it alone with no dropdown set', () => {
    const withDropdown = buildIssueReportUrl({
      form: 'feature-recipe.yml',
      title: 't',
      fields: { delivery: 'Not sure' },
    })
    expect(paramsOf(withDropdown).get('use-case')).toBe(
      `${ENVIRONMENT_BLOCK_HEADING}:\n- delivery: Not sure`
    )
    const without = buildIssueReportUrl({ form: 'task.yml', title: 't', fields: { goal: 'g' } })
    expect(paramsOf(without).get('goal')).toBe('g')
  })

  test('keeps the Environment block when the mirror field is truncated', () => {
    const url = buildIssueReportUrl({
      form: 'bug.yml',
      title: 't',
      fields: { steps: 's'.repeat(20_000), database: 'SQLite' },
    })
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_REPORT_URL_LENGTH)
    const steps = paramsOf(url).get('steps') ?? ''
    expect(steps.startsWith(`${ENVIRONMENT_BLOCK_HEADING}:\n- database: SQLite`)).toBe(true)
    expect(steps.endsWith(TRUNCATION_MARKER)).toBe(true)
  })

  test('mirrors only into a field and from dropdowns the form declares', () => {
    Object.entries(DROPDOWN_MIRROR).forEach(([form, mirror]) => {
      const ids: readonly string[] = ISSUE_FORM_FIELD_IDS[form as keyof typeof DROPDOWN_MIRROR]
      expect(ids).toContain(mirror.target)
      mirror.dropdowns.forEach((id) => expect(ids).toContain(id))
    })
  })
})

/** A Bun-style stack, its install prefix and line numbers chosen by the caller. */
const stackAt = (prefix: string, line: number): string =>
  [
    'TypeError: Cannot read properties of undefined',
    `    at loadConfig (${prefix}/src/cli/runtime/load-config.ts:${line}:7)`,
    `    at async runValidate (${prefix}/src/cli/commands/validate.ts:${line + 30}:3)`,
    `    at parse (${prefix}/node_modules/yaml/dist/index.js:10:1)`,
    `    at main (${prefix}/src/cli/index.ts:${line + 90}:11)`,
  ].join('\n')

describe('reportedStackFrames', () => {
  test("keeps the frame lines, without a dependency's or the runtime's own", () => {
    const stack = [stackAt('/r', 1), '    at processTicks (node:internal/process:1:1)'].join('\n')
    expect(reportedStackFrames(stack)).toEqual([
      '    at loadConfig (/r/src/cli/runtime/load-config.ts:1:7)',
      '    at async runValidate (/r/src/cli/commands/validate.ts:31:3)',
      '    at main (/r/src/cli/index.ts:91:11)',
    ])
  })

  test(`keeps at most ${REPORTED_FRAME_COUNT} frames, and none of no stack`, () => {
    const deep = Array.from({ length: 20 }, (_, i) => `    at f${i} (/r/src/a.ts:${i}:1)`)
    expect(reportedStackFrames(['Error', ...deep].join('\n'))).toHaveLength(REPORTED_FRAME_COUNT)
    expect(reportedStackFrames(undefined)).toEqual([])
  })
})

describe('hasStackFrames', () => {
  test('sees a frame on a line after the first', () => {
    expect(hasStackFrames(stackAt('/r', 1))).toBe(true)
    expect(hasStackFrames('[NotFound] { id: 1 }')).toBe(false)
  })
})

describe('computeErrorSignature', () => {
  test('is eight lowercase hex digits', () => {
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/x', 1) })).toMatch(
      /^[0-9a-f]{8}$/
    )
  })

  test('is stable across line and column numbers', () => {
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/repo', 10) })).toBe(
      computeErrorSignature({ name: 'TypeError', stack: stackAt('/repo', 250) })
    )
  })

  test('is stable across absolute path prefixes, file URLs, Windows paths and the binary root', () => {
    const base = computeErrorSignature({
      name: 'TypeError',
      stack: stackAt('/Users/a/sovrium', 10),
    })
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/home/ci/w', 10) })).toBe(
      base
    )
    expect(
      computeErrorSignature({ name: 'TypeError', stack: stackAt('file:///opt/sovrium', 10) })
    ).toBe(base)
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/$bunfs/root', 10) })).toBe(
      base
    )
    expect(
      computeErrorSignature({
        name: 'TypeError',
        stack: stackAt('C:\\Users\\a\\sovrium', 10).replace(/\//g, '\\'),
      })
    ).toBe(base)
  })

  test('ignores frames outside the repository', () => {
    const withDep = stackAt('/repo', 10)
    const withoutDep = withDep
      .split('\n')
      .filter((line) => !line.includes('node_modules'))
      .join('\n')
    expect(computeErrorSignature({ name: 'TypeError', stack: withDep })).toBe(
      computeErrorSignature({ name: 'TypeError', stack: withoutDep })
    )
  })

  test('differs for a different error class', () => {
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/r', 1) })).not.toBe(
      computeErrorSignature({ name: 'RangeError', stack: stackAt('/r', 1) })
    )
  })

  test('differs for a different top frame', () => {
    const other = stackAt('/r', 1).replace('loadConfig', 'decodeConfig')
    expect(computeErrorSignature({ name: 'TypeError', stack: stackAt('/r', 1) })).not.toBe(
      computeErrorSignature({ name: 'TypeError', stack: other })
    )
  })

  test('accepts an Error directly and one with no stack', () => {
    expect(computeErrorSignature(new RangeError('x'))).toMatch(/^[0-9a-f]{8}$/)
    expect(computeErrorSignature({ name: 'Boom' })).toBe(computeErrorSignature({ name: 'Boom' }))
  })
})

describe('formatIssueTitle', () => {
  test('renders the command, the error class, then the signature as a bracketed `sig:` tag', () => {
    expect(formatIssueTitle('sovrium validate', 'TypeError', '0a1b2c3d')).toBe(
      'sovrium validate: TypeError [sig:0a1b2c3d]'
    )
  })
})

describe('an empty title', () => {
  test('carries no title parameter at all', () => {
    const url = new URL(buildIssueReportUrl({ form: 'feature-recipe.yml', title: '' }))
    expect([...url.searchParams.keys()]).toEqual(['template'])
  })
})
