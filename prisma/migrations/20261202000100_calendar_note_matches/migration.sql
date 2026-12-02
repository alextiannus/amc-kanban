CREATE TABLE "CalendarNoteMatch" (
  "noteId" text PRIMARY KEY REFERENCES "CalendarNote"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "noteVersion" integer NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','matched','gap','error')),
  result jsonb NOT NULL DEFAULT '{}',
  "libraryRevision" text,
  "dueAt" timestamptz(3) NOT NULL DEFAULT now(),
  lease text,
  failures integer NOT NULL DEFAULT 0,
  "changedAt" timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX "CalendarNoteMatch_dueAt_idx" ON "CalendarNoteMatch"("dueAt");

CREATE FUNCTION calendar_note_queue_match() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.title = OLD.title AND NEW.body = OLD.body THEN RETURN NEW; END IF;
  IF btrim(NEW.body) = '' THEN
    DELETE FROM "CalendarNoteMatch" WHERE "noteId" = NEW.id;
  ELSE
    INSERT INTO "CalendarNoteMatch" ("noteId","noteVersion") VALUES (NEW.id,NEW.version)
    ON CONFLICT ("noteId") DO UPDATE SET "noteVersion"=EXCLUDED."noteVersion", status='pending',
      result='{}', "libraryRevision"=NULL, lease=NULL, failures=0, "dueAt"=now(), "changedAt"=now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER calendar_note_queue_match AFTER INSERT OR UPDATE OF title,body ON "CalendarNote"
FOR EACH ROW EXECUTE FUNCTION calendar_note_queue_match();
