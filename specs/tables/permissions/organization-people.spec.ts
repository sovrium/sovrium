/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { fileTwins, readJson, readText } from '@/specs/helpers/two-organizations'
import { PRINTER } from './_organization-printer'
import {
  answerForm,
  fileAs,
  freeTimes,
  recordsOf,
  stored,
  uploadDocument,
} from './_organization-printer-acts'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for the people named on the records of several organisations
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-PEOPLE
 * Source: docs/user-stories/as-developer/tables/permissions/organization-people.md
 *
 * A record belongs to an organisation, and the person on it may leave, belong to
 * two, be staff, or have her account erased. Who may be named, what she takes
 * with her when she exports her data, and what stays once she is gone.
 */

/** The lists people are chosen from, one of them on an invoice. */
const peopleLists = (invoice: string) =>
  Object.entries({
    'a person field': '/api/users/directory',
    'a question of a form': '/forms/bill',
    'a mention': `${recordsOf('invoices', invoice)}/comments/mentionable`,
  })

/** 013 */
const expectPeopleOfHers = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, ownerB, admin } = scene.people
  const invoices = await fileTwins(scene, 'invoices.number', 'Bill')
  for (const [person, colleague, others, id] of [
    [memberA, ownerA, [memberB, ownerB], invoices.a.id],
    [memberB, ownerB, [memberA, ownerA], invoices.b.id],
  ] as const) {
    for (const [list, path] of peopleLists(id)) {
      const offered = await readText(person.request, path)
      expect(offered, `${list}, for ${person.name}`).toContain(colleague.userId)
      for (const other of others) {
        expect(offered, `${list}, for ${person.name}`).not.toContain(other.userId)
        expect(offered, `${list}, for ${person.name}`).not.toContain(other.name)
      }
    }
  }
  const staff = await readText(admin.request, '/api/users/directory')
  for (const { userId } of [memberA, ownerA, memberB, ownerB]) expect(staff).toContain(userId)
}

/** 014 */
const expectPersonOfAnotherRefused = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB } = scene.people
  const billTo = async (number: string, who: string) => {
    const answer = await memberA.request.post(recordsOf('invoices'), {
      data: { fields: { number, handled_by: who } },
    })
    return { status: answer.status(), body: (await answer.text()).replaceAll(who, '{who}') }
  }
  const nobody = await billTo('F-2026-101', 'no-account-holds-this-id')
  expect(nobody.status, `an account nobody has: ${nobody.body}`).toBe(400)
  expect(await billTo('F-2026-101', memberB.userId), "the other's").toEqual(nobody)
  expect(await scene.rows('invoices', { number: 'F-2026-101' })).toEqual([])

  expect((await billTo('F-2026-102', ownerA.userId)).status, 'a colleague').toBe(201)
  const [filed] = await scene.rows('invoices', { number: 'F-2026-102' })
  expect(filed?.['handled_by']).toBe(ownerA.userId)
  // Nor is she put on an invoice already filed.
  const moved = await memberA.request.patch(recordsOf('invoices', String(filed?.['id'])), {
    data: { fields: { handled_by: memberB.userId } },
  })
  expect(moved.status(), await moved.text()).toBe(400)
  expect((await stored(scene, 'invoices', String(filed?.['id'])))?.['handled_by']).toBe(
    ownerA.userId
  )
}

/** 015 */
const expectExportOfHersNow = async (scene: TenantScene): Promise<void> => {
  const { both, admin } = scene.people
  const { a, b } = scene.organizations
  const keeper = await scene.addPerson('keeper-of-the-third')
  const third = await scene.createOrganization('Slate Studio', [
    [keeper, 'owner'],
    [both, 'member'],
  ])
  for (const [organization, title] of [
    [a, 'Quartzite contract'],
    [b, 'Feldspar contract'],
    [third, 'Slate contract'],
  ] as const) {
    await scene.workIn(both, organization)
    await fileAs(both, 'contracts', { title })
  }
  await scene.workIn(both, b)
  const hers = () => readText(both.request, '/api/account/export')
  const whole = await hers()
  for (const title of ['Quartzite', 'Feldspar', 'Slate']) {
    expect(whole, 'while she belongs to the three').toContain(`${title} contract`)
  }

  // She leaves the first, and the third closes.
  const left = await both.request.post(`/api/organizations/${a.id}/leave`)
  expect(left.ok(), `leaving: ${left.status()} ${await left.text()}`).toBe(true)
  await scene.workIn(keeper, third)
  await scene.underTest.close(keeper, third)
  const after = await hers()
  expect(after, 'the one she still belongs to').toContain('Feldspar contract')
  expect(after, 'the one she left').not.toContain('Quartzite contract')
  expect(after, 'the one that closed').not.toContain('Slate contract')

  // Staff answer for the whole app: their export of her still holds the three.
  const byStaff = await readText(admin.request, `/api/admin/users/${both.userId}/export`)
  for (const title of ['Quartzite', 'Feldspar', 'Slate']) {
    expect(byStaff, 'exported by staff').toContain(`${title} contract`)
  }
}

/** A person has her account erased, and the days she could change her mind are over. */
const eraseAccount = async (
  scene: TenantScene,
  person: ScenePerson,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { auth, pastErasure } = sqlFor(scene.dialect)
  const asked = await person.request.post('/api/account/delete', { data: { confirm: true } })
  expect(asked.status(), await asked.text()).toBe(202)
  await executeQuery(
    `UPDATE ${auth('user')} SET "scheduledErasureAt" = ${pastErasure} WHERE id = '${person.userId}'`
  )
  const purged = await scene.visitor.post('/api/account/purge-due', {
    headers: purgeTriggerHeaders,
  })
  expect(purged.status(), await purged.text()).toBe(200)
  expect(await scene.rows('auth.user', { id: person.userId }), 'her account').toEqual([])
}

const documentAt = (key: string): string =>
  `/api/buckets/documents/files/${encodeURIComponent(key)}`

/** 016 */
const expectRecordsOutliveTheirAuthor = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a } = scene.organizations
  const { ownerA } = scene.people
  const clerk = await scene.addPerson('nadia-clerk')
  await scene.addMember(a, clerk, 'member')
  await scene.workIn(clerk, a)
  const document = await uploadDocument(clerk, 'Two thousand copies, 640 euros')
  const contract = await fileAs(clerk, 'contracts', {
    title: 'Quartzite catalogue',
    handled_by: clerk.userId,
    document,
  })
  const remark = await fileAs(clerk, 'remarks', { body: 'Quartzite pays at thirty days' })
  // The engine wrote her name on both.
  expect(await stored(scene, 'contracts', contract)).toMatchObject({ filed_by: clerk.userId })
  expect(await stored(scene, 'remarks', remark)).toMatchObject({ created_by: clerk.userId })

  await eraseAccount(scene, clerk, executeQuery)

  // The organisation still works with what she filed, and with its document.
  const read = await ownerA.request.get(recordsOf('contracts', contract))
  expect(read.status(), 'the contract she filed').toBe(200)
  expect(await read.text()).toContain('Quartzite catalogue')
  expect(await readText(ownerA.request, documentAt(document))).toContain('640 euros')
  // Nothing on them says who she was.
  const left = await stored(scene, 'contracts', contract)
  expect(left).toMatchObject({ filed_by: null, handled_by: null })
  expect(JSON.stringify(left)).not.toContain(clerk.userId)
  expect(await stored(scene, 'remarks', remark)).toMatchObject({
    body: 'Quartzite pays at thirty days',
    created_by: null,
  })
}

/** 017 */
const expectKeptContractOutlivesItsAuthor = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin } = scene.people
  const owner = await scene.addPerson('ines-slate')
  const studio = await scene.createOrganization('Slate Bindery', [[owner, 'owner']])
  await scene.workIn(owner, studio)
  const document = await uploadDocument(owner, 'Binding, 1,150 euros')
  const contract = await fileAs(owner, 'contracts', {
    title: 'Slate binding',
    signed_on: '2026-11-30',
    document,
  })
  await scene.underTest.close(owner, studio)
  await scene.underTest.erase(studio)
  const kept = async (when: string): Promise<void> => {
    const read = await admin.request.get(recordsOf('contracts', contract))
    expect(read.status(), when).toBe(200)
    expect(await read.text(), when).toContain('Slate binding')
    expect(await readText(admin.request, documentAt(document)), when).toContain('1,150 euros')
  }
  await kept('once its organisation is erased')

  await eraseAccount(scene, owner, executeQuery)
  await kept('once the account of who filed it is erased')
  const left = await stored(scene, 'contracts', contract)
  expect(left).toMatchObject({ filed_by: null })
  expect(JSON.stringify(left)).not.toContain(owner.userId)
}

/** 036 */
const expectOwnFilesExportedWithoutTheirs = async (scene: TenantScene): Promise<void> => {
  const { both, admin } = scene.people
  const { a, b } = scene.organizations
  for (const [organization, word] of [
    [a, 'quartzite'],
    [b, 'feldspar'],
  ] as const) {
    await scene.workIn(both, organization)
    const document = await uploadDocument(both, `${word}, signed`, `${word}-signed.txt`)
    await fileAs(both, 'contracts', { title: `${word} posters`, document })
  }
  // Sent and never attached to anything: hers, wherever she sent it.
  await scene.workIn(both, a)
  await uploadDocument(both, 'An idea for later', 'loose-idea.txt')
  await scene.workIn(both, b)
  const files = async (): Promise<string> => {
    const { files: listed } = await readJson<{ readonly files: unknown }>(
      both.request,
      '/api/account/export'
    )
    return JSON.stringify(listed)
  }
  const every = ['quartzite-signed.txt', 'feldspar-signed.txt', 'loose-idea.txt']
  const before = await files()
  for (const name of every) expect(before, 'while she belongs to both').toContain(name)

  const left = await both.request.post(`/api/organizations/${a.id}/leave`)
  expect(left.ok(), `leaving: ${left.status()} ${await left.text()}`).toBe(true)
  const after = await files()
  expect(after, 'the file of a record where she still works').toContain('feldspar-signed.txt')
  expect(after, 'the file no record names').toContain('loose-idea.txt')
  expect(after, 'the file of a record she left').not.toContain('quartzite-signed.txt')
  const byStaff = await readText(admin.request, `/api/admin/users/${both.userId}/export`)
  for (const name of every) expect(byStaff, 'exported by staff').toContain(name)
}

/** 037 */
const expectImageOfATextStays = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a } = scene.organizations
  const { ownerA } = scene.people
  const clerk = await scene.addPerson('nadia-clerk')
  await scene.addMember(a, clerk, 'member')
  await scene.workIn(clerk, a)
  const drawn = await uploadDocument(clerk, 'The folding plan', 'folding-plan.txt')
  const loose = await uploadDocument(clerk, 'A plan nobody kept', 'loose-plan.txt')
  // The colleague's own contract: only the image in its text is the clerk's.
  const contract = await fileAs(ownerA, 'contracts', {
    title: 'Quartzite leaflet',
    terms: `<p>Folded in three</p><img src="${documentAt(drawn)}" alt="Folding plan">`,
  })
  expect(await readText(ownerA.request, documentAt(drawn))).toContain('folding plan')

  await eraseAccount(scene, clerk, executeQuery)

  const terms = String((await stored(scene, 'contracts', contract))?.['terms'])
  expect(terms, 'the text still shows it').toContain(encodeURIComponent(drawn))
  const image = await ownerA.request.get(documentAt(drawn))
  expect(image.status(), 'the image of the text').toBe(200)
  expect(await image.text()).toContain('folding plan')
  expect(
    (await ownerA.request.get(documentAt(loose))).status(),
    'what no record shows goes with her'
  ).toBe(404)
}

/** 038 */
const expectNameHeldIsKept = async (scene: TenantScene): Promise<void> => {
  const { a } = scene.organizations
  const { ownerA } = scene.people
  const { request } = ownerA
  const path = recordsOf('contracts')
  const nadia = await scene.addPerson('nadia-clerk')
  await scene.addMember(a, nadia, 'member')
  await scene.workIn(nadia, a)
  const handled = { handled_by: nadia.userId }
  const contract = await fileAs(ownerA, 'contracts', { title: 'Quartzite posters', ...handled })
  const other = await fileAs(ownerA, 'contracts', { title: 'Quartzite flyers' })
  const left = await nadia.request.post(`/api/organizations/${a.id}/leave`)
  expect(left.ok(), `leaving: ${left.status()} ${await left.text()}`).toBe(true)

  // Sent back with another change, by each road that changes a record she is named on.
  const roads = {
    'a change': (fields: object) => request.patch(`${path}/${contract}`, { data: { fields } }),
    'a batch': (fields: object) =>
      request.patch(`${path}/batch`, { data: { records: [{ id: contract, fields }] } }),
    'an upsert': (fields: object) =>
      request.post(`${path}/upsert`, {
        data: {
          records: [{ fields: { title: 'Quartzite posters', ...fields } }],
          fieldsToMergeOn: ['title'],
        },
      }),
  }
  for (const [road, send] of Object.entries(roads)) {
    const terms = `<p>Agreed by ${road}</p>`
    const sent = await send({ terms, ...handled })
    expect(sent.status(), `${road}: ${await sent.text()}`).toBe(200)
    expect(await stored(scene, 'contracts', contract), road).toMatchObject({ terms, ...handled })
  }

  // A record that does not name her takes her no more, nor does a new one.
  const moved = await request.patch(`${path}/${other}`, { data: { fields: handled } })
  expect(moved.status(), `put on another: ${await moved.text()}`).toBe(400)
  const filed = await request.post(path, {
    data: { fields: { title: 'Quartzite banners', ...handled } },
  })
  expect(filed.status(), `put on a new one: ${await filed.text()}`).toBe(400)
  expect((await stored(scene, 'contracts', other))?.['handled_by']).toBeNull()

  // A copy is a new record: it holds the rest, and not her.
  const copied = await request.post(`${path}/${contract}/duplicate`)
  expect(copied.status(), await copied.text()).toBe(201)
  const copies = (await scene.rows('contracts', { title: 'Quartzite posters' })).filter(
    (row) => String(row['id']) !== contract
  )
  expect(copies.map((row) => row['handled_by'])).toEqual([null])
}

/** 039 */
const expectStaffNamedByStaffAlone = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, admin } = scene.people
  const send = async (who: string) => {
    const answer = await memberA.request.post(recordsOf('contracts'), {
      data: { fields: { title: 'Quartzite signs', handled_by: who } },
    })
    return { status: answer.status(), body: (await answer.text()).replaceAll(who, '{who}') }
  }
  const nobody = await send('no-account-holds-this-id')
  expect(nobody.status, `an account nobody has: ${nobody.body}`).toBe(400)
  expect(await send(admin.userId), 'staff, named by a customer').toEqual(nobody)
  expect(await scene.rows('contracts', { title: 'Quartzite signs' })).toEqual([])

  // Put there for her by the shop, the name is hers to read and to keep.
  const contract = String(
    await scene.seedRecord(
      'contracts',
      { title: 'Quartzite signs', filed_by: ownerA.userId, handled_by: admin.userId },
      scene.organizations.a
    )
  )
  expect(await readText(memberA.request, recordsOf('contracts', contract))).toContain(admin.userId)
  const changed = await memberA.request.patch(recordsOf('contracts', contract), {
    data: { fields: { title: 'Quartzite signs, lit', handled_by: admin.userId } },
  })
  expect(changed.status(), await changed.text()).toBe(200)
  expect(await stored(scene, 'contracts', contract)).toMatchObject({
    title: 'Quartzite signs, lit',
    handled_by: admin.userId,
  })
}

/** 040 */
const expectBookingOutlivesItsMaker = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a } = scene.organizations
  const { ownerA } = scene.people
  const clerk = await scene.addPerson('nadia-clerk')
  await scene.addMember(a, clerk, 'member')
  await scene.workIn(clerk, a)
  const [first = '', ...others] = await freeTimes(clerk)
  const booked = await answerForm(clerk, 'workshop-visit', {
    email: 'visits@orchard.example',
    slot: { start: first },
  })
  const answer = await booked.text()
  expect(booked.status(), answer).toBe(201)
  const { manageUrl = '' } = JSON.parse(answer) as { readonly manageUrl?: string }
  expect((await clerk.request.get(manageUrl)).status(), 'her private link').toBe(200)

  await eraseAccount(scene, clerk, executeQuery)

  const visits = await scene.rows('visits', { email: 'visits@orchard.example' })
  expect(visits, 'the visit of the organisation').toHaveLength(1)
  expect(visits[0]).toMatchObject({ status: 'confirmed' })
  expect(await freeTimes(ownerA), 'the time is still taken').toEqual(others)
  expect((await ownerA.request.get(manageUrl)).status(), 'her link, afterwards').toBe(404)
}

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-PEOPLE: People and their accounts', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-DOOR-013: a person is offered the people of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two people in each organisation, and staff
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'admin'],
      })
      // WHEN: each opens the lists people are chosen from
      // THEN: she is offered her colleague and nobody of the other, and staff everybody
      await expectPeopleOfHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-014: a person of another organisation is refused in a person field, as an account nobody has',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice names who handles it
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB'],
      })
      // WHEN: a member names a person of the other organisation, then a colleague
      // THEN: the first is refused as an unknown account and nothing is filed, and the second is kept
      await expectPersonOfAnotherRefused(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-015: a person exports the records she wrote in the organisations she belongs to now',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of three organisations, with a job of hers in each
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both', 'admin'],
      })
      // WHEN: she leaves one, and another closes
      // THEN: her export holds the job of the third alone, and that of staff all of them
      await expectExportOfHersNow(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-016: the records of an organisation outlive the account of who filed them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a contract with its document and a remark, filed by a person of the organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: her account is erased
      // THEN: both stay with the document, and nothing on them says who she was
      await expectRecordsOutliveTheirAuthor(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-017: a contract the law keeps outlives the account of who filed it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the contract of an erased organisation, kept for staff
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: the account of the owner who filed it is erased
      // THEN: staff still read the contract and its document, and it no longer names her
      await expectKeptContractOutlivesItsAuthor(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-036: the files she exports are hers, or those of where she works',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: files she sent in two organisations, one of them attached to nothing
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both', 'admin'],
      })
      // WHEN: she leaves the first and exports her data
      // THEN: the file of a record she left is not in it, and the two others are
      await expectOwnFilesExportedWithoutTheirs(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-037: an image in the text of a record outlives the account of who sent it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a contract whose text shows an image a colleague sent
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: the account of that colleague is erased
      // THEN: the image still opens, and what she sent that no record shows is gone
      await expectImageOfATextStays(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-038: a person who left stays where she is named, and is named nowhere else',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a contract naming a person who has left the organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: the contract is changed by each road, then copied
      // THEN: it still names her, and neither another contract nor the copy does
      await expectNameHeldIsKept(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-039: a customer reads the staff named on her record, and names none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a customer and the staff of the shop
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'admin'],
      })
      // WHEN: she names one of them on a contract
      // THEN: she is refused as for an account nobody has, and keeps the one already named
      await expectStaffNamedByStaffAlone(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-040: a visit a person booked stays in her organisation when her account is erased, its time still taken',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a visit a person of the organisation booked
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: her account is erased
      // THEN: the visit and its time stay with the organisation, and her private link is gone
      await expectBookingOutlivesItsMaker(scene, executeQuery)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

test(
  'APP-TABLES-ORGANIZATION-PEOPLE-REGRESSION: people named, moved and erased leave the records of each customer whole',
  { tag: ['@regression', '@domain:tables'] },
  async ({ startTenantApp, executeQuery }) => {
    test.setTimeout(300_000)

    const shop = await test.step('Setup: the shop, its two customers and staff', () =>
      startTenantApp(PRINTER, {
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'both', 'admin'],
      }))

    await test.step('APP-TABLES-ORGANIZATION-DOOR-013: the people she is offered', async () => {
      await expectPeopleOfHers(shop)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-014: a person of the other, in a person field', async () => {
      await expectPersonOfAnotherRefused(shop)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-039: staff named on a record', async () => {
      await expectStaffNamedByStaffAlone(shop)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-017: a contract the law keeps', async () => {
      await expectKeptContractOutlivesItsAuthor(shop, executeQuery)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-015: what she exports', async () => {
      await expectExportOfHersNow(shop)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-036: the files she exports', async () => {
      // She left the first in the step before.
      await shop.addMember(shop.organizations.a, shop.people.both, 'member')
      await expectOwnFilesExportedWithoutTheirs(shop)
    })

    // One clerk after the other under one address: each step but the last erases its own.
    await test.step('APP-TABLES-ORGANIZATION-DOOR-016: records whose author is gone', async () => {
      await expectRecordsOutliveTheirAuthor(shop, executeQuery)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-037: an image in a text', async () => {
      await expectImageOfATextStays(shop, executeQuery)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-040: a visit whose maker is gone', async () => {
      await expectBookingOutlivesItsMaker(shop, executeQuery)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-038: a person who left', async () => {
      await expectNameHeldIsKept(shop)
    })
  }
)
