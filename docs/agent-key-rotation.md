# AMC Agent-Key Rotation (AMC-S2)

Agent keys for the Kanban/heartbeat agent API live in `KANBAN_AGENT_KEYS`
or, preferably, in `KANBAN_AGENT_KEYS_FILE` (same comma-separated format,
one entry per line allowed).

## Why the file

`KANBAN_AGENT_KEYS_FILE` is re-read whenever its mtime changes — no restart
needed. The env var is parsed fresh on each validation too, but editing a
file is the operational path.

## Zero-downtime rotation procedure

1. Generate a new key: `openssl rand -base64 32`
2. Optionally hash it for storage (keys file accepts both forms):
   `printf 'sha256:'; printf '%s' "$KEY" | sha256sum | cut -d' ' -f1`
3. Edit `KANBAN_AGENT_KEYS_FILE`: replace the agent's value with the new one.
   **Do not change the file's other lines.**
4. Bump mtime (an edit does this automatically): `touch <file>` is enough.
5. Update the agent's own credential store with the new key, then the agent's
   next request authenticates with the new key. Old key is rejected
   immediately after the file change.
6. Verify: from the agent host, one authenticated call to
   `/api/heartbeat/tasks` returns 200.

Notes:
- Stored keys SHOULD be `sha256:<hex>` so the file never holds plaintext.
- Failed validations are rate-limited per `agent:<id>+<ip>` (8 fails / 15 min
  → 15 min lockout). During rotation, use the correct key on the first try or
  wait out the lockout.
- Failed attempts are logged (JSON, console warn) with the attempted agentId
  and source IP — check server logs to attribute brute-force sources.
