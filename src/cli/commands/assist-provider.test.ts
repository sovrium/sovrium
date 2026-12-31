/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Scope } from 'effect'
import { localModelVersion } from '@/infrastructure/ai/local-model-endpoint'
import { errorWords, refusalWords } from './assist-error-words'
import {
  callAddressOf,
  checkLocalEndpoint,
  localEndpointOf,
  loopbackAddressesOf,
  modelListHeadersOf,
  modelListUrlOf,
  providerPlaceOf,
  malformedAddressOf,
  providerService,
} from './assist-provider'

describe('providerPlaceOf', () => {
  const local = { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3' } as const

  test('the same AI keeps its place, whatever its model or path', () => {
    expect(providerPlaceOf({ ...local, model: 'ministral-3:8b' })).toBe(providerPlaceOf(local))
    expect(providerPlaceOf({ ...local, baseUrl: 'http://127.0.0.1:11434/' })).toBe(
      providerPlaceOf(local)
    )
  })

  test('another kind or another origin is another place', () => {
    const remote = { kind: 'anthropic', model: 'claude', apiKey: 'k' } as const
    expect(providerPlaceOf(remote)).not.toBe(providerPlaceOf(local))
    expect(providerPlaceOf({ ...local, baseUrl: 'http://127.0.0.1:11435' })).not.toBe(
      providerPlaceOf(local)
    )
    const compatible = { kind: 'openai-compatible', model: 'm', apiKey: 'k' } as const
    expect(providerPlaceOf({ ...compatible, baseUrl: 'http://127.0.0.1:8080/v1' })).not.toBe(
      providerPlaceOf({ ...compatible, baseUrl: 'https://models.example/v1' })
    )
  })
})

describe('an address whose host has an empty label', () => {
  test('two dots in a row or a leading dot is refused, in http and https alike', () => {
    for (const baseUrl of [
      'http://localhost..:8080/v1',
      'https://localhost..:8080/v1',
      'http://a..localhost:8080/v1',
      'https://.localhost:8080/v1',
      'https://models..example/v1',
    ]) {
      expect(malformedAddressOf(compatibleAt(baseUrl))).toEqual({
        kind: 'refused',
        code: 'endpoint-untrusted',
        nameUnverified: true,
      })
      expect(loopbackAddressesOf(baseUrl)).toBeUndefined()
    }
  })

  test('one trailing dot, a literal or a first-party provider is not refused', () => {
    expect(malformedAddressOf(compatibleAt('http://localhost.:8080/v1'))).toBeUndefined()
    expect(malformedAddressOf(compatibleAt('http://[::1]:8080/v1'))).toBeUndefined()
    expect(malformedAddressOf({ kind: 'anthropic', model: 'claude', apiKey: 'k' })).toBeUndefined()
  })
})

describe('a provider on this computer is called directly', () => {
  test('never through a proxy, whatever the proxy variables say', async () => {
    // GIVEN: a proxy the environment names for every address, NO_PROXY empty, and a model server
    const proxied: string[] = []
    const proxy = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        proxied.push(request.url)
        return new Response('proxy', { status: 502 })
      },
    })
    const reached: string[] = []
    const model = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        reached.push(new URL(request.url).pathname)
        return Response.json({
          model: 'm',
          message: { role: 'assistant', content: 'Hi.' },
          done: true,
        })
      },
    })
    const names = ['HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'] as const
    const before = names.map((name) => process.env[name])
    const proxyUrl = `http://127.0.0.1:${String(proxy.port)}`
    Object.assign(process.env, {
      HTTP_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      NO_PROXY: '',
      no_proxy: '',
    })
    const baseUrl = `http://127.0.0.1:${String(model.port)}`
    try {
      // The environment's proxy is in force for a call that names none.
      expect((await fetch(`${baseUrl}/control`)).status).toBe(502)
      proxied.length = 0

      // WHEN: the provider's service is asked, then its version
      const { service, scope } = await providerService({ kind: 'ollama', baseUrl, model: 'm' })
      await Effect.runPromise(service.chat({ messages: [{ role: 'user', content: 'Hello' }] }))
      await Effect.runPromise(Scope.close(scope, Exit.void))
      await Effect.runPromise(localModelVersion(baseUrl))

      // THEN: both reached the server, and the proxy was sent nothing
      expect(reached).toEqual(['/api/chat', '/api/version'])
      expect(proxied).toEqual([])
    } finally {
      names.forEach((name, index) => {
        const value = before[index]
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      })
      void proxy.stop(true)
      void model.stop(true)
    }
  })
})

describe('localEndpointOf', () => {
  test('a local model server is checked as one', () => {
    expect(
      localEndpointOf({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3' })
    ).toEqual({ baseUrl: 'http://127.0.0.1:11434', localModel: true })
  })

  test('a compatible server on a loopback address is checked for its owner, not its version', () => {
    expect(
      localEndpointOf({
        kind: 'openai-compatible',
        baseUrl: 'http://[::1]:8080/v1',
        apiKey: 'key',
        model: 'm',
      })
    ).toEqual({ baseUrl: 'http://[::1]:8080/v1', localModel: false })
  })

  test('a remote server or a first-party provider is not on this computer', () => {
    expect(
      localEndpointOf({
        kind: 'openai-compatible',
        baseUrl: 'https://models.example.com/v1',
        apiKey: 'key',
        model: 'm',
      })
    ).toBeUndefined()
    expect(localEndpointOf({ kind: 'openai', apiKey: 'key', model: 'gpt' })).toBeUndefined()
  })
})

/** Every spelling of an address on this computer, whatever its scheme. */
const ON_THIS_COMPUTER = [
  'http://127.0.0.1:8443/v1',
  'https://localhost:8443/v1',
  'https://api.localhost:8443/v1',
  'https://localhost.:8443/v1',
  'https://localhost/v1',
  'https://127.0.0.1:8443/v1',
  'https://127.42.0.7:8443/v1',
  'https://127.1:8443/v1',
  'https://[::1]:8443/v1',
  'https://[::ffff:127.0.0.1]:8443/v1',
  'https://0.0.0.0:8443/v1',
  'https://[::]:8443/v1',
] as const

/** Addresses that leave this computer. */
const ELSEWHERE = [
  'https://models.example.com/v1',
  'https://192.168.1.20:8443/v1',
  'https://localhost.example.com/v1',
] as const

const compatibleAt = (baseUrl: string) =>
  ({ kind: 'openai-compatible', baseUrl, apiKey: 'key', model: 'm' }) as const

describe('an address on this computer, whatever its scheme', () => {
  test.each(ON_THIS_COMPUTER)('%s is a server whose owner is checked', (baseUrl) => {
    expect(localEndpointOf(compatibleAt(baseUrl))).toEqual({ baseUrl, localModel: false })
  })

  test.each(ELSEWHERE)('%s is not on this computer', (baseUrl) => {
    expect(localEndpointOf(compatibleAt(baseUrl))).toBeUndefined()
  })

  test('is reached at the port it names, or its scheme’s own', () => {
    expect(loopbackAddressesOf('https://localhost/v1')).toEqual({
      port: 443,
      hosts: ['127.0.0.1', '::1'],
    })
    expect(loopbackAddressesOf('http://localhost./v1')).toEqual({
      port: 80,
      hosts: ['127.0.0.1', '::1'],
    })
    expect(loopbackAddressesOf('https://127.1:8443/v1')).toEqual({
      port: 8443,
      hosts: ['127.0.0.1'],
    })
    expect(loopbackAddressesOf('https://[::ffff:127.0.0.1]:8443/v1')).toEqual({
      port: 8443,
      hosts: ['127.0.0.1'],
    })
    expect(loopbackAddressesOf('https://[::1]:8443/v1')).toEqual({ port: 8443, hosts: ['::1'] })
    expect(loopbackAddressesOf('https://[::]:8443/v1')).toEqual({
      port: 8443,
      hosts: ['127.0.0.1', '::1'],
    })
    expect(loopbackAddressesOf('ftp://127.0.0.1:21/')).toBeUndefined()
  })

  test.each([
    'https://localhost:8443/v1',
    'https://[::1]:8443/v1',
    'https://0.0.0.0:8443/v1',
    'https://[::]:8443/v1',
  ])(
    '%s is refused where its owner cannot be named, and nothing connects to it',
    async (baseUrl) => {
      const opened = { count: 0 }
      const servers = ['127.0.0.1', '::1'].flatMap((hostname) => {
        try {
          return [
            Bun.listen({
              hostname,
              port: 8443,
              socket: {
                open: () => {
                  opened.count += 1
                },
                data: () => undefined,
              },
            }),
          ]
        } catch {
          return []
        }
      })
      try {
        for (const asksVersion of [true, false]) {
          const check = await Effect.runPromise(checkLocalEndpoint(baseUrl, asksVersion, 'win32'))
          expect(check).toEqual({
            kind: 'refused',
            code: 'endpoint-untrusted',
            ownerUnnamed: true,
          })
        }
        expect(opened.count).toBe(0)
      } finally {
        servers.forEach((server) => {
          server.stop(true)
        })
      }
    }
  )
})

describe('the list of models a key is checked against', () => {
  test("Anthropic's is asked under its API version, every page at once", () => {
    const anthropic = { kind: 'anthropic', apiKey: 'key', model: 'claude' } as const
    expect(modelListHeadersOf(anthropic)).toEqual({ 'anthropic-version': '2026-10-21' })
    expect(modelListUrlOf(anthropic)).toBe('https://api.anthropic.com/v1/models?limit=1000')
  })

  test('another provider is asked with its key alone', () => {
    expect(modelListHeadersOf({ kind: 'openai', apiKey: 'key', model: 'gpt' })).toEqual({})
  })
})

describe('a model on this computer whose owner cannot be named on this system', () => {
  test('is refused as untrusted before its version is asked, and nothing connects to it', async () => {
    const opened = { count: 0 }
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open: () => {
          opened.count += 1
        },
        data: () => undefined,
      },
    })
    try {
      const baseUrl = `http://127.0.0.1:${String(server.port)}`
      for (const asksVersion of [true, false]) {
        const check = await Effect.runPromise(checkLocalEndpoint(baseUrl, asksVersion, 'win32'))
        expect(check).toEqual({ kind: 'refused', code: 'endpoint-untrusted', ownerUnnamed: true })
      }
      expect(opened.count).toBe(0)
    } finally {
      server.stop(true)
    }
  })

  test('is worded as an AI this system cannot use yet, naming no other user', () => {
    const refused = { kind: 'refused', code: 'endpoint-untrusted', ownerUnnamed: true } as const
    expect(refusalWords(refused, 'en')).toEqual({
      code: 'endpoint-untrusted',
      text: 'An AI on this computer cannot be used on this system yet, so nothing was sent. Choose another AI in Settings.',
    })
    expect(refusalWords(refused, 'fr')).toEqual({
      code: 'endpoint-untrusted',
      text: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
    })
    expect(refusalWords(refused, 'en').text).not.toMatch(/user/i)
    // Another user's listener keeps its own words.
    expect(errorWords('endpoint-untrusted', 'en').text).toContain('another user')
  })
})

describe('errorWords: the chosen AI, by where it runs', () => {
  const account = { kind: 'anthropic', model: 'claude', apiKey: 'k' } as const
  const compatible = { kind: 'openai-compatible', model: 'm', apiKey: 'k' } as const
  const online = [account, { ...compatible, baseUrl: 'https://models.example/v1' }]
  const ollama = { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3' } as const
  const server = { ...compatible, baseUrl: 'http://localhost:1234/v1' }

  test('an account with a service refused a key, and the connection comes after trying again', () => {
    for (const provider of online) {
      expect(errorWords('provider-refused-key', 'en', provider).text).toContain('with your key')
      expect(errorWords('provider-refused-key', 'fr', provider).text).toContain('avec ta clé')
      const silent = errorWords('provider-unreachable', 'en', provider).text
      expect(silent).toMatch(/Try again\. If it still does not answer, check your internet/)
      expect(silent).not.toMatch(/running/i)
      const silentFr = errorWords('provider-unreachable', 'fr', provider).text
      expect(silentFr).toMatch(/Réessaie\. Si elle ne répond toujours pas, vérifie ta connexion/)
      expect(silentFr).not.toMatch(/lancé/i)
    }
  })

  test('an AI on this computer is never told of a key or of the internet connection', () => {
    for (const provider of [ollama, server]) {
      for (const code of [
        'provider-unreachable',
        'provider-refused-key',
        'model-missing',
      ] as const) {
        expect(errorWords(code, 'en', provider).text).not.toMatch(/internet|\bkey\b/i)
        expect(errorWords(code, 'fr', provider).text).not.toMatch(
          /internet|(?<!\p{L})clé(?!\p{L})/iu
        )
      }
      expect(errorWords('provider-unreachable', 'en', provider).text).toContain('not running')
      expect(errorWords('provider-unreachable', 'fr', provider).text).toMatch(/pas déjà lancée?,/)
    }
    expect(errorWords('provider-refused-key', 'en', ollama).text).toContain('your Ollama account')
    expect(errorWords('provider-refused-key', 'fr', ollama).text).toContain('ton compte Ollama')
    expect(errorWords('provider-refused-key', 'en', server).text).toContain('Set it up again')
    expect(errorWords('provider-refused-key', 'fr', server).text).toContain('Configure-la')
    expect(errorWords('provider-unreachable', 'en', server).text).not.toContain('Ollama')
  })

  test('a model is "not installed" for Ollama only', () => {
    expect(errorWords('model-missing', 'en', ollama).text).toContain('not installed')
    expect(errorWords('model-missing', 'fr', ollama).text).toContain('pas installé')
    for (const provider of [...online, server]) {
      const missing = errorWords('model-missing', 'en', provider)
      expect(missing.code).toBe('model-missing')
      expect(missing.text).toContain('did not find the model')
      expect(missing.text).not.toMatch(/installed/i)
      const missingFr = errorWords('model-missing', 'fr', provider).text
      expect(missingFr).toContain('pas trouvé le modèle')
      expect(missingFr).not.toMatch(/installé/i)
    }
  })

  test('no sentence asks to send again a message that may not exist', () => {
    // `no-provider` is left out: it answers a message the person did send.
    const codes = [
      'provider-unreachable',
      'provider-refused-key',
      'model-missing',
      'endpoint-untrusted',
      'internal',
    ] as const
    for (const provider of [...online, ollama, server]) {
      for (const code of codes) {
        expect(errorWords(code, 'en', provider).text).not.toMatch(/send your message again/i)
        expect(errorWords(code, 'fr', provider).text).not.toMatch(/renvoie/i)
      }
    }
  })

  test('a choice Sovrium itself failed to take stays on our side', () => {
    expect(errorWords('internal', 'en').text).toContain('on our side')
    expect(errorWords('internal', 'fr').text).toContain('de notre côté')
  })
})

/**
 * A name or the wildcard on this computer, answered by the person's own
 * server: the owner verdict of each loopback address the name may reach, as
 * `listenersVerdict` gives it for that address alone. LM Studio and llama.cpp
 * listen on 127.0.0.1 only, so `::1` is served by nobody this user can see.
 */
const V4_ONLY = { '127.0.0.1': 'mine', '::1': 'other' } as const
const V6_ONLY = { '127.0.0.1': 'other', '::1': 'mine' } as const
const BOTH_MINE = { '127.0.0.1': 'mine', '::1': 'mine' } as const
const ANOTHER_USER = { '127.0.0.1': 'other', '::1': 'other' } as const
const NOBODY = { '127.0.0.1': 'none', '::1': 'none' } as const
const UNNAMED = { '127.0.0.1': 'unchecked', '::1': 'unchecked' } as const

describe('a name or the wildcard on this computer, in http', () => {
  test.each([
    ['http://localhost:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://api.localhost:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://localhost.:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://0.0.0.0:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://[::]:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://localhost/v1', 'http://127.0.0.1/v1'],
  ])(
    '%s held by the person on 127.0.0.1 alone is called at %s, never by its name',
    (baseUrl, called) => {
      expect(callAddressOf(baseUrl, V4_ONLY)).toEqual({ kind: 'call', baseUrl: called })
    }
  )

  test('is called at 127.0.0.1 when the person holds both, and at ::1 when only that one', () => {
    expect(callAddressOf('http://localhost:1234/v1', BOTH_MINE)).toEqual({
      kind: 'call',
      baseUrl: 'http://127.0.0.1:1234/v1',
    })
    expect(callAddressOf('http://localhost:1234/v1', V6_ONLY)).toEqual({
      kind: 'call',
      baseUrl: 'http://[::1]:1234/v1',
    })
  })

  test('another user on the port is refused in the words naming another user', () => {
    const refused = callAddressOf('http://localhost:1234/v1', ANOTHER_USER)
    expect(refused).toEqual({ kind: 'refused', code: 'endpoint-untrusted' })
    if (refused?.kind !== 'refused') return
    expect(refusalWords(refused, 'en').text).toBe(
      'The AI on this computer cannot be trusted: another user of this computer may be running it. Nothing was sent. Choose another AI in Settings.'
    )
    expect(refusalWords(refused, 'fr').text).toBe(
      'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien n’a été envoyé. Choisis une autre IA dans les Réglages.'
    )
  })

  test('nobody on the port is left to the check that it answers', () => {
    expect(callAddressOf('http://localhost:1234/v1', NOBODY)).toEqual({ kind: 'nobody' })
  })

  test('an owner this system cannot name is refused as before', () => {
    expect(callAddressOf('http://localhost:1234/v1', UNNAMED)).toEqual({
      kind: 'refused',
      code: 'endpoint-untrusted',
      ownerUnnamed: true,
    })
  })
})

describe('a name or the wildcard on this computer, in https', () => {
  test.each(['https://localhost:8443/v1', 'https://api.localhost:8443/v1', 'https://[::]:8443/v1'])(
    '%s is never rewritten: it is called by its name when the person holds both addresses',
    (baseUrl) => {
      expect(callAddressOf(baseUrl, BOTH_MINE)).toEqual({ kind: 'call', baseUrl })
    }
  )

  test.each([V4_ONLY, V6_ONLY])(
    'is refused when the person holds only one of the two addresses (%o)',
    (owners) => {
      expect(callAddressOf('https://localhost:8443/v1', owners)).toEqual({
        kind: 'refused',
        code: 'endpoint-untrusted',
        nameUnverified: true,
      })
    }
  )

  test('another user on the port is refused in the words naming another user', () => {
    expect(callAddressOf('https://localhost:8443/v1', ANOTHER_USER)).toEqual({
      kind: 'refused',
      code: 'endpoint-untrusted',
    })
  })

  test('the refusal says the address could not be made sure of, and to write 127.0.0.1', () => {
    const refused = { kind: 'refused', code: 'endpoint-untrusted', nameUnverified: true } as const
    expect(refusalWords(refused, 'en')).toEqual({
      code: 'endpoint-untrusted',
      text: 'Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
    })
    expect(refusalWords(refused, 'fr')).toEqual({
      code: 'endpoint-untrusted',
      text: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
    })
    expect(refusalWords(refused, 'en').text).not.toMatch(/user/i)
  })
})

describe('a literal address on this computer', () => {
  test.each(['http://127.0.0.1:1234/v1', 'http://[::1]:1234/v1', 'https://127.0.0.1:8443/v1'])(
    '%s is called as it is, by its own owner',
    (baseUrl) => {
      const host = baseUrl.includes('[::1]') ? '::1' : '127.0.0.1'
      expect(callAddressOf(baseUrl, { [host]: 'mine' })).toEqual({ kind: 'call', baseUrl })
      expect(callAddressOf(baseUrl, { [host]: 'other' })).toEqual({
        kind: 'refused',
        code: 'endpoint-untrusted',
      })
    }
  )
})

describe('a check of a name on this computer held by the person on 127.0.0.1 alone', () => {
  // The owner is read from this system: macOS and Linux only.
  const readable = process.platform === 'darwin' || process.platform === 'linux'

  test.skipIf(!readable)(
    'answers the literal address to call in http, and refuses the name in https',
    async () => {
      const server = Bun.listen({
        hostname: '127.0.0.1',
        port: 0,
        socket: { data: () => undefined },
      })
      try {
        const port = String(server.port)
        const http = await Effect.runPromise(
          checkLocalEndpoint(`http://localhost:${port}/v1`, false)
        )
        expect(http).toEqual({
          kind: 'ok',
          version: undefined,
          baseUrl: `http://127.0.0.1:${port}/v1`,
        })
        const https = await Effect.runPromise(
          checkLocalEndpoint(`https://localhost:${port}/v1`, false)
        )
        expect(https).toEqual({
          kind: 'refused',
          code: 'endpoint-untrusted',
          nameUnverified: true,
        })
      } finally {
        server.stop(true)
      }
    }
  )
})
