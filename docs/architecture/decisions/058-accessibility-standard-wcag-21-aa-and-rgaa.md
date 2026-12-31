# ADR 058: WCAG 2.1 AA is the accessibility target, and RGAA 4.1 is the method for reaching it

**Status**: Accepted
**Date**: 2026-11-02
**Decision Makers**: Founder + Architecture Review
**Related**: `specs/accessibility/rgaa-sweep.spec.ts` · `specs/accessibility/rgaa-criteria.spec.ts` · [axe-core.md](../../infrastructure/testing/axe-core.md) · [design-system-review.md](../../infrastructure/quality/design-system-review.md) · [ADR-045](./045-shadcn-as-the-design-system.md) (shadcn/ui on Base UI) · `docs/user-stories/as-developer/accessibility/`

---

## Context

Accessibility work in Sovrium was real and unrecorded. An engine-wide RGAA audit ran on
2026-10-14; two user stories turned it into specs (`rgaa-sweep`, the automated half, and
`rgaa-criteria`, the criteria no scanner can judge); the default theme overrides two pinned
shadcn values for contrast; and `PRODUCT.md` lists WCAG 2.1 AA and RGAA among the design
commitments. What did not exist was the decision itself: which standard, which version, over
which surfaces, who owes what, and what a green run proves. Without that record:

- **The target drifts with whoever is reading.** "Accessible" has been read as WCAG 2.1 AA, as
  RGAA 4.1 conformance, and as "axe is green" in different documents. Those are three different
  claims, and only the first is a target.
- **The engine and the operator owe different things, and nothing says which.** The engine
  renders every page, so its markup, its focus handling and its defaults are its own; an
  operator writes the content, picks the colours through `design`, and must publish the
  accessibility statement French law asks for. A record that blurs the two either promises what
  the engine cannot deliver (a statement about the operator's content) or excuses what it must
  (a missing label on an engine control).
- **A green sweep reads as conformance.** axe-core checks the automatable criteria, which are
  only part of RGAA's. Treating a green sweep as conformance is the most common false claim in the
  field.

RGAA (_Référentiel général d'amélioration de l'accessibilité_) is the French method built on
WCAG 2.1 level AA. Its current revision is **4.1.2**; RGAA 5 is being drafted, with publication
announced for the end of 2026 ([accessibilite.numerique.gouv.fr](https://accessibilite.numerique.gouv.fr/methode/),
checked 2026-11-02).

## Decision

### D1 — Target WCAG 2.1 AA; use RGAA 4.1 as the method

The target is **WCAG 2.1 level AA**. The method for reaching and auditing it is **RGAA 4.1**
(revision 4.1.2 at the date of this record): its criteria and tests are the checklist, its
sampling and its audit grid are how a surface is judged. WCAG says what, RGAA says how to check.
Where the two differ in wording, the WCAG success criterion is the target and the RGAA test is
the procedure.

Not adopted: WCAG 2.2 (see the review trigger), AAA, and EN 301 549 beyond what WCAG 2.1 AA
already covers for the web.

### D2 — Scope: everything the engine renders

The standard applies to every surface the binary renders, in both colour schemes and in every
language the engine ships:

- the pages an app declares, through every component type and block;
- the engine's own chrome: navigation, the skip link, forms with their error states, dialogs,
  toasts, the record views;
- the authentication pages (sign-in, sign-up, password reset, two-factor);
- the operator console (`/_admin`);
- every demo template `sovrium init` scaffolds, rendered on its own config and seed.

Out of scope: content an operator writes (text, images, uploaded files), third-party embeds,
and Sovrium's own websites, which hold their own record.

### D3 — The engine owes the markup; the operator owes the content and the statement

| Obligation                                                                                                                                                                                                                            | Owner                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Semantic markup, landmarks, heading order the engine generates, names and roles on engine controls, focus order and visible focus, keyboard operation, reduced-motion handling, form labels and error association, `lang` on the page | **Engine** (Sovrium)                               |
| Default theme contrast in both schemes; any `design` value an app sets must not be able to break a contrast the engine guarantees without a warning                                                                                   | **Engine**                                         |
| Text alternatives for images the operator adds, the clarity of the operator's copy, captions and transcripts for the operator's media, the heading text itself                                                                        | **Operator**                                       |
| Colours chosen through `design` and their contrast                                                                                                                                                                                    | **Operator**, within the warnings the engine gives |
| The accessibility statement (_déclaration d'accessibilité_), the audit of the deployed app, the multi-year plan where the law requires one                                                                                            | **Operator**                                       |

A violation found on a demo template is the engine's: a template ships config, not markup.

### D4 — Enforcement, and what each instrument proves

| Instrument                                                                                                    | What it proves                                                                                                                                                 | What it does not                                                                     |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `specs/accessibility/rgaa-sweep.spec.ts` (axe-core, rules tagged WCAG 2 A, 2 AA and 2.1 AA, no rule disabled) | Zero automatable violations on the swept surfaces, in both schemes and both languages                                                                          | Any criterion a scanner cannot judge; any surface the sweep does not visit           |
| `specs/accessibility/rgaa-criteria.spec.ts`                                                                   | The RGAA criteria a scanner cannot judge but a spec can assert (focus order, skip link, error association, reduced motion, …), one test per criterion          | Criteria that need human judgement (relevance of an alternative, clarity of a label) |
| Base UI primitives under shadcn/ui (ADR-045)                                                                  | Keyboard, focus-trap and ARIA patterns of dialogs, menus, selects and comboboxes come from a maintained primitive library rather than from hand-written markup | That the engine composes them correctly; the specs check that                        |
| `bun run design:review` (Impeccable detector)                                                                 | Advisory design-quality findings, contrast among them                                                                                                          | Anything: it is on demand, not a gate, and its verdicts are not RGAA verdicts        |
| A manual RGAA audit (the 2026-10-14 audit is the first)                                                       | Conformance of the sampled pages, criterion by criterion                                                                                                       | Pages outside the sample; anything after its date                                    |

**A green sweep is not conformance.** Conformance is a manual RGAA audit of a sample, done by a
person, dated, and published by whoever deploys the app. The automated instruments make
regressions loud; they never certify.

### D5 — No public conformance claim without the product owner

No surface, README, changelog line, manual page or sales material states that Sovrium, an app
built with it, or a template "is RGAA compliant", "is accessible" or "meets WCAG" without
`product-specs-architect`, the product owner, confirming the claim against a dated audit. The
allowed wording without an audit describes the engine's commitment and its instruments
("Sovrium targets WCAG 2.1 AA and tests every page it renders with an automated sweep"), never a
result. Partial conformance is stated as partial, with its date.

## Consequences

- `PRODUCT.md`'s accessibility commitment points at this record.
- Every new engine control, component type or block lands with its accessibility in the same
  change-set: a red `rgaa-sweep` or `rgaa-criteria` test is a defect of the change, routed like
  any other red spec, never silenced by disabling an axe rule.
- A `design` value an operator sets can still lower contrast; the engine's job is to warn, not
  to refuse, and the warning is part of D3's engine column.
- The operator-facing manual will need a page on what the operator owes (D3's operator rows).
  Its prose is `product-specs-architect`'s.

## Review trigger

Revisit when **WCAG 2.2** becomes the reference of RGAA (expected with RGAA 5, announced for the
end of 2026) or of the European standard EN 301 549, whichever comes first. WCAG 2.2 adds
criteria the engine can mostly satisfy in its own chrome (focus not obscured, target size,
dragging alternatives, accessible authentication); the review decides whether to move the
target before the law does.
