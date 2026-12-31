# The review report

## Sections

1. **Summary**: the agent's purpose and current state in a few lines, with its prompt and
   description sizes (characters, as `check-instruction-budget.ts` measures them).
2. **Issues identified**: one per finding, with the line number, the quoted text, the rule or fact
   it contradicts (with its path) and its severity (blocking: wrong routing, a write outside the
   agent's surface, a lost hard stop or authority statement, a full-suite E2E permission; major:
   a stale path, command or rule, a restated procedure; minor: wording, size).
3. **Recommendations**: an actionable fix per issue. When there are real alternatives, give the
   options with their trade-offs and say which you recommend.
4. **Command and skill opportunities**: procedures that would be better as a skill (reusable,
   used on some runs, more than a few lines), lookups that would be better as a command, and the
   binding line each would leave behind. A new skill's shape is `repo-toolchain-architect`'s call;
   its prose is the surface owner's.
5. **Updated configuration**: the proposed file, or the exact replacements, valid Markdown with
   YAML frontmatter.
6. **Rationale**: why each change makes the agent route, act or fail better.
7. **Routing check** (whenever a description changed): the table below.
8. **Open questions for the maintainer**: anything that would add or change a standing ruling. A
   proposal from another agent is reported here, never written into a prompt as a ruling.

## Routing-check table

| Request (as a person would type it)     | Expected owner                        | Descriptions it matches                        | Verdict                             |
| --------------------------------------- | ------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| "The theme specs are red, implement it" | `spec-implementer`                    | `spec-implementer`                             | ok                                  |
| "This regression spec is flaky, fix it" | `spec-implementer` (attributes first) | `spec-implementer`, `repo-toolchain-architect` | ambiguous: sharpen RTA's "Not here" |

Eight to twelve rows: two or three the agent must take, and one per neighbour whose territory
touches it. Any "ambiguous" row ends in a description edit, and the table is re-read after it.

## After the edit (in the hand-back)

Per agent: prompt characters before → after, sections removed, binding lines kept, pointer lines
added, anything from a removal list not removed and why; the files copied in by adopt; the
predict-clobber result; each gate's own output line; the commit SHAs.

## Success criteria

- Frontmatter parses; `name:` and the filename are byte-identical; there is no `memory:` key.
- Every description routes the sample requests to the right owner, with no ambiguous row left.
- Every prompt is specific and current: no stale path, command, gate or ruling.
- No two agents own the same surface; every hand-off is two-sided.
- Every recommendation is actionable and ranked; the maintainer understands every proposed change
  before approving it.
