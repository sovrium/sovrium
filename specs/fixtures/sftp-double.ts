/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An in-process SFTP server for specs, built on `ssh2`'s own `Server`
 * (ADR-061 D3 point 2): no container, no external SSH daemon.
 *
 * Every start generates a fresh ed25519 host key and a fresh ed25519 client
 * key pair, in memory; nothing secret is ever written to disk or committed.
 * Each account has its own in-memory tree (`file-transfer-tree.ts`), rooted at
 * `/`, capped at 64 MiB per file unless `maxFileBytes` says otherwise.
 *
 * Supported SFTP requests: `REALPATH`, `STAT`/`LSTAT`/`FSTAT`, `OPENDIR` +
 * `READDIR` (list), `OPEN` + `READ` (download), `OPEN` + `WRITE` (upload, with
 * `CREAT`, `TRUNC`, `APPEND` and `EXCL` — create-exclusive refuses an existing
 * file with `FAILURE`, as OpenSSH does), `CLOSE`, `REMOVE`, `RENAME`, `MKDIR`,
 * `RMDIR`, `SETSTAT`/`FSETSTAT` (accepted, ignored). Sizes and mtimes are
 * reported in every attribute block.
 *
 * Authentication: `password` and `publickey` (a real signature check against
 * the account's key). An account with `publicKey: true` accepts the key pair
 * the double generated (`double.clientKey`); a string is an OpenSSH public key
 * line of your own.
 *
 * Failure hooks (`double.failNext(kind, { op, afterBytes, stallMs })`), each
 * consumed by the first operation it matches:
 *
 * - `auth-refused` — the next password or signed public-key attempt is refused.
 * - `permission-denied` / `no-such-file` — the next operation answers
 *   `PERMISSION_DENIED` / `NO_SUCH_FILE`.
 * - `drop-mid-transfer` — the next download or upload has its TCP connection
 *   cut once `afterBytes` (default 0) bytes have passed.
 * - `stall` — the next operation is never answered (or answered after
 *   `stallMs`); a download stalls on its first `READ`, so the open succeeds.
 * - `wrong-host-key` — the next CONNECTION is served with a different host
 *   key, as a man in the middle or a reinstalled server would.
 *
 * Operation names (`op`, also what the recording uses): `realpath`, `stat`,
 * `list`, `download`, `upload`, `remove`, `rename`, `mkdir`, `rmdir`, `setstat`.
 *
 * Start modes: `silent: true` accepts TCP and never sends the SSH banner (a
 * server that hangs before speaking); each connection is still recorded in
 * `sessions`. `renameReplaces: true` makes `RENAME` onto an existing file
 * replace it, as rename(2)-based servers do; by default it is refused.
 *
 * Every session is recorded: account, auth method, every auth attempt, and
 * each operation in order with its path(s), byte count and result.
 *
 * @example
 * ```typescript
 * const sftp = await startSftpDouble({
 *   accounts: [{ username: 'ops', password: 'pw', publicKey: true, files: { '/in/a.csv': 'x,y' } }],
 * })
 * try {
 *   await startServerWithSchema(app, { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: sftp.allowListEntry } })
 *   // connection: { host: sftp.host, port: sftp.port, hostKeyFingerprint: sftp.hostKeyFingerprint, ... }
 *   expect(sftp.readText('ops', '/out/report.csv')).toBe('...')
 *   expect(sftp.operations('ops').map((o) => o.op)).toEqual(['realpath', 'upload'])
 * } finally {
 *   await sftp.stop()
 * }
 * ```
 */

import { createHash } from 'node:crypto'
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net'
import { Server, utils } from 'ssh2'
import {
  DEFAULT_MAX_FILE_BYTES,
  FailureQueue,
  TreeError,
  UploadBuffer,
  buildTrees,
  newSession,
  normalisePath,
  treeOf,
  type ArmedFailure,
  type FileTransferAccount,
  type FileTree,
  type RecordedOperation,
  type RecordedSession,
  type SeedFiles,
  type TreeStat,
} from './file-transfer-tree'
import type { Attributes, Connection, FileEntry, ParsedKey, SFTPWrapper } from 'ssh2'

const STATUS = utils.sftp.STATUS_CODE
const OPEN = utils.sftp.OPEN_MODE

export type SftpFailureKind =
  | 'auth-refused'
  | 'permission-denied'
  | 'no-such-file'
  | 'drop-mid-transfer'
  | 'stall'
  | 'wrong-host-key'

export type SftpOp =
  | 'realpath'
  | 'stat'
  | 'list'
  | 'download'
  | 'upload'
  | 'remove'
  | 'rename'
  | 'mkdir'
  | 'rmdir'
  | 'setstat'

export interface SftpAccount extends FileTransferAccount {
  /** `true`: accept the double's generated client key. A string: an OpenSSH public key line. */
  readonly publicKey?: boolean | string
}

export interface SftpDoubleOptions {
  /** Default: one account `transfer` / `transfer-double-pw`, accepting the generated key too. */
  readonly accounts?: readonly SftpAccount[]
  /** Per-file ceiling in bytes (default 64 MiB). */
  readonly maxFileBytes?: number
  /**
   * Accept TCP and never speak: no SSH identification banner, no reply to
   * anything, until `stop()`. Each connection is still recorded in `sessions`
   * (with no account), so a spec can show that a step reached the server and
   * then timed out waiting for it. Default `false`.
   */
  readonly silent?: boolean
  /**
   * `RENAME` onto an existing FILE replaces it, as some SFTP servers do
   * (rename(2) semantics). Default `false`: the target is refused with
   * `FAILURE`, as OpenSSH answers a plain SFTP v3 rename.
   */
  readonly renameReplaces?: boolean
}

export interface SftpDouble {
  /** Always `127.0.0.1`. */
  readonly host: string
  readonly port: number
  /** `host:port`, the `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` entry that lets a server reach this double. */
  readonly allowListEntry: string
  /** The host key's OpenSSH SHA-256 fingerprint, `SHA256:<base64, unpadded>`: what an operator pins. */
  readonly hostKeyFingerprint: string
  /** The host key as an OpenSSH public key line (`ssh-ed25519 AAAA…`). */
  readonly hostPublicKey: string
  /** The client key pair generated for this start (OpenSSH format, unencrypted). */
  readonly clientKey: { readonly privateKey: string; readonly publicKey: string }
  readonly accounts: readonly string[]
  /** Every session so far, oldest first. */
  readonly sessions: readonly RecordedSession[]
  /** Every recorded operation, in order; with `account`, only that account's. */
  operations(account?: string): readonly RecordedOperation[]
  /** Add files to an account's tree. */
  seed(account: string, files: SeedFiles): void
  /** A file's bytes, or `undefined` when absent. */
  readFile(account: string, path: string): Buffer | undefined
  readText(account: string, path: string): string | undefined
  /** A directory's direct children. */
  list(account: string, path?: string): readonly TreeStat[]
  /** The account's tree itself, for anything the helpers above do not cover. */
  tree(account: string): FileTree
  /** Arm a one-shot failure, consumed by the first operation it matches. */
  failNext(kind: SftpFailureKind, options?: Omit<ArmedFailure<SftpFailureKind>, 'kind'>): void
  /** Close every connection and the listener; the port refuses connections afterwards. */
  stop(): Promise<void>
}

const DEFAULT_ACCOUNTS: readonly SftpAccount[] = [
  { username: 'transfer', password: 'transfer-double-pw', publicKey: true },
]

const parseOne = (key: string): ParsedKey => {
  const parsed = utils.parseKey(key)
  if (parsed instanceof Error) throw parsed
  return Array.isArray(parsed) ? parsed[0]! : parsed
}

/** `SHA256:<base64>` of the public key blob, unpadded: `ssh-keygen -lf`'s form. */
export const sshFingerprint = (publicKeyBlob: Buffer): string =>
  `SHA256:${createHash('sha256').update(publicKeyBlob).digest('base64').replace(/=+$/, '')}`

/**
 * A fresh ed25519 pair in OpenSSH format, checked: both halves must parse and name the
 * same public key. A generator that drops a leading zero byte of the public point gives
 * a key that fails to parse, hence the redraw; the installed ssh2 does not, so the
 * first draw is kept in practice and the loop is only a guard.
 */
const generateEd25519 = (): { privateKey: string; publicKey: string } => {
  for (let attempt = 0; attempt < 32; attempt++) {
    const pair = utils.generateKeyPairSync('ed25519')
    const parsedPublic = utils.parseKey(pair.public)
    const parsedPrivate = utils.parseKey(pair.private)
    if (parsedPublic instanceof Error || parsedPrivate instanceof Error) continue
    const publicBlob = (
      Array.isArray(parsedPublic) ? parsedPublic[0]! : parsedPublic
    ).getPublicSSH()
    const privateBlob = (
      Array.isArray(parsedPrivate) ? parsedPrivate[0]! : parsedPrivate
    ).getPublicSSH()
    if (publicBlob.equals(privateBlob)) return { privateKey: pair.private, publicKey: pair.public }
  }
  throw new Error('SFTP double: could not generate a well-formed ed25519 key pair')
}

const treeErrorStatus = (error: unknown): number => {
  if (!(error instanceof TreeError)) return STATUS.FAILURE
  if (error.code === 'ENOENT') return STATUS.NO_SUCH_FILE
  if (error.code === 'EACCES') return STATUS.PERMISSION_DENIED
  return STATUS.FAILURE
}

/** POSIX `S_IFDIR | 0755` and `S_IFREG | 0644`. */
const DIRECTORY_MODE = 0o4_0000 | 0o755
const FILE_MODE = 0o10_0000 | 0o644

const attributesOf = (stat: TreeStat): Attributes => {
  const seconds = Math.floor(stat.mtime.getTime() / 1000)
  return {
    mode: stat.type === 'directory' ? DIRECTORY_MODE : FILE_MODE,
    uid: 0,
    gid: 0,
    size: stat.size,
    atime: seconds,
    mtime: seconds,
  }
}

const longnameOf = (stat: TreeStat): string =>
  `${stat.type === 'directory' ? 'drwxr-xr-x' : '-rw-r--r--'} 1 owner group ${stat.size} ${stat.mtime.toUTCString()} ${stat.name}`

type OpenHandle =
  | {
      readonly kind: 'download'
      readonly path: string
      readonly data: Buffer
      sent: number
      drop?: ArmedFailure<SftpFailureKind>
      stall?: ArmedFailure<SftpFailureKind>
    }
  | {
      readonly kind: 'upload'
      readonly path: string
      readonly buffer: UploadBuffer
      drop?: ArmedFailure<SftpFailureKind>
      stall?: ArmedFailure<SftpFailureKind>
    }
  | { readonly kind: 'list'; readonly path: string; listed: boolean }

/** Start an SFTP double on an ephemeral loopback port. */
export const startSftpDouble = async (options?: SftpDoubleOptions): Promise<SftpDouble> => {
  const accounts = options?.accounts ?? DEFAULT_ACCOUNTS
  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const trees = buildTrees(accounts, maxFileBytes)
  const silent = options?.silent === true
  const renameReplaces = options?.renameReplaces === true
  const hostKey = generateEd25519()
  const imposterKey = generateEd25519()
  const clientKey = generateEd25519()
  const failures = new FailureQueue<SftpFailureKind>()
  const sessions: RecordedSession[] = []
  const sockets = new Map<number, Socket>()
  const stallTimers = new Set<ReturnType<typeof setTimeout>>()

  const acceptedKeys = new Map(
    accounts.flatMap((account): [string, ParsedKey][] => {
      if (account.publicKey === undefined || account.publicKey === false) return []
      const line = account.publicKey === true ? clientKey.publicKey : account.publicKey
      return [[account.username, parseOne(line)]]
    })
  )
  const passwords = new Map(
    accounts.flatMap((account): [string, string][] =>
      account.password === undefined ? [] : [[account.username, account.password]]
    )
  )

  const handleConnection = (client: Connection, remotePort: number): void => {
    const socket = sockets.get(remotePort)
    const session = newSession(sessions.length + 1, true)
    sessions.push(session)
    const record = (operation: RecordedOperation): void => {
      session.operations.push(operation)
    }
    const dropConnection = (): void => {
      socket?.destroy()
    }

    client.on('authentication', (ctx) => {
      if (ctx.method === 'none') return ctx.reject(['password', 'publickey'])
      if (ctx.method === 'publickey' && ctx.signature === undefined) {
        const key = acceptedKeys.get(ctx.username)
        const matches =
          key !== undefined && ctx.key.algo === key.type && ctx.key.data.equals(key.getPublicSSH())
        return matches ? ctx.accept() : ctx.reject(['password', 'publickey'])
      }
      let accepted = false
      if (ctx.method === 'password') {
        accepted = passwords.get(ctx.username) === ctx.password
      } else if (ctx.method === 'publickey' && ctx.signature !== undefined) {
        const key = acceptedKeys.get(ctx.username)
        accepted =
          key !== undefined &&
          ctx.key.data.equals(key.getPublicSSH()) &&
          ctx.blob !== undefined &&
          key.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true
      }
      if (accepted && failures.take(['auth-refused'], ctx.method) !== undefined) accepted = false
      session.authAttempts.push({ username: ctx.username, method: ctx.method, accepted })
      if (!accepted) return ctx.reject(['password', 'publickey'])
      session.account = ctx.username
      session.authMethod = ctx.method === 'password' ? 'password' : 'publickey'
      return ctx.accept()
    })

    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        const sshSession = acceptSession()
        sshSession.on('sftp', (acceptSftp) => {
          serveSftp(acceptSftp(), treeOf(trees, session.account!), record, dropConnection)
        })
      })
    })

    client.on('close', () => {
      session.closedAt = new Date()
    })
    client.on('error', () => {
      // A dropped or refused connection: recorded by `close`, never thrown.
    })
  }

  const serveSftp = (
    sftp: SFTPWrapper,
    tree: FileTree,
    record: (operation: RecordedOperation) => void,
    dropConnection: () => void
  ): void => {
    const handles = new Map<number, OpenHandle>()
    let nextHandle = 1
    const handleOf = (raw: Buffer): OpenHandle | undefined => handles.get(raw.readUInt32BE(0))
    const newHandle = (open: OpenHandle): Buffer => {
      const id = nextHandle++
      handles.set(id, open)
      const raw = Buffer.alloc(4)
      raw.writeUInt32BE(id, 0)
      return raw
    }

    /**
     * Apply an armed `permission-denied` / `no-such-file` / `stall` / drop to
     * `op`. Returns true when the request was answered (or deliberately not).
     */
    const injected = (reqId: number, op: SftpOp, path: string, reply: () => void): boolean => {
      const failure = failures.take(['permission-denied', 'no-such-file', 'stall'], op)
      if (failure === undefined) return false
      if (failure.kind === 'permission-denied' || failure.kind === 'no-such-file') {
        record({ op, path, result: 'injected' })
        sftp.status(
          reqId,
          failure.kind === 'permission-denied' ? STATUS.PERMISSION_DENIED : STATUS.NO_SUCH_FILE
        )
        return true
      }
      record({ op, path, result: 'stalled' })
      if (failure.stallMs !== undefined) {
        const timer = setTimeout(() => {
          stallTimers.delete(timer)
          reply()
        }, failure.stallMs)
        stallTimers.add(timer)
      }
      return true
    }

    const run = (
      reqId: number,
      op: SftpOp,
      paths: { readonly path: string; readonly targetPath?: string },
      body: () => void
    ) => {
      const { path } = paths
      const reply = (): void => {
        try {
          body()
          record({ op, ...paths, result: 'ok' })
        } catch (error) {
          record({
            op,
            ...paths,
            result: error instanceof TreeError ? error.code : 'failure',
          })
          sftp.status(reqId, treeErrorStatus(error))
        }
      }
      if (!injected(reqId, op, path, reply)) reply()
    }

    sftp.on('REALPATH', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'realpath', { path }, () => {
        const stat = tree.stat(path)
        sftp.name(reqId, [
          { filename: path, longname: longnameOf(stat), attrs: attributesOf(stat) },
        ])
      })
    })

    const statRequest = (reqId: number, rawPath: string): void => {
      const path = normalisePath(rawPath)
      run(reqId, 'stat', { path }, () => sftp.attrs(reqId, attributesOf(tree.stat(path))))
    }
    sftp.on('STAT', statRequest)
    sftp.on('LSTAT', statRequest)
    sftp.on('FSTAT', (reqId, raw) => {
      const open = handleOf(raw)
      if (open === undefined) return sftp.status(reqId, STATUS.FAILURE)
      if (open.kind === 'upload') {
        return sftp.attrs(reqId, {
          ...attributesOf(tree.stat(open.path)),
          size: open.buffer.length,
        })
      }
      return statRequest(reqId, open.path)
    })
    sftp.on('SETSTAT', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'setstat', { path }, () => {
        tree.stat(path)
        sftp.status(reqId, STATUS.OK)
      })
    })
    sftp.on('FSETSTAT', (reqId) => sftp.status(reqId, STATUS.OK))

    sftp.on('OPENDIR', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'list', { path }, () => {
        if (tree.stat(path).type !== 'directory') throw new TreeError('ENOTDIR', path)
        sftp.handle(reqId, newHandle({ kind: 'list', path, listed: false }))
      })
    })
    sftp.on('READDIR', (reqId, raw) => {
      const open = handleOf(raw)
      if (open?.kind !== 'list') return sftp.status(reqId, STATUS.FAILURE)
      if (open.listed) return sftp.status(reqId, STATUS.EOF)
      open.listed = true
      const entries: FileEntry[] = tree.list(open.path).map((stat) => ({
        filename: stat.name,
        longname: longnameOf(stat),
        attrs: attributesOf(stat),
      }))
      if (entries.length === 0) return sftp.status(reqId, STATUS.EOF)
      return sftp.name(reqId, entries)
    })

    sftp.on('OPEN', (reqId, rawPath, flags) => {
      const path = normalisePath(rawPath)
      const writing = (flags & OPEN.WRITE) !== 0
      const op: SftpOp = writing ? 'upload' : 'download'
      const failure = failures.take(['permission-denied', 'no-such-file'], op)
      if (failure !== undefined) {
        record({ op, path, result: 'injected' })
        return sftp.status(
          reqId,
          failure.kind === 'permission-denied' ? STATUS.PERMISSION_DENIED : STATUS.NO_SUCH_FILE
        )
      }
      const transferFailure = failures.take(['drop-mid-transfer', 'stall'], op)
      const armed =
        transferFailure?.kind === 'drop-mid-transfer'
          ? { drop: transferFailure }
          : transferFailure !== undefined
            ? { stall: transferFailure }
            : {}
      try {
        if (!writing) {
          const data = tree.read(path)
          return sftp.handle(reqId, newHandle({ kind: 'download', path, data, sent: 0, ...armed }))
        }
        const exists = tree.exists(path)
        if (exists && (flags & OPEN.EXCL) !== 0) throw new TreeError('EEXIST', path)
        if (!exists && (flags & OPEN.CREAT) === 0) throw new TreeError('ENOENT', path)
        const keep = exists && (flags & OPEN.TRUNC) === 0
        const initial = keep ? tree.read(path) : Buffer.alloc(0)
        // The file exists from the open on, as on a real server.
        tree.write(path, initial)
        const buffer = new UploadBuffer(path, maxFileBytes, initial)
        return sftp.handle(reqId, newHandle({ kind: 'upload', path, buffer, ...armed }))
      } catch (error) {
        record({ op, path, result: error instanceof TreeError ? error.code : 'failure' })
        return sftp.status(reqId, treeErrorStatus(error))
      }
    })

    /** A drop or stall armed on a transfer handle, triggered once `bytes` passed its threshold. */
    const transferInterrupted = (
      open: OpenHandle & { kind: 'download' | 'upload' },
      bytes: number,
      reply: () => void
    ): boolean => {
      if (open.drop !== undefined && bytes >= (open.drop.afterBytes ?? 0)) {
        record({ op: open.kind, path: open.path, bytes, result: 'dropped' })
        if (open.kind === 'upload') tree.write(open.path, open.buffer.toBuffer())
        open.drop = undefined
        dropConnection()
        return true
      }
      if (open.stall !== undefined && bytes >= (open.stall.afterBytes ?? 0)) {
        const stallMs = open.stall.stallMs
        open.stall = undefined
        record({ op: open.kind, path: open.path, bytes, result: 'stalled' })
        if (stallMs !== undefined) {
          const timer = setTimeout(() => {
            stallTimers.delete(timer)
            reply()
          }, stallMs)
          stallTimers.add(timer)
        }
        return true
      }
      return false
    }

    sftp.on('READ', (reqId, raw, offset, length) => {
      const open = handleOf(raw)
      if (open?.kind !== 'download') return sftp.status(reqId, STATUS.FAILURE)
      const reply = (): void => {
        if (offset >= open.data.length) return sftp.status(reqId, STATUS.EOF)
        const chunk = open.data.subarray(offset, offset + length)
        open.sent += chunk.length
        return sftp.data(reqId, chunk)
      }
      if (transferInterrupted(open, offset, reply)) return
      reply()
    })

    sftp.on('WRITE', (reqId, raw, offset, data) => {
      const open = handleOf(raw)
      if (open?.kind !== 'upload') return sftp.status(reqId, STATUS.FAILURE)
      const reply = (): void => {
        try {
          open.buffer.writeAt(offset, data)
          sftp.status(reqId, STATUS.OK)
        } catch (error) {
          sftp.status(reqId, treeErrorStatus(error))
        }
      }
      if (transferInterrupted(open, offset + data.length, reply)) return
      reply()
    })

    sftp.on('CLOSE', (reqId, raw) => {
      const id = raw.readUInt32BE(0)
      const open = handles.get(id)
      handles.delete(id)
      if (open === undefined) return sftp.status(reqId, STATUS.FAILURE)
      if (open.kind === 'download') {
        if (open.drop !== undefined) {
          record({ op: 'download', path: open.path, bytes: open.sent, result: 'dropped' })
          return dropConnection()
        }
        record({ op: 'download', path: open.path, bytes: open.sent, result: 'ok' })
      } else if (open.kind === 'upload') {
        if (open.drop !== undefined) {
          record({ op: 'upload', path: open.path, bytes: open.buffer.received, result: 'dropped' })
          tree.write(open.path, open.buffer.toBuffer())
          return dropConnection()
        }
        try {
          tree.write(open.path, open.buffer.toBuffer())
          record({ op: 'upload', path: open.path, bytes: open.buffer.received, result: 'ok' })
        } catch (error) {
          record({
            op: 'upload',
            path: open.path,
            result: error instanceof TreeError ? error.code : 'failure',
          })
          return sftp.status(reqId, treeErrorStatus(error))
        }
      }
      return sftp.status(reqId, STATUS.OK)
    })

    sftp.on('REMOVE', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'remove', { path }, () => {
        tree.remove(path)
        sftp.status(reqId, STATUS.OK)
      })
    })
    sftp.on('RENAME', (reqId, rawFrom, rawTo) => {
      const path = normalisePath(rawFrom)
      const targetPath = normalisePath(rawTo)
      run(reqId, 'rename', { path, targetPath }, () => {
        tree.rename(path, targetPath, { replace: renameReplaces })
        sftp.status(reqId, STATUS.OK)
      })
    })
    sftp.on('MKDIR', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'mkdir', { path }, () => {
        tree.mkdir(path)
        sftp.status(reqId, STATUS.OK)
      })
    })
    sftp.on('RMDIR', (reqId, rawPath) => {
      const path = normalisePath(rawPath)
      run(reqId, 'rmdir', { path }, () => {
        tree.rmdir(path)
        sftp.status(reqId, STATUS.OK)
      })
    })
  }

  const genuine = new Server({ hostKeys: [hostKey.privateKey] }, (client, info) =>
    handleConnection(client, info.port)
  )
  const imposter = new Server({ hostKeys: [imposterKey.privateKey] }, (client, info) =>
    handleConnection(client, info.port)
  )

  const listener: NetServer = createServer((socket) => {
    const remotePort = socket.remotePort ?? 0
    sockets.set(remotePort, socket)
    socket.on('close', () => sockets.delete(remotePort))
    socket.on('error', () => undefined)
    if (silent) {
      // Accept and never speak: no banner, every byte read and ignored.
      const record = newSession(sessions.length + 1, false)
      sessions.push(record)
      socket.on('data', () => undefined)
      socket.once('close', () => {
        record.closedAt = new Date()
      })
      return
    }
    const swapped = failures.take(['wrong-host-key'], 'connect') !== undefined
    ;(swapped ? imposter : genuine).injectSocket(socket)
  })
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (listener.address() as AddressInfo).port
  const hostParsed = parseOne(hostKey.publicKey)

  const operations = (account?: string): readonly RecordedOperation[] =>
    sessions
      .filter((session) => account === undefined || session.account === account)
      .flatMap((session) => session.operations)

  const readFile = (account: string, path: string): Buffer | undefined => {
    const tree = treeOf(trees, account)
    return tree.exists(path) && tree.stat(path).type === 'file' ? tree.read(path) : undefined
  }

  return {
    host: '127.0.0.1',
    port,
    allowListEntry: `127.0.0.1:${port}`,
    hostKeyFingerprint: sshFingerprint(hostParsed.getPublicSSH()),
    hostPublicKey: hostKey.publicKey.trim(),
    clientKey,
    accounts: accounts.map((account) => account.username),
    sessions,
    operations,
    seed: (account, files) => treeOf(trees, account).seed(files),
    readFile,
    readText: (account, path) => readFile(account, path)?.toString('utf8'),
    list: (account, path = '/') => treeOf(trees, account).list(path),
    tree: (account) => treeOf(trees, account),
    failNext: (kind, failureOptions) => {
      // A wrong host key is consumed by the next connection, whatever op it names.
      failures.arm({
        ...failureOptions,
        kind,
        ...(kind === 'wrong-host-key' ? { op: 'connect' } : {}),
      })
    },
    async stop() {
      for (const timer of stallTimers) clearTimeout(timer)
      stallTimers.clear()
      for (const socket of sockets.values()) socket.destroy()
      await new Promise<void>((resolve) => listener.close(() => resolve()))
    },
  }
}
