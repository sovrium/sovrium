/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appPagesOf,
  credentialFor,
  datasetApplies,
  forbiddenInherited,
  mergeBehaviourEnv,
  parseBehaviourEnv,
  parseSeedUsers,
  PARITY_DIR,
  profileOf,
  readHostFacts,
  resolveEnvValues,
  resolveHostNames,
  unmetRequirement,
  withScenarioOverrides,
  type HostFacts,
} from './host-profile'

const facts = (over: Partial<HostFacts>): HostFacts => ({
  host: 'crm',
  kind: 'template',
  dir: 'src/templates/crm',
  hasSeed: true,
  hasAuth: true,
  seedUsers: [],
  appScenarios: 'docs/user-stories/template-apps/crm/behaviour/scenarios.json',
  consoleScenarios: 'docs/user-stories/as-business-admin/admin/console/behaviour/scenarios.json',
  ...over,
})

describe('parseSeedUsers', () => {
  test('reads email and role, skipping rows without both', () => {
    expect(
      parseSeedUsers({
        users: [
          { email: 'a@x.example', name: 'A', role: 'admin' },
          { email: 'b@x.example', role: 'member' },
          { email: 'c@x.example' },
          'nonsense',
        ],
      })
    ).toEqual([
      { email: 'a@x.example', role: 'admin' },
      { email: 'b@x.example', role: 'member' },
    ])
    expect(parseSeedUsers(null)).toEqual([])
    expect(parseSeedUsers({ users: 'x' })).toEqual([])
  })
})

describe('profileOf', () => {
  test('an auth template mounts the console; crm and the kitchen-sink get the full walk', () => {
    expect(profileOf(facts({})).console).toBe('full')
    expect(profileOf(facts({ host: 'blog' })).console).toBe('host')
    expect(profileOf(facts({ host: 'kitchen-sink', kind: 'synthetic' })).console).toBe('full')
    expect(profileOf(facts({ host: 'parity', kind: 'synthetic' })).console).toBe('full')
  })

  test('no auth: no console, and the console scenario file is not applied', () => {
    const profile = profileOf(facts({ host: 'hello-world', hasAuth: false, hasSeed: false }))
    expect(profile.console).toBe('none')
    expect(profile.scenarioFiles.map((f) => f.kind)).toEqual(['app'])
    expect(datasetApplies(profile, 'empty')).toBeUndefined()
    expect(datasetApplies(profile, 'seeded')).toBe('no seed/')
  })

  test('roles map to their first seeded user; the opsviewer is the console viewer', () => {
    const profile = profileOf(
      facts({
        seedUsers: [
          { email: 'ines@x.example', role: 'admin' },
          { email: 'tom@x.example', role: 'member' },
          { email: 'zoe@x.example', role: 'member' },
          { email: 'opsviewer@x.example', role: 'member' },
        ],
      })
    )
    expect(profile.roles).toEqual({ admin: 'ines@x.example', member: 'tom@x.example' })
    expect(profile.viewerEmail).toBe('opsviewer@x.example')
    expect(profile.configFile).toBe('src/templates/crm/app.yaml')
  })
})

describe('appPagesOf', () => {
  test('walks the static pages and reports the parameterised ones', () => {
    expect(
      appPagesOf({
        pages: [{ path: '/' }, { path: '/blog/:slug' }, { path: '/about' }, { path: '/' }, {}],
      })
    ).toEqual({
      items: [
        { slug: 'home', path: '/' },
        { slug: 'about', path: '/about' },
      ],
      dynamic: ['/blog/:slug'],
    })
    expect(appPagesOf(undefined)).toEqual({ items: [], dynamic: [] })
  })
})

describe('credentialFor', () => {
  const boot = { admin: { email: 'admin@airtable.local', password: 'Cap' }, seedPassword: 'Seed' }
  const profile = profileOf(
    facts({
      seedUsers: [
        { email: 'ines@x.example', role: 'admin' },
        { email: 'tom@x.example', role: 'member' },
        { email: 'otto@x.example', role: 'admin-viewer' },
        { email: 'opsviewer@x.example', role: 'member' },
        { email: 'new@x.example', role: 'editor', invited: true },
      ],
    })
  )

  test('admin is the bootstrap admin on empty, the seed admin on seeded', () => {
    expect(credentialFor('admin', profile, 'empty', boot)).toEqual({ kind: 'user', ...boot.admin })
    expect(credentialFor('admin', profile, 'seeded', boot)).toEqual({
      kind: 'user',
      email: 'ines@x.example',
      password: 'Seed',
    })
  })

  test('the viewer prefers the seeded admin-viewer, so no SQL grant is needed', () => {
    expect(profile.viewerEmail).toBe('otto@x.example')
    expect(profile.viewerNeedsGrant).toBe(false)
    expect(credentialFor('viewer', profile, 'seeded', boot)).toMatchObject({
      email: 'otto@x.example',
    })
  })

  test('seeded roles, by bare or role: name; invitations never sign in', () => {
    expect(credentialFor('member', profile, 'seeded', boot)).toMatchObject({
      email: 'tom@x.example',
    })
    expect(credentialFor('role:member', profile, 'seeded', boot)).toMatchObject({
      email: 'tom@x.example',
    })
    expect(credentialFor('editor', profile, 'seeded', boot).kind).toBe('unavailable')
    expect(credentialFor('member', profile, 'empty', boot).kind).toBe('unavailable')
    expect(credentialFor('anonymous', profile, 'empty', boot)).toEqual({ kind: 'anonymous' })
  })

  test('the address fallback marks the viewer for the SQL grant', () => {
    const fallback = profileOf(
      facts({ seedUsers: [{ email: 'opsviewer@x.example', role: 'member' }] })
    )
    expect(fallback.viewerEmail).toBe('opsviewer@x.example')
    expect(fallback.viewerNeedsGrant).toBe(true)
  })
})

describe('behaviour-env.json', () => {
  test('decodes env and never, refusing any other shape', () => {
    expect(parseBehaviourEnv({ env: { SOVRIUM_HOST_ACTIONS: '1' }, never: ['X'] }, 'f')).toEqual({
      env: { SOVRIUM_HOST_ACTIONS: '1' },
      never: ['X'],
    })
    expect(parseBehaviourEnv({}, 'f')).toEqual({ env: {}, never: [] })
    expect(() => parseBehaviourEnv({ env: { A: 1 } }, 'f.json')).toThrow('f.json must be')
    expect(() => parseBehaviourEnv({ secrets: {} }, 'f.json')).toThrow('f.json must be')
  })

  test('names the forbidden variables present in an environment', () => {
    expect(forbiddenInherited(['A', 'B'], { A: '1', C: '2' })).toEqual(['A'])
  })
})

describe('withScenarioOverrides', () => {
  test('replaces the named kind; a console file never lands on a host without auth', () => {
    const profile = profileOf(facts({}))
    const overridden = withScenarioOverrides(profile, [{ kind: 'console', path: '/tmp/c.json' }])
    expect(overridden.scenarioFiles.map((f) => f.path)).toEqual([
      'docs/user-stories/template-apps/crm/behaviour/scenarios.json',
      '/tmp/c.json',
    ])
    const noAuth = profileOf(facts({ hasAuth: false }))
    expect(
      withScenarioOverrides(noAuth, [{ kind: 'console', path: '/tmp/c.json' }]).scenarioFiles
    ).toHaveLength(1)
  })
})

describe('unmetRequirement', () => {
  const profile = profileOf(
    facts({
      seedUsers: [{ email: 'tom@x.example', role: 'member' }],
      seedKeys: { tickets: ['t1'] },
    })
  )

  test('met requirements answer undefined', () => {
    expect(
      unmetRequirement(
        {
          roles: ['member'],
          records: [{ table: 'tickets', key: 't1' }],
          hosts: ['crm'],
        },
        profile,
        'seeded'
      )
    ).toBeUndefined()
    expect(unmetRequirement(undefined, profile, 'empty')).toBeUndefined()
  })

  test('each unmet requirement names itself', () => {
    expect(unmetRequirement({ hosts: ['kitchen-sink'] }, profile, 'seeded')).toBe(
      'runs on kitchen-sink only'
    )
    expect(unmetRequirement({ roles: ['viewer'] }, profile, 'seeded')).toContain(
      'no seeded user holds role viewer'
    )
    expect(unmetRequirement({ roles: ['member'] }, profile, 'empty')).toContain(
      'only on the seeded dataset'
    )
    expect(
      unmetRequirement({ records: [{ table: 'tickets', key: 'zz' }] }, profile, 'seeded')
    ).toBe('no seeded record tickets.zz on crm')
  })
})

describe('generated environment values', () => {
  test('a { generate: true } value becomes a fresh random one; a table row wins over the file', () => {
    const parsed = parseBehaviourEnv({ env: { TOKEN: { generate: true }, A: '1' } }, 'f')
    expect(resolveEnvValues(parsed.env, () => 'r4nd')).toEqual({ TOKEN: 'r4nd', A: '1' })
    expect(() => parseBehaviourEnv({ env: { TOKEN: { generate: false } } }, 'f')).toThrow()
    expect(
      mergeBehaviourEnv(
        { env: { A: '1', B: '1' }, never: ['X'] },
        { env: { B: '2' }, never: ['X', 'Y'] }
      )
    ).toEqual({ env: { A: '1', B: '2' }, never: ['X', 'Y'] })
  })
})

describe('the parity host', () => {
  test('is a synthetic host read from beside the harness, with its own scenario file', () => {
    const read = readHostFacts('parity', true)
    expect(read.kind).toBe('synthetic')
    expect(read.dir).toBe(PARITY_DIR)
    expect(read.hasSeed).toBe(true)
    expect(read.appScenarios).toBe(`${PARITY_DIR}/scenarios.json`)
    // Its own seed carries the console viewer, so no SQL grant and no harness row.
    const profile = profileOf(read)
    expect(profile.viewerNeedsGrant).toBe(false)
    expect(profile.viewerEmail).toBeDefined()
    expect(profile.seededAdmin).toBeDefined()
  })

  test('is captured only when --hosts names it, never under all', async () => {
    expect(await resolveHostNames(['parity'])).toEqual(['parity'])
    expect(await resolveHostNames(['kitchen-sink', 'parity'])).toEqual(['kitchen-sink', 'parity'])
    const all = await resolveHostNames('all')
    expect(all).not.toContain('parity')
    expect(all[0]).toBe('kitchen-sink')
  })
})
