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
  let node, connection, io, timer, host, remote, check, activeCode;
  let retryTimer, laneTimer, expires, gen = 0;
  let extra = [];
  function stop(message) {
    gen++;
    clearTimeout(retryTimer);
    clearTimeout(laneTimer);
    clearTimeout(timer);
    clearRelay();
    const old = node;
    node = null;
    connection = null;
    for (const c of extra) c.close();
    extra = [];
    io?.dispose();
    io = null;
    old?.destroy();
    view({});
    if (message) notify(message);
  }
  function limit(ms, message) {
    clearTimeout(timer);
    timer = setTimeout(() => stop(message), ms);
  }
  function start() {
    clearTimeout(timer);
    io = transfers(connection.dataChannel, progress, activity, notify);
    view({ io, peer: remote });
    if (!nearby && node && activeCode && check) {
      if (!host) {
        for (let lane = 1; lane <= 7; lane++) {
          const c = node.connect(prefix + activeCode, {
            serialization: "raw",
            reliable: true,
            metadata: { lane, check },
          });
          extra.push(c);
          c.on("open", () => {
            if (io && c.dataChannel) io.addLane(c.dataChannel);
          });
        }
      }
      const p = node;
      laneTimer = setTimeout(() => {
        if (node === p) p.disconnect();
      }, 10000);
    } else {
      node?.disconnect();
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
      if (connection === c) stop("Device disconnected.");
    });
    c.on("error", () => {
      if (connection === c) stop(failure);
    });
    c.on("open", () => {
      if (c !== connection) return c.close();
      limit(90000, "Approval timed out. Pair again.");
      const channel = c.dataChannel;
      channel.onmessage = ({ data }) => {
        if (connection !== c || io) return;
        try {
          const m = JSON.parse(data);
          if (typeof m.name !== "string" || !/^\d{4}$/.test(m.check))
            throw Error();
          if (host && m.type === "hello" && !check) {
            remote = m.name.slice(0, 32);
            check = m.check;
            view({ modal: "request", name: remote, check });
          } else if (!host && m.type === "accepted" && m.check === check) {
            remote = m.name.slice(0, 32);
            start();
          } else throw Error();
        } catch {
          stop("Invalid pairing response.");
        }
      };
      if (!host) {
        check = String(1000 + (number() % 9000));
        channel.send(JSON.stringify({ type: "hello", name: name(), check }));
        view({ modal: "waiting", check });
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
      return stop("Invitation expired. Create a new code.");
    view({ modal: "connecting", retry: attempt > 0 });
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
      view({ modal: "unlock", next: { pair: true } });
      return;
    }
    if (Date.now() >= expires)
      return stop("Invitation expired. Create a new code.");
    const p = (node = new Peer(
      host ? prefix + code : "linkdrop-guest-" + number() + "-" + number(),
      {
        secure: true,
        config: { iceServers },
      },
    ));
    function retry(){
      clearTimeout(timer);
      node=null;connection=null;
      p.destroy();
      view({modal:'connecting',retry:true});
      retryTimer=setTimeout(()=>open(target,code,attempt+1),[800,1700,3000][attempt]);
    }
    p.on('disconnected',()=>{
      if(node!==p||io||connection?.open)return;
      if(attempt<3)retry();else stop('Pairing service disconnected. Create a new code.');
    });
    p.on("error", (e) => {
      if (node !== p || io) return;
      if(attempt<3&&!connection?.open&&(['network','socket-error','socket-closed','peer-unavailable'].includes(e.type)||(attempt&&e.type==='unavailable-id')))return retry();
      if(e.type==='peer-unavailable'&&!host){
        stop();
        view({modal:'join',preset:code,problem:`No active ${nearby?'Nearby':'Worldwide'} invitation found. Ask the sender to keep Pair device open in the same mode and send a fresh code.`});
        return;
      }
      stop(
        e.type === "unavailable-id"
            ? "Code busy. Create another invitation."
            : e.type === "webrtc"
              ? failure
              : "Could not reach PeerJS. Check your internet and retry.",
      );
    });
    p.on("connection", (c) => {
      if (node !== p || !host) return c.close();
      if (!connection) return attach(c);
      if (
        !nearby &&
        io &&
        c.serialization === "raw" &&
        c.metadata?.lane > 0 &&
        c.metadata?.check === check &&
        extra.length < 7
      ) {
        extra.push(c);
        c.on("open", () => {
          if (io && c.dataChannel) io.addLane(c.dataChannel);
        });
        return;
      }
      c.close();
    });
    p.on("open", () => {
      if (node !== p) return;
      if (host) {
        limit(expires-Date.now(), "Invitation expired. Pair again.");
        view({ modal: "invite", code });
      } else
        attach(
          p.connect(prefix + code, { serialization: "raw", reliable: true }),
        );
    });
  }
  function allow() {
    if (!host || !check || !connection?.open) return stop(failure);
    connection.dataChannel.send(
      JSON.stringify({ type: "accepted", name: name(), check }),
    );
    start();
  }
  return { open, allow, stop };
}
