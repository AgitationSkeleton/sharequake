// Saved games, kept in IndexedDB. FTE writes a save into its in-memory file system (fte/sN.sav,
// Quake's text format); the shell takes it out after "save" and hands it back with "+load" when the
// game is started again (main.js). Each slot remembers which game it belongs to, so loading
// assembles the right content first. Books: Quake's own games (the shareware, LibreQuake, Prodigy)
// share one, keys 0-7 as always; each mod has its own (its ref, mod:ad or qd:<sha256>; keys '<book>#<slot>').

const DB = 'sharequake', STORE = 'saves';
export const SLOTS = 8;

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const tx = async (mode, f) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = f(t.objectStore(STORE));
    t.oncomplete = () => resolve(out.result);
    t.onerror = () => reject(t.error);
  });
};

/** The comment line of a Quake save ("the_Slipgate_Complex__kills:__0/_23") as readable text. */
export function saveTitle(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200)).split('\n');
  return (head[1] || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export const QUAKE_BOOK = 'quake';
const keyOf = (slot, book) => (book && book !== QUAKE_BOOK ? `${book}#${slot}` : slot);

/** A book's slots: [{ slot, title, time, spec } | null] (spec: the game to start, as main.js takes it). */
export async function listSaves(book = QUAKE_BOOK) {
  const all = await Promise.all(Array.from({ length: SLOTS }, (_, i) => tx('readonly', (s) => s.get(keyOf(i, book))).catch(() => null)));
  return all.map((v, i) => (v ? { slot: i, title: v.title, time: v.time, spec: v.spec } : null));
}

export const getSave = (slot, book = QUAKE_BOOK) => tx('readonly', (s) => s.get(keyOf(slot, book)));

export function putSave(slot, { bytes, path, spec }, book = QUAKE_BOOK) {
  return tx('readwrite', (s) => s.put({ bytes, path, spec, title: saveTitle(bytes), time: Date.now() }, keyOf(slot, book)));
}
