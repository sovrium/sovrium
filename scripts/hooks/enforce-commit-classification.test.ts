/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { classify, decideCommit, readCommit } from './enforce-commit-classification'

/**
 * The set-up runs `git`, and a test against a real repository runs up to 20 commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

describe('classify', () => {
  test('denies a staged set mixing product and non-product paths', () => {
    expect(classify(['src/a.ts', 'scripts/quality/b.ts'], 'chore: x').kind).toBe('deny')
    expect(classify(['desktop/a.ts', 'CLAUDE.md'], 'fix(desktop): x').kind).toBe('deny')
    expect(classify(['Dockerfile', '.github/workflows/a.yml'], 'chore: x').kind).toBe('deny')
  })

  test('lets specs/ move with the src/ or desktop/ it covers', () => {
    expect(classify(['src/a.ts', 'specs/tables/a.spec.ts'], 'fix(tables): x').kind).toBe('allow')
    expect(classify(['desktop/src/a.ts', 'specs/desktop/a.spec.ts'], 'feat(desktop): x').kind).toBe(
      'allow'
    )
    expect(classify(['scripts/build/a.ts', 'specs/a.spec.ts'], 'chore: x').kind).toBe('deny')
  })

  test('denies a bumping type with no product path', () => {
    for (const subject of ['feat: x', 'fix(hooks): x', 'perf!: x', 'feat(a)!: x']) {
      expect(classify(['scripts/hooks/a.ts'], subject).kind).toBe('deny')
    }
  })

  test('allows consistent commits and never polices release commits', () => {
    expect(classify(['src/a.ts'], 'feat(tables): x').kind).toBe('allow')
    expect(classify(['scripts/hooks/a.ts'], 'chore(hooks): x').kind).toBe('allow')
    expect(classify(['package.json', 'src/a.ts'], 'release: publish').kind).toBe('allow')
    expect(classify(['package.json', 'src/a.ts'], 'chore(release): 1.2.3').kind).toBe('allow')
    expect(classify(['scripts/a.ts'], undefined).kind).toBe('allow')
  })

  test('the denial names the paths and the way out', () => {
    const decision = classify(['src/a.ts', 'docs/b.md'], 'chore: x')
    expect(decision.reason).toContain('src/a.ts')
    expect(decision.reason).toContain('docs/b.md')
    expect(decision.reason).toContain('git restore --staged')
  })
})

const w = (...xs: string[]) => xs.map((text) => ({ text, dynamic: false }))
const none = () => undefined

describe('readCommit', () => {
  test('reads -m, -m<inline>, --message=, a cluster and -F', () => {
    expect(readCommit(w('-m', 'feat: a', '-m', 'body'), '/r', none).subject).toBe('feat: a')
    expect(readCommit(w('--message=fix: b'), '/r', none).subject).toBe('fix: b')
    expect(readCommit(w('-sm', 'perf: c'), '/r', none).subject).toBe('perf: c')
    expect(
      readCommit(w('-F', 'msg.txt'), '/r', (p) =>
        p === '/r/msg.txt' ? '\nchore: d\n\nbody' : undefined
      ).subject
    ).toBe('chore: d')
  })

  test('reads a here-document message', () => {
    const word = { text: "$(cat <<'EOF'\nfeat: e\n\nbody (with parens)\nEOF\n)", dynamic: true }
    expect(readCommit([{ text: '-m', dynamic: false }, word], '/r', none).subject).toBe('feat: e')
  })

  test('marks -a, pathspecs, --amend and an unreadable -F', () => {
    expect(readCommit(w('-am', 'x'), '/r', none).unprovable).toBe(true)
    expect(readCommit(w('-m', 'x', 'src/a.ts'), '/r', none).unprovable).toBe(true)
    expect(readCommit(w('--amend', '--no-edit'), '/r', none).unprovable).toBe(true)
    expect(readCommit(w('-F', 'missing'), '/r', none)).toEqual({
      subject: undefined,
      unprovable: false,
    })
  })
})

describe('decideCommit against a real repository', () => {
  let root = ''
  const git = (args: readonly string[]): void => {
    const proc = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'ignore', stderr: 'pipe' })
    if (proc.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString()}`)
  }
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-commit-guard-')))
    git(['init', '-b', 'main'])
    mkdirSync(join(root, 'src'))
    mkdirSync(join(root, 'scripts'))
    writeFileSync(join(root, 'src', 'a.ts'), 'a\n')
    writeFileSync(join(root, 'scripts', 'b.ts'), 'b\n')
    writeFileSync(join(root, 'msg.txt'), 'feat: from a file\n')
  })
  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  test('replays `git add` of the same command before judging', () => {
    expect(
      decideCommit('git add src/a.ts scripts/b.ts && git commit -m "chore: x"', root).kind
    ).toBe('deny')
    expect(decideCommit('git add scripts/b.ts && git commit -m "chore: x"', root).kind).toBe(
      'allow'
    )
    expect(decideCommit('git add scripts/b.ts && git commit -m "feat: x"', root).kind).toBe('deny')
    expect(decideCommit('git add scripts/b.ts && git commit -F msg.txt', root).kind).toBe('deny')
  })

  test('reads the index of the repository the commit runs in', () => {
    git(['add', 'src/a.ts'])
    expect(decideCommit('git commit -m "fix(tables): x"', root).kind).toBe('allow')
    expect(decideCommit(`git -C ${root} commit -m "docs: x"`, '/').kind).toBe('allow')
    expect(
      decideCommit(`cd ${root} && git add scripts/b.ts && git commit -m "fix: x"`, '/').kind
    ).toBe('deny')
    git(['reset', '-q'])
  })

  test('passes what it cannot prove', () => {
    expect(decideCommit('git add -p && git commit -m "feat: x"', root).kind).toBe('allow')
    expect(decideCommit('git commit -am "feat: x"', root).kind).toBe('allow')
    expect(decideCommit('git add $F && git commit -m "feat: x"', root).kind).toBe('allow')
    expect(decideCommit('git status', root).kind).toBe('allow')
  })
})

describe('decideCommit during a merge', () => {
  let root = ''
  const git = (args: readonly string[], allowFail = false): void => {
    const proc = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'ignore', stderr: 'pipe' })
    if (proc.exitCode !== 0 && !allowFail) {
      throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString()}`)
    }
  }
  const write = (path: string, text: string): void => writeFileSync(join(root, path), text)
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-commit-guard-merge-')))
    git(['init', '-q', '-b', 'main'])
    git(['config', 'user.email', 'census@example.test'])
    git(['config', 'user.name', 'Census'])
    mkdirSync(join(root, 'src'))
    mkdirSync(join(root, 'docs'))
    write('src/a.ts', 'base\n')
    write('docs/b.md', 'base\n')
    git(['add', '.'])
    git(['commit', '-q', '-m', 'chore: base'])
    // The lane: a product change and a docs change, each its own commit.
    git(['checkout', '-q', '-b', 'lane'])
    write('src/a.ts', 'lane\n')
    git(['commit', '-q', '-am', 'fix(tables): lane'])
    write('docs/b.md', 'lane\n')
    git(['commit', '-q', '-am', 'docs: lane'])
    // Main moved the same product line: the merge stops on a conflict.
    git(['checkout', '-q', 'main'])
    write('src/a.ts', 'main\n')
    git(['commit', '-q', '-am', 'fix(tables): main'])
    git(['merge', '--no-ff', 'lane'], true)
    write('src/a.ts', 'resolved\n')
  })
  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  test('the staged set of the merge mixes both sides', () => {
    const staged = Bun.spawnSync(['git', 'diff', '--cached', '--name-only'], { cwd: root })
    expect(staged.stdout.toString()).toContain('docs/b.md')
  })

  test('concluding with the merge message is allowed', () => {
    expect(decideCommit('git add src/a.ts && git commit --no-edit', root).kind).toBe('allow')
    expect(decideCommit('git add src/a.ts && git commit', root).kind).toBe('allow')
    expect(
      decideCommit('git add src/a.ts && git commit -m "Merge branch \'lane\'"', root).kind
    ).toBe('allow')
  })

  test('a merge commit with a subject of its own is judged as before, and told how out', () => {
    const decision = decideCommit('git add src/a.ts && git commit -m "feat(tables): x"', root)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('git merge --continue')
    expect(decideCommit('git add src/a.ts && git commit -m "chore: resolve"', root).kind).toBe(
      'deny'
    )
  })

  test('an edited MERGE_MSG that no longer starts `Merge ` is judged', () => {
    const path = Bun.spawnSync(['git', 'rev-parse', '--git-path', 'MERGE_MSG'], { cwd: root })
    const file = join(root, path.stdout.toString().trim())
    const keep = readFileSync(file, 'utf8')
    writeFileSync(file, 'feat(tables): smuggled\n')
    try {
      expect(decideCommit('git add src/a.ts && git commit --no-edit', root).kind).toBe('deny')
    } finally {
      writeFileSync(file, keep)
    }
  })

  test('without MERGE_HEAD the same mixed set is refused', () => {
    git(['merge', '--abort'])
    write('src/a.ts', 'x\n')
    write('docs/b.md', 'x\n')
    expect(decideCommit('git add src/a.ts docs/b.md && git commit --no-edit', root).kind).toBe(
      'deny'
    )
  })
})
