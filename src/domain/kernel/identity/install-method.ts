/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { packageManagerOfExecPath } from '../url/package-manager-install'

/**
 * How Sovrium was installed. Determines what `sovrium update` actually does.
 */
export type InstallMethod = 'binary' | 'homebrew' | 'docker' | 'scoop' | 'desktop'

/**
 * `desktop` is a RECOGNISED value, not a fall-through.
 *
 * The Sovrium app supervises this binary as a sidecar and carries its own
 * signed updater, so it sets the marker and the binary declines. Leaving the
 * value unrecognised would send it to `detectInstallMethod`'s heuristics, which
 * would answer `binary` and have the sidecar replace itself underneath the
 * shell that launched it — a mismatched pair being the failure the marker
 * exists to prevent.
 */
const INSTALL_METHODS = ['binary', 'homebrew', 'docker', 'scoop', 'desktop'] as const

const isInstallMethod = (value: string | undefined): value is InstallMethod =>
  value !== undefined && (INSTALL_METHODS as readonly string[]).includes(value)

/**
 * What install-method detection reads from the running process.
 *
 * Passed in rather than read inside so every branch is testable with plain
 * values — no module mocking, no real Cellar or Scoop directory on the runner.
 */
export interface InstallMethodProbe {
  /** Absolute path of THIS binary (`process.execPath`). */
  readonly execPath: string
  /** The `SOVRIUM_INSTALL_METHOD` marker or override, if any. */
  readonly override: string | undefined
}

/**
 * Classify an install from what the process can see about itself.
 *
 * Package managers are recognised from THIS binary's path, never from the
 * environment. A manager's variables are exported into every shell of every
 * user who has it installed — `brew shellenv` sets `HOMEBREW_PREFIX` on any Mac
 * with Homebrew, and a Scoop-aware shell carries `SCOOP` — so reading them
 * misfiles a binary the install script put in `~/.sovrium/bin` and sends
 * `sovrium update` to a package manager that never installed it.
 *
 * The path layouts themselves (Homebrew's Cellar, Scoop's `apps` tree) are
 * recognised in one place, {@link packageManagerOfExecPath}, which the bug
 * report's install channel reads too.
 *
 * A container is NOT inferred. `/.dockerenv` is wrong in both directions: an
 * install-script binary inside a devcontainer or CI job has it, and would be
 * told to `docker pull` an image it never came from; the official image under
 * Podman or Kubernetes lacks it, and would try to overwrite
 * `/usr/local/bin/sovrium` as its non-root user. The official image declares
 * itself instead — its `Dockerfile` sets `SOVRIUM_INSTALL_METHOD=docker`, the
 * same explicit marker the desktop app sets for its sidecar.
 */
export const classifyInstallMethod = (probe: Readonly<InstallMethodProbe>): InstallMethod => {
  if (isInstallMethod(probe.override)) return probe.override

  return packageManagerOfExecPath(probe.execPath) ?? 'binary'
}

/** The command that pulls the official image; a container cannot replace its own. */
export const DOCKER_PULL_COMMAND = 'docker pull ghcr.io/sovrium/sovrium:latest'

/**
 * What upgrades each kind of install, as a reader is told to do it: the one
 * place these spellings live. The release status, a server's notice, the console
 * and the weekly email print it; `sovrium update` runs the package-manager ones.
 *
 * Homebrew is qualified with the tap (`sovrium/tap/sovrium`): Sovrium ships
 * from a Homebrew tap, not core, and `brew upgrade` does not auto-tap a
 * qualified name the way `brew install` does; it fails with "requires the tap
 * sovrium/tap" when the tap is absent. A Cellar binary was put there by
 * `brew install sovrium/tap/sovrium`, which tapped it.
 */
const UPGRADE_INSTRUCTIONS: Readonly<Record<InstallMethod, string>> = {
  binary: 'sovrium update',
  homebrew: 'brew upgrade sovrium/tap/sovrium',
  scoop: 'scoop update sovrium',
  docker: DOCKER_PULL_COMMAND,
  desktop: 'open the Sovrium app and use its update check.',
}

/** How a reader upgrades this kind of install, printed after `To upgrade: ` and never run. */
export const upgradeInstructionFor = (method: InstallMethod): string => UPGRADE_INSTRUCTIONS[method]

/**
 * The package-manager command that updates a managed install, or undefined
 * when the install manages its own binary (raw binary, docker, desktop).
 */
export const packageManagerUpdateCommand = (
  method: InstallMethod
): readonly string[] | undefined => {
  if (method === 'homebrew') return UPGRADE_INSTRUCTIONS.homebrew.split(' ')
  // `scoop` is a PowerShell function, so it cannot be spawned as a bare exe.
  if (method === 'scoop') {
    return ['powershell', '-NoProfile', '-Command', UPGRADE_INSTRUCTIONS.scoop]
  }
  return undefined
}

/**
 * Whether a server of this install checks for releases at all.
 *
 * True where an operator can act on the answer: `binary` (self-replace), the
 * two package managers, and `docker`, whose container log and console are where
 * a server's operator looks (the answer names `docker pull`). `desktop` stays
 * excluded: the Sovrium app owns its updates and shows them itself, and telling
 * its user to run a command that declines teaches them to ignore notices.
 *
 * A named predicate rather than an inline condition so the table can be pinned
 * by a test: adding a member to {@link InstallMethod} must be a deliberate
 * decision about the check, not an omission nobody sees for a release.
 */
export const checksForReleases = (method: InstallMethod): boolean => method !== 'desktop'
