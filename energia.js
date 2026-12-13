/* =====================================================================
   L'ENERGIA DI CASA
   Tre fonti per ogni mese, nella stessa riga di energy_months:
   · il report dell'inverter (produzione, autoconsumo, rete, consumo)
   · le prese misurate (kWh per dispositivo)
   · la bolletta (euro, kWh, PDF)

   La torta ha quattro fette. Le prime tre sono la somma dei dispositivi
   misurati; la quarta, «Altro», è quello che avanza: consumo totale
   della casa meno quello che le prese hanno visto. Luci, VMC, induzione,
   domotica, antifurto non si misurano, ma si vedono per differenza.
   ===================================================================== */

$("top").innerHTML = toolHeader("L'energia di casa", "");

/* Il giorno in cui si comincia a segnare tutto. Prima di questa data
   il report dell'inverter c'è, ma i dispositivi no: un mese senza
   dispositivi metterebbe tutto in «Altro» e falserebbe la torta. */
var LANCIO = "2027-01";
var BUCKET = "privati";

var CATS = {
  clima:   { nome: "Riscaldamento / raffreddamento", corto: "Clima", col: "#D9663A", sub: "serpentine e condizionatori" },
  acqua:   { nome: "Acqua calda", corto: "Acqua", col: "#4C93C9", sub: "il boiler" },
  elettro: { nome: "Elettrodomestici", corto: "Elettr.", col: "#C49A4A", sub: "tutto il resto che misuri" },
  altro:   { nome: "Altro", corto: "Altro", col: "#8C8577", sub: "luci, VMC, induzione, domotica, antifurto…" }
};
var CAT_ORD = ["clima", "acqua", "elettro", "altro"];

/* i colori del pannello dell'inverter */
var G = { self: "#3E8E5A", exp: "#9BCF3F", fv: "#E8642C", grid: "#F2C14E", track: "#333" };

var PV_KEYS = ["pv_yield", "pv_inverter", "pv_self", "pv_export", "grid_import",
  "consumption", "batt_charge", "batt_discharge", "peak_kw", "co2_t", "revenue_eur"];

var rows = [];        // energy_months, ordinati per mese
var devs = [];        // energy_devices
var view = "mese";
var curMonth = null;  // "2027-01"
var curYear = null;

/* ---------------------------------------------------------------
   numeri
   --------------------------------------------------------------- */
function num(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  var s = String(v).replace(/\s|€|kwh/gi, "").replace(/ /g, "");
  if (!s || s === "-" || s === "--") return null;
  var c = s.lastIndexOf(","), d = s.lastIndexOf(".");
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (c >= 0) s = s.replace(",", ".");
  var n = parseFloat(s);
  return isFinite(n) ? n : null;
}
function r2(n) { return Math.round(n * 100) / 100; }
function fk(n, dec) {
  if (n == null || !isFinite(n)) return "—";
  dec = dec == null ? 2 : dec;
  return n.toLocaleString("it-IT", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fp(a, b, dec) {
  if (a == null || !b) return "—";
  return fk(a / b * 100, dec == null ? 2 : dec) + "%";
}
function inStr(n) { return n == null ? "" : String(r2(n)).replace(".", ","); }

/* ---------------------------------------------------------------
   mesi
   --------------------------------------------------------------- */
function mKey(d) { return String(d).slice(0, 7); }               // "2027-01-01" → "2027-01"
function mDate(k) { return k + "-01"; }
function mLab(k) { var p = k.split("-"); return p[1] + "/" + p[0]; }   // "01/2027", come l'inverter
function mLong(k) { var p = k.split("-"); return MESI[+p[1]] + " " + p[0]; }
function mShort(k) { var p = k.split("-"); return MESI_BREVI[+p[1]]; }
function mAdd(k, n) {
  var p = k.split("-"), y = +p[0], m = +p[1] - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + "-" + String(m + 1).padStart(2, "0");
}
function thisMonth() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
function rowOf(k) { return rows.filter(function (r) { return mKey(r.month) === k; })[0] || null; }

/* ---------------------------------------------------------------
   i conti di un periodo
   --------------------------------------------------------------- */
function devCat(id) {
  var d = devs.filter(function (x) { return x.id === id; })[0];
  return d ? d.category : "elettro";
}
function hasDevices(r) {
  var d = r && r.devices || {};
  return Object.keys(d).some(function (k) { return d[k] != null && d[k] !== ""; });
}
/* Un mese è "completo" per la torta quando ha sia i dispositivi sia il
   consumo totale: senza il totale non si può sapere quanto è «Altro». */
function isComplete(r) { return hasDevices(r) && num(r.consumption) != null; }

function catsOf(r) {
  var c = { clima: 0, acqua: 0, elettro: 0 }, d = r.devices || {};
  Object.keys(d).forEach(function (id) {
    var v = num(d[id]); if (v == null) return;
    c[devCat(id)] += v;
  });
  return c;
}

function agg(list) {
  var s = { n: list.length, has: {}, cat: { clima: 0, acqua: 0, elettro: 0, altro: 0 },
    catBase: 0, nComplete: 0, over: [], dev: {}, fv: 0, fvBase: 0,
    billEur: 0, billKwh: 0, billGrid: 0, nBill: 0, saved: 0, nSaved: 0 };
  PV_KEYS.forEach(function (k) { s[k] = 0; });
  list.forEach(function (r) {
    PV_KEYS.forEach(function (k) {
      var v = num(r[k]); if (v == null) return;
      if (k === "peak_kw") s[k] = Math.max(s[k], v); else s[k] += v;
      s.has[k] = true;
    });
    var cons = num(r.consumption), imp = num(r.grid_import);
    if (cons != null && imp != null) { s.fv += Math.max(0, cons - imp); s.fvBase += cons; }

    var d = r.devices || {};
    Object.keys(d).forEach(function (id) {
      var v = num(d[id]); if (v == null) return;
      s.dev[id] = (s.dev[id] || 0) + v;
    });
    if (isComplete(r)) {
      var c = catsOf(r), tracked = c.clima + c.acqua + c.elettro;
      s.cat.clima += c.clima; s.cat.acqua += c.acqua; s.cat.elettro += c.elettro;
      var altro = cons - tracked;
      if (altro < -0.05) s.over.push(mKey(r.month));
      s.cat.altro += Math.max(0, altro);
      s.catBase += Math.max(cons, tracked);
      s.nComplete++;
    }
    var be = num(r.bill_eur);
    if (be != null) {
      s.billEur += be; s.nBill++;
      var bk = num(r.bill_kwh);
      if (bk != null) s.billKwh += bk; else if (imp != null) s.billGrid += imp;
      /* il risparmio si calcola mese per mese, ognuno col prezzo della
         sua bolletta: un prezzo solo per tutto l'anno sarebbe sbagliato */
      var kb = bk != null ? bk : imp;
      if (kb && cons != null && imp != null) { s.saved += Math.max(0, cons - imp) * be / kb; s.nSaved++; }
    }
  });
  PV_KEYS.forEach(function (k) { if (!s.has[k]) s[k] = null; });
  /* il costo medio del kWh preso dalla rete */
  var kwhB = s.billKwh + s.billGrid;
  s.eurKwh = s.nBill && kwhB ? s.billEur / kwhB : null;
  return s;
}

/* ---------------------------------------------------------------
   disegni
   --------------------------------------------------------------- */
function pt(a, r) {
  var t = (a - 90) * Math.PI / 180;
  return [100 + r * Math.cos(t), 100 + r * Math.sin(t)];
}
function arc(a0, a1, r) {
  var p0 = pt(a0, r), p1 = pt(a1, r), large = (a1 - a0) > 180 ? 1 : 0;
  return "M" + p0[0].toFixed(2) + " " + p0[1].toFixed(2) +
    " A" + r + " " + r + " 0 " + large + " 1 " + p1[0].toFixed(2) + " " + p1[1].toFixed(2);
}

/* L'anello dell'inverter. In senso orario dalle ore 12 prima il valore
   di destra, poi quello di sinistra; una fetta troppo piccola per essere
   un arco diventa un pallino, come nell'app. */
function ring(vR, vL, cR, cL, total) {
  var R = 76, SW = 17, cap = (SW / 2) / R * 180 / Math.PI, gap = 5;
  var tot = (vR || 0) + (vL || 0);
  var s = '<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="99" fill="#000"/>';
  function seg(a0, a1, col) {
    var b0 = a0 + cap + gap / 2, b1 = a1 - cap - gap / 2;
    if (b1 - b0 <= 0.5) {
      var p = pt((a0 + a1) / 2, R);
      return '<circle cx="' + p[0].toFixed(2) + '" cy="' + p[1].toFixed(2) + '" r="' + (SW / 2 - 1.5) + '" fill="' + col + '"/>';
    }
    return '<path d="' + arc(b0, b1, R) + '" fill="none" stroke="' + col + '" stroke-width="' + SW + '" stroke-linecap="round"/>';
  }
  if (!tot) {
    s += '<circle cx="100" cy="100" r="' + R + '" fill="none" stroke="' + G.track + '" stroke-width="' + SW + '"/>';
  } else if (!vR || !vL) {
    s += '<circle cx="100" cy="100" r="' + R + '" fill="none" stroke="' + (vR ? cR : cL) + '" stroke-width="' + SW + '"/>';
  } else {
    var aR = vR / tot * 360;
    /* il pallino non deve sparire: un minimo di arco per poterlo vedere */
    s += seg(0, aR, cR) + seg(aR, 360, cL);
  }
  s += '<circle cx="100" cy="100" r="' + (R - SW / 2 - 7) + '" fill="#000"/>';
  s += '<text x="100" y="99" text-anchor="middle" fill="#F2F2F2" font-family="Hanken Grotesk, system-ui" font-weight="600" font-size="' + (total >= 10000 ? 22 : 27) + '">' + fk(total) + '</text>';
  s += '<text x="100" y="124" text-anchor="middle" fill="#F2F2F2" font-family="Hanken Grotesk, system-ui" font-size="18">kWh</text>';
  return s + "</svg>";
}

function geRow(lv, ll, lc, rv, rl, rc, tot) {
  return '<div class="gerow">'
    + '<div class="getile l"><div class="n" style="color:' + lc + '">' + fk(lv) + '<small>kWh</small></div>'
    + '<div class="t">' + ll + '</div><div class="p">(' + fp(lv, tot) + ')</div></div>'
    + '<div class="getile r"><div class="n" style="color:' + rc + '">' + fk(rv) + '<small>kWh</small></div>'
    + '<div class="t">' + rl + '</div><div class="p">(' + fp(rv, tot) + ')</div></div>'
    + '<div class="gering">' + ring(rv, lv, rc, lc, tot) + '</div>'
    + '</div>';
}

/* Il pannello «Gestione energia», come nell'app dell'inverter. */
function gePanel(s, titolo) {
  if (!s.has.pv_yield && !s.has.consumption) {
    return '<div class="ge"><h3>Gestione energia</h3><p class="note" style="margin:0">Manca il report del fotovoltaico per questo periodo.</p></div>';
  }
  var self = s.pv_self || 0, exp = s.pv_export || 0;
  var resa = s.has.pv_self || s.has.pv_export ? self + exp : (s.pv_yield || 0);
  var cons = s.consumption || 0, rete = s.grid_import || 0, fv = Math.max(0, cons - rete);
  var h = '<div class="ge"><h3>' + esc(titolo || "Gestione energia") + '</h3>';
  h += '<div class="sec">Resa <span class="i" title="Quanto hanno prodotto i pannelli: la parte usata in casa (anche passando dalla batteria) e quella ceduta alla rete.">i</span></div>';
  h += geRow(self, "Autoconsumo", G.self, exp, "Immessa in rete", G.exp, resa);
  h += '<div class="sec">Consumo <span class="i" title="Quanto ha consumato la casa: la parte arrivata dal fotovoltaico e quella presa dalla rete.">i</span></div>';
  h += geRow(fv, "Da FV", G.fv, rete, "Da rete", G.grid, cons);
  if (s.has.batt_charge || s.has.batt_discharge) {
    h += '<div class="batt"><span>🔋 Batteria caricata <b>' + fk(s.batt_charge) + ' kWh</b></span>'
      + '<span>scaricata <b>' + fk(s.batt_discharge) + ' kWh</b></span>'
      + (s.has.co2_t ? '<span>🌱 CO₂ evitata <b>' + fk(s.co2_t * 1000, 0) + ' kg</b></span>' : '')
      + '</div>';
  }
  return h + '</div>';
}

function pie(vals) {
  var tot = CAT_ORD.reduce(function (a, k) { return a + (vals[k] || 0); }, 0);
  var s = '<svg viewBox="0 0 200 200">';
  if (!tot) return s + '<circle cx="100" cy="100" r="96" fill="var(--paper-soft)"/></svg>';
  var a = 0;
  CAT_ORD.forEach(function (k) {
    var v = vals[k] || 0; if (!v) return;
    var da = v / tot * 360;
    if (da >= 359.99) { s += '<circle cx="100" cy="100" r="96" fill="' + CATS[k].col + '"/>'; return; }
    var p0 = pt(a, 96), p1 = pt(a + da, 96);
    s += '<path fill="' + CATS[k].col + '" d="M100 100 L' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2)
      + ' A96 96 0 ' + (da > 180 ? 1 : 0) + ' 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) + ' Z"><title>'
      + esc(CATS[k].nome) + ': ' + fk(v) + ' kWh</title></path>';
    a += da;
  });
  return s + "</svg>";
}

function piePane(s, nMesi) {
  var h = '<div class="pane"><h3>Dove vanno i kWh</h3>';
  if (!s.nComplete) {
    h += '<p class="lead">La torta ha bisogno di due cose per lo stesso mese: i kWh dei dispositivi e il consumo totale dal report del fotovoltaico.</p>';
    h += '<div class="pie">' + pie({}) + '<div class="leg"><div class="infobox">Ancora nessun mese completo in questo periodo.</div></div></div>';
    return h + '</div>';
  }
  var tot = CAT_ORD.reduce(function (a, k) { return a + s.cat[k]; }, 0);
  h += '<p class="lead">' + fk(tot) + ' kWh consumati'
    + (nMesi > 1 ? ' · ' + s.nComplete + (s.nComplete === 1 ? ' mese completo' : ' mesi completi')
      + (s.nComplete < nMesi ? ' su ' + nMesi : '') : '') + '.</p>';
  h += '<div class="pie">' + pie(s.cat) + '<div class="leg">';
  CAT_ORD.forEach(function (k) {
    h += '<div class="lg"><span class="sw" style="background:' + CATS[k].col + '"></span>'
      + '<span class="n">' + esc(CATS[k].nome) + '<small>' + esc(CATS[k].sub) + '</small></span>'
      + '<span class="k">' + fk(s.cat[k]) + ' kWh</span><span class="pc">' + fp(s.cat[k], tot, 1) + '</span></div>';
  });
  h += '</div></div>';
  if (s.over.length) {
    h += '<div class="warnbox">⚠️ In ' + s.over.map(mLong).join(", ") + ' i dispositivi misurati sommano più del consumo totale della casa: «Altro» è stato messo a zero. Di solito è un kWh scritto male, o le prese contano un periodo diverso da quello dell\'inverter.</div>';
  }
  return h + '</div>';
}

function devPane(s) {
  var ids = Object.keys(s.dev);
  if (!ids.length) return '<div class="pane"><h3>I dispositivi</h3><p class="lead">Nessun consumo dei dispositivi per questo periodo.</p></div>';
  var max = Math.max.apply(null, ids.map(function (i) { return s.dev[i]; })) || 1;
  var h = '<div class="pane"><h3>I dispositivi</h3><p class="lead">Quello che le prese hanno misurato, dal più goloso.</p>';
  ["clima", "acqua", "elettro"].forEach(function (c) {
    var list = devs.filter(function (d) { return d.category === c && s.dev[d.id] != null; })
      .sort(function (a, b) { return s.dev[b.id] - s.dev[a.id]; });
    if (!list.length) return;
    var sub = list.reduce(function (a, d) { return a + s.dev[d.id]; }, 0);
    h += '<div class="dg"><h4><span class="sw" style="background:' + CATS[c].col + '"></span>' + esc(CATS[c].nome)
      + '<span style="margin-left:auto">' + fk(sub) + ' kWh</span></h4>';
    list.forEach(function (d) {
      var v = s.dev[d.id];
      h += '<div class="dr' + (v ? '' : ' z') + '"><span>' + esc(d.name) + '</span>'
        + '<span class="b"><i style="width:' + (v / max * 100).toFixed(1) + '%;background:' + CATS[c].col + '"></i></span>'
        + '<span class="k">' + fk(v) + '</span></div>';
    });
    h += '</div>';
  });
  return h + '</div>';
}

function billPane(r, s) {
  var h = '<div class="pane"><h3>🧾 La bolletta</h3>';
  if (!s.nBill) return h + '<p class="lead" style="margin:0">Nessuna bolletta per questo periodo.</p></div>';
  var risp = s.nSaved ? s.saved : null;
  h += '<div class="bill">'
    + '<div><div class="k">Importo</div><div class="v">' + fmtEur(s.billEur) + '</div></div>'
    + '<div><div class="k">kWh fatturati</div><div class="v">' + fk(s.billKwh || s.billGrid) + '</div></div>'
    + '<div><div class="k">Costo per kWh</div><div class="v">' + (s.eurKwh != null ? fk(s.eurKwh, 3) + ' €' : "—") + '</div></div>'
    + '<div><div class="k">Risparmiati dal sole ≈</div><div class="v">' + (risp != null ? fmtEur(risp) : "—") + '</div></div>'
    + '</div>';
  if (r) {
    var per = r.bill_from && r.bill_to ? 'Periodo dal ' + fmtD(r.bill_from) + ' al ' + fmtD(r.bill_to) + '. ' : '';
    h += '<div class="infobox">' + per + 'Il costo per kWh è tutto compreso (quote fisse, oneri, IVA) diviso per i kWh fatturati. '
      + 'Il risparmio è una stima: i kWh arrivati dal fotovoltaico, pagati a quel prezzo.'
      + (r.bill_path ? ' <a href="#" id="billOpen" style="color:var(--rust);font-weight:700">Apri il PDF</a>' : '') + '</div>';
  } else {
    h += '<div class="infobox">' + s.nBill + (s.nBill === 1 ? ' bolletta' : ' bollette') + ' nel periodo. Il risparmio è una stima: i kWh arrivati dal fotovoltaico, pagati al prezzo della bolletta di quel mese'
      + (s.nSaved < s.n ? ' (solo i ' + s.nSaved + ' mesi con la bolletta)' : '') + '.</div>';
  }
  return h + '</div>';
}
function fmtD(d) { var p = String(d).slice(0, 10).split("-"); return p[2] + "/" + p[1] + "/" + p[0]; }

function fkS(n) { return n == null ? "—" : fk(n, Math.abs(n) >= 100 ? 0 : 1); }
function sumBoxes(s) {
  var self = s.fvBase ? s.fv / s.fvBase * 100 : null;
  return '<div class="sum">'
    + '<div class="sbox"><div class="k">☀️ Prodotti</div><div class="v">' + fkS(s.pv_yield) + ' <small>kWh</small></div>'
    + '<div class="s">' + (s.has.pv_export ? fkS(s.pv_export) + ' kWh ceduti alla rete' : '&nbsp;') + '</div></div>'
    + '<div class="sbox"><div class="k">🏠 Consumati</div><div class="v">' + fkS(s.consumption) + ' <small>kWh</small></div>'
    + '<div class="s">' + (s.has.grid_import ? fkS(s.grid_import) + ' kWh dalla rete' : '&nbsp;') + '</div></div>'
    + '<div class="sbox"><div class="k">🌤️ Dal sole</div><div class="v" style="color:#3E7A4B">' + (self != null ? fk(self, 1) + '%' : '—') + '</div>'
    + '<div class="s">del consumo coperto dal fotovoltaico</div></div>'
    + '<div class="sbox"><div class="k">🧾 Bollette</div><div class="v" style="color:var(--rust)">' + (s.nBill ? fmtEur(s.billEur) : '—') + '</div>'
    + '<div class="s">' + (s.eurKwh != null ? fk(s.eurKwh, 3) + ' €/kWh' : '&nbsp;') + '</div></div>'
    + '</div>';
}

/* barre impilate per mese (o per anno) */
function stacked(items, keys, cols, opt) {
  opt = opt || {};
  var W = 720, H = 250, L = 46, B = 26, T = 10, Rr = 8;
  var max = 0;
  items.forEach(function (it) {
    var t = keys.reduce(function (a, k) { return a + (it.v[k] || 0); }, 0);
    max = Math.max(max, t, opt.line ? (it.line || 0) : 0);
  });
  if (!max) max = 1;
  var step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step;
  if (nice / step <= 2) step /= 2;
  nice = Math.ceil(max / step) * step;
  var ph = H - B - T, pw = W - L - Rr, bw = pw / items.length;
  var y = function (v) { return T + ph - v / nice * ph; };
  var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">';
  for (var g = 0; g <= nice + 1e-9; g += step) {
    s += '<line class="grid" x1="' + L + '" x2="' + (W - Rr) + '" y1="' + y(g) + '" y2="' + y(g) + '"/>'
      + '<text class="lbl" x="' + (L - 6) + '" y="' + (y(g) + 4) + '" text-anchor="end">' + fk(g, 0) + '</text>';
  }
  var pts = [];
  items.forEach(function (it, i) {
    var x = L + i * bw + bw * 0.18, w = bw * 0.64, acc = 0;
    keys.forEach(function (k, j) {
      var v = it.v[k] || 0; if (!v) return;
      s += '<rect x="' + x.toFixed(1) + '" y="' + y(acc + v).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (y(acc) - y(acc + v)).toFixed(1) + '" fill="' + cols[j] + '"><title>' + esc(it.lab) + ' · ' + esc(opt.names[j]) + ': ' + fk(v) + ' kWh</title></rect>';
      acc += v;
    });
    s += '<text class="lbl" x="' + (L + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(it.lab) + '</text>';
    if (opt.line && it.line != null) pts.push([L + i * bw + bw / 2, y(it.line), it]);
  });
  if (pts.length > 1) s += '<polyline class="ln" points="' + pts.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '"/>';
  pts.forEach(function (p) { s += '<circle class="pt" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4"><title>' + esc(p[2].lab) + ' · prodotti: ' + fk(p[2].line) + ' kWh</title></circle>'; });
  s += '</svg><div class="keys">';
  keys.forEach(function (k, j) { s += '<span><i style="background:' + cols[j] + '"></i>' + esc(opt.names[j]) + '</span>'; });
  if (opt.line) s += '<span><i style="background:#3E8E5A;border-radius:50%"></i>' + esc(opt.lineName) + '</span>';
  return s + '</div>';
}

function chartsPane(items) {
  var cat = items.map(function (it) {
    return { lab: it.lab, v: it.s.nComplete ? { clima: it.s.cat.clima, acqua: it.s.cat.acqua, elettro: it.s.cat.elettro, altro: it.s.cat.altro } : { nd: it.s.consumption || 0 } };
  });
  var fv = items.map(function (it) {
    var c = it.s.consumption || 0, g = it.s.grid_import || 0;
    return { lab: it.lab, v: { fv: Math.max(0, c - g), rete: g }, line: it.s.pv_yield };
  });
  return '<div class="two">'
    + '<div class="pane"><h3>I consumi, fetta per fetta</h3><p class="lead">I mesi senza i dispositivi restano grigi chiari: il totale c\'è, la divisione no.</p>'
    + stacked(cat, ["clima", "acqua", "elettro", "altro", "nd"], [CATS.clima.col, CATS.acqua.col, CATS.elettro.col, CATS.altro.col, "#DDCDAC"],
      { names: ["Clima", "Acqua calda", "Elettrodomestici", "Altro", "Non suddiviso"] }) + '</div>'
    + '<div class="pane"><h3>Sole e rete</h3><p class="lead">Da dove è arrivata l\'energia consumata, e quanta ne hanno prodotta i pannelli.</p>'
    + stacked(fv, ["fv", "rete"], [G.fv, G.grid], { names: ["Da FV", "Da rete"], line: true, lineName: "Prodotti" }) + '</div>'
    + '</div>';
}

/* la tabella con tutte le statistiche, una riga per periodo */
function tablePane(titolo, items, totS) {
  function cells(s) {
    var c = s.consumption, g = s.grid_import;
    var fv = c != null && g != null ? Math.max(0, c - g) : null;
    var x = function (k) { return s.nComplete ? fk(s.cat[k]) : '<span class="g">—</span>'; };
    return '<td>' + fk(s.pv_yield) + '</td><td>' + fk(s.pv_self) + '</td><td>' + fk(s.pv_export) + '</td>'
      + '<td>' + fk(c) + '</td><td>' + fk(fv) + '</td><td>' + fk(g) + '</td>'
      + '<td>' + (fv != null && c ? fk(fv / c * 100, 1) + '%' : '—') + '</td>'
      + '<td>' + x("clima") + '</td><td>' + x("acqua") + '</td><td>' + x("elettro") + '</td><td>' + x("altro") + '</td>'
      + '<td>' + (s.nBill ? fmtEur(s.billEur) : '—') + '</td><td>' + (s.eurKwh != null ? fk(s.eurKwh, 3) : '—') + '</td>';
  }
  var h = '<div class="pane"><h3>' + esc(titolo) + '</h3><p class="lead">Tutti i valori in kWh. Tocca una riga per aprirla.</p><div class="tw"><table class="st"><thead>'
    + '<tr><th></th><th class="grp" colspan="3">Fotovoltaico</th><th class="grp" colspan="4">Consumo di casa</th><th class="grp" colspan="4">Suddivisione</th><th class="grp" colspan="2">Bolletta</th></tr>'
    + '<tr><th>Periodo</th><th>Prodotti</th><th>Autocons.</th><th>Immessi</th><th>Totale</th><th>Da FV</th><th>Da rete</th><th>Dal sole</th>'
    + CAT_ORD.map(function (k) { return '<th><span class="dot" style="background:' + CATS[k].col + '"></span>' + CATS[k].corto + '</th>'; }).join("")
    + '<th>Importo</th><th>€/kWh</th></tr></thead><tbody>';
  items.forEach(function (it) {
    h += '<tr data-go="' + it.go + '"><td><b>' + esc(it.lab) + '</b></td>' + cells(it.s) + '</tr>';
  });
  h += '</tbody>';
  if (totS && items.length > 1) h += '<tfoot><tr><td>Totale</td>' + cells(totS) + '</tr></tfoot>';
  return h + '</table></div></div>';
}

/* ---------------------------------------------------------------
   le viste
   --------------------------------------------------------------- */
function bounds() {
  var ks = rows.map(function (r) { return mKey(r.month); });
  var lo = ks.length ? ks[0] : LANCIO, hi = ks.length ? ks[ks.length - 1] : thisMonth();
  if (LANCIO < lo) lo = LANCIO;
  if (thisMonth() > hi) hi = thisMonth();
  if (thisMonth() < lo) lo = thisMonth();
  return [lo, hi];
}
function years() {
  var b = bounds(), out = [];
  for (var y = +b[1].slice(0, 4); y >= +b[0].slice(0, 4); y--) out.push(y);
  return out;
}

var ARR_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
var ARR_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>';

function renderPer() {
  var b = bounds(), h = "";
  if (view === "mese") {
    var opts = "";
    for (var k = b[1]; k >= b[0]; k = mAdd(k, -1)) {
      opts += '<option value="' + k + '"' + (k === curMonth ? " selected" : "") + '>' + mLong(k) + (rowOf(k) ? "" : " · vuoto") + '</option>';
    }
    h = '<button class="ar" id="pPrev"' + (curMonth <= b[0] ? " disabled" : "") + '>' + ARR_L + '</button>'
      + '<div class="lab">' + mLab(curMonth) + ' <span class="tri"></span><select id="pSel">' + opts + '</select></div>'
      + '<button class="ar" id="pNext"' + (curMonth >= b[1] ? " disabled" : "") + '>' + ARR_R + '</button>';
  } else if (view === "anno") {
    var ys = years();
    h = '<button class="ar" id="pPrev"' + (curYear <= ys[ys.length - 1] ? " disabled" : "") + '>' + ARR_L + '</button>'
      + '<div class="lab">' + curYear + ' <span class="tri"></span><select id="pSel">'
      + ys.map(function (y) { return '<option' + (y === curYear ? " selected" : "") + '>' + y + '</option>'; }).join("")
      + '</select></div>'
      + '<button class="ar" id="pNext"' + (curYear >= ys[0] ? " disabled" : "") + '>' + ARR_R + '</button>';
  } else {
    var first = rows.length ? mKey(rows[0].month) : LANCIO;
    h = '<span></span><div class="lab">Da ' + mLab(first) + ' a oggi</div><span></span>';
  }
  $("per").innerHTML = h;
  var sel = $("pSel");
  if (sel) sel.addEventListener("change", function () {
    if (view === "mese") curMonth = sel.value; else curYear = +sel.value;
    render();
  });
  if ($("pPrev")) $("pPrev").addEventListener("click", function () {
    if (view === "mese") curMonth = mAdd(curMonth, -1); else curYear--;
    render();
  });
  if ($("pNext")) $("pNext").addEventListener("click", function () {
    if (view === "mese") curMonth = mAdd(curMonth, 1); else curYear++;
    render();
  });
}

function render() {
  document.querySelectorAll("#views button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === view); });
  renderPer();
  var h = "";
  if (view === "mese") {
    var r = rowOf(curMonth);
    if (!r) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">🔌</div><h3>' + mLong(curMonth) + ' è ancora vuoto</h3>'
        + '<p style="color:var(--ink-soft)">Carica il report del fotovoltaico, i consumi dei dispositivi e la bolletta.'
        + (curMonth < LANCIO ? ' Per i mesi prima del lancio basta il report: la torta comincia da gennaio 2027.' : '') + '</p>'
        + '<button class="btn" data-open="' + curMonth + '">＋ Carica ' + mLong(curMonth).toLowerCase() + '</button></div></div>';
    } else {
      var s = agg([r]);
      h = sumBoxes(s) + gePanel(s)
        + '<div class="two">' + piePane(s, 1) + devPane(s) + '</div>'
        + billPane(r, s)
        + (r.notes ? '<div class="pane"><h3>Note</h3><p style="font-size:14px;line-height:1.6;white-space:pre-wrap">' + esc(r.notes) + '</p></div>' : '')
        + '<div style="text-align:center"><button class="btn-ghost" data-open="' + curMonth + '">✏️ Modifica ' + mLong(curMonth).toLowerCase() + '</button></div>';
    }
  } else if (view === "anno") {
    var ym = rows.filter(function (r) { return mKey(r.month).slice(0, 4) === String(curYear); });
    if (!ym.length) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">📅</div><h3>Nessun dato nel ' + curYear + '</h3>'
        + '<p style="color:var(--ink-soft)">Quando carichi il primo mese, qui compare l\'anno intero.</p></div></div>';
    } else {
      var sa = agg(ym);
      var items = [];
      for (var m = 1; m <= 12; m++) {
        var k = curYear + "-" + String(m).padStart(2, "0"), rr = rowOf(k);
        items.push({ lab: MESI_BREVI[m], go: "m:" + k, s: agg(rr ? [rr] : []), has: !!rr });
      }
      h = sumBoxes(sa) + gePanel(sa, "Gestione energia · " + curYear)
        + '<div class="two">' + piePane(sa, ym.length) + devPane(sa) + '</div>'
        + chartsPane(items)
        + tablePane("Mese per mese", items.filter(function (i) { return i.has; }), sa)
        + billPane(null, sa);
    }
  } else {
    if (!rows.length) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">☀️</div><h3>Si parte il 1° gennaio 2027</h3>'
        + '<p style="color:var(--ink-soft)">Da quel giorno ogni mese si somma qui: quanto ha prodotto il tetto, quanto ha consumato la casa, e dove sono andati i kWh.</p></div></div>';
    } else {
      var st = agg(rows);
      var ys = years().slice().reverse().filter(function (y) {
        return rows.some(function (r) { return mKey(r.month).slice(0, 4) === String(y); });
      });
      var yItems = ys.map(function (y) {
        return { lab: String(y), go: "y:" + y, s: agg(rows.filter(function (r) { return mKey(r.month).slice(0, 4) === String(y); })) };
      });
      var mItems = rows.map(function (r) { var k = mKey(r.month); return { lab: mShort(k) + " " + k.slice(0, 4), go: "m:" + k, s: agg([r]) }; });
      h = sumBoxes(st) + gePanel(st, "Gestione energia · dal " + mLab(mKey(rows[0].month)))
        + '<div class="two">' + piePane(st, rows.length) + devPane(st) + '</div>'
        + (yItems.length > 1 ? chartsPane(yItems) : '')
        + tablePane("Anno per anno", yItems, st)
        + tablePane("Mese per mese", mItems.slice().reverse(), null)
        + billPane(null, st);
    }
  }
  $("body").innerHTML = h;
  wireBody();
  var nMesi = rows.length;
  $("hdrSub").textContent = nMesi ? nMesi + (nMesi === 1 ? " mese registrato" : " mesi registrati") : "consumi e fotovoltaico";
}

function wireBody() {
  document.querySelectorAll("[data-open]").forEach(function (b) {
    b.addEventListener("click", function () { openMonth(b.dataset.open); });
  });
  document.querySelectorAll("tr[data-go]").forEach(function (tr) {
    tr.addEventListener("click", function () {
      var g = tr.dataset.go.split(":");
      if (g[0] === "m") { view = "mese"; curMonth = g[1]; }
      else { view = "anno"; curYear = +g[1]; }
      render(); window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
  var bo = $("billOpen");
  if (bo) bo.addEventListener("click", function (e) {
    e.preventDefault();
    var r = rowOf(curMonth); if (!r || !r.bill_path) return;
    /* la finestra si apre subito, nel tocco: Safari blocca quelle aperte dopo un'attesa */
    var w = window.open("", "_blank");
    sb.storage.from(BUCKET).createSignedUrl(r.bill_path, 3600).then(function (x) {
      if (x.error) throw x.error;
      if (w) w.location = x.data.signedUrl; else location.href = x.data.signedUrl;
    }).catch(function () { if (w) w.close(); toast("Non riesco ad aprire il PDF"); });
  });
}

document.querySelectorAll("#views button").forEach(function (b) {
  b.addEventListener("click", function () { view = b.dataset.v; render(); });
});

/* ---------------------------------------------------------------
   caricamento
   --------------------------------------------------------------- */
function load() {
  return Promise.all([
    guard(sb.from("energy_months").select("*").order("month", { ascending: true }), "mesi"),
    guard(sb.from("energy_devices").select("*").order("sort", { ascending: true }), "dispositivi")
  ]).then(function (res) {
    rows = res[0] || []; devs = res[1] || [];
    if (!curMonth) curMonth = rows.length ? mKey(rows[rows.length - 1].month) : thisMonth();
    if (!curYear) curYear = +curMonth.slice(0, 4);
    setStatus("ok", rows.length
      ? "Ultimo mese: <b>" + mLong(mKey(rows[rows.length - 1].month)) + "</b>"
      : "Nessun mese ancora. Si comincia a gennaio 2027");
    render();
  }).catch(function (e) {
    var msg = String(e && e.message || "");
    if (/energy_|relation|does not exist|schema cache/i.test(msg)) {
      setStatus("warn", "Manca la tabella: esegui <b>database/schema12.sql</b> su Supabase");
      $("body").innerHTML = '<div class="pane"><h3>Il database non è ancora pronto</h3><p class="lead" style="margin:0">Apri Supabase → SQL Editor ed esegui <b>database/schema12.sql</b>. Poi ricarica questa pagina.</p></div>';
    } else {
      setStatus("warn", "Non riesco a leggere i dati");
    }
  });
}

/* ---------------------------------------------------------------
   la finestra del mese
   --------------------------------------------------------------- */
var mDirty = false, mBillFile = null, mRow = null;

function activeDevsFor(r) {
  var d = r && r.devices || {};
  return devs.filter(function (x) { return x.active || d[x.id] != null; });
}

function fillMonth(k) {
  mRow = rowOf(k);
  var r = mRow || {};
  $("mT").textContent = (mRow ? "Modifica " : "Carica ") + mLong(k).toLowerCase();
  ["pv_yield", "pv_self", "pv_export", "consumption", "grid_import", "batt_charge", "batt_discharge"].forEach(function (f) {
    $("p_" + f).value = inStr(num(r[f]));
  });
  var d = r.devices || {}, h = "";
  ["clima", "acqua", "elettro"].forEach(function (c) {
    var list = activeDevsFor(r).filter(function (x) { return x.category === c; });
    if (!list.length) return;
    h += '<div class="dg"><h4><span class="sw" style="background:' + CATS[c].col + '"></span>' + esc(CATS[c].nome) + '</h4>';
    list.forEach(function (x) {
      h += '<label class="devin"><span>' + esc(x.name) + '</span><input type="text" inputmode="decimal" data-dev="' + x.id + '" placeholder="kWh" value="' + inStr(num(d[x.id])) + '"></label>';
    });
    h += '</div>';
  });
  $("mDev").innerHTML = h || '<p class="orig">Nessun dispositivo. Aggiungili da «🔌 Dispositivi».</p>';
  $("b_eur").value = inStr(num(r.bill_eur));
  $("b_kwh").value = inStr(num(r.bill_kwh));
  $("b_from").value = r.bill_from ? String(r.bill_from).slice(0, 10) : "";
  $("b_to").value = r.bill_to ? String(r.bill_to).slice(0, 10) : "";
  $("mNotes").value = r.notes || "";
  mBillFile = null; $("mBillFile").value = "";
  $("mBillName").textContent = r.bill_path ? "PDF già caricato. Sceglierne un altro lo sostituisce." : "";
  $("mDel").hidden = !mRow;
  $("mPasteWrap").hidden = true; $("mPasteRes").textContent = "";
  mDirty = false;
  live();
}

function openMonth(k) {
  k = k || (view === "mese" ? curMonth : thisMonth());
  $("mMonth").value = k;
  fillMonth(k);
  $("mModal").hidden = false;
}

function live() {
  var c = { clima: 0, acqua: 0, elettro: 0 }, any = false;
  document.querySelectorAll("#mDev input[data-dev]").forEach(function (i) {
    var v = num(i.value); if (v == null) return;
    any = true; c[devCat(i.dataset.dev)] += v;
  });
  var cons = num($("p_consumption").value);
  var tr = c.clima + c.acqua + c.elettro;
  var altro = cons != null ? cons - tr : null;
  $("mLive").innerHTML = CAT_ORD.map(function (k) {
    var v = k === "altro" ? altro : c[k];
    var warn = k === "altro" && altro != null && altro < 0;
    return '<div style="border-left:4px solid ' + CATS[k].col + (warn ? ';color:var(--rust)' : '') + '">' + CATS[k].corto
      + '<b' + (warn ? ' style="color:var(--rust)"' : '') + '>' + (v == null ? (any ? 'serve il consumo' : '—') : fk(v) + ' kWh') + '</b></div>';
  }).join("");
}

$("monBtn").addEventListener("click", function () { openMonth(); });
$("mX").addEventListener("click", closeMonth);
$("mCanc").addEventListener("click", closeMonth);
function closeMonth() { $("mModal").hidden = true; }

$("mModal").addEventListener("input", function (e) {
  if (e.target.id === "mMonth" || e.target.id === "mPaste") return;
  mDirty = true;
  live();
});
$("mMonth").addEventListener("change", function () {
  var k = $("mMonth").value; if (!k) return;
  if (mDirty && !confirm("Cambiando mese perdi quello che hai scritto. Procedo?")) {
    $("mMonth").value = mRow ? mKey(mRow.month) : curMonth; return;
  }
  fillMonth(k);
});
$("mImp").addEventListener("click", function () { openImport(); });

/* incolla un elenco */
function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    /* i nomi che si usano davvero, ricondotti a quelli dell'elenco */
    .replace(/\b(clima|climatizzatore|condizionatori|aria condizionata|split)\b/g, "condizionatore")
    .replace(/\b(termoarredo|scaldasalviette|serpentine)\b/g, "serpentina")
    .replace(/\bfrigo\b/g, "frigorifero").replace(/\btv\b/g, "televisione")
    .replace(/^microonde$/, "forno microonde").replace(/\bscaldabagno\b/g, "boiler")
    .replace(/\bcamera letto\b/g, "camera da letto")
    .replace(/\s+/g, " ").trim();
}
$("mPasteBtn").addEventListener("click", function () {
  $("mPasteWrap").hidden = !$("mPasteWrap").hidden;
  if (!$("mPasteWrap").hidden) $("mPaste").focus();
});
$("mPasteGo").addEventListener("click", function () {
  var lines = $("mPaste").value.split(/\r?\n/), ok = 0, ko = [];
  var inputs = Array.prototype.slice.call(document.querySelectorAll("#mDev input[data-dev]"));
  lines.forEach(function (ln) {
    if (!ln.trim()) return;
    var m = ln.match(/^(.*?)[\s;:,=\t-]*(-?\d+(?:[.,]\d+)*)\s*(?:kwh)?\s*$/i);
    if (!m || !m[1].trim()) { ko.push(ln.trim()); return; }
    var n = norm(m[1]), v = num(m[2]);
    var best = null, bestScore = 0;
    devs.forEach(function (d) {
      var dn = norm(d.name), sc = 0;
      if (dn === n) sc = 1000;
      else if (dn.indexOf(n) >= 0 || n.indexOf(dn) >= 0) sc = Math.min(dn.length, n.length);
      else {
        /* parole in comune: "clima taverna" trova "Condizionatore taverna".
           Tutte le parole della riga devono trovare posto nel nome. */
        var w1 = n.split(" ").filter(function (w) { return w.length > 2; }), w2 = dn.split(" ");
        var com = w1.filter(function (w) { return w2.some(function (x) { return x.indexOf(w.slice(0, 5)) === 0; }); });
        sc = w1.length && com.length === w1.length ? com.join("").length / 2 : 0;
      }
      if (sc > bestScore) { bestScore = sc; best = d; }
    });
    var inp = best && inputs.filter(function (i) { return i.dataset.dev === best.id; })[0];
    if (!inp) { ko.push(m[1].trim()); return; }
    inp.value = inStr(v); ok++;
  });
  mDirty = true; live();
  $("mPasteRes").innerHTML = ok + (ok === 1 ? " campo riempito" : " campi riempiti")
    + (ko.length ? '. <span style="color:var(--rust)">Non riconosciuti: ' + esc(ko.join(", ")) + '</span>' : "");
});

/* la bolletta: scelgo il file, e se è un PDF provo a leggerne i numeri */
$("mBillPick").addEventListener("click", function () { $("mBillFile").click(); });
$("mBillFile").addEventListener("change", function () {
  var f = $("mBillFile").files[0]; if (!f) return;
  mBillFile = f; mDirty = true;
  $("mBillName").textContent = f.name;
  if (/pdf$/i.test(f.name) || f.type === "application/pdf") readBill(f);
});

var PDF_SOURCES = [
  { lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.min.js",
    worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js" },
  { lib: "https://unpkg.com/pdfjs-dist@3.11.174/legacy/build/pdf.min.js",
    worker: "https://unpkg.com/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js" },
  { lib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
    worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js" }
];
var XLSX_SOURCES = [
  "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js",
  "https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"
];
/* Più fonti in fila, come per le spese: se una CDN non risponde passo alla successiva. */
function loadScript(list, check, after) {
  return new Promise(function (resolve, reject) {
    var i = 0;
    (function prova() {
      if (i >= list.length) { reject(new Error("nessuna fonte raggiungibile")); return; }
      var src = list[i++], url = typeof src === "string" ? src : src.lib;
      var sc = document.createElement("script"), fatto = false;
      var t = setTimeout(function () { if (fatto) return; fatto = true; sc.remove(); prova(); }, 12000);
      sc.src = url;
      sc.onload = function () {
        if (fatto) return; fatto = true; clearTimeout(t);
        if (!check()) { prova(); return; }
        if (after) after(src);
        resolve();
      };
      sc.onerror = function () { if (fatto) return; fatto = true; clearTimeout(t); sc.remove(); prova(); };
      document.head.appendChild(sc);
    })();
  });
}
var pdfP = null, xlsP = null;
function loadPdf() {
  if (!pdfP) pdfP = loadScript(PDF_SOURCES, function () { return window.pdfjsLib && pdfjsLib.getDocument; },
    function (src) { pdfjsLib.GlobalWorkerOptions.workerSrc = src.worker; })
    .catch(function (e) { pdfP = null; throw e; });
  return pdfP;
}
function loadXlsx() {
  if (window.XLSX) return Promise.resolve();
  if (!xlsP) xlsP = loadScript(XLSX_SOURCES, function () { return !!window.XLSX; })
    .catch(function (e) { xlsP = null; throw e; });
  return xlsP;
}

function readBill(f) {
  $("mBillName").textContent = f.name + " · lo leggo…";
  loadPdf().then(function () { return f.arrayBuffer(); }).then(function (buf) {
    return pdfjsLib.getDocument({ data: buf }).promise;
  }).then(function (doc) {
    var ps = [];
    for (var p = 1; p <= Math.min(doc.numPages, 6); p++) {
      ps.push(doc.getPage(p).then(function (pg) { return pg.getTextContent(); })
        .then(function (tc) { return tc.items.map(function (it) { return it.str; }).join(" "); }));
    }
    return Promise.all(ps);
  }).then(function (pages) {
    var t = pages.join(" ").replace(/\s+/g, " "), got = [];
    var NUM = "(\\d{1,3}(?:[.\\s]\\d{3})*(?:,\\d{1,2})|\\d+(?:[.,]\\d{1,2})?)";
    var eur = t.match(new RegExp("(?:totale da pagare|importo da pagare|totale bolletta|totale fattura|totale documento)[^0-9€]{0,40}(?:€\\s*)?" + NUM, "i"));
    var kwh = t.match(new RegExp("(?:consum[oi][^0-9]{0,60}?|energia (?:attiva|prelevata)[^0-9]{0,40}?)" + "(\\d{1,3}(?:\\.\\d{3})*(?:,\\d+)?|\\d+(?:,\\d+)?)\\s*kwh", "i"));
    var per = t.match(/dal\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\s+al\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/i);
    function iso(d, m, y) { y = +y < 100 ? 2000 + +y : +y; return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }
    if (eur && !$("b_eur").value) { $("b_eur").value = inStr(num(eur[1].replace(/\s/g, ""))); got.push("importo"); }
    if (kwh && !$("b_kwh").value) { $("b_kwh").value = inStr(num(kwh[1])); got.push("kWh"); }
    if (per && !$("b_from").value) { $("b_from").value = iso(per[1], per[2], per[3]); $("b_to").value = iso(per[4], per[5], per[6]); got.push("periodo"); }
    $("mBillName").innerHTML = esc(f.name) + (got.length
      ? ' · <b style="color:var(--rust)">letti ' + got.join(", ") + ': controlla che siano giusti</b>'
      : ' · non ho trovato i numeri da solo, scrivili tu');
  }).catch(function () {
    $("mBillName").textContent = f.name + " · non riesco a leggerlo, scrivi i numeri a mano";
  });
}

function uploadPrivate(file) {
  var isImg = /^image\//.test(file.type);
  var prep = isImg ? compressImage(file, 1800, 0.82) : Promise.resolve(file);
  return prep.then(function (blob) {
    var ext = isImg ? "jpg" : (file.name.split(".").pop() || "pdf").toLowerCase();
    var path = "energia/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "." + ext;
    return sb.storage.from(BUCKET).upload(path, blob, { contentType: isImg ? "image/jpeg" : (file.type || "application/pdf") })
      .then(function (r) { if (r.error) throw r.error; return { path: path, mime: isImg ? "image/jpeg" : (file.type || "application/pdf") }; });
  });
}

$("mSave").addEventListener("click", function () {
  var k = $("mMonth").value;
  if (!k) { toast("Scegli il mese"); return; }
  var old = rowOf(k);
  var data = { month: mDate(k) };
  ["pv_yield", "pv_self", "pv_export", "consumption", "grid_import", "batt_charge", "batt_discharge"].forEach(function (f) {
    data[f] = num($("p_" + f).value);
  });
  /* i dispositivi spenti che non compaiono fra i campi non vanno persi */
  var d = Object.assign({}, old && old.devices || {});
  document.querySelectorAll("#mDev input[data-dev]").forEach(function (i) {
    var v = num(i.value);
    if (v == null) delete d[i.dataset.dev]; else d[i.dataset.dev] = v;
  });
  data.devices = d;
  data.bill_eur = num($("b_eur").value);
  data.bill_kwh = num($("b_kwh").value);
  data.bill_from = $("b_from").value || null;
  data.bill_to = $("b_to").value || null;
  data.notes = $("mNotes").value.trim() || null;

  var b = $("mSave"); b.disabled = true; b.textContent = "Salvo…";
  var oldPath = old && old.bill_path;
  var up = mBillFile ? uploadPrivate(mBillFile) : Promise.resolve(null);
  up.then(function (u) {
    if (u) { data.bill_path = u.path; data.bill_mime = u.mime; }
    return guard(sb.from("energy_months").upsert(data, { onConflict: "month" }), "salva mese");
  }).then(function () {
    if (mBillFile && oldPath) sb.storage.from(BUCKET).remove([oldPath]);
    toast(mLong(k) + " salvato");
    $("mModal").hidden = true;
    view = "mese"; curMonth = k;
    return load();
  }).catch(function () { })
    .then(function () { b.disabled = false; b.textContent = "Salva il mese"; });
});

$("mDel").addEventListener("click", function () {
  var k = $("mMonth").value, r = rowOf(k); if (!r) return;
  if (!confirm("Elimino " + mLong(k).toLowerCase() + "? Spariscono il fotovoltaico, i dispositivi e la bolletta di quel mese, e non si può annullare.")) return;
  guard(sb.from("energy_months").delete().eq("id", r.id), "elimina mese").then(function () {
    if (r.bill_path) sb.storage.from(BUCKET).remove([r.bill_path]);
    toast("Eliminato"); $("mModal").hidden = true;
    return load();
  }).catch(function () { });
});

/* ---------------------------------------------------------------
   il report dell'inverter
   --------------------------------------------------------------- */
/* Le colonne si riconoscono dall'intestazione, non dalla posizione:
   se l'app dell'inverter un giorno aggiunge o sposta una colonna,
   il programma continua a trovare quelle che servono. */
var COLS = [
  { k: "pv_yield", re: /^resa fv/ },
  { k: "pv_inverter", re: /^resa inverter/ },
  { k: "pv_export", re: /^esportazione/ },
  { k: "grid_import", re: /^importazione/ },
  { k: "consumption", re: /^consumo/ },
  { k: "pv_self", re: /^auto ?-?consumo\s*\(kwh/ },
  { k: "peak_kw", re: /^potenza di picco/ },
  { k: "co2_t", re: /^co.{0,3}evitata/ },
  { k: "batt_charge", re: /^carica/ },
  { k: "batt_discharge", re: /^energia scaricata/ },
  { k: "revenue_eur", re: /^ricavi/ }
];
function hnorm(s) { return String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim(); }

function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  var first = text.split(/\r?\n/).slice(0, 5).join("\n");
  var cnt = function (c) { return first.split(c).length; };
  var sep = [";", "\t", ","].sort(function (a, b) { return cnt(b) - cnt(a); })[0];
  var out = [], row = [], cell = "", q = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); out.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}

function periodOf(v) {
  if (v instanceof Date && !isNaN(v)) return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate(), day: true };
  var s = String(v == null ? "" : v).trim(), m;
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?/))) return { y: +m[1], m: +m[2], d: m[3] ? +m[3] : null, day: !!m[3] };
  if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/))) return { y: +m[3], m: +m[2], d: +m[1], day: true };
  if ((m = s.match(/^(\d{1,2})[-\/.](\d{4})$/))) return { y: +m[2], m: +m[1], d: null, day: false };
  return null;
}

/* Dalle righe del foglio ai mesi. Un report giornaliero viene sommato. */
function reportToMonths(table) {
  var hi = -1;
  for (var i = 0; i < Math.min(table.length, 15); i++) {
    if ((table[i] || []).some(function (c) { return /^tempo statistico|^periodo|^data$/.test(hnorm(c)); })) { hi = i; break; }
  }
  if (hi < 0) throw new Error("Non trovo la riga delle intestazioni («Tempo statistico»).");
  var head = table[hi].map(hnorm), map = {}, tcol = 0;
  head.forEach(function (h, j) {
    if (/^tempo statistico|^periodo|^data$/.test(h)) tcol = j;
    COLS.forEach(function (c) { if (map[c.k] == null && c.re.test(h)) map[c.k] = j; });
  });
  if (map.consumption == null && map.pv_yield == null) throw new Error("Non trovo le colonne di produzione e consumo.");
  var months = {}, lastDay = {};
  table.slice(hi + 1).forEach(function (r) {
    var p = periodOf(r && r[tcol]); if (!p || !p.y || !p.m) return;
    var k = p.y + "-" + String(p.m).padStart(2, "0");
    var o = months[k] || (months[k] = { month: k, days: 0 });
    if (p.day) { o.days++; lastDay[k] = Math.max(lastDay[k] || 0, p.d); }
    COLS.forEach(function (c) {
      if (map[c.k] == null) return;
      var v = num(r[map[c.k]]); if (v == null) return;
      if (c.k === "peak_kw") o[c.k] = Math.max(o[c.k] || 0, v);
      else o[c.k] = (o[c.k] || 0) + v;
    });
  });
  return Object.keys(months).sort().map(function (k) {
    var o = months[k];
    COLS.forEach(function (c) { if (o[c.k] != null) o[c.k] = r2(o[c.k] * (c.k === "co2_t" ? 1000 : 1)) / (c.k === "co2_t" ? 1000 : 1); });
    o.lastDay = lastDay[k] || null;
    return o;
  });
}

var imp = [];
function openImport() {
  imp = [];
  $("iPv").hidden = true; $("iFoot").hidden = true; $("iMsg").innerHTML = ""; $("iDrop").hidden = false;
  $("iFile").value = "";
  $("iModal").hidden = false;
}
$("impBtn").addEventListener("click", openImport);
$("iX").addEventListener("click", function () { $("iModal").hidden = true; });
$("iCanc").addEventListener("click", function () { $("iModal").hidden = true; });
$("iDrop").addEventListener("click", function () { $("iFile").click(); });
["dragover", "drop"].forEach(function (ev) {
  $("iDrop").addEventListener(ev, function (e) {
    e.preventDefault();
    if (ev === "drop" && e.dataTransfer.files[0]) readReport(e.dataTransfer.files[0]);
  });
});
$("iFile").addEventListener("change", function () { if ($("iFile").files[0]) readReport($("iFile").files[0]); });

function readReport(f) {
  $("iMsg").innerHTML = '<div class="infobox">Leggo ' + esc(f.name) + '…</div>';
  var isCsv = /\.(csv|txt)$/i.test(f.name);
  var p = isCsv
    ? f.text().then(parseCsv)
    : loadXlsx().then(function () { return f.arrayBuffer(); }).then(function (buf) {
      var wb = XLSX.read(buf, { type: "array", cellDates: true });
      /* L'app dell'inverter scrive nel file un'area sbagliata (A4:W14
         invece di A1:W14): fidandosi, si perdono le intestazioni e
         gennaio. L'area la ricalcolo dalle celle che ci sono davvero. */
      wb.SheetNames.forEach(function (n) {
        var ws = wb.Sheets[n], r = null;
        Object.keys(ws).forEach(function (a) {
          if (a[0] === "!") return;
          var c = XLSX.utils.decode_cell(a);
          if (!r) r = { s: { r: c.r, c: c.c }, e: { r: c.r, c: c.c } };
          r.s.r = Math.min(r.s.r, c.r); r.s.c = Math.min(r.s.c, c.c);
          r.e.r = Math.max(r.e.r, c.r); r.e.c = Math.max(r.e.c, c.c);
        });
        if (r) ws["!ref"] = XLSX.utils.encode_range(r);
      });
      /* il primo foglio che contiene le intestazioni giuste */
      for (var i = 0; i < wb.SheetNames.length; i++) {
        var t = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[i]], { header: 1, raw: true, defval: "" });
        if (t.some(function (r) { return r.some(function (c) { return /^tempo statistico/.test(hnorm(c)); }); })) return t;
      }
      return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
    });
  p.then(function (table) {
    imp = reportToMonths(table);
    if (!imp.length) throw new Error("Nel file non trovo nessun mese.");
    var cur = thisMonth();
    imp.forEach(function (o) {
      o.on = o.month >= LANCIO;
      o.partial = o.month === cur || (o.lastDay && o.lastDay < new Date(+o.month.slice(0, 4), +o.month.slice(5), 0).getDate());
    });
    /* se nel file c'è solo roba di prima del lancio, probabilmente la
       stai provando: in quel caso la spunto tutta */
    if (!imp.some(function (o) { return o.on; })) imp.forEach(function (o) { o.on = true; });
    $("iDrop").hidden = true;
    drawImport();
  }).catch(function (e) {
    $("iMsg").innerHTML = '<div class="warnbox">' + esc(e.message || "Non riesco a leggere il file.") + '</div>';
  });
}

function drawImport() {
  var n = imp.filter(function (o) { return o.on; }).length;
  var pre = imp.some(function (o) { return o.month < LANCIO; }) && imp.some(function (o) { return o.month >= LANCIO; });
  $("iMsg").innerHTML = '<div class="infobox" style="margin-top:0">Trovati <b>' + imp.length + (imp.length === 1 ? ' mese' : ' mesi') + '</b>. '
    + 'Salvo solo i dati del fotovoltaico: dispositivi e bolletta dei mesi già caricati restano come sono. Un mese già presente viene aggiornato.'
    + (pre ? ' I mesi prima di gennaio 2027 non sono spuntati: tocca per includerli.' : '') + '</div>';
  var h = '<div class="pvrow h"><span class="ck"></span><span>Mese</span><span>Prodotti</span><span>Consumo</span><span>Da rete</span><span>Immessi</span></div>';
  imp.forEach(function (o, i) {
    var ex = rowOf(o.month);
    h += '<div class="pvrow' + (o.on ? '' : ' skip') + '" data-i="' + i + '"><span class="ck">✓</span>'
      + '<span>' + mLab(o.month) + (ex ? '<em>aggiorna</em>' : '') + (o.partial ? '<em>mese in corso</em>' : '') + '</span>'
      + '<span>' + fk(o.pv_yield) + '</span><span>' + fk(o.consumption) + '</span><span>' + fk(o.grid_import) + '</span><span>' + fk(o.pv_export) + '</span></div>';
  });
  $("iPv").innerHTML = h; $("iPv").hidden = false; $("iFoot").hidden = false;
  $("iOk").textContent = n ? "Salva " + n + (n === 1 ? " mese" : " mesi") : "Niente da salvare";
  $("iOk").disabled = !n;
  document.querySelectorAll("#iPv .pvrow[data-i]").forEach(function (el) {
    el.addEventListener("click", function () { var o = imp[+el.dataset.i]; o.on = !o.on; drawImport(); });
  });
}

$("iOk").addEventListener("click", function () {
  var sel = imp.filter(function (o) { return o.on; }); if (!sel.length) return;
  /* tutte le righe con le stesse colonne: altrimenti le mancanti
     verrebbero azzerate su quelle che le hanno */
  var payload = sel.map(function (o) {
    var d = { month: mDate(o.month) };
    PV_KEYS.forEach(function (k) { d[k] = o[k] == null ? null : o[k]; });
    return d;
  });
  var b = $("iOk"); b.disabled = true; b.textContent = "Salvo…";
  guard(sb.from("energy_months").upsert(payload, { onConflict: "month" }), "report FV").then(function () {
    toast(sel.length + (sel.length === 1 ? " mese salvato" : " mesi salvati"));
    $("iModal").hidden = true;
    var last = sel[sel.length - 1].month;
    var wasMonthOpen = !$("mModal").hidden;
    return load().then(function () {
      if (wasMonthOpen) {
        /* se l'avevo aperto dalla finestra del mese, riempio i campi */
        var k = $("mMonth").value, r = rowOf(k);
        if (r) ["pv_yield", "pv_self", "pv_export", "consumption", "grid_import", "batt_charge", "batt_discharge"].forEach(function (f) {
          $("p_" + f).value = inStr(num(r[f]));
        });
        live();
      } else { view = "mese"; curMonth = last; render(); }
    });
  }).catch(function () { }).then(function () { b.disabled = false; });
});

/* ---------------------------------------------------------------
   i dispositivi
   --------------------------------------------------------------- */
var dEdit = [];
$("devBtn").addEventListener("click", function () {
  dEdit = devs.map(function (d) { return Object.assign({}, d); });
  drawDevs(); $("dModal").hidden = false;
});
$("dX").addEventListener("click", function () { $("dModal").hidden = true; });
$("dCanc").addEventListener("click", function () { $("dModal").hidden = true; });
function drawDevs() {
  $("dList").innerHTML = dEdit.map(function (d, i) {
    return '<div class="mdev' + (d.active ? '' : ' off') + '">'
      + '<input type="text" data-i="' + i + '" data-f="name" value="' + esc(d.name) + '" placeholder="Nome">'
      + '<select data-i="' + i + '" data-f="category">'
      + ["clima", "acqua", "elettro"].map(function (c) { return '<option value="' + c + '"' + (d.category === c ? ' selected' : '') + '>' + (c === "clima" ? "Clima" : c === "acqua" ? "Acqua calda" : "Elettrodomestici") + '</option>'; }).join("")
      + '</select><button type="button" data-t="' + i + '" title="' + (d.active ? 'Metti in pausa' : 'Riattiva') + '">' + (d.active ? '⏸' : '▶') + '</button></div>';
  }).join("");
  document.querySelectorAll("#dList [data-f]").forEach(function (el) {
    el.addEventListener("input", function () { dEdit[+el.dataset.i][el.dataset.f] = el.value; });
  });
  document.querySelectorAll("#dList [data-t]").forEach(function (el) {
    el.addEventListener("click", function () { var d = dEdit[+el.dataset.t]; d.active = !d.active; drawDevs(); });
  });
}
$("dAdd").addEventListener("click", function () {
  var mx = dEdit.reduce(function (a, d) { return Math.max(a, d.sort || 0); }, 0);
  dEdit.push({ name: "", category: "elettro", active: true, sort: mx + 10 });
  drawDevs();
  var ins = document.querySelectorAll("#dList input"); ins[ins.length - 1].focus();
});
$("dSave").addEventListener("click", function () {
  var ex = [], nw = [];
  dEdit.forEach(function (d) {
    var name = String(d.name || "").trim(); if (!name) return;
    var o = { name: name, category: d.category, active: !!d.active, sort: d.sort || 0 };
    if (d.id) { o.id = d.id; ex.push(o); } else nw.push(o);
  });
  var b = $("dSave"); b.disabled = true;
  var p1 = ex.length ? guard(sb.from("energy_devices").upsert(ex), "dispositivi") : Promise.resolve();
  p1.then(function () {
    return nw.length ? guard(sb.from("energy_devices").insert(nw), "nuovi dispositivi") : null;
  }).then(function () {
    toast("Dispositivi salvati"); $("dModal").hidden = true;
    return load();
  }).catch(function () { }).then(function () { b.disabled = false; });
});

/* chiusura delle finestre toccando fuori */
["mModal", "iModal", "dModal"].forEach(function (id) {
  $(id).addEventListener("click", function (e) { if (e.target === $(id) && id !== "mModal") $(id).hidden = true; });
});

requireAuth().then(load);
