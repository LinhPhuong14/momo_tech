CREATE TABLE "installments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"title" varchar(80) NOT NULL,
	"total" bigint NOT NULL,
	"months" integer NOT NULL,
	"category" varchar(64) NOT NULL,
	"purchase_date" date NOT NULL,
	"merchant" varchar(120),
	"from_transaction" boolean DEFAULT false NOT NULL,
	"paid_count" integer DEFAULT 0 NOT NULL,
	"payment_tx_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"canceled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "installments" ADD CONSTRAINT "installments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "installment_user" ON "installments" USING btree ("user_id","created_at");