import React, { useState } from 'react';
import { api } from './api.js';

let nextLocalId = 1;
function freshStep() {
  return {
    localId: nextLocalId++,
    id: `step${nextLocalId}`,
    type: 'http',
    dependsOn: [],
    config: { url: 'https://httpbin.org/get', method: 'GET' },
  };
}

function ConfigFields({ step, onChange }) {
  const set = (patch) => onChange({ ...step, config: { ...step.config, ...patch } });

  if (step.type === 'http') {
    return (
      <>
        <div className="field">
          <label>URL</label>
          <input value={step.config.url || ''} onChange={(e) => set({ url: e.target.value })} />
        </div>
        <div className="field">
          <label>Method</label>
          <select value={step.config.method || 'GET'} onChange={(e) => set({ method: e.target.value })}>
            <option>GET</option>
            <option>POST</option>
            <option>PUT</option>
            <option>DELETE</option>
          </select>
        </div>
      </>
    );
  }
  if (step.type === 'condition') {
    return (
      <>
        <div className="field">
          <label>Value (may reference {'{{steps.<id>.output...}}'})</label>
          <input value={step.config.value ?? ''} onChange={(e) => set({ value: e.target.value })} />
        </div>
        <div className="field">
          <label>Operator</label>
          <select value={step.config.operator || 'equals'} onChange={(e) => set({ operator: e.target.value })}>
            <option value="equals">equals</option>
            <option value="notEquals">not equals</option>
            <option value="contains">contains</option>
            <option value="gt">greater than</option>
            <option value="lt">less than</option>
          </select>
        </div>
        <div className="field">
          <label>Compare to</label>
          <input value={step.config.compareTo ?? ''} onChange={(e) => set({ compareTo: e.target.value })} />
        </div>
      </>
    );
  }
  if (step.type === 'ai') {
    return (
      <>
        <div className="field">
          <label>Task</label>
          <select value={step.config.task || 'summarize'} onChange={(e) => set({ task: e.target.value })}>
            <option value="summarize">Summarize</option>
            <option value="classify_sentiment">Classify sentiment</option>
          </select>
        </div>
        <div className="field">
          <label>Text (may reference {'{{steps.<id>.output...}}'})</label>
          <textarea rows={3} value={step.config.text || ''} onChange={(e) => set({ text: e.target.value })} />
        </div>
      </>
    );
  }
  return null;
}

export default function WorkflowBuilder({ onCreated, onCancel, onError }) {
  const [name, setName] = useState('My workflow');
  const [steps, setSteps] = useState([freshStep()]);
  const [busy, setBusy] = useState(false);

  const updateStep = (localId, patch) => {
    setSteps((prev) => prev.map((s) => (s.localId === localId ? { ...s, ...patch } : s)));
  };

  const addStep = () => setSteps((prev) => [...prev, freshStep()]);
  const removeStep = (localId) =>
    setSteps((prev) =>
      prev
        .filter((s) => s.localId !== localId)
        .map((s) => ({ ...s, dependsOn: s.dependsOn.filter((depLocalId) => depLocalId !== localId) }))
    );

  const toggleDep = (step, depLocalId) => {
    const has = step.dependsOn.includes(depLocalId);
    updateStep(step.localId, {
      dependsOn: has ? step.dependsOn.filter((d) => d !== depLocalId) : [...step.dependsOn, depLocalId],
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const ids = new Set();
      for (const s of steps) {
        if (!s.id.trim()) throw new Error('every step needs an id');
        if (ids.has(s.id)) throw new Error(`duplicate step id: ${s.id}`);
        ids.add(s.id);
      }
      const definition = {
        steps: steps.map((s) => ({
          id: s.id,
          type: s.type,
          config: s.config,
          dependsOn: s.dependsOn.map((depLocalId) => steps.find((x) => x.localId === depLocalId)?.id).filter(Boolean),
        })),
      };
      const workflow = await api.createWorkflow(name, definition);
      onCreated(workflow);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h2>New workflow</h2>
      <form onSubmit={submit}>
        <div className="card">
          <div className="field">
            <label>Workflow name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
        </div>

        {steps.map((step, idx) => (
          <div className="step-card" key={step.localId}>
            <div className="row between">
              <strong>Step {idx + 1}</strong>
              {steps.length > 1 && (
                <button type="button" className="secondary" onClick={() => removeStep(step.localId)}>
                  Remove
                </button>
              )}
            </div>
            <div className="field">
              <label>Step id (used by dependent steps / templates)</label>
              <input value={step.id} onChange={(e) => updateStep(step.localId, { id: e.target.value })} required />
            </div>
            <div className="field">
              <label>Type</label>
              <select
                value={step.type}
                onChange={(e) =>
                  updateStep(step.localId, {
                    type: e.target.value,
                    config:
                      e.target.value === 'http'
                        ? { url: '', method: 'GET' }
                        : e.target.value === 'condition'
                        ? { value: '', operator: 'equals', compareTo: '' }
                        : { task: 'summarize', text: '' },
                  })
                }
              >
                <option value="http">HTTP request</option>
                <option value="condition">Condition / branch</option>
                <option value="ai">AI (OpenAI)</option>
              </select>
            </div>
            <ConfigFields step={step} onChange={(next) => updateStep(step.localId, next)} />
            {idx > 0 && (
              <div className="field">
                <label>Depends on</label>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {steps
                    .filter((s) => s.localId !== step.localId)
                    .map((s) => (
                      <label key={s.localId} className="row" style={{ width: 'auto', gap: 4 }}>
                        <input
                          type="checkbox"
                          style={{ width: 'auto' }}
                          checked={step.dependsOn.includes(s.localId)}
                          onChange={() => toggleDep(step, s.localId)}
                        />
                        {s.id}
                      </label>
                    ))}
                </div>
              </div>
            )}
          </div>
        ))}

        <button type="button" className="secondary" onClick={addStep} style={{ marginBottom: 16 }}>
          + Add step
        </button>

        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create workflow'}
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
