/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  installationReportUrl,
  runDefectReportUrl,
  serverFailureReportUrl,
} from './issue-report-address'

const FACTS = {
  version: '1.2.3',
  os: 'linux x64',
  installChannel: 'Binary',
  database: 'SQLite',
} as const

describe('serverFailureReportUrl', () => {
  const url = new URL(
    serverFailureReportUrl(
      {
        requestId: 'req-42',
        errorClass: 'TypeError',
        signature: '0123abcd',
        logs: 'TypeError\n    at handler (src/x.ts:1:1)',
      },
      FACTS
    )
  )

  test('is the bug form titled request, with the class and the signature', () => {
    expect(url.searchParams.get('template')).toBe('bug.yml')
    expect(url.searchParams.get('title')).toBe('request: TypeError [sig:0123abcd]')
  })

  test('names the request id ahead of the kept logs', () => {
    expect(url.searchParams.get('logs')).toBe(
      'Request id: req-42\nTypeError\n    at handler (src/x.ts:1:1)'
    )
  })

  test('carries the installation facts', () => {
    expect(url.searchParams.get('version')).toBe('1.2.3')
    expect(url.searchParams.get('database')).toBe('SQLite')
  })
})

describe('runDefectReportUrl', () => {
  const url = new URL(
    runDefectReportUrl(
      {
        runId: '7f6c2a4e-1b2d-4c3e-9f00-112233445566',
        errorClass: 'InjectedFaultError',
        signature: 'deadbeef',
        frames: '    at recordLevel (src/x.ts:3:7)',
      },
      FACTS
    )
  )

  test('is the bug form titled automation, with the defect class and signature', () => {
    expect(url.searchParams.get('title')).toBe('automation: InjectedFaultError [sig:deadbeef]')
  })

  test('names the run, the class and the kept frames, and nothing else', () => {
    expect(url.searchParams.get('logs')).toBe(
      'Run id: 7f6c2a4e-1b2d-4c3e-9f00-112233445566\nInjectedFaultError\n    at recordLevel (src/x.ts:3:7)'
    )
  })

  test('a defect kept without frames names the run and the class', () => {
    const bare = new URL(
      runDefectReportUrl({ runId: 'r-1', errorClass: 'Error', signature: '00000000' }, FACTS)
    )
    expect(bare.searchParams.get('logs')).toBe('Run id: r-1\nError')
  })
})

/**
 * The two kept server failures prefill what a crash report knows: the kind
 * `crash-or-data-loss`, the domain of where it failed (`request` → `api`,
 * `automation` → `automations`), and how to check the fix.
 */
describe('a kept server failure prefills the domain, the kind and a verification line', () => {
  test('an internal error a request met reports under api, as a crash', () => {
    const url = new URL(
      serverFailureReportUrl(
        { requestId: 'req-42', errorClass: 'TypeError', signature: '0123abcd', logs: 'TypeError' },
        FACTS
      )
    )
    expect(url.searchParams.get('domain')).toBe('api')
    expect(url.searchParams.get('bug-kind')).toBe('crash-or-data-loss')
    expect(url.searchParams.get('verification')).toBe(
      'Repeat the request; the server no longer answers an internal error with `[sig:0123abcd]`.'
    )
  })

  test('a run the engine closed reports under automations, as a crash', () => {
    const url = new URL(
      runDefectReportUrl({ runId: 'r-1', errorClass: 'Error', signature: 'deadbeef' }, FACTS)
    )
    expect(url.searchParams.get('domain')).toBe('automations')
    expect(url.searchParams.get('bug-kind')).toBe('crash-or-data-loss')
    expect(url.searchParams.get('verification')).toBe(
      'Run the automation again; the run no longer stops with `[sig:deadbeef]`.'
    )
  })
})

describe('installationReportUrl', () => {
  const url = new URL(installationReportUrl(FACTS))

  test('is the bug form with no title and no logs', () => {
    expect(url.searchParams.get('template')).toBe('bug.yml')
    expect(url.searchParams.has('title')).toBe(false)
    expect(url.searchParams.has('logs')).toBe(false)
  })

  test('with nothing failed, chooses no domain, no kind and no verification', () => {
    expect(url.searchParams.has('domain')).toBe(false)
    expect(url.searchParams.has('bug-kind')).toBe(false)
    expect(url.searchParams.has('verification')).toBe(false)
  })

  test('carries the installation facts, mirrored into the Environment block', () => {
    expect(url.searchParams.get('version')).toBe('1.2.3')
    expect(url.searchParams.get('os')).toBe('linux x64')
    expect(url.searchParams.get('database')).toBe('SQLite')
    expect(url.searchParams.get('steps')).toBe(
      'Environment:\n- install-channel: Binary\n- database: SQLite'
    )
  })
})
