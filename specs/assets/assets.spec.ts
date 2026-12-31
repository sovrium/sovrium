/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  RENDERER_OFF,
  makeTestPdf,
  readPdf,
  rendererEnv,
  startAssetProject,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import { makeTestPng, readPngDimensions } from '@/specs/fixtures/image'

/**
 * E2E Tests for private assets
 *
 * User Story: US-ASSETS-ASSETS
 *
 * Assets are files on disk beside the config, so every spec lays out a real
 * project directory (`writeAssetProject`) and boots or validates it the way an
 * operator does. "Never served" is asserted against the routes that could
 * serve a file — the site root, the public directory, the bucket file API —
 * each with a positive control proving that route is live.
 */

const BADGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200">' +
  '<rect width="400" height="200" fill="#0f172a"/>' +
  '<text x="20" y="110" font-size="32" fill="#ffffff">{{attendee.name}}</text></svg>'

const INVOICE_HTML =
  '<html><body><img src="images/logo.png" width="120"><h1>Invoice {{invoice.number}}</h1>' +
  '<p>Confidential layout — Atelier Dupont</p></body></html>'

/** The asset size limit: 10 MB, counted in binary megabytes. */
const TEN_MB = 10 * 1024 * 1024

/** A valid PDF padded with trailing whitespace to exactly `size` bytes. */
const paddedPdf = (size: number): Buffer => {
  const pdf = makeTestPdf(['Spring 2026 catalogue'])
  return Buffer.concat([pdf, Buffer.alloc(size - pdf.length, 0x20)])
}

/** A one-step automation reading a template from an asset and answering with the result. */
const renderWith = (operator: 'generateImage' | 'generatePdf', asset: string) => ({
  name: 'render',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'render',
      type: 'document',
      operator,
      props: {
        template: { asset },
        data: { attendee: '{{trigger.data}}', invoice: '{{trigger.data}}' },
        output: { filename: operator === 'generatePdf' ? 'invoice.pdf' : 'badge.png' },
      },
    },
    {
      name: 'answer',
      type: 'webhook',
      operator: 'response',
      props: { status: 200, body: { output: '{{steps.render}}' } },
    },
  ],
})

/** Validate a project's config and return the exit code and everything it printed. */
const validateProject = async (
  configPath: string
): Promise<{ readonly exitCode: number | null; readonly message: string }> => {
  const result = await captureCliCommand('validate', [configPath])
  return { exitCode: result.exitCode, message: `${result.stdout}\n${result.stderr}` }
}

/** A billing app listing the brand kit as a shared folder and declaring one asset. */
const sharedKitAppYaml = (assetPath: string): string =>
  [
    'name: billing-app',
    'sharedFolders:',
    '  - ../../brand-kit',
    'assets:',
    `  - path: ${assetPath}`,
    '',
  ].join('\n')

/** POST a webhook on a CLI-started server and return the parsed body. */
const postWebhook = async (
  url: string,
  data: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  const response = await fetch(`${url}/api/automations/render/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  return { ...((await response.json()) as Record<string, unknown>), status: response.status }
}

test.describe('US-ASSETS-ASSETS: Private assets', () => {
  test(
    'APP-ASSETS-001: A file declared in assets is read by an action through its asset path',
    { tag: ['@spec', '@domain:assets'] },
    async ({ storage }) => {
      // GIVEN: A project shipping its badge design as a private SVG asset
      const project = await writeAssetProject(
        {
          name: 'events-app',
          assets: [{ path: 'templates/badge.svg', description: 'Attendee badge' }],
          automations: [renderWith('generateImage', 'templates/badge.svg')],
        },
        { 'templates/badge.svg': BADGE_SVG }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...RENDERER_OFF })

      try {
        // WHEN: A badge is rendered from the asset
        const body = await postWebhook(server.url, { name: 'Alice Martin' })

        // THEN: The image was rendered from the asset, at its declared size
        expect(body.status).toBe(200)
        const output = body.output as { key: string }
        expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
          width: 400,
          height: 200,
        })
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-002: An image declared in assets and referenced by its path in an HTML template is embedded without any network request',
    { tag: ['@spec', '@domain:assets'] },
    async ({ storage, mockServer }) => {
      // GIVEN: An invoice layout referencing the company logo by its asset path
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'templates/invoice.html' }, { path: 'images/logo.png' }],
          automations: [renderWith('generatePdf', 'templates/invoice.html')],
        },
        { 'templates/invoice.html': INVOICE_HTML, 'images/logo.png': makeTestPng(120, 40) }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...rendererEnv() })

      try {
        // WHEN: An invoice is rendered
        const body = await postWebhook(server.url, { number: 'INV-2026-0042' })

        // THEN: The PDF carries the logo, drawn from the asset…
        expect(body.status).toBe(200)
        const pdf = await readPdf(
          (await storage.getFile((body.output as { key: string }).key)).content
        )
        expect(pdf.pageTexts[0]).toContain('Invoice INV-2026-0042')
        expect(pdf.imageCounts[0]).toBe(1)

        // AND: …with no request leaving the engine
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-003: No route serves a declared asset and its path answers 404 at the site root and under the file API',
    { tag: ['@spec', '@domain:assets'] },
    async ({ storage }) => {
      // GIVEN: A project with a confidential invoice layout as an asset, and a
      // page so the site root is live
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'templates/invoice.html' }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Billing', description: 'Billing' },
              components: [{ type: 'text', element: 'h1', content: 'Billing' }],
            },
          ],
        },
        { 'templates/invoice.html': INVOICE_HTML }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...RENDERER_OFF })

      try {
        // WHEN: The asset is requested every way a file could be served
        const control = await fetch(`${server.url}/`)
        const attempts = await Promise.all(
          [
            '/templates/invoice.html',
            '/assets/templates/invoice.html',
            '/api/buckets/system/files/templates/invoice.html',
          ].map(async (path) => {
            const response = await fetch(`${server.url}${path}`)
            return { path, status: response.status, body: await response.text() }
          })
        )

        // THEN: The site itself answers (the control)…
        expect(control.status).toBe(200)

        // AND: …but every attempt answers 404 and none leaks the layout
        for (const attempt of attempts) {
          expect(attempt.status, attempt.path).toBe(404)
          expect(attempt.body, attempt.path).not.toContain('Confidential layout')
        }
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-004: An app whose declared asset sits inside the public directory it serves refuses to start naming the path and serves nothing',
    { tag: ['@spec', '@domain:assets'] },
    async ({ storage }) => {
      // GIVEN: An operator who points the public directory at the project
      // itself, where a public file and a private asset both live
      const project = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'templates/invoice.html' }] },
        { 'templates/invoice.html': INVOICE_HTML, 'robots.txt': 'User-agent: *\nAllow: /\n' }
      )
      const publicDir = join(project.dir, 'site')
      await mkdir(publicDir, { recursive: true })
      await writeFile(join(publicDir, 'robots.txt'), 'User-agent: *\nAllow: /\n')

      try {
        // WHEN: The app is started serving the project directory
        const outcome = await startAssetProject(
          project,
          { ...storage.getEnv(), ...RENDERER_OFF },
          { publicDir: project.dir }
        ).then(
          async (server) => {
            await server.cleanup()
            return undefined
          },
          (error: unknown) => error
        )

        // THEN: The start is refused, naming the asset that would be served
        expect(outcome).toBeInstanceOf(Error)
        expect((outcome as Error).message).toContain('templates/invoice.html')

        // AND: The same app serving a public directory that holds no asset
        // starts and serves it (the positive control)
        const server = await startAssetProject(
          project,
          { ...storage.getEnv(), ...RENDERER_OFF },
          { publicDir }
        )
        try {
          expect((await fetch(`${server.url}/robots.txt`)).status).toBe(200)
          expect((await fetch(`${server.url}/templates/invoice.html`)).status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-005: A path that is absolute or contains a parent segment is refused by validate naming the entry',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: Two projects reaching outside themselves by spelling, and one that does not
      const escaping = await Promise.all(
        ['/etc/passwd', '../shared/invoice.html'].map((path) =>
          writeAssetProject({ name: 'billing-app', assets: [{ path }] }, {})
        )
      )
      const contained = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'templates/invoice.html' }] },
        { 'templates/invoice.html': INVOICE_HTML }
      )

      try {
        // WHEN: Each is validated
        const refused = await Promise.all(escaping.map((p) => validateProject(p.configPath)))
        const accepted = await validateProject(contained.configPath)

        // THEN: The escaping paths are refused, each naming the assets entry
        for (const result of refused) {
          expect(result.exitCode).not.toBe(0)
          expect(result.message).toContain('assets')
          expect(result.message).toMatch(/relative to the config directory/)
        }

        // AND: The contained path validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await Promise.all([...escaping, contained].map((p) => p.cleanup()))
      }
    }
  )

  test(
    'APP-ASSETS-006: A symbolic link that resolves outside the project directory is refused by validate naming the path',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A file outside the project, reached through a link that reads
      // like an ordinary relative path
      const outside = await mkdtemp(join(tmpdir(), 'sovrium-outside-'))
      const secret = join(outside, 'payroll.html')
      await writeFile(secret, '<p>Payroll — do not distribute</p>')
      const project = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'templates/shared.html' }] },
        {},
        { 'templates/shared.html': secret }
      )

      try {
        // WHEN: It is validated
        const result = await validateProject(project.configPath)

        // THEN: The link is refused, naming the declared path
        expect(result.exitCode).not.toBe(0)
        expect(result.message).toContain('templates/shared.html')
        expect(result.message).toMatch(/outside|project directory/i)
      } finally {
        await project.cleanup()
        await rm(outside, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-ASSETS-007: A declared asset whose file does not exist is refused by validate naming the path',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A project declaring a template it forgot to ship, and the same
      // project with the file present
      const config = { name: 'billing-app', assets: [{ path: 'templates/credit-note.html' }] }
      const missing = await writeAssetProject(config, {})
      const present = await writeAssetProject(config, {
        'templates/credit-note.html': '<h1>Credit note</h1>',
      })

      try {
        // WHEN: Both are validated
        const refused = await validateProject(missing.configPath)
        const accepted = await validateProject(present.configPath)

        // THEN: The missing file is refused by name; the shipped one validates
        expect(refused.exitCode).not.toBe(0)
        expect(refused.message).toContain('templates/credit-note.html')
        expect(accepted.exitCode).toBe(0)
      } finally {
        await missing.cleanup()
        await present.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-008: A file whose content does not match its declared kind is refused by validate naming the path and the kind',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A "Word template" that is really a renamed text file
      const project = await writeAssetProject(
        { name: 'contracts-app', assets: [{ path: 'templates/contract.docx' }] },
        { 'templates/contract.docx': 'Contract between {{client.name}} and Atelier Dupont' }
      )

      try {
        // WHEN: It is validated
        const result = await validateProject(project.configPath)

        // THEN: It is refused before any automation could trip on it
        expect(result.exitCode).not.toBe(0)
        expect(result.message).toContain('templates/contract.docx')
        expect(result.message).toContain('docx')
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-009: An action naming an asset path that is not declared is refused by validate naming the automation and the path',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: An automation reading a template the assets list never declared
      // (the file exists on disk: declaring it is what makes it an asset)
      const project = await writeAssetProject(
        {
          name: 'events-app',
          assets: [{ path: 'templates/badge.svg' }],
          automations: [renderWith('generateImage', 'templates/speaker-badge.svg')],
        },
        { 'templates/badge.svg': BADGE_SVG, 'templates/speaker-badge.svg': BADGE_SVG }
      )

      try {
        // WHEN: It is validated
        const result = await validateProject(project.configPath)

        // THEN: It is refused, naming the automation and the undeclared path
        expect(result.exitCode).not.toBe(0)
        expect(result.message).toContain('render')
        expect(result.message).toContain('templates/speaker-badge.svg')
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-010: Two entries declaring the same path are refused by validate',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A logo declared twice
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'images/logo.png' }, { path: 'images/logo.png', description: 'Logo' }],
        },
        { 'images/logo.png': makeTestPng(10, 10) }
      )

      try {
        // WHEN: It is validated
        const result = await validateProject(project.configPath)

        // THEN: It is refused
        expect(result.exitCode).not.toBe(0)
        expect(result.message).toContain('declared only once')
      } finally {
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-011: A declared asset larger than 10 MB is refused by validate naming the path and the limit',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A product brochure one byte over the limit, and the same
      // project with a brochure of exactly 10 MB (the limit is inclusive)
      const config = {
        name: 'catalogue-app',
        assets: [{ path: 'documents/brochure-2026.pdf' }],
      }
      const oversized = await writeAssetProject(config, {
        'documents/brochure-2026.pdf': paddedPdf(TEN_MB + 1),
      })
      const atLimit = await writeAssetProject(config, {
        'documents/brochure-2026.pdf': paddedPdf(TEN_MB),
      })

      try {
        // WHEN: Both are validated
        const refused = await validateProject(oversized.configPath)
        const accepted = await validateProject(atLimit.configPath)

        // THEN: The heavy file is refused, naming it and the limit…
        expect(refused.exitCode).not.toBe(0)
        expect(refused.message).toContain('documents/brochure-2026.pdf')
        expect(refused.message).toContain('10 MB')

        // AND: …while a file of exactly 10 MB validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await oversized.cleanup()
        await atLimit.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-012: A declared asset whose real path is inside the public directory beside the config directly or through a symbolic link is refused by validate naming the path',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: The standing terms declared as an asset inside `public/`, the
      // same terms reached through a link from `templates/` into `public/`,
      // and the terms kept outside `public/`
      const terms = makeTestPdf(['General terms of sale 2026'])
      const direct = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'public/legal/terms.pdf' }] },
        { 'public/legal/terms.pdf': terms }
      )
      const linked = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'templates/terms.pdf' }] },
        { 'public/legal/terms.pdf': terms },
        { 'templates/terms.pdf': '../public/legal/terms.pdf' }
      )
      const outside = await writeAssetProject(
        { name: 'billing-app', assets: [{ path: 'legal/terms.pdf' }] },
        { 'legal/terms.pdf': terms, 'public/robots.txt': 'User-agent: *\n' }
      )

      try {
        // WHEN: The three projects are validated
        const inPublic = await validateProject(direct.configPath)
        const throughLink = await validateProject(linked.configPath)
        const kept = await validateProject(outside.configPath)

        // THEN: Both assets the public directory would serve are refused, naming the path
        expect(inPublic.exitCode).not.toBe(0)
        expect(inPublic.message).toContain('public/legal/terms.pdf')
        expect(throughLink.exitCode).not.toBe(0)
        expect(throughLink.message).toContain('templates/terms.pdf')

        // AND: The asset kept outside the public directory validates (the control)
        expect(kept.exitCode).toBe(0)
      } finally {
        await direct.cleanup()
        await linked.cleanup()
        await outside.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-013: An asset path into a folder the app lists as a shared folder is refused by validate naming the path, while the same file inside the app validates',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: a monorepo whose brand kit holds an invoice template, and a
      //        billing app that lists the kit as a shared folder and declares
      //        the kit's template as one of its assets
      const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-assets-shared-')))
      const root = join(scratch, 'atelier-suite')
      const appDir = join(root, 'apps', 'billing')
      await mkdir(join(root, 'brand-kit', 'templates'), { recursive: true })
      await mkdir(join(appDir, 'templates'), { recursive: true })
      await writeFile(join(root, 'brand-kit', 'templates', 'invoice.html'), '<h1>Invoice</h1>')
      await writeFile(join(appDir, 'templates', 'invoice.html'), '<h1>Invoice</h1>')
      const configPath = join(appDir, 'app.yaml')
      try {
        // WHEN: it is validated
        await writeFile(configPath, sharedKitAppYaml('../../brand-kit/templates/invoice.html'))
        const refused = await validateProject(configPath)

        // THEN: it is refused, naming the declared path: listing a shared
        //       folder opens it to $ref, never to an asset path
        expect(refused.exitCode).not.toBe(0)
        expect(refused.message).toContain('../../brand-kit/templates/invoice.html')

        // AND: the same app declaring its own copy of the template validates,
        //      so the refusal is about where the file is
        await writeFile(configPath, sharedKitAppYaml('templates/invoice.html'))
        const accepted = await validateProject(configPath)
        expect(accepted.exitCode, accepted.message).toBe(0)
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-ASSETS-REGRESSION: A developer ships an invoice template its logo and its font as private assets that render and can never be downloaded',
    { tag: ['@regression', '@domain:assets'] },
    async ({ storage }) => {
      test.setTimeout(120_000)
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [
            { path: 'templates/invoice.html' },
            { path: 'templates/badge.svg' },
            { path: 'images/logo.png' },
          ],
          automations: [
            renderWith('generatePdf', 'templates/invoice.html'),
            { ...renderWith('generateImage', 'templates/badge.svg'), name: 'badge' },
          ],
        },
        {
          'templates/invoice.html': INVOICE_HTML,
          'templates/badge.svg': BADGE_SVG,
          'images/logo.png': makeTestPng(120, 40),
          'robots.txt': 'User-agent: *\n',
        }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...rendererEnv() })

      try {
        await test.step('APP-ASSETS-001: A file declared in assets is read by an action through its asset path', async () => {
          const response = await fetch(`${server.url}/api/automations/badge/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Alice Martin' }),
          })
          expect(response.status).toBe(200)
        })

        await test.step('APP-ASSETS-002: An image declared in assets and referenced by its path in an HTML template is embedded without any network request', async () => {
          const body = await postWebhook(server.url, { number: 'INV-1' })
          const pdf = await readPdf(
            (await storage.getFile((body.output as { key: string }).key)).content
          )
          expect(pdf.imageCounts[0]).toBe(1)
        })

        await test.step('APP-ASSETS-003: No route serves a declared asset and its path answers 404 at the site root and under the file API', async () => {
          expect(
            (await fetch(`${server.url}/api/buckets/system/files/templates/invoice.html`)).status
          ).toBe(404)
        })
      } finally {
        await server.cleanup()
      }

      try {
        await test.step('APP-ASSETS-004: An app whose declared asset sits inside the public directory it serves refuses to start naming the path and serves nothing', async () => {
          const refused = await startAssetProject(
            project,
            { ...storage.getEnv(), ...RENDERER_OFF },
            { publicDir: project.dir }
          ).then(
            async (started) => {
              await started.cleanup()
              return undefined
            },
            (error: unknown) => error
          )
          expect(refused).toBeInstanceOf(Error)
          expect((refused as Error).message).toContain('templates/invoice.html')
        })

        await test.step('APP-ASSETS-012: A declared asset whose real path is inside the public directory beside the config directly or through a symbolic link is refused by validate naming the path', async () => {
          const linked = await writeAssetProject(
            { name: 'billing-app', assets: [{ path: 'templates/terms.pdf' }] },
            { 'public/legal/terms.pdf': makeTestPdf(['Terms']) },
            { 'templates/terms.pdf': '../public/legal/terms.pdf' }
          )
          try {
            expect((await validateProject(linked.configPath)).message).toContain(
              'templates/terms.pdf'
            )
          } finally {
            await linked.cleanup()
          }
        })

        await test.step('APP-ASSETS-005: A path that is absolute or contains a parent segment is refused by validate naming the entry', async () => {
          const escaping = await writeAssetProject(
            { name: 'billing-app', assets: [{ path: '../x.html' }] },
            {}
          )
          try {
            expect((await validateProject(escaping.configPath)).exitCode).not.toBe(0)
          } finally {
            await escaping.cleanup()
          }
        })

        await test.step('APP-ASSETS-006: A symbolic link that resolves outside the project directory is refused by validate naming the path', async () => {
          const outside = await mkdtemp(join(tmpdir(), 'sovrium-outside-'))
          await writeFile(join(outside, 'payroll.html'), '<p>Payroll</p>')
          const linked = await writeAssetProject(
            { name: 'billing-app', assets: [{ path: 'templates/shared.html' }] },
            {},
            { 'templates/shared.html': join(outside, 'payroll.html') }
          )
          try {
            expect((await validateProject(linked.configPath)).message).toContain(
              'templates/shared.html'
            )
          } finally {
            await linked.cleanup()
            await rm(outside, { recursive: true, force: true })
          }
        })

        await test.step('APP-ASSETS-007: A declared asset whose file does not exist is refused by validate naming the path', async () => {
          const missing = await writeAssetProject(
            { name: 'billing-app', assets: [{ path: 'templates/credit-note.html' }] },
            {}
          )
          try {
            expect((await validateProject(missing.configPath)).message).toContain(
              'templates/credit-note.html'
            )
          } finally {
            await missing.cleanup()
          }
        })

        await test.step('APP-ASSETS-008: A file whose content does not match its declared kind is refused by validate naming the path and the kind', async () => {
          const renamed = await writeAssetProject(
            { name: 'contracts-app', assets: [{ path: 'templates/contract.docx' }] },
            { 'templates/contract.docx': 'plain text' }
          )
          try {
            const result = await validateProject(renamed.configPath)
            expect(result.exitCode).not.toBe(0)
            expect(result.message).toContain('docx')
          } finally {
            await renamed.cleanup()
          }
        })

        await test.step('APP-ASSETS-009: An action naming an asset path that is not declared is refused by validate naming the automation and the path', async () => {
          const undeclared = await writeAssetProject(
            {
              name: 'events-app',
              assets: [{ path: 'templates/badge.svg' }],
              automations: [renderWith('generateImage', 'templates/speaker-badge.svg')],
            },
            { 'templates/badge.svg': BADGE_SVG, 'templates/speaker-badge.svg': BADGE_SVG }
          )
          try {
            expect((await validateProject(undeclared.configPath)).message).toContain(
              'templates/speaker-badge.svg'
            )
          } finally {
            await undeclared.cleanup()
          }
        })

        await test.step('APP-ASSETS-010: Two entries declaring the same path are refused by validate', async () => {
          const duplicated = await writeAssetProject(
            {
              name: 'billing-app',
              assets: [{ path: 'images/logo.png' }, { path: 'images/logo.png' }],
            },
            { 'images/logo.png': makeTestPng(10, 10) }
          )
          try {
            expect((await validateProject(duplicated.configPath)).exitCode).not.toBe(0)
          } finally {
            await duplicated.cleanup()
          }
        })

        await test.step('APP-ASSETS-011: A declared asset larger than 10 MB is refused by validate naming the path and the limit', async () => {
          const heavy = await writeAssetProject(
            { name: 'catalogue-app', assets: [{ path: 'documents/brochure-2026.pdf' }] },
            { 'documents/brochure-2026.pdf': paddedPdf(TEN_MB + 1) }
          )
          try {
            const result = await validateProject(heavy.configPath)
            expect(result.exitCode).not.toBe(0)
            expect(result.message).toContain('10 MB')
          } finally {
            await heavy.cleanup()
          }
        })

        await test.step('APP-ASSETS-013: An asset path into a folder the app lists as a shared folder is refused by validate naming the path', async () => {
          const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-assets-shared-')))
          const appDir = join(scratch, 'atelier-suite', 'apps', 'billing')
          await mkdir(join(scratch, 'atelier-suite', 'brand-kit', 'templates'), {
            recursive: true,
          })
          await mkdir(appDir, { recursive: true })
          await writeFile(
            join(scratch, 'atelier-suite', 'brand-kit', 'templates', 'invoice.html'),
            '<h1>Invoice</h1>'
          )
          const configPath = join(appDir, 'app.yaml')
          try {
            await writeFile(configPath, sharedKitAppYaml('../../brand-kit/templates/invoice.html'))
            const refused = await validateProject(configPath)
            expect(refused.exitCode).not.toBe(0)
            expect(refused.message).toContain('../../brand-kit/templates/invoice.html')
          } finally {
            await rm(scratch, { recursive: true, force: true })
          }
        })
      } finally {
        await project.cleanup()
      }
    }
  )
})
