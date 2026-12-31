/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { parseArgs } from './dispatch'

/** Every command that declares neither flag itself reads them here: `add`, `library add`, `migrate`… */
describe('the dispatcher’s flags, given a value', () => {
  const values = ['', '=true', '=false', '=']

  it.each(values)('reads --check%s and --dry-run as given, whatever the value', (value) => {
    expect(parseArgs(['add', 'x', `--check${value}`])).toMatchObject({ check: true, dryRun: false })
    expect(parseArgs(['library', 'add', 'x', `--dry-run${value}`])).toMatchObject({
      check: false,
      dryRun: true,
    })
  })

  it.each(values)('answers --help%s and --version rather than run the command', (value) => {
    for (const name of ['--help', '-h']) {
      expect(parseArgs([`${name}${value}`]).command).toBe('--help')
      expect(parseArgs(['init', `${name}${value}`]).helpRequested).toBe(true)
      expect(parseArgs(['app.yaml', `${name}${value}`]).helpRequested).toBe(true)
    }
    for (const name of ['--version', '-v']) {
      expect(parseArgs(['init', `${name}${value}`]).command).toBe('--version')
    }
  })

  it('reads its own value flags after a space or an equals sign', () => {
    for (const [name, key] of [
      ['--output', 'outputPath'],
      ['--template', 'templateName'],
      ['--publicDir', 'publicDir'],
      ['--name', 'appName'],
      ['--mode', 'mode'],
      ['--format', 'format'],
    ] as const) {
      const spaced = parseArgs(['init', name, 'a=b', 'folder'])
      expect(spaced[key], name).toBe('a=b')
      expect(parseArgs(['init', `${name}=a=b`, 'folder']), name).toEqual(spaced)
      expect(parseArgs(['init', `${name}=`])[key], name).toBeUndefined()
    }
  })

  it('counts a flag that lets a command do more only when it is bare', () => {
    expect(parseArgs(['init', '--force']).forceFlag).toBe(true)
    expect(parseArgs(['init', '--force=true']).forceFlag).toBe(false)
    expect(parseArgs(['init', '--force=false']).forceFlag).toBe(false)
  })
})
