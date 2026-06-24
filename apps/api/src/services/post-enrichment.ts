import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";

const { likes, comments } = schema;

/**
 * Reusable batched loader that attaches like/comment counts and the viewer's
 * "isLiked" flag to a list of posts.
 *
 * WHY THIS EXISTS
 * ---------------
 * The naive approach computes these per post, which produces N+1 queries:
 * for K posts it issues ~3K extra round trips. That pattern repeated across the
 * feed, profile, explore and bookmark paths and would overwhelm the database at
 * scale.
 *
 * This helper instead issues a FIXED number of queries regardless of how many
 * posts are passed in:
 *   1. one GROUP BY for all like counts,
 *   2. one GROUP BY for all comment counts,
 *   3. one query for which of these posts the viewer has liked (only if a
 *      viewer is supplied).
 *
 * Always prefer this over calling a per-post counter in a loop / Promise.all.
 */
export async function enrichPostsWithCounts<T extends { id: string }>(
	posts: T[],
	viewerId?: string,
): Promise<(T & { likeCount: number; commentCount: number; isLiked: boolean })[]> {
	if (posts.length === 0) {
		return [];
	}

	const postIds = posts.map((p) => p.id);

	// 1. Like counts, grouped — a single query for every post.
	const likeCounts = await db
		.select({ postId: likes.postId, count: sql<number>`count(*)` })
		.from(likes)
		.where(inArray(likes.postId, postIds))
		.groupBy(likes.postId);

	// 2. Comment counts, grouped — a single query for every post.
	const commentCounts = await db
		.select({ postId: comments.postId, count: sql<number>`count(*)` })
		.from(comments)
		.where(inArray(comments.postId, postIds))
		.groupBy(comments.postId);

	// 3. Which of these posts the viewer liked — one query, only when needed.
	let likedPostIds = new Set<string>();
	if (viewerId) {
		const liked = await db
			.select({ postId: likes.postId })
			.from(likes)
			.where(and(eq(likes.userId, viewerId), inArray(likes.postId, postIds)))
			.all();
		likedPostIds = new Set(liked.map((l) => l.postId).filter((id): id is string => id !== null));
	}

	const likeCountMap = new Map(likeCounts.map((r) => [r.postId, Number(r.count)]));
	const commentCountMap = new Map(commentCounts.map((r) => [r.postId, Number(r.count)]));

	return posts.map((post) => ({
		...post,
		likeCount: likeCountMap.get(post.id) ?? 0,
		commentCount: commentCountMap.get(post.id) ?? 0,
		isLiked: likedPostIds.has(post.id),
	}));
}
