CREATE TABLE "mk_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" varchar(48) NOT NULL,
	"actor_type" varchar(16) NOT NULL,
	"actor_staff_id" uuid,
	"intake_ref" uuid,
	"subject_ref" uuid,
	"request_id" uuid,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mk_audio_clips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"object_key" text,
	"question_key" varchar(128),
	"duration_ms" integer NOT NULL,
	"mime_type" varchar(64) NOT NULL,
	"asr_status" varchar(24) DEFAULT 'pending' NOT NULL,
	"transcript" text,
	"asr_adapter" varchar(32),
	"asr_model_id" varchar(128),
	"asr_locale" varchar(8),
	"asr_confidence" real,
	"asr_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_audio_clips_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
CREATE TABLE "mk_code_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"system" varchar(16) NOT NULL,
	"code" varchar(64) NOT NULL,
	"display" text NOT NULL,
	"source_question_key" varchar(128),
	"confidence" real,
	"decision" varchar(16) DEFAULT 'suggested' NOT NULL,
	"decided_by_staff_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mk_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"original_filename" text,
	"mime_type" varchar(64) NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"kind" varchar(32) DEFAULT 'other' NOT NULL,
	"ocr_status" varchar(16) DEFAULT 'pending' NOT NULL,
	"ocr_text" text,
	"ocr_adapter" varchar(32),
	"ocr_confidence" real,
	"ocr_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_documents_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
CREATE TABLE "mk_red_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"rule_id" varchar(64) NOT NULL,
	"severity" varchar(16) NOT NULL,
	"triggered_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"acknowledged_by_staff_id" uuid,
	"acknowledged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mk_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'drafting' NOT NULL,
	"draft_text" text,
	"final_text" text,
	"llm_adapter" varchar(32),
	"llm_model" varchar(128),
	"draft_duration_ms" integer,
	"left_premises" boolean DEFAULT false NOT NULL,
	"drafted_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"accepted_by_staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_summaries_intake_id_unique" UNIQUE("intake_id")
);
--> statement-breakpoint
CREATE TABLE "mk_consent_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_ref" uuid NOT NULL,
	"scope" varchar(64) NOT NULL,
	"decision" varchar(16) NOT NULL,
	"notice_version" varchar(32) NOT NULL,
	"notice_sha256" varchar(64) NOT NULL,
	"locale" varchar(8) NOT NULL,
	"channel" varchar(16) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mk_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"question_key" varchar(128) NOT NULL,
	"value_text" text,
	"selected_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"value_number" integer,
	"input_mode" varchar(16) NOT NULL,
	"audio_clip_id" uuid,
	"transcript_start" integer,
	"transcript_end" integer,
	"confirmed_by_patient" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_answers_intake_question_key" UNIQUE("intake_id","question_key")
);
--> statement-breakpoint
CREATE TABLE "mk_intakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"access_code" varchar(8) NOT NULL,
	"status" varchar(20) DEFAULT 'started' NOT NULL,
	"locale" varchar(8) NOT NULL,
	"kiosk_id" varchar(64),
	"assigned_staff_id" uuid,
	"accepted_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_intakes_access_code_unique" UNIQUE("access_code")
);
--> statement-breakpoint
CREATE TABLE "mk_patient_data" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intake_id" uuid NOT NULL,
	"full_name" text,
	"phone" text,
	"abha_address" text,
	"age_years" smallint,
	"sex" varchar(16),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_patient_data_intake_id_unique" UNIQUE("intake_id")
);
--> statement-breakpoint
CREATE TABLE "mk_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_id" varchar(190),
	"display_name" varchar(190) NOT NULL,
	"role" varchar(16) DEFAULT 'doctor' NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"password_hash" varchar(255),
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mk_staff_external_id_unique" UNIQUE("external_id")
);
--> statement-breakpoint
ALTER TABLE "mk_audio_clips" ADD CONSTRAINT "mk_audio_clips_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_code_suggestions" ADD CONSTRAINT "mk_code_suggestions_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_documents" ADD CONSTRAINT "mk_documents_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_red_flags" ADD CONSTRAINT "mk_red_flags_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_summaries" ADD CONSTRAINT "mk_summaries_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_answers" ADD CONSTRAINT "mk_answers_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mk_patient_data" ADD CONSTRAINT "mk_patient_data_intake_id_mk_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."mk_intakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mk_audit_events_intake_idx" ON "mk_audit_events" USING btree ("intake_ref","created_at");--> statement-breakpoint
CREATE INDEX "mk_audit_events_actor_idx" ON "mk_audit_events" USING btree ("actor_staff_id","created_at");--> statement-breakpoint
CREATE INDEX "mk_audit_events_action_idx" ON "mk_audit_events" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "mk_audit_events_request_idx" ON "mk_audit_events" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "mk_audio_clips_intake_idx" ON "mk_audio_clips" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_audio_clips_status_idx" ON "mk_audio_clips" USING btree ("asr_status");--> statement-breakpoint
CREATE INDEX "mk_code_suggestions_intake_idx" ON "mk_code_suggestions" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_code_suggestions_decision_idx" ON "mk_code_suggestions" USING btree ("decision");--> statement-breakpoint
CREATE INDEX "mk_documents_intake_idx" ON "mk_documents" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_documents_ocr_status_idx" ON "mk_documents" USING btree ("ocr_status");--> statement-breakpoint
CREATE INDEX "mk_documents_sha_idx" ON "mk_documents" USING btree ("intake_id","sha256");--> statement-breakpoint
CREATE INDEX "mk_red_flags_intake_idx" ON "mk_red_flags" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_red_flags_severity_idx" ON "mk_red_flags" USING btree ("severity","created_at");--> statement-breakpoint
CREATE INDEX "mk_summaries_intake_idx" ON "mk_summaries" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_consent_receipts_intake_idx" ON "mk_consent_receipts" USING btree ("intake_ref");--> statement-breakpoint
CREATE INDEX "mk_consent_receipts_lookup_idx" ON "mk_consent_receipts" USING btree ("intake_ref","scope","created_at");--> statement-breakpoint
CREATE INDEX "mk_answers_intake_idx" ON "mk_answers" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_answers_clip_idx" ON "mk_answers" USING btree ("audio_clip_id");--> statement-breakpoint
CREATE INDEX "mk_intakes_status_created_idx" ON "mk_intakes" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "mk_intakes_staff_idx" ON "mk_intakes" USING btree ("assigned_staff_id");--> statement-breakpoint
CREATE INDEX "mk_patient_data_intake_idx" ON "mk_patient_data" USING btree ("intake_id");--> statement-breakpoint
CREATE INDEX "mk_staff_status_idx" ON "mk_staff" USING btree ("status");