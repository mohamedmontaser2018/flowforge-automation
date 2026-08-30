import React, { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';

export default function WorkflowList({ onCreateNew, onOpenRun, onError }) {
  const [workflows, setWorkflows] = useState([]);
  const [runsByWorkflow, setRunsByWorkflow] = useState({});
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(null);

  const load = useCallback(async () => {
    try {
      const wfs = await api.listWorkflows();
      setWorkflows(wfs);
      const entries = await Promise.all(
        wfs.map(async (wf) => [wf.id, await api.listRuns(wf.id)])
      );
      setRunsByWorkflow(Object.fromEntries(entries));
    } catch (err) {
      onError(err.message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const trigger = async (workflowId) => {
    setTriggering(workflowId);
    try {
      const { run } = await api.triggerRun(workflowId, {});
      await load();
      onOpenRun(run.id);
    } catch (err) {
      onError(err.message);
    } finally {
      setTriggering(null);
    }
  };

  if (loading) return <p className="muted">Loading...</p>;

  return (
    <div>
      <div className="row between" style={{ marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>Your workflows</h2>
        <button onClick={onCreateNew}>+ New workflow</button>
      </div>

      {workflows.length === 0 && (
        <div className="card">
          <p className="muted">No workflows yet. Create one to define a DAG of steps.</p>
        </div>
      )}

      {workflows.map((wf) => {
        const runs = runsByWorkflow[wf.id] || [];
        const lastRun = runs[0];
        return (
          <div className="card" key={wf.id}>
            <div className="row between">
              <div>
                <strong>{wf.name}</strong>
                <div className="muted">{wf.definition.steps.length} step(s)</div>
              </div>
              <div className="row">
                {lastRun && (
                  <button className="secondary" onClick={() => onOpenRun(lastRun.id)}>
                    View last run
                  </button>
                )}
                <button disabled={triggering === wf.id} onClick={() => trigger(wf.id)}>
                  {triggering === wf.id ? 'Running…' : 'Trigger run'}
                </button>
              </div>
            </div>
            {runs.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="muted" style={{ marginBottom: 6 }}>
                  Recent runs
                </div>
                {runs.slice(0, 5).map((r) => (
                  <div className="workflow-item" key={r.id} onClick={() => onOpenRun(r.id)} style={{ cursor: 'pointer' }}>
                    <span>Run #{r.id}</span>
                    <span className={`badge ${r.status}`}>{r.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
