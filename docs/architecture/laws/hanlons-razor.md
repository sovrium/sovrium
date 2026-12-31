# Hanlon's Razor

> Never attribute to malice that which is adequately explained by stupidity or carelessness.

**Attribution**: Robert J. Hanlon, _Murphy's Law Book Two_ (1980). Similar formulations attributed to Goethe, Heinlein.

## What it says

When something goes wrong, the explanation is almost always inattention, mistake, or rushed work — not deliberate sabotage. Reaching for the malice explanation wastes social capital and usually points away from the real cause.

## When it applies

- Code review when you find baffling code (former author was tired/rushed, not malicious).
- Production incidents (operator error, not insider attack).
- Cross-team friction (different priorities, not deliberate obstruction).

## When it does NOT apply

- Genuine security incidents where adversary intent is the operating assumption.
- Repeated patterns that survive correction — at some point, "stupidity" is no longer adequate.

## Examples

- **Generic**: A teammate's PR breaks your tests. Hanlon's Razor says: they didn't run the right test command, they didn't see your code, they were under deadline pressure — not "they're trying to make me look bad."
- **Sovrium**: When `bun run quality` fails on a file you didn't change, suspect concurrent agent uncommitted work or a recent dependency upgrade before suspecting deliberate breakage. The concurrent-agent-safety rules in CLAUDE.md exist because of this dynamic.

## Related laws

- [Murphy's Law](murphys-law.md) — Hanlon's natural complement — accidents happen.
- [Occam's Razor](occams-razor.md) — same family — prefer simpler explanations.
- [Confirmation Bias](confirmation-bias.md) — once you suspect malice, you'll find evidence.

## How agents should apply this

When investigating bugs or failures, default to "what plausible mistake produced this?" before "what unusual condition / adversarial input?" When summarizing past code, describe choices charitably — "this was the simplest approach at the time" beats "this was wrong."
