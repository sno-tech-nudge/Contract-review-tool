-- the*delta is run by AIC NCore, so AIC is no longer a separate entity:
-- contracts, rules and clauses scoped to "aic" move to "delta". Data only.

UPDATE "Document" SET "entity" = 'delta' WHERE "entity" = 'aic';

UPDATE "BusinessRule"
SET "entities" = array_to_string(ARRAY(SELECT DISTINCT CASE WHEN e = 'aic' THEN 'delta' ELSE e END FROM unnest(string_to_array("entities", ';')) AS e), ';')
WHERE ';' || "entities" || ';' LIKE '%;aic;%';

UPDATE "CustomClause"
SET "entities" = array_to_string(ARRAY(SELECT DISTINCT CASE WHEN e = 'aic' THEN 'delta' ELSE e END FROM unnest(string_to_array("entities", ';')) AS e), ';')
WHERE ';' || "entities" || ';' LIKE '%;aic;%';

UPDATE "Review" SET "resultJson" = replace("resultJson", '"entity":"aic"', '"entity":"delta"') WHERE "resultJson" LIKE '%"entity":"aic"%';
