/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure MIME-type inference from a filename / storage key.
 *
 * Storage keys produced by the bucket upload handler have the shape
 * `<uuid>-<original-filename>`, so the original extension is preserved as the
 * key suffix. These helpers are pure (no I/O) and live in the domain layer so
 * the bucket download route, the static public-directory asset route
 * (`setupPublicDirRoute`) and the field-validation rules all share one source
 * of truth instead of each maintaining its own extension → MIME map.
 *
 * The map covers the web static-asset extensions the public-directory route can
 * serve (scripts, styles, source maps, fonts, images, manifests) so those files
 * never leave the server as `application/octet-stream` — which, combined with
 * the `X-Content-Type-Options: nosniff` response header, would make a browser
 * hard-refuse a `<script>`/`<link>` with a "not a valid JavaScript/CSS MIME
 * type" error. Genuinely-unknown extensions still fall back to octet-stream.
 */

/** Fallback MIME type for keys with an unknown or missing extension. */
const DEFAULT_MIME_TYPE = 'application/octet-stream'

/**
 * The image rows of the table below, kept apart so the one question a browser
 * island asks — "is this file an image?" ({@link isImageKey}) — ships these few
 * rows and not the whole table. They are still ONE table: the full map spreads
 * them in, so an extension is an image here exactly when it is one there.
 */
const IMAGE_EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
}

/** A key's lower-cased filename extension, or `undefined` when it has none. */
const extensionOf = (key: string): string | undefined =>
  key.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]

/**
 * Filename-extension → canonical MIME type map.
 *
 * Composed with a `@__PURE__` `Object.assign` rather than a spread, so a bundle
 * that reads only {@link IMAGE_EXTENSION_MIME_MAP} drops the rest: a bundler
 * must keep an object literal holding a spread (the spread could run a getter),
 * while a pure call whose arguments are plain names may be removed whole.
 */
const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = /* @__PURE__ */ Object.assign(
  {},
  {
    // Documents & data
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    pdf: 'application/pdf',
    md: 'text/markdown',
    html: 'text/html',
    htm: 'text/html',
    xml: 'application/xml',
    // WebVTT captions. A browser refuses a `<track>` served as anything else.
    vtt: 'text/vtt',
    // Calendar invites and contact cards, which a calendar or address book opens by type.
    ics: 'text/calendar',
    vcf: 'text/vcard',
    // Office documents, OpenDocument and the legacy binary formats
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    doc: 'application/msword',
    xls: 'application/vnd.ms-excel',
    ppt: 'application/vnd.ms-powerpoint',
    // Archives. `.tar.gz` names its outer layer, a gzip stream.
    zip: 'application/zip',
    gz: 'application/gzip',
    tar: 'application/x-tar',
    '7z': 'application/x-7z-compressed',
    // Web assets (scripts / styles / source maps / manifests)
    js: 'text/javascript',
    mjs: 'text/javascript',
    css: 'text/css',
    map: 'application/json',
    wasm: 'application/wasm',
    webmanifest: 'application/manifest+json',
  },
  // Images
  IMAGE_EXTENSION_MIME_MAP,
  {
    // Time-based media. A browser refuses to PLAY a clip served as
    // octet-stream, so the design-system console's `.webm` and `.mp3` samples
    // depend on these two entries as much as on the route that serves them.
    // Note that `webm` names a CONTAINER and one extension resolves to one type
    // here, so an audio-only `.webm` would be announced as video — which is why
    // the audio sample is an `.mp3`, and why an audio recording in a `.webm`
    // travels with an explicit MIME type (the speech-to-text action also accepts
    // `video/webm` as an audio container). `.weba` is the audio-only spelling.
    webm: 'video/webm',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    weba: 'audio/webm',
    mp3: 'audio/mpeg',
    // Audio recordings a speech-to-text engine transcribes.
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    // Fonts
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
  }
)

/**
 * Best-effort MIME-type inference from a filename / storage key extension.
 *
 * Falls back to `application/octet-stream` when the extension is missing or
 * unrecognised.
 */
export const inferMimeFromKey = (key: string): string => {
  const ext = extensionOf(key)
  // An own-key lookup: `.constructor` is a valid extension, and a plain index
  // would hand back `Object` — a function, not a MIME type — for a file named so.
  return ext !== undefined && Object.hasOwn(EXTENSION_MIME_MAP, ext)
    ? (EXTENSION_MIME_MAP[ext] ?? DEFAULT_MIME_TYPE)
    : DEFAULT_MIME_TYPE
}

/**
 * Legacy and vendor spellings still written or reported, mapped to the
 * registered type the MIME table above uses. Chromium announces a picked
 * `.m4a` as `audio/x-m4a` and Firefox a `.wav` as `audio/x-wav`; storing those
 * verbatim would make the same recording `audio/mp4` on one browser and
 * `audio/x-m4a` on another. `image/jpg` is how authors commonly write "a JPEG"
 * and `image/pjpeg` how older software reports a progressive one; every browser
 * reports a `.jpg` as `image/jpeg`.
 */
const MIME_TYPE_ALIASES: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-flac': 'audio/flac',
  'audio/mp3': 'audio/mpeg',
}

/**
 * The canonical spelling of a client-reported MIME type: lower-cased, stripped
 * of parameters (`audio/webm;codecs=opus` → `audio/webm`), and folded from a
 * known alias to its registered type. An empty input stays empty.
 */
export const canonicalMimeType = (reported: string): string => {
  const bare = (reported.split(';')[0] ?? '').trim().toLowerCase()
  return Object.hasOwn(MIME_TYPE_ALIASES, bare) ? (MIME_TYPE_ALIASES[bare] ?? bare) : bare
}

/**
 * True when the storage key names an image file (by filename extension).
 *
 * Used to reject on-the-fly transform requests against non-image files
 * (PDFs, text, etc.) before the storage lookup runs, and by a card to draw a
 * cover only from a file that is a picture. Reads the image rows alone, so a
 * browser bundle calling it does not carry the rest of the table.
 */
export const isImageKey = (key: string): boolean =>
  Object.hasOwn(IMAGE_EXTENSION_MIME_MAP, extensionOf(key) ?? '')

/** Image containers the raster pipeline cannot decode: a vector, and an icon set. */
const UNDECODABLE_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['svg', 'ico'])

/**
 * True when the key names a RASTER image the transform pipeline can decode —
 * every image row except SVG and ICO. A browser's `<img>` request offers WebP
 * in its `Accept` header for any file, so a transcode chosen from that header
 * alone must be limited to the files that can be transcoded at all.
 */
export const isDecodableImageKey = (key: string): boolean =>
  isImageKey(key) && !UNDECODABLE_IMAGE_EXTENSIONS.has(extensionOf(key) ?? '')

/**
 * Whether a type may be shown INLINE: an image, except SVG, which is a
 * document that can carry a script. The same set the serving routes allowed
 * before the stored type was read.
 */
const isInlineImageType = (type: string): boolean =>
  type.startsWith('image/') && type !== 'image/svg+xml'

/** How a route serves a stored file: shown in the page, or saved. */
export type ServedDisposition = 'inline' | 'attachment'

/**
 * The one rule every route serving a stored file follows. A file is shown
 * inline only when the type it is STORED (and served) as AND the type its
 * name gives both say an image other than SVG; with `pdf`, also when both say PDF (a
 * preview frame, a chat attachment). Anything else is an `attachment`: a
 * markup file named `.png`, an image named `.html`, an SVG, a document.
 */
export const servedDisposition = (
  name: string,
  storedType: string,
  serving: { readonly pdf: boolean } = { pdf: false }
): ServedDisposition => {
  const stored = canonicalMimeType(storedType)
  const named = inferMimeFromKey(name)
  const raster = isInlineImageType(stored) && isInlineImageType(named)
  const pdf = serving.pdf && stored === 'application/pdf' && named === 'application/pdf'
  return raster || pdf ? 'inline' : 'attachment'
}

/**
 * True when the key names a document a page may FRAME from its own origin — a
 * PDF, which the browser opens in its own viewer and which runs nothing of the
 * page's. Only such a key is ever served for a `file-preview` frame; every
 * other type keeps the download's `attachment` and its refusal to be framed.
 */
export const isFramablePreviewKey = (key: string): boolean =>
  inferMimeFromKey(key) === 'application/pdf'
