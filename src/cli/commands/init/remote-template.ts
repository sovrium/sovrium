/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Remote template scaffolding for `sovrium init --template <owner>/<repo>`.
 *
 * Bare template names (`airtable`, `webflow`) keep resolving against the embedded
 * `TEMPLATE_MAP` — offline, deterministic, no network ever — and so does an
 * old `sovrium/<name>-template` address, a local alias read before this module
 * is reached (`template-aliases.ts`). A template ref
 * routes here only when it is remote-SHAPED: `owner/repo`, `gh:owner/repo`,
 * or a full `https://github.com/owner/repo` URL, each with an optional
 * `#ref` (branch / tag / sha). Only github.com is supported.
 *
 * The tree is fetched as a codeload tarball (no git dependency — the same
 * pattern as `update.ts`, which needs no system `tar` on PATH), read in memory
 * (`template-archive.ts`), then written with init's additive rules: an existing
 * file is never clobbered (`--force` clobbers `app.yaml` only). Regular files
 * only: a link, an environment file, a server's own files and a version control
 * folder are left out and named. A repository may ship its
 * own `AGENTS.md`, `CLAUDE.md`, README and deploy manifests, so nothing is
 * overwritten here; the brief, its pointer and the agent skills come from the
 * binary afterwards, add-only, as on every road (`init.ts`).
 *
 * A template is somebody else's project, and it may contain code: an `app.ts`
 * program at its root, or an automation's `code` step in its config. Either
 * is named (`code-notice.ts`), read from the extracted tree before the
 * first copy, and refused — nothing written — until `--allow-code`.
 *
 * There is no checksum for codeload tarballs; TLS to github.com is the
 * integrity boundary (documented trade-off, same as `gh repo clone`).
 * `SOVRIUM_TEMPLATE_HOST` overrides the origin for tests only.
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  codeSitesInTree,
  containsCode,
  printCodeNotice,
  READ_IT_FIRST,
  refuseCode,
  type CodeSites,
} from '@/cli/commands/init/code-notice'
import { completeGitignore } from '@/cli/commands/init/gitignore-lines'
import {
  readTemplateArchive,
  type TemplateArchive,
  type TemplateFile,
} from '@/cli/commands/init/template-archive'
import { leftOutNotices } from '@/cli/runtime/left-out-notice'
import { rethrowCliStop, stopCommand } from '@/cli/runtime/run-command'
import { serverFilesOf } from '@/cli/runtime/server-files'
import { terminalLine, terminalPath } from '@/domain/kernel/sanitize/terminal-text'
import { validateOutboundUrl } from '@/infrastructure/egress/validate-outbound-url'
import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { serverPlacesIn } from '@/infrastructure/filesystem/server-places'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'

const FETCH_TIMEOUT_MS = 30_000

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const REF_RE = /^[\w./-]{1,200}$/

export interface RemoteTemplateRef {
  readonly owner: string
  readonly repo: string
  readonly ref: string | undefined
}

/** A ref is remote-shaped when it can't be a bare embedded-template name. */
export const isRemoteTemplateRef = (input: string): boolean =>
  input.includes('/') || input.startsWith('gh:')

const fail = (message: string): never => stopCommand(1, `Error: ${message}`)

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Strip the accepted locator prefixes; reject non-GitHub URLs. */
const stripLocatorPrefix = (locator: string): string => {
  if (locator.startsWith('gh:')) return locator.slice('gh:'.length)
  if (locator.startsWith('https://github.com/')) {
    return locator.slice('https://github.com/'.length)
  }
  if (locator.startsWith('https://') || locator.startsWith('http://')) {
    return fail(
      `unsupported template URL "${locator}" — only https://github.com/<owner>/<repo> is supported`
    )
  }
  return locator
}

const isValidRepo = (repo: string): boolean => REPO_RE.test(repo) && repo !== '.' && repo !== '..'

const isValidRef = (ref: string | undefined): boolean =>
  ref === undefined || (REF_RE.test(ref) && !ref.includes('..'))

/** Validate the split segments + optional ref, exiting 1 on anything hostile. */
const validateRefSegments = (
  input: string,
  segments: readonly string[],
  ref: string | undefined
): RemoteTemplateRef => {
  const [owner, repo] = segments
  if (segments.length !== 2 || !owner || !repo) {
    return fail(
      `invalid remote template "${input}" — expected <owner>/<repo>, gh:<owner>/<repo>, or https://github.com/<owner>/<repo> (with optional #ref)`
    )
  }
  if (!OWNER_RE.test(owner)) return fail(`invalid GitHub owner "${owner}" in template ref`)
  if (!isValidRepo(repo)) return fail(`invalid GitHub repository "${repo}" in template ref`)
  if (!isValidRef(ref)) return fail(`invalid git ref "${ref}" in template ref`)
  return { owner, repo, ref }
}

/**
 * Parse a remote-shaped template ref into `{ owner, repo, ref }`, exiting 1
 * with an actionable message on anything malformed (path traversal, shell
 * metacharacters, non-GitHub hosts).
 */
export const parseRemoteTemplateRef = (input: string): RemoteTemplateRef => {
  const hashIndex = input.indexOf('#')
  const locator = hashIndex === -1 ? input : input.slice(0, hashIndex)
  const ref = hashIndex === -1 ? undefined : input.slice(hashIndex + 1)
  const segments = stripLocatorPrefix(locator)
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .split('/')
  return validateRefSegments(input, segments, ref)
}

/** Tarball origin — overridable ONLY for tests (`SOVRIUM_TEMPLATE_HOST`). */
const tarballOrigin = (): string =>
  process.env['SOVRIUM_TEMPLATE_HOST'] ?? 'https://codeload.github.com'

/** Download the repository and read it, exiting 1 when either fails. */
const downloadTemplate = async (
  refSpec: RemoteTemplateRef,
  targetDir: string
): Promise<Extract<TemplateArchive, { readonly ok: true }>> => {
  const url = `${tarballOrigin()}/${refSpec.owner}/${refSpec.repo}/tar.gz/${refSpec.ref ?? 'HEAD'}`
  const validation = validateOutboundUrl(url)
  if (!validation.ok) {
    return fail(`template URL rejected (${validation.issue.reason}): ${url}`)
  }

  const response = await withFetchTimeout(
    validation.url,
    { redirect: 'follow' },
    FETCH_TIMEOUT_MS
  ).catch((error: unknown) =>
    fail(
      `could not reach ${new URL(url).host} (${terminalLine(messageOf(error))}) — check your network or use a bundled template name`
    )
  )
  if (response.status === 404) {
    return fail(
      `repository or ref not found: ${refSpec.owner}/${refSpec.repo}${refSpec.ref ? `#${refSpec.ref}` : ''}`
    )
  }
  if (!response.ok) {
    return fail(`template download failed (HTTP ${response.status}) for ${url}`)
  }

  try {
    const files = await serverFilesOf(targetDir)
    const archive = await readTemplateArchive(
      new Uint8Array(await response.arrayBuffer()),
      (paths) => serverPlacesIn(targetDir, paths, files)
    )
    return archive.ok ? archive : fail(`failed to read the template: ${archive.reason}`)
  } catch (error) {
    rethrowCliStop(error)
    return fail(
      `failed to extract the template archive (${terminalLine(messageOf(error))}) — the download may be truncated or corrupt`
    )
  }
}

/** Write the template into the private folder it is read from; nothing in it leads outside. */
const extractInto = async (root: string, files: readonly TemplateFile[]): Promise<void> => {
  for (const { path, bytes, mode } of files) {
    const extracted = join(root, path)
    try {
      await mkdir(dirname(extracted), { recursive: true })
      // Readable whatever the archive recorded; an execute bit is kept.
      await writeFile(extracted, bytes, { mode: (mode & 0o777) | 0o644 })
    } catch (error) {
      // Two names this disk takes for one, or one it cannot hold.
      fail(
        `failed to read the template: ${terminalPath(path)} cannot be written on this disk (${terminalLine(messageOf(error))})`
      )
    }
  }
}

/**
 * Additive copy (never clobber; `--force` clobbers `app.yaml` only). A file that
 * could run in the template can run in the project.
 */
export const copyOneFile = async (
  srcPath: string,
  destPath: string,
  clobber: boolean
): Promise<boolean> => {
  if (!clobber && (await Bun.file(destPath).exists())) return false
  await mkdir(dirname(destPath), { recursive: true })
  const { mode } = await stat(srcPath)
  await writeFile(destPath, await readFile(srcPath), { mode: mode & 0o777 })
  return true
}

/**
 * Exit 1 for a project that is only partly there: what stopped it and where,
 * and that the files already written stay. A stop already decided passes through.
 */
export const stopPartlyWritten = (error: unknown, targetDir: string, path?: string): never => {
  rethrowCliStop(error)
  return fail(
    `could not write ${path === undefined ? 'the files every project gets' : terminalPath(path)} into ${targetDir}: ${terminalLine(messageOf(error))}\n` +
      'The project is not complete, and the files written before that are still there. ' +
      'Fix the cause, then run the command again: a file already there is kept.'
  )
}

/** Copy the extracted files into the target one by one, and count the ones created. */
const copyTree = async (
  extractedRoot: string,
  paths: readonly string[],
  targetDir: string,
  forceFlag: boolean
): Promise<number> => {
  let created = 0
  for (const path of paths) {
    const written = await copyOneFile(
      join(extractedRoot, path),
      join(targetDir, path),
      forceFlag && path === 'app.yaml'
    ).catch((error: unknown) => stopPartlyWritten(error, targetDir, path))
    if (written) created += 1
  }
  return created
}

/** Copy the template, then complete the `.gitignore` it brought; one already there is left as it is. */
const writeProject = async (
  extractedRoot: string,
  paths: readonly string[],
  targetDir: string,
  forceFlag: boolean
): Promise<number> => {
  const gitignore = join(targetDir, '.gitignore')
  const hadGitignore = await Bun.file(gitignore).exists()
  const created = await copyTree(extractedRoot, paths, targetDir, forceFlag)
  if (!hadGitignore && (await Bun.file(gitignore).exists())) {
    await completeGitignore(targetDir).catch((error: unknown) =>
      stopPartlyWritten(error, targetDir, '.gitignore')
    )
  }
  return created
}

/**
 * Where the extracted template runs code — or, when it does and `allowCode` is
 * off, exit 1 naming each place, with the temporary tree removed and nothing
 * written into the target.
 */
const codeAllowedIn = async (
  extractedRoot: string,
  source: string,
  allowCode: boolean,
  tempDir: string
): Promise<CodeSites> => {
  const code = await codeSitesInTree(extractedRoot)
  if (allowCode || !containsCode(code)) return code
  await rm(tempDir, { recursive: true, force: true })
  return refuseCode(source, code)
}

const warnWithoutConfig = async (targetDir: string, repository: string): Promise<void> => {
  const held = await Promise.all(
    ['app.yaml', 'app.ts'].map((name) => Bun.file(join(targetDir, name)).exists())
  )
  if (held.includes(true)) return
  printStderr(
    `Warning: ${repository} has no app.yaml or app.ts at its root — is it a Sovrium template?`
  )
}

/**
 * Scaffold `targetDir` from a remote GitHub template repository. The caller
 * (`handleInitCommand`) has already ensured the target has no conflicting
 * `app.yaml` and runs the additive support-file scaffolding afterwards. A
 * template that contains code exits 1 here, before the first write, unless
 * `allowCode` (`--allow-code`).
 */
export const scaffoldFromRemoteTemplate = async (
  templateRef: string,
  targetDir: string,
  flags: { readonly forceFlag: boolean; readonly allowCode: boolean }
): Promise<void> => {
  if (process.env['SOVRIUM_DISABLE_NETWORK'] === '1') {
    return fail(
      'remote templates require network access (SOVRIUM_DISABLE_NETWORK is set) — use a bundled template name instead'
    )
  }
  const refSpec = parseRemoteTemplateRef(templateRef)

  const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-remote-template-'))
  try {
    const template = await downloadTemplate(refSpec, resolve(targetDir))
    const extractedRoot = join(tempDir, 'template')
    await mkdir(extractedRoot)
    await extractInto(extractedRoot, template.files)
    const source = `${refSpec.owner}/${refSpec.repo}${refSpec.ref ? `#${refSpec.ref}` : ''}`
    const code = await codeAllowedIn(extractedRoot, source, flags.allowCode, tempDir)
    const paths = template.files.map((file) => file.path)
    const created = await writeProject(extractedRoot, paths, targetDir, flags.forceFlag)

    await warnWithoutConfig(targetDir, `${refSpec.owner}/${refSpec.repo}`)
    printLine(`Created ${targetDir}/ from ${source} (${created} file${created === 1 ? '' : 's'})`)
    leftOutNotices(template.leftOut).forEach(printLine)
    printLine(READ_IT_FIRST)
    printCodeNotice(code, `${source} contains code — created with --allow-code.`)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}
