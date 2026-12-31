/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { detectInstallMethod } from './install-method'

describe('install-method detection', () => {
  const saved: string | undefined = process.env.SOVRIUM_INSTALL_METHOD

  beforeEach(() => {
    delete process.env.SOVRIUM_INSTALL_METHOD
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.SOVRIUM_INSTALL_METHOD
    else process.env.SOVRIUM_INSTALL_METHOD = saved
  })

  test('SOVRIUM_INSTALL_METHOD=desktop is recognised rather than falling through', () => {
    // The whole point of the marker: an UNRECOGNISED value is ignored and
    // detection runs, which on a developer machine answers `binary` and has the
    // sidecar replace itself underneath the shell supervising it.
    process.env.SOVRIUM_INSTALL_METHOD = 'desktop'
    expect(detectInstallMethod()).toBe('desktop')
  })

  test('an unrecognised value still falls through to detection', () => {
    // `npm` is the worked case — the package is retired, so the value is simply
    // not a method any more and must not become one by accident.
    process.env.SOVRIUM_INSTALL_METHOD = 'npm'
    expect(detectInstallMethod()).not.toBe('npm')
  })
})

describe('the official Docker image', () => {
  test('declares its install method, since nothing infers a container', async () => {
    // Without the marker the image falls through to `binary` and tries to
    // overwrite `/usr/local/bin/sovrium` as its non-root user.
    const dockerfile = await Bun.file(new URL('../../../Dockerfile', import.meta.url)).text()
    expect(dockerfile).toMatch(/^ENV SOVRIUM_INSTALL_METHOD=docker$/m)
  })
})
