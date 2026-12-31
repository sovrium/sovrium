# ADR 024: Restraint as the Design Default — a Derived, Monochrome-Base Design Language

**Status**: Superseded by [ADR-045](./045-shadcn-as-the-design-system.md)

This decision gave Sovrium a design language of its own, derived from its values: a monochrome base, colour reserved for consequence, few ornaments. ADR-045 replaces it with shadcn/ui as the only native design system, so none of its design rules bind any longer.

Code and tests still name some of its rulings, so they are restated here for a reader who follows the reference. D4, A2, A7 and A13 still hold, because later decisions kept them; D3 and D5 are the background to them.

### D3: Monochrome base; colour is reserved for consequence

The chrome is achromatic, and colour appears only where it carries information someone must act on. A7 and A13 below narrow it.

### D4: Reduce ornament, not guidance

The invariant is "no word that isn't doing work", not "the least text possible". Delete adjectives, filler and restated headings; keep the sentence that tells someone what happens next. Kept as copy doctrine by ADR-045 D8, in [Voice & Microcopy](../patterns/voice-and-microcopy.md).

### D5: Warmth lives in typography and rhythm

Spacing and type carry the character, never an accent colour or an ornament.

### A2 (2026-07-24) — the grace note is deleted entirely

The design carries no warmth accent and no serif display face.

### A7 (2026-07-31) — record data may carry colour, chrome stays monochrome

1. **The boundary is who chose the vocabulary.** A colour the app's author declared to describe their own data is record data: a select or status option, a kanban column, a calendar or timeline item, a chart series, a `color` field's swatch. Everything Sovrium chose itself is chrome.
2. **`error` holds a position, not a hue.** It is a colour chrome may use; record data may still be red.
3. **The platform derives, it does not clamp.** The author's colour renders as declared, and Sovrium computes a foreground that reaches 4.5:1 against it and a border of the same hue.
4. **The declared colour is always a fill, never a text colour**, so one value stays legible in light and in dark mode.
5. **The default is unchanged.** An option that declares no colour renders without one.

### A13 (2026-10-20) — `success`, `warning` and `info` carry their own hues (reverses A1)

The default theme's `success`, `warning` and `info` ramps are green, amber and blue, beside `error`'s red, because a status has to be told apart at a glance on a dense operator screen. They paint a status, never decoration, and Sovrium's own status pills may use them. Every text role reaches 4.5:1 in both modes. The values live in the "Semantic ramps" block of `scripts/build/sovrium-design-remainder-blocks.ts`.
