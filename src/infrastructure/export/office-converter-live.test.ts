/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { engineFileName, makeOfficeConverter } from './office-converter-live'

/**
 * The office engine only ever sees a fixed name of ours:
 * whatever the caller called the file, Gotenberg receives `input.<type>` and a
 * local LibreOffice writes `input.<type>` and reads `input.pdf` inside its
 * scratch directory. An RTF file is never sent.
 */

const PDF = new TextEncoder().encode('%PDF-1.4\n%fake\n')
const DOCX = new TextEncoder().encode('PK fake package')

const convert = (env: Record<string, string>, name: string) =>
  Effect.runPromise(Effect.result(makeOfficeConverter(env).convertToPdf({ name, bytes: DOCX })))

describe('engineFileName', () => {
  test.each([
    ['contract.docx', 'input.docx'],
    ['../../etc/Contrat Dupont.DOCX', 'input.docx'],
    ['/tmp/x/../../pwned.xlsx', 'input.xlsx'],
    ['deck.pptx', 'input.pptx'],
    ['minutes.odt', 'input.odt'],
    ['sheet.ods', 'input.ods'],
    ['slides.odp', 'input.odp'],
  ])('%s → %s', (name, expected) => {
    expect(engineFileName(name)).toBe(expected)
  })

  test.each(['letter.rtf', 'page.html', 'noextension', 'evil.docx/', 'a.docx\\b'])(
    '%s is not sent',
    (name) => {
      expect(engineFileName(name)).toBeUndefined()
    }
  )
})

describe('the Gotenberg road', () => {
  const received: string[] = []
  const server = { stop: () => {}, url: '' }

  beforeAll(() => {
    const listening = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const form = await request.formData()
        form.getAll('files').forEach((part) => {
          if (typeof part !== 'string') received.push(part.name)
        })
        return new Response(PDF, { headers: { 'content-type': 'application/pdf' } })
      },
    })
    server.url = `http://127.0.0.1:${String(listening.port)}`
    server.stop = () => void listening.stop(true)
  })

  afterAll(() => server.stop())

  test('the engine receives the fixed name, never the caller one', async () => {
    received.length = 0
    const env = { OFFICE_PROVIDER: 'gotenberg', OFFICE_URL: server.url }
    const result = await convert(env, '../../srv/Contrat Dupont (2026).docx')
    expect(result._tag).toBe('Success')
    expect(received).toEqual(['input.docx'])
  })

  test('an RTF file is refused and the engine is never called', async () => {
    received.length = 0
    const env = { OFFICE_PROVIDER: 'gotenberg', OFFICE_URL: server.url }
    const result = await convert(env, 'letter.rtf')
    expect(result._tag).toBe('Failure')
    expect(received).toEqual([])
  })
})

/** A stand-in `soffice`: records its arguments, then writes `<outdir>/input.pdf` as LibreOffice would. */
const FAKE_SOFFICE = `#!/bin/sh
log="$(dirname "$0")/args.log"
printf '%s\\n' "$@" > "$log"
outdir=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then outdir="$arg"; fi
  prev="$arg"
done
input="$prev"
base="$(basename "$input")"
printf '%%PDF-1.4\\n' > "$outdir/\${base%.*}.pdf"
`

/** A stand-in `soffice` whose PDF is one byte past 100 MiB: a sparse file, nothing written. */
const FAKE_SOFFICE_LARGE = `#!/bin/sh
outdir=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then outdir="$arg"; fi
  prev="$arg"
done
dd if=/dev/zero of="$outdir/input.pdf" bs=1 count=0 seek=104857601 2>/dev/null
`

describe.skipIf(process.platform === 'win32')('the local LibreOffice road', () => {
  const fake = { dir: '', path: '', large: '' }

  beforeAll(async () => {
    fake.dir = await mkdtemp(join(tmpdir(), 'sovrium-fake-soffice-'))
    fake.path = join(fake.dir, 'soffice')
    await writeFile(fake.path, FAKE_SOFFICE)
    await chmod(fake.path, 0o755)
    fake.large = join(fake.dir, 'soffice-large')
    await writeFile(fake.large, FAKE_SOFFICE_LARGE)
    await chmod(fake.large, 0o755)
  })

  test('a PDF past 100 MiB is refused by its size, never read whole', async () => {
    const env = { OFFICE_PROVIDER: 'soffice', OFFICE_SOFFICE_PATH: fake.large }
    const result = await convert(env, 'catalogue.docx')
    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure.reason).toBe('office_conversion_failed')
    expect(result.failure.message).toContain('larger than 100 MiB')
  })

  afterAll(async () => {
    await rm(fake.dir, { recursive: true, force: true })
  })

  test('writes and reads only the fixed names inside its scratch directory', async () => {
    const env = { OFFICE_PROVIDER: 'soffice', OFFICE_SOFFICE_PATH: fake.path }
    const result = await convert(env, '../../../tmp/pwned.docx')
    expect(result._tag).toBe('Success')
    const args = (await readFile(join(fake.dir, 'args.log'), 'utf8')).trim().split('\n')
    const input = args.at(-1) ?? ''
    expect(input.endsWith('/input.docx')).toBe(true)
    expect(input).toContain('sovrium-office-')
    expect(args.join('\n')).not.toContain('pwned')
  })
})
