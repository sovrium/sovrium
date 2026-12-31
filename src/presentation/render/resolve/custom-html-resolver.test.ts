/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { withRenderEnv } from '@/presentation/render/page/render-env'
import { expandMatchedPageReferences } from './component-reference-expansion'
import { resolveCustomHtmlSources } from './custom-html-resolver'
import { resolvePageRouteParams } from './route-param-props-resolver'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

/**
 * Unit tests for `resolveCustomHtmlSources` (presentation-layer pre-render
 * resolver for `customHTML` components with `htmlSrc`).
 *
 * They cover file-load success from the project folder, the missing-file
 * placeholder, htmlSrc precedence over inline content, htmlSrc-strip from the
 * component, and recursion into nested children.
 *
 * The component fixtures cast `as Page['components']` because each test
 * shapes its own minimal stub: the resolver only reads `type`, `htmlSrc`,
 * `content`, `children`, and the `component`/`$ref` discriminators, so we
 * deliberately avoid building full Component schemas just to satisfy types.
 */
function makePage(components: Page['components']): Page {
  return {
    name: 'test',
    path: '/test',
    components,
  } as Page
}

describe('resolveCustomHtmlSources', () => {
  let tmpDir: string
  let projectDir: string
  const widgetPath = 'widgets/widget.html'
  const widgetHtml = '<p>External widget content</p>'

  beforeAll(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'sovrium-custom-html-'))
    projectDir = join(tmpDir, 'app')
    await mkdir(join(projectDir, 'widgets'), { recursive: true })
    await writeFile(join(projectDir, widgetPath), widgetHtml, 'utf8')
    await writeFile(join(tmpDir, 'notes.html'), '<p>Neighbour notes</p>', 'utf8')
    await symlink(join(tmpDir, 'notes.html'), join(projectDir, 'widgets', 'notes-link.html'))
  })

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  /** Resolve as a render of the app in `projectDir` does. */
  const resolveInProject = (page: Page): Promise<Page> =>
    withRenderEnv({ ...ProcessEnv.defaultValue(), SOVRIUM_CONTENT_DIR: projectDir }, () =>
      resolveCustomHtmlSources(page)
    )

  /** The content drawn at `/w/<file>`, the references of the page resolved as a request does. */
  const drawnAt = async (
    file: string,
    components: unknown,
    templates: unknown = []
  ): Promise<string> => {
    const written = { page: makePage(components as Page['components']) }
    const match = expandMatchedPageReferences(written, templates as Components)
    const filled = resolvePageRouteParams(match?.page ?? written.page, { file })
    const [drawn] = (await resolveInProject(filled)).components ?? []
    return String((drawn as { content?: unknown }).content)
  }

  test('returns the page unchanged when there are no components', async () => {
    const page = makePage([])
    const result = await resolveInProject(page)
    expect(result.components).toEqual([])
  })

  test('does not mutate components without `htmlSrc`', async () => {
    const page = makePage([
      { type: 'customHTML', content: '<p>inline</p>' },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    expect(result.components[0]).toEqual({
      type: 'customHTML',
      content: '<p>inline</p>',
    } as unknown as Page['components'][number])
  })

  test('reads the file and writes it into `content` when `htmlSrc` is set', async () => {
    const page = makePage([
      { type: 'customHTML', htmlSrc: widgetPath },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    const resolved = result.components[0] as { content?: string; htmlSrc?: string }
    expect(resolved.content).toBe(widgetHtml)
    // htmlSrc must be stripped so it does not leak as an unknown HTML attr
    expect(resolved.htmlSrc).toBeUndefined()
  })

  test('htmlSrc takes precedence over inline `content`', async () => {
    const page = makePage([
      {
        type: 'customHTML',
        content: '<p>inline-fallback</p>',
        htmlSrc: widgetPath,
      },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    const resolved = result.components[0] as { content?: string }
    expect(resolved.content).toBe(widgetHtml)
    expect(resolved.content).not.toContain('inline-fallback')
  })

  test('renders an HTML-escaped placeholder when the file is missing', async () => {
    const missingPath = '<not"real>/path.html'
    const page = makePage([
      { type: 'customHTML', htmlSrc: missingPath },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    const resolved = result.components[0] as { content?: string; htmlSrc?: string }
    expect(resolved.content).toContain('data-custom-html-error="true"')
    expect(resolved.content).toContain('External HTML file not available')
    // The raw `<` / `"` / `>` from the path must not appear unescaped:
    // they must be HTML-encoded before being interpolated into the placeholder.
    expect(resolved.content).toContain('&lt;not&quot;real&gt;')
    expect(resolved.content).not.toContain(missingPath)
    expect(resolved.htmlSrc).toBeUndefined()
  })

  test('a file outside the project folder shows the same placeholder as a missing one', async () => {
    for (const htmlSrc of [
      'widgets/notes-link.html',
      '../notes.html',
      'widgets/../widgets/widget.html',
      join(projectDir, widgetPath),
    ]) {
      const page = makePage([{ type: 'customHTML', htmlSrc }] as unknown as Page['components'])
      const result = await resolveInProject(page)
      const resolved = result.components[0] as { content?: string }
      expect(resolved.content, htmlSrc).toContain('External HTML file not available')
      expect(resolved.content, htmlSrc).not.toContain('Neighbour notes')
      expect(resolved.content, htmlSrc).not.toContain(widgetHtml)
    }
  })

  test('ignores `htmlSrc` placed inside `props` (schema source-of-truth)', async () => {
    // The schema declares `htmlSrc` at the component top level only. If a
    // schema author mistakenly writes it under `props`, the resolver must
    // NOT read it — otherwise we mask the schema mismatch.
    const page = makePage([
      {
        type: 'customHTML',
        props: { htmlSrc: widgetPath },
        content: '<p>inline-fallback</p>',
      },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    const resolved = result.components[0] as { content?: string }
    // Inline content stays — file was not loaded because top-level htmlSrc was absent
    expect(resolved.content).toBe('<p>inline-fallback</p>')
  })

  test('recurses into nested `children` to resolve inner customHTML', async () => {
    const page = makePage([
      {
        type: 'container',
        children: [{ type: 'customHTML', htmlSrc: widgetPath }],
      },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    const container = result.components[0] as { children?: ReadonlyArray<unknown> }
    const nested = container.children?.[0] as { content?: string; htmlSrc?: string }
    expect(nested.content).toBe(widgetHtml)
    expect(nested.htmlSrc).toBeUndefined()
  })

  test('component references pass through untouched', async () => {
    const page = makePage([
      { component: 'header' },
      { $ref: '#/components/footer' },
    ] as unknown as Page['components'])
    const result = await resolveInProject(page)
    expect(result.components).toEqual(page.components)
  })

  describe('a path filled by a value, and one written in full', () => {
    beforeAll(async () => {
      await writeFile(join(projectDir, 'widgets', 'hours.txt'), 'Tuesday to Saturday', 'utf8')
      await writeFile(join(projectDir, 'widgets', 'PRICES.HTM'), '<p>Prices</p>', 'utf8')
      await symlink(
        join(projectDir, 'widgets', 'hours.txt'),
        join(projectDir, 'widgets', 'hours.html')
      )
      await symlink(join(projectDir, widgetPath), join(projectDir, 'widgets', 'current'))
    })

    test('a filled path reaches a file that really is named .html or .htm', async () => {
      const whole = [{ type: 'customHTML', htmlSrc: '$param.file' }]
      expect(await drawnAt('widgets/widget.html', whole)).toBe(widgetHtml)
      expect(await drawnAt('widgets/PRICES.HTM', whole)).toBe('<p>Prices</p>')
      expect(await drawnAt('widgets/current', whole)).toBe(widgetHtml)
      const inFolder = [{ type: 'customHTML', htmlSrc: 'widgets/$param.file' }]
      expect(await drawnAt('widget.html', inFolder)).toBe(widgetHtml)
    })

    test('a filled path to any other file draws as a missing one', async () => {
      const whole = [{ type: 'customHTML', htmlSrc: '$param.file' }]
      for (const file of ['widgets/hours.txt', 'widgets/hours.html', 'widgets']) {
        expect(await drawnAt(file, whole), file).toContain('External HTML file not available')
      }
    })

    test('a path written in full reads the file it names, in a page and in a template', async () => {
      const written = { type: 'customHTML', htmlSrc: 'widgets/hours.txt' }
      expect(await drawnAt('any', [written])).toBe('Tuesday to Saturday')
      const template = { name: 'hours', type: 'customHTML', htmlSrc: '$source' }
      const placed = [{ $ref: 'hours', vars: { source: 'widgets/hours.txt' } }]
      expect(await drawnAt('any', placed, [template])).toBe('Tuesday to Saturday')
    })

    test('a filled path equal to one written in full elsewhere stays a filled path', async () => {
      const both = [
        { type: 'customHTML', htmlSrc: '$param.file' },
        { type: 'customHTML', htmlSrc: 'widgets/hours.txt' },
      ]
      expect(await drawnAt('widgets/hours.txt', both)).toContain('External HTML file not available')
    })
  })
})
