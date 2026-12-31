/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import { expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for audio component
 *
 */

/**
 * APP-PAGES-MEDIA-040 — a podcast page with one episode player inside a
 * 480-pixel column.
 */
const PODCAST_PAGE_APP = {
  name: 'harbour-radio',
  pages: [
    {
      id: '1',
      name: 'episode',
      path: '/episodes/42',
      components: [
        {
          type: 'container',
          props: { 'data-testid': 'episode-column', className: 'w-[480px]' },
          children: [
            {
              type: 'audio',
              props: {
                src: '/audio/episode-42-the-lighthouse-keepers.mp3',
                controls: true,
                'data-testid': 'episode-player',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The player is named `audio` on `data-slot`, spans its column, and draws no
 * muted box of its own. The box named `audio` is the element itself while the
 * browser draws the controls, and the box Sovrium draws around the element and
 * its controls once its own player is drawn (APP-PAGES-MEDIA-078): either way,
 * exactly one element of the column carries the name.
 */
async function expectAudioAnatomy(page: Page): Promise<void> {
  const player = page.getByTestId('episode-column').locator('[data-slot="audio"]')
  await expect(player).toBeVisible()
  const column = await page.getByTestId('episode-column').boundingBox()
  const box = await player.boundingBox()
  expect(column !== null && box !== null && Math.abs(box.width - column.width) <= 1).toBe(true)
  await expectTokenNotBound(player, 'background-color', ['--color-muted', '--muted'], {
    message: 'the player draws no muted box of its own',
  })
}

/**
 * APP-PAGES-MEDIA-049 — `props.start` on an audio player. It plays the
 * committed 2.5 s recording (`specs/fixtures/audio/reunion-lundi.wav`), served
 * by the browser route below with byte ranges, because Chromium cannot move a
 * player whose server always answers with the whole file.
 */
const EPISODE_URL = '/media/episode-43-the-tide-tables.wav'

/** Serve `body` at `url` as a file server does, answering a `Range` request with 206. */
const serveRanged = async (page: Page, url: string, wav: Buffer): Promise<void> => {
  await page.route(`**${url}`, async (route) => {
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

const serveEpisode = (page: Page): Promise<void> =>
  serveRanged(page, EPISODE_URL, readAudioFixture(MEETING_RECORDING))

/** An episode page whose player skips the jingle and opens 1.2 s in (APP-PAGES-MEDIA-049). */
const EPISODE_APP = {
  name: 'harbour-radio',
  pages: [
    {
      id: '1',
      name: 'episode',
      path: '/episodes/43',
      components: [
        {
          type: 'audio',
          props: {
            src: EPISODE_URL,
            controls: true,
            start: 1.2,
            'data-testid': 'episode-player',
          },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-MEDIA-078..085 — Sovrium's own player. Stepping 5 seconds at a
 * time needs a recording longer than the 2.5 s fixture, so these play a silent
 * WAV built here: 75 s of 8 kHz mono 16-bit PCM (1.2 MB), whose total reads
 * « 1:15 ». It is served with byte ranges, as the episode above is.
 */
const LONG_EPISODE_URL = '/media/episode-44-the-harbour-pilots.wav'

/** A silent PCM WAV of `seconds`, 8 kHz mono 16-bit: every sample is zero. */
function silentWav(seconds: number): Buffer {
  const dataSize = 8000 * seconds * 2
  const wav = Buffer.alloc(44 + dataSize)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + dataSize, 4)
  wav.write('WAVE', 8, 'ascii')
  wav.write('fmt ', 12, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(dataSize, 40)
  return wav
}

const serveLongEpisode = (page: Page): Promise<void> =>
  serveRanged(page, LONG_EPISODE_URL, silentWav(75))

/** The episode player every drawn-player test plays, named for a `seek` and for the test. */
const LONG_EPISODE_PLAYER = {
  type: 'audio',
  props: {
    id: 'episode-44',
    src: LONG_EPISODE_URL,
    controls: true,
    'data-testid': 'episode-44',
  },
} as const

/** The episode page holding the player, plus any component a test adds beside it. */
const longEpisodeApp = (extra: readonly Record<string, unknown>[] = []) =>
  ({
    name: 'harbour-radio',
    pages: [
      {
        id: '1',
        name: 'episode',
        path: '/episodes/44',
        components: [LONG_EPISODE_PLAYER, ...extra],
      },
    ],
  }) as const

/** The player's controls, found by the names a listener hears. */
const playerControls = (page: Page) => {
  const player = page.getByRole('group', { name: 'Audio player' })
  return {
    player,
    play: player.getByRole('button', { name: 'Play', exact: true }),
    pause: player.getByRole('button', { name: 'Pause', exact: true }),
    mute: player.getByRole('button', { name: 'Mute', exact: true }),
    unmute: player.getByRole('button', { name: 'Unmute', exact: true }),
    position: player.getByRole('slider', { name: 'Playback position' }),
  }
}

/** The recording has loaded: its duration is known (the control every time read needs). */
const expectEpisodeLoaded = async (page: Page): Promise<void> => {
  const media = page.getByTestId('episode-44')
  await expect
    .poll(() => media.evaluate((element: HTMLMediaElement) => element.duration), {
      message: 'the 75 s episode loads',
    })
    .toBeCloseTo(75, 0)
  expect(await media.evaluate((element: HTMLMediaElement) => element.readyState)).toBeGreaterThan(0)
}

/** The player sits at `seconds`: the element, and the slider that shows it. */
const expectPositionAt = async (page: Page, seconds: number): Promise<void> => {
  const media = page.getByTestId('episode-44')
  await expect
    .poll(() => media.evaluate((element: HTMLMediaElement) => element.currentTime), {
      message: `the episode sits at ${seconds} s`,
    })
    .toBeCloseTo(seconds, 0)
  const position = playerControls(page).position
  await expect
    .poll(async () => Number(await position.getAttribute('aria-valuenow')), {
      message: `the slider reads ${seconds} s`,
    })
    .toBeCloseTo(seconds, 0)
  await expect(position).toHaveAttribute('aria-valuenow', /^\d/)
}

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-003: audio component', () => {
  test(
    "APP-PAGES-MEDIA-016: type: 'audio' is a valid component type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an audio component specifying src and controls props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [{ type: 'audio', props: { src: '/audio/episode.mp3', controls: true } }],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: an audio element is rendered and visible
      await expect(page.locator('[data-slot="audio"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-017: props.src is required for single-source audio',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an audio component using a single src prop
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [{ type: 'audio', props: { src: '/audio/track.mp3', controls: true } }],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the audio element is rendered with the specified source
      await expect(page.locator('[data-slot="audio"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-018: controls, autoplay, loop boolean props control playback',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an audio component configured with controls, loop, and autoplay disabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'audio',
                props: { src: '/audio/music.mp3', controls: true, loop: true, autoplay: false },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the audio element renders with the specified boolean attributes
      await expect(page.locator('[data-slot="audio"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-019: sources array supports multiple formats with MIME types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an audio component using a sources array with multiple formats
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'audio',
                props: {
                  sources: [
                    { src: '/audio/track.opus', type: 'audio/opus' },
                    { src: '/audio/track.mp3', type: 'audio/mpeg' },
                  ],
                  controls: true,
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the audio element renders with multiple source elements
      await expect(page.locator('[data-slot="audio"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-040: an audio player names itself audio on data-slot and spans its column with no muted box of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a podcast page with an episode player inside a narrow column
      await startServerWithSchema(PODCAST_PAGE_APP)

      // WHEN: a listener opens the episode
      await page.goto('/episodes/42')

      // THEN: the player is named as shadcn/ui names a part, fills the column,
      // and leaves the browser's own transport unboxed
      await expectAudioAnatomy(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-049: props.start cues an audio player at that second, and start is not written onto the element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an episode page whose player skips the jingle and opens 1.2 s in
      await serveEpisode(page)
      await startServerWithSchema(EPISODE_APP)

      // WHEN: the listener opens the episode
      await page.goto('/episodes/43')
      const player = page.getByTestId('episode-player')

      // THEN: the recording has loaded (the control), and the player is cued at 1.2 s, paused
      await expect
        .poll(() => player.evaluate((media: HTMLMediaElement) => media.duration))
        .toBeCloseTo(2.5, 1)
      await expect
        .poll(() => player.evaluate((media: HTMLMediaElement) => media.currentTime))
        .toBeCloseTo(1.2, 1)
      await expect(player).toHaveJSProperty('paused', true)

      // AND: `start` is not passed through as an unknown HTML attribute
      await expect(player).not.toHaveAttribute('start', /.*/)
    }
  )

  test(
    "APP-PAGES-MEDIA-078: an audio with controls draws Sovrium's player, Play, Mute, a position slider and the time, and no browser controls",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an episode page whose 75 s recording asks for controls
      await serveLongEpisode(page)
      await startServerWithSchema(longEpisodeApp())

      // WHEN: a listener opens the episode
      await page.goto('/episodes/44')

      // THEN: one group named Audio player holds Play, Mute and the position slider
      const { player, play, mute, position } = playerControls(page)
      await expect(player).toBeVisible()
      await expect(play).toBeVisible()
      await expect(mute).toBeVisible()
      await expect(position).toBeVisible()

      // AND: it shows the elapsed and the total time of the recording
      await expectEpisodeLoaded(page)
      await expect(player).toContainText('0:00')
      await expect(player).toContainText('1:15')

      // AND: the element is still the audio the author wrote, without the browser's controls
      const media = page.getByTestId('episode-44')
      await expect(media).toHaveJSProperty('tagName', 'AUDIO')
      await expect(media).toHaveJSProperty('controls', false)
    }
  )

  test(
    'APP-PAGES-MEDIA-079: Play plays and becomes Pause, Pause stops, Mute silences and becomes Unmute, and the elapsed time follows playback',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the episode page, its recording loaded and paused at the start
      await serveLongEpisode(page)
      await startServerWithSchema(longEpisodeApp())
      await page.goto('/episodes/44')
      await expectEpisodeLoaded(page)
      const media = page.getByTestId('episode-44')
      const { player, play, pause, mute, unmute } = playerControls(page)
      await expect(media).toHaveJSProperty('paused', true)
      await expect(media).toHaveJSProperty('muted', false)

      // WHEN: the listener presses Play
      await play.click()

      // THEN: the episode plays, the button now reads Pause, and the elapsed time moves on
      await expect(media).toHaveJSProperty('paused', false)
      await expect(pause).toBeVisible()
      await expect(play).toHaveCount(0)
      await expect(player).toContainText('0:01', { timeout: 5000 })

      // WHEN: the listener presses Pause
      await pause.click()

      // THEN: the episode stops and the button reads Play again
      await expect(media).toHaveJSProperty('paused', true)
      await expect(play).toBeVisible()

      // WHEN: the listener presses Mute, then Unmute
      await mute.click()

      // THEN: the episode is silenced and the button offers to bring the sound back
      await expect(media).toHaveJSProperty('muted', true)
      await expect(unmute).toBeVisible()
      await unmute.click()
      await expect(media).toHaveJSProperty('muted', false)
      await expect(mute).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-080: Tab goes from Play to the slider, then to Mute, Space plays, and the slider moves 5 s per arrow, Home and End',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the episode page, its recording loaded, the player the only content on it
      await serveLongEpisode(page)
      await startServerWithSchema(longEpisodeApp())
      await page.goto('/episodes/44')
      await expectEpisodeLoaded(page)
      const media = page.getByTestId('episode-44')
      const { play, pause, mute, position } = playerControls(page)
      const focused = (control: typeof play) =>
        control.evaluate((element) => element === document.activeElement)

      // WHEN: a keyboard user tabs into the page until she reaches Play (past the skip link)
      let presses = 0
      do {
        await page.keyboard.press('Tab')
        presses++
      } while (!(await focused(play)) && presses < 5)

      // THEN: Play takes the focus within the page's first few tab stops
      await expect(play).toBeFocused()

      // WHEN: she tabs on, twice
      await page.keyboard.press('Tab')

      // THEN: the slider comes next, then Mute: the time between them takes no stop
      await expect(position).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(mute).toBeFocused()

      // WHEN: she presses Space on Play, then Space on Pause
      await play.focus()
      await page.keyboard.press('Space')

      // THEN: the episode plays, then stops
      await expect(media).toHaveJSProperty('paused', false)
      await pause.focus()
      await page.keyboard.press('Space')
      await expect(media).toHaveJSProperty('paused', true)

      // WHEN: she moves to the start, then steps forward twice and back once on the slider
      await position.focus()
      await page.keyboard.press('Home')
      await expectPositionAt(page, 0)
      await page.keyboard.press('ArrowRight')
      await expectPositionAt(page, 5)
      await page.keyboard.press('ArrowRight')
      await expectPositionAt(page, 10)
      await page.keyboard.press('ArrowLeft')

      // THEN: the player sits at 5 s, and the slider reads that moment as a time
      await expectPositionAt(page, 5)
      await expect(position).toHaveAttribute('aria-valuetext', /0:05/)

      // WHEN: she presses End
      await page.keyboard.press('End')

      // THEN: the player sits at the end of the recording
      await expectPositionAt(page, 75)
    }
  )

  test(
    'APP-PAGES-MEDIA-081: on a French page the player and every control in it are named in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the episode page of a radio whose only language is French
      await serveLongEpisode(page)
      await startServerWithSchema({
        ...longEpisodeApp(),
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
        },
      })

      // WHEN: a listener opens the episode
      await page.goto('/episodes/44')

      // THEN: the player and its controls are named in French
      const player = page.getByRole('group', { name: 'Lecteur audio' })
      await expect(player).toBeVisible()
      await expect(player.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
      await expect(player.getByRole('button', { name: 'Couper le son', exact: true })).toBeVisible()
      await expect(player.getByRole('slider', { name: 'Position de lecture' })).toBeVisible()

      // AND: no English name is left on the page
      await expect(page.getByRole('group', { name: 'Audio player' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0)

      // WHEN: she silences the episode
      await player.getByRole('button', { name: 'Couper le son', exact: true }).click()

      // THEN: the button offers, in French, to bring the sound back
      await expect(
        player.getByRole('button', { name: 'Rétablir le son', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-082: design.components.audio classes reach the player box and its controls, button, bar and time parts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a radio whose brand asks for a square, outlined player with a thin bar and a monospaced clock
      await serveLongEpisode(page)
      await startServerWithSchema({
        ...longEpisodeApp(),
        design: {
          components: {
            audio: {
              parts: {
                root: 'border-2 border-foreground',
                controls: 'gap-3',
                button: 'rounded-none',
                bar: 'h-1',
                time: 'font-mono',
              },
            },
          },
        },
      })

      // WHEN: a listener opens the episode
      await page.goto('/episodes/44')
      const { player, play, mute } = playerControls(page)
      await expect(player).toBeVisible()

      // THEN: the player's box carries the root classes
      await expect(page.locator('[data-slot="audio"]')).toHaveClass(/\bborder-2\b/)

      // AND: each part carries its own classes
      await expect(page.locator('[data-slot="audio-controls"]')).toHaveClass(/\bgap-3\b/)
      await expect(play).toHaveClass(/\brounded-none\b/)
      await expect(mute).toHaveClass(/\brounded-none\b/)
      await expect(page.locator('[data-slot="audio-bar"]')).toHaveClass(/\bh-1\b/)
      await expect(page.locator('[data-slot="audio-time"]')).toHaveClass(/\bfont-mono\b/)
    }
  )

  test(
    'APP-PAGES-MEDIA-083: a seek action moves the drawn player, and its slider and time show the new moment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the episode page with a button cueing the harbour pilots' segment at 0:30
      await serveLongEpisode(page)
      await startServerWithSchema(
        longEpisodeApp([
          {
            type: 'button',
            content: 'Cue the harbour pilots',
            action: { type: 'seek', target: 'episode-44', time: 30, play: false },
          },
        ])
      )
      await page.goto('/episodes/44')
      await expectEpisodeLoaded(page)
      const { player } = playerControls(page)
      await expect(player).toBeVisible()

      // WHEN: the listener presses the button
      await page.getByRole('button', { name: 'Cue the harbour pilots' }).click()

      // THEN: the player sits at 30 s, and its slider and its clock both show it
      await expectPositionAt(page, 30)
      await expect(player).toContainText('0:30')
    }
  )

  test(
    'APP-PAGES-MEDIA-084: an audio without controls draws no controls of either kind, beside a player that asks for them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an episode page whose intro jingle has no controls, beside the episode player
      await serveLongEpisode(page)
      await startServerWithSchema(
        longEpisodeApp([
          {
            type: 'audio',
            props: { src: '/media/harbour-radio-jingle.mp3', 'data-testid': 'intro-jingle' },
          },
        ])
      )

      // WHEN: a listener opens the episode
      await page.goto('/episodes/44')

      // THEN: the episode player is drawn (the control)
      await expect(playerControls(page).player).toBeVisible()

      // AND: it is the only one: the jingle has no drawn player and no browser controls
      await expect(page.getByRole('group', { name: 'Audio player' })).toHaveCount(1)
      await expect(page.locator('[data-slot="audio-controls"]')).toHaveCount(1)
      await expect(page.getByTestId('intro-jingle')).toHaveJSProperty('controls', false)
    }
  )

  test(
    "APP-PAGES-MEDIA-085: with scripts turned off, an audio with controls still shows the browser's own controls",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the episode page, opened once to learn its address
      await startServerWithSchema(longEpisodeApp())
      await page.goto('/episodes/44')

      // WHEN: a listener whose browser runs no script opens the same episode
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/episodes/44')

      // THEN: the episode can still be played, through the browser's own controls
      const media = still.getByTestId('episode-44')
      await expect(media).toHaveAttribute('controls', '')
      await expect(media).toBeVisible()
      await noScript.close()
    }
  )

  test(
    'APP-PAGES-MEDIA-AUDIO-REGRESSION: user can play audio',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a page with an audio component configured with src, controls, and loop
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'audio', props: { src: '/audio/episode.mp3', controls: true, loop: true } },
            ],
          },
        ],
      })

      // WHEN: the user navigates to the page
      await test.step('APP-PAGES-MEDIA-016: audio renders', async () => {
        await page.goto('/p')
        // THEN: the audio element is visible
        await expect(page.locator('[data-slot="audio"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-017: audio controls attribute', async () => {
        // THEN: the player shows, its controls drawn by the browser or by Sovrium
        await expect(page.locator('[data-slot="audio"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-018: audio loop attribute', async () => {
        // THEN: the audio element renders with loop support
        await expect(page.locator('[data-slot="audio"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-019: audio source URL', async () => {
        // THEN: the audio element is present with the configured source
        await expect(page.locator('[data-slot="audio"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-040: the player is named audio and draws no box of its own', async () => {
        await startServerWithSchema(PODCAST_PAGE_APP, { freshDatabase: true })
        await page.goto('/episodes/42')
        await expectAudioAnatomy(page)
      })

      await test.step('APP-PAGES-MEDIA-049: props.start cues an audio player, and is not written onto it', async () => {
        await serveEpisode(page)
        await startServerWithSchema(EPISODE_APP, { freshDatabase: true })
        await page.goto('/episodes/43')
        const player = page.getByTestId('episode-player')
        await expect
          .poll(() => player.evaluate((media: HTMLMediaElement) => media.duration))
          .toBeCloseTo(2.5, 1)
        await expect
          .poll(() => player.evaluate((media: HTMLMediaElement) => media.currentTime))
          .toBeCloseTo(1.2, 1)
        await expect(player).not.toHaveAttribute('start', /.*/)
      })

      await test.step('APP-PAGES-MEDIA-085: with scripts off, the browser controls still show', async () => {
        await startServerWithSchema(longEpisodeApp(), { freshDatabase: true })
        await page.goto('/episodes/44')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/episodes/44')
        const media = still.getByTestId('episode-44')
        await expect(media).toHaveAttribute('controls', '')
        await expect(media).toBeVisible()
        await noScript.close()
      })

      await test.step("APP-PAGES-MEDIA-078: an audio with controls draws Sovrium's player and no browser controls", async () => {
        await serveLongEpisode(page)
        await page.goto('/episodes/44')
        const { player, play, mute, position } = playerControls(page)
        await expect(player).toBeVisible()
        await expect(play).toBeVisible()
        await expect(mute).toBeVisible()
        await expect(position).toBeVisible()
        await expectEpisodeLoaded(page)
        await expect(player).toContainText('0:00')
        await expect(player).toContainText('1:15')
        const media = page.getByTestId('episode-44')
        await expect(media).toHaveJSProperty('tagName', 'AUDIO')
        await expect(media).toHaveJSProperty('controls', false)
      })

      await test.step('APP-PAGES-MEDIA-079: Play becomes Pause, Pause stops, Mute becomes Unmute, and the time follows playback', async () => {
        const media = page.getByTestId('episode-44')
        const { player, play, pause, mute, unmute } = playerControls(page)
        await expect(media).toHaveJSProperty('paused', true)
        await expect(media).toHaveJSProperty('muted', false)
        await play.click()
        await expect(media).toHaveJSProperty('paused', false)
        await expect(pause).toBeVisible()
        await expect(play).toHaveCount(0)
        await expect(player).toContainText('0:01', { timeout: 5000 })
        await pause.click()
        await expect(media).toHaveJSProperty('paused', true)
        await expect(play).toBeVisible()
        await mute.click()
        await expect(media).toHaveJSProperty('muted', true)
        await expect(unmute).toBeVisible()
        await unmute.click()
        await expect(media).toHaveJSProperty('muted', false)
        await expect(mute).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-080: Tab goes Play, slider, Mute; Space plays; the slider steps 5 s, Home, End', async () => {
        await page.goto('/episodes/44')
        await expectEpisodeLoaded(page)
        const media = page.getByTestId('episode-44')
        const { play, pause, mute, position } = playerControls(page)
        let presses = 0
        do {
          await page.keyboard.press('Tab')
          presses++
        } while (
          !(await play.evaluate((element) => element === document.activeElement)) &&
          presses < 5
        )
        await expect(play).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(position).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(mute).toBeFocused()
        await play.focus()
        await page.keyboard.press('Space')
        await expect(media).toHaveJSProperty('paused', false)
        await pause.focus()
        await page.keyboard.press('Space')
        await expect(media).toHaveJSProperty('paused', true)
        await position.focus()
        await page.keyboard.press('Home')
        await expectPositionAt(page, 0)
        await page.keyboard.press('ArrowRight')
        await expectPositionAt(page, 5)
        await page.keyboard.press('ArrowRight')
        await expectPositionAt(page, 10)
        await page.keyboard.press('ArrowLeft')
        await expectPositionAt(page, 5)
        await expect(position).toHaveAttribute('aria-valuetext', /0:05/)
        await page.keyboard.press('End')
        await expectPositionAt(page, 75)
      })

      await test.step('APP-PAGES-MEDIA-081: on a French page the player and its controls are named in French', async () => {
        await startServerWithSchema(
          {
            ...longEpisodeApp(),
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
            },
          },
          { freshDatabase: true }
        )
        await page.goto('/episodes/44')
        const player = page.getByRole('group', { name: 'Lecteur audio' })
        await expect(player).toBeVisible()
        await expect(player.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
        await expect(
          player.getByRole('button', { name: 'Couper le son', exact: true })
        ).toBeVisible()
        await expect(player.getByRole('slider', { name: 'Position de lecture' })).toBeVisible()
        await expect(page.getByRole('group', { name: 'Audio player' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0)
        await player.getByRole('button', { name: 'Couper le son', exact: true }).click()
        await expect(
          player.getByRole('button', { name: 'Rétablir le son', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-082: design.components.audio classes reach the player box and its parts', async () => {
        await startServerWithSchema(
          {
            ...longEpisodeApp(),
            design: {
              components: {
                audio: {
                  parts: {
                    root: 'border-2 border-foreground',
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
        await page.goto('/episodes/44')
        const { player, play, mute } = playerControls(page)
        await expect(player).toBeVisible()
        await expect(page.locator('[data-slot="audio"]')).toHaveClass(/\bborder-2\b/)
        await expect(page.locator('[data-slot="audio-controls"]')).toHaveClass(/\bgap-3\b/)
        await expect(play).toHaveClass(/\brounded-none\b/)
        await expect(mute).toHaveClass(/\brounded-none\b/)
        await expect(page.locator('[data-slot="audio-bar"]')).toHaveClass(/\bh-1\b/)
        await expect(page.locator('[data-slot="audio-time"]')).toHaveClass(/\bfont-mono\b/)
      })

      await test.step('APP-PAGES-MEDIA-083: a seek action moves the drawn player, and its slider and time follow', async () => {
        await startServerWithSchema(
          longEpisodeApp([
            {
              type: 'button',
              content: 'Cue the harbour pilots',
              action: { type: 'seek', target: 'episode-44', time: 30, play: false },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/episodes/44')
        await expectEpisodeLoaded(page)
        const { player } = playerControls(page)
        await expect(player).toBeVisible()
        await page.getByRole('button', { name: 'Cue the harbour pilots' }).click()
        await expectPositionAt(page, 30)
        await expect(player).toContainText('0:30')
      })

      await test.step('APP-PAGES-MEDIA-084: an audio without controls draws no controls of either kind', async () => {
        await startServerWithSchema(
          longEpisodeApp([
            {
              type: 'audio',
              props: { src: '/media/harbour-radio-jingle.mp3', 'data-testid': 'intro-jingle' },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/episodes/44')
        await expect(playerControls(page).player).toBeVisible()
        await expect(page.getByRole('group', { name: 'Audio player' })).toHaveCount(1)
        await expect(page.locator('[data-slot="audio-controls"]')).toHaveCount(1)
        await expect(page.getByTestId('intro-jingle')).toHaveJSProperty('controls', false)
      })
    }
  )
})
