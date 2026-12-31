# MCP Audit Trail

> Every tool call an AI client makes is recorded: what the trail keeps, what it withholds, and when it forgets.

Use when the person asks: "what did Claude do in my app yesterday?", "keep a log of the assistant's changes", "can I turn off logging of AI calls?", "does the log keep my clients' data?".

## Operation

No operation ships for this yet: the operator sets the environment variable below.

## Config

```bash
MCP_AUDIT_ENABLED=true # the default: every tool call is recorded, failed calls included
```

## Constraints on recording

- Every tool call goes to the system tool-call table and the activity stream. Admins read that table back through MCP; that read is not itself recorded.
- Turning auditing off is allowed for compliance cases. Keep it on otherwise: an assistant's calls are the ones you will need to reconstruct.
- Run-history lists, run reads and the automations overview also write an admin audit log entry, once per call, as the owner of the credential. A not-found read writes none. `MCP_AUDIT_ENABLED=false` never silences that log.
- The first start on 0.51.0 or later cleared the arguments and answers of the calls logged before it. The tool, caller and time stay.

## Constraints on what a row keeps

- For a tool over your own tables, the row keeps the arguments sent and the answer returned. A value held under the name of a `writeOnly` field is kept as `"***"` (`""` when empty), at any depth; the field's name stays.
- A password sent to the tool of an automation that opens an account, or carried by its answer, is kept as `"***"`. A row 0.51.0 logged keeps it in the database as received, for up to a year, and every reader sees `***`: change that password, or empty the row's `input` and `output`. A call to a tool the app does not have keeps the names of its arguments only. One 0.51.0 logged reads the same way, each value as `***`; its arguments stay in the database for up to a year, unless you empty the row's `input`.
- For admin read tools and raw internal tools, it keeps each argument's name, numbers and true/false values, and `"[withheld]"` for every other value. A successful call's output is `{ "withheld": true, "bytes": … }`, whatever `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` says.
- The trail's raw list leaves out the client's session id and the request id. Filtering on either is refused like an unknown column. A `where` on an error that shows `***` answers no row: filter on `error_code` instead.
- The raw AI message tools (`system_ai_messages`) leave out what each message says: its text, its parts and its tool calls; filtering on them is refused like an unknown column. Read a conversation with `{app}_admin_agent_conversation_read`, which writes one audit entry per conversation.
- A call that returned more than 1,000 records keeps no arguments or answer.

## Constraints on forgetting

- Erasing a person's account deletes the rows of calls they made. Calls others made about them stay, holding no value that names them.
- Deleting a record for good clears the arguments and answer of every call that named it, returned it or showed it through a link, a list included, and of records the delete takes with it through a cascading link. The tool, caller and time stay. A record in the trash keeps them.
- A call about a record whose delete for good is still running waits at most three seconds for it; past that, its row is written without arguments or answer. The delete always completes.
- Rows older than one year are deleted by the daily retention job, like activity entries.

## Prove it live

Have the client create a record, then call `{app}_system_ai_tool_calls_list` as an admin: the newest row names the create tool, the caller and the arguments sent.
