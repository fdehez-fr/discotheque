/* Discothèque — appli autonome (sans Claude).
   Données : Supabase (synchronisé) ou localStorage (mode local).
   Infos d'albums et pochettes officielles : MusicBrainz + Cover Art Archive (gratuits, sans clé). */
"use strict";

const GENRES = ["Jazz","Soul / R&B","Rock","Indie / Alternatif","Hip-hop","Psyché / Électro","Bande originale","Pop","Chanson","Classique","Reggae","Blues","Autre"];
const CFG = window.DISCO_CONFIG || {};
const REMOTE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
const $ = s => document.querySelector(s);
const state = { albums: [], q: "", genre: "", artist: "", sort: "artist", email: "" };

/* ---------------- helpers ---------------- */
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
  return n;
}
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/&/g, " and ").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function toast(msg) { const t = el("div", { class: "toast", text: msg }); document.body.append(t); setTimeout(() => t.remove(), 2800); }
function safeUrl(u) {
  if (!u) return null;
  if (/^(https:\/\/|data:image\/|covers\/|blob:)/.test(u)) return u;
  return null;
}
function hue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function placeholder(a) {
  const h = hue((a.artist || "") + (a.title || ""));
  const d = el("div", { class: "ph" }, el("small", { text: a.artist || "" }), a.title || "Sans titre");
  d.style.background = `linear-gradient(150deg,hsl(${h} 45% 34%),hsl(${(h + 40) % 360} 50% 18%))`;
  return d;
}
function coverNode(a, cls = "cover") {
  const u = safeUrl(a.cover_url);
  if (!u) return placeholder(a);
  const img = el("img", { class: cls, src: u, alt: (a.artist || "") + " – " + (a.title || ""), loading: "lazy" });
  img.onerror = () => {
    const p = safeUrl(a.photo_url);
    if (p && img.src.indexOf(p) < 0) img.src = p; else img.replaceWith(placeholder(a));
  };
  return img;
}
const tracksOf = a => Array.isArray(a.tracks) ? a.tracks.filter(x => typeof x === "string") : [];
function slugify(a, t) { return ((norm(a) + "-" + norm(t)).replace(/\s+/g, "-").slice(0, 70) || "disque") + "-" + Math.random().toString(36).slice(2, 6); }
function findDuplicates(artist, title, exceptId) {
  const na = norm(artist), nt = norm(title);
  if (!nt) return [];
  return state.albums.filter(a => a.id !== exceptId && norm(a.title) === nt &&
    (!na || norm(a.artist).includes(na) || na.includes(norm(a.artist))));
}
async function loadImage(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch {} }
  return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
}
async function imageToJpeg(file, max = 900, q = 0.86) {
  const src = await loadImage(file);
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return await new Promise(r => c.toBlob(r, "image/jpeg", q));
}
const blobToDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
function imageExists(url) {
  return new Promise(res => { const i = new Image(); const t = setTimeout(() => res(false), 15000); i.onload = () => { clearTimeout(t); res(i.naturalWidth > 10); }; i.onerror = () => { clearTimeout(t); res(false); }; i.src = url; });
}

/* ---------------- stockage ---------------- */
const FIELDS = ["artist","title","year","genre","label","barcode","tracks","notes","cover_url","photo_url","tracks_checked","to_identify","added_at","added_by"];
function clean(a) { const o = { id: a.id }; for (const f of FIELDS) if (a[f] !== undefined) o[f] = a[f]; return o; }
const CACHE_KEY = "disco-cache-v1";
function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), albums: state.albums })); } catch {} }
function readCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; } }

const LocalStore = {
  KEY: "disco-local-albums",
  async list() {
    let raw = null; try { raw = localStorage.getItem(this.KEY); } catch {}
    if (raw) return JSON.parse(raw);
    const seed = await (await fetch("seed.json")).json();
    const now = Date.now();
    const rows = seed.map((a, i) => ({ ...a, photo_url: a.cover_url, added_at: new Date(now - (seed.length - i) * 1000).toISOString() }));
    this._write(rows); return rows;
  },
  _write(rows) { try { localStorage.setItem(this.KEY, JSON.stringify(rows)); } catch (e) { throw new Error("Stockage local plein"); } },
  async upsert(items) {
    const rows = await this.list();
    for (const it of [].concat(items)) { const i = rows.findIndex(r => r.id === it.id); if (i >= 0) rows[i] = { ...rows[i], ...it }; else rows.push(it); }
    this._write(rows);
  },
  async remove(id) { this._write((await this.list()).filter(r => r.id !== id)); },
  async uploadCover(blob) { const small = await imageToJpeg(blob, 500, 0.8); return await blobToDataUrl(small); },
  subscribe() {}
};

let sb = null;
const RemoteStore = {
  async list() {
    const { data, error } = await sb.from("albums").select("*");
    if (error) throw error;
    return data;
  },
  async upsert(items) {
    const rows = [].concat(items).map(clean);
    const { error } = await sb.from("albums").upsert(rows);
    if (error) throw error;
  },
  async remove(id) { const { error } = await sb.from("albums").delete().eq("id", id); if (error) throw error; },
  async uploadCover(blob) {
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from("covers").upload(path, blob, { contentType: "image/jpeg", upsert: false });
    if (error) throw error;
    return sb.storage.from("covers").getPublicUrl(path).data.publicUrl;
  },
  subscribe(cb) {
    sb.channel("albums-changes").on("postgres_changes", { event: "*", schema: "public", table: "albums" }, () => cb()).subscribe();
  }
};
const store = REMOTE ? RemoteStore : LocalStore;

let refreshing = null;
async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const rows = await store.list();
      state.albums = rows.filter(r => r && r.id);
      saveCache(); setBanner(REMOTE ? "" : null);
      render();
    } catch (e) {
      console.error(e);
      const c = readCache();
      if (c && !state.albums.length) { state.albums = c.albums || []; render(); }
      setBanner("Hors connexion : affichage de la dernière liste enregistrée sur cet appareil" + (c ? ` (${new Date(c.at).toLocaleString("fr-FR")})` : "") + ".");
    } finally { refreshing = null; }
  })();
  return refreshing;
}
function setBanner(msg) {
  const b = $("#banner");
  if (msg === null) { b.textContent = "Mode local : les disques sont enregistrés seulement dans ce navigateur (rien n'est synchronisé). Voir le README pour activer la synchronisation."; b.classList.remove("hidden"); }
  else if (msg) { b.textContent = msg; b.classList.remove("hidden"); }
  else b.classList.add("hidden");
}

/* ---------------- MusicBrainz ---------------- */
const MB = "https://musicbrainz.org/ws/2";
let mbLast = 0;
async function mb(path) {
  const wait = mbLast + 1100 - Date.now(); if (wait > 0) await sleep(wait);
  mbLast = Date.now();
  const r = await fetch(MB + path + (path.includes("?") ? "&" : "?") + "fmt=json", { headers: { Accept: "application/json" } });
  if (r.status === 503) { await sleep(1500); return mb(path); }
  if (!r.ok) throw new Error("MusicBrainz " + r.status);
  return r.json();
}
const luc = s => String(s).replace(/([+\-&|!(){}\[\]^"~*?:\\\/])/g, "\\$1");
const credit = ac => (ac || []).map(c => (c.name || (c.artist && c.artist.name) || "") + (c.joinphrase || "")).join("").trim();
function summarize(rel) {
  const formats = [...new Set((rel.media || []).map(m => m.format).filter(Boolean))].join(", ");
  return {
    id: rel.id, title: rel.title, artist: credit(rel["artist-credit"]),
    year: (rel.date || "").slice(0, 4), country: rel.country || "", formats,
    rgid: rel["release-group"] && rel["release-group"].id, barcode: rel.barcode || "", score: rel.score || 0
  };
}
async function mbSearchText(artist, title) {
  let q = `release:"${luc(title)}"`;
  if (artist && artist !== "?") q += ` AND artist:"${luc(artist)}"`;
  const d = await mb(`/release/?query=${encodeURIComponent(q)}&limit=25`);
  const seen = new Set(), out = [];
  const rels = (d.releases || []).map(summarize).sort((a, b) => (b.score - a.score) || (/vinyl/i.test(b.formats) - /vinyl/i.test(a.formats)));
  for (const r of rels) { const key = r.rgid || r.id; if (seen.has(key)) continue; seen.add(key); out.push(r); if (out.length >= 8) break; }
  return out;
}
async function mbSearchBarcode(code) {
  const d = await mb(`/release/?query=${encodeURIComponent("barcode:" + code)}&limit=10`);
  return (d.releases || []).map(summarize);
}
const GENRE_RULES = [
  [/soundtrack|score|stage & screen/, "Bande originale"], [/hip.?hop|rap|trip hop|boom bap/, "Hip-hop"], [/jazz|bebop|bop|swing/, "Jazz"],
  [/soul|r&b|rhythm (and|&) blues|funk|motown|neo soul|disco/, "Soul / R&B"], [/reggae|dub|ska/, "Reggae"], [/blues/, "Blues"],
  [/shoegaze|indie|alternative|post.punk|dream pop|art rock/, "Indie / Alternatif"], [/psychedel|electronic|house|techno|ambient|synth/, "Psyché / Électro"],
  [/rock|punk|grunge|metal/, "Rock"], [/chanson|french pop|variété/, "Chanson"], [/classical|baroque|opera/, "Classique"], [/pop/, "Pop"]
];
function mapGenre(list) {
  const names = (list || []).sort((a, b) => (b.count || 0) - (a.count || 0)).map(g => String(g.name || "").toLowerCase());
  for (const n of names) for (const [re, g] of GENRE_RULES) if (re.test(n)) return g;
  return "";
}
async function mbDetails(releaseId) {
  const r = await mb(`/release/${releaseId}?inc=recordings+artist-credits+release-groups+labels+genres+tags`);
  const rg = r["release-group"] || {};
  let genre = mapGenre([...(r.genres || []), ...(r.tags || [])]);
  if (!genre && rg.id) {
    try { const g = await mb(`/release-group/${rg.id}?inc=genres+tags`); genre = mapGenre([...(g.genres || []), ...(g.tags || [])]); } catch {}
  }
  const tracks = (r.media || []).flatMap(m => (m.tracks || []).map(t => t.title || (t.recording && t.recording.title) || "")).filter(Boolean);
  const year = parseInt((rg["first-release-date"] || r.date || "").slice(0, 4), 10) || null;
  const label = ((r["label-info"] || [])[0] || {}).label;
  let cover = null;
  if (rg.id && await imageExists(`https://coverartarchive.org/release-group/${rg.id}/front-500`)) cover = `https://coverartarchive.org/release-group/${rg.id}/front-500`;
  else if (await imageExists(`https://coverartarchive.org/release/${r.id}/front-500`)) cover = `https://coverartarchive.org/release/${r.id}/front-500`;
  return { artist: credit(r["artist-credit"]), title: r.title, year, genre, tracks, label: label ? label.name : "", barcode: r.barcode || "", cover };
}
async function findOfficialCover(artist, title) {
  let q = `releasegroup:"${luc(title)}"`;
  if (artist && artist !== "?" && !/^artistes divers$/i.test(artist)) q += ` AND artist:"${luc(artist)}"`;
  const d = await mb(`/release-group/?query=${encodeURIComponent(q)}&limit=5`);
  for (const g of (d["release-groups"] || []).filter(g => (g.score || 0) >= 80)) {
    const url = `https://coverartarchive.org/release-group/${g.id}/front-500`;
    if (await imageExists(url)) return { url, label: credit(g["artist-credit"]) + " – " + g.title };
  }
  return null;
}

/* ---------------- Discogs (lien collé, sans compte) ---------------- */
function discogsIdFrom(text) {
  const t = String(text || "").trim();
  let m = t.match(/discogs\.com\/(?:[a-z]{2}\/)?(release|master)\/(\d+)/i);
  if (m) return { kind: m[1].toLowerCase(), id: m[2] };
  m = t.match(/^\[?r?(\d{3,})\]?$/i);
  if (m) return { kind: "release", id: m[1] };
  return null;
}
const dcName = s => String(s || "").replace(/\s\(\d+\)$/, "").replace(/\*$/, "").trim();
async function discogsDetails(ref) {
  const url = `https://api.discogs.com/${ref.kind === "master" ? "masters" : "releases"}/${ref.id}`;
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (r.status === 404) throw new Error("introuvable");
  if (r.status === 429) throw new Error("trop de demandes, réessayez dans une minute");
  if (!r.ok) throw new Error("Discogs " + r.status);
  const d = await r.json();
  const artist = (d.artists || []).map((a, i, arr) => dcName(a.anv || a.name) + (i < arr.length - 1 ? (a.join && a.join !== "," ? " " + a.join + " " : ", ") : "")).join("").replace(/\s+/g, " ").trim();
  const tracks = (d.tracklist || []).filter(t => !t.type_ || t.type_ === "track").map(t => t.title).filter(Boolean);
  const year = d.year || parseInt(String(d.released || "").slice(0, 4), 10) || null;
  const genre = mapDiscogsGenre(d.genres, d.styles);
  const label = (d.labels || [])[0] ? dcName(d.labels[0].name) : "";
  const barcode = ((d.identifiers || []).find(i => i.type === "Barcode") || {}).value || "";
  const imgs = d.images || [];
  const img = (imgs.find(i => i.type === "primary") || imgs[0] || {}).uri || null;
  const unofficial = (d.formats || []).some(f => (f.descriptions || []).some(x => /unofficial/i.test(x)));
  const notes = [unofficial ? "Édition non officielle." : "", String(d.notes || "").split("\n")[0].slice(0, 200).replace(/([^.!?])$/, "$1."), `Source : Discogs ${ref.kind} ${ref.id}.`].filter(Boolean).join(" ");
  return { artist, title: d.title || "", year: year || null, genre, label, barcode: barcode.replace(/\D/g, ""), tracks, cover: img, notes };
}
function mapDiscogsGenre(genres, styles) {
  const g = (genres || []).map(x => String(x).toLowerCase()), st = (styles || []).map(x => String(x).toLowerCase());
  const has = k => g.includes(k);
  if (has("stage & screen")) return "Bande originale";
  if (has("hip hop")) return "Hip-hop";
  if (has("funk / soul")) return "Soul / R&B";
  if (has("jazz")) return "Jazz";
  if (has("reggae")) return "Reggae";
  if (has("blues")) return "Blues";
  if (has("rock")) {
    if (st.some(x => /psychedelic|space rock/.test(x))) return "Psyché / Électro";
    if (st.some(x => /indie|shoegaze|post-punk|dream pop|lo-fi|britpop/.test(x))) return "Indie / Alternatif";
    return "Rock";
  }
  if (has("electronic")) return "Psyché / Électro";
  if (has("pop")) return "Pop";
  if (has("classical")) return "Classique";
  if (has("folk, world, & country")) return "Chanson";
  return "";
}
function discogsSearchUrl(q) { return "https://www.discogs.com/search/?type=release&q=" + encodeURIComponent(q); }

/* ---------------- code-barres ---------------- */
async function readBarcode(file) {
  const src = await loadImage(file);
  const max = 1600, k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  if ("BarcodeDetector" in window) {
    try {
      const det = new BarcodeDetector({ formats: ["ean_13", "upc_a", "ean_8", "upc_e"] });
      const r = await det.detect(c); if (r[0]) return r[0].rawValue;
    } catch {}
  }
  const Z = window.ZXing; if (!Z) throw new Error("Lecteur de code-barres indisponible");
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_E]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader(); reader.setHints(hints);
  const tryCanvas = cv => { try { return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(cv)))).getText(); } catch { return null; } };
  let t = tryCanvas(c); if (t) return t;
  const r = document.createElement("canvas"); r.width = c.height; r.height = c.width;
  const g = r.getContext("2d"); g.translate(r.width / 2, r.height / 2); g.rotate(Math.PI / 2); g.drawImage(c, -c.width / 2, -c.height / 2);
  t = tryCanvas(r); if (t) return t;
  throw new Error("Code-barres illisible");
}

/* ---------------- affichage ---------------- */
function filtered() {
  const q = norm(state.q), qd = state.q.replace(/\D/g, "");
  let list = state.albums.filter(a =>
    (!state.genre || a.genre === state.genre) && (!state.artist || a.artist === state.artist) &&
    (!q || norm(a.artist).includes(q) || norm(a.title).includes(q) || norm(a.label).includes(q) || tracksOf(a).some(t => norm(t).includes(q)) ||
      (qd.length >= 8 && String(a.barcode || "").includes(qd))));
  const t = a => Date.parse(a.added_at || 0) || 0;
  const by = {
    artist: (x, y) => (!norm(x.artist)) - (!norm(y.artist)) || norm(x.artist).localeCompare(norm(y.artist)) || (x.year || 0) - (y.year || 0),
    title: (x, y) => norm(x.title).localeCompare(norm(y.title)),
    year: (x, y) => (x.year || 9999) - (y.year || 9999),
    recent: (x, y) => t(y) - t(x)
  }[state.sort] || (() => 0);
  return list.sort(by);
}
function renderFilters() {
  const counts = {};
  for (const a of state.albums) if (a.genre) counts[a.genre] = (counts[a.genre] || 0) + 1;
  if (state.genre && !counts[state.genre]) state.genre = "";
  const chips = $("#chips"); chips.replaceChildren();
  const mk = (g, label, n) => el("button", { class: "chip" + (state.genre === g ? " on" : ""), onclick: () => { state.genre = state.genre === g ? "" : g; render(); } }, label, el("span", { class: "n", text: n }));
  chips.append(mk("", "Tous", state.albums.length));
  for (const g of Object.keys(counts).sort((a, b) => counts[b] - counts[a])) chips.append(mk(g, g, counts[g]));
  const sel = $("#artistSel"), cur = state.artist;
  const artists = [...new Set(state.albums.map(a => a.artist).filter(a => a && a !== "?"))].sort((a, b) => norm(a).localeCompare(norm(b)));
  sel.replaceChildren(el("option", { value: "", text: `Tous les artistes (${artists.length})` }), ...artists.map(a => el("option", { value: a, text: a })));
  sel.value = artists.includes(cur) ? cur : ""; state.artist = sel.value;
}
function card(a) {
  return el("button", { class: "album", onclick: () => openDetail(a.id), title: (a.artist || "") + " – " + (a.title || "") },
    el("div", { class: "sleeve" }, el("div", { class: "disc" }), coverNode(a), a.to_identify ? el("span", { class: "flag", text: "À identifier" }) : null),
    el("div", { class: "meta" }, el("div", { class: "t", text: a.title || "Sans titre" }), el("div", { class: "a", text: [a.artist, a.year].filter(Boolean).join(" · ") })));
}
function render() {
  renderFilters();
  const n = state.albums.length;
  $("#count").textContent = n ? `${n} disque${n > 1 ? "s" : ""} · ${new Set(state.albums.map(a => a.artist).filter(x => x && x !== "?")).size} artistes` : "Aucun disque pour l'instant";
  const list = filtered();
  $("#grid").replaceChildren(...list.map(card));
  const v = $("#verdict");
  if (state.q.trim().length >= 2) {
    v.className = "verdict " + (list.length ? "yes" : "no");
    v.textContent = list.length ? `✓ Déjà dans la discothèque : ${list.length} résultat${list.length > 1 ? "s" : ""}` : "✗ Pas dans la discothèque";
  } else v.className = "verdict hidden";
  const st = $("#status");
  if (!n) { st.replaceChildren("La discothèque est vide. ", REMOTE ? el("button", { class: "btn small", onclick: importSeed }, "Importer les 42 disques de départ") : "Ajoutez un premier disque !"); st.classList.remove("hidden"); }
  else if (!list.length) { st.textContent = "Aucun disque ne correspond."; st.classList.remove("hidden"); }
  else st.classList.add("hidden");
  $("#addBtn").classList.remove("hidden");
}

/* ---------------- fenêtres ---------------- */
function openModal(content, narrow) {
  const close = () => { scrim.remove(); document.removeEventListener("keydown", esc); };
  const esc = e => { if (e.key === "Escape") close(); };
  const modal = el("div", { class: "modal" + (narrow ? " narrow" : ""), role: "dialog", "aria-modal": "true" }, el("button", { class: "x", "aria-label": "Fermer", onclick: () => close(), text: "×" }), content);
  const scrim = el("div", { class: "scrim", onclick: e => { if (e.target === scrim) close(); } }, modal);
  $("#layer").append(scrim); document.addEventListener("keydown", esc);
  return close;
}

function openDetail(id) {
  const a = state.albums.find(x => x.id === id); if (!a) return;
  const tr = tracksOf(a);
  const delBtn = el("button", { class: "btn danger", onclick: async () => {
    if (delBtn.dataset.armed !== "1") { delBtn.dataset.armed = "1"; delBtn.textContent = "Confirmer la suppression"; return; }
    delBtn.disabled = true;
    try { await store.remove(a.id); close(); toast("Disque supprimé"); refresh(); }
    catch (e) { delBtn.disabled = false; toast("Suppression impossible"); }
  } }, "Supprimer");
  const close = openModal(el("div", { class: "detail" },
    el("div", {}, el("div", { class: "bigsleeve" }, el("div", { class: "disc" }), coverNode(a))),
    el("div", { class: "d-info" },
      el("div", { class: "d-artist", text: a.artist || "Artiste inconnu" }),
      el("div", { class: "d-title", text: a.title || "Sans titre" }),
      el("div", { class: "tags" }, a.year ? el("span", { class: "tag", text: a.year }) : null, a.genre ? el("span", { class: "tag", text: a.genre }) : null,
        a.label ? el("span", { class: "tag", text: a.label }) : null, tr.length ? el("span", { class: "tag", text: tr.length + " titres" }) : null),
      a.notes ? el("p", { class: "note", text: a.notes }) : null,
      a.to_identify ? el("p", { class: "warn", text: "Disque pas encore identifié : ouvrez « Modifier » pour le chercher ou le corriger à la main." }) : null,
      tr.length ? el("ol", { class: "tracks" }, tr.map((t, i) => el("li", {}, el("span", { class: "num", text: i + 1 }), el("span", { text: t })))) : el("p", { class: "note", text: "Les titres ne sont pas encore renseignés : « Modifier » permet de les chercher ou de les taper." }),
      tr.length && a.tracks_checked === false ? el("p", { class: "warn", text: "Liste de titres à vérifier : elle peut différer selon l'édition." }) : null,
      a.barcode ? el("p", { class: "note", text: "Code-barres : " + a.barcode }) : null,
      el("div", { class: "actions" },
        el("button", { class: "btn primary", onclick: () => { close(); openForm(a); } }, "Modifier"),
        delBtn),
      a.added_by ? el("div", { class: "by", text: "Ajouté par " + a.added_by }) : null)));
}

/* ---------- formulaire (ajout et modification : tous les champs sont éditables) ---------- */
function openForm(existing) {
  const editing = !!existing;
  let coverUrl = existing ? existing.cover_url || null : null;
  let photoUrl = existing ? existing.photo_url || null : null;
  let pendingBlob = null;
  let tracksChecked = existing ? existing.tracks_checked : null;

  const genreList = "genres-" + Math.random().toString(36).slice(2, 7);
  const f = {
    artist: el("input", { class: "in", placeholder: "ex. Nina Simone", value: existing?.artist || "" }),
    title: el("input", { class: "in", placeholder: "ex. Little Girl Blue", value: existing?.title || "" }),
    year: el("input", { class: "in", type: "number", inputmode: "numeric", placeholder: "ex. 1959", value: existing?.year || "" }),
    genre: el("input", { class: "in", list: genreList, placeholder: "Choisir ou taper", value: existing?.genre || "" }),
    label: el("input", { class: "in", placeholder: "ex. Bethlehem", value: existing?.label || "" }),
    barcode: el("input", { class: "in", inputmode: "numeric", placeholder: "ex. 0602537…", value: existing?.barcode || "" }),
    tracks: el("textarea", { class: "in", placeholder: "Un titre par ligne" }),
    notes: el("textarea", { class: "in", placeholder: "Édition, couleur du vinyle, état, prix…", style: "min-height:70px" }),
    coverLink: el("input", { class: "in", placeholder: "https://… (lien d'une image)", style: "margin:8px 0 0" }),
    toIdentify: el("input", { type: "checkbox" })
  };
  f.tracks.value = existing ? tracksOf(existing).join("\n") : "";
  f.notes.value = existing?.notes || "";
  f.toIdentify.checked = !!existing?.to_identify;
  f.tracks.addEventListener("input", () => { tracksChecked = true; });
  const datalist = el("datalist", { id: genreList }, GENRES.map(g => el("option", { value: g })));

  /* pochette */
  const fileIn = el("input", { type: "file", accept: "image/*", class: "hidden" });
  const drop = el("div", { class: "drop", tabindex: "0", role: "button" });
  const showCover = () => {
    drop.replaceChildren();
    const u = pendingBlob ? URL.createObjectURL(pendingBlob) : safeUrl(coverUrl);
    if (u) drop.append(el("img", { src: u, alt: "" })); else drop.append(el("span", { text: "Pochette\n(cliquer pour une photo)" }));
  };
  showCover();
  drop.addEventListener("click", () => fileIn.click());
  drop.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileIn.click(); } });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); const file = e.dataTransfer.files[0]; if (file) useFile(file); });
  fileIn.addEventListener("change", () => { const file = fileIn.files[0]; if (file) useFile(file); fileIn.value = ""; });
  async function useFile(file) {
    if (!file.type.startsWith("image/")) return toast("Choisissez une image");
    try { pendingBlob = await imageToJpeg(file); showCover(); } catch { toast("Image illisible"); }
  }
  f.coverLink.addEventListener("change", () => {
    const v = f.coverLink.value.trim();
    if (!v) return;
    if (!/^https:\/\//.test(v)) return toast("Le lien doit commencer par https://");
    pendingBlob = null; coverUrl = v; showCover();
  });
  const officialBtn = el("button", { class: "btn small", type: "button", onclick: async () => {
    if (!f.title.value.trim()) return toast("Indiquez d'abord l'album");
    officialBtn.disabled = true; officialBtn.replaceChildren(el("span", { class: "spin" }), " Recherche…");
    try {
      const r = await findOfficialCover(f.artist.value.trim(), f.title.value.trim());
      if (r) { pendingBlob = null; if (coverUrl && /^covers\/|supabase|^data:/.test(coverUrl)) photoUrl = photoUrl || coverUrl; coverUrl = r.url; showCover(); toast("Pochette officielle trouvée"); }
      else toast("Pas de pochette officielle trouvée");
    } catch { toast("MusicBrainz ne répond pas"); }
    officialBtn.disabled = false; officialBtn.textContent = "Pochette officielle";
  } }, "Pochette officielle");
  const photoBackBtn = el("button", { class: "btn small", type: "button", onclick: () => { if (photoUrl) { pendingBlob = null; coverUrl = photoUrl; showCover(); } } }, "Remettre ma photo");
  const removeCoverBtn = el("button", { class: "btn small", type: "button", onclick: () => { pendingBlob = null; coverUrl = null; showCover(); } }, "Sans pochette");

  /* recherche MusicBrainz */
  const msg = el("div");
  const dup = el("div", { class: "dup hidden" });
  const results = el("div", { class: "results" });
  const findArtist = el("input", { class: "in", placeholder: "Artiste", value: existing?.artist && existing.artist !== "?" ? existing.artist : "" });
  const findTitle = el("input", { class: "in", placeholder: "Album", value: existing && !existing.to_identify ? existing.title || "" : "" });
  const findCode = el("input", { class: "in", inputmode: "numeric", placeholder: "Code-barres (chiffres)" });
  const codeFile = el("input", { type: "file", accept: "image/*", class: "hidden" });
  const findDiscogs = el("input", { class: "in", placeholder: "Lien de la page Discogs (https://www.discogs.com/…/release/…)" });
  let mode = "name";
  const tabs = el("div", { class: "tabs" });
  const rowName = el("div", { class: "row" }, findArtist, findTitle, el("button", { class: "btn", type: "button", onclick: () => doSearch() }, "Chercher"));
  const rowCode = el("div", { class: "row" }, findCode,
    el("button", { class: "btn", type: "button", onclick: () => codeFile.click() }, "Photo du code-barres"),
    el("button", { class: "btn", type: "button", onclick: () => doSearch() }, "Chercher"), codeFile);
  const rowDiscogs = el("div", { class: "row" }, findDiscogs,
    el("button", { class: "btn", type: "button", onclick: () => doDiscogs() }, "Récupérer la fiche"),
    el("a", { class: "btn", href: "https://www.discogs.com/search/?type=release", target: "_blank", rel: "noopener", onclick: e => { const q = [f.artist.value, f.title.value].join(" ").trim(); if (q) e.currentTarget.href = discogsSearchUrl(q); } }, "Ouvrir Discogs"));
  const setMode = m => {
    mode = m;
    tabs.replaceChildren(
      el("button", { type: "button", class: m === "name" ? "on" : "", onclick: () => setMode("name") }, "Par artiste et album"),
      el("button", { type: "button", class: m === "code" ? "on" : "", onclick: () => setMode("code") }, "Par code-barres"),
      el("button", { type: "button", class: m === "discogs" ? "on" : "", onclick: () => setMode("discogs") }, "Par lien Discogs"));
    rowName.classList.toggle("hidden", m !== "name"); rowCode.classList.toggle("hidden", m !== "code"); rowDiscogs.classList.toggle("hidden", m !== "discogs");
  };
  findDiscogs.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); doDiscogs(); } });
  findDiscogs.addEventListener("paste", () => setTimeout(() => { if (discogsIdFrom(findDiscogs.value)) doDiscogs(); }, 50));
  [findArtist, findTitle, findCode].forEach(i => i.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); doSearch(); } }));
  codeFile.addEventListener("change", async () => {
    const file = codeFile.files[0]; codeFile.value = ""; if (!file) return;
    results.replaceChildren(el("span", { class: "busy" }, el("span", { class: "spin" }), "Lecture du code-barres…"));
    try { findCode.value = await readBarcode(file); doSearch(); }
    catch (e) { results.replaceChildren(el("p", { class: "warn", text: "Code-barres illisible : rapprochez-vous, évitez les reflets, ou tapez les chiffres." })); }
  });
  async function doSearch() {
    const code = findCode.value.replace(/\D/g, "");
    if (mode === "code" && code.length < 8) return results.replaceChildren(el("p", { class: "warn", text: "Tapez ou photographiez le code-barres (8 à 13 chiffres)." }));
    if (mode === "name" && !findTitle.value.trim()) return results.replaceChildren(el("p", { class: "warn", text: "Indiquez au moins le nom de l'album." }));
    results.replaceChildren(el("span", { class: "busy" }, el("span", { class: "spin" }), "Recherche sur MusicBrainz…"));
    try {
      const list = mode === "code" ? await mbSearchBarcode(code) : await mbSearchText(findArtist.value.trim(), findTitle.value.trim());
      if (!list.length) {
        const q = mode === "code" ? code : [findArtist.value, findTitle.value].join(" ").trim();
        return results.replaceChildren(el("p", { class: "warn" }, "Rien trouvé sur MusicBrainz (fréquent pour les éditions rares ou non officielles). ",
          el("a", { href: discogsSearchUrl(q), target: "_blank", rel: "noopener", style: "color:inherit" }, "Chercher sur Discogs"),
          ", copiez le lien de la bonne édition puis collez-le dans l'onglet « Par lien Discogs »."));
      }
      results.replaceChildren(...list.map(r => {
        const img = el("img", { src: `https://coverartarchive.org/release/${r.id}/front-250`, alt: "", loading: "lazy" });
        img.onerror = () => img.replaceWith(el("div", { class: "noimg" }));
        return el("button", { class: "res", type: "button", onclick: () => pick(r) }, img,
          el("div", {}, el("div", { class: "rt", text: r.artist + " – " + r.title }), el("div", { class: "rs", text: [r.year, r.country, r.formats].filter(Boolean).join(" · ") })));
      }));
    } catch (e) { results.replaceChildren(el("p", { class: "warn", text: "MusicBrainz ne répond pas (connexion ?). Vous pouvez remplir la fiche à la main." })); }
  }
  async function doDiscogs() {
    const ref = discogsIdFrom(findDiscogs.value);
    if (!ref) return results.replaceChildren(el("p", { class: "warn", text: "Collez le lien d'une page Discogs « release » (ou « master »)." }));
    results.replaceChildren(el("span", { class: "busy" }, el("span", { class: "spin" }), "Récupération sur Discogs…"));
    try { fill(await discogsDetails(ref), "Discogs"); }
    catch (e) { results.replaceChildren(el("p", { class: "warn", text: "Discogs : " + (e.message || "pas de réponse") + "." })); }
  }
  function fill(d, source) {
    if (d.artist) f.artist.value = d.artist;
    if (d.title) f.title.value = d.title;
    if (d.year) f.year.value = d.year;
    if (d.genre && !f.genre.value.trim()) f.genre.value = d.genre;
    if (d.label) f.label.value = d.label;
    if (d.barcode) f.barcode.value = d.barcode;
    if (d.tracks && d.tracks.length) { f.tracks.value = d.tracks.join("\n"); tracksChecked = true; }
    if (d.notes && !f.notes.value.trim()) f.notes.value = d.notes;
    if (d.cover && !pendingBlob) { if (coverUrl && !/coverartarchive|discogs/.test(coverUrl)) photoUrl = photoUrl || coverUrl; coverUrl = d.cover; showCover(); }
    f.toIdentify.checked = false;
    results.replaceChildren(el("p", { class: "note", text: `Fiche remplie avec ${source}. Vous pouvez tout corriger ci-dessous avant d'enregistrer.` }));
    checkDup();
  }
  async function pick(r) {
    results.replaceChildren(el("span", { class: "busy" }, el("span", { class: "spin" }), "Récupération des infos…"));
    try {
      fill(await mbDetails(r.id), "MusicBrainz");
    } catch { results.replaceChildren(el("p", { class: "warn", text: "Impossible de récupérer cette fiche. Réessayez." })); }
  }

  function checkDup() {
    const d = findDuplicates(f.artist.value, f.title.value, existing?.id);
    if (d.length) {
      dup.classList.remove("hidden");
      dup.replaceChildren("⚠︎ Déjà dans la discothèque : ", d[0].artist + " – " + d[0].title,
        el("button", { class: "btn small", type: "button", onclick: () => { close(); openDetail(d[0].id); } }, "Voir"));
    } else dup.classList.add("hidden");
  }
  f.artist.addEventListener("input", checkDup); f.title.addEventListener("input", checkDup);

  const saveBtn = el("button", { class: "btn primary", type: "submit" }, editing ? "Enregistrer" : "Ajouter à la discothèque");
  const form = el("form", { class: "form", onsubmit: async e => {
    e.preventDefault();
    const artist = f.artist.value.trim(), title = f.title.value.trim();
    if (!artist || !title) { msg.replaceChildren(el("p", { class: "warn", text: "L'artiste et l'album sont obligatoires." })); return; }
    saveBtn.disabled = true; saveBtn.textContent = "Enregistrement…";
    try {
      if (pendingBlob) { coverUrl = await store.uploadCover(pendingBlob); photoUrl = coverUrl; }
      const y = parseInt(f.year.value, 10);
      const data = {
        id: existing ? existing.id : slugify(artist, title),
        artist, title,
        year: y > 1000 && y < 3000 ? y : null,
        genre: f.genre.value.trim(),
        label: f.label.value.trim(),
        barcode: f.barcode.value.replace(/\s/g, ""),
        tracks: f.tracks.value.split("\n").map(s => s.replace(/^\s*\d+[\.\)\-]?\s+/, "").trim()).filter(Boolean),
        notes: f.notes.value.trim(),
        cover_url: coverUrl, photo_url: photoUrl,
        tracks_checked: tracksChecked,
        to_identify: f.toIdentify.checked
      };
      if (!editing) { data.added_at = new Date().toISOString(); data.added_by = state.email ? state.email.split("@")[0] : null; }
      await store.upsert(data);
      close(); toast(editing ? "Fiche mise à jour" : "Disque ajouté !"); await refresh();
      if (editing) openDetail(data.id);
    } catch (err) {
      console.error(err);
      saveBtn.disabled = false; saveBtn.textContent = editing ? "Enregistrer" : "Ajouter à la discothèque";
      msg.replaceChildren(el("p", { class: "warn", text: "Enregistrement impossible : " + (err.message || "erreur") }));
    }
  } },
    el("h2", { text: editing ? "Modifier la fiche" : "Ajouter un disque" }),
    el("div", { class: "finder" },
      el("div", { class: "note", style: "margin-top:0", text: editing ? "Compléter automatiquement (facultatif) :" : "Retrouver le disque pour remplir la fiche automatiquement :" }),
      tabs, rowName, rowCode, rowDiscogs, results),
    el("div", { class: "fgrid" },
      el("div", {}, drop, fileIn,
        el("div", { class: "coverbtns" }, officialBtn, photoUrl ? photoBackBtn : null, removeCoverBtn),
        f.coverLink),
      el("div", {},
        dup,
        el("label", { class: "f", text: "Artiste" }), f.artist,
        el("label", { class: "f", text: "Album" }), f.title,
        el("div", { class: "row2" }, el("div", {}, el("label", { class: "f", text: "Année" }), f.year), el("div", {}, el("label", { class: "f", text: "Genre" }), f.genre, datalist)),
        el("div", { class: "row2" }, el("div", {}, el("label", { class: "f", text: "Label" }), f.label), el("div", {}, el("label", { class: "f", text: "Code-barres" }), f.barcode)),
        el("label", { class: "f", text: "Titres (un par ligne)" }), f.tracks,
        el("label", { class: "f", text: "Notes" }), f.notes,
        el("label", { class: "check" }, f.toIdentify, "Disque encore à identifier"),
        msg,
        el("div", { class: "actions" }, saveBtn))));
  setMode("name");
  const close = openModal(form);
  checkDup();
}

/* ---------- remplacer les photos par les pochettes officielles ---------- */
function openCoverTool() {
  const candidates = state.albums.filter(a => !a.to_identify && a.title && a.artist && a.artist !== "?" && !/coverartarchive/.test(a.cover_url || ""));
  const rows = el("div", { class: "results", style: "max-height:55vh" });
  const info = el("p", { class: "note", text: `${candidates.length} disques avec une photo maison. La recherche prend environ ${Math.ceil(candidates.length * 2.4 / 60)} min (MusicBrainz limite à une requête par seconde). Vous validerez ensuite disque par disque.` });
  const startBtn = el("button", { class: "btn primary", onclick: run }, "Chercher les pochettes officielles");
  const applyBtn = el("button", { class: "btn primary hidden", onclick: apply }, "Appliquer la sélection");
  const found = [];
  let stop = false;
  const close = openModal(el("div", { class: "menu" },
    el("h2", { text: "Pochettes officielles" }), info, rows, el("div", { class: "actions" }, startBtn, applyBtn)), true);
  const scrim = $("#layer").lastElementChild;
  new MutationObserver((m, o) => { if (!scrim.isConnected) { stop = true; o.disconnect(); } }).observe($("#layer"), { childList: true });
  async function run() {
    startBtn.disabled = true; startBtn.textContent = "Recherche en cours…";
    let i = 0;
    for (const a of candidates) {
      if (stop) return;
      i++; info.textContent = `Recherche ${i} / ${candidates.length} : ${a.artist} – ${a.title}`;
      let r = null; try { r = await findOfficialCover(a.artist, a.title); } catch {}
      const box = el("input", { type: "checkbox" });
      const mine = coverNode(a, ""); mine.style.cssText = "width:56px;height:56px;object-fit:cover;border-radius:3px;flex:none";
      if (r) { box.checked = true; found.push({ a, url: r.url, box }); }
      rows.append(el("label", { class: "res", style: "cursor:pointer" }, r ? box : el("span", { style: "width:13px" }), mine,
        r ? el("img", { src: r.url, alt: "", style: "width:56px;height:56px" }) : el("div", { class: "noimg", style: "width:56px;height:56px" }),
        el("div", {}, el("div", { class: "rt", text: a.artist + " – " + a.title }), el("div", { class: "rs", text: r ? "Trouvée : " + r.label : "Pas trouvée : votre photo est gardée" }))));
      rows.scrollTop = rows.scrollHeight;
    }
    info.textContent = `${found.length} pochettes trouvées sur ${candidates.length}. Décochez celles qui ne correspondent pas à votre édition, puis appliquez.`;
    startBtn.classList.add("hidden"); applyBtn.classList.remove("hidden");
  }
  async function apply() {
    const chosen = found.filter(x => x.box.checked);
    if (!chosen.length) return close();
    applyBtn.disabled = true; applyBtn.textContent = "Enregistrement…";
    try {
      await store.upsert(chosen.map(({ a, url }) => ({ ...clean(a), photo_url: a.photo_url || a.cover_url, cover_url: url })));
      close(); toast(`${chosen.length} pochettes remplacées`); refresh();
    } catch (e) { applyBtn.disabled = false; applyBtn.textContent = "Appliquer la sélection"; toast("Enregistrement impossible"); }
  }
}

/* ---------- menu ---------- */
function openMenu() {
  const close = openModal(el("div", { class: "menu" },
    el("h2", { text: "Discothèque" }),
    el("button", { class: "btn", onclick: () => { close(); openCoverTool(); } }, "Remplacer mes photos par les pochettes officielles"),
    el("button", { class: "btn", onclick: () => exportJson() }, "Exporter une sauvegarde (JSON)"),
    el("button", { class: "btn", onclick: () => { close(); refresh().then(() => toast("Liste à jour")); } }, "Actualiser"),
    REMOTE && state.email ? el("p", { class: "note", text: "Connecté : " + state.email }) : null,
    REMOTE && state.email ? el("button", { class: "btn danger", onclick: async () => { await sb.auth.signOut(); location.reload(); } }, "Se déconnecter") : null,
    el("p", { class: "note", text: "Infos et pochettes : MusicBrainz, Cover Art Archive et Discogs." })), true);
}
function exportJson() {
  const blob = new Blob([JSON.stringify(state.albums, null, 1)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `discotheque-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
}
async function importSeed() {
  try {
    const seed = await (await fetch("seed.json")).json();
    const now = Date.now();
    await store.upsert(seed.map((a, i) => ({ ...a, photo_url: a.cover_url, added_at: new Date(now - (seed.length - i) * 1000).toISOString(), added_by: null })));
    toast("42 disques importés"); refresh();
  } catch (e) { toast("Import impossible : votre adresse est-elle bien dans la table members ? (" + (e.message || "erreur") + ")"); }
}

/* ---------- connexion (Supabase, e-mail + mot de passe) ---------- */
function showLogin() {
  $("header").classList.add("hidden");
  const email = el("input", { class: "in", type: "email", placeholder: "votre@adresse.fr", autocomplete: "username" });
  const pass = el("input", { class: "in", type: "password", placeholder: "Mot de passe", autocomplete: "current-password" });
  const msg = el("p", { class: "note" });
  const btn = el("button", { class: "btn primary", type: "submit" }, "Se connecter");
  const box = el("form", { class: "login", onsubmit: async e => {
    e.preventDefault(); btn.disabled = true; msg.textContent = "";
    try {
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      if (error) throw error;
      location.reload();
    } catch (err) {
      msg.textContent = /invalid/i.test(err.message || "") ? "Adresse ou mot de passe incorrect." : "Erreur : " + (err.message || err);
    }
    btn.disabled = false;
  } }, el("h2", { text: "Discothèque" }), el("p", { class: "note", text: "Connectez-vous pour retrouver la discothèque partagée. La connexion est mémorisée sur cet appareil." }), email, pass, btn, msg);
  $("main").replaceChildren(box);
}

/* ---------- démarrage ---------- */
let qTimer;
$("#q").addEventListener("input", e => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value; render(); }, 120); });
$("#artistSel").addEventListener("change", e => { state.artist = e.target.value; render(); });
$("#sortSel").addEventListener("change", e => { state.sort = e.target.value; try { localStorage.setItem("disco-sort", state.sort); } catch {} render(); });
try { const s = localStorage.getItem("disco-sort"); if (s) { state.sort = s; $("#sortSel").value = s; } } catch {}
$("#addBtn").addEventListener("click", () => openForm(null));
$("#menuBtn").addEventListener("click", openMenu);
document.addEventListener("keydown", e => {
  if (e.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !$("#layer").children.length) { e.preventDefault(); $("#q").focus(); }
});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

(async () => {
  const cached = readCache();
  if (cached && cached.albums) { state.albums = cached.albums; render(); }
  if (REMOTE) {
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      if (!navigator.onLine && cached) { setBanner("Hors connexion : dernière liste enregistrée sur cet appareil."); return; }
      return showLogin();
    }
    state.email = data.session.user.email || "";
    store.subscribe(() => refresh());
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
  }
  await refresh();
})();
