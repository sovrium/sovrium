# Design System Voice — The Rules a Writer Follows Here

> **Feature Area**: Native Admin Dashboard — the Voice page of the design-system console
> **Config**: `src/admin/config/pages/design-system/voice.ts` (the panel), `src/domain/models/app/design/voice.ts` (pronoun, personality, prefer, avoid, tone), and the `principles` / `zones` keys of `src/domain/models/app/design/index.ts`
> **E2E Specs**: `specs/admin/console/design-system/voice.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2, ADR-024 (voice)

---

## Overview

The Voice page carries the half of a design system that tokens cannot: what this app believes, how it addresses a reader, what it refuses to say, and how its register moves per moment and per zone. An operator who can see every colour and still not know that this app never uses exclamation marks has not been shown its design system.

An author asking "what may I paint this?" and one asking "how do I word this?" are two people on two different days. That is why colour roles and imagery are in `brand.md` and these are here.

**Specs**: `specs/admin/console/design-system/voice.spec.ts`

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-VOICE: The Voice Page Shows the Rules a Writer Follows Here

**As a** Sovrium operator,
**I want to** read my app's declared convictions, its address, its preferred and refused patterns and its per-moment register as rendered guidance rather than as a config dump,
**so that** I can hand a writer or an agent the rules of this app without paraphrasing them, and can see which of them I have not written yet.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-018              | The four voice moments render as live states, not as prose rows                                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-044              | The panel states the app voice and the zones that depart from it, naming which fields each zone replaces                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-088              | The principles are numbered so a reader can cite one, each ordinal bound to its own principle                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-089              | Each writing rule is set against its reason without losing or inventing a word, and never split inside a quotation                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-090              | The Voice page holds only the app's own words: it draws no fact-and-claim demonstration written by Sovrium, and its rail offers no `In practice` entry                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-091              | An app that declares no tone is shown what a tone declaration renders as                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-092              | Neither guidance page draws a worked example; each names the keys it has not been given instead, and an app with no zone map reads one line under the zones section: no zone table, no zone field groups | ✅     |
| ADMIN-DESIGN-SYSTEM-278              | An app declaring no voice has no Voice page: it answers 404, and nothing in the section (not the Brand page's zone section, not the Overview) links to it                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-VOICE-REGRESSION | An operator whose app has a two-register voice reads the base and the zone that departs from it                                                                                                          | ✅     |

### Every line on the page is the operator's

**1. The rule/rationale split is DERIVED.** `GuidanceLineSchema` is a bare string with a min-length check: `design.voice.prefer[]` and `avoid[]` have no `rationale` field, and a declared entry carries both halves in one line (_"Write 'a running application', not 'a powerful platform'. Adjectives are the first thing restraint deletes."_). `-089` splits the declared line, instruction first, remainder as the muted reason — and **proves the split lost nothing**:

- **Rejoining reproduces the declaration.** A split that drops a clause is otherwise invisible, and the dropped clause is as likely to be the rule as the reason.
- **Neither half carries an unbalanced quote.** A sentence-ending period may stand INSIDE a quotation, where a naive split-on-first-period cuts mid-quote. The `-089` fixture has exactly that shape.

**2. The page draws no demonstration of its own.** `design.voice` carries `personality`, `pronoun`, `prefer`, `avoid` and `tone`, and nothing that could hold a worked fact/claim pair. Sovrium's own sentences would read as the operator's, so `-090` asserts that no such block and no `In practice` rail entry exist.

### `-092` sweeps both guidance pages

`-092` covers Brand and Voice together: neither draws a worked example, and each names the keys it has not been given. A sweep belongs to one story or to none, so it lives here for both pages, with an explicit two-page floor: a sweep over one guidance page out of two is the shape that lets the other ship unswept.

### `-044` names the fields each zone replaces

Naming the fields a zone inherits is a join — the zone's declared keys against the app voice's — and **a config page cannot join two row sources**, so `designZoneRowSchema` publishes it:

- **`inherited: { name }[]`** — the `design.voice` fields declared by the APP and not named by this ZONE, as rows, in `ZoneVoiceOverrideSchema` declaration order.
- **`inheritedCount`** — the gate beside it: `visibility.record` has no length operator, so `inherited.length` is unreachable where `inheritedCount eq 0` is not.

It is the **intersection, not the complement**: an app with no `design.voice.tone` has no tone for a zone to inherit. And **`personality` is not a candidate at all** — `ZoneVoiceOverrideSchema` has no such key, because it is app identity rather than something a zone could override.

The panel shows the rule rather than stating it. Every voice field is drawn as its own labelled group — `Zone addresses the reader as`, `Zone prefers`, `Zone avoids`, `Zone tone` — and the fields this zone does not override are drawn **empty** rather than omitted. The criterion asserts that all four groups render, and that `Zone prefers` is followed immediately by the next label with no rule between them. A build that replaced the whole object would render only the fields the zone names.

### The Voice page exists only where the app declares a voice

An app with no `design.voice` has no Voice page: it answers 404, and nothing in the section leads there — the Brand page's zone section names the voice only where one exists (`-278`). An app declaring a voice of one word — a pronoun — still gets the page, with every key it left undeclared named rather than demonstrated (`-092`).

### Implementation References

- **Source**: `src/admin/config/pages/design-system/voice.ts`
- **`-018`'s fixture**: `buildVoiceToneApp` declares the palette and the five tone lines — the palette whole rather than trimmed to `error` alone, because a voice preview rendered against a one-colour theme is not the surface an operator reads. The criterion's discriminating assertion is that the error moment is PAINTED in the error role rather than set in body copy, which is why the colour has to be there at all.
- **`-092` needs `BRAND_PATH` and `buildImageryOnlyApp`** even though it is a Voice criterion, because it sweeps both guidance pages. Those fixtures are duplicated from `brand.spec.ts` rather than imported. `BRAND_PATH` is the console page `/_admin/design-system/brand`.
- **An absent `tone` is a statement**: omission is how a design system says it has not thought about a moment yet, which is the state `-091` covers.
- **Per-zone voice overrides stay here** (`-044`); the zone map itself is Brand's (`-086`), and the two pages link to each other rather than each carrying half of both.
