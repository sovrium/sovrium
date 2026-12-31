# Choose an AI Provider

> **Feature Area**: Desktop - AI provider
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1926, DEC-1927, DEC-1930, DEC-1971, DEC-1983, DEC-2119; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Two choices: a local open model on the person's machine, or the person's own key with a
provider they already pay. Sovrium Cloud AI, with no key to bring, is shown as available soon,
with its waiting list; nothing in the desktop app shows a price. The AI is
**one choice for all the person's apps**: it is made once, at the first app, and changed in Settings,
under "Sovrium, for all your apps". An own key is entered once and serves every app. Every choice is
safe; how much it builds depends on the AI chosen (DEC-1983). The local model is labelled "private and
safe, best for small changes" and its measured score is published; for building an app, the own key is
recommended first, then Sovrium Cloud AI. The recommendation is given where the choice is made, never as
a step mid-conversation telling the person to switch to a stronger AI.

From the first release in which Sovrium Cloud can be bought, the order changes (DEC-2119): see
[Parked until Sovrium Cloud opens](#parked-until-sovrium-cloud-opens).

---

## US-DESKTOP-CHOOSE-PROVIDER: Choose which AI builds my apps

**As a** business owner,
**I want to** choose once, in plain words, which AI builds and changes my apps,
**so that** I can start with what I have (my own computer, a subscription I already pay, or nothing at all) and change my mind later for all my apps at once.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-CHOOSE-PROVIDER-001 | GIVEN the first app, WHEN the AI step opens, THEN it offers two choices in plain words (on this computer, with my own account), each saying in one sentence where the person's words go, shows Sovrium Cloud AI as available soon with "Join the waiting list", and no price, plan or amount appears                                                                        | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-002 | GIVEN a person who chooses their own account and pastes a key, WHEN the key is accepted, THEN it is entered once and serves every app, kept in the operating system's keychain, never in an app's folder, the configuration file, a log or the conversation                                                                                                                 | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-003 | GIVEN a pasted key the provider refuses, WHEN the app checks it, THEN the person is told in one sentence that the key was not accepted and what to do next, and nothing is saved                                                                                                                                                                                            | ⏳     |
| APP-DESKTOP-CHOOSE-PROVIDER-004 | GIVEN Sovrium Cloud AI shown as available soon, WHEN the person chooses "Join the waiting list", THEN the waiting list opens in the person's browser, Sovrium Cloud AI cannot be selected, and no sign-in is asked                                                                                                                                                          | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-005 | GIVEN several apps, WHEN the person changes the AI in Settings and confirms "Use it for all my apps", THEN every app's conversation and records are kept, and the next request in any app is answered by the new provider                                                                                                                                                   | [ ]    |
| APP-DESKTOP-CHOOSE-PROVIDER-006 | GIVEN an AI already chosen, WHEN the person makes another app, THEN no AI step is shown for it                                                                                                                                                                                                                                                                              | [ ]    |
| APP-DESKTOP-CHOOSE-PROVIDER-007 | GIVEN any supported provider, the weakest included, WHEN the person makes a request the typed edit operations cover, THEN the change is made without the app ever suggesting a stronger model                                                                                                                                                                               | [ ]    |
| APP-DESKTOP-CHOOSE-PROVIDER-008 | GIVEN the person's own account chosen in one window, WHEN another window of Sovrium is open, THEN its next request goes to that account, and the key is asked for nowhere else                                                                                                                                                                                              | [ ]    |
| APP-DESKTOP-CHOOSE-PROVIDER-009 | GIVEN the person's own account with another service at one address, WHEN they change that address, THEN the key is asked for again, and the old key is never sent to the new address                                                                                                                                                                                        | [ ]    |
| APP-DESKTOP-CHOOSE-PROVIDER-010 | GIVEN a person who chooses their own account, WHEN they pick Anthropic, OpenAI, Mistral or Google and enter their key, THEN no address and no model is asked of them; only "Another service" asks for its address and its model name                                                                                                                                        | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-011 | GIVEN Settings, WHEN the person chooses Change on the AI in use, THEN the same AI choice as the first run opens there, and a choice saved from it is kept for every app                                                                                                                                                                                                     | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-012 | GIVEN a Windows computer, WHEN the AI choice opens, THEN the choice "on this computer" is never drawn, not even for a moment, one plain line says an AI on this computer is not available on Windows yet, and the own account and Sovrium Cloud AI read as on any other computer                                                                                            | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-013 | GIVEN an AI on this computer already kept on Windows, through Ollama or Sovrium's own model, WHEN its window opens or a message is refused for want of that AI, THEN the line above the open box and the refusal say an AI on this computer is not available on Windows yet and to choose another AI in Settings                                                            | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-014 | GIVEN an AI on this computer already kept on Windows, WHEN the person opens Settings, THEN the AI row says an AI on this computer is not available on Windows yet, never that a model runs on this computer, and the kept choice stays as it is until the person chooses another                                                                                            | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-015 | GIVEN no AI kept on Windows, WHEN a window opens where the editor proposes models above the box, THEN the too-small card says an AI on this computer is not available on Windows yet and to use an AI account the person already has, offers their own account, and proposes no model and no Ollama                                                                         | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-016 | GIVEN on Windows the person's own account with another service whose address is on this computer, kept from before, WHEN its window opens, a message is refused for want of that AI, or the person opens Settings, THEN each says an AI on this computer is not available on Windows yet and to choose another AI in Settings, as for Ollama, and the message reaches no AI | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-017 | GIVEN the AI choice, at the first app or from Settings, WHEN it opens, THEN one line under its heading says the own key works best to build a whole app, then Sovrium Cloud AI; the choices read own key, on this computer, Sovrium Cloud AI, in that order; the local one says first that it is private and safe, best for small changes; none is preselected              | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-018 | GIVEN a Windows computer, WHEN the AI choice opens, THEN the line saying an AI on this computer is not available on Windows yet stands second, where the local choice stands elsewhere, without the words private and safe, best for small changes, and the line recommending the own key, then Sovrium Cloud AI, reads as elsewhere                                        | ✅     |
| APP-DESKTOP-CHOOSE-PROVIDER-019 | GIVEN a conversation on a local model with a published score, WHEN messages are answered or refused, THEN neither the chat, the line above the box nor a refusal recommends another AI, labels the local model or shows its score: that advice is given only where the AI is chosen                                                                                         | ✅     |

### Rulings

- **A key is checked before it is kept**: the native side runs `sovrium assist --check` and keeps
  the key in the keychain only on a yes; a refusal is the check's own sentence.
- **A key of Anthropic, OpenAI, Mistral or Google carries no address**: Sovrium knows where each
  provider is. A key for another service always carries its address, and is filed under it.
- **The own account's entry** (DEC-1933 point 6): the person picks the service by name; Sovrium
  uses that provider's default model. A local model is chosen by downloading it, never by this entry
  (DEC-1933 point 5).
- **"Join the waiting list"** opens `https://cloud.sovrium.com/` in the person's browser.
- **No AI on this computer on Windows** (DEC-1971). Sovrium offers an AI on this computer, through
  Ollama or its own model, only where it can tell which program answers at an address on this
  computer. On Windows it offers none and refuses one already kept, on both sides. The own account
  and Sovrium Cloud AI are unchanged.
  - W1 (`-012`). The shell answers `localAi: false` in `machine_facts` on Windows (`true`
    elsewhere), read as the AI choice opens, before it is drawn: the door "On this computer" is
    never drawn, not even for a moment, and in its place one plain line, muted text, neither a card
    nor a button: "An AI on this computer is not available on Windows yet." / « Une IA sur cet
    ordinateur n’est pas encore disponible sur Windows. » The window learns Windows from that fact,
    never from the browser's user agent. Every other system reads exactly as before.
  - W2 (`-013`, `-014`). A choice on this computer already kept on Windows stops working where the
    person sees it, never silently: the shell hands the builders no AI (`provider: null`, as
    `US-DESKTOP-DOWNLOAD-MODEL` R5 says), and the builder refuses a local server it cannot check
    (W3). The line above the box (the model step's failed line, the box open), a `no-provider` or
    `endpoint-untrusted` refusal while such a choice is kept, and Settings' AI row in place of
    "<model>, on this computer" all say: "An AI on this computer is not available on Windows yet.
    Choose another AI in Settings." / « Une IA sur cet ordinateur n’est pas encore disponible sur
    Windows. Choisis une autre IA dans les Réglages. » The app never erases the kept choice: the
    person chooses another.
  - W4 (`-015`). A window with no AI kept, on Windows: where the editor proposes the models above
    the box, it shows the existing "too small" card (the same card, the same "Use my own account"
    button), its title "An AI on this computer is not available on Windows yet" / « Une IA sur cet
    ordinateur n’est pas encore disponible sur Windows », its body "Use an AI account you already
    have instead." / « Utilise plutôt un compte d’IA que tu as déjà. » No model card, no Ollama
    line.
  - W3 (`CLI-ASSIST-069`). The builder refuses a local or loopback server whose port owner it
    cannot name, with the existing code `endpoint-untrusted` and words of their own, sending it
    nothing; the window rewords it per W2.
  - An address on this computer is the same whatever its scheme (DEC-1971 amendment A1).
    A compatible server kept at an `https` address on this
    computer (`localhost` or a name under `.localhost`, any 127.0.0.0/8 address, `::1` or
    `::ffff:127.x`, `0.0.0.0`, `[::]`) is on this computer, as its `http` form is: on Windows the shell
    hands the builders no AI for it, elsewhere its owner is checked. The window reads exactly what
    it reads for the `http` form; no new words. The builder's half is `CLI-ASSIST-070`.
  - W2 for the person's own server on this computer (`-016`, DEC-1971 amendment A2).
    On Windows a kept own-key choice ("Another service") whose address
    is on this computer reads the W2 sentence in the line above the box, the refusal and Settings,
    exactly as a kept Ollama or own runtime does. The window never reads the address: the shell
    says it, as `onThisComputer: true`, on the `ai_choice_read` and `ai_choice_write` answer and
    on each `ai-choice:changed` event. An own-key choice the shell does not say is on this
    computer reads as before ("Your OpenAI-compatible account").
- **How the choices are presented** (DEC-1983; ADR-092 A3).
  Every AI is safe; how much it builds depends on the AI.
  The window says so where the AI is chosen, and nowhere else.
  - L1, the local label: "Private and safe, best for small changes" / « Privé et sûr, idéal pour
    les petits changements ».
  - L2, the recommendation: "To build a whole app, your own key works best, then Sovrium Cloud AI."
    / « Pour construire toute une app, ta propre clé marche le mieux, puis l’IA Sovrium Cloud. »
  - P1 (`-017`, `-018`). The AI choice, at the first app and from Settings' Change, reads its
    heading, then L2 as one muted line, then the choices in the order own key, on this computer,
    Sovrium Cloud AI (waiting list). The local choice's second line is L1, above its body, through
    Ollama and through Sovrium's own model alike. The own key carries no badge: L2 says it once.
    Sovrium Cloud AI is never preselected. On Windows the W1 line stands in the local choice's
    second place, and L1 is not shown.
  - P3 (`APP-DESKTOP-SETTINGS-014`). Settings shows L2 under the AI in use, whatever is kept, and
    never a measured score.
  - P4 (`-019`). Never mid-conversation: no line in the chat, the line above the box or a refusal
    tells the person to switch to a stronger AI, labels the local model or shows its score.
  - No price, no model that was not measured, never a vendor's model family named in these words.
    The local model's score is `US-DESKTOP-DOWNLOAD-MODEL`'s (L3, `-043`).

### Implementation References

- **In the code**: the engine's provider list and precedence resolver (`src/domain/models/process-env/ai/ai-providers.ts`, `src/domain/models/process-env/ai/ai-eco-routing.ts`).
- **Related**: `US-DESKTOP-DOWNLOAD-MODEL`, `US-DESKTOP-SETTINGS`, `US-DESKTOP-START-PROJECT-004`, `US-DESKTOP-ADD-SECRET` (the AI key is not an app's password or key).
- **Proofs.** In the desktop app's UI harness (`specs/desktop/choose-provider.spec.ts`): `-001`, `-003`, `-004`, `-006`. On the builder (`US-CLI-COMMANDS-ASSIST`): `-005` and `-008` by `CLI-ASSIST-013`, the key's custody of `-002` by `CLI-ASSIST-012`. By the native side (`cargo test`, packaging tier): the keychain of `-002`. By the evaluation harness's scripted conversations: `-007`.
- **On Windows** (`-012` to `-016`), the harness plays a Windows computer through `machine_facts`
  (`localAi: false`). The shell's half is proven by its own Rust tests (`cargo test`), the builder's by
  `CLI-ASSIST-069` to `CLI-ASSIST-071`.
- **How the choices are presented** (`-017` to `-019`): `-019` also finds the recommendation in that
  window's Settings, so its absence in the chat is not that of words the window lacks.
- **Decision**: DEC-1923 (two choices, Cloud AI not available yet, no price); DEC-1971 (no AI on this
  computer on Windows for now); DEC-1983 (how the choices are presented); DEC-2119 (Sovrium Cloud
  first, the day it opens).

### Parked until Sovrium Cloud opens

Not acceptance criteria, and nothing here is built. They describe the AI step from the first release
in which Sovrium Cloud can be bought (DEC-2119). Until then the criteria above stand.

- GIVEN the AI choice, at the first app or from Settings, WHEN it opens, THEN the choices read Sovrium Cloud, own key, on this computer, in that order, and none is preselected.
- GIVEN the Sovrium Cloud choice, WHEN the person reads it, THEN it says in plain words that Sovrium supplies the AI and hosts the app, that it is paid, and where the person's words go.
- GIVEN the own key and the local choice, WHEN the person reads them, THEN they say the person runs the app themselves with their own AI, and nothing says the editor or self-hosting does less there.
- GIVEN a person who has not paid for Sovrium Cloud, WHEN they choose an AI, THEN Sovrium Cloud AI answers no request for free, and the own key and the local model work in full.
- GIVEN an app on a Sovrium Cloud plan, WHEN the AI edits it in the desktop app, THEN the credits spent come from the same budget as the hosted app's own AI.
- GIVEN a Windows computer, WHEN the AI choice opens, THEN the line saying an AI on this computer is not available on Windows yet stands where the local choice stands elsewhere, third.
- GIVEN the Sovrium Cloud choice, WHEN the AI step is displayed, THEN it is drawn without waiting, it shows the price Sovrium Cloud gives at that moment, no figure is written in the app, and the request says nothing about the person, the computer, the apps or the words typed.
- GIVEN a price that cannot be read, WHEN the AI step is displayed, THEN it says that Sovrium Cloud is paid and that the price cannot be read right now, and shows no remembered or approximate figure.
- GIVEN update checks switched off, WHEN the AI step is displayed, THEN nothing is asked, and the price is read only when the person presses to see it.
- GIVEN an app whose credits have reached the point at which editing pauses, WHEN the person asks for a change with Sovrium Cloud AI, THEN the change is not made with it, the hosted app's own AI goes on, the person is told in plain words, and they can go on with their own key or a local model; the AI never changes by itself.
- GIVEN an app with no plan, WHEN the person asks for a change with Sovrium Cloud AI, THEN the request is not answered, no other app's credits are spent, and the person is told that this app needs a plan.
- GIVEN a person who chose Sovrium Cloud at first launch and whose sign-up is not validated yet, WHEN they start their first app, THEN they start on a local model while they wait.

Criteria above that change with them: `-001` (two choices, Cloud AI not available yet, no price),
`-004` (the waiting list), `-017` (the order and the line recommending the own key), `-018` (the
Windows line stands second, and the same line). Outside this story: `APP-DESKTOP-SETTINGS-014`.

What stays: the local label (L1); no advice to change AI mid-conversation (`-019`); one AI for all the
person's apps. The price request keeps to the bounds of ADR-036 A7.
