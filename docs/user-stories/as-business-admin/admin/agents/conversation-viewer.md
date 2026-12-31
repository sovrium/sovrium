# US-ADMIN-AGENTS-CONVERSATION-VIEWER: Read a conversation in the console viewer

> **Feature Area**: Admin Dashboard — Agents & Conversations (the viewer island)
> **Schemas** (no new `AppSchema` key — the viewer renders what the reads return):
>
> - API conversations — `src/domain/models/api/admin/agents/conversations.ts` (`model`, `toolCalls`, `messageCount`, `lastActivityAt`, the header's `userName`, `?period`, `?format=csv`)
> - API agents — `src/domain/models/api/admin/agents/list.ts` (each agent's `label`; one agent's `model`, `tools` and `conversationCount`)
>
> **Island**: `src/presentation/islands/admin/agents/` (`admin-agent-conversations-*`)
> **E2E Specs**: `specs/admin/agents/conversation-viewer.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Conversations page (`/_admin/conversations/{agent}`)

---

## Overview

`US-ADMIN-AGENTS-CONVERSATIONS` owns the read: which conversations an agent held, scoped, searched and paged. This story owns how the console **reads one** once it is on screen:

- **Every message names its role**; an agent turn whose `model` is recorded carries that model as a **badge**.
- **A tool call is a row, not a dump.** A message whose `toolCalls` is a list draws one collapsed row per call: the tool's name and a one-line summary of its input (`orderId: A-12`). Opening the row shows the input and the output in full. The viewer reads the spellings the AI layer has written over time — `name` or `toolName`, `input`, `args` or `arguments`, `output` or `result` — so an older thread reads the same as a new one.
- **List rows read in words.** "1 message", "3 messages", and the last activity as a relative time in the page's language ("2 hours ago", "il y a 2 heures"), from the browser's own `Intl.PluralRules` and `Intl.RelativeTimeFormat` against the language the console page is served in. An untitled conversation reads "Untitled".
- **The page says it is read-only.** A notice under the thread: operators read conversations; they do not reply.
- **On a phone the thread replaces the list.** Opening a conversation below the medium breakpoint shows its thread in the list's place, with a back control to return.

### People, agents and tools by name

- **People and agents by name.** A list row and the open thread name the person who held the conversation; a question is labelled with that person's name and an answer with the agent's label. An agent declares no label, so its label is its name humanised (`support-assistant` reads "Support assistant"); the built-in agent reads "System" ("Système" in French).
- **A header for the agent.** Above the viewer: the agent's label, how many conversations it holds, the model that answers it and the actions it may call. The open thread carries the agent and the model its answers recorded as badges.
- **One toolbar row.** The list's search, the Person facet, a Period facet (All time, Last 7 days, Last 30 days, Last 90 days — opening on All time) and Export CSV share one row. Export CSV downloads the conversations as one row per thread, naming its person, with no message text.
- **A tool call as one sentence.** A call the engine recorded reads "Used record.list on Orders · 4 rows" — the action, the table by its label, the rows it answered — and stays closed. Older calls recorded with their input and output keep `-002`'s reading.
- **The newest thread opens with the page** from the medium breakpoint up. Below it the list is the page, and nothing opens until a conversation is tapped.

### Search stays on titles and sessions

The list's search box sends the server `q`, which matches a conversation's `title` and `sessionId` only (`APP-ADMIN-AGENTS-CONV-015`). Message text is not searched: no criterion here claims it.

### Persisted tool calls

`APP-ADMIN-AGENTS-CONV-035` makes a turn store each call it ran — its id, the action, how it ended, the table and the rows it answered, never its arguments or its result. These specs seed the column directly, in that shape and in the older input-and-output shape, as the read's own specs do.

## US-ADMIN-AGENTS-CONVERSATION-VIEWER: Read a conversation in the console viewer

**As a** Sovrium operator,
**I want to** read a conversation with each turn's author, the model that answered and the tools it called — each call summarised and openable — and see each thread's size and age in words,
**so that** I can tell what the agent did in an exchange without decoding JSON, and never mistake the viewer for a chat I am meant to answer.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-AGENTS-VIEWER-001        | Each message names its author — the person on a question, the agent on an answer — and an agent message that names its model carries a model badge                                                                                                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-VIEWER-002        | A recorded tool call reads as one collapsed row naming the tool and summarising its input, and opens to show the input and the output                                                                                                                                                                                                                                           | ✅     |
| APP-ADMIN-AGENTS-VIEWER-003        | Each conversation row reads its title, Untitled when it has none, its message count in words, and its last activity as a relative time                                                                                                                                                                                                                                          | ✅     |
| APP-ADMIN-AGENTS-VIEWER-004        | A French console reads the message count and the last activity in French                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-ADMIN-AGENTS-VIEWER-005        | A read-only notice under the thread says the thread is its user's, and points nowhere else: it reads exactly "Read-only: this thread is its user’s."                                                                                                                                                                                                                            | ✅     |
| APP-ADMIN-AGENTS-VIEWER-006        | Below the medium breakpoint opening a conversation replaces the list with its thread, and a back control returns to the list                                                                                                                                                                                                                                                    | ✅     |
| APP-ADMIN-AGENTS-VIEWER-007        | Each conversation row and the open thread name the person who held it, never the session id                                                                                                                                                                                                                                                                                     | ✅     |
| APP-ADMIN-AGENTS-VIEWER-008        | The page heads the viewer with the agent label, its conversation count, its model and its tools — each tool named as a person reads it (`record.read` reads "Record read", `query_clients` "Query clients"), never by its identifier; the agent read carries those names as `toolLabels` — and the open thread carries the agent and model badges                               | ✅     |
| APP-ADMIN-AGENTS-VIEWER-009        | Search, the Person and Period facets and Export CSV share one toolbar row, and the search narrows the list                                                                                                                                                                                                                                                                      | ✅     |
| APP-ADMIN-AGENTS-VIEWER-010        | The Period facet opens on All time and narrows the list to the last 7, 30 or 90 days of activity                                                                                                                                                                                                                                                                                | ✅     |
| APP-ADMIN-AGENTS-VIEWER-011        | Export CSV downloads the agent's conversations, one row per thread naming its person, without any message text                                                                                                                                                                                                                                                                  | ✅     |
| APP-ADMIN-AGENTS-VIEWER-012        | A tool call the engine recorded reads as one collapsed line — Used &lt;tool&gt; on &lt;table&gt; · N rows                                                                                                                                                                                                                                                                       | ✅     |
| APP-ADMIN-AGENTS-VIEWER-013        | The sidebar and the breadcrumb name each agent by its label — the humanised name, and System for the built-in agent, Système in French                                                                                                                                                                                                                                          | ✅     |
| APP-ADMIN-AGENTS-VIEWER-014        | From the medium breakpoint up, the newest conversation opens with the page                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-ADMIN-AGENTS-VIEWER-015        | A reader in another time zone reads every stamp of a thread — the « started » line and each turn — on the operator's wall clock (`SOVRIUM_TIMEZONE`), written as the run history writes a moment (`Dec 30, 2025, 10:15` for a thread started at 09:15 UTC on an instance operated in Paris), never in the browser's zone and never on a 12-hour clock                           | ✅     |
| APP-ADMIN-AGENTS-VIEWER-016        | A thread started today or yesterday says so inside the header's sentence in lower case — `started today 10:15`, `commencée aujourd’hui 10:15` — never `started Today` or `commencée le Aujourd’hui`, while each turn's own stamp, which starts its line, keeps `Today 10:16`; an earlier day still reads `started Dec 30, 2025, 10:15`, `commencée le 30 déc. 2025, 10:15`      | ✅     |
| APP-ADMIN-AGENTS-VIEWER-017        | A French console names the built-in tools in French, from a catalogue translated with the console's other strings — in the agent header and in the agent read's `toolLabels` (`query_orders` reads « Interroger orders », `record.read` « Lire un enregistrement ») — while an English console keeps `Query orders` and `Record read`; the identifiers in `tools` are unchanged | ✅     |
| APP-ADMIN-AGENTS-VIEWER-018        | A step the server ran itself during a chat turn, stored as `chat.<type>`, reads with a readable name from the same catalogue — `Record query`, `Record create`, « Rechercher des enregistrements » in French — never `chat.query` or `chat.create`; the stored name is unchanged                                                                                                | ✅     |
| APP-ADMIN-AGENTS-VIEWER-019        | A French console names the thread in French and reads an interrupted reply’s footnote in French, and an English console keeps both in English                                                                                                                                                                                                                                   | ✅     |
| APP-ADMIN-AGENTS-VIEWER-020        | An open conversation steps from the page h1 to the thread’s h2, skipping no heading level                                                                                                                                                                                                                                                                                       | ✅     |
| APP-ADMIN-AGENTS-VIEWER-021        | A thread in which one message was stored with a status other than `complete` or `incomplete` still loads in full: the read answers every message, that one with the neutral status `unknown`, and the viewer shows it without an interrupted footnote and without the stored word                                                                                               | ✅     |
| APP-ADMIN-AGENTS-VIEWER-REGRESSION | An operator reads a thread with its tool calls and its read-only notice, and sees the list rows in words in English and French                                                                                                                                                                                                                                                  | ✅     |

### Implementation References

- **Island**: `src/presentation/islands/admin/agents/admin-agent-conversations-thread.tsx` (turns, tool rows, notice), `admin-agent-conversations-list.tsx` (row captions), `admin-agent-conversations-island.tsx` (pane layout)
- **Read**: `GET /api/admin/agents/:name/conversations(/:id)` (`US-ADMIN-AGENTS-CONVERSATIONS`) and `GET /api/admin/agents(/:name)` (`US-ADMIN-AGENTS-LIST`)
- **Page**: `src/admin/config/pages/data/agents.ts` (toolbar row, agent header, page binding); `src/admin/config/components/console-shell.ts` (the sidebar of the `console-shell` template: the Conversations rows read `label`)

## Out of scope

- Replying in an existing conversation, or starting a new one: the viewer is a record of what users said, and an operator with a question asks the console's assistant (`APP-ADMIN-AGENTS-CONV-012`, DEC-652).
- Searching message text (see above).

## Dependencies

- **`US-ADMIN-AGENTS-CONVERSATIONS`** — the read this viewer renders.
- **`US-ADMIN-AGENTS-LIST`** — the agents' labels, and one agent's model, tools and conversation count.
