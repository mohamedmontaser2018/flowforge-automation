const { validateAndSort, DagValidationError } = require('../src/engine/dag');

describe('DAG validation and topological sort', () => {
  test('sorts a simple linear chain', () => {
    const def = {
      steps: [
        { id: 'c', type: 'x', dependsOn: ['b'] },
        { id: 'a', type: 'x', dependsOn: [] },
        { id: 'b', type: 'x', dependsOn: ['a'] },
      ],
    };
    const order = validateAndSort(def).map((s) => s.id);
    expect(order).toEqual(['a', 'b', 'c']);
  });

  test('diamond DAG: A -> B, A -> C, B+C -> D places D last and A first', () => {
    const def = {
      steps: [
        { id: 'D', type: 'x', dependsOn: ['B', 'C'] },
        { id: 'A', type: 'x', dependsOn: [] },
        { id: 'B', type: 'x', dependsOn: ['A'] },
        { id: 'C', type: 'x', dependsOn: ['A'] },
      ],
    };
    const order = validateAndSort(def).map((s) => s.id);
    expect(order[0]).toBe('A');
    expect(order[order.length - 1]).toBe('D');
    expect(order.indexOf('B')).toBeGreaterThan(order.indexOf('A'));
    expect(order.indexOf('C')).toBeGreaterThan(order.indexOf('A'));
    expect(order.indexOf('D')).toBeGreaterThan(order.indexOf('B'));
    expect(order.indexOf('D')).toBeGreaterThan(order.indexOf('C'));
  });

  test('rejects a cycle', () => {
    const def = {
      steps: [
        { id: 'a', type: 'x', dependsOn: ['b'] },
        { id: 'b', type: 'x', dependsOn: ['a'] },
      ],
    };
    expect(() => validateAndSort(def)).toThrow(DagValidationError);
  });

  test('rejects a dependency on an unknown step', () => {
    const def = { steps: [{ id: 'a', type: 'x', dependsOn: ['ghost'] }] };
    expect(() => validateAndSort(def)).toThrow(DagValidationError);
  });

  test('rejects duplicate step ids', () => {
    const def = {
      steps: [
        { id: 'a', type: 'x', dependsOn: [] },
        { id: 'a', type: 'x', dependsOn: [] },
      ],
    };
    expect(() => validateAndSort(def)).toThrow(DagValidationError);
  });

  test('rejects an empty step list', () => {
    expect(() => validateAndSort({ steps: [] })).toThrow(DagValidationError);
  });
});
