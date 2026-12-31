/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { nameFileServerConnection } from './file-server-report-service'

const document = {
  connections: [
    { name: 'crm', type: 'apiKey' },
    { name: 'carrier-sftp', type: 'sftp' },
  ],
}

describe('nameFileServerConnection', () => {
  test('a problem inside an sftp or ftp connection names it', () => {
    expect(
      nameFileServerConnection(['Missing key', '  at …'], document, [
        'connections',
        1,
        'props',
        'hostKeyFingerprint',
      ])
    ).toEqual(["sftp connection 'carrier-sftp': Missing key", '  at …'])
  })

  test('any other place keeps its lines', () => {
    const lines = ['Missing key']
    expect(nameFileServerConnection(lines, document, ['connections', 0, 'props'])).toBe(lines)
    expect(nameFileServerConnection(lines, document, ['tables', 1])).toBe(lines)
    expect(nameFileServerConnection([], document, ['connections', 1])).toEqual([])
  })
})
