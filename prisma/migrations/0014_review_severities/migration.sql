-- Severities follow the team's legal review approach: critical, important,
-- drafting, confirm (and info for passed checks). The old scale maps on as
-- high and medium -> important, low -> drafting. The app maps any old value it
-- still meets (e.g. in an export bundle) the same way when it reads it.
UPDATE "BusinessRule" SET "severity" = CASE "severity" WHEN 'high' THEN 'important' WHEN 'medium' THEN 'important' WHEN 'low' THEN 'drafting' ELSE "severity" END;
UPDATE "LegalRuleSetting" SET "severity" = CASE "severity" WHEN 'high' THEN 'important' WHEN 'medium' THEN 'important' WHEN 'low' THEN 'drafting' ELSE "severity" END;
UPDATE "MissedIssue" SET "severity" = CASE "severity" WHEN 'high' THEN 'important' WHEN 'medium' THEN 'important' WHEN 'low' THEN 'drafting' ELSE "severity" END;
UPDATE "CustomClause" SET "severity" = CASE "severity" WHEN 'high' THEN 'important' WHEN 'medium' THEN 'important' WHEN 'low' THEN 'drafting' ELSE "severity" END;
UPDATE "Review" SET "resultJson" = regexp_replace(regexp_replace("resultJson",
    '"(severity|originalSeverity)":"(high|medium)"', '"\1":"important"', 'g'),
    '"(severity|originalSeverity)":"low"', '"\1":"drafting"', 'g')
  WHERE "resultJson" ~ '"(severity|originalSeverity)":"(high|medium|low)"';

ALTER TABLE "BusinessRule" ALTER COLUMN "severity" SET DEFAULT 'important';
ALTER TABLE "MissedIssue" ALTER COLUMN "severity" SET DEFAULT 'important';
ALTER TABLE "CustomClause" ALTER COLUMN "severity" SET DEFAULT 'important';
