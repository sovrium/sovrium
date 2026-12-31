/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BURST_LONGEST_MS,
  BURST_QUIET_MS,
  announcementsOfBurst,
  makeAnnouncementBursts,
  registerOpenBursts,
  settleOpenBursts,
  type BurstTiming,
} from './announcement-bursts'
import type { RecordWriteAnnouncement } from '@/application/ports/services/record-change-feed'

const job = (id: number, table = 'jobs'): RecordWriteAnnouncement => ({
  appId: 'workshop',
  changes: [
    { tableName: table, event: 'insert', recordId: String(id), record: { id, title: `Job ${id}` } },
  ],
  burst: true,
})

/** A clock and a timer a test moves by hand. */
const handTiming = () => {
  const state = { now: 0, timers: [] as { at: number; fire: () => void; live: boolean }[] }
  const timing: BurstTiming = {
    now: () => state.now,
    schedule: (fire, ms) => {
      const timer = { at: state.now + ms, fire, live: true }
      state.timers.push(timer)
      return () => {
        timer.live = false
      }
    },
  }
  const advance = (ms: number) => {
    state.now += ms
    state.timers
      .filter((timer) => timer.live && timer.at <= state.now)
      .forEach((timer) => {
        timer.live = false
        timer.fire()
      })
  }
  return { timing, advance }
}

describe('announcementsOfBurst', () => {
  test('a burst of one write is published exactly as that write', () => {
    const [alone] = announcementsOfBurst([job(1)])
    expect(alone).toEqual({ appId: 'workshop', changes: job(1).changes })
    expect(alone).not.toHaveProperty('burst')
  })

  test('a table changed several times is one resync judged on every row, the last included', () => {
    const published = announcementsOfBurst([job(1), job(2), job(3), job(4, 'notes')])
    expect(published).toHaveLength(2)
    expect(published[0]?.changes.map((change) => change.recordId)).toEqual(['4'])
    expect(published[0]?.asResync).toBeUndefined()
    expect(published[1]?.asResync).toBe(true)
    expect(published[1]?.changes.map((change) => change.recordId)).toEqual(['1', '2', '3'])
  })

  test('the writer’s echo rides on what the burst publishes', () => {
    const echo = { mutationId: 'm-1', sessionId: 's-1' }
    const published = announcementsOfBurst([
      { ...job(1), echo },
      { ...job(2), echo },
    ])
    expect(published.map((announcement) => announcement.echo)).toEqual([echo])
  })
})

describe('makeAnnouncementBursts', () => {
  test('thirty writes close together are published once, after a quiet quarter second', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    Array.from({ length: 30 }, (_, index) => index + 1).forEach((id) => {
      bursts.add(job(id))
      advance(20)
    })
    expect(published).toHaveLength(0)
    advance(BURST_QUIET_MS)
    expect(published).toHaveLength(1)
    expect(published[0]?.asResync).toBe(true)
    expect(published[0]?.changes).toHaveLength(30)
  })

  test('a steady stream is still published every second, and nothing is lost', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    Array.from({ length: 60 }, (_, index) => index + 1).forEach((id) => {
      bursts.add(job(id))
      advance(50)
    })
    advance(BURST_QUIET_MS)
    expect(published.length).toBeGreaterThanOrEqual(Math.floor((60 * 50) / BURST_LONGEST_MS))
    expect(published.length).toBeLessThanOrEqual(Math.ceil((60 * 50) / BURST_LONGEST_MS) + 1)
    expect(published.flatMap((announcement) => announcement.changes)).toHaveLength(60)
  })

  test('writes of different echoes are kept apart; a held burst is published when the server stops', () => {
    const { timing } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add({ ...job(1), echo: { mutationId: 'a', sessionId: 's' } })
    bursts.add({ ...job(2, 'notes'), echo: { mutationId: 'b', sessionId: 's' } })
    expect(published).toHaveLength(0)
    bursts.close()
    expect(published.map((announcement) => announcement.echo?.mutationId)).toEqual(['a', 'b'])
  })

  test('a write told at once follows every held burst that changed its table, in order', () => {
    const { timing } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add(job(1))
    bursts.add(job(9, 'notes'))
    // A person edits job 1 while the automation's older values of it are held.
    const edit: RecordWriteAnnouncement = {
      appId: 'workshop',
      changes: [{ tableName: 'jobs', event: 'update', recordId: '1', record: { id: 1 } }],
    }
    bursts.publishNow(edit)
    expect(published.flatMap((announcement) => announcement.changes)).toEqual([
      ...job(1).changes,
      ...job(9, 'notes').changes,
      ...edit.changes,
    ])
    expect(published.at(-1)).toBe(edit)
  })

  test('a person’s write is told at once, untouched, when nothing is held', () => {
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts(
      (announcement) => published.push(announcement),
      handTiming().timing
    )
    const { burst: _burst, ...edit } = job(1)
    bursts.publishNow(edit)
    expect(published).toEqual([edit])
    expect(published[0]).toBe(edit)
  })

  test('a held burst of another echo that changed the table is published before a new one opens', () => {
    const { timing } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add({ ...job(1), echo: { mutationId: 'a', sessionId: 's' } })
    bursts.add({ ...job(1), echo: { mutationId: 'b', sessionId: 's' } })
    expect(published.map((announcement) => announcement.echo?.mutationId)).toEqual(['a'])
  })

  test('once closed, nothing is held and no timer is left to fire', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add(job(1))
    bursts.close()
    expect(published).toHaveLength(1)
    bursts.add(job(2))
    expect(published).toHaveLength(2)
    advance(BURST_LONGEST_MS)
    expect(published).toHaveLength(2)
  })

  test('a write no change may carry is told at once', () => {
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts(
      (announcement) => published.push(announcement),
      handTiming().timing
    )
    bursts.add({ ...job(1), asResync: true })
    expect(published).toHaveLength(1)
  })
})

describe('a notice published outside the bursts', () => {
  test('is preceded by the held burst that changed one of its tables', () => {
    const { timing } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add(job(1))
    bursts.add(job(2, 'notes'))
    bursts.settleBefore({ appId: 'workshop', tableNames: ['notes'] })
    expect(
      published.flatMap((announcement) => announcement.changes.map((c) => c.recordId))
    ).toEqual(['1', '2'])
  })

  test('leaves a held burst of other tables held', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add(job(1))
    bursts.settleBefore({ appId: 'workshop', tableNames: ['invoices'] })
    expect(published).toEqual([])
    advance(BURST_QUIET_MS)
    expect(published).toHaveLength(1)
  })

  test('leaves another app’s burst held, on a table of the same name', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add({ ...job(1), appId: 'bakery' })
    bursts.settleBefore({ appId: 'workshop', tableNames: ['jobs'] })
    bursts.publishNow({ ...job(2), burst: undefined })
    expect(published.map((announcement) => announcement.appId)).toEqual(['workshop'])
    advance(BURST_QUIET_MS)
    expect(published.map((announcement) => announcement.appId)).toEqual(['workshop', 'bakery'])
  })

  test('an erasure drops the held changes of its tables and never publishes them', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add(job(1, 'clients'))
    bursts.add(job(2))
    bursts.settleBefore({ appId: 'workshop', tableNames: ['clients'], erased: true })
    advance(BURST_LONGEST_MS)
    const recordIds = published.flatMap((announcement) =>
      announcement.changes.map((c) => c.recordId)
    )
    expect(recordIds).toEqual(['2'])
    expect(JSON.stringify(published)).not.toContain('clients')
  })

  test('an erasure leaves the held changes of another app alone', () => {
    const { timing, advance } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    bursts.add({ ...job(7, 'clients'), appId: 'other-app' })
    bursts.settleBefore({ appId: 'workshop', tableNames: ['clients'], erased: true })
    advance(BURST_LONGEST_MS)
    expect(
      published.flatMap((announcement) => announcement.changes.map((c) => c.recordId))
    ).toEqual(['7'])
  })

  test('reaches the bursts of a running server, and no longer once it stopped', () => {
    const { timing } = handTiming()
    const published: RecordWriteAnnouncement[] = []
    const bursts = makeAnnouncementBursts((announcement) => published.push(announcement), timing)
    const unregister = registerOpenBursts(bursts)
    bursts.add(job(1))
    settleOpenBursts({ appId: 'workshop', tableNames: ['jobs'] })
    expect(published).toHaveLength(1)
    unregister()
    bursts.add(job(2))
    settleOpenBursts({ appId: 'workshop', tableNames: ['jobs'] })
    expect(published).toHaveLength(1)
  })
})
