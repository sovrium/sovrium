/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure helpers that read `docker ps` / `docker port` output for the Mailpit
 * fixture (`specs/fixtures/email.ts`).
 *
 * **Why the name is matched here, in code.** `docker ps --filter name=<x>` matches by
 * SUBSTRING (it is an unanchored regex over the name). Two worktrees whose container
 * names share a prefix — `sovrium-mailpit-auto5` and `sovrium-mailpit-auto5c` — would
 * each see the other's container: the harness would adopt a peer's Mailpit, or try to
 * create one that conflicts, and specs would fail for a reason that belongs to no
 * change. Anchoring the regex (`name=^/x$` on Docker, `name=^x$` on Podman) is
 * engine-specific, so the fixture keeps the filter only to narrow the listing and picks
 * the exact name out of it here, which reads the same on Docker, OrbStack, Colima and
 * Podman.
 */

/** What the listing says about the container with exactly this name. */
export type ContainerLookup =
  | { readonly kind: 'missing' }
  | { readonly kind: 'running' }
  | { readonly kind: 'stopped'; readonly status: string }

/**
 * The format string the listing must be produced with:
 * `docker ps -a --filter name=<name> --format '{{.Names}}\t{{.Status}}'`.
 * `.Status` ("Up 3 minutes", "Exited (0) 2 hours ago", "Created") exists on
 * every engine; `.State` does not on older Docker.
 */
export const CONTAINER_LISTING_FORMAT = '{{.Names}}\t{{.Status}}'

/**
 * Pick the container whose name is EXACTLY `name` out of a `docker ps -a`
 * listing in {@link CONTAINER_LISTING_FORMAT}. A peer whose name merely
 * contains `name` (as a prefix, a suffix or in the middle) is ignored.
 */
export function findContainerByExactName(listing: string, name: string): ContainerLookup {
  for (const line of listing.split('\n')) {
    const [names = '', status = ''] = line.trim().split('\t')
    // `.Names` is comma-separated when a container carries link aliases.
    const exact = names
      .split(',')
      .map((candidate) => candidate.trim().replace(/^\//, ''))
      .includes(name)
    if (!exact) continue
    const trimmed = status.trim()
    return /^up\b/i.test(trimmed) ? { kind: 'running' } : { kind: 'stopped', status: trimmed }
  }
  return { kind: 'missing' }
}

/**
 * The host ports a `docker port <name> <containerPort>` output publishes, e.g.
 * `0.0.0.0:1125\n[::]:1125` → `[1125]`. Empty when nothing is published.
 */
export function publishedHostPorts(output: string): readonly number[] {
  const ports = output
    .split('\n')
    .map((line) => /:(\d+)\s*$/.exec(line.trim())?.[1])
    .filter((port): port is string => port !== undefined)
    .map(Number)
  return [...new Set(ports)]
}

/** One host port the fixture wants, and the variable that chose it. */
export type PortClaim = {
  readonly variable: 'MAILPIT_SMTP_PORT' | 'MAILPIT_WEB_PORT'
  readonly port: number
  readonly containerPort: 1025 | 8025
}

/**
 * The message for a host port that is already taken, naming the variable that
 * chose it so the reader fixes `.env.local` instead of the email feature.
 */
export function portTakenMessage(claim: PortClaim, containerName: string, holder?: string): string {
  return (
    `Mailpit host port ${String(claim.port)} (${claim.variable}) is already in use` +
    (holder === undefined ? '' : ` by ${holder}`) +
    `, so the container ${containerName} cannot publish it. ` +
    `Give this worktree its own ${claim.variable} in its .env.local ` +
    `(and a MAILPIT_CONTAINER_NAME of its own).`
  )
}

/**
 * The adopted container's published ports against the ones this run wants.
 * Returns the claims it does NOT publish: adopting a container bound elsewhere
 * would send this run's mail to one port and read it back from another.
 */
export function mismatchedClaims(
  claims: readonly PortClaim[],
  published: (containerPort: 1025 | 8025) => readonly number[]
): readonly PortClaim[] {
  return claims.filter((claim) => !published(claim.containerPort).includes(claim.port))
}

/**
 * The container publishing `port` on the host, out of a
 * `docker ps --format '{{.Names}}\t{{.Ports}}'` listing; `undefined` when no
 * container does (the port is then held by a host process).
 */
export function containerPublishing(listing: string, port: number): string | undefined {
  const published = new RegExp(`:${String(port)}->`)
  for (const line of listing.split('\n')) {
    const [names = '', ports = ''] = line.trim().split('\t')
    if (published.test(ports)) return names.split(',')[0]?.trim()
  }
  return undefined
}

/** Whether a `docker run` failure is the engine refusing a host port. */
export function isPortConflictError(stderr: string): boolean {
  return /port is already allocated|address already in use|bind: .*in use|ports are not available/i.test(
    stderr
  )
}

/** How long, and how often, global setup polls a starting Mailpit. */
export type ReadinessBudget = { readonly maxAttempts: number; readonly delayMs: number }

/**
 * The readiness budget: 60 polls 200 ms apart (12 s of waiting, plus up to 2 s per poll
 * that hangs), the same locally as on CI. On a loaded machine a container can take
 * several seconds to answer, and a shorter budget would fail global setup before any
 * test runs. A started container that answers within the budget costs nothing extra,
 * since the poll returns on the second consecutive success.
 */
export function mailpitReadinessBudget(): ReadinessBudget {
  return { maxAttempts: 60, delayMs: 200 }
}

/**
 * Remove a container this setup attempt CREATED and could not bring up, so a
 * failed global setup leaves nothing running and the retry starts from a fresh
 * container rather than adopting a half-started one. `run` executes a shell
 * command and may throw; a failure to remove is swallowed, since the setup is
 * already failing with the error that matters. Returns whether the removal ran
 * without error.
 */
export function discardCreatedContainer(
  run: (command: string) => void,
  dockerPath: string,
  containerName: string
): boolean {
  try {
    run(`${dockerPath} rm -f ${containerName}`)
    return true
  } catch {
    return false
  }
}
