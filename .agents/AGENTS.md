# AGENTS

## Railway Hermes Deployment

### Topology
- **api-server**: Co-hosts the Streamable-HTTP MCP endpoint on port 8848 (same container, separate listener).
- **hermes-agent**: Separate Docker service that connects to the MCP endpoint over Railway's private network.

### Key Environment Variables
| Variable | Value / Notes |
|---|---|
| `BEAM_AGENT_TOKEN_SECRET` | Shared secret for agent ↔ MCP auth (set via Railway shared variable) |
| `BEAM_MCP_HOST` | `::` (bind all interfaces inside the container) |
| `BEAM_MCP_PORT` | `8848` |

### Private Networking
Hermes connects to the MCP endpoint via Railway's internal DNS:
```
http://api-server.railway.internal:8848/mcp
```
> **Always `http://`** — Railway private networking is already encrypted at the overlay layer; TLS is unnecessary and will fail.

### References
- Full deployment skill: `.claude/skills/railway-hermes-deploy/SKILL.md`
- Full setup runbook: `docs/beam-agent/05-hermes-setup-runbook.md`
