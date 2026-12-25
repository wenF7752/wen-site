-- Ranked search and daily spend counter for the star map page.
-- Safe to run again. Money is in micro-dollars.
-- Adds objects only and changes no existing data, so it needs no backup.
-- Rollback:
--   DROP FUNCTION IF EXISTS rank_documents(text, vector);
--   DROP FUNCTION IF EXISTS charge_map_spend(bigint, bigint);
--   DROP TABLE IF EXISTS map_usage;

CREATE TABLE IF NOT EXISTS map_usage (
  day DATE PRIMARY KEY,
  spent_micros BIGINT NOT NULL DEFAULT 0,
  documents INTEGER NOT NULL DEFAULT 0
);

-- Returns every row in the order of hybrid_search_documents, with the two ranks
-- that the order comes from. keyword_rank is NULL when no word matches. The CTEs
-- and the order must stay equal to the ones in that function.
CREATE OR REPLACE FUNCTION rank_documents(
  query_text TEXT,
  query_embedding VECTOR(1536)
)
RETURNS TABLE(
  content TEXT,
  metadata JSONB,
  keyword_rank BIGINT,
  vector_rank BIGINT
)
LANGUAGE SQL STABLE
AS $$
  WITH terms AS (
    SELECT string_agg(
      '''' || replace(replace(lexeme, '\', '\\'), '''', '''''') || '''', ' | '
    )::TSQUERY AS query
    FROM unnest(to_tsvector('english', query_text))
  ),
  keyword AS (
    SELECT d.id,
      row_number() OVER (
        ORDER BY ts_rank_cd(to_tsvector('english', d.content), t.query) DESC, d.id
      ) AS rank
    FROM documents d, terms t
    WHERE to_tsvector('english', d.content) @@ t.query
  ),
  -- The "+ 0" forces an exact scan. The ivfflat index was built on an empty
  -- table and can skip rows.
  semantic AS (
    SELECT d.id,
      row_number() OVER (ORDER BY (d.embedding <=> query_embedding) + 0) AS rank
    FROM documents d
  )
  SELECT d.content, d.metadata, k.rank, s.rank
  FROM semantic s
  JOIN documents d ON d.id = s.id
  LEFT JOIN keyword k ON k.id = s.id
  ORDER BY COALESCE(1.0 / (50 + k.rank), 0) + 1.0 / (50 + s.rank) DESC, d.id;
$$;

-- Books one document on the current UTC day. Returns false when the cap denies
-- it. One statement, so parallel charges cannot overspend.
CREATE OR REPLACE FUNCTION charge_map_spend(p_amount BIGINT, p_cap BIGINT)
RETURNS BOOLEAN
LANGUAGE SQL
AS $$
  WITH charged AS (
    INSERT INTO map_usage AS u (day, spent_micros, documents)
    SELECT (NOW() AT TIME ZONE 'UTC')::DATE, p_amount, 1
    WHERE p_amount <= p_cap
    ON CONFLICT (day) DO UPDATE
      SET spent_micros = u.spent_micros + p_amount,
          documents = u.documents + 1
      WHERE u.spent_micros + p_amount <= p_cap
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM charged);
$$;

-- Supabase gives anon and authenticated every new table and function by default,
-- so each revoke and grant is explicit. Row level security does not cover
-- TRUNCATE, which only the table revoke blocks. The table has no policy, which
-- leaves its rows to roles that bypass row level security.
ALTER TABLE map_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE map_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON map_usage TO service_role;

REVOKE EXECUTE ON FUNCTION rank_documents(TEXT, VECTOR) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION charge_map_spend(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION rank_documents(TEXT, VECTOR) TO service_role;
GRANT EXECUTE ON FUNCTION charge_map_spend(BIGINT, BIGINT) TO service_role;
