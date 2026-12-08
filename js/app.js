import { db as localDb, assets as localAssets, settings, exportAll, importAll } from './store.js';
import * as gmaps from './maps.js';

const $ = s => document.querySelector(s);
const main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtDate = iso => new Date(iso).toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit', year:'numeric'});
const fmtNum = n => n.toLocaleString('pt-BR', {minimumFractionDigits:1, maximumFractionDigits:1});
const now = () => new Date().toISOString();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const imgUrl = id => localAssets.url(id);
const AGAIN = {sim:'Pediria de novo', nao:'Não pediria', talvez:'Talvez'};
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

const S = {view:'fui', restId:null, dishId:null, rests:[], dishes:[], lists:[], gotR:false, gotD:false, db:null, assets:null, err:'', slow:false, filter:''};

let toastT;
function toast(m){ const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
function ask(text, yes = 'Apagar'){
  return new Promise(res => {
    $('#ask').textContent = text; $('#yes').textContent = yes; $('#veil').hidden = false; $('#no').focus();
    const done = v => { $('#veil').hidden = true; $('#yes').onclick = $('#no').onclick = null; res(v); };
    $('#yes').onclick = () => done(true); $('#no').onclick = () => done(false);
  });
}
const stars = n => n ? `<span class="st" aria-label="${n} de 5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>` : '<span class="small muted">Sem nota</span>';
const avg = ds => { const r = ds.map(d => d.rating).filter(Boolean); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null; };
const dishesOf = id => S.dishes.filter(d => d.restaurantId === id).sort((a, b) => b.date.localeCompare(a.date));
const rest = id => S.rests.find(r => r.id === id);

function starsInput(el, value, onChange){
  let cur = value || 0;
  const draw = () => el.innerHTML = [1,2,3,4,5].map(i => `<button type="button" data-v="${i}" class="${i <= cur ? 'on' : ''}" aria-label="${plural(i,'estrela','estrelas')}">★</button>`).join('');
  el.className = 'stars';
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; const v = +b.dataset.v; cur = v === cur ? 0 : v; draw(); onChange(cur || null); };
  draw();
}
function segInput(el, opts, value, onChange, toggle){
  let cur = value;
  const draw = () => el.innerHTML = Object.entries(opts).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('');
  el.className = 'seg';
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; cur = toggle && b.dataset.k === cur ? null : b.dataset.k; draw(); onChange(cur); };
  draw();
}

// ---------- gravação ----------
async function saveRest(r){ r.updatedAt = now(); const {id, ...body} = r; await S.db.collection('restaurants').doc(id).set(body); }
async function saveDish(d){ const {id, ...body} = d; await S.db.collection('dishes').doc(id).set(body); }
function fail(e){ console.error(e); toast(e && e.code === 'quota_exceeded' ? 'O espaço do diário acabou.' : 'Não consegui salvar. Tente de novo.'); }

async function resize(file, max, q){
  let src;
  try { src = await createImageBitmap(file, {imageOrientation:'from-image'}); }
  catch { src = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('foto')); i.src = URL.createObjectURL(file); }); }
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', q));
}

// ---------- navegação ----------
function go(view, extra = {}){
  Object.assign(S, {view, restId:null, dishId:null, addStatus:null, from:null, drawn:false}, extra);
  const inner = view === 'rest' || view === 'dish';
  const h = inner ? (S.from === 'top' ? '#top' : rest(S.restId)?.status === 'quero_ir' ? '#quero-ir' : '#fui') : {fui:'#fui', quero:'#quero-ir', add:'#adicionar', top:'#top', cfg:'#ajustes'}[view];
  if (h && location.hash !== h) history.replaceState(null, '', h);
  render(true); window.scrollTo(0, 0);
}
function fromHash(){ const v = {'#quero-ir':'quero', '#adicionar':'add', '#fui':'fui', '#top':'top', '#ajustes':'cfg'}[location.hash] || 'fui'; if (v !== S.view) go(v); }
window.addEventListener('hashchange', fromHash);
$('#tabs').addEventListener('click', e => { const a = e.target.closest('a[data-v]'); if (!a) return; e.preventDefault(); go(a.dataset.v); });

// ---------- telas ----------
function render(force){
  const tab = S.view === 'rest' || S.view === 'dish' ? (S.from === 'top' ? 'top' : rest(S.restId)?.status === 'quero_ir' ? 'quero' : 'fui') : S.view;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.v === tab));
  document.body.classList.toggle('inner', S.view !== 'fui');
  if ($('#count')) $('#count').textContent = S.gotD ? `${plural(S.rests.length,'lugar','lugares')} · ${plural(S.dishes.length,'prato','pratos')}` : '';
  if (S.err) { main.innerHTML = `<p class="empty">${esc(S.err)}</p>`; return; }
  if (!S.gotR || !S.gotD) { main.innerHTML = `<p class="empty">${S.slow ? 'Não consegui alcançar seu diário ainda. Confira a internet; ele aparece sozinho quando conectar.' : 'Abrindo seu diário…'}</p>`; return; }
  // não redesenhar formulários enquanto a pessoa escreve
  if (!force && S.drawn && (S.view === 'add' || S.view === 'dish')) return;
  if (!force && S.view === 'rest' && document.activeElement?.id === 'comment') return;
  S.drawn = true;
  ({fui: home, quero: queroView, add: addView, top: topView, cfg: settingsView, rest: restView, dish: dishView})[S.view]();
}

const listName = id => S.lists.find(l => l.id === id)?.name || '';
const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');

// Aba Quero ir: lugares agrupados pelas listas que a pessoa criou.
function queroView(){
  const items = S.rests.filter(r => r.status === 'quero_ir').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const groups = [...S.lists].sort(byName).map(l => ({id: l.id, name: l.name, items: items.filter(r => r.listId === l.id)}));
  const loose = items.filter(r => !listName(r.listId));
  if (loose.length) groups.push({id: '', name: 'Sem lista', items: loose});
  main.innerHTML = `<section class="screen">
    <h1>Quero ir</h1>
    <p class="muted small" style="margin:0 0 14px">Lugares que quero conhecer, separados nas minhas listas.</p>
    <div id="items">${groups.map(g => `<h2 style="margin:22px 0 8px">${esc(g.name)} <span class="small muted">${g.items.length || ''}</span></h2>
      ${g.items.length ? `<ul class="list">${g.items.map(r => `<li><button class="item" data-id="${esc(r.id)}"><span class="grow"><span class="t">${esc(r.name)}</span>
        <span class="small muted" style="display:block">Salvo em ${fmtDate(r.createdAt)}</span></span></button></li>`).join('')}</ul>`
        : '<p class="small muted">Nada nesta lista ainda.</p>'}`).join('')}</div>
    ${items.length ? '' : `<div class="empty">Sua lista está vazia.</div>`}
    <button class="btn red full" id="first" style="margin-top:20px">+ Adicionar restaurante</button>
  </section>`;
  main.onclick = e => { const b = e.target.closest('[data-id]'); if (b) go('rest', {restId: b.dataset.id}); };
  $('#first').onclick = () => go('add');
}

// Janela para escolher a lista do "Quero ir" ou criar uma nova com o nome que quiser.
function pickList(cur){
  return new Promise(res => {
    const ls = [...S.lists].sort(byName);
    const v = document.createElement('div'); v.className = 'veil';
    v.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pk-t">
      <h2 id="pk-t" style="margin:0">Salvar em qual lista?</h2>
      ${ls.length ? `<div class="chips" style="margin:14px 0 4px">${ls.map(l => `<button type="button" class="chip${l.id === cur ? ' on' : ''}" data-l="${esc(l.id)}">${esc(l.name)}</button>`).join('')}</div>`
        : '<p class="small muted" style="margin:6px 0 0">Você ainda não tem listas. Dê um nome para a primeira.</p>'}
      <form id="pk-f"><label class="field"><span>${ls.length ? 'Ou crie uma lista nova' : 'Nome da lista'}</span><input id="pk-n" type="text" autocomplete="off" placeholder="Ex.: Cafés para testar"></label>
        <button class="btn red full">Criar lista e salvar</button></form>
      <button type="button" class="btn full" id="pk-x" style="margin-top:10px">Cancelar</button>
    </div>`;
    document.body.append(v);
    if (!ls.length) v.querySelector('#pk-n').focus();
    const done = x => { v.remove(); res(x); };
    v.onclick = e => { if (e.target === v || e.target.id === 'pk-x') return done(null); const b = e.target.closest('[data-l]'); if (b) done(b.dataset.l); };
    v.querySelector('#pk-f').onsubmit = async e => {
      e.preventDefault();
      const name = v.querySelector('#pk-n').value.trim();
      if (!name) { toast('Escreva o nome da lista'); return; }
      const same = S.lists.find(l => l.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
      if (same) return done(same.id);
      const l = {id: 'l-' + newId(), name, createdAt: now()};
      try { await S.db.collection('lists').doc(l.id).set({name, createdAt: l.createdAt}); if (!S.lists.some(x => x.id === l.id)) S.lists.push(l); done(l.id); } catch (err) { fail(err); }
    };
  });
}

// Top: ranking dos melhores pratos. Ordem: nota, depois "pediria de novo", depois o mais recente.
function topView(){
  const ORDER = {sim: 0, talvez: 1, nao: 3};
  const ds = S.dishes.filter(d => d.rating && rest(d.restaurantId))
    .sort((a, b) => b.rating - a.rating || (ORDER[a.again] ?? 2) - (ORDER[b.again] ?? 2) || b.date.localeCompare(a.date));
  main.innerHTML = `<section class="screen">
    <h1>Top pratos</h1>
    <p class="muted small" style="margin:0 0 14px">Os melhores pratos que já comi, do mais bem avaliado para baixo.</p>
    <ol class="list" id="items">${ds.map((d, i) => `<li><button class="item" data-id="${esc(d.id)}" data-r="${esc(d.restaurantId)}">
      <span class="rk${i < 3 ? ' top3' : ''}">${i + 1}</span>
      ${d.photoId ? `<img class="ph" src="${imgUrl(d.photoId)}" alt="" loading="lazy">` : '<span class="ph">sem foto</span>'}
      <span class="grow"><span class="t dish-name">${esc(d.name)}</span>
        <span class="s" style="display:block">${esc(rest(d.restaurantId).name)}</span>
        <span style="display:block">${stars(d.rating)}</span>
        ${d.again ? `<span class="badge b-${d.again}">${AGAIN[d.again]}</span>` : ''}</span>
    </button></li>`).join('')}</ol>
    ${ds.length ? '' : '<p class="empty">Quando você der nota aos pratos, o ranking aparece aqui.</p>'}
  </section>`;
  main.onclick = e => { const b = e.target.closest('[data-id]'); if (b) go('dish', {restId: b.dataset.r, dishId: b.dataset.id, from: 'top'}); };
}

// Tela inicial: sugestões e, embaixo, duas colunas (Onde fui | Quero ir).
function home(){
  const last = r => dishesOf(r.id)[0]?.date || r.updatedAt || r.createdAt;
  const fui = S.rests.filter(r => r.status === 'fui').sort((a, b) => last(b).localeCompare(last(a)));
  const quero = S.rests.filter(r => r.status === 'quero_ir').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const card = r => {
    const ds = dishesOf(r.id), a = avg(ds), photo = ds.find(d => d.photoId);
    return `<button class="mini" data-id="${esc(r.id)}">
      ${photo ? `<img src="${imgUrl(photo.photoId)}" alt="" loading="lazy">` : ''}
      <span class="t">${esc(r.name)}</span>
      ${r.status === 'fui'
        ? `<span>${stars(r.rating)}</span>${a ? `<span class="small muted">pratos ${fmtNum(a)} ★</span>` : ''}`
        : `<span class="small muted">${esc(listName(r.listId) || 'Salvo em ' + fmtDate(r.createdAt))}</span>`}
    </button>`;
  };
  const col = (title, items, empty, status) => `<div class="col">
    <h2 class="row spread"><span>${title} <span class="small muted">${items.length || ''}</span></span><button class="plus" data-add="${status}" aria-label="Adicionar em ${title}">+</button></h2>
    ${items.length ? items.map(card).join('') : `<p class="small muted">${empty}</p>`}
  </div>`;
  main.innerHTML = `<section class="screen">${suggestions()}
    <div class="cols" id="items">
      ${col('Onde fui', fui, 'Nenhum lugar anotado ainda.', 'fui')}
      ${col('Quero ir', quero, 'Nada na lista ainda.', 'quero_ir')}
    </div>
    <p style="text-align:center;margin:28px 0 0"><a class="small muted" href="#ajustes">Ajustes e cópia de segurança</a></p></section>`;
  mountMap();
  main.onclick = e => {
    if (e.target.closest('#map-slot, #map-card')) return;
    const add = e.target.closest('[data-add]');
    if (add) { go('add', {addStatus: add.dataset.add}); return; }
    const b = e.target.closest('[data-id]');
    if (b) go('rest', {restId: b.dataset.id});
  };
}

// Sugestões por perto: com a chave do Google, um mapa de verdade com os seus lugares.
// Sem a chave, o mapa ilustrado que abre o Google Maps.
const KINDS = [['Restaurantes', 'restaurantes', '#a10728'], ['Cafeterias', 'cafeterias', '#e58aa8'], ['Lanchonetes', 'lanchonetes', '#6f9cc9']];
const mapsLink = q => 'https://www.google.com/maps/search/' + encodeURIComponent(q + ' perto de mim');
const hasMap = () => S.key && !gmaps.hasAuthFailed();
function suggestions(){
  if (hasMap()) return `<section class="sug">
    <h2 style="margin:0 0 12px">Sugestões por perto</h2>
    <div id="map-slot" class="mapslot"></div>
    <div class="maprow"><button class="btn red" id="nearby">Buscar restaurantes aqui</button><button class="btn" id="me" aria-label="Mostrar onde estou">Onde estou</button></div>
    <div id="map-card"></div>
  </section>`;
  return `<section class="sug">
    <h2 style="margin:0">Sugestões por perto</h2>
    <a href="${mapsLink('restaurantes')}" target="_blank" rel="noopener" aria-label="Abrir o mapa de restaurantes perto de mim">
    <svg class="mapart" viewBox="0 0 340 150" aria-hidden="true">
      <rect width="340" height="150" fill="#dae9f7"/>
      <path d="M0 40h340M0 96h340M70 0v150M190 0v150M270 0v150" stroke="#fff" stroke-width="10"/>
      <path d="M0 128c60-10 120 10 180-6s110-14 160-4" stroke="#fff" stroke-width="6" fill="none"/>
      <rect x="84" y="52" width="92" height="32" rx="6" fill="#bad4ed"/><rect x="204" y="8" width="52" height="22" rx="6" fill="#f6e6e5"/><rect x="14" y="104" width="44" height="18" rx="6" fill="#f6e6e5"/>
      ${[[118, 30, 0], [232, 82, 1], [40, 88, 2], [300, 30, 0], [150, 118, 1], [222, 132, 2]].map(([x, y, k]) =>
        `<g transform="translate(${x} ${y})"><path d="M0 0c-7-9-11-13-11-19a11 11 0 0 1 22 0c0 6-4 10-11 19z" fill="${KINDS[k][2]}" stroke="#fff" stroke-width="2"/><circle cy="-19" r="4" fill="#fff"/></g>`).join('')}
    </svg></a>
    ${S.key ? '<p class="small muted" style="margin:10px 0 0">A chave do Google não funcionou. Confira em Ajustes.</p>' : ''}
  </section>`;
}

// ---------- mapa ----------
// O mapa é criado uma vez só e mudado de lugar a cada desenho da tela inicial (economiza a cota do Google).
const M = {el: null, map: null, libs: null, pins: new Map(), found: new Map(), me: null, card: null};
const PIN = {fui: '#a10728', quero_ir: '#e58aa8', nao: '#6f9cc9'};
function pinEl(kind, label){
  const el = document.createElement('div');
  el.className = 'pin'; el.style.setProperty('--c', PIN[kind]);
  el.innerHTML = `<b>${label ? esc(label) : ''}</b>`;
  return el;
}
function quickPos(){
  return new Promise(ok => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition(p => ok({lat: p.coords.latitude, lng: p.coords.longitude}), () => ok(null), {maximumAge: 600000, timeout: 4000});
  });
}
async function mountMap(){
  const slot = $('#map-slot'); if (!slot) return;
  if (!M.el) { M.el = document.createElement('div'); M.el.className = 'gmap'; }
  slot.append(M.el);
  $('#nearby').onclick = searchHere; $('#me').onclick = centerOnMe;
  drawCard();
  try {
    M.libs ||= await gmaps.load(S.key);
    if (!M.map) await initMap();
    refreshPins();
  } catch (e) { console.warn(e); slot.innerHTML = '<p class="small muted" style="padding:16px">Não consegui abrir o mapa agora.</p>'; }
}
async function initMap(){
  M.map = new M.libs.maps.Map(M.el, {center: {lat: -23.5505, lng: -46.6333}, zoom: 13, mapId: 'DEMO_MAP_ID', disableDefaultUI: true, clickableIcons: true, gestureHandling: 'cooperative'});
  const saved = S.rests.filter(r => r.lat != null);
  if (saved.length) {
    const b = new google.maps.LatLngBounds(); saved.forEach(r => b.extend({lat: r.lat, lng: r.lng}));
    M.map.fitBounds(b, 50);
    google.maps.event.addListenerOnce(M.map, 'idle', () => { if (M.map.getZoom() > 16) M.map.setZoom(16); });
  } else { const p = await quickPos(); if (p) { M.map.setCenter(p); M.map.setZoom(15); } }
  M.map.addListener('click', e => { if (e.placeId) { e.stop(); openPlace(e.placeId); } else { M.card = null; drawCard(); } });
}
function refreshPins(){
  if (!M.map) return;
  const saved = S.rests.filter(r => r.lat != null), ids = new Set(saved.map(r => r.id));
  for (const [id, m] of M.pins) if (!ids.has(id)) { m.map = null; M.pins.delete(id); }
  for (const r of saved) {
    const a = avg(dishesOf(r.id));
    const label = r.status === 'fui' ? (r.rating ? String(r.rating) : a ? fmtNum(a) : '') : '';
    let m = M.pins.get(r.id);
    if (m) { m.content = pinEl(r.status, label); continue; }
    m = new M.libs.marker.AdvancedMarkerElement({map: M.map, position: {lat: r.lat, lng: r.lng}, content: pinEl(r.status, label), title: r.name, zIndex: 10});
    m.addListener('click', () => { M.card = {saved: r.id}; drawCard(); });
    M.pins.set(r.id, m);
    if (r.placeId && M.found.has(r.placeId)) { M.found.get(r.placeId).map = null; M.found.delete(r.placeId); }
  }
}
async function searchHere(){
  const btn = $('#nearby'), c = M.map?.getCenter(), ne = M.map?.getBounds()?.getNorthEast();
  if (!c) return;
  const center = {lat: c.lat(), lng: c.lng()};
  const radius = ne ? Math.min(3000, Math.max(300, gmaps.distance(center, {lat: ne.lat(), lng: ne.lng()}))) : 1000;
  btn.disabled = true; btn.textContent = 'Buscando…';
  try {
    const found = await gmaps.nearby(center, radius);
    const mine = new Set(S.rests.map(r => r.placeId).filter(Boolean));
    for (const p of found) {
      if (mine.has(p.placeId) || M.found.has(p.placeId)) continue;
      const m = new M.libs.marker.AdvancedMarkerElement({map: M.map, position: {lat: p.lat, lng: p.lng}, content: pinEl('nao'), title: p.name});
      m.addListener('click', () => openPlace(p.placeId));
      M.found.set(p.placeId, m);
    }
    toast(found.length ? `${plural(found.length, 'restaurante', 'restaurantes')} nesta área` : 'Nenhum restaurante encontrado aqui');
  } catch (e) { console.warn(e); toast('Não consegui buscar agora'); }
  finally { const b = $('#nearby'); if (b) { b.disabled = false; b.textContent = 'Buscar restaurantes aqui'; } }
}
function centerOnMe(){
  if (!navigator.geolocation) { toast('Este aparelho não informa a localização'); return; }
  navigator.geolocation.getCurrentPosition(p => {
    const pos = {lat: p.coords.latitude, lng: p.coords.longitude};
    M.map.panTo(pos); M.map.setZoom(16);
    if (!M.me) { const el = document.createElement('div'); el.className = 'me-dot'; M.me = new M.libs.marker.AdvancedMarkerElement({map: M.map, position: pos, content: el, title: 'Você está aqui'}); }
    else M.me.position = pos;
  }, () => toast('Permita o acesso à localização para usar este botão'), {timeout: 8000});
}
async function openPlace(placeId){
  const mine = S.rests.find(r => r.placeId === placeId);
  if (mine) { M.card = {saved: mine.id}; drawCard(); return; }
  M.card = {loading: true}; drawCard();
  try { M.card = {place: await gmaps.placeBasics(placeId)}; } catch (e) { console.warn(e); M.card = {error: true}; }
  drawCard();
}
function drawCard(){
  const box = $('#map-card'); if (!box) return;
  const c = M.card, close = '<button class="btn ghost small" data-close>Fechar</button>';
  if (!c) { box.innerHTML = ''; return; }
  if (c.loading) { box.innerHTML = '<div class="card mapcard small muted">Abrindo o lugar…</div>'; return; }
  if (c.error) { box.innerHTML = `<div class="card mapcard"><span class="small muted">Não consegui abrir esse lugar.</span> ${close}</div>`; }
  else if (c.saved) {
    const r = rest(c.saved); if (!r) { M.card = null; box.innerHTML = ''; return; }
    box.innerHTML = `<div class="card mapcard"><b>${esc(r.name)}</b>
      <div class="small muted">${r.status === 'fui' ? stars(r.rating) : esc(listName(r.listId) || 'Quero ir')}</div>
      <div class="row" style="margin-top:10px;gap:8px"><button class="btn red small" data-open="${esc(r.id)}">Abrir</button>${close}</div></div>`;
  } else {
    const p = c.place;
    box.innerHTML = `<div class="card mapcard"><b>${esc(p.name)}</b><div class="small muted">${esc(p.address)}</div>
      <div class="row" style="margin-top:10px;gap:8px"><button class="btn red small" data-st="fui">Já fui</button><button class="btn small" data-st="quero_ir">Quero ir</button>${close}</div></div>`;
  }
  box.onclick = async e => {
    if (e.target.closest('[data-close]')) { M.card = null; drawCard(); return; }
    const o = e.target.closest('[data-open]'); if (o) { M.card = null; go('rest', {restId: o.dataset.open}); return; }
    const b = e.target.closest('[data-st]'); if (b && c.place) { const ok = await createRest(c.place, b.dataset.st, b); if (ok) M.card = null; }
  };
}

// Cria o restaurante (digitado ou vindo do Google). Em "Quero ir", pergunta a lista.
async function createRest(info, status, btn){
  const name = info.name.trim();
  const dup = S.rests.find(r => (info.placeId && r.placeId === info.placeId) || r.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
  if (dup) { toast('Esse restaurante já está no diário'); go('rest', {restId: dup.id}); return true; }
  let listId = null;
  if (status === 'quero_ir') { listId = await pickList(); if (!listId) return false; }
  if (btn) btn.disabled = true;
  const r = {id: 'r-' + newId(), name, status, listId, rating: null, comment: '', createdAt: now()};
  if (info.placeId) Object.assign(r, {placeId: info.placeId, address: info.address || '', lat: info.lat ?? null, lng: info.lng ?? null});
  try {
    await saveRest(r); S.addStatus = null;
    if (status === 'quero_ir') { toast(`Salvo em "${listName(listId)}"`); if (S.view !== 'fui') go('quero'); } else go('rest', {restId: r.id});
    return true;
  } catch (err) { fail(err); if (btn) btn.disabled = false; return false; }
}

// Adicionar: só o nome. Enquanto escreve, mostra os lugares já salvos e, com a chave, as sugestões do Google.
function addView(){
  main.innerHTML = `<section class="screen"><h1>Adicionar restaurante</h1>
    <label class="field"><span>Nome do restaurante</span><input type="text" id="name" autocomplete="off" enterkeyhint="go"></label>
    <p class="small muted" id="picked" hidden></p>
    <div class="hits" id="hits"></div>
    <div class="choice"><button class="btn red" id="fui">Já fui</button><button class="btn" id="quero">Quero ir</button></div>
  </section>`;
  const norm = s => s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');
  let picked = null, token = null, timer, seq = 0;
  if (hasMap()) gmaps.load(S.key).then(() => token = gmaps.newSessionToken()).catch(() => {});
  const mineHtml = q => S.rests.filter(r => norm(r.name).includes(q)).slice(0, 4)
    .map(r => `<button type="button" data-id="${esc(r.id)}"><span class="small muted">Já está no diário:</span> ${esc(r.name)}</button>`).join('');
  $('#name').oninput = e => {
    const raw = e.target.value.trim(), q = norm(raw);
    if (picked && raw !== picked.name) { picked = null; $('#picked').hidden = true; }
    $('#hits').innerHTML = q ? mineHtml(q) : '';
    clearTimeout(timer);
    if (!q || raw.length < 3 || !token || picked) return;
    const my = ++seq;
    timer = setTimeout(async () => {
      try {
        const c = M.map?.getCenter(), near = c ? {lat: c.lat(), lng: c.lng()} : null;
        const g = await gmaps.suggest(raw, token, near);
        if (my !== seq) return;
        const mine = new Set(S.rests.map(r => r.placeId));
        $('#hits').innerHTML = mineHtml(q) + g.filter(s => !mine.has(s.placeId)).slice(0, 5)
          .map(s => `<button type="button" data-p="${esc(s.placeId)}">${esc(s.main)}<span class="small muted" style="display:block">${esc(s.secondary)}</span></button>`).join('')
          + (g.length ? '<span class="small muted" style="text-align:right">Sugestões do Google</span>' : '');
      } catch (err) { console.warn(err); }
    }, 300);
  };
  $('#hits').onclick = async e => {
    const b = e.target.closest('[data-id]'); if (b) { go('rest', {restId: b.dataset.id}); return; }
    const p = e.target.closest('[data-p]'); if (!p) return;
    try {
      picked = await gmaps.placeBasics(p.dataset.p); token = gmaps.newSessionToken();
      $('#name').value = picked.name; $('#hits').innerHTML = '';
      $('#picked').textContent = picked.address; $('#picked').hidden = !picked.address;
    } catch (err) { console.warn(err); toast('Não consegui abrir esse lugar'); }
  };
  $('#name').focus();
  const create = (status, btn) => {
    const name = $('#name').value.trim();
    if (!name) { toast('Escreva o nome'); $('#name').focus(); return; }
    createRest(picked && picked.name === name ? picked : {name}, status, btn);
  };
  $('#fui').onclick = e => create('fui', e.currentTarget);
  $('#quero').onclick = e => create('quero_ir', e.currentTarget);
  // Enter: abre direto o formulário (ou a lista, se veio pelo + do Quero ir).
  const via = S.addStatus === 'quero_ir' ? 'quero' : 'fui';
  $('#name').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); create(via === 'quero' ? 'quero_ir' : 'fui', $('#' + via)); } };
}

// Nota do Google: buscada na hora, guardada só enquanto o app está aberto (as regras do Google não deixam salvar).
const gCache = new Map();
function fillGoogle(r){
  const box = $('#gnote'); if (!box) return;
  if (!r.placeId || !hasMap()) { box.remove(); return; }
  if (!gCache.has(r.placeId)) gCache.set(r.placeId, gmaps.load(S.key).then(() => gmaps.placeRating(r.placeId)));
  gCache.get(r.placeId).then(g => {
    const b = $('#gnote'); if (!b) return;
    b.innerHTML = `${g.rating ? `Nota no Google: <b>${fmtNum(g.rating)} ★</b> <span class="muted">(${g.count.toLocaleString('pt-BR')} avaliações)</span>` : 'Ainda sem nota no Google.'}
      ${g.url ? ` · <a href="${esc(g.url)}" target="_blank" rel="noopener">Ver no Google Maps</a>` : ''}`;
  }).catch(e => { console.warn(e); gCache.delete(r.placeId); const b = $('#gnote'); if (b) b.textContent = 'Não consegui buscar a nota do Google agora.'; });
}

// ---------- ajustes ----------
function settingsView(){
  main.innerHTML = `<section class="screen">
    <button class="btn ghost" id="back">‹ Voltar</button>
    <h1>Ajustes</h1>
    <div class="card"><h2>Cópia de segurança</h2>
      <p class="small">Seu diário fica guardado só neste aparelho. Faça uma cópia de vez em quando e guarde no iCloud, Google Drive ou e-mail. Se trocar de celular, é com ela que você recupera tudo.</p>
      <p class="small muted" id="bk-info"></p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn red" id="export">Fazer cópia agora</button>
        <label class="btn">Restaurar cópia<input type="file" accept="application/json,.json" id="import" hidden></label></div></div>
    <div class="card" style="margin-top:16px"><h2>Chave do Google Maps</h2>
      <p class="small">Liga o mapa, as sugestões do Google ao escrever o nome e a nota do Google. A chave fica só neste aparelho.</p>
      <label class="field"><span>Chave</span><input type="password" id="key" value="${esc(S.key || '')}" placeholder="Começa com AIza" autocomplete="off" spellcheck="false"></label>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn red" id="save-key">Salvar chave</button><button class="btn" id="show-key" type="button">Mostrar</button>
        ${S.key ? '<button class="btn danger" id="clear-key" type="button">Remover</button>' : ''}</div></div>
    <p class="small muted" style="margin-top:20px">Déjàfood. As notas que vêm do Google aparecem com a indicação "Nota no Google".</p>
  </section>`;
  $('#back').onclick = () => go('fui');
  settings.get('lastBackup').then(d => { const el = $('#bk-info'); if (el) el.textContent = `${plural(S.rests.length, 'restaurante', 'restaurantes')}, ${plural(S.dishes.length, 'prato', 'pratos')}. ${d ? 'Última cópia: ' + fmtDate(d) + '.' : 'Nenhuma cópia feita ainda.'}`; });
  $('#export').onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const data = await exportAll();
      const file = new File([JSON.stringify(data)], `dejafood-copia-${fmtDate(now()).replaceAll('/', '-')}.json`, {type: 'application/json'});
      if (navigator.canShare?.({files: [file]})) {
        try { await navigator.share({files: [file], title: 'Cópia do Déjàfood'}); } catch (err) { if (err.name === 'AbortError') return; throw err; }
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      await settings.set('lastBackup', now()); toast('Cópia feita'); render(true);
    } catch (err) { console.error(err); toast('Não consegui fazer a cópia'); }
    finally { btn.disabled = false; }
  };
  $('#import').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    if (!await ask('Restaurar esta cópia? O que está nela entra no app. O que já está aqui continua.', 'Restaurar')) { e.target.value = ''; return; }
    try { const n = await importAll(JSON.parse(await file.text())); toast(`Cópia restaurada: ${plural(n.r, 'restaurante', 'restaurantes')} e ${plural(n.d, 'prato', 'pratos')}`); }
    catch (err) { console.error(err); toast(err.message || 'Não consegui ler essa cópia'); }
  };
  $('#show-key').onclick = () => { const k = $('#key'); k.type = k.type === 'password' ? 'text' : 'password'; $('#show-key').textContent = k.type === 'password' ? 'Mostrar' : 'Esconder'; };
  $('#save-key').onclick = async () => {
    const v = $('#key').value.trim(); if (!v) { toast('Cole a chave primeiro'); return; }
    await settings.set('mapsKey', v); toast('Chave salva. Abrindo o mapa…');
    setTimeout(() => { location.hash = '#fui'; location.reload(); }, 800);
  };
  $('#clear-key')?.addEventListener('click', async () => {
    if (!await ask('Remover a chave do Google deste aparelho? O mapa desliga.', 'Remover')) return;
    await settings.set('mapsKey', null); location.reload();
  });
}

function restView(){
  const r = rest(S.restId);
  if (!r) { go('fui'); return; }
  const ds = dishesOf(r.id), a = avg(ds);
  const del = `<button class="btn danger full" id="del" style="margin-top:36px">Apagar este restaurante</button>`;
  if (r.status === 'quero_ir') {
    main.innerHTML = `<section class="screen">
      <button class="btn ghost" id="back">‹ Voltar</button>
      <h1>${esc(r.name)}</h1>
      <div id="gnote" class="small" style="margin:-2px 0 14px">Buscando a nota no Google…</div>
      <div class="card"><div class="small muted">Na lista</div>
        <div class="row spread"><b>${esc(listName(r.listId) || 'Sem lista')}</b><button class="btn small" id="move">Trocar lista</button></div></div>
      <button class="btn red full" id="went" style="margin-top:18px">Já fui aqui</button>
      ${del}
    </section>`;
    $('#move').onclick = async () => { const l = await pickList(r.listId); if (!l || l === r.listId) return;
      try { await saveRest({...rest(r.id), listId: l}); toast(`Agora em "${listName(l)}"`); render(true); } catch (e) { fail(e); } };
    $('#went').onclick = async () => { try { await saveRest({...rest(r.id), status: 'fui'}); go('rest', {restId: r.id}); } catch (e) { fail(e); } };
  } else {
    main.innerHTML = `<section class="screen">
      <button class="btn ghost" id="back">‹ Voltar</button>
      <h1>${esc(r.name)}</h1>
      <div id="gnote" class="small" style="margin:-2px 0 14px">Buscando a nota no Google…</div>
      ${ds.length ? `<div class="duo">
        <div class="card"><div class="small muted">Minha nota do lugar</div><div class="big">${r.rating ? r.rating + '<span class="st" style="font-size:.6em"> ★</span>' : '–'}</div></div>
        <div class="card"><div class="small muted">Minha média dos pratos</div><div class="big">${a ? fmtNum(a) + '<span class="st" style="font-size:.6em"> ★</span>' : '–'}</div><div class="small muted">${plural(ds.length,'prato','pratos')}</div></div>
      </div>` : ''}
      <div class="card"><h2>Minha nota do restaurante</h2><div id="rate"></div>
        <label class="field" style="margin-bottom:0"><span>Comentário sobre o lugar</span><textarea id="comment" placeholder="Ambiente, atendimento, preço, com quem fui…">${esc(r.comment)}</textarea></label></div>
      <div class="row spread" style="margin:26px 0 4px"><h2 style="margin:0">Pratos</h2><button class="btn red" id="add-dish">+ Prato</button></div>
      <ul class="list" id="dishes">${ds.map(d => `<li><button class="item" data-id="${esc(d.id)}">
        ${d.photoId ? `<img class="ph" src="${imgUrl(d.photoId)}" alt="" loading="lazy">` : '<span class="ph">sem foto</span>'}
        <span class="grow"><span class="t dish-name">${esc(d.name)}</span><span style="display:block">${stars(d.rating)}</span>
          <span class="row small" style="gap:6px">${d.again ? `<span class="badge b-${d.again}">${AGAIN[d.again]}</span>` : ''}<span class="muted">${fmtDate(d.date)}</span></span></span>
      </button></li>`).join('')}</ul>
      ${ds.length ? '' : '<p class="empty">Nenhum prato anotado aqui ainda.</p>'}
      ${del}
    </section>`;
    starsInput($('#rate'), r.rating, async v => {
      try { await saveRest({...rest(r.id), rating: v}); toast(v ? 'Nota salva' : 'Nota removida'); } catch (e) { fail(e); }
    });
    $('#comment').onchange = async e => {
      try { await saveRest({...rest(r.id), comment: e.target.value.trim()}); toast('Comentário salvo'); render(); } catch (err) { fail(err); }
    };
    $('#add-dish').onclick = () => go('dish', {restId: r.id, dishId: null});
    $('#dishes').onclick = e => { const b = e.target.closest('[data-id]'); if (b) go('dish', {restId: r.id, dishId: b.dataset.id}); };
  }
  $('#back').onclick = () => go(r.status === 'quero_ir' ? 'quero' : 'fui');
  fillGoogle(r);
  $('#del').onclick = async () => {
    if (!await ask(`Apagar "${r.name}"${ds.length ? ` e ${ds.length === 1 ? 'o prato anotado' : `os ${ds.length} pratos anotados`}` : ''}? Isso não tem volta.`)) return;
    try {
      for (const d of ds) { await S.db.collection('dishes').doc(d.id).delete(); if (d.photoId) S.assets?.delete(d.photoId).catch(() => {}); }
      await S.db.collection('restaurants').doc(r.id).delete();
      toast('Restaurante apagado'); go(r.status === 'quero_ir' ? 'quero' : 'fui');
    } catch (e) { fail(e); }
  };
}

function dishView(){
  const r = rest(S.restId);
  if (!r) { go('fui'); return; }
  const old = S.dishId ? S.dishes.find(d => d.id === S.dishId) : null;
  const d = old ? {...old} : {id: 'd-' + newId(), restaurantId: r.id, name: '', rating: null, again: null, comment: '', photoId: null, date: now()};
  let blob = null, removePhoto = false;
  main.innerHTML = `<section class="screen">
    <button class="btn ghost" id="back">‹ ${S.from === 'top' ? 'Top pratos' : esc(r.name)}</button>
    <h1>${old ? 'Editar prato' : 'Novo prato'}</h1>
    <div class="muted small">Anotado em ${fmtDate(d.date)}</div>
    <form id="f" style="margin-top:14px">
      ${S.assets ? `<label class="photo" id="pick"><span id="pv">${d.photoId ? `<img src="${imgUrl(d.photoId)}" alt="Foto do prato">` : 'Toque para pôr uma foto'}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/*" id="file"></label>
        <button type="button" class="btn ghost small" id="rm" ${d.photoId ? '' : 'hidden'}>Tirar a foto</button>` : '<p class="note">Fotos ficam disponíveis quando você abre o diário pela sua conta.</p>'}
      <label class="field"><span>Nome do prato</span><input type="text" id="name" value="${esc(d.name)}" placeholder="Ex.: risoto de cogumelos" autocomplete="off"></label>
      <div class="field"><span>Minha nota</span><div id="rate"></div></div>
      <div class="field"><span>Pediria de novo?</span><div id="again"></div></div>
      <label class="field"><span>Comentário</span><textarea id="comment" placeholder="Tempero, tamanho, se vale o preço…">${esc(d.comment)}</textarea></label>
      <button class="btn red full" id="save">Salvar prato</button>
    </form>
    ${old ? '<button class="btn danger full" id="del" style="margin-top:24px">Apagar este prato</button>' : ''}
  </section>`;
  const back = S.from === 'top' ? () => go('top') : () => go('rest', {restId: r.id});
  $('#back').onclick = back;
  starsInput($('#rate'), d.rating, v => d.rating = v);
  segInput($('#again'), {sim:'Sim', nao:'Não', talvez:'Talvez'}, d.again, v => d.again = v, true);
  $('#file')?.addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { toast('Preparando a foto…'); blob = await resize(f, 1600, .82); removePhoto = false;
      $('#pv').innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="Foto do prato">`; $('#rm').hidden = false; $('#toast').hidden = true;
    } catch { toast('Não consegui abrir essa foto'); }
  });
  $('#rm')?.addEventListener('click', () => { blob = null; removePhoto = true; $('#pv').textContent = 'Toque para pôr uma foto'; $('#rm').hidden = true; $('#file').value = ''; });
  $('#f').onsubmit = async e => {
    e.preventDefault();
    d.name = $('#name').value.trim(); d.comment = $('#comment').value.trim();
    if (!d.name) { toast('Escreva o nome do prato'); $('#name').focus(); return; }
    $('#save').disabled = true; $('#save').textContent = 'Salvando…';
    const prevPhoto = old?.photoId || null;
    try {
      if (blob) d.photoId = (await S.assets.upload(blob, {type:'image/jpeg'})).id;
      else if (removePhoto) d.photoId = null;
      await saveDish(d);
      if (prevPhoto && prevPhoto !== d.photoId) S.assets?.delete(prevPhoto).catch(() => {});
      if (r.status !== 'fui') await saveRest({...rest(r.id), status: 'fui'});
      toast('Prato salvo'); back();
    } catch (err) { fail(err); $('#save').disabled = false; $('#save').textContent = 'Salvar prato'; }
  };
  $('#del')?.addEventListener('click', async () => {
    if (!await ask(`Apagar o prato "${old.name}"? Isso não tem volta.`)) return;
    try { await S.db.collection('dishes').doc(old.id).delete(); if (old.photoId) S.assets?.delete(old.photoId).catch(() => {}); toast('Prato apagado'); back(); }
    catch (err) { fail(err); }
  });
}

// ---------- início ----------
async function start(){
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  S.db = localDb; S.assets = localAssets;
  S.key = (await settings.get('mapsKey').catch(() => null)) || null;
  gmaps.onAuthFailure(() => { toast('A chave do Google não funcionou. Confira em Ajustes.'); render(true); });
  await localAssets.loadAll().catch(e => console.error(e));
  fromHash(); render(true);
  const onErr = e => { S.err = 'Não consegui abrir o diário neste aparelho. Recarregue a página.'; console.error(e); render(true); };
  S.db.collection('restaurants').onSnapshot(s => { S.rests = s.docs.map(x => ({id: x.id, ...x.data()})); S.gotR = true; render(); refreshPins(); }, onErr);
  S.db.collection('dishes').onSnapshot(s => { S.dishes = s.docs.map(x => ({id: x.id, ...x.data()})); S.gotD = true; render(); refreshPins(); }, onErr);
  S.db.collection('lists').onSnapshot(s => { S.lists = s.docs.map(x => ({id: x.id, ...x.data()})); render(); }, onErr);
}
start();
