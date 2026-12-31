# Laws of Software Engineering

A reference catalog of named laws, principles, heuristics, and biases that recur across software engineering. Documented here so Claude Code agents (and humans) can cite them when reviewing code, designing architecture, estimating work, or deciding between options.

**Source**: https://lawsofsoftwareengineering.com (catalog of 56 laws as of 2026-04-26)

## How to use this folder

- **One file per law**, kebab-case slugs (e.g., `conways-law.md`, `pareto-principle.md`).
- Files are intentionally short (20-40 lines) so they can be imported on-demand via `@docs/architecture/laws/<slug>.md` without bloating context.
- Each file is structured identically: tagline, attribution, statement, when-it-applies, examples (Sovrium-relevant where natural), related laws, "how agents should apply this".
- **Do not auto-import the whole folder.** Import only the law you need to cite for a specific decision or review.

## How agents should consult these laws

When making non-trivial choices, an agent should ask: "Is there a named law that governs this trade-off?" If yes, import that file and cite it in the recommendation. Examples:

| Situation                                             | Laws to consult                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| Code review — does this change duplicate logic?       | `dry-principle.md`, `boy-scout-rule.md`                                   |
| Code review — is this abstraction premature?          | `yagni.md`, `premature-optimization.md`, `kiss-principle.md`              |
| Architecture decision — should we split this service? | `conways-law.md`, `galls-law.md`, `tesler-law.md`                         |
| Refactor — is the coupling too tight?                 | `law-of-demeter.md`, `solid-principles.md`                                |
| API design — should we add this endpoint?             | `hyrums-law.md`, `postels-law.md`, `principle-of-least-astonishment.md`   |
| Estimation — why does this feel rushed?               | `hofstadters-law.md`, `ninety-ninety-rule.md`, `parkinsons-law.md`        |
| Performance — should we optimize now?                 | `premature-optimization.md`, `amdahls-law.md`, `pareto-principle.md`      |
| Distributed systems trade-offs                        | `cap-theorem.md`, `fallacies-of-distributed-computing.md`                 |
| Testing strategy                                      | `testing-pyramid.md`, `pesticide-paradox.md`, `linus-law.md`              |
| Adding a metric/KPI                                   | `goodharts-law.md`, `gilbs-law.md`                                        |
| Reviewing a "second version" rewrite                  | `second-system-effect.md`, `lindy-effect.md`                              |
| Team/process discussion                               | `brooks-law.md`, `conways-law.md`, `dunbars-number.md`, `bus-factor.md`   |
| Debugging frustration                                 | `kernighans-law.md`, `hanlons-razor.md`, `murphys-law.md`                 |
| Pushing back on hype                                  | `hype-cycle-amaras-law.md`, `lindy-effect.md`, `dunning-kruger-effect.md` |

## Index by category

### Teams (9)

- [Conway's Law](conways-law.md) — Systems mirror the communication structure of the org that built them.
- [Brooks's Law](brooks-law.md) — Adding people to a late project makes it later.
- [Dunbar's Number](dunbars-number.md) — Cognitive limit of ~150 stable relationships.
- [Ringelmann Effect](ringelmann-effect.md) — Individual productivity drops as group size grows.
- [Price's Law](prices-law.md) — Square root of contributors do half the work.
- [Putt's Law](putts-law.md) — Those who understand tech don't manage it; managers don't understand it.
- [Peter Principle](peter-principle.md) — People rise to their level of incompetence.
- [Bus Factor](bus-factor.md) — Min team members whose loss tanks the project.
- [Dilbert Principle](dilbert-principle.md) — Companies promote the incompetent to limit damage.

### Planning (6)

- [Premature Optimization](premature-optimization.md) — Premature optimization is the root of all evil.
- [Parkinson's Law](parkinsons-law.md) — Work expands to fill the time available.
- [Ninety-Ninety Rule](ninety-ninety-rule.md) — The last 10% takes another 90% of the time.
- [Hofstadter's Law](hofstadters-law.md) — It always takes longer than you expect, even accounting for this law.
- [Goodhart's Law](goodharts-law.md) — When a measure becomes a target, it stops being a good measure.
- [Gilb's Law](gilbs-law.md) — Anything you need to quantify can be measured better than not measuring it.

### Architecture (9)

- [Hyrum's Law](hyrums-law.md) — All observable behaviors of your API will be depended on.
- [Gall's Law](galls-law.md) — Complex systems that work evolved from simple systems that worked.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — All non-trivial abstractions leak.
- [Tesler's Law](teslers-law.md) — Inherent complexity can be shifted, not eliminated.
- [CAP Theorem](cap-theorem.md) — Pick two: consistency, availability, partition-tolerance.
- [Second-System Effect](second-system-effect.md) — Successful v1 begets bloated v2.
- [Fallacies of Distributed Computing](fallacies-of-distributed-computing.md) — Eight false assumptions about distributed systems.
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — Changing a complex system always surprises you.
- [Zawinski's Law](zawinskis-law.md) — Every program expands until it can read mail.

### Quality (11)

- [Boy Scout Rule](boy-scout-rule.md) — Leave the code better than you found it.
- [Murphy's Law](murphys-law.md) — Anything that can go wrong, will.
- [Postel's Law](postels-law.md) — Be conservative in output, liberal in input.
- [Broken Windows Theory](broken-windows-theory.md) — Don't leave bad code unrepaired; it normalizes more bad code.
- [Technical Debt](technical-debt.md) — Everything that slows future development counts as debt.
- [Linus's Law](linus-law.md) — Given enough eyeballs, all bugs are shallow.
- [Kernighan's Law](kernighans-law.md) — Debugging is twice as hard as writing the code.
- [Testing Pyramid](testing-pyramid.md) — Many fast unit tests, fewer integration, few UI.
- [Pesticide Paradox](pesticide-paradox.md) — Repeated tests find fewer bugs over time.
- [Lehman's Laws](lehmans-laws.md) — Software that models reality must keep evolving or decay.
- [Sturgeon's Law](sturgeons-law.md) — 90% of everything is crap.

### Scale (3)

- [Amdahl's Law](amdahls-law.md) — Parallel speedup is capped by the serial fraction.
- [Gustafson's Law](gustafsons-law.md) — Scaling the problem unlocks more parallel speedup.
- [Metcalfe's Law](metcalfes-law.md) — Network value scales with users squared.

### Design (6)

- [YAGNI](yagni.md) — You aren't gonna need it.
- [DRY](dry-principle.md) — Don't repeat yourself; one source of truth per concept.
- [KISS](kiss-principle.md) — Keep it simple, stupid.
- [SOLID](solid-principles.md) — Five OO design principles for maintainable code.
- [Law of Demeter](law-of-demeter.md) — Talk only to your immediate friends.
- [Principle of Least Astonishment](principle-of-least-astonishment.md) — Behave the way users expect.

### Decisions & Cognitive Biases (12)

- [Dunning-Kruger Effect](dunning-kruger-effect.md) — Less knowledge, more confidence.
- [Hanlon's Razor](hanlons-razor.md) — Don't attribute to malice what stupidity explains.
- [Occam's Razor](occams-razor.md) — Prefer the simpler explanation.
- [Sunk Cost Fallacy](sunk-cost-fallacy.md) — Past investment isn't a reason to keep investing.
- [The Map Is Not the Territory](map-is-not-the-territory.md) — Models aren't reality.
- [Confirmation Bias](confirmation-bias.md) — Favoring evidence that supports prior beliefs.
- [Hype Cycle & Amara's Law](hype-cycle-amaras-law.md) — Overestimate short-term, underestimate long-term impact.
- [Lindy Effect](lindy-effect.md) — Older tech is more likely to keep being used.
- [First Principles Thinking](first-principles-thinking.md) — Decompose to fundamentals; rebuild from there.
- [Inversion](inversion.md) — Work backward from the failure mode.
- [Pareto Principle (80/20)](pareto-principle.md) — 20% of causes drive 80% of effects.
- [Cunningham's Law](cunninghams-law.md) — Best way to get the right answer is to post the wrong one.

## Total: 56 laws

## Conventions for adding new laws

- File name: kebab-case slug, no numeric prefix.
- Required sections: **Tagline** (1 line), **Attribution**, **What it says**, **When it applies / when it does not**, **Examples** (Sovrium-relevant if natural), **Related laws** (cross-link), **How agents should apply this**.
- Keep each file under ~50 lines. Brevity is the point — agents will read the whole file when they import it.
- Add the new law to the category index above and update the total count.
