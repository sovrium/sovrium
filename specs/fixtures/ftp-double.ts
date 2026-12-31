/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An in-process FTP / explicit-FTPS server for specs, written on `node:net`
 * and `node:tls` (no FTP server package). It speaks the part of RFC 959 (plus
 * RFC 2228 / 4217 for TLS, RFC 2428 for EPSV and RFC 3659 for MLSD, SIZE and
 * MDTM) that `basic-ftp` uses for one-file-per-step transfers:
 *
 *   USER PASS AUTH-TLS PBSZ PROT FEAT SYST OPTS TYPE PWD CWD CDUP PASV EPSV
 *   LIST NLST MLSD RETR STOR APPE REST DELE RNFR RNTO MKD RMD SIZE MDTM NOOP QUIT
 *
 * Passive mode only. Every data connection lands on ONE data port the double
 * opened at start (port 0, `127.0.0.1`), handed out to sessions in the order
 * they asked for it, so the double is reachable through two allow-list
 * entries known in advance (`allowListEntry`). Concurrent transfers on one
 * double from several clients at once are served in PASV order; a spec that
 * needs truly parallel transfers starts one double per client.
 *
 * TLS (`tls` option): `optional` (default) accepts both; `required` refuses
 * `USER` before `AUTH TLS` and any transfer without `PROT P` (so a step that
 * must use TLS can be proven to); `off` answers `AUTH TLS` with `502`, so a step
 * that refuses clear text can be proven to refuse. The certificate is a fresh
 * self-signed P-256 certificate for `127.0.0.1`, generated per start in memory
 * (`certificatePem`, `certificateFingerprint256` in Node's `AA:BB:…` form).
 *
 * Failure hooks (`double.failNext(kind, { op, afterBytes, stallMs })`), each
 * consumed by the first operation it matches:
 *
 * - `login-refused` — the next `PASS` answers `530`, even with the right password.
 * - `permission-denied` / `no-such-file` — the next operation answers `550`.
 * - `drop-data-connection` — the next transfer (`download`, `upload`, `list`)
 *   has its data connection cut after `afterBytes` (default 0) bytes, and the
 *   control channel answers `426`.
 * - `stall` — the next operation is never answered (or answered after `stallMs`).
 *
 * Operation names (`op`, also what the recording uses): `login`, `list`,
 * `download`, `upload`, `delete`, `rename`, `mkdir`, `rmdir`, `size`, `mdtm`, `cwd`.
 *
 * Start modes: `silent: true` accepts the control connection and never sends
 * the `220` greeting (a server that hangs before speaking); each connection is
 * still recorded in `sessions`. `renameReplaces: true` makes `RNTO` onto an
 * existing file replace it, as rename(2)-based servers do; by default it is
 * refused with `550`.
 *
 * @example
 * ```typescript
 * const ftp = await startFtpDouble({ tls: 'required' })
 * try {
 *   await startServerWithSchema(app, { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: ftp.allowListEntry } })
 *   // connection: { host: ftp.host, port: ftp.port, secure: true, ca: ftp.certificatePem, ... }
 *   expect(ftp.readText('transfer', '/out/report.csv')).toBe('...')
 *   expect(ftp.operations().at(-1)).toMatchObject({ op: 'upload', dataSecure: true, result: 'ok' })
 * } finally {
 *   await ftp.stop()
 * }
 * ```
 */

import { createHash } from 'node:crypto'
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net'
import { TLSSocket, createSecureContext, type SecureContext } from 'node:tls'
import { createTestSigner } from './esign-pki'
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

export type FtpFailureKind =
  'login-refused' | 'permission-denied' | 'no-such-file' | 'drop-data-connection' | 'stall'

export type FtpOp =
  | 'login'
  | 'list'
  | 'download'
  | 'upload'
  | 'delete'
  | 'rename'
  | 'mkdir'
  | 'rmdir'
  | 'size'
  | 'mdtm'
  | 'cwd'

export type FtpTlsMode = 'off' | 'optional' | 'required'

export interface FtpDoubleOptions {
  /** Default: one account `transfer` / `transfer-double-pw`. */
  readonly accounts?: readonly FileTransferAccount[]
  /** Per-file ceiling in bytes (default 64 MiB). */
  readonly maxFileBytes?: number
  /** Default `optional`. */
  readonly tls?: FtpTlsMode
  /**
   * Accept TCP on the control port and never speak: no `220` greeting, no reply
   * to anything, until `stop()`. Each connection is still recorded in `sessions`
   * (with no account), so a spec can show that a step reached the server and
   * then timed out waiting for it. Default `false`.
   */
  readonly silent?: boolean
  /**
   * `RNTO` onto an existing FILE replaces it, as vsftpd and proftpd do
   * (rename(2)). Default `false`: the target is refused with `550 File exists`.
   */
  readonly renameReplaces?: boolean
}

export interface FtpDouble {
  /** Always `127.0.0.1`. */
  readonly host: string
  /** The control port. */
  readonly port: number
  /** The one passive data port every transfer uses. */
  readonly dataPort: number
  /** `127.0.0.1:<port>,127.0.0.1:<dataPort>`: the `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` value. */
  readonly allowListEntry: string
  readonly tls: FtpTlsMode
  /** The self-signed server certificate (PEM), to trust as a CA or to pin. */
  readonly certificatePem: string
  /** SHA-256 of the certificate DER, Node's `fingerprint256` form (`AA:BB:…`). */
  readonly certificateFingerprint256: string
  readonly accounts: readonly string[]
  readonly sessions: readonly RecordedSession[]
  operations(account?: string): readonly RecordedOperation[]
  seed(account: string, files: SeedFiles): void
  readFile(account: string, path: string): Buffer | undefined
  readText(account: string, path: string): string | undefined
  list(account: string, path?: string): readonly TreeStat[]
  tree(account: string): FileTree
  failNext(kind: FtpFailureKind, options?: Omit<ArmedFailure<FtpFailureKind>, 'kind'>): void
  /** Close every connection and both listeners; both ports refuse connections afterwards. */
  stop(): Promise<void>
}

const DEFAULT_ACCOUNTS: readonly FileTransferAccount[] = [
  { username: 'transfer', password: 'transfer-double-pw' },
]

const DATA_CONNECTION_TIMEOUT_MS = 10_000

/** `YYYYMMDDHHMMSS` in UTC, as MDTM and MLSD's `modify` fact want it. */
const ftpTime = (date: Date): string => date.toISOString().replace(/[-:T]/g, '').slice(0, 14)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const unixListLine = (stat: TreeStat): string => {
  const d = stat.mtime
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
  const date = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${time}`
  const mode = stat.type === 'directory' ? 'drwxr-xr-x' : '-rw-r--r--'
  return `${mode} 1 owner group ${String(stat.size).padStart(10, ' ')} ${date} ${stat.name}`
}

const mlsdLine = (stat: TreeStat): string =>
  `type=${stat.type === 'directory' ? 'dir' : 'file'};size=${stat.size};modify=${ftpTime(stat.mtime)}; ${stat.name}`

const replyFor = (error: unknown): [number, string] => {
  if (!(error instanceof TreeError)) return [451, 'Local error in processing']
  if (error.code === 'ENOENT') return [550, 'No such file or directory']
  if (error.code === 'EACCES') return [550, 'Permission denied']
  if (error.code === 'EEXIST') return [550, 'File exists']
  if (error.code === 'EFBIG') return [552, 'Exceeded storage allocation']
  return [550, `Requested action not taken (${error.code})`]
}

/** The operation a command performs, for the failure hooks and the recording. */
const OP_OF: Readonly<Record<string, FtpOp>> = {
  PASS: 'login',
  LIST: 'list',
  NLST: 'list',
  MLSD: 'list',
  RETR: 'download',
  STOR: 'upload',
  APPE: 'upload',
  DELE: 'delete',
  RNFR: 'rename',
  MKD: 'mkdir',
  RMD: 'rmdir',
  SIZE: 'size',
  MDTM: 'mdtm',
  CWD: 'cwd',
}

const OPEN_COMMANDS = new Set([
  'USER',
  'PASS',
  'AUTH',
  'FEAT',
  'SYST',
  'QUIT',
  'NOOP',
  'PBSZ',
  'PROT',
  'OPTS',
])

interface ControlSession {
  readonly record: RecordedSession
  socket: Socket
  secure: boolean
  pendingUser: string | undefined
  user: string | undefined
  tree: FileTree | undefined
  cwd: string
  protectData: boolean
  restOffset: number
  renameFrom: string | undefined
  data: Promise<Socket> | undefined
  dataSockets: Set<Socket>
}

/** Start an FTP double on ephemeral loopback ports. */
export const startFtpDouble = async (options?: FtpDoubleOptions): Promise<FtpDouble> => {
  const accounts = options?.accounts ?? DEFAULT_ACCOUNTS
  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const tlsMode: FtpTlsMode = options?.tls ?? 'optional'
  const silent = options?.silent === true
  const renameReplaces = options?.renameReplaces === true
  const trees = buildTrees(accounts, maxFileBytes)
  const passwords = new Map(accounts.map((account) => [account.username, account.password]))
  const failures = new FailureQueue<FtpFailureKind>()
  const sessions: RecordedSession[] = []
  const openSockets = new Set<Socket>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const signer = createTestSigner({ commonName: '127.0.0.1', tlsServerIp: '127.0.0.1' })
  const secureContext: SecureContext = createSecureContext({
    key: signer.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: signer.certificatePem,
  })
  const certificateFingerprint256 = (
    createHash('sha256').update(signer.certificateDer).digest('hex').toUpperCase().match(/../g) ??
    []
  ).join(':')

  /** Sessions waiting for their passive data connection, oldest first. */
  const waitingForData: { session: ControlSession; resolve: (socket: Socket) => void }[] = []

  const track = (socket: Socket): Socket => {
    openSockets.add(socket)
    socket.on('close', () => openSockets.delete(socket))
    socket.on('error', () => undefined)
    return socket
  }

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        resolve()
      }, ms)
      timers.add(timer)
    })

  const upgrade = (socket: Socket): Promise<TLSSocket> =>
    new Promise((resolve) => {
      const secured = track(new TLSSocket(socket, { isServer: true, secureContext })) as TLSSocket
      secured.once('secure', () => resolve(secured))
    })

  const dataListener: NetServer = createServer((raw) => {
    track(raw)
    const waiting = waitingForData.shift()
    if (waiting === undefined) return raw.destroy()
    if (!waiting.session.protectData) return waiting.resolve(raw)
    return void upgrade(raw).then(waiting.resolve)
  })

  const handleControl = (raw: Socket): void => {
    track(raw)
    const record = newSession(sessions.length + 1, false)
    sessions.push(record)
    if (silent) {
      // Accept and never speak: no greeting, every byte read and ignored.
      raw.on('data', () => undefined)
      raw.once('close', () => {
        record.closedAt = new Date()
      })
      return
    }
    const session: ControlSession = {
      record,
      socket: raw,
      secure: false,
      pendingUser: undefined,
      user: undefined,
      tree: undefined,
      cwd: '/',
      protectData: false,
      restOffset: 0,
      renameFrom: undefined,
      data: undefined,
      dataSockets: new Set(),
    }
    const reply = (code: number, text: string): void => {
      if (!session.socket.destroyed) session.socket.write(`${code} ${text}\r\n`)
    }
    const recordOp = (operation: RecordedOperation): void => {
      record.operations.push(operation)
    }

    let pending = ''
    let chain: Promise<void> = Promise.resolve()
    const onData = (chunk: Buffer): void => {
      pending += chunk.toString('utf8')
      let index = pending.indexOf('\n')
      while (index !== -1) {
        const line = pending.slice(0, index).replace(/\r$/, '')
        pending = pending.slice(index + 1)
        chain = chain.then(() => handleLine(line)).catch(() => undefined)
        index = pending.indexOf('\n')
      }
    }
    raw.on('data', onData)
    raw.on('close', () => {
      record.closedAt = new Date()
      for (const socket of session.dataSockets) socket.destroy()
    })

    const resolvePath = (argument: string): string => normalisePath(argument || '.', session.cwd)

    /** The data connection the last PASV/EPSV promised, or a 425. */
    const takeDataSocket = async (): Promise<Socket | undefined> => {
      const data = session.data
      session.data = undefined
      if (data === undefined) {
        reply(425, 'Use PASV or EPSV first')
        return undefined
      }
      const socket = await Promise.race([
        data,
        sleep(DATA_CONNECTION_TIMEOUT_MS).then(() => undefined),
      ])
      if (socket === undefined) reply(425, 'Data connection not opened')
      else session.dataSockets.add(socket)
      return socket
    }

    /** Discard a promised data connection the command will not use. */
    const discardData = (): void => {
      const data = session.data
      session.data = undefined
      void data?.then((socket) => socket.destroy())
    }

    const sendOverData = async (
      op: FtpOp,
      path: string,
      payload: Buffer,
      drop: ArmedFailure<FtpFailureKind> | undefined
    ) => {
      const socket = await takeDataSocket()
      if (socket === undefined) return
      reply(150, 'Opening data connection')
      const dataSecure = socket instanceof TLSSocket
      if (drop !== undefined) {
        const sent = payload.subarray(0, drop.afterBytes ?? 0)
        await new Promise<void>((resolve) =>
          sent.length > 0 ? socket.write(sent, () => resolve()) : resolve()
        )
        socket.destroy()
        recordOp({ op, path, bytes: sent.length, dataSecure, result: 'dropped' })
        reply(426, 'Connection closed; transfer aborted')
        return
      }
      await new Promise<void>((resolve) => {
        socket.once('close', () => resolve())
        socket.end(payload)
      })
      recordOp({
        op,
        path,
        bytes: op === 'list' ? undefined : payload.length,
        dataSecure,
        result: 'ok',
      })
      reply(226, 'Transfer complete')
    }

    const receiveOverData = async (
      path: string,
      initial: Buffer,
      drop: ArmedFailure<FtpFailureKind> | undefined
    ) => {
      const tree = session.tree!
      const socket = await takeDataSocket()
      if (socket === undefined) return
      reply(150, 'Ok to send data')
      const dataSecure = socket instanceof TLSSocket
      const upload = new UploadBuffer(path, maxFileBytes, initial)
      const outcome = await new Promise<'ok' | 'dropped' | TreeError>((resolve) => {
        socket.on('data', (chunk: Buffer) => {
          try {
            upload.append(chunk)
          } catch (error) {
            socket.destroy()
            resolve(error as TreeError)
            return
          }
          if (drop !== undefined && upload.received >= (drop.afterBytes ?? 0)) {
            socket.destroy()
            resolve('dropped')
          }
        })
        socket.once('end', () => resolve('ok'))
        socket.once('close', () => resolve(drop !== undefined ? 'dropped' : 'ok'))
      })
      if (outcome instanceof TreeError) {
        recordOp({ op: 'upload', path, bytes: upload.received, dataSecure, result: outcome.code })
        return reply(...replyFor(outcome))
      }
      try {
        tree.write(path, upload.toBuffer())
      } catch (error) {
        recordOp({
          op: 'upload',
          path,
          bytes: upload.received,
          dataSecure,
          result: (error as TreeError).code,
        })
        return reply(...replyFor(error))
      }
      recordOp({ op: 'upload', path, bytes: upload.received, dataSecure, result: outcome })
      if (outcome === 'dropped') return reply(426, 'Connection closed; transfer aborted')
      return reply(226, 'Transfer complete')
    }

    const handleLine = async (line: string): Promise<void> => {
      const space = line.indexOf(' ')
      const command = (space === -1 ? line : line.slice(0, space)).toUpperCase()
      const argument = space === -1 ? '' : line.slice(space + 1)
      const op = OP_OF[command]

      if (op !== undefined) {
        const stall = failures.take(['stall'], op)
        if (stall !== undefined) {
          recordOp({
            op,
            path: op === 'login' ? undefined : resolvePath(argument),
            result: 'stalled',
          })
          if (stall.stallMs === undefined) return new Promise<void>(() => undefined)
          await sleep(stall.stallMs)
        }
      }

      if (!OPEN_COMMANDS.has(command) && session.user === undefined) {
        return reply(530, 'Not logged in')
      }
      if (op !== undefined && op !== 'login') {
        const failure = failures.take(['permission-denied', 'no-such-file'], op)
        if (failure !== undefined) {
          discardData()
          recordOp({ op, path: resolvePath(argument), result: 'injected' })
          return reply(
            550,
            failure.kind === 'permission-denied' ? 'Permission denied' : 'No such file or directory'
          )
        }
      }
      const tree = session.tree
      try {
        switch (command) {
          case 'USER': {
            if (tlsMode === 'required' && !session.secure) {
              return reply(530, 'TLS required: send AUTH TLS first')
            }
            session.user = undefined
            record.account = undefined
            session.pendingUser = argument
            return reply(331, 'Password required')
          }
          case 'PASS': {
            const username = session.pendingUser
            if (username === undefined) return reply(503, 'Send USER first')
            const expected = passwords.get(username)
            let accepted = expected !== undefined && expected === argument
            if (accepted && failures.take(['login-refused'], 'login') !== undefined)
              accepted = false
            record.authAttempts.push({ username, method: 'password', accepted })
            if (!accepted) return reply(530, 'Login incorrect')
            session.user = username
            session.tree = treeOf(trees, username)
            record.account = username
            record.authMethod = 'password'
            return reply(230, 'Login successful')
          }
          case 'AUTH': {
            if (tlsMode === 'off') return reply(502, 'TLS not available')
            if (!/^(TLS|SSL|TLS-C)$/i.test(argument))
              return reply(504, 'Unsupported security mechanism')
            if (session.secure) return reply(503, 'Already secure')
            raw.off('data', onData)
            reply(234, 'Proceed with negotiation')
            const secured = await upgrade(raw)
            session.socket = secured
            session.secure = true
            record.secure = true
            secured.on('data', onData)
            return
          }
          case 'PBSZ':
            return session.secure ? reply(200, 'PBSZ=0') : reply(503, 'PBSZ requires AUTH TLS')
          case 'PROT': {
            const level = argument.toUpperCase()
            if (level === 'P') {
              if (!session.secure) return reply(503, 'PROT P requires AUTH TLS')
              session.protectData = true
              return reply(200, 'Protection level set to P')
            }
            if (level === 'C') {
              if (tlsMode === 'required') return reply(534, 'Clear data connections refused')
              session.protectData = false
              return reply(200, 'Protection level set to C')
            }
            return reply(504, 'Unsupported protection level')
          }
          case 'FEAT': {
            const features = [
              'EPSV',
              'PASV',
              'MLST type*;size*;modify*;',
              'SIZE',
              'MDTM',
              'REST STREAM',
              'UTF8',
            ]
            if (tlsMode !== 'off') features.push('AUTH TLS', 'PBSZ', 'PROT')
            session.socket.write(
              `211-Features:\r\n${features.map((f) => ` ${f}\r\n`).join('')}211 End\r\n`
            )
            return
          }
          case 'SYST':
            return reply(215, 'UNIX Type: L8')
          case 'OPTS':
          case 'TYPE':
          case 'NOOP':
            return reply(200, 'OK')
          case 'QUIT':
            reply(221, 'Goodbye')
            session.socket.end()
            return
          case 'PWD':
            return reply(257, `"${session.cwd}" is the current directory`)
          case 'CWD':
          case 'CDUP': {
            const target = resolvePath(command === 'CDUP' ? '..' : argument)
            if (tree!.stat(target).type !== 'directory') throw new TreeError('ENOTDIR', target)
            session.cwd = target
            recordOp({ op: 'cwd', path: target, result: 'ok' })
            return reply(250, 'Directory changed')
          }
          case 'PASV':
          case 'EPSV': {
            if (tlsMode === 'required' && !session.protectData) {
              return reply(534, 'Clear data connections refused: send PROT P')
            }
            discardData()
            session.data = new Promise<Socket>((resolve) =>
              waitingForData.push({ session, resolve })
            )
            const port = (dataListener.address() as AddressInfo).port
            if (command === 'EPSV')
              return reply(229, `Entering Extended Passive Mode (|||${port}|)`)
            return reply(227, `Entering Passive Mode (127,0,0,1,${port >> 8},${port & 255})`)
          }
          case 'LIST':
          case 'NLST':
          case 'MLSD': {
            const path = resolvePath(
              argument
                .split(' ')
                .filter((part) => !part.startsWith('-'))
                .join(' ')
            )
            const stat = tree!.stat(path)
            const entries = stat.type === 'directory' ? tree!.list(path) : [stat]
            const render =
              command === 'MLSD'
                ? mlsdLine
                : command === 'NLST'
                  ? (s: TreeStat) => s.name
                  : unixListLine
            const body = Buffer.from(entries.map((entry) => `${render(entry)}\r\n`).join(''))
            const drop = failures.take(['drop-data-connection'], 'list')
            return sendOverData('list', path, body, drop)
          }
          case 'REST': {
            session.restOffset = Number.parseInt(argument, 10) || 0
            return reply(350, `Restarting at ${session.restOffset}`)
          }
          case 'RETR': {
            const path = resolvePath(argument)
            const offset = session.restOffset
            session.restOffset = 0
            const data = tree!.read(path).subarray(offset)
            const drop = failures.take(['drop-data-connection'], 'download')
            return sendOverData('download', path, data, drop)
          }
          case 'STOR':
          case 'APPE': {
            const path = resolvePath(argument)
            if (tree!.readOnly) throw new TreeError('EACCES', path)
            const initial =
              command === 'APPE' && tree!.exists(path) ? tree!.read(path) : Buffer.alloc(0)
            tree!.write(path, initial)
            const drop = failures.take(['drop-data-connection'], 'upload')
            return receiveOverData(path, initial, drop)
          }
          case 'DELE': {
            const path = resolvePath(argument)
            tree!.remove(path)
            recordOp({ op: 'delete', path, result: 'ok' })
            return reply(250, 'Deleted')
          }
          case 'RNFR': {
            const path = resolvePath(argument)
            tree!.stat(path)
            session.renameFrom = path
            return reply(350, 'Ready for RNTO')
          }
          case 'RNTO': {
            const from = session.renameFrom
            session.renameFrom = undefined
            if (from === undefined) return reply(503, 'Send RNFR first')
            const targetPath = resolvePath(argument)
            try {
              tree!.rename(from, targetPath, { replace: renameReplaces })
            } catch (error) {
              recordOp({ op: 'rename', path: from, targetPath, result: (error as TreeError).code })
              throw error
            }
            recordOp({ op: 'rename', path: from, targetPath, result: 'ok' })
            return reply(250, 'Renamed')
          }
          case 'MKD': {
            const path = resolvePath(argument)
            tree!.mkdir(path)
            recordOp({ op: 'mkdir', path, result: 'ok' })
            return reply(257, `"${path}" created`)
          }
          case 'RMD': {
            const path = resolvePath(argument)
            tree!.rmdir(path)
            recordOp({ op: 'rmdir', path, result: 'ok' })
            return reply(250, 'Removed')
          }
          case 'SIZE': {
            const path = resolvePath(argument)
            const stat = tree!.stat(path)
            if (stat.type !== 'file') throw new TreeError('EISDIR', path)
            recordOp({ op: 'size', path, result: 'ok' })
            return reply(213, String(stat.size))
          }
          case 'MDTM': {
            const path = resolvePath(argument)
            const stat = tree!.stat(path)
            recordOp({ op: 'mdtm', path, result: 'ok' })
            return reply(213, ftpTime(stat.mtime))
          }
          default:
            return reply(502, 'Command not implemented')
        }
      } catch (error) {
        if (op !== undefined && op !== 'rename') {
          recordOp({
            op,
            path: resolvePath(argument),
            result: error instanceof TreeError ? error.code : 'failure',
          })
        }
        discardData()
        return reply(...replyFor(error))
      }
    }

    reply(220, 'Sovrium FTP double ready')
  }

  const controlListener: NetServer = createServer(handleControl)
  const listen = (server: NetServer): Promise<number> =>
    new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
    })
  const [port, dataPort] = await Promise.all([listen(controlListener), listen(dataListener)])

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
    dataPort,
    allowListEntry: `127.0.0.1:${port},127.0.0.1:${dataPort}`,
    tls: tlsMode,
    certificatePem: signer.certificatePem,
    certificateFingerprint256,
    accounts: accounts.map((account) => account.username),
    sessions,
    operations,
    seed: (account, files) => treeOf(trees, account).seed(files),
    readFile,
    readText: (account, path) => readFile(account, path)?.toString('utf8'),
    list: (account, path = '/') => treeOf(trees, account).list(path),
    tree: (account) => treeOf(trees, account),
    failNext: (kind, failureOptions) => failures.arm({ ...failureOptions, kind }),
    async stop() {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const socket of openSockets) socket.destroy()
      await Promise.all(
        [controlListener, dataListener].map(
          (server) => new Promise<void>((resolve) => server.close(() => resolve()))
        )
      )
    },
  }
}
