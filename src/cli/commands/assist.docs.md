# The Desktop App's Builder

> `sovrium assist` runs the desktop app's builder for one app of its list.

Use when the person asks: "what does the desktop app run when I chat about my app?", "which AI gets my words?", "where is my conversation kept?".

The desktop app starts one per open app window; a person never types it. It speaks one JSON frame per line on stdio and changes the app only through the typed operations of **Changing the App in Business Terms**, as `sovrium mcp --apps --app <id>` serves them.

## Operation

```bash
sovrium assist --apps ~/Library/Application\ Support/Sovrium/apps.json --app riverside-studio
```

`--apps` names the list of "Your apps", `--app` the app this window changes. A frame without the key of the first frame is dropped unread.

`sovrium assist --check` checks a chosen AI: after `hello`, `provider` and `check { id }`, it answers one `checked { id, ok }` and ends. It reads only the list of models, writes nothing, and names why it refuses: no AI, not answering, key refused, model missing, run by another user.

## What it does with each request

- Each request goes to the ONE AI the desktop app names (a local model, or the person's own key). The environment is never read for it; one that does not answer is said, never replaced.
- A request carries the message, the earlier exchanges (4,096 bytes at most, no credentials), the app's names and whether people sign in (1,024 bytes at most, given after the instructions, introduced as data and closed by an end marker; a name is never cut, only left out whole; the person's message is their words alone), and the operations' answers. A change of AI drops the earlier exchanges; a reopened window sends the previous conversation only to the AI that answered it last.
- A local model must be run by this same user, is never reached through a proxy (nor is any address on this computer, whatever `NO_PROXY` says), and is called with a 16,384-token context, thinking off, temperature 0.1. Who runs it is read on macOS and Linux only: elsewhere a local model, or a compatible server at a loopback address, is refused `endpoint-untrusted` and sent nothing, not even a version check.
- An address on this computer written as a name or the wildcard (`localhost`, a name under it, `0.0.0.0`, `[::]`) is called, in `http`, at the loopback address the person's own server holds (`127.0.0.1` first, else `[::1]`), never by its name; the address kept stays as written. In `https` it is called by its name only when the person's own server holds both `127.0.0.1` and `[::1]`; otherwise it is refused `endpoint-untrusted`, with words asking to write `127.0.0.1` in its address.
- Each choice of AI is answered first: `ready`, or an error saying why.
- A request runs only on the AI its check passed. If another AI is chosen while the request is checked or saved, the request gets `no-provider` and nothing is sent; the next message checks the new AI.
- An address whose host has an empty label (`localhost..`, `a..localhost`, a leading dot) is refused `endpoint-untrusted`, in `http` or `https`, and sent nothing. One trailing dot is allowed.
- `provider: null` (no AI may be used) drops the AI held and sends it nothing more; `ready` names none. A running request stops at once as on a stop, keeping its changes; it, a request still waiting on its AI's check or its save, and later requests get `no-provider` until an AI is chosen.
- It makes the change one operation at a time, then says what changed, and reports each change in business words, with the page to see it on.
- Once an answer in a request says something cannot be done here, the builder changes nothing more in that request, after a question, a choice, a card or "Finish it" too: a later change is answered as not made, and the AI tells the person what cannot be done. Finding things still works, and the next request starts afresh.
- When an answer offers `choices`, the window asks the person with them as answers to tap, and the AI is not asked meanwhile. A tap, the exact text of a choice replying to that question, makes its call as the AI would, cards included, then the AI is told once what was made, the label in quotes. Any other words go to the AI; a choice sent after the question closed makes nothing.
- After a refusal, while nothing has changed, the AI's words are held until the request ends: if nothing changed, the builder's own sentence saying so comes first, then the AI's words; if something changed, the AI's words alone.
- A call the operations refuse is answered to the AI as an error naming what it may call. After three malformed calls in a row, the builder ends the request with its own sentence: what it understood, what could not be done and why, and an example request to try. Nothing is asked.

## Constraints

- Refused without the person's yes on a card: opening records to anyone (see, change, delete, a hidden detail), even a kind of thing with none yet, losing data, going back to a checkpoint. Anyone includes people who sign themselves up and guests. Letting anyone add asks nothing. Going back and undo that open records to anyone ask on the same card.
- The card counts the records in the app's database ("an unknown number" when unreadable or over 10,000) and uses the names from before the request. A yes is bound to that plan and count, used once, and lapses after five minutes.
- An automation that would email details of records to an address outside the app is asked about first, on its own card, naming the address and counting the records. Declining adds nothing.
- Going back restores the configuration only: records recorded since stay. What the checkpoint lacked is deleted for good, each listed with its count.
- Refused: an AI call carrying a plan digest, a token or an acknowledgement. Only the person's click consents.
- Refused: a conversation folder inside the app's folder, or leading there through a link. The transcript lives in the desktop app's own folder, readable by this user alone, credentials removed, kept 90 days.
- `read { what: "conversation" }` answers `conversation { entries }` from this app's transcript: messages, final words and change cards (each naming its page and checkpoint), oldest first, the newest 50 within 32 KB, never an operation call.
- A checkpoint a kept change card names is listed again in History when the window opens; going back to it asks first.
- A stop takes effect at once, the model call in flight cancelled; a write already started finishes. `stopped` lists what was done and its checkpoint, and names nothing as not done. Closing the window mid-request, while the model is answering included, is the same stop, recorded and listed the next time the window opens.
- When an operation's answer hands a ready call, by the operation's name or as its arguments alone (`as in {"thing": …}`), and the model answers without making it, the builder reminds it once.
- No port is opened and nothing is served over HTTP.
- An `--app` the list no longer holds stops it with one line naming it.

## Prove it live

Open the app's window in the desktop app, ask "add a due date to invoices", and the change card names the invoices page; `sovrium op where_is --json '{"query":"Due date"}'` in the app's folder finds it.
