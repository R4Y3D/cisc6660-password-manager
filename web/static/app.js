(() => {
  "use strict";

  // Fallback for <dialog closedby="any"> when unsupported
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && isOutside(e, dialog)) {
          dialog.close();
        }
      });
    }
  }

  const $ = (id) => document.getElementById(id);

  function el(tag, attrs = {}, text = "") {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k.startsWith("data-")) node.setAttribute(k, v);
      else node[k] = v;
    }
    if (text !== "") node.textContent = text;
    return node;
  }

  function showStatus(message, kind = "info") {
    const banner = $("status-banner");
    banner.textContent = message;
    banner.dataset.kind = kind;
    banner.hidden = false;
  }

  function clearStatus() {
    const banner = $("status-banner");
    banner.hidden = true;
    banner.textContent = "";
  }

  async function apiFetch(url, options = {}) {
    const opts = {
      headers: { "Content-Type": "application/json" },
      ...options,
    };
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && data.locked) {
        applySessionState({ unlocked: false });
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  // Theme radio selector synced to <meta name="color-scheme">
  const themeMeta = document.querySelector('meta[name="color-scheme"]');
  const themeRadios = Array.from(document.querySelectorAll('input[name="theme"]'));

  function syncThemeRadios(value) {
    for (const r of themeRadios) {
      r.checked = r.value === value;
    }
  }

  syncThemeRadios(themeMeta.content || "light dark");

  for (const radio of themeRadios) {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      themeMeta.content = radio.value;
      try {
        if (radio.value === "light dark") localStorage.removeItem("color-scheme");
        else localStorage.setItem("color-scheme", radio.value);
      } catch {
        // Ignore if storage blocked
      }
    });
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "color-scheme") {
      const next = e.newValue === "light" || e.newValue === "dark" ? e.newValue : "light dark";
      themeMeta.content = next;
      syncThemeRadios(next);
    }
  });

  // Reusable accessible tablist setup
  function initTablist(tabListSelector, getPanelForTab) {
    const tabs = Array.from(document.querySelectorAll(tabListSelector));
    function select(target) {
      for (const tab of tabs) {
        const active = tab === target;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        const panel = getPanelForTab(tab);
        if (panel) panel.hidden = !active;
      }
    }
    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (e) => {
        let next = null;
        if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
        else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        if (next !== null) {
          e.preventDefault();
          tabs[next].focus();
          select(tabs[next]);
        }
      });
    });
  }

  const mainPanels = { "tab-vault": $("panel-vault"), "tab-curtain": $("panel-curtain") };
  initTablist('.primary-nav > [role="tab"]', (tab) => mainPanels[tab.id]);
  initTablist('.demo-nav > [role="tab"]', (tab) => $(`demo-pane-${tab.dataset.demo}`));

  // Locked screen Unlock / Create toggle
  function setAuthMode(mode) {
    const isUnlock = mode === "unlock";
    $("mode-unlock-btn").setAttribute("aria-pressed", String(isUnlock));
    $("mode-create-btn").setAttribute("aria-pressed", String(!isUnlock));
    $("unlock-form").hidden = !isUnlock;
    $("create-form").hidden = isUnlock;
    $("lock-heading").textContent = isUnlock ? "Unlock your vault" : "Create a new vault";
    $("lock-subtext").textContent = isUnlock
      ? "Enter your master password to access your saved logins."
      : "Choose a vault name and master password to start saving logins.";
    clearStatus();
  }

  $("mode-unlock-btn").addEventListener("click", () => setAuthMode("unlock"));
  $("mode-create-btn").addEventListener("click", () => setAuthMode("create"));

  // Password show/hide toggles
  for (const btn of document.querySelectorAll(".toggle-pw")) {
    btn.addEventListener("click", () => {
      const input = $(btn.dataset.target);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      btn.setAttribute("aria-pressed", String(!showing));
      btn.textContent = showing ? "Show" : "Hide";
    });
  }

  // Session state & countdown
  let sessionState = { unlocked: false, seconds_remaining: 0, vault_name: null };
  let countdownInterval = null;
  let allEntries = [];
  let activeFilter = "all"; // all | strong | review
  let selectedEntryId = null;
  let detailPwRevealed = false;

  function formatDuration(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function updateSessionBadge() {
    const badge = $("session-badge");
    const lockBtn = $("lock-btn");
    if (sessionState.unlocked) {
      badge.dataset.state = "unlocked";
      badge.textContent = `${sessionState.vault_name} · ${formatDuration(sessionState.seconds_remaining)}`;
      lockBtn.hidden = false;
    } else {
      badge.dataset.state = "locked";
      badge.textContent = "Locked";
      lockBtn.hidden = true;
    }
  }

  function applySessionState(newSession) {
    sessionState = { ...newSession };
    const unlocked = Boolean(sessionState.unlocked);
    $("vault-locked-view").hidden = unlocked;
    $("vault-unlocked-view").hidden = !unlocked;
    updateSessionBadge();

    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }

    if (unlocked) {
      if (sessionState.timeout_seconds) {
        $("timeout-select").value = String(sessionState.timeout_seconds);
      }
      countdownInterval = setInterval(async () => {
        if (sessionState.seconds_remaining > 0) {
          sessionState.seconds_remaining -= 1;
          updateSessionBadge();
        }
        if (sessionState.seconds_remaining <= 0) {
          clearInterval(countdownInterval);
          countdownInterval = null;
          await refreshStatus();
          showStatus("Vault locked automatically due to inactivity.", "info");
        }
      }, 1000);
    } else {
      allEntries = [];
      selectedEntryId = null;
      renderMasterDetail();
    }
  }

  function populateVaultDropdowns(vaultFiles) {
    const selectUnlock = $("unlock-vault-select");
    const selectCurtain = $("curtain-vault-select");
    const prevUnlock = selectUnlock.value;
    const prevCurtain = selectCurtain.value;

    selectUnlock.textContent = "";
    selectCurtain.textContent = "";

    if (vaultFiles.length === 0) {
      selectUnlock.appendChild(el("option", { value: "" }, "No vaults found - create one first"));
      selectCurtain.appendChild(el("option", { value: "" }, "No .vault files on disk yet"));
    } else {
      for (const name of vaultFiles) {
        selectUnlock.appendChild(el("option", { value: name }, name));
        selectCurtain.appendChild(el("option", { value: name }, name));
      }
      if (prevUnlock && vaultFiles.includes(prevUnlock)) selectUnlock.value = prevUnlock;
      if (prevCurtain && vaultFiles.includes(prevCurtain)) selectCurtain.value = prevCurtain;
    }
  }

  async function refreshStatus() {
    const data = await apiFetch("/api/status");
    populateVaultDropdowns(data.vaults);
    applySessionState(data.session);
    if (data.session.unlocked) {
      await loadEntries($("search-input").value);
    }
  }

  // Clipboard copy with 15s auto-clear
  let clipboardTimer = null;
  let clipboardInterval = null;

  async function copySecretWithAutoClear(text, label = "Password") {
    const pill = $("clipboard-status");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      showStatus("Clipboard blocked by browser. Use Show to copy manually.", "error");
      return;
    }

    if (clipboardTimer) clearTimeout(clipboardTimer);
    if (clipboardInterval) clearInterval(clipboardInterval);

    let secondsLeft = 15;
    pill.hidden = false;
    pill.textContent = `${label} copied (clearing in ${secondsLeft}s)`;

    clipboardInterval = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        pill.textContent = `${label} copied (clearing in ${secondsLeft}s)`;
      }
    }, 1000);

    clipboardTimer = setTimeout(async () => {
      clearInterval(clipboardInterval);
      clipboardInterval = null;
      try {
        await navigator.clipboard.writeText("");
        pill.textContent = "Clipboard cleared.";
      } catch {
        pill.textContent = "Clipboard timer expired.";
      }
      setTimeout(() => {
        pill.hidden = true;
      }, 2500);
    }, 15000);
  }

  // Master-Detail Vault Rendering
  function getFilteredEntries() {
    if (activeFilter === "strong") {
      return allEntries.filter((e) => e.strength === "strong");
    }
    if (activeFilter === "review") {
      return allEntries.filter((e) => e.strength !== "strong");
    }
    return allEntries;
  }

  function updateSidebarCounts() {
    const strongCount = allEntries.filter((e) => e.strength === "strong").length;
    const reviewCount = allEntries.length - strongCount;
    $("count-all").textContent = String(allEntries.length);
    $("count-strong").textContent = String(strongCount);
    $("count-review").textContent = String(reviewCount);
  }

  function renderDetailPane(entry) {
    const placeholder = $("detail-placeholder");
    const content = $("detail-content");

    if (!entry) {
      placeholder.hidden = false;
      content.hidden = true;
      return;
    }

    placeholder.hidden = true;
    content.hidden = false;
    detailPwRevealed = false;

    const initial = (entry.site || "?").trim().charAt(0).toUpperCase() || "?";
    $("detail-avatar").textContent = initial;
    $("detail-site").textContent = entry.site;
    const dateStr = entry.updated_at || entry.created_at || "";
    $("detail-meta").textContent = dateStr ? `Updated ${dateStr.slice(0, 10)}` : "";

    $("detail-username").textContent = entry.username;
    $("detail-password").textContent = "••••••••••••";
    $("detail-toggle-pw").textContent = "Show";
    $("detail-toggle-pw").setAttribute("aria-pressed", "false");

    const rating = entry.strength || "strong";
    const problems = entry.strength_problems || [];
    $("detail-health-pill").textContent = rating;
    $("detail-health-pill").dataset.rating = rating;
    $("detail-health-text").textContent =
      rating === "strong"
        ? "Strong password (12+ chars with good variety)."
        : problems.join(" ") || "Consider generating a stronger password.";

    $("detail-notes").textContent = entry.notes || "No notes";
  }

  function renderMasterDetail() {
    updateSidebarCounts();

    const emptyBox = $("empty-vault-state");
    const grid = $("master-detail-grid");
    const listEl = $("items-list");
    const noMatch = $("no-match-msg");
    const searchVal = $("search-input").value.trim();

    if (allEntries.length === 0 && !searchVal) {
      emptyBox.hidden = false;
      grid.hidden = true;
      return;
    }

    emptyBox.hidden = true;
    grid.hidden = false;

    const visible = getFilteredEntries();
    listEl.textContent = "";

    if (visible.length === 0) {
      noMatch.hidden = false;
      renderDetailPane(null);
      return;
    }

    noMatch.hidden = true;

    if (!visible.some((e) => e.id === selectedEntryId)) {
      selectedEntryId = visible[0].id;
    }

    let selectedObj = null;
    for (const entry of visible) {
      if (entry.id === selectedEntryId) selectedObj = entry;

      const li = el("li");
      const btn = el("button", {
        type: "button",
        class: "item-row",
        ...(entry.id === selectedEntryId ? { "aria-current": "true" } : {}),
      });

      const avatar = el("span", { class: "site-avatar", "aria-hidden": "true" }, (entry.site || "?").charAt(0).toUpperCase());
      const textWrap = el("span", { class: "item-text" });
      textWrap.appendChild(el("span", { class: "item-site" }, entry.site));
      textWrap.appendChild(el("span", { class: "item-user" }, entry.username));
      const dot = el("span", {
        class: "health-dot",
        "data-rating": entry.strength || "strong",
        title: `Password strength: ${entry.strength || "strong"}`,
      });

      btn.append(avatar, textWrap, dot);
      btn.addEventListener("click", () => {
        selectedEntryId = entry.id;
        renderMasterDetail();
      });

      li.appendChild(btn);
      listEl.appendChild(li);
    }

    renderDetailPane(selectedObj);
  }

  async function loadEntries(query = "") {
    const url = query ? `/api/entries?q=${encodeURIComponent(query)}` : "/api/entries";
    const data = await apiFetch(url);
    applySessionState(data.session);
    allEntries = data.entries;
    renderMasterDetail();
  }

  // Sidebar filter buttons
  for (const btn of document.querySelectorAll(".nav-filter[data-filter]")) {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.filter;
      for (const b of document.querySelectorAll(".nav-filter[data-filter]")) {
        b.setAttribute("aria-pressed", String(b === btn));
      }
      renderMasterDetail();
    });
  }

  // Detail Panel actions
  $("detail-copy-user").addEventListener("click", () => {
    const entry = allEntries.find((e) => e.id === selectedEntryId);
    if (entry) copySecretWithAutoClear(entry.username, "Username");
  });

  $("detail-toggle-pw").addEventListener("click", () => {
    const entry = allEntries.find((e) => e.id === selectedEntryId);
    if (!entry) return;
    detailPwRevealed = !detailPwRevealed;
    $("detail-password").textContent = detailPwRevealed ? entry.password : "••••••••••••";
    $("detail-toggle-pw").textContent = detailPwRevealed ? "Hide" : "Show";
    $("detail-toggle-pw").setAttribute("aria-pressed", String(detailPwRevealed));
  });

  $("detail-copy-pw").addEventListener("click", () => {
    const entry = allEntries.find((e) => e.id === selectedEntryId);
    if (entry) copySecretWithAutoClear(entry.password, "Password");
  });

  // Delete confirmation modal
  let pendingDeleteEntry = null;
  const deleteDialog = $("delete-dialog");

  $("detail-delete-btn").addEventListener("click", () => {
    const entry = allEntries.find((e) => e.id === selectedEntryId);
    if (!entry) return;
    pendingDeleteEntry = entry;
    $("delete-dialog-desc").textContent = `Permanently delete "${entry.site}" (${entry.username}) from your vault?`;
    deleteDialog.showModal();
  });

  deleteDialog.addEventListener("close", async () => {
    const action = deleteDialog.returnValue;
    deleteDialog.returnValue = "";
    const target = pendingDeleteEntry;
    pendingDeleteEntry = null;

    if (action === "confirm" && target) {
      try {
        const res = await apiFetch(`/api/entries/${encodeURIComponent(target.id)}`, { method: "DELETE" });
        applySessionState(res.session);
        await loadEntries($("search-input").value);
        showStatus(`Deleted login for ${target.site}.`, "success");
      } catch (err) {
        showStatus(err.message, "error");
      }
    }
  });

  // Add / Edit Login Modal
  const entryDialog = $("entry-dialog");

  function openEntryModal(entryToEdit = null) {
    $("entry-form").reset();
    $("entry-error").hidden = true;
    const pwInput = $("entry-password");
    pwInput.type = "password";
    const toggle = document.querySelector('[data-target="entry-password"]');
    if (toggle) {
      toggle.textContent = "Show";
      toggle.setAttribute("aria-pressed", "false");
    }

    if (entryToEdit) {
      $("entry-dialog-title").textContent = "Edit Login";
      $("entry-submit-btn").textContent = "Save Changes";
      $("entry-edit-id").value = entryToEdit.id;
      $("entry-site").value = entryToEdit.site;
      $("entry-username").value = entryToEdit.username;
      $("entry-password").value = entryToEdit.password;
      $("entry-notes").value = entryToEdit.notes || "";
      $("entry-pw-strength").textContent = `Strength: ${entryToEdit.strength || "-"}`;
      $("entry-pw-strength").dataset.rating = entryToEdit.strength || "none";
    } else {
      $("entry-dialog-title").textContent = "Add Login";
      $("entry-submit-btn").textContent = "Save Login";
      $("entry-edit-id").value = "";
      $("entry-pw-strength").textContent = "Strength: -";
      $("entry-pw-strength").dataset.rating = "none";
    }
    entryDialog.showModal();
  }

  $("open-add-btn").addEventListener("click", () => openEntryModal(null));
  $("empty-add-btn").addEventListener("click", () => openEntryModal(null));
  $("detail-edit-btn").addEventListener("click", () => {
    const entry = allEntries.find((e) => e.id === selectedEntryId);
    if (entry) openEntryModal(entry);
  });
  $("entry-cancel-btn").addEventListener("click", () => entryDialog.close());
  $("entry-cancel-x").addEventListener("click", () => entryDialog.close());

  $("entry-password").addEventListener("blur", async () => {
    const pw = $("entry-password").value;
    const pill = $("entry-pw-strength");
    if (!pw) {
      pill.textContent = "Strength: -";
      pill.dataset.rating = "none";
      return;
    }
    const res = await apiFetch("/api/password/strength", {
      method: "POST",
      body: JSON.stringify({ password: pw }),
    });
    pill.textContent = `Strength: ${res.rating}`;
    pill.dataset.rating = res.rating;
  });

  $("generate-pw-btn").addEventListener("click", async () => {
    try {
      const length = Number($("gen-length").value) || 20;
      const res = await apiFetch("/api/password/generate", {
        method: "POST",
        body: JSON.stringify({ length }),
      });
      const input = $("entry-password");
      input.value = res.password;
      input.type = "text";
      const toggle = document.querySelector('[data-target="entry-password"]');
      if (toggle) {
        toggle.textContent = "Hide";
        toggle.setAttribute("aria-pressed", "true");
      }
      const pill = $("entry-pw-strength");
      pill.textContent = `Strength: ${res.rating}`;
      pill.dataset.rating = res.rating;
    } catch (err) {
      $("entry-error").textContent = err.message;
      $("entry-error").hidden = false;
    }
  });

  $("entry-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("entry-error");
    errEl.hidden = true;
    const editId = $("entry-edit-id").value;
    const payload = {
      site: $("entry-site").value,
      username: $("entry-username").value,
      password: $("entry-password").value,
      notes: $("entry-notes").value,
    };

    try {
      const url = editId ? `/api/entries/${encodeURIComponent(editId)}` : "/api/entries";
      const method = editId ? "PUT" : "POST";
      const res = await apiFetch(url, { method, body: JSON.stringify(payload) });
      entryDialog.close();
      selectedEntryId = res.entry.id;
      applySessionState(res.session);
      await loadEntries($("search-input").value);
      showStatus(editId ? `Updated login for ${res.entry.site}.` : `Saved login for ${res.entry.site}.`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  // Standalone Password Generator Modal
  const genDialog = $("gen-dialog");
  const genRange = $("standalone-gen-range");

  async function refreshStandaloneGen() {
    const length = Number(genRange.value) || 20;
    $("standalone-gen-len-label").textContent = String(length);
    const res = await apiFetch("/api/password/generate", {
      method: "POST",
      body: JSON.stringify({ length }),
    });
    $("standalone-gen-pw").textContent = res.password;
    $("standalone-gen-rating").textContent = res.rating;
    $("standalone-gen-rating").dataset.rating = res.rating;
  }

  $("open-gen-btn").addEventListener("click", async () => {
    await refreshStandaloneGen();
    genDialog.showModal();
  });
  $("gen-close-btn").addEventListener("click", () => genDialog.close());
  genRange.addEventListener("input", () => {
    $("standalone-gen-len-label").textContent = genRange.value;
    if (!CSS.supports("accent-color", "auto")) {
      const pct = ((Number(genRange.value) - 12) / (48 - 12)) * 100;
      genRange.style.setProperty("--progress", `${pct}%`);
    }
  });
  genRange.addEventListener("change", () => refreshStandaloneGen().catch(() => {}));
  $("standalone-gen-refresh").addEventListener("click", () => refreshStandaloneGen().catch(() => {}));
  $("standalone-gen-copy").addEventListener("click", () => {
    const pw = $("standalone-gen-pw").textContent;
    if (pw && pw !== "-") {
      genDialog.close();
      copySecretWithAutoClear(pw, "Generated password");
    }
  });

  // Security Settings Modal (Auto-lock + Change Master Password)
  const settingsDialog = $("settings-dialog");
  $("open-settings-btn").addEventListener("click", () => {
    $("rekey-form").reset();
    $("rekey-error").hidden = true;
    settingsDialog.showModal();
  });
  $("settings-close-btn").addEventListener("click", () => settingsDialog.close());

  $("timeout-select").addEventListener("change", async () => {
    try {
      const res = await apiFetch("/api/vault/timeout", {
        method: "POST",
        body: JSON.stringify({ timeout_seconds: Number($("timeout-select").value) }),
      });
      applySessionState(res.session);
      showStatus("Auto-lock timer updated.", "success");
    } catch (err) {
      showStatus(err.message, "error");
    }
  });

  $("rekey-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("rekey-error");
    errEl.hidden = true;
    try {
      const res = await apiFetch("/api/vault/change-password", {
        method: "POST",
        body: JSON.stringify({
          old_password: $("rekey-old").value,
          new_password: $("rekey-new").value,
        }),
      });
      $("rekey-form").reset();
      settingsDialog.close();
      applySessionState(res.session);
      showStatus(`Master password updated (${res.reencrypted_entries} logins re-locked with new salt).`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  // Unlock / Create / Lock / Search
  $("refresh-vaults-btn").addEventListener("click", () => refreshStatus().catch((e) => showStatus(e.message, "error")));

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearStatus();
    const vault_name = $("unlock-vault-select").value;
    const master_password = $("unlock-password").value;
    if (!vault_name) {
      showStatus("Create a new vault first, or select an existing one.", "error");
      return;
    }
    try {
      const data = await apiFetch("/api/vault/unlock", {
        method: "POST",
        body: JSON.stringify({ vault_name, master_password }),
      });
      $("unlock-form").reset();
      await refreshStatus();
      applySessionState(data.session);
      allEntries = data.entries;
      renderMasterDetail();
      showStatus(`Unlocked ${data.session.vault_name}.`, "success");
    } catch (err) {
      showStatus(err.message, "error");
    }
  });

  $("create-password").addEventListener("blur", async () => {
    const pw = $("create-password").value;
    if (!pw) return;
    try {
      const res = await apiFetch("/api/password/strength", {
        method: "POST",
        body: JSON.stringify({ password: pw }),
      });
      const detail = res.problems.length ? ` (${res.problems.join(" ")})` : "";
      $("create-pw-strength").textContent = `Strength: ${res.rating}${detail}`;
    } catch {
      // ignore
    }
  });

  $("create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearStatus();
    const vault_name = $("create-vault-name").value.trim();
    const master_password = $("create-password").value;
    try {
      const data = await apiFetch("/api/vault/create", {
        method: "POST",
        body: JSON.stringify({ vault_name, master_password }),
      });
      $("create-form").reset();
      $("create-pw-strength").textContent = "Make it memorable and strong (12+ characters recommended).";
      await refreshStatus();
      applySessionState(data.session);
      allEntries = [];
      renderMasterDetail();
      showStatus(`Created and unlocked ${data.session.vault_name}.`, "success");
    } catch (err) {
      showStatus(err.message, "error");
    }
  });

  $("lock-btn").addEventListener("click", async () => {
    await apiFetch("/api/vault/lock", { method: "POST" });
    applySessionState({ unlocked: false });
    showStatus("Vault locked. Encryption key wiped from memory.", "info");
  });

  $("search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadEntries($("search-input").value).catch((err) => showStatus(err.message, "error"));
  });

  $("search-input").addEventListener("input", () => {
    loadEntries($("search-input").value).catch((err) => showStatus(err.message, "error"));
  });

  // =========================================================
  // BEHIND THE CURTAIN DEMOS
  // =========================================================
  function buildKvTable(obj, hexKeys = new Set()) {
    const tbl = el("table", { class: "kv-table" });
    const tbody = el("tbody");
    for (const [k, v] of Object.entries(obj)) {
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, k));
      const tdClass = hexKeys.has(k) ? "pw-mono hex-wrap" : "pw-mono";
      tr.appendChild(el("td", { class: tdClass }, String(v)));
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    return tbl;
  }

  function buildCallout(title, bodyText, tone = "neutral") {
    const box = el("div", { class: "result-callout", "data-tone": tone });
    box.appendChild(el("h3", {}, title));
    box.appendChild(el("p", {}, bodyText));
    return box;
  }

  function buildTechDetails(summaryLabel, contentNode) {
    const det = el("details", { class: "sub-details" });
    det.appendChild(el("summary", {}, summaryLabel));
    det.appendChild(contentNode);
    return det;
  }

  // Demo 1: Raw Vault File on Disk
  $("demo-raw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-raw-output");
    const name = $("curtain-vault-select").value;
    if (!name) {
      out.textContent = "No .vault files exist yet. Create a vault on the Vault tab first.";
      return;
    }
    out.textContent = "Reading encrypted file from disk...";
    try {
      const res = await apiFetch(`/api/vault/raw?vault_name=${encodeURIComponent(name)}`);
      out.textContent = "";
      out.appendChild(
        buildCallout(
          `On-Disk File: ${res.vault_name}`,
          `Contains version ${res.raw.version}, KDF ${res.raw.kdf} (${res.raw.iterations.toLocaleString()} rounds), 16-byte salt, 12-byte nonce, and unreadable AES-GCM ciphertext + 16-byte tag.`,
          "good"
        )
      );
      out.appendChild(el("pre", { class: "code-block" }, res.raw_text));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  // Demo 2: Step-by-Step Pipeline
  const PLAIN_STEP_NOTES = {
    1: "Your login starts as normal readable JSON bytes before any cryptography runs.",
    2: "A random 16-byte salt is created so this vault derives its own unique key.",
    3: "PBKDF2 mixes the master password and salt 600,000 times to slow down brute-force attackers, outputting a 256-bit key.",
    4: "AES-256-GCM picks a fresh 12-byte nonce, encrypts the JSON into ciphertext, and appends a 16-byte authentication tag.",
    5: "On unlock, AES-GCM verifies the 16-byte tag first. Because nothing changed, the original plaintext is recovered.",
  };

  let steppedMilestones = [];
  let steppedIndex = 0;

  function renderMilestone(container, m) {
    const card = el("div", { class: "milestone-card" });
    card.appendChild(el("h3", {}, `Step ${m.step}: ${m.title}`));
    card.appendChild(el("p", { class: "milestone-note" }, PLAIN_STEP_NOTES[m.step] || ""));
    card.appendChild(
      buildTechDetails(
        "Inspect raw hex / base64 values",
        buildKvTable(
          m.details,
          new Set(["plaintext_hex", "salt_hex", "salt_b64", "derived_key_hex", "derived_key_b64", "nonce_hex", "nonce_b64", "ciphertext_body_hex", "auth_tag_hex", "auth_tag_b64"])
        )
      )
    );
    container.appendChild(card);
  }

  async function fetchDebugDemo() {
    return apiFetch("/api/demos/debug", {
      method: "POST",
      body: JSON.stringify({
        master_password: $("demo-master").value,
        site: $("demo-site").value,
        username: $("demo-user").value,
        password: $("demo-pw").value,
      }),
    });
  }

  $("demo-debug-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-debug-output");
    $("demo-next-step-btn").hidden = true;
    out.textContent = "Running encryption pipeline...";
    try {
      const data = await fetchDebugDemo();
      out.textContent = "";
      for (const m of data.milestones) {
        renderMilestone(out, m);
      }
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-step-btn").addEventListener("click", async () => {
    const out = $("demo-debug-output");
    const nextBtn = $("demo-next-step-btn");
    out.textContent = "Preparing milestones...";
    try {
      const data = await fetchDebugDemo();
      steppedMilestones = data.milestones;
      steppedIndex = 0;
      out.textContent = "";
      renderMilestone(out, steppedMilestones[0]);
      steppedIndex = 1;
      nextBtn.hidden = steppedIndex >= steppedMilestones.length;
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-next-step-btn").addEventListener("click", () => {
    const out = $("demo-debug-output");
    if (steppedIndex < steppedMilestones.length) {
      renderMilestone(out, steppedMilestones[steppedIndex]);
      steppedIndex += 1;
    }
    if (steppedIndex >= steppedMilestones.length) {
      $("demo-next-step-btn").hidden = true;
    }
  });

  // Demo 3: Salt Isolation
  $("demo-salt-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-salt-output");
    out.textContent = "Deriving keys for Vault A and Vault B...";
    try {
      const res = await apiFetch("/api/demos/salt", {
        method: "POST",
        body: JSON.stringify({ master_password: $("salt-demo-pw").value }),
      });
      out.textContent = "";

      const ok = res.comparisons.derived_keys_differ && res.comparisons.salts_differ;
      out.appendChild(
        buildCallout(
          ok ? "Proven: Identical Password -> Completely Different Derived Keys" : "Comparison Complete",
          `Both vaults used "${res.dummy_master_password}", yet independent 16-byte salts produced completely different 256-bit keys (Vault A: ${res.vault_a.derived_key_hex.slice(0, 12)}..., Vault B: ${res.vault_b.derived_key_hex.slice(0, 12)}...).`,
          ok ? "good" : "neutral"
        )
      );

      const grid = el("div", { class: "compare-grid" });
      const cardA = el("div", { class: "milestone-card" });
      cardA.appendChild(el("h3", {}, "Vault A"));
      cardA.appendChild(el("p", { class: "milestone-note" }, `Salt: ${res.vault_a.salt_hex.slice(0, 16)}...`));
      cardA.appendChild(el("p", { class: "pw-mono" }, `Key: ${res.vault_a.derived_key_hex.slice(0, 24)}...`));

      const cardB = el("div", { class: "milestone-card" });
      cardB.appendChild(el("h3", {}, "Vault B"));
      cardB.appendChild(el("p", { class: "milestone-note" }, `Salt: ${res.vault_b.salt_hex.slice(0, 16)}...`));
      cardB.appendChild(el("p", { class: "pw-mono" }, `Key: ${res.vault_b.derived_key_hex.slice(0, 24)}...`));

      grid.append(cardA, cardB);
      out.appendChild(grid);

      const fullWrap = el("div");
      fullWrap.appendChild(buildKvTable({ ...res.comparisons }));
      fullWrap.appendChild(buildKvTable(res.vault_a, new Set(["salt_hex", "derived_key_hex", "nonce_hex", "ciphertext_b64"])));
      fullWrap.appendChild(buildKvTable(res.vault_b, new Set(["salt_hex", "derived_key_hex", "nonce_hex", "ciphertext_b64"])));
      out.appendChild(buildTechDetails("Inspect full hex salts, keys, and ciphertexts", fullWrap));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  // Demo 4: Tamper Detection
  $("demo-tamper-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-tamper-output");
    out.textContent = "Flipping 1 bit and attempting decryption...";
    try {
      const res = await apiFetch("/api/demos/tamper", {
        method: "POST",
        body: JSON.stringify({ byte_index: Number($("tamper-byte-idx").value) || 0 }),
      });
      out.textContent = "";
      out.appendChild(
        buildCallout(
          res.tamper_detected ? "Tampering Caught: Vault Rejected Before Displaying Data" : "Tamper Not Detected",
          `Byte #${res.tampered_byte_index} changed from ${res.original_byte_hex} to ${res.tampered_byte_hex} inside a ${res.ciphertext_total_bytes}-byte encrypted payload. AES-GCM tag verification failed immediately.`,
          res.tamper_detected ? "alert" : "good"
        )
      );
      out.appendChild(buildTechDetails("Inspect technical tamper report", buildKvTable(res)));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  // Demo 5: Bounded Guessing
  $("demo-brute-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-brute-output");
    out.textContent = "Running bounded dictionary test...";
    try {
      const res = await apiFetch("/api/demos/brute-force", {
        method: "POST",
        body: JSON.stringify({ iterations: Number($("brute-iters").value) || 50000 }),
      });
      out.textContent = "";

      out.appendChild(
        buildCallout(
          "Throughput Report",
          `Weak password ('${res.weak_vault.matched_password}') was cracked in ${res.weak_vault.guesses_tried} guesses (${res.weak_vault.elapsed_seconds}s). Strong 20-char random password resisted all ${res.wordlist_size} guesses. At 600,000 PBKDF2 iterations, throughput projects to ~${res.projected_production_guesses_per_second} guesses/sec.`,
          "good"
        )
      );

      const grid = el("div", { class: "compare-grid" });
      const weakCard = el("div", { class: "milestone-card" });
      weakCard.appendChild(el("h3", {}, "Weak Vault ('letmein')"));
      weakCard.appendChild(el("p", { class: "milestone-note" }, `Cracked in ${res.weak_vault.guesses_tried} guesses (${res.weak_vault.guesses_per_second} guesses/sec).`));

      const strongCard = el("div", { class: "milestone-card" });
      strongCard.appendChild(el("h3", {}, "Strong Vault (20-char random)"));
      strongCard.appendChild(el("p", { class: "milestone-note" }, `Uncracked after ${res.strong_vault.guesses_tried} guesses (${res.strong_vault.guesses_per_second} guesses/sec).`));

      grid.append(weakCard, strongCard);
      out.appendChild(grid);

      const detailsWrap = el("div");
      detailsWrap.appendChild(buildKvTable({
        test_iterations: res.test_iterations,
        production_iterations: res.production_iterations,
        projected_production_guesses_per_second: res.projected_production_guesses_per_second,
      }));
      detailsWrap.appendChild(buildKvTable(res.weak_vault));
      detailsWrap.appendChild(buildKvTable(res.strong_vault));
      out.appendChild(buildTechDetails("Inspect full guessing metrics", detailsWrap));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  // Demo 6: Benchmark
  $("demo-bench-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-bench-output");
    out.textContent = "Benchmarking PBKDF2 and AES-256-GCM...";
    try {
      const res = await apiFetch("/api/demos/benchmark", {
        method: "POST",
        body: JSON.stringify({ cipher_rounds: Number($("bench-rounds").value) || 50 }),
      });
      out.textContent = "";
      out.appendChild(
        buildCallout(
          "Benchmark Summary",
          `Unlock (600,000 PBKDF2 rounds) averages ${res.kdf_ms.avg} ms. Locking/unlocking ${res.payload_bytes} bytes with AES-256-GCM averages ${res.aes_gcm_encrypt_ms.avg} ms (encrypt) and ${res.aes_gcm_decrypt_ms.avg} ms (decrypt).`,
          "good"
        )
      );
      out.appendChild(
        buildTechDetails(
          "Inspect detailed benchmark timings",
          buildKvTable({
            payload_bytes: res.payload_bytes,
            kdf_iterations: res.kdf_iterations,
            kdf_avg_ms: `${res.kdf_ms.avg} ms (min ${res.kdf_ms.min}, max ${res.kdf_ms.max})`,
            aes_gcm_encrypt_avg_ms: `${res.aes_gcm_encrypt_ms.avg} ms (min ${res.aes_gcm_encrypt_ms.min}, max ${res.aes_gcm_encrypt_ms.max})`,
            aes_gcm_decrypt_avg_ms: `${res.aes_gcm_decrypt_ms.avg} ms (min ${res.aes_gcm_decrypt_ms.min}, max ${res.aes_gcm_decrypt_ms.max})`,
          })
        )
      );
    } catch (err) {
      out.textContent = err.message;
    }
  });

  refreshStatus().catch((err) => showStatus(err.message, "error"));
})();
