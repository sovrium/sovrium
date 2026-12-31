/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { cmdkDialogStubPlugin, isCmdkImporter } from './cmdk-dialog-stub-plugin'

describe('isCmdkImporter', () => {
  test('recognises a module inside the cmdk package', () => {
    expect(isCmdkImporter('/repo/node_modules/cmdk/dist/index.mjs')).toBe(true)
    expect(isCmdkImporter('C:\\repo\\node_modules\\cmdk\\dist\\index.mjs')).toBe(true)
  })

  test('leaves every other importer alone', () => {
    expect(isCmdkImporter('/repo/src/presentation/islands/parts/command-primitives.tsx')).toBe(
      false
    )
    expect(isCmdkImporter('/repo/node_modules/cmdk-extra/dist/index.mjs')).toBe(false)
    expect(isCmdkImporter('/repo/node_modules/@radix-ui/react-dialog/dist/index.mjs')).toBe(false)
  })
})

describe('cmdkDialogStubPlugin', () => {
  test("drops cmdk's Radix dialog stack and keeps the menu itself", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-cmdk-dialog-stub-'))
    try {
      const entry = join(dir, 'entry.ts')
      // Resolved from the repository root, where `cmdk` is installed.
      writeFileSync(
        entry,
        `import { Command } from ${JSON.stringify(Bun.resolveSync('cmdk', import.meta.dir))}\n` +
          'export const root = Command\n'
      )
      const result = await Bun.build({
        entrypoints: [entry],
        target: 'browser',
        format: 'esm',
        external: ['react', 'react-dom'],
        plugins: [cmdkDialogStubPlugin],
      })
      expect(result.success).toBe(true)
      const code = await result.outputs[0]!.text()
      expect(code).toContain('cmdk-root')
      expect(code).toContain("cmdk's Command.Dialog is not in the island bundle")
      // `react-remove-scroll` and the focus scope come only through the Radix dialog.
      expect(code).not.toContain('react-remove-scroll')
      expect(code).not.toContain('focusScope.autoFocusOnMount')
      expect(code).not.toContain('hideOthers')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
