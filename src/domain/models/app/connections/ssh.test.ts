/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionsSchema } from './connection'
import { SshPropsSchema } from './ssh'

const FINGERPRINT = 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk'

const ssh = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(SshPropsSchema)({
    host: 'build.atelier.example',
    username: 'deploy',
    hostKeyFingerprint: FINGERPRINT,
    ...props,
  })

describe('SshPropsSchema', () => {
  test('accepts a password, a private key, or both, from the environment', () => {
    expect(ssh({ password: '$env.BUILD_HOST_PASSWORD' })._tag).toBe('Success')
    expect(ssh({ privateKey: '$env.BUILD_HOST_KEY', passphrase: '$env.BUILD_HOST_PP' })._tag).toBe(
      'Success'
    )
    expect(ssh({ privateKey: '$env.BUILD_HOST_KEY', port: 2222 })._tag).toBe('Success')
  })

  test('refuses a literal credential, naming the rule', () => {
    const literal = ssh({ password: 'Carrier-9f3Kq2Lw' })
    expect(literal._tag).toBe('Failure')
    expect(String(literal)).toContain('an ssh credential must be an $env. reference')
    expect(ssh({ privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----' })._tag).toBe('Failure')
  })

  test('refuses a connection with no way to sign in, or a passphrase without its key', () => {
    expect(ssh({})._tag).toBe('Failure')
    expect(ssh({ password: '$env.P', passphrase: '$env.PP' })._tag).toBe('Failure')
  })

  test('requires the host key fingerprint: there is no trust-on-first-use', () => {
    expect(
      Schema.decodeUnknownResult(SshPropsSchema)({
        host: 'build.atelier.example',
        username: 'deploy',
        password: '$env.P',
      })._tag
    ).toBe('Failure')
    expect(ssh({ password: '$env.P', hostKeyFingerprint: 'md5:aa:bb' })._tag).toBe('Failure')
  })
})

const connection = (extra: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(ConnectionsSchema)([
    {
      name: 'build-host',
      type: 'ssh',
      props: {
        host: 'build.atelier.example',
        username: 'deploy',
        privateKey: '$env.BUILD_HOST_KEY',
        hostKeyFingerprint: FINGERPRINT,
      },
      ...extra,
    },
  ])

describe('an ssh connection in app.connections', () => {
  test('decodes', () => {
    expect(connection({})._tag).toBe('Success')
  })

  test('refuses a key only HTTP API connections read', () => {
    expect(connection({ baseUrl: 'https://build.atelier.example' })._tag).toBe('Failure')
  })
})
