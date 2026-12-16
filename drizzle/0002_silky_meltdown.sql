ALTER TABLE "users" ADD COLUMN "gift_sent_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gift_received" boolean DEFAULT false NOT NULL;