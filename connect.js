import { transfers } from "./transfer";
import { online } from "./online";
export const local = location.protocol === "http:" && location.port === "4173";
export const hosted = location.protocol === "https:";
export const initialMode =
  location.hash.startsWith("#world/") ||
  (!local && !location.hash.startsWith("#nearby/"))
    ? "world"
    : "nearby";
export function connect({ view, activity, notify, progress, network }) {
  let mode = initialMode;
  const ws = local ? new WebSocket(`ws://${location.host}`) : null;
  const peers = new Map();
  let pendingName = "",
    invite = location.hash.slice(1).split("/");
  if (location.hash)
    history.replaceState(null, "", location.href.split("#")[0]);
  const name = () =>
    localStorage.device ||
    (/Android|iPhone|iPad/.test(navigator.userAgent)
      ? "My phone"
      : "My computer");
  const direct = () => local && mode === "nearby";
  const remote = {
    world: online({ view, notify, progress, activity }, name, false),
    nearby: online({ view, notify, progress, activity }, name, true),
  };

  function connectedList() {
    return [...peers.values()].filter((p) => p.io);
  }
  function emitProgress() {
    const list = connectedList();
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
    const list = connectedList();
    if (!list.length) return null;
    return {
      add(files) {
        for (const p of connectedList()) p.io.add(files);
      },
      text(text) {
        for (const p of connectedList()) p.io.text(text);
      },
      accept(disk, resume) {
        list[0]?.io.accept(disk, resume);
      },
      stopIn() {
        list[0]?.io.stopIn();
      },
      cancel() {
        for (const p of connectedList()) p.io.cancel();
      },
      pause() {
        for (const p of connectedList()) p.io.pause();
      },
      dispose() {
        for (const p of connectedList()) p.io.dispose();
      },
    };
  }
  function syncView(extra = {}) {
    const list = connectedList();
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

  function send(type, data) {
    if (!direct())
      return type === "invite" ? remote[mode].open() : remote[mode].allow();
    if (ws.readyState === 1)
      ws.send(JSON.stringify({ type, name: name(), ...data }));
    else notify("Local helper unavailable. Reload to reconnect.");
  }
  function dropPeer(peerId, message) {
    const p = peers.get(peerId);
    if (!p) return;
    clearTimeout(p.timeout);
    p.io?.dispose();
    if (p.channel) p.channel.onclose = null;
    p.pc?.close();
    peers.delete(peerId);
    syncView();
    if (message) notify(message);
  }
  function cancelInvite() {
    if (!direct()) return remote[mode].cancelInvite?.() ?? remote[mode].stop();
    if (ws.readyState === 1) send("cancelInvite");
    syncView();
  }
  function leave(message, peerId) {
    if (!direct()) return remote[mode].stop(message, peerId);
    if (peerId) {
      if (ws.readyState === 1) send("leave", { peerId });
      return dropPeer(peerId, message);
    }
    for (const id of [...peers.keys()]) {
      const p = peers.get(id);
      clearTimeout(p.timeout);
      p.io?.dispose();
      if (p.channel) p.channel.onclose = null;
      p.pc?.close();
    }
    peers.clear();
    if (ws.readyState === 1) send("leave");
    progress({});
    view({});
    if (message) notify(message);
  }
  function join(code, token) {
    if (!direct()) return remote[mode].open(code);
    syncView({ modal: "waiting" });
    send("join", { code, token });
  }
  function bind(entry, c) {
    entry.channel = c;
    c.onopen = () => {
      clearTimeout(entry.timeout);
      entry.io = transfers(
        c,
        (t) => {
          entry.tasks = t;
          emitProgress();
        },
        activity,
        notify,
        entry.pc?.sctp?.maxMessageSize,
      );
      syncView();
    };
    c.onclose = () => {
      if (peers.has(entry.id))
        dropPeer(
          entry.id,
          peers.size > 1
            ? `${entry.name} disconnected.`
            : "Device disconnected.",
        );
    };
  }
  async function handle(m) {
    if (m.type === "hosts") {
      network(m);
      if (direct() && /^\d{6}$/.test(invite[0])) join(...invite);
    }
    if (!direct()) return;
    if (m.type === "invite") syncView({ modal: "invite", ...m });
    if (m.type === "request") {
      pendingName = m.name;
      syncView({ modal: "request", name: m.name });
    }
    if (m.type === "error") {
      if (connectedList().length) {
        syncView();
        notify(m.message || "Could not pair device.");
      } else {
        leave(m.message || "Device disconnected.");
      }
    }
    if (m.type === "left") {
      if (m.peerId && peers.has(m.peerId))
        dropPeer(
          m.peerId,
          peers.size > 1
            ? `${peers.get(m.peerId).name} disconnected.`
            : "Device disconnected.",
        );
      else if (connectedList().length) syncView();
      else leave("Device disconnected.");
    }
    if (m.type === "ready") {
      const id = m.peerId || "default";
      const peerName = m.start ? pendingName : m.name;
      syncView({ modal: "connecting" });
      const conn = new RTCPeerConnection({ iceServers: [] });
      const entry = { id, name: peerName, pc: conn, tasks: {} };
      entry.timeout = setTimeout(
        () =>
          dropPeer(
            id,
            "Direct connection failed. Check Wi-Fi isolation and firewall settings.",
          ),
        25000,
      );
      peers.set(id, entry);
      conn.onicecandidate = (e) => {
        if (e.candidate && peers.get(id)?.pc === conn)
          send("signal", { peerId: id, candidate: e.candidate });
      };
      conn.onconnectionstatechange = () => {
        if (peers.get(id)?.pc === conn && conn.connectionState === "failed")
          dropPeer(id, `${peerName} connection lost.`);
      };
      conn.ondatachannel = (e) => bind(entry, e.channel);
      if (m.start) {
        bind(entry, conn.createDataChannel("linkdrop"));
        await conn.setLocalDescription(await conn.createOffer());
        send("signal", { peerId: id, description: conn.localDescription });
      }
    }
    if (m.type === "signal") {
      const entry =
        (m.peerId && peers.get(m.peerId)) ||
        (peers.size === 1 ? [...peers.values()][0] : null);
      if (!entry?.pc) return;
      const conn = entry.pc;
      if (m.description) {
        await conn.setRemoteDescription(m.description);
        if (m.description.type === "offer") {
          await conn.setLocalDescription(await conn.createAnswer());
          send("signal", {
            peerId: entry.id,
            description: conn.localDescription,
          });
        }
      } else if (m.candidate) await conn.addIceCandidate(m.candidate);
    }
  }
  let pending = Promise.resolve();
  if (ws)
    ws.onmessage = (e) => {
      pending = pending
        .then(() => handle(JSON.parse(e.data)))
        .catch(() =>
          leave("WebRTC unavailable. Try a current browser on the same Wi-Fi."),
        );
    };
  if (ws)
    ws.onclose = () => {
      if (direct() && !connectedList().length)
        leave("Local helper offline. Reload to reconnect.");
    };
  if (!direct() && invite[0] === mode && /^\d{6}$/.test(invite[1]))
    view({ modal: "join", preset: invite[1] });
  return {
    send,
    join,
    leave,
    cancelInvite,
    name,
    switchMode(next) {
      if (mode !== next) {
        leave();
        mode = next;
      }
    },
  };
}
