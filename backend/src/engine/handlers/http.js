/**
 * HTTP-request step: calls a URL and captures the response.
 * config: { url, method, headers, body }
 */
async function httpHandler(config /*, context */) {
  const { url, method = 'GET', headers = {}, body } = config || {};
  if (!url) throw new Error('http step requires a "url" in config');

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    throw new Error(`http step received status ${res.status} from ${url}`);
  }

  return { status: res.status, body: parsed };
}

module.exports = httpHandler;
