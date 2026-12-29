import { Peer } from "peerjs";
import { transfers } from "./transfer";
const DEFAULT_STUN = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
let relayConfig;
let relayPromise;
export function clearRelay() {
  relayConfig = null;
}
export async function enableRelay(access) {
  const code = (access || "").trim();
  const headers = code ? { Authorization: `Bearer ${code}` } : {};
  const res = await fetch("/.netlify/functions/relay", {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(code ? 10000 : 4000),
  });
  if (res.status === 403) {
    clearRelay();
    const err = Error("Access code required.");
    err.locked = true;
    throw err;
  }
  if (!res.ok) throw Error();
  const { iceServers } = await res.json();
  if (!iceServers?.some((s) => s.credential)) throw Error();
  relayConfig = {
    iceServers: [...DEFAULT_STUN, ...iceServers],
    expires: Date.now() + 14340000,
  };
  return "ok";
}
export async function checkRelay() {
  if (relayConfig?.expires > Date.now()) return "ok";
  if (location.protocol !== "https:") return "none";
  if (!relayPromise) {
    relayPromise = enableRelay("")
      .then(() => "ok")
      .catch((e) => (e?.locked ? "locked" : "none"))
      .finally(() => {
        relayPromise = null;
      });
  }
  return await relayPromise;
}
async function ensureRelay() {
  const status = await checkRelay();
  if (status === "locked") return "locked";
  return relayConfig?.expires > Date.now()
    ? relayConfig.iceServers
    : DEFAULT_STUN;
}

const number = () => crypto.getRandomValues(new Uint32Array(1))[0];
const failure =
  "Could not connect directly or through an available relay. Try another network.";
export function online({ view, progress, activity, notify }, name, nearby) {
  const prefix = nearby ? "linkdrop-lan-v1-" : "linkdrop-world-v1-";
  const peers = new Map();
  let node, connection, timer, host, remote, check, activeCode;
  let retryTimer, expires, gen = 0, nextId = 0;

  function emitProgress() {
    const list = [...peers.values()];
    if (!list.length) return progress({});
    const first = list[0].tasks || {};
    progress({
      out: first.out,
      in: first.in,
      queued: list.reduce((n, p) => n + (p.tasks?.queued || 0), 0),
      byPeer: list.map((p) => ({
        id: p.id,
        name: p.name,
        io: p.io,
        tasks: p.tasks || {},
      })),
    });
  }
  function buildMultiIo() {
    const list = [...peers.values()];
    if (!list.length) return null;
    return {
      add(files) {
        for (const p of peers.values()) p.io.add(files);
      },
      text(text) {
        for (const p of peers.values()) p.io.text(text);
      },
      accept(disk, resume) {
        list[0]?.io.accept(disk, resume);
      },
      stopIn() {
        list[0]?.io.stopIn();
      },
      cancel() {
        for (const p of peers.values()) p.io.cancel();
      },
      pause() {
        for (const p of peers.values()) p.io.pause();
      },
      dispose() {
        for (const p of peers.values()) p.io.dispose();
      },
    };
  }
  function syncView(extra = {}) {
    const list = [...peers.values()];
    const io = buildMultiIo();
    emitProgress();
    view({
      ...(io
        ? {
            io,
            peer: list.map((p) => p.name).join(", "),
            peers: list.map((p) => ({ id: p.id, name: p.name })),
          }
        : {}),
      ...extra,
    });
  }
  function clearPending(message) {
    gen++;
    clearTimeout(retryTimer);
    clearTimeout(timer);
    const old = node;
    node = null;
    connection = null;
    check = null;
    remote = null;
    old?.destroy();
    if (!peers.size) clearRelay();
    syncView();
    if (message) notify(message);
  }
  function dropPeer(id, message) {
    const entry = peers.get(id);
    if (!entry) return;
    clearTimeout(entry.laneTimer);
    for (const c of entry.extra) c.close();
    entry.io?.dispose();
    entry.node?.destroy();
    peers.delete(id);
    if (!peers.size) clearRelay();
    syncView();
    if (message) notify(message);
  }
  function stop(message, peerId) {
    if (peerId) return dropPeer(peerId, message);
    gen++;
    clearTimeout(retryTimer);
    clearTimeout(timer);
    clearRelay();
    const old = node;
    node = null;
    connection = null;
    check = null;
    remote = null;
    old?.destroy();
    for (const entry of peers.values()) {
      clearTimeout(entry.laneTimer);
      for (const c of entry.extra) c.close();
      entry.io?.dispose();
      entry.node?.destroy();
    }
    peers.clear();
    progress({});
    view({});
    if (message) notify(message);
  }
  function limit(ms, message) {
    clearTimeout(timer);
    timer = setTimeout(() => clearPending(message), ms);
  }
  function start() {
    clearTimeout(timer);
    const id = "p-" + ++nextId;
    const pNode = node;
    const pConn = connection;
    const pCheck = check;
    const pCode = activeCode;
    const pHost = host;
    const entry = {
      id,
      name: remote,
      node: pNode,
      conn: pConn,
      extra: [],
      tasks: {},
    };
    entry.io = transfers(
      pConn.dataChannel,
      (t) => {
        entry.tasks = t;
        emitProgress();
      },
      activity,
      notify,
      pConn.peerConnection?.sctp?.maxMessageSize,
    );
    peers.set(id, entry);
    node = null;
    connection = null;
    check = null;
    remote = null;
    pConn.on("close", () => {
      if (peers.has(id))
        dropPeer(
          id,
          peers.size > 1
            ? `${entry.name} disconnected.`
            : "Device disconnected.",
        );
    });
    pConn.on("error", () => {
      if (peers.has(id)) dropPeer(id, failure);
    });
    syncView();
    const laneCount = nearby ? 3 : 7;
    if (pNode && pCode && pCheck) {
      if (!pHost) {
        for (let lane = 1; lane <= laneCount; lane++) {
          const c = pNode.connect(prefix + pCode, {
            serialization: "raw",
            reliable: true,
            metadata: { lane, check: pCheck },
          });
          entry.extra.push(c);
          c.on("open", () => {
            if (peers.has(id) && c.dataChannel) entry.io.addLane(c.dataChannel);
          });
        }
      } else {
        pNode.on("connection", (c) => {
          if (
            peers.has(id) &&
            c.serialization === "raw" &&
            c.metadata?.lane > 0 &&
            c.metadata?.check === pCheck &&
            entry.extra.length < laneCount
          ) {
            entry.extra.push(c);
            c.on("open", () => {
              if (peers.has(id) && c.dataChannel)
                entry.io.addLane(c.dataChannel);
            });
          } else {
            c.close();
          }
        });
      }
      entry.laneTimer = setTimeout(() => {
        if (peers.has(id)) pNode.disconnect();
      }, nearby ? 5000 : 10000);
    } else {
      pNode?.disconnect();
    }
  }
  function attach(c) {
    if (connection || c.serialization !== "raw") {
      c.close();
      return;
    }
    connection = c;
    limit(35000, failure);
    c.on("close", () => {
      if (connection === c) clearPending("Device disconnected.");
    });
    c.on("error", () => {
      if (connection === c) clearPending(failure);
    });
    c.on("open", () => {
      if (c !== connection) return c.close();
      limit(90000, "Approval timed out. Pair again.");
      const channel = c.dataChannel;
      channel.onmessage = ({ data }) => {
        if (connection !== c) return;
        try {
          const m = JSON.parse(data);
          if (typeof m.name !== "string" || !/^\d{4}$/.test(m.check))
            throw Error();
          if (host && m.type === "hello" && !check) {
            remote = m.name.slice(0, 32);
            check = m.check;
            syncView({ modal: "request", name: remote, check });
          } else if (!host && m.type === "accepted" && m.check === check) {
            remote = m.name.slice(0, 32);
            start();
          } else throw Error();
        } catch {
          clearPending("Invalid pairing response.");
        }
      };
      if (!host) {
        check = String(1000 + (number() % 9000));
        channel.send(JSON.stringify({ type: "hello", name: name(), check }));
        syncView({ modal: "waiting", check });
      }
    });
  }
  async function open(target, previousCode, attempt = 0) {
    const myGen = ++gen;
    host = !target;
    check = null;
    const code = target || previousCode || String(100000 + (number() % 900000));
    activeCode = code;
    if (!attempt) expires = Date.now() + 300000;
    if (Date.now() >= expires)
      return clearPending("Invitation expired. Create a new code.");
    syncView({ modal: "connecting", retry: attempt > 0 });
    limit(20000, "Pairing service unavailable. Check your internet and retry.");
    const iceServers = nearby
      ? []
      : host
        ? await ensureRelay()
        : relayConfig?.expires > Date.now()
          ? relayConfig.iceServers
          : DEFAULT_STUN;
    if (myGen !== gen) return;
    if (iceServers === "locked") {
      clearTimeout(timer);
      syncView({ modal: "unlock", next: { pair: true } });
      return;
    }
    if (Date.now() >= expires)
      return clearPending("Invitation expired. Create a new code.");
    const p = (node = new Peer(
      host ? prefix + code : "linkdrop-guest-" + number() + "-" + number(),
      {
        secure: true,
        config: { iceServers },
      },
    ));
    function retry() {
      clearTimeout(timer);
      node = null;
      connection = null;
      p.destroy();
      syncView({ modal: "connecting", retry: true });
      retryTimer = setTimeout(
        () => open(target, code, attempt + 1),
        [800, 1700, 3000][attempt],
      );
    }
    p.on("disconnected", () => {
      if (node !== p || connection?.open) return;
      if (attempt < 3) retry();
      else clearPending("Pairing service disconnected. Create a new code.");
    });
    p.on("error", (e) => {
      if (node !== p) return;
      if (
        attempt < 3 &&
        !connection?.open &&
        ([
          "network",
          "socket-error",
          "socket-closed",
          "peer-unavailable",
        ].includes(e.type) ||
          (attempt && e.type === "unavailable-id"))
      )
        return retry();
      if (e.type === "peer-unavailable" && !host) {
        clearPending();
        syncView({
          modal: "join",
          preset: code,
          problem: `No active ${nearby ? "Nearby" : "Worldwide"} invitation found. Ask the sender to keep Pair device open in the same mode and send a fresh code.`,
        });
        return;
      }
      clearPending(
        e.type === "unavailable-id"
          ? "Code busy. Create another invitation."
          : e.type === "webrtc"
            ? failure
            : "Could not reach PeerJS. Check your internet and retry.",
      );
    });
    p.on("connection", (c) => {
      if (node === p && host && !connection) attach(c);
      else if (node === p) c.close();
    });
    p.on("open", () => {
      if (node !== p) return;
      if (host) {
        limit(expires - Date.now(), "Invitation expired. Pair again.");
        syncView({ modal: "invite", code });
      } else
        attach(
          p.connect(prefix + code, { serialization: "raw", reliable: true }),
        );
    });
  }
  function allow() {
    if (!host || !check || !connection?.open) return clearPending(failure);
    connection.dataChannel.send(
      JSON.stringify({ type: "accepted", name: name(), check }),
    );
    start();
  }
  return { open, allow, stop, cancelInvite: () => clearPending() };
}
