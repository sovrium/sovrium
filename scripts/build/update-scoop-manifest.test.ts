/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Scoop manifest renderer.
 *
 * The property that matters most is the command name. Scoop names the shim it
 * puts on PATH after the `bin` entry's file unless the entry gives an alias, so
 * a bare `"bin": "sovrium-windows-x64.exe"` installs a `sovrium-windows-x64`
 * command and no `sovrium` at all. The archive layout stays as it is: the
 * executable at the zip root, under its release name.
 */

import { describe, expect, test } from 'bun:test'
import { renderScoopManifest } from './update-scoop-manifest'

const SHA = 'a'.repeat(64)

interface ScoopManifest {
  readonly version: string
  readonly bin: unknown
  readonly architecture: { readonly '64bit': { readonly url: string; readonly hash: string } }
  readonly autoupdate: {
    readonly architecture: {
      readonly '64bit': { readonly url: string; readonly hash: { readonly url: string } }
    }
  }
}

const render = (options: { readonly url?: string } = {}): ScoopManifest =>
  JSON.parse(renderScoopManifest({ version: '1.2.3', sha256: SHA, ...options })) as ScoopManifest

describe('renderScoopManifest', () => {
  test('the shim is named sovrium, aliasing the executable at the archive root', () => {
    expect(render().bin).toEqual([['sovrium-windows-x64.exe', 'sovrium']])
  })

  test('pins the version, the release archive and its sha256', () => {
    const manifest = render()
    expect(manifest.version).toBe('1.2.3')
    expect(manifest.architecture['64bit']).toEqual({
      url: 'https://github.com/sovrium/sovrium/releases/download/v1.2.3/sovrium-1.2.3-windows-x64.zip',
      hash: `sha256:${SHA}`,
    })
  })

  test('autoupdate keeps naming the per-version .sha256, so Scoop never regenerates a hashless manifest', () => {
    const auto = render().autoupdate.architecture['64bit']
    expect(auto.url).toBe(
      'https://github.com/sovrium/sovrium/releases/download/v$version/sovrium-$version-windows-x64.zip'
    )
    expect(auto.hash.url).toBe(
      'https://github.com/sovrium/sovrium/releases/download/v$version/sovrium-$version-windows-x64.sha256'
    )
  })

  test('an archive URL override replaces the download URL only (local smoke installs)', () => {
    const local = render({ url: 'http://127.0.0.1:8765/sovrium-1.2.3-windows-x64.zip' })
    const published = render()
    expect(local.architecture['64bit']).toEqual({
      url: 'http://127.0.0.1:8765/sovrium-1.2.3-windows-x64.zip',
      hash: `sha256:${SHA}`,
    })
    expect({ ...local, architecture: undefined }).toEqual({ ...published, architecture: undefined })
  })

  test('refuses a sha256 that is not 64 hex characters', () => {
    expect(() =>
      renderScoopManifest({ version: '1.2.3', sha256: 'CHECKSUM_NOT_AVAILABLE' })
    ).toThrow()
    expect(() => renderScoopManifest({ version: '1.2.3', sha256: 'abc' })).toThrow()
  })
})
