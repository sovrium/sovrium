/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { outboundRefusalLine, outboundRequestSite } from './outbound-refusal-log'

const automation = { name: 'lead-poller', id: 'def-1', runId: 'run-42' }

describe('the line a refused outbound request is logged with', () => {
  test('names the code, the reason, the host, the automation, the run and the step', () => {
    const line = outboundRefusalLine(
      { reason: 'localhost', host: '127.0.0.1' },
      outboundRequestSite({ name: 'fetchUrl' }, automation, undefined)
    )
    expect(line).toBe(
      '[automations] outbound request refused: private-host (localhost), host 127.0.0.1, automation lead-poller, run run-42, step fetchUrl'
    )
  })

  test('is logged against the step a script called the action from', () => {
    const site = outboundRequestSite({ name: 'inline:http.get' }, automation, {
      callingStep: 'sync',
    })
    expect(site.step).toBe('sync')
  })

  test('says so when the address had no host to name', () => {
    const line = outboundRefusalLine({ reason: 'invalid-url' }, { automation, step: 'fetchUrl' })
    expect(line).toContain('blocked-host (invalid-url), host unknown')
  })
})
