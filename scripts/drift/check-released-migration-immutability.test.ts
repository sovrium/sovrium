/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Released Migration Immutability check.
 *
 * Every test drives the check through an INJECTED `MigrationGitAdapter` backed
 * by two in-memory trees — no git, no filesystem, no subprocess. That is the
 * whole reason the adapter exists: the interesting cases (a squash, a rename, a
 * deletion) are destructive to a real repository and would be untestable
 * otherwise.
 *
 * THE DUAL-MODE AXIS
 *
 * The repository converted from the drizzle v0 layout (`meta/_journal.json`
 * beside flat `<NNNN>_<tag>.sql`) to the v1 layout
 * (`<14digits>_<name>/migration.sql`, no journal) with a one-way
 * `drizzle-kit up`. So the released tag and the working tree can legitimately
 * disagree about layout, and the check has to span that without either
 * forgiving a real rewrite or flagging the conversion itself.
 *
 * The nine lettered cases below are the contract:
 *
 *   A  v3→v3, one byte edited            → FAILS
 *   B  v0→v3, a clean conversion         → PASSES   (the transition itself)
 *   C  v0→v3, one byte changed en route  → FAILS
 *   D  v0→v3, a migration dropped        → FAILS
 *   E  v0→v3, folder prefix moved >1 s   → FAILS
 *   F  v3→v3, timestamp moved 471 ms     → FAILS    (exact within a mode)
 *   G  v3→v3, sort order inverted        → FAILS
 *   H  v3→v3, a migration appended       → PASSES
 *   I  each FLOOR throws
 *
 * B and H are the two that matter most. A guard that rejected the conversion
 * would have blocked the upgrade outright; a guard that rejected additions
 * would be routed around within a week, and then it would guard nothing.
 *
 * E and F together pin the asymmetry that is easiest to get wrong: the
 * second-granularity tolerance on `whenMillis` exists ONLY on the v0→v3
 * transition, because `drizzle-kit up` truncates `when` when it names the
 * folder. Within a mode nothing truncates anything, so 471 ms is a finding.
 */

import { describe, expect, test } from 'bun:test'
import {
  type JournalEntry,
  type MigrationGitAdapter,
  detectMode,
  hasJournal,
  hasV3Folders,
  isSnapshotPath,
  parseCatFileBatch,
  parseFolderMillis,
  parseJournal,
  parseLsTree,
  pathsUnder,
  pickLatestReleaseTag,
  runReleasedMigrationImmutability,
  suffixOfName,
} from './check-released-migration-immutability'

// =============================================================================
// Fixtures
// =============================================================================

const PG_JOURNAL = 'drizzle/meta/_journal.json'
const SQLITE_JOURNAL = 'drizzle/sqlite/meta/_journal.json'

/** `2026-06-02T20:54:47.471Z` — a real instant with a sub-second remainder. */
const PG_WHEN = 1_780_433_687_471
/** `2026-06-02T20:54:56.146Z` */
const SQLITE_WHEN = 1_780_433_696_146

const PG_FOLDER = '20260602205447_icy_northstar'
const SQLITE_FOLDER = '20260602205456_mute_cassandra'

const PG_SQL = 'CREATE TABLE "a";\n'
const SQLITE_SQL = 'CREATE TABLE "b";\n'

const entry = (idx: number, tag: string, when: number): JournalEntry => ({
  idx,
  version: '7',
  when,
  tag,
  breakpoints: true,
})

const journalJson = (entries: readonly JournalEntry[], dialect: string): string =>
  JSON.stringify({ version: '7', dialect, entries }, null, 2)

/** The v0 baseline: one journalled migration per dialect. */
const v0Tree = (): Map<string, string> =>
  new Map([
    ['drizzle/0000_icy_northstar.sql', PG_SQL],
    [PG_JOURNAL, journalJson([entry(0, '0000_icy_northstar', PG_WHEN)], 'postgresql')],
    ['drizzle/sqlite/0000_mute_cassandra.sql', SQLITE_SQL],
    [SQLITE_JOURNAL, journalJson([entry(0, '0000_mute_cassandra', SQLITE_WHEN)], 'sqlite')],
  ])

/** The v1 baseline: the same two migrations, converted. */
const v3Tree = (): Map<string, string> =>
  new Map([
    [`drizzle/${PG_FOLDER}/migration.sql`, PG_SQL],
    [`drizzle/${PG_FOLDER}/snapshot.json`, '{"version":"8"}'],
    [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    [`drizzle/sqlite/${SQLITE_FOLDER}/snapshot.json`, '{"version":"7"}'],
  ])

const fakeAdapter = (
  released: Map<string, string>,
  working: Map<string, string>,
  tags: readonly string[] = ['v0.9.0', 'v0.24.0', 'v0.10.0']
): MigrationGitAdapter => ({
  listReleaseTags: () => tags,
  listPathsAtTag: () => [...released.keys()],
  readAtTag: (_tag, path) => released.get(path),
  listWorkingPaths: () => [...working.keys()],
  readWorking: (path) => working.get(path),
})

const narration: string[] = []

const run = (
  released: Map<string, string>,
  working: Map<string, string>,
  tags?: readonly string[]
) => {
  narration.length = 0
  return runReleasedMigrationImmutability(
    fakeAdapter(released, working, tags),
    (line) => narration.push(line),
    // A deterministic stand-in for sha256: identity. Byte equality is the only
    // property the check uses, and a real hash would just obscure the fixtures.
    (content) => content
  )
}

/**
 * The tree minus one path.
 *
 * Built by FILTERING rather than `new Map(tree)` + `.delete(path)`: the
 * `drizzle/enforce-delete-with-where` ESLint rule matches any `.delete()`
 * member call and cannot tell `Map.prototype.delete` from `db.delete(table)`,
 * so the obvious spelling fails lint in a file that has nothing to do with SQL.
 */
const without = (tree: Map<string, string>, path: string): Map<string, string> =>
  new Map([...tree].filter(([key]) => key !== path))

// =============================================================================
// Pure helpers
// =============================================================================

describe('pickLatestReleaseTag', () => {
  test('picks the highest SEMVER tag, not the lexicographically largest', () => {
    expect(pickLatestReleaseTag(['v0.9.0', 'v0.24.0', 'v0.10.0'])).toBe('v0.24.0')
  })

  test('ignores a tag that is not release-shaped', () => {
    expect(pickLatestReleaseTag(['nightly', 'v0.2.0'])).toBe('v0.2.0')
  })

  test('no release tag at all is undefined, not a guess', () => {
    expect(pickLatestReleaseTag(['nightly'])).toBeUndefined()
  })
})

describe('suffixOfName', () => {
  test('pairs a v0 tag with its v1 folder — the transition key', () => {
    // This equality IS how a released v0 migration is matched to its converted
    // successor. If it ever stops holding, every migration reads as deleted.
    expect(suffixOfName('0000_icy_northstar')).toBe('icy_northstar')
    expect(suffixOfName('20260602205447_icy_northstar')).toBe('icy_northstar')
    expect(suffixOfName('0000_icy_northstar')).toBe(suffixOfName('20260602205447_icy_northstar'))
  })

  test('a name with no numeric prefix is its own suffix', () => {
    expect(suffixOfName('baseline')).toBe('baseline')
  })
})

describe('parseFolderMillis', () => {
  test('decodes a 14-digit prefix as UTC, matching drizzle', () => {
    expect(parseFolderMillis('20260602205447')).toBe(Date.UTC(2026, 5, 2, 20, 54, 47))
  })

  test('is second-precision — the sub-second remainder is unrecoverable', () => {
    // The whole reason the transition tolerance exists.
    expect(parseFolderMillis('20260602205447')).toBe(Math.floor(PG_WHEN / 1000) * 1000)
    expect(parseFolderMillis('20260602205447')).not.toBe(PG_WHEN)
  })

  test('ANTI-SILENT-PASS: digits that are not a calendar instant are undefined', () => {
    // `99999999999999` parses as digits; treating it as a timestamp would put a
    // fiction into every comparison.
    expect(parseFolderMillis('99999999999999')).toBeUndefined()
    expect(parseFolderMillis('20260231000000')).toBeUndefined() // Feb 31 rolls forward
    expect(parseFolderMillis('2026')).toBeUndefined()
  })
})

describe('pathsUnder', () => {
  test('does NOT fold the nested sqlite dialect into the pg directory', () => {
    // `drizzle/sqlite` lives inside `drizzle`; a naive prefix match compares
    // SQLite DDL against PostgreSQL records and reports every one as a rename.
    const paths = ['drizzle/a/migration.sql', 'drizzle/sqlite/b/migration.sql']
    expect(pathsUnder(paths, 'drizzle')).toEqual(['drizzle/a/migration.sql'])
    expect(pathsUnder(paths, 'drizzle/sqlite')).toEqual(['drizzle/sqlite/b/migration.sql'])
  })
})

describe('detectMode', () => {
  test('a journal means v0', () => {
    expect(detectMode([...v0Tree().keys()], 'drizzle')).toBe('v0')
  })

  test('a <14digits>_<name>/migration.sql means v3', () => {
    expect(detectMode([...v3Tree().keys()], 'drizzle')).toBe('v3')
  })

  test('the nested sqlite set does not decide the pg directory mode', () => {
    const mixed = ['drizzle/sqlite/20260602205456_x/migration.sql']
    expect(detectMode(mixed, 'drizzle')).toBeUndefined()
    expect(detectMode(mixed, 'drizzle/sqlite')).toBe('v3')
  })

  test('ANTI-SILENT-PASS: an unrecognisable tree is undefined, never a default', () => {
    // A default here would silently pick a mode and compare against nothing.
    expect(detectMode(['drizzle/README.md'], 'drizzle')).toBeUndefined()
  })

  test('REGRESSION: v1 folders win when a journal is ALSO present', () => {
    // Found by injecting a stray journal into the real converted tree. Reading
    // the journal first made the directory resolve as v0, which sent the run
    // into FLOOR 2 ("zero migrations in v0 mode") — loud, but a misdiagnosis
    // that told the operator nothing about the actual fault. A tree holding
    // both signals is a v1 tree carrying a file that makes drizzle throw, and
    // FLOOR 5 is the floor that says so.
    const both = [...v3Tree().keys(), PG_JOURNAL]
    expect(hasJournal(both, 'drizzle')).toBe(true)
    expect(hasV3Folders(both, 'drizzle')).toBe(true)
    expect(detectMode(both, 'drizzle')).toBe('v3')
  })
})

describe('parseJournal', () => {
  test('reads a well-formed journal', () => {
    const read = parseJournal(journalJson([entry(0, '0000_a', 1)], 'sqlite'), 'x')
    expect(read.kind).toBe('parsed')
  })

  test('an absent journal is `absent`, never an empty entry list', () => {
    expect(parseJournal(undefined, 'x').kind).toBe('absent')
  })

  test('ANTI-SILENT-PASS: a drifted entry shape is `unparseable`, not zero entries', () => {
    const raw = JSON.stringify({ entries: [{ idx: 0, tag: '0000_a' }] })
    expect(parseJournal(raw, 'x').kind).toBe('unparseable')
  })

  test('ANTI-SILENT-PASS: a journal with no `entries` array is `unparseable`', () => {
    expect(parseJournal(JSON.stringify({ version: '7' }), 'x').kind).toBe('unparseable')
  })
})

// =============================================================================
// The nine lettered cases
// =============================================================================

describe('CASE A — v3→v3, a one-byte edit fails', () => {
  test('editing a released migration.sql is reported as EDITED', () => {
    const working = v3Tree()
    working.set(`drizzle/${PG_FOLDER}/migration.sql`, 'CREATE TABLE "a"; -- tweak\n')
    const outcome = run(v3Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('EDITED')
    expect(outcome.report).toContain(PG_FOLDER)
  })

  test('the sqlite dialect is checked too, not just the first directory', () => {
    // Both dialects must move together; a check that only walked `drizzle/`
    // would let the SQLite half of a schema change rot silently.
    const working = v3Tree()
    working.set(`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, 'CREATE TABLE "b"; --x\n')
    const outcome = run(v3Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(SQLITE_FOLDER)
  })
})

describe('CASE B — v0→v3, a clean conversion passes', () => {
  test('the layout transition itself is NOT a finding', () => {
    // The single most important case in this file. `drizzle-kit up` renames
    // every migration and deletes both journals; a check that could not tell
    // that apart from a squash would have blocked the upgrade outright.
    const outcome = run(v0Tree(), v3Tree())
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('are unchanged')
  })

  test('the scope narration names both modes and flags the transition', () => {
    // A silently-passing check is indistinguishable from a check that did
    // nothing; the narration is what makes the difference legible in CI.
    run(v0Tree(), v3Tree())
    expect(narration.join('\n')).toContain('v0→v3')
    expect(narration.join('\n')).toContain('LAYOUT TRANSITION')
  })
})

describe('CASE C — v0→v3, a byte changed en route fails', () => {
  test('a conversion that also edited the SQL is reported as EDITED', () => {
    // The dangerous shape: hidden inside a legitimate mass rename.
    const working = v3Tree()
    working.set(`drizzle/${PG_FOLDER}/migration.sql`, 'CREATE TABLE "a"; -- snuck in\n')
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('EDITED')
  })
})

describe('CASE D — v0→v3, a dropped migration fails', () => {
  test('a released migration missing after the conversion is DELETED', () => {
    const working = without(v3Tree(), `drizzle/${PG_FOLDER}/migration.sql`)
    // Keep the directory decidable so this tests deletion, not FLOOR 3.
    working.set('drizzle/20260714085939_absurd_zaran/migration.sql', 'CREATE TABLE "z";\n')
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('DELETED')
  })
})

describe('CASE E — v0→v3, a folder prefix moved by more than a second fails', () => {
  test('the transition tolerance is exactly one second, not unlimited', () => {
    // `drizzle-kit up` truncates `when`; it does not move it. A prefix on a
    // different second is a rewritten timestamp.
    const working = new Map([
      ['drizzle/20260602205449_icy_northstar/migration.sql', PG_SQL],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('TIMESTAMP CHANGED')
  })

  test('truncation to the SAME second is accepted', () => {
    // The control for the case above: 471 ms of truncation is the conversion
    // working correctly, and must not be a finding.
    expect(run(v0Tree(), v3Tree()).ok).toBe(true)
  })
})

describe('CASE F — within a mode the timestamp comparison is EXACT', () => {
  test('v0→v0: a 471 ms delta on the SAME tag is TIMESTAMP CHANGED', () => {
    // The asymmetry that is easiest to get wrong, and the direct contrast with
    // CASE E. Nothing truncates within a mode, so the second-granularity
    // tolerance must not leak into it — 471 ms is a rewritten timestamp, and
    // under the v0 model that is precisely what re-runs a released migration.
    const working = v0Tree()
    working.set(
      PG_JOURNAL,
      journalJson([entry(0, '0000_icy_northstar', PG_WHEN + 471)], 'postgresql')
    )
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('TIMESTAMP CHANGED')
  })

  test('v3→v3: moving the prefix by one second surfaces as RENAMED', () => {
    // Under v1 the timestamp IS the identity — it is the folder's own prefix —
    // so a moved timestamp is not a separate class of defect, it is a rename.
    // RENAMED is the stronger label: it names the consequence (the new name is
    // absent from `__drizzle_migrations`, so the migration RE-RUNS), where
    // "timestamp changed" would only describe the symptom.
    const released = new Map([
      ['drizzle/20260602205447_icy_northstar/migration.sql', PG_SQL],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    const working = new Map([
      ['drizzle/20260602205448_icy_northstar/migration.sql', PG_SQL],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    const outcome = run(released, working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('RENAMED')
    expect(outcome.report).toContain('RE-RUNS on every existing install')
  })
})

describe('CASE G — a reordering of released migrations fails', () => {
  test('v0→v3: a conversion that inverted the sort order is caught', () => {
    // `alpha` shipped first (idx 0) and `beta` second; the working tree gives
    // `alpha` a LATER prefix than `beta`, so `localeCompare` now runs `beta`
    // first. Order decides what the migrator applies first, so this must fail.
    const released = new Map([
      ['drizzle/0000_alpha.sql', 'A\n'],
      ['drizzle/0001_beta.sql', 'B\n'],
      [
        PG_JOURNAL,
        journalJson([entry(0, '0000_alpha', 1000), entry(1, '0001_beta', 2000)], 'postgresql'),
      ],
      ['drizzle/sqlite/0000_mute_cassandra.sql', SQLITE_SQL],
      [SQLITE_JOURNAL, journalJson([entry(0, '0000_mute_cassandra', SQLITE_WHEN)], 'sqlite')],
    ])
    const working = new Map([
      ['drizzle/20260303000000_alpha/migration.sql', 'A\n'],
      ['drizzle/20260202000000_beta/migration.sql', 'B\n'],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    const outcome = run(released, working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toMatch(/ORDER CHANGED|TIMESTAMP CHANGED/)
  })

  test('the correctly-ordered conversion of the same pair passes', () => {
    // The control. Without it the case above proves only that SOMETHING failed.
    const released = new Map([
      ['drizzle/0000_alpha.sql', 'A\n'],
      ['drizzle/0001_beta.sql', 'B\n'],
      [
        PG_JOURNAL,
        journalJson([entry(0, '0000_alpha', 1000), entry(1, '0001_beta', 2000)], 'postgresql'),
      ],
      ['drizzle/sqlite/0000_mute_cassandra.sql', SQLITE_SQL],
      [SQLITE_JOURNAL, journalJson([entry(0, '0000_mute_cassandra', SQLITE_WHEN)], 'sqlite')],
    ])
    const working = new Map([
      ['drizzle/19700101000001_alpha/migration.sql', 'A\n'],
      ['drizzle/19700101000002_beta/migration.sql', 'B\n'],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    expect(run(released, working).ok).toBe(true)
  })
})

describe('CASE H — appending a migration passes', () => {
  test('a NEW migration after the released set is never a finding', () => {
    // The other case that matters most. Appending is the ONLY correct way to
    // evolve the schema, so a guard that objected to it would be disabled.
    const working = v3Tree()
    working.set('drizzle/20260901120000_new_thing/migration.sql', 'CREATE TABLE "n";\n')
    const outcome = run(v3Tree(), working)
    expect(outcome.ok).toBe(true)
  })

  test('the narration counts the appended migration as unreleased, not frozen', () => {
    const working = v3Tree()
    working.set('drizzle/20260901120000_new_thing/migration.sql', 'CREATE TABLE "n";\n')
    run(v3Tree(), working)
    expect(narration.join('\n')).toContain('1 unreleased migration(s)')
  })

  test('appending across the transition passes too', () => {
    const working = v3Tree()
    working.set('drizzle/20260901120000_new_thing/migration.sql', 'CREATE TABLE "n";\n')
    expect(run(v0Tree(), working).ok).toBe(true)
  })
})

describe('CASE I — every FLOOR throws', () => {
  test('FLOOR 1: no visible release tag', () => {
    // A shallow CI checkout. Without an anchor the check compares nothing and
    // would score green having verified nothing.
    expect(() => run(v3Tree(), v3Tree(), ['nightly'])).toThrow(/no release tag/)
  })

  test('FLOOR 2: a dialect directory yields zero released records', () => {
    const released = new Map([
      [PG_JOURNAL, journalJson([], 'postgresql')],
      ['drizzle/sqlite/0000_mute_cassandra.sql', SQLITE_SQL],
      [SQLITE_JOURNAL, journalJson([entry(0, '0000_mute_cassandra', SQLITE_WHEN)], 'sqlite')],
    ])
    expect(() => run(released, v3Tree())).toThrow(/ZERO migrations/)
  })

  test('FLOOR 3: the layout is undecidable at the tag', () => {
    expect(() => run(new Map([['drizzle/README.md', '#']]), v3Tree())).toThrow(
      /no recognisable migration layout/
    )
  })

  test('FLOOR 3: the layout is undecidable in the working tree', () => {
    expect(() => run(v3Tree(), new Map([['drizzle/README.md', '#']]))).toThrow(
      /no recognisable migration layout/
    )
  })

  test('FLOOR 4: a released record whose SQL does not resolve', () => {
    // The journal names a file the tree does not have — the records would
    // describe a fiction.
    const released = without(v0Tree(), 'drizzle/0000_icy_northstar.sql')
    expect(() => run(released, v3Tree())).toThrow(/could not be read/)
  })

  test('FLOOR 4: a v3 folder whose 14-char prefix is not a real instant', () => {
    const working = new Map([
      ['drizzle/20261332250000_icy_northstar/migration.sql', PG_SQL],
      [`drizzle/sqlite/${SQLITE_FOLDER}/migration.sql`, SQLITE_SQL],
    ])
    expect(() => run(v0Tree(), working)).toThrow(/decodable/)
  })

  test('FLOOR 5: a stray journal inside a v3 working tree', () => {
    // drizzle v1 THROWS the moment readMigrationFiles sees one, so this is a
    // guaranteed boot failure that no other gate models.
    const working = v3Tree()
    working.set(PG_JOURNAL, journalJson([entry(0, '0000_icy_northstar', PG_WHEN)], 'postgresql'))
    expect(() => run(v3Tree(), working)).toThrow(/readMigrationFiles THROWS/)
  })

  test('FLOOR 6: the tag is v3 and the working tree regressed to v0', () => {
    // `drizzle-kit up` is one-way and there is no "down", so this is a revert,
    // not a downgrade path.
    expect(() => run(v3Tree(), v0Tree())).toThrow(/back on the v0 journal layout/)
  })
})

// =============================================================================
// The v0 reader stays alive
// =============================================================================

describe('the v0 reader is kept permanently', () => {
  test('v0→v0 still works — a bisect to a pre-v1 tag must not go inert', () => {
    // Both sides in the v0 layout: exactly what a `git checkout v0.24.0` gives.
    expect(run(v0Tree(), v0Tree()).ok).toBe(true)
  })

  test('v0→v0 still catches an edit', () => {
    const working = v0Tree()
    working.set('drizzle/0000_icy_northstar.sql', 'CREATE TABLE "a"; -- edited\n')
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('EDITED')
  })

  test('v0→v0 compares `when` EXACTLY, with no transition tolerance', () => {
    const working = v0Tree()
    working.set(
      PG_JOURNAL,
      journalJson([entry(0, '0000_icy_northstar', PG_WHEN + 1)], 'postgresql')
    )
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('TIMESTAMP CHANGED')
  })

  test('v0→v0 reports a rename as a RENAME, not a delete plus an add', () => {
    const working = new Map([
      ['drizzle/0000_renamed.sql', PG_SQL],
      [PG_JOURNAL, journalJson([entry(0, '0000_renamed', PG_WHEN)], 'postgresql')],
      ['drizzle/sqlite/0000_mute_cassandra.sql', SQLITE_SQL],
      [SQLITE_JOURNAL, journalJson([entry(0, '0000_mute_cassandra', SQLITE_WHEN)], 'sqlite')],
    ])
    const outcome = run(v0Tree(), working)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('RENAMED')
  })
})

describe('the batched read of the released tree', () => {
  const OID_A = 'a'.repeat(40)
  const OID_B = 'b'.repeat(40)

  test('parseLsTree keeps blobs with their oid and path', () => {
    const raw =
      `100644 blob ${OID_A}\tdrizzle/20260101000000_init/migration.sql\n` +
      `040000 tree ${OID_B}\tdrizzle/meta\n`
    expect(parseLsTree(raw)).toEqual([[OID_A, 'drizzle/20260101000000_init/migration.sql']])
  })

  test('isSnapshotPath names both layouts of drizzle-kit snapshots and nothing else', () => {
    expect(isSnapshotPath('drizzle/20260101000000_init/snapshot.json')).toBe(true)
    expect(isSnapshotPath('drizzle/meta/0000_snapshot.json')).toBe(true)
    expect(isSnapshotPath('drizzle/meta/_journal.json')).toBe(false)
    expect(isSnapshotPath('drizzle/20260101000000_init/migration.sql')).toBe(false)
  })

  test('parseCatFileBatch splits on BYTE sizes, multi-byte characters included', () => {
    const first = 'CREATE TABLE a (b text); -- été\n'
    const second = 'SELECT 1;'
    const raw =
      `${OID_A} blob ${Buffer.byteLength(first)}\n${first}\n` +
      `${OID_B} blob ${Buffer.byteLength(second)}\n${second}\n`
    const contents = parseCatFileBatch(raw, [
      [OID_A, 'a.sql'],
      [OID_B, 'b.sql'],
    ])
    expect(contents.get('a.sql')).toBe(first)
    expect(contents.get('b.sql')).toBe(second)
  })

  test('parseCatFileBatch throws on a missing object rather than reading it as empty', () => {
    expect(() => parseCatFileBatch(`${OID_A} missing\n`, [[OID_A, 'a.sql']])).toThrow(/a\.sql/)
  })

  test('parseCatFileBatch throws when the answers arrive in another order', () => {
    const raw = `${OID_B} blob 1\nx\n${OID_A} blob 1\ny\n`
    expect(() =>
      parseCatFileBatch(raw, [
        [OID_A, 'a.sql'],
        [OID_B, 'b.sql'],
      ])
    ).toThrow(/a\.sql/)
  })

  test('parseCatFileBatch throws when a size runs past the output', () => {
    expect(() => parseCatFileBatch(`${OID_A} blob 99\nshort\n`, [[OID_A, 'a.sql']])).toThrow()
  })
})
