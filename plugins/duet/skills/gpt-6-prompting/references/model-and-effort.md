# Models and reasoning effort in Codex

Checked 2026-12-22 against the live Codex model list, the Codex Models page and OpenAI's "Using GPT-6.3" guide. Availability depends on plan, client, workspace settings and rollout, so treat this as a starting point and trust what `codex` itself reports (`/model` in the CLI).

## Models

| Alias | Model id | Use it for | Suggested starting effort |
|---|---|---|---|
| `astra` | `gpt-6.3-astra` | The hardest end-to-end work: sustained reasoning across code, apps or research. Codex's own default for eligible accounts with no model configured (CLI 0.178.0 and later). | `low` |
| `sol` | `gpt-6.2-sol` | Fast everyday choice: editing code, drafting documents, turning several sources into a plan. | the client default |
| `terra` | `gpt-6.1-terra` | Clear writing, visual understanding, computer use. Needs Codex CLI 0.159.0 or later. | no official suggestion; start at the client default |
| `luna` | `gpt-6-luna` | Focused, repeatable, high-volume work: extraction, summaries, small scoped edits. | `high` |

## Effort levels

| Value | App label | Meaning |
|---|---|---|
| `low` | Light | Quick, well-scoped tasks |
| `medium` | Medium | Balance of speed and depth; work needing some judgment |
| `high` | High | Difficult multi-step work |
| `xhigh` | Extra High | The hardest multi-step work with many sources or trade-offs |
| `max` | Max | More reasoning time for one model on one task whose parts depend on each other |
| `ultra` | Ultra | Splits the task across parallel subagents; only worth it when the work divides into independent parts, and it needs a merge step |

Notes:

- No model in the Codex list offers `none` or `minimal`; use `low`.
- `gpt-6.2-astra`, `gpt-6.1-sol`, `gpt-6-astra` and `gpt-6-sol` are previous generations: still listed, pass the full id to use one.
- Persistent mode (GPT-6.3 Astra, `/persistent` in the Codex CLI) is not an effort level; do not pass it as `--effort`.
- GPT-6 Luna supports up to `max`, not `ultra`.
- Effort levels do not map one-to-one across model generations. Do not carry a setting from an older model over blindly; start from the suggestion above and adjust on a task you understand.
- Speed tiers (Fast, Ultrafast) are separate from effort and consume allowance at a higher rate. GPT-6.3 Astra has Fast but not Ultrafast.

## Retired for ChatGPT sign-in

Every model name from before the GPT-6 family is retired; replace it with `gpt-6.2-sol`, or `gpt-6-luna` for speed and volume.
Check `~/.codex/config.toml`, project `.codex/config.toml`, custom agents and scripts for these names.

## Picking for a delegated task

- Routine fix, small feature, test writing: Sol at the default effort.
- Bulk mechanical edits, extraction, summarising logs: Luna at `high`.
- Root cause that survived one attempt, architecture trade-off, security review: Sol at `high` or `xhigh`; move to Astra at `low` if Sol's result is shallow.
- Prose, docs, screenshots, UI checks: Terra.
- Independent audits of several areas at once: Sol at `ultra`, with the split described in the prompt.

## Sources

- https://learn.chatgpt.com/docs/models
- https://developers.openai.com/codex/config-reference
- https://developers.openai.com/api/docs/guides/latest-model
- https://developers.openai.com/api/docs/models/gpt-6.3-astra
- https://openai.com/index/practical-guide-building-gpt-6/
