/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkUnbucketedUploadShape,
  checkBucketUploadPath,
  checkUploadFile,
  checkUploadPath,
  checkUploadPathType,
  isMimeTypeAllowed,
} from './upload-policy'
import type { Bucket } from '@/domain/models/app/buckets'

/** An environment that sets no global cap. */
const NO_CAP = {}

const file = (size: number) => ({ name: 'avatar-64.webp', size, type: 'image/webp' })

describe('checkUploadFile — a cap names the largest size accepted', () => {
  test("a file of exactly a bucket's maxFileSize is accepted, one byte more refused", () => {
    const bucket = { name: 'thumbnails', maxFileSize: 1024 } as Bucket
    expect(checkUploadFile(bucket, file(1024), NO_CAP)).toBeUndefined()
    expect(checkUploadFile(bucket, file(1025), NO_CAP)?.reason).toBe('file-too-large')
  })

  test('a file of exactly STORAGE_MAX_FILE_SIZE is accepted, one byte more refused', () => {
    const env = { STORAGE_MAX_FILE_SIZE: '1024' }
    const bucket = { name: 'system' } as Bucket
    expect(checkUploadFile(bucket, file(1024), env)).toBeUndefined()
    expect(checkUploadFile(bucket, file(1025), env)?.message).toContain('global limit of 1024')
  })
})

describe('checkUploadPath — a path is the only spelling of its key', () => {
  test.each(['public/logo.png', 'logo.png', 'a/b/c.txt'])('accepts %j', (path) => {
    expect(checkUploadPath(path)).toBeUndefined()
  })

  test.each(['logo.png/', 'public//logo.png', 'public/./logo.png', './logo.png', 'logo.png/.'])(
    'refuses %j, which a provider would store under another key',
    (path) => {
      expect(checkUploadPath(path)?.reason).toBe('invalid-path')
    }
  )
})

describe('checkUploadPath — a run’s screenshots', () => {
  test('are kept in a folder an app may store files in too', () => {
    expect(checkUploadPath('browser-runs/plan.pdf')).toBeUndefined()
  })
})

describe('checkUploadPath — a staged-write name is reserved', () => {
  test('refuses a path with a segment named like a write in progress, by name', () => {
    const rejection = checkUploadPath('docs/.sovrium-staging-94c1c3e6-a6eb-4c59-b5e4-99ad157886f7')
    expect(rejection?.reason).toBe('invalid-path')
    expect(rejection?.message).toBe(
      'Invalid path: a segment named ".sovrium-staging-<id>" is reserved'
    )
  })
})

describe('checkUploadPath — the store mark’s name is reserved', () => {
  test('refuses the store mark’s name in any letter case, by name', () => {
    for (const path of ['.sovrium-store', '.Sovrium-Store']) {
      const rejection = checkUploadPath(path)
      expect(rejection?.reason).toBe('invalid-path')
      expect(rejection?.message).toBe('Invalid path: ".sovrium-store" is reserved')
    }
  })

  test('a file of that name inside a folder is an ordinary key', () => {
    expect(checkUploadPath('docs/.sovrium-store')).toBeUndefined()
  })
})

describe('an overlong key is refused before any provider sees it', () => {
  const bucket = { name: 'docs' } as Bucket

  test('a filename filling one stored segment with its <uuid>- prefix is accepted, one byte more refused', () => {
    const fits = `${'a'.repeat(214)}.pdf`
    expect(
      checkUploadFile(bucket, { name: fits, size: 1, type: 'application/pdf' }, NO_CAP)
    ).toBeUndefined()
    const rejection = checkUploadFile(
      bucket,
      {
        name: `a${fits}`,
        size: 1,
        type: 'application/pdf',
      },
      NO_CAP
    )
    expect(rejection?.reason).toBe('invalid-filename')
    expect(rejection?.message).toContain('218 bytes')
  })

  test('filename length counts UTF-8 bytes, not characters', () => {
    const name = 'é'.repeat(110) // 220 bytes
    expect(checkUploadFile(bucket, { name, size: 1, type: 'text/plain' }, NO_CAP)?.reason).toBe(
      'invalid-filename'
    )
  })

  test('a path segment of 255 bytes is accepted, 256 refused', () => {
    expect(checkUploadPath(`public/${'a'.repeat(255)}`)).toBeUndefined()
    expect(checkUploadPath(`public/${'a'.repeat(256)}`)?.message).toContain('255 bytes')
  })

  test('a path of 1024 bytes is accepted, 1025 refused', () => {
    const fits = `${Array.from({ length: 4 }, () => 'a'.repeat(254)).join('/')}/abcd`
    expect(new TextEncoder().encode(fits).length).toBe(1024)
    expect(checkUploadPath(fits)).toBeUndefined()
    expect(checkUploadPath(`${fits}b`)?.message).toContain('1024 bytes')
  })
})

describe('Windows spellings are refused only where Windows stores the file', () => {
  const bucket = { name: 'docs' } as Bucket
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const onPlatform = <T>(value: string, run: () => T): T => {
    Object.defineProperty(process, 'platform', { ...platform, value })
    try {
      return run()
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  }
  const upload = (name: string) =>
    checkUploadFile(bucket, { name, size: 1, type: 'text/plain' }, NO_CAP)

  test('on Windows, a colon or a trailing dot or space is refused at the door', () => {
    onPlatform('win32', () => {
      expect(upload('a:b.txt')?.reason).toBe('invalid-filename')
      expect(upload('notes.txt.')?.reason).toBe('invalid-filename')
      expect(checkUploadPath('public/a:b.txt')?.reason).toBe('invalid-path')
      expect(checkUploadPath('public./a.txt')?.reason).toBe('invalid-path')
      expect(upload('notes.txt')).toBeUndefined()
    })
  })

  test('elsewhere, the same names stay accepted', () => {
    onPlatform('linux', () => {
      expect(upload('a:b.txt')).toBeUndefined()
      expect(checkUploadPath('public/a:b.txt')).toBeUndefined()
    })
  })
})

describe('checkUploadPath — the folders of the engine are reserved', () => {
  test('refuses a path under the chat attachment prefix, in any case', () => {
    expect(checkUploadPath('ai-chat/0f5c')?.reason).toBe('invalid-path')
    expect(checkUploadPath('AI-CHAT/0f5c')?.reason).toBe('invalid-path')
    expect(checkUploadPath('public/ai-chat/0f5c')).toBeUndefined()
  })

  test('refuses a path in the folder of signing files, in any case', () => {
    const signed = 'signature-evidence/requests/r-1/signed.pdf'
    for (const path of [signed, 'Signature-Evidence/e-1.png']) {
      expect(checkUploadPath(path)).toEqual({
        reason: 'invalid-path',
        message: 'Invalid path: this prefix is reserved',
      })
    }
    expect(checkUploadPath(`archive/${signed}`)).toBeUndefined()
  })
})

describe('checkUploadPathType — an explicit key is held to the bucket type list', () => {
  const quotes = {
    name: 'quote-documents',
    allowedMimeTypes: ['application/pdf', 'image/*'],
  } as Bucket

  test.each(['quotes/DV-2026-0142.pdf', 'scans/page-1.png', 'scans/page-1.WEBP'])(
    'accepts %j, whose extension names an allowed type',
    (path) => {
      expect(checkUploadPathType(quotes, path)).toBeUndefined()
    }
  )

  test.each(['quotes/DV-2026-0142.html', 'quotes/DV-2026-0142', 'quotes/DV-2026-0142.zz9'])(
    'refuses %j, whose extension names another type or none',
    (path) => {
      expect(checkUploadPathType(quotes, path)?.reason).toBe('mime-type-not-allowed')
    }
  )

  test('a bucket that declares no list, or an empty one, takes any key', () => {
    expect(checkUploadPathType({ name: 'misc' } as Bucket, 'a/b')).toBeUndefined()
    expect(
      checkUploadPathType({ name: 'misc', allowedMimeTypes: [] } as Bucket, 'a/b.html')
    ).toBeUndefined()
  })

  test('refuses a path type with the same words as a file type the bucket does not take', () => {
    expect(checkUploadPathType(quotes, 'quotes/DV-2026-0142.html')?.message).toBe(
      "File type 'text/html' is not allowed. Allowed types: application/pdf, image/*"
    )
    expect(
      checkUploadFile(quotes, { name: 'DV-2026-0142.html', size: 10, type: 'text/html' }, NO_CAP)
        ?.message
    ).toBe(checkUploadPathType(quotes, 'quotes/DV-2026-0142.html')?.message)
  })

  test('checkBucketUploadPath reports the spelling before the type', () => {
    expect(checkBucketUploadPath(quotes, '../x.html')?.reason).toBe('invalid-path')
    expect(checkBucketUploadPath(quotes, 'x.html')?.reason).toBe('mime-type-not-allowed')
    expect(checkBucketUploadPath(quotes, 'x.pdf')).toBeUndefined()
  })
})

describe('isMimeTypeAllowed — a type is compared without its parameters', () => {
  const agenda = { name: 'agenda', allowedMimeTypes: ['text/calendar'] } as Bucket

  test('a calendar file with a charset is a calendar file', () => {
    expect(isMimeTypeAllowed(agenda, 'text/calendar; charset=utf-8')).toBe(true)
    expect(isMimeTypeAllowed(agenda, 'Text/Calendar')).toBe(true)
    expect(isMimeTypeAllowed(agenda, 'text/plain; charset=utf-8')).toBe(false)
  })

  test('a wildcard entry admits a parameterised type of its family', () => {
    const text = { name: 'notes', allowedMimeTypes: ['text/*'] } as Bucket
    expect(isMimeTypeAllowed(text, 'text/calendar; charset=utf-8')).toBe(true)
    expect(isMimeTypeAllowed(text, 'application/pdf')).toBe(false)
  })

  test('a key ending in .ics names a calendar file', () => {
    expect(checkUploadPathType(agenda, 'board/2026-12-04.ics')).toBeUndefined()
    expect(checkUploadPathType(agenda, 'board/2026-12-04.txt')?.reason).toBe(
      'mime-type-not-allowed'
    )
  })
})

describe('a file stored in no bucket is held to the instance cap', () => {
  test('a file of exactly the cap is accepted, one byte more is too large', () => {
    const env = { STORAGE_MAX_FILE_SIZE: '1024' }
    expect(checkUnbucketedUploadShape({ name: 'scan.pdf', size: 1024 }, env)).toBeUndefined()
    expect(checkUnbucketedUploadShape({ name: 'scan.pdf', size: 1025 }, env)?.reason).toBe(
      'file-too-large'
    )
  })

  test('a name that walks out of its segment is refused before its size', () => {
    expect(checkUnbucketedUploadShape({ name: '../scan.pdf', size: 1 }, {})?.reason).toBe(
      'invalid-filename'
    )
  })
})
