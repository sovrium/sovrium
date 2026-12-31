# Cunningham's Law

> The best way to get the right answer on the Internet is not to ask a question, it's to post the wrong answer.

**Attribution**: Steven McGeady, attributing it to Ward Cunningham (creator of the wiki).

## What it says

People are more motivated to correct an error than to answer a question. Posting a wrong (but plausible) answer attracts experts who want to set the record straight; a polite question often gets ignored. Cynical but empirically reliable.

## When it applies

- Public technical forums, Stack Overflow, GitHub issues, mailing lists.
- Internal docs/specs — proposing a flawed design draws sharper review than asking "what should we do?"
- Code review — submitting a draft PR with an obvious flaw gets engagement.

## When it does NOT apply

- 1:1 conversations with experts who'll engage either way.
- Domains where being publicly wrong has lasting reputation cost.

## Examples

- **Generic**: A blog post titled "10 things wrong with React" gets 500 angry-but-detailed corrections in the comments. A tweet asking "What should I learn after React?" gets 5 vague answers.
- **Sovrium**: When uncertain about a Sovrium pattern, drafting a concrete (possibly wrong) implementation in a PR or proposal often draws better feedback than asking abstractly. The TDD pipeline operationalizes this — failing tests are concrete "wrong answers" that demand correction.

## Related laws

- [Linus's Law](linus-law.md) — eyeballs find bugs in posted answers, right or wrong.
- [Hanlon's Razor](hanlons-razor.md) — corrections are usually well-meaning, not malicious.
- [Confirmation Bias](confirmation-bias.md) — wrong answers trigger correction; questions trigger silence partly because confirmation isn't fun.

## How agents should apply this

When uncertainty blocks progress, propose a concrete (clearly-marked) tentative answer that the user can correct, instead of asking an open-ended question. Draft, then refine — this is faster than waiting for perfect specs.
