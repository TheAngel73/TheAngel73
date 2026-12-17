"use strict";
// ================================================================ utilità
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const LABELS = {red: "Rossa", yellow: "Gialla", green: "Verde", blue: "Blu", purple: "Viola"};
const PAGE = 300;

async function api(url, body) {
  // la vista attuale accompagna i comandi: Annulla ci riporta qui
  if (body && typeof body === "object" && !Array.isArray(body) && typeof S !== "undefined") body = {...body, _scope: S.scope};
  const opt = body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)};
  const r = await fetch(url, opt);
  const data = await r.json().catch(() => ({}));
  if (data.nocatalog && CAT) { location.reload(); throw new Error("Catalogo chiuso"); }
  if (!r.ok || data.error) throw new Error(data.error || `Errore ${r.status}`);
  return data;
}
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = isError ? "error" : ""; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, isError ? 6000 : 2500);
}
async function safe(fn) { try { return await fn(); } catch (e) { toast(e.message, true); } }
// catalogo aperto: {path, name, protected, uid}. Le preferenze di vista sono per catalogo.
let CAT = null;
const GLOBAL_KEYS = new Set(["zoom", "sort", "pairs"]);
const skey = k => "fc:" + (GLOBAL_KEYS.has(k) || !CAT ? "" : CAT.uid + ":") + k;
// "v" cambia quando cambia il file: così il browser non mostra miniature vecchie
const VERS = new Map();
const qv = id => `?c=${CAT ? CAT.uid : ""}&v=${VERS.get(id) || ""}`;
// Le immagini arrivano da un indirizzo diverso da quello dei comandi (127.0.0.1 invece di
// localhost): il browser apre al massimo 6 collegamenti per indirizzo, e così i comandi
// (clic, stelle, informazioni) non restano in coda dietro alle miniature in preparazione.
const IMG_BASE = location.hostname === "localhost" ? `${location.protocol}//127.0.0.1:${location.port}`
  : location.hostname === "127.0.0.1" ? `${location.protocol}//localhost:${location.port}` : "";
const thumbURL = id => `${IMG_BASE}/thumb/${id}${qv(id)}`;
const previewURL = id => `${IMG_BASE}/preview/${id}${qv(id)}`;
const store = {
  get(k, d) { try { const v = localStorage.getItem(skey(k)); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(skey(k), JSON.stringify(v)); } catch {} },
};
// Larghezza dei pannelli laterali: si trascina il bordo, doppio clic torna alla misura normale.
// Vale per tutti i cataloghi (localStorage diretto, non store). Alla griglia restano almeno 420 px
// (560 se la finestra è stretta).
function panelResize(gripSel, panelSel, prop, key, MIN, DEF, MAXW, dir) {
  const grip = $(gripSel), lay = $("#layout");
  const other = () => prop === "--side-w" ? $("#info").getBoundingClientRect().width : $("#sidebar").getBoundingClientRect().width;
  // finestra stretta (sotto i 1200 px): pannelli un po' più sottili e più spazio alla griglia
  const narrow = () => innerWidth < 1200;
  const min = () => narrow() ? Math.round(MIN * .85) : MIN;
  const max = () => Math.max(min(), Math.min(MAXW, innerWidth - other() - (narrow() ? 560 : 420)));
  const stored = () => { try { return +localStorage.getItem(key) || DEF; } catch { return DEF; } };
  const set = (w, save) => {
    w = Math.round(Math.max(min(), Math.min(max(), w)));
    lay.style.setProperty(prop, w + "px");
    if (save) try { localStorage.setItem(key, String(w)); } catch {}
  };
  set(stored(), false);
  let start = null;
  grip.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    start = {x: e.clientX, w: $(panelSel).getBoundingClientRect().width};
    grip.classList.add("on"); document.body.classList.add("resizing");
  });
  grip.addEventListener("pointermove", e => { if (start) set(start.w + dir * (e.clientX - start.x), false); });
  const end = () => {
    if (!start) return; start = null;
    grip.classList.remove("on"); document.body.classList.remove("resizing");
    set($(panelSel).getBoundingClientRect().width, true);
  };
  grip.addEventListener("pointerup", end); grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => set(DEF, true));
  // finestra stretta: si restringe senza dimenticare la larghezza scelta
  addEventListener("resize", () => set(stored(), false));
}
panelResize("#side-grip", "#sidebar", "--side-w", "fc-side-w", 200, 280, 600, 1);
panelResize("#info-grip", "#info", "--info-w", "fc-info-w", 260, 300, 560, -1);
function fmtDate(t) {
  if (!t) return "—";
  const [d, h] = t.split("T");
  const [y, m, g] = d.split("-");
  return `${g}/${m}/${y}${h ? " " + h.slice(0, 5) : ""}`;
}
function fmtSize(b) {
  if (!b) return "—";
  return b > 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1e3) + " KB";
}

// ================================================================ stato
const S = {
  tree: null, scope: "all",
  total: 0, pages: new Map(), loading: new Set(), version: 0,
  sel: new Set(), anchor: -1, cursor: -1,
  expanded: new Set(),
  cols: 1, cw: 180, ch: 200,
  detail: null,
};

// JPG e RAW con lo stesso nome (es. DNG + JPG ritoccato) mostrati come una foto sola:
// il server nasconde il RAW e lo allega al JPG (it.p = {id, x}). Le operazioni sulla
// selezione valgono per entrambi (selIds), aprire ed esportare solo per quello mostrato.
const PAIR = new Map();       // id del JPG -> {id, x} del RAW gemello
// Varianti (suffissi come «bn», «seppia», «ai», scelti in Libreria › Suffissi delle varianti):
// il server le nasconde dietro alla foto principale (it.w = [{id, x, n, k}], k = suffisso).
// Valgono come i RAW gemelli: selezione sì (selIds), aprire ed esportare no.
const VARS = new Map();       // id della foto mostrata -> varianti
// etichette sotto la miniatura: con un solo file in più si vede il suo formato (JPG DNG),
// con di più solo quanti sono (JPG +3), così il nome resta leggibile; l'elenco è nel suggerimento
function altChips(it) {
  const more = altsOf(it).slice(1);
  if (!more.length) return "";
  if (more.length === 1) { const a = more[0];
    return `<span class="ext alt" title="${a.k ? `Variante «${esc(a.k)}»: ${esc(a.n)}` : `Anche in ${esc(a.lab)} con lo stesso nome`}">${esc(a.lab)}</span>`; }
  return `<span class="ext alt" title="Anche: ${esc(more.map(a => a.lab).join(", "))}">+${more.length}</span>`;
}
// tutte le versioni di una foto della griglia: lei, il RAW gemello e le varianti ({id, n, lab})
function altsOf(it) {
  if (!it) return [];
  const out = [{id: it.id, n: it.n, lab: (it.x || "").toUpperCase()}];
  if (it.p) out.push({id: it.p.id, n: splitName(it.n)[0] + "." + it.p.x, lab: it.p.x.toUpperCase()});
  for (const v of it.w || []) out.push({id: v.id, n: v.n, lab: (v.k || v.x).toUpperCase(), k: v.k});
  return out;
}
// Pile (solo nelle raccolte): la copertina porta {id della pila, n foto}. Le informazioni
// complete (componenti) si chiedono a /api/stacks/ID e restano in STACKINFO.
const STACK = new Map(), STACKINFO = new Map();
async function stackInfo(sid, fresh = false) {
  if (!fresh && STACKINFO.has(sid)) return STACKINFO.get(sid);
  const d = await api(`/api/stacks/${sid}`); STACKINFO.set(sid, d); return d;
}
const curCollection = () => { const [k, v] = S.scope.split(":"); return k === "collection" && S.tree.collections.find(c => c.id == v && !c.set); };
// componenti delle pile selezionate (per togliere dalla raccolta la pila intera)
async function withStacks(ids) {
  const out = new Set(ids);
  for (const id of ids) { const st = STACK.get(id); if (st) (await stackInfo(st.id)).photos.forEach(p => out.add(p.id)); }
  return [...out];
}
const withPairs = ids => { const out = new Set(ids); for (const id of ids) { const p = PAIR.get(id); if (p) out.add(p.id); for (const v of VARS.get(id) || []) out.add(v.id); } return [...out]; };

function params(extra = {}) {
  const [sort, dir] = $("#sort").value.split(":");
  const p = {scope: S.scope, deep: $("#deep").checked ? "1" : "0", q: $("#search").value,
    geo: S.geo ? `${S.geo.s},${S.geo.w},${S.geo.n},${S.geo.e}` : "", ...S.f, sort, dir, pairs: S.pairs ? "1" : "", ...extra};
  return new URLSearchParams(Object.entries(p).filter(([, v]) => v !== "" && v != null)).toString();
}

// ================================================================ griglia virtuale
const scroller = $("#grid-scroll"), space = $("#grid-space");
const cells = new Map();   // indice -> elemento

function itemAt(i) { const pg = S.pages.get(Math.floor(i / PAGE)); return pg ? pg[i % PAGE] : undefined; }

async function loadPage(p) {
  if (S.pages.has(p) || S.loading.has(p)) return;
  S.loading.add(p);
  const v = S.version;
  try {
    const data = await api(`/api/photos?${params({offset: p * PAGE, limit: PAGE})}`);
    if (v !== S.version) return;
    S.total = data.total;
    for (const it of data.items) { VERS.set(it.id, it.v); if (it.p) PAIR.set(it.id, it.p); else PAIR.delete(it.id);
      if (it.w) VARS.set(it.id, it.w); else VARS.delete(it.id);
      if (it.s) STACK.set(it.id, it.s); else STACK.delete(it.id); }
    S.pages.set(p, data.items);
    // le coppie JPG + RAW contano come una foto: se i file sono di più lo dice, così il numero
    // torna con quello della barra laterale (che conta i file)
    const vc = $("#view-count"), nf = data.files || data.total;
    vc.textContent = `· ${data.total.toLocaleString("it-IT")} ${S.scope === "video" ? "video" : "foto"}` +
      (nf > data.total ? ` (${nf.toLocaleString("it-IT")} file)` : "");
    vc.title = nf > data.total ? `${(nf - data.total).toLocaleString("it-IT")} coppie JPG + RAW con lo stesso nome contano come una foto sola` : "";
    layout();
  } catch (e) { toast(e.message, true); }
  finally { S.loading.delete(p); }
}

async function reload(keepScroll = false) {
  S.version++;
  S.pages.clear(); S.loading.clear(); STACKINFO.clear();
  for (const el of cells.values()) dropCell(el);
  cells.clear();
  if (!keepScroll) { S.sel.clear(); S.cursor = S.anchor = -1; scroller.scrollTop = 0; }
  // se la vista tarda (raccolte o set molto grandi, NAS lento) compare un indicatore
  const v = S.version, ld = $("#grid-loading");
  if (!keepScroll) $("#view-count").textContent = "";        // il numero della vista precedente non vale più
  const ldT = setTimeout(() => { if (v === S.version) ld.hidden = false; }, 350);
  try { await loadPage(0); }
  finally { clearTimeout(ldT); if (v === S.version) ld.hidden = true; }
  if (!keepScroll) showInfo();
  if (S.total === 0) space.innerHTML = `<div class="empty">${emptyMessage()}</div>`;
}

function emptyMessage() {
  if (S.tree && S.tree.stats.total === 0)
    return "Il catalogo è vuoto.<br>Dal menu <b>Libreria</b> puoi <b>importare il catalogo di Lightroom</b><br>oppure <b>aggiungere una cartella</b> di foto dal NAS.";
  const f = activeFilters();
  if (f.length) return `Nessuna foto corrisponde ${f.length > 1 ? "ai filtri" : "al filtro"}: <b>${f.map(x => esc(x.text)).join(" · ")}</b>.
    <br><button class="primary" data-clear-filters>Togli i filtri</button>`;
  const [k, v] = S.scope.split(":");
  const c = k === "collection" && S.tree && S.tree.collections.find(c => c.id == v);
  if (c && !c.set) return `La raccolta «${esc(c.name)}» è vuota.<br>Per aggiungere foto trascinale dalla griglia sul suo nome qui a sinistra,<br>oppure selezionale e premi <b>C</b>.`;
  return "Nessuna foto in questa vista.";
}
space.addEventListener("click", e => { if (e.target.closest("[data-clear-filters]")) clearFilters(); });

function layout() {
  const w = scroller.clientWidth - 8;
  const want = +$("#zoom").value;
  S.cols = Math.max(1, Math.floor(w / want));
  S.cw = w / S.cols; S.ch = Math.round(S.cw * 0.82 + 20);
  const empty = space.querySelector(".empty");
  if (empty && S.total) empty.remove();
  space.style.height = Math.ceil(S.total / S.cols) * S.ch + 8 + "px";
  render();
}

function render() {
  const top = scroller.scrollTop, h = scroller.clientHeight;
  const r0 = Math.max(0, Math.floor(top / S.ch) - 1), r1 = Math.ceil((top + h) / S.ch) + 1;
  const i0 = r0 * S.cols, i1 = Math.min(S.total, r1 * S.cols);
  for (const [i, el] of cells) if (i < i0 || i >= i1) { dropCell(el); cells.delete(i); }
  for (let i = i0; i < i1; i++) {
    const it = itemAt(i);
    if (!it) loadPage(Math.floor(i / PAGE));
    let el = cells.get(i);
    const key = it ? `${it.id}|${it.r}|${it.l}|${it.f}|${it.m}|${it.v}|${it.th}|${it.d}|${rootOff(it.rt)}` : "?";
    if (!el || el._key !== key) {
      if (el) el.remove();
      el = makeCell(it, i); el._key = key;
      cells.set(i, el); space.appendChild(el);
    }
    el.style.cssText = `left:${4 + (i % S.cols) * S.cw + 5}px;top:${4 + Math.floor(i / S.cols) * S.ch + 5}px;width:${S.cw - 10}px;height:${S.ch - 10}px`;
    el.classList.toggle("sel", !!it && S.sel.has(it.id));
    el.classList.toggle("cursor", i === S.cursor);
  }
  const ahead = Math.floor(Math.min(S.total - 1, i1 + S.cols * 12) / PAGE);
  if (S.total && !S.pages.has(ahead)) loadPage(ahead);
  wantThumbs();
  checkFilesSoon();
  if (L.id != null) loupeAttrs();
}
// File cancellati (o tornati) sul NAS: si controllano le foto sullo schermo, al massimo una volta
// al minuto ciascuna e di nuovo tornando alla finestra (es. dopo averne cancellata una nel Finder).
// Le foto di un NAS scollegato non si toccano: hanno già il loro pallino.
const FC = {timer: null, seen: new Map()};
function checkFilesSoon() { clearTimeout(FC.timer); FC.timer = setTimeout(checkFiles, 1500); }
async function checkFiles() {
  if (document.hidden || !CAT) return;
  const now = Date.now(), ids = [];
  for (const [i] of cells) {
    const it = itemAt(i);
    if (!it || rootOff(it.rt) || (FC.seen.get(it.id) || 0) > now - 60000) continue;
    FC.seen.set(it.id, now); ids.push(it.id);
  }
  if (FC.seen.size > 5000) FC.seen.clear();
  if (!ids.length) return;
  const r = await api("/api/check", {ids}).catch(() => null);
  if (!r || !(r.missing.length || r.back.length)) return;
  if (r.missing.length) patchItems(r.missing, {m: 1});
  if (r.back.length) patchItems(r.back, {m: 0});
  render(); loadTree();                       // il conteggio di «File mancanti»
  if (S.detail && [...r.missing, ...r.back].includes(S.detail.id)) showInfo(true);
}
// tornando alla finestra: subito e di nuovo dopo 6 s, perché il Mac ricorda per qualche secondo
// il contenuto delle cartelle del NAS e il primo controllo può vedere ancora il file appena tolto
addEventListener("focus", () => {
  FC.seen.clear(); checkFilesSoon();
  clearTimeout(FC.again); FC.again = setTimeout(() => { FC.seen.clear(); checkFiles(); }, 6000);
});

// ---------------------------------------------------------------- miniature mancanti
// Le miniature non ancora create non si chiedono con <img>: WebKit non annulla davvero
// le immagini che spariscono e quelle della vista precedente resterebbero in coda davanti.
// La pagina dice invece al motore quali mancano SULLO SCHERMO (la lista sostituisce la
// precedente, quindi cambiando vista si passa subito alla nuova) e le mostra appena pronte.
const TW = {seq: 0, timer: null, inflight: 0};
function wantThumbs() {
  clearTimeout(TW.timer);
  TW.timer = setTimeout(requestThumbs, 60);
}
async function requestThumbs() {
  const ids = [];
  for (const [i] of cells) { const it = itemAt(i); if (it && it.th === 0 && !it.m) ids.push(it.id); }
  if (!ids.length || !CAT) return;
  const seq = ++TW.seq, version = S.version;
  TW.inflight++;
  let r = null;
  try { r = await api("/api/thumbs/want", {ids}); } catch { r = null; }
  finally { TW.inflight--; }
  if (!r || version !== S.version) return;
  let changed = false;
  for (const [id, st] of Object.entries(r.state)) if (st) { patchItems([+id], {th: st}); changed = true; }
  if (changed) render();
  // l'ultima richiesta riparte finché sullo schermo manca ancora qualcosa; se non arriva
  // niente di nuovo si richiede sempre più di rado (fino a 5 s)
  if (seq === TW.seq) {
    TW.idle = changed ? 0 : (TW.idle || 0) + 1;
    if (changed) wantThumbs(); else TW.timer = setTimeout(requestThumbs, Math.min(5000, 400 * 2 ** Math.min(TW.idle, 4)));
  }
}

// tipo di file -> triangolino nell'angolo
const RAW_PROP = new Set(["nef", "nrw", "cr2", "cr3", "crw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "srw",
  "x3f", "3fr", "iiq", "erf", "mos", "mrw", "raw", "rwl", "kdc", "dcr", "mef"]);
// immagini da convertire in JPEG: stesso elenco di TO_JPEG in conversione.py
const TO_JPEG = new Set(["png", "tif", "tiff", "bmp", "webp", "avif", "jp2", "jxl"]);
const VIDEO_EXT = new Set(["mov", "mp4", "m4v", "avi", "mkv", "mts", "m2ts", "3gp", "mpg", "mpeg", "wmv", "webm"]);
const VIDEO_PLAYABLE = new Set(["mov", "mp4", "m4v", "3gp"]);   // riproducibili dal Mac senza altre app
const isVideo = x => VIDEO_EXT.has((x || "").toLowerCase());
function fileType(x) {
  x = (x || "").toLowerCase();
  if (VIDEO_EXT.has(x)) return ["video", "Video " + x.toUpperCase()];
  if (x === "jpg" || x === "jpeg" || x === "jpe") return ["jpg", "JPEG"];
  if (x === "heic" || x === "heif") return ["jpg", "HEIC"];          // foto "standard" come i JPEG
  if (x === "psd" || x === "psb") return ["psd", "Photoshop (" + x.toUpperCase() + ")"];
  if (RAW_PROP.has(x)) return ["raw", "RAW proprietario (" + x.toUpperCase() + ") da convertire in DNG"];
  if (TO_JPEG.has(x)) return ["conv", x.toUpperCase() + " da convertire in JPEG"];
  return null;
}

// Una cella che sparisce (scorrimento, cambio di cartella) interrompe il caricamento della
// sua miniatura: altrimenti WebKit la scarica comunque e le miniature della nuova vista
// restano in coda dietro a quelle che non servono più.
function dropCell(el) {
  const img = el.querySelector("img");
  if (img && !img.complete) { img.onerror = null; img.removeAttribute("src"); }
  el.remove();
}

// didascalia: il nome a sinistra (troncato se lungo), il formato sempre visibile a destra
const splitName = n => { const k = n.lastIndexOf("."); return k > 0 ? [n.slice(0, k), n.slice(k + 1)] : [n, ""]; };
const capName = n => `<span class="fn" title="${esc(n)}">${esc(splitName(n)[0])}</span>`;
const capExt = n => { const x = splitName(n)[1]; return x ? `<span class="ext">${esc(x.toUpperCase())}</span>` : ""; };

// foto su una cartella principale non raggiungibile (NAS scollegato): pallino rosso come
// nell'elenco delle cartelle; checkRoots ridisegna quando lo stato cambia
const rootOff = rid => !!(rid && S.tree && S.tree.roots.some(r => r.id === rid && !r.online));
function makeCell(it, i) {
  const el = document.createElement("div");
  el.className = "cell"; el.dataset.i = i;
  if (!it) { el.innerHTML = `<div class="im"></div>`; return el; }
  el.draggable = true;
  if (it.f === -1) { el.classList.add("rejected"); el.title = "Scartata"; }
  if (it.l) el.classList.add("lab", "lab-" + it.l);
  const off = rootOff(it.rt);
  if (off) el.classList.add("offline");
  if (it.m) el.classList.add("missing");
  // triangolino: blu per le pile, viola per JPG + RAW con lo stesso nome, altrimenti il formato
  const ft = it.s ? ["stack", `Pila di ${it.s.n} foto`] : it.p || it.w ? ["pair", `${altsOf(it).map(a => a.lab).join(" + ")} con lo stesso nome`] : fileType(it.x);
  const pending = it.th === 0 && !it.m;          // miniatura in preparazione (vedi wantThumbs)
  el.innerHTML = `<div class="im">${pending ? `<span class="ph wait">${esc(it.x || "")}</span>` : `<img loading="lazy" decoding="async" alt="" src="${thumbURL(it.id)}">`}</div>
    ${ft && ft[0] !== "video" ? `<span class="ftype ft-${ft[0]}" title="${ft[1]}"></span>` : ""}
    <div class="tl${ft && ft[0] !== "video" ? " after-tri" : ""}">${it.s ? `<span class="sbadge" title="Pila di ${it.s.n} foto">${ICON.stack}${it.s.n}</span>` : ""}${S.stackView && S.scope === "stack:" + S.stackView.id && it.id === S.stackView.cover ? `<span class="sbadge cover">Copertina</span>` : ""}${ft && ft[0] === "video" ? `<span class="vbadge" title="${ft[1]}">▶ ${esc(it.x.toUpperCase())}</span>` : ""}${it.m ? '<span class="miss" title="File non trovato">⚠ mancante</span>' : off ? '<span class="offdot" title="Non raggiungibile: NAS scollegato?"></span>' : ""}</div>
    ${it.d ? `<span class="devmark${it.f ? " withflag" : ""}" title="Sviluppata (regolazioni nel DNG)">${ICON.dev}</span>` : ""}
    ${it.f === 1 ? `<span class="flag" title="Scelta">${ICON.flagOn}</span>` : it.f === -1 ? `<span class="flag rej" title="Scartata">${ICON.x}</span>` : ""}
    <div class="cap"${it.l ? ` title="Etichetta ${LABELS[it.l] || ""}"` : ""}>${capName(it.n)}${capExt(it.n)}${altChips(it)}</div>`;
  const img = el.querySelector("img");
  if (!img) return el;
  img.draggable = false;
  img.onerror = () => { img.replaceWith(Object.assign(document.createElement("span"), {className: "ph", textContent: it.x || "?"})); };
  return el;
}

scroller.addEventListener("scroll", () => requestAnimationFrame(render));
new ResizeObserver(() => layout()).observe(scroller);
$("#zoom").value = store.get("zoom", 180);
// la parte già percorsa del cursore è colorata (WebKit non lo fa da solo)
function rangeFill(el) {
  const pct = (el.value - el.min) / (el.max - el.min) * 100;
  el.style.setProperty("--pct", pct + "%");
  if (+el.min < 0) {            // cursori con lo zero al centro: si colora dallo zero al pomello
    const z = -el.min / (el.max - el.min) * 100;
    el.style.setProperty("--lo", Math.min(z, pct) + "%"); el.style.setProperty("--hi", Math.max(z, pct) + "%");
  }
}
rangeFill($("#zoom"));
// ogni cursore dell'app (anche nelle finestre di dialogo) colora la parte percorsa
document.addEventListener("input", e => { if (e.target.matches?.("input[type=range]")) rangeFill(e.target); }, true);
$("#zoom").addEventListener("input", () => { rangeFill($("#zoom")); store.set("zoom", +$("#zoom").value); layout(); });

// ---------------------------------------------------------------- selezione
async function idsRange(a, b) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const out = [];
  let complete = true;
  for (let i = lo; i <= hi; i++) { const it = itemAt(i); if (!it) { complete = false; break; } out.push(it.id); }
  if (complete) return out;
  return (await api(`/api/photos?${params({offset: lo, limit: hi - lo + 1, ids_only: 1})}`)).ids;
}

async function clickCell(i, e) {
  const it = itemAt(i); if (!it) return;
  if (e.shiftKey && S.anchor >= 0) {
    const ids = await idsRange(S.anchor, i);
    if (!(e.metaKey || e.ctrlKey)) S.sel.clear();
    ids.forEach(id => S.sel.add(id));
  } else if (e.metaKey || e.ctrlKey) {
    S.sel.has(it.id) ? S.sel.delete(it.id) : S.sel.add(it.id);
    S.anchor = i;
  } else {
    S.sel.clear(); S.sel.add(it.id); S.anchor = i;
  }
  S.cursor = i;
  selChanged();
}

function selChanged() {
  $("#sel-count").textContent = S.sel.size > 1 ? `${S.sel.size.toLocaleString("it-IT")} selezionate` : "";
  render(); showInfo();
}

let renameTimer = null;
space.addEventListener("click", e => {
  clearTimeout(renameTimer);
  if (S.nativeDrag) return;          // fine di un trascinamento, non un clic
  const c = e.target.closest(".cell"); if (!c) { if (!e.metaKey && !e.shiftKey) { S.sel.clear(); selChanged(); } return; }
  const it = itemAt(+c.dataset.i);
  const wasOnly = it && S.sel.size === 1 && S.sel.has(it.id);
  clickCell(+c.dataset.i, e);
  // come nel Finder: clic sul nome di una foto già selezionata -> rinomina
  if (wasOnly && e.target.closest(".fn") && !e.shiftKey && !e.metaKey && !e.ctrlKey && e.detail === 1)
    renameTimer = setTimeout(() => startInlineRename(it.id), 600);
});
space.addEventListener("dblclick", e => { clearTimeout(renameTimer); const c = e.target.closest(".cell"); if (c) openLoupe(+c.dataset.i); });
space.addEventListener("dragstart", e => {
  const c = e.target.closest(".cell"); const it = c && itemAt(+c.dataset.i);
  if (!it) return e.preventDefault();
  if (!S.sel.has(it.id)) { S.sel.clear(); S.sel.add(it.id); S.anchor = S.cursor = +c.dataset.i; selChanged(); }
  if (NATIVE) {
    // nell'app per Mac il trascinamento lo fa macOS con i file veri: sul Finder o sulla
    // scrivania si crea una copia; dentro la finestra arriva come "Files" (vedi isInternal)
    e.preventDefault();
    S.nativeDrag = [...S.sel];
    window.webkit.messageHandlers.fc.postMessage({cmd: "drag", ids: S.nativeDrag});
    return;
  }
  e.dataTransfer.setData("application/x-fc-photos", JSON.stringify([...S.sel]));
  e.dataTransfer.effectAllowed = "copyMove";   // copia in una raccolta, spostamento su una cartella
  const n = S.sel.size;
  if (n > 1) {
    const g = Object.assign(document.createElement("div"), {textContent: `${n} foto`});
    g.style.cssText = "position:absolute;top:-100px;padding:6px 12px;background:#4a90e2;color:#fff;border-radius:6px;font:13px sans-serif";
    document.body.appendChild(g); e.dataTransfer.setDragImage(g, 0, 0); setTimeout(() => g.remove());
  }
});

function ensureVisible(i) {
  const y = Math.floor(i / S.cols) * S.ch;
  if (y < scroller.scrollTop) scroller.scrollTop = y;
  else if (y + S.ch > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = y + S.ch - scroller.clientHeight;
}

// ---------------------------------------------------------------- metadati
function patchItems(ids, patch) {
  const set = new Set(ids);
  for (const pg of S.pages.values()) for (const it of pg) if (set.has(it.id)) Object.assign(it, patch);
}
async function setMeta(patch, ids = selIds()) {
  if (!ids.length) return;
  await safe(async () => {
    await api("/api/meta", {ids, ...patch});
    patchItems(ids, {...("rating" in patch ? {r: patch.rating} : {}), ...("label" in patch ? {l: patch.label} : {}),
      ...("flag" in patch ? {f: patch.flag} : {})});
    render(); showInfo(true);
  });
}

// ================================================================ barra laterale
// icone vettoriali (16×16, tratto sottile, colore del testo)
const svg = (body, cls = "") => `<svg class="i ${cls}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
const ICON = {
  all: svg('<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>'),
  recent: svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.1 1.4"/>'),
  nocoll: svg('<rect x="2.5" y="5.5" width="9" height="8" rx="1.2" stroke-dasharray="2 1.7"/><path d="M4.5 3.5h7.8a1 1 0 0 1 1 1v6.8" stroke-dasharray="2 1.7"/>'),
  toconvert: svg('<path d="M2.8 6h9l-2.3-2.3M13.2 10h-9l2.3 2.3"/>'),
  video: svg('<rect x="2" y="3.5" width="12" height="9" rx="1.8"/><path d="M6.8 6.1v3.8l3.1-1.9z" fill="currentColor" stroke="none"/>'),
  torename: svg('<path d="M10.4 3.1l2.5 2.5-7.1 7.1H3.3v-2.5z"/><path d="M9.1 4.4l2.5 2.5"/>'),
  rejected: svg('<path d="M4 13.5V2.8M4 3.2h7.5l-1.6 2.6 1.6 2.6H4"/>'),
  missing: svg('<path d="M8 2.7l5.8 10.1H2.2z"/><path d="M8 6.6v2.7"/><circle cx="8" cy="11" r=".6" fill="currentColor" stroke="none"/>'),
  collection: svg('<path d="M5 3h7.5a1 1 0 0 1 1 1v7"/><rect x="2.5" y="5.2" width="9" height="8.3" rx="1.1"/><path d="M2.8 12.3l2.6-2.8 1.9 1.9 1.4-1.3 2.4 2.4"/><circle cx="8.6" cy="7.6" r=".8"/>', "coll"),
  set: svg('<rect x="2" y="3" width="12" height="3.2" rx=".9"/><path d="M3.2 6.2v6a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1v-6"/><path d="M6.4 8.7h3.2"/>', "set"),
  folder: svg('<path d="M2.3 4.6a1 1 0 0 1 1-1h3.1l1.5 1.6h4.8a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3.3a1 1 0 0 1-1-1z"/>'),
  drive: svg('<rect x="1.8" y="4" width="12.4" height="8" rx="1.6"/><path d="M1.8 9h12.4"/><circle cx="11.6" cy="10.6" r=".6" fill="currentColor" stroke="none"/>'),
  tag: svg('<path d="M2.6 3.4v4.1l5.5 5.5a1 1 0 0 0 1.4 0l3.5-3.5a1 1 0 0 0 0-1.4L7.5 2.6H3.4a.8.8 0 0 0-.8.8z"/><circle cx="5.4" cy="5.4" r=".9"/>'),
  rotl: svg('<path d="M3.2 7.4A5 5 0 1 1 4.6 11.6"/><path d="M3 3.8v3.8h3.8"/>'),
  rotr: svg('<path d="M12.8 7.4A5 5 0 1 0 11.4 11.6"/><path d="M13 3.8v3.8H9.2"/>'),
  sync: svg('<path d="M12.9 6.4A5 5 0 0 0 3.6 5.3M3.1 9.6a5 5 0 0 0 9.3 1.1"/><path d="M3.4 2.8v2.7h2.7M12.6 13.2v-2.7H9.9"/>'),
  flag: svg('<path d="M4 13.5V2.8M4 3.2h7.5l-1.6 2.6 1.6 2.6H4"/>', "flag"),
  stack: svg('<rect x="3" y="5.5" width="8.5" height="8" rx="1.2"/><path d="M5.5 3.5h7a1 1 0 0 1 1 1v6.5"/>', "stack"),
  flagOn: svg('<path d="M4 13.5V2.8"/><path d="M4 3.2h7.5l-1.6 2.6 1.6 2.6H4z" fill="currentColor"/>', "flag"),
  x: svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>'),
  check: svg('<path d="M3.5 8.4l3 3 6-6.4"/>'),
  none: svg('<circle cx="8" cy="8" r="5"/><path d="M4.5 11.5l7-7"/>'),
  dev: svg('<path d="M3 4.5h10M3 8h10M3 11.5h10"/><circle cx="6" cy="4.5" r="1.4" fill="currentColor"/><circle cx="10.5" cy="8" r="1.4" fill="currentColor"/><circle cx="7.5" cy="11.5" r="1.4" fill="currentColor"/>', "dev"),
  chevd: svg('<path d="M4.5 6.5l3.5 3.5 3.5-3.5"/>', "chevd"),
  copy: svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M10.5 3.5v-.2a1 1 0 0 0-1-1H3.3a1 1 0 0 0-1 1v6.2a1 1 0 0 0 1 1h.2"/>'),
  finder: svg('<rect x="2.3" y="2.8" width="11.4" height="10.4" rx="1.6"/><path d="M8 2.8c-1.2 2.4-1.4 5.3-.6 8.4"/><path d="M5.2 6.2v1M10.8 6.2v1M5 10c1.8 1.2 4.2 1.2 6 0"/>'),
  export: svg('<path d="M8 2.5v7.5M5 5.3l3-2.8 3 2.8"/><path d="M3.5 8.5v3.8a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8.5"/>'),
};
const twisty = (has, open) => has ? svg('<path d="M6 4l4 4-4 4"/>', "chev" + (open ? " open" : "")) : "";

function nodeHTML({icon, name, count, active, tw, acts = "", dot = ""}) {
  return `<div class="node${active ? " active" : ""}"><span class="tw">${tw ?? ""}</span>${dot}<span class="ic">${icon}</span>` +
    `<span class="nm" title="${esc(name)}">${esc(name)}</span><span class="acts">${acts}</span>` +
    `<span class="ct">${count != null ? count.toLocaleString("it-IT") : ""}</span></div>`;
}
function toggleExpand(key) {
  S.expanded.has(key) ? S.expanded.delete(key) : S.expanded.add(key);
  store.set("expanded", [...S.expanded]); renderSidebar();
}

async function loadTree() {
  S.tree = await api("/api/tree");
  renderSidebar();
  render();                         // i pallini delle foto su un NAS scollegato
}

function setScope(scope) {
  S.scope = scope; store.set("scope", scope);
  $("#view-title").textContent = scopeTitle(scope);
  const back = $("#stack-back"), sv = scope.startsWith("stack:") && S.stackView;
  back.hidden = !sv;
  if (sv) back.innerHTML = `‹ ${esc(sv.collection_name)}`;
  $("#btn-convert-all").hidden = scope !== "toconvert";
  $("#btn-remove-missing").hidden = scope !== "missing";
  $("#btn-rename-all").hidden = scope !== "torename";
  $("#btn-delete-rejected").hidden = scope !== "rejected";
  const keep = new Set(S.sel);
  renderSidebar();
  reload().then(() => keepSelection(keep));
}
// Cambiando cartella o raccolta restano selezionate le foto che ci sono anche nella vista
// nuova (es. raccolta «Pippo» → cartella «Vacanza con Pippo»: si trovano già selezionate).
async function keepSelection(keep) {
  if (!keep.size || !S.total) return;
  const v = S.version;
  const r = await api(`/api/photos?${params({offset: 0, limit: 1000000, ids_only: 1})}`).catch(() => null);
  if (!r || v !== S.version || S.sel.size) return;      // vista cambiata o selezione già nuova
  let first = -1;
  r.ids.forEach((id, i) => { if (keep.has(id)) { S.sel.add(id); if (first < 0) first = i; } });
  if (first < 0) return;
  S.cursor = S.anchor = first;
  if (!itemAt(first)) await loadPage(Math.floor(first / PAGE));
  if (v !== S.version) return;
  ensureVisible(first); selChanged();
}
// torna alla raccolta con la copertina selezionata (keepSelection fa il resto)
$("#stack-back").onclick = () => { const sv = S.stackView; if (!sv) return; S.sel.clear(); S.sel.add(sv.cover); setScope("collection:" + sv.collection); };
function scopeTitle(scope) {
  const [k, v] = scope.split(":"); const t = S.tree; if (!t) return "";
  if (k === "stack") { const d = S.stackView; return d && d.id == v ? `Pila: ${d.photos.find(p => p.id === d.cover)?.n || ""}` : "Pila"; }
  const fixed = {all: "Tutte le foto", nocoll: "Foto senza raccolta", toconvert: "Da convertire (non DNG, JPEG, HEIC, PSD o video)", video: "Video", torename: "Da rinominare (nomi della fotocamera)", rejected: "Scartate (bandierina ✕), in tutto il catalogo", missing: "File mancanti", recent: "Importazione più recente"};
  if (fixed[k]) return fixed[k];
  if (k === "collection") { const c = t.collections.find(c => c.id == v); return c ? (c.set ? "Set: " : "Raccolta: ") + c.name : "?"; }
  if (k === "keyword") { const c = t.keywords.find(c => c.id == v); return c ? "Parola chiave: " + c.name : "?"; }
  if (k === "folder") {
    const f = t.folders.find(f => f.id == v); if (!f) return "?";
    const r = t.roots.find(r => r.id === f.root);
    const path = []; let x = f;
    while (x && x.name) { path.unshift(x.name); x = t.folders.find(y => y.id === x.parent); }
    return "Cartella: " + [r ? r.name : "", ...path].join(" / ");
  }
  return scope;
}

function renderSidebar() {
  const t = S.tree; if (!t) return;
  // catalogo
  const cat = [["all", ICON.all, "Tutte le foto", t.stats.total], ["recent", ICON.recent, "Importazione più recente", null],
    ["nocoll", ICON.nocoll, "Senza raccolta", t.stats.nocoll],
    ["toconvert", ICON.toconvert, "Da convertire", t.stats.toconvert]];
  if (t.stats.video) cat.push(["video", ICON.video, "Video", t.stats.video]);
  cat.push(["torename", ICON.torename, "Da rinominare", t.stats.torename]);
  if (t.stats.rejected) cat.push(["rejected", ICON.rejected, "Scartate", t.stats.rejected]);
  if (t.stats.missing) cat.push(["missing", ICON.missing, "File mancanti", t.stats.missing]);
  $("#catalog-list").innerHTML = cat.map(([s, icon, name, count]) =>
    `<li data-scope="${s}">${nodeHTML({icon, name, count, active: S.scope === s})}</li>`).join("");

  // raccolte
  const cf = $("#coll-filter").value.trim().toLowerCase();
  const kids = groupBy(t.collections, "parent");
  let visible = null;
  if (cf) {
    visible = new Set();
    const byId = new Map(t.collections.map(c => [c.id, c]));
    for (const c of t.collections) if (c.name.toLowerCase().includes(cf)) {
      for (let x = c; x; x = byId.get(x.parent)) visible.add(x.id);
    }
  }
  const collHTML = list => list.filter(c => !visible || visible.has(c.id)).map(c => {
    const ch = kids.get(c.id) || [];
    const open = cf || S.expanded.has("c" + c.id);
    const acts = `<button data-edit-coll="${c.id}" title="Rinomina / sposta">✎</button><button data-del-coll="${c.id}" title="Elimina">🗑</button>`;
    return `<li data-scope="collection:${c.id}" data-coll="${c.id}" data-isset="${c.set}">` +
      nodeHTML({icon: c.set ? ICON.set : ICON.collection, name: c.name, count: c.set ? null : c.count, active: S.scope === "collection:" + c.id,
        tw: c.set ? twisty(ch.length, open) : "", acts}) +
      (c.set && open && ch.length ? `<ul>${collHTML(ch)}</ul>` : "") + "</li>";
  }).join("");
  $("#coll-tree").innerHTML = collHTML(kids.get(null) || []) ||
    `<li class="small">Nessuna raccolta. Usa ＋ per crearne una.</li>`;

  // cartelle
  const fk = groupBy(t.folders, "parent");
  const deep = new Map();
  const deepCount = f => { if (deep.has(f.id)) return deep.get(f.id); const n = f.count + (fk.get(f.id) || []).reduce((a, k) => a + deepCount(k), 0); deep.set(f.id, n); return n; };
  const folderHTML = list => list.map(f => {
    const ch = fk.get(f.id) || []; const open = S.expanded.has("f" + f.id);
    return `<li data-scope="folder:${f.id}" data-folder="${f.id}">` +
      nodeHTML({icon: ICON.folder, name: f.name, count: deepCount(f), active: S.scope === "folder:" + f.id, tw: twisty(ch.length, open)}) +
      (open && ch.length ? `<ul>${folderHTML(ch)}</ul>` : "") + "</li>";
  }).join("");
  $("#folder-tree").innerHTML = t.roots.map(r => {
    const top = t.folders.find(f => f.root === r.id && f.parent == null);
    if (!top) return "";
    const ch = fk.get(top.id) || []; const open = S.expanded.has("f" + top.id);
    const acts = `<button data-rescan="${r.id}" title="Sincronizza (cerca foto nuove o spostate)">${ICON.sync}</button><button data-del-root="${r.id}" title="Rimuovi dal catalogo">${ICON.x}</button>`;
    return `<li data-scope="folder:${top.id}" data-folder="${top.id}" title="${esc(r.path)}">` +
      nodeHTML({icon: ICON.drive, name: r.name, count: deepCount(top), active: S.scope === "folder:" + top.id,
        tw: twisty(ch.length, open), acts, dot: rootDot(r.id, r.online)}) +
      (open && ch.length ? `<ul>${folderHTML(ch)}</ul>` : "") + "</li>";
  }).join("") || `<li class="small">Nessuna cartella.</li>`;

  // parole chiave
  const kf = $("#kw-filter").value.trim().toLowerCase();
  const kk = groupBy(t.keywords, "parent");
  const kwHTML = list => list.map(k => {
    const ch = kk.get(k.id) || []; const open = S.expanded.has("k" + k.id);
    return `<li data-scope="keyword:${k.id}">` + nodeHTML({icon: ICON.tag, name: k.name, count: k.count,
      active: S.scope === "keyword:" + k.id, tw: twisty(ch.length, open)}) +
      (open && ch.length ? `<ul>${kwHTML(ch)}</ul>` : "") + "</li>";
  }).join("");
  $("#kw-tree").innerHTML = kf
    ? t.keywords.filter(k => k.name.toLowerCase().includes(kf)).slice(0, 300).map(k =>
      `<li data-scope="keyword:${k.id}">${nodeHTML({icon: ICON.tag, name: k.name, count: k.count, active: S.scope === "keyword:" + k.id})}</li>`).join("")
    : kwHTML(kk.get(0) || []) || `<li class="small">Nessuna parola chiave.</li>`;
  $("#kw-list")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<datalist id="kw-list">${t.keywords.map(k => `<option value="${esc(k.name)}">`).join("")}</datalist>`);
}

function groupBy(list, key) {
  const m = new Map();
  for (const x of list) { const k = x[key] ?? null; (m.get(k) || m.set(k, []).get(k)).push(x); }
  return m;
}

$("#sidebar").addEventListener("click", async e => {
  const b = e.target.closest("button");
  if (b) {
    e.stopPropagation();
    if (b.dataset.act === "new-coll") return newCollection(false);
    if (b.dataset.act === "new-set") return newCollection(true);
    if (b.dataset.editColl) return editCollection(+b.dataset.editColl);
    if (b.dataset.delColl) return deleteCollection(+b.dataset.delColl);
    if (b.dataset.rescan) return safe(async () => { await api(`/api/roots/${b.dataset.rescan}/rescan`, {}); pollJobs(); });
    if (b.dataset.delRoot) return removeRoot(+b.dataset.delRoot);
    return;
  }
  const li = e.target.closest("li[data-scope]"); if (!li) return;
  if (e.target.closest(".tw")?.querySelector("svg")) {      // clic sulla freccia: apri/chiudi
    const key = li.dataset.coll ? "c" + li.dataset.coll : li.dataset.folder ? "f" + li.dataset.folder : "k" + li.dataset.scope.split(":")[1];
    return toggleExpand(key);
  }
  setScope(li.dataset.scope);
});
$("#coll-filter").addEventListener("input", renderSidebar);
$("#kw-filter").addEventListener("input", renderSidebar);

// trascinamento: foto -> raccolta, raccolta -> set
$("#coll-tree").addEventListener("dragstart", e => {
  const li = e.target.closest("li[data-coll]"); if (!li) return;
  e.dataTransfer.setData("application/x-fc-coll", li.dataset.coll);
});
$("#coll-tree").setAttribute("draggable", "false");
const collTree = $("#coll-tree");
collTree.addEventListener("mousedown", e => {
  collTree.querySelectorAll("li[data-coll]").forEach(li => li.draggable = false);
  const li = e.target.closest("li[data-coll]"); if (li) li.draggable = true;
});
function dropTarget(e) {
  const li = e.target.closest("li[data-coll]"); if (!li) return null;
  const types = e.dataTransfer.types;
  if (isInternal(e.dataTransfer) && li.dataset.isset === "0") return li;
  if (types.includes("application/x-fc-coll") && li.dataset.isset === "1") return li;
  return null;
}
collTree.addEventListener("dragover", e => {
  collTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop"));
  const li = dropTarget(e); if (!li) return;
  e.preventDefault(); li.querySelector(".node").classList.add("drop");
});
collTree.addEventListener("dragleave", () => collTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop")));
collTree.addEventListener("drop", e => {
  collTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop"));
  const li = dropTarget(e); if (!li) return;
  e.preventDefault();
  const photos = dragIds(e.dataTransfer);
  if (photos.length) return addToCollection(+li.dataset.coll, photos);
  const coll = e.dataTransfer.getData("application/x-fc-coll");
  if (coll && coll !== li.dataset.coll && !collMoveClash(+coll, +li.dataset.coll)) safe(async () => {
    await api(`/api/collections/${coll}/update`, {parent: +li.dataset.coll});
    S.expanded.add("c" + li.dataset.coll); await loadTree();
  });
});
// trascina una raccolta sul titolo "Raccolte" per portarla al primo livello
const collHeader = collTree.parentElement.querySelector("h3");
collHeader.addEventListener("dragover", e => { if (e.dataTransfer.types.includes("application/x-fc-coll")) e.preventDefault(); });
collHeader.addEventListener("drop", e => {
  const coll = e.dataTransfer.getData("application/x-fc-coll");
  if (coll && !collMoveClash(+coll, null)) safe(async () => { await api(`/api/collections/${coll}/update`, {parent: null}); await loadTree(); });
});

// ================================================================ raccolte
function collPath(c) {
  const byId = new Map(S.tree.collections.map(x => [x.id, x]));
  const parts = []; for (let x = byId.get(c.parent); x; x = byId.get(x.parent)) parts.unshift(x.name);
  return parts.join(" › ");
}
function setOptions(selected, excludeId) {
  const sets = S.tree.collections.filter(c => c.set && c.id !== excludeId);
  return `<option value="">— Nessun set (primo livello) —</option>` + sets.map(s =>
    `<option value="${s.id}"${s.id === selected ? " selected" : ""}>${esc((collPath(s) ? collPath(s) + " › " : "") + s.name)}</option>`).join("");
}

async function addToCollection(cid, ids) {
  await safe(async () => {
    await api(`/api/collections/${cid}/add`, {ids});
    const c = S.tree.collections.find(c => c.id === cid);
    rememberColl(cid);
    toast(`${ids.length} foto aggiunte a «${c ? c.name : ""}»`);
    await loadTree(); showInfo(true);
  });
}
function rememberColl(cid) { store.set("recentColl", [cid, ...store.get("recentColl", []).filter(x => x !== cid)].slice(0, 8)); }

// due raccolte (o set) con lo stesso nome nello stesso set non si distinguerebbero: il nome va cambiato
function collTwin(name, par, exceptId = null) {
  const n = name.trim().toLocaleLowerCase("it");
  return n && S.tree.collections.find(c => c.id !== exceptId && (c.parent || null) === par && c.name.trim().toLocaleLowerCase("it") === n);
}
// spostamento trascinando: se nel set di arrivo c'è già lo stesso nome lo dice e non sposta
function collMoveClash(cid, par) {
  const c = S.tree.collections.find(c => c.id === cid);
  if (!c || (c.parent || null) === par) return false;
  const twin = collTwin(c.name, par, cid);
  if (!twin) return false;
  const dove = par ? `nel set «${S.tree.collections.find(x => x.id === par)?.name || ""}»` : "al primo livello";
  toast(`Non spostata: ${dove} c'è già ${twin.set ? "un set" : "una raccolta"} «${twin.name}». Rinominala prima di spostarla.`, true);
  return true;
}
function collNameCheck(form, exceptId = null) {
  const msg = form.querySelector(".name-dup");
  const chk = () => {
    const dup = collTwin(form.name.value, +form.parent.value || null, exceptId);
    const t = dup ? `In questo set c'è già ${dup.set ? "un set" : "una raccolta"} con questo nome: scegline un altro.` : "";
    form.name.setCustomValidity(t); msg.textContent = t; msg.hidden = !t;
  };
  form.name.addEventListener("input", chk); form.parent.addEventListener("change", chk); chk();
}
async function newCollection(isSet, ids = [], parentOverride) {
  const parent = parentOverride !== undefined ? parentOverride : (() => { const [k, v] = S.scope.split(":"); const c = k === "collection" && S.tree.collections.find(c => c.id == v); return c ? (c.set ? c.id : c.parent) : null; })();
  const f = await dialog(isSet ? "Nuovo set di raccolte" : "Nuova raccolta", `
    <label>Nome</label><input type="text" name="name" required autofocus>
    <p class="name-dup" hidden></p>
    <label>Dentro il set</label><select name="parent">${setOptions(parent)}</select>
    ${!isSet && ids.length ? `<p>Verranno aggiunte le ${ids.length} foto selezionate.</p>` : ""}`, "Crea", form => collNameCheck(form));
  if (!f) return;
  await safe(async () => {
    const r = await api("/api/collections", {name: f.name.value, parent: +f.parent.value || null, set: isSet, ids});
    if (f.parent.value) S.expanded.add("c" + f.parent.value);
    if (!isSet) rememberColl(r.id);
    await loadTree(); showInfo(true);
    toast(isSet ? "Set creato" : "Raccolta creata");
  });
}
async function editCollection(cid) {
  const c = S.tree.collections.find(c => c.id === cid);
  const f = await dialog(c.set ? "Modifica set" : "Modifica raccolta", `
    <label>Nome</label><input type="text" name="name" value="${esc(c.name)}" required>
    <p class="name-dup" hidden></p>
    <label>Dentro il set</label><select name="parent">${setOptions(c.parent, c.id)}</select>`, "Salva", form => collNameCheck(form, c.id));
  if (!f) return;
  await safe(async () => { await api(`/api/collections/${cid}/update`, {name: f.name.value, parent: +f.parent.value || null}); await loadTree(); $("#view-title").textContent = scopeTitle(S.scope); });
}
async function deleteCollection(cid) {
  const c = S.tree.collections.find(c => c.id === cid);
  const f = await dialog("Elimina", `<p>Eliminare ${c.set ? "il set" : "la raccolta"} «${esc(c.name)}»${c.set ? " e tutte le raccolte che contiene" : ""}?</p>
    <p>Le foto <b>non</b> vengono cancellate: restano nel catalogo e nelle altre raccolte.</p>`, "Elimina");
  if (!f) return;
  await safe(async () => { await api(`/api/collections/${cid}/delete`, {}); if (S.scope === "collection:" + cid) setScope("all"); await loadTree(); });
}

async function pickCollection(ids) {
  if (!ids.length) return;
  const recent = store.get("recentColl", []);
  const colls = S.tree.collections.filter(c => !c.set).map(c => ({...c, path: collPath(c)}));
  colls.sort((a, b) => (recent.includes(b.id) - recent.includes(a.id)) || (recent.indexOf(a.id) - recent.indexOf(b.id)) || a.name.localeCompare(b.name));
  let chosen = null;
  const p = dialog(`Aggiungi ${ids.length} foto a una raccolta`, `
    <input type="text" name="q" placeholder="Cerca raccolta… (Invio per scegliere)" autocomplete="off">
    <div class="list" id="pick-list"></div>
    <p>Puoi anche trascinare le foto direttamente su una raccolta nella barra a sinistra.</p>`, "Aggiungi", (form) => {
    const draw = () => {
      const q = form.q.value.trim().toLowerCase();
      const list = colls.filter(c => (c.name + " " + c.path).toLowerCase().includes(q)).slice(0, 200);
      if (!list.find(c => c.id === chosen)) chosen = list[0]?.id ?? null;
      $("#pick-list").innerHTML = list.map(c => `<div data-id="${c.id}" class="${c.id === chosen ? "on" : ""}">${esc(c.name)}<span class="setname">${esc(c.path)}</span></div>`).join("") +
        (q ? `<div data-new="1">＋ Nuova raccolta «${esc(form.q.value.trim())}»</div>` : "");
    };
    form.q.addEventListener("input", draw);
    $("#pick-list").addEventListener("click", e => {
      const d = e.target.closest("div[data-id],div[data-new]"); if (!d) return;
      chosen = d.dataset.new ? "new" : +d.dataset.id; form.requestSubmit();
    });
    form.q.addEventListener("keydown", e => {
      const items = [...document.querySelectorAll("#pick-list div[data-id]")];
      const idx = items.findIndex(d => +d.dataset.id === chosen);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = items[Math.max(0, Math.min(items.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
        if (n) { chosen = +n.dataset.id; draw(); n.scrollIntoView({block: "nearest"}); }
      }
    });
    draw();
  });
  const f = await p;
  if (!f) return;
  if (chosen === "new" || (chosen == null && f.q.value.trim())) {
    return safe(async () => { const r = await api("/api/collections", {name: f.q.value.trim(), ids}); rememberColl(r.id); await loadTree(); showInfo(true); toast("Raccolta creata"); });
  }
  if (chosen != null) addToCollection(chosen, ids);
}

async function removeFromCurrentCollection() {
  const [k, v] = S.scope.split(":");
  const c = k === "collection" && S.tree.collections.find(c => c.id == v);
  if (!c || c.set || !S.sel.size) return;
  // senza conferma: i file non vengono toccati e ⌘Z rimette le foto nella raccolta
  const n = S.sel.size;
  await safe(async () => {
    await api(`/api/collections/${c.id}/remove`, {ids: await withStacks(selIds())});
    await loadTree(); reload(true); S.sel.clear(); selChanged();
    toast(`${n === 1 ? "Foto tolta" : `${n.toLocaleString("it-IT")} foto tolte`} da «${c.name}» (⌘Z per annullare)`);
  });
}

// ================================================================ pannello info
async function showInfo(refresh = false) {
  const box = $("#info");
  if (S.sel.size === 0) {
    S.detail = null;
    box.innerHTML = `<div class="empty">Seleziona una foto per vederne i dettagli,<br>le raccolte a cui appartiene e le parole chiave.<br><br>
      Doppio clic: vista ingrandita.<br>Trascina le foto su una raccolta per aggiungerle.</div>`;
    return;
  }
  if (S.sel.size > 1) return showMulti(box);
  const id = [...S.sel][0];
  if (!refresh || !S.detail || S.detail.id !== id) box.innerHTML = `<div class="prev"><img src="${thumbURL(id)}" alt=""></div>`;
  const d = await api(`/api/photo/${id}`).catch(() => null);
  if (!d || !S.sel.has(id) || S.sel.size !== 1) return;
  S.detail = d;
  const folder = d.rel_path ? d.rel_path : "(radice)";
  const [base, ext] = splitName(d.filename);
  const mp = d.width && d.height ? Math.round(d.width * d.height / 1e5) / 10 : 0;
  box.innerHTML = `
    <div class="prev"><img src="${thumbURL(id)}" alt="" onerror="this.remove()"></div>
    <canvas class="histo" width="560" height="72" title="Istogramma (dalla miniatura)"></canvas>
    <div class="fname" title="Clic per rinominare">${esc(base)}${ext ? `<span class="ext">${esc(ext.toUpperCase())}</span>` : ""}</div>
    <div class="when">${d.capture_time ? fmtLong(d.capture_time) : "Data di scatto sconosciuta"}</div>
    <button class="path" data-act="copy-path" title="${esc(d.path)}
Clic per copiare il percorso completo">${ICON.folder}<span>${esc(shortPath(d.path))}</span>${ICON.copy}</button>
    ${pairRow({id, n: d.filename, x: d.ext, p: PAIR.get(id), w: VARS.get(id)})}
    ${STACK.get(id) ? `<div class="stackbar" data-stack="${STACK.get(id).id}"></div>` : ""}
    ${rateBars(d.rating, d.label, d.flag)}
    ${actionRows(true)}
    ${shotCard(d.shot)}
    ${(d.ext || "").toLowerCase() === "dng" && !d.missing ? `<div class="devcard" data-dev="${id}"></div>` : ""}
    <h4>Raccolte${d.collections.length ? ` <span class="n">${d.collections.length}</span>` : ""}</h4>
    <div class="chips">${d.collections.map(c => `<span class="chip" data-goto="collection:${c.id}" title="${esc(collPath(S.tree.collections.find(x => x.id === c.id) || c))}">${esc(c.name)}<button class="x" data-uncoll="${c.id}" title="Togli da questa raccolta">×</button></span>`).join("")}<button class="chip add" data-act="add-coll" title="Aggiungi a una raccolta (C)">＋${d.collections.length ? "" : " Aggiungi a raccolta"}</button></div>
    <h4>Parole chiave${d.keywords.length ? ` <span class="n">${d.keywords.length}</span>` : ""}</h4>
    <div class="chips">${d.keywords.map(k => `<span class="chip" data-goto="keyword:${k.id}">${esc(k.name)}<button class="x" data-unkw="${k.id}" title="Rimuovi">×</button></span>`).join("")}<button class="chip add" data-act="kw-open" title="Aggiungi parole chiave (⌘K)">＋${d.keywords.length ? "" : " Aggiungi"}</button></div>
    <div class="row kw-row" hidden><input id="kw-add" list="kw-list" placeholder="Separa con la virgola…"><button data-act="kw-add">Aggiungi</button></div>
    <div class="icard">
      <div class="ic-head">File</div>
      <table>
        <tr><td>Cartella</td><td><a href="#" data-goto="folder:${d.folder_id}" title="Mostra la cartella">${esc(folder)}</a></td></tr>
        <tr><td>Formato</td><td>${esc((d.ext || "").toUpperCase())}</td></tr>
        ${d.width ? `<tr><td>Dimensioni</td><td>${d.width} × ${d.height}${mp ? ` <span class="dim">· ${String(mp).replace(".", ",")} MP</span>` : ""}</td></tr>` : ""}
        ${d.mtime ? `<tr><td>Ultima modifica</td><td>${fmtStamp(d.mtime)}</td></tr>` : ""}
        ${d.missing ? `<tr><td>Stato</td><td style="color:var(--red)">File non trovato</td></tr>` : ""}
      </table>
    </div>
    ${d.place || d.gps_lat != null ? `<div class="icard">
      <div class="ic-head">Luogo dello scatto</div>
      <table>
        ${d.place ? `<tr><td>Luogo</td><td><a href="#" data-search-place="${esc(d.place.replace(/^vicino a /, "").split(",")[0])}" title="Cerca le foto scattate qui">${esc(d.place)}</a></td></tr>` : ""}
        ${d.gps_lat != null ? `<tr><td>GPS</td><td>${fmtCoord(d.gps_lat, d.gps_lon)}<br>
          <a href="#" data-map-focus="${d.gps_lat},${d.gps_lon}">Sulla mappa</a> · <a href="#" data-apple-maps="${d.gps_lat},${d.gps_lon}">Apri in Mappe</a></td></tr>` : ""}
      </table>
    </div>` : ""}
    <div class="ifoot">In catalogo dal ${fmtDate(d.added_at)}</div>`;
  drawHisto(box.querySelector(".histo"), id);
  fillStackRow(box);
  fillDev(box);
}

// ================================================================ sviluppo dei DNG
// Pannello «Sviluppo» (solo DNG): i cursori del pannello Base di Camera Raw. I valori si
// salvano nel DNG con gli stessi nomi di Camera Raw (sviluppo.py): Photoshop e Lightroom
// li ritrovano. Si salva al rilascio del cursore; doppio clic sul nome: torna a zero.
const DEV_ROWS = [
  ["Temperature", "Temperatura"], ["Tint", "Tinta"], "-",
  ["Exposure2012", "Esposizione"], ["Contrast2012", "Contrasto"], "-",
  ["Highlights2012", "Luci"], ["Shadows2012", "Ombre"], ["Whites2012", "Bianchi"], ["Blacks2012", "Neri"], "-",
  ["Texture", "Texture"], ["Clarity2012", "Chiarezza"], ["Dehaze", "Rimozione foschia"], "-",
  ["Vibrance", "Vividezza"], ["Saturation", "Saturazione"]];
const DEV_WB = [["As Shot", "Come scattato"], ["Auto", "Auto"], ["Daylight", "Luce diurna"], ["Cloudy", "Nuvoloso"], ["Shade", "Ombra"],
  ["Tungsten", "Tungsteno"], ["Fluorescent", "Fluorescente"], ["Flash", "Flash"], ["Custom", "Personale"]];
const DEV = {id: null, v: null, open: false};
try { DEV.open = localStorage.getItem("devAperto") === "1"; } catch (e) { /* senza memoria del browser */ }   // chiusa di default
let DEVCLIP = null;                       // impostazioni copiate (⇧⌘C)
const TMIN = 2000, TMAX = 50000;          // temperatura su scala logaritmica, come in Camera Raw
const devRange = k => k === "Temperature" ? [0, 1000, 1] : k === "Tint" ? [-150, 150, 1] : k === "Exposure2012" ? [-5, 5, 0.05] : [-100, 100, 1];
const devToSlider = (k, v) => k === "Temperature" ? Math.round(Math.log(v / TMIN) / Math.log(TMAX / TMIN) * 1000) : v;
const devFromSlider = (k, s) => k === "Temperature" ? Math.round(TMIN * Math.pow(TMAX / TMIN, s / 1000) / 10) * 10 : +s;
function devFmt(k, v) {
  if (v == null) return "—";
  if (k === "Temperature") return String(Math.round(v));
  if (k === "Exposure2012") return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2).replace(".", ",");
  return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v));
}
function devInSelection() {
  if (S.detail && S.sel.size === 1 && S.sel.has(S.detail.id)) return (S.detail.ext || "").toLowerCase() === "dng";
  for (const pg of S.pages.values()) for (const it of pg) if (S.sel.has(it.id) && (it.x || "").toLowerCase() === "dng") return true;
  return false;
}
async function fillDev(box) {
  const el = box.querySelector(".devcard"); if (!el) return;
  const id = +el.dataset.dev;
  if (DS.id && DS.id !== id) devFlush();
  const r = await api(`/api/develop?id=${id}`).catch(e => ({error: e.message}));
  if (!el.isConnected) return;
  if (!r.available) { el.remove(); return; }
  devSet(id, r);
  renderDev(el);
  devPreview();
}
function renderDev(el) {
  const v = DEV.v, edited = devEdited(v);
  const slider = ([k, name]) => {
    const [min, max, step] = devRange(k);
    const val = v[k] != null ? v[k] : k === "Temperature" ? 5500 : 0;
    const zero = k !== "Temperature" && k !== "Tint" ? (0 - min) / (max - min) * 100 : null;
    return `<div class="dv-row${v[k] == null ? " unset" : ""}" data-k="${k}">
      <label title="Doppio clic: torna a zero">${name}</label><output${DEV.writable ? ` tabindex="-1" title="Clic: scrivi il valore"` : ""}>${devFmt(k, v[k])}</output>
      <input type="range" class="dv-${k}" min="${min}" max="${max}" step="${step}" value="${devToSlider(k, val)}"${DEV.writable ? "" : " disabled"}${zero != null ? ` style="--z:${zero}%"` : ""}></div>`;
  };
  const fixed = el.classList.contains("dv-fixed"), open = fixed || DEV.open;
  el.innerHTML = `<button class="dv-head" ${fixed ? "disabled" : "data-dv-toggle"}>${ICON.dev}<span>Sviluppo</span>${edited ? `<i class="dv-dot" title="Regolazioni salvate nel DNG"></i>` : ""}${ICON.chevd}</button>
    ${open ? `<div class="dv-body">
      <div class="dv-seg"><button class="${v.ConvertToGrayscale ? "" : "on"}" data-dv-gray="0">Colore</button><button class="${v.ConvertToGrayscale ? "on" : ""}" data-dv-gray="1">Bianco e nero</button></div>
      <div class="dv-wb"><span>Bilanciamento</span><select data-dv-wb>${DEV_WB.map(([k, t]) => `<option value="${k}"${v.WhiteBalance === k ? " selected" : ""}>${t}</option>`).join("")}${DEV_WB.some(([k]) => k === v.WhiteBalance) ? "" : `<option selected>${esc(v.WhiteBalance)}</option>`}</select></div>
      ${DEV_ROWS.map(r => r === "-" ? `<div class="dv-sep"></div>` : slider(r)).join("")}
      <div class="dv-foot"><button class="dv-auto" data-dv-auto title="Esposizione, contrasto, luci, ombre, bianchi, neri e vividezza calcolati dalla foto"${DEV.writable && DEV.render ? "" : " disabled"}>Auto</button><button data-dv-reset${edited ? "" : " disabled"}>Reimposta</button><button data-dv-copy title="⇧⌘C">Copia</button><button data-dv-paste title="⇧⌘V"${DEVCLIP ? "" : " disabled"}>Incolla</button></div>
      <div class="dv-note">${DEV.writable ? fixed ? (DEV.render ? "Salvate nel DNG pochi secondi dopo l'ultima modifica. Lo sviluppo è di macOS (Core Image): simile a Camera Raw, non identico." : "Salvate nel DNG pochi secondi dopo l'ultima modifica. L'anteprima è approssimata: lo sviluppo vero c'è solo nell'app per Mac.") : "Salvate nel DNG pochi secondi dopo l'ultima modifica: le ritrovi in Camera Raw e Lightroom. Per vederle in grande: doppio clic sulla foto, poi D." : "Questo DNG non ha la sezione XMP: riconvertilo con Adobe DNG Converter per poterlo regolare."}</div>
    </div>` : ""}`;
}
function devEdited(v) {
  return !!v && (v.ConvertToGrayscale || (v.WhiteBalance && v.WhiteBalance !== "As Shot") ||
    DEV_ROWS.some(r => r !== "-" && r[0] !== "Temperature" && r[0] !== "Tint" && v[r[0]]));
}
function devSet(id, r) {
  if (DEV.baseId !== id) { DEV.base = {...r.values}; DEV.baseId = id; }   // per l'anteprima: com'era all'apertura
  if (DEV.ibaseId !== id) { DEV.ibase = {...r.values}; DEV.ibaseId = id; } // idem per la foto del pannello
  DEV.id = id; DEV.v = DS.id === id && DS.values ? {...r.values, ...DS.values} : r.values;
  DEV.writable = r.writable; DEV.render = !!r.render; DEV.live = {};
  patchItems([id], {d: r.edited ? 1 : undefined});
}
// Modo Sviluppo nella vista singola: la foto grande e i cursori a destra (D per entrare e uscire)
function devMode(on) {
  if (on === !!DEV.mode) return;
  if (on && !L.devId) return toast("Lo sviluppo è disponibile per i DNG");
  DEV.mode = on;
  $("#loupe").classList.toggle("dev-mode", on);
  $("#loupe-dev").hidden = !on;
  $("#loupe-devbtn").classList.toggle("on", on);
  if (on) devLoupeLoad(L.devId); else { devFlush(); DEV.fx = false; loupeFilter(); }
  loupeLayout();
}
async function devLoupeLoad(id, keep = false) {
  const el = $("#loupe-dev");
  if (!id) { el.dataset.dev = ""; el.innerHTML = `<div class="dv-none">${ICON.dev}<p>Lo sviluppo è disponibile per i DNG.</p></div>`; DEV.fx = false; loupeFilter(); return; }
  if (DS.id && DS.id !== id) devFlush();
  if (!keep) { el.dataset.dev = id; DEV.fx = false; loupeFilter(); }
  const r = await api(`/api/develop?id=${id}`).catch(() => null);
  if (!r || +el.dataset.dev !== id || !DEV.mode) return;
  if (!r.available) { el.innerHTML = `<div class="dv-none">${ICON.dev}<p>Questo file non si può regolare.</p></div>`; return; }
  devSet(id, r);
  renderDev(el);
  devPreview();
  devRender();
}
// Anteprima approssimata sull'immagine della vista singola: filtro SVG (#dvf) con una curva
// di toni (esposizione, contrasto, luci, ombre, bianchi, neri), bilanciamento e saturazione.
// Mostra la differenza rispetto ai valori dell'immagine a schermo (DEV.base): all'inizio
// l'anteprima del DNG, poi l'ultimo sviluppo vero arrivato da Core Image (devRender). Così
// mentre si trascina un cursore la foto risponde subito, e lo sviluppo vero la raggiunge.
const devCur = () => ({...DEV.v, ...DEV.live});
// durante il trascinamento: al massimo un aggiornamento del filtro per fotogramma
let devPending = false;
function devPreviewSoon() {
  if (devPending) return;
  devPending = true;
  requestAnimationFrame(() => { devPending = false; devPreview(); });
}
// dove si vede lo sviluppo: la vista singola in modo Sviluppo, o la foto in cima al pannello
// informazioni (sviluppo «al volo» nella griglia), ognuna con la sua base
function devTarget() {
  if (DEV.mode) return +$("#loupe-dev").dataset.dev === DEV.id && DEV.baseId === DEV.id ? "loupe" : null;
  return $("#loupe").hidden && DEV.ibaseId === DEV.id && $(`#info .devcard[data-dev="${DEV.id}"]`) && $("#info .prev img") ? "info" : null;
}
function devApplyFx() {
  const im = $("#info .prev img");
  if (im) im.style.filter = !DEV.mode && DEV.ifx ? "url(#dvf)" : "";
  loupeFilter();
}
function devPreview() {
  const tgt = devTarget();
  DEV.fx = DEV.ifx = false;
  if (!tgt || !DEV.v) return devApplyFx();
  const cur = devCur(), b = tgt === "loupe" ? DEV.base : DEV.ibase;
  const d = k => (cur[k] || 0) - (b[k] || 0);
  const dE = d("Exposure2012"), dC = d("Contrast2012") / 100 + d("Clarity2012") / 400 + d("Dehaze") / 300 + d("Texture") / 800;
  const dH = d("Highlights2012") / 100, dS = d("Shadows2012") / 100, dW = d("Whites2012") / 100, dB = d("Blacks2012") / 100;
  const curve = x => {
    let y = Math.pow(Math.pow(x, 2.2) * Math.pow(2, dE), 1 / 2.2);             // esposizione (in luce lineare)
    y = 0.5 + (y - 0.5) * (1 + dC * 0.6);                                       // contrasto
    y += dS * 0.18 * Math.exp(-Math.pow((y - 0.22) / 0.17, 2));                 // ombre
    y += dH * 0.18 * Math.exp(-Math.pow((y - 0.78) / 0.17, 2));                 // luci
    // bianchi e neri come nello sviluppo vero (fcimg serve)
    if (dW > 0) { const t = y * (1 + 1.1 * dW); y = t <= 0.8 ? t : 0.8 + 0.2 * (1 - Math.exp(-(t - 0.8) / 0.2)); }
    else if (dW < 0) y -= -dW * 0.3 * Math.pow(y, 3);
    y = Math.max(0, Math.min(1, y));
    if (dB < 0) y = Math.pow(y, 1 + 1.5 * -dB * (1 - y));
    else if (dB > 0) y = 1 - Math.pow(1 - y, 1 + 1.3 * dB * y);
    return Math.max(0, Math.min(1, y));
  };
  const table = Array.from({length: 33}, (_, i) => curve(i / 32).toFixed(4)).join(" ");
  document.querySelectorAll("#dvf feComponentTransfer > *").forEach(fn => fn.setAttribute("tableValues", table));
  // bilanciamento: differenza in mired tra la temperatura nuova e quella di partenza
  const T0 = b.Temperature || 5500, T1 = cur.Temperature || T0;
  const mired = 1e6 / T0 - 1e6 / T1, tint = (cur.Tint || 0) - (b.Tint || 0);
  const r = 1 + mired * 0.0016, bl = 1 - mired * 0.0016, g = 1 - tint * 0.0018;
  $("#dvf-wb").setAttribute("values", `${r.toFixed(4)} 0 0 0 0  0 ${g.toFixed(4)} 0 0 0  0 0 ${bl.toFixed(4)} 0 0  0 0 0 1 0`);
  let sat = 1 + d("Saturation") / 100 + d("Vibrance") / 160 + d("Dehaze") / 400;
  if (cur.ConvertToGrayscale && !b.ConvertToGrayscale) sat = 0;
  if (!cur.ConvertToGrayscale && b.ConvertToGrayscale) sat = 1;      // il colore torna solo col render vero
  $("#dvf-sat").setAttribute("values", Math.max(0, sat).toFixed(4));
  const fx = !!(dE || dC || dH || dS || dW || dB || mired || tint || sat !== 1);
  if (tgt === "loupe") DEV.fx = fx; else DEV.ifx = fx;
  devApplyFx();
}
// la foto in cima al pannello informazioni dopo un salvataggio: nuova miniatura (se non sta già
// mostrando lo sviluppo dal vivo, un'immagine blob: più grande)
function infoPrevRefresh(versions) {
  const id = S.detail && S.detail.id, im = $("#info .prev img");
  if (!id || !im || (versions && versions[id] == null) || im.src.startsWith("blob:")) return;
  im.src = thumbURL(id);
}
async function devSave(values, ids = [DEV.id], extra = {}) {
  const r = await safe(() => api("/api/develop", {ids, values, ...extra}));
  if (!r) { if (DEV.id) refreshDev(); return; }
  if (r.errori && r.errori.length) toast(`Non salvate in ${r.errori.length} foto: ${r.errori[0][1]}`);
  if (r.versions) {                              // miniature sviluppate di nuovo: nuovo indirizzo
    for (const [id, v] of Object.entries(r.versions)) VERS.set(+id, v);
    for (const pg of S.pages.values()) for (const it of pg) if (r.versions[it.id]) it.v = r.versions[it.id];
    infoPrevRefresh(r.versions);
  }
  if (r.values && ids.length === 1 && ids[0] === DEV.id) {
    const v = DS.id === DEV.id && DS.values ? {...r.values, ...DS.values} : r.values;
    const same = JSON.stringify(v) === JSON.stringify(DEV.v);
    DEV.v = v;
    if (!same && !document.activeElement?.closest?.(".devcard")) devRenderAll();
  }
  // il segno «sviluppata» nelle miniature: per una foto lo sappiamo, per tante si ricarica la vista
  if (ids.length > 1 || extra.paste) await reload(true); else { patchItems(ids, {d: r.edited ? 1 : undefined}); render(); }
  return r;
}
// Le modifiche si vedono subito ma si scrivono nel DNG (sul NAS) solo dopo DEV_SAVE_MS senza
// toccare i cursori, o prima: cambiando foto, uscendo dallo Sviluppo, con ⌘Z, chiudendo l'app.
// Ogni salvataggio è un passo di Annulla.
const DEV_SAVE_MS = 4000;
const DEV_WB_PRESETS = {Daylight: [5500, 10], Cloudy: [6500, 10], Shade: [7500, 10], Tungsten: [2850, 0],
  Fluorescent: [3800, 21], Flash: [5500, 0]};
const DS = {id: null, values: null, timer: null};
function devChange(values) {
  if (!DEV.v || !DEV.id) return;
  values = {...values};
  const wb = values.WhiteBalance;
  if (DEV_WB_PRESETS[wb]) [values.Temperature, values.Tint] = DEV_WB_PRESETS[wb];
  else if (wb === "As Shot") { values.Temperature = null; values.Tint = null; }
  else if (("Temperature" in values || "Tint" in values) && !wb) values.WhiteBalance = "Custom";
  if (DS.id && DS.id !== DEV.id) devFlush();
  DEV.v = {...DEV.v, ...values};
  for (const k in values) delete DEV.live[k];
  DS.id = DEV.id; DS.values = {...(DS.values || {}), ...values};
  clearTimeout(DS.timer); DS.timer = setTimeout(devFlush, DEV_SAVE_MS);
  devRenderAll();
  devRender();
}
function devFlush() {
  clearTimeout(DS.timer); DS.timer = null;
  if (!DS.values) return Promise.resolve();
  const id = DS.id, values = DS.values;
  DS.id = null; DS.values = null;
  return devSave(values, [id]);
}
// chiudendo la finestra: invio senza aspettare la risposta
window.addEventListener("pagehide", () => {
  if (!DS.values) return;
  try { fetch("/api/develop", {method: "POST", keepalive: true, headers: {"Content-Type": "application/json"},
    body: JSON.stringify({ids: [DS.id], values: DS.values})}); } catch (e) { /* pazienza */ }
  DS.values = null;
});

// Sviluppo vero con Core Image (fcimg sul Mac), nella vista singola: una richiesta alla volta,
// e se nel frattempo i valori sono cambiati se ne fa subito un'altra con gli ultimi.
// Alla dimensione dello schermo; a piena risoluzione dopo aver ingrandito al 100%.
const DR = {busy: null, again: false, url: null, failed: false};
function devRender() {
  const tgt = devTarget();
  if (!tgt || !DEV.render || !DEV.v || (tgt === "loupe" && DEV.id !== L.id)) return Promise.resolve();
  if (DR.busy) { DR.again = true; return DR.busy; }
  return (DR.busy = devRenderLoop());
}
async function devRenderLoop() {
  try {
    do {
      DR.again = false;
      const tgt = devTarget(); if (!tgt) break;
      const id = DEV.id, vals = devCur(), dpr = window.devicePixelRatio || 1;
      const full = tgt === "loupe" && (L.full === "yes" || L.full === "loading");
      const box = tgt === "loupe" ? stage : $("#info .prev");
      const max = full ? 0 : Math.max(400, Math.min(3200, Math.round(Math.max(box.clientWidth, box.clientHeight) * dpr)));
      const res = await fetch("/api/develop/render", {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({id, values: vals, max})});
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Errore ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const im = new Image();
      await new Promise((ok, ko) => { im.onload = ok; im.onerror = () => ko(new Error("immagine non valida")); im.src = url; });
      if (DEV.id !== id || devTarget() !== tgt || (tgt === "loupe" && L.id !== id)) { URL.revokeObjectURL(url); continue; }
      if (tgt === "info") {                      // la foto del pannello informazioni
        const pim = $("#info .prev img"), old = pim.src;
        pim.onload = () => { if (old.startsWith("blob:")) URL.revokeObjectURL(old); };
        pim.src = url;
        DEV.ibase = vals; DEV.ibaseId = id;
        DR.failed = false;
        devPreview();
        continue;
      }
      const prev = DR.url; DR.url = url;
      L.dev = true;
      if (full) { L.full = "yes"; L.natW = im.naturalWidth; }
      limg.onload = () => { loupeLayout(); if (prev) URL.revokeObjectURL(prev); };
      limg.src = url;
      DEV.base = vals; DEV.baseId = id;
      DR.failed = false;
      devPreview();
    } while (DR.again);
  } catch (e) {
    if (!DR.failed) toast("Sviluppo non riuscito: " + e.message + " (resta l'anteprima approssimata)", true);
    DR.failed = true;
  } finally { DR.busy = null; }
}
function refreshDev() {
  const box = $("#info"); if (box.querySelector(".devcard")) fillDev(box);
  if (DEV.mode && DEV.id) devLoupeLoad(DEV.id, true);
}
function devRenderAll() {
  document.querySelectorAll(".devcard").forEach(el => { if (+el.dataset.dev === DEV.id) renderDev(el); });
  devPreview();
}
function devCopy() {
  if (!DEV.v || !S.sel.has(DEV.id)) return toast("Seleziona un DNG per copiarne le impostazioni di sviluppo");
  const {WhiteBalance, ConvertToGrayscale} = DEV.v;
  DEVCLIP = {WhiteBalance, ConvertToGrayscale};
  for (const r of DEV_ROWS) if (r !== "-") DEVCLIP[r[0]] = DEV.v[r[0]];
  toast("Impostazioni di sviluppo copiate: selezionale altre foto e premi ⇧⌘V");
  devRenderAll();
}
async function devPaste() {
  if (!DEVCLIP) return toast("Prima copia le impostazioni da un DNG (⇧⌘C)");
  const ids = selIds(); if (!ids.length) return;
  await devFlush();
  const r = await devSave(DEVCLIP, ids, {paste: true});
  if (r) { toast(`Impostazioni incollate in ${r.done.toLocaleString("it-IT")} DNG`); refreshDev(); }
}
// «Auto»: i valori li calcola il server dallo sviluppo neutro della foto (sviluppo.auto_values);
// per tante foto è un lavoro in background
// wb: bilanciamento del bianco automatico (voce «Auto» del menu Bilanciamento) invece dei toni
async function devAuto(ids, wb = false) {
  await devFlush();
  const one = ids.length === 1 && ids[0] === DEV.id;
  const nome = wb ? "Bilanciamento automatico" : "Sviluppo automatico";
  if (ids.length > 1) toast(`${nome} dei DNG selezionati: lo trovi in basso`);
  const r = await safe(() => api("/api/develop/auto", {ids, wb}));
  if (!r) { if (one) devRenderAll(); return; }   // il menu torna a com'era
  if (r.job) return pollJobs();
  if (r.versions) {
    for (const [id, v] of Object.entries(r.versions)) VERS.set(+id, v);
    for (const pg of S.pages.values()) for (const it of pg) if (r.versions[it.id]) { it.v = r.versions[it.id]; it.d = r.edited ? 1 : undefined; }
    infoPrevRefresh(r.versions);
  }
  if (one && r.values) { DEV.v = r.values; devRenderAll(); devRender(); }
  render();
  if (!one) refreshDev();
  toast(`${nome} applicato (⌘Z per annullare)`);
}
async function devReset(ids) {
  await devFlush();
  const r = await safe(() => api("/api/develop", {ids, reset: true}));
  if (r) { toast(ids.length > 1 ? `Sviluppo reimpostato in ${r.done} DNG` : "Sviluppo reimpostato"); await reload(true); refreshDev(); infoPrevRefresh(); }
}
document.addEventListener("input", e => {
  const inp = e.target.closest(".devcard input[type=range]"); if (!inp) return;
  const row = inp.closest(".dv-row"), k = row.dataset.k;
  row.querySelector("output").textContent = devFmt(k, devFromSlider(k, inp.value));
  row.classList.remove("unset");
  DEV.live[k] = devFromSlider(k, inp.value);
  devPreviewSoon();
  devRender();
});
document.addEventListener("change", e => {
  const inp = e.target.closest(".devcard input[type=range]");
  if (inp) { const k = inp.closest(".dv-row").dataset.k; inp.blur(); return devChange({[k]: devFromSlider(k, inp.value)}); }
  const wb = e.target.closest("[data-dv-wb]");
  if (wb) { wb.blur(); if (wb.value === "Auto") devAuto([DEV.id], true); else devChange({WhiteBalance: wb.value}); }
});
$("#loupe-devbtn").onclick = () => devMode(!DEV.mode);
document.addEventListener("dblclick", e => {
  const lab = e.target.closest(".devcard .dv-row label"); if (!lab) return;
  const k = lab.parentNode.dataset.k;
  if (k === "Temperature" || k === "Tint") return devChange({WhiteBalance: "As Shot"});
  devChange({[k]: 0});
});
// valori a mano: clic sul numero, si scrive (anche con la virgola), Invio conferma, Esc annulla,
// ↑ ↓ di un passo (⇧ di dieci), Tab passa al cursore successivo
const DEV_LIMITS = {Temperature: [2000, 50000, 50], Tint: [-150, 150, 1], Exposure2012: [-5, 5, 0.05]};
const devLimits = k => DEV_LIMITS[k] || [-100, 100, 1];
function devEditValue(out) {
  const row = out.closest(".dv-row"), k = row.dataset.k, cardEl = row.closest(".devcard");
  if (!DEV.writable || row.querySelector(".dv-num")) return;
  const cur = devCur()[k];
  const inp = document.createElement("input");
  inp.className = "dv-num"; inp.type = "text"; inp.inputMode = "decimal"; inp.spellcheck = false;
  inp.value = cur == null ? "" : k === "Exposure2012" ? (+cur).toFixed(2).replace(".", ",") : String(Math.round(cur));
  out.hidden = true; out.after(inp); inp.focus(); inp.select();
  let done = false;
  const parse = () => {
    const n = parseFloat(inp.value.trim().replace(/\s/g, "").replace("−", "-").replace(",", "."));
    if (!isFinite(n)) return null;
    const [min, max] = devLimits(k);
    const v = Math.max(min, Math.min(max, n));
    return k === "Exposure2012" ? Math.round(v * 100) / 100 : Math.round(v);
  };
  const finish = (save, next = 0) => {
    if (done) return; done = true;
    const v = save ? parse() : null;
    inp.remove(); out.hidden = false;
    if (v != null && v !== cur) devChange({[k]: v});
    if (next) {             // dopo devChange le righe sono nuove (la scheda resta): si cerca per chiave
      const all = [...cardEl.querySelectorAll(".dv-row")];
      const i = all.findIndex(r => r.dataset.k === k), to = all[i + next];
      if (to) devEditValue(to.querySelector("output"));
    }
  };
  inp.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    else if (e.key === "Tab") { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const [min, max, step] = devLimits(k), base = parse() ?? (k === "Temperature" ? 5500 : 0);
      const v = Math.max(min, Math.min(max, base + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
      inp.value = k === "Exposure2012" ? v.toFixed(2).replace(".", ",") : String(Math.round(v));
      inp.select();
    }
  });
  inp.addEventListener("blur", () => finish(true));
}
document.addEventListener("click", e => {
  const card = e.target.closest(".devcard"); if (!card) return;
  const out = e.target.closest(".dv-row output");
  if (out) return devEditValue(out);
  if (e.target.closest("[data-dv-toggle]")) {
    DEV.open = !DEV.open; try { localStorage.setItem("devAperto", DEV.open ? "1" : "0"); } catch (err) { /* niente */ }
    return renderDev(card);
  }
  const g = e.target.closest("[data-dv-gray]");
  if (g) { const on = g.dataset.dvGray === "1"; if (on !== !!DEV.v.ConvertToGrayscale) devChange({ConvertToGrayscale: on}); return; }
  if (e.target.closest("[data-dv-auto]")) return devAuto([DEV.id]);
  if (e.target.closest("[data-dv-reset]")) return devReset([DEV.id]);
  if (e.target.closest("[data-dv-copy]")) return devCopy();
  if (e.target.closest("[data-dv-paste]")) return devPaste();
});

// pila: miniature dei componenti (clic: apri) e «Mostra le foto della pila»
async function fillStackRow(box) {
  const el = box.querySelector(".stackbar"); if (!el) return;
  const d = await stackInfo(+el.dataset.stack).catch(() => null); if (!d) return;
  el.innerHTML = `<div class="sb-head">${ICON.stack}<span>Pila di ${d.photos.length} foto</span>
      <button class="link" data-stack-open="${d.id}">Mostra le foto della pila</button></div>
    <div class="sb-thumbs">${d.photos.map(p => `<button data-ps="${p.id}" class="${p.id === d.cover ? "cover" : ""}" title="${esc(p.n)}${p.id === d.cover ? " (copertina)" : ""} — clic: apri"><img src="${thumbURL(p.id)}" alt="" onerror="this.remove()"></button>`).join("")}</div>`;
}
// gemello RAW di un JPG: si apre a parte (le altre operazioni valgono per tutti e due)
// e così le varianti («bn», «seppia»…), una riga ciascuna
function pairRow(it) {
  return altsOf(it).slice(1).map(a => {
    const x = esc(a.lab), what = a.k ? `la variante ${x}` : `il ${x}`;
    return `<div class="pairbar"><span class="ext alt">${x}</span><span title="${esc(a.n)}">${a.k ? `Variante: ${esc(a.n)}` : `Anche in ${x}`}</span>
    <button data-open-pair="default" data-pid="${a.id}" title="Apri ${what}">Apri</button><button class="ico" data-open-pair="finder" data-pid="${a.id}" title="Mostra ${what} nel Finder">${ICON.finder}</button></div>`;
  }).join("");
}
// pulsanti del pannello: Apri (con l'app predefinita del Mac) è l'azione principale, rotazioni come icone
function actionRows(one) {
  const ps = `Apri${!one && S.sel.size > 50 ? " (prime 50)" : ""}`;
  return `<div class="row acts-main"><button class="primary" data-open="default" title="⌘E · altre app: tasto destro › Apri con">${ps}</button>
      <span class="rot"><button class="ico" data-rot="-90" title="Ruota a sinistra (⌘←)">${ICON.rotl}</button><button class="ico" data-rot="90" title="Ruota a destra (⌘→)">${ICON.rotr}</button></span></div>
    <div class="row acts-sec">${one ? `<button data-open="finder" title="⌘R">${ICON.finder}Mostra nel Finder</button>` : ""}<button data-act="export" title="⇧⌘E">${ICON.export}Esporta JPEG…</button></div>`;
}
// percorso breve: le ultime due cartelle (quello completo è nel suggerimento)
function shortPath(p) {
  const parts = String(p || "").split("/").filter(Boolean);
  parts.pop();
  return (parts.length > 2 ? "…/" : "/") + parts.slice(-2).join("/");
}

// dati di scatto (solo quelli presenti nel file)
// dati di scatto come sul display di una fotocamera: i quattro valori in grande, poi corpo e obiettivo
function shotCard(x) {
  if (!x) return "";
  const tiles = [[x.focal, "focale", x.focal35 && `${x.focal35} eq.`], [x.fnumber, "apertura"], [x.exposure, "tempo"],
    [x.iso && x.iso.replace(/^ISO\s*/, ""), "ISO"]].filter(([v]) => v);
  const gear = [x.camera, x.lens].filter(Boolean).map(esc).join(" · ");
  if (!tiles.length && !gear) return "";
  return `<div class="shot">${tiles.length ? `<div class="sh-tiles">${tiles.map(([v, k, e]) => `<div${e ? ` title="Equivalente al pieno formato: ${esc(e.replace(" eq.", ""))}"` : ""}><b>${esc(v)}</b><span>${k}</span>${e ? `<i>${esc(e)}</i>` : ""}</div>`).join("")}</div>` : ""}
    ${gear ? `<div class="sh-gear" title="${gear}">${gear}</div>` : ""}</div>`;
}
// «8 agosto 2024, 21:40»
function fmtLong(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(t || ""); if (!m) return fmtDate(t);
  const mesi = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  return `${+m[3]} ${mesi[+m[2] - 1]} ${m[1]}${m[4] ? `, ${m[4]}:${m[5]}` : ""}`;
}
// istogramma RGB dalla miniatura (piccola: basta e non rallenta nulla)
const HISTO = new Map();
function drawHisto(cv, id) {
  if (!cv) return;
  const paint = h => {
    if (!cv.isConnected) return;
    if (!h) { cv.remove(); return; }
    const g = cv.getContext("2d"), W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    // altezza: il valore più alto esclusi i neri e i bianchi puri di ogni canale (nelle foto
    // notturne il picco del nero schiaccerebbe tutto il resto); quei picchi escono dal bordo
    const max = Math.max(1, ...h.map(c => Math.max(...c.slice(2, -2))));
    g.globalCompositeOperation = "lighter";
    [["255,90,80", h[0]], ["90,210,110", h[1]], ["90,140,255", h[2]]].forEach(([c, bins]) => {
      g.beginPath(); g.moveTo(0, H);
      bins.forEach((v, i) => g.lineTo(i / (bins.length - 1) * W, H - Math.min(1, v / max) * (H - 2)));
      g.lineTo(W, H); g.closePath(); g.fillStyle = `rgba(${c},.55)`; g.fill();
    });
    g.globalCompositeOperation = "source-over";
    cv.classList.add("ready");
  };
  if (HISTO.has(id)) return paint(HISTO.get(id));
  const im = new Image();
  im.crossOrigin = "anonymous";
  // indirizzo distinto da quello della griglia: WebKit riusa la miniatura già in cache, che
  // senza il permesso CORS non si può leggere (l'istogramma spariva)
  im.onload = () => {
    try {
      const w = 160, hgt = Math.max(1, Math.round(160 * im.naturalHeight / im.naturalWidth));
      const c = document.createElement("canvas"); c.width = w; c.height = hgt;
      const x = c.getContext("2d"); x.drawImage(im, 0, 0, w, hgt);
      const px = x.getImageData(0, 0, w, hgt).data, N = 64, h = [new Array(N).fill(0), new Array(N).fill(0), new Array(N).fill(0)];
      for (let i = 0; i < px.length; i += 4) { h[0][px[i] >> 2]++; h[1][px[i + 1] >> 2]++; h[2][px[i + 2] >> 2]++; }
      HISTO.set(id, h); if (HISTO.size > 300) HISTO.delete(HISTO.keys().next().value);
      paint(h);
    } catch { paint(null); }
  };
  im.onerror = () => paint(null);
  im.src = thumbURL(id) + "&histo=1";
}
const fmtCoord = (la, lo) => `${Math.abs(la).toFixed(4).replace(".", ",")}° ${la >= 0 ? "N" : "S"}, ${Math.abs(lo).toFixed(4).replace(".", ",")}° ${lo >= 0 ? "E" : "O"}`;
$("#info").addEventListener("click", e => {
  const sp = e.target.closest("[data-search-place]");
  if (sp) { e.preventDefault(); $("#search").value = sp.dataset.searchPlace; setScope("all"); markFilters(); return; }
  const f = e.target.closest("[data-map-focus]"), m = e.target.closest("[data-apple-maps]");
  if (!f && !m) return;
  e.preventDefault();
  const [la, lo] = (f || m).dataset[f ? "mapFocus" : "appleMaps"].split(",").map(Number);
  if (f) return openMap({focus: [la, lo]});
  const url = `https://maps.apple.com/?ll=${la},${lo}&q=${encodeURIComponent(S.detail?.filename || "Foto")}`;
  NATIVE ? (location.href = url) : window.open(url, "_blank");    // nell'app si apre Mappe
});
// data e ora da secondi (mtime del file)
function fmtStamp(sec) {
  const t = new Date(sec * 1000), p = n => String(n).padStart(2, "0");
  return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}`;
}

function rateBars(r, l, f) {
  // niente stelle: l'utente non le usa (i valori importati da Lightroom restano nei dati).
  // Etichette a sinistra e bandierine a destra, sulla stessa riga.
  return `<div class="row markbar">
    <div class="labelbar">${Object.entries(LABELS).map(([k, n]) => `<button data-label="${k}" class="lbl-${k}${l === k ? " on" : ""}" title="${n}"></button>`).join("")}
      <button data-label="" class="none" title="Nessuna etichetta"></button></div>
    <div class="ratebar"><button data-flag="1" class="ico${f === 1 ? " on" : ""}" title="Scelta (P)">${ICON.flag}</button><button data-flag="-1" class="ico${f === -1 ? " on rej" : ""}" title="Scartata (X)">${ICON.x}</button></div>
  </div>`;
}

// quanti DNG ci sono nella selezione (anche i gemelli RAW delle coppie JPG + DNG): solo tra le
// pagine già caricate, che per una selezione fatta a mano sono tutte
function selDngCount() {
  let n = 0;
  for (const pg of S.pages.values()) for (const it of pg)
    if (S.sel.has(it.id)) n += altsOf(it).filter(a => /\.dng$/i.test(a.n)).length;
  return n;
}
function showMulti(box) {
  const ndng = selDngCount();
  box.innerHTML = `<div class="fname">${S.sel.size.toLocaleString("it-IT")} foto selezionate</div>
    <p class="small">Le modifiche si applicano a tutte le foto selezionate.</p>
    ${rateBars(-1, undefined, 2)}
    <h4>Raccolte</h4>
    <div class="row"><button data-act="add-coll">＋ Aggiungi a raccolta…</button><button data-act="new-coll-sel">Nuova raccolta con queste</button></div>
    ${S.scope.startsWith("collection:") ? `<div class="row"><button data-act="uncoll-sel">Togli dalla raccolta corrente</button></div>` : ""}
    <h4>Parole chiave</h4>
    <div class="row"><input id="kw-add" list="kw-list" placeholder="Aggiungi a tutte…"><button data-act="kw-add">＋</button></div>
    ${ndng ? `<h4>Sviluppo <span class="n">${ndng.toLocaleString("it-IT")} DNG</span></h4>
    <div class="row"><button data-act="dev-auto" title="Esposizione, contrasto, luci, ombre, bianchi, neri e vividezza calcolati da ogni foto">Auto</button><button data-act="dev-awb" title="Temperatura e tinta calcolate da ogni foto">Bilanciamento auto</button></div>
    <div class="row"><button data-act="dev-paste" title="⇧⌘V"${DEVCLIP ? "" : " disabled"}>Incolla impostazioni</button><button data-act="dev-reset">Reimposta</button></div>` : ""}
    <h4>Azioni</h4>
    ${actionRows(false)}`;
}

$("#info").addEventListener("click", async e => {
  const so = e.target.closest("[data-stack-open],[data-ps]");
  if (so) { e.preventDefault(); return so.dataset.stackOpen ? enterStack(+so.dataset.stackOpen) : safe(() => api("/api/open", {ids: [+so.dataset.ps], how: "default"})); }
  const t = e.target.closest("[data-open-pair],[data-rate],[data-flag],[data-label],[data-open],[data-act],[data-uncoll],[data-unkw],[data-goto],[data-rot]");
  if (!t) return;
  e.preventDefault();
  const ids = selIds();
  if (t.dataset.openPair) return safe(() => api("/api/open", {ids: [+t.dataset.pid], how: t.dataset.openPair}));
  if (t.dataset.uncoll) { e.stopPropagation(); return safe(async () => { await api(`/api/collections/${t.dataset.uncoll}/remove`, {ids}); await loadTree(); if (S.scope === "collection:" + t.dataset.uncoll) reload(true); showInfo(true); }); }
  if (t.dataset.unkw) { e.stopPropagation(); return safe(async () => { await api("/api/keywords", {ids, remove: [+t.dataset.unkw]}); await loadTree(); showInfo(true); }); }
  if (t.dataset.goto) return setScope(t.dataset.goto);
  if (t.dataset.rate) return setMeta({rating: +t.dataset.rate});
  if (t.dataset.flag) { const cur = S.detail && S.sel.size === 1 ? S.detail.flag : null; return setMeta({flag: cur === +t.dataset.flag ? 0 : +t.dataset.flag}); }
  if (t.dataset.label !== undefined) return setMeta({label: t.dataset.label || null});
  if (t.dataset.open) return safe(() => api("/api/open", {ids: shownIds(), how: t.dataset.open}));
  if (t.dataset.rot) return rotate(+t.dataset.rot);
  if (t.dataset.act === "copy-path" && S.detail) return copyText(S.detail.path);
  if (t.dataset.act === "export") return exportDialog(shownIds(), S.sel.size === 1 ? "la foto selezionata" : `${ids.length.toLocaleString("it-IT")} foto selezionate`);
  const act = t.dataset.act;
  if (act === "add-coll") return pickCollection(ids);
  if (act === "new-coll-sel") return newCollection(false, ids);
  if (act === "uncoll-sel") return removeFromCurrentCollection();
  if (act === "kw-add") return addKeywords();
  if (act === "dev-auto" || act === "dev-awb") return devAuto(ids, act === "dev-awb");
  if (act === "dev-paste") return devPaste();
  if (act === "dev-reset") return devReset(ids);
  if (act === "kw-open") { const r = $("#info .kw-row"); if (r) { r.hidden = false; $("#kw-add").focus(); } return; }
});
$("#info").addEventListener("keydown", e => { if (e.target.id === "kw-add" && e.key === "Enter") addKeywords(); });
async function addKeywords() {
  const inp = $("#kw-add"); const names = inp.value.split(",").map(s => s.trim()).filter(Boolean);
  if (!names.length) return;
  await safe(async () => { await api("/api/keywords", {ids: selIds(), add: names}); inp.value = ""; await loadTree(); showInfo(true); toast("Parole chiave aggiunte"); });
}

// ================================================================ vista ingrandita (con zoom)
// Clic: alterna "adatta allo schermo" / 100%. Rotellina (o pizzico sul trackpad): zoom.
// Trascinando ci si sposta nell'immagine ingrandita.
const fullURL = id => `${IMG_BASE}/full/${id}${qv(id)}`;
const L = {i: -1, id: null, fitW: 0, fitH: 0, bx: 0, by: 0, z: 1, tx: 0, ty: 0, natW: 0, full: "no"};
const stage = $("#loupe-stage"), limg = $("#loupe-img");
let loupeIdx = -1;

// alt = {id, n}: mostra un'altra foto al posto di quella della griglia: il RAW gemello
// (pulsante JPG/DNG o tasto V) o un componente della pila (miniature nella barra)
// versione successiva (pulsante o tasto V): JPG → RAW → varianti → di nuovo il JPG
function nextAlt(it) {
  const a = altsOf(it); if (a.length < 2) return null;
  const k = (L.alt + 1) % a.length;
  return k ? a[k] : null;
}
function openLoupe(i, alt = null) {
  const it = itemAt(i); if (!it) return;
  if (loupeIdx !== i || $("#loupe").hidden) { loupeIdx = i; S.cursor = i; S.sel.clear(); S.sel.add(it.id); selChanged(); }
  loupeIdx = i;
  const showId = alt ? alt.id : it.id;
  const showName = alt ? alt.n : it.n;
  const alts = altsOf(it);
  const ai = Math.max(0, alts.findIndex(a => a.id === showId));
  const pb = $("#loupe-pair");
  pb.hidden = alts.length < 2;
  if (alts.length > 1) pb.innerHTML = alts.map((a, k) => `<span data-k="${k}" class="${k === ai ? "on" : ""}" title="${esc(a.n)}">${esc(a.lab)}</span>`).join("");
  L.alt = ai;
  loupeStackRow(it, showId);
  // si sviluppa la foto mostrata: anche il DNG gemello di un JPG o un componente della pila
  const showX = alt ? (/\.([^.]+)$/.exec(alt.n) || [])[1] || "" : it.x || "";
  const dng = showX.toLowerCase() === "dng" && !(showId === it.id && it.m);
  L.devId = dng ? showId : null;
  $("#loupe-devbtn").hidden = !dng;
  if (DEV.mode) devLoupeLoad(L.devId);
  Object.assign(L, {i, id: showId, z: 1, tx: 0, ty: 0, natW: 0, full: "no", dev: false, video: isVideo(it.x)});
  stopVideo();
  limg.hidden = L.video;
  $("#loupe").classList.toggle("is-video", L.video);
  hintFade();
  $("#loupe-hint").textContent = L.video ? "spazio: avvia/ferma · ← → scorri · Esc chiudi"
    : "clic: adatta/100% · doppio clic: griglia · rotellina: zoom · ← →";
  if (L.video) {
    $("#loupe-name").textContent = `${it.n} · ${fmtDate(it.t)}`;
    $("#loupe-zoom").textContent = "Video";
    loupeAttrs();
    $("#loupe").hidden = false;
    if (VIDEO_PLAYABLE.has(it.x.toLowerCase())) {
      const v = $("#loupe-video");
      v.hidden = false; v.poster = previewURL(it.id); v.src = fullURL(it.id);
      v.onerror = () => { v.hidden = true; $("#loupe-novideo").hidden = false; };
    } else $("#loupe-novideo").hidden = false;
    if (STRIP.open) stripRender();
    return;
  }
  limg.onload = () => loupeLayout();
  limg.src = thumbURL(showId);
  const big = new Image();
  big.onload = () => { if (L.id === showId && L.full === "no" && !L.dev) limg.src = big.src; };
  big.src = previewURL(showId);
  $("#loupe-name").textContent = `${showName} · ${fmtDate(it.t)}`;
  $("#loupe").hidden = false;
  loupeAttrs();
  loupeLayout();
  if (STRIP.open) stripRender();
}
// etichetta e bandierina della foto aperta, accanto al nome: scorrendo una per una si vede
// subito se ha già qualcosa (si aggiorna da sola dopo P, X, 6-9, ⌘Z… perché render() la richiama)
function loupeAttrs() {
  const it = itemAt(loupeIdx), el = $("#loupe-attrs");
  const a = [];
  if (it && it.l) a.push(`<span class="la-lab lab-${it.l}" title="Etichetta ${LABELS[it.l] || ""}"><i></i>${LABELS[it.l] || ""}</span>`);
  if (it && it.f === 1) a.push(`<span class="la-flag pick" title="Scelta (P)">${ICON.flagOn}Scelta</span>`);
  if (it && it.f === -1) a.push(`<span class="la-flag rej" title="Scartata (X)">${ICON.x}Scartata</span>`);
  const html = a.join("");
  if (el.innerHTML !== html) el.innerHTML = html;
}
// il testo di aiuto in basso a destra si attenua dopo qualche secondo (torna passandoci sopra)
let hintT = null;
function hintFade() {
  const h = $("#loupe-hint"); h.classList.remove("faded");
  clearTimeout(hintT); hintT = setTimeout(() => h.classList.add("faded"), 4000);
}
function stopVideo() {
  const v = $("#loupe-video");
  v.pause(); v.removeAttribute("src"); v.removeAttribute("poster"); v.load(); v.hidden = true;
  $("#loupe-novideo").hidden = true;
}
function closeLoupe() { stopVideo(); devMode(false); $("#loupe").hidden = true; L.id = null; setExpo(0); stripHide(true); }

// Striscia delle foto vicine: compare portando il mouse sulla barra in basso, permette di
// saltare avanti o indietro di qualche foto in una serie e sparisce ~2,5 s dopo che il mouse
// è tornato sulla foto. Mostra solo le foto attorno a quella aperta (STRIP_SPAN per lato):
// le miniature fuori dalla striscia vengono tolte, così non restano in coda (vedi dropCell).
const STRIP_SPAN = 60, STRIP_HIDE_MS = 2500;
const STRIP = {open: false, timer: null, from: 0, to: -1, center: -1};
const strip = $("#loupe-strip"), stripTrack = strip.querySelector(".strip-track");
function stripShow() {
  clearTimeout(STRIP.timer); STRIP.timer = null;
  if (STRIP.open) return;
  STRIP.open = true; strip.classList.add("open"); $("#loupe").classList.add("strip-open");
  stripRender(true);
}
function stripHide(now = false) {
  clearTimeout(STRIP.timer); STRIP.timer = null;
  const go = () => { STRIP.open = false; strip.classList.remove("open"); $("#loupe").classList.remove("strip-open"); };
  if (now) go(); else STRIP.timer = setTimeout(go, STRIP_HIDE_MS);
}
async function stripRender(instant = false) {
  const c = loupeIdx; if (c < 0) return;
  const from = Math.max(0, c - STRIP_SPAN), to = Math.min(S.total - 1, c + STRIP_SPAN);
  // carica le pagine che servono (la striscia può scavalcare il confine di una pagina)
  const need = new Set([Math.floor(from / PAGE), Math.floor(to / PAGE)].filter(p => !S.pages.has(p)));
  if (need.size) { await Promise.all([...need].map(loadPage)); if (loupeIdx !== c) return; }
  if (from !== STRIP.from || to !== STRIP.to) {
    const keep = new Map();
    for (const el of [...stripTrack.children]) {
      const i = +el.dataset.i, it = itemAt(i);
      if (i >= from && i <= to && it && +el.dataset.id === it.id) keep.set(i, el); else dropCell(el);
    }
    for (let i = from; i <= to; i++) {
      let el = keep.get(i);
      if (!el) {
        const it = itemAt(i);
        el = document.createElement("button");
        el.className = "sthumb"; el.dataset.i = i; el.tabIndex = -1;
        if (it) {
          el.dataset.id = it.id; el.title = it.n;
          if (it.f === -1) el.classList.add("rejected");
          el.innerHTML = it.m ? `<span class="ph">${esc(it.x || "?")}</span>`
            : `<img alt="" draggable="false" decoding="async" src="${thumbURL(it.id)}">${isVideo(it.x) ? `<span class="sv">▶</span>` : ""}`;
          const img = el.querySelector("img");
          if (img) img.onerror = () => img.replaceWith(Object.assign(document.createElement("span"), {className: "ph", textContent: it.x || "?"}));
        }
      }
      stripTrack.appendChild(el);        // appendChild sposta quelli già presenti nell'ordine giusto
    }
    STRIP.from = from; STRIP.to = to;
  }
  for (const el of stripTrack.children) el.classList.toggle("cur", +el.dataset.i === c);
  // la foto aperta al centro (scorrendo con le frecce la striscia la segue)
  const cur = stripTrack.querySelector(".sthumb.cur");
  if (cur) strip.scrollTo({left: cur.offsetLeft + cur.offsetWidth / 2 - strip.clientWidth / 2,
                           behavior: instant || STRIP.center < 0 ? "auto" : "smooth"});
  STRIP.center = c;
}
stripTrack.addEventListener("mousedown", e => e.preventDefault());   // niente focus: le frecce restano alla vista
stripTrack.addEventListener("click", async e => {
  const b = e.target.closest(".sthumb"); if (!b) return;
  const i = +b.dataset.i;
  if (i === loupeIdx) return;
  if (!itemAt(i)) await loadPage(Math.floor(i / PAGE));
  ensureVisible(i); openLoupe(i);
});
// rotellina verticale -> scorrimento orizzontale della striscia
strip.addEventListener("wheel", e => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); strip.scrollLeft += e.deltaY; }
}, {passive: false});
// zona sensibile: la barra in basso apre la striscia; tornando sulla foto si chiude dopo un po'
$("#loupe").addEventListener("mousemove", e => {
  const bar = $("#loupe-bar").getBoundingClientRect();
  if (e.clientY >= bar.top - 6) return stripShow();
  if (!STRIP.open) return;
  const sr = strip.getBoundingClientRect();
  if (e.clientY >= sr.top - 8) { clearTimeout(STRIP.timer); STRIP.timer = null; }
  else if (!STRIP.timer) stripHide();
});
$("#loupe").addEventListener("mouseleave", () => { if (STRIP.open && !STRIP.timer) stripHide(); });

// Esposizione solo a video (il file non cambia). Uno stop in più raddoppia la luce lineare,
// che nei valori sRGB (gamma ~2,2) equivale a moltiplicare per 2^(EV/2,2): è brightness().
// Resta uguale scorrendo le foto (utile per una serie scura) e si azzera chiudendo la vista.
const expoIn = $("#loupe-expo"); rangeFill(expoIn);
// filtri sull'immagine della vista singola: anteprima approssimata dello sviluppo + esposizione di visione
function loupeFilter() {
  const f = [];
  if (DEV.fx) f.push("url(#dvf)");
  if (L.expo) f.push(`brightness(${Math.pow(2, L.expo / 2.2).toFixed(4)})`);
  limg.style.filter = f.join(" ");
}
function setExpo(ev) {
  ev = Math.round(Math.max(-3, Math.min(3, ev)) * 10) / 10;
  expoIn.value = ev; rangeFill(expoIn);
  L.expo = ev; loupeFilter();
  $("#loupe-expo-val").textContent = ev ? (ev > 0 ? "+" : "−") + Math.abs(ev).toFixed(1).replace(".", ",") + " EV" : "0 EV";
  expoIn.closest(".expo").classList.toggle("on", !!ev);
}
expoIn.addEventListener("input", () => setExpo(+expoIn.value));
expoIn.addEventListener("change", () => expoIn.blur());      // le frecce tornano a scorrere le foto
expoIn.closest(".expo").addEventListener("dblclick", e => { e.preventDefault(); setExpo(0); expoIn.blur(); });
$("#loupe-novideo").addEventListener("click", e => {
  if (e.target.closest("button")) safe(() => api("/api/open", {ids: [L.id], how: "default"}));
});

function loupeLayout() {
  if (!limg.naturalWidth) return;
  const W = stage.clientWidth, H = stage.clientHeight, ar = limg.naturalWidth / limg.naturalHeight;
  if (W / H > ar) { L.fitH = H; L.fitW = H * ar; } else { L.fitW = W; L.fitH = W / ar; }
  L.bx = (W - L.fitW) / 2; L.by = (H - L.fitH) / 2;
  loupeApply();
}
function loupeClamp() {
  const W = stage.clientWidth, H = stage.clientHeight, w = L.fitW * L.z, h = L.fitH * L.z;
  L.tx = w <= W ? (L.fitW - w) / 2 : Math.min(-L.bx, Math.max(W - L.bx - w, L.tx));
  L.ty = h <= H ? (L.fitH - h) / 2 : Math.min(-L.by, Math.max(H - L.by - h, L.ty));
}
function loupeApply(animate = false) {
  loupeClamp();
  limg.classList.toggle("anim", animate);
  // dimensioni reali (non scale()) così il browser ridisegna l'immagine nitida a ogni zoom
  limg.style.width = L.fitW * L.z + "px"; limg.style.height = L.fitH * L.z + "px";
  limg.style.transform = `translate(${L.bx + L.tx}px, ${L.by + L.ty}px)`;
  stage.classList.toggle("zoomed", L.z > 1.01);
  const z100 = L.natW ? L.natW / L.fitW : 0;
  // Adatta e 100% sono pulsanti; le altre misure (rotellina, + e −) compaiono accanto in percentuale
  const fit = Math.abs(L.z - 1) < 0.01, real = !!z100 && Math.abs(L.z - z100) < 0.01;
  $("#loupe-zoombox [data-z=fit]").classList.toggle("on", fit);
  $("#loupe-zoombox [data-z='100']").classList.toggle("on", real);
  $("#loupe-zoom").textContent = L.full === "loading" ? "Caricamento a piena risoluzione…"
    : fit || real ? "" : z100 ? Math.round(L.z / z100 * 100) + "%" : Math.round(L.z * 100) + "%";
}
function loupeZoomAt(px, py, z, animate = false) {
  const z100 = L.natW ? L.natW / L.fitW : 1;
  // si può scendere sotto "adatta" solo per vedere al 100% una foto più piccola dello schermo
  z = Math.max(Math.min(1, z100), Math.min(Math.max(4, z100 * 3), z));
  const u = (px - L.bx - L.tx) / L.z, v = (py - L.by - L.ty) / L.z;
  L.tx = px - L.bx - u * z; L.ty = py - L.by - v * z; L.z = z;
  loupeApply(animate);
}
// carica l'immagine a piena risoluzione (una volta per foto)
function loupeLoadFull() {
  if (L.full !== "no") return Promise.resolve();
  L.full = "loading"; loupeApply();
  if (DEV.mode && DEV.render && DEV.id === L.id) {      // in Sviluppo: lo sviluppo vero a piena risoluzione
    return devRender().then(() => { if (L.full === "loading") { L.full = "no"; loupeApply(); } });
  }
  const id = L.id;
  return new Promise(res => {
    const im = new Image();
    im.onload = () => {
      if (L.id !== id) return res();
      L.full = "yes"; L.natW = im.naturalWidth;
      limg.onload = null; limg.src = im.src;
      const ar = im.naturalWidth / im.naturalHeight;
      if (Math.abs(ar - L.fitW / L.fitH) > 0.02) { L.z = 1; L.tx = L.ty = 0; loupeLayout(); } else loupeApply();
      res();
    };
    im.onerror = () => { if (L.id === id) { L.full = "error"; loupeApply(); toast("Piena risoluzione non disponibile: il NAS è collegato?", true); } res(); };
    im.src = fullURL(id);
  });
}
async function loupeToggle(px, py) {
  if (Math.abs(L.z - 1) >= 0.01) { L.z = 1; L.tx = L.ty = 0; return loupeApply(true); }
  await loupeLoadFull();
  loupeZoomAt(px, py, L.natW ? L.natW / L.fitW : 2, true);
}
async function loupeStep(d) {
  const i = Math.max(0, Math.min(S.total - 1, loupeIdx + d));
  if (!itemAt(i)) await loadPage(Math.floor(i / PAGE));
  ensureVisible(i); openLoupe(i);
}
$("#loupe-back").onclick = () => closeLoupe();
$("#loupe-zoombox").addEventListener("click", async e => {
  const b = e.target.closest("[data-z]"); if (!b) return;
  b.blur();
  const W = stage.clientWidth, H = stage.clientHeight;
  if (b.dataset.z === "fit") { L.z = 1; L.tx = L.ty = 0; return loupeApply(true); }
  await loupeLoadFull();
  loupeZoomAt(W / 2, H / 2, L.natW ? L.natW / L.fitW : 2, true);
});
$("#loupe-pair").onclick = e => {
  e.currentTarget.blur(); const it = itemAt(loupeIdx);
  const k = e.target.closest("[data-k]")?.dataset.k;
  openLoupe(loupeIdx, k !== undefined ? (+k ? altsOf(it)[+k] : null) : nextAlt(it));
};
// miniature della pila nella barra della vista ingrandita
async function loupeStackRow(it, showId) {
  const row = $("#loupe-stack");
  if (!it.s) { row.hidden = true; row.innerHTML = ""; return; }
  const d = await stackInfo(it.s.id).catch(() => null);
  if (!d || itemAt(loupeIdx) !== it) return;
  row.hidden = false;
  row.innerHTML = d.photos.map(p => `<button data-alt="${p.id}" class="${p.id === showId ? "on" : ""}${p.id === d.cover ? " cover" : ""}" title="${esc(p.n)}"><img src="${thumbURL(p.id)}" alt=""></button>`).join("");
}
$("#loupe-stack").addEventListener("mousedown", e => e.preventDefault());
$("#loupe-stack").addEventListener("click", e => {
  const b = e.target.closest("[data-alt]"); if (!b) return;
  const it = itemAt(loupeIdx), d = it && it.s && STACKINFO.get(it.s.id); if (!d) return;
  const p = d.photos.find(p => p.id === +b.dataset.alt);
  openLoupe(loupeIdx, p.id === it.id ? null : {id: p.id, n: p.n});
});
$("#loupe-prev").onclick = () => loupeStep(-1);
$("#loupe-next").onclick = () => loupeStep(1);

stage.addEventListener("wheel", e => {
  if (L.video) return;
  e.preventDefault();
  if (!L.fitW) return;
  const r = stage.getBoundingClientRect();
  const z = L.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
  loupeZoomAt(e.clientX - r.left, e.clientY - r.top, z);
  if (L.z > 1.01) loupeLoadFull();
}, {passive: false});

let drag = null;
stage.addEventListener("pointerdown", e => {
  if (e.button !== 0 || L.video) return;
  drag = {x: e.clientX, y: e.clientY, tx: L.tx, ty: L.ty, moved: false};
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener("pointermove", e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
  if (drag.moved && L.z > 1.01) { stage.classList.add("dragging"); L.tx = drag.tx + dx; L.ty = drag.ty + dy; loupeApply(); }
});
stage.addEventListener("pointerup", e => {
  const d = drag; drag = null; stage.classList.remove("dragging");
  if (!d || d.moved) return;
  const r = stage.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const ir = limg.getBoundingClientRect();
  const onImage = e.clientX >= ir.left && e.clientX <= ir.right && e.clientY >= ir.top && e.clientY <= ir.bottom;
  // doppio clic: torna alla griglia (come Lightroom). Il clic singolo aspetta un attimo
  // per capire se arriva il secondo, poi alterna adatta/100%.
  if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; return closeLoupe(); }
  clickTimer = setTimeout(() => {
    clickTimer = null;
    if ($("#loupe").hidden) return;
    if (!onImage && Math.abs(L.z - 1) < 0.01) return closeLoupe();   // clic sul fondo scuro: chiude
    loupeToggle(px, py);
  }, 240);
});
let clickTimer = null;
window.addEventListener("resize", () => { if (!$("#loupe").hidden) loupeLayout(); });
function loupeKeyZoom(f) {
  const W = stage.clientWidth, H = stage.clientHeight;
  loupeZoomAt(W / 2, H / 2, L.z * f, true);
  if (L.z > 1.01) loupeLoadFull();
}

// ================================================================ tastiera
document.addEventListener("keydown", async e => {
  if (e.target.matches("input, select, textarea") || $("#dlg").open) return;
  if (!$("#dupscreen").hidden || !$("#catscreen").hidden || !$("#mapscreen").hidden) {      // schermate a tutta pagina: niente tasti della griglia
    if (e.key === "Escape" && !$("#dupscreen").hidden) { e.preventDefault(); $("#dupscreen").hidden = true; }
    if (e.key === "Escape" && !$("#mapscreen").hidden) { e.preventDefault(); closeMap(); }
    return;
  }
  const loupe = !$("#loupe").hidden;
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "Escape" && !$("#fpanel").hidden) { e.preventDefault(); closeFilters(); return; }
  if (e.key === "Escape" && !$("#menu-export").hidden) { e.preventDefault(); $("#menu-export").hidden = true; return; }
  if (e.key === "Escape") {
    if (loupe && DEV.mode) { e.preventDefault(); devMode(false); }
    else if (loupe) { e.preventDefault(); closeLoupe(); }
    else if (S.sel.size) { e.preventDefault(); S.sel.clear(); selChanged(); }
    return;            // niente da fare: il Mac emette il normale suono di avviso
  }
  if (loupe && L.video && e.key === " ") {      // nei video la barra spaziatrice avvia/ferma
    e.preventDefault(); const v = $("#loupe-video"); if (!v.hidden) v.paused ? v.play() : v.pause(); return;
  }
  if (loupe && !mod && !L.video) {
    const kz = e.key.toLowerCase();
    if (kz === "z") { e.preventDefault(); return loupeToggle(stage.clientWidth / 2, stage.clientHeight / 2); }
    if (kz === "d") { e.preventDefault(); return devMode(!DEV.mode); }
    if (kz === "v" && altsOf(itemAt(loupeIdx)).length > 1) { e.preventDefault(); return openLoupe(loupeIdx, nextAlt(itemAt(loupeIdx))); }
    if (e.key === "+" || e.key === "=") { e.preventDefault(); return loupeKeyZoom(1.5); }
    if (e.key === "-") { e.preventDefault(); return loupeKeyZoom(1 / 1.5); }
  }
  if (loupe && !mod && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); return loupeStep(e.key === "ArrowRight" ? 1 : -1); }
  const shortcut = mod && (e.shiftKey && e.key.toLowerCase() === "e" ? "exportSel" :
    e.shiftKey && e.key.toLowerCase() === "c" ? "devCopy" : e.shiftKey && e.key.toLowerCase() === "v" ? "devPaste" :
    {a: "selectAll", e: "open", r: "finder", k: "keywords", d: "selectNone", backspace: "deleteFiles", g: "stack",
     z: e.shiftKey ? "redo" : "undo",
     "[": "rotateLeft", "]": "rotateRight", arrowleft: "rotateLeft", arrowright: "rotateRight"}[e.key.toLowerCase()]);
  // nell'app per Mac queste scorciatoie arrivano dalla barra dei menu
  if (shortcut && !NATIVE) { e.preventDefault(); return COMMANDS[shortcut](); }
  if (mod) return;
  // ogni tasto gestito va "consumato" (preventDefault), altrimenti il Mac emette il suono d'avviso
  const lab = {"6": "red", "7": "yellow", "8": "green", "9": "blue"}[e.key];
  if (lab) { e.preventDefault(); const cur = S.sel.size === 1 && S.detail ? S.detail.label : null; return setMeta({label: cur === lab ? null : lab}); }
  const k = e.key.toLowerCase();
  if (k === "p") { e.preventDefault(); return setMeta({flag: 1}); }
  if (k === "x") { e.preventDefault(); return setMeta({flag: -1}); }
  if (k === "u") { e.preventDefault(); return setMeta({flag: 0}); }
  if (k === "c" || k === "b") { e.preventDefault(); return pickCollection(selIds()); }
  if (e.key === "F2" && !NATIVE) { e.preventDefault(); return COMMANDS.renameSel(); }   // nell'app: menu Foto
  if (e.key === "Enter" || e.key === " ") { if (S.cursor >= 0) { e.preventDefault(); loupe ? closeLoupe() : openLoupe(S.cursor); } return; }
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    return S.scope === "missing" ? removeMissing(selIds()) : removeFromCurrentCollection();
  }
  const moves = {ArrowRight: 1, ArrowLeft: -1, ArrowDown: S.cols, ArrowUp: -S.cols};
  if (moves[e.key] && S.total) {
    e.preventDefault();
    const i = Math.max(0, Math.min(S.total - 1, (S.cursor < 0 ? 0 : S.cursor + moves[e.key])));
    if (!itemAt(i)) await loadPage(Math.floor(i / PAGE));
    ensureVisible(i);
    if (e.shiftKey) await clickCell(i, {shiftKey: true}); else { S.anchor = i; await clickCell(i, {}); }
  }
});

// ================================================================ finestre di dialogo
function dialog(title, html, okLabel = "OK", setup) {
  // un modulo nuovo a ogni finestra: gli ascoltatori aggiunti da una finestra (es. l'anteprima di
  // Rinomina) non devono restare attivi nelle successive, che riusano lo stesso <dialog>
  const dlg = $("#dlg"), old = $("#dlg-form"), form = old.cloneNode(false);
  old.replaceWith(form);
  form.innerHTML = `<h2>${esc(title)}</h2>${html}<div class="btns"><button type="button" value="cancel" data-cancel>${okLabel ? "Annulla" : "Chiudi"}</button>${okLabel ? `<button class="primary" value="ok">${esc(okLabel)}</button>` : ""}</div>`;
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (done) return; done = true; resolve(v); };
    form.querySelector("[data-cancel]").onclick = () => { dlg.close(); finish(null); };
    form.onsubmit = e => { e.preventDefault(); dlg.close(); finish(form); };
    dlg.onclose = () => finish(null);
    dlg.showModal();
    if (setup) setup(form);
    form.querySelectorAll("input[type=range]").forEach(rangeFill);
    (form.querySelector("[autofocus]") || form.querySelector("input"))?.focus();
  });
}

async function pickInto(input, kind) {
  if (NATIVE) { const path = await nativePick(kind); if (path) input.value = path; return; }
  const r = await safe(() => api("/api/pick", {kind}));
  if (r && r.path) input.value = r.path;
  else if (r) toast("Scrivi il percorso a mano (la finestra di scelta funziona solo su Mac)");
}

// suffissi delle varianti: valgono per tutti i cataloghi (impostazioni dell'app)
async function variantsDialog() {
  const d = await safe(() => api("/api/variants")); if (!d) return;
  const f = await dialog("Suffissi delle varianti", `
    <p>Una foto con lo stesso nome più uno di questi suffissi è una <b>variante</b>: nella griglia sta
    dietro all'originale, come il RAW dietro al JPG. Esempio con «bn»: <code>IMG_1234bn.jpg</code>,
    <code>IMG_1234 bn.jpg</code> o <code>IMG_1234-bn.jpg</code> accanto a <code>IMG_1234.jpg</code>.</p>
    <label>Suffissi, separati da virgole</label>
    <input type="text" name="suffixes" value="${esc(d.suffixes.join(", "))}" spellcheck="false" autocomplete="off" placeholder="${esc(d.default.join(", "))}">
    <p class="small">Davanti si vede il JPG dell'originale; se manca, la prima variante della lista.
    Lascia vuoto per non raggruppare le varianti. I file non vengono toccati.</p>`, "Salva");
  if (!f) return;
  const r = await safe(() => api("/api/variants", {suffixes: f.suffixes.value.split(",")}));
  if (!r) return;
  toast(r.suffixes.length ? `Suffissi delle varianti: ${r.suffixes.join(", ")}` : "Varianti non raggruppate");
  if (S.pairs) reload(true);
}

async function addFolderDialog() {
  const f = await dialog("Aggiungi cartella di foto", `
    <p>Scegli una cartella sul NAS (es. <code>/Volumes/Foto/2024</code>). Verranno catalogate tutte le foto contenute, comprese le sottocartelle. I file non vengono modificati né spostati.</p>
    <label>Cartella</label><div class="pickrow"><input type="text" name="path" required placeholder="/Volumes/…"><button type="button" data-pick>Scegli…</button></div>`,
    "Aggiungi e scansiona", form => { form.querySelector("[data-pick]").onclick = () => pickInto(form.path, "folder"); });
  if (!f) return;
  await safe(async () => { await api("/api/roots/add", {path: f.path.value}); toast("Scansione avviata"); pollJobs(); loadTree(); });
}

async function importLrDialog() {
  const f = await dialog("Importa catalogo Lightroom", `
    <p>Importa da un catalogo Lightroom Classic (<code>.lrcat</code>): cartelle, foto, <b>raccolte e set di raccolte</b>, parole chiave, etichette colore e bandierine.</p>
    <p><b>Chiudi Lightroom</b> prima di importare. Il catalogo di Lightroom viene solo letto, mai modificato.
    Le raccolte smart non vengono importate.</p>
    <label>File catalogo</label><div class="pickrow"><input type="text" name="path" required placeholder="/Users/…/Lightroom Catalog.lrcat"><button type="button" data-pick>Scegli…</button></div>`,
    "Importa", form => { form.querySelector("[data-pick]").onclick = () => pickInto(form.path, "file"); });
  if (!f) return;
  await safe(async () => { await api("/api/import/lightroom", {path: f.path.value}); toast("Importazione avviata"); pollJobs(); });
}

// Esportazione verso Lightroom: le foto le importa Lightroom stesso (catalogo nuovo,
// «Aggiungi»); Provinia riporta poi nel suo catalogo stelle, etichette, bandierine,
// rotazioni, parole chiave, raccolte e set (vedi export_lrcat in lightroom.py).
async function exportLrDialog() {
  const f = await dialog("Esporta nel catalogo Lightroom", `
    <p>Riporta in un catalogo di Lightroom Classic quello che hai organizzato in Provinia: <b>etichette colore, bandierine,
    rotazioni, parole chiave, raccolte e set di raccolte</b>.</p>
    <ol class="steps">
      <li>In Lightroom crea un catalogo nuovo (<i>File › Nuovo catalogo</i>) e importa le cartelle del NAS con <b>Aggiungi</b> (le foto restano dove sono).</li>
      <li>Aspetta la fine dell'importazione e <b>chiudi Lightroom</b>.</li>
      <li>Scegli qui quel catalogo: Provinia ne fa prima una copia di sicurezza accanto, poi lo aggiorna.</li>
    </ol>
    <p>Cartelle di Provinia da aggiungere in Lightroom (con le sottocartelle):</p>
    <ul class="lr-roots">${(S.tree.roots || []).map(r => `<li><span class="dot ${r.online ? "on" : "off"}"></span><code>${esc(r.path)}</code></li>`).join("") || "<li>nessuna</li>"}</ul>
    <p class="note">Si può ripetere quando vuoi: le foto aggiunte nel frattempo vanno prima importate in Lightroom.
    I file delle foto non vengono toccati.</p>
    <label>File catalogo</label><div class="pickrow"><input type="text" name="path" required placeholder="/Users/…/Lightroom Catalog.lrcat"><button type="button" data-pick>Scegli…</button></div>`,
    "Esporta", form => { form.querySelector("[data-pick]").onclick = () => pickInto(form.path, "file"); });
  if (!f) return;
  await safe(async () => { await api("/api/export/lightroom", {path: f.path.value}); toast("Esportazione verso Lightroom avviata"); pollJobs(); });
}
function lrExportSummary(r) {
  const n = v => v.toLocaleString("it-IT");
  const dirs = r.cartelle_non_trovate.map(([d, c]) => `<li><code>…/${esc(d.split("/").filter(Boolean).slice(-3).join("/"))}</code> · ${n(c)}</li>`).join("");
  dialog("Esportazione verso Lightroom completata", `<table>
    <tr><td>Foto aggiornate</td><td>${n(r.aggiornate)}</td></tr>
    <tr><td>Parole chiave nuove</td><td>${n(r.parole_chiave)}</td></tr>
    <tr><td>Raccolte nuove</td><td>${n(r.raccolte)}</td></tr><tr><td>Set nuovi</td><td>${n(r.set)}</td></tr></table>
    ${r.non_trovate ? `<p><b>${n(r.non_trovate)} foto</b> di Provinia non sono nel catalogo di Lightroom: importa le loro cartelle in Lightroom e ripeti l'esportazione.</p>
      <ul class="dirs">${dirs}</ul>` : ""}
    <p class="note">Copia di sicurezza del catalogo com'era prima: <code>${esc(r.copia.split("/").pop())}</code></p>`, null);
}

async function relocateDialog() {
  const roots = S.tree.roots;
  const f = await dialog("Cambia percorso del NAS", `
    <p>Se il NAS viene montato con un nome diverso (es. da <code>/Volumes/Foto</code> a <code>/Volumes/Foto-1</code>), o le foto vengono spostate su un altro disco, sostituisci qui l'inizio del percorso. Raccolte e parole chiave restano intatte.</p>
    <p>Cartelle attuali:<br>${roots.map(r => `<span class="dot ${r.online ? "on" : "off"}"></span> <code>${esc(r.path)}</code>`).join("<br>") || "nessuna"}</p>
    <label>Sostituisci</label><input type="text" name="from" required value="${esc(roots[0]?.path || "")}">
    <label>Con</label><div class="pickrow"><input type="text" name="to" required><button type="button" data-pick>Scegli…</button></div>`,
    "Sostituisci", form => { form.querySelector("[data-pick]").onclick = () => pickInto(form.to, "folder"); });
  if (!f) return;
  await safe(async () => { const r = await api("/api/roots/relocate", {from: f.from.value, to: f.to.value}); toast(`Percorsi aggiornati: ${r.changed}`); loadTree(); });
}

async function removeRoot(rid) {
  const r = S.tree.roots.find(r => r.id === rid);
  const f = await dialog("Rimuovi cartella dal catalogo", `<p>Rimuovere «${esc(r.name)}» (<code>${esc(r.path)}</code>) dal catalogo?</p>
    <p>Le foto verranno tolte anche dalle raccolte. <b>I file sul NAS non vengono cancellati.</b></p>`, "Rimuovi");
  if (!f) return;
  await safe(async () => { await api(`/api/roots/${rid}/delete`, {}); setScope("all"); await loadTree(); });
}

function helpDialog() {
  // [tasti, descrizione]; i tasti sono separati da « · » quando sono alternative
  const groups = [
    ["Selezionare e spostarsi", [
      ["Clic", "Seleziona una foto"], ["⌘ clic", "Aggiunge o toglie dalla selezione"], ["⇧ clic", "Seleziona un intervallo"],
      ["⌘A", "Seleziona tutte le foto della vista"], ["⌘D · Esc", "Deseleziona"], ["Frecce", "Spostati tra le foto"]]],
    ["Etichette e bandierine", [
      ["6 · 7 · 8 · 9", "Etichetta rossa, gialla, verde, blu"],
      ["P · X · U", "Scelta · Scartata · Togli bandierina"]]],
    ["Raccolte e parole chiave", [
      ["C · B", "Aggiungi a raccolta…"], ["⌫", "Togli dalla raccolta corrente"], ["⌘K", "Aggiungi parole chiave"]]],
    ["Aprire e modificare", [
      ["⌘E", "Apri (con l'app predefinita; altre: tasto destro › Apri con)"], ["⌘R", "Mostra nel Finder"], ["⌘C", "Copia le foto (da incollare nel Finder o in un'altra app)"],
      ["⌘← · ⌘→", "Ruota a sinistra · a destra"], ["F2", "Rinomina"], ["⇧⌘E", "Esporta in JPEG…"],
      ["⌘⌫", "Elimina il file dal disco…"], ["⌥⌘M", "Mappa dei luoghi"], ["⌘Z · ⇧⌘Z", "Annulla · Ripeti"]]],
    ["Vista ingrandita", [
      ["Invio · Spazio", "Apre e chiude la vista ingrandita (anche doppio clic)"], ["Clic · Z", "Adatta allo schermo · 100%"],
      ["Rotellina · + −", "Zoom (trascina per spostarti)"], ["← →", "Foto precedente · successiva"], ["V", "JPG ↔ RAW con lo stesso nome"], ["Doppio clic · Esc", "Torna alla griglia"]]],
  ];
  const keys = k => k.split(" · ").map(x => `<kbd>${esc(x)}</kbd>`).join('<span class="or">o</span>');
  dialog("Scorciatoie da tastiera", `<div class="help">${groups.map(([g, rows]) =>
    `<section><h4>${g}</h4><table>${rows.map(([k, v]) => `<tr><td>${keys(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table></section>`).join("")}</div>
    <p>Il tasto destro apre il menu con tutte le azioni. Trascina le foto su una raccolta per aggiungerle; trascina una raccolta su un set per spostarla.</p>`, null);
}

// ================================================================ menu
$("#btn-library").onclick = e => { e.stopPropagation(); hideMenu(); closeTopMenus("library"); $("#menu-library").hidden = !$("#menu-library").hidden; };
document.addEventListener("click", () => $("#menu-library").hidden = true);
$("#menu-library").addEventListener("click", e => {
  const a = e.target.closest("[data-act]")?.dataset.act;
  if (a === "add-folder") addFolderDialog();
  if (a === "import-lr") importLrDialog();
  if (a === "export-lr") exportLrDialog();
  if (a === "pairs") { e.stopPropagation(); S.pairs = !S.pairs; store.set("pairs", S.pairs); e.target.closest("[data-act]").classList.toggle("on", S.pairs); reload(true); return; }
  if (a === "relocate") relocateDialog();
  if (a === "variants") variantsDialog();
  if (a === "help") helpDialog();
  if (a === "pregen") COMMANDS.pregen();
  if (a === "dups") COMMANDS.findDups();
  if (a === "del-rejected") deleteRejected();
});

// ================================================================ comandi (tastiera, menu dell'app, tasto destro)
const NATIVE = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fc);
if (NATIVE) document.documentElement.classList.add("native");
const selIds = () => withPairs([...S.sel]);     // con i RAW gemelli
const shownIds = () => [...S.sel];              // solo le foto mostrate (aprire, esportare)
const needSel = fn => () => S.sel.size ? fn() : toast("Seleziona prima una o più foto");
// ⌘Z / ⇧⌘Z: annulla o ripete (il motore tiene le ultime 50, vedi annulla.py). Si torna nella
// cartella o raccolta in cui era stata fatta l'operazione, con le foto interessate selezionate.
let undoBusy = false;
async function undoRedo(redo = false) {
  if (undoBusy) return;
  undoBusy = true;
  try {
    await devFlush();                            // le regolazioni in attesa diventano un passo annullabile
    const r = await api(redo ? "/api/redo" : "/api/undo", {});
    if (!r.label) return toast(redo ? "Niente da ripetere" : "Niente da annullare");
    toast(`${redo ? "Ripetuto" : "Annullato"}: ${r.label}`);
    STACKINFO.clear();
    if (r.job) pollJobs();                       // file: si rinominano o spostano di nuovo
    await loadTree();
    const w = r.where || {}, ids = (w.ids || []).filter(Boolean);
    let scope = w.scope || S.scope;
    const [k, v] = scope.split(":");
    if (k === "collection" && !S.tree.collections.find(c => c.id == v)) scope = "all";      // raccolta sparita
    if (k === "folder" && !S.tree.folders.find(f => f.id == v)) scope = "all";
    if (scope !== S.scope || ids.length) {
      S.sel.clear(); ids.forEach(id => S.sel.add(id));
      setScope(scope);                           // keepSelection riseleziona le foto presenti
    } else { await reload(true); showInfo(true); }
    if (DEV.mode && DEV.id) devLoupeLoad(DEV.id, true);   // cursori e sviluppo della vista singola
  } catch (e) { toast(e.message, true); }
  finally { undoBusy = false; }
}
// pila dalle foto selezionate nella raccolta aperta; copertina: il JPG (o quella sotto il cursore)
async function createStack() {
  const c = curCollection();
  if (!c) return toast("Le pile si creano dentro una raccolta");
  const ids = [...S.sel];
  if (ids.length < 2) return toast("Seleziona almeno due foto: il JPG del montaggio e le foto di partenza");
  const items = [];
  for (const pg of S.pages.values()) for (const it of pg) if (S.sel.has(it.id)) items.push(it);
  const cur = itemAt(S.cursor);
  const jpgs = items.filter(it => /^jpe?g$/i.test(it.x || ""));
  const cover = cur && S.sel.has(cur.id) && (jpgs.length !== 1 || jpgs[0].id === cur.id) ? cur.id : (jpgs[0] || items[0] || {id: ids[0]}).id;
  // entrano anche i RAW gemelli e i componenti di pile già esistenti
  const all = await withStacks(withPairs(ids));
  await safe(async () => {
    await api("/api/stacks/create", {collection: c.id, ids: all, cover});
    S.sel.clear(); S.sel.add(cover); await reload(true); selChanged();
    toast(`Pila di ${all.length} foto creata`);
  });
}
async function stackAction(kind, sid, cover) {
  await safe(async () => {
    if (kind === "dissolve") { await api(`/api/stacks/${sid}/dissolve`, {}); toast("Pila sciolta"); }
    if (kind === "cover") { await api(`/api/stacks/${sid}/cover`, {cover}); toast("Copertina cambiata"); }
    STACKINFO.delete(sid);
    if (S.scope === "stack:" + sid) {
      if (kind === "dissolve") return setScope("collection:" + S.stackView.collection);
      return enterStack(sid);
    }
    if (kind === "cover") { S.sel.clear(); S.sel.add(cover); }
    await reload(true); selChanged();
  });
}
// «Mostra le foto della pila»: la pila come una piccola raccolta, con «← Torna a …»
async function enterStack(sid) {
  const d = await safe(() => stackInfo(sid, true)); if (!d) return;
  S.stackView = d; setScope("stack:" + sid);
}
const openWith = how => needSel(() => safe(() => api("/api/open", {ids: shownIds(), how})));
// File modificati in un'altra app (es. ritoccati in Photoshop e salvati): il server ricontrolla
// data e dimensione; quelli cambiati hanno miniature e anteprime nuove. Automatico, tornando a
// Provinia, per le foto aperte con Apri / Apri con; a mano con «Aggiorna anteprima».
async function refreshPhotos(body, quiet) {
  const r = await (quiet ? api("/api/refresh", body).catch(() => null) : safe(() => api("/api/refresh", body)));
  if (!r) return;
  if (!r.changed.length) { if (!quiet) toast(r.checked === 1 ? "La foto non è cambiata" : "Nessuna foto cambiata"); return; }
  for (const [id, v] of Object.entries(r.versions)) VERS.set(+id, v);
  for (const pg of S.pages.values()) for (const it of pg) if (r.versions[it.id]) it.v = r.versions[it.id];
  render();
  if (S.detail && r.versions[S.detail.id]) showInfo(true); else infoPrevRefresh(r.versions);
  if (!$("#loupe").hidden && r.versions[L.id] && !DEV.mode) {
    const it = itemAt(loupeIdx);
    if (it && L.id === it.id) openLoupe(loupeIdx); else if (it && L.alt) openLoupe(loupeIdx, altsOf(it)[L.alt]);
  }
  const n = r.changed.length;
  toast(n === 1 ? "Anteprima aggiornata: il file è cambiato" : `Anteprime aggiornate: ${n.toLocaleString("it-IT")} file cambiati`);
}
let refreshTimer = null;
function refreshOpenedSoon() {
  clearTimeout(refreshTimer);
  // subito e di nuovo dopo qualche secondo (sul NAS la data del file può arrivare in ritardo)
  refreshTimer = setTimeout(() => { refreshPhotos({opened: true}, true); refreshTimer = setTimeout(() => refreshPhotos({opened: true}, true), 4000); }, 300);
}
window.addEventListener("focus", refreshOpenedSoon);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshOpenedSoon(); });

const COMMANDS = {
  addFolder: addFolderDialog, importLr: importLrDialog, exportLr: exportLrDialog, relocate: relocateDialog, help: helpDialog,
  pregen: () => safe(async () => {
    await api("/api/thumbs/pregenerate", Object.fromEntries(new URLSearchParams(params())));
    toast("Generazione anteprime avviata in background"); pollJobs();
  }),
  newColl: () => newCollection(false, selIds()), newSet: () => newCollection(true),
  stack: () => createStack(),
  undo: () => undoRedo(false), redo: () => undoRedo(true),
  devCopy: () => devCopy(), devPaste: () => devPaste(),
  selectAll: () => {
    const a = document.activeElement;
    if (a && a.matches("input, textarea")) return a.select();
    return safe(async () => { const r = await api(`/api/photos?${params({offset: 0, limit: 1000000, ids_only: 1})}`); S.sel = new Set(r.ids); selChanged(); });
  },
  selectNone: () => { S.sel.clear(); selChanged(); },
  find: () => $("#search").focus(),
  open: openWith("default"), openWithOther: openWith("choose"),
  photoshop: openWith("photoshop"), finder: openWith("finder"), openDefault: openWith("default"),
  refreshPreview: needSel(() => refreshPhotos({ids: selIds()}, false)),
  loupe: needSel(() => { if (S.cursor >= 0) openLoupe(S.cursor); }),
  addToColl: needSel(() => pickCollection(selIds())),
  removeFromColl: () => removeFromCurrentCollection(),
  keywords: needSel(() => keywordDialog()),
  switchCatalog: () => showCatalogScreen(null, false),
  convertDng: needSel(() => convertDng(selIds())),
  deleteFiles: needSel(() => deleteFiles(selIds())),
  deleteRejected: () => deleteRejected(),
  map: () => openMap(),
  renameSel: needSel(() => S.sel.size === 1 ? startInlineRename(selIds()[0]) : renameDialog(selIds())),
  renameNum: needSel(() => renameDialog(selIds())),
  moveSel: needSel(() => moveDialog(selIds())),
  rotateLeft: needSel(() => rotate(-90)), rotateRight: needSel(() => rotate(90)),
  exportSel: needSel(() => exportDialog(shownIds(), S.sel.size === 1 ? "la foto selezionata" : `${S.sel.size.toLocaleString("it-IT")} foto selezionate`)),
  findDups: () => openDuplicates(),
  lockCatalog: () => lockCatalog(),
  zoomIn: () => { $("#zoom").value = +$("#zoom").value + 40; $("#zoom").dispatchEvent(new Event("input")); },
  zoomOut: () => { $("#zoom").value = +$("#zoom").value - 40; $("#zoom").dispatchEvent(new Event("input")); },
};

// ponte con l'app per Mac (Provinia.app): i menu nativi chiamano fc.cmd("...")
const pickWaiters = new Map();
let pickSeq = 0;
function nativePick(kind) {
  return new Promise(res => {
    const id = ++pickSeq; pickWaiters.set(id, res);
    window.webkit.messageHandlers.fc.postMessage({cmd: "pick", kind, id});
  });
}
window.fc = {
  devFlush,                                      // dall'app prima di uscire
  cmd(name) {
    if ($("#dlg").open && !["selectAll"].includes(name)) return;
    if (!CAT && !["selectAll", "help"].includes(name)) return;   // c'è già la schermata dei cataloghi
    // mentre si scrive, ⌘← ⌘→ ⌘⌫ agiscono sul testo, non sulle foto
    if (document.activeElement?.matches("input, textarea") && ["rotateLeft", "rotateRight", "deleteFiles"].includes(name)) return;
    COMMANDS[name]?.();
  },
  // ⌘Z dal menu dell'app: true se tocca a Provinia (non si sta scrivendo in un campo di testo)
  undoHere() {
    const a = document.activeElement;
    if ($("#dlg").open || !$("#catscreen").hidden) return false;
    return !(a && a.matches("input, textarea, select"));
  },
  // ⌘C dal menu dell'app: le foto selezionate da copiare, oppure null se si sta copiando del testo
  copyIds() {
    const a = document.activeElement;
    if ($("#dlg").open || !$("#catscreen").hidden || !$("#dupscreen").hidden || !$("#mapscreen").hidden) return null;
    if (a && a.matches("input, textarea, select")) return null;
    if (String(window.getSelection() || "").trim()) return null;
    return S.sel.size ? [...S.sel] : null;
  },
  copied(n, missing) {
    if (!n) return toast("Nessun file da copiare (il NAS è collegato?)", true);
    toast(`${n === 1 ? "Foto copiata" : n.toLocaleString("it-IT") + " foto copiate"}: incolla nel Finder, in Mail, Messaggi…` + (missing ? ` (${missing} mancanti)` : ""));
  },
  dragEnded() { setTimeout(() => { S.nativeDrag = null; }, 400); },
  pickResult(id, path) { pickWaiters.get(id)?.(path); pickWaiters.delete(id); },
};
// sicurezza: se la fine del trascinamento nativo non arrivasse, il clic successivo lo chiude
document.addEventListener("mousedown", () => { S.nativeDrag = null; }, true);
// file trascinati dal Finder: non devono far "navigare" la finestra
for (const ev of ["dragover", "drop"]) document.addEventListener(ev, e => {
  if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault();
});
// foto trascinate su un campo di testo: niente testo incollato
document.addEventListener("drop", e => {
  if (e.dataTransfer && isInternal(e.dataTransfer) && e.target.closest("input, textarea")) e.preventDefault();
}, true);

async function keywordDialog() {
  const n = S.sel.size;
  const f = await dialog(`Parole chiave per ${n === 1 ? "la foto" : n + " foto"}`, `
    <label>Aggiungi (separa con la virgola)</label><input type="text" name="kw" list="kw-list" autocomplete="off" required>`, "Aggiungi");
  if (!f) return;
  const names = f.kw.value.split(",").map(s => s.trim()).filter(Boolean);
  await safe(async () => { await api("/api/keywords", {ids: selIds(), add: names}); await loadTree(); showInfo(true); toast("Parole chiave aggiunte"); });
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = Object.assign(document.createElement("textarea"), {value: text});
    document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
  toast("Percorso copiato");
}
function folderFullPath(fid) {
  const f = S.tree.folders.find(f => f.id === fid); if (!f) return "";
  const r = S.tree.roots.find(r => r.id === f.root);
  return r.path + (f.rel ? "/" + f.rel : "");
}

// ---------------------------------------------------------------- menu contestuale
const ctx = Object.assign(document.createElement("div"), {id: "ctx", hidden: true});
document.body.appendChild(ctx);

function buildMenu(items) {
  const m = document.createElement("div"); m.className = "cm";
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { if (m.lastChild && m.lastChild.className !== "cm-sep") m.appendChild(Object.assign(document.createElement("div"), {className: "cm-sep"})); continue; }
    const row = document.createElement("div");
    row.className = "cmi" + (it.disabled ? " dis" : "") + (it.sub ? " has-sub" : "") + (it.danger ? " danger" : "");
    row.innerHTML = `<span class="ck">${it.checked ? "✓" : ""}</span>${it.swatch ? `<span class="dot lbl-${it.swatch}"></span>` : ""}` +
      `<span class="lb">${esc(it.label)}</span><span class="kb">${esc(it.key || "")}${it.sub ? "▸" : ""}</span>`;
    if (it.sub) { if (!it.sub.filter(Boolean).length) continue; row.appendChild(buildMenu(it.sub)); }
    else if (!it.disabled) row.addEventListener("click", e => { e.stopPropagation(); hideMenu(); it.run(); });
    m.appendChild(row);
  }
  while (m.lastChild && m.lastChild.className === "cm-sep") m.lastChild.remove();
  return m;
}
function showMenu(x, y, items) {
  closeTopMenus();
  ctx.innerHTML = ""; ctx.appendChild(buildMenu(items)); ctx.hidden = false;
  const r = ctx.firstChild.getBoundingClientRect();
  const left = Math.min(x, innerWidth - r.width - 6), top = Math.min(y, innerHeight - r.height - 6);
  ctx.style.left = Math.max(4, left) + "px"; ctx.style.top = Math.max(4, top) + "px";
  ctx.classList.toggle("flip", left + r.width + 220 > innerWidth);
}
function hideMenu() { ctx.hidden = true; }
// un solo menu aperto alla volta: un clic altrove chiude il menu Libreria e il pannellino
// dei filtri (anche quando l'altro pulsante ferma la propagazione del clic, come «Catalogo»)
function closeTopMenus(except) {
  if (except !== "library") $("#menu-library").hidden = true;
  if (except !== "filters") closeFilters();
  if (except !== "export") $("#menu-export").hidden = true;
}
document.addEventListener("mousedown", e => {
  if (!e.target.closest("#menu-library, #btn-library")) $("#menu-library").hidden = true;
  if (!e.target.closest("#fpanel, #btn-filters, #mapscreen")) closeFilters();
  if (!e.target.closest("#menu-export, #btn-export")) $("#menu-export").hidden = true;
}, true);
document.addEventListener("mousedown", e => { if (!ctx.contains(e.target)) hideMenu(); }, true);
document.addEventListener("keydown", e => { if (e.key === "Escape" && !ctx.hidden) { e.preventDefault(); e.stopImmediatePropagation(); hideMenu(); } }, true);
window.addEventListener("blur", hideMenu);
scroller.addEventListener("scroll", hideMenu);

document.addEventListener("contextmenu", async e => {
  if (e.target.closest("input, textarea")) return;   // menu di sistema (copia/incolla)
  e.preventDefault();
  hideMenu();
  const items = await menuFor(e.target);
  if (items) showMenu(e.clientX, e.clientY, items);
});

async function menuFor(t) {
  if (t.closest("#dlg, #ctx")) return null;
  const cell = t.closest(".cell");
  if (cell) {
    const i = +cell.dataset.i, it = itemAt(i);
    if (!it) return null;
    if (!S.sel.has(it.id)) await clickCell(i, {});
    return photoMenu();
  }
  const chip = t.closest(".chip[data-goto]");
  if (chip) {
    const [k, v] = chip.dataset.goto.split(":");
    if (k === "collection") return collMenu(+v, true);
    if (k === "keyword") return kwMenu(+v, true);
  }
  if (t.closest("#info")) return S.sel.size ? photoMenu() : null;
  if (t.closest("#loupe")) return photoMenu();
  const li = t.closest("#sidebar li[data-scope]");
  if (li) {
    if (li.dataset.coll) return collMenu(+li.dataset.coll);
    if (li.dataset.folder) return folderMenu(+li.dataset.folder);
    if (li.dataset.scope.startsWith("keyword:")) return kwMenu(+li.dataset.scope.split(":")[1]);
    return [{label: "Apri", run: () => setScope(li.dataset.scope)}];
  }
  if (t.closest("#coll-tree") || t.closest("#sidebar h3")?.textContent.startsWith("Raccolte"))
    return [{label: "Nuova raccolta…", run: () => newCollection(false, [], null)}, {label: "Nuovo set di raccolte…", run: () => newCollection(true, [], null)}];
  if (t.closest("#grid-scroll")) return [
    {label: "Seleziona tutte", key: "⌘A", run: COMMANDS.selectAll},
    {label: "Deseleziona", key: "⌘D", run: COMMANDS.selectNone, disabled: !S.sel.size},
    "-", {label: "Esporta tutte le foto della vista in JPEG…", run: () => exportScope(null, "tutte le foto della vista")},
    {label: "Genera anteprime di questa vista", run: COMMANDS.pregen},
    S.scope === "toconvert" && S.total && {label: "Converti tutti…", run: convertAll},
    S.scope === "missing" && S.total && {label: "Rimuovi tutte dal catalogo…", danger: true, run: () => removeMissing(null)},
    S.scope === "torename" && S.total && {label: "Rinomina tutte…", run: renameAll},
    S.scope === "rejected" && S.total && {label: "Elimina dal disco tutte le scartate…", danger: true, run: deleteRejected},
    {label: "Miniature", sub: [{label: "Più grandi", key: "⌘+", run: COMMANDS.zoomIn}, {label: "Più piccole", key: "⌘−", run: COMMANDS.zoomOut}]},
  ];
  return null;
}

async function photoMenu() {
  const n = S.sel.size, one = n === 1;
  let d = null;
  if (one) d = (S.detail && S.sel.has(S.detail.id)) ? S.detail : await api(`/api/photo/${selIds()[0]}`).catch(() => null);
  // «Apri con»: le app che macOS conosce per questo tipo di file (dalla prima foto)
  const apps = n ? ((await api(`/api/openwith?id=${shownIds()[0] || selIds()[0]}`).catch(() => null)) || {}).apps || [] : [];
  const openApp = path => safe(() => api("/api/open", {ids: shownIds(), how: "app", app: path}));
  const [k, v] = S.scope.split(":");
  const cur = k === "collection" && S.tree.collections.find(c => c.id == v && !c.set);
  const recent = store.get("recentColl", []).map(id => S.tree.collections.find(c => c.id === id)).filter(c => c && !c.set);
  const what = one ? "la foto" : `${n.toLocaleString("it-IT")} foto`;
  return [
    {label: one ? "Apri" : `Apri ${Math.min(n, 50)} foto`, key: "⌘E", run: COMMANDS.open},
    {label: "Apri con", sub: [...apps.map(a => ({label: a.name + (a.default ? " (predefinita)" : ""), run: () => openApp(a.path)})),
      "-", {label: "Altra app…", run: COMMANDS.openWithOther}]},
    {label: "Mostra nel Finder", key: "⌘R", run: COMMANDS.finder},
    {label: one ? "Aggiorna anteprima" : `Aggiorna anteprime (${n.toLocaleString("it-IT")} foto)`, run: COMMANDS.refreshPreview},
    one && $("#loupe").hidden && {label: "Vista ingrandita", key: "Spazio", run: COMMANDS.loupe},
    "-",
    {label: `Aggiungi ${what} a una raccolta…`, key: "C", run: COMMANDS.addToColl},
    recent.length && {label: "Aggiungi a raccolta recente", sub: recent.map(c => ({label: c.name, run: () => addToCollection(c.id, selIds())}))},
    {label: `Nuova raccolta con ${one ? "questa foto" : "queste foto"}…`, run: () => newCollection(false, selIds())},
    cur && {label: `Togli da «${cur.name}»`, key: "⌫", run: COMMANDS.removeFromColl},
    cur && n > 1 && {label: "Crea pila", key: "⌘G", run: createStack},
    cur && one && STACK.get([...S.sel][0]) && {label: "Mostra le foto della pila", run: () => enterStack(STACK.get([...S.sel][0]).id)},
    cur && one && STACK.get([...S.sel][0]) && {label: "Sciogli pila", run: () => stackAction("dissolve", STACK.get([...S.sel][0]).id)},
    k === "stack" && one && S.stackView && S.stackView.cover !== [...S.sel][0] && {label: "Usa come copertina della pila", run: () => stackAction("cover", S.stackView.id, [...S.sel][0])},
    k === "stack" && S.stackView && {label: "Sciogli pila", run: () => stackAction("dissolve", S.stackView.id)},
    d && d.collections.length && {label: `Raccolte di questa foto (${d.collections.length})`, sub: d.collections.map(c => ({label: c.name, run: () => setScope("collection:" + c.id)}))},
    "-",
    {label: "Etichetta colore", sub: [...Object.entries(LABELS).map(([lk, name], i) => ({label: name, swatch: lk, key: i < 4 ? String(6 + i) : "", checked: d && d.label === lk, run: () => setMeta({label: lk})})),
      "-", {label: "Nessuna etichetta", checked: d && !d.label, run: () => setMeta({label: null})}]},
    {label: "Bandierina", sub: [{label: "Scelta", key: "P", checked: d && d.flag === 1, run: () => setMeta({flag: 1})},
      {label: "Scartata", key: "X", checked: d && d.flag === -1, run: () => setMeta({flag: -1})},
      {label: "Nessuna", key: "U", checked: d && !d.flag, run: () => setMeta({flag: 0})}]},
    {label: "Aggiungi parole chiave…", key: "⌘K", run: COMMANDS.keywords},
    d && d.keywords.length && {label: "Togli parola chiave", sub: d.keywords.map(kw => ({label: kw.name, run: () => safe(async () => { await api("/api/keywords", {ids: selIds(), remove: [kw.id]}); await loadTree(); showInfo(true); })}))},
    devInSelection() && {label: "Sviluppo", sub: [
      one && {label: "Copia impostazioni", key: "⇧⌘C", run: COMMANDS.devCopy},
      {label: DEVCLIP ? "Incolla impostazioni" : "Incolla impostazioni (prima copiale)", key: "⇧⌘V", disabled: !DEVCLIP, run: COMMANDS.devPaste},
      "-", {label: one ? "Auto" : `Auto (${n.toLocaleString("it-IT")} foto)`, run: () => devAuto(selIds())},
      {label: one ? "Bilanciamento automatico" : `Bilanciamento automatico (${n.toLocaleString("it-IT")} foto)`, run: () => devAuto(selIds(), true)},
      {label: "Reimposta", run: () => devReset(selIds())}].filter(Boolean)},
    "-",
    one && {label: "Rinomina", key: "F2", run: COMMANDS.renameSel},
    {label: one ? "Rinomina con nome e numero…" : `Rinomina ${n.toLocaleString("it-IT")} file…`, key: one ? "" : "F2", run: COMMANDS.renameNum},
    {label: "Sposta in…", run: COMMANDS.moveSel},
    {label: "Ruota", sub: [{label: "A sinistra", key: "⌘←", run: COMMANDS.rotateLeft}, {label: "A destra", key: "⌘→", run: COMMANDS.rotateRight}]},
    {label: `Esporta ${one ? "la foto" : "le foto"} in JPEG…`, key: "⇧⌘E", run: COMMANDS.exportSel},
    rawInSelection() && {label: "Converti (RAW → DNG, immagini → JPEG)…", run: COMMANDS.convertDng},
    "-",
    d && {label: "Vai alla cartella", run: () => setScope("folder:" + d.folder_id)},
    d && {label: "Copia percorso del file", run: () => copyText(d.path)},
    // in fondo e staccate dal resto: sono le uniche che cancellano
    "-",
    {label: `Elimina ${one ? "il file" : n.toLocaleString("it-IT") + " file"} dal disco…`, key: "⌘⌫", danger: true, run: COMMANDS.deleteFiles},
    missingInSelection() && {label: "Rimuovi dal catalogo (file mancanti)…", danger: true, run: () => removeMissing(selIds())},
  ];
}

function collMenu(cid, fromChip = false) {
  const c = S.tree.collections.find(c => c.id === cid); if (!c) return null;
  const n = S.sel.size;
  return [
    {label: c.set ? "Mostra tutte le foto del set" : "Apri raccolta", run: () => setScope("collection:" + cid)},
    !c.set && n && !fromChip && {label: `Aggiungi le ${n.toLocaleString("it-IT")} foto selezionate`, run: () => addToCollection(cid, selIds())},
    !c.set && n && fromChip && {label: n === 1 ? "Togli la foto da questa raccolta" : "Togli le foto da questa raccolta",
      run: () => safe(async () => { await api(`/api/collections/${cid}/remove`, {ids: selIds()}); await loadTree(); if (S.scope === "collection:" + cid) reload(true); showInfo(true); })},
    "-",
    c.set && {label: "Nuova raccolta in questo set…", run: () => newCollection(false, [], cid)},
    c.set && {label: "Nuovo set in questo set…", run: () => newCollection(true, [], cid)},
    {label: "Rinomina o sposta…", run: () => editCollection(cid)},
    {label: c.set ? "Esporta il set in JPEG…" : "Esporta la raccolta in JPEG…", run: () => exportScope("collection:" + cid, `«${c.name}»`)},
    {label: c.set ? "Salva il set con le sottocartelle…" : "Salva raccolta…", run: () => saveCollection(cid)},
    "-",
    {label: c.set ? "Elimina set…" : "Elimina raccolta…", danger: true, run: () => deleteCollection(cid)},
  ];
}

function folderMenu(fid) {
  const f = S.tree.folders.find(f => f.id === fid); if (!f) return null;
  const root = S.tree.roots.find(r => r.id === f.root);
  const isRoot = f.parent == null;
  return [
    {label: "Mostra le foto", run: () => setScope("folder:" + fid)},
    {label: "Apri nel Finder", run: () => safe(() => api("/api/open", {folder: fid}))},
    {label: "Copia percorso", run: () => copyText(folderFullPath(fid))},
    "-",
    {label: "Nuova cartella…", run: () => folderCreate(fid)},
    !isRoot && {label: "Rinomina cartella…", run: () => folderRename(fid)},
    !isRoot && {label: "Elimina cartella vuota…", danger: true, run: () => folderDelete(fid)},
    "-",
    {label: `Sincronizza «${isRoot ? root.name : f.name}»`, run: () => safe(async () => { await api(`/api/folders/${fid}/rescan`, {}); pollJobs(); })},
    {label: "Esporta la cartella in JPEG…", run: () => exportScope("folder:" + fid, `la cartella «${isRoot ? root.name : f.name}» (con le sottocartelle)`)},
    {label: "Genera anteprime di questa cartella", run: () => safe(async () => { await api("/api/thumbs/pregenerate", {scope: "folder:" + fid, deep: "1"}); toast("Generazione anteprime avviata"); pollJobs(); })},
    isRoot && "-",
    isRoot && {label: "Cambia percorso del NAS…", run: COMMANDS.relocate},
    isRoot && {label: "Rimuovi dal catalogo…", danger: true, run: () => removeRoot(root.id)},
  ];
}

function kwMenu(kid, fromChip = false) {
  const k = S.tree.keywords.find(k => k.id === kid); if (!k) return null;
  const n = S.sel.size;
  return [
    {label: "Mostra le foto", run: () => setScope("keyword:" + kid)},
    n && !fromChip && {label: `Aggiungi alle ${n.toLocaleString("it-IT")} foto selezionate`, run: () => safe(async () => { await api("/api/keywords", {ids: selIds(), add: [k.name]}); await loadTree(); showInfo(true); toast("Parola chiave aggiunta"); })},
    n && {label: "Togli dalle foto selezionate", run: () => safe(async () => { await api("/api/keywords", {ids: selIds(), remove: [kid]}); await loadTree(); showInfo(true); })},
    "-",
    {label: "Rinomina…", run: async () => {
      const f = await dialog("Rinomina parola chiave", `<label>Nome</label><input type="text" name="name" value="${esc(k.name)}" required>`, "Rinomina");
      if (f) safe(async () => { await api("/api/keywords/rename", {id: kid, name: f.name.value}); await loadTree(); showInfo(true); });
    }},
    {label: "Elimina parola chiave…", danger: true, run: async () => {
      const f = await dialog("Elimina parola chiave", `<p>Eliminare «${esc(k.name)}»? Verrà tolta da ${k.count.toLocaleString("it-IT")} foto. Le foto non vengono toccate.</p>`, "Elimina");
      if (f) safe(async () => { await api("/api/keywords/delete", {id: kid}); if (S.scope === "keyword:" + kid) setScope("all"); await loadTree(); showInfo(true); });
    }},
  ];
}

// ================================================================ cataloghi
function updateCatalogButton() {
  const b = $("#btn-catalog");
  b.innerHTML = `${CAT.protected ? "🔒 " : ""}${esc(CAT.name)}${ICON.chevd}`;
  b.title = CAT.path;
}

$("#btn-catalog").onclick = async e => {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  const cs = await api("/api/catalogs");
  const others = cs.catalogs.filter(c => !c.open);
  showMenu(r.left, r.bottom + 4, [
    {label: CAT.name, checked: true, key: "aperto", run: () => {}},
    ...others.map(c => ({label: (c.protected ? "🔒 " : "") + c.name, run: () => openCatalogFlow(c)})),
    "-",
    {label: "Gestisci cataloghi…", key: NATIVE ? "⌥⌘O" : "", run: () => showCatalogScreen(cs, false)},
    {label: "Nuovo catalogo…", run: () => newCatalogDialog()},
    "-",
    {label: "Apri questo catalogo all'avvio", checked: cs.default === CAT.path,
      run: () => safe(async () => { await api("/api/catalogs/default", {path: cs.default === CAT.path ? null : CAT.path}); toast(cs.default === CAT.path ? "All'avvio si aprirà l'ultimo catalogo usato" : `All'avvio si aprirà «${CAT.name}»`); })},
    CAT.protected ? {label: "Blocca catalogo", key: NATIVE ? "⌘L" : "", run: lockCatalog} : {label: "Proteggi con password…", run: protectDialog},
    CAT.protected && {label: "Cambia password…", run: passwordDialog},
  ]);
};

async function openCatalogFlow(c) {
  let password = null;
  if (c.protected) {
    const f = await dialog(`🔒 ${c.name}`, `<p>Questo catalogo è protetto.</p>
      <label>Password</label><input type="password" name="pw" required autofocus>`, "Sblocca");
    if (!f) return;
    password = f.pw.value;
  }
  await safe(async () => { await api("/api/catalogs/open", {path: c.path, password}); location.reload(); });
}

async function lockCatalog() {
  if (!CAT || !CAT.protected) return;
  await safe(async () => { await api("/api/catalogs/lock", {}); CAT = null; location.reload(); });
}

async function newCatalogDialog() {
  const f = await dialog("Nuovo catalogo", `
    <p>Il catalogo verrà salvato in <code>Documenti/Provinia</code>.</p>
    <label>Nome</label><input type="text" name="name" required autofocus placeholder="es. Personale">
    <label class="check"><input type="checkbox" name="prot"> Proteggi con password (catalogo cifrato)</label>
    <div class="pw" hidden>
      <label>Password</label><input type="password" name="pw" autocomplete="new-password">
      <label>Ripeti la password</label><input type="password" name="pw2" autocomplete="new-password">
      <p class="warn">Se dimentichi la password il catalogo non è recuperabile: annotala in un posto sicuro.</p>
    </div>
    <label class="check"><input type="checkbox" name="def"> Apri questo catalogo all'avvio</label>`, "Crea e apri", form => {
      form.prot.onchange = () => { form.querySelector(".pw").hidden = !form.prot.checked; form.pw.required = form.pw2.required = form.prot.checked; };
    });
  if (!f) return;
  await safe(async () => {
    await api("/api/catalogs/create", {name: f.name.value, password: f.prot.checked ? f.pw.value : null,
      password2: f.prot.checked ? f.pw2.value : null, default: f.def.checked});
    location.reload();
  });
}

async function protectDialog() {
  const f = await dialog(`Proteggi «${CAT.name}» con password`, `
    <p>Il catalogo verrà spostato in un'<b>immagine disco cifrata</b> di macOS (AES-256), insieme alle sue miniature.
    Senza password nessuno potrà vederne raccolte, parole chiave e anteprime, nemmeno aprendo i file con altri programmi.</p>
    <p>La copia non cifrata viene cancellata dopo aver verificato che il trasferimento è riuscito. Con un catalogo grande può richiedere qualche minuto.</p>
    <label>Password</label><input type="password" name="pw" required autofocus autocomplete="new-password">
    <label>Ripeti la password</label><input type="password" name="pw2" required autocomplete="new-password">
    <p class="warn">Se dimentichi la password il catalogo non è recuperabile.</p>
    <p>Nota: le foto sul NAS restano accessibili come prima. La password protegge il catalogo, non i file sul NAS.</p>`, "Proteggi");
  if (!f) return;
  toast("Protezione in corso… non chiudere l'app");
  await safe(async () => { await api("/api/catalogs/protect", {password: f.pw.value, password2: f.pw2.value}); location.reload(); });
}

async function passwordDialog() {
  const f = await dialog(`Cambia password di «${CAT.name}»`, `
    <label>Password attuale</label><input type="password" name="old" required autofocus>
    <label>Nuova password</label><input type="password" name="new" required autocomplete="new-password">
    <label>Ripeti la nuova password</label><input type="password" name="new2" required autocomplete="new-password">`, "Cambia");
  if (!f) return;
  await safe(async () => { await api("/api/catalogs/password", {old: f.old.value, new: f.new.value, new2: f.new2.value}); toast("Password cambiata"); });
}

// Schermata di scelta: all'avvio (catalogo protetto da sbloccare) o da "Gestisci cataloghi"
async function showCatalogScreen(cs, startup) {
  cs = cs || await api("/api/catalogs").catch(() => null);
  if (!cs) { document.body.innerHTML = `<div class="empty">Il motore non risponde.</div>`; return; }
  const el = $("#catscreen");
  let sel = cs.catalogs.find(c => c.path === (startup ? cs.startup : (cs.current?.path || cs.startup))) || cs.catalogs[0];
  const draw = (err = "") => {
    el.innerHTML = `<div class="cs-box">
      <h1>${startup ? "Provinia" : "Cataloghi"}</h1>
      <p class="small cs-base" title="${esc(cs.base)}">Cartella: ${esc(cs.base)}</p>
      <div class="cs-list">${cs.catalogs.map(c => `<div class="cs-item${c === sel ? " on" : ""}" data-path="${esc(c.path)}">
        <span class="cs-ic">${c.protected ? "🔒" : ICON.all}</span><span class="cs-name">${esc(c.name)}</span>
        ${c.default ? '<span class="cs-badge">all\'avvio</span>' : ""}${c.open ? '<span class="cs-badge open">aperto</span>' : ""}</div>`).join("")
        || '<p class="small">Nessun catalogo.</p>'}</div>
      ${sel && sel.protected && !sel.open ? `<label>Password di «${esc(sel.name)}»</label><input type="password" id="cs-pw" autofocus>` : ""}
      ${err ? `<p class="cs-err">${esc(err)}</p>` : ""}
      <label class="check"><input type="checkbox" id="cs-def" ${sel && sel.default ? "checked" : ""}> Apri questo catalogo all'avvio</label>
      <div class="btns">
        <button type="button" id="cs-new">Nuovo catalogo…</button>
        <span style="flex:1"></span>
        ${startup ? "" : '<button type="button" id="cs-cancel">Annulla</button>'}
        <button type="button" class="primary" id="cs-open" ${sel ? "" : "disabled"}>${sel && sel.protected && !sel.open ? "Sblocca e apri" : "Apri"}</button>
      </div></div>`;
    el.hidden = false;
    $("#cs-pw")?.focus();
  };
  el.onclick = e => {
    const it = e.target.closest(".cs-item");
    if (it) { sel = cs.catalogs.find(c => c.path === it.dataset.path); draw(); return; }
    if (e.target.id === "cs-cancel") { el.hidden = true; return; }
    if (e.target.id === "cs-new") { el.hidden = true; newCatalogDialog().then(() => { if (!CAT) el.hidden = false; }); return; }
    if (e.target.id === "cs-open") go();
  };
  el.ondblclick = e => { const it = e.target.closest(".cs-item"); if (it && !(sel.protected && !sel.open)) go(); };
  el.onkeydown = e => { if (e.key === "Enter") go(); if (e.key === "Escape" && !startup) { e.preventDefault(); el.hidden = true; } };
  async function go() {
    if (!sel) return;
    const wantDef = $("#cs-def").checked;
    try {
      if (wantDef !== sel.default) await api("/api/catalogs/default", {path: wantDef ? sel.path : null});
      if (sel.open) { el.hidden = true; return; }
      await api("/api/catalogs/open", {path: sel.path, password: $("#cs-pw")?.value || null});
      location.reload();
    } catch (err) { draw(err.message); }
  }
  draw();
}

// ================================================================ conversione in DNG
const convertible = x => RAW_PROP.has((x || "").toLowerCase()) || TO_JPEG.has((x || "").toLowerCase());
function rawInSelection() {
  if (S.detail && S.sel.size === 1 && S.sel.has(S.detail.id)) return convertible(S.detail.ext);
  for (const pg of S.pages.values()) for (const it of pg) if (S.sel.has(it.id) && convertible(it.x)) return true;
  return false;
}
async function convertAll() {
  const r = await safe(() => api(`/api/photos?${params({offset: 0, limit: 1000000, ids_only: 1})}`));
  if (r) convertDng(r.ids);
}
async function convertDng(ids) {
  const known = new Map();
  for (const pg of S.pages.values()) for (const it of pg) known.set(it.id, (it.x || "").toLowerCase());
  if (S.detail) known.set(S.detail.id, (S.detail.ext || "").toLowerCase());
  const allKnown = ids.every(id => known.has(id));
  const raws = allKnown ? ids.filter(id => RAW_PROP.has(known.get(id))).length : null;
  const imgs = allKnown ? ids.filter(id => TO_JPEG.has(known.get(id))) : null;
  const pngs = imgs && imgs.length;
  const tiffs = allKnown ? imgs.some(id => /^tiff?$/.test(known.get(id))) : true;
  const fmts = imgs ? [...new Set(imgs.map(id => known.get(id).replace("tiff", "tif").toUpperCase()))].join(", ") : "";
  if (allKnown && !raws && !pngs) return toast("Nella selezione non ci sono file da convertire");
  if (raws !== 0) {
    const st = await safe(() => api("/api/dng"));
    if (!st) return;
    if (!st.available && !pngs) return dialog("Adobe DNG Converter non trovato", `
      <p>Per convertire i RAW in DNG serve <b>Adobe DNG Converter</b>, gratuito, installato nella cartella Applicazioni.</p>
      <p>Lo trovi sul sito Adobe cercando «Adobe DNG Converter».</p>`, null);
  }
  const n = v => v.toLocaleString("it-IT");
  const lines = allKnown
    ? [raws && `<li><b>${n(raws)}</b> RAW → <b>DNG</b> (impostazioni predefinite di Lightroom)</li>`,
       pngs && `<li><b>${n(pngs)}</b> ${fmts} → <b>JPEG</b> (qualità 92%, parti trasparenti su fondo bianco)</li>`].filter(Boolean).join("")
    : `<li>RAW → <b>DNG</b> (impostazioni predefinite di Lightroom)</li><li>PNG, TIFF, BMP, WebP… → <b>JPEG</b> (qualità 92%, parti trasparenti su fondo bianco)</li>`;
  const f = await dialog("Converti", `
    <p>Verranno convertiti:</p><ul>${lines}</ul>
    ${tiffs ? `<p>I TIFF a 16 bit diventano JPEG a 8 bit; quelli con i livelli di Photoshop vengono saltati.</p>` : ""}
    <p>Ogni nuovo file viene salvato nella stessa cartella e <b>prende il posto dell'originale nel catalogo</b>,
    mantenendo raccolte, parole chiave ed etichette.</p>
    <p class="warn">Dopo una conversione riuscita e verificata, l'originale (e il suo eventuale .xmp)
    viene <b>cancellato</b>: sul NAS finisce nel cestino di rete, se attivo.</p>
    <p>Puoi interrompere in qualsiasi momento dalla barra in basso.</p>`, "Converti");
  if (!f) return;
  await safe(async () => { await api("/api/convert", {ids}); toast("Conversione avviata"); pollJobs(); });
}
function dngSummary(r) {
  const list = (title, rows) => rows.length ? `<h4>${title} (${rows.length})</h4><div class="list">${rows.slice(0, 200).map(([n, why]) =>
    `<div><b>${esc(n)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>` : "";
  if (!r.saltate.length && !r.errori.length && !r.avvisi.length && !r.interrotta)
    return toast(`File convertiti: ${r.convertite.toLocaleString("it-IT")}`);
  dialog(r.interrotta ? "Conversione interrotta" : "Conversione completata", `
    <p>Convertiti: <b>${r.convertite.toLocaleString("it-IT")}</b> su ${r.da_convertire.toLocaleString("it-IT")}.</p>
    ${list("Con avvisi", r.avvisi)}${list("Saltati", r.saltate)}${list("Non riusciti (originale intatto)", r.errori)}`, "OK");
}
$("#btn-convert-all").onclick = convertAll;
$("#jobs").addEventListener("click", e => {
  const b = e.target.closest("[data-cancel-job]");
  if (b) safe(async () => { await api(`/api/jobs/${b.dataset.cancelJob}/cancel`, {}); pollJobs(); });
});

// ================================================================ foto mancanti
function missingInSelection() {
  if (S.detail && S.sel.size === 1 && S.sel.has(S.detail.id)) return !!S.detail.missing;
  for (const pg of S.pages.values()) for (const it of pg) if (S.sel.has(it.id) && it.m) return true;
  return false;
}
// ids = null: tutte le foto mancanti del catalogo
async function removeMissing(ids) {
  if (ids && !ids.length) return;
  const how = ids ? "le foto selezionate il cui file non esiste più" : `tutte le ${S.tree.stats.missing.toLocaleString("it-IT")} foto il cui file non esiste più`;
  const f = await dialog("Rimuovi dal catalogo", `
    <p>Verranno tolte dal catalogo ${how}, insieme alle loro raccolte e parole chiave.
    Le foto selezionate che esistono ancora non vengono toccate.</p>
    <p>Nessun file viene cancellato.</p>
    <p class="warn">Se le hai solo spostate o rinominate, o se il NAS non è collegato, non rimuoverle:
    ricollega il NAS e usa Sincronizza (l'icona con le due frecce accanto alla cartella).</p>`, "Rimuovi");
  if (!f) return;
  await safe(async () => {
    const r = await api("/api/photos/remove-missing", ids ? {ids} : {});
    toast(`Rimosse dal catalogo: ${r.removed.toLocaleString("it-IT")}`);
    S.sel.clear(); await loadTree();
    if (S.scope === "missing" && !S.tree.stats.missing) setScope("all"); else reload();
  });
}
$("#btn-remove-missing").onclick = () => removeMissing(null);

// ================================================================ elimina dal disco
const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(1).replace(".", ",") + " GB" : b >= 1e6 ? Math.round(b / 1e6) + " MB" : Math.round(b / 1e3) + " KB";
// tutte le foto con la bandierina «scartata», in qualunque cartella (i filtri in alto non contano)
async function deleteRejected() {
  const r = await safe(() => api(`/api/photos?${new URLSearchParams({scope: "rejected", offset: 0, limit: 1000000, ids_only: 1})}`));
  if (!r) return;
  if (!r.ids.length) return toast("Non ci sono foto scartate");
  deleteFiles(r.ids, `tutte le foto scartate del catalogo (${r.ids.length.toLocaleString("it-IT")} file, in qualunque cartella)`);
}
$("#btn-delete-rejected").onclick = deleteRejected;

async function deleteFiles(ids, what = null) {
  if (!ids.length) return;
  const n = ids.length.toLocaleString("it-IT");
  const f = await dialog(`Elimina ${n} file dal disco`, `
    <p>Stai per <b>cancellare dal disco ${what ? esc(what) : ids.length === 1 ? "il file selezionato" : `${n} file`}</b> (e gli eventuali .xmp),
    che verranno tolti anche dal catalogo, con le loro raccolte e parole chiave.</p>
    <p class="warn">Sul NAS i file finiscono nel cestino di rete, se è attivo. Non passano dal Cestino del Mac.</p>
    <label class="check"><input type="checkbox" name="ok" required> Ho capito, elimina i file</label>`, `Elimina ${n} file`);
  if (!f) return;
  await safe(async () => { await api("/api/photos/delete", {ids}); closeLoupe(); S.sel.clear(); selChanged(); toast("Eliminazione avviata"); pollJobs(); });
}
function deleteSummary(r) {
  const msg = `Eliminati ${r.eliminati.toLocaleString("it-IT")} file (${fmtBytes(r.byte)})`;
  if (!r.errori.length && !r.interrotta) return toast(msg);
  dialog(r.interrotta ? "Eliminazione interrotta" : "Eliminazione completata", `<p>${msg}.</p>
    ${r.errori.length ? `<h4>Non eliminati (${r.errori.length})</h4><div class="list">${r.errori.slice(0, 200).map(([nm, why]) =>
      `<div><b>${esc(nm)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>` : ""}`, "OK");
}

// ================================================================ duplicati
// Revisione a gruppi: una copia per gruppo è proposta "da tenere". Regola della proposta:
// mai un file vuoto o nascosto › cartella preferita › più informazioni di catalogo ›
// cartella creata più di recente (la destinazione di uno spostamento) .
const DUP = {data: null, pref: "", choice: new Map(), skip: new Set(), emptiesOn: true, orphansOn: false, tab: "dup", shown: 60};
async function openDuplicates() {
  const d = await safe(() => api("/api/duplicates"));
  if (!d) return;
  if (!d.groups) {
    const f = await dialog("Trova duplicati", `
      <p>Cerco i file con lo stesso nome <b>oppure con la stessa dimensione</b> (anche con nomi diversi) e ne
      confronto il <b>contenuto</b>: sono duplicati solo i file identici byte per byte.</p>
      <p>Trovo anche i <b>file vuoti</b> (0 byte) che hanno una copia integra altrove, tipici di uno spostamento interrotto.</p>
      <p>La ricerca legge i file sul NAS: con molte foto può richiedere qualche minuto. Al termine si apre la revisione: nulla viene eliminato senza la tua conferma.</p>`, "Cerca");
    if (!f) return;
    return safe(async () => { await api("/api/duplicates/find", {}); toast("Ricerca duplicati avviata"); pollJobs(); });
  }
  DUP.data = d; DUP.pref = store.get("dupPref", ""); DUP.choice.clear(); DUP.skip.clear(); DUP.shown = 60;
  DUP.tab = d.groups.length ? "dup" : "empty";
  renderDup();
  $("#dupscreen").hidden = false;
}
function inPref(m) { const p = DUP.pref.replace(/\/+$/, ""); return !!p && (m.path === p || m.path.startsWith(p + "/")); }
function suggestKeep(ms) {
  const ok = m => m.size > 0 && !m.hidden;
  const score = m => m.nc + m.nk + (m.rating ? 1 : 0) + (m.label ? 1 : 0) + (m.flag ? 1 : 0);
  return [...ms].sort((a, b) => (ok(b) - ok(a)) || (inPref(b) - inPref(a)) || (score(b) - score(a))
    || (b.fbirth - a.fbirth) || (b.id - a.id))[0].id;
}
const keepOf = g => DUP.choice.get(g.gid) ?? suggestKeep(g.members);
function dupPlan() {
  const d = DUP.data, plan = [];
  let files = 0, bytes = 0;
  for (const g of d.groups) {
    if (DUP.skip.has(g.gid)) continue;
    const keep = keepOf(g), remove = g.members.filter(m => m.id !== keep);
    plan.push({keep, remove: remove.map(m => m.id)}); files += remove.length; bytes += remove.length * g.size;
  }
  if (DUP.emptiesOn) for (const e of d.empties) { plan.push({keep: e.good.id, remove: [e.empty.id]}); files++; }
  if (DUP.orphansOn && d.orphans.length) { plan.push({keep: null, remove: d.orphans.map(m => m.id)}); files += d.orphans.length; }
  return {plan, files, bytes};
}
function memberHTML(m, keep, showName = false) {
  const info = [m.nc && `${m.nc} raccolte`, m.nk && `${m.nk} parole chiave`].filter(Boolean).join(" · ");
  return `<div class="dup-m ${keep ? "keep" : "del"}" data-pick="${m.id}" title="${esc(m.path)}">
    <div class="dup-th"><img loading="lazy" src="${thumbURL(m.id)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph',textContent:'${m.size ? "" : "vuoto"}'}))"></div>
    <div class="dup-tag">${keep ? "✓ TIENI" : "ELIMINA"}</div>
    ${showName ? `<div class="dup-name">${esc(m.name)}</div>` : ""}<div class="dup-folder">${esc(m.folder)}</div>
    <div class="dup-meta">${fmtSize(m.size)}${m.hidden ? " · <b>nascosto</b>" : ""}${inPref(m) ? " · <b>cartella preferita</b>" : ""}</div>
    <div class="dup-meta">${info || "nessuna informazione di catalogo"}</div></div>`;
}
function renderDup() {
  const d = DUP.data, el = $("#dupscreen");
  const {files, bytes} = dupPlan();
  const tabs = `<div class="dup-tabs">
    <button data-tab="dup" class="${DUP.tab === "dup" ? "on" : ""}">Duplicati identici (${d.groups.length.toLocaleString("it-IT")} gruppi)</button>
    <button data-tab="empty" class="${DUP.tab === "empty" ? "on" : ""}">File vuoti (${(d.empties.length + d.orphans.length).toLocaleString("it-IT")})</button></div>`;
  let body = "";
  if (DUP.tab === "dup") {
    body = d.groups.slice(0, DUP.shown).map(g => {
      const keep = keepOf(g), skip = DUP.skip.has(g.gid);
      return `<div class="dup-g${skip ? " skipped" : ""}" data-g="${g.gid}">
        <div class="dup-head"><b>${esc(g.members[0].name)}</b> · ${g.members.length} copie identiche · ${fmtSize(g.size)}${g.names ? ` · <span class="dup-names">nomi diversi</span>` : ""}
          <label class="check"><input type="checkbox" data-skip="${g.gid}" ${skip ? "checked" : ""}> Salta</label></div>
        <div class="dup-ms">${g.members.map(m => memberHTML(m, !skip && m.id === keep, g.names)).join("")}</div></div>`;
    }).join("") || `<p class="empty">Nessun duplicato identico.</p>`;
    if (d.groups.length > DUP.shown) body += `<button class="dup-more" data-more>Mostra altri ${Math.min(60, d.groups.length - DUP.shown)} gruppi…</button>`;
  } else {
    body = `<label class="check dup-all"><input type="checkbox" data-empties ${DUP.emptiesOn ? "checked" : ""}>
      Elimina i <b>${d.empties.length.toLocaleString("it-IT")}</b> file vuoti che hanno una copia integra (le informazioni passano alla copia integra)</label>
      <div class="list">${d.empties.slice(0, 500).map(e => `<div><b>${esc(e.empty.name)}</b>
        <span class="setname">vuoto in ${esc(e.empty.folder)} → resta ${esc(e.good.folder)}</span></div>`).join("")}</div>`;
    if (d.orphans.length) body += `<label class="check dup-all"><input type="checkbox" data-orphans ${DUP.orphansOn ? "checked" : ""}>
      Elimina anche i <b>${d.orphans.length.toLocaleString("it-IT")}</b> file vuoti <b>senza</b> copia integra (non contengono nulla, ma si perdono le loro informazioni di catalogo)</label>
      <div class="list">${d.orphans.slice(0, 500).map(m => `<div><b>${esc(m.name)}</b> <span class="setname">${esc(m.folder)}</span></div>`).join("")}</div>`;
  }
  el.innerHTML = `<div class="dup-box">
    <div class="dup-top"><h1>Duplicati</h1><span style="flex:1"></span>
      <button data-again>Cerca di nuovo</button><button data-close>Chiudi</button></div>
    <div class="dup-pref"><span>Cartella preferita:</span>
      <input id="dup-pref" value="${esc(DUP.pref)}" placeholder="nessuna: si tiene la copia con più informazioni di catalogo; a parità, quella nella cartella più recente">
      <button data-pickpref>Scegli…</button>${DUP.pref ? "<button data-nopref>✕</button>" : ""}</div>
    <p class="small">Clic su una copia per tenerla. Prima di eliminare, raccolte, parole chiave ed etichette
      delle copie eliminate vengono riunite su quella che resta.</p>
    ${tabs}<div class="dup-list">${body}</div>
    <div class="dup-foot"><span>Verranno eliminati <b>${files.toLocaleString("it-IT")}</b> file${bytes ? ` (${fmtBytes(bytes)})` : ""}.
      I file finiscono nel cestino di rete del NAS, se attivo.</span><span style="flex:1"></span>
      <button class="primary danger" data-apply ${files ? "" : "disabled"}>Elimina ${files.toLocaleString("it-IT")} file…</button></div></div>`;
}
$("#dupscreen").addEventListener("click", async e => {
  const t = e.target;
  const m = t.closest("[data-pick]");
  if (m) { const g = t.closest("[data-g]").dataset.g; DUP.choice.set(g, +m.dataset.pick); DUP.skip.delete(g); return renderDup(); }
  if (t.dataset.tab) { DUP.tab = t.dataset.tab; return renderDup(); }
  if (t.dataset.skip) { t.checked ? DUP.skip.add(t.dataset.skip) : DUP.skip.delete(t.dataset.skip); return renderDup(); }
  if (t.hasAttribute("data-empties")) { DUP.emptiesOn = t.checked; return renderDup(); }
  if (t.hasAttribute("data-orphans")) { DUP.orphansOn = t.checked; return renderDup(); }
  if (t.hasAttribute("data-more")) { DUP.shown += 60; return renderDup(); }
  if (t.hasAttribute("data-close")) { $("#dupscreen").hidden = true; return; }
  if (t.hasAttribute("data-nopref")) { DUP.pref = ""; store.set("dupPref", ""); DUP.choice.clear(); return renderDup(); }
  if (t.hasAttribute("data-pickpref")) {
    const inp = $("#dup-pref"); await pickInto(inp, "folder");
    DUP.pref = inp.value.trim(); store.set("dupPref", DUP.pref); DUP.choice.clear(); return renderDup();
  }
  if (t.hasAttribute("data-again")) { $("#dupscreen").hidden = true; return safe(async () => { await api("/api/duplicates/find", {}); toast("Ricerca duplicati avviata"); pollJobs(); }); }
  if (t.hasAttribute("data-apply")) {
    const {plan, files, bytes} = dupPlan();
    const f = await dialog("Elimina duplicati", `<p>Verranno eliminati <b>${files.toLocaleString("it-IT")}</b> file${bytes ? ` (${fmtBytes(bytes)})` : ""},
      tenendo una copia per gruppo. Le informazioni di catalogo delle copie eliminate passano a quella che resta.</p>
      <p>Prima di ogni eliminazione la copia da tenere viene ricontrollata. Sul NAS i file finiscono nel cestino di rete, se attivo.</p>
      <label class="check"><input type="checkbox" name="ok" required> Ho capito, elimina le copie</label>`, `Elimina ${files.toLocaleString("it-IT")} file`);
    if (!f) return;
    await safe(async () => { await api("/api/duplicates/apply", {plan}); $("#dupscreen").hidden = true; toast("Eliminazione duplicati avviata"); pollJobs(); });
  }
});
$("#dupscreen").addEventListener("change", e => {
  if (e.target.id === "dup-pref") { DUP.pref = e.target.value.trim(); store.set("dupPref", DUP.pref); DUP.choice.clear(); renderDup(); }
});

// ================================================================ rotazione (solo nel catalogo, i file non cambiano)
async function rotate(dir) {
  const ids = selIds(); if (!ids.length) return;
  await safe(async () => {
    const r = await api("/api/rotate", {ids, dir});
    for (const [id, [v, o]] of Object.entries(r.versions)) VERS.set(+id, v);
    for (const pg of S.pages.values()) for (const it of pg) { const x = r.versions[it.id]; if (x) { it.v = x[0]; it.o = x[1]; } }
    render(); showInfo(true);
    if (!$("#loupe").hidden && ids.includes(L.id)) openLoupe(loupeIdx);
  });
}
$("#loupe-rotl").onclick = e => { e.stopPropagation(); rotate(-90); };
$("#loupe-rotr").onclick = e => { e.stopPropagation(); rotate(90); };

// ================================================================ esportazione in JPEG
async function exportScope(scope, what) {
  // cartella o raccolta: tutto il contenuto, senza i filtri in alto; altrimenti la vista con i filtri
  const q = scope ? new URLSearchParams({scope, deep: "1", sort: "name", offset: 0, limit: 1000000, ids_only: 1}).toString()
    : params({offset: 0, limit: 1000000, ids_only: 1});
  const r = await safe(() => api(`/api/photos?${q}`));
  if (r) exportDialog(r.ids, what);
}
async function exportDialog(ids, what) {
  if (!ids.length) return toast("Non ci sono foto da esportare");
  const o = {dest: "", mode: "long", size: 2048, quality: 90, nogps: false, ...store.get("export", {})};
  const w = {on: false, path: "", corner: "br", size: 20, opacity: 70, margin: 3, ...(o.wm || {})};
  const corners = [["tl", "In alto a sinistra"], ["tr", "In alto a destra"], ["bl", "In basso a sinistra"], ["br", "In basso a destra"]];
  const f = await dialog("Esporta in JPEG", `
    <p>Esporta ${esc(what)}${ids.length > 1 ? ` (${ids.length.toLocaleString("it-IT")} file; i video vengono saltati)` : ""}.
    Gli originali non vengono toccati; la rotazione del catalogo viene applicata.</p>
    <label>Cartella di destinazione</label>
    <div class="pickrow"><input type="text" name="dest" required value="${esc(o.dest)}" placeholder="/Users/…/Desktop/Esportate"><button type="button" data-pick>Scegli…</button></div>
    <label>Dimensioni</label>
    <div class="pickrow"><select name="mode">
      <option value="long">Bordo lungo</option><option value="width">Larghezza</option>
      <option value="height">Altezza</option><option value="original">Dimensioni originali</option></select>
      <input type="number" name="size" min="16" max="20000" step="1" value="${o.size}" style="width:110px"> <span class="unit">pixel</span></div>
    <p class="small" id="exp-hint"></p>
    <label>Qualità JPEG: <b id="exp-q">${o.quality}</b></label>
    <input type="range" name="quality" min="40" max="100" value="${o.quality}" style="width:100%">
    <label class="check"><input type="checkbox" name="nogps" ${o.nogps ? "checked" : ""}> Togli la posizione GPS dai file esportati</label>
    <label class="check"><input type="checkbox" name="wmon" ${w.on ? "checked" : ""}> Aggiungi un watermark</label>
    <div class="wm" id="wm-box" ${w.on ? "" : "hidden"}>
      <label>Immagine del watermark <span class="unit">(meglio un PNG con lo sfondo trasparente)</span></label>
      <div class="pickrow"><input type="text" name="wmpath" value="${esc(w.path)}" placeholder="/Users/…/logo.png"><button type="button" data-pickwm>Scegli…</button></div>
      <div class="wm-row">
        <div class="wm-prev"><div class="wm-frame" id="wm-prev">
          <img class="wm-photo" alt="" src="${previewURL(ids[0])}">
          <img class="wm-mark" alt="" hidden>
          ${corners.map(([v, t]) => `<label class="wm-corner wm-${v}" title="${t}"><input type="radio" name="wmcorner" value="${v}" aria-label="${t}" ${w.corner === v ? "checked" : ""}><span></span></label>`).join("")}
        </div></div>
        <div class="wm-ctrls">
          <p class="small">Scegli l'angolo cliccando sull'anteprima.</p>
          <label>Dimensione: <b id="wm-size-v">${w.size}%</b></label>
          <input type="range" name="wmsize" min="3" max="60" value="${w.size}">
          <label>Opacità: <b id="wm-op-v">${w.opacity}%</b></label>
          <input type="range" name="wmopacity" min="10" max="100" value="${w.opacity}">
          <label>Distanza dal bordo: <b id="wm-mg-v">${w.margin}%</b></label>
          <input type="range" name="wmmargin" min="0" max="15" value="${w.margin}">
        </div>
      </div>
      <p class="small">Dimensione e distanza sono rispetto al lato corto della foto: il watermark ha lo stesso peso a qualsiasi dimensione di esportazione. Finisce solo nei file esportati.</p>
    </div>`,
    `Esporta ${ids.length.toLocaleString("it-IT")} file`, form => {
      form.mode.value = o.mode;
      const hint = () => {
        const m = form.mode.value; form.size.disabled = m === "original";
        $("#exp-hint").textContent = {long: "Il lato più lungo avrà al massimo questa misura, sia per le foto orizzontali sia per le verticali.",
          width: "Tutte le foto avranno al massimo questa larghezza.", height: "Tutte le foto avranno al massimo questa altezza.",
          original: "Le foto mantengono le loro dimensioni."}[m] + (m === "original" ? "" : " Le foto più piccole non vengono ingrandite.");
      };
      form.mode.onchange = hint; hint();
      form.quality.oninput = () => $("#exp-q").textContent = form.quality.value;
      form.querySelector("[data-pick]").onclick = () => pickInto(form.dest, "dest");
      // watermark: anteprima sulla prima foto, con la stessa regola dell'esportazione (fcimg)
      const prev = $("#wm-prev"), photo = prev.querySelector(".wm-photo"), mark = prev.querySelector(".wm-mark");
      const place = () => {
        $("#wm-size-v").textContent = form.wmsize.value + "%";
        $("#wm-op-v").textContent = form.wmopacity.value + "%";
        $("#wm-mg-v").textContent = form.wmmargin.value + "%";
        const W = photo.clientWidth, H = photo.clientHeight, mw = mark.naturalWidth, mh = mark.naturalHeight;
        if (!W || !H || !mw || !mh || mark.hidden) return;
        const short = Math.min(W, H), m = short * form.wmmargin.value / 100;
        const k = Math.min(short * form.wmsize.value / 100 / Math.max(mw, mh), (W - 2 * m) / mw, (H - 2 * m) / mh);
        const c = form.wmcorner.value || "br";
        Object.assign(mark.style, {width: mw * k + "px", height: mh * k + "px", opacity: form.wmopacity.value / 100,
          left: (c.endsWith("l") ? m : W - m - mw * k) + "px", top: (c.startsWith("t") ? m : H - m - mh * k) + "px"});
      };
      const loadMark = () => {
        const p = form.wmpath.value.trim();
        mark.hidden = true; prev.classList.remove("has-mark");
        if (p) mark.src = `/api/watermark?path=${encodeURIComponent(p)}`;
      };
      // con il watermark visibile il suo angolo non mostra il pallino (lo coprirebbe)
      mark.onload = () => { mark.hidden = false; prev.classList.add("has-mark"); place(); };
      mark.onerror = () => { mark.hidden = true; prev.classList.remove("has-mark"); };
      photo.onload = place;
      photo.onerror = () => photo.classList.add("none");
      form.wmon.onchange = () => { $("#wm-box").hidden = !form.wmon.checked; form.wmpath.required = form.wmon.checked; place(); };
      form.wmpath.required = form.wmon.checked;
      form.wmpath.onchange = loadMark;
      form.querySelector("[data-pickwm]").onclick = async () => { await pickInto(form.wmpath, "image"); loadMark(); };
      for (const el of [form.wmsize, form.wmopacity, form.wmmargin]) el.addEventListener("input", place);
      form.querySelectorAll("[name=wmcorner]").forEach(el => el.onchange = place);
      loadMark();
    });
  if (!f) return;
  const wm = {on: f.wmon.checked, path: f.wmpath.value.trim(), corner: f.wmcorner.value || "br",
              size: +f.wmsize.value, opacity: +f.wmopacity.value, margin: +f.wmmargin.value};
  const opts = {dest: f.dest.value.trim(), mode: f.mode.value, size: +f.size.value || 2048, quality: +f.quality.value, nogps: f.nogps.checked};
  store.set("export", {...opts, wm});
  if (wm.on) opts.wm = wm;
  await safe(async () => { await api("/api/export", {ids, options: opts}); toast("Esportazione avviata"); pollJobs(); });
}
async function exportSummary(r) {
  const msg = `Esportati ${r.esportate.toLocaleString("it-IT")} file (${fmtBytes(r.byte)})`;
  const rows = [...r.saltate, ...r.errori];
  const f = await dialog(r.interrotta ? "Esportazione interrotta" : "Esportazione completata", `<p>${msg} in <code>${esc(r.dest)}</code>.</p>
    ${rows.length ? `<h4>Non esportati (${rows.length})</h4><div class="list">${rows.slice(0, 200).map(([n, why]) =>
      `<div><b>${esc(n)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>` : ""}`, NATIVE || navigator.platform.startsWith("Mac") ? "Mostra nel Finder" : "OK");
  if (f && (NATIVE || navigator.platform.startsWith("Mac"))) safe(() => api("/api/export/reveal", {}));
}

// ================================================================ rinomina di un solo file (clic sul nome, F2)
function startInlineRename(id) {
  clearTimeout(renameTimer);
  let i = -1;
  for (const [k] of cells) if (itemAt(k)?.id === id) { i = k; break; }
  const el = i >= 0 && cells.get(i), it = el && itemAt(i);
  if ($("#dlg").open) return;
  if (!el || !$("#loupe").hidden) return renameOneDialog(id);
  if (it.m) return toast("Il file è mancante: non si può rinominare", true);
  if (el.classList.contains("editing")) return;
  ensureVisible(i);
  const dot = it.n.lastIndexOf(".");
  const base = dot > 0 ? it.n.slice(0, dot) : it.n, ext = dot > 0 ? it.n.slice(dot) : "";
  const cap = el.querySelector(".cap");
  el.draggable = false; el.classList.add("editing");
  cap.innerHTML = `<input class="fn-edit" type="text" spellcheck="false" autocomplete="off"><span class="fn-ext">${esc(ext)}</span>`;
  const inp = cap.querySelector("input");
  inp.value = base; inp.focus(); inp.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const v = inp.value.trim();
    if (save && v && v !== base) await renameOne(id, v);
    el._key = null; el.classList.remove("editing");
    render(); scroller.focus({preventScroll: true});
  };
  inp.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  inp.addEventListener("blur", () => finish(true));
  for (const ev of ["click", "dblclick", "mousedown"]) inp.addEventListener(ev, e => e.stopPropagation());
}
async function renameOne(id, name) {
  try {
    const pair = PAIR.get(id);
    const r = await api("/api/rename/one", {id, name, with: [...(pair ? [pair.id] : []), ...(VARS.get(id) || []).map(v => v.id)]});
    patchItems([id], {n: r.filename, x: r.ext});
    if (S.detail && S.detail.id === id) showInfo(true);
    loadTree();                                     // conteggio «Da rinominare»
    return true;
  } catch (e) { toast(e.message, true); return false; }
}
async function renameOneDialog(id) {
  const d = await safe(() => api(`/api/photo/${id}`)); if (!d) return;
  if (d.missing) return toast("Il file è mancante: non si può rinominare", true);
  const dot = d.filename.lastIndexOf(".");
  const base = dot > 0 ? d.filename.slice(0, dot) : d.filename, ext = dot > 0 ? d.filename.slice(dot) : "";
  const f = await dialog("Rinomina", `<label>Nuovo nome</label>
    <div class="pickrow"><input type="text" name="name" value="${esc(base)}" required spellcheck="false"><span>${esc(ext)}</span></div>
    <p class="small">L'estensione resta la stessa; l'eventuale file .xmp segue la foto.</p>`, "Rinomina", form => setTimeout(() => form.name.select()));
  if (f && f.name.value.trim() && f.name.value.trim() !== base && await renameOne(id, f.name.value.trim())) {
    for (const [k, el] of cells) if (itemAt(k)?.id === id) el._key = null;
    render();
    const it = itemAt(L.i);
    if (!$("#loupe").hidden && it && it.id === id) $("#loupe-name").textContent = `${it.n} · ${fmtDate(it.t)}`;
  }
}
$("#info").addEventListener("click", e => { if (e.target.closest(".fname") && S.sel.size === 1) startInlineRename(selIds()[0]); });

// ================================================================ salva raccolta (originali, con le sottocartelle)
async function saveCollection(cid) {
  const c = S.tree.collections.find(c => c.id === cid); if (!c) return;
  const info = await safe(() => api("/api/collsave/preview", {id: cid})); if (!info) return;
  if (!info.files) return toast(c.set ? "Il set non contiene foto" : "La raccolta è vuota");
  const o = {dest: "", xmp: true, ...store.get("collsave", {})};
  const tree = info.folders.map(([p, n]) => {
    const depth = p.split("/").length - 1, name = p.split("/").pop();
    return `<div style="padding-left:${depth * 18}px">📁 ${esc(name)} <span class="setname">${n ? n.toLocaleString("it-IT") + " file" : ""}</span></div>`;
  }).join("") + (info.nfolders > info.folders.length ? `<div class="small">… e altre ${info.nfolders - info.folders.length} cartelle</div>` : "");
  const f = await dialog(c.set ? `Salva il set «${c.name}»` : `Salva la raccolta «${c.name}»`, `
    <p>Copia i file <b>originali</b> (${info.files.toLocaleString("it-IT")} file, ${fmtBytes(info.bytes)}) in una nuova cartella,
    con una sottocartella per ogni raccolta e set. Il catalogo e i file sul NAS non vengono toccati.</p>
    <div class="list">${tree}</div>
    <label>Dove creare la cartella «${esc(info.root)}»</label>
    <div class="pickrow"><input type="text" name="dest" required value="${esc(o.dest)}" placeholder="/Users/…/Desktop"><button type="button" data-pick>Scegli…</button></div>
    <label class="check"><input type="checkbox" name="xmp" ${o.xmp ? "checked" : ""}> Copia anche i file .xmp accanto alle foto</label>
    <p class="small">Se la cartella esiste già ne viene creata una nuova («${esc(info.root)} (2)»): nulla viene sovrascritto.</p>`,
    `Salva ${info.files.toLocaleString("it-IT")} file`, form => { form.querySelector("[data-pick]").onclick = () => pickInto(form.dest, "dest"); });
  if (!f) return;
  const opts = {dest: f.dest.value.trim(), xmp: f.xmp.checked};
  store.set("collsave", opts);
  await safe(async () => { await api("/api/collsave", {id: cid, options: opts}); toast("Salvataggio avviato"); pollJobs(); });
}
async function saveSummary(r) {
  const msg = `Copiati ${r.copiate.toLocaleString("it-IT")} file (${fmtBytes(r.byte)}) in ${r.cartelle} cartell${r.cartelle === 1 ? "a" : "e"}`;
  const rows = [...r.saltate, ...r.errori];
  const mac = NATIVE || navigator.platform.startsWith("Mac");
  const f = await dialog(r.interrotta ? "Salvataggio interrotto" : "Raccolta salvata", `<p>${msg} in <code>${esc(r.dest)}</code>.</p>
    ${rows.length ? `<h4>Non copiati (${rows.length})</h4><div class="list">${rows.slice(0, 200).map(([n, why]) =>
      `<div><b>${esc(n)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>` : ""}`, mac ? "Mostra nel Finder" : "OK");
  if (f && mac) safe(() => api("/api/collsave/reveal", {}));
}

// ================================================================ rinomina
async function renameAll() {
  const r = await safe(() => api(`/api/photos?${params({offset: 0, limit: 1000000, ids_only: 1})}`));
  if (r) renameDialog(r.ids);
}
$("#btn-rename-all").onclick = renameAll;
function suggestedPrefix() {
  const [k, v] = S.scope.split(":");
  if (k === "collection") { const c = S.tree.collections.find(c => c.id == v); if (c) return c.name; }
  if (k === "folder") { const f = S.tree.folders.find(f => f.id == v); if (f && f.name) return f.name; }
  return store.get("rename", {}).prefix || "";
}
async function renameDialog(ids) {
  if (!ids.length) return;
  const o = {start: 1, digits: 4, sep: " ", order: "date", lower_ext: true, keep_pairs: true, ...store.get("rename", {}), prefix: suggestedPrefix()};
  let ok = false;
  const opts = form => ({prefix: form.prefix.value, start: +form.start.value || 0, digits: +form.digits.value,
    sep: form.sep.value === "none" ? "" : form.sep.value, order: form.order.value,
    lower_ext: form.lower_ext.checked, keep_pairs: form.keep_pairs.checked});
  const f = await dialog(ids.length === 1 ? "Rinomina" : `Rinomina ${ids.length.toLocaleString("it-IT")} file`, `
    <div class="pickrow"><div style="flex:1"><label>Nome (prefisso)</label><input type="text" name="prefix" value="${esc(o.prefix)}" autofocus></div>
      <div><label>Primo numero</label><input type="number" name="start" min="0" value="${o.start}" style="width:100px"></div>
      <div><label>Cifre</label><select name="digits">${[2, 3, 4, 5, 6].map(d => `<option ${d === o.digits ? "selected" : ""}>${d}</option>`).join("")}</select></div></div>
    <div class="pickrow"><div style="flex:1"><label>Separatore</label><select name="sep">
      <option value=" ">spazio — «Saggio 0001»</option><option value="_">trattino basso — «Saggio_0001»</option>
      <option value="-">trattino — «Saggio-0001»</option><option value="none">nessuno — «Saggio0001»</option></select></div>
      <div style="flex:1"><label>Ordine dei numeri</label><select name="order">
      <option value="date">per data di scatto</option><option value="name">per nome attuale</option></select></div></div>
    <label class="check"><input type="checkbox" name="lower_ext" ${o.lower_ext ? "checked" : ""}> Estensione in minuscolo (.ARW → .arw)</label>
    <label class="check"><input type="checkbox" name="keep_pairs" ${o.keep_pairs ? "checked" : ""}> File con lo stesso nome (es. RAW + JPEG) ricevono lo stesso numero</label>
    <h4>Anteprima</h4><div class="list" id="ren-prev"><div class="small">…</div></div>
    <p class="small">Anche gli eventuali file .xmp vengono rinominati. Raccolte, parole chiave ed etichette restano.</p>`,
    "Rinomina", form => {
      form.sep.value = o.sep === "" ? "none" : o.sep; form.order.value = o.order;
      const ok_btn = form.querySelector("button.primary");
      let t;
      const preview = () => { clearTimeout(t); t = setTimeout(async () => {
        if (!form.isConnected) return;                 // finestra già chiusa e sostituita
        try {
          const r = await api("/api/rename/preview", {ids, options: opts(form)});
          if (!form.isConnected) return;
          ok = !r.nconflicts && r.total > 0;
          ok_btn.disabled = !ok;
          $("#ren-prev").innerHTML = r.rows.map(([a, b]) => `<div>${esc(a)} <span class="setname">→</span> <b>${esc(b)}</b></div>`).join("") +
            (r.total > r.rows.length ? `<div class="small">… e altri ${(r.total - r.rows.length).toLocaleString("it-IT")}</div>` : "") +
            (r.nconflicts ? `<div class="cs-err">Impossibile: ${r.nconflicts} nomi già occupati, es. «${esc(r.conflicts[0][0])}» (${esc(r.conflicts[0][1])}). Cambia nome o primo numero.</div>` : "") +
            (r.skipped.length ? `<div class="small">Saltati ${r.skipped.length} file mancanti.</div>` : "");
        } catch (e) { ok = false; ok_btn.disabled = true; const pv = form.querySelector("#ren-prev"); if (pv) pv.innerHTML = `<div class="cs-err">${esc(e.message)}</div>`; }
      }, 200); };
      form.addEventListener("input", preview); form.addEventListener("change", preview); preview();
    });
  if (!f || !ok) return;
  const op = opts(f);
  store.set("rename", op);
  await safe(async () => { await api("/api/rename", {ids, options: op}); toast("Rinomina avviata"); pollJobs(); });
}

// ================================================================ sposta
async function moveDialog(ids) {
  const folders = S.tree.folders.map(f => ({id: f.id, path: folderLabel(f)})).sort((a, b) => a.path.localeCompare(b.path));
  let chosen = null;
  const f = await dialog(`Sposta ${ids.length === 1 ? "la foto" : ids.length.toLocaleString("it-IT") + " foto"}`, `
    <input type="text" name="q" placeholder="Cerca cartella…" autocomplete="off" autofocus>
    <div class="list" id="mv-list"></div>
    <p class="small">I file vengono spostati sul disco (con i loro .xmp); raccolte, parole chiave ed etichette restano.
    Puoi anche trascinare le foto su una cartella nella barra a sinistra.</p>`, "Sposta", form => {
      const draw = () => {
        const q = form.q.value.trim().toLowerCase();
        const list = folders.filter(x => x.path.toLowerCase().includes(q)).slice(0, 300);
        if (!list.find(x => x.id === chosen)) chosen = list[0]?.id ?? null;
        $("#mv-list").innerHTML = list.map(x => `<div data-id="${x.id}" class="${x.id === chosen ? "on" : ""}">${esc(x.path)}</div>`).join("");
      };
      form.q.addEventListener("input", draw);
      $("#mv-list").addEventListener("click", e => { const d = e.target.closest("[data-id]"); if (d) { chosen = +d.dataset.id; draw(); } });
      $("#mv-list").addEventListener("dblclick", e => { if (e.target.closest("[data-id]")) form.requestSubmit(); });
      draw();
    });
  if (!f || chosen == null) return;
  startMove(ids, chosen);
}
function folderLabel(f) {
  const r = S.tree.roots.find(r => r.id === f.root);
  return [r ? r.name : "", f.rel].filter(Boolean).join("/");
}
function startMove(ids, fid) {
  return safe(async () => { await api("/api/move", {ids, folder: fid}); toast("Spostamento avviato"); pollJobs(); });
}
function fileOpSummary(r) {
  if (r.annullata && !(r.saltate || []).length && !(r.errori || []).length) return;     // annulla/ripeti: basta l'avviso
  const msg = r.moved ? `Spostate ${r.spostate.toLocaleString("it-IT")} foto in «${r.dest}»` : `Rinominati ${r.rinominate.toLocaleString("it-IT")} file`;
  const rows = [...(r.saltate || []), ...(r.errori || [])];
  if (!rows.length && !r.interrotta) return toast(msg);
  dialog(r.interrotta ? "Operazione interrotta" : "Operazione completata", `<p>${msg}.</p>
    <h4>Non ${r.moved ? "spostate" : "rinominati"} (${rows.length})</h4><div class="list">${rows.slice(0, 200).map(([n, why]) =>
      `<div><b>${esc(n)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>`, "OK");
}

// ================================================================ cartelle
async function folderCreate(fid) {
  const f = await dialog("Nuova cartella", `<p>Dentro «${esc(folderLabel(S.tree.folders.find(x => x.id === fid)))}»</p>
    <label>Nome</label><input type="text" name="name" required autofocus>`, "Crea");
  if (!f) return;
  await safe(async () => { await api(`/api/folders/${fid}/create`, {name: f.name.value}); S.expanded.add("f" + fid); store.set("expanded", [...S.expanded]); await loadTree(); });
}
async function folderRename(fid) {
  const fo = S.tree.folders.find(x => x.id === fid);
  const f = await dialog("Rinomina cartella", `<label>Nome</label><input type="text" name="name" required value="${esc(fo.name)}" autofocus>
    <p class="small">La cartella viene rinominata anche sul disco.</p>`, "Rinomina");
  if (!f) return;
  await safe(async () => { await api(`/api/folders/${fid}/rename`, {name: f.name.value}); await loadTree(); $("#view-title").textContent = scopeTitle(S.scope); });
}
async function folderDelete(fid) {
  const fo = S.tree.folders.find(x => x.id === fid);
  const f = await dialog("Elimina cartella", `<p>Eliminare la cartella vuota «${esc(fo.name)}» dal disco e dal catalogo?</p>
    <p class="small">Si può eliminare solo una cartella senza foto né sottocartelle.</p>`, "Elimina");
  if (!f) return;
  await safe(async () => { await api(`/api/folders/${fid}/delete`, {}); if (S.scope === "folder:" + fid) setScope("all"); await loadTree(); });
}

// ================================================================ trascinamento: foto -> cartella (sposta), file dal Finder -> cartella (importa)
const folderTree = $("#folder-tree");
// Safari/WebKit aggiunge il tipo "Files" anche quando si trascina una miniatura della pagina:
// le foto del catalogo hanno sempre la precedenza (spostamento), i file contano solo da soli.
// Nell'app per Mac le foto si trascinano come file veri (S.nativeDrag, vedi dragstart):
// se il trascinamento l'abbiamo iniziato noi, i "Files" sono le nostre foto.
const isInternal = dt => [...dt.types].includes("application/x-fc-photos") || !!(S.nativeDrag && [...dt.types].includes("Files"));
const dragIds = dt => { const j = dt.getData("application/x-fc-photos"); return withPairs(j ? JSON.parse(j) : (S.nativeDrag || [])); };
const hasFiles = dt => !isInternal(dt) && [...dt.types].includes("Files");
function folderDropTarget(e) {
  const li = e.target.closest("li[data-folder]"); if (!li) return null;
  return (isInternal(e.dataTransfer) || hasFiles(e.dataTransfer)) ? li : null;
}
folderTree.addEventListener("dragover", e => {
  folderTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop"));
  const li = folderDropTarget(e); if (!li) return;
  e.preventDefault(); e.dataTransfer.dropEffect = hasFiles(e.dataTransfer) ? "copy" : "move";
  li.querySelector(".node").classList.add("drop");
});
folderTree.addEventListener("dragleave", () => folderTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop")));
folderTree.addEventListener("drop", async e => {
  folderTree.querySelectorAll(".drop").forEach(n => n.classList.remove("drop"));
  const li = folderDropTarget(e); if (!li) return;
  e.preventDefault();
  const fid = +li.dataset.folder;
  if (hasFiles(e.dataTransfer)) return importDrop(e.dataTransfer, fid);
  const ids = dragIds(e.dataTransfer);
  if (!ids.length) return toast(`Trascinamento non riconosciuto (contenuto: ${[...e.dataTransfer.types].join(", ") || "vuoto"})`, true);
  const fo = S.tree.folders.find(x => x.id === fid);
  const d = await dialog("Sposta", `<p>Spostare ${ids.length === 1 ? "la foto" : ids.length.toLocaleString("it-IT") + " foto"}
    in «${esc(folderLabel(fo))}»?</p><p class="small">I file vengono spostati sul disco; raccolte, parole chiave ed etichette restano.</p>`, "Sposta");
  if (d) startMove(ids, fid);
});
// file dal Finder sulla griglia: si importano nella cartella che stai guardando
scroller.addEventListener("dragover", e => { if (hasFiles(e.dataTransfer) && S.scope.startsWith("folder:")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; scroller.classList.add("dropping"); } });
scroller.addEventListener("dragleave", () => scroller.classList.remove("dropping"));
scroller.addEventListener("drop", e => {
  scroller.classList.remove("dropping");
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  if (!S.scope.startsWith("folder:")) return toast("Trascina i file su una cartella nella barra a sinistra", true);
  importDrop(e.dataTransfer, +S.scope.split(":")[1]);
});

// legge file e cartelle trascinati (con le sottocartelle) mantenendo la struttura
async function collectDropped(dt) {
  const entries = [...dt.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  const out = [];
  const fileOf = entry => new Promise((res, rej) => entry.file(res, rej));
  const readAll = reader => new Promise((res, rej) => {
    const all = []; const next = () => reader.readEntries(b => { if (!b.length) return res(all); all.push(...b); next(); }, rej); next();
  });
  async function walk(entry, prefix) {
    if (entry.name.startsWith(".")) return;
    if (entry.isFile) out.push({file: await fileOf(entry), path: prefix + entry.name});
    else if (entry.isDirectory) for (const c of await readAll(entry.createReader())) await walk(c, prefix + entry.name + "/");
  }
  if (entries.length) { for (const en of entries) await walk(en, ""); }
  else for (const file of dt.files) out.push({file, path: file.name});
  return out;
}
async function importDrop(dt, fid) {
  const types = [...dt.types].join(", ");
  const items = await collectDropped(dt);
  if (!items.length) return toast(`Nessun file da importare in questo trascinamento (contenuto: ${types || "vuoto"})`, true);
  const fo = S.tree.folders.find(x => x.id === fid);
  const total = items.length;
  let done = 0, ok = 0;
  const skipped = [];
  const show = () => { const t = $("#toast"); t.textContent = `Importazione in «${fo.name || folderLabel(fo)}»: ${done} / ${total}`; t.className = ""; t.hidden = false; clearTimeout(toast._t); };
  show();
  const queue = [...items];
  async function worker() {
    while (queue.length) {
      const it = queue.shift();
      try {
        const q = new URLSearchParams({folder: fid, path: it.path, mtime: it.file.lastModified || ""});
        const r = await fetch(`/api/upload?${q}`, {method: "PUT", body: it.file});
        // una risposta che non è del motore (errore HTTP, pagina HTML) non è un file importato
        const d = await r.json().catch(() => ({error: `risposta inattesa del motore (${r.status})`}));
        if (!r.ok && !d.error && !d.skipped) d.error = `errore ${r.status}`;
        if (d.error) skipped.push([it.path, d.error]); else if (d.skipped) skipped.push([it.path, d.skipped]); else ok++;
      } catch (e) { skipped.push([it.path, e.message]); }
      done++; show();
    }
  }
  await Promise.all([worker(), worker()]);
  $("#toast").hidden = true;
  await loadTree(); reload(true);
  const msg = `Importati ${ok.toLocaleString("it-IT")} file in «${folderLabel(fo)}». I file originali non sono stati toccati.`;
  if (!skipped.length) return toast(msg);
  dialog("Importazione completata", `<p>${esc(msg)}</p><h4>Non importati (${skipped.length})</h4><div class="list">${skipped.slice(0, 300).map(([n, why]) =>
    `<div><b>${esc(n)}</b> <span class="setname">${esc(why)}</span></div>`).join("")}</div>`, "OK");
}

// ================================================================ filtri
// Un solo pannello sotto «Filtri»: etichetta, bandierina, formato, anno, varianti, luogo e dati di scatto
// (fotocamera, obiettivo, focale, apertura, tempo, ISO), con i conteggi della vista (/api/facets).
let searchT;
const F0 = {label: "", flag: "", dev: "", ext: "", year: "", var: "", cam: "", lens: "", focal: "", fnum: "", expo: "", iso: ""};
S.f = {...F0};
S.ftext = {};                 // testo leggibile di ogni filtro attivo (etichette sotto il titolo)
const FNAMES = {label: "Etichetta", flag: "Bandierina", dev: "Sviluppo", ext: "Formato", year: "Anno", var: "Varianti", cam: "Fotocamera", lens: "Obiettivo",
  focal: "Focale", fnum: "Apertura", expo: "Tempo", iso: "ISO"};
const FLAGS = [["", "Tutte"], ["1", "Scelte"], ["-1", "Scartate"], ["0", "Senza"]];
const DEVS = [["", "Tutti"], ["1", "Modificati"], ["0", "Non modificati"]];
// filtri attivi, con il testo per le etichette sotto il titolo
function activeFilters() {
  const out = [], q = $("#search").value.trim();
  if (q) out.push({id: "#search", text: `«${q}»`});
  if (S.geo) out.push({id: "geo", text: "Area sulla mappa"});
  for (const k of Object.keys(F0)) if (S.f[k] !== "") out.push({id: k, text: `${FNAMES[k]}: ${S.ftext[k] || S.f[k]}`});
  return out;
}
function markFilters() {
  $("#search").classList.toggle("on", $("#search").value.trim() !== "");
  const act = activeFilters();
  $("#active-filters").innerHTML = act.map(f =>
    `<span class="fchip">${esc(f.text)}<button data-unfilter="${f.id}" title="Togli questo filtro">${ICON.x}</button></span>`).join("");
  const n = act.filter(f => f.id !== "#search").length;
  $("#filters-count").textContent = n ? n : "";
  $("#btn-filters").classList.toggle("on", n > 0);
  if (!$("#fpanel").hidden) renderFilters();
}
function setFilter(k, v, text) {
  if (S.f[k] === v) { S.f[k] = ""; delete S.ftext[k]; } else { S.f[k] = v; S.ftext[k] = text; }
  markFilters(); reload();
}
function clearFilters() { $("#search").value = ""; S.f = {...F0}; S.ftext = {}; S.geo = null; markFilters(); reload(); }
$("#active-filters").addEventListener("click", e => {
  const b = e.target.closest("[data-unfilter]"); if (!b) return;
  const k = b.dataset.unfilter;
  if (k === "geo") S.geo = null; else if (k === "#search") $("#search").value = ""; else { S.f[k] = ""; delete S.ftext[k]; }
  markFilters(); reload();
});
function closeFilters() { $("#fpanel").hidden = true; $("#btn-filters").classList.remove("open"); }
$("#btn-filters").onclick = e => {
  e.stopPropagation();
  if (!$("#fpanel").hidden) return closeFilters();
  hideMenu(); closeTopMenus("filters");
  const b = $("#btn-filters").getBoundingClientRect();
  $("#fpanel").style.left = Math.max(8, Math.min(innerWidth - 368, b.left)) + "px";
  $("#fpanel").hidden = false; $("#btn-filters").classList.add("open");
  renderFilters();
};
let facetsSeq = 0;
async function renderFilters() {
  const el = $("#fpanel"), seq = ++facetsSeq;
  if (!el.innerHTML) el.innerHTML = `<div class="fp-load">Conteggio…</div>`;
  const F = await api(`/api/facets?${params()}`).catch(() => null);
  if (!F || seq !== facetsSeq || el.hidden) return;
  const n = x => x.toLocaleString("it-IT");
  const group = (title, body) => `<div class="fp-g"><div class="fp-h">${title}</div>${body}</div>`;
  const labels = [...Object.entries(LABELS), ["none", "Nessuna"]].map(([k, name]) => {
    const cnt = F.label[k] || 0, on = S.f.label === k;
    return `<button class="fp-sw lbl-${k}${on ? " on" : ""}" data-fk="label" data-fv="${k}" data-ft="${esc(name.toLowerCase())}" title="${esc(name)} · ${n(cnt)} foto"${!cnt && !on ? " disabled" : ""}></button>`;
  }).join("");
  const flags = `<div class="fp-seg">${FLAGS.map(([v, t]) => `<button class="${S.f.flag === v ? "on" : ""}" data-fk="flag" data-fv="${v}" data-ft="${t.toLowerCase()}" data-seg="flag">${t}${v !== "" ? `<span>${n(F.flag[v] || 0)}</span>` : ""}</button>`).join("")}</div>`;
  const devN = (F.dev["0"] || 0) + (F.dev["1"] || 0);
  const devs = devN || S.f.dev ? `<div class="fp-seg">${DEVS.map(([v, t]) => `<button class="${S.f.dev === v ? "on" : ""}" data-fk="dev" data-fv="${v}" data-ft="${t.toLowerCase()}" data-seg="dev">${t}${v !== "" ? `<span>${n(F.dev[v] || 0)}</span>` : ""}</button>`).join("")}</div>` : "";
  // ogni gruppo lungo è una riga a tendina: «Fotocamera   Tutte ▾»; un clic apre l'elenco (uno alla volta)
  const dd = (k, title, items) => {
    items = items.map(x => ({value: String(x.value), label: x.label || String(x.value), n: x.n})).filter(x => x.n || S.f[k] === x.value);
    if (!items.length && !S.f[k]) return "";
    const open = S.fpOpen === k, cur = items.find(x => x.value === S.f[k]);
    const opts = items.map(x => `<button class="fp-opt${x.value === S.f[k] ? " on" : ""}" data-fk="${k}" data-fv="${esc(x.value)}" data-ft="${esc(x.label)}" data-q="${esc(x.label.toLowerCase())}">
      <span>${esc(x.label)}</span><i>${n(x.n || 0)}</i></button>`).join("");
    return `<div class="fp-dd${open ? " open" : ""}${S.f[k] ? " set" : ""}">
      <button class="fp-ddb" data-dd="${k}"><span class="t">${title}</span><span class="v">${esc(cur ? cur.label : S.f[k] ? (S.ftext[k] || S.f[k]) : "Tutti")}</span>${ICON.chevd || ""}</button>
      ${open ? `<div class="fp-ddl">${items.length > 8 ? `<input class="fp-q" type="search" placeholder="Cerca ${title.toLowerCase()}…" autocomplete="off">` : ""}
        <div class="fp-opts">${S.f[k] ? `<button class="fp-opt all" data-fk="${k}" data-fv="${esc(S.f[k])}"><span>Tutti</span></button>` : ""}${opts}</div></div>` : ""}
    </div>`;
  };
  const shot = ["cam", "lens", "focal", "fnum", "expo", "iso"].map(k => dd(k, FNAMES[k], F[k])).join("");
  el.innerHTML = `
    <div class="fp-top"><b>Filtri</b>${activeFilters().some(f => f.id !== "#search") ? `<button class="link" data-fclear>Togli tutti</button>` : ""}</div>
    <div class="fp-scroll">
      ${group("Etichetta", `<div class="fp-sws">${labels}</div>`)}
      ${group("Bandierina", flags)}
      ${devs ? group("Sviluppo dei DNG", devs) : ""}
      <div class="fp-dds">
        ${dd("ext", "Formato", F.ext)}
        ${dd("year", "Anno", F.year)}
        ${dd("var", "Varianti", F.var || [])}
        <div class="fp-dd${S.geo ? " set" : ""}"><button class="fp-ddb" data-fgeo><span class="t">Luogo</span><span class="v">${S.geo ? "Area sulla mappa" : "Scegli sulla mappa…"}</span></button></div>
      </div>
      <div class="fp-sec">Dati di scatto</div>
      ${shot ? `<div class="fp-dds">${shot}</div>` : `<div class="fp-empty">${F.pending ? "In lettura dai file…" : "Nessun dato di scatto nelle foto di questa vista."}</div>`}
      ${F.pending ? `<div class="fp-note">Dati di scatto ancora da leggere per ${n(F.pending)} foto: il lavoro «Dati delle foto» li legge in background, i conteggi crescono da soli.</div>` : ""}
    </div>`;
  const q = el.querySelector(".fp-q");
  if (q) {
    q.focus();
    q.addEventListener("input", () => { const t = q.value.trim().toLowerCase();
      el.querySelectorAll(".fp-dd.open .fp-opt[data-q]").forEach(o => o.hidden = !!t && !o.dataset.q.includes(t)); });
  }
  const op = el.querySelector(".fp-dd.open");
  if (op) op.scrollIntoView({block: "nearest"});
}
$("#fpanel").addEventListener("click", e => {
  const ddb = e.target.closest("[data-dd]");
  if (ddb) { S.fpOpen = S.fpOpen === ddb.dataset.dd ? null : ddb.dataset.dd; return renderFilters(); }
  const b = e.target.closest("[data-fk]");
  if (b) {
    const k = b.dataset.fk, v = b.dataset.fv;
    S.fpOpen = null;
    if (b.dataset.seg) { S.f[k] = v; if (v) S.ftext[k] = b.dataset.ft; else delete S.ftext[k]; markFilters(); return reload(); }
    return setFilter(k, v, b.dataset.ft);
  }
  if (e.target.closest("[data-fclear]")) return clearFilters();
  if (e.target.closest("[data-fgeo]")) { closeFilters(); return openMap(); }
  if (e.target.closest("[data-fgeo-clear]")) { S.geo = null; markFilters(); reload(); }
});

// ================================================================ menu Esporta
$("#btn-export").onclick = e => {
  e.stopPropagation();
  const m = $("#menu-export");
  if (!m.hidden) { m.hidden = true; return; }
  hideMenu(); closeTopMenus("export");
  const nsel = S.sel.size, [k, v] = S.scope.split(":");
  const coll = k === "collection" && S.tree.collections.find(c => c.id == v);
  const n = x => x.toLocaleString("it-IT");
  const filt = activeFilters().length;
  const item = (act, icon, title, sub, dis = false, key = "") =>
    `<button data-exp="${act}"${dis ? " disabled" : ""}>${icon}<span><b>${title}</b><small>${sub}</small></span>${key ? `<kbd>${key}</kbd>` : ""}</button>`;
  const IJ = `<svg class="i" viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="10" rx="1.2"/><path d="M4.5 11l2.8-3 2 2 1.4-1.4 1.8 2.4"/><circle cx="10.5" cy="5.8" r="1"/></svg>`;
  const IV = `<svg class="i" viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5" rx=".8"/><rect x="9" y="2" width="5" height="5" rx=".8"/><rect x="2" y="9" width="5" height="5" rx=".8"/><rect x="9" y="9" width="5" height="5" rx=".8"/></svg>`;
  const IF = `<svg class="i" viewBox="0 0 16 16"><path d="M2 4.5h4l1.3 1.5H14v6.5H2z"/></svg>`;
  const IL = `<svg class="i" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 5.5v5h2.5M9.5 5.5v5"/></svg>`;
  m.innerHTML = `<div class="mh">In JPEG</div>
    ${item("sel", IJ, "Foto selezionate…", nsel ? `${n(nsel)} ${nsel === 1 ? "foto" : "foto"} ridimensionate in JPEG` : "Seleziona prima una o più foto", !nsel, "⇧⌘E")}
    ${item("view", IV, `${esc(scopeTitle(S.scope).replace(/^[^:]*: /, ""))}…`, `tutte le ${n(S.total)} foto della vista${filt ? ", con i filtri" : ""}`, !S.total)}
    <div class="mh">Originali</div>
    ${item("asis", IF, "Raccolta così com'è…", coll ? `originali di «${esc(coll.name)}» nel loro formato, con cartelle e sottocartelle` : "Apri prima una raccolta o un set", !coll)}
    <div class="mh">Lightroom</div>
    ${item("lr", IL, "Nel catalogo Lightroom…", "etichette, raccolte, parole chiave in un catalogo di Lightroom Classic")}`;
  const b = $("#btn-export").getBoundingClientRect();
  m.hidden = false;
};
$("#menu-export").addEventListener("click", e => {
  const b = e.target.closest("[data-exp]"); if (!b || b.disabled) return;
  $("#menu-export").hidden = true;
  const a = b.dataset.exp, [k, v] = S.scope.split(":");
  if (a === "sel") return COMMANDS.exportSel();
  if (a === "view") return exportScope(null, `le foto della vista «${scopeTitle(S.scope)}»`);
  if (a === "asis") return saveCollection(+v);
  if (a === "lr") return exportLrDialog();
});
$("#search").addEventListener("input", () => { markFilters(); clearTimeout(searchT); searchT = setTimeout(() => reload(), 300); });
for (const id of ["#sort", "#deep"])
  $(id).addEventListener("change", () => { if (id === "#sort") store.set("sort", $("#sort").value); markFilters(); reload(); });
S.pairs = store.get("pairs", true);
$("#menu-library [data-act=pairs]").classList.toggle("on", S.pairs);
$("#sort").value = store.get("sort", "date:asc");
if (!$("#sort").value) $("#sort").value = "date:asc";      // ordinamento non più disponibile (es. Valutazione)

// ================================================================ cartelle raggiungibili
// Il pallino verde/rosso si aggiorna da solo: ogni 8 secondi (e quando si torna sulla finestra)
// si chiede lo stato al motore. Una cartella che torna raggiungibile mostra per qualche
// secondo un segno di spunta, e le anteprime mancanti vengono richieste di nuovo.
const rootBack = new Map();          // id -> fino a quando mostrare la spunta
function rootDot(id, online) {
  if (online && rootBack.get(id) > Date.now())
    return `<span class="dot back" data-root-dot="${id}" title="Di nuovo raggiungibile">${svg('<path d="M3.5 8.4l3 3 6-6.4"/>')}</span>`;
  return `<span class="dot ${online ? "on" : "off"}" data-root-dot="${id}" title="${online ? "Raggiungibile" : "Non raggiungibile: NAS scollegato?"}"></span>`;
}
let rootsTimer = null;
async function checkRoots() {
  clearTimeout(rootsTimer);
  rootsTimer = setTimeout(checkRoots, 8000);
  if (document.hidden || !S.tree || !S.tree.roots.length) return;
  const st = await api("/api/roots/status").catch(() => null);
  if (!st || !S.tree) return;
  let back = [];
  for (const r of st) {
    const old = S.tree.roots.find(x => x.id === r.id);
    if (!old || old.online === r.online) continue;
    old.online = r.online;
    if (r.online) { back.push(r.name); rootBack.set(r.id, Date.now() + 10000); setTimeout(() => repaintDot(r.id), 10100); }
    else { toast(`«${r.name}» non è più raggiungibile (NAS scollegato?)`, true); render(); }
    repaintDot(r.id);
  }
  if (back.length) {
    toast(back.length === 1 ? `«${back[0]}» di nuovo raggiungibile` : `Di nuovo raggiungibili: ${back.join(", ")}`);
    reload(true);                    // le anteprime che mancavano vengono richieste di nuovo
  }
}
function repaintDot(id) {
  const r = S.tree?.roots.find(x => x.id === id), el = document.querySelector(`[data-root-dot="${id}"]`);
  if (r && el) el.outerHTML = rootDot(id, r.online);
}
addEventListener("focus", () => checkRoots());
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkRoots(); });
rootsTimer = setTimeout(checkRoots, 8000);

// ================================================================ lavori in background
let pollTimer = null;
const seenDone = new Set();
async function pollJobs() {
  clearTimeout(pollTimer);
  const jobs = await api("/api/jobs").catch(() => []);
  const bar = $("#jobs");
  let running = false;
  bar.innerHTML = jobs.map(j => {
    if (j.status === "running") {
      running = true;
      return `<span class="job">⏳ ${esc(j.label)}: ${esc(j.message)} ${j.total ? `<progress value="${j.done}" max="${j.total}"></progress>` : ""}` +
        `${j.cancellable && !j.cancelled ? ` <button class="mini" data-cancel-job="${j.id}">Interrompi</button>` : ""}</span>`;
    }
    if (!seenDone.has(j.id)) {
      seenDone.add(j.id);
      onJobDone(j);
    }
    // «· alle 13:45» e non «completato/a»: le etichette dei lavori hanno generi diversi
    const at = j.ended ? new Date(j.ended * 1000).toLocaleTimeString("it-IT", {hour: "2-digit", minute: "2-digit"}) : "";
    if (j.status === "error") return `<span class="job err" title="${esc(j.message)}">${ICON.x} ${esc(j.label)} · errore${at ? " alle " + at : ""}: ${esc(j.message)}</span>`;
    return `<span class="job ok" title="Fatto. Sparisce da solo dopo un minuto.">${ICON.check} ${esc(j.label)}${j.cancelled ? " · interruzione" : ""}${at ? " · alle " + at : ""}</span>`;
  }).join("") + (jobs.some(j => j.status === "error") ? ` <button class="mini" id="jobs-clear">Pulisci</button>` : "");
  $("#jobs-clear")?.addEventListener("click", async () => { await api("/api/jobs/clear", {}); pollJobs(); });
  // i lavori completati spariscono da soli dopo un minuto: si ricontrolla allora
  if (!running && jobs.some(j => j.status === "done")) pollTimer = setTimeout(pollJobs, 61000);
  if (running) pollTimer = setTimeout(pollJobs, 1000);
}
async function onJobDone(j) {
  if (j.status !== "done" || !j.result) return;
  const r = j.result;
  if (r.dng) { await loadTree(); reload(true); return dngSummary(r); }
  if (r.export) return exportSummary(r);
  if (r.devauto != null) {
    await reload(true); refreshDev(); infoPrevRefresh();
    return toast(`${r.wb ? "Bilanciamento automatico" : "Sviluppo automatico"}: ${r.devauto.toLocaleString("it-IT")} foto` + (r.errori.length ? `, non riuscito in ${r.errori.length} (${r.errori[0][0]}: ${r.errori[0][1]})` : "") + " · ⌘Z per annullare", !!r.errori.length);
  }
  if (r.saved) return saveSummary(r);
  if (r.lrexport) return lrExportSummary(r.lrexport);
  if (r.gps) return;
  if (r.moved || r.renamed) { await loadTree(); reload(true); showInfo(true); return fileOpSummary(r); }
  if (r.duplicates) {
    if (r.interrotta) return;
    if (!r.gruppi && !r.vuoti && !r.orfani) return toast("Nessun duplicato trovato 🎉");
    return openDuplicates();
  }
  if (r.dupapply || r.deleted) { await loadTree(); reload(true); return deleteSummary(r); }
  if (r.quick) {
    if (!r.new && !r.missing && !r.ritrovate) return;
    await loadTree(); reload(true);
    const parts = [r.new && `${r.new.toLocaleString("it-IT")} foto nuove`, r.missing && `${r.missing.toLocaleString("it-IT")} non più trovate`,
      r.ritrovate && `${r.ritrovate.toLocaleString("it-IT")} ritrovate`].filter(Boolean);
    return toast("Sincronizzazione: " + parts.join(", "));
  }
  await loadTree(); reload(true);
  if ("raccolte" in r) {
    dialog("Importazione completata", `<table>
      <tr><td>Foto</td><td>${r.foto.toLocaleString("it-IT")}</td></tr><tr><td>Cartelle</td><td>${r.cartelle.toLocaleString("it-IT")}</td></tr>
      <tr><td>Raccolte</td><td>${r.raccolte}</td></tr><tr><td>Set di raccolte</td><td>${r.set}</td></tr>
      <tr><td>Parole chiave</td><td>${r.parole_chiave}</td></tr><tr><td>Raccolte smart (non importate)</td><td>${r.raccolte_smart_saltate}</td></tr></table>
      <p>Consiglio: con il NAS collegato, usa Sincronizza (le due frecce) accanto a ogni cartella per leggere dimensioni e date dei file,
      poi <b>Libreria › Genera anteprime</b> per creare in anticipo le miniature (anche di notte).</p>`, "OK");
  } else if ("new" in r) {
    toast(`Sincronizzazione: ${r.total} foto, ${r.new} nuove, ${r.missing} mancanti`);
  }
}

// ================================================================ avvio
(async () => {
  const cs = await api("/api/catalogs").catch(() => null);
  if (!cs || !cs.current) return showCatalogScreen(cs, true);
  CAT = cs.current;
  document.title = CAT.name;
  updateCatalogButton();
  S.scope = store.get("scope", "all");
  if (S.scope.startsWith("stack:")) S.scope = "all";        // la vista di una pila non si riapre all'avvio
  S.expanded = new Set(store.get("expanded", []));
  $("#zoom").value = store.get("zoom", 180);
  for (const j of await api("/api/jobs").catch(() => [])) if (j.status !== "running") seenDone.add(j.id);
  await safe(loadTree);
  if (!scopeTitle(S.scope) || scopeTitle(S.scope) === "?") S.scope = "all";
  $("#view-title").textContent = scopeTitle(S.scope);
  $("#btn-convert-all").hidden = S.scope !== "toconvert";
  $("#btn-remove-missing").hidden = S.scope !== "missing";
  $("#btn-rename-all").hidden = S.scope !== "torename";
  $("#btn-delete-rejected").hidden = S.scope !== "rejected";
  renderSidebar();
  await reload();
  pollJobs();
  scroller.focus();
})();
