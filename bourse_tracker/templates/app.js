/* Application Bourse Tracker : liste de suivi, vue d'ensemble, fiche actif, comparaison, catalogue. */
(() => {
  "use strict";
  const { n1, n2, fDate, pct, plainPct, num, esc, parseDay, color, metrics, correlation,
          lineChart, priceChart, dayChange, legend, trendCell, perfCell, consensusGlyph, sparkline } = BT;
  const $ = (sel, root = document) => root.querySelector(sel);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("bt." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("bt." + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  };
  const PERIODS = { "1mo": ["1 M", "sur 1 mois"], "3mo": ["3 M", "sur 3 mois"], "6mo": ["6 M", "sur 6 mois"],
    "1y": ["1 an", "sur 1 an"], "2y": ["2 ans", "sur 2 ans"], "5y": ["5 ans", "sur 5 ans"], "max": ["Max", "depuis l'origine"] };
  const STATUS = {
    concordant: ["ok", "✓", "Sources concordantes"],
    ecarts: ["warn", "⚠", "Écarts entre sources"],
    unique: ["", "•", "Source unique"],
  };

  let CFG;
  const S = {};                 // état de l'interface (persisté)
  const data = new Map();       // ticker -> actif chargé
  const errors = new Map();     // ticker -> message d'erreur
  const ui = { hidden: new Set(), detailHidden: new Set(), sort: { key: "perf", dir: -1 }, loading: false,
               cache: new Map(), tool: null, bt: 0, analysisCur: null, fx: {} };
  let loadSeq = 0;

  const inst = id => CFG.instruments.find(i => i.id === id);
  const label = id => inst(id)?.name || id;
  const slotOf = id => S.watch.find(w => w.id === id)?.slot;
  const save = () => { if (S.lists) S.lists[S.listIdx].items = S.watch; saveKeys(); };
  const saveKeys = () => ["lists", "listIdx", "tx", "notify", "watch", "period", "sources", "cross", "compare", "ref", "chart", "alerts", "portfolio", "auto", "heat", "drawings", "bench"].forEach(k => store.set(k, S[k]));
  const periodText = () => PERIODS[S.period][1];
  const srcLabel = name => CFG.sources.find(s => s.name === name)?.label || name;

  // ------------------------------------------------------------ Données
  async function api(path, params) {
    const res = await fetch(`${path}?${new URLSearchParams(params)}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erreur ${res.status}`);
    return body;
  }
  const query = ids => ({ tickers: ids.join(","), period: S.period, sources: S.sources.join(","), cross: S.cross ? 1 : 0 });

  async function reload(fresh = false) {
    const ids = S.watch.map(w => w.id);
    const seq = ++loadSeq;
    updateExport();
    if (!ids.length) { data.clear(); errors.clear(); render(); return; }
    ui.loading = true;
    setStatus("loading", `Chargement de ${ids.length} actif${ids.length > 1 ? "s" : ""}${S.cross ? " et croisement des sources" : ""}…`);
    try {
      const res = await api("/api/prices", { ...query(ids), ...(fresh ? { maxage: 55 } : {}) });
      if (seq !== loadSeq) return;  // une requête plus récente a été lancée
      data.clear(); errors.clear();
      for (const a of res.assets) data.set(a.ticker, { ...a, t: a.dates.map(parseDay) });
      for (const [t, e] of Object.entries(res.errors)) errors.set(t, e);
      $("#updated").textContent = `Mis à jour à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
      checkAlerts();
      setStatus(errors.size ? "error" : "", errors.size
        ? `Données indisponibles pour ${[...errors.keys()].join(", ")}. Vérifiez le symbole ou activez une autre source.` : "");
    } catch (e) {
      if (seq !== loadSeq) return;
      setStatus("error", `Impossible de charger les cours : ${e.message}`);
    }
    ui.loading = false;
    render();
  }

  function setStatus(kind, text) {
    const el = $("#status");
    el.className = "status" + (text ? " show" : "") + (kind === "error" ? " error" : "");
    el.innerHTML = text ? (kind === "loading" ? '<span class="spinner" aria-hidden="true"></span>' : "") + esc(text) : "";
  }

  function updateExport() {
    const ids = S.watch.map(w => w.id);
    const a = $("#export");
    a.href = ids.length ? `/api/report.xlsx?${new URLSearchParams(query(ids))}` : "#";
    a.setAttribute("aria-disabled", String(!ids.length));
    const c = $("#export-csv");
    c.href = ids.length ? `/api/prices.csv?${new URLSearchParams(query(ids))}` : "#";
    c.setAttribute("aria-disabled", String(!ids.length));
  }

  // ------------------------------------------------------------ Liste de suivi
  function addTicker(raw) {
    const id = raw.trim().toUpperCase();
    const msg = $("#search-msg");
    msg.className = "msg";
    if (!id) return;
    if (!/^[A-Z0-9.\-^=]{1,20}$/.test(id)) { msg.className = "msg error"; msg.textContent = `« ${raw} » n'est pas un symbole valide.`; return; }
    if (slotOf(id)) { location.hash = `#/actif/${encodeURIComponent(id)}`; msg.textContent = `${id} est déjà suivi.`; return; }
    if (S.watch.length >= CFG.max_tickers) {
      msg.className = "msg error"; msg.textContent = `${CFG.max_tickers} actifs maximum : retirez-en un pour en ajouter un autre.`; return;
    }
    const used = new Set(S.watch.map(w => w.slot));
    const slot = [1, 2, 3, 4, 5, 6, 7, 8].find(s => !used.has(s));
    S.watch.push({ id, slot });
    save();
    msg.textContent = `${label(id)} ajouté.`;
    $("#search").value = "";
    closeResults();
    reload().then(() => {
      if (errors.has(id)) {  // symbole introuvable chez toutes les sources : on le retire
        const err = errors.get(id);
        removeTicker(id, true);
        msg.className = "msg error";
        msg.textContent = `${id} introuvable : ${err}`;
      }
    });
  }

  function removeTicker(id, silent) {
    S.watch = S.watch.filter(w => w.id !== id);
    S.compare = S.compare.filter(c => c !== id);
    data.delete(id); errors.delete(id);
    save();
    if (!silent) $("#search-msg").textContent = `${label(id)} retiré de la liste.`;
    updateExport();
    if (route().view === "actif" && route().arg === id) location.hash = "#/";
    render();
  }

  function renderWatch() {
    $("#watch-count").textContent = `${S.watch.length}/${CFG.max_tickers}`;
    const { view, arg } = route();
    $("#watch").innerHTML = S.watch.length ? S.watch.map(w => {
      const a = data.get(w.id);
      const m = a ? metrics(a.close) : {};
      const day = a ? dayChange(a.close) : null;
      const pf = day == null ? '<span class="pf"></span>'
        : `<span class="pf ${day >= 0 ? "up" : "down"}" title="Variation du jour">${day >= 0 ? "▲" : "▼"} ${pct(day, n2)}</span>`;
      return `<li class="${view === "actif" && arg === w.id ? "active" : ""}">
        <a href="#/actif/${encodeURIComponent(w.id)}"><span class="serie" style="background:${color(w.slot)}"></span>
          <span class="id ticker">${esc(w.id)}</span><span class="nm">${esc(label(w.id))}</span>
          ${a ? sparkline(a.close, 52, 20) : '<span class="spark"></span>'}
          <span class="px">${a ? num(m.last) : errors.has(w.id) ? "indisponible" : "…"}</span>${pf}</a>
        <button type="button" class="icon-btn" data-remove="${esc(w.id)}" aria-label="Retirer ${esc(w.id)} de la liste">×</button></li>`;
    }).join("") : '<li class="nm" style="padding:6px 8px;color:var(--muted)">Aucun actif suivi.</li>';
    $("#watch").querySelectorAll("[data-remove]").forEach(b => b.addEventListener("click", () => removeTicker(b.dataset.remove)));
  }

  // ------------------------------------------------------------ Recherche
  let activeResult = -1;
  function searchCatalogue(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const starts = [], contains = [];
    for (const i of CFG.instruments) {
      const id = i.id.toLowerCase(), nm = i.name.toLowerCase();
      if (id.startsWith(q) || nm.startsWith(q) || nm.split(/[\s/(]+/).some(w => w.startsWith(q))) starts.push(i);
      else if (id.includes(q) || nm.includes(q) || i.category.toLowerCase().includes(q)) contains.push(i);
    }
    return [...starts, ...contains].slice(0, 12);
  }
  function closeResults() { $("#results").hidden = true; $("#search").setAttribute("aria-expanded", "false"); activeResult = -1; }
  function showResults() {
    const q = $("#search").value;
    const found = searchCatalogue(q);
    const list = $("#results");
    const free = q.trim() && !found.some(i => i.id === q.trim().toUpperCase())
      ? [{ id: q.trim().toUpperCase(), name: "Symbole libre (Yahoo Finance)", category: "Hors catalogue", free: true }] : [];
    const items = [...found, ...free];
    if (!items.length) return closeResults();
    list.innerHTML = items.map((i, k) => `<li><button type="button" role="option" id="opt-${k}" data-id="${esc(i.id)}" aria-selected="${k === activeResult}">
      <span><b>${esc(i.name)}</b></span><span>${esc(i.id)}</span><small>${esc(i.category)}${slotOf(i.id) ? ", déjà suivi" : ""}</small></button></li>`).join("");
    list.hidden = false;
    $("#search").setAttribute("aria-expanded", "true");
    list.querySelectorAll("button").forEach(b => b.addEventListener("mousedown", e => { e.preventDefault(); addTicker(b.dataset.id); }));
  }

  // ------------------------------------------------------------ Réglages
  function renderPeriods() {
    const host = $("#periods");
    host.innerHTML = Object.entries(PERIODS).map(([id, [lab]]) =>
      `<button type="button" data-p="${id}" aria-pressed="${id === S.period}">${lab}</button>`).join("");
    host.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      if (S.period === b.dataset.p) return;
      S.period = b.dataset.p; save(); renderPeriods(); reload();
    }));
  }

  function renderSources() {
    $("#cross").checked = S.cross;
    $("#sources").innerHTML = CFG.sources.map(s => {
      const on = S.sources.includes(s.name);
      const hint = !s.available
        ? `Clé API gratuite requise${s.key_url ? ` (<a href="${esc(s.key_url)}" target="_blank" rel="noopener noreferrer">obtenir une clé</a>)` : ""}, à placer dans le fichier .env : ${esc(s.key_env)}`
        : s.name === "csv" ? "Fichiers data/&lt;TICKER&gt;.csv" : "";
      return `<li class="${s.available ? "" : "off"}"><label><input type="checkbox" value="${s.name}" ${on && s.available ? "checked" : ""} ${s.available ? "" : "disabled"}>
        <span>${esc(s.label)}${hint ? `<span class="hint">${hint}</span>` : ""}</span></label></li>`;
    }).join("");
    $("#sources").querySelectorAll("input").forEach(cb => cb.addEventListener("change", () => {
      const checked = [...$("#sources").querySelectorAll("input:checked")].map(x => x.value);
      if (!checked.length) { cb.checked = true; return; }  // au moins une source
      S.sources = CFG.sources.map(s => s.name).filter(n => checked.includes(n));
      save(); reload();
    }));
  }

  // ------------------------------------------------------------ Routage
  function route() {
    const [, view = "", arg = ""] = (location.hash.slice(1).split("?")[0] || "/").split("/");
    return { view: view || "overview", arg: decodeURIComponent(arg) };
  }

  function render() {
    const { view, arg } = route();
    document.querySelectorAll(".tabs a").forEach(a =>
      a.dataset.view === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    renderWatch();
    if (S.lists) renderLists();
    const host = $("#view");
    if (view === "actif") renderAsset(host, arg);
    else if (view === "comparer") renderCompare(host, arg);
    else if (view === "catalogue") renderCatalogue(host);
    else if (view === "portefeuille") renderPortfolio(host);
    else if (view === "partage") renderShare(host);
    else renderOverview(host);
  }

  const assets = () => S.watch.map(w => data.get(w.id)).filter(Boolean).map(a => ({ ...a, color: color(slotOf(a.ticker)) }));

  function reliability(a) {
    const c = a.crosscheck;
    if (!c) return `<span class="badge">${esc(a.source)}</span>`;
    const [cls, , text] = STATUS[c.status];
    const n = `${c.n_sources} source${c.n_sources > 1 ? "s" : ""}`;
    return `<span class="badge ${cls}" title="${text}">${consensusGlyph()} ${n}<span class="sr-only"> : ${text}</span></span>`;
  }

  function emptyState(host) {
    host.innerHTML = `<div class="empty-state"><h1>Votre liste de suivi est vide</h1>
      <p class="lede">Ajoutez un actif avec la recherche à gauche, ou parcourez le catalogue : actions, indices, matières premières, cryptomonnaies et devises.</p>
      <p><a class="btn primary" href="#/catalogue">Parcourir le catalogue</a></p></div>`;
  }

  // ------------------------------------------------------------ Vue d'ensemble
  const COLS = [
    { key: "ticker", label: "Actif" }, { key: "last", label: "Dernier cours" }, { key: "day", label: "Var. jour" }, { key: "perf", label: "Performance" },
    { key: "vol", label: "Volatilité annualisée" }, { key: "dd", label: "Baisse max." },
    { key: "trend", label: "Tendance" }, { key: "nsrc", label: "Sources" },
  ];

  function renderOverview(host) {
    const list = assets();
    if (!S.watch.length) return emptyState(host);
    if (!list.length) { host.innerHTML = ui.loading ? "" : '<p class="empty">Aucune donnée chargée.</p>'; return; }
    const ranked = list.map(a => ({ a, m: metrics(a.close) })).filter(x => x.m.perf != null).sort((p, q) => q.m.perf - p.m.perf);
    const best = ranked[0], worst = ranked[ranked.length - 1];
    const headline = !best ? "Pas assez de données sur cette période"
      : best.m.perf >= 0 ? `${best.a.name} mène ${periodText()} avec ${pct(best.m.perf)}`
      : `${best.a.name} résiste le mieux ${periodText()} (${pct(best.m.perf)})`;
    host.innerHTML = `<h1>${esc(headline)}</h1>
      <p class="lede">${ranked.length > 1 ? `Performance comparée en base 100. ${esc(worst.a.name)} ferme la marche avec ${pct(worst.m.perf)}.` : "Performance en base 100."}</p>
      <div class="row"><ul class="legend" id="lg" aria-label="Afficher ou masquer un actif"></ul>
        <button type="button" class="btn" id="summary-btn">Résumé du jour</button></div>
      <div class="summary-box" id="summary-box" hidden></div>
      <div class="chart" id="ch"></div>
      <section aria-labelledby="t-heat"><div class="row"><div><h2 id="t-heat">Carte des performances</h2>
        <p class="sub" id="heat-sub"></p></div><div class="ranges" id="heat-mode" role="group" aria-label="Mesure affichée"></div></div>
        <div class="heat" id="heat"></div></section>
      <section aria-labelledby="t-ind"><h2 id="t-ind">Indicateurs</h2>
        <p class="sub">Calculés ${periodText()}. Cliquez sur une ligne pour ouvrir la fiche de l'actif.</p>
        <div class="table-wrap"><table id="tbl"></table></div></section>`;

    const draw = () => {
      legend($("#lg"), list.map(a => ({ key: a.ticker, name: a.ticker, color: a.color })), ui.hidden, draw);
      lineChart($("#ch"), {
        series: list.filter(a => !ui.hidden.has(a.ticker)).map(a => {
          const base = a.close.find(v => v != null);
          return { name: a.ticker, color: a.color, points: a.t.map((t, k) => [t, a.close[k] == null ? null : a.close[k] / base * 100]) };
        }),
        height: 340, baseline: 100, endLabels: list.length - ui.hidden.size <= 4, sortTip: true,
        label: "Performance comparée, base 100", yFmt: v => n1.format(v).replace(/,0$/, ""), tipFmt: v => pct(v - 100),
      });
    };
    draw();
    $("#summary-btn").addEventListener("click", showSummary);
    renderHeat(list);

    const drawTable = () => {
      const rows = list.map(a => ({ a, ...metrics(a.close), day: dayChange(a.close), ticker: a.ticker, trend: a.trend, nsrc: a.crosscheck?.n_sources ?? 1 }));
      const { key, dir } = ui.sort;
      rows.sort((p, q) => {
        const u = p[key], v = q[key];
        if (u == null) return 1;
        if (v == null) return -1;
        return (typeof u === "string" ? u.localeCompare(v) : u - v) * dir;
      });
      const maxAbs = Math.max(...rows.map(x => Math.abs(x.perf ?? 0)));
      const tbl = $("#tbl");
      tbl.innerHTML = "<thead><tr>" + COLS.map(c => {
        const sorted = c.key === key ? ` aria-sort="${dir > 0 ? "ascending" : "descending"}"` : "";
        return `<th scope="col"${sorted}><button type="button" data-k="${c.key}">${c.label}${c.key === key ? (dir > 0 ? " ↑" : " ↓") : ""}</button></th>`;
      }).join("") + "</tr></thead><tbody>" + rows.map(x => `<tr class="clickable" data-t="${esc(x.ticker)}">
        <td><a class="asset" href="#/actif/${encodeURIComponent(x.ticker)}"><span class="swatch" style="background:${x.a.color}"></span>
          <span><span class="ticker">${esc(x.ticker)}</span><span class="nm-small">${esc(x.a.name)}</span></span></a></td>
        <td>${num(x.last)}</td><td class="${x.day == null ? "" : x.day >= 0 ? "up" : "down"}">${x.day == null ? "—" : (x.day >= 0 ? "▲ " : "▼ ") + pct(x.day, n2)}</td><td>${perfCell(x.perf, maxAbs)}</td><td>${plainPct(x.vol)}</td><td>${pct(x.dd)}</td>
        <td>${trendCell(x.trend)}</td><td>${reliability(x.a)}</td></tr>`).join("") + "</tbody>";
      tbl.querySelectorAll("th button").forEach(b => b.addEventListener("click", () => {
        const k = b.dataset.k;
        ui.sort = { key: k, dir: ui.sort.key === k ? -ui.sort.dir : (k === "ticker" ? 1 : -1) };
        drawTable();
      }));
      tbl.querySelectorAll("tbody tr").forEach(tr => tr.addEventListener("click", e => {
        if (!e.target.closest("a")) location.hash = `#/actif/${encodeURIComponent(tr.dataset.t)}`;
      }));
    };
    drawTable();
  }

  // ------------------------------------------------------------ Carte de chaleur
  function renderHeat(list) {
    const modes = [["day", "Jour"], ["period", "Période"]];
    $("#heat-mode").innerHTML = modes.map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${S.heat === k}">${l}</button>`).join("");
    $("#heat-mode").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { S.heat = b.dataset.k; save(); renderHeat(list); }));
    $("#heat-sub").textContent = S.heat === "day"
      ? "Variation de la dernière séance. Plus la case est saturée, plus le mouvement est fort."
      : `Performance ${periodText()}. Plus la case est saturée, plus le mouvement est fort.`;
    const vals = list.map(a => ({ a, v: S.heat === "day" ? dayChange(a.close) : metrics(a.close).perf }));
    const scale = Math.max(S.heat === "day" ? 2 : 10, ...vals.map(x => Math.abs(x.v ?? 0)));
    $("#heat").innerHTML = vals.sort((p, q) => (q.v ?? -1e9) - (p.v ?? -1e9)).map(({ a, v }) => {
      const k = v == null ? 0 : Math.round(12 + Math.min(1, Math.abs(v) / scale) * 58);
      const bg = v == null ? "var(--panel)" : `color-mix(in oklab, var(--${v >= 0 ? "up" : "down"}) ${k}%, var(--panel))`;
      return `<a class="tile" href="#/actif/${encodeURIComponent(a.ticker)}" style="background:${bg}">
        <span class="ticker">${esc(a.ticker)}</span><span class="nm">${esc(a.name)}</span>
        <b>${v == null ? "—" : (v >= 0 ? "▲ " : "▼ ") + pct(v, S.heat === "day" ? n2 : n1)}</b></a>`;
    }).join("");
  }

  // ------------------------------------------------------------ Alertes de cours
  function checkAlerts() {
    const fired = [];
    for (const al of S.alerts) {
      const a = data.get(al.ticker);
      if (!a || al.triggered) continue;
      const last = metrics(a.close).last;
      if (last == null) continue;
      if ((al.op === "above" && last >= al.price) || (al.op === "below" && last <= al.price)) {
        al.triggered = new Date().toISOString(); al.at = last; fired.push(al);
      }
    }
    if (fired.length) {
      save(); showAlertBanner(fired);
      if (S.notify && "Notification" in window && Notification.permission === "granted")
        for (const al of fired) new Notification(`Alerte ${al.ticker}`, { body: `Passé ${al.op === "above" ? "au-dessus de" : "en dessous de"} ${num(al.price)} (dernier cours ${num(al.at)}).`, icon: "/icon.svg" });
    }
  }
  function showAlertBanner(fired) {
    const el = $("#alert-banner");
    el.innerHTML = `<span>${fired.map(al => `Alerte : ${esc(al.ticker)} est passé ${al.op === "above" ? "au-dessus de" : "en dessous de"} ${num(al.price)} (dernier cours ${num(al.at)}).`).join("<br>")}</span>
      <button type="button" class="icon-btn" aria-label="Fermer">×</button>`;
    el.hidden = false;
    el.querySelector("button").addEventListener("click", () => { el.hidden = true; });
  }
  function renderAlerts(host, a) {
    const mine = S.alerts.filter(al => al.ticker === a.ticker);
    const last = metrics(a.close).last;
    host.innerHTML = `<p class="sub">Vous êtes prévenu dès que le cours franchit le seuil, à chaque actualisation des données.</p>
      <label class="auto"><input type="checkbox" id="al-notify" ${S.notify ? "checked" : ""}> Notifications Windows</label>
      <form class="alert-form" id="alert-form">
        <label class="field">Prévenir quand le cours passe
          <select id="al-op"><option value="above">au-dessus de</option><option value="below">en dessous de</option></select></label>
        <input type="number" id="al-price" step="any" min="0" required aria-label="Seuil de prix" value="${last ? +(last * 1.05).toPrecision(4) : ""}">
        <button type="submit" class="btn primary">Créer l'alerte</button></form>
      ${mine.length ? `<ul class="alert-list">${mine.map(al => `<li>
        <span>${al.op === "above" ? "Au-dessus de" : "En dessous de"} <b>${num(al.price)}</b></span>
        <span class="${al.triggered ? "badge warn" : "badge"}">${al.triggered ? `Déclenchée à ${num(al.at)}` : "En attente"}</span>
        <button type="button" class="icon-btn" data-del="${al.id}" aria-label="Supprimer l'alerte">×</button></li>`).join("")}</ul>`
        : '<p class="sub">Aucune alerte pour cet actif.</p>'}`;
    $("#al-notify").addEventListener("change", async e => {
      if (e.target.checked && "Notification" in window && Notification.permission !== "granted") {
        e.target.checked = (await Notification.requestPermission()) === "granted";
      }
      S.notify = e.target.checked; save();
    });
    $("#alert-form").addEventListener("submit", e => {
      e.preventDefault();
      const price = parseFloat($("#al-price").value);
      if (!(price > 0)) return;
      S.alerts.push({ id: Date.now().toString(36), ticker: a.ticker, op: $("#al-op").value, price, triggered: null });
      save(); checkAlerts(); renderAlerts(host, a);
    });
    host.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => {
      S.alerts = S.alerts.filter(al => al.id !== b.dataset.del); save(); renderAlerts(host, a);
    }));
  }

  // ------------------------------------------------------------ Portefeuille (transactions)
  const TX_TYPES = { achat: "Achat", vente: "Vente", dividende: "Dividende" };

  /** Positions issues des transactions : quantité, prix de revient moyen pondéré, plus-values réalisées, dividendes. */
  function computePositions(txs) {
    const pos = {};
    const sorted = [...txs].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    for (const t of sorted) {
      const p = (pos[t.ticker] ||= { ticker: t.ticker, qty: 0, cost: 0, realized: 0, dividends: 0 });
      if (t.type === "achat") { p.cost += t.qty * t.price; p.qty += t.qty; }
      else if (t.type === "vente") {
        const q = Math.min(t.qty, p.qty), pru = p.qty ? p.cost / p.qty : 0;
        p.realized += (t.price - pru) * q; p.cost -= pru * q; p.qty -= q;
      } else if (t.type === "dividende") p.dividends += t.qty * t.price;
    }
    for (const p of Object.values(pos)) p.pru = p.qty > 1e-12 ? p.cost / p.qty : 0;
    return pos;
  }

  async function loadFx(currencies) {
    const need = [...new Set(currencies.filter(c => c && c !== "EUR" && !(c in ui.fx)))];
    if (need.length) {
      try { Object.assign(ui.fx, (await api("/api/fx", { currencies: need.join(",") })).rates); }
      catch { /* taux indisponibles : valeurs laissées dans leur devise */ }
    }
    return ui.fx;
  }
  const toEur = (v, cur) => v == null ? null : !cur || cur === "EUR" ? v : ui.fx[cur] ? v / ui.fx[cur] : null;
  const eur = v => v == null ? "—" : num(v) + " €";

  async function renderPortfolio(host) {
    const list = assets();
    const curOf = t => list.find(x => x.ticker === t)?.currency || inst(t)?.currency || "";
    const pos = Object.values(computePositions(S.tx));
    await loadFx(pos.map(p => curOf(p.ticker)));
    if (route().view !== "portefeuille") return;
    const rows = pos.map(p => {
      const a = list.find(x => x.ticker === p.ticker), last = a ? metrics(a.close).last : null, cur = curOf(p.ticker);
      const value = last == null ? null : last * p.qty;
      return { ...p, a, last, cur, value, latent: value == null ? null : value - p.cost, day: a ? dayChange(a.close) : null,
               valueEur: toEur(value, cur), costEur: toEur(p.cost, cur), realizedEur: toEur(p.realized + p.dividends, cur) };
    });
    const open = rows.filter(r => r.qty > 1e-9);
    const totV = open.reduce((s, r) => s + (r.valueEur ?? 0), 0), totC = open.reduce((s, r) => s + (r.valueEur == null ? 0 : r.costEur ?? 0), 0);
    const totR = rows.reduce((s, r) => s + (r.realizedEur ?? 0), 0);
    const missingFx = open.some(r => r.value != null && r.valueEur == null);
    const options = S.watch.map(w => `<option value="${esc(w.id)}">${esc(w.id)} (${esc(label(w.id))})</option>`).join("");
    const today = new Date().toISOString().slice(0, 10);
    const stat = ([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    host.innerHTML = `<h1>Portefeuille</h1>
      <p class="lede">Vos transactions donnent les positions, leur prix de revient moyen et leurs plus-values. Les totaux sont convertis en euros au taux du jour. Tout reste enregistré sur ce PC.</p>
      ${open.length ? `<dl class="stats">${[["Valeur totale", eur(totV)],
        ["Plus ou moins-value latente", `<span class="${totV - totC >= 0 ? "up" : "down"}">${eur(totV - totC)} (${pct(totC ? (totV / totC - 1) * 100 : 0)})</span>`],
        ["Réalisé et dividendes", eur(totR)], ["Positions", String(open.length)]].map(stat).join("")}</dl>
        ${missingFx ? '<p class="sub">Certains taux de change sont indisponibles : ces positions ne sont pas comptées dans le total.</p>' : ""}
        <div class="alloc" id="alloc" aria-label="Répartition du portefeuille"></div><ul class="legend" id="alloc-lg"></ul>` : ""}
      <section aria-labelledby="t-pos"><h2 id="t-pos">Positions</h2>
        ${open.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">Actif</th><th scope="col">Quantité</th><th scope="col">Prix de revient</th>
          <th scope="col">Cours</th><th scope="col">Var. jour</th><th scope="col">Valeur</th><th scope="col">Latent</th><th scope="col">Réalisé</th></tr></thead><tbody>
          ${open.map(r => `<tr><td><a class="asset" href="#/actif/${encodeURIComponent(r.ticker)}"><span class="swatch" style="background:${color(slotOf(r.ticker))}"></span>
            <span><span class="ticker">${esc(r.ticker)}</span><span class="nm-small">${esc(label(r.ticker))}</span></span></a></td>
            <td>${n2.format(r.qty).replace(/,00$/, "")}</td><td>${num(r.pru)}</td><td>${r.last == null ? "à ajouter à la liste" : num(r.last)}</td>
            <td class="${r.day == null ? "" : r.day >= 0 ? "up" : "down"}">${r.day == null ? "—" : pct(r.day, n2)}</td>
            <td>${r.value == null ? "—" : num(r.value) + " " + esc(r.cur)}</td>
            <td class="${r.latent == null ? "" : r.latent >= 0 ? "up" : "down"}">${r.latent == null ? "—" : `${num(r.latent)} (${pct(r.cost ? r.latent / r.cost * 100 : 0)})`}</td>
            <td>${num(r.realized + r.dividends)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="sub">Aucune position ouverte.</p>'}</section>
      ${open.length ? `<section aria-labelledby="t-curve"><h2 id="t-curve">Valeur dans le temps</h2>
        <p class="sub">Valeur du portefeuille et capital investi, ${periodText()}, en euros au taux du jour.</p><div class="chart" id="pf-curve"></div></section>
        <section aria-labelledby="t-risk"><h2 id="t-risk">Risque</h2><div id="pf-risk"><p class="sub">Calcul en cours…</p></div></section>` : ""}
      <section aria-labelledby="t-tx"><h2 id="t-tx">Transactions</h2>
        ${S.watch.length ? `<form class="alert-form" id="tx-form">
          <label class="field">Type <select id="tx-type">${Object.entries(TX_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
          <label class="field">Actif <select id="tx-t">${options}</select></label>
          <label class="field">Date <input type="date" id="tx-d" value="${today}" max="${today}"></label>
          <label class="field" id="tx-q-lab"><span>Quantité</span> <input type="number" id="tx-q" step="any" min="0" required></label>
          <label class="field" id="tx-p-lab"><span>Prix unitaire</span> <input type="number" id="tx-p" step="any" min="0" required></label>
          <button type="submit" class="btn primary">Ajouter</button></form>` : '<p class="sub">Ajoutez d\'abord un actif à votre liste de suivi.</p>'}
        <div class="import"><label class="btn" for="tx-file">Importer un CSV de courtier</label><input type="file" id="tx-file" accept=".csv,text/csv" hidden>
          <span class="sub" id="tx-msg">Colonnes reconnues : date, symbole, type (achat, vente, dividende), quantité, prix.</span></div>
        ${S.tx.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Actif</th>
          <th scope="col">Quantité</th><th scope="col">Prix</th><th scope="col">Montant</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>
          ${[...S.tx].sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(t => `<tr><td>${t.date ? fDate.format(new Date(parseDay(t.date))) : "—"}</td>
            <td>${TX_TYPES[t.type]}</td><td class="ticker">${esc(t.ticker)}</td><td>${n2.format(t.qty).replace(/,00$/, "")}</td><td>${num(t.price)}</td>
            <td>${num(t.qty * t.price)}</td><td><button type="button" class="icon-btn" data-del="${t.id}" aria-label="Supprimer la transaction">×</button></td></tr>`).join("")}
          </tbody></table></div>` : ""}</section>
      <section aria-labelledby="t-dca"><h2 id="t-dca">Simulateur d'investissement mensuel</h2>
        <p class="sub">Et si vous aviez investi la même somme chaque mois ? Achat le premier jour de cotation de chaque mois, sans frais.</p>
        ${S.watch.length ? `<form class="alert-form" id="dca-form">
          <label class="field">Actif <select id="dca-t">${options}</select></label>
          <label class="field">Montant par mois <input type="number" id="dca-m" value="100" min="1" step="any" required></label>
          <label class="field">Durée <select id="dca-p"><option value="1y">1 an</option><option value="2y">2 ans</option><option value="5y" selected>5 ans</option><option value="max">Depuis l'origine</option></select></label>
          <button type="submit" class="btn primary">Simuler</button></form><div id="dca-out"></div>` : ""}</section>`;

    const valued = open.filter(r => r.valueEur > 0);
    if (valued.length && $("#alloc")) {
      $("#alloc").innerHTML = valued.map(r => `<span style="flex:${r.valueEur / totV};background:${color(slotOf(r.ticker))}" title="${esc(r.ticker)}"></span>`).join("");
      $("#alloc-lg").innerHTML = valued.map(r => `<li><span class="key" style="background:${color(slotOf(r.ticker))}"></span>${esc(r.ticker)} ${n1.format(r.valueEur / totV * 100)} %</li>`).join("");
    }
    if (open.length && $("#pf-curve")) drawPortfolioCurve(list, pos, curOf);
    if (valued.length && $("#pf-risk")) {
      api("/api/risk", { tickers: valued.map(r => r.ticker).join(","), weights: valued.map(r => r.valueEur.toFixed(2)).join(","),
                         period: S.period, sources: S.sources.join(","), cross: S.cross ? 1 : 0 })
        .then(r => { if (!$("#pf-risk")) return;
          $("#pf-risk").innerHTML = `<dl class="stats">${[["Volatilité annualisée", plainPct(r.volatility)], ["Ratio de Sharpe", r.sharpe == null ? "—" : n2.format(r.sharpe)],
            ["Diversification", r.diversification == null ? "—" : n2.format(r.diversification) + " ×"]].map(stat).join("")}</dl>
            <p class="sub">Sur ${r.days} séances communes, avec les pondérations actuelles. Sharpe calculé sans taux sans risque. Diversification : volatilité moyenne des positions divisée par celle du portefeuille (au-dessus de 1, les positions se compensent).</p>`; })
        .catch(e => $("#pf-risk") && ($("#pf-risk").innerHTML = `<p class="sub">Risque indisponible : ${esc(e.message)}</p>`));
    }
    const txType = $("#tx-type");
    txType?.addEventListener("change", () => {
      const div = txType.value === "dividende";
      $("#tx-q-lab span").textContent = div ? "Nombre de versements" : "Quantité";
      $("#tx-p-lab span").textContent = div ? "Montant par versement" : "Prix unitaire";
      if (div && !$("#tx-q").value) $("#tx-q").value = 1;
    });
    $("#tx-form")?.addEventListener("submit", e => {
      e.preventDefault();
      const qty = parseFloat($("#tx-q").value), price = parseFloat($("#tx-p").value);
      if (!(qty > 0) || !(price >= 0)) return;
      S.tx.push({ id: Date.now().toString(36), type: txType.value, ticker: $("#tx-t").value, date: $("#tx-d").value, qty, price });
      save(); renderPortfolio(host);
    });
    host.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => { S.tx = S.tx.filter(t => t.id !== b.dataset.del); save(); renderPortfolio(host); }));
    $("#tx-file").addEventListener("change", async e => {
      const file = e.target.files[0]; if (!file) return;
      const { txs, skipped } = parseBrokerCsv(await file.text());
      S.tx.push(...txs); save();
      await renderPortfolio(host);
      $("#tx-msg").textContent = `${txs.length} transaction(s) importée(s)${skipped ? `, ${skipped} ligne(s) ignorée(s)` : ""}. Ajoutez les actifs à votre liste pour voir leur cours.`;
    });
    $("#dca-form")?.addEventListener("submit", e => { e.preventDefault(); simulateDca($("#dca-t").value, parseFloat($("#dca-m").value), $("#dca-p").value); });
  }

  /** Valeur quotidienne du portefeuille et capital net investi, d'après les transactions et les cours chargés. */
  function drawPortfolioCurve(list, pos, curOf) {
    const tickers = new Set(pos.map(p => p.ticker));
    const dates = [...new Set(list.filter(a => tickers.has(a.ticker)).flatMap(a => a.dates))].sort();
    const closes = Object.fromEntries(list.map(a => [a.ticker, new Map(a.dates.map((d, k) => [d, a.close[k]]))]));
    const txs = S.tx.filter(t => t.type !== "dividende" && list.some(a => a.ticker === t.ticker)).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const held = {}, prev = {}, vPts = [], iPts = [];
    let invested = 0, i = 0;
    for (const d of dates) {
      while (i < txs.length && (txs[i].date || "") <= d) {
        const t = txs[i++], f = toEur(1, curOf(t.ticker)) ?? 0, sign = t.type === "achat" ? 1 : -1;
        held[t.ticker] = (held[t.ticker] || 0) + sign * t.qty; invested += sign * t.qty * t.price * f;
      }
      let v = 0;
      for (const [tk, q] of Object.entries(held)) {
        const c = closes[tk]?.get(d); if (c != null) prev[tk] = c;
        v += q * (prev[tk] ?? 0) * (toEur(1, curOf(tk)) ?? 0);
      }
      vPts.push([parseDay(d), v]); iPts.push([parseDay(d), invested]);
    }
    lineChart($("#pf-curve"), {
      series: [{ name: "Valeur", color: "var(--brand)", points: vPts }, { name: "Capital investi", color: "var(--muted)", dash: true, points: iPts }],
      height: 240, endLabels: true, sortTip: true, label: "Valeur du portefeuille", yFmt: v => n1.format(v / 1000).replace(/,0$/, "") + " k€", tipFmt: eur,
    });
  }

  /** Lecture tolérante d'un export CSV de courtier (séparateur , ; ou tabulation, nombres et dates à la française). */
  function parseBrokerCsv(text) {
    const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return { txs: [], skipped: 0 };
    const sep = [";", "\t", ","].map(c => [c, lines[0].split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
    const norm = v => v.trim().replace(/^"|"$/g, "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const head = lines[0].split(sep).map(norm);
    const find = keys => head.findIndex(h => keys.some(k => h === k || h.startsWith(k)));
    const col = { date: find(["date"]), ticker: find(["ticker", "symbole", "symbol", "code", "titre"]),
                  type: find(["type", "sens", "operation", "nature"]), qty: find(["quantite", "qte", "quantity", "nombre"]),
                  price: find(["prix", "cours", "price"]) };
    const toNum = v => parseFloat(String(v ?? "").replace(/\s| /g, "").replace(",", "."));
    const txs = []; let skipped = 0;
    for (const line of lines.slice(1)) {
      const c = line.split(sep).map(v => v.trim().replace(/^"|"$/g, ""));
      const kind = col.type < 0 ? "achat" : norm(c[col.type] || "");
      const type = /vente|sell|cession/.test(kind) ? "vente" : /divid/.test(kind) ? "dividende" : /achat|buy|souscr/.test(kind) ? "achat" : null;
      const ticker = (c[col.ticker] || "").toUpperCase(), qty = toNum(c[col.qty]), price = toNum(c[col.price]);
      let date = col.date < 0 ? "" : c[col.date] || "";
      const m = date.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
      if (m) date = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      if (!type || !/^[A-Z0-9.\-^=]{1,20}$/.test(ticker) || !(qty > 0) || !(price >= 0) || (date && !/^\d{4}-\d{2}-\d{2}/.test(date))) { skipped++; continue; }
      txs.push({ id: (Date.now() + txs.length).toString(36), type, ticker, date: date.slice(0, 10), qty, price });
    }
    return { txs, skipped };
  }

  async function simulateDca(ticker, amount, period) {
    const out = $("#dca-out");
    if (!(amount > 0)) return;
    out.innerHTML = '<p class="sub">Simulation en cours…</p>';
    try {
      const res = await api("/api/prices", { tickers: ticker, period, sources: S.sources.join(","), cross: S.cross ? 1 : 0 });
      const a = res.assets[0]; if (!a) throw new Error(res.errors[ticker] || "données indisponibles");
      let shares = 0, invested = 0, lastMonth = "";
      const vPts = [], iPts = [];
      a.dates.forEach((d, k) => {
        const c = a.close[k]; if (c == null) return;
        if (d.slice(0, 7) !== lastMonth) { lastMonth = d.slice(0, 7); shares += amount / c; invested += amount; }
        vPts.push([parseDay(d), shares * c]); iPts.push([parseDay(d), invested]);
      });
      const final = vPts[vPts.length - 1][1], gain = final - invested, cur = a.currency || "";
      out.innerHTML = `<p class="lede">${Math.round(invested / amount)} versements de ${num(amount)} ${esc(cur)} dans ${esc(a.name)} : ${num(invested)} investis, valeur finale ${num(final)} ${esc(cur)}, soit <span class="${gain >= 0 ? "up" : "down"}">${gain >= 0 ? "+" : "−"}${num(Math.abs(gain))} (${pct(gain / invested * 100)})</span>.</p>
        <div class="chart" id="dca-ch"></div><p class="sub">Montants dans la devise de cotation (${esc(cur || "inconnue")}). Les performances passées ne préjugent pas des performances futures.</p>`;
      lineChart($("#dca-ch"), {
        series: [{ name: "Valeur", color: "var(--brand)", points: vPts }, { name: "Versé", color: "var(--muted)", dash: true, points: iPts }],
        height: 220, endLabels: true, sortTip: true, label: "Simulation d'investissement mensuel", yFmt: v => n1.format(v / 1000).replace(/,0$/, "") + " k", tipFmt: num,
      });
    } catch (e) { out.innerHTML = `<p class="sub">Simulation impossible : ${esc(e.message)}</p>`; }
  }

  // ------------------------------------------------------------ Partage d'une liste
  function shareUrl() {
    const list = S.lists[S.listIdx];
    return `${location.origin}/#/partage?n=${encodeURIComponent(list.name)}&l=${encodeURIComponent(S.watch.map(w => w.id).join(","))}`;
  }
  function renderShare(host) {
    const qs = new URLSearchParams(location.hash.split("?")[1] || "");
    const ids = (qs.get("l") || "").split(",").map(x => x.trim().toUpperCase()).filter(x => /^[A-Z0-9.\-^=]{1,20}$/.test(x)).slice(0, CFG.max_tickers);
    const name = (qs.get("n") || "Liste partagée").slice(0, 40);
    host.innerHTML = `<h1>Liste partagée : ${esc(name)}</h1>
      ${ids.length ? `<p class="lede">${ids.length} actif(s) : ${ids.map(id => `${esc(id)} (${esc(label(id))})`).join(", ")}.</p>
        <p><button type="button" class="btn primary" id="share-import">Ajouter comme nouvelle liste</button></p>` : '<p class="lede">Ce lien ne contient aucun actif valide.</p>'}`;
    $("#share-import")?.addEventListener("click", () => {
      S.lists.push({ name, items: ids.map((id, k) => ({ id, slot: k + 1 })) });
      location.hash = "#/"; switchList(S.lists.length - 1);
    });
  }

  // ------------------------------------------------------------ Listes de suivi multiples
  function renderLists() {
    $("#list-select").innerHTML = S.lists.map((l, i) => `<option value="${i}" ${i === S.listIdx ? "selected" : ""}>${esc(l.name)} (${l.items.length})</option>`).join("");
    $("#list-del").disabled = S.lists.length < 2;
  }
  function switchList(i) {
    save(); S.listIdx = i; S.watch = S.lists[i].items; S.compare = []; save();
    data.clear(); errors.clear(); renderLists(); render(); reload();
  }

  // ------------------------------------------------------------ Résumé du jour
  async function showSummary() {
    const box = $("#summary-box"); box.hidden = false;
    box.innerHTML = '<p class="sub">Préparation du résumé…</p>';
    try {
      const res = await fetch(`/api/summary?${new URLSearchParams(query(S.watch.map(w => w.id)))}`);
      const md = await res.text(); if (!res.ok) throw new Error(md);
      const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
      box.innerHTML = `<div class="row"><h2>Résumé du jour</h2><span><a class="btn" href="${url}" download="resume-${new Date().toISOString().slice(0, 10)}.md">Télécharger (.md)</a>
        <button type="button" class="btn" id="summary-close">Fermer</button></span></div><pre class="summary">${esc(md)}</pre>`;
      $("#summary-close").addEventListener("click", () => { box.hidden = true; });
    } catch (e) { box.innerHTML = `<p class="sub">Résumé indisponible : ${esc(e.message)}</p>`; }
  }

  // ------------------------------------------------------------ Fiche actif
  function renderAsset(host, id) {
    const a = assets().find(x => x.ticker === id);
    if (!a) {
      host.innerHTML = slotOf(id) && ui.loading ? "" : `<div class="empty-state"><h1>${esc(id)} n'est pas dans votre liste</h1>
        <p class="lede">${errors.has(id) ? esc(errors.get(id)) : "Ajoutez-le pour voir ses cours et indicateurs."}</p>
        ${slotOf(id) ? "" : `<p><button type="button" class="btn primary" id="add-it">Ajouter ${esc(id)}</button></p>`}</div>`;
      $("#add-it")?.addEventListener("click", () => addTicker(id));
      return;
    }
    const m = metrics(a.close);
    const day = dayChange(a.close);
    const others = S.watch.map(w => w.id).filter(x => x !== id && data.has(x));
    // Fourchette des 52 dernières semaines (ou de la période si elle est plus courte)
    const lastT = a.t[a.t.length - 1];
    const yearIdx = a.t.findIndex(t => t >= lastT - 365 * 864e5);
    const yr = a.close.slice(Math.max(0, yearIdx)).filter(v => v != null);
    const yLo = Math.min(...yr), yHi = Math.max(...yr);
    const pos = yHi > yLo ? (m.last - yLo) / (yHi - yLo) * 100 : 50;
    const span = a.t.length && (lastT - a.t[0]) / 864e5 >= 360 ? "52 semaines" : "la période";
    const lastVol = [...a.volume].reverse().find(v => v);
    host.innerHTML = `<div class="asset-head"><div><h1>${esc(a.name)}</h1>
        <p class="ident">${esc(a.ticker)}, ${esc(a.category)}${a.currency ? `, cotation en ${esc(a.currency)}` : ""}</p></div>
        <div class="actions">${others.length ? `<a class="btn" href="#/comparer/${encodeURIComponent([id, others[0]].join(","))}">Comparer avec ${esc(others[0])}</a>` : ""}
        <button type="button" class="btn" id="rm">Retirer de la liste</button></div></div>
      <div class="row"><dl class="stats">${[
        ["Dernier cours", num(m.last)],
        ["Variation du jour", day == null ? "—" : `<span class="${day >= 0 ? "up" : "down"}">${day >= 0 ? "▲" : "▼"} ${pct(day, n2)}</span>`],
        ["Performance", pct(m.perf)], ["Volatilité annualisée", plainPct(m.vol)], ["Baisse max.", pct(m.dd)],
        ["Volume", lastVol ? n1.format(lastVol / 1e6).replace(/,0$/, "") + " M" : "—"], ["Tendance", trendCell(a.trend)],
      ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></div>
      <div class="range52" aria-label="Position du cours dans sa fourchette sur ${span}">
        <span class="lab">Plus bas ${span}<b>${num(yLo)}</b></span>
        <span class="track"><span class="mark" style="left:${pos.toFixed(1)}%"></span></span>
        <span class="lab r">Plus haut ${span}<b>${num(yHi)}</b></span></div>
      <div class="chart-wrap" id="chart-wrap">
        <div class="chart-tools"><div class="ranges" id="ct-mode" role="group" aria-label="Type de graphique"></div>
          <ul class="toggles" id="ct-show" aria-label="Indicateurs affichés"></ul></div>
        <div class="chart-tools"><div class="toggles" id="ct-draw" role="group" aria-label="Outils de dessin"></div>
          <button type="button" class="btn" id="ct-full">Mode présentation</button></div>
        <div class="chart" id="ch"></div>
      </div>
      <section aria-labelledby="t-sig"><h2 id="t-sig">Signaux techniques</h2><div id="sig-box"><p class="sub">Analyse en cours…</p></div></section>
      <section aria-labelledby="t-bt"><h2 id="t-bt">Backtest de stratégies</h2><div id="bt-box"><p class="sub">Analyse en cours…</p></div></section>
      <section aria-labelledby="t-bm"><h2 id="t-bm">Face à un indice</h2><div id="bm-box"><p class="sub">Analyse en cours…</p></div></section>
      <section aria-labelledby="t-sea"><h2 id="t-sea">Saisonnalité sur 5 ans</h2><div id="sea-box"><p class="sub">Chargement de l'historique…</p></div></section>
      <section aria-labelledby="t-ev"><h2 id="t-ev">Agenda et actualités</h2><div id="ev-box"><p class="sub">Chargement…</p></div></section>
      <section aria-labelledby="t-al"><h2 id="t-al">Alertes de cours</h2><div id="alerts-box"></div></section>
      <section aria-labelledby="t-rel"><h2 id="t-rel">Fiabilité des données</h2><div id="rel"></div></section>`;
    $("#rm").addEventListener("click", () => removeTicker(id));

    const TOGGLES = [["mm20", "MM 20", "var(--s1)"], ["mm50", "MM 50", "var(--s2)"], ["bb", "Bollinger", "var(--s7)"],
      ["volume", "Volume", "var(--muted)"], ["rsi", "RSI", "var(--s7)"], ["macd", "MACD", "var(--s1)"], ["signals", "Signaux", "var(--up)"]];
    const draw = () => {
      $("#ct-mode").innerHTML = [["candles", "Chandeliers"], ["line", "Ligne"]].map(([k, l]) =>
        `<button type="button" data-k="${k}" aria-pressed="${S.chart.mode === k}">${l}</button>`).join("");
      $("#ct-mode").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { S.chart.mode = b.dataset.k; save(); draw(); }));
      $("#ct-show").innerHTML = TOGGLES.map(([k, l, c]) => `<li><button type="button" data-k="${k}" aria-pressed="${S.chart.show.includes(k)}">
        <span class="key" style="background:${c}"></span>${l}</button></li>`).join("");
      $("#ct-show").querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
        const k = b.dataset.k;
        S.chart.show = S.chart.show.includes(k) ? S.chart.show.filter(x => x !== k) : [...S.chart.show, k];
        save(); draw();
      }));
      const DRAW = [["hline", "Ligne horizontale"], ["trend", "Tendance"], ["fib", "Fibonacci"]];
      const mine = S.drawings[a.ticker] || [];
      $("#ct-draw").innerHTML = DRAW.map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${ui.tool === k}">${l}</button>`).join("")
        + (mine.length ? `<button type="button" data-clear="1">Effacer les tracés (${mine.length})</button>` : "")
        + (ui.tool ? `<span class="sub draw-hint">${ui.tool === "hline" ? "Cliquez sur le graphique pour placer la ligne." : "Cliquez deux points sur le graphique."}</span>` : "");
      $("#ct-draw").querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => { ui.tool = ui.tool === b.dataset.k ? null : b.dataset.k; draw(); }));
      $("#ct-draw").querySelector("[data-clear]")?.addEventListener("click", () => { delete S.drawings[a.ticker]; save(); draw(); });
      const full = document.fullscreenElement === $("#chart-wrap");
      priceChart($("#ch"), a, {
        mode: S.chart.mode, show: new Set(S.chart.show), label: `Cours de ${a.ticker}`,
        signals: ui.analysisCur?.ticker === a.ticker ? ui.analysisCur.signals : null,
        drawings: mine, tool: ui.tool, mainH: full ? Math.max(320, innerHeight - 330) : 300,
        onAdd: d => { (S.drawings[a.ticker] ||= []).push(d); ui.tool = null; save(); draw(); },
      });
    };
    ui.analysisCur = null;
    draw();
    $("#ct-full").addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen(); else $("#chart-wrap").requestFullscreen?.();
    });
    document.onfullscreenchange = () => { if ($("#chart-wrap")) { $("#ct-full").textContent = document.fullscreenElement ? "Quitter la présentation" : "Mode présentation"; draw(); } };
    renderAlerts($("#alerts-box"), a);
    renderReliability($("#rel"), a);
    loadAssetExtras(a, draw);
  }

  function renderReliability(host, a) {
    const c = a.crosscheck;
    if (!c) {
      host.innerHTML = `<p class="sub">Croisement désactivé : les cours viennent de ${esc(a.source)}, première source disponible.</p>
        <p><button type="button" class="btn" id="enable-cross">Croiser les sources</button></p>`;
      $("#enable-cross").addEventListener("click", () => { S.cross = true; save(); renderSources(); reload(); });
      return;
    }
    const [cls, icon, text] = STATUS[c.status];
    const n = c.n_sources;
    let summary;
    if (c.status === "unique") summary = `Une seule source couvre cet actif avec vos réglages (${esc(c.sources[0].source)}) : les cours ne peuvent pas être recoupés.`;
    else summary = `Cours retenu : médiane de ${n} sources. Écart moyen avec la médiane : ${n2.format(c.mean_gap)} %, `
      + `${c.divergent_days} jour${c.divergent_days > 1 ? "s" : ""} sur ${c.compared_days} au-delà de la tolérance de ${n1.format(c.tolerance)} %.`;
    const possible = inst(a.ticker)?.sources || [];
    const missing = possible.filter(s => !S.sources.includes(s) || !CFG.sources.find(x => x.name === s)?.available);
    const advice = n < 3 && missing.length
      ? `<p class="sub">Pour atteindre 3 sources, activez : ${missing.map(s => {
          const src = CFG.sources.find(x => x.name === s);
          return esc(src.label) + (src.available ? "" : ` (clé gratuite, variable ${esc(src.key_env)})`);
        }).join(", ")}.</p>`
      : n < 3 ? '<p class="sub">Aucune autre source gratuite ne couvre cet actif.</p>' : "";
    host.innerHTML = `<p><span class="badge ${cls}">${consensusGlyph()} ${text}</span></p><p class="lede">${summary}</p>
      ${a.note ? `<p class="note">${esc(a.note)}</p>` : ""}${advice}
      <div class="table-wrap"><table><thead><tr><th scope="col">Source</th><th scope="col">Dernier cours</th><th scope="col">Date</th>
        <th scope="col">Écart moyen</th><th scope="col">Écart max.</th><th scope="col">Séances</th></tr></thead><tbody>
        ${c.sources.map(s => `<tr><td>${esc(s.source)}</td><td>${num(s.last_close)}</td><td>${fDate.format(new Date(parseDay(s.last_date)))}</td>
          <td>${s.mean_gap == null ? "—" : n2.format(s.mean_gap) + " %"}</td><td>${s.max_gap == null ? "—" : n2.format(s.max_gap) + " %"}</td>
          <td>${s.days}</td></tr>`).join("")}</tbody></table></div>
      ${c.errors?.length ? `<p class="sub">Sources en échec : ${c.errors.map(esc).join(" ; ")}</p>` : ""}
      ${c.gap_series && c.n_sources > 1 ? `<h3 class="h3">Écart de chaque source avec la médiane, séance par séance</h3><div class="chart" id="gap-ch"></div>` : ""}`;
    if (c.gap_series && c.n_sources > 1) {
      const t = c.gap_series.dates.map(parseDay);
      lineChart($("#gap-ch"), {
        series: Object.entries(c.gap_series.gaps).map(([src, vals], i) => ({ name: src, color: color(i + 1), points: t.map((tt, k) => [tt, vals[k]]) })),
        height: 200, baseline: 0, sortTip: true, label: "Écart des sources avec la médiane",
        yFmt: v => n2.format(v).replace(/,00$/, "") + " %", tipFmt: v => n2.format(v) + " %",
      });
    }
  }

  // ------------------------------------------------------------ Fiche actif : analyses chargées à la demande
  const BENCHMARKS = [["^FCHI", "CAC 40"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq Composite"], ["^STOXX50E", "Euro Stoxx 50"], ["^N225", "Nikkei 225"]];
  const still = id => route().view === "actif" && route().arg === id;
  async function cached(key, fn) {
    if (!ui.cache.has(key)) ui.cache.set(key, fn().catch(e => { ui.cache.delete(key); throw e; }));
    return ui.cache.get(key);
  }
  function loadAssetExtras(a, redraw) {
    const id = a.ticker, base = { sources: S.sources.join(","), cross: S.cross ? 1 : 0 };
    cached(`an|${id}|${S.period}|${base.sources}|${base.cross}|${S.bench}`, () => api("/api/analysis", { ...base, ticker: id, period: S.period, benchmark: S.bench }))
      .then(res => { if (!still(id)) return; ui.analysisCur = res; redraw(); renderSignals(res); renderBacktest(res); renderBench(res, a); })
      .catch(e => { if (still(id)) for (const b of ["#sig-box", "#bt-box", "#bm-box"]) $(b).innerHTML = `<p class="sub">Analyse indisponible : ${esc(e.message)}</p>`; });
    cached(`sea|${id}|${base.sources}|${base.cross}`, () => api("/api/seasonality", { ...base, ticker: id }))
      .then(res => still(id) && renderSeason(res))
      .catch(e => still(id) && ($("#sea-box").innerHTML = `<p class="sub">Saisonnalité indisponible : ${esc(e.message)}</p>`));
    cached(`ev|${id}`, () => api("/api/events", { ticker: id }))
      .then(res => still(id) && renderEvents(res))
      .catch(e => still(id) && ($("#ev-box").innerHTML = `<p class="sub">Agenda indisponible : ${esc(e.message)}</p>`));
  }

  function renderSignals(res) {
    const recent = [...res.signals].reverse().slice(0, 8);
    $("#sig-box").innerHTML = `<p class="sub">Croisements des moyennes mobiles 20 / 50 et sorties des bandes de Bollinger, ${periodText()}. Activez « Signaux » sur le graphique pour les voir en place.</p>`
      + (recent.length ? `<ul class="sig-list">${recent.map(sg => {
          const up = sg.type === "golden" || sg.type === "bb_up";
          return `<li><span class="${up ? "up" : "down"}">${up ? "▲" : "▼"}</span><span>${fDate.format(new Date(parseDay(sg.date)))}</span><span>${esc(sg.label)}</span><b>${num(sg.price)}</b></li>`;
        }).join("")}</ul>` : '<p class="sub">Aucun signal sur la période.</p>');
  }

  function renderBacktest(res) {
    const box = $("#bt-box");
    if (!res.backtests.length) { box.innerHTML = `<p class="sub">${esc(res.backtest_error || "Pas assez d'historique : choisissez une période plus longue.")}</p>`; return; }
    ui.bt = Math.min(ui.bt || 0, res.backtests.length - 1);
    const b = res.backtests[ui.bt];
    const better = b.return > b.buy_hold;
    box.innerHTML = `<div class="ranges" id="bt-tabs" role="group" aria-label="Stratégie">${res.backtests.map((x, i) =>
        `<button type="button" data-i="${i}" aria-pressed="${i === ui.bt}">${esc(x.label.split(" :")[0].replace("Croisement des moyennes mobiles 20 / 50 jours", "Croisement MM"))}</button>`).join("")}</div>
      <p class="lede">${esc(b.label)}. ${periodText().replace(/^./, c => c.toUpperCase())}, la stratégie ${better ? "fait mieux" : "fait moins bien"} que garder l'actif : ${pct(b.return)} contre ${pct(b.buy_hold)}.</p>
      <dl class="stats">${[["Stratégie", pct(b.return)], ["Achat-conservation", pct(b.buy_hold)], ["Baisse max. stratégie", pct(b.max_drawdown)],
        ["Baisse max. conservation", pct(b.buy_hold_drawdown)], ["Allers-retours", String(b.trades)],
        ["Gagnants", b.win_rate == null ? "—" : plainPct(b.win_rate)], ["Temps investi", plainPct(b.exposure)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <div class="chart" id="bt-ch"></div>
      <p class="sub">Simulation sur l'historique, frais de ${n1.format(b.fees)} % par ordre, décision prise à la clôture et appliquée le lendemain. Les performances passées ne préjugent pas des performances futures.</p>`;
    const t = b.curve.dates.map(parseDay);
    lineChart($("#bt-ch"), {
      series: [{ name: "Stratégie", color: "var(--brand)", points: t.map((x, k) => [x, b.curve.strategy[k]]) },
               { name: "Achat-conservation", color: "var(--muted)", dash: true, points: t.map((x, k) => [x, b.curve.buy_hold[k]]) }],
      height: 220, baseline: 100, endLabels: true, sortTip: true, label: "Valeur de 100 investis",
      yFmt: v => n1.format(v).replace(/,0$/, ""), tipFmt: v => pct(v - 100),
    });
    box.querySelectorAll("#bt-tabs button").forEach(x => x.addEventListener("click", () => { ui.bt = +x.dataset.i; renderBacktest(res); }));
  }

  function renderBench(res, a) {
    const b = res.benchmark;
    const options = BENCHMARKS.map(([k, l]) => `<option value="${k}" ${k === S.bench ? "selected" : ""}>${l}</option>`).join("");
    const head = `<label class="field">Indice de référence <select id="bm-sel">${options}</select></label>`;
    if (!b) { $("#bm-box").innerHTML = head + `<p class="sub">${esc(res.benchmark_error || "Comparaison indisponible pour cet actif.")}</p>`; }
    else {
      const beta = b.beta;
      const reading = beta == null ? "" : beta > 1.2 ? `amplifie les mouvements de l'indice (bêta ${n2.format(beta)})`
        : beta < 0.8 && beta >= 0 ? `bouge moins que l'indice (bêta ${n2.format(beta)})`
        : beta < 0 ? `évolue plutôt à l'inverse de l'indice (bêta ${n2.format(beta)})` : `suit l'indice de près (bêta ${n2.format(beta)})`;
      $("#bm-box").innerHTML = head + `<p class="lede">${esc(a.name)} ${reading} et ${b.outperformance >= 0 ? "le bat" : "fait moins bien"} de ${pct(Math.abs(b.outperformance)).replace("+", "")} ${periodText()}.</p>
        <dl class="stats">${[["Bêta", n2.format(b.beta)], ["Corrélation", n2.format(b.correlation)], [`Performance ${esc(a.ticker)}`, pct(b.performance)],
          [`Performance ${esc(b.name)}`, pct(b.benchmark_performance)], ["Écart", pct(b.outperformance)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
        <p class="sub">Calculé sur ${b.days} séances communes. Bêta 1 : l'actif varie comme l'indice ; 2 : deux fois plus fort.</p>`;
    }
    $("#bm-sel").addEventListener("change", e => { S.bench = e.target.value; save(); render(); });
  }

  function renderSeason(res) {
    if (!res.years.length) { $("#sea-box").innerHTML = '<p class="sub">Pas assez d\'historique.</p>'; return; }
    const cell = v => v == null ? "<td>—</td>" : `<td style="background:color-mix(in oklab, var(--${v >= 0 ? "up" : "down"}) ${Math.round(Math.min(1, Math.abs(v) / 10) * 55)}%, transparent)">${pct(v)}</td>`;
    $("#sea-box").innerHTML = `<p class="sub">Performance de chaque mois, par année. La dernière ligne donne la moyenne et la part d'années positives.</p>
      <div class="table-wrap"><table class="matrix season"><thead><tr><th scope="col">Année</th>${res.months.map(m => `<th scope="col">${m}</th>`).join("")}</tr></thead><tbody>
      ${[...res.years].reverse().map(y => `<tr><th scope="row">${y}</th>${res.table[y].map(cell).join("")}</tr>`).join("")}
      <tr class="avg"><th scope="row">Moyenne</th>${res.average.map(a => a.mean == null ? "<td>—</td>" : `<td>${pct(a.mean)}<small>${n1.format(a.positive).replace(/,0$/, "")} % positives</small></td>`).join("")}</tr>
      </tbody></table></div>`;
  }

  function renderEvents(res) {
    const today = new Date().toISOString().slice(0, 10);
    const cal = res.calendar.map(e => `<li><span class="${e.date >= today ? "badge warn" : "badge"}">${e.date >= today ? "À venir" : "Passé"}</span>
      <span>${fDate.format(new Date(parseDay(e.date)))}</span><span>${esc(e.label)}</span></li>`).join("");
    const div = res.dividends.length ? `<p class="sub">Derniers dividendes : ${res.dividends.slice(0, 4).map(d => `${num(d.amount)} le ${fDate.format(new Date(parseDay(d.date)))}`).join(" ; ")}.</p>` : "";
    const news = res.news.map(n => `<li><span class="sub">${n.date ? fDate.format(new Date(parseDay(n.date))) : ""}${n.publisher ? ", " + esc(n.publisher) : ""}</span>
      ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}</li>`).join("");
    $("#ev-box").innerHTML = `<div class="ev-cols"><div><h3 class="h3">Agenda</h3>${cal ? `<ul class="ev-list">${cal}</ul>` : '<p class="sub">Aucune date connue pour cet actif.</p>'}${div}</div>
      <div><h3 class="h3">Actualités</h3>${news ? `<ul class="news">${news}</ul>` : '<p class="sub">Aucune actualité.</p>'}</div></div>
      <p class="sub">Source : ${esc(res.source)}. Les liens s'ouvrent dans votre navigateur.</p>`;
  }

  // ------------------------------------------------------------ Comparaison
  function renderCompare(host, arg) {
    const available = assets();
    if (!S.watch.length) return emptyState(host);
    if (arg) {  // lien direct #/comparer/A,B
      S.compare = arg.split(",").map(x => x.toUpperCase()).filter(x => slotOf(x)).slice(0, 4);
      save();
      history.replaceState(null, "", "#/comparer");
    }
    S.compare = S.compare.filter(x => slotOf(x));
    if (S.compare.length < 2) S.compare = [...new Set([...S.compare, ...available.map(a => a.ticker)])].slice(0, 2);
    const chosen = S.compare.map(id => available.find(a => a.ticker === id)).filter(Boolean);
    if (!chosen.some(a => a.ticker === S.ref)) S.ref = chosen[0]?.ticker;

    host.innerHTML = `<h1 id="verdict">Comparer des actifs</h1><p class="lede" id="verdict-sub"></p>
      <div class="row"><div><p class="sub" style="margin-bottom:8px">Actifs comparés (2 à 4)</p><ul class="chips" id="chips"></ul></div>
        <label class="field">Référence <select id="ref"></select></label></div>
      <div id="cmp"></div>`;
    $("#chips").innerHTML = S.watch.map(w => `<li><button type="button" data-id="${esc(w.id)}" aria-pressed="${S.compare.includes(w.id)}"
      ${data.has(w.id) ? "" : "disabled"}><span class="swatch" style="background:${color(w.slot)}"></span>${esc(w.id)}</button></li>`).join("");
    $("#chips").querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      const id = b.dataset.id;
      if (S.compare.includes(id)) { if (S.compare.length > 2) S.compare = S.compare.filter(x => x !== id); }
      else if (S.compare.length < 4) S.compare.push(id);
      else { $("#verdict-sub").textContent = "4 actifs maximum : désélectionnez-en un d'abord."; return; }
      save(); renderCompare(host);
    }));
    $("#ref").innerHTML = chosen.map(a => `<option value="${esc(a.ticker)}" ${a.ticker === S.ref ? "selected" : ""}>${esc(a.ticker)}</option>`).join("");
    $("#ref").addEventListener("change", e => { S.ref = e.target.value; save(); renderCompare(host); });

    if (chosen.length < 2) { $("#cmp").innerHTML = '<p class="empty">Ajoutez au moins deux actifs à votre liste pour les comparer.</p>'; return; }

    // Alignement sur les dates communes (les cryptos cotent le week-end, pas les actions)
    const maps = chosen.map(a => new Map(a.dates.map((d, k) => [d, a.close[k]])));
    const common = chosen[0].dates.filter(d => maps.every(mp => mp.get(d) != null));
    if (common.length < 3) { $("#cmp").innerHTML = '<p class="empty">Ces actifs n\'ont pas assez de séances en commun sur cette période.</p>'; return; }
    const tCommon = common.map(parseDay);
    const aligned = chosen.map((a, i) => ({ a, closes: common.map(d => maps[i].get(d)) }));
    aligned.forEach(x => { x.m = metrics(x.closes); x.base = x.closes.map(v => v / x.closes[0] * 100); });

    const by = (k, better) => aligned.filter(x => x.m[k] != null).sort((p, q) => better(p.m[k], q.m[k]) ? -1 : 1)[0];
    const bestPerf = by("perf", (u, v) => u > v), lowVol = by("vol", (u, v) => u < v), bestRatio = by("ratio", (u, v) => u > v);
    $("#verdict").textContent = `${bestPerf.a.name} fait la meilleure performance ${periodText()}`;
    $("#verdict-sub").textContent = `${pct(bestPerf.m.perf)} sur les ${common.length} séances communes. `
      + `${lowVol.a.name} est le moins volatil (${plainPct(lowVol.m.vol)}) et `
      + `${bestRatio.a.name} offre le meilleur rendement par unité de risque.`;

    const ref = aligned.find(x => x.a.ticker === S.ref) || aligned[0];
    $("#cmp").innerHTML = `<section aria-labelledby="t-b100"><h2 id="t-b100">Performance en base 100</h2>
        <p class="sub">Tous les actifs partent de 100 à la première séance commune.</p><div class="chart" id="c-b100"></div></section>
      <section aria-labelledby="t-side"><h2 id="t-side">Indicateurs côte à côte</h2>
        <p class="sub">★ meilleure valeur de la ligne. Rendement / volatilité : performance divisée par la volatilité (plus c'est haut, mieux le risque est rémunéré).</p>
        <div class="table-wrap"><table id="side"></table></div></section>
      <section aria-labelledby="t-rel"><h2 id="t-rel">Écart de performance avec ${esc(ref.a.ticker)}</h2>
        <p class="sub">Au-dessus de 0 : l'actif fait mieux que la référence depuis le début de la période.</p><div class="chart" id="c-rel"></div></section>
      <section aria-labelledby="t-cor"><h2 id="t-cor">Corrélation des rendements journaliers</h2>
        <p class="sub" id="cor-sub"></p><div class="table-wrap"><table class="matrix" id="cor"></table></div></section>`;

    lineChart($("#c-b100"), {
      series: aligned.map(x => ({ name: x.a.ticker, color: x.a.color, points: tCommon.map((t, k) => [t, x.base[k]]) })),
      height: 320, baseline: 100, endLabels: true, sortTip: true, label: "Performance comparée en base 100",
      yFmt: v => n1.format(v).replace(/,0$/, ""), tipFmt: v => pct(v - 100),
    });

    const ROWS = [
      ["Performance", x => x.m.perf, pct, "max"], ["Volatilité annualisée", x => x.m.vol, plainPct, "min"],
      ["Baisse max. depuis un sommet", x => x.m.dd, pct, "max"], ["Rendement / volatilité", x => x.m.ratio, v => v == null ? "—" : n2.format(v), "max"],
      ["Dernier cours", x => x.m.last, num, null], ["Tendance (MM20 / MM50)", x => x.a.trend, trendCell, null],
      ["Catégorie", x => x.a.category, esc, null], ["Sources", x => x.a, reliability, null],
    ];
    $("#side").innerHTML = `<thead><tr><th scope="col">Indicateur</th>${aligned.map(x =>
      `<th scope="col"><span class="asset"><span class="swatch" style="background:${x.a.color}"></span><span class="ticker">${esc(x.a.ticker)}</span></span></th>`).join("")}</tr></thead><tbody>`
      + ROWS.map(([name, get, fmt, rule]) => {
        const vals = aligned.map(get);
        const nums = vals.filter(v => typeof v === "number");
        const target = rule === "max" ? Math.max(...nums) : rule === "min" ? Math.min(...nums) : null;
        return `<tr><th scope="row">${name}</th>${vals.map(v => {
          const best = rule && nums.length > 1 && v === target;
          return `<td${best ? ' class="best"' : ""}>${fmt(v)}${best ? '<span class="sr-only"> (meilleur)</span>' : ""}</td>`;
        }).join("")}</tr>`;
      }).join("") + "</tbody>";

    lineChart($("#c-rel"), {
      series: aligned.filter(x => x !== ref).map(x => ({ name: x.a.ticker, color: x.a.color,
        points: tCommon.map((t, k) => [t, (x.base[k] / ref.base[k] - 1) * 100]) })),
      height: 260, baseline: 0, endLabels: true, sortTip: true, label: `Écart de performance avec ${ref.a.ticker}`,
      yFmt: v => (v > 0 ? "+" : "") + n1.format(v).replace(/,0$/, ""), tipFmt: v => pct(v),
    });

    const rets = aligned.map(x => x.closes.slice(1).map((v, k) => v / x.closes[k] - 1));
    const corr = aligned.map((_, i) => aligned.map((_, j) => i === j ? 1 : correlation(rets[i], rets[j])));
    let pair = null;
    for (let i = 0; i < aligned.length; i++) for (let j = i + 1; j < aligned.length; j++) {
      if (corr[i][j] != null && (!pair || Math.abs(corr[i][j]) > Math.abs(pair.c))) pair = { i, j, c: corr[i][j] };
    }
    const word = c => Math.abs(c) >= .7 ? "forte" : Math.abs(c) >= .4 ? "modérée" : "faible";
    $("#cor-sub").textContent = "1 : les actifs évoluent ensemble ; 0 : indépendants ; −1 : en sens inverse. Diversifier, c'est associer des actifs peu corrélés."
      + (pair ? ` Lien le plus marqué : ${aligned[pair.i].a.ticker} et ${aligned[pair.j].a.ticker} (corrélation ${word(pair.c)}, ${n2.format(pair.c)}).` : "");
    const cell = c => {
      if (c == null) return "<td>—</td>";
      const hue = c >= 0 ? "--s1" : "--brass-mark";
      return `<td style="background:color-mix(in oklab, var(${hue}) ${Math.round(Math.abs(c) * 55)}%, transparent)">${n2.format(c)}</td>`;
    };
    $("#cor").innerHTML = `<thead><tr><th scope="col"><span class="sr-only">Actif</span></th>${aligned.map(x => `<th scope="col">${esc(x.a.ticker)}</th>`).join("")}</tr></thead>
      <tbody>${aligned.map((x, i) => `<tr><th scope="row">${esc(x.a.ticker)}</th>${corr[i].map(cell).join("")}</tr>`).join("")}</tbody>`;
  }

  // ------------------------------------------------------------ Catalogue
  function renderCatalogue(host) {
    host.innerHTML = `<h1>Catalogue des actifs</h1>
      <p class="lede">${CFG.instruments.length} actifs suivis par catégorie, avec les sources qui peuvent les fournir. Un symbole absent du catalogue peut aussi être ajouté depuis la recherche.</p>
      <div class="row"><input type="search" id="cat-filter" placeholder="Filtrer le catalogue" aria-label="Filtrer le catalogue" style="max-width:320px"></div>
      <div id="cats"></div>`;
    const draw = () => {
      const q = $("#cat-filter").value.trim().toLowerCase();
      $("#cats").innerHTML = CFG.categories.map(cat => {
        const items = CFG.instruments.filter(i => i.category === cat
          && (!q || i.name.toLowerCase().includes(q) || i.id.toLowerCase().includes(q)));
        if (!items.length) return "";
        return `<section class="cat" aria-labelledby="cat-${esc(cat)}"><h2 id="cat-${esc(cat)}">${esc(cat)}</h2>
          <div class="table-wrap"><table><thead><tr><th scope="col">Actif</th><th scope="col">Symbole</th><th scope="col">Devise</th>
            <th scope="col" style="text-align:left">Sources possibles</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>
          ${items.map(i => {
            const followed = slotOf(i.id);
            return `<tr><td><b>${esc(i.name)}</b></td><td>${esc(i.id)}</td><td>${esc(i.currency)}</td>
              <td class="src-list">${i.sources.length} : ${i.sources.map(srcLabel).map(esc).join(", ")}</td>
              <td>${followed ? `<button type="button" class="btn" data-rm="${esc(i.id)}">Retirer</button>`
                : `<button type="button" class="btn primary" data-add="${esc(i.id)}">Ajouter</button>`}</td></tr>`;
          }).join("")}</tbody></table></div></section>`;
      }).join("") || '<p class="empty">Aucun actif ne correspond à ce filtre.</p>';
      $("#cats").querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => { addTicker(b.dataset.add); draw(); }));
      $("#cats").querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { removeTicker(b.dataset.rm); }));
    };
    $("#cat-filter").addEventListener("input", draw);
    draw();
  }

  // ------------------------------------------------------------ Démarrage
  async function init() {
    try {
      CFG = await api("/api/config", {});
    } catch (e) {
      setStatus("error", `Le serveur ne répond pas : ${e.message}`);
      return;
    }
    const valid = new Set(CFG.sources.map(s => s.name));
    S.lists = store.get("lists", null)
      || [{ name: "Ma liste", items: store.get("watch", null) || CFG.watchlist.map((id, k) => ({ id, slot: k + 1 })) }];
    S.listIdx = Math.min(store.get("listIdx", 0), S.lists.length - 1);
    S.watch = S.lists[S.listIdx].items;
    S.period = PERIODS[store.get("period")] ? store.get("period") : "1y";
    S.sources = (store.get("sources", null) || CFG.default_sources).filter(s => valid.has(s));
    if (!S.sources.length) S.sources = ["yahoo"];
    S.cross = store.get("cross", true);
    S.compare = store.get("compare", []);
    S.ref = store.get("ref", null);
    S.chart = store.get("chart", null) || { mode: "candles", show: ["mm20", "mm50", "volume"] };
    S.drawings = store.get("drawings", {});
    S.notify = store.get("notify", false);
    // Anciennes positions (quantité + prix de revient) converties en transactions d'achat
    S.tx = store.get("tx", null) || (store.get("portfolio", []) || []).map(p => ({ id: p.id, type: "achat", ticker: p.ticker, date: "", qty: p.qty, price: p.cost }));
    S.bench = store.get("bench", "^FCHI");
    S.alerts = store.get("alerts", []);
    S.portfolio = store.get("portfolio", []);
    S.auto = store.get("auto", false);
    S.heat = store.get("heat", "day");

    // Rafraîchissement automatique (données de moins d'une minute)
    let autoTimer = null;
    const setAuto = on => {
      S.auto = on; save(); $("#auto").checked = on;
      clearInterval(autoTimer);
      if (on) autoTimer = setInterval(() => { if (!document.hidden) reload(true); }, 60000);
    };
    $("#auto").addEventListener("change", e => setAuto(e.target.checked));
    setAuto(S.auto);

    // Listes de suivi
    renderLists();
    $("#list-select").addEventListener("change", e => switchList(+e.target.value));
    $("#list-new").addEventListener("click", () => {
      const name = (prompt("Nom de la nouvelle liste :", `Liste ${S.lists.length + 1}`) || "").trim().slice(0, 40);
      if (name) { S.lists.push({ name, items: [] }); switchList(S.lists.length - 1); }
    });
    $("#list-ren").addEventListener("click", () => {
      const name = (prompt("Nouveau nom de la liste :", S.lists[S.listIdx].name) || "").trim().slice(0, 40);
      if (name) { S.lists[S.listIdx].name = name; save(); renderLists(); }
    });
    $("#list-del").addEventListener("click", () => {
      if (S.lists.length < 2 || !confirm(`Supprimer la liste « ${S.lists[S.listIdx].name} » ?`)) return;
      S.lists.splice(S.listIdx, 1); S.listIdx = 0; S.watch = S.lists[0].items; switchList(0);
    });
    $("#share").addEventListener("click", async () => {
      const url = shareUrl();
      try { await navigator.clipboard.writeText(url); $("#search-msg").textContent = "Lien de partage copié."; }
      catch { prompt("Copiez ce lien :", url); }
    });
    // Application installable (s'ouvre aussi hors ligne avec les derniers cours)
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

    // Raccourcis : « / » pour chercher, Échap pour quitter la recherche
    document.addEventListener("keydown", e => {
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
      if (e.key === "/" && !typing) { e.preventDefault(); $("#search").focus(); }
      else if (e.key === "Escape" && document.activeElement === $("#search")) $("#search").blur();
    });

    $("#search").addEventListener("input", () => { activeResult = -1; showResults(); });
    $("#search").addEventListener("blur", () => setTimeout(closeResults, 100));
    $("#search").addEventListener("keydown", e => {
      const opts = [...$("#results").querySelectorAll("button")];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!opts.length) return;
        activeResult = (activeResult + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
        opts.forEach((o, k) => o.setAttribute("aria-selected", String(k === activeResult)));
        $("#search").setAttribute("aria-activedescendant", opts[activeResult].id);
      } else if (e.key === "Escape") closeResults();
    });
    $("#search-form").addEventListener("submit", e => {
      e.preventDefault();
      const opts = [...$("#results").querySelectorAll("button")];
      const pick = opts[activeResult] || opts[0];
      addTicker(pick ? pick.dataset.id : $("#search").value);
    });
    $("#cross").addEventListener("change", e => { S.cross = e.target.checked; save(); reload(); });
    window.addEventListener("hashchange", render);
    let timer;
    window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(render, 150); });

    renderPeriods();
    renderSources();
    render();
    reload();
  }
  init();
})();
