/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LICENSE_HEADER } from '../lib/license-header'
import { stampFromPayload } from './add-license-header'

/**
 * The set-up and every test here run `git`.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const payload = (filePath: string, toolName = 'Write') => ({
  hook_event_name: 'PostToolUse',
  tool_name: toolName,
  tool_input: { file_path: filePath, content: '' },
  tool_response: { filePath, type: 'create' },
})

describe('stampFromPayload', () => {
  let root = ''
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-license-hook-')))
    Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], { cwd: root })
    mkdirSync(join(root, 'scripts', 'x'), { recursive: true })
    mkdirSync(join(root, 'docs'), { recursive: true })
  })
  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  test('adds the header to a new licensed file and says the file changed', () => {
    const file = join(root, 'scripts', 'x', 'a.ts')
    writeFileSync(file, '#!/usr/bin/env bun\nexport const a = 1\n')
    const context = stampFromPayload(payload(file))
    expect(readFileSync(file, 'utf8')).toBe(
      `#!/usr/bin/env bun\n${LICENSE_HEADER}export const a = 1\n`
    )
    expect(context).toContain('scripts/x/a.ts')
    expect(context).toContain('Read it again')
  })

  test('is silent when the header is there, the path is not licensed, or the tool is not Write', () => {
    const current = join(root, 'scripts', 'x', 'b.ts')
    writeFileSync(current, `${LICENSE_HEADER}export {}\n`)
    expect(stampFromPayload(payload(current))).toBeUndefined()

    const doc = join(root, 'docs', 'c.ts')
    writeFileSync(doc, 'export {}\n')
    expect(stampFromPayload(payload(doc))).toBeUndefined()
    expect(readFileSync(doc, 'utf8')).toBe('export {}\n')

    const generated = join(root, 'scripts', 'x', 'd.generated.ts')
    writeFileSync(generated, 'export {}\n')
    expect(stampFromPayload(payload(generated))).toBeUndefined()

    const edited = join(root, 'scripts', 'x', 'e.ts')
    writeFileSync(edited, 'export {}\n')
    expect(stampFromPayload(payload(edited, 'Edit'))).toBeUndefined()
  })

  test('fails open when the file cannot be read', () => {
    expect(stampFromPayload(payload(join(root, 'scripts', 'x', 'missing.ts')))).toBeUndefined()
  })
})
