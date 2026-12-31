/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for attachment columns inside a row template
 *
 * Source: src/presentation/render/resolve/data-source-rows.ts
 * User Story: US-PAGES-DATA-COMPONENTS-ROW-TEMPLATE-ATTACHMENTS
 *
 * Atelier Marceau mirrors its LinkedIn inbox into `messages`. The inbox page lists the messages and
 * shows each one's file: `$record.attachment` prints an address the browser can open, and the
 * presence flags read an attachment column.
 *
 * `-005` guards the presence flags: resolving the token to an address must not move what the gate
 * reads.
 *
 * ORACLE. An address is proven by FETCHING it and comparing the bytes, never by its shape alone: a
 * link that looks signed but answers 404 serves nobody. Every absence (`-004`) is paired with the
 * same page showing the file to a reader who may read it.
 */

/** A 1×1 PNG: real image bytes, so the `image` child has something to draw. */
const PORTFOLIO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

interface InboxOptions {
  /** A public bucket serves its files with no token. */
  readonly publicBucket?: boolean
  /** Who may read the attachment column; absent, every reader of the row. */
  readonly attachmentReaders?: readonly string[]
  /** Who may download from the bucket; absent, admins and members. */
  readonly bucketDownloaders?: readonly string[]
  /** The children drawn for each message. */
  readonly row: readonly unknown[]
}

const inboxApp = ({
  publicBucket = false,
  attachmentReaders,
  bucketDownloaders = ['admin', 'member'],
  row,
}: InboxOptions) => ({
  name: 'atelier-marceau-inbox',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'message-attachments',
      ...(publicBucket ? { public: true } : {}),
      permissions: {
        upload: ['admin'],
        download: bucketDownloaders,
        delete: ['admin'],
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'messages',
      fields: [
        { id: 1, name: 'sender', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'attachment',
          type: 'single-attachment' as const,
          bucket: 'message-attachments',
        },
      ],
      permissions: {
        read: publicBucket ? ('all' as const) : ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        ...(attachmentReaders !== undefined
          ? { fields: [{ field: 'attachment', read: attachmentReaders, write: ['admin'] }] }
          : {}),
      },
    },
  ],
  pages: [
    {
      name: 'inbox',
      path: '/inbox',
      meta: {
        lang: 'fr-FR',
        title: 'Messagerie',
        description: "Les messages LinkedIn de l'atelier",
      },
      components: [
        {
          type: 'list',
          props: { id: 'inbox' },
          dataSource: { table: 'messages' },
          children: row,
        },
      ],
    },
    // The atelier's own sign-in page at the default sign-in path, so the
    // engine adds no built-in one and validate's only notices are the ones
    // about the inbox's templates.
    {
      name: 'connexion',
      path: '/login',
      meta: { lang: 'fr-FR', title: 'Connexion', description: "Connexion à l'atelier" },
      components: [{ type: 'text', content: "Connectez-vous pour lire les messages de l'atelier" }],
    },
  ],
})

/** Store one message, with its file uploaded into the column's bucket first. */
const seedMessage = async (
  request: APIRequestContext,
  sender: string,
  file?: { readonly name: string; readonly bytes: Buffer }
): Promise<string | undefined> => {
  const key =
    file === undefined
      ? undefined
      : await (async () => {
          const upload = await request.post('/api/buckets/message-attachments/files', {
            multipart: {
              file: { name: file.name, mimeType: 'image/png', buffer: file.bytes },
            },
          })
          expect(upload.status()).toBe(201)
          return (await upload.json()).key as string
        })()
  const created = await request.post('/api/tables/messages/records', {
    data: { sender, ...(key !== undefined ? { attachment: key } : {}) },
  })
  expect(created.status()).toBe(201)
  return key
}

const messageRow = (page: Page, sender: string) => page.locator('#inbox li', { hasText: sender })

/** The image child of a thread: the message's file, described by its sender. */
const fileImage = {
  type: 'image',
  props: { src: '$record.attachment', alt: 'Pièce jointe de $record.sender' },
}

/**
 * `-006` — a template that takes the bare token for a storage key: it builds a files address around
 * `$record.attachment`, which IS an address.
 */
const LEGACY_FILES_ADDRESS = '/api/buckets/message-attachments/files/$record.attachment'

/** Write `app.yaml` into a fresh directory (JSON is valid YAML) and hand both back. */
const writeAppFile = async (config: object): Promise<{ dir: string; path: string }> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-row-template-attachments-'))
  const path = join(dir, 'app.yaml')
  await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
  return { dir, path }
}

// ── An attachment feeds a component on a record page ───────────
//
// The address grammar above holds on a page bound to ONE record too — a page `dataSource` in single
// mode, a collection page, or a component bound in single mode: the bare token and `.url` are an
// address that serves the file, `.key`, `.name`, `.size` and `.mimeType` read what was stored with
// it, and a `multiple-attachments` column answers for its first file.
//
// The voice note is stored through the HOSTED FORM, whose stored value is `{ url, name, size,
// mimeType }` with no `key`: another shape than the list rows above carry.

/** A 0.1 s silent WAV: real audio bytes, so the player has something to load. */
const VOICE_NOTE_WAV = (() => {
  const samples = 800
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16_000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  return buffer
})()

/** The details printed beside a voice note, read from the parts of the token. */
const VOICE_NOTE_DETAILS =
  'Fichier : $record.enregistrement.name — $record.enregistrement.size octets — $record.enregistrement.mimeType'

/** Atelier Marceau's voice journal: one entry per voice note, three ways to show one. */
const voiceJournalApp = {
  name: 'atelier-marceau-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'messages-vocaux',
      permissions: { upload: ['admin'], download: ['admin', 'member'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'entrees',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'enregistrement',
          type: 'single-attachment' as const,
          bucket: 'messages-vocaux',
          allowedFileTypes: ['audio/*'],
        },
        { id: 4, name: 'photos', type: 'multiple-attachments' as const, bucket: 'messages-vocaux' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'add',
      title: 'Nouvelle entrée',
      submitTo: { table: 'entrees' },
      fields: [
        { kind: 'table-field' as const, column: 'titre', required: true },
        { kind: 'table-field' as const, column: 'slug' },
        { kind: 'table-field' as const, column: 'enregistrement', recordAudio: {} },
      ],
    },
  ],
  pages: [
    {
      name: 'entree',
      path: '/entrees/:id',
      meta: { lang: 'fr-FR', title: 'Entrée', description: 'Une entrée du journal' },
      dataSource: { table: 'entrees', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.titre' },
        {
          type: 'audio',
          props: { id: 'player-bare', src: '$record.enregistrement', controls: true },
        },
        {
          type: 'audio',
          props: { id: 'player-url', src: '$record.enregistrement.url', controls: true },
        },
        { type: 'text', props: { id: 'details' }, content: VOICE_NOTE_DETAILS },
        { type: 'text', props: { id: 'raw' }, content: '$record.enregistrement.raw' },
        {
          type: 'link',
          content: 'Télécharger',
          props: { id: 'download', href: '$record.enregistrement.url' },
        },
      ],
    },
    {
      name: 'journal-entry',
      path: '/journal/:slug',
      meta: { lang: 'fr-FR', title: '$record.titre', description: 'Une entrée publiée' },
      collection: { table: 'entrees', slugField: 'slug' },
      components: [
        { type: 'text', element: 'h1', content: '$record.titre' },
        {
          type: 'audio',
          props: { id: 'collection-player', src: '$record.enregistrement.url', controls: true },
        },
        { type: 'text', props: { id: 'collection-details' }, content: VOICE_NOTE_DETAILS },
      ],
    },
    {
      name: 'fiche',
      path: '/fiches/:id',
      meta: { lang: 'fr-FR', title: 'Fiche', description: 'Les photos de la visite' },
      components: [
        {
          type: 'container',
          props: { id: 'fiche' },
          dataSource: { table: 'entrees', mode: 'single' as const, param: 'id' },
          children: [
            {
              type: 'image',
              props: { id: 'cover', src: '$record.photos', alt: 'Photo de $record.titre' },
            },
            {
              type: 'text',
              props: { id: 'cover-name' },
              content: 'Couverture : $record.photos.name',
            },
          ],
        },
      ],
    },
  ],
}

/** File one voice note through the hosted form, as a member of the atelier would; returns its id. */
const fileVoiceNote = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<string> => {
  const submitted = await request.post('/api/forms/add/submissions', {
    multipart: {
      titre: 'Visite chantier Lefort',
      slug: 'visite-chantier-lefort',
      enregistrement: { name: 'visite-lefort.wav', mimeType: 'audio/wav', buffer: VOICE_NOTE_WAV },
    },
  })
  expect(submitted.status()).toBe(201)
  const result = await executeQuery('SELECT id FROM entrees WHERE titre = $1', [
    'Visite chantier Lefort',
  ])
  return String((result.rows[0] as { readonly id: number | string }).id)
}

/** The player's address serves the voice note, byte for byte, and is not the stored JSON. */
async function expectPlayerServesTheVoiceNote(page: Page, selector: string): Promise<string> {
  const src = (await page.locator(selector).getAttribute('src')) ?? ''
  expect(src).not.toContain('%7B')
  expect(src).not.toContain('{')
  expect(src).toMatch(/^\/api\/buckets\/messages-vocaux\//)
  const served = await page.request.get(src)
  expect(served.status()).toBe(200)
  expect(Buffer.from(await served.body()).equals(VOICE_NOTE_WAV)).toBe(true)
  return src
}

test.describe('US-PAGES-DATA-COMPONENTS-ROW-TEMPLATE-ATTACHMENTS: Row template attachments', () => {
  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-001: an attachment token in a row template resolves to a signed link on a private bucket, and the link serves the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an inbox listing each message with its file, from a PRIVATE
      // bucket, and a message from Maison Lefort carrying a portfolio image.
      await startServerWithSchema(
        inboxApp({ row: [{ type: 'text', content: '$record.sender' }, fileImage] })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const key = await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })

      // WHEN: Claire opens the inbox
      await page.goto('/inbox')

      // THEN: the image's address is a signed download link of the column's
      // bucket — not the bare storage key.
      const image = messageRow(page, 'Maison Lefort').getByRole('img', {
        name: 'Pièce jointe de Maison Lefort',
      })
      await expect(image).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)
      const src = (await image.getAttribute('src')) ?? ''
      expect(src).not.toBe(key)

      // AND: the link serves the exact bytes of the file.
      const served = await page.request.get(src)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-002: the key and the address of an attachment stay reachable as parts of the token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a row template printing the storage key for the archive team and
      // offering the file as a download link.
      await startServerWithSchema(
        inboxApp({
          row: [
            { type: 'text', content: '$record.sender' },
            { type: 'text', content: 'Référence : $record.attachment.key' },
            {
              type: 'link',
              content: 'Télécharger',
              props: { href: '$record.attachment.url', className: 'download-link' },
            },
          ],
        })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const key = await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })

      // WHEN: Claire opens the inbox
      await page.goto('/inbox')
      const row = messageRow(page, 'Maison Lefort')

      // THEN: `.key` prints the storage key, exactly — the escape hatch for a
      // template that needs the key rather than an address.
      await expect(row.getByText(`Référence : ${key}`, { exact: true })).toBeVisible()

      // AND: `.url` is the same signed address the bare token gives, and it
      // serves the file.
      const link = row.locator('.download-link')
      await expect(link).toHaveAttribute('href', /^\/api\/buckets\/message-attachments\/signed\?/)
      const href = (await link.getAttribute('href')) ?? ''
      const served = await page.request.get(href)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-003: an attachment token resolves to the plain files address on a public bucket, with no token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same inbox over a PUBLIC bucket, on a page anyone may read.
      await startServerWithSchema(
        inboxApp({
          publicBucket: true,
          row: [{ type: 'text', content: '$record.sender' }, fileImage],
        })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const key = await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })

      // WHEN: Claire opens the inbox
      await page.goto('/inbox')

      // THEN: the address is the bucket's plain files route for that key — no
      // token, no expiry, the same `url` the records API hands back.
      const image = messageRow(page, 'Maison Lefort').getByRole('img', {
        name: 'Pièce jointe de Maison Lefort',
      })
      await expect(image).toHaveAttribute('src', `/api/buckets/message-attachments/files/${key}`)

      // AND: a visitor with no session fetches it.
      const origin = new URL(page.url()).origin
      const anonymous = await browser.newContext()
      const served = await anonymous.request.get(
        `${origin}/api/buckets/message-attachments/files/${key}`
      )
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
      await anonymous.close()
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-004: a reader who may not read the attachment column sees the row without the file, and the page carries neither its key nor a link',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an inbox whose attachment column only admins may read, and a
      // message carrying a file.
      await startServerWithSchema(
        inboxApp({
          attachmentReaders: ['admin'],
          row: [{ type: 'text', content: '$record.sender' }, fileImage],
        })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const key = (await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })) as string

      // CONTROL: Claire, an admin, sees the file on the page — so its absence
      // below is the column rule, not a page that never draws files.
      await page.goto('/inbox')
      await expect(
        messageRow(page, 'Maison Lefort').getByRole('img', {
          name: 'Pièce jointe de Maison Lefort',
        })
      ).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)

      // WHEN: Lucas, a member who may read messages but not their files, opens
      // the inbox
      await signOut()
      await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })
      await page.goto('/inbox')

      // THEN: he sees the message
      await expect(messageRow(page, 'Maison Lefort')).toBeVisible()

      // AND: the page he was served carries neither the storage key nor any
      // address into the bucket, in any attribute or text.
      const html = await page.content()
      expect(html).not.toContain(key)
      expect(html).not.toContain('/api/buckets/message-attachments/')
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-005: the presence flags gate a child on whether the row has a file in its attachment column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a thread drawing the file only on messages that have one, and a
      // "Sans pièce jointe" note only on messages that have none — over two
      // messages with a file and one without.
      await startServerWithSchema(
        inboxApp({
          row: [
            { type: 'text', content: '$record.sender' },
            {
              ...fileImage,
              visibility: { record: { field: 'attachment', isNotEmpty: true } },
            },
            {
              type: 'text',
              content: 'Sans pièce jointe',
              props: { className: 'no-file' },
              visibility: { record: { field: 'attachment', isEmpty: true } },
            },
          ],
        })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })
      await seedMessage(request, 'Studio Exemple')
      await seedMessage(request, 'Atelier Duval', {
        name: 'plan-cuisine.png',
        bytes: PORTFOLIO_PNG,
      })

      // WHEN: Claire opens the inbox
      await page.goto('/inbox')
      await expect(page.locator('#inbox li')).toHaveCount(3)

      // THEN: the image is drawn on the two messages with a file, and nowhere
      // else. Two of three: a gate that never fires and one that always fires
      // both give a different count.
      await expect(page.locator('#inbox li img')).toHaveCount(2)
      await expect(messageRow(page, 'Studio Exemple').locator('img')).toHaveCount(0)

      // AND: the note is on the one message without a file, and only there.
      await expect(page.locator('#inbox .no-file')).toHaveCount(1)
      await expect(messageRow(page, 'Studio Exemple').locator('.no-file')).toHaveCount(1)
      await expect(messageRow(page, 'Maison Lefort').locator('.no-file')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-006: validate warns on an attachment token written inside a files address, naming the path and the key spelling, and still accepts the config',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an inbox whose download link takes the bare token for a storage key — a files
      // address built around it — and the same inbox written with `.key` there and the bare token
      // as an image source.
      const legacy = await writeAppFile(
        inboxApp({
          row: [
            { type: 'text', content: '$record.sender' },
            { type: 'link', content: 'Télécharger', props: { href: LEGACY_FILES_ADDRESS } },
          ],
        })
      )
      const current = await writeAppFile(
        inboxApp({
          row: [
            { type: 'text', content: '$record.sender' },
            {
              type: 'link',
              content: 'Télécharger',
              props: { href: '/api/buckets/message-attachments/files/$record.attachment.key' },
            },
            fileImage,
          ],
        })
      )

      try {
        // WHEN: validate runs against that template
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [legacy.path])

        // THEN: the config is still valid — the warning is a notice, not a refusal
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid configuration')

        // AND: one warning on stderr names where the token is and the spelling
        // that gives the key
        const warnings = stderr.split('\n').filter((line) => line.startsWith('Warning:'))
        expect(warnings, stderr).toHaveLength(1)
        expect(warnings[0]).toContain('pages[0].components[0].children[1].props.href')
        expect(warnings[0]).toContain('$record.attachment.key')

        // WHEN: validate runs against the template that uses each spelling where it belongs
        const clean = await captureCliCommand('validate', [current.path])

        // THEN: it is valid with no warning — neither `.key` inside a files
        // address nor the bare token as a source is the mistake
        expect(clean.exitCode).toBe(0)
        expect(clean.stderr).not.toContain('Warning:')
      } finally {
        await rm(legacy.dir, { recursive: true, force: true })
        await rm(current.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-007: a reader who may read the row but may not download from the bucket still gets a link that serves the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an inbox whose bucket only admins may download from, while
      // members may read every message and its attachment column.
      await startServerWithSchema(
        inboxApp({
          bucketDownloaders: ['admin'],
          row: [{ type: 'text', content: '$record.sender' }, fileImage],
        })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const key = (await seedMessage(request, 'Maison Lefort', {
        name: 'portfolio-salon.png',
        bytes: PORTFOLIO_PNG,
      })) as string
      await signOut()
      await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })

      // CONTROL: Lucas may not download the file through the bucket's own
      // route — so the working link below is the record's read permission
      // governing its file, not a bucket that admits him.
      const direct = await page.request.get(`/api/buckets/message-attachments/files/${key}`)
      expect(direct.status()).not.toBe(200)

      // WHEN: Lucas opens the inbox
      await page.goto('/inbox')

      // THEN: the image's address is a signed link of the bucket…
      const image = messageRow(page, 'Maison Lefort').getByRole('img', {
        name: 'Pièce jointe de Maison Lefort',
      })
      await expect(image).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)

      // AND: it serves the exact bytes, as the records API read would.
      const served = await page.request.get((await image.getAttribute('src')) ?? '')
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-REGRESSION: user can draw a thread of messages with each message file',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      executeQuery,
    }) => {
      let lefortKey = ''

      await test.step('Setup: an inbox over a private bucket, with two messages carrying a file and one without', async () => {
        await startServerWithSchema(
          inboxApp({
            attachmentReaders: ['admin'],
            row: [
              { type: 'text', content: '$record.sender' },
              {
                ...fileImage,
                visibility: { record: { field: 'attachment', isNotEmpty: true } },
              },
              { type: 'text', content: 'Référence : $record.attachment.key' },
              {
                type: 'text',
                content: 'Sans pièce jointe',
                props: { className: 'no-file' },
                visibility: { record: { field: 'attachment', isEmpty: true } },
              },
            ],
          })
        )
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        lefortKey = (await seedMessage(request, 'Maison Lefort', {
          name: 'portfolio-salon.png',
          bytes: PORTFOLIO_PNG,
        })) as string
        await seedMessage(request, 'Studio Exemple')
        await seedMessage(request, 'Atelier Duval', {
          name: 'plan-cuisine.png',
          bytes: PORTFOLIO_PNG,
        })
        await page.goto('/inbox')
        await expect(page.locator('#inbox li')).toHaveCount(3)
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-001: Resolve the token to a signed link that serves the file', async () => {
        const image = messageRow(page, 'Maison Lefort').getByRole('img', {
          name: 'Pièce jointe de Maison Lefort',
        })
        await expect(image).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)
        const served = await page.request.get((await image.getAttribute('src')) ?? '')
        expect(served.status()).toBe(200)
        expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-002: Keep the key reachable as a part of the token', async () => {
        await expect(
          messageRow(page, 'Maison Lefort').getByText(`Référence : ${lefortKey}`, { exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-005: Gate the image and the note on the presence of a file', async () => {
        await expect(page.locator('#inbox li img')).toHaveCount(2)
        await expect(page.locator('#inbox .no-file')).toHaveCount(1)
        await expect(messageRow(page, 'Studio Exemple').locator('.no-file')).toHaveCount(1)
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-004: Address no file to a reader who may not read the column', async () => {
        await signOut()
        await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })
        await page.goto('/inbox')
        await expect(messageRow(page, 'Maison Lefort')).toBeVisible()
        const html = await page.content()
        expect(html).not.toContain(lefortKey)
        expect(html).not.toContain('/api/buckets/message-attachments/')
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-003: Resolve the token to the plain files address on a public bucket', async () => {
        await startServerWithSchema(
          inboxApp({
            publicBucket: true,
            row: [{ type: 'text', content: '$record.sender' }, fileImage],
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        const key = await seedMessage(request, 'Maison Lefort', {
          name: 'portfolio-salon.png',
          bytes: PORTFOLIO_PNG,
        })
        await page.goto('/inbox')
        await expect(
          messageRow(page, 'Maison Lefort').getByRole('img', {
            name: 'Pièce jointe de Maison Lefort',
          })
        ).toHaveAttribute('src', `/api/buckets/message-attachments/files/${key}`)
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-007: Serve the file to a reader of the row without the bucket download role', async () => {
        await startServerWithSchema(
          inboxApp({
            bucketDownloaders: ['admin'],
            row: [{ type: 'text', content: '$record.sender' }, fileImage],
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        await seedMessage(request, 'Maison Lefort', {
          name: 'portfolio-salon.png',
          bytes: PORTFOLIO_PNG,
        })
        await signOut()
        await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })
        await page.goto('/inbox')
        const image = messageRow(page, 'Maison Lefort').getByRole('img', {
          name: 'Pièce jointe de Maison Lefort',
        })
        await expect(image).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)
        const served = await page.request.get((await image.getAttribute('src')) ?? '')
        expect(served.status()).toBe(200)
        expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)
      })

      await test.step('Guard: an attachment whose url points off-site is given no address, and its sibling still is', async () => {
        // GIVEN: a row whose stored file names an external address rather than
        // one of the bucket's (written straight to the column, as an import or
        // an older row could carry it; the write check refuses it at the API)
        await executeQuery('INSERT INTO messages (sender, attachment) VALUES ($1, $2)', [
          'Expéditeur inconnu',
          JSON.stringify({
            url: 'https://evil.example/files/secret.pdf',
            name: 'secret.pdf',
            size: 1024,
            mimeType: 'application/pdf',
          }),
        ])
        // WHEN: the reader opens the inbox
        await page.goto('/inbox')
        const stranger = messageRow(page, 'Expéditeur inconnu')
        await expect(stranger).toBeVisible()
        // THEN: nothing in that row is a bucket link, a signed link, or the off-site address
        const strangerHtml = await stranger.innerHTML()
        expect(strangerHtml).not.toContain('/api/buckets/')
        expect(strangerHtml).not.toContain('signed?')
        expect(strangerHtml).not.toContain('evil.example')
        // AND: the sibling row with a bucket file still resolves to its signed link
        await expect(
          messageRow(page, 'Maison Lefort').getByRole('img', {
            name: 'Pièce jointe de Maison Lefort',
          })
        ).toHaveAttribute('src', /^\/api\/buckets\/message-attachments\/signed\?/)
      })

      await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-006: Warn at validate on a token written inside a files address', async () => {
        const legacy = await writeAppFile(
          inboxApp({
            row: [
              { type: 'text', content: '$record.sender' },
              { type: 'link', content: 'Télécharger', props: { href: LEGACY_FILES_ADDRESS } },
            ],
          })
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [legacy.path])
          expect(exitCode).toBe(0)
          const warnings = stderr.split('\n').filter((line) => line.startsWith('Warning:'))
          expect(warnings, stderr).toHaveLength(1)
          expect(warnings[0]).toContain('pages[0].components[0].children[1].props.href')
          expect(warnings[0]).toContain('$record.attachment.key')
        } finally {
          await rm(legacy.dir, { recursive: true, force: true })
        }
      })

      {
        // APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-RECORD-PAGE-REGRESSION
        await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-RECORD-PAGE-REGRESSION: boot its app', async () => {
          await startServerWithSchema(voiceJournalApp, { freshDatabase: true })
        })

        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        const id = await fileVoiceNote(request, executeQuery)

        await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-008: the record page players serve the voice note, and its parts print', async () => {
          await page.goto(`/entrees/${id}`)
          await expectPlayerServesTheVoiceNote(page, '#player-bare')
          await expectPlayerServesTheVoiceNote(page, '#player-url')
          await expect(page.locator('#details')).toHaveText(
            `Fichier : visite-lefort.wav — ${VOICE_NOTE_WAV.length} octets — audio/wav`
          )
        })

        await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-009: the collection page player serves it too', async () => {
          await page.goto('/journal/visite-chantier-lefort')
          await expectPlayerServesTheVoiceNote(page, '#collection-player')
        })

        await test.step('APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-010: a multiple-attachments token answers for its first file', async () => {
          const upload = await request.post('/api/buckets/messages-vocaux/files', {
            multipart: {
              file: { name: 'facade-lefort.png', mimeType: 'image/png', buffer: PORTFOLIO_PNG },
            },
          })
          const key = ((await upload.json()) as { key: string }).key
          await request.patch(`/api/tables/entrees/records/${id}`, {
            data: { photos: [{ key, name: 'facade-lefort.png', mimeType: 'image/png' }] },
          })
          await page.goto(`/fiches/${id}`)
          await expect(page.locator('#cover-name')).toHaveText('Couverture : facade-lefort.png')
        })
      }
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-ROW-TEMPLATE-ATTACHMENTS: an attachment on a page bound to one record', () => {
  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-008: on a page bound to one record, the bare attachment token and its url part are the same address and serve the file, and its name, size and mimeType parts print what was stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the voice journal, and Claire filing the Lefort site visit as a
      // voice note through the hosted form
      await startServerWithSchema(voiceJournalApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const id = await fileVoiceNote(request, executeQuery)

      // WHEN: she opens the entry page
      await page.goto(`/entrees/${id}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Visite chantier Lefort')

      // THEN: both players read an address that serves the voice note
      const bare = await expectPlayerServesTheVoiceNote(page, '#player-bare')
      const url = await expectPlayerServesTheVoiceNote(page, '#player-url')

      // AND: the bare token and `.url` name the same file
      expect(new URL(bare, 'http://x').pathname).toBe(new URL(url, 'http://x').pathname)

      // AND: the download link is that address too
      await expect(page.locator('#download')).toHaveAttribute('href', url)

      // AND: the parts print what the form stored with the file
      await expect(page.locator('#details')).toHaveText(
        `Fichier : visite-lefort.wav — ${VOICE_NOTE_WAV.length} octets — audio/wav`
      )

      // AND: `.raw` prints the stored value as written, for whoever wants it
      await expect(page.locator('#raw')).toContainText(/"name":\s?"visite-lefort\.wav"/)
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-009: on a collection page, an attachment url part serves the file and its name, size and mimeType parts print what was stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the voice journal, its Lefort visit published under a slug
      await startServerWithSchema(voiceJournalApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      await fileVoiceNote(request, executeQuery)

      // WHEN: Claire opens the published entry by its slug
      await page.goto('/journal/visite-chantier-lefort')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Visite chantier Lefort')

      // THEN: the player serves the voice note, and the details read the stored file
      await expectPlayerServesTheVoiceNote(page, '#collection-player')
      await expect(page.locator('#collection-details')).toHaveText(
        `Fichier : visite-lefort.wav — ${VOICE_NOTE_WAV.length} octets — audio/wav`
      )
    }
  )

  test(
    'APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-010: in a component bound to one record, a multiple-attachments token answers for its first file, as an address in an image source and by name in text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an entry carrying two photos of the site, the cover first
      await startServerWithSchema(voiceJournalApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const keys: string[] = []
      for (const name of ['facade-lefort.png', 'cuisine-lefort.png']) {
        const upload = await request.post('/api/buckets/messages-vocaux/files', {
          multipart: { file: { name, mimeType: 'image/png', buffer: PORTFOLIO_PNG } },
        })
        expect(upload.status()).toBe(201)
        keys.push(((await upload.json()) as { key: string }).key)
      }
      const created = await request.post('/api/tables/entrees/records', {
        data: {
          titre: 'Photos chantier Lefort',
          photos: [
            { key: keys[0], name: 'facade-lefort.png', mimeType: 'image/png' },
            { key: keys[1], name: 'cuisine-lefort.png', mimeType: 'image/png' },
          ],
        },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: number | string }).id)

      // WHEN: Claire opens the entry sheet
      await page.goto(`/fiches/${id}`)

      // THEN: the cover image reads an address serving the first photo
      const cover = page.getByRole('img', { name: 'Photo de Photos chantier Lefort' })
      const src = (await cover.getAttribute('src')) ?? ''
      expect(src).toMatch(/^\/api\/buckets\/messages-vocaux\//)
      const served = await page.request.get(src)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(PORTFOLIO_PNG)).toBe(true)

      // AND: the text names the first photo
      await expect(page.locator('#cover-name')).toHaveText('Couverture : facade-lefort.png')
    }
  )
})
