/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checksForReleases,
  classifyInstallMethod,
  packageManagerUpdateCommand,
  upgradeInstructionFor,
  type InstallMethod,
  type InstallMethodProbe,
} from './install-method'

/** An install-script binary with no override, varied one field at a time. */
const probe = (overrides: Partial<InstallMethodProbe>): InstallMethodProbe => ({
  execPath: '/Users/ada/.sovrium/bin/sovrium',
  override: undefined,
  ...overrides,
})

describe('classifyInstallMethod', () => {
  test('an install-script binary is `binary`, whatever Homebrew exports into the shell', () => {
    // `brew shellenv` sets HOMEBREW_PREFIX in every shell on a Mac with
    // Homebrew, so the variable says nothing of how this binary was installed.
    // The probe carries no environment at all: nothing but the binary's own
    // path decides.
    expect(classifyInstallMethod(probe({}))).toBe('binary')
  })

  test('an Apple-silicon Homebrew formula is `homebrew`', () => {
    expect(
      classifyInstallMethod(probe({ execPath: '/opt/homebrew/Cellar/sovrium/0.29.1/bin/sovrium' }))
    ).toBe('homebrew')
  })

  test('an Intel Homebrew formula is `homebrew`', () => {
    expect(
      classifyInstallMethod(probe({ execPath: '/usr/local/Cellar/sovrium/0.29.1/bin/sovrium' }))
    ).toBe('homebrew')
  })

  test('a Linux Homebrew formula is `homebrew`', () => {
    expect(
      classifyInstallMethod(
        probe({ execPath: '/home/linuxbrew/.linuxbrew/Cellar/sovrium/0.29.1/bin/sovrium' })
      )
    ).toBe('homebrew')
  })

  test('matching the Cellar is case-insensitive', () => {
    expect(
      classifyInstallMethod(probe({ execPath: '/OPT/HOMEBREW/CELLAR/SOVRIUM/0.29.1/bin/sovrium' }))
    ).toBe('homebrew')
  })

  test('another formula in the Cellar is not Sovrium', () => {
    // A path under someone else's keg must not match on the `/cellar/` segment alone.
    expect(
      classifyInstallMethod(probe({ execPath: '/opt/homebrew/Cellar/other/1.0/bin/sovrium' }))
    ).toBe('binary')
  })

  test('a Scoop install is `scoop`', () => {
    expect(
      classifyInstallMethod(
        probe({ execPath: 'C:\\Users\\Ada\\scoop\\apps\\sovrium\\current\\sovrium.exe' })
      )
    ).toBe('scoop')
  })

  test('being inside a container does not make an install-script binary `docker`', () => {
    // A devcontainer or CI job has `/.dockerenv`, but the binary in it came from
    // the install script; telling it to `docker pull` names an image it never
    // came from. Nothing about the container is an input.
    expect(classifyInstallMethod(probe({ execPath: '/home/vscode/.sovrium/bin/sovrium' }))).toBe(
      'binary'
    )
  })

  test('the official image is `docker` through the marker its Dockerfile sets', () => {
    expect(
      classifyInstallMethod(probe({ execPath: '/usr/local/bin/sovrium', override: 'docker' }))
    ).toBe('docker')
  })

  test('a recognised override wins over the path', () => {
    expect(
      classifyInstallMethod(
        probe({ execPath: '/opt/homebrew/Cellar/sovrium/0.29.1/bin/sovrium', override: 'binary' })
      )
    ).toBe('binary')
  })

  test('an unrecognised override is ignored', () => {
    expect(
      classifyInstallMethod(
        probe({ execPath: '/usr/local/Cellar/sovrium/0.29.1/bin/sovrium', override: 'npm' })
      )
    ).toBe('homebrew')
  })
})

describe('upgrading each install', () => {
  test('the command a reader is told is the one `sovrium update` runs for a package manager', () => {
    expect(upgradeInstructionFor('homebrew')).toBe('brew upgrade sovrium/tap/sovrium')
    expect(packageManagerUpdateCommand('homebrew')).toEqual([
      'brew',
      'upgrade',
      'sovrium/tap/sovrium',
    ])
    expect(packageManagerUpdateCommand('scoop')?.at(-1)).toBe(upgradeInstructionFor('scoop'))
  })

  test('an install that manages its own binary has no package-manager command', () => {
    for (const method of ['binary', 'docker', 'desktop'] as const) {
      expect(packageManagerUpdateCommand(method)).toBeUndefined()
    }
  })
})

describe('checksForReleases', () => {
  /**
   * The full table, pinned.
   *
   * Written out member by member rather than as "everything except docker and
   * desktop", so that adding a member to `InstallMethod` fails to typecheck
   * here until somebody decides whether its servers check. A member nobody
   * decided on could show its user a notice naming a command that declines.
   */
  const expected: Readonly<Record<InstallMethod, boolean>> = {
    binary: true,
    homebrew: true,
    scoop: true,
    docker: true,
    desktop: false,
  }

  for (const [method, eligible] of Object.entries(expected) as ReadonlyArray<
    readonly [InstallMethod, boolean]
  >) {
    test(`${method} is ${eligible ? 'checked' : 'silent'}`, () => {
      expect(checksForReleases(method)).toBe(eligible)
    })
  }
})
