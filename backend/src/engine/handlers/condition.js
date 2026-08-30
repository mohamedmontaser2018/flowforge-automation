/**
 * Conditional/branch step: evaluates a comparison against a resolved value
 * (typically templated from a previous step's output) and reports which
 * branch matched. Downstream steps can opt into being skipped when a branch
 * doesn't match by declaring `runIf: { step: "<this step id>", equals: <value> }`
 * (or branch: "true"/"false") in their own config -- the executor checks
 * that before invoking a downstream step's handler.
 *
 * config: { value: <resolved input>, operator: 'equals'|'notEquals'|'contains'|'gt'|'lt', compareTo: <any> }
 */
function evaluate(operator, value, compareTo) {
  switch (operator) {
    case 'equals':
      return value === compareTo;
    case 'notEquals':
      return value !== compareTo;
    case 'contains':
      return typeof value === 'string' && value.includes(compareTo);
    case 'gt':
      return Number(value) > Number(compareTo);
    case 'lt':
      return Number(value) < Number(compareTo);
    default:
      throw new Error(`condition step: unknown operator "${operator}"`);
  }
}

async function conditionHandler(config /*, context */) {
  const { value, operator = 'equals', compareTo } = config || {};
  const matched = evaluate(operator, value, compareTo);
  return { matched, branch: matched ? 'true' : 'false', value };
}

module.exports = conditionHandler;
