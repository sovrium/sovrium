/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The in-memory file tree and session recording shared by the SFTP double
 * (`sftp-double.ts`) and the FTP double (`ftp-double.ts`).
 *
 * One tree per account, rooted at `/` (the account's home: a relative path
 * resolves against it). Nothing touches the real filesystem. A file larger
 * than the double's `maxFileBytes` (64 MiB unless the double was started with
 * another cap) is refused, so a runaway spec cannot exhaust its worker.
 */

/** A file-system failure, named the way both protocols map it. */
export type TreeErrorCode =
  'ENOENT' | 'EEXIST' | 'EISDIR' | 'ENOTDIR' | 'ENOTEMPTY' | 'EACCES' | 'EFBIG'

export class TreeError extends Error {
  constructor(
    readonly code: TreeErrorCode,
    readonly path: string
  ) {
    super(`${code}: ${path}`)
  }
}

export interface TreeStat {
  readonly path: string
  readonly name: string
  readonly type: 'file' | 'directory'
  readonly size: number
  readonly mtime: Date
}

type TreeNode =
  { readonly type: 'file'; data: Buffer; mtime: Date } | { readonly type: 'directory'; mtime: Date }

/** 64 MiB: the default ceiling of a file either double accepts. */
export const DEFAULT_MAX_FILE_BYTES = 64 * 1024 * 1024

/** Seed content: a path (absolute or home-relative) to its bytes or text. */
export type SeedFiles = Readonly<Record<string, string | Uint8Array>>

/** Normalise `path` to an absolute POSIX path without `.`, `..` or a trailing slash. */
export const normalisePath = (path: string, cwd = '/'): string => {
  const joined = path.startsWith('/') ? path : `${cwd}/${path}`
  const parts: string[] = []
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

const parentOf = (path: string): string => normalisePath(`${path}/..`)
const baseName = (path: string): string => path.split('/').at(-1) ?? ''

/** One account's file tree. */
export class FileTree {
  private readonly nodes = new Map<string, TreeNode>([
    ['/', { type: 'directory', mtime: new Date() }],
  ])

  constructor(
    readonly maxFileBytes: number = DEFAULT_MAX_FILE_BYTES,
    readonly readOnly = false
  ) {}

  private node(path: string): TreeNode {
    const found = this.nodes.get(path)
    if (found === undefined) throw new TreeError('ENOENT', path)
    return found
  }

  private requireWritable(path: string): void {
    if (this.readOnly) throw new TreeError('EACCES', path)
  }

  private requireParentDirectory(path: string): void {
    const parent = this.nodes.get(parentOf(path))
    if (parent === undefined) throw new TreeError('ENOENT', parentOf(path))
    if (parent.type !== 'directory') throw new TreeError('ENOTDIR', parentOf(path))
  }

  exists(path: string): boolean {
    return this.nodes.has(normalisePath(path))
  }

  stat(path: string): TreeStat {
    const absolute = normalisePath(path)
    const found = this.node(absolute)
    return {
      path: absolute,
      name: absolute === '/' ? '/' : baseName(absolute),
      type: found.type,
      size: found.type === 'file' ? found.data.length : 0,
      mtime: found.mtime,
    }
  }

  /** The direct children of a directory, sorted by name. */
  list(path: string): readonly TreeStat[] {
    const absolute = normalisePath(path)
    if (this.node(absolute).type !== 'directory') throw new TreeError('ENOTDIR', absolute)
    const prefix = absolute === '/' ? '/' : `${absolute}/`
    return [...this.nodes.keys()]
      .filter((key) => key !== absolute && key.startsWith(prefix))
      .filter((key) => !key.slice(prefix.length).includes('/'))
      .sort()
      .map((key) => this.stat(key))
  }

  read(path: string): Buffer {
    const absolute = normalisePath(path)
    const found = this.node(absolute)
    if (found.type !== 'file') throw new TreeError('EISDIR', absolute)
    return found.data
  }

  /**
   * Write a whole file. `exclusive` refuses an existing path (`EEXIST`), the
   * way an SFTP `CREAT|EXCL` open does; otherwise an existing file is replaced.
   */
  write(
    path: string,
    data: Uint8Array,
    options?: { readonly exclusive?: boolean; readonly mtime?: Date }
  ): void {
    const absolute = normalisePath(path)
    this.requireWritable(absolute)
    this.requireParentDirectory(absolute)
    const existing = this.nodes.get(absolute)
    if (existing?.type === 'directory') throw new TreeError('EISDIR', absolute)
    if (existing !== undefined && options?.exclusive) throw new TreeError('EEXIST', absolute)
    if (data.byteLength > this.maxFileBytes) throw new TreeError('EFBIG', absolute)
    this.nodes.set(absolute, {
      type: 'file',
      data: Buffer.from(data),
      mtime: options?.mtime ?? new Date(),
    })
  }

  mkdir(path: string): void {
    const absolute = normalisePath(path)
    this.requireWritable(absolute)
    this.requireParentDirectory(absolute)
    if (this.nodes.has(absolute)) throw new TreeError('EEXIST', absolute)
    this.nodes.set(absolute, { type: 'directory', mtime: new Date() })
  }

  /** `mkdir -p`: every missing ancestor too, existing directories accepted. */
  mkdirp(path: string): void {
    const absolute = normalisePath(path)
    if (absolute === '/') return
    this.mkdirp(parentOf(absolute))
    const existing = this.nodes.get(absolute)
    if (existing?.type === 'directory') return
    this.mkdir(absolute)
  }

  rmdir(path: string): void {
    const absolute = normalisePath(path)
    this.requireWritable(absolute)
    if (this.node(absolute).type !== 'directory') throw new TreeError('ENOTDIR', absolute)
    if (this.list(absolute).length > 0) throw new TreeError('ENOTEMPTY', absolute)
    this.nodes.delete(absolute)
  }

  remove(path: string): void {
    const absolute = normalisePath(path)
    this.requireWritable(absolute)
    if (this.node(absolute).type !== 'file') throw new TreeError('EISDIR', absolute)
    this.nodes.delete(absolute)
  }

  /**
   * Rename a file or a directory (with its subtree). An existing target is
   * refused, unless `replace` is set and both source and target are files: the
   * target is then overwritten, as rename(2) does (vsftpd, proftpd and some SFTP
   * servers behave this way). A directory target is refused either way.
   */
  rename(from: string, to: string, options?: { readonly replace?: boolean }): void {
    const source = normalisePath(from)
    const target = normalisePath(to)
    this.requireWritable(source)
    const moving = this.node(source)
    this.requireParentDirectory(target)
    const existing = this.nodes.get(target)
    if (existing !== undefined) {
      const replaceable =
        options?.replace === true && moving.type === 'file' && existing.type === 'file'
      if (!replaceable || source === target) throw new TreeError('EEXIST', target)
      this.nodes.delete(target)
    }
    const moved = [...this.nodes.entries()].filter(
      ([key]) => key === source || key.startsWith(`${source}/`)
    )
    for (const [key] of moved) this.nodes.delete(key)
    for (const [key, value] of moved) this.nodes.set(target + key.slice(source.length), value)
  }

  /** Seed files, creating their directories; bypasses `readOnly` and keeps the cap. */
  seed(files: SeedFiles): void {
    for (const [path, content] of Object.entries(files)) {
      const absolute = normalisePath(path)
      this.mkdirpUnchecked(parentOf(absolute))
      const data = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content)
      if (data.length > this.maxFileBytes) throw new TreeError('EFBIG', absolute)
      this.nodes.set(absolute, { type: 'file', data, mtime: new Date() })
    }
  }

  private mkdirpUnchecked(path: string): void {
    if (path === '/' || this.nodes.has(path)) return
    this.mkdirpUnchecked(parentOf(path))
    this.nodes.set(path, { type: 'directory', mtime: new Date() })
  }

  /** Every file in the tree, path to bytes, for a whole-tree assertion. */
  snapshot(): Readonly<Record<string, Buffer>> {
    return Object.fromEntries(
      [...this.nodes.entries()]
        .filter(([, value]) => value.type === 'file')
        .map(([key, value]) => [key, (value as { data: Buffer }).data])
    )
  }
}

/**
 * The bytes of one upload in progress, committed to the tree when it ends.
 * Grows by doubling, so a large upload in small chunks stays linear; refuses
 * (`EFBIG`) the first chunk that would cross the cap.
 */
export class UploadBuffer {
  private buffer = Buffer.alloc(0)
  private end = 0
  /** Bytes received so far, whatever their offsets. */
  received = 0

  constructor(
    readonly path: string,
    private readonly maxBytes: number,
    initial?: Buffer
  ) {
    if (initial !== undefined) {
      this.buffer = Buffer.from(initial)
      this.end = initial.length
    }
  }

  writeAt(offset: number, data: Uint8Array): void {
    const end = offset + data.byteLength
    if (end > this.maxBytes) throw new TreeError('EFBIG', this.path)
    if (end > this.buffer.length) {
      const grown = Buffer.alloc(
        Math.min(this.maxBytes, Math.max(end, this.buffer.length * 2, 64 * 1024))
      )
      this.buffer.copy(grown, 0, 0, this.end)
      this.buffer = grown
    }
    this.buffer.set(data, offset)
    this.end = Math.max(this.end, end)
    this.received += data.byteLength
  }

  append(data: Uint8Array): void {
    this.writeAt(this.end, data)
  }

  get length(): number {
    return this.end
  }

  toBuffer(): Buffer {
    return Buffer.from(this.buffer.subarray(0, this.end))
  }
}

/** One account as a double is configured with it. */
export interface FileTransferAccount {
  readonly username: string
  /** Accepted password; omit to refuse password authentication for this account. */
  readonly password?: string
  /** Every write refused with a permission error (seeding still works). */
  readonly readOnly?: boolean
  /** Files present when the double starts. */
  readonly files?: SeedFiles
}

/** One recorded operation, in the order the double handled it. */
export interface RecordedOperation {
  readonly op: string
  readonly path?: string
  readonly targetPath?: string
  /** Bytes moved by a read or a write, when the operation moved any. */
  readonly bytes?: number
  /** FTP only: whether the data connection of a transfer or listing ran under TLS (`PROT P`). */
  readonly dataSecure?: boolean
  /** `ok`, or the failure the client was answered with. */
  readonly result: 'ok' | TreeErrorCode | 'injected' | 'dropped' | 'stalled' | string
}

/** One client connection, from its first byte to its close. */
export interface RecordedSession {
  readonly id: number
  /** The account the session authenticated as; `undefined` until it did. */
  account: string | undefined
  /** How it authenticated (`password`, `publickey`), `undefined` until it did. */
  authMethod: 'password' | 'publickey' | undefined
  /** Every authentication attempt, accepted or not. */
  readonly authAttempts: { username: string; method: string; accepted: boolean }[]
  readonly operations: RecordedOperation[]
  /** Whether the control channel (FTP) or transport (SFTP) was encrypted. */
  secure: boolean
  readonly startedAt: Date
  closedAt: Date | undefined
}

export const newSession = (id: number, secure: boolean): RecordedSession => ({
  id,
  account: undefined,
  authMethod: undefined,
  authAttempts: [],
  operations: [],
  secure,
  startedAt: new Date(),
  closedAt: undefined,
})

/** A one-shot failure armed on a double, consumed by the first operation it matches. */
export interface ArmedFailure<Kind extends string> {
  readonly kind: Kind
  /** Only an operation of this name consumes it; any operation when omitted. */
  readonly op?: string
  /** For a drop: the bytes let through before the connection is cut (default 0). */
  readonly afterBytes?: number
  /** For a stall: answer after this many milliseconds; never when omitted. */
  readonly stallMs?: number
}

/** The armed-failure queue both doubles share. */
export class FailureQueue<Kind extends string> {
  private readonly armed: ArmedFailure<Kind>[] = []

  arm(failure: ArmedFailure<Kind>): void {
    this.armed.push(failure)
  }

  /** Take the first armed failure among `kinds` that `op` matches, if any. */
  take(kinds: readonly Kind[], op: string): ArmedFailure<Kind> | undefined {
    const index = this.armed.findIndex(
      (failure) => kinds.includes(failure.kind) && (failure.op === undefined || failure.op === op)
    )
    if (index === -1) return undefined
    return this.armed.splice(index, 1)[0]
  }

  get pending(): readonly ArmedFailure<Kind>[] {
    return [...this.armed]
  }

  clear(): void {
    this.armed.length = 0
  }
}

/** Build the account map a double serves. */
export const buildTrees = (
  accounts: readonly FileTransferAccount[],
  maxFileBytes: number
): Map<string, FileTree> =>
  new Map(
    accounts.map((account) => {
      const tree = new FileTree(maxFileBytes, account.readOnly ?? false)
      if (account.files !== undefined) tree.seed(account.files)
      return [account.username, tree]
    })
  )

/** The tree of `username`, or a clear error naming the accounts that exist. */
export const treeOf = (trees: ReadonlyMap<string, FileTree>, username: string): FileTree => {
  const tree = trees.get(username)
  if (tree === undefined) {
    throw new Error(`No account "${username}" (accounts: ${[...trees.keys()].join(', ')})`)
  }
  return tree
}
