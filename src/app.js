import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import ePub from 'epubjs';
import { App } from '@capacitor/app';
import * as db from './db.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.js';
const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let current = null; // { book, next, prev, zoom, restyle, destroy }
let fontSize = 100;

/* ---------- library ---------- */
async function showLibrary() {
  const books = (await db.all('books')).sort((a, b) => b.opened - a.opened);
  $('empty').hidden = books.length > 0;
  $('books').replaceChildren(...books.map(b => {
    const li = document.createElement('li');
    const info = document.createElement('div');
    info.textContent = `${b.name} (${b.type.toUpperCase()})`;
    info.onclick = () => openBook(b.id);
    const rm = document.createElement('button');
    rm.textContent = 'Hapus';
    rm.onclick = async () => {
      if (!confirm(`Hapus "${b.name}"?`)) return;
      await db.del('books', b.id); await db.del('files', b.id); showLibrary();
    };
    li.append(info, rm);
    return li;
  }));
}
$('addBook').onchange = async e => {
  for (const f of e.target.files) {
    const type = /\.epub$/i.test(f.name) || f.type === 'application/epub+zip' ? 'epub'
      : /\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? 'pdf' : null;
    if (!type) { alert(`${f.name} bukan PDF atau EPUB.`); continue; }
    const id = uid();
    try {
      await db.put('files', { id, data: await f.arrayBuffer() });
      await db.put('books', { id, type, name: f.name.replace(/\.(pdf|epub)$/i, ''), opened: Date.now(), place: null });
    } catch (err) { alert(`Gagal menyimpan ${f.name}: ${err?.message || err}`); }
  }
  e.target.value = '';
  showLibrary();
};

/* ---------- reader ---------- */
async function openBook(id) {
  const book = await db.get('books', id);
  const file = await db.get('files', id);
  book.opened = Date.now(); await db.put('books', book);
  $('library').hidden = true; $('reader').hidden = false;
  $('title').textContent = book.name; $('pos').textContent = 'Memuat…';
  try {
    current = book.type === 'pdf' ? await openPdf(book, file.data) : await openEpub(book, file.data);
  } catch (err) {
    alert(`Buku tidak bisa dibuka: ${err?.message || err}`); closeBook();
  }
}
function closeBook() {
  current?.destroy(); current = null;
  $('view').replaceChildren(); hideTranslate();
  $('reader').hidden = true; $('library').hidden = false;
  showLibrary();
}

async function openPdf(book, data) {
  const doc = await pdfjs.getDocument({ data: data.slice(0) }).promise;
  let n = book.place || 1, zoom = 1, job = 0;
  async function render() {
    const mine = ++job;
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: $('view').clientWidth / base.width * zoom });
    const wrap = document.createElement('div');
    wrap.className = 'page';
    wrap.style.cssText = `width:${viewport.width}px;height:${viewport.height}px;--scale-factor:${viewport.scale}`;
    const canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = viewport.width * dpr; canvas.height = viewport.height * dpr;
    canvas.style.width = '100%';
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    wrap.append(canvas, layer);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [dpr, 0, 0, dpr, 0, 0] }).promise;
    if (mine !== job) return;
    $('view').replaceChildren(wrap);
    await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: layer, viewport }).render();
    $('pos').textContent = `${n} / ${doc.numPages}`;
    book.place = n; await db.put('books', book);
  }
  const go = d => { const m = Math.min(doc.numPages, Math.max(1, n + d)); if (m !== n) { n = m; hideTranslate(); $('view').scrollTop = 0; render(); } };
  await render();
  return {
    next: () => go(1), prev: () => go(-1),
    zoom: d => { zoom = Math.min(3, Math.max(1, zoom + d * 0.25)); render(); },
    restyle: () => {},
    destroy: () => { job++; doc.destroy(); }
  };
}

async function openEpub(book, data) {
  const epub = ePub(data.slice(0));
  const view = $('view');
  const rendition = epub.renderTo(view, { width: '100%', height: '100%', flow: 'paginated', spread: 'none' });
  const restyle = () => {
    const dark = document.body.classList.contains('dark');
    // keep the book's own colours and layout; only change them when dark mode is on
    if (dark) { rendition.themes.override('color', '#ddd', true); rendition.themes.override('background', '#16181c', true); }
    else { rendition.themes.override('color', ''); rendition.themes.override('background', ''); }
    if (fontSize !== 100) rendition.themes.fontSize(fontSize + '%');
  };
  rendition.on('relocated', loc => {
    book.place = loc.start.cfi; db.put('books', book);
    $('pos').textContent = `Bagian ${loc.start.index + 1} · hal. ${loc.start.displayed.page}/${loc.start.displayed.total}`;
    hideTranslate();
  });
  rendition.on('selected', (_cfi, contents) => offerTranslate(contents.window.getSelection().toString()));
  await rendition.display(book.place || undefined);
  restyle();
  return {
    next: () => rendition.next(), prev: () => rendition.prev(),
    zoom: d => { fontSize = Math.min(200, Math.max(70, fontSize + d * 10)); restyle(); },
    restyle,
    destroy: () => epub.destroy()
  };
}

$('back').onclick = closeBook;
$('next').onclick = () => current?.next();
$('prev').onclick = () => current?.prev();
$('bigger').onclick = () => current?.zoom(1);
$('smaller').onclick = () => current?.zoom(-1);
$('dark').onclick = () => { document.body.classList.toggle('dark'); current?.restyle(); };

/* ---------- translate & search ---------- */
let picked = '';
function offerTranslate(text) {
  text = (text || '').replace(/\s+/g, ' ').trim();
  if (!text) return;
  picked = text; $('ask').hidden = false;
}
function hideTranslate() { $('ask').hidden = true; $('sheet').hidden = true; }
document.addEventListener('selectionchange', () => {
  const s = window.getSelection();
  if (s.anchorNode && $('view').contains(s.anchorNode)) offerTranslate(s.toString());
});
$('ask').onclick = async () => {
  const text = picked;
  $('ask').hidden = true; $('sheet').hidden = false;
  $('source').textContent = text;
  if (text.length > 450) { $('result').textContent = 'Teks terlalu panjang. Pilih maksimal sekitar 450 karakter.'; return; }
  $('result').textContent = 'Menerjemahkan…';
  try {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|id`);
    const j = await r.json();
    if (Number(j.responseStatus) !== 200) throw new Error(j.responseDetails);
    if (picked === text) $('result').textContent = j.responseData.translatedText;
  } catch {
    $('result').textContent = 'Terjemahan gagal. Periksa internet, atau gunakan "Cari di Google".';
  }
};
$('define').onclick = async () => {
  const word = picked.split(' ')[0].replace(/[^A-Za-z'-]/g, '');
  $('result').textContent = 'Mencari…';
  try {
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (!r.ok) throw new Error();
    const [entry] = await r.json();
    $('result').textContent = entry.meanings.slice(0, 3).map(m => `(${m.partOfSpeech}) ${m.definitions[0].definition}`).join(' • ');
  } catch { $('result').textContent = `Definisi untuk "${word}" tidak ditemukan.`; }
};
$('google').onclick = () => location.href = `https://www.google.com/search?q=${encodeURIComponent('arti ' + picked)}`;
$('close').onclick = hideTranslate;

/* ---------- music ---------- */
const audio = new Audio();
let tracks = [], index = 0, url = null;
function load(i) {
  if (url) URL.revokeObjectURL(url);
  url = null;
  if (!tracks.length) { audio.removeAttribute('src'); $('track').textContent = 'Belum ada musik'; return; }
  index = i % tracks.length;
  url = URL.createObjectURL(tracks[index].blob);
  audio.src = url; $('track').textContent = tracks[index].name;
}
async function loadTracks() { tracks = await db.all('music'); load(0); }
$('addMusic').onchange = async e => {
  for (const f of e.target.files) await db.put('music', { id: uid(), name: f.name, blob: f });
  e.target.value = ''; audio.pause(); loadTracks();
};
$('play').onclick = () => { if (tracks.length) audio.paused ? audio.play() : audio.pause(); };
$('skip').onclick = () => { if (tracks.length) { load(index + 1); audio.play(); } };
$('clearMusic').onclick = async () => { if (tracks.length && confirm('Hapus semua musik?')) { audio.pause(); await db.clear('music'); loadTracks(); } };
audio.onplay = () => $('play').textContent = '❚❚';
audio.onpause = () => $('play').textContent = '▶';
audio.onended = () => { load(index + 1); audio.play(); };

App.addListener('backButton', () => {
  if (!$('sheet').hidden) hideTranslate();
  else if (!$('reader').hidden) closeBook();
  else App.exitApp();
});
showLibrary(); loadTracks();
