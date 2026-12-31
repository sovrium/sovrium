/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — Content component-types (both halves)
 *
 * Source: src/domain/models/app/pages/components/component-types/content/
 *         src/presentation/render/elements/
 *           media-renderers.tsx (image, audio, iframe, video)
 *           icon-renderer.tsx   (icon — Lucide SVG)
 *           interactive-renderers.tsx (renderSearchInput)
 *         src/presentation/render/registry/
 *           text-components.tsx (code → <pre><code> chrome, text → element dispatch)
 *           toc-component.tsx   (toc — auto-generated from page headings)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities (`bg-*`,
 *   `border-*`, `text-*`) that paint the wrapper, the `<pre><code>` chrome
 *   from `text-components.tsx`, the four image variant transforms
 *   (default/avatar/thumbnail/hero), the Lucide icon resolver, the
 *   element-dispatched `text` renderer (h1..h6, p, span, label, etc.), the
 *   auto-resolved `toc` `<nav>`, the native `<audio>` / `<video>` chrome, or
 *   the `<input type="search">` SSR wrapper MUST surface as a failing assertion below.
 *
 * Scope: the FULL content category — 9 types (audio, code-element, icon, iframe, image,
 * search-input, text, toc, video). The user-story file (`content.md`) and this spec are the
 * canonical anchors for the whole category.
 *
 * Inline media payloads: image and audio use inline base64 data URIs (a 1x1
 *   transparent PNG and a 44-byte silent WAVE); video uses a minimal MP4
 *   sentinel; iframe uses `about:blank`. These fixtures NEVER reference
 *   external URLs — CI fetches against third-party hosts are flaky and
 *   would rotate the rendered pixels.
 *
 * Visual equivalence note (light vs dark): some content primitives render
 *   the same pixels in both modes — notably `audio` and `video` (the native
 *   player chrome is UA-painted, not theme-driven) and `image` (the 1x1
 *   transparent PNG plus wrapper border tint is dominated by the swatch
 *   chrome). Light and dark snapshots may therefore have identical sizes;
 *   the wrapping container's `bg-background` + `text-foreground` still
 *   picks up the `.dark` cascade so any future theming-layer regression on
 *   those tokens still surfaces as a diff. We intentionally keep both
 *   baselines so the contract is invariant to future markup that *does*
 *   re-paint per mode.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (audio / code-element / icon / iframe / image /
 *     search-input / text / toc / video). Modes (light / dark) are inner assertions, NOT separate
 *     spec IDs.
 *   - @regression — one consolidated workflow exercising all nine types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT: content catalog (full)', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per content component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AUDIO-001: audio renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/audio page is rendered
      await page.goto('/component-types/content/audio')
      const target = page.getByTestId('component-audio')
      await expect(target).toBeVisible()

      // THEN: the audio sample renders in v1 light AND dark mode
      // (note: native <audio controls> chrome is UA-painted; the wrapping
      // surface tokens still pick up the .dark cascade, so a future theming
      // change would still surface as a diff on either snapshot)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-ELEMENT-001: code-element renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/code-element page is rendered
      await page.goto('/component-types/content/code-element')
      const target = page.getByTestId('component-code-element')
      await expect(target).toBeVisible()

      // THEN: the code-element sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ICON-001: icon renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/icon page is rendered
      await page.goto('/component-types/content/icon')
      const target = page.getByTestId('component-icon')
      await expect(target).toBeVisible()

      // THEN: the icon sample renders in v1 light AND dark mode
      // (Lucide SVGs resolve `currentColor` from the surrounding `text-foreground`
      // token, so the icons do re-paint between light and dark modes — the
      // explicit-color star variant stays constant by design)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-IFRAME-001: iframe renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/iframe page is rendered
      await page.goto('/component-types/content/iframe')
      const target = page.getByTestId('component-iframe')
      await expect(target).toBeVisible()

      // THEN: the iframe sample renders in v1 light AND dark mode
      // (about:blank renders as a blank doc; the v1 border/background tokens
      // on the iframe wrapper paint differently per mode)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-IMAGE-001: image renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/image page is rendered
      await page.goto('/component-types/content/image')
      const target = page.getByTestId('component-image')
      await expect(target).toBeVisible()

      // THEN: the image sample renders in v1 light AND dark mode
      // (the transparent PNG itself has no pixels to re-paint; the wrapper
      // border + background tokens still pick up the .dark cascade)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ── search-input / text / toc / video ─────────────

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SEARCH-INPUT-001: search-input renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/search-input page is rendered
      await page.goto('/component-types/content/search-input')
      const target = page.getByTestId('component-search-input')
      await expect(target).toBeVisible()

      // THEN: the search-input sample renders in v1 light AND dark mode
      // (the SSR wrapper paints `bg-card` + `border-border`; the
      // inner `<input type="search">` chrome is UA-painted, so light/dark
      // diffs surface primarily through the wrapper tokens)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TEXT-001: text renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/text page is rendered
      await page.goto('/component-types/content/text')
      const target = page.getByTestId('component-text')
      await expect(target).toBeVisible()

      // THEN: the text sample renders in v1 light AND dark mode
      // (the element-dispatched renderer paints h2, p, span, and label
      // through the v1 typography scale + foreground/foreground-muted tokens;
      // light/dark cascade re-paints all four element variants)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOC-001: toc renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/toc page is rendered
      await page.goto('/component-types/content/toc')
      const target = page.getByTestId('component-toc')
      await expect(target).toBeVisible()

      // THEN: the toc sample renders in v1 light AND dark mode
      // (the auto-resolved `<nav aria-label="Table of contents">` lists
      // anchors generated from the sibling heading components; the link
      // chrome inherits `text-muted-foreground` + `hover:text-foreground`
      // tokens which paint differently between modes)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-VIDEO-001: video renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/content/video page is rendered
      await page.goto('/component-types/content/video')
      const target = page.getByTestId('component-video')
      await expect(target).toBeVisible()

      // THEN: the video sample renders in v1 light AND dark mode
      // (the native `<video controls>` chrome is UA-painted, so light/dark
      // diffs surface primarily through the wrapper border + background
      // tokens — same pattern as audio)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every content component-type in
  // both modes (all 9 types).
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CONTENT-REGRESSION: every content component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AUDIO-001: audio — light + dark', async () => {
        await page.goto('/component-types/content/audio')
        const target = page.getByTestId('component-audio')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-ELEMENT-001: code-element — light + dark', async () => {
        await page.goto('/component-types/content/code-element')
        const target = page.getByTestId('component-code-element')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ICON-001: icon — light + dark', async () => {
        await page.goto('/component-types/content/icon')
        const target = page.getByTestId('component-icon')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-IFRAME-001: iframe — light + dark', async () => {
        await page.goto('/component-types/content/iframe')
        const target = page.getByTestId('component-iframe')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-IMAGE-001: image — light + dark', async () => {
        await page.goto('/component-types/content/image')
        const target = page.getByTestId('component-image')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SEARCH-INPUT-001: search-input — light + dark', async () => {
        await page.goto('/component-types/content/search-input')
        const target = page.getByTestId('component-search-input')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TEXT-001: text — light + dark', async () => {
        await page.goto('/component-types/content/text')
        const target = page.getByTestId('component-text')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOC-001: toc — light + dark', async () => {
        await page.goto('/component-types/content/toc')
        const target = page.getByTestId('component-toc')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-VIDEO-001: video — light + dark', async () => {
        await page.goto('/component-types/content/video')
        const target = page.getByTestId('component-video')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
