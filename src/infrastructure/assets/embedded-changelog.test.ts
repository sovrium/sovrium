/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { embeddedReleases, loadEmbeddedChangelog } from './embedded-changelog'

describe('embedded changelog accessor', () => {
  test('loads a payload of the embedded-changelog shape', async () => {
    const payload = await loadEmbeddedChangelog()
    expect(payload.format).toBe('sovrium-embedded-changelog')
    expect(payload.schemaVersion).toBe(1)
  })

  test('holds the release this checkout is versioned as, and every earlier one', async () => {
    const releases = await embeddedReleases()
    const { version } = (await Bun.file(
      new URL('../../../package.json', import.meta.url)
    ).json()) as { readonly version: string }
    expect(releases.length).toBeGreaterThanOrEqual(60)
    expect(releases.map((release) => release.version)).toContain(version)
    expect(new Set(releases.map((release) => release.version)).size).toBe(releases.length)
  })

  test('keeps an immutable published release exactly as it was written', async () => {
    const release = (await embeddedReleases()).find((candidate) => candidate.version === '0.27.1')
    expect(release).toEqual({
      version: '0.27.1',
      date: '2026-09-23',
      compareUrl: 'https://github.com/sovrium/sovrium/compare/v0.27.0...v0.27.1',
      sections: [
        {
          kind: 'fixes',
          heading: 'Bug Fixes',
          entries: [
            {
              scope: 'build',
              text: 'write generated import paths with forward slashes on every platform',
            },
          ],
        },
      ],
    })
  })
})
