/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  foldStorageKeyCase,
  compareStorageKeys,
  isCanonicalStorageKey,
  isStagingName,
  isStoreMarkName,
  engineFolderOf,
  isPrivateAttachmentKey,
  isSecondStorageKeySpelling,
  storageKeyCollisionForm,
  stripStorageKeyUuidPrefix,
} from './storage-key'

/** Sorts 100,000 keys four times: a hang catcher under load, not a performance bound. */
const SORT_COMPARISON_TIMEOUT_MS = 30_000

describe('stripStorageKeyUuidPrefix', () => {
  test('strips a canonical <uuid>-<filename> prefix, exposing the original filename', () => {
    const key = '94c1c3e6-a6eb-4c59-b5e4-99ad157886f7-console-upload.png'
    expect(stripStorageKeyUuidPrefix(key)).toBe('console-upload.png')
  })

  test('preserves filenames that themselves contain hyphens', () => {
    const key = '00000000-0000-4000-8000-000000000001-my-report-2026.pdf'
    expect(stripStorageKeyUuidPrefix(key)).toBe('my-report-2026.pdf')
  })

  test('matches the uuid prefix case-insensitively', () => {
    const key = '94C1C3E6-A6EB-4C59-B5E4-99AD157886F7-Photo.JPEG'
    expect(stripStorageKeyUuidPrefix(key)).toBe('Photo.JPEG')
  })

  test('returns a verbatim key (no uuid prefix) unchanged — public explicitPath uploads', () => {
    expect(stripStorageKeyUuidPrefix('reports/quarterly.pdf')).toBe('reports/quarterly.pdf')
  })

  test('returns a bare filename unchanged when no prefix is present', () => {
    expect(stripStorageKeyUuidPrefix('logo.svg')).toBe('logo.svg')
  })

  test('does not strip a near-miss that is not a full uuid', () => {
    const key = '1234-abcd-not-a-uuid.txt'
    expect(stripStorageKeyUuidPrefix(key)).toBe(key)
  })
})

describe('isCanonicalStorageKey', () => {
  test.each([
    'logo.png',
    'public/logo.png',
    '94c1c3e6-a6eb-4c59-b5e4-99ad157886f7-report..final.pdf',
    'a/b/c/.hidden',
    '%2e%2e/encoded-stays-literal.txt',
  ])('accepts %j', (key) => {
    expect(isCanonicalStorageKey(key)).toBe(true)
  })

  test.each([
    '',
    '/logo.png',
    'logo.png/',
    'a//logo.png',
    './logo.png',
    'a/./logo.png',
    'a/../logo.png',
    '..',
    'a\\logo.png',
    'logo.png\u0000.txt',
  ])('refuses %j, a second spelling of another key', (key) => {
    expect(isCanonicalStorageKey(key)).toBe(false)
  })
})

describe('isCanonicalStorageKey — a key no provider can store is refused', () => {
  test('a segment of 255 bytes is accepted, 256 refused', () => {
    expect(isCanonicalStorageKey(`a/${'x'.repeat(255)}`)).toBe(true)
    expect(isCanonicalStorageKey(`a/${'x'.repeat(256)}`)).toBe(false)
  })

  test('segment length counts UTF-8 bytes', () => {
    expect(isCanonicalStorageKey('é'.repeat(127))).toBe(true)
    expect(isCanonicalStorageKey('é'.repeat(128))).toBe(false)
  })

  test('a key of 1024 bytes is accepted, 1025 refused', () => {
    const key = Array.from({ length: 4 }, () => 'x'.repeat(254)).join('/') // 1019 bytes
    expect(isCanonicalStorageKey(`${key}/abcd`)).toBe(true)
    expect(isCanonicalStorageKey(`${key}/abcde`)).toBe(false)
  })
})

describe('isCanonicalStorageKey — Windows spellings', () => {
  test.each(['a:b.png', 'notes/report.pdf.', 'report.pdf ', 'dir./a.png', 'a?.png', 'a\u0001.png'])(
    'refuses %j on a Windows disk, which would open another name',
    (key) => {
      expect(isCanonicalStorageKey(key, { windows: true })).toBe(false)
    }
  )

  test.each(['a:b.png', 'report.pdf ', 'notes/report.pdf.'])(
    'keeps %j an ordinary key everywhere else',
    (key) => {
      expect(isCanonicalStorageKey(key)).toBe(true)
    }
  )

  test('accepts an ordinary key on a Windows disk', () => {
    expect(isCanonicalStorageKey('public/a.b-c d.png', { windows: true })).toBe(true)
  })
})

describe('storageKeyCollisionForm', () => {
  const caseSensitive = { caseInsensitive: false } as const
  const caseInsensitive = { caseInsensitive: true } as const

  test('composes to NFC on every host', () => {
    expect(storageKeyCollisionForm('briefs/cafe\u0301.txt', caseSensitive)).toBe(
      'briefs/caf\u00e9.txt'
    )
    expect(storageKeyCollisionForm('briefs/cafe\u0301.txt', caseInsensitive)).toBe(
      'briefs/caf\u00e9.txt'
    )
  })

  test('keeps letter case unless the host folds it', () => {
    expect(storageKeyCollisionForm('Briefs/Q1.txt', caseSensitive)).toBe('Briefs/Q1.txt')
    expect(storageKeyCollisionForm('Briefs/Q1.txt', caseInsensitive)).toBe('briefs/q1.txt')
  })

  test('folds with no locale rule: I, \u0130, \u00df and \u1e9e fold the same everywhere', () => {
    // A Turkish locale would give a dotless \u0131 for I and a bare i for \u0130.
    expect(storageKeyCollisionForm('I', caseInsensitive)).toBe('i')
    expect(storageKeyCollisionForm('\u0130', caseInsensitive)).toBe('i\u0307')
    // \u00df meets ss (an accepted over-refusal), and capital \u1e9e meets it too.
    expect(storageKeyCollisionForm('Stra\u00dfe', caseInsensitive)).toBe('strasse')
    expect(storageKeyCollisionForm('STRA\u1e9eE', caseInsensitive)).toBe('strasse')
  })

  test('folds the letters a disk folds beyond lower-casing: long s and the Kelvin sign', () => {
    expect(storageKeyCollisionForm('brief\u017f/Q1.txt', caseInsensitive)).toBe('briefs/q1.txt')
    expect(storageKeyCollisionForm('\u212aey.txt', caseInsensitive)).toBe('key.txt')
    // A disk that keeps case keeps them as written.
    expect(storageKeyCollisionForm('brief\u017f/Q1.txt', caseSensitive)).toBe('brief\u017f/Q1.txt')
  })

  test('reads a final sigma as sigma, wherever it falls', () => {
    expect(storageKeyCollisionForm('\u039f\u0394\u039f\u03a3', caseInsensitive)).toBe(
      storageKeyCollisionForm('\u03bf\u03b4\u03bf\u03c3', caseInsensitive)
    )
  })
})

describe('isSecondStorageKeySpelling', () => {
  test('a key is never a second spelling of itself', () => {
    expect(isSecondStorageKeySpelling('a/B.txt', 'a/B.txt', { caseInsensitive: true })).toBe(false)
  })

  test('a decomposed spelling is a second spelling on every host', () => {
    for (const caseInsensitive of [false, true]) {
      expect(
        isSecondStorageKeySpelling('caf\u00e9.txt', 'cafe\u0301.txt', { caseInsensitive })
      ).toBe(true)
    }
  })

  test('on a case-sensitive host two cased spellings stay two keys', () => {
    expect(
      isSecondStorageKeySpelling('briefs/Q1-Client-Brief.txt', 'briefs/q1-client-brief.txt', {
        caseInsensitive: false,
      })
    ).toBe(false)
  })

  test('a long s is a second spelling of an s only where the host ignores case', () => {
    const stored = 'briefs/Q1-Client-Brief.txt'
    const candidate = 'brief\u017f/Q1-Client-Brief.txt'
    expect(isSecondStorageKeySpelling(stored, candidate, { caseInsensitive: true })).toBe(true)
    expect(isSecondStorageKeySpelling(stored, candidate, { caseInsensitive: false })).toBe(false)
  })

  test('on a case-insensitive host two cased spellings are one key', () => {
    expect(
      isSecondStorageKeySpelling('briefs/Q1-Client-Brief.txt', 'briefs/q1-client-brief.txt', {
        caseInsensitive: true,
      })
    ).toBe(true)
  })
})

describe('engineFolderOf', () => {
  test('names the engine folder a key is in', () => {
    expect(engineFolderOf('ai-chat/0f5c')).toBe('chat')
    expect(engineFolderOf('record-comments/0f5c/quote.pdf')).toBe('comment')
    expect(engineFolderOf('signature-evidence/requests/r-1/signed.pdf')).toBe('signature')
    expect(engineFolderOf('browser-runs/r-1/01-home.png')).toBe('run-screenshot')
  })

  test('reads every spelling a storage host could resolve to one file', () => {
    expect(engineFolderOf('Signature-Evidence/E-1.png')).toBe('signature')
    expect(engineFolderOf('\u017fignature-evidence/e-1.png')).toBe('signature')
    expect(engineFolderOf('//signature-evidence/e-1.png')).toBe('signature')
    expect(engineFolderOf('BROWSER-RUNS/r-1/01-home.png')).toBe('run-screenshot')
  })

  test('answers nothing for a file an app keeps for itself', () => {
    expect(engineFolderOf('signature-evidence')).toBeUndefined()
    expect(engineFolderOf('contracts/signature-evidence/e-1.png')).toBeUndefined()
    expect(engineFolderOf('')).toBeUndefined()
  })
})

describe('isPrivateAttachmentKey', () => {
  test('names a chat attachment key in any case', () => {
    expect(isPrivateAttachmentKey('ai-chat/0f5c')).toBe(true)
    expect(isPrivateAttachmentKey('AI-Chat/0f5c')).toBe(true)
    expect(isPrivateAttachmentKey('AI-CHAT/0f5c')).toBe(true)
    expect(isPrivateAttachmentKey('record-comments/0f5c/quote.pdf')).toBe(true)
    expect(isPrivateAttachmentKey('Record-Comments/0f5c/quote.pdf')).toBe(true)
  })

  test('leaves every other key alone', () => {
    expect(isPrivateAttachmentKey('ai-chat')).toBe(false)
    expect(isPrivateAttachmentKey('public/ai-chat/x')).toBe(false)
    expect(isPrivateAttachmentKey('8f1e-ai-chat-notes.txt')).toBe(false)
  })
})

describe('compareStorageKeys (UTF-8 byte order, as an object store lists)', () => {
  test('orders ASCII keys as plain string comparison does', () => {
    expect(['b', 'a/b', 'a-c', 'a'].toSorted(compareStorageKeys)).toEqual(['a', 'a-c', 'a/b', 'b'])
  })

  test('a key sorts after every key it extends', () => {
    expect(compareStorageKeys('projects/20', 'projects/2026')).toBeLessThan(0)
    expect(compareStorageKeys('projects/2026', 'projects/20')).toBeGreaterThan(0)
    expect(compareStorageKeys('same', 'same')).toBe(0)
  })

  test('a character above U+FFFF sorts after U+FFFD, where UTF-16 order puts it before', () => {
    const emoji = 'notes/\u{1F4C4}.txt'
    const replacement = 'notes/\uFFFD.txt'
    expect(emoji < replacement).toBe(true)
    expect(compareStorageKeys(emoji, replacement)).toBeGreaterThan(0)
    expect(
      Buffer.compare(Buffer.from(emoji, 'utf8'), Buffer.from(replacement, 'utf8'))
    ).toBeGreaterThan(0)
  })

  test('two characters above U+FFFF compare by code point, even sharing a high surrogate', () => {
    // U+1F4C4 and U+1F4C5 share the high surrogate \uD83D and differ in the low one
    expect(compareStorageKeys('a/\u{1F4C4}', 'a/\u{1F4C5}')).toBeLessThan(0)
    // U+10000 and U+1F600 differ already in the high surrogate
    expect(compareStorageKeys('\u{1F600}', '\u{10000}')).toBeGreaterThan(0)
    expect(compareStorageKeys('x\u{1F600}y', 'x\u{1F600}y')).toBe(0)
  })

  test('a prefix sorts first, whichever side it is on and whatever plane it ends in', () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ['', 'a'],
      ['a', 'ab'],
      ['\u{1F4C4}', '\u{1F4C4}a'],
      ['\u{1F4C4}', '\u{1F4C4}\u{1F4C4}'],
      ['\uFFFD', '\uFFFD\u{10000}'],
    ]
    pairs.forEach(([shorter, longer]) => {
      expect(compareStorageKeys(shorter, longer)).toBeLessThan(0)
      expect(compareStorageKeys(longer, shorter)).toBeGreaterThan(0)
    })
  })

  test('agrees with UTF-8 byte order over keys mixing the planes', () => {
    const alphabet = ['a', 'z', '/', '\u00E9', '\uE000', '\uFFFD', '\u{10000}', '\u{1F4C4}']
    const keys = Array.from({ length: 400 }, (_, index) =>
      Array.from({ length: 1 + (index % 5) }, (__, at) => alphabet[(index * 7 + at * 3) % 8]).join(
        ''
      )
    )
    const bytes = keys.toSorted((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)))
    expect(keys.toSorted(compareStorageKeys)).toEqual(bytes)
  })

  test(
    'sorts 100,000 keys faster than splitting each key into characters did',
    () => {
      // The readable comparison, kept as the oracle: two arrays of characters
      // per call
      const splitting = (a: string, b: string): number => {
        if (a === b) return 0
        const left = Array.from(a)
        const right = Array.from(b)
        const at = left.findIndex((char, index) => char !== right[index])
        if (at === -1) return -1
        if (at >= right.length) return 1
        return (left[at]?.codePointAt(0) ?? 0) - (right[at]?.codePointAt(0) ?? 0)
      }
      const keys = Array.from(
        { length: 100_000 },
        (_, index) =>
          `projects/2026/client-${(index * 7919) % 100_000}/report-\u{1F4C4}-${index}.pdf`
      )
      const time = (
        compare: (a: string, b: string) => number
      ): readonly [number, readonly string[]] => {
        const start = performance.now()
        const sorted = keys.toSorted(compare)
        return [performance.now() - start, sorted]
      }

      const [before, expected] = time(splitting)
      // Best of three: a collection pause landing in one short run cannot flip the
      // verdict.
      const runs = [time(compareStorageKeys), time(compareStorageKeys), time(compareStorageKeys)]
      const after = Math.min(...runs.map(([elapsed]) => elapsed))

      runs.forEach(([, actual]) => expect(actual).toEqual(expected))
      expect(after).toBeLessThan(before)
    },
    SORT_COMPARISON_TIMEOUT_MS
  )
})

describe('a staged-write name is reserved', () => {
  const STAGED = '.sovrium-staging-94c1c3e6-a6eb-4c59-b5e4-99ad157886f7'

  test('isStagingName reads the name a write stages its bytes under, in any letter case', () => {
    expect(isStagingName(STAGED)).toBe(true)
    expect(isStagingName(STAGED.toUpperCase())).toBe(true)
    expect(isStagingName('.sovrium-staging-notes.txt')).toBe(false)
    expect(isStagingName(`${STAGED}.txt`)).toBe(false)
  })

  test.each([STAGED, `docs/${STAGED}`, `docs/${STAGED.toUpperCase()}`])(
    'refuses %j as a key',
    (key) => {
      expect(isCanonicalStorageKey(key)).toBe(false)
    }
  )

  test('a key that only starts like one is a key like any other', () => {
    expect(isCanonicalStorageKey('docs/.sovrium-staging-notes.txt')).toBe(true)
  })
})

describe('foldStorageKeyCase', () => {
  test('meets the spellings a disk folding case and Unicode form opens as one name', () => {
    expect(foldStorageKeyCase('\u017Fitemap.xml')).toBe(foldStorageKeyCase('sitemap.xml'))
    expect(foldStorageKeyCase('\u212Aiosk.svg')).toBe(foldStorageKeyCase('kiosk.svg'))
    expect(foldStorageKeyCase('cafe\u0301')).toBe(foldStorageKeyCase('caf\u00E9'))
    expect(foldStorageKeyCase('Brief.TXT')).toBe('brief.txt')
  })

  test('keeps names that differ by more than case or form apart', () => {
    expect(foldStorageKeyCase('kiosque.svg')).not.toBe(foldStorageKeyCase('kiosk.svg'))
  })
})

describe('isStoreMarkName', () => {
  test('names the store mark at the folder root, in any letter case', () => {
    expect(isStoreMarkName('.sovrium-store')).toBe(true)
    expect(isStoreMarkName('.SOVRIUM-STORE')).toBe(true)
    expect(isStoreMarkName('.\u017fovrium-\u017ftore')).toBe(true)
    expect(isStoreMarkName('.sovrium-\u017fTORE')).toBe(true)
    expect(isStoreMarkName('docs/.sovrium-store')).toBe(false)
    expect(isStoreMarkName('.sovrium-store.txt')).toBe(false)
  })

  test('the store mark is never a canonical key', () => {
    expect(isCanonicalStorageKey('.sovrium-store')).toBe(false)
    expect(isCanonicalStorageKey('.Sovrium-Store')).toBe(false)
    expect(isCanonicalStorageKey('docs/.sovrium-store')).toBe(true)
  })
})
