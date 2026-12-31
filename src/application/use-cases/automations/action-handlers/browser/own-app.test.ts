/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Ref } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { createParkedStepCell } from '../parked-step-files'
import { noteStepFileInput, stepFileInputs, tallyStepFileInputs } from '../step-file-inputs'
import {
  allowsOwnAddress,
  comparableOrigin,
  isOnOwnOrigin,
  keepStepReading,
  observeOwnApp,
  startStepReading,
} from './own-app'
import type { AutomationContext } from '../shared'
import type { BrowserSession } from '@/application/ports/services/browser-driver'

/** A session that reports `batches` of requested addresses, one batch per look. */
const sessionRequesting = (batches: readonly (readonly string[])[]) => {
  const queue = [...batches]
  return { takeRequested: Effect.sync(() => queue.shift() ?? []) } as unknown as BrowserSession
}

/** A catalogue recording `stored` keys only. */
const catalogue = (stored: readonly string[]) =>
  StorageService.of({
    getMetadata: (key: string) =>
      stored.includes(key)
        ? Effect.succeed({ key, contentType: 'image/png', size: 1, lastModified: '' })
        : Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
    findOtherSpelling: () => Effect.succeedNone,
  } as unknown as StorageService['Service'])

const provide = <A>(
  program: Effect.Effect<A, never, ServerOrigin | StorageService | OrganizationBoundary>
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(ServerOrigin, {
        current: Effect.succeed('https://courrier.example'),
        listening: Effect.succeed('http://localhost:4711'),
      }),
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, catalogue(['plans/acces.png']))
    )
  )

describe('own origin', () => {
  test('a loopback name of the listening address is the same origin', () => {
    expect(comparableOrigin('http://127.0.0.1:4711/plan')).toBe('http://localhost:4711')
    const own = ['https://courrier.example', 'http://localhost:4711']
    expect(isOnOwnOrigin('http://[::1]:4711/x', own)).toBe(true)
    expect(isOnOwnOrigin('https://courrier.example/x', own)).toBe(true)
    expect(isOnOwnOrigin('http://localhost:9999/x', own)).toBe(false)
    expect(isOnOwnOrigin('data:text/plain,x', own)).toBe(false)
  })
})

describe('observeOwnApp', () => {
  test('a request to the app, or to one of its stored files on any host, taints the step for good', async () => {
    const seen = await Effect.runPromise(Ref.make(false))
    const session = sessionRequesting([
      ['https://site.example/search', 'https://cdn.example/app.js'],
      ['https://mirror.example/api/buckets/b/files/plans/acces.png'],
      ['https://site.example/next'],
    ])
    expect(await provide(observeOwnApp(seen, session))).toBe(false)
    expect(await provide(observeOwnApp(seen, session))).toBe(true)
    expect(await provide(observeOwnApp(seen, session))).toBe(true)
  })

  test('the listening address taints even when the canonical address names another', async () => {
    const seen = await Effect.runPromise(Ref.make(false))
    const session = sessionRequesting([['http://127.0.0.1:4711/plan-atelier']])
    expect(await provide(observeOwnApp(seen, session))).toBe(true)
  })

  test('a file URL whose key the catalogue does not record is foreign', async () => {
    const seen = await Effect.runPromise(Ref.make(false))
    const session = sessionRequesting([['https://other.example/api/buckets/b/files/x.png']])
    expect(await provide(observeOwnApp(seen, session))).toBe(false)
  })
})

describe('a step reading kept across its confirmation', () => {
  test('the inputs and the taint the pause kept are noted again when the step resumes', async () => {
    const parkedStep = createParkedStepCell()
    const automation = { name: 'a', id: '1', parkedStep } as AutomationContext
    const before = Effect.gen(function* () {
      const seen = yield* startStepReading(automation, false, [])
      yield* Ref.set(seen, true)
      yield* noteStepFileInput({ label: 'file "contrat.pdf"', key: 'contrat.pdf' })
      yield* keepStepReading(automation, seen, sessionRequesting([]))
    })
    await provide(tallyStepFileInputs(before))
    const after = Effect.gen(function* () {
      const seen = yield* startStepReading(automation, true, [])
      return { saw: yield* Ref.get(seen), inputs: (yield* stepFileInputs).inputs }
    })
    const resumed = await provide(tallyStepFileInputs(after))
    expect(resumed).toEqual({
      saw: true,
      inputs: [{ label: 'file "contrat.pdf"', key: 'contrat.pdf' }],
    })
    // Taken once: a later step of the run starts fresh.
    expect(parkedStep.peek()).toBeUndefined()
  })

  test('a resume that finds no kept reading starts tainted; a fresh step does not', async () => {
    const automation = {
      name: 'a',
      id: '1',
      parkedStep: createParkedStepCell(),
    } as AutomationContext
    const taint = (resuming: boolean) =>
      provide(Effect.flatMap(startStepReading(automation, resuming, []), Ref.get))
    expect(await taint(true)).toBe(true)
    expect(await taint(false)).toBe(false)
  })

  test('a fresh step allowed to open the app starts tainted', async () => {
    const automation = { name: 'a', id: '1' } as AutomationContext
    const taint = (hosts: readonly string[]) =>
      provide(Effect.flatMap(startStepReading(automation, false, hosts), Ref.get))
    expect(await taint(['partner.example', 'localhost:4711'])).toBe(true)
    expect(await taint(['partner.example'])).toBe(false)
  })
})

describe('allowedHosts naming the app', () => {
  const own = ['https://courrier.example', 'http://localhost:4711']

  test('an entry naming the app, by any name of this machine, allows it', () => {
    expect(allowsOwnAddress(['localhost:4711'], own)).toBe(true)
    expect(allowsOwnAddress(['127.0.0.1:4711'], own)).toBe(true)
    expect(allowsOwnAddress(['[::1]:4711'], own)).toBe(true)
    expect(allowsOwnAddress(['courrier.example'], own)).toBe(true)
    expect(allowsOwnAddress(['COURRIER.example'], own)).toBe(true)
  })

  test('a wildcard covering the app allows it', () => {
    expect(allowsOwnAddress(['*.example'], own)).toBe(true)
    expect(allowsOwnAddress(['*.localhost:4711'], own)).toBe(true)
  })

  test('a name written with its final dot names the same host', () => {
    expect(allowsOwnAddress(['localhost.:4711'], own)).toBe(true)
    expect(allowsOwnAddress(['courrier.example.'], own)).toBe(true)
    expect(allowsOwnAddress(['COURRIER.EXAMPLE.'], own)).toBe(true)
    expect(isOnOwnOrigin('http://localhost.:4711/plan', own)).toBe(true)
    expect(isOnOwnOrigin('https://courrier.example./plan', own)).toBe(true)
  })

  test('every spelling of a loopback address allows it', () => {
    for (const entry of [
      '127.1:4711',
      '0x7f.1:4711',
      '[0:0:0:0:0:0:0:1]:4711',
      '[::ffff:7f00:1]:4711',
    ]) {
      expect(allowsOwnAddress([entry], own)).toBe(true)
    }
  })

  test('another site, or the app on another port, does not', () => {
    expect(allowsOwnAddress(['partner.example'], own)).toBe(false)
    expect(allowsOwnAddress(['localhost:4712'], own)).toBe(false)
    expect(allowsOwnAddress(['courrier.example:8443'], own)).toBe(false)
    expect(allowsOwnAddress([], own)).toBe(false)
  })

  test('a server listening on every address owns each address literal on its port', () => {
    expect(allowsOwnAddress(['192.168.1.20:4711'], ['http://0.0.0.0:4711'])).toBe(true)
    expect(allowsOwnAddress(['192.168.1.20:4712'], ['http://0.0.0.0:4711'])).toBe(false)
  })
})

describe('the addresses of this machine', () => {
  test('every loopback and unspecified spelling is the listening address', () => {
    const own = ['https://courrier.example', 'http://localhost:4711']
    for (const host of ['127.0.0.2', '0.0.0.0', '[::]', '[::ffff:127.0.0.1]', 'app.localhost']) {
      expect(isOnOwnOrigin(`http://${host}:4711/plan`, own)).toBe(true)
    }
    expect(isOnOwnOrigin('https://courrier.example:443/x', own)).toBe(true)
    expect(isOnOwnOrigin('http://10.0.0.5:4711/plan', own)).toBe(false)
  })

  test('a server listening on every address answers on any address literal of its port', () => {
    const own = ['https://courrier.example', 'http://0.0.0.0:4711']
    expect(isOnOwnOrigin('http://127.0.0.1:4711/plan', own)).toBe(true)
    expect(isOnOwnOrigin('http://172.17.0.2:4711/plan', own)).toBe(true)
    expect(isOnOwnOrigin('http://[fd00::2]:4711/plan', own)).toBe(true)
    expect(isOnOwnOrigin('http://172.17.0.2:8080/plan', own)).toBe(false)
    expect(isOnOwnOrigin('http://intranet.example:4711/plan', own)).toBe(false)
  })
})
