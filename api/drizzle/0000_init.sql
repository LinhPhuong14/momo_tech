CREATE TABLE "alert_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"month" varchar(7) NOT NULL,
	"category" varchar(64) NOT NULL,
	"level" varchar(8) NOT NULL,
	"limit_snapshot" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "badges" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"code" varchar(20) NOT NULL,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "budget_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"month" varchar(7) NOT NULL,
	"key" varchar(64) NOT NULL,
	"label" text NOT NULL,
	"icon" varchar(40) NOT NULL,
	"monthly_limit" bigint,
	"priority" smallint DEFAULT 2 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reallocation_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"month" varchar(7) NOT NULL,
	"from_category" varchar(64) NOT NULL,
	"to_category" varchar(64) NOT NULL,
	"amount" bigint NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"category" varchar(64) NOT NULL,
	"merchant" text,
	"transaction_date" date NOT NULL,
	"description" text,
	"is_income" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text,
	"demo_template" varchar(10),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "badges" ADD CONSTRAINT "badges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_categories" ADD CONSTRAINT "budget_categories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reallocation_history" ADD CONSTRAINT "reallocation_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_user_month" ON "alert_events" USING btree ("user_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "badge_user_code" ON "badges" USING btree ("user_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_user_key_month" ON "budget_categories" USING btree ("user_id","key","month");--> statement-breakpoint
CREATE INDEX "tx_user_date" ON "transactions" USING btree ("user_id","transaction_date");