/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the embedded-static-asset generator's template walk.
 *
 * WHY THIS EXISTS
 *
 * `walkTemplates` recurses `src/templates/` and embeds the files it finds into the
 * compiled binary. What a template directory holds locally (runtime data, an env
 * file, installed packages) is not part of the template and is never embedded.
 *
 * WHAT MUST STILL SHIP
 *
 * Several template DOTFILES are tracked and legitimately shipped: `.env.example`,
 * `.buildpacks` and `public/.gitkeep` — and a template may carry a tracked dot-DIRECTORY (a
 * `.claude/` settings folder, say). A "skip dotfiles" rule or a hand-maintained deny-list
 * breaks those. `.gitignore` draws the line exactly right, rejecting `.env` while accepting
 * `.env.example`. These tests pin the OUTCOME (which files are and are not embedded), never
 * the mechanism.
 *
 * HOW
 *
 * `collectTemplateFiles(templatesRoot)` is pure and root-parameterized, the
 * write is guarded behind `if (import.meta.main)`, and the filter applies
 * `.gitignore` semantics parsed IN-PROCESS from the repository's own
 * `.gitignore` — not `git check-ignore` or `git ls-files`, because `build` must
 * work from a source tarball with no git binary, and because these tests run
 * against a synthetic tree outside any repository.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { isScaffoldedTemplateFile } from '@/cli/commands/init/template-scaffold'
import {
  collectBrandMarkFiles,
  collectEngineGlyphFiles,
  collectMigrationFolders,
  collectSampleFiles,
  collectTemplateFiles,
  isTemplateDesignRecord,
  parseGitignore,
  TEMPLATE_FONT_LICENSES,
  templateFontLicense,
} from './generate-embedded-static-assets'

const PROJECT_ROOT = join(import.meta.dir, '..', '..')

/** A synthetic template tree mixing shipped files with runtime pollution. */
let root: string

const write = (relPath: string, contents: string): void => {
  const abs = join(root, relPath)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, contents)
}

/** Collected paths, normalized to forward-slash keys relative to the root. */
const collectKeys = (): readonly string[] =>
  collectTemplateFiles(root).map((abs) => relative(root, abs).split(sep).join('/'))

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sovrium-embed-walk-'))

  // Legitimately shipped template files — these MUST survive the filter.
  write('crm/app.yaml', 'name: crm\n')
  write('crm/config/tables/companies.yaml', 'id: 1\n')
  write('crm/.env.example', 'AUTH_SECRET=replace-me\n')
  write('crm/.claude/settings.json', '{}\n')
  write('crm/.buildpacks', 'https://github.com/Scalingo/bun-buildpack\n')
  write('crm/public/.gitkeep', '')
  write('README.md', '# Templates\n')

  // Excluded today and must stay excluded: `.ts` templates pull themselves into
  // the tsc program and declaration-emit stray `src/templates/*.d.ts`.
  write('crm/app.ts', 'export default {}\n')

  // The runtime data directory — a live database, its sidecars, and an upload.
  write('crm/.sovrium/database.db', 'SQLite format 3\u0000')
  write('crm/.sovrium/database.db-wal', 'wal')
  write('crm/.sovrium/database.db-shm', 'shm')
  write('crm/.sovrium/storage/invoice-scan.pdf', '%PDF-1.7')
  write('crm/.sovrium/.sovrium.lock', '')

  // Other gitignored artefacts that embed the same way.
  write('crm/.env', 'AUTH_SECRET=hunter2-real-production-secret\n')
  write('crm/.DS_Store', '\u0000\u0000\u0000')
  write('crm/node_modules/left-pad/package.json', '{"name":"left-pad"}')
  write('blog/.sovrium/database.db', 'SQLite format 3\u0000')

  // A template's design records: tracked, published to its template
  // repository, and never embedded, because `init` renders its own.
  write('crm/DESIGN.md', '---\nname: "crm"\n---\n')
  write('crm/PRODUCT.md', '# Product\n')
  write('crm/.impeccable/design.json', '{}\n')
  write('crm/.impeccable/surfaces/config-pages-home-yaml.md', '# Home\n')
  // The same names away from the slug root are ordinary template data.
  write('crm/content/DESIGN.md', '# A page about design\n')
  write('crm/config/PRODUCT.md', '# Not a record\n')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** What is never embedded. */
describe('collectTemplateFiles — runtime data exclusion', () => {
  test('excludes the .sovrium runtime data directory entirely', () => {
    const keys = collectKeys()
    const leaked = keys.filter((k) => k.split('/').includes('.sovrium'))
    expect(leaked).toEqual([])
  })

  test('excludes the SQLite database and its WAL/SHM sidecars by name', () => {
    const keys = collectKeys()
    expect(keys).not.toContain('crm/.sovrium/database.db')
    expect(keys).not.toContain('crm/.sovrium/database.db-wal')
    expect(keys).not.toContain('crm/.sovrium/database.db-shm')
  })

  test('excludes uploaded files nested under the runtime storage directory', () => {
    // Nested exclusion matters independently: a rule that skips only the files
    // directly inside `.sovrium/` would still embed customer uploads.
    expect(collectKeys()).not.toContain('crm/.sovrium/storage/invoice-scan.pdf')
  })

  test('excludes runtime data from every template, not just the first', () => {
    // The walk is recursive across all templates; a fix applied at one call
    // site must not leave siblings polluted.
    expect(collectKeys()).not.toContain('blog/.sovrium/database.db')
  })

  test('excludes other gitignored artefacts that carry secrets or noise', () => {
    const keys = collectKeys()
    expect(keys).not.toContain('crm/.env')
    expect(keys).not.toContain('crm/.DS_Store')
    expect(keys).not.toContain('crm/node_modules/left-pad/package.json')
  })
})

/**
 * The guard rail on the fix: the exclusion rule must not be coarse enough to
 * take any of these with it, which is what rules out "skip dotfiles".
 */
describe('collectTemplateFiles — shipped files are preserved', () => {
  test('keeps ordinary template config', () => {
    const keys = collectKeys()
    expect(keys).toContain('crm/app.yaml')
    expect(keys).toContain('crm/config/tables/companies.yaml')
    expect(keys).toContain('README.md')
  })

  test('keeps .env.example while excluding .env', () => {
    // The discriminating case, and the reason a hand-maintained deny-list is
    // the wrong instrument. `.env.example` is tracked and is what `init`
    // scaffolds for the operator; `.env` is gitignored and may hold a real
    // secret. Any rule coarse enough to drop both — or keep both — is wrong.
    // RED on the `.env` half only; the `.env.example` half already passes and
    // is additionally guarded by the GREEN dotfile test below.
    const keys = collectKeys()
    expect(keys).toContain('crm/.env.example')
    expect(keys).not.toContain('crm/.env')
  })

  test('keeps tracked dotfiles and files inside a tracked dot-directory', () => {
    // A dotfile-blind exclusion would drop `.env.example` and anything a
    // template keeps under a dot-directory, which `sovrium init` then never
    // writes — the failure is silent until a scaffolded project is missing it.
    const keys = collectKeys()
    expect(keys).toContain('crm/.env.example')
    expect(keys).toContain('crm/.claude/settings.json')
    expect(keys).toContain('crm/.buildpacks')
    expect(keys).toContain('crm/public/.gitkeep')
  })

  test('still excludes .ts templates (pre-existing behavior preserved)', () => {
    expect(collectKeys()).not.toContain('crm/app.ts')
  })

  test('returns a deterministic path list across repeated calls', () => {
    // The manifest is committed, so any ordering wobble produces a spurious
    // diff and defeats the generated-assets drift check. Determinism is the
    // invariant — NOT global lexicographic order: the walk sorts per directory,
    // which legitimately differs from a flat sort whenever a directory and a
    // file share a prefix (`config/` sorts before `config.yaml` per-directory,
    // after it when flattened).
    const first = collectKeys()
    const second = collectKeys()
    expect(second).toEqual(first)
  })
})

describe('collectTemplateFiles — design records stay out of the binary', () => {
  test('drops DESIGN.md, PRODUCT.md and the whole .impeccable/ folder at the slug root', () => {
    const keys = collectKeys()
    expect(keys).not.toContain('crm/DESIGN.md')
    expect(keys).not.toContain('crm/PRODUCT.md')
    expect(keys.filter((k) => k.split('/').includes('.impeccable'))).toEqual([])
  })

  test('keeps the same names anywhere below the slug root', () => {
    const keys = collectKeys()
    expect(keys).toContain('crm/content/DESIGN.md')
    expect(keys).toContain('crm/config/PRODUCT.md')
  })

  test('the predicate is anchored to the slug root and case-exact', () => {
    expect(isTemplateDesignRecord('helpdesk/DESIGN.md')).toBe(true)
    expect(isTemplateDesignRecord('helpdesk/PRODUCT.md')).toBe(true)
    expect(isTemplateDesignRecord('helpdesk/.impeccable')).toBe(true)
    expect(isTemplateDesignRecord('helpdesk/.impeccable/design.json')).toBe(true)
    expect(
      isTemplateDesignRecord('helpdesk/.impeccable/surfaces/config-pages-triage-yaml.md')
    ).toBe(true)
    expect(isTemplateDesignRecord('DESIGN.md')).toBe(false)
    expect(isTemplateDesignRecord('README.md')).toBe(false)
    expect(isTemplateDesignRecord('helpdesk/Design.md')).toBe(false)
    expect(isTemplateDesignRecord('helpdesk/.impeccable-notes')).toBe(false)
    expect(isTemplateDesignRecord('helpdesk/content/DESIGN.md')).toBe(false)
  })

  // The embed and the scaffold must agree: a record the binary drops is one
  // `init` must also refuse to copy, or a project would get a template's stale
  // record where `init` meant to render its own.
  test('every committed record it drops is one init never copies', () => {
    const records = [
      ...new Bun.Glob('*/**').scanSync({ cwd: join(PROJECT_ROOT, 'src/templates'), dot: true }),
    ]
      .map((path) => path.split(sep).join('/'))
      .filter(isTemplateDesignRecord)
    expect(records.length).toBeGreaterThan(0)
    expect(
      records.filter((path) => isScaffoldedTemplateFile(path.slice(path.indexOf('/') + 1)))
    ).toEqual([])
  })
})

/** Collected keys under explicit ignore rules, judged as if `root` were `src/templates`. */
const keysWithRules = (gitignore: string): readonly string[] =>
  collectTemplateFiles(root, 'src/templates', parseGitignore(gitignore)).map((abs) =>
    relative(root, abs).split(sep).join('/')
  )

/**
 * Git judges `src/templates/<slug>/…`, so an ANCHORED rule (one holding a `/`
 * before its end) only ever meets that spelling. Matched on the
 * template-relative path, an anchored rule could never fire, and a video git
 * tracks through a scoped negation would be missing from the binary.
 */
describe('collectTemplateFiles — anchored rules agree with git', () => {
  test('an anchored negation under the templates root re-includes the file', () => {
    write('crm/public/tour.webm', 'webm')
    write('crm/media/raw.webm', 'webm')
    const keys = keysWithRules('*.webm\n!src/templates/*/public/**/*.webm\n')
    expect(keys).toContain('crm/public/tour.webm')
    // The negation is scoped: the same container elsewhere stays ignored.
    expect(keys).not.toContain('crm/media/raw.webm')
  })

  test('an anchored ignore under the templates root excludes the file', () => {
    write('crm/public/draft.svg', '<svg/>')
    const keys = keysWithRules('src/templates/crm/public/draft.svg\n')
    expect(keys).not.toContain('crm/public/draft.svg')
    expect(keys).toContain('crm/app.yaml')
  })

  test('the repository .gitignore embeds a template public/ video', () => {
    write('blog/public/intro.webm', 'webm')
    expect(collectKeys()).toContain('blog/public/intro.webm')
  })

  test('unanchored rules still match at any depth under the prefix', () => {
    const keys = keysWithRules('.sovrium/\n.env\n')
    expect(keys).not.toContain('crm/.env')
    expect(keys.filter((k) => k.split('/').includes('.sovrium'))).toEqual([])
    expect(keys).toContain('crm/.env.example')
  })
})

describe('committed manifest hygiene', () => {
  test('the committed manifest embeds no runtime data directory', async () => {
    // Backstop over the real, committed artifact. It passes on a clean tree —
    // its job is to fail the moment a locally-polluted manifest is committed,
    // which is the failure this whole file exists to prevent and which the
    // generated-assets drift check structurally cannot see (it regenerates
    // from the same polluted tree and compares like with like).
    const manifest = await Bun.file(
      join(PROJECT_ROOT, 'src/infrastructure/assets/embedded-static-assets.generated.ts')
    ).text()

    expect(manifest).not.toContain('.sovrium/')
    expect(manifest).not.toContain('node_modules/')
    expect(manifest).not.toContain('.DS_Store')
    // `.env.example` is legitimate, so match `.env` only as a full path segment.
    expect(manifest).not.toMatch(/templates\/[^'"]*\/\.env['"]/)
  })

  test('the committed manifest embeds no template design record', async () => {
    const manifest = await Bun.file(
      join(PROJECT_ROOT, 'src/infrastructure/assets/embedded-static-assets.generated.ts')
    ).text()
    expect(manifest).not.toMatch(/src\/templates\/[^/'"]+\/(?:DESIGN|PRODUCT)\.md['"]/)
    expect(manifest).not.toContain('/.impeccable/')
  })
})

/**
 * The migration half of the manifest, rewritten for the drizzle v1 layout.
 *
 * WHAT CHANGED
 *
 * Under drizzle v0 a migration was a flat `<NNNN>_<tag>.sql` beside a
 * `meta/_journal.json` that carried order and timestamps, and BOTH were
 * embedded. Under v1 a migration is a DIRECTORY — `<YYYYMMDDHHMMSS>_<name>/`
 * holding `migration.sql` — the folder name is the identity stored in
 * `__drizzle_migrations.name`, and there is no journal at all.
 *
 * Two failure modes are specific to this shape and neither is visible in a
 * ~500-line `_aNNN` manifest diff:
 *
 *   1. A journal sneaking back in. `readMigrationFiles` THROWS on encountering
 *      `meta/_journal.json`, so an embedded journal that the materializer then
 *      writes out turns every compiled-binary boot into a hard failure.
 *   2. `drizzle/sqlite/` being absorbed into the pg set. It is a sibling
 *      dialect that happens to be nested inside `drizzle/`; drizzle's own pg
 *      walk skips it for free because it holds no `migration.sql` directly, but
 *      a recursive walk does not. The consequence is silent and severe: SQLite
 *      DDL embedded as PostgreSQL migrations, applied to a live Postgres
 *      database on upgrade.
 *
 * The synthetic cases pin the walk's two guards; the manifest cases are a
 * backstop over the real committed artifact, which is what actually ships.
 */
describe('collectMigrationFolders — walk guards', () => {
  let migRoot: string

  beforeAll(() => {
    migRoot = mkdtempSync(join(tmpdir(), 'sovrium-embed-mig-'))
    const put = (relPath: string): void => {
      const abs = join(migRoot, relPath)
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, '-- sql\n')
    }
    // A pg-shaped tree with its SQLite sibling nested inside, as shipped.
    put('20260602205447_icy_northstar/migration.sql')
    put('20260830063526_perpetual_karma/migration.sql')
    // Deliberately out of creation order on disk to prove the sort is applied.
    put('20260714085939_absurd_zaran/migration.sql')
    put('sqlite/20260602205456_mute_cassandra_nova/migration.sql')
    put('sqlite/20260830063505_jazzy_karma/migration.sql')
    // Non-migration files inside a migration folder must be ignored.
    writeFileSync(join(migRoot, '20260602205447_icy_northstar', 'snapshot.json'), '{}')
  })

  afterAll(() => {
    rmSync(migRoot, { recursive: true, force: true })
  })

  test('excludes the nested sqlite dialect when walking the pg root', () => {
    // The severe case: without the exclusion these two SQLite migrations join
    // the pg set and get applied to a PostgreSQL database.
    const folders = collectMigrationFolders(migRoot, ['sqlite'])
    expect(folders).toEqual([
      '20260602205447_icy_northstar',
      '20260714085939_absurd_zaran',
      '20260830063526_perpetual_karma',
    ])
  })

  test('collects the sqlite dialect when rooted at it directly', () => {
    expect(collectMigrationFolders(join(migRoot, 'sqlite'))).toEqual([
      '20260602205456_mute_cassandra_nova',
      '20260830063505_jazzy_karma',
    ])
  })

  test('ignores snapshot.json — only migration.sql is a migration', () => {
    // Snapshots are drizzle-kit generate inputs. Embedding them would bloat the
    // binary by ~300 KB each for a file the runtime migrator never opens.
    const folders = collectMigrationFolders(migRoot, ['sqlite'])
    expect(folders).toHaveLength(3)
    expect(folders.every((f) => !f.endsWith('.json'))).toBe(true)
  })

  test('sorts by localeCompare, matching drizzle apply order', () => {
    // The manifest key order IS the apply order, so a sort that disagrees with
    // `readMigrationFiles` would embed a correct set in the wrong sequence.
    const folders = collectMigrationFolders(migRoot, ['sqlite'])
    expect(folders).toEqual([...folders].toSorted((a, b) => a.localeCompare(b)))
  })

  test('THROWS on a migration.sql nested deeper than drizzle can read', () => {
    // drizzle's reader is strictly one level deep. A deeper file would be
    // embedded under a key the runtime never resolves — a migration that ships
    // but can never apply. Failing the build is the only safe outcome.
    const deepRoot = mkdtempSync(join(tmpdir(), 'sovrium-embed-deep-'))
    try {
      mkdirSync(join(deepRoot, 'a', '20260602205447_icy_northstar'), { recursive: true })
      writeFileSync(join(deepRoot, 'a', '20260602205447_icy_northstar', 'migration.sql'), '-- x\n')
      expect(() => collectMigrationFolders(deepRoot)).toThrow(/unreadable depth/)
    } finally {
      rmSync(deepRoot, { recursive: true, force: true })
    }
  })
})

const manifestText = (): Promise<string> =>
  Bun.file(
    join(PROJECT_ROOT, 'src/infrastructure/assets/embedded-static-assets.generated.ts')
  ).text()

/** `MIGRATION_FILES.<dialect>.migrations` keys, read out of the committed manifest. */
const manifestKeys = async (dialect: 'pg' | 'sqlite'): Promise<readonly string[]> => {
  const text = await manifestText()
  const block = text.match(
    new RegExp(`\\n  ${dialect}: \\{\\n    migrations: \\{\\n([\\s\\S]*?)\\n    \\},`)
  )
  expect(block).not.toBeNull()
  return [...(block?.[1] ?? '').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1] as string)
}

/** Migration folders actually on disk, via the generator's own walk. */
const diskFolders = (dir: string, exclude: readonly string[] = []): readonly string[] =>
  collectMigrationFolders(join(PROJECT_ROOT, dir), exclude)

describe('committed manifest — migration set', () => {
  test('embeds no journal — v1 throws when it finds one', () => {
    // This is the assertion that keeps a compiled binary bootable. It is a
    // whole-file check on purpose: a journal field beside `migrations` would show
    // the word anywhere in the file.
    return manifestText().then((text) => {
      expect(text).not.toContain('_journal.json')
      expect(text).not.toMatch(/^\s*journal:/m)
    })
  })

  test('embeds no snapshot.json', async () => {
    expect(await manifestText()).not.toContain('snapshot.json')
  })

  test('pg keys match the pg folders on disk, excluding the sqlite sibling', async () => {
    expect(await manifestKeys('pg')).toEqual(diskFolders('drizzle', ['sqlite']))
  })

  test('sqlite keys match the sqlite folders on disk', async () => {
    expect(await manifestKeys('sqlite')).toEqual(diskFolders('drizzle/sqlite'))
  })

  test('the pg and sqlite key sets are disjoint', async () => {
    // The two dialects are generated independently and their names never
    // collide by construction; an overlap means the recursive walk absorbed one
    // set into the other, which is the SQLite-DDL-on-Postgres failure.
    const pg = new Set(await manifestKeys('pg'))
    const overlap = (await manifestKeys('sqlite')).filter((k) => pg.has(k))
    expect(overlap).toEqual([])
  })

  test('every key is a bare folder name, never a filename', async () => {
    // The key IS `__drizzle_migrations.name`. A `.sql` suffix here means the v0
    // flat layout leaked back and every row would be recorded under a name
    // drizzle never produces.
    const keys = [...(await manifestKeys('pg')), ...(await manifestKeys('sqlite'))]
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(key).toMatch(/^\d{14}_[a-z0-9_]+$/)
      expect(key.endsWith('.sql')).toBe(false)
      expect(key).not.toContain('/')
    }
  })

  test('every embedded import points at a migration.sql', async () => {
    const text = await manifestText()
    const drizzleImports = [
      ...text.matchAll(/^import _a\d+ from '\.\.\/\.\.\/\.\.\/(drizzle\/[^']+)'/gm),
    ].map((m) => m[1] as string)
    expect(drizzleImports.length).toBe(
      diskFolders('drizzle', ['sqlite']).length + diskFolders('drizzle/sqlite').length
    )
    for (const path of drizzleImports) {
      expect(path.endsWith('/migration.sql')).toBe(true)
    }
  })
})

/**
 * The design-system sample-media family.
 *
 * WHY THIS EXISTS
 *
 * The repository ignores `*.mp3` and `*.webm` outright — media recordings are
 * never committed — and re-includes exactly one folder with two ANCHORED
 * negations, `!src/admin/assets/samples/*.webm` and `…/*.mp3`. Anchored means
 * matched from the `.gitignore`'s own directory, so a negation can only fire
 * against a repo-root-relative path. Matched against a bare basename, two of the
 * three samples would fall to the unanchored `*.mp3` / `*.webm` and vanish. (The
 * template walk holds the same rule: see "collectTemplateFiles — anchored rules
 * agree with git".)
 *
 * What makes that worth a test rather than a comment is where it surfaces. Dev
 * mode never reads this manifest — it serves the files off disk — so a short
 * family produces a green generator, a green drift check (it regenerates from
 * the same tree and compares like with like), green specs, and three media
 * specimens that 404 in the compiled binary only.
 */
describe('collectSampleFiles — the design-system sample media', () => {
  const SAMPLES_ROOT = join(PROJECT_ROOT, 'src/admin/assets/samples')

  const sampleNames = (): readonly string[] =>
    collectSampleFiles(SAMPLES_ROOT).map((abs) => relative(SAMPLES_ROOT, abs))

  test('collects all three samples despite the blanket media ignore', () => {
    // THE trap test. `.avif` is not ignored at all, so it would survive any
    // implementation; the other two are the ones that prove the anchored
    // negations are being honoured.
    expect(sampleNames()).toEqual(['sample-chime.mp3', 'sample-motion.webm', 'sample-still.avif'])
  })

  test('excludes the README that documents how they were synthesised', () => {
    // It is prose about an ffmpeg graph, not something the console serves.
    expect(sampleNames()).not.toContain('README.md')
  })

  test('THROWS when the folder yields nothing', () => {
    // The detector for both ways this family can silently empty: the negations
    // being tidied out of `.gitignore`, and the walk reverting to root-relative
    // matching. Shipping an empty family is the failure; failing the build is
    // the only place it is cheap to see.
    const empty = mkdtempSync(join(tmpdir(), 'sovrium-embed-samples-'))
    try {
      writeFileSync(join(empty, 'README.md'), '# only prose\n')
      expect(() => collectSampleFiles(empty)).toThrow(/No design-system sample media/)
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  test('THROWS on a subdirectory rather than flattening it away', () => {
    // Keys are basenames and the route is flat, so a nested file would be
    // embedded under a key that collides with its sibling or never resolves.
    const nested = mkdtempSync(join(tmpdir(), 'sovrium-embed-samples-nested-'))
    try {
      mkdirSync(join(nested, 'motion'), { recursive: true })
      writeFileSync(join(nested, 'motion', 'clip.avif'), 'x')
      expect(() => collectSampleFiles(nested)).toThrow(/Unexpected subdirectory/)
    } finally {
      rmSync(nested, { recursive: true, force: true })
    }
  })

  test('returns a deterministic list across repeated calls', () => {
    expect(sampleNames()).toEqual(sampleNames())
  })
})

describe('committed manifest — design-system samples', () => {
  test('every sample on disk has an embedded import in the manifest', async () => {
    const text = await manifestText()
    for (const abs of collectSampleFiles(join(PROJECT_ROOT, 'src/admin/assets/samples'))) {
      const name = relative(join(PROJECT_ROOT, 'src/admin/assets/samples'), abs)
      expect(text).toContain(`'../../../src/admin/assets/samples/${name}' with { type: 'file' }`)
    }
  })

  test('the manifest keys them by bare basename', async () => {
    const text = await manifestText()
    const block = text.match(/export const DESIGN_SYSTEM_SAMPLE_FILES = \{\n([\s\S]*?)\n\}/)
    expect(block).not.toBeNull()
    const keys = [...(block?.[1] ?? '').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1] as string)
    // The key is the last segment of `/assets/design-system/<file>`, so a
    // directory component here would make the route unservable.
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(key).not.toContain('/')
  })
})

/**
 * The brand marks — the one family keyed UNIT-QUALIFIED rather than by
 * basename, and the only one whose served names are not its file names.
 *
 * `assets/logo/` holds one directory per business unit and all four hold files
 * of the SAME names, so a basename key would collide four ways — the collision
 * the flat sample collector throws on a subdirectory to avoid. The files keep
 * the brand kit's names (`mark.svg`, `mark-dark.svg`); the served names
 * (`mark-light-outline.svg`, `mark-dark-outline.svg`) are the addresses the
 * released binaries' sign-in page asks for.
 */
describe('collectBrandMarkFiles — the marks the console draws itself with', () => {
  const LOGO_ROOT = join(PROJECT_ROOT, 'assets/logo')

  /** `[key, file]` pairs, the file relative to the logo root. */
  const marks = (root: string = LOGO_ROOT): readonly (readonly [string, string])[] =>
    collectBrandMarkFiles(root).map(({ key, path }) => [
      key,
      relative(root, path).split(sep).join('/'),
    ])

  const markKeys = (): readonly string[] => marks().map(([key]) => key)

  /** A synthetic `assets/logo/`-shaped tree holding every kind of file the real one does. */
  const syntheticLogoRoot = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-embed-brand-'))
    writeFileSync(join(root, 'README.md'), '')
    for (const unit of ['sovrium', 'partner']) {
      mkdirSync(join(root, unit, 'favicons'), { recursive: true })
      for (const file of [
        'avatar.svg',
        'lockup-dark.svg',
        'lockup-light.svg',
        'mark-dark.svg',
        'mark.svg',
        'favicons/favicon.svg',
      ]) {
        writeFileSync(join(root, unit, file), '<svg/>')
      }
    }
    return root
  }

  test('keys are unit-qualified, never bare basenames', () => {
    // The whole reason this family cannot reuse the sample collector.
    const keys = markKeys()
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(key).toMatch(/^[a-z]+\/mark-(light|dark)-outline\.svg$/)
  })

  test('collects the marks the console names by absolute path', () => {
    expect(markKeys()).toContain('sovrium/mark-light-outline.svg')
    expect(markKeys()).toContain('sovrium/mark-dark-outline.svg')
  })

  test('each address answers with its ground’s file, and nothing else is taken', () => {
    // A swapped pair satisfies every status check and paints an ink square on a
    // dark console. The exact list is also what keeps lockups, avatars and
    // favicons out of the binary.
    const root = syntheticLogoRoot()
    try {
      expect(marks(root)).toEqual([
        ['partner/mark-dark-outline.svg', 'partner/mark-dark.svg'],
        ['partner/mark-light-outline.svg', 'partner/mark.svg'],
        ['sovrium/mark-dark-outline.svg', 'sovrium/mark-dark.svg'],
        ['sovrium/mark-light-outline.svg', 'sovrium/mark.svg'],
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('THROWS when the marks the console needs are absent', () => {
    // The detector for a rename or a move. Without it the family empties
    // quietly and the binary ships a sign-in card whose brand is a broken-image
    // box — visible only once compiled, since a checkout and a binary read the
    // same manifest and dev never notices a family that is merely short.
    const empty = mkdtempSync(join(tmpdir(), 'sovrium-embed-brand-empty-'))
    try {
      mkdirSync(join(empty, 'sovrium'), { recursive: true })
      writeFileSync(join(empty, 'sovrium', 'lockup-light.svg'), '<svg/>')
      expect(() => collectBrandMarkFiles(empty)).toThrow(/Brand mark\(s\) missing/)
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  test('returns a deterministic list across repeated calls', () => {
    expect(markKeys()).toEqual(markKeys())
  })
})

describe('committed manifest — brand marks', () => {
  test('every collected mark has an embedded import in the manifest', async () => {
    const text = await manifestText()
    const root = join(PROJECT_ROOT, 'assets/logo')
    for (const { path } of collectBrandMarkFiles(root)) {
      const file = relative(root, path).split(sep).join('/')
      expect(text).toContain(`'../../../assets/logo/${file}' with { type: 'file' }`)
    }
  })

  test('the manifest keys them by <unit>/<file>', async () => {
    const text = await manifestText()
    const block = text.match(/export const BRAND_MARK_FILES = \{\n([\s\S]*?)\n\}/)
    expect(block).not.toBeNull()
    const keys = [...(block?.[1] ?? '').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1] as string)
    // The key IS the whole remainder of `/assets/brand/<unit>/<file>`, so a key
    // without its unit would be unservable — and would collide with its three
    // siblings besides.
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(key.split('/')).toHaveLength(2)
  })
})

describe('collectEngineGlyphFiles — the glyphs the engine paints through a mask', () => {
  const GLYPH_ROOT = join(PROJECT_ROOT, 'src/infrastructure/assets/glyphs')

  const withTree = (files: Readonly<Record<string, string>>, run: (root: string) => void) => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-engine-glyphs-'))
    try {
      for (const [name, body] of Object.entries(files)) {
        mkdirSync(join(root, name, '..'), { recursive: true })
        writeFileSync(join(root, name), body)
      }
      run(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('the real folder holds the four tone glyphs the toast stylesheet names', () => {
    const names = collectEngineGlyphFiles(GLYPH_ROOT).map((abs) => relative(GLYPH_ROOT, abs))
    expect(names).toEqual(['circle-check.svg', 'info.svg', 'octagon-x.svg', 'triangle-alert.svg'])
  })

  test('only .svg files are embedded, in name order', () => {
    withTree({ 'b.svg': '<svg/>', 'a.svg': '<svg/>', 'README.md': '# glyphs' }, (root) => {
      const names = collectEngineGlyphFiles(root, []).map((abs) => relative(root, abs))
      expect(names).toEqual(['a.svg', 'b.svg'])
    })
  })

  test('THROWS on a subdirectory: the route is flat', () => {
    withTree({ 'nested/a.svg': '<svg/>' }, (root) => {
      expect(() => collectEngineGlyphFiles(root, [])).toThrow(/Unexpected subdirectory/)
    })
  })

  test('THROWS when a required glyph is missing', () => {
    withTree({ 'a.svg': '<svg/>' }, (root) => {
      expect(() => collectEngineGlyphFiles(root, ['a.svg', 'b.svg'])).toThrow(
        /Engine glyph\(s\) missing.*b\.svg/
      )
    })
  })

  test('the committed manifest embeds every glyph under its basename', async () => {
    const text = await Bun.file(
      join(PROJECT_ROOT, 'src/infrastructure/assets/embedded-static-assets.generated.ts')
    ).text()
    for (const abs of collectEngineGlyphFiles(GLYPH_ROOT)) {
      const name = relative(GLYPH_ROOT, abs)
      expect(text).toContain(
        `'../../../src/infrastructure/assets/glyphs/${name}' with { type: 'file' }`
      )
    }
  })
})

describe('templateFontLicense — a template font ships only with its licence named', () => {
  test('a file that is not a font needs no licence', () => {
    expect(templateFontLicense('crm/public/logo.svg', {})).toBeUndefined()
  })

  test('a mapped font returns its licences/ file', () => {
    expect(
      templateFontLicense('x/public/fonts/a.woff2', { 'x/public/fonts/a.woff2': 'OFL-1.1-a.txt' })
    ).toBe('OFL-1.1-a.txt')
  })

  test('an unmapped font throws, for every font extension', () => {
    for (const ext of ['woff2', 'woff', 'ttf', 'otf']) {
      expect(() => templateFontLicense(`x/public/fonts/a.${ext}`, {})).toThrow(/has no licence/)
    }
  })

  test('every mapped licence file exists, and the committed manifest names it beside its font', async () => {
    const manifest = await Bun.file(
      join(PROJECT_ROOT, 'src/infrastructure/assets/embedded-static-assets.generated.ts')
    ).text()
    for (const [key, file] of Object.entries(TEMPLATE_FONT_LICENSES)) {
      expect(await Bun.file(join(PROJECT_ROOT, 'licenses', file)).exists()).toBe(true)
      const line = manifest
        .split('\n')
        .find((l) => l.trimStart().startsWith(`${JSON.stringify(key)}:`))
      expect(line).toEndWith(`, // licenses/${file}`)
    }
  })
})
