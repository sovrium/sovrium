/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { followRunToEnd, runIdOfAnswer } from '@/specs/fixtures/automations'
import {
  withSteps,
  type AutomationConfig,
  type AutomationStep,
  type ComputerRun,
} from './computer-runs'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * Shared shapes of the `computer` family's folder specs (files, folders, open).
 *
 * A folder the person keeps on her computer is a real temporary directory
 * here: the engine's confinement is never faked (ADR-115 D8). On a server it
 * is bound with `SOVRIUM_COMPUTER_FOLDER_<NAME>` ({@link serverFolderEnv}); in
 * the desktop app the spec hands it over as a grant (`startDesktopEngine`'s
 * `grants`, or `sendGrants`). Every folder a test makes is removed by
 * {@link removePersonFolders}, which each spec file calls after each test.
 */

/** A folder of the person's computer, made for one test. */
export interface PersonFolder {
  /** The absolute path, as the person picked it (or the operator wrote it). */
  readonly path: string
  /** The same place with every link resolved (`/private/var/…` on macOS): a leak may use either. */
  readonly realPath: string
  /** Write a file at `relative`, creating its subfolders; `mode` is set after the write. */
  readonly put: (relative: string, content: string | Uint8Array, mode?: number) => Promise<void>
  /** The bytes of the file at `relative`. */
  readonly bytes: (relative: string) => Promise<Buffer>
  /** The text of the file at `relative`, in UTF-8. */
  readonly text: (relative: string) => Promise<string>
  /** Whether anything is at `relative`. */
  readonly has: (relative: string) => Promise<boolean>
  /** The permission bits of the file at `relative`. */
  readonly mode: (relative: string) => Promise<number>
  /** The names one level of `relative` (default: the folder) holds, sorted. */
  readonly names: (relative?: string) => Promise<readonly string[]>
}

const made: string[] = []

/**
 * Make a folder named after what the person keeps in it, holding `files`
 * (relative path → content). Removed by {@link removePersonFolders}.
 */
export const makePersonFolder = async (
  label: string,
  files: Readonly<Record<string, string | Uint8Array>> = {}
): Promise<PersonFolder> => {
  const path = await mkdtemp(join(tmpdir(), `sovrium-${label}-`))
  made.push(path)
  const at = (relative: string) => join(path, relative)
  const put: PersonFolder['put'] = async (relative, content, mode) => {
    await mkdir(dirname(at(relative)), { recursive: true })
    await writeFile(at(relative), content)
    if (mode !== undefined) await chmod(at(relative), mode)
  }
  for (const [relative, content] of Object.entries(files)) await put(relative, content)
  return {
    path,
    realPath: await realpath(path),
    put,
    bytes: (relative) => readFile(at(relative)),
    text: (relative) => readFile(at(relative), 'utf-8'),
    has: async (relative) =>
      stat(at(relative)).then(
        () => true,
        () => false
      ),
    mode: async (relative) => (await stat(at(relative))).mode & 0o777,
    names: async (relative = '.') => [...(await readdir(at(relative)))].sort(),
  }
}

/** Remove every folder made by {@link makePersonFolder} so far. */
export const removePersonFolders = async (): Promise<void> => {
  const paths = made.splice(0)
  await Promise.all(
    paths.map(async (path) => {
      // A test may leave a folder unreadable (a refused permission): give it back first
      await chmod(path, 0o755).catch(() => undefined)
      await rm(path, { recursive: true, force: true })
    })
  )
}

/** The variable a server binds folder `name` with (ADR-115 D1): upper case, `-` written `_`. */
export const folderVariable = (name: string): string =>
  `SOVRIUM_COMPUTER_FOLDER_${name.toUpperCase().replaceAll('-', '_')}`

/**
 * The environment of a server the operator opened to the family: access on,
 * and each folder name bound to its place.
 */
export const serverFolderEnv = (
  folders: Readonly<Record<string, PersonFolder | string>>,
  extra: Readonly<Record<string, string>> = {}
): Record<string, string> => ({
  SOVRIUM_COMPUTER_ACCESS: 'on',
  ...Object.fromEntries(
    Object.entries(folders).map(([name, folder]) => [
      folderVariable(name),
      typeof folder === 'string' ? folder : folder.path,
    ])
  ),
  ...extra,
})

/** The SHA-256 of `bytes`, in lower-case hexadecimal, as run history records it. */
export const sha256Of = (bytes: string | Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/**
 * An automation only the app's admins start, by hand: CLOSED, so its location
 * props may read run data (ADR-115 D6).
 */
export const byHand = (name: string, actions: readonly AutomationStep[]): AutomationConfig => ({
  name,
  trigger: { type: 'manual', requiredRole: 'admin' },
  actions,
})

/** An automation anyone may start through its public webhook: OPEN. */
export const fromPublicWebhook = (
  name: string,
  actions: readonly AutomationStep[]
): AutomationConfig => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions,
})

/** Atelier Nord's app with `automations`, its buckets, and email-and-password sign-in. */
export const atelierNordDesk = (
  automations: readonly AutomationConfig[],
  extra: Pick<AppEncoded, 'buckets'> = {}
): AppEncoded => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  ...extra,
  automations: [...automations],
})

/**
 * Start automation `name` by hand with `data` as its input, and follow the run
 * to its end. `api` is signed in as an admin of the app.
 */
export const runByHand = async (
  api: APIRequestContext,
  name: string,
  data: Readonly<Record<string, unknown>> = {}
): Promise<ComputerRun> => {
  const deadline = Date.now() + 30_000
  const response = await api.post(`/api/automations/${name}/trigger`, { data, timeout: 30_000 })
  const runId = runIdOfAnswer((await response.json()) as Record<string, unknown>)
  if (runId === undefined) {
    throw new Error(
      `the manual trigger of "${name}" answered ${String(response.status())} with no run id`
    )
  }
  return withSteps(await followRunToEnd(api, runId, { deadline, startedBy: name }))
}

/** The error a step failed with, as text (empty when it did not fail). */
export const stepError = (run: ComputerRun, step: string): string =>
  String(run.step(step).error ?? '')
