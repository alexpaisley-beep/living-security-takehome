import {
	AdminService,
	AuthService,
	BookmarksService,
	CommentsService,
	FeedService,
	FollowsService,
	LikesService,
	NotificationsService,
	PostsService,
	SearchService,
	UsersService,
} from "@chirp/proto";
import { Server, ServerCredentials } from "@grpc/grpc-js";
import { adaptService } from "@protobuf-ts/grpc-backend";
import { instrument } from "../lib/observability";
import { adminHandler } from "./handlers/admin.handler";
import { authHandler } from "./handlers/auth.handler";
import { bookmarksHandler } from "./handlers/bookmarks.handler";
import { commentsHandler } from "./handlers/comments.handler";
import { feedHandler } from "./handlers/feed.handler";
import { followsHandler } from "./handlers/follows.handler";
import { likesHandler } from "./handlers/likes.handler";
import { notificationsHandler } from "./handlers/notifications.handler";
import { postsHandler } from "./handlers/posts.handler";
import { searchHandler } from "./handlers/search.handler";
import { usersHandler } from "./handlers/users.handler";

export function startGrpcServer(port: number): Promise<Server> {
	const server = new Server();

	// Register all service handlers, each wrapped with request-level tracing,
	// structured logging and unified error mapping.
	server.addService(...adaptService(AuthService, instrument("AuthService", authHandler)));
	server.addService(...adaptService(PostsService, instrument("PostsService", postsHandler)));
	server.addService(
		...adaptService(CommentsService, instrument("CommentsService", commentsHandler)),
	);
	server.addService(...adaptService(LikesService, instrument("LikesService", likesHandler)));
	server.addService(...adaptService(FollowsService, instrument("FollowsService", followsHandler)));
	server.addService(...adaptService(FeedService, instrument("FeedService", feedHandler)));
	server.addService(...adaptService(SearchService, instrument("SearchService", searchHandler)));
	server.addService(...adaptService(UsersService, instrument("UsersService", usersHandler)));
	server.addService(...adaptService(AdminService, instrument("AdminService", adminHandler)));
	server.addService(
		...adaptService(NotificationsService, instrument("NotificationsService", notificationsHandler)),
	);
	server.addService(
		...adaptService(BookmarksService, instrument("BookmarksService", bookmarksHandler)),
	);

	return new Promise((resolve, reject) => {
		server.bindAsync(`0.0.0.0:${port}`, ServerCredentials.createInsecure(), (error, boundPort) => {
			if (error) {
				console.error("Failed to bind gRPC server:", error);
				reject(error);
				return;
			}
			console.log(`   gRPC server bound to port ${boundPort}`);
			resolve(server);
		});
	});
}
