/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Workflow Pins check. Pure functions over inline fixtures,
 * plus one run over the real tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  classifyReleaseGating,
  classifyTopPermissions,
  classifyTriggers,
  classifyUses,
  evaluateFile,
  gatedSecretsIn,
  isReleaseGatedSecret,
  runWorkflowPins,
  scanUses,
} from './check-workflow-pins'

const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1'

describe('classifyUses', () => {
  test('refuses a floating tag, by short name or by full URL', () => {
    expect(classifyUses('actions/checkout@v7', undefined)).toContain('40-character')
    expect(classifyUses('https://code.example.org/actions/cache@v4', undefined)).toContain(
      '40-character'
    )
    expect(classifyUses('owner/repo@main', '# main')).toContain('40-character')
  })

  test('refuses a short SHA', () => {
    expect(classifyUses('actions/checkout@3d3c42e', '# v7')).toContain('40-character')
  })

  test('requires the tag comment beside a SHA', () => {
    expect(classifyUses(`actions/checkout@${SHA}`, undefined)).toContain('# vX.Y.Z')
    expect(classifyUses(`actions/checkout@${SHA}`, '# pinned')).toContain('# vX.Y.Z')
    expect(classifyUses(`actions/checkout@${SHA}`, '# v7.0.1')).toBeNull()
  })

  test('accepts local actions and digest-pinned docker images only', () => {
    expect(classifyUses('./.github/actions/setup-sovrium', undefined)).toBeNull()
    expect(classifyUses('docker://alpine:3', undefined)).toContain('sha256')
    expect(classifyUses(`docker://alpine@sha256:${'a'.repeat(64)}`, undefined)).toBeNull()
  })
})

describe('scanUses', () => {
  test('reads list items, plain keys, quotes and trailing comments; ignores comment lines', () => {
    const text = [
      'steps:',
      `  - uses: actions/checkout@${SHA} # v7.0.1`,
      "    uses: 'oven-sh/setup-bun@v2'",
      '  # uses: actions/cache@v4',
      '      - name: x',
      '        uses: ./local',
    ].join('\n')
    const uses = scanUses(text)
    expect(uses.map((u) => u.ref)).toEqual([
      `actions/checkout@${SHA}`,
      'oven-sh/setup-bun@v2',
      './local',
    ])
    expect(uses[0]?.line).toBe(2)
    expect(uses[0]?.comment).toBe('# v7.0.1')
  })
})

describe('classifyTopPermissions', () => {
  test('refuses a missing block, write-all and any write scope', () => {
    expect(classifyTopPermissions({ on: 'push' })).toContain('no top-level')
    expect(classifyTopPermissions({ permissions: 'write-all' })).toContain('write-all')
    expect(
      classifyTopPermissions({ permissions: { contents: 'read', packages: 'write' } })
    ).toContain('packages')
  })

  test('accepts {}, read scopes and read-all', () => {
    expect(classifyTopPermissions({ permissions: {} })).toBeNull()
    expect(classifyTopPermissions({ permissions: { contents: 'read' } })).toBeNull()
    expect(classifyTopPermissions({ permissions: 'read-all' })).toBeNull()
  })
})

describe('isReleaseGatedSecret', () => {
  test('names the signing keys, the tap token and the Apple/Azure families', () => {
    for (const name of [
      'SOVRIUM_RELEASE_SIGNING_KEY',
      'TAURI_SIGNING_PRIVATE_KEY',
      'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
      'HOMEBREW_TAP_TOKEN',
      'TEMPLATES_PUBLISH_TOKEN',
      'APPLE_API_KEY_P8',
      'AZURE_CLIENT_SECRET',
    ]) {
      expect(isReleaseGatedSecret(name)).toBe(true)
    }
  })

  test('leaves ordinary secrets alone', () => {
    expect(isReleaseGatedSecret('GITHUB_TOKEN')).toBe(false)
    expect(isReleaseGatedSecret('GH_PAT_WORKFLOW')).toBe(false)
  })
})

describe('gatedSecretsIn', () => {
  test('finds references at any depth, deduplicated and sorted', () => {
    const job = {
      steps: [
        { env: { K: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}' } },
        { with: { token: '${{ secrets.HOMEBREW_TAP_TOKEN }}' } },
        {
          env: { K2: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}', G: '${{ secrets.GITHUB_TOKEN }}' },
        },
      ],
    }
    expect(gatedSecretsIn(job)).toEqual(['HOMEBREW_TAP_TOKEN', 'TAURI_SIGNING_PRIVATE_KEY'])
  })
})

describe('classifyReleaseGating', () => {
  const signing = { steps: [{ env: { K: '${{ secrets.SOVRIUM_RELEASE_SIGNING_KEY }}' } }] }

  test('refuses a job reading a release secret outside `environment: release`', () => {
    expect(classifyReleaseGating({ jobs: { sign: signing } })[0]?.message).toContain(
      'outside any environment'
    )
    expect(
      classifyReleaseGating({ jobs: { sign: { environment: 'production', ...signing } } })[0]
        ?.message
    ).toContain('in environment `production`')
  })

  test('accepts both spellings of the release environment', () => {
    expect(
      classifyReleaseGating({ jobs: { sign: { environment: 'release', ...signing } } })
    ).toEqual([])
    expect(
      classifyReleaseGating({ jobs: { sign: { environment: { name: 'release' }, ...signing } } })
    ).toEqual([])
  })

  test('refuses a workflow-level env and `secrets: inherit`', () => {
    const findings = classifyReleaseGating({
      env: { K: '${{ secrets.HOMEBREW_TAP_TOKEN }}' },
      jobs: { call: { uses: './.github/workflows/x.yml', secrets: 'inherit' } },
    })
    expect(findings.map((f) => f.job)).toEqual([undefined, 'call'])
  })

  test('a job with no release secret needs no environment', () => {
    expect(
      classifyReleaseGating({
        jobs: { a: { steps: [{ env: { T: '${{ secrets.GITHUB_TOKEN }}' } }] } },
      })
    ).toEqual([])
  })
})

describe('classifyTriggers', () => {
  test('refuses pull_request_target in its string, list and mapping forms', () => {
    const forms = [
      'on: pull_request_target',
      'on: [push, pull_request_target]',
      'on:\n  pull_request_target:',
    ]
    for (const form of forms) {
      expect(classifyTriggers(Bun.YAML.parse(form))).toContain('use `pull_request`')
    }
  })

  test('accepts every other trigger, and a workflow with none', () => {
    expect(classifyTriggers(Bun.YAML.parse('on:\n  pull_request:\n  push:'))).toBeNull()
    expect(classifyTriggers(Bun.YAML.parse('jobs: {}'))).toBeNull()
  })
})

describe('evaluateFile', () => {
  test('reports a banned trigger at its own line, never at a comment naming it', () => {
    const text =
      '# never pull_request_target\non:\n  pull_request_target:\npermissions: {}\njobs: {}\n'
    const findings = evaluateFile('.github/workflows/x.yml', text)
    expect(findings.map(({ line }) => line)).toEqual([3])
  })

  test('reports a release-secret job at the line of its key', () => {
    const text = [
      'on: push',
      'permissions: {}',
      'jobs:',
      '  sign:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - env:',
      '          K: ${{ secrets.SOVRIUM_RELEASE_SIGNING_KEY }}',
      '        run: echo',
    ].join('\n')
    const findings = evaluateFile('.github/workflows/x.yml', text)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.line).toBe(4)
    expect(evaluateFile('.github/actions/x/action.yml', text)).toHaveLength(0)
  })

  test('applies the permissions rule to workflows, not to composite actions', () => {
    const text = `on: push\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@${SHA} # v7.0.1\n`
    expect(evaluateFile('.github/workflows/x.yml', text)).toHaveLength(1)
    expect(evaluateFile('.github/actions/x/action.yml', text)).toHaveLength(0)
  })

  test('an unparseable GitHub workflow is a finding', () => {
    expect(evaluateFile('.github/workflows/x.yml', 'on: [push\n')[0]?.message).toContain(
      'does not parse'
    )
  })
})

describe('runWorkflowPins (real tree)', () => {
  test('the committed workflows are pinned, scoped and keep release secrets in the release environment', () => {
    const outcome = runWorkflowPins()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })
})
