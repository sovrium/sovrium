/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who works in this clone: a `contributor` or the `maintainer`.
 *
 * WHERE THE ROLE LIVES
 *   `<git common dir>/sovrium-role.json`, `{ "role": "contributor" }`, written by
 *   `bun run setup`. The git common dir is the one place every linked worktree
 *   of a clone shares and git can never commit, so the role is declared once per
 *   clone, needs no `.gitignore` line and cannot arrive with a pull request.
 *
 * WHEN IT CANNOT BE READ
 *   An absent or malformed file reads as `contributor`: nothing gains the
 *   maintainer's rights by losing a file. `source` keeps the difference, because
 *   the machine lock (`scripts/lib/quality-lock.ts`) must fail the other way: it
 *   is skipped only when `contributor` was DECLARED, so an undeclared checkout
 *   still serialises its heavy gates.
 *
 * WHAT "UPSTREAM" MEANS
 *   A remote is upstream by its URL, never by its name: `origin` is the fork in
 *   one clone and the canonical repository in the next.
 *
 * Imports nothing outside `node:` and dependency-free siblings: `setup` loads it
 * on a fresh clone, before `node_modules` exists.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitOutput } from './worktree-facts'

/** The role file's name inside the git common dir. */
export const ROLE_FILE = 'sovrium-role.json'

/** `package.json`'s `repository.url`, normalised; a unit test holds the two equal. */
export const CANONICAL_REPOSITORY = 'github.com/sovrium/sovrium'

export const ROLES = ['contributor', 'maintainer'] as const
export type Role = (typeof ROLES)[number]

export interface CheckoutRole {
  readonly role: Role
  /** Whether the file declared it, or it is the closed default. */
  readonly source: 'declared' | 'absent' | 'malformed'
  /** The role file's path; `undefined` when git names no common dir. */
  readonly path: string | undefined
}

export const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value)

/** Read a role file's text. Anything but a declared, known role is `contributor`. Pure. */
export const parseRole = (text: string | undefined): Omit<CheckoutRole, 'path'> => {
  if (text === undefined) return { role: 'contributor', source: 'absent' }
  try {
    const value: unknown = JSON.parse(text)
    const role = typeof value === 'object' && value !== null && 'role' in value ? value.role : null
    if (isRole(role)) return { role, source: 'declared' }
  } catch {
    // Unparseable: the closed default below.
  }
  return { role: 'contributor', source: 'malformed' }
}

/** The clone's git common dir, absolute, or `undefined` outside a repository. */
export const gitCommonDirOf = (cwd: string): string | undefined =>
  gitOutput(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    // A file that exists and cannot be read is malformed, not absent.
    return (error as { readonly code?: string }).code === 'ENOENT' ? undefined : ''
  }
}

/** The role of the clone holding `cwd`. */
export const readCheckoutRole = (cwd: string): CheckoutRole => {
  const dir = gitCommonDirOf(cwd)
  if (dir === undefined) return { ...parseRole(undefined), path: undefined }
  const path = join(dir, ROLE_FILE)
  return { ...parseRole(readText(path)), path }
}

/**
 * Whether the heavy gates serialise on the machine lock here. Everyone but a
 * DECLARED contributor: an undeclared clone may be the maintainer's, with a
 * dozen worktrees whose gates would otherwise collide. Pure.
 */
export const usesMachineLock = (role: Pick<CheckoutRole, 'role' | 'source'>): boolean =>
  !(role.role === 'contributor' && role.source === 'declared')

/** Declare the role of a clone. */
export const writeCheckoutRole = (path: string, role: Role): void =>
  writeFileSync(path, `${JSON.stringify({ role }, null, 2)}\n`)

/**
 * `host/owner/name` of a remote URL, lower-cased: `https://`, `ssh://` and
 * `git@host:owner/name` forms, credentials, port, `www.` and `.git` removed.
 * `undefined` for a local path, which has no host. Pure.
 */
export const normaliseRemote = (url: string): string | undefined => {
  const text = url.trim().replace(/^git\+/, '')
  const match =
    /^[a-z][a-z+]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text) ??
    /^(?:[^@/\s]+@)?([^/:\s]{2,}):(?!\/\/)(.+)$/.exec(text)
  if (match === null) return undefined
  const host = match[1]!.replace(/^(?:www|ssh)\./i, '')
  const path = match[2]!.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  return `${host}/${path}`.toLowerCase()
}

/**
 * True when a remote URL is the upstream repository. The host is not compared:
 * an SSH host alias (`git@github-work:sovrium/sovrium`) and a mirror are the
 * upstream too, and a fork can never carry the upstream's owner. Pure.
 */
export const isUpstreamUrl = (url: string): boolean => {
  const slug = CANONICAL_REPOSITORY.split('/').slice(1).join('/')
  return normaliseRemote(url)?.split('/').slice(1).slice(-2).join('/') === slug
}

/** `git <args>` in `cwd`: trimmed stdout, or `undefined`. Injected for tests. */
export type Git = (args: readonly string[], cwd: string) => string | undefined

/** Every URL a push to `repository` can reach: as configured, and as git rewrites it. */
export const pushUrls = (repository: string, repo: string, git: Git): readonly string[] => {
  const lines = (args: readonly string[]): readonly string[] =>
    (git(args, repo) ?? '').split('\n').filter((line) => line !== '')
  const configured = [
    ...lines(['config', '--get-all', `remote.${repository}.pushurl`]),
    ...lines(['config', '--get-all', `remote.${repository}.url`]),
  ]
  // A repository argument that names no remote is the URL or path itself; git
  // still answers its rewritten form through `ls-remote --get-url`, offline.
  return configured.length > 0
    ? [...configured, ...lines(['remote', 'get-url', '--push', '--all', repository])]
    : [repository, ...lines(['ls-remote', '--get-url', repository])]
}
