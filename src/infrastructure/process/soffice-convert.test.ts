/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { runSofficeConversion, SOFFICE_PROFILE_SETTINGS, sofficeArguments } from './soffice-convert'

/** One setting of the throwaway profile, as LibreOffice reads it. */
const setting = (name: string) =>
  new RegExp(`oor:name="${name}" oor:op="fuse"><value>([^<]+)</value>`).exec(
    SOFFICE_PROFILE_SETTINGS
  )?.[1]

/** The link-update setting of one LibreOffice component in the throwaway profile. */
const linkUpdate = (component: string) =>
  new RegExp(
    `oor:path="/org.openoffice.Office.${component}/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>([^<]+)</value>`
  ).exec(SOFFICE_PROFILE_SETTINGS)?.[1]

describe('the LibreOffice command line and profile', () => {
  test('headless, no restore, a throwaway profile, one file', () => {
    const args = sofficeArguments({
      soffice: '/usr/bin/soffice',
      profile: '/tmp/sovrium-office-x/profile',
      format: 'xlsx',
      outdir: '/tmp/sovrium-office-x',
      source: '/tmp/sovrium-office-x/input.xls',
    })
    expect(args).toContain('--headless')
    expect(args).toContain('--norestore')
    expect(args).toContain('-env:UserInstallation=file:///tmp/sovrium-office-x/profile')
    expect(args.at(-1)).toBe('/tmp/sovrium-office-x/input.xls')
  })

  test('macros never run and a sheet is never recalculated on load', () => {
    expect(setting('DisableMacrosExecution')).toBe('true')
    expect(setting('MacroSecurityLevel')).toBe('3')
    expect(setting('OOXMLRecalcMode')).toBe('1')
    expect(setting('ODFRecalcMode')).toBe('1')
  })

  test('links to other files are never updated, in Calc (1 = never) and in Writer (2 = never)', () => {
    expect(linkUpdate('Calc')).toBe('1')
    expect(linkUpdate('Writer')).toBe('2')
  })
})

/**
 * A stand-in `soffice`: logs its arguments, its pid, its outdir and the
 * profile it was given, then does what `FAKE_MODE` (a file beside it) says:
 * `write` a small output, `large` a sparse one past the bound, `hang` sleeps.
 */
const FAKE_SOFFICE = `#!/bin/sh
here="$(dirname "$0")"
printf '%s\\n' "$@" > "$here/args.log"
echo $$ > "$here/pid"
outdir=""
profile=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then outdir="$arg"; fi
  case "$arg" in -env:UserInstallation=file://*) profile="\${arg#-env:UserInstallation=file://}";; esac
  prev="$arg"
done
echo "$outdir" > "$here/outdir"
cp "$profile/user/registrymodifications.xcu" "$here/profile.xcu" 2>/dev/null
mode="$(cat "$here/mode")"
if [ "$mode" = "hang" ]; then sleep 30; fi
if [ "$mode" = "large" ]; then dd if=/dev/zero of="$outdir/input.xlsx" bs=1 count=0 seek=2048 2>/dev/null; exit 0; fi
printf 'PK' > "$outdir/input.xlsx"
`

describe.skipIf(process.platform === 'win32')('runSofficeConversion', () => {
  const fake = { dir: '', path: '' }

  const convert = (mode: string, signal?: AbortSignal) =>
    writeFile(join(fake.dir, 'mode'), mode).then(() =>
      runSofficeConversion({
        soffice: fake.path,
        bytes: new Uint8Array([1, 2, 3]),
        inputName: 'input.xls',
        format: 'xlsx',
        outputName: 'input.xlsx',
        timeoutMs: 20_000,
        maxOutputBytes: 1024,
        signal,
      })
    )

  beforeAll(async () => {
    fake.dir = await mkdtemp(join(tmpdir(), 'sovrium-fake-soffice-'))
    fake.path = join(fake.dir, 'soffice')
    await writeFile(fake.path, FAKE_SOFFICE)
    await chmod(fake.path, 0o755)
  })

  afterAll(async () => {
    await rm(fake.dir, { recursive: true, force: true })
  })

  test('the profile is written, macros off, before LibreOffice starts', async () => {
    const outcome = await convert('write')
    expect(outcome.kind).toBe('ok')
    expect(await readFile(join(fake.dir, 'profile.xcu'), 'utf8')).toBe(SOFFICE_PROFILE_SETTINGS)
    const outdir = (await readFile(join(fake.dir, 'outdir'), 'utf8')).trim()
    expect(existsSync(outdir)).toBe(false)
  })

  test('an output past the bound is refused, never read', async () => {
    expect((await convert('large')).kind).toBe('too-large')
  })

  test('an interrupt kills the process group and removes the scratch directory', async () => {
    await rm(join(fake.dir, 'pid'), { force: true })
    const controller = new AbortController()
    const running = convert('hang', controller.signal)
    const started = Date.now()
    while (!existsSync(join(fake.dir, 'pid')) && Date.now() - started < 5000) {
      await Bun.sleep(20)
    }
    controller.abort()
    const outcome = await running
    expect(outcome.kind).toBe('interrupted')
    expect(Date.now() - started).toBeLessThan(10_000)
    const pid = Number((await readFile(join(fake.dir, 'pid'), 'utf8')).trim())
    expect(() => process.kill(pid, 0)).toThrow()
    const outdir = (await readFile(join(fake.dir, 'outdir'), 'utf8')).trim()
    expect(existsSync(outdir)).toBe(false)
  })
})
