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
                lineChart, legend, trendCell, perfCell, consensusGlyph, sparkline };
})(window);
