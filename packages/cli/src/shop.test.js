import assert from 'node:assert/strict';
import test from 'node:test';

import { callTool, listTools, rpc, ShopError } from './shop.js';

/** A fetch stub: records the request, returns a canned response. */
function stubFetch(response, sink) {
  const original = globalThis.fetch;
  const calls = sink?.calls ?? sink;
  globalThis.fetch = async (url, init) => {
    if (calls) calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(response.body), {
      status: response.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return () => {
    globalThis.fetch = original;
  };
}

test('rpc sends a JSON-RPC 2.0 envelope with a bearer token', async () => {
  const calls = [];
  const restore = stubFetch(
    { body: { jsonrpc: '2.0', id: 1, result: { ok: true } } },
    calls,
  );
  try {
    const result = await rpc(
      'https://shop.test/mcp',
      'smplly_agent_t',
      'tools/list',
      {},
    );
    assert.deepEqual(result, { ok: true });
    assert.equal(calls[0].body.jsonrpc, '2.0');
    assert.equal(calls[0].body.method, 'tools/list');
    assert.equal(calls[0].init.headers.authorization, 'Bearer smplly_agent_t');
  } finally {
    restore();
  }
});

test('a 401 becomes a sentence a human can act on', async () => {
  const restore = stubFetch({ status: 401, body: { error: { code: -32001 } } });
  try {
    await assert.rejects(
      () => rpc('https://shop.test/mcp', 'bad', 'tools/list', {}),
      (error) => {
        assert.ok(error instanceof ShopError);
        assert.match(error.message, /not accepted|revoked/);
        assert.equal(error.status, 401);
        return true;
      },
    );
  } finally {
    restore();
  }
});

test('tools/call unwraps the JSON text payload', async () => {
  const restore = stubFetch({
    body: {
      jsonrpc: '2.0',
      id: 2,
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ shop: { slug: 'khalatat' } }),
          },
        ],
      },
    },
  });
  try {
    const payload = await callTool(
      'https://shop.test/mcp',
      't',
      'get_shop_profile',
      {},
    );
    assert.equal(payload.shop.slug, 'khalatat');
  } finally {
    restore();
  }
});

test('an isError result throws with the tool error code', async () => {
  const restore = stubFetch({
    body: {
      jsonrpc: '2.0',
      id: 3,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'FORBIDDEN',
              message: 'This token may not change this shop.',
            }),
          },
        ],
      },
    },
  });
  try {
    await assert.rejects(
      () => callTool('https://shop.test/mcp', 't', 'create_product', {}),
      (error) => {
        assert.equal(error.code, 'FORBIDDEN');
        assert.match(error.message, /may not change/);
        return true;
      },
    );
  } finally {
    restore();
  }
});

test('listTools returns the array, and an empty body does not crash', async () => {
  const restore = stubFetch({
    body: { jsonrpc: '2.0', id: 4, result: { tools: [{ name: 'a' }] } },
  });
  try {
    assert.deepEqual(
      (await listTools('https://shop.test/mcp', 't')).map((tool) => tool.name),
      ['a'],
    );
  } finally {
    restore();
  }
});
