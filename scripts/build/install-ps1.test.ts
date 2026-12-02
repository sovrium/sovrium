/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `install.ps1`, the Windows install script.
 *
 * Two kinds. The file itself, read as text, on every machine: pure ASCII (a
 * release asset `irm` decodes with a single-byte code page under Windows
 * PowerShell 5.1 would arrive mangled otherwise). And its Ed25519 verifier, run
 * in a real PowerShell: on Windows that is `powershell.exe`, the 5.1 the script
 * is written for, and elsewhere `pwsh` when it is installed. Without either the
 * verifier tests are skipped and SAY so; the release's `smoke-windows-install`
 * job runs this file on Windows, so a release never ships an unverified
 * verifier.
 */

import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

const SCRIPT_PATH = join(import.meta.dir, '..', '..', 'install.ps1')
const script = readFileSync(SCRIPT_PATH, 'utf8')

/** The PowerShell to run the verifier in, or undefined when none is installed. */
const powershell = ((): string | undefined => {
  const candidates = process.platform === 'win32' ? ['powershell.exe', 'pwsh'] : ['pwsh']
  return candidates.find(
    (candidate) =>
      spawnSync(candidate, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']).status === 0
  )
})()

if (powershell === undefined) {
  process.stderr.write(
    'install.ps1: no PowerShell on this machine, so its Ed25519 verifier is not run here.\n'
  )
}

interface VerifyCase {
  readonly key: string
  readonly signature: string
  readonly messageBase64: string
}

/** Run the script's verifier over each case, in one PowerShell process. */
const verifyInPowerShell = (cases: readonly VerifyCase[]): readonly boolean[] => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-install-ps1-'))
  try {
    const casesPath = join(dir, 'cases.json')
    const driverPath = join(dir, 'driver.ps1')
    writeFileSync(casesPath, JSON.stringify(cases))
    writeFileSync(
      driverPath,
      [
        "$env:SOVRIUM_INSTALL_PS1_LIBRARY = '1'",
        `. '${SCRIPT_PATH.replaceAll("'", "''")}'`,
        `$cases = Get-Content -Raw -LiteralPath '${casesPath.replaceAll("'", "''")}' | ConvertFrom-Json`,
        '$results = @(foreach ($c in $cases) { [bool](Test-SovriumEd25519Signature $c.key $c.signature ([System.Convert]::FromBase64String($c.messageBase64))) })',
        '$probe = [bool](Test-SovriumVerifierWorks)',
        "Write-Output ('RESULT ' + (ConvertTo-Json -Compress @{ results = $results; probe = $probe }))",
      ].join('\n')
    )
    const run = spawnSync(
      powershell as string,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', driverPath],
      { encoding: 'utf8' }
    )
    const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT '))
    if (line === undefined) {
      throw new Error(
        `PowerShell produced no result (exit ${run.status}):\n${run.stdout}\n${run.stderr}`
      )
    }
    const parsed = JSON.parse(line.slice('RESULT '.length)) as {
      readonly results: readonly boolean[] | boolean
      readonly probe: boolean
    }
    expect(parsed.probe).toBe(true)
    return typeof parsed.results === 'boolean' ? [parsed.results] : parsed.results
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const L = 2n ** 252n + BigInt('27742317777372353535851937790883648493')

/** Replace a signature's S with S + L: the same point equation, a non-canonical encoding. */
const withNonCanonicalS = (signature: Buffer): Buffer => {
  const s = BigInt(`0x${Buffer.from(signature.subarray(32)).reverse().toString('hex')}`) + L
  const sBytes = Buffer.from(s.toString(16).padStart(64, '0'), 'hex').reverse()
  return Buffer.concat([signature.subarray(0, 32), sBytes])
}

describe('install.ps1 as text', () => {
  test('is pure ASCII, so irm cannot mangle it under Windows PowerShell 5.1', () => {
    const offending = [...script].findIndex((char) => char.charCodeAt(0) > 0x7f)
    expect(offending).toBe(-1)
  })

  test('downloads over HTTPS only', () => {
    const urls = script.match(/\b[a-z]+:\/\/[^\s'"`)]+/g) ?? []
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.filter((url) => !url.startsWith('https://'))).toEqual([])
  })
})

describe.skipIf(powershell === undefined)('install.ps1 Ed25519 verifier', () => {
  test('accepts a genuine signature and refuses a flipped byte, another key and a non-canonical S', () => {
    const pair = generateKeyPairSync('ed25519')
    const other = generateKeyPairSync('ed25519')
    const key = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const otherKey = other.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const message = Buffer.from('sovrium-0.0.0-windows-x64.zip bytes')
    const tampered = Buffer.from(message)
    tampered[0] = (tampered[0] ?? 0) ^ 1
    const signature = sign(null, message, pair.privateKey)

    const results = verifyInPowerShell([
      { key, signature: signature.toString('base64'), messageBase64: message.toString('base64') },
      { key, signature: signature.toString('base64'), messageBase64: tampered.toString('base64') },
      {
        key: otherKey,
        signature: signature.toString('base64'),
        messageBase64: message.toString('base64'),
      },
      {
        key,
        signature: withNonCanonicalS(signature).toString('base64'),
        messageBase64: message.toString('base64'),
      },
      { key, signature: 'not base64!', messageBase64: message.toString('base64') },
    ])
    expect(results).toEqual([true, false, false, false, false])
  }, 120_000)
})
