/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { PUBLIC_README_BODY } from './scaffold-content'
import { collectTemplateFacts } from './template-facts'
import { decodeTemplateManifest } from './template-manifest'
import { TEMPLATE_LICENSE_MIT } from './template-mirror'
import { renderTemplateWrappers, writeTemplateWrappers } from './template-wrappers'
import type { TemplateWrapperSource } from './template-wrappers'

const manifestFile = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  'templates',
  'hello-world',
  'template.yaml'
)

const source = (hasPublic: boolean): TemplateWrapperSource => {
  const decoded = decodeTemplateManifest(readFileSync(manifestFile, 'utf-8'))
  if (decoded._tag === 'Failure') throw new Error(decoded.failure.message)
  const files = {
    'app.yaml': 'name: hello\n',
    ...(hasPublic ? { 'public/index.html': '' } : {}),
  }
  return {
    slug: 'hello-world',
    manifest: decoded.success,
    facts: collectTemplateFacts('hello-world', files),
  }
}

const dirs: string[] = []
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-template-wrappers-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

describe('renderTemplateWrappers', () => {
  test('a project gets .env.example only: its brief comes from the shared support files', () => {
    const paths = renderTemplateWrappers(source(true), { demo: true }).map(([path]) => path)
    expect(paths).toEqual(['.env.example'])
  })

  test('a published web-facing repository with a public/ adds README, LICENSE and public/README.md', () => {
    const files = renderTemplateWrappers(source(true), {
      demo: true,
      published: { webFacing: true },
    })
    expect(files.map(([path]) => path)).toEqual([
      '.env.example',
      'README.md',
      'LICENSE',
      'public/README.md',
    ])
    expect(Object.fromEntries(files)['LICENSE']).toBe(TEMPLATE_LICENSE_MIT)
    expect(Object.fromEntries(files)['public/README.md']).toBe(PUBLIC_README_BODY)
  })

  test('a headless or public-less published repository gets no public/README.md', () => {
    const headless = renderTemplateWrappers(source(true), {
      demo: true,
      published: { webFacing: false },
    })
    const noPublic = renderTemplateWrappers(source(false), {
      demo: true,
      published: { webFacing: true },
    })
    expect(headless.map(([path]) => path)).not.toContain('public/README.md')
    expect(noPublic.map(([path]) => path)).not.toContain('public/README.md')
  })
})

describe('writeTemplateWrappers', () => {
  test('writes every wrapper, creating public/, and returns the paths written', () => {
    const dir = scratch()
    const written = writeTemplateWrappers(dir, source(true), {
      demo: true,
      published: { webFacing: true },
    })
    expect(written).toEqual(['.env.example', 'README.md', 'LICENSE', 'public/README.md'])
    expect(readFileSync(join(dir, 'public', 'README.md'), 'utf-8')).toBe(PUBLIC_README_BODY)
  })

  test('never overwrites a file the tree already has', () => {
    const dir = scratch()
    writeFileSync(join(dir, '.env.example'), 'MINE\n')
    const written = writeTemplateWrappers(dir, source(true), { demo: true })
    expect(written).toEqual([])
    expect(readFileSync(join(dir, '.env.example'), 'utf-8')).toBe('MINE\n')
  })
})
