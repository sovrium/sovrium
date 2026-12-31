# AI Provider Failure Recovery

> **Feature Area**: AI Chat - Error Handling
> **Spec File**: `specs/ai/chat/error-handling.spec.ts`

---

## US-AI-CHAT-ERROR-HANDLING: AI Provider Failure Recovery

**As a** developer,
**I want to** have the AI chat handle provider failures gracefully,
**so that** users receive clear error messages and the system remains stable under failure conditions.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-ERROR-001 | Chat returns 502 when AI provider returns 500                                                                                                                                            | ✅     |
| APP-AI-CHAT-ERROR-002 | Chat returns 503 when AI provider returns 503                                                                                                                                            | ✅     |
| APP-AI-CHAT-ERROR-003 | Chat returns 504 when AI provider times out                                                                                                                                              | ✅     |
| APP-AI-CHAT-ERROR-004 | Chat returns user-friendly error message (no stack traces)                                                                                                                               | ✅     |
| APP-AI-CHAT-ERROR-005 | Chat handles malformed JSON response from AI provider                                                                                                                                    | ✅     |
| APP-AI-CHAT-ERROR-006 | Chat handles network connection refused to AI provider                                                                                                                                   | ✅     |
| APP-AI-CHAT-ERROR-007 | Chat returns 400 when request body is missing `message` field                                                                                                                            | ✅     |
| APP-AI-CHAT-ERROR-008 | Chat returns 400 when message exceeds `AI_CHAT_MAX_MESSAGE_LENGTH`                                                                                                                       | ✅     |
| APP-AI-CHAT-ERROR-009 | Error responses include error code and human-readable description                                                                                                                        | ✅     |
| APP-AI-CHAT-ERROR-010 | Failed AI requests are logged in activity monitoring                                                                                                                                     | ✅     |
| APP-AI-CHAT-ERROR-011 | Chat retries transient errors (503) up to `AI_CHAT_MAX_RETRIES`                                                                                                                          | ✅     |
| APP-AI-CHAT-ERROR-012 | Chat does not retry non-transient errors (400, 401)                                                                                                                                      | ✅     |
| APP-AI-CHAT-ERROR-013 | On a hosted model provider a question longer than 10,000 characters is refused with 400 when `AI_CHAT_MAX_MESSAGE_LENGTH` is unset, a local Ollama model takes it, and `0` lifts the cap | ✅     |

### Error Mapping

| AI Provider Status | Sovrium Response | Retry? | Description              |
| ------------------ | ---------------- | ------ | ------------------------ |
| 500                | 502              | Yes    | Provider internal error  |
| 503                | 503              | Yes    | Provider unavailable     |
| Timeout            | 504              | No     | Provider did not respond |
| 400                | 502              | No     | Bad request to provider  |
| 401                | 502              | No     | Auth failure to provider |
| Connection refused | 502              | No     | Provider unreachable     |

### Environment Variables

> **Note**: AI chat error handling is configured via environment variables, not app schema.

| Variable                     | Default | Description                             |
| ---------------------------- | ------- | --------------------------------------- |
| `AI_CHAT_TIMEOUT`            | `30`    | Seconds before AI request timeout       |
| `AI_CHAT_MAX_RETRIES`        | `2`     | Max retry attempts for transient errors |
| `AI_CHAT_MAX_MESSAGE_LENGTH` | `10000` | Max characters per user message         |

### Implementation References

- **Spec**: `specs/ai/chat/error-handling.spec.ts`
- **Infrastructure**: Configured via environment variables (see table above)
