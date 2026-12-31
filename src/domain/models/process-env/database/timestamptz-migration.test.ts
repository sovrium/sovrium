/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  TIMESTAMPTZ_MIGRATION_ENV_VAR,
  TIMESTAMPTZ_MIGRATION_ACK_NON_UTC_ENV_VAR,
  parseTimestamptzMigrationEnvConfig,
  isTimestamptzMigrationEnabled,
  isNonUtcConversionAcknowledged,
  isUtcTimeZoneName,
} from './timestamptz-migration'

describe('parseTimestamptzMigrationEnvConfig', () => {
  test('should read both gates from the supplied env snapshot', () => {
    const config = parseTimestamptzMigrationEnvConfig({
      [TIMESTAMPTZ_MIGRATION_ENV_VAR]: 'on',
      [TIMESTAMPTZ_MIGRATION_ACK_NON_UTC_ENV_VAR]: '1',
    })
    expect(config.migration).toBe('on')
    expect(config.acknowledgeNonUtc).toBe('1')
  })

  test('should leave both undefined when the snapshot is empty', () => {
    const config = parseTimestamptzMigrationEnvConfig({})
    expect(config.migration).toBeUndefined()
    expect(config.acknowledgeNonUtc).toBeUndefined()
  })
})

describe('isTimestamptzMigrationEnabled', () => {
  test('should default to OFF when the variable is unset', () => {
    expect(isTimestamptzMigrationEnabled(parseTimestamptzMigrationEnvConfig({}))).toBe(false)
  })

  test('should treat the empty string as OFF so a spec can neutralize an inherited value', () => {
    const config = parseTimestamptzMigrationEnvConfig({ [TIMESTAMPTZ_MIGRATION_ENV_VAR]: '' })
    expect(isTimestamptzMigrationEnabled(config)).toBe(false)
  })

  test.each(['on', 'ON', ' true ', '1', 'yes'])('should treat %p as ON', (raw) => {
    const config = parseTimestamptzMigrationEnvConfig({ [TIMESTAMPTZ_MIGRATION_ENV_VAR]: raw })
    expect(isTimestamptzMigrationEnabled(config)).toBe(true)
  })

  test.each(['off', 'false', '0', 'no', 'maybe'])('should treat %p as OFF', (raw) => {
    const config = parseTimestamptzMigrationEnvConfig({ [TIMESTAMPTZ_MIGRATION_ENV_VAR]: raw })
    expect(isTimestamptzMigrationEnabled(config)).toBe(false)
  })
})

describe('isNonUtcConversionAcknowledged', () => {
  test('should default to NOT acknowledged', () => {
    expect(isNonUtcConversionAcknowledged(parseTimestamptzMigrationEnvConfig({}))).toBe(false)
  })

  test('should acknowledge on an enabling value', () => {
    const config = parseTimestamptzMigrationEnvConfig({
      [TIMESTAMPTZ_MIGRATION_ACK_NON_UTC_ENV_VAR]: '1',
    })
    expect(isNonUtcConversionAcknowledged(config)).toBe(true)
  })

  test('should stay unacknowledged when the gate alone is set', () => {
    const config = parseTimestamptzMigrationEnvConfig({ [TIMESTAMPTZ_MIGRATION_ENV_VAR]: 'on' })
    expect(isNonUtcConversionAcknowledged(config)).toBe(false)
  })
})

describe('isUtcTimeZoneName', () => {
  test.each(['UTC', 'utc', 'Etc/UTC', 'GMT', 'Universal', ' Zulu '])(
    'should recognise %p as UTC',
    (zone) => {
      expect(isUtcTimeZoneName(zone)).toBe(true)
    }
  )

  test.each(['Europe/Paris', 'America/New_York', 'Asia/Tokyo', 'Etc/GMT+1'])(
    'should reject %p as non-UTC',
    (zone) => {
      expect(isUtcTimeZoneName(zone)).toBe(false)
    }
  )

  test('should reject Europe/London — offset zero in winter is not zone constancy', () => {
    expect(isUtcTimeZoneName('Europe/London')).toBe(false)
  })
})
