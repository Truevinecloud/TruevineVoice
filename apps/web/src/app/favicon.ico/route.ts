export function GET(): Response {
  return new Response(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#0f6757"/><path d="M4 4h8v2H6v2h5v2H6v2h6v2H4z" fill="#fff"/></svg>',
    { headers: { 'content-type': 'image/svg+xml' } },
  );
}
