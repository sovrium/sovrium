/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { TYPESET_CSS } from '@/infrastructure/css/generated-css-assets.generated'
import { generateTypesetStyles } from './typeset-styles'

const REPO_ROOT = join(import.meta.dir, '../../../..')

/** The upstream sha256 the registry snapshot manifest records for `typeset.css`. */
const snapshotSha = (): string => {
  const manifest = JSON.parse(
    readFileSync(join(REPO_ROOT, 'scripts/baselines/shadcn-registry/manifest.json'), 'utf8')
  ) as { readonly files: readonly { readonly file: string; readonly sha256: string }[] }
  return manifest.files.find((entry) => entry.file === 'typeset.css')?.sha256 ?? ''
}

describe('generateTypesetStyles', () => {
  test('embeds the vendored sheet unchanged, as the snapshot pins it', () => {
    const vendored = readFileSync(
      join(REPO_ROOT, 'src/presentation/design/typeset/typeset.css'),
      'utf8'
    )
    expect(TYPESET_CSS).toBe(vendored)
    expect(createHash('sha256').update(vendored).digest('hex')).toBe(snapshotSha())
  })

  test('lays the presets after the vendored sheet, in the components layer', () => {
    const sheet = generateTypesetStyles()
    expect(sheet.startsWith(TYPESET_CSS)).toBe(true)
    const presets = sheet.slice(TYPESET_CSS.length)
    expect(presets).toContain('@layer components')
    expect(presets).toMatch(/\.typeset-docs \{\s*--typeset-size: 15px;\s*--typeset-flow: 1\.5em;/)
    expect(presets).toMatch(
      /\.typeset-chat \{\s*--typeset-flow: 1em;\s*--typeset-leading: 1\.6;\s*font-size: var\(--typeset-size\);/
    )
  })

  test('reads the type scale in the docs preset, falling back to the vendored sizes', () => {
    const sheet = generateTypesetStyles()
    expect(sheet).toContain('--typeset-leading: var(--text-body--line-height, 1.75);')
    expect(sheet).toContain('font-size: var(--text-body, calc(var(--typeset-size) * 1.125));')
    expect(sheet).toContain('font-size: var(--text-body, var(--typeset-size));')
    expect(sheet).toMatch(
      /\.typeset-docs :where\(h1\):not\([^{]*\[data-slot\][^{]*\) \{\s*font-size: var\(--text-h1, 1\.75em\);\s*line-height: var\(--text-h1--line-height, 1\.3\);/
    )
    expect(sheet).toMatch(
      /\.typeset-docs :where\(h2\)[^{]*\{\s*font-size: var\(--text-h2, 1\.25em\);\s*line-height: var\(--text-h2--line-height, 1\.4\);/
    )
  })

  test('hands a paragraph the container’s size and leading', () => {
    expect(generateTypesetStyles()).toMatch(
      /\.typeset :where\(p\) \{\s*font-size: inherit;\s*line-height: inherit;/
    )
  })
})
