import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { Theme } from "@astryxdesign/core/theme";
import { themes } from "./astryx-themes";
import { AppShell } from "@astryxdesign/core/AppShell";
import "@fontsource-variable/manrope";
import {
  Laptop,
  Smartphone,
  FileText,
  Music2,
  Image,
  Folder,
  History,
  CircleHelp,
  Sun,
  Moon,
  QrCode,
  Keyboard,
  ShieldCheck,
  Pencil,
  X,
  Copy,
  FilePlus2,
  FolderPlus,
  MessageSquare,
  Unplug,
  Check,
  Download,
  Wifi,
  Globe,
  Lock,
  UserPlus,
} from "lucide-react";
import QR from "qrcode";
import { connect, local, hosted, initialMode } from "./connect";
import { bytes } from "./transfer";
import { Sky } from "./Sky";
import { enableRelay, checkRelay, clearRelay } from "./online";

function Modal({ title, close, children }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      data-mode="night"
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <article>
        <header>
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </article>
    </dialog>
  );
}
function Radar({ pair }) {
  const Device = /Android|iPhone|iPad/.test(navigator.userAgent)
    ? Smartphone
    : Laptop;
  return (
    <figure className="radar">
      <i />
      <i />
      <i />
      {[Image, Music2, FileText, Folder].map((Icon, i) => (
        <b key={i}>
          <Icon />
        </b>
      ))}
      <button aria-label="Create invitation" onClick={pair}>
        <Device strokeWidth={1.6} />
      </button>
    </figure>
  );
}
function Item({ item, copy }) {
  return (
    <article className="item">
      <small>
        {item.dir} {item.name && bytes(item.size)}
      </small>
      <p>{item.name || item.text}</p>
      {item.url && (
        <a role="button" download={item.name.split("/").pop()} href={item.url}>
          <Download />
          Download
        </a>
      )}
      {item.text && (
        <button onClick={() => copy(item.text)}>
          <Copy />
          Copy
        </button>
      )}
    </article>
  );
}
function Transfer({ t, io, receive, label }) {
  const moved = Math.max(0, t.done - (t.resumed || 0));
  const speed = moved / Math.max(0.1, (Date.now() - t.start) / 1000);
  return (
    <article className="item">
      <small>
        {label ? `${label} • ` : ""}
        {t.status} • {bytes(t.size)}
      </small>
      <p>{t.name}</p>
      {t.start && (
        <>
          <progress value={t.done} max={t.size || 1} />
          <small>
            {Math.floor((t.done / (t.size || 1)) * 100)}%{" "}
            {speed > 0 &&
              ` • ${bytes(speed)}/s • ${Math.ceil((t.size - t.done) / speed)}s left`}
          </small>
        </>
      )}
      <nav>
        {receive && t.status === "Incoming file" && (
          <>
            {t.size <= 268435456 && (
              <button className="primary" onClick={() => io.accept(false)}>
                Accept
              </button>
            )}
            {window.showSaveFilePicker ? (
              <>
                <button
                  className={t.size > 268435456 ? "primary" : undefined}
                  onClick={() => io.accept(true, false)}
                >
                  Save to disk
                </button>
                {window.showOpenFilePicker && t.size > 1048576 && (
                  <button onClick={() => io.accept(true, true)}>
                    Resume file
                  </button>
                )}
              </>
            ) : (
              t.size > 268435456 && (
                <p>
                  Over 256 MB requires desktop Chrome or Edge on HTTPS or
                  localhost.
                </p>
              )
            )}
          </>
        )}
        {!receive && t.start && (
          <button onClick={io.pause}>
            {t.status === "Paused" ? "Resume" : "Pause"}
          </button>
        )}
        <button onClick={receive ? io.stopIn : io.cancel}>
          {t.status === "Incoming file" ? "Decline" : "Cancel"}
        </button>
      </nav>
    </article>
  );
}
function App() {
  const [relay, setRelay] = useState("");
  const [relayState, setRelayState] = useState("");
  const [mode, setMode] = useState(initialMode);
  const world = mode === "world",
    cloud = world || !local;
  const [state, view] = useState({}),
    [net, network] = useState({ hosts: [] }),
    [host, setHost] = useState(""),
    [qr, setQR] = useState(""),
    [tasks, progress] = useState({}),
    [items, setItems] = useState([]),
    [message, msg] = useState(""),
    [light, setLight] = useState(localStorage.sky === "day"),
    [drag, setDrag] = useState(false);
  const session = useRef(),
    timer = useRef();
  const notify = (text) => {
    clearTimeout(timer.current);
    msg(text);
    timer.current = setTimeout(() => msg(""), 5000);
  };
  useEffect(() => {
    session.current = connect({
      view,
      network,
      notify,
      progress,
      activity: (item) => setItems((old) => [item, ...old]),
    });
    view((current) => ({ ...current }));
  }, []);
  const { modal, io, peer, peers, code, token } = state,
    api = session.current;
  const address = host || net.hosts[0] || net.current,
    link = cloud
      ? hosted
        ? `${location.origin}${location.pathname}#${mode}/${code}`
        : String(code)
      : `http://${address}/#${code}/${token}`;
  useEffect(() => {
    if (code) QR.toDataURL(link, { width: 360, margin: 3 }).then(setQR);
    else setQR("");
  }, [link, code]);
  useEffect(() => {
    if (world && hosted && !io && !modal) checkRelay().then(setRelayState);
  }, [world, io, modal]);
  const show = (modal) => view((s) => ({ ...s, modal }));
  const close = () =>
    ["invite", "request", "waiting", "connecting"].includes(modal)
      ? io
        ? api.cancelInvite()
        : api.leave()
      : show(null);
  const pair = async () => {
    if (world && hosted) {
      const s = await checkRelay();
      setRelayState(s);
      if (s === "locked") return view({ modal: "unlock", next: { pair: true } });
    }
    api?.send("invite");
  };
  const openJoin = () => show("join");
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied");
    } catch {
      window.prompt("Copy this text", text);
    }
  };
  const add = (e) => {
    io.add(Array.from(e.target.files));
    e.target.value = "";
  };
  const icons = [
    ["history", History, "Transfers"],
    ["help", CircleHelp, "How it works"],
  ];
  return (
    <section
      className={"world " + (light ? "day" : "night")}
      data-mode={light ? "day" : "night"}
      onDragOver={(e) => {
        e.preventDefault();
        if (io) setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (io) io.add(Array.from(e.dataTransfer.files));
        else notify("Pair a device before dropping files.");
      }}
    >
      <Sky light={light} />
      <header className="bar">
        <strong>
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <path
              fill="currentColor"
              d="M3 16 35 3Q39 2 37 7L25 37Q24 40 21 37L15 25 30 10 12 22 3 20Q-1 18 3 16"
            />
          </svg>
          LinkDrop
        </strong>
        <nav>
          {icons.map(([key, Icon, label]) => (
            <button key={key} aria-label={label} onClick={() => show(key)}>
              <Icon />
              <em>{label}</em>
            </button>
          ))}
          <button
            className="theme"
            aria-label="Switch theme"
            onClick={() => {
              localStorage.sky = light ? "night" : "day";
              setLight(!light);
            }}
          >
            {light ? <Moon /> : <Sun />}
          </button>
        </nav>
      </header>
      {!io ? (
        <section className="home">
          <h1>Share between devices</h1>
          <p>
            {world
              ? "Send files and text across different networks."
              : "Send files and text directly over your local network."}
          </p>
          <nav className="modes" aria-label="Sharing mode">
            {["nearby", "world"].map((key) => (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() => {
                  api.switchMode(key);
                  setMode(key);
                  msg("");
                }}
              >
                {key === "world" ? (
                  <>
                    <Globe />
                    Worldwide
                  </>
                ) : (
                  <>
                    <Wifi />
                    Nearby
                  </>
                )}
              </button>
            ))}
          </nav>
          <Radar pair={pair} />
          <button className="device" onClick={() => show("rename")}>
            {api?.name() || "My computer"}
            <Pencil />
          </button>
          <small className="status">
            {world && relayState === "locked" ? (
              <Lock />
            ) : world ? (
              <Globe />
            ) : (
              <Wifi />
            )}
            {world && relayState === "locked"
              ? "Code required to host • Ready to join"
              : cloud
                ? "Internet pairing"
                : "Ready to pair"}
          </small>
          <nav className="actions">
            <button className="primary" onClick={pair}>
              <QrCode />
              Pair device
            </button>
            <button className="secondary" onClick={openJoin}>
              <Keyboard />
              Enter code
            </button>
          </nav>
          {cloud && (
            <small className="privacy">
              {world
                ? "PeerJS pairing. Encrypted relay may be used."
                : "Internet required for PeerJS pairing."}
            </small>
          )}
        </section>
      ) : (
        <section className="desk">
          <small>
            <Check />
            {peers?.length > 1
              ? `Connected to ${peers.length} devices`
              : "Connected to"}
          </small>
          <h1>{peer}</h1>
          {peers?.length > 1 && (
            <nav className="actions">
              {peers.map((p) => (
                <button
                  key={p.id}
                  className="secondary"
                  onClick={() => api.leave(null, p.id)}
                >
                  {p.name}
                  <X />
                </button>
              ))}
            </nav>
          )}
          <p>
            {peers?.length > 1
              ? "Drop files here to send to all connected devices."
              : "Drop files here or choose what to send."}
          </p>
          <input id="files" type="file" hidden multiple onChange={add} />
          <input
            id="folder"
            type="file"
            hidden
            multiple
            webkitdirectory=""
            onChange={add}
          />
          <nav className="actions">
            <button
              className="primary"
              onClick={() => document.querySelector("#files").click()}
            >
              <FilePlus2 />
              Send files
            </button>
            <button
              className="secondary"
              onClick={() => document.querySelector("#folder").click()}
            >
              <FolderPlus />
              Folder
            </button>
            <button className="secondary" onClick={() => show("text")}>
              <MessageSquare />
              Send text
            </button>
            {!world && (
              <button className="secondary" onClick={pair}>
                <UserPlus />
                Add device
              </button>
            )}
          </nav>
          {tasks.byPeer?.length > 1 ? (
            tasks.byPeer.map((p) => (
              <React.Fragment key={p.id}>
                {p.tasks.in && (
                  <Transfer t={p.tasks.in} io={p.io} receive label={p.name} />
                )}
                {p.tasks.out && (
                  <Transfer t={p.tasks.out} io={p.io} label={p.name} />
                )}
              </React.Fragment>
            ))
          ) : (
            <>
              {tasks.in && <Transfer t={tasks.in} io={io} receive />}
              {tasks.out && <Transfer t={tasks.out} io={io} />}
            </>
          )}
          {tasks.queued > 0 && <small>{tasks.queued} queued</small>}
          {items.slice(0, 3).map((item, i) => (
            <Item key={i} item={item} copy={copy} />
          ))}
          <button onClick={() => api.leave()}>
            <Unplug />
            {peers?.length > 1 ? "Disconnect all" : "Disconnect"}
          </button>
        </section>
      )}
      <footer>
        <ShieldCheck />
        Encrypted transfer <i /> No cloud storage
      </footer>
      {drag && <aside>Drop to send</aside>}
      {modal && (
        <Modal
          key={modal}
          title={
            {
              invite: "Pair a device",
              join: "Enter code",
              unlock: "Worldwide access",
              waiting: "Waiting for approval",
              request: "Pairing request",
              connecting: "Connecting…",
              history: "Transfers",
              help: "How it works",
              rename: "Device name",
              text: "Send text",
            }[modal]
          }
          close={close}
        >
          {modal === "invite" && cloud && (
            <>
              <p>
                {hosted
                  ? "Share this invitation privately or scan the QR code."
                  : `Open LinkDrop on the other device, choose ${world ? "Worldwide" : "Nearby"}, then enter the code.`}
              </p>
              {hosted && qr && <img src={qr} alt="Pairing QR code" />}
              <output>{code}</output>
              <button className="primary" onClick={() => copy(link)}>
                <Copy />
                {hosted ? "Copy invite link" : "Copy code"}
              </button>
              <small>{world?'Worldwide':'Nearby'} code expires within 5 minutes</small>
              {world && (
                <p>
                  Keep this window open until you see the request. Closing it cancels the code.
                </p>
              )}
            </>
          )}
          {modal === "invite" && !cloud && (
            <>
              <p>
                On the same Wi-Fi, scan with your phone camera or open this
                address on another PC.
              </p>
              {qr && <img src={qr} alt="Pairing QR code" />}
              {net.hosts.length > 1 && (
                <select
                  aria-label="Network address"
                  value={address}
                  onChange={(e) => setHost(e.target.value)}
                >
                  {net.hosts.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              )}
              <button onClick={() => copy(`http://${address}`)}>
                http://{address}
                <Copy />
              </button>
              <p>Choose Enter code and type:</p>
              <output>{code}</output>
              <small>Valid for 5 minutes</small>
              {!net.hosts.length && (
                <p>No private network found. Connect to Wi-Fi and reload.</p>
              )}
            </>
          )}
          {modal === "unlock" && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const field = e.target.elements.access;
                setRelay("Checking…");
                try {
                  await enableRelay(field.value);
                  field.value = "";
                  setRelay("");
                  setRelayState("ok");
                  const next = state.next;
                  show(null);
                  if (next?.pair) api?.send("invite");
                  else if (next?.join) api?.join(next.join);
                  else if (next?.openJoin) show("join");
                } catch {
                  setRelay("Wrong access code. Try again.");
                }
              }}
            >
              <p>
                Enter your private access code to host a Worldwide session. The
                other person only needs the 6-digit pairing code.
              </p>
              <input
                autoFocus
                required
                name="access"
                type="password"
                autoComplete="off"
                placeholder="Access code"
                aria-label="Worldwide access code"
              />
              <button className="primary">Unlock Worldwide</button>
              {relay && <small role="status">{relay}</small>}
            </form>
          )}
          {modal === "join" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                api.join(e.target.elements.pin.value);
              }}
            >
              <p>
                {state.problem|| (cloud
                  ? `Enter the ${world?'Worldwide':'Nearby'} code. Keep the sender’s invitation open.`
                  : "Open the address shown on the first device, then enter its 6-digit code here.")}
              </p>
              <input
                autoFocus
                required
                name="pin"
                defaultValue={state.preset || ""}
                onFocus={e=>e.target.select()}
                onInput={e=>{e.target.value=e.target.value.replace(/[০-৯]/g,n=>String(n.charCodeAt(0)-2534)).replace(/\D/g,'').slice(0,6)}}
                inputMode="numeric"
                pattern="[0-9]{6}"
                placeholder="000000"
                aria-label="Pairing code"
              />
              <button className="primary">Connect</button>
            </form>
          )}
          {modal === "request" && (
            <>
              {state.check && (
                <p>
                  Only allow if the other person confirms this number:{" "}
                  <strong>{state.check}</strong>
                </p>
              )}
              <p>
                Allow {state.name} to share files and text? Accept only a device
                you recognize.
              </p>
              <nav>
                <button onClick={close}>Decline</button>
                <button className="primary" onClick={() => api.send("allow")}>
                  Allow
                </button>
              </nav>
            </>
          )}
          {modal === "waiting" && (
            <p>
              {state.check ? (
                <>
                  Confirm this number with the other person:{" "}
                  <strong>{state.check}</strong>
                </>
              ) : (
                "Choose Allow on the other device."
              )}
            </p>
          )}
          {modal === "connecting" && (
            <p>{state.retry?'Checking the code again. Keep both tabs open…':'Keep both tabs open while the devices connect.'}</p>
          )}
          {modal === "help" && cloud && (
            <>
              <p>
                Choose the same mode on both devices. Nearby uses local routes.
                Worldwide also tries internet routes.
              </p>
              <p>
                Choose Pair device, share the code privately, then compare the
                four digits before choosing Allow. Keep both tabs open.
              </p>
              <p>
                PeerJS handles pairing. Worldwide uses Google STUN and can relay
                encrypted traffic via PeerJS or a configured Cloudflare relay.
                These services can see connection metadata such as IP addresses.
              </p>
              {world && hosted && relayState === "ok" && (
                <button
                  onClick={() => {
                    clearRelay();
                    setRelayState("locked");
                    notify("Worldwide locked in this tab.");
                    close();
                  }}
                >
                  <Lock />
                  Lock Worldwide in this tab
                </button>
              )}
              <p>
                If a network blocks direct WebRTC, try another connection. Above
                256 MB use Save to disk in desktop Chrome or Edge on HTTPS or
                localhost.
              </p>
            </>
          )}
          {modal === "help" && !cloud && (
            <>
              <p>
                1. Connect both devices to the same trusted Wi-Fi or hotspot.
                Open LinkDrop on the host PC.
              </p>
              <p>
                2. Choose Pair device. Scan the QR with your camera, or open the
                displayed address on another PC and choose Enter code.
              </p>
              <p>
                3. Allow the request. Keep both tabs open to share in either
                direction.
              </p>
              <p>
                WebRTC encrypts files in transit. Local pairing uses HTTP. For
                files over 256 MB receive on localhost in desktop Chrome or Edge
                and choose Save to disk.
              </p>
            </>
          )}
          {modal === "history" &&
            (items.length ? (
              <>
                {items.map((item, i) => (
                  <Item key={i} item={item} copy={copy} />
                ))}
                <button
                  onClick={() => {
                    items.forEach((i) => i.url && URL.revokeObjectURL(i.url));
                    setItems([]);
                  }}
                >
                  Clear history and downloads
                </button>
              </>
            ) : (
              <p>Files and text you share in this tab will appear here.</p>
            ))}
          {modal === "rename" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                localStorage.device = e.target.elements.device.value.trim();
                close();
              }}
            >
              <input
                autoFocus
                aria-label="Device name"
                name="device"
                defaultValue={api.name()}
                required
                maxLength={32}
              />
              <button className="primary">Save</button>
            </form>
          )}
          {modal === "text" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                io.text(e.target.elements.note.value);
                close();
              }}
            >
              <textarea
                autoFocus
                aria-label="Text to share"
                name="note"
                maxLength={8000}
                required
                placeholder="Paste text or a link"
              />
              <button className="primary">Send</button>
            </form>
          )}
        </Modal>
      )}
      {message && <aside role="status">{message}</aside>}
    </section>
  );
}
createRoot(document.getElementById("app")).render(
  <Theme theme={themes.neutral}>
    <AppShell>
      <App />
    </AppShell>
  </Theme>,
);
