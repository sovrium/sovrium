/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  JOTFORM_QUOTA_SPENT,
  jotformTarget,
  movedToHost,
  parseJotformSource,
  refuseJotformSource,
} from './jotform'

const EU_ON_US_HOST = JSON.parse(
  readFileSync(
    join(
      import.meta.dir,
      '../../../../scripts/baselines/import-sources/jotform/2026-10-19/samples/eu-account-on-us-host.real.json'
    ),
    'utf-8'
  )
) as unknown

describe('the Jotform source', () => {
  test('reads a form id on the US, EU or HIPAA host', () => {
    expect(parseJotformSource('241000000000001')?.host).toBe('api.jotform.com')
    expect(parseJotformSource('eu/241000000000001')).toEqual({
      host: 'eu-api.jotform.com',
      formId: '241000000000001',
    })
    expect(jotformTarget('key', 'hipaa/1').realBaseUrl).toBe('https://hipaa-api.jotform.com')
  })

  test('refuses anything else', () => {
    expect(parseJotformSource('evil.test/1')).toBeUndefined()
    expect(refuseJotformSource('abc')).toContain('jotform:eu/<formId>')
  })

  test('sends the key in the APIKEY header, and stops on a spent daily quota', () => {
    const target = jotformTarget('key', '1')
    expect(target.headers).toEqual({ APIKEY: 'key' })
    expect(target.quotaExhausted).toBe(JOTFORM_QUOTA_SPENT)
  })
})

describe('movedToHost', () => {
  test("follows the real EU-account answer to Jotform's EU host", () => {
    expect(movedToHost(EU_ON_US_HOST)).toBe('eu-api.jotform.com')
  })

  test('never follows a location off Jotform, nor an ordinary answer', () => {
    expect(movedToHost({ responseCode: 301, location: 'https://evil.test/user' })).toBeUndefined()
    expect(movedToHost({ responseCode: 200, content: {} })).toBeUndefined()
  })
})
