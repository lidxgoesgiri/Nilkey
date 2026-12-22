-- Everything that the API stores. All of it can be read from the network again, and this file can be
-- applied again at any time.

CREATE TABLE IF NOT EXISTS releases (
  -- The number that the node gives the event. Later events have higher numbers.
  id text PRIMARY KEY CHECK (id ~ '^[0-9]{19}-[0-9]{10}$'),
  account text NOT NULL,
  tx_hash text NOT NULL,
  run_id text NOT NULL,
  -- The release as the API shows it.
  details jsonb NOT NULL,
  -- What anyone needs to check the release again.
  record jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS releases_by_account ON releases (account, id DESC);
CREATE INDEX IF NOT EXISTS releases_by_run ON releases (run_id);
CREATE INDEX IF NOT EXISTS releases_by_transaction ON releases (tx_hash);

-- How far the events of a policy have been read. A new deployment has another policy.
CREATE TABLE IF NOT EXISTS sync_state (
  policy text PRIMARY KEY,
  -- Where the next request to the node goes on.
  cursor text NOT NULL,
  synced_at timestamptz NOT NULL,
  missed_ledgers integer NOT NULL
);

-- Workflow runs that visitors started from the website.
CREATE TABLE IF NOT EXISTS live_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'timed_out')),
  -- Empty until GitHub has started the run.
  run_id text UNIQUE,
  -- The jobs of the run as the API shows them.
  steps jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz CHECK ((finished_at IS NULL) = (status IN ('queued', 'running')))
);
-- Whoever starts a run while there is one follows that one.
CREATE UNIQUE INDEX IF NOT EXISTS live_releases_one_at_a_time
  ON live_releases ((true)) WHERE finished_at IS NULL;
