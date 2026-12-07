// Smoke test da function do Netlify rodando localmente (sem deploy).
// Sobe o handler com NETLIFY simulado e bate nas rotas como o Netlify bateria.
process.env.APP_PLATFORM = 'netlify';

const BASE = '/.netlify/functions/api';

async function main() {
  const { handler } = await import('../netlify/functions/api');

  const call = async (
    route: string,
    opts: { method?: string; headers?: Record<string, string>; body?: string } = {}
  ) => {
    const event = {
      path: BASE + route,
      httpMethod: opts.method || 'GET',
      headers: opts.headers || {},
      queryStringParameters: null,
      body: opts.body || null,
      isBase64Encoded: false,
    };
    const res: any = await handler(event, {});
    return { status: res.statusCode, body: String(res.body || '').slice(0, 220) };
  };

  const results: Array<[string, number, string]> = [];

  const health = await call('/health');
  results.push(['GET /health', health.status, health.body]);

  const meNoAuth = await call('/auth/me');
  results.push(['GET /auth/me (sem token)', meNoAuth.status, meNoAuth.body]);

  const meAuth = await call('/auth/me', {
    headers: { Authorization: 'Bearer f3c8913a-68e5-40be-bfd9-f4d5da9c482f' },
  });
  results.push(['GET /auth/me (token local)', meAuth.status, meAuth.body]);

  const status = await call('/financial/supabase/status', {
    headers: { Authorization: 'Bearer f3c8913a-68e5-40be-bfd9-f4d5da9c482f' },
  });
  results.push(['GET /financial/supabase/status', status.status, status.body]);

  let failed = false;
  for (const [name, status_, body] of results) {
    const ok =
      name.includes('sem token') ? status_ === 401 : status_ === 200;
    if (!ok) failed = true;
    console.log(`${ok ? 'OK ' : 'FALHA'} ${name} -> ${status_} :: ${body}`);
  }
  console.log(failed ? 'SMOKE: FALHOU' : 'SMOKE: PASSOU');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('SMOKE: ERRO', err);
  process.exit(1);
});
