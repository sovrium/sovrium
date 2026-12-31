/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `.prettierignore` holds the files that have exactly one writer other than a person.
 *
 * Playwright's snapshot baselines are written only by the Linux regenerator and
 * compared byte for byte, so a formatter re-indenting an `*.aria.yml` makes the next
 * comparison fail. This holds the exclusion, and holds it NARROW: the specs beside the
 * baselines, and YAML elsewhere, stay formatted.
 *
 * The file is read by `bun fmt` (ADR-049), the gate's formatter, so it is asked
 * here: a path is fed through `bun fmt --stdin-filepath` with text the formatter
 * would rewrite. An ignored path comes back byte-identical with exit 0; a
 * formatted one comes back changed, and a language `bun fmt` cannot infer (a
 * `.png` it is not told to skip) exits 2. The paths need not exist.
 */

import { extname, resolve } from 'node:path'
import { describe, expect, it, setDefaultTimeout } from 'bun:test'

/**
 * Every test here starts the formatter.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const ROOT = resolve(import.meta.dir, '../..')

/** Unformatted text in each language the cases use; the formatter changes every one. */
const SENTINEL: Readonly<Record<string, string>> = {
  '.ts': 'const   a=1;\n',
  '.json': '{"a":1}',
  '.yml': 'a:   1\n',
  '.yaml': 'a:   1\n',
  '.md': '*  a\n',
  '.html': '<div   >x</div>',
  '.png': 'not an image',
}

const isIgnored = async (path: string): Promise<boolean> => {
  const sentinel = SENTINEL[extname(path)] ?? 'x'
  const result = Bun.spawnSync([process.execPath, 'fmt', `--stdin-filepath=${path}`], {
    cwd: ROOT,
    stdin: Buffer.from(sentinel),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return result.exitCode === 0 && result.stdout.toString() === sentinel
}

describe('.prettierignore, as bun fmt reads it', () => {
  it.each([
    'specs/theming/__snapshots__/baselines.spec.ts-snapshots/ui-kit-themed-light-chromium-linux.aria.yml',
    'specs/admin/console/x/__snapshots__/y.spec.ts-snapshots/z-chromium-linux.aria.yml',
    'specs/theming/__snapshots__/baselines.spec.ts-snapshots/ui-kit-themed-light-chromium-linux.png',
  ])('excludes the Playwright snapshot baseline %s', async (path) => {
    expect(await isIgnored(path)).toBe(true)
  })

  it.each([
    'src/admin/design/canvas/canvas.json',
    'src/admin/design/design-system/components/Accordion/README.md',
    'src/admin/design/prototype/index.html',
  ])('excludes the console design reference %s', async (path) => {
    expect(await isIgnored(path)).toBe(true)
  })

  // The full JSON Schema snapshot and its split companions have one writer,
  // `sovrium schema --output schemas/app.json`, and Schema Drift holds them byte-equal.
  it.each([
    'schemas/app.json',
    'schemas/app.index.json',
    'schemas/app/_defs.json',
    'schemas/app/name.json',
  ])('excludes the generated JSON Schema file %s', async (path) => {
    expect(await isIgnored(path)).toBe(true)
  })

  it.each([
    'specs/theming/baselines.spec.ts',
    'specs/fixtures/snapshots.ts',
    '.github/dependabot.yml',
    'src/admin/config/design.ts',
    'src/admin/design/README.md',
  ])('keeps formatting %s', async (path) => {
    expect(await isIgnored(path)).toBe(false)
  })

  // The anchored negations re-include two files per library source while the
  // rest of each source directory stays ignored. Both directions, because a
  // formatter that ignored `!` would drop these files from the gate silently.
  it('keeps formatting the re-included library-source files', async () => {
    expect(await isIgnored('scripts/library/sources/brevo/manifest.json')).toBe(false)
    expect(await isIgnored('scripts/library/sources/brevo/overrides.yaml')).toBe(false)
  })

  it('ignores a vendor file put beside them', async () => {
    expect(await isIgnored('scripts/library/sources/brevo/openapi.yaml')).toBe(true)
  })
})
