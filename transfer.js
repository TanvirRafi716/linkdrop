export const bytes = (n) => {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return `${+(n / 1024 ** i).toFixed(1)} ${["B", "KB", "MB", "GB", "TB"][i]}`;
};
const HEADER = 12;
const READ_BLOCK = 4194304;
const WINDOW_SIZE = 33554432;
const MAX_BUFFERED = 4194304;
const LOW_BUFFERED = 2097152;
const ACK_STEP = 2097152;
const WRITE_BATCH = 4194304;

export function transfers(channel, update, log, notify, maxMessageSize = 65536) {
  const CHUNK_SIZE =
    Math.min(65536, Math.max(16384, maxMessageSize || 65536)) - HEADER;
  const lanes = [];
  let outgoing,
    incoming,
    queue = [],
    dead = false,
    serial = 0,
    wakeLock = null,
    rr = 0;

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
    send("offer", { id, name: outgoing.name, size: file.size, v: 2 });
    refresh();
  }
  function stopOut(message) {
    if (!outgoing) return;
    if (message) notify(message);
    outgoing.buf = null;
    outgoing = null;
    refresh();
    next();
  }
  function stopIn() {
    if (!incoming) return;
    incoming.batch = [];
    incoming.batchBytes = 0;
    incoming.reorder?.clear();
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
  function pickLane() {
    const n = lanes.length;
    for (let i = 0; i < n; i++) {
      const c = lanes[(rr + i) % n];
      if (c.readyState === "open" && c.bufferedAmount < MAX_BUFFERED) {
        rr = (rr + i + 1) % n;
        return c;
      }
    }
    return null;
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
        t.sent < t.size
      ) {
        if (!pickLane()) break;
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
          t.sent - t.done < WINDOW_SIZE
        ) {
          const lane = pickLane();
          if (!lane) break;
          const len = Math.min(CHUNK_SIZE, t.buf.byteLength - t.bufPos);
          const frame = new Uint8Array(HEADER + len);
          const view = new DataView(frame.buffer);
          view.setUint32(0, t.id);
          view.setFloat64(4, t.sent);
          frame.set(new Uint8Array(t.buf, t.bufPos, len), HEADER);
          lane.send(frame);
          t.sent += len;
          t.bufPos += len;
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
        t.nextOffset = existing.size;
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
      send("accept", { id: t.id, offset: t.done, v: 2 });
    } catch {
      t.status = "Incoming file";
      refresh();
      notify("Choose a writable destination to receive this file.");
    }
  }
  async function finishIncoming(t) {
    if (!t || t.status !== "Receiving" || !t.ended || t.nextOffset !== t.size)
      return;
    if (t.writer) {
      await flushWriter(t);
      try {
        await t.writer.close();
      } catch {
        throw Error("Browser blocked saving this file type to disk. Try Accept instead.");
      }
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
  async function receive(data) {
    if (dead) return;
    const t = incoming,
      o = outgoing;
    if (typeof data !== "string") {
      if (!t || t.status !== "Receiving") return;
      const buf =
        data instanceof ArrayBuffer
          ? data
          : data instanceof Blob
            ? await data.arrayBuffer()
            : ArrayBuffer.isView(data)
              ? data.buffer.slice(
                  data.byteOffset,
                  data.byteOffset + data.byteLength,
                )
              : null;
      if (!buf || buf.byteLength < HEADER) throw Error("Invalid data packet.");
      const view = new DataView(buf);
      const id = view.getUint32(0);
      const offset = view.getFloat64(4);
      if (id !== t.id) return;
      const chunk = new Uint8Array(buf, HEADER);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset + chunk.byteLength > t.size)
        throw Error("Out-of-bounds chunk received.");
      if (offset < t.nextOffset) return;
      t.reorder.set(offset, chunk);
      while (t.reorder.has(t.nextOffset)) {
        const nextChunk = t.reorder.get(t.nextOffset);
        t.reorder.delete(t.nextOffset);
        if (t.writer) {
          t.batch.push(nextChunk);
          t.batchBytes += nextChunk.byteLength;
          if (t.batchBytes >= WRITE_BATCH) await flushWriter(t);
        } else {
          t.parts.push(nextChunk);
        }
        t.nextOffset += nextChunk.byteLength;
      }
      t.done = t.nextOffset;
      if (t.done - t.lastAck >= ACK_STEP || t.done === t.size) {
        t.lastAck = t.done;
        send("ack", { id: t.id, done: t.done });
        refresh();
      }
      await finishIncoming(t);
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
      if (m.v !== 2) {
        send("reject", { id: m.id });
        return notify("Other device has an older version open. Reload both tabs and try again.");
      }
      incoming = {
        id: m.id,
        size: m.size,
        name: m.name.slice(0, 1000),
        done: 0,
        nextOffset: 0,
        resumed: 0,
        lastAck: 0,
        ended: false,
        status: "Incoming file",
        parts: [],
        batch: [],
        batchBytes: 0,
        reorder: new Map(),
      };
      refresh();
    }
    if (t && m.id === t.id) {
      if (m.type === "cancel") stopIn();
      if (m.type === "end" && t.status === "Receiving") {
        t.ended = true;
        await finishIncoming(t);
      }
    }
    if (o && m.id === o.id) {
      if (m.type === "accept" && !o.start) {
        if (m.v !== 2) {
          send("cancel", { id: o.id });
          return stopOut("Other device has an older version open. Reload both tabs and try again.");
        }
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
  let pending = null;
  function handleIncoming(data) {
    if (
      !pending &&
      data instanceof ArrayBuffer &&
      incoming &&
      incoming.status === "Receiving" &&
      !incoming.writer &&
      data.byteLength >= HEADER
    ) {
      try {
        const t = incoming;
        const view = new DataView(data);
        const id = view.getUint32(0);
        const offset = view.getFloat64(4);
        if (id !== t.id) return;
        const chunk = new Uint8Array(data, HEADER);
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset + chunk.byteLength > t.size
        )
          throw Error("Out-of-bounds chunk received.");
        if (offset < t.nextOffset) return;
        if (offset === t.nextOffset && t.reorder.size === 0) {
          t.parts.push(chunk);
          t.nextOffset += chunk.byteLength;
        } else {
          t.reorder.set(offset, chunk);
          while (t.reorder.has(t.nextOffset)) {
            const nextChunk = t.reorder.get(t.nextOffset);
            t.reorder.delete(t.nextOffset);
            t.parts.push(nextChunk);
            t.nextOffset += nextChunk.byteLength;
          }
        }
        t.done = t.nextOffset;
        if (t.done - t.lastAck >= ACK_STEP || t.done === t.size) {
          t.lastAck = t.done;
          send("ack", { id: t.id, done: t.done });
          refresh();
        }
        if (t.ended && t.nextOffset === t.size) {
          const p = (pending = finishIncoming(t)
            .catch((err) => {
              console.error("Transfer error:", err);
              stopIn();
              notify(
                err?.message || "Transfer interrupted. Check disk space and retry.",
              );
            })
            .finally(() => {
              if (pending === p) pending = null;
            }));
        }
        return;
      } catch (err) {
        console.error("Transfer error:", err);
        stopIn();
        notify(
          err?.message || "Transfer interrupted. Check disk space and retry.",
        );
        return;
      }
    }
    const p = (pending = (pending || Promise.resolve())
      .then(() => receive(data))
      .catch((err) => {
        console.error("Transfer error:", err);
        stopIn();
        notify(
          err?.message || "Transfer interrupted. Check disk space and retry.",
        );
      })
      .finally(() => {
        if (pending === p) pending = null;
      }));
  }
  function addLane(c) {
    if (dead || lanes.includes(c)) return;
    c.binaryType = "arraybuffer";
    c.bufferedAmountLowThreshold = LOW_BUFFERED;
    c.onbufferedamountlow = () => {
      if (!dead && outgoing) pump(outgoing);
    };
    c.onmessage = (e) => handleIncoming(e.data);
    lanes.push(c);
    if (outgoing && outgoing.status === "Sending") pump(outgoing);
  }
  addLane(channel);
  return {
    add(files) {
      queue.push(...files);
      next();
      refresh();
    },
    addLane,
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
      incoming?.reorder?.clear();
      queue = [];
      incoming = outgoing = null;
      refresh();
    },
  };
}
