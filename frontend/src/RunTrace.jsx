import React, { useEffect, useState, useCallback, useRef } from 'react';
import { api } from './api.js';

const POLL_MS = 2000;

export default function RunTrace({ runId, onError }) {
  const [data, setData] = useState(null);
  const [resuming, setResuming] = useState(false);
  const timerRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const result = await api.getRun(runId);
      setData(result);
      return result;
    } catch (err) {
      onError(err.message);
      return null;
    }
  }, [runId, onError]);

  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      const result = await load();
      if (!cancelled && result && result.run.status === 'running') {
        timerRef.current = setTimeout(tick, POLL_MS);
      }
    };
    tick();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  const resume = async () => {
    setResuming(true);
    try {
      await api.resumeRun(runId);
      await load();
    } catch (err) {
      onError(err.message);
    } finally {
      setResuming(false);
    }
  };

  if (!data) return <p className="muted">Loading run…</p>;

  const { run, steps } = data;

  return (
    <div>
      <div className="card">
        <div className="row between">
          <div>
            <h2 style={{ margin: 0 }}>
              {run.workflow_name} &middot; Run #{run.id}
            </h2>
            <div className="muted">
              started {run.started_at ? new Date(run.started_at).toLocaleString() : '—'}
              {run.finished_at ? ` · finished ${new Date(run.finished_at).toLocaleString()}` : ''}
            </div>
          </div>
          <div className="row">
            <span className={`badge ${run.status}`}>{run.status}</span>
            {run.status === 'failed' && (
              <button disabled={resuming} onClick={resume}>
                {resuming ? 'Resuming…' : 'Resume run'}
              </button>
            )}
          </div>
        </div>
        {run.status === 'failed' && run.failed_step_id && (
          <p className="muted" style={{ marginTop: 8 }}>
            Failed at step <strong>{run.failed_step_id}</strong>. Downstream steps were not executed. Fix the
            underlying issue and click "Resume run" — completed steps will not re-run.
          </p>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Step trace</h3>
        {steps.map((s) => (
          <div className={`step-trace ${s.status}`} key={s.step_id}>
            <div className="row between">
              <strong>{s.step_id}</strong>
              <span className={`badge ${s.status}`}>{s.status}</span>
            </div>
            <div className="muted">
              attempts: {s.attempts}
              {s.started_at ? ` · started ${new Date(s.started_at).toLocaleTimeString()}` : ''}
              {s.finished_at ? ` · finished ${new Date(s.finished_at).toLocaleTimeString()}` : ''}
            </div>
            {s.error && <pre className="output" style={{ color: '#ff6b6b' }}>{s.error}</pre>}
            {s.output !== null && s.output !== undefined && (
              <pre className="output">{JSON.stringify(s.output, null, 2)}</pre>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
