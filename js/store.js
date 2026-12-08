// Armazenamento do Déjàfood no próprio aparelho (IndexedDB do navegador).
// Imita o jeito de falar com o banco do artefato do Claude (collection, doc, onSnapshot),
// para o resto do app ser o mesmo nas duas versões.
//
// Gavetas:
//   restaurants, dishes, lists: um registro por item (a chave é o id)
//   photos:   fotos dos pratos (a chave é o id da foto)
//   settings: chave do Google e data da última cópia

const DB_NAME = 'dejafood';
const DB_VERSION = 1;
const DATA = ['restaurants', 'dishes', 'lists'];
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of [...DATA, 'photos', 'settings']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// Roda uma operação e só responde quando a gravação terminou de verdade.
async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const out = fn(name => tx.objectStore(name));
    tx.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

async function all(name) {
  const [keys, values] = await run(name, 'readonly', s => {
    const k = s(name).getAllKeys(), v = s(name).getAll();
    return { get result() { return [k.result, v.result]; } };
  });
  return keys.map((id, i) => [id, values[i]]);
}

// ---------- banco ----------
const subs = Object.fromEntries(DATA.map(n => [n, new Set()]));
async function emit(name) {
  const rows = await all(name);
  const snap = { docs: rows.map(([id, v]) => ({ id, data: () => v })), size: rows.length, metadata: { fromCache: false } };
  subs[name].forEach(fn => fn(snap));
}

export const db = {
  collection(name) {
    return {
      limit() { return this; },
      doc(id) {
        return {
          set: async body => { await run(name, 'readwrite', s => s(name).put(body, id)); await emit(name); },
          delete: async () => { await run(name, 'readwrite', s => s(name).delete(id)); await emit(name); },
        };
      },
      onSnapshot(next, onErr) {
        subs[name].add(next);
        emit(name).catch(e => onErr?.(e));
        return () => subs[name].delete(next);
      },
    };
  },
};

// ---------- fotos ----------
const urls = new Map();
export const assets = {
  async upload(blob) {
    const id = 'p-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await run('photos', 'readwrite', s => s('photos').put(blob, id));
    urls.set(id, URL.createObjectURL(blob));
    return { id };
  },
  async delete(id) {
    await run('photos', 'readwrite', s => s('photos').delete(id));
    const u = urls.get(id); if (u) URL.revokeObjectURL(u); urls.delete(id);
  },
  url: id => urls.get(id) || '',
  // Carrega o endereço de todas as fotos antes da primeira tela.
  async loadAll() {
    for (const [id, blob] of await all('photos')) if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
  },
};

// ---------- ajustes ----------
export const settings = {
  get: key => run('settings', 'readonly', s => s('settings').get(key)),
  set: (key, value) => run('settings', 'readwrite', s => s('settings').put(value, key)),
};

// ---------- cópia de segurança ----------
const toDataUrl = blob => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });

export async function exportAll() {
  const out = { app: 'dejafood', version: 1, exportedAt: new Date().toISOString(), photos: {} };
  for (const n of DATA) out[n] = (await all(n)).map(([id, v]) => ({ id, ...v }));
  for (const [id, blob] of await all('photos')) out.photos[id] = await toDataUrl(blob);
  return out;
}

export async function importAll(data) {
  if (data?.app !== 'dejafood') throw new Error('Esse arquivo não é uma cópia do Déjàfood.');
  const photos = [];
  for (const [id, url] of Object.entries(data.photos || {})) photos.push([id, await (await fetch(url)).blob()]);
  await run([...DATA, 'photos'], 'readwrite', s => {
    for (const n of DATA) for (const { id, ...body } of data[n] || []) s(n).put(body, id);
    for (const [id, blob] of photos) s('photos').put(blob, id);
  });
  await assets.loadAll();
  await Promise.all(DATA.map(emit));
  return { r: (data.restaurants || []).length, d: (data.dishes || []).length };
}
