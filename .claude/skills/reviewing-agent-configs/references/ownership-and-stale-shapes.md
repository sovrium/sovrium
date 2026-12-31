# Ownership and stale shapes

## Where ownership is decided

This file holds no copy of the ownership map. Check every write a prompt describes against the
canonical map:

- the R1 table in `CLAUDE.md` (`| Surface | Owning agent |`), loaded in every session;
- its long form with the per-row nuance, `docs/architecture/claude-md/agent-routing-and-worktrees.md`;
- the docs duties of the six agents bound by the documentation contract, `.claude/DOCS-SYNC.md`.

**Validation rule**: a prompt that writes into a surface its agent does not own is an ownership
violation, a one-line write included. Two agents own no directory, and their prompts must say so:
`issue-triager` (its writes are tracker writes; it has no `Edit`, and `Write` reaches only the
session scratchpad) and `release-manager` (the release process, plus the root `README.md`).

**Shared contracts** (`.claude/DOCS-SYNC.md` today) live in `.claude/`, not in
`docs/architecture/patterns/`, which documents how the product is built. A duty block in an agent
bound by a contract POINTS at it; an inlined copy is a finding.

## Stale-prose shapes to flag on sight

A shape named in order to forbid it is not a finding.

**Documentation (ADR-035, ADR-038).** The manual in `src/` IS the documentation; the website is a
derivative and never the place a fix is made. Flag:

- a prompt saying the docs live on the website (they live in `src/`);
- a prompt telling an agent to hand-edit or "fix" the generated English tree;
- a prompt that gives the MANUAL a paired `docs(website):` commit (the manual travels in the code's
  own commit, and the website is not in this repository to commit to);
- a prompt that still tells `spec-implementer` it never writes documentation;
- any prompt naming a folder, a spec tree, a preview script or a gate of a business app (the
  website included) as a live thing in THIS repository, or planning or writing into one from this
  checkout (each lives in its own repository).

The first three are the same error: treating the derivative as the source.

**The operator console's move (ADR-035 D3).** Flag a prompt that still places the console
in a top-level apps folder, and one that calls it `src/presentation/` **code**:
the second routes a config edit into the engine tree. A commit touching `src/admin/` is a
product-path commit that reaches the GitHub release notes; check the agent's commit-partition rule
says so. `product-surface-pilot`'s two halves under `src/` (the `src/admin/` config, and polish of
the existing chrome in `src/presentation/islands/admin/`) are a deliberate carve-out; a pilot
prompt that implements a feature, adds an endpoint or refactors `src/` in either half is an
ownership violation.

**ADR-045 (shadcn as the design system).** Flag a prompt that teaches the brand tiers T1–T4 or the
T2 lock, tells an agent to read a console or template `BRAND.md`, treats the console's `design.ts`
as a palette to tune, cites ADR-024 as design authority, or names the `sovrium-design` skill. The
console declares no `design` of its own and inherits the host's, sizes included (DEC-1689); a prompt giving it a scale-only `design` or the DEC-1300 test "a
child could use it" is stale. The only surviving doctrine is copy (`voice-and-microcopy.md`).

**Impeccable.** Flag a prompt that names or spawns an `impeccable-*`
sub-agent, runs `/impeccable document` or hand-edits `DESIGN.md`'s token front matter, lets
`animate`, `delight`, `overdrive` or a new-world verb (`new-work`, `craft`, `visualize`, `live`,
`generate`) touch a shipped surface, restates the pilot's verb table instead of pointing at it, or
treats an Impeccable score as an acceptance criterion or a ship gate.

**Product claims.** `product-specs-architect` is
the product owner, grounded in `docs/vision/VISION.md`, the ADRs and `docs/user-stories/`. Flag a
prompt that routes a claim elsewhere, cites a document outside this repository, or says an
unsupported claim "blocks" pending a verdict: an unsupported
claim is dropped or routed to `product-specs-architect`.

**Hosts.** No agent here fixes DNS or a machine: it reports the fault to the maintainer with the run
id and the log excerpt. Flag a prompt that hands off to a host-owning agent, SSHes to a host, or
states a host name, an address or a provider.

**One forge, one tracker.** The repository is public. CI, the tag, the release and the issues are on
GitHub (`docs/infrastructure/cicd/workflows.md`, `docs/infrastructure/release/release-script.md`,
ADR-048 A4). Flag:

- a step that publishes a copy of the tree: every push is public at once, so what must not be public
  is never committed;
- any other forge or tracker: a workflow folder, an API, MCP tools, or a `--tracker` value other than
  `github` (the script refuses it);
- a changelog other than `CHANGELOG.md`, which is generated and never edited by hand;
- a push of a `release:` commit straight to `main` with no green run on that commit first, or an
  agent approving the release environment (the maintainer does).

**The rule hooks.** Flag a prompt that tells an agent to run `bun run license` after
every new file (the license hook stamps a file written with `Write`; the command is for files created
another way), names the retired `/license` command, says only the rule forbids a direct Playwright
call, says `Bash` writes or a briefed sub-agent are unprotected, or tells an agent to set a
`SOVRIUM_DISABLE_*` escape hatch. The checks are in `checklists.md` § Hooks.

**Memory instructions.** No agent keeps project memory. Flag a `memory:` key, a
"## Memory" section, `MEMORY.md` or a path under `.claude/agent-memory/`, "save this to your
memory", "check your notes first", and a "Standing lessons" line that points at a note. Memory in the
sense of RAM, or a database in memory, is not a hit. `rg -n -i "memory|MEMORY\.md" .claude/agents`
finds them. The checks are in `checklists.md` § No project memory.

**What a public tree cannot say.** Flag a home path (`/Users/…`, `/home/…`: the primary
checkout is the first line of `git worktree list`), a person's name where the role is meant ("the
maintainer"), and the name of a private repository, host or customer: say what the reader needs
without it ("a separate repository"). `Public Content` holds the paths, hosts and repositories
against a baseline; it cannot see a name, so read for those.
