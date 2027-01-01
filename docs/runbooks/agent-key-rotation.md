# Runbook: Agent API Key Rotation

Rotate the shared secret (`X-Agent-Key`) used by an OpenClaw agent to call the
AMC API. Keys are read from `KANBAN_AGENT_KEYS` (preferred) or
`OPENCLAW_AGENT_KEYS` as `agentId:key` pairs, comma-separated, e.g.:

```
KANBAN_AGENT_KEYS=boti:sk-<64 hex>,leo:sk-<64 hex>,memo:sk-<64 hex>
```

Every key is compared in constant time (`src/lib/agent-auth.ts`): unknown agent
ids are compared against a dummy key of the same length, so a missing or wrong
key never leaks whether the agent id exists.

Do the whole procedure inside a maintenance window: the running server memoizes
the key map (`getAgentKeys()` caches it on first use), so a restart is required
for the new key to take effect.

## 1. Generate a new key

```bash
NEW_KEY=$(openssl rand -hex 32)   # 64 hex chars, same shape as existing keys
echo "$NEW_KEY"
```

## 2. Update both sides of the secret

The key lives in two places and both must change together:

1. **Server** — the AMC `.env.local` (and the process environment used by the
   service) on the AMC host:
   ```bash
   # replace the old value after "agentId:" for the rotating agent
   KANBAN_AGENT_KEYS="boti:${NEW_KEY},leo:<leo-key>,memo:<memo-key>"
   ```
2. **Agent** — the agent's own `.env` / secret store where it reads
   `X-Agent-Key` when calling AMC (credential isolation: the agent should only
   ever see its own key, never the whole list).

Keep the old key out of shell history and never commit either value.

## 3. Restart in a maintenance window

```bash
systemctl restart <amc-service>          # whichever unit runs Alfred Mission Control
```

Do **not** restart during an active agent run; agents mid-flight will get 401
until their process reloads the new key.

## 4. Verify

The new key works:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "X-Agent-Id: boti" -H "X-Agent-Key: $NEW_KEY" \
  http://127.0.0.1:3000/api/kanban/tasks
# expect 200
```

The old key is rejected (proves rotation actually took effect):

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "X-Agent-Id: boti" -H "X-Agent-Key: $OLD_KEY" \
  http://127.0.0.1:3000/api/kanban/tasks
# expect 401
```

Restart the agent (or reload its environment) so its next call uses the new
key, then confirm normal operation in the AMC activity log.

## Rollback

Restore the previous value of `KANBAN_AGENT_KEYS` and the agent `.env`, then
restart the AMC service again. Both the old and new key must be valid only
during the window; at no point should a revoked key stay in the list.

## Notes

- Per-service scopes (`AGENT_KEY_SCOPES`) are a proposed F-AMC-4 design and are
  **not implemented**; today any valid agent key is a full operator for the
  agent-or-session prefixes in `middleware.ts`.
- Rotating an agent key does not invalidate other agents' keys or the admin
  session password.
