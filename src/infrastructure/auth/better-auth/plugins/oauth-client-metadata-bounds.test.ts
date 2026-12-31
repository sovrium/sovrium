/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clientMetadataRefusal } from './oauth-client-metadata-bounds'

const DISGUISED = 'Atelier Sync ‮exe.tnemyap'

describe('clientMetadataRefusal', () => {
  test('refuses a registration past a bound as invalid_client_metadata, naming the field only', () => {
    const refusal = clientMetadataRefusal('/oauth2/register', { client_name: DISGUISED })
    expect(refusal?.statusCode).toBe(400)
    expect(refusal?.body).toMatchObject({ error: 'invalid_client_metadata' })
    expect(JSON.stringify(refusal?.body)).not.toContain('tnemyap')
  })

  test('holds the owner create and the update, the update under its own key', () => {
    expect(clientMetadataRefusal('/oauth2/create-client', { client_name: DISGUISED })).toBeDefined()
    expect(
      clientMetadataRefusal('/oauth2/update-client', {
        client_id: 'abc',
        update: { client_name: DISGUISED },
      })
    ).toBeDefined()
  })

  test('lets metadata within its bounds and any other endpoint through', () => {
    expect(
      clientMetadataRefusal('/oauth2/register', { client_name: 'Atelier Sync' })
    ).toBeUndefined()
    expect(clientMetadataRefusal('/oauth2/token', { client_name: DISGUISED })).toBeUndefined()
    expect(clientMetadataRefusal('/oauth2/register', undefined)).toBeUndefined()
  })
})
