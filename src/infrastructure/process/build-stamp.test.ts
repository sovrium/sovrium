/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  compiledBuildStamp,
  computeBuildStamp,
  devStampNotice,
  formatBuildStamp,
  getBuildStamp,
  isDevStamp,
  isReleaseBuild,
  readGitSignals,
} from './build-stamp'
import { SOVRIUM_PACKAGE_ROOT } from './package-paths'
import { getSovriumVersionSync } from './version'

const base = { version: '0.44.0', tagsAtHead: [], shortSha: 'abc1234' } as const

describe('compiledBuildStamp', () => {
  test('a run from source carries no compiled stamp, so asking spawns nothing', () => {
    expect(compiledBuildStamp()).toBeUndefined()
  })
})

describe('isReleaseBuild', () => {
  test('the release workflow on the v<version> tag is a release', () => {
    expect(isReleaseBuild({ ...base, refType: 'tag', refName: 'v0.44.0' })).toBe(true)
  })

  test('a checkout whose HEAD carries the v<version> tag is a release', () => {
    expect(isReleaseBuild({ ...base, tagsAtHead: ['latest', 'v0.44.0'] })).toBe(true)
  })

  test('another tag, a branch ref, or no tag at all is not', () => {
    expect(isReleaseBuild({ ...base, tagsAtHead: ['v0.43.1'] })).toBe(false)
    expect(isReleaseBuild({ ...base, refType: 'tag', refName: 'v0.43.1' })).toBe(false)
    expect(isReleaseBuild({ ...base, refType: 'branch', refName: 'v0.44.0' })).toBe(false)
    expect(isReleaseBuild(base)).toBe(false)
  })
})

describe('formatBuildStamp', () => {
  test('a release build stamps exactly the version', () => {
    expect(formatBuildStamp({ ...base, tagsAtHead: ['v0.44.0'] })).toBe('0.44.0')
  })

  test('any other build stamps <version>-dev+<short sha>', () => {
    expect(formatBuildStamp(base)).toBe('0.44.0-dev+abc1234')
  })

  test('an unreadable commit still never stamps the plain version', () => {
    expect(formatBuildStamp({ ...base, shortSha: undefined })).toBe('0.44.0-dev')
  })
})

describe('isDevStamp and its notice', () => {
  test('tells a dev stamp from a release one', () => {
    expect(isDevStamp('0.44.0-dev+abc1234')).toBe(true)
    expect(isDevStamp('0.44.0-dev')).toBe(true)
    expect(isDevStamp('0.44.0')).toBe(false)
    expect(isDevStamp('1.0.0-rc.1')).toBe(false)
  })

  test('the notice is one line naming the stamp, and says when the commit is unknown', () => {
    expect(devStampNotice('0.44.0-dev+abc1234')).toContain('0.44.0-dev+abc1234')
    expect(devStampNotice('0.44.0-dev')).toContain('could not be read')
    expect(devStampNotice('0.44.0-dev+abc1234')).not.toContain('\n')
  })
})

describe('reading the checkout', () => {
  test('a directory that is not the top of a checkout yields nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-build-stamp-'))
    try {
      expect(readGitSignals(dir)).toBeUndefined()
      expect(computeBuildStamp('1.2.3', dir, {})).toBe('1.2.3-dev')
      expect(
        computeBuildStamp('1.2.3', dir, { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.2.3' })
      ).toBe('1.2.3')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a subdirectory of a checkout is not mistaken for its top', () => {
    expect(readGitSignals(join(SOVRIUM_PACKAGE_ROOT, 'src'))).toBeUndefined()
  })

  // Up to six synchronous git spawns (three in `readGitSignals`, three more when
  // `getBuildStamp` is not memoised yet), each capped at 5 s by the module. Under
  // a loaded machine in this partial clone they outlast Bun's 5 s default, so the
  // test's own budget is the sum of those caps: a git that answers slowly is not
  // a wrong stamp, and both stamp shapes are still asserted.
  test('a source run stamps this checkout, never the bare version unless HEAD is its tag', () => {
    const version = getSovriumVersionSync()
    const signals = readGitSignals(SOVRIUM_PACKAGE_ROOT)
    const stamp = getBuildStamp()
    if (signals?.tagsAtHead.includes(`v${version}`) === true) {
      expect(stamp).toBe(version)
    } else {
      expect(stamp.startsWith(`${version}-dev`)).toBe(true)
      expect(isDevStamp(stamp)).toBe(true)
    }
  }, 30_000)
})
