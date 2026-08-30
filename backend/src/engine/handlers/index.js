const httpHandler = require('./http');
const conditionHandler = require('./condition');
const aiHandler = require('./ai');

/**
 * Default registry of step type -> async handler(config, context) => output.
 * Tests build their own registry (with fake/injected handlers) rather than
 * mutating this one, so production step types stay real everywhere except
 * the small set of end-to-end OpenAI tests.
 */
function defaultRegistry() {
  return {
    http: httpHandler,
    condition: conditionHandler,
    ai: aiHandler,
  };
}

module.exports = { defaultRegistry };
