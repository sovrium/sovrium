/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { buildStoredZip } from '@/application/use-cases/automations/action-handlers/file/zip'
import { readDocumentForm } from './document-sources'
import type { ImportInput } from './input'

/**
 * Interrupting a Word import: with a converter that never answers, an abort
 * settles the read within a second, the converter's process is gone, its
 * temporary copy of the document is deleted, and the read answers
 * `interrupted`, so the command writes nothing and exits 130.
 */

/** A LibreOffice that records its pid and where it was told to write, then never answers. */
const HANGING_SOFFICE = `#!/bin/sh
here="$(dirname "$0")"
echo $$ > "$here/pid"
prev=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then echo "$arg" > "$here/outdir"; fi
  prev="$arg"
done
sleep 30
`

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
const encoder = new TextEncoder()

/** A one-paragraph Word file. */
const docx = (): Uint8Array =>
  buildStoredZip(
    Object.entries({
      '[Content_Types].xml':
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      '_rels/.rels': `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
      'word/_rels/document.xml.rels': `<Relationships xmlns="${PKG}"></Relationships>`,
      'word/document.xml': `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Volunteer sign-up</w:t></w:r></w:p></w:body></w:document>`,
    }).map(([name, text]) => ({ name, bytes: encoder.encode(text) }))
  )

const input = (bytes: Uint8Array): ImportInput => ({
  display: 'volunteer-sheet.docx',
  path: '/nowhere/volunteer-sheet.docx',
  kind: 'file',
  manifest: undefined,
  exportKind: 'json',
  stem: 'volunteer-sheet',
  raw: new Map([['raw/volunteer-sheet.docx', bytes]]),
})

const ENV_KEYS = [
  'AI_PROVIDER',
  'AI_BASE_URL',
  'AI_API_KEY',
  'AI_MODEL',
  'OFFICE_PROVIDER',
  'OFFICE_SOFFICE_PATH',
  'OFFICE_TIMEOUT_MS',
]

describe.skipIf(process.platform === 'win32')('readDocumentForm, interrupted', () => {
  const fake = { dir: '' }
  const saved: Record<string, string | undefined> = {}

  beforeAll(async () => {
    fake.dir = await mkdtemp(join(tmpdir(), 'sovrium-hanging-soffice-'))
    await writeFile(join(fake.dir, 'soffice'), HANGING_SOFFICE)
    await chmod(join(fake.dir, 'soffice'), 0o755)
    ENV_KEYS.forEach((key) => {
      saved[key] = process.env[key]
    })
    Object.assign(process.env, {
      // A provider is configured, as a Word import requires; it is never asked.
      AI_PROVIDER: 'openai',
      AI_BASE_URL: 'http://127.0.0.1:9/v1',
      AI_API_KEY: 'unit-test-key',
      AI_MODEL: 'unit-test-model',
      OFFICE_PROVIDER: 'soffice',
      OFFICE_SOFFICE_PATH: join(fake.dir, 'soffice'),
      OFFICE_TIMEOUT_MS: '60000',
    })
  })

  afterAll(async () => {
    ENV_KEYS.forEach((key) => {
      const value = saved[key]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    })
    await rm(fake.dir, { recursive: true, force: true })
  })

  test('an abort during the conversion stops the converter, deletes the copy, and settles fast', async () => {
    const controller = new AbortController()
    const reading = readDocumentForm(
      input(docx()),
      { maxBytes: 20_971_520, maxPages: 50, timeoutMs: 120_000 },
      controller.signal
    )
    // The fake converter gets fifteen seconds to appear: a spawn on a loaded
    // machine can take seconds, and only its appearance is waited for.
    const waited = Date.now()
    while (!existsSync(join(fake.dir, 'outdir')) && Date.now() - waited < 15_000) {
      await Bun.sleep(20)
    }
    const pid = Number((await readFile(join(fake.dir, 'pid'), 'utf8')).trim())
    const scratch = (await readFile(join(fake.dir, 'outdir'), 'utf8')).trim()
    expect(existsSync(scratch)).toBe(true)

    const aborted = Date.now()
    controller.abort()
    const outcome = await reading
    // Settling within ten seconds tells the abort apart from the 120-second
    // conversion timeout (twelve times longer) with room for a loaded machine.
    expect(Date.now() - aborted).toBeLessThan(10_000)

    expect(outcome).toEqual({ kind: 'interrupted' })
    expect(() => process.kill(pid, 0)).toThrow()
    expect(existsSync(scratch)).toBe(false)
  }, 30_000)
})
