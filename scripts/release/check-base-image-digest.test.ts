/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_AGE_DAYS,
  checkDockerfile,
  dockerHubRepository,
  parseFromLines,
  render,
  type Registry,
} from './check-base-image-digest'

const PINNED = `sha256:${'a'.repeat(64)}`
const NEWER = `sha256:${'b'.repeat(64)}`
const NOW = new Date('2026-11-02T00:00:00Z')
const daysAgo = (n: number): Date => new Date(NOW.getTime() - n * 86_400_000)
const DOCKERFILE = `# base\nFROM debian:trixie-slim@${PINNED}\nRUN true\n`

const registry = (current: string, created: Date): Registry => ({
  currentDigest: async () => current,
  created: async () => created,
})

describe('parseFromLines', () => {
  test('reads image, tag, digest and line; ignores --platform and AS', () => {
    expect(
      parseFromLines(`FROM --platform=linux/amd64 debian:trixie-slim@${PINNED} AS base\nFROM node`)
    ).toEqual([
      { line: 1, image: 'debian', tag: 'trixie-slim', digest: PINNED },
      { line: 2, image: 'node', tag: 'latest', digest: undefined },
    ])
  })
})

describe('dockerHubRepository', () => {
  test('official, namespaced, docker.io-prefixed and foreign registries', () => {
    expect(dockerHubRepository('debian')).toBe('library/debian')
    expect(dockerHubRepository('pgvector/pgvector')).toBe('pgvector/pgvector')
    expect(dockerHubRepository('docker.io/debian')).toBe('library/debian')
    expect(dockerHubRepository('ghcr.io/owner/image')).toBeUndefined()
  })
})

describe('checkDockerfile + render', () => {
  test('a pin that is still the current digest passes and prints digest and age', async () => {
    const out = render(await checkDockerfile(DOCKERFILE, registry(PINNED, daysAgo(90)), NOW))
    expect(out.code).toBe(0)
    expect(out.lines.join('\n')).toContain(PINNED)
    expect(out.lines.join('\n')).toContain('90 day(s) ago')
    expect(out.lines.join('\n')).toContain('FRESH')
  })

  test('a superseded pin inside the policy is fresh', async () => {
    const out = render(
      await checkDockerfile(DOCKERFILE, registry(NEWER, daysAgo(MAX_AGE_DAYS)), NOW)
    )
    expect(out.code).toBe(0)
  })

  test('a superseded pin older than the policy is stale and names the current digest', async () => {
    const out = render(
      await checkDockerfile(DOCKERFILE, registry(NEWER, daysAgo(MAX_AGE_DAYS + 1)), NOW)
    )
    expect(out.code).toBe(1)
    expect(out.lines.join('\n')).toContain('STALE')
    expect(out.lines.join('\n')).toContain(`debian:trixie-slim@${NEWER}`)
  })

  test('an unreachable registry checks nothing, loudly, and fails open', async () => {
    const down: Registry = {
      currentDigest: async () => {
        throw new Error('fetch failed')
      },
      created: async () => daysAgo(1),
    }
    const out = render(await checkDockerfile(DOCKERFILE, down, NOW))
    expect(out.code).toBe(0)
    expect(out.lines.join('\n')).toContain('::warning::')
    expect(out.lines.join('\n')).toContain('CHECKED NOTHING')
  })

  test('a FROM line without a digest fails', async () => {
    const out = render(
      await checkDockerfile('FROM debian:trixie-slim\n', registry(PINNED, NOW), NOW)
    )
    expect(out.code).toBe(1)
    expect(out.lines.join('\n')).toContain('UNPINNED')
  })

  test('a Dockerfile with no FROM fails', async () => {
    expect(render(await checkDockerfile('RUN true\n', registry(PINNED, NOW), NOW)).code).toBe(1)
  })
})
