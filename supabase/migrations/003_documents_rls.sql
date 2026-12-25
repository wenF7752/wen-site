-- Closes the knowledge base to anonymous and signed-in API keys. The table has no
-- policy, so only roles that bypass row level security read or write its rows.
-- The site uses the service role key. Safe to run again, and changes no data.
-- Rollback: ALTER TABLE documents DISABLE ROW LEVEL SECURITY;

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
