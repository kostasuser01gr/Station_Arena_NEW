-- Initial migration for a NEW and empty Station Arena database only.
-- Never run against an existing application database.
CREATE TABLE sa_new_identity (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  deployment_id TEXT NOT NULL CHECK(deployment_id='station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205')
);
INSERT INTO sa_new_identity(singleton,deployment_id)
SELECT 1, CASE WHEN EXISTS (
 SELECT 1 FROM sqlite_schema WHERE type='table'
 AND name NOT IN ('sa_new_identity','_cf_KV','d1_migrations') AND name NOT LIKE 'sqlite_%'
) THEN 'REFUSED_NONEMPTY_DATABASE' ELSE 'station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205' END;
