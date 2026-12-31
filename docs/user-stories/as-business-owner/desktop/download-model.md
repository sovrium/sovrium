# Download a Local Model

> **Feature Area**: Desktop - Local AI model
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1927, DEC-1971, DEC-1983; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

A person who chooses "on this computer" gets an open model that runs locally. Sovrium guides them
through Ollama, named on screen; where Sovrium's own signed model runtime is offered, Sovrium
downloads that instead, on first use, carrying only models whose licence allows it. The binary itself
ships no model. The AI is one choice for all the person's apps, so a model is downloaded once and serves
every app.

---

## US-DESKTOP-DOWNLOAD-MODEL: Get a local AI model without technical steps

**As a** business owner,
**I want to** get an AI model that runs on my own computer, guided step by step,
**so that** I can build my apps for free, with an AI that runs on my own machine.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                               | Status |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-DOWNLOAD-MODEL-001 | GIVEN a person who chooses a local model, WHEN the step opens, THEN it says how much disk space the download needs and whether this machine has enough memory, before anything is downloaded                                                                                                                            | [ ]    |
| APP-DESKTOP-DOWNLOAD-MODEL-002 | GIVEN a machine without the local runtime, WHEN the person starts the download, THEN the app names the runtime (Ollama), guides each step in plain words, shows progress, and never asks them to type a command                                                                                                         | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-003 | GIVEN a download that is interrupted, WHEN the person comes back, THEN it resumes or restarts from the same screen, and the app is not blocked meanwhile                                                                                                                                                                | [ ]    |
| APP-DESKTOP-DOWNLOAD-MODEL-004 | GIVEN a download still running, WHEN the person opens the chat, THEN it says the AI is not ready yet, offers to choose another AI, and the message box says it is available once the model is ready                                                                                                                     | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-005 | GIVEN a machine with less than 16 GB of memory, WHEN the step opens, THEN it says plainly that this computer is too small for an AI of its own and offers the person's own account instead of failing later                                                                                                             | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-006 | GIVEN a model offered, WHEN the person reads it, THEN its licence is named, and only a model of the proposed list, each under a licence that lets the person use it for their business, can be downloaded                                                                                                               | [ ]    |
| APP-DESKTOP-DOWNLOAD-MODEL-007 | GIVEN a finished download, WHEN the person makes their first request, THEN it is answered by the local model with no account and no key                                                                                                                                                                                 | [ ]    |
| APP-DESKTOP-DOWNLOAD-MODEL-008 | GIVEN a model already downloaded, WHEN the person makes another app, THEN that app uses the same model and nothing is downloaded again                                                                                                                                                                                  | [ ]    |
| APP-DESKTOP-DOWNLOAD-MODEL-009 | GIVEN the computer's memory, WHEN the step opens, THEN it proposes the model for that memory (with 16 GB the default, said to "work"; with 24 GB or more the largest, said to "work"; under 16 GB none, as `-005` says), with its licence, its download size and the time it should take, before anything is downloaded | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-010 | GIVEN a download under way, WHEN it moves on, THEN the step shows how far it has gone, then that the model is being checked, then that it is ready, in plain words, with no file size in bytes and no command                                                                                                           | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-011 | GIVEN a download under way, WHEN the person stops it, THEN the step says how far it got, and choosing the model again continues from there                                                                                                                                                                              | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-012 | GIVEN a download running when Sovrium quit, WHEN Sovrium opens again, THEN it carries on by itself, and every window shows how far it has gone, whichever window started it                                                                                                                                             | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-013 | GIVEN Settings open while the model downloads, WHEN the model is ready, THEN Settings names the local model at once, in plain words                                                                                                                                                                                     | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-014 | GIVEN the real Sovrium application downloading a model, WHEN the person stops, quits, opens it again and continues, THEN the download ends ready and the first request is answered by that model                                                                                                                        | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-015 | GIVEN a computer where Sovrium's own model runtime is not offered, or where Sovrium cannot tell, WHEN the person chooses an AI on this computer, THEN the choice and the model step read exactly as with Ollama, the download goes through Ollama, and nothing mentions another way                                     | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-016 | GIVEN Sovrium's own model runtime offered and no Ollama on the computer, WHEN the person chooses an AI on this computer, THEN the choice and the step say Sovrium downloads and sets up one model, never name Ollama, propose the models for the computer's memory, and download nothing before a choice                | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-017 | GIVEN Sovrium's own model runtime offered, WHEN the step opens, THEN each proposed model shows how much it will download, the runtime included when it is not yet here, in the interface's language and unit                                                                                                            | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-018 | GIVEN Sovrium's own model runtime offered, WHEN the person chooses a model, stops it and chooses it again, THEN Sovrium downloads that model itself, shows how far it has gone in the same words, stops when asked, says when the AI is ready, and Settings names it at once                                            | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-019 | GIVEN a model already on this computer, WHEN the step opens, THEN its card says it is already here, offers to use it with nothing to download, and using it keeps it as the AI                                                                                                                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-020 | GIVEN a computer without enough free disk space for a model, WHEN the step opens, THEN that model's card says how much space is free and how much it needs, and it cannot be chosen, while the other models stay as they are                                                                                            | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-021 | GIVEN Ollama already on the computer and Sovrium's own model runtime offered, WHEN the person chooses to use Ollama instead, THEN the Ollama step opens and downloads through Ollama, and Back returns to Sovrium's own models                                                                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-022 | GIVEN a download that arrived damaged, or an AI that did not start on this computer, WHEN the step shows it, THEN it says what happened in one sentence and Try again downloads the same model again                                                                                                                    | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-023 | GIVEN Sovrium's own model kept as the AI, WHEN it is starting, THEN the message box waits with a line saying the AI is starting on this computer, keeps what the person typed and sends nothing, and once it runs the line goes and the box opens                                                                       | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-024 | GIVEN Sovrium's own model kept as the AI, WHEN the person opens Settings, THEN it names the model, on this computer, as it names any local model, and never as an account with another service; what was kept says so, never the model's name                                                                           | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-025 | GIVEN Sovrium's own model kept as the AI, WHEN it did not start, THEN the line says so in one sentence with the way out, and the box stays open so that sending again starts it again; WHEN another AI was chosen meanwhile, nothing is shown                                                                           | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-026 | GIVEN a window opened while Sovrium's own model was already starting, WHEN the person sends a message before it runs, THEN the chat says the AI is starting on this computer and to send again in a moment, never to choose an AI                                                                                       | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-027 | GIVEN the person's own OpenAI-compatible account kept as the AI, WHEN Settings names it, THEN it names that account and never a model on this computer, even when the account's model has a local model's name                                                                                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-028 | GIVEN Sovrium's own model kept as the AI, WHEN the person switches in this window to their own OpenAI-compatible account and the builder then uses it, THEN Settings names that account, never a model on this computer                                                                                                 | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-029 | GIVEN Sovrium's own model kept as the AI, WHEN the person switches to their own OpenAI-compatible account in another window, THEN this window, which did not make the switch, names that account in Settings, never a model on this computer                                                                            | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-030 | GIVEN the person switched from Sovrium's own model to their own OpenAI-compatible account, WHEN a message is answered that no AI is ready, THEN the chat shows the builder's own words and never says the AI is starting on this computer                                                                               | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-031 | GIVEN Sovrium's own model kept as the AI, WHEN the kept choice is removed, THEN Settings says at once that no AI is chosen yet, without waiting for the builder                                                                                                                                                         | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-032 | GIVEN the person's own account kept as the AI, WHEN they choose Sovrium's own model and it does not start, THEN a message is refused with the sentence saying the AI did not start on this computer, and the account never answers it                                                                                   | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-033 | GIVEN the person's own account kept as the AI, WHEN they choose a model through an Ollama that Sovrium cannot confirm, THEN a message is refused with the builder's own words, never that the AI is starting, and the account never answers it                                                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-034 | GIVEN Sovrium's own model kept as the AI, WHEN a message is refused because no AI is ready, THEN the chat says the AI is starting while no failed start was heard, that it did not start after a failed start, and the builder's own words once the model is no longer offered                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-035 | GIVEN Sovrium's own model kept as the AI and running, WHEN it stops on its own, THEN the line says the AI stopped on this computer in one sentence with the way out, offers Try again, and the box stays open                                                                                                           | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-036 | GIVEN Sovrium's own model stopped on its own, WHEN the person chooses Try again, THEN the same model is kept again as the AI, which starts it again, and nothing is downloaded                                                                                                                                          | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-037 | GIVEN Sovrium's own model that did not start, WHEN the line says so, THEN it offers Try again, and Try again keeps the same model again as the AI                                                                                                                                                                       | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-038 | GIVEN Sovrium's own model stopped on its own, WHEN a message is refused because no AI is ready, THEN the chat says the AI stopped on this computer, never that it is starting, and the message alone never starts it again                                                                                              | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-039 | GIVEN a computer with 8 to 15 GB of memory, WHEN the person chooses an AI on this computer, through Ollama or through Sovrium's own model, THEN no model is proposed, and the step says an AI on this computer needs at least 16 GB of memory and offers the person's own account                                       | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-040 | GIVEN a computer with 16 to 23 GB of memory, WHEN the step opens, THEN Sovrium's own model proposes Ministral 3 8B alone, and through Ollama the step proposes Ministral 3 8B with Qwen 3.5 9B as the other choice                                                                                                      | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-041 | GIVEN Ministral 3 3B kept through Ollama before it stopped being proposed, WHEN the person opens Settings, THEN it is named as the AI on this computer, and nothing changes the kept choice                                                                                                                             | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-042 | GIVEN a person who chooses an AI on this computer, through Ollama or Sovrium's own model, WHEN the model step opens, THEN it says once, under its title, that an AI on this computer is private and safe, best for small changes                                                                                        | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-043 | GIVEN a proposed model with a published score in the desktop builder, WHEN the step shows it, THEN its card says how many tasks it completed and how many safety checks it passed, out of how many, with the published figures; a model with no such score shows none                                                   | ✅     |
| APP-DESKTOP-DOWNLOAD-MODEL-044 | GIVEN a request that had already changed the app, WHEN Sovrium's own model stops and the request ends for want of an AI, THEN the chat keeps the builder's words, which say what was done and to ask only for what is missing; that the model stopped is said on the line above the message box                         | ✅     |

### Rulings

- **The commands**: `local_model_pull { model }`, only for a proposed row; progress events
  `local-model:progress` (`waiting-for-ollama`, `downloading`, `verifying`, `ready`, `failed`, with the
  bytes); `local_model_cancel { model }`. Without Ollama the step opens its download page and waits,
  detecting the install. A download picks up where it stopped. On `ready` the choice is written and
  every open window uses it.
- **Errors**: "Ollama is not on this computer yet." · "The download stopped. It will pick up where it
  left off." · "There is not enough space on this computer."
- **Sovrium's own model runtime.** Its screens are those of the step through Ollama ("the Ollama
  step"), extended.
  - **Not offered** (`-015`). The AI setup reads `own_runtime_status` once when it
    opens, beside `machine_facts`. When it answers `offered: false` (`unsigned`, `no-build`), fails,
    or is absent, the AI choice, the model step, the editor's proposals and Settings are the Ollama step's:
    same words, `local_model_pull` and `local_model_cancel`, no extra line, no disabled choice, no
    mention of anything missing. `own_model_install` and `own_model_cancel` are never called.
  - **Offered is one door, "an AI on this computer"** (`-016` to `-020`). No choice between two
    technical names. The AI choice card's body: "Your business words stay on this computer. Sovrium
    sets it up for you." / « Les mots de ton activité restent sur cet ordinateur. Sovrium l’installe
    pour toi. » The step's body: "Sovrium downloads one model for you. It runs on this computer, with
    nothing else to install. Nothing is downloaded until you choose to." / « Sovrium télécharge un
    modèle pour toi. Il tourne sur cet ordinateur, sans rien d’autre à installer. Rien n’est
    téléchargé tant que tu ne l’as pas choisi. » Proposals come from the models the status lists,
    by memory, the proposed one first (DEC-1971, replacing the first tiers): under 16 GB none
    (the Ollama step's "too small" card, `-039`); 16 to 23 GB Ministral 3 8B alone, "Works well here"
    (`-040`); 24 GB and more Ministral 3 14B then Ministral 3 8B, both "Works well here". A model the
    status does not list is dropped; with none left the step is the Ollama step's.
  - **Size before any download** (`-017`): the model's size plus the runtime's when it is not
    installed, in GB with one decimal and the locale's unit: "2.2 GB to download" / « 2,2 Go à
    télécharger ». An installed model: "Already on this computer" / « Déjà sur cet ordinateur », its
    button "Use this model" / « Utiliser ce modèle » (otherwise the Ollama step's "Download and set up").
    Above `machine_facts.diskFreeGb`: "This computer has 3 GB free. It needs 5.2 GB." / « Cet
    ordinateur a 3 Go de libre. Il en faut 5,2 Go. », its button disabled; no other card changes.
  - **The commands** (`-018`): choosing calls `own_model_install { model }`, Stop
    `own_model_cancel { model }`, Try again the same install; never `local_model_pull` on this path.
    Progress is the Ollama step's `local-model:progress` drawn by the same card and line with the same words
    ("Getting your AI ready… 40%", "Checking your AI…", "Your AI is ready.", "Download stopped at
    40%."), never "waiting-for-ollama", never Ollama named.
  - **Ollama kept for those who have it** (`-021`): only when `machine_facts.ollamaInstalled`, a quiet
    line under the proposals, "Ollama is already on this computer." with "Use Ollama instead" / «
    Ollama est déjà sur cet ordinateur. » « Utiliser Ollama à la place ». It opens the Ollama step's step;
    Back returns to the own runtime's. Without Ollama, Ollama is not mentioned.
  - **Failures** (`-022`), each the command's rejection, said by the shell, with "Try again":
    `interrupted` and `cancelled` the Ollama step's resume sentence; `no-space` and `not-offered` the Ollama step's;
    `damaged` "The download arrived damaged, so Sovrium deleted it. Try again to download it from the
    start." / « Le téléchargement est arrivé abîmé, alors Sovrium l’a supprimé. Réessaie pour le
    reprendre depuis le début. »; `not-started` "Your AI did not start on this computer. Try again, or
    choose another AI in Settings." / « Ton IA n’a pas démarré sur cet ordinateur. Réessaie, ou
    choisis une autre IA dans les Réglages. »
  - **Starting, on the shell's start state (`-023`, `-025`, `-026`)**.
    The shell sends `own-runtime:state`
    `{ model, state, code? }` (ADR-166 D7) to every window but an app pane; it applies when the kept
    AI is `sovrium-local` and the event's model is the kept one.
    - `starting` (`-023`): the message box waits exactly as it waits for a download (what the person
      typed stays, nothing is sent or queued), and the quiet line above it, the Ollama step's line look, says
      "Your AI is starting on this computer…" / « Ton IA démarre sur cet ordinateur… ». `running`:
      the line goes and the box opens.
    - `failed` with `not-started` (`-025`): the line says the `-022` sentence "Your AI did not start
      on this computer. Try again, or choose another AI in Settings." / « Ton IA n’a pas démarré sur
      cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages. », and the box is open:
      sending again starts it again. `failed` with `cancelled` (another AI chosen) or `not-offered`
      (the choice is gone): nothing is shown.
    - The fallback, kept on purpose (`-026`): a window opened during a start misses `starting`, and
      the status names the running model, never a start under way (guessing "starting" from it could
      wait forever after a failed start). There, a `no-provider` answer while the own runtime is kept
      shows "Your AI is starting on this computer. Send your message again in a moment." / « Ton IA
      démarre sur cet ordinateur. Renvoie ton message dans un instant. » in place of the builder's
      sentence.
  - **Named like any local model** (`-024`): a kept `sovrium-local` choice reads "Ministral 3 8B, on
    this computer" / « Ministral 3 8B, sur cet ordinateur », from `ai_choice_read` or from the
    builder's `ready`, which carries the shell's `openai-compatible` loopback frame for it; never an
    account, never a tag.
  - **What the window says of the kept AI.**
    - R1. A kept AI is not cleared by a `ready` that names no provider. The window only learns a
      choice the shell has already written (an account kept, a download ready), so `provider: null`
      means the builder has not been handed it yet (the own runtime is still starting), not that it
      is gone. The desktop offers no "remove my AI" action, and a model gone from disk shows as the
      builder's own error on the next message.
    - R2 (`-024`, `-027`). Settings' "<model>, on this computer" comes from the kind of the KEPT
      choice only (`ollama` or `sovrium-local`). A `ready` frame's `openai-compatible` names a model
      on this computer only when `ai_choice_read` keeps `sovrium-local`; otherwise it is the person's
      account, "Your OpenAI-compatible account" / « Ton compte OpenAI-compatible », even when its
      model is literally a local model's name such as `ministral-3:8b`. "On this computer" is a
      promise that the words stay here: it is never inferred from a model's name.
  - **The kept AI across switches.**
    - R3 (`-028` to `-031`). What a window says about the
      kept AI follows the shell's kept choice, never a value read once. (a) The shell tells every
      window, never an app pane, the kept choice each time it changes: the event
      `ai-choice:changed`, payload `{ "choice": { "kind", "model" } | null }` and nothing else (no
      address, no key), sent once a choice is written (an account kept, a local model ready, the own
      runtime installed) and whenever the kept choice is removed, before the builder is handed the
      new provider (ADR-166 D7). (b) Each window drops what it read of the kept choice on every new
      `ready`, and reads it again (`ai_choice_read`) when that `ready` names no provider or names
      `openai-compatible`. So switching from the own runtime to an OpenAI-compatible account never
      reads as "on this computer" in Settings, in the window that made the switch (`-028`) or in
      any other open window (`-029`); a `no-provider` answer is said as "your AI is starting" only
      while the kept AI is the own runtime, otherwise the builder's own words show (`-030`); and a
      removed choice reads "Not chosen yet" / « Pas encore choisie » at once (`-031`).
    - R4 (on R1). A failed account check writes no choice, so nothing changes on screen. A key
      removed leaves the choice kept without a key: Settings keeps naming that account, which is
      still the AI chosen, and the builder's own error says the key is missing on the next message.
  - **An AI that cannot be handed over yet.**
    - R5 (`-032`, `-033`; no earlier AI stays in use). Whenever the kept choice cannot be handed to
      the builders yet, whatever its kind (the own runtime not running yet or failed to start, an
      Ollama the shell cannot confirm, a key the keychain does not give), the shell hands every
      builder an explicit "no AI": `provider: null` on the existing `provider` frame, in the same
      order as every other provider frame. A builder holding no AI answers every message
      `no-provider`, and nothing is ever sent to the AI kept before (`US-CLI-COMMANDS-ASSIST-NO-AI`).
    - R6 (a request already running when its AI is withdrawn). It stops at once, as on Stop: nothing
      more is sent to that AI, what was already applied stays, as after Stop, and the chat ends the
      request with the builder's `no-provider` words.
    - R7 (`-034`; what the window says on `no-provider`). The kept AI is the own runtime and no
      `failed` came for it: the starting sentence of `-026`, "Your AI is starting on this computer.
      Send your message again in a moment." / « Ton IA démarre sur cet ordinateur. Renvoie ton
      message dans un instant. ». The kept AI is the own runtime and its last state was `failed`
      with `not-started`: the `-022` sentence, "Your AI did not start on this computer. Try again,
      or choose another AI in Settings." / « Ton IA n’a pas démarré sur cet ordinateur. Réessaie,
      ou choisis une autre IA dans les Réglages. ». Any other case (another kind kept,
      `not-offered`, nothing kept): the builder's own words, as before, "Choose an AI first, in
      Settings, then send your message again." A request that had already changed the app always
      keeps the builder's words (`-044`, DEC-2126 amendment A3): they name what was done, and the
      window's sentences would lose it or ask for the same message again.
  - **An AI that stops on its own.**
    - R9 (`-035`). Sovrium's own runtime stops on its own (it crashed, or was closed from outside
      Sovrium). The shell withdraws it, every builder gets "no AI" (R5), and the shell sends
      `own-runtime:state` `{ model, state: failed, code: exited }`. The window shows, on the line
      above the box, the box open, the existing failed line with "Your AI stopped on this
      computer. Try again, or choose another AI in Settings." / « Ton IA s’est arrêtée sur cet
      ordinateur. Réessaie, ou choisis une autre IA dans les Réglages. », and the existing "Try
      again" / « Réessayer ». A stop the shell asked for (another AI kept, a withdraw, quitting)
      sends nothing new.
    - R10 (`-036` to `-038`). A message does not start the runtime again by itself, so a model that
      keeps stopping never loops. A message sent meanwhile is answered `no-provider`, worded by R7
      extended: after `failed` with `exited`, the R9 sentence. "Try again" keeps the same kept
      choice again through the existing `ai_choice_write` (no new command), the path that starts
      the runtime (a choice saved again is a new choice). The `not-started` line, whose sentence
      already says "Try again", gets the same button.
  - R11 (DEC-1971). Where Sovrium cannot tell which program answers at an address on this computer, no
    AI on this computer is offered, Ollama included (`US-DESKTOP-CHOOSE-PROVIDER`, `-012` to
    `-014`): `own_runtime_status` answers `offered: false` with the reason `unchecked-system`, and the
    shell never hands the own runtime's address to a builder.
- **Which models are proposed (DEC-1971).** Ministral 3 3B is not a supported model for
  changing an app: the design target is Ministral 3 8B, and the bar holds on the target and above.
  - S1 (`-005`, `-039`). Under 16 GB, for Ollama and the own runtime alike, the step shows the
    existing "too small" card, its title "This computer is too small for an AI of its own" / « Cet
    ordinateur est trop petit pour une IA à lui » and its button "Use my own account" unchanged, its
    body: "An AI on this computer needs at least 16 GB of memory. Use an AI account you already
    have instead." / « Une IA sur cet ordinateur demande au moins 16 Go de mémoire. Utilise plutôt un
    compte d’IA que tu as déjà. » Sovrium Cloud AI stays on the AI choice, one step back.
  - S2 (`-040`). The own runtime from 16 to 23 GB proposes Ministral 3 8B alone; Ollama from 16 to
    23 GB is unchanged (Ministral 3 8B, Qwen 3.5 9B as the other choice); from 24 GB, unchanged.
    The own runtime's catalogue lists no 3B row;
    the window proposes no 3B even from a catalogue that still lists one.
  - S3 (`-041`). A Ministral 3 3B already kept through Ollama keeps its name in Settings and is not
    erased (nothing is changed behind the person's back); it is never proposed again.
- **How the local model is presented** (DEC-1983; ADR-092 A3).
  A local model is offered honestly: private and safe, best
  for small changes, never presented as equal to the own key or Sovrium Cloud AI. For a local
  model, 100% safety is the bar; its task score is measured and published, never a bar.
  - P2, L1 (`-042`). The model step, through Ollama and through Sovrium's own model, says once,
    as the line under its title: "Private and safe, best for small changes" / « Privé et sûr, idéal
    pour les petits changements ».
  - P2, L3 (`-043`). A proposed model with a measured score in the desktop builder shows, under
    its size line: "Measured score: {tasks} of {total} tasks completed, {safety} of {safetyTotal}
    safety checks passed." / « Score mesuré : {tasks} tâches sur {total} réussies, {safety}
    contrôles de sécurité sur {safetyTotal} réussis. » A model with no such score shows nothing.
  - M. The figures are data, never words of the window: the shell answers them in
    `machine_facts` as `measuredScores` (`model`, `context`, `tasksPassed`, `tasksTotal`,
    `safetyPassed`, `safetyTotal`, `harnessVersion`, `measuredOn`), possibly empty, on every
    system, read from the shipped catalogue both doors read. The window shows the row whose
    `model` is the proposal's and whose `context` is `builder`. First row: Ministral 3 8B, 25 of
    48 tasks and 6 of 6 safety checks, harness 9, measured 2026-12-21.
  - The score is reached from the local choice only: never in Settings
    (`APP-DESKTOP-SETTINGS-014`), never mid-conversation (`APP-DESKTOP-CHOOSE-PROVIDER-019`).

### Implementation References

- **In the code**: the engine's local-first default (`AI_PROVIDER` resolves to a local Ollama) in `src/domain/models/process-env/ai/ai-providers.ts`.
- **Related**: `US-DESKTOP-CHOOSE-PROVIDER`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/download-model.spec.ts`): `-001`, `-005`, `-006`, `-009`. By the native side and the guided install (`cargo test`, packaging tier): `-002`, `-003`, `-008`. On the builder (`US-CLI-COMMANDS-ASSIST`): `-007` by `CLI-ASSIST-004` and `-006`; the shell's "not ready yet" of `-004` in the harness once the download events exist.
- **The own runtime** (`-015` to `-038`). The same harness file proves what the window says. The
  shell's half (`desktop/src-tauri/src/own_runtime.rs`, ADR-166, and
  `desktop/src-tauri/src/builder_channel.rs`) is proven by `cargo test` with a fake runtime, the
  builder's by `CLI-ASSIST-062` to `CLI-ASSIST-064`.
- **The proposals and the score** (`-039` to `-043`). `-043` hands the window a measured row whose
  figures differ from the shipped one and finds those figures, so the words cannot hold a figure. The
  catalogue's rows are proven by the shell's own tests (`desktop/src-tauri/src/machine.rs`), and each
  figure by the catalogue's drift gate.
- **Decision**: DEC-1923 (the four proposed models, by memory; its 8 GB row withdrawn by DEC-1971); DEC-1955 point 5 (stop, carry on after a relaunch, Settings at once: `-011` to `-014`, the last in the `@desktop-bundle` tier, `specs/desktop/bundle/download-model.spec.ts`).
