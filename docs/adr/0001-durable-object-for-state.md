# 0001. Store state in a single Durable Object

Status: Accepted.

## Context

State is two small records (`nowPlaying`, `lastPlayed`) updated by events that frequently arrive together: a player
finishing a track fires `scrobble` for the old track and `playing` for the new one within milliseconds.

## Decision

Keep all state in one SQLite-backed Durable Object (`ScroxyState`, id `default`). The Worker is stateless and calls it.
Request bodies are read before touching storage so the read-modify-write has no unrelated `await` in the middle.

## Consequences

- Correct under concurrency, proven by an end-to-end test in the real runtime (and the test was mutation-checked).
- Strong consistency for writes and uncached reads. Free tier compatible. No namespace IDs to configure.
- Single instance means a single region of authority and a throughput ceiling. Fine for one user (see architecture doc).
- Adding awaits between `get` and `put` in `durable.ts` reintroduces the race. The e2e regression test guards this.
