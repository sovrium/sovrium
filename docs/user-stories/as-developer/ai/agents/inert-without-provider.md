# Inert Agents Without an AI Provider

> **Feature Area**: AI Agents - Graceful degradation when no AI provider is configured
> **Schema**: `src/domain/models/app/agents/index.ts`
> **Depends on**: [AI Agents](index.md) (US-AI-AGENTS-CROSS-CUTTING), [AI Configuration](../configuration.md)
> **Decision**: DEC-057

## US-AI-AGENTS-INERT-WITHOUT-PROVIDER: Agents Boot Inert When No AI Provider Is Configured

**As a** developer deploying a Sovrium template with a one-click "Deploy" button,
**I want to** have my app boot as a working application when I provide no AI key — with the
declared agents simply switched off instead of crashing the server,
**so that** a first-run deploy succeeds with zero required inputs and I can add an AI provider
later without ever hitting a boot failure.

### Behavior

When an app config declares `agents:` but **no AI provider can be resolved at startup**
(`AI_PROVIDER` unset or empty), `sovrium start` boots with the agents **inert**:

- **Boot succeeds** — the server comes up instead of crashing. `GET /api/health` returns `200`
  with `ai.status: not_configured`.
- **One clear warning** is logged at startup naming the missing env var (`AI_PROVIDER`) and
  stating the agents are inert; the same message is surfaced on `body.ai.warnings[]`.
- **Agents stay declared and discoverable** — `GET /api/agents` still lists them — but they are
  **not runnable**: `POST /api/agents/:name/chat` and `POST /api/agents/:name/execute` return
  `503 "AI provider not configured"` (graceful, never a `500`).
- **Agent-backed UI degrades gracefully** — an `ai-chat` page panel bound to an inert agent
  renders an "unavailable / not configured" notice with no live send control, never a blank
  panel or a `500`. The notice names the variables to set — `AI_PROVIDER`, and `AI_API_KEY` for a
  hosted provider — so the operator reading it knows what to change.
- **`sovrium validate` passes** for a config that declares agents, with or without a provider.

### Boundary — explicit misconfig still fails loud

The inert path fires **only** when the operator made no AI choice at all (`AI_PROVIDER`
unset/empty). When `AI_PROVIDER=<provider>` **is** set but its API key / base URL / model is
missing, startup still **fails loud** — see
[US-AI-CONFIGURATION-012](../configuration.md#us-ai-configuration-012-ai-missing-api-key-fails-startup)
and `APP-AI-CONFIG-018`. Setting `AI_PROVIDER=ollama` without `AI_BASE_URL`, for example, stays
a startup failure: an explicitly chosen provider must be correctly configured. This preserves
the guarantee that a deployment which _intends_ to use AI never silently no-ops hours later,
while a deployment that intends to run **without** AI boots cleanly.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                  | Status |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-INERT-001 | Agents declared + no resolvable AI provider → `sovrium start` boots (health `200`, `ai.status: not_configured`) without crashing, and `body.ai.warnings[]` names `AI_PROVIDER` and states agents are inert | ✅     |
| APP-AI-AGENT-INERT-002 | When agents are inert, `GET /api/agents` still lists the declared agent (discoverable, just not runnable)                                                                                                  | ✅     |
| APP-AI-AGENT-INERT-003 | When an agent is inert, `POST /api/agents/:name/chat` returns `503 "AI provider not configured"`, gracefully and never a `500`                                                                             | ✅     |
| APP-AI-AGENT-INERT-004 | When an agent is inert, `POST /api/agents/:name/execute` returns `503`, gracefully and never a `500`                                                                                                       | ✅     |
| APP-AI-AGENT-INERT-005 | An `ai-chat` page panel bound to an inert agent renders the "unavailable / not configured" notice with no live send control (page `200`, no blank panel, no `500`)                                         | ✅     |
| APP-AI-AGENT-INERT-006 | With a resolvable `AI_PROVIDER`, the same declared agent executes normally (chat/execute succeed): behavior unchanged                                                                                      | ✅     |
| APP-AI-AGENT-INERT-007 | A configured-but-failing provider surfaces as an error status, never HTTP 200 with the provider error as `reply`                                                                                           | ✅     |
| APP-AI-AGENT-INERT-008 | The `ai-chat` notice for an app with no AI provider names the variables to set (`AI_PROVIDER`, and `AI_API_KEY` for a hosted provider) in every language the page is served in                             | ✅     |

### Regression Test

| Spec ID                       | Description                                                  | Spec File                                        |
| ----------------------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| APP-AI-AGENT-INERT-REGRESSION | Boot inert + graceful degradation across every agent surface | `specs/ai/agents/inert-without-provider.spec.ts` |

### Implementation References

- **E2E Spec**: `specs/ai/agents/inert-without-provider.spec.ts`
- **Boot-time consistency check**: `src/application/use-cases/ai/validate-ai-configuration.ts`
- **Health `warnings[]` projection**: `src/domain/models/api/server/health.ts`
- **Agent execute/chat `503` surface**: `src/presentation/api/agents/openapi.ts`
- **Panel degraded body**: `src/presentation/render/registry/ai-chat-component.tsx`
- **Cross-reference**: [US-AI-CONFIGURATION-007](../configuration.md#us-ai-configuration-007-ai-disabled-when-ai_provider-not-set)
