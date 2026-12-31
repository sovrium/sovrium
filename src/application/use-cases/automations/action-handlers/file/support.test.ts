/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { OutboundHttpLive } from '@/infrastructure/egress/outbound-http-live'
import { autoDelimiter, csvCell, dropLeadingLines, parseCsvDocument } from './csv'
import { isSelfContainedSource, mimeByExt, OutboundUrlBlockedError, resolveSource } from './support'

/**
 * `resolveSource` must SSRF-guard `http(s)://` sources via
 * `validateOutboundUrl` BEFORE fetching. A private/loopback/link-local target
 * must fail with `OutboundUrlBlockedError` and the network `fetch` must NEVER
 * run (so nothing is fetched, and the upload handler stores nothing). The guard
 * is always-on and relaxes only under the explicit
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out, on which a public URL resolves.
 *
 * `fetch` is injected via a per-test `globalThis.fetch` stub (save/restore) so
 * we can assert it is NOT called on a block and IS called on the opt-out path —
 * NO `mock.module()` (which contaminates Bun's process-global module cache).
 */

const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE
const ORIGINAL_FETCH = globalThis.fetch

const restoreEnv = () => {
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
  if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
  else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
}

// `resolveSource`'s http(s) branch never yields the StorageService, but the
// effect's R channel still requires it — provide an unused stub layer.
const StubStorage = Layer.succeed(
  StorageService,
  StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => Effect.die('unexpected getMetadata'),
    list: () => Effect.die('unexpected list'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })
)

const runResolve = (source: string) =>
  Effect.runPromise(
    Effect.result(resolveSource(source)).pipe(
      // The real guarded egress: these tests pin the guard itself, not a fake of it.
      withinReach(NEUTRAL_REACH),
      Effect.provide(Layer.mergeAll(StubStorage, OutboundHttpLive))
    )
  )

describe('resolveSource — SSRF guard', () => {
  describe('enforcement ON (opt-out blanked)', () => {
    let fetchCalls = 0

    beforeEach(() => {
      delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
      delete process.env.SOVRIUM_ALLOW_INSECURE
      fetchCalls = 0
      globalThis.fetch = (() => {
        fetchCalls += 1
        return Promise.reject(new Error('fetch must not run for a blocked source'))
      }) as unknown as typeof fetch
    })
    afterEach(() => {
      globalThis.fetch = ORIGINAL_FETCH
      restoreEnv()
    })

    test('blocks a link-local (cloud-metadata) source without fetching', async () => {
      const result = await runResolve('http://169.254.169.254/latest/meta-data/')
      expect(result._tag).toBe('Failure')
      if (result._tag === 'Failure') {
        expect(result.failure).toBeInstanceOf(OutboundUrlBlockedError)
        expect(result.failure).toMatchObject({ reason: 'link-local' })
      }
      expect(fetchCalls).toBe(0)
    })

    test('blocks an RFC1918 private-host source without fetching', async () => {
      const result = await runResolve('http://10.0.0.1/internal-secret.png')
      expect(result._tag).toBe('Failure')
      if (result._tag === 'Failure') {
        expect(result.failure).toMatchObject({ reason: 'private-host' })
      }
      expect(fetchCalls).toBe(0)
    })

    test('blocks a loopback source without fetching', async () => {
      const result = await runResolve('http://127.0.0.1:9999/secret')
      expect(result._tag).toBe('Failure')
      if (result._tag === 'Failure') {
        expect(result.failure).toMatchObject({ reason: 'localhost' })
      }
      expect(fetchCalls).toBe(0)
    })
  })

  describe('opt-out ON (SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1)', () => {
    let fetchedUrl: string | undefined

    beforeEach(() => {
      process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
      delete process.env.SOVRIUM_ALLOW_INSECURE
      fetchedUrl = undefined
      globalThis.fetch = ((input: RequestInfo | URL) => {
        fetchedUrl = String(input)
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          })
        )
      }) as unknown as typeof fetch
    })
    afterEach(() => {
      globalThis.fetch = ORIGINAL_FETCH
      restoreEnv()
    })

    test('a permitted source resolves to fetched bytes (guard not unconditional)', async () => {
      const result = await runResolve('http://127.0.0.1:4300/files/image.png')
      expect(result._tag).toBe('Success')
      if (result._tag === 'Success') {
        expect(Array.from(result.success.bytes)).toEqual([1, 2, 3])
        expect(result.success.detectedMime).toBe('image/png')
      }
      expect(fetchedUrl).toBe('http://127.0.0.1:4300/files/image.png')
    })
  })

  describe('a source that carries its own bytes opens no request', () => {
    afterEach(restoreEnv)

    test('a data: URI resolves without touching the outbound guard', async () => {
      delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
      delete process.env.SOVRIUM_ALLOW_INSECURE
      const result = await runResolve('data:text/plain,hello')
      expect(result._tag).toBe('Success')
      if (result._tag === 'Success') {
        expect(new TextDecoder().decode(result.success.bytes)).toBe('hello')
      }
    })
  })
})

/**
 * Unit coverage for the CSV codec — the edge cases an E2E automation spec
 * cannot reach cheaply: delimiter ties, blank-line accounting in `skipRows`,
 * CRLF preservation, and malformed quoting.
 */

describe('csvCell — delimiter-aware quoting', () => {
  test('quotes a value containing the ACTIVE delimiter', () => {
    expect(csvCell('urgent|follow-up', '|')).toBe('"urgent|follow-up"')
    expect(csvCell('a;b', ';')).toBe('"a;b"')
  })

  test('leaves a non-active delimiter bare — legal and lossless', () => {
    expect(csvCell('urgent|follow-up', ',')).toBe('urgent|follow-up')
    expect(csvCell('a;b', ',')).toBe('a;b')
  })

  test('always quotes the RFC 4180 mandatory set', () => {
    expect(csvCell('say "hi"', ',')).toBe('"say ""hi"""')
    expect(csvCell('line1\nline2', ',')).toBe('"line1\nline2"')
    expect(csvCell('line1\rline2', ',')).toBe('"line1\rline2"')
  })

  test('renders nullish as an empty, unquoted cell', () => {
    expect(csvCell(undefined, ',')).toBe('')
    expect(csvCell(null, ',')).toBe('')
  })
})

describe('csvCell — formula neutralisation', () => {
  test('prefixes a text value a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("https://evil.example","Open")', ',')).toBe(
      `"'=HYPERLINK(""https://evil.example"",""Open"")"`
    )
    expect(csvCell('@cmd', ';')).toBe("'@cmd")
  })

  test('quotes on the active delimiter after prefixing', () => {
    expect(csvCell("=cmd|' /C calc'!A0", '|')).toBe(`"'=cmd|' /C calc'!A0"`)
    expect(csvCell("=cmd|' /C calc'!A0", ',')).toBe("'=cmd|' /C calc'!A0")
  })

  test('writes a number as-is, negative included', () => {
    expect(csvCell(-5, ',')).toBe('-5')
    expect(csvCell(-5, ';')).toBe('-5')
  })
})

describe('autoDelimiter — count wins, not first match', () => {
  test('picks the delimiter that occurs most often', () => {
    expect(autoDelimiter('nom;prenom;ville, pays')).toBe(';')
    expect(autoDelimiter('a,b,c;d')).toBe(',')
    expect(autoDelimiter('a\tb\tc,d')).toBe('\t')
    expect(autoDelimiter('a|b|c,d')).toBe('|')
  })

  test('ignores delimiters inside quoted fields', () => {
    // One real `;` separator; the three commas are all inside quotes.
    expect(autoDelimiter('"a,b,c";d')).toBe(';')
  })

  test('falls back to comma on a tie or when no candidate appears', () => {
    expect(autoDelimiter('a;b,c')).toBe(',')
    expect(autoDelimiter('single-column')).toBe(',')
    expect(autoDelimiter('')).toBe(',')
  })

  test('samples the first NON-BLANK line of the text it is given', () => {
    expect(autoDelimiter('\n\nnom;prenom;ville\nx;y;z')).toBe(';')
  })
})

describe('dropLeadingLines — skipRows means "drop N leading lines"', () => {
  test('drops exactly N non-blank lines', () => {
    expect(dropLeadingLines('# a\n# b\nname,email\nAlice,a@x', 2)).toBe('name,email\nAlice,a@x')
  })

  test('is a no-op for zero or negative counts', () => {
    expect(dropLeadingLines('a\nb', 0)).toBe('a\nb')
    expect(dropLeadingLines('a\nb', -1)).toBe('a\nb')
  })

  test('does not count blank lines toward the skip budget', () => {
    // The leading blank is consumed on the way to the first non-blank line, but
    // the blank AFTER it is not "leading" any more — it is left for the parser,
    // whose `skip_empty_lines` drops it. Asserted rather than trimmed here so
    // the boundary is explicit: `dropLeadingLines` counts non-blank lines and
    // never rewrites what survives.
    expect(dropLeadingLines('\n# a\n\nname,email\nAlice,a@x', 1)).toBe('\nname,email\nAlice,a@x')
    expect(parseCsvDocument(dropLeadingLines('\n# a\n\nname,email\nAlice,a@x', 1), ',')).toEqual([
      ['name', 'email'],
      ['Alice', 'a@x'],
    ])
  })

  test('preserves the remainder verbatim, CRLF included', () => {
    expect(dropLeadingLines('# a\nname,email\r\nAlice,a@x', 1)).toBe('name,email\r\nAlice,a@x')
  })

  test('yields an empty document when the skip exhausts the input', () => {
    expect(dropLeadingLines('a\nb', 5)).toBe('')
  })
})

describe('parseCsvDocument — RFC 4180 document parsing', () => {
  test('keeps a quoted newline inside one record', () => {
    expect(parseCsvDocument('name,notes\nAlice,"one.\ntwo."\nBob,none', ',')).toEqual([
      ['name', 'notes'],
      ['Alice', 'one.\ntwo.'],
      ['Bob', 'none'],
    ])
  })

  test('trims unquoted cells but leaves quoted content verbatim', () => {
    expect(parseCsvDocument('code,label\n"  007  ",Widget\n  008  ,Gadget', ',')).toEqual([
      ['code', 'label'],
      ['  007  ', 'Widget'],
      ['008', 'Gadget'],
    ])
  })

  test('tolerates ragged rows, blank lines and a trailing newline', () => {
    expect(parseCsvDocument('a,b,c\n\n1,2\n3,4,5,6\n', ',')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2'],
      ['3', '4', '5', '6'],
    ])
  })

  test('returns undefined rather than throwing on an unterminated quote', () => {
    expect(parseCsvDocument('a,b\n"oops,2', ',')).toBeUndefined()
  })

  test('parses an empty document as no records', () => {
    expect(parseCsvDocument('', ',')).toEqual([])
  })
})

describe('isSelfContainedSource', () => {
  test('is true for data: URIs and http(s) URLs', () => {
    expect(isSelfContainedSource('data:text/csv;base64,QQ==')).toBe(true)
    expect(isSelfContainedSource('https://example.com/a.csv')).toBe(true)
    expect(isSelfContainedSource('http://example.com/a.csv')).toBe(true)
  })

  test('is false for a plain storage key, which keeps storage diagnostics', () => {
    expect(isSelfContainedSource('imports/data.csv')).toBe(false)
    expect(isSelfContainedSource('tmp/automations/x.csv')).toBe(false)
  })

  test('is false for a data: text with no comma, which resolveSource reads from storage', () => {
    expect(isSelfContainedSource('data:contract.pdf')).toBe(false)
    expect(isSelfContainedSource('data:text/plain,')).toBe(true)
  })
})

describe('mimeByExt — calendar and contact files', () => {
  test('a .ics key is a calendar file and a .vcf key a contact card', () => {
    expect(mimeByExt('board/workshop.ics')).toBe('text/calendar')
    expect(mimeByExt('people/ada.VCF')).toBe('text/vcard')
  })
})
