/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { loggedRequestPath, logRequestPathAs } from './request-log-path'

describe('loggedRequestPath', () => {
  test('a marked request is logged as its template', () => {
    const request = new Request('http://localhost/sign/secret-token')
    logRequestPathAs(request, '/sign/:token')
    expect(loggedRequestPath(request, '/sign/secret-token')).toBe('/sign/:token')
  })

  test('an unmarked request keeps its path, known credentials redacted', () => {
    const request = new Request('http://localhost/api/tables/t/calendar-feed/abc.ics')
    expect(loggedRequestPath(request, '/api/tables/t/calendar-feed/abc.ics')).toBe(
      '/api/tables/t/calendar-feed/:token.ics'
    )
  })
})
