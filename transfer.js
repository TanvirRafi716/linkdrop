export const bytes = (n) => {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return `${+(n / 1024 ** i).toFixed(1)} ${["B", "KB", "MB", "GB", "TB"][i]}`;
};
const CHUNK_SIZE = 16384;
const READ_BLOCK = 2097152;
const WINDOW_SIZE = 16777216;
const MAX_BUFFERED = 1048576;
const LOW_BUFFERED = 262144;
const ACK_STEP = 1048576;
const WRITE_BATCH = 4194304;

export function transfers(channel, update, log, notify) {
  let outgoing,
    incoming,
    queue = [],
    dead = false,
    serial = 0,
    wakeLock = null;

  async function syncWakeLock() {
    const active = Boolean(!dead && (outgoing || incoming));
    if (active && !wakeLock && navigator.wakeLock) {
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => {
          wakeLock = null;
        });
      } catch {}
    } else if (!active && wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      lock.release().catch(() => {});
    }
  }

  const send = (type, data = {}) => {
    if (!dead && channel.readyState === "open")
      channel.send(JSON.stringify({ type, ...data }));
  };
  const refresh = () => {
    syncWakeLock();
    update({
      out: outgoing && { ...outgoing },
      in: incoming && { ...incoming },
      queued: queue.length,
    });
  };
  function next() {
    if (dead || outgoing || !queue.length) return;
    const file = queue.shift(),
      id = ++serial;
    outgoing = {
      id,
      file,
      name: file.webkitRelativePath || file.name,
      size: file.size,
      done: 0,
      sent: 0,
      resumed: 0,
      status: "Waiting for approval",
    };
    send("offer", { id, name: outgoing.name, size: file.size });
    refresh();
  }
  function stopOut(message) {
    if (!outgoing) return;
    if (message) notify(message);
    outgoing = null;
    refresh();
    next();
  }
  function stopIn() {
    if (!incoming) return;
    incoming.batch = [];
    incoming.batchBytes = 0;
    incoming.writer?.abort().catch(() => {});
    send("reject", { id: incoming.id });
    incoming = null;
    refresh();
  }
  async function flushWriter(t) {
    if (!t.writer || !t.batch?.length) return;
    const blob = new Blob(t.batch);
    t.batch = [];
    t.batchBytes = 0;
    await t.writer.write(blob);
  }
  async function pump(t) {
    if (t.status !== "Sending") return;
    if (t.busy) {
      t.more = true;
      return;
    }
    t.busy = true;
    try {
      while (
        !dead &&
        outgoing === t &&
        t.status === "Sending" &&
        t.sent - t.done < WINDOW_SIZE &&
        channel.bufferedAmount < MAX_BUFFERED &&
        t.sent < t.size
      ) {
        if (!t.buf || t.bufPos >= t.buf.byteLength) {
          t.buf = await t.file
            .slice(t.sent, Math.min(t.size, t.sent + READ_BLOCK))
            .arrayBuffer();
          t.bufPos = 0;
          if (dead || outgoing !== t || t.status !== "Sending") break;
        }
        while (
          !dead &&
          outgoing === t &&
          t.status === "Sending" &&
          t.bufPos < t.buf.byteLength &&
          t.sent - t.done < WINDOW_SIZE &&
          channel.bufferedAmount < MAX_BUFFERED
        ) {
          const end = Math.min(t.bufPos + CHUNK_SIZE, t.buf.byteLength);
          channel.send(new Uint8Array(t.buf, t.bufPos, end - t.bufPos));
          t.sent += end - t.bufPos;
          t.bufPos = end;
        }
      }
      if (!dead && outgoing === t && t.sent === t.size && !t.ended) {
        t.buf = null;
        send("end", { id: t.id });
        t.ended = true;
      }
    } catch {
      send("cancel", { id: t.id });
      stopOut("Could not read or send this file.");
    } finally {
      t.busy = false;
      if (t.more && !dead && outgoing === t && t.status === "Sending") {
        t.more = false;
        pump(t);
      }
    }
  }
  async function accept(disk, resume = false) {
    const t = incoming;
    if (!t || t.status !== "Incoming file") return;
    if (!disk && t.size > 256 * 1024 ** 2)
      return notify(
        "Over 256 MB: use desktop Chrome or Edge on HTTPS or localhost and choose Save to disk.",
      );
    t.status = "Preparing";
    refresh();
    try {
      if (disk && resume) {
        const [h] = await window.showOpenFilePicker();
        const existing = await h.getFile();
        if (!existing.size || existing.size >= t.size) {
          t.status = "Incoming file";
          refresh();
          return notify(
            existing.size >= t.size
              ? "That file is already the same size or larger."
              : "Choose an incomplete file to resume.",
          );
        }
        t.writer = await h.createWritable({ keepExistingData: true });
        await t.writer.seek(existing.size);
        t.done = existing.size;
        t.resumed = existing.size;
        t.lastAck = existing.size;
      } else if (disk) {
        const h = await window.showSaveFilePicker({
          suggestedName: t.name.split("/").pop(),
        });
        t.writer = await h.createWritable();
      }
      if (dead || t !== incoming) return t.writer?.abort();
      t.status = "Receiving";
      t.start = Date.now();
      refresh();
      send("accept", { id: t.id, offset: t.done });
    } catch {
      t.status = "Incoming file";
      refresh();
      notify("Choose a writable destination to receive this file.");
    }
  }
  async function receive(data) {
    if (dead) return;
    const t = incoming,
      o = outgoing;
    if (typeof data !== "string") {
      if (!t || t.status !== "Receiving") return;
      if (t.done + data.byteLength > t.size) throw Error();
      if (t.writer) {
        t.batch.push(data);
        t.batchBytes += data.byteLength;
        if (t.batchBytes >= WRITE_BATCH) await flushWriter(t);
      } else {
        t.parts.push(data);
      }
      t.done += data.byteLength;
      if (t.done - t.lastAck >= ACK_STEP || t.done === t.size) {
        t.lastAck = t.done;
        send("ack", { id: t.id, done: t.done });
        refresh();
      }
      return;
    }
    const m = JSON.parse(data);
    if (m.type === "text" && typeof m.text === "string")
      log({ text: m.text, dir: "Received" });
    if (
      m.type === "offer" &&
      !t &&
      typeof m.name === "string" &&
      Number.isSafeInteger(m.size) &&
      m.size >= 0
    ) {
      incoming = {
        id: m.id,
        size: m.size,
        name: m.name.slice(0, 1000),
        done: 0,
        resumed: 0,
        lastAck: 0,
        status: "Incoming file",
        parts: [],
        batch: [],
        batchBytes: 0,
      };
      refresh();
    }
    if (t && m.id === t.id) {
      if (m.type === "cancel") stopIn();
      if (m.type === "end" && t.status === "Receiving") {
        if (t.done !== t.size) throw Error();
        if (t.writer) {
          await flushWriter(t);
          await t.writer.close();
        }
        if (dead || incoming !== t) return;
        const url = t.writer
          ? null
          : URL.createObjectURL(
              new Blob(t.parts, { type: "application/octet-stream" }),
            );
        log({ dir: "Received", name: t.name, size: t.size, url });
        send("complete", { id: t.id });
        incoming = null;
        refresh();
      }
    }
    if (o && m.id === o.id) {
      if (m.type === "accept" && !o.start) {
        const offset =
          Number.isSafeInteger(m.offset) && m.offset > 0 && m.offset < o.size
            ? m.offset
            : 0;
        o.done = offset;
        o.sent = offset;
        o.resumed = offset;
        o.start = Date.now();
        o.status = "Sending";
        refresh();
        pump(o);
      }
      if (m.type === "ack" && m.done <= o.sent && m.done >= o.done) {
        o.done = m.done;
        refresh();
        pump(o);
      }
      if (m.type === "complete" && o.ended) {
        log({ dir: "Sent", name: o.name, size: o.size });
        stopOut();
      }
      if (m.type === "reject") stopOut("File declined or canceled.");
    }
  }
  let pending = Promise.resolve();
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = LOW_BUFFERED;
  channel.onbufferedamountlow = () => {
    if (!dead && outgoing) pump(outgoing);
  };
  channel.onmessage = (e) => {
    pending = pending
      .then(() => receive(e.data))
      .catch(() => {
        stopIn();
        notify("Transfer interrupted. Check disk space and retry.");
      });
  };
  return {
    add(files) {
      queue.push(...files);
      next();
      refresh();
    },
    accept,
    stopIn,
    cancel() {
      if (outgoing) {
        send("cancel", { id: outgoing.id });
        stopOut();
      }
    },
    pause() {
      const t = outgoing;
      t.status = t.status === "Sending" ? "Paused" : "Sending";
      refresh();
      pump(t);
    },
    text(text) {
      send("text", { text });
      log({ text, dir: "Sent" });
    },
    dispose() {
      dead = true;
      incoming?.writer?.abort().catch(() => {});
      queue = [];
      incoming = outgoing = null;
      refresh();
    },
  };
}
