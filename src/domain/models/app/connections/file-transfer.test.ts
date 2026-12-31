/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionsSchema } from './connection'
import { FtpPropsSchema, SftpPropsSchema } from './file-transfer'

const FINGERPRINT = 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk'

const sftp = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(SftpPropsSchema)({
    host: 'sftp.carrier.example',
    username: 'acme-orders',
    hostKeyFingerprint: FINGERPRINT,
    ...props,
  })

const ftp = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(FtpPropsSchema)({
    host: 'ftp.cabinet-morel.example',
    username: 'acme',
    password: '$env.ACCOUNTANT_FTP_PASSWORD',
    ...props,
  })

describe('SftpPropsSchema', () => {
  test('accepts a password, a private key, or both, from the environment', () => {
    expect(sftp({ password: '$env.SFTP_PASSWORD' })._tag).toBe('Success')
    expect(sftp({ privateKey: '$env.SFTP_KEY', passphrase: '$env.SFTP_PASSPHRASE' })._tag).toBe(
      'Success'
    )
    expect(sftp({ password: '$env.P', privateKey: '$env.K', port: 2222 })._tag).toBe('Success')
  })

  test('refuses a literal credential', () => {
    expect(sftp({ password: 'hunter2' })._tag).toBe('Failure')
    expect(sftp({ privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----' })._tag).toBe('Failure')
  })

  test('refuses a connection with no way to sign in, or a passphrase without its key', () => {
    expect(sftp({})._tag).toBe('Failure')
    expect(sftp({ password: '$env.P', passphrase: '$env.PP' })._tag).toBe('Failure')
  })

  test('requires a host key fingerprint, in SHA256 form or from the environment', () => {
    expect(
      Schema.decodeUnknownResult(SftpPropsSchema)({
        host: 'sftp.carrier.example',
        username: 'acme',
        password: '$env.P',
      })._tag
    ).toBe('Failure')
    expect(sftp({ password: '$env.P', hostKeyFingerprint: 'MD5:aa:bb' })._tag).toBe('Failure')
    expect(sftp({ password: '$env.P', hostKeyFingerprint: '$env.SFTP_HOST_KEY' })._tag).toBe(
      'Success'
    )
  })

  test('refuses a relative base directory and a port out of range', () => {
    expect(sftp({ password: '$env.P', baseDirectory: 'inbox' })._tag).toBe('Failure')
    expect(sftp({ password: '$env.P', port: 70_000 })._tag).toBe('Failure')
  })
})

describe('FtpPropsSchema', () => {
  test('accepts TLS by default and a CA from the environment', () => {
    expect(ftp({})._tag).toBe('Success')
    expect(ftp({ ca: '$env.ACCOUNTANT_FTP_CA', tls: 'required' })._tag).toBe('Success')
  })

  test('accepts clear text only for a host written as this machine', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      expect(ftp({ host, tls: 'off' })._tag).toBe('Success')
    }
    expect(ftp({ tls: 'off' })._tag).toBe('Failure')
    expect(ftp({ host: '$env.FTP_HOST', tls: 'off' })._tag).toBe('Failure')
  })

  test('refuses a literal password', () => {
    expect(ftp({ password: 'secret' })._tag).toBe('Failure')
  })
})

describe('file-server connections in ConnectionsSchema', () => {
  test('decode as sftp and ftp connections', () => {
    const decoded = Schema.decodeResult(ConnectionsSchema)([
      {
        name: 'carrier-sftp',
        type: 'sftp',
        props: {
          host: 'sftp.carrier.example',
          username: 'acme',
          privateKey: '$env.K',
          hostKeyFingerprint: FINGERPRINT,
        },
      },
      {
        name: 'accountant-ftps',
        type: 'ftp',
        props: { host: 'ftp.example.org', username: 'acme', password: '$env.P' },
      },
    ])
    expect(decoded._tag).toBe('Success')
  })

  test('refuse an HTTP-only key on a file-server connection', () => {
    const decoded = Schema.decodeResult(ConnectionsSchema)([
      {
        name: 'carrier-sftp',
        type: 'sftp',
        baseUrl: 'https://carrier.example',
        props: {
          host: 'sftp.carrier.example',
          username: 'acme',
          password: '$env.P',
          hostKeyFingerprint: FINGERPRINT,
        },
      },
    ])
    expect(decoded._tag).toBe('Failure')
  })
})
