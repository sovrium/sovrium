/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  canonicalMimeType,
  inferMimeFromKey,
  isDecodableImageKey,
  isImageKey,
  isFramablePreviewKey,
  servedDisposition,
} from '@/domain/kernel/identity/mime-types'

describe('inferMimeFromKey', () => {
  test.each([
    ['photo.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['icon.gif', 'image/gif'],
    ['logo.svg', 'image/svg+xml'],
    ['banner.webp', 'image/webp'],
    ['photo.avif', 'image/avif'],
    ['favicon.ico', 'image/x-icon'],
    // Time-based media — octet-stream here is a browser that will not play the
    // design-system console's samples
    ['sample-motion.webm', 'video/webm'],
    ['sample-chime.mp3', 'audio/mpeg'],
    // Audio recordings the speech-to-text action transcribes
    ['reunion-lundi.wav', 'audio/wav'],
    ['memo.ogg', 'audio/ogg'],
    ['memo.oga', 'audio/ogg'],
    ['memo.opus', 'audio/ogg'],
    ['dictee.m4a', 'audio/mp4'],
    ['dictee.weba', 'audio/webm'],
    ['archive.flac', 'audio/flac'],
    ['notes.txt', 'text/plain'],
    ['data.csv', 'text/csv'],
    ['config.json', 'application/json'],
    ['doc.pdf', 'application/pdf'],
    ['readme.md', 'text/markdown'],
    ['page.html', 'text/html'],
    ['page.htm', 'text/html'],
    ['feed.xml', 'application/xml'],
    ['captions-fr.vtt', 'text/vtt'],
    ['workshop.ics', 'text/calendar'],
    ['contact.VCF', 'text/vcard'],
    // Web assets — must NEVER be octet-stream (nosniff would hard-refuse them)
    ['island-entry.js', 'text/javascript'],
    ['module.mjs', 'text/javascript'],
    ['styles.css', 'text/css'],
    ['bundle.js.map', 'application/json'],
    ['app.wasm', 'application/wasm'],
    ['site.webmanifest', 'application/manifest+json'],
    // Fonts
    ['inter.woff', 'font/woff'],
    ['inter.woff2', 'font/woff2'],
    ['inter.ttf', 'font/ttf'],
    ['inter.otf', 'font/otf'],
  ])('maps %s → %s', (key, expected) => {
    expect(inferMimeFromKey(key)).toBe(expected)
  })

  test('never returns octet-stream for scripts/styles (the prod nosniff failure)', () => {
    // An extensionless or unknown file served as a <script> under a nosniff
    // header is hard-refused with "not a valid JavaScript MIME type".
    for (const key of ['app.js', 'app.mjs', 'theme.css']) {
      expect(inferMimeFromKey(key)).not.toBe('application/octet-stream')
    }
  })

  test('is case-insensitive on the extension', () => {
    expect(inferMimeFromKey('PHOTO.PNG')).toBe('image/png')
    expect(inferMimeFromKey('Doc.PDF')).toBe('application/pdf')
  })

  test('resolves the extension from a uuid-prefixed storage key', () => {
    const key = '0a1b2c3d-4e5f-6789-abcd-ef0123456789-vacation.png'
    expect(inferMimeFromKey(key)).toBe('image/png')
  })

  test('falls back to application/octet-stream for unknown extensions', () => {
    expect(inferMimeFromKey('archive.zz9')).toBe('application/octet-stream')
  })

  test('falls back to application/octet-stream when no extension is present', () => {
    expect(inferMimeFromKey('README')).toBe('application/octet-stream')
    expect(inferMimeFromKey('')).toBe('application/octet-stream')
  })

  test('an extension naming an Object.prototype member is unknown, not that member', () => {
    expect(inferMimeFromKey('upload.constructor')).toBe('application/octet-stream')
    expect(isImageKey('upload.constructor')).toBe(false)
  })
})

describe('canonicalMimeType', () => {
  test('folds browser aliases to the registered audio type', () => {
    expect(canonicalMimeType('audio/x-m4a')).toBe('audio/mp4')
    expect(canonicalMimeType('audio/x-wav')).toBe('audio/wav')
    expect(canonicalMimeType('audio/mp3')).toBe('audio/mpeg')
  })

  test('drops parameters and case', () => {
    expect(canonicalMimeType('Audio/WebM;codecs=opus')).toBe('audio/webm')
  })

  test('folds the legacy JPEG spellings to image/jpeg', () => {
    expect(canonicalMimeType('image/jpg')).toBe('image/jpeg')
    expect(canonicalMimeType('IMAGE/PJPEG')).toBe('image/jpeg')
    expect(canonicalMimeType('image/jpeg')).toBe('image/jpeg')
  })

  test('reads no inherited key as an alias', () => {
    expect(canonicalMimeType('constructor')).toBe('constructor')
    expect(canonicalMimeType('__proto__')).toBe('__proto__')
  })

  test('leaves registered and unknown types, and the empty string, alone', () => {
    expect(canonicalMimeType('image/png')).toBe('image/png')
    expect(canonicalMimeType('application/x-custom')).toBe('application/x-custom')
    expect(canonicalMimeType('')).toBe('')
  })
})

describe('isImageKey', () => {
  test('true for image extensions', () => {
    expect(isImageKey('photo.png')).toBe(true)
    expect(isImageKey('banner.webp')).toBe(true)
    expect(isImageKey('logo.svg')).toBe(true)
  })

  test('false for non-image extensions', () => {
    expect(isImageKey('notes.txt')).toBe(false)
    expect(isImageKey('doc.pdf')).toBe(false)
    expect(isImageKey('data.csv')).toBe(false)
  })

  test('false for unknown or missing extensions', () => {
    expect(isImageKey('archive.zip')).toBe(false)
    expect(isImageKey('README')).toBe(false)
  })
})

describe('isDecodableImageKey', () => {
  test('true for raster images the pipeline decodes', () => {
    expect(isDecodableImageKey('photo.png')).toBe(true)
    expect(isDecodableImageKey('photo.JPG')).toBe(true)
    expect(isDecodableImageKey('banner.webp')).toBe(true)
    expect(isDecodableImageKey('anim.gif')).toBe(true)
    expect(isDecodableImageKey('photo.avif')).toBe(true)
  })

  test('false for a vector or an icon set, though both are images', () => {
    expect(isImageKey('signature.svg')).toBe(true)
    expect(isDecodableImageKey('signature.svg')).toBe(false)
    expect(isDecodableImageKey('favicon.ico')).toBe(false)
  })

  test('false for non-images and keys with no extension', () => {
    expect(isDecodableImageKey('doc.pdf')).toBe(false)
    expect(isDecodableImageKey('README')).toBe(false)
  })
})

describe('isFramablePreviewKey', () => {
  test('a PDF may be framed by its own page', () => {
    expect(isFramablePreviewKey('quotes/devis-0131.pdf')).toBe(true)
    expect(isFramablePreviewKey('REPORT.PDF')).toBe(true)
  })

  test('active and unknown types never may', () => {
    expect(isFramablePreviewKey('logo.svg')).toBe(false)
    expect(isFramablePreviewKey('page.html')).toBe(false)
    expect(isFramablePreviewKey('photo.png')).toBe(false)
    expect(isFramablePreviewKey('archive')).toBe(false)
  })
})

describe('inferMimeFromKey — documents, archives and video', () => {
  test.each([
    ['contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['ledger.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['deck.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['note.odt', 'application/vnd.oasis.opendocument.text'],
    ['sheet.ods', 'application/vnd.oasis.opendocument.spreadsheet'],
    ['slides.odp', 'application/vnd.oasis.opendocument.presentation'],
    ['old.doc', 'application/msword'],
    ['old.xls', 'application/vnd.ms-excel'],
    ['old.ppt', 'application/vnd.ms-powerpoint'],
    ['bundle.zip', 'application/zip'],
    ['app.tar.gz', 'application/gzip'],
    ['app.tar', 'application/x-tar'],
    ['backup.7z', 'application/x-7z-compressed'],
    ['clip.mp4', 'video/mp4'],
    ['clip.MOV', 'video/quicktime'],
    ['clip.m4v', 'video/x-m4v'],
  ])('%s is %s', (key, type) => {
    expect(inferMimeFromKey(key)).toBe(type)
  })
})

describe('servedDisposition', () => {
  test('a raster image is inline only when its stored type and its name both say so', () => {
    expect(servedDisposition('photo.png', 'image/png')).toBe('inline')
    expect(servedDisposition('photo.jpg', 'image/png')).toBe('inline')
    expect(servedDisposition('photo.png', 'text/html')).toBe('attachment')
    expect(servedDisposition('photo.png', 'image/svg+xml')).toBe('attachment')
    expect(servedDisposition('page.html', 'image/png')).toBe('attachment')
  })

  test('the inline set is every image type but SVG, on both sides', () => {
    expect(servedDisposition('icon.ico', 'image/x-icon')).toBe('inline')
    expect(servedDisposition('photo.avif', 'image/avif')).toBe('inline')
    expect(servedDisposition('photo.png', 'image/tiff')).toBe('inline')
    expect(servedDisposition('photo.png', 'application/xml')).toBe('attachment')
  })

  test('an old catalogue row holding a declared type is served under the same rule', () => {
    expect(servedDisposition('scan.png', 'IMAGE/PNG; charset=binary')).toBe('inline')
    expect(servedDisposition('scan.png', 'application/octet-stream')).toBe('attachment')
    expect(servedDisposition('logo.svg', 'image/svg+xml')).toBe('attachment')
  })

  test('a PDF is inline only where the route serves PDFs inline, and only when both say PDF', () => {
    expect(servedDisposition('quote.pdf', 'application/pdf')).toBe('attachment')
    expect(servedDisposition('quote.pdf', 'application/pdf', { pdf: true })).toBe('inline')
    expect(servedDisposition('quote.pdf', 'application/zip', { pdf: true })).toBe('attachment')
    expect(servedDisposition('quote.html', 'application/pdf', { pdf: true })).toBe('attachment')
  })
})
