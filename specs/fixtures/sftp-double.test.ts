/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { connect as netConnect } from 'node:net'
import { afterEach, describe, expect, test } from 'bun:test'
import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { startSftpDouble, type SftpDouble, type SftpDoubleOptions } from './sftp-double'

const started: SftpDouble[] = []
const clients: Client[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.end()
  for (const double of started.splice(0)) await double.stop()
})

const start = async (options?: SftpDoubleOptions): Promise<SftpDouble> => {
  const double = await startSftpDouble(options)
  started.push(double)
  return double
}

interface Connected {
  readonly client: Client
  readonly sftp: SFTPWrapper
  readonly hostKeySeen: string
}

/** Connect with ssh2's own client, recording the host key it was shown. */
const connect = (double: SftpDouble, auth: Partial<ConnectConfig>): Promise<Connected> =>
  new Promise((resolve, reject) => {
    const client = new Client()
    clients.push(client)
    let hostKeySeen = ''
    client
      .on('ready', () => {
        client.sftp((error, sftp) =>
          error ? reject(error) : resolve({ client, sftp, hostKeySeen })
        )
      })
      .on('error', reject)
      .connect({
        host: double.host,
        port: double.port,
        username: 'transfer',
        readyTimeout: 5000,
        hostVerifier: (key: Buffer) => {
          hostKeySeen = `SHA256:${new Bun.CryptoHasher('sha256').update(key).digest('base64').replace(/=+$/, '')}`
          return true
        },
        ...auth,
      })
  })

const withPassword = (double: SftpDouble) => connect(double, { password: 'transfer-double-pw' })

const call = <T>(
  run: (done: (error: Error | null | undefined, value?: T) => void) => void
): Promise<T> =>
  new Promise((resolve, reject) =>
    run((error, value) => (error ? reject(error) : resolve(value as T)))
  )

const put = (sftp: SFTPWrapper, path: string, data: Buffer, flags = 'w') =>
  call<void>((done) => sftp.writeFile(path, data, { flag: flags }, (error) => done(error)))

const get = (sftp: SFTPWrapper, path: string) => call<Buffer>((done) => sftp.readFile(path, done))

const closed = (client: Client): Promise<void> =>
  new Promise((resolve) => client.once('close', () => resolve()))

const refused = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = netConnect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      resolve(false)
    })
    socket.once('error', () => resolve(true))
  })

describe('SFTP double', () => {
  test('authenticates by password and by the generated client key, recording both', async () => {
    const double = await start()
    expect(double.hostKeyFingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    const byPassword = await withPassword(double)
    expect(byPassword.hostKeySeen).toBe(double.hostKeyFingerprint)
    byPassword.client.end()
    await connect(double, { privateKey: double.clientKey.privateKey })
    expect(double.sessions.map((s) => [s.account, s.authMethod])).toEqual([
      ['transfer', 'password'],
      ['transfer', 'publickey'],
    ])
  })

  test('refuses a wrong password and an unknown key', async () => {
    const double = await start({ accounts: [{ username: 'transfer', password: 'right' }] })
    await expect(connect(double, { password: 'wrong' })).rejects.toThrow()
    await expect(connect(double, { privateKey: double.clientKey.privateKey })).rejects.toThrow()
    expect(double.sessions.flatMap((s) => s.authAttempts).every((a) => !a.accepted)).toBe(true)
  })

  test('lists, stats, downloads, uploads, renames, deletes and makes directories', async () => {
    const double = await start({
      accounts: [
        {
          username: 'transfer',
          password: 'transfer-double-pw',
          files: { '/in/a.csv': 'x,y\n1,2\n' },
        },
      ],
    })
    const { sftp } = await withPassword(double)

    const listing = await call<{ filename: string; attrs: { size: number; mtime: number } }[]>(
      (done) => sftp.readdir('/in', done)
    )
    expect(listing.map((entry) => [entry.filename, entry.attrs.size])).toEqual([['a.csv', 8]])
    expect(listing[0]!.attrs.mtime).toBeGreaterThan(0)

    const stats = await call<{ size: number; isFile(): boolean }>((done) =>
      sftp.stat('/in/a.csv', done)
    )
    expect(stats.size).toBe(8)
    expect(stats.isFile()).toBe(true)

    expect((await get(sftp, '/in/a.csv')).toString()).toBe('x,y\n1,2\n')

    await call<void>((done) => sftp.mkdir('/out', (error) => done(error)))
    await put(sftp, '/out/report.csv', Buffer.from('first'))
    await put(sftp, '/out/report.csv', Buffer.from('second, longer'))
    expect(double.readText('transfer', '/out/report.csv')).toBe('second, longer')
    await expect(put(sftp, '/out/report.csv', Buffer.from('x'), 'wx')).rejects.toThrow()

    await call<void>((done) =>
      sftp.rename('/out/report.csv', '/out/final.csv', (error) => done(error))
    )
    await call<void>((done) => sftp.unlink('/in/a.csv', (error) => done(error)))
    expect(double.list('transfer', '/out').map((s) => s.name)).toEqual(['final.csv'])
    expect(double.readFile('transfer', '/in/a.csv')).toBeUndefined()
    await expect(get(sftp, '/in/a.csv')).rejects.toThrow(/No such file/)

    const ops = double.operations('transfer').map((o) => [o.op, o.path, o.bytes, o.result])
    expect(ops).toContainEqual(['download', '/in/a.csv', 8, 'ok'])
    expect(ops).toContainEqual(['upload', '/out/report.csv', 14, 'ok'])
    expect(double.operations().find((o) => o.op === 'rename')).toMatchObject({
      path: '/out/report.csv',
      targetPath: '/out/final.csv',
      result: 'ok',
    })
  })

  test('moves a file larger than one SFTP packet intact', async () => {
    const double = await start()
    const { sftp } = await withPassword(double)
    const payload = Buffer.alloc(300_000, 7)
    payload.write('end', payload.length - 3)
    await put(sftp, '/big.bin', payload)
    expect(double.readFile('transfer', '/big.bin')!.equals(payload)).toBe(true)
    expect((await get(sftp, '/big.bin')).equals(payload)).toBe(true)
  })

  test('refuses a file over the size cap', async () => {
    const double = await start({ maxFileBytes: 1024 })
    const { sftp } = await withPassword(double)
    await expect(put(sftp, '/big.bin', Buffer.alloc(2048))).rejects.toThrow()
    await put(sftp, '/small.bin', Buffer.alloc(512))
  })

  test('a read-only account refuses writes with permission denied', async () => {
    const double = await start({
      accounts: [
        {
          username: 'transfer',
          password: 'transfer-double-pw',
          readOnly: true,
          files: { '/a': '1' },
        },
      ],
    })
    const { sftp } = await withPassword(double)
    await expect(put(sftp, '/b', Buffer.from('2'))).rejects.toThrow(/Permission denied/)
    expect((await get(sftp, '/a')).toString()).toBe('1')
  })

  test('failure hooks: auth-refused, permission-denied, no-such-file', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files: { '/a': '1' } }],
    })
    double.failNext('auth-refused')
    await expect(withPassword(double)).rejects.toThrow()
    const { sftp } = await withPassword(double)
    double.failNext('permission-denied', { op: 'upload' })
    await expect(put(sftp, '/b', Buffer.from('2'))).rejects.toThrow(/Permission denied/)
    double.failNext('no-such-file')
    await expect(call((done) => sftp.stat('/a', done))).rejects.toThrow(/No such file/)
    await put(sftp, '/b', Buffer.from('2'))
    expect(
      double
        .operations()
        .filter((o) => o.result === 'injected')
        .map((o) => o.op)
    ).toEqual(['upload', 'stat'])
  })

  test('drop-mid-transfer cuts the connection during a download and an upload', async () => {
    const double = await start({
      accounts: [
        {
          username: 'transfer',
          password: 'transfer-double-pw',
          files: { '/a': Buffer.alloc(200_000, 1) },
        },
      ],
    })
    // ssh2's client never calls back a transfer whose connection died: the
    // drop is observed as the connection closing, which is what an engine
    // must treat as the failure.
    double.failNext('drop-mid-transfer', { op: 'download', afterBytes: 1 })
    const first = await withPassword(double)
    const firstClosed = closed(first.client)
    first.sftp.readFile('/a', () => undefined)
    await firstClosed

    double.failNext('drop-mid-transfer', { op: 'upload', afterBytes: 1 })
    const second = await withPassword(double)
    const secondClosed = closed(second.client)
    second.sftp.writeFile('/b', Buffer.alloc(100_000, 2), () => undefined)
    await secondClosed

    const dropped = double.operations().filter((o) => o.result === 'dropped')
    expect(dropped.map((o) => o.op)).toEqual(['download', 'upload'])
    expect(dropped[0]!.bytes).toBeGreaterThan(0)
    expect(dropped[0]!.bytes).toBeLessThan(200_000)
    await Bun.sleep(50)
    expect(double.sessions.every((s) => s.closedAt !== undefined)).toBe(true)
  })

  test('stall holds a download until released by its delay', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files: { '/a': 'late' } }],
    })
    const { sftp } = await withPassword(double)
    double.failNext('stall', { op: 'download', stallMs: 300 })
    const startedAt = Date.now()
    expect((await get(sftp, '/a')).toString()).toBe('late')
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250)

    double.failNext('stall', { op: 'stat' })
    const outcome = await Promise.race([
      call((done) => sftp.stat('/a', done)).then(() => 'answered'),
      Bun.sleep(300).then(() => 'stalled'),
    ])
    expect(outcome).toBe('stalled')
  })

  test('wrong-host-key serves the next connection with another key', async () => {
    const double = await start()
    double.failNext('wrong-host-key')
    const imposter = await withPassword(double)
    expect(imposter.hostKeySeen).not.toBe(double.hostKeyFingerprint)
    const genuine = await withPassword(double)
    expect(genuine.hostKeySeen).toBe(double.hostKeyFingerprint)
  })

  test('silent accepts TCP and never sends a banner, recording that a connection arrived', async () => {
    const double = await start({ silent: true })
    const heard: Buffer[] = []
    const socket = netConnect(double.port, '127.0.0.1')
    socket.on('data', (chunk: Buffer) => heard.push(chunk))
    socket.on('error', () => undefined)
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()))
    socket.write('SSH-2.0-probe\r\n')
    await Bun.sleep(300)
    expect(heard).toEqual([])
    expect(double.sessions).toHaveLength(1)
    expect(double.sessions[0]!.account).toBeUndefined()

    const outcome = await connect(double, {
      password: 'transfer-double-pw',
      readyTimeout: 400,
    }).then(
      () => 'answered',
      (error: Error) => error.message
    )
    expect(outcome).toMatch(/timed out/i)
    socket.destroy()
    await double.stop()
    started.splice(started.indexOf(double), 1)
    expect(await refused(double.port)).toBe(true)
  })

  test('a rename onto an existing file is refused by default and replaces with renameReplaces', async () => {
    const accounts = [
      {
        username: 'transfer',
        password: 'transfer-double-pw',
        files: { '/out/new.csv': 'new', '/out/old.csv': 'old' },
      },
    ]
    const strict = await start({ accounts })
    const { sftp: strictSftp } = await withPassword(strict)
    await expect(
      call<void>((done) => strictSftp.rename('/out/new.csv', '/out/old.csv', (e) => done(e)))
    ).rejects.toThrow()
    expect(strict.readText('transfer', '/out/old.csv')).toBe('old')
    expect(strict.readText('transfer', '/out/new.csv')).toBe('new')

    const replacing = await start({ accounts, renameReplaces: true })
    const { sftp } = await withPassword(replacing)
    await call<void>((done) => sftp.rename('/out/new.csv', '/out/old.csv', (e) => done(e)))
    expect(replacing.readText('transfer', '/out/old.csv')).toBe('new')
    expect(replacing.readText('transfer', '/out/new.csv')).toBeUndefined()
    expect(replacing.operations().find((o) => o.op === 'rename')).toMatchObject({
      path: '/out/new.csv',
      targetPath: '/out/old.csv',
      result: 'ok',
    })
    await call<void>((done) => sftp.mkdir('/out/dir', (e) => done(e)))
    await expect(
      call<void>((done) => sftp.rename('/out/old.csv', '/out/dir', (e) => done(e)))
    ).rejects.toThrow()
  })

  test('parallel instances get distinct ports and keys, and stop() frees the port', async () => {
    const [one, two] = await Promise.all([start(), start()])
    expect(one!.port).not.toBe(two!.port)
    expect(one!.hostKeyFingerprint).not.toBe(two!.hostKeyFingerprint)
    await withPassword(one!)
    await one!.stop()
    started.splice(started.indexOf(one!), 1)
    expect(await refused(one!.port)).toBe(true)
  })
})
