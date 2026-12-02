# Architecture Decision Records

Short records of significant decisions: the context, the choice, and the consequences. Add a new numbered file when you
make a decision that would surprise a future maintainer. Never rewrite history; supersede an old record with a new one.

| ADR                                            | Title                                      | Status   |
| ---------------------------------------------- | ------------------------------------------ | -------- |
| [0001](0001-durable-object-for-state.md)       | Store state in a single Durable Object     | Accepted |
| [0002](0002-native-rate-limiting-fail-open.md) | Native rate limiting, failing open         | Accepted |
| [0003](0003-cache-aside-with-invalidation.md)  | Cache-aside reads, invalidate on write     | Accepted |
| [0004](0004-versioned-api-with-aliases.md)     | Versioned `/v1` API with permanent aliases | Accepted |
| [0005](0005-shared-secret-authentication.md)   | Shared-secret authentication               | Accepted |
