/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of the E2E desktop fake for the `computer` family (ADR-115 D4, D8).
 *
 * The desktop app and the engine it supervises talk over the engine's own stdio: the
 * desktop writes frames on the engine's stdin, the engine answers on its stdout, one
 * JSON object per line, every frame carrying a per-spawn key the desktop chose. This
 * module is that protocol as the DESKTOP side speaks it, with no process and no clock,
 * so its unit tests run without an engine.
 *
 * It also reads and writes the two files of the engine's recorder seam
 * (`SOVRIUM_TEST_COMPUTER_HOST`, ADR-115 D8): `calls.jsonl`, the engine-run
 * host operations the engine recorded instead of performing, and
 * `answers.json`, what the recorder answers.
 *
 * Everything here is a CONTRACT the engine half meets. When a shape changes, it changes
 * in ADR-115 D4 / D8 first, then here, then in `src/`.
 *
 * Imports neither Playwright nor `@/specs/fixtures`, so `bun test` runs it.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

// ─── The frozen constants (ADR-115 D4) ────────────────────────────────────────

/** The protocol version every frame carries as `v`. */
export const CHANNEL_VERSION = 1

/** The longest line either side accepts, in bytes of UTF-8, the newline excluded. */
export const MAX_LINE_BYTES = 65_536

/** The operations the desktop app executes (ADR-115 D3), by their wire names (D2a). */
export const DESKTOP_OPS = ['notify', 'open', 'clipboard'] as const
export type DesktopOp = (typeof DESKTOP_OPS)[number]

/** The engine-run operations the recorder seam stands in for (ADR-115 D3, D3a). */
export const RECORDED_HOST_OPS = ['keepAwake.take', 'keepAwake.release', 'print', 'status'] as const
export type RecordedHostOp = (typeof RECORDED_HOST_OPS)[number]

/** The family's closed list of failure codes (ADR-115 D2). */
export const COMPUTER_FAILURE_CODES = [
  'computer_unavailable',
  'computer_unsupported',
  'computer_permission_denied',
  'computer_rate_limited',
  'folder_not_bound',
  'folder_unavailable',
  'path_refused',
  'file_too_large',
  'file_type_refused',
  'file_exists',
  'file_not_found',
  'text_too_large',
] as const
export type ComputerFailureCode = (typeof COMPUTER_FAILURE_CODES)[number]

/** The OS names `hello` may carry. */
export type DesktopOs = 'macos' | 'linux' | 'windows'

/**
 * The caps the desktop re-checks on every request's arguments (ADR-115 D5 limits).
 *
 * `clipboardText` is the shell's inner bound (`CLIPBOARD_TEXT_MAX` in
 * `desktop/src-tauri/src/computer.rs`), mirrored so the shared vectors hold
 * both sides equal. It never binds first: the clipboard contract is the
 * request line, at most {@link MAX_LINE_BYTES} bytes with the text escaped in
 * it (ADR-115 Revision 2, Decision A; DEC-1932), which the engine checks
 * before sending, so no request carrying 100,000 characters reaches the desktop.
 */
export const DESKTOP_ARG_CAPS = {
  notifyTitle: 100,
  notifyBody: 500,
  clipboardText: 100_000,
} as const

/** The mailto grammar of the kernel's `toSafeContactAddress`, `mailto:` only. */
const MAILTO = /^mailto:(?!\?)(?:[\w.~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})+$/

/** The fields a `mailto:` address may set (`MAILTO_FIELDS` in the shell and the engine). */
const MAILTO_FIELDS: ReadonlySet<string> = new Set(['to', 'cc', 'bcc', 'subject', 'body'])

/**
 * Whether `url` is an address `open` hands to the system (ADR-115 D6), as the
 * desktop decides it (`open_url_target` in `desktop/src-tauri/src/computer.rs`):
 * a web address written `http://` or `https://`, with a host and no
 * credentials, or a `mailto:` address in the kernel's contact grammar setting
 * only to, cc, bcc, subject and body. A space, a control character or a
 * backslash anywhere refuses it. The shared vectors hold both sides equal.
 */
export const isOpenUrl = (url: string): boolean => {
  if ([...url].some((character) => character <= ' ' || character === '\u007f')) return false
  if (url.includes('\\')) return false
  if (url.startsWith('http://') || url.startsWith('https://')) {
    if (!URL.canParse(url)) return false
    const parsed = new URL(url)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.hostname !== ''
    )
  }
  if (!MAILTO.test(url)) return false
  const query = url.indexOf('?')
  return (
    query === -1 ||
    url
      .slice(query + 1)
      .split('&')
      .every((field) => MAILTO_FIELDS.has((field.split('=', 1)[0] ?? '').toLowerCase()))
  )
}

/**
 * The file types `open` opens, by extension (ADR-115 D6: an allowlist of
 * documents, spreadsheets, presentations, PDF, images, audio, video, plain
 * text, CSV and Markdown). Equal to `OPEN_FILE_TYPES` in the shell, which the
 * shared vectors check.
 */
export const OPEN_FILE_TYPES: readonly string[] = [
  'pdf',
  'doc',
  'docx',
  'odt',
  'rtf',
  'pages',
  'xls',
  'xlsx',
  'ods',
  'numbers',
  'ppt',
  'pptx',
  'odp',
  'key',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'heic',
  'heif',
  'tif',
  'tiff',
  'bmp',
  'mp3',
  'm4a',
  'wav',
  'aac',
  'flac',
  'ogg',
  'mp4',
  'm4v',
  'mov',
  'webm',
  'txt',
  'csv',
  'tsv',
  'md',
  'markdown',
  'text',
]

/** Whether a file of this name is of a type `open` opens. */
export const isOpenFileType = (fileName: string): boolean => {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 && OPEN_FILE_TYPES.includes(fileName.slice(dot + 1).toLowerCase())
}

// ─── Keys ─────────────────────────────────────────────────────────────────────

/** 32 random bytes as 64 lower-case hexadecimal characters (ADR-115 D4). */
export const generateChannelKey = (random: (size: number) => Buffer = randomBytes): string =>
  random(32).toString('hex')

/** Whether `value` has the shape of a channel key. */
export const isChannelKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

/** Constant-time key comparison; a value that is not a string never matches. */
export const keyMatches = (expected: string, candidate: unknown): boolean => {
  if (typeof candidate !== 'string' || candidate.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(expected))
}

// ─── Frames, desktop → engine (stdin) ─────────────────────────────────────────

export interface FolderGrant {
  /** The folder name the config uses (`^[a-z][a-z0-9-]{0,62}$`). */
  readonly name: string
  /** The absolute path the person picked. */
  readonly path: string
}

export interface HelloFrame {
  readonly v: 1
  readonly k: string
  readonly type: 'hello'
  readonly os: DesktopOs
  readonly ops: readonly DesktopOp[]
}

export interface GrantsFrame {
  readonly v: 1
  readonly k: string
  readonly type: 'grants'
  readonly folders: readonly FolderGrant[]
}

export type ReplyFrame =
  | {
      readonly v: 1
      readonly k: string
      readonly type: 'reply'
      readonly id: string
      readonly ok: true
    }
  | {
      readonly v: 1
      readonly k: string
      readonly type: 'reply'
      readonly id: string
      readonly ok: false
      readonly code: ComputerFailureCode
      readonly message: string
    }

export type DesktopFrame = HelloFrame | GrantsFrame | ReplyFrame

// ─── Frames, engine → desktop (stdout) ────────────────────────────────────────

export interface RequestFrame {
  readonly v: 1
  readonly k: string
  readonly type: 'request'
  readonly id: string
  readonly op: string
  readonly args: Readonly<Record<string, unknown>>
}

export interface FoldersFrame {
  readonly v: 1
  readonly k: string
  readonly type: 'folders'
  readonly names: readonly string[]
}

/** The folder-name grammar (ADR-115 D5). */
export const FOLDER_NAME = /^[a-z][a-z0-9-]{0,62}$/

/** Whether `name` is a folder name. */
export const isFolderName = (name: string): boolean => FOLDER_NAME.test(name)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ─── Encoding ─────────────────────────────────────────────────────────────────

/** The bytes a line takes on the wire, newline excluded. */
export const lineBytes = (line: string): number => Buffer.byteLength(line, 'utf8')

/**
 * One frame as one line, newline included. Throws when the line would exceed
 * {@link MAX_LINE_BYTES}: the fake never sends what the real desktop could not.
 * Use {@link rawLine} to send a deliberately broken line.
 */
export const encodeFrame = (frame: DesktopFrame): string => {
  const line = JSON.stringify(frame)
  if (lineBytes(line) > MAX_LINE_BYTES) {
    throw new Error(
      `A ${frame.type} frame of ${lineBytes(line)} bytes exceeds the ${MAX_LINE_BYTES}-byte line limit`
    )
  }
  return `${line}\n`
}

/** Any text as one line, unchecked: for protocol-violation specs only. */
export const rawLine = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`)

export const helloFrame = (
  key: string,
  options: { readonly os: DesktopOs; readonly ops: readonly DesktopOp[] }
): HelloFrame => ({ v: CHANNEL_VERSION, k: key, type: 'hello', os: options.os, ops: options.ops })

/**
 * The `grants` frame: the whole set, replacing the last one. Each grant is
 * written `{ name, path }` in that order, as the shell writes it, so a frame is
 * byte-identical whichever side encoded it (the shared vectors check it).
 */
export const grantsFrame = (key: string, folders: readonly FolderGrant[]): GrantsFrame => {
  const bad = folders.find((grant) => !FOLDER_NAME.test(grant.name))
  if (bad !== undefined) throw new Error(`"${bad.name}" is not a folder name (ADR-115 D5)`)
  return {
    v: CHANNEL_VERSION,
    k: key,
    type: 'grants',
    folders: folders.map(({ name, path }) => ({ name, path })),
  }
}

// ─── Answers ──────────────────────────────────────────────────────────────────

/** How the fake desktop answers one request. */
export type DesktopAnswer =
  /** The operation was carried out. */
  | { readonly kind: 'ok' }
  /** The desktop refused or the OS did (a reply with `ok: false`). */
  | { readonly kind: 'refuse'; readonly code: ComputerFailureCode; readonly message?: string }
  /** No reply at all: the engine's 10-second wait runs out. */
  | { readonly kind: 'silent' }

/** A refusal's message: always starting with its code, as ADR-115 D2 requires. */
export const refusalMessage = (code: ComputerFailureCode, message: string | undefined): string => {
  if (message === undefined || message === '') return `${code}: refused by the desktop app`
  return message.startsWith(code) ? message : `${code}: ${message}`
}

/** The reply frame for `answer`, or `undefined` for a silent one. */
export const replyFrame = (
  key: string,
  id: string,
  answer: DesktopAnswer
): ReplyFrame | undefined => {
  switch (answer.kind) {
    case 'ok':
      return { v: CHANNEL_VERSION, k: key, type: 'reply', id, ok: true }
    case 'refuse':
      return {
        v: CHANNEL_VERSION,
        k: key,
        type: 'reply',
        id,
        ok: false,
        code: answer.code,
        message: refusalMessage(answer.code, answer.message),
      }
    case 'silent':
      return undefined
  }
}

// ─── Reading the engine's stdout ──────────────────────────────────────────────

/** What one stdout line of the engine is, read as the desktop reads it. */
export type EngineLine =
  /** A keyed, well-formed request. */
  | { readonly kind: 'request'; readonly frame: RequestFrame }
  /** A keyed, well-formed folders frame. */
  | { readonly kind: 'folders'; readonly frame: FoldersFrame }
  /** Shaped like a frame but written before `hello`: the engine had no key to use. */
  | { readonly kind: 'early'; readonly raw: string }
  /** Shaped like a frame, without the key or with another one: never acted on. */
  | { readonly kind: 'unkeyed'; readonly raw: string }
  /** Keyed, but not a valid frame: the reason says what is wrong. */
  | { readonly kind: 'malformed'; readonly raw: string; readonly reason: string }
  /** Not a frame at all: log text, which under the desktop marker belongs on stderr. */
  | { readonly kind: 'text'; readonly raw: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseObject = (line: string): Record<string, unknown> | undefined => {
  if (!line.trimStart().startsWith('{')) return undefined
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Shaped like a frame: an object with a `type` string and a `v` field. */
const looksLikeFrame = (value: Record<string, unknown>): boolean =>
  typeof value.type === 'string' && 'v' in value

const readRequest = (raw: string, value: Record<string, unknown>): EngineLine => {
  if (typeof value.id !== 'string' || !UUID.test(value.id)) {
    return { kind: 'malformed', raw, reason: 'request.id is not a UUID' }
  }
  if (typeof value.op !== 'string' || value.op === '') {
    return { kind: 'malformed', raw, reason: 'request.op is not a name' }
  }
  if (!isRecord(value.args)) {
    return { kind: 'malformed', raw, reason: 'request.args is not an object' }
  }
  return { kind: 'request', frame: value as unknown as RequestFrame }
}

const readFolders = (raw: string, value: Record<string, unknown>): EngineLine => {
  if (!Array.isArray(value.names) || !value.names.every((name) => typeof name === 'string')) {
    return { kind: 'malformed', raw, reason: 'folders.names is not a list of names' }
  }
  return { kind: 'folders', frame: value as unknown as FoldersFrame }
}

/**
 * Classify one line of the engine's stdout. `key` is `undefined` until the
 * fake has sent `hello`.
 */
export const classifyEngineLine = (raw: string, key: string | undefined): EngineLine => {
  const value = parseObject(raw)
  if (value === undefined || !looksLikeFrame(value)) return { kind: 'text', raw }
  if (key === undefined) return { kind: 'early', raw }
  if (!keyMatches(key, value.k)) return { kind: 'unkeyed', raw }
  if (value.v !== CHANNEL_VERSION) {
    return { kind: 'malformed', raw, reason: `v is ${JSON.stringify(value.v)}, not 1` }
  }
  switch (value.type) {
    case 'request':
      return readRequest(raw, value)
    case 'folders':
      return readFolders(raw, value)
    default:
      return {
        kind: 'malformed',
        raw,
        reason: `"${String(value.type)}" is not an engine frame type`,
      }
  }
}

// ─── Splitting a byte stream into lines ───────────────────────────────────────

/** What the splitter reports besides complete lines. */
export interface LineSplitterEvents {
  readonly onLine: (line: string) => void
  /** A line over {@link MAX_LINE_BYTES} was dropped whole; `bytes` is how many it held. */
  readonly onOversize: (bytes: number) => void
}

/**
 * Reassemble lines from chunks however the pipe cut them (ADR-115 D4: the
 * desktop never trusts the chunking). Bytes, not characters, are buffered, so a
 * UTF-8 sequence cut across two chunks decodes whole. A line over the limit is
 * dropped and the splitter discards until the next newline WITHOUT holding the
 * rest: an engine printing a megabyte with no newline costs the reader nothing.
 */
export const createLineSplitter = (
  events: LineSplitterEvents,
  maxLineBytes: number = MAX_LINE_BYTES
): { readonly push: (chunk: Buffer) => void; readonly end: () => void } => {
  let pending: Buffer[] = []
  let pendingBytes = 0
  let discarding = false
  let discarded = 0

  const finishLine = (tail: Buffer): void => {
    if (discarding) {
      events.onOversize(discarded + tail.length)
      discarding = false
      discarded = 0
      return
    }
    const bytes = pendingBytes + tail.length
    if (bytes > maxLineBytes) {
      events.onOversize(bytes)
    } else {
      const line = Buffer.concat([...pending, tail]).toString('utf8')
      events.onLine(line.endsWith('\r') ? line.slice(0, -1) : line)
    }
    pending = []
    pendingBytes = 0
  }

  const keep = (part: Buffer): void => {
    if (discarding) {
      discarded += part.length
      return
    }
    if (pendingBytes + part.length > maxLineBytes) {
      discarding = true
      discarded = pendingBytes + part.length
      pending = []
      pendingBytes = 0
      return
    }
    pending.push(part)
    pendingBytes += part.length
  }

  return {
    push: (chunk) => {
      let start = 0
      let newline = chunk.indexOf(0x0a, start)
      while (newline !== -1) {
        finishLine(chunk.subarray(start, newline))
        start = newline + 1
        newline = chunk.indexOf(0x0a, start)
      }
      if (start < chunk.length) keep(Buffer.from(chunk.subarray(start)))
    },
    // An unterminated last line is not a frame: the engine ends every frame
    // with a newline, so a fragment at exit is text the stream cut off.
    end: () => {
      if (discarding) events.onOversize(discarded)
      else if (pendingBytes > 0) events.onLine(Buffer.concat(pending).toString('utf8'))
      pending = []
      pendingBytes = 0
      discarding = false
      discarded = 0
    },
  }
}

// ─── What the real desktop re-checks before acting (ADR-115 D4, D6) ──────────

/** A breach of the D4 contract by the engine, as the fake desktop saw it. */
export interface ContractViolation {
  readonly rule: string
  readonly detail: string
}

/** Whether `path` is plain and relative (ADR-115 D5 rule 1), as the shell reads it. */
export const isPlainRelativePath = (path: string): boolean =>
  path !== '' &&
  !path.startsWith('/') &&
  !path.startsWith('\\') &&
  !/^[A-Za-z]:/.test(path) &&
  ![...path].some((character) => character.charCodeAt(0) < 0x20) &&
  path.split(/[\\/]/).every((segment) => segment !== '' && segment !== '..' && segment !== '.')

const textViolation = (field: string, value: unknown, max: number, required: boolean) => {
  if (value === undefined) return required ? `${field} is missing` : undefined
  if (typeof value !== 'string') return `${field} is not text`
  if (required && value === '') return `${field} is empty`
  return [...value].length > max ? `${field} is over ${max} characters` : undefined
}

/**
 * The refusal the real desktop gives a request whose arguments break its caps,
 * or `undefined` when the request is within them. The engine is meant never to
 * send such a request (it renders, cuts and checks first), so every non-
 * `undefined` answer here is ALSO recorded as a contract violation.
 */
export const desktopArgRefusal = (
  request: RequestFrame,
  offered: readonly DesktopOp[]
): { readonly code: ComputerFailureCode; readonly violation: ContractViolation } | undefined => {
  const refuse = (code: ComputerFailureCode, rule: string, detail: string) => ({
    code,
    violation: { rule, detail: `${request.op} ${request.id}: ${detail}` },
  })
  if (!(offered as readonly string[]).includes(request.op)) {
    return refuse('computer_unsupported', 'op-not-offered', 'an operation hello did not offer')
  }
  const { args } = request
  switch (request.op) {
    case 'notify': {
      const title = textViolation('title', args.title, DESKTOP_ARG_CAPS.notifyTitle, true)
      const body = textViolation('body', args.body, DESKTOP_ARG_CAPS.notifyBody, false)
      const problem = title ?? body
      return problem === undefined ? undefined : refuse('text_too_large', 'notify-args', problem)
    }
    case 'clipboard': {
      const problem = textViolation('text', args.text, DESKTOP_ARG_CAPS.clipboardText, true)
      return problem === undefined ? undefined : refuse('text_too_large', 'clipboard-args', problem)
    }
    case 'open': {
      if (args.url !== undefined && typeof args.url !== 'string') {
        return refuse('path_refused', 'open-args', 'a url that is not text')
      }
      if (typeof args.url === 'string') {
        if (args.folder !== undefined || args.path !== undefined) {
          return refuse('path_refused', 'open-args', 'both a url and a file')
        }
        return isOpenUrl(args.url)
          ? undefined
          : refuse('path_refused', 'open-url', 'a url outside http, https and mailto')
      }
      if (typeof args.folder !== 'string' || !FOLDER_NAME.test(args.folder)) {
        return refuse('path_refused', 'open-args', 'neither a url nor a folder name')
      }
      return typeof args.path === 'string' && isPlainRelativePath(args.path)
        ? undefined
        : refuse('path_refused', 'open-path', 'a path that is not plain and relative')
    }
    default:
      return refuse('computer_unsupported', 'op-unknown', 'an operation outside the closed list')
  }
}

// ─── The file an `open` names (ADR-115 D5, D6) ───────────────────────────────

/** Why the desktop does not open a file, by the family code of each. */
export type OpenFileRefusal =
  | 'folder_not_bound'
  | 'folder_unavailable'
  | 'file_not_found'
  | 'path_refused'
  | 'file_type_refused'
  | 'computer_permission_denied'

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { readonly code: unknown }).code)
    : undefined

const ioRefusal = (error: unknown, otherwise: OpenFileRefusal): OpenFileRefusal =>
  errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM'
    ? 'computer_permission_denied'
    : otherwise

/** `child` is `parent` or inside it, compared segment by segment. */
const isWithin = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`)

/**
 * The real path of the file an `open` request names, as the desktop resolves
 * it (`resolve_open_file` in `desktop/src-tauri/src/folder_grants.rs`), or the
 * code it refuses with. `path` has passed {@link desktopArgRefusal}. The
 * checks, in the shell's order: the name is granted; its folder is there; the
 * file is there; it is not a link itself; resolved, it is still inside the
 * folder; it is a regular file with no execute bit; its type is allowed.
 */
export const resolveOpenFile = (
  grants: readonly FolderGrant[],
  folder: string,
  path: string
):
  | { readonly ok: true; readonly file: string }
  | { readonly ok: false; readonly code: OpenFileRefusal } => {
  const refuse = (code: OpenFileRefusal) => ({ ok: false, code }) as const
  const grant = grants.find((candidate) => candidate.name === folder)
  if (grant === undefined) return refuse('folder_not_bound')
  let root: string
  try {
    root = realpathSync(grant.path)
  } catch (error) {
    return refuse(ioRefusal(error, 'folder_unavailable'))
  }
  if (!statSync(root).isDirectory()) return refuse('folder_unavailable')
  const target = join(root, ...path.split(/[\\/]/))
  let leaf: ReturnType<typeof lstatSync>
  let resolved: string
  try {
    leaf = lstatSync(target)
    if (leaf.isSymbolicLink()) return refuse('file_type_refused')
    resolved = realpathSync(target)
  } catch (error) {
    return refuse(ioRefusal(error, 'file_not_found'))
  }
  if (!isWithin(resolved, root)) return refuse('path_refused')
  const executable = process.platform !== 'win32' && (Number(leaf.mode) & 0o111) !== 0
  if (!leaf.isFile() || executable) return refuse('file_type_refused')
  const name = resolved.slice(resolved.lastIndexOf(sep) + 1)
  return isOpenFileType(name) ? { ok: true, file: resolved } : refuse('file_type_refused')
}

// ─── The recorder seam (ADR-115 D8) ───────────────────────────────────────────

/** The file the engine appends one call to, per line, inside the seam directory. */
export const HOST_CALLS_FILE = 'calls.jsonl'

/** The file the engine reads its answers from, at each call, inside the seam directory. */
export const HOST_ANSWERS_FILE = 'answers.json'

/** The env var that turns the recorder on: an absolute path to an existing directory. */
export const HOST_RECORDER_VAR = 'SOVRIUM_TEST_COMPUTER_HOST'

/** What the recorder answers a call, and what it wrote it answered. */
export type HostAnswer =
  | { readonly ok: true; readonly result?: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly code: ComputerFailureCode; readonly message: string }

/** `answers.json`: one answer per operation; an operation not listed gets its default. */
export type HostAnswers = Partial<Readonly<Record<RecordedHostOp, HostAnswer>>>

/** What the recorder answers when `answers.json` says nothing (ADR-115 D8). */
export const DEFAULT_HOST_ANSWERS: Readonly<Record<RecordedHostOp, HostAnswer>> = {
  'keepAwake.take': { ok: true },
  'keepAwake.release': { ok: true },
  print: { ok: true },
  status: {
    ok: true,
    result: { power: { source: 'mains', batteryPercent: null }, network: { online: true } },
  },
}

/** One call the engine recorded instead of performing it. */
export interface HostCall {
  readonly v: 1
  /** 1, 2, 3… in the order the engine made the calls, over the engine's life. */
  readonly seq: number
  /** ISO-8601, when the call was made. */
  readonly at: string
  readonly op: RecordedHostOp
  /** The run that made it; absent only for a release the engine made while stopping. */
  readonly runId?: string
  readonly automation?: string
  readonly args: Readonly<Record<string, unknown>>
  /** The engine's PID: a hold is tied to it (ADR-115 D3). */
  readonly enginePid: number
  /** What the recorder answered. */
  readonly answer: HostAnswer
}

/** Validate an answer a spec wants the recorder to give. */
export const checkHostAnswer = (op: string, answer: HostAnswer): void => {
  if (answer.ok) return
  if (!(COMPUTER_FAILURE_CODES as readonly string[]).includes(answer.code)) {
    throw new Error(`${op}: "${answer.code}" is not a code of the family (ADR-115 D2)`)
  }
  if (!answer.message.startsWith(answer.code)) {
    throw new Error(`${op}: a failure message starts with its code (ADR-115 D2)`)
  }
}

const isHostCall = (value: unknown): value is HostCall =>
  isRecord(value) &&
  value.v === 1 &&
  typeof value.seq === 'number' &&
  typeof value.at === 'string' &&
  (RECORDED_HOST_OPS as readonly unknown[]).includes(value.op) &&
  isRecord(value.args) &&
  typeof value.enginePid === 'number' &&
  isRecord(value.answer) &&
  typeof value.answer.ok === 'boolean'

/**
 * Read `calls.jsonl`. A last line without its newline is a call still being
 * written and is left for the next read; any other line that is not a call is
 * reported, never skipped, because a recorder that writes the wrong shape is
 * a broken seam, and a spec that ignored it would pass vacuously.
 */
export const parseHostCalls = (
  text: string
): { readonly calls: readonly HostCall[]; readonly invalid: readonly string[] } => {
  const complete = text.endsWith('\n') ? text : text.slice(0, text.lastIndexOf('\n') + 1)
  const lines = complete.split('\n').filter((line) => line.trim() !== '')
  const calls: HostCall[] = []
  const invalid: string[] = []
  for (const line of lines) {
    const value = parseObject(line)
    if (isHostCall(value)) calls.push(value)
    else invalid.push(line)
  }
  return { calls, invalid }
}

/** The holds a run took and released, paired, from the recorded calls. */
export interface HoldStretch {
  readonly runId: string | undefined
  readonly takenBy: string
  readonly releasedBy: string | undefined
  readonly takenSeq: number
  readonly releasedSeq: number | undefined
}

/**
 * Pair every `keepAwake.take` with the next `keepAwake.release` of the same
 * run. A stretch with no release is a hold still held (or one that died with
 * the engine, which the recorder cannot see).
 */
export const holdStretches = (calls: readonly HostCall[]): readonly HoldStretch[] => {
  const open = new Map<string | undefined, HoldStretch>()
  const done: HoldStretch[] = []
  for (const call of calls) {
    if (call.op === 'keepAwake.take' && call.answer.ok) {
      const previous = open.get(call.runId)
      if (previous !== undefined) done.push(previous)
      open.set(call.runId, {
        runId: call.runId,
        takenBy: String(call.args.reason ?? ''),
        releasedBy: undefined,
        takenSeq: call.seq,
        releasedSeq: undefined,
      })
    } else if (call.op === 'keepAwake.release') {
      const stretch = open.get(call.runId)
      if (stretch === undefined) continue
      open.delete(call.runId)
      done.push({ ...stretch, releasedBy: String(call.args.reason ?? ''), releasedSeq: call.seq })
    }
  }
  return [...done, ...open.values()].sort((a, b) => a.takenSeq - b.takenSeq)
}
