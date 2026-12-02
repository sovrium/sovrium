/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Deferred, Effect, Layer } from 'effect'
import {
  SecretStore,
  SecretStoreError,
  type SecretRead,
} from '@/application/ports/services/secret-store'
import { guardedFetch, guardedText } from '@/infrastructure/egress/guarded-fetch'
import { storeAnswer, storeRequest } from './secret-store-requests'
import type { SecretStoreConfig } from '@/domain/models/process-env/secret-store'

/**
 * The secret store, read through the guarded egress.
 *
 * Every read: one deadline for the whole request, resolve and body included
 * (`SECRETS_TIMEOUT_MS`); the answer cut at 64 KiB; no redirect followed, since
 * the request carries the operator's credential; the address judged as any
 * host is, the operator's private-network allowances applying. The store's
 * answer is never logged, never put on a span and never quoted in an error.
 *
 * A successful read is kept in this process's memory for the store's cache
 * period, per store and path, at most {@link MAX_CACHED_SECRETS} of them; a
 * failed read keeps nothing. The cache lives as long as the layer: emptied
 * when the server's runtime is released. Concurrent runs missing the cache
 * for one path wait on one read (single flight): its answer, or its failure,
 * answers each of them. The read runs on its own, so a run stopped while
 * waiting (a cancellation, a timeout) leaves it going for the others.
 */

/** The most bytes of an answer read: a secret is small. */
const ANSWER_MAX_BYTES = 64 * 1024

/** The most secrets kept at once; the oldest goes first. */
export const MAX_CACHED_SECRETS = 1000

interface Cached {
  readonly read: SecretRead
  readonly until: number
}

/** The cache key: the store's own address and namespace, then the path. */
const cacheKey = (store: SecretStoreConfig, path: string): string =>
  store.provider === 'vault'
    ? `vault ${store.address} ${store.namespace ?? ''} ${store.mount} ${path}`
    : `aws ${store.endpoint} ${store.region} ${store.accessKeyId} ${path}`

const send = (store: SecretStoreConfig, path: string) =>
  Effect.gen(function* () {
    const request = storeRequest(store, path, Date.now())
    const sent = yield* Effect.tryPromise({
      try: () =>
        guardedFetch(
          request.url,
          {
            method: request.method,
            headers: request.headers,
            ...(request.body === undefined ? {} : { body: request.body }),
          },
          {
            timeoutMs: store.timeoutMs,
            wholeDeadline: true,
            maxBodyBytes: ANSWER_MAX_BYTES,
            followRedirects: false,
            credentialHeaders: request.credentialHeaders,
          }
        ),
      // The transport's own error may quote the address; the reason stays generic.
      catch: () =>
        new SecretStoreError({
          reason: `the store did not answer within ${String(store.timeoutMs)} ms or could not be reached`,
        }),
    })
    // One message for an address that does not resolve, is private or is refused.
    if (!sent.ok) {
      return yield* new SecretStoreError({ reason: 'the store address was refused' })
    }
    if (sent.response.truncated) {
      return yield* new SecretStoreError({ reason: 'the store answered more than 64 KiB' })
    }
    const answer = storeAnswer(store, sent.response.status, guardedText(sent.response))
    return 'error' in answer ? yield* new SecretStoreError({ reason: answer.error }) : answer
  })

/** Keep `read` until `until`, dropping the expired entries and then the oldest past the bound. */
const remember = (cache: Map<string, Cached>, key: string, entry: Cached, now: number): void => {
  cache.delete(key)
  ;[...cache].filter(([, held]) => held.until <= now).forEach(([stale]) => cache.delete(stale))
  if (cache.size >= MAX_CACHED_SECRETS) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, entry)
}

export const SecretStoreLive = Layer.effect(
  SecretStore,
  Effect.gen(function* () {
    const cache = yield* Effect.acquireRelease(
      Effect.sync(() => new Map<string, Cached>()),
      (held) => Effect.sync(() => held.clear())
    )
    // The reads are forked into the layer's scope: closing it stops any still going.
    const scope = yield* Effect.scope
    const inflight = new Map<string, Deferred.Deferred<SecretRead, SecretStoreError>>()
    /**
     * The one read of `key` every concurrent miss waits on. The first miss
     * starts it in a fiber of its own, then waits as the others do: a caller
     * interrupted while waiting stops waiting, never the read the others need.
     */
    const readOnce = (store: SecretStoreConfig, path: string, key: string, now: number) =>
      Effect.gen(function* () {
        const waiting = inflight.get(key)
        if (waiting !== undefined) return yield* Deferred.await(waiting)
        const deferred = yield* Deferred.make<SecretRead, SecretStoreError>()
        inflight.set(key, deferred)
        yield* send(store, path).pipe(
          Effect.tap((read) =>
            Effect.sync(() => {
              if (store.cacheSeconds > 0) {
                remember(cache, key, { read, until: now + store.cacheSeconds * 1000 }, now)
              }
            })
          ),
          Effect.onExit((exit) =>
            Effect.andThen(
              Effect.sync(() => inflight.delete(key)),
              Deferred.done(deferred, exit)
            )
          ),
          Effect.forkIn(scope)
        )
        return yield* Deferred.await(deferred)
      })
    return {
      read: (store: SecretStoreConfig, path: string) =>
        Effect.gen(function* () {
          const key = cacheKey(store, path)
          const now = Date.now()
          const held = cache.get(key)
          if (held !== undefined && held.until > now) return held.read
          cache.delete(key)
          return yield* readOnce(store, path, key, now)
        }).pipe(Effect.withSpan('secrets.read', { attributes: { provider: store.provider } })),
    }
  })
)
