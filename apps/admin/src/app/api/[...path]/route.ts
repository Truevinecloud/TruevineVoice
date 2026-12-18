import * as nextEnv from '@next/env';
import { NextResponse, type NextRequest } from 'next/server';
import { resolve } from 'node:path';

type RouteContext = { params: Promise<{ path: string[] }> };

// Next's Turbopack route worker does not inherit values loaded while evaluating
// next.config.ts. Load the repository environment in the server-only proxy as
// well so a workspace-local `npm run dev` has the same behaviour as a root
// `npm run dev`.
nextEnv.loadEnvConfig(resolve(process.cwd(), '../..'));

const ALLOWED = [
  /^auth\/(sign-in|sign-out)$/,
  /^me$/,
  /^platform\/operations\/(me|organizations|campaigns|health|metrics)$/,
  /^platform\/operations\/organizations\/onboard$/,
  /^platform\/operations\/organizations\/[0-9a-f-]+$/i,
  /^platform\/operations\/organizations\/[0-9a-f-]+\/(suspend|reactivate|archive|restore)$/i,
  /^platform\/operations\/invitations$/,
  /^platform\/operations\/invitations\/[0-9a-f-]+\/[0-9a-f-]+\/(revoke|resend)$/i,
  /^platform\/operations\/owner-candidates$/,
  /^platform\/operations\/pilot-metrics\/report$/,
  /^platform\/operations\/organizations\/[0-9a-f-]+\/campaigns\/[0-9a-f-]+\/emergency-stop$/i,
  /^platform\/operations\/organizations\/[0-9a-f-]+\/(suspend|reactivate)$/i,
  /^platform\/support\/(me|overview|organizations|users)$/,
  /^platform\/support\/organizations\/[0-9a-f-]+(\/diagnostics|\/audit)?$/i,
  /^platform\/support\/users\/[0-9a-f-]+(\/audit)?$/i,
  /^platform\/technical\/(me|overview|providers|queues|logs|audit)$/,
  /^platform\/audit\/(me|overview|organizations|audit)$/,
  /^platform\/admin\/(me|roles|users)$/,
  /^platform\/admin\/roles\/[0-9a-f-]+\/revoke$/i,
  /^platform\/admin\/users\/[0-9a-f-]+\/(suspend|reactivate)$/i,
  /^platform\/admin\/users\/[0-9a-f-]+$/i,
  /^platform\/admin\/users\/[0-9a-f-]+\/sessions\/revoke$/i,
  /^platform\/admin\/customer-users$/,
  /^platform\/admin\/customer-organizations$/,
  /^platform\/admin\/customer-users\/invite$/,
  /^platform\/admin\/customer-users\/[0-9a-f-]+$/i,
  /^platform\/admin\/customer-users\/[0-9a-f-]+\/(suspend|reactivate|password-reset|resend-verification)$/i,
  /^platform\/admin\/customer-users\/[0-9a-f-]+\/sessions\/revoke$/i,
  /^platform\/admin\/customer-users\/[0-9a-f-]+\/memberships\/[0-9a-f-]+\/(role|remove)$/i,
  /^platform\/admin\/role-catalog$/,
  /^platform\/admin\/invitations$/,
  /^platform\/admin\/invitations\/[0-9a-f-]+\/(revoke|resend)$/i,
  /^platform\/billing\/(me|overview|organizations|payments|reconciliation|audit)$/,
  /^platform\/billing\/voice-usage$/,
  /^platform\/billing\/organizations\/[0-9a-f-]+$/i,
  /^platform\/billing\/organizations\/[0-9a-f-]+\/wallet\/transactions$/i,
  /^platform\/billing\/organizations\/[0-9a-f-]+\/wallet\/adjustments$/i,
  /^platform\/billing\/organizations\/[0-9a-f-]+\/tariffs(?:\/[0-9a-f-]+(?:\/status)?)?$/i,
  /^platform\/payments\/(me|providers)$/,
  /^platform\/payments\/providers\/(MTN_MOMO|AIRTEL_MONEY)\/environments\/(SANDBOX|PRODUCTION)(\/(activation|test-connection))?$/i,
  /^platform\/voice-providers$/,
  /^platform\/voice-providers\/(SANDBOX|PRODUCTION)(\/(connection|activation|rotation|reencryption|history|readiness))?$/,
  /^platform\/email-providers$/,
  /^platform\/email-providers\/(readiness|templates|delivery-logs|registration-settings)$/,
  /^platform\/email-providers\/templates\/[a-z0-9-]+\/enabled$/,
  /^platform\/email-providers\/[0-9a-f-]+\/history$/i,
  /^platform\/email-providers\/[0-9a-f-]+(\/(credentials|enabled|activation|test-connection|test-email))?$/i,
  // Organization-scoped voice tariff management (the Admin console's per-org
  // tariffs screen). These routes enforce their own OrganizationGuard +
  // billing:* permissions server-side; the proxy only forwards them.
  /^admin\/organizations\/[0-9a-f-]+\/tariffs(?:\/[0-9a-f-]+(?:\/status)?)?$/i,
];

function noStoreJson(body: unknown, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

async function forward(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const targetPath = path.join('/');
  if (!ALLOWED.some((pattern) => pattern.test(targetPath))) {
    return noStoreJson({ error: 'not_found' }, 404);
  }
  const base = process.env['TRUEVINE_API_URL'];
  if (!base) return noStoreJson({ error: 'api_unavailable' }, 503);

  const incoming = new URL(request.url);
  const target = new URL(`/${targetPath}`, base);
  target.search = incoming.search;
  const headers = new Headers();
  for (const name of [
    'content-type',
    'cookie',
    'x-truevine-csrf',
    'idempotency-key',
    'user-agent',
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = await fetch(target, {
    method: request.method,
    headers,
    // Forward the body for every method that may carry one. PUT is used by the
    // payment-provider configuration routes; restricting this to POST silently
    // sent an empty body and produced a validation error that looked like a
    // client bug.
    ...(request.method === 'GET' || request.method === 'HEAD'
      ? {}
      : { body: await request.arrayBuffer() }),
    cache: 'no-store',
    redirect: 'manual',
  }).catch(() => undefined);
  if (!upstream) return noStoreJson({ error: 'api_unavailable' }, 503);

  const responseHeaders = new Headers();
  for (const name of ['content-type', 'cache-control']) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  // The outbound fetch uses cache: 'no-store', but that does not set a response
  // header. Force it here so authenticated Admin API responses cannot be stored
  // by a public cache even if an upstream sends a cacheable directive.
  responseHeaders.set('cache-control', 'no-store');
  for (const cookie of upstream.headers.getSetCookie())
    responseHeaders.append('set-cookie', cookie);
  return new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
