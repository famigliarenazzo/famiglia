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

/* Pagina e script devono essere della stessa versione. Se il browser ha
   in memoria una pagina vecchia, lo script nuovo non trova i suoi
   pulsanti e si fermerebbe prima di leggere i dati: invece ricarico la
   pagina una volta, scavalcando la memoria. */
if (!document.getElementById("billBtn") || !document.getElementById("yModal")) {
  var giaRicaricata = false;
  try { giaRicaricata = sessionStorage.getItem("energiaReload") === "1"; sessionStorage.setItem("energiaReload", "1"); } catch (e) { }
  if (!giaRicaricata) location.replace(location.pathname + "?r=" + Date.now());
  else document.getElementById("body").innerHTML = '<div class="pane"><h3>La pagina è a metà fra due versioni</h3><p class="lead" style="margin:0">Controlla di aver caricato online sia <b>energia.html</b> sia <b>energia.js</b>, poi chiudi e riapri la pagina.</p></div>';
  throw new Error("energia.html e energia.js di versioni diverse");
}
try { sessionStorage.removeItem("energiaReload"); } catch (e) { }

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
var bills = [];       // energy_bills
var billAlloc = {};   // "2026-11" → la parte di bollette che cade in quel mese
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
function devById(id) { return devs.filter(function (x) { return x.id === id; })[0] || null; }
function devCat(id) {
  var d = devById(id);
  return d ? d.category : "elettro";
}
function hasDevices(r) {
  var d = r && r.devices || {};
  return Object.keys(d).some(function (k) { return d[k] != null && d[k] !== ""; });
}
/* Prima la torta si mostrava solo nei mesi con almeno un dispositivo.
   Adesso basta il consumo totale: quello che i dispositivi non coprono
   finisce in «Altro e non misurato», e la torta lo dice (split). */
function hasCons(r) { return !!r && num(r.consumption) != null; }

function catsOf(r) {
  var c = { clima: 0, acqua: 0, elettro: 0 }, d = r.devices || {};
  Object.keys(d).forEach(function (id) {
    var v = num(d[id]); if (v == null) return;
    c[devCat(id)] += v;
  });
  return c;
}

/* ---------------------------------------------------------------
   i consumi annuali, la zona, «misurato dal»  (schema15)
   ---------------------------------------------------------------
   devYears: { 2024: { "<id dispositivo>": { id, kwh } } }
   Il totale di un dispositivo in un anno è il valore annuale se c'è,
   altrimenti la somma dei mesi. Nelle viste del mese contano solo i
   mensili. */
var devYears = {};
var dyMissing = false;      // manca la tabella energy_device_years
var devColsMissing = false; // mancano zone e measured_from in energy_devices
var firstSeen = {};         // id → primo mese con un dato, se «misurato dal» è vuoto

function mVal(r, id) { return r ? num((r.devices || {})[id]) : null; }
function annualOf(y, id) { var o = devYears[y] && devYears[y][id]; return o ? num(o.kwh) : null; }
function isInt(d) { return d && d.zone === "interrato"; }

/* Da quando un dispositivo è misurato: «Misurato dal» se scritto,
   altrimenti il primo mese in cui ha un dato. */
function devStart(d) {
  if (!d) return null;
  if (d.measured_from) return mKey(d.measured_from);
  return firstSeen[d.id] || null;
}
function computeFirstSeen() {
  firstSeen = {};
  rows.forEach(function (r) {
    var k = mKey(r.month), d = r.devices || {};
    Object.keys(d).forEach(function (id) {
      if (num(d[id]) == null) return;
      if (!firstSeen[id] || k < firstSeen[id]) firstSeen[id] = k;
    });
  });
  Object.keys(devYears).forEach(function (y) {
    Object.keys(devYears[y]).forEach(function (id) {
      var k = y + "-01";
      if (!firstSeen[id] || k < firstSeen[id]) firstSeen[id] = k;
    });
  });
}

/* Un dispositivo in un anno. yrows sono i mesi di quell'anno che fanno
   parte del periodo mostrato.
   Coperto vuol dire: c'è il totale annuale, oppure è misurato da prima
   del primo di quei mesi e ha il valore di tutti. Un dispositivo che
   comincia a dicembre non copre l'anno: gennaio–novembre sono in «Altro». */
function yearInfo(d, y, yrows) {
  var sum = 0, n = 0, ks = yrows.map(function (r) { return mKey(r.month); }).sort();
  yrows.forEach(function (r) { var v = mVal(r, d.id); if (v != null) { sum += v; n++; } });
  var a = annualOf(y, d.id), st = devStart(d);
  var o = { months: n ? sum : null, n: n, annual: a };
  o.total = a != null ? a : (n ? sum : null);
  o.src = a != null ? "annuale" : n === 12 ? "da 12 mesi" : n ? "da " + n + (n === 1 ? " mese" : " mesi") : "";
  o.covered = a != null || (!!st && ks.length > 0 && st <= ks[0] && n === ks.length);
  /* l'avviso ha senso solo se i mesi ci sono tutti: un annuale contro
     un mese solo differisce per forza */
  if (a != null && n && n === ks.length && Math.abs(a - sum) > 0.05 * Math.max(Math.abs(a), Math.abs(sum))) {
    o.warn = y + ": annuale " + fk(a, 0) + " kWh, dai mesi " + fk(sum, 0) + " kWh (" + n + (n === 1 ? " mese" : " mesi") + ")";
  }
  return o;
}

/* Il cuore della torta. mode "mese": un'unità per mese, solo mensili.
   mode "anno": un'unità per anno, con i totali annui (vista Anno e
   «Dal lancio», che è la somma dei totali annui).
   Restituisce le fette, i kWh per dispositivo, e chi è coperto. */
function split(list, mode) {
  var o = { cat: { clima: 0, acqua: 0, elettro: 0, altro: 0 }, dev: {}, src: {}, warn: [],
    clInt: 0, over: [], nUnits: 0, consMissing: [], cov: {}, hidden: {}, partial: false, anyCov: false };
  var units = [];
  if (mode === "mese") list.forEach(function (r) { units.push({ lab: mKey(r.month), rows: [r] }); });
  else {
    var by = {};
    list.forEach(function (r) {
      var y = mKey(r.month).slice(0, 4);
      if (!by[y]) { by[y] = { lab: y, y: +y, rows: [] }; units.push(by[y]); }
      by[y].rows.push(r);
    });
  }
  var covAll = {}, srcs = {};
  devs.forEach(function (d) { if (d.active) covAll[d.id] = true; });
  units.forEach(function (u) {
    var cr = u.rows.filter(hasCons);
    if (!cr.length) return;    // senza il consumo totale non si sa quanto è «Altro»
    if (mode !== "mese" && cr.length < u.rows.length) {
      u.rows.forEach(function (r) { if (!hasCons(r)) o.consMissing.push(mKey(r.month)); });
    }
    var cons = cr.reduce(function (a, r) { return a + num(r.consumption); }, 0), tracked = 0;
    o.nUnits++;
    devs.forEach(function (d) {
      var v, cov;
      if (mode === "mese") {
        var k = u.lab, st = devStart(d);
        v = mVal(u.rows[0], d.id);
        cov = v != null && !!st && k >= st;
      } else {
        var yi = yearInfo(d, u.y, u.rows);
        v = yi.total; cov = yi.covered;
        /* su un anno solo: «da 12 mesi», «da 7 mesi», «annuale»; su più
           anni dico solo quali sono annuali, se ce ne sono */
        if (yi.src && (units.length === 1 || yi.annual != null)) (srcs[d.id] || (srcs[d.id] = [])).push(units.length > 1 ? "annuale " + u.lab : yi.src);
        if (yi.warn) o.warn.push(d.name + " · " + yi.warn);
      }
      if (v != null) {
        o.dev[d.id] = (o.dev[d.id] || 0) + v;
        o.cat[d.category] += v; tracked += v;
        if (d.category === "clima" && isInt(d)) o.clInt += v;
      }
      if (d.active && !cov) covAll[d.id] = false;
    });
    var altro = cons - tracked;
    if (altro < -0.05) o.over.push(u.lab);
    o.cat.altro += Math.max(0, altro);
  });
  o.src = srcs;
  /* copertura per categoria, solo fra i dispositivi attivi */
  ["clima", "acqua", "elettro"].forEach(function (c) {
    var act = devs.filter(function (d) { return d.active && d.category === c; });
    var ok = act.filter(function (d) { return o.nUnits && covAll[d.id]; });
    o.cov[c] = { n: act.length, ok: ok.length, miss: act.filter(function (d) { return !(o.nUnits && covAll[d.id]); }).map(function (d) { return d.name; }) };
    if (ok.length < act.length) o.partial = true;
    if (ok.length) o.anyCov = true;
    /* una categoria senza nessun dispositivo coperto non è una fetta:
       quello che ha misurato a pezzi va con il resto non misurato */
    if (act.length && !ok.length) {
      o.hidden[c] = true;
      o.cat.altro += o.cat[c];
      if (c === "clima") o.clInt = 0;
    }
  });
  return o;
}

/* Una bolletta copre un periodo, non un mese: la divido fra i mesi
   che tocca, in proporzione ai giorni. Una bimestrale dal 1/11 al 31/12
   va metà a novembre e metà a dicembre; una dal 15/1 al 14/2 quasi
   metà e metà. Così la spesa di un mese è sempre la sua. */
function dayNum(d) { var p = String(d).slice(0, 10).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
/* ---------------------------------------------------------------
   il prezzo dell'energia: costo medio e prezzo variabile
   ---------------------------------------------------------------
   Una bolletta = quota fissa (potenza, commercializzazione: ~20 €/mese,
   che si pagano anche a consumo zero) + prezzo × kWh. Dividere tutto per
   i kWh da' il COSTO MEDIO, che d'inverno e' sensato, ma d'estate, con
   3 kWh presi dalla rete, diventa 7-12 €/kWh. E il risparmio del
   fotovoltaico calcolato con quel prezzo arrivava a migliaia di euro
   in un mese.

   Quello che il sole fa risparmiare e' solo la parte che cresce coi kWh:
   il PREZZO VARIABILE. Lo ricavo fornitore per fornitore con una retta
   sulle sue bollette (importo al mese = quota fissa + prezzo × kWh al
   mese, le bimestrali riportate al mese): la pendenza e' il prezzo.
   Se un fornitore ha troppe poche bollette per una retta credibile, uso
   la media dei mesi con almeno 100 kWh, e se manca anche quella il
   prezzo del fornitore piu' vicino nel tempo. */
var supPrice = {};            // nome fornitore → { vp, fixed, n, method, from, to }
var MIN_KWH_COSTO = 50;       // sotto questi kWh nel mese il costo medio non vuol dire niente
function supKey(b) { return String(b && b.supplier || "").trim() || "Fornitore non indicato"; }
function billMonths(b) { return (dayNum(b.period_to) - dayNum(b.period_from) + 1) / 30.4375; }
function fitLine(pts) {
  /* minimi quadrati: y = a + b x */
  if (pts.length < 4) return null;
  var n = pts.length, mx = 0, my = 0, minx = Infinity, maxx = -Infinity;
  pts.forEach(function (p) { mx += p[0]; my += p[1]; minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); });
  mx /= n; my /= n;
  /* servono mesi con consumi diversi: con tutti i punti vicini la retta e' a caso */
  if (maxx - minx < 80) return null;
  var sxx = 0, sxy = 0;
  pts.forEach(function (p) { sxx += (p[0] - mx) * (p[0] - mx); sxy += (p[0] - mx) * (p[1] - my); });
  if (!sxx) return null;
  var b = sxy / sxx;
  return { b: b, a: my - b * mx };
}
function computePrices() {
  var g = {};
  bills.forEach(function (b) {
    var k = supKey(b), x = g[k] || (g[k] = { name: k, pts: [], n: 0, from: b.period_from, to: b.period_to });
    x.n++;
    if (String(b.period_from) < String(x.from)) x.from = b.period_from;
    if (String(b.period_to) > String(x.to)) x.to = b.period_to;
    var kwh = num(b.kwh), eur = num(b.amount_eur), mo = billMonths(b);
    if (kwh != null && eur != null && mo > 0) x.pts.push([kwh / mo, eur / mo, mo]);
  });
  var ks = Object.keys(g);
  ks.forEach(function (k) {
    var x = g[k], f = fitLine(x.pts);
    if (f && f.b >= 0.05 && f.b <= 0.8 && f.a > -15 && f.a < 120) {
      x.vp = f.b; x.fixed = f.a; x.method = "retta";
    } else {
      /* la media include le quote fisse, quindi sovrastima: la uso solo
         con almeno tre mesi pieni (100 kWh o piu'), dove pesano poco */
      var se = 0, sk = 0, nb = 0;
      x.pts.forEach(function (p) { if (p[0] >= 100) { se += p[1] * p[2]; sk += p[0] * p[2]; nb++; } });
      if (nb >= 3) { x.vp = se / sk; x.method = "media"; }
    }
  });
  /* chi non ha un prezzo suo prende quello del fornitore piu' vicino nel tempo */
  var withP = ks.filter(function (k) { return g[k].vp != null; });
  ks.forEach(function (k) {
    var x = g[k]; if (x.vp != null) return;
    var mid = (dayNum(x.from) + dayNum(x.to)) / 2, best = null, bd = Infinity;
    withP.forEach(function (o) {
      var d = Math.abs((dayNum(g[o].from) + dayNum(g[o].to)) / 2 - mid);
      if (d < bd) { bd = d; best = o; }
    });
    if (best) { x.vp = g[best].vp; x.method = "vicino"; x.like = best; }
  });
  supPrice = g;
}
function vpOfBill(b) { var x = supPrice[supKey(b)]; return x && x.vp != null ? x.vp : null; }

function computeAlloc() {
  computePrices();
  billAlloc = {};
  bills.forEach(function (b) {
    var a0 = dayNum(b.period_from), a1 = dayNum(b.period_to), tot = a1 - a0 + 1;
    if (!(tot > 0)) return;
    var eur = num(b.amount_eur) || 0, kwh = num(b.kwh), tv = tvOf(b), vp = vpOfBill(b);
    for (var k = mKey(b.period_from); k <= mKey(b.period_to); k = mAdd(k, 1)) {
      var m0 = dayNum(k + "-01"), m1 = dayNum(mAdd(k, 1) + "-01") - 1;
      var days = Math.min(a1, m1) - Math.max(a0, m0) + 1;
      if (days <= 0) continue;
      var f = days / tot, x = billAlloc[k] || (billAlloc[k] = { eur: 0, tv: 0, eurK: 0, kwh: 0, eurNoK: 0, ids: [], days: 0, vS: 0, vW: 0 });
      /* il canone non è energia: sta in tv e non entra mai in eur,
         quindi €/kWh, grafici e confronti restano sul costo della luce */
      x.eur += eur * f; x.tv += tv * f; x.ids.push(b.id); x.days += days;
      if (vp != null) { x.vS += vp * eur * f; x.vW += eur * f; }
      if (kwh != null) { x.eurK += eur * f; x.kwh += kwh * f; } else x.eurNoK += eur * f;
    }
  });
}
/* il prezzo del kWh di un mese: dai kWh fatturati se ci sono, altrimenti
   dal prelievo dalla rete letto dall'inverter */
/* La base del costo medio di un mese: euro e kWh. I kWh sono quelli
   fatturati; dove una bolletta non li dice, uso il prelievo dalla rete
   letto dall'inverter per la sua parte. */
function costBasis(k) {
  var a = billAlloc[k]; if (!a) return null;
  if (a.kwh > 0 && !a.eurNoK) return { eur: a.eurK, kwh: a.kwh };
  var r = rowOf(k), imp = r ? num(r.grid_import) : null;
  if (imp != null && a.eur) return { eur: a.eur, kwh: a.kwh + imp * a.eurNoK / a.eur };
  if (a.kwh > 0) return { eur: a.eurK, kwh: a.kwh };
  return null;
}
/* costo medio tutto compreso: niente sotto i 50 kWh, dove le quote
   fisse divise per pochi kWh danno numeri senza senso */
function avgCostOf(k) {
  var c = costBasis(k);
  return c && c.kwh >= MIN_KWH_COSTO ? c.eur / c.kwh : null;
}
/* il prezzo variabile del mese: quello del fornitore (o dei fornitori,
   pesati per la loro parte, se due bollette si dividono il mese) */
function varPriceOf(k) { var a = billAlloc[k]; return a && a.vW ? a.vS / a.vW : null; }
function monthsOfYear(y) { var o = []; for (var m = 1; m <= 12; m++) o.push(y + "-" + String(m).padStart(2, "0")); return o; }

/* I conti di un periodo. list sono i mesi con i dati dell'inverter e dei
   dispositivi; keys sono i mesi da guardare per le bollette (che possono
   esserci anche dove il report manca). */
function agg(list, keys, mode) {
  keys = keys || list.map(function (r) { return mKey(r.month); });
  mode = mode || "mese";
  var s = { n: list.length, has: {}, mode: mode, fv: 0, fvBase: 0,
    billEur: 0, billTv: 0, billKwh: 0, nBill: 0, pEur: 0, pKwh: 0, vS: 0, vW: 0, saved: 0, nSaved: 0, keys: keys };
  PV_KEYS.forEach(function (k) { s[k] = 0; });
  list.forEach(function (r) {
    PV_KEYS.forEach(function (k) {
      var v = num(r[k]); if (v == null) return;
      if (k === "peak_kw") s[k] = Math.max(s[k], v); else s[k] += v;
      s.has[k] = true;
    });
    var cons = num(r.consumption), imp = num(r.grid_import);
    if (cons != null && imp != null) { s.fv += Math.max(0, cons - imp); s.fvBase += cons; }
  });
  /* le fette e i dispositivi: vedi split() */
  var sp = split(list, mode);
  s.cat = sp.cat; s.dev = sp.dev; s.devSrc = sp.src; s.devWarn = sp.warn; s.clInt = sp.clInt;
  s.over = sp.over; s.nComplete = sp.nUnits; s.consMissing = sp.consMissing;
  s.cov = sp.cov; s.hidden = sp.hidden; s.partial = sp.partial; s.anyCov = sp.anyCov;
  keys.forEach(function (k) {
    var a = billAlloc[k]; if (!a) return;
    s.billEur += a.eur; s.billTv += a.tv; s.billKwh += a.kwh; s.nBill++;
    var cb = costBasis(k);
    if (cb) { s.pEur += cb.eur; s.pKwh += cb.kwh; }
    var vp = varPriceOf(k);
    if (vp != null) { s.vS += vp * a.eur; s.vW += a.eur; }
    /* il risparmio: i kWh arrivati dal sole per il prezzo VARIABILE di
       quel mese. Le quote fisse si pagano lo stesso, il sole non le tocca. */
    var r = rowOf(k), cons = r ? num(r.consumption) : null, imp = r ? num(r.grid_import) : null;
    if (vp != null && cons != null && imp != null) { s.saved += Math.max(0, cons - imp) * vp; s.nSaved++; }
  });
  PV_KEYS.forEach(function (k) { if (!s.has[k]) s[k] = null; });
  s.eurKwh = s.pKwh >= MIN_KWH_COSTO ? s.pEur / s.pKwh : null;   // costo medio, tutto compreso
  s.varPrice = s.vW ? s.vS / s.vW : null;                         // prezzo variabile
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

/* il piano interrato: rosso scuro, ben distinto dall'arancio del clima */
var COL_INT = "#A3261E";

function slicePath(a, da, col, title) {
  if (da >= 359.99) return '<circle cx="100" cy="100" r="96" fill="' + col + '"><title>' + title + '</title></circle>';
  var p0 = pt(a, 96), p1 = pt(a + da, 96);
  return '<path fill="' + col + '" d="M100 100 L' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2)
    + ' A96 96 0 ' + (da > 180 ? 1 : 0) + ' 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) + ' Z"><title>'
    + title + '</title></path>';
}
/* vals: i kWh per categoria (le categorie nascoste sono già dentro
   «altro» e qui arrivano a 0). sub: i kWh clima del piano interrato,
   disegnati dentro lo spicchio clima, attaccati al suo bordo iniziale:
   lo spicchio clima resta largo uguale, il sotto-spicchio ne è una parte. */
function pie(vals, sub) {
  var tot = CAT_ORD.reduce(function (a, k) { return a + (vals[k] || 0); }, 0);
  var s = '<svg viewBox="0 0 200 200">';
  if (!tot) return s + '<circle cx="100" cy="100" r="96" fill="var(--paper-soft)"/></svg>';
  var a = 0;
  CAT_ORD.forEach(function (k) {
    var v = vals[k] || 0; if (!v) return;
    var da = v / tot * 360;
    s += slicePath(a, da, CATS[k].col, esc(k === "altro" && vals.__partial ? "Altro e non misurato" : CATS[k].nome) + ': ' + fk(v) + ' kWh');
    if (k === "clima" && sub > 0) {
      var ds = Math.min(da, sub / tot * 360);
      s += slicePath(a, ds, COL_INT, 'di cui piano interrato: ' + fk(sub) + ' kWh').replace('<path ', '<path class="sub" ');
    }
    a += da;
  });
  return s + "</svg>";
}

/* le fette da disegnare: senza le categorie che non hanno nessun
   dispositivo coperto (i loro kWh sono già in «altro») */
function pieVals(s) {
  var v = {};
  CAT_ORD.forEach(function (k) { v[k] = s.hidden && s.hidden[k] ? 0 : s.cat[k]; });
  v.__partial = !!s.partial;
  return v;
}
function unitLab(u) { return /^\d{4}$/.test(u) ? "nel " + u : "in " + mLong(u).toLowerCase(); }

function piePane(s, nMesi) {
  var h = '<div class="pane"><h3>Dove vanno i kWh</h3>';
  if (!s.nComplete) {
    h += '<p class="lead">La torta ha bisogno del consumo totale della casa, dal report del fotovoltaico.</p>';
    h += '<div class="pie">' + pie({}) + '<div class="leg"><div class="infobox">In questo periodo manca il consumo totale.</div></div></div>';
    return h + '</div>';
  }
  var pv = pieVals(s), tot = CAT_ORD.reduce(function (a, k) { return a + pv[k]; }, 0);
  var withCons = s.mode === "mese" ? s.nComplete : null;
  h += '<p class="lead">' + fk(tot) + ' kWh consumati'
    + (withCons != null && nMesi > 1 ? ' · ' + withCons + (withCons === 1 ? ' mese' : ' mesi') + ' col consumo totale'
      + (withCons < nMesi ? ' su ' + nMesi : '') : '') + '.</p>';
  h += '<div class="pie">' + pie(pv, s.clInt) + '<div class="leg">';
  CAT_ORD.forEach(function (k) {
    if (k !== "altro" && s.hidden[k]) return;
    var nome = CATS[k].nome, sub = CATS[k].sub;
    if (k === "altro" && s.partial) { nome = "Altro e non misurato"; sub = "comprende anche i dispositivi non ancora misurati in questo periodo"; }
    h += '<div class="lg"><span class="sw" style="background:' + CATS[k].col + '"></span>'
      + '<span class="n">' + esc(nome) + '<small>' + esc(sub) + '</small></span>'
      + '<span class="k">' + fk(pv[k]) + ' kWh</span><span class="pc">' + fp(pv[k], tot, 1) + '</span></div>';
    if (k === "clima" && s.clInt > 0.004) {
      var names = devs.filter(function (d) { return d.category === "clima" && isInt(d) && s.dev[d.id] != null; })
        .map(function (d) { return d.name.replace(/^condizionatore\s+/i, ""); });
      h += '<div class="lg sublg"><span class="sw dot" style="background:' + COL_INT + '"></span>'
        + '<span class="n">di cui piano interrato' + (names.length ? ' (' + esc(names.join(" + ")) + ')' : '')
        + '<small>' + fp(s.clInt, pv.clima, 1) + ' del clima · ' + fp(s.clInt, tot, 1) + ' del totale</small></span>'
        + '<span class="k">' + fk(s.clInt) + ' kWh</span><span class="pc">' + fp(s.clInt, tot, 1) + '</span></div>'
        + '<div class="intnote">Il piano interrato non è isolato: senza riscaldarlo il consumo per il clima scenderebbe di ' + fk(s.clInt) + ' kWh.</div>';
    }
  });
  h += '</div></div>';
  /* chi non è coperto in questo periodo */
  var inc = ["clima", "acqua", "elettro"].filter(function (c) { return s.cov[c] && s.cov[c].ok < s.cov[c].n; });
  if (inc.length) {
    h += '<div class="covbox">' + inc.map(function (c) {
      var cv = s.cov[c];
      return '<details><summary><span class="sw" style="background:' + CATS[c].col + '"></span>' + esc(CATS[c].nome) + ': '
        + (cv.n === 1 ? 'non misurato' : 'misurati ' + cv.ok + ' su ' + cv.n)
        + ' in questo periodo</summary><div>Mancano: ' + esc(cv.miss.join(", ")) + '. I loro kWh sono dentro «Altro e non misurato».</div></details>';
    }).join("") + '</div>';
  }
  if (s.consMissing && s.consMissing.length) {
    h += '<div class="warnbox">⚠️ Manca il consumo totale di ' + s.consMissing.map(function (k) { return mLong(k).toLowerCase(); }).join(", ")
      + ': i dispositivi contano l\'anno intero, il consumo no, quindi «Altro» è sottostimato.</div>';
  }
  if (s.over.length) {
    h += '<div class="warnbox">⚠️ ' + s.over.map(unitLab).join(", ").replace(/^./, function (c) { return c.toUpperCase(); }) + ' i dispositivi misurati sommano più del consumo totale della casa: «Altro» è stato messo a zero. Di solito è un kWh scritto male, o le prese contano un periodo diverso da quello dell\'inverter.</div>';
  }
  return h + '</div>';
}

function devPane(s, year) {
  var ids = Object.keys(s.dev);
  var yBtn = year != null ? '<div style="margin-top:10px"><button class="btn-ghost" data-years="' + year + '">📅 Consumi dell\'anno ' + year + '</button></div>' : '';
  if (!ids.length) return '<div class="pane"><h3>I dispositivi</h3><p class="lead">Nessun consumo dei dispositivi per questo periodo.</p>' + yBtn + '</div>';
  var max = Math.max.apply(null, ids.map(function (i) { return s.dev[i]; })) || 1;
  var h = '<div class="pane"><h3>I dispositivi</h3><p class="lead">Quello che le prese hanno misurato, dal più goloso.'
    + (s.mode === "anno" ? ' Su un anno vale il totale annuale, se l\'hai scritto, altrimenti la somma dei mesi.' : '') + '</p>';
  if (s.devWarn && s.devWarn.length) {
    h += '<div class="softwarn">' + s.devWarn.map(function (w) { return '<div>⚠ ' + esc(w) + '</div>'; }).join("") + '</div>';
  }
  ["clima", "acqua", "elettro"].forEach(function (c) {
    var list = devs.filter(function (d) { return d.category === c && s.dev[d.id] != null; })
      .sort(function (a, b) { return s.dev[b.id] - s.dev[a.id]; });
    if (!list.length) return;
    var sub = list.reduce(function (a, d) { return a + s.dev[d.id]; }, 0);
    h += '<div class="dg"><h4><span class="sw" style="background:' + CATS[c].col + '"></span>' + esc(CATS[c].nome)
      + '<span style="margin-left:auto">' + fk(sub) + ' kWh</span></h4>';
    list.forEach(function (d) {
      var v = s.dev[d.id], src = s.devSrc && s.devSrc[d.id];
      var miss = s.cov[c] && s.cov[c].miss.indexOf(d.name) >= 0;
      var tags = [];
      if (isInt(d)) tags.push("piano interrato");
      if (src && src.length) tags.push(src.join(" · "));
      if (miss && d.active) tags.push("non misurato tutto il periodo");
      h += '<div class="dr' + (v ? '' : ' z') + '"><span>' + esc(d.name) + (tags.length ? '<small>' + esc(tags.join(" · ")) + '</small>' : '') + '</span>'
        + '<span class="b"><i style="width:' + (Math.max(0, v) / max * 100).toFixed(1) + '%;background:' + (isInt(d) && c === "clima" ? COL_INT : CATS[c].col) + '"></i></span>'
        + '<span class="k">' + fk(v) + '</span></div>';
    });
    h += '</div>';
  });
  return h + yBtn + '</div>';
}

/* «Dal lancio»: ogni dispositivo anno per anno. Un anno non coperto
   è «—», non 0: zero vorrebbe dire spento. */
function devYearsPane(list) {
  var ys = [];
  list.forEach(function (r) { var y = +mKey(r.month).slice(0, 4); if (ys.indexOf(y) < 0) ys.push(y); });
  if (!ys.length || !devs.length) return '';
  var h = '<div class="pane"><h3>I dispositivi anno per anno</h3><p class="lead">kWh dell\'anno: il totale annuale se c\'è (in corsivo), altrimenti la somma dei mesi. «—» vuol dire che quell\'anno il dispositivo non era misurato per intero.</p>'
    + '<div class="tw"><table class="st dy"><thead><tr><th>Dispositivo</th>' + ys.map(function (y) { return '<th>' + y + '</th>'; }).join("") + '</tr></thead><tbody>';
  ["clima", "acqua", "elettro"].forEach(function (c) {
    devs.filter(function (d) { return d.category === c; }).forEach(function (d) {
      var cells = ys.map(function (y) {
        var yi = yearInfo(d, y, list.filter(function (r) { return mKey(r.month).slice(0, 4) === String(y); }));
        if (!yi.covered || yi.total == null) return '<td class="g" title="' + esc(yi.n ? 'misurato solo ' + yi.n + (yi.n === 1 ? ' mese' : ' mesi') : 'non misurato') + '">—</td>';
        return '<td' + (yi.annual != null ? ' class="an" title="annuale"' : '') + '>' + fk(yi.total, 1) + '</td>';
      });
      if (!cells.some(function (x) { return x.indexOf(">—<") < 0; })) return;
      h += '<tr><td><span class="dot" style="background:' + (isInt(d) && c === "clima" ? COL_INT : CATS[c].col) + '"></span>' + esc(d.name) + '</td>' + cells.join("") + '</tr>';
    });
  });
  return h + '</tbody></table></div></div>';
}

/* «1–31 ago 2026», «1 nov – 31 dic 2024», «15 dic 2024 – 14 gen 2025» */
function perShort(a, b) {
  var p = String(a).slice(0, 10).split("-"), q = String(b).slice(0, 10).split("-");
  var ma = MESI_BREVI[+p[1]].toLowerCase(), mb = MESI_BREVI[+q[1]].toLowerCase();
  if (p[0] === q[0] && p[1] === q[1]) return +p[2] + "–" + +q[2] + " " + ma + " " + p[0];
  if (p[0] === q[0]) return +p[2] + " " + ma + " – " + +q[2] + " " + mb + " " + p[0];
  return +p[2] + " " + ma + " " + p[0] + " – " + +q[2] + " " + mb + " " + q[0];
}
/* Una bolletta, sempre con la stessa struttura, con o senza canone:
   1. il mese (o i mesi) e il totale pagato, a destra
   2. il periodo breve, il fornitore, i kWh
   3. energia + canone, costo medio e prezzo variabile
   4. i pulsanti */
function billRow(b, note, extraCls) {
  var e = num(b.amount_eur) || 0, k = num(b.kwh), tv = tvOf(b), mo = billMonths(b), vp = vpOfBill(b);
  var r2 = [perShort(b.period_from, b.period_to)];
  if (b.supplier) r2.push(esc(b.supplier));
  r2.push(k != null ? fk(k, 0) + ' kWh' : 'kWh non indicati');
  var r3 = [fmtEur(e) + ' energia' + (tv ? ' + ' + fmtEur(tv) + ' canone' : ', nessun canone')];
  /* il costo medio solo se i kWh, riportati al mese, sono almeno 50 */
  if (k != null && mo > 0 && k / mo >= MIN_KWH_COSTO) r3.push('costo medio ' + fk(e / k, 3) + ' €/kWh');
  if (vp != null) r3.push('variabile ' + fk(vp, 3));
  /* il controllo con l'inverter: l'icona, e il dettaglio al tocco */
  var c = billChk[b.id] || checkBill(b.kwh, b.period_from, b.period_to);
  var ct = c.st === "ok" ? "in linea con l'inverter" : c.st === "warn" ? "da controllare" : "non verificabile";
  return '<div class="bl' + (extraCls || '') + (c.st === "warn" ? ' bwarn' : '') + '">'
    + '<div class="b1"><b>' + perLab(b.period_from, b.period_to)
    + ' <button type="button" class="bchk ' + c.st + '" data-chk="' + b.id + '" title="' + ct + '" aria-label="' + ct + '">' + chkIcon(c) + '</button></b>'
    + '<span class="am">' + fmtEur(e + tv) + '</span></div>'
    + '<div class="b2">' + r2.join(' · ') + (b.notes ? ' · ' + esc(b.notes) : '') + '</div>'
    + '<div class="b3">' + r3.join(' · ') + '</div>'
    + '<div class="chkd ' + c.st + '" id="chk-' + b.id + '" hidden>' + esc(c.txt) + '</div>'
    + (note ? '<div class="b3">' + note + '</div>' : '')
    + '<div class="b4">' + (b.path ? '<button class="btn-ghost" data-bill-open="' + b.id + '">Apri</button>' : '')
    + '<button class="btn-ghost" data-bill-edit="' + b.id + '">Modifica</button></div>'
    + '</div>';
}

function billsIn(keys) {
  var set = {};
  keys.forEach(function (k) { (billAlloc[k] || { ids: [] }).ids.forEach(function (id) { set[id] = 1; }); });
  return bills.filter(function (b) { return set[b.id]; });
}
function billPane(s, mese) {
  var h = '<div class="pane"><h3>🧾 La bolletta</h3>';
  if (!s.nBill) return h + '<p class="lead" style="margin:0">Nessuna bolletta copre questo periodo. <a href="#" data-bulk="1" style="color:var(--rust);font-weight:700">Carica le bollette</a></p></div>';
  var risp = s.nSaved ? s.saved : null;
  h += '<div class="bill">'
    + '<div><div class="k">Energia' + (mese ? ' del mese' : '') + '</div><div class="v">' + fmtEur(s.billEur) + '</div></div>'
    + (s.billTv > 0.004 ? '<div><div class="k">Pagati, con il canone</div><div class="v">' + fmtEur(s.billEur + s.billTv) + '</div><div class="sub">di cui ' + fmtEur(s.billTv) + ' di canone RAI</div></div>' : '')
    + '<div><div class="k">kWh fatturati</div><div class="v">' + (s.billKwh ? fk(s.billKwh) : '—') + '</div></div>'
    + '<div><div class="k">Costo medio per kWh</div><div class="v">' + (s.eurKwh != null ? fk(s.eurKwh, 3) + ' €' : "—") + '</div><div class="sub">' + (s.eurKwh != null ? 'tutto compreso' : 'meno di ' + MIN_KWH_COSTO + ' kWh: non significativo') + '</div></div>'
    + '<div><div class="k">Prezzo variabile</div><div class="v">' + (s.varPrice != null ? fk(s.varPrice, 3) + ' €' : "—") + '</div><div class="sub">per ogni kWh in più</div></div>'
    + '<div><div class="k">Risparmiati dal sole ≈</div><div class="v">' + (risp != null ? fmtEur(risp) : "—") + '</div><div class="sub">col prezzo variabile</div></div>'
    + '</div>';
  if (mese) {
    var bs = billsIn([mese]);
    h += '<div class="blist">' + bs.map(function (b) {
      var whole = mKey(b.period_from) === mese && mKey(b.period_to) === mese;
      return billRow(b, whole ? '' : 'Copre ' + perShort(b.period_from, b.period_to) + ': a questo mese va la parte dei suoi giorni.');
    }).join("") + '</div>';
    h += '<div class="infobox">Il <b>costo medio</b> è tutta l\'energia della bolletta (quote fisse, oneri, IVA, senza canone RAI) divisa per i kWh fatturati: sotto i ' + MIN_KWH_COSTO + ' kWh non lo mostro, perché le quote fisse divise per pochi kWh danno numeri assurdi. Il <b>prezzo variabile</b> è quanto costa ogni kWh in più, ricavato dalle bollette del fornitore. Il risparmio è una stima: i kWh arrivati dal fotovoltaico, pagati al prezzo variabile.</div>';
  } else {
    h += '<div class="infobox">' + s.nBill + (s.nBill === 1 ? ' mese coperto' : ' mesi coperti') + ' dalle bollette. Il risparmio è una stima: i kWh arrivati dal fotovoltaico, pagati al prezzo variabile di ogni mese'
      + (s.nSaved < s.nBill ? ' (solo i ' + s.nSaved + ' mesi che hanno anche il report)' : '') + '. Il dettaglio della spesa è nella vista <a href="#" data-view="spesa" style="color:var(--rust);font-weight:700">Spesa</a>.</div>';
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
    + '<div class="s">' + (s.eurKwh != null ? 'costo medio ' + fk(s.eurKwh, 3) + ' €/kWh' : '&nbsp;') + '</div></div>'
    + '</div>';
}

/* La larghezza vera del riquadro di un grafico. Prima ogni grafico era
   disegnato largo 720 e rimpicciolito dal browser: su telefono le scritte
   arrivavano a 5 px. Ora lo disegno alla misura in cui verra' mostrato,
   cosi' 11 px restano 11 px. Sopra gli 820 px i riquadri sono due per
   riga (.two), sotto sono a tutta larghezza. */
function chartW(full) {
  var cw = ($("body") && $("body").clientWidth) || 720;
  var w = cw > 820 && !full ? (cw - 18) / 2 : cw;
  return Math.max(260, Math.min(full ? 1100 : 720, Math.round(w - 38)));   // 38 = padding e bordo del riquadro
}
function chartH(W, big) { return W < 480 ? Math.round(big * 0.86) : big; }
/* le etichette dei mesi: «Gen» se c'e' posto, «G» se no */
function xLab(lab, room) { return room < 30 && /^[A-Za-z]{3}$/.test(lab) ? lab.charAt(0) : lab; }
var lastChartW = 0;
window.addEventListener("resize", function () {
  clearTimeout(window.__chartT);
  window.__chartT = setTimeout(function () {
    if (view !== "mese" && Math.abs(chartW() - lastChartW) > 20) render();
  }, 200);
});

/* barre impilate per mese (o per anno) */
function stacked(items, keys, cols, opt) {
  opt = opt || {};
  var W = chartW(), H = chartH(W, 250), L = 46, B = 26, T = 10, Rr = 8;
  lastChartW = W;
  var max = 0;
  items.forEach(function (it) {
    var t = keys.reduce(function (a, k) { return a + (it.v[k] || 0); }, 0);
    max = Math.max(max, t, opt.line ? (it.line || 0) : 0);
  });
  /* niente da disegnare: meglio dirlo che mostrare un asse da 0 a 1 */
  if (!max) return '<p class="lead" style="margin:6px 0 0">Nessun dato del fotovoltaico in questo periodo.</p>';
  var step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step;
  if (nice / step <= 2) step /= 2;
  nice = Math.ceil(max / step) * step;
  var ph = H - B - T, pw = W - L - Rr, bw = pw / items.length;
  var y = function (v) { return T + ph - v / nice * ph; };
  var s = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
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
    s += '<text class="lbl" x="' + (L + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(xLab(it.lab, bw)) + '</text>';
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
  /* un periodo senza nessun dispositivo coperto resta «non suddiviso» */
  var cat = items.map(function (it) {
    var pv = pieVals(it.s);
    return { lab: it.lab, v: it.s.nComplete && it.s.anyCov ? { clima: pv.clima, acqua: pv.acqua, elettro: pv.elettro, altro: pv.altro } : { nd: it.s.consumption || 0 } };
  });
  var fv = items.map(function (it) {
    var c = it.s.consumption || 0, g = it.s.grid_import || 0;
    return { lab: it.lab, v: { fv: Math.max(0, c - g), rete: g }, line: it.s.pv_yield };
  });
  return '<div class="two">'
    + '<div class="pane"><h3>I consumi, fetta per fetta</h3><p class="lead">I periodi senza nessun dispositivo misurato restano grigi chiari: il totale c\'è, la divisione no.</p>'
    + stacked(cat, ["clima", "acqua", "elettro", "altro", "nd"], [CATS.clima.col, CATS.acqua.col, CATS.elettro.col, CATS.altro.col, "#DDCDAC"],
      { names: ["Clima", "Acqua calda", "Elettrodomestici", items.some(function (it) { return it.s.partial; }) ? "Altro e non misurato" : "Altro", "Non suddiviso"] }) + '</div>'
    + '<div class="pane"><h3>Sole e rete</h3><p class="lead">Da dove è arrivata l\'energia consumata, e quanta ne hanno prodotta i pannelli.</p>'
    + stacked(fv, ["fv", "rete"], [G.fv, G.grid], { names: ["Da FV", "Da rete"], line: true, lineName: "Prodotti" }) + '</div>'
    + '</div>';
}

/* la tabella con tutte le statistiche, una riga per periodo */
function tablePane(titolo, items, totS) {
  function cells(s) {
    var c = s.consumption, g = s.grid_import;
    var fv = c != null && g != null ? Math.max(0, c - g) : null;
    var pv = pieVals(s);
    var x = function (k) { return s.nComplete && s.anyCov && !(s.hidden && s.hidden[k]) ? fk(pv[k]) : '<span class="g">—</span>'; };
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
    + '<th>Energia</th><th>Costo medio<br>€/kWh</th></tr></thead><tbody>';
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
  var ks = rows.map(function (r) { return mKey(r.month); }).concat(Object.keys(billAlloc)).sort();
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
      opts += '<option value="' + k + '"' + (k === curMonth ? " selected" : "") + '>' + mLong(k) + (rowOf(k) || billAlloc[k] ? "" : " · vuoto") + '</option>';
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
  } else if (view === "spesa") {
    var bk = Object.keys(billAlloc).sort();
    h = '<span></span><div class="lab">' + (bk.length ? 'Da ' + mLab(bk[0]) + ' a ' + mLab(bk[bk.length - 1]) : 'La spesa') + '</div><span></span>';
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
    if (!r && !billAlloc[curMonth]) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">🔌</div><h3>' + mLong(curMonth) + ' è ancora vuoto</h3>'
        + '<p style="color:var(--ink-soft)">Carica il report del fotovoltaico, i consumi dei dispositivi e la bolletta.'
        + (curMonth < LANCIO ? ' Per i mesi prima del lancio basta il report: la torta comincia da gennaio 2027.' : '') + '</p>'
        + '<button class="btn" data-open="' + curMonth + '">＋ Carica ' + mLong(curMonth).toLowerCase() + '</button></div></div>';
    } else {
      var s = agg(r ? [r] : [], [curMonth]);
      h = sumBoxes(s) + gePanel(s)
        + ddMonthBox(curMonth, s)
        + '<div class="two">' + piePane(s, 1) + devPane(s) + '</div>'
        + billPane(s, curMonth)
        + (r && r.notes ? '<div class="pane"><h3>Note</h3><p style="font-size:14px;line-height:1.6;white-space:pre-wrap">' + esc(r.notes) + '</p></div>' : '')
        + '<div style="text-align:center"><button class="btn-ghost" data-open="' + curMonth + '">✏️ Modifica ' + mLong(curMonth).toLowerCase() + '</button></div>';
    }
  } else if (view === "anno") {
    var ym = rows.filter(function (r) { return mKey(r.month).slice(0, 4) === String(curYear); });
    var yk = monthsOfYear(curYear);
    if (!ym.length && !yk.some(function (k) { return billAlloc[k]; })) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">📅</div><h3>Nessun dato nel ' + curYear + '</h3>'
        + '<p style="color:var(--ink-soft)">Quando carichi il primo mese, qui compare l\'anno intero.</p></div></div>';
    } else {
      var sa = agg(ym, yk, "anno");
      var items = yk.map(function (k) {
        var rr = rowOf(k);
        return { lab: MESI_BREVI[+k.slice(5)], go: "m:" + k, s: agg(rr ? [rr] : [], [k]), has: !!rr || !!billAlloc[k] };
      });
      h = sumBoxes(sa) + gePanel(sa, "Gestione energia · " + curYear)
        + '<div class="two">' + piePane(sa, ym.length) + devPane(sa, curYear) + '</div>'
        + climaPane(curYear)
        + chartsPane(items)
        + tablePane("Mese per mese", items.filter(function (i) { return i.has; }), sa)
        + billPane(sa);
    }
  } else if (view === "spesa") {
    h = spesaView();
  } else {
    if (!rows.length) {
      h = '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">☀️</div><h3>Si parte il 1° gennaio 2027</h3>'
        + '<p style="color:var(--ink-soft)">Da quel giorno ogni mese si somma qui: quanto ha prodotto il tetto, quanto ha consumato la casa, e dove sono andati i kWh.</p></div></div>';
    } else {
      var first = mKey(rows[0].month);
      var allK = Object.keys(billAlloc).filter(function (k) { return k >= first; });
      var st = agg(rows, allK, "anno");
      var ys = years().slice().reverse().filter(function (y) {
        return rows.some(function (r) { return mKey(r.month).slice(0, 4) === String(y); });
      });
      var yItems = ys.map(function (y) {
        return { lab: String(y), go: "y:" + y, s: agg(rows.filter(function (r) { return mKey(r.month).slice(0, 4) === String(y); }), monthsOfYear(y).filter(function (k) { return k >= first; }), "anno") };
      });
      var mItems = rows.map(function (r) { var k = mKey(r.month); return { lab: mShort(k) + " " + k.slice(0, 4), go: "m:" + k, s: agg([r]) }; });
      h = sumBoxes(st) + gePanel(st, "Gestione energia · dal " + mLab(first))
        + '<div class="two">' + piePane(st, rows.length) + devPane(st) + '</div>'
        + climaPane(null)
        + devYearsPane(rows)
        + (yItems.length > 1 ? chartsPane(yItems) : '')
        + tablePane("Anno per anno", yItems, st)
        + tablePane("Mese per mese", mItems.slice().reverse(), null)
        + billPane(st);
    }
  }
  $("body").innerHTML = h;
  renderAlerts();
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
  document.querySelectorAll("[data-bill-open]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); openBillFile(b.dataset.billOpen); });
  });
  document.querySelectorAll("[data-bill-edit]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); openBill(b.dataset.billEdit); });
  });
  document.querySelectorAll("[data-bulk]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); openBulkBills(); });
  });
  document.querySelectorAll("[data-view]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); view = b.dataset.view; render(); window.scrollTo({ top: 0, behavior: "smooth" }); });
  });
  document.querySelectorAll("[data-gom]").forEach(function (b) {
    b.addEventListener("click", function () { view = "mese"; curMonth = b.dataset.gom; render(); window.scrollTo({ top: 0, behavior: "smooth" }); });
  });
  document.querySelectorAll("[data-years]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); openYears(+b.dataset.years); });
  });
  /* il controllo della bolletta: il dettaglio si apre al tocco */
  document.querySelectorAll("[data-chk]").forEach(function (b) {
    b.addEventListener("click", function (e) {
      e.preventDefault();
      var d = document.getElementById("chk-" + b.dataset.chk);
      if (d) d.hidden = !d.hidden;
    });
  });
  if ($("bAddHand")) $("bAddHand").addEventListener("click", function () { openBill(null); });
  if ($("bMore")) $("bMore").addEventListener("click", function () { showAllBills = true; render(); });
}

function openBillFile(id) {
  var b = bills.filter(function (x) { return x.id === id; })[0]; if (!b || !b.path) return;
  /* la finestra si apre subito, nel tocco: Safari blocca quelle aperte dopo un'attesa */
  var w = window.open("", "_blank");
  sb.storage.from(BUCKET).createSignedUrl(b.path, 3600).then(function (x) {
    if (x.error) throw x.error;
    if (w) w.location = x.data.signedUrl; else location.href = x.data.signedUrl;
  }).catch(function () { if (w) w.close(); toast("Non riesco ad aprire il file"); });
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
    guard(sb.from("energy_devices").select("*").order("sort", { ascending: true }), "dispositivi"),
    sb.from("energy_bills").select("*").order("period_from", { ascending: true }),
    sb.from("energy_bills").select("tv_fee_eur").limit(1),
    sb.from("energy_device_years").select("*"),
    sb.from("energy_devices").select("zone,measured_from").limit(1),
    sb.from("energy_months").select("hdd,cdd").limit(1)
  ]).then(function (res) {
    rows = res[0] || []; devs = res[1] || [];
    /* le bollette hanno una tabella loro (schema13): se manca, la pagina
       funziona lo stesso e lo dice */
    billsMissing = !!res[2].error;
    bills = res[2].error ? [] : (res[2].data || []);
    tvMissing = !billsMissing && !!res[3].error;
    /* schema15: annuali, zona, «misurato dal», gradi giorno. Se manca,
       la pagina funziona come prima e lo dice */
    dyMissing = !!res[4].error;
    devYears = {};
    (res[4].data || []).forEach(function (x) {
      (devYears[x.year] || (devYears[x.year] = {}))[x.device_id] = x;
    });
    devColsMissing = !!res[5].error;
    ddColsMissing = !!res[6].error;
    computeFirstSeen();
    computeAlloc();
    computeBillChecks();
    if (!curMonth) curMonth = rows.length ? mKey(rows[rows.length - 1].month) : thisMonth();
    if (!curYear) curYear = +curMonth.slice(0, 4);
    setStatus("ok", rows.length
      ? "Ultimo mese: <b>" + mLong(mKey(rows[rows.length - 1].month)) + "</b>"
      : "Nessun mese ancora. Si comincia a gennaio 2027");
    if (billsMissing) setStatus("warn", "Per le bollette esegui <b>database/schema13.sql</b> su Supabase");
    else if (tvMissing) setStatus("warn", "Per il canone RAI esegui <b>database/schema14.sql</b> su Supabase");
    else if (dyMissing || devColsMissing || ddColsMissing) setStatus("warn", "Per consumi annuali, piano interrato e gradi giorno esegui <b>database/schema15.sql</b> su Supabase");
    render();
    loadTemps();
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
var mDirty = false, mRow = null, billsMissing = false;
/* il canone RAI ha una colonna sua (schema14): se manca, le bollette si
   salvano lo stesso, solo senza canone */
var tvMissing = false;
function tvOf(b) { return b && b.tv_fee_eur != null ? (num(b.tv_fee_eur) || 0) : 0; }
/* "23,85 € energia · + 9,00 € canone · 32,85 € pagati" */
function eurTv(eur, tv) {
  if (!tv) return fmtEur(eur);
  return fmtEur(eur) + ' energia · + ' + fmtEur(tv) + ' canone · <b>' + fmtEur(eur + tv) + ' pagati</b>';
}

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
  var bs = billsIn([k]);
  $("mBills").innerHTML = bs.length
    ? bs.map(function (b) { return '<div>' + fmtD(b.period_from) + ' → ' + fmtD(b.period_to) + ' · ' + eurTv(num(b.amount_eur), tvOf(b)) + (b.supplier ? ' · ' + esc(b.supplier) : '') + '</div>'; }).join("")
    : 'Nessuna bolletta copre questo mese.';
  $("mNotes").value = r.notes || "";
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
  data.notes = $("mNotes").value.trim() || null;

  var b = $("mSave"); b.disabled = true; b.textContent = "Salvo…";
  guard(sb.from("energy_months").upsert(data, { onConflict: "month" }), "salva mese").then(function () {
    toast(mLong(k) + " salvato");
    $("mModal").hidden = true;
    view = "mese"; curMonth = k;
    return load();
  }).catch(function () { })
    .then(function () { b.disabled = false; b.textContent = "Salva il mese"; });
});

$("mDel").addEventListener("click", function () {
  var k = $("mMonth").value, r = rowOf(k); if (!r) return;
  if (!confirm("Elimino " + mLong(k).toLowerCase() + "? Spariscono il fotovoltaico e i dispositivi di quel mese (le bollette restano), e non si può annullare.")) return;
  guard(sb.from("energy_months").delete().eq("id", r.id), "elimina mese").then(function () {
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
    if (ev === "drop" && e.dataTransfer.files.length) readReports(e.dataTransfer.files);
  });
});
$("iFile").addEventListener("change", function () { if ($("iFile").files.length) readReports($("iFile").files); });

function tableOf(f) {
  var isCsv = /\.(csv|txt)$/i.test(f.name);
  return isCsv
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
}

/* Più report insieme: ognuno diventa una lista di mesi, e i mesi si
   uniscono. Se lo stesso mese compare in due file (il report annuale e
   quello del mese, per esempio) tengo quello più completo: il consumo
   più alto è quello che ha contato più giorni. */
function readReports(fl) {
  var files = Array.prototype.slice.call(fl), byMonth = {}, errs = [], done = 0;
  $("iMsg").innerHTML = '<div class="infobox">Leggo ' + files.length + (files.length === 1 ? ' file' : ' file') + '…</div>';
  var chain = Promise.resolve();
  files.forEach(function (f) {
    chain = chain.then(function () {
      return tableOf(f).then(function (table) {
        reportToMonths(table).forEach(function (o) {
          o.files = [f.name];
          var ex = byMonth[o.month];
          if (!ex) { byMonth[o.month] = o; return; }
          var keep = (o.consumption || 0) > (ex.consumption || 0) ? o : ex;
          keep.files = ex.files.concat([f.name]); keep.dup = true;
          byMonth[o.month] = keep;
        });
      }).catch(function (e) { errs.push(f.name + ": " + (e.message || "illeggibile")); })
        .then(function () { done++; $("iMsg").innerHTML = '<div class="infobox">Letti ' + done + ' di ' + files.length + '…</div>'; });
    });
  });
  chain.then(function () {
    imp = Object.keys(byMonth).sort().map(function (k) { return byMonth[k]; });
    iErrs = errs;
    if (!imp.length) {
      $("iMsg").innerHTML = '<div class="warnbox">' + esc(errs.join(" · ") || "Nei file non trovo nessun mese.") + '</div>';
      return;
    }
    var cur = thisMonth();
    imp.forEach(function (o) {
      o.on = o.month >= LANCIO;
      o.partial = o.month === cur || (o.lastDay && o.lastDay < new Date(+o.month.slice(0, 4), +o.month.slice(5), 0).getDate());
    });
    /* se nei file c'è solo roba di prima del lancio, la spunto tutta */
    if (!imp.some(function (o) { return o.on; })) imp.forEach(function (o) { o.on = true; });
    $("iDrop").hidden = true;
    drawImport();
  });
}
var iErrs = [];

function drawImport() {
  var n = imp.filter(function (o) { return o.on; }).length;
  var pre = imp.some(function (o) { return o.month < LANCIO; }) && imp.some(function (o) { return o.month >= LANCIO; });
  $("iMsg").innerHTML = '<div class="infobox" style="margin-top:0">Trovati <b>' + imp.length + (imp.length === 1 ? ' mese' : ' mesi') + '</b>. '
    + 'Salvo solo i dati del fotovoltaico: dispositivi e bolletta dei mesi già caricati restano come sono. Un mese già presente viene aggiornato.'
    + (pre ? ' I mesi prima di gennaio 2027 non sono spuntati: tocca per includerli, o <a href="#" id="iAll" style="color:var(--rust);font-weight:700">spuntali tutti</a>.' : '') + '</div>'
    + (iErrs.length ? '<div class="warnbox">Non letti: ' + esc(iErrs.join(" · ")) + '</div>' : '');
  var h = '<div class="pvrow h"><span class="ck"></span><span>Mese</span><span>Prodotti</span><span>Consumo</span><span>Da rete</span><span>Immessi</span></div>';
  imp.forEach(function (o, i) {
    var ex = rowOf(o.month);
    h += '<div class="pvrow' + (o.on ? '' : ' skip') + '" data-i="' + i + '"><span class="ck">✓</span>'
      + '<span>' + mLab(o.month) + (ex ? '<em>aggiorna</em>' : '') + (o.partial ? '<em>mese incompleto</em>' : '') + (o.dup ? '<em>in più file</em>' : '') + '</span>'
      /* la didascalia <i> si vede solo su telefono, dove la riga diventa una scheda */
      + '<span class="v"><i>Prodotti</i>' + fk(o.pv_yield) + '</span><span class="v"><i>Consumo</i>' + fk(o.consumption) + '</span>'
      + '<span class="v"><i>Da rete</i>' + fk(o.grid_import) + '</span><span class="v"><i>Immessi</i>' + fk(o.pv_export) + '</span></div>';
  });
  $("iPv").innerHTML = h; $("iPv").hidden = false; $("iFoot").hidden = false;
  $("iOk").textContent = n ? "Salva " + n + (n === 1 ? " mese" : " mesi") : "Niente da salvare";
  $("iOk").disabled = !n;
  if ($("iAll")) $("iAll").addEventListener("click", function (e) { e.preventDefault(); imp.forEach(function (o) { o.on = true; }); drawImport(); });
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
    var mf = d.measured_from ? String(d.measured_from).slice(0, 7) : "";
    var seen = d.id && !mf && firstSeen[d.id] ? 'vuoto = dal primo dato (' + mLab(firstSeen[d.id]) + ')' : (mf ? '' : 'vuoto = non ancora misurato');
    return '<div class="mdevw' + (d.active ? '' : ' off') + '"><div class="mdev' + (d.active ? '' : ' off') + '">'
      + '<input type="text" data-i="' + i + '" data-f="name" value="' + esc(d.name) + '" placeholder="Nome">'
      + '<select data-i="' + i + '" data-f="category">'
      + ["clima", "acqua", "elettro"].map(function (c) { return '<option value="' + c + '"' + (d.category === c ? ' selected' : '') + '>' + (c === "clima" ? "Clima" : c === "acqua" ? "Acqua calda" : "Elettrodomestici") + '</option>'; }).join("")
      + '</select><button type="button" data-t="' + i + '" title="' + (d.active ? 'Metti in pausa' : 'Riattiva') + '">' + (d.active ? '⏸' : '▶') + '</button></div>'
      + (devColsMissing ? '' : '<div class="mdev2">'
        + '<label><span>Zona</span><select data-i="' + i + '" data-f="zone">'
        + '<option value=""' + (d.zone ? '' : ' selected') + '>casa</option><option value="interrato"' + (d.zone === "interrato" ? ' selected' : '') + '>piano interrato</option></select></label>'
        + '<label><span>Misurato dal</span><input type="month" data-i="' + i + '" data-f="measured_from" value="' + mf + '"></label>'
        + (seen ? '<small>' + esc(seen) + '</small>' : '')
        + '</div>')
      + '</div>';
  }).join("");
  document.querySelectorAll("#dList [data-f]").forEach(function (el) {
    var set = function () {
      var v = el.value;
      if (el.dataset.f === "measured_from") v = v ? v.slice(0, 7) + "-01" : null;
      if (el.dataset.f === "zone") v = v || null;
      dEdit[+el.dataset.i][el.dataset.f] = v;
    };
    el.addEventListener("input", set); el.addEventListener("change", set);
  });
  document.querySelectorAll("#dList [data-t]").forEach(function (el) {
    el.addEventListener("click", function () { var d = dEdit[+el.dataset.t]; d.active = !d.active; drawDevs(); });
  });
}
$("dAdd").addEventListener("click", function () {
  var mx = dEdit.reduce(function (a, d) { return Math.max(a, d.sort || 0); }, 0);
  dEdit.push({ name: "", category: "elettro", active: true, sort: mx + 10, zone: null, measured_from: null });
  drawDevs();
  var ins = document.querySelectorAll('#dList input[data-f="name"]'); ins[ins.length - 1].focus();
});
$("dSave").addEventListener("click", function () {
  var ex = [], nw = [];
  dEdit.forEach(function (d) {
    var name = String(d.name || "").trim(); if (!name) return;
    var o = { name: name, category: d.category, active: !!d.active, sort: d.sort || 0 };
    /* zona e «misurato dal» solo se il database li ha (schema15) */
    if (!devColsMissing) { o.zone = d.zone || null; o.measured_from = d.measured_from ? String(d.measured_from).slice(0, 10) : null; }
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

/* ---------------------------------------------------------------
   le bollette
   --------------------------------------------------------------- */
var MESI_RE = "gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre";
function meseN(s) { return MESI_RE.split("|").indexOf(String(s).toLowerCase()) + 1; }
function iso(y, m, d) {
  y = +y; if (y < 100) y += 2000;
  return y + "-" + String(+m).padStart(2, "0") + "-" + String(+d).padStart(2, "0");
}
function lastDay(y, m) { return new Date(+y, +m, 0).getDate(); }
function okPeriod(a, b) {
  if (!a || !b) return false;
  var y = +a.slice(0, 4), d = dayNum(b) - dayNum(a);
  return y >= 2010 && y <= 2045 && d >= 0 && d <= 400;
}
var FORNITORI = ["ènostra", "Enel Energia", "Servizio Elettrico Nazionale", "Octopus", "Edison", "Hera", "A2A", "Iren", "Sorgenia",
  "Plenitude", "Eni gas e luce", "Acea", "Illumia", "Engie", "Iberdrola", "Pulsee", "NeN", "Wekiwi", "Axpo", "E.ON", "Duferco", "Tate", "Optima"];

/* Dal testo di una bolletta: periodo, importo, kWh, fornitore.
   Ogni fornitore impagina a modo suo, quindi cerco in ordine dalle
   formule più sicure («periodo di fatturazione dal … al …») alle più
   vaghe. Quello che trovo va comunque controllato nell'anteprima. */
function senzaAccenti(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
function parseBill(text) {
  var t = text.replace(/\s+/g, " "), out = { found: [] }, m;
  var D = "(\\d{1,2})[\\/.\\-](\\d{1,2})[\\/.\\-](\\d{2,4})";
  var SEP = "\\s*(?:al|a|-|–|—|\\/)\\s*";
  var tries = [
    new RegExp("(?:periodo|fornitura|fatturazione|riferimento|competenza|consumi)[^0-9]{0,70}?(?:dal\\s+)?" + D + SEP + D, "i"),
    new RegExp("dal\\s+" + D + "\\s+al\\s+" + D, "i"),
    new RegExp(D + "\\s*(?:-|–|—)\\s*" + D)
  ];
  for (var i = 0; i < tries.length && !out.from; i++) {
    var re = new RegExp(tries[i].source, "gi");
    while ((m = re.exec(t))) {
      var a = iso(m[3], m[2], m[1]), b = iso(m[6], m[5], m[4]);
      if (okPeriod(a, b)) { out.from = a; out.to = b; break; }
    }
  }
  if (!out.from) {
    /* «dal 1 novembre 2026 al 31 dicembre 2026», anche col primo anno sottinteso */
    var re2 = new RegExp("(\\d{1,2})\\s+(" + MESI_RE + ")(?:\\s+(\\d{4}))?\\s*(?:al|-|–)\\s*(\\d{1,2})\\s+(" + MESI_RE + ")\\s+(\\d{4})", "gi");
    while ((m = re2.exec(t))) {
      var y2 = +m[6], m1 = meseN(m[2]), m2 = meseN(m[5]), y1 = m[3] ? +m[3] : (m1 > m2 ? y2 - 1 : y2);
      var a2 = iso(y1, m1, m[1]), b2 = iso(y2, m2, m[4]);
      if (okPeriod(a2, b2)) { out.from = a2; out.to = b2; break; }
    }
  }
  if (!out.from) {
    /* «novembre - dicembre 2026»: un bimestre */
    var re3 = new RegExp("(" + MESI_RE + ")(?:\\s+(\\d{4}))?\\s*(?:-|–|\\/|e)\\s*(" + MESI_RE + ")\\s+(\\d{4})", "gi");
    if ((m = re3.exec(t))) {
      var yb = +m[4], ma = meseN(m[1]), mb = meseN(m[3]), ya = m[2] ? +m[2] : (ma > mb ? yb - 1 : yb);
      var a3 = iso(ya, ma, 1), b3 = iso(yb, mb, lastDay(yb, mb));
      if (okPeriod(a3, b3)) { out.from = a3; out.to = b3; }
    }
  }
  if (!out.from) {
    /* «periodo: novembre 2026»: un mese intero */
    var re4 = new RegExp("(?:periodo|fornitura|competenza|consumi|bolletta|fattura)[^0-9]{0,40}?(" + MESI_RE + ")\\s+(\\d{4})", "i");
    if ((m = t.match(re4))) {
      var mm = meseN(m[1]);
      out.from = iso(m[2], mm, 1); out.to = iso(m[2], mm, lastDay(m[2], mm));
    }
  }
  if (out.from) out.found.push("periodo");

  var N = "(-?\\d{1,3}(?:\\.\\d{3})+,\\d{2}|-?\\d+,\\d{2}|-?\\d+\\.\\d{2}(?!\\d))";
  /* Due numeri diversi, da non confondere:
     · eur   il costo della fornitura, SENZA canone RAI: «Totale bolletta»,
             «Totale fattura», «Totale bolletta per fornitura …»
     · pay   quello che esce dal conto: «Totale da pagare», che il
             canone lo comprende
     Prima prendevo il primo «totale» che capitava, e se il canone restava
     fuori era un caso, non una regola. */
  function first(list) {
    for (var i = 0; i < list.length; i++) {
      var mm = t.match(new RegExp(list[i] + "[^0-9\\-]{0,60}?" + N, "i"));
      if (mm) return num(mm[1]);
    }
    return null;
  }
  var eur = first([
    "totale\\s+bolletta\\s+per\\s+(?:la\\s+)?fornitura(?:\\s+di)?(?:\\s+energia(?:\\s+elettrica)?)?",
    "totale\\s+bolletta(?!\\s+da\\s+pagare)",
    "totale\\s+fattura(?!\\s+da\\s+pagare)",
    "importo\\s+(?:bolletta|fattura)"
  ]);
  var pay = first([
    "totale\\s+(?:bolletta\\s+|fattura\\s+)?da\\s+pagare",
    "importo\\s+(?:totale\\s+)?da\\s+pagare",
    "totale\\s+a\\s+pagare",
    "totale\\s+(?:dovuto|complessivo|documento)"
  ]);
  /* la riga del canone: «Canone di abbonamento alla televisione per uso privato» */
  var tvLine = first([
    "canone\\s+(?:di\\s+)?abbonamento\\s+(?:alla\\s+)?(?:televisione|tv|rai)(?:\\s+per\\s+uso\\s+privato)?",
    "canone\\s+(?:rai|tv|televisivo)"
  ]);
  /* Il controllo: se ci sono sia il totale da pagare sia il totale della
     bolletta, il canone è la differenza. È l'unico modo per ènostra, che
     il canone lo mette solo dentro il totale da pagare. */
  var diff = eur != null && pay != null ? Math.round((pay - eur) * 100) / 100 : null;
  if (diff != null && diff > 0.004 && diff <= 120) out.tvFee = diff;
  else if (tvLine != null && tvLine > 0 && tvLine <= 120) {
    out.tvFee = tvLine;
    /* «totale bolletta» uguale al «da pagare» ma col canone dentro:
       l'energia è il totale meno il canone */
    if (eur != null && pay != null && Math.abs(pay - eur) < 0.005) eur = Math.round((eur - tvLine) * 100) / 100;
  } else out.tvFee = 0;
  /* solo il «da pagare»: l'energia è quello meno il canone */
  if (eur == null && pay != null) eur = Math.round((pay - out.tvFee) * 100) / 100;
  out.eur = eur;
  if (out.eur != null) out.found.push("importo");
  if (out.tvFee > 0) out.found.push("canone");

  var K = "(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?)\\s*kwh";
  var kTries = [
    "(?:consum[oi]\\s+(?:fatturat[oi]|totale|totali|complessiv[oi]|del periodo|nel periodo|effettiv[oi]|rilevat[oi]|reali)|totale\\s+consumi|energia\\s+(?:attiva|prelevata|consumata|fatturata))[^0-9]{0,60}?",
    "consum[oi][^0-9]{0,40}?"
  ];
  for (var k = 0; k < kTries.length && out.kwh == null; k++) {
    /* «1.326 kWh» sono milleduecento, non uno virgola tre: nei kWh il
       punto seguito da tre cifre è sempre il separatore delle migliaia */
    if ((m = t.match(new RegExp(kTries[k] + K, "i")))) out.kwh = num(/^\d{1,3}(\.\d{3})+$/.test(m[1]) ? m[1].replace(/\./g, "") : m[1]);
  }
  if (out.kwh != null) out.found.push("kWh");

  /* a parola intera: «Iren» non deve saltare fuori da «Sirena» o «direnza» */
  var low = senzaAccenti(t);
  out.supplier = FORNITORI.filter(function (f) {
    var w = senzaAccenti(f).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(^|[^a-z0-9])" + w + "([^a-z0-9]|$)").test(low);
  })[0] || null;
  return out;
}

function pdfText(f) {
  return loadPdf().then(function () { return f.arrayBuffer(); }).then(function (buf) {
    return pdfjsLib.getDocument({ data: buf }).promise;
  }).then(function (doc) {
    var ps = [];
    for (var p = 1; p <= Math.min(doc.numPages, 8); p++) {
      ps.push(doc.getPage(p).then(function (pg) { return pg.getTextContent(); })
        .then(function (tc) { return tc.items.map(function (it) { return it.str; }).join(" "); }));
    }
    return Promise.all(ps);
  }).then(function (pages) { return pages.join(" "); });
}

function fileHash(f) {
  if (!(window.crypto && crypto.subtle)) return Promise.resolve(f.name + ":" + f.size);
  return f.arrayBuffer().then(function (buf) { return crypto.subtle.digest("SHA-256", buf); }).then(function (h) {
    return Array.prototype.map.call(new Uint8Array(h), function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  });
}

function perLab(a, b) {
  if (!a || !b) return "—";
  var ka = mKey(a), kb = mKey(b);
  if (ka === kb) return mShort(ka) + " " + ka.slice(0, 4);
  return mShort(ka) + (ka.slice(0, 4) === kb.slice(0, 4) ? "" : " " + ka.slice(0, 4)) + "–" + mShort(kb) + " " + kb.slice(0, 4);
}

/* ---------- caricamento in blocco ---------- */
var bb = [];
function openBulkBills() {
  if (billsMissing) { toast("Prima esegui database/schema13.sql su Supabase"); return; }
  bb = [];
  $("bbDrop").hidden = false; $("bbPv").hidden = true; $("bbFoot").hidden = true; $("bbMsg").innerHTML = "";
  $("bbFile").value = "";
  $("bbModal").hidden = false;
}
$("billBtn").addEventListener("click", openBulkBills);
$("mBulk").addEventListener("click", function () { $("mModal").hidden = true; openBulkBills(); });
$("bbX").addEventListener("click", function () { $("bbModal").hidden = true; });
$("bbCanc").addEventListener("click", function () { $("bbModal").hidden = true; });
$("bbDrop").addEventListener("click", function () { $("bbFile").click(); });
["dragover", "drop"].forEach(function (ev) {
  $("bbDrop").addEventListener(ev, function (e) {
    e.preventDefault();
    if (ev === "drop" && e.dataTransfer.files.length) readBills(e.dataTransfer.files);
  });
});
$("bbFile").addEventListener("change", function () { if ($("bbFile").files.length) readBills($("bbFile").files); });

function readBills(fl) {
  var files = Array.prototype.slice.call(fl), done = 0;
  $("bbDrop").hidden = true;
  $("bbMsg").innerHTML = '<div class="infobox" style="margin-top:0">Leggo ' + files.length + ' file…</div>';
  var known = {};
  bills.forEach(function (b) { if (b.file_hash) known[b.file_hash] = b; });
  var chain = Promise.resolve();
  files.forEach(function (f) {
    chain = chain.then(function () {
      var row = { file: f, name: f.name, on: true, note: "", tv: 0 };
      bb.push(row);
      return fileHash(f).then(function (h) {
        row.hash = h;
        if (known[h]) { row.on = false; row.note = "già caricata"; row.dupOf = known[h]; }
        else if (bb.some(function (x) { return x !== row && x.hash === h; })) { row.on = false; row.note = "doppione in questa scelta"; }
        if (!/pdf$/i.test(f.name) && f.type !== "application/pdf") { row.note = row.note || "è una foto: scrivi tu i dati"; return; }
        return pdfText(f).then(function (txt) {
          if (txt.replace(/\s/g, "").length < 40) { row.note = row.note || "PDF senza testo (scansione): scrivi tu i dati"; return; }
          var p = parseBill(txt);
          row.from = p.from || ""; row.to = p.to || ""; row.eur = p.eur; row.tv = p.tvFee || 0; row.kwh = p.kwh; row.supplier = p.supplier;
          if (!row.dupOf && row.from) {
            /* stesso periodo e stesso importo di una già salvata: quasi certamente è lei */
            var same = bills.filter(function (b) { return String(b.period_from).slice(0, 10) === row.from && String(b.period_to).slice(0, 10) === row.to && Math.abs(num(b.amount_eur) - (row.eur || 0)) < 0.01; })[0];
            if (same) { row.on = false; row.note = "sembra già caricata"; }
          }
        }).catch(function () { row.note = row.note || "non riesco a leggerlo: scrivi tu i dati"; });
      }).then(function () {
        done++;
        $("bbMsg").innerHTML = '<div class="infobox" style="margin-top:0">Letti ' + done + ' di ' + files.length + '…</div>';
      });
    });
  });
  chain.then(function () {
    bb.sort(function (a, b) { return (a.from || "9999") < (b.from || "9999") ? -1 : 1; });
    drawBulk();
  });
}

function bbComplete(r) { return okPeriod(r.from, r.to) && r.eur != null; }
/* nell'anteprima: si vede subito se una bolletta nuova non torna con l'inverter */
function bbChk(r) {
  if (!r.chk) return '';
  var c = r.chk;
  return '<b class="bbc ' + c.st + '" title="' + esc(c.txt) + '">' + chkIcon(c) + ' '
    + (c.st === "ok" ? "in linea" : c.st === "warn" ? (c.diff > 0 ? "+" : "−") + circa(c.diff) + " kWh" : "non verificabile") + '</b>';
}

function drawBulk() {
  var on = bb.filter(function (r) { return r.on; });
  var ready = on.filter(bbComplete), miss = on.length - ready.length;
  var tot = ready.reduce(function (a, r) { return a + r.eur; }, 0);
  var totTv = ready.reduce(function (a, r) { return a + (r.tv || 0); }, 0);
  $("bbMsg").innerHTML = '<div class="infobox" style="margin-top:0"><b>' + bb.length + (bb.length === 1 ? ' file' : ' file') + '</b>. '
    + 'Controlla periodo, importi e kWh: li ho letti io, e una bolletta impaginata in modo strano può ingannarmi. '
    + '«Energia» è il totale della bolletta senza canone RAI, che va nella sua colonna. Il periodo decide in quali mesi finisce la spesa. I kWh sono facoltativi: se mancano uso il prelievo dalla rete letto dall\'inverter. ✓/⚠ confronta i kWh fatturati con il prelievo letto dall\'inverter nello stesso periodo.</div>'
    + (miss ? '<div class="warnbox">' + miss + (miss === 1 ? ' bolletta spuntata è incompleta' : ' bollette spuntate sono incomplete') + ': servono almeno il periodo e l\'importo.</div>' : '');
  var h = '<div class="bbrow h"><span></span><span>File</span><span>Dal</span><span>Al</span><span>Energia €</span><span>Canone €</span><span>kWh</span><span>Mesi</span></div>';
  bb.forEach(function (r, i) {
    r.chk = r.from && r.to ? checkBill(r.kwh, r.from, r.to) : null;
    var inc = r.on && !bbComplete(r);
    h += '<div class="bbrow' + (r.on ? '' : ' skip') + (inc ? ' inc' : '') + '" data-i="' + i + '">'
      + '<button type="button" class="ck" data-t="' + i + '">✓</button>'
      + '<span class="fn" title="' + esc(r.name) + '">' + esc(r.name) + (r.supplier ? '<small>' + esc(r.supplier) + '</small>' : '') + (r.note ? '<em>' + esc(r.note) + '</em>' : '') + '</span>'
      /* ogni campo ha la sua didascalia <i>: su schermo largo resta nascosta
         (c'e' l'intestazione), su telefono la riga diventa una scheda e serve */
      + '<label class="bc"><i>Dal</i><input type="date" data-i="' + i + '" data-f="from" value="' + (r.from || "") + '"></label>'
      + '<label class="bc"><i>Al</i><input type="date" data-i="' + i + '" data-f="to" value="' + (r.to || "") + '"></label>'
      + '<label class="bc"><i>Energia €</i><input type="text" inputmode="decimal" data-i="' + i + '" data-f="eur" value="' + inStr(r.eur) + '"></label>'
      + '<label class="bc"><i>Canone €</i><input type="text" inputmode="decimal" data-i="' + i + '" data-f="tv" value="' + inStr(r.tv) + '"' + (tvMissing ? ' disabled title="Esegui schema14.sql"' : '') + '></label>'
      + '<label class="bc"><i>kWh</i><input type="text" inputmode="decimal" data-i="' + i + '" data-f="kwh" value="' + inStr(r.kwh) + '"></label>'
      + '<span class="ml" id="bbml' + i + '"><i>Mesi</i>' + perLab(r.from, r.to) + bbChk(r) + '</span>'
      + (r.chk && r.chk.st === "warn" ? '<span class="bbwarn">⚠ ' + esc(r.chk.txt) + '</span>' : '') + '</div>';
  });
  $("bbPv").innerHTML = h; $("bbPv").hidden = false; $("bbFoot").hidden = false;
  $("bbOk").textContent = ready.length ? "Salva " + ready.length + (ready.length === 1 ? " bolletta" : " bollette") + " · " + fmtEur(tot) + (totTv > 0.004 ? " + " + fmtEur(totTv) + " canone = " + fmtEur(tot + totTv) : "") : "Niente da salvare";
  $("bbOk").disabled = !ready.length;
  document.querySelectorAll("#bbPv [data-t]").forEach(function (el) {
    el.addEventListener("click", function () { var r = bb[+el.dataset.t]; r.on = !r.on; drawBulk(); });
  });
  document.querySelectorAll("#bbPv input[data-f]").forEach(function (el) {
    el.addEventListener("change", function () {
      var r = bb[+el.dataset.i], f = el.dataset.f;
      r[f] = f === "from" || f === "to" ? el.value : num(el.value);
      /* scritta la data d'inizio di un mese intero, propongo la fine */
      if (f === "from" && r.from && !r.to) r.to = r.from.slice(0, 8) + lastDay(r.from.slice(0, 4), r.from.slice(5, 7));
      drawBulk();
    });
  });
}

$("bbOk").addEventListener("click", function () {
  var todo = bb.filter(function (r) { return r.on && bbComplete(r); });
  if (!todo.length) return;
  var b = $("bbOk"); b.disabled = true;
  var ok = 0, ko = [];
  var chain = Promise.resolve();
  todo.forEach(function (r, i) {
    chain = chain.then(function () {
      b.textContent = "Salvo " + (i + 1) + " di " + todo.length + "…";
      return uploadPrivate(r.file).then(function (u) {
        var row = {
          period_from: r.from, period_to: r.to, amount_eur: r.eur, kwh: r.kwh == null ? null : r.kwh,
          supplier: r.supplier || null, path: u.path, mime: u.mime, file_name: r.name, file_hash: r.hash || null
        };
        if (!tvMissing) row.tv_fee_eur = r.tv || 0;
        return guard(sb.from("energy_bills").insert(row), "bolletta").catch(function (e) {
          sb.storage.from(BUCKET).remove([u.path]);
          throw e;
        });
      }).then(function () { ok++; r.on = false; r.note = "salvata"; })
        .catch(function (e) { ko.push(r.name); });
    });
  });
  chain.then(function () {
    toast(ok + (ok === 1 ? " bolletta salvata" : " bollette salvate") + (ko.length ? " · " + ko.length + " non riuscite" : ""));
    if (!ko.length) $("bbModal").hidden = true; else drawBulk();
    view = "spesa";
    return load();
  }).then(function () { b.disabled = false; });
});

/* ---------- una bolletta sola: a mano o da correggere ---------- */
var bEditId = null, bFileNew = null;
function openBill(id) {
  if (billsMissing) { toast("Prima esegui database/schema13.sql su Supabase"); return; }
  var b = id ? bills.filter(function (x) { return x.id === id; })[0] : null;
  bEditId = b ? b.id : null; bFileNew = null; $("bFile").value = "";
  $("bT").textContent = b ? "La bolletta" : "Una bolletta a mano";
  $("bFrom").value = b ? String(b.period_from).slice(0, 10) : "";
  $("bTo").value = b ? String(b.period_to).slice(0, 10) : "";
  $("bEur").value = b ? inStr(num(b.amount_eur)) : "";
  $("bKwh").value = b ? inStr(num(b.kwh)) : "";
  $("bTv").value = b ? inStr(tvOf(b)) : "";
  $("bTv").disabled = tvMissing;
  $("bSup").value = b && b.supplier || "";
  $("bNotes").value = b && b.notes || "";
  $("bFileName").textContent = b && b.path ? (b.file_name || "file caricato") + ". Sceglierne un altro lo sostituisce." : "Nessun file";
  $("bDel").hidden = !b;
  drawBillChk();
  $("bModal").hidden = false;
}
$("bX").addEventListener("click", function () { $("bModal").hidden = true; });
$("bCanc").addEventListener("click", function () { $("bModal").hidden = true; });
$("bPick").addEventListener("click", function () { $("bFile").click(); });
$("bFile").addEventListener("change", function () {
  var f = $("bFile").files[0]; if (!f) return;
  bFileNew = f; $("bFileName").textContent = f.name;
  if (/pdf$/i.test(f.name) || f.type === "application/pdf") {
    $("bFileName").textContent = f.name + " · lo leggo…";
    pdfText(f).then(function (t) {
      var p = parseBill(t);
      if (p.from && !$("bFrom").value) { $("bFrom").value = p.from; $("bTo").value = p.to; }
      if (p.eur != null && !$("bEur").value) $("bEur").value = inStr(p.eur);
      if (p.tvFee && !$("bTv").value) $("bTv").value = inStr(p.tvFee);
      if (p.kwh != null && !$("bKwh").value) $("bKwh").value = inStr(p.kwh);
      if (p.supplier && !$("bSup").value) $("bSup").value = p.supplier;
      drawBillChk();
      $("bFileName").innerHTML = esc(f.name) + (p.found.length ? ' · <b style="color:var(--rust)">letti ' + p.found.join(", ") + ': controlla</b>' : '');
    }).catch(function () { $("bFileName").textContent = f.name; });
  }
});
$("bSave").addEventListener("click", function () {
  var d = {
    period_from: $("bFrom").value, period_to: $("bTo").value,
    amount_eur: num($("bEur").value), kwh: num($("bKwh").value),
    supplier: $("bSup").value.trim() || null, notes: $("bNotes").value.trim() || null
  };
  if (!okPeriod(d.period_from, d.period_to)) { toast("Controlla il periodo"); return; }
  if (d.amount_eur == null) { toast("Manca l'importo dell'energia"); return; }
  if (!tvMissing) d.tv_fee_eur = num($("bTv").value) || 0;
  var old = bEditId ? bills.filter(function (x) { return x.id === bEditId; })[0] : null;
  var btn = $("bSave"); btn.disabled = true;
  var pre = bFileNew ? Promise.all([uploadPrivate(bFileNew), fileHash(bFileNew)]) : Promise.resolve(null);
  pre.then(function (u) {
    if (u) { d.path = u[0].path; d.mime = u[0].mime; d.file_name = bFileNew.name; d.file_hash = u[1]; }
    return guard(old ? sb.from("energy_bills").update(d).eq("id", old.id) : sb.from("energy_bills").insert(d), "bolletta");
  }).then(function () {
    if (bFileNew && old && old.path) sb.storage.from(BUCKET).remove([old.path]);
    toast("Bolletta salvata"); $("bModal").hidden = true;
    return load();
  }).catch(function () { }).then(function () { btn.disabled = false; });
});
$("bDel").addEventListener("click", function () {
  var old = bills.filter(function (x) { return x.id === bEditId; })[0]; if (!old) return;
  if (!confirm("Elimino la bolletta dal " + fmtD(old.period_from) + " al " + fmtD(old.period_to) + "? Sparisce anche il file, e non si può annullare.")) return;
  guard(sb.from("energy_bills").delete().eq("id", old.id), "elimina bolletta").then(function () {
    if (old.path) sb.storage.from(BUCKET).remove([old.path]);
    toast("Eliminata"); $("bModal").hidden = true;
    return load();
  }).catch(function () { });
});

/* ---------------------------------------------------------------
   la spesa
   --------------------------------------------------------------- */
var YCOL = ["#8C8577", "#4C93C9", "#3E8E5A", "#C49A4A", "#D9663A", "#9A5440"];
function yColor(i, n) { return YCOL[(YCOL.length - n + i + YCOL.length * 10) % YCOL.length]; }

function sumKeys(ks) {
  var o = { eur: 0, tv: 0, n: 0, pEur: 0, pKwh: 0, kwh: 0, vS: 0, vW: 0 };
  ks.forEach(function (k) {
    var a = billAlloc[k]; if (!a) return;
    o.eur += a.eur; o.tv += a.tv; o.n++; o.kwh += a.kwh;
    var cb = costBasis(k); if (cb) { o.pEur += cb.eur; o.pKwh += cb.kwh; }
    var vp = varPriceOf(k); if (vp != null) { o.vS += vp * a.eur; o.vW += a.eur; }
  });
  o.price = o.pKwh >= MIN_KWH_COSTO ? o.pEur / o.pKwh : null;   // costo medio, tutto compreso
  o.vprice = o.vW ? o.vS / o.vW : null;                         // prezzo variabile
  return o;
}

function yearBars(ys) {
  var W = chartW(), narrow = W < 480, H = narrow ? 250 : 260, L = 50, B = narrow ? 58 : 44, T = 26, R = 10;
  lastChartW = W;
  var max = Math.max.apply(null, ys.map(function (y) { return y.s.eur; })) || 1;
  var step = Math.pow(10, Math.floor(Math.log10(max))); if (max / step < 3) step /= 2;
  var nice = Math.ceil(max / step) * step, ph = H - B - T, pw = W - L - R, bw = pw / ys.length;
  var yv = function (v) { return T + ph - v / nice * ph; };
  var s = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
  for (var g = 0; g <= nice + 1e-9; g += step) {
    s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + yv(g) + '" y2="' + yv(g) + '"/>'
      + '<text class="lbl" x="' + (L - 6) + '" y="' + (yv(g) + 4) + '" text-anchor="end">' + fk(g, 0) + ' €</text>';
  }
  ys.forEach(function (y, i) {
    var w = Math.min(bw * 0.56, 110), x = L + i * bw + (bw - w) / 2, cx = L + i * bw + bw / 2;
    s += '<rect x="' + x.toFixed(1) + '" y="' + yv(y.s.eur).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (yv(0) - yv(y.s.eur)).toFixed(1) + '" rx="5" fill="' + y.col + '"' + (y.s.n < 12 ? ' fill-opacity=".55"' : '') + '><title>' + y.y + ': ' + fmtEur(y.s.eur) + '</title></rect>'
      + '<text x="' + cx.toFixed(1) + '" y="' + (yv(y.s.eur) - 8).toFixed(1) + '" text-anchor="middle" font-family="Bricolage Grotesque, system-ui" font-weight="600" font-size="15" fill="var(--ink)">' + fk(y.s.eur, 0) + ' €</text>'
      + '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle" style="font-weight:700;font-size:13px;fill:var(--ink)">' + y.y + '</text>'
      /* su telefono la riga sotto non ci sta: la divido in due */
      + (narrow
        ? '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (H - B + 34) + '" text-anchor="middle">' + fk(y.s.eur / (y.s.n || 1), 0) + ' €/mese</text>'
          + (y.s.n < 12 ? '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (H - B + 49) + '" text-anchor="middle">' + y.s.n + ' mesi</text>' : '')
        : '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + (y.s.n < 12 ? y.s.n + ' mesi · ' : '') + fk(y.s.eur / (y.s.n || 1), 0) + ' €/mese</text>');
  });
  return s + '</svg>';
}

function monthLines(ys) {
  var W = chartW(), H = chartH(W, 250), L = 50, B = 26, T = 12, R = 12;
  lastChartW = W;
  var max = 0;
  ys.forEach(function (y) { monthsOfYear(y.y).forEach(function (k) { if (billAlloc[k]) max = Math.max(max, billAlloc[k].eur); }); });
  max = max || 1;
  var step = Math.pow(10, Math.floor(Math.log10(max))); if (max / step < 3) step /= 2;
  var nice = Math.ceil(max / step) * step, ph = H - B - T, pw = W - L - R, bw = pw / 12;
  var yv = function (v) { return T + ph - v / nice * ph; }, xv = function (m) { return L + (m + 0.5) * bw; };
  var s = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
  for (var g = 0; g <= nice + 1e-9; g += step) {
    s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + yv(g) + '" y2="' + yv(g) + '"/>'
      + '<text class="lbl" x="' + (L - 6) + '" y="' + (yv(g) + 4) + '" text-anchor="end">' + fk(g, 0) + ' €</text>';
  }
  for (var m = 0; m < 12; m++) s += '<text class="lbl" x="' + xv(m).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + xLab(MESI_BREVI[m + 1], bw) + '</text>';
  ys.forEach(function (y, idx) {
    var last = idx === ys.length - 1, seg = [], segs = [];
    monthsOfYear(y.y).forEach(function (k, m) {
      var a = billAlloc[k];
      if (a) seg.push([xv(m), yv(a.eur), k, a.eur]); else if (seg.length) { segs.push(seg); seg = []; }
    });
    if (seg.length) segs.push(seg);
    segs.forEach(function (sg) {
      if (sg.length > 1) s += '<polyline fill="none" stroke="' + y.col + '" stroke-width="' + (last ? 3 : 2) + '" stroke-linejoin="round" points="' + sg.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '"/>';
      sg.forEach(function (p) { s += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (last ? 4.5 : 3.5) + '" fill="' + y.col + '" stroke="var(--paper)" stroke-width="1.5"><title>' + mLong(p[2]) + ': ' + fmtEur(p[3]) + '</title></circle>'; });
    });
  });
  s += '</svg><div class="keys">' + ys.map(function (y) { return '<span><i style="background:' + y.col + '"></i>' + y.y + '</span>'; }).join("") + '</div>';
  return s;
}

function spesaView() {
  if (billsMissing) {
    return '<div class="pane"><h3>Manca un pezzo del database</h3><p class="lead" style="margin:0">Le bollette hanno una tabella loro. Apri Supabase → SQL Editor ed esegui <b>database/schema13.sql</b>, poi ricarica la pagina. Non modifica niente di quello che c\'è già: aggiunge una tabella e ci copia le bollette che avevi messo nei mesi.</p></div>';
  }
  if (!bills.length) {
    return '<div class="pane"><div class="empty" style="padding:40px 10px"><div class="emo">🧾</div><h3>Ancora nessuna bolletta</h3>'
      + '<p style="color:var(--ink-soft)">Scegli tutti i PDF insieme, anche anni interi: li leggo, ti faccio controllare i numeri, e ogni bolletta finisce nei mesi che copre.</p>'
      + '<button class="btn" data-bulk="1">🧾 Carica le bollette</button></div></div>';
  }
  var ks = Object.keys(billAlloc).sort(), lastK = ks[ks.length - 1];
  var all = sumKeys(ks);
  var l12 = []; for (var i = 0; i < 12; i++) l12.push(mAdd(lastK, -i));
  var s12 = sumKeys(l12), p12 = sumKeys(l12.map(function (k) { return mAdd(k, -12); }));
  var yNow = +lastK.slice(0, 4), lm = +lastK.slice(5);
  var ytd = sumKeys(monthsOfYear(yNow).slice(0, lm)), ytdPrev = sumKeys(monthsOfYear(yNow - 1).slice(0, lm));
  var diff = ytdPrev.n ? (ytd.eur - ytdPrev.eur) / ytdPrev.eur * 100 : null;

  var yl = []; for (var y = +ks[0].slice(0, 4); y <= yNow; y++) yl.push(y);
  var ys = yl.map(function (y, i) { return { y: y, s: sumKeys(monthsOfYear(y)), col: yColor(i, yl.length) }; });

  var h = '<div class="sum">'
    + '<div class="sbox"><div class="k">🧾 Speso in tutto</div><div class="v" style="color:var(--rust)">' + fmtEur(all.eur) + '</div><div class="s">di energia, dal ' + mLab(ks[0]) + ', ' + bills.length + (bills.length === 1 ? ' bolletta' : ' bollette')
    + (all.tv > 0.004 ? '<br>+ ' + fmtEur(all.tv) + ' di canone = <b>' + fmtEur(all.eur + all.tv) + ' pagati</b>' : '') + '</div></div>'
    + '<div class="sbox"><div class="k">📅 Ultimi 12 mesi</div><div class="v">' + fmtEur(s12.eur) + '</div><div class="s">' + fmtEur(s12.eur / (s12.n || 1)) + ' al mese'
    + (p12.n >= 6 ? ' · ' + (s12.eur >= p12.eur ? '+' : '') + fk((s12.eur - p12.eur) / p12.eur * 100, 0) + '% sui 12 prima' : '') + '</div></div>'
    + '<div class="sbox"><div class="k">📈 ' + yNow + (lm < 12 ? ' fino a ' + MESI_BREVI[lm].toLowerCase() : '') + '</div><div class="v">' + fmtEur(ytd.eur) + '</div><div class="s">'
    + (diff != null ? '<b style="color:' + (diff > 0 ? 'var(--rust)' : '#3E7A4B') + '">' + (diff > 0 ? '+' : '') + fk(diff, 1) + '%</b> sugli stessi mesi del ' + (yNow - 1) : '&nbsp;') + '</div></div>'
    + '<div class="sbox"><div class="k">⚡ Il kWh</div><div class="v">' + (s12.vprice != null ? fk(s12.vprice, 3) + ' €' : '—') + '</div><div class="s">prezzo variabile, ultimi 12 mesi'
    + (s12.price != null ? '<br>costo medio tutto compreso ' + fk(s12.price, 3) + ' €' : '') + '</div></div>'
    + '</div>';

  h += '<div class="two">'
    + '<div class="pane"><h3>Anno per anno</h3><p class="lead">Quanto abbiamo speso di luce ogni anno. Gli anni a metà sono più chiari: per confrontarli guarda la media al mese.</p>' + yearBars(ys) + '</div>'
    + '<div class="pane"><h3>Mese per mese, un anno sull\'altro</h3><p class="lead">Ogni linea è un anno: si vede subito quale inverno è costato di più.</p>' + monthLines(ys) + '</div>'
    + '</div>';

  /* la tabella anni × mesi */
  h += '<div class="pane"><h3>La tabella della spesa</h3><p class="lead">Euro di energia al mese (senza canone RAI), con le bollette divise fra i mesi che coprono. A destra il canone e il totale pagato. Tocca un mese per aprirlo.</p><div class="tw"><table class="st sp"><thead><tr><th>Anno</th>'
    + MESI_BREVI.slice(1).map(function (m) { return '<th>' + m + '</th>'; }).join("")
    + '<th>Energia</th><th>Canone</th><th>Pagato</th><th>€/mese</th><th>kWh fatt.</th><th>Costo medio<br>€/kWh</th><th>Variabile<br>€/kWh</th></tr></thead><tbody>';
  ys.slice().reverse().forEach(function (y) {
    h += '<tr><td><b><span class="dot" style="background:' + y.col + '"></span>' + y.y + '</b></td>';
    monthsOfYear(y.y).forEach(function (k) {
      var a = billAlloc[k];
      h += a ? '<td class="c" data-gom="' + k + '">' + fk(a.eur, 0) + '</td>' : '<td class="g">·</td>';
    });
    h += '<td><b>' + fmtEur(y.s.eur) + '</b></td><td>' + (y.s.tv > 0.004 ? fmtEur(y.s.tv) : '—') + '</td><td>' + fmtEur(y.s.eur + y.s.tv) + '</td><td>' + fmtEur(y.s.eur / (y.s.n || 1)) + '</td><td>' + (y.s.kwh ? fk(y.s.kwh, 0) : '—') + '</td><td>' + (y.s.price != null ? fk(y.s.price, 3) : '—') + '</td><td>' + (y.s.vprice != null ? fk(y.s.vprice, 3) : '—') + '</td></tr>';
  });
  h += '</tbody></table></div></div>';

  /* come e' stato ricavato il prezzo variabile: si deve poter controllare */
  var sp = Object.keys(supPrice).map(function (k) { return supPrice[k]; })
    .sort(function (a, b) { return String(a.from) < String(b.from) ? -1 : 1; });
  if (sp.length) {
    h += '<div class="pane"><h3>Il prezzo dell\'energia, fornitore per fornitore</h3>'
      + '<p class="lead">Ogni bolletta è una quota fissa più un prezzo per kWh. Dalle bollette di ogni fornitore ricavo i due pezzi con una retta: il prezzo variabile è quello che conta per il risparmio del fotovoltaico, perché le quote fisse si pagano lo stesso.</p>'
      + '<div class="tw"><table class="st sp sup"><thead><tr><th>Fornitore</th><th>Bollette</th><th>Quota fissa<br>€/mese</th><th>Variabile<br>€/kWh</th></tr></thead><tbody>'
      + sp.map(function (x) {
        var come = x.method === "retta" ? "retta su " + x.pts.length + " bollette"
          : x.method === "media" ? "media dei mesi sopra 100 kWh"
          : x.method === "vicino" ? "come " + esc(x.like) + " (poche bollette)" : "non ricavabile";
        return '<tr><td><b>' + esc(x.name) + '</b><small>' + mLab(mKey(x.from)) + ' – ' + mLab(mKey(x.to)) + ' · ' + come + '</small></td><td>' + x.n + '</td>'
          + '<td>' + (x.fixed != null ? fk(x.fixed, 2) : '—') + '</td><td><b>' + (x.vp != null ? fk(x.vp, 3) : '—') + '</b></td></tr>';
      }).join("") + '</tbody></table></div></div>';
  }

  /* l'archivio */
  h += '<div class="pane"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:6px"><h3 style="flex:1">L\'archivio delle bollette</h3>'
    + '<button class="btn-ghost" id="bAddHand">＋ A mano</button><button class="btn" data-bulk="1">🧾 Carica bollette</button></div>'
    + '<p class="lead" style="margin:0">✓ in linea con l\'inverter · ⚠ da controllare · ? non verificabile. Tocca l\'icona per il dettaglio. ' + esc(chkFoot()) + '</p>'
    + '<div class="blist">' + bills.slice().reverse().map(function (b, bi) {
      return billRow(b, '', bi >= 12 && !showAllBills ? ' more' : '');
    }).join("") + '</div>'
    + (bills.length > 12 && !showAllBills ? '<div style="text-align:center;margin-top:10px"><button class="btn-ghost" id="bMore">Mostra tutte (' + bills.length + ')</button></div>' : '')
    + '</div>';
  return h;
}
var showAllBills = false;

/* chiusura delle finestre toccando fuori */
["bbModal", "bModal"].forEach(function (id) {
  $(id).addEventListener("click", function (e) { if (e.target === $(id) && id !== "bbModal") $(id).hidden = true; });
});

/* =====================================================================
   D · IL CONTROLLO DELLE BOLLETTE
   kWh fatturati contro il prelievo dalla rete letto dall'inverter, sul
   periodo intero della bolletta (dal mese di period_from a quello di
   period_to). NON la ripartizione per giorni di computeAlloc(): con le
   bimestrali dà differenze finte di centinaia di kWh al mese.
   La bolletta è sempre un po' più alta (perdite che l'inverter non
   vede): atteso = inverter × (1 + k) + f × mesi, con k e f ricavati
   dalle bollette stesse.
   ===================================================================== */
var chk = { k: 0.015, f: 2, n: 0, how: "valori tipici" };
var billChk = {};    // id bolletta → esito

function billInv(from, to) {
  if (!from || !to) return null;
  var a = mKey(from), b = mKey(to);
  if (b < a) return null;
  var sum = 0, n = 0;
  for (var k = a; k <= b; k = mAdd(k, 1)) {
    var r = rowOf(k), v = r ? num(r.grid_import) : null;
    if (v == null) return { missing: k };
    sum += v; n++;
  }
  return { inv: sum, mo: n };
}
function fitChk() {
  var pts = [];
  bills.forEach(function (b) {
    var kwh = num(b.kwh), x = billInv(b.period_from, b.period_to);
    if (kwh == null || kwh < 50 || !x || x.missing) return;
    pts.push({ y: kwh - x.inv, a: x.inv, b: x.mo });
  });
  /* minimi quadrati senza intercetta: (fatturati − inverter) = k·inverter + f·mesi */
  function solve(p) {
    var aa = 0, ab = 0, bb2 = 0, ay = 0, by = 0;
    p.forEach(function (q) { aa += q.a * q.a; ab += q.a * q.b; bb2 += q.b * q.b; ay += q.a * q.y; by += q.b * q.y; });
    var det = aa * bb2 - ab * ab;
    if (Math.abs(det) < 1e-9) return null;
    return { k: (ay * bb2 - by * ab) / det, f: (aa * by - ab * ay) / det };
  }
  var r = pts.length >= 6 ? solve(pts) : null;
  if (r) {
    /* un conguaglio non deve spostare la regola per tutte: tolgo i punti
       fuori soglia e rifaccio il conto una volta */
    var keep = pts.filter(function (q) {
      var exp = q.a * (1 + r.k) + r.f * q.b;
      return Math.abs(q.a + q.y - exp) <= Math.max(15 * q.b, 0.05 * exp);
    });
    if (keep.length >= 6 && keep.length < pts.length) r = solve(keep) || r;
  }
  if (r && r.k > -0.02 && r.k < 0.1 && r.f > -10 && r.f < 20) chk = { k: r.k, f: r.f, n: pts.length, how: "ricavati da " + pts.length + " bollette" };
  else chk = { k: 0.015, f: 2, n: pts.length, how: "valori tipici (" + (pts.length < 6 ? "meno di 6 bollette confrontabili" : "conto poco credibile") + ")" };
}
function circa(x) { var a = Math.abs(x); return fk(a >= 100 ? Math.round(a / 10) * 10 : Math.round(a), 0); }
/* esito: st "ok" | "warn" | "nv" (non verificabile) */
function checkBill(kwh, from, to) {
  kwh = num(kwh);
  if (!from || !to) return { st: "nv", txt: "Non verificabile: manca il periodo." };
  if (kwh == null) return { st: "nv", txt: "Non verificabile: la bolletta non ha i kWh fatturati." };
  var x = billInv(from, to);
  if (!x) return { st: "nv", txt: "Non verificabile: il periodo non torna." };
  if (x.missing) return { st: "nv", txt: "Non verificabile: manca il prelievo dalla rete di " + mLong(x.missing).toLowerCase() + "." };
  var exp = x.inv * (1 + chk.k) + chk.f * x.mo, diff = kwh - exp, thr = Math.max(15 * x.mo, 0.05 * exp);
  var o = { st: Math.abs(diff) <= thr ? "ok" : "warn", inv: x.inv, mo: x.mo, exp: exp, diff: diff, kwh: kwh };
  var base = "Fatturati " + fk(kwh, 0) + " kWh, l'inverter ne ha letti " + fk(x.inv, 1);
  if (o.st === "ok") o.txt = "In linea. " + base + " (atteso ≈ " + fk(exp, 0) + (Math.round(diff) ? ", differenza " + (diff > 0 ? "+" : "−") + fk(Math.abs(diff), 0) + " kWh" : "") + ").";
  else o.txt = base + ": circa " + circa(diff) + " kWh " + (diff > 0 ? "in più" : "in meno") + " del normale. Controlla se la lettura è stimata o se c'è un conguaglio.";
  return o;
}
function computeBillChecks() {
  fitChk();
  billChk = {};
  bills.forEach(function (b) { billChk[b.id] = checkBill(b.kwh, b.period_from, b.period_to); });
}
function chkIcon(c) { return c.st === "ok" ? "✓" : c.st === "warn" ? "⚠" : "?"; }
function chkFoot() {
  return "Il confronto è sul periodo intero: atteso = inverter × " + fk(1 + chk.k, 3) + " + " + fk(chk.f, 1) + " kWh al mese (" + chk.how + "). "
    + "In linea fino a 15 kWh al mese o al 5%.";
}

function renderAlerts() {
  var el = $("alerts"); if (!el) return;
  var w = bills.filter(function (b) { return billChk[b.id] && billChk[b.id].st === "warn"; });
  if (!w.length) { el.innerHTML = ""; return; }
  el.innerHTML = '<div class="warnbox" style="margin:0 0 14px">⚠️ <b>' + w.length + (w.length === 1 ? ' bolletta da controllare' : ' bollette da controllare') + '</b>: '
    + w.map(function (b) { var c = billChk[b.id]; return perLab(b.period_from, b.period_to) + ' (' + (c.diff > 0 ? '+' : '−') + circa(c.diff) + ' kWh)'; }).join(", ")
    + '. <a href="#" id="alGo" style="color:var(--rust);font-weight:700">Apri l\'archivio</a></div>';
  $("alGo").addEventListener("click", function (e) {
    e.preventDefault(); view = "spesa"; showAllBills = true; render(); window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

/* la finestra della bolletta: il controllo si aggiorna mentre scrivi */
function drawBillChk() {
  var el = $("bChk"); if (!el) return;
  var c = checkBill($("bKwh").value, $("bFrom").value, $("bTo").value);
  el.className = "chkbox " + c.st;
  el.innerHTML = '<b>' + chkIcon(c) + ' ' + (c.st === "ok" ? "In linea con l'inverter" : c.st === "warn" ? "Da controllare" : "Non verificabile") + '</b><span>' + esc(c.txt) + '</span>';
}
$("bModal").addEventListener("input", drawBillChk);
$("bModal").addEventListener("change", drawBillChk);

/* =====================================================================
   E · GLI INVERNI A CONFRONTO: GRADI GIORNO
   Bruino (TO), zona climatica E. Gradi giorno di riscaldamento, base
   20 °C: somma di max(0, 20 − media del giorno). Di raffrescamento,
   base 24 °C: somma di max(0, media − 24). Temperature dall'archivio
   gratuito di Open-Meteo; i mesi chiusi si salvano in energy_months
   (hdd, cdd), il mese in corso resta solo in memoria.
   ===================================================================== */
var LAT = 45.02, LON = 7.47;
var ddMem = {};          // "2026-12" → { hdd, cdd, days, full } scaricati adesso
var ddState = "";        // "" | "loading" | "ok" | "fail"
var ddColsMissing = false;
var WINTER = [10, 11, 12, 1, 2, 3, 4], SUMMER = [6, 7, 8, 9];
var MIN_DD = 30;         // sotto questi gradi giorno il rapporto kWh/GG non vuol dire niente
var MESI_MIN = ["", "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

function daysIn(k) { return new Date(+k.slice(0, 4), +k.slice(5), 0).getDate(); }
function isoDay(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function ddOf(k) {
  var r = rowOf(k);
  if (r && num(r.hdd) != null) return { hdd: num(r.hdd), cdd: num(r.cdd) || 0, full: true, days: daysIn(k) };
  return ddMem[k] || null;
}
function loadTemps() {
  if (ddState === "loading") return;
  var cur = thisMonth();
  var need = rows.map(function (r) { return mKey(r.month); }).filter(function (k) {
    if (k > cur) return false;
    var d = ddOf(k);
    return !d || !d.full;
  });
  if (need.indexOf(cur) < 0 && !(ddMem[cur] && ddState === "ok")) need.push(cur);
  need.sort();
  if (!need.length) return;
  var y = new Date(); y.setDate(y.getDate() - 1);
  var end = isoDay(y), start = need[0] + "-01";
  if (start > end) return;   // il primo del mese: ancora niente
  ddState = "loading";
  function url(e) {
    return "https://archive-api.open-meteo.com/v1/archive?latitude=" + LAT + "&longitude=" + LON
      + "&daily=temperature_2m_mean&timezone=Europe%2FRome&start_date=" + start + "&end_date=" + e;
  }
  function get(e, again) {
    return fetch(url(e)).then(function (res) { return res.json(); }).then(function (j) {
      /* se l'archivio non arriva ancora a ieri lo dice («out of allowed
         range … to AAAA-MM-GG»): riprovo una volta fino a quella data */
      if (j && j.error) {
        var m = String(j.reason || "").match(/to (\d{4}-\d{2}-\d{2})/);
        if (again && m && m[1] >= start) return get(m[1], false);
        throw new Error(j.reason || "errore");
      }
      return j;
    });
  }
  get(end, true).then(function (j) {
    var t = j.daily && j.daily.time || [], v = j.daily && j.daily.temperature_2m_mean || [], by = {};
    t.forEach(function (d, i) {
      if (v[i] == null) return;
      var k = d.slice(0, 7), o = by[k] || (by[k] = { hdd: 0, cdd: 0, days: 0 });
      o.hdd += Math.max(0, 20 - v[i]); o.cdd += Math.max(0, v[i] - 24); o.days++;
    });
    var save = [];
    Object.keys(by).forEach(function (k) {
      var o = by[k];
      o.hdd = Math.round(o.hdd * 10) / 10; o.cdd = Math.round(o.cdd * 10) / 10;
      /* definitivo solo un mese chiuso con tutti i giorni: mai il mese in corso */
      o.full = k < cur && o.days === daysIn(k);
      ddMem[k] = o;
      var r = rowOf(k);
      if (o.full && r && num(r.hdd) == null) save.push({ month: mDate(k), hdd: o.hdd, cdd: o.cdd });
    });
    ddState = "ok";
    if (save.length && !ddColsMissing) {
      /* solo le due colonne nuove: il resto della riga non viene toccato */
      sb.from("energy_months").upsert(save, { onConflict: "month" }).then(function (x) {
        if (x.error) { console.warn("gradi giorno non salvati", x.error); return; }
        save.forEach(function (p) { var r = rowOf(mKey(p.month)); if (r) { r.hdd = p.hdd; r.cdd = p.cdd; } });
      });
    }
    rerenderKeepScroll();
  }).catch(function (e) {
    console.warn("Open-Meteo", e);
    ddState = "fail";
    rerenderKeepScroll();
  });
}
function rerenderKeepScroll() {
  if (view === "spesa") return;
  var y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

/* «l'8%», «l'11%», «il 12%» */
function artPct(n) { var s = fk(Math.abs(n), 0); return (/^(8|11$|11\.|11,)/.test(s) ? "l'" : "il ") + s + "%"; }
function climaOf(r, filter) {
  var t = 0, any = false;
  devs.forEach(function (d) {
    if (d.category !== "clima" || (filter && !filter(d))) return;
    var v = mVal(r, d.id); if (v == null) return;
    t += v; any = true;
  });
  return any ? t : null;
}

/* Vista Mese: i gradi giorno accanto al consumo del clima */
function ddMonthBox(k, s) {
  var d = ddOf(k), m = +k.slice(5);
  if (!d) {
    if (ddState === "fail") return '<div class="ddbox">🌡️ Temperature non disponibili, riprovo più tardi.</div>';
    if (ddState === "loading") return '<div class="ddbox">🌡️ Carico le temperature…</div>';
    return '';
  }
  var hot = SUMMER.indexOf(m) >= 0 || (m === 5 && d.cdd > d.hdd);
  var val = hot ? d.cdd : d.hdd, key = hot ? "cdd" : "hdd";
  var others = [];
  rows.concat([]).forEach(function (r) {
    var kk = mKey(r.month); if (kk === k || +kk.slice(5) !== m) return;
    var o = ddOf(kk); if (o && o.full) others.push(o[key]);
  });
  Object.keys(ddMem).forEach(function (kk) {
    if (kk === k || +kk.slice(5) !== m || rowOf(kk)) return;
    if (ddMem[kk].full) others.push(ddMem[kk][key]);
  });
  var h = '<div class="ddbox">🌡️ <b>' + MESI_MIN[m] + ' ' + k.slice(0, 4) + (d.full ? '' : ' (finora, ' + d.days + (d.days === 1 ? ' giorno' : ' giorni') + ')') + ': '
    + fk(val, 0) + (hot ? ' gradi giorno di raffrescamento' : ' gradi giorno') + '</b>';
  if (others.length && d.full) {
    var avg = others.reduce(function (a, x) { return a + x; }, 0) / others.length;
    if (avg > 0) {
      var p = (val / avg - 1) * 100;
      h += ', ' + (Math.abs(p) < 0.5 ? 'come la media' : artPct(p) + ' ' + (hot ? (p > 0 ? 'più caldo' : 'più fresco') : (p > 0 ? 'più freddo' : 'più mite')) + ' della media')
        + ' dei tuoi ' + MESI_MIN[m] + ' (' + others.length + (others.length === 1 ? ' altro' : ' altri') + ')';
    }
  }
  var r = rowOf(k), cl = r ? climaOf(r) : null;
  if (cl != null) {
    h += '<br>Clima ' + fk(cl, 0) + ' kWh';
    if (val > 0) h += ' · <b>' + fk(cl / val, 2) + ' kWh per grado giorno</b>';
  }
  return h + '</div>';
}

/* una stagione: le sue chiavi di mese, per inverno (ott→apr) o estate */
function seasonOf(k, kind) {
  var y = +k.slice(0, 4), m = +k.slice(5);
  if (kind === "w") { if (WINTER.indexOf(m) < 0) return null; return m >= 10 ? y : y - 1; }
  return SUMMER.indexOf(m) >= 0 ? y : null;
}
function seasonLab(y, kind) { return kind === "w" ? y + "/" + String(y + 1).slice(2) : String(y); }
/* kWh clima e gradi giorno di una stagione, sui mesi dati e sui
   dispositivi dati (quelli misurati in tutti quei mesi) */
function seasonSum(ks, ids, key) {
  var o = { kwh: 0, casa: 0, int: 0, dd: 0 };
  ks.forEach(function (k) {
    var r = rowOf(k);
    o.dd += ddOf(k)[key];
    ids.forEach(function (id) {
      var d = devById(id), v = mVal(r, id) || 0;
      o.kwh += v; if (isInt(d)) o.int += v; else o.casa += v;
    });
  });
  return o;
}
function fullDevs(ks) {
  return devs.filter(function (d) {
    if (d.category !== "clima") return false;
    var st = devStart(d);
    return ks.length && ks.every(function (k) { return mVal(rowOf(k), d.id) != null && !!st && k >= st; });
  }).map(function (d) { return d.id; });
}
function seasons(kind) {
  var key = kind === "w" ? "hdd" : "cdd", cur = thisMonth(), by = {}, out = [];
  rows.forEach(function (r) {
    var k = mKey(r.month), sy = seasonOf(k, kind), d = ddOf(k);
    if (sy == null || k >= cur || !d || !d.full) return;
    if (climaOf(r) == null) return;
    (by[sy] || (by[sy] = [])).push(k);
  });
  Object.keys(by).sort().forEach(function (sy) {
    var ks = by[sy].sort(), ids = fullDevs(ks), o = seasonSum(ks, ids, key);
    var all = kind === "w" ? 7 : 4;
    /* d'estate pochi gradi giorno danno rapporti senza senso (37 kWh per
       grado giorno con 11 GG): sotto MIN_DD niente rapporto */
    out.push({ y: +sy, lab: seasonLab(+sy, kind), ks: ks, ids: ids, s: o, ratio: o.dd >= MIN_DD && ids.length ? o.kwh / o.dd : null, full: ks.length === all });
  });
  /* il confronto con la stagione prima: stessi mesi e stessi dispositivi */
  out.forEach(function (x, i) {
    if (!i) return;
    var p = out[i - 1];
    var cm = function (k) { return +k.slice(5); };
    var common = x.ks.filter(function (k) { return p.ks.some(function (q) { return cm(q) === cm(k); }); });
    var pk = p.ks.filter(function (q) { return common.some(function (k) { return cm(k) === cm(q); }); });
    var ids = fullDevs(common).filter(function (id) { return fullDevs(pk).indexOf(id) >= 0; });
    if (!common.length || !ids.length) return;
    var a = seasonSum(common, ids, key), b = seasonSum(pk, ids, key);
    if (!(a.dd >= MIN_DD && b.dd >= MIN_DD && b.kwh > 0)) return;
    x.cmp = { pct: ((a.kwh / a.dd) / (b.kwh / b.dd) - 1) * 100, n: ids.length, sameMonths: common.length === x.ks.length && pk.length === p.ks.length, months: common };
  });
  return out;
}
/* «−12%» in verde se si consuma meno, «+5%» in ruggine se di più, «0%» */
function pctHtml(p) {
  var r = Math.round(p);
  if (!r) return '<b>0%</b>';
  return '<b style="color:' + (r > 0 ? 'var(--rust)' : '#3E7A4B') + '">' + (r > 0 ? '+' : '−') + fk(Math.abs(r), 0) + '%</b>';
}
function monthsSpan(ks) {
  var ms = ks.map(function (k) { return MESI_BREVI[+k.slice(5)].toLowerCase(); });
  return ms.length <= 2 ? ms.join(" e ") : ms[0] + "–" + ms[ms.length - 1];
}

function seasonChart(list) {
  /* il riquadro degli inverni è a tutta larghezza: lo disegno a quella misura */
  var W = chartW(true), H = chartH(W, 210), L = 40, B = 26, T = 22, R = 8;
  lastChartW = W;
  var max = Math.max.apply(null, list.map(function (x) { return x.ratio || 0; })) || 1;
  var step = max > 2 ? 0.5 : max > 1 ? 0.25 : 0.1, nice = Math.ceil(max / step) * step;
  var ph = H - B - T, pw = W - L - R, bw = pw / list.length;
  var yv = function (v) { return T + ph - v / nice * ph; };
  var s = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
  for (var g = 0; g <= nice + 1e-9; g += step) {
    s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + yv(g).toFixed(1) + '" y2="' + yv(g).toFixed(1) + '"/>'
      + '<text class="lbl" x="' + (L - 6) + '" y="' + (yv(g) + 4).toFixed(1) + '" text-anchor="end">' + fk(g, step < 0.25 ? 1 : 2) + '</text>';
  }
  list.forEach(function (x, i) {
    if (x.ratio == null) return;
    var w = Math.min(bw * 0.58, 70), cx = L + i * bw + bw / 2, x0 = cx - w / 2;
    var vc = x.s.casa / x.s.dd, vi = x.s.int / x.s.dd;
    s += '<rect x="' + x0.toFixed(1) + '" y="' + yv(vc).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (yv(0) - yv(vc)).toFixed(1) + '" fill="' + CATS.clima.col + '"' + (x.full ? '' : ' fill-opacity=".55"') + '><title>' + x.lab + ' · casa: ' + fk(vc, 2) + ' kWh/GG</title></rect>'
      + '<rect x="' + x0.toFixed(1) + '" y="' + yv(vc + vi).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (yv(vc) - yv(vc + vi)).toFixed(1) + '" fill="' + COL_INT + '"' + (x.full ? '' : ' fill-opacity=".55"') + '><title>' + x.lab + ' · piano interrato: ' + fk(vi, 2) + ' kWh/GG</title></rect>'
      + '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (yv(x.ratio) - 6).toFixed(1) + '" text-anchor="middle" style="font-weight:700;fill:var(--ink)">' + fk(x.ratio, 2) + '</text>'
      + '<text class="lbl" x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + x.lab + (x.full ? '' : '*') + '</text>';
  });
  return s + '</svg><div class="keys"><span><i style="background:' + CATS.clima.col + '"></i>Casa</span><span><i style="background:' + COL_INT + '"></i>Piano interrato</span>'
    + (list.some(function (x) { return !x.full; }) ? '<span>* stagione incompleta</span>' : '') + '</div>';
}

function seasonTable(list, kind, hlYear) {
  var unit = kind === "w" ? "GG" : "GG raffr.";
  var h = '<div class="tw"><table class="st ss"><thead><tr><th>' + (kind === "w" ? "Inverno" : "Estate") + '</th><th>Mesi</th><th>' + unit + '</th><th>kWh clima</th><th>kWh/GG</th><th>casa</th><th>interrato</th><th>Δ a parità<br>di clima</th></tr></thead><tbody>';
  list.slice().reverse().forEach(function (x) {
    var hl = hlYear != null && (x.y === hlYear || (kind === "w" && x.y === hlYear - 1));
    h += '<tr class="' + (hl ? 'hl' : '') + '"><td><b>' + x.lab + '</b><small>' + x.ids.length + (x.ids.length === 1 ? ' dispositivo' : ' dispositivi') + '</small></td>'
      + '<td>' + (x.full ? 'tutti' : monthsSpan(x.ks)) + '</td><td>' + fk(x.s.dd, 0) + '</td><td>' + fk(x.s.kwh, 0) + '</td>'
      + '<td><b>' + (x.ratio != null ? fk(x.ratio, 2) : '—') + '</b></td>'
      + '<td>' + (x.ratio != null ? fk(x.s.casa / x.s.dd, 2) : '—') + '</td><td>' + (x.ratio != null ? fk(x.s.int / x.s.dd, 2) : '—') + '</td>'
      + '<td>' + (x.cmp ? pctHtml(x.cmp.pct) : '—') + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

function climaPane(hlYear) {
  var h = '<div class="pane"><h3>🌡️ Inverni a confronto</h3>';
  var w = seasons("w");
  if (!w.length) {
    if (ddState === "fail") return h + '<p class="lead" style="margin:0">Temperature non disponibili, riprovo più tardi.</p></div>';
    if (ddState === "loading" || ddState === "") return h + '<p class="lead" style="margin:0">Carico le temperature…</p></div>';
    return h + '<p class="lead" style="margin:0">Servono i kWh mensili del clima nei mesi da ottobre ad aprile.</p></div>';
  }
  /* la frase chiave: l'ultima stagione */
  var last = w[w.length - 1], key = "";
  var inCorso = !last.full && thisMonth() <= (last.y + 1) + "-04";
  key = 'Inverno ' + last.lab + (last.full ? '' : ' (' + monthsSpan(last.ks) + (inCorso ? ', finora' : '') + ')') + ': <b>' + fk(last.ratio, 2) + ' kWh per grado giorno</b>';
  if (last.cmp) {
    key += ', ' + pctHtml(last.cmp.pct) + ' rispetto '
      + (last.cmp.sameMonths ? 'al ' : 'agli stessi mesi del ') + w[w.length - 2].lab + ' a parità di freddo';
    if (last.cmp.n !== last.ids.length) key += ' <span class="kn">(confronto sui ' + last.cmp.n + ' dispositivi misurati in entrambe)</span>';
  }
  h += '<p class="lead">Il consumo del clima diviso per i gradi giorno: quanto freddo ha fatto. Così un inverno mite e uno rigido si possono confrontare. Ottobre–aprile, solo i mesi chiusi.</p>'
    + '<div class="keyline">' + key + '.</div>'
    + seasonChart(w) + seasonTable(w, "w", hlYear);
  var s = seasons("s").filter(function (x) { return x.s.kwh >= 50 && x.s.dd > 0; });
  if (s.some(function (x) { return x.ratio != null; })) {
    h += '<h4 class="sh4">☀️ Estati a confronto</h4><p class="lead">Giugno–settembre, con i gradi giorno di raffrescamento (base 24 °C). Sotto i ' + MIN_DD + ' gradi giorno il rapporto non ha senso e non lo mostro.</p>' + seasonTable(s, "s", hlYear);
  }
  if (ddState === "fail") h += '<div class="infobox">Le temperature dei mesi più recenti non sono disponibili, riprovo più tardi.</div>';
  h += '<div class="infobox">Gradi giorno di Bruino (lat 45,02, lon 7,47) dall\'archivio di Open-Meteo, base 20 °C come la norma italiana. Il confronto fra due stagioni usa gli stessi mesi e solo i dispositivi misurati in entrambe.</div>';
  return h + '</div>';
}

/* =====================================================================
   A · LA FINESTRA «CONSUMI DELL'ANNO»
   ===================================================================== */
var yYear = null;
function openYears(y) {
  if (dyMissing) { toast("Prima esegui database/schema15.sql su Supabase"); return; }
  var ys = years();
  Object.keys(devYears).forEach(function (k) { if (ys.indexOf(+k) < 0) ys.push(+k); });
  ys.sort(function (a, b) { return b - a; });
  y = y || (view === "anno" ? curYear : ys[0]);
  if (ys.indexOf(y) < 0) ys.unshift(y);
  $("ySel").innerHTML = ys.map(function (x) { return '<option' + (x === y ? ' selected' : '') + '>' + x + '</option>'; }).join("");
  fillYears(y);
  $("yModal").hidden = false;
}
function fillYears(y) {
  yYear = y;
  var yr = rows.filter(function (r) { return mKey(r.month).slice(0, 4) === String(y); });
  var h = "";
  ["clima", "acqua", "elettro"].forEach(function (c) {
    var list = devs.filter(function (d) { return d.category === c && (d.active || annualOf(y, d.id) != null); });
    if (!list.length) return;
    h += '<div class="dg"><h4><span class="sw" style="background:' + CATS[c].col + '"></span>' + esc(CATS[c].nome) + '</h4>';
    list.forEach(function (d) {
      var yi = yearInfo(d, y, yr), a = annualOf(y, d.id);
      var from = yi.n ? 'dai mesi: ' + fk(yi.months, 1) + ' kWh · ' + yi.n + (yi.n === 1 ? ' mese' : ' mesi') : 'dai mesi: nessun dato';
      h += '<label class="yin"><span class="nm">' + esc(d.name) + '<small>' + from + '</small></span>'
        + '<input type="text" inputmode="decimal" data-ydev="' + d.id + '" placeholder="kWh" value="' + inStr(a) + '"></label>';
    });
    h += '</div>';
  });
  $("yList").innerHTML = h || '<p class="orig">Nessun dispositivo attivo.</p>';
}
$("ySel").addEventListener("change", function () { fillYears(+$("ySel").value); });
$("yX").addEventListener("click", function () { $("yModal").hidden = true; });
$("yCanc").addEventListener("click", function () { $("yModal").hidden = true; });
$("yModal").addEventListener("click", function (e) { if (e.target === $("yModal")) $("yModal").hidden = true; });
$("dYears").addEventListener("click", function () { $("dModal").hidden = true; openYears(view === "anno" ? curYear : null); });
$("ySave").addEventListener("click", function () {
  var y = yYear, up = [], del = [], bad = [];
  document.querySelectorAll("#yList input[data-ydev]").forEach(function (i) {
    var id = i.dataset.ydev, raw = i.value.trim(), v = num(raw), ex = devYears[y] && devYears[y][id];
    if (!raw) { if (ex) del.push(ex.id); return; }   // vuoto = cancella la riga annuale
    if (v == null || v < 0) { bad.push(i); return; }
    if (!ex || Math.abs(num(ex.kwh) - v) > 0.004) up.push({ year: y, device_id: id, kwh: r2(v) });
  });
  if (bad.length) { bad[0].focus(); toast("Controlla i kWh scritti"); return; }
  if (!up.length && !del.length) { $("yModal").hidden = true; return; }
  var b = $("ySave"); b.disabled = true; b.textContent = "Salvo…";
  var p = up.length ? guard(sb.from("energy_device_years").upsert(up, { onConflict: "year,device_id" }), "consumi annuali") : Promise.resolve();
  p.then(function () {
    return del.length ? guard(sb.from("energy_device_years").delete().in("id", del), "cancella annuali") : null;
  }).then(function () {
    toast("Consumi del " + y + " salvati");
    $("yModal").hidden = true;
    view = "anno"; curYear = y;
    return load();
  }).catch(function () { }).then(function () { b.disabled = false; b.textContent = "Salva"; });
});

requireAuth().then(load);
