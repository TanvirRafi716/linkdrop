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
const send = (s, type, props = {}) => {
  if (s.readyState === 1) s.send(JSON.stringify({ type, ...props }));
};
function clearInvite(s) {
  clearTimeout(s.timer);
  invites.delete(s.code);
  s.code = null;
  s.token = null;
  if (s.pendingGuest) {
    const g = s.pendingGuest;
    s.pendingGuest = null;
    if (g.pendingHost === s) {
      g.pendingHost = null;
      send(g, "left", { peerId: s.id });
    }
  }
  if (s.pendingHost) {
    const h = s.pendingHost;
    s.pendingHost = null;
    if (h.pendingGuest === s) {
      h.pendingGuest = null;
      send(h, "left", { peerId: s.id });
    }
  }
}
function unlink(s, peerId) {
  const p = s.peers.get(peerId);
  if (!p) return;
  s.peers.delete(peerId);
  p.peers.delete(s.id);
  send(p, "left", { peerId: s.id });
}
function resetAll(s) {
  clearInvite(s);
  for (const peerId of [...s.peers.keys()]) unlink(s, peerId);
}
sockets.on("connection", (s, req) => {
  s.id = randomUUID();
  s.peers = new Map();
  send(s, "hosts", { hosts: hosts.slice(2), current: req.headers.host });
  let last = 0;
  s.on("close", () => resetAll(s));
  s.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m?.type) return;
    if (m.type === "cancelInvite") return clearInvite(s);
    if (m.type === "leave") {
      if (m.peerId) return unlink(s, m.peerId);
      return resetAll(s);
    }
    if (m.type === "invite") {
      clearInvite(s);
      do {
        s.code = String(randomInt(100000, 1000000));
      } while (invites.has(s.code));
      s.token = randomUUID();
      invites.set(s.code, s);
      s.timer = setTimeout(() => {
        clearInvite(s);
        send(s, "error", {
          message: "Code expired. Create another invitation.",
        });
      }, 300000);
      return send(s, "invite", { code: s.code, token: s.token });
    }
    if (m.type === "join") {
      const p = invites.get(m.code);
      if (
        !p ||
        p === s ||
        p.pendingGuest ||
        s.peers.has(p.id) ||
        Date.now() - last < 750 ||
        (m.token && p.token !== m.token)
      ) {
        last = Date.now();
        return send(s, "error", {
          message: "Check the code and the host address, then try again.",
        });
      }
      clearInvite(s);
      invites.delete(p.code);
      p.code = null;
      p.pendingGuest = s;
      s.pendingHost = p;
      return send(p, "request", {
        peerId: s.id,
        name: String(m.name).slice(0, 32),
      });
    }
    if (m.type === "allow" && s.pendingGuest) {
      const g = s.pendingGuest;
      clearTimeout(s.timer);
      s.pendingGuest = null;
      g.pendingHost = null;
      s.peers.set(g.id, g);
      g.peers.set(s.id, s);
      send(g, "ready", { peerId: s.id, name: String(m.name).slice(0, 32) });
      return send(s, "ready", { peerId: g.id, start: true });
    }
    if (m.type === "signal") {
      const target = m.peerId
        ? s.peers.get(m.peerId)
        : s.peers.size === 1
          ? [...s.peers.values()][0]
          : null;
      if (target)
        send(target, "signal", {
          peerId: s.id,
          description: m.description,
          candidate: m.candidate,
        });
    }
  });
});
server.listen(port, "0.0.0.0", () =>
  console.log(
    "LinkDrop:",
    hosts.map((h) => "http://" + h),
  ),
);
