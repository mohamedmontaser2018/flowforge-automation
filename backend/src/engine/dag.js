/**
 * DAG validation and topological ordering for a workflow definition.
 *
 * A workflow definition looks like:
 *   { steps: [ { id, type, name, config, dependsOn: [ids] }, ... ] }
 *
 * We only need a *linear* topological order (Kahn's algorithm) -- steps that
 * could conceptually run in parallel are simply placed one after another in
 * an order that still respects "all dependencies before dependents". That is
 * sufficient to satisfy the correctness property this project cares about:
 * a step never starts before every one of its dependencies has completed.
 */

class DagValidationError extends Error {}

function validateAndSort(definition) {
  const steps = (definition && definition.steps) || [];
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new DagValidationError('workflow definition must have at least one step');
  }

  const ids = new Set();
  for (const step of steps) {
    if (!step.id || typeof step.id !== 'string') {
      throw new DagValidationError('every step needs a string id');
    }
    if (ids.has(step.id)) {
      throw new DagValidationError(`duplicate step id: ${step.id}`);
    }
    ids.add(step.id);
  }

  for (const step of steps) {
    for (const dep of step.dependsOn || []) {
      if (!ids.has(dep)) {
        throw new DagValidationError(`step "${step.id}" depends on unknown step "${dep}"`);
      }
      if (dep === step.id) {
        throw new DagValidationError(`step "${step.id}" cannot depend on itself`);
      }
    }
  }

  // Kahn's algorithm
  const inDegree = new Map();
  const dependents = new Map(); // stepId -> [stepIds that depend on it]
  for (const step of steps) {
    inDegree.set(step.id, (step.dependsOn || []).length);
    dependents.set(step.id, []);
  }
  for (const step of steps) {
    for (const dep of step.dependsOn || []) {
      dependents.get(dep).push(step.id);
    }
  }

  const byId = new Map(steps.map((s) => [s.id, s]));
  // Deterministic ordering: process ready steps in the order they appear in `steps`.
  const ready = steps.filter((s) => inDegree.get(s.id) === 0).map((s) => s.id);
  const order = [];
  const seen = new Set();

  while (ready.length > 0) {
    const id = ready.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const dependent of dependents.get(id)) {
      inDegree.set(dependent, inDegree.get(dependent) - 1);
      if (inDegree.get(dependent) === 0) {
        ready.push(dependent);
      }
    }
  }

  if (order.length !== steps.length) {
    throw new DagValidationError('workflow definition contains a cycle');
  }

  return order.map((id) => byId.get(id));
}

module.exports = { validateAndSort, DagValidationError };
