#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Base Image Digest Freshness — is the Dockerfile's digest-pinned base image
 * still current enough?
 *
 * ## Why
 *
 * The release Dockerfile pins its base by digest
 * (`FROM debian:trixie-slim@sha256:…`). A digest pin is reproducible and never
 * moves by itself: Debian's security rebuilds of the tag never reach the image
 * until someone re-pins by hand, and nothing said how old the pin was. This
 * script turns an old pin into a visible finding.
 *
 * ## Policy
 *
 * A pin is STALE when BOTH hold:
 *
 *   1. the tag's current digest on the registry is no longer the pinned one, and
 *   2. the pinned image was built more than {@link MAX_AGE_DAYS} days ago (the
 *      `created` date of its linux/amd64 image config).
 *
 * A pin the tag still points at is FRESH at any age (nothing newer exists). A
 * superseded pin younger than the limit is FRESH too: Debian rebuilds slim
 * roughly monthly, and re-pinning on every rebuild is churn, not security.
 *
 * ## Outcomes and exit codes
 *
 *   - FRESH: exit 0, prints the pinned digest and its age.
 *   - STALE: exit 1, prints the current digest to re-pin to and the procedure.
 *   - COULD NOT CHECK (registry unreachable, unexpected response, a non-Docker
 *     Hub image): exit 0 — fail OPEN — but LOUD: a `::warning::` line and
 *     "checked nothing", never a silent pass.
 *   - A `FROM` line with no digest: exit 1 (an unpinned base is the defect the
 *     pin exists to prevent).
 *
 * It needs registry network, so it is NOT a drift check: the weekly
 * `.github/workflows/base-image-digest.yml` runs it. It opens nothing and edits
 * nothing; a stale pin fails that job with the new digest in its log.
 *
 * Usage: bun run scripts/release/check-base-image-digest.ts [--dockerfile <path>]
 *
 * Re-pin procedure: `docs/infrastructure/release/base-image-digest.md`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Days a superseded pin may age before it is stale. */
export const MAX_AGE_DAYS = 30

const DAY_MS = 86_400_000
const TIMEOUT_MS = 15_000

export const MANIFEST_ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ')

/** One `FROM` reference. `digest` is undefined when the line is unpinned. */
export interface FromRef {
  readonly line: number
  readonly image: string
  readonly tag: string
  readonly digest: string | undefined
}

/** Parse every `FROM` of a Dockerfile (an `AS name` and `--platform` are ignored). Pure. */
export const parseFromLines = (dockerfile: string): readonly FromRef[] =>
  dockerfile.split('\n').flatMap((raw, index) => {
    const match = /^\s*FROM\s+(?:--\S+\s+)*(\S+)/i.exec(raw)
    if (match === null) return []
    const reference = match[1] ?? ''
    const [nameTag, digest] = reference.split('@') as [string, string | undefined]
    const colon = nameTag.lastIndexOf(':')
    const slash = nameTag.lastIndexOf('/')
    const hasTag = colon > slash
    return [
      {
        line: index + 1,
        image: hasTag ? nameTag.slice(0, colon) : nameTag,
        tag: hasTag ? nameTag.slice(colon + 1) : 'latest',
        digest,
      },
    ]
  })

/** The Docker Hub repository path of an image, or undefined for another registry. Pure. */
export const dockerHubRepository = (image: string): string | undefined => {
  const parts = image.split('/')
  const first = parts[0] ?? ''
  const hasRegistry =
    parts.length > 1 && (first.includes('.') || first.includes(':') || first === 'localhost')
  if (hasRegistry && first !== 'docker.io' && first !== 'registry-1.docker.io') return undefined
  const path = hasRegistry ? parts.slice(1) : parts
  return path.length === 1 ? `library/${path[0] ?? ''}` : path.join('/')
}

export type Verdict =
  | {
      readonly kind: 'fresh'
      readonly ref: FromRef
      readonly ageDays: number
      readonly current: string
    }
  | {
      readonly kind: 'stale'
      readonly ref: FromRef
      readonly ageDays: number
      readonly current: string
    }
  | { readonly kind: 'unpinned'; readonly ref: FromRef }
  | { readonly kind: 'unchecked'; readonly ref: FromRef; readonly reason: string }

/** The policy itself. Pure. */
export const judge = (
  ref: FromRef & { readonly digest: string },
  current: string,
  created: Date,
  now: Date
): Verdict => {
  const ageDays = Math.floor((now.getTime() - created.getTime()) / DAY_MS)
  const stale = current !== ref.digest && ageDays > MAX_AGE_DAYS
  return { kind: stale ? 'stale' : 'fresh', ref, ageDays, current }
}

/** The registry reads the check needs, injectable for tests. */
export interface Registry {
  /** The digest the tag currently resolves to. */
  readonly currentDigest: (repository: string, tag: string) => Promise<string>
  /** When the image behind a digest was built (its linux/amd64 config `created`). */
  readonly created: (repository: string, digest: string) => Promise<Date>
}

const getJson = async (url: string, headers: Record<string, string>): Promise<Response> => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res
}

/** An anonymous pull token for one Docker Hub repository. */
const pullToken = async (repository: string): Promise<string> => {
  const res = await getJson(
    `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repository}:pull`,
    {}
  )
  const body = (await res.json()) as { readonly token?: string }
  if (typeof body.token !== 'string') throw new TypeError('auth.docker.io returned no token')
  return body.token
}

/** One manifest (or index) by tag or digest, with the digest the registry reports. */
const fetchManifest = async (repository: string, reference: string, accept: string) => {
  const res = await getJson(
    `https://registry-1.docker.io/v2/${repository}/manifests/${reference}`,
    {
      Authorization: `Bearer ${await pullToken(repository)}`,
      Accept: accept,
    }
  )
  return { digest: res.headers.get('docker-content-digest'), body: (await res.json()) as unknown }
}

/** Docker Hub's registry API (anonymous pull token per repository). */
export const dockerHubRegistry = (): Registry => {
  return {
    currentDigest: async (repository, tag) => {
      const { digest } = await fetchManifest(repository, tag, MANIFEST_ACCEPT)
      if (digest === null || !digest.startsWith('sha256:')) {
        throw new Error('the registry returned no Docker-Content-Digest')
      }
      return digest
    },
    created: async (repository, digest) => {
      const { body } = await fetchManifest(repository, digest, MANIFEST_ACCEPT)
      const index = body as {
        readonly manifests?: readonly {
          readonly digest: string
          readonly platform?: { readonly os?: string; readonly architecture?: string }
        }[]
        readonly config?: { readonly digest: string }
      }
      const platformDigest = index.manifests?.find(
        (m) => m.platform?.os === 'linux' && m.platform.architecture === 'amd64'
      )?.digest
      const image =
        platformDigest === undefined
          ? index
          : ((await fetchManifest(repository, platformDigest, MANIFEST_ACCEPT))
              .body as typeof index)
      const configDigest = image.config?.digest
      if (configDigest === undefined) throw new Error('no image config in the manifest')
      const res = await getJson(
        `https://registry-1.docker.io/v2/${repository}/blobs/${configDigest}`,
        {
          Authorization: `Bearer ${await pullToken(repository)}`,
        }
      )
      const created = new Date(((await res.json()) as { readonly created?: string }).created ?? '')
      if (Number.isNaN(created.getTime()))
        throw new TypeError('the image config has no created date')
      return created
    },
  }
}

/** Check every `FROM` of a Dockerfile. Never throws on a registry failure: that is `unchecked`. */
export const checkDockerfile = async (
  dockerfile: string,
  registry: Registry,
  now: Date
): Promise<readonly Verdict[]> => {
  const refs = parseFromLines(dockerfile)
  return Promise.all(
    refs.map(async (ref): Promise<Verdict> => {
      if (ref.digest === undefined) return { kind: 'unpinned', ref }
      const repository = dockerHubRepository(ref.image)
      if (repository === undefined) {
        return { kind: 'unchecked', ref, reason: 'not a Docker Hub image; no resolver for it' }
      }
      try {
        const [current, created] = await Promise.all([
          registry.currentDigest(repository, ref.tag),
          registry.created(repository, ref.digest),
        ])
        return judge({ ...ref, digest: ref.digest }, current, created, now)
      } catch (error) {
        return {
          kind: 'unchecked',
          ref,
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    })
  )
}

/** Render the verdicts and the exit code. Pure. */
export const render = (
  verdicts: readonly Verdict[]
): { readonly code: number; readonly lines: readonly string[] } => {
  if (verdicts.length === 0) {
    return {
      code: 1,
      lines: ['::error::Base Image Digest: no FROM line found — nothing to check.'],
    }
  }
  const lines = verdicts.flatMap((v): readonly string[] => {
    const name = `${v.ref.image}:${v.ref.tag} (Dockerfile line ${v.ref.line})`
    switch (v.kind) {
      case 'fresh':
        return [
          `Base Image Digest: FRESH — ${name} pinned at ${v.ref.digest}, built ${v.ageDays} day(s) ago` +
            (v.current === v.ref.digest
              ? " (still the tag's current digest)."
              : `; the tag has moved to ${v.current}, within the ${MAX_AGE_DAYS}-day policy.`),
        ]
      case 'stale':
        return [
          `::error::Base Image Digest: STALE — ${name} pinned at ${v.ref.digest}, built ${v.ageDays} day(s) ago (policy: ${MAX_AGE_DAYS}).`,
          `  Re-pin to the tag's current digest: ${v.ref.image}:${v.ref.tag}@${v.current}`,
          '  Procedure: docs/infrastructure/release/base-image-digest.md',
        ]
      case 'unpinned':
        return [
          `::error::Base Image Digest: UNPINNED — ${name} has no @sha256 digest; pin it (docs/infrastructure/release/base-image-digest.md).`,
        ]
      case 'unchecked':
        return [
          `::warning::Base Image Digest: CHECKED NOTHING for ${name} — ${v.reason}. This is not a pass; re-run when the registry answers.`,
        ]
    }
  })
  const failed = verdicts.some((v) => v.kind === 'stale' || v.kind === 'unpinned')
  return { code: failed ? 1 : 0, lines }
}

if (import.meta.main) {
  const at = Bun.argv.indexOf('--dockerfile')
  const path =
    at === -1 ? join(import.meta.dir, '..', '..', 'Dockerfile') : (Bun.argv[at + 1] ?? '')
  const verdicts = await checkDockerfile(
    readFileSync(path, 'utf8'),
    dockerHubRegistry(),
    new Date()
  )
  const { code, lines } = render(verdicts)
  lines.forEach((line) => console.log(line))
  process.exit(code)
}
