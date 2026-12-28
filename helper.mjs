import http from "node:http";
import { networkInterfaces } from "node:os";
import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { WebSocketServer } from "ws";

const port = Number(process.env.PORT || 4173);
const ips = Object.entries(networkInterfaces())
  .flatMap(([name, addresses]) =>
    addresses
      .filter(
        (a) =>
          a.family === "IPv4" &&
          !a.internal &&
          /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
      )
      .map((a) => ({ name, ip: a.address })),
  )
  .sort(
    (a, b) =>
      Number(/virtual|vethernet/i.test(a.name)) -
      Number(/virtual|vethernet/i.test(b.name)),
  );
const hosts = ["localhost", "127.0.0.1", ...ips.map((x) => x.ip)].map(
  (ip) => `${ip}:${port}`,
);
const allowed = (req) => hosts.includes(req.headers.host);
const server = http.createServer(async (req, res) => {
  const path = req.url === "/" ? "/index.html" : req.url;
  if (!allowed(req) || !/^\/(index.html|assets\/[\w.-]+)$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(new URL("./dist" + path, import.meta.url));
    res
      .writeHead(200, {
        "Content-Type":
          {
            js: "text/javascript",
            css: "text/css",
            html: "text/html",
            woff2: "font/woff2",
          }[path.split(".").pop()] || "application/octet-stream",
        "X-Frame-Options": "DENY",
        "Cache-Control": "no-cache",
      })
      .end(data);
  } catch {
    res.writeHead(404).end();
  }
});
const sockets = new WebSocketServer({
  server,
  maxPayload: 32768,
  verifyClient: ({ origin, req }) =>
    allowed(req) && origin === `http://${req.headers.host}`,
});
const invites = new Map();
const send = (s, type, props = {}) =>
  s.send(JSON.stringify({ type, ...props }));
function reset(s) {
  clearTimeout(s.timer);
  invites.delete(s.code);
  s.code = null;
  const p = s.peer;
  s.peer = null;
  s.active = false;
  if (p) {
    p.peer = null;
    reset(p);
    send(p, "left");
  }
}
sockets.on("connection", (s, req) => {
  send(s, "hosts", { hosts: hosts.slice(2), current: req.headers.host });
  let last = 0;
  s.on("close", () => reset(s));
  s.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m?.type) return;
    if (m.type === "leave") return reset(s);
    if (m.type === "invite" && !s.peer) {
      reset(s);
      do {
        s.code = String(randomInt(100000, 1000000));
      } while (invites.has(s.code));
      s.token = randomUUID();
      invites.set(s.code, s);
      s.timer = setTimeout(() => {
        reset(s);
        send(s, "error", {
          message: "Code expired. Create another invitation.",
        });
      }, 300000);
      return send(s, "invite", { code: s.code, token: s.token });
    }
    if (m.type === "join" && !s.peer) {
      const p = invites.get(m.code);
      if (
        !p ||
        p === s ||
        p.peer ||
        Date.now() - last < 750 ||
        (m.token && p.token !== m.token)
      ) {
        last = Date.now();
        return send(s, "error", {
          message: "Check the code and the host address, then try again.",
        });
      }
      reset(s);
      s.peer = p;
      p.peer = s;
      invites.delete(p.code);
      p.owner = true;
      s.owner = false;
      return send(p, "request", { name: String(m.name).slice(0, 32) });
    }
    const p = s.peer;
    if (!p) return;
    if (m.type === "allow" && s.owner && !s.active) {
      clearTimeout(s.timer);
      s.active = p.active = true;
      send(p, "ready", { name: String(m.name).slice(0, 32) });
      return send(s, "ready", { start: true });
    }
    if (s.active && m.type === "signal")
      send(p, "signal", { description: m.description, candidate: m.candidate });
  });
});
server.listen(port, "0.0.0.0", () =>
  console.log(
    "LinkDrop:",
    hosts.map((h) => "http://" + h),
  ),
);
