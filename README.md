# FlowForge

A workflow automation engine — think a small, self-hosted Zapier/n8n — built on **Express + PostgreSQL**, with a **DAG-based execution engine** as the centerpiece: steps run only after every dependency has completed, failed steps retry with backoff, and a failed run can be safely resumed without re-applying any already-completed step's side effects. A React frontend builds workflows, triggers runs, and polls the live step-by-step trace.

## The interesting design decision: step-completion tracking + a guarded claim, not a job queue

The hard part of a workflow engine isn't running steps in order — topological sort handles that in a few lines. The hard part is **what happens when step 3 of 6 fails**: the operator fixes whatever was wrong (a flaky API, bad credentials, a downstream outage) and wants to resume. Steps 1 and 2 already ran and already had side effects — sent an email, called a payment API, written a record. Re-running the whole workflow from scratch would apply those side effects a second time. That's the correctness property this project is built around.

**The fix: every step execution is persisted, keyed by `(workflow_run_id, step_id)`, before the engine moves on.** `step_runs` has a `UNIQUE (workflow_run_id, step_id)` constraint, so there is exactly one row per step per run, and it's upserted through every state transition (`running` → `completed`/`failed`). When `runWorkflow(runId)` is called — whether that's the very first execution or a resume after failure — it walks the workflow's steps in topological order and, for each one, checks that row first:

- **Status is `completed`** → skip entirely. The handler is never invoked again, so the side effect never re-fires. The step's previously-persisted `output` is loaded back into context so later steps that reference it (via `{{steps.<id>.output...}}` templates) still resolve correctly.
- **Status is anything else** (`pending`, `failed`, or no row yet) → run it, with retries.

That one check is the entirety of "safe resume." There's no separate resume code path, no diffing of what changed — `runWorkflow` run twice on the same run *is* the resume mechanism, because the second call just finds most of the DAG already marked `completed` and fast-forwards past it.

**Per-step retry** wraps each handler invocation in a bounded loop (default 3 attempts, exponential backoff) before the step is marked `failed`. Exhausting retries does two things atomically-in-effect: the step's row becomes `failed` with the error message, and `workflow_runs.status` becomes `failed` with `failed_step_id` recorded. The engine then **returns immediately** — steps after the failed one, in topological order, are never reached, so nothing downstream of a failure executes on a partial/broken input.

**Concurrency-safe resume** reuses a pattern from other projects in this portfolio: the very first thing `runWorkflow` does is an atomic guarded transition —

```sql
UPDATE workflow_runs
   SET status = 'running', failed_step_id = NULL
 WHERE id = $1 AND status IN ('pending', 'failed')
 RETURNING *
```

If two "resume this run" requests race, Postgres serializes the two `UPDATE`s on the same row: the first commits, flips status to `running`, and the second's `WHERE` clause no longer matches (status is no longer `pending`/`failed`), so it affects zero rows and the engine returns `{ claimed: false }` without touching a single step. No row lock has to be taken explicitly — the `UPDATE ... WHERE status = ...` *is* the lock, enforced by Postgres's own MVCC row-versioning. This is proven directly in `test/resume.test.js` by firing two `runWorkflow` calls at the same failed run with `Promise.all` and asserting exactly one of them reports `claimed: true`.

Together — unique-keyed step tracking, skip-if-completed, halt-on-failure, and a guarded status transition — a workflow run can be "poked" any number of times (trigger, retry, resume, retry the resume) and each poke does exactly the work that's actually left to do, never more.

## Step types

- **`http`** — calls a URL (`fetch`), captures status + body.
- **`condition`** — evaluates an operator (`equals`/`notEquals`/`contains`/`gt`/`lt`) against a value, typically templated from an earlier step's output; reports which `branch` matched. Downstream steps can declare `config.runIf: { step, branch }` to be skipped (not executed, no side effect, marked `skipped`) when the branch didn't match.
- **`ai`** — sends templated text to the real OpenAI API (`gpt-4o-mini` by default) for sentiment classification or summarization and captures the response. This is the one step type in the whole engine that costs real money, so it's the only thing exercised by the small `test/openai.e2e.test.js` suite — the DAG/retry/resume correctness tests all use fake, in-memory handlers instead and run for free.

Step config supports `{{steps.<id>.output.some.path}}` templating so a later step can reference an earlier one's result (see `src/engine/template.js`).

## Architecture

```
React (Vite)  ──HTTP──▶  Express API  ──▶  PostgreSQL
                              │                 │
                        POST /workflows/:id/runs│
                        POST /runs/:id/resume   │
                              │                 │
                              ▼                 │
                      runWorkflow(runId) ────────┘
                       1. guarded claim (atomic UPDATE ... WHERE status IN (...))
                       2. topological order (Kahn's algorithm, src/engine/dag.js)
                       3. per step: skip if step_runs.status='completed',
                          else run handler with retry+backoff, persist result
                       4. halt run on first unrecovered failure
```

`workflows.definition` stores the DAG as JSON: `{ steps: [{ id, type, config, dependsOn: [ids] }] }`. `workflow_runs` tracks run-level status (`pending` → `running` → `completed`/`failed`, plus `failed_step_id`). `step_runs` is the completion ledger described above — one row per `(run, step)`, upserted on every transition.

## Stack

- Node.js + Express (backend API + the DAG execution engine)
- Real PostgreSQL (WSL2 Ubuntu, not mocked) for workflow/run/step state
- Real OpenAI API (`gpt-4o-mini`) for the `ai` step type
- React + Vite frontend: auth, a form-based workflow builder (step list + dependency checkboxes, no drag-and-drop DAG canvas needed), run trigger, and a polling step-trace view
- Jest + `pg` + `supertest` for tests — deterministic engine tests use fake/injected step handlers; a small, separate suite makes real OpenAI calls

## Schema

- `users (id, email, password_hash)`
- `workflows (id, user_id, name, definition JSONB)`
- `workflow_runs (id, workflow_id, status, failed_step_id, trigger_payload JSONB, started_at, finished_at)`
- `step_runs (id, workflow_run_id, step_id, status, attempts, output JSONB, error, started_at, finished_at)` — `UNIQUE (workflow_run_id, step_id)`, the completion ledger

## Running it

Prerequisites: PostgreSQL reachable at `localhost:5432` (built and tested against WSL2 Ubuntu). Create the role and databases once:

```bash
wsl -e bash -c "sudo -u postgres psql -c \"CREATE ROLE flowforge LOGIN PASSWORD 'flowforge_dev_pw';\""
wsl -e bash -c "sudo -u postgres psql -c \"CREATE DATABASE flowforge OWNER flowforge;\""
wsl -e bash -c "sudo -u postgres psql -c \"CREATE DATABASE flowforge_test OWNER flowforge;\""
```

Backend:

```bash
cd backend
npm install
cp .env.example .env          # adjust DATABASE_URL if needed
export OPENAI_API_KEY=sk-...  # your own key -- required for the `ai` step type
npm run migrate                                                              # applies src/schema.sql to DATABASE_URL
node -e "require('./src/migrate').migrate(process.env.DATABASE_URL_TEST)"    # and to the test DB
npm run test:deterministic    # DAG / retry / resume / concurrency tests -- free, no OpenAI calls
npm run test:e2e              # small real-OpenAI suite -- costs a few cents
npm start                     # listens on :4000
```

Frontend:

```bash
cd frontend
npm install
npm run dev    # http://localhost:5173, proxies /api to :4000
npm run build   # production build
```

## Tests

- `test/dag.test.js` — topological sort correctness (including a diamond DAG) and cycle/unknown-dependency rejection.
- `test/engine.test.js` — DAG-respecting execution order (D never starts before both B and C finish), retry-then-succeed, and retry-exhaustion halting the run with downstream steps never invoked.
- `test/resume.test.js` — the core correctness property: run fails at step 2, "fix" the condition, resume the *same* run, assert step 1's handler was called exactly once (not re-run) while step 2 (fixed) and step 3 (downstream, never previously attempted) now run; plus the concurrent-resume race assertion (exactly one of two simultaneous resumes proceeds).
- `test/api.test.js` — HTTP layer wiring: signup/login, workflow creation + validation rejection, run trigger + trace retrieval, resume-on-completed-run no-op.
- `test/openai.e2e.test.js` — real calls to OpenAI through the production `ai` handler (sentiment classification, and a mixed DAG with `ai` + `condition` steps); skipped automatically if `OPENAI_API_KEY` isn't set.

## Security notes

- JWT auth on every workflow/run route; the public `/api/webhooks/:workflowId` trigger endpoint is the one deliberate exception (that's the point of a webhook trigger).
- `OPENAI_API_KEY` is read from the environment only — never written to a committed file, never logged, never included in any API response or test output.
- `.env` is gitignored; `.env.example` documents required variables without values.
