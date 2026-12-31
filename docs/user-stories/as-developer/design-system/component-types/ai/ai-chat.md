# Design System — `ai-chat`

> **Feature Area**: Design System — the conversation panel, composed from the conversation primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts`
> **E2E Spec**: `specs/design-system/component-types/ai/ai-chat.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Message, Message Scroller, Marker, Attachment, Input Group

---

## Overview

`ai-chat` is a composition of the conversation primitives, in their own anatomy: the transcript is a `message-scroller`, each turn a `message` around a bubble, the typing indicator and the history break are `marker`s, a picked file is an `attachment`, and the composer is an `input-group`. The panel an agent answers in and a thread an author lays out by hand read as one product, and a fix to one reaches the other. The chat has test hooks of its own (`chat-messages`, `chat-input`, `chat-send`, `chat-attach`, `chat-voice`, `chat-loading`, `message-<index>`, `data-message-role`), beside the primitives' `data-slot` names.

The panel itself keeps its card surface and its drawn border, which the forms-and-chat theming story already holds.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: a chat panel built from the conversation primitives

**As a** schema author,
**I want to** drop an `ai-chat` on a page and have its transcript, turns, status lines and composer drawn as the same message, message-scroller, marker, attachment and input-group components I can place myself,
**so that** the chat an agent answers in and the threads I lay out by hand read as one product, and a fix to a primitive reaches the chat too.

### The transcript is a `message-scroller`

The transcript (`chat-messages`) is the scroll frame of a `message-scroller`: a log that announces the turns added to it and scrolls itself, inside the panel's `chatHeight`, so a long conversation never pushes the composer out of the box. The page the server sends draws the same frame the mounted chat draws, so nothing is repainted when the scripts arrive (`-001`).

### Every turn is a `message`

Each turn is a `message` whose content is a bubble holding exactly the message text — no author line and no time inside the turn, so the turn reads as what was said (`-002`). The reader's turns sit at the inline end of the transcript and the assistant's at the inline start, which a right-to-left page mirrors (`-003`). The reader's bubble paints the primary role and its text the primary foreground; the assistant's bubble paints the muted role (`-004`).

### Status lines are `marker`s

While the assistant is responding, the typing indicator (`chat-loading`) is a live marker inside the transcript, which a screen reader announces; Send stays disabled until the reply lands, and the marker leaves when it does (`-005`).

With `showHistory`, the replayed turns of the previous conversation are closed by a separator marker reading "Earlier conversation", and the turns of this visit follow it (`-006`). The label is engine copy and follows the page language — "Conversation précédente" on a French page (`-007`). When nothing was replayed — a first visit, or a chat without `showHistory` — there is no separator (`-008`).

### The composer is an `input-group`

The composer form holds an `input-group`: the message field is a multi-line text area (still named `message` and labelled "Message"), and the Attach, voice and Send buttons sit in an addon along its bottom edge. Send keeps the primary fill and is disabled while the draft is empty. The served page draws the same anatomy, so the composer does not jump when the chat mounts (`-009`). Enter sends the message; Shift+Enter starts a new line in it (`-010`).

### Attachments are `attachment`s, and the assistant does not receive them

With `allowAttachments`, Attach opens the browser's file picker. Each picked file appears in the composer, above the text area, as an `attachment` chip in its `idle` state — not a finished upload — carrying its name, a description reading its size and "Not sent to the assistant" (`12 KB · Not sent to the assistant`; "Non transmis à l’assistant" on a French page), and a button that removes it (`-011`). On send, the chips leave the composer and the reader's turn carries them under its bubble, still `idle`, with the same description and no remove button, while the request to the agent carries the message text only (`-012`). Without `allowAttachments` there is no Attach button, no file picker and no chip (`-013`).

The line on the chip is the point of this criterion. The agent reads text only, so a file the reader picks never reaches it; a chip that looked delivered — a finished upload, with no word about where it went — would let the reader believe the assistant answered with the file in hand. The chip says where the file went, before the reader sends and after.

### No legacy design variables

No part of the panel — the panel itself, the transcript, the turns, the markers, the chips or the composer — reads a design variable of the retired pre-shadcn palette; every colour comes from a shadcn role (`-014`).

### The panel draws what the agent does

> These criteria draw what the single agent runtime streams. They are the panel's contract: which slot, which hook, which state. What the server emits is specified beside the agent, in the [chat stories](../../../ai/chat/index.md#where-a-criterion-lives).

**Streaming (`-015`).** A turn goes to `POST /api/ai/chat/stream`. The assistant's `message` appears with the first `content` event and carries `data-streaming="true"` until `done`. Its bubble grows as the parts arrive. The responding marker (`chat-loading`) shows only until that first part.

**Markdown (`-016`).** An assistant bubble renders its text as Markdown (emphasis, lists, links, code) and passes the HTML through the one canonical sanitizer, so a `<script>` or an event handler in a reply never reaches the page. The reader's own turn stays text, exactly as typed.

**Stop (`-017`).** While a reply streams, the composer's last button is Stop (`chat-stop`, slot `input-group-button`, named "Stop"), in place of Send. Pressing it posts `{ sessionId }` to `POST /api/ai/chat/stop`. The answer keeps what arrived (`data-stop-reason="stopped"`) and ends with a `marker` (`chat-stopped`) reading "Stopped", which is engine copy and follows the page language. Send comes back.

**Tool lines (`-018`).** Each `tool_call` is a `marker` (`chat-tool`) inside the assistant's `message-content`, before the bubble. `data-tool-name` holds the tool's name and the `marker-content` names it. `data-tool-state` moves from `running` to `done`, `failed`, `pending-approval` or `denied` as the `tool_result` arrives. The bubble holds the reply only. A built-in tool reads as a sentence: `load_skill` reads "Reading skill quote-review", so the skills of an agent need no other surface (B4).

**Reasoning (`-019`).** `reasoning` events are a `marker` (`chat-reasoning`) holding a `<details>` whose summary reads "Reasoning". It is collapsed by default, sits outside the bubble, and is never part of the saved reply.

**Approval (`-020`, `-021`).** A tool call held for approval is its tool line in state `pending-approval`, with an Approve button (`chat-approve`) and a Deny button (`chat-deny`). A decision posts `{ "decision": "approve" | "reject" }` to `POST /api/ai/chat/approvals/{approvalId}`, whose response is the stream of the resumed turn. The buttons leave, the line ends `done` or `denied`, and the agent's reply is drawn in the same answer. A reader whose role cannot decide sees the line without buttons.

**Uploads (`-022`, `-023`).** With an `id` and an `attachments` block (`{ bucket, accept, maxSizeMb }`), a picked file is uploaded at once to `POST /api/ai/chat/attachments?chat=<component id>`. Its chip goes through the states of the `attachment` type: `uploading`, then `processing` while the server extracts the text (only if extraction outlives the upload request), then `done` with `data-attachment-id`, or `error`. A `done` chip reads its size and no longer says "Not sent to the assistant". Send waits while a chip is uploading. On send, the request carries `parts`: the text, then one `{ type: "file", attachmentId }` per `done` chip. The reader's turn carries the chips in `done`, each linked to `/api/ai/chat/attachments/{id}`. A refused file (`415`, `413`) is an `error` chip whose description says why ("This file type is not accepted", "This file is larger than 10 MB"), and it is not sent. An image chip uses the `image` media variant. When the model is not declared vision-capable, the server refuses the turn with `422` and the error line reads that the assistant cannot read images.

**Citations (`-024`).** Each number the answer cites becomes a link (`chat-citation`) to its source. The sources are drawn under the bubble (`chat-sources`) as `attachment` chips in `done`, titled by their label, with the excerpt as their description. Only the answer's text is linked (`-026`): a number written inside a link, in its title for instance, is left as it is, and the link keeps its title, its new tab and its `rel`.

**Edit, regenerate, branches (`-025`).** Each turn's `message-footer` holds its actions. The reader's turn has Edit (`chat-edit`), which opens a text box named "Edit message" and a "Save and send" button. The assistant's turn has Regenerate (`chat-regenerate`). A turn with siblings shows a pager (`chat-branch`) reading "2 / 2", with "Previous answer" and "Next answer" buttons (or "Previous version" and "Next version" on a question).

**A decision the server no longer holds settles (`-027`).** A held call can be decided elsewhere first (another tab, another device), or wait too long. When a decision then answers `404` or `409`, the tool line settles into the state `closed`: the Approve and Deny buttons leave, and the line reads the tool name, then " · No longer waiting for a decision. Ask again if you still need it." ("Plus en attente de décision. Redemandez si vous en avez encore besoin." on a French page). No failure line is drawn and nothing is sent again: the reader's question is never re-sent as a duplicate turn.

**A decision that fails on the way stays decidable (`-028`).** When a decision fails for any other reason (a `5xx`, the network), the call is still waiting: the line keeps `pending-approval` with Approve and Deny enabled, and the failure line shows. Its Retry repeats the decision, with the same body to the same approval, never the question.

**Tool lines say their state in words (`-018`, `-021`, `-031`).** After the tool name and " · ", a running line reads "Running…" ("En cours…") for as long as the tool runs, a denied line "Denied" ("Refusé"), a failed line "Failed" ("Échec"); a done line adds nothing. A held line reads "Waiting for your approval" ("En attente de votre accord"). A running line can only be drawn if the `tool_call` event reaches the window when the call starts, before its `tool_result`; a turn that sends both together once every call has resolved never shows one (`-031`).

**A replayed answer is Markdown too (`-006`).** With `showHistory`, an assistant answer replayed from the history renders its Markdown through the same sanitizer as a live answer: bold is bold and a list is a list, never the raw `**` and `- ` characters.

**The conversation list says what it is doing (`-029`).** For a chat with `conversations`, the Conversations button carries `aria-busy="true"` while the list is read, and the open list reads "Loading conversations…" ("Chargement des conversations…"). An empty list reads "No earlier conversations yet." ("Aucune conversation pour le moment.") under New conversation. A list that could not be read says "Conversations could not be loaded." ("Les conversations n’ont pas pu être chargées."), which no empty list does, with a Retry ("Réessayer") button that reads it again. A conversation with no title reads "Untitled conversation" ("Conversation sans titre"), never its session id. The current conversation's link carries `aria-current="page"`. Escape closes the list and returns the focus to the Conversations button. What the list holds, and choosing one, is specified with the agent (`APP-AI-CHAT-CONV-001`).

**The chrome follows the page language (`-030`).** Every engine word of the panel is chrome, like the failure line: on a French page Send reads "Envoyer", Attach "Joindre" (named "Joindre un fichier"), the voice button "Parler" and, while it records, "À l’écoute…", Stop "Arrêter". The transcript log is named "Messages du chat" ("Chat messages"), the suggestions group "Questions suggérées" ("Suggested questions"), and a chat with no placeholder of its own reads "Posez une question…" ("Ask a question…"). The text area stays named "Message". The served page draws the same words, so nothing changes language when the chat mounts. The French copy addresses the reader as "vous", like the rest of the engine's French.

**Keyboard focus never falls to the page (`-017`, `-020`, `-021`, `-025`).** When the control the reader used goes away, the focus goes somewhere useful. After Stop, and after Approve or Deny, it is in the message box. After Regenerate, it is on the new answer's Regenerate. After a pager button it stays on that button; when that button has nowhere further to go and is disabled, it moves to the pager's other button. Edit puts the focus in the "Edit message" box, which takes the place of the question's bubble while editing; Escape cancels the edit, brings the bubble back and returns the focus to Edit.

**Not here.** The conversation list (`US-AI-CHAT-CONVERSATIONS`) and the agent-mode questionnaire of `ask_user` (`US-AI-CHAT-ASK-USER`) are specified with the agent. They depend on routes and pauses that only the agent has. Their window criteria are `APP-AI-CHAT-CONV-001` and `APP-AI-CHAT-ASK-008` and `-009`.

### The parts of an answer on Trace

> Trace is internal anatomy: it is drawn inside `ai-chat` only, and it is not a component type an author can place. These criteria draw the parts of an answer that `-018` to `-021` and `-031` describe as Trace lines, with the test hooks `chat-tool`, `data-tool-name`, `data-tool-state`, `chat-reasoning`, `chat-approve`, `chat-deny`.

**A tool line is a Trace line (`-032`).** Each tool the agent calls is a `trace-line` inside the answer's `trace`, before the bubble. The line has an icon (`trace-icon`), a title naming the tool (`trace-title`, `record.list`), and a description saying its state in words (`trace-description`): "Failed", "Denied", "Running…", "Waiting for your approval". A done line has no description. The line's `data-status` says where it stands: `running`, `error` for a failed call, `pending` for a held one, and no status at all once it is settled.

**A running line shimmers (`-033`).** While a tool runs, its line carries `data-status="running"` and its title shimmers, an animation that stops once the tool has answered. The shimmer is the only motion in the panel; a reader who asks for reduced motion keeps the words "Running…" and loses the animation.

**The reasoning is a collapsed Trace line (`-034`).** The model's reasoning is a `trace-line` titled "Reasoning" ("Raisonnement" on a French page), closed by default. Its trigger (`trace-collapsible-trigger`) says whether it is open (`aria-expanded`), and opening it shows the reasoning in `trace-collapsible-content`, without the model's `<think>` tags. It stays outside the bubble and is never part of the saved reply.

**A held call is a pending Trace line (`-035`).** A call held for approval is its line in `data-status="pending"`, reading "Waiting for your approval", with Approve and Deny inside the line: shadcn's Confirmation pattern. Once decided, the buttons leave, and the line settles with no status (approved and run) or reads "Denied".

**A tool line opens onto what it was given and returned (`-036`, `-037`, `-038`).** The line is a Trace collapsible, closed by default. Opening it shows two small Code Blocks (`data-size="sm"`), titled "Input" and "Output" ("Entrée" and "Sortie" on a French page). They hold the `input` and `output` previews the stream carries (`APP-AI-CHAT-TOOL-028`). An output cut at 2,000 characters says so in its footer ("Showing the first 2,000 characters"). A failed call draws its Output with `data-variant="destructive"`. A call held for approval shows its Input only, since nothing has run (`-037`). The card shows only what the reader may read herself: a field her role may not read is in neither block, even when the agent's role reads it (`-038`, DEC-640).

**The context meter (`-039`, opt-in through `showUsage`, DEC-642).** An `ai-chat` with `showUsage: true` ends each answer with a meter reading the tokens its turn used, from the `usage` the stream's `done` event reports: "1,242 tokens". Hovering the meter splits the count into input and output tokens. There is no percentage of a context window: the runtime does not know the model's window, so a percentage would be a guess. The key is off by default, and an answer whose provider reports no usage shows no meter.

**Code in an answer is a small Code Block (`-040` to `-044`, DEC-645).** A fenced block in an assistant answer is drawn on the same Code Block anatomy as a `code` component and a docs fence, at `data-size="sm"`: a `figure` (`code-block`) holding a header (`code-block-header`) whose title (`code-block-title`) reads the language the fence names (`sql`), never a guessed filename, then the copy button (`code-block-copy-button`, named "Copy"), then the code (`code-block-content`) with one line part per source line. A fence that names no language has no title, and keeps its copy button. The paragraphs around the fence stay outside the block, and nothing in the block carries an inline `style` (`-040`). A fence in a language the highlighter knows is coloured by token: each token is a `tok-*` class inside its `code-block-line-content`, and the block's text is the code exactly as written (`-041`). The copy button copies the code exactly as the answer wrote it, with no title and no fence markers, and confirms through `data-copied` and the polite "Copied" announcement every Code Block has (`-042`). The answer is still rendered and sanitized on the server; the window receives the framed block and ships no Markdown renderer and no highlighter.

**A fence still being written is framed already (`-043`).** While the answer streams, a fence the model has opened and not yet closed is drawn in its frame, title included, with the lines received so far; it has no copy button until it closes, since copying half a block would hand the reader code that does not run. The block is never drawn as a bare `<pre>`, at any point of the stream, so nothing jumps when the fence closes except the copy button appearing.

**The reader's own fence stays as typed (`-044`).** A fence the reader writes in her own message is her text, exactly as typed, backticks included: no Code Block, no highlighting, like the rest of her turn (`-016`).

### The answer reads as a message, set with Typeset

> An answer is set with shadcn/ui's Typeset in its chat preset (DEC-644). They are measured as ratios of the bubble's own text size, so they hold whatever size a theme gives the bubble.

**One Typeset container in the chat preset (`-045`).** The element that holds an answer's rendered blocks carries `typeset typeset-chat`, and every block of the answer (its paragraphs, lists and code blocks) is a direct child of that one container. Its paragraphs read at the bubble's own text size, with a 1.6 leading, and stand 1em apart: one line of their own size between two paragraphs, a tighter rhythm than an article's, because an answer reads as a message. The size holds on a phone too: Typeset alone would set an article an eighth larger on a narrow screen, and an answer keeps the size of the question beside it. The reader's own turn is not typeset: she typed text, not rendered blocks, so her bubble keeps the bubble's own leading, the one the answer bubble carries around its container.

**Lists the Typeset way (`-046`).** A list in an answer is indented 1.5em, each item another 0.4em, half a line between two items and 1em above the list, and its bullets are drawn in the muted colour rather than the text colour.

**A Code Block keeps its own frame (`-047`).** A fenced block in an answer is a block of the Typeset flow, one line of the answer's text below the paragraph before it, but Typeset leaves the frame to its own styles: every part of it (the figure, its header and title, its content, `pre`, `code` and line parts) is drawn exactly as the same small frame is drawn in a tool card, which sits outside any Typeset container.

### Configuration

```yaml
type: ai-chat
agent: bookkeeper
placeholder: Ask about an invoice…
chatHeight: 480
showHistory: true
allowAttachments: true
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                              | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-001          | The transcript is a message-scroller log that scrolls inside the panel, served and mounted alike                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-002          | Every turn is a message whose bubble holds exactly the message text                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-003          | The reader turn sits at the inline end of the transcript and the assistant turn at the inline start                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-004          | The reader bubble paints the primary role and the assistant bubble the muted role                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-005          | A live marker shows inside the transcript while the assistant responds, with Send disabled until the reply lands                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-006          | An Earlier conversation separator marker closes the replayed turns, new turns follow it, and the replayed answer renders as Markdown                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-007          | The history separator reads in the page language                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-008          | No history separator is drawn when no turn was replayed                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-009          | The composer is an input-group whose text area and buttons carry the input-group slots, served and mounted alike                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-010          | Enter sends the message and Shift+Enter inserts a new line                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-011          | Attach opens a file picker, and each picked file shows as a removable attachment chip in the composer                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-012          | The picked files move onto the reader turn as attachment chips while the request sends the text only                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-013          | Without allowAttachments there is no file picker and no attachment chip                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-014          | No part of the chat is bound to a legacy --sv custom property                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-015          | The reply streams into the assistant bubble as it arrives, over the chat stream                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-016          | Markdown in an assistant reply renders through the sanitizer, and the reader turn stays as typed                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-017          | Stop replaces Send while a reply streams, the answer keeps what arrived before the stop, and the focus goes back to the message box                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-018          | A tool the agent calls is a marker line in the answer, done or failed in words, before the reply                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-019          | The model reasoning is a collapsed Reasoning marker outside the bubble                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-020          | A tool call held for approval shows Approve and Deny, the turn resumes once approved, and the focus goes back to the message box                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-021          | A denied tool call reads denied in words, writes nothing, the agent reply that follows is drawn, and the focus goes back to the message box            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-022          | A picked file uploads to the chat bucket, uploading then done, and is sent with the question                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-023          | A refused upload is an error chip saying why, and the question is sent without it                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-024          | The sources an answer cites are drawn under its bubble, each number linking to its source                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-025          | The reader can edit a question or regenerate an answer from the turn, and page between the answers, the keyboard focus kept on the control used        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-026          | Only the cited numbers of the answer text are linked: a link whose title carries a number stays whole, title, new tab and rel included                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-027          | A held call the server no longer holds settles into a closed line, with no failure line and no question sent again                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-028          | A held call stays decidable when its decision fails on the way, and Retry repeats the decision rather than the question                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-029          | The conversation list tells loading, empty and failed apart, names an untitled conversation, and closes on Escape                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-030          | The composer, the panel chrome and the held-call line read in the page language, served and mounted alike                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-031          | A tool line says in words that the tool is running while it runs, then reads its name alone once done                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-032          | A tool line is a Trace line whose title names the tool and whose description says its state, with no status once done and the error status once failed | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-033          | A running tool line carries the running status and a shimmering title, which stops once the tool has answered                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-034          | The reasoning is a collapsed Trace line titled Reasoning, whose trigger opens it onto the reasoning                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-035          | A held call is a Trace line in the pending status with Approve and Deny inside it, and loses the status once approved                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-036          | A tool line opens onto its input and its output in small code blocks, and a cut output says so in its footer                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-037          | A failed call draws its output as a destructive code block, and a held call shows its input only                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-038          | A field the reader may not read appears in no tool card, though the agent's role reads it                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-039          | An opted-in chat ends each answer with a context meter reading the tokens the turn used                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-040          | A fence in an answer is a small Code Block titled by its language, with a copy button, a line part per source line and no inline style                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-041          | A fence in a known language is highlighted on the server into token classes inside its line parts, its text unchanged                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-042          | The copy button of a fence in an answer copies the code exactly as written and confirms the copy                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-043          | A fence still being written is framed with its lines so far and no copy button, never a bare pre, and gains its copy button once closed                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-044          | A fence in the reader's own message stays text exactly as typed, with no Code Block                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-045          | An answer is one Typeset chat container: paragraphs at the bubble size, a 1.6 leading, 1em apart on any screen, and the reader turn is not typeset     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-046          | A list in an answer is indented the Typeset way, its items half a line apart and its markers in the muted colour                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-047          | A Code Block in an answer keeps its own frame inside the Typeset flow, one line of space above it and drawn exactly as a tool card draws one           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-REGRESSION   | A bookkeeper asks about an invoice, attaches a file, reads the reply, and comes back to find the earlier conversation closed off                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-REGRESSION-2 | A bookkeeper reads an answer set as a chat message, its list and its query in their own frame                                                          | ✅     |

### Implementation Notes

- **Hooks are kept, slots are added.** The behavioural chat specs pin `chat-messages`, `chat-input`, `chat-send`, `chat-attach`, `chat-voice`, `chat-loading`, `chat-error`, `chat-retry`, `chat-suggestion`, `message-<index>`, `data-message-role`, `[data-ai-chat-form]` as a POST form before the scripts run, `[data-ai-chat-suggestions]` as a sibling after the form, and the composer and chips inside the panel's height. None of them moves; the criteria above add the primitives' `data-slot`s beside them.
- **Positions and colours are measured.** `-003` compares each turn's box to the transcript's edges; `-004` reads the computed colours against the shadcn roles; no criterion reads a class string except `-014`, whose subject is the class and style attributes themselves.
- **The request carries text only** for a chat with no `attachments` block: `-012` asserts the picked file's name never reaches the request, which is what makes the chip's "Not sent to the assistant" line true.

### Implementation References

- **Related**: [`message`](../display/message.md), [`message-scroller`](../layout/message-scroller.md), [`marker`](../display/marker.md), [`attachment`](../content/attachment.md), [`input-group`](../form-controls/input-group.md), [forms and chat theming](../../../theming/islands/forms-chat.md)
