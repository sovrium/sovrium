/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeEach, describe, expect, test, mock } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { PageCache } from '@/application/ports/services/page-cache'
import {
  clearPageCache,
  getCachedPage,
  setCachedPage,
} from '@/infrastructure/server/cache/page-cache-service'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { rememberPageReadApp } from '@/presentation/api/runtime/page-endpoint-readers'
import { setupTestErrorRoute } from '@/presentation/api/server/developer-routes'
import {
  setupHomepageRoute,
  setupLanguageRoutes,
  setupDynamicPageRoutes,
  setupPageRoutes,
} from './page-routes'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

// The page-output cache is a process-global singleton; clear it between
// tests so a cache hit from one test cannot suppress a `renderPage` call
// (and its `toHaveBeenCalledWith` assertion) in another.
beforeEach(async () => {
  await Effect.runPromise(clearPageCache)
})

/**
 * Create mock app configuration for testing
 */
function createMockApp(overrides?: Partial<App>): App {
  return {
    name: 'Test App',
    version: '1.0.0',
    ...overrides,
  }
}

/**
 * A Hono instance carrying the one domain service these routes reach for.
 *
 * `renderWithCache` reads and writes the page store through the `PageCache`
 * port, so a bare `new Hono()` fails every cacheable request with
 * "No domain services on this request" — and every homepage test IS cacheable:
 * `classifyRenderablePath` calls an unmatched `/` `'static'`, `ECO_PAGE_CACHE`
 * defaults on, and these requests are anonymous and non-preview.
 *
 * The context carries `PageCache` ALONE rather than a real
 * `createDomainRuntime(…).context()`, which would build the database, AI and
 * storage layers in order to exercise route mounting order. The cast is what
 * buys that: `Context.Context<PageCache>` is not a `Context.Context<
 * DomainServices>`, and narrowing it is safe here precisely because these
 * routes require nothing else — a route that later reaches a second service
 * fails loudly with the same message rather than silently reading a stub.
 *
 * The implementation is the REAL store, not a fake, so the `beforeEach` clear
 * above acts on it.
 */
const domainContext = Context.make(PageCache, {
  get: getCachedPage,
  set: setCachedPage,
}) as unknown as DomainContext

/**
 * A `new Hono()` that publishes {@link domainContext} to every request, and
 * remembers itself as the app a page's own API reads go through, as the page
 * route chain does.
 */
const honoWithDomain = (): Hono => {
  const app = new Hono()
  app.use('*', domainContextMiddleware(domainContext))
  return rememberPageReadApp(app)
}

/**
 * The console-mount registrar these tests inject: one that registers nothing.
 *
 * `setupPageRoutes` takes the registrar as a parameter so that
 * `page-routes.ts` need not import `presentation/api/admin/`. Every test below
 * asserts page-route mounting ORDER, and none configures `admin` or
 * `SOVRIUM_ADMIN`, so the real registrar would resolve an empty mount list and
 * do exactly this. Passing the no-op explicitly says so, and keeps the suite
 * from depending on the embedded preset decoding.
 */
const noAdminMount = (honoApp: Readonly<Hono>): Readonly<Hono> => honoApp

/**
 * Create mock configuration for route setup testing
 */
function createMockConfig(overrides?: Partial<HonoAppConfig>): HonoAppConfig {
  return {
    app: createMockApp(),
    renderPage: mock(() => '<html>Home</html>'),
    renderNotFoundPage: mock((_app?: App, _detectedLanguage?: string) => '<html>404</html>'),
    renderErrorPage: mock((_app?: App, _detectedLanguage?: string) => '<html>500</html>'),
    ...overrides,
  }
}

describe('Page Routes - setupHomepageRoute', () => {
  describe('Given no languages configured', () => {
    test('When the root renders nothing Then answer the ordinary 404', async () => {
      // A declared homepage whose own record this caller cannot read renders
      // nothing — it is a not-found like any other path, never an empty 200.
      const config = createMockConfig({
        app: createMockApp({ languages: undefined }),
        renderPage: mock(() => undefined),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/')

      expect(res.status).toBe(404)
      expect(config.renderNotFoundPage).toHaveBeenCalled()
      expect(await res.text()).toContain('404')
    })

    test('When accessing homepage Then serve default homepage', async () => {
      const config = createMockConfig({
        app: createMockApp({ languages: undefined }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/')

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
      expect(await res.text()).toContain('Home')
    })
  })

  describe('Given browser detection disabled', () => {
    test('When accessing homepage Then serve default at /', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: false,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/')

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })

    test('When accessing homepage with Accept-Language header Then ignore header', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: false,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/', {
        headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
      })

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })
  })

  describe('Given browser detection enabled', () => {
    test('When detected language equals default Then serve at / without redirect', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/', {
        headers: { 'Accept-Language': 'en-US,en;q=0.9' },
      })

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })

    test('When detected language differs from default Then redirect to /:lang/', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/', {
        headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
        redirect: 'manual',
      })

      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toBe('/fr/')
    })

    test('When no Accept-Language header Then serve default without redirect', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/')

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })

    test('When unsupported language detected Then serve default', async () => {
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/', {
        headers: { 'Accept-Language': 'de-DE,de;q=0.9' },
      })

      expect(res.status).toBe(200)
      expect(config.renderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })
  })

  describe('Given error occurs during rendering', () => {
    test('When renderPage throws Then return error page with 500 status', async () => {
      const config = createMockConfig({
        renderPage: mock(() => {
          throw new Error('Rendering failed')
        }),
      })
      const app = setupHomepageRoute(honoWithDomain(), config)

      const res = await app.request('/')

      expect(res.status).toBe(500)
      expect(config.renderErrorPage).toHaveBeenCalled()
      expect(await res.text()).toContain('500')
    })
  })
})

describe('Page Routes - setupLanguageRoutes', () => {
  describe('Given /:lang/ route accessed', () => {
    test('When exact page match exists Then serve page instead of homepage', async () => {
      const mockRenderPage = mock(() => '<html>Exact Page</html>')
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/fr/')

      expect(res.status).toBe(200)
      expect(mockRenderPage).toHaveBeenCalled()
      expect(await res.text()).toContain('Exact Page')
    })

    test('When valid language subdirectory Then serve homepage in that language', async () => {
      // `/fr/` names no page of its own, so the route falls back to `/` in French.
      const mockRenderPage = mock((_app: App, path: string) =>
        path === '/' ? '<html>Accueil</html>' : undefined
      )
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/fr/')

      expect(res.status).toBe(200)
      // `urlLanguage` travels ALONGSIDE `detectedLanguage`, not instead of it:
      // the renderer needs the URL prefix distinguishable from the browser
      // `Accept-Language` guess, because only the prefix outranks a page's own
      // `meta.lang`.
      expect(mockRenderPage).toHaveBeenCalledWith(config.app, '/', {
        detectedLanguage: 'fr',
        urlLanguage: 'fr',
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
      })
    })

    test('When invalid language subdirectory Then return 404', async () => {
      const mockRenderPage = mock(() => undefined)
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/invalid/')

      expect(res.status).toBe(404)
      expect(config.renderNotFoundPage).toHaveBeenCalled()
    })

    test('When error occurs Then return error page with 500 status', async () => {
      const config = createMockConfig({
        renderPage: mock((_app: App, path: string) => {
          if (path === '/') throw new Error('Rendering failed')
          return undefined
        }),
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
            detectBrowser: false,
          },
        }),
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/en/')

      expect(res.status).toBe(500)
      expect(config.renderErrorPage).toHaveBeenCalled()
    })
  })

  describe('Given /:lang/* route accessed', () => {
    test('When exact page match exists Then serve page', async () => {
      const mockRenderPage = mock(() => '<html>Page Content</html>')
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/fr/about')

      expect(res.status).toBe(200)
      expect(await res.text()).toContain('Page Content')
    })

    test('When valid language subdirectory and page exists Then serve page in language', async () => {
      const mockRenderPage = mock((_app: App, path: string) => {
        if (path === '/fr-FR/about') return undefined
        if (path === '/about') return '<html>About in French</html>'
        return undefined
      })
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/fr/about')

      expect(res.status).toBe(200)
      expect(await res.text()).toContain('About in French')
    })

    test('When invalid language subdirectory Then return 404', async () => {
      const mockRenderPage = mock(() => undefined)
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/invalid/about')

      expect(res.status).toBe(404)
      expect(config.renderNotFoundPage).toHaveBeenCalled()
    })

    test('When valid language but page not found Then return 404', async () => {
      const mockRenderPage = mock(() => undefined)
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/fr-FR/nonexistent')

      expect(res.status).toBe(404)
      expect(config.renderNotFoundPage).toHaveBeenCalled()
    })

    test('When error occurs Then return error page with 500 status', async () => {
      const mockRenderPage = mock(() => {
        throw new Error('Rendering failed')
      })
      const mockRenderErrorPage = mock(() => '<html>Error Page</html>')
      const config = createMockConfig({
        renderPage: mockRenderPage,
        renderErrorPage: mockRenderErrorPage,
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
            detectBrowser: false,
          },
        }),
      })
      const app = setupLanguageRoutes(honoWithDomain(), config)

      const res = await app.request('/en-US/about')

      expect(res.status).toBe(500)
      expect(mockRenderErrorPage).toHaveBeenCalled()
      expect(await res.text()).toContain('Error Page')
    })
  })
})

describe('Page Routes - setupDynamicPageRoutes', () => {
  describe('Given catch-all route', () => {
    test('When page exists Then serve page', async () => {
      const mockRenderPage = mock(() => '<html>Dynamic Page</html>')
      const config = createMockConfig({
        renderPage: mockRenderPage,
      })
      const app = setupDynamicPageRoutes(honoWithDomain(), config)

      const res = await app.request('/about')

      expect(res.status).toBe(200)
      expect(mockRenderPage).toHaveBeenCalledWith(config.app, '/about', {
        detectedLanguage: undefined,
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
        requestOrigin: expect.any(String),
      })
      expect(await res.text()).toContain('Dynamic Page')
    })

    test('When page not found Then return 404', async () => {
      const mockRenderPage = mock(() => undefined)
      const config = createMockConfig({
        renderPage: mockRenderPage,
      })
      const app = setupDynamicPageRoutes(honoWithDomain(), config)

      const res = await app.request('/nonexistent')

      expect(res.status).toBe(404)
      expect(config.renderNotFoundPage).toHaveBeenCalled()
    })

    test('When browser detection enabled Then pass detected language', async () => {
      const mockRenderPage = mock(() => '<html>Page</html>')
      const config = createMockConfig({
        app: createMockApp({
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'French' },
            ],
            detectBrowser: true,
          },
        }),
        renderPage: mockRenderPage,
      })
      const app = setupDynamicPageRoutes(honoWithDomain(), config)

      await app.request('/about', {
        headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
      })

      expect(mockRenderPage).toHaveBeenCalledWith(config.app, '/about', {
        detectedLanguage: 'fr',
        session: undefined,
        cookies: {},
        previewMode: false,
        reach: { kind: 'neutral' },
        requestQuery: {},
        fetchSystemRows: expect.any(Function),
        readTableAsCaller: expect.any(Function),
        readOutsideRows: expect.any(Function),
        readRecordLabels: expect.any(Function),
        readReadPosition: expect.any(Function),
        readAnsweredForms: expect.any(Function),
        readOrganizationFacts: expect.any(Function),
        loadRowRuleContext: expect.any(Function),
        readReaderRows: expect.any(Function),
        readQueryMasks: expect.any(Function),
        signFileUrl: expect.any(Function),
        readSigningPage: expect.any(Function),
        unlockedReadPasswords: expect.any(Set),
        fetchSystemPage: expect.any(Function),
        fetchSystemAnswer: expect.any(Function),
        plannedReadMade: expect.any(Function),
        readInTurn: expect.any(Function),
        fetchSystemRecord: expect.any(Function),
        requestOrigin: expect.any(String),
      })
    })
  })
})

/** A bilingual app none of whose pages can be drawn. */
const failingConfig = () =>
  createMockConfig({
    app: createMockApp({
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'French' },
        ],
      },
    }),
    renderPage: mock(() => {
      throw new Error('render failed')
    }),
    renderErrorPage: mock((_app?: App, language?: string) => `error in ${language}`),
  })

/** What a request to a page that cannot be drawn is answered, always as a `500`. */
const failedAnswer = async (path: string, headers: Readonly<Record<string, string>>) => {
  const config = failingConfig()
  const app = setupLanguageRoutes(setupHomepageRoute(honoWithDomain(), config), config)
  const response = await app.request(path, { headers })
  expect(response.status).toBe(500)
  return response.text()
}

describe('Page Routes - the error page of a failed render', () => {
  test('an address in French is answered in French to an English browser', async () => {
    expect(await failedAnswer('/fr/orders/new', { 'Accept-Language': 'en-US' })).toBe('error in fr')
    expect(await failedAnswer('/fr/', { 'Accept-Language': 'en-US' })).toBe('error in fr')
  })

  test('a bare address is answered in the language the reader chose', async () => {
    const chosen = { 'Accept-Language': 'en-US', Cookie: 'sovrium_language=fr' }
    expect(await failedAnswer('/orders/new', chosen)).toBe('error in fr-FR')
    expect(await failedAnswer('/orders/', chosen)).toBe('error in fr-FR')
  })

  test('the home page in the language it is served in', async () => {
    const chosen = { 'Accept-Language': 'fr-FR', Cookie: 'sovrium_language=en' }
    expect(await failedAnswer('/', chosen)).toBe('error in en-US')
  })
})

describe('Page Routes - setupTestErrorRoute', () => {
  describe('Given non-production environment', () => {
    test('When accessing /test/error Then throw test error', async () => {
      const originalEnv = process.env.NODE_ENV
      process.env.NODE_ENV = 'development'

      const app = setupTestErrorRoute(honoWithDomain()).onError((error, c) => {
        // Verify error was thrown
        expect(error.message).toBe('Test error')
        return c.html('<html>500</html>', 500)
      })

      const res = await app.request('/test/error')

      // Error should be caught by error handler
      expect(res.status).toBe(500)

      process.env.NODE_ENV = originalEnv
    })
  })

  describe('Given production environment', () => {
    test('When accessing /test/error Then answer the not-found page any unknown address gets', async () => {
      const originalEnv = process.env.NODE_ENV
      process.env.NODE_ENV = 'production'

      try {
        const config = createMockConfig({ renderPage: mock(() => undefined) })
        const app = setupDynamicPageRoutes(setupTestErrorRoute(honoWithDomain()), config)

        const res = await app.request('/test/error')

        expect(res.status).toBe(404)
        expect(config.renderNotFoundPage).toHaveBeenCalled()
      } finally {
        process.env.NODE_ENV = originalEnv
      }
    })

    test('When the app declares its own page at /test/error Then serve that page', async () => {
      const originalEnv = process.env.NODE_ENV
      process.env.NODE_ENV = 'production'

      try {
        const config = createMockConfig({ renderPage: mock(() => '<html>Operator</html>') })
        const app = setupDynamicPageRoutes(setupTestErrorRoute(honoWithDomain()), config)

        const res = await app.request('/test/error')

        expect(res.status).toBe(200)
        expect(await res.text()).toContain('Operator')
      } finally {
        process.env.NODE_ENV = originalEnv
      }
    })
  })

  describe('Given a public origin with NODE_ENV unset', () => {
    test('When accessing /test/error Then answer the not-found page any unknown address gets', async () => {
      const originalEnv = process.env.NODE_ENV
      const originalBaseUrl = process.env.BASE_URL
      delete process.env.NODE_ENV
      process.env.BASE_URL = 'https://app.example.com'

      try {
        const config = createMockConfig({ renderPage: mock(() => undefined) })
        const app = setupDynamicPageRoutes(setupTestErrorRoute(honoWithDomain()), config)

        const res = await app.request('/test/error')

        expect(res.status).toBe(404)
        expect(config.renderNotFoundPage).toHaveBeenCalled()
      } finally {
        process.env.NODE_ENV = originalEnv
        if (originalBaseUrl === undefined) delete process.env.BASE_URL
        else process.env.BASE_URL = originalBaseUrl
      }
    })

    test('When SOVRIUM_ALLOW_INSECURE is set Then still return 404', async () => {
      const originalEnv = process.env.NODE_ENV
      const originalBaseUrl = process.env.BASE_URL
      const originalInsecure = process.env.SOVRIUM_ALLOW_INSECURE
      delete process.env.NODE_ENV
      process.env.BASE_URL = 'https://app.example.com'
      process.env.SOVRIUM_ALLOW_INSECURE = '1'

      try {
        const config = createMockConfig({ renderPage: mock(() => undefined) })
        const res = await setupDynamicPageRoutes(
          setupTestErrorRoute(honoWithDomain()),
          config
        ).request('/test/error')
        expect(res.status).toBe(404)
      } finally {
        process.env.NODE_ENV = originalEnv
        if (originalBaseUrl === undefined) delete process.env.BASE_URL
        else process.env.BASE_URL = originalBaseUrl
        if (originalInsecure === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
        else process.env.SOVRIUM_ALLOW_INSECURE = originalInsecure
      }
    })
  })
})

/** A console mount answering `/_admin`, for the lock-placement test. */
const consoleMount = (routes: Readonly<Hono>) => routes.get('/_admin', (c) => c.text('console'))

/** A lock answering every request it sees: what it never sees was mounted before it. */
const lockEverything = (routes: Readonly<Hono>) =>
  routes.use('*', async (c) => c.text('locked', 401))

describe('Page Routes - setupPageRoutes (Integration)', () => {
  test('When all routes mounted Then routes work together correctly', async () => {
    const mockRenderPage = mock((_app: App, path: string) => {
      if (path === '/') return '<html>Home</html>'
      if (path === '/about') return '<html>About</html>'
      return undefined
    })
    const config = createMockConfig({
      app: createMockApp({
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'French' },
          ],
          detectBrowser: true,
        },
      }),
      renderPage: mockRenderPage,
    })
    const app = setupPageRoutes(honoWithDomain(), config, noAdminMount)

    // Test homepage
    const homeRes = await app.request('/')
    expect(homeRes.status).toBe(200)

    // Test language route
    const langRes = await app.request('/fr/')
    expect(langRes.status).toBe(200)

    // Test dynamic page
    const pageRes = await app.request('/about')
    expect(pageRes.status).toBe(200)
    expect(await pageRes.text()).toContain('About')
  })

  test('When a page lock is injected Then it runs after the console mount and before every page route', async () => {
    const config = createMockConfig({
      renderPage: mock(() => '<html>Page</html>'),
    })
    const app = setupPageRoutes(honoWithDomain(), config, consoleMount, {
      lockPasswordPages: lockEverything,
    })

    // The console is mounted ahead of the lock, so the lock never sees it.
    expect(await (await app.request('/_admin')).text()).toBe('console')
    // The homepage and the catch-all are drawn after it.
    expect((await app.request('/')).status).toBe(401)
    expect((await app.request('/about')).status).toBe(401)
    expect((await app.request('/about.md')).status).toBe(401)
  })

  test('When mounting order is correct Then test error route accessible', async () => {
    const originalEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'development'

    const config = createMockConfig()
    const app = setupPageRoutes(honoWithDomain(), config, noAdminMount, {
      developerRoutes: setupTestErrorRoute,
    }).onError((_error, c) => {
      return c.html('<html>500</html>', 500)
    })

    const res = await app.request('/test/error')

    // Error is caught by error handler and returns 500
    expect(res.status).toBe(500)

    process.env.NODE_ENV = originalEnv
  })
})
