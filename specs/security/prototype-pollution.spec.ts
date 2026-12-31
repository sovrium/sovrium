/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { APIResponse } from '@playwright/test'

/**
 * E2E specs for prototype-pollution resistance on the two input paths that
 * accept caller-controlled object keys: the record write API, and config
 * decode.
 *
 * User Story: US-SECURITY-PROTOTYPE-POLLUTION
 *
 * Source: src/presentation/api/runtime/validate-request.ts:52 (`c.req.json()`),
 *         src/domain/models/api/tables/records.ts:25-31 (`wrapFlatFieldsBody`),
 *         src/application/use-cases/tables/field-rules.ts (rules over the names of caller data),
 *         src/application/use-cases/config/decode-app-config.ts:223
 *
 * ──────────────────────────────────────────────────────────────────────────
 * HOW THESE SPECS READ THE RULE
 * ──────────────────────────────────────────────────────────────────────────
 * A key such as `__proto__` in caller data is data: it never reaches `Object.prototype`, on either
 * path.
 *
 * `JSON.stringify` serialises only OWN enumerable properties, so a later record would NOT gain a
 * visible `polluted` field even if `Object.prototype` really were polluted. Asserting on response
 * bodies would prove nothing.
 *
 * So -001 and -002 send such a key, then assert that a subsequent ordinary request still behaves.
 *
 * Each is paired with a control proving the detector under test is live: the
 * same key supplied as an OWN property DOES trigger it. Inherited-vs-own on
 * one detector is as tight a pairing as this property admits.
 */

const notesApp = {
  name: 'proto-pollution-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: {
        read: ['member', 'admin'],
        create: ['member', 'admin'],
        update: ['member', 'admin'],
      },
    },
  ],
} as const

/**
 * A `__proto__` attack body has to travel as RAW BYTES. In an object literal,
 * `{ __proto__: X }` is not a key: it sets the literal's prototype, so
 * Playwright's `JSON.stringify` serialises it to `{}` and the server never sees
 * the payload. A Buffer body is sent verbatim, so `JSON.parse` on the server meets a real own
 * `__proto__` key.
 */
function rawJsonBody(json: string) {
  return { data: Buffer.from(json), headers: { 'content-type': 'application/json' } }
}

/**
 * The attack body is refused as naming a field the table does not declare —
 * the first rule a record write meets. The `400` is also the DELIVERY proof:
 * an empty `{}` body would create a record (201), so this answer shows the own
 * `__proto__` key truly arrived, and was named, not merged.
 */
async function expectUndeclaredProtoKey(response: APIResponse) {
  expect(response.status(), await response.text()).toBe(400)
  const body = await response.json()
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.field).toBe('__proto__')
  expect(body.message).toBe("Field '__proto__' is not declared on this table")
}

test.describe('US-SECURITY-PROTOTYPE-POLLUTION: polluted keys cannot reach Object.prototype', () => {
  test(
    'API-SECURITY-PROTO-POLLUTION-001: a __proto__ body carrying "id" does not make later creates fail the readonly-field check',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a table whose create path rejects a caller-supplied `id`.
      await startServerWithSchema(notesApp)
      await createAuthenticatedMember({ email: 'proto-id@example.com' })

      // CONTROL: `id` supplied as an OWN key IS rejected. This proves the
      // `'id' in fields` detector at field-rules.ts:32 is live and reachable —
      // without it, the "still 201" assertion below could pass simply because
      // the check does not exist.
      const ownIdKey = await request.post('/api/tables/notes/records', {
        data: { fields: { id: 99, title: 'own id key' } },
      })
      expect(ownIdKey.status()).toBe(400)
      expect(await ownIdKey.text()).toMatch(/readonly|id/i)

      // WHEN: a body attempts to install `id` on Object.prototype, so that
      // `'id' in fields` would be true for EVERY subsequent request.
      const attack = await request.post('/api/tables/notes/records', {
        ...rawJsonBody('{"__proto__":{"id":"polluted"}}'),
      })
      // The attack request itself is refused: the own `__proto__` key reaches
      // the flat-body path and is named as a field the table does not declare,
      // before anything is read or written.
      await expectUndeclaredProtoKey(attack)

      // THEN: an ordinary create still succeeds. If `Object.prototype.id` had
      // been set, this would 400 with the readonly-field error above — the
      // detector's own control becomes the pollution alarm.
      const after = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'clean create' } },
      })
      expect(after.status()).toBe(201)
      expect((await after.json()).fields.title).toBe('clean create')
    }
  )

  test(
    'API-SECURITY-PROTO-POLLUTION-002: a __proto__ body carrying "fields" does not corrupt flat-body detection',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same table. The record API accepts BOTH a canonical
      // `{ fields: {...} }` body and a flat `{ title: ... }` one, choosing
      // between them with `if ('fields' in obj)` (records.ts:29).
      await startServerWithSchema(notesApp)
      await createAuthenticatedMember({ email: 'proto-fields@example.com' })

      // CONTROL: a FLAT body works, i.e. the branch under attack is live.
      const flatBefore = await request.post('/api/tables/notes/records', {
        data: { title: 'flat before' },
      })
      expect(flatBefore.status()).toBe(201)
      expect((await flatBefore.json()).fields.title).toBe('flat before')

      // WHEN: a body attempts to install `fields` on Object.prototype, which
      // would make `'fields' in obj` true for every flat body and route them
      // all down the canonical branch with nothing in them.
      const attack = await request.post('/api/tables/notes/records', {
        ...rawJsonBody('{"__proto__":{"fields":{"title":"polluted"}}}'),
      })
      // Refused as a field the table does not declare — the 400 proves the payload arrived
      // (an empty body would create a record).
      await expectUndeclaredProtoKey(attack)

      // THEN: a flat body still creates a record carrying its field. Under
      // pollution this would decode to empty fields and fail.
      const flatAfter = await request.post('/api/tables/notes/records', {
        data: { title: 'flat after' },
      })
      expect(flatAfter.status()).toBe(201)
      expect((await flatAfter.json()).fields.title).toBe('flat after')

      // AND: the attempt stored nothing, and no polluted title reached the
      // table from the prototype.
      const stored = await executeQuery(`SELECT title FROM notes ORDER BY id`)
      expect(stored.rows.map((r: { title: string }) => r.title)).toEqual([
        'flat before',
        'flat after',
      ])
    }
  )

  test(
    'API-SECURITY-PROTO-POLLUTION-003: a constructor.prototype body creates no column and leaves later reads unchanged',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: one legitimate row, so a later read has something to be
      // unchanged ABOUT.
      await startServerWithSchema(notesApp)
      await createAuthenticatedMember({ email: 'proto-ctor@example.com' })
      const seed = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'legitimate' } },
      })
      expect(seed.status()).toBe(201)

      // WHEN: a body nests the payload under `constructor.prototype`. Unlike
      // `__proto__`, `constructor` survives Zod's record decode as an ordinary
      // own key, so it travels further into the write path than the previous
      // two attacks.
      const attack = await request.post('/api/tables/notes/records', {
        data: { constructor: { prototype: { polluted: 'yes' } } },
      })

      // THEN: it is rejected rather than stored.
      expect(attack.status()).not.toBe(201)

      // AND: no phantom column was created, and no prototype key materialised
      // on the row. Reading the columns back is the effect assertion — the
      // response body could not show this either way, because JSON.stringify
      // serialises only own enumerable properties.
      const columns = await executeQuery(`SELECT * FROM notes ORDER BY id`)
      expect(columns.rowCount).toBe(1)
      const columnNames = Object.keys(columns.rows[0])
      expect(columnNames).toContain('title')
      expect(columnNames).not.toContain('constructor')
      expect(columnNames).not.toContain('polluted')
      expect(columns.rows[0].title).toBe('legitimate')

      // AND: an ordinary create still works afterwards.
      const after = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'still fine' } },
      })
      expect(after.status()).toBe(201)
    }
  )

  test(
    'API-SECURITY-PROTO-POLLUTION-004: a config carrying a top-level __proto__ key is refused by validate',
    { tag: ['@spec', '@domain:security'] },
    async () => {
      // GIVEN: a config file whose top level carries a `__proto__` key.
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-proto-'))
      try {
        const configPath = join(tempDir, 'app.yaml')
        await writeFile(configPath, ['name: proto-app', '__proto__:', '  polluted: yes'].join('\n'))

        // CONTROL: the same config WITHOUT the key validates, so the rejection
        // below is attributable to `__proto__` and not to anything else in the
        // file.
        const cleanPath = join(tempDir, 'clean.yaml')
        await writeFile(cleanPath, 'name: proto-app\n')
        const clean = await captureCliCommand('validate', [cleanPath])
        expect(clean.exitCode).toBe(0)
        expect(clean.stdout).toContain('Valid')

        // WHEN: the polluted config is validated.
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, naming the property. `Schema.Struct` decodes
        // with `onExcessProperty: 'error'`, so an unknown top-level key is a
        // hard failure rather than a silent drop.
        expect(result.exitCode).not.toBe(0)
        expect(`${result.stdout}${result.stderr}`).toMatch(/__proto__/)
      } finally {
        // Temp dir is left to the OS; nothing sensitive is written.
      }
    }
  )

  test(
    'API-SECURITY-PROTO-POLLUTION-005: a __proto__ key nested in a pattern-keyed record is not silently accepted',
    { tag: ['@spec', '@domain:security'] },
    async () => {
      // GIVEN: a config carrying `__proto__` inside `design.colors`, which is a
      // PATTERN-KEYED `Schema.Record` rather than a `Schema.Struct`.
      //
      // The engine must not report a config as valid when it did not take every entry of it: a key
      // the pattern refuses is named to the author, whichever record of the design it sits in. No
      // prototype is at stake here; the criterion is about what the author is told. It pins the
      // `__proto__` key, whose rule is the same as any other refused key's.
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-proto-nested-'))
      const configPath = join(tempDir, 'app.yaml')
      await writeFile(
        configPath,
        ['name: proto-nested-app', 'design:', '  colors:', '    __proto__: "#000000"'].join('\n')
      )

      // CONTROL: the top-level position of the SAME key IS refused (-004), so the command does
      // refuse this key.
      const topLevelPath = join(tempDir, 'top-level.yaml')
      await writeFile(topLevelPath, ['name: proto-app', '__proto__:', '  polluted: yes'].join('\n'))
      const topLevel = await captureCliCommand('validate', [topLevelPath])
      expect(topLevel.exitCode).not.toBe(0)

      // WHEN: the nested config is validated.
      const result = await captureCliCommand('validate', [configPath])

      // THEN: it must not be reported as valid. Either a rejection or a
      // surfaced diagnostic satisfies this; silence does not.
      const output = `${result.stdout}${result.stderr}`
      const reportedClean = result.exitCode === 0 && !/__proto__/.test(output)
      expect(reportedClean).toBe(false)
    }
  )

  test(
    'API-SECURITY-PROTO-POLLUTION-REGRESSION: polluted keys are neutralised on both the record and config paths',
    { tag: ['@regression', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      test.setTimeout(120_000)

      await startServerWithSchema(notesApp)
      await createAuthenticatedMember({ email: 'proto-regression@example.com' })

      await test.step('API-SECURITY-PROTO-POLLUTION-001: __proto__.id does not break later creates', async () => {
        const ownIdKey = await request.post('/api/tables/notes/records', {
          data: { fields: { id: 99, title: 'own id key' } },
        })
        expect(ownIdKey.status()).toBe(400)

        const attack = await request.post('/api/tables/notes/records', {
          ...rawJsonBody('{"__proto__":{"id":"polluted"}}'),
        })
        await expectUndeclaredProtoKey(attack)

        const after = await request.post('/api/tables/notes/records', {
          data: { fields: { title: 'clean create' } },
        })
        expect(after.status()).toBe(201)
      })

      await test.step('API-SECURITY-PROTO-POLLUTION-002: __proto__.fields does not corrupt flat-body detection', async () => {
        const attack = await request.post('/api/tables/notes/records', {
          ...rawJsonBody('{"__proto__":{"fields":{"title":"polluted"}}}'),
        })
        await expectUndeclaredProtoKey(attack)

        const flatAfter = await request.post('/api/tables/notes/records', {
          data: { title: 'flat after' },
        })
        expect(flatAfter.status()).toBe(201)
        expect((await flatAfter.json()).fields.title).toBe('flat after')
      })

      await test.step('API-SECURITY-PROTO-POLLUTION-003: constructor.prototype creates no column', async () => {
        const attack = await request.post('/api/tables/notes/records', {
          data: { constructor: { prototype: { polluted: 'yes' } } },
        })
        expect(attack.status()).not.toBe(201)

        const columns = await executeQuery(`SELECT * FROM notes ORDER BY id`)
        expect(columns.rowCount).toBeGreaterThanOrEqual(1)
        const columnNames = Object.keys(columns.rows[0])
        expect(columnNames).toContain('title')
        expect(columnNames).not.toContain('constructor')
        expect(columnNames).not.toContain('polluted')
      })

      await test.step('API-SECURITY-PROTO-POLLUTION-004: a top-level __proto__ config key is refused', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-proto-reg-'))
        const configPath = join(tempDir, 'app.yaml')
        await writeFile(configPath, ['name: proto-app', '__proto__:', '  polluted: yes'].join('\n'))
        const result = await captureCliCommand('validate', [configPath])
        expect(result.exitCode).not.toBe(0)
        expect(`${result.stdout}${result.stderr}`).toMatch(/__proto__/)
      })

      // ── Story: API-SECURITY-PROTO-POLLUTION-REGRESSION-2 ──
      {
        const { tempDir } =
          await test.step('API-SECURITY-PROTO-POLLUTION-REGRESSION-2: a __proto__ key in a pattern-keyed record is surfaced, not silently dropped', async () => {
            // The criterion is stated positively, against the CLI's own success signature: a config
            // the engine did not fully accept must not receive the clean bill of health that a good
            // one gets. `validate.ts:398` prints `Valid configuration: <name>` on the accepting
            // path and nothing else does, which makes its ABSENCE a precise oracle rather than a
            // proxy.
            const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-proto-reg2-'))

            // CONTROL 1 — a well-formed config with a legitimate `design.colors` entry
            // is accepted, and this is what acceptance looks like. Without it, every
            // assertion below is also satisfied by a CLI that rejects everything.
            const goodPath = join(tempDir, 'good.yaml')
            await writeFile(
              goodPath,
              ['name: proto-good-app', 'design:', '  colors:', '    primary: "#000000"'].join('\n')
            )
            const good = await captureCliCommand('validate', [goodPath])
            expect(good.exitCode).toBe(0)
            expect(`${good.stdout}${good.stderr}`).toMatch(/Valid configuration/)

            // CONTROL 2 — the SAME key at the top level is refused, so the engine is
            // not simply blind to `__proto__`.
            const topLevelPath = join(tempDir, 'top-level.yaml')
            await writeFile(
              topLevelPath,
              ['name: proto-app', '__proto__:', '  polluted: yes'].join('\n')
            )
            expect((await captureCliCommand('validate', [topLevelPath])).exitCode).not.toBe(0)
            return { tempDir }
          })

        await test.step('API-SECURITY-PROTO-POLLUTION-005: nested __proto__ is not reported as valid', async () => {
          const configPath = join(tempDir, 'app.yaml')
          await writeFile(
            configPath,
            ['name: proto-nested-app', 'design:', '  colors:', '    __proto__: "#000000"'].join(
              '\n'
            )
          )
          const result = await captureCliCommand('validate', [configPath])
          const output = `${result.stdout}${result.stderr}`

          // THEN: this config does NOT get the clean bill of health CONTROL 1
          // got. Its author is told the file was not taken whole.
          expect(output).not.toMatch(/Valid configuration/)

          // AND: whatever the engine reports, it names the key it objected to.
          // A bare non-zero exit would satisfy "not accepted" while leaving the
          // author no way to find the offending line
          expect(output).toMatch(/__proto__/)
        })
      }
    }
  )
})
