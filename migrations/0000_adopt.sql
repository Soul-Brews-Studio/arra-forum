-- Adoption of core's forum tables (arra-oracle-v3 migrations 0000, 0022, 0023), as `IF NOT EXISTS` so that a database
-- that already has them keeps every row and a fresh one gets them. Nothing here drops or rewrites a row.
CREATE TABLE IF NOT EXISTS `forum_threads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`created_by` text DEFAULT 'human',
	`status` text DEFAULT 'active',
	`issue_url` text,
	`issue_number` integer,
	`project` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`synced_at` integer,
	`tenant_id` text DEFAULT 'default' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `forum_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`thread_id` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`author` text,
	`principles_found` integer,
	`patterns_found` integer,
	`search_query` text,
	`comment_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `forum_threads`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_thread_status` ON `forum_threads` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_thread_project` ON `forum_threads` (`project`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_thread_created` ON `forum_threads` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_thread_tenant` ON `forum_threads` (`tenant_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_thread_tenant_status_updated` ON `forum_threads` (`tenant_id`,`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_message_thread` ON `forum_messages` (`thread_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_message_role` ON `forum_messages` (`role`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_message_created` ON `forum_messages` (`created_at`);
