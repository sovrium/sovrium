/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HostResourcesReportSchema, InstanceHostResourcesActionSchema } from './host-resources'

const decode = Schema.decodeUnknownSync(InstanceHostResourcesActionSchema)

describe('InstanceHostResourcesActionSchema', () => {
  test('accepts a step with empty props', () => {
    const step = decode({ name: 'host', type: 'instance', operator: 'hostResources', props: {} })
    expect(step.operator).toBe('hostResources')
  })

  test('refuses any prop, so no path can reach the step', () => {
    expect(() =>
      decode({
        name: 'host',
        type: 'instance',
        operator: 'hostResources',
        props: { path: '/etc' },
      })
    ).toThrow()
  })

  test('refuses a step with no props', () => {
    expect(() => decode({ name: 'host', type: 'instance', operator: 'hostResources' })).toThrow()
  })
})

describe('HostResourcesReportSchema', () => {
  const disk = { totalBytes: 500e9, freeBytes: 120e9, usedBytes: 380e9, usedPercent: 76 }
  const report = {
    measuredAt: '2026-11-26T10:00:00.000Z',
    disks: { data: disk, instances: disk, engines: null },
    memory: {
      scope: 'cgroup',
      totalBytes: 4_294_967_296,
      availableBytes: 1_073_741_824,
      usedBytes: 3_221_225_472,
      usedPercent: 75,
    },
    cpus: { scope: 'cgroup', count: 1.5 },
    unmeasured: [{ figure: 'disks.engines', reason: 'the engine store does not exist yet' }],
  }

  test('accepts a report with a disk left unmeasured as null', () => {
    expect(Schema.decodeUnknownSync(HostResourcesReportSchema)(report).disks.engines).toBeNull()
  })

  test('refuses a scope other than cgroup or machine', () => {
    expect(() =>
      Schema.decodeUnknownSync(HostResourcesReportSchema)({
        ...report,
        cpus: { scope: 'host', count: 8 },
      })
    ).toThrow()
  })
})
