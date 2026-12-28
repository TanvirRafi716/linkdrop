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
  let pc,
    channel,
    io,
    peer,
    timeout,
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
  function send(type, data) {
    if (!direct())
      return type === "invite" ? remote[mode].open() : remote[mode].allow();
    if (ws.readyState === 1)
      ws.send(JSON.stringify({ type, name: name(), ...data }));
    else notify("Local helper unavailable. Reload to reconnect.");
  }
  function leave(message) {
    if (!direct()) return remote[mode].stop(message);
    clearTimeout(timeout);
    io?.dispose();
    io = null;
    if (channel) channel.onclose = null;
    pc?.close();
    pc = null;
    channel = null;
    if (ws.readyState === 1) send("leave");
    view({});
    if (message) notify(message);
  }
  function join(code, token) {
    if (!direct()) return remote[mode].open(code);
    view({ modal: "waiting" });
    send("join", { code, token });
  }
  function bind(c) {
    channel = c;
    c.onopen = () => {
      clearTimeout(timeout);
      io = transfers(c, progress, activity, notify);
      view({ peer, io });
    };
    c.onclose = () => leave("Device disconnected.");
  }
  async function handle(m) {
    if (m.type === "hosts") {
      network(m);
      if (direct() && /^\d{6}$/.test(invite[0])) join(...invite);
    }
    if (!direct()) return;
    if (m.type === "invite") view({ modal: "invite", ...m });
    if (m.type === "request") {
      peer = m.name;
      view({ modal: "request", name: peer });
    }
    if (m.type === "error" || m.type === "left")
      leave(m.message || "Device disconnected.");
    if (m.type === "ready") {
      if (!m.start) peer = m.name;
      view({ modal: "connecting" });
      timeout = setTimeout(
        () =>
          leave(
            "Direct connection failed. Check Wi-Fi isolation and firewall settings.",
          ),
        25000,
      );
      const conn = (pc = new RTCPeerConnection({ iceServers: [] }));
      conn.onicecandidate = (e) => {
        if (e.candidate && pc === conn)
          send("signal", { candidate: e.candidate });
      };
      conn.onconnectionstatechange = () => {
        if (pc === conn && conn.connectionState === "failed")
          leave("Connection lost. Pair again.");
      };
      conn.ondatachannel = (e) => bind(e.channel);
      if (m.start) {
        bind(conn.createDataChannel("linkdrop"));
        await conn.setLocalDescription(await conn.createOffer());
        send("signal", { description: conn.localDescription });
      }
    }
    if (m.type === "signal" && pc) {
      const conn = pc;
      if (m.description) {
        await conn.setRemoteDescription(m.description);
        if (m.description.type === "offer") {
          await conn.setLocalDescription(await conn.createAnswer());
          send("signal", { description: conn.localDescription });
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
      if (direct() && !io) leave("Local helper offline. Reload to reconnect.");
    };
  if (!direct() && invite[0] === mode && /^\d{6}$/.test(invite[1]))
    view({ modal: "join", preset: invite[1] });
  return {
    send,
    join,
    leave,
    name,
    switchMode(next) {
      if (mode !== next) {
        leave();
        mode = next;
      }
    },
  };
}
