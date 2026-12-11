CREATE TABLE "LarkBusinessSync" (
  "id" TEXT PRIMARY KEY DEFAULT 'default',
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "baseToken" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id"),
  "authVersion" INTEGER NOT NULL,
  "appId" TEXT NOT NULL,
  "appSecretCipher" TEXT NOT NULL,
  "tokenCipher" TEXT,
  "expiresAt" TIMESTAMPTZ,
  "deviceCipher" TEXT,
  "deviceExpiresAt" TIMESTAMPTZ,
  "nextRunAt" TIMESTAMPTZ NOT NULL,
  "lastRun" JSONB,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE "LarkBusinessSyncRun" (
  "id" TEXT PRIMARY KEY,
  "businessDate" TEXT NOT NULL,
  "trigger" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'RUNNING',
  "startedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "finishedAt" TIMESTAMPTZ,
  "summary" JSONB
);
CREATE INDEX "LarkBusinessSyncRun_startedAt_idx" ON "LarkBusinessSyncRun"("startedAt");
