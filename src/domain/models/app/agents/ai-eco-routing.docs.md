# AI Eco Routing

> Routing inference local-first by default: the three precedence modes, how a route is resolved, and the one `ECO_*` variable that absorbs a typo instead of refusing the boot.

Use when the person asks: "keep the AI on my own machine", "use the local model first, cloud only as a backup", "never send our data to a cloud AI", "always use the cloud model".

## Operation

No operation ships for this yet: the operator sets `ECO_AI_PROVIDER_PRECEDENCE`. The default is already the low-footprint route, so it changes only to opt out; **Ecoconception** lists the other levers.

## Config

```bash
ECO_AI_PROVIDER_PRECEDENCE=local-only # local-first (default), cloud-first or local-only
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
```

Local-first with a cloud fallback: `ECO_AI_PROVIDER_PRECEDENCE=local-first`, `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=sk-ant-...`, `OLLAMA_BASE_URL=http://localhost:11434`.

## The three modes

| Value         | Behaviour                                                                           |
| ------------- | ----------------------------------------------------------------------------------- |
| `local-first` | The default. Prefer a reachable local model; fall back to cloud when it is not      |
| `cloud-first` | Use the cloud provider; use a local model only when no cloud provider is configured |
| `local-only`  | Local exclusively, with no cloud fallback at all                                    |

## How a route resolves

Sovrium probes the local endpoint before routing to it.

| Precedence    | Local usable | Cloud configured | Routes to |
| ------------- | ------------ | ---------------- | --------- |
| `local-first` | yes          | either           | local     |
| `local-first` | no           | yes              | cloud     |
| `local-first` | no           | no               | nothing   |
| `cloud-first` | either       | yes              | cloud     |
| `cloud-first` | yes          | no               | local     |
| `local-only`  | yes          | either           | local     |
| `local-only`  | no           | either           | nothing   |

## Constraints

- An unset, empty or unrecognised value means `local-first`. Matching is case-sensitive: `Local-Only` falls back too. Unlike the other `ECO_*` variables, a typo here does not stop the boot; check `precedence` on the health endpoint.
- With `local-only`, an app that declares an AI surface refuses to start while the local model is unreachable. Start the local model, or switch to `local-first`.
- An `ai-chat` counts as an AI surface wherever it sits: in a container, in a shared component, or only in a breakpoint's `responsive.<bp>.children`.
- An app with no AI surface starts normally under any mode.

## Prove it live

`GET /api/health` reports routing under `ai`, to an admin (signed in with a passkey when `auth.passkeys.requireForAdmin` is on) or to everyone in an app without authentication:

| Field              | Means                                                       |
| ------------------ | ----------------------------------------------------------- |
| `precedence`       | The active precedence value                                 |
| `resolvedProvider` | Where calls are actually routed, absent when AI is disabled |
| `ollamaReachable`  | Whether the local probe succeeded                           |
| `configured`       | The raw provider value                                      |
| `fallbackReason`   | Why the resolver fell back, present only on a fallback      |

A `fallbackReason` under `local-first` means a local model is configured but did not answer. A local model never configured falls back without one.
