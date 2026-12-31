/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  isStrictPortBoot,
  parseSovriumBindHost,
  parseSovriumIdleExitSeconds,
  parseSovriumListenUnix,
  parseSovriumLogFormat,
  parseSovriumRequestIdleTimeoutSeconds,
  parseSovriumStrictPort,
  resolveBindHost,
  resolveIdleExitSeconds,
  resolveListenUnix,
  resolveRequestIdleTimeoutSeconds,
  resolveSovriumLogFormat,
  retiredHostnameNotice,
  ServerLifecycleEnvSchema,
} from './server-lifecycle'

describe('ServerLifecycleEnvSchema', () => {
  test('decodes the raw strings as given', () => {
    expect(Schema.decodeSync(ServerLifecycleEnvSchema)({ strictPort: '1' })).toEqual({
      strictPort: '1',
    })
  })
})

describe('parseSovriumStrictPort', () => {
  test('unset, empty, 0 and false are off', () => {
    expect(parseSovriumStrictPort({})).toBe(false)
    expect(parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: ' ' })).toBe(false)
    expect(parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: '0' })).toBe(false)
    expect(parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: 'FALSE' })).toBe(false)
  })

  test('1 and true (any case) are on', () => {
    expect(parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: '1' })).toBe(true)
    expect(parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: 'True' })).toBe(true)
  })

  test('anything else refuses, naming the variable and the value', () => {
    expect(() => parseSovriumStrictPort({ SOVRIUM_STRICT_PORT: 'yes' })).toThrow(
      /SOVRIUM_STRICT_PORT.*"yes"/
    )
  })
})

describe('isStrictPortBoot', () => {
  test('an unsupervised boot with no PORT keeps the fallback', () => {
    expect(isStrictPortBoot({})).toBe(false)
    expect(isStrictPortBoot({ PORT: '', INVOCATION_ID: '', SOVRIUM_STRICT_PORT: '' })).toBe(false)
  })

  test('a PORT that is set is strict, 0 included', () => {
    expect(isStrictPortBoot({ PORT: '8080' })).toBe(true)
    expect(isStrictPortBoot({ PORT: '0' })).toBe(true)
  })

  test('the opt-in and systemd make it strict', () => {
    expect(isStrictPortBoot({ SOVRIUM_STRICT_PORT: 'true' })).toBe(true)
    expect(isStrictPortBoot({ INVOCATION_ID: '6f1c0d4b2e9a4c3f' })).toBe(true)
  })

  test('an opt-in set to off does not', () => {
    expect(isStrictPortBoot({ SOVRIUM_STRICT_PORT: '0' })).toBe(false)
  })
})

describe('parseSovriumBindHost', () => {
  test('unset or empty is undefined', () => {
    expect(parseSovriumBindHost({})).toBeUndefined()
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '  ' })).toBeUndefined()
  })

  test('accepts localhost and IP literals, brackets removed', () => {
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: 'localhost' })).toBe('localhost')
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '127.0.0.1' })).toBe('127.0.0.1')
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '0.0.0.0' })).toBe('0.0.0.0')
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '::' })).toBe('::')
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '[::1]' })).toBe('::1')
    expect(parseSovriumBindHost({ SOVRIUM_BIND_HOST: '10.0.12.7' })).toBe('10.0.12.7')
  })

  test('refuses a machine name or a malformed address, naming the variable and the value', () => {
    expect(() => parseSovriumBindHost({ SOVRIUM_BIND_HOST: 'studio-macbook.local' })).toThrow(
      /SOVRIUM_BIND_HOST.*"studio-macbook\.local"/
    )
    expect(() => parseSovriumBindHost({ SOVRIUM_BIND_HOST: '256.1.1.1' })).toThrow()
    expect(() => parseSovriumBindHost({ SOVRIUM_BIND_HOST: 'fe80::zz' })).toThrow()
  })
})

describe('parseSovriumBindHost under the desktop app', () => {
  const desktop = { SOVRIUM_INSTALL_METHOD: 'desktop' }

  test('accepts localhost, 127.0.0.0/8 and ::1', () => {
    expect(parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: 'localhost' })).toBe('localhost')
    expect(parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '127.0.0.1' })).toBe('127.0.0.1')
    expect(parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '127.4.5.6' })).toBe('127.4.5.6')
    expect(parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '[::1]' })).toBe('::1')
    expect(parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '' })).toBeUndefined()
  })

  test('refuses any value outside loopback, naming the variable, the value and loopback', () => {
    expect(() => parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '192.0.2.1' })).toThrow(
      /SOVRIUM_BIND_HOST.*loopback.*"192\.0\.2\.1"/
    )
    expect(() => parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '0.0.0.0' })).toThrow(
      /loopback/
    )
    expect(() => parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: '::' })).toThrow(/loopback/)
    expect(() =>
      parseSovriumBindHost({ ...desktop, SOVRIUM_BIND_HOST: 'studio-macbook.local' })
    ).toThrow(/loopback/)
  })
})

describe('resolveBindHost', () => {
  test('SOVRIUM_BIND_HOST wins over a HOSTNAME the shell exported', () => {
    expect(
      resolveBindHost({ SOVRIUM_BIND_HOST: '127.0.0.1', HOSTNAME: 'build-box-17.invalid' })
    ).toEqual({ host: '127.0.0.1', retiredHostname: undefined })
  })

  test('HOSTNAME is not read: an IP literal in it binds localhost and is reported', () => {
    expect(resolveBindHost({ SOVRIUM_BIND_HOST: '', HOSTNAME: '0.0.0.0' })).toEqual({
      host: 'localhost',
      retiredHostname: '0.0.0.0',
    })
    expect(resolveBindHost({ HOSTNAME: '[::]' })).toEqual({
      host: 'localhost',
      retiredHostname: '::',
    })
  })

  test('a machine name or localhost in HOSTNAME is neither read nor reported', () => {
    expect(resolveBindHost({ HOSTNAME: 'build-box-17.invalid' })).toEqual({
      host: 'localhost',
      retiredHostname: undefined,
    })
    expect(resolveBindHost({ HOSTNAME: 'LOCALHOST' })).toEqual({
      host: 'localhost',
      retiredHostname: undefined,
    })
  })

  test('neither set is localhost', () => {
    expect(resolveBindHost({ HOSTNAME: '' })).toEqual({
      host: 'localhost',
      retiredHostname: undefined,
    })
  })

  test('under the desktop app, HOSTNAME is never reported and the bind stays on loopback', () => {
    const desktop = { SOVRIUM_INSTALL_METHOD: 'desktop' }
    expect(resolveBindHost({ ...desktop, HOSTNAME: '192.0.2.1' })).toEqual({
      host: 'localhost',
      retiredHostname: undefined,
    })
    expect(resolveBindHost({ ...desktop, SOVRIUM_BIND_HOST: '127.0.0.1' })).toEqual({
      host: '127.0.0.1',
      retiredHostname: undefined,
    })
    expect(resolveBindHost({ ...desktop, SOVRIUM_BIND_HOST: '0.0.0.0' })).toEqual({
      host: 'localhost',
      retiredHostname: undefined,
    })
  })

  test('the line says HOSTNAME is no longer read and names the value to set, on one line', () => {
    const notice = retiredHostnameNotice('0.0.0.0')
    expect(notice).toContain('HOSTNAME is no longer read')
    expect(notice).toContain('SOVRIUM_BIND_HOST=0.0.0.0')
    expect(notice).not.toContain('deprecated')
    expect(notice).not.toContain('\n')
  })
})

describe('parseSovriumListenUnix', () => {
  test('unset or empty is undefined, otherwise the path', () => {
    expect(parseSovriumListenUnix({})).toBeUndefined()
    expect(parseSovriumListenUnix({ SOVRIUM_LISTEN_UNIX: '/run/app.sock', PORT: '' })).toBe(
      '/run/app.sock'
    )
  })

  test('a socket together with a PORT refuses, naming both variables', () => {
    expect(() =>
      parseSovriumListenUnix({ SOVRIUM_LISTEN_UNIX: '/run/app.sock', PORT: '0' })
    ).toThrow(/SOVRIUM_LISTEN_UNIX and PORT/)
  })

  test('the resolver never throws', () => {
    expect(resolveListenUnix({ SOVRIUM_LISTEN_UNIX: ' /run/app.sock ', PORT: '3000' })).toBe(
      '/run/app.sock'
    )
  })
})

describe('parseSovriumIdleExitSeconds', () => {
  test('unset or empty never exits', () => {
    expect(parseSovriumIdleExitSeconds({})).toBeUndefined()
    expect(parseSovriumIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: '' })).toBeUndefined()
  })

  test('a whole number of at least 30 seconds', () => {
    expect(parseSovriumIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: '30' })).toBe(30)
    expect(parseSovriumIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: ' 900 ' })).toBe(900)
  })

  test('below the floor, fractional or not a number refuses, naming the variable and the floor', () => {
    for (const value of ['9', '29', '45.5', 'soon', '-60']) {
      expect(() => parseSovriumIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: value })).toThrow(
        /SOVRIUM_IDLE_EXIT_SECONDS.*at least 30/
      )
    }
  })

  test('the resolver reads an invalid value as never', () => {
    expect(resolveIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: '9' })).toBeUndefined()
    expect(resolveIdleExitSeconds({ SOVRIUM_IDLE_EXIT_SECONDS: '60' })).toBe(60)
  })
})

describe('parseSovriumRequestIdleTimeoutSeconds', () => {
  test('unset or empty is the 10 s default', () => {
    expect(parseSovriumRequestIdleTimeoutSeconds({})).toBe(10)
    expect(parseSovriumRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: ' ' })).toBe(10)
  })

  test('a whole number from 1 to 255 seconds', () => {
    expect(parseSovriumRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '1' })).toBe(1)
    expect(parseSovriumRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: ' 30 ' })).toBe(
      30
    )
    expect(parseSovriumRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '255' })).toBe(
      255
    )
  })

  test('above the ceiling, zero, fractional or not a number refuses, naming the variable and 255', () => {
    for (const value of ['0', '256', '300', '12.5', 'long', '-5']) {
      expect(() =>
        parseSovriumRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: value })
      ).toThrow(/SOVRIUM_REQUEST_IDLE_TIMEOUT_S.*255/)
    }
  })

  test('the resolver reads an invalid value as the default', () => {
    expect(resolveRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '300' })).toBe(10)
    expect(resolveRequestIdleTimeoutSeconds({ SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' })).toBe(60)
  })
})

describe('parseSovriumLogFormat', () => {
  test('unset, empty and text are text; json is json', () => {
    expect(parseSovriumLogFormat({})).toBe('text')
    expect(parseSovriumLogFormat({ SOVRIUM_LOG_FORMAT: ' ' })).toBe('text')
    expect(parseSovriumLogFormat({ SOVRIUM_LOG_FORMAT: 'text' })).toBe('text')
    expect(parseSovriumLogFormat({ SOVRIUM_LOG_FORMAT: 'json' })).toBe('json')
  })

  test('anything else refuses, naming the variable and the accepted values', () => {
    expect(() => parseSovriumLogFormat({ SOVRIUM_LOG_FORMAT: 'logfmt' })).toThrow(
      /SOVRIUM_LOG_FORMAT must be text or json; "logfmt"/
    )
  })

  test('the resolver reads a refused value as text', () => {
    expect(resolveSovriumLogFormat({ SOVRIUM_LOG_FORMAT: 'logfmt' })).toBe('text')
    expect(resolveSovriumLogFormat({ SOVRIUM_LOG_FORMAT: 'json' })).toBe('json')
  })
})
