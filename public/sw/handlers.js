self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/share-target") return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const files = form.getAll("file").filter((f) => f && typeof f === "object" && "type" in f);
        const image = files.find((f) => String(f.type).startsWith("image/"));
        if (image) {
          const cache = await caches.open("pos-share");
          await cache.put(
            "/__shared/payment",
            new Response(image, {
              headers: {
                "content-type": image.type || "image/jpeg",
                "x-file-name": image.name || "shared.jpg",
              },
            }),
          );
        }
        return Response.redirect(image ? "/scan?shared=1" : "/scan", 303);
      } catch {
        return Response.redirect("/scan", 303);
      }
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "pOS";
  const options = {
    body: data.body || "",
    tag: data.tag || undefined,
    renotify: !!data.tag,
    icon: "/icons/icon-192.png",
    badge: "/icons/monochrome-512.png",
    data: {
      url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/notifications",
      id: data.id,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/notifications";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of all) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          await client.focus();
          if ("navigate" in client) {
            try {
              await client.navigate(url);
            } catch {
              client.postMessage({ type: "pos:navigate", url });
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const sub = event.newSubscription || (old && old.options ? await self.registration.pushManager.subscribe(old.options) : null);
      if (!sub) return;
      await fetch("/api/push/subscribe", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-pos-client": "1" },
        body: JSON.stringify(sub.toJSON()),
      });
    })(),
  );
});

const OUTBOX = {
  db: "pos-outbox",
  version: 1,
  syncTag: "pos-outbox",
  periodicTag: "pos-outbox-retry",
  lock: "pos-outbox-sync",
  channel: "pos-outbox",
};

function outboxDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(OUTBOX.db, OUTBOX.version);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("entries")) db.createObjectStore("entries", { keyPath: "key" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "id" });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("outbox database blocked"));
  });
}

function outboxTx(db, store, mode, run) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = run(t.objectStore(store), t);
    t.oncomplete = () => resolve(r && "result" in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function outboxUpdate(db, entry) {
  return outboxTx(db, "entries", "readwrite", (s) => {
    const get = s.get(entry.key);
    get.onsuccess = () => {
      if (get.result) s.put(entry);
    };
    return null;
  });
}

const outboxRetryable = (status) => status === 0 || status === 408 || status === 429 || status >= 500;
const outboxBackoff = (attempts) => Math.min(10 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));

function outboxWithPhotos(kind, body, keys) {
  if (!keys.length) return body;
  if (kind === "request") {
    const had = Array.isArray(body.photoKeys) ? body.photoKeys : [];
    return { ...body, photoKeys: [...had, ...keys].slice(0, 6) };
  }
  if ((kind === "meter" || kind === "comment") && !body.photoKey) return { ...body, photoKey: keys[0] };
  return body;
}

async function outboxPost(path, body) {
  const headers = { "x-pos-client": "1" };
  if (!(body instanceof FormData)) headers["content-type"] = "application/json";
  try {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  } catch {
    return { status: 0, ok: false, data: { error: "You're offline." } };
  }
}

async function outboxSendOne(db, entry) {
  let e = { ...entry, state: "syncing", error: "" };
  await outboxUpdate(db, e);
  let photoKeys = e.photoKeys || [];
  const left = [...(e.photos || [])];
  let failure = null;

  while (left.length) {
    const blob = left[0];
    const type = blob.type || "image/jpeg";
    const form = new FormData();
    form.append(
      "file",
      new File([blob], type === "image/png" ? "photo.png" : "photo.jpg", {
        type,
      }),
    );
    const up = await outboxPost("/api/photos", form);
    if (up.ok && up.data && up.data.key) photoKeys = [...photoKeys, up.data.key];
    else if (outboxRetryable(up.status) || up.status === 401) {
      failure = up;
      break;
    }
    left.shift();
    e = { ...e, photos: [...left], photoKeys };
    await outboxUpdate(db, e);
  }

  const res =
    failure ||
    (await outboxPost(e.path, {
      ...outboxWithPhotos(e.kind, e.body, photoKeys),
      clientKey: e.key,
    }));
  if (res.ok) {
    await outboxTx(db, "entries", "readwrite", (s) => s.delete(e.key));
    return "sent";
  }
  const message = (res.data && res.data.error) || "Something went wrong.";
  if (res.status === 401) {
    await outboxUpdate(db, {
      ...e,
      state: "failed",
      nextAt: Date.now() + outboxBackoff(e.attempts + 1),
      error: "Sign in again to send this.",
    });
    return "stop";
  }
  if (outboxRetryable(res.status)) {
    const attempts = e.attempts + 1;
    await outboxUpdate(db, {
      ...e,
      state: "failed",
      attempts,
      nextAt: Date.now() + outboxBackoff(attempts),
      error: message,
    });
    return res.status === 0 ? "stop" : "retry";
  }
  await outboxUpdate(db, {
    ...e,
    state: "attention",
    error: message,
    code: res.data && res.data.code,
    attempts: e.attempts + 1,
  });
  return "attention";
}

async function outboxRun() {
  const db = await outboxDb();
  try {
    const meta = await outboxTx(db, "meta", "readonly", (s) => s.get("session"));
    if (!meta || !meta.uid) return { sent: 0, attention: 0, pending: 0, meta: null };
    const all = await outboxTx(db, "entries", "readonly", (s) => s.getAll());
    const mine = (all || []).filter((e) => e.uid === meta.uid && e.state !== "attention");
    mine.sort((a, b) => a.createdAt - b.createdAt);
    let sent = 0;
    let attention = 0;
    let pending = 0;
    let stopped = false;
    for (const e of mine) {
      if (stopped) {
        pending++;
        continue;
      }
      const r = await outboxSendOne(db, e);
      if (r === "sent") sent++;
      else if (r === "attention") attention++;
      else {
        pending++;
        if (r === "stop") stopped = true;
      }
    }
    return { sent, attention, pending, meta };
  } finally {
    db.close();
  }
}

async function outboxNotify({ sent, attention, meta }) {
  if (!meta || (!sent && !attention)) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  if (windows.some((c) => c.visibilityState === "visible")) return;
  const text = meta.text || {};
  const fill = (s, n) => String(s || "").replace("{n}", String(n));
  const body = attention
    ? fill(text.attention || "{n} need your attention", attention)
    : sent === 1
      ? text.sentOne || "Your saved entry was sent"
      : fill(text.sentMany || "{n} saved entries were sent", sent);
  await self.registration.showNotification(text.title || "pOS", {
    body,
    tag: "pos-outbox",
    icon: "/icons/icon-192.png",
    badge: "/icons/monochrome-512.png",
    data: { url: attention ? "/outbox" : "/" },
  });
}

async function outboxSync(lastChance) {
  const result = self.navigator.locks ? await self.navigator.locks.request(OUTBOX.lock, outboxRun) : await outboxRun();
  try {
    const ch = new BroadcastChannel(OUTBOX.channel);
    ch.postMessage({ type: "changed", sent: result.sent, from: "sw" });
    ch.close();
  } catch {}
  await outboxNotify(result).catch(() => {});
  if (result.pending && !lastChance) throw new Error(`${result.pending} outbox entries still waiting`);
}

self.addEventListener("sync", (event) => {
  if (event.tag === OUTBOX.syncTag) event.waitUntil(outboxSync(event.lastChance));
});

self.addEventListener("periodicsync", (event) => {
  if (event.tag === OUTBOX.periodicTag) event.waitUntil(outboxSync(true).catch(() => {}));
});
