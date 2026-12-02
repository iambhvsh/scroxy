# 0003. Cache-aside reads, invalidate on write

Status: Accepted.

## Context

Reads vastly outnumber writes and should not hit the Durable Object. The first implementation wrote the POST response into
the cache from `waitUntil`. Two concurrent POSTs complete in nondeterministic order, so a response reflecting only one of
them could win and stay cached for the whole TTL.

## Decision

Public reads are cache-aside with a short TTL. After a write, **delete** the cache entry instead of populating it. The next
read repopulates from the Durable Object, which is always the source of truth. Authenticated reads and `CACHE_TTL_SECONDS=0`
bypass the cache.

## Consequences

- An intermediate state can never be pinned in the cache by racing writes.
- A read that straddles a write can still repopulate with slightly stale data, but only for at most one TTL.
- Invalidation is local to one data center, so other locations see updates after at most the TTL. This is the documented
  freshness bound.
