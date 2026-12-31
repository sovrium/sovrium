/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DatabaseReplicasEnvSchema } from './database-replicas'

const decode = Schema.decodeUnknownSync(DatabaseReplicasEnvSchema)

describe('DatabaseReplicasEnvSchema', () => {
  test('accepts PostgreSQL replicas and positive whole numbers', () => {
    const env = decode({
      readReplicaUrls: ['postgresql://reader:pw@replica-1:5432/app', 'postgres://replica-2/app'],
      poolIdleTimeoutSeconds: 30,
      statementTimeoutMs: 15_000,
      replicaMaxLagSeconds: 5,
      readYourWritesSeconds: 10,
    })
    expect(env.readReplicaUrls).toHaveLength(2)
  })

  test('refuses a replica that is not PostgreSQL, nine replicas and an empty list', () => {
    expect(() => decode({ readReplicaUrls: ['mysql://reader:pw@replica/app'] })).toThrow()
    expect(() =>
      decode({ readReplicaUrls: Array.from({ length: 9 }, (_, i) => `postgres://r${i}/app`) })
    ).toThrow()
    expect(() => decode({ readReplicaUrls: [] })).toThrow()
  })

  test('refuses zero, negative and fractional settings', () => {
    for (const value of [0, -1, 1.5]) {
      expect(() => decode({ statementTimeoutMs: value })).toThrow()
      expect(() => decode({ readYourWritesSeconds: value })).toThrow()
    }
  })
})
