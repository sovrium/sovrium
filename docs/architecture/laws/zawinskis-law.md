# Zawinski's Law

> Every program attempts to expand until it can read mail. Those programs which cannot so expand are replaced by ones which can.

**Attribution**: Jamie Zawinski, Netscape developer (1995).

## What it says

A satirical observation about feature creep: programs accrete features beyond their original scope until they can do everything (or are replaced by something that can). The "mail" is metaphorical — it stands for "everything beyond the original purpose."

## When it applies

- Long-lived applications, especially those with active competition.
- IDEs (every IDE eventually grows a terminal, file browser, debugger, AI chat, ...).
- Browsers, chat apps, productivity suites.
- Frameworks that started simple and grew "ecosystems."

## When it does NOT apply

- Single-purpose tools with strong scope discipline (e.g., `grep`, `cat`, `jq`).
- Libraries whose users would punish scope expansion.

## Examples

- **Generic**: A code editor adds a Markdown preview, then a HTML server, then a REPL, then a chat — eventually it's a worse version of an OS.
- **Sovrium**: Sovrium itself is at risk — a "configuration-driven application platform" can metastasize into "every possible feature any app might ever want." The phased roadmap (Phase 0 → Phase N) plus the explicit `docs/vision/VISION.md` are guards against unbounded scope.

## Related laws

- [Second-System Effect](second-system-effect.md) — the rewrite version of Zawinski.
- [YAGNI](yagni.md) — the explicit antidote.
- [Lehman's Laws](lehmans-laws.md) — formalizes the "must keep growing or die" pressure.
- [Brook's Law](brooks-law.md) — relevant when growing scope drives team growth.

## How agents should apply this

When proposing a new feature, ask whether it fits the original scope or expands it. Expansion is sometimes correct — but it should be a deliberate scope decision, not creep. Refer back to `docs/vision/VISION.md` and challenge proposals that drift away from it.
