(function () {
  const nav = document.getElementById("memoryNav");
  if (!nav) return;

  const localKey = "novaSavedMemories";
  const autoKey = "novaAutomaticMemory";
  let activeUser = null;
  let panel = null;
  let memories = [];\n  let resolveAuthReady;\n  let authResolved = false;\n  const authReady = new Promise(resolve => { resolveAuthReady = resolve; });

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    }[ch]));
  }

  function automaticMemoryEnabled() {
    return localStorage.getItem(autoKey) !== "off";
  }

  function localMemories() {
    try {
      const value = JSON.parse(localStorage.getItem(localKey) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocal() {
    localStorage.setItem(localKey, JSON.stringify(memories));
  }

  function memoryCollection() {
    return firebase.firestore().collection("users").doc(activeUser.uid).collection("memories");
  }

  async function loadMemories() {
    if (window.firebase && firebase.auth && !authResolved) await authReady;
    if (!activeUser || !window.firebase || !firebase.firestore) {
      memories = localMemories();
      return;
    }
    try {
      const snapshot = await memoryCollection().orderBy("updatedAt", "desc").get();
      memories = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
      console.warn("NOVA cloud memories unavailable; using this device's memories:", error);
      memories = localMemories();
    }
  }

  function renderList() {
    if (!panel) return;
    const list = panel.querySelector("#novaMemoryList");
    if (!list) return;
    if (!memories.length) {
      list.innerHTML = '<p class="memory-empty">No saved memories yet. Add a useful detail NOVA should remember.</p>';
      return;
    }
    list.innerHTML = memories.map(item => {
      const date = item.updatedAt && item.updatedAt.toDate
        ? item.updatedAt.toDate().toLocaleDateString()
        : (item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : "Saved");
      return `<article class="memory-item" data-memory-id="${escapeText(item.id)}">
        <p class="memory-text">${escapeText(item.text)}</p>
        <small>Saved · ${escapeText(date)}</small>
        <div class="memory-item-actions">
          <button type="button" class="edit-memory">Edit</button>
          <button type="button" class="delete-memory">Delete</button>
        </div>
      </article>`;
    }).join("");
  }

  async function refresh() {
    if (!panel) return;
    const list = panel.querySelector("#novaMemoryList");
    if (list) list.innerHTML = '<p class="memory-empty">Loading saved memories...</p>';
    try {
      await loadMemories();
      renderList();
      const mode = panel.querySelector("#novaMemoryMode");
      if (mode) mode.textContent = activeUser
        ? "Signed in: memories are stored privately in your NOVA account."
        : "Guest mode: memories are stored only on this device.";
      const toggle = panel.querySelector("#novaAutoMemoryToggle");
      if (toggle) toggle.checked = automaticMemoryEnabled();
    } catch (error) {
      console.error("NOVA memory load failed:", error);
      if (list) list.innerHTML = '<p class="memory-empty">Could not load memories. Please try again.</p>';
    }
  }

  async function persistMemory(text, id) {
    const now = new Date().toISOString();
    if (activeUser) {
      const ref = id ? memoryCollection().doc(id) : memoryCollection().doc();
      await ref.set({
        text,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        ...(id ? {} : { createdAt: firebase.firestore.FieldValue.serverTimestamp() })
      }, { merge: true });
    } else {
      if (id) {
        const item = memories.find(memory => memory.id === id);
        if (item) { item.text = text; item.updatedAt = now; }
      } else {
        memories.unshift({ id: "local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), text, updatedAt: now });
      }
      saveLocal();
    }
    await refresh();
  }

  async function saveAutomaticMemory(text) {
    if (!automaticMemoryEnabled() || typeof text !== "string") return false;
    const clean = text.trim();
    if (clean.length < 8 || clean.length > 250) return false;
    await loadMemories();
    const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const candidate = normalize(clean);
    if (memories.some(item => normalize(item.text) === candidate)) return false;
    await persistMemory(clean, null);
    return true;
  }

  async function deleteMemory(id) {
    if (activeUser) await memoryCollection().doc(id).delete();
    else {
      memories = memories.filter(item => item.id !== id);
      saveLocal();
    }
    await refresh();
  }

  async function clearMemories() {
    if (!confirm("Delete all saved NOVA memories? This cannot be undone.")) return;
    if (activeUser) {
      const snapshot = await memoryCollection().get();
      const batch = firebase.firestore().batch();
      snapshot.docs.forEach(doc => batch.delete(doc.ref));
      if (!snapshot.empty) await batch.commit();
    } else {
      memories = [];
      saveLocal();
    }
    await refresh();
  }

  function openPanel() {
    document.querySelectorAll(".nova-panel").forEach(item => item.remove());
    panel = document.createElement("section");
    panel.className = "nova-panel";
    panel.innerHTML = `
      <div class="nova-panel-box">
        <h2>🧠 NOVA Memory</h2>
        <p class="memory-intro">Save useful details you want NOVA to remember, such as your preferences, goals, or ongoing projects. You can edit or delete them whenever you want.</p>
        <p class="memory-mode" id="novaMemoryMode"></p>
        <label class="setting-row memory-auto-row">
          <span>✨ Automatic Memory <small>Save useful preferences and goals from your messages. Sensitive details are excluded.</small></span>
          <input type="checkbox" id="novaAutoMemoryToggle" ${automaticMemoryEnabled() ? "checked" : ""}>
        </label>
        <form class="memory-form" id="novaMemoryForm">
          <textarea id="novaMemoryInput" maxlength="500" placeholder="Example: I prefer step-by-step instructions." required></textarea>
          <button type="submit">＋ Save memory</button>
        </form>
        <div class="memory-list" id="novaMemoryList"></div>
        <button type="button" class="memory-clear" id="clearNovaMemories">Delete all memories</button>
        <button type="button" class="panel-close" id="closeNovaMemory">Close</button>
      </div>`;
    document.querySelector(".chat").appendChild(panel);
    panel.querySelector("#novaAutoMemoryToggle").addEventListener("change", event => {
      localStorage.setItem(autoKey, event.target.checked ? "on" : "off");
    });
    panel.querySelector("#novaMemoryForm").addEventListener("submit", async event => {
      event.preventDefault();
      const input = panel.querySelector("#novaMemoryInput");
      const value = input.value.trim();
      if (!value) return;
      try {
        await persistMemory(value, null);
        input.value = "";
      } catch (error) {
        console.error("NOVA memory save failed:", error);
        alert("Could not save this memory. Please try again.");
      }
    });
    panel.querySelector("#novaMemoryList").addEventListener("click", async event => {
      const card = event.target.closest("[data-memory-id]");
      if (!card) return;
      const id = card.dataset.memoryId;
      const item = memories.find(memory => memory.id === id);
      if (!item) return;
      if (event.target.classList.contains("edit-memory")) {
        const updated = prompt("Edit this saved memory:", item.text);
        if (!updated || !updated.trim()) return;
        try { await persistMemory(updated.trim(), id); }
        catch (error) { alert("Could not update this memory. Please try again."); }
      }
      if (event.target.classList.contains("delete-memory")) {
        if (!confirm("Delete this memory?")) return;
        try { await deleteMemory(id); }
        catch (error) { alert("Could not delete this memory. Please try again."); }
      }
    });
    panel.querySelector("#clearNovaMemories").addEventListener("click", async () => {
      try { await clearMemories(); }
      catch (error) { alert("Could not clear memories. Please try again."); }
    });
    panel.querySelector("#closeNovaMemory").addEventListener("click", () => {
      panel.remove();
      panel = null;
      document.querySelectorAll(".sidebar nav a, .sidebar-bottom a").forEach(link => link.classList.remove("active"));
      document.getElementById("chatNav")?.classList.add("active");
    });
    refresh();
  }

  nav.addEventListener("click", event => {
    event.preventDefault();
    nav.classList.add("active");
    document.querySelectorAll(".sidebar nav a, .sidebar-bottom a").forEach(link => {
      if (link !== nav) link.classList.remove("active");
    });
    openPanel();
  });

  async function getForPrompt() {
    if (!automaticMemoryEnabled()) return [];
    await loadMemories();
    return memories
      .filter(item => typeof item.text === "string" && item.text.trim())
      .slice(0, 20)
      .map(item => item.text.trim().slice(0, 250));
  }

  window.NovaMemory = {
    automaticMemoryEnabled,
    saveAutomaticMemory,
    getForPrompt
  };

  if (window.firebase && firebase.auth) {
    firebase.auth().onAuthStateChanged(user => {
      activeUser = user || null;
      authResolved = true;
      resolveAuthReady();
      if (panel) refresh();
    });
  } else {
    authResolved = true;
    resolveAuthReady();
  }
})();
