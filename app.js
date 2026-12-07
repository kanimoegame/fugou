'use strict';
// ===== 富豪物語 本体 =====
const KEY = 'fugou-monogatari-v1';
const $ = (s, el=document) => el.querySelector(s);
const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const yen = n => Math.round(n).toLocaleString('ja-JP') + '円';
const num = n => Math.round(n).toLocaleString('ja-JP');
const pick = a => a[Math.floor(Math.random() * a.length)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function ymd(d = new Date()) { const z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }
function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function daysBetween(a, b) { return Math.round((parseYmd(b) - parseYmd(a)) / 86400000); }
function minText(m) { const h = Math.floor(m / 60), r = m % 60; return (h ? h + '時間' : '') + (r || !h ? r + '分' : ''); }
function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// ===== 保存 =====
let S;
let storageOK = true;
function freshState() {
  return {
    v: 1, created: ymd(), started: false,
    settings: { season: 'auto' },
    accounts: [],
    genres: [{ id: 'buppan', name: '物販', preset: 'buppan', treeId: 'mekiki', eggAt: ymd(), hatchedAt: null, monsterName: null, eggFed: 0, initial: true }],
    uniqueTrees: INITIAL_UNIQUE_TREES.map(t => ({ ...t })),
    records: [],
    feeds: [],        // {id, fruitId, genreId, at}
    harvested: {},    // treeId -> 収穫した回数（レベル数）
    harvestLog: [],   // {f: 実のid, d: 日付}
    ach: {},          // id -> date
    titles: {},       // id -> date
    notifiedCats: {},
    letters: [],
    lastOpen: null, seasonsSeen: [],
    seen: {},         // 前回表示した状態（演出用）
  };
}
function load() {
  try { const raw = localStorage.getItem(KEY); S = raw ? JSON.parse(raw) : freshState(); }
  catch (e) { storageOK = false; S = freshState(); }
  const f = freshState();
  for (const k in f) if (S[k] === undefined) S[k] = f[k];
  if (S.eggsEver === undefined) S.eggsEver = S.genres.length;
  if (S.genresStarted === undefined) S.genresStarted = S.genres.filter(g => !g.initial).length;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); storageOK = true; }
  catch (e) { storageOK = false; toast('保存できませんでした。バックアップを書き出してください'); }
}

// ===== 季節 =====
function seasonOf(d = new Date()) { const m = d.getMonth() + 1; return m >= 3 && m <= 5 ? 'spring' : m <= 8 && m >= 6 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter'; }
function curSeason() { return S.settings.season === 'auto' ? seasonOf() : S.settings.season; }
const SEASON_JA = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const HOME_BG = { summer: 'a01', winter: 'b45', spring: 'b46', autumn: 'b47' };
const RANCH_BG = { summer: 'a12', winter: 'c01', spring: 'c02', autumn: 'c03' };

// ===== 集計（記録から毎回計算し直す） =====
function allTrees() { return [...COMMON_TREES.map(t => ({ ...t, kind: 'common' })), ...S.uniqueTrees.map(t => ({ ...t, kind: 'unique' }))]; }
function activeUnique() { return S.uniqueTrees.filter(t => !t.retired); }
function treeName(id) { const t = allTrees().find(t => t.id === id); return t ? t.name + (t.retired ? '（やめたジャンル）' : '') : '（消えた木）'; }
function accName(id) { const a = S.accounts.find(a => a.id === id); return a ? a.name : '（消えたアカウント）'; }
function genreOfAcc(id) { const a = S.accounts.find(a => a.id === id); return a ? a.genre : null; }
function levelFromSales(total) { return Math.max(1, Math.min(100, Math.floor(Math.cbrt(total / 20) + 1e-9))); }
function salesForLevel(lv) { return 20 * lv ** 3; }

function compute() {
  const recs = [...S.records].sort((a, b) => (a.date + a.created).localeCompare(b.date + b.created));
  const s = { records: recs.length };
  // 記録の習慣
  const byCreated = {}; let welcomeBack = false; let prev = null;
  [...S.records].sort((a, b) => a.created.localeCompare(b.created)).forEach(r => {
    const d = r.created.slice(0, 10); byCreated[d] = (byCreated[d] || 0) + 1;
    if (prev && daysBetween(prev, d) >= 7) welcomeBack = true; prev = d;
  });
  s.welcomeBack = welcomeBack; s.maxPerDay = Math.max(0, ...Object.values(byCreated));
  // 勉強と木
  const tree = {}; allTrees().forEach(t => tree[t.id] = { min: 0, lv: 0, harvest: [] });
  const studyDay = {}; let studyMin = 0, studyCount = 0; const commonUsed = new Set();
  recs.filter(r => r.type === 'study').forEach(r => {
    studyCount++; studyMin += r.minutes; studyDay[r.date] = (studyDay[r.date] || 0) + r.minutes;
    if (COMMON_TREES.some(t => t.id === r.treeId)) commonUsed.add(r.treeId);
    const t = tree[r.treeId]; if (!t) return;
    const before = Math.floor(t.min / MIN_PER_LEVEL); t.min += r.minutes; const after = Math.floor(t.min / MIN_PER_LEVEL);
    for (let lv = before + 1; lv <= after; lv++) {
      const pool = COMMON_TREES.some(c => c.id === r.treeId) ? COMMON_FRUITS : UNIQUE_FRUITS;
      t.harvest.push(pool[hash(r.treeId + ':' + lv) % 6].id);
    }
    t.lv = after;
  });
  s.tree = tree; s.studyMin = studyMin; s.studyCount = studyCount;
  s.maxStudyDay = Math.max(0, ...Object.values(studyDay)); s.commonTreesUsed = commonUsed.size;
  s.maxTreeLv = Math.max(0, ...Object.values(tree).map(t => t.lv));
  s.treeLvSum = Object.values(tree).reduce((a, t) => a + t.lv, 0);
  const harvested = {};
  for (const id in tree) { const t = tree[id]; t.got = Math.min((S.harvested || {})[id] || 0, t.lv); t.pending = t.lv - t.got; t.harvest.slice(0, t.got).forEach(f => harvested[f] = (harvested[f] || 0) + 1); }
  s.harvestedMap = harvested; s.harvested = Object.values(harvested).reduce((a, b) => a + b, 0);
  s.commonKinds = COMMON_FRUITS.filter(f => harvested[f.id]).length;
  s.uniqueKinds = UNIQUE_FRUITS.filter(f => harvested[f.id]).length;
  const fedMap = {}; S.feeds.forEach(f => fedMap[f.fruitId] = (fedMap[f.fruitId] || 0) + 1);
  s.inventory = {}; [...COMMON_FRUITS, ...UNIQUE_FRUITS].forEach(f => s.inventory[f.id] = Math.max(0, (harvested[f.id] || 0) - (fedMap[f.id] || 0)));
  s.addedGenres = S.genresStarted || 0;
  // 売上
  const sales = recs.filter(r => r.type === 'sales');
  s.salesCount = sales.length; s.totalSales = sales.reduce((a, r) => a + r.amount, 0);
  s.maxSingle = Math.max(0, ...sales.map(r => r.amount));
  const month = {}; sales.forEach(r => { const m = r.end.slice(0, 7); month[m] = (month[m] || 0) + r.amount; });
  s.month = month; const ms = Object.keys(month).sort();
  s.maxMonth = Math.max(0, ...Object.values(month)); s.months100 = ms.filter(m => month[m] >= 1000000).length;
  let best = -1, bestUpdated = false, upMonth = false;
  ms.forEach((m, i) => {
    if (i > 0 && month[m] > best) bestUpdated = true; best = Math.max(best, month[m]);
    const [y, mo] = m.split('-').map(Number); const pm = mo === 1 ? (y - 1) + '-12' : y + '-' + String(mo - 1).padStart(2, '0');
    if (month[pm] !== undefined && month[m] > month[pm]) upMonth = true;
  });
  s.bestUpdated = bestUpdated; s.upMonth = upMonth;
  const accOrder = [...S.accounts].sort((a, b) => a.created.localeCompare(b.created)).map(a => a.id);
  s.secondAccSales = sales.some(r => accOrder.indexOf(r.accountId) >= 1 && r.amount > 0);
  s.level = levelFromSales(s.totalSales);
  // フォロワー（アカウントごとの最新）
  const fol = recs.filter(r => r.type === 'followers'); s.followerCount = fol.length;
  const latest = {}; fol.forEach(r => latest[r.accountId] = r.count);
  s.latestFollowers = latest;
  s.followers = Object.values(latest).reduce((a, b) => a + b, 0);
  s.genreFollowers = {}; S.genres.forEach(g => s.genreFollowers[g.id] = 0);
  for (const id in latest) { const g = genreOfAcc(id); if (g) s.genreFollowers[g] = (s.genreFollowers[g] || 0) + latest[id]; }
  // モンスター
  s.eggs = S.eggsEver || S.genres.length; s.hatched = S.genres.filter(g => g.hatchedAt).length;
  s.stage = {}; S.genres.forEach(g => { if (!g.hatchedAt) { s.stage[g.id] = 0; return; } let st = 1; EVOLVE_AT.forEach((t, i) => { if (s.genreFollowers[g.id] >= t) st = i + 1; }); s.stage[g.id] = st; });
  s.maxStage = Math.max(0, ...Object.values(s.stage));
  s.seasonsSeen = (S.seasonsSeen || []).length;
  // 家と庭
  s.house = HOUSES.filter(h => s.level >= h.lv).pop();
  s.garden = {}; for (const k in GARDEN) s.garden[k] = GARDEN[k].lv.filter(l => s.level >= l).length; // 0〜4
  s.ranch = RANCH_PARTS.filter(p => s.followers >= p.at).map(p => p.id);
  return s;
}

// 実績・称号の更新。新しく解除したものを返す
function syncAch(s) {
  const today = ymd(); const newA = [], newT = [];
  ACHIEVEMENTS.forEach(a => { const ok = !!a.check(s); if (ok && !S.ach[a.id]) { S.ach[a.id] = today + ' ' + Date.now(); newA.push(a); } if (!ok && S.ach[a.id]) delete S.ach[a.id]; });
  TITLES.forEach(t => { const ok = !!t.check(s); if (ok && !S.titles[t.id]) { S.titles[t.id] = today + ' ' + Date.now(); if (t.id !== 't0') newT.push(t); } if (!ok && S.titles[t.id]) delete S.titles[t.id]; });
  // ジャンルが全部そろったらクロから相談の手紙
  ACH_CATS.forEach(c => {
    const all = ACHIEVEMENTS.filter(a => a.cat === c).every(a => S.ach[a.id]);
    if (all && !S.notifiedCats[c]) { S.notifiedCats[c] = today; addLetter('新しい目標のご相談', fill(LINES.genre_complete, { 'ジャンル名': c })); }
  });
  newA.forEach(a => addLetter('「' + a.name + '」達成のお祝い', 'お嬢様へ。「' + a.name + '」の達成、まことにおめでとうございます。図鑑に飾っておきました。これからも、おそばで見守っております。　クロ'));
  newT.forEach(t => addLetter('称号「' + t.name + '」', 'お嬢様へ。本日より「' + t.name + '」でございます。お嬢様にふさわしい、すてきな称号でございますね。　クロ'));
  return { newA, newT };
}
function currentTitle() {
  let best = null, bt = '';
  TITLES.forEach(t => { const d = S.titles[t.id]; if (d) { const ts = d.split(' ')[1] || '0'; if (!best || +ts >= +bt) { best = t; bt = ts; } } });
  return best ? best.name : '見習い商人';
}
function addLetter(title, body) { S.letters.push({ id: uid(), date: ymd(), title, body, read: false }); }

// ===== セリフ =====
function hatchedMonsters() { return S.genres.filter(g => g.hatchedAt && g.monsterName); }
function fill(t, v = {}) {
  return t.replace(/\{(.+?)\}/g, (m, k) => {
    if (v[k] !== undefined) return v[k];
    if (k === 'モンスター名') { const h = hatchedMonsters(); return h.length ? pick(h).monsterName : 'ドラゴン'; }
    return m;
  });
}
function usable(list, v = {}) {
  const hasMon = hatchedMonsters().length > 0;
  return list.filter(([, t]) => {
    const keys = [...t.matchAll(/\{(.+?)\}/g)].map(m => m[1]);
    return keys.every(k => v[k] !== undefined || (k === 'モンスター名' && hasMon));
  });
}
const recentLines = [];
function line(cat, v = {}) {
  const list = Array.isArray(cat) ? cat : (LINES[cat] || []);
  let ok = usable(list, v); if (!ok.length) return null;
  const fresh = ok.filter(([, t]) => !recentLines.includes(t)); if (fresh.length) ok = fresh;
  const t = pick(ok)[1]; recentLines.push(t); if (recentLines.length > 12) recentLines.shift();
  return fill(t, v);
}

// ===== 画面の土台 =====
let tab = 'home';
const queue = []; // ホームでクロが話す予定のセリフ
let kaniMood = null; // 'joy' | 'go'
function go(t) { tab = t; document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); render(); }
function render() {
  const sc = $('#screen'); sc.className = 'scr-' + tab;
  if (tab === 'home') renderHome(sc);
  else if (tab === 'ranch') renderRanch(sc);
  else if (tab === 'forest') renderForest(sc);
  else if (tab === 'menu') renderMenu(sc);
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600); }

// 1179×2556 の座標で作った画面を、端末に合わせて縮める
function stageScale() { const W = innerWidth, H = innerHeight; return Math.max(W / 1179, Math.min(W / 1179 * 1.0, H / 2556) ); }
function img(id, x, y, w, extra = '') {
  const m = IMG_META[id]; const h = m ? w * m.h / m.w : w;
  return `<img src="${IMG(id)}" class="part ${extra}" style="left:${x - w / 2}px;top:${y - h}px;width:${w}px;height:${h}px" alt="">`;
}

// ===== ホーム =====
function homeLine(s) {
  if (queue.length) return queue.shift();
  const h = new Date().getHours();
  const r = Math.random();
  if (r < 0.04) { const l = line('rare'); if (l) return l; }
  const md = (new Date().getMonth() + 1) + '-' + new Date().getDate();
  if (LINES.events[md] && r < 0.5) { const l = line(LINES.events[md]); if (l) return l; }
  if (r < 0.15) { const l = line('season_' + curSeason()); if (l) return l; }
  if (r < 0.35) { const l = line(hatchedMonsters().length ? (Math.random() < .6 ? 'prank' : 'chat') : 'chat'); if (l) return l; }
  if (r < 0.45) { const l = soonLine(s); if (l) return l; }
  if (r < 0.52 && s.totalSales === 0 && s.records > 3) { const l = line('cheer'); if (l) return l; }
  const g = h < 5 ? 'greet_late' : h < 10 ? 'greet_morning' : h < 16 ? 'greet_noon' : h < 19 ? 'greet_evening' : 'greet_night';
  return line(g) || 'お帰りなさいませ、お嬢様。';
}
function soonLine(s) {
  const nh = HOUSES.find(h => h.lv > s.level);
  if (nh) { const need = salesForLevel(nh.lv) - s.totalSales; if (need > 0 && need <= salesForLevel(nh.lv) * 0.15) return line('soon_house', { '金額': num(need) }); }
  for (const g of hatchedMonsters()) { const st = s.stage[g.id]; if (st < 4) { const need = EVOLVE_AT[st] - s.genreFollowers[g.id]; if (need > 0 && need <= EVOLVE_AT[st] * 0.15) return line('soon_evo', { 'モンスター名': g.monsterName, '人数': num(need) }); } }
  return null;
}
let homeSpeech = '';
function renderHome(sc, keepSpeech) {
  const s = compute(); const se = curSeason();
  if (!keepSpeech || !homeSpeech) homeSpeech = homeLine(s);
  const kani = kaniMood === 'joy' ? 'b38' : kaniMood === 'go' ? 'b39' : (Math.random() < 0.12 ? pick(['b38', 'b39']) : 'a02');
  const kuro = kaniMood ? 'b40' : (Math.random() < 0.2 ? 'b41' : 'a03');
  const P = HOME_POS; const parts = [];
  // 道→家→その他の順に重ねる
  const g = s.garden;
  const gpart = k => g[k] ? img(GARDEN[k].img[g[k] - 1], P[k].x, P[k].y, P[k].w, 'gp') : img(P.rough[k][0], P.rough[k][1], P.rough[k][2], P.rough[k][3], 'gp');
  if (g.path) parts.push(gpart('path'));
  const hs = s.house; parts.push(img(hs.img, P.house.x, P.house.y, hs.w, 'gp'));
  const postX = Math.min(1110, P.house.x + hs.w / 2 + 70);
  parts.push(`<img src="${IMG('a07')}" class="part gp tap" data-act="post" style="left:${postX - 60}px;top:${P.house.y + 20 - 120 * IMG_META.a07.h / IMG_META.a07.w}px;width:120px" alt="">`);
  const unread = S.letters.filter(l => !l.read).length;
  if (unread) parts.push(`<div class="badge" style="left:${postX + 20}px;top:${P.house.y - 230}px">${unread}</div>`);
  if (!g.path) parts.push(gpart('path'));
  parts.push(gpart('flower'), gpart('water'), gpart('fence'), gpart('bench'));
  parts.push(img(kuro, P.kuro.x, P.kuro.y, P.kuro.w, 'kuro tap" data-act="talk'));
  parts.push(img(kani, P.kani.x, P.kani.y, P.kani.w, 'kani tap" data-act="talk'));
  const nh = HOUSES.find(h => h.lv > s.level);
  const lo = salesForLevel(s.level), hi = salesForLevel(Math.min(100, s.level + 1));
  const prog = s.level >= 100 ? 1 : Math.min(1, (s.totalSales - lo) / (hi - lo));
  const nextTxt = s.level >= 100 ? '総売上 ' + yen(s.totalSales) : '次のレベルまで あと ' + yen(Math.max(0, hi - s.totalSales));
  const bgW = 1024 * 1.94, bgH = 1536 * 1.94;
  sc.innerHTML = `<div class="stagewrap"><div class="stage" id="stage">
    <img class="bg" src="${IMG(HOME_BG[se])}" style="left:0;top:-150px;width:${bgW}px;height:${bgH}px" alt="">
    <div class="season-${se}">${parts.join('')}</div>
    <div class="title-plate hud"><img src="${IMG('b43')}" alt=""><span>${esc(currentTitle())}</span></div>
    <div class="lvbox hud"><div class="lvrow"><b>Lv ${s.level}</b><span>${esc(hs.name)}</span></div><div class="bar"><i style="width:${prog * 100}%"></i></div><small>${nextTxt}</small></div>
    <div class="speech hud tap" data-act="talk"><em>クロ</em><p>${esc(homeSpeech)}</p></div>
  </div></div>`;
  fitStage();
  sc.querySelectorAll('[data-act="talk"]').forEach(e => e.onclick = () => { homeSpeech = homeLine(compute()); $('.speech p').textContent = homeSpeech; });
  sc.querySelector('[data-act="post"]').onclick = openPost;
  kaniMood = null;
}
function safeTop() { const p = document.getElementById('safeprobe'); return p ? parseFloat(getComputedStyle(p).paddingTop) || 0 : 0; }
function fitStage() {
  const st = $('#stage'); if (!st) return;
  const W = innerWidth, H = innerHeight, tabH = $('#tabbar').offsetHeight;
  const sc = Math.min(W / 1179, (H - tabH) / 2150);
  st.style.transform = `scale(${sc})`;
  st.style.left = '0px';
  const top = Math.min(0, (H - tabH) - 2290 * sc);
  st.style.top = top + 'px';
  // ノッチを避けて、上の表示を下げる
  const off = Math.max(0, (safeTop() - top) / sc - 100);
  st.querySelectorAll('.hud').forEach(e => e.style.marginTop = off + 'px');
}
addEventListener('resize', () => fitStage());

// ===== ポスト =====
function openPost() {
  const list = [...S.letters].reverse();
  const html = list.length ? list.map(l => `<div class="letter-item ${l.read ? '' : 'unread'}" data-id="${l.id}"><small>${l.date}</small><b>${esc(l.title)}</b></div>`).join('') : '<p class="muted">まだ手紙はありません</p>';
  sheet('ポスト', html, () => { if (tab === 'home') renderHome($('#screen'), true); });
  document.querySelectorAll('.letter-item').forEach(el => el.onclick = () => openLetter(el.dataset.id));
}
function openLetter(id) {
  const l = S.letters.find(x => x.id === id); if (!l) return; l.read = true; save();
  modal(`<div class="letter" style="background-image:url(${IMG('b44')})"><div class="lbody"><small>${l.date}</small><p>${esc(l.body)}</p></div></div><button class="btn ghost" data-close>手紙の一覧に戻る</button>`, () => openPost());
}

// ===== 牧場 =====
// 卵にあげた実の数は、あげた記録から毎回数え直す
function eggFed(g) { return S.feeds.filter(f => f.genreId === g.id && (f.egg !== undefined ? f.egg : (!g.hatchedAt || f.at <= g.hatchedAt))).length; }
// 記録を消したり直したりして実が減ったら、あげた実も新しい順に取り消す
function reconcile() {
  let s = compute();
  for (const id in s.tree) { if ((S.harvested[id] || 0) > s.tree[id].lv) S.harvested[id] = s.tree[id].lv; }
  s = compute();
  const lc = {}; S.harvestLog.forEach(e => lc[e.f] = (lc[e.f] || 0) + 1);
  for (const f in lc) { let over = lc[f] - (s.harvestedMap[f] || 0); for (let i = S.harvestLog.length - 1; i >= 0 && over > 0; i--) if (S.harvestLog[i].f === f) { S.harvestLog.splice(i, 1); over--; } }
  const fed = {}; S.feeds.forEach(f => fed[f.fruitId] = (fed[f.fruitId] || 0) + 1);
  for (const f in fed) {
    let over = fed[f] - (s.harvestedMap[f] || 0);
    for (let i = S.feeds.length - 1; i >= 0 && over > 0; i--) if (S.feeds[i].fruitId === f) { S.feeds.splice(i, 1); over--; }
  }
}
function monsterImg(g, stage) {
  if (stage === 0) return EGG_IMG(eggFed(g));
  const p = GENRE_PRESET[g.preset]; return p ? p.imgs[stage - 1] : EGG_IMG(8);
}
function renderRanch(sc) {
  const s = compute(); const se = curSeason();
  const parts = [];
  if (s.followers < 100) RANCH_ROUGH.forEach(p => parts.push(img(p.id, p.x, p.y, p.w)));
  RANCH_PARTS.forEach(p => { if (s.followers >= p.at) { if (p.id === 'b24' && s.followers >= 20000) return; parts.push(img(p.id, p.x, p.y, p.w)); } });
  const mons = S.genres.map((g, i) => {
    const sp = RANCH_SPOTS[i % RANCH_SPOTS.length]; const st = s.stage[g.id];
    const w = st === 0 ? 110 : [0, 150, 175, 200, 225][st];
    const id = monsterImg(g, st); const m = IMG_META[id]; const h = w * m.h / m.w;
    return `<div class="mon tap" data-g="${g.id}" style="left:${sp.x - w / 2}px;top:${sp.y - h}px;width:${w}px"><img src="${IMG(id)}" alt=""><span>${esc(g.monsterName || (g.name + 'の卵'))}</span></div>`;
  });
  sc.innerHTML = `<div class="hscroll" id="hs"><div id="spacer"></div><div class="world" id="world">
    <img class="bg" src="${IMG(RANCH_BG[se])}" style="left:0;top:0;width:1536px;height:1024px" alt="">
    <div class="season-${se}">${parts.join('')}${mons.join('')}</div>
  </div></div>
  <div class="hud-top"><b>牧場</b><span>合計フォロワー ${num(s.followers)}人</span></div>`;
  fitWorld();
  sc.querySelectorAll('.mon').forEach(el => el.onclick = () => openMonster(el.dataset.g));
}
function fitWorld() {
  const w = $('#world'); if (!w) return;
  const H = innerHeight - $('#tabbar').offsetHeight; const sc = H / 1024;
  w.style.transform = `scale(${sc})`;
  const sp = $('#spacer'); sp.style.width = 1536 * sc + 'px'; sp.style.height = H + 'px';
  $('#hs').style.height = H + 'px';
}
addEventListener('resize', () => { if (tab === 'ranch' || tab === 'forest') fitWorld(); });

function openMonster(gid) {
  const s = compute(); const g = S.genres.find(x => x.id === gid); const st = s.stage[gid];
  const p = GENRE_PRESET[g.preset];
  const accs = S.accounts.filter(a => a.genre === gid);
  let body = `<div class="moncard"><img src="${IMG(monsterImg(g, st))}" alt=""><div>`;
  if (st === 0) {
    body += `<h3>${esc(g.name)}のアイデアの卵</h3><p class="muted">あげた実：${eggFed(g)}個（3個でひび、8個で光がもれる）</p><p>アカウントを登録すると、卵がかえります。</p></div></div>`;
  } else {
    const fol = s.genreFollowers[gid]; const next = EVOLVE_AT[st];
    body += `<h3>${esc(g.monsterName)}</h3><p class="muted">${esc(p ? p.species : g.name + 'のモンスター')}・第${st}形態</p><p>フォロワー ${num(fol)}人${st < 4 ? `（次の進化まであと ${num(next - fol)}人）` : ''}</p></div></div>`;
    body += `<h4>フォロワーの推移</h4>${chartFollowers(accs)}<h4>売上の推移（月ごと）</h4>${chartSales(accs)}`;
    body += `<p class="muted">アカウント：${accs.map(a => esc(a.name)).join('、') || 'なし'}</p>`;
  }
  const inv = Object.entries(s.inventory).filter(([, n]) => n > 0);
  const FR = [...COMMON_FRUITS, ...UNIQUE_FRUITS];
  body += `<h4>実をあげる</h4>` + (inv.length ? `<p class="muted">実をタップした回数だけ、あげる数が増えます</p><div class="fruits">${inv.map(([id, n]) => `<button class="fruit" data-f="${id}"><i class="cnt"></i><img src="${IMG(id)}" alt=""><span>持っている ×${n}</span></button>`).join('')}</div><div class="total feedbar"><span>あげる実</span><b id="selTot">0個</b><button id="selReset">やり直し</button></div><button class="btn" id="feedSel" disabled>選んだ実をあげる</button><button class="btn ghost" id="feedAll">全部あげる（${inv.reduce((a, [, n]) => a + n, 0)}個）</button>` : '<p class="muted">まだ実がありません。森で勉強を記録して、実を収穫しましょう。</p>');
  sheet(st === 0 ? 'アイデアの卵' : g.monsterName, body);
  const feed = list => {
    if (!list.length) return;
    const before = EGG_IMG(eggFed(g));
    list.forEach(f => S.feeds.push({ id: uid(), fruitId: f, genreId: gid, at: ymd(), egg: st === 0 }));
    let msg;
    if (st === 0) { const after = EGG_IMG(eggFed(g)); msg = before !== after ? (after === 'b49' ? '卵から光がもれてきました…！' : '卵にひびが入りました！') : '卵が、ほんのりあたたかくなりました'; }
    else msg = g.monsterName + 'は、うれしそうに実を' + (list.length > 1 ? list.length + '個' : '') + '食べました！';
    save(); closeOverlay(); toast(msg); render();
  };
  const sel = {};
  const drawSel = () => {
    let tot = 0;
    document.querySelectorAll('.fruit[data-f]').forEach(b => { const n = sel[b.dataset.f] || 0; tot += n; b.querySelector('.cnt').textContent = n || ''; b.classList.toggle('sel', n > 0); });
    $('#selTot').textContent = tot + '個'; $('#feedSel').disabled = !tot;
  };
  document.querySelectorAll('.fruit[data-f]').forEach(b => b.onclick = () => {
    const f = b.dataset.f; if ((sel[f] || 0) >= s.inventory[f]) return toast('持っている数までです');
    sel[f] = (sel[f] || 0) + 1; drawSel();
  });
  if ($('#selReset')) $('#selReset').onclick = () => { for (const k in sel) delete sel[k]; drawSel(); };
  if ($('#feedSel')) $('#feedSel').onclick = () => {
    const list = []; Object.entries(sel).forEach(([f, n]) => { for (let i = 0; i < n; i++) list.push(f); });
    if (st === 0 && eggFed(g) >= 8) return confirmBox('もう十分に光っております。<br>それでもあげますか？', 'あげる', () => feed(list), 'やめる');
    feed(list);
  };
  const fa = $('#feedAll'); if (fa) fa.onclick = () => {
    const all = []; Object.entries(s.inventory).forEach(([f, n]) => { for (let i = 0; i < n; i++) all.push(f); });
    if (st === 0 && eggFed(g) >= 8) return confirmBox('もう十分に光っております。<br>残りは取っておかれますか？', 'それでもあげる', () => feed(all), '取っておく');
    if (st === 0 && eggFed(g) + all.length > 8) { const need = 8 - eggFed(g); return confirmBox(`あと${need}個あげれば、卵は十分に光ります。<br>${need}個だけあげて、残りは取っておかれますか？`, '全部あげる', () => feed(all), need + '個だけにする', () => feed(all.slice(0, need))); }
    feed(all);
  };
}
function chartFollowers(accs) {
  const ids = accs.map(a => a.id); const recs = S.records.filter(r => r.type === 'followers' && ids.includes(r.accountId)).sort((a, b) => a.date.localeCompare(b.date));
  if (!recs.length) return '<p class="muted">まだ記録がありません</p>';
  const latest = {}; const pts = [];
  recs.forEach(r => { latest[r.accountId] = r.count; const tot = Object.values(latest).reduce((a, b) => a + b, 0); if (pts.length && pts[pts.length - 1].d === r.date) pts[pts.length - 1].v = tot; else pts.push({ d: r.date, v: tot }); });
  return svgLine(pts.map(p => [p.d.slice(5), p.v]));
}
function chartSales(accs) {
  const ids = accs.map(a => a.id); const m = {};
  S.records.filter(r => r.type === 'sales' && ids.includes(r.accountId)).forEach(r => { const k = r.end.slice(0, 7); m[k] = (m[k] || 0) + r.amount; });
  const ks = Object.keys(m).sort().slice(-12); if (!ks.length) return '<p class="muted">まだ記録がありません</p>';
  return svgBars(ks.map(k => [k.slice(2).replace('-', '/'), m[k]]));
}
function svgLine(pts) {
  const W = 320, H = 140, pad = 28; const max = Math.max(...pts.map(p => p[1]), 1);
  const x = i => pad + (pts.length === 1 ? (W - pad * 2) / 2 : i * (W - pad * 2) / (pts.length - 1)); const y = v => H - 22 - v / max * (H - 40);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}"><polyline fill="none" stroke="#e0855a" stroke-width="3" points="${pts.map((p, i) => x(i) + ',' + y(p[1])).join(' ')}"/>${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p[1])}" r="3.5" fill="#e0855a"/>`).join('')}<text x="${x(pts.length - 1)}" y="${y(pts[pts.length - 1][1]) - 8}" text-anchor="end">${num(pts[pts.length - 1][1])}</text><text x="${pad}" y="${H - 4}">${pts[0][0]}</text><text x="${W - pad}" y="${H - 4}" text-anchor="end">${pts[pts.length - 1][0]}</text></svg>`;
}
function svgBars(d) {
  const W = 320, H = 140; const max = Math.max(...d.map(x => x[1]), 1); const bw = (W - 20) / d.length;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${d.map((v, i) => { const h = v[1] / max * (H - 42); return `<rect x="${10 + i * bw + bw * .15}" y="${H - 20 - h}" width="${bw * .7}" height="${h}" rx="3" fill="#e8b04a"/><text x="${10 + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${v[0]}</text>`; }).join('')}<text x="${W - 10}" y="14" text-anchor="end">最高 ${yen(max)}</text></svg>`;
}

// ===== 森 =====
let forestKind = 'common';
function treeImg(kind, t) {
  const base = kind === 'common' ? ['a14', 'a15', 'a16', 'a17', 'a18'] : ['a26', 'a27', 'a28', 'a29', 'a30'];
  if (t.pending > 0) return base[4];
  if (t.lv === 0) return t.min > 0 ? base[1] : base[0];
  const p = (t.min % MIN_PER_LEVEL) / MIN_PER_LEVEL; return p < .5 ? base[2] : base[3];
}
function renderForest(sc) {
  const s = compute();
  const trees = forestKind === 'common' ? COMMON_TREES : activeUnique();
  const bg = forestKind === 'common' ? 'a13' : 'a25';
  // 奥と手前を交互に置く（奥の木は少し小さく）。奥→手前の順に重ねる
  const slots = [[429, 612, .8], [620, 806, 1], [835, 591, .8], [1004, 797, 1], [1220, 612, .8], [1390, 806, 1]];
  const order = [0, 2, 4, 1, 3, 5];
  const parts = order.filter(i => trees[i]).map(i => {
    const t = trees[i]; const d = s.tree[t.id] || { lv: 0, min: 0, pending: 0 }; const id = treeImg(forestKind, d);
    const [x, y, k] = slots[i];
    const w = (id === 'a14' || id === 'a26' ? 150 : id === 'a15' || id === 'a27' ? 220 : 300) * k;
    const th = w * IMG_META[id].h / IMG_META[id].w;
    return img(id, x, y, w, 'tree tap' + (d.pending ? ' ripe' : '') + '" data-t="' + t.id) + `<div class="tlabel tap" data-t="${t.id}" style="left:${x - 105 * k}px;top:${y - th - 44 * k}px;width:${210 * k}px;font-size:${20 * k}px">${esc(t.name)}<b>Lv${d.lv}</b></div>`;
  });
  const thresholds = [5, 10, 20, 30, 50, 75, 100, 150, 200]; const glow = thresholds.filter(t => s.treeLvSum >= t).length;
  let dots = ''; for (let i = 0; i < 6 + glow * 8; i++) { const r = hash('d' + i); dots += `<i style="left:${r % 1536}px;top:${200 + (r >> 8) % 750}px;animation-delay:${(r % 50) / 10}s"></i>`; }
  sc.innerHTML = `<div class="hscroll" id="hs"><div id="spacer"></div><div class="world" id="world">
    <img class="bg" src="${IMG(bg)}" style="left:0;top:0;width:1536px;height:1024px" alt="">
    <div class="sparkles ${forestKind}">${dots}</div>${parts.join('')}
  </div></div>
  ${trees.some(t => s.tree[t.id] && s.tree[t.id].pending > 0) ? '<button class="harvest-all" id="hvAll">🧺 まとめて収穫</button>' : ''}
  <div class="hud-top forest-switch"><button class="${forestKind === 'common' ? 'on' : ''}" data-k="common">共通スキルの森</button><button class="${forestKind === 'unique' ? 'on' : ''}" data-k="unique">ユニークスキルの森</button></div>`;
  fitWorld();
  { const H = innerHeight - $('#tabbar').offsetHeight; $('#hs').scrollLeft = 230 * H / 1024; }
  sc.querySelectorAll('.forest-switch button').forEach(b => b.onclick = () => { forestKind = b.dataset.k; render(); });
  const hv = $('#hvAll'); if (hv) hv.onclick = () => harvestTrees(trees.map(t => t.id));
  sc.querySelectorAll('[data-t]').forEach(el => el.onclick = () => { const d = compute().tree[el.dataset.t]; if (d && d.pending > 0) harvest(el.dataset.t); else openTree(el.dataset.t); });
}
function harvest(id) { harvestTrees([id]); }
function harvestTrees(ids) {
  const before = compute(); const got = [];
  ids.forEach(id => { const t = before.tree[id]; if (!t || !t.pending) return; got.push(...t.harvest.slice(t.got, t.lv)); S.harvested[id] = t.lv; });
  got.forEach(f => S.harvestLog.push({ f, d: ymd() }));
  if (!got.length) return;
  const s = compute(); const { newA } = syncAch(s); save();
  render();
  const say = pick(['見事な実でございます。お嬢様の学びの結晶ですね', 'よく実りました。モンスターたちも喜びますよ', '収穫でございます！ ……ひとつ、つまみ食いしたくなるほどおいしそうです']);
  const cnt = {}; got.forEach(f => cnt[f] = (cnt[f] || 0) + 1);
  const FR = [...COMMON_FRUITS, ...UNIQUE_FRUITS];
  modal(`<h2>収穫しました！</h2><div class="harvest">${got.map((f, i) => `<img src="${IMG(f)}" style="animation-delay:${Math.min(i, 12) * .12}s" alt="">`).join('')}</div><p>${Object.entries(cnt).map(([f, n]) => esc(FR.find(x => x.id === f).name) + (n > 1 ? ' ×' + n : '')).join('、')}</p><p class="kuro-line">${say}</p>${newA.map(a => `<p class="pop-ach">実績解除：${esc(a.name)}</p>`).join('')}${newA.length ? '<p class="muted">→ ポストにお祝いの手紙が届きました</p>' : ''}<button class="btn" data-close>閉じる</button>`);
}
function openTree(id) {
  const s = compute(); const d = s.tree[id]; const rest = MIN_PER_LEVEL - d.min % MIN_PER_LEVEL;
  const memos = S.records.filter(r => r.type === 'study' && r.treeId === id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const fr = {}; d.harvest.slice(0, d.got).forEach(f => fr[f] = (fr[f] || 0) + 1);
  sheet(treeName(id) + 'の木', `<p class="big">Lv ${d.lv}</p><p>勉強の合計 ${minText(d.min)}</p><div class="bar big"><i style="width:${(d.min % MIN_PER_LEVEL)}%"></i></div><p class="muted">次の実が落ちるまで あと ${minText(rest)}</p>
  <h4>この木で収穫した実</h4>${Object.keys(fr).length ? `<div class="fruits">${Object.entries(fr).map(([f, n]) => `<div class="fruit"><img src="${IMG(f)}" alt=""><span>×${n}</span></div>`).join('')}</div>` : '<p class="muted">まだありません</p>'}
  <h4>最近の記録</h4>${memos.length ? memos.map(r => `<p class="rec-line"><small>${r.date.slice(5).replace('-', '/')}</small> ${minText(r.minutes)}${r.memo ? '　' + esc(r.memo) : ''}</p>`).join('') : '<p class="muted">まだありません</p>'}`);
}

// ===== 記録 =====
function openRecordPicker() {
  const recent = [...S.records].sort((a, b) => b.created.localeCompare(a.created)).slice(0, 3);
  sheet('何を記録する？', `<div class="pick3">
    <button class="pk sales" data-k="sales"><i>¥</i><b>売上</b><small>いくら売れた？</small></button>
    <button class="pk fol" data-k="followers"><i>人</i><b>フォロワー</b><small>今何人？</small></button>
    <button class="pk study" data-k="study"><i>芽</i><b>勉強</b><small>何を学んだ？</small></button></div>
    <h4>最近の記録</h4>${recent.length ? recent.map(r => `<p class="rec-line">${recText(r)}</p>`).join('') : '<p class="muted">まだ記録がありません</p>'}
    <button class="btn ghost" id="toList">記録の一覧（直す・消す）</button>`, null, null, true);
  document.querySelectorAll('.pk').forEach(b => b.onclick = () => {
    const k = b.dataset.k;
    if (k !== 'study' && !S.accounts.length) { kuroSay('アカウントができたら、記録いたしましょう。メニューの「アカウント」から登録できます。勉強は今すぐ記録できますよ'); return; }
    openForm(k);
  });
  $('#toList').onclick = openList;
}
function recText(r) {
  const d = '<small>' + r.date.slice(5).replace('-', '/') + '</small> ';
  if (r.type === 'sales') return d + '売上　' + esc(accName(r.accountId)) + '　' + yen(r.amount);
  if (r.type === 'followers') return d + 'フォロワー　' + esc(accName(r.accountId)) + '　' + num(r.count) + '人';
  return d + '勉強　' + esc(treeName(r.treeId)) + '　' + minText(r.minutes);
}
function kuroSay(t) { const el = $('.sheet-kuro'); if (el) { el.querySelector('p').textContent = t; el.classList.add('show'); } else toast(t); }
function lastOf(type) { return [...S.records].filter(r => r.type === type).sort((a, b) => b.created.localeCompare(a.created))[0]; }

function openForm(type, edit) {
  const r = edit ? { ...edit } : {};
  const accChips = () => S.accounts.map(a => `<button class="chip ${r.accountId === a.id ? 'on' : ''}" data-acc="${a.id}">${esc(a.name)}</button>`).join('');
  if (!edit) { const l = lastOf(type); r.accountId = l ? l.accountId : (S.accounts[0] && S.accounts[0].id); if (type === 'study') r.treeId = l ? l.treeId : null; }
  let html = '';
  if (type === 'sales') {
    r.period = r.period || 'month';
    html = `<label>アカウント</label><div class="chips" id="accs">${accChips()}</div>
    <label>期間</label><div class="chips" id="per">${[['day', '今日'], ['week', '1週間'], ['month', '先月'], ['custom', '期間を選ぶ']].map(([k, t]) => `<button class="chip ${r.period === k ? 'on' : ''}" data-p="${k}">${t}</button>`).join('')}</div>
    <div class="dates"><input type="date" id="dStart"><span>〜</span><input type="date" id="dEnd"></div>
    <label>金額</label><div class="amount"><input id="amt" inputmode="numeric" placeholder="0" value="${r.amount ? r.amount : ''}"><span>円</span></div>`;
  } else if (type === 'followers') {
    html = `<label>アカウント</label><div class="chips" id="accs">${accChips()}</div>
    <label>今のフォロワー数</label><div class="amount"><input id="amt" inputmode="numeric" placeholder="0" value="${r.count ?? ''}"><span>人</span></div>
    <label>日付</label><input type="date" id="dEnd" class="date1">`;
  } else {
    r.minutes = r.minutes || 0; r.taps = edit ? null : { 10: 0, 30: 0, 60: 0 };
    html = `<label>共通スキルの森</label><div class="chips two" id="trees">${COMMON_TREES.map(t => `<button class="chip ${r.treeId === t.id ? 'on' : ''}" data-tree="${t.id}">${esc(t.name)}</button>`).join('')}</div>
    <label>ユニークスキルの森</label><div class="chips two" id="trees2">${activeUnique().map(t => `<button class="chip ${r.treeId === t.id ? 'on' : ''}" data-tree="${t.id}">${esc(t.name)}</button>`).join('')}</div>
    <label>どのくらい？（押した回数だけ足されます）</label>
    <div class="taps">${[10, 30, 60].map(m => `<button class="tapbtn" data-m="${m}">＋${m === 60 ? '1時間' : m + '分'}<i></i></button>`).join('')}</div>
    <div class="total"><span>合計</span><b id="tot">${minText(r.minutes)}</b><button id="reset">やり直し</button></div>
    <p class="muted" id="xp"></p>
    <label>ひとことメモ（なくてOK）</label><input id="memo" class="memo" placeholder="例：講座の第3回を見た" value="${esc(r.memo || '')}">
    <label>日付</label><input type="date" id="dEnd" class="date1">`;
  }
  const titles = { sales: '売上を記録', followers: 'フォロワーを記録', study: '勉強を記録' };
  html += `<div class="sheet-kuro"><img src="${IMG('a03')}" alt=""><p></p></div><button class="btn" id="saveRec">${edit ? '直して保存' : '記録する'}</button>`;
  sheet(edit ? titles[type].replace('記録', '直す') : titles[type], html, null, edit ? openList : openRecordPicker, true);
  const dEnd = $('#dEnd'), dStart = $('#dStart');
  function setPeriod() {
    const t = new Date();
    if (r.period === 'day') { dStart.value = dEnd.value = ymd(t); }
    else if (r.period === 'week') { dEnd.value = ymd(t); const s = new Date(t); s.setDate(s.getDate() - 6); dStart.value = ymd(s); }
    else if (r.period === 'month') { const e = new Date(t.getFullYear(), t.getMonth(), 0); const s = new Date(e.getFullYear(), e.getMonth(), 1); dStart.value = ymd(s); dEnd.value = ymd(e); }
    dStart.disabled = dEnd.disabled = r.period !== 'custom';
  }
  if (type === 'sales') { if (edit) { dStart.value = r.start; dEnd.value = r.end; r.period = 'custom'; document.querySelectorAll('#per .chip').forEach(c => c.classList.toggle('on', c.dataset.p === 'custom')); dStart.disabled = dEnd.disabled = false; } else setPeriod(); }
  else dEnd.value = edit ? r.date : ymd();
  document.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => { r.accountId = b.dataset.acc; document.querySelectorAll('[data-acc]').forEach(x => x.classList.toggle('on', x === b)); hint(); });
  document.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { r.period = b.dataset.p; document.querySelectorAll('[data-p]').forEach(x => x.classList.toggle('on', x === b)); setPeriod(); });
  document.querySelectorAll('[data-tree]').forEach(b => b.onclick = () => { r.treeId = b.dataset.tree; document.querySelectorAll('[data-tree]').forEach(x => x.classList.toggle('on', x === b)); upd(); });
  const amt = $('#amt'); if (amt) amt.oninput = () => { amt.value = amt.value.replace(/[^0-9]/g, ''); };
  function upd() {
    if (type !== 'study') return;
    $('#tot').textContent = minText(r.minutes);
    if (r.taps) document.querySelectorAll('.tapbtn').forEach(b => { const n = r.taps[b.dataset.m]; b.querySelector('i').textContent = n || ''; b.classList.toggle('on', n > 0); });
    if (r.treeId && r.minutes) { const s = compute(); const cur = s.tree[r.treeId].min - (edit ? edit.minutes : 0); const ups = Math.floor((cur + r.minutes) / MIN_PER_LEVEL) - Math.floor(cur / MIN_PER_LEVEL); $('#xp').textContent = `→ ${treeName(r.treeId)}の木に 経験値 +${Math.floor(r.minutes / 10)}${ups ? `（${ups}レベルアップ！）` : ''}`; }
    else $('#xp').textContent = '';
  }
  document.querySelectorAll('.tapbtn').forEach(b => b.onclick = () => { const m = +b.dataset.m; r.minutes += m; if (r.taps) r.taps[m]++; upd(); });
  const rs = $('#reset'); if (rs) rs.onclick = () => { r.minutes = 0; if (r.taps) r.taps = { 10: 0, 30: 0, 60: 0 }; upd(); };
  function hint() {
    if (type === 'sales') { const l = [...S.records].filter(x => x.type === 'sales' && x.accountId === r.accountId && (!edit || x.id !== edit.id)).sort((a, b) => b.end.localeCompare(a.end))[0]; kuroSay(l ? `前回の記録：${l.start.slice(5).replace('-', '/')}〜${l.end.slice(5).replace('-', '/')}　${yen(l.amount)}` : 'この子の初めての売上記録でございますね'); }
    if (type === 'followers') { const l = [...S.records].filter(x => x.type === 'followers' && x.accountId === r.accountId && (!edit || x.id !== edit.id)).sort((a, b) => b.date.localeCompare(a.date))[0]; kuroSay(l ? `前回 ${l.date.slice(5).replace('-', '/')}：${num(l.count)}人` : '初めてのフォロワー記録でございますね'); }
    if (type === 'study') kuroSay('学んだ時間を、ボタンで足してくださいませ');
  }
  hint(); upd();
  $('#saveRec').onclick = () => {
    const before = snapshot();
    let rec = { id: edit ? edit.id : uid(), type, created: edit ? edit.created : new Date().toISOString() };
    if (type === 'sales') {
      const a = parseInt(amt.value, 10); if (!r.accountId) return kuroSay('アカウントを選んでくださいませ'); if (!a && a !== 0 || isNaN(a)) return kuroSay('金額を入れてくださいませ');
      if (!dStart.value || !dEnd.value || dStart.value > dEnd.value) return kuroSay('期間をご確認くださいませ');
      rec = { ...rec, accountId: r.accountId, start: dStart.value, end: dEnd.value, date: dEnd.value, amount: a };
      const ov = S.records.find(x => x.type === 'sales' && x.accountId === rec.accountId && x.id !== rec.id && !(x.end < rec.start || x.start > rec.end));
      if (ov && !r.overOk) { r.overOk = true; return kuroSay(`お嬢様、${ov.start.slice(5).replace('-', '/')}〜${ov.end.slice(5).replace('-', '/')}（${yen(ov.amount)}）と期間が重なっております。このまま記録してよろしければ、もう一度「記録する」を押してくださいませ`); }
    } else if (type === 'followers') {
      const c = parseInt(amt.value, 10); if (!r.accountId) return kuroSay('アカウントを選んでくださいませ'); if (isNaN(c)) return kuroSay('人数を入れてくださいませ');
      rec = { ...rec, accountId: r.accountId, count: c, date: dEnd.value || ymd() };
    } else {
      if (!r.treeId) return kuroSay('どの木の勉強か、選んでくださいませ'); if (!r.minutes) return kuroSay('時間を足してくださいませ');
      rec = { ...rec, treeId: r.treeId, minutes: r.minutes, memo: $('#memo').value.trim(), date: dEnd.value || ymd() };
    }
    if (edit) { S.records = S.records.map(x => x.id === rec.id ? rec : x); reconcile(); } else S.records.push(rec);
    afterChange(before, rec, !!edit);
  };
}
function snapshot() { const s = compute(); return { level: s.level, house: s.house.name, garden: { ...s.garden }, ranch: [...s.ranch], stage: { ...s.stage }, tree: Object.fromEntries(Object.entries(s.tree).map(([k, v]) => [k, v.lv])), harvest: s.harvested, maxMonth: s.maxMonth }; }
function afterChange(before, rec, isEdit) {
  const s = compute(); const { newA, newT } = syncAch(s); save();
  const lines = []; const msgs = [];
  if (!isEdit && rec) {
    if (rec.type === 'sales') { lines.push(line('rec_sales', { '金額': num(rec.amount) })); msgs.push(`<p class="pop-main">売上 ${yen(rec.amount)}</p>`); }
    if (rec.type === 'followers') { const prev = S.records.filter(x => x.type === 'followers' && x.accountId === rec.accountId && x.id !== rec.id).sort((a, b) => b.date.localeCompare(a.date))[0]; const diff = prev ? rec.count - prev.count : rec.count; lines.push(line('rec_followers', { 'フォロワー数': num(s.followers), '増えた人数': num(Math.max(0, diff)) })); msgs.push(`<p class="pop-main">フォロワー ${num(rec.count)}人</p>`); }
    if (rec.type === 'study') {
      const t = s.tree[rec.treeId]; lines.push(line('rec_study', { '木の名前': treeName(rec.treeId), '合計時間': minText(rec.minutes) }));
      msgs.push(`<p class="pop-tree">${esc(treeName(rec.treeId))}の木</p><p class="pop-main">経験値 +${Math.floor(rec.minutes / 10)}</p><div class="bar big"><i style="width:${t.min % MIN_PER_LEVEL}%"></i></div><p class="muted">次の実まで あと ${minText(MIN_PER_LEVEL - t.min % MIN_PER_LEVEL)}</p>`);
      const ups = t.lv - (before.tree[rec.treeId] || 0); if (ups > 0) msgs.push(`<p class="pop-good">${esc(treeName(rec.treeId))}の木に実がなりました！<br><small>森で木をタップすると収穫できます</small></p>`);
    }
    const today = ymd(); if (S.records.filter(x => x.created.slice(0, 10) === today).length >= 3 && Math.random() < .4) lines.push(line('rec_many'));
  }
  if (s.level > before.level) { msgs.push(`<p class="pop-good">レベルアップ！ Lv${s.level}</p>`); lines.push(line('cel_level', { 'レベル': s.level })); kaniMood = 'go'; }
  if (s.house.name !== before.house) { msgs.push(`<p class="pop-good">${esc(s.house.name)}が完成しました！</p>`); lines.push(line('cel_house', { '家の名前': s.house.name })); }
  { const gk = Object.keys(s.garden).filter(k => s.garden[k] > before.garden[k]); if (gk.length) { msgs.push(`<p class="pop-good">お庭の${gk.map(k => GARDEN[k].name).join('・')}が新しくなりました</p>`); lines.push(line('cel_garden')); } }
  s.ranch.filter(id => !before.ranch.includes(id)).forEach(id => { const p = RANCH_PARTS.find(x => x.id === id); msgs.push(`<p class="pop-good">牧場に${p.name}ができました</p>`); lines.push(line('cel_ranch', { '部品名': p.name })); });
  S.genres.forEach(g => { if (s.stage[g.id] > (before.stage[g.id] || 0) && before.stage[g.id] >= 1) { msgs.push(`<p class="pop-good">${esc(g.monsterName)}が進化しました！</p>`); lines.push(line('evo_evolve', { 'モンスター名': g.monsterName })); kaniMood = 'go'; } });
  if (s.maxMonth > before.maxMonth && before.maxMonth > 0) msgs.push('<p class="pop-good">月の売上、自己ベスト更新！</p>');
  if (newA.length > 4) msgs.push(`<p class="pop-ach">実績解除 ${newA.length}個！</p><p class="ach-list">${newA.map(a => esc(a.name)).join('／')}</p>`);
  else newA.forEach(a => msgs.push(`<p class="pop-ach">実績解除：${esc(a.name)}</p>`));
  if (newA.length) { lines.push(line('cel_ach', { '実績名': newA[newA.length - 1].name })); kaniMood = kaniMood || 'go'; }
  newT.forEach(t => { msgs.push(`<p class="pop-ach">称号：${esc(t.name)}</p>`); lines.push(line('cel_title', { '称号': t.name })); });
  if (newA.length || newT.length) msgs.push('<p class="muted">→ ポストにお祝いの手紙が届きました</p>');
  if (!kaniMood && !isEdit) kaniMood = 'joy';
  queue.length = 0; lines.filter(Boolean).forEach(l => queue.push(l));
  closeOverlay();
  if (isEdit) { toast('直しました'); go('home'); return; }
  go('home');
  modal(`<h2>記録しました！</h2>${msgs.join('')}<div class="row2"><button class="btn ghost" data-close>閉じる</button><button class="btn" id="again">続けて記録</button></div>`);
  $('#again').onclick = () => { closeOverlay(); openForm(rec.type); };
}
function openList() {
  const recs = [...S.records].sort((a, b) => (b.date + b.created).localeCompare(a.date + a.created));
  sheet('記録の一覧', recs.length ? recs.map(r => `<div class="li"><div>${recText(r)}${r.type === 'study' && r.memo ? `<br><small>${esc(r.memo)}</small>` : ''}</div><div class="li-btn"><button data-ed="${r.id}">直す</button><button class="del" data-del="${r.id}">消す</button></div></div>`).join('') + '<div class="sheet-kuro show"><img src="' + IMG('a03') + '" alt=""><p>消すと、その記録で育った木やレベルも元に戻ります</p></div>' : '<p class="muted">まだ記録がありません</p>', null, null, true);
  document.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => { const r = S.records.find(x => x.id === b.dataset.ed); openForm(r.type, r); });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const r = S.records.find(x => x.id === b.dataset.del);
    confirmBox('この記録を消しますか？<br><small>' + recText(r) + '</small>', '消す', () => { S.records = S.records.filter(x => x.id !== r.id); reconcile(); const s = compute(); syncAch(s); save(); toast('消しました'); openList(); });
  });
}

// ===== メニュー =====
function renderMenu(sc) {
  const s = compute(); const unread = S.letters.filter(l => !l.read).length;
  sc.innerHTML = `<div class="menu">
    <div class="menu-head"><img src="${IMG('a02')}" alt=""><div><small>${esc(currentTitle())}</small><b>Lv ${s.level}　${esc(s.house.name)}</b></div></div>
    ${[['zukan', '📖', '図鑑', '実績・モンスター・果実'], ['status', '👑', '主人公', 'レベル・総売上・勉強時間'], ['accounts', '📱', 'アカウント', '登録・一覧'], ['list', '📝', '記録の一覧', '直す・消す'], ['post', '✉️', 'ポスト', unread ? `未読 ${unread}通` : 'これまでの手紙'], ['settings', '⚙️', '設定', '季節・バックアップ']].map(([k, i, t, d]) => `<button class="mi" data-m="${k}"><span>${i}</span><b>${t}</b><small>${d}</small></button>`).join('')}
    ${storageOK ? '' : '<p class="warn">この画面ではデータを保存できていません。設定からバックアップを書き出してください。</p>'}
  </div>`;
  sc.querySelectorAll('.mi').forEach(b => b.onclick = () => ({ zukan: openZukan, status: openStatus, accounts: openAccounts, list: openList, post: openPost, settings: openSettings })[b.dataset.m]());
}
function openZukan(kind = 'ach') {
  const s = compute(); const FR = [...COMMON_FRUITS, ...UNIQUE_FRUITS];
  const prog = (got, all) => `<div class="zprog"><span>${got} / ${all}</span><div class="zbar"><i style="width:${all ? got / all * 100 : 0}%"></i></div></div>`;
  const head = t => `<h4 class="zhead"><span>${t}</span></h4>`;
  const says = { ach: 'お嬢様がこれまでに成し遂げられたことの記録でございます', mon: '牧場の仲間たちの記録でございます。みんな、お嬢様が育てた子たちですよ', fruit: 'お嬢様のコレクションでございます。どれも学びの結晶ですね' };
  let body = `<div class="ribbons">${[['ach', '実績'], ['mon', 'モンスター'], ['fruit', '果実']].map(([k, t]) => `<button class="rb ${k === kind ? 'on' : ''}" data-z="${k}">${t}</button>`).join('')}</div>
  <div class="zkuro"><img src="${IMG('b41')}" alt=""><p>${says[kind]}</p></div>`;
  if (kind === 'ach') {
    const got = ACHIEVEMENTS.filter(a => S.ach[a.id]).length;
    body += prog(got, ACHIEVEMENTS.length);
    body += ACH_CATS.map(c => { const list = ACHIEVEMENTS.filter(a => a.cat === c); const g = list.filter(a => S.ach[a.id]).length;
      return head(c) + prog(g, list.length) + `<div class="badges">${list.map(a => `<div class="bdg ${S.ach[a.id] ? 'got' : ''}" style="background-image:url(${IMG('b42')})"><b>${S.ach[a.id] ? esc(a.name) : '？？？'}</b><small>${S.ach[a.id] ? esc(a.desc) : ''}</small></div>`).join('')}</div>`; }).join('');
  } else if (kind === 'mon') {
    body += prog(S.genres.filter(g => g.hatchedAt).length, S.genres.length);
    body += S.genres.map(g => { const st = s.stage[g.id]; const p = GENRE_PRESET[g.preset];
      // 見たことのある姿だけ絵を出し、まだの段階は「？」にする（姿が決まっていないモンスターでも崩れない）
      const cells = [`<img src="${IMG('a11')}" alt="">`].concat([0, 1, 2, 3].map(i => (p && i < st) ? `<img src="${IMG(p.imgs[i])}" alt="">` : '<i class="qm">？</i>'));
      const chain = cells.join('<span class="arr">›</span>');
      return `<div class="zmon" style="background-image:url(${IMG('a12')})"><div class="zmon-in"><img class="zmon-main" src="${IMG(monsterImg(g, st))}" alt=""><div><h3>${esc(g.monsterName || g.name + 'の卵')}</h3><p>${esc(p ? p.species : g.name + 'のモンスター')}${st ? '・第' + st + '形態' : '・まだ卵'}</p><p class="zdate">${g.hatchedAt ? '生まれた日 ' + g.hatchedAt.replace(/-/g, '/') : '卵が届いた日 ' + (g.eggAt || '').replace(/-/g, '/')}</p></div></div>${chain ? `<div class="evo">${chain}</div>` : ''}</div>`; }).join('');
  } else {
    const log = S.harvestLog || [];
    const first = f => { const e = log.find(x => x.f === f); return e ? e.d : null; };
    const shelf = (t, list) => head(t) + prog(list.filter(f => s.harvestedMap[f.id]).length, list.length) + `<div class="shelf">${[0, 3].map(i => `<div class="shelf-row">${list.slice(i, i + 3).map(f => `<button class="jar ${s.harvestedMap[f.id] ? '' : 'locked'}" data-fr="${f.id}"><img src="${IMG(f.id)}" alt=""><span>${s.harvestedMap[f.id] ? esc(f.name) : '？？？'}</span></button>`).join('')}</div>`).join('')}</div>`;
    body += shelf('共通の森の果実', COMMON_FRUITS) + shelf('ユニークの森の果実', UNIQUE_FRUITS);
    sheet('図鑑', body, null, null, true); $('.sheet').classList.add('book');
    document.querySelectorAll('[data-z]').forEach(b => b.onclick = () => openZukan(b.dataset.z));
    document.querySelectorAll('.jar').forEach(b => b.onclick = () => {
      const f = b.dataset.fr; const n = s.harvestedMap[f]; if (!n) return toast('まだ収穫したことのない実です');
      const d = first(f);
      const box = document.createElement('div'); box.className = 'confirm';
      box.innerHTML = `<div class="cbox"><img src="${IMG(f)}" style="width:110px" alt=""><h3>${esc(FR.find(x => x.id === f).name)}</h3><p>これまでに ${n}個 収穫<br>今持っている数 ${s.inventory[f]}個<br>初めて収穫した日 ${d ? d.replace(/-/g, '/') : '（記録なし）'}</p><button class="btn" data-c="1">閉じる</button></div>`;
      document.body.appendChild(box); box.querySelector('[data-c]').onclick = () => box.remove();
    });
    return;
  }
  sheet('図鑑', body, null, null, true); $('.sheet').classList.add('book');
  document.querySelectorAll('[data-z]').forEach(b => b.onclick = () => openZukan(b.dataset.z));
}
function openStatus() {
  const s = compute();
  sheet('主人公', `<div class="stat"><span>レベル</span><b>Lv ${s.level}</b></div><div class="stat"><span>総売上</span><b>${yen(s.totalSales)}</b></div><div class="stat"><span>次のレベルまで</span><b>${s.level >= 100 ? '最高レベル！' : yen(salesForLevel(s.level + 1) - s.totalSales)}</b></div><div class="stat"><span>お住まい</span><b>${esc(s.house.name)}</b></div><div class="stat"><span>勉強の合計</span><b>${minText(s.studyMin)}</b></div><div class="stat"><span>合計フォロワー</span><b>${num(s.followers)}人</b></div><div class="stat"><span>月の売上の最高</span><b>${yen(s.maxMonth)}</b></div><div class="stat"><span>実績</span><b>${Object.keys(S.ach).length} / ${ACHIEVEMENTS.length}</b></div>
  <h4>もらった称号</h4>${TITLES.filter(t => S.titles[t.id]).map(t => `<p>🏅 ${esc(t.name)}</p>`).join('')}`);
}
function openAccounts() {
  sheet('アカウント', (S.accounts.length ? S.accounts.map(a => `<div class="li"><div><b>${esc(a.name)}</b><br><small>${esc((S.genres.find(g => g.id === a.genre) || {}).name || '')}${a.sns ? '・' + esc(a.sns) : ''}</small></div><div class="li-btn"><button class="del" data-del="${a.id}">消す</button></div></div>`).join('') : '<p class="muted">まだアカウントがありません</p>') + `<button class="btn" id="addAcc">アカウントを追加</button><h4>ジャンル</h4>${S.genres.map(g => `<div class="li"><div><b>${esc(g.name)}</b><br><small>${g.hatchedAt ? esc(g.monsterName) + 'が牧場にいます' : 'まだ卵です'}</small></div>${!g.hatchedAt ? `<div class="li-btn"><button class="del" data-quit="${g.id}">やめる</button></div>` : ''}</div>`).join('')}<button class="btn ghost" id="addGenre">新しいジャンルを始める</button>`);
  $('#addAcc').onclick = addAccount; $('#addGenre').onclick = addGenre;
  document.querySelectorAll('[data-quit]').forEach(b => b.onclick = () => {
    const g = S.genres.find(x => x.id === b.dataset.quit); const n = eggFed(g);
    confirmBox(`「${esc(g.name)}」の卵を、野生に帰しますか？<br><small>${n ? '卵にあげた実（' + n + '個）は戻りません。' : ''}勉強の記録と、収穫した実はそのまま残ります</small>`, '野生に帰す', () => {
      const t = S.uniqueTrees.find(x => x.id === g.treeId); if (t) t.retired = true;
      S.genres = S.genres.filter(x => x.id !== g.id);
      const s = compute(); syncAch(s); save(); openAccounts(); toast(g.name + 'の卵は、森へ帰っていきました…');
    });
  });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const a = S.accounts.find(x => x.id === b.dataset.del); const n = S.records.filter(r => r.accountId === a.id).length;
    if (n) return toast('記録が' + n + '件あるので消せません（先に記録を消してください）');
    confirmBox('「' + esc(a.name) + '」を消しますか？', '消す', () => { S.accounts = S.accounts.filter(x => x.id !== a.id); save(); openAccounts(); });
  });
}
function addAccount() {
  if (!S.genres.length) return toast('先に「新しいジャンルを始める」からジャンルを作ってください');
  sheet('アカウントを追加', `<label>アカウント名</label><input id="an" class="memo" placeholder="例：@moe_buppan">
  <label>ジャンル</label><div class="chips" id="gs">${S.genres.map((g, i) => `<button class="chip ${i === 0 ? 'on' : ''}" data-g="${g.id}">${esc(g.name)}</button>`).join('')}</div>
  <label>SNSの種類（なくてOK）</label><div class="chips" id="sns">${['Instagram', 'X', 'Threads', 'TikTok', 'YouTube', 'ブログ', 'その他'].map(t => `<button class="chip" data-s="${t}">${t}</button>`).join('')}</div>
  <button class="btn" id="saveAcc">登録する</button>`);
  let gid = S.genres[0].id, sns = '';
  document.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { gid = b.dataset.g; document.querySelectorAll('[data-g]').forEach(x => x.classList.toggle('on', x === b)); });
  document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { sns = sns === b.dataset.s ? '' : b.dataset.s; document.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x.dataset.s === sns)); });
  $('#saveAcc').onclick = () => {
    const name = $('#an').value.trim(); if (!name) return toast('アカウント名を入れてください');
    S.accounts.push({ id: uid(), name, genre: gid, sns, created: new Date().toISOString() });
    const g = S.genres.find(x => x.id === gid); save();
    if (!g.hatchedAt) { closeOverlay(); hatchFlow(g); } else { toast('登録しました'); openAccounts(); }
  };
}
function hatchFlow(g) {
  const p = GENRE_PRESET[g.preset];
  modal(`<div class="hatch"><img src="${IMG(EGG_IMG(8))}" class="shake" alt=""></div><p class="kuro-line">卵がまぶしく光っております…！ お嬢様、何かが生まれそうでございます</p><button class="btn" id="hNext">見守る</button>`);
  $('#hNext').onclick = () => {
    modal(`<div class="hatch"><img src="${IMG(p ? p.imgs[0] : EGG_IMG(8))}" class="pop" alt=""></div><p class="kuro-line">${esc(line('evo_birth') || '新しい命の誕生でございます')}</p><p class="kuro-line">${esc(LINES.naming[0][1])}</p>
      <input id="mn" class="memo" placeholder="名前を入れてください" maxlength="12"><button class="btn" id="hName">この名前にする</button>`);
    $('#hName').onclick = () => {
      const n = $('#mn').value.trim(); if (!n) return toast('名前を入れてください');
      confirmBox(`「${esc(n)}」でよろしいですか？<br><small>名前はあとから変えられません</small>`, 'この名前にする', () => {
        const before = snapshot(); g.monsterName = n; g.hatchedAt = ymd();
        queue.length = 0; queue.push(fill(LINES.named[0][1], { 'モンスター名': n })); kaniMood = 'joy';
        const s = compute(); const { newA } = syncAch(s); save(); closeOverlay(); go('home');
        if (newA.length) modal(`<h2>${esc(n)}が生まれました！</h2>${newA.map(a => `<p class="pop-ach">実績解除：${esc(a.name)}</p>`).join('')}<p class="muted">→ ポストにお祝いの手紙が届きました</p><button class="btn" data-close>閉じる</button>`);
      }, 'もう一度考える');
    };
  };
}
function addGenre() {
  if (S.genres.length >= 6) return toast('ジャンルは6つまでです');
  sheet('新しいジャンルを始める', `<p class="muted">市場調査をして「いけそう」と思ったジャンルを登録すると、ユニークの森にそのジャンルの木が立ち、牧場にアイデアの卵が届きます。</p>
  <label>ジャンル名</label><input id="gn" class="memo" placeholder="例：恋愛"><label>木の名前</label><input id="tn" class="memo" placeholder="例：恋愛の知恵"><button class="btn" id="saveG">始める</button>`);
  $('#saveG').onclick = () => {
    const gn = $('#gn').value.trim(), tn = $('#tn').value.trim() || gn; if (!gn) return toast('ジャンル名を入れてください');
    if (activeUnique().length >= 6) return toast('ユニークの森の木は6本までです');
    const gid = 'g' + uid(), tid = 't' + uid();
    S.eggsEver = (S.eggsEver || 1) + 1; S.genresStarted = (S.genresStarted || 0) + 1;
    S.uniqueTrees.push({ id: tid, name: tn, genre: gid }); S.genres.push({ id: gid, name: gn, preset: null, treeId: tid, eggAt: ymd(), hatchedAt: null, monsterName: null, eggFed: 0 });
    const s = compute(); syncAch(s); save(); closeOverlay(); queue.push(line('evo_egg') || 'アイデアの卵が届きました'); go('ranch'); toast('アイデアの卵が届きました！');
  };
}
function openSettings() {
  sheet('設定', `<label>季節</label><div class="chips">${[['auto', '自動（今の季節）'], ['spring', '春'], ['summer', '夏'], ['autumn', '秋'], ['winter', '冬']].map(([k, t]) => `<button class="chip ${S.settings.season === k ? 'on' : ''}" data-se="${k}">${t}</button>`).join('')}</div>
  <h4>バックアップ</h4><p class="muted">記録はこのiPhoneの中に保存されています。ときどき書き出して、ファイルに保存しておいてください。</p>
  <button class="btn" id="exp">ファイルに書き出す</button><button class="btn ghost" id="cpy">文字としてコピーする</button><button class="btn ghost" id="imp">ファイルから読み込む</button><input type="file" id="impf" accept=".json,application/json" hidden><button class="btn ghost" id="pst">貼り付けて読み込む</button>
  <h4>そのほか</h4><button class="btn danger" id="wipe">すべてのデータを消す</button><p class="muted small">富豪物語 お試し版 0.1</p>`);
  document.querySelectorAll('[data-se]').forEach(b => b.onclick = () => { S.settings.season = b.dataset.se; save(); openSettings(); });
  $('#exp').onclick = exportData; $('#imp').onclick = () => $('#impf').click();
  $('#cpy').onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify(S)); toast('コピーしました。メモ帳などに貼り付けて保存してください'); } catch (e) { toast('コピーできませんでした'); } };
  $('#pst').onclick = () => {
    const d = document.createElement('div'); d.className = 'confirm';
    d.innerHTML = '<div class="cbox"><p>コピーしておいたバックアップの文字を貼り付けてください</p><textarea id="pta" class="memo" rows="5"></textarea><div class="row2"><button class="btn ghost" data-c="0">やめる</button><button class="btn" data-c="1">読み込む</button></div></div>';
    document.body.appendChild(d);
    d.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { const t = d.querySelector('#pta').value; d.remove(); if (b.dataset.c !== '1') return; try { const x = JSON.parse(t); if (!x || x.v !== 1 || !Array.isArray(x.records)) throw 0; confirmBox('今のデータを、このバックアップで置き換えますか？', '置き換える', () => { S = x; save(); closeOverlay(); toast('読み込みました'); go('home'); }); } catch (_) { toast('読み込めませんでした'); } });
  };
  $('#impf').onchange = e => { const f = e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { try { const d = JSON.parse(rd.result); if (!d || d.v !== 1 || !Array.isArray(d.records)) throw 0; confirmBox('今のデータを、このバックアップで置き換えますか？', '置き換える', () => { S = d; save(); closeOverlay(); toast('読み込みました'); go('home'); }); } catch (_) { toast('このファイルは読み込めませんでした'); } }; rd.readAsText(f); };
  $('#wipe').onclick = () => confirmBox('すべてのデータを消しますか？<br><small>元に戻せません。先にバックアップを書き出してください</small>', '消す', () => confirmBox('本当に消しますか？', '本当に消す', () => { S = freshState(); save(); location.reload(); }));
}
async function exportData() {
  const txt = JSON.stringify(S); const name = 'fugou-backup-' + ymd() + '.json';
  try {
    const file = new File([txt], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: '富豪物語のバックアップ' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  toast('書き出しました');
}

// ===== 重ねて出す画面（下から出るシート・中央の窓） =====
function sheet(title, body, onClose, onX, full) {
  const ov = $('#overlay'); ov.className = 'show';
  ov.innerHTML = `<div class="dim"></div><div class="sheet${full ? ' full' : ''}"><div class="grip"></div><div class="sh-head">${onX ? '<button class="back" data-back>‹</button>' : ''}<h2>${esc(title)}</h2><button class="x" data-close>×</button></div><div class="sh-body">${body}</div></div>`;
  wireClose(onClose);
  document.body.classList.toggle('fullopen', !!full);
  if (onX) { ov.querySelector('.x').onclick = () => { closeOverlay(); onX(); }; ov.querySelector('[data-back]').onclick = () => { closeOverlay(); onX(); }; }
}
function modal(body, onClose) {
  const ov = $('#overlay'); ov.className = 'show'; document.body.classList.remove('fullopen');
  ov.innerHTML = `<div class="dim"></div><div class="modal">${body}</div>`;
  wireClose(onClose);
}
function confirmBox(msg, ok, cb, cancel = 'やめる', onCancel) {
  const d = document.createElement('div'); d.className = 'confirm';
  d.innerHTML = `<div class="cbox"><p>${msg}</p><div class="row2"><button class="btn ghost" data-c="0">${cancel}</button><button class="btn" data-c="1">${ok}</button></div></div>`;
  document.body.appendChild(d);
  d.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { d.remove(); if (b.dataset.c === '1') cb(); else if (onCancel) onCancel(); });
}
function wireClose(onClose) {
  const ov = $('#overlay');
  ov.querySelectorAll('[data-close]').forEach(b => b.onclick = () => { closeOverlay(); onClose && onClose(); });
  ov.querySelector('.dim').onclick = () => { closeOverlay(); onClose && onClose(); };
}
function closeOverlay() { const ov = $('#overlay'); ov.className = ''; ov.innerHTML = ''; document.body.classList.remove('fullopen'); }

// ===== 起動 =====
function splash(first) {
  const ov = $('#overlay'); ov.className = 'show splash';
  const s = compute(); const done = s.level >= 100;
  ov.innerHTML = `<div class="splash-in"><img class="blur" src="${IMG('c04')}" alt=""><img class="main" src="${IMG('c04')}" alt=""><div class="logo"><b>富豪物語</b><span>～ボロ牧場から豪邸へ～</span></div><div class="splash-say"><em>クロ</em><p>${done ? 'お嬢様、ついに豪邸でございます' : 'お嬢様、豪邸までもう少しでございます'}</p></div><small class="tapto">タップしてはじめる</small></div>`;
  ov.onclick = () => { ov.onclick = null; closeOverlay(); if (first) intro(); else go('home'); };
}
function intro() {
  const steps = [
    ['a03', '本日よりお仕えいたします、執事のクロでございます。お嬢様の事業の歩みを、この牧場で一緒に育ててまいります'],
    ['a04', 'こちらが、お嬢様の最初のお住まい……テントでございます。お庭はまだ荒れておりますが、売上を記録するたびに整ってまいります'],
    ['a11', '牧場に「物販のアイデアの卵」が届きました。アカウントを作って登録すると、この卵がかえります'],
    ['a26', '森には「目利きの木」の苗が立ちました。勉強を記録すると木が育ち、実がなります。実は卵にあげられますよ'],
    ['b41', 'まずは、学んだことを記録してみましょう。真ん中の「＋」ボタンからどうぞ。……これから、よろしくお願いいたします、お嬢様'],
  ];
  let i = 0;
  const show = () => {
    const [im, t] = steps[i];
    modal(`<div class="intro-img"><img src="${IMG(im)}" alt=""></div><p class="kuro-line">${esc(t)}</p><button class="btn" id="inx">${i < steps.length - 1 ? '次へ' : 'はじめる'}</button>`);
    $('#inx').onclick = () => { i++; if (i < steps.length) show(); else { closeOverlay(); S.started = true; addLetter('はじめまして', 'お嬢様へ。本日より、お嬢様の執事としてお仕えいたします。テントからの出発でございますが、クロは豪邸の日を楽しみにしております。焦らず、一歩ずつまいりましょう。　クロ'); const s = compute(); syncAch(s); save(); go('home'); } };
  };
  show();
}
function dailyOpen() {
  const today = ymd(); const se = seasonOf();
  if (!S.seasonsSeen.includes(se)) S.seasonsSeen.push(se);
  if (S.lastOpen && S.lastOpen !== today) {
    const gap = daysBetween(S.lastOpen, today);
    if (gap >= 3) queue.push(line('welcome_back'));
    if (seasonOf(parseYmd(S.lastOpen)) !== se) queue.push(line('season_' + se));
  }
  if (S.started && S.lastOpen !== today) {
    const pool = usable(LINES.letter); const t = pick(pool.length ? pool : LINES.letter)[1];
    addLetter('今日の手紙', fill(t));
  }
  S.lastOpen = today; const s = compute(); syncAch(s); save();
}

document.querySelectorAll('.tab').forEach(b => b.onclick = () => { closeOverlay(); if (b.dataset.tab === 'record') openRecordPicker(); else go(b.dataset.tab); });
const setTabH = () => document.documentElement.style.setProperty('--tabh', $('#tabbar').offsetHeight + 'px');
setTabH(); addEventListener('resize', setTabH);
load();
const first = !S.started;
dailyOpen();
go('home');
splash(first);
