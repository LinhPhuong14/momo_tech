CREATE TABLE "coin_ledger" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"delta" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"ref" text NOT NULL,
	"date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_days" (
	"group_id" text NOT NULL,
	"date" date NOT NULL,
	"status" varchar(8) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_exceptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"user_id" text NOT NULL,
	"date" date NOT NULL,
	"reason_code" varchar(10) NOT NULL,
	"reason_text" text,
	"status" varchar(10) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_members" (
	"group_id" text NOT NULL,
	"user_id" text NOT NULL,
	"cap" bigint NOT NULL,
	"share_amounts" boolean DEFAULT false NOT NULL,
	"joined_on" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_nudges" (
	"group_id" text NOT NULL,
	"from_user" text NOT NULL,
	"to_user" text NOT NULL,
	"date" date NOT NULL,
	"seen" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_pet_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"item_code" varchar(20) NOT NULL,
	"bought_by" text NOT NULL,
	"date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_votes" (
	"exception_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"approve" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"daily_cap" bigint NOT NULL,
	"owner_id" text NOT NULL,
	"invite_code" varchar(8) NOT NULL,
	"invite_expires" date NOT NULL,
	"created_on" date NOT NULL,
	"pet_xp" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "groups_invite_code_unique" UNIQUE("invite_code")
);
--> statement-breakpoint
ALTER TABLE "coin_ledger" ADD CONSTRAINT "coin_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_days" ADD CONSTRAINT "group_days_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_exceptions" ADD CONSTRAINT "group_exceptions_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_exceptions" ADD CONSTRAINT "group_exceptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_nudges" ADD CONSTRAINT "group_nudges_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_nudges" ADD CONSTRAINT "group_nudges_from_user_users_id_fk" FOREIGN KEY ("from_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_nudges" ADD CONSTRAINT "group_nudges_to_user_users_id_fk" FOREIGN KEY ("to_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_pet_items" ADD CONSTRAINT "group_pet_items_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_votes" ADD CONSTRAINT "group_votes_exception_id_group_exceptions_id_fk" FOREIGN KEY ("exception_id") REFERENCES "public"."group_exceptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_votes" ADD CONSTRAINT "group_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coin_user" ON "coin_ledger" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "coin_earn_once" ON "coin_ledger" USING btree ("user_id","ref") WHERE "coin_ledger"."kind" = 'earn';--> statement-breakpoint
CREATE UNIQUE INDEX "group_day" ON "group_days" USING btree ("group_id","date");--> statement-breakpoint
CREATE INDEX "group_exception_group_date" ON "group_exceptions" USING btree ("group_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "group_member_user" ON "group_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "group_member_group" ON "group_members" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_nudge" ON "group_nudges" USING btree ("from_user","to_user","date");--> statement-breakpoint
CREATE INDEX "pet_item_group" ON "group_pet_items" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_vote" ON "group_votes" USING btree ("exception_id","user_id");