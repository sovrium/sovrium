/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context } from 'effect'
import { relayFrom } from '@/domain/models/app/automations/run-relay-service'
import { dispatchForRequest, type McpDispatchContext } from './tool-dispatch'
import type { RequestContext } from '@/infrastructure/logging/request-effect'

const mountServices = Context.empty() as unknown as RequestContext
const requestServices = Context.empty() as unknown as RequestContext
const mount = { domainContext: mountServices } as unknown as McpDispatchContext

describe('dispatchForRequest', () => {
  test('hands an automation tool what a run of the app that asked passes on', () => {
    const selfCall = {
      relay: relayFrom('run-asking', 1),
      fedReads: { refs: [{ table: 'guests', record: '42' }], calledRuns: [] },
      handRefsTo: 'run-asking',
      handsRefsBack: true as const,
    }
    const dispatch = dispatchForRequest(mount, {
      extra: { domainContext: requestServices, selfCall },
    })
    expect(dispatch.domainContext).toBe(requestServices)
    expect(dispatch.selfCall).toBe(selfCall)
  })

  test('a request from outside carries nothing a run would inherit', () => {
    const dispatch = dispatchForRequest(mount, { extra: { domainContext: requestServices } })
    expect(dispatch.selfCall).toBeUndefined()
    expect(dispatch.domainContext).toBe(requestServices)
  })

  test('a request no guard chain served keeps the mount services', () => {
    expect(dispatchForRequest(mount, undefined).domainContext).toBe(mountServices)
  })
})
