/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  detectAttachmentType,
  headOf,
  isReadableText,
  type ByteSample,
  type DeclaredFile,
} from './attachment-content-type'
import { isActiveMarkupType } from './markup-root'
import { canonicalMimeType, inferMimeFromKey } from './mime-types'

/**
 * What an upload road makes of a file: its CLAIMS, checked against its content.
 *
 * A file makes up to two claims, the type its name gives and the type it is
 * declared as; an empty declaration and `application/octet-stream` claim
 * nothing. Each claim is checked as far as the content allows:
 *
 *  - a claim in a family of {@link CLAIM_FAMILIES} (types the judge recognises
 *    every valid file of) holds only when the content is of that family;
 *  - a markup claim (HTML, SVG) holds only on that markup;
 *  - a text claim holds on any readable text, in any common encoding;
 *  - an empty file takes its claims: it carries nothing to check;
 *  - any other claim cannot be checked, and stands.
 *
 * ACTIVE content (HTML, SVG, an executable) is never stored as anything else:
 * no claim outside its own family holds, and it is stored as what it is.
 *
 * Where a list of types applies, a file is admitted when the list names a
 * claim that holds or the type its content is judged as ({@link isAdmittedBy}).
 * It is stored as the most specific of what holds ({@link UploadVerdict}).
 */

/** The families a claim is checked within: the content must be a member of the claim's family. */
export const CLAIM_FAMILIES = {
  pdf: ['application/pdf', 'application/illustrator', 'application/vnd.adobe.illustrator'],
  raster: [
    'image/png',
    'image/jpeg',
    'image/pjpeg',
    'image/jpg',
    'image/gif',
    'image/webp',
    'image/bmp',
    'image/x-ms-bmp',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ],
  iso: [
    'video/mp4',
    'video/quicktime',
    'video/x-m4v',
    'audio/mp4',
    'audio/x-m4a',
    'video/3gpp',
    'video/3gpp2',
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence',
    'image/avif',
  ],
  tiff: [
    'image/tiff',
    'image/x-adobe-dng',
    'image/dng',
    'image/x-canon-cr2',
    'image/x-nikon-nef',
    'image/x-sony-arw',
  ],
  zip: [
    'application/zip',
    'application/x-zip-compressed',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/epub+zip',
    'application/vnd.apple.keynote',
    'application/vnd.apple.pages',
    'application/vnd.apple.numbers',
    'application/vnd.ms-visio.drawing',
    'application/vnd.android.package-archive',
    'application/java-archive',
  ],
  ogg: ['audio/ogg', 'video/ogg', 'application/ogg', 'audio/opus', 'audio/vorbis'],
  gzip: ['application/gzip', 'application/x-gzip', 'application/x-compressed-tar'],
  executable: [
    'application/x-msdownload',
    'application/vnd.microsoft.portable-executable',
    'application/x-dosexec',
    'application/x-executable',
    'application/x-elf',
    'application/x-sharedlib',
    'application/x-mach-binary',
  ],
} as const satisfies Readonly<Record<string, readonly string[]>>

type ClaimFamily = keyof typeof CLAIM_FAMILIES

const FAMILY_OF: ReadonlyMap<string, ClaimFamily> = new Map(
  (Object.entries(CLAIM_FAMILIES) as [ClaimFamily, readonly string[]][]).flatMap(
    ([family, members]) => members.map((member) => [member, family] as const)
  )
)

/** The family a type is checked within; every OpenDocument type is a ZIP. */
export const claimFamilyOf = (type: string): ClaimFamily | undefined =>
  type.startsWith('application/vnd.oasis.opendocument.') ? 'zip' : FAMILY_OF.get(type)

/** Text claims that are not `text/*`: they hold on any readable text. */
const TEXT_CLAIMS: ReadonlySet<string> = new Set([
  'application/json',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/rtf',
  'application/javascript',
  'application/x-subrip',
  'application/postscript',
  'application/dxf',
  'image/vnd.dxf',
  'message/rfc822',
  'model/obj',
])

const isTextClaim = (type: string): boolean =>
  (type.startsWith('text/') && type !== 'text/html') ||
  TEXT_CLAIMS.has(type) ||
  type.endsWith('+json') ||
  (type.endsWith('+xml') && type !== 'image/svg+xml')

/** A text alias stored as the text type it is: a CSV Windows declares as Excel is a CSV. */
const TEXT_ALIASES: Readonly<Record<string, string>> = { 'application/vnd.ms-excel': 'text/csv' }

/** The types the shared name table does not give, for the extensions a claim is checked or read by. */
const CLAIM_EXTENSIONS: Readonly<Record<string, string>> = {
  ai: 'application/illustrator',
  key: 'application/vnd.apple.keynote',
  pages: 'application/vnd.apple.pages',
  numbers: 'application/vnd.apple.numbers',
  vsdx: 'application/vnd.ms-visio.drawing',
  apk: 'application/vnd.android.package-archive',
  jar: 'application/java-archive',
  epub: 'application/epub+zip',
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  nef: 'image/x-nikon-nef',
  arw: 'image/x-sony-arw',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  '3gp': 'video/3gpp',
  m4v: 'video/x-m4v',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  svgz: 'application/gzip',
  exe: 'application/x-msdownload',
  dll: 'application/x-msdownload',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  ogv: 'video/ogg',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  gpx: 'application/gpx+xml',
  kml: 'application/vnd.google-earth.kml+xml',
  srt: 'application/x-subrip',
  eml: 'message/rfc822',
  eps: 'application/postscript',
  dxf: 'image/vnd.dxf',
  gltf: 'model/gltf+json',
  obj: 'model/obj',
  dwg: 'image/vnd.dwg',
}

/** A claim, or `undefined` for one that claims nothing. */
const asClaim = (type: string): string | undefined => {
  const claim = canonicalMimeType(type)
  return claim === '' || claim === 'application/octet-stream' ? undefined : claim
}

/** The type a file's name claims, or `undefined`. */
export const nameClaimOf = (name: string): string | undefined => {
  const extension = name.includes('.') ? (name.split('.').at(-1) ?? '').toLowerCase() : ''
  return asClaim(CLAIM_EXTENSIONS[extension] ?? inferMimeFromKey(name))
}

/** Which claim a road stored on a release before the check, and so prefers: the declaration (forms) or the name. */
export type ClaimPreference = 'declared' | 'name'

/** What a road makes of one uploaded file. */
export interface UploadVerdict {
  /** The type the content is judged as, or `undefined` when the judge does not recognise it. */
  readonly judged: string | undefined
  /** The claims that hold, the road's preferred claim first. */
  readonly holding: readonly string[]
  /** Whether the name's claim holds or claims nothing a check refutes: an `accept` extension entry may count it. */
  readonly nameStands: boolean
  /** The type the file is stored and served as. */
  readonly stored: string
}

const isActive = (judged: string | undefined): boolean =>
  judged !== undefined && (isActiveMarkupType(judged) || claimFamilyOf(judged) === 'executable')

/** Whether `claim` holds for content judged `judged`, `readable` telling whether it is text. */
const claimHolds = (claim: string, judged: string | undefined, readable: boolean): boolean => {
  const family = claimFamilyOf(claim)
  if (isActive(judged)) {
    return claim === judged || (family !== undefined && family === claimFamilyOf(judged ?? ''))
  }
  if (isActiveMarkupType(claim)) return claim === judged
  if (family !== undefined) return judged !== undefined && claimFamilyOf(judged) === family
  return isTextClaim(claim) ? readable : true
}

/** The family's generic type, which a more specific member claim is preferred over. */
const isGeneric = (type: string): boolean =>
  Object.values(CLAIM_FAMILIES).some((members) => members[0] === type)

/**
 * The holding claim of the judged type's own family, the most specific first;
 * the judged type itself for a raster image named as another raster image.
 */
const familyMember = (judged: string, holding: readonly string[]): string | undefined => {
  const family = claimFamilyOf(judged)
  if (family === undefined) return undefined
  const members = holding.filter((claim) => claimFamilyOf(claim) === family)
  if (family === 'raster') return members.length > 0 ? judged : undefined
  return members.find((claim) => !isGeneric(claim)) ?? members[0]
}

/** The type stored: the most specific of what holds (A1, point 8). */
const storedType = (
  judged: string | undefined,
  holding: readonly string[],
  readable: boolean
): string => {
  if (judged !== undefined && isActive(judged)) return judged
  const member = judged === undefined ? undefined : familyMember(judged, holding)
  if (member !== undefined) return member
  const [first] = holding
  if (first === undefined) return judged ?? 'application/octet-stream'
  return readable ? (TEXT_ALIASES[first] ?? first) : first
}

/** The file's claims, the road's preferred one first. */
const claimsInOrder = (
  byName: string | undefined,
  byDeclaration: string | undefined,
  prefer: ClaimPreference
): readonly string[] =>
  (prefer === 'declared' ? [byDeclaration, byName] : [byName, byDeclaration]).filter(
    (claim): claim is string => claim !== undefined
  )

/** The claims that hold for content judged `judged`, each once. */
const holdingClaims = (
  claims: readonly string[],
  judged: string | undefined,
  readable: boolean
): readonly string[] => [...new Set(claims.filter((claim) => claimHolds(claim, judged, readable)))]

/** An empty file carries nothing to check: it takes its claims, the road's preferred one stored. */
const emptyFileVerdict = (claims: readonly string[]): UploadVerdict => ({
  judged: undefined,
  holding: [...new Set(claims)],
  nameStands: true,
  stored: claims[0] ?? 'application/octet-stream',
})

/**
 * Judge one uploaded file: its content, its claims, and the type it is stored
 * as. `prefer` names the claim the road stored before the check.
 */
export const judgeUpload = (
  bytes: Uint8Array | ByteSample,
  declared: DeclaredFile,
  prefer: ClaimPreference
): UploadVerdict => {
  const byName = nameClaimOf(declared.name)
  const claims = claimsInOrder(byName, asClaim(declared.mimeType), prefer)
  if (bytes.length === 0) return emptyFileVerdict(claims)
  const judged = detectAttachmentType(bytes, declared)
  const readable = isReadableText(headOf(bytes))
  const holding = holdingClaims(claims, judged, readable)
  const nameStands = byName === undefined ? !isActive(judged) : claimHolds(byName, judged, readable)
  return { judged, holding, nameStands, stored: storedType(judged, holding, readable) }
}

/**
 * Whether a list admits the file: it names a claim that holds, or the type the
 * content is judged as. `names` is the list's own test of one type.
 */
export const isAdmittedBy = (
  verdict: Readonly<UploadVerdict>,
  names: (type: string) => boolean
): boolean => verdict.holding.some(names) || (verdict.judged !== undefined && names(verdict.judged))
