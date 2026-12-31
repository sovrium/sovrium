/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Parse CSV Action — RFC 4180 conformance and source flexibility
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-PARSECSV-CONFORMANCE
 *
 * Source: src/application/use-cases/automations/action-handlers/file/support.ts
 *         (`splitNonEmptyLines`, `splitCsvLine`, `autoDelimiter`, `resolveSource`)
 *         src/application/use-cases/automations/action-handlers/file/file.ts
 *         (`handleFileParseCsv`, `csvRows`)
 *         src/domain/models/app/automations/actions/file/parse-csv.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * CONTRACT — `file:parseCsv` must read real-world CSV, not just well-formed
 * ASCII comma files.
 * ──────────────────────────────────────────────────────────────────────────
 * A CRM export is rarely simple, well-formed CSV. Each point below is pinned by one or more @spec
 * tests:
 *
 * 1. QUOTED NEWLINES (006). A quoted field containing a newline — routine in a free-text notes
 *    column — stays one field of one row.
 *
 * 2. QUOTED WHITESPACE (007). RFC 4180 §2.5 makes quoted content verbatim, so a zero-padded
 *    identifier like `" 007 "` survives intact. Only UNQUOTED cells keep the convenience trim.
 *
 * 3. DELIMITER DETECTION (008). Detection picks the delimiter that occurs MOST often outside
 *    quotes, so a `;`-delimited French export whose header contains a single comma still reads as
 *    columns.
 *
 * 4. SOURCE FLEXIBILITY (009/010/011). `source` takes a `data:` URI or an `https://` URL as well
 *    as a storage key, as the sibling `file:upload` action does, and `content` takes CSV text
 *    already in the run context.
 *
 * 5. ENCODING (012). Bytes that are not valid UTF-8 are read as windows-1252, what Excel FR emits
 *    by default, so accented characters never become U+FFFD.
 *
 * 6. skipRows (013). `skipRows` means "drop N leading lines"; header handling is orthogonal, so
 *    the output stays header-keyed objects.
 *
 * ORDERING REQUIREMENT (exercised by the @regression below, which combines skipRows with
 * auto-detection): delimiter auto-detection samples the first record that SURVIVES `skipRows`,
 * not the first record of the raw document. A preamble line like `# Export CRM` contains none of
 * the four candidate delimiters, so sampling it would fall through to the comma default and
 * mis-parse the real header underneath it.
 *
 * These semantics are the only ones: there is no compat flag and no parallel "strict" operator.
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-PARSECSV-CONFORMANCE: Parse CSV conformance', () => {
  // ── 1. Quoted newlines ───────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-006: a quoted field containing a newline stays one row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that parses an uploaded CSV whose notes column
      // holds a multi-line quoted value.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-quoted-newline',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/quoted-newline.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The notes cell spans two physical lines inside its quotes.
      const csvContent = btoa(
        'name,notes\nAlice,"Called Monday.\nFollow up Friday."\nBob,No contact yet'
      )
      const response = await request.post('/api/automations/parse-quoted-newline/webhook', {
        data: { csvData: `data:text/csv;base64,${csvContent}` },
      })

      // THEN: Two records, and the embedded newline is preserved verbatim.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data[0].name).toBe('Alice')
      expect(body.output?.data[0].notes).toBe('Called Monday.\nFollow up Friday.')
      expect(body.output?.data[1].name).toBe('Bob')
      expect(body.output?.data[1].notes).toBe('No contact yet')
    }
  )

  // ── 2. Quoted whitespace ─────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-007: quoted whitespace is preserved while unquoted cells still trim',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation parsing a CSV with a zero-padded, space-padded
      // quoted identifier alongside an unquoted padded cell.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-quoted-space',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/quoted-space.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Row 1's code is quoted-and-padded; row 2's is unquoted-and-padded.
      const csvContent = btoa('code,label\n"  007  ",Widget\n  008  ,Gadget')
      const response = await request.post('/api/automations/parse-quoted-space/webhook', {
        data: { csvData: `data:text/csv;base64,${csvContent}` },
      })

      // THEN: The quoted cell keeps its padding (RFC 4180 §2.5) and the
      // unquoted cell is still trimmed — the two branches must diverge.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data[0].code).toBe('  007  ')
      expect(body.output?.data[1].code).toBe('008')
      // Control: the unquoted-trim branch, so a green here while the assertion above is red
      // isolates a failure to quoted cells only.
      expect(body.output?.data[1].label).toBe('Gadget')
    }
  )

  // ── 3. Delimiter detection ───────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-008: a semicolon file whose header contains one comma is detected as semicolon-delimited',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation with NO explicit delimiter, so auto-detection runs.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-autodelim',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/french-export.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A `;`-delimited export whose last header cell legitimately
      // contains a comma — two semicolons vs one comma.
      const csvContent = btoa('nom;prenom;ville, pays\nDupont;Marie;Lyon, France')
      const response = await request.post('/api/automations/parse-autodelim/webhook', {
        data: { csvData: `data:text/csv;base64,${csvContent}` },
      })

      // THEN: Semicolon wins on count, giving three real columns.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(1)
      expect(Object.keys(body.output?.data[0])).toHaveLength(3)
      expect(body.output?.data[0].nom).toBe('Dupont')
      expect(body.output?.data[0].prenom).toBe('Marie')
      expect(body.output?.data[0]['ville, pays']).toBe('Lyon, France')
    }
  )

  // ── 4. Source flexibility ────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-009: inline `content` parses without a storage round-trip',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation whose only parseCsv input is CSV text templated
      // straight from the trigger body — no upload step, no storage key.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-inline-content',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { content: '{{trigger.data.csvText}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The raw CSV arrives in the webhook body.
      const response = await request.post('/api/automations/parse-inline-content/webhook', {
        data: { csvText: 'name,email\nAlice,alice@example.com\nBob,bob@example.com' },
      })

      // THEN: It parses directly — no `file not found` error, nothing stored.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data[0].name).toBe('Alice')
      expect(body.output?.data[1].email).toBe('bob@example.com')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-010: a `data:` URI source parses without a storage round-trip',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation whose parseCsv `source` is a data URI — the same
      // shape `file:upload` already accepts via the shared `resolveSource`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-data-uri',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { source: '{{trigger.data.csvData}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering with a base64 data URI rather than a storage key.
      const csvContent = btoa('name,email\nCarol,carol@example.com')
      const response = await request.post('/api/automations/parse-data-uri/webhook', {
        data: { csvData: `data:text/csv;base64,${csvContent}` },
      })

      // THEN: The URI is resolved as content, not looked up as a literal key.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output?.data).toHaveLength(1)
      expect(body.output?.data[0].name).toBe('Carol')
      expect(body.output?.data[0].email).toBe('carol@example.com')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-011: an `https://` source is fetched and parsed',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage: _storage,
      mockServer,
    }) => {
      // GIVEN: A remote CSV served by the in-process mock server. This server
      // INHERITS the global `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` opt-out set in
      // specs/global-setup.ts, so the loopback URL passes the SSRF guard that
      // `resolveSource` already applies to `file:upload`.
      await mockServer.seedFile(
        'contacts.csv',
        new TextEncoder().encode('name,email\nDana,dana@example.com\nErin,erin@example.com'),
        'text/csv'
      )
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-remote-url',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { source: '{{trigger.data.url}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The source is an http(s) URL rather than a storage key.
      const response = await request.post('/api/automations/parse-remote-url/webhook', {
        data: { url: mockServer.getFileUrl('contacts.csv') },
      })

      // THEN: The remote body is fetched and parsed.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data[0].name).toBe('Dana')
      expect(body.output?.data[1].email).toBe('erin@example.com')
    }
  )

  // ── 5. Encoding ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-012: a windows-1252 (Latin-1) French export decodes its accents',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation parsing a file whose bytes are windows-1252 —
      // what Excel FR emits by default — not UTF-8.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-latin1',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/latin1.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: `société,ville` / `Café Crème,Nîmes` encoded as windows-1252 —
      // every accented byte is a single 0x80-0xFF octet that is INVALID UTF-8,
      // so a UTF-8 decode yields U+FFFD replacement characters.
      const latin1 = Buffer.from(
        'soci\xe9t\xe9,ville\nCaf\xe9 Cr\xe8me,N\xeemes\nBoulangerie,Ch\xe2teauroux',
        'latin1'
      )
      const response = await request.post('/api/automations/parse-latin1/webhook', {
        data: { csvData: `data:text/csv;base64,${latin1.toString('base64')}` },
      })

      // THEN: Accents survive in both header keys and values.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(2)
      expect(Object.keys(body.output?.data[0])).toContain('société')
      expect(body.output?.data[0]['société']).toBe('Café Crème')
      expect(body.output?.data[0].ville).toBe('Nîmes')
      expect(body.output?.data[1].ville).toBe('Châteauroux')
      // No replacement characters anywhere in the decoded payload.
      expect(JSON.stringify(body.output?.data)).not.toContain('�')
    }
  )

  // ── 6. skipRows keeps the header contract ────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-013: skipRows drops preamble lines and still yields header-keyed rows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation skipping a two-line report preamble that sits
      // above the real header row.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-skip-preamble',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/preamble.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}', skipRows: 2 },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Two preamble lines, then a header row, then two data rows.
      const csvContent = btoa(
        '# Export CRM\n# Generated 2026-01-15\nname,email\nAlice,alice@example.com\nBob,bob@example.com'
      )
      const response = await request.post('/api/automations/parse-skip-preamble/webhook', {
        data: { csvData: `data:text/csv;base64,${csvContent}` },
      })

      // THEN: skipRows drops ONLY the preamble; the header row is still
      // consumed as a header, so output stays header-keyed — asking to skip a
      // preamble must not silently switch the output shape to `colN`.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data[0].name).toBe('Alice')
      expect(body.output?.data[0].email).toBe('alice@example.com')
      expect(body.output?.data[1].name).toBe('Bob')
      expect(body.output?.data[0]).not.toHaveProperty('col0')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-CONFORMANCE-REGRESSION: a real-world CRM export parses end to end',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage: _storage,
      mockServer,
    }) => {
      await mockServer.seedFile(
        'regression-remote.csv',
        new TextEncoder().encode('name,email\nDana,dana@example.com'),
        'text/csv'
      )
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'conformance-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'regression/conformance.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseStored',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.upload.key}}', skipRows: 1 },
              },
              respondWithStepOutput('{{steps.parseStored}}'),
            ],
          },
          {
            name: 'conformance-regression-inline',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { content: '{{trigger.data.csvText}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
          {
            name: 'conformance-regression-source',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { source: '{{trigger.data.src}}' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const runStored = async (csv: Buffer): Promise<Record<string, unknown>[]> => {
        const response = await request.post('/api/automations/conformance-regression/webhook', {
          data: { csvData: `data:text/csv;base64,${csv.toString('base64')}` },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        return body.output?.data
      }

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-006: quoted newline stays one row', async () => {
        const data = await runStored(
          Buffer.from('# preamble\nname,notes\nAlice,"Called Monday.\nFollow up Friday."', 'utf-8')
        )
        expect(data).toHaveLength(1)
        expect(data[0]?.['notes']).toBe('Called Monday.\nFollow up Friday.')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-007: quoted whitespace preserved, unquoted trimmed', async () => {
        const data = await runStored(
          Buffer.from('# preamble\ncode,label\n"  007  ",Widget\n  008  ,Gadget', 'utf-8')
        )
        expect(data[0]?.['code']).toBe('  007  ')
        expect(data[1]?.['code']).toBe('008')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-008: semicolon wins over a single stray comma', async () => {
        const data = await runStored(
          Buffer.from('# preamble\nnom;prenom;ville, pays\nDupont;Marie;Lyon, France', 'utf-8')
        )
        expect(Object.keys(data[0] ?? {})).toHaveLength(3)
        expect(data[0]?.['nom']).toBe('Dupont')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-012: windows-1252 accents decode', async () => {
        const data = await runStored(
          Buffer.from('# preamble\nsoci\xe9t\xe9,ville\nCaf\xe9 Cr\xe8me,N\xeemes', 'latin1')
        )
        expect(data[0]?.['société']).toBe('Café Crème')
        expect(data[0]?.['ville']).toBe('Nîmes')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-013: skipRows keeps header-keyed output', async () => {
        const data = await runStored(
          Buffer.from('# preamble\nname,email\nAlice,alice@example.com', 'utf-8')
        )
        expect(data).toHaveLength(1)
        expect(data[0]?.['name']).toBe('Alice')
        expect(data[0]).not.toHaveProperty('col0')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-009: inline content parses', async () => {
        const response = await request.post(
          '/api/automations/conformance-regression-inline/webhook',
          { data: { csvText: 'name,email\nAlice,alice@example.com' } }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeUndefined()
        expect(body.output?.data[0].name).toBe('Alice')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-010: data URI source parses', async () => {
        const response = await request.post(
          '/api/automations/conformance-regression-source/webhook',
          { data: { src: `data:text/csv;base64,${btoa('name,email\nCarol,carol@example.com')}` } }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeUndefined()
        expect(body.output?.data[0].name).toBe('Carol')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-011: https source is fetched and parsed', async () => {
        const response = await request.post(
          '/api/automations/conformance-regression-source/webhook',
          { data: { src: mockServer.getFileUrl('regression-remote.csv') } }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeUndefined()
        expect(body.output?.data[0].name).toBe('Dana')
      })
    }
  )
})
