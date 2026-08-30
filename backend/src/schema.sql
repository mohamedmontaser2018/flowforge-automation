-- FlowForge schema

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A workflow definition. `definition` holds the DAG as JSON:
-- { "steps": [ { "id": "a", "type": "http", "name": "...", "config": {...}, "dependsOn": [] }, ... ] }
CREATE TABLE IF NOT EXISTS workflows (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  definition  JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One execution of a workflow definition.
CREATE TABLE IF NOT EXISTS workflow_runs (
  id               SERIAL PRIMARY KEY,
  workflow_id      INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  failed_step_id   TEXT,
  trigger_payload  JSONB NOT NULL DEFAULT '{}',
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-step execution record for a run. Unique per (run, step_id) so re-execution
-- of a run reuses / updates the same row instead of creating duplicates --
-- this is the persisted completion-tracking that makes safe resume possible.
CREATE TABLE IF NOT EXISTS step_runs (
  id               SERIAL PRIMARY KEY,
  workflow_run_id  INTEGER NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_id          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  output           JSONB,
  error            TEXT,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  UNIQUE (workflow_run_id, step_id)
);

CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON workflows(user_id);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_id ON workflow_runs(workflow_id);
CREATE INDEX IF NOT EXISTS idx_step_runs_run_id ON step_runs(workflow_run_id);
