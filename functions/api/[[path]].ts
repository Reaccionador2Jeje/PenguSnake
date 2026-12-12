const API_ORIGIN = "https://pengusnake-api.cristopheriguaran-7.workers.dev";

export async function onRequest(context: { request: Request }): Promise<Response> {
  const incoming = new URL(context.request.url);
  const target = new URL(incoming.pathname + incoming.search, API_ORIGIN);
  const headers = new Headers(context.request.headers);
  headers.delete("host");

  const upstreamRequest = new Request(target.toString(), {
    method: context.request.method,
    headers,
    body: ["GET", "HEAD"].includes(context.request.method) ? undefined : context.request.body,
    redirect: "manual",
  });

  const upstream = await fetch(upstreamRequest);
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("access-control-allow-origin");
  responseHeaders.delete("access-control-allow-credentials");

  // Preserve each Set-Cookie header separately. OAuth callback responses can
  // clear the state cookie and create the session cookie in the same response.
  const cookieHeaders = (upstream.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()
    ?? (upstream.headers.get("set-cookie") ? [upstream.headers.get("set-cookie")!] : []);
  responseHeaders.delete("set-cookie");
  for (const cookie of cookieHeaders) responseHeaders.append("Set-Cookie", cookie);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
