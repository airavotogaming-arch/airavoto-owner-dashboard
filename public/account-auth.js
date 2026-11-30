(() => {
  const $ = (id) => document.getElementById(id);
  let authMode = "login";
  let accountEmail = "";
  const apiJson = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
    return { response, data };
  };
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  const showAuth = () => {
    $("app-view").hidden = true;
    $("auth-view").hidden = true;
    $("connect-view").hidden = false;
  };
  const showSuccessToast = (message) => {
    let toast = $("owner-success-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "owner-success-toast";
      toast.className = "owner-success-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.append(toast);
    }
    toast.textContent = message;
    toast.hidden = false;
    window.setTimeout(() => { toast.hidden = true; }, 8000);
  };
  const setMode = (mode) => {
    authMode = mode;
    const registering = mode === "register";
    const recovering = mode === "recover";
    $("api-key-field").hidden = mode === "login";
    $("cafe-name-field").hidden = !registering;
    $("connect-title").textContent = registering ? "Create your owner account" : recovering ? "Recover your account" : "Sign in to your dashboard";
    $("auth-description").textContent = registering
      ? "Link a synced POS café to claim its private owner dashboard."
      : recovering
        ? "Verify your email and the POS key already linked to your café to reset access."
        : "Use your owner account to securely view the cafés linked to your POS.";
    $("password-label").textContent = recovering ? "NEW PASSWORD" : registering ? "CREATE PASSWORD" : "PASSWORD";
    $("account-password").setAttribute("autocomplete", registering || recovering ? "new-password" : "current-password");
    $("connect-button").innerHTML = `${registering ? "Create account" : recovering ? "Reset password" : "Sign in"} <span aria-hidden="true">→</span>`;
    for (const [id, value] of [["auth-login-mode", "login"], ["auth-register-mode", "register"], ["auth-recovery-mode", "recover"]]) $(id).setAttribute("aria-pressed", String(mode === value));
    $("error").hidden = true;
    $("error").textContent = "";
  };
  const submitAuth = async () => {
    const email = $("account-email").value.trim();
    const password = $("account-password").value;
    const apiKey = $("api-key").value.trim();
    const submittedMode = authMode;
    $("error").hidden = true;
    const button = $("connect-button");
    const oldHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = submittedMode === "login" ? "Signing in…" : submittedMode === "recover" ? "Verifying café…" : "Creating account…";
    try {
      const route = submittedMode === "login" ? "/api/auth/login" : submittedMode === "recover" ? "/api/auth/recover" : "/api/auth/register";
      const payload = { email, password, ...(submittedMode !== "login" ? { apiKey } : {}), ...(submittedMode === "register" ? { cafeName: $("account-cafe-name").value.trim() } : {}) };
      const { data } = await apiJson(route, { method: "POST", body: JSON.stringify(payload) });
      accountEmail = data.email || email.toLowerCase();
      if (submittedMode === "register") showSuccessToast("Owner account created successfully. Your café is linked.");
      $("account-password").value = "";
      $("api-key").value = "";
      await loadAccountStores();
    } catch (error) {
      $("error").textContent = error.message;
      $("error").hidden = false;
    } finally {
      button.disabled = false;
      button.innerHTML = oldHtml;
    }
  };
  const populateAccountStoreSelector = () => {
    const select = $("store-select");
    if (!select) return;
    const options = [new Option("All Stores", "all"), ...storeRecords.map((item) => new Option(item.storeName, item.storeKey))];
    select.replaceChildren(...options);
    if (selectedStore !== "all" && !storeRecords.some((item) => item.storeKey === selectedStore)) selectedStore = "all";
    select.value = selectedStore;
  };
  const loadAccountStores = async () => {
    const { response, data } = await apiJson("/api/account/stores", { cache: "no-store" });
    if (response.status === 401) { accountEmail = ""; showAuth(); return; }
    storeRecords = (Array.isArray(data.stores) ? data.stores : []).filter((item) => item?.snapshot).map((item) => ({
      snapshot: item.snapshot,
      updatedAt: item.updatedAt,
      storeKey: item.id,
      storeName: item.cafeName || item.snapshot?.cafe?.name || "Airavoto Gaming",
    }));
    if (!storeRecords.length) throw new Error("No synced cafés are linked to this owner account yet. Register with a POS API key or add a café from Settings.");
    const selected = selectedStore === "all" ? storeRecords : storeRecords.filter((item) => item.storeKey === selectedStore);
    render(aggregateRecords(selected.length ? selected : storeRecords));
  };
  const refreshAccountStores = async () => {
    try {
      await loadAccountStores();
      $("connection-label").textContent = "POS CONNECTED";
    } catch (error) {
      if (/sign in/i.test(error.message)) { accountEmail = ""; showAuth(); return; }
      $("connection-label").textContent = "SYNC ISSUE";
      if ($("error")) { $("error").textContent = error.message; $("error").hidden = false; }
    }
  };
  const accountStoreManager = () => {
    const rows = storeRecords.map((item) => `<div class="list-row"><span>${escapeHtml(item.storeName)}</span><b>Connected</b></div>`).join("") || '<div class="list-row"><span>No cafés linked yet</span><b>—</b></div>';
    return `<div class="grid-equal store-manager"><article class="panel"><div class="panel-head"><div><span class="eyebrow">CAFÉ ACCESS</span><h3>Link another café</h3></div></div><div class="settings-form"><label for="new-store-name">CAFÉ DISPLAY NAME</label><input id="new-store-name" maxlength="120" placeholder="Airavoto Gaming - Branch 2"/><label for="new-store-key">POS API KEY</label><input id="new-store-key" type="password" autocomplete="off" placeholder="Paste the café's POS key"/><button class="save-btn" id="add-store">Link café</button><p id="store-add-status" class="muted">Only cafés claimed by this owner account appear in this dashboard.</p></div></article>${panel('Linked cafés','PRIVATE OWNER ACCESS',`<div class="list">${rows}</div>`)}</div>`;
  };
  const enhanceSettings = () => {
    const original = renderSettings;
    renderSettings = function () {
      return `${original()}<article class="panel owner-account-panel"><div class="panel-head"><div><span class="eyebrow">OWNER ACCOUNT</span><h3>${escapeHtml(accountEmail)}</h3></div></div><p class="muted">Deleting this account releases every linked café's POS API-key regeneration lock.</p><button type="button" class="save-btn danger" id="delete-owner-account">Delete owner account</button></article>`;
    };
    renderStoreManager = accountStoreManager;
    populateStoreSelector = populateAccountStoreSelector;
    loadStores = loadAccountStores;
    refresh = refreshAccountStores;
  };
  const stopEvent = (event) => { event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation(); };
  const installUi = async () => {
    // Old browser-only API-key sessions and raw localStorage store keys are not used by account access.
    try { sessionStorage.removeItem("airavoto.owner.apiKey"); localStorage.removeItem("airavoto.owner.stores"); } catch {}
    enhanceSettings();
    $("auth-login-mode").addEventListener("click", () => setMode("login"));
    $("auth-register-mode").addEventListener("click", () => setMode("register"));
    $("auth-recovery-mode").addEventListener("click", () => setMode("recover"));
    setMode("login");
    document.addEventListener("click", async (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("#connect-button")) { stopEvent(event); await submitAuth(); return; }
      if (target.closest("#add-store")) {
        stopEvent(event);
        const status = $("store-add-status");
        const apiKey = $("new-store-key").value.trim();
        status.textContent = "Verifying café access…";
        try {
          await apiJson("/api/account/stores", { method: "POST", body: JSON.stringify({ apiKey, cafeName: $("new-store-name").value.trim() }) });
          $("new-store-key").value = "";
          status.textContent = "Café linked to this account.";
          await loadAccountStores();
          currentPage = "settings";
          renderPage();
        } catch (error) { status.textContent = error.message; }
        return;
      }
      if (target.closest("#disconnect-button, #mobile-disconnect-button")) {
        stopEvent(event);
        try { await apiJson("/api/auth/logout", { method: "POST" }); } catch {}
        location.reload();
        return;
      }
      if (target.closest("#delete-owner-account")) {
        stopEvent(event);
        if (!confirm("Delete this owner account and release its linked café claims? This cannot be undone.")) return;
        try {
          await apiJson("/api/account", { method: "DELETE" });
          try { sessionStorage.clear(); localStorage.removeItem("airavoto.owner.cafeName"); } catch {}
          location.reload();
        } catch (error) { alert(error.message); }
      }
    }, true);
    document.addEventListener("keydown", (event) => {
      const target = event.target;
      if (event.key === "Enter" && target instanceof HTMLElement && ["account-email", "account-password", "api-key"].includes(target.id)) {
        stopEvent(event);
        submitAuth();
      }
    }, true);
    const selector = $("store-select");
    selector.addEventListener("change", async () => { selectedStore = selector.value; await refreshAccountStores(); });
    try {
      const { data } = await apiJson("/api/auth/me", { cache: "no-store" });
      accountEmail = data.email || "";
      await loadAccountStores();
    } catch {
      accountEmail = "";
      $("auth-view").hidden = false;
      $("connect-view").hidden = true;
      $("app-view").hidden = true;
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", installUi, { once: true });
  else installUi();
})();
