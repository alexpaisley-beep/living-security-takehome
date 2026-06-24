# Issue 2 — Query Performance (N+1)

## The anti-pattern

Every list endpoint loaded its posts and then computed like count, comment
count, and "is liked by viewer" **one post at a time** inside a
`Promise.all(posts.map(...))`. The bookmarks path was worse: it also fetched
each post row individually inside the loop.

This is the classic **N+1 query** problem: a fixed base query plus a per-row
query that scales linearly with result size. It appeared in:

- `feed.service.ts` → `getHomeFeed`, `getExploreFeed` (via `getPostCounts`)
- `posts.service.ts` → `getPosts`, `getUserPosts` (via `getPostCounts`)
- `bookmarks.service.ts` → `getBookmarkedPosts` (inline per-post fetch + counts)

At scale, a single feed render fans out into dozens of round trips per user;
multiplied across concurrent users this saturates the database connection pool.

## Measured query counts (10 items)

Counts are SQL round trips (one per `client.execute`), measured by spying on the
libsql client. "Before" is computed from the original per-post logic; "after" is
measured by `src/services/query-performance.test.ts`.

| Operation                              | Before        | After | Notes |
|----------------------------------------|---------------|-------|-------|
| Home feed (10 posts)                   | **32**        | **5** | 1 follows + 1 posts + 30 per-post (3×10) → batched |
| User profile **posts** (10 posts)      | **32**        | **5** | 1 user + 1 posts + 30 per-post → batched |
| User profile **header** (`getUser`)    | 5             | 5     | already constant (no N+1); left as-is |
| Bookmarks page (10 posts)              | **41**        | **5** | 1 ids + 10 post-fetch + 30 counts → 1 ids + 1 posts + 3 batched |

Before grows as `O(N)` with the number of posts; after is **constant** at 5
regardless of N. The full user-profile page (header + posts) drops from ~37
queries to ~10.

## The fix

A single reusable loader, `src/services/post-enrichment.ts`:

```ts
enrichPostsWithCounts(posts, viewerId?)
```

For any list of posts it issues a **fixed** set of queries:

1. one `GROUP BY postId` for all like counts,
2. one `GROUP BY postId` for all comment counts,
3. one query for the viewer's liked posts (only when a viewer is supplied).

It then stitches the results back onto the posts in memory, preserving input
order. `getBookmarkedPosts` was additionally changed to fetch all bookmarked
post rows in one `inArray` query instead of one query per bookmark.

API responses are unchanged — the same `likeCount` / `commentCount` / `isLiked`
fields with the same values — verified by the existing handler/service tests
plus new shape assertions.

## Preventing regressions

- **Reusable utility.** `enrichPostsWithCounts` is the one sanctioned way to
  attach counts to a post list. Its doc comment tells future developers to use
  it instead of a per-post counter in a loop.
- **Regression tests.** `src/services/query-performance.test.ts` asserts the
  query count for 10 items equals the count for 3 items (i.e. it does **not**
  scale with N) and stays `≤ 5`, for the home feed, bookmarks, and profile
  paths. A reintroduced N+1 makes these tests fail immediately.
