ALTER TABLE "event_state" ADD COLUMN "reveal_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "draft_encrypted_profile" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "draft_updated_at" timestamp with time zone;