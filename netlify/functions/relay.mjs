import { timingSafeEqual } from "node:crypto";

export default async function relay(request) {
  const {
    TURN_KEY_ID: id,
    TURN_KEY_API_TOKEN: token,
    RELAY_ACCESS: access,
  } = process.env;
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!id || !token) return new Response(null, { status: 503 });
  const reqOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (
    (origin && origin !== reqOrigin) ||
    (fetchSite && fetchSite !== "same-origin")
  ) {
    return new Response(null, { status: 403 });
  }
  if (access) {
    if (access.length < 6) return new Response(null, { status: 503 });
    const actual = Buffer.from(request.headers.get("authorization") || "");
    const expected = Buffer.from(`Bearer ${access}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return new Response(null, { status: 403 });
  }
  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: 14400 }),
        signal: AbortSignal.timeout(7000),
      },
    );
    if (res.ok) {
      const { iceServers } = await res.json();
      if (Array.isArray(iceServers)) {
        const tuned = iceServers.map((s) => {
          if (!s.credential || !Array.isArray(s.urls)) return s;
          const preferred = s.urls.filter(
            (u) => u.includes("transport=udp") || u.startsWith("turns:"),
          );
          return preferred.length ? { ...s, urls: preferred } : s;
        });
        return Response.json(
          { iceServers: tuned },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
    }
  } catch {}
  return new Response(null, { status: 502 });
}
