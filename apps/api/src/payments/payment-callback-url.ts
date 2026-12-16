/** Provider-owned hosts are never valid application callback destinations. */
export function isProviderOwnedCallbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'momodeveloper.mtn.com' ||
    host === 'sandbox.momodeveloper.mtn.com' ||
    host === 'momoapi.mtn.com' ||
    host === 'proxy.momoapi.mtn.com' ||
    host === 'erinome.mtn.com' ||
    host.endsWith('.momodeveloper.mtn.com') ||
    host.endsWith('.momoapi.mtn.com') ||
    host === 'openapiuat.airtel.africa' ||
    host === 'openapi.airtel.africa' ||
    host.endsWith('.airtel.africa')
  );
}
