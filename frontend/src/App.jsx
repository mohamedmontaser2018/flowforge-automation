import React, { useState, useEffect, useCallback } from 'react';
import { api, getToken } from './api.js';
import AuthScreen from './AuthScreen.jsx';
import WorkflowList from './WorkflowList.jsx';
import WorkflowBuilder from './WorkflowBuilder.jsx';
import RunTrace from './RunTrace.jsx';

export default function App() {
  const [authed, setAuthed] = useState(!!getToken());
  const [view, setView] = useState({ name: 'list' }); // list | builder | run
  const [error, setError] = useState(null);

  const handleAuthed = useCallback(() => {
    setAuthed(true);
    setView({ name: 'list' });
  }, []);

  const logout = () => {
    localStorage.removeItem('flowforge_token');
    setAuthed(false);
  };

  if (!authed) {
    return (
      <div className="app-shell">
        <header className="top">
          <h1>Flow<span>Forge</span></h1>
        </header>
        <AuthScreen onAuthed={handleAuthed} />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="top">
        <h1>Flow<span>Forge</span></h1>
        <div className="row">
          {view.name !== 'list' && (
            <button className="secondary" onClick={() => setView({ name: 'list' })}>
              &larr; Workflows
            </button>
          )}
          <button className="secondary" onClick={logout}>
            Log out
          </button>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      {view.name === 'list' && (
        <WorkflowList
          onCreateNew={() => setView({ name: 'builder' })}
          onOpenRun={(runId) => setView({ name: 'run', runId })}
          onError={setError}
        />
      )}
      {view.name === 'builder' && (
        <WorkflowBuilder
          onCreated={(workflow) => setView({ name: 'list', justCreated: workflow.id })}
          onCancel={() => setView({ name: 'list' })}
          onError={setError}
        />
      )}
      {view.name === 'run' && <RunTrace runId={view.runId} onError={setError} />}
    </div>
  );
}
