CREATE TABLE "bank_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"bank_link_id" uuid NOT NULL,
	"bank_code" varchar(16) NOT NULL,
	"last4" varchar(4) NOT NULL,
	"amount" bigint NOT NULL,
	"direction" varchar(3) NOT NULL,
	"window_from" timestamp with time zone NOT NULL,
	"window_to" timestamp with time zone NOT NULL,
	"date" date NOT NULL,
	"sender_name" varchar(60),
	"memo" varchar(120),
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"tx_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bank_events" ADD CONSTRAINT "bank_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_events" ADD CONSTRAINT "bank_events_bank_link_id_bank_links_id_fk" FOREIGN KEY ("bank_link_id") REFERENCES "public"."bank_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_event_user_status" ON "bank_events" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "bank_event_link_window" ON "bank_events" USING btree ("bank_link_id","window_to");