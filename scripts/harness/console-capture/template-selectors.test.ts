/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT, toRepoRelative, walkSync } from '../../lib/drift/walk'
import { formatUnstampedHooksLine, parseSelectorConfig } from './template-mode'

/**
 * `template-selectors.json`'s `unstamped.hooks`, held against the renderer.
 *
 * The allow-list is only safe while it names what it claims to name: hooks the
 * markdown renderer writes, and nothing a component renderer writes. Both
 * directions are read off `src/presentation` rather than asserted, so a hook
 * that is renamed (a dead entry) or a component that starts writing a hooked
 * value (a hidden missing stamp) fails here instead of silently changing what
 * G3 reports.
 */

const config = parseSelectorConfig(
  JSON.parse(readFileSync(join(import.meta.dir, 'template-selectors.json'), 'utf8')) as unknown
)
const hooks = config.unstamped?.hooks?.['data-component'] ?? []

/** The files allowed to write a hooked value: the markdown renderer. */
const MARKDOWN_HOOK_WRITERS: readonly string[] = [
  'src/presentation/render/markdown/',
  'src/presentation/render/page/markdown-article.tsx',
  'src/presentation/render/registry/text-components.tsx',
]

const JSX_ATTRIBUTE = /^\s*data-component="([a-z-]+)"\s*$/
const HTML_STRING = /<[a-zA-Z][^<>]*?\sdata-component="([a-z-]+)"/g
const COMMENT = /^\s*(\*|\/\/|\/\*|\{\/\*)/

/** Every literal `data-component="<value>"` WRITE in src/presentation, with its file. */
const writes: readonly { readonly value: string; readonly file: string }[] = walkSync({
  root: join(REPO_ROOT, 'src', 'presentation'),
  extensions: ['.ts', '.tsx'],
  excludeTests: true,
}).flatMap((absolute) => {
  const file = toRepoRelative(absolute)
  return readFileSync(absolute, 'utf8')
    .split('\n')
    .flatMap((line) =>
      COMMENT.test(line)
        ? []
        : [
            ...(JSX_ATTRIBUTE.exec(line)?.slice(1, 2) ?? []),
            ...[...line.matchAll(HTML_STRING)].map((m) => m[1] ?? ''),
          ]
    )
    .map((value) => ({ value, file }))
})

const isMarkdownWriter = (file: string): boolean =>
  MARKDOWN_HOOK_WRITERS.some((prefix) => file.startsWith(prefix))

describe('template-selectors.json — unstamped hooks (DEC-211 point 4)', () => {
  test('the scan reads the renderer (floor: it finds the markdown article wrapper)', () => {
    expect(writes.length).toBeGreaterThan(20)
    expect(writes.some((w) => w.value === 'markdown' && isMarkdownWriter(w.file))).toBe(true)
  })

  test('the live selector keeps both halves', () => {
    expect(config.unstamped?.live).toBe(
      '[data-island]:not([data-component-type]), [data-component]:not([data-component-type])'
    )
    expect(Object.keys(config.unstamped?.hooks ?? {})).toEqual(['data-component'])
  })

  test('every hook is a value the renderer writes — no dead entry', () => {
    const written = new Set(writes.map((w) => w.value))
    expect(hooks.filter((value) => !written.has(value))).toEqual([])
  })

  test('every write of a hooked value is the markdown renderer — never a component renderer', () => {
    const offenders = writes
      .filter((w) => hooks.includes(w.value) && !isMarkdownWriter(w.file))
      .map((w) => `${w.file}: ${w.value}`)
    expect(offenders).toEqual([])
  })

  test('the `[data-component]` half still earns its place: components are written with it', () => {
    // `record-field`, a static `file-upload`, … carry `data-component` and no
    // type stamp. Dropping the half would make them invisible to G3; hooking
    // them would hide the missing stamp. Neither is allowed.
    const outside = new Set(writes.filter((w) => !isMarkdownWriter(w.file)).map((w) => w.value))
    expect(outside.has('record-field')).toBe(true)
    expect(hooks.filter((value) => outside.has(value))).toEqual([])
  })
})

describe('formatUnstampedHooksLine', () => {
  test('names each excluded hook with its count, most first', () => {
    expect(formatUnstampedHooksLine({ alert: 1, markdown: 3, icon: 1 })).toContain(
      'excluded markdown 3, alert 1, icon 1'
    )
  })

  test('says `none` at zero, so the scope still shows', () => {
    expect(formatUnstampedHooksLine({})).toContain('excluded none')
  })
})
