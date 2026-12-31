/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  flattenSegments,
  gitInvocation,
  locateSegments,
  parseCommand,
  unwrapLaunchers,
} from './shell-command'

const keywords = (command: string) => parseCommand(command, '/home/u')?.map((s) => s.keywords)

const texts = (command: string) =>
  parseCommand(command, '/home/u')?.map((s) => s.words.map((w) => w.text))

describe('parseCommand', () => {
  test('splits on control operators and newlines', () => {
    expect(texts('a 1 && b || c; d | e & f\ng')).toEqual([
      ['a', '1'],
      ['b'],
      ['c'],
      ['d'],
      ['e'],
      ['f'],
      ['g'],
    ])
  })

  test('records the reserved words removed from a segment start, across a lone-keyword line', () => {
    expect(keywords('until grep -q x f; do sleep 1; done')).toEqual([['until'], ['do']])
    expect(keywords('until\n  test -f x\ndo\n  sleep 1\ndone')).toEqual([['until'], ['do']])
    expect(keywords('echo until; "while" x')).toEqual([[], []])
  })

  test('removes quotes and keeps quoted spaces in one word', () => {
    expect(texts(`echo "a b" 'c d' e\\ f`)).toEqual([['echo', 'a b', 'c d', 'e f']])
  })

  test('marks expansions, substitutions and globs as dynamic', () => {
    const words = parseCommand('rm $X "$(pwd)/a" `b` *.ts plain')![0]!.words
    expect(words.map((w) => w.dynamic)).toEqual([false, true, true, true, true, false])
  })

  test('reads redirections with their fd prefix, and leading assignments', () => {
    const [segment] = parseCommand('A=1 B=2 cmd x > out 2>> err &> both 2>&1')!
    expect(segment!.assignments.map((a) => a.name)).toEqual(['A', 'B'])
    expect(segment!.words.map((w) => w.text)).toEqual(['cmd', 'x'])
    expect(segment!.redirects.map((r) => [r.op, r.target.text])).toEqual([
      ['>', 'out'],
      ['2>>', 'err'],
      ['&>', 'both'],
      ['2>&', '1'],
    ])
  })

  test('skips a here-document body and keeps it on the redirect', () => {
    const segments = parseCommand("cat > f <<'EOF'\nline; rm -rf /\nEOF\necho done")!
    expect(segments.map((s) => s.words.map((w) => w.text))).toEqual([['cat'], ['echo', 'done']])
    expect(segments[0]!.redirects[1]!.heredoc).toBe('line; rm -rf /\n')
  })

  test('keeps a here-document inside $( ) as one dynamic word, apostrophes and parens included', () => {
    const segments = parseCommand(
      `git commit -m "$(cat <<'EOF'\nfeat: x (don't)\nEOF\n)" && echo ok`
    )!
    expect(segments).toHaveLength(2)
    expect(segments[0]!.words[3]!.dynamic).toBe(true)
  })

  test('expands a leading tilde', () => {
    expect(texts('cd ~/x')).toEqual([['cd', '/home/u/x']])
  })

  test('returns undefined for what it cannot read', () => {
    expect(parseCommand('echo "unterminated')).toBeUndefined()
    expect(parseCommand("echo 'unterminated")).toBeUndefined()
    expect(parseCommand('echo $(unbalanced')).toBeUndefined()
    expect(parseCommand('cat <<EOF\nno terminator')).toBeUndefined()
  })

  test('drops reserved words of compound commands', () => {
    expect(texts('if true; then rm a; fi')).toEqual([['true'], ['rm', 'a']])
  })
})

describe('unwrapLaunchers and flattenSegments', () => {
  test('strips env, caffeinate and nohup, collecting env assignments', () => {
    const [segment] = parseCommand('caffeinate -i env -u X Y=1 nohup bun test')!
    const { words, envAssignments } = unwrapLaunchers(segment!)
    expect(words.map((w) => w.text)).toEqual(['bun', 'test'])
    expect(envAssignments).toEqual(['Y'])
  })

  test('reads a static sh -c body in place', () => {
    expect(
      flattenSegments(`bash -lc "echo a > f && rm g"`)!.map((s) => s.words.map((w) => w.text))
    ).toEqual([
      ['echo', 'a'],
      ['rm', 'g'],
    ])
  })
})

const at = (command: string) =>
  locateSegments(parseCommand(command)!, '/start', (b, p) =>
    p.startsWith('/') ? p : `${b}/${p}`
  ).map((l) => l.cwd)

describe('locateSegments', () => {
  test('follows cd through && and ;', () => {
    expect(at('cd /w && touch a; cd sub && touch b')).toEqual(['/start', '/w', '/w', '/w/sub'])
  })

  test('undoes a subshell cd and loses track after a dynamic cd', () => {
    expect(at('(cd /w && touch a) && touch b && cd $X && touch c')).toEqual([
      '/start',
      '/start',
      '/w',
      '/start',
      '/start',
      undefined,
    ])
  })
})

const w = (s: string) => s.split(' ').map((text) => ({ text, dynamic: false }))

describe('gitInvocation', () => {
  test('follows -C, skips -c, finds the subcommand', () => {
    expect(gitInvocation(w('-C /p -c a=b commit -m x'), '/cwd')).toEqual({
      repo: '/p',
      sub: 'commit',
      rest: w('-m x'),
    })
    expect(gitInvocation(w('-C sub status'), '/cwd')?.repo).toBe('/cwd/sub')
  })
  test('refuses --git-dir / --work-tree', () => {
    expect(gitInvocation(w('--git-dir=/x status'), '/cwd')).toBeUndefined()
  })
})
