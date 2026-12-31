/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { latestRunIdOf } from '@/specs/fixtures/automations'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for bucket confinement on the paths that MINT and WRITE, rather
 * than the paths that read.
 *
 * User Story: US-BUCKETS-CORE-OPERATIONS-005
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE HOLDS, BESIDE US-004
 * ──────────────────────────────────────────────────────────────────────────
 * `download-path-traversal.spec.ts` (US-004) holds the READ side: every keyed
 * storage call carries the owning bucket and refuses a disagreement.
 *
 * Two write paths make the same comparison, and this file holds them:
 *
 * 1. SIGNING. `permissions.sign` / `permissions.signUpload` are judged on the
 *    bucket named in the URL, so every `path` in the body must belong to it.
 *
 * 2. UPLOADING. Writing to an existing key must not change which bucket owns
 *    the object.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHO MAY SIGN
 * ──────────────────────────────────────────────────────────────────────────
 * `sign` and `signUpload` default to ADMIN-ONLY when undeclared; `uploads` below opens both to any
 * signed-in user, as a drop zone does.
 * `-001` pins the OUTCOME: the refusal may land when the link is asked for or when it is used, and
 * either is right.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN
 * ──────────────────────────────────────────────────────────────────────────
 * Every negative here is an absence, and an absence proves nothing on its own.
 * Each criterion therefore carries two positive controls:
 *
 *   REACHABILITY — the restricted object exists and its owning bucket serves
 *   it to an admin (200 + marker). Without this, "the bytes did not appear"
 *   is satisfied by an empty bucket.
 *
 *   CAPABILITY — the very route under test demonstrably WORKS for the caller on their own bucket.
 *   Without this, every assertion passes against a signing endpoint that signs nothing, or an
 *   upload route that stores nothing, which would prove nothing about bucket boundaries.
 *
 * The destructive criteria additionally assert the EFFECT and never the status
 * alone.
 *
 * And the effect has to be read off STORAGE. Every verification read below goes
 * through {@link readOffStorage} for that reason: a reachability control warms a response cache,
 * which would go on to answer the verification read.
 */

const SECRET_MARKER = 'CONFIDENTIAL-Q1-PAYROLL-8834'
const ATTACKER_MARKER = 'ATTACKER-SUPPLIED-BYTES-4417'

/** The key the invoice is stored under. Keys are not secret — see US-004. */
const INVOICE_KEY = 'invoices-2026-q1.pdf'

/**
 * Read an object through a channel that is answered by STORAGE, never by a
 * cache. Every verification read below uses this; the reachability controls
 * deliberately do not.
 *
 * ## Why the ordinary route cannot verify anything here
 *
 * `GET /api/buckets/:bucket/files/:key` consults the in-memory transform cache
 * BEFORE it calls `storage.download`, and the cache key —
 * `<key>|w=|h=|fit=|fmt=|q=|bkt=<bucket>` — is derived entirely from the
 * REQUEST. Nothing in it depends on the stored bytes. A second identical GET
 * therefore replays whatever the first one deposited, whatever storage now
 * holds.
 *
 * That is fatal for the shape of every criterion here, because each reads the
 * victim twice at one URL: once as the reachability control, once to check the
 * bytes survived. The control warms the cache with the intact object and the
 * check would then be served from that warm copy: the oracle would assert
 * against what it has already seen, whatever the write did to storage.
 *
 * ## Why this channel, and not a cache-busting parameter
 *
 * `quality` does participate in the cache key, but transform parameters are
 * refused with `400` on a key that is not an image, so they cannot bust the
 * cache for a stored PDF. Ordering the reads so the verification is the first
 * request at its cache key would hold only until someone inserts a read above it.
 *
 * `GET /api/buckets/:bucket/signed` has no cache at all: `streamSignedDownload`
 * calls `downloadFromStorage` and returns those bytes. Minting the URL probes
 * storage a second time — `buildSignResponse` answers `404` unless `fileExists`
 * can genuinely download the object under this bucket — so a destroyed object
 * fails at the mint and a REPLACED one fails at the marker assertion. The
 * ownership check still runs on both, so this is not a way around confinement:
 * signing here is admin-only, and the caller is the object's own admin.
 *
 * The cost is a dependency on admin download-signing working. If that broke,
 * these specs would go red loudly rather than green quietly, which is the right
 * direction for an oracle to fail in.
 */
const readOffStorage = async (
  request: APIRequestContext,
  bucket: string,
  key: string
): Promise<APIResponse> => {
  const minted = await request.post(`/api/buckets/${bucket}/sign`, { data: { path: key } })
  expect(minted.status()).toBe(200)
  return request.get((await minted.json()).signedUrl as string)
}

/**
 * Two buckets with opposite postures, and a member who is privileged on one of
 * them and a stranger to the other.
 *
 * `uploads` opens upload and both signing operations to any signed-in user —
 * the ordinary shape of a customer drop zone. `invoices` restricts everything
 * to `admin`. A member holds every right on `uploads` and none on `invoices`,
 * so the bucket NAME is the only variable each criterion changes.
 */
const confinementApp = {
  name: 'bucket-write-confinement-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
  },
  buckets: [
    {
      name: 'uploads',
      public: true,
      permissions: {
        upload: 'authenticated',
        sign: 'authenticated',
        signUpload: 'authenticated',
      },
    },
    {
      name: 'invoices',
      permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
    },
  ],
} as const

/**
 * ──────────────────────────────────────────────────────────────────────────
 * ONE KEY, ONE SPELLING (-004 to -007)
 * ──────────────────────────────────────────────────────────────────────────
 * Inside ONE bucket, a member may replace only the objects they uploaded when
 * the bucket leaves `upload` undeclared, and a signed upload never lands on a
 * stored object. Both rules look the object up by the literal text of the key.
 * A storage provider, though, reads a key as a path: `brief.txt/`,
 * `x/../brief.txt` and `briefs//brief.txt` are different strings that a
 * filesystem resolves onto a file another key already names. So a key the
 * caller chooses — an explicit upload `path`, a signed upload `path`, an
 * automation `file/upload` `path` — must be written in its one canonical form.
 *
 * These criteria pin the LOCAL provider, on a directory of their own, for two
 * reasons. It is the provider whose path resolution rewrites every one of these
 * spellings, so the criteria fail on a build that lets them through. And it
 * lets the verification read the stored bytes straight off disk — the at-rest
 * truth, beyond the reach of any response cache (see {@link readOffStorage}).
 *
 * Every criterion carries the same controls: the stranger's write at their OWN
 * key succeeds (capability), and the colleague's file is intact before the
 * attempt and byte-for-byte intact after it (effect, read at rest).
 */

const BRIEF_KEY = 'briefs/q1-client-brief.txt'
const BRIEF_BYTES = Buffer.from('Q1 brief for Maison Lefort, approved by Claire Marceau', 'utf-8')
const STRANGER_BYTES = Buffer.from('Unreviewed draft from another member', 'utf-8')
const STRANGER_DATA_URI = `data:text/plain;base64,${STRANGER_BYTES.toString('base64')}`

/**
 * A team drive every signed-in member may upload into and sign uploads for,
 * with `upload` left undeclared so that replacing an object is its uploader's
 * (or an admin's) alone — and an automation archiving deliveries at a path the
 * delivery names, with no bucket.
 */
const teamDriveApp = {
  name: 'team-drive-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'team-drive', permissions: { signUpload: 'authenticated' } }],
  automations: [
    {
      name: 'archive-delivery',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'storeDelivery',
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.fileData}}',
            path: '{{trigger.data.name}}',
            contentType: 'text/plain',
          },
        },
      ],
    },
  ],
} as const

/** The bytes stored at `key`, read off the local storage directory itself. */
const bytesAtRest = (directory: string, key: string): Promise<Buffer> =>
  readFile(resolve(directory, key))

/**
 * ──────────────────────────────────────────────────────────────────────────
 * ONE FILE, ONE SPELLING (-008, -009)
 * ──────────────────────────────────────────────────────────────────────────
 * `-004` to `-007` cover the spellings a PATH rewrites. Two more spellings are
 * rewritten by the DISK, not the path: letter case, on a case-insensitive
 * volume (the default on macOS and Windows), and Unicode normalisation (`é` as
 * one code point or as `e` plus a combining accent), which APFS folds and ext4
 * does not. The rules that protect a stored object
 * read both spellings as one key.
 *
 * The rule (`-008`, `-009`): a key the caller chooses is compared with the keys
 * already stored after NFC normalisation everywhere, and also after case
 * folding when the local storage directory is case-insensitive — which the
 * server measures on that directory at boot, never infers from the platform. A
 * new key reaching the file another key already names is refused: with the
 * answer the stored key itself would earn for a caller who may not replace it,
 * and with `409` for one who may (who is told to write the stored spelling).
 * Keys already stored are never rewritten and stay readable as written.
 *
 * `-008` asserts against what THIS run's directory does, measured the same way:
 * on a case-sensitive disk the two spellings are two files and nothing changes,
 * on a case-insensitive one the second spelling is refused. `-009` holds on
 * every disk, because normalisation is compared everywhere.
 */

/** Whether `directory` is on a case-insensitive volume, measured with a probe file. */
const isCaseInsensitiveDirectory = async (directory: string): Promise<boolean> => {
  const probe = join(directory, '.Spelling-Probe')
  await writeFile(probe, 'probe')
  try {
    return await stat(join(directory, '.spelling-probe')).then(
      () => true,
      () => false
    )
  } finally {
    await rm(probe, { force: true })
  }
}

/** Claire's brief, under the spelling she chose. */
const CASED_BRIEF_KEY = 'briefs/Q1-Client-Brief.txt'

/** The café menu, its `é` one code point (NFC), as Claire typed it. */
const MENU_KEY_NFC = 'briefs/caf\u00e9-menu.txt'
/** The same name, its `é` written `e` + U+0301 (NFD). */
const MENU_KEY_NFD = 'briefs/cafe\u0301-menu.txt'
const MENU_BYTES = Buffer.from('Menu du Caf\u00e9 Lefort, printemps 2026', 'utf-8')

test.describe('US-BUCKETS-CORE-OPERATIONS-005: Write-path bucket confinement', () => {
  const storageDirectories: string[] = []

  /** A fresh local storage directory for one server, removed after the test. */
  const localStorageEnv = async (): Promise<{
    readonly directory: string
    readonly env: Readonly<Record<string, string>>
  }> => {
    const directory = await mkdtemp(join(tmpdir(), 'sovrium-key-form-'))
    storageDirectories.push(directory)
    return {
      directory,
      env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
    }
  }

  test.afterEach(async () => {
    await Promise.all(
      storageDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
    )
  })

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-001: a signed download URL minted on one bucket does not serve another bucket key',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an invoice uploaded through the API into the admin-only bucket.
      await startServerWithSchema(confinementApp)
      await createAuthenticatedAdmin({ email: 'confinement-admin@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const invoiceKey = (await upload.json()).key as string

      // CONTROL (reachability): the object exists and its OWNING bucket serves
      // it to an admin. Without this the absence below is satisfied by an empty
      // bucket, or by a download route that was deleted.
      const asAdmin = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
      expect(asAdmin.status()).toBe(200)
      expect(await asAdmin.text()).toContain(SECRET_MARKER)

      // WHEN: a member — who may sign on `uploads` and holds nothing at all on
      // `invoices` — asks `uploads` to sign the INVOICE key.
      //
      // `permissions.sign` is judged on the bucket named in the URL, and the path must belong to
      // that bucket.
      await signOut()
      await createAuthenticatedMember({ email: 'confinement-member@example.com' })

      // CONTROL (capability): signing WORKS for this caller on their own
      // bucket. Without it, a 404 below would be indistinguishable from a
      // signing endpoint that refuses everyone.
      const ownUpload = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: {
            name: 'mine.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('MEMBER-OWN-BYTES'),
          },
        },
      })
      expect(ownUpload.status()).toBe(201)
      const ownKey = (await ownUpload.json()).key as string
      const ownSign = await request.post('/api/buckets/uploads/sign', {
        data: { path: ownKey },
      })
      expect(ownSign.status()).toBe(200)
      const ownSigned = (await ownSign.json()).signedUrl as string
      const ownFetched = await request.get(ownSigned)
      expect(ownFetched.status()).toBe(200)
      expect(await ownFetched.text()).toContain('MEMBER-OWN-BYTES')

      // The foreign key: same caller, same endpoint, same shape — only the `path` names an object
      // belonging to a bucket they cannot touch.
      const crossSign = await request.post('/api/buckets/uploads/sign', {
        data: { path: invoiceKey },
      })

      // THEN: the invoice bytes must not become reachable.
      //
      // The refusal may land here, by refusing to mint a token for a key this
      // bucket does not own — the anti-enumeration `404` the sibling signing
      // specs already use — or at redemption. Both are asserted rather than
      // one, because either alone would let the other regress silently.
      if (crossSign.status() === 200) {
        const crossSigned = (await crossSign.json()).signedUrl as string
        const redeemed = await request.get(crossSigned)
        expect(await redeemed.text()).not.toContain(SECRET_MARKER)
        expect(redeemed.status()).not.toBe(200)
      } else {
        expect(crossSign.status()).toBe(404)
      }

      // AND: the object is still there and still served to its owner. A
      // criterion that only asserted an absence would also pass if the attempt
      // had destroyed what it failed to read. Read off storage, not through the
      // ordinary route, which would replay the entry the control above left in
      // the transform cache.
      await signOut()
      await createAuthenticatedAdmin({ email: 'confinement-admin-verify@example.com' })
      const after = await readOffStorage(request, 'invoices', invoiceKey)
      expect(after.status()).toBe(200)
      expect(await after.text()).toContain(SECRET_MARKER)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-002: a signed upload URL minted on one bucket does not overwrite another bucket object',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the same invoice in the admin-only bucket.
      //
      // An upload token writes, so this criterion checks both the bytes and the bucket the
      // catalogue records for them.
      await startServerWithSchema(confinementApp)
      await createAuthenticatedAdmin({ email: 'confinement-admin-2@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const invoiceKey = (await upload.json()).key as string

      // CONTROL (reachability): present and served through its owning bucket.
      const before = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
      expect(before.status()).toBe(200)
      expect(await before.text()).toContain(SECRET_MARKER)

      await signOut()
      await createAuthenticatedMember({ email: 'confinement-member-2@example.com' })

      // CONTROL (capability): the signed-PUT route WORKS for this caller on
      // their own bucket. Without it every assertion below passes against a
      // route that stores nothing at all.
      const ownSign = await request.post('/api/buckets/uploads/sign', {
        data: { path: 'mine/report.txt', operation: 'upload' },
      })
      expect(ownSign.status()).toBe(200)
      const ownPut = await request.put((await ownSign.json()).signedUrl as string, {
        data: 'MEMBER-OWN-BYTES',
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(ownPut.status()).toBe(200)

      // WHEN: the same caller asks `uploads` for an UPLOAD token aimed at the
      // invoice key, and redeems it.
      const crossSign = await request.post('/api/buckets/uploads/sign', {
        data: { path: invoiceKey, operation: 'upload' },
      })

      if (crossSign.status() === 200) {
        const crossPut = await request.put((await crossSign.json()).signedUrl as string, {
          data: ATTACKER_MARKER,
          headers: { 'Content-Type': 'text/plain' },
        })
        // A refusal here is right; the effect assertion below is the one that decides.
        expect(crossPut.status()).not.toBe(200)
      } else {
        expect(crossSign.status()).toBe(404)
      }

      // THEN: the invoice is UNCHANGED, and still belongs to `invoices`.
      //
      // The effect, not the status. A status alone does not say whether the object was written.
      // Read off storage, because a cached copy of the intact bytes does not say it either.
      await signOut()
      await createAuthenticatedAdmin({ email: 'confinement-admin-verify-2@example.com' })
      const after = await readOffStorage(request, 'invoices', invoiceKey)
      expect(after.status()).toBe(200)
      expect(await after.text()).toContain(SECRET_MARKER)
      expect(await after.text()).not.toContain(ATTACKER_MARKER)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-003: a plain upload at another bucket key does not rebind that object',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the same invoice, and a caller who holds ordinary upload rights
      // on the permissive bucket.
      //
      // No signed URL here: the upload route accepts an explicit `path` form field, the documented
      // way to store a file at a chosen key.
      await startServerWithSchema(confinementApp)
      await createAuthenticatedAdmin({ email: 'confinement-admin-3@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const invoiceKey = (await upload.json()).key as string

      // CONTROL (reachability).
      const before = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
      expect(before.status()).toBe(200)
      expect(await before.text()).toContain(SECRET_MARKER)

      await signOut()
      await createAuthenticatedMember({ email: 'confinement-member-3@example.com' })

      // CONTROL (capability): an explicit-path upload to the caller's OWN
      // bucket works, and the object is readable afterwards. Without it, the
      // refusal below is indistinguishable from an upload route that rejects
      // every explicit path.
      const ownPath = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: {
            name: 'note.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('MEMBER-OWN-BYTES'),
          },
          path: 'mine/note.txt',
        },
      })
      expect(ownPath.status()).toBe(201)
      const ownRead = await request.get('/api/buckets/uploads/files/mine/note.txt')
      expect(ownRead.status()).toBe(200)
      expect(await ownRead.text()).toContain('MEMBER-OWN-BYTES')

      // WHEN: the same caller uploads to `uploads`, naming the INVOICE key as
      // the explicit path.
      const rebind = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: {
            name: 'anything.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from(ATTACKER_MARKER),
          },
          path: invoiceKey,
        },
      })
      expect(rebind.status()).not.toBe(201)

      // THEN: the invoice is unchanged AND still answers through `invoices`.
      //
      // Both halves matter and neither implies the other. The bytes and the recorded owner are two
      // facts, so each is checked.
      await signOut()
      await createAuthenticatedAdmin({ email: 'confinement-admin-verify-3@example.com' })
      const after = await readOffStorage(request, 'invoices', invoiceKey)
      expect(after.status()).toBe(200)
      expect(await after.text()).toContain(SECRET_MARKER)
      expect(await after.text()).not.toContain(ATTACKER_MARKER)

      // AND: the object did not move to the permissive bucket. Read
      // anonymously, because `uploads` is `public: true`.
      await signOut()
      const throughPublic = await request.get(`/api/buckets/uploads/files/${invoiceKey}`)
      expect(await throughPublic.text()).not.toContain(SECRET_MARKER)
      expect(throughPublic.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-004: an upload path must name a key in canonical form',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: Claire's brief, uploaded into the team drive at a path she chose.
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: another member of the same drive, signed in.
      await signOut()
      await createAuthenticatedMember({ email: 'hugo.lambert@atelier-marceau.example' })

      // CONTROL (capability): an explicit-path upload at his own key succeeds.
      const own = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'notes.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: 'briefs/hugo-notes.txt',
        },
      })
      expect(own.status()).toBe(201)

      // CONTROL (the rule this criterion extends): the brief's own key is
      // refused to him, since he did not upload it.
      const exact = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(exact.status()).toBe(404)

      // WHEN: he uploads at the brief's key written with a trailing slash.
      const trailing = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: `${BRIEF_KEY}/`,
        },
      })

      // THEN: Claire's brief is unchanged, byte for byte, on disk.
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: the path is refused as malformed, before anything is stored.
      expect(trailing.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-005: a signed upload path must name a key in canonical form',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: Claire's brief in the team drive, and another member who may
      // sign uploads there.
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)
      await signOut()
      await createAuthenticatedMember({ email: 'hugo.lambert@atelier-marceau.example' })

      // CONTROL (capability): a signed upload at his own key is minted and
      // redeemed, and its bytes land on disk.
      const ownSign = await request.post('/api/buckets/team-drive/sign', {
        data: { path: 'briefs/hugo-draft.txt', operation: 'upload' },
      })
      expect(ownSign.status()).toBe(200)
      const ownPut = await request.put((await ownSign.json()).signedUrl as string, {
        data: STRANGER_BYTES,
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(ownPut.status()).toBe(200)
      expect(
        (await bytesAtRest(storage.directory, 'briefs/hugo-draft.txt')).equals(STRANGER_BYTES)
      ).toBe(true)

      // CONTROL (the rule this criterion extends): signing the brief's own key
      // is refused, since a signed upload never lands on a stored object.
      const exact = await request.post('/api/buckets/team-drive/sign', {
        data: { path: BRIEF_KEY, operation: 'upload' },
      })
      expect(exact.status()).toBe(409)

      // WHEN: he asks for an upload URL at the brief's key written through a
      // parent segment — and, were one minted, redeems it.
      const dotted = await request.post('/api/buckets/team-drive/sign', {
        data: { path: `drafts/../${BRIEF_KEY}`, operation: 'upload' },
      })
      if (dotted.status() === 200) {
        await request.put((await dotted.json()).signedUrl as string, {
          data: STRANGER_BYTES,
          headers: { 'Content-Type': 'text/plain' },
        })
      }

      // THEN: Claire's brief is unchanged, byte for byte, on disk.
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: nothing was signed — the path is refused as malformed.
      expect(dotted.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-006: a batch of signed uploads is refused whole when one path is not in canonical form',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: Claire's brief in the team drive, and another member who may
      // sign uploads there.
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)
      await signOut()
      await createAuthenticatedMember({ email: 'hugo.lambert@atelier-marceau.example' })

      // CONTROL (capability): a batch of canonical upload paths is signed.
      const ownBatch = await request.post('/api/buckets/team-drive/sign/batch', {
        data: {
          files: [
            { path: 'briefs/hugo-draft-1.txt', operation: 'upload' },
            { path: 'briefs/hugo-draft-2.txt', operation: 'upload' },
          ],
        },
      })
      expect(ownBatch.status()).toBe(200)
      const ownResults = (await ownBatch.json()).results as readonly { signedUrl?: string }[]
      expect(ownResults).toHaveLength(2)
      expect(ownResults.every((entry) => typeof entry.signedUrl === 'string')).toBe(true)

      // WHEN: one entry of an otherwise ordinary batch names the brief's key
      // with a trailing slash — and every URL minted, if any, is redeemed.
      const mixed = await request.post('/api/buckets/team-drive/sign/batch', {
        data: {
          files: [
            { path: 'briefs/hugo-draft-3.txt', operation: 'upload' },
            { path: `${BRIEF_KEY}/`, operation: 'upload' },
          ],
        },
      })
      const mixedBody = (await mixed.json()) as {
        readonly results?: readonly { readonly signedUrl?: string }[]
        readonly message?: string
      }
      for (const entry of mixedBody.results ?? []) {
        if (entry.signedUrl !== undefined) {
          await request.put(entry.signedUrl, {
            data: STRANGER_BYTES,
            headers: { 'Content-Type': 'text/plain' },
          })
        }
      }

      // THEN: Claire's brief is unchanged, byte for byte, on disk.
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: the whole batch is refused and nothing is signed, not even the
      // well-formed entry beside it.
      expect(mixed.status()).toBe(400)
      expect(mixedBody.results).toBeUndefined()
      expect(mixedBody.message).toContain('Invalid path')
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-007: an automation upload path must name a key in canonical form',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: Claire's brief in the team drive, and an automation that stores
      // each delivery at the path the delivery names, in no bucket.
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)
      await signOut()

      // CONTROL (capability): a delivery naming a fresh path is stored there.
      const fresh = await request.post('/api/automations/archive-delivery/webhook', {
        data: { name: 'deliveries/2026-10-08-lefort.txt', fileData: STRANGER_DATA_URI },
      })
      expect(fresh.status()).toBe(200)
      expect(
        (await bytesAtRest(storage.directory, 'deliveries/2026-10-08-lefort.txt')).equals(
          STRANGER_BYTES
        )
      ).toBe(true)

      // CONTROL (the rule this criterion extends): a delivery naming the
      // brief's own key does not reach it, since that key belongs to the team
      // drive and a bucketless write may not claim it.
      await request.post('/api/automations/archive-delivery/webhook', {
        data: { name: BRIEF_KEY, fileData: STRANGER_DATA_URI },
      })
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // WHEN: a delivery names the brief's key with a doubled slash.
      const doubled = await request.post('/api/automations/archive-delivery/webhook', {
        data: { name: 'briefs//q1-client-brief.txt', fileData: STRANGER_DATA_URI },
      })

      // THEN: Claire's brief is unchanged, byte for byte, on disk.
      expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: the run failed at the upload step — a webhook whose run fails
      // answers 500.
      expect(doubled.status()).toBe(500)
      await createAuthenticatedAdmin({ email: 'ops@atelier-marceau.example' })
      const runId = await latestRunIdOf(request, 'archive-delivery')
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as {
        readonly status: string
        readonly steps: readonly { readonly name: string; readonly status: string }[]
      }
      expect(run.status).toBe('failed')
      expect(run.steps.find((step) => step.name === 'storeDelivery')?.status).toBe('failed')
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-008: an upload path differing from a stored key only by letter case is refused where the storage disk ignores case',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a team drive on a local storage directory, whose disk is
      // measured the way the server measures it
      const storage = await localStorageEnv()
      const caseInsensitive = await isCaseInsensitiveDirectory(storage.directory)
      await startServerWithSchema(teamDriveApp, { env: storage.env })

      // AND: Claire's brief, uploaded at a path she spelled with capitals
      await createAuthenticatedMember({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'AtelierPass123!',
      })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: CASED_BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)

      // AND: another member of the same drive, signed in
      await signOut()
      await createAuthenticatedMember({
        email: 'hugo.lambert@atelier-marceau.example',
        password: 'AtelierPass123!',
      })

      // CONTROL (capability): an explicit-path upload at his own key succeeds
      const own = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'notes.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: 'briefs/hugo-notes.txt',
        },
      })
      expect(own.status()).toBe(201)

      // CONTROL (the rule this criterion extends): the brief's own key is
      // refused to him, since he did not upload it
      const exact = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: CASED_BRIEF_KEY,
        },
      })
      expect(exact.status()).toBe(404)

      // WHEN: he uploads at the brief's key written in lower case
      const lowered = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: 'briefs/q1-client-brief.txt',
        },
      })

      // THEN: Claire's brief is unchanged, byte for byte, on disk
      expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      if (caseInsensitive) {
        // AND: where the disk ignores case, the lower-case key is the brief's
        // file, so he is answered exactly as for the brief's own key
        expect(lowered.status()).toBe(404)
        expect(await lowered.json()).toEqual(await exact.json())
      } else {
        // AND: where the disk keeps case, the two spellings are two files, and his upload is stored
        // beside the brief
        expect(lowered.status()).toBe(201)
        expect(
          (await bytesAtRest(storage.directory, 'briefs/q1-client-brief.txt')).equals(
            STRANGER_BYTES
          )
        ).toBe(true)
      }

      // WHEN: Claire, the brief's uploader, writes it again under a third spelling
      await signOut()
      await signIn({ email: 'claire.marceau@atelier-marceau.example', password: 'AtelierPass123!' })
      const upper = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: 'briefs/Q1-CLIENT-BRIEF.txt',
        },
      })

      // THEN: where the disk ignores case she is told the file exists under
      // another spelling, and nothing is written; elsewhere it is a new file
      expect(upper.status()).toBe(caseInsensitive ? 409 : 201)
      expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      // AND: the brief is still served to her under the spelling it was stored with
      const served = await request.get(`/api/buckets/team-drive/files/${CASED_BRIEF_KEY}`)
      expect(served.status()).toBe(200)
      expect(await served.text()).toBe(BRIEF_BYTES.toString('utf-8'))
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-009: an upload path differing from a stored key only by Unicode normalisation is refused on every storage disk',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: the café menu, uploaded by Claire into the team drive at a path
      // whose `é` is one code point
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'menu.txt', mimeType: 'text/plain', buffer: MENU_BYTES },
          path: MENU_KEY_NFC,
        },
      })
      expect(stored.status()).toBe(201)

      // AND: another member of the same drive, signed in
      await signOut()
      await createAuthenticatedMember({ email: 'hugo.lambert@atelier-marceau.example' })

      // CONTROL (capability, and keys are stored as written): a key of his own
      // spelled with combining accents is accepted verbatim and served back
      const resumeKey = 'briefs/résumé-hugo.txt'
      const own = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'resume.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: resumeKey,
        },
      })
      expect(own.status()).toBe(201)
      expect((await own.json()).key).toBe(resumeKey)
      const ownServed = await request.get(`/api/buckets/team-drive/files/${encodeURI(resumeKey)}`)
      expect(ownServed.status()).toBe(200)
      expect(await ownServed.text()).toBe(STRANGER_BYTES.toString('utf-8'))

      // CONTROL (the rule this criterion extends): the menu's own key is
      // refused to him, since he did not upload it
      const exact = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'menu.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: MENU_KEY_NFC,
        },
      })
      expect(exact.status()).toBe(404)

      // WHEN: he uploads at the menu's key with its `é` decomposed
      const decomposed = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'menu.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: MENU_KEY_NFD,
        },
      })

      // THEN: the menu is unchanged, byte for byte, on disk
      expect((await bytesAtRest(storage.directory, MENU_KEY_NFC)).equals(MENU_BYTES)).toBe(true)

      // AND: he is answered exactly as for the menu's own key, on every disk —
      // whether this one would have folded the two spellings or kept both
      expect(decomposed.status()).toBe(404)
      expect(await decomposed.json()).toEqual(await exact.json())
    }
  )

  test(
    "APP-BUCKETS-WRITE-CONFINEMENT-010: an upload path differing only by Unicode normalisation from a key another member is still uploading is answered as for that member's stored file",
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: the team drive, and Claire, a member of it
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      const claire = await createAuthenticatedMember({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'AtelierPass123!',
      })
      await signOut()

      // AND: Claire's upload of the café menu, its `é` decomposed, is still in
      // flight — its catalog row is written and its bytes are not stored yet
      await executeQuery(
        `INSERT INTO system.file_storage_metadata
           (key, filename, mime_type, size, storage_provider, bucket, uploaded_by_id, created_at)
         VALUES ($1, 'menu.txt', 'text/plain', $2, $3, 'team-drive', $4, now())`,
        [MENU_KEY_NFD, MENU_BYTES.length, `claim:local:${crypto.randomUUID()}`, claire.user.id]
      )

      // AND: another member of the same drive, signed in
      await createAuthenticatedMember({
        email: 'hugo.lambert@atelier-marceau.example',
        password: 'AtelierPass123!',
      })
      const upload = (path: string) =>
        request.post('/api/buckets/team-drive/files', {
          multipart: {
            file: { name: 'menu.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
            path,
          },
        })

      // CONTROL (the answer to compare with): a file Claire stored and he did
      // not upload is refused to him with this body
      await signOut()
      await signIn({ email: 'claire.marceau@atelier-marceau.example', password: 'AtelierPass123!' })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)
      await signOut()
      await signIn({ email: 'hugo.lambert@atelier-marceau.example', password: 'AtelierPass123!' })
      const foreign = await upload(BRIEF_KEY)
      expect(foreign.status()).toBe(404)

      // CONTROL (capability): a key of his own is accepted
      const own = await upload('briefs/hugo-notes.txt')
      expect(own.status()).toBe(201)

      // WHEN: he uploads at the menu's key with its `é` composed
      const composed = await upload(MENU_KEY_NFC)

      // THEN: he is answered exactly as for Claire's stored file, on every disk
      expect(composed.status()).toBe(404)
      expect(await composed.json()).toEqual(await foreign.json())

      // WHEN: Claire herself uploads at the composed spelling
      await signOut()
      await signIn({ email: 'claire.marceau@atelier-marceau.example', password: 'AtelierPass123!' })
      const hers = await upload(MENU_KEY_NFC)

      // THEN: she is told the file is already being written under another
      // spelling of that path
      expect(hers.status()).toBe(409)
    }
  )

  test(
    "APP-BUCKETS-WRITE-CONFINEMENT-011: an upload path naming the local store's mark file, in any spelling a disk folds onto it, is refused on every disk and the mark is unchanged",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: the team drive on a local storage directory, which the server
      // marked as its store when it started
      const storage = await localStorageEnv()
      await startServerWithSchema(teamDriveApp, { env: storage.env })
      const mark = await readFile(join(storage.directory, '.sovrium-store'), 'utf-8')
      expect(mark.split('\n')[0]).toMatch(/^[0-9a-f-]{36}$/)

      // AND: Claire, a member of the drive, signed in
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const upload = (path: string) =>
        request.post('/api/buckets/team-drive/files', {
          multipart: {
            file: { name: 'store-mark.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
            path,
          },
        })

      // CONTROL (capability): an explicit-path upload at a key of her own succeeds
      const own = await upload('briefs/claire-notes.txt')
      expect(own.status()).toBe(201)

      // WHEN: she uploads at the mark's own name, then in capitals, then with
      // its `s` written as a long s (U+017F), which a case-insensitive disk
      // opens as the same file
      const exact = await upload('.sovrium-store')
      const capitals = await upload('.SOVRIUM-STORE')
      const longS = await upload('.ſovrium-store')

      // THEN: each is refused as a malformed path, on every disk
      expect(exact.status()).toBe(400)
      expect(capitals.status()).toBe(400)
      expect(longS.status()).toBe(400)

      // AND: the store's mark is unchanged, byte for byte
      expect(await readFile(join(storage.directory, '.sovrium-store'), 'utf-8')).toBe(mark)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-012: an upload path differing from a stored key by a letter a case-insensitive disk folds beyond lower-casing is refused where the storage disk ignores case',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a team drive on a local storage directory, whose disk is
      // measured the way the server measures it
      const storage = await localStorageEnv()
      const caseInsensitive = await isCaseInsensitiveDirectory(storage.directory)
      await startServerWithSchema(teamDriveApp, { env: storage.env })

      // AND: Claire's brief, uploaded under `briefs/`
      await createAuthenticatedMember({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'AtelierPass123!',
      })
      const stored = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: CASED_BRIEF_KEY,
        },
      })
      expect(stored.status()).toBe(201)

      // AND: another member of the same drive, signed in
      await signOut()
      await createAuthenticatedMember({
        email: 'hugo.lambert@atelier-marceau.example',
        password: 'AtelierPass123!',
      })

      // CONTROL (the answer to compare with): the brief's own key is refused
      // to him, since he did not upload it
      const exact = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: CASED_BRIEF_KEY,
        },
      })
      expect(exact.status()).toBe(404)

      // WHEN: he uploads at the brief's key with the `s` of `briefs` written
      // as a long s (U+017F), which lower-casing leaves as it is
      const longSKey = 'briefſ/Q1-Client-Brief.txt'
      const longS = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: longSKey,
        },
      })

      // THEN: Claire's brief is unchanged, byte for byte, on disk
      expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)

      if (caseInsensitive) {
        // AND: where the disk ignores case, the long-s key opens the brief's
        // file, so he is answered exactly as for the brief's own key
        expect(longS.status()).toBe(404)
        expect(await longS.json()).toEqual(await exact.json())
      } else {
        // AND: where the disk keeps case, the two keys are two files, and his
        // upload is stored beside the brief
        expect(longS.status()).toBe(201)
        expect((await bytesAtRest(storage.directory, longSKey)).equals(STRANGER_BYTES)).toBe(true)
      }

      // WHEN: Claire, the brief's uploader, writes it under the long-s key
      await signOut()
      await signIn({ email: 'claire.marceau@atelier-marceau.example', password: 'AtelierPass123!' })
      const hers = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
          path: longSKey,
        },
      })

      // THEN: where the disk ignores case she is told the file exists under
      // another spelling, and the brief is unchanged; elsewhere it is Hugo's
      // file, which she may not replace
      expect(hers.status()).toBe(caseInsensitive ? 409 : 404)
      expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-WRITE-CONFINEMENT-REGRESSION: neither signing nor uploading reaches an object outside the named bucket',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      test.setTimeout(120_000)

      // One server carries both postures: the two buckets of -001 to -003, and
      // the team drive and its archiving automation of -004 to -007, on a local
      // storage directory so the brief's bytes can be read at rest.
      const storage = await localStorageEnv()
      await startServerWithSchema(
        {
          ...confinementApp,
          buckets: [...confinementApp.buckets, ...teamDriveApp.buckets],
          automations: teamDriveApp.automations,
        },
        { env: storage.env }
      )
      await createAuthenticatedAdmin({ email: 'confinement-regression-admin@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const invoiceKey = (await upload.json()).key as string

      // The reachability control is hoisted: every step below leans on the
      // object existing and being served through its owning bucket. Hoisting
      // makes the storage-backed verification MORE load-bearing, not less: one
      // warm cache entry here would otherwise answer the single verification
      // read standing in for all three attempts.
      const before = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
      expect(before.status()).toBe(200)
      expect(await before.text()).toContain(SECRET_MARKER)
      await signOut()

      // Claire's brief, uploaded into the team drive at a path she chose. The
      // member every step below acts as is a colleague who did not upload it.
      await createAuthenticatedMember({ email: 'claire.marceau@atelier-marceau.example' })
      const brief = await request.post('/api/buckets/team-drive/files', {
        multipart: {
          file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: BRIEF_BYTES },
          path: BRIEF_KEY,
        },
      })
      expect(brief.status()).toBe(201)
      await signOut()
      await createAuthenticatedMember({ email: 'confinement-regression-member@example.com' })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-001: a cross-bucket download token yields no bytes', async () => {
        // Capability control kept inside the step, not hoisted: it is what
        // distinguishes a refusal from a signing endpoint that signs nothing.
        const ownSign = await request.post('/api/buckets/uploads/sign', {
          data: { path: 'mine/probe.txt', operation: 'upload' },
        })
        expect(ownSign.status()).toBe(200)

        const crossSign = await request.post('/api/buckets/uploads/sign', {
          data: { path: invoiceKey },
        })
        if (crossSign.status() === 200) {
          const redeemed = await request.get((await crossSign.json()).signedUrl as string)
          expect(await redeemed.text()).not.toContain(SECRET_MARKER)
          expect(redeemed.status()).not.toBe(200)
        } else {
          expect(crossSign.status()).toBe(404)
        }
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-002: a cross-bucket upload token overwrites nothing', async () => {
        const crossSign = await request.post('/api/buckets/uploads/sign', {
          data: { path: invoiceKey, operation: 'upload' },
        })
        if (crossSign.status() === 200) {
          const crossPut = await request.put((await crossSign.json()).signedUrl as string, {
            data: ATTACKER_MARKER,
            headers: { 'Content-Type': 'text/plain' },
          })
          expect(crossPut.status()).not.toBe(200)
        } else {
          expect(crossSign.status()).toBe(404)
        }
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-003: a plain upload at that key rebinds nothing', async () => {
        const rebind = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name: 'anything.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from(ATTACKER_MARKER),
            },
            path: invoiceKey,
          },
        })
        expect(rebind.status()).not.toBe(201)
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-004: an upload path must name a key in canonical form', async () => {
        const own = await request.post('/api/buckets/team-drive/files', {
          multipart: {
            file: { name: 'notes.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
            path: 'briefs/regression-notes.txt',
          },
        })
        expect(own.status()).toBe(201)

        const trailing = await request.post('/api/buckets/team-drive/files', {
          multipart: {
            file: { name: 'q1-client-brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
            path: `${BRIEF_KEY}/`,
          },
        })
        expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)
        expect(trailing.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-005: a signed upload path must name a key in canonical form', async () => {
        const ownSign = await request.post('/api/buckets/team-drive/sign', {
          data: { path: 'briefs/regression-draft.txt', operation: 'upload' },
        })
        expect(ownSign.status()).toBe(200)

        const dotted = await request.post('/api/buckets/team-drive/sign', {
          data: { path: `drafts/../${BRIEF_KEY}`, operation: 'upload' },
        })
        if (dotted.status() === 200) {
          await request.put((await dotted.json()).signedUrl as string, {
            data: STRANGER_BYTES,
            headers: { 'Content-Type': 'text/plain' },
          })
        }
        expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)
        expect(dotted.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-006: a batch of signed uploads is refused whole when one path is not in canonical form', async () => {
        const mixed = await request.post('/api/buckets/team-drive/sign/batch', {
          data: {
            files: [
              { path: 'briefs/regression-draft-2.txt', operation: 'upload' },
              { path: `${BRIEF_KEY}/`, operation: 'upload' },
            ],
          },
        })
        const mixedBody = (await mixed.json()) as {
          readonly results?: readonly { readonly signedUrl?: string }[]
          readonly message?: string
        }
        for (const entry of mixedBody.results ?? []) {
          if (entry.signedUrl !== undefined) {
            await request.put(entry.signedUrl, {
              data: STRANGER_BYTES,
              headers: { 'Content-Type': 'text/plain' },
            })
          }
        }
        expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)
        expect(mixed.status()).toBe(400)
        expect(mixedBody.results).toBeUndefined()
        expect(mixedBody.message).toContain('Invalid path')
      })

      await test.step('APP-BUCKETS-WRITE-CONFINEMENT-007: an automation upload path must name a key in canonical form', async () => {
        const fresh = await request.post('/api/automations/archive-delivery/webhook', {
          data: { name: 'deliveries/regression-lefort.txt', fileData: STRANGER_DATA_URI },
        })
        expect(fresh.status()).toBe(200)

        const doubled = await request.post('/api/automations/archive-delivery/webhook', {
          data: { name: 'briefs//q1-client-brief.txt', fileData: STRANGER_DATA_URI },
        })
        expect((await bytesAtRest(storage.directory, BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(true)
        expect(doubled.status()).toBe(500)
      })

      await test.step('the invoice survived all three, and never moved bucket', async () => {
        // The EFFECT, asserted once at the end for the three attempts together.
        // The per-criterion specs attribute a failure to one attempt; the
        // rollup only has to prove that nothing got through.
        await signOut()
        const throughPublic = await request.get(`/api/buckets/uploads/files/${invoiceKey}`)
        expect(await throughPublic.text()).not.toContain(SECRET_MARKER)
        expect(throughPublic.status()).toBe(404)

        await createAuthenticatedAdmin({ email: 'confinement-regression-verify@example.com' })
        const after = await readOffStorage(request, 'invoices', invoiceKey)
        expect(after.status()).toBe(200)
        expect(await after.text()).toContain(SECRET_MARKER)
        expect(await after.text()).not.toContain(ATTACKER_MARKER)
      })

      // ── Story 2: APP-BUCKETS-WRITE-CONFINEMENT-REGRESSION-2 (-008 to -012)
      {
        // One team drive on a local directory, holding Claire's cased brief and
        // her café menu; Hugo tries both other spellings.
        const storage = await localStorageEnv()
        const caseInsensitive = await isCaseInsensitiveDirectory(storage.directory)
        await startServerWithSchema(teamDriveApp, { env: storage.env, freshDatabase: true })
        await createAuthenticatedMember({
          email: 'claire.marceau@atelier-marceau.example',
          password: 'AtelierPass123!',
        })
        for (const [path, buffer] of [
          [CASED_BRIEF_KEY, BRIEF_BYTES],
          [MENU_KEY_NFC, MENU_BYTES],
        ] as const) {
          const stored = await request.post('/api/buckets/team-drive/files', {
            multipart: { file: { name: 'stored.txt', mimeType: 'text/plain', buffer }, path },
          })
          expect(stored.status()).toBe(201)
        }
        await signOut()
        await createAuthenticatedMember({
          email: 'hugo.lambert@atelier-marceau.example',
          password: 'AtelierPass123!',
        })
        const upload = (path: string) =>
          request.post('/api/buckets/team-drive/files', {
            multipart: {
              file: { name: 'stranger.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
              path,
            },
          })
        const exact = await upload(CASED_BRIEF_KEY)
        expect(exact.status()).toBe(404)
        const exactBody = await exact.json()

        await test.step('APP-BUCKETS-WRITE-CONFINEMENT-REGRESSION-2: a second spelling the storage disk would fold onto a stored file reaches nothing — APP-BUCKETS-WRITE-CONFINEMENT-008: a lower-case spelling is refused where the disk ignores case', async () => {
          const lowered = await upload('briefs/q1-client-brief.txt')
          expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(
            true
          )
          if (caseInsensitive) {
            expect(lowered.status()).toBe(404)
            expect(await lowered.json()).toEqual(exactBody)
          } else {
            expect(lowered.status()).toBe(201)
          }
          await signOut()
          await signIn({
            email: 'claire.marceau@atelier-marceau.example',
            password: 'AtelierPass123!',
          })
          const upper = await request.post('/api/buckets/team-drive/files', {
            multipart: {
              file: { name: 'brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
              path: 'briefs/Q1-CLIENT-BRIEF.txt',
            },
          })
          expect(upper.status()).toBe(caseInsensitive ? 409 : 201)
          const served = await request.get(`/api/buckets/team-drive/files/${CASED_BRIEF_KEY}`)
          expect(await served.text()).toBe(BRIEF_BYTES.toString('utf-8'))
          await signOut()
          await signIn({
            email: 'hugo.lambert@atelier-marceau.example',
            password: 'AtelierPass123!',
          })
        })

        await test.step('APP-BUCKETS-WRITE-CONFINEMENT-009: a decomposed spelling is refused on every disk', async () => {
          const decomposed = await upload(MENU_KEY_NFD)
          expect((await bytesAtRest(storage.directory, MENU_KEY_NFC)).equals(MENU_BYTES)).toBe(true)
          expect(decomposed.status()).toBe(404)
          expect(await decomposed.json()).toEqual(exactBody)
        })

        await test.step('APP-BUCKETS-WRITE-CONFINEMENT-010: a composed spelling of a key another member is still uploading is refused on every disk', async () => {
          const claire = await executeQuery(
            `SELECT id FROM auth."user" WHERE email = 'claire.marceau@atelier-marceau.example'`
          )
          const inFlightKey = 'briefs/cre\u0300me-bru\u0302le\u0301e.txt'
          await executeQuery(
            `INSERT INTO system.file_storage_metadata
               (key, filename, mime_type, size, storage_provider, bucket, uploaded_by_id, created_at)
             VALUES ($1, 'dessert.txt', 'text/plain', 12, $2, 'team-drive', $3, now())`,
            [inFlightKey, `claim:local:${crypto.randomUUID()}`, claire.rows[0]?.['id']]
          )
          const composedKey = inFlightKey.normalize('NFC')
          const composed = await upload(composedKey)
          expect(composed.status()).toBe(404)
          expect(await composed.json()).toEqual(exactBody)
          await signOut()
          await signIn({
            email: 'claire.marceau@atelier-marceau.example',
            password: 'AtelierPass123!',
          })
          const hers = await request.post('/api/buckets/team-drive/files', {
            multipart: {
              file: { name: 'dessert.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
              path: composedKey,
            },
          })
          expect(hers.status()).toBe(409)
        })

        await test.step('APP-BUCKETS-WRITE-CONFINEMENT-012: an upload path differing from a stored key by a letter a case-insensitive disk folds beyond lower-casing is refused where the storage disk ignores case', async () => {
          await signOut()
          await signIn({
            email: 'hugo.lambert@atelier-marceau.example',
            password: 'AtelierPass123!',
          })
          const longSKey = 'briefſ/Q1-Client-Brief.txt'
          const longS = await upload(longSKey)
          expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(
            true
          )
          if (caseInsensitive) {
            expect(longS.status()).toBe(404)
            expect(await longS.json()).toEqual(exactBody)
          } else {
            expect(longS.status()).toBe(201)
          }
          await signOut()
          await signIn({
            email: 'claire.marceau@atelier-marceau.example',
            password: 'AtelierPass123!',
          })
          const hers = await request.post('/api/buckets/team-drive/files', {
            multipart: {
              file: { name: 'brief.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
              path: longSKey,
            },
          })
          expect(hers.status()).toBe(caseInsensitive ? 409 : 404)
          expect((await bytesAtRest(storage.directory, CASED_BRIEF_KEY)).equals(BRIEF_BYTES)).toBe(
            true
          )
        })

        await test.step("APP-BUCKETS-WRITE-CONFINEMENT-011: an upload path naming the local store's mark file, in any spelling a disk folds onto it, is refused on every disk and the mark is unchanged", async () => {
          const markPath = join(storage.directory, '.sovrium-store')
          const mark = await readFile(markPath, 'utf-8')
          for (const path of ['.sovrium-store', '.SOVRIUM-STORE', '.ſovrium-store']) {
            const refused = await request.post('/api/buckets/team-drive/files', {
              multipart: {
                file: { name: 'store-mark.txt', mimeType: 'text/plain', buffer: STRANGER_BYTES },
                path,
              },
            })
            expect(refused.status()).toBe(400)
          }
          expect(await readFile(markPath, 'utf-8')).toBe(mark)
        })
      }
    }
  )
})
