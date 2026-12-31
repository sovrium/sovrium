# AI RAG Citations

> Answers that cite the passages they came from: which passages a turn searches, and how each source is named.

Use when the person asks: "show where the assistant got its answer", "the assistant should cite the manual page", "which documents did it use?".

## Operation

No operation ships for this yet: an agent with `knowledge` cites on its own.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: help-agent
    role: member
    systemPrompt: Answer from the product manual, and cite it.
    knowledge: { documents: [{ path: /knowledge/product-manual.md, label: Product Manual }] }
```

An agent with knowledge searches it on every chat turn and numbers the passages it hands the model. The reply carries `citations` for each number the answer uses:

```json
{
  "reply": "You can upload files of up to 50MB [1].",
  "citations": [
    {
      "index": 1,
      "source": "/knowledge/product-manual.md",
      "label": "Product Manual",
      "excerpt": "The maximum file upload size is 50MB."
    }
  ]
}
```

## Constraints

- A document's `source` is its `path`, its `label` the declared label or the path. A table passage names its row as `table:<name>:<recordId>`.
- A turn searches the agent's table knowledge, plus the documents in `knowledge.documents`, or, if it lists none and `memory.knowledge.enabled` is set, the documents under `memory.knowledge.sources`.
- At most `AI_RAG_MAX_RESULTS` passages. `AI_RAG_SIMILARITY` applies only with `memory.knowledge` enabled.
- A number matching no passage is dropped. An answer citing nothing has no `citations`.
- A streamed turn carries them on its `done` event.

## Prove it live

Ask the agent the upload limit: the reply ends `[1]`, and `citations[0].label` is `Product Manual`.
