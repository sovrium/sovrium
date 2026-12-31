/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isEmbeddedLicensesPayload } from '@/infrastructure/assets/embedded-licenses-payload'
import { REPO_ROOT } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  THIRD_PARTY_NOTICES,
  isPayloadCurrent,
  licensesPaths,
  reconcileNoticeFiles,
  renderLicensesPayload,
} from './generate-embedded-licenses'

describe('reconcileNoticeFiles', () => {
  test('a file without a row and a row without a file are both reported', () => {
    const { orphanFiles, missingFiles } = reconcileNoticeFiles(
      ['MPL-2.0-resvg-wasm.txt', 'stray.txt'],
      THIRD_PARTY_NOTICES.filter(
        (n) => n.file === 'MPL-2.0-resvg-wasm.txt' || n.file === 'OFL-1.1-geist.txt'
      )
    )
    expect(orphanFiles).toEqual(['stray.txt'])
    expect(missingFiles).toEqual(['OFL-1.1-geist.txt'])
  })
})

describe('renderLicensesPayload', () => {
  test(
    'renders a readable payload with one notice per row',
    () => {
      const decoded: unknown = JSON.parse(renderLicensesPayload(REPO_ROOT))
      expect(isEmbeddedLicensesPayload(decoded)).toBe(true)
      if (!isEmbeddedLicensesPayload(decoded)) return
      expect(decoded.notices).toHaveLength(THIRD_PARTY_NOTICES.length)
      expect(decoded.components.length).toBeGreaterThan(300)
      expect(decoded.notices.find((n) => n.name === 'bun')?.version).toMatch(/^\d+\.\d+\.\d+$/)
      // Every component points at a text the payload carries.
      const ids = new Set(decoded.texts.map((t) => t.id))
      expect(decoded.components.every((c) => ids.has(c.textId))).toBe(true)
      const resvg = decoded.notices.find((n) => n.name === '@resvg/resvg-wasm')
      expect(resvg?.version).toBe('2.6.2')
      expect(resvg?.text).toContain('Mozilla Public License Version 2.0')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'is deterministic',
    () => {
      expect(renderLicensesPayload(REPO_ROOT)).toBe(renderLicensesPayload(REPO_ROOT))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('refuses a row whose file is missing', () => {
    expect(() =>
      renderLicensesPayload(REPO_ROOT, [
        ...THIRD_PARTY_NOTICES,
        {
          kind: 'package',
          file: 'MPL-2.0-nope.txt',
          package: 'nope',
          license: 'MPL-2.0',
          source: 'x',
        },
      ])
    ).toThrow('[no file] licenses/MPL-2.0-nope.txt')
  })
})

/** LF -> CRLF on every bare LF, as a `core.autocrlf=true` checkout writes it. */
const toCrlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')

/**
 * A copy of the repository's license inputs as a Windows checkout under
 * `core.autocrlf=true` leaves them: every `licenses/` text CRLF, and
 * `node_modules/` linked (npm tarball bytes are not rewritten by git).
 */
const windowsCheckout = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-licenses-crlf-'))
  cpSync(join(REPO_ROOT, 'licenses'), join(root, 'licenses'), { recursive: true })
  const crlfAll = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) crlfAll(path)
      else writeFileSync(path, toCrlf(readFileSync(path, 'utf8')))
    }
  }
  crlfAll(join(root, 'licenses'))
  cpSync(join(REPO_ROOT, 'package.json'), join(root, 'package.json'))
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'), 'dir')
  mkdirSync(join(root, 'src', 'infrastructure', 'assets'), { recursive: true })
  return root
}

describe('the --check comparison on a Windows (CRLF) checkout', () => {
  const committed = readFileSync(licensesPaths(REPO_ROOT).payload, 'utf8')

  test(
    'CRLF license texts render the same bytes as the LF tree',
    () => {
      const root = windowsCheckout()
      expect(readFileSync(join(root, 'licenses', 'MPL-2.0-resvg-wasm.txt'), 'utf8')).toContain(
        '\r\n'
      )
      expect(renderLicensesPayload(root)).toBe(renderLicensesPayload(REPO_ROOT))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a CRLF committed payload against CRLF texts is current', () => {
    const root = windowsCheckout()
    expect(isPayloadCurrent(toCrlf(committed), renderLicensesPayload(root))).toBe(true)
  })

  test(
    'a real change to a license text still fails the check',
    () => {
      const root = windowsCheckout()
      const path = join(root, 'licenses', 'PSF-2.0-argparse.txt')
      writeFileSync(path, `${readFileSync(path, 'utf8')}\r\nAn added clause.\r\n`)
      expect(isPayloadCurrent(toCrlf(committed), renderLicensesPayload(root))).toBe(false)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'a changed payload still fails the check, whatever its line endings',
    () => {
      const edited = committed.replace('"MPL-2.0"', '"MPL-1.1"')
      expect(edited).not.toBe(committed)
      expect(isPayloadCurrent(toCrlf(edited), renderLicensesPayload(REPO_ROOT))).toBe(false)
      expect(isPayloadCurrent(committed, renderLicensesPayload(REPO_ROOT))).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
