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

  // DOM helpers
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

  // Theme toggle
  const THEME_MODES = ["auto", "light", "dark"];
  let themeIdx = 0;
  const themeBtn = $("theme-toggle");

  function applyTheme(mode) {
    if (mode === "auto") {
      document.documentElement.removeAttribute("data-theme");
      themeBtn.textContent = "Theme: Auto";
      themeBtn.setAttribute("aria-pressed", "false");
    } else {
      document.documentElement.setAttribute("data-theme", mode);
      themeBtn.textContent = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
      themeBtn.setAttribute("aria-pressed", "true");
    }
  }

  themeBtn.addEventListener("click", () => {
    themeIdx = (themeIdx + 1) % THEME_MODES.length;
    applyTheme(THEME_MODES[themeIdx]);
  });

  // Tabs (WAI-ARIA selection follows focus + click)
  const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
  const tabPanels = {
    "tab-vault": $("panel-vault"),
    "tab-demos": $("panel-demos"),
  };

  function selectTab(targetTab) {
    for (const tab of tabButtons) {
      const active = tab === targetTab;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = tabPanels[tab.id];
      if (panel) panel.hidden = !active;
    }
  }

  tabButtons.forEach((tab, idx) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (e) => {
      let nextIdx = null;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabButtons.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = tabButtons.length - 1;
      if (nextIdx !== null) {
        e.preventDefault();
        tabButtons[nextIdx].focus();
        selectTab(tabButtons[nextIdx]);
      }
    });
  });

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
          showStatus("Session locked automatically due to inactivity.", "info");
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
      select.appendChild(el("option", { value: "" }, "No .vault files found (create one on the right)"));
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
      showStatus("Clipboard access was blocked by the browser. Use Show to copy manually.", "error");
      return;
    }

    if (clipboardTimer) clearTimeout(clipboardTimer);
    if (clipboardInterval) clearInterval(clipboardInterval);

    let secondsLeft = 15;
    pill.hidden = false;
    pill.textContent = `Copied to clipboard (clearing in ${secondsLeft}s)`;

    clipboardInterval = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        pill.textContent = `Copied to clipboard (clearing in ${secondsLeft}s)`;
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

  // Entries rendering + Delete confirmation dialog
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
        showStatus(`Deleted credential for ${target.site}.`, "success");
      } catch (err) {
        showStatus(err.message, "error");
      }
    }
  });

  function renderEntries(entries) {
    const tbody = $("entries-tbody");
    $("entries-count").textContent = String(entries.length);
    tbody.textContent = "";

    if (!entries.length) {
      const tr = el("tr");
      const td = el("td", { colSpan: 5, class: "empty-cell" }, "No matching entries.");
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const entry of entries) {
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, entry.site));
      tr.appendChild(el("td", {}, entry.username));

      // Password cell with Reveal & Copy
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
        $("delete-dialog-desc").textContent = `Permanently remove "${entry.site}" (${entry.username}) from the encrypted vault?`;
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

  // Forms: Unlock, Create, Lock, Search, Add Entry
  $("refresh-vaults-btn").addEventListener("click", () => refreshStatus().catch((e) => showStatus(e.message, "error")));

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearStatus();
    const vault_name = $("unlock-vault-select").value;
    const master_password = $("unlock-password").value;
    if (!vault_name) {
      showStatus("Select or create a vault file first.", "error");
      return;
    }
    try {
      const data = await apiFetch("/api/vault/unlock", {
        method: "POST",
        body: JSON.stringify({ vault_name, master_password }),
      });
      $("unlock-password").value = "";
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
      $("create-pw-strength").textContent = "Enter a strong master passphrase (12+ characters recommended).";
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
    showStatus("Vault locked and derived key cleared from memory.", "info");
  });

  $("timeout-select").addEventListener("change", async () => {
    try {
      const res = await apiFetch("/api/vault/timeout", {
        method: "POST",
        body: JSON.stringify({ timeout_seconds: Number($("timeout-select").value) }),
      });
      applySessionState(res.session);
      showStatus("Auto-lock timeout updated.", "success");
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

  async function updateEntryStrength(pw) {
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
  }

  $("entry-password").addEventListener("blur", () => {
    updateEntryStrength($("entry-password").value).catch(() => {});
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
      showStatus(err.message, "error");
    }
  });

  $("add-entry-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearStatus();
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
      $("add-entry-form").reset();
      $("entry-pw-strength").textContent = "Strength: -";
      $("entry-pw-strength").dataset.rating = "none";
      applySessionState(res.session);
      await loadEntries($("search-input").value);
      showStatus(`Saved credential for ${res.entry.site}.`, "success");
    } catch (err) {
      showStatus(err.message, "error");
    }
  });

  // Change Master Password Dialog
  const rekeyDialog = $("rekey-dialog");
  $("open-rekey-btn").addEventListener("click", () => {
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
      showStatus(`Master password rotated with a new salt (${res.reencrypted_entries} entries re-encrypted).`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  // Raw File Viewer Dialog
  const rawDialog = $("raw-dialog");
  $("raw-close-btn").addEventListener("click", () => rawDialog.close());

  async function openRawViewer(vaultName = "") {
    try {
      const q = vaultName ? `?vault_name=${encodeURIComponent(vaultName)}` : "";
      const res = await apiFetch(`/api/vault/raw${q}`);
      $("raw-dialog-title").textContent = `Raw Vault File: ${res.vault_name}`;
      $("raw-json-pre").textContent = res.raw_text;
      rawDialog.showModal();
    } catch (err) {
      showStatus(err.message, "error");
    }
  }

  $("inspect-locked-raw-btn").addEventListener("click", () => openRawViewer($("unlock-vault-select").value));
  $("inspect-unlocked-raw-btn").addEventListener("click", () => openRawViewer(""));

  // --- DEMO TAB RENDERERS ---
  function buildKvTable(obj) {
    const tbl = el("table", { class: "kv-table" });
    const tbody = el("tbody");
    for (const [k, v] of Object.entries(obj)) {
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, k));
      tr.appendChild(el("td", { class: "pw-mono" }, String(v)));
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    return tbl;
  }

  let steppedMilestones = [];
  let steppedIndex = 0;

  function renderMilestone(container, m) {
    const card = el("div", { class: "milestone-card" });
    card.appendChild(el("h3", {}, `Milestone ${m.step}: ${m.title}`));
    card.appendChild(buildKvTable(m.details));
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
    out.textContent = "Running PBKDF2 + AES-256-GCM pipeline...";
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

      const summary = el("div", { class: "milestone-card" });
      summary.appendChild(el("h3", {}, "Comparison Result"));
      summary.appendChild(buildKvTable(res.comparisons));
      out.appendChild(summary);

      const cardA = el("div", { class: "milestone-card" });
      cardA.appendChild(el("h3", {}, "Vault A"));
      cardA.appendChild(buildKvTable(res.vault_a));
      out.appendChild(cardA);

      const cardB = el("div", { class: "milestone-card" });
      cardB.appendChild(el("h3", {}, "Vault B"));
      cardB.appendChild(buildKvTable(res.vault_b));
      out.appendChild(cardB);
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-tamper-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-tamper-output");
    out.textContent = "Running tamper simulation...";
    try {
      const res = await apiFetch("/api/demos/tamper", {
        method: "POST",
        body: JSON.stringify({ byte_index: Number($("tamper-byte-idx").value) || 0 }),
      });
      out.textContent = "";
      const card = el("div", { class: "milestone-card" });
      card.appendChild(el("h3", {}, res.tamper_detected ? "Tamper Rejected (Tag Check Failed)" : "Unexpected Load"));
      card.appendChild(buildKvTable(res));
      out.appendChild(card);
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-brute-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-brute-output");
    out.textContent = "Running bounded guessing experiment...";
    try {
      const res = await apiFetch("/api/demos/brute-force", {
        method: "POST",
        body: JSON.stringify({ iterations: Number($("brute-iters").value) || 50000 }),
      });
      out.textContent = "";
      const summary = el("div", { class: "milestone-card" });
      summary.appendChild(el("h3", {}, "Experiment Parameters & Projection"));
      summary.appendChild(buildKvTable({
        test_iterations: res.test_iterations,
        production_iterations: res.production_iterations,
        wordlist_size: res.wordlist_size,
        projected_production_guesses_per_second: res.projected_production_guesses_per_second,
      }));
      out.appendChild(summary);

      const weakCard = el("div", { class: "milestone-card" });
      weakCard.appendChild(el("h3", {}, "Weak Vault ('letmein')"));
      weakCard.appendChild(buildKvTable(res.weak_vault));
      out.appendChild(weakCard);

      const strongCard = el("div", { class: "milestone-card" });
      strongCard.appendChild(el("h3", {}, "Strong Vault (20-char random)"));
      strongCard.appendChild(buildKvTable(res.strong_vault));
      out.appendChild(strongCard);
    } catch (err) {
      out.textContent = err.message;
    }
  });

  $("demo-bench-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("demo-bench-output");
    out.textContent = "Running benchmarks...";
    try {
      const res = await apiFetch("/api/demos/benchmark", {
        method: "POST",
        body: JSON.stringify({ cipher_rounds: Number($("bench-rounds").value) || 50 }),
      });
      out.textContent = "";
      const card = el("div", { class: "milestone-card" });
      card.appendChild(el("h3", {}, `Results (${res.payload_bytes} byte payload)`));
      card.appendChild(buildKvTable({
        kdf_iterations: res.kdf_iterations,
        kdf_avg_ms: `${res.kdf_ms.avg} ms (min ${res.kdf_ms.min}, max ${res.kdf_ms.max})`,
        aes_gcm_encrypt_avg_ms: `${res.aes_gcm_encrypt_ms.avg} ms (min ${res.aes_gcm_encrypt_ms.min}, max ${res.aes_gcm_encrypt_ms.max})`,
        aes_gcm_decrypt_avg_ms: `${res.aes_gcm_decrypt_ms.avg} ms (min ${res.aes_gcm_decrypt_ms.min}, max ${res.aes_gcm_decrypt_ms.max})`,
      }));
      out.appendChild(card);
    } catch (err) {
      out.textContent = err.message;
    }
  });

  // Initial load
  refreshStatus().catch((err) => showStatus(err.message, "error"));
})();
