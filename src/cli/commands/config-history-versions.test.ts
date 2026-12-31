/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  HISTORY_SIZE_CEILING_BYTES,
  bytesEqual,
  currentVersionIndex,
  exceedsSizeCeiling,
  formatRecordedAt,
  graphHash,
  isVersionName,
  jsonOut,
  isConfinedRelativePath,
  normaliseReloadMessage,
  parseVersionName,
  parseVersionRecord,
  planPrune,
  printable,
  projectNote,
  resolveVersionRef,
  rootAtTop,
  trustedRoot,
  versionNameAt,
} from './config-history-versions'

const version = (name: string) => ({ name, hash: parseVersionName(name).hash })

describe('parseVersionName', () => {
  test('reads the instant and the hash back out of a writer name', () => {
    expect(parseVersionName('2026-11-01T09-01-00-000Z-0f9e8d7c6b5a')).toEqual({
      recordedAt: '2026-11-01T09:01:00.000Z',
      hash: '0f9e8d7c6b5a',
    })
  })

  test('accepts a name without milliseconds', () => {
    expect(parseVersionName('2020-01-01T00-00-07Z-seed7')).toEqual({
      recordedAt: '2020-01-01T00:00:07.000Z',
      hash: 'seed7',
    })
  })

  test('a name in no known format keeps itself as its hash and has no instant', () => {
    expect(parseVersionName('handmade')).toEqual({ recordedAt: undefined, hash: 'handmade' })
  })

  test('round-trips with versionNameAt', () => {
    const name = versionNameAt(new Date('2026-11-15T09:10:51.411Z'), '942914531bb5')
    expect(name).toBe('2026-11-15T09-10-51-411Z-942914531bb5')
    expect(parseVersionName(name).recordedAt).toBe('2026-11-15T09:10:51.411Z')
  })
})

describe('formatRecordedAt', () => {
  test('prints the UTC date and time to the second', () => {
    expect(formatRecordedAt('2026-11-01T09:01:00.000Z')).toBe('2026-11-01 09:01:00 UTC')
  })

  test('says when the instant is unknown', () => {
    expect(formatRecordedAt(undefined)).toBe('unknown date')
  })
})

describe('normaliseReloadMessage', () => {
  test('joins lines and trims', () => {
    expect(normaliseReloadMessage('  a\nb  ')).toBe('a b')
    expect(normaliseReloadMessage('Open earlier on weekdays\nafter the survey')).toBe(
      'Open earlier on weekdays after the survey'
    )
  })

  test('cuts a long message to 199 characters and an ellipsis', () => {
    const cut = normaliseReloadMessage('x'.repeat(250))
    expect(cut).toBe(`${'x'.repeat(199)}…`)
    expect([...(cut ?? '')]).toHaveLength(200)
  })

  test('keeps a message of exactly 200 characters whole', () => {
    expect(normaliseReloadMessage('y'.repeat(200))).toBe('y'.repeat(200))
  })

  test('an empty or absent message is none', () => {
    expect(normaliseReloadMessage('')).toBeNull()
    expect(normaliseReloadMessage('   \n ')).toBeNull()
    expect(normaliseReloadMessage(undefined)).toBeNull()
  })
})

describe('exceedsSizeCeiling', () => {
  test('5 MiB is recorded, one byte more is not', () => {
    expect(exceedsSizeCeiling([HISTORY_SIZE_CEILING_BYTES])).toBe(false)
    expect(exceedsSizeCeiling([HISTORY_SIZE_CEILING_BYTES - 10, 11])).toBe(true)
  })
})

const v = (minute: number) =>
  `2026-11-01T09-${String(minute).padStart(2, '0')}-00-000Z-aaaaaaaaaaaa`

describe('planPrune', () => {
  test('drops the oldest beyond the limit', () => {
    const names = Array.from({ length: 25 }, (_, index) => v(index))
    expect(planPrune(names, 20, new Set(), undefined)).toEqual(names.slice(0, 5))
  })

  test('a restore keeps the version it restored and its record: the middle one is dropped', () => {
    expect(planPrune([v(1), v(2), v(3)], 2, new Set([v(1), v(3)]), v(3))).toEqual([v(2)])
  })

  test('at limit 1 two protected versions both stay', () => {
    expect(planPrune([v(1), v(2)], 1, new Set([v(1), v(2)]), v(2))).toEqual([])
  })

  test('the newest record of a restore survives a later prune, one over the limit', () => {
    expect(planPrune([v(1), v(2)], 1, new Set(), v(1))).toEqual([])
    expect(planPrune([v(1), v(2), v(3)], 1, new Set(), v(3))).toEqual([v(1), v(2)])
  })

  test('a limit of 0 drops nothing', () => {
    expect(planPrune([v(1), v(2)], 0, new Set(), undefined)).toEqual([])
  })
})

describe('parseVersionRecord', () => {
  test('reads a record file', () => {
    expect(
      parseVersionRecord({ root: 'app.yaml', source: 'reload', message: 'hi', engine: '1.2.3' })
    ).toEqual({ root: 'app.yaml', source: 'reload', message: 'hi', engine: '1.2.3' })
  })

  test('a missing message is none', () => {
    expect(parseVersionRecord({ root: 'app.ts', source: 'boot', engine: '1' })?.message).toBeNull()
  })

  test('refuses a record it cannot read', () => {
    expect(parseVersionRecord({ root: 'app.yaml', source: 'tuesday' })).toBeUndefined()
    expect(parseVersionRecord(null)).toBeUndefined()
    expect(parseVersionRecord({ source: 'boot' })).toBeUndefined()
  })
})

describe('rootAtTop', () => {
  test('finds the one root at the top of a version', () => {
    expect(rootAtTop(['app.yaml', 'pages.yaml'])).toBe('app.yaml')
    expect(rootAtTop(['config/pages.ts', 'app.ts'])).toBe('app.ts')
  })

  test('none, or two, is no root', () => {
    expect(rootAtTop(['pages.yaml'])).toBeUndefined()
    expect(rootAtTop(['app.yaml', 'app.json'])).toBeUndefined()
  })
})

describe('isConfinedRelativePath', () => {
  test('accepts a path inside the directory', () => {
    expect(isConfinedRelativePath('pages.yaml')).toBe(true)
    expect(isConfinedRelativePath('config/pages.yaml')).toBe(true)
  })

  test('refuses an absolute path or a climb out', () => {
    expect(isConfinedRelativePath('/etc/passwd')).toBe(false)
    expect(isConfinedRelativePath('../x')).toBe(false)
    expect(isConfinedRelativePath('config/../../x')).toBe(false)
    expect(isConfinedRelativePath('')).toBe(false)
  })
})

describe('resolveVersionRef', () => {
  // Newest first, as the list prints them.
  const versions = [
    version('2026-11-05T00-00-00-000Z-abcd1111aaaa'),
    version('2026-11-04T00-00-00-000Z-0f9e8d7c6b5a'),
    version('2026-11-03T00-00-00-000Z-abcd2222bbbb'),
    version('2026-11-02T00-00-00-000Z-1234567890ab'),
    version('2026-11-01T00-00-00-000Z-0f9e8d7c6b5a'),
  ]

  test('a number is a position, 1 the newest', () => {
    expect(resolveVersionRef('1', versions)).toEqual({ kind: 'found', index: 0 })
    expect(resolveVersionRef('3', versions)).toEqual({ kind: 'found', index: 2 })
  })

  test('a number past the end names nothing', () => {
    expect(resolveVersionRef('3', versions.slice(0, 2))).toEqual({ kind: 'unknown' })
    expect(resolveVersionRef('0', versions)).toEqual({ kind: 'unknown' })
  })

  test('a hash two versions bear names the newer one', () => {
    expect(resolveVersionRef('0f9e8d7c6b5a', versions)).toEqual({ kind: 'found', index: 1 })
  })

  test('a prefix two hashes share is ambiguous, with both candidates', () => {
    expect(resolveVersionRef('abcd', versions)).toEqual({
      kind: 'ambiguous',
      names: [versions[0]!.name, versions[2]!.name],
    })
  })

  test('a unique prefix names its version', () => {
    expect(resolveVersionRef('abcd2', versions)).toEqual({ kind: 'found', index: 2 })
  })

  test('a full name names its version', () => {
    expect(resolveVersionRef(versions[3]!.name, versions)).toEqual({ kind: 'found', index: 3 })
  })

  test('a prefix under four characters, or a path, names nothing', () => {
    expect(resolveVersionRef('abc', versions)).toEqual({ kind: 'unknown' })
    expect(resolveVersionRef('../x', versions)).toEqual({ kind: 'unknown' })
    expect(resolveVersionRef('zzzz', versions)).toEqual({ kind: 'unknown' })
  })
})

describe('currentVersionIndex', () => {
  test('the newest equal version is current, an older equal one is not', () => {
    expect(currentVersionIndex([true, false, true])).toBe(0)
    expect(currentVersionIndex([false, false, true])).toBe(2)
  })

  test('no equal version, no current one', () => {
    expect(currentVersionIndex([false, false])).toBeUndefined()
  })
})

describe('isVersionName', () => {
  test('only the name a writer gives is a version', () => {
    expect(isVersionName('2026-11-01T09-00-00-000Z-a1b2c3d4e5f6')).toBe(true)
    expect(isVersionName('notes')).toBe(false)
    expect(isVersionName('0-scratch')).toBe(false)
    expect(isVersionName('2026-11-01T09-00-00-000Z-a1b2c3d4e5f6.json')).toBe(false)
    expect(isVersionName('2020-01-01T00-00-07Z-seed7')).toBe(false)
  })
})

const file = (inProject: string, text: string) => ({
  inProject,
  bytes: new TextEncoder().encode(text),
})

describe('graphHash', () => {
  test('the same paths and bytes in two orders hash the same', () => {
    expect(graphHash([file('a.yaml', '1'), file('b.yaml', '2')])).toBe(
      graphHash([file('b.yaml', '2'), file('a.yaml', '1')])
    )
  })

  test('one byte changed in a partial, or a path renamed, changes the hash', () => {
    const base = graphHash([file('app.yaml', 'x'), file('pages.yaml', 'one')])
    expect(graphHash([file('app.yaml', 'x'), file('pages.yaml', 'onf')])).not.toBe(base)
    expect(graphHash([file('app.yaml', 'x'), file('menu.yaml', 'one')])).not.toBe(base)
    expect(base).toMatch(/^[0-9a-f]{12}$/)
  })

  test('a separator inside a content cannot spell another graph', () => {
    expect(graphHash([file('a', 'x\0b\0y')])).not.toBe(graphHash([file('a', 'x'), file('b', 'y')]))
  })
})

describe('bytesEqual', () => {
  test('two byte strings that decode to the same replacement character differ', () => {
    expect(bytesEqual(new Uint8Array([0xff]), new Uint8Array([0xfe]))).toBe(false)
    expect(new TextDecoder().decode(new Uint8Array([0xff]))).toBe(
      new TextDecoder().decode(new Uint8Array([0xfe]))
    )
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true)
    expect(bytesEqual(undefined, new Uint8Array([1]))).toBe(false)
  })
})

describe('control characters', () => {
  test('a stored message loses its control characters, a tab becomes a space', () => {
    expect(normaliseReloadMessage('a\u001b[31mb')).toBe('a[31mb')
    expect(normaliseReloadMessage('a\u0085b')).toBe('ab')
    expect(normaliseReloadMessage('a\tb')).toBe('a b')
  })

  test('the printer writes each control character as \\x and two hex digits', () => {
    expect(printable('\u001b[0m')).toBe('\\x1b[0m')
    expect(printable('\u0000')).toBe('\\x00')
    expect(printable('\u009b')).toBe('\\x9b')
    expect(printable('é')).toBe('é')
  })
})

describe('trustedRoot', () => {
  const files = ['app.yaml', 'pages.yaml']

  test('a recorded root the version holds is believed', () => {
    expect(trustedRoot('app.yaml', files)).toBe('app.yaml')
  })

  test('anything else falls back to the root found at the top', () => {
    expect(trustedRoot('../x.yaml', files)).toBe('app.yaml')
    expect(trustedRoot('/etc/x.yaml', files)).toBe('app.yaml')
    expect(trustedRoot('app.ts', files)).toBe('app.yaml')
    expect(trustedRoot('a/../app.yaml', files)).toBe('app.yaml')
    expect(trustedRoot(undefined, files)).toBe('app.yaml')
  })
})

describe('projectNote', () => {
  test('says so only when the version was recorded for another directory', () => {
    expect(projectNote('3', '/srv/app', '/srv/app')).toBeUndefined()
    expect(projectNote('3', '/srv/old', '/srv/app')).toBe(
      'Version 3 was recorded for /srv/old; restoring it into /srv/app.'
    )
    expect(projectNote('3', undefined, '/srv/app')).toBeUndefined()
  })

  test('a record keeps its project', () => {
    expect(
      parseVersionRecord({ root: 'app.yaml', source: 'boot', engine: '1', project: '/srv/app' })
        ?.project
    ).toBe('/srv/app')
  })
})

describe('invisible characters', () => {
  test('text output writes C0 and C1 as \\x, format characters and separators as \\u', () => {
    expect(printable('​')).toBe('\\u200b')
    expect(printable('‮')).toBe('\\u202e')
    expect(printable(' ')).toBe('\\u2028')
    expect(printable('­')).toBe('\\u00ad')
    expect(printable('\u0085')).toBe('\\x85')
    expect(printable('é')).toBe('é')
  })

  test('the JSON document escapes them all and parses back unchanged', () => {
    const value = { message: 'a\u0085b‮c d' }
    const out = jsonOut(value)
    expect(out).toContain('\\u0085')
    expect(out).toContain('\\u202e')
    expect(out).toContain('\\u2029')
    expect(out).not.toContain('\u0085')
    expect(out).not.toContain('‮')
    expect(out).not.toContain(' ')
    expect(JSON.parse(out)).toEqual(value)
  })

  test('a stored message loses them', () => {
    expect(normaliseReloadMessage('a​b‮c')).toBe('abc')
  })
})
