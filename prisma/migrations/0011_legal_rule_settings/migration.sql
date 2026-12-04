-- Severity and exceptions the team sets on built-in legal and entity rules.
ALTER TABLE "LegalRuleSetting" ADD COLUMN "severity" TEXT NOT NULL DEFAULT '';
ALTER TABLE "LegalRuleSetting" ADD COLUMN "exceptions" TEXT NOT NULL DEFAULT '[]';
