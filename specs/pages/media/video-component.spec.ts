/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { setDarkMode } from '@/specs/design-system/fixtures/theme'
import { test, expect } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for video component
 *
 */

/**
 * APP-PAGES-MEDIA-039 — a course page playing its self-hosted welcome clip,
 * the case where the muted ground shows while the first frame loads.
 */
const COURSE_PAGE_APP = {
  name: 'pottery-course',
  pages: [
    {
      id: '1',
      name: 'welcome',
      path: '/welcome',
      components: [
        {
          type: 'video',
          props: {
            src: '/videos/wheel-throwing-welcome.mp4',
            controls: true,
            'data-testid': 'welcome-clip',
          },
        },
      ],
    },
  ],
} as const

/**
 * The self-hosted video is named `video` on `data-slot` and sits on the muted
 * ground, in the light scheme and again in the dark one, where a fixed fallback colour would stay
 * light on a dark page.
 */
async function expectVideoAnatomy(page: Page): Promise<void> {
  const clip = page.getByTestId('welcome-clip')
  await expect(clip).toHaveJSProperty('tagName', 'VIDEO')
  await expect(clip).toHaveAttribute('data-slot', 'video')
  await expectTokenBound(clip, 'background-color', ['--color-muted', '--muted'], {
    message: 'the video sits on the muted ground in the light scheme',
  })
  await setDarkMode(page, true)
  await expectTokenBound(clip, 'background-color', ['--color-muted', '--muted'], {
    message: 'the video sits on the muted ground in the dark scheme',
  })
  await setDarkMode(page, false)
}

/**
 * The element's own box holds `ratio`: its computed `aspect-ratio` reads
 * `computed`, and the box it draws is that shape, not the 150 px tall strip a
 * player falls back to when no file has told it its size.
 */
async function expectBoxHeldAt(element: Locator, computed: string, ratio: number): Promise<void> {
  await expect(element).toHaveCSS('aspect-ratio', computed)
  const box = await element.boundingBox()
  expect(box, 'the element draws a box').not.toBeNull()
  expect(box!.width / box!.height, `the box is ${computed}`).toBeCloseTo(ratio, 1)
}

/**
 * APP-PAGES-MEDIA-046..048 — `props.start`. The player plays the committed
 * 2.5 s recording (`specs/fixtures/audio/reunion-lundi.wav`; a `<video>` plays
 * a sound-only file), served by the browser route below with byte ranges,
 * because Chromium cannot move a player whose server always answers with the
 * whole file. Start moments are kept inside the 2.5 s.
 */
const CLIP_URL = '/media/standup-recording.wav'

const serveClip = async (page: Page): Promise<void> => {
  const wav = readAudioFixture(MEETING_RECORDING)
  await page.route(`**${CLIP_URL}`, async (route) => {
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers()['range'] ?? '')
    const from = range === null ? 0 : Number(range[1])
    const to = range === null || range[2] === '' ? wav.length - 1 : Number(range[2])
    await route.fulfill({
      status: range === null ? 200 : 206,
      body: wav.subarray(from, to + 1),
      headers: {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        ...(range === null ? {} : { 'content-range': `bytes ${from}-${to}/${wav.length}` }),
      },
    })
  })
}

/**
 * The player found by `testId` has loaded its recording (the duration is the
 * control) and sits at `seconds`, paused — where it will play from.
 */
const expectCuedAt = async (page: Page, testId: string, seconds: number): Promise<void> => {
  const player = page.getByTestId(testId)
  await expect
    .poll(() => player.evaluate((media: HTMLMediaElement) => media.duration), {
      message: `${testId} loads its recording`,
    })
    .toBeCloseTo(2.5, 1)
  await expect
    .poll(() => player.evaluate((media: HTMLMediaElement) => media.currentTime), {
      message: `${testId} is cued at ${seconds} s`,
    })
    .toBeCloseTo(seconds, 1)
  await expect(player).toHaveJSProperty('paused', true)
}

/** The stand-up recordings, each starting where its summary begins. */
const STANDUP_ROWS = [
  "INSERT INTO recordings (id, title, offset_seconds) VALUES (100, 'Monday stand-up', 0.6)",
  "INSERT INTO recordings (id, title, offset_seconds) VALUES (101, 'Tuesday stand-up', 1.7)",
]

/** A stand-up page whose recording opens on the summary, 1.5 s in (APP-PAGES-MEDIA-046). */
const STANDUP_APP = {
  name: 'team-standups',
  pages: [
    {
      id: '1',
      name: 'standup',
      path: '/standup',
      components: [
        {
          type: 'video',
          props: { src: CLIP_URL, controls: true, start: 1.5, 'data-testid': 'standup-clip' },
        },
      ],
    },
  ],
} as const

/** A list of stand-up recordings, each video starting at its row's offset (APP-PAGES-MEDIA-047). */
const STANDUPS_LIST_APP = {
  name: 'team-standups',
  tables: [
    {
      id: 1,
      name: 'recordings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'offset_seconds', type: 'decimal', required: true },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'standups',
      path: '/standups',
      components: [
        {
          type: 'list',
          props: { 'aria-label': 'Stand-ups' },
          dataSource: { table: 'recordings', sort: [{ field: 'title', direction: 'asc' }] },
          children: [
            { type: 'text', content: '$record.title' },
            {
              type: 'video',
              props: {
                src: CLIP_URL,
                controls: true,
                start: '$record.offset_seconds',
                'data-testid': 'clip-$record.id',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** A talk page embedding the same keynote from YouTube and Vimeo, from 1 min 30 (APP-PAGES-MEDIA-048). */
const KEYNOTE_APP = {
  name: 'conference-replays',
  pages: [
    {
      id: '1',
      name: 'keynote',
      path: '/keynote',
      components: [
        {
          type: 'video',
          props: {
            src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            start: 90,
            title: 'Keynote on YouTube',
          },
        },
        {
          type: 'video',
          props: { src: 'https://vimeo.com/123456789', start: 90, title: 'Keynote on Vimeo' },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-MEDIA-086..090 — Sovrium's own player on a video. The clip is the
 * 2.5 s recording above (a `<video>` plays a sound-only file), held at 16:9 by
 * `aspectRatio` so the picture has a box for the bar to sit under. Captions are
 * a one-cue WebVTT file served by the route below.
 */
const CAPTIONS_URL = '/media/standup-recording.en.vtt'

const serveCaptions = async (page: Page): Promise<void> => {
  await page.route(`**${CAPTIONS_URL}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/vtt',
      body: 'WEBVTT\n\n00:00.000 --> 00:02.500\nGood morning, the kiln is ready.\n',
    })
  )
}

/** The stand-up clip with Sovrium's player, plus whatever props a test adds. */
const standupPlayer = (props: Readonly<Record<string, unknown>> = {}) =>
  ({
    type: 'video',
    props: {
      id: 'standup-clip',
      src: CLIP_URL,
      controls: true,
      aspectRatio: '16:9',
      'data-testid': 'standup-clip',
      ...props,
    },
  }) as const

/** A stand-up page holding `components` in a 640-pixel column. */
const standupPlayerApp = (components: readonly Record<string, unknown>[]) =>
  ({
    name: 'team-standups',
    pages: [
      {
        id: '1',
        name: 'standup',
        path: '/standup',
        components: [
          {
            type: 'container',
            props: { 'data-testid': 'standup-column', className: 'w-[640px]' },
            children: components,
          },
        ],
      },
    ],
  }) as const

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-002: video component', () => {
  test(
    "APP-PAGES-MEDIA-009: type: 'video' is a valid component type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component specifying src and controls props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [{ type: 'video', props: { src: '/videos/intro.mp4', controls: true } }],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: a video or iframe element is attached to the DOM
      await expect(page.locator('video, iframe')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-010: props.src accepts direct video URL or embed URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component using a YouTube embed URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: {
                  src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                  aspectRatio: '16:9',
                  controls: true,
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: a video or iframe element is attached to the DOM
      await expect(page.locator('video, iframe')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-011: poster displays a preview image before playback',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component that has a poster image configured
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: { src: '/videos/intro.mp4', poster: '/images/poster.jpg', controls: true },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the video element has the poster attribute set to the specified URL
      await expect(page.locator('video[poster="/images/poster.jpg"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-012: controls, autoplay, muted, loop boolean props control playback',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component configured with autoplay, muted, and loop enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/bg.mp4',
                  autoplay: true,
                  muted: true,
                  loop: true,
                  controls: false,
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the video element has autoplay, muted, and loop attributes
      await expect(page.locator('video[autoplay][muted][loop]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-013: aspectRatio controls responsive sizing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component configured with a 16:9 aspect ratio
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: { src: '/videos/demo.mp4', aspectRatio: '16:9', controls: true },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the video or iframe element is attached with responsive sizing
      await expect(page.locator('video, iframe')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-014: YouTube/Vimeo URLs auto-convert to iframe embed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component using a Vimeo URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'video', props: { src: 'https://vimeo.com/123456789', aspectRatio: '16:9' } },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the video is rendered as an iframe embed (not a native video element)
      await expect(page.locator('iframe')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-015: tracks array supports subtitle/caption tracks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a video component that includes subtitle tracks
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/tutorial.mp4',
                  controls: true,
                  tracks: [
                    { src: '/captions/en.vtt', kind: 'subtitles', srclang: 'en', label: 'English' },
                  ],
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the video element contains a track element with kind="subtitles"
      await expect(page.locator('video track[kind="subtitles"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-039: a self-hosted video names itself video on data-slot and sits on the muted ground, in the light and the dark scheme',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a course page playing a self-hosted welcome clip
      await startServerWithSchema(COURSE_PAGE_APP)

      // WHEN: a student opens the page
      await page.goto('/welcome')

      // THEN: the player is named as shadcn/ui names a part, and the ground
      // behind it is the muted role in both schemes
      await expectVideoAnatomy(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-046: props.start cues a self-hosted video at that second, and start is not written onto the element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a stand-up page whose recording should open on the summary, 1.5 s in
      await serveClip(page)
      await startServerWithSchema(STANDUP_APP)

      // WHEN: the reader opens the page
      await page.goto('/standup')

      // THEN: the player is cued at 1.5 s before anyone presses play
      await expectCuedAt(page, 'standup-clip', 1.5)

      // AND: `start` is read, not passed through as an unknown HTML attribute
      await expect(page.getByTestId('standup-clip')).not.toHaveAttribute('start', /.*/)
    }
  )

  test(
    'APP-PAGES-MEDIA-047: props.start reads a record field, so each video drawn from a row starts at its own second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a list of stand-up recordings, each video starting at its row's offset
      await serveClip(page)
      await startServerWithSchema(STANDUPS_LIST_APP)
      await executeQuery(STANDUP_ROWS)

      // WHEN: the reader opens the list
      await page.goto('/standups')

      // THEN: each recording is cued at its own row's offset
      await expectCuedAt(page, 'clip-100', 0.6)
      await expectCuedAt(page, 'clip-101', 1.7)
    }
  )

  test(
    'APP-PAGES-MEDIA-048: props.start on a YouTube or Vimeo address starts the embed at that second through its own address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a talk page embedding the same keynote from YouTube and from Vimeo, from 1 min 30
      await page.route(/youtube\.com|vimeo\.com/, (route) => route.fulfill({ status: 204 }))
      await startServerWithSchema(KEYNOTE_APP)

      // WHEN: the reader opens the page
      await page.goto('/keynote')

      // THEN: the YouTube frame asks its player to start at 90 s, the Vimeo frame too
      await expect(page.getByTitle('Keynote on YouTube')).toHaveAttribute(
        'src',
        /^https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?(.+&)?start=90(&|$)/
      )
      await expect(page.getByTitle('Keynote on Vimeo')).toHaveAttribute(
        'src',
        /^https:\/\/player\.vimeo\.com\/video\/123456789(\?[^#]*)?#t=90s$/
      )

      // AND: neither frame carries `start` as an attribute of its own
      await expect(page.getByTitle('Keynote on YouTube')).not.toHaveAttribute('start', /.*/)
      await expect(page.getByTitle('Keynote on Vimeo')).not.toHaveAttribute('start', /.*/)
    }
  )

  test(
    'APP-PAGES-MEDIA-054: a track with default: true is on by default, and a track without the key is not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a training video captioned in English, on by default, and in French on request
      await startServerWithSchema({
        name: 'safety-training',
        pages: [
          {
            id: '1',
            name: 'induction',
            path: '/induction',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/site-induction.mp4',
                  controls: true,
                  tracks: [
                    {
                      src: '/captions/induction.en.vtt',
                      kind: 'captions',
                      srclang: 'en',
                      label: 'English',
                      default: true,
                    },
                    {
                      src: '/captions/induction.fr.vtt',
                      kind: 'captions',
                      srclang: 'fr',
                      label: 'Français',
                    },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: a new starter opens the page
      await page.goto('/induction')

      // THEN: the English track is the default one, with every key of its entry on the element
      const english = page.locator('video track[srclang="en"]')
      await expect(english).toHaveJSProperty('default', true)
      await expect(english).toHaveAttribute('src', '/captions/induction.en.vtt')
      await expect(english).toHaveAttribute('kind', 'captions')
      await expect(english).toHaveAttribute('label', 'English')

      // AND: the French track, which does not ask for it, stays off
      await expect(page.locator('video track[srclang="fr"]')).toHaveJSProperty('default', false)
    }
  )

  test(
    'APP-PAGES-MEDIA-055: aspectRatio holds the player at that ratio before anything has loaded, and a player without the key is left as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a course page with players of several shapes, whose files never arrive
      await page.route('**/*.mp4', (route) => route.abort())
      await startServerWithSchema({
        name: 'pottery-course',
        pages: [
          {
            id: '1',
            name: 'lessons',
            path: '/lessons',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/centering.mp4',
                  aspectRatio: '16:9',
                  'data-testid': 'widescreen',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/archive-1998.mp4',
                  aspectRatio: '4:3',
                  'data-testid': 'archive',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/kiln-panorama.mp4',
                  aspectRatio: '2.35:1',
                  'data-testid': 'panorama',
                },
              },
              {
                type: 'video',
                props: { src: '/videos/glazing.mp4', 'data-testid': 'no-ratio' },
              },
            ],
          },
        ],
      })

      // WHEN: a student opens the page
      await page.goto('/lessons')

      // THEN: with no file loaded, each player already holds its declared shape
      await expect(page.getByTestId('widescreen')).toHaveJSProperty('readyState', 0)
      await expectBoxHeldAt(page.getByTestId('widescreen'), '16 / 9', 16 / 9)
      await expectBoxHeldAt(page.getByTestId('archive'), '4 / 3', 4 / 3)
      await expectBoxHeldAt(page.getByTestId('panorama'), '2.35 / 1', 2.35)

      // AND: the player that declares no ratio is sized as it always was
      await expect(page.getByTestId('no-ratio')).toHaveCSS('aspect-ratio', 'auto')
      await expect(page.getByTestId('no-ratio')).not.toHaveAttribute('style', /ratio/)
    }
  )

  test(
    'APP-PAGES-MEDIA-056: aspectRatio holds a YouTube or Vimeo embed at that ratio too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a talk page embedding a keynote from YouTube and a Q&A from Vimeo, in two shapes
      await page.route(/youtube\.com|vimeo\.com/, (route) => route.fulfill({ status: 204 }))
      await startServerWithSchema({
        name: 'annual-meetup',
        pages: [
          {
            id: '1',
            name: 'talks',
            path: '/talks',
            components: [
              {
                type: 'video',
                props: {
                  src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                  title: 'Keynote',
                  aspectRatio: '16:9',
                },
              },
              {
                type: 'video',
                props: {
                  src: 'https://vimeo.com/123456789',
                  title: 'Questions and answers',
                  aspectRatio: '4:3',
                },
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the page
      await page.goto('/talks')

      // THEN: each address became a frame, held at the ratio its entry declares
      await expect(page.getByTitle('Keynote')).toHaveJSProperty('tagName', 'IFRAME')
      await expectBoxHeldAt(page.getByTitle('Keynote'), '16 / 9', 16 / 9)
      await expect(page.getByTitle('Questions and answers')).toHaveJSProperty('tagName', 'IFRAME')
      await expectBoxHeldAt(page.getByTitle('Questions and answers'), '4 / 3', 4 / 3)
    }
  )

  test(
    "APP-PAGES-MEDIA-057: a player's own aspect class or aspect-ratio style wins over aspectRatio",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio page whose players all declare 16:9, three of them overriding it
      await page.route('**/*.mp4', (route) => route.abort())
      await startServerWithSchema({
        name: 'ceramics-studio',
        pages: [
          {
            id: '1',
            name: 'studio',
            path: '/studio',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/wheel.mp4',
                  aspectRatio: '16:9',
                  'data-testid': 'declared-only',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/portrait-of-a-potter.mp4',
                  aspectRatio: '16:9',
                  className: 'aspect-square',
                  'data-testid': 'own-class',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/tile-wall.mp4',
                  aspectRatio: '16:9',
                  className: 'md:aspect-square',
                  'data-testid': 'own-breakpoint-class',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/old-reel.mp4',
                  aspectRatio: '16:9',
                  style: { aspectRatio: '4 / 3' },
                  'data-testid': 'own-style',
                },
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the page, wide enough for the breakpoint class to apply
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/studio')

      // THEN: the player with nothing of its own holds the declared ratio, the control
      await expectBoxHeldAt(page.getByTestId('declared-only'), '16 / 9', 16 / 9)

      // AND: each of the others keeps the shape its author wrote
      await expectBoxHeldAt(page.getByTestId('own-class'), '1 / 1', 1)
      await expectBoxHeldAt(page.getByTestId('own-breakpoint-class'), '1 / 1', 1)
      await expectBoxHeldAt(page.getByTestId('own-style'), '4 / 3', 4 / 3)
    }
  )

  test(
    "APP-PAGES-MEDIA-086: a video with controls draws Sovrium's player under the picture, and a YouTube embed keeps its own",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a stand-up page with the self-hosted clip and the same talk on YouTube, both asking for controls
      await serveClip(page)
      await page.route(/youtube\.com/, (route) => route.fulfill({ status: 204 }))
      await startServerWithSchema(
        standupPlayerApp([
          standupPlayer(),
          {
            type: 'video',
            props: {
              src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
              controls: true,
              title: 'Stand-up on YouTube',
            },
          },
        ])
      )

      // WHEN: a teammate opens the stand-up
      await page.goto('/standup')

      // THEN: one group named Video player holds Play, Mute, the slider, the time and Full screen
      const player = page.getByRole('group', { name: 'Video player' })
      await expect(player).toBeVisible()
      await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
      await expect(player.getByRole('button', { name: 'Mute', exact: true })).toBeVisible()
      await expect(player.getByRole('slider', { name: 'Playback position' })).toBeVisible()
      await expect(player.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible()
      await expect(player).toContainText('0:00')

      // AND: the controls sit under the picture, never over it
      const clip = page.getByTestId('standup-clip')
      const picture = await clip.boundingBox()
      const bar = await player.boundingBox()
      expect(picture, 'the picture draws a box').not.toBeNull()
      expect(bar, 'the controls draw a box').not.toBeNull()
      expect(bar!.y).toBeGreaterThanOrEqual(picture!.y + picture!.height - 1)

      // AND: the picture is still the video the author wrote, without the browser's controls
      await expect(clip).toHaveJSProperty('tagName', 'VIDEO')
      await expect(clip).toHaveJSProperty('controls', false)

      // AND: the YouTube embed keeps its own player: the drawn group is the only one
      await expect(page.getByTitle('Stand-up on YouTube')).toHaveJSProperty('tagName', 'IFRAME')
      await expect(page.getByRole('group', { name: 'Video player' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MEDIA-087: Full screen shows the picture and the controls together, becomes Exit full screen, and leaves full screen again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the stand-up page with the drawn player
      await serveClip(page)
      await startServerWithSchema(standupPlayerApp([standupPlayer()]))
      await page.goto('/standup')
      const player = page.getByRole('group', { name: 'Video player' })
      await expect(player).toBeVisible()

      // WHEN: the teammate presses Full screen
      await player.getByRole('button', { name: 'Full screen', exact: true }).click()

      // THEN: the box in full screen holds both the picture and the controls
      await expect
        .poll(() =>
          page.evaluate(() => {
            const shown = document.fullscreenElement
            const picture = document.querySelector('[data-testid="standup-clip"]')
            const controls = document.querySelector('[data-slot="video-controls"]')
            return shown !== null && shown.contains(picture) && shown.contains(controls)
          })
        )
        .toBe(true)
      expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true)

      // AND: the button now offers to leave full screen
      const exit = player.getByRole('button', { name: 'Exit full screen', exact: true })
      await expect(exit).toBeVisible()

      // WHEN: she presses it
      await exit.click()

      // THEN: the page leaves full screen and the button reads Full screen again
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
      await expect(player.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-088: a video with a subtitles track draws a Captions toggle that shows and hides them, and a video without one draws none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the captioned stand-up clip beside the silent kiln time-lapse, which declares no track
      await serveClip(page)
      await serveCaptions(page)
      await startServerWithSchema(
        standupPlayerApp([
          {
            type: 'container',
            props: { 'data-testid': 'captioned' },
            children: [
              standupPlayer({
                tracks: [{ src: CAPTIONS_URL, kind: 'subtitles', srclang: 'en', label: 'English' }],
              }),
            ],
          },
          {
            type: 'container',
            props: { 'data-testid': 'uncaptioned' },
            children: [standupPlayer({ id: 'kiln-timelapse', 'data-testid': 'kiln-timelapse' })],
          },
        ])
      )

      // WHEN: a teammate opens the stand-up
      await page.goto('/standup')

      // THEN: the captioned player offers Captions, off
      const captions = page
        .getByTestId('captioned')
        .getByRole('button', { name: 'Captions', exact: true })
      await expect(captions).toHaveAttribute('aria-pressed', 'false')
      const mode = () =>
        page
          .getByTestId('standup-clip')
          .evaluate((media: HTMLVideoElement) => media.textTracks[0]?.mode ?? 'none')

      // WHEN: she turns captions on
      await captions.click()

      // THEN: the subtitles show on the picture and the toggle reads pressed
      await expect.poll(mode).toBe('showing')
      await expect(captions).toHaveAttribute('aria-pressed', 'true')

      // WHEN: she turns them off again
      await captions.click()

      // THEN: the subtitles no longer show
      await expect.poll(mode).not.toBe('showing')
      await expect(captions).toHaveAttribute('aria-pressed', 'false')

      // AND: the time-lapse is drawn (the control) with no Captions toggle
      const uncaptioned = page.getByTestId('uncaptioned')
      await expect(uncaptioned.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
      await expect(uncaptioned.getByRole('button', { name: 'Captions', exact: true })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-089: a video with autoplay waits on Play for a reader who asks for reduced motion, and plays on its own for any other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a stand-up page whose muted, looping clip autoplays
      await serveClip(page)
      await startServerWithSchema(
        standupPlayerApp([standupPlayer({ autoplay: true, muted: true, loop: true })])
      )
      const clip = page.getByTestId('standup-clip')

      // WHEN: a teammate whose system asks for reduced motion opens the stand-up
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/standup')

      // THEN: the clip has loaded and waits, paused at the start, on its Play button
      const player = page.getByRole('group', { name: 'Video player' })
      await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
      await expect
        .poll(() => clip.evaluate((media: HTMLVideoElement) => media.readyState))
        .toBeGreaterThanOrEqual(2)
      await expect(clip).toHaveJSProperty('paused', true)
      await expect(clip).toHaveJSProperty('currentTime', 0)

      // WHEN: a teammate with no such preference opens the same page
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.reload()

      // THEN: the clip plays on its own, as autoplay asks
      await expect.poll(() => clip.evaluate((media: HTMLVideoElement) => media.paused)).toBe(false)
      await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-090: design.components.video classes reach the player, controls, button, bar and time parts, and root stays on the picture',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio whose brand frames the player, squares its buttons and sets its clock in monospace
      await serveClip(page)
      await startServerWithSchema({
        ...standupPlayerApp([standupPlayer()]),
        design: {
          components: {
            video: {
              parts: {
                root: 'rounded-none',
                player: 'border-2 border-foreground',
                controls: 'gap-3',
                button: 'rounded-none',
                bar: 'h-1',
                time: 'font-mono',
              },
            },
          },
        },
      })

      // WHEN: a teammate opens the stand-up
      await page.goto('/standup')
      const player = page.getByRole('group', { name: 'Video player' })
      await expect(player).toBeVisible()

      // THEN: the root classes stay on the picture, as before the player was drawn
      await expect(page.getByTestId('standup-clip')).toHaveClass(/\brounded-none\b/)

      // AND: the box around picture and bar, and each part of the bar, carry their own classes
      await expect(page.locator('[data-slot="video-player"]')).toHaveClass(/\bborder-2\b/)
      await expect(page.locator('[data-slot="video-controls"]')).toHaveClass(/\bgap-3\b/)
      await expect(player.getByRole('button', { name: 'Play', exact: true })).toHaveClass(
        /\brounded-none\b/
      )
      await expect(page.locator('[data-slot="video-bar"]')).toHaveClass(/\bh-1\b/)
      await expect(page.locator('[data-slot="video-time"]')).toHaveClass(/\bfont-mono\b/)
    }
  )

  test(
    'APP-PAGES-MEDIA-VIDEO-REGRESSION: user can view video components',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a page with a fully configured video component (src, poster, controls, aspectRatio)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/demo.mp4',
                  poster: '/images/poster.jpg',
                  controls: true,
                  aspectRatio: '16:9',
                },
              },
            ],
          },
          {
            id: '2',
            name: 'induction',
            path: '/induction',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/site-induction.mp4',
                  controls: true,
                  tracks: [
                    {
                      src: '/captions/induction.en.vtt',
                      kind: 'captions',
                      srclang: 'en',
                      label: 'English',
                      default: true,
                    },
                    {
                      src: '/captions/induction.fr.vtt',
                      kind: 'captions',
                      srclang: 'fr',
                      label: 'Français',
                    },
                  ],
                },
              },
            ],
          },
          {
            id: '3',
            name: 'lessons',
            path: '/lessons',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/centering.mp4',
                  aspectRatio: '16:9',
                  'data-testid': 'widescreen',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/archive-1998.mp4',
                  aspectRatio: '4:3',
                  'data-testid': 'archive',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/kiln-panorama.mp4',
                  aspectRatio: '2.35:1',
                  'data-testid': 'panorama',
                },
              },
              {
                type: 'video',
                props: { src: '/videos/glazing.mp4', 'data-testid': 'no-ratio' },
              },
            ],
          },
          {
            id: '4',
            name: 'talks',
            path: '/talks',
            components: [
              {
                type: 'video',
                props: {
                  src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                  title: 'Keynote',
                  aspectRatio: '16:9',
                },
              },
              {
                type: 'video',
                props: {
                  src: 'https://vimeo.com/123456789',
                  title: 'Questions and answers',
                  aspectRatio: '4:3',
                },
              },
            ],
          },
          {
            id: '5',
            name: 'studio',
            path: '/studio',
            components: [
              {
                type: 'video',
                props: {
                  src: '/videos/wheel.mp4',
                  aspectRatio: '16:9',
                  'data-testid': 'declared-only',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/portrait-of-a-potter.mp4',
                  aspectRatio: '16:9',
                  className: 'aspect-square',
                  'data-testid': 'own-class',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/tile-wall.mp4',
                  aspectRatio: '16:9',
                  className: 'md:aspect-square',
                  'data-testid': 'own-breakpoint-class',
                },
              },
              {
                type: 'video',
                props: {
                  src: '/videos/old-reel.mp4',
                  aspectRatio: '16:9',
                  style: { aspectRatio: '4 / 3' },
                  'data-testid': 'own-style',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the user navigates to the page
      await test.step('APP-PAGES-MEDIA-009: video renders', async () => {
        await page.goto('/p')
        // THEN: a video or iframe element is attached to the DOM
        await expect(page.locator('video, iframe')).toBeAttached()
      })

      await test.step('APP-PAGES-MEDIA-010: video src attribute', async () => {
        // THEN: the video component is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-011: video poster image', async () => {
        // THEN: the video component with poster is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-012: video controls', async () => {
        // THEN: the video component with controls is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-013: video aspect ratio', async () => {
        // THEN: the video component with aspect ratio is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-014: video autoplay', async () => {
        // THEN: the video component is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-015: video loop', async () => {
        // THEN: the video component is visible
        await expect(page.locator('video, [data-component="video"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-054: a track with default: true is on by default, and a track without the key is not', async () => {
        await page.goto('/induction')
        const english = page.locator('video track[srclang="en"]')
        await expect(english).toHaveJSProperty('default', true)
        await expect(english).toHaveAttribute('src', '/captions/induction.en.vtt')
        await expect(english).toHaveAttribute('kind', 'captions')
        await expect(english).toHaveAttribute('label', 'English')
        await expect(page.locator('video track[srclang="fr"]')).toHaveJSProperty('default', false)
      })

      await test.step('APP-PAGES-MEDIA-055: aspectRatio holds the player at that ratio before anything has loaded, and a player without the key is left as it was', async () => {
        await page.route('**/*.mp4', (route) => route.abort())
        await page.goto('/lessons')
        await expect(page.getByTestId('widescreen')).toHaveJSProperty('readyState', 0)
        await expectBoxHeldAt(page.getByTestId('widescreen'), '16 / 9', 16 / 9)
        await expectBoxHeldAt(page.getByTestId('archive'), '4 / 3', 4 / 3)
        await expectBoxHeldAt(page.getByTestId('panorama'), '2.35 / 1', 2.35)
        await expect(page.getByTestId('no-ratio')).toHaveCSS('aspect-ratio', 'auto')
        await expect(page.getByTestId('no-ratio')).not.toHaveAttribute('style', /ratio/)
      })

      await test.step('APP-PAGES-MEDIA-056: aspectRatio holds a YouTube or Vimeo embed at that ratio too', async () => {
        await page.route(/youtube\.com|vimeo\.com/, (route) => route.fulfill({ status: 204 }))
        await page.goto('/talks')
        await expect(page.getByTitle('Keynote')).toHaveJSProperty('tagName', 'IFRAME')
        await expectBoxHeldAt(page.getByTitle('Keynote'), '16 / 9', 16 / 9)
        await expect(page.getByTitle('Questions and answers')).toHaveJSProperty('tagName', 'IFRAME')
        await expectBoxHeldAt(page.getByTitle('Questions and answers'), '4 / 3', 4 / 3)
      })

      await test.step("APP-PAGES-MEDIA-057: a player's own aspect class or aspect-ratio style wins over aspectRatio", async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/studio')
        await expectBoxHeldAt(page.getByTestId('declared-only'), '16 / 9', 16 / 9)
        await expectBoxHeldAt(page.getByTestId('own-class'), '1 / 1', 1)
        await expectBoxHeldAt(page.getByTestId('own-breakpoint-class'), '1 / 1', 1)
        await expectBoxHeldAt(page.getByTestId('own-style'), '4 / 3', 4 / 3)
      })

      await test.step('APP-PAGES-MEDIA-039: the self-hosted video is named video and sits on the muted ground', async () => {
        await startServerWithSchema(COURSE_PAGE_APP, { freshDatabase: true })
        await page.goto('/welcome')
        await expectVideoAnatomy(page)
      })

      await test.step('APP-PAGES-MEDIA-046: props.start cues a self-hosted video, and is not written onto it', async () => {
        await serveClip(page)
        await startServerWithSchema(STANDUP_APP, { freshDatabase: true })
        await page.goto('/standup')
        await expectCuedAt(page, 'standup-clip', 1.5)
        await expect(page.getByTestId('standup-clip')).not.toHaveAttribute('start', /.*/)
      })

      await test.step('APP-PAGES-MEDIA-047: each video drawn from a row starts at its own second', async () => {
        await startServerWithSchema(STANDUPS_LIST_APP, { freshDatabase: true })
        await executeQuery(STANDUP_ROWS)
        await page.goto('/standups')
        await expectCuedAt(page, 'clip-100', 0.6)
        await expectCuedAt(page, 'clip-101', 1.7)
      })

      await test.step('APP-PAGES-MEDIA-048: a YouTube or Vimeo embed starts at that second through its own address', async () => {
        await page.route(/youtube\.com|vimeo\.com/, (route) => route.fulfill({ status: 204 }))
        await startServerWithSchema(KEYNOTE_APP, { freshDatabase: true })
        await page.goto('/keynote')
        await expect(page.getByTitle('Keynote on YouTube')).toHaveAttribute(
          'src',
          /^https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?(.+&)?start=90(&|$)/
        )
        await expect(page.getByTitle('Keynote on Vimeo')).toHaveAttribute(
          'src',
          /^https:\/\/player\.vimeo\.com\/video\/123456789(\?[^#]*)?#t=90s$/
        )
      })

      await test.step("APP-PAGES-MEDIA-086: a video with controls draws Sovrium's player under the picture, and a YouTube embed keeps its own", async () => {
        await serveClip(page)
        await page.route(/youtube\.com/, (route) => route.fulfill({ status: 204 }))
        await startServerWithSchema(
          standupPlayerApp([
            standupPlayer(),
            {
              type: 'video',
              props: {
                src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                controls: true,
                title: 'Stand-up on YouTube',
              },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/standup')
        const player = page.getByRole('group', { name: 'Video player' })
        await expect(player).toBeVisible()
        await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
        await expect(player.getByRole('button', { name: 'Mute', exact: true })).toBeVisible()
        await expect(player.getByRole('slider', { name: 'Playback position' })).toBeVisible()
        await expect(player.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible()
        await expect(player).toContainText('0:00')
        const clip = page.getByTestId('standup-clip')
        const picture = await clip.boundingBox()
        const bar = await player.boundingBox()
        expect(picture, 'the picture draws a box').not.toBeNull()
        expect(bar, 'the controls draw a box').not.toBeNull()
        expect(bar!.y).toBeGreaterThanOrEqual(picture!.y + picture!.height - 1)
        await expect(clip).toHaveJSProperty('tagName', 'VIDEO')
        await expect(clip).toHaveJSProperty('controls', false)
        await expect(page.getByTitle('Stand-up on YouTube')).toHaveJSProperty('tagName', 'IFRAME')
        await expect(page.getByRole('group', { name: 'Video player' })).toHaveCount(1)
      })

      await test.step('APP-PAGES-MEDIA-087: Full screen shows the picture and the controls together, and leaves again', async () => {
        await startServerWithSchema(standupPlayerApp([standupPlayer()]), { freshDatabase: true })
        await page.goto('/standup')
        const player = page.getByRole('group', { name: 'Video player' })
        await expect(player).toBeVisible()
        await player.getByRole('button', { name: 'Full screen', exact: true }).click()
        await expect
          .poll(() =>
            page.evaluate(() => {
              const shown = document.fullscreenElement
              const picture = document.querySelector('[data-testid="standup-clip"]')
              const controls = document.querySelector('[data-slot="video-controls"]')
              return shown !== null && shown.contains(picture) && shown.contains(controls)
            })
          )
          .toBe(true)
        const exit = player.getByRole('button', { name: 'Exit full screen', exact: true })
        await expect(exit).toBeVisible()
        await exit.click()
        await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
        await expect(player.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-088: a video with a subtitles track draws a Captions toggle, and one without draws none', async () => {
        await serveCaptions(page)
        await startServerWithSchema(
          standupPlayerApp([
            {
              type: 'container',
              props: { 'data-testid': 'captioned' },
              children: [
                standupPlayer({
                  tracks: [
                    { src: CAPTIONS_URL, kind: 'subtitles', srclang: 'en', label: 'English' },
                  ],
                }),
              ],
            },
            {
              type: 'container',
              props: { 'data-testid': 'uncaptioned' },
              children: [standupPlayer({ id: 'kiln-timelapse', 'data-testid': 'kiln-timelapse' })],
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/standup')
        const captions = page
          .getByTestId('captioned')
          .getByRole('button', { name: 'Captions', exact: true })
        await expect(captions).toHaveAttribute('aria-pressed', 'false')
        const mode = () =>
          page
            .getByTestId('standup-clip')
            .evaluate((media: HTMLVideoElement) => media.textTracks[0]?.mode ?? 'none')
        await captions.click()
        await expect.poll(mode).toBe('showing')
        await expect(captions).toHaveAttribute('aria-pressed', 'true')
        await captions.click()
        await expect.poll(mode).not.toBe('showing')
        await expect(captions).toHaveAttribute('aria-pressed', 'false')
        const uncaptioned = page.getByTestId('uncaptioned')
        await expect(uncaptioned.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
        await expect(
          uncaptioned.getByRole('button', { name: 'Captions', exact: true })
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-MEDIA-089: an autoplaying video waits on Play under reduced motion, and plays for any other reader', async () => {
        await startServerWithSchema(
          standupPlayerApp([standupPlayer({ autoplay: true, muted: true, loop: true })]),
          { freshDatabase: true }
        )
        const clip = page.getByTestId('standup-clip')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/standup')
        const player = page.getByRole('group', { name: 'Video player' })
        await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
        await expect
          .poll(() => clip.evaluate((media: HTMLVideoElement) => media.readyState))
          .toBeGreaterThanOrEqual(2)
        await expect(clip).toHaveJSProperty('paused', true)
        await expect(clip).toHaveJSProperty('currentTime', 0)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.reload()
        await expect
          .poll(() => clip.evaluate((media: HTMLVideoElement) => media.paused))
          .toBe(false)
        await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-090: design.components.video classes reach the player parts, and root stays on the picture', async () => {
        await startServerWithSchema(
          {
            ...standupPlayerApp([standupPlayer()]),
            design: {
              components: {
                video: {
                  parts: {
                    root: 'rounded-none',
                    player: 'border-2 border-foreground',
                    controls: 'gap-3',
                    button: 'rounded-none',
                    bar: 'h-1',
                    time: 'font-mono',
                  },
                },
              },
            },
          },
          { freshDatabase: true }
        )
        await page.goto('/standup')
        const player = page.getByRole('group', { name: 'Video player' })
        await expect(player).toBeVisible()
        await expect(page.getByTestId('standup-clip')).toHaveClass(/\brounded-none\b/)
        await expect(page.locator('[data-slot="video-player"]')).toHaveClass(/\bborder-2\b/)
        await expect(page.locator('[data-slot="video-controls"]')).toHaveClass(/\bgap-3\b/)
        await expect(player.getByRole('button', { name: 'Play', exact: true })).toHaveClass(
          /\brounded-none\b/
        )
        await expect(page.locator('[data-slot="video-bar"]')).toHaveClass(/\bh-1\b/)
        await expect(page.locator('[data-slot="video-time"]')).toHaveClass(/\bfont-mono\b/)
      })
    }
  )
})
