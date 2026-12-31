# Voice patterns and microcopy

> _Un outil peut être rigoureux et avoir le sens de l'accueil._

Sovrium's user-facing copy follows one invariant: **no word that isn't doing work.**

That is not the same instruction as "the least text possible." Sovrium is the **Guide**
([VISION §8](../../vision/VISION.md)), addressed to someone who is often out of their depth —
_"I can put all this in place myself, even though I don't understand the tech."_ Deleting the
sentence that tells them what happens next does not make a surface calmer; it makes it a dead
end. Cut adjectives, marketing filler, redundant labels and restated headings. **Keep the next
action.** Care sometimes costs a sentence, and refusing to spend it is abdication, not restraint.

Governed by [ADR-045](../decisions/045-shadcn-as-the-design-system.md) D8, which keeps this
document as Sovrium's **copy** doctrine after the design doctrine was retired, and by
[VISION §8](../../vision/VISION.md)'s voice paragraph for the register. The design itself is shadcn/ui's (ADR-045): this document decides
what the words say, never how the surface looks.

> **No second typeface.** The Source Serif italic grace note and the `fg-humane` warm text role
> were deleted in **v0.18.1**, and `default-theme-layer.test.ts` asserts the token layer contains
> no `Source Serif` and does not safelist `font-serif`. Do not author serif copy.

This document is the canonical home for the voice patterns. It is covered by
`specs/design-system/foundations.spec.ts` under spec ID `APP-DESIGN-SYSTEM-FOUNDATIONS-008`.
That spec locked it as a **visual baseline** until 2026-09-07; see § Visual contract.

## Tone

- **Direct, low-volume, with the sense of _accueil_.** The system is competent AND caring. It
  explains. It waits for you. It admits when something went sideways.
- **`tu`, not `vous`.** Close, warm, collaborative — a partner that takes care, not an
  administration addressing you at arm's length. _(This reverses the prior contract; see
  [VISION §8](../../vision/VISION.md).)_
- **`on` is permitted** at moments of empathy ("on te notifie quand c'est prêt", "on a tout
  remis dans l'état précédent"). Never `nous` (corporate). Never `je` (would imply
  Sovrium-the-character).
  - **The ban governs _address_, not _subject_.** It forbids speaking _to_ the reader as a
    corporation; it does not forbid the company being the grammatical subject of a sentence
    about itself. So: a **manifesto or a commitment the company makes** may say `nous`
    ("nous ne vendrons jamais tes données") — the reader is still `tu`; a **signed founder's
    letter** may say `je`, because there a named human genuinely is speaking; **legal
    documents** keep `vous`, which is the register that form requires. Everything addressed to
    the reader in product chrome remains `tu` / `on`. The test is who the sentence is
    _pointed at_, not which pronoun appears in it.
- **Verbs at the head of CTAs.** `Déployer`, `Enregistrer`, `Aperçu`, `Annuler`, `Supprimer`.
  No `OK` / `Yes`.
- **No exclamation marks** in product chrome. Ever.
- **No emoji.** No `🚀` `✨` `🎉`. Anti-playful by design.
- **Anti-hype, factual, persevering optimism.** No fake urgency, no manufactured problems,
  nothing decorative for its own sake.
- **Numerics in canonical form.** `1.4.2`, `3 min`, `42 enregistrements`. French uses a
  non-breaking space before `:` `?` `!`.

## The four moments where the system speaks

Four touchpoints where chrome alone isn't enough. Each is **two lines of the sans face**: a chrome
line stating the fact, and a guidance line carrying the next action.

The two lines are separated by **weight and colour, not by a second typeface** — chrome at
`text-foreground`, guidance at `text-foreground-muted` and one step down the type scale. This
replaces the former italic-serif grace note. The typographic device is gone; the sentence it
carried is not. Warmth lives in the type scale, spacing and rhythm, which is precisely why the
guidance line must still be written well rather than merely retained.

> **In a terminal there is no weight and no colour**, so the separator specified above cannot be
> built. [terminal-language.md](terminal-language.md) closes that gap — the blank line takes over the
> job, and the four moments below are re-derived for a surface with three channels instead of five.
> It also narrows moment 2: permission to leave is owed only for work that outlives the terminal, so
> a blocking download does not get it.

### 1. Empty state

The loneliest moment in an outil métier. A table with zero rows, a feature never used.

```
Chrome:    Aucun client pour le moment.
Guidance:  Importe un CSV, ou crée ton premier enregistrement à la main.
```

```
Chrome:    No customers yet.
Guidance:  Import a CSV, or add your first record by hand.
```

Pattern: chrome line + guidance line + one primary CTA + one secondary CTA. No illustration,
no emoji. **The guidance line is not optional** — an empty state without a next action is the
failure mode D4 exists to prevent.

### 2. Long-running task (deploy, migration, import)

Don't punish the operator for clicking. Say how long, and that they can leave.

```
Chrome:    Déploiement en cours… (~40 s)
Guidance:  Migration de la base, puis publication. Pas besoin de rester —
           on te notifie quand c'est prêt.
```

```
Chrome:    Deploying… (~40 s)
Guidance:  Database migration, then publish. No need to stay on this page —
           we'll notify you when it's ready.
```

Pattern: present participle + ellipsis + estimated duration. Below: permission to leave.

### 3. Error (validation, network, anything that stops the user)

State the constraint factually. Then propose a way forward. Never accuse.

```
Chrome:    Le nom doit contenir entre 1 et 64 caractères.
Guidance:  Tu en es à 72 — on coupe ce qui dépasse, ou tu préfères ajuster ?
```

```
Chrome:    Name must be between 1 and 64 characters.
Guidance:  You're at 72 — should we trim the overflow, or would you rather
           adjust it?
```

Pattern: state the constraint, then offer two paths (auto-fix or manual). An error already
renders in shadcn's `destructive` role ([ADR-045](../decisions/045-shadcn-as-the-design-system.md)),
so the colour says something went wrong; the copy's job is to say what to do next.

### 4. Success (deploy complete, save confirmed, payment processed)

No fireworks. A single confirmation.

```
Chrome:    Tout est en ligne.
```

```
Chrome:    Everything is live.
```

Pattern: one line, ending in a period. `Pris en compte.` `C'est en ligne.` Success carries **no
colour** (A1) — it is confirmed by wording and position, not by a green badge. A success message
rarely needs a guidance line; add one only when there genuinely is a next action.

## Vocabulary palette

Pick the column on the left; refuse the column on the right.

| Use this           | Not this                  | Why                                |
| ------------------ | ------------------------- | ---------------------------------- |
| Déployer           | Lancer, publier           | Verb has weight                    |
| Brouillon          | Draft, ébauche            | French, simple                     |
| Champ              | Field, attribut           | Sovrium domain language            |
| Tenant / Locataire | Espace, organisation      | Honest about what it is            |
| Enregistrer        | Sauvegarder               | Shorter, cleaner                   |
| Aperçu             | Preview, prévisualisation | Already in the lexicon             |
| Pris en compte     | Sauvegardé !              | Acknowledges, doesn't shout        |
| On te notifie      | Notification envoyée      | Speaks TO the user, not about them |
| Rien n'est perdu   | Opération annulée         | Reassures first, names second      |

### System pronouns

- **`tu`** — the default. Close, collaborative, takes care.
- **`on`** — permitted at moments of empathy. "On te notifie quand c'est prêt." "On a tout remis
  dans l'état précédent." Shared warmth without a corporate "we".
- **`vous`** — no longer the product register. It remains correct in the **legal surfaces**
  (privacy policy, DPA, terms), where formality is the convention rather than distance.
- **`nous`** — never. Corporate, distancing.
- **`je`** — never. Would imply Sovrium-the-character, which it is not.

### Patterns to avoid

- **`Tu es sûr·e ?`** — parental, and it names no consequence. Instead:
  `Supprimer 42 enregistrements de Clients ? Cette action est réversible pendant 24 h.`
- **`OK` / `Yes` / `Cancel`** — verbless. Lead with the verb: `Déployer` / `Annuler` /
  `Supprimer`.
- **`N/A`, `null`, empty cells** — use the em-dash `—` in data grids. That bare placeholder
  is unaffected by the manual's rule against the SPACED em dash
  ([`reference-prose.md`](reference-prose.md) §3, ruled 2026-10-29), which covers reference
  prose only. Whether interface strings drop the spaced dash too is tracked separately in
  GitHub issue #642; until it is ruled, this file does not change their register.
- **Exclamation marks anywhere in product chrome** — even success ends in a period. The warmth
  is in the words, not the punctuation.
- **A blank empty state, or an error with no recovery path** — the one failure D4 names
  explicitly. Cutting the guidance line is not restraint.

## Visual contract

The four moments are rendered in `specs/design-system/foundations.spec.ts` under
`APP-DESIGN-SYSTEM-FOUNDATIONS-008`, and pixel-locked in light and dark as the
`foundations-voice` section of `specs/design-system/foundations-baselines.spec.ts` (gated by
`SOVRIUM_SNAPSHOTS=1`). A change to the rendered examples is a baseline change: the
release-manager re-dispatches `update-snapshots.yml` on the branch and the diff is reviewed in
the commit it pushes — never regenerated on macOS.

The wording contract in this document is enforced by the voice-patterns spec, not by the
pixels: a baseline catches a rendering change, never a wording rule. See
[19 — Per-Platform Snapshots](../testing-strategy/19-per-platform-snapshots.md).

Both lines render in the default sans face (see § Self-hosted fonts in
[`theming-architecture.md`](./theming-architecture.md#self-hosted-fonts)). There is no second
typeface: Source Serif 4 italic and the `fg-humane` role are deleted, and warmth lives in the
type scale, spacing and rhythm.

## Language

The interface is **English by default**, browser-locale aware and fully internationalized
([VISION §8](../../vision/VISION.md)) — sovereignty lives in hosting and data, not in the
interface language. The French vocabulary palette above governs French copy, which remains
first-class: professional French, one term per concept.

## Where this lives in code

- **User-facing strings in client islands** — `src/presentation/islands/`. These should follow
  the vocabulary palette; if a string repeats across surfaces, lift it into the schema-driven
  copy layer. _(Most built-in state copy is currently hardcoded English rather than routed
  through the translation system; a dedicated built-in state microcopy follow-up migrates it.)_
- **Schema-driven copy** — `app.pages.*` component schemas carry the canonical labels,
  placeholders, empty-state copy and success messages. Tenants override at the schema layer; the
  design system carries no voice of its own.
- **i18n catalogs** — an app's `languages` config, keyed by dotted namespace and referenced
  from configs via `$t:`.
