-- Library clauses carry a review status. Imported clause packs are reference
-- wording until someone approves them; only approved and draft versions are
-- offered as suggested wording.
ALTER TABLE "LibraryClause" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'reference';
ALTER TABLE "LibraryClause" ADD COLUMN "approvedBy" TEXT NOT NULL DEFAULT '';
ALTER TABLE "LibraryClause" ADD COLUMN "approvedOn" TIMESTAMP(3);
ALTER TABLE "LibraryClause" ADD COLUMN "reviewNote" TEXT NOT NULL DEFAULT '';

-- A legal reviewer's view of a clause wording, keyed by its text.
CREATE TABLE "ClauseReview" (
    "id" TEXT NOT NULL,
    "textKey" TEXT NOT NULL,
    "view" TEXT NOT NULL DEFAULT '',
    "severity" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "issues" TEXT NOT NULL DEFAULT '',
    "reviewer" TEXT NOT NULL DEFAULT '',
    "reviewedOn" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClauseReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClauseReview_textKey_key" ON "ClauseReview"("textKey");
