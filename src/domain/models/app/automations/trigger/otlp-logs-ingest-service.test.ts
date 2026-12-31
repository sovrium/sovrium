/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  anyValueOf,
  decodeOtlpLogsRequest,
  normaliseOtlpLogs,
  severityOf,
} from './otlp-logs-ingest-service'

const NOW = new Date('2026-10-09T08:00:00.000Z')

describe('normaliseOtlpLogs', () => {
  test('flattens every record across resources and scopes', () => {
    const request = decodeOtlpLogsRequest({
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'billing' } },
              { key: 'deployment.environment', value: { stringValue: 'production' } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: '1791533742123000000',
                  severityText: 'error',
                  body: { stringValue: 'Card declined' },
                  attributes: [{ key: 'invoice', value: { stringValue: 'INV-1' } }],
                  traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
                  spanId: '',
                },
              ],
            },
            {
              logRecords: [{ observedTimeUnixNano: 1_791_533_743_000_000_000, severityNumber: 13 }],
            },
          ],
        },
      ],
    })
    if (request === undefined) throw new Error('expected a request')
    const { records } = normaliseOtlpLogs(request, NOW.getTime())
    expect(records).toEqual([
      {
        time: '2026-10-09T08:15:42.123Z',
        severity: 'ERROR',
        body: 'Card declined',
        attributes: { invoice: 'INV-1' },
        service: 'billing',
        environment: 'production',
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      },
      {
        time: '2026-10-09T08:15:43.000Z',
        severity: 'WARN',
        body: '',
        attributes: {},
        service: 'billing',
        environment: 'production',
      },
    ])
  })

  test('a record with no time is dated when it arrived', () => {
    const { records } = normaliseOtlpLogs(
      { resourceLogs: [{ scopeLogs: [{ logRecords: [{}] }] }] },
      NOW.getTime()
    )
    expect(records[0]?.time).toBe(NOW.toISOString())
    expect(records[0]?.severity).toBe('UNSPECIFIED')
  })

  test('refuses a body that is not a logs request', () => {
    expect(decodeOtlpLogsRequest({ resourceLogs: 'nope' })).toBeUndefined()
    expect(decodeOtlpLogsRequest({})).toEqual({})
  })
})

describe('anyValueOf', () => {
  test('reads every OTLP value kind', () => {
    expect(anyValueOf({ intValue: '42' })).toBe(42)
    expect(anyValueOf({ boolValue: true })).toBe(true)
    expect(
      anyValueOf({ arrayValue: { values: [{ stringValue: 'a' }, { doubleValue: 1.5 }] } })
    ).toEqual(['a', 1.5])
    expect(
      anyValueOf({ kvlistValue: { values: [{ key: 'k', value: { stringValue: 'v' } }] } })
    ).toEqual({ k: 'v' })
  })
})

describe('severityOf', () => {
  test('bands severity numbers', () => {
    expect(severityOf({ severityNumber: 1 })).toBe('TRACE')
    expect(severityOf({ severityNumber: 9 })).toBe('INFO')
    expect(severityOf({ severityNumber: 21 })).toBe('FATAL')
    expect(severityOf({ severityText: 'warn' })).toBe('WARN')
  })
})
