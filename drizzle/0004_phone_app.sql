ALTER TABLE "channels" ADD COLUMN "on_phone_app" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "phone_imports" text[] DEFAULT '{}' NOT NULL;