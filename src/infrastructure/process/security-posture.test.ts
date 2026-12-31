/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  answersOnlyLocalNames,
  isInsecureOptOut,
  isLoopbackHost,
  isLoopbackOrigin,
  isSmtpPlaintextAllowed,
  isSsrfRelaxed,
  isPrivateOutboundOptIn,
  isCrossSiteSessionPosture,
  isStrictlyLocalOrigin,
  isTransportRelaxed,
  resolveBindHostname,
  resolveCanonicalOrigin,
  resolveCorsOrigins,
  validatePostureFlags,
  validatePrivateOutboundHosts,
} from './security-posture'

const SECURITY_ENV_KEYS = [
  'SOVRIUM_ALLOW_INSECURE',
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
  'SOVRIUM_ENCRYPTION_KEY',
  'BASE_URL',
  'HOSTNAME',
  'SOVRIUM_CORS_ORIGINS',
  'SOVRIUM_BIND_HOST',
  'TRUSTED_PROXY_HOPS',
  'SOVRIUM_LISTEN_UNIX',
  'SOVRIUM_INSTALL_METHOD',
] as const

const snapshot = () =>
  Object.fromEntries(SECURITY_ENV_KEYS.map((k) => [k, process.env[k]])) as Record<
    (typeof SECURITY_ENV_KEYS)[number],
    string | undefined
  >

const restore = (saved: ReturnType<typeof snapshot>) => {
  for (const key of SECURITY_ENV_KEYS) {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

const clearAll = () => {
  for (const key of SECURITY_ENV_KEYS) delete process.env[key]
}

describe('security-posture', () => {
  const saved = snapshot()
  afterEach(() => restore(saved))

  describe('isLoopbackHost', () => {
    test('treats undefined / empty as loopback (dev default)', () => {
      expect(isLoopbackHost(undefined)).toBe(true)
      expect(isLoopbackHost('')).toBe(true)
    })
    test('localhost forms are loopback', () => {
      expect(isLoopbackHost('localhost')).toBe(true)
      expect(isLoopbackHost('localhost.localdomain')).toBe(true)
    })
    test('IPv4 loopback range is loopback', () => {
      expect(isLoopbackHost('127.0.0.1')).toBe(true)
      expect(isLoopbackHost('127.13.0.9')).toBe(true)
    })
    test('IPv6 loopback is loopback', () => {
      expect(isLoopbackHost('::1')).toBe(true)
      expect(isLoopbackHost('[::1]')).toBe(true)
    })
    test('the UNSPECIFIED wildcard binds are NOT loopback', () => {
      // `0.0.0.0` / `::` bind EVERY interface, so they are not loopback: the
      // transport posture stays enforced on them. `isLoopbackOrigin` in
      // better-auth-routes.ts draws the same line.
      expect(isLoopbackHost('0.0.0.0')).toBe(false)
      expect(isLoopbackHost('::')).toBe(false)
      expect(isLoopbackHost('[::]')).toBe(false)
    })
    test('public / private-routable hosts are NOT loopback', () => {
      expect(isLoopbackHost('app.example.com')).toBe(false)
      expect(isLoopbackHost('10.0.0.1')).toBe(false)
      expect(isLoopbackHost('203.0.113.4')).toBe(false)
    })
  })

  describe('resolveBindHostname', () => {
    test('BASE_URL host outranks the bind host', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      expect(resolveBindHostname('127.0.0.1')).toBe('app.example.com')
    })
    test('the bind host is used when BASE_URL is unset', () => {
      clearAll()
      process.env.HOSTNAME = 'host.internal'
      expect(resolveBindHostname('0.0.0.0')).toBe('0.0.0.0')
    })
    test('falls back to BASE_URL host', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      expect(resolveBindHostname()).toBe('app.example.com')
    })
    test('then SOVRIUM_BIND_HOST', () => {
      clearAll()
      process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
      expect(resolveBindHostname()).toBe('0.0.0.0')
    })
    test('never HOSTNAME, whatever it holds', () => {
      for (const hostname of ['host.internal', '0.0.0.0']) {
        clearAll()
        process.env.HOSTNAME = hostname
        expect(resolveBindHostname()).toBe('localhost')
      }
    })
    test('then localhost default', () => {
      clearAll()
      expect(resolveBindHostname()).toBe('localhost')
    })
  })

  describe('isTransportRelaxed', () => {
    test('relaxed on the default loopback posture', () => {
      clearAll()
      expect(isTransportRelaxed()).toBe(true)
    })
    test('NOT relaxed when BASE_URL is a non-loopback canonical origin', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      expect(isTransportRelaxed()).toBe(false)
    })
    test('NOT relaxed under a public BASE_URL whatever HOSTNAME says', () => {
      for (const hostname of ['127.0.0.1', 'localhost', '0.0.0.0', '']) {
        clearAll()
        process.env.BASE_URL = 'https://app.example.com'
        process.env.HOSTNAME = hostname
        expect(isTransportRelaxed()).toBe(false)
      }
    })
    test('a loopback BASE_URL keeps the relaxed posture on a public bind', () => {
      clearAll()
      process.env.BASE_URL = 'http://localhost:3000'
      process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
      expect(isTransportRelaxed()).toBe(true)
    })
    test('relaxed when the master opt-out is set even on a non-loopback origin', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      process.env.SOVRIUM_ALLOW_INSECURE = '1'
      expect(isTransportRelaxed()).toBe(true)
    })
    test('NOT relaxed behind a declared proxy on a loopback bind with no BASE_URL', () => {
      clearAll()
      process.env.TRUSTED_PROXY_HOPS = '1'
      expect(isTransportRelaxed()).toBe(false)
    })
    test('relaxed behind a declared proxy when the master opt-out is set', () => {
      clearAll()
      process.env.TRUSTED_PROXY_HOPS = '1'
      process.env.SOVRIUM_ALLOW_INSECURE = '1'
      expect(isTransportRelaxed()).toBe(true)
    })
  })

  describe('isStrictlyLocalOrigin', () => {
    test('strictly local on the default loopback posture', () => {
      clearAll()
      expect(isStrictlyLocalOrigin()).toBe(true)
    })
    test('strictly local with a loopback BASE_URL and TRUSTED_PROXY_HOPS=0', () => {
      clearAll()
      process.env.BASE_URL = 'http://localhost:3000'
      process.env.TRUSTED_PROXY_HOPS = '0'
      expect(isStrictlyLocalOrigin()).toBe(true)
    })
    test('NOT local when BASE_URL names a public host', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      expect(isStrictlyLocalOrigin()).toBe(false)
    })
    test('NOT local on a wildcard bind', () => {
      clearAll()
      process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
      expect(isStrictlyLocalOrigin()).toBe(false)
    })
    test('NOT local when a reverse proxy is declared in front of a loopback socket', () => {
      clearAll()
      process.env.TRUSTED_PROXY_HOPS = '1'
      expect(isStrictlyLocalOrigin()).toBe(false)
    })
    test('SOVRIUM_ALLOW_INSECURE does not make a public origin local', () => {
      clearAll()
      process.env.BASE_URL = 'https://app.example.com'
      process.env.SOVRIUM_ALLOW_INSECURE = '1'
      expect(isTransportRelaxed()).toBe(true)
      expect(isStrictlyLocalOrigin()).toBe(false)
    })
  })

  describe('answersOnlyLocalNames', () => {
    test('a loopback server with nothing declared answers only its own names', () => {
      clearAll()
      expect(answersOnlyLocalNames()).toBe(true)
    })
    test('a declared proxy answers any host', () => {
      clearAll()
      process.env.TRUSTED_PROXY_HOPS = '1'
      expect(answersOnlyLocalNames()).toBe(false)
    })
    test('a bind beyond loopback answers any host', () => {
      clearAll()
      process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
      expect(answersOnlyLocalNames()).toBe(false)
    })
    test('a Unix socket a proxy fronts answers any host', () => {
      clearAll()
      process.env.SOVRIUM_LISTEN_UNIX = '/run/sovrium.sock'
      expect(answersOnlyLocalNames()).toBe(false)
    })

    // Every listening posture, with and without a declared BASE_URL. The host
    // guard arms on exactly the `true` rows. `HOSTNAME` is never the bind
    // address: a server it alone names binds `localhost`, so the guard arms
    // there, exactly as for an unset bind.
    const POSTURES: readonly (readonly [Readonly<Record<string, string>>, boolean])[] = [
      [{}, true],
      [{ SOVRIUM_BIND_HOST: '127.0.0.1' }, true],
      [{ SOVRIUM_BIND_HOST: '0.0.0.0' }, false],
      [{ HOSTNAME: '0.0.0.0' }, true],
      [{ HOSTNAME: '0.0.0.0', SOVRIUM_BIND_HOST: '127.0.0.1' }, true],
      [{ HOSTNAME: '127.0.0.1', SOVRIUM_BIND_HOST: '0.0.0.0' }, false],
      [{ TRUSTED_PROXY_HOPS: '0' }, true],
      [{ TRUSTED_PROXY_HOPS: '1' }, false],
      [{ SOVRIUM_LISTEN_UNIX: '/run/sovrium.sock' }, false],
      [{ SOVRIUM_LISTEN_UNIX: '' }, true],
      [{ BASE_URL: 'https://app.example.com' }, false],
      [{ BASE_URL: 'http://localhost:3000' }, true],
      [{ BASE_URL: 'http://localhost:3000', SOVRIUM_BIND_HOST: '0.0.0.0' }, true],
      [{ BASE_URL: 'http://localhost:3000', HOSTNAME: '0.0.0.0' }, true],
      [{ BASE_URL: 'http://localhost:3000', TRUSTED_PROXY_HOPS: '1' }, false],
      [{ BASE_URL: 'http://localhost:3000', SOVRIUM_LISTEN_UNIX: '/run/s.sock' }, false],
      [{ BASE_URL: 'https://app.example.com', TRUSTED_PROXY_HOPS: '1' }, false],
      [{ BASE_URL: 'https://app.example.com', SOVRIUM_BIND_HOST: '0.0.0.0' }, false],
    ]
    for (const [posture, expected] of POSTURES) {
      test(`${JSON.stringify(posture)} answers only local names: ${expected}`, () => {
        clearAll()
        Object.assign(process.env, posture)
        expect(answersOnlyLocalNames()).toBe(expected)
        // The guard's arming written out from its two parts, kept as the
        // oracle.
        const unixSocket = (process.env.SOVRIUM_LISTEN_UNIX ?? '') !== ''
        expect(answersOnlyLocalNames()).toBe(isStrictlyLocalOrigin() && !unixSocket)
      })
    }
  })

  describe('isSsrfRelaxed (independent of bind host)', () => {
    test('NOT relaxed by default', () => {
      clearAll()
      expect(isSsrfRelaxed()).toBe(false)
    })
    test('relaxed by the private-outbound opt-out', () => {
      clearAll()
      process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
      expect(isSsrfRelaxed()).toBe(true)
    })
    test('relaxed by the master opt-out', () => {
      clearAll()
      process.env.SOVRIUM_ALLOW_INSECURE = '1'
      expect(isSsrfRelaxed()).toBe(true)
    })
    test('NOT relaxed merely because the server is loopback-bound', () => {
      clearAll()
      // No BASE_URL → loopback posture, but SSRF stays on.
      expect(isSsrfRelaxed()).toBe(false)
    })
  })

  describe('this module exports nothing about the encryption key', () => {
    // The encryption key is PROVISIONED: env var, else
    // `<dataDir>/encryption-key`, else generate-and-persist. There is no
    // missing-key state to predicate on and no opt-out to grant, so this module
    // exports nothing about either.
    //
    // Written as a runtime namespace check because a named import of an absent
    // export would not typecheck.
    test('exports no isDevKeyAllowed, isEncryptionKeyMissing or ENCRYPTION_KEY_REQUIRED_MESSAGE', async () => {
      const surface = Object.keys(await import('./security-posture'))
      expect(surface).not.toContain('isDevKeyAllowed')
      expect(surface).not.toContain('isEncryptionKeyMissing')
      expect(surface).not.toContain('ENCRYPTION_KEY_REQUIRED_MESSAGE')
      // Positive control: the module still exports the posture predicates that
      // SOVRIUM_ALLOW_INSECURE legitimately governs, so a passing assertion
      // above cannot be an import that silently resolved to nothing.
      expect(surface).toContain('isInsecureOptOut')
      expect(surface).toContain('isTransportRelaxed')
      expect(surface).toContain('isSsrfRelaxed')
    })
  })

  describe('isInsecureOptOut (value-keyed)', () => {
    test('false by default, true when set', () => {
      clearAll()
      expect(isInsecureOptOut()).toBe(false)
      process.env.SOVRIUM_ALLOW_INSECURE = '1'
      expect(isInsecureOptOut()).toBe(true)
    })
    test.each(['1', 'true', 'TRUE', 'True', ' true '])('%p relaxes', (value) => {
      clearAll()
      process.env.SOVRIUM_ALLOW_INSECURE = value
      expect(isInsecureOptOut()).toBe(true)
    })
    test.each(['', '   ', '0', 'false', 'no', 'yes', 'on'])('%p does not relax', (value) => {
      clearAll()
      process.env.SOVRIUM_ALLOW_INSECURE = value
      expect(isInsecureOptOut()).toBe(false)
      expect(isTransportRelaxed()).toBe(true) // still the loopback default, not the flag
      process.env.BASE_URL = 'https://app.example.com'
      expect(isTransportRelaxed()).toBe(false)
    })
  })

  describe('isSsrfRelaxed and isPrivateOutboundOptIn (value-keyed)', () => {
    test.each(['1', 'true', 'TRUE'])('SOVRIUM_ALLOW_PRIVATE_OUTBOUND=%p relaxes', (value) => {
      clearAll()
      process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = value
      expect(isSsrfRelaxed()).toBe(true)
      expect(isPrivateOutboundOptIn()).toBe(true)
    })
    test.each(['0', 'false', 'no', 'yes'])(
      'SOVRIUM_ALLOW_PRIVATE_OUTBOUND=%p does not',
      (value) => {
        clearAll()
        process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = value
        expect(isSsrfRelaxed()).toBe(false)
        expect(isPrivateOutboundOptIn()).toBe(false)
      }
    )
    test('the master flag relaxes SSRF but is not the private-outbound opt-in', () => {
      clearAll()
      process.env.SOVRIUM_ALLOW_INSECURE = 'true'
      expect(isSsrfRelaxed()).toBe(true)
      expect(isPrivateOutboundOptIn()).toBe(false)
    })
  })

  describe('validatePostureFlags', () => {
    test('accepts unset, empty, 1 and true in any case', () => {
      expect(validatePostureFlags({})).toBeUndefined()
      for (const value of ['', '1', 'true', 'TRUE']) {
        expect(
          validatePostureFlags({
            SOVRIUM_ALLOW_INSECURE: value,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: value,
          })
        ).toBeUndefined()
      }
    })
    test.each(['0', 'false', 'no', 'yes'])(
      'refuses SOVRIUM_ALLOW_INSECURE=%p in one line',
      (value) => {
        const refusal = validatePostureFlags({ SOVRIUM_ALLOW_INSECURE: value })
        expect(refusal).toBe(
          `SOVRIUM_ALLOW_INSECURE must be 1 or true to relax the security posture, or unset; "${value}" is not accepted.`
        )
        expect(refusal).not.toContain('\n')
      }
    )
    test.each(['0', 'false', 'yes'])('refuses SOVRIUM_ALLOW_PRIVATE_OUTBOUND=%p', (value) => {
      const refusal = validatePostureFlags({ SOVRIUM_ALLOW_PRIVATE_OUTBOUND: value })
      expect(refusal).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
      expect(refusal).toContain(`"${value}"`)
      expect(refusal).toMatch(/\b1\b/)
      expect(refusal).toMatch(/\btrue\b/)
    })
    test.each(['0', 'false', 'yes'])('refuses SMTP_ALLOW_PLAINTEXT=%p', (value) => {
      const refusal = validatePostureFlags({ SMTP_ALLOW_PLAINTEXT: value })
      expect(refusal).toContain('SMTP_ALLOW_PLAINTEXT')
      expect(refusal).toContain(`"${value}"`)
    })
    test('accepts SMTP_ALLOW_PLAINTEXT=1 and reads it as allowed', () => {
      expect(validatePostureFlags({ SMTP_ALLOW_PLAINTEXT: '1' })).toBeUndefined()
      expect(isSmtpPlaintextAllowed({ SMTP_ALLOW_PLAINTEXT: '1' })).toBe(true)
      expect(isSmtpPlaintextAllowed({ SMTP_ALLOW_PLAINTEXT: '' })).toBe(false)
      expect(isSmtpPlaintextAllowed({})).toBe(false)
    })
  })

  describe('origin list (SOVRIUM_CORS_ORIGINS)', () => {
    test('the canonical origin is BASE_URL without its path', () => {
      clearAll()
      expect(resolveCanonicalOrigin()).toBeUndefined()
      process.env['BASE_URL'] = 'https://app.example.com/base/'
      expect(resolveCanonicalOrigin()).toBe('https://app.example.com')
    })
    test('lists the normalised origins, none when unset', () => {
      clearAll()
      expect(resolveCorsOrigins()).toEqual([])
      process.env['SOVRIUM_CORS_ORIGINS'] = 'https://Front.example.dev:443/, http://localhost:5173'
      expect(resolveCorsOrigins()).toEqual(['https://front.example.dev', 'http://localhost:5173'])
    })
    test('lists no origin under the desktop app, whatever the variable says', () => {
      clearAll()
      process.env['SOVRIUM_CORS_ORIGINS'] = 'http://127.0.0.1:5173'
      process.env['SOVRIUM_INSTALL_METHOD'] = 'desktop'
      expect(resolveCorsOrigins()).toEqual([])
    })
    test('the session cookie goes cross-site only on a secure posture with a list', () => {
      clearAll()
      process.env['SOVRIUM_CORS_ORIGINS'] = 'https://front.example.dev'
      expect(isCrossSiteSessionPosture()).toBe(false)
      process.env['BASE_URL'] = 'https://app.example.com'
      expect(isCrossSiteSessionPosture()).toBe(true)
      delete process.env['SOVRIUM_CORS_ORIGINS']
      expect(isCrossSiteSessionPosture()).toBe(false)
    })
  })
})

describe('isLoopbackOrigin', () => {
  test('accepts plain-HTTP loopback origins, with or without a port', () => {
    for (const origin of [
      'http://localhost',
      'http://localhost:3000',
      'http://127.0.0.1',
      'http://127.0.0.1:5173',
      'http://[::1]:8080',
    ]) {
      expect(isLoopbackOrigin(origin)).toBe(true)
    }
  })

  test('refuses a public host whose name merely starts with a loopback name', () => {
    for (const origin of [
      'http://localhost.evil.example',
      'http://localhost.evil.example:3000',
      'http://127.0.0.1.nip.io',
      'http://localhostevil.example',
    ]) {
      expect(isLoopbackOrigin(origin)).toBe(false)
    }
  })

  test('refuses a non-HTTP scheme, a non-loopback host and garbage', () => {
    expect(isLoopbackOrigin('https://example.com')).toBe(false)
    expect(isLoopbackOrigin('http://0.0.0.0:3000')).toBe(false)
    expect(isLoopbackOrigin('null')).toBe(false)
    expect(isLoopbackOrigin('')).toBe(false)
  })
})

const listRefusalOf = (entry: string): string | undefined =>
  validatePrivateOutboundHosts({ SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `ledger.test,${entry}` })

describe('validatePrivateOutboundHosts', () => {
  test('refuses a listed link-local or cloud metadata address in any spelling, naming it', () => {
    for (const entry of [
      '169.254.169.254',
      '169.254.169.254:80',
      '100.100.100.200',
      'fd00:ec2:0:0:0:0:0:254',
      '[fd00:ec2::254]',
      '[fe80::1]',
      'fe80::1',
      '[::ffff:169.254.169.254]',
    ]) {
      const refusal = listRefusalOf(entry)
      expect(refusal, entry).toContain(`"${entry}" is never reachable`)
      expect(refusal, entry).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS')
    }
  })

  test('accepts private and loopback addresses, and any name, whatever it resolves to', () => {
    for (const entry of [
      '10.0.0.5',
      '127.0.0.1',
      '[::1]',
      'ledger-sidecar.test',
      'metadata.google.internal',
      '100.64.1.5',
    ]) {
      expect(listRefusalOf(entry), entry).toBeUndefined()
    }
  })
})
