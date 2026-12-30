-- A reviewed wording keeps its clause type and its text (personal and bank
-- details masked), so the review recognises it in a contract even when the
-- contract it came from is not in the repository, and the reviewer's comments
-- can be grouped by clause type.
ALTER TABLE "ClauseReview" ADD COLUMN "clauseType" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ClauseReview" ADD COLUMN "text" TEXT NOT NULL DEFAULT '';
