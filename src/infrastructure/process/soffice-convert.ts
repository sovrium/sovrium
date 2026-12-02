/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One LibreOffice conversion: `soffice --headless --convert-to <format>` on a
 * file copied under a name of ours into a scratch directory removed
 * afterwards, success or failure, with its own profile directory, under a
 * deadline that kills the whole process group.
 *
 * The profile is a throwaway one inside the scratch directory
 * (`-env:UserInstallation`), written before LibreOffice starts with macros
 * disabled (`DisableMacrosExecution`, the highest `MacroSecurityLevel`), no
 * recalculation on load (`OOXMLRecalcMode`, `ODFRecalcMode` set to never) and
 * links to other files never updated (`Content/Update/Link` set to never, in
 * Calc and in Writer, whose enumerations differ: Calc's never is 1, Writer's
 * is 2). Macros do not run and stored values are kept where the file holds
 * them; a formula the file stores no value for is still computed on load.
 * An `AbortSignal` (an interrupted import) kills the process group at once;
 * the scratch directory is removed before the conversion answers.
 *
 * Shared by the document steps' office engine (`export/office-converter-live.ts`,
 * to PDF) and `sovrium import` (an Excel 97 workbook to xlsx). The arguments
 * are an array, never a shell string, and the input's name is ours, so the
 * name a file was given never reaches LibreOffice's command line.
 */

import { mkdir, mkdtemp, rm, stat, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Where LibreOffice is commonly installed, tried when it is not on the PATH. */
const SOFFICE_CANDIDATES: ReadonlyArray<string> = [
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  '/usr/bin/soffice',
  '/usr/local/bin/soffice',
  '/opt/homebrew/bin/soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
]

/** The `soffice` executable: the configured one when it exists, else one found. */
export const findSoffice = async (configured: string | undefined): Promise<string | undefined> => {
  if (configured !== undefined)
    return (await Bun.file(configured).exists()) ? configured : undefined
  const onPath = Bun.which('soffice')
  if (onPath !== null) return onPath
  const found = await Promise.all(SOFFICE_CANDIDATES.map((path) => Bun.file(path).exists()))
  return SOFFICE_CANDIDATES[found.indexOf(true)]
}

const killGroup = (child: {
  readonly pid: number
  kill: (signal?: number | NodeJS.Signals) => void
}) => {
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    child.kill('SIGKILL')
  }
}

/** What a conversion gave. */
export type SofficeOutcome =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'too-large' }
  | { readonly kind: 'interrupted' }
  | { readonly kind: 'failed' }

/**
 * The settings of the throwaway profile, as LibreOffice reads them from
 * `user/registrymodifications.xcu`: macros never run, a spreadsheet is
 * never recalculated on load, and no link to another file is updated
 * (Calc `Content/Update/Link`: 0 always, 1 never, 2 on request; Writer
 * `Content/Update/Link`: 0 always, 1 on request, 2 never).
 */
export const SOFFICE_PROFILE_SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
</oor:items>
`

/** The command line: headless, no restore, no first-start wizard, its own profile, one file. */
export const sofficeArguments = (input: {
  readonly soffice: string
  readonly profile: string
  readonly format: string
  readonly outdir: string
  readonly source: string
}): readonly string[] => [
  input.soffice,
  '--headless',
  '--invisible',
  '--norestore',
  '--nologo',
  '--nodefault',
  '--nolockcheck',
  `-env:UserInstallation=file://${input.profile}`,
  '--convert-to',
  input.format,
  '--outdir',
  input.outdir,
  input.source,
]

/** Write the throwaway profile's settings where LibreOffice reads them. */
const writeProfile = async (profile: string): Promise<void> => {
  await mkdir(join(profile, 'user'), { recursive: true })
  await writeFile(join(profile, 'user', 'registrymodifications.xcu'), SOFFICE_PROFILE_SETTINGS)
}

type Spawned = { readonly pid: number; kill: (signal?: number | NodeJS.Signals) => void }

/**
 * Wait for LibreOffice to exit, its process group killed at the deadline or
 * when `signal` aborts, and once more when it exits (whatever the launcher
 * left behind is reaped with the group).
 */
const awaitConversion = async (
  child: Spawned & { readonly exited: Promise<number> },
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<{ readonly code: number; readonly endedBy: 'deadline' | 'interrupt' | undefined }> => {
  const ended = { by: undefined as 'deadline' | 'interrupt' | undefined }
  const timer = setTimeout(() => {
    ended.by = 'deadline'
    killGroup(child)
  }, timeoutMs)
  const onAbort = (): void => {
    ended.by = 'interrupt'
    killGroup(child)
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  const code = await child.exited.finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  })
  killGroup(child)
  return { code, endedBy: ended.by }
}

/**
 * Convert `input` (written as `inputName`, a name of ours) to `format`, and
 * read back `outputName` when it is at most `maxOutputBytes`.
 */
export const runSofficeConversion = async (input: {
  readonly soffice: string
  readonly bytes: Uint8Array
  readonly inputName: string
  readonly format: string
  readonly outputName: string
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  /** Aborted when the command is interrupted: the process group is killed at once. */
  readonly signal?: AbortSignal | undefined
}): Promise<SofficeOutcome> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-office-'))
  try {
    if (input.signal?.aborted === true) return { kind: 'interrupted' }
    const source = join(dir, input.inputName)
    const profile = join(dir, 'profile')
    await writeFile(source, input.bytes)
    await writeProfile(profile)
    const child = Bun.spawn(
      [
        ...sofficeArguments({
          soffice: input.soffice,
          profile,
          format: input.format,
          outdir: dir,
          source,
        }),
      ],
      // Its own process group, so a timeout kills `soffice.bin` with the launcher.
      { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true }
    )
    const { code, endedBy } = await awaitConversion(child, input.timeoutMs, input.signal)
    if (endedBy === 'interrupt') return { kind: 'interrupted' }
    if (endedBy === 'deadline') return { kind: 'timeout' }
    const output = join(dir, input.outputName)
    const size = await stat(output).then(
      (info) => info.size,
      () => undefined
    )
    if (size === undefined || code !== 0) return { kind: 'failed' }
    if (size > input.maxOutputBytes) return { kind: 'too-large' }
    // A plain view of the file's own buffer: read once, never copied.
    const read = await readFile(output)
    return { kind: 'ok', bytes: new Uint8Array(read.buffer, read.byteOffset, read.byteLength) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
