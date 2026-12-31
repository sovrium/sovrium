/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { connect as netConnect } from 'node:net'
import { PassThrough, Readable, Writable } from 'node:stream'
import { TLSSocket } from 'node:tls'
import { Client, type AccessOptions } from 'basic-ftp'
import { afterEach, describe, expect, test } from 'bun:test'
import { startFtpDouble, type FtpDouble, type FtpDoubleOptions } from './ftp-double'

const started: FtpDouble[] = []
const clients: Client[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.close()
  for (const double of started.splice(0)) await double.stop()
})

const start = async (options?: FtpDoubleOptions): Promise<FtpDouble> => {
  const double = await startFtpDouble(options)
  started.push(double)
  return double
}

const login = async (double: FtpDouble, access?: Partial<AccessOptions>): Promise<Client> => {
  const client = new Client(5000)
  clients.push(client)
  await client.access({
    host: double.host,
    port: double.port,
    user: 'transfer',
    password: 'transfer-double-pw',
    ...access,
  })
  return client
}

const tlsAccess = (double: FtpDouble): Partial<AccessOptions> => ({
  secure: true,
  secureOptions: { ca: double.certificatePem },
})

const upload = (client: Client, path: string, data: string | Buffer) =>
  client.uploadFrom(Readable.from([Buffer.from(data)]), path)

const download = async (client: Client, path: string): Promise<string> => {
  const chunks: Buffer[] = []
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk)
      done()
    },
  })
  await client.downloadTo(sink, path)
  return Buffer.concat(chunks).toString('utf8')
}

const refused = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = netConnect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      resolve(false)
    })
    socket.once('error', () => resolve(true))
  })

describe('FTP double', () => {
  test('logs in, lists (MLSD), downloads, uploads, renames, deletes, makes and removes directories', async () => {
    const double = await start({
      accounts: [
        {
          username: 'transfer',
          password: 'transfer-double-pw',
          files: { '/in/a.csv': 'x,y\n1,2\n' },
        },
      ],
    })
    const client = await login(double)

    const listing = await client.list('/in')
    expect(listing.map((entry) => [entry.name, entry.size, entry.isFile])).toEqual([
      ['a.csv', 8, true],
    ])
    expect(listing[0]!.modifiedAt).toBeInstanceOf(Date)
    expect(await client.size('/in/a.csv')).toBe(8)
    expect((await client.lastMod('/in/a.csv')).getTime()).toBeGreaterThan(0)
    expect(await download(client, '/in/a.csv')).toBe('x,y\n1,2\n')

    await client.send('MKD /out')
    await upload(client, '/out/report.csv', 'first')
    await upload(client, '/out/report.csv', 'second, longer')
    expect(double.readText('transfer', '/out/report.csv')).toBe('second, longer')
    await client.rename('/out/report.csv', '/out/final.csv')
    await client.remove('/in/a.csv')
    await client.send('RMD /in')
    expect(double.list('transfer').map((s) => s.name)).toEqual(['out'])
    expect(double.list('transfer', '/out').map((s) => s.name)).toEqual(['final.csv'])
    await expect(download(client, '/in/a.csv')).rejects.toThrow(/550/)

    const ops = double.operations('transfer').map((o) => [o.op, o.path, o.bytes, o.result])
    expect(ops).toContainEqual(['download', '/in/a.csv', 8, 'ok'])
    expect(ops).toContainEqual(['upload', '/out/report.csv', 14, 'ok'])
    expect(double.operations().find((o) => o.op === 'rename')).toMatchObject({
      path: '/out/report.csv',
      targetPath: '/out/final.csv',
    })
    expect(double.sessions[0]).toMatchObject({
      account: 'transfer',
      authMethod: 'password',
      secure: false,
    })
  })

  test('falls back to a LIST listing and to PASV', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files: { '/d/f': '12' } }],
    })
    const client = await login(double)
    client.availableListCommands = ['LIST']
    expect((await client.list('/d')).map((entry) => [entry.name, entry.size])).toEqual([['f', 2]])
    await client.send('TYPE I')
    const pasv = await client.send('PASV')
    expect(pasv.message).toMatch(/^227 Entering Passive Mode \(127,0,0,1,\d+,\d+\)/)
  })

  test('moves a large file intact', async () => {
    const double = await start()
    const client = await login(double)
    const payload = Buffer.alloc(3_000_000, 5)
    payload.write('end', payload.length - 3)
    await upload(client, '/big.bin', payload)
    expect(double.readFile('transfer', '/big.bin')!.equals(payload)).toBe(true)
    const sink = new PassThrough()
    const chunks: Buffer[] = []
    sink.on('data', (chunk: Buffer) => chunks.push(chunk))
    await client.downloadTo(sink, '/big.bin')
    expect(Buffer.concat(chunks).equals(payload)).toBe(true)
  })

  test('refuses a file over the size cap with 552', async () => {
    const double = await start({ maxFileBytes: 1024 })
    const client = await login(double)
    await expect(upload(client, '/big.bin', Buffer.alloc(4096))).rejects.toThrow()
    expect(double.readFile('transfer', '/big.bin')?.length ?? 0).toBeLessThanOrEqual(1024)
  })

  test('explicit FTPS: AUTH TLS, PBSZ, PROT P, recorded as secure', async () => {
    const double = await start({ tls: 'required' })
    const client = await login(double, tlsAccess(double))
    await upload(client, '/secret.txt', 'sealed')
    expect(await download(client, '/secret.txt')).toBe('sealed')
    expect(double.sessions[0]!.secure).toBe(true)
    expect(double.operations().map((o) => o.dataSecure)).toEqual([true, true])
    const control = client.ftp.socket
    expect(control).toBeInstanceOf(TLSSocket)
    expect((control as TLSSocket).getPeerCertificate().fingerprint256).toBe(
      double.certificateFingerprint256
    )
  })

  test('tls required refuses clear text; tls off refuses AUTH TLS', async () => {
    const strict = await start({ tls: 'required' })
    await expect(login(strict)).rejects.toThrow(/530/)
    const plain = await start({ tls: 'off' })
    await expect(login(plain, tlsAccess(plain))).rejects.toThrow(/502/)
  })

  test('a client that does not trust the certificate refuses it', async () => {
    const double = await start()
    await expect(login(double, { secure: true })).rejects.toThrow()
  })

  test('failure hooks: login-refused, permission-denied, no-such-file', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files: { '/a': '1' } }],
    })
    double.failNext('login-refused')
    await expect(login(double)).rejects.toThrow(/530/)
    const client = await login(double)
    double.failNext('permission-denied', { op: 'upload' })
    await expect(upload(client, '/b', '2')).rejects.toThrow(/550 Permission denied/)
    double.failNext('no-such-file')
    await expect(client.size('/a')).rejects.toThrow(/550 No such file/)
    await upload(client, '/b', '2')
    expect(double.readText('transfer', '/b')).toBe('2')
    expect(double.sessions[0]!.authAttempts).toEqual([
      { username: 'transfer', method: 'password', accepted: false },
    ])
  })

  test('read-only account answers 550 Permission denied on upload', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', readOnly: true }],
    })
    const client = await login(double)
    await expect(upload(client, '/b', '2')).rejects.toThrow(/550 Permission denied/)
  })

  test('drop-data-connection aborts a download and an upload with 426', async () => {
    const double = await start({
      accounts: [
        {
          username: 'transfer',
          password: 'transfer-double-pw',
          files: { '/a': Buffer.alloc(100_000, 1) },
        },
      ],
    })
    const client = await login(double)
    double.failNext('drop-data-connection', { op: 'download', afterBytes: 1000 })
    await expect(download(client, '/a')).rejects.toThrow()
    const again = await login(double)
    double.failNext('drop-data-connection', { op: 'upload', afterBytes: 1 })
    await expect(upload(again, '/b', Buffer.alloc(500_000, 2))).rejects.toThrow()
    const dropped = double.operations().filter((o) => o.result === 'dropped')
    expect(dropped.map((o) => [o.op, o.path])).toEqual([
      ['download', '/a'],
      ['upload', '/b'],
    ])
    expect(dropped[0]!.bytes).toBe(1000)
  })

  test('stall delays or withholds the answer', async () => {
    const double = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files: { '/a': 'late' } }],
    })
    const client = await login(double)
    double.failNext('stall', { op: 'download', stallMs: 300 })
    const startedAt = Date.now()
    expect(await download(client, '/a')).toBe('late')
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250)

    double.failNext('stall', { op: 'size' })
    const outcome = await Promise.race([
      client.size('/a').then(
        () => 'answered',
        () => 'failed'
      ),
      Bun.sleep(300).then(() => 'stalled'),
    ])
    expect(outcome).toBe('stalled')
    expect(
      double
        .operations()
        .filter((o) => o.result === 'stalled')
        .map((o) => o.op)
    ).toEqual(['download', 'size'])
  })

  test('silent accepts the connection and never greets, recording that it arrived', async () => {
    const double = await start({ silent: true })
    const heard: Buffer[] = []
    const socket = netConnect(double.port, '127.0.0.1')
    socket.on('data', (chunk: Buffer) => heard.push(chunk))
    socket.on('error', () => undefined)
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()))
    socket.write('USER transfer\r\n')
    await Bun.sleep(300)
    expect(heard).toEqual([])
    expect(double.sessions).toHaveLength(1)
    expect(double.sessions[0]!.account).toBeUndefined()

    const client = new Client(400)
    clients.push(client)
    const outcome = await client
      .access({ host: double.host, port: double.port, user: 'transfer', password: 'x' })
      .then(
        () => 'answered',
        () => 'timed out'
      )
    expect(outcome).toBe('timed out')
    expect(double.sessions).toHaveLength(2)
    socket.destroy()
    await double.stop()
    started.splice(started.indexOf(double), 1)
    expect(await refused(double.port)).toBe(true)
  })

  test('a rename onto an existing file is refused by default and replaces with renameReplaces', async () => {
    const files = { '/out/new.csv': 'new', '/out/old.csv': 'old' }
    const strict = await start({
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files }],
    })
    const strictClient = await login(strict)
    await expect(strictClient.rename('/out/new.csv', '/out/old.csv')).rejects.toThrow(/550/)
    expect(strict.readText('transfer', '/out/old.csv')).toBe('old')
    expect(strict.readText('transfer', '/out/new.csv')).toBe('new')

    const replacing = await start({
      renameReplaces: true,
      accounts: [{ username: 'transfer', password: 'transfer-double-pw', files }],
    })
    const client = await login(replacing)
    await client.rename('/out/new.csv', '/out/old.csv')
    expect(replacing.readText('transfer', '/out/old.csv')).toBe('new')
    expect(replacing.readText('transfer', '/out/new.csv')).toBeUndefined()
    expect(replacing.operations().find((o) => o.op === 'rename')).toMatchObject({
      path: '/out/new.csv',
      targetPath: '/out/old.csv',
      result: 'ok',
    })
    // A directory target is still refused: rename(2) will not put a file over a directory.
    await client.ensureDir('/out/dir')
    await client.cd('/')
    await expect(client.rename('/out/old.csv', '/out/dir')).rejects.toThrow(/550/)
  })

  test('parallel instances get distinct ports, and stop() frees both', async () => {
    const [one, two] = await Promise.all([start(), start()])
    expect(new Set([one!.port, one!.dataPort, two!.port, two!.dataPort]).size).toBe(4)
    expect(one!.allowListEntry).toBe(`127.0.0.1:${one!.port},127.0.0.1:${one!.dataPort}`)
    const client = await login(one!)
    await upload(client, '/x', 'y')
    await one!.stop()
    started.splice(started.indexOf(one!), 1)
    expect(await refused(one!.port)).toBe(true)
    expect(await refused(one!.dataPort)).toBe(true)
    await login(two!)
  })
})
