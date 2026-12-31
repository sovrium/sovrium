/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a file posted to a form's attachment field is one the field accepts.
 *
 * The page draws `accept` and `maxFileSize` into the file picker, but the
 * submission endpoint is public: a visitor posting by hand skips the page. So the
 * server answers the same two questions again, and checks the file's CLAIMS
 * against its content ({@link judgeUpload}, shared by every upload road):
 *
 *  - A claim the content can check (PDF, images, Office and other ZIP-based
 *    files, ISO media, Ogg, TIFF, gzip, executables) holds only when the
 *    content is of that family; a text claim holds on any readable text; any
 *    other claim stands. The `accept` list admits the file when it names a
 *    claim that holds, or the type the content is judged as.
 *  - Markup and executables are what they are: HTML or SVG content is judged
 *    HTML or SVG whatever its name or declared type says.
 *  - A wildcard entry (`image/*`, `text/*`) never admits HTML or SVG: both can
 *    carry a script, so a field that wants one names it (`image/svg+xml`,
 *    `.svg`).
 *  - An extension entry admits a file by its name only when the name's claim
 *    holds, so `report.pdf` holding an archive is refused by `.pdf`, and
 *    `headshot.png` carrying HTML by `.png`.
 *  - The size limit names the LARGEST size accepted: a file of exactly
 *    `maxFileSize` bytes is admitted.
 *
 * The admitted answer carries the type to STORE — the most specific of what
 * the content bears out, so a file renamed or relabelled is catalogued as what
 * it is.
 */

import { canonicalMimeType } from '@/domain/kernel/identity/mime-types'
import { isAdmittedBy, judgeUpload } from '@/domain/kernel/identity/upload-claims'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'

/** What an attachment field declares about the files it takes. */
export interface FormFileFieldLimits {
  readonly accept?: string
  readonly maxFileSize?: number
}

/** A posted file, as the server sees it before storing anything. */
export interface PostedFormFile {
  readonly name: string
  readonly declaredType: string
  /** The whole file, or the sample of its two ends; either way `length` is its size. */
  readonly bytes: Uint8Array | ByteSample
}

/** The verdict on one posted file. */
export type FormFileAdmission =
  | { readonly admitted: true; readonly mimeType: string }
  | { readonly admitted: false; readonly reason: 'type' | 'size'; readonly message: string }

/** The type a posted file is stored as: the most specific of what its content bears out. */
export const effectiveFileType = (file: Readonly<PostedFormFile>): string =>
  judgeUpload(file.bytes, { name: file.name, mimeType: file.declaredType }, 'declared').stored

/**
 * Whether one `accept` entry admits a file of `type` named `name` — the entry
 * lower-cased, a MIME entry canonical.
 *
 * Self-contained on purpose: it names nothing outside its own body, so the
 * page's file picker runs THIS function's source (`String(acceptEntryAdmits)`,
 * `render/forms/form-runtime-file-handlers.ts`) and refuses at the moment of
 * picking exactly what the server would refuse at submit. Keep it free of any
 * outer reference, or the picker's copy breaks.
 */
export function acceptEntryAdmits(entry: string, type: string, name: string): boolean {
  const markupByExtension: Readonly<Record<string, string>> = {
    '.svg': 'image/svg+xml',
    '.html': 'text/html',
    '.htm': 'text/html',
  }
  const scriptable = type === 'text/html' || type === 'image/svg+xml'
  if (entry.startsWith('.')) {
    if (!name.toLowerCase().endsWith(entry)) return false
    return !scriptable || markupByExtension[entry] === type
  }
  // `.webm` names a container, read as `video/webm` whatever it holds: a voice
  // note picked as `.webm` is audio, so `audio/*` admits the container too.
  if (entry === 'audio/*' && type === 'video/webm') return true
  if (entry.endsWith('/*')) return !scriptable && type.startsWith(entry.slice(0, -1))
  return entry === type
}

/** An `accept` entry as {@link acceptEntryAdmits} reads it: lower-cased, a MIME entry canonical. */
const normalizedEntry = (entry: string): string =>
  entry.startsWith('.') || entry.endsWith('/*') ? entry : canonicalMimeType(entry)

/**
 * The field's `accept` list as the page's file input carries it: each MIME
 * entry in its registered spelling (`image/jpg` → `image/jpeg`, the type a
 * browser reports for a `.jpg`, so its file dialog offers the right files),
 * wildcards and extensions as written, duplicates dropped.
 */
export const canonicalAcceptAttribute = (accept: string): string => {
  const entries = accept
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map(normalizedEntry)
  return [...new Set(entries)].join(',')
}

/**
 * Whether the field's `accept` list admits a file of `type` named `name`. An
 * absent or empty list admits every type.
 */
export const isAcceptedFileType = (
  accept: string | undefined,
  type: string,
  name: string
): boolean => {
  const entries = (accept ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
  return (
    entries.length === 0 ||
    entries.some((entry) => acceptEntryAdmits(normalizedEntry(entry), type, name))
  )
}

/** Judge one posted file against its field's limits: size first, then type. */
export const admitFormFile = (
  limits: Readonly<FormFileFieldLimits>,
  file: Readonly<PostedFormFile>
): FormFileAdmission => {
  const size = file.bytes.length
  if (limits.maxFileSize !== undefined && size > limits.maxFileSize) {
    return {
      admitted: false,
      reason: 'size',
      message: `is larger than the ${limits.maxFileSize} bytes this field accepts`,
    }
  }
  const verdict = judgeUpload(
    file.bytes,
    { name: file.name, mimeType: file.declaredType },
    'declared'
  )
  // A name admits a file by its extension only when the name's claim holds.
  const name = verdict.nameStands ? file.name : ''
  const names = (type: string): boolean => isAcceptedFileType(limits.accept, type, name)
  if (!isAdmittedBy(verdict, names) && !names(verdict.stored)) {
    return {
      admitted: false,
      reason: 'type',
      message:
        verdict.judged === undefined
          ? `does not accept this file: its content is not what its name or declared type says`
          : `does not accept files of type ${verdict.judged}`,
    }
  }
  return { admitted: true, mimeType: verdict.stored }
}
