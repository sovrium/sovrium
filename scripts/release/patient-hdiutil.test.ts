/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

const SCRIPT = join(import.meta.dir, 'patient-hdiutil.sh')
const WORKFLOWS = join(import.meta.dir, '..', '..', '.github', 'workflows')

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-patient-hdiutil-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Runs the script over a stand-in `hdiutil` that records its arguments and
 * answers with `codes` in turn, then with the last one for ever.
 */
const run = (args: readonly string[], codes: readonly number[]) => {
  const real = join(dir, 'real-hdiutil')
  const calls = join(dir, 'calls')
  const summary = join(dir, 'summary')
  writeFileSync(
    real,
    [
      '#!/usr/bin/env bash',
      `echo "$*" >> '${calls}'`,
      `codes=(${codes.join(' ')})`,
      `n=$(wc -l < '${calls}')`,
      'i=$((n - 1))',
      `if [ "$i" -ge ${codes.length} ]; then i=${codes.length - 1}; fi`,
      'echo "real output"',
      'exit "${codes[$i]}"',
      '',
    ].join('\n'),
    { mode: 0o755 }
  )
  const result = Bun.spawnSync([SCRIPT, ...args], {
    env: {
      PATH: process.env['PATH'] ?? '',
      PATIENT_HDIUTIL_REAL: real,
      PATIENT_HDIUTIL_WAIT_SECONDS: '0',
      GITHUB_STEP_SUMMARY: summary,
    },
  })
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    calls: readFileSync(calls, 'utf8').trim().split('\n'),
    summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '',
  }
}

describe('patient-hdiutil.sh', () => {
  test('asks a busy detach again until the image is released', () => {
    const result = run(['detach', '/dev/disk4'], [16, 16, 0])
    expect(result.exitCode).toBe(0)
    expect(result.calls).toEqual(['detach /dev/disk4', 'detach /dev/disk4', 'detach /dev/disk4'])
    expect(result.summary).toContain('exit 0 after 3 tries')
  })

  test('gives up after five tries, with the busy exit code', () => {
    const result = run(['detach', '/dev/disk4'], [16])
    expect(result.exitCode).toBe(16)
    expect(result.calls).toHaveLength(5)
    expect(result.summary).toContain('exit 16 after 5 tries')
  })

  test('never retries another detach failure', () => {
    const result = run(['detach', '/dev/disk4'], [1, 0])
    expect(result.exitCode).toBe(1)
    expect(result.calls).toHaveLength(1)
    expect(result.summary).toBe('')
  })

  test('passes every other command through once, arguments, output and exit code', () => {
    const result = run(['create', '-volname', 'Sovrium', 'a.dmg'], [16, 0])
    expect(result.exitCode).toBe(16)
    expect(result.calls).toEqual(['create -volname Sovrium a.dmg'])
    expect(result.stdout).toBe('real output\n')
  })

  test('both macOS build workflows put it on the PATH as hdiutil, before the bundle', () => {
    for (const name of ['desktop-build.yml', 'release.yml']) {
      const workflow = readFileSync(join(WORKFLOWS, name), 'utf8')
      const installed = workflow.indexOf('scripts/release/patient-hdiutil.sh" "${SHIM}/hdiutil"')
      expect(installed, name).toBeGreaterThan(-1)
      expect(workflow.indexOf('--cwd desktop tauri build'), name).toBeGreaterThan(installed)
    }
  })
})
