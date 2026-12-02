/**
 * JSON-RPC to the shop, and nothing else.
 *
 * The CLI deliberately has no second protocol: it speaks exactly what an MCP client speaks, so a bug
 * reproduced here is reproduced in Claude Desktop, and a tool added on the server needs no release.
 * That also means every limit, permission and audit row applies identically — the CLI cannot write
 * anything an agent could not.
 */

let nextId = 1;

export class ShopError extends Error {
  constructor(message, { code = 'ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'ShopError';
    this.code = code;
    this.status = status;
  }
}

export async function rpc(endpoint, token, method, params) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'user-agent': 'smplly-cli/0.1',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: nextId++,
      method,
      params: params ?? {},
    }),
  });

  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message =
      body?.error?.message ||
      body?.message ||
      (response.status === 401
        ? 'That token was not accepted. Run `smplly login` again or check it was revoked.'
        : `The shop answered ${response.status}.`);
    throw new ShopError(message, {
      code: body?.error?.code
        ? String(body.error.code)
        : `HTTP_${response.status}`,
      status: response.status,
    });
  }

  if (body?.error) {
    throw new ShopError(body.error.message || 'The tool call failed.', {
      code: String(body.error.code ?? 'ERROR'),
    });
  }

  return body?.result;
}

/** `tools/call`, unwrapped: the MCP envelope carries the payload as JSON text inside content[0]. */
export async function callTool(endpoint, token, name, args) {
  const result = await rpc(endpoint, token, 'tools/call', {
    name,
    arguments: args ?? {},
  });

  const text = result?.content?.[0]?.text;
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text ?? null;
  }

  if (result?.isError) {
    const message =
      (payload && typeof payload === 'object' && payload.message) ||
      (typeof payload === 'string' ? payload : 'The tool call was refused.');
    throw new ShopError(message, {
      code: String(payload?.error ?? 'TOOL_ERROR'),
    });
  }

  return payload;
}

export async function listTools(endpoint, token) {
  const result = await rpc(endpoint, token, 'tools/list', {});
  return result?.tools ?? [];
}
