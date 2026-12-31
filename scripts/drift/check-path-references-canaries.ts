/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The canaries of Path Reference Drift (`check-path-references.ts`): each a
 * probe the real extractor must flag or must stay silent on, with the
 * regression it guards. Split out of the check so the check stays under its
 * frozen length; the check runs them on every run, before reading the corpus.
 */

import type { Canary } from '../lib/drift/canaries'

export interface Probe {
  readonly text: string
  readonly file: string
}

export const CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'a backticked source path',
    input: { file: 'd.md', text: 'see `src/domain/models/app/tables/tables.ts` for the schema' },
    expect: 'flag',
    why: 'the backtick extractor stopped matching, so 7,103 prose mentions go unchecked',
  },
  {
    name: 'a markdown link target',
    input: { file: 'd.md', text: 'see [the schema](src/domain/models/app/tables/tables.ts)' },
    expect: 'flag',
    why: 'link targets stopped being read, and the 38 gate-visible references go unchecked',
  },
  {
    name: 'a path inside a fenced block is NOT a reference',
    input: { file: 'd.md', text: '```bash\ntouch `src/new/thing.ts`\n```' },
    expect: 'silent',
    why: 'the fence toggle broke, so every tutorial showing a file being created now fails',
  },
  {
    name: 'a line suffix is stripped',
    input: { file: 'd.md', text: 'at `src/index.ts:44-91`' },
    expect: 'flag',
    why: 'the `:NN-MM` strip broke and every cited line range reads as a dead path',
  },
  {
    name: 'a brace group expands',
    input: { file: 'd.md', text: '`src/domain/{models,errors}/index.ts`' },
    expect: 'flag',
    why: 'brace expansion broke, so a two-path reference is read as one impossible path',
  },
  {
    name: 'a path inside a generated block is NOT a reference',
    input: {
      file: 'r.md',
      text: '<!-- generated:begin t -->\n`src/domain/kernel/*/*.ts`\n<!-- generated:end t -->',
    },
    expect: 'silent',
    why: 'the generated-block skip broke, so every rendering of a TARGET policy row reports',
  },
  {
    name: 'extraction resumes after a generated block closes',
    input: {
      file: 'r.md',
      text: '<!-- generated:begin t -->\nx\n<!-- generated:end t -->\n`src/index.ts`',
    },
    expect: 'flag',
    why: 'the generated-block toggle never clears, so everything after the first block goes unread',
  },
  {
    name: 'prose with a slash is not a path',
    input: { file: 'd.md', text: 'the read/write split and the and/or case' },
    expect: 'silent',
    why: 'the top-level-directory anchor broke and ordinary prose reads as references',
  },
  {
    name: 'an ellipsis path-SHAPE is not a path',
    input: { file: 'd.md', text: 'a `src/…` or `scripts/…` path named in live prose' },
    expect: 'silent',
    why: 'the charset guard broke, and prose describing a path SHAPE reads as a dead path',
  },
  {
    name: 'a bare directory name is not a pointer',
    input: { file: 'd.md', text: 'under `src/` the law applies' },
    expect: 'silent',
    why: 'the minimum-length guard broke and every mention of the tree itself reports',
  },
  {
    name: 'prose NAMING a generated marker does not switch extraction off',
    input: {
      file: 'd.md',
      text: 'the `<!-- generated:begin -->` blocks are skipped, and so `src/index.ts` is not read',
    },
    expect: 'flag',
    why:
      'the generated-marker anchor went, so any document that documents this convention ' +
      'silences every reference after the sentence describing it — and stays green, because ' +
      'a reference the gate never reads cannot be reported broken',
  },
  {
    name: 'a longer fence CONTAINING a shorter marker does not end early',
    input: {
      file: 'd.md',
      text: '````md\n```\ninner\n```\n````\n`src/index.ts`',
    },
    expect: 'flag',
    why:
      'the CommonMark fence rule reverted to a boolean toggle, so a block quoting a fence ' +
      'inverts the state and everything after it goes unread — the shape that hid an entire ' +
      'security-checklist table behind a green gate',
  },
  {
    name: 'a fence whose info string carries a backtick does not open one',
    input: { file: 'd.md', text: '``` `a` and `b` ```\n`src/index.ts`' },
    expect: 'flag',
    why: 'the info-string rule went, so inline code spans read as fence openers',
  },
  {
    name: 'a layer-relative source file is a reference',
    input: { file: 'd.md', text: 'the fiber (`presentation/api/automations/gone.ts`)' },
    expect: 'flag',
    why:
      'the layer-relative form stopped being read, so a document that names a file without ' +
      'its src/ prefix keeps pointing at the old home after a move — the ADR-065 hole',
  },
  {
    name: 'a layer-relative DIRECTORY or prose fragment is not a reference',
    input: {
      file: 'd.md',
      text: 'the `domain/models/` tree and the `application/use-cases` layer',
    },
    expect: 'silent',
    why: 'the source-extension guard went, and sentence fragments naming a layer report as paths',
  },
  {
    name: 'a closing marker of a DIFFERENT character does not close',
    input: { file: 'd.md', text: '```\n~~~\n`src/index.ts`\n```' },
    expect: 'silent',
    why: 'the same-character rule went, so a tilde inside a backtick fence exposes its contents',
  },
]

/** The spec-comment extractor, driven by its own probes. */
export const SPEC_CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'a BARE path in a line comment',
    input: { file: 'a.spec.ts', text: '// see (src/domain/kernel/identity/mime-types.ts) for it' },
    expect: 'flag',
    why:
      'the bare-token extractor stopped matching, and the house style writes spec-comment paths ' +
      'unbackticked — 15 references no other gate reads go unchecked',
  },
  {
    name: 'a backticked path in a block comment',
    input: { file: 'a.spec.ts', text: '/**\n * `src/index.ts` is the root\n */' },
    expect: 'flag',
    why: 'block-comment continuation lines stopped being read, which is where spec prose lives',
  },
  {
    name: 'a path in CODE is not prose',
    input: { file: 'a.spec.ts', text: "expect(f).toBe('src/domain/gone.ts')" },
    expect: 'silent',
    why:
      'the comment scanner started reading code, so a fixture path or an assertion on a ' +
      'filename reports as a dead reference — and the rewriter would edit inside a string',
  },
  {
    name: 'a URL in a string does not open a comment',
    input: { file: 'a.spec.ts', text: "const u = 'http://x/src/domain/gone.ts'" },
    expect: 'silent',
    why: 'quote tracking broke, so the rest of every line holding a URL reads as prose',
  },
]
