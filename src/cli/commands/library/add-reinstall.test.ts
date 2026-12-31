/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asOf,
  changedParams,
  editedMessage,
  installedVersionOf,
  paramsHeader,
  placementOf,
  recordedParamsOf,
  reinstallOf,
  updateSets,
  writeLine,
} from './add-reinstall'
import { renderYamlFragment } from './wire'
import type { InstallParams } from './add-reinstall'
import type { LibraryEntry } from '@/library/manifest/define'

const entry = {
  params: [
    { name: 'successPath', description: 'Where to land.', type: 'string', default: '/sign-in' },
    { name: 'iconName', description: 'The app mark.', type: 'string', default: 'box' },
    { name: 'columns', description: 'How many columns.', type: 'number', default: 2 },
  ],
} as unknown as LibraryEntry

const PROVENANCE = 'sovrium-library: block/x@1.2.3'

const render = (params: InstallParams, recordParams: boolean): string => {
  const recorded = recordParams ? paramsHeader(params) : undefined
  return renderYamlFragment([PROVENANCE, ...(recorded === undefined ? [] : [recorded])], {
    name: 'x',
    props: { navigate: params['successPath'], icon: params['iconName'] },
  })
}

const DEFAULTS = { successPath: '/sign-in', iconName: 'box', columns: 2 }

const judge = (onDisk: string | undefined, params: InstallParams) =>
  reinstallOf({ entry, onDisk, content: render(params, true), params, defaults: DEFAULTS, render })

describe('paramsHeader / recordedParamsOf', () => {
  test('records every parameter with a value, sorted and URL-encoded', () => {
    expect(paramsHeader({ successPath: '/connexion', iconName: 'key', unset: undefined })).toBe(
      'sovrium-library-params: iconName=key&successPath=%2Fconnexion'
    )
  })

  test('writes no line for an entry with no parameter value', () => {
    expect(paramsHeader({})).toBeUndefined()
    expect(paramsHeader({ unset: undefined })).toBeUndefined()
  })

  test('round-trips through the second line of a YAML or TypeScript fragment', () => {
    const params = { successPath: '/a b&c=d', iconName: 'clé' }
    const text = render(params, true)
    expect(text.split('\n')[1]).toStartWith('# sovrium-library-params: ')
    expect(Object.fromEntries(recordedParamsOf(text) ?? [])).toEqual(params)
    expect(
      Object.fromEntries(recordedParamsOf(`// ${PROVENANCE}\n// ${paramsHeader(params)}\n`) ?? [])
    ).toEqual(params)
  })

  test('a fragment with no parameter line records nothing', () => {
    expect(recordedParamsOf(render(DEFAULTS, false))).toBeUndefined()
  })
})

describe('reinstallOf', () => {
  test('a missing fragment is new, and the same bytes are already installed', () => {
    expect(judge(undefined, DEFAULTS).kind).toBe('new')
    expect(judge(render(DEFAULTS, true), DEFAULTS).kind).toBe('same')
  })

  test('an unedited fragment re-added with new parameters is rewritten, naming each change', () => {
    const verdict = judge(render(DEFAULTS, true), { ...DEFAULTS, successPath: '/' })
    expect(verdict).toEqual({ kind: 'update', changes: ['successPath /sign-in → /'] })
  })

  test('a recorded number is read back as a number', () => {
    const before = { ...DEFAULTS, columns: 3 }
    expect(judge(render(before, true), DEFAULTS)).toEqual({
      kind: 'update',
      changes: ['columns 3 → 2'],
    })
  })

  test('an edited fragment is refused against the parameters it records', () => {
    const edited = render(DEFAULTS, true).replace('box', 'star')
    expect(judge(edited, { ...DEFAULTS, successPath: '/' })).toEqual({
      kind: 'edited',
      against: 'recorded',
    })
  })

  test('a parameter line naming an unknown parameter or a bad number reads as an edit', () => {
    const unknown = render(DEFAULTS, true).replace('iconName=', 'other=')
    expect(judge(unknown, DEFAULTS).kind).toBe('edited')
    const notANumber = render(DEFAULTS, true).replace('columns=2', 'columns=two')
    expect(judge(notANumber, DEFAULTS).kind).toBe('edited')
  })

  test('a fragment written before the parameter line counts as unedited only at the defaults', () => {
    const legacy = render(DEFAULTS, false)
    expect(judge(legacy, { ...DEFAULTS, iconName: 'key' })).toEqual({
      kind: 'update',
      changes: ['iconName box → key'],
    })
    const otherParams = render({ ...DEFAULTS, iconName: 'key' }, false)
    expect(judge(otherParams, DEFAULTS)).toEqual({ kind: 'edited', against: 'default' })
  })

  test('with a required parameter there are no defaults, so a legacy fragment is an edit', () => {
    const verdict = reinstallOf({
      entry,
      onDisk: render(DEFAULTS, false),
      content: render(DEFAULTS, true),
      params: DEFAULTS,
      defaults: undefined,
      render,
    })
    expect(verdict).toEqual({ kind: 'edited', against: 'default' })
  })
})

/** The same bytes, as an older engine would have stamped them. */
const olderEngine = (text: string): string => text.replace('@1.2.3', '@0.30.0')

/** An entry without parameters: its fragment never has a parameter line. */
const plain = (): string => renderYamlFragment([PROVENANCE], { name: 'x' })

describe('reinstallOf across engine versions', () => {
  test('a fragment an older engine wrote at the defaults is unedited, not an edit', () => {
    expect(judge(olderEngine(render(DEFAULTS, false)), { ...DEFAULTS, iconName: 'key' })).toEqual({
      kind: 'update',
      changes: ['iconName box → key'],
    })
    expect(judge(olderEngine(render(DEFAULTS, false)), DEFAULTS)).toEqual({
      kind: 'update',
      changes: [],
    })
  })

  test('a recorded fragment from an older engine is rewritten for new parameters only', () => {
    const older = olderEngine(render(DEFAULTS, true))
    expect(judge(older, DEFAULTS)).toEqual({ kind: 'same' })
    expect(judge(older, { ...DEFAULTS, successPath: '/' })).toEqual({
      kind: 'update',
      changes: ['successPath /sign-in → /'],
    })
  })

  test('an older fragment that was edited, or names another entry, is still an edit', () => {
    const edited = olderEngine(render(DEFAULTS, true)).replace('box', 'star')
    expect(judge(edited, DEFAULTS)).toEqual({ kind: 'edited', against: 'recorded' })
    const other = olderEngine(render(DEFAULTS, true)).replace('block/x@', 'block/y@')
    expect(judge(other, DEFAULTS)).toEqual({ kind: 'edited', against: 'recorded' })
  })

  test('an entry without parameters written by an older engine is already installed', () => {
    const bare = { params: [] } as unknown as LibraryEntry
    expect(
      reinstallOf({
        entry: bare,
        onDisk: olderEngine(plain()),
        content: plain(),
        params: {},
        defaults: {},
        render: plain,
      })
    ).toEqual({ kind: 'same' })
  })
})

/** What Prettier does to a written fragment: quotes its scalars, values unchanged. */
const prettierQuoted = (text: string): string =>
  text.replace('navigate: /sign-in', "navigate: '/sign-in'").replace('icon: box', 'icon: "box"')

describe('reinstallOf after a formatter ran over the fragment', () => {
  test('a fragment only a formatter touched is already installed', () => {
    const formatted = prettierQuoted(render(DEFAULTS, true))
    expect(formatted).not.toBe(render(DEFAULTS, true))
    expect(judge(formatted, DEFAULTS)).toEqual({ kind: 'same' })
  })

  test('a formatted fragment re-added with new parameters is rewritten, not refused', () => {
    expect(
      judge(prettierQuoted(render(DEFAULTS, true)), { ...DEFAULTS, successPath: '/' })
    ).toEqual({ kind: 'update', changes: ['successPath /sign-in → /'] })
  })

  test('a changed value or an added comment is still an edit', () => {
    const changed = prettierQuoted(render(DEFAULTS, true)).replace('"box"', '"star"')
    expect(judge(changed, DEFAULTS)).toEqual({ kind: 'edited', against: 'recorded' })
    const commented = `${prettierQuoted(render(DEFAULTS, true))}# mine\n`
    expect(judge(commented, DEFAULTS)).toEqual({ kind: 'edited', against: 'recorded' })
  })

  test('--update leaves a fragment only a formatter touched alone', () => {
    const content = render(DEFAULTS, true)
    expect(placementOf({ kind: 'same' }, prettierQuoted(content), content, '1.2.3')).toEqual({
      present: true,
    })
  })
})

describe('reporting', () => {
  test('changedParams lists only what differs, an unset value said so', () => {
    expect(changedParams({ a: '1', b: 'x' }, { a: '1', b: 'y', c: undefined })).toEqual(['b x → y'])
    expect(changedParams({ a: undefined }, { a: '2' })).toEqual(['a (unset) → 2'])
  })

  test('the refusal names the file and the comparison that failed', () => {
    const message = editedMessage('library/block/x.yaml', 'block/x', 'recorded')
    expect(message).toContain('library/block/x.yaml was edited after it was installed')
    expect(message).toContain('with the parameters it records')
    expect(editedMessage('library/block/x.yaml', 'block/x', 'default')).toContain(
      'writes with its default parameters'
    )
    expect(editedMessage('library/block/x.yaml', 'block/x', 'none')).toContain(
      'differs from what block/x writes.'
    )
  })

  test('a rewrite, a requirement and a dry run each read their own line', () => {
    const base = { id: 'block/x', relativePath: 'library/block/x.yaml' }
    expect(writeLine({ ...base, updated: ['successPath /sign-in → /'] })).toBe(
      'Updated library/block/x.yaml — block/x: successPath /sign-in → /'
    )
    expect(
      writeLine({ ...base, requiredBy: 'block/y', paramsNote: 'iconName=key (from --set)' })
    ).toBe(
      'Wrote library/block/x.yaml — block/x, required by block/y, with iconName=key (from --set)'
    )
    expect(writeLine({ ...base, requiredBy: 'block/y' }, true)).toBe(
      'Would write library/block/x.yaml'
    )
    expect(writeLine({ ...base, updated: [] }, true)).toBe(
      'Would update library/block/x.yaml — block/x: its parameters are now recorded'
    )
  })
})

describe('--update', () => {
  const onDisk = render(DEFAULTS, true)

  test('installedVersionOf reads the version on the provenance line', () => {
    expect(installedVersionOf(onDisk)).toBe('1.2.3')
    expect(installedVersionOf('name: x\n')).toBeUndefined()
  })

  test('updateSets puts the recorded parameters first, each --set overriding its own', () => {
    const recorded =
      '# sovrium-library: block/x@1.0.0\n# sovrium-library-params: iconName=key&successPath=%2F\nname: x\n'
    expect(updateSets(entry, recorded, [])).toEqual(['iconName=key', 'successPath=/'])
    expect(updateSets(entry, recorded, ['successPath=/merci'])).toEqual([
      'iconName=key',
      'successPath=/merci',
    ])
  })

  test('updateSets keeps --set as given when nothing is recorded, and drops undeclared names', () => {
    expect(updateSets(entry, undefined, ['iconName=key'])).toEqual(['iconName=key'])
    expect(updateSets(entry, 'name: x\n', [])).toEqual([])
    const stray = '# sovrium-library: block/x@1.0.0\n# sovrium-library-params: gone=1&columns=3\n'
    expect(updateSets(entry, stray, [])).toEqual(['columns=3'])
  })

  test('placementOf replaces a fragment on disk, edited or not, naming both versions', () => {
    const edited = reinstallOf({
      entry,
      onDisk: `${onDisk}# mine\n`,
      content: onDisk,
      params: DEFAULTS,
      defaults: DEFAULTS,
      render,
    })
    expect(edited.kind).toBe('edited')
    const placed = placementOf(
      edited,
      `# sovrium-library: block/x@0.26.0\nname: y\n`,
      onDisk,
      '0.38.0'
    )
    expect(placed.present).toBe(false)
    expect(placed.replaced).toEqual({ from: '0.26.0', to: '0.38.0', edited: true })
    expect(placed.expectedDigest).toMatch(/^[0-9a-f]{64}$/)
  })

  test('placementOf leaves an identical fragment alone and a new one to be written', () => {
    expect(placementOf({ kind: 'same' }, onDisk, onDisk, '1.2.3')).toEqual({ present: true })
    expect(placementOf({ kind: 'new' }, undefined, onDisk, '1.2.3')).toEqual({ present: false })
    expect(placementOf({ kind: 'same' }, onDisk, onDisk, undefined)).toEqual({ present: true })
  })

  test('the refusal prints the --update command, with its --as', () => {
    expect(editedMessage('library/block/x.yaml', 'block/x', 'none')).toContain(
      'sovrium library add block/x --update'
    )
    expect(editedMessage('library/block/y.yaml', 'block/x', 'none', 'y')).toContain(
      'sovrium library add block/x --as y --update'
    )
    expect(asOf({ slug: 'x' } as LibraryEntry, 'x')).toBeUndefined()
    expect(asOf({ slug: 'x' } as LibraryEntry, 'y')).toBe('y')
  })

  test('a replacement reads its own line, dry run or not', () => {
    const base = { id: 'block/x', relativePath: 'library/block/x.yaml' }
    expect(writeLine({ ...base, replaced: { from: '0.26.0', to: '0.38.0', edited: true } })).toBe(
      'Replaced library/block/x.yaml — block/x@0.26.0, edited since it was installed, with block/x@0.38.0'
    )
    expect(writeLine({ ...base, replaced: { to: '0.38.0', edited: false } }, true)).toBe(
      'Would replace library/block/x.yaml — block/x, unedited, with block/x@0.38.0'
    )
  })
})
