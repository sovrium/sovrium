/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  RENDERER_OFF,
  buildDocx,
  readPdf,
  readZip,
  rendererEnv,
  wParagraph,
  wordText,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import type { AssetProject } from '@/specs/fixtures/documents'

/**
 * E2E Tests for `sovrium render`
 *
 * User Story: US-CLI-RENDER-COMMAND
 *
 * Each spec lays out a real project — config, templates, partials, sample
 * data — and runs the verb from source with `captureCliCommand`. An exit code
 * at all is part of the contract: a verb that started a server would never
 * exit, and the capture would time out instead.
 */

const INVOICE_HTML = '<h1>Invoice {{invoice.number}}</h1><p>Billed to {{invoice.customer}}</p>'
const SAMPLE = { invoice: { number: 'SAMPLE-0001', customer: 'Sample Customer SARL' } }
const ORDER = { invoice: { number: 'INV-2026-042', customer: 'Atelier Dupont' } }

/** A project with an invoice template, an email template, a Word contract and a letterhead partial. */
const project = (
  extra: { readonly sampleData?: unknown; readonly languages?: unknown } = {}
): Promise<AssetProject> =>
  writeAssetProject(
    {
      name: 'billing-app',
      ...(extra.languages ? { languages: extra.languages } : {}),
      assets: [
        {
          path: 'templates/invoice.html',
          ...(extra.sampleData ? { sampleData: extra.sampleData } : {}),
        },
        { path: 'templates/invoice-email.html' },
        { path: 'templates/contract.docx' },
        { path: 'templates/letter.html' },
        { path: 'partials/letterhead.hbs' },
      ],
    },
    {
      'templates/invoice.html': INVOICE_HTML,
      'templates/invoice-email.html':
        '<style>.total { color: #0f172a; }</style><p class="total">Total due for {{invoice.number}}</p>',
      'templates/contract.docx': buildDocx({
        body: wParagraph('Contract for {{invoice.customer}}'),
      }),
      'templates/letter.html':
        '{{> partials/letterhead}}<h1>{{t "invoice.title"}} {{invoice.number}}</h1>',
      'partials/letterhead.hbs': '<header>Atelier Dupont · Lyon</header>',
    }
  )

/** Write a data file into the project and return its path. */
const dataFile = async (p: AssetProject, name: string, content: string): Promise<string> => {
  const path = join(p.dir, name)
  await writeFile(path, content, 'utf8')
  return path
}

const render = (
  p: AssetProject,
  args: readonly string[],
  env: Record<string, string> = RENDERER_OFF
) => captureCliCommand('render', [...args, '--config', p.configPath], { env, timeout: 60_000 })

test.describe('US-CLI-RENDER-COMMAND: Preview a template asset offline', () => {
  test(
    'CLI-RENDER-001: render prints a template asset filled from a JSON data file and exits 0 without starting a server',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project and an order to preview the invoice with
      const p = await project()
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))

        // WHEN: The invoice is rendered from inside the project, the config discovered
        const result = await captureCliCommand(
          'render',
          ['templates/invoice.html', '--data', data],
          {
            cwd: p.dir,
            env: RENDERER_OFF,
            timeout: 60_000,
          }
        )

        // THEN: It printed the filled template and exited by itself
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('<h1>Invoice INV-2026-042</h1>')
        expect(result.stdout).toContain('Billed to Atelier Dupont')
        expect(result.stdout).not.toMatch(/listening|Server running/i)
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-002: Without a data file, render uses the sampleData of the asset',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An invoice template carrying its sample values
      const p = await project({ sampleData: SAMPLE })
      try {
        // WHEN: It is rendered with no data file
        const result = await render(p, ['templates/invoice.html'])

        // THEN: The sample values were used
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('<h1>Invoice SAMPLE-0001</h1>')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-003: A YAML data file is read like a JSON one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The order written in YAML
      const p = await project()
      try {
        const data = await dataFile(
          p,
          'order.yaml',
          'invoice:\n  number: INV-2026-042\n  customer: Atelier Dupont\n'
        )

        // WHEN: The invoice is rendered with it
        const result = await render(p, ['templates/invoice.html', '--data', data])

        // THEN: The YAML values were used
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('<h1>Invoice INV-2026-042</h1>')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-004: out writes the rendered template to the file and prints nothing on stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An order to preview
      const p = await project()
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))
        const out = join(p.dir, 'preview.html')

        // WHEN: The invoice is rendered to a file
        const result = await render(p, ['templates/invoice.html', '--data', data, '--out', out])

        // THEN: The file holds the render, and stdout stays clean for piping
        expect(result.exitCode).toBe(0)
        expect(await readFile(out, 'utf8')).toContain('<h1>Invoice INV-2026-042</h1>')
        expect(result.stdout.trim()).toBe('')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-005: out with a pdf extension renders an HTML asset through the browser engine into a PDF',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A browser engine and an order
      const p = await project()
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))
        const out = join(p.dir, 'invoice.pdf')

        // WHEN: The invoice is rendered to a PDF
        const result = await render(
          p,
          ['templates/invoice.html', '--data', data, '--out', out],
          rendererEnv()
        )

        // THEN: The file is a PDF carrying the values
        expect(result.exitCode).toBe(0)
        const pdf = await readPdf(await readFile(out))
        expect(pdf.pageCount).toBe(1)
        expect(pdf.pageTexts[0]).toContain('Invoice INV-2026-042')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-006: out with a pdf extension and no browser engine exits 1 with renderer_unavailable naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: No browser engine
      const p = await project({ sampleData: SAMPLE })
      try {
        // WHEN: A PDF is asked for
        const result = await render(p, [
          'templates/invoice.html',
          '--out',
          join(p.dir, 'invoice.pdf'),
        ])

        // THEN: It says which variable turns rendering on
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('renderer_unavailable')
        expect(result.stderr).toContain('RENDERER_PROVIDER')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-007: A Word template is filled into the out file, and without out it is refused naming the flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The Word contract template and an order
      const p = await project()
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))
        const out = join(p.dir, 'contract.docx')

        // WHEN: It is rendered to a file, then to stdout
        const toFile = await render(p, ['templates/contract.docx', '--data', data, '--out', out])
        const toStdout = await render(p, ['templates/contract.docx', '--data', data])

        // THEN: The file is the filled Word document
        expect(toFile.exitCode).toBe(0)
        const body = wordText(readZip(await readFile(out))['word/document.xml'] ?? '')
        expect(body).toContain('Contract for Atelier Dupont')

        // AND: Binary output to a terminal is refused, naming the flag
        expect(toStdout.exitCode).toBe(1)
        expect(toStdout.stderr).toContain('templates/contract.docx renders to a file; pass --out')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-008: email prints the HTML as email/send would deliver it, its style rules inlined and its style block gone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The invoice email template, styled with a style block
      const p = await project()
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))

        // WHEN: It is rendered as an email
        const result = await render(p, ['templates/invoice-email.html', '--data', data, '--email'])

        // THEN: The rule sits on the element and the block is gone
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toMatch(/<p[^>]*class="total"[^>]*style="[^"]*color:\s*#0f172a/)
        expect(result.stdout).not.toContain('<style')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-009: A value from the data file that contains markup is printed escaped, as in a run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Data whose customer name carries a script
      const p = await project()
      try {
        const data = await dataFile(
          p,
          'order.json',
          JSON.stringify({ invoice: { number: 'INV-1', customer: '<script>alert(1)</script>' } })
        )

        // WHEN: The invoice is rendered
        const result = await render(p, ['templates/invoice.html', '--data', data])

        // THEN: The script is text, not markup
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
        expect(result.stdout).not.toContain('<script>')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-010: A path no template asset declares exits 1 naming the path and the declared templates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A typo in the asset path
      const p = await project()
      try {
        // WHEN: It is rendered
        const result = await render(p, ['templates/invoce.html'])

        // THEN: The error names the path and lists what exists
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('templates/invoce.html is not a declared template asset')
        expect(result.stderr).toContain('templates/invoice.html')
        expect(result.stderr).toContain('templates/contract.docx')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-011: Partials and translations render as in a run, in the language locale names',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A letter with a letterhead partial and a translated title
      const p = await project({
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
          translations: { en: { 'invoice.title': 'Invoice' }, fr: { 'invoice.title': 'Facture' } },
        },
      })
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))

        // WHEN: It is rendered in French
        const result = await render(p, ['templates/letter.html', '--data', data, '--locale', 'fr'])

        // THEN: The partial and the French title are there
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('<header>Atelier Dupont · Lyon</header>')
        expect(result.stdout).toContain('<h1>Facture INV-2026-042</h1>')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-012: render succeeds with an unreachable database, since it reads none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A database address nothing listens on
      const p = await project({ sampleData: SAMPLE })
      try {
        // WHEN: The invoice is rendered
        const result = await render(p, ['templates/invoice.html'], {
          ...RENDERER_OFF,
          DATABASE_URL: 'postgres://sovrium:sovrium@127.0.0.1:1/unreachable',
        })

        // THEN: It rendered all the same
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('<h1>Invoice SAMPLE-0001</h1>')
      } finally {
        await p.cleanup()
      }
    }
  )

  test(
    'CLI-RENDER-REGRESSION: A developer previews an invoice from its sample data, then as a PDF and as an email, without starting the app',
    { tag: '@regression' },
    async () => {
      const p = await project({
        sampleData: SAMPLE,
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
          translations: { en: { 'invoice.title': 'Invoice' }, fr: { 'invoice.title': 'Facture' } },
        },
      })
      try {
        const data = await dataFile(p, 'order.json', JSON.stringify(ORDER))

        await test.step('CLI-RENDER-001: render prints a template asset filled from a JSON data file and exits 0 without starting a server', async () => {
          const result = await render(p, ['templates/invoice.html', '--data', data])
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('<h1>Invoice INV-2026-042</h1>')
        })

        await test.step('CLI-RENDER-002: Without a data file, render uses the sampleData of the asset', async () => {
          expect((await render(p, ['templates/invoice.html'])).stdout).toContain('SAMPLE-0001')
        })

        await test.step('CLI-RENDER-003: A YAML data file is read like a JSON one', async () => {
          const yaml = await dataFile(p, 'order.yaml', 'invoice:\n  number: INV-YAML-7\n')
          expect((await render(p, ['templates/invoice.html', '--data', yaml])).stdout).toContain(
            'INV-YAML-7'
          )
        })

        await test.step('CLI-RENDER-004: out writes the rendered template to the file and prints nothing on stdout', async () => {
          const out = join(p.dir, 'preview.html')
          const result = await render(p, ['templates/invoice.html', '--data', data, '--out', out])
          expect(result.stdout.trim()).toBe('')
          expect(await readFile(out, 'utf8')).toContain('INV-2026-042')
        })

        await test.step('CLI-RENDER-005: out with a pdf extension renders an HTML asset through the browser engine into a PDF', async () => {
          const out = join(p.dir, 'invoice.pdf')
          await render(p, ['templates/invoice.html', '--data', data, '--out', out], rendererEnv())
          expect((await readPdf(await readFile(out))).pageTexts[0]).toContain(
            'Invoice INV-2026-042'
          )
        })

        await test.step('CLI-RENDER-006: out with a pdf extension and no browser engine exits 1 with renderer_unavailable naming the variable', async () => {
          const result = await render(p, ['templates/invoice.html', '--out', join(p.dir, 'x.pdf')])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('renderer_unavailable')
        })

        await test.step('CLI-RENDER-007: A Word template is filled into the out file, and without out it is refused naming the flag', async () => {
          const out = join(p.dir, 'contract.docx')
          await render(p, ['templates/contract.docx', '--data', data, '--out', out])
          expect(wordText(readZip(await readFile(out))['word/document.xml'] ?? '')).toContain(
            'Contract for Atelier Dupont'
          )
          expect((await render(p, ['templates/contract.docx', '--data', data])).exitCode).toBe(1)
        })

        await test.step('CLI-RENDER-008: email prints the HTML as email/send would deliver it, its style rules inlined and its style block gone', async () => {
          const result = await render(p, [
            'templates/invoice-email.html',
            '--data',
            data,
            '--email',
          ])
          expect(result.stdout).not.toContain('<style')
          expect(result.stdout).toMatch(/style="[^"]*color:\s*#0f172a/)
        })

        await test.step('CLI-RENDER-009: A value from the data file that contains markup is printed escaped, as in a run', async () => {
          const evil = await dataFile(
            p,
            'evil.json',
            JSON.stringify({ invoice: { customer: '<b>x</b>' } })
          )
          expect((await render(p, ['templates/invoice.html', '--data', evil])).stdout).toContain(
            '&lt;b&gt;x&lt;/b&gt;'
          )
        })

        await test.step('CLI-RENDER-010: A path no template asset declares exits 1 naming the path and the declared templates', async () => {
          const result = await render(p, ['templates/missing.html'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('is not a declared template asset')
        })

        await test.step('CLI-RENDER-011: Partials and translations render as in a run, in the language locale names', async () => {
          const result = await render(p, [
            'templates/letter.html',
            '--data',
            data,
            '--locale',
            'fr',
          ])
          expect(result.stdout).toContain('<h1>Facture INV-2026-042</h1>')
          expect(result.stdout).toContain('Atelier Dupont · Lyon')
        })

        await test.step('CLI-RENDER-012: render succeeds with an unreachable database, since it reads none', async () => {
          const result = await render(p, ['templates/invoice.html'], {
            ...RENDERER_OFF,
            DATABASE_URL: 'postgres://sovrium:sovrium@127.0.0.1:1/unreachable',
          })
          expect(result.exitCode).toBe(0)
        })
      } finally {
        await p.cleanup()
      }
    }
  )
})
