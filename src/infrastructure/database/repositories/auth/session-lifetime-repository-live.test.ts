/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { newerOwnSessionCondition } from './session-lifetime-repository-live'

describe('newerOwnSessionCondition', () => {
  test('asks for a newer session of the account, neither an impersonation nor the desktop app’s', () => {
    const opened = new Date('2026-11-11T08:00:00.000Z')
    const condition = newerOwnSessionCondition({ userId: 'claire', createdAt: opened })
    if (condition === undefined) throw new Error('condition is undefined')
    const { sql, params } = new PgDialect().sqlToQuery(condition)
    expect(sql.replaceAll(/"[a-z_.]+"\./g, '')).toBe(
      '(("user_id" = $1) and ("created_at" > $2) and (("impersonated_by" is null)) and ' +
        '(((("sign_in_method" is null)) or ("sign_in_method" <> $3))))'
    )
    expect(params[0]).toBe('claire')
    expect(params[2]).toBe('desktop')
    expect(params).toHaveLength(3)
  })
})
