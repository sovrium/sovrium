/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packageLinkOf, placedPackageDir, servePackage } from './desktop-package-server'
import { sovriumArgv } from './spawn-sovrium'

/** Run the engine to its end without blocking this process, which serves the package. */
const engine = async (
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): Promise<{ readonly status: number; readonly stdout: string; readonly stderr: string }> => {
  const [command, rest] = sovriumArgv(args)
  const child = Bun.spawn([command, ...rest], { env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { status, stdout, stderr }
}

// Packing and two engine runs: generous, as the machine may be loaded.
setDefaultTimeout(180_000)

describe('a package link for the desktop tier', () => {
  test('the link carries the https address encoded, as a person would open it', () => {
    expect(packageLinkOf('https://127.0.0.1:4443/atelier.tar.gz')).toBe(
      'sovrium://new?bundle=https%3A%2F%2F127.0.0.1%3A4443%2Fatelier.tar.gz'
    )
  })

  test('only a placed app, named by its folder, is packed', () => {
    expect(placedPackageDir('atelier-lune-with-samples')).toEndWith(
      join('desktop-packages', 'atelier-lune-with-samples')
    )
    expect(() => placedPackageDir('../desktop-exports')).toThrow('folder name')
    expect(() => placedPackageDir('no-such-app')).toThrow('no app at')
  })

  test('the placed app is packed with its sample data, served over https, and inspected by the engine', async () => {
    // GIVEN: Atelier Lune's package, served for one launch
    const served = servePackage('atelier-lune-with-samples')
    const temp = mkdtempSync(join(tmpdir(), 'sovrium-package-inspect-'))
    try {
      const address = decodeURIComponent(served.link.replace('sovrium://new?bundle=', ''))
      expect(address).toStartWith('https://127.0.0.1:')
      // WHEN: the engine inspects it with what the launch's environment adds
      const inspect = ['init', '--from-bundle', address, '--inspect']
      const inspected = await engine(inspect, { ...process.env, ...served.env, TMPDIR: temp })
      // THEN: it reads the package, which holds sample data and no code
      expect(inspected.status, `${inspected.stdout}${inspected.stderr}`).toBe(0)
      const line = inspected.stdout.trim().split('\n').at(-1) ?? '{}'
      const inspection = JSON.parse(line) as {
        readonly name: string
        readonly containsDemoData: boolean
        readonly containsCode: readonly string[]
        readonly file: string
      }
      expect(inspection.name).toBe('atelier-lune')
      expect(inspection.containsDemoData).toBe(true)
      expect(inspection.containsCode).toEqual([])
      expect(readFileSync(inspection.file).byteLength).toBeGreaterThan(0)
      expect(served.downloads()).toBe(1)
      // AND: without the launch's certificate authority, the same address is refused
      const refused = await engine(inspect, {
        ...process.env,
        NODE_EXTRA_CA_CERTS: undefined,
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
        TMPDIR: temp,
      })
      expect(refused.status).not.toBe(0)
    } finally {
      served.close()
      rmSync(temp, { recursive: true, force: true })
    }
    // AND: closing removes the package and its certificate
    expect(existsSync(served.env.NODE_EXTRA_CA_CERTS ?? '/')).toBe(false)
  })
})
