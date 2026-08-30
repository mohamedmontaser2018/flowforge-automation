/**
 * Tiny template resolver so step config can reference earlier steps' output,
 * e.g. { "text": "{{steps.fetch.output.body.message}}" }.
 *
 * Only whole-string placeholders ("{{...}}" with nothing else around it)
 * resolve to the raw value (object/number/etc preserved); a placeholder
 * embedded in a larger string is stringified and interpolated.
 */

function getPath(obj, dottedPath) {
  return dottedPath.split('.').reduce((acc, key) => {
    if (acc === undefined || acc === null) return undefined;
    return acc[key];
  }, obj);
}

const WHOLE_PLACEHOLDER = /^\{\{\s*([\w.]+)\s*\}\}$/;
const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;

function resolveValue(value, context) {
  if (typeof value === 'string') {
    const wholeMatch = value.match(WHOLE_PLACEHOLDER);
    if (wholeMatch) {
      return getPath(context, wholeMatch[1]);
    }
    if (PLACEHOLDER.test(value)) {
      PLACEHOLDER.lastIndex = 0;
      return value.replace(PLACEHOLDER, (_, path) => {
        const resolved = getPath(context, path);
        return resolved === undefined ? '' : String(resolved);
      });
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => resolveValue(v, context));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = resolveValue(v, context);
    }
    return out;
  }
  return value;
}

module.exports = { resolveValue, getPath };
