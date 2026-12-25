-- Daily spend counter and hybrid search for the job description match agent.
-- Safe to run again. Money is in micro-dollars.
-- Adds objects only and changes no existing data, so it needs no backup.
-- Rollback:
--   DROP FUNCTION IF EXISTS reserve_match_spend(bigint, bigint);
--   DROP FUNCTION IF EXISTS settle_match_spend(date, bigint, bigint);
--   DROP FUNCTION IF EXISTS hybrid_search_documents(text, vector, int);
--   DROP TABLE IF EXISTS match_usage;

CREATE TABLE IF NOT EXISTS match_usage (
  day DATE PRIMARY KEY,
  spent_micros BIGINT NOT NULL DEFAULT 0,
  reserved_micros BIGINT NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0
);

-- Books the worst case of one run on the current UTC day. Returns that day, or
-- NULL when the cap denies it. One statement, so parallel runs cannot overspend.
CREATE OR REPLACE FUNCTION reserve_match_spend(p_amount BIGINT, p_cap BIGINT)
RETURNS DATE
LANGUAGE SQL
AS $$
  INSERT INTO match_usage AS u (day, reserved_micros, runs)
  SELECT (NOW() AT TIME ZONE 'UTC')::DATE, p_amount, 1
  WHERE p_amount <= p_cap
  ON CONFLICT (day) DO UPDATE
    SET reserved_micros = u.reserved_micros + p_amount,
        runs = u.runs + 1
    WHERE u.spent_micros + u.reserved_micros + p_amount <= p_cap
  RETURNING day;
$$;

-- Replaces a reservation with the real cost, on the day that booked it.
CREATE OR REPLACE FUNCTION settle_match_spend(p_day DATE, p_reserved BIGINT, p_actual BIGINT)
RETURNS VOID
LANGUAGE SQL
AS $$
  UPDATE match_usage
  SET reserved_micros = reserved_micros - p_reserved,
      spent_micros = spent_micros + p_actual
  WHERE day = p_day;
$$;

-- Joins keyword rank and vector rank by reciprocal rank fusion. Any one word of
-- the query is a keyword hit. The words are quoted lexemes, so the text can hold
-- no search operator.
CREATE OR REPLACE FUNCTION hybrid_search_documents(
  query_text TEXT,
  query_embedding VECTOR(1536),
  match_count INT
)
RETURNS TABLE(
  id BIGINT,
  content TEXT,
  metadata JSONB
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
  SELECT d.id, d.content, d.metadata
  FROM semantic s
  JOIN documents d ON d.id = s.id
  LEFT JOIN keyword k ON k.id = s.id
  ORDER BY COALESCE(1.0 / (50 + k.rank), 0) + 1.0 / (50 + s.rank) DESC, d.id
  LIMIT match_count;
$$;

-- Supabase gives anon and authenticated every new table and function by default,
-- so each revoke and grant is explicit. Row level security does not cover
-- TRUNCATE, which only the table revoke blocks. The table has no policy, which
-- leaves its rows to roles that bypass row level security.
ALTER TABLE match_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE match_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON match_usage TO service_role;
GRANT SELECT ON documents TO service_role;

REVOKE EXECUTE ON FUNCTION reserve_match_spend(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION settle_match_spend(DATE, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION hybrid_search_documents(TEXT, VECTOR, INT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION reserve_match_spend(BIGINT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION settle_match_spend(DATE, BIGINT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION hybrid_search_documents(TEXT, VECTOR, INT) TO service_role;
