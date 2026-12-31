/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'

/**
 * E2E specs for the rule that the shipped templates carry no arbitrary Tailwind
 * VARIANT — a bracketed selector in variant position, `[&_a]:underline`,
 * `md:[&_[data-column=Won]]:w-24` — while an app an author writes keeps them.
 *
 * Source story: docs/user-stories/as-developer/cli/template-arbitrary-variants.md
 *   → US-CLI-TEMPLATE-ARBITRARY-VARIANTS
 *
 * A template is the first config a stranger copies, so a selector keyed on
 * markup the engine is free to change is the worst thing it can teach. The
 * layout and part props (`classes`, `columnWidths`, `itemLayout`, …) are what
 * make the rule satisfiable; the drift check is what keeps it true.
 *
 * Scope of the rule, stated so the gate and this spec agree on it:
 *  - REFUSED: a class token one of whose VARIANT segments (everything before
 *    the token's last top-level `:`) contains `[` — `[&_a]:x`, `[&~div]:x`,
 *    `data-[state=open]:x`, `aria-[current=page]:x`, `group-[.open]:x`.
 *  - ALLOWED: an arbitrary VALUE in the utility itself — `text-[13px]`,
 *    `grid-cols-[minmax(0,1fr)_340px]` — which names no markup.
 */

const TEMPLATES_DIR = templatesDir()
const GATE = 'scripts/drift/check-template-arbitrary-classes.ts'

/** Every `.yaml` / `.ts` file under a directory, recursively. */
const configFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return entry === 'node_modules' ? [] : configFiles(path)
    return /\.(ya?ml|ts)$/.test(entry) ? [path] : []
  })

/** The variant part of a class token: everything before its last `:` outside brackets. */
const variantPart = (token: string): string => {
  let depth = 0
  let lastColon = -1
  for (const [index, char] of [...token].entries()) {
    if (char === '[' || char === '(') depth += 1
    else if (char === ']' || char === ')') depth -= 1
    else if (char === ':' && depth === 0) lastColon = index
  }
  return lastColon === -1 ? '' : token.slice(0, lastColon)
}

/** Every `file:line token` of a tree that carries an arbitrary variant. */
const arbitraryVariants = (root: string): readonly string[] =>
  configFiles(root).flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        line
          .split(/[\s"'`]+/)
          .filter((token) => variantPart(token).includes('['))
          .map((token) => `${relative(process.cwd(), file)}:${index + 1} ${token}`)
      )
  )

/** A one-template tree in a temporary directory, with the given class list. */
const fixtureTree = (className: string): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-template-classes-'))
  mkdirSync(join(root, 'demo', 'config', 'pages'), { recursive: true })
  writeFileSync(
    join(root, 'demo', 'config', 'pages', 'home.yaml'),
    [
      'name: home',
      'path: /',
      'components:',
      '  - type: list',
      '    props:',
      `      className: '${className}'`,
      '',
    ].join('\n')
  )
  return root
}

test.describe('US-CLI-TEMPLATE-ARBITRARY-VARIANTS: no arbitrary variants in the shipped templates', () => {
  test(
    'CLI-TEMPLATE-ARBITRARY-VARIANTS-001: no class list in src/templates/ carries an arbitrary variant',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: every config file of every shipped template
      // WHEN: each class token is split into its variants and its utility
      const offenders = arbitraryVariants(TEMPLATES_DIR)

      // THEN: none has a bracketed variant — the layout and part props cover every case
      expect(offenders, offenders.slice(0, 20).join('\n')).toEqual([])
    }
  )

  test(
    'CLI-TEMPLATE-ARBITRARY-VARIANTS-002: the drift check refuses a template whose class list carries an arbitrary variant, naming the file and line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a one-template tree whose list restyles its rows through a descendant selector
      const root = fixtureTree('rounded-lg border [&_li]:px-3')

      // WHEN: the drift check reads it
      const { stdout, stderr, exitCode } = await captureCliCommand('run', [GATE, '--root', root])

      // THEN: it fails, naming the file, the line and the offending token
      expect(exitCode).toBe(1)
      expect(`${stdout}${stderr}`).toContain('demo/config/pages/home.yaml:6')
      expect(`${stdout}${stderr}`).toContain('[&_li]:px-3')
    }
  )

  test(
    'CLI-TEMPLATE-ARBITRARY-VARIANTS-003: the drift check passes a template whose class lists carry arbitrary values but no arbitrary variant',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a one-template tree using arbitrary VALUES and plain responsive variants only
      const root = fixtureTree('grid-cols-[minmax(0,1fr)_340px] text-[13.5px] md:max-w-[653px]')

      // WHEN: the drift check reads it
      const { exitCode } = await captureCliCommand('run', [GATE, '--root', root])

      // THEN: it passes — an arbitrary value names no markup
      expect(exitCode).toBe(0)
    }
  )

  test(
    "CLI-TEMPLATE-ARBITRARY-VARIANTS-004: sovrium validate accepts an author's app whose class list carries an arbitrary variant",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app an author wrote, restyling its list rows through a descendant selector
      const dir = mkdtempSync(join(tmpdir(), 'sovrium-author-classes-'))
      const config = join(dir, 'app.yaml')
      writeFileSync(
        config,
        [
          'name: author-app',
          'pages:',
          '  - name: home',
          '    path: /',
          '    components:',
          '      - type: text',
          '        content: Hello',
          "        props: { className: '[&_a]:underline md:[&_p]:text-lg' }",
          '',
        ].join('\n')
      )

      // WHEN: the author validates it
      const { exitCode } = await captureCliCommand('validate', [config])

      // THEN: it is valid — the rule binds the shipped templates, not the people who use Sovrium
      expect(exitCode).toBe(0)
    }
  )

  test(
    'CLI-TEMPLATE-ARBITRARY-VARIANTS-REGRESSION: the templates carry no arbitrary variant, the drift check refuses one and passes arbitrary values, and an author keeps them',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('CLI-TEMPLATE-ARBITRARY-VARIANTS-001: no class list in src/templates/ carries an arbitrary variant', async () => {
        // GIVEN: every config file of every shipped template
        // WHEN: each class token is split into its variants and its utility
        const offenders = arbitraryVariants(TEMPLATES_DIR)

        // THEN: none has a bracketed variant — the layout and part props cover every case
        expect(offenders, offenders.slice(0, 20).join('\n')).toEqual([])
      })

      await test.step('CLI-TEMPLATE-ARBITRARY-VARIANTS-002: the drift check refuses a template whose class list carries an arbitrary variant, naming the file and line', async () => {
        // GIVEN: a one-template tree whose list restyles its rows through a descendant selector
        const root = fixtureTree('rounded-lg border [&_li]:px-3')

        // WHEN: the drift check reads it
        const { stdout, stderr, exitCode } = await captureCliCommand('run', [GATE, '--root', root])

        // THEN: it fails, naming the file, the line and the offending token
        expect(exitCode).toBe(1)
        expect(`${stdout}${stderr}`).toContain('demo/config/pages/home.yaml:6')
        expect(`${stdout}${stderr}`).toContain('[&_li]:px-3')
      })

      await test.step('CLI-TEMPLATE-ARBITRARY-VARIANTS-003: the drift check passes a template whose class lists carry arbitrary values but no arbitrary variant', async () => {
        // GIVEN: a one-template tree using arbitrary VALUES and plain responsive variants only
        const root = fixtureTree('grid-cols-[minmax(0,1fr)_340px] text-[13.5px] md:max-w-[653px]')

        // WHEN: the drift check reads it
        const { exitCode } = await captureCliCommand('run', [GATE, '--root', root])

        // THEN: it passes — an arbitrary value names no markup
        expect(exitCode).toBe(0)
      })

      await test.step("CLI-TEMPLATE-ARBITRARY-VARIANTS-004: sovrium validate accepts an author's app whose class list carries an arbitrary variant", async () => {
        // GIVEN: an app an author wrote, restyling its list rows through a descendant selector
        const dir = mkdtempSync(join(tmpdir(), 'sovrium-author-classes-'))
        const config = join(dir, 'app.yaml')
        writeFileSync(
          config,
          [
            'name: author-app',
            'pages:',
            '  - name: home',
            '    path: /',
            '    components:',
            '      - type: text',
            '        content: Hello',
            "        props: { className: '[&_a]:underline md:[&_p]:text-lg' }",
            '',
          ].join('\n')
        )

        // WHEN: the author validates it
        const { exitCode } = await captureCliCommand('validate', [config])

        // THEN: it is valid — the rule binds the shipped templates, not the people who use Sovrium
        expect(exitCode).toBe(0)
      })
    }
  )
})
