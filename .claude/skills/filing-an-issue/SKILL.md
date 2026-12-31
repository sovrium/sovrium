---
name: filing-an-issue
description: Use when about to file an issue on GitHub, or to add a later fact to an existing one - a bug found while working, a deferred finding, a follow-up, "seen again at vX.Y.Z". For the maintainer's agents; a contributor files from the GitHub form. Walks the maintainer's-go check, the security fork, the public-issue check, the dedupe and what each kind of hit means, the axes, the kind's form with its Agent brief, the scrub, and the `bun run issues:file` dry run before `--apply`. Not for triaging or relabelling existing issues (issue-triager's job).
argument-hint: '[<what the issue is about>]'
---

# Filing an issue

The binding half is `.claude/rules/issues.md`: what is a public issue (§1), the security fork (§2), the two
doors (§3). Read §1 and §2 there before step 2; this skill is how to carry them out. Every tracker
write goes through `bun run issues:file`, dry run first; never `gh issue create`, a raw API call or
an MCP create on `sovrium/sovrium`.

## 1. May you file at all?

**In a contributor's clone** (`bun run doctor` prints the role), this skill does not file. The person
files their own issue from the [form on GitHub](https://github.com/sovrium/sovrium/issues/new/choose):
`bun run issues:file` sends labels, and applying one needs triage rights they do not have. Help them:
make the security check of step 2 (a vulnerability is never an issue: `SECURITY.md`), search for a
duplicate (step 3), and draft the text of the form's fields for them to paste. Then stop.

**In the maintainer's**, filing needs the **maintainer's go** for this issue, unless you hold the one
standing authorisation: `release-manager`, for its deferred findings. Without either, stop at a
written draft and the dry run's output, and ask.

## 2. The security fork, then: is it a public issue?

- **Could an attacker use it** (a bypass, a leak, an injection, missing authorisation)? Then it is
  no issue, no comment and no commit message: a private draft security advisory.
  `bun run issues:file -- --kind security` prints the route. Stop here.
- **A host fault** (a runner machine, a forge, DNS, TLS, backups, a hosting machine): never through
  `issues:file`; report it to the maintainer with its evidence. No agent files it. Stop here.
- **Otherwise the rule's §1 table and tie-breakers decide.** Everything else about the engine is a
  public issue, its specs, docs, gates and scripts included. Rewrite it for a stranger first: the
  issue is complete on its own. What still needs a customer's situation or the company's own business
  after that is not an issue: file nothing, and tell the maintainer. **In doubt, do not file: ask.**

## 3. Dedupe

Search open AND closed issues first:
`gh issue list --repo sovrium/sovrium --state all --search "<words> in:title"`. For an engine crash,
search its `sig:<8 hex>`.

The dry run repeats the search and classifies every hit. What each class means for you:

| Hit | What it is | What you do |
| --- | --- | --- |
| **signature** | the same `[sig:<8 hex>]` | probably the same crash, not certainly: it is built from the error class and the top three in-repo frames, never the message, so two unrelated validation failures can share one. Compare the messages. Same: post your facts as a comment, `--apply --comment-on <N>` (N must be one of the open hits). Different: file new with `--new` |
| **near-identical** | the same title once case, punctuation and signature drop out, or a word-set Jaccard of 0.9 or more | read it. Same problem: comment on it (section 6). Different problem: file new with `--new`, and say why in the body |
| **unrelated** | anything else, however many words it shares | ignore it; "regression", "harness" or a version number are not evidence |

`--apply` alone always files a new issue; nothing is ever commented on by default.

## 4. Classify the axes

One Type (`Bug`, `Feature`, `Task`). One `domain:`: the `specs/` directory the behaviour lives
in, or `desktop`, `docs`, `toolchain`. For a Bug one `bug:` kind; for a Feature the form decides
the `feature:` kind (`feature-config-option`, `feature-engine-primitive`, `feature-recipe`). A
Feature that adds a primitive must say why the existing pieces cannot be composed.

## 5. Write the input

The input JSON's shape is the header of `scripts/dev/file-issue.ts`; the field ids are the kind's
form, `.github/ISSUE_TEMPLATE/<kind>.yml`. Write it to a scratch file.

- **Title**: one plain sentence a stranger understands.
- **Agent brief**, so the issue can be worked from its text alone: acceptance criteria as numbered
  Given/When/Then lines; the affected paths; the verification (CLI or HTTP steps a reader can run);
  out of scope; related issues. The script refuses empty acceptance criteria or verification.
- **`"status": "ready"`** only when all four of acceptance criteria, affected paths, verification
  and out of scope are written; the dry run refuses it otherwise, naming the field. Default is
  `status:needs-triage`.
- **Scrub as you write.** The script refuses anything shaped like a secret. The issue also carries
  no agent name, no customer or business context, and nothing the `Public Content` gate refuses in
  the tree (a private host or repository, a home path, a person's address, an advisory id). Name the
  spec file, the spec id or the document: the reader has the same tree.

## 6. Dry run, then apply

```bash
bun run issues:file -- --input <scratch>/issue.json             # dry run
bun run issues:file -- --input <scratch>/issue.json --apply     # with the go
```

Read the dry run whole: the rendered body, every scrub refusal (reword, never work around one),
every duplicate hit with its class. Fix and re-run until it prints what you mean to file.

**A later fact on an existing issue** ("Seen again while preparing vX.Y.Z", a new reproduction) is
a comment, never a second issue: write it to a Markdown file, then
`bun run issues:file -- --comment <N> --body-file <file>` (dry run) and `--apply`.
Comments carry a hidden marker and are posted once, so re-running an interrupted `--apply` is safe;
to say the same thing twice on purpose, change the text.

## Report

The §1 row or tie-breaker that decided it, the issue or comment URL, the
duplicate hits and what you did with each, and the status it was filed with. If you stopped for
the maintainer's go, the scratch path of the input and the dry run's output instead.
