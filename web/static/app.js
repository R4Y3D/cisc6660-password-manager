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
        // Ignore if storage is disabled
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

  const mainPanels = { "tab-vault": $("panel-vault"), "tab-demos": $("panel-demos") };
  initTablist('.tablist > [role="tab"]', (tab) => mainPanels[tab.id]);

  initTablist('.demo-nav > [role="tab"]', (tab) => $(`demo-pane-${tab.dataset.demo}`));

  // Locked screen Unlock / Create mode toggle
  function setAuthMode(mode) {
    const isUnlock = mode === "unlock";
    $("mode-unlock-btn").setAttribute("aria-pressed", String(isUnlock));
    $("mode-create-btn").setAttribute("aria-pressed", String(!isUnlock));
    $("pane-unlock").hidden = !isUnlock;
    $("pane-create").hidden = isUnlock;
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
      badge.textContent = `Unlocked: ${sessionState.vault_name} (${formatDuration(sessionState.seconds_remaining)})`;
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
          showStatus("Vault locked automatically after inactivity.", "info");
        }
      }, 1000);
    } else {
      renderEntries([]);
    }
  }

  async function refreshStatus() {
    const data = await apiFetch("/api/status");
    const select = $("unlock-vault-select");
    const prev = select.value;
    select.textContent = "";

    if (data.vaults.length === 0) {
      select.appendChild(el("option", { value: "" }, "No vaults yet - switch to Create New Vault"));
    } else {
      for (const name of data.vaults) {
        select.appendChild(el("option", { value: name }, name));
      }
      if (prev && data.vaults.includes(prev)) {
        select.value = prev;
      }
    }

    applySessionState(data.session);
    if (data.session.unlocked) {
      await loadEntries($("search-input").value);
    }
  }

  // Clipboard copy with 15-second auto-clear
  let clipboardTimer = null;
  let clipboardInterval = null;

  async function copyPasswordWithAutoClear(password) {
    const pill = $("clipboard-status");
    try {
      await navigator.clipboard.writeText(password);
    } catch {
      showStatus("Clipboard blocked by browser. Click Show to copy manually.", "error");
      return;
    }

    if (clipboardTimer) clearTimeout(clipboardTimer);
    if (clipboardInterval) clearInterval(clipboardInterval);

    let secondsLeft = 15;
    pill.hidden = false;
    pill.textContent = `Copied! Auto-clearing clipboard in ${secondsLeft}s`;

    clipboardInterval = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        pill.textContent = `Copied! Auto-clearing clipboard in ${secondsLeft}s`;
      }
    }, 1000);

    clipboardTimer = setTimeout(async () => {
      clearInterval(clipboardInterval);
      clipboardInterval = null;
      try {
        await navigator.clipboard.writeText("");
        pill.textContent = "Clipboard cleared.";
      } catch {
        pill.textContent = "Clipboard timer finished.";
      }
      setTimeout(() => {
        pill.hidden = true;
      }, 2500);
    }, 15000);
  }

  // Render Entries & Empty State
  let pendingDeleteEntry = null;
  const deleteDialog = $("delete-dialog");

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
        showStatus(`Removed login for ${target.site}.`, "success");
      } catch (err) {
        showStatus(err.message, "error");
      }
    }
  });

  function renderEntries(entries) {
    const tbody = $("entries-tbody");
    const emptyBox = $("empty-vault-state");
    const tableRegion = $("entries-table-region");
    const query = $("search-input").value.trim();

    $("entries-count").textContent = String(entries.length);
    tbody.textContent = "";

    if (!entries.length && !query) {
      emptyBox.hidden = false;
      tableRegion.hidden = true;
      return;
    }

    emptyBox.hidden = true;
    tableRegion.hidden = false;

    if (!entries.length) {
      const tr = el("tr");
      tr.appendChild(el("td", { colSpan: 5 }, "No saved logins match your search."));
      tbody.appendChild(tr);
      return;
    }

    for (const entry of entries) {
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, entry.site));
      tr.appendChild(el("td", {}, entry.username));

      const pwTd = el("td");
      const pwWrap = el("div", { class: "pw-cell" });
      const pwSpan = el("span", { class: "pw-mono" }, "••••••••••••");
      let revealed = false;

      const revealBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", "aria-pressed": "false" }, "Show");
      revealBtn.addEventListener("click", () => {
        revealed = !revealed;
        pwSpan.textContent = revealed ? entry.password : "••••••••••••";
        revealBtn.textContent = revealed ? "Hide" : "Show";
        revealBtn.setAttribute("aria-pressed", String(revealed));
      });

      const copyBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm" }, "Copy");
      copyBtn.addEventListener("click", () => copyPasswordWithAutoClear(entry.password));

      pwWrap.append(pwSpan, revealBtn, copyBtn);
      pwTd.appendChild(pwWrap);
      tr.appendChild(pwTd);

      tr.appendChild(el("td", {}, entry.notes || "-"));

      const actionTd = el("td");
      const delBtn = el("button", { type: "button", class: "btn btn-danger btn-sm" }, "Delete");
      delBtn.addEventListener("click", () => {
        pendingDeleteEntry = entry;
        $("delete-dialog-desc").textContent = `Permanently delete "${entry.site}" (${entry.username}) from your vault?`;
        deleteDialog.showModal();
      });
      actionTd.appendChild(delBtn);
      tr.appendChild(actionTd);

      tbody.appendChild(tr);
    }
  }

  async function loadEntries(query = "") {
    const url = query ? `/api/entries?q=${encodeURIComponent(query)}` : "/api/entries";
    const data = await apiFetch(url);
    applySessionState(data.session);
    renderEntries(data.entries);
  }

  // Vault Unlock / Create / Lock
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
      renderEntries(data.entries);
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
      $("create-pw-strength").textContent = "Tip: Use at least 12 characters with mixed letters, numbers, and symbols.";
      await refreshStatus();
      applySessionState(data.session);
      renderEntries([]);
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

  // Helper to close Vault Options popover before opening a dialog
  function closeVaultMenu() {
    const menu = $("vault-menu");
    if (menu && typeof menu.hidePopover === "function" && menu.matches(":popover-open")) {
      menu.hidePopover();
    }
  }

  $("timeout-select").addEventListener("change", async () => {
    try {
      const res = await apiFetch("/api/vault/timeout", {
        method: "POST",
        body: JSON.stringify({ timeout_seconds: Number($("timeout-select").value) }),
      });
      applySessionState(res.session);
      closeVaultMenu();
      showStatus("Auto-lock timer updated.", "success");
    } catch (err) {
      showStatus(err.message, "error");
    }
  });

  $("search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadEntries($("search-input").value).catch((err) => showStatus(err.message, "error"));
  });

  $("search-input").addEventListener("input", () => {
    loadEntries($("search-input").value).catch((err) => showStatus(err.message, "error"));
  });

  // Add Login Modal
  const addDialog = $("add-dialog");

  function openAddModal() {
    $("add-entry-form").reset();
    $("add-error").hidden = true;
    $("entry-pw-strength").textContent = "Strength: -";
    $("entry-pw-strength").dataset.rating = "none";
    const pwInput = $("entry-password");
    pwInput.type = "password";
    const toggle = document.querySelector('[data-target="entry-password"]');
    if (toggle) {
      toggle.textContent = "Show";
      toggle.setAttribute("aria-pressed", "false");
    }
    addDialog.showModal();
  }

  $("open-add-btn").addEventListener("click", openAddModal);
  $("empty-add-btn").addEventListener("click", openAddModal);
  $("add-cancel-btn").addEventListener("click", () => addDialog.close());
  $("add-cancel-x").addEventListener("click", () => addDialog.close());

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
      $("add-error").textContent = err.message;
      $("add-error").hidden = false;
    }
  });

  $("add-entry-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("add-error");
    errEl.hidden = true;
    const payload = {
      site: $("entry-site").value,
      username: $("entry-username").value,
      password: $("entry-password").value,
      notes: $("entry-notes").value,
    };
    try {
      const res = await apiFetch("/api/entries", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      addDialog.close();
      applySessionState(res.session);
      await loadEntries($("search-input").value);
      showStatus(`Saved login for ${res.entry.site}.`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  // Change Master Password Dialog
  const rekeyDialog = $("rekey-dialog");
  $("open-rekey-btn").addEventListener("click", () => {
    closeVaultMenu();
    $("rekey-form").reset();
    $("rekey-error").hidden = true;
    rekeyDialog.showModal();
  });
  $("rekey-cancel-btn").addEventListener("click", () => rekeyDialog.close());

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
      rekeyDialog.close();
      applySessionState(res.session);
      showStatus(`Master password updated with a new salt (${res.reencrypted_entries} logins re-locked).`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  // Raw File Viewer Dialog
  const rawDialog = $("raw-dialog");
  $("raw-close-btn").addEventListener("click", () => rawDialog.close());

  async function openRawViewer(vaultName = "") {
    closeVaultMenu();
    try {
      const q = vaultName ? `?vault_name=${encodeURIComponent(vaultName)}` : "";
      const res = await apiFetch(`/api/vault/raw${q}`);
      $("raw-dialog-title").textContent = `Encrypted File: ${res.vault_name}`;
      $("raw-json-pre").textContent = res.raw_text;
      rawDialog.showModal();
    } catch (err) {
      showStatus(err.message, "error");
    }
  }

  $("inspect-locked-raw-btn").addEventListener("click", () => openRawViewer($("unlock-vault-select").value));
  $("inspect-unlocked-raw-btn").addEventListener("click", () => openRawViewer(""));

  // --- LAYMAN-FRIENDLY DEMO HELPERS ---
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

  const PLAIN_STEP_NOTES = {
    1: "Your login starts as normal readable text in memory before any scrambling begins.",
    2: "A random 16-byte salt is created so this vault produces its own unique encryption key.",
    3: "PBKDF2 mixes the master password and salt 600,000 times to slow down brute-force attackers, outputting a 256-bit secret key.",
    4: "AES-256-GCM picks a fresh 12-byte nonce, scrambles the text into ciphertext, and attaches a 16-byte tamper-detection seal (tag).",
    5: "When unlocking, AES-GCM verifies the 16-byte seal first. Because nothing changed, your original login is recovered cleanly.",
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
    out.textContent = "Preparing steps...";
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

  $("demo-salt-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-salt-output");
    out.textContent = "Generating Vault A and Vault B with the same password...";
    try {
      const res = await apiFetch("/api/demos/salt", {
        method: "POST",
        body: JSON.stringify({ master_password: $("salt-demo-pw").value }),
      });
      out.textContent = "";

      const ok = res.comparisons.derived_keys_differ && res.comparisons.salts_differ;
      out.appendChild(
        buildCallout(
          ok ? "Result: Same Password, Completely Different Keys" : "Comparison Complete",
          `Both vaults used "${res.dummy_master_password}", but their random salts produced completely different 256-bit secret keys (Vault A key starts with ${res.vault_a.derived_key_hex.slice(0, 12)}..., Vault B starts with ${res.vault_b.derived_key_hex.slice(0, 12)}...).`,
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

  $("demo-tamper-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-tamper-output");
    out.textContent = "Flipping 1 bit and testing unlock...";
    try {
      const res = await apiFetch("/api/demos/tamper", {
        method: "POST",
        body: JSON.stringify({ byte_index: Number($("tamper-byte-idx").value) || 0 }),
      });
      out.textContent = "";
      out.appendChild(
        buildCallout(
          res.tamper_detected ? "Tampering Caught: Vault Refused to Open" : "Tamper Not Detected",
          `Byte #${res.tampered_byte_index} was changed from ${res.original_byte_hex} to ${res.tampered_byte_hex} inside a ${res.ciphertext_total_bytes}-byte encrypted payload. AES-GCM detected the mismatch immediately and blocked decryption.`,
          res.tamper_detected ? "alert" : "good"
        )
      );
      out.appendChild(buildTechDetails("Inspect technical tamper report", buildKvTable(res)));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-brute-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-brute-output");
    out.textContent = "Testing dictionary guesses against weak and strong vaults...";
    try {
      const res = await apiFetch("/api/demos/brute-force", {
        method: "POST",
        body: JSON.stringify({ iterations: Number($("brute-iters").value) || 50000 }),
      });
      out.textContent = "";

      out.appendChild(
        buildCallout(
          "Why Password Strength + Slow Key Derivation Both Matter",
          `Weak password ('${res.weak_vault.matched_password}') was guessed in ${res.weak_vault.guesses_tried} tries (${res.weak_vault.elapsed_seconds}s). Strong 20-character password resisted all ${res.wordlist_size} guesses. At full 600,000 PBKDF2 rounds, guessing slows down to ~${res.projected_production_guesses_per_second} passwords per second.`,
          "good"
        )
      );

      const grid = el("div", { class: "compare-grid" });
      const weakCard = el("div", { class: "milestone-card" });
      weakCard.appendChild(el("h3", {}, "Weak Password ('letmein')"));
      weakCard.appendChild(el("p", { class: "milestone-note" }, `Cracked in ${res.weak_vault.guesses_tried} guesses (${res.weak_vault.guesses_per_second} guesses/sec at test setting).`));

      const strongCard = el("div", { class: "milestone-card" });
      strongCard.appendChild(el("h3", {}, "Strong Password (20 random chars)"));
      strongCard.appendChild(el("p", { class: "milestone-note" }, `Not cracked after ${res.strong_vault.guesses_tried} guesses (${res.strong_vault.guesses_per_second} guesses/sec at test setting).`));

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
      out.appendChild(buildTechDetails("Inspect full timing & throughput numbers", detailsWrap));
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-bench-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-bench-output");
    out.textContent = "Measuring real timings...";
    try {
      const res = await apiFetch("/api/demos/benchmark", {
        method: "POST",
        body: JSON.stringify({ cipher_rounds: Number($("bench-rounds").value) || 50 }),
      });
      out.textContent = "";
      out.appendChild(
        buildCallout(
          "Speed Summary",
          `Unlocking (600,000 PBKDF2 rounds) averages ${res.kdf_ms.avg} ms — barely noticeable to a human, yet expensive for an attacker. Locking/unlocking your ${res.payload_bytes}-byte vault with AES-256-GCM averages ${res.aes_gcm_encrypt_ms.avg} ms to encrypt and ${res.aes_gcm_decrypt_ms.avg} ms to decrypt.`,
          "good"
        )
      );
      out.appendChild(
        buildTechDetails(
          "Inspect detailed benchmark statistics",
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

  // Initial load
  refreshStatus().catch((err) => showStatus(err.message, "error"));
})();
