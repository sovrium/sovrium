/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { mintSignedUrl } from '@/application/use-cases/buckets/signed-url-minting'
import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { filesUrlKey, signedLinkKey, uploadSourceStanding } from './own-file-url'
import { createRunWrittenFiles, PRE_EXISTING_BYTES, RUN_BYTES } from './run-written-files'

const NOW = 1_800_000_000_000

const link = (input: {
  readonly bucket: string
  readonly scope?: 'automation'
  readonly secret?: string
}): URL =>
  new URL(
    mintSignedUrl(
      {
        bucket: input.bucket,
        path: 'contrat-cadre-2026.pdf',
        operation: 'download',
        expiresInSeconds: 300,
        ...(input.scope === undefined ? {} : { scope: input.scope }),
      },
      {
        secret: input.secret ?? resolveStorageSigningSecret(process.env),
        now: NOW,
        origin: 'https://partout.example',
      }
    ).signedUrl
  )

describe('signedLinkKey', () => {
  test('a link the app signed names its key, whatever host it is on, while it is valid', () => {
    expect(signedLinkKey(link({ bucket: 'message-attachments' }), NOW, process.env)).toBe(
      'contrat-cadre-2026.pdf'
    )
    expect(signedLinkKey(link({ bucket: 'system', scope: 'automation' }), NOW, process.env)).toBe(
      'contrat-cadre-2026.pdf'
    )
  })

  test('an expired link, or one whose token does not verify, is foreign', () => {
    expect(
      signedLinkKey(link({ bucket: 'message-attachments' }), NOW + 301_000, process.env)
    ).toBeUndefined()
    const forged = link({ bucket: 'message-attachments', secret: 'another-secret-entirely-0000' })
    expect(signedLinkKey(forged, NOW, process.env)).toBeUndefined()
    expect(
      signedLinkKey(new URL('https://partout.example/report.pdf'), NOW, process.env)
    ).toBeUndefined()
  })
})

describe('filesUrlKey', () => {
  test('a bucket file URL names its key on any host, decoded as the route decodes it', () => {
    const url = new URL('http://127.0.0.1:4711/api/buckets/brochures/files/catalogue%202026.pdf')
    expect(filesUrlKey(url)).toBe('catalogue 2026.pdf')
    const elsewhere = new URL('https://10.0.0.7/api/buckets/brochures/files/catalogue.pdf')
    expect(filesUrlKey(elsewhere)).toBe('catalogue.pdf')
  })

  test('any other path names no file', () => {
    expect(filesUrlKey(new URL('https://cdn.example/catalogue.pdf'))).toBeUndefined()
  })
})

/**
 * A catalogue recording `keys`; `Devis.pdf` folds onto `devis.pdf` as a
 * case-insensitive store does.
 */
const catalogueOf = (keys: readonly string[], down = false) =>
  StorageService.of({
    getMetadata: (key: string) =>
      keys.includes(key)
        ? Effect.succeed({ key, contentType: 'application/pdf', size: 1, lastModified: '' })
        : Effect.fail(
            new StorageError({ cause: down ? 'catalogue unreachable' : storageObjectNotFound(key) })
          ),
    findOtherSpelling: (key: string) =>
      Effect.succeed(
        key === 'Devis.pdf' && keys.includes('devis.pdf')
          ? Option.some({ key: 'devis.pdf' })
          : Option.none()
      ),
  } as unknown as StorageService['Service'])

describe('uploadSourceStanding', () => {
  const written = createRunWrittenFiles()
  written.record('message-attachments', 'devis.pdf', RUN_BYTES)
  written.record('message-attachments', 'copie.pdf', PRE_EXISTING_BYTES)
  const standing = (source: string, fromStore: boolean, fetchedFrom?: string, down = false) =>
    Effect.runPromise(
      uploadSourceStanding(written, source, {
        ...(fromStore ? { fromStore: true as const } : {}),
        ...(fetchedFrom === undefined ? {} : { fetchedFrom }),
      }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provideService(StorageService, catalogueOf(['devis.pdf', 'copie.pdf'], down))
      )
    )

  test('a stored key or an own URL carries its file standing; a foreign URL or data the run bytes', async () => {
    expect(await standing('devis.pdf', true)).toBe(true)
    expect(await standing('copie.pdf', true)).toBe(false)
    expect(await standing('http://localhost:4711/api/buckets/b/files/copie.pdf', false)).toBe(false)
    expect(await standing('http://localhost:4711/api/buckets/b/files/devis.pdf', false)).toBe(true)
    // A catalogued key is the app's on any host; one the catalogue does not record is foreign.
    expect(await standing('https://10.0.0.7/api/buckets/b/files/copie.pdf', false)).toBe(false)
    expect(await standing('https://cdn.example/api/buckets/b/files/autre.pdf', false)).toBe(true)
    // Its collision form: a second spelling of a recorded key is that key.
    expect(await standing('https://10.0.0.7/api/buckets/b/files/Devis.pdf', false)).toBe(true)
    expect(await standing('data:application/pdf;base64,JVBERi0=', false)).toBe(true)
  })

  test('a foreign URL that redirects to one of the app files carries that file standing', async () => {
    const own = 'http://localhost:4711/api/buckets/b/files/copie.pdf'
    expect(await standing('https://short.example/x', false, own)).toBe(false)
    const ownRun = 'http://localhost:4711/api/buckets/b/files/devis.pdf'
    expect(await standing('https://short.example/x', false, ownRun)).toBe(true)
    expect(await standing('https://short.example/x', false, 'https://cdn.example/y')).toBe(true)
  })

  test('a files URL the route would read piece by piece is the app own, with no standing', async () => {
    // The route decodes `%20` and keeps the broken `%E0%A4%A`; a lookup cannot reproduce that.
    const broken = 'https://10.0.0.7/api/buckets/b/files/autre%20devis%E0%A4%A.pdf'
    expect(await standing(broken, false)).toBe(false)
  })

  test('a catalogue that cannot answer leaves a files URL the app own, never foreign', async () => {
    expect(
      await standing('https://cdn.example/api/buckets/b/files/autre.pdf', false, undefined, true)
    ).toBe(false)
    // A URL off the files route is not the catalogue's to judge.
    expect(await standing('https://cdn.example/autre.pdf', false, undefined, true)).toBe(true)
  })
})

describe('signedLinkKey with malformed escapes', () => {
  test('a bucket segment that does not decode is foreign, never a defect', () => {
    const url = new URL(
      `https://partout.example/api/buckets/%E0%A4%A/signed?path=a.pdf&token=t&expires=${String(NOW + 1)}`
    )
    expect(signedLinkKey(url, NOW, process.env)).toBeUndefined()
  })
})
