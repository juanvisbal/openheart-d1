// Heart button for an Open Heart endpoint. Drop this on the page; it finds every
// <button data-openheart="<endpoint>"> and wires it up.
//
// Click to heart, click again to unheart. The browser keeps a random visitor id
// (localStorage) that the server uses to find this browser's heart when unhearting.
(() => {
  const HEART = "❤️";

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
  };

  const visitorId = () => {
    let id = store.get("openheart-visitor");
    if (!id) {
      id = crypto.randomUUID();
      store.set("openheart-visitor", id);
    }
    return id;
  };

  const init = (button) => {
    const url = button.dataset.openheart;
    if (!url) return;

    const countEl = button.querySelector("[data-openheart-count]");
    const labelEl = button.querySelector("[data-openheart-label]");
    const storageKey = "hearted:" + url;
    const hearted = () => store.get(storageKey) === "1";

    let count = 0;
    let busy = false;

    const render = () => {
      if (countEl) countEl.textContent = count > 0 ? String(count) : "";
      button.setAttribute("aria-pressed", hearted() ? "true" : "false");
      const total = count === 1 ? "1 heart" : `${count} hearts`;
      // The visible count comes first, so voice control ("tap 3") matches the name.
      button.setAttribute("aria-label", count > 0 ? `${total}. ${hearted() ? "Remove your heart" : "Send a heart"}` : (hearted() ? "Remove your heart" : "Send a heart"));
      if (labelEl) labelEl.textContent = "";
      button.hidden = false;
    };

    const send = async (method, body) => {
      const r = await fetch(url, { method, body, headers: { "Content-Type": "text/plain;charset=UTF-8" } });
      const data = await r.json().catch(() => ({}));
      return { status: r.status, count: Number(data[HEART]) || 0 };
    };

    fetch(url, { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : {}))
      .then((counts) => { count = Number(counts[HEART]) || 0; render(); })
      .catch(() => {});

    button.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      const unheart = hearted();
      // Optimistic update; corrected by the server's count below.
      store.set(storageKey, unheart ? null : "1");
      count = Math.max(count + (unheart ? -1 : 1), 0);
      render();
      try {
        const r = unheart ? await send("DELETE", visitorId()) : await send("POST", HEART + "\n" + visitorId());
        // 409 = already hearted from this browser; 429 = daily limit from this network.
        if (!unheart && r.status === 429) store.set(storageKey, null);
        count = r.count;
      } catch { /* offline: keep the optimistic state */ }
      busy = false;
      render();
    });
  };

  for (const button of document.querySelectorAll("[data-openheart]")) init(button);
})();
