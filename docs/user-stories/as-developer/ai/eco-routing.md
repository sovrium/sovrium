# AI Eco Provider Routing

> **Feature Area**: AI - Eco-Conception - Provider Routing
> **Standing Rule**: R3 (`docs/architecture/patterns/ecoconception.md`)
> **ADR**: [013 — Ecoconception as Platform Property](../../../architecture/decisions/013-ecoconception-as-platform-property.md)
> **E2E Spec**: `specs/ai/eco-routing.spec.ts`

## US-AI-ECO-ROUTING: Local-First AI Routing via Operator Env Var

**As a** Sovrium operator,
**I want to** declare an eco-conception precedence for AI provider routing via the `ECO_AI_PROVIDER_PRECEDENCE` env var,
**so that** Sovrium prefers local LLM inference (Ollama) over cloud providers when available, minimizing cloud spend and carbon footprint per ADR 013.

### How It Works

The eco AI provider precedence resolver sits between schema-author intent (per-action `provider:` props + `AI_PROVIDER` env default) and the outbound LLM call. At runtime, the resolver inspects `ECO_AI_PROVIDER_PRECEDENCE` and the **reachability** of configured providers, then selects the outbound target:

| Precedence value        | Behavior                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `local-first` (default) | Prefer Ollama (local) when reachable. Fall back to the configured cloud provider (`AI_PROVIDER`) when Ollama is unreachable. |
| `cloud-first`           | Prefer the configured cloud provider. Fall back to Ollama only if cloud is unreachable AND `OLLAMA_BASE_URL` is set.         |
| `local-only`            | Use Ollama exclusively. If Ollama is unreachable, AI calls FAIL with a clear operator-facing error; no cloud fallback.       |

The resolved provider is exposed on `/api/health` as `body.ai.resolvedProvider` for observability.

### Configuration

Eco posture lives in env vars, NEVER in `app.eco.*` schema (per ADR 013 D2; standing rule R3).

```bash
# Local-first (default — recommended for self-hosted Sovrium with Ollama running)
ECO_AI_PROVIDER_PRECEDENCE=local-first
AI_PROVIDER=anthropic               # cloud fallback target
OLLAMA_BASE_URL=http://localhost:11434
ANTHROPIC_API_KEY=sk-ant-…

# Cloud-first (recommended for production deployments without local GPU)
ECO_AI_PROVIDER_PRECEDENCE=cloud-first
AI_PROVIDER=openai
OPENAI_API_KEY=sk-…

# Local-only (recommended for fully-offline deployments)
ECO_AI_PROVIDER_PRECEDENCE=local-only
OLLAMA_BASE_URL=http://localhost:11434
# AI_PROVIDER not used in local-only mode
```

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                   | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-ECO-ROUTING-001 | With `ECO_AI_PROVIDER_PRECEDENCE=local-first` and Ollama reachable, outbound AI calls route to Ollama (not the cloud provider)                                                                                                              | ✅     |
| APP-AI-ECO-ROUTING-002 | With `local-first` and Ollama unreachable, outbound AI calls fall back to the configured cloud provider                                                                                                                                     | ✅     |
| APP-AI-ECO-ROUTING-003 | With `cloud-first`, outbound AI calls route to the configured cloud provider even if Ollama is reachable                                                                                                                                    | ✅     |
| APP-AI-ECO-ROUTING-004 | With `local-only` and Ollama unreachable, an app that USES AI (an agent, an `ai-*` field, an `ai` automation action, or an AI page component) refuses to start with an operator-facing error naming `local-only` and the unreachable Ollama | ✅     |
| APP-AI-ECO-ROUTING-005 | `/api/health` exposes the resolved provider in `body.ai.resolvedProvider` so operators can observe routing decisions                                                                                                                        | ✅     |
| APP-AI-ECO-ROUTING-006 | With `local-only` and Ollama unreachable, an app that uses NO AI starts normally and `/api/health` answers 200. The refusal is about the app, not about the host's environment                                                              | ✅     |
| APP-AI-ECO-ROUTING-007 | With `local-only` and Ollama unreachable, an app whose only AI surface is an `ai-chat` placed for one screen size (under a breakpoint's `responsive.<bp>.children`) refuses to start with the same error                                    | ✅     |

### Regression Test

| Spec ID                       | Description                                              | Spec File                      |
| ----------------------------- | -------------------------------------------------------- | ------------------------------ |
| APP-AI-ECO-ROUTING-REGRESSION | Full local-first → cloud fallback → cloud-first workflow | `specs/ai/eco-routing.spec.ts` |

### Implementation References

- **Pattern**: `docs/architecture/patterns/ecoconception.md` (env-var contract, standing rule R3)
- **ADR**: `docs/architecture/decisions/013-ecoconception-as-platform-property.md`
- **Provider routing impl**: `src/application/use-cases/ai/validate-eco-ai-routing.ts` + `src/infrastructure/ai/ollama-reachability.ts`
- **Local-only startup gate**: `src/application/use-cases/ai/validate-eco-ai-routing.ts` (APP-AI-ECO-ROUTING-004/-006 — the gate takes the resolved `App` and returns early when the config declares no AI surface. `ECO_AI_PROVIDER_PRECEDENCE` is a HOST-wide env var, inherited by every app running on that host, so an operator running one AI app under `local-only` beside a plain marketing site must not find the marketing site refusing to boot over a model it never asked for. The same config gate on the banner side is `CLI-LOG-WARNINGS-009/-010` in `cli/server-logging.md`)

### Scope Notes

- This is an OPERATOR concern, not a schema-author concern. Schema authors declare per-action `provider:` intent; operators decide via env whether that intent is honored verbatim or overridden by local-first eco routing.
- Reachability probe: HTTP `GET ${OLLAMA_BASE_URL}/api/tags` with a short timeout (default 1s, configurable via `ECO_OLLAMA_PROBE_TIMEOUT_MS`).
- The resolver caches reachability for 60s to avoid probing on every AI call.
