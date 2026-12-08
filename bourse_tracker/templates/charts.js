/* Bibliothèque partagée (tableau de bord et application) : formats, indicateurs, graphiques SVG. */
(function (global) {
  "use strict";
  const DAY = 864e5;
  const n2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const n1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const fDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  const fMonth = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" });
  const fMonthY = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" });

  const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "");
  const ok = v => v != null && isFinite(v);
  const pct = (v, f = n1) => ok(v) ? sign(v) + f.format(Math.abs(v)) + " %" : "—";
  const plainPct = v => ok(v) ? n1.format(v) + " %" : "—";
  const num = v => ok(v) ? n2.format(v) : "—";
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parseDay = d => Date.parse(d + "T00:00:00Z");
  const color = slot => slot >= 1 && slot <= 8 ? `var(--s${slot})` : "var(--muted)";

  /** Indicateurs sur une liste de cours (valeurs nulles ignorées). */
  function metrics(values) {
    const c = values.filter(v => v != null);
    if (c.length < 2) return { last: c[0] ?? null, perf: null, vol: null, dd: null, hi: null, lo: null, ratio: null };
    const rets = [];
    for (let i = 1; i < c.length; i++) rets.push(c[i] / c[i - 1] - 1);
    const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
    const variance = rets.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    let peak = -Infinity, dd = 0;
    for (const v of c) { peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); }
    const perf = (c[c.length - 1] / c[0] - 1) * 100;
    const vol = Math.sqrt(variance) * Math.sqrt(252) * 100;
    return { last: c[c.length - 1], perf, vol, dd: dd * 100, hi: Math.max(...c), lo: Math.min(...c),
             ratio: vol > 0 ? perf / vol : null };
  }

  /** Coefficient de corrélation de Pearson entre deux séries de même longueur. */
  function correlation(a, b) {
    const n = Math.min(a.length, b.length);
    if (n < 3) return null;
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let cov = 0, va = 0, vb = 0;
    for (let i = 0; i < n; i++) { cov += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; }
    return va && vb ? cov / Math.sqrt(va * vb) : null;
  }

  function niceTicks(min, max, count = 5) {
    if (min === max) { min -= 1; max += 1; }
    const raw = (max - min) / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const r = raw / mag;
    const step = (r >= 7.5 ? 10 : r >= 3.5 ? 5 : r >= 1.5 ? 2 : 1) * mag;
    const out = [];
    for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 2; v += step) {
      out.push(+v.toFixed(10));
    }
    return out;
  }

  function timeTicks(t0, t1, width) {
    const max = Math.max(2, Math.floor(width / 84));
    const months = [];
    const d = new Date(t0);
    let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    for (;;) {
      if (m > 11) { m = 0; y++; }
      const t = Date.UTC(y, m, 1);
      if (t > t1) break;
      months.push(t);
      m++;
    }
    if (months.length >= 2) {
      const step = Math.ceil(months.length / max);
      return months.filter((_, i) => i % step === 0).map(t => {
        const dt = new Date(t);
        return [t, dt.getUTCMonth() === 0 ? fMonthY.format(dt) : fMonth.format(dt)];
      });
    }
    const n = Math.min(max, 5), out = [];
    for (let i = 0; i < n; i++) { const t = t0 + (t1 - t0) * (i + 0.5) / n; out.push([t, fDay.format(new Date(t))]); }
    return out;
  }

  function nearest(points, t) {
    let lo = 0, hi = points.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid][0] < t) lo = mid + 1; else hi = mid; }
    if (lo > 0 && Math.abs(points[lo - 1][0] - t) < Math.abs(points[lo][0] - t)) lo--;
    return lo;
  }

  /**
   * Graphique en lignes (axe Y unique) avec réticule, infobulle et navigation au clavier.
   * o = { series: [{name, color, points: [[t, v]], dash?, width?}], height, label,
   *       yFmt, tipFmt, baseline?, endLabels?, sortTip? }
   */
  function lineChart(host, o) {
    const series = o.series.filter(s => s.points.some(p => p[1] != null));
    const vals = series.flatMap(s => s.points.filter(p => p[1] != null));
    if (!vals.length) {
      host.innerHTML = '<p class="empty">Aucune donnée sur cette période. Choisissez une période plus longue.</p>';
      return;
    }
    const W = Math.max(300, host.clientWidth), H = o.height;
    const m = { t: 12, r: o.endLabels ? 78 : 12, b: 30, l: 56 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    let t0 = Infinity, t1 = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const [t, v] of vals) { t0 = Math.min(t0, t); t1 = Math.max(t1, t); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
    if (o.baseline != null) { vmin = Math.min(vmin, o.baseline); vmax = Math.max(vmax, o.baseline); }
    const yt = niceTicks(vmin, vmax);
    const y0 = yt[0], y1 = yt[yt.length - 1];
    const x = t => m.l + (t1 === t0 ? iw / 2 : (t - t0) / (t1 - t0) * iw);
    const y = v => m.t + ih - (v - y0) / (y1 - y0) * ih;

    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${esc(o.label)}">`;
    for (const v of yt) {
      const isBase = o.baseline != null && Math.abs(v - o.baseline) < 1e-9;
      // Repère de base (100 ou 0) en laiton : la couleur du consensus
      svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(${isBase ? "--brass-mark" : "--grid"})" stroke-width="${isBase ? 1.5 : 1}"/>`;
      svg += `<text class="axis${isBase ? " base" : ""}" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${o.yFmt(v)}</text>`;
    }
    for (const [t, lab] of timeTicks(t0, t1, iw)) {
      svg += `<text class="axis" x="${x(t)}" y="${H - 8}" text-anchor="middle">${lab}</text>`;
    }
    for (const s of series) {
      let d = "", pen = false;
      for (const [t, v] of s.points) {
        if (v == null) { pen = false; continue; }
        d += `${pen ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      }
      svg += `<path d="${d}" fill="none" style="stroke:${s.color}" stroke-width="${s.width || 2}" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ' stroke-dasharray="5 4"' : ""}/>`;
    }
    if (o.endLabels) {
      const ends = series.map(s => {
        const p = [...s.points].reverse().find(q => q[1] != null);
        return { s, x: x(p[0]), y: y(p[1]) };
      }).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
      for (const e of ends) svg += `<text class="endlabel" x="${e.x + 8}" y="${e.y + 4}">${esc(e.s.name)}</text>`;
    }
    svg += `<g class="cross" style="display:none"><line y1="${m.t}" y2="${m.t + ih}" stroke="var(--muted)" stroke-width="1"/>`;
    series.forEach((s, i) => { svg += `<circle data-i="${i}" r="4.5" style="fill:${s.color}" stroke="var(--panel)" stroke-width="2"/>`; });
    svg += `</g><rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg>`;
    host.innerHTML = svg + '<div class="tip" role="status"></div>';

    const el = host.querySelector("svg"), cross = el.querySelector(".cross"), vline = cross.querySelector("line");
    const dots = [...cross.querySelectorAll("circle")], tip = host.querySelector(".tip");
    const axis = series.reduce((a, s) => s.points.length > a.length ? s.points : a, []);
    let idx = -1;

    function show(t) {
      vline.setAttribute("x1", x(t)); vline.setAttribute("x2", x(t));
      const rows = [];
      series.forEach((s, i) => {
        const p = s.points[nearest(s.points, t)];
        if (!p || p[1] == null || Math.abs(p[0] - t) > 4 * DAY) { dots[i].style.display = "none"; return; }
        dots[i].style.display = "";
        dots[i].setAttribute("cx", x(p[0])); dots[i].setAttribute("cy", y(p[1]));
        rows.push({ s, v: p[1] });
      });
      if (o.sortTip) rows.sort((a, b) => b.v - a.v);
      cross.style.display = "";
      tip.innerHTML = `<div class="d">${fDate.format(new Date(t))}</div>` + rows.map(r =>
        `<div class="r"><span class="key" style="background:${r.s.color}"></span><span>${esc(r.s.name)}</span><b>${o.tipFmt(r.v)}</b></div>`
      ).join("");
      tip.style.display = "block";
      const left = x(t) + 14 + tip.offsetWidth > W ? x(t) - 14 - tip.offsetWidth : x(t) + 14;
      tip.style.left = left + "px";
      tip.style.top = m.t + "px";
    }
    function hide() { cross.style.display = "none"; tip.style.display = "none"; }

    el.addEventListener("pointermove", e => {
      const box = el.getBoundingClientRect();
      const px = (e.clientX - box.left) * (W / box.width);
      if (px < m.l || px > m.l + iw) return hide();
      idx = nearest(axis, t0 + (px - m.l) / iw * (t1 - t0));
      show(axis[idx][0]);
    });
    el.addEventListener("pointerleave", hide);
    el.addEventListener("blur", hide);
    el.addEventListener("keydown", e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      idx = idx < 0 ? axis.length - 1 : Math.min(axis.length - 1, Math.max(0, idx + (e.key === "ArrowRight" ? 1 : -1)));
      show(axis[idx][0]);
    });
  }

  /** Légende dont chaque entrée masque ou affiche sa courbe (au moins une reste visible). */
  function legend(host, items, hiddenSet, onToggle) {
    host.innerHTML = items.map(it =>
      `<li><button type="button" data-k="${esc(it.key)}" aria-pressed="${!hiddenSet.has(it.key)}">` +
      `<span class="key${it.dash ? " dash" : ""}" style="${it.dash ? "color" : "background"}:${it.color}"></span>${esc(it.name)}</button></li>`
    ).join("");
    host.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.k;
      if (hiddenSet.has(k)) hiddenSet.delete(k);
      else if (items.length - hiddenSet.size > 1) hiddenSet.add(k);
      onToggle();
    }));
  }

  const trendCell = t => t === "HAUSSIER" ? '<span class="trend up">▲ Haussière</span>'
    : t === "BAISSIER" ? '<span class="trend down">▼ Baissière</span>' : '<span class="trend">— N/D</span>';

  function perfCell(v, maxAbs) {
    if (!ok(v)) return "—";
    const w = Math.min(50, Math.abs(v) / Math.max(1, maxAbs) * 50);
    const cls = v >= 0 ? "up" : "down";
    const pos = v >= 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`;
    return `<span class="perf"><span class="bar" aria-hidden="true"><i style="${pos};background:var(--${cls})"></i></span>` +
           `<span class="${cls}">${v >= 0 ? "▲" : "▼"}</span> ${pct(v)}</span>`;
  }

  /**
   * Graphique de cours multi-panneaux (chandeliers ou ligne, volumes, RSI, MACD) avec réticule commun.
   * a : actif (dates, open, high, low, close, volume, mm20, mm50, bb_up, bb_low, rsi, macd, macd_signal, macd_hist)
   * o : { mode: "candles"|"line", show: Set("mm20","mm50","bb","volume","rsi","macd"), label }
   * Les séances sont espacées régulièrement (pas de trou pour les week-ends et jours fériés).
   */
  function priceChart(host, a, o) {
    const n = a.dates.length;
    if (n < 2) { host.innerHTML = '<p class="empty">Pas assez de séances pour tracer le graphique.</p>'; return; }
    const show = o.show;
    const panes = [{ id: "main", h: o.mainH || 300 }];
    if (show.has("volume") && a.volume.some(v => v)) panes.push({ id: "volume", h: 64 });
    if (show.has("rsi")) panes.push({ id: "rsi", h: 88 });
    if (show.has("macd")) panes.push({ id: "macd", h: 96 });
    const W = Math.max(320, host.clientWidth), m = { l: 64, r: 12 }, GAP = 16, AX = 24;
    let top = 6; for (const p of panes) { p.y0 = top; top += p.h + GAP; }
    const H = top - GAP + AX, iw = W - m.l - m.r, step = iw / n;
    const x = i => m.l + (i + 0.5) * step;
    const scale = (p, lo, hi) => { if (lo === hi) { lo -= 1; hi += 1; } const t = niceTicks(lo, hi, p.id === "main" ? 5 : 2); p.lo = t[0]; p.hi = t[t.length - 1]; p.ticks = t; p.y = v => p.y0 + p.h - (v - p.lo) / (p.hi - p.lo) * p.h; };
    const ext = arrs => { let lo = Infinity, hi = -Infinity; for (const arr of arrs) for (const v of arr) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
    const P = Object.fromEntries(panes.map(p => [p.id, p]));
    const mainArrs = o.mode === "candles" ? [a.low, a.high] : [a.close];
    if (show.has("bb")) mainArrs.push(a.bb_up, a.bb_low);
    if (show.has("mm20")) mainArrs.push(a.mm20);
    if (show.has("mm50")) mainArrs.push(a.mm50);
    scale(P.main, ...ext(mainArrs));
    if (P.volume) { P.volume.lo = 0; P.volume.hi = Math.max(...a.volume.map(v => v || 0)) || 1; P.volume.ticks = []; P.volume.y = v => P.volume.y0 + P.volume.h - v / P.volume.hi * P.volume.h; }
    if (P.rsi) { P.rsi.lo = 0; P.rsi.hi = 100; P.rsi.ticks = [30, 70]; P.rsi.y = v => P.rsi.y0 + P.rsi.h - v / 100 * P.rsi.h; }
    if (P.macd) { const [lo, hi] = ext([a.macd, a.macd_signal, a.macd_hist]); const mx = Math.max(Math.abs(lo), Math.abs(hi)) || 1; scale(P.macd, -mx, mx); P.macd.ticks = [0]; }
    const path = (vals, p) => { let d = "", pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${p.y(v).toFixed(1)}`; pen = true; }); return d; };
    const fmtVol = v => v >= 1e9 ? n1.format(v / 1e9) + " Md" : v >= 1e6 ? n1.format(v / 1e6) + " M" : v >= 1e3 ? n1.format(v / 1e3) + " k" : String(v);

    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${esc(o.label)}">`;
    for (const p of panes) {
      for (const v of p.ticks) {
        const dash = p.id === "rsi" ? ' stroke-dasharray="3 3"' : "";
        const base = p.id === "macd" && v === 0;
        svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${p.y(v)}" y2="${p.y(v)}" stroke="var(${base ? "--brass-mark" : p.id === "rsi" ? "--muted" : "--grid"})" stroke-width="1"${dash}/>`;
        svg += `<text class="axis${base ? " base" : ""}" x="${m.l - 8}" y="${p.y(v) + 4}" text-anchor="end">${p.id === "main" ? n2.format(v).replace(/,00$/, "") : n1.format(v).replace(/,0$/, "")}</text>`;
      }
      if (p.id !== "main") svg += `<text class="axis pane-label" x="${m.l + 6}" y="${p.y0 + 12}">${{ volume: "Volume", rsi: "RSI 14", macd: "MACD 12, 26, 9" }[p.id]}</text>`;
    }
    // Repères de mois sur l'axe du bas
    let last = "";
    const every = Math.max(1, Math.ceil(n / (iw / 70)));
    a.dates.forEach((d, i) => { const k = d.slice(0, 7); if (k !== last) { last = k; const dt = new Date(parseDay(d)); svg += `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle" data-m="${k}">${dt.getUTCMonth() === 0 ? fMonthY.format(dt) : fMonth.format(dt)}</text>`; } });
    if (show.has("bb")) {
      const up = a.bb_up.map((v, i) => v == null ? null : [x(i), P.main.y(v)]).filter(Boolean);
      const lo = a.bb_low.map((v, i) => v == null ? null : [x(i), P.main.y(v)]).filter(Boolean).reverse();
      if (up.length) svg += `<path d="M${[...up, ...lo].map(p => p.map(c => c.toFixed(1)).join(",")).join("L")}Z" fill="var(--s7)" opacity=".10"/>`;
      svg += `<path d="${path(a.bb_up, P.main)}" fill="none" stroke="var(--s7)" stroke-width="1" opacity=".7"/><path d="${path(a.bb_low, P.main)}" fill="none" stroke="var(--s7)" stroke-width="1" opacity=".7"/>`;
    }
    if (o.mode === "candles") {
      const bw = Math.max(1, Math.min(9, step * 0.62));
      for (let i = 0; i < n; i++) {
        const op = a.open[i], c = a.close[i], hi = a.high[i], lo = a.low[i];
        if (c == null) continue;
        const col = c >= (op ?? c) ? "var(--up)" : "var(--down)";
        svg += `<line x1="${x(i)}" x2="${x(i)}" y1="${P.main.y(hi ?? c)}" y2="${P.main.y(lo ?? c)}" stroke="${col}" stroke-width="1"/>`;
        const y1 = P.main.y(Math.max(op ?? c, c)), y2 = P.main.y(Math.min(op ?? c, c));
        svg += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, y2 - y1).toFixed(1)}" fill="${col}"/>`;
      }
    } else {
      svg += `<path d="${path(a.close, P.main)}" fill="none" stroke="var(--ink)" stroke-width="1.75" stroke-linejoin="round"/>`;
    }
    if (show.has("mm20")) svg += `<path d="${path(a.mm20, P.main)}" fill="none" stroke="var(--s1)" stroke-width="1.75" stroke-dasharray="5 4"/>`;
    if (show.has("mm50")) svg += `<path d="${path(a.mm50, P.main)}" fill="none" stroke="var(--s2)" stroke-width="1.75" stroke-dasharray="5 4"/>`;
    // Signaux techniques (▲ haussier sous la bougie, ▼ baissier au-dessus)
    const dateIdx = new Map(a.dates.map((d, i) => [d, i]));
    if (show.has("signals") && o.signals) {
      for (const sg of o.signals) {
        const i = dateIdx.get(sg.date);
        if (i == null) continue;
        const up = sg.type === "golden" || sg.type === "bb_up";
        const cx = x(i), yy = up ? P.main.y(a.low[i] ?? a.close[i]) + 10 : P.main.y(a.high[i] ?? a.close[i]) - 10;
        const d = up ? `M${cx - 5},${yy + 7}L${cx + 5},${yy + 7}L${cx},${yy}Z` : `M${cx - 5},${yy - 7}L${cx + 5},${yy - 7}L${cx},${yy}Z`;
        const big = sg.type === "golden" || sg.type === "death";
        svg += `<path d="${d}" fill="var(--${up ? "up" : "down"})" opacity="${big ? 1 : .55}"><title>${esc(sg.date)} : ${esc(sg.label)}</title></path>`;
      }
    }
    // Tracés de l'utilisateur
    const priceAt = py => P.main.lo + (P.main.y0 + P.main.h - py) / P.main.h * (P.main.hi - P.main.lo);
    const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
    for (const dr of o.drawings || []) {
      const i1 = dateIdx.get(dr.d1), i2 = dateIdx.get(dr.d2);
      if (dr.type === "hline") {
        const yy = P.main.y(dr.p1);
        if (yy < P.main.y0 || yy > P.main.y0 + P.main.h) continue;
        svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="var(--ink-2)" stroke-width="1.25" stroke-dasharray="6 4"/>`;
        svg += `<text class="axis draw-label" x="${W - m.r - 4}" y="${yy - 4}" text-anchor="end">${num(dr.p1)}</text>`;
      } else if (i1 != null && i2 != null && dr.type === "trend") {
        // Prolongée vers la droite, comme sur les plateformes de trading
        const slope = (dr.p2 - dr.p1) / ((i2 - i1) || 1), iEnd = n - 1;
        svg += `<line x1="${x(i1)}" y1="${P.main.y(dr.p1)}" x2="${x(iEnd)}" y2="${P.main.y(dr.p1 + slope * (iEnd - i1))}" stroke="var(--ink-2)" stroke-width="1.5" clip-path="url(#main-clip)"/>`;
        svg += `<circle cx="${x(i1)}" cy="${P.main.y(dr.p1)}" r="3" fill="var(--ink-2)"/><circle cx="${x(i2)}" cy="${P.main.y(dr.p2)}" r="3" fill="var(--ink-2)"/>`;
      } else if (i1 != null && i2 != null && dr.type === "fib") {
        for (const f of FIB) {
          const v = dr.p2 + (dr.p1 - dr.p2) * f, yy = P.main.y(v);
          if (yy < P.main.y0 || yy > P.main.y0 + P.main.h) continue;
          svg += `<line x1="${x(Math.min(i1, i2))}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="var(--ink-2)" stroke-width="1" opacity="${f === 0 || f === 1 ? .9 : .6}"/>`;
          svg += `<text class="axis draw-label" x="${W - m.r - 4}" y="${yy - 3}" text-anchor="end">${n1.format(f * 100)} % : ${num(v)}</text>`;
        }
      }
    }
    svg += `<defs><clipPath id="main-clip"><rect x="${m.l}" y="${P.main.y0}" width="${iw}" height="${P.main.h}"/></clipPath></defs>`;
    if (P.volume) {
      const bw = Math.max(1, step * 0.62);
      a.volume.forEach((v, i) => { if (!v) return; const up = (a.close[i] ?? 0) >= (a.open[i] ?? a.close[i] ?? 0); const y = P.volume.y(v); svg += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(P.volume.y0 + P.volume.h - y).toFixed(1)}" fill="var(--${up ? "up" : "down"})" opacity=".45"/>`; });
    }
    if (P.rsi) {
      svg += `<rect x="${m.l}" y="${P.rsi.y(70)}" width="${iw}" height="${P.rsi.y(30) - P.rsi.y(70)}" fill="var(--s7)" opacity=".07"/>`;
      svg += `<path d="${path(a.rsi, P.rsi)}" fill="none" stroke="var(--s7)" stroke-width="1.5"/>`;
    }
    if (P.macd) {
      const bw = Math.max(1, step * 0.62);
      a.macd_hist.forEach((v, i) => { if (v == null) return; const y0 = P.macd.y(0), y = P.macd.y(v); svg += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${Math.min(y, y0).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(y - y0)).toFixed(1)}" fill="var(--${v >= 0 ? "up" : "down"})" opacity=".55"/>`; });
      svg += `<path d="${path(a.macd, P.macd)}" fill="none" stroke="var(--s1)" stroke-width="1.5"/><path d="${path(a.macd_signal, P.macd)}" fill="none" stroke="var(--s2)" stroke-width="1.5"/>`;
    }
    svg += `<g class="cross" style="display:none"><line class="vx" y1="0" y2="${H - AX}" stroke="var(--muted)" stroke-width="1"/><line class="hy" x1="${m.l}" x2="${W - m.r}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 3"/></g>`;
    svg += `<rect x="${m.l}" y="0" width="${iw}" height="${H - AX}" fill="transparent"/></svg>`;
    host.innerHTML = svg + '<div class="tip" role="status"></div>';
    host.classList.toggle("drawing", !!o.tool);

    // Outils de dessin : un clic (ligne horizontale) ou deux clics (tendance, Fibonacci)
    if (o.tool && o.onAdd) {
      let pending = null;
      host.querySelector("svg").addEventListener("click", e => {
        const el = e.currentTarget, box = el.getBoundingClientRect(), k = W / box.width;
        const px = (e.clientX - box.left) * k, py = (e.clientY - box.top) * k;
        if (px < m.l || px > m.l + iw || py < P.main.y0 || py > P.main.y0 + P.main.h) return;
        const i = Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / step))), price = +priceAt(py).toPrecision(6);
        if (o.tool === "hline") return o.onAdd({ type: "hline", d1: a.dates[i], p1: price });
        if (!pending) {
          pending = { d1: a.dates[i], p1: price };
          el.insertAdjacentHTML("beforeend", `<circle cx="${x(i)}" cy="${py}" r="4" fill="var(--brass-mark)"/>`);
          return;
        }
        o.onAdd({ type: o.tool, ...pending, d2: a.dates[i], p2: price });
      });
    }

    // Éviter le chevauchement des étiquettes de mois
    let lastX = -Infinity;
    host.querySelectorAll("text[data-m]").forEach(t => { const tx = +t.getAttribute("x"); if (tx - lastX < 64) t.remove(); else lastX = tx; });

    const el = host.querySelector("svg"), cross = el.querySelector(".cross"), vx = cross.querySelector(".vx"), hy = cross.querySelector(".hy"), tip = host.querySelector(".tip");
    let idx = -1;
    function show_(i, py) {
      idx = i;
      vx.setAttribute("x1", x(i)); vx.setAttribute("x2", x(i));
      if (py != null && py >= P.main.y0 && py <= P.main.y0 + P.main.h) { hy.style.display = ""; hy.setAttribute("y1", py); hy.setAttribute("y2", py); } else hy.style.display = "none";
      cross.style.display = "";
      const prev = i > 0 ? a.close[i - 1] : null, c = a.close[i];
      const ch = prev && c != null ? (c / prev - 1) * 100 : null;
      const row = (k, v) => `<div class="r"><span></span><span>${k}</span><b>${v}</b></div>`;
      tip.innerHTML = `<div class="d">${fDate.format(new Date(parseDay(a.dates[i])))}</div>`
        + (o.mode === "candles" ? row("Ouverture", num(a.open[i])) + row("Plus haut", num(a.high[i])) + row("Plus bas", num(a.low[i])) : "")
        + row("Clôture", num(c)) + row("Variation", `<span class="${ch >= 0 ? "up" : "down"}">${pct(ch, n2)}</span>`)
        + (P.volume && a.volume[i] ? row("Volume", fmtVol(a.volume[i])) : "")
        + (P.rsi && a.rsi[i] != null ? row("RSI", n1.format(a.rsi[i])) : "")
        + (P.macd && a.macd[i] != null ? row("MACD", n2.format(a.macd[i])) : "");
      tip.style.display = "block";
      const left = x(i) + 14 + tip.offsetWidth > W ? x(i) - 14 - tip.offsetWidth : x(i) + 14;
      tip.style.left = left + "px"; tip.style.top = "8px";
    }
    const hide = () => { cross.style.display = "none"; tip.style.display = "none"; };
    el.addEventListener("pointermove", e => {
      const box = el.getBoundingClientRect(), k = W / box.width;
      const px = (e.clientX - box.left) * k, py = (e.clientY - box.top) * k;
      if (px < m.l || px > m.l + iw) return hide();
      show_(Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / step))), py);
    });
    el.addEventListener("pointerleave", hide);
    el.addEventListener("blur", hide);
    el.addEventListener("keydown", e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      show_(idx < 0 ? n - 1 : Math.min(n - 1, Math.max(0, idx + (e.key === "ArrowRight" ? 1 : -1))));
    });
  }

  /** Variation du jour en % (dernière clôture contre la précédente). */
  function dayChange(close) {
    const c = close.filter(v => v != null);
    return c.length < 2 ? null : (c[c.length - 1] / c[c.length - 2] - 1) * 100;
  }

  /** Glyphe « consensus » : trois sources qui convergent vers la médiane. */
  const consensusGlyph = (size = 14) =>
    `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 14 14" aria-hidden="true"><path d="M1.5 3 L7 7 M1.5 7 L7 7 M1.5 11 L7 7 M7 7 H12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>`;

  /** Mini-courbe (sparkline) d'une série de cours, colorée par le sens de la variation. */
  function sparkline(values, w = 64, h = 20) {
    const c = values.filter(v => v != null);
    if (c.length < 2) return "";
    const step = Math.max(1, Math.floor(c.length / 60));
    const pts = c.filter((_, i) => i % step === 0 || i === c.length - 1);
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const d = pts.map((v, i) => `${i ? "L" : "M"}${(1 + i / (pts.length - 1) * (w - 2)).toFixed(1)},${(h - 2 - (v - lo) / span * (h - 4)).toFixed(1)}`).join("");
    const up = c[c.length - 1] >= c[0];
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--${up ? "up" : "down"})" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  global.BT = { DAY, n1, n2, fDate, sign, pct, plainPct, num, esc, parseDay, color, metrics, correlation,
                lineChart, priceChart, dayChange, legend, trendCell, perfCell, consensusGlyph, sparkline };
})(window);
