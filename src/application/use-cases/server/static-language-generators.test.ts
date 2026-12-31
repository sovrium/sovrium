/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { generateMultiLanguageFiles } from '@/application/use-cases/server/static-language-generators'
import type { PageRenderer } from '@/application/ports/services/page-renderer'
import type {
  RenderApp,
  RenderAppConfig,
  ServerFactory,
} from '@/application/ports/services/server-factory'
import type { StaticSiteGenerator } from '@/application/ports/services/static-site-generator'
import type { App } from '@/domain/models/app'

/**
 * The WIDTH of the render pass, and only the width.
 *
 * This is worth a unit test in a codebase that otherwise leaves application
 * use-cases to E2E (ADR-010) because no E2E assertion can see it. Each of the
 * three `serverFactory.buildRenderApp` calls builds a domain runtime against
 * the operator's REAL database — database clients, the storage backend, and
 * whatever else the layer opens — and holds it for as long as that language
 * takes to render. Running N of them at once multiplies all of it by the
 * language count on a pass that blocks the boot anyway.
 *
 * So the invariant is stated here, where it is cheap and deterministic: the
 * render apps are built ONE AT A TIME. The fake factory below records a
 * timeline, and the assertion is that no language's `buildRenderApp` is reached
 * before the previous language's `dispose` has resolved.
 *
 * What is deliberately NOT tested here is the rendering itself — the HTML, the
 * token substitution, the file list. That needs the four live static-build
 * services and a real database; `specs/pages/public-search/` and
 * `specs/admin/releases/ledger.spec.ts` own it.
 */
/**
 * A factory whose build and dispose BOTH suspend, which is what makes the two
 * widths distinguishable at all. A synchronous fake would let the serialised
 * and the unbounded schedules produce the same timeline for the wrong reason:
 * Effect only hands a fiber over at an async boundary, so with none, even
 * `'unbounded'` runs each element to completion before starting the next.
 * Building a real runtime and disposing it are full of such boundaries.
 */
const trackingFactory = (
  timeline: string[]
): { readonly serverFactory: ServerFactory['Service'] } => ({
  serverFactory: {
    buildRenderApp: (config: RenderAppConfig) =>
      Effect.gen(function* () {
        const label = config.app.languages?.default ?? 'none'
        yield* Effect.promise(() => Bun.sleep(1))
        timeline.push(`build:${label}`)
        return {
          // The label rides on the app object because the generator fake has no
          // other way to say WHICH render it is being driven for, and the
          // ordering claim below is about exactly that pairing.
          app: { label } as unknown as RenderApp['app'],
          dispose: Effect.gen(function* () {
            yield* Effect.promise(() => Bun.sleep(1))
            timeline.push(`dispose:${label}`)
          }),
        } as unknown as RenderApp
      }),
  } as unknown as ServerFactory['Service'],
})

/**
 * A generator that names the render app it was handed. Without this the
 * timeline could only show that builds and disposes alternate, which a pass
 * that disposed BEFORE generating would satisfy just as well.
 */
const trackingGenerator = (timeline: string[]): StaticSiteGenerator['Service'] =>
  ({
    generate: (app: unknown) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => Bun.sleep(1))
        timeline.push(`generate:${(app as { readonly label?: string }).label ?? 'none'}`)
        return { outputDir: '/tmp/out', files: [] as readonly string[] }
      }),
  }) as unknown as StaticSiteGenerator['Service']

describe('generateMultiLanguageFiles — render apps are built one at a time', () => {
  const app = {
    name: 'render-pass',
    description: 'three languages, three render apps',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'French' },
        { code: 'es', locale: 'es-ES', label: 'Spanish' },
      ],
    },
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'hello' }] }],
  } as unknown as App

  const pageRenderer = {
    renderPage: () => '<html></html>',
    renderNotFound: () => '<html></html>',
    renderError: () => '<html></html>',
  } as unknown as PageRenderer['Service']

  /**
   * `replaceAppTokens` stands in for the real substitution by retagging the
   * app's default language, so each render app carries the code it is
   * rendering and the timeline can name it.
   */
  const replaceAppTokens = (source: App, lang: string): App =>
    ({ ...source, languages: { ...source.languages, default: lang } }) as App

  const runPass = async (): Promise<readonly string[]> => {
    const timeline: string[] = []
    const { serverFactory } = trackingFactory(timeline)
    await Effect.runPromise(
      generateMultiLanguageFiles(
        app,
        '/tmp/out',
        replaceAppTokens,
        serverFactory,
        pageRenderer,
        trackingGenerator(timeline)
      ) as unknown as Effect.Effect<readonly string[]>
    )
    return timeline
  }

  test('each render app is built, generated through, then disposed — one language at a time', async () => {
    const timeline = await runPass()

    // Four render apps: one per supported language, then the root index's.
    // Two claims in one list, and both matter.
    //
    // WIDTH: any `build` adjacent to another `build` is two domain runtimes
    // overlapping on one database.
    //
    // ORDER: every `generate` sits between its own build and its own dispose.
    // Releasing the runtime behind the app first would release the services the
    // render runs on.
    expect(timeline).toEqual([
      'build:en',
      'generate:en',
      'dispose:en',
      'build:fr',
      'generate:fr',
      'dispose:fr',
      'build:es',
      'generate:es',
      'dispose:es',
      'build:en',
      'generate:en',
      'dispose:en',
    ])
  })

  test('no two render apps are ever live at the same moment', async () => {
    const timeline = await runPass()

    const peakLive = timeline
      .filter((event) => !event.startsWith('generate:'))
      .reduce(
        (state, event) => {
          const live = event.startsWith('build:') ? state.live + 1 : state.live - 1
          return { live, peak: Math.max(state.peak, live) }
        },
        { live: 0, peak: 0 }
      )

    expect(peakLive.peak).toBe(1)
  })
})
