CREATE TABLE "pitaco_entries" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payment_source" text DEFAULT 'livepix' NOT NULL,
	"payment_amount_cents" integer DEFAULT 2500 NOT NULL,
	"livepix_payment_id" text,
	"livepix_reference" text,
	"guesses" jsonb,
	"guesses_saved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pitaco_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"checkout_url" text NOT NULL,
	"amount_cents" integer DEFAULT 2500 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"livepix_payment_id" text,
	"livepix_proof" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pitaco_payments_reference_unique" UNIQUE("reference"),
	CONSTRAINT "pitaco_payments_livepix_payment_id_unique" UNIQUE("livepix_payment_id")
);
--> statement-breakpoint
ALTER TABLE "event_state" ADD COLUMN "pitaco_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_state" ADD COLUMN "pitaco_revealed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pitaco_entries" ADD CONSTRAINT "pitaco_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pitaco_payments" ADD CONSTRAINT "pitaco_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pitaco_payments_user_idx" ON "pitaco_payments" USING btree ("user_id");