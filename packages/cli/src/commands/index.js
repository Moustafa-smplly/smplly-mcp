import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { readConfig, resolveAuth, writeConfig } from '../config.js';
import { out, table } from '../output.js';
import { callTool, listTools, ShopError } from '../shop.js';

const SCOPE_HINT =
  'catalog:read list products · catalog:write create/update products and upload images · ' +
  'orders:read list orders · settings:write change storefront settings';

function auth() {
  const resolved = resolveAuth();
  if (!resolved.token) {
    throw new ShopError(
      'No token. Run `smplly login --token <token>` (mint one in More → Agent access).',
      { code: 'NO_TOKEN' },
    );
  }
  return resolved;
}

export async function login(flags) {
  let token = flags.token;
  if (token === '-') {
    token = await new Promise((resolve) => {
      let buffer = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buffer += chunk;
      });
      process.stdin.on('end', () => resolve(buffer.trim()));
    });
  }

  if (!token) {
    throw new ShopError(
      'Pass --token <token> or --token - to read it from stdin.',
      {
        code: 'NO_TOKEN',
      },
    );
  }
  if (!token.startsWith('smplly_agent_')) {
    throw new ShopError(
      'That does not look like a shop token: they start with `smplly_agent_`.',
      { code: 'BAD_TOKEN' },
    );
  }

  const endpoint = flags.endpoint || resolveAuth().endpoint;
  // Verify before storing: a typo'd token should fail here, not on the first real command.
  const tools = await listTools(endpoint, token);

  const previous = readConfig() ?? {};
  const path = writeConfig({
    ...previous,
    token,
    endpoint,
    savedAt: new Date().toISOString(),
  });

  out.line(`Saved ${tools.length} tools for ${endpoint}`);
  out.note(`token stored in ${path} (0600)`);
  out.line('');
  out.line('Next: `smplly doctor` to see the shop, scopes and storefront URL.');
}

export async function doctor(flags) {
  const { token, endpoint } = auth();
  const profile = await callTool(endpoint, token, 'get_shop_profile', {});
  const tools = await listTools(endpoint, token);

  const scopes = profile?.token?.scopes ?? [];
  const shop = profile?.shop ?? {};

  if (flags.json) {
    out.json({
      endpoint,
      tools: tools.map((tool) => tool.name),
      scopes,
      profile,
    });
    return;
  }

  out.line(`Shop      ${shop.name ?? '(unnamed)'}  (${shop.slug ?? '?'})`);
  out.line(`Currency  ${shop.currency ?? '?'}`);
  out.line(`Plan      ${profile?.plan?.subscription_status ?? 'unknown'}`);
  out.line(
    `Products  ${profile?.counts?.products ?? 0}   Orders ${profile?.counts?.orders ?? 0}`,
  );
  out.line(
    `Scopes    ${scopes.length ? scopes.join(', ') : '(none — this token can only read the profile)'}`,
  );
  out.line(`Expires   ${profile?.token?.expiresAt ?? 'never'}`);
  out.line(`Endpoint  ${endpoint}`);
  out.line(`Tools     ${tools.length}`);
  out.line('');
  out.line(`Storefront https://${shop.slug ?? 'your-shop'}.smplly.shop`);
  if (scopes.length === 0) out.note(`Capabilities: ${SCOPE_HINT}`);
}

export async function shop(flags) {
  const { token, endpoint } = auth();
  const profile = await callTool(endpoint, token, 'get_shop_profile', {});
  if (flags.json) return out.json(profile);
  out.line(JSON.stringify(profile, null, 2));
}

export async function products(flags, args) {
  const { token, endpoint } = auth();
  const sub = args[0] ?? 'list';

  if (sub === 'list') {
    const limit = Number(flags.limit ?? 20);
    const page = await callTool(endpoint, token, 'list_products', {
      limit,
      ...(flags.cursor ? { cursor: flags.cursor } : {}),
    });
    if (flags.json) return out.json(page);
    out.line(
      table(page?.products ?? [], [
        { header: 'ID', value: (row) => row.productId },
        { header: 'NAME', value: (row) => row.nameEn },
        { header: 'PRICE', value: (row) => row.basePrice },
        { header: 'STATUS', value: (row) => row.status },
        { header: 'VERSION', value: (row) => row.version },
      ]),
    );
    if (page?.nextCursor) out.note(`next page: --cursor ${page.nextCursor}`);
    return;
  }

  if (sub === 'get') {
    const product = await callTool(endpoint, token, 'get_product', {
      productId: args[1],
    });
    if (flags.json) return out.json(product);
    out.line(JSON.stringify(product, null, 2));
    return;
  }

  if (sub === 'create') {
    const payload = {
      nameEn: flags.name,
      basePrice: flags.price !== undefined ? Number(flags.price) : undefined,
      nameAr: flags.nameAr,
      descEn: flags.description,
      descAr: flags.descriptionAr,
      productType: flags.type,
      vendor: flags.vendor,
      catEn: flags.category,
      images: flags.image ? [].concat(flags.image) : undefined,
      status: flags.draft ? 'draft' : flags.active ? 'active' : undefined,
      apply: Boolean(flags.apply),
    };
    if (!payload.nameEn)
      throw new ShopError('--name is required.', { code: 'USAGE' });
    if (payload.basePrice === undefined)
      throw new ShopError('--price is required.', { code: 'USAGE' });

    const result = await callTool(
      endpoint,
      token,
      'create_product',
      Object.fromEntries(
        Object.entries(payload).filter(([, value]) => value !== undefined),
      ),
    );
    if (flags.json) return out.json(result);
    if (result?.dryRun) {
      out.line(
        `Dry run — nothing written. productId would be ${result.productId}`,
      );
      out.note('Re-run with --apply to create it.');
      return;
    }
    out.line(
      `Created ${result.productId} (${result.status}, version ${result.version})`,
    );
    return;
  }

  if (sub === 'import') {
    const file = args[1] ?? flags.file;
    if (!file)
      throw new ShopError(
        'Usage: smplly products import <file.csv> [--apply]',
        { code: 'USAGE' },
      );

    // The file goes to the server as text: parsing, limits and the identity ladder live in one
    // implementation there (`lib/products-csv.ts`), so the CLI cannot drift from the app.
    const csv = readFileSync(file, 'utf8');
    const result = await callTool(endpoint, token, 'import_products_csv', {
      csv,
      apply: Boolean(flags.apply),
    });

    if (flags.json) return out.json(result);

    const summary = result?.summary ?? {};
    out.line(
      `${summary.rows ?? 0} rows · ${summary.products ?? 0} products · ` +
        `${summary.create ?? 0} create · ${summary.update ?? 0} update · ` +
        `${summary.skipped ?? 0} skipped`,
    );
    if (summary.variantsIgnored) {
      out.note(
        `${summary.variantsIgnored} rows carried variant/stock columns; this import writes product fields only.`,
      );
    }

    out.line(
      table(result?.report ?? [], [
        { header: 'ACTION', value: (row) => row.action },
        { header: 'PRODUCT', value: (row) => row.productId ?? row.key },
        { header: 'KEY', value: (row) => row.key },
      ]),
    );

    for (const issue of result?.issues ?? []) {
      out.note(`row ${issue.rowNum}: ${issue.error}`);
    }

    if (result?.dryRun)
      out.note('Dry run — nothing written. Re-run with --apply.');
    else
      for (const batch of result?.batches ?? []) {
        out.line(
          `batch ${batch.from}-${batch.to}: ${batch.status}${batch.error ? ` — ${batch.error}` : ''}`,
        );
      }
    return;
  }

  if (sub === 'update') {
    const productId = args[1];
    if (!productId)
      throw new ShopError(
        'Usage: smplly products update <id> --file patch.json',
        { code: 'USAGE' },
      );
    if (!flags.file)
      throw new ShopError('--file patch.json is required.', { code: 'USAGE' });

    const patch = JSON.parse(readFileSync(flags.file, 'utf8'));
    const result = await callTool(endpoint, token, 'update_product', {
      productId,
      patch,
      ...(flags.version ? { expectedVersion: Number(flags.version) } : {}),
      apply: Boolean(flags.apply),
    });
    if (flags.json) return out.json(result);
    if (result?.dryRun) {
      out.line(
        `Dry run — would change: ${(result.changed ?? []).join(', ') || 'nothing'}`,
      );
      out.note('Re-run with --apply to write it.');
      return;
    }
    out.line(
      `Updated ${result.productId}: ${(result.changed ?? []).join(', ') || 'no change'}`,
    );
    return;
  }

  throw new ShopError(
    `Unknown: products ${sub}. Try list, get, create, update, import.`,
    { code: 'USAGE' },
  );
}

export async function orders(flags, args) {
  const { token, endpoint } = auth();
  const sub = args[0] ?? 'list';

  if (sub === 'list') {
    const page = await callTool(endpoint, token, 'list_orders', {
      limit: Number(flags.limit ?? 20),
    });
    let rows = page?.orders ?? [];
    if (flags.since) {
      const since = Date.parse(flags.since);
      if (Number.isNaN(since))
        throw new ShopError('--since needs an ISO date.', { code: 'USAGE' });
      rows = rows.filter((row) => Date.parse(row.createdAt) >= since);
    }
    if (flags.json) return out.json({ ...page, orders: rows });
    out.line(
      table(rows, [
        { header: 'NUMBER', value: (row) => row.orderNumber },
        { header: 'STATUS', value: (row) => row.status },
        { header: 'TOTAL', value: (row) => row.total },
        { header: 'CUSTOMER', value: (row) => row.customerName },
        { header: 'CREATED', value: (row) => row.createdAt?.slice(0, 10) },
      ]),
    );
    return;
  }

  if (sub === 'get') {
    const order = await callTool(endpoint, token, 'get_order', {
      orderId: args[1],
    });
    return flags.json
      ? out.json(order)
      : out.line(JSON.stringify(order, null, 2));
  }

  throw new ShopError(`Unknown: orders ${sub}. Try list, get.`, {
    code: 'USAGE',
  });
}

export async function settings(flags, args) {
  const { token, endpoint } = auth();
  const sub = args[0] ?? 'update';
  if (sub !== 'update')
    throw new ShopError(
      'Usage: smplly settings update --file settings.json [--apply]',
      { code: 'USAGE' },
    );
  if (!flags.file)
    throw new ShopError('--file settings.json is required.', { code: 'USAGE' });

  const patch = JSON.parse(readFileSync(flags.file, 'utf8'));
  const result = await callTool(endpoint, token, 'update_store_settings', {
    patch,
    apply: Boolean(flags.apply),
  });
  if (flags.json) return out.json(result);
  if (result?.dryRun) {
    out.line(
      `Dry run — would change: ${(result.changed ?? []).join(', ') || 'nothing'}`,
    );
    out.note('Re-run with --apply to write it.');
    return;
  }
  out.line(`Applied: ${(result.changed ?? []).join(', ') || 'no change'}`);
}

export async function media(flags, args) {
  const { token, endpoint } = auth();
  const sub = args[0];
  if (sub !== 'upload')
    throw new ShopError(
      'Usage: smplly media upload <file> [--folder products|brand]',
      { code: 'USAGE' },
    );

  const file = args[1];
  if (!file) throw new ShopError('Which file?', { code: 'USAGE' });

  const ticket = await callTool(endpoint, token, 'create_media_upload', {
    folder: flags.folder ?? 'products',
    filename: basename(file),
  });

  const bytes = readFileSync(file);
  const type = file.toLowerCase().endsWith('.png')
    ? 'image/png'
    : file.toLowerCase().endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';

  const response = await fetch(ticket.uploadUrl, {
    method: 'PUT',
    headers: {
      'content-type': type,
      'x-file-name': basename(file),
      'user-agent': 'smplly-cli/0.1',
    },
    body: bytes,
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ShopError(body.message || `Upload failed (${response.status}).`, {
      code: body.error ?? `HTTP_${response.status}`,
      status: response.status,
    });
  }

  if (flags.json) return out.json(body);
  out.line(`url        ${body.url}`);
  if (body.thumbUrl) out.line(`thumbnail  ${body.thumbUrl}`);
  out.line(
    `stored     ${body.bytes} bytes${body.uploadedBytes ? ` (from ${body.uploadedBytes})` : ''}`,
  );
  if (!body.optimised)
    out.note(
      `Note: not re-encoded — ${body.optimiseReason ?? 'optimiser unavailable'}`,
    );
  out.line('');
  out.line(
    `Use it: smplly products update <id> --file patch.json --apply   # { "images": ["${body.url}"] }`,
  );
}

export async function mcp(flags) {
  const { endpoint } = auth();
  const config = {
    mcpServers: {
      smplly: {
        // MCP over HTTP: any client that speaks streamable HTTP can point at the endpoint directly.
        url: endpoint,
        // The placeholder must stay literal: the MCP client expands it from its own environment, so
        // the token never lands in the file this prints.
        // biome-ignore lint/suspicious/noTemplateCurlyInString: literal on purpose, not interpolation
        headers: { Authorization: 'Bearer ${SMPLLY_TOKEN}' },
      },
    },
  };
  if (flags.json) return out.json(config);
  out.line(JSON.stringify(config, null, 2));
  out.line('');
  out.note(
    'Claude Desktop and Cursor read this under `mcpServers`. The CLI never prints the token — copy it from where you minted it, or export SMPLLY_TOKEN for CI.',
  );
}
