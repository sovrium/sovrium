# Environment Variables: AI Files, Summaries and Fields

> Cap how much of the files sent in a chat the model reads, how much of a view a summary button sends, and how fast AI fields refine records.

Use when the person asks: "the assistant only reads the start of my PDF", "summarise all 2,000 rows, not just 500", "my AI fields fill in slowly", "let the model read bigger files".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start, so a change needs a restart.

## Config

```bash
AI_CHAT_MAX_FILE_CHARS=80000        # one file, for a large context window
AI_CHAT_MAX_TURN_FILE_CHARS=200000  # all the files of one turn together
SOVRIUM_AI_SUMMARY_MAX_ROWS=2000
```

## Files sent in a chat

- `AI_CHAT_MAX_FILE_CHARS` (`20000`): most characters of any one file sent in a chat that the model reads.
- `AI_CHAT_MAX_TURN_FILE_CHARS` (`50000`): most characters of all the files one turn carries, together.

## A page's summary button

- `SOVRIUM_AI_SUMMARY_MAX_ROWS` (`500`): most rows of a view a page's summary button (`openAiSummary`) sends to the model, a whole number from 1 to 5000.
- `SOVRIUM_AI_SUMMARY_MAX_CHARS` (`200000`): most characters those rows hold together, a whole number from 1000 to 2000000.

## Constraints

- File limits apply on every turn, since a file is re-read each turn, newest files first. Raise both for a large context window.
- A cut file ends with `[…truncated, N more characters]`.
- An SVG is read as text; only raster pictures go as images, and only with `AI_VISION=1` (**Env Vars: AI**).
- A view holding more than `SOVRIUM_AI_SUMMARY_MAX_ROWS` sends its first rows. Rows are taken in the view's order until the next one would pass `SOVRIUM_AI_SUMMARY_MAX_CHARS`. The panel says how many were read.
- AI fields are paced per app: at most 4 refinements at once, and on a hosted provider 600 per window, 500 of them from one person's rows. The rest wait and keep their baseline; none is dropped.
- Seeds, imports and automations count against the app only. `AI_CHAT_RATE_LIMIT=0` (**Env Vars: AI Chat**) lifts this pacing too.
- Waiting proposals of a `review: true` field: `AI_PROPOSALS_MAX_PER_FIELD`, in **Env Vars: AI**.

## Prove it live

Open a page with a summary button over a view of more rows than `SOVRIUM_AI_SUMMARY_MAX_ROWS`: the panel says how many rows were read, and that number is the cap.
