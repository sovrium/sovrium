/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { erasureRefusalIn } from './erasure-refusal-words'

const quotes = (records: number) => ({ table: 'quotes', fields: ['job'], records })

const outOfReach = (language: 'en' | 'fr', ...stores: readonly string[]) =>
  erasureRefusalIn({ kind: 'out-of-reach', stores }, language, undefined)

const left = (files: number, language: 'en' | 'fr') =>
  erasureRefusalIn({ kind: 'unfinished', files }, language, undefined)

describe('why an erasure did not finish', () => {
  test('names each table holding it, one record or several', () => {
    const held = (...links: readonly ReturnType<typeof quotes>[]) =>
      ({ kind: 'held', links }) as const
    expect(erasureRefusalIn(held(quotes(2)), 'en', undefined)).toEqual({
      reason: 'linked',
      message:
        'Not erased. 2 records of quotes (job) belong to other organisations but are linked to records of this one. Link them to a record of their own organisation, then erase again. Nothing was deleted.',
    })
    expect(erasureRefusalIn(held(quotes(1)), 'en', undefined).message).toStartWith(
      'Not erased. 1 record of quotes (job) belongs to another organisation'
    )
    expect(
      erasureRefusalIn(held(quotes(1), { ...quotes(1), table: 'visits' }), 'fr', undefined).message
    ).toStartWith(
      'Rien n’a été effacé. 1 enregistrement de quotes (job), 1 enregistrement de visits (job) appartiennent'
    )
  })

  test('names the stores out of reach, quoted as each language quotes', () => {
    expect(outOfReach('en', 'archive-2025')).toEqual({
      reason: 'store-out-of-reach',
      message:
        'Not erased. Its files are kept in “archive-2025”, which the storage settings in force do not reach. Use the settings those files were stored with, then erase again. Nothing was deleted.',
    })
    expect(outOfReach('en', 'archive', 's3:plans').message).toContain(
      'kept in “archive”, “s3:plans”, which'
    )
    expect(outOfReach('fr', 'archive').message).toContain('gardés dans « archive », que')
  })

  test('counts the files left', () => {
    expect(left(3, 'en')).toEqual({
      reason: 'files-left',
      message:
        'Almost done: 3 files are left. The storage did not delete them, or a server is still storing or replacing them. Its records are gone. Erase again later to finish.',
    })
    expect(left(1, 'en').message).toStartWith(
      'Almost done: 1 file is left. The storage did not delete it, or a server is still storing or replacing it.'
    )
    expect(left(3, 'fr').message).toStartWith('Presque fini : il reste 3 fichiers. Le stockage ne')
    expect(left(1, 'fr').message).toStartWith('Presque fini : il reste 1 fichier. Le stockage ne')
  })

  test('says an open one is closed first, in the app’s own words when it has some', () => {
    const languages = {
      default: 'en',
      supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
      translations: { en: { 'sovrium.organizations.erasure.open': 'Close the customer first.' } },
    }
    expect(erasureRefusalIn({ kind: 'open' }, 'en', languages)).toEqual({
      reason: 'open',
      message: 'Close the customer first.',
    })
  })
})
