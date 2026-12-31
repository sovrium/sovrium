/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `seek` client action — moving a `video` or `audio` player
 * on the same page to a moment (a transcript beside the recorded call it was
 * taken from, where clicking a line plays the call from where it was said).
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SEEK
 * Schema: src/domain/models/app/pages/components/action-client.ts → SeekActionSchema
 *   src/domain/models/app/pages/components/action.ts → ActionSchema (a button),
 *   ListRowClickActionSchema (a list item click), RowClickActionSchema (a table
 *   row click), CardClickActionSchema (a gallery or board card click)
 *
 * THE RECORDING. Every player plays `specs/fixtures/audio/reunion-lundi.wav`, a
 * real 2.5 s WAV, served by the browser route below with byte ranges: Chromium
 * cannot move a player whose server answers every request with the whole file
 * (`seekable` stays empty and a seek lands back on 0), so the route answers a
 * `Range` request with 206 as a real file server does. A `<video>` plays a
 * sound-only file as well as an `<audio>` does, so one fixture serves both.
 * Moments are kept inside the 2.5 s.
 *
 * WHAT IS OBSERVED. The player's own `seeked` and `play` events, recorded by a
 * probe installed after the page loads: the moment a `seeked` landed on, and
 * whether playback started. A position read after the fact would drift while
 * the recording plays, and a recording this short ends within a second.
 */

const RECORDING_URL = '/media/kickoff-call.wav'

/** The transcript lines of the kick-off call. Ids pinned so `$record.id` reads are stable. */
const SEGMENT_ROWS = [
  "INSERT INTO segments (id, speaker, line, start) VALUES (100, 'Claire', 'Thanks for joining, let us start with the budget.', 0.4)",
  "INSERT INTO segments (id, speaker, line, start) VALUES (101, 'Marc', 'We agreed to ship on Thursday.', 1.2)",
  "INSERT INTO segments (id, speaker, line, start) VALUES (102, 'Claire', 'I will send the minutes tonight.', 1.9)",
]

const segmentsTable = {
  id: 1,
  name: 'segments',
  fields: [
    { id: 1, name: 'speaker', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'line', type: 'long-text' as const, required: true },
    { id: 3, name: 'start', type: 'decimal' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The call player every seek targets, unless a test names another. */
const callPlayer = {
  type: 'video' as const,
  props: { id: 'call-player', src: RECORDING_URL, controls: true, 'data-testid': 'call-player' },
}

/** A transcript list whose item click plays the call from that line. */
const transcriptList = (seek: Readonly<Record<string, unknown>> = {}) => ({
  type: 'list' as const,
  props: { id: 'transcript', 'aria-label': 'Transcript' },
  dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' as const }] },
  listDisplay: { itemTemplate: { title: '$record.line', subtitle: '$record.speaker' } },
  onRowClick: { type: 'seek' as const, target: 'call-player', time: '$record.start', ...seek },
})

/** One meeting page holding `components`, over the transcript table. */
const meetingApp = (components: readonly unknown[]) =>
  ({
    name: 'call-transcript-app',
    tables: [segmentsTable],
    pages: [
      {
        id: '1',
        name: 'meeting',
        path: '/meeting',
        meta: {
          lang: 'en-US',
          title: 'Kick-off call',
          description: 'The kick-off call and its transcript',
        },
        components,
      },
    ],
  }) as const

/**
 * Serve the recording to the browser with byte ranges, so the player can be
 * moved. Installed before the page loads.
 */
const serveRecording = async (page: Page): Promise<void> => {
  const wav = readAudioFixture(MEETING_RECORDING)
  await page.route(`**${RECORDING_URL}`, async (route) => {
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers()['range'] ?? '')
    if (range === null) {
      await route.fulfill({
        status: 200,
        body: wav,
        headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes' },
      })
      return
    }
    const from = Number(range[1])
    const to = range[2] === '' ? wav.length - 1 : Number(range[2])
    await route.fulfill({
      status: 206,
      body: wav.subarray(from, to + 1),
      headers: {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${from}-${to}/${wav.length}`,
      },
    })
  })
}

interface PlayerProbe {
  readonly duration: number
  readonly seekedAt: readonly number[]
  readonly played: boolean
}

/**
 * Wait until the player `id` knows its duration, then record every `seeked`
 * (the moment it landed on) and every `play` from now on. The duration is the
 * control: a player that never loaded would fail here, not at the seek.
 */
const probePlayer = async (page: Page, id: string): Promise<void> => {
  await page.waitForFunction((playerId) => {
    const player = document.getElementById(playerId)
    return player instanceof HTMLMediaElement && player.readyState >= 1
  }, id)
  await page.evaluate((playerId) => {
    const player = document.getElementById(playerId) as HTMLMediaElement
    const probe = { duration: player.duration, seekedAt: [] as number[], played: false }
    player.addEventListener('seeked', () => probe.seekedAt.push(player.currentTime))
    player.addEventListener('play', () => {
      probe.played = true
    })
    ;(window as unknown as { probes: Record<string, typeof probe> }).probes = {
      ...(window as unknown as { probes?: Record<string, typeof probe> }).probes,
      [playerId]: probe,
    }
  }, id)
  expect((await readProbe(page, id)).duration).toBeCloseTo(2.5, 1)
}

const readProbe = (page: Page, id: string): Promise<PlayerProbe> =>
  page.evaluate(
    (playerId) =>
      (window as unknown as { probes: Record<string, PlayerProbe> }).probes[
        playerId
      ] as PlayerProbe,
    id
  )

/** Wait for the player `id` to land on `seconds` (to a tenth of a second). */
const expectSeekedTo = async (page: Page, id: string, seconds: number): Promise<void> => {
  await expect
    .poll(async () => (await readProbe(page, id)).seekedAt.at(-1), {
      message: `${id} lands on ${seconds} s`,
    })
    .toBeCloseTo(seconds, 1)
}

/** A transcript item, found by its line. */
const transcriptItem = (page: Page, line: string) =>
  page
    .getByRole('list', { name: 'Transcript', exact: true })
    .getByRole('listitem')
    .filter({ hasText: line })

/** Every console error and uncaught page error, from the moment of the call. */
const watchErrors = (page: Page): string[] => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SEEK: move a media player to a moment', () => {
  test(
    'APP-PAGES-INTERACTIVE-SEEK-001: a button whose action is a seek moves the video to that moment and plays it from there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the call player and a "Jump to the decision" button seeking it to 0.8 s
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          callPlayer,
          {
            type: 'button',
            content: 'Jump to the decision',
            action: { type: 'seek', target: 'call-player', time: 0.8 },
          },
        ])
      )
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader presses the button
      await page.getByRole('button', { name: 'Jump to the decision' }).click()

      // THEN: the player lands on 0.8 s and starts playing (play defaults to true)
      await expectSeekedTo(page, 'call-player', 0.8)
      await expect.poll(async () => (await readProbe(page, 'call-player')).played).toBe(true)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-002: with play false the seek moves the position and leaves the player paused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a "Cue the minutes" button that moves the player without playing it
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          callPlayer,
          {
            type: 'button',
            content: 'Cue the minutes',
            action: { type: 'seek', target: 'call-player', time: 1.9, play: false },
          },
        ])
      )
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader presses it
      await page.getByRole('button', { name: 'Cue the minutes' }).click()

      // THEN: the player is cued at 1.9 s, paused, and never started
      await expectSeekedTo(page, 'call-player', 1.9)
      await expect(page.getByTestId('call-player')).toHaveJSProperty('paused', true)
      expect((await readProbe(page, 'call-player')).played).toBe(false)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-003: clicking a list item whose onRowClick is a seek plays the call from the moment that item names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the call player beside its transcript, each line seeking to its own start
      await serveRecording(page)
      await startServerWithSchema(meetingApp([callPlayer, transcriptList()]))
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader clicks the line where the ship date was agreed
      await transcriptItem(page, 'We agreed to ship on Thursday.').click()

      // THEN: the call plays from 1.2 s, that line's start
      await expectSeekedTo(page, 'call-player', 1.2)
      await expect.poll(async () => (await readProbe(page, 'call-player')).played).toBe(true)

      // WHEN: they click the opening line instead
      await transcriptItem(page, 'Thanks for joining').click()

      // THEN: the player goes back to 0.4 s — each line seeks to its own moment
      await expectSeekedTo(page, 'call-player', 0.4)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-004: a button drawn in each row of a list template seeks with that row time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a transcript drawn from a row template, each row carrying "Play from here"
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          callPlayer,
          {
            type: 'list',
            props: { id: 'transcript-rows', 'aria-label': 'Transcript' },
            dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
            children: [
              { type: 'text', content: '$record.line' },
              {
                type: 'button',
                content: 'Play from here',
                action: { type: 'seek', target: 'call-player', time: '$record.start' },
              },
            ],
          },
        ])
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader presses "Play from here" on the minutes line
      await transcriptItem(page, 'I will send the minutes tonight.')
        .getByRole('button', { name: 'Play from here' })
        .click()

      // THEN: the player lands on that row's start, 1.9 s, not another row's
      await expectSeekedTo(page, 'call-player', 1.9)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-005: a seek moves an audio player as it moves a video',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the call as an audio player, beside its transcript
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          { type: 'audio', props: { id: 'call-player', src: RECORDING_URL, controls: true } },
          transcriptList(),
        ])
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader clicks the ship-date line
      await transcriptItem(page, 'We agreed to ship on Thursday.').click()

      // THEN: the audio player lands on 1.2 s and plays
      await expectSeekedTo(page, 'call-player', 1.2)
      await expect.poll(async () => (await readProbe(page, 'call-player')).played).toBe(true)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-006: clicking a table row whose onRowClick is a seek plays the call from that row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the transcript as a table, a row click seeking to the row's start
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          callPlayer,
          {
            type: 'table',
            dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
            columns: [
              { field: 'speaker', label: 'Speaker' },
              { field: 'line', label: 'Line' },
            ],
            onRowClick: { type: 'seek', target: 'call-player', time: '$record.start' },
          },
        ])
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader clicks the ship-date row
      await page.getByRole('row').filter({ hasText: 'We agreed to ship on Thursday.' }).click()

      // THEN: the player lands on that row's start
      await expectSeekedTo(page, 'call-player', 1.2)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-007: clicking a gallery card whose onClick is a seek plays the call from that card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the call's chapters as gallery cards, a card click seeking to its start
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          callPlayer,
          {
            type: 'gallery',
            dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
            galleryCard: {
              children: [{ type: 'text', element: 'h3', content: '$record.line' }],
              onClick: { type: 'seek', target: 'call-player', time: '$record.start' },
            },
          },
        ])
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'call-player')

      // WHEN: the reader clicks the minutes chapter
      await page
        .locator('[data-component="gallery"] [data-role="gallery-card"]')
        .filter({ hasText: 'I will send the minutes tonight.' })
        .click()

      // THEN: the player lands on that card's start, and the page stays where it is
      await expectSeekedTo(page, 'call-player', 1.9)
      await expect(page).toHaveURL(/\/meeting$/)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-008: a seek whose player is not on the page at click time does nothing and reports no error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the call player inside a dialog that is closed, so it is not in the page yet,
      // and a second transcript seeking a clip player that IS on the page (the positive control)
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          transcriptList(),
          {
            type: 'button',
            props: {
              id: 'watch-btn',
              label: 'Watch the call',
              interactions: { click: { modal: 'call-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'call-dialog', title: 'Watch the call' },
            children: [callPlayer],
          },
          {
            ...transcriptList({ target: 'clip-player' }),
            props: { id: 'clip-transcript', 'aria-label': 'Clip transcript' },
          },
          { type: 'audio', props: { id: 'clip-player', src: RECORDING_URL, controls: true } },
        ])
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'clip-player')
      const errors = watchErrors(page)

      // WHEN: the reader clicks a line whose player sits in the closed dialog
      await transcriptItem(page, 'We agreed to ship on Thursday.').click()

      // THEN: nothing breaks and the page stays where it is
      expect(errors).toEqual([])
      await expect(page).toHaveURL(/\/meeting$/)

      // AND (control): a line of the clip transcript does move the clip player
      await page
        .getByRole('list', { name: 'Clip transcript', exact: true })
        .getByRole('listitem')
        .filter({ hasText: 'I will send the minutes tonight.' })
        .click()
      await expectSeekedTo(page, 'clip-player', 1.9)
      expect(errors).toEqual([])

      // AND: the call player, once its dialog opens, is still at the start
      await page.getByRole('button', { name: 'Watch the call' }).click()
      await expect(page.getByRole('dialog').getByTestId('call-player')).toHaveJSProperty(
        'currentTime',
        0
      )
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-009: a seek whose target names no component on its page is refused at startup, naming the target',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a transcript seeking "cal-player", a typo of the player's id
      // WHEN: the app starts
      // THEN: it refuses, naming the seek and the missing target
      await expect(
        startServerWithSchema(meetingApp([callPlayer, transcriptList({ target: 'cal-player' })]))
      ).rejects.toThrow(/seek[\s\S]*'cal-player'/)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SEEK-010: a seek whose target names a component that is not a video or audio is refused at startup, while a target built from the record is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a transcript seeking "notes", which is a textarea, not a player
      // WHEN: the app starts
      // THEN: it refuses, naming the target and what it actually is
      await expect(
        startServerWithSchema(
          meetingApp([
            callPlayer,
            transcriptList({ target: 'notes' }),
            { type: 'textarea', props: { id: 'notes', label: 'Notes', name: 'notes' } },
          ])
        )
      ).rejects.toThrow(/seek[\s\S]*'notes'[\s\S]*textarea/)

      // GIVEN (control): one player per transcript line, its id built from the line's id,
      // and a button in each row seeking its own player — a target no config check can resolve
      await serveRecording(page)
      await startServerWithSchema(
        meetingApp([
          {
            type: 'list',
            props: { id: 'clips', 'aria-label': 'Transcript' },
            dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
            children: [
              { type: 'text', content: '$record.line' },
              {
                type: 'audio',
                props: { id: 'clip-$record.id', src: RECORDING_URL, controls: true },
              },
              {
                type: 'button',
                content: 'Play this line',
                action: { type: 'seek', target: 'clip-$record.id', time: '$record.start' },
              },
            ],
          },
        ]),
        { freshDatabase: true }
      )
      await executeQuery(SEGMENT_ROWS)
      await page.goto('/meeting')
      await probePlayer(page, 'clip-101')

      // WHEN: the reader plays the ship-date line
      await transcriptItem(page, 'We agreed to ship on Thursday.')
        .getByRole('button', { name: 'Play this line' })
        .click()

      // THEN: the app started, and that row's own player lands on its start
      await expectSeekedTo(page, 'clip-101', 1.2)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-PAGES-INTERACTIVE-SEEK-REGRESSION: a reader replays the moments of a recorded call from its transcript',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one meeting page with every seek trigger: a toolbar button, a list
      // item click, a row-template button and a table row click, all on one player;
      // then an audio clip page with a gallery and a player in a closed dialog
      await serveRecording(page)

      await test.step('Setup: start the meeting page with every seek trigger', async () => {
        await startServerWithSchema(
          meetingApp([
            callPlayer,
            {
              type: 'button',
              content: 'Jump to the decision',
              action: { type: 'seek', target: 'call-player', time: 0.8 },
            },
            {
              type: 'button',
              content: 'Cue the minutes',
              action: { type: 'seek', target: 'call-player', time: 1.9, play: false },
            },
            transcriptList(),
            {
              type: 'list',
              props: { id: 'transcript-rows', 'aria-label': 'Transcript rows' },
              dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
              children: [
                { type: 'text', content: '$record.line' },
                {
                  type: 'button',
                  content: 'Play from here',
                  action: { type: 'seek', target: 'call-player', time: '$record.start' },
                },
              ],
            },
            {
              type: 'table',
              dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
              columns: [{ field: 'line', label: 'Line' }],
              onRowClick: { type: 'seek', target: 'call-player', time: '$record.start' },
            },
          ])
        )
        await executeQuery(SEGMENT_ROWS)
        await page.goto('/meeting')
        await probePlayer(page, 'call-player')
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-001: a button seeks and plays', async () => {
        await page.getByRole('button', { name: 'Jump to the decision' }).click()
        await expectSeekedTo(page, 'call-player', 0.8)
        await expect.poll(async () => (await readProbe(page, 'call-player')).played).toBe(true)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-002: play false cues without playing', async () => {
        await page.getByTestId('call-player').evaluate((player: HTMLMediaElement) => player.pause())
        await page.getByRole('button', { name: 'Cue the minutes' }).click()
        await expectSeekedTo(page, 'call-player', 1.9)
        await expect(page.getByTestId('call-player')).toHaveJSProperty('paused', true)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-003: a transcript line plays from its moment', async () => {
        await transcriptItem(page, 'We agreed to ship on Thursday.').click()
        await expectSeekedTo(page, 'call-player', 1.2)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-004: a row button seeks with its own row', async () => {
        await page
          .getByRole('list', { name: 'Transcript rows', exact: true })
          .getByRole('listitem')
          .filter({ hasText: 'Thanks for joining' })
          .getByRole('button', { name: 'Play from here' })
          .click()
        await expectSeekedTo(page, 'call-player', 0.4)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-006: a table row plays from its moment', async () => {
        await page.getByRole('row').filter({ hasText: 'I will send the minutes tonight.' }).click()
        await expectSeekedTo(page, 'call-player', 1.9)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-009: a misspelled target is refused at startup', async () => {
        await expect(
          startServerWithSchema(
            meetingApp([callPlayer, transcriptList({ target: 'cal-player' })]),
            {
              freshDatabase: true,
            }
          )
        ).rejects.toThrow(/seek[\s\S]*'cal-player'/)
      })

      await test.step('Setup: an audio clip with its transcript and chapters, and the call in a closed dialog', async () => {
        await startServerWithSchema(
          meetingApp([
            transcriptList(),
            {
              type: 'button',
              props: {
                id: 'watch-btn',
                label: 'Watch the call',
                interactions: { click: { modal: 'call-dialog' } },
              },
            },
            {
              type: 'dialog',
              props: { id: 'call-dialog', title: 'Watch the call' },
              children: [callPlayer],
            },
            {
              ...transcriptList({ target: 'clip-player' }),
              props: { id: 'clip-transcript', 'aria-label': 'Clip transcript' },
            },
            { type: 'audio', props: { id: 'clip-player', src: RECORDING_URL, controls: true } },
            {
              type: 'gallery',
              dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
              galleryCard: {
                children: [{ type: 'text', element: 'h3', content: '$record.line' }],
                onClick: { type: 'seek', target: 'clip-player', time: '$record.start' },
              },
            },
          ]),
          { freshDatabase: true }
        )
        await executeQuery(SEGMENT_ROWS)
        await page.goto('/meeting')
        await probePlayer(page, 'clip-player')
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-008: a seek whose player is not on the page does nothing', async () => {
        const errors = watchErrors(page)
        await transcriptItem(page, 'We agreed to ship on Thursday.').click()
        await expect(page).toHaveURL(/\/meeting$/)
        expect(errors).toEqual([])
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-005: a seek moves an audio player', async () => {
        await page
          .getByRole('list', { name: 'Clip transcript', exact: true })
          .getByRole('listitem')
          .filter({ hasText: 'We agreed to ship on Thursday.' })
          .click()
        await expectSeekedTo(page, 'clip-player', 1.2)
        await expect.poll(async () => (await readProbe(page, 'clip-player')).played).toBe(true)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-007: a gallery card plays from its moment', async () => {
        await page
          .locator('[data-component="gallery"] [data-role="gallery-card"]')
          .filter({ hasText: 'I will send the minutes tonight.' })
          .click()
        await expectSeekedTo(page, 'clip-player', 1.9)
        await expect(page).toHaveURL(/\/meeting$/)
      })

      await test.step('APP-PAGES-INTERACTIVE-SEEK-010: a target that is not a player is refused, one built from the record is accepted', async () => {
        await expect(
          startServerWithSchema(
            meetingApp([
              callPlayer,
              transcriptList({ target: 'notes' }),
              { type: 'textarea', props: { id: 'notes', label: 'Notes', name: 'notes' } },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/seek[\s\S]*'notes'[\s\S]*textarea/)
        await startServerWithSchema(
          meetingApp([
            {
              type: 'list',
              props: { id: 'clips', 'aria-label': 'Transcript' },
              dataSource: { table: 'segments', sort: [{ field: 'start', direction: 'asc' }] },
              children: [
                { type: 'text', content: '$record.line' },
                {
                  type: 'audio',
                  props: { id: 'clip-$record.id', src: RECORDING_URL, controls: true },
                },
                {
                  type: 'button',
                  content: 'Play this line',
                  action: { type: 'seek', target: 'clip-$record.id', time: '$record.start' },
                },
              ],
            },
          ]),
          { freshDatabase: true }
        )
        await executeQuery(SEGMENT_ROWS)
        await page.goto('/meeting')
        await probePlayer(page, 'clip-101')
        await transcriptItem(page, 'We agreed to ship on Thursday.')
          .getByRole('button', { name: 'Play this line' })
          .click()
        await expectSeekedTo(page, 'clip-101', 1.2)
      })
    }
  )
})
