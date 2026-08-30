const BASE = '/api';

function getToken() {
  return localStorage.getItem('flowforge_token');
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `request failed with status ${res.status}`);
  }
  return data;
}

export const api = {
  signup: (email, password) => request('/auth/signup', { method: 'POST', body: { email, password }, auth: false }),
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
  listWorkflows: () => request('/workflows'),
  createWorkflow: (name, definition) => request('/workflows', { method: 'POST', body: { name, definition } }),
  getWorkflow: (id) => request(`/workflows/${id}`),
  listRuns: (workflowId) => request(`/workflows/${workflowId}/runs`),
  triggerRun: (workflowId, payload = {}) =>
    request(`/workflows/${workflowId}/runs`, { method: 'POST', body: payload }),
  getRun: (runId) => request(`/runs/${runId}`),
  resumeRun: (runId) => request(`/runs/${runId}/resume`, { method: 'POST' }),
};

export { getToken };
