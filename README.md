# tempo-api-mcp

[![CI](https://github.com/chrischall/tempo-api-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/chrischall/tempo-api-mcp/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/tempo-api-mcp)](https://www.npmjs.com/package/tempo-api-mcp)
[![license](https://img.shields.io/npm/l/tempo-api-mcp)](LICENSE)

Tempo API MCP server for Claude — developed and maintained by AI (Claude Code)

## Brief view

`tempo_get_timesheet_approvals_waiting` accepts `view: "brief"`, which answers one line per timesheet (`title — <YYYY-MM-DD | no date> — <status>`). Since the mcp-utils 3.13 adoption (after v3.3.0) those lines come back as a JSON array, `data: string[]`, inside the untrusted-content envelope (`{"untrusted_content": true, …, "data": [...]}`), with `-- ` note lines (`-- none` for an empty queue, `-- more` when Tempo reports a further page). Earlier versions returned the same lines as newline-joined plain text; callers that parsed that text should read `data` instead. The line content itself is unchanged.

The same tool takes an optional date range, `start` and `end` (`YYYY-MM-DD`, both inclusive, each optional), matched against the date the line prints: the day the timesheet's period ends. Timesheets a range leaves out are not dropped silently: older ones still waiting, and any with no period end date, are counted in `-- ` notes (or in a `range` object beside `results` on the other views). With no dates the whole queue comes back, as before.

## Confirmations

Every write (create/update/delete, and the timesheet submit/approve/reject/reopen/recall actions) asks the user to confirm before it changes anything: a confirmation prompt where the client supports one; otherwise the first call returns a preview of exactly what would be sent plus a `confirmToken`, and only a repeat call with that token proceeds.

| variable | default | |
|---|---|---|
| `MCP_CONFIRM_MODE` | `ask-user` | What a write does on a client that cannot show a confirmation prompt (claude.ai, Claude Desktop). `ask-user`: two steps — the first call does nothing and returns a preview plus a token, and the model must get your approval in chat before calling again with it. `auto`: the same two steps, but the model may use the token after reviewing the preview itself. `refuse`: writes are refused on such clients. A client that can show prompts (Claude Code) gets the real prompt unless `MCP_CONFIRM_ELICITATION=off`. An unrecognised value is treated as `refuse`. |
| `MCP_CONFIRM_ELICITATION` | `on` | `off` never shows a confirmation prompt, so every client gets the `MCP_CONFIRM_MODE` two-step flow. **Set it for opencode v2**: it claims to support prompts but never displays them, so writes (including timesheet approvals) hang. Any other value stays `on`. |
| `MCP_CONFIRM_TTL_SECONDS` | `600` | How long a token stays valid. |
| `MCP_CONFIRM_SECRET` | random per process | Signing key; set it only if tokens must survive a server restart. |

In opencode, set it in the server's `environment` block:

```json
{
  "mcp": {
    "servers": {
      "tempo": {
        "type": "local",
        "command": ["npx", "-y", "tempo-api-mcp"],
        "environment": { "TEMPO_API_TOKEN": "…", "MCP_CONFIRM_ELICITATION": "off" }
      }
    }
  }
}
```
