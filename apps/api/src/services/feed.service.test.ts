import { describe, expect, it } from "vitest";
import {
	createTestFollow,
	createTestLike,
	createTestPost,
	createTestUser,
} from "../../tests/helpers";
import { getExploreFeed, getHomeFeed } from "./feed.service";

describe("FeedService", () => {
	describe("getHomeFeed", () => {
		it("returns posts from followed users plus the viewer's own posts", async () => {
			const viewer = await createTestUser({ email: "v@t.com" });
			const followed = await createTestUser({ email: "f@t.com" });
			const stranger = await createTestUser({ email: "s@t.com" });
			await createTestFollow(viewer.id, followed.id);

			await createTestPost(followed.id, "from followed");
			await createTestPost(viewer.id, "my own");
			await createTestPost(stranger.id, "should not appear");

			const feed = await getHomeFeed(viewer.id, { limit: 10 });
			const contents = feed.map((p) => p.content).sort();
			expect(contents).toEqual(["from followed", "my own"]);
		});

		it("reflects like counts and the viewer's isLiked flag", async () => {
			const viewer = await createTestUser({ email: "v2@t.com" });
			const postId = await createTestPost(viewer.id, "hello");
			await createTestLike(viewer.id, postId);

			const [post] = await getHomeFeed(viewer.id, { limit: 10 });
			expect(post.likeCount).toBe(1);
			expect(post.isLiked).toBe(true);
		});

		it("returns an empty feed when the user follows no one and has no posts", async () => {
			const lonely = await createTestUser({ email: "lonely@t.com" });
			const feed = await getHomeFeed(lonely.id, { limit: 10 });
			expect(feed).toEqual([]);
		});
	});

	describe("getExploreFeed", () => {
		it("returns all recent posts regardless of follow graph", async () => {
			const a = await createTestUser({ email: "a@t.com" });
			const b = await createTestUser({ email: "b@t.com" });
			await createTestPost(a.id, "post a");
			await createTestPost(b.id, "post b");

			const feed = await getExploreFeed({ limit: 10 });
			expect(feed.map((p) => p.content).sort()).toEqual(["post a", "post b"]);
		});

		it("computes isLiked relative to the supplied viewer", async () => {
			const author = await createTestUser({ email: "author@t.com" });
			const viewer = await createTestUser({ email: "viewer@t.com" });
			const postId = await createTestPost(author.id, "likeable");
			await createTestLike(viewer.id, postId);

			const [asViewer] = await getExploreFeed({ limit: 10, userId: viewer.id });
			expect(asViewer.isLiked).toBe(true);

			const [anon] = await getExploreFeed({ limit: 10 });
			expect(anon.isLiked).toBe(false);
		});
	});
});
