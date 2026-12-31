/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  otlpExportLogsRequestSchema,
  otlpKeyValueSchema,
  otlpLogRecordSchema,
  telemetryLogRecordSchema,
  telemetryLogsDataSchema,
} from './otlp-logs'

/** A batch as Sovrium's own exporter writes it (Effect OtlpLogger, JSON). */
const sovriumBatch = {
  resourceLogs: [
    {
      resource: {
        attributes: [
          { key: 'service.name', value: { stringValue: 'hello-world' } },
          { key: 'service.version', value: { stringValue: '0.34.1' } },
          { key: 'deployment.environment', value: { stringValue: 'production' } },
        ],
      },
      scopeLogs: [
        {
          scope: { name: 'sovrium' },
          logRecords: [
            {
              timeUnixNano: '1791552000250000000',
              observedTimeUnixNano: '1791552000250000000',
              severityNumber: 17,
              severityText: 'ERROR',
              body: { stringValue: 'Unhandled error on GET /test/error' },
              attributes: [{ key: 'request.id', value: { stringValue: 'req_7f3a' } }],
              traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
              spanId: '00f067aa0ba902b7',
            },
          ],
        },
      ],
    },
  ],
}

describe('otlpExportLogsRequestSchema', () => {
  test('reads a batch as Sovrium exports it', () => {
    const read = Schema.decodeSync(otlpExportLogsRequestSchema)(sovriumBatch)
    const record = read.resourceLogs?.[0]?.scopeLogs?.[0]?.logRecords?.[0]
    expect(record?.severityText).toBe('ERROR')
    expect(record?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
  })

  test('accepts numeric 64-bit integers, nested attribute values and unknown keys', () => {
    const read = Schema.decodeUnknownSync(otlpLogRecordSchema)({
      timeUnixNano: 1_791_552_000_250_000_000,
      severityNumber: 9,
      body: { kvlistValue: { values: [{ key: 'order', value: { intValue: '8812' } }] } },
      attributes: [{ key: 'tags', value: { arrayValue: { values: [{ stringValue: 'a' }] } } }],
      droppedAttributesCount: 0,
      eventName: 'checkout',
    })
    expect(read.severityNumber).toBe(9)
    expect(read).not.toHaveProperty('eventName')
  })

  test('an empty request is valid; a record list that is not a list is not', () => {
    expect(Schema.decodeSync(otlpExportLogsRequestSchema)({}).resourceLogs).toBeUndefined()
    expect(() =>
      Schema.decodeUnknownSync(otlpExportLogsRequestSchema)({
        resourceLogs: [{ scopeLogs: [{ logRecords: 'line' }] }],
      })
    ).toThrow()
  })

  test('an attribute needs a key', () => {
    expect(() => Schema.decodeUnknownSync(otlpKeyValueSchema)({ value: {} })).toThrow()
  })
})

describe('the normalised trigger data', () => {
  test('one record per line, shaped for batchCreate', () => {
    const data = Schema.decodeSync(telemetryLogsDataSchema)({
      records: [
        {
          time: '2026-10-09T08:00:00.250Z',
          severity: 'ERROR',
          body: 'Unhandled error on GET /test/error',
          attributes: { 'request.id': 'req_7f3a' },
          service: 'hello-world',
          environment: 'production',
          trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
          span_id: '00f067aa0ba902b7',
        },
      ],
    })
    expect(data.records[0]?.service).toBe('hello-world')
  })

  test('a record needs its time, severity, body and attributes', () => {
    expect(() =>
      Schema.decodeUnknownSync(telemetryLogRecordSchema)({ severity: 'INFO', body: 'started' })
    ).toThrow()
  })
})
