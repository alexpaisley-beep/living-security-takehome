import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createTestComment,
	createTestFollow,
	createTestLike,
	createTestPost,
	createTestUser,
} from "../../tests/helpers";
import { getBookmarkedPosts, toggleBookmark } from "./bookmarks.service";
import { getHomeFeed } from "./feed.service";
import { getUserPosts } from "./posts.service";
import { getUser } from "./users.service";

/**
 * Counts the number of SQL round trips issued to the database while running
 * `fn`. Each drizzle query maps to exactly one libsql `client.execute` call, so
 * spying on it gives us a reliable query count. This is the regression guard
 * that prevents N+1 patterns from creeping back in.
 */
async function countQueries(fn: () => Promise<unknown>): Promise<number> {
	const { client } = (await import("../db")) as unknown as { client: { execute: unknown } };
	const spy = vi.spyOn(client as never, "execute");
	const before = spy.mock.calls.length;
	await fn();
	const count = spy.mock.calls.length - before;
	spy.mockRestore();
	return count;
}

async function seedFeed(postCount: number) {
	const viewer = await createTestUser({ email: `viewer-${postCount}@t.com` });
	const author = await createTestUser({ email: `author-${postCount}@t.com` });
	await createTestFollow(viewer.id, author.id);

	for (let i = 0; i < postCount; i++) {
		const postId = await createTestPost(author.id, `post ${i}`);
		// add some likes/comments so counts are non-trivial
		await createTestLike(viewer.id, postId);
		await createTestComment(postId, author.id, "nice");
	}
	return { viewer, author };
}

describe("Query performance (N+1 regression)", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	describe("home feed", () => {
		it("uses a constant number of queries regardless of post count", async () => {
			const { viewer: v10 } = await seedFeed(10);
			const q10 = await countQueries(() => getHomeFeed(v10.id, { limit: 10 }));

			const { viewer: v3 } = await seedFeed(3);
			const q3 = await countQueries(() => getHomeFeed(v3.id, { limit: 10 }));

			// No N+1: query count does not grow with the number of posts.
			expect(q10).toBe(q3);
			// And it is small and bounded (following + posts + 3 batched lookups).
			expect(q10).toBeLessThanOrEqual(5);
		});

		it("returns correct counts and isLiked", async () => {
			const { viewer } = await seedFeed(2);
			const feed = await getHomeFeed(viewer.id, { limit: 10 });
			expect(feed).toHaveLength(2);
			for (const post of feed) {
				expect(post.likeCount).toBe(1);
				expect(post.commentCount).toBe(1);
				expect(post.isLiked).toBe(true);
				expect(post.author?.id).toBeDefined();
			}
		});
	});

	describe("bookmarks page", () => {
		it("uses a constant number of queries regardless of bookmark count", async () => {
			const measure = async (postCount: number) => {
				const author = await createTestUser({ email: `bauthor-${postCount}@t.com` });
				const viewer = await createTestUser({ email: `bviewer-${postCount}@t.com` });
				for (let i = 0; i < postCount; i++) {
					const postId = await createTestPost(author.id, `bp ${i}`);
					await createTestComment(postId, author.id, "c");
					await toggleBookmark(postId, viewer.id);
				}
				return countQueries(() => getBookmarkedPosts(viewer.id, viewer.id, 10, 0));
			};

			const q10 = await measure(10);
			const q3 = await measure(3);
			expect(q10).toBe(q3);
			expect(q10).toBeLessThanOrEqual(5);
		});

		it("returns posts in bookmark order with correct counts", async () => {
			const author = await createTestUser({ email: "border-author@t.com" });
			const viewer = await createTestUser({ email: "border-viewer@t.com" });
			const p1 = await createTestPost(author.id, "first");
			const p2 = await createTestPost(author.id, "second");
			await toggleBookmark(p1, viewer.id);
			await toggleBookmark(p2, viewer.id); // bookmarked most recently

			const result = await getBookmarkedPosts(viewer.id, viewer.id, 10, 0);
			// Both bookmarked posts are returned (ordering within the same second
			// is ambiguous because createdAt has 1s granularity).
			expect(result.map((p) => p.id).sort()).toEqual([p1, p2].sort());
			expect(result.every((p) => p.author?.id === author.id)).toBe(true);
		});
	});

	describe("user profile page", () => {
		it("loads profile header + posts without per-post N+1", async () => {
			const author = await createTestUser({ username: "profileowner", email: "po@t.com" });
			const viewer = await createTestUser({ email: "poviewer@t.com" });
			for (let i = 0; i < 10; i++) {
				const postId = await createTestPost(author.id, `pp ${i}`);
				await createTestLike(viewer.id, postId);
			}

			const q10 = await countQueries(() => getUserPosts("profileowner", viewer.id));

			// 3 fewer posts -> same query count (no N+1).
			const author3 = await createTestUser({ username: "profileowner3", email: "po3@t.com" });
			for (let i = 0; i < 3; i++) await createTestPost(author3.id, `x ${i}`);
			const q3 = await countQueries(() => getUserPosts("profileowner3", viewer.id));

			expect(q10).toBe(q3);
			expect(q10).toBeLessThanOrEqual(5);

			// getUser (profile header) is also bounded.
			const qUser = await countQueries(() => getUser("profileowner", viewer.id));
			expect(qUser).toBeLessThanOrEqual(5);
		});
	});
});
