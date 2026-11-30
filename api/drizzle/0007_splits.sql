CREATE TABLE "split_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"split_id" uuid NOT NULL,
	"name" varchar(40) NOT NULL,
	"amount" bigint NOT NULL,
	"items" varchar(160),
	"paid" bigint DEFAULT 0 NOT NULL,
	"paid_at" timestamp with time zone,
	"note" varchar(300)
);
--> statement-breakpoint
CREATE TABLE "splits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"code" varchar(8) NOT NULL,
	"title" varchar(80) NOT NULL,
	"total" bigint NOT NULL,
	"payee_bank" varchar(16) NOT NULL,
	"payee_account" varchar(19) NOT NULL,
	"payee_name" varchar(60) NOT NULL,
	"transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "split_members" ADD CONSTRAINT "split_members_split_id_splits_id_fk" FOREIGN KEY ("split_id") REFERENCES "public"."splits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "splits" ADD CONSTRAINT "splits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "split_member_split" ON "split_members" USING btree ("split_id");--> statement-breakpoint
CREATE INDEX "split_user" ON "splits" USING btree ("user_id");