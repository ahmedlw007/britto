import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, deleteUser } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { mountAurora } from "./aurora.js";

/* Background: change these values to restyle the aurora. */
const AURORA = { speed: 0.6, scale: 1.5, brightness: 1, color1: "#f7f7f7", color2: "#e100ff", bandHeight: 0.5, bandSpread: 1, enableMouseInteraction: true, mouseInfluence: 0.25, spectrum: 1, colorSpeed: 1, noiseFrequency: 2.5, noiseAmplitude: 1, tilt: 0, octaveDecay: 0.1, layerOffset: 0, clickPulse: true, intro: true };
try {
  const dark = matchMedia("(prefers-color-scheme:dark)");
  const aurora = mountAurora(document.getElementById("aurora"), { ...AURORA, lightMode: !dark.matches });
  dark.addEventListener("change", e => aurora.set({ light: !e.matches }));
} catch (e) { console.warn("Aurora background unavailable", e); }

const fb = initializeApp(firebaseConfig), auth = getAuth(fb), db = getFirestore(fb);
const DOMAIN = "@britto.local";
const FIELDS = ["name", "nick", "sex", "gen", "f", "m", "s", "fn", "mn", "dob", "bg", "tel", "late", "dod", "bio"];
/* Dates: time since a date, and whether today is its anniversary (29 Feb falls on 28 Feb in other years). */
const asDate = s => { const a = String(s || "").split("-").map(Number); return a.length === 3 && a[0] ? new Date(a[0], a[1] - 1, a[2]) : null; };
function since(s) {
  const a = asDate(s), n = new Date(); if (!a || a > n) return "";
  let m = (n.getFullYear() - a.getFullYear()) * 12 + n.getMonth() - a.getMonth(); if (n.getDate() < a.getDate()) m--;
  const y = Math.floor(m / 12), mo = m % 12, out = [];
  if (y) out.push(y + (y > 1 ? " years" : " year")); if (mo) out.push(mo + (mo > 1 ? " months" : " month"));
  return out.length ? out.join(" ") : "less than a month";
}
function isAnniv(s) {
  const a = asDate(s), n = new Date(); if (!a) return false;
  const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  let m = a.getMonth(), d = a.getDate(); if (m === 1 && d === 29 && !leap(n.getFullYear())) d = 28;
  return n.getMonth() === m && n.getDate() === d && n.getFullYear() > a.getFullYear();
}
const yearsSince = s => { const a = asDate(s); return a ? new Date().getFullYear() - a.getFullYear() : 0; };
const STAGES = ["Childhood", "Teenage", "Youth", "Adulthood", "Later years", "Recent"];
const MAXPH = 5;
/* Photos: each item keeps the full photo, a square face crop, and an optional time tag (stage and year). */
const normPhotos = d => {
  if (!d) return [];
  if (Array.isArray(d.items)) return d.items.filter(x => x && x.full);
  return (d.ph || []).map((src, i) => src ? { full: src, face: "", stage: ["Childhood", "Youth", "Recent"][i], year: "" } : null).filter(Boolean);
};
const profileIdx = list => { let r = -1; list.forEach((x, k) => { if (x.stage === "Recent") r = k; }); return r >= 0 ? r : list.length - 1; };
const phLabel = (list, k) => { const x = list[k]; return (x.stage || (k === list.length - 1 ? "Recent" : "Photo")) + (x.year ? " · " + x.year : ""); };
const faceOf = x => x.face || x.full;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const S = { linkReqs: [], myLink: null, updates: [], updMine: [], updPend: [], people: [], subs: [], pendUsers: [], users: [], user: null, sel: null, open: {}, edit: null, ph: [], phId: null, phFor: "modal", tab: "subs", cache: {}, unsub: [], unsubMe: null, registering: false, first: true, tempPw: {}, delArm: false };

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mobile = () => matchMedia("(max-width:760px)").matches;
const P = id => id ? S.people.find(p => p.id === id) : null;
const A = P;
const isAdmin = () => S.user && S.user.role === "admin";
const fmt = d => { if (!d) return "Not added"; const a = d.split("-"); return +a[2] + " " + MON[a[1] - 1] + " " + a[0]; };
const nm = id => A(id) ? shown(A(id)) : "Not added yet";
const pn = (id, t) => A(id) ? shown(A(id)) : t ? t + " (not in the tree)" : "Not added yet";
const latest = list => list && list.length ? faceOf(list[profileIdx(list)]) : "";
const kidsOf = (a, b) => S.people.filter(p => [p.f, p.m].some(x => x && (x === a.id || (b && x === b.id)))).sort((x, y) => (x.dob || "9").localeCompare(y.dob || "9") || String(x.name).localeCompare(String(y.name)));
const byDob = (x, y) => (x.dob || "9").localeCompare(y.dob || "9") || String(x.name).localeCompare(String(y.name));
const sibsOf = (f, m, self) => S.people.filter(p => p.id !== self && ((f && p.f === f) || (m && p.m === m))).sort(byDob);
const hasPar = p => !!(A(p.f) || A(p.m));
const partners = p => { const r = []; if (A(p.s)) r.push(A(p.s)); S.people.forEach(k => { const o = k.f === p.id ? A(k.m) : k.m === p.id ? A(k.f) : null; if (o && !r.includes(o)) r.push(o); }); return r; };
const outside = p => !hasPar(p) && partners(p).some(hasPar);
const GEN_BN = ["প্রথম", "দ্বিতীয়", "তৃতীয়", "চতুর্থ", "পঞ্চম", "ষষ্ঠ", "সপ্তম", "অষ্টম", "নবম", "দশম", "একাদশ", "দ্বাদশ", "ত্রয়োদশ", "চতুর্দশ", "পঞ্চদশ", "ষোড়শ", "সপ্তদশ", "অষ্টাদশ", "ঊনবিংশ", "বিংশ"];
const bnNum = n => String(n).replace(/\d/g, d => "০১২৩৪৫৬৭৮৯"[d]);
const genName = g => (GEN_BN[g - 1] || bnNum(g) + "তম") + " প্রজন্ম";
const arrow = o => o ? "▴" : "▾";
const maxGen = () => S.people.length ? Math.max(...S.people.map(p => p.gen)) : 1;
const normPhone = v => { let d = String(v).replace(/\D/g, ""); if (d.startsWith("880")) d = d.slice(2); return d; };
const pick = o => { const r = {}; FIELDS.forEach(k => r[k] = o[k] === undefined ? "" : o[k]); r.late = !!o.late; r.gen = +o.gen || 1; return r; };
let tt; const toast = m => { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, 4500); };
const fail = e => { console.error(e); toast(e && e.code === "permission-denied" ? "You do not have permission to do that." : (e && e.message) || "Something went wrong."); };
async function api(action, body) {
  const t = await auth.currentUser.getIdToken();
  const r = await fetch("/api/admin", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + t }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "The server step failed. Check the Vercel setup.");
  return j;
}

/* ---------- images ---------- */
function scale(src, max, q, square) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement("canvas");
      if (square) { const s = Math.min(im.width, im.height); c.width = c.height = max; c.getContext("2d").drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, max, max); }
      else { const k = Math.min(1, max / Math.max(im.width, im.height)); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); }
      res(c.toDataURL("image/jpeg", q));
    };
    im.onerror = () => rej(new Error("That file could not be read as a photo."));
    im.src = src;
  });
}
const makeThumb = async list => { const l = latest(list); return l ? scale(l, 128, 0.72, true) : ""; };
/* Keep a member's photos under Firestore's 1 MB document limit. */
async function fitPhotos(items) {
  if (JSON.stringify(items).length < 880000) return items;
  const out = []; for (const x of items) out.push({ ...x, full: await scale(x.full, 560, 0.66) }); return out;
}
function readPhoto(file) {
  if (S.ph.length >= MAXPH) { toast("You can add up to " + MAXPH + " photos."); return; }
  const r = new FileReader();
  r.onload = async () => { try { openEditor(await scale(r.result, 1600, 0.9), -1, "crop"); } catch (e) { fail(e); } };
  r.readAsDataURL(file);
}
async function loadPhotos(id) {
  if (S.cache[id]) return S.cache[id];
  try { const d = await getDoc(doc(db, "photos", id)); S.cache[id] = d.exists() ? normPhotos(d.data()) : []; } catch (e) { S.cache[id] = []; }
  return S.cache[id];
}

/* ---------- screens ---------- */
function show(box) {
  ["loadBox", "loginForm", "regForm", "pendBox"].forEach(id => $("#" + id).hidden = id !== box);
  $("#login").hidden = !box; $("#app").hidden = !!box;
}
function stopData() { S.unsub.forEach(u => u()); S.unsub = []; S.updates = []; S.updMine = []; S.updPend = []; S.people = []; S.subs = []; S.pendUsers = []; S.first = true; S.cache = {}; }
function startData() {
  if (S.unsub.length) return;
  const updQ = (key, q) => S.unsub.push(onSnapshot(q, snap => {
    S[key] = snap.docs.map(d => { const x = d.data({ serverTimestamps: "estimate" }); return { id: d.id, ...x, at: x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : Date.now() }; }).sort((a, b) => b.at - a.at);
    if (key === "updates") S.updates = S.updates.slice(0, 100);
    renderBadge(); renderHead(); renderSide(); renderPins(); if ($("#pinM").classList.contains("open")) renderPinList();
    if ($("#updM").classList.contains("open")) { markSeen(); renderUpdates(); }
    if ($("#apprM").classList.contains("open") && S.tab === "upd") renderAdmin();
  }, fail));
  S.unsub.push(onSnapshot(isAdmin() ? collection(db, "links") : query(collection(db, "links"), where("uid", "==", S.user.uid)), q => {
    const all = q.docs.map(d => ({ id: d.id, ...d.data() }));
    S.linkReqs = isAdmin() ? all : []; S.myLink = all.find(x => x.uid === S.user.uid) || null;
    renderHead(); renderSide(); renderProf(); if ($("#apprM").classList.contains("open") && S.tab === "users") renderAdmin();
  }, fail));
  updQ("updates", query(collection(db, "updates"), where("status", "==", "ok")));
  updQ("updMine", query(collection(db, "updates"), where("by", "==", S.user.uid), where("status", "==", "pending")));
  if (isAdmin()) updQ("updPend", query(collection(db, "updates"), where("status", "==", "pending")));
  S.unsub.push(onSnapshot(collection(db, "members"), q => {
    S.people = q.docs.map(d => { const x = { id: d.id, ...d.data() }; x.full = x.name || ""; x.name = x.name || x.nick || ""; return x; });
    if (S.first) { S.first = false; if (!mobile()) S.people.forEach(p => S.open[p.id] = 1); }
    if (S.sel && !P(S.sel)) S.sel = null;
    render();
  }, fail));
  const sq = isAdmin() ? collection(db, "submissions") : query(collection(db, "submissions"), where("by", "==", S.user.uid));
  S.unsub.push(onSnapshot(sq, q => { S.subs = q.docs.map(d => ({ id: d.id, ...d.data() })); renderHead(); if ($("#apprM").classList.contains("open")) renderAdmin(); }, fail));
  if (isAdmin()) S.unsub.push(onSnapshot(query(collection(db, "users"), where("role", "==", "pending")), q => { S.pendUsers = q.docs.map(d => ({ uid: d.id, ...d.data() })); renderHead(); }, fail));
}
function watchMe(user) {
  if (S.unsubMe) S.unsubMe();
  S.unsubMe = onSnapshot(doc(db, "users", user.uid), d => {
    if (!d.exists()) { if (S.registering) return; stopData(); S.user = null; signOut(auth); $("#lerr").textContent = "This account is not registered or was removed. Ask an admin."; return; }
    const prev = S.user && S.user.role, u = { uid: user.uid, ...d.data() };
    S.user = u;
    if (u.role === "pending") { stopData(); show("pendBox"); return; }
    if (prev && prev !== u.role) stopData();
    show(null); startData(); render();
  }, fail);
}
onAuthStateChanged(auth, user => {
  if (user) { if (!S.registering) watchMe(user); }
  else { if (S.unsubMe) { S.unsubMe(); S.unsubMe = null; } stopData(); S.user = null; if (!S.registering) show("loginForm"); }
});

/* ---------- tree ---------- */
function shown(p) { return p.nick || p.name; }
/* For pickers: the nickname, plus the full name when two people share that nickname. */
function pickLabel(p) { const n = shown(p), dup = S.people.some(q => q.id !== p.id && shown(q) === n); return (dup && p.full && p.full !== n ? n + " · " + p.full : n) + " (" + genName(p.gen) + ")"; }
const initials = s => String(s).split(" ").filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const relOf = p => hasPar(p) ? (p.sex === "F" ? "Daughter" : "Son") : "";
function pill(p, rel) {
  const bday = !p.late && isAnniv(p.dob), ann = p.late && isAnniv(p.dod), ago = p.late ? since(p.dod) : "";
  const tip = p.late ? (p.dod ? (ago ? ago + " ago" : "Date of death not added") : "Date of death not added") : "";
  return `<button data-gen="${p.gen}" class="p${outside(p) ? " wed" : " kin"}${p.id === S.sel ? " on" : ""}${p.late ? " late" : ""}${bday ? " bday" : ""}" data-act="sel" data-id="${p.id}" aria-label="${esc(shown(p))}${rel ? ", " + rel : ""}${p.isAdmin ? ", admin" : ""}${p.late ? ", late" + (ago ? ", " + ago + " ago" : "") : ""}${bday ? ", birthday today" : ""}${ann ? ", death anniversary today" : ""}">${p.isAdmin ? '<span class="ab" aria-hidden="true">A</span>' : ""}${p.late ? `<span class="lb" aria-hidden="true" data-tip="${esc(tip)}">L</span>` : ""}${ann ? `<span class="rb" aria-hidden="true"><svg width="12" height="14" viewBox="0 0 24 28" aria-hidden="true"><path d="M12 14.5C6.2 8.6 6.8 2 12 2s5.8 6.6 0 12.5" fill="none" stroke="#111" stroke-width="3.6" stroke-linejoin="round"/><path d="M12.6 13.6L19.8 25.6l-2.9 1.4-6.9-11.7z" fill="#111"/><path d="M11.4 13.6L4.2 25.6l2.9 1.4 6.9-11.7z" fill="#2a2a2a"/></svg>${yearsSince(p.dod)} ${yearsSince(p.dod) > 1 ? "yrs" : "yr"}</span>` : ""}${rel == null ? "" : `<span class="rel">${rel || "&nbsp;"}</span>`}<span class="pf">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : esc(initials(shown(p)))}</span><b>${esc(shown(p))}</b><span class="yr">${p.dob ? p.dob.slice(0, 4) : "Year ?"}</span></button>`;
}
function unit(id, seen) {
  const a = A(id); if (!a || seen[id]) return ""; seen[id] = 1; const b = A(a.s) || partners(a).find(x => !seen[x.id] && outside(x)); if (b) seen[b.id] = 1; const k = kidsOf(a, b), o = !!S.open[id];
  return `<li${o && k.length ? ' class="wide"' : ""}><div class="cp${b || k.length ? " bx" : ""}"><div class="u">${pill(a, relOf(a))}${b ? pill(b, "Married to") : ""}</div>` + (k.length ? `<button class="tg" data-act="tog" data-id="${id}" aria-expanded="${o}" aria-label="${o ? "Hide" : "Show"} ${k.length} ${k.length > 1 ? "children" : "child"}">${k.length} ${k.length > 1 ? "children" : "child"} ${arrow(o)}</button></div>` + (o ? `<ul${k.length > 2 ? ' class="g2"' : ""}>${k.map(c => unit(c.id, seen)).join("")}</ul>` : "") : "</div>") + `</li>`;
}
function blank(root, html) {
  for (let k = root.gen - 1; k >= 1; k--) {
    const key = "ph:" + root.id + ":" + k, o = S.open[key] !== false;
    html = `<li><div class="cp bx"><div class="u"><div class="p blank" data-gen="${k}"><span class="pf"></span><b>Not added yet</b><span class="yr">${genName(k)}</span></div></div><button class="tg" data-act="tog" data-id="${key}" aria-expanded="${o}" aria-label="${o ? "Hide" : "Show"} next generation">Next generation ${arrow(o)}</button></div>${o ? `<ul>${html}</ul>` : ""}</li>`;
  }
  return html;
}
function renderTree() {
  if (!S.people.length) { $("#tree").innerHTML = `<p class="mut">The tree is empty. Use Add member to enter the first person, in whichever generation they belong to.</p>`; return; }
  const seen = {};
  const roots = S.people.filter(p => !hasPar(p) && !outside(p)).sort((x, y) => x.gen - y.gen || byDob(x, y));
  $("#tree").innerHTML = `<ul>${roots.map(r => { const h = unit(r.id, seen); return h ? blank(r, h) : ""; }).join("")}</ul>`;
  requestAnimationFrame(alignGens);
}
/* Desktop: line each generation label up with the first card of that generation. Labels of collapsed generations hide. */
function alignGens() {
  const col = $("#genCol"); if (!col || getComputedStyle(col).display === "none") return;
  const base = col.getBoundingClientRect().top, z = parseFloat(document.querySelector(".tw").style.zoom) || 1;
  col.querySelectorAll(".gen").forEach(el => {
    const cards = [...document.querySelectorAll(`#tree .p[data-gen="${el.dataset.g}"]`)];
    if (cards.length) {
      const r = cards.map(c => c.getBoundingClientRect()), top = Math.min(...r.map(x => x.top)) - base;
      el.hidden = false; el.style.top = top / z + "px"; el.style.height = r[0].height / z + "px";
    } else el.hidden = true;
  });
}
addEventListener("resize", () => requestAnimationFrame(alignGens));
if (document.fonts) document.fonts.ready.then(() => alignGens());
function renderGens() {
  const gs = S.people.length ? Array.from({ length: maxGen() }, (_, i) => i + 1) : [];
  const h = gs.map(g => { const ps = S.people.filter(p => p.gen === g && !outside(p)), l = ps.filter(p => p.late).length; return `<button class="gen" data-act="genPop" data-g="${g}" aria-label="Show members of ${genName(g)}"><b>${genName(g)}</b><span>Members <i>${ps.length}</i> · Late <i>${l}</i></span></button>`; }).join("");
  $("#gens").innerHTML = h; $("#genCol").innerHTML = h;
}
const chip = (role, id) => A(id) ? `<button class="c" data-act="sel" data-id="${id}"><span>${role}</span><b>${esc(shown(A(id)))}${A(id).late ? " (late)" : ""}</b></button>` : `<div class="c"><span>${role}</span><b>Not added yet</b></div>`;
const pchip = (role, id, t) => !A(id) && t ? `<div class="c"><span>${role} · not in the tree</span><b>${esc(t)}</b></div>` : chip(role, id);
function renderProf() {
  const el = $("#prof"), p = A(S.sel);
  if (!p) { el.classList.remove("open"); el.innerHTML = ""; return; }
  const sibs = sibsOf(p.f, p.m, p.id), kids = kidsOf(p, A(p.s)), ph = S.cache[p.id] || [], face = latest(ph) || p.thumb;
  el.innerHTML = `<div class="pbox"><div class="sbx"><span class="hd" style="margin:0">Member details</span><button class="ib" id="profClose" data-act="closeProf" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
<div><div class="hd">Parents</div><div class="chips">${pchip("Father", p.f, p.fn)}${pchip("Mother", p.m, p.mn)}</div></div>
<div class="card me">${dotsMenu(p)}<div style="display:flex;gap:12px;align-items:center;padding-right:44px">${face ? `<button class="av zb" data-act="zoom" data-id="${p.id}" data-i="-1" aria-label="Enlarge photo of ${esc(shown(p))}"><img src="${esc(face)}" alt=""></button>` : `<div class="av">${esc(initials(shown(p)))}</div>`}
<div style="min-width:0"><div style="font-size:11.5px;font-weight:600;color:var(--ac)">${genName(p.gen)}</div><h2 style="font-size:19px;overflow-wrap:anywhere">${esc(shown(p))} ${p.isAdmin ? '<span class="atag">Admin</span>' : ""} ${p.late ? '<span class="tag">Late</span>' : ""}</h2></div></div>
${p.bio ? `<div class="bio${outside(p) ? " wed" : ""}"><p>${esc(p.bio)}</p></div>` : ""}
<div><div class="row"><span>Full name</span><span>${esc(p.full || "Not added")}</span></div><div class="row"><span>Father</span><span>${esc(pn(p.f, p.fn))}</span></div><div class="row"><span>Mother</span><span>${esc(pn(p.m, p.mn))}</span></div>
<div class="row"><span>Date of birth</span><span>${fmt(p.dob)}${isAnniv(p.dob) && !p.late ? " · Birthday today" : ""}</span></div>${p.late ? `<div class="row"><span>Date of death</span><span>${p.dod ? fmt(p.dod) + (since(p.dod) ? " · " + since(p.dod) + " ago" : "") : "Not added"}</span></div>` : ""}<div class="row"><span>Blood group</span><span>${esc(p.bg || "Unknown")}</span></div>
<div class="row"><span>Contact no.</span><span>${esc(p.tel || "Not added")}</span></div></div>
<div class="stg">${ph.map((x, k) => `<figure><button class="ph zb" data-act="zoom" data-id="${p.id}" data-i="${k}" aria-label="Open full photo: ${esc(phLabel(ph, k))}"><img src="${esc(faceOf(x))}" alt=""></button>${esc(phLabel(ph, k))}</figure>`).join("")}</div>
${linkNote(p)}</div>
<div><div class="hd">Spouse and siblings</div><div class="chips">${chip("Spouse", p.s)}${sibs.map(s => chip("Sibling", s.id)).join("")}</div>
${A(p.s) ? "" : `<button class="btn" style="margin-top:8px;width:100%" data-act="addSpouse" data-id="${p.id}">+ Add spouse</button>`}
<button class="btn" style="margin-top:8px;width:100%" data-act="addSibling" data-id="${p.id}">+ Add sibling</button></div>
<div><div class="hd">Children</div><div class="chips">${kids.map(k => chip("Child", k.id)).join("")}</div>
<button class="btn" style="margin-top:8px;width:100%" data-act="addChild" data-id="${p.id}">+ Add child</button></div></div>`;
  el.classList.add("open");
  if (!S.cache[p.id]) loadPhotos(p.id).then(a => { if (S.sel === p.id && a.length) renderProf(); });
}
function renderHead() {
  if (!S.user) return;
  const myM = S.people.find(p => p.acct === S.user.uid) || memberFor(S.user.phone, S.user.name);
  $("#who").textContent = "Signed in as " + (myM ? shown(myM) : S.user.name || S.user.phone) + " (" + S.user.role + ")";
  const b = $("#apprBtn"); b.hidden = !isAdmin(); b.textContent = "Admin (" + adminCount() + ")";
  const n = $("#note"); n.hidden = isAdmin() || !S.subs.length; n.textContent = S.subs.length + " of your additions are waiting for admin approval and are not in the tree yet.";
}
function render() { if (!S.user || S.user.role === "pending") return; renderHead(); renderGens(); renderTree(); renderProf(); renderSide(); renderPins(); applyZoom(); }

/* ---------- desktop zoom ---------- */
S.zoom = (() => { try { return +localStorage.getItem("britto-zoom") || 1; } catch (e) { return 1; } })();
function applyZoom() {
  const z = mobile() ? 1 : S.zoom, tw = document.querySelector(".tw"); if (!tw) return;
  tw.style.zoom = z; $("#zoomLbl").textContent = Math.round(z * 100) + "%";
  requestAnimationFrame(alignGens);
}
function setZoom(z) { S.zoom = Math.min(2, Math.max(0.3, Math.round(z * 100) / 100)); try { localStorage.setItem("britto-zoom", String(S.zoom)); } catch (e) {} applyZoom(); }
function fitZoom() {
  const tw = document.querySelector(".tw"), card = $("#treeCard"); tw.style.zoom = 1;
  const avail = card.clientWidth - 48, need = tw.scrollWidth;
  setZoom(need > 0 ? Math.min(1.5, avail / need) : 1);
}
$("#treeCard").addEventListener("wheel", e => { if (!e.ctrlKey || mobile()) return; e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
$("#prof").addEventListener("click", e => { if (e.target.id === "prof") ACT.closeProf(); });
addEventListener("keydown", e => {
  if (S.lb) { if (e.key === "Escape") closeLb(); else if (e.key === "ArrowLeft") ACT.zoomPrev(); else if (e.key === "ArrowRight") ACT.zoomNext(); return; }
  if (e.key !== "Escape") return;
  if (document.querySelector(".dm:not([hidden])")) { closeDots(); return; }
  const m = [...document.querySelectorAll(".modal.open")].pop();
  if (m) m.classList.remove("open"); else if ($("#prof").classList.contains("open")) ACT.closeProf(); else menu(false);
});

/* ---------- mobile sidebar ---------- */
function renderSide() {
  if (!S.user) return;
  const u = S.user, linked = S.people.find(p => p.acct === u.uid), me = linked || memberFor(u.phone, u.name), face = me && me.thumb;
  $("#sbMe").innerHTML = `<div class="av">${face ? `<img src="${esc(face)}" alt="">` : esc(initials(u.name || u.phone || "?"))}</div><div><b>${esc(me ? shown(me) : u.name || "No name")}</b><span>${esc(u.phone || "")} · ${esc(u.role)}${me ? " · " + genName(me.gen) : ""}</span>${linked ? "" : `<span style="display:block;margin-top:4px">${S.myLink ? "Your link to the tree is waiting for approval." : "Not linked to the tree yet. Open your own tile and tap This is me."}</span>`}</div>`;
  const a = $("#sbAdmin"); a.hidden = !isAdmin(); a.textContent = "Admin actions (" + adminCount() + ")";
  const gs = S.people.length ? Array.from({ length: maxGen() }, (_, i) => i + 1).filter(g => S.people.some(p => p.gen === g)) : [];
  $("#sbGens").innerHTML = gs.map(g => {
    const born = S.people.filter(p => p.gen === g && !outside(p));
    return `<div class="sbg"><button class="sbgh" data-act="genPop" data-g="${g}"><span><b>${genName(g)}</b><small>Members ${born.length} · Late ${born.filter(p => p.late).length}</small></span><span aria-hidden="true">›</span></button></div>`;
  }).join("");
}
function menu(open) { $("#sb").classList.toggle("open", open); $("#sbOv").classList.toggle("open", open); $("#menuBtn").setAttribute("aria-expanded", open); }

/* ---------- updates ---------- */
const seenKey = () => "britto-upd-seen-" + (S.user ? S.user.uid : "");
function lastSeen() { try { return +localStorage.getItem(seenKey()) || 0; } catch (e) { return 0; } }
function markSeen() { try { localStorage.setItem(seenKey(), String(Date.now())); } catch (e) {} renderBadge(); }
function renderBadge() {
  const n = S.updates.filter(x => x.at > lastSeen() && x.by !== (S.user && S.user.uid)).length, b = $("#updBadge");
  b.hidden = !n; b.textContent = n > 9 ? "9+" : String(n);
}
function when(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "Just now"; if (m < 60) return m + " min ago"; if (m < 1440) return Math.round(m / 60) + " h ago";
  const d = new Date(ms); return d.getDate() + " " + MON[d.getMonth()] + " " + d.getFullYear();
}
const adminCount = () => S.subs.length + S.pendUsers.length + S.updPend.length + S.linkReqs.length;
const updCard = (x, extra) => `<div class="upd"><div class="h"><b>${esc(sender(x).name)}</b><span>${when(x.at)}</span></div><p>${esc(x.text)}</p>${extra}</div>`;
function pendUpdHtml() {
  return S.updPend.length ? S.updPend.map(x => updCard(x, `<div class="two"><button class="btn" data-act="rejectUpd" data-id="${x.id}">Reject</button><button class="btn pri" data-act="approveUpd" data-id="${x.id}">Approve</button></div>`)).join("") : `<p class="mut">No updates are waiting for approval.</p>`;
}
function openGen(g) {
  const list = S.people.filter(p => p.gen === g && !outside(p)).sort(byDob), n = list.length;
  const cols = mobile() ? 2 : Math.min(6, Math.max(2, Math.ceil(Math.sqrt(n))));
  $("#genT").textContent = genName(g); $("#genC").textContent = "Members " + n + " · Late " + list.filter(p => p.late).length;
  const gr = $("#genGrid"); gr.style.setProperty("--gc", cols);
  gr.innerHTML = list.map(p => pill(p, relOf(p))).join("") || `<p class="mut">No one has been added to this generation yet.</p>`;
  $("#genSheet").style.maxWidth = mobile() ? "" : Math.max(500, cols * 132 + 40) + "px";
  $("#genM").classList.add("open");
}
/* Find the tree member behind an account: by contact number first, then by matching name. */
const normName = v => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
function memberFor(phone, name) {
  const byTel = phone ? S.people.find(p => p.tel && normPhone(p.tel) === phone) : null;
  if (byTel) return byTel;
  const n = normName(name); if (!n) return null;
  const hits = S.people.filter(p => normName(p.name) === n || normName(p.nick) === n);
  return hits.length === 1 ? hits[0] : null;
}
const sender = x => { const m = S.people.find(p => p.acct && p.acct === x.by) || memberFor(x.byPhone, x.byName); return { name: m ? shown(m) : (x.byName || "Family member"), img: m && m.thumb }; };
/* ---------- account to member links ---------- */
async function linkAccount(uid, memberId, role) {
  const b = writeBatch(db), old = S.people.find(p => p.acct === uid);
  if (old && old.id !== memberId) b.update(doc(db, "members", old.id), { acct: "", isAdmin: false });
  if (memberId) {
    const tgt = P(memberId);
    if (tgt.acct && tgt.acct !== uid) b.update(doc(db, "users", tgt.acct), { memberId: "" });
    b.update(doc(db, "members", memberId), { acct: uid, isAdmin: role === "admin" });
  }
  b.update(doc(db, "users", uid), { memberId: memberId || "" });
  await b.commit();
  const u = S.users.find(x => x.uid === uid); if (u) u.memberId = memberId || "";
}
function linkOpts(sel) {
  return `<option value="">Not linked</option>` + S.people.slice().sort((a, b) => shown(a).localeCompare(shown(b))).map(p => `<option value="${p.id}"${p.id === sel ? " selected" : ""}>${esc(pickLabel(p))}</option>`).join("");
}
const canClaim = p => !S.people.some(x => x.acct === S.user.uid) && !S.myLink && !p.acct;
function linkNote(p) {
  return S.myLink && S.myLink.memberId === p.id && !S.people.some(x => x.acct === S.user.uid) ? `<p class="mut" style="font-size:12.5px">Your request to link your account to this profile is waiting for admin approval.</p><button class="btn" data-act="cancelLink">Cancel request</button>` : "";
}
/* Three-dot menu on the details card: everything you can do to this profile. */
function dotsMenu(p) {
  const mine = p.acct === S.user.uid, items = [];
  if (isAdmin()) items.push(`<button role="menuitem" data-act="edit" data-id="${p.id}">Edit details</button>`);
  if (mine || isAdmin()) items.push(`<button role="menuitem" data-act="bio" data-id="${p.id}">${p.bio ? (mine ? "Edit your bio" : "Edit bio") : (mine ? "Add your bio" : "Add bio")}</button>`);
  items.push(`<button role="menuitem" data-act="photos" data-id="${p.id}">Add or change photos</button>`);
  if (canClaim(p)) items.push(`<button role="menuitem" data-act="thisIsMe" data-id="${p.id}">This is me</button>`);
  return `<div class="dots"><button class="ib dbtn" data-act="dots" aria-label="More options for ${esc(shown(p))}" aria-haspopup="menu" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></button><div class="dm" role="menu" hidden>${items.join("")}</div></div>`;
}
async function saveBio(text) {
  try { await updateDoc(doc(db, "members", S.bioId), { bio: text }); $("#bioDlg").classList.remove("open"); toast(text ? "Bio saved." : "Bio removed."); }
  catch (e) { $("#bioErr").textContent = e && e.code === "permission-denied" ? "You can only change the bio of your own linked profile." : (e.message || "Something went wrong."); }
}
$("#bioForm").addEventListener("submit", e => { e.preventDefault(); saveBio($("#bioText").value.trim().slice(0, 300)); });
$("#bioText").addEventListener("input", () => { $("#bioCount").textContent = $("#bioText").value.length + " / 300"; });
function closeDots() { document.querySelectorAll(".dm").forEach(m => { m.hidden = true; m.previousElementSibling.setAttribute("aria-expanded", "false"); }); }
document.addEventListener("click", e => { if (!e.target.closest(".dots") || e.target.closest(".dm [data-act]")) closeDots(); }, true);
/* Photo viewer: enlarged photo with a close button, and arrows when a person has more than one. */
function openViewer(list, at, name, back) {
  list = list.filter(x => x.src); if (!list.length) return;
  S.lb = { list, at: Math.min(Math.max(0, at), list.length - 1), name, back }; showLb();
  $("#lb").hidden = false; $(".lbx").focus();
}
function showLb() {
  const l = S.lb, x = l.list[l.at], many = l.list.length > 1;
  $("#lbImg").src = x.src; $("#lbImg").alt = x.cap + " photo of " + l.name;
  $("#lbCap").textContent = l.name + " · " + x.cap + (many ? " (" + (l.at + 1) + " of " + l.list.length + ")" : "");
  document.querySelectorAll(".lbn").forEach(b => b.hidden = !many);
}
function closeLb() { if (!S.lb) return; const back = S.lb.back; S.lb = null; $("#lb").hidden = true; $("#lbImg").removeAttribute("src"); if (back && document.contains(back)) back.focus(); }
$("#lb").addEventListener("click", e => { if (e.target.id === "lb" || e.target.tagName === "FIGURE") closeLb(); });
function ask(title, body, label, fn) { $("#confT").textContent = title; $("#confB").textContent = body; $("#confYes").textContent = label; S.confFn = fn; $("#confDlg").classList.add("open"); $("#confYes").focus(); }

/* ---------- pinned updates ---------- */
const pinnedList = () => S.updates.filter(x => x.pinned && (!x.pinUntil || x.pinUntil > Date.now())).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
const pinNote = x => x.pinUntil ? "Pinned until " + fmtMs(x.pinUntil) : "Pinned until unpinned";
function fmtMs(ms) { const d = new Date(ms); return d.getDate() + " " + MON[d.getMonth()] + " " + d.getFullYear(); }
function renderPins() {
  const list = pinnedList(), box = $("#pinBox"); if (!box) return;
  box.hidden = !list.length; document.querySelector(".tbar").classList.toggle("nopin", !list.length);
  if (!list.length) return;
  const x = list[0], c = $("#pinCnt"), more = $("#pinMore");
  const who = sender(x); $("#pinBy").innerHTML = `<span class="pa">${who.img ? `<img src="${esc(who.img)}" alt="">` : esc(initials(who.name))}</span><b>${esc(who.name)}</b>`; $("#pinText").textContent = x.text;
  c.hidden = list.length < 2; c.textContent = String(list.length);
  box.setAttribute("aria-label", list.length > 1 ? list.length + " pinned updates. Open to read them all." : "Pinned update. Open to read it.");
  requestAnimationFrame(() => { const t = $("#pinText"); more.hidden = !(t.scrollHeight > t.clientHeight + 1 || list.length > 1); more.textContent = list.length > 1 && !(t.scrollHeight > t.clientHeight + 1) ? "See all" : "See more"; });
}
function renderPinList() {
  $("#pinList").innerHTML = pinnedList().map(x => updCard(x, `<span class="mut" style="font-size:12px">${pinNote(x)}</span>${isAdmin() ? `<button class="btn x" data-act="unpin" data-id="${x.id}">Unpin</button>` : ""}`)).join("") || `<p class="mut">Nothing is pinned right now.</p>`;
}
setInterval(renderPins, 60000);

function renderUpdates() {
  const mine = S.updMine.map(x => updCard(x, `<span class="tag" style="align-self:flex-start">Waiting for admin approval</span><button class="btn x" data-act="delUpd" data-id="${x.id}">Withdraw</button>`)).join("");
  const pend = isAdmin() && S.updPend.length ? `<div class="hd">Waiting for your approval</div>` + pendUpdHtml() + `<div class="hd">Published</div>` : "";
  const live = x => x.pinned && (!x.pinUntil || x.pinUntil > Date.now());
  const ok = S.updates.length ? S.updates.map(x => updCard(x, (live(x) ? `<span class="mut" style="font-size:12px">${pinNote(x)}</span>` : "") + `<div class="acts">${isAdmin() ? (live(x) ? `<button class="btn x" data-act="unpin" data-id="${x.id}">Unpin</button>` : `<button class="btn x" data-act="pin" data-id="${x.id}">Pin</button>`) : ""}${isAdmin() || x.by === S.user.uid ? `<button class="btn x" data-act="delUpd" data-id="${x.id}">Delete</button>` : ""}</div>`)).join("") : `<p class="mut">No updates yet. Share the first one.</p>`;
  $("#updList").innerHTML = mine + pend + ok;
}
function openUpdates(focus) { menu(false); $("#updErr").textContent = ""; renderUpdates(); markSeen(); $("#updM").classList.add("open"); if (focus) $("#updText").focus(); }

/* ---------- photos ---------- */
function stageOpts(sel, isLast) {
  return `<option value="">${isLast ? "Auto: Recent" : "Not set"}</option>` + STAGES.map(n => `<option${n === sel ? " selected" : ""}>${n}</option>`).join("");
}
function renderPh() {
  const last = S.ph.length - 1;
  const h = S.ph.map((x, k) => `<div class="slot"><button type="button" class="ph zb" data-act="viewDraft" data-k="${k}" aria-label="View full photo ${k + 1}"><img src="${esc(faceOf(x))}" alt=""></button><div class="slotr">
<div class="two"><label class="fl">Time<select data-stage="${k}">${stageOpts(x.stage, k === last)}</select></label><label class="fl">Year<input data-year="${k}" inputmode="numeric" maxlength="4" placeholder="Optional" value="${esc(x.year || "")}"></label></div>
<div class="acts"><button type="button" class="btn" data-act="faceAdj" data-k="${k}">Adjust face</button><button type="button" class="btn" data-act="cropAgain" data-k="${k}">Crop</button><button type="button" class="btn" data-act="delPh" data-k="${k}">Remove</button></div></div></div>`).join("")
    + (S.ph.length < MAXPH ? `<label class="btn addph">+ Add photo (${S.ph.length} of ${MAXPH})<input type="file" accept="image/*" data-addph hidden></label>` : `<p class="mut" style="font-size:12.5px">You've added the maximum of ${MAXPH} photos. Remove one to add another.</p>`);
  $(S.phFor === "form" ? "#fPhSlots" : "#phSlots").innerHTML = h; $(S.phFor === "form" ? "#phSlots" : "#fPhSlots").innerHTML = "";
}

/* ---------- photo editor: free crop first, then a square face pick ---------- */
const loadImg = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("That file could not be read as a photo.")); im.src = src; });
async function cropTo(src, b, maxSide, q) {
  const im = await loadImg(src), k = Math.min(1, maxSide / Math.max(b.w, b.h)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(b.w * k)); c.height = Math.max(1, Math.round(b.h * k));
  c.getContext("2d").drawImage(im, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", q);
}
async function rotate90(src) {
  const im = await loadImg(src), c = document.createElement("canvas"); c.width = im.height; c.height = im.width;
  const g = c.getContext("2d"); g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(im, 0, 0); return c.toDataURL("image/jpeg", 0.9);
}
function openEditor(src, k, mode) { S.ed = { src, orig: mode === "crop" ? src : null, k, mode, box: null, nat: null }; $("#edM").classList.add("open"); loadEd(); }
function loadEd() {
  const e = S.ed, img = $("#edImg"), sq = e.mode === "face";
  $("#edT").textContent = sq ? "Pick the face" : "Crop the photo";
  $("#edTools").hidden = sq; $("#edBack").hidden = !(sq && e.orig); $("#edNext").style.gridColumn = $("#edBack").hidden ? "1 / -1" : "";
  $("#edNext").textContent = sq ? "Save photo" : "Next: pick the face";
  $("#edBox").classList.toggle("sq", sq);
  return new Promise(res => {
    img.onload = () => {
      e.nat = { w: img.naturalWidth, h: img.naturalHeight };
      $("#edHint").textContent = sq
        ? (e.nat.w !== e.nat.h ? "This photo isn't square. Drag the square onto the face and use the corner dot to resize it. Only the square shows in the tree; the full photo opens when someone taps it." : "This square shows in the tree. Drag it or use the corner dot to fit the face.")
        : "Drag the frame to move it and the corner dot to resize it. Everything inside the frame is kept as the full photo. Skip this if no crop is needed.";
      initBox(); layoutBox(); res();
    };
    img.src = e.src;
  });
}
function initBox() {
  const e = S.ed, n = e.nat;
  if (e.mode === "crop") e.box = { x: 0, y: 0, w: n.w, h: n.h };
  else { const s = Math.round(Math.min(n.w, n.h) * 0.7); e.box = { x: Math.round((n.w - s) / 2), y: Math.round((n.h - s) / 3), w: s, h: s }; }
}
function layoutBox() {
  const e = S.ed; if (!e || !e.nat) return; const k = $("#edImg").clientWidth / e.nat.w, b = $("#edBox").style;
  b.left = e.box.x * k + "px"; b.top = e.box.y * k + "px"; b.width = e.box.w * k + "px"; b.height = e.box.h * k + "px";
}
addEventListener("resize", () => requestAnimationFrame(layoutBox));
(() => {
  const box = $("#edBox"); let drag = null;
  box.addEventListener("pointerdown", ev => {
    const e = S.ed; if (!e || !e.nat) return; ev.preventDefault(); box.setPointerCapture(ev.pointerId);
    drag = { mode: ev.target.id === "edHandle" ? "size" : "move", x: ev.clientX, y: ev.clientY, b: { ...e.box }, k: $("#edImg").clientWidth / e.nat.w };
  });
  box.addEventListener("pointermove", ev => {
    const e = S.ed; if (!drag || !e) return; const n = e.nat, dx = (ev.clientX - drag.x) / drag.k, dy = (ev.clientY - drag.y) / drag.k, b = { ...drag.b };
    const min = Math.max(24, Math.round(Math.min(n.w, n.h) * 0.08));
    if (drag.mode === "move") { b.x = Math.min(Math.max(0, b.x + dx), n.w - b.w); b.y = Math.min(Math.max(0, b.y + dy), n.h - b.h); }
    else if (e.mode === "face") { const s = Math.min(Math.max(min, b.w + Math.max(dx, dy)), n.w - b.x, n.h - b.y); b.w = b.h = s; }
    else { b.w = Math.min(Math.max(min, b.w + dx), n.w - b.x); b.h = Math.min(Math.max(min, b.h + dy), n.h - b.y); }
    e.box = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; layoutBox();
  });
  const end = () => { drag = null; };
  box.addEventListener("pointerup", end); box.addEventListener("pointercancel", end);
})();

/* ---------- member form ---------- */
/* Select a person in a parent list, adding them if their gender kept them out of it. */
function pickOpt(sel, p) {
  if (![...sel.options].some(o => o.value === p.id)) sel.insertAdjacentHTML("beforeend", `<option value="${p.id}">${esc(pickLabel(p))}</option>`);
  sel.value = p.id;
}
function opts(sel, list, val, none) { sel.innerHTML = `<option value="">${none}</option>` + list.map(p => `<option value="${p.id}">${esc(pickLabel(p))}</option>`).join(""); sel.value = val || ""; }
async function openForm(pre) {
  pre = pre || {}; const e = pre.edit ? P(pre.edit) : null; S.edit = e ? e.id : null; const v = e || pre;
  $("#fTitle").textContent = e ? "Edit member" : "Add a family member";
  $("#fSave").textContent = e ? "Save changes" : isAdmin() ? "Add to tree" : "Submit for approval";
  $("#fName").value = e ? e.full || "" : ""; $("#fNick").value = e ? e.nick || "" : ""; $("#fSex").value = e ? e.sex : v.sex || "M"; $("#fDob").value = e ? e.dob || "" : ""; $("#fBg").value = e ? e.bg || "" : ""; $("#fTel").value = e ? e.tel || "" : ""; $("#fLate").checked = !!(e && e.late); $("#fDod").value = e ? e.dod || "" : "";
  $("#fBio").value = e ? e.bio || "" : ""; $("#fFn").value = (e ? e.fn : v.fn) || ""; $("#fMn").value = (e ? e.mn : v.mn) || "";
  const others = S.people.filter(p => p.id !== S.edit);
  opts($("#fF"), others.filter(p => p.sex === "M" || p.id === v.f), v.f, "Not in the tree"); opts($("#fM"), others.filter(p => p.sex === "F" || p.id === v.m), v.m, "Not in the tree");
  opts($("#fS"), others.filter(p => !A(p.s) || p.s === S.edit), v.s, "None / not in the tree");
  $("#fGen").innerHTML = Array.from({ length: Math.max(12, maxGen() + 2) }, (_, i) => `<option value="${i + 1}">${genName(i + 1)}</option>`).join(""); $("#fGen").value = e ? e.gen : v.gen || maxGen();
  S.phFor = "form"; S.ph = e ? (await loadPhotos(e.id)).slice(0, 3) : []; renderPh();
  S.delArm = false; const del = $("#fDel"); del.hidden = !(e && isAdmin()); del.textContent = "Delete this member";
  $("#fErr").textContent = ""; verify(); $("#formM").classList.add("open"); $("#fName").focus();
}
function formVals() {
  const d = { name: $("#fName").value.trim(), nick: $("#fNick").value.trim(), sex: $("#fSex").value, f: $("#fF").value, m: $("#fM").value, s: $("#fS").value, dob: $("#fDob").value, bg: $("#fBg").value, tel: $("#fTel").value.trim(), late: $("#fLate").checked, dod: $("#fLate").checked ? $("#fDod").value : "", bio: $("#fBio").value.trim().slice(0, 300) };
  d.fn = d.f ? "" : $("#fFn").value.trim(); d.mn = d.m ? "" : $("#fMn").value.trim();
  d.linked = !!(d.f || d.m || d.s);
  d.gen = d.f ? P(d.f).gen + 1 : d.m ? P(d.m).gen + 1 : d.s ? P(d.s).gen : +$("#fGen").value || 1;
  return d;
}
function verify() {
  $("#fDodL").hidden = !$("#fLate").checked;
  const d = formVals(), sibs = sibsOf(d.f, d.m, S.edit); $("#fFnL").hidden = !!d.f; $("#fMnL").hidden = !!d.m;
  const g = $("#fGen"); g.disabled = d.linked; if (d.linked) g.value = d.gen;
  $("#fGenH").textContent = d.linked ? "Set automatically from the linked father, mother or spouse." : "No relative linked, so choose the generation. Earlier generations show as blank boxes until someone fills them.";
  const place = genName(d.gen) + (d.linked ? "" : " (not linked to anyone yet)");
  $("#verify").innerHTML = [["Photos", S.ph.length + " of " + MAXPH], ["Placed in", place], ["Nickname", d.nick || "None"], ["Gender", d.sex === "F" ? "Female" : "Male"], ["Father", pn(d.f, d.fn)], ["Mother", pn(d.m, d.mn)], ["Spouse", d.s ? nm(d.s) : "None"], ["Siblings", sibs.length ? sibs.map(s => shown(s)).join(", ") : "None found"], ["Status", d.late ? "Late member" + (d.dod ? ", died " + fmt(d.dod) : "") : "Living"]]
    .map(r => `<div class="row"><span>${r[0]}</span><span>${esc(r[1])}</span></div>`).join("");
}
function cascade(batch, id, gen, spouseId) {
  const done = { [id]: gen }, q = [[id, gen, spouseId]];
  while (q.length) {
    const [x, g, sx] = q.shift(), sp = A(sx);
    if (sp && done[sp.id] === undefined && !A(sp.f) && !A(sp.m)) { done[sp.id] = g; if (sp.gen !== g) batch.update(doc(db, "members", sp.id), { gen: g }); }
    S.people.filter(k => k.f === x || k.m === x || (sp && (k.f === sp.id || k.m === sp.id))).forEach(k => {
      if (done[k.id] !== undefined) return; done[k.id] = g + 1;
      if (k.gen !== g + 1) batch.update(doc(db, "members", k.id), { gen: g + 1 }); q.push([k.id, g + 1, k.s]);
    });
  }
}
function linkSpouse(batch, id, s) { const sp = P(s); if (sp && !A(sp.s)) batch.update(doc(db, "members", s), { s: id }); }
async function submitForm(ev) {
  ev.preventDefault(); const d = formVals();
  if (!d.nick) { $("#fErr").textContent = "Enter a nickname or preferred name."; return; }
  if (d.dod && asDate(d.dod) > new Date()) { $("#fErr").textContent = "The date of death can't be in the future."; return; }
  if (d.dod && d.dob && d.dod < d.dob) { $("#fErr").textContent = "The date of death is before the date of birth."; return; }
  const btn = $("#fSave"); btn.disabled = true;
  try {
    const data = pick(d), items = await fitPhotos(S.ph.slice()), thumb = await makeThumb(items), has = items.length > 0;
    if (S.edit) {
      const b = writeBatch(db); b.update(doc(db, "members", S.edit), { ...data, thumb }); b.set(doc(db, "photos", S.edit), { items }); linkSpouse(b, S.edit, data.s); cascade(b, S.edit, data.gen, data.s); await b.commit();
      S.cache[S.edit] = items; toast("Changes saved.");
    } else if (isAdmin()) {
      const ref = doc(collection(db, "members")), b = writeBatch(db);
      b.set(ref, { ...data, thumb, createdAt: serverTimestamp() }); if (has) b.set(doc(db, "photos", ref.id), { items }); linkSpouse(b, ref.id, data.s); await b.commit();
      S.cache[ref.id] = items; openTo(data); S.sel = ref.id; toast((data.nick || data.name) + " was added to the tree.");
    } else {
      await addDoc(collection(db, "submissions"), { ...data, items, thumb, by: S.user.uid, byName: S.user.name || S.user.phone, createdAt: serverTimestamp() });
      toast((data.nick || data.name) + " was sent to an admin for approval.");
    }
    $("#formM").classList.remove("open"); render();
  } catch (e) { fail(e); } finally { btn.disabled = false; }
}
function openTo(p) { [p.f, p.m, p.s].forEach(x => { let q = A(x); for (let i = 0; q && i < 30; i++) { S.open[q.id] = 1; if (A(q.s)) S.open[q.s] = 1; q = A(q.f) || A(q.m); } }); }

/* ---------- admin ---------- */
async function renderAdmin() {
  document.querySelectorAll(".tabs .btn").forEach(b => b.classList.toggle("on", b.dataset.t === S.tab));
  const el = $("#apprList");
  if (S.tab === "subs") {
    el.innerHTML = S.subs.length ? S.subs.map(p => { const sibs = sibsOf(p.f, p.m, null); return `<div class="pend"><b>${esc(p.nick || p.name)}${p.name && p.nick ? " (" + esc(p.name) + ")" : ""} ${p.late ? '<span class="tag">Late</span>' : ""}</b>
<div class="mut" style="font-size:12.5px">${genName(p.gen)} · ${p.sex === "M" ? "Male" : "Female"} · Born ${fmt(p.dob)} · Blood ${esc(p.bg || "unknown")} · ${esc(p.tel || "no contact no.")}<br>
Father: ${esc(pn(p.f, p.fn))} · Mother: ${esc(pn(p.m, p.mn))} · Spouse: ${p.s ? esc(nm(p.s)) : "None"} · Photos: ${normPhotos(p).length}<br>Siblings: ${sibs.length ? esc(sibs.map(s => shown(s)).join(", ")) : "None found"}<br>Submitted by ${esc(p.byName || "")}</div>
<div class="two"><button class="btn" data-act="reject" data-id="${p.id}">Reject</button><button class="btn pri" data-act="approve" data-id="${p.id}">Approve</button></div></div>`; }).join("") : `<p class="mut">No new members are waiting for approval.</p>`;
  } else if (S.tab === "users") {
    el.innerHTML = `<p class="mut">Loading accounts…</p>`;
    try { const q = await getDocs(collection(db, "users")); S.users = q.docs.map(d => ({ uid: d.id, ...d.data() })); } catch (e) { fail(e); return; }
    if (S.tab !== "users") return;
    const ord = { pending: 0, admin: 1, member: 2 };
    S.users.sort((a, b) => ord[a.role] - ord[b.role] || String(a.name).localeCompare(String(b.name)));
    const reqs = S.linkReqs.length ? `<div class="hd">Link requests</div>` + S.linkReqs.map(r => `<div class="pend"><b>${esc(r.name || r.phone)} says they are ${esc(P(r.memberId) ? shown(P(r.memberId)) : "a removed profile")}</b><div class="mut" style="font-size:12.5px">${esc(r.phone || "")}${P(r.memberId) ? " · " + genName(P(r.memberId).gen) : ""}</div><div class="two"><button class="btn" data-act="rejLink" data-id="${r.uid}">Reject</button><button class="btn pri" data-act="okLink" data-id="${r.uid}">Approve</button></div></div>`).join("") + `<div class="hd">Accounts</div>` : "";
    el.innerHTML = reqs + S.users.map(u => { const me = u.uid === S.user.uid; return `<div class="pend"><b>${esc(u.name || "No name")} <span class="tag">${esc(u.role)}</span></b>
<div class="mut" style="font-size:12.5px">${esc(u.phone || "")}${me ? " · this is you" : ""}${u.memberId && P(u.memberId) ? " · linked to " + esc(shown(P(u.memberId))) : ""}${S.tempPw[u.uid] ? `<br>New password: <b style="color:var(--ink)">${esc(S.tempPw[u.uid])}</b> (pass it on, it is shown only here)` : ""}</div>
<div class="lnk"><label class="fl">Linked tree member<select data-link="${u.uid}">${linkOpts(u.memberId)}</select></label><button class="btn" data-act="linkAcct" data-id="${u.uid}">Save link</button></div>
${me ? "" : `<div class="acts">${u.role === "pending" ? `<button class="btn pri" data-act="role" data-id="${u.uid}" data-r="member">Approve account</button>` : ""}${u.role === "member" ? `<button class="btn" data-act="role" data-id="${u.uid}" data-r="admin">Make admin</button>` : ""}${u.role === "admin" ? `<button class="btn" data-act="role" data-id="${u.uid}" data-r="member">Remove admin</button>` : ""}${u.role !== "pending" ? `<button class="btn" data-act="resetPw" data-id="${u.uid}">Reset password</button>` : ""}<button class="btn" data-act="delUser" data-id="${u.uid}">${u.role === "pending" ? "Reject" : "Remove account"}</button></div>`}</div>`; }).join("");
  } else if (S.tab === "upd") {
    el.innerHTML = pendUpdHtml();
  } else {
    el.innerHTML = `<p class="mut">Loading…</p>`;
    let code = ""; try { const d = await getDoc(doc(db, "config", "app")); code = d.exists() ? d.data().inviteCode || "" : ""; } catch (e) { fail(e); return; }
    if (S.tab !== "code") return;
    el.innerHTML = `<label class="fl">Family invite code<input id="codeIn" value="${esc(code)}"></label><p class="mut" style="font-size:12.5px">Relatives type this once when they register. Changing it does not affect people who already have an account.</p><button class="btn pri" data-act="saveCode">Save code</button>`;
  }
}

/* ---------- actions ---------- */
const ACT = {
  showReg: () => { $("#rerr").textContent = ""; show("regForm"); },
  showLogin: () => { $("#lerr").textContent = ""; show("loginForm"); },
  logout: () => { menu(false); signOut(auth); },
  menu: () => menu(!$("#sb").classList.contains("open")),
  closeMenu: () => menu(false),
  genPop: t => openGen(+t.dataset.g),
  closeGen: () => $("#genM").classList.remove("open"),
  updates: () => openUpdates(false),
  compose: () => openUpdates(true),
  closeUpd: () => $("#updM").classList.remove("open"),
  approveUpd: async t => { try { await updateDoc(doc(db, "updates", t.dataset.id), { status: "ok", createdAt: serverTimestamp() }); toast("Update approved and published."); } catch (e) { fail(e); } },
  rejectUpd: t => { const id = t.dataset.id; ask("Reject this update?", "It will be deleted. This can't be undone.", "Reject", async () => { try { await deleteDoc(doc(db, "updates", id)); toast("Update rejected."); } catch (e) { fail(e); } }); },
  pins: () => { renderPinList(); $("#pinM").classList.add("open"); },
  closePins: () => $("#pinM").classList.remove("open"),
  pin: t => { S.pinTarget = t.dataset.id; $("#pinDlg").classList.add("open"); },
  closePinDlg: () => $("#pinDlg").classList.remove("open"),
  doPin: async () => { const ms = +$("#pinFor").value; try { await updateDoc(doc(db, "updates", S.pinTarget), { pinned: true, pinnedAt: Date.now(), pinUntil: ms ? Date.now() + ms : 0 }); $("#pinDlg").classList.remove("open"); toast("Update pinned."); } catch (e) { fail(e); } },
  unpin: async t => { try { await updateDoc(doc(db, "updates", t.dataset.id), { pinned: false }); toast("Update unpinned."); } catch (e) { fail(e); } },
  zoomIn: () => setZoom(S.zoom * 1.1),
  zoomOut: () => setZoom(S.zoom / 1.1),
  zoomReset: () => setZoom(1),
  zoomFit: () => fitZoom(),
  delUpd: t => {
    const id = t.dataset.id, mine = S.updMine.some(x => x.id === id);
    ask(mine ? "Withdraw this update?" : "Delete this update?", mine ? "It will be removed before an admin sees it. This can't be undone." : "It will be removed for everyone. This can't be undone.", mine ? "Withdraw" : "Delete",
      async () => { try { await deleteDoc(doc(db, "updates", id)); toast(mine ? "Update withdrawn." : "Update deleted."); } catch (e) { fail(e); } });
  },
  confNo: () => { S.confFn = null; $("#confDlg").classList.remove("open"); },
  confYes: async () => { const f = S.confFn; S.confFn = null; $("#confDlg").classList.remove("open"); if (f) await f(); },
  sel: t => { S.sel = t.dataset.id; render(); },
  closeProf: () => { S.sel = null; render(); },
  tog: t => { const id = t.dataset.id; S.open[id] = id.startsWith("ph:") ? S.open[id] === false : !S.open[id]; renderTree(); },
  expand: () => { S.open = {}; S.people.forEach(p => S.open[p.id] = 1); renderTree(); },
  collapse: () => { S.open = {}; renderTree(); },
  add: () => openForm(),
  addChild: t => { const p = P(t.dataset.id); openForm(p.sex === "M" ? { f: p.id, m: p.s } : { m: p.id, f: p.s }); },
  addSpouse: t => { const p = P(t.dataset.id); openForm({ s: p.id, sex: p.sex === "M" ? "F" : "M" }); },
  addSibling: t => { const p = P(t.dataset.id); openForm({ f: p.f, m: p.m, fn: p.fn, mn: p.mn, gen: p.gen }); },
  edit: t => openForm({ edit: t.dataset.id }),
  closeForm: () => $("#formM").classList.remove("open"),
  delMember: async t => {
    const p = P(S.edit); if (!p) return;
    if (S.people.some(x => x.f === p.id || x.m === p.id)) { toast("This member has children in the tree. Remove or re-link the children first."); return; }
    if (!S.delArm) { S.delArm = true; t.textContent = "Tap again to delete " + shown(p) + " permanently"; return; }
    try { const b = writeBatch(db); b.delete(doc(db, "members", p.id)); b.delete(doc(db, "photos", p.id)); const sp = P(p.s); if (sp && sp.s === p.id) b.update(doc(db, "members", sp.id), { s: "" }); await b.commit(); S.sel = null; $("#formM").classList.remove("open"); toast(shown(p) + " was deleted."); } catch (e) { fail(e); }
  },
  bio: t => {
    const p = P(t.dataset.id); S.bioId = p.id; const mine = p.acct === S.user.uid;
    $("#bioT").textContent = mine ? "Your bio" : "Bio of " + shown(p); $("#bioL").textContent = mine ? "A few words about yourself" : "A few words about " + shown(p); $("#bioText").value = p.bio || ""; $("#bioErr").textContent = "";
    $("#bioDel").hidden = !p.bio; $("#bioCount").textContent = (p.bio || "").length + " / 300";
    $("#bioDlg").classList.add("open"); $("#bioText").focus();
  },
  closeBio: () => $("#bioDlg").classList.remove("open"),
  clearBio: () => ask("Remove this bio?", "The text will be deleted. This can't be undone.", "Remove", () => saveBio("")),
  dots: t => { const m = t.nextElementSibling, open = m.hidden; closeDots(); if (open) { m.hidden = false; t.setAttribute("aria-expanded", "true"); m.querySelector("button").focus(); } },
  zoom: t => {
    const p = P(t.dataset.id), ph = S.cache[p.id] || [], i = +t.dataset.i;
    let list = ph.map((x, k) => ({ src: x.full, cap: phLabel(ph, k) }));
    if (!list.length && p.thumb) list = [{ src: p.thumb, cap: "Photo" }];
    openViewer(list, i < 0 ? (ph.length ? profileIdx(ph) : 0) : i, shown(p), t);
  },
  viewDraft: t => openViewer(S.ph.map((x, k) => ({ src: x.full, cap: phLabel(S.ph, k) })), +t.dataset.k, "Photo", t),
  closeZoom: () => closeLb(),
  zoomPrev: () => { const l = S.lb; if (l) { l.at = (l.at - 1 + l.list.length) % l.list.length; showLb(); } },
  zoomNext: () => { const l = S.lb; if (l) { l.at = (l.at + 1) % l.list.length; showLb(); } },
  photos: async t => { const p = P(t.dataset.id); S.phId = p.id; S.phFor = "modal"; S.ph = (await loadPhotos(p.id)).map(x => ({ ...x })); $("#phTitle").textContent = "Photos of " + shown(p); renderPh(); $("#phM").classList.add("open"); },
  delPh: t => { S.ph.splice(+t.dataset.k, 1); renderPh(); if (S.phFor === "form") verify(); },
  cropAgain: t => { const k = +t.dataset.k; openEditor(S.ph[k].full, k, "crop"); },
  faceAdj: t => { const k = +t.dataset.k; openEditor(S.ph[k].full, k, "face"); },
  edCancel: () => { $("#edM").classList.remove("open"); S.ed = null; },
  edReset: () => { if (S.ed) { initBox(); layoutBox(); } },
  edRotate: async () => { const e = S.ed; if (!e || e.busy) return; e.busy = true; try { e.src = await rotate90(e.src); e.orig = e.src; await loadEd(); } finally { e.busy = false; } },
  edBack: async () => { const e = S.ed; if (!e || e.mode !== "face" || !e.orig) return; e.mode = "crop"; e.src = e.orig; await loadEd(); },
  edNext: async () => {
    const e = S.ed; if (!e || e.busy) return; e.busy = true;
    try {
      if (e.mode === "crop") {
        const b = e.box, whole = b.x <= 1 && b.y <= 1 && b.w >= e.nat.w - 2 && b.h >= e.nat.h - 2;
        if (!whole) e.src = await cropTo(e.src, b, 1600, 0.9);
        e.mode = "face"; await loadEd();
      } else {
        const full = await scale(e.src, 720, 0.74), face = await cropTo(e.src, e.box, 256, 0.8);
        if (e.k < 0) S.ph.push({ full, face, stage: "", year: "" }); else S.ph[e.k] = { ...S.ph[e.k], full, face };
        $("#edM").classList.remove("open"); S.ed = null; renderPh(); if (S.phFor === "form") verify();
      }
    } catch (err) { fail(err); } finally { if (S.ed) S.ed.busy = false; }
  },
  closePh: () => $("#phM").classList.remove("open"),
  savePh: async () => {
    try { const items = await fitPhotos(S.ph.slice()), thumb = await makeThumb(items), b = writeBatch(db); b.set(doc(db, "photos", S.phId), { items }); b.update(doc(db, "members", S.phId), { thumb }); await b.commit(); S.cache[S.phId] = items; $("#phM").classList.remove("open"); toast("Photos saved."); render(); } catch (e) { fail(e); }
  },
  appr: () => { renderAdmin(); $("#apprM").classList.add("open"); },
  closeAppr: () => $("#apprM").classList.remove("open"),
  tab: t => { S.tab = t.dataset.t; renderAdmin(); },
  approve: async t => {
    const sub = S.subs.find(x => x.id === t.dataset.id); if (!sub) return;
    try { const data = pick(sub), items = normPhotos(sub), ref = doc(collection(db, "members")), b = writeBatch(db);
      if (data.f && !P(data.f)) data.f = ""; if (data.m && !P(data.m)) data.m = ""; if (data.s && !P(data.s)) data.s = "";
      b.set(ref, { ...data, thumb: sub.thumb || "", createdAt: serverTimestamp() }); if (items.length) b.set(doc(db, "photos", ref.id), { items }); linkSpouse(b, ref.id, data.s); b.delete(doc(db, "submissions", sub.id)); await b.commit();
      openTo(data); toast((data.nick || data.name) + " approved and added to the tree."); } catch (e) { fail(e); }
  },
  reject: async t => { try { await deleteDoc(doc(db, "submissions", t.dataset.id)); toast("Submission rejected."); } catch (e) { fail(e); } },
  role: async t => {
    const uid = t.dataset.id, r = t.dataset.r, sel = document.querySelector(`select[data-link="${uid}"]`), m = S.people.find(p => p.acct === uid);
    try {
      const b = writeBatch(db); b.update(doc(db, "users", uid), { role: r }); if (m) b.update(doc(db, "members", m.id), { isAdmin: r === "admin" }); await b.commit();
      if (sel && sel.value && (!m || m.id !== sel.value)) await linkAccount(uid, sel.value, r);
      toast("Account updated."); renderAdmin();
    } catch (e) { fail(e); }
  },
  linkAcct: async t => {
    const uid = t.dataset.id, sel = document.querySelector(`select[data-link="${uid}"]`), u = S.users.find(x => x.uid === uid);
    try { await linkAccount(uid, sel.value, u ? u.role : "member"); toast(sel.value ? "Account linked to " + shown(P(sel.value)) + "." : "Link removed."); renderAdmin(); } catch (e) { fail(e); }
  },
  thisIsMe: async t => {
    const id = t.dataset.id;
    if (isAdmin()) { try { await linkAccount(S.user.uid, id, "admin"); toast("Your account is now linked to this profile."); } catch (e) { fail(e); } return; }
    try { await setDoc(doc(db, "links", S.user.uid), { uid: S.user.uid, memberId: id, name: S.user.name || "", phone: S.user.phone || "", createdAt: serverTimestamp() }); toast("Sent to an admin for approval."); } catch (e) { fail(e); }
  },
  cancelLink: async () => { try { await deleteDoc(doc(db, "links", S.user.uid)); toast("Link request cancelled."); } catch (e) { fail(e); } },
  okLink: async t => {
    const r = S.linkReqs.find(x => x.uid === t.dataset.id); if (!r) return;
    if (!P(r.memberId)) { toast("That profile no longer exists. Reject the request."); return; }
    try { const u = await getDoc(doc(db, "users", r.uid)); await linkAccount(r.uid, r.memberId, u.exists() ? u.data().role : "member"); await deleteDoc(doc(db, "links", r.uid)); toast("Link approved."); renderAdmin(); } catch (e) { fail(e); }
  },
  rejLink: async t => { try { await deleteDoc(doc(db, "links", t.dataset.id)); toast("Link request rejected."); renderAdmin(); } catch (e) { fail(e); } },
  resetPw: async t => {
    const pw = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => "abcdefghjkmnpqrstuvwxyz23456789"[n % 31]).join("");
    try { await api("resetPassword", { uid: t.dataset.id, password: pw }); S.tempPw[t.dataset.id] = pw; toast("Password reset."); renderAdmin(); } catch (e) { fail(e); }
  },
  delUser: async t => { try { await api("deleteUser", { uid: t.dataset.id }); toast("Account removed."); renderAdmin(); } catch (e) { fail(e); } },
  saveCode: async () => { const v = $("#codeIn").value.trim().toUpperCase(); if (v.length < 6) { toast("Use at least 6 characters."); return; } try { await setDoc(doc(db, "config", "app"), { inviteCode: v }, { merge: true }); toast("Invite code saved."); renderAdmin(); } catch (e) { fail(e); } }
};
document.addEventListener("click", e => {
  const t = e.target.closest("[data-act]"); if (!t || !ACT[t.dataset.act]) return;
  if (t.closest("#sb") && !["menu", "closeMenu"].includes(t.dataset.act)) menu(false);
  if (t.closest("#genM") && t.dataset.act === "sel") $("#genM").classList.remove("open");
  ACT[t.dataset.act](t);
});
$("#updForm").addEventListener("submit", async e => {
  e.preventDefault(); const v = $("#updText").value.trim(), er = $("#updErr"); er.textContent = "";
  if (!v) { er.textContent = "Write a message first."; return; }
  try { await addDoc(collection(db, "updates"), { text: v.slice(0, 500), by: S.user.uid, byName: S.user.name || S.user.phone, byPhone: S.user.phone, status: isAdmin() ? "ok" : "pending", createdAt: serverTimestamp() }); $("#updText").value = ""; toast(isAdmin() ? "Update published." : "Update sent to an admin for approval."); } catch (err) { fail(err); }
});
document.addEventListener("change", e => {
  const t = e.target; if (!t.dataset) return;
  if (t.dataset.addph !== undefined && t.files && t.files[0]) { readPhoto(t.files[0]); t.value = ""; }
  if (t.dataset.stage !== undefined) { S.ph[+t.dataset.stage].stage = t.value; renderPh(); if (S.phFor === "form") verify(); }
});
document.addEventListener("input", e => { const t = e.target; if (t.dataset && t.dataset.year !== undefined) { t.value = t.value.replace(/\D/g, "").slice(0, 4); S.ph[+t.dataset.year].year = t.value; } });
$("#mForm").addEventListener("submit", submitForm);
$("#mForm").addEventListener("input", e => {
  const id = e.target.id;
  if (id === "fF" && !$("#fM").value) { const f = A($("#fF").value); if (f && A(f.s)) pickOpt($("#fM"), A(f.s)); }
  if (id === "fM" && !$("#fF").value) { const m = A($("#fM").value); if (m && A(m.s)) pickOpt($("#fF"), A(m.s)); }
  verify();
});

/* ---------- sign in and register ---------- */
const AUTH_MSG = { "auth/invalid-credential": "Wrong mobile number or password.", "auth/wrong-password": "Wrong mobile number or password.", "auth/user-not-found": "Wrong mobile number or password.", "auth/invalid-email": "Enter a valid mobile number.", "auth/email-already-in-use": "This mobile number is already registered. Sign in instead.", "auth/weak-password": "Use a password of 8 or more characters.", "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.", "auth/network-request-failed": "No internet connection." };
const authErr = e => AUTH_MSG[e.code] || e.message || "Something went wrong.";
$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault(); const ph = normPhone($("#lu").value); $("#lerr").textContent = "";
  if (ph.length < 10) { $("#lerr").textContent = "Enter a valid mobile number."; return; }
  try { await signInWithEmailAndPassword(auth, ph + DOMAIN, $("#lp").value); $("#lp").value = ""; } catch (err) { $("#lerr").textContent = authErr(err); }
});
$("#regForm").addEventListener("submit", async e => {
  e.preventDefault(); const name = $("#rn").value.trim(), ph = normPhone($("#ru").value), pw = $("#rp").value, code = $("#rc").value.trim().toUpperCase(), er = $("#rerr"); er.textContent = "";
  if (!name) { er.textContent = "Enter your full name."; return; }
  if (ph.length < 10) { er.textContent = "Enter a valid mobile number."; return; }
  if (pw.length < 8) { er.textContent = "Use a password of 8 or more characters."; return; }
  S.registering = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, ph + DOMAIN, pw);
    try { await setDoc(doc(db, "users", cred.user.uid), { phone: ph, name, role: "pending", code, createdAt: serverTimestamp() }); }
    catch (err) { await deleteUser(cred.user).catch(() => signOut(auth)); throw err.code === "permission-denied" ? new Error("The invite code is not correct.") : err; }
    S.registering = false; $("#rp").value = ""; watchMe(cred.user);
  } catch (err) { S.registering = false; er.textContent = authErr(err); }
});
