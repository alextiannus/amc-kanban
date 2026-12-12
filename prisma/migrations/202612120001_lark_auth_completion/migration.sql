-- Only explicitly initiated connections are polled. Existing paused connections remain paused.
ALTER TABLE "LarkBusinessSync" ADD COLUMN "authorizationPending" BOOLEAN NOT NULL DEFAULT FALSE;
