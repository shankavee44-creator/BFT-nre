-- =============================================================================
-- BFT Real-Time Daily-Resetting Leaderboard (Funded & Self-Funded)
-- Table: public.daily_leaderboard_entries
-- Scoped strictly by UTC trading day (leaderboard_date = YYYY-MM-DD) so daily
-- P&L automatically starts fresh at 0 on every new UTC day with zero carry-over.
-- =============================================================================

-- 1. Create dedicated daily leaderboard table
CREATE TABLE IF NOT EXISTS public.daily_leaderboard_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Global',
  country_code TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL CHECK (account_type IN ('funded', 'self_funded')),
  leaderboard_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  daily_pnl NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  daily_pnl_pct NUMERIC(8, 2) NOT NULL DEFAULT 0.00,
  trades_count INTEGER NOT NULL DEFAULT 0 CHECK (trades_count >= 0),
  wins_count INTEGER NOT NULL DEFAULT 0 CHECK (wins_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT daily_leaderboard_user_type_date_unique UNIQUE (user_id, account_type, leaderboard_date)
);

-- 2. Fast composite index for live ranked queries per UTC day & account_type
CREATE INDEX IF NOT EXISTS idx_daily_leaderboard_date_type_pnl
  ON public.daily_leaderboard_entries (leaderboard_date DESC, account_type, daily_pnl DESC, daily_pnl_pct DESC);

CREATE INDEX IF NOT EXISTS idx_daily_leaderboard_user_date
  ON public.daily_leaderboard_entries (user_id, leaderboard_date DESC);

-- 3. Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_daily_leaderboard_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_daily_leaderboard_updated_at ON public.daily_leaderboard_entries;
CREATE TRIGGER trg_daily_leaderboard_updated_at
  BEFORE UPDATE ON public.daily_leaderboard_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.set_daily_leaderboard_updated_at();

-- 4. Row Level Security (RLS)
ALTER TABLE public.daily_leaderboard_entries ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.daily_leaderboard_entries TO anon, authenticated;
GRANT INSERT, UPDATE ON public.daily_leaderboard_entries TO authenticated;

-- Anyone viewing the site (logged-in or guest) can read daily leaderboard rankings
DROP POLICY IF EXISTS "Public can read daily leaderboard entries" ON public.daily_leaderboard_entries;
CREATE POLICY "Public can read daily leaderboard entries"
  ON public.daily_leaderboard_entries
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- Authenticated users can insert only their own daily entry
DROP POLICY IF EXISTS "Users can insert own daily leaderboard entry" ON public.daily_leaderboard_entries;
CREATE POLICY "Users can insert own daily leaderboard entry"
  ON public.daily_leaderboard_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Authenticated users can update only their own daily entry
DROP POLICY IF EXISTS "Users can update own daily leaderboard entry" ON public.daily_leaderboard_entries;
CREATE POLICY "Users can update own daily leaderboard entry"
  ON public.daily_leaderboard_entries
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 5. Enable Supabase Realtime (postgres_changes) for live rank updates across all users
ALTER TABLE public.daily_leaderboard_entries REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'daily_leaderboard_entries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.daily_leaderboard_entries;
  END IF;
END $$;
