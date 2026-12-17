-- Where each contract stands and when it ends, in the repository and the register.
ALTER TABLE "Document" ADD COLUMN "status" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Document" ADD COLUMN "expiresOn" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Document" ADD COLUMN "expirySource" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Document" ADD COLUMN "expiryQuote" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Document" ADD COLUMN "expiryPage" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RegisterEntry" ADD COLUMN "expiresOn" TEXT NOT NULL DEFAULT '';

-- The repository holds signed contracts and approved templates.
UPDATE "Document" SET "status" = 'signed' WHERE "kind" = 'REPOSITORY' AND "isTemplate" = false;

-- Register statuses move to draft | review | signing | signed. "Ended" was a
-- signed contract: it becomes signed, and the remarks keep that it ended.
UPDATE "RegisterEntry" SET "remarks" = CASE WHEN "remarks" = '' THEN 'Ended' ELSE "remarks" || '. Ended' END
  WHERE "status" = 'ended' AND "remarks" !~* '(ended|closed|expired|terminated)';
UPDATE "RegisterEntry" SET "status" = 'signed' WHERE "status" IN ('active', 'ended');
UPDATE "RegisterEntry" SET "status" = 'signing' WHERE "status" = 'pending';
