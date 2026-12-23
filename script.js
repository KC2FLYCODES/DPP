// DPP Studio — internal design, 3D prototyping and tech pack tool.
// Storage: IndexedDB on this device (designs + image assets). Backup/restore via JSON.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ParametricGeometry } from 'three/addons/geometries/ParametricGeometry.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
// Raycasts against the 50k-vertex garment meshes (stitch rows, zips, pockets, loops) go through a bounding-volume tree
// (three-mesh-bvh, MIT): built once per geometry on first use, rebuilt if its vertices move. If the CDN is unreachable the
// studio still works, just with three.js's plain (slower) raycast.
try { const B = await import('three-mesh-bvh'), plain = B.acceleratedRaycast;
  THREE.BufferGeometry.prototype.computeBoundsTree = B.computeBoundsTree; THREE.BufferGeometry.prototype.disposeBoundsTree = B.disposeBoundsTree;
  THREE.Mesh.prototype.raycast = function (rc, hits) { const g = this.geometry, P = g?.attributes?.position;
    if (P && !this.isInstancedMesh && !this.isSkinnedMesh && P.count > 2000) { const v = P.version + ':' + (g.index?.version ?? -1) + ':' + (g.index?.count ?? P.count); if (g.boundsTree && g.userData.bvhV !== v) { g.disposeBoundsTree(); } if (!g.boundsTree) { try { g.computeBoundsTree(); g.userData.bvhV = v; } catch (e) { /* odd geometry: plain raycast */ } } }
    return plain.call(this, rc, hits); };
} catch (e) { console.warn('[bvh] unavailable, plain raycasts', e); }
/* =========================================================================
   0. Utilities
   ========================================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sm01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }; // smoothstep
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const today = () => new Date().toISOString().slice(0, 10);
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const money = v => '$' + num(v).toFixed(2);
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v; };
const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
const frac = v => { // inches → nearest 1/8 fraction, factory style
  const sign = v < 0 ? '-' : ''; v = Math.abs(v);
  let w = Math.floor(v), e = Math.round((v - w) * 8);
  if (e === 8) { w++; e = 0; }
  if (!e) return sign + w;
  const g = e % 2 ? 1 : e % 4 ? 2 : 4;
  return sign + (w ? w + ' ' : '') + (e / g) + '/' + (8 / g);
};
function hexToRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
const rgbToHex = (r, g, b) => '#' + [r, g, b].map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
function shade(hex, amt) { const [r, g, b] = hexToRgb(hex); const t = amt < 0 ? 0 : 255, p = Math.abs(amt); return rgbToHex(r + (t - r) * p, g + (t - g) * p, b + (t - b) * p); }
const lum = hex => { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
function download(name, data, type = 'application/octet-stream') {
  const url = typeof data === 'string' && data.startsWith('data:') ? data : URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  if (!url.startsWith('data:')) setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileToDataURL = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

function toast(msg, err = false) {
  const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 2600);
}
function modal(html, onMount) {
  const m = $('#modal'); m.innerHTML = `<div class="mbox">${html}</div>`; m.classList.add('on');
  const close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  m.onclick = e => { if (e.target === m) close(); };
  onMount?.(m, close);
  return close;
}
function confirmBox(title, body, okLabel = 'Delete') {
  return new Promise(res => {
    modal(`<h2>${esc(title)}</h2><p class="sub">${esc(body)}</p><div class="acts"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`,
      (m, close) => { $('[data-x]', m).onclick = () => { close(); res(false); }; $('[data-ok]', m).onclick = () => { close(); res(true); }; });
  });
}

/* =========================================================================
   1. Brand mark — official DPP lettermark (assets/logo.png, black-on-transparent mask).
   Tinted per surface. Wordmark text is the fallback if the asset can't load.
   ========================================================================= */
const MARK_DEFAULT = `<svg viewBox="0 0 120 60" xmlns="http://www.w3.org/2000/svg"><text x="60" y="44" text-anchor="middle" font-family="Archivo Black,Arial Black,sans-serif" font-size="40" fill="currentColor">DPP</text></svg>`;
const Mark = {
  svg: MARK_DEFAULT, custom: null, img: null, aspect: 2,
  async init() {
    const sources = window.DPP_LOGO ? [window.DPP_LOGO] : ['assets/logo.png', 'assets/logo.svg'];
    for (const f of sources) {
      try { const i = await loadImg(f); this.custom = f; this.img = i; this.aspect = i.naturalWidth / i.naturalHeight || 2; break; } catch { /* not present */ }
    }
    if (!this.img) {
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(MARK_DEFAULT.replace(/currentColor/g, '#000'));
      this.img = await loadImg(url);
    }
    this.paint();
  },
  html() {
    if (!this.custom) return this.svg;
    return `<span style="display:block;width:100%;aspect-ratio:${this.aspect};background:currentColor;-webkit-mask:url('${this.custom}') center/contain no-repeat;mask:url('${this.custom}') center/contain no-repeat"></span>`;
  },
  paint(root = document) { $$('[data-mark]', root).forEach(el => el.innerHTML = this.html()); },
  // Draw tinted into a 2D context, fitted inside w×h centered on (cx, cy).
  draw(ctx, cx, cy, w, h, color) {
    if (!this.img) return;
    let dw = w, dh = w / this.aspect; if (dh > h) { dh = h; dw = h * this.aspect; }
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(dw)); c.height = Math.max(1, Math.ceil(dh));
    const x = c.getContext('2d'); x.drawImage(this.img, 0, 0, c.width, c.height);
    x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(c, cx - dw / 2, cy - dh / 2, dw, dh);
  }
};

/* =========================================================================
   2. Catalog constants
   ========================================================================= */
const CATS = {
  tee: { label: 'Tee', code: 'TE', msrp: 60 },
  longsleeve: { label: 'Long Sleeve', code: 'LS', msrp: null },
  crewneck: { label: 'Crewneck', code: 'CR', msrp: null },
  hoodie: { label: 'Hoodie', code: 'HD', msrp: null },
  jacket: { label: 'Jacket', code: 'JK', msrp: null },
  shirt: { label: 'Button-up', code: 'BU', msrp: null },
  pants: { label: 'Pants', code: 'PT', msrp: null },
  shorts: { label: 'Shorts', code: 'SH', msrp: null },
  boxers: { label: 'Boxers', code: 'BX', msrp: null },
  socks: { label: 'Socks', code: 'SK', msrp: null },
  scarf: { label: 'Scarf', code: 'SC', msrp: null },
  duffle: { label: 'Duffle', code: 'DF', msrp: null },
  satchel: { label: 'Mini satchel', code: 'MS', msrp: null },
  balaclava: { label: 'Balaclava', code: 'BL', msrp: null },
  watch: { label: 'Watch', code: 'WT', msrp: 221 }, // The Teranga, Drop 001 — price per draft site
};
const STATUSES = ['Concept', 'Sampling', 'Revision', 'Approved', 'Production'];
const TECHNIQUES = ['Screen print', 'Puff print', 'Discharge', 'DTG', 'Flat embroidery', '3D puff embroidery', 'Tonal embroidery', 'Chenille patch', 'Woven patch', 'Heat transfer', 'Deboss (pressed)', 'Emboss (raised)', 'Foil stamp'];
const pressMode = t => /Deboss/.test(t) ? 'deboss' : /Emboss/.test(t) ? 'emboss' : /Foil stamp/.test(t) ? 'foil' : null;
const isStitch = t => /embroider|chenille|patch/i.test(t || '');
const FINISHES = {
  none: { label: 'Clean · no wash', phrase: '' },
  acid: { label: 'Acid wash', phrase: 'heavy acid wash with marbled bleached clouds' },
  mineral: { label: 'Mineral wash', phrase: 'soft mineral wash with subtle cloudy fading' },
  stone: { label: 'Stone wash', phrase: 'stone-washed, softened surface with fine speckled fading' },
  vintage: { label: 'Vintage fade · garment dye', phrase: 'garment-dyed vintage fade, sun-faded and slightly uneven' },
  bleach: { label: 'Bleach splatter', phrase: 'hand-thrown bleach splatter' },
};
const DISTRESS = {
  none: { label: 'None', phrase: '' },
  light: { label: 'Light · scuffs + frayed hems', phrase: 'lightly distressed with scuffing and frayed raw hems' },
  heavy: { label: 'Heavy · holes + shredding', phrase: 'heavily distressed with ripped holes, shredded panels and frayed raw edges' },
};
const PLACE_PRESETS = {
  front: [['Center chest', { top: 3, dx: 0, s: 1 }], ['Left chest logo', { top: 6, dx: 4, s: .32 }], ['Full front', { top: 2.5, dx: 0, s: 1.3 }]],
  back: [['Nape', { top: .75, dx: 0, s: .25 }], ['Upper back', { top: 2.5, dx: 0, s: .8 }], ['Full back', { top: 4, dx: 0, s: 1.3 }]],
};
const COLOR_NAMES = [['off-white', '#EEF1F9'], ['white', '#FFFFFF'], ['cream', '#F3EEDF'], ['bone', '#E9E3D6'], ['heather grey', '#9D9B96'], ['charcoal', '#3A3A3C'], ['black', '#111111'], ['navy', '#14172B'], ['royal blue', '#2B4BA8'], ['sky blue', '#8FB8DE'], ['forest green', '#2B3A2F'], ['olive', '#59583A'], ['sage', '#9AA58A'], ['sand', '#C8B48A'], ['tan', '#B98A4A'], ['brown', '#5C3B26'], ['rust', '#9C4A2A'], ['clay', '#9C5A3C'], ['oxblood', '#5B1F20'], ['red', '#B3262B'], ['pink', '#E2A6B4'], ['orange', '#D9772B'], ['yellow', '#E3C24A'], ['purple', '#5B3E7A']];
const colorName = hex => { const [r, g, b] = hexToRgb(hex); let best = COLOR_NAMES[0][0], bd = Infinity; COLOR_NAMES.forEach(([n, h]) => { const [R, G, B] = hexToRgb(h); const d = (r - R) ** 2 * .3 + (g - G) ** 2 * .59 + (b - B) ** 2 * .11; if (d < bd) { bd = d; best = n; } }); return best; };
const SWATCHES = [['DPP Pale', '#EEF1F9'], ['DPP Ink', '#14172B'], ['DPP Deep', '#0A0B15'], ['DPP Gold', '#B98A4A'], ['White', '#FFFFFF'], ['Bone', '#E9E3D6'], ['Heather', '#9D9B96'], ['Khaki', '#B7A57A'], ['Indigo', '#283655'], ['Clay', '#9C5A3C'], ['Olive', '#59583A'], ['Oxblood', '#5B1F20']];
const FABRICS = {
  jersey: { label: 'Jersey · 220 gsm', gsm: 220, comp: '100% combed ring-spun cotton', rough: .88, sheen: .45, bump: .55, for: 'any' },
  heavy: { label: 'Heavyweight jersey · 300 gsm', gsm: 300, comp: '100% cotton, open-end, garment-dyed', rough: .93, sheen: .55, bump: .8, for: 'any' },
  fleece: { label: 'Loopback fleece · 420 gsm', gsm: 420, comp: '100% cotton French terry, loopback', rough: .97, sheen: .85, bump: .45, for: 'any' },
  waffle: { label: 'Waffle knit · 260 gsm', gsm: 260, comp: '100% cotton thermal waffle', rough: .95, sheen: .3, bump: 1.6, for: 'top' },
  pique: { label: 'Piqué · 240 gsm', gsm: 240, comp: '100% combed cotton piqué', rough: .92, sheen: .35, bump: 1.1, knit: 'waffle', k: 2.6, for: 'top' },
  rugbyjersey: { label: 'Rugby jersey · 330 gsm', gsm: 330, comp: '100% cotton heavy rugby jersey, brushed back', rough: .94, sheen: .5, bump: .9, for: 'top' },
  mesh: { label: 'Athletic mesh · 160 gsm', gsm: 160, comp: '100% recycled polyester birdseye mesh', rough: .62, sheen: .2, bump: 1.2, knit: 'waffle', k: 3.4, for: 'top' },
  denim: { label: 'Rigid denim · 13.5 oz', gsm: 458, comp: '100% cotton, 3/1 right-hand twill, ring-spun', rough: .9, sheen: .12, bump: 1.4, weave: 'denim', tint: 1, k: 1.6, for: 'bottom' },
  twill: { label: 'Khaki chino twill · 9 oz', gsm: 305, comp: '100% cotton 2/1 twill, peached', rough: .82, sheen: .2, bump: .9, weave: 'twill', k: 1.8, for: 'bottom' },
  // corduroy: k sets true wale count (texture = 8 wales a tile, tile = 7k a world unit of 10 in → 5.6k wales an inch)
  cord: { label: 'Corduroy · 8-wale', gsm: 340, comp: '100% cotton corduroy, 8 wales / in', rough: .9, sheen: .6, bump: 2.2, weave: 'cord', k: 1.43, for: 'bottom' },
  cordwide: { label: 'Corduroy · wide wale', gsm: 400, comp: '100% cotton corduroy, 4.5 wales / in', rough: .9, sheen: .65, bump: 2.6, weave: 'cord', k: .8, for: 'bottom' },
  canvas: { label: 'Duck canvas · 12 oz', gsm: 407, comp: '100% cotton duck, plain weave', rough: .9, sheen: .1, bump: 1.2, weave: 'canvas', k: 2, for: 'bottom' },
  ripstop: { label: 'Cotton/nylon ripstop', gsm: 200, comp: '50% cotton / 50% nylon ripstop', rough: .7, sheen: .25, bump: .9, weave: 'ripstop', k: 1, for: 'bottom' },
  nylon: { label: 'Nylon taslan shell', gsm: 120, comp: '100% nylon taslan, DWR finish', rough: .42, sheen: .2, bump: .3, weave: 'nylon', k: 2, for: 'bottom' },
  pebble: { label: 'Pebble-grain leather · 1.4 mm', gsm: 0, comp: 'Full-grain cowhide, pebble embossed, chrome-tanned', rough: .55, sheen: .12, bump: 1.1, coat: .15, leather: 1, for: 'bag' },
  smooth: { label: 'Smooth full-grain leather', gsm: 0, comp: 'Full-grain cowhide, aniline finish', rough: .36, sheen: .1, bump: .25, coat: .35, leather: 1, for: 'bag' },
  suede: { label: 'Suede', gsm: 0, comp: 'Split cowhide suede, brushed', rough: .97, sheen: .9, bump: .5, leather: 1, for: 'bag' },
  waxcanvas: { label: 'Waxed canvas · 16 oz', gsm: 542, comp: '100% cotton duck, paraffin-wax finish', rough: .62, sheen: .15, bump: 1.2, weave: 'canvas', k: 2, for: 'bag' },
  ballistic: { label: 'Ballistic nylon · 1680D', gsm: 400, comp: '1680D ballistic nylon, PU-coated back', rough: .5, sheen: .25, bump: 1.4, weave: 'canvas', k: 3, for: 'bag' },
  linen: { label: 'Linen · 7 oz', gsm: 237, comp: '100% European linen', rough: .88, sheen: .15, bump: 1, weave: 'linen', tint: 1, k: 1.2, for: 'bottom' },
  modal: { label: 'Micro modal · 190 gsm', gsm: 190, comp: '92% modal / 8% elastane', rough: .55, sheen: .7, bump: .3, for: 'boxers' },
  merino: { label: 'Merino rib · 2×2, 240 gsm', gsm: 240, comp: '100% extra-fine merino wool, 2×2 rib', rough: .96, sheen: .8, bump: 2.1, knit: 'rib', k: 1.8, for: 'acc' },
  polar: { label: 'Polar fleece · 280 gsm', gsm: 280, comp: '100% recycled polyester, double-brushed anti-pill', rough: .99, sheen: 1, bump: .35, knit: 'pile', for: 'acc' },
  cableknit: { label: 'Chunky knit · 5 gg', gsm: 0, comp: '70% wool / 30% nylon, 5-gauge', rough: .97, sheen: .5, bump: 2.4, knit: 'rib', k: .6, for: 'acc' },
  // jackets: varsity body (felted wool), bomber shell (MA-1 flight nylon); leather is offered for varsity sleeves
  // button-up shirts (Kendrick, Dec 2026): yarn-dyed brushed flannel, the classic plaid shirt cloth
  flannel: { label: 'Brushed flannel · 6.5 oz', gsm: 220, comp: '100% cotton yarn-dyed twill flannel, double-brushed', rough: .96, sheen: .5, bump: .45, weave: 'twill', k: 2.2, for: 'top' },
  melton: { label: 'Wool melton · 24 oz', gsm: 810, comp: '80% wool / 20% nylon melton, felted and brushed', rough: .97, sheen: .5, bump: .22, knit: 'pile', k: 1.6, for: 'jacket' },
  flight: { label: 'Flight nylon · MA-1 twill', gsm: 150, comp: '100% nylon twill 210T, water-repellent, quilted lining', rough: .4, sheen: .28, bump: .22, weave: 'nylon', k: 2.4, for: 'jacket' },
  sleeveleather: { label: 'Varsity sleeve leather', gsm: 0, comp: 'Full-grain cowhide, 0.9 mm, aniline, garment weight', rough: .38, sheen: .1, bump: .3, coat: .3, leather: 1, for: 'jacket' },
  sockknit: { label: 'Sock knit · 200 needle', gsm: 0, comp: '80% combed cotton / 17% nylon / 3% spandex', rough: .93, sheen: .7, bump: .9, knit: 'sock', for: 'socks' },
};
// Pants come in two styles on the one jeans model: 'jeans' (straight leg) and 'sweat' (tapered to a rib cuff, elastic waist).
// Older designs saved 'straight' or 'slim': both are jeans now (DPP doesn't make a fitted jean).
const pantStyle = g => g.pantStyle === 'sweat' ? 'sweat' : 'jeans';
// Jeans belt loops. Standard options any jeans factory runs as-is; the DPP ones are recognisable details that still use only
// standard operations: a contrast bartack, a jacquard tape cut to length, a loop cut from a template and edge-stitched.
const LOOPS = {
  classic: { label: 'Classic 5-loop', group: 'Standard', spec: 'Five belt loops, 3/8" finished, bartacked top and bottom.' },
  work: { label: 'Workwear 7-loop', group: 'Standard', spec: 'Seven belt loops (two extra at the side seams), 3/8" finished, bartacked top and bottom.' },
  gold: { label: 'DPP Gold bartack', group: 'DPP', spec: 'Five belt loops, 3/8" finished, each closed with a triple bartack in DPP Gold thread (#B98A4A) top and bottom.' },
  passion: { label: 'Passion CB loop', group: 'DPP', spec: 'Five belt loops; the centre-back loop is 5/8" woven jacquard tape reading DON\'T POSTPONE PASSION, read top to bottom, bartacked in DPP Gold.' },
  hourglass: { label: 'Hourglass CB loop', group: 'DPP', spec: 'Five belt loops; the centre-back loop is cut from the DPP hourglass template (3/4" at the ends, 1/2" at the waist), self fabric, edge-stitched, bartacked in DPP Gold.' },
};
const loopStyle = g => LOOPS[g.loops] ? g.loops : 'classic';
const FITS = { boxy: { label: 'Boxy', w: 1.14, h: 2.5, drop: .14 }, regular: { label: 'Regular', w: 1.0, h: 2.72, drop: 0 }, oversized: { label: 'Oversized', w: 1.24, h: 2.82, drop: .26 } };
// Tops construction. Collar, sleeve, cuff, waistband and stripe choices each carry their own colour and fabric.
// The FW26 set: ringer and rugby collars, polos, quarter-zips, raglan baseball sleeves, hockey / varsity sleeve stripes.
const COLLARS = {
  crew: { label: 'Crew · rib band', seg: 'Crew' },
  mock: { label: 'Mock neck', seg: 'Mock' },
  polo: { label: 'Polo · knit collar, 3-button placket', seg: 'Polo' },
  rugby: { label: 'Rugby · woven collar, 2-button placket', seg: 'Rugby' },
  henley: { label: 'Henley · 3-button placket', seg: 'Henley' },
  qzip: { label: 'Quarter-zip · stand collar', seg: '¼ zip' },
  vinsert: { label: 'V-insert · jersey', seg: 'V-insert' },
  vneck: { label: 'V-neck · rib band (varsity)', seg: 'V-neck' },
};
// Jackets: two styles on the crewneck block with its crew rib smoothed away (crewneck-open), each with a knitted rib stand
// collar, rib cuffs and rib waistband. Varsity closes with metal snaps on a self placket; the bomber with a full #5 zip.
const JACKETS = {
  varsity: { label: 'Varsity · snap front, rib collar', seg: 'Varsity' },
  bomber: { label: 'Bomber · full zip, rib collar', seg: 'Bomber' },
};
const STAND_COLLARS = ['mock', 'qzip', 'varsity', 'bomber'], OPEN_FRONT = ['qzip', 'varsity', 'bomber'];
// Thread for visible topstitching: the picked stitch colour, or (untouched default / same as body) a tonal thread a shade off the body
const threadOf = g => g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() && g.stitch.toUpperCase() !== '#EEF1F9' ? g.stitch : shade(g.color, lum(g.color) > .5 ? -.3 : .3);
const collarLabel = c => (COLLARS[c] || JACKETS[c])?.label || 'Crew';
// Tipping: stripes knitted into the collar, cuff and hem rib (varsity / cricket). Drawn per pixel in the zone shader.
const TIPPING = { '': 'None', '1': 'One stripe', '2': 'Two stripes' };
const TRIM_FABS = {
  rib1: { label: '1×1 rib', comp: '1×1 rib, 95% cotton / 5% spandex', rib: 1 },
  rib2: { label: '2×2 rib · heavy', comp: '2×2 rib, 95% cotton / 5% spandex, 320 gsm', rib: 1 },
  flatknit: { label: 'Flat-knit collar', comp: 'Fully fashioned flat-knit collar, 100% cotton', rib: 1 },
  twill: { label: 'Woven cotton twill', comp: '100% cotton twill 8 oz, fused', rib: 0 },
  self: { label: 'Self fabric', comp: 'Body fabric', rib: 0 },
};
const SLEEVE_STYLES = { setin: 'Set-in', raglan: 'Raglan' };
const CONSTRUCTION_KEYS = ['collar', 'collarFab', 'collarColor', 'placketColor', 'btnColor', 'zipFinish', 'sleeveStyle', 'sleeveFab', 'cuffColor', 'cuffFab', 'hemColor', 'hoodColor', 'slvStripes', 'slvStripeCol', 'slvStripePos', 'hoops', 'hoopCol', 'hoopW', 'tipping', 'tipColor', 'jacketStyle'];
const STAND_SHEAR = .26, FOLD_SHEAR = .14; // forward lean of built collars (the neck tilts ~15° forward): stands, folded polo / rugby collars
const COLLAR_CLIP = .19; // stand collars (mock, ¼ zip): width of the band past the neckline where the body's own rib texture is erased
const CUFF_CLOSE = { button: { label: 'Button', short: 'button', bom: ['Horn-look resin button, 16L, 4-hole', '1 per cuff + 1 spare, in the button colour'] }, dpp: { label: 'DPP button', short: 'DPP button', bom: ['Die-cast metal shank button, 18L, DPP mark struck', '1 per cuff + 1 spare; DPP sideways-hourglass mark, polished rim'] }, link: { label: 'DPP cufflink', short: 'DPP cufflink', bom: ['Die-cast cufflink, oval face 1/2 x 3/4 in, bullet back', '1 pair; DPP sideways-hourglass mark struck on the face'] }, linkText: { label: 'Custom cufflink', short: 'cufflink', bom: ['Die-cast cufflink, oval face 1/2 x 3/4 in, bullet back', '1 pair; engraved'] } };
const CUFF_METALS = { gold: { label: 'Gold', c: '#c9a24a', r: .24 }, steel: { label: 'Steel', c: '#d2d4d8', r: .2 }, gunmetal: { label: 'Gunmetal', c: '#5b5f66', r: .3 }, black: { label: 'Black', c: '#26272b', r: .42 } };
const ZIP_PULLS = { tab: 'DPP tab (engraved)', hourglass: 'Hourglass (DPP symbol)', leather: 'Leather tab', cord: 'Cord + metal tip', ring: 'Ring pull' };
const ZIPS = { nickel: { label: 'Nickel', c: '#c9c7c1', r: .3 }, gunmetal: { label: 'Gunmetal', c: '#4b4c50', r: .35 }, brass: { label: 'Brass', c: '#c9a24a', r: .3 }, black: { label: 'Matte black', c: '#1c1c1e', r: .55 } };
// One-click looks from the FW26 research (Nov 2026). They only set construction + colour fields; everything stays editable.
const TOP_PRESETS = [
  ['Ringer tee', { collar: 'crew', collarFab: 'rib1', collarColor: '#14172B', cuffColor: '#14172B', sleeveStyle: 'setin', slvStripes: 0, hoops: '' }, 'tee'],
  ['Rugby', { collar: 'rugby', collarFab: 'twill', collarColor: '#EEF1F9', placketColor: '#EEF1F9', btnColor: '#EEF1F9', fabric: 'rugbyjersey', hoops: 'all', hoopCol: '#14172B', hoopW: 4, cuffColor: '#14172B', sleeveStyle: 'setin' }, 'longsleeve'],
  ['Polo', { collar: 'polo', collarFab: 'flatknit', fabric: 'pique', hoops: '', slvStripes: 0, sleeveStyle: 'setin' }, 'tee'],
  ['Quarter-zip', { collar: 'qzip', collarFab: 'self', zipFinish: 'gunmetal', hoops: '', sleeveStyle: 'setin' }, 'crewneck'],
  ['Raglan baseball', { collar: 'crew', sleeveStyle: 'raglan', sleeveColor: '#14172B', sleeveColorR: '', collarColor: '#14172B', cuffColor: '#14172B', hoops: '', slvStripes: 0 }, 'longsleeve'],
  ['Hockey jersey', { collar: 'vinsert', collarColor: '#B98A4A', fabric: 'mesh', slvStripes: 2, slvStripeCol: '#B98A4A', slvStripePos: 'elbow', hoops: '', fit: 'oversized', sleeveStyle: 'setin' }, 'longsleeve'],
  ['Football jersey', { collar: 'vinsert', collarColor: '#14172B', sleeveColor: '#14172B', sleeveColorR: '', fabric: 'mesh', slvStripes: 3, slvStripeCol: '#EEF1F9', slvStripePos: 'cuff', hoops: '', fit: 'oversized', sleeveStyle: 'setin' }, 'tee'],
  // Dec 2026 references: varsity V-neck sweat with tipped rib, heritage polo sweat, chunky knit crew, knitted speckle fade
  ['Varsity V-neck', { collar: 'vneck', collarFab: 'rib2', collarColor: '#EEE9DC', cuffColor: '#EEE9DC', hemColor: '#EEE9DC', cuffFab: 'rib2', tipping: '2', tipColor: '#1F4A3A', color: '#EEE9DC', hoops: '', slvStripes: 0, fit: 'oversized', sleeveStyle: 'setin' }, 'crewneck'],
  ['Heritage polo sweat', { collar: 'polo', collarFab: 'flatknit', collarColor: '#1F4A3A', placketColor: '#EEE9DC', cuffColor: '#1F4A3A', hemColor: '#1F4A3A', cuffFab: 'rib2', tipping: '', color: '#EEE9DC', slvStripes: 2, slvStripeCol: '#1F4A3A', slvStripePos: 'elbow', hoops: '', fit: 'boxy', sleeveStyle: 'setin' }, 'crewneck'],
  ['Chunky knit crew', { collar: 'crew', collarFab: 'rib2', collarColor: '', cuffFab: 'rib2', cuffColor: '', hemColor: '', tipping: '', hoops: '', slvStripes: 0, fit: 'oversized', sleeveStyle: 'setin' }, 'crewneck'],
  // Jackets (Dec 2026): a melton varsity with leather sleeves and tipped rib, and an MA-1 flight bomber
  ['Varsity jacket', { jacketStyle: 'varsity', fabric: 'melton', sleeveFab: 'sleeveleather', sleeveColor: '#EEE9DC', sleeveColorR: '', color: '#14172B', collarFab: 'rib2', collarColor: '#14172B', cuffColor: '#14172B', hemColor: '#14172B', cuffFab: 'rib2', tipping: '2', tipColor: '#B98A4A', zipFinish: 'brass', hoops: '', slvStripes: 0, fit: 'boxy', sleeveStyle: 'setin' }, 'jacket'],
  ['Bomber jacket', { jacketStyle: 'bomber', fabric: 'flight', sleeveFab: '', sleeveColor: '', sleeveColorR: '', color: '#3E4433', collarFab: 'rib2', collarColor: '#2B2F25', cuffColor: '#2B2F25', hemColor: '#2B2F25', cuffFab: 'rib2', tipping: '', zipFinish: 'gunmetal', hoops: '', slvStripes: 0, fit: 'regular', sleeveStyle: 'setin' }, 'jacket'],
  // Button-up (Kendrick, Dec 2026): a brushed plaid flannel
  ['Flannel shirt', { fabric: 'flannel', pattern: 'plaid', color: '#A12C24', plaid1: '#A12C24', plaid2: '#1C1C20', plaid3: '#E3D7B8', plaidScale: 1, btnColor: '#2A211B', placketColor: '', collarColor: '', cuffColor: '', hoops: '', slvStripes: 0, tipping: '', fit: 'regular', sleeveStyle: 'setin' }, 'shirt'],
  ['Speckle fade knit', { collar: 'crew', collarFab: 'rib2', cuffFab: 'rib2', pattern: 'fade', fadeColor: '#14172B', fadeAt: .3, color: '#E4E2DD', tipping: '', hoops: '', slvStripes: 0, fit: 'oversized', sleeveStyle: 'setin' }, 'crewneck'],
];
// Effective construction spec for a top, with defaults for designs made before these fields existed.
function topSpec(d) {
  const g = d.garment, cat = d.category, long = cat !== 'tee', jk = cat === 'jacket', sh = cat === 'shirt', fleece = cat === 'crewneck' || cat === 'hoodie' || jk, trim = g.trim || g.color;
  const collar = cat === 'hoodie' ? 'hood' : sh ? 'polo' : jk ? (g.jacketStyle === 'bomber' ? 'bomber' : 'varsity') : COLLARS[g.collar] ? g.collar : 'crew';
  const collarFab = sh ? (TRIM_FABS[g.collarFab] && !TRIM_FABS[g.collarFab].rib ? g.collarFab : 'self') : jk ? (TRIM_FABS[g.collarFab]?.rib ? g.collarFab : 'rib2') : TRIM_FABS[g.collarFab] ? g.collarFab : collar === 'rugby' ? 'twill' : collar === 'polo' ? 'flatknit' : collar === 'qzip' || collar === 'mock' ? (fleece ? 'self' : 'rib2') : 'rib1';
  const collarCol = g.collarColor || (sh ? g.color : trim);
  return {
    collar, long, fleece, collarCol, collarFab,
    placketCol: g.placketColor || (collar === 'rugby' ? collarCol : g.color),
    btn: g.btnColor || (collar === 'rugby' ? '#EEF1F9' : shade(collar === 'rugby' ? collarCol : g.color, lum(g.color) > .5 ? -.25 : .25)),
    zip: ZIPS[g.zipFinish] ? g.zipFinish : 'nickel',
    raglan: g.sleeveStyle === 'raglan', sleeveFab: FABRICS[g.sleeveFab] ? g.sleeveFab : g.fabric,
    cuffCol: g.cuffColor || (sh ? g.color : long ? trim : ''), cuffFab: sh ? 'self' : TRIM_FABS[g.cuffFab] ? g.cuffFab : long || g.cuffColor ? 'rib1' : 'self', // a tee's contrast sleeve band is a ringer band: 1×1 rib
    hemCol: g.hemColor || trim, hoodCol: collar === 'hood' ? g.hoodColor || g.color : '',
    stripes: clamp(Math.round(num(g.slvStripes)), 0, 3), stripeCol: g.slvStripeCol || '#B98A4A', stripePos: g.slvStripePos === 'cuff' ? 'cuff' : 'elbow',
    hoops: g.hoops === 'body' || g.hoops === 'all' ? g.hoops : '', hoopCol: g.hoopCol || '#14172B', hoopW: clamp(num(g.hoopW) || 3, 1, 8),
    tip: collar === 'hood' ? 0 : clamp(Math.round(num(g.tipping)), 0, 2), tipCol: g.tipColor || '#14172B', vDepth: 4.25,
    placketLen: sh ? Math.max(10, (pomAt(d, 'A') || 30) - 3.5) : collar === 'polo' ? 5 : collar === 'rugby' ? 5 : collar === 'henley' ? 5.5 : 0, placketW: collar === 'henley' ? 1 : 1.25,
    buttons: sh ? 7 : collar === 'rugby' ? 2 : collar === 'polo' || collar === 'henley' ? 3 : 0,
    zipLen: jk || (cat === 'hoodie' && g.frontZip === 'full') ? Math.round(((pomAt(d, 'A') || 26) - 2.5) * 4) / 4 : 8, // jackets: CF neck to the bottom of the waistband
    snaps: collar === 'varsity' ? 6 : 0, vStitch: collar === 'crew' && (g.vStitch ? g.vStitch === 'on' : cat === 'crewneck'), // the V-stitch under a sweat's crew neck: on by default for crewneck sweats jacket: jk, shirt: sh, fullZip: cat === 'hoodie' && g.frontZip === 'full',
    pull: ZIP_PULLS[g.zipPull] ? g.zipPull : 'tab', pullCol: g.zipPullCol || (g.zipPull === 'leather' ? '#3B2619' : g.zipPull === 'cord' ? (g.trim && g.trim.toUpperCase() !== '#EEF1F9' ? g.trim : '#16161A') : ''), pullText: String(g.zipPullText ?? 'DPP').slice(0, 8),
    standH: collar === 'mock' ? 1.5 : collar === 'qzip' ? 2.25 : collar === 'varsity' ? 2.25 : collar === 'bomber' ? 2.5 : collar === 'polo' ? .9 : collar === 'rugby' ? 1 : 0,
  };
}
const WOODS = {
  walnut: { label: 'Black walnut', a: '#6a4329', b: '#2f1b10' },
  maple: { label: 'Hard maple', a: '#dcbd8e', b: '#a9824f' },
  ebony: { label: 'Ebony', a: '#33281f', b: '#0f0a07' },
  zebrawood: { label: 'Zebrawood', a: '#d0ae78', b: '#3c2717' },
  sandalwood: { label: 'Red sandalwood', a: '#93503a', b: '#4f2416' },
  koa: { label: 'Koa', a: '#a5652f', b: '#5a3015' },
  bamboo: { label: 'Bamboo', a: '#d2b47c', b: '#9b7a45' },
};
// Worn view for watches: the forearm the watch sits on. "form" is a matte display arm.
// Wrist skin tones, fair to deepest (saved keys light / medium / tan / deep / dark keep working). The deeper tones carry less
// red than before: under the subsurface scatter #734d36 read orange; real deep skin is a cooler, more neutral brown.
const SKIN = { fair: { label: 'Fair', c: '#efd0bb' }, light: { label: 'Light', c: '#e2b697' }, medium: { label: 'Medium', c: '#c79a76' }, olive: { label: 'Olive', c: '#ad8962' }, tan: { label: 'Tan', c: '#97704f' }, brown: { label: 'Brown', c: '#7b573c' }, deep: { label: 'Deep', c: '#634633' }, dark: { label: 'Dark', c: '#4a3328' }, ebony: { label: 'Ebony', c: '#33251e' }, form: { label: 'Display form · matte', c: '#2b2c30' } };
const BEZELS = { steel: { label: 'Brushed steel', c: '#bdbbb6', m: 1, r: .32 }, black: { label: 'Black IP steel', c: '#1d1c1b', m: 1, r: .3 }, gold: { label: 'Gold IP steel', c: '#c9a45c', m: 1, r: .25 }, wood: { label: 'Matching wood' } };
const MOVEMENTS = ['Miyota 2035 · quartz', 'Miyota 8215 · automatic', 'Miyota 82S7 · open-heart automatic', 'Seiko NH35A · automatic', 'Seiko NH34 · GMT automatic', 'Seiko NH38 · skeleton automatic', 'Sellita SW200 · automatic', 'Seiko VK63 · meca-quartz chrono', 'Digital quartz module · 10-yr battery', 'Ana-digi quartz module'];

/* =========================================================================
   2b. Bottoms, underwear, socks — specs, flats, fabric patterns
   ========================================================================= */
const TOPS = ['tee', 'longsleeve', 'crewneck', 'hoodie', 'jacket', 'shirt'], BOTTOMS = ['pants', 'shorts', 'boxers'];
const isTop = c => TOPS.includes(c), isBottom = c => BOTTOMS.includes(c);
const PATTERNS = { solid: 'Solid', plaid: 'Plaid / tartan', gingham: 'Gingham check', pinstripe: 'Pinstripe', camo: 'Woodland camo', fade: 'Speckle fade · knit dégradé' };
// Woven/printed patterns are textures; the speckle fade is drawn in the fabric shader (fabricFX), so it has no map.
const patSurf = g => g.pattern && g.pattern !== 'solid' && g.pattern !== 'fade' && PATTERNS[g.pattern] ? { map: TEX.pattern(g.pattern, g.plaid1, g.plaid2, g.plaid3, num(g.plaidScale) || 1) } : null;
// Speckle fade (knit dégradé): the body colour breaks into single stitches of the fade colour, then clusters, then solid at the hem.
const fadeSpec = g => g.pattern === 'fade' ? { col: g.fadeColor || '#14172B', at: clamp(num(g.fadeAt) || .3, .05, .9), sc: num(g.plaidScale) || 1 } : null;
const ACCESSORIES = ['scarf', 'balaclava', 'duffle', 'satchel'], isAcc = c => ACCESSORIES.includes(c), isBag = c => c === 'duffle' || c === 'satchel';
function bottomsPOM(cat) {
  if (cat === 'satchel') return { unit: 'in', sizes: ['ONE'], base: 'ONE', rows: [
    row({ code: 'A', desc: 'Width, side to side at base', tol: .25, base: 11.75, grade: 0 }),
    row({ code: 'B', desc: 'Height, base to top of body', tol: .25, base: 8, grade: 0 }),
    row({ code: 'C', desc: 'Depth (gusset width)', tol: .125, base: 4.125, grade: 0 }),
    row({ code: 'D', desc: 'Flap depth from top edge', tol: .125, base: 2.875, grade: 0 }),
    row({ code: 'E', desc: 'Front pocket, width × height', tol: .125, base: 9.75, grade: 0 }),
    row({ code: 'F', desc: 'Strap drop, top of body to strap apex (as shipped)', tol: .5, base: 16.5, grade: 0 }),
    row({ code: 'G', desc: 'Strap width (webbing)', tol: .0625, base: 1.25, grade: 0 }),
    row({ code: 'H', desc: 'Strap length, adjustable max', tol: .5, base: 48, grade: 0 })] };
  if (cat === 'duffle') return { unit: 'in', sizes: ['Mini', 'Weekender', 'Large'], base: 'Weekender', rows: [row({ code: 'A', desc: 'Length, end panel to end panel', tol: .25, base: 22, grade: 4 }), row({ code: 'B', desc: 'Height at centre, base to zip', tol: .25, base: 11, grade: 2 }), row({ code: 'C', desc: 'Depth (end panel width)', tol: .25, base: 10.5, grade: 2 }), row({ code: 'D', desc: 'Handle drop, zip to top of handle', tol: .25, base: 8.5, grade: .5 }), row({ code: 'E', desc: 'Handle strap width', tol: .0625, base: 1.5, grade: 0 }), row({ code: 'F', desc: 'Shoulder strap length, adjustable max', tol: .5, base: 52, grade: 0 }), row({ code: 'G', desc: 'Shoulder strap width', tol: .0625, base: 1.25, grade: 0 }), row({ code: 'H', desc: 'Zip opening length', tol: .25, base: 20, grade: 4 })] };  if (cat === 'scarf') return { unit: 'in', sizes: ['OS'], base: 'OS', rows: [row({ code: 'A', desc: 'Drape height as styled (3D reference)', tol: .5, base: 16, grade: 0 }), row({ code: 'S1', desc: 'Length, end to end', tol: 1, base: 70, grade: 0 }), row({ code: 'S2', desc: 'Width', tol: .5, base: 12, grade: 0 }), row({ code: 'S3', desc: 'Hood depth (wrap style)', tol: .5, base: 13, grade: 0 }), row({ code: 'S4', desc: 'Edge finish width', tol: .0625, base: .25, grade: 0 })] };
  if (cat === 'balaclava') return { unit: 'in', sizes: ['S/M', 'L/XL'], base: 'S/M', rows: [row({ code: 'A', desc: 'Total height, crown to hem', tol: .5, base: 13, grade: .5 }), row({ code: 'B1', desc: 'Head ½, relaxed', tol: .25, base: 10, grade: .5 }), row({ code: 'E1', desc: 'Eye opening width', tol: .25, base: 6.5, grade: .25 }), row({ code: 'E2', desc: 'Eye opening height', tol: .125, base: 2.5, grade: 0 }), row({ code: 'N1', desc: 'Neck ½, relaxed', tol: .25, base: 6.5, grade: .25 }), row({ code: 'H1', desc: 'Hem width ½ (bib)', tol: .5, base: 9, grade: .5 })] };
  if (cat === 'socks') return {
    unit: 'in', sizes: ['S', 'M', 'L'], base: 'M', rows: [
      row({ code: 'S1', desc: 'Foot length, heel to toe (relaxed)', tol: .25, base: 9, grade: .75 }),
      row({ code: 'S2', desc: 'Leg height, heel to top of cuff', tol: .25, base: 7, grade: .25 }),
      row({ code: 'S3', desc: 'Top opening ½ (relaxed)', tol: .125, base: 3.75, grade: .125 }),
      row({ code: 'S4', desc: 'Cuff rib height', tol: .125, base: 1.5, grade: 0 }),
      row({ code: 'S5', desc: 'Foot width ½ (relaxed)', tol: .125, base: 3.25, grade: .125 }),
      row({ code: 'S6', desc: 'Heel depth', tol: .125, base: 2.25, grade: .125 }),
    ]
  };
  const S = cat === 'boxers' ? ['S', 'M', 'L', 'XL', '2XL'] : ['28', '30', '32', '34', '36', '38'], base = cat === 'boxers' ? 'M' : '32';
  const g = cat === 'boxers' ? 1 : .5; // waist grade per size step
  const rows = {
    pants: [['A', 'Outseam, waist top to hem', .5, 41, .25], ['W1', 'Waist ½, relaxed', .25, 16, g], ['H1', 'Hip ½, 7" below waist', .5, 21.5, g], ['R1', 'Front rise incl. waistband', .25, 11.5, .125], ['R2', 'Back rise incl. waistband', .25, 15, .125], ['T1', 'Thigh ½, 1" below crotch', .25, 12, .375], ['K1', 'Knee ½, 14" below crotch', .25, 9, .25], ['O1', 'Leg opening ½', .25, 8, .25], ['I1', 'Inseam', .5, 30, 0], ['WB1', 'Waistband height', .0625, 1.5, 0]],
    shorts: [['A', 'Outseam, waist top to hem', .25, 20, .25], ['W1', 'Waist ½, relaxed', .25, 16, g], ['H1', 'Hip ½', .5, 22, g], ['R1', 'Front rise incl. waistband', .25, 12, .125], ['R2', 'Back rise incl. waistband', .25, 15, .125], ['T1', 'Thigh ½, 1" below crotch', .25, 14, .375], ['O1', 'Leg opening ½', .25, 13, .25], ['I1', 'Inseam', .25, 7, 0], ['WB1', 'Waistband height', .0625, 1.75, 0]],
    boxers: [['A', 'Side length, waist top to hem', .25, 12, .25], ['W1', 'Waist ½, relaxed', .25, 14.5, 1], ['H1', 'Hip ½', .5, 20, 1], ['R1', 'Front rise', .25, 10.5, .25], ['R2', 'Back rise', .25, 13, .25], ['I1', 'Inseam', .125, 4.5, 0], ['O1', 'Leg opening ½', .25, 12, .5], ['WB1', 'Elastic waistband height', .0625, 1.5, 0]],
  }[cat];
  return { unit: 'in', sizes: S, base, rows: rows.map(([code, desc, tol, b, gr]) => row({ code, desc, tol, base: b, grade: gr })) };
}
function bottomsBOM(cat) {
  if (cat === 'satchel') return [row({ component: 'Shell', material: '1680D ballistic nylon, PU-coated back (per fabric choice)', supplier: '', spec: 'Ink #14172B lab dip', qty: .6, uom: 'yd', cost: 0 }),
    row({ component: 'Webbing + gussets', material: 'Nylon webbing, 1.25 in, heavy weave', supplier: '', spec: 'Deep #0A0B15; strap, anchors, side gussets, pocket', qty: 2, uom: 'yd', cost: 0 }),
    row({ component: 'Lining', material: '210D nylon, printed DPP jacquard', supplier: '', spec: 'With slip pocket', qty: .5, uom: 'yd', cost: 0 }),
    row({ component: 'Hardware', material: 'D-rings ×2, slider ×1, finish per hardware', supplier: '', spec: 'Brass by default, 1.25 in ID', qty: 3, uom: 'pc', cost: 0 }),
    row({ component: 'Zipper', material: '#5 coil, front pocket', supplier: '', spec: '10 in, pull finish per hardware', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Logo', material: 'DPP mark, heat-transfer / rubberized', supplier: '', spec: 'Gold #B98A4A on flap', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Thread', material: 'Bonded nylon #69', supplier: '', spec: 'Flap topstitch in gold #B98A4A', qty: 1, uom: 'cone', cost: 0 })];
  if (cat === 'duffle') return [row({ component: 'Shell', material: 'Per fabric choice (pebble / smooth full-grain / suede / waxed canvas / ballistic)', supplier: '', spec: '1.4 mm, chrome-tanned', qty: 14, uom: 'sq ft', cost: 0 }), row({ component: 'Trim leather', material: 'Smooth full-grain, edge-painted', supplier: '', spec: 'Handles, straps, piping, tag', qty: 5, uom: 'sq ft', cost: 0 }), row({ component: 'Lining', material: 'Cotton twill, printed DPP jacquard', supplier: '', spec: 'With slip + zip pocket', qty: 1.25, uom: 'yd', cost: 0 }), row({ component: 'Zipper', material: '#8 metal, two-way', supplier: '', spec: '20 in, finish per hardware', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'D-rings', material: 'Solid brass, plated per hardware', supplier: '', spec: '1.5 in', qty: 6, uom: 'pc', cost: 0 }), row({ component: 'Snap hooks', material: 'Swivel snap hook', supplier: '', spec: '1.25 in', qty: 2, uom: 'pc', cost: 0 }), row({ component: 'Rivets / feet', material: 'Double-cap rivets, base studs', supplier: '', spec: '', qty: 12, uom: 'pc', cost: 0 }), row({ component: 'Shoulder pad', material: 'Leather over foam, non-slip back', supplier: '', spec: '6 × 2 in', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Logo stamp', material: 'Brass deboss die / foil', supplier: '', spec: 'From artwork file', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Packaging', material: 'Cotton dust bag + tissue', supplier: '', spec: '', qty: 1, uom: 'pc', cost: 0 })];  if (cat === 'scarf') return [row({ component: 'Body', material: 'Per fabric choice (jersey / brushed knit / wool blend)', supplier: '', spec: 'Cut on grain', qty: 2, uom: 'yd', cost: 0 }), row({ component: 'Edge finish', material: 'Rolled hem / overlock', supplier: '', spec: 'Per S4', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Woven label', material: 'Damask, DPP mark', supplier: '', spec: 'Corner', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Packaging', material: 'Recycled sleeve', supplier: '', spec: 'Folded 10 × 10 in', qty: 1, uom: 'pc', cost: 0 })];
  if (cat === 'balaclava') return [row({ component: 'Body', material: 'Rib knit 95% cotton / 5% spandex or merino', supplier: '', spec: 'Per fabric choice', qty: .4, uom: 'yd', cost: 0 }), row({ component: 'Eye binding', material: 'Self-fabric binding 3/8 in', supplier: '', spec: 'Clean finish', qty: .4, uom: 'yd', cost: 0 }), row({ component: 'Woven label', material: 'Damask, DPP mark', supplier: '', spec: 'Back neck / side', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Packaging', material: 'Header card + polybag', supplier: '', spec: '', qty: 1, uom: 'pc', cost: 0 })];
  const lbl = [row({ component: 'Main label', material: 'Woven damask', supplier: '', spec: 'DPP mark, inside back waistband', qty: 1, uom: 'pc', cost: 0 }), row({ component: 'Care / content label', material: 'Printed satin', supplier: '', spec: 'Left side seam', qty: 1, uom: 'pc', cost: 0 })];
  if (cat === 'socks') return [
    row({ component: 'Body yarn', material: '80% combed cotton / 17% nylon / 3% spandex', supplier: '', spec: '200-needle, terry footbed', qty: 1, uom: 'pr', cost: 0 }),
    row({ component: 'Cuff rib', material: '1×1 rib, spandex plated', supplier: '', spec: 'Per S4', qty: 1, uom: 'pr', cost: 0 }),
    row({ component: 'Heel / toe', material: 'Nylon reinforced', supplier: '', spec: 'Accent color per colorway', qty: 1, uom: 'pr', cost: 0 }),
    row({ component: 'Toe closure', material: 'Hand-linked seamless', supplier: '', spec: 'No bulky toe seam', qty: 1, uom: 'pr', cost: 0 }),
    row({ component: 'Header card', material: 'Uncoated 400 gsm board', supplier: '', spec: 'Drop + pair number', qty: 1, uom: 'pc', cost: 0 }),
  ];
  if (cat === 'boxers') return [
    row({ component: 'Body fabric', material: '92% micro modal / 8% elastane', supplier: '', spec: '190 gsm jersey', qty: .6, uom: 'yd', cost: 0 }),
    row({ component: 'Waistband', material: 'Jacquard woven elastic', supplier: '', spec: 'Knit-in DPP text, per WB1', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Pouch lining', material: 'Same as body', supplier: '', spec: 'Double layer', qty: .1, uom: 'yd', cost: 0 }),
    ...lbl.slice(1), row({ component: 'Packaging', material: 'Recycled box sleeve', supplier: '', spec: '1 or 3-pack', qty: 1, uom: 'pc', cost: 0 }),
  ];
  const pants = cat === 'pants';
  return [
    row({ component: 'Shell fabric', material: pants ? '13.5 oz rigid denim, 100% cotton' : 'Khaki chino twill, 100% cotton', supplier: '', spec: 'Per colorway', qty: pants ? 1.6 : .9, uom: 'yd', cost: 0 }),
    row({ component: 'Pocketing', material: 'Cotton twill 3.5 oz', supplier: '', spec: pants ? 'Front pocket bags' : 'Side-seam pocket bags', qty: .25, uom: 'yd', cost: 0 }),
    ...(pants ? [
      row({ component: 'Fly zipper', material: 'YKK #4.5 brass, closed end', supplier: '', spec: 'Length per front rise; semi-auto lock slider', qty: 1, uom: 'pc', cost: 0 }),
      row({ component: 'Shank button', material: 'Brass tack button, 27L, DPP engraved', supplier: '', spec: 'Waistband CF', qty: 1, uom: 'pc', cost: 0 }),
      row({ component: 'Rivets', material: 'Brass burr rivets, 9 mm', supplier: '', spec: 'Front pocket corners + coin pocket', qty: 6, uom: 'pc', cost: 0 }),
      row({ component: 'Waistband interlining', material: 'Woven fusible, 60 gsm', supplier: '', spec: 'Full waistband', qty: .15, uom: 'yd', cost: 0 }),
    ] : [
      row({ component: 'Waistband elastic', material: 'Knitted elastic, 1 3/4" wide', supplier: '', spec: 'Encased; cut 85% of waist relaxed', qty: .9, uom: 'yd', cost: 0 }),
      row({ component: 'Drawcord', material: 'Flat cotton cord, 3/8"', supplier: '', spec: 'Tonal; knotted or metal-tipped ends', qty: 1.4, uom: 'yd', cost: 0 }),
      row({ component: 'Eyelets', material: 'Metal grommet, 8 mm', supplier: '', spec: 'Waistband CF, 1 1/4" apart, fused behind', qty: 2, uom: 'pc', cost: 0 }),
    ]),
    row({ component: 'Thread', material: pants ? 'Tex 70 core-spun poly' : 'Tex 40 core-spun poly', supplier: '', spec: 'Contrast or tonal, per the Materials page', qty: 1, uom: 'cone', cost: 0 }),
    ...lbl,
    row({ component: 'Hang tag', material: 'Uncoated 400 gsm board', supplier: '', spec: 'Style no., size, barcode', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Polybag', material: 'Recycled LDPE, suffocation warning', supplier: '', spec: 'Size sticker', qty: 1, uom: 'pc', cost: 0 }),
  ];
}
// Switching a pant's style swaps what the style decides: a fabric that belongs to the other style, the leg measurements
// (thigh, knee, opening, inseam) and the style's own trims in the BOM. Rows the designer added, priced or sourced stay.
function applyPantStyle(d) {
  const g = d.garment, sweat = pantStyle(g) === 'sweat', P = d.pom?.rows || [];
  if (sweat && FABRICS[g.fabric]?.weave) g.fabric = 'fleece';
  else if (!sweat && !FABRICS[g.fabric]?.weave) g.fabric = 'denim';
  const set = (code, v, desc) => { const r = P.find(r => r.code === code); if (r) { r.base = v; if (desc) r.desc = desc; } };
  set('T1', sweat ? 12.5 : 12); set('K1', sweat ? 9.5 : 9); set('O1', sweat ? 4.75 : 8, sweat ? 'Cuff ½, relaxed' : 'Leg opening ½'); set('I1', sweat ? 29 : 30);
  if (!Array.isArray(d.bom)) return;
  const mine = r => !r.supplier && !num(r.cost), JEANS = ['Fly zipper', 'Shank button', 'Rivets', 'Waistband interlining'], SWEAT = ['Waistband elastic', 'Drawcord', 'Eyelets', 'Rib cuff'];
  const drop = sweat ? JEANS : SWEAT, at = d.bom.findIndex(r => drop.includes(r.component));
  d.bom = d.bom.filter(r => !(drop.includes(r.component) && mine(r)));
  const shell = d.bom.find(r => r.component === 'Shell fabric'); if (shell && mine(shell)) { const f = FABRICS[g.fabric]; shell.material = f ? f.comp : shell.material; shell.qty = sweat ? 1.4 : 1.6; }
  const add = (sweat ? [
    row({ component: 'Waistband elastic', material: 'Knitted elastic, 1 3/4" wide', supplier: '', spec: 'Encased; cut 85% of waist relaxed', qty: .9, uom: 'yd', cost: 0 }),
    row({ component: 'Drawcord', material: 'Round cotton cord, 1/4"', supplier: '', spec: 'Tonal; tipped ends', qty: 1.5, uom: 'yd', cost: 0 }),
    row({ component: 'Eyelets', material: 'Metal grommet, 8 mm', supplier: '', spec: 'Waistband CF, 1 1/4" apart, fused behind', qty: 2, uom: 'pc', cost: 0 }),
    row({ component: 'Rib cuff', material: '2x2 rib, cotton / 5% spandex', supplier: '', spec: '3" finished, cut 80% of leg opening', qty: .15, uom: 'yd', cost: 0 }),
  ] : presetBOM('pants').filter(r => JEANS.includes(r.component))).filter(r => !d.bom.some(b => b.component === r.component));
  d.bom.splice(at < 0 ? Math.min(2, d.bom.length) : Math.min(at, d.bom.length), 0, ...add);
}
// Belt-loop trims in the BOM: the jacquard tape for the Passion loop, DPP Gold bartack thread for the DPP loops.
function syncLoopBOM(d) {
  if (d.category !== 'pants' || !Array.isArray(d.bom)) return;
  const k = loopStyle(d.garment), jeans = pantStyle(d.garment) === 'jeans', mine = r => !r.supplier && !num(r.cost);
  const want = { 'Jacquard loop tape': jeans && k === 'passion', 'Bartack thread, DPP Gold': jeans && LOOPS[k].group === 'DPP' && k !== 'classic' };
  const make = { 'Jacquard loop tape': () => row({ component: 'Jacquard loop tape', material: 'Woven jacquard tape, 5/8", polyester', supplier: '', spec: "DON'T POSTPONE PASSION in DPP Gold on DPP Ink, reads top to bottom; CB loop only", qty: .1, uom: 'yd', cost: 0 }),
    'Bartack thread, DPP Gold': () => row({ component: 'Bartack thread, DPP Gold', material: 'Tex 70 core-spun poly', supplier: '', spec: 'Pantone match to #B98A4A; loop bartacks only', qty: 1, uom: 'cone', cost: 0 }) };
  Object.keys(want).forEach(c => { const i = d.bom.findIndex(r => r.component === c); if (want[c] && i < 0) { const t = d.bom.findIndex(r => r.component === 'Thread'); d.bom.splice(t < 0 ? d.bom.length : t + 1, 0, make[c]()); } else if (!want[c] && i >= 0 && mine(d.bom[i])) d.bom.splice(i, 1); });
}
// Shirt cuff closure in the BOM: the 'Cuff buttons' row follows the closure (left alone once a supplier or cost is set)
function syncCuffBOM(d) {
  if (d.category !== 'shirt' || !Array.isArray(d.bom)) return; const g = d.garment, cl = CUFF_CLOSE[g.cuffClose] ? g.cuffClose : 'button', met = (CUFF_METALS[g.cuffMetal] || CUFF_METALS.gold).label;
  let r = d.bom.find(x => x.component === 'Cuff buttons' || x.component === 'Cuff closure'); if (!r) { r = row({ component: 'Cuff buttons', material: '', supplier: '', spec: '', qty: 3, uom: 'pc', cost: 0 }); const i = d.bom.map(x => x.component).lastIndexOf('Buttons'); d.bom.splice(i < 0 ? d.bom.length : i + 1, 0, r); } if (r.supplier || num(r.cost)) return; const [mat, spec] = CUFF_CLOSE[cl].bom;
  r.component = cl.startsWith('link') ? 'Cuff closure' : 'Cuff buttons'; r.material = mat + (cl === 'button' ? '' : ', ' + met.toLowerCase() + ' finish'); r.spec = spec + (cl === 'linkText' ? ' "' + String(g.cuffText || 'DPP').slice(0, 6).toUpperCase() + '" on the face' : '') + (cl.startsWith('link') ? '. Cuffs: buttonhole on both layers (no button).' : ' (front buttons: see Buttons)'); r.qty = cl.startsWith('link') ? 2 : 3; r.uom = 'pc';
}function bottomsConstruction(cat) {
  if (cat === 'satchel') return [row({ area: 'Body', method: 'Turned construction, rounded corners, side gussets', spi: '8', notes: 'Bound inside seams.' }), row({ area: 'Flap', method: 'Faced, single-needle topstitch 1/4 in from edge', spi: '8', notes: 'Gold thread line across flap.' }), row({ area: 'Front pocket', method: 'Patch pocket with #5 coil zip', spi: '8', notes: '' }), row({ area: 'Strap anchors', method: 'Webbing tabs bar-tacked through D-rings', spi: '', notes: 'Load-bearing; box-X stitch.' }), row({ area: 'Strap', method: 'Webbing with slider, folded + bar-tacked ends', spi: '', notes: 'Adjustable to 48 in.' }), row({ area: 'Logo', method: 'Heat transfer (rubberized) on flap', spi: '', notes: 'Wash test before bulk.' })];
  if (cat === 'duffle') return [row({ area: 'Body', method: 'Turned construction, piped end panels', spi: '8', notes: 'Bonded nylon thread #138.' }), row({ area: 'Handles', method: 'Rolled over cord core, hand-stitched closure', spi: '7', notes: 'Riveted through D-ring tabs.' }), row({ area: 'Handle straps', method: 'Edge-painted, topstitched, wrap under base', spi: '8', notes: 'Load-bearing; reinforce at base.' }), row({ area: 'Logo', method: 'Heat deboss / emboss / foil stamp', spi: '', notes: 'Die from artwork; test on offcut first.' }), row({ area: 'Base', method: 'Board stiffener + 4 metal feet', spi: '', notes: '' })];  if (cat === 'scarf') return [row({ area: 'Edges', method: 'Rolled hem or 3-thread overlock', spi: '14', notes: 'Hood seam if wrap style.' }), row({ area: 'Finish', method: 'Garment wash, press', spi: '', notes: '' })];
  if (cat === 'balaclava') return [row({ area: 'Crown / back', method: 'Flatlock seams', spi: '14', notes: 'No ridge against the head.' }), row({ area: 'Eye opening', method: 'Self binding, coverstitch', spi: '12', notes: 'Per E1/E2.' }), row({ area: 'Hem', method: 'Coverstitch 3/4 in', spi: '12', notes: '' })];
  if (cat === 'socks') return [row({ area: 'Knit', method: '200-needle circular knit, terry sole', spi: '', notes: 'Y-heel.' }), row({ area: 'Toe', method: 'Hand-linked', spi: '', notes: 'Seamless feel.' }), row({ area: 'Cuff', method: '1×1 rib, spandex plated', spi: '', notes: 'No dig-in.' }), row({ area: 'Finish', method: 'Boarding + pairing', spi: '', notes: 'Pair numbers match header card.' })];
  if (cat === 'boxers') return [row({ area: 'Seams', method: 'Flatlock 4-needle', spi: '14', notes: 'No chafe.' }), row({ area: 'Waistband', method: 'Elastic attached 3-needle coverstitch', spi: '12', notes: '' }), row({ area: 'Leg hem', method: 'Coverstitch 3/4"', spi: '12', notes: '' })];
  if (cat === 'shorts') return [
    row({ area: 'Out/inseam', method: '5-thread safety stitch, pressed to back', spi: '11', notes: '' }),
    row({ area: 'Rise', method: '5-thread safety stitch, coverstitch topstitch', spi: '11', notes: 'Front and back rise per R1 / R2.' }),
    row({ area: 'Waistband', method: 'Separate waistband, elastic encased, 3 rows channel stitch', spi: '11', notes: 'Finished height per WB1. Drawcord exits through 2 eyelets at CF, tacked at CB.' }),
    row({ area: 'Pockets', method: 'Side-seam pockets, bags overlocked, openings bartacked top and bottom', spi: '', notes: 'Opening 6 1/2".' }),
    row({ area: 'Hem', method: 'Twin-needle coverstitch, 1" turn', spi: '11', notes: '' }),
    row({ area: 'Wash', method: 'Garment wash / enzyme per finish', spi: '', notes: 'Target shrinkage < 3%.' }),
  ];
  return [
    row({ area: 'Out/inseam', method: 'Inseam felled, double-needle; outseam 5-thread safety stitch, busted and topstitched to the hip', spi: '10', notes: '' }),
    row({ area: 'Rise', method: 'Back rise felled, double-needle; yoke set with double-needle topstitch', spi: '10', notes: 'Front and back rise per R1 / R2.' }),
    row({ area: 'Waistband', method: 'One-piece fused waistband, single-needle top and bottom, 5 belt loops bartacked top and bottom', spi: '10', notes: 'Finished height per WB1. Loops 3/8" wide, 2 1/4" long.' }),
    row({ area: 'Fly', method: 'Zip fly, J-stitch double-needle, bartack at base and at the J curve', spi: '10', notes: 'Shank button at waistband CF; keyhole buttonhole.' }),
    row({ area: 'Pockets', method: 'Front scoop pockets with coin pocket; back patch pockets double-needle; rivets at front pocket corners, bartacks at back pocket corners', spi: '10', notes: 'Pocket bags French-seamed.' }),
    row({ area: 'Hem', method: 'Chainstitch, 1/2" double turn', spi: '10', notes: '' }),
    row({ area: 'Wash', method: 'Rinse / enzyme per finish', spi: '', notes: 'Target shrinkage < 3%. Wash before attaching hang tag.' }),
  ];
}
// Double-waist spec with defaults (designs from before the rebuild only stored colour, pattern and height)
function wb2Spec(g) {
  const style = g.wb2Style === 'band' ? 'band' : 'boxer', H = clamp(num(g.wb2H) || 1.75, .75, 4);
  const E = style === 'boxer' ? clamp(num(g.wb2E) || 1.25, .75, Math.max(.75, H - .25)) : 0;
  return { style, H, E, reveal: H - E, pattern: g.wb2Pattern || 'plaid', color: g.wb2Color || '#B98A4A', elastic: g.wb2Elastic || '#EEF1F9', ink: g.wb2Ink || '#14172B', text: String(g.wb2Text ?? "DON'T POSTPONE PASSION").trim().toUpperCase() };
}
function bottomsFlat(d, side, stroke) {
  const g = d.garment, fill = g.color, front = side === 'front';
  let s = `<svg viewBox="0 -40 400 480" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round">`;
  if (d.category === 'balaclava') return s + `<path d="M200 10 C120 10 90 80 92 170 C94 250 110 300 100 380 L300 380 C290 300 306 250 308 170 C310 80 280 10 200 10Z" fill="${fill}"/>` + (front ? `<path d="M140 150 C160 128 240 128 260 150 C250 178 150 178 140 150Z" fill="#1a1a1a"/><path d="M140 150 C160 128 240 128 260 150 C250 178 150 178 140 150Z" stroke-dasharray="3 2.5"/>` : '<path d="M200 14 V376" stroke-dasharray="3 2.5"/>') + '<path d="M104 360 H296" stroke-dasharray="3 2.5"/></svg>';
  if (d.category === 'satchel') { const t = g.trim || shade(fill, -.3), st = g.stitch || '#B98A4A';
    return s + (front ? `<path d="M74 196 C70 40 330 40 326 196" stroke="${t}" stroke-width="12" fill="none"/><path d="M74 196 C70 40 330 40 326 196" fill="none"/><rect x="62" y="186" width="22" height="34" rx="4" fill="${t}"/><rect x="316" y="186" width="22" height="34" rx="4" fill="${t}"/>
      <rect x="80" y="196" width="240" height="164" rx="30" fill="${fill}"/><path d="M90 200 H310 C312 230 306 252 296 254 H104 C94 252 88 230 90 200Z" fill="${shade(fill, .05)}"/><path d="M104 244 H296" stroke="${st}" stroke-width="2"/>
      <rect x="104" y="262" width="192" height="82" rx="12" fill="${t}"/><path d="M118 280 H282" stroke-width="2"/><rect x="270" y="275" width="10" height="12" rx="2" fill="#c9a24a"/><text x="200" y="232" text-anchor="middle" font-family="Archivo Black" font-size="16" fill="${st}" stroke="none">DPP</text>`
      : `<path d="M74 196 C70 40 330 40 326 196" stroke="${t}" stroke-width="12" fill="none"/><rect x="80" y="196" width="240" height="164" rx="30" fill="${fill}"/><path d="M92 210 H308" stroke-dasharray="3 2.5"/><text x="200" y="420" text-anchor="middle" font-size="12" fill="${stroke}" stroke="none">BACK PANEL</text>`) + '</svg>'; }
  if (d.category === 'duffle') { const t = g.trim && g.trim !== '#EEF1F9' ? g.trim : shade(fill, -.06);
    return s + (front ? `<path d="M150 200 C150 90 250 90 250 200" stroke="${t}" stroke-width="9" fill="none"/><path d="M150 200 C150 90 250 90 250 200" fill="none"/><path d="M40 230 C40 190 70 175 110 172 L290 172 C330 175 360 190 360 230 L360 360 C360 375 350 382 335 382 L65 382 C50 382 40 375 40 360Z" fill="${fill}"/><path d="M48 232 C48 196 74 183 110 180 L290 180 C326 183 352 196 352 232" stroke-dasharray="3 2.5"/><rect x="138" y="172" width="22" height="210" fill="${t}"/><rect x="240" y="172" width="22" height="210" fill="${t}"/><path d="M141 176 V378 M157 176 V378 M243 176 V378 M259 176 V378" stroke-dasharray="3 2.5"/><circle cx="149" cy="196" r="5"/><circle cx="251" cy="196" r="5"/><path d="M262 214 l36 18 v52 l-36 0Z" fill="${t}"/><path d="M40 250 C10 300 60 420 200 430 C340 420 390 300 360 250" fill="none" stroke-width="2.2"/>`
      : `<path d="M90 120 C90 70 310 70 310 120 L310 360 C310 375 300 382 285 382 L115 382 C100 382 90 375 90 360Z" fill="${fill}"/><path d="M100 128 C100 84 300 84 300 128 L300 356 C300 368 292 372 282 372 L118 372 C108 372 100 368 100 356Z" stroke-dasharray="3 2.5"/><path d="M200 60 V100" stroke-width="2.4"/><circle cx="200" cy="200" r="8"/><text x="200" y="420" text-anchor="middle" font-size="12" fill="${stroke}" stroke="none">END PANEL</text>`) + '</svg>'; }
  if (d.category === 'scarf') return s + `<path d="M120 30 C160 0 240 0 280 30 L300 200 C260 240 140 240 100 200Z" fill="${fill}"/><path d="M150 200 L130 420 L190 420 L200 230Z" fill="${shade(fill, -.06)}"/><path d="M250 200 L270 420 L210 420 L200 230Z" fill="${fill}"/><path d="M130 412 H190 M210 412 H270" stroke-dasharray="3 2.5"/></svg>`;
  if (d.category === 'socks') {
    s += `<path d="M150 0 L150 250 C150 300 130 330 120 360 C110 395 140 410 180 405 L320 395 C350 392 352 360 330 350 L230 330 C215 320 212 300 214 250 L214 0 Z" fill="${fill}"/>`;
    s += `<path d="M150 46 L214 46" stroke-dasharray="3 2.5"/>${[8, 16, 24, 32, 40].map(y => `<path d="M${150 + 6} ${y} V${y + 0}"/>`).join('')}`;
    s += `<path d="M120 360 C110 395 140 410 180 405 L182 360 C160 350 135 345 120 360Z" fill="${g.trim}"/><path d="M300 397 L320 395 C350 392 352 360 330 350 L300 345Z" fill="${g.trim}"/>`;
    return s + '</svg>';
  }
  const short = d.category !== 'pants', box = d.category === 'boxers', hemY = box ? 230 : short ? 300 : 430;
  const wb2 = (g.doubleWB === '1') && !box;
  if (wb2) { // inner layer drawn behind the main waistband: yoke, then the elastic (or the folded second band)
    const w = wb2Spec(g), px = 12, yT = 20 - w.H * px, yE = yT + w.E * px, fab = w.pattern === 'solid' ? w.color : g.plaid1, ln = w.pattern === 'solid' ? shade(w.color, -.3) : g.plaid2;
    s += `<rect x="114" y="${yT}" width="172" height="${w.H * px + 6}" fill="${fab}"/>`;
    if (w.pattern !== 'solid') s += [130, 158, 186, 214, 242, 270].map(x => `<path d="M${x} ${yE} V20" stroke="${ln}" stroke-width="2.4"/>`).join('') + (w.reveal * px > 8 ? `<path d="M114 ${(yE + 20) / 2} H286" stroke="${g.plaid3}" stroke-width="1"/>` : '');
    if (w.style === 'boxer') s += `<rect x="112" y="${yT}" width="176" height="${w.E * px}" fill="${w.elastic}"/><path d="M112 ${yT + 3} H288 M112 ${yE - 3} H288" stroke="${w.ink}" stroke-width=".8"/><path d="M112 ${yE - 1.2} H288" stroke-dasharray="2 2" stroke-width=".8"/>${front && w.text ? `<text x="200" y="${yT + w.E * px / 2 + 2.6}" text-anchor="middle" font-family="Archivo Black" font-size="${Math.min(7.5, w.E * px * .5)}" letter-spacing=".6" fill="${w.ink}" stroke="none">${esc(w.text)}</text>` : ''}`;
    else s += `<rect x="114" y="${yT}" width="172" height="${w.H * px}"/><path d="M116 ${yT + 3} H284 M116 17 H284" stroke-dasharray="3 2.5"/>`;
    if (front && (w.style === 'band' ? w.H : w.reveal) * px > 7) s += `<path d="M196 ${yE} V20"/><circle cx="200" cy="${w.style === 'band' ? yT + w.H * px / 2 : (yE + 20) / 2}" r="2.6" fill="#fff"/>`;
  }
  s += `<path d="M110 20 L290 20 L${box ? 318 : 306} ${hemY} L${box ? 214 : 212} ${hemY} L200 ${box ? 150 : 170} L${box ? 186 : 188} ${hemY} L${box ? 82 : 94} ${hemY} Z" fill="${fill}"/>`;
  s += `<path d="M110 48 L290 48"/>` + (box ? `<path d="M110 22 L290 22 M110 46 L290 46" stroke-dasharray="2 3"/>` : front ? `<path d="M200 48 L200 130" stroke-dasharray="3 2.5"/><path d="M118 48 C130 80 150 90 168 92 M282 48 C270 80 250 90 232 92"/>` : `<path d="M140 90 L180 86 L182 130 L144 134Z M260 90 L220 86 L218 130 L256 134Z"/><path d="M110 48 L200 74 L290 48"/>`);
  if (!box) for (const x of [118, 158, 200, 242, 282]) s += `<rect x="${x - 3}" y="18" width="6" height="32" fill="${fill}"/>`;
  s += `<path d="M${box ? 86 : 96} ${hemY - 10} L${box ? 186 : 188} ${hemY - 10} M${box ? 214 : 212} ${hemY - 10} L${box ? 314 : 304} ${hemY - 10}" stroke-dasharray="3 2.5"/>`;
  return s + '</svg>';
}

/* =========================================================================
   3. Presets — starter specs. Values are industry starting points; confirm on fit sample.
   ========================================================================= */
const row = o => ({ id: uid('r'), ...o });
function presetPOM(cat) {
  if (isBottom(cat) || cat === 'socks' || isAcc(cat)) return bottomsPOM(cat);
  if (cat === 'watch') return {
    unit: 'mm', sizes: ['SPEC'], base: 'SPEC', rows: [
      row({ code: 'W1', desc: 'Case diameter (excl. crown)', tol: .2, base: 42, grade: 0 }),
      row({ code: 'W2', desc: 'Case thickness incl. crystal', tol: .2, base: 11, grade: 0 }),
      row({ code: 'W3', desc: 'Lug width', tol: .1, base: 22, grade: 0 }),
      row({ code: 'W4', desc: 'Lug to lug', tol: .3, base: 50, grade: 0 }),
      row({ code: 'W5', desc: 'Strap width at clasp', tol: .2, base: 18, grade: 0 }),
      row({ code: 'W6', desc: 'Strap length, fits wrist (min–max 150–210)', tol: 2, base: 210, grade: 0 }),
      row({ code: 'W7', desc: 'Crown diameter', tol: .1, base: 5, grade: 0 }),
    ]
  };
  const S = ['XS', 'S', 'M', 'L', 'XL', '2XL'];
  const top = [
    row({ code: 'A', desc: 'Body length from HPS', tol: .5, base: 28, grade: 1 }),
    row({ code: 'B', desc: 'Chest ½ — 1" below armhole', tol: .5, base: 22.5, grade: 1 }),
    row({ code: 'C', desc: 'Sweep ½ — at hem', tol: .5, base: 22.5, grade: 1 }),
    row({ code: 'D', desc: 'Shoulder width, seam to seam', tol: .375, base: 20.5, grade: .75 }),
    row({ code: 'E', desc: 'Armhole straight', tol: .25, base: 10.25, grade: .5 }),
    row({ code: 'F', desc: 'Bicep ½ — 1" below armhole', tol: .25, base: 9.5, grade: .375 }),
  ];
  const neck = [
    row({ code: 'H', desc: 'Neck width, seam to seam', tol: .25, base: 7.5, grade: .25 }),
    row({ code: 'J', desc: 'Front neck drop from HPS', tol: .125, base: 3.5, grade: .125 }),
    row({ code: 'K', desc: 'Back neck drop from HPS', tol: .125, base: .75, grade: 0 }),
  ];
  if (cat === 'tee') return {
    unit: 'in', sizes: S, base: 'M', rows: [...top,
      row({ code: 'G1', desc: 'Sleeve length from shoulder seam', tol: .25, base: 9, grade: .25 }),
      row({ code: 'G2', desc: 'Sleeve opening ½', tol: .25, base: 8, grade: .25 }),
      ...neck, row({ code: 'L', desc: 'Neck rib height', tol: .0625, base: 1, grade: 0 }),
      row({ code: 'M', desc: 'Hem height (twin needle)', tol: .0625, base: 1, grade: 0 })]
  };
  const sleeveLong = [
    row({ code: 'G1', desc: 'Sleeve length from shoulder seam (incl. cuff)', tol: .5, base: 25, grade: .5 }),
    row({ code: 'G2', desc: 'Cuff opening ½ (relaxed)', tol: .25, base: 4, grade: .125 }),
  ];
  if (cat === 'shirt') return { // button-up: woven body, barrel cuffs, point collar on a full placket (CL / PL rows come from the spec)
    unit: 'in', sizes: S, base: 'M', rows: [...top.map(r => ({ ...r, id: uid('r'), base: r.code === 'A' ? 30 : r.code === 'B' ? 23.5 : r.code === 'C' ? 23 : r.base })), ...sleeveLong, ...neck,
      row({ code: 'N', desc: 'Cuff height (barrel cuff)', tol: .125, base: 2.5, grade: 0 }), row({ code: 'P', desc: 'Shirttail hem, CF to side seam rise', tol: .25, base: 2, grade: 0 })]
  };
  if (cat === 'longsleeve') return {
    unit: 'in', sizes: S, base: 'M', rows: [...top, ...sleeveLong, ...neck,
      row({ code: 'L', desc: 'Neck rib height', tol: .0625, base: 1, grade: 0 }),
      row({ code: 'N', desc: 'Cuff height (rib)', tol: .125, base: 2.5, grade: 0 })]
  };
  const fleece = [
    row({ code: 'N', desc: 'Cuff height (rib)', tol: .125, base: 3, grade: 0 }),
    row({ code: 'P', desc: 'Waistband height (rib)', tol: .125, base: 3, grade: 0 }),
    row({ code: 'Q', desc: 'Waistband ½ (relaxed)', tol: .5, base: 19, grade: 1 }),
  ];
  if (cat === 'jacket') return { // set-in sleeve jacket block: rib collar (CL1), cuffs and waistband; front length from csRows
    unit: 'in', sizes: S, base: 'M', rows: [...top.map(r => ({ ...r, id: uid('r'), base: r.code === 'B' ? 24.5 : r.code === 'A' ? 26.5 : r.base })), ...sleeveLong, ...neck, ...fleece.map(r => ({ ...r, id: uid('r'), base: r.code === 'P' ? 2.75 : r.code === 'N' ? 2.75 : r.base }))]
  };
  if (cat === 'crewneck') return {
    unit: 'in', sizes: S, base: 'M', rows: [...top.map(r => ({ ...r, id: uid('r'), base: r.code === 'B' ? 23.5 : r.code === 'A' ? 27.5 : r.base })), ...sleeveLong, ...neck,
      row({ code: 'L', desc: 'Neck rib height', tol: .0625, base: 1.25, grade: 0 }), ...fleece]
  };
  return {
    unit: 'in', sizes: S, base: 'M', rows: [...top.map(r => ({ ...r, id: uid('r'), base: r.code === 'B' ? 24 : r.code === 'A' ? 27.5 : r.base })), ...sleeveLong,
      ...fleece,
      row({ code: 'R', desc: 'Hood height, HPS to crown', tol: .375, base: 14, grade: .25 }),
      row({ code: 'S', desc: 'Hood width ½', tol: .25, base: 11, grade: .25 }),
      row({ code: 'T', desc: 'Kangaroo pocket width at top', tol: .25, base: 12, grade: .25 }),
      row({ code: 'U', desc: 'Kangaroo pocket height', tol: .25, base: 7.5, grade: 0 }),
      row({ code: 'V', desc: 'Drawcord exposed length', tol: .5, base: 16, grade: 0 })]
  };
}
function presetBOM(cat) {
  if (isBottom(cat) || cat === 'socks' || isAcc(cat)) return bottomsBOM(cat);
  if (cat === 'watch') return [
    row({ component: 'Case', material: 'Per spec — shape, material, finish on Materials page', supplier: '', spec: 'Finish per colorway', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Movement', material: 'Per spec sheet', supplier: '', spec: 'See movement field', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Crystal', material: 'Sapphire, AR coated inside', supplier: '', spec: 'Flat, 1.5 mm', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Dial', material: 'Brass, printed', supplier: '', spec: 'Edition number pad-printed', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Hands', material: 'Steel, painted', supplier: '', spec: 'H/M/S set', qty: 1, uom: 'set', cost: 0 }),
    row({ component: 'Bezel / insert', material: 'Per spec', supplier: '', spec: 'Insert print per artwork', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Crown', material: '316L stainless, push-pull', supplier: '', spec: 'Hourglass engraved end', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Caseback', material: '316L stainless, laser engraved', supplier: '', spec: 'Baobab engraving + edition N°/150', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Bracelet / strap', material: 'Per spec', supplier: '', spec: 'Removable links or quick-release bars', qty: 1, uom: 'set', cost: 0 }),
    row({ component: 'Clasp', material: '316L butterfly deployant', supplier: '', spec: 'Logo stamp', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Presentation box', material: 'Wood box, foam insert', supplier: '', spec: 'Numbered certificate card', qty: 1, uom: 'pc', cost: 0 }),
  ];
  const fleece = cat === 'hoodie' || cat === 'crewneck' || cat === 'jacket';
  if (cat === 'shirt') return [
    row({ component: 'Shell fabric', material: FABRICS.flannel.comp, supplier: '', spec: 'Body, sleeves, collar, cuffs, placket; plaid matched at CF and pockets', qty: 2.2, uom: 'yd', cost: 0 }),
    row({ component: 'Interlining', material: 'Fusible woven interlining, 60 gsm', supplier: '', spec: 'Collar, collar stand, cuffs', qty: .25, uom: 'yd', cost: 0 }),
    row({ component: 'Cuff buttons', material: 'Horn-look resin button, 16L, 4-hole', supplier: '', spec: '1 per cuff + 1 spare (front buttons: see Buttons)', qty: 3, uom: 'pc', cost: 0 }),
    row({ component: 'Thread', material: 'Tex 27 core-spun poly', supplier: '', spec: 'Per stitch colour', qty: 1, uom: 'cone', cost: 0 }),
    row({ component: 'Main label', material: 'Woven damask', supplier: '', spec: 'DPP mark, inside the back yoke', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Care / content label', material: 'Printed satin', supplier: '', spec: 'Left side seam, 6" above hem', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Hang tag', material: 'Uncoated 400 gsm board', supplier: '', spec: 'Drop + unit number', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Polybag', material: 'Recycled LDPE, suffocation warning', supplier: '', spec: 'Folded on a board, collar stay in', qty: 1, uom: 'pc', cost: 0 }),
  ];
  if (cat === 'jacket') return [
    row({ component: 'Shell fabric', material: FABRICS.melton.comp, supplier: '', spec: 'Body; sleeves per Sleeve fabric', qty: 1.8, uom: 'yd', cost: 0 }),
    row({ component: 'Lining', material: 'Quilted polyester satin, 80 gsm wadding', supplier: '', spec: 'Body + sleeves, inside welt pocket', qty: 2, uom: 'yd', cost: 0 }),
    row({ component: 'Rib trim', material: '2×2 rib, 70% wool / 30% acrylic, knitted to shape', supplier: '', spec: 'Collar, cuffs, waistband', qty: 1, uom: 'set', cost: 0 }),
    row({ component: 'Welt pockets', material: 'Self-fabric welts, cotton pocketing', supplier: '', spec: '2 hand pockets at the hip', qty: .25, uom: 'yd', cost: 0 }),
    row({ component: 'Thread', material: 'Tex 40 core-spun poly', supplier: '', spec: 'Tonal to body', qty: 1, uom: 'cone', cost: 0 }),
    row({ component: 'Main label', material: 'Woven damask', supplier: '', spec: 'DPP mark, centre back neck on the lining', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Care / content label', material: 'Printed satin', supplier: '', spec: 'Left inside side seam', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Hang tag', material: 'Uncoated 400 gsm board', supplier: '', spec: 'Drop + unit number', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Garment bag', material: 'Recycled LDPE, suffocation warning', supplier: '', spec: 'On hanger', qty: 1, uom: 'pc', cost: 0 }),
  ];
  const b = [
    row({ component: 'Shell fabric', material: fleece ? FABRICS.fleece.comp : FABRICS.heavy.comp, supplier: '', spec: (fleece ? 420 : 300) + ' gsm, pre-shrunk', qty: fleece ? 1.6 : 0.9, uom: 'yd', cost: 0 }),
    row({ component: 'Rib trim', material: '1×1 rib, 95% cotton 5% spandex', supplier: '', spec: 'Collar' + (cat !== 'tee' ? ', cuffs' : '') + (fleece ? ', waistband' : ''), qty: fleece ? .25 : .05, uom: 'yd', cost: 0 }),
    row({ component: 'Thread', material: 'Tex 27 core-spun poly', supplier: '', spec: 'Tonal to body', qty: 1, uom: 'cone', cost: 0 }),
    row({ component: 'Back neck tape', material: 'Cotton twill tape 3/8"', supplier: '', spec: 'Shoulder to shoulder', qty: .3, uom: 'yd', cost: 0 }),
    row({ component: 'Main label', material: 'Woven damask', supplier: '', spec: 'DPP mark, center back neck', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Care / content label', material: 'Printed satin', supplier: '', spec: 'Left side seam, 4" above hem', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Hang tag', material: 'Uncoated 400 gsm board', supplier: '', spec: 'Drop + unit number', qty: 1, uom: 'pc', cost: 0 }),
    row({ component: 'Polybag', material: 'Recycled LDPE, suffocation warning', supplier: '', spec: 'Size sticker', qty: 1, uom: 'pc', cost: 0 }),
  ];
  if (cat === 'hoodie') b.splice(3, 0,
    row({ component: 'Drawcord', material: 'Flat cotton cord 3/8"', supplier: '', spec: 'Tonal', qty: 1.4, uom: 'yd', cost: 0 }),
    row({ component: 'Aglets', material: 'Metal tipping', supplier: '', spec: 'Finish to match', qty: 2, uom: 'pc', cost: 0 }),
    row({ component: 'Eyelets', material: 'Metal grommet 8 mm', supplier: '', spec: 'Hood front', qty: 2, uom: 'pc', cost: 0 }));
  return b;
}
function presetConstruction(cat) {
  if (isBottom(cat) || cat === 'socks' || isAcc(cat)) return bottomsConstruction(cat);
  if (cat === 'watch') return [
    row({ area: 'Case', method: 'CNC turned solid wood, steel inner container press-fit', spi: '', notes: 'Grain runs 12–6. No visible knots or filler.' }),
    row({ area: 'Finish', method: 'Natural oil + matte lacquer, 3 coats', spi: '', notes: 'Splash resistant only — 3 ATM max.' }),
    row({ area: 'Caseback', method: 'Screw-down, 4 screws, rubber gasket', spi: '', notes: 'Laser engrave edition N° and engraving text.' }),
    row({ area: 'Strap', method: 'Pin-linked 3-piece wood links', spi: '', notes: 'Include 2 spare links + link removal tool.' }),
    row({ area: 'QC', method: 'Timekeeping 48h, crown action, crystal seat', spi: '', notes: 'Reject any finish crazing or link gap > 0.3 mm.' }),
  ];
  const r = [
    row({ area: 'Shoulder seam', method: '4-thread overlock w/ twill tape', spi: '12', notes: 'Tape back neck shoulder to shoulder.' }),
    row({ area: 'Side seams', method: '4-thread overlock', spi: '12', notes: 'Care label left side seam.' }),
    row({ area: 'Neck', method: 'Rib attached 4-thread overlock, coverstitch topstitch 1/4"', spi: '12', notes: 'No neck stretch-out; rib cut 85% of opening.' }),
    row({ area: 'Armhole', method: 'Set-in, 4-thread overlock', spi: '12', notes: '' }),
  ];
  if (cat === 'shirt') return [
    row({ area: 'Yoke & shoulders', method: 'Two-ply back yoke, shoulder seams felled', spi: '12', notes: 'Locker loop at the yoke seam.' }),
    row({ area: 'Side & sleeve seams', method: 'Flat-felled, single-needle look, 1/4" fell', spi: '12', notes: 'Plaid matched across the side seams.' }),
    row({ area: 'Cuffs', method: 'Barrel cuff, 1 button, sleeve placket with gauntlet button optional', spi: '14', notes: '' }),
    row({ area: 'Hem', method: 'Shirttail hem, 1/4" double-turned, edge-stitched', spi: '14', notes: '' }),
    row({ area: 'Wash', method: 'Rinse wash, tumble dry, press', spi: '', notes: 'Target shrinkage < 3% L / < 2% W.' }),
  ];
  if (cat === 'jacket') return [
    row({ area: 'Shoulder seam', method: 'Plain seam, pressed open, topstitched 1/4"', spi: '10', notes: 'Shell and lining sewn separately, bagged out.' }),
    row({ area: 'Side seams', method: 'Plain seam, pressed open', spi: '10', notes: 'Welt pocket set 3" above the waistband seam.' }),
    row({ area: 'Armhole', method: 'Set-in, plain seam, pressed to the sleeve', spi: '10', notes: '' }),
    row({ area: 'Cuffs & waistband', method: 'Knitted 2×2 rib, attached with a 4-thread overlock, covered by the lining', spi: '10', notes: 'Rib knitted to length, not cut; tipping matched across the CF opening.' }),
    row({ area: 'Lining', method: 'Quilted satin, bagged out at the front edges and hem', spi: '10', notes: 'Inside welt pocket on the left lining.' }),
    row({ area: 'Pressing', method: 'Steam press on a buck, no shine on the shell', spi: '', notes: '' }),
  ];
  if (cat === 'tee') r.push(row({ area: 'Sleeve & body hem', method: 'Twin-needle coverstitch, 1" turn', spi: '12', notes: '' }));
  else r.push(row({ area: 'Cuffs' + (cat !== 'longsleeve' ? ' & waistband' : ''), method: 'Rib attached 4-thread overlock', spi: '12', notes: 'Rib cut 75% of opening.' }));
  if (cat === 'hoodie') r.push(row({ area: 'Hood', method: '2-ply self-lined, center seam flatlock', spi: '12', notes: 'Eyelets 1.5" from CF edge.' }), row({ area: 'Pocket', method: 'Kangaroo, coverstitch edge, bartack corners', spi: '12', notes: '' }));
  r.push(row({ area: 'Wash', method: 'Garment wash / enzyme, tumble dry', spi: '', notes: 'Target shrinkage < 3% L / < 2% W.' }));
  return r;
}

function newDesign(cat, name) {
  const isW = cat === 'watch', st = Settings.get();
  const seq = S.designs.filter(d => d.category === cat).length + 1;
  return {
    id: uid('d_'), name: name || (isW ? 'Untitled watch' : 'Untitled ' + CATS[cat].label.toLowerCase()),
    styleNo: `DPP-${CATS[cat].code}-${String(seq).padStart(3, '0')}`,
    category: cat, status: 'Concept', drop: '', season: '', factory: '', designer: st.designer,
    msrp: CATS[cat].msrp, edition: isW ? 150 : '', notes: '', printNotes: '',
    created: Date.now(), updated: Date.now(), thumb: null, renders: {},
    garment: { ...(cat === 'satchel' ? { hardware: 'gold' } : {}), color: cat === 'duffle' ? '#1b1b1e' : cat === 'satchel' ? '#14172B' : '#EEF1F9', trim: cat === 'duffle' ? '' : cat === 'satchel' ? '#0A0B15' : '#EEF1F9', stitch: cat === 'socks' ? '#14172B' : cat === 'satchel' ? '#B98A4A' : '#EEF1F9', fabric: { hoodie: 'fleece', crewneck: 'fleece', jacket: 'melton', shirt: 'flannel', pants: 'denim', shorts: 'twill', boxers: 'modal', socks: 'sockknit', duffle: 'pebble', satchel: 'ballistic', balaclava: 'merino', scarf: 'merino' }[cat] || 'heavy', fit: 'boxy', finish: 'none', distress: 'none', pattern: 'solid', sockStyle: 'crew', sockAccent: '1', sockCuff: '', stripes: 0, stripeCol: '#B98A4A', plaid1: '#14172B', plaid2: '#B98A4A', plaid3: '#EEF1F9', plaidScale: 1, doubleWB: '', wb2Style: 'boxer', wb2Color: '#B98A4A', wb2Pattern: 'plaid', wb2H: 2.25, wb2E: 1.25, wb2Elastic: '#EEF1F9', wb2Ink: '#14172B', wb2Text: "DON'T POSTPONE PASSION", sleeveColor: '', sleeveLogo: 'none', sleeveSide: 'left', sleeveLogoColor: '', sleeveLogoSize: 3, sleeveDrop: 2.5, sleeveTech: 'Screen print', collar: 'crew', collarFab: '', collarColor: '', placketColor: '', btnColor: '', zipFinish: 'nickel', sleeveStyle: 'setin', sleeveFab: '', cuffColor: '', cuffFab: '', hemColor: '', slvStripes: 0, slvStripeCol: '#B98A4A', slvStripePos: 'elbow', hoops: '', hoopCol: '#14172B', hoopW: 3, tag: 'woven', tagColor: '#14172B', tagInk: '#EEF1F9', tagSize: 'M', tagText: TAG_TEXT, tagLogo: '1', tagInit: 1, hangTag: isTop(cat) || isBottom(cat) ? '' : '1' },
    watch: { ...WATCH_DEFAULT },
    place: cat === 'satchel' ? { front: { dx: 0, top: .35, s: .17, r: 0, tech: 'Heat transfer' }, back: { dx: 0, top: 2, s: .3, r: 0, tech: 'Heat transfer' } } : cat === 'duffle' ? { front: { dx: 0, top: .4, s: .8, r: 0, tech: 'Deboss (pressed)' }, back: { dx: 0, top: 3, s: .5, r: 0, tech: 'Deboss (pressed)' } } : cat === 'socks' ? { front: { dx: 0, top: 2, s: .25, r: 0, tech: 'Flat embroidery' }, back: { dx: 0, top: 2, s: .25, r: 0, tech: 'Flat embroidery' } } : { front: { dx: 0, top: 3, s: 1, r: 0, tech: 'Screen print' }, back: { dx: 0, top: 4, s: 1, r: 0, tech: 'Screen print' } },
    artwork: cat === 'satchel' ? { front: [{ id: uid('l'), x: 512, y: 512, rot: 0, opacity: 1, hidden: false, locked: false, type: 'mark', name: 'DPP mark · gold', w: 900, h: 900 / (Mark.aspect || 1), color: '#B98A4A' }], back: [] } : cat === 'duffle' ? { front: [{ id: uid('l'), x: 512, y: 512, rot: 0, opacity: 1, hidden: false, locked: false, type: 'mark', name: 'DPP mark (stamp)', w: 640, h: 640 / (Mark.aspect || 1), color: '#000000' }], back: [] } : { front: [], back: [] },
    colorways: [row({ name: 'Main', hex: isW ? WOODS.walnut.a : cat === 'duffle' ? '#1b1b1e' : cat === 'satchel' ? '#14172B' : '#EEF1F9', pantone: '', notes: '' })],
    bom: tagShell(presetBOM(cat)), pom: presetPOM(cat), construction: presetConstruction(cat),
    labels: presetLabels(cat), packaging: presetPackaging(cat),
    costing: { labor: 0, freight: 0, dutyPct: 0, overhead: 0 },
    revisions: [row({ date: today(), author: st.designer, note: 'Created' })],
    refs: [], placements: [],
  };
}

/* =========================================================================
   4. Storage — IndexedDB (designs + image assets), localStorage (settings)
   ========================================================================= */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('dpp-studio', 4);
      r.onupgradeneeded = () => { const d = r.result, has = n => d.objectStoreNames.contains(n); ['designs', 'assets', 'comments', 'suppliers', 'drops'].forEach(n => { if (!has(n)) d.createObjectStore(n, { keyPath: 'id' }); }); };
      // An older tab holding the previous version blocks the upgrade: say so instead of hanging silently.
      r.onblocked = () => toast('Close other DPP Studio tabs to finish updating, then this page continues on its own', true);
      // …and this tab steps aside when a newer version needs the database.
      r.onsuccess = () => { this.db = r.result; this.db.onversionchange = () => { this.db.close(); toast('DPP Studio was updated in another tab. Reloading…'); setTimeout(() => location.reload(), 1200); }; res(); }; r.onerror = () => rej(r.error);
    });
  },
  req(store, mode, fn) {
    return new Promise((res, rej) => { const t = this.db.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); });
  },
  all: s => DB.req(s, 'readonly', o => o.getAll()),
  // Designs and assets mirror to the team cloud when it's on (section 15). raw.* touches this device only.
  async get(s, id) { const v = await DB.req(s, 'readonly', o => o.get(id)); return v || (s === 'assets' && Cloud.on ? Cloud.fetchAsset(id) : v); },
  put(s, v) { const p = DB.raw.put(s, v); Cloud.mirrorPut(s, v); return p; },
  del(s, id) { const p = DB.raw.del(s, id); Cloud.mirrorDel(s, id); return p; },
  raw: {
    put: (s, v) => DB.req(s, 'readwrite', o => o.put(v)),
    del: (s, id) => DB.req(s, 'readwrite', o => o.delete(id)),
  },
};
const Assets = {
  cache: new Map(), imgs: new Map(),
  async put(dataUrl, name = 'image') { const id = uid('a_'); await DB.put('assets', { id, name, data: dataUrl, created: Date.now() }); this.cache.set(id, dataUrl); return id; },
  async get(id) { if (this.cache.has(id)) return this.cache.get(id); const a = await DB.get('assets', id); if (a) this.cache.set(id, a.data); return a?.data; },
  img(id, onload) { // sync accessor for canvas drawing; triggers async load
    const hit = this.imgs.get(id); if (hit?.complete && hit.naturalWidth) return hit;
    if (!hit) { const i = new Image(); this.imgs.set(id, i); this.get(id).then(src => { if (src) { i.onload = () => onload?.(); i.src = src; } }); }
    return null;
  },
  async ready(ids) { await Promise.all(ids.map(async id => { const src = await this.get(id); if (!src) return; let i = this.imgs.get(id); if (!i) { i = new Image(); this.imgs.set(id, i); } if (!i.complete || !i.naturalWidth) { i.src = src; await i.decode().catch(() => { }); } })); },
};
// HPS height as a fraction of each default model's height (hooded models sit lower)
const MODEL_CAL = { tee: .965, longsleeve: .965, shirt: .965, crewneck: .965, jacket: .965, hoodie: .74, pants: 1, shorts: 1, boxers: 1, socks: 1, scarf: 1, balaclava: 1 };
// default files that bundle a body or a second garment: keep only these node names
const MODEL_KEEP = { shorts: ['Object_6'], pants: ['Object_573'] };
// default models whose normal maps carry baked-in logos — use geometry folds only
const MODEL_V = '20261218b'; // bump when a file in assets/models changes: GLBs are fetched without the page's ?v= stamp otherwise
const MODEL_NO_NORMAL = ['pants', 'balaclava']; // balaclava: its baked map carries scan streaks; the rib relief comes from the fabric shader
// default facing fixes (degrees) for models exported facing sideways
const MODEL_ROT = { balaclava: -90 };
// Normal maps whose baked fabric grain was blurred in the file (Blender, dpp-render/refine_models.py: 3 and 6 px at 1024;
// the longsleeve's was a 1 cm rib knit, wrong under any jersey). Ours keeps more of the fine knit scale on these.
const MODEL_SOFT_NORMAL = ['crewneck', 'crewneck-open', 'longsleeve', 'shirt']; // shirt.glb: dpp-render/shirt_build.py, the longsleeve block with a shirttail hem and a back yoke seam
// Open-neck variants (dpp-render/open_neck.py): the modelled crew rib, a rolled fold that read as a ring round the base of
// a stand collar, is smoothed into the shoulder line. Used only under collars built in geometry; the plain crew keeps its rib.
// Values are HPS fractions rescaled for the variant's lower top, so the piece calibrates to the same size as the original.
const MODEL_OPEN = { crewneck: .9714, tee: .9682, jacket: .9714 }; // jacket: always the open crewneck block // longsleeve: its rib is only in the (blurred) normal map, no variant needed
const OPEN_COLLARS = ['mock', 'qzip', 'polo', 'rugby', 'varsity', 'bomber'];
const HEAD_LIFT = .05; // model heads sit slightly above our dial so the hands clear inside the case
// Garment meshes: per-design upload (garment.model asset id) or studio default at assets/models/<category>.glb
const Models = {
  cache: new Map(), // key -> THREE.Object3D | null (null = not available); absent while loading
  pending: new Map(),
  file(d) { const g = d.garment; if (d.category === 'jacket') return 'crewneck-open'; if (d.category === 'shirt') return 'shirt'; return d.category === 'socks' && g.sockStyle === 'noshow' ? 'socks-noshow' : MODEL_OPEN[d.category] && OPEN_COLLARS.includes(g.collar) ? d.category + '-open' : d.category; },
  key(d) { return d.garment.model ? 'asset:' + d.garment.model : 'file:' + this.file(d); },
  peek(d) { return this.cache.get(this.key(d)); },
  load(d) {
    const k = this.key(d); if (this.cache.has(k)) return Promise.resolve(this.cache.get(k));
    if (!this.pending.has(k)) this.pending.set(k, (async () => {
      try {
        const src = d.garment.model ? await Assets.get(d.garment.model) : `assets/models/${this.file(d)}.glb?v=${MODEL_V}`;
        this.cache.set(k, src ? (await new GLTFLoader().loadAsync(src)).scene : null);
      } catch { this.cache.set(k, null); } // no default model for this silhouette — procedural fallback
      this.pending.delete(k); return this.cache.get(k);
    })());
    return this.pending.get(k);
  },
};
const Settings = {
  key: 'dpp.settings',
  get() { return { designer: 'Kendrick', apiKey: '', ...JSON.parse(localStorage.getItem(this.key) || '{}') }; },
  set(p) { localStorage.setItem(this.key, JSON.stringify({ ...this.get(), ...p })); },
};

/* =========================================================================
   5. App state
   ========================================================================= */
const S = { designs: [], current: null, view: 'library', filter: 'all' };
const saveNow = async () => { if (!S.current) return; S.current.updated = Date.now(); S.current.updatedByName = Settings.get().designer; await DB.put('designs', S.current); setSaved(true); };
const saveSoon = debounce(saveNow, 600);
function touch() { setSaved(false); saveSoon(); }
function setSaved(ok) { if (Cloud.on && ok) { const el = $('#saveInd'); if (el) { el.textContent = Cloud.online ? 'Synced' : 'Saved · offline'; el.classList.remove('dirty'); } return; } const el = $('#saveInd'); if (el) { el.textContent = ok ? 'Saved' : 'Saving…'; el.classList.toggle('dirty', !ok); } }

function renderCtx() {
  const d = S.current, el = $('#ctx');
  if (!d) { el.innerHTML = `<span class="cap">No design open</span>`; return; }
  el.innerHTML = `<span class="style">${esc(d.styleNo)}</span>
    <input class="name" id="ctxName" value="${esc(d.name)}" aria-label="Design name">
    <select class="in" id="ctxStatus" style="width:118px;padding:5px 22px 5px 8px">${STATUSES.map(s => `<option ${s === d.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <span class="rv" id="ctxReview">${Review.controls(d)}</span><span class="people" id="ctxPeople">${Presence.chips(d.id)}</span>
    <span class="save-ind" id="saveInd">Saved</span>`;
  $('#ctxName').oninput = e => { d.name = e.target.value; touch(); };
  $('#ctxStatus').onchange = e => { d.status = e.target.value; touch(); };
  Review.wire(d);
}
async function openDesign(id, view = 'studio') {
  await saveNow(); Cloud.flush();
  S.current = S.designs.find(d => d.id === id) || null; Hist.ui();
  if (S.current) await Cloud.ensureMedia(S.current);
  if (S.current?.category === 'pants') { // Dec 2026: the jean cut moved from relaxed to straight. Legs still on the untouched old defaults take the new ones.
    const P = S.current.pom?.rows || [], at = c => num(P.find(r => r.code === c)?.base);
    if (pantStyle(S.current.garment) === 'jeans' && at('T1') === 13 && at('K1') === 10.5 && at('O1') === 9) { [['T1', 12], ['K1', 9], ['O1', 8]].forEach(([c, v]) => { P.find(r => r.code === c).base = v; }); touch(); }
  }
  if (S.current?.fonts?.length) await Fonts.ensure(S.current);
  Notes.open = null; Notes.setMode(false); Cloud.banner(null);
  Art.reset(); renderCtx(); go(view); Presence.beat();
}
const FREE_VIEWS = ['library', 'capture', 'suppliers', 'drops']; // tabs that work with no design open
function go(view) {
  if (!FREE_VIEWS.includes(view) && !S.current) view = 'library';
  S.view = view;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'view-' + view));
  if (view === 'library') { saveNow(); Library.render(); }
  if (view === 'studio') Studio.show();
  if (view === 'artwork') Art.show();
  if (view === 'capture') Capture.show();
  if (view === 'techpack') TechPack.render();
  if (view === 'suppliers') Sup.render();
  if (view === 'drops') Drops.render();
}

/* =========================================================================
   6. Flat sketches (SVG) — used for library thumbs, cat picker, tech pack
   ========================================================================= */
const FLAT = {
  tee: { body: 'M158 40 L98 58 L40 150 L78 173 L112 133 L112 420 L288 420 L288 133 L322 173 L360 150 L302 58 L242 40', sleeve: 'M98 58 L40 150 L78 173 L112 133', stitch: ['M112 410 L288 410', 'M47 141 L85 163', 'M353 141 L315 163'] },
  longsleeve: { body: 'M158 40 L98 58 L66 200 L40 412 L80 416 L98 236 L112 150 L112 420 L288 420 L288 150 L302 236 L320 416 L360 412 L334 200 L302 58 L242 40', sleeve: 'M98 58 L66 200 L40 412 L80 416 L98 236 L112 150', stitch: ['M112 410 L288 410'], cuffs: ['M43 384 L83 388', 'M357 384 L317 388'] },
  crewneck: { body: 'M158 40 L96 58 L62 200 L38 412 L80 416 L98 236 L110 150 L110 420 L290 420 L290 150 L302 236 L320 416 L362 412 L338 200 L304 58 L242 40', sleeve: 'M96 58 L62 200 L38 412 L80 416 L98 236 L110 150', stitch: [], cuffs: ['M41 380 L83 384', 'M359 380 L317 384'], band: 'M110 386 L290 386' },
};
const sleeveHex = g => g.sleeveColor || g.color; // wearer's left sleeve (+x); also the "sleeve color" when both match
const sleeveHexR = g => g.sleeveColorR || sleeveHex(g); // wearer's right sleeve (-x)
// Fit changes the spec, not just the look: deltas from the boxy starter template (M), in inches.
const FIT_POM = {
  boxy: {},
  regular: { A: 1, B: -1.5, C: -1.5, D: -1.5, E: -.5, F: -.5, H: -.25 },
  oversized: { A: 1.5, B: 2.5, C: 2.5, D: 3.5, E: 1, F: 1, G1: 1.5, H: .25, longG1: 1 },
};
// Fit reference blocks: published garment (flat) measurements of trend-setting boxy and oversized pieces, read from each
// brand's own product-page size table in December 2026, inches. A reference is a comp sample on paper: the studio compares
// the DPP spec against it, can set the body to match, and the tech pack shows it to the factory as the fit intent. Chest is
// the brand's chest width (pit to pit); length is as the brand measures it (Represent: front body length).
const FIT_REFS = {
  'rep-oc-tee': { cat: ['tee'], brand: 'Represent', name: 'Owners Club T-Shirt', fit: 'Boxy, cropped', dpp: 'boxy', src: 'representclo.com, Owners Club T-Shirt size table', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL'],
    B: [22.9, 23.4, 24.4, 25.6, 26.8, 28.0], A: [25.8, 26.0, 26.4, 27.0, 27.6, 28.1], G1: [8.2, 8.3, 8.5, 8.7, 8.9, 9.1], note: 'Wide body, short length, 160 g slub jersey, 1x1 rib collar, twin-needle cuffs and hem.' },
  'cb-initial-tee': { cat: ['tee'], brand: 'Cole Buxton', name: 'CB Initial T-Shirt', fit: 'Heavyweight boxy', dpp: 'boxy', src: 'colebuxton.com, CB Initial T-Shirt size table', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL'],
    B: [22.6, 23.2, 23.8, 24.4, 25, 25.6], A: [26, 26.6, 27.2, 27.8, 28.3, 28.9], D: [21.5, 22.2, 23, 23.8, 24.6, 25.4], G1: [7.7, 7.9, 8.1, 8.3, 8.5, 8.7], note: 'Heavyweight boxy block: dropped shoulder, short sleeve, length just past the belt.' },
  'rep-oc-hood': { cat: ['hoodie', 'crewneck'], brand: 'Represent', name: "Owners' Club Hoodie", fit: 'Relaxed oversized, slightly cropped', dpp: 'oversized', src: 'representclo.com, Owners Club Hoodie size table', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL'],
    B: [23.3, 23.8, 24.8, 26.0, 27.2, 28.3], A: [28.0, 28.1, 28.5, 29.1, 29.7, 30.3], G1: [24.8, 24.8, 24.8, 24.8, 24.8, 24.8], note: 'Dropped shoulder, full sleeve, slightly cropped body, rib cuffs and hem. Sleeve published as one length for every size.' },
  'cb-italic-hood': { cat: ['hoodie', 'crewneck'], brand: 'Cole Buxton', name: 'Italic Cole Buxton Hoodie', fit: 'Shrunken: wide and short', dpp: 'boxy', src: 'colebuxton.com, Italic Cole Buxton Hoodie size table', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL'],
    B: [23.2, 24, 24.8, 25.6, 26.4, 27.2], A: [23.4, 24.4, 25.8, 26.4, 27.4, 28.3], D: [23, 23.8, 24.6, 25.4, 26.2, 27], G1: [21.5, 21.9, 22.2, 22.6, 23, 23.4], note: 'Heavy American fleece, garment washed, twin-needle cover-stitched side seams; wide body cut short.' },
};
const FitRef = {
  CODES: [['B', 'Chest ½'], ['A', 'Body length'], ['D', 'Shoulder'], ['G1', 'Sleeve']],
  list(d) { return Object.entries(FIT_REFS).filter(([, r]) => r.cat.includes(d.category)); },
  get(d) { const k = d.pom?.ref; return k && FIT_REFS[k] && FIT_REFS[k].cat.includes(d.category) ? FIT_REFS[k] : null; },
  at(r, code, size) { const i = r.sizes.indexOf(size); return i < 0 || !r[code] ? null : r[code][i]; },
  rows(d, size) { const r = this.get(d); if (!r) return []; size ||= d.garment?.viewSize || d.pom.base;
    return this.CODES.map(([c, l]) => { const p = d.pom.rows.find(x => x.code === c), ref = this.at(r, c, size); if (!p || ref == null) return null; const v = pomAt(d, c, size); return { c, l, v, ref, dv: v - ref, tol: num(p.tol) }; }).filter(Boolean); },
  // set the body to the reference: base-size values, and a grade from the reference's own S to XL spread
  match(d) { const r = this.get(d); if (!r) return 0; let n = 0;
    this.CODES.forEach(([c]) => { const p = d.pom.rows.find(x => x.code === c), ref = this.at(r, c, d.pom.base); if (!p || ref == null) return;
      p.base = Math.round(ref * 8) / 8; const s = this.at(r, c, 'S'), xl = this.at(r, c, 'XL'); if (s != null && xl != null) p.grade = Math.round((xl - s) / 3 * 8) / 8; n++; });
    if (d.category === 'tee') { const C = d.pom.rows.find(x => x.code === 'C'), B = d.pom.rows.find(x => x.code === 'B'); if (C && B) { C.base = B.base; C.grade = B.grade; } } // a boxy tee hangs straight: sweep = chest
    d.garment.fit = r.dpp; d.pom.fit = r.dpp; d.pom.refAt = today(); return n; },
  ui(d) {
    const L = this.list(d); if (!L.length || !d.pom?.rows) return ''; const r = this.get(d), sz = d.garment?.viewSize || d.pom.base;
    const rows = this.rows(d, sz), q = v => (v > 0 ? '+' : v < 0 ? '−' : '') + frac(Math.abs(v)) + '"';
    return `<div class="fld" style="margin-top:10px"><label>Fit reference block</label>
      <select class="in" data-fitref><option value="">None · DPP block only</option>${L.map(([k, x]) => `<option value="${k}" ${d.pom.ref === k ? 'selected' : ''}>${esc(x.brand)} · ${esc(x.name)} (${esc(x.fit)})</option>`).join('')}</select>
      ${r ? `<table class="mini-tbl" style="width:100%;margin-top:6px;font-size:11px;border-collapse:collapse"><tr style="opacity:.7"><td>${esc(sz)}</td><td style="text-align:right">DPP</td><td style="text-align:right">Ref</td><td style="text-align:right">Δ</td></tr>
        ${rows.map(x => `<tr><td>${x.l}</td><td style="text-align:right">${frac(x.v)}"</td><td style="text-align:right">${frac(x.ref)}"</td><td style="text-align:right;color:${Math.abs(x.dv) > x.tol ? 'var(--gold,#B98A4A)' : 'inherit'}">${Math.abs(x.dv) < .0625 ? '·' : q(x.dv)}</td></tr>`).join('')}</table>
        <button class="btn sm block" data-fitmatch style="margin-top:6px;width:100%" title="Sets chest, length${r.D ? ', shoulder' : ''} and sleeve to the reference">Match this block</button>
        <p class="hint" style="margin:4px 0 0">${esc(r.note)} Published garment measurements, ${esc(r.src)}. Gold = outside the POM tolerance. Matching sets the base size and grade; Undo reverts.</p>` : `<p class="hint" style="margin:4px 0 0">Compare this piece against the published measurements of a trend-setting ${d.category === 'tee' ? 'boxy tee' : 'oversized fleece'} block, then match it in one click.</p>`}</div>`;
  },
  // tech pack: the reference as the factory's fit intent, every size side by side with the DPP spec
  tech(d) {
    const r = this.get(d); if (!r) return '';
    const sizes = d.pom.sizes.filter(s => r.sizes.includes(s)), codes = this.CODES.filter(([c]) => r[c] && d.pom.rows.some(x => x.code === c));
    return `<h3 style="margin-top:18px">Fit reference block <em>${esc(r.brand)} · ${esc(r.name)} · ${esc(r.fit)}</em></h3>
      <table class="tp-tbl"><thead><tr><th style="width:18%">POM</th>${sizes.map(s => `<th class="num">${s} · DPP</th><th class="num" style="opacity:.65">${s} · ref</th>`).join('')}</tr></thead>
      <tbody>${codes.map(([c, l]) => `<tr><td>${c} · ${l}</td>${sizes.map(s => `<td class="num">${frac(pomAt(d, c, s))}</td><td class="num" style="opacity:.65">${frac(this.at(r, c, s))}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="tp-small" style="margin-top:6px">The fit intent for this style is the reference block above: the same proportion of width to length, ${esc(r.fit.toLowerCase())}. Build to the DPP column; the reference is published garment measurements (${esc(r.src)}${d.pom.refAt ? ', matched ' + esc(d.pom.refAt) : ''}) and is shown for proportion only. Measuring methods differ between brands: if the first sample's proportion reads differently from the reference, flag it before grading.</p>`;
  },
};
function applyFitPOM(d, from, to, quiet) {
  if (!isTop(d.category)) return;
  if (from === to) { d.pom.fit = to; return; }
  const a = FIT_POM[from] || {}, b = FIT_POM[to] || {}, long = d.category !== 'tee';
  const dv = (T, c) => (c === 'G1' && long ? T.longG1 : T[c]) || 0;
  d.pom.rows.forEach(r => { const k = dv(b, r.code) - dv(a, r.code); if (k) r.base = Math.round((num(r.base) + k) * 8) / 8; });
  d.pom.fit = to;
  const v = c => frac(pomAt(d, c)) + '"';
  if (!quiet) toast(`${FITS[to].label} fit · chest ½ ${v('B')}, body ${v('A')}, sleeve ${v('G1')} (POM updated)`);
}
// a POM measurement at a size (graded from the base size)
function pomAt(d, code, size) {
  const r = d.pom?.rows?.find(x => x.code === code); if (!r) return 0; // sketch-only shells (new-design picker) carry no POM
  const sz = d.pom.sizes || [], i = sz.indexOf(size || d.garment?.viewSize || d.pom.base), b = sz.indexOf(d.pom.base);
  return num(r.base) + num(r.grade) * (i < 0 || b < 0 ? 0 : i - b);
}
// DPP tags. Every category carries one: a sewn label (inside neck / waistband, or a hem tab on scarves and balaclavas)
// and / or a hang tag. Text, logo on or off, ground and ink are editable per design.
const TAG_TEXT = "DON'T POSTPONE PASSION";
const tagKinds = cat => isTop(cat) || isBottom(cat) ? ['label', 'hang'] : cat === 'scarf' || cat === 'balaclava' ? ['hem', 'hang'] : ['hang'];
function tagSpec(d) {
  const g = d.garment, cat = d.category, base = String(d.pom?.base || 'OS');
  const size = isTop(cat) || isBottom(cat) ? g.tagSize || 'M' : cat === 'watch' ? '' : base.length <= 3 ? base : 'OS';
  return { ground: g.tagColor || '#14172B', ink: g.tagInk || '#EEF1F9', logo: g.tagLogo !== '0', text: String(g.tagText ?? TAG_TEXT).trim().toUpperCase(), size,
    sizeLine: cat === 'watch' ? `N° ${String(watchSpec(d).editionNo).padStart(3, '0')} / ${d.edition || 150}` : size === 'OS' || size === 'ONE' ? 'ONE SIZE' : 'SIZE ' + size };
}
function tagCanvas(d, kind) {
  const g = d.garment, T = tagSpec(d), gr = T.ground, ink = T.ink, size = T.size || 'OS', mono = px => `500 ${px}px "JetBrains Mono"`;
  const txt = (x, s, px, X, Y, sp = 0, font) => { x.font = font || mono(px); x.letterSpacing = sp + 'px'; x.fillText(s, X, Y); };
  // the text line under the mark, shrunk to fit
  const line = (x, px, X, Y, sp, maxW) => { if (!T.text) return; x.letterSpacing = sp + 'px'; let p = px + 1; do { p -= 1; x.font = mono(p); } while (x.measureText(T.text).width > maxW && p > 9); x.fillText(T.text, X, Y); };
  // logo off: the text alone is the hero, wrapped and fitted to the space the mark and its line would take
  const hero = (x, cx, cy, w, h) => {
    if (!T.text) return; const words = T.text.split(/\s+/); x.letterSpacing = '1px';
    for (let px = Math.round(h * .62); px > 10; px -= 2) {
      x.font = `400 ${px}px "Archivo Black"`; const lines = []; let cur = '';
      for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (!cur || x.measureText(t).width <= w) cur = t; else { lines.push(cur); cur = wd; } } lines.push(cur);
      if (lines.length * px * 1.1 <= h && lines.every(l => x.measureText(l).width <= w)) { lines.forEach((l, i) => x.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * px * 1.1)); return; }
    }
  };
  const brand = (x, cx, cy, w, h, col, px, ty, sp, maxW) => { x.fillStyle = col; if (T.logo) { Mark.draw(x, cx, cy, w, h, col); line(x, px, cx, ty, sp, maxW); } else { const top = cy - h / 2, bot = ty + px; hero(x, cx, (top + bot) / 2, maxW, bot - top); } };
  if (kind === 'woven') return TEX.canvas(1024, 512, x => {
    x.fillStyle = gr; x.fillRect(0, 0, 1024, 512);
    for (let y = 0; y < 512; y += 4) { x.fillStyle = `rgba(255,255,255,${y % 8 ? .035 : .06})`; x.fillRect(0, y, 1024, 2); } // weft
    x.fillStyle = 'rgba(0,0,0,.28)'; x.fillRect(0, 0, 1024, 26); x.fillRect(0, 486, 1024, 26); // folded selvedges
    x.textAlign = 'center'; x.textBaseline = 'middle';
    brand(x, 430, 215, 360, 250, ink, 30, 400, 8, 640);
    x.fillStyle = ink; x.strokeStyle = ink; x.lineWidth = 5; x.strokeRect(760, 150, 170, 170); txt(x, size, 0, 845, 240, 0, `400 ${size.length > 2 ? 64 : 96}px "Archivo Black"`);
  });
  if (kind === 'printed') return TEX.canvas(1024, 1024, x => {
    const c = lum(g.color) > .5 ? '#14172B' : '#EEF1F9'; x.textAlign = 'center'; x.textBaseline = 'middle';
    brand(x, 512, 250, 520, 330, c, 36, 470, 10, 880); x.fillStyle = c;
    txt(x, size, 0, 512, 620, 0, '400 150px "Archivo Black"');
    txt(x, (FABRICS[g.fabric]?.comp || '').toUpperCase().slice(0, 44), 26, 512, 770, 2);
    txt(x, d.styleNo || '', 30, 512, 840, 6);
  });
  const hole = x => { x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(256, 70, 22, 0, Math.PI * 2); x.fill(); x.globalCompositeOperation = 'source-over'; };
  if (kind === 'hang') return TEX.canvas(512, 896, x => {
    x.fillStyle = gr; x.fillRect(0, 0, 512, 896); hole(x);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    brand(x, 256, 270, 340, 220, ink, 22, 420, 6, 420); x.fillStyle = ink; x.strokeStyle = ink;
    x.globalAlpha = .45; x.lineWidth = 2; x.beginPath(); x.moveTo(60, 480); x.lineTo(452, 480); x.stroke(); x.globalAlpha = 1;
    txt(x, (d.name || '').toUpperCase().slice(0, 22), 0, 256, 545, 2, '400 40px "Archivo Black"');
    txt(x, d.styleNo || '', 26, 256, 605, 6);
    txt(x, T.sizeLine, 34, 256, 690, 8);
    if (d.msrp) txt(x, '$' + d.msrp, 0, 256, 790, 0, '400 54px "Archivo Black"');
  });
  return TEX.canvas(512, 896, x => { // hang tag back: mark + barcode keyed to the style number
    x.fillStyle = gr; x.fillRect(0, 0, 512, 896); hole(x);
    x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (T.logo) Mark.draw(x, 256, 230, 160, 110, ink); else hero(x, 256, 300, 400, 300);
    x.fillStyle = '#f4f3ef'; x.fillRect(86, 560, 340, 200); x.fillStyle = '#111';
    let h = [...String(d.styleNo || 'DPP')].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5381);
    for (let bx = 106; bx < 406;) { h = (h * 1103515245 + 12345) >>> 0; const bw = 2 + (h >>> 28) % 4; if ((h >>> 20) & 1) x.fillRect(bx, 580, bw, 130); bx += bw + 2; }
    x.font = mono(22); x.letterSpacing = '0px'; x.fillText(d.styleNo || '', 256, 735);
    x.fillStyle = ink; if (T.logo) line(x, 20, 256, 830, 6, 420);
  });
}
// Tech-pack lines for the tags
function tagRows(d) {
  const g = d.garment, cat = d.category, T = tagSpec(d), kinds = tagKinds(cat), sw = h => `<span class="tp-sw" style="background:${h}"></span>${String(h).toUpperCase()}`;
  const content = `${T.logo ? 'DPP mark' : 'Text only'}${T.text ? `${T.logo ? ' + ' : ' · '}“${esc(T.text)}”` : ''} · ${sw(T.ground)} / ${sw(T.ink)}`, tag = g.tag || 'woven', rows = [];
  if (kinds.includes('label')) rows.push(['Main label', tag === 'none' ? 'None' : `${tag === 'printed' ? 'Printed tagless' : 'Woven label'} · ${content} · size ${T.size}`]);
  if (kinds.includes('hem')) rows.push(['Hem label', tag === 'none' ? 'None' : `Woven tab 2" × 1" at the hem · ${content}`]);
  rows.push(['Hang tag', g.hangTag === '1' ? `Card 2" × 3 1/2" · ${content} · style no., ${T.sizeLine.toLowerCase()}, barcode · ${cat === 'watch' || isBag(cat) ? 'string loop' : 'string + safety pin'}` : 'None']);
  return rows;
}
FLAT.hoodie = FLAT.jacket = FLAT.crewneck; FLAT.shirt = FLAT.longsleeve;
function flatSVG(d, side = 'front', { art = true, stroke = '#14172B', bg = null } = {}) {
  if (isBottom(d.category) || d.category === 'socks' || isAcc(d.category)) return bottomsFlat(d, side, stroke);
  if (d.category === 'watch') return watchFlat(d, side, stroke);
  const g = d.garment, F = FLAT[d.category], fill = g.color, dark = shade(fill, -.18), sw = 1.6;
  const front = side === 'front';
  stroke = lum(fill) < .3 && stroke === '#14172B' ? shade(fill, .5) : stroke; // keep detail lines visible on dark bodies
  const fleece = d.category === 'hoodie' || d.category === 'crewneck' || d.category === 'jacket';
  const neckScoop = front ? 'Q200 100 158 40' : 'Q200 54 158 40';
  const rib = front ? 'M150 43 Q200 118 250 43' : 'M150 43 Q200 66 250 43';
  let s = `<svg viewBox="0 -40 400 480" xmlns="http://www.w3.org/2000/svg" fill="none" stroke-linejoin="round" stroke-linecap="round">`;
  s += `<defs><pattern id="rib${side}" width="5" height="10" patternUnits="userSpaceOnUse"><path d="M2.5 0V10" stroke="${stroke}" stroke-opacity=".25" stroke-width=".8"/></pattern></defs>`;
  if (bg) s += `<rect x="0" y="-40" width="400" height="480" fill="${bg}"/>`;
  if (d.category === 'hoodie') {
    s += front
      ? `<path d="M150 46 C132 6 160 -26 200 -28 C240 -26 268 6 250 46 Z" fill="${topSpec(d).hoodCol}" stroke="${stroke}" stroke-width="${sw}"/><path d="M166 54 C164 14 236 14 234 54 Q200 104 166 54Z" fill="${shade(topSpec(d).hoodCol, -.18)}" stroke="${stroke}" stroke-width="${sw}"/>`
      : '';
  }
  s += `<path d="${F.body} ${neckScoop}Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  // drawing's left sleeve is the wearer's right on the front view, the wearer's left on the back view
  if (sleeveHex(g).toLowerCase() !== fill.toLowerCase() || sleeveHexR(g).toLowerCase() !== fill.toLowerCase()) [0, 1].forEach(m => { const c = (m === 0) === front ? sleeveHexR(g) : sleeveHex(g); s += `<path d="${F.sleeve}Z" fill="${c}" stroke="${stroke}" stroke-width="${sw}"${m ? ' transform="matrix(-1 0 0 1 400 0)"' : ''}/>`; });
  s += topFlatUnder(d, side, F, stroke, neckScoop);
  s += `<path d="M158 40 Q200 ${front ? 54 : 46} 242 40 ${front ? 'Q200 100 158 40' : 'Q200 54 158 40'}Z" fill="${dark}" stroke="${stroke}" stroke-width="${sw * .8}"/>`;
  if (d.category !== 'hoodie' || !front) s += `<path d="${rib}" stroke="${stroke}" stroke-width="${sw * .8}"/><path d="M158 40 ${neckScoop.replace('Q', 'Q')}" stroke="${stroke}" stroke-width="${sw * .8}"/>`;
  s += topFlatOver(d, side, stroke);
  if (d.category === 'hoodie' && !front) s += `<path d="M146 64 C128 -4 272 -4 254 64 C246 116 154 116 146 64Z" fill="${topSpec(d).hoodCol}" stroke="${stroke}" stroke-width="${sw}"/><path d="M200 -2 L200 108" stroke="${stroke}" stroke-width="${sw * .7}" stroke-dasharray="3 3"/>`;
  (F.stitch || []).forEach(p => s += `<path d="${p}" stroke="${stroke}" stroke-width=".9" stroke-dasharray="3 2.5"/>`);
  (F.cuffs || []).forEach(p => s += `<path d="${p}" stroke="${stroke}" stroke-width="${sw * .8}"/>`);
  if (F.band) s += `<rect x="111" y="386" width="178" height="33" fill="url(#rib${side})"/><path d="${F.band}" stroke="${stroke}" stroke-width="${sw * .8}"/>`;
  if (d.category === 'hoodie' && front) {
    s += `<path d="M138 296 L262 296 L284 376 L116 376Z" fill="${shade(fill, .04)}" stroke="${stroke}" stroke-width="${sw * .9}"/><path d="M142 300 L258 300 M138 296 L116 376 M262 296 L284 376" stroke="${stroke}" stroke-width=".9" stroke-dasharray="3 2.5"/>`;
    s += `<path d="M188 80 C186 120 190 150 184 186 M212 80 C214 120 210 150 216 186" stroke="${shade(g.trim, -.25)}" stroke-width="3"/><circle cx="188" cy="80" r="3" stroke="${stroke}"/><circle cx="212" cy="80" r="3" stroke="${stroke}"/>`;
  }
  if (fleece && front) s += `<path d="M150 43 Q200 124 250 43" stroke="${stroke}" stroke-width=".9" stroke-dasharray="3 2.5"/>`;
  if (art) {
    const url = Art.thumbURL(d, side);
    if (url) { const R = artRectFlat(d, side); s += `<image href="${url}" x="${R.x}" y="${R.y}" width="${R.w}" height="${R.w}" transform="rotate(${front ? d.place[side].r : -d.place[side].r} ${R.x + R.w / 2} ${R.y + R.w / 2})"/>`; }
  }
  return s + '</svg>';
}
// Flats for the tops construction: raglan seams, cuffs / ringer bands, sleeve stripes, rugby hoops (under the neck),
// then the collar, placket, zip and buttons (over it).
function topFlatUnder(d, side, F, stroke, neckScoop) {
  const g = d.garment, T = topSpec(d), front = side === 'front', ppi = 380 / (pomAt(d, 'A') || 28); let s = '';
  const P = (F.sleeve.match(/-?\d+(\.\d+)?/g) || []).map(Number), pts = []; for (let i = 0; i < P.length; i += 2) pts.push([P[i], P[i + 1]]);
  const n = pts.length, O0 = pts[0], O1 = pts[n / 2 - 1], I0 = pts[n - 1], I1 = pts[n / 2], at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const band = (t0, t1, col, m) => { const a = at(O0, O1, t0), b = at(O0, O1, t1), c = at(I0, I1, t1), e = at(I0, I1, t0); return `<path d="M${a} L${b} L${c} L${e}Z" fill="${col}" stroke="${stroke}" stroke-width=".9"${m ? ' transform="matrix(-1 0 0 1 400 0)"' : ''}/>`; };
  const sideCol = m => (m === 0) === front ? sleeveHexR(g) : sleeveHex(g), slen = pomAt(d, 'G1') || (T.long ? 25 : 9);
  if (T.hoops) { const hw = T.hoopW * ppi, x0 = T.hoops === 'all' ? 0 : I0[0], x1 = T.hoops === 'all' ? 400 : 400 - I0[0]; const cid = uid('hc'); s += `<clipPath id="${cid}"><path d="${F.body} ${neckScoop}Z"/></clipPath><g clip-path="url(#${cid})">`; for (let y = 420 - hw, k = 1; y > 0; y -= hw, k++) if (k % 2) s += `<rect x="${x0}" y="${y - hw}" width="${x1 - x0}" height="${hw}" fill="${T.hoopCol}"/>`; s += '</g>'; }
  [0, 1].forEach(m => {
    if (T.raglan) s += `<path d="M152 43 L${I0[0]} ${I0[1]}" stroke="${stroke}" stroke-width="1.3"${m ? ' transform="matrix(-1 0 0 1 400 0)"' : ''}/>` + (sideCol(m).toLowerCase() !== g.color.toLowerCase() ? `<path d="M152 43 L${O0} ${F.sleeve.replace(/^M[\d.]+ [\d.]+/, '').trim()} Z" fill="${sideCol(m)}" stroke="${stroke}" stroke-width="1.3"${m ? ' transform="matrix(-1 0 0 1 400 0)"' : ''}/>` : '');
    if (T.stripes) { const w = .75 / slen, gap = .5 / slen, tot = T.stripes * w + (T.stripes - 1) * gap, tc = T.stripePos === 'elbow' ? .52 : 1 - ((T.long || g.cuffColor ? (T.long ? 2.5 : 1) : 0) + .5) / slen - tot / 2; for (let k = 0; k < T.stripes; k++) { const t0 = tc - tot / 2 + k * (w + gap); s += band(t0, t0 + w, T.stripeCol, m); } }
    if (T.long || g.cuffColor) { const c = T.cuffCol || sideCol(m), h = (T.long ? (pomAt(d, 'N') || 2.5) : (pomAt(d, 'M') || 1)) / slen; if (c.toLowerCase() !== sideCol(m).toLowerCase()) s += band(1 - h, 1, c, m); }
  });
  if (T.fleece && T.hemCol.toLowerCase() !== g.color.toLowerCase()) s += `<rect x="111" y="386" width="178" height="33" fill="${T.hemCol}" stroke="${stroke}" stroke-width=".9"/>`;
  return s;
}
function topFlatOver(d, side, stroke) {
  const g = d.garment, T = topSpec(d), front = side === 'front', ppi = 380 / (pomAt(d, 'A') || 28), cc = T.collarCol; let s = '';
  if (T.collar === 'hood') return '';
  const btn = (y, r = 4) => `<circle cx="200" cy="${y}" r="${r}" fill="${T.btn}" stroke="${stroke}" stroke-width=".8"/>`;
  if (T.collar === 'crew' || T.collar === 'henley' || T.collar === 'vinsert') s += `<path d="${front ? 'M150 43 Q200 118 250 43 L242 40 Q200 100 158 40 Z' : 'M150 43 Q200 66 250 43 L242 40 Q200 54 158 40 Z'}" fill="${cc}" stroke="${stroke}" stroke-width=".9"/>`;
  if (T.fullZip && front) { const mc = ZIPS[T.zip].c, y0 = 58; s += `<path d="M200 ${y0} V418" stroke="${mc}" stroke-width="5"/><path d="M200 ${y0} V418" stroke="${stroke}" stroke-width="5" stroke-dasharray="1 1.6" stroke-opacity=".6"/><rect x="195" y="${y0 + 2}" width="10" height="13" rx="2" fill="${mc}" stroke="${stroke}" stroke-width=".8"/><rect x="197" y="${y0 + 14}" width="6" height="14" rx="2" fill="${T.pull === 'leather' || T.pull === 'cord' ? T.pullCol : mc}" stroke="${stroke}" stroke-width=".8"/>`; }
  if (T.collar === 'vinsert' && front) s += `<path d="M176 86 L200 ${86 + 4.25 * ppi * .6} L224 86 Q200 94 176 86Z" fill="${cc}" stroke="${stroke}" stroke-width="1"/>`;
  if (T.collar === 'vneck') { // the V opening with its rib band (and tipping); back view keeps the crew band
    if (!front) s += `<path d="M150 43 Q200 66 250 43 L242 40 Q200 54 158 40 Z" fill="${cc}" stroke="${stroke}" stroke-width=".9"/>`;
    else { const ay = 43 + T.vDepth * ppi * .9, bw = 13; s += `<path d="M150 43 L200 ${ay} L250 43 L242 40 L200 ${ay - bw * 1.25} L158 40 Z" fill="${cc}" stroke="${stroke}" stroke-width=".9"/><path d="M158 40 L200 ${ay - bw * 1.25} L242 40 Q200 34 158 40Z" fill="${shade(g.color, -.55)}" stroke="${stroke}" stroke-width=".8"/>`;
      if (T.tip) [.36, .64].slice(0, T.tip === 2 ? 2 : 1).forEach((f, i, a) => { const k = a.length === 1 ? .5 : f, ox = 8 * k, oy = bw * 1.25 * k; s += `<path d="M${150 + ox} ${43 - 3 * k} L200 ${ay - oy} L${250 - ox} ${43 - 3 * k}" fill="none" stroke="${T.tipCol}" stroke-width="2.2"/>`; }); } }
  if (STAND_COLLARS.includes(T.collar)) { const h = T.standH * ppi; s += front ? `<path d="M154 42 Q200 ${OPEN_FRONT.includes(T.collar) ? 70 : 52} 246 42 L242 ${42 - h} Q200 ${36 - h} 158 ${42 - h} Z" fill="${cc}" stroke="${stroke}" stroke-width="1.3"/>` : `<path d="M154 42 Q200 50 246 42 L242 ${42 - h} Q200 ${36 - h} 158 ${42 - h} Z" fill="${cc}" stroke="${stroke}" stroke-width="1.3"/>`;
    if (T.collar === 'qzip' && front) { const y0 = 42 - h + 3, y1 = 68 + T.zipLen * ppi; s += `<path d="M200 ${y0} V${y1}" stroke="${ZIPS[T.zip].c}" stroke-width="5"/><path d="M200 ${y0} V${y1}" stroke="${stroke}" stroke-width="5" stroke-dasharray="1 1.6" stroke-opacity=".6"/><rect x="195" y="${y0 + 2}" width="10" height="13" rx="2" fill="${ZIPS[T.zip].c}" stroke="${stroke}" stroke-width=".8"/><rect x="197" y="${y0 + 14}" width="6" height="14" rx="2" fill="${ZIPS[T.zip].c}" stroke="${stroke}" stroke-width=".8"/>`; }
    if (T.jacket && T.tip) [.42, .66].slice(0, T.tip === 2 ? 2 : 1).forEach(f => { const y = 42 - h * f; s += `<path d="M157 ${y} Q200 ${y - 6} 243 ${y}" stroke="${T.tipCol}" stroke-width="2.4"/>`; });
    if (T.collar === 'bomber' && front) { const y0 = 42 - h + 3, mc = ZIPS[T.zip].c; s += `<path d="M200 ${y0} V418" stroke="${mc}" stroke-width="5"/><path d="M200 ${y0} V418" stroke="${stroke}" stroke-width="5" stroke-dasharray="1 1.6" stroke-opacity=".6"/><rect x="195" y="${y0 + 2}" width="10" height="13" rx="2" fill="${mc}" stroke="${stroke}" stroke-width=".8"/><rect x="197" y="${y0 + 14}" width="6" height="14" rx="2" fill="${mc}" stroke="${stroke}" stroke-width=".8"/>`; }
    if (T.collar === 'varsity' && front) { const mc = ZIPS[T.zip].c, y0 = 60, y1 = 380; s += `<path d="M203 ${y0} V418" stroke="${stroke}" stroke-width="1.2"/><path d="M${197} ${y0 + 6} V412 M${209} ${y0 + 6} V412" stroke="${stroke}" stroke-width=".8" stroke-dasharray="3 2.5"/>`; for (let k = 0; k < T.snaps; k++) s += `<circle cx="200" cy="${y0 + 14 + (y1 - y0 - 14) * k / (T.snaps - 1)}" r="5.2" fill="${mc}" stroke="${stroke}" stroke-width=".9"/>`; } }
  if (T.placketLen && front) { const w = T.placketW * ppi, y0 = 70, y1 = y0 + T.placketLen * ppi * .8; s += `<rect x="${200 - w / 2}" y="${y0}" width="${w}" height="${y1 - y0}" fill="${T.placketCol}" stroke="${stroke}" stroke-width="1.1"/><path d="M${200 - w / 2 + 2} ${y1 - 4} H${200 + w / 2 - 2}" stroke="${stroke}" stroke-width=".8" stroke-dasharray="2 2"/>`; for (let k = 0; k < T.buttons; k++) s += btn(y0 + (y1 - y0) * (k + .6) / (T.buttons + .3), T.collar === 'rugby' ? 4.6 : 3.8); }
  if ((T.collar === 'polo' || T.collar === 'rugby')) s += front
    ? `<path d="M158 36 L132 54 L188 ${T.collar === 'rugby' ? 104 : 98} L196 68 Z" fill="${cc}" stroke="${stroke}" stroke-width="1.3"/><path d="M242 36 L268 54 L212 ${T.collar === 'rugby' ? 104 : 98} L204 68 Z" fill="${cc}" stroke="${stroke}" stroke-width="1.3"/><path d="M158 36 Q200 46 242 36" stroke="${stroke}" stroke-width="1"/>`
    : `<path d="M148 46 Q200 64 252 46 L246 26 Q200 40 154 26 Z" fill="${cc}" stroke="${stroke}" stroke-width="1.3"/>`;
  return s;
}
function artRectFlat(d, side) {
  const fit = FITS[d.garment.fit] || FITS.boxy, P = d.place[side];
  const ppi = 178 / (2 * fit.w * 10); // flat px per inch
  const w = 14 * P.s * ppi, cx = 200 + (side === 'front' ? 1 : -1) * P.dx * ppi * -(-1);
  return { x: cx - w / 2, y: 40 + P.top * ppi, w };
}
function watchFlat(d, side, stroke) {
  const W = watchSpec(d), cHex = caseHex(W), G = WATCH_GEOM[W.shape] || WATCH_GEOM.round, k = 98;
  const path = (pts, s) => 'M' + pts.map(p => `${(200 + p.x * k * s).toFixed(1)} ${(200 - p.y * k * s).toFixed(1)}`).join(' L') + 'Z';
  const caseP = W.shape === 'round' ? null : shapePts(W.shape, 1, 64);
  const metalStrap = ['oyster', 'jubilee', 'integrated', 'mesh'].includes(W.strap), metalHex = CASE_MATS[W.caseMat]?.kind === 'metal' ? cHex : '#c4c3bf';
  let s = `<svg viewBox="0 -40 400 480" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="${stroke}" stroke-width="1.4">`;
  const zEdge = 200 - G.halfZ * k;
  if (W.strap === 'woodlinks' || metalStrap) {
    const A = W.strap === 'woodlinks' ? (WOODS[W.strapAccent] || WOODS.maple).a : shade(metalHex, -.08), C = W.strap === 'woodlinks' ? (WOODS[W.strapWood] || WOODS.walnut).a : shade(metalHex, .12);
    for (let i = 0; i < 4; i++) { const y1 = zEdge - 22 - i * 30, y2 = 400 - zEdge + 22 + i * 30, w = 124 - i * 5; [y1, y2].forEach(y => { s += `<rect x="${200 - w / 2}" y="${y - 13}" width="${w * .3}" height="26" rx="3" fill="${A}"/><rect x="${200 - w / 2 + w * .31}" y="${y - 13}" width="${w * .38}" height="26" rx="3" fill="${C}"/><rect x="${200 + w / 2 - w * .3}" y="${y - 13}" width="${w * .3}" height="26" rx="3" fill="${A}"/>`; }); }
  } else {
    const sc = W.strapColor; s += `<rect x="142" y="-30" width="116" height="${zEdge + 30}" rx="8" fill="${sc}"/><rect x="142" y="${400 - zEdge}" width="116" height="${zEdge + 30}" rx="6" fill="${sc}"/>`;
    if (W.strap === 'nato') s += `<rect x="194" y="-30" width="12" height="${zEdge + 30}" fill="${W.strapColor2}" stroke="none"/><rect x="194" y="${400 - zEdge}" width="12" height="${zEdge + 30}" fill="${W.strapColor2}" stroke="none"/>`;
    if (W.strap === 'leather') s += `<path d="M150 -30 V${zEdge} M250 -30 V${zEdge} M150 ${400 - zEdge} V430 M250 ${400 - zEdge} V430" stroke="${W.strapColor2}" stroke-dasharray="4 3"/>`;
  }
  if (W.shape !== 'octagon') s += [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => `<rect x="${200 + x * 62 - 11}" y="${200 + z * G.halfZ * k - 20}" width="22" height="40" rx="4" fill="${cHex}"/>`).join('');
  s += `<rect x="${200 + G.halfX * k - 2}" y="190" width="16" height="20" rx="3" fill="${metalHex}"/>`;
  s += caseP ? `<path d="${path(caseP, 1)}" fill="${cHex}"/>` : `<circle cx="200" cy="200" r="${1.06 * k}" fill="${cHex}"/>`;
  if (side === 'front') {
    const dialPath = G.dialRect ? path(shapePts(W.shape, G.dialScale, 64), 1) : null, dr = G.dialR * k;
    if (W.shape === 'octagon') s += `<path d="${path(shapePts('octagon', .97), 1)}" fill="${shade(cHex, .15)}"/>` + Array.from({ length: 8 }, (_, i) => { const a = Math.PI / 8 + i * Math.PI / 4; return `<circle cx="${200 + Math.cos(a) * .95 * k}" cy="${200 - Math.sin(a) * .95 * k}" r="3.5" fill="${shade(cHex, -.3)}"/>`; }).join('');
    else if (!G.dialRect && W.bezelStyle !== 'none') s += W.bezelStyle === 'gmt' ? `<path d="M${200 - .93 * k} 200 A${.93 * k} ${.93 * k} 0 0 1 ${200 + .93 * k} 200Z" fill="${W.bezelColor}"/><path d="M${200 - .93 * k} 200 A${.93 * k} ${.93 * k} 0 0 0 ${200 + .93 * k} 200Z" fill="${W.bezelColor2}"/>` : `<circle cx="200" cy="200" r="${.93 * k}" fill="${/diver|tachy/.test(W.bezelStyle) ? W.bezelColor : shade(cHex, .12)}"/>`;
    const fillD = W.dialStyle === 'skeleton' ? '#4a4d52' : W.dial;
    s += dialPath ? `<path d="${dialPath}" fill="${fillD}"/>` : `<circle cx="200" cy="200" r="${(/diver|gmt|tachy/.test(W.bezelStyle) && W.shape === 'round' ? .73 : G.dialR) * k}" fill="${fillD}"/>`;
    if (W.dialStyle === 'skeleton') s += `<circle cx="200" cy="170" r="22" fill="#c9ccd2" stroke-width=".8"/><circle cx="225" cy="205" r="13" fill="#d8b26a" stroke-width=".8"/><circle cx="178" cy="212" r="11" fill="#d8b26a" stroke-width=".8"/><circle cx="200" cy="${200 + G.dialR * k * .42}" r="14" stroke="#d8b26a" stroke-width="2"/>`;
    if (W.dialStyle === 'openheart') s += `<circle cx="${200 - G.dialR * k * .54}" cy="200" r="${G.dialR * k * .26}" fill="#4a4d52"/><circle cx="${200 - G.dialR * k * .54}" cy="200" r="${G.dialR * k * .14}" stroke="#d8b26a" stroke-width="2"/>`;
    if (/panda/.test(W.dialStyle)) [[1, 0], [-1, 0], [0, 1]].forEach(([x, y]) => s += `<circle cx="${200 + x * .46 * dr * G.fit}" cy="${200 + y * .46 * dr * G.fit}" r="${.2 * dr * G.fit}" fill="${W.dialStyle === 'panda' ? W.index : '#EEF1F9'}" stroke-width=".8"/>`);
    const rr = dr * G.fit;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; s += `<line x1="${200 + Math.sin(a) * rr * .76}" y1="${200 - Math.cos(a) * rr * .76}" x2="${200 + Math.sin(a) * rr * .92}" y2="${200 - Math.cos(a) * rr * .92}" stroke="${W.index}" stroke-width="${i % 3 ? 2 : 3.4}"/>`; }
    s += `<line x1="200" y1="200" x2="200" y2="${200 - rr * .5}" stroke="${W.index}" stroke-width="4"/><line x1="200" y1="200" x2="${200 + rr * .55}" y2="${200 + rr * .18}" stroke="${W.index}" stroke-width="3"/><line x1="200" y1="${200 + rr * .15}" x2="200" y2="${200 - rr * .8}" stroke="${W.accent}" stroke-width="1.2"/><circle cx="200" cy="200" r="4" fill="${W.index}" stroke="none"/>`;
    if (W.date !== 'none') { const p = W.date === '3' ? [200 + rr * .68, 200] : [200, 200 + rr * .68]; s += `<rect x="${p[0] - 8}" y="${p[1] - 6}" width="16" height="12" fill="#f7f5f0" stroke-width=".8"/>`; }
  } else {
    s += `<circle cx="200" cy="200" r="${.8 * k}" fill="#cfcdc8"/><circle cx="200" cy="200" r="${.72 * k}" stroke-dasharray="2 3"/>`;
    [[150, 150], [250, 150], [150, 250], [250, 250]].forEach(([x, y]) => s += `<circle cx="${x}" cy="${y}" r="4" fill="#9a9893"/>`);
    s += `<text x="200" y="196" text-anchor="middle" font-family="JetBrains Mono" font-size="10" fill="#14172B" stroke="none">N° ${String(W.editionNo).padStart(3, '0')} / ${d.edition || 150}</text><text x="200" y="214" text-anchor="middle" font-family="Archivo" font-size="7.5" letter-spacing="1.5" fill="#14172B" stroke="none">${esc(W.engraving)}</text>`;
  }
  return s + '</svg>';
}

/* =========================================================================
   7. Library
   ========================================================================= */
const Library = {
  render() {
    const q = $('#libSearch').value.trim().toLowerCase(), st = $('#libStatus').value;
    const grp = d => S.filter === 'all' || d.category === S.filter || (S.filter === 'tops' && isTop(d.category)) || (S.filter === 'bottoms' && isBottom(d.category)) || (S.filter === 'acc' && (isAcc(d.category) || d.category === 'socks'));
    const list = S.designs.filter(d => grp(d) && (!st || d.status === st) && (!S.reviewOnly || Review.forMe(d))
      && (!q || [d.name, d.styleNo, d.drop, d.season, d.factory].join(' ').toLowerCase().includes(q))).sort((a, b) => b.updated - a.updated);
    Review.badge();
    $('#libCount').textContent = S.designs.length;
    const c = s => S.designs.filter(d => d.status === s).length;
    $('#libStats').innerHTML = [['In concept', c('Concept')], ['Sampling', c('Sampling') + c('Revision')], ['Approved', c('Approved')], ['Production', c('Production')]]
      .map(([l, n]) => `<div><b>${String(n).padStart(2, '0')}</b><span class="cap">${l}</span></div>`).join('');
    $('#cards').innerHTML = `<button class="card new" id="cardNew"><div><div class="plus">+</div><b>New design</b><span class="cap">Tee · fleece · watch</span></div></button>` +
      list.map(d => `<div class="card" data-id="${d.id}" tabindex="0">
        <div class="th">${d.thumb ? `<img src="${d.thumb}" alt="">` : flatSVG(d, 'front')}<span class="no">${esc(d.styleNo)}</span>${Review.chip(d)}
          <div class="acts"><button data-act="dup">Duplicate</button><button data-act="del">Delete</button></div><span class="people">${Presence.chips(d.id)}</span></div>
        <div class="meta"><div class="t">${esc(d.name)}</div>
          <div class="l"><span class="pill" data-s="${d.status}">${d.status}</span><span class="mono" style="color:var(--muted)">${Notes.openCount(d.id) ? `<b class="ncount">${Notes.openCount(d.id)} open note${Notes.openCount(d.id) === 1 ? '' : 's'}</b> · ` : ''}${CATS[d.category].label} · ${ago(d.updated)}${d.updatedByName && d.updatedByName !== Settings.get().designer ? ' · ' + esc(d.updatedByName) : ''}</span></div></div></div>`).join('');
    $('#cardNew').onclick = () => Library.newModal();
  },
  newModal(prefill) {
    let cat = prefill?.category || 'tee';
    const ico = c => flatSVG({ ...newDesignShell(c) }, 'front', { art: false, stroke: '#EEF1F9' });
    modal(`<h2>New design</h2><p class="sub">Pick the base. Specs, BOM and grading prefill from the DPP starter templates.</p>
      <div class="cat-pick">${Object.keys(CATS).map(c => `<button data-c="${c}" class="${c === cat ? 'on' : ''}">${ico(c)}${CATS[c].label}</button>`).join('')}</div>
      <div class="fld" style="margin-top:16px"><label>Name</label><input class="in" id="nName" placeholder="e.g. Blueprint 01 — Sand" value="${esc(prefill?.name || '')}"></div>
      <div class="acts"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Create</button></div>`, (m, close) => {
      $$('.cat-pick button', m).forEach(b => b.onclick = () => { cat = b.dataset.c; $$('.cat-pick button', m).forEach(x => x.classList.toggle('on', x === b)); });
      $('[data-x]', m).onclick = close;
      $('[data-ok]', m).onclick = async () => { const d = newDesign(cat, $('#nName').value.trim()); if (prefill?.apply) prefill.apply(d); S.designs.push(d); await DB.put('designs', d); close(); openDesign(d.id, prefill?.view || 'studio'); };
      $('#nName').focus();
    });
  },
  async dup(id) {
    const src = S.designs.find(d => d.id === id); const d = structuredClone(src);
    d.id = uid('d_'); d.name = src.name + ' (copy)'; d.created = d.updated = Date.now(); d.status = 'Concept'; d.drop = ''; // a copy isn't in the source's drop plan
    d.styleNo = `DPP-${CATS[d.category].code}-${String(S.designs.filter(x => x.category === d.category).length + 1).padStart(3, '0')}`;
    d.revisions = [row({ date: today(), author: Settings.get().designer, note: 'Duplicated from ' + src.styleNo })];
    S.designs.push(d); await DB.put('designs', d); this.render(); toast('Duplicated ' + src.styleNo);
  },
  async del(id) {
    const d = S.designs.find(x => x.id === id);
    if (!await confirmBox('Delete ' + d.styleNo + '?', `“${d.name}” and its specs will be removed from this device. Export a backup first if unsure.`)) return;
    S.designs = S.designs.filter(x => x.id !== id); await DB.del('designs', id); Notes.dropDesign(id);
    if (S.current?.id === id) { S.current = null; renderCtx(); }
    this.render(); toast('Deleted ' + d.styleNo);
  },
};
function newDesignShell(cat) { return { category: cat, edition: 150, garment: { color: '#1e2236', trim: '#1e2236', fit: 'boxy' }, watch: { dia: 42, caseWood: 'walnut', bezel: 'steel', dial: '#1e2236', index: '#EEF1F9', accent: '#B98A4A', strapWood: 'walnut', strapAccent: 'walnut', editionNo: 1, engraving: '' }, place: { front: {}, back: {} } }; }

/* =========================================================================
   8. Procedural textures
   ========================================================================= */
const TEX = {
  _c: {},
  canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; },
  // draw in a logical size, store at 2x pixels (sharp dials / inserts up close)
  canvasHi(size, draw) { return this.canvas(size * 2, size * 2, (x) => { x.scale(2, 2); draw(x, size, size); }); },
  // stamped logos: the art only supplies the shape; colour comes from the material (darker + burnished when pressed, gold foil)
  press(art, base, mode) { const N = art.width, mk = () => { const c = document.createElement('canvas'); c.width = c.height = N; return c; }, solid = (src, col) => { const c = mk(), x = c.getContext('2d'); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = col; x.fillRect(0, 0, N, N); return c; };
    const mask = solid(art, '#fff'), map = mk(), m = map.getContext('2d'); m.fillStyle = base; m.fillRect(0, 0, N, N); m.drawImage(solid(art, mode === 'foil' ? '#C9A24A' : shade(base, mode === 'deboss' ? -.22 : .04)), 0, 0);
    const alpha = mk(), a = alpha.getContext('2d'); a.fillStyle = '#000'; a.fillRect(0, 0, N, N); a.filter = 'blur(9px)'; for (let i = 0; i < 4; i++) a.drawImage(mask, 0, 0); a.filter = 'none'; a.drawImage(mask, 0, 0);
    const bump = mk(), b = bump.getContext('2d'); b.fillStyle = mode === 'emboss' ? '#000' : '#fff'; b.fillRect(0, 0, N, N); b.filter = 'blur(2.5px)'; b.drawImage(solid(art, mode === 'emboss' ? '#fff' : '#000'), 0, 0);
    let metal = null; if (mode === 'foil') { metal = mk(); const t = metal.getContext('2d'); t.fillStyle = '#000'; t.fillRect(0, 0, N, N); t.drawImage(mask, 0, 0); metal = new THREE.CanvasTexture(metal); }
    const map3 = new THREE.CanvasTexture(map); map3.colorSpace = THREE.SRGBColorSpace; map3.anisotropy = 16;
    return { mode, map: map3, alpha: new THREE.CanvasTexture(alpha), bump: new THREE.CanvasTexture(bump), metal }; },
  // leather grain: pebble = packed soft cells, smooth = faint pores, suede = fine nap
  grain(kind) { const key = 'grain_' + kind; if (this[key]) return this[key]; const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
    x.fillStyle = '#808080'; x.fillRect(0, 0, N, N); const cnt = kind === 'pebble' ? 5200 : kind === 'suede' ? 30000 : 2200, r0 = kind === 'pebble' ? 3.2 : kind === 'suede' ? .7 : .9;
    for (let i = 0; i < cnt; i++) { const px = Math.random() * N, py = Math.random() * N, r = r0 * (.6 + Math.random() * .8), v = kind === 'pebble' ? 150 + Math.random() * 60 : 60 + Math.random() * 50; const gr = x.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, `rgb(${v},${v},${v})`); gr.addColorStop(1, 'rgba(128,128,128,0)'); x.fillStyle = gr; [-N, 0, N].forEach(ox => [-N, 0, N].forEach(oy => { if (Math.abs(px + ox - N / 2) < N / 2 + r && Math.abs(py + oy - N / 2) < N / 2 + r) { x.beginPath(); x.arc(px + ox, py + oy, r, 0, 7); x.fill(); } })); }
    return (this[key] = new THREE.CanvasTexture(c)); },
  repeat(t, x, y) { const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(x, y); c.needsUpdate = true; return c; },
  // Knit relief (bump). Jersey-type faces are drawn as real stitches: columns (wales) of V-shaped loops, each leg a round
  // yarn with a faint twist, every stitch a little different. Being periodic, the relief filters to an even, smooth face
  // at a distance; random per-pixel noise filtered into blotches instead, and read as stucco on fleece.
  // kinds: jersey (32 wales × 40 courses a tile), fleece (the same face, softer and lower), sock (coarser yarn, rounder
  // loops), pile (polar fleece: soft clouds, no stitches), waffle (old grid).
  knit(kind) {
    const k = 'knit' + kind; if (this._c[k]) return this._c[k];
    if (kind !== 'waffle') {
      const N = 512, sock = kind === 'sock', soft = kind === 'fleece';
      const c = this.canvas(N, N, (x, w, h) => {
        const im = x.getImageData(0, 0, w, h), p = im.data, hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
        if (kind === 'pile') { // soft fibre clouds at three sizes, wrapped
          const oct = [[8, .5], [16, .3], [48, .2]].map(([f, a]) => { const g = Array.from({ length: f * f }, () => Math.random()); return [f, a, g]; });
          for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let v = 0; oct.forEach(([f, a, g]) => { const fx = i / w * f, fy = j / h * f, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), G = (a2, b2) => g[((b2 % f) + f) % f * f + ((a2 % f) + f) % f];
            v += a * lerp(lerp(G(x0, y0), G(x0 + 1, y0), sx), lerp(G(x0, y0 + 1), G(x0 + 1, y0 + 1), sx), sy); }); const o = (j * w + i) * 4; p[o] = p[o + 1] = p[o + 2] = clamp(60 + v * 140 + (Math.random() - .5) * 6, 0, 255); p[o + 3] = 255; }
          x.putImageData(im, 0, 0); return;
        }
        const WC = sock ? 24 : 32, CC = sock ? 26 : 40, sw = N / WC, sc = N / CC, rY = (sock ? .25 : .21) * sw, tw = soft ? .05 : .12;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
          const px = i / sw, py = j / sc, ci = Math.floor(px), s = px - ci; let best = 0;
          for (let dc = -1; dc <= 1; dc++) { const cj = Math.floor(py) + dc, t = py - cj, r0 = hash(((ci % WC) + WC) % WC, ((cj % CC) + CC) % CC);
            for (const sg of [-1, 1]) { // one leg: from the loop's top (spread out) down to where the V closes
              const ax = (.5 + sg * (.31 + (r0 - .5) * .04)) * sw, ay = -.2 * sc, bx = (.5 + sg * .06) * sw, by = 1.04 * sc, X = s * sw, Y = t * sc;
              const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, u = clamp(((X - ax) * dx + (Y - ay) * dy) / L2, 0, 1), ex = X - ax - dx * u, ey = Y - ay - dy * u, dd = Math.sqrt(ex * ex + ey * ey);
              const R = rY * (.92 + .16 * Math.sin(u * Math.PI)) * (.94 + r0 * .12); if (dd >= R) continue;
              let hv = Math.sqrt(1 - (dd / R) ** 2) * (.82 + .18 * Math.sin(u * Math.PI)) * (.9 + r0 * .14);
              hv *= 1 - tw * (.5 + .5 * Math.sin((u * Math.sqrt(L2) * .9 + sg * (ex * dy - ey * dx) / Math.sqrt(L2) * 1.6) * 1.3)); // yarn twist
              best = Math.max(best, hv); } }
          const v = (soft ? 70 + best * 120 : 46 + best * 170) + (Math.random() - .5) * (soft ? 10 : 6), o = (j * w + i) * 4; p[o] = p[o + 1] = p[o + 2] = clamp(v, 0, 255); p[o + 3] = 255;
        }
        x.putImageData(im, 0, 0);
      });
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return (this._c[k] = t);
    }
    const c = this.canvas(256, 256, (x, w, h) => {
      x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
      const im = x.getImageData(0, 0, w, h), p = im.data;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        let v = 128 + (Math.random() - .5) * 26;
        if (kind === 'waffle') v += ((i % 32 < 4) || (j % 32 < 4)) ? 60 : -10;
        else if (kind !== 'fleece') v += Math.sin((i % 8) / 8 * Math.PI * 2) * 22 + ((j + (i % 8 < 4 ? 0 : 3)) % 6 < 3 ? 10 : -10);
        const o = (j * w + i) * 4; p[o] = p[o + 1] = p[o + 2] = v;
      }
      x.putImageData(im, 0, 0);
    });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return (this._c[k] = t);
  },
  rib() {
    if (this._c.rib) return this._c.rib;
    const c = this.canvas(64, 64, (x, w, h) => { for (let i = 0; i < w; i++) { const v = 128 + Math.sin(i / 8 * Math.PI * 2) * 90; x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(i, 0, 1, h); } });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return (this._c.rib = t);
  },
  wood(sp) {
    const k = 'wood' + sp; if (this._c[k]) return this._c[k];
    const W = WOODS[sp] || WOODS.walnut, zebra = sp === 'zebrawood';
    const c = this.canvas(1024, 1024, (x, w, h) => {
      x.fillStyle = W.a; x.fillRect(0, 0, w, h);
      const [br, bg, bb] = hexToRgb(W.b), [lr, lg, lb] = hexToRgb(shade(W.a, .16));
      // broad growth bands (light and dark), then fine grain lines, then open pores
      for (let n = 0; n < 30; n++) { const y = Math.random() * h, t = 16 + Math.random() * 90, dk = Math.random() < .55, c0 = dk ? `${br},${bg},${bb}` : `${lr},${lg},${lb}`, gr = x.createLinearGradient(0, y - t, 0, y + t);
        gr.addColorStop(0, `rgba(${c0},0)`); gr.addColorStop(.5, `rgba(${c0},${dk ? .3 : .24})`); gr.addColorStop(1, `rgba(${c0},0)`); x.fillStyle = gr; x.fillRect(0, y - t, w, t * 2); }
      for (let n = 0; n < (zebra ? 70 : 560); n++) {
        const y0 = Math.random() * h, amp = 3 + Math.random() * 12, f = .003 + Math.random() * .008, ph = Math.random() * 7;
        x.strokeStyle = `rgba(${br},${bg},${bb},${zebra ? .55 + Math.random() * .35 : .05 + Math.random() * .26})`;
        x.lineWidth = zebra ? 3 + Math.random() * 7 : .5 + Math.random() * 1.8;
        x.beginPath(); for (let i = 0; i <= w; i += 8) { const y = y0 + Math.sin(i * f + ph) * amp + Math.sin(i * f * 3.1 + ph) * amp * .3; i ? x.lineTo(i, y) : x.moveTo(i, y); } x.stroke();
      }
      x.fillStyle = `rgba(${br},${bg},${bb},.45)`; for (let n = 0; n < 6000; n++) x.fillRect(Math.random() * w, Math.random() * h, 3 + Math.random() * 13, .8);
      const im = x.getImageData(0, 0, w, h), p = im.data;
      for (let i = 0; i < p.length; i += 4) { const v = (Math.random() - .5) * 14; p[i] += v; p[i + 1] += v; p[i + 2] += v; }
      x.putImageData(im, 0, 0);
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; return (this._c[k] = t);
  },
  // brushed metal: fine parallel scratches (rot turns them 90 degrees, for links brushed along the bracelet)
  brushed(rot) { const k = 'brushed' + (rot ? 'R' : ''); if (this._c[k]) return this._c[k];
    const c = this.canvas(256, 256, (x, w, h) => { x.fillStyle = '#808080'; x.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { const v = Math.random() < .5 ? 255 : 0, y = Math.random() * h, x0 = Math.random() * w, l = 40 + Math.random() * 200, t = .6 + Math.random(); x.fillStyle = `rgba(${v},${v},${v},${.05 + Math.random() * .16})`; x.fillRect(x0, y, l, t); x.fillRect(x0 - w, y, l, t); } });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rot ? 2 : 6, rot ? 2 : 6); if (rot) { t.center.set(.5, .5); t.rotation = Math.PI / 2; } t.anisotropy = 8; return (this._c[k] = t); },
  // leather hide: soft tonal blotches that multiply the dye colour
  // skin micro-relief (bump): the fine criss-cross of skin lines in two families, pores, and a soft noise. Drawn wrapped,
  // so the tile repeats without a seam. (A leather grain stretched along the arm read as streaks.)
  skin() { if (this._c.skin) return this._c.skin;
    const c = this.canvas(512, 512, (x, w, h) => { x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
      const wrap = f => [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]].forEach(([ox, oy]) => f(ox, oy));
      [.62, -.55].forEach(a0 => { for (let i = 0; i < 1100; i++) { const px = Math.random() * w, py = Math.random() * h, l = 5 + Math.random() * 20, an = a0 + (Math.random() - .5) * .45, o = .05 + Math.random() * .12, lw = .6 + Math.random() * .7;
        wrap((ox, oy) => { x.strokeStyle = `rgba(0,0,0,${o})`; x.lineWidth = lw; x.beginPath(); x.moveTo(px + ox, py + oy); x.lineTo(px + ox + Math.cos(an) * l, py + oy + Math.sin(an) * l); x.stroke(); }); } });
      for (let i = 0; i < 4200; i++) { const px = Math.random() * w, py = Math.random() * h, r = .5 + Math.random() * 1.1, o = .1 + Math.random() * .22; wrap((ox, oy) => { x.fillStyle = `rgba(0,0,0,${o})`; x.beginPath(); x.arc(px + ox, py + oy, r, 0, 7); x.fill(); }); }
      const im = x.getImageData(0, 0, w, h), p = im.data; for (let i = 0; i < p.length; i += 4) { const v = (Math.random() - .5) * 10; p[i] += v; p[i + 1] += v; p[i + 2] += v; } x.putImageData(im, 0, 0); });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return (this._c.skin = t); },
  mottle() { if (this._c.mottle) return this._c.mottle;
    const c = this.canvas(512, 512, (x, w, h) => { x.fillStyle = '#f2f2f2'; x.fillRect(0, 0, w, h); for (let i = 0; i < 280; i++) { const px = Math.random() * w, py = Math.random() * h, r = 16 + Math.random() * 70, gr = x.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, Math.random() < .6 ? 'rgba(165,165,165,.24)' : 'rgba(255,255,255,.3)'); gr.addColorStop(1, 'rgba(200,200,200,0)'); x.fillStyle = gr; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); } });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return (this._c.mottle = t); },
  // 2x2 rib with the knit loops drawn in: raised wales carry rows of stitches, the valleys stay smooth
  ribKnit() { if (this._c.ribK) return this._c.ribK;
    const c = this.canvas(128, 128, (x, w, h) => { const im = x.getImageData(0, 0, w, h), p = im.data;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const rib = Math.sin(i / 16 * Math.PI * 2), col = Math.floor(i / 4), ph = (j + (col % 2) * 4) % 8 / 8, loop = Math.sin(ph * Math.PI), wale = Math.abs(Math.sin(i / 4 * Math.PI));
        const v = 128 + rib * 62 + (rib > -.2 ? (loop - .5) * 46 * wale : 0) + (Math.random() - .5) * 18, o = (j * w + i) * 4; p[o] = p[o + 1] = p[o + 2] = clamp(v, 0, 255); p[o + 3] = 255; }
      x.putImageData(im, 0, 0); });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return (this._c.ribK = t); },
  carbon() {
    if (this._c.carbon) return this._c.carbon;
    const c = this.canvas(512, 512, (x, w, h) => { x.fillStyle = '#141415'; x.fillRect(0, 0, w, h); for (let i = 0; i < 1400; i++) { const v = 30 + Math.random() * 70 | 0; x.fillStyle = `rgba(${v},${v},${v + 4},.75)`; x.save(); x.translate(Math.random() * w, Math.random() * h); x.rotate(Math.random() * 6.3); x.beginPath(); x.moveTo(0, 0); x.lineTo(6 + Math.random() * 26, Math.random() * 6); x.lineTo(Math.random() * 18, 4 + Math.random() * 14); x.fill(); x.restore(); } });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); return (this._c.carbon = t);
  },
  // Woven fabric surfaces (bump height maps): twill diagonals, denim slub, corduroy wales, duck canvas, ripstop grid, nylon, linen
  weave(kind) {
    const k = 'weave:' + kind; if (this._c[k]) return this._c[k];
    const S = 256, c = this.canvas(S, S, (x) => {
      const im = x.createImageData(S, S), p = im.data, col = Array.from({ length: S }, () => Math.random()), row = Array.from({ length: S }, () => Math.random());
      for (let y = 0; y < S; y++) for (let i = 0; i < S; i++) {
        const n = Math.random() * 16 - 8; let v = 128;
        if (kind === 'twill') v = 128 + 70 * Math.sin(((i + y) % 6) / 6 * Math.PI * 2) + n;
        else if (kind === 'denim') v = 128 + 80 * Math.sin(((i + y * 1.0) % 8) / 8 * Math.PI * 2) * (.75 + col[i] * .25) + (row[y] - .5) * 40 + n;
        else if (kind === 'cord') { // cut-pile wales: a full rounded crown of pile, a narrow sharp channel where the pile was cut, fibre streaks along each wale
          const w = (i % 32) / 32, crown = Math.pow(Math.sin(w * Math.PI), .32), wi = (i >> 5) & 7; v = 22 + 205 * crown + crown * ((col[i] - .5) * 34 + n * 1.3 + ((wi * 37 % 11) / 11 - .5) * 14); }
        else if (kind === 'canvas') v = 128 + 70 * ((((i >> 2) + (y >> 2)) & 1) ? 1 : -1) * Math.sin((i % 4) / 4 * Math.PI) + n;
        else if (kind === 'ripstop') v = 128 + 35 * ((((i >> 1) + (y >> 1)) & 1) ? 1 : -1) + ((i % 48 < 3 || y % 48 < 3) ? 90 : 0) + n;
        else if (kind === 'nylon') v = 128 + n * .5 + 10 * Math.sin(y / 2);
        else if (kind === 'linen') v = 128 + 50 * ((((i >> 1) + (y >> 1)) & 1) ? 1 : -1) * .6 + (col[i] - .5) * 90 + (row[y] - .5) * 70 + n;
        const o = (y * S + i) * 4; p[o] = p[o + 1] = p[o + 2] = clamp(v, 0, 255); p[o + 3] = 255;
      }
      x.putImageData(im, 0, 0);
    });
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; return (this._c[k] = t);
  },
  // Yarn-colour variation (multiplies the base colour): denim slub/fading, linen irregular slubs
  weaveTint(kind) {
    const k = 'tint:' + kind; if (this._c[k]) return this._c[k];
    const S = 512, c = this.canvas(S, S, (x) => {
      x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
      for (let i = 0; i < (kind === 'denim' ? 900 : 500); i++) { const g = 200 + Math.random() * 55 | 0; x.fillStyle = `rgba(${g},${g},${g},${kind === 'denim' ? .55 : .4})`; x.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 2, 6 + Math.random() * (kind === 'denim' ? 60 : 30)); }
      if (kind === 'denim') { x.globalAlpha = .18; for (let i = 0; i < 160; i++) { x.fillStyle = '#ffffff'; x.fillRect(Math.random() * S, Math.random() * S, 1, 20 + Math.random() * 80); } }
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; return (this._c[k] = t);
  },
  // Woven / printed fabric patterns: plaid (tartan sett), gingham, pinstripe
  pattern(kind, c1, c2, c3, scale = 1, small = false) {
    const k = ['pat', kind, c1, c2, c3, scale, small].join(':'); if (this._c[k]) return this._c[k];
    const cv = this.canvas(512, 512, (x, w, h) => {
      x.fillStyle = c1; x.fillRect(0, 0, w, h);
      if (kind === 'plaid') {
        const sett = [[c1, 70], [c2, 14], [c1, 26], [c3, 8], [c1, 26], [c2, 14], [c1, 70], [shade(c1, -.35), 40], [c3, 4], [shade(c1, -.35), 40]];
        const tot = sett.reduce((s, [, n]) => s + n, 0), sc = w / tot;
        let o = 0; for (const [col, n] of sett) { x.fillStyle = col; x.fillRect(o * sc, 0, n * sc, h); o += n; }      // warp
        o = 0; x.globalAlpha = .55; for (const [col, n] of sett) { x.fillStyle = col; x.fillRect(0, o * sc, w, n * sc); o += n; } // weft
        x.globalAlpha = .1; x.strokeStyle = '#000'; x.lineWidth = 1; for (let i = -h; i < w; i += 4) { x.beginPath(); x.moveTo(i, h); x.lineTo(i + h, 0); x.stroke(); } // 2/2 twill
      } else if (kind === 'gingham') {
        const n = 8, s = w / n; x.globalAlpha = .5; x.fillStyle = c2; for (let i = 0; i < n; i += 2) { x.fillRect(i * s, 0, s, h); x.fillRect(0, i * s, w, s); }
      } else if (kind === 'pinstripe') { x.fillStyle = c3; for (let i = 0; i < w; i += 32) x.fillRect(i, 0, 2.5, h); }
      else if (kind === 'camo') { // woodland: 3 blob layers over the ground colour
        [[c2, .52], [shade(c1, -.45), .6], [c3, .66]].forEach(([col, th]) => { const f = this.clouds(w, h, [3, 6, 12, 24]), im = x.getImageData(0, 0, w, h), [r, g2, b] = hexToRgb(col); for (let i = 0; i < f.length; i++) if (f[i] > th) { im.data[i * 4] = r; im.data[i * 4 + 1] = g2; im.data[i * 4 + 2] = b; } x.putImageData(im, 0, 0); });
      }
      x.globalAlpha = 1;
    });
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
    const r = small ? 1 / scale : 3 / scale; t.repeat.set(r, r); return (this._c[k] = t);
  },
  // Jacquard elastic waistband: knit-in wordmark and DPP mark, edge stripes, vertical rib. One tile = one repeat;
  // n repeats fit the waist exactly and a wordmark is centred on centre front. Top 14% of the tile is the plain edge.
  elastic(base, ink, text, n, per) {
    const k = ['ela', base, ink, text, n, per.toFixed(3)].join(':'); if (this._c[k]) return this._c[k];
    const Wd = 2048, Ht = 256, y0 = 36, cy = y0 + (Ht - y0) / 2, fit = x => { let px = 74; x.letterSpacing = '9px'; do { x.font = `400 ${px}px "Archivo Black"`; px -= 4; } while (text && x.measureText(text).width > Wd - 420 && px > 24); };
    const draw = (x, c1, c2, bump) => {
      x.fillStyle = c1; x.fillRect(0, 0, Wd, Ht);
      if (bump) for (let i = 0; i < Wd; i += 6) { x.fillStyle = 'rgba(0,0,0,.2)'; x.fillRect(i, 0, 2, Ht); } // rib
      x.fillStyle = c2; [y0 + 16, y0 + 28, Ht - 34, Ht - 22].forEach((y, i) => x.fillRect(0, y, Wd, i === 1 || i === 2 ? 3 : 6));
      x.textAlign = 'center'; x.textBaseline = 'middle'; fit(x); if (text) x.fillText(text, Wd / 2, cy + 3);
      [0, Wd].forEach(cx => Mark.draw(x, cx, cy, 170, 96, c2));
    };
    const mk = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(n / per, 1); t.offset.set(.5, 0); t.anisotropy = 16; return t; };
    return (this._c[k] = { map: mk(this.canvas(Wd, Ht, x => draw(x, base, ink, false)), true), bump: mk(this.canvas(Wd, Ht, x => draw(x, '#6a6a6a', '#a8a8a8', true)), false) });
  },
  // one lockstitch per tile, used as an alpha map on thin stitch-line strips
  // Leather-goods thread (bags): one saddle stitch per tile, slanted, rounded in section, diving into its holes at both
  // ends, with a twist highlight. `alpha` cuts the stitch out; `shade` is its colour and bump (centre high, ends low).
  thread() { if (this._c.thread) return this._c.thread;
    const W = 128, H = 48, cap = (x, a, b, r, fill) => { x.beginPath(); x.lineCap = 'round'; x.lineWidth = r; x.strokeStyle = fill; x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); };
    const A = [26, 34], B = [100, 14];
    const alpha = this.canvas(W, H, x => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); cap(x, A, B, 17, '#fff'); });
    const shade = this.canvas(W, H, x => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
      for (let k = 6; k >= 1; k--) cap(x, A, B, 17 * k / 6, `rgb(${Math.round(70 + 185 * (1 - k / 6) ** .6)},${Math.round(70 + 185 * (1 - k / 6) ** .6)},${Math.round(70 + 185 * (1 - k / 6) ** .6)})`); // rounded: bright along the crown, dark at the flanks
      const g = x.createLinearGradient(A[0], 0, B[0], 0); g.addColorStop(0, 'rgba(0,0,0,.75)'); g.addColorStop(.2, 'rgba(0,0,0,0)'); g.addColorStop(.8, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.75)'); x.fillStyle = g; x.fillRect(0, 0, W, H); // ends dive into the holes
      x.strokeStyle = 'rgba(0,0,0,.28)'; x.lineWidth = 2; for (let t = .18; t < .9; t += .16) { const cx = lerp(A[0], B[0], t), cy = lerp(A[1], B[1], t); x.beginPath(); x.moveTo(cx - 4, cy - 7); x.lineTo(cx + 3, cy + 7); x.stroke(); } }); // ply twist
    const mk = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
    return (this._c.thread = { alpha: mk(alpha), shade: mk(shade, true), bump: mk(shade) }); },
  stitch() { if (this._c.stitch) return this._c.stitch; const t = new THREE.CanvasTexture(this.canvas(64, 16, x => { x.fillStyle = '#000'; x.fillRect(0, 0, 64, 16); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(7, 2, 50, 12, 6); x.fill(); })); t.wrapS = THREE.RepeatWrapping; return (this._c.stitch = t); },
  // zipper teeth: two interlocking rows per tile, used as an alpha map
  zipTeeth() { if (this._c.zip) return this._c.zip; const t = new THREE.CanvasTexture(this.canvas(64, 64, x => { x.fillStyle = '#000'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(4, 4, 24, 34, 6); x.fill(); x.beginPath(); x.roundRect(36, 26, 24, 34, 6); x.fill(); })); t.wrapS = THREE.RepeatWrapping; return (this._c.zip = t); },
  // four-hole button face (map + bump)
  button(col) { return this.canvas(128, 128, x => { x.fillStyle = col; x.fillRect(0, 0, 128, 128); const g = x.createRadialGradient(64, 64, 20, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.16)'); g.addColorStop(.62, 'rgba(0,0,0,.05)'); g.addColorStop(.7, 'rgba(255,255,255,.2)'); g.addColorStop(1, 'rgba(0,0,0,.25)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); x.fillStyle = 'rgba(0,0,0,.8)'; [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { x.beginPath(); x.arc(64 + a * 11, 64 + b * 11, 5, 0, 7); x.fill(); }); x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 3; x.beginPath(); x.moveTo(53, 53); x.lineTo(75, 75); x.moveTo(75, 53); x.lineTo(53, 75); x.stroke(); }); },
  // cloud field 0..1 — layered upscaled random grids (cheap fbm)
  clouds(w, h, octaves = [6, 12, 24, 48, 96]) {
    const c = this.canvas(w, h, (x) => {
      x.fillStyle = '#808080'; x.fillRect(0, 0, w, h); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      octaves.forEach((n, i) => { const g = this.canvas(n * 2, n, (y, gw, gh) => { const im = y.createImageData(gw, gh); for (let p = 0; p < im.data.length; p += 4) { const v = Math.random() * 255; im.data[p] = im.data[p + 1] = im.data[p + 2] = v; im.data[p + 3] = 255; } y.putImageData(im, 0, 0); }); x.globalAlpha = .62 / (i + 1); x.drawImage(g, 0, 0, w, h); });
    });
    const d = c.getContext('2d').getImageData(0, 0, w, h).data, f = new Float32Array(w * h);
    let lo = 1, hi = 0; for (let i = 0; i < f.length; i++) { f[i] = d[i * 4] / 255; lo = Math.min(lo, f[i]); hi = Math.max(hi, f[i]); }
    for (let i = 0; i < f.length; i++) f[i] = (f[i] - lo) / (hi - lo || 1);
    return f;
  },
  // Color map (wash/finish baked into the body color) + alpha map (distress holes, frayed hem)
  surface(hex, finish = 'none', distress = 'none', withAlpha = true) {
    const ck = ['surf', hex, finish, distress, withAlpha].join(':'); if (this._c[ck]) return this._c[ck];
    const W = 1024, H = 512, [r, g, b] = hexToRgb(hex), L = lum(hex);
    const bleach = finish === 'bleach' && L < .35 ? [196, 126, 86] : finish === 'acid' || finish === 'stone' ? [206, 208, 212] : [238, 236, 230];
    const sm = (a, z, x) => { const t = clamp((x - a) / (z - a), 0, 1); return t * t * (3 - 2 * t); };
    const map = this.canvas(W, H, (x) => {
      const im = x.createImageData(W, H), p = im.data;
      const f = finish === 'none' ? null : this.clouds(W, H, finish === 'acid' ? [5, 10, 22, 44, 90] : [4, 8, 16, 40]);
      for (let i = 0; i < W * H; i++) {
        let k = 0, n = (Math.random() - .5) * 8;
        if (finish === 'acid') { const v = f[i]; k = sm(.5, .7, v) * .62 + (Math.abs(v - .56) < .014 ? .22 : 0); }
        else if (finish === 'mineral') k = sm(.3, .85, f[i]) * .38;
        else if (finish === 'stone') k = sm(.35, .9, f[i]) * .22 + (Math.random() < .08 ? .12 : 0);
        else if (finish === 'vintage') k = .14 + (f[i] - .5) * .14;
        const o = i * 4;
        p[o] = lerp(r, bleach[0], k) + n; p[o + 1] = lerp(g, bleach[1], k) + n; p[o + 2] = lerp(b, bleach[2], k) + n; p[o + 3] = 255;
        if (finish === 'vintage') { const m = (p[o] + p[o + 1] + p[o + 2]) / 3; p[o] = lerp(p[o], m, .18); p[o + 1] = lerp(p[o + 1], m, .18); p[o + 2] = lerp(p[o + 2], m, .18); }
      }
      x.putImageData(im, 0, 0);
      if (finish === 'bleach') {
        const [br, bg, bb] = bleach;
        for (let s = 0; s < 70; s++) {
          const cx = Math.random() * W, cy = Math.random() * H, rad = 2 + Math.random() ** 3 * 26;
          const gr = x.createRadialGradient(cx, cy, 0, cx, cy, rad); gr.addColorStop(0, `rgba(${br},${bg},${bb},.95)`); gr.addColorStop(.6, `rgba(${br},${bg},${bb},.55)`); gr.addColorStop(1, `rgba(${br},${bg},${bb},0)`);
          x.fillStyle = gr; x.beginPath(); x.ellipse(cx, cy, rad, rad * (.6 + Math.random() * .6), Math.random() * 3, 0, 7); x.fill();
          for (let d = 0; d < 6; d++) { x.beginPath(); x.arc(cx + (Math.random() - .5) * rad * 5, cy + (Math.random() - .5) * rad * 5, Math.random() * 2.5 + .5, 0, 7); x.fill(); }
        }
      }
    });
    let alpha = null;
    if (distress !== 'none') {
      const mx = map.getContext('2d'), heavy = distress === 'heavy', rim = L < .4 ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.18)';
      // scuffs
      for (let s = 0; s < (heavy ? 40 : 22); s++) { mx.fillStyle = rim; mx.globalAlpha = .35; mx.beginPath(); mx.ellipse(Math.random() * W, Math.random() * H, 6 + Math.random() * 30, 2 + Math.random() * 6, Math.random() * 3, 0, 7); mx.fill(); }
      mx.globalAlpha = 1;
      alpha = this.canvas(W, H, (x) => {
        x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.fillStyle = '#000';
        // frayed hem — canvas bottom = garment hem (flipY)
        x.beginPath(); x.moveTo(0, H); for (let i = 0; i <= W; i += 3) x.lineTo(i, H - (heavy ? 4 : 2) - Math.random() * (heavy ? 10 : 4)); x.lineTo(W, H); x.fill();
        const holes = heavy ? 14 : 0;
        for (let hI = 0; hI < holes; hI++) {
          const cx = Math.random() * W, cy = H * (.12 + Math.random() * .7), rw = 6 + Math.random() * 22, rh = 3 + Math.random() * 9;
          x.fillStyle = '#000'; x.beginPath(); for (let a = 0; a < 6.28; a += .5) { const rr = 1 - Math.random() * .35; x.lineTo(cx + Math.cos(a) * rw * rr, cy + Math.sin(a) * rh * rr); } x.fill();
          // weft threads left across the hole
          x.strokeStyle = '#fff'; x.lineWidth = 1; for (let tY = cy - rh; tY < cy + rh; tY += 2.5) if (Math.random() < .55) { x.beginPath(); x.moveTo(cx - rw, tY); x.lineTo(cx + rw, tY + (Math.random() - .5)); x.stroke(); }
          mx.globalAlpha = .5; mx.strokeStyle = rim; mx.lineWidth = 1.5; mx.beginPath(); mx.ellipse(cx, cy, rw + 2, rh + 2, 0, 0, 7); mx.stroke(); mx.globalAlpha = 1;
        }
      });
    }
    const tm = new THREE.CanvasTexture(map); tm.colorSpace = THREE.SRGBColorSpace; tm.anisotropy = 16;
    let ta = null; if (alpha && withAlpha) ta = new THREE.CanvasTexture(alpha);
    return (this._c[ck] = { map: tm, alpha: ta, canvas: map });
  },
};
// satin-stitch look for embroidery / chenille / patches, drawn over composited art
function stitchify(src, tech, garmentHex) {
  const S = src.width, c = TEX.canvas(S, S, () => { }), x = c.getContext('2d');
  if (/patch/i.test(tech)) { // backing patch around the art bounds with merrow edge
    const bb = alphaBounds(src);
    if (bb) { const pad = S * .03, rr = S * .04; x.fillStyle = /Chenille/.test(tech) ? '#EEF1F9' : '#14172B'; x.strokeStyle = /Chenille/.test(tech) ? '#14172B' : '#B98A4A'; x.lineWidth = S * .012; x.beginPath(); x.roundRect(bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2, rr); x.fill(); x.stroke(); }
  }
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'source-atop';
  if (/Tonal/.test(tech)) { x.fillStyle = shade(garmentHex, lum(garmentHex) > .5 ? -.12 : .14); x.fillRect(0, 0, S, S); }
  const step = Math.max(3, S / 170);
  if (/Chenille/.test(tech)) { for (let i = 0; i < S * S / 60; i++) { x.fillStyle = Math.random() < .5 ? 'rgba(0,0,0,.18)' : 'rgba(255,255,255,.16)'; x.beginPath(); x.arc(Math.random() * S, Math.random() * S, step * .45, 0, 7); x.fill(); } }
  else for (let i = -S; i < S * 2; i += step) { x.strokeStyle = 'rgba(0,0,0,.26)'; x.lineWidth = step * .38; x.beginPath(); x.moveTo(i, 0); x.lineTo(i - S * .55, S); x.stroke(); x.strokeStyle = 'rgba(255,255,255,.2)'; x.lineWidth = step * .22; x.beginPath(); x.moveTo(i + step * .45, 0); x.lineTo(i + step * .45 - S * .55, S); x.stroke(); }
  x.globalCompositeOperation = 'source-over';
  return c;
}
function alphaBounds(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y += 2) for (let i = 0; i < c.width; i += 2) if (d[(y * c.width + i) * 4 + 3] > 20) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function artCoverage(d, side) { // fraction of print zone covered by ink — drives the stitch estimate
  const c = Art.composite(d, side, 256), p = c.getContext('2d').getImageData(0, 0, 256, 256).data; let n = 0;
  for (let i = 3; i < p.length; i += 4) if (p[i] > 60) n++; return n / (256 * 256);
}

/* =========================================================================
   9b. Watch system — cases, materials, dials, bezels, hands, straps, presets
   ========================================================================= */
const CASE_MATS = {
  wood: { label: 'Wood', kind: 'wood', c: '#6a4329' },
  steel: { label: '316L steel · brushed', kind: 'metal', c: '#c4c3bf', r: .4 },
  polished: { label: '316L steel · polished', kind: 'metal', c: '#dad9d5', r: .1 },
  titanium: { label: 'Grade 5 titanium', kind: 'metal', c: '#8f9094', r: .42 },
  dlc: { label: 'Black DLC steel', kind: 'metal', c: '#252527', r: .36 },
  gold: { label: 'Yellow gold PVD', kind: 'metal', c: '#d8b26a', r: .2 },
  rose: { label: 'Rose gold PVD', kind: 'metal', c: '#d29a80', r: .2 },
  bronze: { label: 'CuSn8 bronze', kind: 'metal', c: '#a8743f', r: .46 },
  ceramicB: { label: 'Black ceramic', kind: 'ceramic', c: '#121214', r: .16 },
  ceramicW: { label: 'White ceramic', kind: 'ceramic', c: '#ecebe8', r: .18 },
  carbon: { label: 'Forged carbon', kind: 'carbon', c: '#1c1c1d' },
};
const CASE_SHAPES = { round: 'Round', cushion: 'Cushion', octagon: 'Octagon', tonneau: 'Tonneau', rect: 'Rectangle' };
const WATCH_GEOM = {
  round: { halfX: 1.05, halfZ: 1.02, dialR: .76, fit: 1 },
  cushion: { halfX: 1.1, halfZ: 1.06, dialR: .76, fit: 1 },
  octagon: { halfX: 1.1, halfZ: 1.1, dialR: .74, fit: 1 },
  tonneau: { halfX: .95, halfZ: 1.28, dialR: 1, dialRect: true, dialScale: .8, fit: .68 },
  rect: { halfX: .93, halfZ: 1.2, dialR: .95, dialRect: true, dialScale: .82, fit: .72 },
};
const BEZEL_STYLES = { smooth: 'Smooth', fluted: 'Fluted', diver: 'Diver 60-min insert', gmt: 'GMT 24-hr two-tone', tachy: 'Tachymeter', gem: 'Gem-set (iced)', none: 'Bezel-less' };
const DIAL_STYLES = {
  classic: { label: 'Classic matte', rough: .55, metal: .1 }, sunburst: { label: 'Sunburst', rough: .3, metal: .2 },
  guilloche: { label: 'Guilloché · tapisserie', rough: .38, metal: .15 }, linen: { label: 'Linen', rough: .62, metal: .05 },
  enamel: { label: 'Enamel look', rough: .1, metal: 0 }, fume: { label: 'Fumé gradient', rough: .3, metal: .2 },
  tropical: { label: 'Tropical (aged)', rough: .6, metal: .05 }, sector: { label: 'Sector', rough: .5, metal: .1 },
  panda: { label: 'Panda chrono', rough: .5, metal: .1 }, rpanda: { label: 'Reverse panda chrono', rough: .5, metal: .1 },
  skeleton: { label: 'Skeleton', rough: .38, metal: .3 }, openheart: { label: 'Open-heart', rough: .35, metal: .2 },
};
const NUMERALS = { index: 'Baton indices', arabic: 'Arabic', roman: 'Roman', california: 'California', none: 'None · minimal' };
const HANDS = { baton: 'Baton', dauphine: 'Dauphine', sword: 'Sword', mercedes: 'Mercedes', pencil: 'Pencil' };
const STRAPS = { woodlinks: 'Wood links · 3-piece', oyster: 'Oyster-style 3-link', jubilee: 'Jubilee-style 5-link', integrated: 'Integrated H-link', mesh: 'Milanese mesh', leather: 'Leather', rubber: 'FKM rubber', nato: 'NATO nylon' };
const WATCH_DEFAULT = { dia: 42, shape: 'round', caseMat: 'wood', caseWood: 'walnut', bezel: 'steel', bezelStyle: 'smooth', bezelColor: '#14172B', bezelColor2: '#B98A4A', dialStyle: 'classic', dial: '#EEF1F9', index: '#14172B', accent: '#B98A4A', numerals: 'index', markers: 'applied', hands: 'baton', date: 'none', strap: 'woodlinks', strapWood: 'walnut', strapAccent: 'maple', strapColor: '#2b1d14', strapColor2: '#B98A4A', crownGuards: '', movement: MOVEMENTS[0], crystal: 'Sapphire', editionNo: 1, engraving: "TERANGA · DON'T POSTPONE PASSION", wr: '3 ATM', wrist: 'deep' };
const watchSpec = d => ({ ...WATCH_DEFAULT, ...d.watch });
const WATCH_PRESETS = [
  ['The Teranga · wood', { shape: 'round', caseMat: 'wood', caseWood: 'walnut', bezel: 'steel', bezelStyle: 'smooth', dialStyle: 'classic', dial: '#EEF1F9', index: '#14172B', accent: '#B98A4A', numerals: 'index', hands: 'baton', date: 'none', strap: 'woodlinks', strapWood: 'walnut', strapAccent: 'maple', crownGuards: '', movement: 'Miyota 2035 · quartz', wr: '3 ATM' }],
  ['Skeleton automatic', { shape: 'round', caseMat: 'steel', bezelStyle: 'smooth', dialStyle: 'skeleton', dial: '#14172B', index: '#EEF1F9', accent: '#B98A4A', numerals: 'roman', hands: 'sword', date: 'none', strap: 'leather', strapColor: '#151515', strapColor2: '#B98A4A', crownGuards: '', movement: 'Seiko NH38 · skeleton automatic', wr: '5 ATM' }],
  ['Open-heart dress', { shape: 'round', caseMat: 'rose', bezelStyle: 'smooth', dialStyle: 'openheart', dial: '#EFE6D6', index: '#3a2a20', accent: '#9c3a2a', numerals: 'roman', hands: 'dauphine', date: 'none', strap: 'leather', strapColor: '#4a2a1a', strapColor2: '#d9c3a0', crownGuards: '', movement: 'Miyota 82S7 · open-heart automatic', wr: '3 ATM' }],
  ['Dive · black', { shape: 'round', caseMat: 'steel', bezelStyle: 'diver', bezelColor: '#111214', dialStyle: 'sunburst', dial: '#111214', index: '#EEF1F9', accent: '#d2452b', numerals: 'index', hands: 'mercedes', date: '3', strap: 'oyster', crownGuards: '1', movement: 'Seiko NH35A · automatic', wr: '20 ATM' }],
  ['GMT · two-tone', { shape: 'round', caseMat: 'steel', bezelStyle: 'gmt', bezelColor: '#9b1b2a', bezelColor2: '#1d3a7a', dialStyle: 'classic', dial: '#0f1012', index: '#EEF1F9', accent: '#d2452b', numerals: 'index', hands: 'mercedes', date: '3', strap: 'jubilee', crownGuards: '1', movement: 'Seiko NH34 · GMT automatic', wr: '10 ATM' }],
  ['Octagonal sport', { shape: 'octagon', caseMat: 'steel', bezelStyle: 'smooth', dialStyle: 'guilloche', dial: '#1f3556', index: '#EEF1F9', accent: '#EEF1F9', numerals: 'index', hands: 'baton', date: '3', strap: 'integrated', crownGuards: '', movement: 'Sellita SW200 · automatic', wr: '5 ATM' }],
  ['Panda chronograph', { shape: 'round', caseMat: 'steel', bezelStyle: 'tachy', bezelColor: '#111214', dialStyle: 'panda', dial: '#EEF1F9', index: '#111214', accent: '#d2452b', numerals: 'index', hands: 'baton', date: 'none', strap: 'leather', strapColor: '#1a1a1a', strapColor2: '#EEF1F9', crownGuards: '', movement: 'Seiko VK63 · meca-quartz chrono', wr: '10 ATM' }],
  ['Sector field', { shape: 'round', caseMat: 'titanium', bezelStyle: 'smooth', dialStyle: 'sector', dial: '#d9d3c3', index: '#14172B', accent: '#2b4ba8', numerals: 'arabic', hands: 'sword', date: 'none', strap: 'nato', strapColor: '#3b4a3a', strapColor2: '#14172B', crownGuards: '', movement: 'Miyota 2035 · quartz', wr: '10 ATM' }],
  ['Rectangular dress', { shape: 'rect', caseMat: 'gold', bezelStyle: 'smooth', dialStyle: 'classic', dial: '#f3efe6', index: '#14172B', accent: '#14172B', numerals: 'roman', hands: 'sword', date: 'none', strap: 'leather', strapColor: '#141414', strapColor2: '#141414', crownGuards: '', movement: 'Miyota 2035 · quartz', wr: '3 ATM' }],
  ['Iced · gold', { shape: 'round', caseMat: 'gold', bezelStyle: 'gem', dialStyle: 'sunburst', dial: '#d8b26a', index: '#14172B', accent: '#14172B', numerals: 'index', hands: 'dauphine', date: '3', strap: 'jubilee', crownGuards: '', movement: 'Seiko NH35A · automatic', wr: '5 ATM' }],
  ['Fumé minimal', { shape: 'round', caseMat: 'dlc', bezelStyle: 'smooth', dialStyle: 'fume', dial: '#2b4ba8', index: '#EEF1F9', accent: '#B98A4A', numerals: 'none', hands: 'pencil', date: 'none', strap: 'mesh', crownGuards: '', movement: 'Miyota 8215 · automatic', wr: '5 ATM' }],
  ['Tropical cushion', { shape: 'cushion', caseMat: 'bronze', bezelStyle: 'smooth', dialStyle: 'tropical', dial: '#4a3322', index: '#efe3c8', accent: '#efe3c8', numerals: 'arabic', hands: 'sword', date: 'none', strap: 'rubber', strapColor: '#2a2018', crownGuards: '1', movement: 'Seiko NH35A · automatic', wr: '20 ATM' }],
  ['Forged carbon skeleton', { shape: 'round', caseMat: 'carbon', bezelStyle: 'smooth', dialStyle: 'skeleton', dial: '#0f0f10', index: '#B98A4A', accent: '#B98A4A', numerals: 'index', hands: 'sword', date: 'none', strap: 'rubber', strapColor: '#0f0f10', crownGuards: '', movement: 'Seiko NH38 · skeleton automatic', wr: '10 ATM' }],
  ['Shock · resin digital', { head: 'shock', display: 'digital', lcd: 'pos', strapColor: '#141516', dial: '#141516', index: '#d9dde2', accent: '#d2452b', caseMat: 'steel', hands: 'baton', movement: 'Digital quartz module · 10-yr battery', wr: '20 ATM' }],
  ['Shock · ana-digi', { head: 'shock', display: 'anadigi', lcd: 'neg', strapColor: '#3a4537', dial: '#252c23', index: '#ebe5d0', accent: '#e07b2a', caseMat: 'dlc', hands: 'baton', movement: 'Ana-digi quartz module', wr: '20 ATM' }],
  ['Tonneau ceramic', { shape: 'tonneau', caseMat: 'ceramicB', bezelStyle: 'smooth', dialStyle: 'skeleton', dial: '#111111', index: '#EEF1F9', accent: '#d2452b', numerals: 'arabic', hands: 'baton', date: 'none', strap: 'rubber', strapColor: '#111111', crownGuards: '', movement: 'Seiko NH38 · skeleton automatic', wr: '5 ATM' }],
];
function shapePts(shape, s = 1, n = 160) {
  if (shape === 'octagon') return Array.from({ length: 8 }, (_, i) => { const a = Math.PI / 8 + i * Math.PI / 4; return new THREE.Vector2(Math.cos(a) * 1.12 * s, Math.sin(a) * 1.12 * s); });
  const [ax, ay, p] = { cushion: [1.04, 1.04, 4.2], tonneau: [.86, 1.22, 3.2], rect: [.86, 1.14, 9] }[shape] || [1, 1, 2], out = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
    let x = Math.sign(c) * Math.abs(c) ** (2 / p) * ax; const y = Math.sign(sn) * Math.abs(sn) ** (2 / p) * ay;
    if (shape === 'tonneau') x *= 1 - .14 * (y / ay) ** 2;
    const v = new THREE.Vector2(x * s, y * s);
    if (!out.length || out[out.length - 1].distanceTo(v) > .006 * s) out.push(v); // drop near-duplicates (bevel NaNs at tight corners)
  }
  if (out.length > 2 && out[0].distanceTo(out[out.length - 1]) < .006 * s) out.pop();
  return out;
}
// Curved watch lug: side profile swept outward and down from the case, extruded to lug width
// Fluted (coin-edge) bezel: radial ridges as a bump map along the lathe's U direction
function flutedMat(base) { const t = new THREE.CanvasTexture(TEX.canvas(64, 8, (x) => { for (let i = 0; i < 64; i++) { const v = 128 + 127 * Math.sin(i / 64 * Math.PI * 2); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(i, 0, 1, 8); } })); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(90, 1); t.userData.own = true; const m = base.clone(); m.bumpMap = t; m.bumpScale = 4; return m; }
// Product-photography environment: dark room + softbox panels → long crisp highlights on polished metal and sapphire
function softboxScene() {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.BoxGeometry(30, 30, 30), new THREE.MeshBasicMaterial({ color: '#3a3a40', side: THREE.BackSide })));
  const panel = (w, h, pos, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i * .97), side: THREE.DoubleSide })); m.position.set(...pos); m.lookAt(0, 0, 0); s.add(m); };
  panel(16, 7, [0, 10, 1], 3); panel(2.2, 12, [-7, 2, 3], 4); panel(2.2, 12, [7, 3, -2], 2.6); panel(10, 4, [0, 1.5, 10], 1.4); panel(10, 5, [0, 3, -10], 1.1); panel(8, 4, [0, -8, 0], .5);
  return s;
}
let _lug = null;
function lugGeo() {
  if (_lug) return _lug;
  const s = new THREE.Shape(); s.moveTo(0, .13); s.bezierCurveTo(.2, .13, .38, .06, .5, -.1); s.bezierCurveTo(.53, -.15, .51, -.21, .45, -.21); s.bezierCurveTo(.34, -.17, .18, -.16, 0, -.22); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .15, bevelEnabled: true, bevelThickness: .025, bevelSize: .022, bevelSegments: 6, curveSegments: 40 });
  g.rotateY(-Math.PI / 2); g.translate(.075, 0, 0); g.computeVertexNormals(); return (_lug = g);
}
const circlePts = (r, n) => Array.from({ length: n }, (_, i) => new THREE.Vector2(Math.cos(-i / n * Math.PI * 2) * r, Math.sin(-i / n * Math.PI * 2) * r));
const caseHex = W => W.caseMat === 'wood' ? (WOODS[W.caseWood] || WOODS.walnut).a : (CASE_MATS[W.caseMat] || CASE_MATS.steel).c;
function watchMat(key, species, bz) {
  if (key === '_bz') return new THREE.MeshPhysicalMaterial({ color: bz.c, metalness: 1, roughness: bz.r });
  const m = CASE_MATS[key] || CASE_MATS.steel;
  if (key === 'wood' || m.kind === 'wood') { const t = TEX.wood(species || 'walnut'); return new THREE.MeshPhysicalMaterial({ map: t, bumpMap: t, bumpScale: .35, roughness: .6, clearcoat: .28, clearcoatRoughness: .5 }); } // oiled, open-grain finish
  if (m.kind === 'ceramic') return new THREE.MeshPhysicalMaterial({ color: m.c, metalness: 0, roughness: m.r, clearcoat: 1, clearcoatRoughness: .06 });
  if (m.kind === 'carbon') return new THREE.MeshPhysicalMaterial({ map: TEX.carbon(), roughness: .4, metalness: .15, clearcoat: 1, clearcoatRoughness: .08 });
  return new THREE.MeshPhysicalMaterial({ color: m.c, metalness: 1, roughness: m.r, clearcoat: m.r < .2 ? .3 : 0, ...(m.r >= .3 ? { bumpMap: TEX.brushed(), bumpScale: .12, anisotropy: .5 } : {}) }); // brushed grades carry real brush lines
}
// Skin scatters light under its surface: past the shadow edge it comes back out, red first (blood absorbs green and blue),
// so a lit arm has a warm soft terminator instead of the hard grey line of painted plastic. Per-channel wrapped diffuse,
// the standard real-time stand-in for subsurface scattering, patched into three's physical direct-light term.
function skinScatter(m) {
  const tail = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
  if (!THREE.ShaderChunk.lights_physical_pars_fragment.includes(tail)) return m; // a three update changed the chunk: plain Lambert still renders
  m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(tail,
    '{ float nl = dot( geometryNormal, directLight.direction ); vec3 wr = vec3( .6, .26, .17 ); vec3 sc = clamp( ( vec3( nl ) + wr ) / ( 1. + wr ), 0., 1. ); sc *= sc * ( 3. - 2. * sc ) * .35 + .65;\n' +
    '  reflectedLight.directDiffuse += directLight.color * sc * BRDF_Lambert( material.diffuseColor ); }')); };
  m.customProgramCacheKey = () => 'skinScatter1'; return m;
}
// Machined parts are brushed on the flats and polished on the chamfers. On box-built links the flats are where the
// object-space normal is close to an axis; on the rounded edges it isn't: there the roughness drops to a mirror polish
// and the brush lines fade, so every edge carries a thin bright line, as on a real bracelet. (Crowned tops tilt up to
// ~0.22 off axis: still a flat.)
function bevelPolish(m, rough = .07) {
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjN;').replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvObjN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n{ vec3 an = abs( normalize( vObjN ) ); float ax = max( max( an.x, an.y ), an.z ); roughnessFactor = mix( roughnessFactor, ' + rough.toFixed(3) + ', 1. - smoothstep( .86, .95, ax ) ); }');
  };
  m.customProgramCacheKey = () => 'bevelPolish' + rough; return m;
}
// polished twin of a brushed metal: same alloy, no brush lines
const polishOf = (m, r) => { const p = m.clone(); p.roughness = r; p.bumpMap = null; p.anisotropy = 0; return p; };
function strapMat(type, c1, c2) {
  // UV: x = around the strap (x .5 = top face, .25/.75 = edges), y = along the strap (y = t·H, buckle at .5)
  const k = ['strap2', type, c1, c2].join(':');
  // Leather is drawn twice with the same layout: once in colour, once as relief (bm). Along the strap 1 mm is about 11 px, across it about 6 px.
  const leather = bm => (x, w, h) => {
    x.fillStyle = bm ? '#808080' : c1; x.fillRect(0, 0, w, h);
    for (let i = 0; i < (bm ? 9000 : 500); i++) { // hide: soft tonal blotches in colour, tight grain cells in relief
      const px = Math.random() * w, py = Math.random() * h, r = bm ? 1.2 + Math.random() * 2.2 : 10 + Math.random() * 40, gr = x.createRadialGradient(px, py, 0, px, py, r), v = Math.random() < .55 ? '0,0,0' : '255,255,255';
      gr.addColorStop(0, `rgba(${v},${bm ? .22 : .07})`); gr.addColorStop(1, `rgba(${v},0)`); x.fillStyle = gr; x.fillRect(px - r, py - r, r * 2, r * 2); }
    x.fillStyle = bm ? '#6a6a6a' : shade(c1, -.45); [.25, .75].forEach(u => x.fillRect(u * w - 7, 0, 14, h)); // painted edges
    [.36, .64].forEach(u => { const X0 = u * w; // saddle stitch: pressed channel, needle holes, then each thread lying slightly slanted
      x.fillStyle = bm ? 'rgba(0,0,0,.35)' : 'rgba(0,0,0,.16)'; x.fillRect(X0 - 4, 0, 8, h);
      for (let y = 4; y < h; y += 34) { x.fillStyle = bm ? '#000' : 'rgba(0,0,0,.6)'; x.beginPath(); x.ellipse(X0, y, 2.2, 4, 0, 0, 7); x.fill(); x.strokeStyle = bm ? '#fff' : c2; x.lineWidth = 3.6; x.lineCap = 'round'; x.beginPath(); x.moveTo(X0 - 1.2, y + 6); x.lineTo(X0 + 1.2, y + 28); x.stroke(); } });
  }; // buckle holes are geometry (buildStrap): the strap's UVs stretch sideways at the centre line, so a drawn hole comes out as a slot
  const mkTex = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  if (type === 'leather') {
    TEX._c[k] ||= mkTex(TEX.canvas(256, 2048, leather(false)), true); TEX._c[k + 'b'] ||= mkTex(TEX.canvas(256, 2048, leather(true)), false);
    return new THREE.MeshPhysicalMaterial({ map: TEX._c[k], bumpMap: TEX._c[k + 'b'], bumpScale: 1.3, side: THREE.DoubleSide, roughness: .58, sheen: .3, sheenColor: new THREE.Color(c1).lerp(new THREE.Color('#fff'), .4), clearcoat: .16, clearcoatRoughness: .55 });
  }
  if (!TEX._c[k]) {
    const tile = type === 'nato';
    const cv = TEX.canvas(256, tile ? 512 : 2048, (x, w, h) => {
      x.fillStyle = c1; x.fillRect(0, 0, w, h);
      const im = x.getImageData(0, 0, w, h), p = im.data, amp = type === 'leather' ? 16 : 5;
      for (let i = 0; i < p.length; i += 4) { const v = (Math.random() - .5) * amp + (type === 'leather' && Math.random() < .02 ? -14 : 0); p[i] += v; p[i + 1] += v; p[i + 2] += v; }
      x.putImageData(im, 0, 0);
      if (type === 'leather' || type === 'rubber') {
        x.fillStyle = type === 'leather' ? shade(c1, -.45) : shade(c1, -.25); [.25, .75].forEach(u => x.fillRect(u * w - 7, 0, 14, h)); // painted / moulded edges
        if (type === 'leather') { x.strokeStyle = c2; x.lineWidth = 3.2; x.lineCap = 'round'; x.setLineDash([9, 7]); [.36, .64].forEach(u => { x.beginPath(); x.moveTo(u * w, 0); x.lineTo(u * w, h); x.stroke(); }); x.setLineDash([]); }
        if (type === 'rubber') { x.fillStyle = shade(c1, -.3); for (let y = 0; y < h; y += 26) x.fillRect(w * .34, y, w * .32, 5); }
      }
      if (type === 'nato') { x.fillStyle = c2; [[.46, .54], [.3, .34], [.66, .7]].forEach(([a, b]) => x.fillRect(a * w, 0, (b - a) * w, h)); for (let y = 0; y < h; y += 4) { x.fillStyle = 'rgba(0,0,0,.14)'; x.fillRect(0, y, w, 1.6); } for (let xx = 0; xx < w; xx += 3) { x.fillStyle = 'rgba(255,255,255,.05)'; x.fillRect(xx, 0, 1, h); } }
    });
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, tile ? 14 : 1); TEX._c[k] = t;
  }
  return new THREE.MeshPhysicalMaterial({ map: TEX._c[k], bumpMap: TEX._c[k], bumpScale: type === 'nato' ? .5 : .8, side: THREE.DoubleSide, roughness: type === 'rubber' ? .78 : type === 'nato' ? .92 : .5, sheen: type === 'nato' ? .7 : .25, sheenColor: new THREE.Color(c1).lerp(new THREE.Color('#fff'), .4), clearcoat: type === 'leather' ? .3 : type === 'rubber' ? .1 : 0, clearcoatRoughness: .5 });
}
function meshMat(metal) {
  if (!TEX._c.mesh) { const cv = TEX.canvas(128, 128, (x, w, h) => { x.fillStyle = '#808080'; x.fillRect(0, 0, w, h); x.strokeStyle = '#fff'; x.lineWidth = 2; for (let i = -h; i < w * 2; i += 8) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i - h, h); x.stroke(); } x.strokeStyle = '#000'; for (let i = -h; i < w * 2; i += 8) { x.beginPath(); x.moveTo(i + 4, 0); x.lineTo(i + 4 - h, h); x.stroke(); } }); const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 90); TEX._c.mesh = t; }
  const m = metal.clone(); m.bumpMap = TEX._c.mesh; m.bumpScale = 3; m.roughness = Math.max(.25, m.roughness); return m;
}
// Lume inlay for a hand: a strip set into the blade (and the circle of a mercedes hand). Dauphine hands carry none.
function handLume(style, L, w) {
  if (style === 'dauphine') return null;
  const shapes = [], s = new THREE.Shape(), hw = w * (style === 'pencil' ? .14 : .24), y0 = L * .3, y1 = L * (style === 'mercedes' ? .58 : style === 'sword' ? .72 : .86);
  s.moveTo(-hw, y0); s.lineTo(-hw, y1); s.lineTo(hw, y1); s.lineTo(hw, y0); shapes.push(s);
  if (style === 'mercedes') { const c = new THREE.Shape(); c.absarc(0, L * .74, w * .78, 0, Math.PI * 2, false); shapes.push(c); }
  const g = new THREE.ShapeGeometry(shapes, 20); g.rotateX(-Math.PI / 2); return g;
}
function handGeo(style, L, w, tail = .1) {
  const t = tail, shapes = [], s = new THREE.Shape();
  if (style === 'dauphine') { s.moveTo(0, -t); s.lineTo(w * .65, L * .2); s.lineTo(0, L); s.lineTo(-w * .65, L * .2); }
  else if (style === 'sword') { s.moveTo(-w * .4, -t); s.lineTo(-w * .55, L * .76); s.lineTo(0, L); s.lineTo(w * .55, L * .76); s.lineTo(w * .4, -t); }
  else if (style === 'pencil') { s.moveTo(-w * .3, -t); s.lineTo(-w * .3, L * .9); s.lineTo(0, L); s.lineTo(w * .3, L * .9); s.lineTo(w * .3, -t); }
  else if (style === 'mercedes') {
    s.moveTo(-w / 2, -t); s.lineTo(-w / 2, L * .62); s.lineTo(w / 2, L * .62); s.lineTo(w / 2, -t);
    const ring = new THREE.Shape(); ring.absarc(0, L * .74, w * 1.25, 0, Math.PI * 2, false); const hole = new THREE.Path(); hole.absarc(0, L * .74, w * .8, 0, Math.PI * 2, true); ring.holes.push(hole); shapes.push(ring);
    const tip = new THREE.Shape(); tip.moveTo(-w * .4, L * .86); tip.lineTo(0, L); tip.lineTo(w * .4, L * .86); shapes.push(tip);
  }
  else { s.moveTo(-w / 2, -t); s.lineTo(-w / 2, L); s.lineTo(w / 2, L); s.lineTo(w / 2, -t); }
  shapes.push(s);
  const b = Math.min(.004, w * .22); // chamfered edges: a cut hand catches a line of light along each side
  const g = new THREE.ExtrudeGeometry(shapes, { depth: .009, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 24 }); g.rotateX(-Math.PI / 2); g.translate(0, b, 0); return g;
}
// Dial artwork. `fit` shrinks the layout for rectangular/tonneau dials.
// Hour positions a subdial, date window or open-heart aperture covers
function dialBlocked(W) {
  const chrono = /panda/.test(W.dialStyle), heart = W.dialStyle === 'openheart';
  return new Set([...(W.date === '3' || chrono ? [3] : []), ...(W.date === '6' || chrono ? [6] : []), ...(chrono || heart ? [9] : [])]);
}
// Kind of marker at each hour (california mixes roman, arabic and batons)
function hourKind(W, pos) { const k = W.numerals; return k !== 'california' ? k : (pos >= 4 && pos <= 8) ? 'arabic' : (pos === 3 || pos === 9) ? 'index' : 'roman'; }
const ROMAN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
// Printed hour markers; textOnly draws just the numerals (batons and dots are 3D geometry when applied)
function dialHours(x, W, c, R, fit, textOnly) {
  const blocked = dialBlocked(W);
  for (let hNum = 0; hNum < 12; hNum++) {
    const pos = hNum || 12, a = hNum / 12 * Math.PI * 2; if (blocked.has(pos)) continue;
    const kind = hourKind(W, pos);
    if (kind === 'none') { if (pos % 3 === 0 && !textOnly) { x.beginPath(); x.arc(c + Math.sin(a) * R * .88, c - Math.cos(a) * R * .88, 9, 0, Math.PI * 2); x.fill(); } continue; }
    if (kind === 'index') { if (!textOnly) { x.lineWidth = pos === 12 ? 22 : 14; const r1 = R * (pos === 12 ? .72 : .75); x.beginPath(); x.moveTo(c + Math.sin(a) * r1, c - Math.cos(a) * r1); x.lineTo(c + Math.sin(a) * R * .93, c - Math.cos(a) * R * .93); x.stroke(); } continue; }
    x.save(); x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = kind === 'roman' ? `400 ${Math.round(84 * fit)}px "Instrument Serif"` : `400 ${Math.round(68 * fit)}px "Archivo Black"`; x.letterSpacing = '0px';
    x.fillText(kind === 'roman' ? ROMAN[hNum] : String(pos), c + Math.sin(a) * R * .72, c - Math.cos(a) * R * .72); x.restore();
  }
}
// layer 'relief': only the applied numerals + mark, white on transparent (alpha for the raised 3D layers)
function dialCanvas(d, W, fit = 1, layer = '') {
  return TEX.canvasHi(1024, (x, w) => {
    const c = w / 2, R = c * fit, st = W.dialStyle, dial = W.dial, skel = st === 'skeleton', heart = st === 'openheart';
    const chrono = st === 'panda' || st === 'rpanda', relief = layer === 'relief', applied = relief || (W.markers || 'applied') === 'applied', ink = relief ? '#ffffff' : W.index;
    x.clearRect(0, 0, w, w);
    if (relief) { x.fillStyle = ink; dialHours(x, W, c, R, fit, true); if (!skel) Mark.draw(x, c, c - R * .42, 150 * fit, 128 * fit, ink); return; }
    if (!skel) { x.fillStyle = dial; x.fillRect(0, 0, w, w);
      // lacquer grain: a printed dial is never a flat fill. Matte styles carry more, glossy ones almost none.
      const amp = st === 'enamel' ? 2 : st === 'sunburst' || st === 'fume' || st === 'guilloche' ? 5 : 11, N = x.canvas.width, im = x.getImageData(0, 0, N, N), p = im.data;
      for (let i = 0; i < p.length; i += 4) { const v = (Math.random() - .5) * amp; p[i] += v; p[i + 1] += v; p[i + 2] += v; } x.putImageData(im, 0, 0); }
    const over = (fn) => { x.save(); fn(); x.restore(); };
    if (st === 'classic' || st === 'enamel' || chrono) over(() => { const g = x.createRadialGradient(c, c * .7, 40, c, c, c); g.addColorStop(0, `rgba(255,255,255,${st === 'enamel' ? .14 : .07})`); g.addColorStop(1, 'rgba(0,0,0,.16)'); x.fillStyle = g; x.fillRect(0, 0, w, w); });
    if (st === 'sunburst' || st === 'fume') over(() => {
      if (st === 'fume') { const g = x.createRadialGradient(c, c, 30, c, c, c * 1.05); g.addColorStop(0, shade(dial, .28)); g.addColorStop(.55, dial); g.addColorStop(1, shade(dial, -.82)); x.fillStyle = g; x.fillRect(0, 0, w, w); }
      // sunray brushing: two soft light lobes opposite each other (not a pinwheel), over thousands of fine radial strokes
      const g2 = x.createConicGradient(-.9, c, c); [[0, 'rgba(255,255,255,.2)'], [.12, 'rgba(255,255,255,.04)'], [.25, 'rgba(0,0,0,.2)'], [.38, 'rgba(255,255,255,.03)'], [.5, 'rgba(255,255,255,.16)'], [.62, 'rgba(255,255,255,.03)'], [.75, 'rgba(0,0,0,.22)'], [.88, 'rgba(255,255,255,.04)'], [1, 'rgba(255,255,255,.2)']].forEach(([t, col]) => g2.addColorStop(t, col)); x.fillStyle = g2; x.fillRect(0, 0, w, w);
      x.lineWidth = .7; for (let i = 0; i < 2600; i++) { const a = Math.random() * Math.PI * 2; x.strokeStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${.02 + Math.random() * .06})`; x.beginPath(); x.moveTo(c + Math.cos(a) * 14, c + Math.sin(a) * 14); x.lineTo(c + Math.cos(a) * c * 1.5, c + Math.sin(a) * c * 1.5); x.stroke(); }
    });
    if (st === 'guilloche') over(() => { const s = 26; for (let yy = 0; yy < w; yy += s) for (let xx = 0; xx < w; xx += s) { x.fillStyle = 'rgba(255,255,255,.13)'; x.beginPath(); x.moveTo(xx, yy); x.lineTo(xx + s, yy); x.lineTo(xx + s / 2, yy + s / 2); x.fill(); x.fillStyle = 'rgba(0,0,0,.2)'; x.beginPath(); x.moveTo(xx, yy + s); x.lineTo(xx + s, yy + s); x.lineTo(xx + s / 2, yy + s / 2); x.fill(); } });
    if (st === 'linen') over(() => { for (let i = 0; i < w; i += 3) { x.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},.05)`; x.fillRect(i, 0, 1.5, w); x.fillRect(0, i, w, 1.5); } });
    if (st === 'tropical') over(() => { const f = TEX.clouds(128, 128), sm = TEX.canvas(128, 128, (y) => { const im = y.createImageData(128, 128); for (let i = 0; i < f.length; i++) { im.data[i * 4] = 140; im.data[i * 4 + 1] = 92; im.data[i * 4 + 2] = 48; im.data[i * 4 + 3] = f[i] * 120; } y.putImageData(im, 0, 0); }); x.imageSmoothingQuality = 'high'; x.drawImage(sm, 0, 0, w, w); });
    if (st === 'sector') over(() => { x.fillStyle = shade(dial, -.12); x.beginPath(); x.arc(c, c, R * .78, 0, Math.PI * 2); x.arc(c, c, R * .5, 0, Math.PI * 2, true); x.fill(); x.strokeStyle = ink; x.globalAlpha = .55; x.lineWidth = 2; [.5, .78].forEach(k => { x.beginPath(); x.arc(c, c, R * k, 0, Math.PI * 2); x.stroke(); }); x.beginPath(); x.moveTo(c - R * .78, c); x.lineTo(c + R * .78, c); x.moveTo(c, c - R * .78); x.lineTo(c, c + R * .78); x.stroke(); });
    if (skel) over(() => { x.fillStyle = dial; x.beginPath(); x.arc(c, c, c, 0, Math.PI * 2); x.arc(c, c, R * .76, 0, Math.PI * 2, true); x.fill(); });
    const hole = heart ? { x: c - R * .54, y: c, r: R * .26 } : null;
    if (hole) over(() => { x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(hole.x, hole.y, hole.r, 0, Math.PI * 2); x.fill(); x.globalCompositeOperation = 'source-over'; x.strokeStyle = ink; x.lineWidth = 8; x.beginPath(); x.arc(hole.x, hole.y, hole.r + 4, 0, Math.PI * 2); x.stroke(); });
    const sub = chrono ? [[R * .46, 0], [-R * .46, 0], [0, R * .46]] : [];
    sub.forEach(([dx, dy]) => over(() => { const sc = st === 'panda' ? ink : '#EEF1F9', sx = c + dx, sy = c + dy, r = R * .2; x.fillStyle = sc; x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
      x.lineWidth = 1; for (let q = 3; q < r; q += 3) { x.strokeStyle = `rgba(${lum(sc) > .5 ? '0,0,0' : '255,255,255'},${q % 2 ? .1 : .04})`; x.beginPath(); x.arc(sx, sy, q, 0, Math.PI * 2); x.stroke(); } // azurage: concentric rings cut into the register
      { const sg = x.createRadialGradient(sx, sy, r * .86, sx, sy, r * 1.04); sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(0,0,0,.4)'); x.fillStyle = sg; x.beginPath(); x.arc(sx, sy, r * 1.04, 0, Math.PI * 2); x.fill(); } // sunk below the dial
      x.strokeStyle = st === 'panda' ? dial : ink; x.lineWidth = 3; for (let i = 0; i < 30; i++) { const a = i / 30 * Math.PI * 2, r1 = i % 5 ? r * .82 : r * .7; x.beginPath(); x.moveTo(sx + Math.sin(a) * r1, sy - Math.cos(a) * r1); x.lineTo(sx + Math.sin(a) * r * .94, sy - Math.cos(a) * r * .94); x.stroke(); } x.lineWidth = 5; x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + r * .5, sy - r * .55); x.stroke(); }));
    x.strokeStyle = ink; x.fillStyle = ink;
    if (W.numerals !== 'none') for (let i = 0; i < 60; i++) { // minute track
      if (i % 5 === 0) continue; const a = i / 60 * Math.PI * 2; x.lineWidth = 2; x.beginPath(); x.moveTo(c + Math.sin(a) * R * .895, c - Math.cos(a) * R * .895); x.lineTo(c + Math.sin(a) * R * .945, c - Math.cos(a) * R * .945); x.stroke();
    }
    if (W.numerals !== 'none' && !skel) { x.save(); x.globalAlpha = .7; x.lineWidth = 1.5; x.beginPath(); x.arc(c, c, R * .955, 0, Math.PI * 2); x.stroke(); x.restore(); } // hairline closing the minute track
    if (!applied) dialHours(x, W, c, R, fit, false);
    if (W.date === '3' || W.date === '6') over(() => { const p = W.date === '3' ? [c + R * .68, c] : [c, c + R * .68]; x.fillStyle = '#f7f5f0'; x.strokeStyle = ink; x.lineWidth = 4; x.fillRect(p[0] - 42, p[1] - 30, 84, 60);
      { const dg = x.createLinearGradient(0, p[1] - 30, 0, p[1] + 30); dg.addColorStop(0, 'rgba(0,0,0,.42)'); dg.addColorStop(.3, 'rgba(0,0,0,0)'); dg.addColorStop(1, 'rgba(0,0,0,.06)'); x.fillStyle = dg; x.fillRect(p[0] - 42, p[1] - 30, 84, 60); } // the date wheel sits below the dial: the cut-out shades it
      x.strokeRect(p[0] - 42, p[1] - 30, 84, 60); x.fillStyle = '#111'; x.font = '600 40px "Inter"'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(new Date().getDate()), p[0], p[1] + 2); });
    if (!skel) {
      if (!applied) Mark.draw(x, c, c - R * .42, 150 * fit, 128 * fit, ink);
      x.textAlign = 'center'; x.textBaseline = 'middle';
      if (!chrono && !heart) { x.font = `600 ${Math.round(19 * fit)}px "Inter"`; x.letterSpacing = '5px'; x.fillText("DON'T POSTPONE PASSION", c, c - R * .235); } // signature under the mark
      x.font = `500 ${Math.round(24 * fit)}px "JetBrains Mono"`; x.letterSpacing = '6px';
      const mv = String(W.movement).toUpperCase(), label = mv.includes('GMT') ? 'GMT AUTOMATIC' : mv.includes('CHRONO') ? 'CHRONOGRAPH' : mv.includes('AUTO') ? 'AUTOMATIC' : 'QUARTZ';
      if (!chrono) x.fillText(label, c, c + R * .27);
      x.font = `600 ${Math.round(30 * fit)}px "JetBrains Mono"`; x.letterSpacing = '4px';
      x.fillText(`N° ${String(W.editionNo).padStart(3, '0')}/${d.edition || 150}`, c, chrono ? c + R * .2 : c + R * .4);
    } else { x.textAlign = 'center'; x.font = '600 22px "JetBrains Mono"'; x.letterSpacing = '3px'; x.fillStyle = ink; x.fillText(`N° ${String(W.editionNo).padStart(3, '0')}/${d.edition || 150}`, c, c + R * .84); }
  });
}
// Smooth normals for a reshaped mesh: recomputed, then averaged across vertices that share a position (UV seams, unindexed faces)
function weldNormals(geo) {
  geo.computeVertexNormals(); const p = geo.attributes.position, n = geo.attributes.normal; geo.computeBoundingBox();
  const q = 1 / (geo.boundingBox.getSize(new THREE.Vector3()).length() * 2e-4), acc = new Map(), key = i => Math.round(p.getX(i) * q) + ',' + Math.round(p.getY(i) * q) + ',' + Math.round(p.getZ(i) * q), ks = [];
  for (let i = 0; i < p.count; i++) { const k = ks[i] = key(i); let a = acc.get(k); if (!a) acc.set(k, a = [0, 0, 0]); a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i); }
  for (let i = 0; i < p.count; i++) { const a = acc.get(ks[i]), l = Math.hypot(a[0], a[1], a[2]) || 1; n.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); } n.needsUpdate = true;
}
// World units per UV unit on a mesh (area-weighted, as placed), so a knit can be tiled at its true stitch size.
function uvDensity(o) {
  const g = o.geometry, p = g.attributes.position, uv = g.attributes.uv, ix = g.index; if (!uv) return 0;
  const m = o.matrixWorld, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = ix ? ix.count : p.count, st = Math.max(1, Math.floor(n / 3 / 4000)) * 3, I = k => ix ? ix.getX(k) : k;
  let W = 0, U = 0;
  for (let t = 0; t + 2 < n; t += st) { const i0 = I(t), i1 = I(t + 1), i2 = I(t + 2);
    a.fromBufferAttribute(p, i0).applyMatrix4(m); b.fromBufferAttribute(p, i1).applyMatrix4(m).sub(a); c.fromBufferAttribute(p, i2).applyMatrix4(m).sub(a);
    const wa = b.cross(c).length() / 2, u1 = uv.getX(i1) - uv.getX(i0), v1 = uv.getY(i1) - uv.getY(i0), u2 = uv.getX(i2) - uv.getX(i0), v2 = uv.getY(i2) - uv.getY(i0), ua = Math.abs(u1 * v2 - u2 * v1) / 2;
    if (ua > 1e-12 && wa > 0 && wa / ua < 1e4) { W += wa; U += ua; } }
  return U ? Math.sqrt(W / U) : 0;
}
// Shader patches chain on one material (fabric FX, sock zones…): each adds a fn(shader) + a cache-key part
function addPatch(mat, key, fn) {
  const P = (mat.userData.patches ||= []); P.push([key, fn]);
  mat.onBeforeCompile = sh => P.forEach(([, f]) => f(sh)); mat.customProgramCacheKey = () => P.map(([k]) => k).join('|'); mat.needsUpdate = true;
}
// Geodesic distance from each vertex to the nearest open edge (hems, cuffs, neck and face openings), across all
// meshes of a model. Vertices are welded by position so UV seams don't count, and open edges that have another open
// edge right beside them (in any mesh) are construction seams between panels, not raw edges.
function edgeDistance(meshes, Dw) {
  const ws = o => new THREE.Vector3().setFromMatrixScale(o.matrixWorld).x;
  if (meshes.every(o => o.geometry.userData.edgeD === Dw / ws(o))) return;
  const v3 = new THREE.Vector3(), parts = meshes.map(o => {
    const geo = o.geometry, P = geo.attributes.position, n = P.count, key = new Map(), id = new Int32Array(n), up = [];
    geo.computeBoundingBox(); const q = 1 / (geo.boundingBox.getSize(new THREE.Vector3()).length() * 4e-4);
    for (let i = 0; i < n; i++) { const k = Math.round(P.getX(i) * q) + ',' + Math.round(P.getY(i) * q) + ',' + Math.round(P.getZ(i) * q); let v = key.get(k); if (v === undefined) { v = up.length / 3; key.set(k, v); up.push(P.getX(i), P.getY(i), P.getZ(i)); } id[i] = v; }
    const u = up.length / 3, idx = geo.index ? geo.index.array : null, T = idx ? idx.length : n, cnt = new Map();
    for (let t = 0; t < T; t += 3) for (let e = 0; e < 3; e++) { const a = id[idx ? idx[t + e] : t + e], b = id[idx ? idx[t + (e + 1) % 3] : t + (e + 1) % 3]; if (a === b) continue; const k = a < b ? a * u + b : b * u + a; cnt.set(k, (cnt.get(k) || 0) + 1); }
    const ea = [], eb = [], el = [], bnb = new Map(), ble = new Map(), s = ws(o);
    cnt.forEach((c, k) => { const a = Math.floor(k / u), b = k - a * u, l = Math.hypot(up[a * 3] - up[b * 3], up[a * 3 + 1] - up[b * 3 + 1], up[a * 3 + 2] - up[b * 3 + 2]); ea.push(a); eb.push(b); el.push(l);
      if (c === 1) [[a, b], [b, a]].forEach(([p, w]) => { if (!bnb.has(p)) bnb.set(p, []); bnb.get(p).push(w); ble.set(p, Math.max(ble.get(p) || 0, l * s)); }); });
    const wp = new Map(); bnb.forEach((_, v) => { v3.set(up[v * 3], up[v * 3 + 1], up[v * 3 + 2]).applyMatrix4(o.matrixWorld); wp.set(v, v3.toArray()); });
    return { geo, n, id, u, ea, eb, el, bnb, ble, wp, D: Dw / s };
  });
  let sum = 0, cntB = 0; parts.forEach(p => p.ble.forEach(l => { sum += l; cntB++; }));
  const cell = sum / (cntB || 1) * 2 || 1, grid = new Map(), ck = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  parts.forEach((p, pi) => p.wp.forEach((w, v) => { const k = ck(...w); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(pi, v); }));
  parts.forEach((p, pi) => {
    const dist = new Float32Array(p.u).fill(p.D);
    p.bnb.forEach((nb, v) => {
      const [x, y, z] = p.wp.get(v), lim = p.ble.get(v) * 3, ring = new Set([v, ...nb, ...nb.flatMap(o => p.bnb.get(o) || [])]); let seam = false;
      for (let i = -1; i <= 1 && !seam; i++) for (let j = -1; j <= 1 && !seam; j++) for (let m = -1; m <= 1 && !seam; m++) { const g = grid.get(ck(x + i * cell, y + j * cell, z + m * cell)) || [];
        for (let e = 0; e < g.length; e += 2) { const qi = g[e], w = g[e + 1]; if (qi === pi && ring.has(w)) continue; const b = parts[qi].wp.get(w); if (Math.hypot(b[0] - x, b[1] - y, b[2] - z) < lim) { seam = true; break; } } }
      if (!seam) dist[v] = 0;
    });
    for (let pass = 0, ch = true; ch && pass < 60; pass++) { ch = false; for (let i = 0; i < p.ea.length; i++) { const a = p.ea[i], b = p.eb[i], l = p.el[i]; if (dist[a] + l < dist[b]) { dist[b] = dist[a] + l; ch = true; } else if (dist[b] + l < dist[a]) { dist[a] = dist[b] + l; ch = true; } } }
    const out = new Float32Array(p.n); for (let i = 0; i < p.n; i++) out[i] = Math.min(1, dist[p.id[i]] / p.D);
    p.geo.setAttribute('aEdge', new THREE.BufferAttribute(out, 1)); p.geo.userData.edgeD = p.D;
  });
}
const GLSL_NOISE = `
vec3 m289(vec3 x){return x-floor(x*(1./289.))*289.;} vec4 m289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 prm(vec4 x){return m289(((x*34.)+1.)*x);} vec4 tis(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=m289(i);
vec4 p=prm(prm(prm(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
vec4 nm=tis(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=nm.x;p1*=nm.y;p2*=nm.z;p3*=nm.w;vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*snoise(p);p=p*2.03+17.1;a*=.5;}return s*.5+.5;}`;
// Real-garment surface: knit/weave relief projected in world space (true scale, no UV seams), procedural washes,
// and distressing (abrasion, rips with surviving weft threads, frayed raw edges) placed where real wear happens.
const FIN_CODE = { none: 0, acid: 1, mineral: 2, stone: 3, vintage: 4, bleach: 5 };
function fabricFX(mat, o) {
  const U = { uTile: { value: o.tile }, uFin: { value: FIN_CODE[o.finish] || 0 }, uDis: { value: o.distress === 'heavy' ? 2 : o.distress === 'light' ? 1 : 0 }, uSeed: { value: o.seed || 0 }, uCat: { value: o.cat }, uWoven: { value: o.woven ? 1 : 0 },
    uBleach: { value: new THREE.Color(o.bleach) }, uThread: { value: new THREE.Color('#ebe7dc') }, uBoxMin: { value: o.box.min.clone() }, uBoxMax: { value: o.box.max.clone() } };
  if (o.edge) mat.defines = { ...(mat.defines || {}), FAB_EDGE: '' };
  const cord = o.cord && !o.uv; if (cord) mat.defines = { ...(mat.defines || {}), FAB_CORD: '' }; // corduroy: channels read darker than the pile, so the wale shows at any distance (mipmaps average it, never alias)
  if (o.fade) { mat.defines = { ...(mat.defines || {}), FAB_FADE: '' }; Object.assign(U, { uFadeC: { value: new THREE.Color(o.fade.col) }, uFadeAt: { value: o.fade.at }, uFadeSc: { value: o.fade.sc } }); }
  addPatch(mat, 'fab' + (o.edge ? 'E' : '') + (o.uv ? 'U' : '') + (cord ? 'C' : '') + (o.fade ? 'F' : ''), sh => { // o.uv: the mesh has real UVs, so the knit relief follows them instead of being projected
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFP; varying vec3 vFN; varying float vEdge;\n#ifdef FAB_EDGE\nattribute float aEdge;\n#endif')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvFP = (modelMatrix * vec4(transformed, 1.0)).xyz; vFN = normalize(mat3(modelMatrix) * objectNormal);\n#ifdef FAB_EDGE\nvEdge = aEdge;\n#else\nvEdge = 1.0;\n#endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFP; varying vec3 vFN; varying float vEdge; uniform float uTile, uFin, uDis, uSeed, uCat, uWoven; uniform vec3 uBleach, uThread, uBoxMin, uBoxMax;\n#ifdef FAB_FADE\nuniform vec3 uFadeC; uniform float uFadeAt, uFadeSc; float gFade = 0.;\n#endif\n' + GLSL_NOISE)
      // the sheen layer is tinted from the body colour: over fade-colour stitches it would wash them out to grey
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#if defined(FAB_FADE) && defined(USE_SHEEN)\nmaterial.sheenColor *= mix(vec3(1.), uFadeC / max(max(uFadeC.r, uFadeC.g), max(uFadeC.b, .05)) * .35, gFade);\n#endif')
      // The relief fades out as its texels shrink below the pixel (3 → 8 texels a pixel): a stitch pattern finer than about
      // 2 px only aliases, and the bump turned that into blotches that read as stucco. Up close the stitches come back.
      .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment.replace(/vec2 dHdxy_fwd\(\) \{[\s\S]*?return vec2\( dBx, dBy \);\s*\}/, o.uv ? `
        float bumpLod(vec2 dx, vec2 dy) { return 1. - smoothstep(3., 8., max(length(dx), length(dy)) * float(textureSize(bumpMap, 0).x)); }
        vec2 dHdxy_fwd() { vec2 dx = dFdx(vBumpMapUv), dy = dFdy(vBumpMapUv); float H = texture2D(bumpMap, vBumpMapUv).x;
          return bumpLod(dx, dy) * bumpScale * vec2(texture2D(bumpMap, vBumpMapUv + dx).x - H, texture2D(bumpMap, vBumpMapUv + dy).x - H); } // END DHDXY` : `
        float triH(vec3 p) { vec3 w = pow(abs(normalize(vFN)), vec3(4.)); w /= w.x + w.y + w.z; p *= uTile;
          return texture2D(bumpMap, p.zy).x * w.x + texture2D(bumpMap, p.xz).x * w.y + texture2D(bumpMap, p.xy).x * w.z; }
        vec2 dHdxy_fwd() { vec3 dx = dFdx(vFP), dy = dFdy(vFP); float H = triH(vFP), lod = 1. - smoothstep(3., 8., max(length(dx), length(dy)) * uTile * float(textureSize(bumpMap, 0).x));
          return lod * bumpScale * vec2(triH(vFP + dx) - H, triH(vFP + dy) - H); } // END DHDXY`))
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 P = vFP + uSeed; float k = 0.;
        if (uFin == 1.) { float wp = fbm(P * 1.8) * 1.3; // acid: bleached clouds + fine crinkle veins where the cloth was knotted
          float m = fbm(P * 2.1 + wp); k = smoothstep(.49, .6, m) * .72 + exp(-pow((m - .47) / .018, 2.)) * .28 + pow(1. - abs(snoise(P * 7. + wp * 2.)), 12.) * .22 + smoothstep(.7, .95, fbm(P * 18.)) * .1; }
        else if (uFin == 2.) { k = smoothstep(.35, .85, fbm(P * .8)) * .42 + smoothstep(.62, .9, fbm(P * 3.5)) * .1; }
        else if (uFin == 3.) { k = .06 + fbm(P * 1.1) * .2 + smoothstep(.6, .86, fbm(P * 9.)) * .12; }
        else if (uFin == 4.) { k = .12 + (fbm(P * .7) - .5) * .18 + max(normalize(vFN).y, 0.) * .14; }
        else if (uFin == 5.) { float s = smoothstep(.6, .63, snoise(P * 2.4 + 3. + fbm(P * 7.) * .35)) + smoothstep(.8, .82, snoise(P * 9. + 11.)) + smoothstep(.9, .91, snoise(P * 24.)); k = min(s, 1.) * .9; }
        if (uFin > .5) k += (1. - vEdge) * .2;
        if (uFin > .5 && uFin < 5. && uCat == 1.) { // bottoms wear on the high points: thigh + knee fade, whiskers either side of the fly
          vec3 b0 = clamp((vFP - uBoxMin) / max(uBoxMax - uBoxMin, vec3(1e-3)), 0., 1.); float fr = smoothstep(.45, .65, b0.z), ax = abs(b0.x - .5);
          k += fr * (exp(-pow((b0.y - .62) / .14, 2.)) * .18 + exp(-pow((b0.y - .33) / .08, 2.)) * .12);
          k += pow(1. - abs(snoise(vec3(vFP.x * 1.4, vFP.y * 24., vFP.z * 1.4) + uSeed)), 10.) * smoothstep(.64, .72, b0.y) * (1. - smoothstep(.8, .86, b0.y)) * smoothstep(.04, .1, ax) * (1. - smoothstep(.22, .3, ax)) * fr * .5;
        }
        vec3 col = mix(diffuseColor.rgb, uBleach, clamp(k, 0., .95));
        #ifdef FAB_CORD
        col *= mix(.72, 1.05, smoothstep(.1, .72, triH(vFP)));
        #endif
        #ifdef FAB_FADE
        { // speckle fade, knitted: every stitch is one colour or the other (a jacquard has no in-between), the share of
          // fade-colour stitches rising from the start line to solid at the hem; low-frequency noise clusters them like
          // carried yarn. Stitches are drawn as the knit V (two slanted loops) on the surface's facing plane, ~4.5 / in.
          vec3 bn = clamp((vFP - uBoxMin) / max(uBoxMax - uBoxMin, vec3(1e-3)), 0., 1.);
          float t = smoothstep(uFadeAt, mix(uFadeAt, 1., .7), 1. - bn.y); // solid for the last ~third, as knitted fades run
          vec3 an = abs(normalize(vFN)); vec2 q = an.z >= an.x ? vFP.xy : vFP.zy;
          vec2 sp = q * vec2(45., 58.) / uFadeSc, id = floor(sp), f = fract(sp) - .5;
          float h = fract(sin(dot(id + uSeed * 7.13, vec2(12.9898, 78.233))) * 43758.5453);
          float cl = (fbm(vec3(q * 2.6, uSeed)) - .5) * .9 * (1. - abs(2. * t - 1.));
          float p = clamp(t + cl, 0., 1.), m = step(h, p);
          vec2 g2 = vec2(abs(f.x) - .22, f.y + .02); float ca = .93, sa = .36; g2 = vec2(ca * g2.x - sa * g2.y, sa * g2.x + ca * g2.y); // abs(f.x) mirrors it: the two loops lean in to a V
          float dl = length(g2 / vec2(.2, .46)), aa = fwidth(dl) + 1e-4, stitch = 1. - smoothstep(1. - aa, 1. + aa, dl);
          float lod = smoothstep(.3, .75, max(length(fwidth(sp)), 1e-4)); // stitches under ~2 px: show their average, never shimmer
          vec3 tint = clamp(col / max(diffuseColor.rgb, vec3(.03)), 0., 1.6);
          gFade = mix(m, p, lod); col = mix(col, uFadeC * tint, gFade);
          col = mix(col * mix(.8, 1.04, stitch) + stitch * .014, col, lod); // the gaps between loops shade; the loops catch a little light, so dark stitches read too
        }
        #endif
        if (uWoven < .5) col *= 1. + (fbm(vFP * 9. + uSeed) - .5) * .045; // knits: the faint cloudiness of real yarn (slub, uneven take-up), ~1 in across
        if (uFin == 4.) col = mix(col, vec3(dot(col, vec3(.333))), .2);
        if (uDis > .5) {
          vec3 Q = vFP + uSeed * 1.7, bn = clamp((vFP - uBoxMin) / max(uBoxMax - uBoxMin, vec3(1e-3)), 0., 1.);
          float sc = smoothstep(.55, .9, fbm(Q * vec3(3., 5., 3.))) * ((1. - vEdge) * .9 + (uCat == 1. ? smoothstep(.45, .65, bn.z) * (exp(-pow((bn.y - .33) / .09, 2.)) + .5 * exp(-pow((bn.y - .6) / .1, 2.))) : .08)); // wear concentrates at knees, thighs, hems and cuffs
          col = mix(col, uBleach, sc * (uDis > 1.5 ? .42 : .28));
          float jag = (.1 + .55 * fbm(Q * 38.)) * (uDis > 1.5 ? .7 : .35);
          if (vEdge < jag) discard;
          if (vEdge < jag + .12) col = mix(col, uThread, (1. - (vEdge - jag) / .12) * (uWoven > .5 ? .75 : .35));
          if (uDis > 1.5) {
            float m = uCat == 1. ? (exp(-pow((bn.y - .33) / .07, 2.)) + .75 * exp(-pow((bn.y - .62) / .06, 2.))) * step(.52, bn.z) : uCat == 0. ? .18 + .6 * exp(-pow((bn.y - .14) / .1, 2.)) : .15;
            float h = snoise(Q * vec3(2.4, 8., 2.4) + 5.) * .5 + .5, th = 1. - .3 * m;
            if (h > th) { if (uWoven > .5 && fract(Q.y * 60.) > .45 && fbm(Q * 25.) > .3) col = uThread * (.85 + .15 * fbm(Q * 90.)); else discard; }
            else if (h > th - .035) col = mix(col, uThread, uWoven > .5 ? .75 : .3);
          }
        }
        diffuseColor.rgb = gl_FrontFacing ? col : col * (uCat == 2. ? .3 : .58); // inside of the garment reads as shadowed (neck, eye and leg openings)`);
  });
}
// Seven-segment LCD digit, italic like a real module; unlit segments stay faintly visible
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function seg7(x, ch, X, Y, h, on, ghost) {
  const w = h * .5, t = h * .12, sk = .1, S = { a: [0, 0, w, 0], b: [w, 0, w, h / 2], c: [w, h / 2, w, h], d: [0, h, w, h], e: [0, h / 2, 0, h], f: [0, 0, 0, h / 2], g: [0, h / 2, w, h / 2] };
  for (const k in S) {
    const [x1, y1, x2, y2] = S[k], L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, nx = -uy * t / 2, ny = ux * t / 2, gp = t * .62;
    const a = [x1 + ux * gp, y1 + uy * gp], b = [x2 - ux * gp, y2 - uy * gp];
    x.fillStyle = (SEG7[ch] || '').includes(k) ? on : ghost; x.beginPath();
    [[a[0] - ux * t / 2, a[1] - uy * t / 2], [a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] + ux * t / 2, b[1] + uy * t / 2], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]].forEach(([px, py], j) => { const qx = X + px + (h - py) * sk, qy = Y + py; j ? x.lineTo(qx, qy) : x.moveTo(qx, qy); });
    x.fill();
  }
}
// Shock watch face: minute track, pusher labels, mark, and the LCD (full digital or ana-digi window)
function shockFace(x, W, now, ana) {
  const w = 1024, c = w / 2, R = c, ink = W.index, acc = W.accent, neg = W.lcd === 'neg';
  x.fillStyle = W.dial; x.fillRect(0, 0, w, w);
  const vg = x.createRadialGradient(c, c * .8, 60, c, c, c); vg.addColorStop(0, 'rgba(255,255,255,.06)'); vg.addColorStop(1, 'rgba(0,0,0,.25)'); x.fillStyle = vg; x.fillRect(0, 0, w, w);
  x.strokeStyle = ink; for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2, r0 = R * (i % 5 ? .91 : .85); x.lineWidth = i % 15 ? (i % 5 ? 3 : 8) : 12; x.beginPath(); x.moveTo(c + Math.sin(a) * r0, c - Math.cos(a) * r0); x.lineTo(c + Math.sin(a) * R * .97, c - Math.cos(a) * R * .97); x.stroke(); }
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '700 30px "JetBrains Mono"'; x.letterSpacing = '3px';
  [['START', -.36, 1], ['RESET', .36, 1], ['ADJUST', -.36, -1], ['MODE', .36, -1]].forEach(([s, a, side]) => { x.save(); x.translate(c, c); x.rotate((side > 0 ? Math.PI / 2 : -Math.PI / 2) + a * side); x.fillStyle = s === 'START' ? acc : ink; x.fillText(s, 0, -R * .76); x.restore(); });
  Mark.draw(x, c, c - R * .5, 120, 100, ink);
  x.fillStyle = acc; x.font = '700 24px "JetBrains Mono"'; x.fillText('IMPACT RESIST', c, c - R * .3); x.fillStyle = ink; x.font = '600 22px "JetBrains Mono"'; x.fillText(`${String(W.wr || '20 ATM').replace(' ATM', '')}0M · N° ${String(W.editionNo).padStart(3, '0')}/150`, c, c + R * .72);
  const on = neg ? '#eaf2f6' : '#191b17', ghost = neg ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.075)';
  const lcd = (X, Y, Wd, Ht) => { x.fillStyle = '#060607'; x.beginPath(); x.roundRect(X - 10, Y - 10, Wd + 20, Ht + 20, 18); x.fill(); const g = x.createLinearGradient(0, Y, 0, Y + Ht); g.addColorStop(0, neg ? '#1c2023' : '#c9d0be'); g.addColorStop(1, neg ? '#08090a' : '#a7af9c'); x.fillStyle = g; x.beginPath(); x.roundRect(X, Y, Wd, Ht, 10); x.fill(); };
  const h12 = now.getHours() % 12 || 12, mm = String(now.getMinutes()).padStart(2, '0'), ss = String(now.getSeconds()).padStart(2, '0'), day = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][now.getDay()];
  const digits = (str, X, Y, h, gap) => { [...str].forEach((ch, i) => { if (ch === ':') { x.fillStyle = now.getSeconds() % 2 ? on : ghost; [.3, .7].forEach(k => x.fillRect(X + h * .12, Y + h * k - h * .05, h * .1, h * .1)); X += h * .38; return; } seg7(x, ch, X, Y, h, ch === ' ' ? ghost : on, ghost); X += h * .5 + gap; }); };
  if (!ana) {
    const X = c - R * .62, Y = c - R * .16, Wd = R * 1.24, Ht = R * .62; lcd(X, Y, Wd, Ht);
    x.fillStyle = on; x.font = '700 40px "JetBrains Mono"'; x.textAlign = 'left'; x.fillText(day, X + 26, Y + 42); x.textAlign = 'right'; x.fillText(`${now.getMonth() + 1}-${now.getDate()}`, X + Wd - 26, Y + 42);
    x.font = '700 22px "JetBrains Mono"'; x.textAlign = 'left'; x.fillText(now.getHours() >= 12 ? 'PM' : 'AM', X + 26, Y + 92);
    for (let i = 0; i < 12; i++) { x.fillStyle = i < Math.round(now.getSeconds() / 5) ? on : ghost; x.fillRect(X + Wd * .28 + i * 30, Y + 70, 22, 10); }
    digits((h12 < 10 ? ' ' : '') + h12 + ':' + mm, X + 70, Y + 110, 170, 18);
    digits(ss, X + Wd - 150, Y + 190, 90, 12);
  } else {
    x.strokeStyle = ink; [1, 2, 4, 5, 7, 8, 10, 11].forEach(hh => { const a = hh / 12 * Math.PI * 2; x.lineWidth = 16; x.beginPath(); x.moveTo(c + Math.sin(a) * R * .6, c - Math.cos(a) * R * .6); x.lineTo(c + Math.sin(a) * R * .8, c - Math.cos(a) * R * .8); x.stroke(); });
    const X = c - R * .34, Y = c + R * .2, Wd = R * .68, Ht = R * .34; lcd(X, Y, Wd, Ht);
    digits((h12 < 10 ? ' ' : '') + h12 + ':' + mm, X + 22, Y + 40, 92, 10); digits(ss, X + Wd - 74, Y + 76, 52, 6);
    const X2 = c + R * .2, Y2 = c - R * .14, W2 = R * .4, H2 = R * .2; lcd(X2, Y2, W2, H2); x.fillStyle = on; x.font = '700 34px "JetBrains Mono"'; x.textAlign = 'center'; x.fillText(`${day} ${now.getDate()}`, X2 + W2 / 2, Y2 + H2 / 2 + 2);
  }
  x.letterSpacing = '0px'; x.textAlign = 'center';
}
// Bezel insert ring (planar UVs: outer radius = canvas edge)
function insertCanvas(W) {
  return TEX.canvasHi(1024, (x, w) => {
    const c = w / 2, rIn = c * .825 / .945, rMid = (c + rIn) / 2, ink = lum(W.bezelColor) > .5 ? '#111' : '#EEF1F9';
    const ring = (a0, a1, col) => { x.fillStyle = col; x.beginPath(); x.arc(c, c, c, a0, a1); x.arc(c, c, rIn, a1, a0, true); x.closePath(); x.fill(); };
    if (W.bezelStyle === 'gmt') { ring(Math.PI, Math.PI * 2, W.bezelColor); ring(0, Math.PI, W.bezelColor2); } else ring(0, Math.PI * 2, W.bezelColor);
    x.fillStyle = ink; x.strokeStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle';
    const label = (txt, a, size, font = 'Archivo Black') => { x.save(); x.translate(c, c); x.rotate(a); x.font = `400 ${size}px "${font}"`; x.fillText(txt, 0, -rMid); x.restore(); };
    const tri = () => { x.save(); x.translate(c, c); x.beginPath(); x.moveTo(0, -rIn - 8); x.lineTo(-26, -c + 14); x.lineTo(26, -c + 14); x.closePath(); x.fill(); x.restore(); };
    if (W.bezelStyle === 'diver') { tri(); [10, 20, 30, 40, 50].forEach(n => label(String(n), n / 60 * Math.PI * 2, 44)); for (let i = 1; i < 60; i++) { if (i % 10 === 0) continue; const a = i / 60 * Math.PI * 2; x.save(); x.translate(c, c); x.rotate(a); x.fillRect(-3, -c + 14, 6, i <= 15 ? 26 : i % 5 ? 0 : 30); x.restore(); } }
    if (W.bezelStyle === 'gmt') { tri(); for (let n = 2; n < 24; n += 2) label(String(n), n / 24 * Math.PI * 2, 40); for (let n = 1; n < 24; n += 2) { x.save(); x.translate(c, c); x.rotate(n / 24 * Math.PI * 2); x.beginPath(); x.arc(0, -rMid, 6, 0, Math.PI * 2); x.fill(); x.restore(); } }
    if (W.bezelStyle === 'tachy') { label('TACHYMETRE', 0, 26, 'JetBrains Mono'); [60, 70, 80, 90, 100, 120, 150, 200, 250, 300, 400, 500].forEach(n => { const a = (3600 / n) / 60 * Math.PI * 2; if (n !== 60) label(String(n), a, 30, 'JetBrains Mono'); x.save(); x.translate(c, c); x.rotate(a); x.fillRect(-2, -c + 8, 4, 18); x.restore(); }); }
  });
}
/* =========================================================================
   9. 3D Studio — procedural garments + wood watch
   ========================================================================= */
function torsoFn(P) {
  const split = .86;
  return (u, v, t) => {
    const a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    let rx, rz, y;
    if (v <= split) {
      const k = v / split, prof = 1 + P.flare * (1 - k) - .03 * Math.sin(k * Math.PI);
      rx = P.w * prof; rz = P.d * prof * (1 + .1 * Math.max(0, s) * Math.sin(k * Math.PI * .9));
      y = -P.h / 2 + k * P.h;
    } else {
      // shoulder yoke: rounded roll-over (no hard lid edge), front/back panels stay full until near the neck
      const k = (v - split) / (1 - split), e = k * k * (3 - 2 * k);
      rx = lerp(P.w, P.neckR, Math.pow(k, 1.5)); rz = lerp(P.d, P.neckR * .8, Math.pow(k, 1.3));
      y = P.h / 2 + P.rise * Math.sin(k * Math.PI / 2) - P.neckDrop * Math.pow(Math.max(0, s), 1.5) * e * e;
    }
    t.set(rx * c, y, rz * s);
  };
}
// ring of points around `c`, perpendicular to tangent T (curve lives in the x/y plane, so z is a stable binormal)
function ellipseRing(c, T, r, ratio, n, Bv = null, phase = 0, sq = 2) {
  const B = Bv || new THREE.Vector3(0, 0, 1), N = new THREE.Vector3().crossVectors(B, T).normalize(), out = [];
  const se = v => Math.sign(v) * Math.abs(v) ** (2 / sq); // sq > 2 squares the profile (flat strap, rounded edges)
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + phase; out.push(c.clone().addScaledVector(N, se(Math.cos(a)) * r).addScaledVector(B, se(Math.sin(a)) * r * ratio)); }
  return out;
}
// swept tube with variable radius and an elliptical cross-section
function sweepGeo(curve, radiusAt, ratio, segs, radial, B = null, o = {}) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= segs; j++) {
    const t = j / segs, ring = ellipseRing(curve.getPointAt(t), curve.getTangentAt(t), radiusAt(t), o.ratioAt ? o.ratioAt(t) : ratio, radial, B, o.phase || 0, o.sq || 2);
    ring.push(ring[0]); ring.forEach((p, i) => { pos.push(p.x, p.y, p.z); uv.push(i / radial, 1 - t); });
  }
  const w = radial + 1;
  for (let j = 0; j < segs; j++) for (let i = 0; i < radial; i++) { const a = j * w + i, b = a + w; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const bandFn = (rx, rz, y0, h, taper = .94) => (u, v, t) => { const a = u * Math.PI * 2, k = lerp(1, taper, v); t.set(rx * k * Math.cos(a), y0 - v * h, rz * k * Math.sin(a)); };

const Studio = {
  ok: false, spin: false, root: null, decals: [], dial: null, hands: null,
  init() {
    const host = $('#stage');
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(Math.max(devicePixelRatio, 1.5), 2)); // supersample on 1x screens
    // Khronos PBR Neutral, not ACES filmic: a lit front panel reads at its swatch (ACES greyed the DPP ink to #252531,
    // lifted reds toward pink and dulled whites), which is what a supplier matches against
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = .9;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    host.prepend(r.domElement);
    const sc = this.scene = new THREE.Scene(); sc.background = new THREE.Color('#121527');
    const pm = new THREE.PMREMGenerator(r); this.envRoom = pm.fromScene(new RoomEnvironment(), .04).texture; this.envStudio = pm.fromScene(softboxScene(), .015).texture; sc.environment = this.envRoom; sc.environmentIntensity = .55;
    const cam = this.camera = new THREE.PerspectiveCamera(30, 1, .1, 100); cam.position.set(0, .5, 10);
    const ctl = this.controls = new OrbitControls(cam, r.domElement); ctl.enableDamping = true; ctl.dampingFactor = .08; ctl.minDistance = 2.5; ctl.maxDistance = 18; ctl.autoRotateSpeed = 2.2;
    const key = new THREE.DirectionalLight(0xfff6ec, 1.7); key.position.set(4, 7, 6); key.castShadow = true; key.shadow.mapSize.set(4096, 4096); this.key = key;
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: .5, far: 30 }); key.shadow.bias = -.0005; key.shadow.radius = 6;
    const rim = new THREE.DirectionalLight(0xe2c792, 1.2); rim.position.set(-6, 3, -5);
    const fill = new THREE.HemisphereLight(0xffffff, 0x2a241c, .55);
    const side = new THREE.DirectionalLight(0xdfe6ff, 0); side.position.set(-5, 2.5, 4); // cool fill from camera left, garments only
    const lights = this.lights = new THREE.Group(); lights.add(key, rim, side); sc.add(lights, fill); this.rig = { key, rim, fill, side }; // the group turns with the camera for soft goods, so the back is lit like the front
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: .32 })); this.ground.rotation.x = -Math.PI / 2; this.ground.receiveShadow = true; sc.add(this.ground);
    this.root = new THREE.Group(); sc.add(this.root);
    // ambient occlusion for soft goods: folds, openings and layered edges pick up contact shade. Falls back to a plain render if the pass can't start.
    try {
      const cp = this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
      cp.addPass(new RenderPass(sc, cam)); const ao = this.gtao = new GTAOPass(sc, cam, 4, 4); ao.blendIntensity = .9;
      ao.updateGtaoMaterial({ radius: .22, distanceExponent: 1.4, thickness: 1.2, scale: 1.15, samples: 16, distanceFallOff: 1, screenSpaceRadius: false }); ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
      // glass (userData.noAO) stays out of the AO depth/normal pass: the dial under a sapphire must shade against the hands
      // and markers, not read as one flat surface at the crystal's height
      const ov = ao.overrideVisibility.bind(ao); ao.overrideVisibility = () => { ov(); sc.traverse(o => { if (o.userData.noAO || o.material?.transmission > 0) o.visible = false; }); };
      cp.addPass(ao); cp.addPass(new OutputPass());
    } catch (e) { console.warn('AO pass unavailable', e); this.composer = null; }
    new ResizeObserver(() => this.resize()).observe(host); this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (S.view !== 'studio' || this.rec) return; // a turntable recording drives its own frames
      ctl.autoRotate = this.spin; ctl.update(); this.tickHands(); this.draw(); Notes.tick();
    };
    loop();
    // Note mode: a click (not an orbit drag) on the model pins a note there.
    let down = null;
    r.domElement.addEventListener('pointerdown', e => { down = (Notes.mode || this.pick) && e.button === 0 ? [e.clientX, e.clientY] : null; });
    r.domElement.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick ? this.pickAt(e) : Notes.pick(e); down = null; });
    $('#btnNote').onclick = () => Notes.setMode(!Notes.mode);
    $('#stageLoading').remove(); this.ok = true;
    $$('#viewPresets button').forEach(b => b.onclick = () => this.view(b.dataset.v));
    $('#btnUndo').onclick = () => Hist.undo(); $('#btnRedo').onclick = () => Hist.redo();
    $('#btnSpin').onclick = e => { this.spin = !this.spin; e.target.classList.toggle('on', this.spin); };
    $$('#bgPresets button').forEach(b => b.onclick = () => { sc.background.set(b.dataset.bg); $$('#bgPresets button').forEach(x => x.classList.toggle('on', x === b)); });
  },
  resize() { const h = $('#stage'); const w = h.clientWidth, ht = h.clientHeight; if (!w || !ht) return; this.renderer.setSize(w, ht, false); this.sizeComposer(); this.camera.aspect = w / ht; this.camera.updateProjectionMatrix(); },
  sizeComposer() { const r = this.renderer, c = this.composer; if (!c) return; const pr = r.getPixelRatio(); c.setPixelRatio(pr); c.setSize(r.domElement.width / pr, r.domElement.height / pr); },
  // one frame, through the AO composer (direct only if the pass couldn't start). Lights turn with the camera for soft goods;
  // a watch keeps its fixed softbox rig so the metal's reflections stay put as you orbit
  draw() {
    const cp = this.camera.position, tg = this.controls.target; this.lights.rotation.y = (this.aoOn && !this.isWatch) || this.rec ? Math.atan2(cp.x - tg.x, cp.z - tg.z) : 0; // a turntable keeps every piece lit from the camera side, watches too
    if (!(this.composer && this.aoOn)) return this.renderer.render(this.scene, this.camera);
    const sc = this.scene, bg = sc.background; sc.background = this.preTone(bg); this.composer.render(); sc.background = bg;
  },
  // The composer tone-maps the whole frame, backdrop included. Feed it the colour that tone-maps back to the chosen backdrop
  // (inverse of three's PBR Neutral curve, solved numerically), so Studio / Pale / Concrete look the same with or without the AO pass.
  preTone(c) {
    const e = this.renderer.toneMappingExposure, k = c.getHex() + ':' + e; if (this._pt?.k === k) return this._pt.c;
    const T = v => { v = v.map(x => x * e); const lo = Math.min(...v), off = lo < .08 ? lo - 6.25 * lo * lo : .04; v = v.map(x => x - off); const pk = Math.max(...v), S0 = .76; if (pk < S0) return v;
      const dd = 1 - S0, np = 1 - dd * dd / (pk + dd - S0), gg = 1 - 1 / (.15 * (pk - np) + 1); return v.map(x => x * np / pk * (1 - gg) + np * gg); }; // three's NeutralToneMapping, line for line
    const want = [c.r, c.g, c.b].map(x => Math.min(x, .98)); let v = want.map(x => x / e);
    for (let i = 0; i < 80; i++) { const t = T(v); v = v.map((x, j) => Math.max(0, x + (want[j] - t[j]) / e)); }
    const out = new THREE.Color().setRGB(v[0], v[1], v[2]); this._pt = { k, c: out }; return out;
  },
  show() {
    if (!this.ok) this.init();
    this.resize(); this.build(); Panels.studio();
  },
  clear() {
    this.root.traverse(o => { if (o.isMesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { [m.map, m.alphaMap].forEach(t => { if (t && t.userData.own) t.dispose(); }); m.dispose(); }); } });
    this.root.clear(); this.collarSeatBack = null; this.decals = []; this.fitInfo = null; this.dial = null; this.hands = null; this.lcd = null; this.wheels = null; this.torso = null; this.modelMeshes = null; this.slv = null;
  },
  build() {
    const d = S.current; if (!d || !this.ok) return;
    // designs from before fit-driven specs: their POM is the boxy template — bring it to the chosen fit once
    if (isTop(d.category) && d.pom?.rows && !d.pom.fit) { applyFitPOM(d, 'boxy', d.garment.fit || 'boxy', true); touch(); }
    d.placements ||= [];
    if (!d.garment.tagInit) { d.garment.tagInit = 1; if (!isTop(d.category) && !isBottom(d.category)) d.garment.hangTag = '1'; } // pieces from before every category carried a tag
    this.clear(); this.tagAnchor = null; this.zonePick = null; // a bag builder sets this to a ring its swing tag loops through
    const isW = d.category === 'watch'; this.scene.environment = isW ? this.envStudio : this.envRoom; this.scene.environmentIntensity = isW ? 1 : .42; // softbox reflections for metal
    // AO for every piece: on a watch it is the contact shade that seats the case on the wrist, darkens the gaps between links
    // and under the lugs, and grounds hands and markers on the dial (sampled at watch scale: 1 unit = 20 mm)
    this.aoOn = true; this.isWatch = isW; this.gtao?.updateGtaoMaterial({ radius: isW ? .14 : .22, thickness: isW ? .6 : 1.2 }); { const L = this.rig; L.rim.color.set(isW ? 0xeef0f4 : 0xe2c792); /* a neutral rim on watches: the gold one edged the skin orange */ L.key.intensity = isW ? 1.7 : 2.25; L.rim.intensity = isW ? 1.2 : 1.5; L.fill.intensity = isW ? .55 : .3; L.side.intensity = isW ? 0 : .45; } // soft goods: more key-to-fill contrast so folds model
    if (isW) this.buildWatch(d); else this.buildGarment(d);
    if (!isTop(d.category) && !isBottom(d.category)) this.addAccTags(d);
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3(); this.root.traverse(o => { if (o.isMesh && !o.userData.noFit) box.expandByObject(o); }); this.ground.position.y = box.min.y - .01; // the worn-view arm runs out of frame on purpose
    if (this.handFit) { this.handFit.parent.updateMatrixWorld(true); box.expandByPoint(this.handFit.parent.localToWorld(this.handFit.p.clone())); this.handFit = null; } // a worn watch frames the back of the hand too, up to the knuckles
    { const sc = this.key.shadow.camera, rr = box.getSize(new THREE.Vector3()).length() * .62; Object.assign(sc, { left: -rr, right: rr, top: rr, bottom: -rr }); sc.updateProjectionMatrix(); this.key.shadow.radius = 3; } // tight shadow frustum = crisp shadows
    this.frame(box);
    const fq = c => frac(pomAt(d, c)) + '"', sizeNote = this.fitInfo ? ` · size ${esc(d.garment.viewSize || d.pom.base)} · chest ½ ${fq('B')} · body ${fq('A')} · sleeve ${fq('G1')}` : '';
    $('#stageLabel').innerHTML = `${esc(d.name)}<span>${esc(d.styleNo)} · ${CATS[d.category].label}${d.category === 'watch' ? ' · ' + d.watch.dia + ' mm' : d.category === 'satchel' ? ` · ${frac(pomAt(d, 'A'))}" × ${frac(pomAt(d, 'B'))}" × ${frac(pomAt(d, 'C'))}"` : isAcc(d.category) ? '' : ' · ' + (FITS[d.garment.fit]?.label || '')}${sizeNote}</span>`;
  },
  frame(box) {
    const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
    this.center = c; this.radius = Math.max(sz.x, sz.y, sz.z) * .5;
    // fit distance: the bounding sphere (so near corners stay in frame at 3/4), with headroom for tall pieces and narrow screens
    this.fit = Math.max(sz.length() / 2 * .9, sz.y / 2 * (sz.y > 1.6 * sz.x ? 1.4 : 1.24)); /* tall, narrow pieces (pants) get more headroom: the view toolbar and the label sit over the stage's top and bottom */ this.fitWide = Math.hypot(sz.x, sz.z) / 2 * 1.1;
    this.controls.target.copy(c); this.view(this.lastView || 'three', true);
  },
  view(v, instant) {
    this.lastView = v;
    const asp = this.camera.aspect, need = Math.max(this.fit ?? this.radius * 1.22, asp < 1 ? (this.fitWide || 0) / asp : 0);
    const dist = need / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const hand = !!this.root.getObjectByName('Wrist')?.geometry.userData.tone; // worn watch on the scanned hand: side looks from the elbow, high, so the hand doesn't stand in front of the case
    const dir = { front: [0, .08, 1], back: [0, .08, -1], side: hand ? [-1, .42, .12] : [1, .08, 0], three: [.62, .2, .78] }[v];
    const p = new THREE.Vector3(...dir).normalize().multiplyScalar(dist).add(this.center);
    this.camera.position.copy(p); this.controls.target.copy(this.center); this.controls.update();
    $$('#viewPresets button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  },
  fabricMat(hex, fabric, rib, rx = 30, ry = 18, surf = null) {
    const f = FABRICS[fabric] || FABRICS.jersey;
    const kk = f.k || 1; // woven fabrics carry their own texture scale
    const lea = !rib && f.leather; // garment leather (varsity sleeves): its grain at hide scale, not a knit
    const bump = TEX.repeat(rib ? TEX.rib() : lea ? TEX.grain(fabric === 'sleeveleather' ? 'smooth' : fabric) : f.knit === 'rib' ? TEX.ribKnit() : f.weave ? TEX.weave(f.weave) : TEX.knit(f.knit || (fabric === 'waffle' ? 'waffle' : fabric === 'fleece' ? 'fleece' : 'jersey')), rib ? rx * 3 : lea ? rx / 5 : rx * kk, rib ? 1 : lea ? ry / 5 : ry * kk);
    bump.userData.own = true;
    const tint = !rib && f.tint && !surf ? TEX.repeat(TEX.weaveTint(f.weave), rx * kk / 6, ry * kk / 6) : null; if (tint) tint.userData.own = true;
    return new THREE.MeshPhysicalMaterial({ color: hex, roughness: f.rough, sheen: f.sheen, sheenRoughness: .75, sheenColor: new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), .3), side: THREE.DoubleSide, bumpMap: bump, bumpScale: (rib ? 1.4 : f.bump), ...(tint ? { map: tint } : {}), ...(lea ? { clearcoat: (f.coat || 0) + .1, clearcoatRoughness: .45 } : {}),
      ...(surf ? { color: '#ffffff', sheenColor: new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), .3), map: surf.map, ...(surf.alpha ? { alphaMap: surf.alpha, alphaTest: .5 } : {}) } : {}) });
  },
  add(geo, mat, cast = true) { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; this.root.add(m); return m; },
  // Real garment meshes (CLO / Marvelous / marketplace GLB) take priority over the procedural fallback.
  buildGarment(d) {
    if (d.category === 'duffle') return this.buildDuffle(d);
    if (d.category === 'satchel') {
      if (!d.garment.model) return this.buildSatchelPro(d); // built in code; an uploaded GLB still goes through the model path
      const m = Models.peek(d);
      if (m === undefined) { Models.load(d).then(() => { if (S.current === d && S.view === 'studio') { this.build(); Panels.studio(); } }); return; }
      if (m) return this.buildSatchel(d, m);
      toast('Satchel model missing (assets/models/satchel.glb)', true); return;
    }
    if (d.category === 'balaclava' && !d.garment.model) return this.buildBalaclava(d); // built in code; an uploaded GLB still goes through the model path
    const model = Models.peek(d);
    if (model === undefined) { Models.load(d).then(() => { if (S.current === d && S.view === 'studio') { this.build(); Panels.studio(); } }); if (isBottom(d.category)) return; } // bottoms have no fallback shape: wait for the model
    if (model) return this.buildFromModel(d, model);
    return this.buildProcedural(d);
  },
  buildFromModel(d, gltfScene) {
    const g = d.garment, fit = FITS[g.fit] || FITS.boxy;
    const fin = g.finish || 'none', dis = g.distress || 'none', washed = fin !== 'none' || dis !== 'none';
    const surf = patSurf(g); // washes + distress run in the fabric shader
    const obj = SkeletonUtils.clone(gltfScene); obj.rotation.y = (num(g.modelRot) || (g.model ? 0 : MODEL_ROT[Models.file(d)] || 0)) * Math.PI / 180;
    // bake rigged (skinned) meshes into static geometry so measuring, decals and the waist trace see the posed shape
    obj.updateMatrixWorld(true); { const sk = []; obj.traverse(o => { if (o.isSkinnedMesh) sk.push(o); }); sk.forEach(o => { const geo = o.geometry.clone(), p = geo.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); o.applyBoneTransform(i, v); p.setXYZ(i, v.x, v.y, v.z); } geo.deleteAttribute('skinIndex'); geo.deleteAttribute('skinWeight'); geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere(); const m = new THREE.Mesh(geo, o.material); m.name = o.name; m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale); o.parent.add(m); o.parent.remove(m === o ? null : o); }); }
    const keep = !g.model && MODEL_KEEP[Models.file(d)]; if (keep) { const drop = []; obj.traverse(o => { if (o.isMesh && !keep.includes(o.name)) drop.push(o); }); drop.forEach(o => o.parent.remove(o)); }
    const holder = new THREE.Group(); holder.add(obj); this.root.add(holder);
    // normalise: garment height ≈ body length from HPS at this fit, centred, hem at -h/2
    holder.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(obj), sz = box.getSize(new THREE.Vector3());
    // calibrate: HPS→hem equals the tech-pack body length, so prints land at true inches
    const pv = code => num((d.pom.rows.find(r => r.code === code) || {}).base);
    const A = (d.category === 'socks' ? (pv('S2') || 7) + 1.5 : ((isTop(d.category) ? pomAt(d, 'A') : pv('A')) || fit.h * 10)) / 10, hpsFrac = num(g.modelHps) || (g.model ? .96 : (Models.file(d).endsWith('-open') ? MODEL_OPEN[d.category] : MODEL_CAL[d.category] || .96));
    const s = d.category === 'socks' && !g.model ? ((pv('S1') || 9) / 10) / sz.z : A / (hpsFrac * sz.y); obj.scale.multiplyScalar(s); holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(obj); const c = box.getCenter(new THREE.Vector3());
    obj.position.x -= c.x; obj.position.z -= c.z; const H = d.category === 'socks' ? box.max.y - box.min.y : A; obj.position.y += (-H / 2) - box.min.y; holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(obj);
    let legs = null; if (d.category === 'pants' && !g.model) { try { legs = this.shapeLegs(d, obj, box); } catch (e) { console.error('[pants] legs', e); } holder.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(obj); }
    let biggest = null, most = -1; this.modelMeshes = [];
    const fab = FABRICS[g.fabric] || FABRICS.jersey, L = lum(g.color);
    const fx = { tile: (fab.weave ? 7 : 5) * (fab.k || 1), finish: fin, distress: dis, seed: [...String(d.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7) / 97, cat: isTop(d.category) ? 0 : isBottom(d.category) ? 1 : 2, woven: !!fab.weave, cord: fab.weave === 'cord', fade: fadeSpec(g), box,
      bleach: fin === 'bleach' && L < .35 ? '#c47e56' : fin === 'acid' || fin === 'stone' ? '#ced0d4' : L > .8 ? '#bdb8ac' : '#eeece6' }; // light garments wear darker (grime), not lighter
    if (dis !== 'none') { const ms = []; obj.traverse(o => { if (o.isMesh) ms.push(o); }); edgeDistance(ms, .14); } // fray band ≈ 1.4 in
    obj.traverse(o => {
      if (!o.isMesh) return;
      const orig = Array.isArray(o.material) ? o.material[0] : o.material;
      const m = this.fabricMat(g.color, g.fabric, false, 30, 18, surf);
      // socks: the knit follows the mockup's own UVs (wales down the leg and along the foot), tiled at true stitch size
      // (24 wales a tile). Projected from the world, the stitches ran sideways along the foot.
      const sockUV = d.category === 'socks' && !g.model && !!o.geometry.attributes.uv && !!m.bumpMap;
      if (sockUV) { o.updateMatrixWorld(true); const k = uvDensity(o) / .2; if (k > 1) m.bumpMap.repeat.set(k, k); } // a 2 in tile: 2.1 mm wales, a touch bold so the knit reads at a whole-pair framing
      fabricFX(m, { ...fx, edge: dis !== 'none' && !!o.geometry.attributes.aEdge, uv: sockUV });
      if (orig?.normalMap && !(MODEL_NO_NORMAL.includes(Models.file(d)) && !g.model)) { const sn = !g.model && MODEL_SOFT_NORMAL.includes(Models.file(d)); m.normalMap = orig.normalMap; m.normalScale = orig.normalScale?.clone() || new THREE.Vector2(1, 1); m.bumpScale *= sn ? .7 : .35; } // a softened map leaves the fine scale to our knit // keep baked folds
      if (orig?.aoMap) { m.aoMap = orig.aoMap; m.aoMapIntensity = 1; }
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals(); // trimmed defaults ship without normals
      o.material = m; o.castShadow = o.receiveShadow = true; this.modelMeshes.push(o);
      const n = o.geometry.attributes.position.count; if (n > most) { most = n; biggest = o; }
    });
    this.torso = biggest; this.wb2 = null;
    this.waist = null;
    if (d.category === 'shorts' && !g.model) this.splitDrawcord(d, box);
    if (isBottom(d.category)) { this.openWaist(box); let W = this.traceWaist(box); if (W && this.cutInside(W, box)) W = this.traceWaist(box) || W; this.waist = W; }
    if (d.category === 'pants' && !g.model && pantStyle(g) === 'sweat') { try { this.addSweatDetails(d, box, legs, fx); } catch (e) { console.error('[pants] sweat details', e); } }
    if (d.category === 'pants' && !g.model && pantStyle(g) === 'jeans' && this.waist) { try { this.addLoops(d, fx); } catch (e) { console.error('[pants] loops', e); } }
    if (d.category === 'pants' && !g.model && this.waist && g.stitchShow !== 'off') { try { this.addJeanStitch(d, box, legs); } catch (e) { console.error('[pants] stitching', e); } }
    this.P = { w: (box.max.x - box.min.x) / 4, d: box.max.z, h: H, rise: 0, neckR: .34, side: d.category === 'socks' }; // socks: logos on the outer side of each leg
    this.fitInfo = null;
    if (isTop(d.category) && d.category !== 'scarf') {
      this.fitInfo = this.trueSize(d, holder);
      if (this.fitInfo) { box = new THREE.Box3().setFromObject(obj); Object.assign(this.P, { w: (box.max.x - box.min.x) / 4, d: box.max.z }); }
    }
    if ((d.category === 'pants' || d.category === 'shorts') && g.doubleWB === '1') this.addSecondWaistband(d, box);
    if (d.category === 'socks' && !g.model) this.paintSockZones(d, box);
    this.zfx = { fx, surf, dis }; this.neck = null;
    this.slv = isTop(d.category) ? this.sleeveZones(d, box, false) : null; // tops: sleeves, collar, cuffs and stripes are cut into their own materials below
    if (this.slv) { let ok = false; try { ok = this.constructZones(d); } catch (e) { console.error('[construction] zones', e); } if (!ok) this.slv = this.sleeveZones(d, box); try { this.buildCollar(d); } catch (e) { console.error('[construction] collar', e); } }
    if (isTop(d.category) || isBottom(d.category)) this.addTags(d, box);
    this.updateDecals();
  },
  // ---- Tops construction: neckline, zones, collars -------------------------------------------------------------
  // The neckline, read off the mesh. Around a vertical axis through the neck, the neck edge is the highest torso
  // point on each bearing, because shoulders, chest and back all fall away from it. 72 bearings; gaps are filled and smoothed.
  // Bearing 0 = centre front (+z); +x = wearer's left.
  neckLoop(S) {
    const N = 72, best = new Array(N).fill(null); let maxY = -9, zs = 0, zn = 0;
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) if (!fl[i]) maxY = Math.max(maxY, wp[i * 3 + 1]); });
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) { if (fl[i]) continue; if (wp[i * 3 + 1] > maxY - .2 && Math.abs(wp[i * 3]) < .45) { zs += wp[i * 3 + 2]; zn++; } } });
    if (!zn) return null; const zc = zs / zn;
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) {
      if (fl[i]) continue; const x = wp[i * 3], y = wp[i * 3 + 1], z = wp[i * 3 + 2], r = Math.hypot(x, z - zc); if (r < .14 || r > .8 || y < maxY - 1) continue;
      const b = ((Math.round(Math.atan2(x, z - zc) / (2 * Math.PI) * N) % N) + N) % N; if (!best[b] || y > best[b].y) best[b] = { y, r }; } });
    if (best.filter(Boolean).length < N / 3) return null;
    for (let i = 0; i < N; i++) if (!best[i]) { let a = 1, b = 1; while (!best[(i - a + N) % N]) a++; while (!best[(i + b) % N]) b++; const A = best[(i - a + N) % N], B = best[(i + b) % N], t = a / (a + b); best[i] = { y: lerp(A.y, B.y, t), r: lerp(A.r, B.r, t) }; }
    const sm = best.map((_, i) => { let y = 0, r = 0; for (let k = -2; k <= 2; k++) { const p = best[(i + k + N) % N]; y += p.y; r += p.r; } return { y: y / 5, r: r / 5 }; });
    const pts = sm.map((p, i) => { const a = i / N * Math.PI * 2; return new THREE.Vector3(Math.sin(a) * p.r, p.y, zc + Math.cos(a) * p.r); });
    const bin = a => ((Math.round(a / (2 * Math.PI) * N) % N) + N) % N;
    // geometry runs on a smooth, left-right symmetric version: cosine series (5 terms) fitted to the mirrored bearings
    const K = 5, cy = [], cr = [];
    for (let k = 0; k <= K; k++) { let sy = 0, sr = 0; best.forEach((b, i) => { const m = best[(N - i) % N], a = i / N * Math.PI * 2, c = Math.cos(k * a); sy += (b.y + m.y) / 2 * c; sr += (b.r + m.r) / 2 * c; }); cy.push(sy / N * (k ? 2 : 1)); cr.push(sr / N * (k ? 2 : 1)); }
    const ser = (c, a) => c.reduce((s, v, k) => s + v * Math.cos(k * a), 0);
    const P = a => { const r = ser(cr, a); return new THREE.Vector3(Math.sin(a) * r, ser(cy, a), zc + Math.cos(a) * r); };
    return { pts, N, zc, maxY, minY: Math.min(...pts.map(p => p.y)), front: P(0), back: P(Math.PI), bin, at: a => pts[bin(a)], P };
  },
  // The painted rib band's neckline: the raw loop picks up inner surfaces on some blocks (radius jumping 2 in from one
  // bearing to the next), which drew lobes into the back neck. Median per bearing (9 wide, circular), mirrored left to
  // right, then two light averaging passes: the shape of the neckline stays, the spikes go.
  bandLoop(L) { const N = L.pts.length, zc = L.zc, raw = L.pts.map(p => [p.y, Math.hypot(p.x, p.z - zc)]), med = k => raw.map((_, i) => { const w = []; for (let j = -4; j <= 4; j++) w.push(raw[(i + j + N) % N][k]); w.sort((a, b) => a - b); return w[4]; });
    let Y = med(0), R = med(1); Y = Y.map((v, i) => (v + Y[(N - i) % N]) / 2); R = R.map((v, i) => (v + R[(N - i) % N]) / 2);
    for (let p = 0; p < 2; p++) { Y = Y.map((_, i) => (Y[(i + N - 1) % N] + 2 * Y[i] + Y[(i + 1) % N]) / 4); R = R.map((_, i) => (R[(i + N - 1) % N] + 2 * R[i] + R[(i + 1) % N]) / 4); }
    return L.pts.map((p, i) => { const a = Math.atan2(p.x, p.z - zc); return new THREE.Vector3(Math.sin(a) * R[i], Y[i], zc + Math.cos(a) * R[i]); }); },
  // Each triangle of the garment mesh goes to a zone (body, left/right sleeve, collar band, cuff, waistband, sleeve
  // stripe, rugby hoop, V-insert). Each zone gets its own material, so it can take its own colour and fabric, and washes
  // and distressing still run across the whole piece. The index buffer is regrouped by material: one mesh, many groups.
  constructZones(d) {
    const S = this.slv, ms = this.modelMeshes; if (!S || !ms?.length) return false;
    const g = d.garment, T = topSpec(d), Z = this.zfx || {}, L = d.category === 'hoodie' ? null : this.neckLoop(S); this.neck = L; this.grids = null;
    if (L && !['crew', 'vinsert', 'vneck'].includes(T.collar)) this.surfGrids(S);
    const band = ['henley', 'vinsert', 'vneck'].includes(T.collar) || (T.collar === 'crew' && !this.modelMeshes?.length); // crew: the rib is built geometry (buildCollarParts), painting the coarse mesh too left a ragged halo under it // collars built in geometry cover the neck edge; a painted band would show inside
    const AX = { 1: this.sleeveAxis(S, 1), [-1]: this.sleeveAxis(S, -1) };
    // Cuffs, sleeve stripes and hoops are measured from the sleeve's own hem, not from a plane square to the fitted axis:
    // a sleeve opening is rarely square to that axis, so a band cut square ran deeper on one side than the other. Per
    // bearing round the axis, the hem is the farthest sleeve point along it; `hemT` shifts every point so the hem sits at len.
    const NB = 32, HEM = {};
    [1, -1].forEach(s => { const a = AX[s]; if (!a) return;
      const up = Math.abs(a.u.y) < .9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), e1 = new THREE.Vector3().crossVectors(a.u, up).normalize(), e2 = new THREE.Vector3().crossVectors(a.u, e1).normalize();
      const hi = new Array(NB).fill(-9), P = S.pts;
      for (let i = 0; i < P.length; i += 3) { if (S.fl[i / 3] !== s || !(S.panel || s * P[i] - S.bnd(s, P[i + 1]) > .03)) continue;
        const dx = P[i] - a.root.x, dy = P[i + 1] - a.root.y, dz = P[i + 2] - a.root.z, t = dx * a.u.x + dy * a.u.y + dz * a.u.z; if (t < a.len - .8) continue;
        const b = ((Math.floor((Math.atan2(dx * e2.x + dy * e2.y + dz * e2.z, dx * e1.x + dy * e1.y + dz * e1.z) / (2 * Math.PI) + 1) * NB) % NB) + NB) % NB; if (t > hi[b]) hi[b] = t; }
      { const top = Math.max(...hi); hi.forEach((v, b) => { if (v < top - .12) hi[b] = -9; }); } // a bin whose farthest point is well short of the hem saw only the sleeve's side, not its edge
      if (hi.filter(v => v > -9).length < NB / 2) return; // too sparse to trust: fall back to the square cut
      let H = hi.map((v, b) => { if (v > -9) return v; let l = 1, r = 1; while (hi[(b - l + NB) % NB] <= -9) l++; while (hi[(b + r) % NB] <= -9) r++; return (hi[(b - l + NB) % NB] * r + hi[(b + r) % NB] * l) / (l + r); });
      for (let p = 0; p < 2; p++) H = H.map((v, b) => (H[(b - 1 + NB) % NB] + 2 * v + H[(b + 1) % NB]) / 4);
      HEM[s] = { e1, e2, H: H.map(v => clamp(v, a.len - .1, a.len + .1)) }; }); // a real hem is within about an inch of square
    // full at the hem, fading out over the lower sleeve, so a band near the cuff follows the hem and the hoops up the arm stay square
    const hemShift = (s, x, y, z) => { const h = HEM[s], a = AX[s]; if (!h) return 0; const dx = x - a.root.x, dy = y - a.root.y, dz = z - a.root.z, t = dx * a.u.x + dy * a.u.y + dz * a.u.z;
      const fb = ((Math.atan2(dx * h.e2.x + dy * h.e2.y + dz * h.e2.z, dx * h.e1.x + dy * h.e1.y + dz * h.e1.z) / (2 * Math.PI) + 1) * NB) % NB, i0 = Math.floor(fb) % NB, i1 = (i0 + 1) % NB;
      return (a.len - lerp(h.H[i0], h.H[i1], fb - Math.floor(fb))) * THREE.MathUtils.smoothstep(t, a.len - 1, a.len - .35); };
    const ribH = (pomAt(d, 'L') || 1) / 10, cuffH = T.long ? (pomAt(d, 'N') || 2.5) / 10 : (pomAt(d, 'M') || 1) / 10, hemH = (pomAt(d, 'P') || 3) / 10;
    const cuffOn = !!(T.long || g.cuffColor), hoopK = (len, t) => { const k = Math.floor((len - (cuffOn ? cuffH : 0) - t) / (T.hoopW / 10)); return ((k % 2) + 2) % 2 === 1; }; // sleeve hoops count up from the cuff (from the hem without one): a full band always meets it, never a sliver
    const yUA = S.hps - (pomAt(d, 'E') || 10.25) * .95 / 10;
    const RG = {}; [1, -1].forEach(s => { if (!T.raglan || !L) return; const n = L.at(s * 1.2); RG[s] = { xU: S.panel ? S.torsoX : (s > 0 ? S.xT[0] : S.xT[1]), yU: yUA, xN: Math.abs(n.x), yN: n.y }; });
    const VI = T.collar === 'vinsert' && L ? { yTop: L.front.y + .05, yApex: L.front.y - .42, xH: Math.abs(L.at(.8).x) * .9, zc: L.zc } : null;
    // V-neck: the V's outer edges run from the neckline at ~57° either side of CF down to the point; a rib band of the
    // collar height lies inside them, mitred at the point; inside the band is the opening (the garment's inner back, in shadow)
    const VN = T.collar === 'vneck' && L ? (() => { const sp = L.at(1.2), yTop = sp.y, yApex = L.front.y - T.vDepth / 10, xH = Math.abs(sp.x); return { yTop, yApex, xH, zc: L.zc, cs: (yTop - yApex) / Math.hypot(xH, yTop - yApex) }; })() : null;
    const bands = s => { const a = AX[s]; if (!a || !T.stripes) return []; const w = .07, gap = .045, tot = T.stripes * w + (T.stripes - 1) * gap;
      const tc = T.stripePos === 'elbow' ? a.len * (T.long ? .52 : .5) : a.len - (T.long || g.cuffColor ? cuffH : 0) - .05 - tot / 2;
      return Array.from({ length: T.stripes }, (_, k) => { const t0 = tc - tot / 2 + k * (w + gap); return [t0, t0 + w]; }); };
    const BD = { 1: bands(1), [-1]: bands(-1) }, hw = T.hoopW / 10;
    // hood: its panels are separate pieces of the mesh (cut at the neck seam), so each connected piece that rises well
    // above the shoulders and never reaches the chest is hood: an exact seam, no fragment rule needed
    const hoodDiff = !!T.hoodCol && T.hoodCol.toLowerCase() !== g.color.toLowerCase(), HD = T.hoodCol ? ms.map((o, mi) => { const geo = o.geometry, W = S.W[mi], n = W.length / 3; if (!geo.index) return null;
      const ix = geo.index.array, par = Int32Array.from({ length: n }, (_, i) => i), f = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
      for (let t = 0; t < ix.length; t += 3) { const r = f(ix[t]); par[f(ix[t + 1])] = r; par[f(ix[t + 2])] = r; }
      const lo = new Float32Array(n).fill(9), hi = new Float32Array(n).fill(-9); for (let i = 0; i < n; i++) { const r = f(i), y = W[i * 3 + 1]; lo[r] = Math.min(lo[r], y); hi[r] = Math.max(hi[r], y); }
      const out = new Uint8Array(n); for (let i = 0; i < n; i++) { const r = f(i); out[i] = hi[r] > S.hps + .25 && lo[r] > S.yA ? 1 : 0; } return out; }) : null;
    const loopD = (x, y, z) => { let best = 9; const P = L.pts; for (let i = 0; i < L.N; i++) { const a = P[i], b = P[(i + 1) % L.N], ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, wx = x - a.x, wy = y - a.y, wz = z - a.z, ll = ux * ux + uy * uy + uz * uz || 1e-9, t = clamp((wx * ux + wy * uy + wz * uz) / ll, 0, 1), dx = wx - ux * t, dy = wy - uy * t, dz = wz - uz * t, dd = dx * dx + dy * dy + dz * dz; if (dd < best) best = dd; } return Math.sqrt(best); };
    const slvCol = s => s > 0 ? sleeveHex(g) : sleeveHexR(g);
    // zone → [colour, fabric key (FABRICS or TRIM_FABS), rib]
    const zoneOf = (x, y, z, s) => {
      if (VN && !s && z > VN.zc && y > VN.yApex && y < VN.yTop + .02) { const hx = VN.xH * (y - VN.yApex) / (VN.yTop - VN.yApex); if (Math.abs(x) < hx) return (hx - Math.abs(x)) * VN.cs < ribH * .7 ? [T.collarCol, T.collarFab, 'collar'] : null; } // rib material (bump, sheen) only on triangles well inside the band: on this coarse mesh a wider pick showed as a pale scalloped halo past its edge
      if (L && band && y > L.minY - ribH - .02 && Math.hypot(x, z - L.zc) < 1) { const lp = L.at(Math.atan2(x, z - L.zc)); if (y < lp.y + .015 && loopD(x, y, z) < (T.collar === 'crew' ? ribH * .55 : ribH)) return [T.collarCol, T.collarFab, 'collar']; }
      if (VI && !s && z > VI.zc && y > VI.yApex && y < VI.yTop && Math.abs(x) < VI.xH * (y - VI.yApex) / (VI.yTop - VI.yApex)) return [T.collarCol, g.fabric, 'collar'];
      if (s) {
        const a = AX[s]; const t = a ? (x - a.root.x) * a.u.x + (y - a.root.y) * a.u.y + (z - a.root.z) * a.u.z + hemShift(s, x, y, z) : 0;
        if (a && t > a.len - cuffH && cuffOn) return [T.cuffCol || slvCol(s), T.cuffFab, 'cuff'];
        if (a && BD[s].some(([t0, t1]) => t > t0 && t < t1)) return [T.stripeCol, T.sleeveFab, 'stripe'];
        if (a && T.hoops === 'all' && hoopK(a.len, t)) return [T.hoopCol, T.sleeveFab, 'hoop'];
        return [slvCol(s), T.sleeveFab, s > 0 ? 'sleeveL' : 'sleeveR'];
      }
      if (T.fleece && y < S.torsoHem + hemH) return [T.hemCol, 'rib1', 'hem'];
      if (T.hoops && Math.floor((y - S.torsoHem) / hw) % 2 === 1) return [T.hoopCol, g.fabric, 'hoop'];
      return null; // body
    };
    const plans = ms.map((o, mi) => {
      const geo = o.geometry, wp = S.W[mi], fl = S.flag[mi], n = wp.length / 3;
      const ix = geo.index ? geo.index.array : Uint32Array.from({ length: n }, (_, i) => i), groups = new Map(), keys = ['body'];
      groups.set('body', []);
      for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t], b = ix[t + 1], c = ix[t + 2], x = (wp[a * 3] + wp[b * 3] + wp[c * 3]) / 3, y = (wp[a * 3 + 1] + wp[b * 3 + 1] + wp[c * 3 + 1]) / 3, z = (wp[a * 3 + 2] + wp[b * 3 + 2] + wp[c * 3 + 2]) / 3;
        let s = 0;
        if (S.panel) { const sum = fl[a] + fl[b] + fl[c]; s = sum >= 2 ? 1 : sum <= -2 ? -1 : 0; } else { const sg = x > 0 ? 1 : -1; if (sg * x > S.bnd(sg, y)) s = sg; }
        if (!s && RG[x > 0 ? 1 : -1]) { const sg = x > 0 ? 1 : -1, R = RG[sg]; if (y > R.yU && y < R.yN && Math.abs(x) > R.xU + (y - R.yU) * (R.xN - R.xU) / (R.yN - R.yU)) s = sg; }
        const hd = hoodDiff && HD?.[mi] && HD[mi][a] && HD[mi][b] && HD[mi][c], zn = hd ? null : zoneOf(x, y, z, s); let k = 'body';
        if (hd) k = 'hood|' + T.hoodCol.toLowerCase() + '|' + g.fabric;
        else if (zn) { const [col, fab] = zn; if (!(String(col).toLowerCase() === g.color.toLowerCase() && (fab === g.fabric || fab === 'self'))) k = String(col).toLowerCase() + '|' + fab; }
        if (!groups.has(k)) { groups.set(k, []); keys.push(k); }
        groups.get(k).push(a, b, c);
      }
      return { o, groups, keys };
    });
    // Pick on model: the same rules name the zone under a clicked face
    this.zonePick = (mi, a, b, c) => { const wp = S.W[mi], fl = S.flag[mi]; if (!wp) return 'body';
      if (HD?.[mi] && HD[mi][a] && HD[mi][b] && HD[mi][c]) return 'hood';
      const x = (wp[a * 3] + wp[b * 3] + wp[c * 3]) / 3, y = (wp[a * 3 + 1] + wp[b * 3 + 1] + wp[c * 3 + 1]) / 3, z = (wp[a * 3 + 2] + wp[b * 3 + 2] + wp[c * 3 + 2]) / 3;
      let s = 0; if (S.panel) { const sum = fl[a] + fl[b] + fl[c]; s = sum >= 2 ? 1 : sum <= -2 ? -1 : 0; } else { const sg = x > 0 ? 1 : -1; if (sg * x > S.bnd(sg, y)) s = sg; }
      if (!s && RG[x > 0 ? 1 : -1]) { const sg = x > 0 ? 1 : -1, R = RG[sg]; if (y > R.yU && y < R.yN && Math.abs(x) > R.xU + (y - R.yU) * (R.xN - R.xU) / (R.yN - R.yU)) s = sg; }
      const zn = zoneOf(x, y, z, s); return zn ? zn[2] : s ? (s > 0 ? 'sleeveL' : 'sleeveR') : 'body'; };
    // Colour is decided per fragment with the same rules (clean seams, stripes and hoops whatever the mesh density);
    // the triangle groups carry the fabric (bump, roughness, sheen) of each zone.
    const C = h => new THREE.Color(h), V3 = (v, k = 1) => v ? v.clone() : new THREE.Vector3(), ax = s => AX[s] || { root: new THREE.Vector3(), u: new THREE.Vector3(1, 0, 0), len: 0 };
    const tcOf = s => { const a = AX[s]; if (!a || !T.stripes) return 0; const tot = T.stripes * .07 + (T.stripes - 1) * .045; return T.stripePos === 'elbow' ? a.len * (T.long ? .52 : .5) : a.len - (T.long || g.cuffColor ? cuffH : 0) - .05 - tot / 2; };
    const U = { uZXT: { value: new THREE.Vector2(S.xT[0], S.xT[1]) }, uZSA: { value: S.yA }, uZSH: { value: S.hps }, uZSlvL: { value: C(slvCol(1)) }, uZSlvR: { value: C(slvCol(-1)) }, uZBody: { value: C(g.color) },
      uZRag: { value: T.raglan && RG[1] ? 1 : 0 }, uZRagP: { value: RG[1] ? new THREE.Vector4(RG[1].xU, RG[1].yU, RG[1].xN, RG[1].yN) : new THREE.Vector4() }, uZRagN: { value: RG[-1] ? new THREE.Vector4(RG[-1].xU, RG[-1].yU, RG[-1].xN, RG[-1].yN) : new THREE.Vector4() },
      uZRootL: { value: V3(ax(1).root) }, uZAxL: { value: V3(ax(1).u) }, uZLenL: { value: ax(1).len }, uZRootR: { value: V3(ax(-1).root) }, uZAxR: { value: V3(ax(-1).u) }, uZLenR: { value: ax(-1).len },
      uZCuffOn: { value: cuffOn ? 1 : 0 }, uZCuffH: { value: cuffH },
      uZHemL: { value: HEM[1] ? HEM[1].H.slice() : new Array(NB).fill(ax(1).len) }, uZHemR: { value: HEM[-1] ? HEM[-1].H.slice() : new Array(NB).fill(ax(-1).len) },
      uZE1L: { value: HEM[1] ? HEM[1].e1.clone() : new THREE.Vector3(1, 0, 0) }, uZE2L: { value: HEM[1] ? HEM[1].e2.clone() : new THREE.Vector3(0, 1, 0) }, uZE1R: { value: HEM[-1] ? HEM[-1].e1.clone() : new THREE.Vector3(1, 0, 0) }, uZE2R: { value: HEM[-1] ? HEM[-1].e2.clone() : new THREE.Vector3(0, 1, 0) }, uZCuffL: { value: C(T.cuffCol || slvCol(1)) }, uZCuffR: { value: C(T.cuffCol || slvCol(-1)) },
      uZStripeN: { value: T.stripes }, uZTcL: { value: tcOf(1) }, uZTcR: { value: tcOf(-1) }, uZStripe: { value: C(T.stripeCol) },
      uZHoop: { value: T.hoops === 'all' ? 2 : T.hoops ? 1 : 0 }, uZHoopW: { value: hw }, uZHoopCol: { value: C(T.hoopCol) }, uZHem0: { value: S.torsoHem },
      uZFleece: { value: T.fleece ? 1 : 0 }, uZHemH: { value: hemH }, uZHemCol: { value: C(T.hemCol) },
      uZVIOn: { value: VI ? 1 : 0 }, uZVI: { value: VI ? new THREE.Vector4(VI.yTop, VI.yApex, VI.xH, VI.zc) : new THREE.Vector4() },
      uZVNOn: { value: VN ? 1 : 0 }, uZVN: { value: VN ? new THREE.Vector4(VN.yTop, VN.yApex, VN.xH, VN.zc) : new THREE.Vector4() }, uZInside: { value: C(shade(g.color, -.62)) },
      uZTip: { value: T.tip }, uZTipCol: { value: C(T.tipCol) }, uZStitch: { value: g.stitchShow === 'off' ? 0 : 1 }, uZSide: { value: this.sideSeamZ(S) }, uZFelled: { value: T.shirt ? 1 : 0 }, uZPat: { value: patSurf(g) ? 1 : 0 }, uZThread: { value: C(threadOf(g)) },
      uZCollarOn: { value: L && band ? 1 : 0 }, uZClip: { value: 0 } /* polo / rugby: the body's neck is now tucked under the collar seat in geometry (tuckNeck), so nothing is cut here any more. Before: rim cut: off for stands (any cut keyed to the raw neckline holed the back once the body was smoothed or scooped). Negative = inner-only cut: on polo / rugby the body's own inner back neck rises inside the collar and showed through its front opening as a grey shelf; only what sits well inside the neck ring, above the neckline, round the sides and back, goes */, uZClipA: { value: OPEN_FRONT.includes(T.collar) ? .07 : ['polo', 'rugby'].includes(T.collar) ? 1.2 : 0 }, uZErase: { value: L && STAND_COLLARS.includes(T.collar) ? COLLAR_CLIP : 0 }, uZBackNeck: { value: L && [...STAND_COLLARS, 'polo', 'rugby'].includes(T.collar) ? new THREE.Vector4(1, L.maxY + .05, L.back.y - .42, .3) : new THREE.Vector4() } /* on, top, bottom, half width */, uZLoop: { value: L ? (band ? this.bandLoop(L) : L.pts.map(p => p.clone())) : Array.from({ length: 72 }, () => new THREE.Vector3()) }, uZRibH: { value: ribH }, uZCollar: { value: C(T.collarCol) }, uZLoopZc: { value: L ? L.zc : 0 }, uZLoopMin: { value: L ? L.minY : 0 } };
    const FRAG = `{
      vec3 P = vFP; float s = 0., zSeam = 9., zT = -1., zLen = 0., zNeckD = 9.;
      // collars built in geometry replace the body's neckline: its rib (top edge and inner face) is cut away inside them
      if (uZClip != 0.) { vec2 q = vec2(P.x, P.z - uZLoopZc); float brg = atan(q.x, q.y), fb = mod(brg / 6.2831853 * 72. + 72., 72.); int i0 = int(floor(fb)), i1 = i0 == 71 ? 0 : i0 + 1; float tb = fract(fb);
        vec3 la = uZLoop[i0], lb = uZLoop[i1]; float ly = mix(la.y, lb.y, tb), lr = mix(length(vec2(la.x, la.z - uZLoopZc)), length(vec2(lb.x, lb.z - uZLoopZc)), tb); // interpolated between bearings: no sawtooth
        float rq = length(q); // deep inside the neck (the inner face), only a sliver at the rim, so the chest under a collar is never holed
        if (abs(brg) > uZClipA && P.y > ly - .02 && rq < lr + uZClip) { if (uZClip > 0.) discard; vec3 gn = cross(dFdx(P), dFdy(P)); if (dot(gn.xz, q) < 0.) discard; } } // inner-only cut (uZClip < 0): only a surface seen from the neck side goes (gn faces the viewer), so the outside of the body is never holed // only what pokes above the neckline: below it is the body itself // only what pokes above the neckline: below it is the body itself (a deeper cut holed the back panel)
      #ifdef ZP_PANEL
      s = vZs > .5 ? 1. : vZs < -.5 ? -1. : 0.;
      #else
      float xt = P.x > 0. ? uZXT.x : uZXT.y, xb = xt + .02 - smoothstep(uZSA, uZSH, P.y) * .08; if (abs(P.x) > xb) s = P.x > 0. ? 1. : -1.;
      zSeam = abs(abs(P.x) - xb); // the armhole: where a contrast sleeve or hoops change at it, a stitched seam runs there (below)
      #endif
      if (s == 0. && uZRag > .5) { vec4 R = P.x > 0. ? uZRagP : uZRagN; if (P.y > R.y && P.y < R.w && abs(P.x) > R.x + (P.y - R.y) * (R.z - R.x) / (R.w - R.y)) s = P.x > 0. ? 1. : -1.; }
      vec3 zc = vec3(-1.); float zTipU = 0., zTipW = 0.; // tipping: position across the rib band (from its seam) and the band's width
      if (uZVNOn > .5 && s == 0. && P.z > uZVN.w && P.y > uZVN.y && P.y < uZVN.x + .02) { // V-neck: band inside the V's edges, the opening inside the band
        float hx = uZVN.z * (P.y - uZVN.y) / (uZVN.x - uZVN.y);
        if (abs(P.x) < hx) { float cs = (uZVN.x - uZVN.y) / length(vec2(uZVN.z, uZVN.x - uZVN.y)), dv = (hx - abs(P.x)) * cs;
          if (dv < uZRibH) { zc = uZCollar; zTipU = uZRibH - dv; zTipW = uZRibH; }
          else { zc = uZInside * (.55 + .45 * smoothstep(uZRibH * 2.6, uZRibH, dv)); } } } // the opening darkens away from the band: the inside back sits deeper
      if (zc.r < 0. && uZCollarOn > .5 && P.y > uZLoopMin - uZRibH - .02 && length(vec2(P.x, P.z - uZLoopZc)) < 1.) {
        float best = 9.; for (int i = 0; i < 72; i++) { vec3 a = uZLoop[i], u = uZLoop[i == 71 ? 0 : i + 1] - a; float t = clamp(dot(P - a, u) / max(dot(u, u), 1e-9), 0., 1.); best = min(best, length(P - a - u * t)); } zNeckD = best;
        int bi = int(mod(floor(atan(P.x, P.z - uZLoopZc) / 6.2831853 * 72. + .5) + 72., 72.));
        float fbb = mod(atan(P.x, P.z - uZLoopZc) / 6.2831853 * 72. + 72., 72.); int bj0 = int(floor(fbb)), bj1 = bj0 == 71 ? 0 : bj0 + 1; float lyb = mix(uZLoop[bj0].y, uZLoop[bj1].y, fract(fbb)); // interpolated: the bin's own height stepped the band's top edge
        if (P.y < lyb + .015 && best < uZRibH) { zc = uZCollar; // tipping only on the band's outer face: the rolled rib's inner face would show a second set
          if (length(vec2(P.x, P.z - uZLoopZc)) > length(vec2(uZLoop[bi].x, uZLoop[bi].z - uZLoopZc)) - .006) { zTipU = best; zTipW = uZRibH; } }
      }
      if (zc.r < 0. && uZVIOn > .5 && s == 0. && P.z > uZVI.w && P.y > uZVI.y && P.y < uZVI.x && abs(P.x) < uZVI.z * (P.y - uZVI.y) / (uZVI.x - uZVI.y)) zc = uZCollar;
      if (zc.r < 0. && s != 0.) {
        vec3 root = s > 0. ? uZRootL : uZRootR, ax = s > 0. ? uZAxL : uZAxR; float len = s > 0. ? uZLenL : uZLenR, tc = s > 0. ? uZTcL : uZTcR, t = dot(P - root, ax);
        { vec3 dp = P - root; float fh = mod((atan(dot(dp, s > 0. ? uZE2L : uZE2R), dot(dp, s > 0. ? uZE1L : uZE1R)) / 6.2831853 + 1.) * 32., 32.); int h0 = int(floor(fh)), h1 = h0 == 31 ? 0 : h0 + 1; float hf = fract(fh);
          t += (len - (s > 0. ? mix(uZHemL[h0], uZHemL[h1], hf) : mix(uZHemR[h0], uZHemR[h1], hf))) * smoothstep(len - 1., len - .35, t); } zT = t; zLen = len; // measured from the sleeve's own hem near the cuff
        if (len > 0. && uZCuffOn > .5 && t > len - uZCuffH) { zc = s > 0. ? uZCuffL : uZCuffR; zTipU = t - (len - uZCuffH); zTipW = uZCuffH; }
        else if (len > 0. && uZStripeN > .5) { float tot = uZStripeN * .07 + (uZStripeN - 1.) * .045, k = t - (tc - tot * .5); if (k > 0. && k < tot && mod(k, .115) < .07) zc = uZStripe; }
        if (zc.r < 0. && len > 0. && uZHoop > 1.5 && mod(floor((len - uZCuffOn * uZCuffH - t) / uZHoopW), 2.) > .5) zc = uZHoopCol; // counted up from the cuff: a full band meets it
        if (zc.r < 0.) zc = s > 0. ? uZSlvL : uZSlvR;
      }
      if (zc.r < 0. && s == 0.) { if (uZFleece > .5 && P.y < uZHem0 + uZHemH) { zc = uZHemCol; zTipU = P.y - uZHem0; zTipW = uZHemH; } else if (uZHoop > .5 && mod(floor((P.y - uZHem0) / uZHoopW), 2.) > .5) zc = uZHoopCol; }
      // tipping: knitted into the middle of each rib band, 3/16" stripes 1/4" apart (one stripe: 5/16"), edges antialiased
      if (uZTip > .5 && zTipW > 0. && zc.r >= 0.) { float k = abs(zTipU - zTipW * .5), e = uZTip > 1.5 ? abs(k - .024) - .0095 : k - .0155, aw = fwidth(zTipU) * .75 + 1e-5;
        zc = mix(zc, uZTipCol, 1. - smoothstep(-aw, aw, e)); }
      if (uZFixed > .5) {} else if (zc.r >= 0. && !(uZPat > .5 && distance(zc, uZBody) < .004)) { diffuseColor.rgb = zc; zSheen = mix(zc, vec3(1.), .3); } else if (zc.r < 0. && uZIsBody < .5 && uZPat < .5) { /* patterned body (plaid etc): the map carries the colour, a zone in the body colour keeps it */ diffuseColor.rgb = uZBody; zSheen = mix(uZBody, vec3(1.), .3); }
      // set-in armhole seam: a soft groove with a stitch row beside it, so hoops that don't line up across it read as a sewn
      // seam (as on a real hooped rugby), not a paint fault. Only where colour changes there: plain tees keep the mesh's own seams.
      if (uZFixed < .5 && uZRag < .5 && zSeam < .04 && (uZHoop > .5 || distance(uZSlvL, uZBody) > .02 || distance(uZSlvR, uZBody) > .02)) {
        // groove ~1/8" either side of the seam line; topstitch row 1/4" off it on the body side, 9 stitches per inch
        float gr = 1. - smoothstep(0., .014, zSeam), st = step(.45, fract(P.y * 9. * 10. + P.z * 40.)) * (1. - smoothstep(.002, .004, abs(zSeam - .025))) * (s == 0. ? 1. : 0.);
        diffuseColor.rgb *= 1. - .42 * gr * gr; diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .6, st); }
      // visible stitching (Kendrick, Dec 2026): coverstitch rows a real top carries, drawn per pixel in the thread colour, 9 stitches
      // per inch (1 unit = 10 in), each stitch a soft capsule with a shadow line under it so it reads as raised thread, not paint
      if (uZFixed < .5 && uZStitch > .5) { float aw = 1e-5, sw = .0021, st2 = 0., sh2 = 0.;
        // body hem: twin-needle coverstitch about 3/4" up (fleece: one row just above the rib seam)
        if (s == 0.) { float hy = uZFleece > .5 ? uZHem0 + uZHemH + .01 : uZHem0 + .075, dy = P.y - hy, r = uZFleece > .5 ? abs(dy) : min(abs(dy), abs(dy - .022));
          float u = (P.x + P.z) * 90., ph = fract(u); aw = fwidth(r) + 1e-5; float on = 1. - smoothstep(sw - aw, sw + aw, r), dash = smoothstep(.12, .22, ph) * (1. - smoothstep(.78, .88, ph)); st2 = max(st2, on * dash); sh2 = max(sh2, (1. - smoothstep(sw, sw * 2.4, r)) * (1. - dash)); }
        // sleeve hem (tee) or the cuff seam (rib cuff): twin needle / single row, measured along the arm from the real hem
        if (s != 0. && zLen > 0.) { float hy = uZCuffOn > .5 ? zLen - uZCuffH - .01 : zLen - .06, dy = zT - hy, r = uZCuffOn > .5 ? abs(dy) : min(abs(dy), abs(dy + .022));
          float u = dot(P, vec3(1.)) * 90., ph = fract(u); aw = fwidth(r) + 1e-5; float on = 1. - smoothstep(sw - aw, sw + aw, r), dash = smoothstep(.12, .22, ph) * (1. - smoothstep(.78, .88, ph)); st2 = max(st2, on * dash); sh2 = max(sh2, (1. - smoothstep(sw, sw * 2.4, r)) * (1. - dash)); }
        // neck: coverstitch 1/8" below the collar rib seam, round the whole neckline
        if (s == 0. && zNeckD < uZRibH + .04 && zNeckD > uZRibH) { float r = abs(zNeckD - uZRibH - .012), u = atan(P.x, P.z - uZLoopZc) * 30., ph = fract(u); aw = fwidth(r) + 1e-5;
          float on = 1. - smoothstep(sw - aw, sw + aw, r), dash = smoothstep(.12, .22, ph) * (1. - smoothstep(.78, .88, ph)); st2 = max(st2, on * dash); sh2 = max(sh2, (1. - smoothstep(sw, sw * 2.4, r)) * (1. - dash)); }
        // set-in armhole: topstitch 1/4" off the seam on the body side (raglan / panel models: the seam line is not known here)
        if (s == 0. && uZRag < .5 && zSeam < .04) { float r = abs(zSeam - .022), ph = fract(P.y * 90. + P.z * 40.); aw = fwidth(r) + 1e-5;
          float on = 1. - smoothstep(sw - aw, sw + aw, r), dash = smoothstep(.12, .22, ph) * (1. - smoothstep(.78, .88, ph)); st2 = max(st2, on * dash); sh2 = max(sh2, (1. - smoothstep(sw, sw * 2.4, r)) * (1. - dash)); }
        // side + shoulder seams: the plane where front meets back (found from the body's silhouette) cuts the torso down
        // both sides and over the shoulders: a pressed seam groove there; a shirt's felled seams also carry two rows
        float gs = 0.; if (s == 0. && zNeckD > uZRibH + .01) { float dz = abs(P.z - uZSide); aw = fwidth(dz) + 1e-5; gs = 1. - smoothstep(0., .013 + aw, dz);
          if (uZFelled > .5) { float r = abs(dz - .016), ph = fract((P.y + P.x) * 90.), on = 1. - smoothstep(sw - aw, sw + aw, r), dash = smoothstep(.12, .22, ph) * (1. - smoothstep(.78, .88, ph)); st2 = max(st2, on * dash); sh2 = max(sh2, (1. - smoothstep(sw, sw * 2.4, r)) * (1. - dash)); } }
        diffuseColor.rgb *= (1. - .22 * sh2) * (1. - .38 * gs * gs); diffuseColor.rgb = mix(diffuseColor.rgb, uZThread, st2 * .92); zStH = st2 - 1.6 * gs * gs; }
    }`;
    // sheen follows the colour picked above, per pixel: left to each triangle group's material it came from the group's
    // own colour, so along a hoop or stripe edge every triangle that straddled it showed as a lighter or darker tooth
    const SHEEN = '#include <lights_physical_fragment>\n#ifdef USE_SHEEN\nif (zSheen.r >= 0.) material.sheenColor = zSheen;\n#endif';
    const DECL = 'uniform vec2 uZXT; uniform float uZStitch, uZPat, uZSide, uZFelled; uniform vec3 uZThread; uniform float uZSA, uZSH, uZRag, uZLenL, uZLenR, uZCuffOn, uZCuffH, uZStripeN, uZTcL, uZTcR, uZHoop, uZHoopW, uZHem0, uZFleece, uZHemH, uZVIOn, uZCollarOn, uZClip, uZClipA, uZErase, uZRibH, uZLoopZc, uZLoopMin, uZIsBody, uZFixed, uZVNOn, uZTip; uniform vec3 uZInside, uZTipCol, uZSlvL, uZSlvR, uZBody, uZRootL, uZAxL, uZRootR, uZAxR, uZCuffL, uZCuffR, uZStripe, uZHoopCol, uZHemCol, uZCollar; uniform vec4 uZRagP, uZRagN, uZVI, uZVN, uZBackNeck; uniform vec3 uZLoop[72]; uniform float uZHemL[32], uZHemR[32]; uniform vec3 uZE1L, uZE2L, uZE1R, uZE2R; varying float vZs;';
    // stand collars: the body's own crew rib is baked into the model's normal map; inside a band round the neckline the
    // normal falls back to the plain surface (fading out at the band's edge), so the body reads as clean fabric up to the seam
    const NORM = `vec3 zNPre = normal;
      #include <normal_fragment_maps>
      if (uZErase > 0.) { vec2 q = vec2(vFP.x, vFP.z - uZLoopZc); float fb = mod(atan(q.x, q.y) / 6.2831853 * 72. + 72., 72.); int i0 = int(floor(fb)), i1 = i0 == 71 ? 0 : i0 + 1; float tb = fract(fb);
        vec3 la = uZLoop[i0], lb = uZLoop[i1]; float ly = mix(la.y, lb.y, tb), lr = mix(length(vec2(la.x, la.z - uZLoopZc)), length(vec2(lb.x, lb.z - uZLoopZc)), tb);
        float d = max(length(q) - lr, ly - vFP.y), m = 1. - smoothstep(uZErase * .7, uZErase, d);
        normal = normalize(mix(normal, zNPre, m * .9)); }
      // some models carry a label patch baked into the normal map at the outside back neck: under a built collar it
      // reads as torn marks, so the patch goes back to the plain surface (soft edges)
      if (uZBackNeck.x > 0. && vFP.z < uZLoopZc) { float bx = 1. - smoothstep(uZBackNeck.w * .75, uZBackNeck.w, abs(vFP.x)), by = smoothstep(uZBackNeck.z, uZBackNeck.z + .05, vFP.y) * (1. - smoothstep(uZBackNeck.y - .02, uZBackNeck.y, vFP.y));
        normal = normalize(mix(normal, zNPre, bx * by)); }
      // raised thread and seam grooves: zStH (set with the stitch rows above) perturbs the normal, ~0.6 mm of relief
      { float hh = zStH * .0024; vec2 dH = vec2(dFdx(hh), dFdy(hh)); vec3 vSx = dFdx(-vViewPosition), vSy = dFdy(-vViewPosition), R1 = cross(vSy, normal), R2 = cross(normal, vSx); float fD = dot(vSx, R1);
        if (abs(fD) > 1e-12) normal = normalize(abs(fD) * normal - sign(fD) * (dH.x * R1 + dH.y * R2)); }`;
    const zpatch = (m, body, fixed = false) => { // fixed: the material keeps its own colour (hood: the seam is the mesh's own)
      if (S.panel) m.defines = { ...(m.defines || {}), ZP_PANEL: '' };
      addPatch(m, 'zone' + (S.panel ? 'P' : ''), sh => {
        Object.assign(sh.uniforms, U, { uZIsBody: { value: body ? 1 : 0 }, uZFixed: { value: fixed ? 1 : 0 } });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vZs;\n#ifdef ZP_PANEL\nattribute float aZs;\n#endif').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#ifdef ZP_PANEL\nvZs = aZs;\n#else\nvZs = 0.;\n#endif');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DECL).replace('#include <map_fragment>', '#include <map_fragment>\nvec3 zSheen = vec3(-1.); float zStH = 0.;\n' + FRAG).replace('#include <normal_fragment_maps>', NORM).replace('#include <lights_physical_fragment>', SHEEN);
      });
    };
    // materials + regrouped index
    const own = this.zoneMats = [];
    plans.forEach(({ o, groups, keys }, mi) => {
      if (S.panel) o.geometry.setAttribute('aZs', new THREE.BufferAttribute(Float32Array.from(S.flag[mi]), 1));
      const base = o.material, mats = [base], order = []; zpatch(base, true);
      keys.forEach(k => { if (k === 'body') { order.push([0, groups.get(k)]); return; } const hood = k.startsWith('hood|'), [col, fab] = (hood ? k.slice(5) : k).split('|'); const m = this.zoneMat(o, col, fab, d); zpatch(m, false, hood); mats.push(m); order.push([mats.length - 1, groups.get(k)]); });
      if (keys.length === 1) return;
      const total = order.reduce((s, [, a]) => s + a.length, 0), arr = new Uint32Array(total); let at = 0;
      o.geometry.clearGroups(); order.forEach(([mi2, a]) => { if (!a.length) return; arr.set(a, at); o.geometry.addGroup(at, a.length, mi2); at += a.length; });
      o.geometry.setIndex(new THREE.BufferAttribute(arr, 1)); o.material = mats; own.push(...mats.slice(1));
    });
    return true;
  },
  // One zone's material: body fabric shader settings, its own colour and fabric, the model's baked folds kept.
  zoneMat(o, col, fab, d) {
    const g = d.garment, Z = this.zfx || {}, tf = TRIM_FABS[fab], f = tf ? (fab === 'twill' ? 'twill' : fab === 'self' ? g.fabric : 'jersey') : FABRICS[fab] ? fab : g.fabric, F = FABRICS[f] || FABRICS.jersey;
    // A zone in the body's own fabric (hoops, stripes, a recoloured sleeve, the V-insert) is built exactly like the body
    // material: colour is decided per pixel by the zone shader, so the only edge is the colour edge. (Built any other way,
    // e.g. a different bump strength, every triangle of the group showed as a light/dark facet along the band edges on
    // the coarse long-sleeve mesh.)
    const same = !tf?.rib && f === g.fabric;
    const m = this.fabricMat(col, f, false, 30, 18, same ? Z.surf || null : null);
    // rib trims: knitted wales with their loops (2x2 at ~4.5 mm a repeat, 1x1 finer), not a smooth corrugation
    if (tf?.rib) { m.bumpMap?.dispose(); m.bumpMap = TEX.ribKnit(); m.bumpScale = fab === 'rib2' ? 2 : 1.4; m.roughness = .95; m.sheen = .6; }
    fabricFX(m, { ...(Z.fx || {}), woven: !!F.weave, tile: tf?.rib ? (fab === 'rib2' ? 7 : 10) : (F.weave ? 7 : 5) * (F.k || 1), edge: Z.dis !== 'none' && !!o.geometry.attributes.aEdge });
    const b = Array.isArray(o.material) ? o.material[0] : o.material;
    if (b.normalMap) { m.normalMap = b.normalMap; m.normalScale = b.normalScale.clone(); m.bumpScale *= same ? .35 : .5; }
    if (b.aoMap) { m.aoMap = b.aoMap; m.aoMapIntensity = 1; }
    return m;
  },
  // Surface lookups from the mesh's own vertices: a front heightfield (z at x, y) for plackets and zips, and a top-down one
  // (y at x, z) for collar leaves. A raycast into a ~100k-triangle garment costs ~0.1 s; these are a few ms to build.
  // z of the side seams: the torso's widest points (its silhouette seen from the front), averaged over the body below the armhole
  sideSeamZ(S) { if (!S?.W) return 0; const b = [], y0 = S.torsoHem + .12, y1 = S.hps - .7; if (!(y1 > y0)) return 0; const NB = 12, mx = new Array(NB).fill(0), mz = new Array(NB).fill(0);
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) { if (fl[i]) continue; const y = wp[i * 3 + 1]; if (y < y0 || y > y1) continue; const k = Math.min(NB - 1, Math.floor((y - y0) / (y1 - y0) * NB)), ax = Math.abs(wp[i * 3]); if (ax > mx[k]) { mx[k] = ax; mz[k] = wp[i * 3 + 2]; } } });
    mz.forEach((z, k) => { if (mx[k] > 0) b.push(z); }); b.sort((a, c) => a - c); return b.length ? b[Math.floor(b.length / 2)] : 0; },
  surfGrids(S) {
    const zc = this.neck ? this.neck.zc : 0, y0 = (this.neck ? this.neck.minY : S.hps) - 1.4;
    const yLo = this._fullFront ? Math.min(y0, S.torsoHem - .05) : y0; // jacket fronts run to the hem: the chest field does too
    const F = { x0: -.6, y0: yLo, c: .01, nx: 120, ny: Math.ceil((y0 + 1.7 - yLo) / .01) }, Tg = { x0: -1.1, y0: zc - 1.1, c: .015, nx: 147, ny: 147 };
    F.a = new Float32Array(F.nx * F.ny).fill(-99); Tg.a = new Float32Array(Tg.nx * Tg.ny).fill(-99);
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) {
      if (fl[i]) continue; const x = wp[i * 3], y = wp[i * 3 + 1], z = wp[i * 3 + 2];
      let ix = Math.floor((x - F.x0) / F.c), iy = Math.floor((y - F.y0) / F.c); if (z > zc && ix >= 0 && ix < F.nx && iy >= 0 && iy < F.ny) { const k = iy * F.nx + ix; if (z > F.a[k]) F.a[k] = z; }
      ix = Math.floor((x - Tg.x0) / Tg.c); iy = Math.floor((z - Tg.y0) / Tg.c); if (ix >= 0 && ix < Tg.nx && iy >= 0 && iy < Tg.ny) { const k = iy * Tg.nx + ix; if (y > Tg.a[k]) Tg.a[k] = y; } } });
    // the chest field gets its gaps filled and two box-blur passes, then is read bilinearly: plackets and zips lie smooth
    for (let pass = 0; pass < 3; pass++) { const src = F.a.slice(); for (let j = 0; j < F.ny; j++) for (let i = 0; i < F.nx; i++) { let s = 0, n = 0, mx = -99; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const ii = i + u, jj = j + v; if (ii < 0 || jj < 0 || ii >= F.nx || jj >= F.ny) continue; const q = src[jj * F.nx + ii]; if (q > -99) { s += q; n++; mx = Math.max(mx, q); } } if (n) F.a[j * F.nx + i] = pass === 0 && src[j * F.nx + i] > -99 ? Math.max(src[j * F.nx + i], s / n) : s / n; } }
    F.smooth = true; this.grids = { F, Tg };
  },
  gridAt(G, u, v) {
    if (G.smooth) { const fx = (u - G.x0) / G.c - .5, fy = (v - G.y0) / G.c - .5, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, at = (a, b) => (a < 0 || b < 0 || a >= G.nx || b >= G.ny) ? -99 : G.a[b * G.nx + a];
      const q = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)]; if (q.every(x => x > -99)) return lerp(lerp(q[0], q[1], tx), lerp(q[2], q[3], tx), ty); }
    const i0 = Math.floor((u - G.x0) / G.c), j0 = Math.floor((v - G.y0) / G.c); for (let r = 0; r <= 4; r++) { let best = -99; for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) { if (i < 0 || j < 0 || i >= G.nx || j >= G.ny) continue; best = Math.max(best, G.a[j * G.nx + i]); } if (best > -99) return best; } return null; },
  // A smooth front strip for plackets and zips: z(y) is a least-squares cubic through the highest surface point of each
  // row across xs, lifted so no sample sits above it. Straight edges, and the body can't poke through.
  frontFit(xs, yTop, yBot) {
    const smp = []; for (let y = yBot; y <= yTop + 1e-6; y += .005) { let m = -99; xs.forEach(x => { const z = this.surfZ(x, y); if (z !== null) m = Math.max(m, z); }); if (m > -99) smp.push([(y - yBot) / Math.max(1e-6, yTop - yBot), m]); }
    if (smp.length < 4) return null;
    const A = Array.from({ length: 4 }, () => new Array(5).fill(0)); smp.forEach(([t, z]) => { const p = [1, t, t * t, t * t * t]; for (let r = 0; r < 4; r++) { for (let c = 0; c < 4; c++) A[r][c] += p[r] * p[c]; A[r][4] += p[r] * z; } });
    for (let c = 0; c < 4; c++) { let pv = c; for (let r = c + 1; r < 4; r++) if (Math.abs(A[r][c]) > Math.abs(A[pv][c])) pv = r; [A[c], A[pv]] = [A[pv], A[c]]; for (let r = 0; r < 4; r++) if (r !== c) { const f = A[r][c] / (A[c][c] || 1e-12); for (let k = c; k < 5; k++) A[r][k] -= f * A[c][k]; } }
    const k = A.map((r, i) => r[4] / (r[i] || 1e-12)), f = t => k[0] + k[1] * t + k[2] * t * t + k[3] * t * t * t, lift = Math.max(0, ...smp.map(([t, z]) => z - f(t)));
    return y => f((y - yBot) / Math.max(1e-6, yTop - yBot)) + lift;
  },
  // Long fronts (jacket zips and snap plackets run neck to hem): a smoothed per-row profile rather than one cubic, so the
  // line follows the chest, the stomach and the draw of the rib waistband. Smoothing is clamped up: never under a sample.
  frontProfile(xs, yTop, yBot, st = .01) {
    const ys = [], zs = []; for (let y = yTop; y >= yBot - 1e-6; y -= st) { let m = -99; xs.forEach(x => { const z = this.surfZ(x, y); if (z !== null) m = Math.max(m, z); }); if (m > -99) { ys.push(y); zs.push(m); } }
    if (ys.length < 4) return null;
    let sm = zs.slice(); for (let p = 0; p < 6; p++) sm = sm.map((_, i) => { let s = 0, w = 0; for (let j = -4; j <= 4; j++) { const k = clamp(i + j, 0, sm.length - 1), ww = 5 - Math.abs(j); s += sm[k] * ww; w += ww; } return Math.max(s / w, zs[i] - .0012); }); // .0012 = 0.3 mm of give: clamping hard to every sample left ridges
    return y => { if (y >= ys[0]) return sm[0]; for (let i = 0; i < ys.length - 1; i++) if (y >= ys[i + 1]) return lerp(sm[i], sm[i + 1], (ys[i] - y) / Math.max(1e-6, ys[i] - ys[i + 1])); return sm.at(-1); };
  },
  // The body's bottom edge at centre front (x), by bisecting raycasts from the front: a jacket's zip or placket stops
  // there. (torsoHem is the lowest point of the whole body, usually lower than the front hem.)
  frontHem(x = 0) {
    const rc = new THREE.Raycaster(), D = new THREE.Vector3(0, 0, -1), hit = y => { rc.set(new THREE.Vector3(x, y, 20), D); const h = rc.intersectObjects(this.modelMeshes, false)[0]; return !!h && h.point.z > .1; }; // front panel only: under the front hem the ray meets the back's inside
    let lo = (this.slv?.torsoHem ?? -1.4) - .05, hi = lo + .5; if (!hit(hi)) return lo + .05;
    for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (hit(m)) hi = m; else lo = m; }
    return hi;
  },
  // Front surface z at (x, y), for laying plackets and zips on the chest
  surfZ(x, y) { if (this.grids) { const z = this.gridAt(this.grids.F, x, y); if (z !== null) return z; } const h = new THREE.Raycaster(new THREE.Vector3(x, y, 20), new THREE.Vector3(0, 0, -1)).intersectObjects(this.modelMeshes, false)[0]; return h ? h.point.z : null; },
  // Body proximity for draping collars: every body vertex and triangle centre near the neck, bucketed in a 3D grid.
  // dist() is the distance to the nearest body sample, capped at `lim` (a 27-cell search when lim <= the cell size).
  // Exact: distances are to the triangles themselves (garment meshes can be low-poly with big faces, so nearest-vertex
  // distance would let a collar sink through). Triangles are bucketed by bounding box; a query checks 27 cells.
  bodyCloud() {
    if (this._bc) return this._bc;
    const S = this.slv, L = this.neck; if (!S || !L) return null;
    const c = .03, M = new Map(), K = (i, j, k) => ((i + 600) * 1200 + (j + 600)) * 1200 + (k + 600), T = [];
    S.W.forEach((wp, mi) => {
      const ix = this.modelMeshes[mi]?.geometry.index, n = ix ? ix.count : wp.length / 3, at = t => (ix ? ix.getX(t) : t) * 3;
      for (let t = 0; t < n; t += 3) {
        const a = at(t), b = at(t + 1), e = at(t + 2), v = [wp[a], wp[a + 1], wp[a + 2], wp[b], wp[b + 1], wp[b + 2], wp[e], wp[e + 1], wp[e + 2]];
        const y0 = Math.min(v[1], v[4], v[7]), y1 = Math.max(v[1], v[4], v[7]); if (y1 < L.minY - 1.3 || y0 > L.maxY + .3) continue;
        const x0 = Math.min(v[0], v[3], v[6]), x1 = Math.max(v[0], v[3], v[6]), z0 = Math.min(v[2], v[5], v[8]), z1 = Math.max(v[2], v[5], v[8]);
        if (Math.hypot(clamp(0, x0, x1), clamp(L.zc, z0, z1) - L.zc) > 1.7) continue;
        const id = T.length; T.push(v);
        for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(y0 / c); j <= Math.floor(y1 / c); j++) for (let k = Math.floor(z0 / c); k <= Math.floor(z1 / c); k++) { const key = K(i, j, k); let l = M.get(key); if (!l) M.set(key, l = []); l.push(id); }
      }
    });
    // closest point on a triangle (Ericson, Real-Time Collision Detection 5.1.5), squared distance
    const d2 = (v, px, py, pz) => {
      const abx = v[3] - v[0], aby = v[4] - v[1], abz = v[5] - v[2], acx = v[6] - v[0], acy = v[7] - v[1], acz = v[8] - v[2], apx = px - v[0], apy = py - v[1], apz = pz - v[2];
      const D = (x, y, z) => x * x + y * y + z * z;
      const d1 = abx * apx + aby * apy + abz * apz, e1 = acx * apx + acy * apy + acz * apz; if (d1 <= 0 && e1 <= 0) return D(apx, apy, apz);
      const bpx = px - v[3], bpy = py - v[4], bpz = pz - v[5], d3 = abx * bpx + aby * bpy + abz * bpz, e3 = acx * bpx + acy * bpy + acz * bpz; if (d3 >= 0 && e3 <= d3) return D(bpx, bpy, bpz);
      const vc = d1 * e3 - d3 * e1; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); return D(apx - abx * t, apy - aby * t, apz - abz * t); }
      const cpx = px - v[6], cpy = py - v[7], cpz = pz - v[8], d5 = abx * cpx + aby * cpy + abz * cpz, e5 = acx * cpx + acy * cpy + acz * cpz; if (e5 >= 0 && d5 <= e5) return D(cpx, cpy, cpz);
      const vb = d5 * e1 - d1 * e5; if (vb <= 0 && e1 >= 0 && e5 <= 0) { const t = e1 / (e1 - e5); return D(apx - acx * t, apy - acy * t, apz - acz * t); }
      const va = d3 * e5 - d5 * e3; if (va <= 0 && e3 - d3 >= 0 && d5 - e5 >= 0) { const t = (e3 - d3) / ((e3 - d3) + (d5 - e5)); return D(bpx - (v[6] - v[3]) * t, bpy - (v[7] - v[4]) * t, bpz - (v[8] - v[5]) * t); }
      const den = 1 / (va + vb + vc), s = vb * den, w = vc * den; return D(apx - abx * s - acx * w, apy - aby * s - acy * w, apz - abz * s - acz * w);
    };
    const seen = new Uint32Array(T.length); let stamp = 0;
    const dist = (x, y, z, lim = .03) => { const R = Math.ceil(lim / c), i0 = Math.floor(x / c), j0 = Math.floor(y / c), k0 = Math.floor(z / c); let b = lim * lim; stamp++;
      for (let i = i0 - R; i <= i0 + R; i++) for (let j = j0 - R; j <= j0 + R; j++) for (let k = k0 - R; k <= k0 + R; k++) { const l = M.get(K(i, j, k)); if (!l) continue; for (const id of l) { if (seen[id] === stamp) continue; seen[id] = stamp; const dd = d2(T[id], x, y, z); if (dd < b) b = dd; } }
      return Math.sqrt(b); };
    return this._bc = { dist, tris: T.length };
  },
  // Stand collars sit on the neckline seam, so the body's own crew rib (a modelled ridge on some meshes) has to go:
  // body vertices in a band round the neckline are Laplacian-smoothed (welded across UV seams, weight fading out at the
  // band's edge), on a clone of the geometry so the cached model is never touched. Normals are refreshed where it moved.
  smoothNeckBand(width = .22, iters = 40) {
    const L = this.neck, S = this.slv; if (!L || !S) return;
    const v = new THREE.Vector3(), N = L.N;
    const band = (x, y, z) => { const q = Math.atan2(x, z - L.zc), fb = ((q / (2 * Math.PI) * N) % N + N) % N, i0 = Math.floor(fb), i1 = (i0 + 1) % N, t = fb - i0, A = L.pts[i0], B = L.pts[i1];
      const ly = lerp(A.y, B.y, t), lr = lerp(Math.hypot(A.x, A.z - L.zc), Math.hypot(B.x, B.z - L.zc), t), r = Math.hypot(x, z - L.zc); if (r < lr - .03) return 0;
      const d = Math.max(r - lr, (ly - y) * 2.2); return d > width ? 0 : 1 - THREE.MathUtils.smoothstep(d, width * .7, width); }; // vertical drop counts double: where the chest falls away, the band stays on the shelf and never creases the chest
    this.modelMeshes.forEach((m, mi) => {
      const geo = m.geometry.clone(); m.geometry = geo; const P = geo.attributes.position, ix = geo.index, n = P.count, fl = S.flag[mi];
      m.updateMatrixWorld(true); const M = m.matrixWorld, inv = M.clone().invert(), W = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; }
      // weld by position so UV seams move together
      const key = new Map(), wid = new Int32Array(n); let nw = 0;
      for (let i = 0; i < n; i++) { const k = Math.round(W[i * 3] * 2e3) + ',' + Math.round(W[i * 3 + 1] * 2e3) + ',' + Math.round(W[i * 3 + 2] * 2e3); let w = key.get(k); if (w === undefined) key.set(k, w = nw++); wid[i] = w; }
      const pos = new Float32Array(nw * 3), wt = new Float32Array(nw), nb = Array.from({ length: nw }, () => new Set());
      for (let i = 0; i < n; i++) { const w = wid[i]; pos.set(W.subarray(i * 3, i * 3 + 3), w * 3); if (!fl[i]) wt[w] = Math.max(wt[w], band(W[i * 3], W[i * 3 + 1], W[i * 3 + 2])); }
      if (!wt.some(x => x > 0)) return;
      const tri = ix ? ix.count : n, at = t => wid[ix ? ix.getX(t) : t];
      for (let t = 0; t < tri; t += 3) { const a = at(t), b = at(t + 1), c = at(t + 2); nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b); }
      for (let it = 0; it < iters; it++) { const nxt = pos.slice(); for (let w = 0; w < nw; w++) { if (!wt[w] || !nb[w].size) continue; let sx = 0, sy = 0, sz = 0; nb[w].forEach(q => { sx += pos[q * 3]; sy += pos[q * 3 + 1]; sz += pos[q * 3 + 2]; }); const k = nb[w].size, f = (it % 2 ? -.58 : .55) * wt[w]; /* Taubin λ|μ: smooths without shrinking the neck inward */ nxt[w * 3] += (sx / k - pos[w * 3]) * f; nxt[w * 3 + 1] += (sy / k - pos[w * 3 + 1]) * f; nxt[w * 3 + 2] += (sz / k - pos[w * 3 + 2]) * f; } pos.set(nxt); }
      const moved = []; for (let i = 0; i < n; i++) { const w = wid[i]; if (!wt[w]) continue; v.set(pos[w * 3], pos[w * 3 + 1], pos[w * 3 + 2]); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; v.applyMatrix4(inv); P.setXYZ(i, v.x, v.y, v.z); moved.push(i); }
      S.W[mi] = W; P.needsUpdate = true;
      if (geo.attributes.normal && moved.length) { const old = geo.attributes.normal.array.slice(); geo.computeVertexNormals(); const nn = geo.attributes.normal, acc = new Float32Array(nw * 3);
        for (let i = 0; i < n; i++) { const w = wid[i]; acc[w * 3] += nn.getX(i); acc[w * 3 + 1] += nn.getY(i); acc[w * 3 + 2] += nn.getZ(i); }
        const out = old; moved.forEach(i => { const w = wid[i], l = Math.hypot(acc[w * 3], acc[w * 3 + 1], acc[w * 3 + 2]) || 1, b = wt[w]; for (let c = 0; c < 3; c++) out[i * 3 + c] = lerp(old[i * 3 + c], acc[w * 3 + c] / l, b); });
        nn.array.set(out); nn.needsUpdate = true; }
      geo.computeBoundingBox(); geo.computeBoundingSphere();
    });
  },
  // Polo / rugby: on most models the body's own crew neck doesn't match a collar seam. Its rib rises above the seat and
  // poked through the stand (dark shards through the front opening, a tooth at the side); its rolled inner layers hung
  // inside the ring as a crumpled flap; and across the back the neckline sits well below the seat, so the stand ran down
  // inside to meet it and the join showed as a sawtooth. A fragment cut only moved the jagged edge, so the body is
  // reshaped, the way a factory sews a collar onto a neckline:
  //  1. round the neck, body points above the seat go just under it (further in, lower still);
  //  2. across the back, the top of the back panel is eased up so its edge meets the seam (under the leaf, out of sight);
  //  3. the rib's inner layers (inside the ring, near the top) are dropped: every triangle that reaches in there goes,
  //     so what's left is the outer layer, whose edge sits under the stand and the back-neck tape.
  // The front opening, where the placket shows, is left alone. Smoothed first by smoothNeckBand; works on clones.
  tuckNeck(seat, T) {
    const L = this.neck, S = this.slv; if (!L || !S) return;
    const pw = T.placketW / 10; let a0 = .02; while (a0 < Math.PI / 2 && Math.abs(Math.sin(a0) * seat(a0)[1]) < pw / 2 + .002) a0 += .005;
    const v = new THREE.Vector3(), SM = THREE.MathUtils.smoothstep, NB = 72, bin = a => ((Math.round(a / (2 * Math.PI) * NB) % NB) + NB) % NB;
    const polar = (W, i) => { const x = W[i * 3], z = W[i * 3 + 2], a = Math.atan2(x, z - L.zc); return [a, Math.hypot(x, z - L.zc), seat(a)]; };
    const open = a => SM(Math.abs(a), a0 - .04, a0 + .3); // 0 in the front opening
    // 1. lower
    const Ws = S.W.map((W, mi) => { const fl = S.flag[mi], W2 = W.slice(), moved = new Set();
      for (let i = 0; i < W.length / 3; i++) { if (fl[i]) continue; const [a, r, [sy, sr]] = polar(W, i), w0 = open(a); if (!w0 || r > sr + .045) continue;
        const y = W[i * 3 + 1], cap = sy - .016 - Math.max(0, sr - r) * .8; if (y <= cap) continue;
        const w = w0 * (1 - SM(r, sr + .015, sr + .045)); if (w > 0) { W2[i * 3 + 1] = lerp(y, cap, w); moved.add(i); } }
      return { W2, moved }; });
    // 2. lift: per bearing, the outer neck edge's height; where it's under the seat, ease the panel's top up to it
    const rim = new Array(NB).fill(-9);
    Ws.forEach(({ W2 }, mi) => { const fl = S.flag[mi]; for (let i = 0; i < W2.length / 3; i++) { if (fl[i]) continue; const [a, r, [, sr]] = polar(W2, i); if (r < sr - .012 || r > sr + .05) continue; const b = bin(a); rim[b] = Math.max(rim[b], W2[i * 3 + 1]); } });
    { const f = rim.map((y, b) => y > -9 ? y : Math.max(rim[(b + 1) % NB], rim[(b + NB - 1) % NB])); for (let p = 0; p < 4; p++) f.forEach((_, b) => { const n = [-3, -2, -1, 0, 1, 2, 3].map(k => f[(b + k + NB) % NB]).filter(y => y > -9); rim[b] = n.length ? n.reduce((s, y) => s + y, 0) / n.length : -9; }); } // one smooth edge height round the neck: a per-bin max is noisy, and a noisy lift spiked
    const rimAt = a => { const f = ((a / (2 * Math.PI) * NB) % NB + NB) % NB, i = Math.floor(f) % NB, j = (i + 1) % NB; return rim[i] > -9 && rim[j] > -9 ? lerp(rim[i], rim[j], f - Math.floor(f)) : Math.max(rim[i], rim[j]); };
    Ws.forEach(({ W2, moved }, mi) => { const fl = S.flag[mi]; for (let i = 0; i < W2.length / 3; i++) { if (fl[i]) continue; const [a, r, [sy, sr]] = polar(W2, i), w0 = open(a); if (!w0 || r < sr - .03 || r > sr + .09) continue;
      const ry = rimAt(a), lift = (sy - .016) - ry; if (!(lift > .002) || ry < -8) continue; const y = W2[i * 3 + 1], dy = ry - y; if (dy < -.03 || dy > .17) continue;
      const w = w0 * (1 - SM(Math.max(0, dy), 0, .17)) * SM(r, sr - .03, sr - .008) * (1 - SM(r, sr + .05, sr + .09)); if (w > 0) { W2[i * 3 + 1] = Math.min(y + lift * w, sy - .016); moved.add(i); } } });
    // 2b. the shell's top edge, where it lies just inside the ring, eases out past the stand's base (which hangs .008-.02
    // outside the seat): there the stand and the neck tape cover it. Left inside, its coarse triangles showed in front of
    // them as dark shards on a hooped rugby. (After the lift, which is what brings some of these points up here.)
    Ws.forEach(({ W2, moved }, mi) => { const fl = S.flag[mi]; for (let i = 0; i < W2.length / 3; i++) { if (fl[i]) continue; const [a, r, [sy, sr]] = polar(W2, i), w0 = open(a), y = W2[i * 3 + 1]; if (!w0 || r >= sr + .016 || r < sr - .045 || y < sy - .09) continue;
      const w = w0 * SM(y, sy - .09, sy - .04) * (1 - SM(sr - r, .03, .045)), k = lerp(r, sr + .016, w) / (r || 1); if (w <= 0) continue;
      W2[i * 3] *= k; W2[i * 3 + 2] = L.zc + (W2[i * 3 + 2] - L.zc) * k; moved.add(i); } });
    // 3. cut the inner layers, write back, refresh normals. "Inner" means another body surface lies well outside it at the
    // same bearing and height: on a model whose neck is wider than the collar ring, the shell itself is inside the ring
    // and must stay (cutting it punched triangle holes in the back)
    // (cells are coarse, 5° x 5 cm, read with their neighbours: some models have a vertex only every 8 cm here)
    const NY = 7, shell = new Float32Array(NB * NY).fill(-1), row = (y, sy) => Math.floor((sy + .02 - y) / .05);
    Ws.forEach(({ W2 }, mi) => { const fl = S.flag[mi]; for (let i = 0; i < W2.length / 3; i++) { if (fl[i]) continue; const [a, r, [sy]] = polar(W2, i), j = row(W2[i * 3 + 1], sy), c = bin(a) * NY + j; if (j >= 0 && j < NY && r > shell[c]) shell[c] = r; } });
    const shellAt = (a, y, sy) => { const b = bin(a), j = row(y, sy); let mx = -1; for (let db = -1; db <= 1; db++) for (let dj = -1; dj <= 1; dj++) { const jj = j + dj; if (jj >= 0 && jj < NY) mx = Math.max(mx, shell[((b + db + NB) % NB) * NY + jj]); } return mx; };
    this.modelMeshes.forEach((m, mi) => {
      const fl = S.flag[mi], { W2, moved } = Ws[mi];
      const inside = k => { if (fl[k]) return false; const [a, r, [sy, sr]] = polar(W2, k), y = W2[k * 3 + 1]; if (Math.abs(a) < a0 + .1 || y <= sy - .24 || r >= sr - .018) return false;
        return r < shellAt(a, y, sy) - .04; };
      const ix0 = m.geometry.index?.array; let drop = 0; if (ix0) for (let t = 0; t < ix0.length; t += 3) if (inside(ix0[t]) || inside(ix0[t + 1]) || inside(ix0[t + 2])) drop++;
      if (!moved.size && !drop) return;
      const geo = m.geometry.clone(); m.geometry = geo; const P = geo.attributes.position; m.updateMatrixWorld(true); const inv = m.matrixWorld.clone().invert();
      if (drop) { const ix = geo.index.array, had = geo.groups.length > 0, grp = had ? geo.groups.map(g => ({ ...g })) : [{ start: 0, count: ix.length, materialIndex: 0 }], keep = [], ng = [], snap = new Set();
        grp.forEach(gp => { const s0 = keep.length; for (let t = gp.start; t < gp.start + gp.count; t += 3) { if (inside(ix[t]) || inside(ix[t + 1]) || inside(ix[t + 2])) continue; keep.push(ix[t], ix[t + 1], ix[t + 2]); } ng.push([s0, keep.length - s0, gp.materialIndex]); });
        geo.setIndex(keep); geo.clearGroups(); if (had) ng.forEach(([s, c, mt]) => { if (c) geo.addGroup(s, c, mt); });
      }
      moved.forEach(i => { v.set(W2[i * 3], W2[i * 3 + 1], W2[i * 3 + 2]).applyMatrix4(inv); P.setXYZ(i, v.x, v.y, v.z); });
      S.W[mi] = W2; P.needsUpdate = true;
      if (geo.attributes.normal && moved.size) { // fresh normals where it moved, averaged across UV seams (a seam twin sits at the same spot, so it moved too)
        const old = geo.attributes.normal.array.slice(); geo.computeVertexNormals(); const nn = geo.attributes.normal, acc = new Map(), key = i => Math.round(W2[i * 3] * 2e3) + ',' + Math.round(W2[i * 3 + 1] * 2e3) + ',' + Math.round(W2[i * 3 + 2] * 2e3);
        moved.forEach(i => { const k = key(i); let a = acc.get(k); if (!a) acc.set(k, a = [0, 0, 0]); a[0] += nn.getX(i); a[1] += nn.getY(i); a[2] += nn.getZ(i); });
        moved.forEach(i => { const a = acc.get(key(i)), l = Math.hypot(a[0], a[1], a[2]) || 1; old[i * 3] = a[0] / l; old[i * 3 + 1] = a[1] / l; old[i * 3 + 2] = a[2] / l; });
        nn.array.set(old); nn.needsUpdate = true; }
      geo.computeBoundingBox(); geo.computeBoundingSphere();
    });
  },
  // A collar leaf hung from its fold: a chain of links that falls beside the stand and swings out, link by link, only
  // as far as it must to clear the body. Each link may bend back toward vertical (it hugs a falling shoulder) but never
  // into the body. Returns the link angles, 0 = straight down, π/2 = straight out along the bearing.
  // `p0`: the first link opens at least this far (the fold's set); later links still fall back toward the body.
  drapeChain(B, n, o0, u0, lens, gap, p0 = 0) {
    const C = this._bc, phis = []; let o = o0, u = u0, ph = 0;
    const hit = (oo, uu) => C.dist(B.x + n.x * oo, B.y + uu, B.z + n.z * oo, gap) < gap;
    lens.forEach((l, k) => { let p = k ? Math.max(0, ph - .3) : p0; while (p < 2.3 && (hit(o + Math.sin(p) * l, u - Math.cos(p) * l) || hit(o + Math.sin(p) * l * .5, u - Math.cos(p) * l * .5))) p += .03; ph = p; phis.push(p); o += Math.sin(p) * l; u -= Math.cos(p) * l; });
    return phis;
  },
  // A collar leaf's outer edge is cut longer than the neckline, so it opens at the fold until its edge reaches a wider
  // circle (`need`, out along the bearing), then lies on the body. Smallest fold opening that reaches, then gravity.
  drapeLeaf(B, n, o0, u0, lens, gap, need) {
    const reach = ph => ph.reduce((s, p, k) => s + Math.sin(p) * lens[k], 0);
    let ph = this.drapeChain(B, n, o0, u0, lens, gap, 0); if (reach(ph) >= need) return ph;
    let lo = 0, hi = 1.45, best = this.drapeChain(B, n, o0, u0, lens, gap, hi); // reach grows with the fold opening: bisect
    for (let it = 0; it < 5; it++) { const mid = (lo + hi) / 2, m = this.drapeChain(B, n, o0, u0, lens, gap, mid); if (reach(m) >= need) { hi = mid; best = m; } else lo = mid; }
    return best;
  },
  // Per-bearing values made smooth and symmetric: rows[i] is mirrored by rows[n-1-i] (the bearings run a0 … 2π-a0),
  // `merge` decides the mirrored value (max = clear on both sides), then a triangle-weighted average along the neck.
  smoothRows(R, merge = Math.max, wrap = false, win = 4, passes = 3) {
    const n = R.length; R = R.map((r, i) => r.map((v, k) => merge(v, R[n - 1 - i][k])));
    for (let p = 0; p < passes; p++) R = R.map((r, i) => r.map((_, k) => { let s = 0, w = 0; for (let j = -win; j <= win; j++) { const ii = wrap ? (i + j + n) % n : clamp(i + j, 0, n - 1), ww = win + 1 - Math.abs(j); s += R[ii][k] * ww; w += ww; } return s / w; }));
    return R;
  },
  // Collars built in geometry on the smoothed neckline (L.P): each is one closed shell swept from a cross-section
  // profile, so there are no stacked surfaces to flicker. Profiles are (out, up) offsets from the neck edge.
  // Mock neck and quarter-zip stand follow the neckline curve; polo / rugby stand, fold, then drape a leaf onto the
  // shoulders (leaf points pushed up out of the body using the top-down heightfield); plackets are thick panels.
  // Full-zip hoodie: no neck loop on the hood block, so the zip's top is found on the body: walk up centre front from
  // the chest until the surface jumps back (the hood's opening), then the zip runs from there to the bottom of the rib.
  buildHoodZip(d) {
    const S = this.slv; if (!S || !this.modelMeshes?.length) return;
    this._fullFront = true; this.surfGrids(S); const V = THREE.Vector3, raw = y => { const h = new THREE.Raycaster(new V(0, y, 20), new V(0, 0, -1)).intersectObjects(this.modelMeshes, false)[0]; return h ? h.point.z : null; };
    let y = lerp(S.torsoHem, S.hps, .55), z = raw(y); if (z === null) return;
    // the smoothed chest field: centre front stays level with the panels either side until the neck opens (the hood's V)
    const sz = (x, yy) => this.surfZ(x, yy); for (let k = 0; k < 160; k++) { const yy = y + .01, c = sz(0, yy), l = sz(-.1, yy), r = sz(.1, yy); if (c === null || l === null || r === null || c < (l + r) / 2 - .03) break; y = yy; z = c; }
    this.buildZip(d, [new V(0, y - .012, z)]);
  },
  // V-stitch (a classic crewneck sweat, cf. the Dec 2026 references): a small 1×1 rib triangle set under the neck rib at
  // centre front, its two sides twin-needle topstitched. Laid on the body's own surface, found by rays straight back.
  buildVStitch(d, T) {
    const L = this.neck, g = d.garment, V = THREE.Vector3, mm = .003937; if (!this.modelMeshes?.length) return;
    const rc = new THREE.Raycaster(), zAt = (x, y) => { rc.set(new V(x, y, L.front.z + 1), new V(0, 0, -1)); const h = rc.intersectObjects(this.modelMeshes, false)[0]; return h ? h.point.z : null; };
    // the neck rib's lower seam at centre front: walk down from the neckline until the surface stops stepping (the rib sits proud)
    let y0 = this._ribFrontY != null ? this._ribFrontY + .003 : L.front.y - .02; if (this._ribFrontY == null) for (let y = L.front.y - .01; y > L.front.y - .14; y -= .004) { const za = zAt(0, y), zb = zAt(0, y - .006); if (za == null || zb == null) break; if (za - zb < .0012 && L.front.y - y > .035) { y0 = y; break; } }
    const W = .056, D = .125, R = 12, Cn = 8, pos = [], uv = [], idx = [];
    for (let r = 0; r <= R; r++) { const f = r / R, y = y0 + .004 - (D + .004) * f, hw = W * (1 - f) + .0015; for (let c = 0; c <= Cn; c++) { const x = -hw + 2 * hw * c / Cn, z = zAt(x, y); pos.push(x, y, (z ?? L.front.z) + .0016); uv.push(x * 4, y * 4); /* world-scaled like the collar sweep: the rib wales run at the collar's own pitch */ } }
    for (let r = 0; r < R; r++) for (let c = 0; c < Cn; c++) { const a = r * (Cn + 1) + c, b = a + 1, e = a + Cn + 1, f = e + 1; idx.push(a, e, b, b, e, f); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    const m = this.fabricMat(T.collarCol, TRIM_FABS[T.collarFab]?.rib ? 'jersey' : g.fabric, true, 18, 1.5); if (m.bumpMap) m.bumpScale *= 1.3; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
    const tri = this.add(geo, m, false); tri.userData.zone = 'collar'; tri.name = 'V-stitch';
    // twin-needle rows down both sides, 1/8" apart, 3 mm stitches, in the topstitch thread
    const thread = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() ? g.stitch : shade(T.collarCol, lum(T.collarCol) > .5 ? -.22 : .22), roughness: .85 });
    const st = new THREE.CapsuleGeometry(.3 * mm, 2.2 * mm, 2, 5), M = new THREE.Matrix4(), spots = [];
    [-1, 1].forEach(s => [.004, .0072].forEach(off => { const A = new V(s * (W + off), y0 + .002, 0), B = new V(0, y0 - D - off * 1.6, 0), n = Math.floor(A.distanceTo(B) / (3.4 * mm));
      for (let k = 0; k < n; k++) { const p = A.clone().lerp(B, (k + .5) / n), z = zAt(p.x, p.y); if (z == null) continue; p.z = z + .0034; const t = B.clone().sub(A).normalize(), nn = new V(0, 0, 1), xl = t.clone().cross(nn).normalize(); spots.push(M.clone().makeBasis(xl, t, nn).setPosition(p)); } }));
    const si = new THREE.InstancedMesh(st, thread, spots.length); spots.forEach((mx, i) => si.setMatrixAt(i, mx)); si.userData.zone = 'collar'; si.visible = g.stitchShow !== 'off'; this.root.add(si);
  },
  buildCollar(d) {
    this._ribFrontY = null; const L = this.neck, T = topSpec(d), g = d.garment; if (T.fullZip) { try { this.buildHoodZip(d); } catch (e) { console.error('[zip] hoodie', e); } return; } if (T.collar === 'crew' && L && this.modelMeshes?.length) { const n0 = this.root.children.length; try { this.buildCollarParts(d, L, T, g, null); } catch (e) { console.error('[collar] crew band', e); } this.root.children.slice(n0).forEach(m => { m.userData.zone ??= 'collar'; }); } if (T.vStitch && L) { try { this.buildVStitch(d, T); } catch (e) { console.error('[collar] v-stitch', e); } } if (!L || ['crew', 'vinsert', 'vneck', 'hood'].includes(T.collar)) return;
    this._fullFront = !!(T.jacket || T.shirt);
    if (STAND_COLLARS.includes(T.collar)) { this.smoothNeckBand(); this.surfGrids(this.slv); } // the chest lookups (zip, plackets) must see the smoothed body
    else if (T.collar === 'polo' || T.collar === 'rugby') { this.smoothNeckBand(.16, 30); this.surfGrids(this.slv); } // the body's rolled crew rib would crumple when tucked under the stand (tuckNeck)
    this._bc = null; let C = this.bodyCloud();
    // Seat line: the collar sits on the neck edge, and on some meshes the real edge across the back is on the inside and
    // higher than the outer neckline (L): use the higher of the two per bearing, mirrored and smoothed, or every collar scoops.
    const seatY = (() => { const N = 72, mx = new Array(N).fill(-9), mr = new Array(N).fill(0), S = this.slv;
      S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) { if (fl[i]) continue; const x = wp[i * 3], y = wp[i * 3 + 1], z = wp[i * 3 + 2], b = ((Math.round(Math.atan2(x, z - L.zc) / (2 * Math.PI) * N) % N) + N) % N, P = L.P(b / N * 2 * Math.PI), lr = Math.hypot(P.x, P.z - L.zc), r = Math.hypot(x, z - L.zc); if (r > lr - .08 && r < lr + .01 && y < P.y + .2 && y > mx[b]) { mx[b] = y; mr[b] = r; } } });
      // the seat is the rim's own top: height AND radius (the neck edge often rolls inward, so the rim sits higher and further in)
      // (radius stays on the outer neckline: the stand then covers the rim, and its lap bridges down onto the outside)
      let R = mx.map((y, b) => { const P = L.P(b / N * 2 * Math.PI), lr = Math.hypot(P.x, P.z - L.zc); return [Math.max(y, P.y), lr + .004]; });
      R = R.map((r, b) => { const m = R[(N - b) % N]; return [Math.max(r[0], m[0]), (r[1] + m[1]) / 2]; }); // mirror (bin b ↔ -b)
      R = this.smoothRows(R, p => p, true, 4, 3); // already mirrored: identity merge, circular smoothing
      // a collar is stiffer than a scooped back neckline: centre back sits at most ~0.6" below the side neck points, and
      // across the back the seam is one smooth curve shoulder to shoulder. (Taking the mesh's own rim there humped the
      // stand at centre back wherever the model's rolled neck edge rose, and every collar's back edge waved.)
      const side = (R[N / 4][0] + R[3 * N / 4][0]) / 2, drop = clamp(side - R[N / 2][0], 0, .06);
      R = R.map((r, b) => { const a = b / N * 2 * Math.PI; return Math.cos(a) < 0 ? [side - drop * Math.pow(1 - Math.abs(Math.sin(a)), 1.3), r[1]] : r; });
      R = this.smoothRows(R, p => p, true, 3, 2);
      return a => { const f = ((a / (2 * Math.PI) * N) % N + N) % N, i = Math.floor(f), t = f - i, A = R[i % N], B = R[(i + 1) % N]; return [lerp(A[0], B[0], t), lerp(A[1], B[1], t)]; }; })();
    this._seat = seatY;
    if (T.collar === 'polo' || T.collar === 'rugby') { this.tuckNeck(seatY, T); this._bc = null; C = this.bodyCloud(); } // the drape and the stand's landing must see the tucked body
    const Lp = L.P; L.P = a => { const [y, r] = seatY(a); return new THREE.Vector3(Math.sin(a) * r, y, L.zc + Math.cos(a) * r); }; // collars below read the seat line through L.P
    this.collarSeatBack = seatY(Math.PI)[0]; // the neck label goes under the collar seam, not through the collar
    const n0 = this.root.children.length;
    try { this.buildCollarParts(d, L, T, g, C); } finally { L.P = Lp; this.root.children.slice(n0).forEach(m => { m.userData.zone ??= 'collar'; }); } // Pick on model: a click on any collar part edits the collar
  },
  buildCollarParts(d, L, T, g, C) {
    const V = THREE.Vector3, Z = this.zfx || {}, out = a => new V(Math.sin(a), 0, Math.cos(a)), TAU = Math.PI * 2;
    const mat = (hex, fab, rx = 5, ry = 1.2) => {
      const tf = TRIM_FABS[fab], f = fab === 'twill' ? 'twill' : fab === 'self' ? g.fabric : FABRICS[fab] ? fab : 'jersey';
      let ps = T.shirt && String(hex).toLowerCase() === g.color.toLowerCase() ? patSurf(g) : null; // shirt collar in the body cloth: the plaid runs on
      if (ps) { const mp = ps.map.clone(); mp.repeat.multiplyScalar(.165 / 4); mp.needsUpdate = true; mp.userData.own = true; ps = { map: mp }; } // at the body's size: collar UVs run 4 per unit of arc, the body's ~0.165
      const m = this.fabricMat(hex, f, !!tf?.rib, rx, ry, ps); fabricFX(m, { ...(Z.fx || {}), woven: !!FABRICS[f]?.weave, uv: true, tile: 5 });
      m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; return m;
    };
    // sweep a 2D profile along the neckline angles `as` into a closed shell of thickness th
    // `shear`: collars lean forward with the neck (a neck isn't vertical): every point above the seat moves forward by
    // shear × its height, so the back of a stand leans in and the front leans out, as on a real wearer
    const sweep = (as, prof, th, m, shear = 0) => {
      const rows = as.map((a, ai) => {
        const B = L.P(a), n = out(a), P = prof(a, ai), side = new V(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(Math.sin(a) >= 0 ? 1 : -1); // away from centre front
        const pts = P.map(([o, u, , lat = 0]) => B.clone().addScaledVector(n, o).add(new V(0, u, shear * Math.max(0, u))).addScaledVector(side, lat)); // 4th value: sideways (collar points flare out toward the shoulder)
        // 2D normal of the profile (pointing to the inside of the fold / neck side), for the shell thickness
        const inn = pts.map((p, j) => { const A = pts[Math.max(0, j - 1)], C = pts[Math.min(pts.length - 1, j + 1)], tg = C.clone().sub(A); const side = tg.clone().cross(new V(Math.cos(a), 0, -Math.sin(a))).normalize(); return side; });
        return { pts, inn, tk: P.map(q => q[2]) };
      });
      const nA = rows.length, nP = rows[0].pts.length, pos = [], uv = [], idx = [];
      let acc = 0; const us = rows.map((r, i) => (i ? (acc += r.pts[0].distanceTo(rows[i - 1].pts[0])) : 0));
      const vs = rows[0].pts.map((p, j, A) => j ? A.slice(1, j + 1).reduce((s, q, k) => s + q.distanceTo(A[k]), 0) : 0);
      // a profile point's 3rd value thins the shell there (feathered skirt edge)
      [0, 1].forEach(side => rows.forEach((r, i) => r.pts.forEach((p, j) => { const q = side ? p.clone().addScaledVector(r.inn[j], th * (r.tk[j] ?? 1)) : p; pos.push(q.x, q.y, q.z); uv.push(us[i] * 4, vs[j] * 4); })));
      const id = (side, i, j) => side * nA * nP + i * nP + j;
      for (let i = 0; i < nA - 1; i++) for (let j = 0; j < nP - 1; j++) {
        idx.push(id(0, i, j), id(0, i + 1, j), id(0, i, j + 1), id(0, i, j + 1), id(0, i + 1, j), id(0, i + 1, j + 1));
        idx.push(id(1, i, j), id(1, i, j + 1), id(1, i + 1, j), id(1, i, j + 1), id(1, i + 1, j + 1), id(1, i + 1, j));
      }
      // Edges and ends get their own copies of the rim vertices: sharing them with the faces averaged a face normal with
      // an edge normal, which shaded every cut edge as a dark outline. Copies keep the faces smooth and the edges crisp.
      const dup = k => { pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); uv.push(uv[k * 2], uv[k * 2 + 1]); return pos.length / 3 - 1; };
      [0, nP - 1].forEach(j => { const e0 = rows.map((_, i) => dup(id(0, i, j))), e1 = rows.map((_, i) => dup(id(1, i, j)));
        for (let i = 0; i < nA - 1; i++) idx.push(e0[i], e1[i], e0[i + 1], e0[i + 1], e1[i], e1[i + 1]); }); // profile edges
      [0, nA - 1].forEach(i => { const c0 = rows[0].pts.map((_, j) => dup(id(0, i, j))), c1 = rows[0].pts.map((_, j) => dup(id(1, i, j)));
        for (let j = 0; j < nP - 1; j++) idx.push(c0[j], c0[j + 1], c1[j], c1[j], c0[j + 1], c1[j + 1]); }); // ends
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
      return this.add(geo, m, false); // no shadow-map shadow: at this scale it aliases into jagged marks; the AO pass gives the soft contact shade
    };
    const range = (a0, a1, n) => Array.from({ length: n + 1 }, (_, k) => a0 + (a1 - a0) * k / n);
    const halfOpen = w => { let a = .02; while (a < Math.PI / 2 && Math.abs(L.P(a).x) < w) a += .005; return a; }; // angle where the collar meets the placket / zip
    // Crew neck: the rib is built, not painted. The model's triangles are too coarse for a clean painted edge (the band
    // read wide, wavy and blurred), so a rib band is laid on the body: from a rolled top edge at the neckline, down the
    // surface for the rib height (POM L) on every bearing, then a coverstitch row just above its seam, as on the Dec 2026
    // crewneck references. Each profile is marched down the body inside its own radial plane (rays aimed in and down).
    if (T.collar === 'crew') {
      const ribH = (pomAt(d, 'L') || 1) / 10, up = new V(0, 1, 0), rc = new THREE.Raycaster(), as = range(Math.PI, Math.PI + TAU, 144), K = 9 /* seam at centre back, like a sewn rib */, step = ribH / K;
      const march = a => { const B = L.P(a), n = out(a), dirIn = n.clone().add(up).normalize(), pts = [B.clone()]; let P = B.clone(), dir = n.clone().multiplyScalar(.55).addScaledVector(up, -.85).normalize();
        for (let k = 0; k < K; k++) { const Q = P.clone().addScaledVector(dir, step); rc.set(Q.clone().addScaledVector(dirIn, .08), dirIn.clone().negate()); const h = rc.intersectObjects(this.modelMeshes, false)[0];
          const N2 = h && h.point.distanceTo(Q) < .06 ? h.point : Q; dir = N2.clone().sub(P).normalize(); P = N2; pts.push(P.clone()); }
        let pr = pts.map(q => [q.clone().sub(B).dot(n), q.y - B.y]); // bridge the model's own rib crease instead of dipping into it: keep the outer side of a light 1-2-1 smoothing
        for (let pass = 0; pass < 3; pass++) pr = pr.map((p, k) => k && k < pr.length - 1 ? [Math.max(p[0], (pr[k - 1][0] + 2 * p[0] + pr[k + 1][0]) / 4), (pr[k - 1][1] + 2 * p[1] + pr[k + 1][1]) / 4] : p);
        // the model's rolled rib can overhang the body: push each point out until nothing of the model lies outside it at that height
        pr = pr.map(([o, u]) => { rc.set(B.clone().addScaledVector(n, o + .12).add(new V(0, u, 0)), n.clone().negate()); const h = rc.intersectObjects(this.modelMeshes, false)[0]; const oh = h ? h.point.clone().sub(B).dot(n) : -9; return [Math.max(o, oh), u]; });        // inward of the neckline the model's own rolled rib keeps rising: measure its top (rays straight down) and carry the band over it
        const top = [-.034, -.024, -.015, -.007].map(o => { rc.set(new V(B.x + n.x * o, B.y + .12, B.z + n.z * o), new V(0, -1, 0)); const h = rc.intersectObjects(this.modelMeshes, false)[0], u = h ? h.point.y - B.y : null; return u != null && u < .03 && u > -.03 ? u : null; });
        let last = .004; const inner = top.map((u, j) => { const v = u == null ? last : u; last = v; return [[-.034, -.024, -.015, -.007][j], v + .0035]; });
        return [...inner, ...pr]; };
      let PR = as.map(march); PR = PR.map((r, i) => r.map((_, k) => { const m = PR[(as.length - 1 - i) % as.length][k]; return [(r[k][0] + m[0]) / 2, (r[k][1] + m[1]) / 2]; })); // mirrored left / right
      PR = this.smoothRows(PR.map(r => r.flat()), (a, b) => a, true, 3, 2).map(f => f.reduce((o, v, j) => (j % 2 ? o[o.length - 1].push(v) : o.push([v]), o), []));
      this._ribFrontY = L.P(0).y + PR[72].at(-1)[1]; // the V-stitch tucks in under the band's lower edge
      const LIFT = .003, prof = (a, i) => { const r = PR[i]; const NI = 4; /* folded rib: down the inside of the neck, over the model's own rib top, down the outside */ return [[r[0][0] - .006, r[0][1] - .03, .4], [r[0][0] - .003, r[0][1] - .008, .45], ...r.map(([o, u], k) => k < NI ? [o, u] : [o + LIFT * (k > NI ? 1 : .8), u + (k > NI ? LIFT * .9 : .0035)] /* lifted up as well as out: over the shoulders the surface lies nearly flat */), [r.at(-1)[0] - .0008, r.at(-1)[1] - .0018, .3]]; };
      const rm = mat(T.collarCol, TRIM_FABS[T.collarFab]?.rib ? T.collarFab : 'rib1', 18, 1.5); if (rm.bumpMap) rm.bumpScale *= 1.3; this.sweepCrew = true;
      sweep(as, prof, .0035, rm, 0).userData.zone = 'collar';
      // coverstitch: two rows a hair above the seam, tonal unless a stitch colour is picked
      const th = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() ? g.stitch : shade(T.collarCol, lum(T.collarCol) > .5 ? -.18 : .2), roughness: .85 }), sg = new THREE.CapsuleGeometry(.0011, .0078, 2, 5), Mx = new THREE.Matrix4(), spots = [];
      [K + 4 - 1.4, K + 4 - 2.1].forEach(kf => { const pt = (a, i) => { const r = PR[i], k0 = Math.floor(kf), f = kf - k0, o = lerp(r[k0][0], r[k0 + 1][0], f), u = lerp(r[k0][1], r[k0 + 1][1], f); return L.P(a).addScaledVector(out(a), o + LIFT + .0035 + .0016).add(new V(0, u + LIFT * .9 + .0025, 0)); }; // on the band's lifted outer face
        const cv = new THREE.CatmullRomCurve3(as.slice(0, -1).map(pt), true), n = Math.floor(cv.getLength() / .0126);
        for (let k = 0; k < n; k++) { const p = cv.getPointAt((k + .5) / n), tg = cv.getTangentAt((k + .5) / n), nn = new V(p.x, 0, p.z - L.zc).normalize(), xl = tg.clone().cross(nn).normalize(); spots.push(Mx.clone().makeBasis(xl, tg, xl.clone().cross(tg)).setPosition(p)); } });
      const si = new THREE.InstancedMesh(sg, th, spots.length); spots.forEach((m2, i) => si.setMatrixAt(i, m2)); si.userData.zone = 'collar'; si.visible = g.stitchShow !== 'off'; this.root.add(si);
      return;
    }
    if (STAND_COLLARS.includes(T.collar)) {
      const h = T.standH / 10, zip = OPEN_FRONT.includes(T.collar), a0 = zip ? (T.collar === 'varsity' ? .004 : halfOpen(.0135)) : 0, as = zip ? range(a0, TAU - a0, 120) : range(Math.PI, Math.PI + TAU, 120); // a mock's one seam sits at centre back, like the real thing
      // a cut stand collar: its own height on every bearing (a little lower at the front), tapered in toward the neck,
      // softly rippled round the back, finished in a rolled double edge. Below the neck edge a skirt laps over the
      // body's neck rib and is laid on the body, so the crew rib never shows under the stand.
      // top edge: one smooth line tilting down from the back to the front (a neckline's own dips must not show through)
      // On a scooped back (the tee's centre back sits ~0.6" under the side neck) a line started from the CB seat fell under
      // the h×.6 floor just off centre back, and the hard max cut a V into the top edge there. The back of the line now
      // starts no lower than the side neck level (the collar is cut taller at CB, as a real one is), and the floor blends in.
      const sideY = (L.P(Math.PI / 2).y + L.P(Math.PI * 1.5).y) / 2, yB = Math.max(L.P(Math.PI).y + h, sideY + h * .8), yF = L.P(0).y + h * .78;
      const smax = (x, y, k = .02) => (x + y + Math.sqrt((x - y) * (x - y) + k * k)) / 2, hA = a => smax(h * .6, lerp(yB, yF, (1 + Math.cos(a)) / 2) - L.P(a).y);
      const base = a => { const fr = Math.max(0, Math.cos(a)), lean = -.006 * (1 - fr * (zip ? 1 : .35)), H = hA(a); // most of the lean now comes from the forward tilt (STAND_SHEAR)
        const crease = u => .0011 * Math.sin(11 * a + 1.3 * Math.sin(3 * a)) * (1 - fr * .7) * THREE.MathUtils.smoothstep(u, H * .2, H); // soft vertical creases, stronger up top and round the back (kept faint: at .0026 the back read as crinkled card)
        // the stand grows out of the (smoothed) body: its base runs down to just under the surface (however far below the
        // seat that is on this bearing), so the seam reads as one clean line with no gap
        const sv = skirtAt(a); // the seam allowance lies on the body a hair proud, then rolls under (~1 mm radius) in one clean line
        return [[SO[0] + .0036, sv[0] - .007, .25], [SO[0] + .0031, sv[0] - .0012, .25], [SO[0] + .0019, sv[0] + LIFT * .7, .28], ...SO.map((o, k) => [o, sv[k] + LIFT, .3]), [.011, 0], [.005 + lean * .25 + crease(H * .3), H * .3], [lean * .65 + crease(H * .66), H * .66], [lean * .95 + crease(H * .93), H * .93], [lean + .004 + crease(H), H + .005], [lean + .011 + crease(H), H + .001]]; };
      // The skirt (the collar's seam allowance, lapped over the body's neck rim) follows the body's own surface out to
      // 6.6 mm, 0.25 mm proud, then rolls under it steeply, so the seam reads as one clean line at every angle. (A straight
      // skirt cut into the body at a grazing angle: the intersection wandered over the body's facets as a stair-stepped edge.)
      // Surface heights below the seat, per bearing and offset, by sphere-tracing straight down against the body cloud
      // (exact point-to-triangle distance, so each step is safe and the trace lands on the surface to half a millimetre).
      const SO = [.026, .021, .017], LIFT = .001; // units of 10 in: .026 = 6.6 mm, .001 = 0.25 mm
      const surfAt = (a, o) => { if (!C) return null; const B = L.P(a), n = out(a), x = B.x + n.x * o, z = B.z + n.z * o; let u = .03;
        for (let k = 0; k < 120 && u > -.14; k++) { const dd = C.dist(x, B.y + u, z, .02); if (dd < .0005) return u - dd; u -= dd >= .02 ? .015 : Math.max(dd * .85, .0004); }
        return null; };
      let sk = as.map(a => { const r = SO.map(o => surfAt(a, o));
        for (let k = SO.length - 1; k >= 0; k--) if (r[k] === null) r[k] = k < SO.length - 1 ? r[k + 1] - (SO[k] - SO[k + 1]) * .4 : -.006; // no body found: carry the slope on
        return r.map(u => clamp(u, -.14, .04)); }); // the body can rise above the seam (round the side neck): the skirt rises with it
      sk = this.smoothRows(sk, Math.max, !zip, 2, 2); // mirrored: the higher of the two sides, so the skirt clears both; light smoothing keeps it on the surface
      const skirtAt = a => { const f = clamp((a - as[0]) / (as.at(-1) - as[0]), 0, 1) * (as.length - 1), i = Math.min(as.length - 2, Math.floor(f)), t = f - i; return sk[i].map((u, k) => lerp(u, sk[i + 1][k], t)); };
      const prof = (a, i) => base(a);
      const circ = as.reduce((s, a, i) => i ? s + L.P(a).distanceTo(L.P(as[i - 1])) : 0, 0), pb = base(Math.PI), plen = pb.reduce((s, q, i) => i ? s + Math.hypot(q[0] - pb[i - 1][0], q[1] - pb[i - 1][1]) : 0, 0);
      const cm = mat(T.collarCol, T.collarFab, TRIM_FABS[T.collarFab]?.rib ? 18 : circ / .2, TRIM_FABS[T.collarFab]?.rib ? 1.5 : plen / .2); if (cm.bumpMap) cm.bumpScale *= 1.3; // self fabric tiled like the body (a 2 in tile), so the stitches match across the seam
      const SH = STAND_SHEAR; sweep(as, prof, .011, cm, SH);
      // the stand's outer face at height u on bearing a (offset out from the seat), for stitches and knitted-in stripes
      const oAt = (a, u) => { const pr = base(a); let o = pr[0][0]; for (let j = 1; j < pr.length; j++) if (pr[j][1] >= u) { const [o0, u0] = pr[j - 1], [o1, u1] = pr[j]; o = lerp(o0, o1, clamp((u - u0) / Math.max(1e-6, u1 - u0), 0, 1)); break; } return o; };
      if (T.jacket && T.tip) { // jacket rib collars: the tipping is knitted into the rib, one or two bands just under the top edge
        const bands = T.tip === 2 ? [[.55, .63], [.72, .8]] : [[.6, .74]], tm = mat(T.tipCol, T.collarFab, 18, 1.5); if (tm.bumpMap) tm.bumpScale *= 1.3;
        bands.forEach(([f0, f1]) => sweep(as, a => { const H = hA(a); return [0, .25, .5, .75, 1].map(k => { const u = H * lerp(f0, f1, k); return [oAt(a, u) + .0009, u]; }); }, .0007, tm, SH).userData.zone = 'collar');
      }
      if (!T.jacket) { // edge-stitch round the stand (cut collars only: a knitted rib collar has a folded edge, no stitch line), 6 mm under the top edge: 3 mm stitches in a tonal thread
        const pt = a => { const pr = base(a), H = hA(a), u = H - .024; let o = pr[0][0]; for (let j = 1; j < pr.length; j++) if (pr[j][1] >= u) { const [o0, u0] = pr[j - 1], [o1, u1] = pr[j]; o = lerp(o0, o1, clamp((u - u0) / Math.max(1e-6, u1 - u0), 0, 1)); break; }
          return L.P(a).addScaledVector(out(a), o + .0013).add(new V(0, u, SH * u)); };
        const cv = new THREE.CatmullRomCurve3(as.filter((_, i) => i % 2 === 0).map(pt)), Ln = cv.getLength(), n = Math.floor(Ln / .0126), M = new THREE.Matrix4(), sg = new THREE.CapsuleGeometry(.00125, .0087, 2, 5);
        const th = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() ? g.stitch : shade(T.collarCol, lum(T.collarCol) > .5 ? -.1 : .14), roughness: .85 }), si = new THREE.InstancedMesh(sg, th, n);
        for (let k = 0; k < n; k++) { const u = (k + .5) / n, p = cv.getPointAt(u), t = cv.getTangentAt(u), nn = new V(p.x, 0, p.z - L.zc).normalize(), xl = t.clone().cross(nn).normalize(); si.setMatrixAt(k, M.makeBasis(xl, t, xl.clone().cross(t)).setPosition(p)); }
        si.userData.zone = 'collar'; this.root.add(si); }
      if (zip) { // the zip runs down the stand's own front edge, over the skirt, then on down the chest: one continuous line
        const i0 = 0, i1 = as.length - 1, pr0 = prof(as[i0], i0), pr1 = prof(as[i1], i1), B0 = L.P(as[i0]), B1 = L.P(as[i1]), n0 = out(as[i0]), n1 = out(as[i1]);
        const line = pr0.slice(3, -1).map(([o, u], j) => { const p = B0.clone().addScaledVector(n0, o).add(new V(0, u, SH * Math.max(0, u))), q = B1.clone().addScaledVector(n1, pr1[j + 3][0]).add(new V(0, pr1[j + 3][1], SH * Math.max(0, pr1[j + 3][1]))); return p.lerp(q, .5); }).reverse();
        if (T.collar === 'varsity') this.buildSnapFront(d, line); else this.buildZip(d, line);
      }
      return;
    }
    // polo / rugby / henley: the placket, a thick panel down the centre front
    // shirts: the placket runs to the hem, so its surface comes from the per-row front profile, not one cubic over the chest
    // knit polo / rugby: the placket runs on up through the collar stand, so the stand's two ends close onto it (below the neckline only, a dark gap showed the inside back neck between them)
    const pw = T.placketW / 10, yTop0 = L.front.y + .004, ext = !T.shirt && (T.collar === 'polo' || T.collar === 'rugby') ? T.standH / 10 * .85 : 0, yTop = yTop0 + ext, yHem = T.shirt && this.modelMeshes?.length ? this.frontHem(0) + .012 : null, pl = yHem != null ? yTop - yHem : T.placketLen / 10 + ext, yBot = yTop - pl;
    {
      const cols = 6, rowsN = Math.max(8, Math.round(pl / .015)), top = [], zf0 = (T.shirt ? this.frontProfile : this.frontFit).call(this, [-pw / 2 - .01, -pw / 4, 0, pw / 4, pw / 2 + .01], yTop0, yBot), zf = zf0 && (y => y > yTop0 ? zf0(yTop0) + FOLD_SHEAR * (y - yTop0) : zf0(y)); // above the neckline: up the stand, leaning with it
      if (zf) for (let r = 0; r <= rowsN; r++) for (let c = 0; c <= cols; c++) { const x = -pw / 2 + c * pw / cols, y = yTop - r * pl / rowsN; top.push(new V(x, y, zf(y) + .006 - (x / pw) ** 2 * .004)); }
      if (zf) {
        // body UV ≈ linear in world x / y over the centre front (fitted from the model's own vertices; ~0.003 residual on the longsleeve block)
        const UVF = (() => { const rows = [], v = new V(); (this.modelMeshes || []).forEach(m => { const ga = m.geometry, Pp = ga.attributes.position, Uu = ga.attributes.uv; if (!Uu) return; m.updateMatrixWorld(true); for (let i = 0; i < Pp.count; i += 3) { v.fromBufferAttribute(Pp, i).applyMatrix4(m.matrixWorld); if (v.z > .1 && Math.abs(v.x) < .25 && v.y < yTop && v.y > yBot) rows.push([v.x, v.y, Uu.getX(i), Uu.getY(i)]); } });
          const lin = (xi, ui) => { const n = rows.length; let sx = 0, su = 0, sxx = 0, sxu = 0; rows.forEach(r => { sx += r[xi]; su += r[ui]; sxx += r[xi] * r[xi]; sxu += r[xi] * r[ui]; }); const a = (n * sxu - sx * su) / (n * sxx - sx * sx); return [a, (su - a * sx) / n]; };
          if (rows.length < 6) return { a: .15, b: .5, c: .18, e: .5 }; const [a, b] = lin(0, 2), [c, e] = lin(1, 3); return { a, b, c, e }; })();
        const pos = [], uv = [], idx = [], W = cols + 1, n = top.length;
        [0, 1].forEach(s => top.forEach((p, k) => { pos.push(p.x, p.y, p.z - s * .006); if (T.shirt) uv.push(UVF.a * p.x + UVF.b, UVF.c * p.y + UVF.e); /* shirt: the body's own UV mapping at centre front, so the plaid runs on across the placket at the same size and phase */ else uv.push((k % W) / cols, Math.floor(k / W) / rowsN * pl * 4); }));
        for (let r = 0; r < rowsN; r++) for (let c = 0; c < cols; c++) { const a = r * W + c, b = a + 1, e = a + W, f = e + 1; idx.push(a, e, b, b, e, f); }
        const edge = [...Array(W).keys(), ...Array.from({ length: rowsN }, (_, r) => (r + 1) * W + cols), ...Array.from({ length: cols }, (_, c) => rowsN * W + cols - 1 - c), ...Array.from({ length: rowsN }, (_, r) => (rowsN - 1 - r) * W)];
        for (let k = 0; k < edge.length - 1; k++) { const a = edge[k], b = edge[k + 1]; idx.push(a, b, a + n, a + n, b, b + n); }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
        this.add(geo, T.shirt ? (() => { const m = this.fabricMat(T.placketCol, g.fabric, false, 30, 18, T.placketCol.toLowerCase() === g.color.toLowerCase() ? patSurf(g) : null); if (this.zfx?.fx) fabricFX(m, { ...this.zfx.fx, edge: false }); m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; return m; })() /* world-mapped like the body: a plaid runs on across the placket */ : mat(T.placketCol, T.collar === 'rugby' ? 'twill' : 'self', 2, 2)).userData.zone = 'placket';
        const st = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() ? g.stitch : shade(T.placketCol, lum(T.placketCol) > .5 ? -.3 : .3), roughness: .8 });
        const zAt = (x, y) => zf(y) + .0065 - (x / pw) ** 2 * .004, line = P => this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P), 40, .0009, 4, false), st, false);
        [-1, 1].forEach(s => { const x = s * (pw / 2 - .007); line(Array.from({ length: 13 }, (_, k) => { const y = yTop - .004 - k * (pl - .012) / 12; return new V(x, y, zAt(x, y)); })); });
        line(Array.from({ length: 7 }, (_, k) => { const x = -pw / 2 + .007 + k * (pw - .014) / 6, y = yBot + .008; return new V(x, y, zAt(x, y)); }));
        const bt = TEX.canvas(128, 128, x => { x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 128); x.strokeStyle = 'rgba(0,0,0,.3)'; x.lineWidth = 9; x.beginPath(); x.arc(64, 64, 52, 0, 7); x.stroke(); x.fillStyle = 'rgba(0,0,0,.7)'; (T.collar === 'rugby' ? [[50, 64], [78, 64]] : [[50, 50], [78, 50], [50, 78], [78, 78]]).forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 7, 0, 7); x.fill(); }); });
        const btex = new THREE.CanvasTexture(bt); btex.colorSpace = THREE.SRGBColorSpace; btex.userData.own = true;
        const rub = T.collar === 'rugby', bc = new THREE.MeshPhysicalMaterial({ color: T.btn, roughness: rub ? .75 : .25, clearcoat: rub ? 0 : .6 }), bf = new THREE.MeshPhysicalMaterial({ color: T.btn, map: btex, roughness: rub ? .75 : .25, clearcoat: rub ? 0 : .6 });
        const br = rub ? .028 : .022;
        for (let k = 0; k < T.buttons; k++) { const y = yTop0 - .03 - (pl - ext - .06) * k / Math.max(1, T.buttons - 1) * (T.buttons > 1 ? .9 : 0), z = zf(y) + .002; const geo = new THREE.CylinderGeometry(br, br * .96, .006, 28); geo.rotateX(Math.PI / 2); this.add(geo, [bc, bf, bc]).position.set(0, y, z + .011); }
      }
    }
    if (T.collar === 'henley') return;
    // polo / rugby collar: stand → rounded fold → leaf. The leaf is hung from the fold and draped onto the body (a
    // gravity chain against the body's own surface), so it lies on the shoulders and back and down along the chest at
    // the points. Link angles are mirrored and smoothed round the neck: both sides match and the edge runs clean.
    // sizes come from the tech pack (CL1 stand, CL2 point, CL3 leaf at CB), so an edited POM row reshapes the 3D collar
    const rug = T.collar === 'rugby', spec = (c, def, lo, hi) => { const v = pomAt(d, c); return clamp(v > 0 ? v : def, lo, hi) / 10; };
    const hs = spec('CL1', T.standH, .6, 1.6), lw0 = spec('CL3', rug ? 2.5 : 2.25, 1.5, 3.5), pt = spec('CL2', rug ? 3 : 2.75, 2, 4), a0 = halfOpen(pw / 2 + .002);
    const as = range(a0, TAU - a0, 140), rf = .008, gap = .013, NS = 8; // rf: fold radius, a tight knit fold (about 5 mm outside), not a rolled tube
    const tipOf = a => Math.pow(clamp((Math.cos(a) - Math.cos(a0 + .6)) / (Math.cos(a0) - Math.cos(a0 + .6)), 0, 1), 2); // 0 round the back → 1 at the collar points
    // the stand's base is sewn to the body: march down just outside the seat until the body is met, then bury the base
    // under its surface. At centre back the seat sits above the body's own neckline, and a fixed-depth base hung in the
    // air there, showing as a pale tab under the leaf.
    let land = as.map(a => { const B = L.P(a), n = out(a); let u = 0; if (C) while (u > -.16 && C.dist(B.x + n.x * .014, B.y + u, B.z + n.z * .014, .004) >= .004) u -= .002; return [u > -.16 ? u : -.1]; });
    land = this.smoothRows(land, Math.min, false, 4, 3); // mirrored: the deeper side wins, so neither side shows a gap
    const landAt = new Map(as.map((a, i) => [a, clamp(land[i][0], -.16, -.02)]));
    const hug = rug || T.shirt ? 0 : .007; // a knit polo collar hugs the neck: its stand leans in toward the top (a cut rugby / shirt stand stays upright)
    const stand = a => { const fr = Math.max(0, Math.cos(a)), ub = landAt.get(a) ?? -.1; return [[.02, ub - .015], [.012, ub * .5], [.008, 0], [.002 - hug * .4, hs * .5], [-.003 * (1 - fr) - hug, hs]]; };
    const fold = a => { const s = stand(a), [o, u] = s[s.length - 1]; return [1, 2, 3, 4].map(k => { const t = Math.PI * (1 - k / 4); return [o + rf + rf * Math.cos(t), u + rf * Math.sin(t)]; }); };
    const lenOf = a => lerp(lw0, pt, tipOf(a));
    // The leaf's outer edge is cut longer than the neckline, so it can't hang straight down: it has to open out until
    // its edge reaches a wider circle. `need` is how far out (along the bearing) the edge must sit, as a share of the
    // leaf: least at the back, more over the shoulders, most at the points, which flare.
    // A polo's fall is only ~10–15% longer at its edge than at the neck seam, so round the back it lies close to the
    // stand and the body; it opens over the shoulders and most at the points. (A larger share flared it into a ruff.)
    const need = a => (.06 + .36 * Math.abs(Math.sin(a)) + (rug || T.shirt ? .3 : .14) * tipOf(a)) * lenOf(a); // polo points fall close together over the placket; rugby / shirt points spread
    // solved on every other bearing (the drape is smooth round the neck), the rest interpolated
    let PH = as.map((a, i) => { if (i % 2 && i < as.length - 1) return null; const f = fold(a).at(-1), lens = Array(NS).fill(lenOf(a) / NS); return C ? this.drapeLeaf(L.P(a), out(a), f[0], f[1], lens, gap, need(a)) : Array(NS).fill(.9); });
    PH = PH.map((r, i) => r || PH[i - 1].map((p, k) => (p + PH[i + 1][k]) / 2));
    { const R0 = PH; PH = R0.map((r, i) => r.map((_, k) => { let mx = -9; for (let j = Math.max(0, i - 3); j <= Math.min(R0.length - 1, i + 3); j++) mx = Math.max(mx, R0[j][k]); return mx; })); } // dilate first: smoothing alone pulled a link back under a shoulder ridge, which poked through the leaf
    PH = this.smoothRows(PH, Math.max, false, 5, 3);
    PH = PH.map(r => { const o = [r[0]]; for (let k = 1; k < r.length; k++) o.push(clamp(r[k], o[k - 1] - .3, o[k - 1] + .45)); return o; }); // a knit leaf bends, it doesn't kink
    // collar points: toward the front the leaf also runs sideways, out toward the shoulder, so the points spread in a V
    const prof = (a, i) => { const s = stand(a), f = fold(a), l = lenOf(a) / NS, lat = (rug || T.shirt ? .42 : .16) * lenOf(a) * Math.pow(tipOf(a), 1.3); let [o, u] = f.at(-1);
      const leaf = PH[i].map((p, k) => { o += Math.sin(p) * l; u -= Math.cos(p) * l; return [o, u, undefined, lat * Math.pow((k + 1) / NS, 1.4)]; }); return [...s, ...f, ...leaf]; };
    sweep(as, prof, .0065, mat(T.collarCol, T.collarFab, T.collar === 'rugby' ? 10 : 16, 2), FOLD_SHEAR);
    // back-neck tape: a twill tape over the collar seam on the inside, as on any finished polo / rugby. It also hides the
    // line where the body's inside meets the stand, which is only as smooth as the model's triangles.
    { const tc = T.shirt && patSurf(g) ? shade(g.plaid1 || g.color, -.25) : shade(g.color, lum(g.color) > .5 ? -.08 : .1), tm = mat(tc, 'twill', 40, 1.2); tm.side = THREE.DoubleSide;
      sweep(range(a0 + .06, TAU - a0 - .06, 120), a => [[-.0035, .007], [-.0042, -.012], [-.0038, -.032]], .0016, tm, FOLD_SHEAR).userData.zone = 'collar'; }
    if (T.shirt) { try { this.shirtDetails(d, T, g); } catch (e) { console.error('[shirt] details', e); } }
  },
  // Button-up details: a patch pocket on the wearer's left chest (plaid matched to the body, edge-stitched, double-stitched
  // hem at the top) and one button on each barrel cuff, on the outside back of the sleeve where a real cuff closes.
  shirtDetails(d, T, g) {
    const V = THREE.Vector3, L = this.neck, S = this.slv; if (!L || !S || !this.modelMeshes?.length) return;
    const hps = this.P.h / 2, ps = patSurf(g), mm = .003937;
    // body UV ≈ linear in world x / y locally (fitted from the model's own vertices), so the pocket's plaid lines up
    const fitUV = (x0, x1, y0, y1) => { const rows = [], v = new V(); this.modelMeshes.forEach(m => { const ga = m.geometry, Pp = ga.attributes.position, Uu = ga.attributes.uv; if (!Uu) return; m.updateMatrixWorld(true); for (let i = 0; i < Pp.count; i += 2) { v.fromBufferAttribute(Pp, i).applyMatrix4(m.matrixWorld); if (v.z > .1 && v.x > x0 && v.x < x1 && v.y > y0 && v.y < y1) rows.push([v.x, v.y, Uu.getX(i), Uu.getY(i)]); } });
      const lin = (xi, ui) => { const n = rows.length; let sx = 0, su = 0, sxx = 0, sxu = 0; rows.forEach(r => { sx += r[xi]; su += r[ui]; sxx += r[xi] * r[xi]; sxu += r[xi] * r[ui]; }); const a = (n * sxu - sx * su) / (n * sxx - sx * sx); return [a, (su - a * sx) / n]; };
      if (rows.length < 6) return { a: .153, b: .5, c: .177, e: .5 }; const [a, b] = lin(0, 2), [c, e] = lin(1, 3); return { a, b, c, e }; };
    const cloth = () => { const m = this.fabricMat(g.color, g.fabric, false, 30, 18, ps); if (this.zfx?.fx) fabricFX(m, { ...this.zfx.fx, edge: false }); m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; return m; };
    const thread = new THREE.MeshStandardMaterial({ color: threadOf(g), roughness: .8 });
    // ---- chest pocket: 5" wide, 5 3/4" deep, pointed 1/2" at the bottom, centred 3 3/4" from CF, top 7 1/2" below HPS
    const cx = .375, w = .5, yT = hps - .75, h = .575, pt = .05, nx = 16, ny = 18;
    const uvf = fitUV(cx - .22, cx + .22, yT - h - .06, yT + .06); // fitted under the pocket only: wider, the chest curve skews the fit
    const at = (u, r) => { const x = cx + (u - .5) * w, yb = yT - h - pt * (1 - Math.abs(2 * u - 1)), y = lerp(yT, yb, r), z = this.surfZ(x, y); return z === null ? null : new V(x, y, z + .0028); };
    const grid = []; for (let r = 0; r <= ny; r++) for (let c = 0; c <= nx; c++) grid.push(at(c / nx, r / ny));
    if (grid.every(Boolean)) {
      const pos = [], uv = [], idx = [], W = nx + 1; grid.forEach(p => { pos.push(p.x, p.y, p.z); uv.push(uvf.a * p.x + uvf.b, uvf.c * p.y + uvf.e); });
      for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) { const A = r * W + c, B = A + 1, C2 = A + W, D = C2 + 1; idx.push(A, C2, B, B, C2, D); }
      // a turned edge: the outline steps down onto the shirt so the pocket reads as a separate layer of cloth
      const ring = [...Array(W).keys(), ...Array.from({ length: ny }, (_, r) => (r + 1) * W + nx), ...Array.from({ length: nx }, (_, c) => ny * W + nx - 1 - c), ...Array.from({ length: ny - 1 }, (_, r) => (ny - 1 - r) * W)];
      const n0 = pos.length / 3; ring.forEach(k => { pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2] - .0024); uv.push(uv[k * 2], uv[k * 2 + 1]); });
      ring.forEach((k, i) => { const j = ring[(i + 1) % ring.length], a2 = n0 + i, b2 = n0 + (i + 1) % ring.length; idx.push(k, a2, j, j, a2, b2); });
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
      this.add(geo, cloth()).userData.zone = 'body';
      // stitching: edge-stitch 1/16" in round the sides and point, a double row across the top hem (1/4" and 3/4" down)
      const line = P => { const curve = new THREE.CatmullRomCurve3(P), Ln = curve.getLength(), n = Math.max(2, Math.floor(Ln / (3.2 * mm))), st = new THREE.CapsuleGeometry(.3 * mm, 2 * mm, 2, 5), M = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new V(0, 1, 0), list = [];
        for (let k = 1; k < n; k++) { const p = curve.getPointAt(k / n), tg = curve.getTangentAt(k / n); q.setFromUnitVectors(Y, tg); list.push(M.clone().compose(p.clone().add(new V(0, 0, .0006)), q, new V(1, 1, 1))); }
        const im = new THREE.InstancedMesh(st, thread, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); im.userData.zone = 'body'; this.root.add(im); };
      const ins = .006, side = [], N2 = 40; for (let k = 0; k <= N2; k++) { const s = k / N2; let u, r; if (s < .4) { u = ins / w; r = .03 + (s / .4) * .97; } else if (s < .6) { u = lerp(ins / w, 1 - ins / w, (s - .4) / .2); r = 1; } else { u = 1 - ins / w; r = 1 - ((s - .6) / .4) * .97; } const p = at(u, Math.min(r, .985)); if (p) side.push(p); }
      if (side.length > 4) line(side);
      [.025, .075].forEach(dy => { const row = []; for (let k = 0; k <= 12; k++) { const p = at(.02 + .96 * k / 12, dy / h); if (p) row.push(p); } if (row.length > 4) line(row); });
    }
    // ---- back yoke (shirt.glb carries the seam, pressed in 4 1/2" below the back neck on the 28" block): two rows of
    // topstitch on the yoke side, 1/16" and 1/4" above the seam, from armhole to armhole, on the back surface
    if (Models.file(d) === 'shirt' && !d.garment.model) {
      const yS = hps - this.P.h * 4.5 / 28, xa = Math.max(.6, (pomAt(d, 'D') || 18) / 20 * .96), rc = new THREE.Raycaster();
      const backAt = (x, y) => { rc.set(new V(x, y, -20), new V(0, 0, 1)); const h = rc.intersectObjects(this.modelMeshes, false)[0]; return h ? new V(x, y, h.point.z - .0009) : null; };
      const st = new THREE.CapsuleGeometry(.3 * mm, 2 * mm, 2, 5), M = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new V(0, 1, 0), list = [];
      [.0625, .25].forEach(dy => { const P = []; for (let k = 0; k <= 40; k++) { const p = backAt(-xa + 2 * xa * k / 40, yS + dy / 10); if (p) P.push(p); } if (P.length < 8) return;
        const curve = new THREE.CatmullRomCurve3(P), n = Math.max(2, Math.floor(curve.getLength() / (3.2 * mm)));
        for (let k = 1; k < n; k++) { const p = curve.getPointAt(k / n), tg = curve.getTangentAt(k / n); q.setFromUnitVectors(Y, tg); list.push(M.clone().compose(p, q, new V(1, 1, 1))); } });
      if (list.length) { const im = new THREE.InstancedMesh(st, thread, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); im.userData.zone = 'body'; this.root.add(im); }
    }
    // ---- cuff closure (CUFF_CLOSE). A barrel cuff closes on the outer side of the wrist; the closure sits there, on the
    // overlap, with the overlap's edge-stitched fold running down beside it, so a front or 3/4 view reads it.
    const cuffH = (pomAt(d, 'N') || 2.5) / 10, cl = CUFF_CLOSE[g.cuffClose] ? g.cuffClose : 'button', MT = CUFF_METALS[g.cuffMetal] || CUFF_METALS.gold, txt = String(g.cuffText || 'DPP').slice(0, 6), metalC = cl !== 'button';
    const face = (bg, ink) => { const t = new THREE.CanvasTexture(TEX.canvas(256, 256, x => { x.fillStyle = bg; x.fillRect(0, 0, 256, 256);
        if (cl === 'button') { x.strokeStyle = ink; x.globalAlpha = .3; x.lineWidth = 18; x.beginPath(); x.arc(128, 128, 104, 0, 7); x.stroke(); x.globalAlpha = .7; x.fillStyle = ink; [[100, 100], [156, 100], [100, 156], [156, 156]].forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 14, 0, 7); x.fill(); }); return; }
        x.strokeStyle = ink; x.lineWidth = 10; x.beginPath(); cl === 'button' || cl === 'dpp' ? x.arc(128, 128, 110, 0, 7) : x.ellipse(128, 128, 116, 116, 0, 0, 7); x.stroke(); // a polished, struck rim
        if (cl === 'linkText') { x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '900 ' + Math.round(Math.min(110, 300 / Math.max(2, txt.length))) + 'px "Archivo Black", Inter, sans-serif'; x.fillText(txt.toUpperCase(), 128, 136, 200); }
        else Mark.draw(x, 128, 128, 150, 96, ink); })); t.userData.own = true; return t; };
    const mats = () => { if (!metalC) { const tx = face('#ffffff', '#000000'); tx.colorSpace = THREE.SRGBColorSpace; const side = new THREE.MeshPhysicalMaterial({ color: T.btn, roughness: .3, clearcoat: .6 }); return [side, new THREE.MeshPhysicalMaterial({ color: T.btn, map: tx, roughness: .3, clearcoat: .6 }), side]; }
      const side = new THREE.MeshStandardMaterial({ color: MT.c, metalness: 1, roughness: MT.r, envMapIntensity: 2.2 }), tx = face('#ffffff', '#3a3a3a'); tx.colorSpace = THREE.SRGBColorSpace;
      return [side, new THREE.MeshStandardMaterial({ color: MT.c, metalness: 1, roughness: MT.r, envMapIntensity: 2.2, map: tx, bumpMap: face('#a0a0a0', '#303030'), bumpScale: 5 }), side]; }; // engraved: cut lower and darker than the polished face
    const cThread = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toUpperCase() !== '#EEF1F9' ? g.stitch : shade(g.color, lum(g.color) > .5 ? -.25 : .25), roughness: .7 }), cap = new THREE.CapsuleGeometry(.28 * mm, 2 * mm, 2, 5);
    const rc = new THREE.Raycaster(); let extra = []; const onCloth = (pt, n) => { rc.set(pt.clone().addScaledVector(n, .3), n.clone().negate()); return rc.intersectObjects([...extra, ...this.modelMeshes], false)[0] || null; };
    // A cufflink needs a French (double) cuff: the cuff is cut twice as deep and turned back on itself, so the cuff reads as a
    // second layer standing off the sleeve with a soft fold at the wrist. Built round each sleeve from the sleeve's own surface.
    const french = cl === 'link' || cl === 'linkText';
    const frenchCuff = (root, u, len) => { const e1 = new V(1, 0, 0).addScaledVector(u, -u.x).normalize(), e2 = new V().crossVectors(u, e1).normalize(), NA = 72;
      // the hem is rarely square to the sleeve: find it per bearing (the furthest cloth along the arm on that side), smoothed
      const dirOf = k => { const th = k / NA * Math.PI * 2; return e1.clone().multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th)); };
      const near = (tt, dir) => { const c = root.clone().addScaledVector(u, tt); rc.set(c.clone().addScaledVector(dir, .7), dir.clone().negate()); return rc.intersectObjects(this.modelMeshes, false).find(h => h.point.clone().sub(c).dot(dir) > .02) || null; }; // this side's cloth only
      const hem = Array.from({ length: NA }, (_, k) => { const dir = dirOf(k); let lo = len - cuffH * 1.5, hi = len + .06; if (!near(lo, dir)) return -1e9; for (let i = 0; i < 11; i++) { const mid = (lo + hi) / 2; if (near(mid, dir)) lo = mid; else hi = mid; } return lo; });
      for (let pass = 0; pass < NA; pass++) for (let k = 0; k < NA; k++) if (hem[k] < -1e8) hem[k] = Math.max(hem[(k + 1) % NA], hem[(k + NA - 1) % NA]);      let H = hem.map(h => h < -1e8 ? len : h); for (let pass = 0; pass < 3; pass++) H = H.map((h, k) => (H[(k + NA - 1) % NA] + 2 * h + H[(k + 1) % NA]) / 4);
      const dts = [[.0005, -.0015], [.0045, .002], [.002, .0062], [-.006, .0074]]; for (let k = 1; k <= 8; k++) dts.push([-.006 - (cuffH * .9 - .006) * k / 8, .0074]); dts.push([-cuffH * .9 - .0015, .0045]);
      const RS = dts.map(([dt]) => H.map((h, k) => { const tt = h + Math.min(dt, -.004), c = root.clone().addScaledVector(u, tt), dir = dirOf(k); rc.set(c.clone().addScaledVector(dir, .7), dir.clone().negate()); const hit = rc.intersectObjects(this.modelMeshes, false)[0]; return hit ? hit.point.distanceTo(c) : null; }));
      RS.forEach(row => { const ok = row.filter(x => x != null), m = ok.length ? ok.reduce((a, b) => a + b) / ok.length : .3; row.forEach((x, k) => { if (x == null) row[k] = m; }); });
      const RR = RS.map((row, j) => row.map((r, k) => Math.max(r, RS[Math.max(0, j - 1)][k], RS[Math.min(RS.length - 1, j + 1)][k]))), pos = [], uv = [], idx = [];
      dts.forEach(([dt, off], j) => { for (let a = 0; a <= NA; a++) { const k = a % NA, R = (RR[j][k] + RR[j][(k + 1) % NA] + RR[j][(k + NA - 1) % NA]) / 3, q = root.clone().addScaledVector(u, H[k] + dt).addScaledVector(dirOf(k), R + off); pos.push(q.x, q.y, q.z); uv.push(a / NA * 2.2, j / dts.length * .35); } });
      for (let j = 0; j < dts.length - 1; j++) for (let a = 0; a < NA; a++) { const i0 = j * (NA + 1) + a, i1 = i0 + 1, i2 = i0 + NA + 1, i3 = i2 + 1; idx.push(i0, i2, i1, i1, i2, i3); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
      const m = this.add(geo, cloth()); m.userData.zone = 'cuff'; m.name = 'French cuff'; m.userData.hemAt = dir => { const x = dir.dot(e1), y = dir.dot(e2), k = ((Math.round(Math.atan2(y, x) / (Math.PI * 2) * NA) % NA) + NA) % NA; return H[k]; }; return m; };    [1, -1].forEach(s => { const ax = this.sleeveAxis(S, s); if (!ax) return; const { root, u } = ax, rej = a => a.clone().addScaledVector(u, -a.dot(u)), vv = new V(); let len = ax.len; this.modelMeshes.forEach(m => { const pa = m.geometry.attributes.position; m.updateMatrixWorld(true); for (let i = 0; i < pa.count; i += 2) { vv.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld).sub(root); const tt = vv.dot(u); if (tt > len && vv.addScaledVector(u, -tt).length() < .5) len = tt; } }); // the real hem: the furthest cloth along the sleeve axis (the axis tip stops short of it)
      extra = french ? [frenchCuff(root, u, len)] : [];
      const n = rej(new V(s, 0, .7)).normalize(), side = new V().crossVectors(u, n).normalize().multiplyScalar(s), c = root.clone().addScaledVector(u, (french ? extra[0].userData.hemAt(n) : len) - cuffH * (french ? .45 : .5));
      const hit = onCloth(c, n); if (!hit) return; const P0 = hit.point;
      // the closure: Y up the geometry = out of the cuff; X across the sleeve; Z up the arm, so the mark and engraving read upright
      const Y = n, Z = u.clone().negate(), X = new V().crossVectors(Y, Z).normalize(), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      const geo = cl === 'button' ? new THREE.CylinderGeometry(.019, .018, .005, 32) : cl === 'dpp' ? new THREE.CylinderGeometry(.0205, .0195, .0065, 40) : new THREE.CylinderGeometry(.0165, .0165, .0055, 40);
      geo.rotateY(-Math.PI / 2); // the cap's texture runs across X: turn it so the mark and engraving read upright
      if (cl === 'link' || cl === 'linkText') geo.scale(1.3, 1, 1); // an oval cufflink face, wider than tall
      const b = this.add(geo, mats()); b.quaternion.copy(q); b.position.copy(P0).addScaledVector(n, cl === 'button' ? .0035 : .0055); b.userData.zone = 'placket'; b.name = 'Cuff ' + CUFF_CLOSE[cl].short;
      if (cl === 'link' || cl === 'linkText') { const post = this.add(new THREE.CylinderGeometry(.0035, .0035, .006, 12), mats()[0]); post.quaternion.copy(q); post.position.copy(P0).addScaledVector(n, .0015); } // the post through both cuff layers
      // overlap edge: the top layer's folded edge 3/4" to one side, edge-stitched; a soft shadow line under it
      const pts = []; for (let k = 0; k <= 14; k++) { const h = onCloth(root.clone().addScaledVector(u, len - cuffH * (.05 + .88 * k / 14)).addScaledVector(side, .028), n); if (h) pts.push(h.point); }
      if (pts.length > 4 && !french) { const crv = new THREE.CatmullRomCurve3(pts), Ln = crv.getLength(), nS = Math.max(2, Math.floor(Ln / (3.2 * mm))), M = [];
        for (let k = 1; k < nS; k++) { const pp = crv.getPointAt(k / nS), tg = crv.getTangentAt(k / nS); M.push(new THREE.Matrix4().compose(pp.clone().addScaledVector(side, -.004).addScaledVector(n, .0012), new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), tg), new V(1, 1, 1))); }
        const im = new THREE.InstancedMesh(cap, thread || cThread, M.length); M.forEach((m, i) => im.setMatrixAt(i, m)); im.userData.zone = 'placket'; this.root.add(im);
        const sh = this.add(new THREE.TubeGeometry(crv, 24, .0011, 5, false), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .35, depthWrite: false })); sh.userData.zone = 'placket'; }
    });  },  // Quarter-zip: tapes, interlocking teeth, slider and pull, from the top of the stand down the chest
  // `line`: the stand's centre-front edge, top to bottom (stand, then the skirt over the neck rib). The chest run below
  // it follows the chest (frontFit) and eases in from the skirt's height, so the chain never steps or kinks.
  buildZip(d, line) {
    const T = topSpec(d), Zp = ZIPS[T.zip], V = THREE.Vector3, len = T.zipLen / 10;
    const P = line.map(p => new V(0, p.y, p.z + .006)), last = P.at(-1), yS = last.y, yE = (T.jacket || T.fullZip) && this.modelMeshes?.length ? this.frontHem(0) + .012 : (this.neck?.front.y ?? yS) - len; // a bomber's zip runs to the bottom of the waistband
    const zj = T.jacket || T.fullZip ? this.frontProfile([-.02, 0, .02], yS, yE) : null, zf = zj ? null : this.frontFit([-.02, 0, .02], yS, yE), cz = y => zj ? zj(y) : zf ? zf(y) : this.surfZ(0, y);
    const z0 = cz(yS) ?? last.z - .007;
    for (let y = yS - .01; y >= yE; y -= .01) { const z = cz(y); if (z === null) continue; const t = THREE.MathUtils.smoothstep(yS - y, 0, .07); P.push(new V(0, y, z + .007 + (last.z - z0 - .007) * (1 - t))); }
    // never under the body: find the outermost surface in front of each point (march in from the front) and sit on it
    const C = this._bc; if (C) P.forEach(p => { let z = p.z + .12; while (z > p.z - .01 && C.dist(p.x, p.y, z, .004) >= .004) z -= .002; if (z > p.z - .01) p.z = Math.max(p.z, z + .004 + .007); });
    if (T.fullZip || T.jacket) { const rc = new THREE.Raycaster(), D = new V(0, 0, -1); const near = this.cfProxy(), ys = P.map(p => p.y).filter(y => y <= yS - .25), memo = new Map(); const surf = y => { const k = Math.round(y / .01); if (!memo.has(k)) { let m = -9; [-.03, 0, .03].forEach(x => { rc.set(new V(x, k * .01, 20), D); const h = rc.intersectObjects(near, false)[0]; if (h) m = Math.max(m, h.point.z); }); memo.set(k, m); } return memo.get(k); }; if (ys.length) P.forEach(p => { if (p.y > yS - .25) return; const k = p.y / .01, a = surf(Math.floor(k) * .01), b = surf(Math.ceil(k) * .01), m = a > -9 && b > -9 ? a + (b - a) * (k - Math.floor(k)) : Math.max(a, b); if (m > -9) p.z = Math.max(p.z, m + .007); }); } /* sampled once per cm, only meshes that cross centre front */ /* hoodie block: no body cloud, and the blurred chest field sits under the pocket bag; the zip rides the real outer surface */
    for (let pass = 0; pass < 3; pass++) for (let k = 1; k < P.length - 1; k++) P[k].z = Math.max(P[k].z, (P[k - 1].z + P[k + 1].z) / 2 - .001); // no dips between samples
    if (P.length < 4) return;
    // Built at true #5 metal size (1 unit = 10 in, so 1 mm = .00394): a 6.4 mm chain of domed teeth, each side's row
    // 3 mm a tooth and offset half a pitch so they interlock; a 10 × 18 mm slider at the top with a bridge, and a 9 × 30 mm
    // pull hanging down the collar. Below the neck seam the garment's turned edges lie either side of the chain with an
    // edge-stitch row, and the opening closes in a bar tack under a bottom stop.
    const g = d.garment, mm = .003937, X = new V(1, 0, 0);
    const metal = new THREE.MeshPhysicalMaterial({ color: Zp.c, metalness: 1, roughness: Zp.r, envMap: this.envStudio, envMapIntensity: 2, clearcoat: Zp.r > .45 ? 0 : .25, clearcoatRoughness: .3 }); // softbox reflections, as on the watches: in the dim room light the metal read as black plastic
    const tapeM = new THREE.MeshStandardMaterial({ color: shade(g.color, lum(g.color) > .5 ? -.22 : .14), roughness: .92, bumpMap: TEX.repeat(TEX.weave('twill'), 60, 6), bumpScale: .6 });
    tapeM.bumpMap.userData.own = true; tapeM.polygonOffset = true; tapeM.polygonOffsetFactor = -1;
    const curve = new THREE.CatmullRomCurve3(P), L = curve.getLength(), at = u => { const p = curve.getPointAt(u), t = curve.getTangentAt(u), n = t.clone().cross(X).normalize(); return { p, t, n }; };
    const basis = (f, across = X) => new THREE.Matrix4().makeBasis(across, f.t.clone().negate(), f.n); // local x across, y up the chain, z out of the cloth
    const NS = Math.max(8, Math.round(L / .004)), fr = Array.from({ length: NS + 1 }, (_, k) => at(k / NS));
    // a strip swept along the chain from a cross-section [[across, out]] (mirrored for s = -1); `fade` tapers it into the body at the ends
    const strip = (prof, mat, s, k0 = 0, fade = 0, fadeTop = 0, k1) => { const pos = [], uv = [], idx = [], W = prof.length, rows = fr.slice(k0, k1);
      rows.forEach((f, r) => { const e = Math.min(fade ? Math.min(1, (rows.length - 1 - r) / fade) : 1, fadeTop ? Math.min(1, r / fadeTop) : 1); prof.forEach(([a, h]) => { const q = f.p.clone().addScaledVector(X, s * a).addScaledVector(f.n, lerp(-.0068, h, e)); pos.push(q.x, q.y, q.z); uv.push(q.x * 4, q.y * 4); }); if (r) for (let c = 0; c < W - 1; c++) { const A = (r - 1) * W + c, B = A + 1, C2 = A + W, D = C2 + 1; s > 0 ? idx.push(A, C2, B, B, C2, D) : idx.push(A, B, C2, B, D, C2); } });
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); return this.add(geo, mat, false); };
    [-1, 1].forEach(s => strip([[.004, .0002], [.031, -.0035]], tapeM, s)); // tapes: just a sliver shows between the teeth and the turned edge
    // teeth
    const pitch = 3 * mm, nT = Math.floor((L - .012) / pitch), tooth = new RoundedBoxGeometry(4.1 * mm, 1.45 * mm, 1.9 * mm, 2, .55 * mm), inst = new THREE.InstancedMesh(tooth, metal, nT * 2), M = new THREE.Matrix4();
    for (let k = 0; k < nT * 2; k++) { const s = k % 2 ? 1 : -1, u = clamp((.002 + Math.floor(k / 2) * pitch + (s > 0 ? pitch / 2 : 0)) / L, 0, 1), f = at(u); M.copy(basis(f)).setPosition(f.p.clone().addScaledVector(X, s * 1.1 * mm).addScaledVector(f.n, .0016)); inst.setMatrixAt(k, M); }
    inst.castShadow = true; this.root.add(inst);
    const stopB = this.add(new RoundedBoxGeometry(6.6 * mm, 1.6 * mm, 2.2 * mm, 2, .5 * mm), metal), fe = at(clamp((.002 + nT * pitch + .5 * mm) / L, 0, 1)); stopB.matrixAutoUpdate = false; stopB.matrix.copy(basis(fe)).setPosition(fe.p.clone().addScaledVector(fe.n, .0016)); // bottom stop
    // slider: a tapered body with rounded shoulders, a bridge on its face, the pull hung from the bridge
    const sh = new THREE.Shape(), tw = 5 * mm, bw = 3.6 * mm, sl = 18 * mm; sh.moveTo(-bw, -sl); sh.lineTo(bw, -sl); sh.quadraticCurveTo(tw, -sl * .45, tw, -2 * mm); sh.quadraticCurveTo(tw, 0, tw - 2 * mm, 0); sh.lineTo(-tw + 2 * mm, 0); sh.quadraticCurveTo(-tw, 0, -tw, -2 * mm); sh.quadraticCurveTo(-tw, -sl * .45, -bw, -sl);
    const body = new THREE.ExtrudeGeometry(sh, { depth: 3.4 * mm, bevelEnabled: true, bevelThickness: .9 * mm, bevelSize: .8 * mm, bevelSegments: 3, curveSegments: 10 }); body.translate(0, 0, -1.7 * mm);
    const ft = at(.004), top = this.add(body, metal); top.matrixAutoUpdate = false; top.matrix.copy(basis(ft)).setPosition(ft.p.clone().addScaledVector(ft.n, .0062).addScaledVector(ft.t, -1 * mm));
    const bridge = new THREE.TorusGeometry(2.2 * mm, .75 * mm, 8, 16, Math.PI); bridge.rotateZ(Math.PI / 2); bridge.rotateY(Math.PI / 2); const br = this.add(bridge, metal); br.matrixAutoUpdate = false;
    const fb = at(clamp(7 * mm / L, 0, 1)); br.matrix.copy(basis(fb)).setPosition(fb.p.clone().addScaledVector(fb.n, .0062 + 2.5 * mm));
    // pull (Studio menu): DPP tab with an engraving, the sideways-hourglass symbol, a leather tab, a cord with a metal
    // tip, or a plain ring. Each is built hanging down from the bridge (local -y), lying a little off the cloth.
    const PM = basis(fb).multiply(new THREE.Matrix4().makeRotationX(-.12)).setPosition(fb.p.clone().addScaledVector(fb.n, .0062 + 3.2 * mm).addScaledVector(fb.t, -3.2 * mm));
    const put = (geo, mat) => { const m = this.add(geo, mat); m.matrixAutoUpdate = false; m.matrix.copy(PM); m.name = 'Zip pull'; return m; };
    const ext = (shape, depth, bev = .35) => new THREE.ExtrudeGeometry(shape, { depth: depth * mm, bevelEnabled: true, bevelThickness: bev * mm, bevelSize: bev * mm, bevelSegments: 2, curveSegments: 14 });
    const slot = (sh, y, rx = 2.3, ry = 1.1) => { const h = new THREE.Path(); h.absellipse(0, y * mm, rx * mm, ry * mm, 0, Math.PI * 2, true); sh.holes.push(h); };
    const engrave = (text, wmm, hmm, base = '#9a9a9a', ink = '#5c5c5c', frame = true) => { const c = TEX.canvas(128, 512, (x, w, h) => { x.fillStyle = base; x.fillRect(0, 0, w, h); if (frame) { x.strokeStyle = ink; x.globalAlpha = .7; x.lineWidth = 6; x.strokeRect(16, 150, w - 32, h - 180); x.globalAlpha = 1; } x.save(); x.translate(w / 2, h * .62); x.rotate(-Math.PI / 2); x.fillStyle = ink; const fs = Math.min(64, 300 / Math.max(1, text.length) * 1.4); x.font = `900 ${fs}px Archivo Black, Arial Black, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 0, 0); x.restore(); });
      const tx = new THREE.CanvasTexture(c); tx.userData.own = true; tx.repeat.set(1 / (2 * wmm * mm), 1 / (hmm * mm)); tx.offset.set(.5, 1); return tx; };
    const kind = T.pull;
    if (kind === 'ring') { const rg = new THREE.TorusGeometry(6 * mm, 1.05 * mm, 12, 40); rg.translate(0, -7.2 * mm, .5 * mm); put(rg, metal); }
    else if (kind === 'hourglass') { // DPP's sideways hourglass: two triangles meeting at a narrow waist, under a neck with the slot
      const nk = new THREE.Shape(); nk.moveTo(-.9 * mm, -14 * mm); nk.lineTo(.9 * mm, -14 * mm); nk.lineTo(.9 * mm, -7.6 * mm); nk.lineTo(2.6 * mm, -5.8 * mm); nk.lineTo(2.6 * mm, -1.6 * mm); nk.quadraticCurveTo(2.6 * mm, 0, 0, 0); nk.quadraticCurveTo(-2.6 * mm, 0, -2.6 * mm, -1.6 * mm); nk.lineTo(-2.6 * mm, -5.8 * mm); nk.lineTo(-.9 * mm, -7.6 * mm); nk.closePath(); slot(nk, -3.1, 1.5, 1);
      put(ext(nk, .9), metal);
      const hg = new THREE.Shape(), W = 8.2 * mm, T0 = -7 * mm, B0 = -21 * mm, mid = (T0 + B0) / 2, wst = 1.3 * mm, r = 1.2 * mm;
      hg.moveTo(-W, T0 - r); hg.quadraticCurveTo(-W, T0, -W + r, T0 - r * .3); hg.lineTo(-wst, mid + 1.2 * mm); hg.quadraticCurveTo(0, mid + .9 * mm, wst, mid + 1.2 * mm); hg.lineTo(W - r, T0 - r * .3); hg.quadraticCurveTo(W, T0, W, T0 - r);
      hg.lineTo(W, B0 + r); hg.quadraticCurveTo(W, B0, W - r, B0 + r * .3); hg.lineTo(wst, mid - 1.2 * mm); hg.quadraticCurveTo(0, mid - .9 * mm, -wst, mid - 1.2 * mm); hg.lineTo(-W + r, B0 + r * .3); hg.quadraticCurveTo(-W, B0, -W, B0 + r); hg.closePath();      put(ext(hg, 1.1, .4), metal); }
    else if (kind === 'leather') { // a folded leather tab through a small metal link, debossed, edge-stitched
      const lk = new THREE.TorusGeometry(2.4 * mm, .55 * mm, 8, 20); lk.scale(1, 1.5, 1); lk.translate(0, -2.6 * mm, .4 * mm); put(lk, metal);
      const lw = 4.2 * mm, ll = 34 * mm, ls = new THREE.Shape(); ls.moveTo(-lw, -5 * mm); ls.lineTo(lw, -5 * mm); ls.lineTo(lw, -ll + lw); ls.quadraticCurveTo(lw, -ll, 0, -ll); ls.quadraticCurveTo(-lw, -ll, -lw, -ll + lw); ls.closePath();
      const lc = new THREE.Color(T.pullCol), lm = new THREE.MeshPhysicalMaterial({ color: lc, roughness: .58, clearcoat: .25, clearcoatRoughness: .55, map: engrave(T.pullText, lw / mm, ll / mm, '#ffffff', '#4d4d4d', false), bumpMap: engrave(T.pullText, lw / mm, ll / mm, '#9a9a9a', '#3a3a3a', false), bumpScale: 6 }); lm.map.colorSpace = THREE.SRGBColorSpace; // a debossed mark is pressed and burnished: darker as well as lower
      put(ext(ls, 1.6, .5), lm);
      const sg = new THREE.CapsuleGeometry(.22 * mm, 1.6 * mm, 2, 5), sp = []; for (let yy = -7; yy > -ll / mm + 5; yy -= 2.6) [-1, 1].forEach(s2 => sp.push(new THREE.Matrix4().makeTranslation(s2 * (lw - .9 * mm), yy * mm, 2.15 * mm)));
      const si = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: shade(T.pullCol, lum(T.pullCol) > .45 ? -.3 : .35), roughness: .8 }), sp.length); sp.forEach((m, i) => si.setMatrixAt(i, PM.clone().multiply(m))); this.root.add(si); }
    else if (kind === 'cord') { // a braided cord loop through the slider, both strands into a metal barrel tip
      const cm = new THREE.MeshStandardMaterial({ color: T.pullCol, roughness: .9, bumpMap: TEX.repeat(TEX.weave('twill'), 6, 30), bumpScale: 1.2 }); cm.bumpMap.userData.own = true;
      const lp = new THREE.CatmullRomCurve3([[-1.3, -24], [-1.5, -12], [-1.2, -3], [0, -.6], [1.2, -3], [1.5, -12], [1.3, -24]].map(([x, y]) => new V(x * mm, y * mm, .6 * mm)));
      put(new THREE.TubeGeometry(lp, 60, 1.05 * mm, 8), cm);
      const tip = new THREE.CylinderGeometry(1.9 * mm, 2.2 * mm, 12 * mm, 24, 1); tip.translate(0, -30 * mm, .6 * mm); put(tip, metal);
      const cap = new THREE.SphereGeometry(2.2 * mm, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); cap.translate(0, -36 * mm, .6 * mm); put(cap, metal); }
    else { // DPP tab: rounded, a slot at the top, the engraving debossed on its face
      const pw = 4.6 * mm, pl = 31 * mm, ps = new THREE.Shape(); ps.moveTo(-pw, -pl + pw); ps.quadraticCurveTo(-pw, -pl, 0, -pl); ps.quadraticCurveTo(pw, -pl, pw, -pl + pw); ps.lineTo(pw * .82, -2.5 * mm); ps.quadraticCurveTo(pw * .8, 0, 0, 0); ps.quadraticCurveTo(-pw * .8, 0, -pw * .82, -2.5 * mm); ps.closePath(); slot(ps, -3.2);
      const pm = metal.clone(); pm.bumpMap = engrave(T.pullText || ' ', pw / mm, pl / mm); pm.bumpScale = 4; pm.map = engrave(T.pullText || ' ', pw / mm, pl / mm, '#ffffff', '#8a8a8a'); pm.map.colorSpace = THREE.SRGBColorSpace; put(ext(ps, .9), pm); }    // below the neck seam: the turned edges of the opening, edge-stitched, closing in a bar tack
    let acc = 0; for (let i = 1; i < line.length; i++) acc += P[i].distanceTo(P[i - 1]);
    const k0 = Math.max(0, Math.round(acc / L * NS) - 3), col = g.color; // starts tucked under the collar's skirt, so its top end never shows
    const lm = this.fabricMat(col, g.fabric, false, 30, 18); if (this.zfx?.fx) fabricFX(lm, { ...this.zfx.fx, edge: false });
    const lip = [[.0134, -.0045], [.0136, -.0006], [.015, .0019], [.0185, .0031], [.026, .0028], [.036, .0006], [.048, -.0045], [.058, -.0068]]; // across, out (units): the fold sits just clear of the 3.2 mm half-chain
    // over a knitted rib waistband the facing is the rib itself (its colour and knit), not the body fabric
    const ribTop = T.fleece && this.slv ? this.slv.torsoHem + (pomAt(d, 'P') || 3) / 10 : -1e9, kR = fr.findIndex((f, k) => k > k0 + 8 && f.p.y < ribTop), split = kR > 0 && kR < NS - 4;
    const rm = split ? this.fabricMat(T.hemCol, g.fabric, true, 30, 18) : null; if (rm && this.zfx?.fx) fabricFX(rm, { ...this.zfx.fx, edge: false });
    if (NS - k0 > 8) [-1, 1].forEach(s => { strip(lip, lm, s, k0, split ? 0 : 8, T.fullZip ? 5 : 0, split ? kR + 1 : undefined).userData.zone = 'body'; if (split) strip(lip, rm, s, kR, 8).userData.zone = 'body'; });
    const thread = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== col.toLowerCase() ? g.stitch : shade(col, lum(col) > .5 ? -.1 : .14), roughness: .85 });
    const st = new THREE.CapsuleGeometry(.32 * mm, 2.2 * mm, 2, 5), spots = [], S3 = 3.2 * mm;
    if (NS - k0 > 8) { const y0 = k0 / NS * L + .01, y1 = L - .012; [-1, 1].forEach(s => { for (let y = y0; y < y1; y += S3) { const f = at(y / L); spots.push(basis(f).setPosition(f.p.clone().addScaledVector(X, s * .022).addScaledVector(f.n, .0026))); } });
      const fl = at(1), acr = fl.t.clone(); for (let a = -.022; a <= .0221; a += S3) spots.push(new THREE.Matrix4().makeBasis(acr, X, fl.n).setPosition(fl.p.clone().addScaledVector(fl.t, .004).addScaledVector(X, a).addScaledVector(fl.n, -.0056))); } // bar tack under the bottom stop
    if (spots.length) { const si = new THREE.InstancedMesh(st, thread, spots.length); spots.forEach((m, i) => si.setMatrixAt(i, m)); this.root.add(si); }
    if (T.fullZip) { try { this.splitPocket(thread); } catch (e) { console.error('[zip] pocket', e); } }
  },
  // Full-zip hoodie: the kangaroo pocket is cut in two halves at the zip. The pocket is found as the double layer on the
  // front (two surfaces within 1/2" of each other along a ray); each half gets a finished inner edge beside the zip
  // facing (a soft turned edge), a row of edge-stitching down it, and a bar tack at the top and bottom corners.
  // Centre-front proxy: the triangles of every model mesh within 12 cm of centre front, front half only, in world space, built once per model.
  // Rays against this are ~50x cheaper than against the full 50k-vertex body.
  cfProxy() {
    if (this._cfp && this._cfpFor === this.modelMeshes) return this._cfp;
    const out = [], v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], meshes = [];
    this.modelMeshes.forEach(m => { m.updateMatrixWorld(true); const P = m.geometry.attributes.position, I = m.geometry.index, n = I ? I.count : P.count, at = k => I ? I.getX(k) : k; const pos = [];
      for (let k = 0; k < n; k += 3) { for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(P, at(k + j)).applyMatrix4(m.matrixWorld); if ((Math.abs(v[0].x) < .12 || Math.abs(v[1].x) < .12 || Math.abs(v[2].x) < .12) && v[0].z + v[1].z + v[2].z > 0) v.forEach(q => pos.push(q.x, q.y, q.z)); }
      if (pos.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); g.computeBoundingSphere(); const pm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); pm.userData.big = m === this.modelMeshes.reduce((a, b) => a.geometry.attributes.position.count > b.geometry.attributes.position.count ? a : b); meshes.push(pm); } });
    this._cfpFor = this.modelMeshes; return (this._cfp = meshes);
  },  splitPocket(thread) {
    const V = THREE.Vector3, rc = new THREE.Raycaster(), D = new V(0, 0, -1), body = this.cfProxy().find(m => m.userData.big); if (!body) return;
    const front = (x, y) => { rc.set(new V(x, y, 5), D); const h = rc.intersectObject(body, false); if (!h.length) return null; const z0 = h[0].point.z; return { p: h[0].point, n: h[0].face ? h[0].face.normal.clone() : new V(0, 0, 1), two: h.filter(q => z0 - q.point.z < .04).length > 1 }; };
    const X0 = .068, rows = []; for (let y = this.slv.torsoHem; y < this.slv.hps - .3; y += .015) { const f = front(X0 + .02, y); rows.push([y, !!f?.two]); }
    // the longest run of double layer below the chest = the pocket (the rib waistband is a short run at the very bottom)
    let best = null, s = null; rows.forEach(([y, two], i) => { if (two && s === null) s = y; if ((!two || i === rows.length - 1) && s !== null) { const e = two ? y : y - .015; if (e - s > .25 && (!best || e - s > best[1] - best[0])) best = [s, e]; s = null; } });
    if (!best) return; const [yB, yT] = [best[0] + .02, best[1] - .005], mm = .003937;
    const sp = [], st = new THREE.CapsuleGeometry(.32 * mm, 2.2 * mm, 2, 5), P = 3.2 * mm;
    [-1, 1].forEach(sd => { const pts = []; for (let y = yT; y >= yB; y -= .008) { const f = front(sd * X0, y); if (f) pts.push(f); }
      let acc = P / 2; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = a.p.distanceTo(b.p); if (L > .03) { acc = P / 2; continue; } while (acc < L) { const q = a.p.clone().lerp(b.p, acc / L), n = a.n, t = b.p.clone().sub(a.p).normalize(), x = t.clone().cross(n).normalize(); sp.push(new THREE.Matrix4().makeBasis(x, t, x.clone().cross(t)).setPosition(q.addScaledVector(n, .0024))); acc += P; } acc -= L; }
      [yT - .006, yB + .006].forEach(y => { const f = front(sd * (X0 + .006), y); if (!f) return; for (let k = -4; k <= 4; k++) sp.push(new THREE.Matrix4().makeBasis(new V(0, 1, 0), new V(1, 0, 0), new V(0, 0, 1)).setPosition(f.p.clone().add(new V(sd * k * .0011, 0, 0)).addScaledVector(f.n, .0026))); }); }); // bar tacks
    if (sp.length) { const si = new THREE.InstancedMesh(st, thread, sp.length); sp.forEach((m, i) => si.setMatrixAt(i, m)); si.name = 'Pocket split'; this.root.add(si); }
    this._pocket = { yB, yT };
  },
  // Varsity front: a self-fabric placket from the collar to the bottom of the waistband, left front over right (as worn,
  // the wearer's left is +x) with its turned edge stepping down onto the under layer, edge-stitched, and ring-prong snap
  // caps (15 mm, domed, the zip-finish metal) spaced evenly from just under the collar to the middle of the waistband.
  buildSnapFront(d, line) {
    const T = topSpec(d), g = d.garment, V = THREE.Vector3, mm = .003937, Zp = ZIPS[T.zip], X = new V(1, 0, 0);
    const top = line.at(-1), yS = top.y, yE = this.modelMeshes?.length ? this.frontHem(0) + .006 : yS - T.zipLen / 10, pw = .0625, xe = -.03;
    const zp = this.frontProfile([-pw, -pw / 2, 0, pw / 2, pw], yS, yE); if (!zp) return;
    const z0 = zp(yS), P = []; for (let y = yS; y >= yE; y -= .008) { const t = THREE.MathUtils.smoothstep(yS - y, 0, .05); P.push(new V(0, y, zp(y) + .0012 + Math.max(0, top.z - z0 - .004) * (1 - t))); }
    if (P.length < 4) return;
    // cross-section across the front [x, lift]: the overlap's turned edge (a 2.6 mm step down onto the right front), the overlap, feathered out
    const prof = [[xe - .007, -.004], [xe - .0012, .0004], [xe - .0005, .0018], [xe, .0027], [xe + .004, .0028], [xe + .03, .0022], [xe + .06, .0013], [xe + .09, .0004], [xe + .12, -.0012], [xe + .15, -.004]];
    const pos = [], uv = [], idx = [], W = prof.length; P.forEach((p, r) => { prof.forEach(([x, h]) => { pos.push(x, p.y, p.z + h); uv.push(x * 4, p.y * 4); }); /* uv: the fabric shader reads it (without, the strip shaded dark) */ if (r) for (let c = 0; c < W - 1; c++) { const A = (r - 1) * W + c, B = A + 1, C2 = A + W, D = C2 + 1; idx.push(A, C2, B, B, C2, D); } });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    const pm = this.fabricMat(g.color, g.fabric, false, 30, 18); if (this.zfx?.fx) fabricFX(pm, { ...this.zfx.fx, edge: false }); pm.polygonOffset = true; pm.polygonOffsetFactor = -1;
    this.add(geo, pm, false).userData.zone = 'body';
    // edge-stitching: just under 1/4" in from the turned edge, 3 mm stitches
    const thread = new THREE.MeshStandardMaterial({ color: g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() ? g.stitch : shade(g.color, lum(g.color) > .5 ? -.12 : .16), roughness: .85 });
    const st = new THREE.CapsuleGeometry(.32 * mm, 2.2 * mm, 2, 5), M = new THREE.Matrix4(), spots = [];
    const curve = new THREE.CatmullRomCurve3(P), Ln = curve.getLength(), n = Math.floor(Ln / (3.4 * mm));
    [[xe + .022, .0029]].forEach(([x, h]) => { for (let k = 1; k < n - 1; k++) { const p = curve.getPointAt(k / n), t = curve.getTangentAt(k / n), nn = t.clone().cross(X).normalize().negate(); spots.push(M.clone().makeBasis(X, t, nn).setPosition(p.x + x, p.y, p.z + h)); } });
    const si = new THREE.InstancedMesh(st, thread, spots.length); spots.forEach((m, i) => si.setMatrixAt(i, m)); si.userData.zone = 'body'; this.root.add(si);
    // snaps: a domed cap with a rolled rim on a flat ring, facing out of the cloth
    const metal = new THREE.MeshPhysicalMaterial({ color: Zp.c, metalness: 1, roughness: Math.max(.18, Zp.r - .08), envMap: this.envStudio, envMapIntensity: 2, clearcoat: .2, clearcoatRoughness: .25 });
    // the cap's dome carries the DPP mark, struck into the metal: darker and lower than the polished dome, inside a struck ring
    const stamp = (bg, ink) => { const tx = new THREE.CanvasTexture(TEX.canvas(256, 256, x => { x.fillStyle = bg; x.fillRect(0, 0, 256, 256); x.strokeStyle = ink; x.lineWidth = 7; x.beginPath(); x.arc(128, 128, 96, 0, 7); x.stroke(); Mark.draw(x, 128, 130, 138, 88, ink); })); tx.userData.own = true; return tx; };
    const capTex = stamp('#ffffff', '#5a5a5a'); capTex.colorSpace = THREE.SRGBColorSpace;
    const capM = new THREE.MeshPhysicalMaterial({ color: Zp.c, metalness: 1, roughness: Math.max(.18, Zp.r - .08), envMap: this.envStudio, envMapIntensity: 2, clearcoat: .2, clearcoatRoughness: .25, map: capTex, bumpMap: stamp('#a0a0a0', '#2a2a2a'), bumpScale: 4 });
    const r = 7.5 * mm, h = 2.6 * mm, cap = new THREE.LatheGeometry([[r * .96, 0], [r, h * .28], [r * .95, h * .55], [r * .78, h * .82], [r * .45, h * .96], [0, h]].map(([a, b]) => new THREE.Vector2(a, b)), 40); cap.rotateX(Math.PI / 2);
    { const P2 = cap.attributes.position, U = []; for (let i = 0; i < P2.count; i++) U.push(P2.getX(i) / (2 * r) + .5, P2.getY(i) / (2 * r) + .5); cap.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); } // flat across the dome, mark upright
    const ring = new THREE.TorusGeometry(r * .98, .45 * mm, 8, 40), hemH = (pomAt(d, 'P') || 3) / 10;
    const y0 = yS - .045, y1 = yE + hemH * .5;
    for (let k = 0; k < T.snaps; k++) { const y = lerp(y0, y1, k / Math.max(1, T.snaps - 1)), z = zp(y) + .0012 + .0023, x = xe + .042;
      const c = this.add(cap.clone(), capM); c.position.set(x, y, z); const rg = this.add(ring.clone(), metal, false); rg.position.set(x, y, z + .2 * mm); c.userData.zone = rg.userData.zone = 'placket'; }
  },
  // Sock zones painted in the shader by world position: heel cup, toe, cuff band, athletic stripes.
  // Works on any sock mesh (feet point +z) and layers over the body colour or a fabric pattern.
  paintSockZones(d, box) {
    const g = d.garment, pv = c => num((d.pom.rows.find(r => r.code === c) || {}).base), noshow = g.sockStyle === 'noshow';
    const foot = box.max.z - box.min.z, heelD = (pv('S6') || 2.25) / 10, rib = (pv('S4') || 1.5) / 10, n = noshow ? 0 : clamp(Math.round(num(g.stripes)), 0, 4);
    const top = box.max.y, sw = .045, gap = .045, y1 = top - (noshow ? .05 : rib) - .03, y0 = y1 - (n * sw + (n - 1) * gap);
    const U = {
      uAccent: { value: new THREE.Color(g.stitch) }, uCuff: { value: new THREE.Color(g.trim) }, uStripe: { value: new THREE.Color(g.stripeCol || '#B98A4A') },
      uAccentOn: { value: g.sockAccent === '1' ? 1 : 0 }, uCuffOn: { value: g.sockCuff === '1' ? 1 : 0 },
      uToeZ: { value: box.max.z - Math.min(.2, foot * .2) }, uHeelZ: { value: box.min.z + Math.min(heelD * 1.5, foot * .34) }, uHeelY: { value: box.min.y + Math.min(heelD * 1.25, (top - box.min.y) * .6) },
      uMinZ: { value: box.min.z }, uMinY: { value: box.min.y }, uCuffY: { value: top - (noshow ? .05 : rib) }, uStripeN: { value: n }, uStripeY0: { value: y0 }, uStripeY1: { value: y1 },
    };
    // Relief on top of the knit: a 1x1 rib round the cuff (~2.4 mm a repeat, counted round each leg so it closes on
    // itself), the knit itself switched off there (the cuff's UV island runs sideways), and the linked toe seam: a
    // soft ridge across the top of the toe, a few millimetres back from the tip.
    const cy = U.uCuffY.value, v = new THREE.Vector3();
    this.modelMeshes.forEach(m => {
      const mat = m.material, p = m.geometry.attributes.position; m.updateMatrixWorld(true);
      let sx = 0, sz = 0, k = 0; const pts = [];
      for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y > cy + .01) { sx += v.x; sz += v.z; k++; pts.push(v.x, v.z); } }
      const c = new THREE.Vector2(k ? sx / k : 0, k ? sz / k : 0); let r = 0; for (let i = 0; i < pts.length; i += 2) r += Math.hypot(pts[i] - c.x, pts[i + 1] - c.y); r = k ? r / k : .14;
      const ribN = Math.max(24, Math.round(Math.PI * 2 * r / .0095)), bs = mat.bumpScale || .9, uv = !!mat.bumpMap && mat.userData.patches?.some(([q]) => q.endsWith('U'));
      addPatch(mat, 'sockzones' + (uv ? 'B' : ''), sh => {
        Object.assign(sh.uniforms, U, { uLegC: { value: c }, uRibN: { value: ribN }, uRibA: { value: bs * 1.3 }, uSeamZ: { value: box.max.z - .028 } });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        if (uv) sh.fragmentShader = sh.fragmentShader.replace(/vec2 dHdxy_fwd\(\) \{[\s\S]*?\/\/ END DHDXY/, `
          float sockH(vec2 uv, vec3 p, float kl, float rl) { float cuff = smoothstep(uCuffY - .006, uCuffY + .002, p.y); vec2 q = p.xz - uLegC;
            float seam = exp(-pow((p.z - uSeamZ) / .0045, 2.)) * smoothstep(uMinY + .025, uMinY + .06, p.y) * (1. - cuff);
            return kl * bumpScale * texture2D(bumpMap, uv).x * (1. - cuff * .85) + rl * uRibA * cuff * (.5 + .5 * cos(atan(q.x, q.y) * uRibN)) + seam * bumpScale * 2.2; }
          vec2 dHdxy_fwd() { vec2 dx = dFdx(vBumpMapUv), dy = dFdy(vBumpMapUv); vec3 px = dFdx(vWp), py = dFdy(vWp);
            float kl = 1. - smoothstep(4., 11., max(length(dx), length(dy)) * float(textureSize(bumpMap, 0).x)), rl = 1. - smoothstep(.3, .55, max(length(px), length(py)) / .0095), H = sockH(vBumpMapUv, vWp, kl, rl); // the rib fades once a repeat is under ~2 px
            return vec2(sockH(vBumpMapUv + dx, vWp + px, kl, rl) - H, sockH(vBumpMapUv + dy, vWp + py, kl, rl) - H); }`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform vec3 uAccent, uCuff, uStripe; uniform vec2 uLegC; uniform float uAccentOn, uCuffOn, uToeZ, uHeelZ, uHeelY, uCuffY, uStripeN, uStripeY0, uStripeY1, uMinZ, uMinY, uRibN, uRibA, uSeamZ;')
          .replace('#include <map_fragment>', `#include <map_fragment>
            float e = 0.012;
            float toe = smoothstep(uToeZ - e, uToeZ + e, vWp.z);
            float hr = length(vec2((vWp.z - uMinZ) / (uHeelZ - uMinZ), (vWp.y - uMinY) / (uHeelY - uMinY)));
            float heel = 1.0 - smoothstep(1.0 - 0.06, 1.0 + 0.06, hr); // rounded heel cup
            toe *= 1.0 - smoothstep(uCuffY - 0.02, uCuffY, vWp.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, uAccentOn * max(toe, heel));
            diffuseColor.rgb = mix(diffuseColor.rgb, uCuff, uCuffOn * smoothstep(uCuffY - 0.004, uCuffY + 0.004, vWp.y));
            if (uStripeN > 0.5 && vWp.y > uStripeY0 && vWp.y < uStripeY1) {
              float t = (vWp.y - uStripeY0) / (uStripeY1 - uStripeY0) * (uStripeN * 2.0 - 1.0);
              if (mod(floor(t), 2.0) < 0.5) diffuseColor.rgb = uStripe;
            }`);
      });
    });
  },
  // Sleeves on one-piece meshes. Arms held out: the torso edge is where the run of fabric outward from centre front
  // ends in the lower body (per side); beyond it, narrowing toward the shoulder like a set-in armhole, is sleeve.
  // Arms down against the body (no gap): use the mesh's own panels instead. Sleeve panels sit off-centre and either
  // reach the outer edge up to the shoulder or sit far out (cuffs). Painted in the shader so washes and distress layer on top.
  sleeveZones(d, box, paint = true) {
    const g = d.garment, v = new THREE.Vector3(), hem = box.min.y, hps = this.P.h / 2, bin = .04, xT = [0, 0];
    let maxX = 0;
    const W = this.modelMeshes.map(m => { m.updateMatrixWorld(true); const p = m.geometry.attributes.position, wp = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); wp[i * 3] = v.x; wp[i * 3 + 1] = v.y; wp[i * 3 + 2] = v.z; maxX = Math.max(maxX, Math.abs(v.x)); } return wp; });
    const each = fn => W.forEach((wp, mi) => { const n = wp.length / 3, st = Math.max(1, Math.floor(n / 30000)); for (let i = 0; i < n; i += st) fn(wp, i, mi); });
    for (let y0 = hem + .05 * (hps - hem); y0 < hem + .45 * (hps - hem); y0 += .05) [1, -1].forEach((s, si) => {
      const occ = new Uint8Array(90); each((wp, i) => { const y = wp[i * 3 + 1], ax = s * wp[i * 3]; if (y >= y0 && y < y0 + .1 && ax >= 0 && ax < 3.6) occ[Math.floor(ax / bin)] = 1; });
      let k = 0, miss = 0; for (; k < 90; k++) { if (occ[k]) miss = 0; else if (++miss > 1) break; }
      xT[si] = Math.max(xT[si], (k - miss + 1) * bin);
    });
    const yA = hps - .9, bnd = (s, y) => (s > 0 ? xT[0] : xT[1]) + .02 - THREE.MathUtils.smoothstep(y, yA, hps) * .08;
    const panel = Math.min(...xT) < .4 || Math.max(...xT) > .88 * maxX, flag = W.map(wp => new Int8Array(wp.length / 3)); // ±1 = sleeve on that side
    if (panel) {
      this.modelMeshes.forEach((m, mi) => {
        const ix = m.geometry.index, wp = W[mi], n = wp.length / 3; if (!ix) return;
        const par = new Int32Array(n).map((_, i) => i), f = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
        for (let t = 0; t < ix.count; t += 3) { const a = f(ix.getX(t)); par[f(ix.getX(t + 1))] = a; par[f(ix.getX(t + 2))] = a; }
        const C = new Map(); for (let i = 0; i < n; i++) { const r = f(i), x = wp[i * 3]; let c = C.get(r); if (!c) C.set(r, c = { n: 0, sx: 0, x0: 9, x1: -9, y1: -9 }); c.n++; c.sx += x; c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y1 = Math.max(c.y1, wp[i * 3 + 1]); }
        const side = new Map(); C.forEach((c, r) => { const cx = c.sx / c.n, s = Math.sign(cx), off = s > 0 ? c.x0 > 0 : c.x1 < 0, reach = s > 0 ? c.x1 : -c.x0; if (off && ((reach > .85 * maxX && c.y1 > hps - 1.2) || Math.abs(cx) > .7 * maxX)) side.set(r, s); });
        for (let i = 0; i < n; i++) flag[mi][i] = side.get(f(i)) || 0;
      });
      if (!flag.some(fl => fl.some(Boolean))) return null;
    } else W.forEach((wp, mi) => { for (let i = 0; i < wp.length / 3; i++) { const x = wp[i * 3], s = x > 0 ? 1 : -1; if (s * x > bnd(s, wp[i * 3 + 1])) flag[mi][i] = s; } });
    // sampled points for the logo + torso extent (hang tag)
    const pts = [], fl = []; let tx = [0, 0], tHem = 9;
    each((wp, i, mi) => { const x = wp[i * 3], y = wp[i * 3 + 1], s = flag[mi][i]; pts.push(x, y, wp[i * 3 + 2]); fl.push(s); if (!s) { tHem = Math.min(tHem, y); if (y < hem + .3 * (hps - hem)) tx[x > 0 ? 0 : 1] = Math.max(tx[x > 0 ? 0 : 1], Math.abs(x)); } });
    const S = { panel, xT, hps, yA, bnd, pts, fl, flag, W, torsoX: panel ? (tx[0] + tx[1]) / 2 : (xT[0] + xT[1]) / 2, torsoHem: tHem < 9 ? tHem : hem };
    const colL = sleeveHex(g), colR = sleeveHexR(g), body = g.color.toLowerCase();
    if (paint && (colL.toLowerCase() !== body || colR.toLowerCase() !== body)) {
      const U = { uXT: { value: new THREE.Vector2(xT[0], xT[1]) }, uSA: { value: yA }, uSH: { value: hps }, uSlvL: { value: new THREE.Color(colL) }, uSlvR: { value: new THREE.Color(colR) } };
      this.modelMeshes.forEach((m, mi) => {
        if (panel) { m.geometry.setAttribute('aSlv', new THREE.BufferAttribute(Float32Array.from(flag[mi]), 1)); m.material.defines = { ...(m.material.defines || {}), SLV_PANEL: '' }; }
        addPatch(m.material, 'sleeves' + (panel ? 'P' : ''), sh => {
          Object.assign(sh.uniforms, U);
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSlp; varying float vSlv;\n#ifdef SLV_PANEL\nattribute float aSlv;\n#endif')
            .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSlp = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef SLV_PANEL\nvSlv = aSlv;\n#else\nvSlv = 0.0;\n#endif');
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSlp; varying float vSlv; uniform vec2 uXT; uniform float uSA, uSH; uniform vec3 uSlvL, uSlvR;')
            .replace('#include <map_fragment>', `#include <map_fragment>
              #ifdef SLV_PANEL
              float sL = step(.5, vSlv), sR = step(.5, -vSlv);
              #else
              float sb = (vSlp.x > 0. ? uXT.x : uXT.y) + .02 - smoothstep(uSA, uSH, vSlp.y) * .08, slv = smoothstep(sb - .006, sb + .006, abs(vSlp.x));
              float sL = slv * step(0., vSlp.x), sR = slv * (1. - step(0., vSlp.x));
              #endif
              diffuseColor.rgb = mix(diffuseColor.rgb, uSlvL, sL);
              diffuseColor.rgb = mix(diffuseColor.rgb, uSlvR, sR);`);
        });
      });
    }
    return S;
  },
  // Sleeve axis for one side: armhole centroid (root) → cuff (tip), from sampled points
  sleeveAxis(S, s) {
    const P = S.pts, root = new THREE.Vector3(), sl = []; let rn = 0, top = -9;
    for (let i = 0; i < P.length; i += 3) if (S.fl[i / 3] === s && (S.panel || s * P[i] - S.bnd(s, P[i + 1]) > .03)) { sl.push(i); top = Math.max(top, P[i + 1]); }
    sl.forEach(i => { if (S.panel ? P[i + 1] > top - .2 : s * P[i] - S.bnd(s, P[i + 1]) < .15) { root.x += P[i]; root.y += P[i + 1]; root.z += P[i + 2]; rn++; } });
    if (rn < 10) return null; root.divideScalar(rn);
    const dist = sl.map(i => [Math.hypot(P[i] - root.x, P[i + 1] - root.y, P[i + 2] - root.z), i]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(5, Math.floor(sl.length * .06)));
    const tip = new THREE.Vector3(); dist.forEach(([, i]) => tip.add(new THREE.Vector3(P[i], P[i + 1], P[i + 2]))); tip.divideScalar(dist.length);
    const u = tip.clone().sub(root), len = u.length(); u.normalize();
    return { root, tip, u, len };
  },
  // True to size: reshape the model to the POM at the viewed size. Torso width → chest/sweep ½ (measured, absolute);
  // sleeves lengthen and widen by the spec ratio vs the starter template; oversized drops the shoulder.
  trueSize(d, holder) {
    this.modelMeshes.forEach(m => { m.geometry = m.geometry.clone(); }); // the reshape below moves vertices: never touch the cached model, or every rebuild stacks on the last
    const box0 = new THREE.Box3().setFromObject(holder), S = this.sleeveZones(d, box0, false); if (!S) return null;
    // measure the chest where the spec does: 1" below the armhole, torso fabric only (sleeve vertices excluded)
    const chestY = S.hps - (pomAt(d, 'E') + 1) / 10, ext = [0, 0], hits = [0, 0];
    S.W.forEach((wp, mi) => { const fl = S.flag[mi]; for (let i = 0; i < wp.length / 3; i++) { if (fl[i]) continue; const y = wp[i * 3 + 1]; if (Math.abs(y - chestY) > .12) continue; const x = wp[i * 3], k = x > 0 ? 0 : 1; ext[k] = Math.max(ext[k], Math.abs(x)); hits[k]++; } });
    const meas = hits[0] > 20 && hits[1] > 20 ? ext[0] + ext[1] : 2 * S.torsoX; if (!(meas > .3)) return null;
    const sx = clamp(pomAt(d, 'B') / 10 / meas, .8, 1.45), sz = 1 + (sx - 1) * .5;
    holder.scale.set(sx, 1, sz); holder.updateMatrixWorld(true);
    // template reference = boxy starter POM for this silhouette, base size
    const ref = presetPOM(d.category), rv = c => num((ref.rows.find(r => r.code === c) || {}).base);
    const kL = rv('G1') ? clamp(pomAt(d, 'G1') / rv('G1'), .6, 1.8) : 1, kR = rv('F') ? clamp(pomAt(d, 'F') / rv('F'), .7, 1.6) : 1;
    // drop shoulder: the sleeve swings down about the armhole (it hangs, it doesn't jut out) and sits a little lower
    const drop = { oversized: .05, boxy: .02 }[d.garment.fit] || 0, swing = { oversized: .27, boxy: .06 }[d.garment.fit] || 0;
    const v = new THREE.Vector3(), inv = new THREE.Matrix4();
    // smooth normals across UV seams (positions welded), written back only where the sleeve moved
    const freshNormals = (geo, movedIdx) => { const p = geo.attributes.position, old = geo.attributes.normal.array.slice(); geo.computeVertexNormals(); const n = geo.attributes.normal; geo.computeBoundingBox();
      const q = 1 / (geo.boundingBox.getSize(new THREE.Vector3()).length() * 2e-4), acc = new Map(), key = i => Math.round(p.getX(i) * q) + ',' + Math.round(p.getY(i) * q) + ',' + Math.round(p.getZ(i) * q);
      for (let i = 0; i < p.count; i++) { const k = key(i); let a = acc.get(k); if (!a) acc.set(k, a = [0, 0, 0]); a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i); }
      const out = old; movedIdx.forEach(i => { const a = acc.get(key(i)), l = Math.hypot(a[0], a[1], a[2]) || 1; out[i * 3] = a[0] / l; out[i * 3 + 1] = a[1] / l; out[i * 3 + 2] = a[2] / l; });
      n.array.set(out); n.needsUpdate = true; };
    const movedBy = this.modelMeshes.map(() => new Set());
    [1, -1].forEach(s => {
      const ax = this.sleeveAxis(S, s); if (!ax) return;
      const sc = new THREE.Vector3(sx, 1, sz), root = ax.root.clone().multiply(sc), tip = ax.tip.clone().multiply(sc), u = tip.clone().sub(root), len = u.length(); u.normalize();
      // the reshape starts past the furthest torso point along the sleeve axis, so the armhole seam can't tear
      let tEdge = 0;
      this.modelMeshes.forEach((m, mi) => { const fl = S.flag[mi], p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { if (fl[i]) continue; v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (s * v.x <= 0 || v.y < root.y - len) continue; tEdge = Math.max(tEdge, v.sub(root).dot(u)); } });
      tEdge = clamp(tEdge, 0, len * .6); const span = Math.max(.05, (len - tEdge) * .8); // a long blend: no crease where the reshape starts
      // the sleeve hinges at the underarm, not the armhole centre: the top of the sleeve slides out and down (a dropped shoulder) while the underarm stays put, so nothing folds into the body
      const piv = root.clone(); let lowY = Infinity;
      this.modelMeshes.forEach((m, mi) => { const fl = S.flag[mi], p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { if (fl[i] !== s) continue; v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); const t = v.clone().sub(root).dot(u); if (t <= tEdge || t > tEdge + span * .3) continue; if (v.y < lowY) { lowY = v.y; piv.set(v.x, v.y, root.z); } } });
      this.modelMeshes.forEach((m, mi) => {
        const fl = S.flag[mi], p = m.geometry.attributes.position; inv.copy(m.matrixWorld).invert(); let moved = false;
        for (let i = 0; i < p.count; i++) {
          if (fl[i] !== s) continue;
          v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
          const t = v.clone().sub(root).dot(u); if (t <= tEdge) continue;
          const b = THREE.MathUtils.smoothstep(t, tEdge, tEdge + span), radial = v.clone().sub(root).addScaledVector(u, -t);
          v.copy(root).addScaledVector(u, t * (1 + (kL - 1) * b)).addScaledVector(radial, 1 + (kR - 1) * b);
          { const a = -s * swing * b, rx = v.x - piv.x, ry = v.y - piv.y, ca = Math.cos(a), sa = Math.sin(a); v.x = piv.x + rx * ca - ry * sa; v.y = piv.y + rx * sa + ry * ca - drop * b; }
          v.applyMatrix4(inv); p.setXYZ(i, v.x, v.y, v.z); moved = true; movedBy[mi].add(i);
        }
        if (moved) { p.needsUpdate = true; m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere(); }
      });
    });
    this.modelMeshes.forEach((m, mi) => { if (movedBy[mi].size && m.geometry.attributes.normal && m.geometry.index) freshNormals(m.geometry, movedBy[mi]); });
    return { sx, kL, kR };
  },
  // Sleeve logo: find the sleeve's axis (armhole centroid → cuff), set the logo on its outer face and project it as a decal
  sleeveLogos(d) {
    const g = d.garment, S = this.slv; if (!S || !g.sleeveLogo || g.sleeveLogo === 'none') return;
    // sleeve art (Kendrick, Dec 2026): besides the DPP mark and wordmark, any uploaded artwork or custom text, upright or running down the sleeve
    const kind = g.sleeveLogo, own = kind === 'art' || kind === 'text', img = kind === 'art' ? (g.sleeveArt && Assets.img(g.sleeveArt, () => Studio.build())) : null;
    if (kind === 'art' && !img) return;
    const word = own ? g.sleeveOrient === 'down' : kind === 'word', stitch = /embroider/i.test(g.sleeveTech || '');
    const texFor = sleeve => {
      const ink = g.sleeveLogoColor || (lum(sleeve) > .5 ? '#14172B' : '#EEF1F9');
      let art = TEX.canvas(1024, 1024, x => {
        if (img) { const r = img.naturalWidth / img.naturalHeight, w = r >= 1 ? 1000 : 1000 * r, h = r >= 1 ? 1000 / r : 1000; return x.drawImage(img, 512 - w / 2, 512 - h / 2, w, h); }
        if (kind === 'mark') return Mark.draw(x, 512, 512, 960, 960, ink);
        x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `400 120px "${g.sleeveFont || 'Archivo Black'}"`; x.letterSpacing = '4px';
        const t = kind === 'text' ? (g.sleeveText || 'DPP') : "DON'T POSTPONE PASSION", k = kind === 'text' ? Math.min(980 / x.measureText(t).width, 7) : Math.min(1, 980 / x.measureText(t).width); x.translate(512, 512); /* custom text fills the set width (the wordmark keeps its own fit) */ x.scale(k, k); x.fillText(t, 0, 0);
      });
      if (stitch) art = stitchify(art, g.sleeveTech, sleeve);
      const tex = new THREE.CanvasTexture(art); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16; return tex;
    };
    const sides = g.sleeveSide === 'both' ? [1, -1] : g.sleeveSide === 'right' ? [-1] : [1]; // wearer's left sits at +x (front faces +z)
    sides.forEach(s => {
      const tex = texFor(s > 0 ? sleeveHex(g) : sleeveHexR(g)), ax = this.sleeveAxis(S, s); if (!ax) return;
      const { root, u, len } = ax;
      const w = own ? Math.min(num(g.sleeveLogoSize || 3), (len - .12) * 10) / 10 : word ? Math.min(num(g.sleeveLogoSize || 3) * 4, (len - .12) * 10) / 10 : num(g.sleeveLogoSize || 3) / 10;
      const t0 = own && word ? clamp(num(g.sleeveDrop ?? 1) / 10 + w / 2, w / 2, Math.max(w / 2, len - w / 2 - .04)) : null;
      const t = t0 != null ? t0 : word ? .06 + w / 2 : clamp(num(g.sleeveDrop ?? 2.5) / 10 - .05 + w / 2, w / 2, Math.max(w / 2, len - w / 2 - .04));
      const c = root.clone().addScaledVector(u, t), rej = a => a.clone().addScaledVector(u, -a.dot(u));
      let n = rej(new THREE.Vector3(s, 0, 0)); if (n.length() < .3) n = rej(new THREE.Vector3(0, 1, 0)); n.normalize().add(new THREE.Vector3(0, 0, .55)).normalize(); // outer face, turned a little toward the viewer
      const hit = new THREE.Raycaster(c.clone().addScaledVector(n, 3), n.clone().negate()).intersectObjects(this.modelMeshes, false)[0]; if (!hit) return;
      // decal basis: z = projection (outward), wordmark reads shoulder → cuff, the mark stands upright toward the shoulder
      const z = n; let x, y;
      if (word) { x = u.clone().addScaledVector(z, -u.dot(z)).normalize(); y = z.clone().cross(x); }
      else { y = u.clone().negate().addScaledVector(z, u.dot(z)).normalize(); x = y.clone().cross(z); }
      const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      this.modelMeshes.forEach(tg => {
        const m = this.detailDecal(hit.point, new THREE.Vector3(w, w, .2), tex, 0, false, stitch && 2.2, tg, e);
        if (!m.geometry.attributes.position?.count) { this.root.remove(m); m.geometry.dispose(); m.material.dispose(); return; }
        this.decals.push(m);
      });
    });
  },
  // Hang tag: card on a string from anchor point `a` on the piece. s scales it (watches are modelled at a different scale).
  // The swing-tag card itself: printed front/back, edge in the tag colour, a metal eyelet near the top
  hangCard(d, s) {
    const g = d.garment, cw = .2 * s, ch = .35 * s, card = new THREE.Group(); this.root.add(card);
    const texOf = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.userData.own = true; return t; };
    const edge = new THREE.MeshStandardMaterial({ color: g.tagColor || '#14172B', roughness: .8 });
    const face = c => new THREE.MeshStandardMaterial({ map: texOf(c), roughness: .55, alphaTest: .5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, .005 * s), [edge, edge, edge, edge, face(tagCanvas(d, 'hang')), face(tagCanvas(d, 'hangBack'))]); body.castShadow = body.receiveShadow = true; card.add(body);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.011 * s, .0028 * s, 10, 28), new THREE.MeshStandardMaterial({ color: '#c9c6bf', metalness: 1, roughness: .3 })); ring.position.set(0, ch / 2 - .025 * s, .003 * s); card.add(ring);
    return { card, ring, cw, ch };
  },
  // Socks: a tagging-gun fastener through the rim, the card hanging flat down the outside and tilted to lie on it
  // (it used to stand off the shin on a long string). Crew: the cuff front of the sock nearest the viewer, toward the
  // outside of the pair. No-show: the outer side wall, since from the front a ray falls into the opening.
  addSockTag(d) {
    const V = THREE.Vector3, ms = this.modelMeshes || []; if (!ms.length) return false;
    const boxes = ms.map(o => ({ o, b: new THREE.Box3().setFromObject(o) })), near = boxes.reduce((p, q) => q.b.max.z > p.b.max.z ? q : p);
    const all = boxes.reduce((B, x) => B.union(x.b), new THREE.Box3()), { o, b } = near, rc = new THREE.Raycaster(), wide = (all.max.x - all.min.x) * 2 + 5;
    const H = b.max.y - b.min.y, cx = (b.min.x + b.max.x) / 2, side = boxes.length > 1 ? Math.sign(cx - (all.min.x + all.max.x) / 2) || 1 : 1;
    const noshow = d.garment.sockStyle === 'noshow', s = noshow ? .55 : clamp(H / 1.25, .55, .9);
    // frame: rays come in along -out; lat runs across the card; base carries the frame's zero
    let out, lat, base;
    if (!noshow) { out = new V(0, 0, 1); lat = new V(side, 0, 0); base = new V(cx, 0, 0); }
    else { // the foot's long axis sets the walls: the tag goes on the wall facing the viewer's side (+z, or +x for a foot along z), centred on the opening
      const alongX = b.max.x - b.min.x > b.max.z - b.min.z; lat = alongX ? new V(1, 0, 0) : new V(0, 0, 1); out = alongX ? new V(0, 0, 1) : new V(1, 0, 0);
      const P = o.geometry.attributes.position, w = new V(); let q0 = Infinity, q1 = -Infinity; o.updateMatrixWorld(true);
      for (let i = 0; i < P.count; i += 3) { w.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); if (w.y > b.max.y - H * .25) { const q = w.dot(lat); q0 = Math.min(q0, q); q1 = Math.max(q1, q); } }
      const qc = b.getCenter(new V()).dot(lat); base = lat.clone().multiplyScalar(q0 < q1 ? lerp((q0 + q1) / 2, qc, .6) : qc); } // the top band is the heel tab: lean toward mid-foot, where the side wall faces out
    const hitAt = (l, y) => { const org = base.clone().addScaledVector(lat, l).addScaledVector(out, wide); org.y = y; rc.set(org, out.clone().negate()); return rc.intersectObject(o, false)[0] || null; };
    const la = noshow ? -.02 : (b.max.x - b.min.x) * .07; let ya = b.max.y, h0 = null; // the rim: the highest point where the ray meets the near wall
    let mid = 0; { const P = o.geometry.attributes.position, w = new V(); let lo = Infinity, hi = -Infinity; // above the rim a ray falls into the opening and meets the far wall's inside
      for (let i = 0; i < P.count; i += 3) { w.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); if (w.y > b.max.y - .15) { const q = w.dot(out); lo = Math.min(lo, q); hi = Math.max(hi, q); } } mid = (lo + hi) / 2; }
    for (let k = 0; k < 60 && !h0; k++) { ya = b.max.y - .01 * k; const h = hitAt(la, ya); if (h && h.point.dot(out) > mid) h0 = h; }
    if (!h0) return false; ya -= .02 * s; h0 = hitAt(la, ya) || h0;
    const { card, ring, cw, ch } = this.hangCard(d, s), gap = .012 * s, top = ya - .05 * s;
    // the surface under the card, row by row (its outermost point across the card's width)
    const rows = []; for (let k = 0; k <= 8; k++) { const y = top - ch * k / 8; let z = -Infinity; for (let c = 0; c <= 4; c++) { const h = hitAt(la - cw / 2 + cw * c / 4, y); if (h) z = Math.max(z, h.point.dot(out)); } rows.push([top - y, z]); }
    if (rows[0][1] === -Infinity) return false;
    const z0 = Math.max(rows[0][1], rows[1][1]) + gap; let m = -1.2; // card plane depth(t) = z0 + m·t, t = distance down from its top edge
    for (const [t, z] of rows) if (t > 0 && z > -Infinity) m = Math.max(m, (z + gap - z0) / t);
    m = Math.min(m, .6); const th = -Math.atan(m); // m < 0: the surface falls away below, so the card leans in onto it
    card.rotation.order = 'YXZ'; card.rotation.set(th, Math.atan2(out.x, out.z) + side * .12, side * -.03);
    card.position.copy(base).addScaledVector(lat, la).addScaledVector(out, z0 + m * ch / 2); card.position.y = top - ch / 2 * Math.cos(th); card.updateMatrixWorld(true);
    // fastener: a short nylon filament from a T-bar inside the rim to the eyelet, with a paddle end at the card
    const hole = ring.getWorldPosition(new V()), n = h0.face ? h0.face.normal.clone().transformDirection(o.matrixWorld) : out.clone();
    const a = h0.point.clone().addScaledVector(n, .002), nylon = new THREE.MeshStandardMaterial({ color: '#ece9e1', roughness: .35, transparent: true, opacity: .9 });
    const curve = new THREE.CatmullRomCurve3([a, a.clone().lerp(hole, .5).addScaledVector(out, .012 * s), hole.clone().add(new V(0, .002 * s, 0)).addScaledVector(out, .004 * s)]);
    this.add(new THREE.TubeGeometry(curve, 24, .0016 * s, 6, false), nylon);
    const bar = this.add(new THREE.CapsuleGeometry(.003 * s, .03 * s, 4, 8), nylon); bar.position.copy(a).addScaledVector(n, -.004); bar.quaternion.setFromUnitVectors(new V(0, 1, 0), lat);
    const pad = this.add(new THREE.CylinderGeometry(.006 * s, .006 * s, .002 * s, 14), nylon); pad.position.copy(hole).addScaledVector(out, .004 * s); pad.quaternion.copy(card.quaternion); pad.rotateX(Math.PI / 2);
    return true;
  },
  addHangTag(d, a, s = 1, zFront = null, looped = false) {
    const V = THREE.Vector3, { card, ring, ch } = this.hangCard(d, s);
    card.position.set(a.x + .01 * s, a.y - .12 * s - ch / 2, Math.max(a.z, zFront ?? a.z) + .045 * s); card.rotation.set(.05, .3, .06); card.updateMatrixWorld(true); // zFront: the furthest-forward surface behind the card, so it hangs clear of a bulging body
    const hole = ring.getWorldPosition(new V());
    const lead = looped ? [a.clone().add(new V(.004, .016, -.012)), a.clone().add(new V(.002, .018, .01)), a.clone().add(new V(0, -.006, .016))] : [a.clone().add(new V(0, 0, .004 * s))]; // looped: round the ring's bar, then down
    const curve = new THREE.CatmullRomCurve3([...lead, a.clone().lerp(hole, .5).add(new V(-.008 * s, 0, .03 * s)), hole.clone().add(new V(0, -.004 * s, .002 * s)), hole.clone().add(new V(.006 * s, .006 * s, -.006 * s))]);
    this.add(new THREE.TubeGeometry(curve, 48, .0028 * s, 6, false), new THREE.MeshStandardMaterial({ color: '#111214', roughness: .7 }));
    if (looped) return;
    const pin = this.add(new THREE.CapsuleGeometry(.004 * s, .05 * s, 4, 8), new THREE.MeshStandardMaterial({ color: '#d4d2cc', metalness: 1, roughness: .25 })); pin.position.copy(a).add(new V(0, 0, .006 * s)); pin.rotation.z = Math.PI / 2 - .2;
  },
  // Tags for everything that isn't a top or a bottom: a woven hem tab on scarves and balaclavas, and the hang tag on
  // any piece (socks, bags, watch included). Anchors are found by casting onto the front of whatever was built.
  addAccTags(d) {
    const g = d.garment, cat = d.category, V = THREE.Vector3; this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root); if (box.isEmpty()) return;
    const meshes = []; this.root.traverse(o => { if (o.isMesh) meshes.push(o); });
    const front = (x, y) => new THREE.Raycaster(new V(x, y, box.max.z + 5), new V(0, 0, -1)).intersectObjects(meshes, false)[0];
    const W = box.max.x - box.min.x, H = box.max.y - box.min.y, cx = (box.min.x + box.max.x) / 2;
    if (tagKinds(cat).includes('hem') && (g.tag || 'woven') !== 'none') {
      const w = .2, h = .1, spots = [[.16, .1], [.1, .16], [0, .12], [-.14, .12], [.05, .25]];
      for (const [fx, fy] of spots) {
        const xc = cx + W * fx, yc = box.min.y + H * fy, geo = new THREE.PlaneGeometry(w, h, 6, 2), p = geo.attributes.position; let ok = true;
        for (let i = 0; i < p.count && ok; i++) { const hit = front(xc + p.getX(i), yc + p.getY(i)); if (hit) p.setXYZ(i, xc + p.getX(i), yc + p.getY(i), hit.point.z + .006); else ok = false; }
        if (!ok) { geo.dispose(); continue; }
        geo.computeVertexNormals(); const t = new THREE.CanvasTexture(tagCanvas(d, 'woven')); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.userData.own = true;
        this.add(geo, new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: .6, roughness: .62, side: THREE.DoubleSide })); break;
      }
    }
    if (g.hangTag === '1' && cat === 'socks' && this.addSockTag(d)) return;
    if (g.hangTag === '1' && !(cat === 'watch' && SKIN[watchSpec(d).wrist])) { // a watch shown on the wrist carries no swing tag
      const s = cat === 'watch' ? H * .24 / .35 : cat === 'balaclava' ? .8 : 1, lo = box.min.y + .52 * s, hi = box.max.y - .02 * s; // watch: a small swing tag off the strap, clear of the dial
      const spots = { duffle: [[.2, .6], [.1, .5]], satchel: [[.22, .3], [.1, .25], [.1, .2]], socks: [[.3, .8], [-.3, .8], [.2, .7]], watch: [[-.14, .34], [.14, .34], [0, .34], [0, .45]], balaclava: [[-.2, .3], [-.08, .3], [0, .34]] }[cat] || [[.2, .55], [.1, .5], [0, .5], [-.15, .5]];
      const ring = this.tagAnchor; // bags: the string loops through a ring (no tagging pin pushed through leather)
      const hits = ring ? [] : spots.map(([fx, fy]) => front(cx + W * fx, clamp(box.min.y + H * fy, lo, Math.max(lo, hi)))).filter(Boolean);
      const hit = ring ? { point: ring } : cat === 'socks' ? hits.sort((p, q) => q.point.z - p.point.z)[0] : hits[0]; // a pair: tag the sock nearest the viewer, so the string stays short
      if (hit) {
        const a = hit.point.clone(); let zf = a.z; // sample the surface the card will hang over
        for (const dx of [-.1, 0, .1]) for (let k = 0; k <= 5; k++) { const h2 = front(a.x + dx * s, a.y - (ring ? .2 : 0) - k * .094 * s); if (h2) zf = Math.max(zf, h2.point.z); }
        this.addHangTag(d, a, s, cat === 'socks' ? Math.min(zf, a.z + .3) : zf, !!ring); // socks: the toe sits far in front of the cuff and must not drag the card out on a long string
      }
    }
  },
  // Labels: woven DPP label (or printed tagless) conformed to the inside back neck / waistband, plus an optional hang tag
  addTags(d, box) {
    const g = d.garment, tag = g.tag || 'woven', top = isTop(d.category), cz = (box.min.z + box.max.z) / 2, V = THREE.Vector3;
    const backZ = (x, y) => { const h = new THREE.Raycaster(new V(x, y, 20), new V(0, 0, -1)).intersectObjects(this.modelMeshes, false).filter(h => h.point.z < cz).sort((a, b) => b.point.z - a.point.z)[0]; return h ? h.point.z : null; };
    const texOf = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.userData.own = true; return t; };
    if (tag !== 'none') {
      let yc = !top && this.wb2 ? this.wb2.labelY : (top ? this.P.h / 2 - .1 : box.max.y - (d.category === 'shorts' ? .19 : .06)) - (tag === 'woven' ? .125 : .3) / 2 - (tag === 'woven' ? 0 : .02); // double waist: label sits on the inner yoke; shorts: sewn under the elastic casing, not across its gathers
      const woven = tag === 'woven', w = woven ? .25 : .3, h = woven ? .125 : .3;
      if (top && this.collarSeatBack != null) yc = Math.min(yc, this.collarSeatBack - .17 - h / 2); // built collars: under the collar seam on the back panel itself (above it the neck facing is cut away)
      const geo = new THREE.PlaneGeometry(w, h, 6, 1), p = geo.attributes.position; let ok = true;
      if (top || this.wb2) for (let i = 0; i < p.count; i++) { const z = backZ(p.getX(i), yc + p.getY(i)); if (z === null) { ok = false; break; } p.setZ(i, z + (woven ? .009 : .004)); }
      else { // waistbands are lumpy (gathers, belt loops): the label lies as one smooth panel over the highest point of each column
        const zc = []; for (let c = 0; c < 7 && ok; c++) { let zm = null; for (let k = 0; k <= 6; k++) { const z = backZ(-w / 2 + c * w / 6, yc - h / 2 + k * h / 6); if (z !== null) zm = zm === null ? z : Math.max(zm, z); } if (zm === null) ok = false; zc.push(zm); }
        if (ok) { const top2 = Math.max(...zc); for (let i = 0; i < p.count; i++) { const c = i % 7; p.setZ(i, Math.max(zc[c], top2 - .02) + (woven ? .012 : .006)); } } }
      if (ok) {
        geo.computeVertexNormals(); const t = texOf(tagCanvas(d, woven ? 'woven' : 'printed'));
        const m = this.add(geo, new THREE.MeshStandardMaterial({ map: t, roughness: woven ? .62 : .9, ...(woven ? { bumpMap: t, bumpScale: .6 } : { alphaTest: .35, polygonOffset: true, polygonOffsetFactor: -2 }) }), woven);
        m.position.y = yc;
      }
    }
    if (g.hangTag === '1') {
      const xa = top ? (this.slv ? this.slv.torsoX * .72 : .7) : (box.max.x * .5), ya = top ? (this.slv ? this.slv.torsoHem : box.min.y) + .16 : box.max.y - .07;
      const hit = new THREE.Raycaster(new V(xa, ya, 20), new V(0, 0, -1)).intersectObjects(this.modelMeshes, false)[0];
      if (hit) this.addHangTag(d, hit.point.clone());
    }
  },
  // The shorts model has its drawcords fused into the one mesh. Find them as loose pieces (narrow, tall, in front of
  // the body), move their triangles to a mesh of their own with a cord material, and finish them with metal tips
  // and eyelets where they leave the waistband. No cords found = nothing changes.
  splitDrawcord(d, box) {
    const g = d.garment, m = this.torso, src = m?.geometry; if (!src?.index) return; m.updateMatrixWorld(true);
    const P = src.attributes.position, ix = src.index.array, n = P.count, V = THREE.Vector3, v = new V();
    src.computeBoundingBox(); const q = 1 / (src.boundingBox.getSize(new V()).length() * 4e-4), key = new Map(), id = new Int32Array(n); let u = 0;
    for (let i = 0; i < n; i++) { const k = Math.round(P.getX(i) * q) + ',' + Math.round(P.getY(i) * q) + ',' + Math.round(P.getZ(i) * q); let w = key.get(k); if (w === undefined) { w = u++; key.set(k, w); } id[i] = w; }
    const par = new Int32Array(u).map((_, i) => i), find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (let t = 0; t < ix.length; t += 3) { const a = find(id[ix[t]]); par[find(id[ix[t + 1]])] = a; par[find(id[ix[t + 2]])] = a; }
    const comps = new Map(), wp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const r = find(id[i]); v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); wp.set([v.x, v.y, v.z], i * 3); let c = comps.get(r); if (!c) comps.set(r, c = { r, n: 0, b: new THREE.Box3() }); c.n++; c.b.expandByPoint(v); }
    const W = box.max.x - box.min.x, H = box.max.y - box.min.y, cz = (box.min.z + box.max.z) / 2, all = [...comps.values()];
    const cords = all.filter(c => c.n < n * .2 && c.b.max.x - c.b.min.x < W * .1 && c.b.max.y - c.b.min.y > H * .15 && c.b.min.z > cz);
    if (!cords.length) return;
    const tips = all.filter(c => !cords.includes(c) && c.n < 400 && c.b.max.y - c.b.min.y < H * .1 && c.b.min.z > cz && cords.some(k => c.b.min.x > k.b.min.x - W * .04 && c.b.max.x < k.b.max.x + W * .04));
    const isCord = new Set([...cords, ...tips].map(c => c.r)), keep = [], cut = [];
    for (let t = 0; t < ix.length; t += 3) (isCord.has(find(id[ix[t]])) ? cut : keep).push(ix[t], ix[t + 1], ix[t + 2]);
    const body = src.clone(); body.setIndex(keep); m.geometry = body; // never edit the cached model geometry
    const cg = src.clone(); cg.setIndex(cut);
    const col = g.trim && g.trim.toUpperCase() !== '#EEF1F9' ? g.trim : shade(g.color, lum(g.color) > .5 ? -.22 : .28); // untouched trim = tonal cord
    const cm = this.fabricMat(col, 'twill', false, 30, 18); fabricFX(cm, { tile: 26, finish: 'none', distress: 'none', seed: 0, cat: 1, woven: true, box, bleach: '#eeece6' }); cm.bumpScale = 2.2; cm.roughness = .92;
    const cord = new THREE.Mesh(cg, cm); cord.position.copy(m.position); cord.quaternion.copy(m.quaternion); cord.scale.copy(m.scale); cord.castShadow = cord.receiveShadow = true; cord.name = 'Drawcord'; m.parent.add(cord);
    const metal = new THREE.MeshStandardMaterial({ color: '#9a9ca1', metalness: 1, roughness: .28, envMapIntensity: 2 });
    cords.forEach(c => {
      const lo = new V(), hi = new V(); let nl = 0, nh = 0, ymin = c.b.min.y;
      tips.forEach(t => { if (t.b.min.x > c.b.min.x - W * .04 && t.b.max.x < c.b.max.x + W * .04) ymin = Math.min(ymin, t.b.min.y); });
      for (let i = 0; i < n; i++) { if (find(id[i]) !== c.r) continue; const y = wp[i * 3 + 1]; if (y < c.b.min.y + .03) { lo.x += wp[i * 3]; lo.z += wp[i * 3 + 2]; nl++; } if (y > c.b.max.y - .02) { hi.x += wp[i * 3]; hi.z += wp[i * 3 + 2]; nh++; } }
      if (nl) { const ag = this.add(new THREE.CylinderGeometry(.017, .015, .085, 20), metal); ag.position.set(lo.x / nl, ymin + .035, lo.z / nl); } // crimped metal tip
      if (nh) { const x = hi.x / nh, y = c.b.max.y - .012, hit = new THREE.Raycaster(new V(x, y + .03, box.max.z + 2), new V(0, 0, -1)).intersectObject(m, false)[0], z = hit ? hit.point.z : hi.z / nh - .01;
        const ey = this.add(new THREE.TorusGeometry(.026, .008, 10, 28), metal); ey.position.set(x, y, z + .003); ey.scale.z = .6; } // eyelet where the cord leaves the casing
    });
    // Branding woven along the cord: the DPP mark, a line of text, or both, repeating down each cord and reading top to bottom.
    const brand = g.cordBrand || 'none'; if (brand === 'none') return;
    const ink = g.cordInk || (lum(col) > .5 ? '#14172B' : '#EEF1F9'), txt = String(g.cordText ?? TAG_TEXT).trim().toUpperCase(), showT = brand !== 'logo' && txt, showL = brand !== 'text';
    if (!showT && !showL) return;
    const Hc = 96, font = '800 50px "Inter"', meas = TEX.canvas(8, 8, x => { x.font = font; x.letterSpacing = '7px'; x._w = x.measureText(txt).width; }).getContext('2d'); meas.font = font; meas.letterSpacing = '7px';
    const tw = showT ? Math.ceil(meas.measureText(txt).width) : 0, lw = showL ? 120 : 0, gap = 70, Wc = Math.min(4096, tw + lw + gap * (showT && showL ? 2 : 1));
    const cv = TEX.canvas(Wc, Hc, x => { x.clearRect(0, 0, Wc, Hc); let px = gap / 2; if (showL) { Mark.draw(x, px + lw / 2, Hc / 2, lw * .92, Hc * .8, ink); px += lw + gap; } if (showT) { x.font = font; x.letterSpacing = '7px'; x.fillStyle = ink; x.textBaseline = 'middle'; x.textAlign = 'left'; x.fillText(txt, px, Hc / 2 + 3); } });
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16; tex.wrapS = THREE.RepeatWrapping; tex.userData.own = true;
    const bm = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: .3, roughness: .85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    cord.updateMatrixWorld(true); const rc = new THREE.Raycaster(), fwd = new V(0, 0, -1);
    cords.forEach(c => {
      const rows = []; // walk down the cord: centre, front surface and width at each height
      for (let y = c.b.max.y - .07; y > c.b.min.y + .1; y -= .012) { let x0 = null, x1 = null, zf = -1e9; for (let i = 0; i <= 10; i++) { const x = lerp(c.b.min.x - .005, c.b.max.x + .005, i / 10); rc.set(new V(x, y, box.max.z + 2), fwd); const h = rc.intersectObject(cord, false)[0]; if (h) { x0 ??= x; x1 = x; zf = Math.max(zf, h.point.z); } } if (x0 !== null) rows.push([(x0 + x1) / 2, y, zf, x1 - x0]); }
      if (rows.length < 8) return;
      const wd = rows.map(r => r[3]).sort((p, q) => p - q)[rows.length >> 1] || .03, w = Math.max(.016, wd * .7), pts = rows.map((r, i) => { const a = rows[Math.max(0, i - 2)], b = rows[Math.min(rows.length - 1, i + 2)]; return new V((a[0] + r[0] + b[0]) / 3, r[1], Math.max(a[2], r[2], b[2])); });
      this.ribbon(pts, pts.map(() => new V(0, 0, 1)), pts.map(() => new V(1, 0, 0)), 0, w, .004, bm, w * Wc / Hc);
    });
  },
  // Pants cut on the studio's jeans model (a relaxed straight leg, close to the old baggy fit). Each leg is sliced
  // horizontally and measured (half the cross-section's girth ≈ the flat ½ measurement), then scaled about its own centre
  // line toward the tech pack's thigh, knee and opening at that height. The model's folds stay; only the cut changes.
  // Never widens. Sweatpants also taper into the cuff and bunch above it. Returns each leg's hem centre for the cuffs.
  shapeLegs(d, obj, box) {
    const g = d.garment, sweat = pantStyle(g) === 'sweat', v = new THREE.Vector3(), recs = [];
    obj.updateMatrixWorld(true);
    obj.traverse(o => { if (!o.isMesh || !o.geometry.index) return; o.geometry = o.geometry.clone(); const p = o.geometry.attributes.position, W = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; } recs.push({ o, p, W }); });
    if (!recs.length) return null;
    const y0 = box.min.y, cx = (box.min.x + box.max.x) / 2;
    const slice = (y, side) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, n = 0, mid = false;
      for (const { o, W } of recs) { const a = o.geometry.index.array; for (let t = 0; t < a.length; t += 3) for (let e = 0; e < 3; e++) {
        const A = a[t + e] * 3, B = a[t + (e + 1) % 3] * 3, ya = W[A + 1], yb = W[B + 1]; if ((ya - y) * (yb - y) >= 0) continue;
        const f = (y - ya) / (yb - ya), x = W[A] + (W[B] - W[A]) * f; if (Math.abs(x - cx) < .012) mid = true; if (!side || (x - cx) * side <= 0) continue;
        const z = W[A + 2] + (W[B + 2] - W[A + 2]) * f; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); n++; } }
      return { mid, s: n > 2 ? { x: (x0 + x1) / 2, z: (z0 + z1) / 2, hc: Math.PI * Math.sqrt((((x1 - x0) / 2) ** 2 + ((z1 - z0) / 2) ** 2) / 2) * 10 } : null }; };
    let crotch = null; for (let y = y0 + .3 * (box.max.y - y0); y < box.max.y; y += .01) if (slice(y, 0).mid) { crotch = y; break; }
    if (!crotch) return null;
    const pv = (code, def) => num((d.pom?.rows || []).find(r => r.code === code)?.base) || def;
    const ins = (crotch - y0) * 10, at = inchesUp => clamp(inchesUp / ins, 0, 1), cuffH = .3;
    // target flat ½ (inches) along the leg, t = 0 at the hem, 1 at the crotch
    const K = sweat ? [[0, pv('O1', 4.75) * .94], [at(cuffH * 10), pv('O1', 4.75) * .94], [at(cuffH * 10 + 1.2), pv('O1', 4.75) * 1.45], [at(ins - 14), pv('K1', 9.5)], [at(ins - 1), pv('T1', 12.5)], [1, pv('T1', 12.5) * 1.05]]
      : [[0, pv('O1', 8)], [at(ins - 14), pv('K1', 9)], [at(ins - 1), pv('T1', 12)], [1, pv('T1', 12) * 1.05]];
    const target = t => { for (let i = 1; i < K.length; i++) if (t <= K[i][0]) { const [a, va] = K[i - 1], [b, vb] = K[i]; return lerp(va, vb, b > a ? (t - a) / (b - a) : 1); } return K[K.length - 1][1]; };
    const NB = 40, legs = [-1, 1].map(side => { const B = []; for (let b = 0; b <= NB; b++) B.push(slice(y0 + .004 + (crotch - y0 - .008) * b / NB, side).s);
      for (let b = 0; b <= NB; b++) if (!B[b]) B[b] = B[b - 1] || B.find(Boolean); // gaps (a fold edge-on) take the neighbour
      const sm = (k, w) => B.map((_, b) => { let s = 0, n = 0; for (let j = -w; j <= w; j++) { const q = B[clamp(b + j, 0, NB)]; s += q[k]; n++; } return s / n; });
      const X = sm('x', 2), Z = sm('z', 2), HC = sm('hc', 3);
      return { side, X, Z, F: HC.map((hc, b) => { const t = b / NB; return lerp(clamp(target(t) / hc, .45, 1), 1, sm01(.9, 1, t)); }) }; });
    const bunchTop = y0 + cuffH + .32;
    for (const { o, p, W } of recs) {
      const inv = o.matrixWorld.clone().invert();
      for (let i = 0; i < p.count; i++) {
        const x = W[i * 3], y = W[i * 3 + 1], z = W[i * 3 + 2]; if (y >= crotch) continue;
        const L = legs[x < cx ? 0 : 1], fb = clamp((y - y0) / (crotch - y0), 0, 1) * NB, b0 = Math.min(NB - 1, Math.floor(fb)), u = fb - b0;
        const lx = lerp(L.X[b0], L.X[b0 + 1], u), lz = lerp(L.Z[b0], L.Z[b0 + 1], u); let f = lerp(L.F[b0], L.F[b0 + 1], u);
        if (sweat && y < bunchTop && y > y0 + cuffH - .02) { // stacked folds above the cuff: rings of gathered cloth, each a little askew
          const env = sm01(y0 + cuffH - .02, y0 + cuffH + .05, y) * (1 - sm01(bunchTop - .14, bunchTop, y)), a = Math.atan2(z - lz, x - lx);
          f *= 1 + env * (.075 * Math.sin(y * 95 + a * 1.3 + L.side) + .035 * Math.sin(y * 210 - a * 2 + 1.7)); }
        v.set(lx + (x - lx) * f, y, lz + (z - lz) * f).applyMatrix4(inv); p.setXYZ(i, v.x, v.y, v.z);
      }
      p.needsUpdate = true;
    }
    // sweatpants: the cuff is coaxial with the leg just above it, and everything below its top edge tucks inside it
    const rc = pv('O1', 4.75) / Math.PI / 10, bc = clamp(Math.round((cuffH + .06) / (crotch - y0) * NB), 0, NB), hems = legs.map(L => ({ x: L.X[bc], z: L.Z[bc], r: rc }));
    if (sweat) for (const { o, p } of recs) {
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); const top = y0 + cuffH; if (v.y > top + .02) continue;
        const h = hems[v.x < cx ? 0 : 1], dx = v.x - h.x, dz = v.z - h.z, r = Math.hypot(dx, dz), rm = lerp(rc * .9, rc * 1.25, sm01(top - .01, top + .02, v.y));
        if (r <= rm) continue; v.x = h.x + dx * rm / r; v.z = h.z + dz * rm / r; v.applyMatrix4(o.matrixWorld.clone().invert()); p.setXYZ(i, v.x, v.y, v.z);
      }
    }
    for (const { o } of recs) { weldNormals(o.geometry); o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere(); }
    return { crotch, cuffH, hems };
  },
  // Sweatpants: a gathered elastic waistband over the jeans waist (it covers the belt loops and button), drawcords through
  // two eyelets at centre front, and 3" 2x2 rib cuffs at the hems. Everything is built round the traced waist and the
  // leg hems found by shapeLegs, in the body colour and fabric.
  addSweatDetails(d, box, legs, fx) {
    const g = d.garment, W = this.waist; if (!W) return;
    const { N } = W, Hb = .2, eo = .024, th = .014, col = g.color;
    const sm = (a, b, x) => sm01(a, b, x);
    // the jeans waistband, its belt loops and button go: the elastic band is the waistband now (cut edges sit under it)
    { const vv = new THREE.Vector3(), fOf = (x, z) => (((Math.PI / 2 - Math.atan2(z - W.cz, x - W.cx)) / (Math.PI * 2) * N) % N + N) % N;
      this.modelMeshes.forEach(m => { const geo = m.geometry, p = geo.attributes.position, ix = geo.index; if (!ix) return; m.updateMatrixWorld(true);
        const up = new Uint8Array(p.count); for (let i = 0; i < p.count; i++) { vv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); up[i] = vv.y > W.mix(W.Y, fOf(vv.x, vv.z)) - Hb + .006 ? 1 : 0; }
        const a = ix.array, out = []; for (let t = 0; t < a.length; t += 3) if (!(up[a[t]] && up[a[t + 1]] && up[a[t + 2]])) out.push(a[t], a[t + 1], a[t + 2]);
        if (out.length !== a.length) { const g2 = geo.clone(); g2.setIndex(out); m.geometry = g2; } }); }
    // how far the body stands out just under the band, round the waist: the band must clear it everywhere (no ledge)
    const need = new Float32Array(N).fill(0);
    { const vv = new THREE.Vector3(); this.modelMeshes.forEach(m => { const p = m.geometry.attributes.position, ix = m.geometry.index; if (!ix) return; for (const i of new Set(ix.array)) { vv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        const a = Math.atan2(vv.z - W.cz, vv.x - W.cx), f = (((Math.PI / 2 - a) / (Math.PI * 2) * N) % N + N) % N, fi = Math.round(f) % N, yw = W.mix(W.Y, f);
        if (vv.y < yw - Hb - .08 || vv.y > yw - Hb + .03) continue; need[fi] = Math.max(need[fi], Math.hypot(vv.x - W.cx, vv.z - W.cz) - W.mix(W.R, f)); } });
      for (let k = 0; k < 3; k++) { const c = Array.from(need); for (let i = 0; i < N; i++) need[i] = Math.max(c[i], (c[(i + N - 1) % N] + c[i] + c[(i + 1) % N]) / 3); } }
    const lift = t => { const f = t * N, i = Math.floor(f) % N; return Math.max(0, lerp(need[i], need[(i + 1) % N], f - Math.floor(f)) + .004 - eo); };
    const gather = f => { const a = f / N * Math.PI * 2; return (Math.sin(a * 52 + .7) + .55 * Math.sin(a * 87 + 2.2) + .4 * Math.sin(a * 23 + 1.1)) / 1.95; };
    const rows = [{ y: -Hb - .012, k: 1, off: eo - .02, v: 0, c: .45 }];
    for (let j = 0; j <= 12; j++) { const s = j / 12, y = lerp(-Hb, -th / 2, s); rows.push({ y, k: 1, off: eo + .006 * Math.sin(s * Math.PI), g: .0045 * (.4 + .6 * Math.sin(s * Math.PI)), v: (y + Hb) * 2.4, c: lerp(.62, 1, sm(0, .2, s)) }); }
    for (let j = 1; j <= 6; j++) { const a = j / 6 * Math.PI; rows.push({ y: -th / 2 + Math.sin(a) * th / 2, k: 1, off: eo - th / 2 + Math.cos(a) * th / 2, g: .0045 * .4, v: (Hb + j * .005) * 2.4, c: 1 }); }
    rows.push({ y: -Hb * .7, k: 1, off: eo - th, v: Hb * 4, c: .55 });
    const cloth = () => { const m = this.fabricMat(col, g.fabric, false, 6, 2); m.vertexColors = true; fabricFX(m, { ...fx, edge: false }); return m; };
    const band = this.add(this.ringGeo(W, rows, { gather, lift, uScale: 2.4 }), cloth()); this.modelMeshes.push(band);
    this._band = { Hb, th }; // the channel rows through the band are laid as raised thread with the rest (addJeanStitch)
    // drawcords: out of two eyelets at centre front, hanging over the front of the pants (a coarse front heightfield
    // from the mesh keeps them on the cloth)
    const cell = .025, hf = new Map(), vv = new THREE.Vector3();
    this.modelMeshes.forEach(m => { if (m === band) return; const p = m.geometry.attributes.position; m.updateMatrixWorld(true); for (let i = 0; i < p.count; i++) { vv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (Math.abs(vv.x - W.cx) > .25) continue; const k = Math.round(vv.x / cell) + ',' + Math.round(vv.y / cell); hf.set(k, Math.max(hf.get(k) ?? -9, vv.z)); } });
    const zAt = (x, y) => { let z = -9; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) z = Math.max(z, hf.get((Math.round(x / cell) + i) + ',' + (Math.round(y / cell) + j)) ?? -9); return z; };
    const fy = W.Y[0], fz = W.cz + W.R[0] + eo + lift(0) + .006, eyeY = fy - Hb * .52;
    const cordCol = g.trim && g.trim.toUpperCase() !== '#EEF1F9' ? g.trim : shade(col, lum(col) > .5 ? -.2 : .25);
    const cordM = new THREE.MeshStandardMaterial({ color: cordCol, roughness: .88, bumpMap: TEX.repeat(TEX.weave('twill'), 40, 2), bumpScale: .8 });
    const metal = new THREE.MeshStandardMaterial({ color: '#b9b6ae', metalness: .9, roughness: .32 }), tipM = new THREE.MeshStandardMaterial({ color: shade(cordCol, -.15), roughness: .4, metalness: .2 });
    [-1, 1].forEach(sd => {
      const ex = W.cx + sd * .062, pts = [];
      for (let k = 0; k <= 22; k++) { const s = k / 22, y = eyeY - s * .62, x = ex + sd * (.006 + .03 * s * s) + .008 * Math.sin(s * 5 + sd); const surf = y > fy - Hb - .01 ? fz : zAt(x, y) + .009; pts.push(new THREE.Vector3(x, y, Math.max(surf, k ? 0 : fz) + (k === 0 ? .004 : 0))); }
      const curve = new THREE.CatmullRomCurve3(pts), cord = this.add(new THREE.TubeGeometry(curve, 80, .0058, 10), cordM);
      cord.name = 'Drawcord';
      const ey = this.add(new THREE.TorusGeometry(.0105, .0035, 10, 28), metal); ey.position.set(ex, eyeY, fz + .001);
      const end = pts[pts.length - 1], dir = end.clone().sub(pts[pts.length - 2]).normalize(), tip = this.add(new THREE.CylinderGeometry(.0068, .0062, .045, 16), tipM);
      tip.position.copy(end).addScaledVector(dir, .02); tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().negate());
    });
    // rib cuffs
    if (legs) legs.hems.forEach(h => {
      const r = h.r, y0 = box.min.y, H = legs.cuffH, R = [], NA = 72, prof = [];
      prof.push([-.004, .9]); for (let j = 0; j <= 10; j++) { const s = j / 10; prof.push([s * H, 1 + .035 * Math.sin(s * Math.PI) - .02 * (1 - sm(0, .15, s))]); } prof.push([H + .008, .96]);
      const pos = [], uv = [], idx = [], circ = Math.PI * 2 * r;
      prof.forEach(([y, k], j) => { for (let a = 0; a <= NA; a++) { const t = a / NA * Math.PI * 2; pos.push(h.x + Math.sin(t) * r * k * 1.03, y0 + y, h.z + Math.cos(t) * r * k * .97); uv.push(a / NA * circ, j / (prof.length - 1)); } });
      for (let j = 0; j < prof.length - 1; j++) for (let a = 0; a < NA; a++) { const i0 = j * (NA + 1) + a, i1 = i0 + 1, i2 = i0 + NA + 1, i3 = i2 + 1; idx.push(i0, i1, i2, i1, i3, i2); } // outward-facing
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
      const m = this.fabricMat(col, g.fabric, true, 7 / 3, 1); m.roughness = .95; m.sheen = .55; fabricFX(m, { ...fx, edge: false, uv: true });
      const cuff = this.add(geo, m); this.modelMeshes.push(cuff);
    });
  },
  // Jeans topstitching, laid on the mesh by raycasts: twin rows round the waistband (top and bottom edge), the fly's
  // J-stitch (twin needle, wearer's left, bar-tacked at the curve), and a chain-stitch row round each hem. Denim takes
  // the classic gold-copper thread unless a stitch colour is picked; other fabrics take the tonal thread.
  addJeanStitch(d, box, legs) {
    const sweat = pantStyle(d.garment) === 'sweat', g = d.garment, W = this.waist, V3 = THREE.Vector3, rc = new THREE.Raycaster(), ms = this.modelMeshes, mm = .003937;
    const own = g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() && g.stitch.toUpperCase() !== '#EEF1F9', col = own ? g.stitch : sweat ? (lum(g.color) > .55 ? shade(g.color, -.3) : shade(g.color, .28)) : g.fabric === 'denim' ? '#C8913A' : threadOf(g);
    const hit = (o, dir) => { rc.set(o, dir); const h = rc.intersectObjects(ms, false)[0]; if (!h) return null; const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate(); if (n.dot(dir) > 0) n.negate(); return { p: h.point, n }; };
    const spots = [], st = new THREE.CapsuleGeometry(.3 * mm, 2.3 * mm, 2, 5), M = new THREE.Matrix4();
    const lay = pts => { if (pts.length < 2) return; const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + pts[i].p.distanceTo(pts[i - 1].p)); const pitch = 3.2 * mm;
      for (let s = pitch / 2, i = 0; s < L.at(-1); s += pitch) { while (i < L.length - 2 && L[i + 1] < s) i++; const a = pts[i], b = pts[i + 1]; if (b.p.distanceTo(a.p) > .04) continue; const u = (s - L[i]) / Math.max(1e-9, L[i + 1] - L[i]), p = a.p.clone().lerp(b.p, u), n = a.n.clone().lerp(b.n, u).normalize(), t = b.p.clone().sub(a.p).normalize(), x = t.clone().cross(n).normalize();
        spots.push(new THREE.Matrix4().makeBasis(x, t, x.clone().cross(t)).setPosition(p.addScaledVector(n, .0011))); } };
    const rayAt = (cx, cz, a, y, rMax) => { const o = new V3(cx + Math.sin(a) * 1.2, y, cz + Math.cos(a) * 1.2), dir = new V3(cx, y, cz).sub(o).normalize(); rc.set(o, dir);
      for (const q of rc.intersectObjects(ms, false)) { if (Math.hypot(q.point.x - cx, q.point.z - cz) > rMax || (q.point.x - cx) * Math.sin(a) + (q.point.z - cz) * Math.cos(a) < .04) continue; /* near side only: under a raised hem the ray would meet the inside of the back */ const n = q.face ? q.face.normal.clone().transformDirection(q.object.matrixWorld) : dir.clone().negate(); if (n.dot(dir) > 0) n.negate(); return { p: q.point, n }; } return null; }; // rMax: only this leg's own surface (a ray from the inside passes the other leg first)
    const ring = (cx, cz, yAt, K = 160, rMax = 9) => { const pts = []; for (let k = 0; k <= K; k++) { const a = k / K * Math.PI * 2, h = rayAt(cx, cz, a, yAt(a), rMax); if (h) pts.push(h); else { lay(pts); pts.length = 0; } } lay(pts); };    const N = W.N, topAt = a => W.mix(W.Y, ((a / (Math.PI * 2) * N) % N + N) % N);
    if (sweat) { // the elastic band carries its own channel rows; the rib cuffs carry a twin-needle coverstitch just under their top edge
      if (legs) legs.hems.forEach(h => [-.012, -.02].forEach(o => ring(h.x, h.z, () => box.min.y + legs.cuffH + o, 120, .55)));
      { const { Hb, th } = this._band || { Hb: .2, th: .014 }; [.25, .5, .75].forEach(s => ring(W.cx, W.cz, a => topAt(a) - Hb + s * (Hb - th), 200)); } // 3 channel rows through the elastic band
      if (spots.length) { const si = new THREE.InstancedMesh(st, new THREE.MeshStandardMaterial({ color: col, roughness: .72 }), spots.length); spots.forEach((m, i) => si.setMatrixAt(i, m)); si.name = 'Topstitching'; this.root.add(si); } return; }
    [.022, .03, .128, .136].forEach(o => ring(W.cx, W.cz, a => topAt(a) - o)); // waistband: twin rows top and bottom
    // hems: a cut hem is rarely level (the back drops), so the hem line is found per bearing (lowest cloth on that side), smoothed
    if (legs) legs.hems.forEach(h => { const K = 48, lows = []; for (let k = 0; k < K; k++) { const a = k / K * Math.PI * 2; let lo = box.min.y - .01, hi = box.min.y + .5; if (!rayAt(h.x, h.z, a, hi, .55)) { lows.push(null); continue; } for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (rayAt(h.x, h.z, a, m, .55)) hi = m; else lo = m; } lows.push(hi); }
      const ok = lows.filter(v => v !== null); if (!ok.length) return; let Ls = lows.map(v => v ?? Math.min(...ok)); for (let p = 0; p < 3; p++) Ls = Ls.map((_, k) => (Ls[(k + K - 1) % K] + 2 * Ls[k] + Ls[(k + 1) % K]) / 4);
      const at = a => { const f = ((a / (Math.PI * 2)) * K % K + K) % K, i = Math.floor(f); return lerp(Ls[i], Ls[(i + 1) % K], f - i); };
      [.07, .078].forEach(o => ring(h.x, h.z, a => at(a) + o, 120, .55)); });
    // fly: J-stitch on the wearer's left (+x), 1 1/4" off centre, curving into centre front above the crotch
    const yT = W.Y[0] - .15, yB = Math.max((legs?.crotch ?? yT - .7) + .08, yT - .55), front = new V3(0, 0, -1);
    [.125, .137].forEach(off => { const pts = []; for (let k = 0; k <= 40; k++) { const s = k / 40, y = s < .8 ? lerp(yT, yB + .04, s / .8) : yB + .04 - Math.sin((s - .8) / .2 * Math.PI / 2) * (.04 + off * .25), x = W.cx + (s < .8 ? off : off * Math.cos((s - .8) / .2 * Math.PI / 2)); const h = hit(new V3(x, y, W.cz + 2), front); if (h) pts.push(h); } lay(pts); });
    { const h = hit(new V3(W.cx + .012, yB, W.cz + 2), front); if (h) for (let k = -3; k <= 3; k++) { const p = h.p.clone().add(new V3(k * .0022, 0, 0)).addScaledVector(h.n, .0013); spots.push(new THREE.Matrix4().makeBasis(new V3(1, 0, 0), new V3(0, 1, 0), new V3(0, 0, 1)).setPosition(p)); } } // bar tack
    if (!spots.length) return; const thread = new THREE.MeshStandardMaterial({ color: col, roughness: .72 }), si = new THREE.InstancedMesh(st, thread, spots.length); spots.forEach((m, i) => si.setMatrixAt(i, m)); si.name = 'Topstitching'; this.root.add(si);
  },
  // Belt loops (LOOPS). The model's four front/back loops are fused into its mesh and stay; they're found in the mesh
  // (not assumed) so bartacks land on them. Its centre back is two crossed straps, not a loop: that's cut out, the hole
  // covered with a patch in the body's own material (the fabric is projected in world space, so it reads as one
  // piece), and a real CB loop built. Workwear adds two side loops.
  addLoops(d, fx) {
    const g = d.garment, kind = loopStyle(g), W = this.waist; if (!W) return;
    const N = W.N, colW = W.per / N, GOLD = '#B98A4A', V3 = THREE.Vector3, CB = N / 2;
    const fOf = (x, z) => (((Math.PI / 2 - Math.atan2(z - W.cz, x - W.cx)) / (Math.PI * 2) * N) % N + N) % N;
    const dC = (f, c) => Math.abs(((f - c + N / 2) % N + N) % N - N / 2);
    const body = this.modelMeshes.reduce((a, b) => a.geometry.attributes.position.count > b.geometry.attributes.position.count ? a : b);
    body.geometry = body.geometry.clone(); body.updateMatrixWorld(true);
    const bp = body.geometry.attributes.position, nV = bp.count, F = new Float32Array(nV), DY = new Float32Array(nV), RR = new Float32Array(nV), vv = new V3();
    for (let i = 0; i < nV; i++) { vv.fromBufferAttribute(bp, i).applyMatrix4(body.matrixWorld); F[i] = fOf(vv.x, vv.z); DY[i] = vv.y - W.mix(W.Y, F[i]); RR[i] = Math.hypot(vv.x - W.cx, vv.z - W.cz) - W.mix(W.R, F[i]); }
    const usedV = [...new Set(body.geometry.index.array)];
    const YB = 15, dyS = .02, bin = dy => clamp(Math.floor(-dy / dyS), 0, YB - 1);
    // a detail standing proud of the band at column c: the band's own radius per height from the columns either side
    const proud = (c, inner, o0, o1, thr, low) => { const bl = Array.from({ length: YB }, () => []);
      usedV.forEach(i => { const e = dC(F[i], c); if (e >= o0 && e <= o1 && DY[i] < .01 && DY[i] > -YB * dyS) bl[bin(DY[i])].push(RR[i]); });
      const med = bl.map(a => a.length ? a.sort((x, y) => x - y)[a.length >> 1] : null); for (let k = 0; k < YB; k++) if (med[k] == null) med[k] = med[k - 1] ?? 0;
      const sm = med.map((v, k) => (med[Math.max(0, k - 1)] + 2 * v + med[Math.min(YB - 1, k + 1)]) / 4);
      const base = dy => { const q = clamp(-Math.min(dy, 0) / dyS - .5, 0, YB - 1), k = Math.floor(q), t = q - k; return lerp(sm[k], sm[Math.min(YB - 1, k + 1)], t); }; // smooth in height: no steps
      const up = usedV.filter(i => dC(F[i], c) < inner && DY[i] < .03 && DY[i] > low && RR[i] > base(DY[i]) + thr);
      return { base, up }; };
    // centre back: cut the crossed straps, patch the band
    const X = proud(CB, 9, 10, 16, .02, -.19), cut = new Set(X.up); // the straps stand 4-6mm proud; the CB seat seam below them only ~2
    if (cut.size) {
      const ix = body.geometry.index.array, keep = []; let bot = 0; X.up.forEach(i => { bot = Math.min(bot, DY[i]); });
      for (let it = 0; it < 4; it++) { const add = []; for (let t = 0; t < ix.length; t += 3) { const a = ix[t], b = ix[t + 1], c = ix[t + 2]; if (!(cut.has(a) || cut.has(b) || cut.has(c))) continue; [a, b, c].forEach(i => { if (!cut.has(i) && DY[i] > bot - .012 && dC(F[i], CB) < 10 && RR[i] > X.base(DY[i]) + .007) add.push(i); }); } if (!add.length) break; add.forEach(i => cut.add(i)); } // the straps' edges and tips
      for (let t = 0; t < ix.length; t += 3) { if (!(cut.has(ix[t]) || cut.has(ix[t + 1]) || cut.has(ix[t + 2]))) { keep.push(ix[t], ix[t + 1], ix[t + 2]); continue; } for (let k = 0; k < 3; k++) bot = Math.min(bot, DY[ix[t + k]]); } // the hole reaches the lowest corner of any cut triangle
      body.geometry.setIndex(keep);
      const pos = [], idx = [], ns = 24, nu = 28, top = -.0015, low = bot - .006, hw = 10;
      for (let i = 0; i <= ns; i++) { const dy = lerp(top, low, i / ns); for (let j = 0; j <= nu; j++) { const f = CB + (j / nu - .5) * 2 * hw, r = X.base(dy) - .0006, a = W.ang(f), R = W.mix(W.R, f) + r; pos.push(W.cx + Math.cos(a) * R, W.mix(W.Y, f) + dy, W.cz + Math.sin(a) * R); } }
      for (let i = 0; i < ns; i++) for (let j = 0; j < nu; j++) { const a = i * (nu + 1) + j, b = a + 1, c = a + nu + 1, e = c + 1; idx.push(a, c, b, b, c, e); }
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); pg.setIndex(idx); pg.computeVertexNormals();
      const nrm = pg.attributes.normal, ctr = new V3(W.cx, 0, W.cz); for (let i = 0; i < nrm.count; i++) { vv.set(pos[i * 3] - ctr.x, 0, pos[i * 3 + 2] - ctr.z); if (vv.dot(new V3(nrm.getX(i), 0, nrm.getZ(i))) < 0) { pg.setIndex(idx.map((v, k) => k % 3 === 1 ? idx[k + 1] : k % 3 === 2 ? idx[k - 1] : v)); pg.computeVertexNormals(); break; } }
      const patch = this.add(pg, body.material); this.modelMeshes.push(patch);
    }
    // the model's four loops, measured
    const model = [15, 51, 93, 129].map(c => { const P = proud(c * N / 144, 3, 4, 8, .005, -.19); if (P.up.length < 4) return null; let s = 0, t = -9, b = 9; P.up.forEach(i => { s += ((F[i] - c * N / 144 + N / 2) % N + N) % N - N / 2; t = Math.max(t, DY[i]); b = Math.min(b, DY[i]); }); return { f: c * N / 144 + s / P.up.length, top: t, bot: b }; }).filter(Boolean);
    const built = kind === 'work' ? [CB, N / 4, N * 3 / 4] : [CB];
    // the outer surface per column and height below the waist line, model loops included
    const surf = new Float32Array(N * YB).fill(0);
    this.modelMeshes.forEach(m => { const p = m.geometry.attributes.position, ix = m.geometry.index; if (!ix) return; m.updateMatrixWorld(true);
      for (const i of new Set(ix.array)) { vv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); const f = (((Math.PI / 2 - Math.atan2(vv.z - W.cz, vv.x - W.cx)) / (Math.PI * 2) * N) % N + N) % N, dy = vv.y - W.mix(W.Y, f);
        if (dy > .02 || dy < -YB * dyS) continue; const k = (Math.round(f) % N) * YB + clamp(Math.floor(-dy / dyS), 0, YB - 1); surf[k] = Math.max(surf[k], Math.hypot(vv.x - W.cx, vv.z - W.cz) - W.mix(W.R, f)); } });
    const outAt = (f, dy, hw) => { let r = 0; const b = clamp(Math.floor(-dy / dyS), 0, YB - 1); for (let c = Math.floor(f - hw / colW) - 1; c <= Math.ceil(f + hw / colW) + 1; c++) for (let q = Math.max(0, b - 1); q <= Math.min(YB - 1, b + 1); q++) r = Math.max(r, surf[(c % N + N) % N * YB + q]); return r; };
    const pt = (f, dy, off) => { const a = W.ang(f), R = W.mix(W.R, f) + off; return [W.cx + Math.cos(a) * R, W.mix(W.Y, f) + dy, W.cz + Math.sin(a) * R]; };
    const L = .215, sTop = .004; // loop: from just over the waistband top edge to ~5/8" below the waistband
    const dyOf = s => lerp(sTop, -L, s);
    const strip = (f0, wOf, offOf, s0, s1, ns, nu, wrap) => { // a surface across the loop (u) and down it (s); wrap: fold the long edges back toward the body
      const pos = [], uv = [], idx = [], us = []; if (wrap) us.push(-.5); for (let j = 0; j <= nu; j++) us.push(-.5 + j / nu); if (wrap) us.push(.5);
      for (let i = 0; i <= ns; i++) { const s = lerp(s0, s1, i / ns), w = wOf(s); us.forEach((u, j) => { const edge = wrap && (j === 0 || j === us.length - 1); pos.push(...pt(f0 + u * w / colW, dyOf(s), offOf(s) - (edge ? .0045 : 0))); uv.push(u + .5, s * L / w); }); }
      const C = us.length; for (let i = 0; i < ns; i++) for (let j = 0; j < C - 1; j++) { const a = i * C + j, b = a + 1, c = a + C, e = c + 1; idx.push(a, c, b, b, c, e); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); return geo; };
    const dpp = LOOPS[kind].group === 'DPP', tackCol = dpp ? GOLD : shade(g.color, lum(g.color) > .5 ? -.3 : .3);
    const tackM = new THREE.MeshStandardMaterial({ color: tackCol, roughness: .55, bumpMap: TEX.repeat(TEX.rib(), 14, 1), bumpScale: 1.2, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const tack = (f0, w, offOf, s) => { for (let k = 0; k < (dpp ? 3 : 1); k++) { const sc = s + (k - (dpp ? 1 : 0)) * .028; this.add(strip(f0, () => w * .92, x => offOf(x) + .0012, sc - .012, sc + .012, 1, 6, false), tackM, false); } };
    // bartacks on the model's own loops, at their measured ends: tonal on the standard options, DPP Gold on the DPP ones
    const sOf = dy => (sTop - dy) / (sTop + L);
    model.forEach(M => { const off = s => outAt(M.f, dyOf(s), .02); tack(M.f, .042, off, sOf(M.top) + .045); tack(M.f, .042, off, sOf(M.bot) - .045); });
    built.forEach(f0 => {
      const wOf = kind === 'passion' ? () => .0625 : kind === 'hourglass' ? s => .05 + .025 * Math.pow(Math.abs(Math.cos(Math.PI * s)), 1.4) : () => .04;
      let b0 = 0; for (let s = 0; s <= 1; s += .05) b0 = Math.max(b0, outAt(f0, dyOf(s), wOf(s) / 2)); // a loop bridges flat over whatever is under it
      const offOf = s => b0 + .0016 + .0065 * Math.pow(Math.sin(Math.PI * clamp((s - .05) / .9, 0, 1)), .6); // stands off between the bartacks, flat at them
      let mat;
      if (kind === 'passion') { // woven jacquard tape: DPP Ink ground, the line in DPP Gold, reading down the loop
        // canvas in the loop's own proportions (5/8" x 2.15"), the line kept clear of the bartacks at either end
        const CW = 256, CH = Math.round(CW * L / .0625), cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const x = cv.getContext('2d');
        x.fillStyle = '#14172B'; x.fillRect(0, 0, CW, CH); x.fillStyle = 'rgba(255,255,255,.05)'; for (let i = 0; i < CW; i += 4) x.fillRect(i, 0, 2, CH);
        x.fillStyle = '#B98A4A'; x.fillRect(0, Math.round(CW * .1), CW, 3); x.fillRect(0, CH - Math.round(CW * .1) - 3, CW, 3); // woven gold rules on the selvedges
        x.save(); x.translate(CW / 2, CH / 2); x.rotate(Math.PI / 2); x.font = '400 96px "Archivo Black", Arial Black, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
        const tw = x.measureText("DON'T POSTPONE PASSION").width, fs = Math.min(96, 96 * CH * .7 / tw); x.font = `400 ${fs}px "Archivo Black", Arial Black, sans-serif`; x.fillText("DON'T POSTPONE PASSION", 0, 2); x.restore();
        const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.userData.own = true;
        mat = new THREE.MeshPhysicalMaterial({ map: t, bumpMap: TEX.repeat(TEX.weave('twill'), 3, 14), bumpScale: .9, roughness: .7, sheen: .4, sheenRoughness: .6, sheenColor: new THREE.Color('#ffffff'), side: THREE.DoubleSide });
        const geo = strip(f0, wOf, offOf, 0, 1, 36, 10, true), uvA = geo.attributes.uv; for (let i = 0; i < uvA.count; i++) uvA.setY(i, 1 - Math.floor(i / 13) / 36); // one repeat of the line down the loop (13 = 11 columns + 2 folded edges)
        this.add(geo, mat);
      } else { mat = this.fabricMat(g.color, g.fabric, false, 6, 2); fabricFX(mat, { ...fx, edge: false }); this.add(strip(f0, wOf, offOf, 0, 1, 36, 10, true), mat); }
      if (kind === 'hourglass') { // edge-stitch round the template, 1/16" in, in DPP Gold
        const sm = new THREE.MeshStandardMaterial({ color: GOLD, roughness: .7, alphaMap: TEX.stitch(), alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        [-1, 1].forEach(sd => { const pos = [], uv = [], idx = [], n = 48; for (let i = 0; i <= n; i++) { const s = .03 + .94 * i / n, w = wOf(s), uIn = sd * (.5 - .0065 / w); [-.0018, .0018].forEach((dw, j) => { pos.push(...pt(f0 + (uIn * w + dw) / colW, dyOf(s), offOf(s) + .0011)); uv.push(s * L / .0125, j); }); }
          for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
          const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); this.add(geo, sm, false); });
      }
      tack(f0, wOf(.07), offOf, .07); tack(f0, wOf(.93), offOf, .93);
    });
  },
  // Marketplace bottoms ship with a flat cap closing the waist. Cut it out so the opening reads as an opening:
  // flat (up/down-facing) triangles near the top, flood-filled outward from the ones on the garment's axis.
  openWaist(box) {
    const top = box.max.y, V = THREE.Vector3, v = new V(), e1 = new V(), e2 = new V(), n = new V();
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, seedR = Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * .27;
    this.modelMeshes.forEach(m => {
      const geo = m.geometry, p = geo.attributes.position, ix = geo.index; if (!ix) return; m.updateMatrixWorld(true);
      const W = new Float32Array(p.count * 3), rep = new Int32Array(p.count).fill(-1), seen = new Map();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z;
        if (v.y < top - .35) continue;
        const k = Math.round(v.x * 4000) + ',' + Math.round(v.y * 4000) + ',' + Math.round(v.z * 4000); if (!seen.has(k)) seen.set(k, i); rep[i] = seen.get(k);
      }
      const idx = ix.array, flat = [], byV = new Map(), q = [], at = (i, o) => o.set(W[i * 3], W[i * 3 + 1], W[i * 3 + 2]);
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2]; if (rep[a] < 0 || rep[b] < 0 || rep[c] < 0) continue;
        at(a, v); n.crossVectors(at(b, e1).sub(v), at(c, e2).sub(v)).normalize(); if (Math.abs(n.y) < .6) continue;
        const id = flat.length; flat.push(t);
        [a, b, c].forEach(i => { const r = rep[i]; if (!byV.has(r)) byV.set(r, []); byV.get(r).push(id); });
        if (Math.hypot((W[a * 3] + W[b * 3] + W[c * 3]) / 3 - cx, (W[a * 3 + 2] + W[b * 3 + 2] + W[c * 3 + 2]) / 3 - cz) < seedR) q.push(id);
      }
      if (!q.length) return;
      const on = new Uint8Array(flat.length); q.forEach(id => on[id] = 1);
      while (q.length) { const t = flat[q.pop()]; for (let k = 0; k < 3; k++) for (const o of byV.get(rep[idx[t + k]])) if (!on[o]) { on[o] = 1; q.push(o); } }
      const kill = new Set(flat.filter((_, id) => on[id])), out = [];
      for (let t = 0; t < idx.length; t += 3) if (!kill.has(t)) out.push(idx[t], idx[t + 1], idx[t + 2]);
      const g2 = geo.clone(); g2.setIndex(out); m.geometry = g2; // the cached model geometry stays untouched
    });
  },
  // Second pass once the waist is traced: anything left sitting inside the opening (sloped parts of the cap) goes too.
  cutInside(W, box) {
    const top = box.max.y, v = new THREE.Vector3(), { N, cx, cz } = W; let cut = 0;
    const inside = () => { if (v.y < top - .4) return false; const f = ((Math.PI / 2 - Math.atan2(v.z - cz, v.x - cx)) / (Math.PI * 2) * N % N + N) % N; return Math.hypot(v.x - cx, v.z - cz) < W.mix(W.R, f) * .93 && v.y < W.mix(W.Y, f) + .01; };
    this.modelMeshes.forEach(m => {
      const geo = m.geometry, p = geo.attributes.position, ix = geo.index; if (!ix) return;
      const In = new Uint8Array(p.count); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); In[i] = inside() ? 1 : 0; }
      const idx = ix.array, out = []; for (let t = 0; t < idx.length; t += 3) if (!(In[idx[t]] && In[idx[t + 1]] && In[idx[t + 2]])) out.push(idx[t], idx[t + 1], idx[t + 2]);
      if (out.length !== idx.length) { cut += (idx.length - out.length) / 3; const g2 = geo.clone(); g2.setIndex(out); m.geometry = g2; }
    });
    return cut;
  },
  // Trace the waist opening from the inside. The model is sliced into horizontal sections; a ray from the waist axis at
  // each angle finds the inner face of the waistband (belt loops and buttons sit outside it, so they never count).
  // Column 0 is centre front (+z) and columns run toward the viewer's right, so woven text reads left to right.
  traceWaist(box, N = 144) {
    const top = box.max.y, zone = .32, step = .006, v = new THREE.Vector3(), T = [];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    this.modelMeshes.forEach(m => {
      const p = m.geometry.attributes.position, ix = m.geometry.index; if (!ix) return; m.updateMatrixWorld(true);
      const W = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; if (v.y > top - .12) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); } }
      const a = ix.array;
      for (let i = 0; i < a.length; i += 3) { const t = [0, 1, 2].flatMap(k => [W[a[i + k] * 3], W[a[i + k] * 3 + 1], W[a[i + k] * 3 + 2]]); if (Math.max(t[1], t[4], t[7]) > top - zone) T.push(t); }
    });
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ang = i => Math.PI / 2 - i / N * Math.PI * 2;
    const dir = Array.from({ length: N }, (_, i) => [Math.cos(ang(i)), Math.sin(ang(i))]);
    const K = Math.round(zone / step), hit = Array.from({ length: K }, () => new Float32Array(N).fill(Infinity));
    const pt = [0, 0, 0, 0], fOf = (x, z) => (Math.PI / 2 - Math.atan2(z, x)) / (Math.PI * 2) * N;
    for (let k = 0; k < K; k++) {
      const y = top - .002 - k * step, row = hit[k];
      for (const t of T) { // triangle ∩ plane → one segment in x/z, tested only against the rays it spans
        if (y <= Math.min(t[1], t[4], t[7]) || y >= Math.max(t[1], t[4], t[7])) continue;
        let n = 0;
        for (let e = 0; e < 3 && n < 4; e++) { const A = e * 3, B = ((e + 1) % 3) * 3, ya = t[A + 1], yb = t[B + 1]; if ((ya - y) * (yb - y) < 0) { const f = (y - ya) / (yb - ya); pt[n++] = t[A] + (t[B] - t[A]) * f - cx; pt[n++] = t[A + 2] + (t[B + 2] - t[A + 2]) * f - cz; } }
        if (n < 4) continue;
        const px = pt[0], pz = pt[1], ex = pt[2] - px, ez = pt[3] - pz, f1 = fOf(px, pz); let df = fOf(pt[2], pt[3]) - f1; df -= Math.round(df / N) * N;
        for (let i = Math.ceil(Math.min(f1, f1 + df)); i <= Math.max(f1, f1 + df); i++) {
          const ii = ((i % N) + N) % N, dx = dir[ii][0], dz = dir[ii][1], den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
          const r = (px * ez - pz * ex) / den, u = (px * dz - pz * dx) / den; if (r > .02 && u >= -1e-4 && u <= 1.0001 && r < row[ii]) row[ii] = r;
        }
      }
    }
    const Y = new Float32Array(N).fill(NaN), R = new Float32Array(N).fill(NaN), tuckK = Math.round(.14 / step);
    for (let i = 0; i < N; i++) {
      let k0 = -1; for (let k = 0; k < K - 1; k++) if (hit[k][i] < Infinity && hit[k + 1][i] < Infinity) { k0 = k; break; }
      if (k0 < 0) continue;
      let r = Infinity; for (let k = k0; k < Math.min(K, k0 + tuckK); k++) r = Math.min(r, hit[k][i]);
      Y[i] = top - .002 - k0 * step; R[i] = r;
    }
    if (!R.some(r => r === r)) return null;
    { const med = Array.from(R).filter(r => r === r).sort((a, b) => a - b); const m = med[med.length >> 1]; for (let i = 0; i < N; i++) if (R[i] < m * .6) R[i] = Y[i] = NaN; } // stray inner geometry (pocket bags, fly shield)
    for (let pass = 0; pass < N; pass++) { let hole = false; for (let i = 0; i < N; i++) if (R[i] !== R[i]) { const a = (i + N - 1) % N, b = (i + 1) % N, s = R[a] === R[a] ? a : R[b] === R[b] ? b : -1; if (s < 0) hole = true; else { R[i] = R[s]; Y[i] = Y[s]; } } if (!hole) break; }
    const smooth = (A, n) => { let s = Array.from(A); for (let k = 0; k < n; k++) s = s.map((r, i) => (s[(i + N - 1) % N] + 2 * r + s[(i + 1) % N]) / 4); return s; };
    const sr = smooth(R, 4), sy = smooth(Y, 6);
    for (let i = 0; i < N; i++) { let lo = Infinity; for (let o = -2; o <= 2; o++) lo = Math.min(lo, R[(i + o + N) % N]); sr[i] = Math.min(sr[i] * .974, lo * .988); } // always clear of the waistband
    const S = [0]; for (let i = 0; i < N; i++) { const j = (i + 1) % N; S.push(S[i] + Math.hypot(sr[j] * dir[j][0] - sr[i] * dir[i][0], sr[j] * dir[j][1] - sr[i] * dir[i][1])); }
    const mix = (A, f) => { const i = Math.floor(f), t = f - i; return lerp(A[((i % N) + N) % N], A[(((i + 1) % N) + N) % N], t); };
    let p0 = 0, p1 = 0, p2 = 0; for (let i = 0; i < N; i++) { p0 += sy[i] / N; p1 += sy[i] * dir[i][1] * 2 / N; p2 += sy[i] * dir[i][0] * 2 / N; } // best-fit tilted plane through the waist line
    return { N, cx, cz, R: sr, Y: sy, S, per: S[N], ang, mix, plane: f => p0 + p1 * Math.sin(ang(f)) + p2 * Math.cos(ang(f)) };
  },
  // A ring-shaped surface following the traced waist. rows: [{ y, k, off, g, v, c }] → radius = R·k + off (+ gathers·g),
  // height = waist line + y. u runs in world units along the ring, so textures tile at true scale.
  ringGeo(W, rows, o = {}) {
    const { N, cx, cz, R, Y, S, ang } = W, pos = [], uv = [], col = [], idx = [], i0 = o.from ?? 0, i1 = o.to ?? N, cols = i1 - i0 + 1;
    rows.forEach(rw => {
      for (let c = 0; c < cols; c++) {
        const f = i0 + c * (o.sub ?? 1), a = ang(f), r = W.mix(R, f) * (rw.k ?? 1) + (rw.off || 0) + (rw.g && o.gather ? rw.g * o.gather(f) : 0) + (o.lift ? o.lift(c / (cols - 1)) : 0);
        const yb = W.mix(Y, f); pos.push(cx + Math.cos(a) * r, yb + rw.y + (rw.lv ? rw.lv * (W.plane(f) - yb) : 0), cz + Math.sin(a) * r); // lv: ease toward a level line (a body-hugging band) instead of the trouser waist line
        const u = f >= 0 && f <= N ? lerp(S[Math.floor(f)], S[Math.min(N, Math.floor(f) + 1)], f - Math.floor(f)) : f / N * W.per;
        uv.push(u * (o.uScale ?? 1) + (o.uOff || 0), rw.v); const s = (rw.c ?? 1) * (o.shadeAt ? o.shadeAt(c / (cols - 1)) : 1); col.push(s, s, s);
      }
    });
    for (let j = 0; j < rows.length - 1; j++) for (let c = 0; c < cols - 1; c++) { const a = j * cols + c, b = a + 1, d = a + cols, e = d + 1; idx.push(a, b, d, b, e, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    if (i0 === 0 && i1 === N && (o.sub ?? 1) === 1) { const nm = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3(); for (let j = 0; j < rows.length; j++) { const p = j * cols, q = p + cols - 1; a.fromBufferAttribute(nm, p).add(b.fromBufferAttribute(nm, q)).normalize(); nm.setXYZ(p, a.x, a.y, a.z); nm.setXYZ(q, a.x, a.y, a.z); } } // no shading seam where the ring closes
    return g;
  },
  // Double waist. 'boxer': a built-in boxer layer — woven yoke tucked inside the main waistband, gathered into a jacquard
  // elastic that carries the wordmark, with a buttoned fly. 'band': a flat second waistband in the contrast fabric.
  addSecondWaistband(d, box) {
    const g = d.garment, W = this.waist || this.traceWaist(box); this.wb2 = null; if (!W) return;
    const { N, per } = W, spec = wb2Spec(g), boxer = spec.style === 'boxer', H = spec.H / 10, E = boxer ? spec.E / 10 : 0, rev = H - E, tuck = .13, th = .011;
    const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const arc = f => Math.min(f, N - f) / N * per, lvAt = y => .7 * sm(0, H, y); // arc: distance round the waist from centre front
    // woven yoke: straight inside the main band, easing in toward the body above it; gathers build toward the elastic
    const gather = f => { const a = f / N * Math.PI * 2; return (Math.sin(a * 43 + 1.3) + .6 * Math.sin(a * 71 + .4) + .45 * Math.sin(a * 19 + 2.1)) / 2.05 * sm(.05, .16, arc(f)); };
    const bodyTop = boxer ? rev + .006 : H - th / 2, kTop = boxer ? .958 : .966, rows = [];
    for (let j = 0; j <= 14; j++) { const y = lerp(-tuck, bodyTop, j / 14), up = sm(0, Math.max(.04, bodyTop), y); rows.push({ y, lv: lvAt(y), k: lerp(.974, kTop, up), g: boxer ? .0052 * Math.pow(clamp((y + .03) / (bodyTop + .03), 0, 1), 1.4) : 0, v: (y + tuck) * 2.4, c: lerp(.5, 1, sm(-.012, .05, y)) * (boxer ? lerp(1, .8, sm(bodyTop - .035, bodyTop, y)) : 1) }); }
    if (!boxer) { // turned top edge and a short facing down the inside
      for (let j = 1; j <= 5; j++) { const a = j / 5 * Math.PI; rows.push({ y: H - th / 2 + Math.sin(a) * th / 2, lv: lvAt(H), k: kTop, off: -th / 2 + Math.cos(a) * th / 2, v: (H + tuck + j * .004) * 2.4, c: 1 }); }
      rows.push({ y: H * .35, lv: lvAt(H * .35), k: kTop, off: -th, v: (H * 1.65 + tuck) * 2.4, c: .7 });
    }
    const pat = spec.pattern, map = pat !== 'solid' ? TEX.pattern(pat, g.plaid1, g.plaid2, g.plaid3, num(g.plaidScale) || 1, true) : null;
    const cloth = () => { const m = this.fabricMat(map ? '#ffffff' : spec.color, 'twill', false, 6, 2, map ? { map } : null); m.vertexColors = true; return m; };
    const body = this.add(this.ringGeo(W, rows, { gather, uScale: 2.4 }), cloth()); this.modelMeshes.push(body);
    const thread = lum(map ? g.plaid1 : spec.color) > .55 ? shade(map ? g.plaid1 : spec.color, -.45) : shade(map ? g.plaid1 : spec.color, .55);
    const stitch = (y, k, off, col = thread) => this.add(this.ringGeo(W, [{ y: y - .0022, lv: lvAt(y), k, off, v: 0 }, { y: y + .0022, lv: lvAt(y), k, off, v: 1 }], { uScale: 1 / .0125 }), new THREE.MeshStandardMaterial({ color: col, roughness: .7, alphaMap: TEX.stitch(), alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), false);
    if (boxer) {
      // elastic: outer face, rolled top edge, inner face — one closed profile, standing slightly proud of the yoke
      const eo = .0075, er = [{ y: rev - .004, lv: lvAt(rev), k: kTop, off: eo - .004, v: 0 }];
      for (let j = 0; j <= 6; j++) er.push({ y: lerp(rev, H - th / 2, j / 6), lv: lvAt(lerp(rev, H, j / 6)), k: kTop, off: eo, v: lerp(.01, .86, j / 6) });
      for (let j = 1; j <= 6; j++) { const a = j / 6 * Math.PI; er.push({ y: H - th / 2 + Math.sin(a) * th / 2, lv: lvAt(H), k: kTop, off: eo - th / 2 + Math.cos(a) * th / 2, v: .88 + j * .01 }); }
      er.push({ y: rev + E * .15, lv: lvAt(rev + E * .15), k: kTop, off: eo - th, v: .99, c: .75 });
      const n = Math.max(2, Math.round(per / (E * 8.4))), tex = TEX.elastic(spec.elastic, spec.ink, spec.text, n, per);
      const em = new THREE.MeshPhysicalMaterial({ map: tex.map, bumpMap: tex.bump, bumpScale: 1.1, roughness: .82, sheen: .35, sheenRoughness: .8, sheenColor: new THREE.Color(spec.elastic).lerp(new THREE.Color('#ffffff'), .3), side: THREE.DoubleSide, vertexColors: true });
      this.add(this.ringGeo(W, er), em);
      const st = lum(spec.elastic) > .55 ? shade(spec.elastic, -.3) : shade(spec.elastic, .35);
      stitch(rev + E * .1, kTop, eo + .0006, st); stitch(rev + E * .1 + .011, kTop, eo + .0006, st); // twin-needle attach
    } else { stitch(.022, .974, .0012); stitch(H - .028, kTop, .0012); }
    // fly: placket lapped at centre front with one button
    const flyW = .115, halfCols = flyW / 2 / per * N, flyTop = boxer ? rev + .004 : H - th, fr = rows.filter(r => r.y <= flyTop + 1e-6 && r.y >= -.03 && !r.off).map(r => ({ ...r, g: 0, c: 1 }));
    if (flyTop > .045 && fr.length > 1) {
      const fly = this.add(this.ringGeo(W, fr, { from: -halfCols, to: -halfCols + 8, sub: halfCols * 2 / 8, uScale: 2.4, uOff: .37, lift: t => .006 * sm(0, .12, t) * sm(0, .3, 1 - t), shadeAt: t => lerp(.5, 1, sm(0, .16, t)) }), cloth()); // lapped edge on the left casts a shadow, the right side eases back into the yoke fly.material.polygonOffset = true; fly.material.polygonOffsetFactor = -1; fly.material.polygonOffsetUnits = -1;
      const by = boxer ? rev / 2 + .004 : H / 2;
      if ((boxer ? rev : H) >= .065) {
        const br = Math.min(.026, (boxer ? rev : H) * .3), cap = new THREE.CanvasTexture(TEX.button(boxer ? '#ece8df' : '#2b2622')); cap.colorSpace = THREE.SRGBColorSpace; cap.userData.own = true;
        const side = new THREE.MeshPhysicalMaterial({ color: boxer ? '#e3dfd5' : '#231f1c', roughness: .35, clearcoat: .6 }), face = new THREE.MeshPhysicalMaterial({ map: cap, bumpMap: cap, bumpScale: .6, roughness: .32, clearcoat: .7 });
        const b = this.add(new THREE.CylinderGeometry(br, br, .007, 40), [side, face, side]);
        b.rotation.x = Math.PI / 2; b.position.set(W.cx, W.Y[0] + by + lvAt(by) * (W.plane(0) - W.Y[0]), W.cz + W.R[0] * lerp(.974, kTop, sm(0, Math.max(.04, bodyTop), by)) + .011);
      }
    }
    const back = Math.round(N / 2); this.wb2 = { labelY: W.Y[back] + (Math.min(bodyTop, .1) - tuck) / 2, top: W.Y[0] + H + lvAt(H) * (W.plane(0) - W.Y[0]) };
  },
  // Socks: a knit tube swept down the leg, round the heel and out to the toe
  buildSock(d) {
    const g = d.garment, v = c => num((d.pom.rows.find(r => r.code === c) || {}).base);
    const FL = (v('S1') || 9) / 10, LH = (v('S2') || 7) / 10, cuff = (v('S4') || 1.5) / 10;
    const pts = [[0, LH + .18, -.02], [0, LH * .55, -.02], [0, .2, -.03], [0, .07, .08], [0, .03, FL * .4], [0, .04, FL * .82], [0, .06, FL * .98]].map(p => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), X = new THREE.Vector3(1, 0, 0);
    const sub = (a, b) => ({ getPointAt: t => curve.getPointAt(a + (b - a) * t), getTangentAt: t => curve.getTangentAt(a + (b - a) * t) });
    const L = curve.getLength(), tc = cuff / L, tHeel = [.4, .58], tToe = .88;
    const rad = t => t < .35 ? lerp(.19, .165, t / .35) : t < .5 ? lerp(.165, .14, (t - .35) / .15) : lerp(.135, .085, Math.pow((t - .5) / .5, 1.8));
    const ratio = t => t < .42 ? 1 : lerp(1, 1.4, Math.min(1, (t - .42) / .18)); // foot is wider than tall
    const pat = patSurf(g);
    const body = this.fabricMat(g.color, 'sockknit', false, 12, 30, pat), rib = this.fabricMat(g.trim, 'sockknit', true, 10, 4), acc = this.fabricMat(g.stitch, 'sockknit', false, 12, 12);
    const seg = (a, b, mat) => this.add(sweepGeo(sub(a, b), t => rad(a + (b - a) * t), 1, Math.max(8, Math.round((b - a) * 120)), 56, X, { ratioAt: t => ratio(a + (b - a) * t) }), mat);
    // body map: heel cup on the back/sole side only (ring angle 0 = back of leg / sole), toe all round
    if (!pat) {
      const loc = t => (t - tc) / (1 - tc), H = 1024;
      const cv = TEX.canvas(256, H, (x, w) => { x.fillStyle = g.color; x.fillRect(0, 0, w, H); x.fillStyle = g.stitch; const y0 = loc(tHeel[0]) * H, y1 = loc(tHeel[1]) * H; [[0, 1], [w, -1]].forEach(([cx]) => { x.beginPath(); x.ellipse(cx, (y0 + y1) / 2, w * .24, (y1 - y0) / 2, 0, 0, Math.PI * 2); x.fill(); }); x.fillRect(0, loc(tToe) * H, w, H); });
      const mt = new THREE.CanvasTexture(cv); mt.colorSpace = THREE.SRGBColorSpace; mt.userData.own = true;
      body.map = mt; body.color.set('#ffffff'); body.needsUpdate = true;
    }
    const main = [seg(0, tc, rib), seg(tc - .002, 1, body)];
    const tip = this.add(new THREE.SphereGeometry(.1, 32, 16), acc); tip.position.copy(curve.getPointAt(1)); tip.scale.set(1.18, .95, .6);
    this.torso = main[1]; this.modelMeshes = main;
    this.P = { w: .2, d: .2, h: (LH + .18) * 2, rise: 0, neckR: .2, side: true };
    this.updateDecals();
  },
  buildProcedural(d) {
    if (d.category === 'socks') return this.buildSock(d);
    if (isBottom(d.category)) { toast('No 3D model for ' + CATS[d.category].label + ' yet — upload a GLB', true); return; }
    const g = d.garment, cat = d.category, fit = FITS[g.fit] || FITS.boxy;
    const fleece = cat === 'hoodie' || cat === 'crewneck', long = cat !== 'tee';
    const P = this.P = { w: fit.w, d: fit.w * .42, h: fit.h, flare: .02, neckR: cat === 'hoodie' ? .36 : .34, neckDrop: fleece ? .08 : .17, rise: .3 };
    const fin = g.finish || 'none', dis = g.distress || 'none', washed = fin !== 'none' || dis !== 'none';
    const surf = washed ? TEX.surface(g.color, fin, dis) : null, trimSurf = fin !== 'none' ? TEX.surface(g.trim, fin, 'none', false) : null;
    const body = this.fabricMat(g.color, g.fabric, false, 30, 18, surf), trim = this.fabricMat(g.trim, g.fabric, true, 30, 18, trimSurf);
    const tg = new ParametricGeometry(torsoFn(P), 160, 90); tg.computeVertexNormals();
    this.torso = this.add(tg, body);
    const fn = torsoFn(P), pt = new THREE.Vector3();
    const ring = v => { const a = []; for (let i = 0; i < 96; i++) { fn(i / 96, v, pt); a.push(pt.clone()); } return new THREE.CatmullRomCurve3(a, true); };
    this.add(new THREE.TubeGeometry(ring(1), 160, fleece ? .075 : .05, 12, true), trim);
    if (fleece) {
      const bw = P.w * (1 + P.flare) * .985, bd = P.d * (1 + P.flare) * .985;
      const bg = new ParametricGeometry(bandFn(bw, bd, -P.h / 2 + .02, .3), 96, 6); bg.computeVertexNormals(); this.add(bg, trim);
    } else this.add(new THREE.TubeGeometry(ring(0), 160, .022, 8, true), body);
    // sleeves — one continuous sweep: starts buried in the body, rolls over the shoulder, runs down the arm
    const armR = (long ? .4 : .43) * fit.w, openR = long ? .19 : .35, len = long ? 2.2 : .95, ang = long ? .3 : .78;
    const sleeveMat = this.fabricMat(g.color, g.fabric, false, 14, 10, surf);
    [1, -1].forEach(sx => {
      const shY = P.h / 2 - armR * .92 - fit.drop * .35;
      const sh = new THREE.Vector3(sx * (P.w * .9 + fit.drop * .3), shY, 0);
      const dir = new THREE.Vector3(sx * Math.sin(ang), -Math.cos(ang), 0);
      const pts = [new THREE.Vector3(sx * P.w * .42, shY + .05, 0), new THREE.Vector3(sx * P.w * .7, shY + .03, 0), sh,
        sh.clone().addScaledVector(dir, len * .5).add(new THREE.Vector3(0, 0, long ? .06 : 0)),
        sh.clone().addScaledVector(dir, len).add(new THREE.Vector3(-sx * (long ? .06 : 0), 0, long ? .1 : 0))];
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const t0 = .3; // fraction of the curve that sits inside the body
      const rad = t => t < t0 ? lerp(armR * .8, armR, t / t0) : lerp(armR, openR, Math.pow((t - t0) / (1 - t0), long ? .8 : 1.1));
      this.add(sweepGeo(curve, rad, .8, 90, 48), sleeveMat);
      const end = curve.getPoint(1), T = curve.getTangent(1);
      if (long) this.add(sweepGeo(new THREE.LineCurve3(end.clone().addScaledVector(T, -.02), end.clone().addScaledVector(T, fleece ? .32 : .26)), t => openR * lerp(1.04, .94, t), .8, 4, 40), trim);
      else this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ellipseRing(end, T, openR, .8, 64), true), 64, .02, 8, true), body);
    });
    if (cat === 'hoodie') {
      const hood = new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, 0, Math.PI * .62);
      const hm = this.add(hood, this.fabricMat(g.color, g.fabric, false, 10, 8, surf ? TEX.surface(g.color, fin, 'none', false) : null));
      hm.scale.set(.64, .5, .5); hm.position.set(0, P.h / 2 + P.rise - .02, -P.d * .62); hm.rotation.x = -1.05;
      const yN = P.h / 2 + P.rise - P.neckDrop, zN = P.neckR * .8;
      [-1, 1].forEach(s => {
        const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(s * .12, yN + .02, zN + .02), new THREE.Vector3(s * .13, yN - .3, P.d * .9 + .04), new THREE.Vector3(s * .15, yN - .95, P.d * 1.06 + .03)]);
        this.add(new THREE.TubeGeometry(curve, 30, .018, 8), new THREE.MeshStandardMaterial({ color: shade(g.trim, -.08), roughness: .9 }));
        const ag = new THREE.CylinderGeometry(.024, .02, .1, 12); const am = this.add(ag, new THREE.MeshStandardMaterial({ color: '#b9b6ae', metalness: 1, roughness: .35 }));
        am.position.copy(curve.getPoint(1)).add(new THREE.Vector3(0, -.04, 0));
      });
      this.pocket = this.detailDecal(new THREE.Vector3(0, -P.h / 2 + .62, P.d), new THREE.Vector3(1.32, .8, .9), this.pocketTex(g));
    }
    this.updateDecals();
  },
  pocketTex(g) {
    const c = TEX.canvas(512, 320, (x, w, h) => {
      x.clearRect(0, 0, w, h);
      x.beginPath(); x.moveTo(90, 18); x.lineTo(422, 18); x.lineTo(500, 302); x.lineTo(12, 302); x.closePath();
      x.fillStyle = shade(g.color, .03); x.fill();
      x.strokeStyle = 'rgba(0,0,0,.28)'; x.lineWidth = 3; x.stroke();
      x.setLineDash([9, 7]); x.strokeStyle = lum(g.stitch) > .5 ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.45)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(98, 30); x.lineTo(414, 30); x.stroke();
      x.beginPath(); x.moveTo(90, 18); x.lineTo(14, 300); x.moveTo(422, 18); x.lineTo(498, 300); x.stroke();
      const gr = x.createLinearGradient(0, 18, 0, 48); gr.addColorStop(0, 'rgba(0,0,0,.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.setLineDash([]); x.fillStyle = gr; x.fillRect(90, 18, 332, 30);
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.userData.own = true; return t;
  },
  detailDecal(pos, size, tex, rotZ = 0, back = false, bump = false, target = this.torso, yaw = null) {
    target.updateMatrixWorld(true);
    const geo = new DecalGeometry(target, pos, yaw instanceof THREE.Euler ? yaw : new THREE.Euler(0, yaw ?? (back ? Math.PI : 0), rotZ), size);
    const mat = new THREE.MeshPhysicalMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: .85, sheen: .3, side: THREE.DoubleSide, ...(bump ? { bumpMap: tex, bumpScale: bump === true ? 3 : bump } : {}) });
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = 2; this.root.add(m); return m;
  },
  updateDecals() {
    const d = S.current; if (!d || d.category === 'watch' || !this.torso) return;
    this.decals.forEach(m => { this.root.remove(m); m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); }); this.decals = [];
    ['front', 'back'].forEach(side => {
      if (!d.artwork[side].some(l => !l.hidden)) return;
      const P = d.place[side], size = 1.4 * P.s, hps = this.P.h / 2 + this.P.rise;
      const cy = hps - (P.top + 7 * P.s) / 10, x = (side === 'front' ? 1 : -1) * P.dx / 10;
      let art = Art.composite(d, side, 1024); if (isStitch(P.tech)) art = stitchify(art, P.tech, d.garment.color);
      const tex = new THREE.CanvasTexture(art); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
      const puff = /Puff|embroider|Chenille|patch/i.test(P.tech), press = pressMode(P.tech) && TEX.press(art, d.garment.color, pressMode(P.tech));
      // real models: aim at the actual fabric surface; procedural: known front plane
      let pos = new THREE.Vector3(x, cy, side === 'front' ? this.P.d : -this.P.d), target = this.torso, depth = .95;
      const sideways = this.P.side, dirS = side === 'front' ? 1 : -1, yaw = sideways ? dirS * Math.PI / 2 : null;
      let zc = 0;
      if (sideways && this.modelMeshes?.length) { // find the leg's centre at this height (feet point forward, legs sit back)
        const zs = []; for (let z = -1.2; z <= 1.2; z += .03) { const h = new THREE.Raycaster(new THREE.Vector3(dirS * 20, cy, z), new THREE.Vector3(-dirS, 0, 0)).intersectObjects(this.modelMeshes, false)[0]; if (h) zs.push(z); }
        if (zs.length) zc = (zs[0] + zs[zs.length - 1]) / 2;
      }
      if (this.modelMeshes?.length) { const rc = sideways ? new THREE.Raycaster(new THREE.Vector3(dirS * 20, cy, zc + P.dx / 10), new THREE.Vector3(-dirS, 0, 0)) : new THREE.Raycaster(new THREE.Vector3(x, cy, side === 'front' ? 20 : -20), new THREE.Vector3(0, 0, side === 'front' ? -1 : 1)); const hit = rc.intersectObjects(this.modelMeshes, false)[0]; if (!hit) return; pos = hit.point; target = hit.object; depth = .5; }
      // project onto every mesh the print overlaps — models often split panels into separate pieces
      (this.modelMeshes?.length ? this.modelMeshes : [target]).forEach(tg => {
        const m = this.detailDecal(pos, new THREE.Vector3(size, size, depth), tex, THREE.MathUtils.degToRad(side === 'front' ? -P.r : P.r), side === 'back', puff && (/3D puff|Chenille/i.test(P.tech) ? 6 : /Puff print/.test(P.tech) ? 4 : 2.2), tg, yaw);
        if (!m.geometry.attributes.position?.count) { this.root.remove(m); m.geometry.dispose(); m.material.dispose(); return; }
        if (P.tech === 'Discharge') m.material.opacity = .82;
        if (press) { m.material.dispose(); m.material = new THREE.MeshPhysicalMaterial({ map: press.map, alphaMap: press.alpha, bumpMap: press.bump, bumpScale: 5, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: (FABRICS[d.garment.fabric]?.rough ?? .5) * (press.mode === 'deboss' ? .8 : 1), clearcoat: FABRICS[d.garment.fabric]?.coat || 0, ...(press.metal ? { metalness: 1, metalnessMap: press.metal } : {}) }); }
        this.decals.push(m);
      });
    });
    this.sleeveLogos(d);
    Places.render(d);
  },
  // One-shot click on the model (placements): the next click, not an orbit drag, hits the garment mesh.
  pickOnce(cb, hint, parts = false) { // parts: built pieces (collar, placket) count as hits too, not just the garment mesh
    Notes.setMode(false); this.pick = cb; this.pickParts = parts;
    const h = $('#noteHint'); if (h) { h.innerHTML = `${esc(hint)} · <kbd>Esc</kbd> to cancel`; h.classList.add('on'); }
    $('#stage')?.classList.add('noting');
  },
  endPick() { this.pick = null; $('#noteHint')?.classList.remove('on'); $('#stage')?.classList.remove('noting'); const h = $('#noteHint'); if (h) h.innerHTML = 'Click the piece to pin a note · <kbd>Esc</kbd> to cancel'; },
  pickAt(e) {
    const cv = this.renderer.domElement, r = cv.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), this.camera);
    const mm = this.modelMeshes || [], tg = [...mm]; if (this.pickParts) this.root.traverse(o => { if (o.isMesh && o.visible && o.userData.zone && !mm.includes(o)) tg.push(o); }); // model meshes sit nested in the loaded scene
    const hit = rc.intersectObjects(tg, false)[0]; if (!hit) { toast('Click on the piece itself'); return; }
    const cb = this.pick; this.endPick(); cb(hit);
  },
  // Which section a hit on a top falls in (the zone rules from constructZones; built parts carry their own tag)
  zoneAt(hit) {
    const o = hit.object; if (o.userData.zone) return o.userData.zone;
    const mi = (this.modelMeshes || []).indexOf(o); if (mi < 0 || !this.zonePick || !hit.face) return 'body';
    try { return this.zonePick(mi, hit.face.a, hit.face.b, hit.face.c); } catch (e) { console.warn('[zones] pick', e); return 'body'; }
  },
  /* ---------- mini satchel (assets/models/satchel.glb, modelled Z-up in metres) ---------- */
  // Each part keeps its role from the source materials: shell, webbing trim, hardware, flap stitch.
  // The source's abstract sport mark is dropped; the DPP mark goes on the flap through the normal print pipeline.
  buildSatchel(d, scene) {
    const g = d.garment, obj = SkeletonUtils.clone(scene);
    if (!g.model) obj.rotation.x = -Math.PI / 2; // Z-up source: strap up, front pocket toward camera
    const holder = new THREE.Group(); holder.add(obj); this.root.add(holder); holder.updateMatrixWorld(true);
    const nm = o => (o.name || '').replace(/_/g, ' ').trim(); // GLTFLoader turns spaces into underscores
    const named = n => { let f = null; obj.traverse(o => { if (!f && o.isMesh && nm(o) === n) f = o; }); return f; };
    const body = named('Soft rounded satchel body');
    // true size: body width = POM A (1 unit = 10 in)
    const bw = body ? new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()).x : new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3()).x;
    obj.scale.multiplyScalar(((pomAt(d, 'A') || 11.75) / 10) / bw); holder.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(body || obj), c = bb.getCenter(new THREE.Vector3());
    obj.position.sub(new THREE.Vector3(c.x, c.y, c.z)); holder.updateMatrixWorld(true); // body centred at the origin
    const fab = FABRICS[g.fabric] ? g.fabric : 'ballistic';
    const HW = { gunmetal: ['#5b5f66', .32], steel: ['#d2d4d8', .22], gold: ['#c9a24a', .26], black: ['#26272b', .45] }[g.hardware || 'gold'];
    const shell = this.fabricMat(g.color, fab, false, 6, 4, patSurf(g));
    const trim = this.fabricMat(g.trim || shade(g.color, -.3), 'ballistic', false, 10, 3); trim.roughness = .78;
    const metal = new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1] });
    const thread = new THREE.MeshStandardMaterial({ color: g.stitch || '#B98A4A', roughness: .6 });
    this.modelMeshes = [];
    const drop = [], seg = [];
    obj.traverse(o => {
      if (!o.isMesh) return;
      const n = nm(o);
      if (/Abstract sport mark/i.test(n)) { drop.push(o); return; }
      if (/Shoulder strap segment (\d+)/i.test(n)) { seg[+n.match(/(\d+)$/)[1]] = o; return; }
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      const src = (Array.isArray(o.material) ? o.material[0] : o.material)?.name || '';
      o.material = /hardware/i.test(src) ? metal : /logo/i.test(src) || /stitch/i.test(n) ? thread : /trim/i.test(src) ? trim : shell;
      o.castShadow = o.receiveShadow = true;
      if (o.material === shell || /pocket|gusset/i.test(n)) this.modelMeshes.push(o); // print targets: body, flap, pocket, gussets
    });
    // Strap: the source is 8 straight boxes. Replace with one smooth webbing band through the same path, D-ring to D-ring.
    const segs = seg.filter(Boolean);
    if (segs.length >= 3) {
      holder.updateMatrixWorld(true);
      const ctr = o => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const ringL = named('Left D ring'), ringR = named('Right D ring');
      const pts = [...(ringL ? [ctr(ringL)] : []), ...segs.map(ctr), ...(ringR ? [ctr(ringR)] : [])]; // segments are numbered along the arch
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), N = 160, w = (pomAt(d, 'G') || 1.25) / 10, th = .012;
      const pos = [], idx = [], ax = new THREE.Vector3(0, 0, 1);
      for (let i = 0; i <= N; i++) {
        const t = i / N, p = curve.getPointAt(t), tg = curve.getTangentAt(t), nr = tg.clone().cross(ax).normalize();
        [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sa, so]) => { const q = p.clone().addScaledVector(ax, sa * w / 2).addScaledVector(nr, so * th / 2); pos.push(q.x, q.y, q.z); });
      }
      for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4, cc = a + 4, e = b + 4; idx.push(a, cc, b, b, cc, e); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
      const strap = this.add(geo, trim); strap.name = 'Shoulder strap (webbing)';
      segs.forEach(o => drop.push(o));
    }
    // Realism pass. The source meshes carry no UVs, so the weave is laid on in world space (triplanar), and the two
    // gold bars that stood in for the flap stitch and the zip are rebuilt as real thread rows and a toothed zipper.
    {
      holder.updateMatrixWorld(true);
      const V = THREE.Vector3, all = new THREE.Box3().setFromObject(obj), fk = FABRICS[fab]?.k || 1;
      const fx = { finish: 'none', distress: 'none', seed: 0, cat: 2, woven: true, box: all, bleach: '#eeece6' };
      fabricFX(shell, { ...fx, tile: 7 * fk }); shell.bumpScale *= 1.5; fabricFX(trim, { ...fx, tile: 13 }); trim.bumpScale = 2.4; trim.roughness = .92; trim.sheen = .15; // webbing and pocket: matte, coarse weave metal.envMapIntensity = 2.4;
      const boxOf = o => o && new THREE.Box3().setFromObject(o), flapM = named('Top flap'), pocketM = named('Front organizer pocket');
      const zOn = (m, x, y) => { const h = m && new THREE.Raycaster(new V(x, y, all.max.z + 2), new V(0, 0, -1)).intersectObject(m, false)[0]; return h ? h.point.z : null; };
      // a path on the front of mesh m: [x, y] points → centres, +z normals, in-plane width axis
      const path = (m, xy) => { const pts = [], nrm = [], ax = []; xy.forEach(([x, y], i) => { const z = zOn(m, x, y); if (z === null) return; const [x2, y2] = xy[Math.min(xy.length - 1, i + 1)], [x1, y1] = xy[Math.max(0, i - 1)], tx = x2 - x1, ty = y2 - y1, l = Math.hypot(tx, ty) || 1; pts.push(new V(x, y, z)); nrm.push(new V(0, 0, 1)); ax.push(new V(-ty / l, tx / l, 0)); }); return pts.length > 2 ? [pts, nrm, ax] : null; };
      const line = (x0, y0, x1, y1, n = 60) => Array.from({ length: n + 1 }, (_, i) => [lerp(x0, x1, i / n), lerp(y0, y1, i / n)]);
      // open "U" (sides + bottom) or closed rounded rectangle, inset from a box
      const frame = (b, inset, r, closed) => { const x0 = b.min.x + inset, x1 = b.max.x - inset, y0 = b.min.y + inset, y1 = b.max.y - inset, out = [], arc = (cx, cy, a0, a1) => { for (let i = 0; i <= 10; i++) { const a = lerp(a0, a1, i / 10); out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } }, P = Math.PI;
        out.push(...line(x0, y1 - (closed ? r : 0), x0, y0 + r, 24)); arc(x0 + r, y0 + r, P, P * 1.5); out.push(...line(x0 + r, y0, x1 - r, y0, 60)); arc(x1 - r, y0 + r, P * 1.5, P * 2); out.push(...line(x1, y0 + r, x1, y1 - (closed ? r : 0), 24));
        if (closed) { arc(x1 - r, y1 - r, 0, P / 2); out.push(...line(x1 - r, y1, x0 + r, y1, 60)); arc(x0 + r, y1 - r, P / 2, P); }
        return out; };
      const TH = TEX.thread(), threadMat = new THREE.MeshStandardMaterial({ color: g.stitch || '#B98A4A', roughness: .5, map: TH.shade, bumpMap: TH.bump, bumpScale: 1.4, alphaMap: TH.alpha, alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const sew = (m, xy, off = 0) => { const p = path(m, xy); if (p) this.ribbon(p[0], p[1], p[2], off, .0052, .003, threadMat, .0139); };
      const fb = boxOf(flapM), pb = boxOf(pocketM), st = named('Flap stitch line'), zt = named('Front zipper track');
      if (fb) { sew(flapM, frame(fb, .022, .03, false)); if (st) { const y = boxOf(st).getCenter(new V()).y; [-.006, .006].forEach(o => sew(flapM, line(fb.min.x + .05, y, fb.max.x - .05, y, 80), o)); } }
      if (pb) sew(pocketM, frame(pb, .02, .03, true));
      if (zt && pocketM) {
        const zb = boxOf(zt), y = zb.getCenter(new V()).y, p = path(pocketM, line(zb.min.x, y, zb.max.x, y, 90));
        if (p) {
          this.ribbon(p[0], p[1], p[2], 0, .05, .002, new THREE.MeshStandardMaterial({ color: shade(g.trim || g.color, -.35), roughness: .85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 1); // tape
          this.ribbon(p[0], p[1], p[2], 0, .026, .005, new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1] + .08, envMapIntensity: 2.4, alphaMap: TEX.zipTeeth(), alphaTest: .5, side: THREE.DoubleSide }), .0105); // teeth
          [-.031, .031].forEach(o => this.ribbon(p[0], p[1], p[2], o, .0052, .004, threadMat, .0139));
        }
      }
      [st, zt].forEach(o => o && drop.push(o));
    }
    drop.forEach(o => o.parent.remove(o));
    const flap = named('Top flap'); this.torso = flap || body || this.modelMeshes[0];
    const top = bb.max.y - c.y;
    this.P = { w: (bb.max.x - bb.min.x) / 4, d: bb.max.z - c.z, h: top * 2, rise: 0, neckR: .2, side: false };
    this.updateDecals();
  },
  // Balaclava built in code on a head form (1 unit = 10 in): knit shell with a bound eye opening, neck gathers, a
  // flatlock seam over the crown and down the back, and a twin-needle hem. The knit follows the shape through real UVs.
  buildBalaclava(d) {
    const g = d.garment, V = THREE.Vector3, pv = c => num((d.pom.rows.find(r => r.code === c) || {}).base);
    const H = clamp((pv('A') || 15) / 10, 1, 2), k = H / 1.5, a = .42 * k, yc = H / 2 - a, bx = .33 * k, bz = .4 * k, PI = Math.PI;
    const sm = (e0, e1, t) => { const q = clamp((t - e0) / (e1 - e0), 0, 1); return q * q * (3 - 2 * q); }, pn = (p, q) => (p ** 6 + q ** 6) ** (1 / 6);
    // surface point: th runs round the head from the centre back (th = PI is the face), y from hem (-H/2) to crown (H/2)
    const P = (th, y, out = 0) => {
      const yy = (y + H / 2) / k, e = Math.sqrt(Math.max(0, 1 - ((y - yc) / a) ** 2)), fade = 1 - sm(.62, 1, yy), nk = sm(0, .5, yy);
      const fold = sm(.2, .36, yy) * (1 - sm(.5, .64, yy)), flare = 1 - sm(0, .28, yy);
      const w = 1 + fold * (.026 * Math.sin(yy * 44 + 2.5 * Math.sin(th * 2 + 1)) + .014 * Math.sin(yy * 23 + th * 3)) + flare * .02 * Math.sin(th * 7 + .6) + .008 * Math.sin(th * 3 + yy * 5);
      const rx = pn(bx * e, lerp(.43, .285, nk) * k * fade) * w + out, rz = pn(bz * e, lerp(.38, .305, nk) * k * fade) * w + out; // bib flares to the shoulders, neck stays close
      return new V(-rx * Math.sin(th), y, -rz * Math.cos(th) - .035 * k * fade + .02 * k * e * Math.max(0, -Math.cos(th)));
    };
    const ye = yc + .04 * k, ta = .8, hb = .085 * k, inEye = (th, y, s) => (Math.abs(th - PI) / (ta * s)) ** 2.6 + (Math.abs(y - ye) / (hb * s)) ** 2.6 < 1;
    const geo = new ParametricGeometry((u, v, t) => t.copy(P(u * PI * 2, -H / 2 + v * H)), 220, 160);
    { const ix = geo.index.array, uv = geo.attributes.uv, keep = []; // cut the eye opening out of the grid; the binding covers the stepped edge
      for (let i = 0; i < ix.length; i += 3) { const u = (uv.getX(ix[i]) + uv.getX(ix[i + 1]) + uv.getX(ix[i + 2])) / 3, v = (uv.getY(ix[i]) + uv.getY(ix[i + 1]) + uv.getY(ix[i + 2])) / 3; if (!inEye(u * PI * 2, -H / 2 + v * H, .97)) keep.push(ix[i], ix[i + 1], ix[i + 2]); }
      geo.setIndex(keep); geo.computeVertexNormals(); }
    const fin = g.finish || 'none', L = lum(g.color), fab = FABRICS[g.fabric] || FABRICS.merino;
    const surf = patSurf(g);
    const mat = this.fabricMat(g.color, g.fabric, false, 10, 7, surf);
    const box = new THREE.Box3(new V(-.4 * k, -H / 2, -.45 * k), new V(.4 * k, H / 2, .45 * k));
    fabricFX(mat, { tile: 5 * (fab.k || 1), finish: fin, distress: 'none', seed: [...String(d.id)].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 9973, 7) / 97, cat: 2, woven: false, box, uv: true,
      bleach: fin === 'bleach' && L < .35 ? '#c47e56' : fin === 'acid' || fin === 'stone' ? '#ced0d4' : L > .8 ? '#bdb8ac' : '#eeece6' });
    const shell = this.add(geo, mat);
    // head form behind the opening
    { const form = this.add(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial({ color: '#131417', roughness: .95 }), false); form.scale.set(bx - .03, a - .03, bz - .03); form.position.set(0, yc, 0); }
    // self-fabric binding round the eye opening and the hem edge
    const bind = this.fabricMat(g.color, g.fabric, true, 14, 1);
    { const pts = []; for (let i = 0; i < 120; i++) { const f = i / 120 * PI * 2, c = Math.cos(f), s = Math.sin(f), se = v => Math.sign(v) * Math.abs(v) ** (2 / 2.6); pts.push(P(PI + ta * se(c), ye + hb * se(s), .004)); }
      this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 240, .016 * k, 10, true), bind); }
    { const pts = []; for (let i = 0; i < 160; i++) pts.push(P(i / 160 * PI * 2, -H / 2, .002)); this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 320, .009, 8, true), bind); }
    // thread rows: twin-needle hem, flatlock seam from the opening over the crown and down the centre back
    const thread = new THREE.MeshStandardMaterial({ color: shade(g.color, L > .5 ? -.2 : .28), roughness: .7, alphaMap: TEX.stitch(), alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    { const pts = [], nrm = [], ax = []; for (let i = 0; i <= 200; i++) { const p = P(i / 200 * PI * 2, -H / 2 + .075, .002); pts.push(p); nrm.push(new V(p.x, 0, p.z).normalize()); ax.push(new V(0, 1, 0)); }
      [-.011, .011].forEach(o => this.ribbon(pts, nrm, ax, o, .0052, .003, thread, .0115)); }
    { const pts = [], X = new V(1, 0, 0); for (let i = 0; i <= 60; i++) pts.push(P(PI, lerp(ye + hb + .012, H / 2 - .004, i / 60), .002)); for (let i = 1; i <= 140; i++) pts.push(P(0, lerp(H / 2 - .004, -H / 2 + .02, i / 140), .002));
      const nrm = pts.map((p, i) => { const t = pts[Math.min(pts.length - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize(), n = new V().crossVectors(t, X).normalize(); if (n.y * (p.y - yc) + n.z * p.z < 0) n.negate(); return n; }), ax = pts.map(() => X);
      [-.007, .007].forEach(o => this.ribbon(pts, nrm, ax, o, .0052, .003, thread, .0115)); }
    this.modelMeshes = [shell]; this.torso = shell; this.wb2 = null; this.waist = null; this.fitInfo = null; this.slv = null;
    const bb = new THREE.Box3().setFromObject(shell);
    this.P = { w: (bb.max.x - bb.min.x) / 4, d: bb.max.z, h: H, rise: 0, neckR: .34, side: false };
    this.updateDecals();
  },
  // Mini satchel built in code (1 unit = 10 in): boxed body with piped edges, a bound flap that wraps over the top, a zip
  // pocket below it, webbing tabs with D-rings and a crossbody strap with a slider. Body width = POM A.
  buildSatchelPro(d) {
    const g = d.garment, V = THREE.Vector3, W = (pomAt(d, 'A') || 11.75) / 10, H = W * .68, D = W * .35, bev = D * .15, CR = W * .13; // turned edges about 5/8" round: a soft bag, but cut and sewn (at D × .36 it read as a pillow)
    const n0 = this.root.children.length;
    const fab = FABRICS[g.fabric] ? g.fabric : 'ballistic', f = FABRICS[fab];
    const HW = { gunmetal: ['#5b5f66', .32], steel: ['#d2d4d8', .22], gold: ['#c9a24a', .26], black: ['#26272b', .45] }[g.hardware || 'gold'];
    const shell = this.fabricMat(g.color, fab, false, 6, 4, patSurf(g));
    const trim = this.fabricMat(g.trim || shade(g.color, -.3), 'ballistic', false, 10, 3);
    const metal = new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1], envMapIntensity: 2.4 });
    const fx = { finish: g.finish || 'none', distress: 'none', seed: 0, cat: 2, woven: !f.leather, box: new THREE.Box3(new V(-W / 2, -H / 2, -D / 2), new V(W / 2, H / 2, D / 2)), bleach: '#eeece6' };
    if (f.leather) { shell.bumpMap = TEX.repeat(TEX.grain(fab), 1, 1); shell.bumpMap.userData.own = true; shell.bumpScale = f.bump * 2; shell.clearcoat = (f.coat || 0) + .1; shell.clearcoatRoughness = .45; }
    fabricFX(shell, { ...fx, tile: f.leather ? 5 : 7 * (f.k || 1) }); if (!f.leather) shell.bumpScale *= 1.5;
    fabricFX(trim, { ...fx, woven: true, tile: 13 }); trim.bumpScale = 2.4; trim.roughness = .92; trim.sheen = .15;
    const TH = TEX.thread(), threadMat = new THREE.MeshStandardMaterial({ color: g.stitch || '#B98A4A', roughness: .5, map: TH.shade, bumpMap: TH.bump, bumpScale: 1.4, alphaMap: TH.alpha, alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); threadMat.visible = g.stitchShow !== 'off';
    const rr = (w, h, r) => { const s = new THREE.Shape(), P = Math.PI; s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.absarc(w / 2 - r, -h / 2 + r, r, -P / 2, 0); s.lineTo(w / 2, h / 2 - r); s.absarc(w / 2 - r, h / 2 - r, r, 0, P / 2); s.lineTo(-w / 2 + r, h / 2); s.absarc(-w / 2 + r, h / 2 - r, r, P / 2, P); s.lineTo(-w / 2, -h / 2 + r); s.absarc(-w / 2 + r, -h / 2 + r, r, P, P * 1.5); return s; };
    const loopPts = (sh, z, ox = 0, oy = 0) => { const out = []; sh.getPoints(14).forEach(p => { const v = new V(p.x + ox, p.y + oy, z); if (!out.length || out[out.length - 1].distanceTo(v) > 1e-4) out.push(v); }); if (out[0].distanceTo(out[out.length - 1]) < 1e-4) out.pop(); return out; };
    // body + piping on the front and back seams
    const bg = new THREE.ExtrudeGeometry(rr(W - bev * 2, H - bev * 2, Math.max(.02, CR - bev)), { depth: D - bev * 2, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 16, curveSegments: 32, steps: 6 }); bg.translate(0, 0, -(D - bev * 2) / 2);
    const body = this.add(bg, shell);
    [-1, 1].forEach(sz => this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loopPts(rr(W - bev * .58, H - bev * .58, Math.max(.02, CR - bev) + bev * .71), sz * (D / 2 - bev * .29)), true), 260, .008, 8, true), trim));
    // flap: runs up the back, over the top and down the front; s = distance along that path
    const o = .012, hd = D / 2 + o, hh = H / 2 + o, rc = bev + o, q = Math.PI * rc / 2, sA = .1, sC = 2 * (hd - rc), tot = sA + q + sC + q + H * .42, cr = .16;
    const prof = s => { let t = s; // → [z, y, normal z, normal y]
      if (t < sA) return [-hd, hh - rc - sA + t, -1, 0]; t -= sA;
      if (t < q) { const a = Math.PI - t / rc; return [-(hd - rc) + Math.cos(a) * rc, hh - rc + Math.sin(a) * rc, Math.cos(a), Math.sin(a)]; } t -= q;
      if (t < sC) return [-(hd - rc) + t, hh, 0, 1]; t -= sC;
      if (t < q) { const a = Math.PI / 2 - t / rc; return [hd - rc + Math.cos(a) * rc, hh - rc + Math.sin(a) * rc, Math.cos(a), Math.sin(a)]; } t -= q;
      return [hd, hh - rc - t, 1, 0]; };
    const flap = this.add(new ParametricGeometry((u, v, t) => { const s = v * tot, [z, y] = prof(s), rem = tot - s, hw = W / 2 + .006 - (rem < cr ? cr - Math.sqrt(Math.max(0, cr * cr - (cr - rem) ** 2)) : 0); t.set((1 - 2 * u) * hw, y, z); }, 48, 140), shell);
    // a path on the flap given as [x, s] points → centres, normals, in-surface width axis
    const onFlap = xs => { const pts = [], nrm = [], ax = []; xs.forEach(([x, s], i) => { const [z, y, nz, ny] = prof(s), [x2, s2] = xs[Math.min(xs.length - 1, i + 1)], [x1, s1] = xs[Math.max(0, i - 1)], l = Math.hypot(x2 - x1, s2 - s1) || 1, tx = (x2 - x1) / l, ts = (s2 - s1) / l; pts.push(new V(x, y, z)); nrm.push(new V(0, ny, nz)); ax.push(new V(-ts, -tx * nz, tx * ny)); }); return [pts, nrm, ax]; };
    const outline = ins => { const xc = W / 2 + .006 - cr, sc = tot - cr, r = cr - ins, xs = [], P = Math.PI / 2;
      for (let i = 0; i <= 70; i++) xs.push([-(xc + r), lerp(ins, sc, i / 70)]);
      for (let i = 1; i <= 10; i++) xs.push([-(xc + Math.cos(i / 10 * P) * r), sc + Math.sin(i / 10 * P) * r]);
      for (let i = 1; i < 40; i++) xs.push([lerp(-xc, xc, i / 40), sc + r]);
      for (let i = 0; i <= 10; i++) xs.push([xc + Math.cos((1 - i / 10) * P) * r, sc + Math.sin((1 - i / 10) * P) * r]);
      for (let i = 1; i <= 70; i++) xs.push([xc + r, lerp(sc, ins, i / 70)]);
      return xs; };
    this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(onFlap(outline(0))[0]), 400, .0095, 8, false), trim); // bound edge
    { const p = onFlap(outline(.024)); this.ribbon(p[0], p[1], p[2], 0, .0052, .003, threadMat, .0139); }
    // front zip pocket below the flap
    const pw = W * .8, ph = H * .34, py = -H / 2 + bev + .02 + ph / 2, pz = D / 2 + .004; // a sewn-on panel ~1/8" proud, clear of the turned bottom edge (a 1/2" slab read as a sticker)
    const pocket = this.add(new RoundedBoxGeometry(pw, ph, .014, 3, .006), trim); pocket.position.set(0, py, pz);
    const flat = (pts3, close) => { const pts = close ? [...pts3, pts3[0]] : pts3, nrm = [], ax = []; pts.forEach((p, i) => { const b = pts[Math.min(pts.length - 1, i + 1)], a = pts[Math.max(0, i - 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; nrm.push(new V(0, 0, 1)); ax.push(new V(-(b.y - a.y) / l, (b.x - a.x) / l, 0)); }); return [pts, nrm, ax]; };
    { const zf = pz + .0075, p = flat(loopPts(rr(pw - .044, ph - .044, .02), zf, 0, py).flatMap((v, i, a) => { const n = a[(i + 1) % a.length], k = Math.max(1, Math.round(v.distanceTo(n) / .02)); return Array.from({ length: k }, (_, j) => v.clone().lerp(n, j / k)); }), true);
      this.ribbon(p[0], p[1], p[2], 0, .0052, .003, threadMat, .0139);
      const zy = py + ph / 2 - .05, zp = flat(Array.from({ length: 81 }, (_, i) => new V(lerp(-pw * .4, pw * .4, i / 80), zy, zf)));
      this.ribbon(zp[0], zp[1], zp[2], 0, .046, .002, new THREE.MeshStandardMaterial({ color: shade(g.trim || g.color, -.35), roughness: .85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 1); // tape
      this.ribbon(zp[0], zp[1], zp[2], 0, .024, .005, new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1] + .08, envMapIntensity: 2.4, alphaMap: TEX.zipTeeth(), alphaTest: .5, side: THREE.DoubleSide }), .0105); // teeth
      [-.029, .029].forEach(k => this.ribbon(zp[0], zp[1], zp[2], k, .0052, .004, threadMat, .0139));
      const sl = this.add(new RoundedBoxGeometry(.034, .03, .014, 2, .006), metal); sl.position.set(pw * .36, zy, zf + .009);
      const pull = this.add(new RoundedBoxGeometry(.02, .075, .007, 2, .003), metal); pull.position.set(pw * .36 + .004, zy - .045, zf + .012); pull.rotation.z = .12; }
    // side tabs, D-rings, crossbody strap
    const xr = W / 2 + .03, yr = H / 2 - .02;
    [-1, 1].forEach(sx => {
      const tab = this.add(new RoundedBoxGeometry(.014, .2, .11, 2, .005), trim); tab.position.set(sx * (W / 2 + .005), H / 2 - .13, 0);
      const ring = this.add(new THREE.TorusGeometry(.05, .009, 10, 32), metal); ring.position.set(sx * xr, yr, 0); ring.rotation.y = Math.PI / 2; ring.rotation.x = sx * .25;
      const rv = this.add(new THREE.CylinderGeometry(.013, .013, .01, 18), metal); rv.rotation.z = Math.PI / 2; rv.position.set(sx * (W / 2 + .013), H / 2 - .19, 0);
    });
    { const curve = new THREE.CatmullRomCurve3([[-xr, yr], [-xr - .08, yr + .36], [-W * .4, yr + 1.0], [0, yr + 1.3], [W * .4, yr + 1.0], [xr + .08, yr + .36], [xr, yr]].map(([x, y]) => new V(x, y, 0)), false, 'centripetal'), N = 180, w = (pomAt(d, 'G') || 1.25) / 10, th = .014;
      const pos = [], idx = [], ax = new V(0, 0, 1);
      for (let i = 0; i <= N; i++) { const p = curve.getPointAt(i / N), tg = curve.getTangentAt(i / N), nr = tg.clone().cross(ax).normalize(); [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sa, so]) => { const c = p.clone().addScaledVector(ax, sa * w / 2).addScaledVector(nr, so * th / 2); pos.push(c.x, c.y, c.z); }); }
      for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4, cc = a + 4, e = b + 4; idx.push(a, cc, b, b, cc, e); }
      let geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo = geo.toNonIndexed(); geo.computeVertexNormals();
      this.add(geo, trim).name = 'Shoulder strap (webbing)'; this._strapCurve = { curve, w, th };
      const tg = curve.getTangentAt(.28), sp = curve.getPointAt(.28), sld = this.add(new THREE.TorusGeometry(w * .62, .008, 8, 4), metal); sld.position.copy(sp); sld.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(tg, ax, new V().crossVectors(tg, ax))); sld.rotateZ(Math.PI / 4); sld.scale.set(.75, 1, 1); }
    // stitching on the carry parts: both edges of the webbing strap (each face), and a box-X on each side tab where the ring
    // loop is sewn down (the standard load-bearing stitch on bag hardware)
    if (g.stitchShow !== 'off') {
      const sc = this._strapCurve; if (sc) { const { curve, w, th } = sc, N = 220, ax = new V(0, 0, 1); [-1, 1].forEach(face => { const pts = [], nrm = [], axs = []; for (let i = 3; i <= N - 3; i++) { const p = curve.getPointAt(i / N), tg = curve.getTangentAt(i / N), nr = tg.clone().cross(ax).normalize().multiplyScalar(face); pts.push(p.addScaledVector(nr, th / 2)); nrm.push(nr); axs.push(ax); } [-1, 1].forEach(e => this.ribbon(pts, nrm, axs, e * (w / 2 - .007), .0045, .0009, threadMat, .0139)); }); }
      [-1, 1].forEach(sx => { const x = sx * (W / 2 + .0122), y0 = H / 2 - .155, y1 = H / 2 - .065, z0 = -.036, z1 = .036, seg = (a, b) => { const pts = [], nrm = [], axs = [], k = Math.max(2, Math.round(a.distanceTo(b) / .006)), d = b.clone().sub(a).normalize(), side = new V(sx, 0, 0).cross(d).normalize(); for (let i = 0; i <= k; i++) { pts.push(a.clone().lerp(b, i / k)); nrm.push(new V(sx, 0, 0)); axs.push(side); } this.ribbon(pts, nrm, axs, 0, .0045, .0009, threadMat, .0139); };
        const A = new V(x, y0, z0), B = new V(x, y0, z1), C = new V(x, y1, z1), D2 = new V(x, y1, z0); seg(A, B); seg(B, C); seg(C, D2); seg(D2, A); seg(A, C); seg(B, D2); });
    }    // Soft-goods pass over everything just built: the body pillows front and back, widens toward the base, and the top
    // settles in the middle. Every part goes through the same warp, so stitching, zip and hardware stay on the surface.
    { const sm = t => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); }, v = new V();
      const warp = p => { const ty = clamp((p.y + H / 2) / H, 0, 1.15), ex = Math.max(0, 1 - (p.x / (W / 2)) ** 2), ey = Math.max(0, 1 - (p.y / (H / 2)) ** 2);
        p.z += Math.sign(p.z) * Math.min(1, Math.abs(p.z) / (D * .25)) * .02 * W * ex * ey; p.x *= 1.045 - .09 * Math.min(ty, 1); p.y -= .03 * W * ex * sm(ty) ** 2 + .012 * W * (1 - ex) * (1 - sm(ty * 3)); };
      { const t = new V(xr, yr - .048, .012); warp(t); this.tagAnchor = t; } // swing tag loops through the bottom of the right strap ring
      this.root.children.slice(n0).forEach(m => { if (!m.isMesh) return; m.updateMatrix(); const geo = m.geometry.clone(); geo.applyMatrix4(m.matrix); m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); m.updateMatrix();
        const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); warp(v); p.setXYZ(i, v.x, v.y, v.z); } p.needsUpdate = true;
        if (m === body || m === flap || m === pocket) weldNormals(geo); geo.computeBoundingBox(); geo.computeBoundingSphere(); m.geometry.dispose(); m.geometry = geo; }); }
    this.modelMeshes = [body, flap, pocket]; this.torso = flap;
    this.P = { w: W / 4, d: D / 2, h: H, rise: 0, neckR: .2, side: false };
    this.updateDecals();
  },
  // Flat ribbon lying on a surface (stitch rows, zip tape and teeth): centres + normals + width axis, offset sideways.
  // u runs in real length (per = one tile), so stitches and teeth tile at true pitch.
  ribbon(pts, nrm, ax, off, w, lift, mat, per) {
    const pos = [], uv = [], idx = []; let s = 0;
    pts.forEach((p, i) => { if (i) s += p.distanceTo(pts[i - 1]); const c = p.clone().addScaledVector(ax[i], off).addScaledVector(nrm[i], lift);
      [-1, 1].forEach(k => { const q = c.clone().addScaledVector(ax[i], k * w / 2); pos.push(q.x, q.y, q.z); uv.push(s / per, k > 0 ? 1 : 0); }); });
    for (let i = 0; i < pts.length - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); return this.add(geo, mat, false);
  },
  /* ---------- duffle (hard good: procedural like the watch, prints like a garment) ---------- */
  // 1 unit = 10 in. Barrel weekender: superellipse section with a flatter base, piped end panels, wrap-under handle straps.
  buildDuffle(d) {
    const g = d.garment, fab = FABRICS[g.fabric] ? g.fabric : 'pebble', f = FABRICS[fab];
    const L = { mini: 1.6, weekender: 2.2, large: 2.6 }[g.bagSize] || 2.2, H = L * .5, D = L * .48;
    const leather = f.leather;
    const surf = patSurf(g);
    const shell = leather ? new THREE.MeshPhysicalMaterial({ color: g.color, roughness: f.rough, sheen: f.sheen, sheenRoughness: .6, sheenColor: new THREE.Color(g.color).lerp(new THREE.Color('#ffffff'), .2), clearcoat: (f.coat || 0) + .12, clearcoatRoughness: .45, envMapIntensity: 1.7, bumpMap: TEX.repeat(TEX.grain(fab), 7, 9), bumpScale: f.bump * 2.4, side: THREE.DoubleSide, map: TEX.mottle(), ...(surf ? { color: '#ffffff', map: surf.map } : {}) })
      : this.fabricMat(g.color, fab, false, 22, 14, surf);
    const trim = leather ? shell.clone() : new THREE.MeshPhysicalMaterial({ color: shade(g.color, -.08), roughness: .5, sheen: .2, bumpMap: TEX.repeat(TEX.grain('smooth'), 3, 1), bumpScale: .3 });
    trim.map = null; trim.color.set(g.trim && g.trim !== '#EEF1F9' ? g.trim : g.color);
    if (leather) { trim.bumpMap = TEX.repeat(TEX.grain('smooth'), 4, 2); trim.bumpScale = .5; trim.roughness = Math.min(f.rough, .48); trim.clearcoat = .16; trim.clearcoatRoughness = .5; } // straps and handles are smooth, edge-painted leather against the grained body
    const HW = { gunmetal: ['#5b5f66', .32], steel: ['#d2d4d8', .22], gold: ['#c9a24a', .26], black: ['#26272b', .45] }[g.hardware || 'gunmetal'];
    const metal = new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1], envMapIntensity: 2.4 });
    const add = (geo, mat) => this.add(geo, mat);
    const threadCol = g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() && g.stitch.toUpperCase() !== '#EEF1F9' ? g.stitch : /* untouched default = tonal thread */ shade(g.color, lum(g.color) > .5 ? -.35 : .32);
    const TH = TEX.thread(), thread = new THREE.MeshStandardMaterial({ color: threadCol, roughness: .5, map: TH.shade, bumpMap: TH.bump, bumpScale: 1.4, alphaMap: TH.alpha, alphaTest: .5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); thread.visible = g.stitchShow !== 'off';
    // painted strap edges: leather straps are cut, sanded and edge-painted, a shade darker and glossier than the face
    const trimHex = '#' + trim.color.getHexString(), edgeMat = new THREE.MeshPhysicalMaterial({ color: shade(trimHex, lum(trimHex) > .5 ? -.4 : lum(trimHex) > .15 ? -.28 : -.1), roughness: .3, clearcoat: .7, clearcoatRoughness: .22, envMapIntensity: 1.6 });
    if (leather) { const rm = TEX.repeat(TEX.mottle(), 2, 2); rm.colorSpace = THREE.NoColorSpace; shell.roughnessMap = rm; trim.roughnessMap = rm; } // handled leather: soft patches of polish over the grain, not one even sheen
    // flat ribbon lying on a surface: centres + normals + width axis, offset sideways; u runs in real length so stitches and zip teeth tile true
    const ribbon = (pts, nrm, ax, off, w, lift, mat, per) => {
      const pos = [], uv = [], idx = []; let s = 0;
      pts.forEach((p, i) => { if (i) s += p.distanceTo(pts[i - 1]); const c = p.clone().addScaledVector(ax[i], off).addScaledVector(nrm[i], lift);
        [-1, 1].forEach(k => { const q = c.clone().addScaledVector(ax[i], k * w / 2); pos.push(q.x, q.y, q.z); uv.push(s / per, k > 0 ? 1 : 0); }); });
      for (let i = 0; i < pts.length - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); return this.add(geo, mat, false);
    };
    const stitch = (pts, nrm, ax, off, lift) => ribbon(pts, nrm, ax, off, .006, lift, thread, .016); // ~6 stitches per inch, heavy saddle thread
    // hardware: rectangular wire loop (handle rings, strap slider, hook eye), in its own XY plane
    const rectRing = (w, h, tr) => { const pts = [], se = v => Math.sign(v) * Math.abs(v) ** .3; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; pts.push(new THREE.Vector3(se(Math.cos(a)) * w / 2, se(Math.sin(a)) * h / 2, 0)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, tr, 8, true); };
    // cross-section (y up, z toward camera); v = 0 sits under the bag so the UV seam hides
    const sec = (v, s = 1) => { const a = v - Math.PI / 2, c = Math.cos(a), sn = Math.sin(a), n = sn < 0 ? 4.2 : 2.3;
      const y = H / 2 * Math.sign(sn) * Math.abs(sn) ** (2 / n), z = D / 2 * Math.sign(c) * Math.abs(c) ** (2 / n) * (1 - .14 * Math.max(0, sn));
      return [y * s, z * s]; };
    const taper = u => 1 - .13 * Math.abs(2 * u - 1) ** 4, end = taper(0), DOME = .045; // soft shoulders into near-flat end panels (a 1.2" dome read as a lid on a barrel)
    // soft body: the crown settles between the end panels, faint low lumps (strong ones read as inflated), and the leather
    // gathers into narrow folds where it is eased onto each piped end panel (different set on each end)
    const pucker = (u, v) => { const e = Math.max(0, 1 - Math.min(u, 1 - u) / .1); if (!e) return 0; const ph = u < .5 ? .7 : 2.1; return -.011 * e ** 1.5 * Math.abs(Math.sin(4.5 * v + ph + .4 * Math.sin(2 * v))) ** 6; };
    const rad = (u, v) => taper(u) * (1 + Math.sin(Math.PI * clamp(u, 0, 1)) ** .6 * (.007 * Math.sin(u * 9.4 + .6) * Math.cos(v * 3 + 1.1) + .004 * Math.sin(u * 23 + v * 5) + .006 * Math.cos(v * 2 - .4)) - .06 * Math.sin(Math.PI * clamp(u, 0, 1)) ** 2 * Math.max(0, -Math.cos(v)) ** 3 + pucker(u, v));
    const body = add(new ParametricGeometry((u, v, t) => { const [y, z] = sec(v * Math.PI * 2, rad(u, v * Math.PI * 2)); t.set((u - .5) * L, y, z); }, 160, 128), shell);
    const eyes = [];
    [-1, 1].forEach(sx => {
      const cap = add(new ParametricGeometry((r, v, t) => { const [y, z] = sec(v * Math.PI * 2, end * r); t.set(sx * (L / 2 + DOME * (1 - r * r)), y, z); }, 24, 96), trim);
      { const nA = cap.geometry.attributes.normal; for (let i = 0; i <= 96; i++) nA.setXYZ(i * 25, sx, 0, 0); } // the pole row collapses to one point: its derived normal is zero (a black dot mid-panel)
      const ring = []; for (let i = 0; i < 96; i++) { const [y, z] = sec(i / 96 * Math.PI * 2, end * 1.004); ring.push(new THREE.Vector3(sx * L / 2, y, z)); }
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true), 192, .017, 8, true), trim); // piping
      // shoulder-strap D-ring + snap hook on each end panel
      // D-ring high on the end panel (where a weekender carries it, clear of the handles), held by a stitched leather tab
      const dY = H * .3, dX = L / 2 + DOME * .52;
      const tab = add(new THREE.BoxGeometry(.012, .11, .072), [trim, trim, edgeMat, edgeMat, edgeMat, edgeMat]); tab.position.set(sx * (L / 2 + DOME * .66 + .006), dY - .05, 0); tab.rotation.z = sx * .12;
      { const sp = [], sn = [], sa = []; for (let i = 0; i <= 24; i++) { const z = lerp(-.026, .026, i / 24); sp.push(new THREE.Vector3(sx * (L / 2 + DOME * .74 + .0125), dY - .088, z)); sn.push(new THREE.Vector3(sx, 0, 0)); sa.push(new THREE.Vector3(0, 1, 0)); } stitch(sp, sn, sa, 0, .001); }
      const dr = add(new THREE.TorusGeometry(.055, .011, 10, 28, Math.PI * 1.15), metal); dr.position.set(sx * (dX + .006), dY, 0); dr.rotation.set(0, sx * Math.PI / 2, Math.PI * .43);
      // swivel snap hook hanging off the D-ring: hook arc, shank, swivel collar, strap eye
      { const hk = new THREE.Group(); hk.position.set(sx * (dX + .034), dY - .05, 0); hk.rotation.z = sx * .32; this.root.add(hk);
        const part = (geo, y) => { const m = new THREE.Mesh(geo, metal); m.castShadow = m.receiveShadow = true; m.position.y = y; hk.add(m); return m; };
        const arc = part(new THREE.TorusGeometry(.036, .0095, 10, 30, Math.PI * 1.55), 0); arc.rotation.set(0, Math.PI / 2, 0); arc.rotateZ(-Math.PI * .28);
        part(new THREE.CylinderGeometry(.0105, .0105, .06, 12), -.064); part(new THREE.CylinderGeometry(.021, .021, .026, 20), -.104); part(new THREE.CylinderGeometry(.013, .013, .012, 16), -.122);
        part(rectRing(.125, .05, .0075), -.15).rotation.y = Math.PI / 2; hk.updateMatrix(); eyes[sx > 0 ? 1 : 0] = new THREE.Vector3(0, -.15, 0).applyMatrix4(hk.matrix); } // eye wide enough for the 1" strap
      { const sp = [], sn = [], sa = [], rr = .93; for (let i = 0; i <= 120; i++) { const v = i / 120 * Math.PI * 2, [y, z] = sec(v, end * rr); sp.push(new THREE.Vector3(sx * (L / 2 + DOME * (1 - rr * rr)), y, z)); sn.push(new THREE.Vector3(sx, 0, 0)); sa.push(new THREE.Vector3(0, y, z).normalize()); } stitch(sp, sn, sa, 0, .003); }
      cap.castShadow = true;
    });
    // flat band helper: centres + outward normals + width axis → box-section strap
    // Each side is its own strip of vertices (flat faces, crisp corners: shared corners shaded every strap like a rubber
    // tube). Face and back take `mat`; the two cut edges take edge paint when the strap is leather trim.
    const band = (pts, nrm, ax, w, t, mat, edge = mat === trim ? edgeMat : mat) => {
      const pos = [], uv = [], idx = [], n = pts.length, C = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
      const corner = (i, k) => { const [sa, so] = C[k % 4]; return pts[i].clone().addScaledVector(ax[i], sa * w / 2).addScaledVector(nrm[i], so * t / 2); };
      let s = 0; const sl = pts.map((p, i) => (i ? (s += p.distanceTo(pts[i - 1])) : 0));
      const face = k => { const base = pos.length / 3; for (let i = 0; i < n; i++) [k, k + 1].forEach((kk, j) => { const q = corner(i, kk); pos.push(q.x, q.y, q.z); uv.push(sl[i] * 2, j * (k % 2 ? t : w) * 2); });
        for (let i = 0; i < n - 1; i++) { const a = base + i * 2, b = a + 1, c = a + 2, e = a + 3; idx.push(a, c, b, b, c, e); } };
      face(0); face(2); const nFace = idx.length; face(1); face(3);
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
      geo.addGroup(0, nFace, 0); geo.addGroup(nFace, idx.length - nFace, 1); geo.computeVertexNormals(); return add(geo, [mat, edge]);
    };
    // handle straps wrap under the bag; they stop short of the zip
    const xs = L * .19, gap = .42, top = [];
    [-1, 1].forEach(sx => {
      const pts = [], nrm = [], ax = [], u = .5 + sx * xs / L;
      for (let i = 0; i <= 120; i++) { const v = Math.PI + gap + i / 120 * (Math.PI * 2 - gap * 2), [y, z] = sec(v, rad(u, v)), [y2, z2] = sec(v + .01, rad(u, v + .01));
        const tg = new THREE.Vector3(0, y2 - y, z2 - z).normalize(), nn = new THREE.Vector3(0, -tg.z, tg.y); // outward (curve runs counter-clockwise seen from +x)
        if (nn.y * y + nn.z * z < 0) nn.negate(); pts.push(new THREE.Vector3(sx * xs, y, z).addScaledVector(nn, .014)); nrm.push(nn); ax.push(new THREE.Vector3(1, 0, 0)); }
      band(pts, nrm, ax, .15, .022, trim);
      [-1, 1].forEach(k => stitch(pts, nrm, ax, k * .061, .0125));
      top.push(pts[0], pts[pts.length - 1]);
    });
    // zip track + pull along the crown
    { const pts = [], nrm = [], ax = []; for (let i = 0; i <= 60; i++) { const u = .04 + i / 60 * .92, [y] = sec(Math.PI, rad(u, Math.PI)); pts.push(new THREE.Vector3((u - .5) * L, y + .006, 0)); nrm.push(new THREE.Vector3(0, 1, 0)); ax.push(new THREE.Vector3(0, 0, 1)); }
      band(pts, nrm, ax, .09, .012, new THREE.MeshStandardMaterial({ color: '#1b1c20', roughness: .7 }));
      band(pts, nrm, ax, .012, .014, new THREE.MeshStandardMaterial({ color: '#0c0c0e', roughness: .8 }));
      ribbon(pts, nrm, ax, 0, .034, .0085, new THREE.MeshStandardMaterial({ color: HW[0], metalness: 1, roughness: HW[1] + .08, envMapIntensity: 2.4, alphaMap: TEX.zipTeeth(), alphaTest: .5, side: THREE.DoubleSide }), .0115); // interlocked metal teeth
      [-1, 1].forEach(k => stitch(pts, nrm, ax, k * .037, .0075));
      // slider on the track, bail toward the front, and a folded leather pull lying over the curve of the bag
      const up = .8, xp = (up - .5) * L, yc = sec(Math.PI, rad(up, Math.PI))[0];
      const sld = add(new RoundedBoxGeometry(.075, .02, .046, 2, .007), metal); sld.position.set(xp, yc + .017, 0);
      const bail = add(new THREE.TorusGeometry(.014, .0045, 8, 20), metal); bail.position.set(xp, yc + .022, .032); bail.rotation.y = Math.PI / 2; bail.rotation.z = .5;
      { const tp = [], tn = [], ta = []; let s = 0, prev = null;
        for (let v = Math.PI - .05; s < .25 && v > Math.PI / 2; v -= .004) { const [y, z] = sec(v, rad(up, v)), [y2, z2] = sec(v - .004, rad(up, v - .004)), tg = new THREE.Vector3(0, y2 - y, z2 - z).normalize(), nn = new THREE.Vector3(0, tg.z, -tg.y); if (nn.y * y + nn.z * z < 0) nn.negate();
          const p = new THREE.Vector3(xp, y, z).addScaledVector(nn, .011); if (prev) s += p.distanceTo(prev); prev = p; tp.push(p); tn.push(nn); ta.push(new THREE.Vector3(1, 0, 0)); }
        band(tp, tn, ta, .046, .009, trim);
        [-1, 1].forEach(k => stitch(tp.slice(2, -3), tn.slice(2, -3), ta.slice(2, -3), k * .014, .0048)); } }
    // rolled handles: front and back arches meet under a snap wrap
    const apexY = H / 2 + H * .47; // handles sit low and relaxed, not as tall hoops
    [[top[0], top[2]], [top[1], top[3]]].forEach(([a, b]) => {
      const zs = Math.sign(a.z), mid = new THREE.Vector3(0, apexY, zs * .045);
      // each end lies flat along its strap, folds over the ring's top bar, then turns up into the arch
      const sf = p => { const nn = new THREE.Vector3(0, p.y, p.z).normalize(), tt = new THREE.Vector3().crossVectors(nn, new THREE.Vector3(1, 0, 0)).normalize(); if (tt.y < 0) tt.negate(); return [nn, tt]; }, [na, ta] = sf(a), [nb, tb] = sf(b);
      const foot = (p, n, t) => [p.clone().addScaledVector(t, .03).addScaledVector(n, .024), p.clone().addScaledVector(t, .074).addScaledVector(n, .034), p.clone().addScaledVector(t, .1).addScaledVector(n, .1)];
      const curve = new THREE.CatmullRomCurve3([...foot(a, na, ta), new THREE.Vector3(a.x * .8, apexY - .22, zs * .1), mid, new THREE.Vector3(b.x * .8, apexY - .22, zs * .1), ...foot(b, nb, tb).reverse()]);
      { // rolled leather handle: an oval over a cord core (about 5/8" across), flattening into tabs where it loops through
        // the rings, with the closing seam stitched along the underside. Frames come from the arch's own plane, so no twist.
        const N = 150, R = 20, P = curve.getSpacedPoints(N), A0 = P[0], A1 = P[N], M = P[N / 2], Bn = new THREE.Vector3().crossVectors(A1.clone().sub(A0), M.clone().sub(A0)).normalize();
        const fr = P.map((p, i) => { const T = curve.getTangentAt(i / N), Nn = new THREE.Vector3().crossVectors(Bn, T).normalize(); return [T, Nn]; });
        const sgn = Math.sign(fr[N / 2][1].dot(A0.clone().lerp(A1, .5).sub(M))) || 1; // in-plane normal side that faces the bag = underside
        const pos = [], uv = [], idx = []; let s = 0;
        const eN = [na, nb].map(n => n.clone().multiplyScalar(Math.sign(n.dot(Bn)) || 1)); // flat tabs turn to lie on the strap: thin axis → surface normal
        P.forEach((c, i) => { if (i) s += c.distanceTo(P[i - 1]); const t = i / N, flat = 1 - THREE.MathUtils.smoothstep(Math.min(t, 1 - t), 0, .14), rx = lerp(.029, .038, flat), ry = lerp(.024, .0065, flat), T = fr[i][0];
          const thin = Bn.clone().lerp(eN[t < .5 ? 0 : 1], flat).normalize(), wide = new THREE.Vector3().crossVectors(thin, T).normalize(); thin.crossVectors(T, wide);
          for (let j = 0; j <= R; j++) { const th = j / R * Math.PI * 2, q = c.clone().addScaledVector(wide, rx * Math.cos(th) * sgn).addScaledVector(thin, ry * Math.sin(th)); pos.push(q.x, q.y, q.z); uv.push(s * 2, j / R * .2); } });
        for (let i = 0; i < N; i++) for (let j = 0; j < R; j++) { const a = i * (R + 1) + j, b = a + 1, c2 = a + R + 1, e = c2 + 1; idx.push(a, b, c2, b, e, c2); }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); add(geo, trim);
        const i0 = Math.round(N * .13), i1 = Math.round(N * .87), sp = [], sn = [], sa = [];
        for (let i = i0; i <= i1; i++) { const Nn = fr[i][1].clone().multiplyScalar(sgn); sp.push(P[i].clone().addScaledVector(Nn, .029)); sn.push(Nn); sa.push(Bn.clone()); }
        stitch(sp, sn, sa, 0, .001); }
      [a, b].forEach(p => { const nn = new THREE.Vector3(0, p.y, p.z).normalize(), X = new THREE.Vector3(1, 0, 0), tt = new THREE.Vector3().crossVectors(nn, X).normalize(); if (tt.y < 0) tt.negate();
        const ring = add(rectRing(.2, .078, .0095), metal); ring.position.copy(p).addScaledVector(tt, .035).addScaledVector(nn, .014); ring.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, tt, new THREE.Vector3().crossVectors(X, tt))); /* rectangular ring: the strap folds over one bar, the handle over the other */
        [-1, 1].forEach(k => { const rv = add(new THREE.CylinderGeometry(.014, .014, .012, 16), metal); rv.position.copy(p).add(new THREE.Vector3(0, -.05 - k * .045, 0)).addScaledVector(new THREE.Vector3(0, p.y, p.z).normalize(), .013); rv.lookAt(rv.position.clone().add(new THREE.Vector3(0, p.y, p.z))); rv.rotateX(Math.PI / 2); }); });
    });
    { // grip wrap: a sleeve of leather (real wall thickness, painted cut ends) folded round both handles, the overlap
      // closed by two snaps on top and stitched across at each end. A capsule here read as a plastic pill.
      const wl = H * .26, hw = .086, hh = .037, rr = (w, h, r) => { const s = new THREE.Shape(), P = Math.PI; s.moveTo(-w + r, -h); s.lineTo(w - r, -h); s.absarc(w - r, -h + r, r, -P / 2, 0); s.lineTo(w, h - r); s.absarc(w - r, h - r, r, 0, P / 2); s.lineTo(-w + r, h); s.absarc(-w + r, h - r, r, P / 2, P); s.lineTo(-w, -h + r); s.absarc(-w + r, -h + r, r, P, P * 1.5); return s; };
      const sh = rr(hw, hh, .03), hole = rr(hw - .007, hh - .007, .024); sh.holes.push(hole);
      const wg = new THREE.ExtrudeGeometry(sh, { depth: wl, bevelEnabled: false, curveSegments: 10 }); wg.translate(0, 0, -wl / 2); wg.rotateY(Math.PI / 2); wg.translate(0, apexY, 0); add(wg, [edgeMat, trim]); // group 0 = cut ends
      const lap = add(new THREE.BoxGeometry(wl, .005, .05), [edgeMat, edgeMat, trim, trim, edgeMat, edgeMat]); lap.position.set(0, apexY + hh + .0025, -.012); // overlap edge of the fold
      const per = sh.getPoints(10).map(p => new THREE.Vector3(0, p.y, -p.x)); // perimeter in the y-z plane (shape x maps to -z)
      [-1, 1].forEach(k => { const snap = add(new THREE.SphereGeometry(.019, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), metal); snap.scale.y = .4; snap.position.set(k * wl * .28, apexY + hh + .005, .004);
        const sp = [], sn = [], sa = []; per.forEach(p => { const n = p.clone().setX(0); n.y /= hh; n.z /= hw; n.normalize(); sp.push(new THREE.Vector3(k * (wl / 2 - .016), apexY + p.y, p.z)); sn.push(n); sa.push(new THREE.Vector3(1, 0, 0)); }); sp.push(sp[0].clone()); sn.push(sn[0].clone()); sa.push(sa[0].clone()); stitch(sp, sn, sa, 0, .0015); }); }
    // shoulder strap: ring to ring, draped across the front with a pad
    // Each end hangs from its snap hook's eye and twists flat through it (face to the end panel), then settles face-out across
    // the front; the end folds back through the eye and is box-stitched, as on a real strap.
    { const ey = e => e.clone().add(new THREE.Vector3(0, -.012, 0)), drop = e => e.clone().add(new THREE.Vector3(Math.sign(e.x) * .012, -.14, .015)), c = new THREE.CatmullRomCurve3([ey(eyes[0]), drop(eyes[0]), ...[[-1.07, -.2, .3], [-.85, -.5, .62], [-.3, -.66, .78], [.3, -.62, .8], [.85, -.45, .62], [1.07, -.18, .3]].map(([x, y, z]) => new THREE.Vector3(x * (L / 2 + .06), y * H, z * D)), drop(eyes[1]), ey(eyes[1])]);
      const pts = c.getSpacedPoints(160), nrm = [], ax = []; pts.forEach((p, i) => { const t = i / 160, tg = c.getTangentAt(t), e = 1 - THREE.MathUtils.smoothstep(Math.min(t, 1 - t), .03, .17), want = new THREE.Vector3(0, 0, 1).lerp(new THREE.Vector3(Math.sign(p.x), 0, 0), e).normalize(), a = new THREE.Vector3().crossVectors(tg, want).normalize(); ax.push(a); nrm.push(new THREE.Vector3().crossVectors(a, tg).normalize()); });
      band(pts, nrm, ax, .105, .014, trim);
      [-1, 1].forEach(e => stitch(pts, nrm, ax, e * .041, .0085));
      { const k = Math.max(3, Math.round(.17 / (c.getLength() / 160))); [[0, k], [160 - k, 160]].forEach(([i0, i1]) => { const sl = a => a.slice(i0, i1 + 1);
          band(sl(pts).map((p, j) => p.clone().addScaledVector(nrm[i0 + j], -.0145)), sl(nrm), sl(ax), .105, .014, trim); // folded-back layer
          [i0 ? i0 + 1 : i1 - 1, i0 ? i0 + Math.round(k * .6) : Math.round(k * .4)].forEach(i => { const tg = c.getTangentAt(i / 160), sp = [], sn = [], sa = []; for (let j = 0; j <= 16; j++) { sp.push(pts[i].clone().addScaledVector(ax[i], lerp(-.041, .041, j / 16))); sn.push(nrm[i]); sa.push(tg); } stitch(sp, sn, sa, 0, .0085); }); }); }
      const k = 80, pad = add(new RoundedBoxGeometry(.48, .15, .03, 6, .0148), trim); pad.position.copy(pts[k]).addScaledVector(nrm[k], .02); pad.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(c.getTangentAt(.5), ax[k].clone().negate(), nrm[k]));
      const bq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(c.getTangentAt(118 / 160), ax[118].clone().negate(), nrm[118])); // length-adjusting slider: frame + centre bar
      const bk = add(rectRing(.085, .145, .008), metal); bk.position.copy(pts[118]).addScaledVector(nrm[118], .01); bk.quaternion.copy(bq);
      const bar = add(new THREE.CylinderGeometry(.007, .007, .135, 10), metal); bar.position.copy(pts[118]).addScaledVector(nrm[118], .016); bar.quaternion.copy(bq); }
    // the swing tag loops through the outer bar of the front-right handle ring (the old leather luggage tag sat buried
    // inside the body with only its loop poking out as a stray flap)
    { const p = top[3], nn = new THREE.Vector3(0, p.y, p.z).normalize(), tt = new THREE.Vector3().crossVectors(nn, new THREE.Vector3(1, 0, 0)).normalize(); if (tt.y < 0) tt.negate();
      this.tagAnchor = p.clone().addScaledVector(tt, .035).addScaledVector(nn, .014).add(new THREE.Vector3(.1, 0, 0)); }
    // base studs
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([a, b]) => { const s = add(new THREE.SphereGeometry(.036, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), metal); s.rotation.x = Math.PI; s.scale.y = .6; s.position.set(a * L * .36, -H / 2 + .004, b * D * .3); }); // domed feet
    this.modelMeshes = [body]; this.torso = body;
    this.P = { w: L / 4, d: D / 2, h: H, rise: 0, neckR: .3, side: false };
    this.updateDecals();
  },
  /* ---------- watch ---------- */
  buildWatch(d) {
    // Real proportions at 42 mm (1 unit ≈ 20 mm): case ≈ 10.5 mm tall, dial recessed under a machined bezel, domed sapphire
    // model heads (debranded marketplace cases) replace only the case; dial, hands, crystal and straps stay ours
    const head = W0 => W0.head && W0.head !== 'built' && W0.head !== 'shock' ? this.loadHead(W0.head) : null, hd = head(watchSpec(d)); this.lcd = null;
    const W = hd ? { ...watchSpec(d), shape: 'round', bezelStyle: 'none' } : watchSpec(d), sc = W.dia / 42, grp = new THREE.Group(); this.root.add(grp);
    const mk = (geo, mat, parent = grp) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
    const V2 = a => a.map(([x, y]) => new THREE.Vector2(x, y));
    if (W.head === 'shock') { this.balance = null; this.wheels = []; this.buildShock(d, W, grp, mk); grp.scale.setScalar(sc); grp.rotation.x = .62; return; }
    const caseMat = watchMat(W.caseMat, W.caseWood);
    const cm = CASE_MATS[W.caseMat] || CASE_MATS.steel;
    const metal = cm.kind === 'metal' ? caseMat : W.caseMat === 'wood' ? (BEZELS[W.bezel]?.m ? watchMat('_bz', null, BEZELS[W.bezel]) : watchMat('wood', W.caseWood)) : watchMat('steel');
    const polished = polishOf(metal, Math.min(.16, metal.roughness)); polished.envMapIntensity = 1.3;
    const steel = watchMat('steel');
    const G = WATCH_GEOM[W.shape] || WATCH_GEOM.round;
    const TOP = .17, DIAL_Y = .14, BZ_TOP = .255, CRY_Y = .262, MID = -.055;
    // case
    if (hd) {
      const h = hd.clone(true), dark = new THREE.MeshStandardMaterial({ color: '#17181b', metalness: .4, roughness: .35 }), hm = cm.kind === 'metal' ? caseMat : steel;
      h.scale.setScalar(G.dialR); h.position.y = DIAL_Y + HEAD_LIFT; h.traverse(o => { if (o.isMesh) { o.material = o.name.startsWith('dark') ? dark : hm; o.castShadow = o.receiveShadow = true; } }); grp.add(h);
    } else if (W.shape === 'round') {
      mk(new THREE.LatheGeometry(V2([[0, -.28], [.6, -.28], [.64, -.272], [.67, -.25], [.69, -.238], [.84, -.234], [.92, -.222], [.985, -.18], [1.03, -.11], [1.048, -.03], [1.05, .04], [1.042, .1], [1.02, .14], [.99, .162], [.96, TOP], [.93, TOP], [.92, DIAL_Y], [.76, DIAL_Y]]), 160), caseMat);
    } else {
      // shaped case: a ring with the dial well cut through, closed underneath by a caseback
      const cs = new THREE.Shape(shapePts(W.shape, 1));
      cs.holes.push(new THREE.Path(G.dialRect ? shapePts(W.shape, G.dialScale * 1.01).reverse() : circlePts(G.dialR + .01, 128)));
      const g = new THREE.ExtrudeGeometry(cs, { depth: .34, bevelEnabled: true, bevelThickness: .06, bevelSize: .055, bevelSegments: 8, curveSegments: 72 });
      g.rotateX(-Math.PI / 2); g.computeBoundingBox(); g.translate(0, TOP - g.boundingBox.max.y, 0); g.computeBoundingBox(); mk(g, caseMat);
      const back = mk(new THREE.CircleGeometry(Math.min(G.halfX, G.halfZ) * .9, 96), steel); back.rotation.x = Math.PI / 2; back.position.y = g.boundingBox.min.y - .002;
    }
    // dial (shape-aware), movement for skeleton / open-heart
    const dialR = G.dialR, insert = /diver|gmt|tachy/.test(W.bezelStyle) && W.shape === 'round';
    const dialShape = G.dialRect ? shapePts(W.shape, G.dialScale) : null;
    const dialGeo = () => { if (!dialShape) return new THREE.CircleGeometry(dialR, 128); const g = new THREE.ShapeGeometry(new THREE.Shape(dialShape), 64), p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) / dialR + 1) / 2, (p.getY(i) / dialR + 1) / 2); return g; };
    const open = W.dialStyle === 'skeleton' || W.dialStyle === 'openheart';
    const dialTex = new THREE.CanvasTexture(dialCanvas(d, W, G.fit)); dialTex.colorSpace = THREE.SRGBColorSpace; dialTex.anisotropy = 16; dialTex.userData.own = true;
    const finish = DIAL_STYLES[W.dialStyle] || DIAL_STYLES.classic;
    const dial = mk(dialGeo(), new THREE.MeshPhysicalMaterial({ map: dialTex, roughness: finish.rough, metalness: finish.metal, clearcoat: W.dialStyle === 'enamel' ? 1 : .2, envMapIntensity: .55, alphaTest: open ? .4 : 0, side: THREE.DoubleSide }));
    dial.rotation.x = -Math.PI / 2; dial.position.y = DIAL_Y;
    if ((W.markers || 'applied') === 'applied') this.appliedMarkers(d, W, G, grp, mk, dialGeo, DIAL_Y);
    // rehaut: the angled chapter ring between dial and crystal (round cases)
    if (!hd && (W.shape === 'round' || W.shape === 'cushion')) mk(new THREE.LatheGeometry(V2([[dialR - .005, DIAL_Y + .002], [dialR + .05, TOP + .03]]), 160), new THREE.MeshStandardMaterial({ color: shade(W.dial, lum(W.dial) > .5 ? -.08 : .1), roughness: .6, metalness: .2, side: THREE.DoubleSide }));
    this.balance = null; this.wheels = [];
    if (open) {
      // dial well: dark walls + floor under the open dial
      const well = new THREE.ExtrudeGeometry(new THREE.Shape(dialShape ? shapePts(W.shape, G.dialScale * 1.01) : circlePts(dialR + .01, 128).reverse()), { depth: .21, bevelEnabled: false, curveSegments: 64 });
      well.rotateX(-Math.PI / 2); mk(well, new THREE.MeshStandardMaterial({ color: '#0d0e11', metalness: .5, roughness: .55, side: THREE.BackSide })).position.y = DIAL_Y - .21;
      const k = dialShape ? .69 / .76 : dialR / .76, mv = this.buildMovement(W, grp, mk, k, DIAL_Y - .2, steel);
      if (W.dialStyle === 'openheart') { mv.rotation.y = -Math.PI / 2; mv.position.x = -.54 * G.fit * dialR + .36 * k; } // balance under the dial aperture
      else { const ri = dialR * .76 * G.fit - .001; mk(new THREE.LatheGeometry(V2([[ri, DIAL_Y - .03], [ri, DIAL_Y + .001]]), 128), polished.clone()).material.side = THREE.DoubleSide; } // chapter-ring edge
    }
    // bezel
    if (W.shape === 'octagon') {
      const oct = new THREE.Shape(shapePts('octagon', .97)); oct.holes.push(new THREE.Path(circlePts(dialR + .02, 128)));
      const og = new THREE.ExtrudeGeometry(oct, { depth: .05, bevelEnabled: true, bevelThickness: .02, bevelSize: .018, bevelSegments: 4, curveSegments: 72 }); og.rotateX(-Math.PI / 2); og.translate(0, TOP + .02, 0);
      mk(og, polished);
      const sy = TOP + .02 + .05 + .02;
      for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4, s = mk(new THREE.CylinderGeometry(.034, .034, .02, 24), metal); s.position.set(Math.cos(a) * .89, sy, Math.sin(a) * .89); const slot = mk(new THREE.BoxGeometry(.05, .008, .008), new THREE.MeshStandardMaterial({ color: '#2a2a2a', metalness: .8, roughness: .5 })); slot.position.set(s.position.x, sy + .011, s.position.z); slot.rotation.y = -a + .7; }
    } else if (W.shape !== 'round') {
      const fr = new THREE.Shape(shapePts(W.shape, .98)); fr.holes.push(new THREE.Path(G.dialRect ? shapePts(W.shape, G.dialScale * 1.02).reverse() : circlePts(G.dialR + .02, 128)));
      const fg = new THREE.ExtrudeGeometry(fr, { depth: .035, bevelEnabled: true, bevelThickness: .015, bevelSize: .012, bevelSegments: 4, curveSegments: 72 }); fg.rotateX(-Math.PI / 2); fg.translate(0, TOP + .01, 0); mk(fg, W.caseMat === 'wood' ? metal : polished);
    } else if (W.bezelStyle !== 'none' && !hd) {
      // machined bezel: polished outer chamfer, flat top, inner step
      const bzMat = W.bezelStyle === 'gem' ? watchMat(W.caseMat === 'wood' ? 'steel' : W.caseMat) : W.bezelStyle === 'fluted' ? flutedMat(polished) : insert ? metal : polished;
      mk(new THREE.LatheGeometry(V2([[.965, TOP - .005], [.972, TOP + .03], [.968, TOP + .065], [.952, BZ_TOP], [.83, BZ_TOP + .003], [.812, BZ_TOP - .006], [.8, BZ_TOP - .025], [.8, TOP]]), 200), bzMat);
      if (insert) {
        const it = new THREE.CanvasTexture(insertCanvas(W)); it.colorSpace = THREE.SRGBColorSpace; it.anisotropy = 16; it.userData.own = true;
        const ring = mk(new THREE.RingGeometry(.825, .945, 200), new THREE.MeshPhysicalMaterial({ map: it, roughness: .18, metalness: .1, clearcoat: 1, clearcoatRoughness: .05 })); ring.rotation.x = -Math.PI / 2; ring.position.y = BZ_TOP + .004;
      } else if (W.bezelStyle === 'gem') {
        const gm = new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0, roughness: 0, transmission: 1, ior: 2.4, thickness: .2, iridescence: .4, envMapIntensity: 3 });
        const gg = new THREE.OctahedronGeometry(.036, 1), n = 52, inst = new THREE.InstancedMesh(gg, gm, n), o = new THREE.Object3D();
        for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; o.position.set(Math.cos(a) * .885, BZ_TOP + .02, Math.sin(a) * .885); o.rotation.set(Math.PI / 2, 0, a); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); }
        grp.add(inst);
      }
    }
    // hands — pivot at center, pointing to 12 (-z)
    // hour and minute hands are polished metal with a lume inlay on dark dials; the seconds hand is lacquered, with a counterweight tail
    const handMat = (c, paint) => new THREE.MeshPhysicalMaterial({ color: c, metalness: paint ? .25 : .65, roughness: paint ? .35 : .2, clearcoat: paint ? .6 : .4, clearcoatRoughness: .2, envMapIntensity: 1.2 }); // not a full mirror: the hands must stay readable against a dark dial
    const lumeMat = lum(W.dial) < .45 ? new THREE.MeshStandardMaterial({ color: '#e9ecdc', roughness: .7, emissive: '#b8d3b0', emissiveIntensity: .06 }) : null;
    const hand = (len, wid, col, y, style, sec) => { const m = mk(handGeo(style, len, wid, sec ? .24 : .1), handMat(col, sec)); m.position.y = y;
      if (sec) { const cw = mk(new THREE.CylinderGeometry(.026, .026, .011, 24), m.material, m); cw.position.set(0, .0065, .17); }
      else if (lumeMat) { const lg = handLume(style, len, wid); if (lg) { const l = mk(lg, lumeMat, m); l.position.y = .0172; l.castShadow = false; } }
      return m; };
    const hl = dialR / .89;
    this.hands = { h: hand(.5 * hl, .065, W.index, DIAL_Y + .012, W.hands), m: hand(.75 * hl, .046, W.index, DIAL_Y + .03, W.hands === 'mercedes' ? 'sword' : W.hands), s: hand(.84 * hl, .012, W.accent, DIAL_Y + .048, 'baton', true) };
    { const cap = mk(new THREE.CylinderGeometry(.034, .04, .062, 32), handMat(W.index)); cap.position.y = DIAL_Y + .034; const dome = mk(new THREE.SphereGeometry(.034, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), cap.material, cap); dome.scale.y = .35; dome.position.y = .031; }
    // domed sapphire crystal
    const cR = hd ? dialR * 1.01 : insert ? .825 : W.shape === 'round' ? .81 : dialR, dome = .025, sR = (cR * cR + dome * dome) / (2 * dome);
    const cry = mk(W.shape === 'round' || W.shape === 'cushion' || W.shape === 'octagon' ? new THREE.SphereGeometry(sR, 128, 12, 0, Math.PI * 2, 0, Math.asin(cR / sR)) : dialGeo(),
      // sapphire with an anti-reflective underside: reflections pick up the faint blue-violet bloom of the coating
      new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 1, thickness: .04, ior: 1.77, roughness: 0, metalness: 0, clearcoat: 1, envMapIntensity: 1.6, transparent: true, opacity: 1, iridescence: .35, iridescenceIOR: 1.38, iridescenceThicknessRange: [160, 380] }));
    if (hd) cry.position.y = DIAL_Y + HEAD_LIFT + (hd.userData.glass || 0) * dialR + .012 + dome - sR;
    else if (W.shape === 'round' || W.shape === 'cushion' || W.shape === 'octagon') cry.position.y = CRY_Y + dome - sR; else { cry.rotation.x = -Math.PI / 2; cry.position.y = CRY_Y; }
    cry.castShadow = false;
    // knurled crown + stem + guards
    const crownMat = cm.kind === 'metal' ? metal : steel;
    const gear = new THREE.Shape(); for (let i = 0; i <= 64; i++) { const a = i / 64 * Math.PI * 2, r = i % 2 ? .122 : .132; i ? gear.lineTo(Math.cos(a) * r, Math.sin(a) * r) : gear.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    const cg2 = new THREE.ExtrudeGeometry(gear, { depth: .13, bevelEnabled: true, bevelThickness: .018, bevelSize: .014, bevelSegments: 3, curveSegments: 8 }); cg2.rotateY(Math.PI / 2);
    if (!hd) {
    const crown = mk(cg2, polishOf(crownMat, Math.min(.22, crownMat.roughness))); crown.position.set(G.halfX + .05, MID, 0); // 6.5 mm crown on a 42 mm case
    const stem = mk(new THREE.CylinderGeometry(.062, .062, .08, 24), crownMat); stem.rotation.z = Math.PI / 2; stem.position.set(G.halfX + .01, MID, 0);
    if (W.crownGuards) [-1, 1].forEach(s => { const gd = mk(new RoundedBoxGeometry(.15, .2, .09, 4, .04), caseMat); gd.position.set(G.halfX + .02, MID, s * .2); });
    // lugs (integrated octagon has none)
    }
    if (W.shape !== 'octagon' && !hd) { const lg = lugGeo(); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => { const l = mk(lg, caseMat); l.position.set(sx * .63, 0, sz * (G.halfZ - .34)); if (sz < 0) l.rotation.y = Math.PI; }); }
    const bm = cm.kind === 'metal' ? metal : steel, bp = polishOf(bm, .17); bp.envMapIntensity = 1.35; // polished, not a perfect mirror
    this.buildStrap(W, grp, mk, { metal: bm, polished: bp, steel }, hd ? { ...G, halfZ: (hd.userData.lugZ || 1.3) * dialR - .2 } : G);
    grp.scale.setScalar(sc); grp.rotation.x = .62;
  },
  // Shock-resistant resin sports watch: rounded-square resin body over a steel caseback, lug shoulders, raised bezel with
  // exposed screws and grip ribs, guarded pushers, recessed face with a live LCD (digital or ana-digi), integrated resin strap.
  buildShock(d, W, grp, mk) {
    // moulded urethane: a fine spark-eroded texture under a soft coat, so edges pick up a highlight instead of reading as clay
    const resin = new THREE.MeshPhysicalMaterial({ color: W.strapColor, roughness: .55, clearcoat: .3, clearcoatRoughness: .42, sheen: .3, sheenRoughness: .6, sheenColor: new THREE.Color(W.strapColor).lerp(new THREE.Color('#fff'), .3), bumpMap: TEX.repeat(TEX.grain('smooth'), 5, 5), bumpScale: .3 });
    const bezelMat = resin.clone(); bezelMat.roughness = .4; bezelMat.clearcoat = .55; bezelMat.clearcoatRoughness = .25; // the bezel is the glossier of the two finishes
    const cm = CASE_MATS[W.caseMat] || CASE_MATS.steel, metal = cm.kind === 'metal' ? watchMat(W.caseMat) : watchMat('steel'), polished = polishOf(metal, .18);
    const ext = (shape, depth, bevel) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * .9, bevelSegments: 6, curveSegments: 64 }); g.rotateX(-Math.PI / 2); return g; };
    const sq = (hx, hz, p = 3.4, n = 128) => Array.from({ length: n }, (_, i) => { const a = -i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return new THREE.Vector2(Math.sign(c) * Math.abs(c) ** (2 / p) * hx, Math.sign(s) * Math.abs(s) ** (2 / p) * hz); });
    const at = (m, x, y, z) => { m.position.set(x, y, z); return m; };
    const TOP = .3, R = .72, ana = W.display === 'anadigi';
    at(mk(ext(new THREE.Shape(sq(1.08, 1.02)), .5, .11), resin), 0, TOP - .61, 0);                       // body
    at(mk(new THREE.CylinderGeometry(.82, .86, .06, 72), metal), 0, TOP - .74, 0);                         // steel caseback
    [-1, 1].forEach(sz => {                                                                                 // lug shoulders
      at(mk(new RoundedBoxGeometry(1.02, .46, .46, 5, .13), resin), 0, TOP - .34, sz * 1.04);
      for (let i = -1; i <= 1; i++) at(mk(new RoundedBoxGeometry(.14, .05, .3, 2, .02), resin), i * .3, TOP - .1, sz * 1.05);
    });
    const bz = new THREE.Shape(sq(1, .94)); bz.holes.push(new THREE.Path(circlePts(R + .02, 128).reverse()));
    at(mk(ext(bz, .06, .03), bezelMat), 0, TOP, 0);                                                         // raised bezel
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; if (Math.abs(Math.sin(a)) > .5) continue; const rb = mk(new RoundedBoxGeometry(.035, .03, .12, 2, .012), bezelMat); rb.position.set(Math.cos(a) * .88, TOP + .095, Math.sin(a) * .88); rb.rotation.y = -a + Math.PI / 2; } // grip ribs at 3 and 9
    { // brushed steel ring between the resin bezel and the glass, paint-filled lettering on the bezel, accent line at its foot
      const ringM = metal.clone(); ringM.side = THREE.DoubleSide;
      mk(new THREE.LatheGeometry([[R + .02, TOP + .072], [R + .032, TOP + .102], [R + .085, TOP + .102], [R + .1, TOP + .086]].map(p => new THREE.Vector2(...p)), 120), ringM);
      const wr = String(W.wr || '20 ATM').replace(/\D/g, '') || '20';
      const bt = new THREE.CanvasTexture(TEX.canvasHi(1024, (x, w) => { const c = w / 2; x.clearRect(0, 0, w, w); x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '800 38px "Inter"';
        const arc = (str, a0, flip, col) => { x.fillStyle = col; [...str].forEach((ch, i) => { const a = a0 + (i - (str.length - 1) / 2) * .058 * (flip ? -1 : 1); x.save(); x.translate(c + Math.sin(a) * c * .946, c - Math.cos(a) * c * .946); x.rotate(a + (flip ? Math.PI : 0)); x.fillText(ch, 0, 0); x.restore(); }); };
        arc("DON'T POSTPONE PASSION", 0, false, W.index); arc(`WATER RESIST ${wr} BAR`, Math.PI, true, W.accent); }));
      bt.colorSpace = THREE.SRGBColorSpace; bt.anisotropy = 16; bt.userData.own = true;
      const txt = mk(new THREE.RingGeometry(.83, .93, 160), new THREE.MeshStandardMaterial({ map: bt, transparent: true, alphaTest: .35, roughness: .5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); txt.rotation.x = -Math.PI / 2; txt.position.y = TOP + .0915; txt.castShadow = false;
      const line = sq(1.032, .972).map(p => new THREE.Vector3(p.x, TOP - .004, -p.y));
      mk(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line, true), 256, .011, 8, true), new THREE.MeshPhysicalMaterial({ color: W.accent, roughness: .45, clearcoat: .4 })); }
    [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => {                                            // bezel screws
      at(mk(new THREE.CylinderGeometry(.06, .062, .03, 6), polished), sx * .69, TOP + .1, sz * .65);
      const sl = at(mk(new THREE.BoxGeometry(.08, .012, .014), new THREE.MeshStandardMaterial({ color: '#1a1a1c', roughness: .6 })), sx * .69, TOP + .112, sz * .65); sl.rotation.y = .6 * sx * sz;
    });
    [[1, -.46], [1, .46], [-1, -.46], [-1, .46]].forEach(([sx, z]) => {                                      // guarded pushers
      at(mk(new RoundedBoxGeometry(.16, .24, .3, 3, .07), resin), sx * 1.16, TOP - .3, z);
      const p = at(mk(new THREE.CylinderGeometry(.055, .055, .16, 24), polished), sx * 1.25, TOP - .3, z); p.rotation.z = Math.PI / 2;
    });
    { const lb = at(mk(new RoundedBoxGeometry(.3, .1, .1, 3, .04), polished), 0, TOP - .28, 1.24); lb.visible = !ana; } // front light button (digital)
    // face: one canvas holds printed ring, labels and the LCD; redrawn each second
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024; const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16; tex.userData.own = true;
    let last = -1; const draw = () => { const n = new Date(), s = n.getSeconds(); if (s === last) return; last = s; shockFace(cv.getContext('2d'), W, n, ana); tex.needsUpdate = true; }; draw(); this.lcd = draw;
    const face = mk(new THREE.CircleGeometry(R + .02, 96), new THREE.MeshPhysicalMaterial({ map: tex, roughness: .55, metalness: .05 })); face.rotation.x = -Math.PI / 2; face.position.y = TOP + .004;
    mk(new THREE.CylinderGeometry(R + .02, R + .02, .08, 96, 1, true), new THREE.MeshStandardMaterial({ color: shade(W.dial, -.3), roughness: .7, side: THREE.BackSide })).position.y = TOP + .04;
    const glass = mk(new THREE.CircleGeometry(R + .02, 96), new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 1, thickness: .03, ior: 1.52, roughness: 0, clearcoat: 1, envMapIntensity: 1.4 })); glass.rotation.x = -Math.PI / 2; glass.position.y = TOP + .07; glass.castShadow = false;
    if (ana) {
      // steel hands with a wide lume inlay; lacquered seconds hand with a counterweight
      const dark = lum(W.dial) < .45, hm = (c, paint) => new THREE.MeshPhysicalMaterial({ color: c, metalness: paint ? .2 : .7, roughness: paint ? .35 : .24, clearcoat: .4 }), lumeM = new THREE.MeshStandardMaterial({ color: W.index, roughness: .7, emissive: W.index, emissiveIntensity: .05 });
      const hand = (len, wid, col, y, st) => { const sec = wid < .02, m = mk(handGeo(st, len, wid, sec ? .2 : .1), hm(sec ? col : dark ? '#b9bcc2' : '#1d1e20', sec)); m.position.y = y; if (!sec) { const lg = handLume(st === 'dauphine' ? 'baton' : st, len, wid * 1.5); if (lg) { const l = mk(lg, lumeM, m); l.position.y = .0172; l.castShadow = false; } } return m; };
      this.hands = { h: hand(.42, .07, W.index, TOP + .012, W.hands), m: hand(.62, .05, W.index, TOP + .03, W.hands), s: hand(.68, .014, W.accent, TOP + .048, 'baton') };
      mk(new THREE.CylinderGeometry(.03, .03, .05, 24), hm(W.index)).position.y = TOP + .03;
    }
    const strapResin = resin.clone(); strapResin.bumpScale = .12; strapResin.side = THREE.DoubleSide; // the strap is the same urethane as the case
    this.buildStrap({ ...W, strap: 'rubber', shape: 'round' }, grp, mk, { metal, polished, steel: metal, band: strapResin }, { halfZ: 1.12, strapW: 1.14, shock: true });
  },
  // Openworked calibre for skeleton / open-heart dials: plate ring, gear train, bridges with Geneva stripes,
  // jewels, blued screws, pallet fork and a beating balance. Layout in dial units (r .76), -z = 12 o'clock.
  // Applied hour markers: faceted polished batons (lume-filled on dark dials), domed dots, and numerals + mark
  // raised as stacked cut-out layers with a darker edge. Same layout as the printed dial (canvas c ↔ dialR).
  appliedMarkers(d, W, G, grp, mk, dialGeo, y0) {
    const R = G.dialR * G.fit, blocked = dialBlocked(W), lumeOn = lum(W.dial) < .45;
    const metal = new THREE.MeshPhysicalMaterial({ color: W.index, metalness: .92, roughness: .13, clearcoat: .6, clearcoatRoughness: .1, envMapIntensity: 1.25 });
    const lume = new THREE.MeshStandardMaterial({ color: '#e9ecdc', roughness: .7, emissive: '#b8d3b0', emissiveIntensity: .06 });
    const rr = (hw, hh, r) => { const s = new THREE.Shape(); s.moveTo(-hw + r, -hh); s.lineTo(hw - r, -hh); s.quadraticCurveTo(hw, -hh, hw, -hh + r); s.lineTo(hw, hh - r); s.quadraticCurveTo(hw, hh, hw - r, hh); s.lineTo(-hw + r, hh); s.quadraticCurveTo(-hw, hh, -hw, hh - r); s.lineTo(-hw, -hh + r); s.quadraticCurveTo(-hw, -hh, -hw + r, -hh); return s; };
    const bar = (len, wid, ht) => { const b = .0035, g = new THREE.ExtrudeGeometry(rr(wid / 2 - b, len / 2 - b, wid * .1), { depth: ht - b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 4 }); g.rotateX(-Math.PI / 2); g.translate(0, b, 0); return g; };
    const place = (m, a, r, y) => { m.position.set(Math.sin(a) * r, y, -Math.cos(a) * r); m.rotation.y = -a; return m; };
    let text = false;
    for (let hNum = 0; hNum < 12; hNum++) {
      const pos = hNum || 12, a = hNum / 12 * Math.PI * 2; if (blocked.has(pos)) continue;
      const kind = hourKind(W, pos);
      if (kind === 'index') {
        const twin = pos === 12, len = R * (twin ? .21 : .18), wid = G.dialR * (twin ? .036 : .05), rc = R * .93 - len / 2, ht = .014;
        (twin ? [-1, 1] : [0]).forEach(s => {
          const off = s * wid * .75, g = new THREE.Group(); place(g, a, rc, y0 + .0005); mk(bar(len, wid, ht), metal, g).position.x = off;
          if (lumeOn) { const lg = new THREE.ExtrudeGeometry(rr(wid * .26, len * .4, wid * .08), { depth: .0015, bevelEnabled: false }); lg.rotateX(-Math.PI / 2); mk(lg, lume, g).position.set(off, ht + .0002, 0); }
          grp.add(g);
        });
      } else if (kind === 'none') {
        if (pos % 3) continue;
        const r = G.dialR * (pos === 12 ? .04 : .032), dot = mk(new THREE.CylinderGeometry(r * .82, r, .012, 40), metal); place(dot, a, R * .88, y0 + .006);
        if (lumeOn) mk(new THREE.CylinderGeometry(r * .55, r * .55, .002, 32), lume, dot).position.y = .0065;
      } else text = true;
    }
    // numerals + DPP mark: 4 stacked cut-outs, darker below so the edge reads as thickness
    if (text || W.dialStyle !== 'skeleton') {
      const t = new THREE.CanvasTexture(dialCanvas(d, W, G.fit, 'relief')); t.userData.own = true; t.anisotropy = 16;
      const n = 4, step = .003;
      for (let i = 0; i < n; i++) {
        const top = i === n - 1, m = mk(dialGeo(), new THREE.MeshPhysicalMaterial({ color: top ? W.index : shade(W.index, lum(W.index) > .5 ? -.42 : -.2), alphaMap: t, alphaTest: .5, metalness: .9, roughness: top ? .2 : .32, clearcoat: top ? .5 : 0, envMapIntensity: top ? 1 : .8 }));
        m.rotation.x = -Math.PI / 2; m.position.y = y0 + .0015 + i * step; m.castShadow = i === 0;
      }
    }
  },
  buildMovement(W, grp, mk, k, y0, steel) {
    const gold = /gold|rose|bronze/.test(W.caseMat), mv = new THREE.Group(); mv.scale.setScalar(k); mv.position.y = y0; grp.add(mv);
    const M = (c, r, m = 1) => new THREE.MeshPhysicalMaterial({ color: c, metalness: m, roughness: r });
    if (!TEX._c.geneva) { const t = new THREE.CanvasTexture(TEX.canvas(64, 8, (x) => { for (let i = 0; i < 64; i++) { const v = 128 + 120 * Math.sin(i / 64 * Math.PI * 2); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(i, 0, 1, 8); } })); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(34, 1); t.rotation = .5; TEX._c.geneva = t; }
    const plateM = M(gold ? '#6f5a36' : '#2f3237', .45), bridgeM = M(gold ? '#dcc089' : W.caseMat !== 'wood' && lum(caseHex(W)) < .2 ? '#3b3e44' : '#cfd2d7', .28), wheelM = M(gold ? '#e6e8ec' : '#d9b46c', .22), pinM = M('#9ea2a8', .18), dark = M('#4b4e54', .3);
    bridgeM.bumpMap = TEX._c.geneva; bridgeM.bumpScale = .45; bridgeM.clearcoat = .3;
    const blue = new THREE.MeshPhysicalMaterial({ color: '#1f45b0', metalness: .85, roughness: .22, clearcoat: .6 }), ruby = new THREE.MeshPhysicalMaterial({ color: '#c0152f', roughness: .04, clearcoat: 1, sheen: .4, sheenColor: new THREE.Color('#ff6a7a') }), chaton = M('#e6cc92', .18);
    const P = (x, z) => new THREE.Vector2(x, -z), add = (geo, mat, x = 0, y = 0, z = 0) => { const m = mk(geo, mat, mv); m.position.set(x, y, z); return m; };
    const ext = (shape, depth, bevel = .005) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 40 }); g.rotateX(-Math.PI / 2); return g; };
    const arm = (pts, w) => { const c = new THREE.SplineCurve(pts), L = [], R = [], N = 60; for (let i = 0; i <= N; i++) { const p = c.getPoint(i / N), t = c.getTangent(i / N), n = new THREE.Vector2(-t.y, t.x), hw = w / 2 * (1 - .25 * Math.sin(i / N * Math.PI)); L.push(p.clone().addScaledVector(n, hw)); R.unshift(p.clone().addScaledVector(n, -hw)); } return new THREE.Shape(L.concat(R)); };
    const disc = r => { const s = new THREE.Shape(); s.absarc(0, 0, r, 0, Math.PI * 2, false); return s; };
    const gearShape = (r, teeth, spokes, esc = false) => {
      const s = new THREE.Shape(), rr = r * (esc ? .78 : .93), d = Math.PI * 2 / teeth;
      for (let i = 0; i < teeth; i++) { const a = i * d; (esc ? [[rr, 0], [r, .55], [r * .96, .72], [rr, .76]] : [[rr, 0], [r, .28], [r, .5], [rr, .78]]).forEach(([q, f], j) => { const b = a + f * d; i || j ? s.lineTo(Math.cos(b) * q, Math.sin(b) * q) : s.moveTo(Math.cos(b) * q, Math.sin(b) * q); }); }
      s.closePath();
      const rin = rr - r * .13, hub = r * .26, hw = r * .05;
      for (let j = 0; j < spokes; j++) { const a0 = j / spokes * Math.PI * 2, a1 = a0 + Math.PI * 2 / spokes, o1 = Math.asin(hw / rin), o2 = Math.asin(Math.min(.95, hw / hub)), h = new THREE.Path(); h.absarc(0, 0, rin, a0 + o1, a1 - o1, false); h.absarc(0, 0, hub, a1 - o2, a0 + o2, true); h.closePath(); s.holes.push(h); }
      return s;
    };
    const jewel = (x, y, z, r = .022) => { add(new THREE.CylinderGeometry(r, r * 1.1, .008, 24), chaton, x, y + .004, z); add(new THREE.CylinderGeometry(r * .5, r * .55, .006, 20), ruby, x, y + .009, z); add(new THREE.SphereGeometry(r * .14, 8, 6), pinM, x, y + .012, z); };
    const screw = (x, y, z, r = .019) => { add(new THREE.CylinderGeometry(r, r, .01, 20), blue, x, y + .005, z); const sl = add(new THREE.BoxGeometry(r * 1.8, .004, r * .3), M('#0b1640', .4), x, y + .01, z); sl.rotation.y = Math.random() * 3; };
    // plate: skeletonised ring + three supporting arms
    const ring = disc(.76); ring.holes.push(new THREE.Path().absarc(0, 0, .655, 0, Math.PI * 2, true)); add(ext(ring, .02), plateM, 0, .012);
    [[[P(-.7, .22), P(-.34, .16), P(0, 0)], .075], [[P(.69, -.24), P(.32, -.33), P(0, -.4)], .075], [[P(-.52, .5), P(-.2, .5), P(0, .36)], .06]].forEach(([p, w]) => add(ext(arm(p, w), .02), plateM, 0, .012));
    // gear train: barrel → centre → third → fourth → escape
    add(new THREE.CylinderGeometry(.2, .2, .004, 48), M('#141518', .5), 0, .04, -.4);
    const spring = []; for (let a = 0; a < Math.PI * 2 * 9; a += .12) { const r = .045 + a / (Math.PI * 2 * 9) * .15; spring.push(new THREE.Vector3(Math.cos(a) * r, .055, -.4 + Math.sin(a) * r)); }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spring), 900, .0035, 4), M('#b9bcc2', .3));
    const wheel = (x, z, y, r, teeth, spokes, spin, esc, depth = .012) => { const m = add(ext(gearShape(r, teeth, spokes, esc), depth, .002), wheelM, x, y, z); add(new THREE.CylinderGeometry(r * .2, r * .2, .05, 16), pinM, x, y, z); this.wheels.push({ m, spin, esc }); return m; };
    wheel(0, -.4, .045, .25, 72, 5, -.002, false, .03);
    wheel(0, 0, .06, .17, 60, 4, .0167);
    wheel(.28, -.1, .075, .13, 54, 5, -.03);
    wheel(.36, .18, .06, .11, 48, 4, .105);
    wheel(.22, .44, .07, .075, 15, 5, -6, true);
    // pallet fork with ruby pallets
    add(ext(arm([P(.2, .4), P(.12, .37), P(.045, .36)], .02), .008, .002), dark, 0, .086);
    [[.25, .39], [.18, .47]].forEach(([x, z]) => add(new THREE.BoxGeometry(.012, .01, .02), ruby, x, .09, z));
    // balance: rim with timing screws, cross arms, hairspring, roller
    const bw = new THREE.Group(); bw.position.set(0, .095, .36); mv.add(bw);
    const bal = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; bw.add(m); return m; };
    bal(new THREE.TorusGeometry(.13, .011, 12, 72), wheelM).rotation.x = Math.PI / 2;
    for (let i = 0; i < 2; i++) bal(new THREE.BoxGeometry(.26, .008, .014), wheelM).rotation.y = i * Math.PI / 2;
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, s = bal(new THREE.CylinderGeometry(.009, .009, .016, 10), i % 2 ? chaton : pinM); s.rotation.z = Math.PI / 2; s.rotation.y = -a; s.position.set(Math.cos(a) * .143, 0, Math.sin(a) * .143); }
    const coil = []; for (let a = 0; a < Math.PI * 2 * 11; a += .15) { const r = .018 + a * .0013; coil.push(new THREE.Vector3(Math.cos(a) * r, .012, Math.sin(a) * r)); }
    bal(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 600, .0016, 4), M('#2b55c8', .25));
    bal(new THREE.CylinderGeometry(.03, .03, .01, 24), pinM);
    this.balance = bw;
    // bridges: Geneva-striped, chamfered, jewelled at every pivot
    const BY = .1, by = BY + .026;
    [[[P(-.71, -.2), P(-.36, -.43), P(0, -.4), P(.36, -.43), P(.71, -.2)], .08], [[P(.71, -.1), P(.28, -.1), P(.36, .18), P(.22, .44), P(.34, .6)], .06], [[P(-.71, .05), P(-.36, .1), P(0, 0)], .065]].forEach(([p, w]) => {
      add(ext(arm(p, w), .022), bridgeM, 0, BY);
      [p[0], p[p.length - 1]].forEach(e => { if (e.length() > .6) { add(ext(disc(.04), .022), bridgeM, e.x, BY, -e.y); screw(e.x, by, -e.y); } });
    });
    add(ext(disc(.075), .026), bridgeM, 0, BY, -.4); screw(0, by + .004, -.4, .034); // barrel screw
    [[0, 0, .05], [.28, -.1, .036], [.36, .18, .034], [.22, .44, .03]].forEach(([x, z, r]) => { add(ext(disc(r), .022), bridgeM, x, BY, z); if (x || z) jewel(x, by, z, r * .62); });
    // balance cock + shock setting
    const CY = .13; add(ext(arm([P(-.6, .44), P(-.32, .52), P(-.08, .42), P(0, .36)], .08), .02), bridgeM, 0, CY); add(ext(disc(.048), .02), bridgeM, 0, CY, .36);
    add(ext(disc(.04), .02), bridgeM, -.6, CY, .44); screw(-.6, CY + .024, .44); jewel(0, CY + .024, .36, .028);
    add(new THREE.TorusGeometry(.03, .0035, 6, 24, Math.PI * 1.4), chaton, 0, CY + .036, .36).rotation.x = Math.PI / 2;
    return mv;
  },
  loadHead(name) {
    this.heads ??= {}; this.headWait ??= {};
    if (this.heads[name]) return this.heads[name];
    this.headWait[name] ??= new GLTFLoader().loadAsync(`assets/models/watch-${name}.glb`).then(g => { this.heads[name] = g.scene.children[0] || g.scene; this.heads[name].userData = { ...(g.scene.userData || {}), ...(g.scene.children[0]?.userData || {}) }; if (S.current?.category === 'watch' && S.view === 'studio') this.build(); }).catch(e => console.warn('watch head', name, e));
    return null;
  },
  // Worn view: a forearm through the strap. Its wrist section is fitted to the strap loop (it meets the caseback and the
  // inside of the strap), swells toward the elbow, flattens into the back of the hand and fades out at both ends like a
  // cropped product shot. The watch shadows the skin; the arm casts nothing and is left out of the framing.
  // The worn hand: a scanned left hand (Artec 3D, CC BY) posed relaxed, with a forearm lofted from the scan's wrist, built
  // by dpp-render/hand_build.py into assets/models/watch-arm.glb (26k triangles, the scan's skin detail in a 2K normal map).
  // Its extras say where the watch sits (dpp_watchX, mm) and the arm's half width / depth and top there.
  loadArm() {
    if (this.armSrc) return this.armSrc;
    this.armWait ??= new GLTFLoader().loadAsync(`assets/models/watch-arm.glb?v=${MODEL_V}`).then(g => { let m = null; g.scene.traverse(o => { if (o.isMesh && !m) m = o; });
      this.armSrc = m; if (m && S.current?.category === 'watch' && S.view === 'studio') this.build(); }).catch(e => console.warn('watch arm', e));
    return null;
  },
  addHand(W, grp, RW, top, src) {
    // fitted to the strap loop like the old lathe arm: across (z) to the loop's inside, depth (y) so the underside meets the
    // bottom of the strap. Length follows the mean of the two, so the hand keeps its proportions (the two differ by ~2%).
    const form = W.wrist === 'form', tone = SKIN[W.wrist].c, u = src.userData, a0 = RW - .07, b0 = (top + 2.44) / 2, kz = a0 / (u.dpp_halfW || 28.4), ky = b0 / (u.dpp_halfD || 20.4), k = (kz + ky) / 2, geo = src.geometry;
    // tone across the arm and hand (vertex colour times the base), worked out once: the inner forearm and the palm paler, the
    // back of the wrist and hand a touch darker and warmer, knuckles and fingertips a little rosier; alpha fades the arm out
    // toward the elbow, well clear of the watch
    if (!geo.userData.tone) { const P = geo.attributes.position, cl = new Float32Array(P.count * 4), sm = THREE.MathUtils.smoothstep, wx = u.dpp_watchX ?? -32, hd = u.dpp_halfD || 20.5, ty = u.dpp_topY || 19.6;
      for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), up = clamp((y - (ty - hd)) / hd, -1, 1), hand = sm(x, 4, 60), inner = sm(-up, 0, .9) * (1 - hand * .5), back = sm(up, .2, 1), tips = sm(x, 125, 175);
        const kk = 1 + .09 * inner - .05 * back * (1 - hand * .3) - .03 * hand; cl[i * 4] = kk * (1 + .025 * hand + .015 * back + .03 * tips); cl[i * 4 + 1] = kk * (1 - .02 * hand - .015 * tips); cl[i * 4 + 2] = kk * (1 - .03 * hand - .01 * back - .01 * tips); cl[i * 4 + 3] = sm(x, wx - 205, wx - 120); }
      geo.setAttribute('color', new THREE.BufferAttribute(cl, 4)); geo.userData.tone = 1; }
    const nm = src.material.normalMap;
    const mat = new THREE.MeshPhysicalMaterial({ color: tone, roughness: form ? .82 : .5, ior: 1.4, specularIntensity: form ? 1 : .7, sheen: form ? .15 : .22, sheenRoughness: .6, sheenColor: new THREE.Color(tone).lerp(new THREE.Color('#ffffff'), form ? .35 : .25), vertexColors: true, transparent: true, envMapIntensity: .5,
      ...(nm ? { normalMap: nm, normalScale: src.material.normalScale.clone().multiplyScalar(form ? .5 : 1) } : {}), ...(form ? {} : { clearcoat: .1, clearcoatRoughness: .32 }) });
    if (!form) skinScatter(mat);
    const place = m => { m.scale.set(k, ky, kz); m.position.set(-(u.dpp_watchX ?? -32) * k, top - (u.dpp_topY || 19.6) * ky, 0); m.userData.noFit = true; m.castShadow = false; return m; };
    this.handFit = { parent: grp, p: new THREE.Vector3((40 - (u.dpp_watchX ?? -32)) * k, top, 0) }; // into the back of the hand: the 3/4 camera sits on the hand side, so more than this and the hand fills the frame
    const arm = place(new THREE.Mesh(geo, mat)); arm.name = 'Wrist'; arm.receiveShadow = true; arm.renderOrder = 1; grp.add(arm);
    const occ = place(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false }))); occ.name = 'Wrist depth'; occ.renderOrder = -10; occ.receiveShadow = false; grp.add(occ);
  },
  addWrist(W, grp, RW, top = -.3) {
    const hs = this.loadArm(); if (hs) return this.addHand(W, grp, RW, top, hs); // the lathe arm below stands in only while the hand loads
    const form = W.wrist === 'form', tone = SKIN[W.wrist].c, bot = -2.44, b0 = (top - bot) / 2, a0 = RW - .07, x0 = -7, x1 = 6.2, PI = Math.PI;
    const sm = (e0, e1, t) => { const q = clamp((t - e0) / (e1 - e0), 0, 1); return q * q * (3 - 2 * q); }, bell = (t, c, w) => Math.exp(-(((t - c) / w) ** 2));
    const geo = new ParametricGeometry((u, v, t) => {
      const s = lerp(x0, x1, v), th = -u * PI * 2 - PI / 2, el = sm(-.7, -5, s) /* the texture seam runs along the underside */, hand = sm(.75, 3.2, s);
      const a = a0 * (1 + .2 * el + .3 * hand) * (1 - .035 * bell(s, .95, .45)), b = b0 * (1 + .27 * el - .36 * hand), n = 2.2 - .12 * el + .7 * hand;
      const c = Math.cos(th), sn = Math.sin(th);
      let z = a * Math.sign(c) * Math.abs(c) ** (2 / n), y = top - b + b * Math.sign(sn) * Math.abs(sn) ** (2 / n);
      const ulna = .11 * bell(s, -1.05, .42) * bell(Math.atan2(sn, -c), .95, .5); z += ulna * c; y += ulna * sn; // ulna head: the knuckle of bone on the little-finger side, just behind the watch
      if (sn < 0) y -= .03 * bell(s, .1, 1.3) * (bell(z, .24, .1) + bell(z, -.2, .09)) * -sn; // flexor tendons under the wrist
      if (sn > 0) y += .02 * hand * (bell(z, .0, .16) + bell(z, .45, .13) + bell(z, -.45, .13)) * sn; // extensor tendons fanning into the back of the hand
      t.set(s, y, z);
    }, 110, 200);
    TEX._c.armFade ||= new THREE.CanvasTexture(TEX.canvas(4, 256, (x, w, h) => { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#000'); g.addColorStop(.2, '#fff'); g.addColorStop(.77, '#fff'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, w, h); }));
    // skin: dielectric at ior 1.4 (a dimmer specular than paint), a broad lobe plus a faint tight oily one (clearcoat), only a
    // whisper of sheen for the vellus hair (the old peach sheen tinted every edge orange), and light scattered under the
    // surface (skinScatter). The display form stays a matte flocked mannequin.
    const mat = new THREE.MeshPhysicalMaterial({ color: tone, roughness: form ? .82 : .52, ior: 1.4, specularIntensity: form ? 1 : .7, sheen: form ? .15 : .22, sheenRoughness: .6, sheenColor: new THREE.Color(tone).lerp(new THREE.Color('#ffffff'), form ? .35 : .25), alphaMap: TEX._c.armFade, transparent: true, envMapIntensity: .5, // solid from mid-forearm to the knuckles, fading only well clear of the watch
      ...(form ? {} : { map: TEX.mottle(), bumpMap: TEX.repeat(TEX.skin(), 6, 9), bumpScale: .3, clearcoat: .1, clearcoatRoughness: .32 }) }); // ~30 mm tiles, square on the arm
    if (!form) { skinScatter(mat);
      // tone across the arm (vertex colour, times the base): the inner forearm is paler, the back of the wrist and hand a
      // touch darker and warmer where the skin is thinner over tendons and veins. One flat colour is what read as a mannequin.
      const P = geo.attributes.position, cl = new Float32Array(P.count * 3), mid = (top + bot) / 2;
      for (let i = 0; i < P.count; i++) { const s = P.getX(i), up = clamp((P.getY(i) - mid) / b0, -1, 1), hand = sm(.9, 3, s), inner = sm(0, -.9, up) * (1 - hand * .6), back = sm(.2, 1, up);
        const k = 1 + .09 * inner - .05 * back - .04 * hand; cl[i * 3] = k * (1 + .025 * hand + .015 * back); cl[i * 3 + 1] = k * (1 - .02 * hand); cl[i * 3 + 2] = k * (1 - .03 * hand - .01 * back); }
      geo.setAttribute('color', new THREE.BufferAttribute(cl, 3)); mat.vertexColors = true; }
    const arm = new THREE.Mesh(geo, mat); arm.name = 'Wrist'; arm.userData.noFit = true; arm.castShadow = false; arm.receiveShadow = true; arm.renderOrder = 1; grp.add(arm);
    // depth-only twin drawn first: where the arm fades you see the backdrop, never the far side of the strap through a ghost hand
    const occ = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false })); occ.name = 'Wrist depth'; occ.userData.noFit = true; occ.renderOrder = -10; occ.castShadow = occ.receiveShadow = false; grp.add(occ);
  },
  buildStrap(W, grp, mk, M, G) {
    const z0 = G.halfZ + .18, integ = W.shape === 'octagon';
    // wrist loop at true scale: about 64 mm across and 50 mm deep for a 42 mm case (1 unit = 20 mm)
    const RW = Math.max(1.58, z0 + .4), half = [[0, -.14, z0], [0, -.3, z0 + .33], [0, -.8, RW], [0, -1.5, RW + .02], [0, -2.1, RW * .8], [0, -2.42, RW * .42]];
    const base = [...half, [0, -2.52, 0], ...half.slice().reverse().map(([x, y, z]) => [x, y, -z])].map(p => new THREE.Vector3(...p));
    if (SKIN[W.wrist]) this.addWrist(W, grp, RW, W.strap === 'nato' ? -.62 : -.3); // a NATO passes under the case, so the wrist sits lower
    const X = new THREE.Vector3(1, 0, 0);
    const t = W.strap, Q = (curve, u) => ({ p: curve.getPointAt(u), T: curve.getTangentAt(u), q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), curve.getTangentAt(u)) });
    // flat strap with rounded edges; width tapers from lug width toward the buckle
    const pad = u => lerp(1.45, 1, 1 - Math.abs(u - .5) * 2); // padded: thicker at the lugs, slimmer at the buckle
    const band = (curve, w0, thick, mat, closed = false) => mk(sweepGeo(curve, u => thick / 2 * pad(u), 1, closed ? 360 : 320, 72, X, { phase: Math.PI, sq: 5, ratioAt: u => lerp(w0, w0 * .82, 1 - Math.abs(u - .5) * 2) / (thick * pad(u)) }), mat);
    const widthAt = (w0, u) => lerp(w0, w0 * .82, 1 - Math.abs(u - .5) * 2);
    const loop = (curve, u, hw, hh, r, mat, lift = 0) => { // rounded-rect hoop around the strap (buckle frame, keepers)
      const { p, T } = Q(curve, u), N = new THREE.Vector3().crossVectors(X, T).normalize(), pts = [];
      for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2, se = v => Math.sign(v) * Math.abs(v) ** (2 / 6); pts.push(p.clone().addScaledVector(X, se(Math.cos(a)) * hw).addScaledVector(N, se(Math.sin(a)) * hh + lift)); }
      return mk(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, r, 10, true), mat);
    };
    const tuck = [[0, -.15, G.halfZ + .05], ...base.slice(1, -1).map(v => v.toArray()), [0, -.15, -(G.halfZ + .05)]].map(p => new THREE.Vector3(...p));
    if (t === 'leather' || t === 'rubber' || t === 'mesh') {
      const curve = new THREE.CatmullRomCurve3(tuck), w0 = G.strapW || (integ ? 1.15 : 1.02), sh = !!G.shock, th = t === 'mesh' ? .06 : t === 'rubber' ? (sh ? .19 : .16) : .145;
      band(curve, w0, th, t === 'mesh' ? meshMat(M.metal) : M.band || strapMat(t, W.strapColor, W.strapColor2));
      if (t === 'mesh') { const { p, q } = Q(curve, .5); const cl = mk(new RoundedBoxGeometry(w0 * .86, .09, .55, 3, .03), M.polished); cl.position.copy(p); cl.quaternion.copy(q); return; }
      const wb = widthAt(w0, .5) / 2, keeperMat = new THREE.MeshPhysicalMaterial({ color: W.strapColor, roughness: t === 'rubber' ? .8 : .55, sheen: .2 });
      loop(curve, .5, wb + .05, th / 2 + .05, sh ? .034 : .024, M.polished, .015);         // buckle frame
      const { p, T } = Q(curve, .5), N = new THREE.Vector3().crossVectors(X, T).normalize();
      const prong = mk(new THREE.CylinderGeometry(.014, .014, .17, 10), M.polished);         // prong lying on the strap
      prong.position.copy(p).addScaledVector(N, -(th / 2 + .02)).addScaledVector(T, .08); /* N points at the wrist, the prong lies on the outer face */ prong.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), T);
      if (sh) { // moulded resin strap: one wide ribbed keeper, grip ridges stepping down from each lug
        loop(curve, .455, widthAt(w0, .455) / 2 + .03, th / 2 + .03, .034, M.band);
        [0, 1].forEach(s => { for (let i = 0; i < 6; i++) { const u = s ? 1 - (.085 + i * .02) : .085 + i * .02, h = Q(curve, u), n = new THREE.Vector3().crossVectors(h.T, X).normalize(); /* T x X points away from the wrist */
          const r = mk(new RoundedBoxGeometry(widthAt(w0, u) * .9, .04, .052, 2, .015), M.band); r.position.copy(h.p).addScaledVector(n, th / 2 * pad(u) + .006); r.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, n, h.T)); } });
      } else [.465, .44].forEach(u => loop(curve, u, widthAt(w0, u) / 2 + .016, th / 2 + .016, .015, keeperMat)); // keepers
      { const holeM = new THREE.MeshStandardMaterial({ color: '#050506', roughness: .95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), rimM = new THREE.MeshStandardMaterial({ color: shade(W.strapColor, -.35), roughness: .7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), Z = new THREE.Vector3(0, 0, 1);
        for (let i = 0; i < (sh ? 10 : 6); i++) { const u = .56 + i * (sh ? .025 : .034), h = Q(curve, u), n0 = new THREE.Vector3().crossVectors(X, h.T).normalize(); // round punched holes, 2.4 mm, with a pressed rim, showing on both faces of the strap
          [1, -1].forEach(sd => { const n = n0.clone().multiplyScalar(sd), at = h.p.clone().addScaledVector(n, th / 2 * pad(u) + .0012), q = new THREE.Quaternion().setFromUnitVectors(Z, n);
            [[.043, rimM, 0], [.03, holeM, .0006]].forEach(([r, m, l]) => { const c = mk(new THREE.CircleGeometry(r, 24), m); c.position.copy(at).addScaledVector(n, l); c.quaternion.copy(q); c.castShadow = false; }); }); } }
      return;
    }
    if (t === 'nato') {
      const pts = [[0, -.56, 0], [0, -.52, .9], [0, -.08, G.halfZ + .05], ...base.slice(1, -1).map(v => v.toArray()), [0, -.08, -(G.halfZ + .05)], [0, -.52, -.9]].map(p => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(pts, true), w0 = .98, th = .05;
      mk(sweepGeo(curve, () => th / 2, w0 / th, 260, 40, X, { phase: Math.PI, sq: 9 }), strapMat('nato', W.strapColor, W.strapColor2));
      [.36, .46].forEach(u => loop(curve, u, w0 / 2 + .02, th / 2 + .02, .016, M.polished));
      loop(curve, .41, w0 / 2 + .04, th / 2 + .04, .022, M.polished, .01);
      return;
    }
    // link bracelets
    const L = {
      woodlinks: { pitch: .34, th: .17, lw: 1.02, p: [[0, .5, 'A'], [-.38, .24, 'B'], [.38, .24, 'B']] },
      oyster: { pitch: .32, th: .15, lw: 1.02, p: [[0, .26, 'S'], [-.316, .36, 'S'], [.316, .36, 'S']] }, // tool-watch bracelet, brushed: a narrow centre link between two wide outer links (three equal squares read as tiles)
      jubilee: { pitch: .2, th: .13, lw: 1.02, p: [[-.375, .25, 'S'], [.375, .25, 'S'], [-.125, .22, 'P'], [.125, .22, 'P']] },
      integrated: { pitch: .26, th: .15, lw: integ ? 1.2 : 1.04, p: [[0, .16, 'P'], [-.3, .42, 'S'], [.3, .42, 'S']] },
    }[t] || null;
    if (!L) return;
    // outer links brushed along the bracelet: stretched (anisotropic) highlights at a satin roughness, with the polished
    // edge chamfers every machined bracelet has (bevelPolish). At .48 roughness with no chamfers the links read as grey plastic tiles.
    const brushedLink = () => { const m = M.metal.clone(); m.roughness = Math.max(.26, Math.min(.34, m.roughness)); m.bumpMap = TEX.brushed(true); m.bumpScale = .08; m.anisotropy = .75; m.anisotropyRotation = Math.PI / 2; m.envMapIntensity = 1.25; return bevelPolish(m); };
    const mats = t === 'woodlinks' ? { A: watchMat('wood', W.strapWood), B: watchMat('wood', W.strapAccent) } : { P: M.polished, S: brushedLink() };
    const curve = new THREE.CatmullRomCurve3(base), len = curve.getLength(), n = Math.floor(len / L.pitch);
    // link frame: width axis stays on x so neighbouring links never roll against each other (shortest-arc rotation drifts and bands the reflections)
    const SIDE = new THREE.Vector3(1, 0, 0), frame = T => { const fz = T.clone().normalize(), fy = new THREE.Vector3().crossVectors(fz, SIDE).normalize(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(fy, fz), fy, fz)); };
    // machined links: flat tops, tight chamfer, rows nearly touching (wood links keep a softer edge)
    // crowned tops: tilt top-face normals outward so each link sweeps a gradient of the softbox instead of flipping light/dark row by row
    const crown = (geo, kx = .2, kz = .1) => { geo.computeBoundingBox(); const bb = geo.boundingBox, hx = (bb.max.x - bb.min.x) / 2, hz = (bb.max.z - bb.min.z) / 2, P = geo.attributes.position, N = geo.attributes.normal, v = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(N, i); if (Math.abs(v.y) < .6) continue; const sy = Math.sign(v.y); v.x += P.getX(i) / hx * kx; v.z += P.getZ(i) / hz * kz; v.y = sy; v.normalize(); N.setXYZ(i, v.x, v.y, v.z); } N.needsUpdate = true; return geo; };
    const wood = t === 'woodlinks', geos = L.p.map(([, w]) => (g => wood ? g : crown(g))(new RoundedBoxGeometry(L.lw * w, L.th, L.pitch * (wood ? .95 : .99), wood ? 5 : 3, wood ? Math.min(.05, L.th * .35) : Math.min(.022, L.th * .18)))); // wood links keep the soft pillowed edge of the first Teranga render
    // wood: every link is cut from a different spot of the board, at true grain scale
    const vary = (g, k) => { const c = g.clone(), uv = c.attributes.uv, ox = (k * .37) % 1, oy = (k * .61) % 1; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * .3 + ox, uv.getY(i) * .22 + oy); return c; };
    const pool = wood ? geos.map((g, j) => Array.from({ length: 6 }, (_, k) => vary(g, j * 6 + k + 1))) : null;
    [0, 1].forEach(u => { const p = curve.getPointAt(u), T = curve.getTangentAt(u), q = frame(T); const e = mk((g => wood ? vary(g, 40 + u) : g)(crown(new RoundedBoxGeometry(L.lw * (integ ? 1 : .98), L.th * 1.15, .34, 4, .05), .12, .16)), t === 'woodlinks' ? mats.A : M.polished); e.position.copy(p).addScaledVector(T, u ? .12 : -.12).add(new THREE.Vector3(0, -.02, 0)); e.quaternion.copy(q); }); // solid end links
    for (let i = 0; i < n; i++) {
      const u = (i + .5) / n, p = curve.getPointAt(u), q = frame(curve.getTangentAt(u));
      const taper = lerp(1, t === 'integrated' ? .84 : .88, 1 - Math.abs(u - .5) * 2);
      if (Math.abs(u - .5) < .55 / n) { const c = mk(crown(new RoundedBoxGeometry(L.lw * taper, L.th * .8, L.pitch * 1.8, 3, .03), .25, .5), M.polished); c.position.copy(p); c.quaternion.copy(q); continue; }
      const link = new THREE.Group(); link.position.copy(p); link.quaternion.copy(q); link.scale.set(taper, 1, 1); grp.add(link);
      L.p.forEach(([x, , m], j) => { if (wood && j) return; const pc = mk(wood ? pool[j][(i * 5 + j) % 6] : geos[j], mats[m], link); pc.position.x = x * L.lw; if (t === 'jubilee' && m === 'P' && i % 2) { if (x < 0) pc.position.x = 0; else pc.visible = false; } }); // jubilee: staggered centre links
    }
    if (!wood) return;
    // H-link, as a wooden bracelet is built: each pair of side pieces sits half a link off the centres and bridges two of
    // them, pinned through both. (Side pieces level with the centres read as a stack of blocks.) Steel pin ends show on
    // the outer faces. Side pieces stop short of the end links and the clasp, shortened where they meet them.
    // pins: 0.8 mm brushed steel, set flush (polished ends mirrored the dark studio and read as black dots)
    const hc = .9 * L.pitch / len, lo = .05 / len, hi = 1 - lo, pinG = new THREE.CylinderGeometry(.02, .02, .006, 20).rotateZ(Math.PI / 2), pinM = Object.assign(M.steel.clone(), { roughness: .42, envMapIntensity: 1.4 }), sx = L.p[1][0], sw = L.p[1][1];
    for (let i = 0; i <= n; i++) {
      let a = (i - .5) / n, b = (i + .5) / n; a = Math.max(a, lo); b = Math.min(b, hi);
      if (a < .5 + hc && b > .5 - hc) { if ((a + b) / 2 < .5) b = .5 - hc; else a = .5 + hc; } // the clasp
      const sl = (b - a) * len * .95; if (sl < L.pitch * .3) continue;
      const u = (a + b) / 2, link = new THREE.Group(); link.position.copy(curve.getPointAt(u)); link.quaternion.copy(frame(curve.getTangentAt(u))); link.scale.set(lerp(1, .88, 1 - Math.abs(u - .5) * 2), 1, 1); grp.add(link);
      const full = Math.abs(sl - L.pitch * .95) < .01, geo = full ? pool[1][(i * 3) % 6] : vary(new RoundedBoxGeometry(L.lw * sw, L.th, sl, 5, Math.min(.05, L.th * .35, sl * .3)), 70 + i);
      [-1, 1].forEach(sd => { const pc = mk(geo, mats.B, link); pc.position.x = sd * Math.abs(sx) * L.lw;
        (full ? [-1, 1] : [0]).forEach(e => { const pin = mk(pinG, pinM, link); pin.position.set(sd * (Math.abs(sx) * L.lw + sw * L.lw / 2 + .0015), 0, e * L.pitch * .25); pin.castShadow = false; }); });
    }
  },
  tickHands() {
    if (this.lcd) this.lcd();
    if (!this.hands) return;
    const t = this.clock || new Date(), s = t.getSeconds() + t.getMilliseconds() / 1000, m = t.getMinutes() + s / 60, h = (t.getHours() % 12) + m / 60; // clock: video time while a turntable records
    const quartz = /quartz/i.test(S.current?.watch?.movement || '') && !/meca/i.test(S.current?.watch?.movement || '');
    const ss = quartz ? Math.floor(s) : s; // quartz ticks, mechanical sweeps
    this.hands.s.rotation.y = -ss / 60 * Math.PI * 2; this.hands.m.rotation.y = -m / 60 * Math.PI * 2; this.hands.h.rotation.y = -h / 12 * Math.PI * 2;
    if (this.balance) this.balance.rotation.y = Math.sin(performance.now() / 1000 * Math.PI * 2 * 4) * 1.9; // 4 Hz / 28,800 vph
    const now = performance.now() / 1000; (this.wheels || []).forEach(w => { w.m.rotation.y = w.esc ? -Math.floor(now * 8) * Math.PI / 15 : now * w.spin; }); // escape wheel steps half a tooth per beat
  },
  /* ---------- output ---------- */
  // `shot`: optional { p, t } camera position + target (world) for a close-up; otherwise a named view
  snap(view, size = 1200, shot = null) {
    const r = this.renderer, cam = this.camera, prev = { v: this.lastView, p: cam.position.clone(), t: this.controls.target.clone(), a: cam.aspect, w: r.domElement.width / r.getPixelRatio(), h: r.domElement.height / r.getPixelRatio(), pr: r.getPixelRatio() };
    const SS = size > 1600 ? 1.5 : 2; r.setPixelRatio(1); r.setSize(Math.round(size * SS), Math.round(size * SS), false); cam.aspect = 1; cam.updateProjectionMatrix();
    this.sizeComposer(); if (shot) { cam.position.copy(shot.p); this.controls.target.copy(shot.t); this.controls.update(); } else if (view) this.view(view);
    this.draw();
    const out = TEX.canvas(size, size, (x) => { x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(r.domElement, 0, 0, size, size); }); // supersampled
    const url = out.toDataURL('image/jpeg', .93);
    r.setPixelRatio(prev.pr); r.setSize(prev.w, prev.h, false); this.sizeComposer(); cam.aspect = prev.a; cam.updateProjectionMatrix();
    if (view || shot) { this.view(prev.v); cam.position.copy(prev.p); this.controls.target.copy(prev.t); this.controls.update(); }
    return url;
  },
  // The close-up a supplier needs: the neckline / collar on tops, the dial on a watch, the waistband on bottoms.
  detailShot() {
    const d = S.current; if (!d || !this.center) return null; const V = THREE.Vector3;
    if (isTop(d.category) && this.neck) { const L = this.neck, t = this.root.localToWorld(L.front.clone().lerp(L.back, .5).setY(L.front.y - .08)), dir = new V(.55, .32, .78).normalize(); return { p: t.clone().addScaledVector(dir, 2.1), t, label: 'Detail · neckline' }; }
    if (d.category === 'watch') { const t = this.center.clone(), dir = new V(.25, .55, .8).normalize(); return { p: t.clone().addScaledVector(dir, (this.fit || 2) * 1.25), t, label: 'Detail · dial' }; }
    if (isBottom(d.category)) { const box = new THREE.Box3(); this.root.traverse(o => { if (o.isMesh && !o.userData.noFit) box.expandByObject(o); }); const t = new V(this.center.x, box.max.y - (box.max.y - box.min.y) * .08, this.center.z), dir = new V(.5, .3, .81).normalize(); return { p: t.clone().addScaledVector(dir, (this.fit || 2) * 1.1), t, label: 'Detail · waistband' }; }
    return null;
  },
  // Tech pack renders. Traced photo renders by default; quick = the live renderer's snapshots (also the fallback when the
  // tracer can't run here). Sending to a supplier (silent) skips the trace when the saved set already matches this spec.
  async captureRenders(silent, quick) {
    const d = S.current; if (!d) return;
    if (!this.ok) this.init(); if (!this.root.children.length) this.build();
    const sig = this.renderSig(d);
    if (!quick && silent && d.rendersQ === 'photo' && d.rendersSig === sig && d.renders?.front) return;
    if (!quick) {
      try { const ph = await this.photoRenders(d, silent);
        if (ph) { d.renders = ph; d.rendersQ = 'photo'; d.rendersSig = sig; const bg0 = this.scene.background.clone(); d.thumb = this.snap('three', 760); this.scene.background.copy(bg0); touch(); if (!silent) toast('Photo renders saved to the tech pack'); return; }
        if (!silent) return toast('Photo renders cancelled. The tech pack keeps its last renders'); }
      catch (e) { console.warn('[photo] falling back to quick renders', e); toast('Photo renders need WebGL2 and a connection: saved standard renders instead', true); }
    }
    const bg = this.scene.background.clone(); this.scene.background.set('#efebe3');
    this.tickHands();
    const isW = d.category === 'watch';
    d.renders = { front: this.snap('front', 1400), back: this.snap(isW ? 'three' : 'back', 1400), three: this.snap('three', 1400) };
    this.scene.background.copy(bg); d.thumb = this.snap('three', 760); d.rendersQ = 'quick'; d.rendersSig = sig;
    touch(); if (!silent) toast('Renders saved to tech pack');
  },
  exportPNG() { const d = S.current; download(`${d.styleNo}_${this.lastView}.png`, this.snapPNG()); },
  snapPNG() { this.draw(); return this.renderer.domElement.toDataURL('image/png'); },
  /* ---------- photo renders: path traced (three-gpu-pathtracer, MIT) ----------
     A second WebGL renderer traces a copy of the piece, so the live view keeps running. The studio's look lives in shader
     patches (zones, rib bands, painted stitch rows, washes, fades, knit relief) that a path tracer can't run, so every
     patched surface is first drawn twice from the photo camera: once writing its final base colour, once its final
     surface normal (relief, grooves and the model's baked folds included). Both images go back onto the surfaces as
     screen-projected textures (uv = where the point lands in the frame, tangent = the frame's x axis on the surface), so the
     traced photo carries every per-pixel detail of the live view, lit by real soft light, bounce and contact shadow.
     Instanced parts are baked into plain meshes. No floor: a seamless backdrop, the ghost-mannequin product shot.
     If WebGL2 or the CDN isn't there, the quick renders are used instead. */
  ptLib() { return this._ptLib ||= import('https://cdn.jsdelivr.net/npm/three-gpu-pathtracer@0.0.23/src/index.js').catch(e => { this._ptLib = null; throw e; }); },
  ptShown(o) { if (o.isMesh && [].concat(o.material).every(m => m && m.colorWrite === false)) return false; for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }, // depth-only helpers (the wrist's depth pre-pass) are not real surfaces
  // one raster pass of the patched surfaces from the photo camera: 'albedo' (sRGB base colour) or 'normal' (tangent space
  // in the screen-aligned frame the traced copy uses). Empty texels are filled from their neighbours so the silhouette
  // never samples the clear colour.
  ptPass(kind, cam, S, patched) {
    const r = this.renderer, sc = this.scene, hidden = [], mats = new Set();
    this.root.traverse(o => { if (o.visible && (o.isMesh || o.isLine || o.isPoints || o.isSprite) && !patched.has(o)) { o.visible = false; hidden.push(o); } });
    const gv = this.ground.visible, bg = sc.background; this.ground.visible = false; sc.background = null;
    patched.forEach(o => [].concat(o.material).forEach(m => m && mats.add(m)));
    const srgb = c => `{ vec3 c = clamp( ${c}, 0., 1. ); gl_FragColor = vec4( mix( c * 12.92, 1.055 * pow( c, vec3( 1. / 2.4 ) ) - .055, step( .0031308, c ) ), 1. ); }`;
    const tail = kind === 'albedo' ? srgb('diffuseColor.rgb')
      : kind === 'sheen' ? '#ifdef USE_SHEEN\n' + srgb('material.sheenColor') + '\n#else\ngl_FragColor = vec4( 0., 0., 0., 1. );\n#endif'
      : '{ vec3 Ng = normalize( nonPerturbedNormal ); vec3 Tv = vec3( 1., 0., 0. ) - Ng * Ng.x; Tv = dot( Tv, Tv ) > 1e-8 ? normalize( Tv ) : vec3( 0., 1., 0. ); vec3 Bv = cross( Ng, Tv ); vec3 n = normalize( normal ); gl_FragColor = vec4( vec3( dot( n, Tv ), dot( n, Bv ), dot( n, Ng ) ) * .5 + .5, 1. ); }';
    const saved = [...mats].map(m => [m, m.onBeforeCompile, m.customProgramCacheKey, m.blending, m.transparent]);
    saved.forEach(([m, obc, key]) => { const k0 = key ? key.call(m) : '';
      m.onBeforeCompile = (sh, rr) => { obc && obc.call(m, sh, rr); sh.fragmentShader = sh.fragmentShader.replace(/}\s*$/, tail + '\n}'); };
      m.customProgramCacheKey = () => k0 + '|pt' + kind; m.blending = THREE.NoBlending; m.transparent = false; m.needsUpdate = true; });
    const rt = new THREE.WebGLRenderTarget(S, S), pc = r.getClearColor(new THREE.Color()), pa = r.getClearAlpha();
    try { r.setRenderTarget(rt); r.setClearColor(0, 0); r.clear(); r.render(sc, cam); }
    finally {
      r.setRenderTarget(null); r.setClearColor(pc, pa);
      saved.forEach(([m, obc, key, bl, tr]) => { m.onBeforeCompile = obc; m.customProgramCacheKey = key; m.blending = bl; m.transparent = tr; m.needsUpdate = true; });
      hidden.forEach(o => o.visible = true); this.ground.visible = gv; sc.background = bg;
    }
    const px = new Uint8Array(S * S * 4); r.readRenderTargetPixels(rt, 0, 0, S, S, px); rt.dispose();
    for (let it = 0; it < 4; it++) { const src = px.slice(); // grow every island 4 px into the empty texels round it
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4; if (src[i + 3]) continue; let R = 0, G = 0, B = 0, n = 0;
        if (x > 0 && src[i - 1]) { R += src[i - 4]; G += src[i - 3]; B += src[i - 2]; n++; } if (x < S - 1 && src[i + 7]) { R += src[i + 4]; G += src[i + 5]; B += src[i + 6]; n++; }
        const u = i - S * 4, w = i + S * 4; if (y > 0 && src[u + 3]) { R += src[u]; G += src[u + 1]; B += src[u + 2]; n++; } if (y < S - 1 && src[w + 3]) { R += src[w]; G += src[w + 1]; B += src[w + 2]; n++; }
        if (n) { px[i] = R / n; px[i + 1] = G / n; px[i + 2] = B / n; px[i + 3] = 255; } } }
    const tex = new THREE.DataTexture(px, S, S, THREE.RGBAFormat); tex.colorSpace = kind === 'normal' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true; return tex;
  },
  // the traced copy: world-space geometry, plain PBR materials, patched surfaces re-textured from the two passes
  ptScene(cam, patched, alb, nrm, shn) {
    const sc = new THREE.Scene(), conv = new Map(), M = new THREE.Matrix4(), v = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Color();
    const R = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize(), white = new THREE.Color(1, 1, 1);
    const plain = m => { if (!m) return null; if (conv.has(m)) return conv.get(m); let o = null;
      if (m.isMeshStandardMaterial) o = m;
      else if (m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || m.isMeshMatcapMaterial)
        o = new THREE.MeshStandardMaterial({ color: m.color, map: m.map, alphaMap: m.alphaMap, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, roughness: .85, metalness: 0, vertexColors: m.vertexColors });
      conv.set(m, o); return o; };
    const retex = new Map(), rmat = m => { if (!m) return null; if (retex.has(m)) return retex.get(m); const base = plain(m); if (!base) { retex.set(m, null); return null; }
      const o = base.clone(); Object.assign(o, { map: alb, normalMap: nrm, normalMapType: THREE.TangentSpaceNormalMap, bumpMap: null, displacementMap: null, vertexColors: false }); o.color = white.clone(); o.normalScale = new THREE.Vector2(1, 1);
      if (shn && o.sheen > 0) { o.sheenColorMap = shn; o.sheenColor = white.clone(); } // the studio tints sheen per pixel (zones, fades): carried as a map
      retex.set(m, o); return o; };
    const blank = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0 });
    this.root.updateMatrixWorld(true);
    this.root.traverse(o => {
      if (!o.isMesh || o.isSprite || !this.ptShown(o) || o.userData.noPT) return;
      const re = patched.has(o), pick = re ? rmat : plain, mat = Array.isArray(o.material) ? o.material.map(m => pick(m) || blank) : pick(o.material);
      if (!mat || (Array.isArray(mat) && mat.every(x => x === blank))) return;
      let g;
      if (o.isInstancedMesh) { // stitch rows, teeth, rivets: one plain mesh, instance colours kept as vertex colours
        if (!o.count) return; const parts = [];
        for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); M.premultiply(o.matrixWorld); const gi = new THREE.BufferGeometry().copy(o.geometry).applyMatrix4(M);
          if (o.instanceColor) { o.getColorAt(i, c); const k = gi.attributes.position.count, a = new Float32Array(k * 3); for (let j = 0; j < k; j++) { a[j * 3] = c.r; a[j * 3 + 1] = c.g; a[j * 3 + 2] = c.b; } gi.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
          ['uv1', 'uv2', 'tangent'].forEach(a => gi.deleteAttribute(a)); parts.push(gi); }
        g = mergeGeometries(parts, false); parts.forEach(p => p.dispose()); if (!g) return;
        if (o.instanceColor && !Array.isArray(mat)) { const vm = mat.clone(); vm.vertexColors = true; sc.add(new THREE.Mesh(g, vm)); return; }
      } else {
        g = new THREE.BufferGeometry().copy(o.geometry); // copy, not clone(): DecalGeometry's clone re-runs its projection
        if (o.isSkinnedMesh) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); o.applyBoneTransform(i, v); P.setXYZ(i, v.x, v.y, v.z); } g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); }
        g.applyMatrix4(o.matrixWorld); ['uv1', 'uv2'].forEach(a => g.deleteAttribute(a));
        // prints and labels lie exactly on the cloth (the live view separates them with polygon offset): lift them 0.4 mm
        if ([].concat(o.material).some(m => m?.polygonOffset) && g.attributes.normal) { const P = g.attributes.position, N = g.attributes.normal, e = d0 => d0 * (S.current?.category === 'watch' ? .02 : .0016); for (let i = 0; i < P.count; i++) P.setXYZ(i, P.getX(i) + N.getX(i) * e(1), P.getY(i) + N.getY(i) * e(1), P.getZ(i) + N.getZ(i) * e(1)); }
        if (re) { // uv = where each point lands in the frame; tangent = the frame's x axis laid on the surface
          if (!g.attributes.normal) g.computeVertexNormals();
          const P = g.attributes.position, N = g.attributes.normal, k = P.count, uv = new Float32Array(k * 2), tg = new Float32Array(k * 4);
          for (let i = 0; i < k; i++) { v.fromBufferAttribute(P, i).project(cam); uv[i * 2] = v.x * .5 + .5; uv[i * 2 + 1] = v.y * .5 + .5;
            n.fromBufferAttribute(N, i).normalize(); const d = R.dot(n); let tx = R.x - n.x * d, ty = R.y - n.y * d, tz = R.z - n.z * d, l = Math.hypot(tx, ty, tz);
            if (l < 1e-4) { tx = 0; ty = 1; tz = 0; l = 1; } tg[i * 4] = tx / l; tg[i * 4 + 1] = ty / l; tg[i * 4 + 2] = tz / l; tg[i * 4 + 3] = 1; }
          g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('tangent', new THREE.BufferAttribute(tg, 4));
        } else g.deleteAttribute('tangent');
      }
      sc.add(new THREE.Mesh(g, mat));
    });
    return sc;
  },
  // A traced photo of one view (or a { p, t } close-up). size = square pixels. onProg(0..1) reports; ctl.stop cancels.
  async photo({ view = 'three', shot = null, size = 1400, samples = 160, bg = '#efebe3', onProg = null, ctl = {} } = {}) {
    const PT = await this.ptLib(), d = S.current; if (!d) return null;
    if (!this.ok) this.init(); if (!this.root.children.length) this.build();
    // a model, watch head or arm still loading rebuilds the piece when it lands: wait for it, so the passes and the traced copy match
    await Promise.allSettled([...Models.pending.values(), ...Object.values(this.headWait || {}), this.armWait].filter(Boolean)); await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
    this.tickHands();
    const cam0 = this.camera, prev = { p: cam0.position.clone(), t: this.controls.target.clone(), a: cam0.aspect, v: this.lastView };
    cam0.aspect = 1; cam0.updateProjectionMatrix(); if (shot) { cam0.position.copy(shot.p); this.controls.target.copy(shot.t); this.controls.update(); } else if (view) this.view(view);
    const cam = cam0.clone(), tgt = this.controls.target.clone(); cam.updateMatrixWorld(true);
    cam0.aspect = prev.a; cam0.updateProjectionMatrix(); cam0.position.copy(prev.p); this.controls.target.copy(prev.t); this.controls.update(); this.lastView = prev.v; $$('#viewPresets button').forEach(b => b.classList.toggle('on', b.dataset.v === prev.v));
    const patched = new Set(); this.root.updateMatrixWorld(true);
    this.root.traverse(o => { if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && this.ptShown(o) && [].concat(o.material).some(m => m?.userData?.patches?.length)) patched.add(o); });
    const alb = patched.size ? this.ptPass('albedo', cam, size, patched) : null, nrm = patched.size ? this.ptPass('normal', cam, size, patched) : null;
    const shn = [...patched].some(o => [].concat(o.material).some(m => m?.sheen > 0)) ? this.ptPass('sheen', cam, size, patched) : null;
    const sc = this.ptScene(cam, patched, alb, nrm, shn), isW = d.category === 'watch';
    // light: a soft studio sky plus three softboxes placed round the camera like the live rig (key high left, fill right, rim behind)
    const env = new PT.GradientEquirectTexture(); env.topColor.set(0xffffff); env.bottomColor.set(0x77716a); env.exponent = 1.6; env.update();
    sc.environment = env; sc.environmentIntensity = isW ? .9 : .75; sc.background = new THREE.Color(bg);
    const az = Math.atan2(cam.position.x - tgt.x, cam.position.z - tgt.z), Rr = this.fit || 2.5;
    const box = (I, w, a, el, dd, col) => { const L = new THREE.RectAreaLight(col, I, w, w), ang = az + a; L.position.set(tgt.x + Math.sin(ang) * Math.cos(el) * dd, tgt.y + Math.sin(el) * dd, tgt.z + Math.cos(ang) * Math.cos(el) * dd); L.lookAt(tgt); sc.add(L); };
    box(7.5, Rr * 1.5, -.75, .6, Rr * 2.2, 0xfff4e6); box(2.4, Rr * 1.7, 1, .15, Rr * 2.4, 0xe9efff); box(5, Rr, 2.6, .55, Rr * 2.2, 0xfff0da);
    const cv = document.createElement('canvas'), r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.setSize(size, size, false); r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = isW ? .95 : 1.12;
    const pt = new PT.WebGLPathTracer(r);
    try {
      Object.assign(pt, { renderDelay: 0, minSamples: 0, fadeDuration: 0, dynamicLowRes: false, rasterizeScene: false, renderToCanvas: true, bounces: 6, transmissiveBounces: 8, filterGlossyFactor: .5 });
      pt.tiles.set(1, 1); pt.textureSize.set(size, size);
      onProg?.(0); await new Promise(res => requestAnimationFrame(() => setTimeout(res, 30))); // paint the overlay before the scene build
      pt.setScene(sc, cam);
      let spin = 0;
      while (pt.samples < samples && !ctl.stop) { pt.renderSample(); if (++spin % 3 === 0) { onProg?.(Math.min(1, pt.samples / samples)); await new Promise(res => requestAnimationFrame(res)); } }
      if (ctl.stop) return null;
      return cv.toDataURL('image/jpeg', .94);
    } finally {
      try { pt.dispose(); } catch (e) { /* 0.0.23 dispose can trip on an unset target */ }
      r.dispose(); r.forceContextLoss(); env.dispose(); alb?.dispose(); nrm?.dispose(); shn?.dispose();
      sc.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
    }
  },
  // progress overlay shared by every traced output
  ptOverlay(title, sub) {
    const ov = document.createElement('div'), ctl = { stop: false }; ov.className = 'recOv';
    ov.innerHTML = `<div class="recBox"><b>${esc(title)}</b><span class="recPct">0%</span><i><em></em></i><p>${esc(sub)}</p><button class="btn sm">Cancel</button></div>`;
    document.body.appendChild(ov); ov.querySelector('button').onclick = () => { ctl.stop = true; };
    const pct = ov.querySelector('.recPct'), bar = ov.querySelector('em'), p = ov.querySelector('p');
    return { ctl, set: (f, msg) => { const k = Math.round(f * 100); pct.textContent = k + '%'; bar.style.width = k + '%'; if (msg) p.textContent = msg; }, close: () => ov.remove() };
  },
  // Tech pack set, traced: front, back (3/4 on a watch), 3/4 and the close-up a supplier works from. A spec fingerprint is
  // kept with them, so sending to a supplier re-traces only when the design changed since.
  async photoRenders(d, silent) {
    const isW = d.category === 'watch', det = this.detailShot();
    const jobs = [['front', 'front'], ['back', isW ? 'three' : 'back'], ['three', 'three']]; if (det) jobs.push(['detail', null, det]);
    const ov = this.ptOverlay('Photo renders for the tech pack', 'Warming up the renderer (the first run in a session can take a minute)'), out = {};
    try {
      for (let i = 0; i < jobs.length; i++) { const [k, v, shot] = jobs[i];
        const u = await this.photo({ view: v, shot, size: 1400, samples: k === 'detail' ? 200 : 160, ctl: ov.ctl, onProg: f => ov.set((i + f) / jobs.length, `${d.styleNo} · ${shot ? shot.label : k === 'three' ? '3/4' : k === 'back' && isW ? '3/4' : k[0].toUpperCase() + k.slice(1)} · view ${i + 1} of ${jobs.length}`) });
        if (!u) return null; out[k] = u; }
      return out;
    } finally { ov.close(); }
  },
  renderSig(d) { const o = {}; for (const [k, v] of Object.entries(d)) if (!/^(_|renders$|thumb$|rendersSig$|rendersQ$|updated|status$|history$|notes$|comments$|approvals$|sampleNotes$)/.test(k)) o[k] = v; let h = 0; const s = JSON.stringify(o); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); },
  // the current view, traced at 2048 on the long side, as a PNG
  async exportPhoto() {
    const d = S.current; if (!d) return; const ov = this.ptOverlay('Photo render', 'Warming up the renderer');
    try { const u = await this.photo({ view: null, size: 2048, samples: 256, bg: '#' + this.scene.background.getHexString(), ctl: ov.ctl, onProg: f => ov.set(f, `${d.styleNo} · ${this.lastView === 'three' ? '3/4' : this.lastView} · 2048²`) });
      if (u) { download(`${d.styleNo}_photo_${this.lastView}.jpg`, u); toast('Photo render saved'); } }
    catch (e) { console.error('[photo]', e); toast('Photo render failed: ' + (e.message || e), true); }
    finally { ov.close(); }
  },
  // AR: the piece at true size in the room (model-viewer, Apache-2.0): WebXR on Android, Quick Look on iPhone/iPad
  // (model-viewer converts the GLB to USDZ on the phone). On a desktop it's a 3D viewer with the GLB download.
  async openAR() {
    const d = S.current; if (!d) return; toast('Preparing the AR model…');
    try { await import('https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js'); }
    catch (e) { console.warn('[ar]', e); return toast('Could not load the AR viewer. Check the connection and try again.', true); }
    if (!this.ok) this.init(); if (!this.root.children.length) this.build();
    const k = d.category === 'watch' ? .02 : .254, g = new THREE.Group(), c = this.root.clone(); g.add(c); g.scale.setScalar(k); // 1 unit = 20 mm (watch) or 10 in
    let buf; try { buf = await new GLTFExporter().parseAsync(g, { binary: true }); } catch (e) { return toast('AR export failed: ' + (e.message || e), true); }
    const url = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' })), mb = (buf.byteLength / 1048576).toFixed(1);
    modal(`<h2>View in AR · ${esc(d.styleNo)}</h2>
      <model-viewer src="${url}" ar ar-modes="webxr quick-look" ar-scale="fixed" ar-placement="${d.category === 'watch' ? 'floor' : 'wall'}" camera-controls touch-action="pan-y" shadow-intensity="1" exposure="1" tone-mapping="neutral" environment-image="neutral" style="width:100%;height:min(62vh,560px);background:#efebe3;border-radius:6px">
        <button slot="ar-button" class="btn primary" style="position:absolute;right:12px;bottom:12px">Place in your space</button></model-viewer>
      <p class="hint" style="margin-top:10px">True size (${d.category === 'watch' ? 'the case at its real diameter' : 'the garment at its sample measurements'}). On a phone or tablet, tap Place in your space: Android uses AR in Chrome, iPhone and iPad open Quick Look. On a computer the AR button doesn't show; spin it here or download the model (${mb} MB).</p>
      <div class="acts"><button class="btn" id="arGlb">Download GLB</button><button class="btn primary" data-x>Close</button></div>`, (m, close) => {
      m.querySelector('.mbox').style.width = 'min(760px,94vw)';
      m.querySelector('[data-x]').onclick = () => { close(); URL.revokeObjectURL(url); };
      $('#arGlb').onclick = () => download(`${d.styleNo}_true-size.glb`, new Blob([buf], { type: 'model/gltf-binary' })); });
  },
  // Turntable: one full turn, 6 s at 30 fps, 1080 × 1080 H.264 MP4 that loops cleanly (Instagram, WhatsApp, a supplier's phone).
  // Every frame is rendered on its own at 1.5× and scaled down, then encoded with WebCodecs, so the timing is exact however
  // slow the GPU. The camera orbits (zone colours are worked out in world space, so the model can't turn); the lights turn
  // with it, so it reads as a piece on a real turntable under fixed studio lights. Backdrop = the one chosen on the stage.
  async exportTurntable() {
    const d = S.current; if (!d || this.rec) return;
    if (!window.VideoEncoder || !window.VideoFrame) return toast('Turntable video needs a current Chrome, Edge or Safari', true);
    const W = 1080, FPS = 30, N = FPS * 6, SS = 1.5, BR = 10e6, swing = d.category === 'watch'; // a watch is worn: a full turn spends half the clip under the forearm, so it swings 60° round the dial (still a seamless loop)
    let codec = null; for (const c of ['avc1.640028', 'avc1.4d0028', 'avc1.420028']) { try { if ((await VideoEncoder.isConfigSupported({ codec: c, width: W, height: W, bitrate: BR, framerate: FPS })).supported) { codec = c; break; } } catch { } }
    if (!codec) return toast('This browser cannot encode H.264 video', true);
    let MP4; try { MP4 = await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.1/+esm'); } catch (e) { console.warn('[turntable] muxer', e); return toast('Could not load the video writer. Check the connection and try again.', true); }
    if (!this.ok) this.init(); if (!this.root.children.length) this.build();
    const rec = this.rec = { stop: false }, ov = document.createElement('div'); ov.className = 'recOv';
    ov.innerHTML = `<div class="recBox"><b>Recording turntable</b><span class="recPct">0%</span><i><em></em></i><p>${esc(d.styleNo)} · ${swing ? 'swing' : 'full turn'} · 6 s · 1080²</p><button class="btn sm">Cancel</button></div>`;
    document.body.appendChild(ov); ov.querySelector('button').onclick = () => { rec.stop = true; };
    const pct = ov.querySelector('.recPct'), bar = ov.querySelector('em');
    const r = this.renderer, cam = this.camera, ctl = this.controls, prev = { v: this.lastView, p: cam.position.clone(), t: ctl.target.clone(), a: cam.aspect, w: r.domElement.width / r.getPixelRatio(), h: r.domElement.height / r.getPixelRatio(), pr: r.getPixelRatio() };
    ctl.enabled = false; r.setPixelRatio(1); r.setSize(W * SS, W * SS, false); cam.aspect = 1; cam.updateProjectionMatrix(); this.sizeComposer(); this.view('three', true);
    const tg = ctl.target.clone(), off = cam.position.clone().sub(tg), rad = Math.hypot(off.x, off.z), a0 = Math.atan2(off.x, off.z), t0 = Date.now();
    const cv = document.createElement('canvas'); cv.width = cv.height = W; const x2 = cv.getContext('2d'); x2.imageSmoothingEnabled = true; x2.imageSmoothingQuality = 'high';
    const muxer = new MP4.Muxer({ target: new MP4.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: W, frameRate: FPS }, fastStart: 'in-memory' });
    let err = null; const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } });
    try {
      enc.configure({ codec, width: W, height: W, bitrate: BR, framerate: FPS });
      for (let i = 0; i < N && !rec.stop && !err; i++) {
        // swing: ≈ -10° to +50° round the dial; further and the camera looks down the forearm at its cut end
        const a = swing ? a0 - .35 + .52 * Math.sin(Math.PI * 2 * i / N) : a0 + Math.PI * 2 * i / N; cam.position.set(tg.x + Math.sin(a) * rad, tg.y + off.y, tg.z + Math.cos(a) * rad); cam.lookAt(tg);
        this.clock = new Date(t0 + i * 1000 / FPS); this.tickHands(); this.draw();
        x2.drawImage(r.domElement, 0, 0, W, W);
        const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) }); enc.encode(f, { keyFrame: i % FPS === 0 }); f.close();
        while (enc.encodeQueueSize > 6) await new Promise(res => setTimeout(res, 5));
        if (i % 3 === 2) { const p = Math.round((i + 1) / N * 100); pct.textContent = p + '%'; bar.style.width = p + '%'; await new Promise(res => requestAnimationFrame(res)); } // let the bar paint
      }
      if (!rec.stop && !err) { await enc.flush(); muxer.finalize(); download(`${d.styleNo}_turntable.mp4`, new Blob([muxer.target.buffer], { type: 'video/mp4' })); toast('Turntable saved · ' + d.styleNo + '_turntable.mp4'); }
    } catch (e) { err = e; }
    finally {
      if (enc.state !== 'closed') enc.close();
      this.clock = null; ctl.enabled = true; r.setPixelRatio(prev.pr); r.setSize(prev.w, prev.h, false); this.sizeComposer(); cam.aspect = prev.a; cam.updateProjectionMatrix();
      this.view(prev.v, true); cam.position.copy(prev.p); ctl.target.copy(prev.t); ctl.update(); ov.remove(); this.rec = null;
    }
    if (err) { console.error('[turntable]', err); toast('Turntable failed: ' + (err.message || err), true); }
  },
  exportGLB() {
    const d = S.current;
    new GLTFExporter().parse(this.root, buf => download(`${d.styleNo}.glb`, new Blob([buf], { type: 'model/gltf-binary' })), err => toast('GLB export failed: ' + err.message, true), { binary: true });
  },
};

/* =========================================================================
   10. Side panels for the studio
   ========================================================================= */
const Panels = {
  colorField(path, label, val) {
    return `<div class="fld"><label>${label}<b data-out="${path}">${val.toUpperCase()}</b></label>
      <div class="row"><input type="color" data-bind="${path}" value="${val}"><input class="in mono" data-bind="${path}" data-hex value="${val.toUpperCase()}" maxlength="7"></div>
      <div class="swatches">${SWATCHES.map(([n, h]) => `<button title="${n}" data-sw="${path}" data-hexv="${h}" style="background:${h}" class="${h.toLowerCase() === val.toLowerCase() ? 'on' : ''}"></button>`).join('')}</div></div>`;
  },
  range(path, label, val, min, max, step, fmt = v => v) { return `<div class="fld"><label>${label}<b data-out="${path}" data-fmt="${fmt === frac ? 'frac' : ''}">${fmt(val)}</b></label><input type="range" data-bind="${path}" data-num min="${min}" max="${max}" step="${step}" value="${val}"></div>`; },
  select(path, label, val, opts) { return `<div class="fld"><label>${label}</label><select class="in" data-bind="${path}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`; },
  seg(path, label, val, opts) { return `<div class="fld"><label>${label}</label><div class="seg" data-segbind="${path}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(val) ? 'on' : ''}">${l}</button>`).join('')}</div></div>`; },
  // colour that follows a default (rib, sleeve, body) until set; the button hands it back to the default
  zipPullUI(T) { const txt = T.pull === 'tab' || T.pull === 'leather', col = T.pull === 'leather' || T.pull === 'cord';
    return `<div style="margin-top:10px">${this.seg('garment.zipPull', 'Pull', T.pull, Object.entries(ZIP_PULLS).map(([k, v]) => [k, v.split(' (')[0].replace('Cord + metal tip', 'Cord')]))}</div>${txt || col ? `<div class="grid2" style="margin-top:10px">${txt ? `<div class="fld"><label>Engraving</label><input class="in" maxlength="8" data-bind="garment.zipPullText" value="${esc(T.pullText)}"></div>` : '<div></div>'}${col ? `<div class="fld"><label>${T.pull === 'leather' ? 'Leather' : 'Cord'}</label><input type="color" data-bind="garment.zipPullCol" value="${T.pullCol}"></div>` : '<div></div>'}</div>` : ''}<p class="hint" style="margin-top:6px">${{ tab: 'Die-cast tab, engraving debossed on the face (up to 8 characters).', hourglass: 'The DPP sideways hourglass, die-cast, sand stream through the waist. Any zip supplier can cast it from the flat.', leather: 'Folded leather tab on a metal link, debossed, edge-stitched.', cord: 'Braided cord loop into a metal barrel tip.', ring: 'Plain O-ring pull in the zip finish.' }[T.pull]}</p>`; },
  cuffUI(g) { const cl = CUFF_CLOSE[g.cuffClose] ? g.cuffClose : 'button', met = CUFF_METALS[g.cuffMetal] ? g.cuffMetal : 'gold';
    return `<div style="margin-top:10px">${this.seg('garment.cuffClose', 'Cuff closure', cl, Object.entries(CUFF_CLOSE).map(([k, v]) => [k, v.label]))}</div>${cl !== 'button' ? `<div class="grid2" style="margin-top:10px">${this.select('garment.cuffMetal', 'Metal', met, Object.entries(CUFF_METALS).map(([k, v]) => [k, v.label]))}${cl === 'linkText' ? `<div class="fld"><label>Engraving</label><input class="in" maxlength="6" data-bind="garment.cuffText" value="${esc(g.cuffText || 'DPP')}"></div>` : '<div></div>'}</div>` : ''}<p class="hint" style="margin-top:6px">${{ button: 'Resin 4-hole button in the button colour, on the outer side of each cuff.', dpp: 'Die-cast shank button with the DPP sideways hourglass struck on the face. Any button supplier can strike it from the flat.', link: 'Oval cufflink with the DPP mark struck on the face; the cuff gets a buttonhole on both layers.', linkText: 'Oval cufflink engraved with your text (initials, a date, up to 6 characters).' }[cl]}</p>`; },  trimColor(path, label, val, clearLabel) { return `<div class="fld"><label>${label}</label><div class="row"><input type="color" data-bind="${path}" value="${val}"><button class="btn sm" data-clear="${path}" title="Follow the default again">${clearLabel}</button></div></div>`; },
  // Sections: every paintable zone of a top side by side (the same bindings as the detailed controls below), and a
  // pick on the model that opens the colour of whatever part is clicked
  zoneSecs(d) {
    const g = d.garment, T = topSpec(d), hood = T.collar === 'hood';
    const z = [['body', 'garment.color', 'Body', g.color], ['sleeveL', 'garment.sleeveColor', 'L sleeve', sleeveHex(g)], ['sleeveR', 'garment.sleeveColorR', 'R sleeve', sleeveHexR(g)],
      hood ? ['hood', 'garment.hoodColor', 'Hood', T.hoodCol] : ['collar', 'garment.collarColor', T.collar === 'vinsert' ? 'Collar + V' : 'Collar', T.collarCol],
      ...(T.long || g.cuffColor ? [['cuff', 'garment.cuffColor', T.long ? 'Cuffs' : 'Hem band', T.cuffCol || sleeveHex(g)]] : []),
      ...(T.placketLen ? [['placket', 'garment.placketColor', 'Placket', T.placketCol]] : []),
      ...(T.fleece ? [['hem', 'garment.hemColor', 'Waistband', T.hemCol]] : []),
      ...(T.stripes ? [['stripe', 'garment.slvStripeCol', 'Stripes', T.stripeCol]] : []),
      ...(T.hoops ? [['hoop', 'garment.hoopCol', 'Hoops', T.hoopCol]] : [])];
    return `<div class="zsecs">${z.map(([k, p, l, v]) => `<label class="zsec" data-zone="${k}" title="${l}"><input type="color" data-bind="${p}" value="${String(v).toLowerCase()}"><span>${l}</span></label>`).join('')}</div>
      <button class="btn sm block" style="margin-top:8px" id="zonePick">Pick a section on the model</button>`;
  },
  // Tops: trend presets, collar, waistband rib, rugby hoops
  topSecs(d) {
    const T = topSpec(d), hood = T.collar === 'hood', kv = o => Object.entries(o).map(([k, v]) => [k, v.label]);
    return `<div class="sec"><h4><em>K</em>Trend presets<span class="r cap">FW26</span></h4><div class="grid2">${TOP_PRESETS.map(([n, , cat], i) => `<button class="btn sm" style="justify-content:flex-start" data-tpre="${i}" title="Sets collar, sleeves, stripes and trim colours${cat !== d.category ? '. Switches to ' + CATS[cat].label : ''}">${n}</button>`).join('')}</div>
      <p class="hint" style="margin-top:8px">Looks from the Nov 2026 trend read. A preset sets the collar, sleeves, stripes and trim colours and, where the look needs it, the fabric, fit or silhouette. Body colour and prints stay as they are.</p></div>
    <div class="sec"><h4><em>N</em>Collar &amp; ribs</h4>${hood ? `<div class="grid2">${this.trimColor('garment.hoodColor', 'Hood', T.hoodCol, '= Body')}<div></div></div><div style="margin-top:10px">${this.seg('garment.frontZip', 'Front', T.fullZip ? 'full' : 'pull', [['pull', 'Pullover'], ['full', 'Full zip']])}</div>${T.fullZip ? `<div style="margin-top:10px">${this.seg('garment.zipFinish', 'Zip', T.zip, Object.entries(ZIPS).map(([k, v]) => [k, v.label]))}</div>${this.zipPullUI(T)}` : ''}<p class="hint" style="margin-top:8px">Hood panels and lining, in the body fabric. Cuffs are under Sleeves, the waistband is below.</p>` : `
      ${T.shirt ? '<div class="fld"><label>Style</label><p class="hint" style="margin:2px 0 0">Point collar on a full button placket (7 buttons), barrel cuffs.</p></div>' : T.jacket ? `<div class="fld"><label>Jacket</label><div class="seg wrap" data-segbind="garment.jacketStyle">${Object.entries(JACKETS).map(([k, v]) => `<button data-v="${k}" class="${k === T.collar ? 'on' : ''}">${v.seg}</button>`).join('')}</div></div>`
        : `<div class="fld"><label>Style</label><div class="seg wrap" data-segbind="garment.collar">${Object.entries(COLLARS).map(([k, v]) => `<button data-v="${k}" class="${k === T.collar ? 'on' : ''}">${v.seg}</button>`).join('')}</div></div>${T.collar === 'crew' ? `<div style="margin-top:10px">${this.seg('garment.vStitch', 'V-stitch', T.vStitch ? 'on' : 'off', [['on', 'V-stitch'], ['off', 'None']])}<p class="hint" style="margin:4px 0 0">The ribbed triangle under the front neck of a classic crewneck sweat, twin-needle stitched.</p></div>` : ''}`}
      <div class="grid2" style="margin-top:10px">${this.trimColor('garment.collarColor', T.collar === 'vinsert' ? 'Collar + V' : 'Collar', T.collarCol, '= Rib')}${this.select('garment.collarFab', 'Collar fabric', T.collarFab, kv(T.jacket ? Object.fromEntries(Object.entries(TRIM_FABS).filter(([, v]) => v.rib)) : TRIM_FABS))}</div>
      ${T.placketLen ? `<div class="grid2" style="margin-top:10px">${this.trimColor('garment.placketColor', 'Placket', T.placketCol, T.collar === 'rugby' ? '= Collar' : '= Body')}<div class="fld"><label>Buttons<b>${T.buttons}</b></label><input type="color" data-bind="garment.btnColor" value="${T.btn}"></div></div>` : ''}${T.shirt ? this.cuffUI(d.garment) : ''}
      ${OPEN_FRONT.includes(T.collar) ? `<div style="margin-top:10px">${this.seg('garment.zipFinish', T.collar === 'varsity' ? 'Snaps' : 'Zip', T.zip, Object.entries(ZIPS).map(([k, v]) => [k, v.label]))}</div>${T.collar !== 'varsity' ? this.zipPullUI(T) : ''}` : ''}`}
      ${T.fleece ? `<div class="grid2" style="margin-top:10px">${this.trimColor('garment.hemColor', 'Waistband rib', T.hemCol, '= Rib')}<div></div></div>` : ''}
      <p class="hint" style="margin-top:8px">Collar, cuffs and waistband follow <b>Rib / trim</b> under Color until you set them.</p></div>
    ${T.collar !== 'hood' ? `<div class="sec"><h4><em>T</em>Tipping<span class="r cap">collar · cuffs · hem</span></h4><div class="grid2">${this.select('garment.tipping', 'Stripes in the rib', String(T.tip || ''), Object.entries(TIPPING))}${T.tip ? `<div class="fld"><label>Tipping colour</label><input type="color" data-bind="garment.tipColor" value="${T.tipCol}"></div>` : '<div></div>'}</div></div>` : ''}
    <div class="sec"><h4><em>R</em>Rugby hoops</h4><div class="grid3">${this.select('garment.hoops', 'Hoops', T.hoops, [['', 'None'], ['body', 'Body'], ['all', 'Body + sleeves']])}${T.hoops ? `<div class="fld"><label>Hoop</label><input type="color" data-bind="garment.hoopCol" value="${T.hoopCol}"></div>${this.range('garment.hoopW', 'Width in', T.hoopW, 1, 8, .5, frac)}` : '<div></div><div></div>'}</div>
      <p class="hint" style="margin-top:6px">Bands of body colour and hoop colour, counted up from the hem.</p></div>`;
  },
  // Labels & tags: every category gets one. Text and logo are shared by the sewn label and the hang tag.
  tagSec(d) {
    const g = d.garment, cat = d.category, kinds = tagKinds(cat), apparel = kinds.includes('label'), hem = kinds.includes('hem');
    return `<div class="sec"><h4><em>T</em>Labels &amp; tags</h4>
      <div class="grid2">${apparel ? this.select('garment.tag', isTop(cat) ? 'Neck label' : 'Waistband label', g.tag || 'woven', [['woven', 'Woven · DPP'], ['printed', 'Printed tagless'], ['none', 'None']]) : hem ? this.select('garment.tag', 'Hem label', g.tag === 'none' ? 'none' : 'woven', [['woven', 'Woven · DPP'], ['none', 'None']]) : ''}${this.select('garment.hangTag', 'Hang tag', g.hangTag || '', [['', 'No'], ['1', 'Yes · DPP']])}</div>
      <div class="fld" style="margin-top:10px"><label>Tag text</label><input class="in" data-bind="garment.tagText" maxlength="48" placeholder="Leave empty for logo only" value="${esc(g.tagText ?? TAG_TEXT)}"></div>
      <div class="grid2" style="margin-top:10px">${this.select('garment.tagLogo', 'DPP logo', g.tagLogo === '0' ? '0' : '1', [['1', 'Logo + text'], ['0', 'Text only']])}${apparel ? this.select('garment.tagSize', 'Size', g.tagSize || 'M', ['XS', 'S', 'M', 'L', 'XL', 'XXL'].map(s => [s, s])) : '<div></div>'}</div>
      <div class="grid2" style="margin-top:10px"><div class="fld"><label>Ground</label><input type="color" data-bind="garment.tagColor" value="${g.tagColor || '#14172B'}"></div><div class="fld"><label>Ink</label><input type="color" data-bind="garment.tagInk" value="${g.tagInk || '#EEF1F9'}"></div></div>
      <div class="grid2" style="margin-top:10px;align-items:end">${apparel || hem ? '<img id="tagPrev" alt="Label preview" style="width:100%;border-radius:3px">' : ''}<img id="hangPrev" alt="Hang tag preview" style="width:44%;justify-self:center;border-radius:3px"></div></div>`;
  },
  studio() {
    const d = S.current, L = $('#studioLeft'), R = $('#studioRight');
    if (d.category === 'watch') {
      const W = watchSpec(d), woods = Object.entries(WOODS).map(([k, v]) => [k, v.label]), kv = o => Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : v.label]);
      const cp = (path, label, val) => `<div class="fld"><label>${label}</label><div class="row"><input type="color" data-bind="${path}" value="${val}"><span class="mono">${String(val).toUpperCase()}</span></div></div>`;
      const band = ['leather', 'rubber', 'nato'].includes(W.strap), shock = W.head === 'shock', hide = shock ? ' style="display:none"' : '';
      L.innerHTML = `<div class="sec"><h4><em>A</em>Style presets</h4><div class="grid2">${WATCH_PRESETS.map(([n], i) => `<button class="btn sm" style="white-space:normal;text-align:left;justify-content:flex-start;line-height:1.25" data-wpreset="${i}">${n}</button>`).join('')}</div>
          <p class="hint" style="margin-top:8px">Starting points. Every field below stays editable.</p></div>
        <div class="sec"><h4><em>B</em>Case</h4>
          <div class="fld"${hide}><label>Shape</label><div class="seg" data-segbind="watch.shape">${Object.entries(CASE_SHAPES).map(([k, v]) => `<button data-v="${k}" style="padding:7px 2px;font-size:10.5px" class="${k === W.shape ? 'on' : ''}">${v === 'Rectangle' ? 'Rect' : v}</button>`).join('')}</div></div>
          <div class="fld" style="margin-top:10px"><label>Case build<b>${W.head === 'sport' ? 'Modelled head' : 'Parametric'}</b></label><div class="seg" data-segbind="watch.head">${[['built', 'Parametric'], ['sport', 'Sport · modelled'], ['shock', 'Shock · resin']].map(([k, v]) => `<button data-v="${k}" class="${k === (W.head || 'built') ? 'on' : ''}">${v}</button>`).join('')}</div>${W.head === 'sport' ? '<p class="hint" style="margin-top:6px">Round titanium sport case with long curved lugs. Shape and bezel style are fixed; metal, dial, hands and strap stay editable.</p>' : ''}</div>
          ${shock ? `<div class="grid2" style="margin-top:10px"><div class="fld"><label>Display</label><div class="seg" data-segbind="watch.display">${[['digital', 'Digital'], ['anadigi', 'Ana-digi']].map(([k, v]) => `<button data-v="${k}" class="${k === (W.display || 'digital') ? 'on' : ''}">${v}</button>`).join('')}</div></div><div class="fld"><label>LCD</label><div class="seg" data-segbind="watch.lcd">${[['pos', 'Positive'], ['neg', 'Negative']].map(([k, v]) => `<button data-v="${k}" class="${k === (W.lcd || 'pos') ? 'on' : ''}">${v}</button>`).join('')}</div></div></div>
          <div class="grid2" style="margin-top:10px">${cp('watch.strapColor', 'Resin (case + strap)', W.strapColor)}${cp('watch.accent', 'Accent print', W.accent)}</div><p class="hint" style="margin-top:6px">Shock-resistant resin case with a live LCD. Material below sets the screws, pushers and caseback.</p>` : ''}
          <div style="margin-top:10px">${this.select('watch.caseMat', 'Material', W.caseMat, kv(CASE_MATS))}</div>
          ${W.caseMat === 'wood' ? `<div class="grid2" style="margin-top:10px">${this.select('watch.caseWood', 'Species', W.caseWood, woods)}${this.select('watch.bezel', 'Bezel metal', W.bezel, kv(BEZELS))}</div>` : ''}
          <div style="margin-top:10px">${this.range('watch.dia', 'Case size', W.dia, 34, 46, 1, v => v + ' mm')}</div>
          <div class="grid2" style="margin-top:10px">${this.select('watch.crownGuards', 'Crown guards', W.crownGuards, [['', 'No'], ['1', 'Yes']])}${this.select('watch.crystal', 'Crystal', W.crystal, [['Sapphire', 'Sapphire'], ['Domed sapphire', 'Domed sapphire'], ['Mineral', 'Hardened mineral']])}</div>
          <div style="margin-top:10px"><div class="fld"><label>Shown on a wrist · ${SKIN[W.wrist] ? SKIN[W.wrist].label : 'Off'}</label><div class="swatches skins"><button title="Off · watch only, with swing tag" data-sw="watch.wrist" data-hexv="off" class="${SKIN[W.wrist] ? '' : 'on'}" style="background:transparent;border:1px dashed var(--line,#3a3f55);color:inherit;font-size:9px;width:auto;padding:0 6px">Off</button>${Object.entries(SKIN).map(([k, v]) => `<button title="${v.label}" data-sw="watch.wrist" data-hexv="${k}" style="background:${v.c}" class="${k === W.wrist ? 'on' : ''}"></button>`).join('')}</div><p class="hint" style="margin:4px 0 0">Skin tone of the wrist the watch is shown on. The last swatch is a matte display form; Off shows the watch alone with its swing tag.</p></div></div></div>
        <div class="sec"${hide}><h4><em>C</em>Bezel</h4>${this.select('watch.bezelStyle', 'Style', W.bezelStyle, kv(BEZEL_STYLES))}
          ${/diver|gmt|tachy/.test(W.bezelStyle) ? `<div class="grid2" style="margin-top:10px">${cp('watch.bezelColor', W.bezelStyle === 'gmt' ? 'Day half' : 'Insert', W.bezelColor)}${W.bezelStyle === 'gmt' ? cp('watch.bezelColor2', 'Night half', W.bezelColor2) : ''}</div>` : ''}
          ${W.shape !== 'round' ? '<p class="hint" style="margin-top:8px">Inserts and gem-setting render on round cases. Shaped cases use a fitted frame.</p>' : ''}</div>
        <div class="sec"><h4><em>D</em>Dial</h4>${this.select('watch.dialStyle', 'Dial style', W.dialStyle, kv(DIAL_STYLES))}
          <div style="margin-top:10px">${this.colorField('watch.dial', 'Dial color', W.dial)}</div>
          <div class="grid2" style="margin-top:12px">${cp('watch.index', 'Indices / hands', W.index)}${cp('watch.accent', 'Seconds hand', W.accent)}</div>
          <div class="grid2" style="margin-top:10px">${this.select('watch.numerals', 'Numerals', W.numerals, kv(NUMERALS))}${this.select('watch.hands', 'Hands', W.hands, kv(HANDS))}</div>
          <div style="margin-top:10px">${this.select('watch.markers', 'Hour markers + logo', W.markers || 'applied', [['applied', 'Applied · raised 3D'], ['printed', 'Printed · flat']])}</div>
          <div class="grid3" style="margin-top:10px">${this.select('watch.date', 'Date', W.date, [['none', 'None'], ['3', '3 o\'clock'], ['6', '6 o\'clock']])}<div class="fld"><label>Edition N°</label><input class="in mono" type="number" min="1" max="${d.edition || 150}" data-bind="watch.editionNo" data-num value="${W.editionNo}"></div><div class="fld"><label>Cap</label><input class="in mono" type="number" min="1" data-bind="edition" data-num value="${d.edition || 150}"></div></div></div>
        <div class="sec"${hide}><h4><em>E</em>Bracelet / strap</h4>${this.select('watch.strap', 'Type', W.strap, kv(STRAPS))}
          ${W.strap === 'woodlinks' ? `<div class="grid2" style="margin-top:10px">${this.select('watch.strapWood', 'Center links', W.strapWood, woods)}${this.select('watch.strapAccent', 'Side links', W.strapAccent, woods)}</div>` : ''}
          ${band ? `<div class="grid2" style="margin-top:10px">${cp('watch.strapColor', 'Strap', W.strapColor)}${W.strap !== 'rubber' ? cp('watch.strapColor2', W.strap === 'nato' ? 'Stripe' : 'Stitch', W.strapColor2) : ''}</div>` : ''}
          ${['oyster', 'jubilee', 'integrated', 'mesh'].includes(W.strap) ? '<p class="hint" style="margin-top:8px">Metal bracelets follow the case metal. Wood or ceramic cases default to steel.</p>' : ''}</div>
        <div class="sec"><h4><em>F</em>Movement & caseback</h4>${this.select('watch.movement', 'Movement', W.movement, MOVEMENTS.map(m => [m, m]))}
          <div style="margin-top:10px">${this.select('watch.wr', 'Water resistance', W.wr, ['3 ATM', '5 ATM', '10 ATM', '20 ATM', '30 ATM'].map(v => [v, v]))}</div>
          <div class="fld" style="margin-top:10px"><label>Caseback engraving</label><input class="in" data-bind="watch.engraving" value="${esc(W.engraving)}"></div></div>${this.tagSec(d)}`;
    } else {
      const g = d.garment;
      L.innerHTML = `<div class="sec"><h4><em>A</em>Piece</h4>
        <div class="fld"><label>Silhouette</label><div class="seg" data-segbind="category">${(isTop(d.category) ? TOPS : isBottom(d.category) ? BOTTOMS : [d.category]).map(c => `<button data-v="${c}" class="${c === d.category ? 'on' : ''}">${CATS[c].label.replace('Long Sleeve', 'L/S')}</button>`).join('')}</div></div>
        ${d.category === 'socks' ? `<div class="fld" style="margin-top:10px"><label>Style</label><div class="seg" data-segbind="garment.sockStyle">${[['crew', 'Crew'], ['noshow', 'No-show']].map(([k, v]) => `<button data-v="${k}" class="${k === (g.sockStyle || 'crew') ? 'on' : ''}">${v}</button>`).join('')}</div></div>
          <div class="grid2" style="margin-top:10px">${this.select('garment.sockAccent', 'Contrast heel & toe', g.sockAccent ?? '1', [['1', 'Yes'], ['', 'No']])}${g.sockStyle === 'noshow' ? '' : this.select('garment.sockCuff', 'Contrast cuff', g.sockCuff || '', [['1', 'Yes'], ['', 'No']])}</div>
          ${g.sockStyle === 'noshow' ? '' : `<div class="grid2" style="margin-top:10px">${this.select('garment.stripes', 'Cuff stripes', String(g.stripes || 0), [['0', 'None'], ['1', '1 stripe'], ['2', '2 stripes'], ['3', '3 stripes'], ['4', '4 stripes']])}<div class="fld"><label>Stripe color</label><div class="row"><input type="color" data-bind="garment.stripeCol" value="${g.stripeCol || '#B98A4A'}"><span class="mono">${(g.stripeCol || '#B98A4A').toUpperCase()}</span></div></div></div>`}` : isBag(d.category) ? `${d.category === 'duffle' ? `<div class="fld" style="margin-top:10px"><label>Size</label><div class="seg" data-segbind="garment.bagSize">${[['mini', 'Mini 16"'], ['weekender', 'Weekender 22"'], ['large', 'Large 26"']].map(([k, v]) => `<button data-v="${k}" class="${k === (g.bagSize || 'weekender') ? 'on' : ''}">${v}</button>`).join('')}</div></div>` : ''}
          <div class="fld" style="margin-top:10px"><label>Hardware</label><div class="seg" data-segbind="garment.hardware">${[['gunmetal', 'Gunmetal'], ['steel', 'Steel'], ['gold', 'Brass'], ['black', 'Matte black']].map(([k, v]) => `<button data-v="${k}" class="${k === (g.hardware || 'gunmetal') ? 'on' : ''}">${v}</button>`).join('')}</div></div>
          <div class="fld" style="margin-top:10px"><label>${d.category === 'satchel' ? 'Webbing trim (strap, gussets, pocket)' : 'Trim leather (handles, straps, piping)'}</label><div class="row"><input type="color" data-bind="garment.trim" value="${g.trim && g.trim !== '#EEF1F9' ? g.trim : g.color}"><span class="mono">${(g.trim && g.trim !== '#EEF1F9' ? g.trim : g.color).toUpperCase()}</span></div></div>` : `<div class="fld" style="margin-top:10px"><label>Fit</label><div class="seg" data-segbind="garment.fit">${Object.entries(FITS).map(([k, v]) => `<button data-v="${k}" class="${k === g.fit ? 'on' : ''}">${v.label}</button>`).join('')}</div></div>`}
        ${FitRef.ui(d)}
        ${isTop(d.category) && d.pom?.sizes?.length > 1 ? `<div class="grid2" style="margin-top:10px">${this.select('garment.viewSize', 'View size', g.viewSize || d.pom.base, d.pom.sizes.map(s => [s, s + (s === d.pom.base ? ' · base' : '')]))}<div class="fld"><label>True to size</label><p class="hint" style="margin:2px 0 0">3D matches the POM at this size: chest, body and sleeve.</p></div></div>` : ''}
        ${d.category === 'pants' ? `<div class="fld" style="margin-top:10px"><label>Style</label><div class="seg" data-segbind="garment.pantStyle">${[['jeans', 'Jeans'], ['sweat', 'Sweatpants']].map(([k, v]) => `<button data-v="${k}" class="${k === pantStyle(g) ? 'on' : ''}">${v}</button>`).join('')}</div></div>${pantStyle(g) === 'jeans' && !g.model ? `<div style="margin-top:10px">${this.select('garment.loops', 'Belt loops', loopStyle(g), Object.entries(LOOPS).map(([k, v]) => [k, (v.group === 'DPP' ? 'DPP · ' : '') + v.label]))}</div>` : ''}` : ''}
        <div style="margin-top:10px">${this.select('garment.fabric', 'Fabric', g.fabric, Object.entries(FABRICS).filter(([k, v]) => k === g.fabric || (v.for === 'any' && !isBag(d.category)) || (isAcc(d.category) && !isBag(d.category) && v.for === 'acc') || (d.category === 'jacket' && v.for === 'jacket' && !v.leather) || v.for === (isBag(d.category) ? 'bag' : isTop(d.category) || isAcc(d.category) ? 'top' : d.category === 'socks' ? 'socks' : d.category === 'boxers' ? 'boxers' : 'bottom')).map(([k, v]) => [k, v.label]))}</div>
        <div class="grid2" style="margin-top:10px">${this.select('garment.finish', 'Wash / finish', g.finish || 'none', Object.entries(FINISHES).map(([k, v]) => [k, v.label]))}${this.select('garment.distress', 'Distressing', g.distress || 'none', Object.entries(DISTRESS).map(([k, v]) => [k, v.label]))}</div>
        <div class="fld" style="margin-top:12px"><label>3D model<b>${g.model ? 'Uploaded GLB' : Models.peek(d) ? 'Studio default' : 'Built-in shape'}</b></label>
          <div class="grid2"><button class="btn sm" id="mdlUp">Upload GLB</button>${g.model ? '<button class="btn sm" id="mdlRm">Remove</button>' : `<span class="hint" style="align-self:center">CLO · Marvelous · marketplace</span>`}</div>
          ${g.model || Models.peek(d) ? `<div style="margin-top:8px">${this.select('garment.modelRot', 'Facing', g.modelRot || 0, [[0, 'As exported'], [90, 'Rotate 90°'], [180, 'Rotate 180°'], [270, 'Rotate 270°']])}</div>` : ''}</div></div>
        <div class="sec"><h4><em>B</em>Color</h4>${this.colorField('garment.color', 'Body', g.color)}${isTop(d.category) ? this.zoneSecs(d) : ''}<div class="grid2" style="margin-top:10px">${this.select('garment.pattern', 'Fabric pattern', g.pattern || 'solid', Object.entries(PATTERNS))}${g.pattern && g.pattern !== 'solid' ? this.range('garment.plaidScale', g.pattern === 'fade' ? 'Stitch size' : 'Scale', num(g.plaidScale) || 1, g.pattern === 'fade' ? .6 : .4, g.pattern === 'fade' ? 2 : 3, .1) : ''}</div>${g.pattern === 'fade' ? `<div class="grid2" style="margin-top:8px"><div class="fld"><label>Fade to</label><input type="color" data-bind="garment.fadeColor" value="${g.fadeColor || '#14172B'}"></div>${this.range('garment.fadeAt', 'Fade starts (from top)', num(g.fadeAt) || .3, .05, .85, .05)}</div>` : ''}${(g.pattern && g.pattern !== 'solid' && g.pattern !== 'fade') || g.doubleWB === '1' ? `<div class="grid3" style="margin-top:8px"><div class="fld"><label>Ground</label><input type="color" data-bind="garment.plaid1" value="${g.plaid1 || '#14172B'}"></div><div class="fld"><label>Stripe</label><input type="color" data-bind="garment.plaid2" value="${g.plaid2 || '#B98A4A'}"></div><div class="fld"><label>Accent</label><input type="color" data-bind="garment.plaid3" value="${g.plaid3 || '#EEF1F9'}"></div></div>` : ''}${d.category === 'pants' || d.category === 'shorts' ? `<div class="grid2" style="margin-top:10px">${this.select('garment.doubleWB', 'Double waistband', g.doubleWB || '', [['', 'No'], ['1', 'Yes']])}${g.doubleWB === '1' ? this.select('garment.wb2Style', 'Build', wb2Spec(g).style, [['boxer', 'Built-in boxer'], ['band', 'Second band']]) : ''}</div>${g.doubleWB === '1' ? (w => `<div class="grid2" style="margin-top:8px">${this.select('garment.wb2Pattern', w.style === 'boxer' ? 'Boxer fabric' : 'Band fabric', w.pattern, [['plaid', 'Plaid'], ['gingham', 'Gingham'], ['pinstripe', 'Pinstripe'], ['solid', 'Solid']])}${w.pattern === 'solid' ? `<div class="fld"><label>Solid color</label><input type="color" data-bind="garment.wb2Color" value="${w.color}"></div>` : '<div class="fld"><label>Colors</label><span class="hint">Ground / Stripe / Accent above</span></div>'}</div>
          <div class="grid2" style="margin-top:8px">${this.range('garment.wb2H', 'Shows above waist', w.H, .75, 4, .125, frac)}${w.style === 'boxer' ? this.range('garment.wb2E', 'Elastic height', w.E, .75, 2, .125, frac) : ''}</div>
          ${w.style === 'boxer' ? `<div class="grid2" style="margin-top:8px"><div class="fld"><label>Elastic</label><input type="color" data-bind="garment.wb2Elastic" value="${w.elastic}"></div><div class="fld"><label>Knit-in text color</label><input type="color" data-bind="garment.wb2Ink" value="${w.ink}"></div></div><div class="fld" style="margin-top:8px"><label>Knit-in text</label><input class="in" data-bind="garment.wb2Text" maxlength="40" value="${esc(g.wb2Text ?? "DON'T POSTPONE PASSION")}"></div>` : ''}`)(wb2Spec(g)) : ''}` : ''}
          ${d.category === 'shorts' && !g.model ? (b => `<div class="grid2" style="margin-top:10px">${this.select('garment.cordBrand', 'Drawcord branding', b, [['none', 'None'], ['logo', 'DPP logo'], ['text', 'Text'], ['both', 'Logo + text']])}${b !== 'none' ? `<div class="fld"><label>Branding color</label><input type="color" data-bind="garment.cordInk" value="${g.cordInk || '#14172B'}"></div>` : ''}</div>${b === 'text' || b === 'both' ? `<div class="fld" style="margin-top:8px"><label>Drawcord text</label><input class="in" data-bind="garment.cordText" maxlength="40" value="${esc(g.cordText ?? TAG_TEXT)}"></div>` : ''}<p class="hint" style="margin:6px 0 0">The cord takes the Waistband / trim color; left at the default it runs a shade off the body.</p>`)(g.cordBrand || 'none') : ''}
          <div class="grid2" style="margin-top:12px"><div class="fld"><label>${d.category === 'socks' ? 'Cuff' : isBottom(d.category) ? 'Waistband / trim' : 'Rib / trim'}</label><div class="row"><input type="color" data-bind="garment.trim" value="${g.trim}"><button class="btn sm" data-copy="garment.trim">= Body</button></div></div>
          <div class="fld"><label>${d.category === 'socks' ? 'Heel / toe' : 'Stitch'}</label><div class="row"><input type="color" data-bind="garment.stitch" value="${g.stitch}"><button class="btn sm" data-copy="garment.stitch">= Body</button></div></div></div>${isTop(d.category) || d.category === 'pants' || isBag(d.category) ? `<div style="margin-top:10px">${this.seg('garment.stitchShow', 'Topstitching', g.stitchShow === 'off' ? 'off' : 'on', [['on', 'Visible'], ['off', 'Hidden']])}<p class="hint">${isBag(d.category) ? 'Edge stitching on the flap, pocket, zip, strap and tabs (box-X) or on the straps, handles and end panels, in the stitch colour.' : d.category === 'pants' ? (pantStyle(g) === 'sweat' ? 'Waistband channel rows and the cuff coverstitch, in the stitch colour (= Body gives a tonal thread).' : 'Waistband rows, fly J-stitch and hem rows, in the stitch colour (unset on denim = classic gold).') : 'Hem, cuff, neck and armhole coverstitch in the stitch colour (= Body gives a tonal thread).'}</p></div>` : ''}</div>
        ${['front', 'back'].map((s, i) => { const P = d.place[s]; return `<div class="sec"><h4><em>${'CD'[i]}</em>${s} print<span class="r cap">${d.artwork[s].length} layer${d.artwork[s].length === 1 ? '' : 's'}</span></h4>
          ${this.select(`place.${s}.tech`, 'Technique', P.tech, TECHNIQUES.map(t => [t, t]))}
          <div class="swatches" style="gap:4px">${PLACE_PRESETS[s].map(([n], i) => `<button class="btn sm" style="width:auto;height:auto;border-radius:3px" data-preset="${s}:${i}">${n}</button>`).join('')}</div>
          <div style="margin-top:10px">${this.range(`place.${s}.top`, 'Zone top below HPS', P.top, .5, 14, .125, v => frac(v) + '"')}</div>
          <div style="margin-top:10px">${this.range(`place.${s}.dx`, 'Offset from CF', P.dx, -6, 6, .125, v => frac(v) + '"')}</div>
          <div class="grid2" style="margin-top:10px">${this.range(`place.${s}.s`, 'Scale', P.s, .2, 1.6, .01, v => Math.round(v * 100) + '%')}${this.range(`place.${s}.r`, 'Rotate', P.r, -45, 45, 1, v => v + '°')}</div>
          <button class="btn sm block" style="margin-top:12px" data-goart="${s}">Edit ${s} artwork</button></div>`; }).join('')}
        ${isTop(d.category) ? this.topSecs(d) : ''}
        ${isTop(d.category) ? `<div class="sec"><h4><em>S</em>Sleeves</h4>
          ${this.seg('garment.sleeveStyle', 'Sleeve', topSpec(d).raglan ? 'raglan' : 'setin', Object.entries(SLEEVE_STYLES))}
          <div class="grid2" style="margin-top:10px"><div class="fld"><label>Left sleeve<b>as worn</b></label><div class="row"><input type="color" data-bind="garment.sleeveColor" value="${sleeveHex(g)}"><button class="btn sm" data-copy="garment.sleeveColor">= Body</button></div></div>
          <div class="fld"><label>Right sleeve</label><div class="row"><input type="color" data-bind="garment.sleeveColorR" value="${sleeveHexR(g)}"><button class="btn sm" data-copyl="1">= Left</button></div></div></div>
          <p class="hint" style="margin-top:6px">Set them apart for a split-sleeve look. Right follows left until you change it.</p>
          ${(T => `<div style="margin-top:10px">${this.select('garment.sleeveFab', 'Sleeve fabric', FABRICS[g.sleeveFab] ? g.sleeveFab : '', [['', 'Same as body'], ...Object.entries(FABRICS).filter(([k, v]) => v.for === 'any' || v.for === 'top' || k === 'nylon' || (d.category === 'jacket' && v.for === 'jacket')).map(([k, v]) => [k, v.label])])}</div>
          <div class="grid2" style="margin-top:10px">${this.trimColor('garment.cuffColor', T.long ? 'Cuffs' : 'Sleeve hem band', g.cuffColor || (T.long ? T.cuffCol : sleeveHex(g)), T.long ? '= Rib' : '= Sleeve')}${T.long ? this.select('garment.cuffFab', 'Cuff fabric', T.cuffFab, Object.entries(TRIM_FABS).filter(([k]) => k !== 'twill' && k !== 'flatknit').map(([k, v]) => [k, v.label])) : '<div class="fld"><label>Ringer band</label><p class="hint" style="margin:2px 0 0">Set a colour for a contrast band at the sleeve hem.</p></div>'}</div>
          <div class="grid3" style="margin-top:10px">${this.select('garment.slvStripes', 'Sleeve stripes', String(T.stripes), [['0', 'None'], ['1', '1'], ['2', '2'], ['3', '3']])}${T.stripes ? `${this.select('garment.slvStripePos', 'Where', T.stripePos, [['elbow', T.long ? 'Elbow' : 'Mid'], ['cuff', T.long ? 'Above cuff' : 'At hem']])}<div class="fld"><label>Color</label><input type="color" data-bind="garment.slvStripeCol" value="${T.stripeCol}"></div>` : '<div></div><div></div>'}</div>`)(topSpec(d))}
          <div class="grid2" style="margin-top:10px">${this.select('garment.sleeveLogo', 'Sleeve logo', g.sleeveLogo || 'none', [['none', 'None'], ['mark', 'DPP mark'], ['word', 'Wordmark · down sleeve'], ['art', 'Your artwork (upload)'], ['text', 'Custom text']])}${this.select('garment.sleeveSide', 'Side (as worn)', g.sleeveSide || 'left', [['left', 'Left'], ['right', 'Right'], ['both', 'Both']])}</div>
          ${g.sleeveLogo === 'art' || g.sleeveLogo === 'text' ? `<div class="grid2" style="margin-top:10px">${g.sleeveLogo === 'art' ? `<div class="fld"><label>Artwork</label><button class="btn sm" id="slvArtUp">${g.sleeveArt ? 'Replace image' : 'Upload image'}</button></div>` : `<div class="fld"><label>Text</label><input class="in" data-bind="garment.sleeveText" value="${esc(g.sleeveText || 'DPP')}"></div>`}${this.select('garment.sleeveOrient', 'Direction', g.sleeveOrient === 'down' ? 'down' : 'up', [['up', 'Upright'], ['down', 'Down the sleeve']])}</div>` : ''}
          ${g.sleeveLogo && g.sleeveLogo !== 'none' ? `<div class="grid2" style="margin-top:10px">${this.range('garment.sleeveLogoSize', g.sleeveLogo === 'word' ? 'Size · length 4×' : g.sleeveLogo === 'art' || g.sleeveLogo === 'text' ? 'Width' : 'Logo width', num(g.sleeveLogoSize) || 3, 1, g.sleeveLogo === 'art' || g.sleeveLogo === 'text' ? 14 : 5, .25, v => frac(v) + '"')}${g.sleeveLogo !== 'word' ? this.range('garment.sleeveDrop', 'Below shoulder seam', num(g.sleeveDrop ?? 2.5), .5, 12, .25, v => frac(v) + '"') : '<div></div>'}</div>
          <div class="grid2" style="margin-top:10px">${this.select('garment.sleeveTech', 'Technique', g.sleeveTech || 'Screen print', [['Screen print', 'Screen print'], ['Flat embroidery', 'Flat embroidery']])}<div class="fld"><label>Logo color</label><div class="row"><input type="color" data-bind="garment.sleeveLogoColor" value="${g.sleeveLogoColor || (lum(sleeveHex(g)) > .5 ? '#14172B' : '#EEF1F9')}"></div></div></div>` : ''}</div>` : ''}
        ${this.tagSec(d)}`;
    }
    R.innerHTML = `<div class="sec notes" id="noteSec"></div><div class="sec"><h4><em>E</em>Output</h4>
        <button class="btn primary block" id="sRenders">Photo renders to tech pack</button>
        <button class="btn block send-btn" id="sSend" style="margin-top:8px">Send to supplier →</button>
        <div class="grid2" style="margin-top:8px"><button class="btn" id="sPng">Export PNG</button><button class="btn" id="sGlb">Export GLB</button></div>
        <div class="grid2" style="margin-top:8px"><button class="btn" id="sPhoto" title="This view, path traced at 2048 px">Photo render · JPG</button><button class="btn" id="sAR" title="True size, in your room (phone or tablet)">View in AR</button></div>
        <button class="btn" id="sTurn" style="width:100%;margin-top:8px">Turntable video · MP4</button>
        <p class="hint" style="margin-top:10px">Photo renders are path traced (real soft light, bounce and contact shadow) with every zone, stitch and wash of the live view: front, back, 3/4 and a detail close-up, about a minute, and they feed the tech pack. GLB opens in Blender, CLO, Keyshot and most factory 3D viewers. AR shows the piece at true size on a phone. Turntable: one full turn (watches swing round the dial), 6 s, 1080 × 1080, loops on Instagram and plays on any phone.</p></div>
      <div class="sec"><h4><em>F</em>Image prompt</h4><button class="btn block" id="sPrompt">Build ChatGPT image prompt</button><p class="hint" style="margin-top:8px">Turns this spec into a photo-real draft prompt. Paste the result back into Capture to build the next blank.</p></div>
      <div class="sec"><h4><em>G</em>Colorways<span class="r"><button class="btn sm" id="cwAdd">+ Save current</button></span></h4>
        <div class="layers">${d.colorways.map(c => `<div class="layer" data-cw="${c.id}"><span style="width:16px;height:16px;border-radius:50%;background:${c.hex};border:1px solid rgba(255,255,255,.2)"></span><span class="nm">${esc(c.name)}</span><span class="mono" style="color:var(--muted)">${esc(c.hex)}</span></div>`).join('')}</div>
        <p class="hint" style="margin-top:8px">Click to apply. Edit names and Pantone refs in the tech pack.</p></div>
      <div class="sec"><h4><em>H</em>Reference</h4>${d.refs.length ? `<div class="grid2" id="refGrid"></div>` : `<p class="hint">No reference photos. Attach from Capture.</p>`}</div>
      <div class="sec"><h4><em>I</em>Design notes</h4><textarea class="in" data-bind="notes" rows="5" placeholder="Intent, references, what the sample needs to prove">${esc(d.notes)}</textarea></div>`;
    if (d.refs.length) Promise.all(d.refs.map(id => Assets.get(id))).then(srcs => { const g = $('#refGrid'); if (g) g.innerHTML = srcs.filter(Boolean).map(s => `<img src="${s}" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:3px;border:1px solid var(--line)">`).join(''); });
    $('#sRenders').onclick = () => Studio.captureRenders();
    $('#sPhoto').onclick = () => Studio.exportPhoto(); $('#sAR').onclick = () => Studio.openAR();
    $('#sSend').onclick = () => Send.open();
    Notes.renderPanel();
    $('#sPrompt').onclick = () => promptModal(d);
    const up = $('#mdlUp');
    if (up) up.onclick = () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.glb,model/gltf-binary';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        if (f.size > 40e6) return toast('Model over 40 MB — decimate it first', true);
        d.garment.model = await Assets.put(await fileToDataURL(f), f.name); touch();
        await Models.load(d); if (!Models.peek(d)) { d.garment.model = ''; touch(); return toast('Could not read that GLB', true); }
        Studio.build(); this.studio(); toast('Model loaded: ' + f.name);
      };
      inp.click();
    };
    tagPreview(d);
    const rm = $('#mdlRm'); if (rm) rm.onclick = () => { d.garment.model = ''; touch(); Studio.build(); this.studio(); };
    $$('[data-preset]', L).forEach(b => b.onclick = () => { const [s, i] = b.dataset.preset.split(':'); Object.assign(d.place[s], PLACE_PRESETS[s][i][1]); touch(); Studio.updateDecals(); this.studio(); });
    $('#sPng').onclick = () => Studio.exportPNG();
    $('#sGlb').onclick = () => Studio.exportGLB();
    $('#sTurn').onclick = () => Studio.exportTurntable();
    $('#cwAdd').onclick = () => { const hex = d.category === 'watch' ? WOODS[d.watch.caseWood].a : d.garment.color; d.colorways.push(row({ name: 'Colorway ' + (d.colorways.length + 1), hex, pantone: '', notes: d.category === 'watch' ? `${WOODS[d.watch.caseWood].label} / ${WOODS[d.watch.strapAccent].label}` : '' })); touch(); this.studio(); };
    $$('[data-cw]', R).forEach(el => el.onclick = () => { Hist.before(d); const c = d.colorways.find(x => x.id === el.dataset.cw); if (d.category === 'watch') return; d.garment.color = c.hex; touch(); Studio.build(); this.studio(); });
    $$('[data-wpreset]', L).forEach(b => b.onclick = () => { Hist.before(d); const pre = WATCH_PRESETS[b.dataset.wpreset][1]; if (d.watch.head === 'shock' && !pre.head) d.watch.head = 'built'; Object.assign(d.watch, pre); touch(); Studio.build(); this.studio(); toast(WATCH_PRESETS[b.dataset.wpreset][0] + ' applied'); });
    $$('[data-goart]', L).forEach(b => b.onclick = () => { Art.side = b.dataset.goart; go('artwork'); });
    $$('[data-copy]', L).forEach(b => b.onclick = () => { Hist.before(d); setPath(d, b.dataset.copy, d.garment.color); if (b.dataset.copy === 'garment.sleeveColor') d.garment.sleeveColorR = ''; touch(); Studio.build(); this.studio(); });
    $$('[data-copyl]', L).forEach(b => b.onclick = () => { Hist.before(d); d.garment.sleeveColorR = ''; touch(); Studio.build(); this.studio(); });
    $$('[data-clear]', L).forEach(b => b.onclick = () => { Hist.before(d); setPath(d, b.dataset.clear, ''); syncSpec(d); touch(); Studio.build(); this.studio(); });
    const zp = L.querySelector('#zonePick'); if (zp) zp.onclick = () => Studio.pickOnce(hit => { // the clicked part's colour chip flashes and its picker opens
      const z = Studio.zoneAt(hit), el = L.querySelector(`.zsec[data-zone="${z}"]`) || L.querySelector('.zsec[data-zone="body"]'); if (!el) return;
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800); el.querySelector('input')?.click();
    }, 'Click a part of the piece: sleeve, collar, cuff, hood…', true);
    $$('[data-tpre]', L).forEach(b => b.onclick = () => {
      const [name, set, cat] = TOP_PRESETS[b.dataset.tpre], g = d.garment; Hist.before(d);
      if (cat !== d.category) setCategory(d, cat);
      [...CONSTRUCTION_KEYS, 'sleeveColor', 'sleeveColorR'].forEach(k => { if (!(k in set)) g[k] = { collar: 'crew', sleeveStyle: 'setin', slvStripes: 0, slvStripeCol: '#B98A4A', slvStripePos: 'elbow', hoopCol: '#14172B', hoopW: 3, zipFinish: 'nickel' }[k] ?? ''; });
      if (!('fabric' in set)) g.fabric = newDesign(d.category).garment.fabric; // a preset is a whole look: a fabric it doesn't name goes back to the category's own (no piqué left over on a ringer)
      if (!('pattern' in set) && g.pattern === 'fade') g.pattern = ''; // nor a knitted fade left over from the fade preset
      Object.entries(set).forEach(([k, v]) => { if (k === 'fit') { applyFitPOM(d, d.pom.fit || 'boxy', v, true); } g[k] = v; });
      syncSpec(d); touch(); Studio.build(); this.studio(); toast(`${name} applied · Ctrl+Z or Undo to go back`);
    });
    Places.panel();
  },
};
// Studio undo / redo: a snapshot of the whole design before each change (a preset, a swatch, a picked option, a typed or
// dragged value; one step per control while it's being typed or dragged). Per design, 40 deep, in memory only.
const Hist = {
  st: new Map(), last: { path: '', t: 0, id: '' },
  of(d) { let h = this.st.get(d.id); if (!h) this.st.set(d.id, h = { u: [], r: [] }); return h; },
  before(d, path = '') { if (!d || S.view !== 'studio') return; const now = Date.now(); if (path && path === this.last.path && d.id === this.last.id && now - this.last.t < 1500) { this.last.t = now; return; }
    this.last = { path, t: now, id: d.id }; const h = this.of(d); h.u.push(structuredClone(d)); if (h.u.length > 40) h.u.shift(); h.r.length = 0; this.ui(); },
  apply(d, snap) { Object.keys(d).forEach(k => delete d[k]); Object.assign(d, snap); syncSpec(d); touch(); Studio.build(); Panels.studio(); this.ui(); },
  step(back) { const d = S.current; if (!d) return; const h = this.of(d), from = back ? h.u : h.r, to = back ? h.r : h.u; if (!from.length) { toast(back ? 'Nothing to undo' : 'Nothing to redo'); return; }
    to.push(structuredClone(d)); this.last = { path: '', t: 0, id: '' }; this.apply(d, from.pop()); toast(back ? 'Undone' : 'Redone'); },
  undo() { this.step(true); }, redo() { this.step(false); },
  ui() { const h = S.current && this.st.get(S.current.id), u = $('#btnUndo'), r = $('#btnRedo'); if (u) u.disabled = !h?.u.length; if (r) r.disabled = !h?.r.length; },
};
// one delegated binder for every data-bind control in the side panels
function onBind(e) {
  const el = e.target; const d = S.current; if (!d) return;
  if (el.dataset.bind) {
    if (el.closest('.side')?.id?.startsWith('studio')) Hist.before(d, el.dataset.bind);
    let v = el.value;
    if (el.dataset.hex !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(v)) return; }
    if (el.dataset.num !== undefined) v = num(v);
    followBody(d, el.dataset.bind, v); setPath(d, el.dataset.bind, v); if (/^garment\.(doubleWB|wb2|plaid|fabric|collar|placket|btn|zip|sleeveStyle|sleeveFab|cuff|hem|slvStripe|hoop|trim)/.test(el.dataset.bind)) syncSpec(d); touch();
    const root = el.closest('.side');
    $$(`[data-out="${el.dataset.bind}"]`, root).forEach(o => { const f = o.dataset.fmt; o.textContent = f === 'frac' ? frac(v) + '"' : el.type === 'range' ? o.textContent.replace(/^-?[\d.]+(?: \d\/\d)?|^-?\d\/\d/, '') && formatOut(el.dataset.bind, v) : String(v).toUpperCase(); });
    $$(`[data-bind="${el.dataset.bind}"]`, root).forEach(o => { if (o !== el) o.value = o.dataset.hex !== undefined ? String(v).toUpperCase() : v; });
    if (root?.id?.startsWith('studio')) studioChanged(el.dataset.bind, e.type);
  }
}
// trim + stitch track the body color until someone sets them on purpose
function followBody(d, path, v) {
  if (path !== 'garment.color' || !/^#[0-9a-f]{6}$/i.test(v)) return;
  const g = d.garment, old = g.color.toLowerCase();
  if (g.trim.toLowerCase() === old) g.trim = v; if (g.stitch.toLowerCase() === old) g.stitch = v;
  if ((g.sleeveColor || '').toLowerCase() === old) g.sleeveColor = v;
  if ((g.sleeveColorR || '').toLowerCase() === old) g.sleeveColorR = v;
}
function formatOut(path, v) {
  if (path.endsWith('.s')) return Math.round(v * 100) + '%';
  if (path.endsWith('.r')) return v + '°';
  if (path === 'watch.dia') return v + ' mm';
  return v;
}
const rebuildSoon = debounce(() => Studio.build(), 120);
// Switch silhouette: a different measurement set brings its own POM / BOM / construction template
function setCategory(d, cat) {
  const prev = d.category; if (prev === cat) return; d.category = cat; d.place.front.s = clamp(d.place.front.s, .2, 1.6);
  const pom = presetPOM(cat), codes = x => x.rows.map(r => r.code).join();
  if (codes(pom) !== codes(d.pom)) { d.pom = pom; d.bom = tagShell(presetBOM(cat)); d.construction = presetConstruction(cat); toast(`Specs switched to the ${CATS[cat].label} template`); }
  if (d.labels === presetLabels(prev)) d.labels = presetLabels(cat); if (d.packaging === presetPackaging(prev)) d.packaging = presetPackaging(cat);
  syncSpec(d);
  d.styleNo = d.styleNo.replace(/^DPP-[A-Z]{2}-/, `DPP-${CATS[cat].code}-`);
  renderCtx();
}
function tagPreview(d) {
  const a = $('#tagPrev'), b = $('#hangPrev'); if (!d) return;
  if (a) { const printed = d.garment.tag === 'printed'; a.src = tagCanvas(d, printed ? 'printed' : 'woven').toDataURL(); a.style.background = printed ? d.garment.color : ''; a.style.width = printed ? '70%' : '100%'; }
  if (b) b.src = tagCanvas(d, 'hang').toDataURL();
}
function studioChanged(path, type) {
  if (path.startsWith('place.')) { Studio.updateDecals(); if (path.endsWith('.tech')) Panels.studio(); return; }
  if (path === 'notes' || path === 'watch.engraving' && type === 'input') return;
  if (/^garment\.tag(Color|Ink|Size|Text|Logo)$/.test(path)) tagPreview(S.current);
  if (path === 'garment.loops') { syncLoopBOM(S.current); touch(); }
  if (/^garment\.cuff(Close|Metal|Text)$/.test(path)) { syncCuffBOM(S.current); touch(); }
  if (/^watch\.(caseMat|bezelStyle|strap|dialStyle|head)$|^garment\.(pattern|doubleWB|cordBrand|loops|tipping|stitchShow|wb2Pattern|wb2Style|sockStyle|pantStyle|bagSize|hardware|sleeveLogo|sleeveOrient|vStitch|frontZip|zipPull|cuffClose|cuffMetal|tag|hangTag|hoops|slvStripes|collarFab|cuffFab)$/.test(path)) { Studio.build(); Panels.studio(); return; }
  // Flannel is the plaid cloth: picking it on a solid piece turns on a three-colour plaid built from the piece's own colour
  // (its colour, a deep shade of it, and a cream or a navy for contrast). Undo puts the solid back; a pattern already chosen is kept.
  if (path === 'garment.fabric' && S.current.garment.fabric === 'flannel' && (!S.current.garment.pattern || S.current.garment.pattern === 'solid')) {
    const g = S.current.garment, c = g.color || '#A12C24', light = lum(c) > .55;
    Object.assign(g, { pattern: 'plaid', plaid1: c, plaid2: shade(c, light ? -.62 : -.5), plaid3: light ? '#24283A' : '#E3D7B8', plaidScale: g.plaidScale || 1 });
    touch(); Studio.build(); Panels.studio(); toast('Flannel: plaid added from the body colour. Change it under Pattern, or Undo for solid'); return;
  }  if (path === 'garment.fabric' || path === 'garment.sleeveFab' || path === 'watch.movement') { Studio.build(); return; }
  rebuildSoon();
}
document.addEventListener('input', e => { if (e.target.closest('.side') && e.target.dataset.bind) onBind(e); });
document.addEventListener('change', e => { if (e.target.closest('.side') && e.target.dataset.bind && e.target.tagName === 'SELECT') { /* handled by input */ } });
document.addEventListener('click', e => {
  const sw = e.target.closest('[data-sw]');
  if (sw && S.current) { if (sw.closest('.side')?.id?.startsWith('studio')) Hist.before(S.current); followBody(S.current, sw.dataset.sw, sw.dataset.hexv); setPath(S.current, sw.dataset.sw, sw.dataset.hexv); touch(); const side = sw.closest('.side'); if (side?.id.startsWith('studio')) { Studio.build(); Panels.studio(); } return; }
  if (e.target.closest('#slvArtUp') && S.current) { const d = S.current; pickImage(async u => { d.garment.sleeveArt = await Assets.put(u, 'sleeve'); touch(); Studio.build(); Panels.studio(); }); return; }
  if (e.target.closest('[data-fitmatch]') && S.current) { const d = S.current; Hist.before(d); const n = FitRef.match(d), r = FitRef.get(d); touch(); Studio.build(); Panels.studio(); toast(`Matched ${n} measurements to ${r.brand} ${r.name} (${r.fit.toLowerCase()}). Undo reverts`); return; }
  const seg = e.target.closest('[data-segbind] button');
  if (seg && S.current) {
    const p = seg.parentElement.dataset.segbind; if (seg.closest('.side')?.id?.startsWith('studio')) Hist.before(S.current);
    if (p === 'category') { setCategory(S.current, seg.dataset.v); touch(); Studio.build(); Panels.studio(); return; }
    setPath(S.current, p, seg.dataset.v); touch();
    if (p === 'garment.fit') applyFitPOM(S.current, S.current.pom.fit || 'boxy', seg.dataset.v);
    if (/^garment\.(collar|sleeveStyle|zipFinish|jacketStyle|frontZip|zipPull|zipPullCol|zipPullText)$/.test(p)) syncSpec(S.current);
    if (p === 'garment.pantStyle') { applyPantStyle(S.current); syncLoopBOM(S.current); }
    Studio.build(); Panels.studio();
  }
});

/* =========================================================================
   11. Artwork editor — layered print art per side (front/back)
   ========================================================================= */
const FONTS = [['Archivo Black', 'Archivo Black'], ['Archivo', 'Archivo (variable)'], ['Inter', 'Inter'], ['Anton', 'Anton'], ['Bebas Neue', 'Bebas Neue'], ['Oswald', 'Oswald'], ['Rubik Mono One', 'Rubik Mono One'], ['Bungee', 'Bungee'], ['Syne', 'Syne'], ['Space Grotesk', 'Space Grotesk'],
  ['UnifrakturMaguntia', 'Blackletter'], ['Pirata One', 'Pirata One · gothic'], ['Playfair Display', 'Playfair Display'], ['Instrument Serif', 'Instrument Serif'], ['Permanent Marker', 'Permanent Marker · hand'], ['Rock Salt', 'Rock Salt · graffiti'], ['JetBrains Mono', 'JetBrains Mono']];
// Fonts: the built-in list plus fonts uploaded to a design (TTF / OTF / WOFF / WOFF2), stored as assets so they sync with it
const Fonts = {
  loaded: new Set(),
  list(d) { return [...FONTS, ...((d?.fonts) || []).map(f => [f.name, f.name + ' · uploaded'])]; },
  options(d, cur) {
    const l = this.list(d); if (cur && !l.some(([f]) => f === cur)) l.push([cur, cur + ' · missing']);
    return l.map(([f, n]) => `<option value="${esc(f)}" style="font-family:'${esc(f)}'" ${f === cur ? 'selected' : ''}>${esc(n)}</option>`).join('') + '<option value="__upload">+ Upload a font file…</option>';
  },
  async ensure(d) {
    let any = false;
    for (const f of d?.fonts || []) {
      if (this.loaded.has(f.name)) continue;
      try { const src = await Assets.get(f.asset); if (!src) continue; const ff = new FontFace(f.name, `url(${src})`); await ff.load(); document.fonts.add(ff); this.loaded.add(f.name); any = true; } catch (e) { console.warn('[fonts] could not load', f.name, e); }
    }
    return any;
  },
  upload(d) {
    return new Promise(res => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';
      inp.onchange = async () => {
        const file = inp.files[0]; if (!file) return res(null);
        if (file.size > 8e6) { toast('Font file over 8 MB', true); return res(null); }
        const url = await fileToDataURL(file), name = file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[^\w \-]/g, ' ').trim().slice(0, 40) || 'Custom font';
        try { const ff = new FontFace(name, `url(${url})`); await ff.load(); document.fonts.add(ff); this.loaded.add(name); }
        catch { toast('That file is not a font the browser can read', true); return res(null); }
        (d.fonts ||= []).push({ name, asset: await Assets.put(url, file.name) }); touch();
        toast(`Font “${name}” added to this design`); res(name);
      };
      inp.click();
    });
  },
};
const Art = {
  side: 'front', sel: null, drag: null, hist: { front: [], back: [] }, fut: { front: [], back: [] }, ppi: 1024 / 14,
  reset() { this.sel = null; this.hist = { front: [], back: [] }; this.fut = { front: [], back: [] }; },
  get L() { return S.current.artwork[this.side]; },
  init() {
    if (this.inited) return; this.inited = true;
    const cv = this.cv = $('#artCanvas'); this.ctx = cv.getContext('2d');
    cv.addEventListener('pointerdown', e => this.down(e)); cv.addEventListener('pointermove', e => this.move(e));
    cv.addEventListener('pointerup', e => this.up(e)); cv.addEventListener('pointercancel', e => this.up(e));
    $$('#artSide button').forEach(b => b.onclick = () => { this.side = b.dataset.side; this.sel = null; this.show(); });
    $('#artUndo').onclick = () => this.undo(); $('#artRedo').onclick = () => this.redo();
    $('#artPng').onclick = () => download(`${S.current.styleNo}_${this.side}_art.png`, this.composite(S.current, this.side, 4096).toDataURL('image/png'));
    $('#artTo3d').onclick = () => go('studio');
  },
  show() {
    this.init();
    $$('#artSide button').forEach(b => b.classList.toggle('on', b.dataset.side === this.side));
    const d = S.current;
    if (d.category === 'watch') { $('#artZone').textContent = 'Watch — artwork is engraved/printed via dial + caseback fields in 3D Studio'; }
    else $('#artZone').textContent = `${this.side} print zone 14 × 14 in · 1 in grid · ${d.place[this.side].tech}`;
    this.panels(); Assets.ready(this.L.filter(l => l.type === 'image').map(l => l.asset)).then(() => this.render()); this.render();
  },
  snapshot() { const h = this.hist[this.side]; h.push(JSON.stringify(this.L)); if (h.length > 60) h.shift(); this.fut[this.side] = []; },
  undo() { const h = this.hist[this.side]; if (!h.length) return; this.fut[this.side].push(JSON.stringify(this.L)); S.current.artwork[this.side] = JSON.parse(h.pop()); this.sel = null; this.changed(true); },
  redo() { const f = this.fut[this.side]; if (!f.length) return; this.hist[this.side].push(JSON.stringify(this.L)); S.current.artwork[this.side] = JSON.parse(f.pop()); this.sel = null; this.changed(true); },
  changed(full) { touch(); this.thumbCache.delete(S.current.id + this.side); this.render(); if (full) this.panels(); else this.props(); },
  thumbCache: new Map(),
  thumbURL(d, side) {
    if (!d.artwork?.[side]?.some(l => !l.hidden)) return null;
    const k = d.id + side; if (!this.thumbCache.has(k)) this.thumbCache.set(k, this.composite(d, side, 512).toDataURL('image/png'));
    return this.thumbCache.get(k);
  },
  /* ---------- drawing ---------- */
  drawLayer(x, l, k = 1) {
    if (l.hidden) return;
    x.save(); x.translate(l.x * k, l.y * k); x.rotate(l.rot * Math.PI / 180); x.globalAlpha = l.opacity ?? 1;
    const w = l.w * k, h = l.h * k;
    if (l.type === 'image') { const img = Assets.img(l.asset, () => this.render()); if (img) x.drawImage(img, -w / 2, -h / 2, w, h); }
    else if (l.type === 'mark') Mark.draw(x, 0, 0, w, h, l.color);
    else if (l.type === 'shape') {
      x.beginPath(); if (l.shape === 'ellipse') x.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); else x.rect(-w / 2, -h / 2, w, h);
      if (l.fill !== 'none') { x.fillStyle = l.fill; x.fill(); } if (l.sw > 0) { x.strokeStyle = l.stroke; x.lineWidth = l.sw * k; x.stroke(); }
    } else if (l.type === 'text') {
      const lines = String(l.text).split('\n');
      x.font = `${l.italic ? 'italic ' : ''}${l.weight} ${l.size * k}px "${l.font}"`; x.fontStretch = l.stretch || 'normal'; x.letterSpacing = (l.track * k) + 'px';
      x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = l.color;
      const lh = l.size * k * (l.lh || 1.05), widest = Math.max(...lines.map(t => x.measureText(t).width));
      if (k === 1) { l.w = Math.max(20, widest); l.h = Math.max(20, lh * lines.length); }
      const sx = l.w * k / Math.max(1, widest);
      x.scale(k === 1 ? 1 : sx, 1);
      lines.forEach((t, i) => { const y = (i - (lines.length - 1) / 2) * lh; if (l.outline > 0) { x.lineWidth = l.outline * k; x.strokeStyle = l.outlineColor; x.lineJoin = 'round'; x.strokeText(t, 0, y); } x.fillText(t, 0, y); });
    }
    x.restore();
  },
  composite(d, side, size = 1024) {
    const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'); const k = size / 1024;
    d.artwork[side].forEach(l => this.drawLayer(x, l, k)); return c;
  },
  render() {
    if (!this.cv || !S.current || S.view !== 'artwork') return;
    const x = this.ctx, d = S.current, W = 1024, p = this.ppi;
    x.clearRect(0, 0, W, W);
    x.fillStyle = d.category === 'watch' ? '#1e2236' : d.garment.color; x.fillRect(0, 0, W, W);
    const dark = lum(x.fillStyle) > .5; x.strokeStyle = dark ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.07)'; x.lineWidth = 1;
    for (let i = 1; i < 14; i++) { x.beginPath(); x.moveTo(i * p, 0); x.lineTo(i * p, W); x.moveTo(0, i * p); x.lineTo(W, i * p); x.stroke(); }
    x.strokeStyle = dark ? 'rgba(0,0,0,.22)' : 'rgba(255,255,255,.18)'; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(W / 2, 0); x.lineTo(W / 2, W); x.stroke(); x.setLineDash([]);
    x.font = '500 13px "JetBrains Mono"'; x.fillStyle = dark ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.3)'; x.letterSpacing = '1px'; x.textAlign = 'left'; x.fillText('CF', W / 2 + 6, 18);
    this.L.forEach(l => this.drawLayer(x, l));
    const s = this.L.find(l => l.id === this.sel);
    if (s) {
      x.save(); x.translate(s.x, s.y); x.rotate(s.rot * Math.PI / 180);
      x.strokeStyle = '#B98A4A'; x.lineWidth = 2; x.setLineDash([8, 5]); x.strokeRect(-s.w / 2, -s.h / 2, s.w, s.h); x.setLineDash([]);
      x.fillStyle = '#B98A4A'; x.fillRect(s.w / 2 - 9, s.h / 2 - 9, 18, 18);
      x.beginPath(); x.moveTo(0, -s.h / 2); x.lineTo(0, -s.h / 2 - 38); x.stroke(); x.beginPath(); x.arc(0, -s.h / 2 - 46, 10, 0, Math.PI * 2); x.fill();
      x.restore();
      x.font = '500 14px "JetBrains Mono"'; x.fillStyle = '#B98A4A'; x.textAlign = 'left';
      x.fillText(`${frac(s.w / this.ppi * d.place[this.side].s)}" × ${frac(s.h / this.ppi * d.place[this.side].s)}"`, 12, W - 14);
    }
  },
  /* ---------- interaction ---------- */
  pt(e) { const r = this.cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * 1024 / r.width, y: (e.clientY - r.top) * 1024 / r.height }; },
  local(l, p) { const a = -l.rot * Math.PI / 180, dx = p.x - l.x, dy = p.y - l.y; return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }; },
  down(e) {
    const p = this.pt(e), s = this.L.find(l => l.id === this.sel);
    this.cv.setPointerCapture(e.pointerId);
    if (s) {
      const q = this.local(s, p);
      if (Math.hypot(q.x - s.w / 2, q.y - s.h / 2) < 22) { this.snapshot(); this.drag = { mode: 'scale', l: s, d0: Math.hypot(q.x, q.y), w0: s.w, h0: s.h, size0: s.size }; return; }
      if (Math.hypot(q.x, q.y + s.h / 2 + 46) < 20) { this.snapshot(); this.drag = { mode: 'rot', l: s }; return; }
    }
    const hit = [...this.L].reverse().find(l => { if (l.hidden || l.locked) return false; const q = this.local(l, p); return Math.abs(q.x) <= l.w / 2 && Math.abs(q.y) <= l.h / 2; });
    this.sel = hit?.id || null;
    if (hit) { this.snapshot(); this.drag = { mode: 'move', l: hit, ox: p.x - hit.x, oy: p.y - hit.y }; }
    this.render(); this.panels();
  },
  move(e) {
    const p = this.pt(e), D = this.drag;
    if (!D) { const s = this.L.find(l => l.id === this.sel); let cur = 'default'; if (s) { const q = this.local(s, p); if (Math.hypot(q.x - s.w / 2, q.y - s.h / 2) < 22) cur = 'nwse-resize'; else if (Math.hypot(q.x, q.y + s.h / 2 + 46) < 20) cur = 'grab'; else if (Math.abs(q.x) <= s.w / 2 && Math.abs(q.y) <= s.h / 2) cur = 'move'; } this.cv.style.cursor = cur; return; }
    const l = D.l;
    if (D.mode === 'move') { let nx = p.x - D.ox; if (Math.abs(nx - 512) < 8) nx = 512; l.x = Math.round(nx); l.y = Math.round(p.y - D.oy); }
    if (D.mode === 'scale') { const q = this.local(l, p), f = Math.max(.05, Math.hypot(q.x, q.y) / D.d0); if (l.type === 'text') l.size = Math.max(6, Math.round(D.size0 * f)); else { l.w = D.w0 * f; l.h = D.h0 * f; } }
    if (D.mode === 'rot') { let a = Math.atan2(p.y - l.y, p.x - l.x) * 180 / Math.PI + 90; if (e.shiftKey) a = Math.round(a / 15) * 15; l.rot = Math.round(((a + 540) % 360) - 180); }
    this.render(); this.propsLive();
  },
  up() { if (this.drag) { this.drag = null; this.changed(); } },
  add(l) {
    this.snapshot(); const base = { id: uid('l'), x: 512, y: 380, rot: 0, opacity: 1, hidden: false, locked: false };
    const L = { ...base, ...l }; this.L.push(L); this.sel = L.id; this.changed(true);
  },
  async addImage(dataUrl, name = 'Image') {
    const id = await Assets.put(dataUrl, name); const img = await loadImg(dataUrl); Assets.imgs.set(id, img);
    const f = Math.min(620 / img.naturalWidth, 620 / img.naturalHeight, 1.6);
    this.add({ type: 'image', name, asset: id, w: img.naturalWidth * f, h: img.naturalHeight * f });
  },
  del() { if (!this.sel) return; this.snapshot(); S.current.artwork[this.side] = this.L.filter(l => l.id !== this.sel); this.sel = null; this.changed(true); },
  /* ---------- panels ---------- */
  panels() {
    const d = S.current;
    $('#artLeft').innerHTML = `<div class="sec"><h4><em>A</em>Add to ${this.side}</h4>
      <div class="grid2"><button class="btn" data-add="image">Image</button><button class="btn" data-add="text">Text</button><button class="btn" data-add="mark">DPP mark</button><button class="btn" data-add="rect">Block</button></div>
      <button class="btn block" style="margin-top:8px" data-add="ellipse">Circle / badge</button>
      <p class="hint" style="margin-top:10px">Paste an image with Ctrl+V to drop it on the canvas. Lift graphics from photos in Capture.</p></div>
      <div class="sec"><h4><em>B</em>Quick lockups</h4>
        <button class="btn block" data-lock="stack">DON'T / POSTPONE / PASSION stack</button>
        <button class="btn block" style="margin-top:6px" data-lock="badge">Numbered drop badge</button>
        <button class="btn block" style="margin-top:6px" data-lock="blueprint">Blueprint back hit</button></div>
      <div class="sec"><h4><em>C</em>Library images</h4><div class="grid3" id="artAssets"><span class="hint">Loading…</span></div></div>`;
    DB.all('assets').then(all => { const el = $('#artAssets'); if (!el) return; const list = all.sort((a, b) => b.created - a.created).slice(0, 18); el.innerHTML = list.length ? list.map(a => `<button data-asset="${a.id}" title="${esc(a.name)}" style="aspect-ratio:1;border:1px solid var(--line);border-radius:3px;background:#1e2236 url('${a.data}') center/contain no-repeat"></button>`).join('') : '<span class="hint">Nothing yet.</span>'; });
    this.props();
  },
  props() {
    const R = $('#artRight'), s = this.L.find(l => l.id === this.sel);
    let h = `<div class="sec"><h4><em>D</em>Properties</h4>`;
    if (!s) h += `<p class="hint">Select a layer. Drag to move, corner to scale, top handle to rotate (Shift snaps 15°). Arrows nudge, Delete removes.</p>`;
    else {
      const P = S.current.place[this.side].s;
      h += `<div class="grid2"><div class="fld"><label>X (in from CF)</label><input class="in mono" data-lp="x" type="number" step=".125" value="${((s.x - 512) / this.ppi * P).toFixed(3)}"></div><div class="fld"><label>Y (in from zone top)</label><input class="in mono" data-lp="y" type="number" step=".125" value="${(s.y / this.ppi * P).toFixed(3)}"></div></div>
      <div class="grid2" style="margin-top:10px"><div class="fld"><label>Rotate °</label><input class="in mono" data-lp="rot" type="number" value="${s.rot}"></div><div class="fld"><label>Opacity</label><input class="in mono" data-lp="opacity" type="number" step=".05" min="0" max="1" value="${s.opacity}"></div></div>`;
      if (s.type !== 'text') h += `<div class="grid2" style="margin-top:10px"><div class="fld"><label>W (in)</label><input class="in mono" data-lp="w" type="number" step=".125" value="${(s.w / this.ppi * P).toFixed(3)}"></div><div class="fld"><label>H (in)</label><input class="in mono" data-lp="h" type="number" step=".125" value="${(s.h / this.ppi * P).toFixed(3)}"></div></div>`;
      if (s.type === 'text') h += `<div class="fld" style="margin-top:10px"><label>Text</label><textarea class="in" data-lp="text" rows="3">${esc(s.text)}</textarea></div>
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Font</label><select class="in" data-lp="font">${Fonts.options(S.current, s.font)}</select></div>
        <div class="fld"><label>Weight</label><select class="in" data-lp="weight">${[300, 400, 500, 600, 700, 800, 900].map(w => `<option ${w == s.weight ? 'selected' : ''}>${w}</option>`).join('')}</select></div></div>
        <div class="grid3" style="margin-top:10px"><div class="fld"><label>Size</label><input class="in mono" data-lp="size" type="number" value="${s.size}"></div><div class="fld"><label>Track</label><input class="in mono" data-lp="track" type="number" value="${s.track}"></div><div class="fld"><label>Leading</label><input class="in mono" data-lp="lh" type="number" step=".05" value="${s.lh || 1.05}"></div></div>
        <div class="fld" style="margin-top:10px"><label>Width</label><div class="seg" data-lpseg="stretch">${[['condensed', 'Cond.'], ['normal', 'Normal'], ['expanded', 'Expanded']].map(([v, l]) => `<button data-v="${v}" class="${(s.stretch || 'normal') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Outline px</label><input class="in mono" data-lp="outline" type="number" min="0" value="${s.outline || 0}"></div><div class="fld"><label>Outline color</label><input type="color" data-lp="outlineColor" value="${s.outlineColor || '#000000'}"></div></div>`;
      if (s.type === 'text' || s.type === 'mark') h += `<div class="fld" style="margin-top:10px"><label>Ink color</label><div class="row"><input type="color" data-lp="color" value="${s.color}"><span class="mono">${s.color}</span></div><div class="swatches">${SWATCHES.map(([n, x]) => `<button title="${n}" data-lpsw="color" data-hexv="${x}" style="background:${x}"></button>`).join('')}</div></div>`;
      if (s.type === 'shape') h += `<div class="grid3" style="margin-top:10px"><div class="fld"><label>Fill</label><input type="color" data-lp="fill" value="${s.fill === 'none' ? '#000000' : s.fill}"></div><div class="fld"><label>Stroke</label><input type="color" data-lp="stroke" value="${s.stroke}"></div><div class="fld"><label>Stroke px</label><input class="in mono" data-lp="sw" type="number" min="0" value="${s.sw}"></div></div><button class="btn sm" style="margin-top:8px" data-nofill>${s.fill === 'none' ? 'Add fill' : 'No fill'}</button>`;
      h += `<div class="grid3" style="margin-top:14px"><button class="btn sm" data-la="center">Center</button><button class="btn sm" data-la="dup">Duplicate</button><button class="btn sm danger" data-la="del">Delete</button></div>`;
    }
    h += `</div><div class="sec"><h4><em>E</em>Layers<span class="r cap">top first</span></h4><div class="layers">${[...this.L].reverse().map(l => `<div class="layer ${l.id === this.sel ? 'on' : ''} ${l.hidden ? 'off' : ''}" data-lid="${l.id}"><span class="ty">${l.type === 'shape' ? l.shape.slice(0, 4) : l.type}</span><span class="nm">${esc(l.type === 'text' ? l.text.replace(/\n/g, ' / ') : l.name || l.type)}</span><button data-lact="up" title="Bring forward">↑</button><button data-lact="down" title="Send back">↓</button><button data-lact="vis" title="Show / hide">${l.hidden ? 'show' : 'hide'}</button></div>`).join('') || '<p class="hint">Empty. Add a layer.</p>'}</div></div>`;
    R.innerHTML = h;
  },
  propsLive() {
    const s = this.L.find(l => l.id === this.sel); if (!s) return; const P = S.current.place[this.side].s, R = $('#artRight');
    const set = (k, v) => { const el = $(`[data-lp="${k}"]`, R); if (el && document.activeElement !== el) el.value = v; };
    set('x', ((s.x - 512) / this.ppi * P).toFixed(3)); set('y', (s.y / this.ppi * P).toFixed(3)); set('rot', s.rot); set('size', s.size);
    set('w', (s.w / this.ppi * P).toFixed(3)); set('h', (s.h / this.ppi * P).toFixed(3));
  },
  thumbsDirty() { this.thumbCache.clear(); },
};
// artwork panel events
document.addEventListener('click', async e => {
  if (!e.target.closest('#view-artwork')) return;
  const A = Art, t = e.target, d = S.current; if (!d) return;
  const add = t.closest('[data-add]')?.dataset.add;
  if (add === 'image') { pickImage(url => A.addImage(url, 'Upload')); return; }
  if (add === 'text') A.add({ type: 'text', text: "DON'T POSTPONE\nPASSION", font: 'Archivo', weight: 900, stretch: 'expanded', size: 74, track: 2, lh: 1, color: lum(d.garment.color) > .5 ? '#14172B' : '#EEF1F9', w: 400, h: 160, outline: 0, outlineColor: '#000000' });
  if (add === 'mark') A.add({ type: 'mark', name: 'DPP mark', w: 360, h: 360 / Mark.aspect, color: lum(d.garment.color) > .5 ? '#14172B' : '#EEF1F9' });
  if (add === 'rect' || add === 'ellipse') A.add({ type: 'shape', shape: add, name: add === 'rect' ? 'Block' : 'Circle', w: 300, h: add === 'rect' ? 120 : 300, fill: '#B98A4A', stroke: '#14172B', sw: 0 });
  const lock = t.closest('[data-lock]')?.dataset.lock;
  if (lock) {
    const ink = lum(d.garment.color) > .5 ? '#14172B' : '#EEF1F9';
    if (lock === 'stack') ["DON'T", 'POSTPONE', 'PASSION'].forEach((w, i) => A.add({ type: 'text', text: w, font: 'Archivo', weight: 900, stretch: 'expanded', size: 96, track: 0, lh: 1, color: i === 2 ? '#B98A4A' : ink, y: 260 + i * 100, w: 500, h: 100, outline: 0, outlineColor: '#000000' }));
    if (lock === 'badge') { A.add({ type: 'shape', shape: 'ellipse', name: 'Badge ring', w: 300, h: 300, fill: 'none', stroke: ink, sw: 6, y: 300 }); A.add({ type: 'mark', name: 'DPP mark', w: 140, h: 140 / Mark.aspect, color: ink, y: 268 }); A.add({ type: 'text', text: 'DROP 001 · N° 001/150', font: 'JetBrains Mono', weight: 600, size: 16, track: 3, lh: 1, color: ink, y: 352, w: 220, h: 30, outline: 0, outlineColor: '#000000' }); }
    if (lock === 'blueprint') { A.add({ type: 'mark', name: 'DPP mark', w: 560, h: 560 / Mark.aspect, color: ink, y: 360 }); A.add({ type: 'text', text: 'BLUEPRINT — FIG. 01', font: 'JetBrains Mono', weight: 500, size: 26, track: 8, lh: 1, color: ink, y: 600, w: 400, h: 40, outline: 0, outlineColor: '#000000' }); A.add({ type: 'text', text: "DON'T POSTPONE PASSION", font: 'Archivo', weight: 800, stretch: 'expanded', size: 46, track: 6, lh: 1, color: ink, y: 660, w: 600, h: 50, outline: 0, outlineColor: '#000000' }); }
  }
  const as = t.closest('[data-asset]')?.dataset.asset;
  if (as) { const src = await Assets.get(as); const img = await loadImg(src); Assets.imgs.set(as, img); const f = Math.min(620 / img.naturalWidth, 620 / img.naturalHeight, 1.6); A.add({ type: 'image', name: 'Library image', asset: as, w: img.naturalWidth * f, h: img.naturalHeight * f }); }
  const lr = t.closest('[data-lid]');
  if (lr) {
    const act = t.closest('[data-lact]')?.dataset.lact, L = A.L, i = L.findIndex(l => l.id === lr.dataset.lid);
    if (!act) { A.sel = lr.dataset.lid; A.render(); A.props(); return; }
    A.snapshot();
    if (act === 'vis') L[i].hidden = !L[i].hidden;
    if (act === 'up' && i < L.length - 1) [L[i], L[i + 1]] = [L[i + 1], L[i]];
    if (act === 'down' && i > 0) [L[i], L[i - 1]] = [L[i - 1], L[i]];
    A.changed(true); return;
  }
  const la = t.closest('[data-la]')?.dataset.la, s = A.L.find(l => l.id === A.sel);
  if (la && s) { if (la === 'del') return A.del(); A.snapshot(); if (la === 'center') s.x = 512; if (la === 'dup') { const c = { ...structuredClone(s), id: uid('l'), x: s.x + 30, y: s.y + 30 }; A.L.push(c); A.sel = c.id; } A.changed(true); }
  const sw = t.closest('[data-lpsw]'); if (sw && s) { A.snapshot(); s[sw.dataset.lpsw] = sw.dataset.hexv; A.changed(true); }
  const sg = t.closest('[data-lpseg] button'); if (sg && s) { A.snapshot(); s[sg.parentElement.dataset.lpseg] = sg.dataset.v; A.changed(true); }
  if (t.closest('[data-nofill]') && s) { A.snapshot(); s.fill = s.fill === 'none' ? '#B98A4A' : 'none'; A.changed(true); }
});
let lpSnap = false;
document.addEventListener('input', e => {
  const el = e.target.closest('[data-lp]'); if (!el || !S.current) return;
  const A = Art, s = A.L.find(l => l.id === A.sel); if (!s) return;
  if (!lpSnap) { A.snapshot(); lpSnap = true; setTimeout(() => lpSnap = false, 800); }
  const k = el.dataset.lp, P = S.current.place[A.side].s; let v = el.value;
  if (k === 'font' && v === '__upload') { el.value = s.font; Fonts.upload(S.current).then(name => { if (!name) return; s.font = name; touch(); A.thumbCache.delete(S.current.id + A.side); A.render(); A.props(); }); return; }
  if (el.type === 'number') v = num(v);
  if (k === 'x') v = 512 + v / P * A.ppi; if (k === 'y') v = v / P * A.ppi;
  if (k === 'w' || k === 'h') v = Math.max(4, v / P * A.ppi);
  s[k] = v; if (k === 'font' || k === 'weight') document.fonts.load(`${s.weight} 40px "${s.font}"`).then(() => A.render());
  touch(); A.thumbCache.delete(S.current.id + A.side); A.render();
  if (el.type === 'color') { const sp = el.parentElement.querySelector('.mono'); if (sp) sp.textContent = v; }
});

/* =========================================================================
   12. Capture — photo/screenshot → cutout, palette, blank, AI read
   ========================================================================= */
const Capture = {
  src: null, W: 0, H: 0, mask: null, tol: 38, mode: 'erase', crop: null, palette: [], ai: null, srcURL: null,
  show() { this.panels(); if (this.src) this.render(); },
  async load(dataUrl) {
    const img = await loadImg(dataUrl), max = 1100, f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    this.W = Math.round(img.naturalWidth * f); this.H = Math.round(img.naturalHeight * f);
    const c = document.createElement('canvas'); c.width = this.W; c.height = this.H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, this.W, this.H);
    this.src = c; this.pix = x.getImageData(0, 0, this.W, this.H).data; this.srcURL = dataUrl;
    this.mask = new Uint8ClampedArray(this.W * this.H).fill(255); this.crop = null; this.ai = null;
    const cv = $('#capCanvas'); cv.width = this.W; cv.height = this.H;
    $('#capDrop').classList.add('hidden'); $('#capWrap').classList.remove('hidden');
    this.autoCut(); this.panels();
  },
  dist(i, r, g, b) { const p = this.pix; const dr = p[i] - r, dg = p[i + 1] - g, db = p[i + 2] - b; return Math.sqrt(dr * dr * .3 + dg * dg * .59 + db * db * .11) * 1.7; },
  autoCut() {
    // flood fill from the border through pixels close to any sampled border color
    const { W, H, pix } = this, seeds = [];
    for (let i = 0; i < W; i += 4) seeds.push(i, (H - 1) * W + i); for (let j = 0; j < H; j += 4) seeds.push(j * W, j * W + W - 1);
    const refs = kmeans(seeds.map(s => [pix[s * 4], pix[s * 4 + 1], pix[s * 4 + 2]]), 3, 6).map(c => c.c);
    this.mask.fill(255);
    const near = i => refs.some(([r, g, b]) => this.dist(i * 4, r, g, b) < this.tol);
    this.flood(seeds.filter(near), near); this.cleanup(); this.analyze(); this.render();
  },
  flood(starts, test) {
    const { W, H, mask } = this, st = [...starts], seen = new Uint8Array(W * H);
    while (st.length) { const i = st.pop(); if (seen[i]) continue; seen[i] = 1; if (!test(i)) continue; mask[i] = 0; const x = i % W, y = (i / W) | 0; if (x > 0) st.push(i - 1); if (x < W - 1) st.push(i + 1); if (y > 0) st.push(i - W); if (y < H - 1) st.push(i + W); }
  },
  cleanup() { // soften the edge one pixel
    const { W, H, mask } = this, out = new Uint8ClampedArray(mask);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - W] || !mask[i + W])) out[i] = 150; }
    this.mask = out;
  },
  eraseAt(px, py) { const i = (py * this.W + px), r = this.pix[i * 4], g = this.pix[i * 4 + 1], b = this.pix[i * 4 + 2]; this.flood([i], j => this.mask[j] > 0 && this.dist(j * 4, r, g, b) < this.tol); this.cleanup(); this.analyze(); this.render(); },
  cutout(rect) {
    const r = rect || { x: 0, y: 0, w: this.W, h: this.H }, c = document.createElement('canvas'); c.width = r.w; c.height = r.h;
    const x = c.getContext('2d'), im = x.createImageData(r.w, r.h);
    for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) { const s = ((r.y + j) * this.W + r.x + i), o = (j * r.w + i) * 4; im.data[o] = this.pix[s * 4]; im.data[o + 1] = this.pix[s * 4 + 1]; im.data[o + 2] = this.pix[s * 4 + 2]; im.data[o + 3] = this.mask[s]; }
    x.putImageData(im, 0, 0); return trimCanvas(c);
  },
  analyze() {
    const px = []; const { W, H, mask, pix } = this, step = Math.max(1, Math.floor(Math.sqrt(W * H / 6000)));
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) { const i = y * W + x; if (mask[i] > 200) px.push([pix[i * 4], pix[i * 4 + 1], pix[i * 4 + 2]]); }
    const tot = px.length || 1; this.palette = px.length ? kmeans(px, 6, 10).filter(c => c.n / tot > .015).map(c => ({ hex: rgbToHex(...c.c), pct: c.n / tot })) : [];
  },
  render() {
    const cv = $('#capCanvas'), x = cv.getContext('2d'); x.clearRect(0, 0, this.W, this.H);
    const im = x.createImageData(this.W, this.H); for (let i = 0; i < this.W * this.H; i++) { im.data[i * 4] = this.pix[i * 4]; im.data[i * 4 + 1] = this.pix[i * 4 + 1]; im.data[i * 4 + 2] = this.pix[i * 4 + 2]; im.data[i * 4 + 3] = this.showOrig ? 255 : this.mask[i]; }
    x.putImageData(im, 0, 0);
    if (this.crop) { const c = this.crop; x.strokeStyle = '#B98A4A'; x.lineWidth = Math.max(2, this.W / 400); x.setLineDash([10, 6]); x.strokeRect(c.x, c.y, c.w, c.h); x.setLineDash([]); x.fillStyle = 'rgba(13,12,10,.45)'; x.fillRect(0, 0, this.W, c.y); x.fillRect(0, c.y + c.h, this.W, this.H - c.y - c.h); x.fillRect(0, c.y, c.x, c.h); x.fillRect(c.x + c.w, c.y, this.W - c.x - c.w, c.h); }
  },
  pt(e) { const r = $('#capCanvas').getBoundingClientRect(); return { x: clamp(Math.floor((e.clientX - r.left) * this.W / r.width), 0, this.W - 1), y: clamp(Math.floor((e.clientY - r.top) * this.H / r.height), 0, this.H - 1) }; },
  panels() {
    const L = $('#capLeft'), R = $('#capRight');
    L.innerHTML = `<div class="sec"><h4><em>A</em>Source</h4><button class="btn block" id="cPick">${this.src ? 'Replace image' : 'Choose image'}</button><p class="hint" style="margin-top:8px">Ctrl+V pastes a screenshot from anywhere in the studio.</p></div>
      ${this.src ? `<div class="sec"><h4><em>B</em>Cutout</h4>
        ${Panels.range('_tol', 'Background tolerance', this.tol, 6, 120, 1).replace('data-bind="_tol"', 'id="cTol"')}
        <button class="btn block" style="margin-top:10px" id="cAuto">Re-run auto cutout</button>
        <div class="fld" style="margin-top:12px"><label>Click mode</label><div class="seg" id="cMode"><button data-m="erase" class="${this.mode === 'erase' ? 'on' : ''}">Erase region</button><button data-m="crop" class="${this.mode === 'crop' ? 'on' : ''}">Crop graphic</button></div></div>
        <div class="grid2" style="margin-top:10px"><button class="btn sm" id="cReset">Restore all</button><button class="btn sm" id="cOrig">${this.showOrig ? 'Show cutout' : 'Show original'}</button></div>
        ${this.crop ? `<button class="btn sm block" style="margin-top:8px" id="cClearCrop">Clear crop (${this.crop.w}×${this.crop.h})</button>` : ''}
        <p class="hint" style="margin-top:10px">Erase: click any leftover background to remove it. Crop: drag a box around a chest graphic to lift just that.</p></div>` : ''}`;
    if (!this.src) { R.innerHTML = `<div class="sec"><h4><em>C</em>What this does</h4><p class="hint">1 — cuts the background.<br>2 — pulls the dominant colors.<br>3 — builds a 3D blank in the base color, or lifts the graphic onto the artwork canvas.<br>4 — optional: Claude reads the garment and drafts spec fields.</p></div>`; }
    else {
      const ai = this.ai, cur = S.current;
      R.innerHTML = `<div class="sec"><h4><em>C</em>Palette<span class="r cap">click = body color</span></h4>${this.palette.length ? `<div class="palette">${this.palette.map(p => `<button data-pal="${p.hex}"><i style="background:${p.hex}"></i><span>${p.hex.toUpperCase()} · ${Math.round(p.pct * 100)}%</span></button>`).join('')}</div>` : '<p class="hint">No foreground left — lower tolerance.</p>'}</div>
        <div class="sec"><h4><em>D</em>Build</h4>
          <div class="grid2">${Panels.select('_cat', 'Blank type', ai?.category && CATS[ai.category] ? ai.category : 'tee', Object.entries(CATS).filter(([k]) => k !== 'watch').map(([k, v]) => [k, v.label])).replace('data-bind="_cat"', 'id="cCat"')}
          ${Panels.select('_fit', 'Fit', FITS[ai?.fit] ? ai.fit : 'boxy', Object.entries(FITS).map(([k, v]) => [k, v.label])).replace('data-bind="_fit"', 'id="cFit"')}</div>
          <button class="btn primary block" style="margin-top:10px" id="cBlank">Create 3D blank from photo</button>
          <div class="grid2" style="margin-top:8px"><button class="btn" id="cArtF" ${cur && cur.category !== 'watch' ? '' : 'disabled'}>Graphic → front</button><button class="btn" id="cArtB" ${cur && cur.category !== 'watch' ? '' : 'disabled'}>Graphic → back</button></div>
          <div class="grid2" style="margin-top:8px"><button class="btn" id="cCw" ${cur ? '' : 'disabled'}>Palette → colorways</button><button class="btn" id="cRef" ${cur ? '' : 'disabled'}>Attach as reference</button></div>
          <p class="hint" style="margin-top:8px">${cur ? `Graphic, colorway and reference actions go to <b style="color:var(--bone)">${esc(cur.styleNo)}</b>.` : 'Open a design to send graphics, colorways or references to it.'}</p></div>
        <div class="sec"><h4><em>E</em>Claude read<span class="r cap">optional</span></h4>
          <button class="btn block" id="cAi">${this.aiBusy ? 'Reading…' : ai ? 'Re-analyze' : 'Analyze garment with Claude'}</button>
          ${ai ? this.aiHTML(ai) : `<p class="hint" style="margin-top:8px">Sends this image to the Claude API with your key from Settings. Returns silhouette, fit, colors, graphics and construction notes, then prefills the blank.</p>`}</div>`;
    }
    this.bind();
  },
  aiHTML(a) {
    const li = arr => `<ul>${(arr || []).map(x => `<li>${esc(typeof x === 'string' ? x : `${x.placement}: ${x.description} (${x.technique_guess})`)}</li>`).join('')}</ul>`;
    return `<dl class="ai-out" style="margin-top:10px"><dt>Read as</dt><dd>${esc(a.name_suggestion)} — ${esc(a.category)}, ${esc(a.fit)}</dd>
      <dt>Neckline / sleeve</dt><dd>${esc(a.neckline)} · ${esc(a.sleeve)}</dd><dt>Fabric guess</dt><dd>${esc(a.fabric_guess)}</dd>
      <dt>Colors</dt><dd>${[a.base_color_hex, ...(a.secondary_colors_hex || [])].map(h => `<span class="tp-sw" style="background:${esc(h)}"></span>`).join('')}</dd>
      <dt>Features</dt><dd>${li(a.features)}</dd><dt>Graphics</dt><dd>${li(a.graphics)}</dd><dt>Construction</dt><dd>${li(a.construction_notes)}</dd></dl>`;
  },
  bind() {
    const on = (id, fn) => { const el = $('#' + id); if (el) el.onclick = fn; };
    on('cPick', () => pickImage(u => this.load(u)));
    const tol = $('#cTol'); if (tol) tol.oninput = e => { this.tol = num(e.target.value); e.target.closest('.fld').querySelector('b').textContent = this.tol; };
    if (tol) tol.onchange = () => this.autoCut();
    on('cAuto', () => this.autoCut());
    $$('#cMode button').forEach(b => b.onclick = () => { this.mode = b.dataset.m; this.panels(); });
    on('cReset', () => { this.mask.fill(255); this.analyze(); this.render(); this.panels(); });
    on('cOrig', () => { this.showOrig = !this.showOrig; this.render(); this.panels(); });
    on('cClearCrop', () => { this.crop = null; this.render(); this.panels(); });
    $$('[data-pal]').forEach(b => b.onclick = () => { if (S.current && S.current.category !== 'watch') { S.current.garment.color = b.dataset.pal; touch(); toast('Body color set on ' + S.current.styleNo); } else toast('Open a garment design first', true); });
    on('cBlank', () => this.makeBlank());
    on('cArtF', () => this.toArt('front')); on('cArtB', () => this.toArt('back'));
    on('cCw', () => { const d = S.current; this.palette.slice(0, 4).forEach((p, i) => d.colorways.push(row({ name: 'Capture ' + (i + 1), hex: p.hex, pantone: '', notes: `${Math.round(p.pct * 100)}% of reference` }))); touch(); toast(`${Math.min(4, this.palette.length)} colorways added to ${d.styleNo}`); });
    on('cRef', async () => { const id = await Assets.put(this.srcURL, 'Reference'); S.current.refs.push(id); touch(); toast('Reference attached to ' + S.current.styleNo); });
    on('cAi', () => this.runAI());
  },
  async makeBlank() {
    const cat = $('#cCat').value, fit = $('#cFit').value, ai = this.ai, base = ai?.base_color_hex && /^#[0-9a-f]{6}$/i.test(ai.base_color_hex) ? ai.base_color_hex : this.palette[0]?.hex || '#E9E3D6';
    const ref = await Assets.put(this.srcURL, 'Reference');
    const d = newDesign(cat, ai?.name_suggestion || 'Capture — ' + CATS[cat].label);
    Object.assign(d.garment, { color: base, trim: base, stitch: base, fit });
    if (ai) { d.notes = [`Read from reference (Claude): ${ai.neckline}; ${ai.sleeve}; ${ai.fabric_guess}.`, 'Features: ' + (ai.features || []).join(', '), 'Graphics: ' + (ai.graphics || []).map(g => `${g.placement} — ${g.description} (${g.technique_guess})`).join('; ')].join('\n'); if (ai.construction_notes?.length) d.construction.push(...ai.construction_notes.map(n => row({ area: 'From reference', method: n, spi: '', notes: 'Verify on sample' }))); }
    d.colorways = this.palette.slice(0, 3).map((p, i) => row({ name: i ? 'Alt ' + i : 'Main', hex: p.hex, pantone: '', notes: '' }));
    if (!d.colorways.length) d.colorways = [row({ name: 'Main', hex: base, pantone: '', notes: '' })];
    d.refs = [ref]; S.designs.push(d); await DB.put('designs', d);
    toast('Blank built: ' + d.styleNo); openDesign(d.id, 'studio');
  },
  async toArt(side) {
    const c = this.cutout(this.crop); if (!c) return toast('Nothing left in the cutout', true);
    Art.side = side; await Art.addImage(c.toDataURL('image/png'), 'Lifted graphic'); go('artwork');
  },
  async runAI() {
    if (this.aiBusy) return;
    this.aiBusy = true; this.panels();
    try { this.ai = await analyzeWithClaude(downscaleURL(this.src, 1400)); toast('Claude read complete'); }
    catch (err) { toast(err.message || String(err), true); }
    this.aiBusy = false; this.panels();
  },
};
function kmeans(pts, k, iters) {
  if (!pts.length) return [];
  let cs = Array.from({ length: k }, (_, i) => pts[Math.floor(i * pts.length / k)].slice());
  let asg = new Array(pts.length).fill(0);
  for (let it = 0; it < iters; it++) {
    pts.forEach((p, i) => { let b = 0, bd = Infinity; cs.forEach((c, j) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; b = j; } }); asg[i] = b; });
    const sum = cs.map(() => [0, 0, 0, 0]); pts.forEach((p, i) => { const s = sum[asg[i]]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; });
    cs = cs.map((c, j) => sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c);
  }
  const n = cs.map((_, j) => asg.filter(a => a === j).length);
  return cs.map((c, j) => ({ c, n: n[j] })).filter(x => x.n).sort((a, b) => b.n - a.n);
}
function trimCanvas(c) {
  const x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > 20) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null; const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, -x0, -y0); return o;
}
function downscaleURL(canvas, max) { const f = Math.min(1, max / Math.max(canvas.width, canvas.height)); const c = document.createElement('canvas'); c.width = Math.round(canvas.width * f); c.height = Math.round(canvas.height * f); c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .88); }
// capture canvas pointer: erase-click or drag crop
(() => {
  let start = null;
  document.addEventListener('pointerdown', e => { if (e.target.id !== 'capCanvas' || !Capture.src) return; const p = Capture.pt(e); if (Capture.mode === 'erase') { Capture.eraseAt(p.x, p.y); Capture.panels(); } else { start = p; e.target.setPointerCapture(e.pointerId); } });
  document.addEventListener('pointermove', e => { if (!start) return; const p = Capture.pt(e); Capture.crop = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x) + 1, h: Math.abs(p.y - start.y) + 1 }; Capture.render(); });
  document.addEventListener('pointerup', () => { if (!start) return; start = null; if (Capture.crop && (Capture.crop.w < 8 || Capture.crop.h < 8)) Capture.crop = null; Capture.panels(); });
})();

/* ---------- Claude vision read (optional; key stays on this device) ---------- */
const AI_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name_suggestion', 'category', 'base_color_hex', 'secondary_colors_hex', 'fit', 'neckline', 'sleeve', 'fabric_guess', 'features', 'graphics', 'construction_notes'],
  properties: {
    name_suggestion: { type: 'string' },
    category: { type: 'string', enum: ['tee', 'longsleeve', 'crewneck', 'hoodie', 'watch', 'other'] },
    base_color_hex: { type: 'string' }, secondary_colors_hex: { type: 'array', items: { type: 'string' } },
    fit: { type: 'string', enum: ['boxy', 'regular', 'oversized', 'n/a'] },
    neckline: { type: 'string' }, sleeve: { type: 'string' }, fabric_guess: { type: 'string' },
    features: { type: 'array', items: { type: 'string' } },
    graphics: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['placement', 'description', 'technique_guess'], properties: { placement: { type: 'string' }, description: { type: 'string' }, technique_guess: { type: 'string' } } } },
    construction_notes: { type: 'array', items: { type: 'string' } },
  },
};
async function analyzeWithClaude(dataUrl) {
  const key = Settings.get().apiKey;
  if (!key) throw new Error('Add an Anthropic API key in Settings to use the Claude read.');
  const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const [meta, data] = dataUrl.split(','), media_type = meta.slice(5, meta.indexOf(';'));
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5', max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: AI_SCHEMA } },
    system: 'You are the technical designer for DPP (Don\'t Postpone Passion), a streetwear brand. You read reference photos of garments or watches and describe them the way a tech pack needs: silhouette, fit, neckline, sleeve, fabric, trims, graphics with placement and likely print technique, and construction a factory would need to replicate it. Hex colors must be #RRGGBB of the actual garment color, not the background. Be specific and short.',
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type, data } }, { type: 'text', text: 'Read this reference for a DPP prototype.' }] }],
  });
  if (res.stop_reason === 'refusal') throw new Error('Claude declined to read this image.');
  const txt = res.content.find(b => b.type === 'text')?.text;
  if (!txt) throw new Error('No analysis returned (stop reason: ' + res.stop_reason + ').');
  return JSON.parse(txt);
}

/* =========================================================================
   12b. Spec-driven tech pack copy — the style description, the double-waist
   rows and the shell-fabric row are written from the 3D spec, so the pack
   never says one thing while the model shows another.
   ========================================================================= */
const hx = h => `${colorName(h)} (${String(h).toUpperCase()})`;
const SHELL_ROWS = ['Shell fabric', 'Body fabric', 'Shell', 'Body', 'Body yarn'];
const tagShell = bom => { const r = bom.find(x => SHELL_ROWS.includes(x.component)); if (r) r.auto = 'shell'; return bom; };
function presetLabels(cat) {
  if (cat === 'watch') return 'Dial: DPP mark at 12, edition N° at 6.\nCaseback: N° ___ / 150 and engraving text.\nCertificate card numbered to match caseback.';
  if (cat === 'pants' || cat === 'shorts') return 'Main label: woven DPP mark, inside centre back waistband, 1/4" below top edge.\nSize tab: woven loop label beside the main label.\nCare / content label: inside left side seam, at the pocket bag.\nHang tag: style no., size and barcode, strung through the left front belt loop (or drawcord eyelet).';
  if (cat === 'boxers') return 'Branding: jacquard elastic waistband carries the DPP wordmark.\nCare / content: heat-transfer print inside centre back. No sewn label.\nSize: printed with the care transfer and on the box sleeve.';
  if (cat === 'socks') return 'Branding: knit-in or embroidered, per the artwork page.\nSize and content: printed on the header card. No sewn label.\nPair numbers match the header card.';
  if (cat === 'scarf' || cat === 'balaclava') return 'Main label: woven DPP mark, folded loop label at the hem.\nCare / content label: sewn under the main label.\nHang tag: safety pin through the main label.';
  if (isBag(cat)) return 'Exterior: DPP mark per the artwork page.\nInterior: woven DPP label on the slip pocket.\nHang tag: strung on the handle or strap ring.';
  return 'Main label: woven DPP mark, centered back neck, 1/2" below seam.\nCare label: left side seam, 4" above hem.\nHang tag: drop name + unit number, attached via safety pin through main label.';
}
function presetPackaging(cat) {
  if (cat === 'watch') return 'Wood presentation box, foam insert, numbered certificate, 2 spare links, link tool. Outer mailer carton.';
  if (cat === 'pants' || cat === 'shorts') return 'Fold in thirds to 10" × 13", tissue interleaf, recycled polybag with size sticker. 20 units per master carton, sorted by size.';
  if (cat === 'boxers') return 'Recycled box sleeve, 1 or 3-pack, size on the end flap. 48 units per master carton, sorted by size.';
  if (cat === 'socks') return 'Paired on a header card. 120 pairs per master carton, sorted by size.';
  if (cat === 'scarf' || cat === 'balaclava') return 'Folded, header card, recycled polybag. 48 units per master carton.';
  if (isBag(cat)) return 'Stuffed with tissue to hold shape, hardware wrapped, cotton dust bag, individual carton.';
  return 'Fold to 9" × 12", tissue wrap, recycled polybag with size sticker. 24 units per master carton, sorted by size.';
}
// Shell-fabric BOM row follows the fabric picked in 3D Studio (only the row the preset created; edits to other rows stay)
function syncShell(d) {
  const r = d.category !== 'watch' && d.bom.find(x => x.auto === 'shell'), f = FABRICS[d.garment.fabric]; if (!r || !f) return false;
  const [name, weight] = f.label.split('·').map(s => s.trim()), mat = `${name} · ${f.comp}`, spec = f.gsm ? `${weight && !/gsm/.test(weight) ? weight + ' · ' : ''}${f.gsm} gsm, per colorway` : r.spec;
  if (r.material === mat && r.spec === spec) return false; r.material = mat; r.spec = spec; return true;
}
function wb2Phrase(g) {
  const w = wb2Spec(g), fab = w.pattern === 'solid' ? `${colorName(w.color)} cotton poplin` : `${colorName(g.plaid1)} and ${colorName(g.plaid2)} ${w.pattern} cotton poplin`;
  return w.style === 'boxer'
    ? `a built-in boxer layer showing ${frac(w.H)} in above the trouser waistband: ${fab} gathered into a ${colorName(w.elastic)} jacquard elastic band${w.text ? ` woven with "${w.text}" in ${colorName(w.ink)}` : ''}, small button fly at centre front`
    : `a second flat waistband in ${fab} stacked ${frac(w.H)} in above the main waistband, with its own centre-front button`;
}
function wb2Rows(d) {
  const g = d.garment, w = wb2Spec(g), find = c => d.pom.rows.find(r => r.code === c) || {}, W1 = num(find('W1').base) || 16, gW = num(find('W1').grade) || .5;
  const q = v => frac(v) + '"', U = h => String(h).toUpperCase(), pre = 'Double waist · ';
  const fab = { plaid: 'Yarn-dyed plaid poplin', gingham: 'Yarn-dyed gingham poplin', pinstripe: 'Yarn-dyed pinstripe poplin', solid: 'Piece-dyed poplin' }[w.pattern] || 'Poplin';
  const cols = w.pattern === 'solid' ? U(w.color) : `Ground ${U(g.plaid1)} · stripe ${U(g.plaid2)} · accent ${U(g.plaid3)}`;
  if (w.style === 'boxer') return {
    pom: [
      { key: 'WB2', code: 'WB2', desc: 'Double waist: total height above main waistband top edge, at side seam', tol: .125, base: w.H, grade: 0 },
      { key: 'WB3', code: 'WB3', desc: 'Double waist: elastic height', tol: .0625, base: w.E, grade: 0 },
      { key: 'WB4', code: 'WB4', desc: 'Double waist: woven yoke showing between main waistband and elastic, at side seam', tol: .125, base: w.reveal, grade: 0 },
      { key: 'WB5', code: 'WB5', desc: 'Double waist: elastic ½, relaxed', tol: .25, base: W1 - 1, grade: gW },
      { key: 'WB6', code: 'WB6', desc: 'Double waist: elastic ½, fully extended (minimum)', tol: .5, base: W1 + 3, grade: gW }],
    bom: [
      { key: 'yoke', component: pre + 'yoke', material: `${fab}, 100% cotton, 115–125 gsm`, supplier: '', spec: `${cols}. Cut on straight grain; match pattern across the CF fly`, qty: .25, uom: 'yd', cost: 0 },
      { key: 'elastic', component: pre + 'elastic', material: `Jacquard woven elastic, ${q(w.E)} wide, brushed soft back`, supplier: '', spec: `Ground ${U(w.elastic)}; knit-in ${w.text ? `"${w.text}" + ` : ''}DPP mark in ${U(w.ink)}. One repeat centred on CF, join at CB`, qty: +(((W1 - 1) * 2 + 1) / 36).toFixed(2), uom: 'yd', cost: 0 },
      { key: 'button', component: pre + 'fly button', material: '4-hole resin button, 20L (1/2")', supplier: '', spec: 'Bone / pearl. CF fly of yoke; 1 spare on the care label', qty: 2, uom: 'pc', cost: 0 },
      { key: 'fuse', component: pre + 'fusible', material: 'Woven fusible interlining, 30 gsm', supplier: '', spec: 'Fly placket, both sides', qty: .05, uom: 'yd', cost: 0 }],
    construction: [
      { key: 'c1', area: pre + 'yoke', method: 'Woven inner yoke in two halves, CF lapped fly (left over right as worn) with 1 button + buttonhole. Lower edge sandwiched between main waistband and waistband facing, all round', spi: '12', notes: `Shows ${q(w.reveal)} of yoke above the main waistband top edge at side seam; slightly more at CF where the trouser waist dips. No raw edges inside.` },
      { key: 'c2', area: pre + 'elastic', method: 'Jacquard elastic joined in the round at CB, set to the yoke top edge with 2-needle coverstitch; yoke eased evenly into the elastic, approx. 1.15 : 1', spi: '12', notes: 'Wordmark reads left to right as worn, one repeat centred on CF. Elastic recovers to WB5 after 5 home washes.' },
      { key: 'c3', area: pre + 'finish', method: 'Belt loops and closure stay on the main waistband. Woven main label moves to inside CB of the yoke', spi: '', notes: 'Inner layer lies flat and level after wash, no twisting. Approve on the fit sample before bulk.' }],
  };
  return {
    pom: [
      { key: 'WB2', code: 'WB2', desc: 'Double waist: second band height above main waistband top edge', tol: .125, base: w.H, grade: 0 },
      { key: 'WB5', code: 'WB5', desc: 'Double waist: second band ½, along top edge', tol: .25, base: W1 - .25, grade: gW }],
    bom: [
      { key: 'yoke', component: pre + 'second band', material: `${fab}, 100% cotton, 115–125 gsm`, supplier: '', spec: `${cols}. Cut on straight grain, pattern matched at CF`, qty: .25, uom: 'yd', cost: 0 },
      { key: 'fuse', component: pre + 'fusible', material: 'Woven fusible interlining, 60 gsm', supplier: '', spec: 'Full second band', qty: .25, uom: 'yd', cost: 0 },
      { key: 'button', component: pre + 'button', material: '4-hole button, 24L (5/8")', supplier: '', spec: 'CF of second band; 1 spare on the care label', qty: 2, uom: 'pc', cost: 0 }],
    construction: [
      { key: 'c1', area: pre + 'second band', method: 'Second waistband, fully fused, folded top edge with self facing. Set into the top seam of the main waistband; edge-stitched 1/16" at top and bottom', spi: '10', notes: `Finishes ${q(w.H)} above the main band. CF lapped closure (left over right as worn), 1 button + buttonhole.` },
      { key: 'c3', area: pre + 'finish', method: 'Belt loops stay on the main waistband only. Second band sits flush inside the main band, no gap at the side seams', spi: '', notes: 'Approve on the fit sample before bulk.' }],
  };
}
// Keeps the double-waist rows in POM / BOM / construction matched to the spec. Supplier and unit cost typed into
// those rows survive; everything else in them is regenerated. Returns true when anything changed.
function syncDoubleWaist(d) {
  if (!d?.pom?.rows || d.category === 'watch') return false;
  const on = (d.category === 'pants' || d.category === 'shorts') && d.garment.doubleWB === '1', want = on ? wb2Rows(d) : { pom: [], bom: [], construction: [] };
  let changed = false;
  const apply = (list, rows, anchor) => {
    const old = list.filter(r => r.auto === 'wb2');
    const next = rows.map(w => { const o = old.find(x => x.key === w.key); return { id: o?.id || uid('r'), auto: 'wb2', ...w, ...(o && 'supplier' in w ? { supplier: o.supplier, cost: o.cost } : {}) }; });
    if (JSON.stringify(old) === JSON.stringify(next)) return list;
    changed = true; const rest = list.filter(r => r.auto !== 'wb2'); let at = rest.reduce((a, r, i) => anchor(r) ? i + 1 : a, -1); if (at < 0) at = rest.length;
    return [...rest.slice(0, at), ...next, ...rest.slice(at)];
  };
  d.pom.rows = apply(d.pom.rows, want.pom, r => r.code === 'WB1');
  d.bom = apply(d.bom, want.bom, r => r.auto === 'shell' || SHELL_ROWS.includes(r.component));
  d.construction = apply(d.construction, want.construction, r => r.area === 'Waistband');
  d.construction.forEach(r => { if (r.notes === 'Double waistband: second band joined above main band, see WB2.') { r.notes = ''; changed = true; } }); // stale note from the first build
  return changed;
}
// Spec-driven rows for tops construction (auto: 'cs'). Same rules as the double waist: supplier + unit cost survive.
function pullSpec(T) { return { tab: `die-cast DPP tab pull, engraved '${T.pullText}'`, hourglass: 'die-cast DPP sideways-hourglass pull (flat supplied)', leather: `folded leather tab pull on a metal link, debossed '${T.pullText}', ${colorName(T.pullCol)} ${String(T.pullCol).toUpperCase()}`, cord: `braided cord pull with metal barrel tip, ${colorName(T.pullCol)} ${String(T.pullCol).toUpperCase()}`, ring: 'O-ring pull' }[T.pull] + `, ${ZIPS[T.zip].label.toLowerCase()} metal`; }
function csRows(d) {
  const g = d.garment, T = topSpec(d), U = h => String(h).toUpperCase(), q = v => frac(v) + '"', pom = [], bom = [], con = [];
  if (!isTop(d.category)) return { pom, bom, construction: con };
  const tf = TRIM_FABS[T.collarFab], cc = `${colorName(T.collarCol)} ${U(T.collarCol)}`;
  if (T.standH) pom.push({ key: 'CL1', code: 'CL1', desc: STAND_COLLARS.includes(T.collar) ? 'Collar stand height at CB, finished' : 'Collar stand height at CB', tol: .0625, base: T.standH, grade: 0 });
  if (T.collar === 'polo' || T.collar === 'rugby') pom.push({ key: 'CL2', code: 'CL2', desc: 'Collar point length, neck seam to point', tol: .125, base: T.collar === 'rugby' ? 3 : 2.75, grade: 0 }, { key: 'CL3', code: 'CL3', desc: 'Collar leaf width at CB', tol: .125, base: T.collar === 'rugby' ? 2.5 : 2.25, grade: 0 });
  if (T.placketLen) pom.push({ key: 'PL1', code: 'PL1', desc: 'Placket length from CF neck, finished', tol: .125, base: T.placketLen, grade: 0 }, { key: 'PL2', code: 'PL2', desc: 'Placket width, finished', tol: .0625, base: T.placketW, grade: 0 });
  if (T.jacket) pom.push({ key: 'FR1', code: 'FR1', desc: T.collar === 'bomber' ? 'CF zip length, collar top to bottom of waistband' : 'Snap placket length, neck seam to bottom of waistband', tol: .25, base: T.zipLen + (T.collar === 'bomber' ? T.standH : 0), grade: .5 }, ...(T.snaps ? [{ key: 'SN1', code: 'SN1', desc: `Snap spacing, centre to centre (${T.snaps} snaps)`, tol: .125, base: Math.round((T.zipLen - 1) / (T.snaps - 1) * 8) / 8, grade: .125 }] : []));
  if (T.fullZip) pom.push({ key: 'FZ1', code: 'FZ1', desc: 'CF zip length, neck seam to bottom of waistband', tol: .25, base: T.zipLen, grade: .5 });
  if (T.collar === 'qzip') pom.push({ key: 'QZ1', code: 'QZ1', desc: 'Zip opening from CF neck seam, finished', tol: .125, base: T.zipLen, grade: 0 });
  if (T.collar === 'vinsert') pom.push({ key: 'VI1', code: 'VI1', desc: 'V-insert depth from CF neck seam', tol: .125, base: 4.25, grade: 0 });
  if (T.collar === 'vneck') pom.push({ key: 'VN1', code: 'VN1', desc: 'V-neck depth, HPS line to V point (outer edge)', tol: .25, base: T.vDepth + 1.5, grade: .125 });
  if (T.raglan) pom.push({ key: 'RG1', code: 'RG1', desc: 'Raglan seam, neck to underarm (straight)', tol: .25, base: Math.round(((pomAt(d, 'E') || 10.25) * 1.3) * 8) / 8, grade: .375 });
  if (T.stripes) pom.push({ key: 'ST1', code: 'ST1', desc: `Sleeve stripes: ${T.stripes} × width, gap 1/2"`, tol: .0625, base: .75, grade: 0 });
  if (T.hoops) pom.push({ key: 'HP1', code: 'HP1', desc: 'Rugby hoop width (each band)', tol: .125, base: T.hoopW, grade: 0 });
  if (T.collar !== 'hood' && (T.collar !== 'crew' || T.collarCol.toLowerCase() !== g.color.toLowerCase() || T.collarFab !== 'rib1'))
    bom.push({ key: 'collar', component: T.collar === 'vinsert' ? 'Collar + V-insert' : 'Collar', material: tf.rib ? tf.comp : T.collarFab === 'twill' ? 'Woven cotton twill 8 oz, fused, sewn collar' : FABRICS[g.fabric]?.label + ' (self)', supplier: '', spec: `${T.shirt ? 'Point collar on a stand' : collarLabel(T.collar)} · ${cc}`, qty: T.collarFab === 'flatknit' ? 1 : .1, uom: T.collarFab === 'flatknit' ? 'pc' : 'yd', cost: 0 });
    if (T.tip) bom.push({ key: 'tipping', component: 'Tipping yarn', material: 'Cotton yarn, dyed to match, knitted into the rib', supplier: '', spec: `${T.tip === 2 ? 'Two 3/16" stripes, 1/4" apart' : 'One 5/16" stripe'}, centred in collar, cuff and hem rib · ${T.tipCol.toUpperCase()}`, qty: 1, uom: 'set', cost: 0 });
  if (T.placketLen) {
    bom.push({ key: 'placket', component: 'Placket', material: T.collar === 'rugby' ? 'Woven cotton twill 8 oz' : 'Self fabric', supplier: '', spec: `${q(T.placketW)} × ${q(T.placketLen)} · ${colorName(T.placketCol)} ${U(T.placketCol)}`, qty: .05, uom: 'yd', cost: 0 });
    bom.push({ key: 'fuse', component: 'Placket interlining', material: 'Woven fusible, 30 gsm', supplier: '', spec: 'Both placket sides', qty: .05, uom: 'yd', cost: 0 });
    bom.push({ key: 'btn', component: 'Buttons', material: T.shirt ? 'Horn-look resin button, 18L, 4-hole' : T.collar === 'rugby' ? 'Rubber rugby button, 24L, 2-hole' : T.collar === 'polo' ? 'Resin button, 18L, 4-hole' : 'Resin button, 16L, 4-hole', supplier: '', spec: `${U(T.btn)} · ${T.buttons} + 1 spare`, qty: T.buttons + 1, uom: 'pc', cost: 0 });
  }
  if (T.collar === 'bomber') bom.push({ key: 'zip', component: 'Zipper', material: `#5 metal, separating (open end), ${ZIPS[T.zip].label.toLowerCase()} teeth, auto-lock slider`, supplier: '', spec: `Ref. YKK 5MR or equal · ${q(T.zipLen + T.standH)} chain · ${pullSpec(T)}`, qty: 1, uom: 'pc', cost: 0 });
  if (T.fullZip) bom.push({ key: 'zip', component: 'Zipper', material: `#5 metal, separating (open end), ${ZIPS[T.zip].label.toLowerCase()} teeth, auto-lock slider`, supplier: '', spec: `Ref. YKK 5MR or equal · ${q(T.zipLen)} chain · ${pullSpec(T)}`, qty: 1, uom: 'pc', cost: 0 });
  if (T.snaps) bom.push({ key: 'snaps', component: 'Snaps', material: `Ring-prong snap set, 15 mm domed cap, brass, ${ZIPS[T.zip].label.toLowerCase()} finish`, supplier: '', spec: `Cap + socket + stud + post · ${T.snaps} + 1 spare · DPP mark stamped on the cap`, qty: T.snaps + 1, uom: 'set', cost: 0 });
  if (T.collar === 'qzip') bom.push({ key: 'zip', component: 'Zipper', material: `#5 metal, closed end, ${ZIPS[T.zip].label.toLowerCase()} teeth + slider`, supplier: '', spec: `${q(T.zipLen + T.standH)} chain · auto-lock slider · ${pullSpec(T)}`, qty: 1, uom: 'pc', cost: 0 });
  if (T.sleeveFab !== g.fabric) bom.push({ key: 'sleeve', component: 'Sleeve fabric', material: `${FABRICS[T.sleeveFab].label} · ${FABRICS[T.sleeveFab].comp}`, supplier: '', spec: `Sleeves only · ${colorName(sleeveHex(g))} ${U(sleeveHex(g))}`, qty: .5, uom: 'yd', cost: 0 });
  if (T.stripes) bom.push({ key: 'stripe', component: 'Sleeve stripes', material: 'Contrast knit, cut and sewn (or knit-in on a full-fashioned sleeve)', supplier: '', spec: `${T.stripes} × 3/4" · ${colorName(T.stripeCol)} ${U(T.stripeCol)} · ${T.stripePos === 'elbow' ? 'at the elbow' : 'above the cuff'}`, qty: .1, uom: 'yd', cost: 0 });
  if (T.hoops) bom.push({ key: 'hoops', component: 'Hoop stripe', material: 'Yarn-dyed stripe in the body fabric (preferred) or cut-and-sewn bands', supplier: '', spec: `${q(T.hoopW)} hoops · ${colorName(g.color)} / ${colorName(T.hoopCol)} ${U(T.hoopCol)} · ${T.hoops === 'all' ? 'body + sleeves' : 'body only'}`, qty: 0, uom: 'yd', cost: 0 });
  const cm = {
    crew: `1×1 rib crew neck attached 4-thread overlock, coverstitch topstitch 1/4"${T.vStitch ? ' · V-stitch: 1×1 rib triangle 1 1/8" wide × 1 1/4" deep set under CF neck, twin-needle topstitched' : ''}${T.collarCol.toLowerCase() !== g.color.toLowerCase() ? ` · contrast rib ${cc} (ringer)` : ''}`,
    mock: `Mock neck: ${tf.label.toLowerCase()} folded double to ${q(T.standH)}, attached 4-thread overlock, coverstitch at the seam`,
    qzip: `Stand collar ${q(T.standH)} in ${tf.label.toLowerCase()}, faced; #5 zip set from collar top to ${q(T.zipLen)} below CF neck, edge-stitched, zip garage at top`,
    polo: T.shirt ? 'Point collar on a separate stand, fused, edge-stitched 1/8"; removable collar stays optional' : `Flat-knit polo collar on a ${q(T.standH)} stand, set between the placket fronts; neck seam taped and covered`,
    rugby: 'Woven twill rugby collar, sewn and turned, set on a 1" stand; twill neck tape inside',
    henley: '1×1 rib crew band; henley placket set below it, see Placket',
    vinsert: `Jersey V-insert in ${cc}, set into a 4 1/4" V at CF, rib band round the neck`,
    varsity: `Knitted 2×2 rib stand collar ${q(T.standH)}, knitted to shape${T.tip ? ` with ${T.tip === 2 ? 'two' : 'one'} tipping stripe${T.tip === 2 ? 's' : ''}` : ''}; ends finish at the CF placket edges; ${T.snaps} snaps CF`,
    bomber: `Knitted 2×2 rib stand collar ${q(T.standH)}, knitted to shape; #5 separating zip set from collar top to hem, zip garage at the top`,
  }[T.collar];
  if (T.fullZip) con.push({ key: 'frontzip', area: 'Front zip', method: `#5 separating zip set CF from the hood neck seam to the bottom of the waistband, edge-stitched 1/8", tape ends turned under at the hem`, spi: '12', notes: `Kangaroo pocket split at CF, each half bagged and topstitched. Pull: ${pullSpec(T)}.` });
  if (cm) con.push({ key: 'collar', area: 'Collar', method: cm, spi: '12', notes: T.collarFab === 'flatknit' ? 'Collar knit to shape; no raw edges.' : '' });
  if (T.placketLen) con.push({ key: 'placket', area: 'Placket', method: `${q(T.placketW)} placket, ${q(T.placketLen)} long, left over right (as worn), fused both sides, edge-stitched, box-stitched at the base`, spi: '12', notes: T.shirt ? `${T.buttons} buttons, vertical buttonholes; plaid matched to the body across the placket.` : `${T.buttons} buttons + horizontal buttonholes; spare on the care label.` });
  if (T.raglan) con.push({ key: 'raglan', area: 'Raglan seams', method: 'Raglan sleeves, 4-thread overlock neck to underarm, coverstitch topstitch', spi: '12', notes: sleeveHex(g).toLowerCase() !== g.color.toLowerCase() ? 'Contrast sleeve runs up to the neckline (baseball raglan).' : '' });
  if (T.stripes) con.push({ key: 'stripe', area: 'Sleeve stripes', method: `${T.stripes} contrast bands cut and sewn into the sleeve, flatlock`, spi: '12', notes: 'Match stripe position across left and right sleeves within 1/8".' });
  if (T.hoops) con.push({ key: 'hoops', area: 'Hoops', method: 'Yarn-dyed hoops, matched at the side seams' + (T.hoops === 'all' ? ' and the armhole' : ''), spi: '', notes: 'Hoop repeat starts at the hem. Approve a strike-off before bulk.' });
  return { pom, bom, construction: con };
}
const RAGLAN_ARMHOLE = 'Raglan, 4-thread overlock neck to underarm', SETIN_ARMHOLE = 'Set-in, 4-thread overlock';
function syncConstructionRows(d) {
  if (!d?.pom?.rows || !isTop(d.category)) return false;
  const want = csRows(d); let changed = false;
  const apply = (list, rows, anchor) => {
    const old = list.filter(r => r.auto === 'cs');
    const next = rows.map(w => { const o = old.find(x => x.key === w.key); return { id: o?.id || uid('r'), auto: 'cs', ...w, ...(o && 'supplier' in w ? { supplier: o.supplier, supplierId: o.supplierId, cost: o.cost } : {}) }; });
    if (JSON.stringify(old) === JSON.stringify(next)) return list;
    changed = true; const rest = list.filter(r => r.auto !== 'cs'); let at = rest.reduce((a, r, i) => anchor(r) ? i + 1 : a, -1); if (at < 0) at = rest.length;
    return [...rest.slice(0, at), ...next, ...rest.slice(at)];
  };
  d.pom.rows = apply(d.pom.rows, want.pom, r => /^[A-M]$/.test(r.code || ''));
  d.bom = apply(d.bom, want.bom, r => r.component === 'Rib trim' || r.auto === 'shell');
  d.construction = apply(d.construction, want.construction, r => r.area === 'Neck' || r.area === 'Armhole');
  const arm = d.construction.find(r => r.area === 'Armhole'), raglan = topSpec(d).raglan;
  if (arm && raglan && arm.method === SETIN_ARMHOLE) { arm.method = RAGLAN_ARMHOLE; changed = true; }
  if (arm && !raglan && arm.method === RAGLAN_ARMHOLE) { arm.method = SETIN_ARMHOLE; changed = true; }
  return changed;
}
const syncSpec = d => { const a = syncDoubleWaist(d), b = syncShell(d), c = syncConstructionRows(d); return a || b || c; };
// Tops: the construction sentence, written from the collar / sleeve / rib spec
function topBuild(d) {
  const g = d.garment, T = topSpec(d), cat = d.category, q = v => frac(v) + '"', tf = TRIM_FABS[T.collarFab].label.toLowerCase(), parts = [];
  parts.push(`${T.raglan ? 'Raglan' : 'Set-in'} ${T.long ? 'long ' : ''}sleeves${T.sleeveFab !== g.fabric ? ` in ${FABRICS[T.sleeveFab].label.split('·')[0].trim().toLowerCase()}` : ''}`);
  parts.push({ crew: `${tf} crew neck`, mock: `${q(T.standH)} mock neck in ${tf}`, qzip: `${q(T.standH)} stand collar in ${tf} with a ${q(T.zipLen)} ${ZIPS[T.zip].label.toLowerCase()} quarter-zip`, polo: `${tf} polo collar with a ${T.buttons}-button placket`, rugby: `woven twill rugby collar with a ${T.buttons}-button placket and rubber buttons`, varsity: `knitted rib stand collar${T.tip ? ' with tipping' : ''}, self snap placket with ${T.snaps} ${ZIPS[T.zip].label.toLowerCase()} snaps, quilted satin lining`, bomber: `knitted rib stand collar, full-length ${ZIPS[T.zip].label.toLowerCase()} #5 separating zip, quilted lining`, henley: `rib crew band with a ${T.buttons}-button henley placket`, vinsert: 'rib neck band with a jersey V-insert at centre front', hood: 'two-ply self-lined hood with centre seam, flat drawcords through metal eyelets, kangaroo pocket bartacked at the corners' }[T.collar]);
  if (T.long && cat !== 'tee') parts.push(`${TRIM_FABS[T.cuffFab].label.toLowerCase()} cuffs`);
  parts.push(T.fleece ? 'rib waistband cut to 75% of the opening' : cat === 'tee' ? 'twin-needle coverstitch at sleeve and body hems' : 'twin-needle body hem');
  if (T.collar !== 'hood') parts.push('taped back neck shoulder to shoulder');
  const s = parts.filter(Boolean).join(', '); return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}
// Style description for the Overview page: what a pattern room needs to picture the piece before reading the tables.
function styleDescription(d) {
  const g = d.garment, cat = d.category, out = [], q = v => frac(v) + '"', pv = c => { const r = d.pom.rows.find(x => x.code === c); return r ? num(r.base) : 0; };
  if (cat === 'watch') {
    const W = watchSpec(d), mat = W.caseMat === 'wood' ? WOODS[W.caseWood].label : CASE_MATS[W.caseMat]?.label || 'Steel';
    out.push(W.head === 'shock' ? `Shock-resistant resin sports watch, ${W.dia} mm, ${W.display === 'anadigi' ? 'ana-digi' : 'digital'} ${W.lcd === 'neg' ? 'negative' : 'positive'} LCD, ${(CASE_MATS[W.caseMat]?.label || 'steel').toLowerCase()} hardware.` : `${CASE_SHAPES[W.shape]} case, ${W.dia} mm, in ${mat.toLowerCase()}${W.shape === 'round' ? `; ${BEZEL_STYLES[W.bezelStyle].toLowerCase()} bezel` : ''}${W.crownGuards ? '; screw-down style crown with guards' : '; push-pull crown'}.`);
    out.push(`${DIAL_STYLES[W.dialStyle].label} dial in ${hx(W.dial)} with ${NUMERALS[W.numerals].toLowerCase()} hour markers and ${HANDS[W.hands].toLowerCase()} hands in ${hx(W.index)}; seconds in ${hx(W.accent)}${W.date !== 'none' ? `; date at ${W.date}` : ''}.`);
    out.push(`Movement: ${W.movement}. Crystal: ${W.crystal}. Water resistance: ${W.wr}.`);
    out.push(`Strap: ${STRAPS[W.strap]}${W.strap === 'woodlinks' ? ` in ${WOODS[W.strapWood].label.toLowerCase()} with ${WOODS[W.strapAccent].label.toLowerCase()} side links` : ['leather', 'rubber', 'nato'].includes(W.strap) ? ` in ${hx(W.strapColor)}` : ''}.`);
    out.push(`Numbered edition: N° ${String(W.editionNo).padStart(3, '0')} of ${d.edition || 150}. Caseback engraving: ${W.engraving || 'none'}.`);
    if (g.hangTag === '1') { const T = tagSpec(d); out.push(`Hang tag on a string loop: ${T.logo ? 'DPP mark' : 'text only'}${T.text ? `, "${T.text}"` : ''}, style no. and edition number.`); }
    return out;
  }
  const f = FABRICS[g.fabric] || FABRICS.jersey, fit = FITS[g.fit]?.label || 'Boxy', fabric = `${f.label.split('·')[0].trim().toLowerCase()} (${f.comp}${f.gsm ? `, ${f.gsm} gsm` : ''})`;
  const noun = { tee: `${fit}-fit short-sleeve tee`, longsleeve: `${fit}-fit long-sleeve tee`, crewneck: `${fit}-fit crewneck sweatshirt`, jacket: `${fit}-fit ${g.jacketStyle === 'bomber' ? 'bomber jacket' : 'varsity jacket'}`, shirt: `${fit}-fit long-sleeve button-up shirt`, hoodie: `${fit}-fit pullover hoodie`, pants: pantStyle(g) === 'sweat' ? 'Pull-on sweatpant, tapered leg into rib cuffs' : 'Straight-leg five-pocket jean', shorts: `Pull-on short, ${fit.toLowerCase()} fit`, boxers: 'Boxer brief', socks: g.sockStyle === 'noshow' ? 'No-show sock' : 'Crew sock', scarf: 'Hooded wrap scarf', balaclava: 'Single-opening balaclava', duffle: 'Barrel duffle', satchel: 'Mini crossbody satchel' }[cat];
  out.push(`${noun} in ${fabric}, body ${hx(g.color)}.`);
  const build = isTop(cat) ? topBuild(d) : {
    pants: pantStyle(g) === 'sweat' ? 'Elasticated waistband with drawcord through two CF eyelets, 3 rows channel stitch. Leg tapers into 3" 2x2 rib cuffs, gathered at the seam.' : 'Five-pocket build: two scoop front pockets, two back patch pockets, coin pocket. Zip fly with shank button, chain-stitched hem. ' + LOOPS[loopStyle(g)].spec,
    shorts: 'Elasticated waistband with drawcord, two side-seam pockets, coverstitched hem.',
    boxers: 'Jacquard elastic waistband, contoured double-layer pouch, flatlock seams throughout, coverstitched leg hems.',
    socks: `Rib cuff, Y-heel, terry footbed, hand-linked toe${g.sockAccent === '1' ? `; contrast heel and toe in ${hx(g.stitch)}` : ''}${g.sockCuff === '1' ? `; contrast cuff in ${hx(g.trim)}` : ''}${num(g.stripes) && g.sockStyle !== 'noshow' ? `; ${num(g.stripes)} athletic stripe${num(g.stripes) > 1 ? 's' : ''} below the cuff in ${hx(g.stripeCol)}` : ''}.`,
    scarf: 'Hood shaped into the wrap, rolled or overlocked edges, soft drape.',
    balaclava: 'One bound eye opening, flatlock seams with no ridge against the head, bib hem.',
    duffle: 'Turned construction with piped end panels, rolled handles on wrap-under straps, two-way metal zip, detachable padded shoulder strap, board base with metal feet.',
    satchel: 'Soft rounded body with top flap, zip front pocket, webbing side gussets, adjustable webbing strap on D-rings, topstitch line across the flap.',
  }[cat];
  out.push(build);
  if ((cat === 'pants' || cat === 'shorts') && g.doubleWB === '1') {
    const w = wb2Spec(g), fab = w.pattern === 'solid' ? `solid ${hx(w.color)} poplin` : `${w.pattern} poplin (${hx(g.plaid1)} ground, ${hx(g.plaid2)} stripe, ${hx(g.plaid3)} accent)`;
    out.push(w.style === 'boxer'
      ? `Double waist: a built-in boxer layer stands ${q(w.H)} above the main waistband. A woven yoke in ${fab} is caught in the main waistband seam, shows ${q(w.reveal)}, and is gathered into a ${q(w.E)} jacquard elastic in ${hx(w.elastic)}${w.text ? ` carrying "${w.text}"` : ''} and the DPP mark in ${hx(w.ink)}. Lapped fly with one button at centre front. See WB2–WB6.`
      : `Double waist: a second flat waistband in ${fab} stands ${q(w.H)} above the main waistband, set into its top seam, edge-stitched top and bottom, with its own centre-front button. See WB2 and WB5.`);
  }
  if (g.pattern && g.pattern !== 'solid' && !isBag(cat)) out.push(`Body fabric pattern: ${PATTERNS[g.pattern].toLowerCase()} in ${hx(g.plaid1)}, ${hx(g.plaid2)} and ${hx(g.plaid3)}.`);
  const trims = [];
  if (g.trim && g.trim.toLowerCase() !== g.color.toLowerCase()) trims.push(`${isBag(cat) ? 'trim' : cat === 'socks' ? 'cuff' : isBottom(cat) ? 'waistband / trim' : 'rib'} in ${hx(g.trim)}`);
  if (isTop(cat)) { const L = sleeveHex(g), R = sleeveHexR(g), b = g.color.toLowerCase(), T = topSpec(d), dif = h => h && String(h).toLowerCase() !== b;
    if (L.toLowerCase() !== R.toLowerCase()) trims.push(`split sleeves, ${hx(L)} left and ${hx(R)} right as worn`); else if (L.toLowerCase() !== b) trims.push(`contrast ${T.raglan ? 'raglan ' : ''}sleeves in ${hx(L)}`);
    if (T.collar !== 'hood' && dif(T.collarCol) && T.collarCol.toLowerCase() !== String(g.trim).toLowerCase()) trims.push(`${T.collar === 'vinsert' ? 'collar and V-insert' : 'collar'} in ${hx(T.collarCol)}`);
    if (T.placketLen && dif(T.placketCol)) trims.push(`placket in ${hx(T.placketCol)}`);
    if (T.collar === 'hood' && dif(T.hoodCol)) trims.push(`contrast hood in ${hx(T.hoodCol)}`);
    if (T.cuffCol && dif(T.cuffCol) && T.cuffCol.toLowerCase() !== String(g.trim).toLowerCase()) trims.push(`${T.long ? 'cuffs' : 'ringer sleeve bands'} in ${hx(T.cuffCol)}`);
    if (T.fleece && dif(T.hemCol) && T.hemCol.toLowerCase() !== String(g.trim).toLowerCase()) trims.push(`waistband rib in ${hx(T.hemCol)}`);
    if (T.stripes) trims.push(`${T.stripes} sleeve stripe${T.stripes > 1 ? 's' : ''} in ${hx(T.stripeCol)} ${T.stripePos === 'elbow' ? 'at the elbow' : 'above the cuff'}`);
    if (T.hoops) trims.push(`${frac(T.hoopW)}" rugby hoops in ${hx(T.hoopCol)} across the ${T.hoops === 'all' ? 'body and sleeves' : 'body'}`); }
  if (g.stitch && g.stitch.toLowerCase() !== g.color.toLowerCase() && cat !== 'socks') trims.push(`thread in ${hx(g.stitch)}`);
  if (trims.length) out.push(`Contrast: ${trims.join('; ')}.`);
  const wash = [g.finish && g.finish !== 'none' ? FINISHES[g.finish].label.toLowerCase() : '', g.distress && g.distress !== 'none' ? 'distressing: ' + DISTRESS[g.distress].label.toLowerCase() : ''].filter(Boolean);
  if (wash.length) out.push(`Finish: ${wash.join('; ')}. Wash after all prints and embroidery are approved on a strike-off.`);
  const art = ['front', 'back'].filter(s => d.artwork[s].some(l => !l.hidden)).map(s => { const bb = artBBox(d, s); return `${s} ${d.place[s].tech.toLowerCase()}, ${q(bb.w)} wide`; });
  const brand = [...art];
  if ((d.placements || []).length) brand.push(`${d.placements.length} additional placement${d.placements.length > 1 ? 's' : ''} (see artwork page)`);
  if (isTop(cat) && g.sleeveLogo && g.sleeveLogo !== 'none') brand.push(g.sleeveLogo === 'art' || g.sleeveLogo === 'text' ? `${g.sleeveLogo === 'art' ? 'custom artwork' : '"' + (g.sleeveText || 'DPP') + '"'} on the ${g.sleeveSide === 'both' ? 'sleeves' : (g.sleeveSide || 'left') + ' sleeve'}${g.sleeveOrient === 'down' ? ', running down' : ''}` : g.sleeveLogo === 'word' ? `wordmark down the ${g.sleeveSide === 'both' ? 'sleeves' : g.sleeveSide + ' sleeve'}` : `DPP mark on the ${g.sleeveSide === 'both' ? 'upper sleeves' : 'upper ' + g.sleeveSide + ' sleeve'}`);
  { const T = tagSpec(d), k = tagKinds(cat), tg = g.tag || 'woven', bits = [];
    if (k.includes('label')) bits.push({ woven: 'woven main label', printed: 'printed tagless label', none: 'no main label' }[tg]); if (k.includes('hem') && tg !== 'none') bits.push('woven hem label'); if (g.hangTag === '1') bits.push('hang tag');
    if (bits.length) brand.push(bits.join(' and ') + ((tg !== 'none' && !k.every(x => x === 'hang')) || g.hangTag === '1' ? ` (${T.logo ? 'DPP mark' : 'text only'}${T.text ? `, "${T.text}"` : ''})` : '')); }
  if (brand.length) out.push(`Branding: ${brand.join('; ')}.`);
  const P = d.pom, key = isTop(cat) ? [['chest ½', 'B'], ['body length', 'A'], ['sleeve', 'G1']] : cat === 'pants' || cat === 'shorts' ? [['waist ½', 'W1'], ['outseam', 'A'], ['inseam', 'I1']] : cat === 'boxers' ? [['waist ½', 'W1'], ['side length', 'A']] : [];
  const meas = key.filter(([, c]) => pv(c)).map(([l, c]) => `${l} ${q(pv(c))}`);
  if (P.sizes.length > 1 || meas.length) out.push(`${P.sizes.length > 1 ? `Size run ${P.sizes[0]}–${P.sizes[P.sizes.length - 1]}, base ${P.base}` : `One size (${P.base})`}${meas.length ? `: ${meas.join(', ')}` : ''}.`);
  return out;
}
/* =========================================================================
   13. Tech pack — printable, fully editable
   ========================================================================= */
const TechPack = {
  render() {
    const d = S.current; if (!d) return;
    const changed = syncSpec(d); // spec-driven rows follow the 3D Studio before the pages are drawn
    const isW = d.category === 'watch', pages = [this.cover(d), this.materials(d), this.measure(d), isW ? null : this.art(d), this.build(d), this.samples(d), this.cost(d), Sup.techPage(d)].filter(Boolean);
    $('#tpScroll').innerHTML = pages.map((p, i) => `<div class="tp-page">${this.head(d, p.title, i + 1, pages.length)}${p.body}${this.foot(d)}</div>`).join('') + Sup.datalist();
    Mark.paint($('#tpScroll')); this.calc(); this.fitCells();
    if (changed) touch();
  },
  // A static copy of the tech pack for a supplier. Drawn into the live container (so grading and totals compute), copied,
  // then made read-only. Stripped, because a supplier must never see them: retail price, the costing page, BOM unit / ext
  // costs and supplier names, and the sourcing page (other suppliers, vetting). The factory reads as the recipient.
  snapshot(recipient) {
    const d = S.current; if (!d) return '';
    syncSpec(d);
    const f0 = d.factory, fid = d.factoryId; d.factory = recipient || ''; d.factoryId = null;
    let root;
    try {
      const pages = [this.cover(d), this.materials(d), this.measure(d), d.category === 'watch' ? null : this.art(d), this.build(d), this.samples(d)].filter(Boolean);
      const box = $('#tpScroll'), prev = box.innerHTML;
      box.innerHTML = pages.map((p, i) => `<div class="tp-page">${this.head(d, p.title, i + 1, pages.length)}${p.body}${this.foot(d)}</div>`).join('');
      Mark.paint(box); this.calc();
      root = box.cloneNode(true); box.innerHTML = prev;
    } finally { d.factory = f0; d.factoryId = fid; }
    if (S.view === 'techpack') this.render();
    // BOM: drop the supplier and cost columns (and the cost total) before inputs turn into text
    const bom = $('[data-tbl="bom"]', root)?.closest('table');
    if (bom) { const heads = $$('thead th', bom).map(th => th.textContent.trim()), drop = heads.map((h, i) => ['Supplier', 'Unit $', 'Ext $'].includes(h) ? i : -1).filter(i => i >= 0).reverse();
      $$('tr', bom).forEach(tr => drop.forEach(i => tr.children[i]?.remove())); bom.querySelector('tfoot')?.remove(); }
    $$('.tp-meta > div', root).forEach(c => { if (/Retail/i.test(c.querySelector('label')?.textContent || '')) c.remove(); });
    $$('input, textarea', root).forEach(i => { const s = document.createElement('span'); s.className = 'tp-v'; s.textContent = i.value; i.replaceWith(s); });
    $$('select', root).forEach(i => { const s = document.createElement('span'); s.className = 'tp-v'; s.textContent = i.options[i.selectedIndex]?.text || ''; i.replaceWith(s); });
    $$('[contenteditable]', root).forEach(e => e.removeAttribute('contenteditable'));
    $$('.tp-add, td.x, th.x, datalist, .sup-dot, [data-supgo], button', root).forEach(e => e.remove());
    return root.innerHTML;
  },
  // wrapped table cells grow to their text (browsers without field-sizing)
  fitCells(root = $('#tpScroll')) { if (CSS.supports('field-sizing', 'content')) return; $$('textarea.tp-in', root).forEach(t => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }); },
  head(d, title, n, of) {
    return `<div class="tp-head"><div data-mark></div><h2><small>Tech pack · ${esc(CATS[d.category].label)}</small>${esc(title)}</h2>
      <div class="pg">Style <b>${esc(d.styleNo)}</b> · Rev <b>${String(d.revisions.length).padStart(2, '0')}</b><br>${esc(d.name)}<br>Page <b>${n}</b> / ${of} · ${today()}</div></div>`;
  },
  foot(d) { return `<div class="tp-foot"><span>DPP — Don't Postpone Passion · Confidential</span><span>${esc(d.factory || 'Factory TBD')}</span><span>Status · ${esc(d.status)}</span></div>`; },
  inp(path, val, cls = '', type = 'text') { return `<input class="tp-in ${cls}" data-tp="${path}" type="${type}" value="${esc(val ?? '')}">`; },
  fig(img, cap, right = '') { return `<div class="tp-fig"><div class="im">${img || `<div class="missing">Not captured<br>3D Studio → Photo renders</div>`}</div><div class="cp"><span>${cap}</span><span>${right}</span></div></div>`; },
  table(key, cols, rows, opts = {}) {
    return `<table class="tp-tbl"><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}" style="${c.w ? 'width:' + c.w : ''}">${c.label}</th>`).join('')}<th class="x"></th></tr></thead>
      <tbody>${rows.map(r => `<tr>${cols.map(c => c.calc ? `<td class="calc ${c.cls?.(r) || ''}" data-calc="${key}:${r.id}:${c.key}"></td>` : `<td class="${c.num ? 'num' : ''}">${c.color ? `<span class="tp-sw" style="background:${esc(r[c.key])}"></span>` : ''}${c.list ? `${Sup.dot(r.supplierId)}<input class="tp-in" list="${c.list}" data-tbl="${key}" data-id="${r.id}" data-f="${c.key}" value="${esc(r[c.key] ?? '')}" style="width:calc(100% - 10px)">` : c.num || c.color ? `<input class="tp-in" data-tbl="${key}" data-id="${r.id}" data-f="${c.key}" ${c.num ? 'type="number" step="any"' : ''} value="${esc(r[c.key] ?? '')}" ${c.color ? 'style="width:72%"' : ''}>` : `<textarea class="tp-in" rows="1" data-tbl="${key}" data-id="${r.id}" data-f="${c.key}">${esc(r[c.key] ?? '')}</textarea>`}</td>`).join('')}<td class="x"><button data-del="${key}:${r.id}" title="Remove row">×</button></td></tr>`).join('')}</tbody>${opts.foot || ''}</table>`;
  },
  // Sample match sheet: every element the studio designed, what the factory makes, how the first sample is checked, and
  // who approved it. An approval keeps a fingerprint of the spec it signed; if the element changes later the stamp turns
  // into "changed since approval", so nothing reaches the factory on an old sign-off.
  hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h >>> 0); },
  txt(h) { return String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); },
  qc(name, spec) {
    const n = name.toLowerCase(), s = spec.toLowerCase();
    if (/^pom|measure/.test(n)) return '';
    if (/fabric|body fabric|material/.test(n)) return 'Weight within ±5% of the stated gsm, composition as labelled, hand feel against the approved swatch. Send a 10 × 10 cm cutting with the sample.';
    if (/^fit$/.test(n)) return 'Fit the sample on a size-' + (S.current?.pom?.base || 'M') + ' form or model; silhouette against the photo renders and the fit reference block (page 3).';
    if (/wash|finish|distress|pattern/.test(n)) return 'Compare with the approved wash or pattern standard: placement, scale and intensity as the photo renders. Same effect on every panel.';
    if (/colou?r|rib \/ trim|^sleeves$|thread|ink/.test(n) || /^#[0-9a-f]{6}/i.test(s)) return 'Lab dip or thread card matched to the hex / Pantone under D65 daylight, ΔE ≤ 1.0. No shade difference panel to panel.';
    if (/print|logo|art|placement|patch|embroider/.test(n)) return 'Position from HPS / CF within ±1/4", size within ±1/8", inks matched to the lab dips. Strike-off approved before bulk.';
    if (/zip|snap|button|closure|pull|hardware|rivet|eyelet|cuff link|cufflink|buckle|strap|crown|case|bezel|crystal|movement|dial|hands|marker/.test(n)) return 'Type, size and finish as specified; marks and engraving legible; operates 10 times without catching or loosening.';
    if (/label|tag/.test(n)) return 'Position, size and copy as specified; legible; care and content wording correct for the destination market.';
    if (/construction|stitch|seam|hem|binding/.test(n)) return 'Stitch type, SPI and thread colour as specified; seams flat, no skipped or open stitches; twin-needle rows parallel.';
    if (/collar|hood|cuff|waistband|placket|stripe|hoop|pocket|loop|sleeve|band|yoke|neck/.test(n)) return 'Shape, height and colour as specified; rib recovers to its relaxed width; compare with the detail render.';
    return 'Matches the specification and the photo renders. Any deviation is agreed in writing before bulk.';
  },
  elements(d) {
    this.materials(d); const E = [], seen = new Set(), add = (key, name, spec, qc) => { while (seen.has(key)) key += "'"; seen.add(key); E.push({ key, name, spec, qc: qc ?? this.qc(name, this.txt(spec)) }); };
    (this._spec || []).forEach(([k, v]) => add('spec:' + k, k, v));
    const P = d.pom || { rows: [] }, unit = P.unit === 'in' ? '"' : ' mm', f = v => P.unit === 'in' ? frac(num(v)) : num(v).toFixed(1), key = ['A', 'B', 'C', 'D', 'G1', 'G2', 'Q', 'W1', 'H1', 'R1', 'T1', 'O1', 'I1'];
    const pr = P.rows.filter(r => key.includes(r.code)); (pr.length ? pr : P.rows.slice(0, 6)).forEach(r => add('pom:' + r.code, `POM ${r.code} · ${r.desc}`, `${f(r.base)}${unit} at ${P.base} · grade ${f(r.grade)}${unit} a size`, `Measured flat, relaxed, after wash: within ±${f(r.tol)}${unit} at every size (full grading on page 3).`));
    if (d.category !== 'watch') {
      ['front', 'back'].forEach(side => { const bb = artBBox(d, side), Pl = d.place[side]; if (!bb || !d.artwork[side].length) return;
        add('art:' + side, `Print · ${side}`, `${Pl.tech} · ${frac(bb.w)}" × ${frac(bb.h)}" · top ${frac(bb.top)}" below ${side === 'front' ? 'HPS' : 'CB neck seam'} · ${Math.abs(bb.cx) < .07 ? 'centred' : frac(Math.abs(bb.cx)) + '" off centre'} · inks ${artInks(d, side).map(h => h.toUpperCase()).join(', ') || 'from image'}`); });
      (d.placements || []).forEach((p, i) => add('pl:' + i + ':' + (p.kind || ''), `Placement ${i + 1} · ${Places.label(p)}`, `${p.patch ? 'Patch' : p.tech || ''} · ${frac(num(p.w))}" wide · ${p.zone || ''}${p.hpsIn != null ? ' · ' + frac(p.hpsIn) + '" from HPS' : ''}${p.cfIn != null ? ' · ' + (Math.abs(p.cfIn) < .2 ? 'on CF' : frac(Math.abs(p.cfIn)) + '" off CF') : ''}`));
    }
    (d.construction || []).filter(r => r.area || r.method).forEach(r => add('con:' + (r.area || r.id), `Construction · ${r.area}`, `${r.method}${r.spi ? ' · ' + r.spi + ' SPI' : ''}${r.notes ? ' · ' + r.notes : ''}`));
    return E;
  },
  appr(d, e) { const a = d.approvals?.[e.key]; if (!a) return { st: 'open' }; return a.sig === this.hash(this.txt(e.spec)) ? { st: 'ok', a } : { st: 'changed', a }; },
  samples(d) {
    const E = this.elements(d), r = d.renders || {}, ph = d.rendersQ === 'photo', ok = E.filter(e => this.appr(d, e).st === 'ok').length, isW = d.category === 'watch';
    const cell = e => { const s = this.appr(d, e);
      return s.st === 'ok' ? `<span class="tp-ok">Approved · ${esc(s.a.by)} · ${esc(s.a.at)}</span><button class="tp-add" data-unappr="${esc(e.key)}" title="Withdraw this approval">Undo</button>`
        : s.st === 'changed' ? `<span class="tp-chg">Changed since ${esc(s.a.by)} approved it on ${esc(s.a.at)}</span><button class="tp-add" data-appr="${esc(e.key)}">Re-approve</button>`
        : `<span class="tp-open">Awaiting approval</span><button class="tp-add" data-appr="${esc(e.key)}">Approve</button>`; };
    return {
      title: 'Sample match sheet', body: `<div class="tp-figs" style="grid-template-columns:repeat(4,1fr)">${this.fig(r.front && `<img src="${r.front}">`, ph ? 'Photo · Front' : '3D · Front')}${this.fig(r.back && `<img src="${r.back}">`, ph ? (isW ? 'Photo · 3/4' : 'Photo · Back') : (isW ? '3D · 3/4' : '3D · Back'))}${this.fig(r.three && `<img src="${r.three}">`, ph ? 'Photo · 3/4' : '3D · 3/4')}${this.fig(r.detail && `<img src="${r.detail}">`, ph ? 'Photo · Detail' : 'Detail', r.detail ? '' : 'photo renders')}</div>
      <p class="tp-small" style="margin:8px 0 14px">${ph ? 'Path-traced photo renders of the approved 3D: colour, zones, stitching, washes and print placement exactly as designed. ' : ''}The sample is made to match these images and every element below. Nothing is substituted, re-coloured or re-placed without written approval from DPP. <b>${ok} of ${E.length}</b> elements approved.</p>
      <table class="tp-tbl tp-match"><thead><tr><th style="width:4%">#</th><th style="width:19%">Element</th><th style="width:31%">Specification</th><th style="width:28%">Check on the sample</th><th style="width:18%">DPP approval</th></tr></thead>
      <tbody>${E.map((e, i) => `<tr class="${this.appr(d, e).st}"><td>${i + 1}</td><td>${esc(e.name)}</td><td>${e.spec}</td><td>${esc(e.qc)}</td><td>${cell(e)}</td></tr>`).join('')}</tbody></table>
      <div class="tp-grid" style="grid-template-columns:1fr 1fr;margin-top:16px"><div><h3>Sample protocol</h3><p class="tp-small">Proto, then fit, then pre-production (PP) sample. With each sample send: flat front and back photos in daylight, the measurement sheet at every graded size, the fabric cutting and lab dips. Mark any element you could not meet in red on this page and send it back before cutting.</p></div>
      <div><h3>Sample comments</h3><div class="tp-note" contenteditable data-tpnote="sampleNotes" style="min-height:90px">${esc(d.sampleNotes || '')}</div></div></div>`
    };
  },
  cover(d) {
    const isW = d.category === 'watch';
    const meta = [['Style no', 'styleNo'], ['Name', 'name'], ['Drop', 'drop'], ['Season', 'season'], ['Designer', 'designer'], ['Factory', 'factory'], [isW ? 'Edition cap' : 'Retail (USD)', isW ? 'edition' : 'msrp'], ['Status', 'status']];
    const r = d.renders || {};
    return {
      title: 'Overview', body: `<div class="tp-meta">${meta.map(([l, k]) => `<div><label>${l}</label>${k === 'status' ? `<select class="tp-in" data-tp="status">${STATUSES.map(s => `<option ${s === d.status ? 'selected' : ''}>${s}</option>`).join('')}</select>` : k === 'factory' ? `<span style="display:flex;align-items:center">${Sup.dot(d.factoryId)}<input class="tp-in" list="supList" data-tp="factory" value="${esc(d.factory ?? '')}"></span>` : this.inp(k, d[k])}</div>`).join('')}</div>
      <div class="tp-figs" style="margin-top:18px">${this.fig(r.front && `<img src="${r.front}">`, '3D · Front')}${this.fig(r.back && `<img src="${r.back}">`, isW ? '3D · 3/4' : '3D · Back')}${this.fig(flatSVG(d, 'front'), 'Flat · Front', 'NTS')}${this.fig(flatSVG(d, 'back'), 'Flat · Back', 'NTS')}</div>
      <h3 style="margin-top:18px">Style description <em>written from the 3D Studio spec · updates with the design</em></h3>
      <div class="tp-desc">${styleDescription(d).map(s => `<p>${esc(s)}</p>`).join('')}</div>
      <div class="tp-grid" style="grid-template-columns:2fr 1fr;margin-top:18px"><div><h3>Design intent</h3><div class="tp-note" contenteditable data-tpnote="notes">${esc(d.notes)}</div></div>
      <div><h3>References</h3><div id="tpRefs" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">${d.refs.length ? '' : '<span class="tp-scale">None attached</span>'}</div></div></div>`
    };
  },
  materials(d) {
    const isW = d.category === 'watch', g = d.garment, W = watchSpec(d), f = FABRICS[g.fabric];
    const spec = isW
      ? (() => { const sw = h => `<span class="tp-sw" style="background:${h}"></span>${h.toUpperCase()}`; return [
        ['Case', W.head === 'shock' ? `Shock-resistant resin, ${W.display === 'anadigi' ? 'ana-digi' : 'digital'} ${W.lcd === 'neg' ? 'negative' : 'positive'} LCD · ${W.dia} mm · ${CASE_MATS[W.caseMat]?.label || 'steel'} hardware` : `${CASE_SHAPES[W.shape]} · ${W.dia} mm · ${W.caseMat === 'wood' ? WOODS[W.caseWood].label : CASE_MATS[W.caseMat].label}`],
        ['Crown', W.crownGuards ? 'Screw-down style, with guards' : 'Push-pull'],
        ['Bezel', W.shape === 'round' ? BEZEL_STYLES[W.bezelStyle] + (/diver|gmt|tachy/.test(W.bezelStyle) ? ' · ' + sw(W.bezelColor) + (W.bezelStyle === 'gmt' ? ' / ' + sw(W.bezelColor2) : '') : '') : 'Fitted frame'],
        ['Dial', `${DIAL_STYLES[W.dialStyle].label} · ${sw(W.dial)}`],
        ['Numerals / hands', `${NUMERALS[W.numerals]} · ${HANDS[W.hands]} · ${sw(W.index)}`],
        ...(W.head === 'shock' ? [] : [['Hour markers', (W.markers || 'applied') === 'applied' ? `Applied, polished${lum(W.dial) < .45 ? ', lume-filled' : ''}; applied DPP mark at 12` : 'Printed; printed DPP mark at 12']]),
        ['Seconds / date', `${sw(W.accent)} · date ${W.date === 'none' ? 'none' : 'at ' + W.date}`],
        ['Movement', W.movement], ['Crystal / WR', `${W.crystal} · ${W.wr}`],
        ['Strap', STRAPS[W.strap] + (W.strap === 'woodlinks' ? `: ${WOODS[W.strapWood].label} / ${WOODS[W.strapAccent].label}` : ['leather', 'rubber', 'nato'].includes(W.strap) ? ' · ' + sw(W.strapColor) : '')],
        ['Edition', `N° ${String(W.editionNo).padStart(3, '0')} of ${d.edition || 150}`], ['Caseback', esc(W.engraving)], ...tagRows(d)]; })()
      : [['Body fabric', `${f.label} · ${f.comp}`], ['Fit', FITS[g.fit].label], ['Wash / finish', FINISHES[g.finish || 'none'].label], ...(d.category === 'socks' ? [['Sock style', g.sockStyle === 'noshow' ? 'No-show' : 'Crew'], ['Heel & toe', g.sockAccent === '1' ? `<span class="tp-sw" style="background:${g.stitch}"></span>${g.stitch.toUpperCase()}` : 'Self'], ['Cuff', g.sockCuff === '1' ? `<span class="tp-sw" style="background:${g.trim}"></span>${g.trim.toUpperCase()}` : 'Self'], ['Cuff stripes', num(g.stripes) ? ` × 1/2" · <span class="tp-sw" style="background:${g.stripeCol}"></span>${String(g.stripeCol).toUpperCase()}` : 'None']] : []), ...(g.pattern && g.pattern !== 'solid' ? [['Fabric pattern', ` · <span class="tp-sw" style="background:${g.plaid1}"></span><span class="tp-sw" style="background:${g.plaid2}"></span><span class="tp-sw" style="background:${g.plaid3}"></span>`]] : []), ...(g.doubleWB === '1' ? (w => { const sw = h => `<span class="tp-sw" style="background:${h}"></span>`, fab = w.pattern === 'solid' ? `Solid poplin ${sw(w.color)}${String(w.color).toUpperCase()}` : `${PATTERNS[w.pattern].split(' ')[0]} poplin ${sw(g.plaid1)}${sw(g.plaid2)}${sw(g.plaid3)}`; return [['Double waist', w.style === 'boxer' ? `Built-in boxer · ${frac(w.H)}" above main waistband` : `Second band · ${frac(w.H)}" above main waistband`], [w.style === 'boxer' ? 'Inner yoke' : 'Second band', `${fab}${w.style === 'boxer' ? ` · ${frac(w.reveal)}" showing` : ''}`], ...(w.style === 'boxer' ? [['Inner elastic', `Jacquard · ${frac(w.E)}" · ${sw(w.elastic)}${String(w.elastic).toUpperCase()} / ${sw(w.ink)}${String(w.ink).toUpperCase()}${w.text ? ` · “${esc(w.text)}”` : ''}`]] : [])]; })(wb2Spec(g)) : []), ['Distressing', DISTRESS[g.distress || 'none'].label], ['Body color', `<span class="tp-sw" style="background:${g.color}"></span>${g.color.toUpperCase()}`], ['Rib / trim', `<span class="tp-sw" style="background:${g.trim}"></span>${g.trim.toUpperCase()}`], ['Thread', `<span class="tp-sw" style="background:${g.stitch}"></span>${g.stitch.toUpperCase()} · tonal`], ['Front print', `${d.place.front.tech}${d.artwork.front.length ? '' : ' — no art'}`], ['Back print', `${d.place.back.tech}${d.artwork.back.length ? '' : ' — no art'}`],
        ...(isTop(d.category) ? (T => { const sw = h => `<span class="tp-sw" style="background:${h}"></span>${String(h).toUpperCase()}`; return [
          ['Collar', T.collar === 'hood' ? `Hood · ${sw(T.hoodCol)}${T.hoodCol.toLowerCase() !== g.color.toLowerCase() ? ' (contrast, self fabric)' : ''}` : `${esc(collarLabel(T.collar))} · ${TRIM_FABS[T.collarFab].label} · ${sw(T.collarCol)}${T.placketLen ? ` · placket ${sw(T.placketCol)}, ${T.buttons} buttons ${sw(T.btn)}` : ''}${T.collar === 'qzip' || T.collar === 'bomber' ? ` · ${ZIPS[T.zip].label} zip ${frac(T.zipLen)}"` : ''}${T.snaps ? ` · ${T.snaps} ${ZIPS[T.zip].label.toLowerCase()} snaps` : ''}`],
          ['Sleeve build', `${SLEEVE_STYLES[T.raglan ? 'raglan' : 'setin']} · ${FABRICS[T.sleeveFab].label}${T.sleeveFab === g.fabric ? ' (self)' : ''}`],
          ...(T.long || g.cuffColor ? [[T.long ? 'Cuffs' : 'Sleeve hem band', `${sw(T.cuffCol || sleeveHex(g))}${T.long ? ' · ' + TRIM_FABS[T.cuffFab].label : ' · ringer band'}`]] : []),
          ...(T.fleece ? [['Waistband', `Rib · ${sw(T.hemCol)}`]] : []),
          ...(T.stripes ? [['Sleeve stripes', `${T.stripes} × 3/4" · ${T.stripePos === 'elbow' ? 'elbow' : 'above cuff'} · ${sw(T.stripeCol)}`]] : []),
          ...(T.hoops ? [['Rugby hoops', `${frac(T.hoopW)}" · ${T.hoops === 'all' ? 'body + sleeves' : 'body'} · ${sw(T.hoopCol)}`]] : [])]; })(topSpec(d)) : []),
        ...(isTop(d.category) ? [['Sleeves', `<span class="tp-sw" style="background:${sleeveHex(g)}"></span>${sleeveHex(g).toUpperCase()}${sleeveHex(g).toLowerCase() === g.color.toLowerCase() ? ' · self' : ' · contrast'}`], ['Sleeve logo', !g.sleeveLogo || g.sleeveLogo === 'none' ? 'None' : `${g.sleeveLogo === 'word' ? "DON'T POSTPONE PASSION wordmark, shoulder to cuff" : `DPP mark ${frac(num(g.sleeveLogoSize) || 3)}" wide, ${frac(num(g.sleeveDrop ?? 2.5))}" below shoulder seam`} · ${g.sleeveSide === 'both' ? 'both sleeves' : g.sleeveSide === 'right' ? 'right sleeve' : 'left sleeve'} · ${g.sleeveTech || 'Screen print'}`]] : []),
        ...tagRows(d)];
    this._spec = spec;
    return {
      title: 'Materials & BOM', body: `<div class="tp-grid" style="grid-template-columns:1fr 2.2fr">
        <div><h3>Specification <em>from 3D Studio</em></h3><div class="tp-kv">${spec.map(([k, v]) => `<label>${k}</label><div>${v}</div>`).join('')}</div>
          <h3 style="margin-top:18px">Colorways <button class="tp-add add" data-add="colorways">+ Row</button></h3>
          ${this.table('colorways', [{ key: 'name', label: 'Name' }, { key: 'hex', label: 'Hex', color: 1 }, { key: 'pantone', label: 'Pantone TCX' }], d.colorways)}</div>
        <div><h3>Bill of materials <button class="tp-add add" data-add="bom">+ Row</button></h3>
          ${this.table('bom', [{ key: 'component', label: 'Component', w: '16%' }, { key: 'material', label: 'Material', w: '25%' }, { key: 'spec', label: 'Spec / placement' }, { key: 'supplier', label: 'Supplier', w: '12%', list: 'supList' }, { key: 'qty', label: 'Qty', num: 1, w: '7%' }, { key: 'uom', label: 'UoM', w: '6%' }, { key: 'cost', label: 'Unit $', num: 1, w: '7%' }, { key: 'ext', label: 'Ext $', calc: 1, w: '7%' }], d.bom,
        { foot: `<tfoot><tr><td colspan="7">Materials total / unit</td><td class="calc" data-calc="bomTotal"></td><td></td></tr></tfoot>` })}</div></div>`
    };
  },
  measure(d) {
    const P = d.pom, unit = P.unit;
    const cols = [{ key: 'code', label: 'POM', w: '5%' }, { key: 'desc', label: 'Description', w: '30%' }, { key: 'tol', label: '± Tol', num: 1, w: '6%' },
    ...P.sizes.map(s => s === P.base ? { key: 'base', label: s + ' · base', num: 1, w: '8%' } : { key: '_' + s, label: s, calc: 1, cls: () => '' }), ...(P.sizes.length > 1 ? [{ key: 'grade', label: 'Grade', num: 1, w: '6%' }] : [])];
    return {
      title: 'Measurements & grading', body: `<h3>Points of measure <em>${unit === 'in' ? 'inches · garment laid flat · fractions to 1/8"' : 'millimetres'}</em>
        ${P.sizes.length > 1 ? `<span style="margin-left:14px" class="tp-scale">Base size</span><select class="tp-in" data-tp="pom.base" style="width:60px">${P.sizes.map(s => `<option ${s === P.base ? 'selected' : ''}>${s}</option>`).join('')}</select>` : ''}
        <button class="tp-add add" data-add="pom">+ POM</button></h3>
        ${this.table('pom', cols, P.rows)}
        <div class="tp-grid" style="grid-template-columns:1fr 1fr;margin-top:18px"><div><h3>Measuring notes</h3><div class="tp-note" contenteditable data-tpnote="measureNotes">${esc(d.measureNotes ?? (unit === 'in' ? 'Measure garment flat, relaxed, after wash. HPS = high point shoulder at neck seam. Chest & sweep are ½ measurements. Grades apply per size step from the base size; edit any grade to override.' : 'All dimensions in mm, measured with calipers on finished assembly. Strap length measured clasp closed, all links installed.'))}</div></div>
        <div><h3>Fit reference</h3><div style="height:190px;display:grid;place-items:center;border:1px solid #ddd7ca;background:#fff">${flatSVG(d, 'front', { art: false }).replace('<svg', '<svg style="height:180px"')}</div></div></div>${FitRef.tech(d)}`
    };
  },
  art(d) {
    const spec = ['front', 'back'].map(side => { const P = d.place[side], bb = artBBox(d, side); return { side, P, bb, url: Art.thumbURL(d, side) }; });
    const fmt = v => frac(v) + '"';
    return {
      title: 'Artwork & placement', body: `<div class="tp-grid" style="grid-template-columns:1fr 1fr">${spec.map(({ side, P, bb, url }) => `<div>
        <h3>${side} · ${esc(P.tech)} <em>${d.artwork[side].length} layer${d.artwork[side].length === 1 ? '' : 's'}</em></h3>
        <div class="tp-grid" style="grid-template-columns:1fr 1fr;gap:12px">
          <div class="tp-fig" style="aspect-ratio:1"><div class="im" style="background:${d.garment.color}">${url ? `<img src="${url}">` : '<div class="missing">No artwork</div>'}</div><div class="cp"><span>Art · actual colors</span></div></div>
          <div class="tp-fig" style="aspect-ratio:1"><div class="im">${flatSVG(d, side)}</div><div class="cp"><span>Placement</span><span>NTS</span></div></div></div>
        <div class="tp-kv" style="margin-top:10px">${bb ? `<label>Art size W × H</label><div>${fmt(bb.w)} × ${fmt(bb.h)}</div><label>Top of art</label><div>${fmt(bb.top)} below ${side === 'front' ? 'HPS' : 'CB neck seam'}</div><label>Horizontal</label><div>${Math.abs(bb.cx) < .07 ? 'Centered on ' + (side === 'front' ? 'CF' : 'CB') : fmt(Math.abs(bb.cx)) + (bb.cx > 0 ? ' right' : ' left') + ' of center (as worn: ' + (side === 'front' ? (bb.cx > 0 ? 'wearer\'s left' : 'wearer\'s right') : (bb.cx > 0 ? 'wearer\'s right' : 'wearer\'s left')) + ')'}</div><label>Rotation</label><div>${P.r}°</div><label>Ink colors</label><div>${artInks(d, side).map(h => `<span class="tp-sw" style="background:${h}"></span>${h.toUpperCase()}`).join(' &nbsp;') || 'From image — separate at print shop'}</div>${isStitch(P.tech) ? `<label>Stitch count (est.)</label><div>≈ ${(Math.round(artCoverage(d, side) * (14 * P.s) ** 2 * 1500 / 500) * 500).toLocaleString()} stitches · 1,500 / sq in fill · confirm with digitizer</div>` : ''}` : `<label>Artwork</label><div>None on ${side}</div>`}</div></div>`).join('')}</div>
      ${(d.placements || []).length ? `<h3 style="margin-top:16px">Additional placements <em>${d.placements.length}</em></h3>
      <table class="tp-tbl"><thead><tr><th>#</th><th>Item</th><th>Made as</th><th>Width</th><th>Location</th><th>From HPS</th><th>From CF</th><th>Rot.</th><th>Colors</th></tr></thead><tbody>${d.placements.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(Places.label(p))}${p.kind === 'text' ? ' · ' + esc(p.font) : ''}${p.wrap ? ' · wraps' : ''}</td>
        <td>${esc(p.patch ? (PATCHES.find(x => x[0] === p.patch)?.[1] || 'Patch') + ' · ' + (PATCH_SHAPES.find(x => x[0] === p.shape)?.[1] || '') : p.tech)}</td><td>${frac(num(p.w))}"</td><td>${esc(p.zone || '')}</td>
        <td>${p.hpsIn != null ? frac(p.hpsIn) + '"' : ''}</td><td>${p.cfIn != null ? (Math.abs(p.cfIn) < .2 ? 'On CF' : frac(Math.abs(p.cfIn)) + '" ' + (p.cfIn > 0 ? 'W-left' : 'W-right')) : ''}</td><td>${num(p.rot)}°</td>
        <td>${[p.patch ? p.bg : null, p.patch ? p.edge : null, p.color].filter(Boolean).map(h => `<span class="tp-sw" style="background:${h}"></span>${h.toUpperCase()}`).join(' ')}</td></tr>`).join('')}</tbody></table>
      <p class="tp-small" style="margin-top:6px">Centre point of each placement, measured on the garment. Wrapped placements follow the body curve. Confirm on the first sample.</p>` : ''}
      <h3 style="margin-top:16px">Print notes</h3><div class="tp-note" contenteditable data-tpnote="printNotes">${esc(d.printNotes || 'Supply vector or 300 dpi PNG at 100% from DPP Studio export. Match ink colors to approved lab dips. Strike-off required before bulk.')}</div>`
    };
  },
  build(d) {
    return {
      title: 'Construction & finishing', body: `<h3>Construction <button class="tp-add add" data-add="construction">+ Row</button></h3>
      ${this.table('construction', [{ key: 'area', label: 'Area', w: '16%' }, { key: 'method', label: 'Method / stitch', w: '40%' }, { key: 'spi', label: 'SPI', w: '6%' }, { key: 'notes', label: 'Notes' }], d.construction)}
      <div class="tp-grid" style="grid-template-columns:1fr 1fr;margin-top:18px"><div><h3>Labels & branding</h3><div class="tp-note" contenteditable data-tpnote="labels" style="min-height:130px">${esc(d.labels)}</div></div>
      <div><h3>Packaging & shipping</h3><div class="tp-note" contenteditable data-tpnote="packaging" style="min-height:130px">${esc(d.packaging)}</div></div></div>`
    };
  },
  cost(d) {
    const c = d.costing;
    return {
      title: 'Costing & approvals', body: `<h3>Unit cost build <em>USD · per unit</em></h3>
      <div class="tp-cost"><div><label>Materials (BOM)</label><b data-calc="bomTotal"></b></div><div><label>CMT / labor</label>${this.inp('costing.labor', c.labor, '', 'number')}</div><div><label>Freight / unit</label>${this.inp('costing.freight', c.freight, '', 'number')}</div><div><label>Duty %</label>${this.inp('costing.dutyPct', c.dutyPct, '', 'number')}</div><div><label>Overhead / unit</label>${this.inp('costing.overhead', c.overhead, '', 'number')}</div><div><label>Landed cost</label><b data-calc="landed"></b></div></div>
      <div class="tp-cost" style="grid-template-columns:repeat(4,1fr);margin-top:10px"><div><label>Retail (USD)</label>${this.inp('msrp', d.msrp, '', 'number')}</div><div><label>Gross margin $</label><b data-calc="marginD"></b></div><div><label>Gross margin %</label><b data-calc="marginP"></b></div><div><label>${d.category === 'watch' ? 'Edition revenue' : 'Markup'}</label><b data-calc="${d.category === 'watch' ? 'edRev' : 'markup'}"></b></div></div>
      <h3 style="margin-top:22px">Revision log <button class="tp-add add" data-add="revisions">+ Revision</button></h3>
      ${this.table('revisions', [{ key: 'date', label: 'Date', w: '12%' }, { key: 'author', label: 'By', w: '14%' }, { key: 'note', label: 'Change' }], d.revisions)}
      <div class="tp-grid" style="grid-template-columns:repeat(3,1fr);margin-top:28px">${['Creative director', 'Founder', 'Factory'].map(r => `<div style="border-top:1px solid #141310;padding-top:6px"><span class="tp-scale">${r} approval · signature / date</span></div>`).join('')}</div>`
    };
  },
  calc() {
    const d = S.current, root = $('#tpScroll'); if (!root || !d) return;
    const set = (k, v) => $$(`[data-calc="${k}"]`, root).forEach(e => e.textContent = v);
    d.bom.forEach(r => { const x = num(r.qty) * num(r.cost); set(`bom:${r.id}:ext`, x ? x.toFixed(2) : '—'); });
    const { bom: tot, landed } = costOf(d); // same formula the Drops board uses
    set('bomTotal', money(tot));
    set('landed', money(landed)); const m = num(d.msrp) - landed;
    set('marginD', d.msrp ? money(m) : '—'); set('marginP', d.msrp && landed ? (m / num(d.msrp) * 100).toFixed(1) + '%' : '—');
    set('markup', d.msrp && landed ? (num(d.msrp) / landed).toFixed(2) + '×' : '—');
    set('edRev', d.msrp ? money(num(d.msrp) * num(d.edition || 150)) : '—');
    const P = d.pom, bi = P.sizes.indexOf(P.base);
    P.rows.forEach(r => P.sizes.forEach((s, i) => { if (s === P.base) return; const v = num(r.base) + (i - bi) * num(r.grade); set(`pom:${r.id}:_${s}`, P.unit === 'in' ? frac(v) : v.toFixed(1)); }));
    const refs = $('#tpRefs'); if (refs && d.refs.length && !refs.children.length) Promise.all(d.refs.map(id => Assets.get(id))).then(a => refs.innerHTML = a.filter(Boolean).map(s => `<img src="${s}" style="width:100%;aspect-ratio:1;object-fit:cover;border:1px solid #ddd7ca">`).join(''));
  },
  csv() {
    const d = S.current, q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, lines = [];
    lines.push(['DPP TECH PACK', d.styleNo, d.name, 'Rev ' + d.revisions.length, today()].map(q).join(','), '');
    lines.push('BILL OF MATERIALS'); lines.push(['Component', 'Material', 'Spec', 'Supplier', 'Qty', 'UoM', 'Unit $', 'Ext $'].map(q).join(','));
    d.bom.forEach(r => lines.push([r.component, r.material, r.spec, r.supplier, r.qty, r.uom, r.cost, (num(r.qty) * num(r.cost)).toFixed(2)].map(q).join(',')));
    lines.push('', 'POINTS OF MEASURE (' + d.pom.unit + ')'); const P = d.pom, bi = P.sizes.indexOf(P.base);
    lines.push(['POM', 'Description', 'Tol', ...P.sizes, 'Grade'].map(q).join(','));
    P.rows.forEach(r => lines.push([r.code, r.desc, r.tol, ...P.sizes.map((s, i) => (num(r.base) + (i - bi) * num(r.grade)).toFixed(3)), r.grade].map(q).join(',')));
    download(`${d.styleNo}_techpack.csv`, lines.join('\r\n'), 'text/csv');
  },
};
function artBBox(d, side) {
  const L = d.artwork[side].filter(l => !l.hidden); if (!L.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  L.forEach(l => { const a = l.rot * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), hw = (l.w * c + l.h * s) / 2, hh = (l.w * s + l.h * c) / 2; x0 = Math.min(x0, l.x - hw); x1 = Math.max(x1, l.x + hw); y0 = Math.min(y0, l.y - hh); y1 = Math.max(y1, l.y + hh); });
  const P = d.place[side], k = 14 / 1024 * P.s;
  return { w: (x1 - x0) * k, h: (y1 - y0) * k, top: P.top + y0 * k, cx: P.dx + ((x0 + x1) / 2 - 512) * k };
}
function artInks(d, side) { const s = new Set(); d.artwork[side].filter(l => !l.hidden).forEach(l => { if (l.color) s.add(l.color.toLowerCase()); if (l.type === 'shape') { if (l.fill !== 'none') s.add(l.fill.toLowerCase()); if (l.sw > 0) s.add(l.stroke.toLowerCase()); } if (l.outline > 0) s.add(l.outlineColor.toLowerCase()); }); return [...s]; }
// tech pack events
document.addEventListener('input', e => {
  const t = e.target; if (!t.closest('#tpScroll') || !S.current) return; const d = S.current;
  if (t.dataset.tp) { setPath(d, t.dataset.tp, t.type === 'number' ? num(t.value) : t.value); if (t.dataset.tp === 'name' || t.dataset.tp === 'status') renderCtx(); if (t.dataset.tp === 'pom.base') TechPack.render(); if (t.dataset.tp === 'factory') { const id = Sup.byName(t.value)?.id || ''; if (id !== (d.factoryId || '')) { d.factoryId = id; Sup.relink(t); } } }
  if (t.dataset.tbl) { const r = (t.dataset.tbl === 'pom' ? d.pom.rows : d[t.dataset.tbl]).find(x => x.id === t.dataset.id); r[t.dataset.f] = t.type === 'number' ? num(t.value) : t.value; if (t.dataset.f === 'supplier') { const id = Sup.byName(t.value)?.id || ''; if (id !== (r.supplierId || '')) { r.supplierId = id; Sup.relink(t); } } if (t.tagName === 'TEXTAREA') TechPack.fitCells(t.parentElement); if (t.dataset.f === 'hex') t.previousElementSibling?.style.setProperty('background', t.value); }
  if (t.dataset.tpnote) d[t.dataset.tpnote] = t.innerText;
  touch(); TechPack.calc();
});
document.addEventListener('change', e => { const t = e.target; if (t.matches?.('[data-fitref]') && S.current) { const d = S.current; Hist.before(d); d.pom.ref = t.value || null; touch(); Panels.studio(); } });
document.addEventListener('change', e => { const t = e.target; if (t.closest('#tpScroll') && t.dataset.tp === 'status') { S.current.status = t.value; touch(); renderCtx(); } });
document.addEventListener('click', e => {
  if (!e.target.closest('#tpScroll') || !S.current) return; const d = S.current;
  const add = e.target.closest('[data-add]')?.dataset.add;
  if (add) {
    const blank = { bom: { component: '', material: '', spec: '', supplier: '', qty: 1, uom: 'pc', cost: 0 }, colorways: { name: '', hex: '#000000', pantone: '', notes: '' }, construction: { area: '', method: '', spi: '', notes: '' }, revisions: { date: today(), author: Settings.get().designer, note: '' }, pom: { code: '', desc: '', tol: .25, base: 0, grade: 0 } }[add];
    (add === 'pom' ? d.pom.rows : d[add]).push(row(blank)); touch(); TechPack.render();
  }
  const ap = e.target.closest('[data-appr],[data-unappr]');
  if (ap) { const k = ap.dataset.appr ?? ap.dataset.unappr, el = TechPack.elements(d).find(x => x.key === k); d.approvals ||= {};
    if (ap.dataset.unappr != null) delete d.approvals[k]; else if (el) d.approvals[k] = { by: Settings.get().designer || 'DPP', at: today(), sig: TechPack.hash(TechPack.txt(el.spec)) };
    touch(); TechPack.render(); return; }
  const del = e.target.closest('[data-del]')?.dataset.del;
  if (del) { const [k, id] = del.split(':'); if (k === 'pom') d.pom.rows = d.pom.rows.filter(r => r.id !== id); else d[k] = d[k].filter(r => r.id !== id); touch(); TechPack.render(); }
});

/* =========================================================================
   13b. Image-prompt builder — drafts for ChatGPT image generation
   ========================================================================= */
const SHOTS = {
  ghost: 'Ghost-mannequin e-commerce photo, straight-on front view, garment shaped as if worn, no body visible',
  flat: 'Top-down flat lay on the floor, garment neatly arranged, sleeves slightly angled',
  model: 'On-model streetwear editorial, full outfit, candid pose, 35 mm lens, shallow depth of field',
  hero: 'Studio product hero shot, three-quarter angle, crisp edges',
  macro: 'Macro detail shot of the fabric and print, visible knit texture and thread',
};
const SCENES = {
  seamless: 'seamless pale studio backdrop (#EEF1F9)',
  ink: 'deep navy studio backdrop (#0A0B15)',
  dakar: 'Dakar rooftop at golden hour, warm low sun, city and ocean behind',
  stair: 'raw concrete stairwell, overcast daylight',
  night: 'city street at night, direct on-camera flash',
};
function promptSpec(d) {
  const isW = d.category === 'watch', g = d.garment, W = watchSpec(d);
  if (isW) {
    const mat = W.caseMat === 'wood' ? WOODS[W.caseWood].label.toLowerCase() + ' wood' : CASE_MATS[W.caseMat].label.toLowerCase();
    const dialTxt = { skeleton: 'fully skeletonized dial exposing the gears, bridges and red jewels of the movement', openheart: 'open-heart dial with a cut-out at 9 o\'clock showing the beating balance wheel', panda: 'panda chronograph dial with three contrasting sub-dials', rpanda: 'reverse-panda chronograph dial with three light sub-dials', sector: 'sector dial with concentric zones and a crosshair', guilloche: 'guilloché tapisserie-pattern dial', sunburst: 'sunburst dial', fume: 'fumé gradient dial fading to black at the edge', tropical: 'aged tropical dial with brown fading', enamel: 'glossy enamel dial', linen: 'linen-texture dial' }[W.dialStyle] || 'matte dial';
    const strapTxt = { woodlinks: `three-piece wood link bracelet in ${WOODS[W.strapWood].label.toLowerCase()} with ${WOODS[W.strapAccent].label.toLowerCase()} side links`, oyster: 'three-link oyster-style bracelet, brushed outer links and polished centre', jubilee: 'five-link jubilee-style bracelet', integrated: 'integrated H-link bracelet flowing from the case', mesh: 'Milanese mesh bracelet', leather: `${colorName(W.strapColor)} leather strap with ${colorName(W.strapColor2)} stitching`, rubber: `${colorName(W.strapColor)} FKM rubber strap`, nato: `${colorName(W.strapColor)} NATO strap with a ${colorName(W.strapColor2)} stripe` }[W.strap];
    const bez = W.shape !== 'round' ? '' : { diver: `, unidirectional diver bezel with ${colorName(W.bezelColor)} 60-minute insert`, gmt: `, 24-hour GMT bezel split ${colorName(W.bezelColor)} and ${colorName(W.bezelColor2)}`, tachy: `, ${colorName(W.bezelColor)} tachymeter bezel`, fluted: ', fluted polished bezel', gem: ', fully gem-set iced-out bezel', none: ', slim bezel-less case' }[W.bezelStyle] || '';
    if (W.head === 'shock') return `a chunky shock-resistant sports wristwatch in matte ${colorName(W.strapColor)} (${W.strapColor}) resin with an integrated resin strap, rounded-square raised bezel with four exposed ${CASE_MATS[W.caseMat]?.label.toLowerCase() || 'steel'} screws and moulded grip ribs, four guarded pushers; recessed ${colorName(W.dial)} face with ${W.display === 'anadigi' ? 'analog hands over a small' : 'a large'} ${W.lcd === 'neg' ? 'negative (dark) ' : ''}seven-segment LCD, ${colorName(W.accent)} accent print, small DPP mark. No other brand names or logos. Flat mineral glass, rugged and technical`;
    return `a ${W.dia} mm ${CASE_SHAPES[W.shape].toLowerCase()} wristwatch in ${mat}${bez}${W.crownGuards ? ', crown guards' : ''}; ${colorName(W.dial)} (${W.dial}) ${dialTxt}, ${NUMERALS[W.numerals].toLowerCase()}, ${HANDS[W.hands].toLowerCase()} hands in ${colorName(W.index)}, ${colorName(W.accent)} seconds hand${W.date !== 'none' ? `, date window at ${W.date} o'clock` : ''}; ${strapTxt}. Small text "N° ${String(W.editionNo).padStart(3, '0')}/${d.edition || 150}" on the dial. Sapphire crystal with crisp reflections, precise machining, realistic metal finishing`;
  }
  const noun = { tee: 'T-shirt', longsleeve: 'long-sleeve T-shirt', crewneck: 'crewneck sweatshirt', jacket: d.garment.jacketStyle === 'bomber' ? 'bomber jacket' : 'varsity jacket', shirt: 'long-sleeve button-up flannel shirt', hoodie: 'pullover hoodie', pants: `pair of ${d.garment.pantStyle === 'slim' ? 'slim' : 'straight'}-leg pants`, shorts: 'pair of shorts', boxers: 'pair of boxer briefs', socks: d.garment.sockStyle === 'noshow' ? 'pair of no-show socks' : 'pair of crew socks', scarf: 'wrap scarf with hood', balaclava: 'knit balaclava', duffle: 'barrel weekender duffle bag', satchel: 'mini crossbody satchel' }[d.category];
  const f = FABRICS[g.fabric], fit = FITS[g.fit].label.toLowerCase();
  const build = { tee: 'ribbed crew neck, dropped shoulders, twin-needle hems', longsleeve: 'ribbed crew neck, ribbed cuffs', crewneck: 'ribbed crew neck, ribbed cuffs and waistband', shirt: 'point collar on a stand, full button placket, barrel cuffs, shirttail hem, visible topstitching', jacket: d.garment.jacketStyle === 'bomber' ? 'knitted rib collar, cuffs and waistband, full-length metal zip, quilted lining' : 'knitted rib collar with tipping, snap front, rib cuffs and waistband, quilted lining', hoodie: 'lined hood with flat drawcords and metal aglets, kangaroo pocket, ribbed cuffs and waistband', pants: 'five-pocket construction, belt loops, shank button' + (d.garment.doubleWB === '1' ? ', ' + wb2Phrase(d.garment) : ''), shorts: 'elastic waistband with drawcords, side pockets' + (d.garment.doubleWB === '1' ? ', ' + wb2Phrase(d.garment) : ''), boxers: 'jacquard elastic waistband, contoured pouch, button fly', scarf: 'soft drape, rolled edges', duffle: 'rolled leather handles joined by a snap wrap, wrap-under handle straps, piped end panels, metal zip, detachable shoulder strap with pad, luggage tag', satchel: 'soft rounded body with a top flap, zip front pocket, webbing side gussets, adjustable webbing shoulder strap on D-rings, a thin gold topstitch line across the flap', balaclava: 'single eye opening, flatlock seams, bib hem', socks: 'ribbed cuff, Y-heel, terry footbed' + (d.garment.sockAccent === '1' ? ', contrast heel and toe' : '') + (num(d.garment.stripes) ? `, ${d.garment.stripes} athletic stripes below the cuff` : '') }[d.category];
  const parts = [`a ${fit}-fit ${noun} in ${colorName(g.color)} (${g.color.toUpperCase()}), ${f.label.split('·')[0].trim().toLowerCase()} (${f.gsm} gsm, ${f.comp.toLowerCase()})`, build];
  if (g.trim.toLowerCase() !== g.color.toLowerCase()) parts.push(`contrast ${colorName(g.trim)} rib trim`);
  if (isTop(d.category)) {
    const L = sleeveHex(g), R = sleeveHexR(g), body = g.color.toLowerCase();
    if (L.toLowerCase() !== R.toLowerCase()) parts.push(`split sleeves: ${colorName(L)} (${L.toUpperCase()}) left sleeve and ${colorName(R)} (${R.toUpperCase()}) right sleeve as worn`);
    else if (L.toLowerCase() !== body) parts.push(`contrast ${colorName(L)} (${L.toUpperCase()}) sleeves`);
  }
  (d.placements || []).forEach(p => parts.push(Places.describe(p)));
  if (isTop(d.category) && g.sleeveLogo && g.sleeveLogo !== 'none') parts.push(g.sleeveLogo === 'art' || g.sleeveLogo === 'text' ? `${g.sleeveLogo === 'art' ? 'custom artwork' : '"' + (g.sleeveText || 'DPP') + '"'} on the ${g.sleeveSide === 'both' ? 'sleeves' : 'sleeve'}` : g.sleeveLogo === 'word' ? `"DON'T POSTPONE PASSION" running down the ${g.sleeveSide === 'both' ? 'sleeves' : 'sleeve'}` : `the DPP logo on the ${g.sleeveSide === 'both' ? 'upper sleeves' : 'upper sleeve'}`);
  if (g.hangTag === '1') parts.push(`a ${colorName(g.tagColor || '#14172B')} DPP hang tag on a black string`);
  if (FINISHES[g.finish]?.phrase) parts.push(FINISHES[g.finish].phrase);
  if (DISTRESS[g.distress]?.phrase) parts.push(DISTRESS[g.distress].phrase);
  return parts.join(', ');
}
function promptGraphics(d) {
  if (d.category === 'watch') return (watchSpec(d).markers || 'applied') === 'applied' && watchSpec(d).head !== 'shock' ? 'The DPP logo as a small applied polished-metal emblem at 12 o\'clock, with raised applied hour markers.' : 'The DPP logo printed small at 12 o\'clock on the dial.';
  return ['front', 'back'].map(side => {
    const L = d.artwork[side].filter(l => !l.hidden); if (!L.length) return '';
    const P = d.place[side], bb = artBBox(d, side);
    const what = L.map(l => l.type === 'text' ? `the text "${l.text.replace(/\n/g, ' / ')}" in ${l.font === 'UnifrakturMaguntia' ? 'blackletter' : l.font.includes('Mono') ? 'monospace' : 'heavy sans-serif'} ${colorName(l.color)}` : l.type === 'mark' ? `the DPP logo in ${colorName(l.color)}` : l.type === 'shape' ? `a ${l.shape === 'ellipse' ? 'circle' : 'block'} outline` : 'the supplied graphic').join(', ');
    const where = side === 'front' ? (Math.abs(bb.cx) > 2 ? (bb.cx > 0 ? 'left chest' : 'right chest') : 'center chest') : (bb.top < 2 ? 'back neck' : 'upper back');
    return `${side === 'front' ? 'Front' : 'Back'}: ${what} — ${P.tech.toLowerCase()}, ${where}, about ${Math.round(bb.w)} in wide.`;
  }).filter(Boolean).join(' ') || 'Blank — no graphics.';
}
function buildPrompt(d, o) {
  const brand = o.logo ? ' The attached DPP logo image is the exact brand mark — reproduce it faithfully wherever the logo appears; do not redraw it, add letters or invent other logos.' : '';
  return [
    `Photorealistic product image for DPP (Don't Postpone Passion), a limited-run streetwear brand.`,
    `Subject: ${promptSpec(d)}.`,
    `Graphics: ${o.graphics.trim()}${brand}`,
    `Shot: ${SHOTS[o.shot]}. Setting: ${SCENES[o.scene]}. Soft directional light, true-to-life color.`,
    o.extra.trim() ? `Direction: ${o.extra.trim()}` : '',
    `Rules: no extra text, logos or watermarks; realistic seams, stitching and fabric texture; full product in frame. Aspect ratio ${o.aspect}.`,
  ].filter(Boolean).join('\n\n');
}
function promptModal(design) {
  const tmp = design || newDesign('tee');
  const o = { shot: tmp.category === 'watch' ? 'hero' : 'ghost', scene: 'seamless', aspect: '4:5', logo: true, extra: '', graphics: promptGraphics(tmp) };
  const sel = (id, obj, v) => `<select class="in" id="${id}">${Object.entries(obj).map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(typeof t === 'string' ? t.split(',')[0] : t.label)}</option>`).join('')}</select>`;
  modal(`<h2>Image prompt</h2><p class="sub">${design ? `From ${esc(design.styleNo)} — ${esc(design.name)}.` : 'New draft. Set the base, then save it as a design.'} Paste into ChatGPT image generation and attach the logo PNG for an exact mark.</p>
    ${design ? '' : `<div class="grid3"><div class="fld"><label>Piece</label><select class="in" id="pCat">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div><div class="fld"><label>Color</label><div class="row"><input type="color" id="pColor" value="${tmp.garment.color}"></div></div><div class="fld"><label>Fit</label>${sel('pFit', FITS, 'boxy')}</div></div>
      <div class="grid3" style="margin-top:10px"><div class="fld"><label>Fabric</label>${sel('pFab', FABRICS, tmp.garment.fabric)}</div><div class="fld"><label>Wash</label>${sel('pFin', FINISHES, 'none')}</div><div class="fld"><label>Distress</label>${sel('pDis', DISTRESS, 'none')}</div></div>`}
    <div class="grid3" style="margin-top:10px"><div class="fld"><label>Shot</label>${sel('pShot', SHOTS, o.shot)}</div><div class="fld"><label>Setting</label>${sel('pScene', SCENES, o.scene)}</div><div class="fld"><label>Aspect</label><select class="in" id="pAsp">${['4:5', '1:1', '3:2', '16:9', '9:16'].map(a => `<option>${a}</option>`).join('')}</select></div></div>
    <div class="fld" style="margin-top:10px"><label>Graphics</label><textarea class="in" id="pGfx" rows="2">${esc(o.graphics)}</textarea></div>
    <div class="fld" style="margin-top:10px"><label>Extra direction</label><input class="in" id="pExtra" placeholder="e.g. oversized drape, model mid-stride, gold chain"></div>
    <label class="row" style="margin-top:10px;gap:8px;font-size:12px"><input type="checkbox" id="pLogo" checked> I'll attach the DPP logo image</label>
    <div class="fld" style="margin-top:12px"><label>Prompt<b id="pLen"></b></label><textarea class="in mono" id="pOut" rows="9" style="font-size:11.5px"></textarea></div>
    <div class="acts" style="flex-wrap:wrap"><button class="btn" id="pLogoDl">Download logo PNG</button>${design && design.category !== 'watch' && design.artwork.front.length ? '<button class="btn" id="pArtDl">Front art PNG</button>' : ''}<a class="btn" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a>${design ? '' : '<button class="btn" id="pSave">Save as new design</button>'}<button class="btn primary" id="pCopy">Copy prompt</button></div>`, (m, close) => {
    const regen = () => {
      if (!design) { const cat = $('#pCat').value; if (cat !== tmp.category) { tmp.category = cat; $('#pGfx').value = promptGraphics(tmp); } Object.assign(tmp.garment, { color: $('#pColor').value, trim: $('#pColor').value, fit: $('#pFit').value, fabric: $('#pFab').value, finish: $('#pFin').value, distress: $('#pDis').value }); }
      Object.assign(o, { shot: $('#pShot').value, scene: $('#pScene').value, aspect: $('#pAsp').value, logo: $('#pLogo').checked, extra: $('#pExtra').value, graphics: $('#pGfx').value });
      $('#pOut').value = buildPrompt(tmp, o); $('#pLen').textContent = $('#pOut').value.length + ' chars';
    };
    m.addEventListener('input', e => { if (e.target.id !== 'pOut') regen(); }); m.addEventListener('change', e => { if (e.target.id !== 'pOut') regen(); });
    regen();
    $('#pCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#pOut').value); toast('Prompt copied'); } catch { $('#pOut').select(); toast('Select-all done — press Ctrl+C', true); } };
    $('#pLogoDl').onclick = () => { const c = document.createElement('canvas'), h = 2048, w = Math.round(h * Mark.aspect); c.width = w + 256; c.height = h + 256; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); Mark.draw(x, c.width / 2, c.height / 2, w, h, '#0A0B15'); download('DPP-logo.png', c.toDataURL('image/png')); };
    const ad = $('#pArtDl'); if (ad) ad.onclick = () => download(`${design.styleNo}_front_art.png`, Art.composite(design, 'front', 2048).toDataURL('image/png'));
    const sv = $('#pSave'); if (sv) sv.onclick = async () => { const d = newDesign(tmp.category); Object.assign(d.garment, tmp.garment); d.notes = 'Draft prompt:\n' + $('#pOut').value; S.designs.push(d); await DB.put('designs', d); close(); openDesign(d.id, 'studio'); };
  });
}

/* =========================================================================
   14. Settings, backup, gate, global wiring
   ========================================================================= */
function settingsModal() {
  const st = Settings.get();
  modal(`<h2>Settings</h2><p class="sub">Stored on this device only.</p>
    <div class="fld"><label>Designer name (tech pack, revisions)</label><input class="in" id="stDesigner" value="${esc(st.designer)}"></div>
    <div class="fld" style="margin-top:12px"><label>Anthropic API key — optional, powers the Claude read in Capture</label><input class="in mono" id="stKey" type="password" value="${esc(st.apiKey)}" placeholder="sk-ant-…" autocomplete="off"></div>
    <p class="hint" style="margin-top:6px">Saved in this browser's local storage and sent only to api.anthropic.com. Use a key with a spend limit; don't use this on a shared machine.</p>
    <div class="grid2" style="margin-top:16px"><button class="btn" id="stExport">Export full backup</button><button class="btn" id="stImport">Import backup / design</button></div>
    ${Cloud.on ? `<div class="team-box" style="margin-top:16px"><label class="cap">Team studio</label><p>Signed in as <b>${esc(Cloud.member.email)}</b> · project <span class="mono">${esc(Cloud.cfg.projectId)}</span>. Designs, notes and reviews sync for everyone on the studio list.</p><button class="btn sm" id="stOut">Sign out</button></div>`
      : `<div class="grid2" style="margin-top:8px"><button class="btn" id="stPin">Change PIN</button><button class="btn" id="stLock">Lock now</button></div>
    <details class="team-box" style="margin-top:16px"><summary class="cap">Team cloud · off on this device</summary><p class="hint" style="margin:8px 0">Normally on via <span class="mono">cloud-config.json</span> in the site. To test another Firebase project, paste its web config here.</p><textarea class="in mono" id="stCloud" rows="4" placeholder='{"apiKey":"…","authDomain":"…","projectId":"…","appId":"…"}'>${esc(localStorage.getItem('dpp.cloudConfig') || '')}</textarea><button class="btn sm" id="stCloudSave" style="margin-top:6px">Save + reload</button></details>`}
    <div class="acts"><button class="btn" data-x>Close</button><button class="btn primary" data-ok>Save</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-ok]', m).onclick = () => { Settings.set({ designer: $('#stDesigner').value.trim() || 'Kendrick', apiKey: $('#stKey').value.trim() }); close(); toast('Settings saved'); Presence.beat(); };
    $('#stExport').onclick = exportBackup; $('#stImport').onclick = () => $('#fileJson').click();
    if (Cloud.on) { $('#stOut').onclick = () => Cloud.signOut(); return; }
    $('#stPin').onclick = () => { localStorage.removeItem('dpp.pin'); sessionStorage.removeItem('dpp.unlocked'); location.reload(); };
    $('#stLock').onclick = () => { sessionStorage.removeItem('dpp.unlocked'); location.reload(); };
    $('#stCloudSave').onclick = () => { const v = $('#stCloud').value.trim(); if (!v) { localStorage.removeItem('dpp.cloudConfig'); location.reload(); return; } try { const j = JSON.parse(v); if (!j.apiKey || !j.projectId) throw 0; localStorage.setItem('dpp.cloudConfig', JSON.stringify(j)); location.reload(); } catch { toast('Paste the JSON config object from Firebase → Project settings → Your apps', true); } };
  });
}
async function exportBackup() {
  const assets = await DB.all('assets');
  download(`dpp-studio-backup-${today()}.json`, JSON.stringify({ app: 'dpp-studio', v: 1, exported: new Date().toISOString(), designs: S.designs, assets, comments: [...Notes.map.values()], suppliers: Sup.list, drops: Drops.list }), 'application/json');
}
async function importJSON(text) {
  const j = JSON.parse(text); let n = 0;
  const designs = j.designs || (j.design ? [j.design] : []);
  for (const a of j.assets || []) await DB.put('assets', a);
  for (const c of j.comments || []) if (!Notes.map.has(c.id)) { Notes.map.set(c.id, c); await DB.raw.put('comments', c); Cloud.setComment(c); }
  for (const d of designs) { const i = S.designs.findIndex(x => x.id === d.id); if (i >= 0) S.designs[i] = d; else S.designs.push(d); await DB.put('designs', d); n++; }
  for (const s of j.suppliers || []) { if (s.deleted || Sup.gone.has(s.id)) continue; const i = Sup.list.findIndex(x => x.id === s.id); if (i >= 0) { if ((Sup.list[i].updated || 0) > (s.updated || 0)) continue; Sup.list[i] = s; } else Sup.list.push(s); Sup.save(s, true); }
  for (const v of j.drops || []) { const i = Drops.list.findIndex(x => x.id === v.id); if (i >= 0) { if ((Drops.list[i].updated || 0) > (v.updated || 0)) continue; Drops.list[i] = v; } else Drops.list.push(v); Drops.save(v, true); }
  Art.thumbsDirty(); Library.render(); toast(`Imported ${n} design${n === 1 ? '' : 's'}`);
}
async function exportDesign() {
  const d = S.current, ids = new Set([...d.refs, ...(d.garment?.model ? [d.garment.model] : []), ...(d.garment?.sleeveArt ? [d.garment.sleeveArt] : []), ...['front', 'back'].flatMap(s => d.artwork[s].filter(l => l.asset).map(l => l.asset)), ...(d.placements || []).filter(p => p.asset).map(p => p.asset), ...(d.fonts || []).map(f => f.asset)]);
  const assets = (await Promise.all([...ids].map(id => DB.get('assets', id)))).filter(Boolean);
  download(`${d.styleNo}.json`, JSON.stringify({ app: 'dpp-studio', v: 1, design: d, assets }), 'application/json');
}
let pickCb = null;
function pickImage(cb) { pickCb = cb; $('#fileImg').value = ''; $('#fileImg').click(); }
$('#fileImg').onchange = async e => { const f = e.target.files[0]; if (f && pickCb) pickCb(await fileToDataURL(f)); };
$('#fileJson').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await importJSON(await f.text()); $('#modal').classList.remove('on'); } catch (err) { toast('Import failed: ' + err.message, true); } };

async function sha(s) {
  if (crypto?.subtle) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('dpp:' + s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  let h = 5381; for (const c of 'dpp:' + s) h = (h * 33 ^ c.charCodeAt(0)) >>> 0; return 'x' + h.toString(16);
}
function gate() {
  return new Promise(res => {
    $('#gateYear').textContent = 'Internal · ' + new Date().getFullYear();
    if (sessionStorage.getItem('dpp.unlocked')) { $('#gate').remove(); return res(); }
    const stored = localStorage.getItem('dpp.pin'); let first = null;
    if (!stored) $('#gateMsg').textContent = 'First run on this device. Set a 4–8 digit studio PIN.';
    $('#gateForm').onsubmit = async e => {
      e.preventDefault(); const v = $('#gatePin').value.trim(); $('#gatePin').value = '';
      if (!/^\d{4,8}$/.test(v)) { $('#gateErr').textContent = 'PIN is 4–8 digits.'; return; }
      if (!stored) {
        if (!first) { first = v; $('#gateMsg').textContent = 'Confirm the PIN.'; $('#gateErr').textContent = ''; return; }
        if (first !== v) { first = null; $('#gateMsg').textContent = 'Did not match. Set a 4–8 digit studio PIN.'; return; }
        localStorage.setItem('dpp.pin', await sha(v));
      } else if (await sha(v) !== stored) { $('#gateErr').textContent = 'Wrong PIN.'; return; }
      sessionStorage.setItem('dpp.unlocked', '1'); $('#gate').remove(); res();
    };
  });
}

function wire() {
  $$('#tabs button').forEach(b => b.onclick = () => { if (!FREE_VIEWS.includes(b.dataset.view) && !S.current) { toast('Open or create a design first'); return; } go(b.dataset.view); });
  $('#btnSettings').onclick = settingsModal;
  $('#btnNew').onclick = () => Library.newModal();
  $('#btnPrompt').onclick = () => promptModal(null);
  $$('#libFilter button').forEach(b => b.onclick = () => { S.filter = b.dataset.f; $$('#libFilter button').forEach(x => x.classList.toggle('on', x === b)); Library.render(); });
  $('#libStatus').innerHTML += STATUSES.map(s => `<option>${s}</option>`).join('');
  $('#libStatus').onchange = () => Library.render(); $('#libSearch').oninput = debounce(() => Library.render(), 120);
  $('#libReview').onclick = () => { S.reviewOnly = !S.reviewOnly; Library.render(); };
  $('#cards').addEventListener('click', e => {
    const card = e.target.closest('.card[data-id]'); if (!card) return; const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'dup') return Library.dup(card.dataset.id); if (act === 'del') return Library.del(card.dataset.id);
    openDesign(card.dataset.id);
  });
  $('#cards').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.id) openDesign(e.target.dataset.id); });
  $('#tpPrint').onclick = () => window.print();
  $('#tpJson').onclick = exportDesign; $('#tpCsv').onclick = () => TechPack.csv();
  $('#tpRenders').onclick = async () => { await Studio.captureRenders(); TechPack.render(); };
  $('#capPick').onclick = () => pickImage(u => Capture.load(u));
  const drop = $('#capDrop');
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { if (S.view === 'capture') { e.preventDefault(); drop.classList.add('over'); } }));
  ['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { drop.classList.remove('over'); }));
  document.addEventListener('drop', async e => { if (S.view !== 'capture' && S.view !== 'artwork') return; e.preventDefault(); const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/')); if (!f) return; const u = await fileToDataURL(f); S.view === 'capture' ? Capture.load(u) : Art.addImage(u, f.name); });
  document.addEventListener('dragover', e => { if (S.view === 'artwork') e.preventDefault(); });
  document.addEventListener('paste', async e => {
    if (e.target.matches('input,textarea,[contenteditable]')) return;
    const it = [...e.clipboardData.items].find(i => i.type.startsWith('image/')); if (!it) return; e.preventDefault();
    const u = await fileToDataURL(it.getAsFile());
    if (S.view === 'artwork' && S.current) Art.addImage(u, 'Pasted'); else { go('capture'); Capture.load(u); }
  });
  document.addEventListener('keydown', e => {
    const typing = !!e.target.matches?.('input,textarea,select,[contenteditable]');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow().then(() => toast('Saved')); return; }
    if (S.view === 'studio' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); Notes.setMode(!Notes.mode); return; }
    if (e.key === 'Escape' && Notes.mode) { Notes.setMode(false); return; }
    if (e.key === 'Escape' && Studio.pick) { Studio.endPick(); return; }
    if (S.view === 'studio' && !typing && (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) { e.preventDefault(); e.key.toLowerCase() === 'y' || e.shiftKey ? Hist.redo() : Hist.undo(); return; }
    if (S.view !== 'artwork' || typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? Art.redo() : Art.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); Art.redo(); return; }
    const s = Art.L.find(l => l.id === Art.sel); if (!s) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); Art.del(); }
    const st = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    if (mv) { e.preventDefault(); s.x += mv[0]; s.y += mv[1]; Art.changed(); }
  });
  addEventListener('beforeunload', () => { if (S.current) DB.put('designs', S.current); Cloud.flush(); });
  addEventListener('resize', () => Studio.ok && Studio.resize());
}

/* =========================================================================
   14b. Placements — a logo, any text, an image or a patch, placed anywhere on the
   piece by clicking it. Optional wrap: the art is cut into strips that walk the
   surface, so a wordmark bends round the side seam or a sleeve instead of smearing.
   d.placements[] = { id, kind: logo|text|image, text, font, color, w (in), rot, tech, wrap,
     patch ('' | woven | chenille | embroidered | leather | pvc), shape, bg, edge, asset,
     p, n, up (world, 1 unit = 10 in), zone, hpsIn, cfIn }
   ========================================================================= */
const PATCHES = [['woven', 'Woven patch'], ['chenille', 'Chenille patch'], ['embroidered', 'Embroidered patch'], ['leather', 'Leather patch'], ['pvc', 'PVC / rubber patch']];
const PATCH_SHAPES = [['rounded', 'Rounded rectangle'], ['rect', 'Rectangle'], ['circle', 'Circle / oval'], ['shield', 'Shield'], ['diecut', 'Die-cut to art']];
const Places = {
  sel: null,
  list(d = S.current) { return (d.placements ||= []); },
  label(p) { return p.kind === 'text' ? `“${(p.text || '').slice(0, 22)}”` : p.kind === 'image' ? 'Image' : 'DPP logo'; },
  describe(p) {
    const what = p.kind === 'text' ? `the text "${p.text}" in ${p.font}` : p.kind === 'image' ? 'a custom graphic' : 'the DPP logo';
    const how = p.patch ? `as a ${colorName(p.bg)} ${PATCHES.find(x => x[0] === p.patch)?.[1].toLowerCase() || 'patch'}` : `in ${colorName(p.color)} ${(p.tech || 'screen print').toLowerCase()}`;
    return `${what} ${how}, ${frac(p.w)} in wide, on the ${p.zone || 'garment'}${p.wrap ? ', wrapping around the curve' : ''}`;
  },
  // ---- art ----
  content(p, ink) { // returns {canvas, aspect} of the bare content, or null while an image loads
    if (p.kind === 'image') {
      const img = p.asset && Assets.img(p.asset, () => Studio.updateDecals()); if (!img) return null;
      const W = 1024, H = Math.max(8, Math.round(W * img.naturalHeight / img.naturalWidth));
      return TEX.canvas(W, H, x => x.drawImage(img, 0, 0, W, H));
    }
    if (p.kind === 'text') {
      const fam = `400 60px "${p.font || 'Archivo Black'}"`;
      if (!document.fonts.check(fam)) { if (!this._fl?.has(fam)) { (this._fl ||= new Set()).add(fam); document.fonts.load(fam).then(f => { if (f.length) Studio.updateDecals(); }); } }
      const fs = 220, probe = document.createElement('canvas').getContext('2d'); probe.font = `400 ${fs}px "${p.font || 'Archivo Black'}"`;
      const t = p.text || 'TEXT', tw = Math.ceil(probe.measureText(t).width) + fs * .3, H = Math.round(fs * 1.35);
      return TEX.canvas(tw, H, x => { x.font = `400 ${fs}px "${p.font || 'Archivo Black'}"`; x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, tw / 2, H / 2 + fs * .04); });
    }
    const W = 1024, H = Math.round(W / (Mark.aspect || 2));
    return TEX.canvas(W, H, x => Mark.draw(x, W / 2, H / 2, W, H, ink));
  },
  shapePath(x, shape, X, Y, w, h) {
    x.beginPath();
    if (shape === 'circle') x.ellipse(X + w / 2, Y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (shape === 'shield') { x.moveTo(X, Y); x.lineTo(X + w, Y); x.lineTo(X + w, Y + h * .55); x.quadraticCurveTo(X + w, Y + h * .85, X + w / 2, Y + h); x.quadraticCurveTo(X, Y + h * .85, X, Y + h * .55); x.closePath(); }
    else if (shape === 'rect') x.rect(X, Y, w, h);
    else x.roundRect(X, Y, w, h, Math.min(w, h) * .18);
  },
  art(p, ground) {
    const ink = p.color || (lum(ground) > .5 ? '#14172B' : '#EEF1F9');
    if (!p.patch) {
      const c = this.content(p, ink); if (!c) return null;
      return isStitch(p.tech) ? stitchify(c, p.tech, ground) : c;
    }
    // patch: content on a backing with a finished edge, soft shadow so it reads as sewn on
    const bg = p.bg || '#14172B', edge = p.edge || '#B98A4A', leather = p.patch === 'leather', pvc = p.patch === 'pvc';
    const cInk = leather ? shade(bg, -.35) : (p.color || (lum(bg) > .5 ? '#14172B' : '#EEF1F9'));
    let c = this.content(p, cInk); if (!c) return null;
    if (p.patch === 'embroidered' || p.patch === 'chenille') c = stitchify(c, p.patch === 'chenille' ? 'Chenille patch' : 'Flat embroidery', bg);
    const ar = c.height / c.width, shape = p.shape || 'rounded';
    const W = 1024, padX = shape === 'circle' ? .26 : .14, cw = W * (1 - padX * 2), ch = cw * ar, padY = shape === 'circle' ? W * .2 : shape === 'shield' ? W * .14 : W * .1;
    const H = Math.round(ch + padY * 2 + (shape === 'shield' ? W * .12 : 0)), m = 22, bw = pvc ? 0 : W * .028;
    return TEX.canvas(W + m * 2, H + m * 2, x => {
      x.translate(m, m);
      if (shape === 'diecut') { // backing follows the art silhouette, offset outward
        const sil = TEX.canvas(W, H, y => { y.drawImage(c, (W - cw) / 2, padY, cw, ch); });
        x.save(); x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 16; x.shadowOffsetY = 5;
        const off = W * .045; for (let a = 0; a < 16; a++) { const k = a / 16 * Math.PI * 2; x.drawImage(tint(sil, edge), Math.cos(k) * off, Math.sin(k) * off); }
        x.restore(); for (let a = 0; a < 16; a++) { const k = a / 16 * Math.PI * 2; x.drawImage(tint(sil, bg), Math.cos(k) * off * .55, Math.sin(k) * off * .55); }
      } else {
        x.save(); x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 16; x.shadowOffsetY = 5; this.shapePath(x, shape, 0, 0, W, H); x.fillStyle = edge; x.fill(); x.restore();
        this.shapePath(x, shape, bw, bw, W - bw * 2, H - bw * 2); x.fillStyle = bg; x.fill();
        if (!pvc && !leather) { x.save(); x.setLineDash([9, 7]); x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 2.5; this.shapePath(x, shape, bw * .5, bw * .5, W - bw, H - bw); x.stroke(); x.restore(); } // merrowed edge stitches
        if (leather) { x.save(); x.setLineDash([12, 9]); x.strokeStyle = shade(bg, .35); x.lineWidth = 4; this.shapePath(x, shape, W * .045, W * .045, W - W * .09, H - W * .09); x.stroke(); x.restore(); }
        if (p.patch === 'woven') { x.save(); x.globalAlpha = .07; x.fillStyle = '#fff'; for (let y = 0; y < H; y += 4) x.fillRect(0, y, W, 1.5); x.restore(); }
      }
      x.drawImage(c, (W - cw) / 2, padY, cw, ch);
    });
    function tint(cv, col) { return TEX.canvas(cv.width, cv.height, y => { y.drawImage(cv, 0, 0); y.globalCompositeOperation = 'source-in'; y.fillStyle = col; y.fillRect(0, 0, cv.width, cv.height); }); }
  },
  // ---- 3D ----
  basis(n, up, rot) {
    const z = new THREE.Vector3(...n).normalize();
    let y = new THREE.Vector3(...(up || [0, 1, 0])); y.addScaledVector(z, -y.dot(z)); if (y.lengthSq() < 1e-4) y.set(0, 0, z.y > 0 ? -1 : 1).addScaledVector(z, -z.dot(new THREE.Vector3(0, 0, 1))); y.normalize();
    let x = y.clone().cross(z).normalize();
    const a = THREE.MathUtils.degToRad(rot || 0), c = Math.cos(a), s = Math.sin(a), x2 = x.clone().multiplyScalar(c).addScaledVector(y, s), y2 = y.clone().multiplyScalar(c).addScaledVector(x, -s);
    return { x: x2, y: y2, z };
  },
  // Walk the surface from p along tangent t for dist (signed), re-projecting onto the mesh every step.
  walk(p0, n0, t0, dist) {
    let p = p0.clone(), n = n0.clone(), t = t0.clone(); const steps = Math.max(1, Math.ceil(Math.abs(dist) / .025)), ds = dist / steps, rc = new THREE.Raycaster();
    for (let k = 0; k < steps; k++) {
      const q = p.clone().addScaledVector(t, ds); rc.set(q.clone().addScaledVector(n, .3), n.clone().negate()); rc.far = .8;
      const hit = rc.intersectObjects(Studio.modelMeshes, false).sort((a, b) => a.point.distanceToSquared(q) - b.point.distanceToSquared(q))[0]; if (!hit) break;
      const fn = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); if (fn.dot(n) < 0) fn.negate();
      n.lerp(fn, .5).normalize(); t.addScaledVector(n, -t.dot(n)).normalize(); p.copy(hit.point);
    }
    return { p, n, t };
  },
  render(d) {
    const St = Studio; if (!St.modelMeshes?.length) return;
    for (const p of this.list(d)) {
      if (!p.p) continue;
      const P = new THREE.Vector3(...p.p), B = this.basis(p.n, p.up, p.rot), ground = this.groundAt(d, p);
      const art = this.art(p, ground); if (!art) continue;
      const tex = new THREE.CanvasTexture(art); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
      const w = num(p.w) / 10, h = w * art.height / art.width;
      const bump = p.patch ? (p.patch === 'chenille' ? 6 : p.patch === 'pvc' ? 4 : 3) : /Puff|embroider|Chenille/i.test(p.tech || '') ? 3 : false;
      const put = (pos, b, size, map) => {
        const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(b.x, b.y, b.z));
        St.modelMeshes.forEach(tg => {
          const m = St.detailDecal(pos, size, map, 0, false, bump, tg, e);
          if (!m.geometry.attributes.position?.count) { St.root.remove(m); m.geometry.dispose(); m.material.dispose(); return; }
          if (p.patch === 'pvc') { m.material.roughness = .35; m.material.clearcoat = .4; } else if (p.patch === 'leather') { m.material.roughness = .55; m.material.sheen = .1; }
          if (p.tech === 'Discharge') m.material.opacity = .82;
          St.decals.push(m);
        });
      };
      const depth = p.patch ? .26 : .3;
      if (!p.wrap || w < .25) { put(P, B, new THREE.Vector3(w, h, depth), tex); continue; }
      // wrap: strips ~1 in wide, each centred on the walked surface point, texture sliced to match (4% overlap hides joins)
      const N = clamp(Math.ceil(w / .1), 3, 48), seg = w / N, ov = 1.04;
      for (let i = 0; i < N; i++) {
        const off = (i + .5) * seg - w / 2, at = Math.abs(off) < 1e-6 ? { p: P, n: B.z, t: B.x } : this.walk(P, B.z, B.x.clone().multiplyScalar(Math.sign(off)), Math.abs(off));
        const tx = Math.sign(off) < 0 ? at.t.clone().negate() : at.t.clone(), z = at.n.clone(), y = z.clone().cross(tx).normalize(), x = y.clone().cross(z).normalize();
        const sl = tex.clone(); sl.repeat.set(seg * ov / w, 1); sl.offset.set((off - seg * ov / 2 + w / 2) / w, 0); sl.needsUpdate = true;
        put(at.p, { x, y, z }, new THREE.Vector3(seg * ov, h, depth), sl);
      }
    }
  },
  groundAt(d, p) { const g = d.garment; return p.zone === 'left sleeve' ? sleeveHex(g) : p.zone === 'right sleeve' ? sleeveHexR(g) : g.color; },
  zoneOf(pt, n) {
    const S = Studio.slv, x = pt.x;
    if (S && Math.abs(x) > S.torsoX * 1.02 && pt.y > S.torsoHem + .3) return x > 0 ? 'left sleeve' : 'right sleeve';
    if (Math.abs(n.x) > .75) return x > 0 ? 'left side' : 'right side';
    return n.z >= 0 ? 'front' : 'back';
  },
  // ---- editing ----
  add(kind) {
    const d = S.current; if (!d || d.category === 'watch') return;
    const g = d.garment, p = { id: uid('p_'), kind: kind === 'patch' ? 'logo' : kind, text: kind === 'text' ? "DON'T POSTPONE PASSION" : '', font: 'Archivo Black', color: '', w: kind === 'patch' ? 3.5 : kind === 'text' ? 8 : 4, rot: 0, tech: 'Screen print', wrap: false,
      patch: kind === 'patch' ? 'woven' : '', shape: 'rounded', bg: lum(g.color) > .5 ? '#14172B' : '#EEF1F9', edge: '#B98A4A', asset: '' };
    const place = () => Studio.pickOnce(hit => { this.setAt(p, hit); this.list(d).push(p); this.sel = p.id; touch(); Studio.updateDecals(); this.panel(); toast(`${this.label(p)} placed on the ${p.zone}`); }, `Click the piece where the ${kind === 'patch' ? 'patch' : kind} goes`);
    if (kind === 'image') return pickImage(async u => { p.asset = await Assets.put(u, 'placement'); place(); });
    place();
  },
  setAt(p, hit) {
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 0, 1);
    const cam = Studio.camera.up.clone(), up = Math.abs(n.y) > .9 ? new THREE.Vector3(0, 0, n.y > 0 ? -1 : 1) : cam;
    p.p = hit.point.toArray().map(v => +v.toFixed(4)); p.n = n.toArray().map(v => +v.toFixed(3)); p.up = up.toArray();
    p.zone = this.zoneOf(hit.point, n); p.hpsIn = +((Studio.P.h / 2 - hit.point.y) * 10).toFixed(2); p.cfIn = +(hit.point.x * 10).toFixed(2);
  },
  panel() {
    const L = $('#studioLeft'), d = S.current; if (!L || !d || d.category === 'watch') return;
    let sec = $('#plSec', L); if (!sec) { sec = document.createElement('div'); sec.className = 'sec'; sec.id = 'plSec'; const secs = $$('.sec', L), after = secs[3] || secs[secs.length - 1]; after ? after.after(sec) : L.appendChild(sec); }
    const items = this.list(d), cur = items.find(p => p.id === this.sel);
    const opt = (arr, v) => arr.map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    sec.innerHTML = `<h4><em>P</em>Logos, text &amp; patches<span class="r cap">${items.length || ''}</span></h4>
      <div class="grid2"><button class="btn sm" data-pladd="logo">+ Logo</button><button class="btn sm" data-pladd="text">+ Text</button><button class="btn sm" data-pladd="patch">+ Patch</button><button class="btn sm" data-pladd="image">+ Image</button></div>
      <div class="layers" style="margin-top:10px">${items.map(p => `<div class="layer${p.id === this.sel ? ' on' : ''}" data-pl="${p.id}"><span class="ty">${p.patch ? 'PATCH' : p.kind.toUpperCase()}</span><span class="nm">${esc(this.label(p))}</span><span class="mono" style="color:var(--muted);font-size:10px">${esc(p.zone || '')}</span></div>`).join('') || '<p class="hint">Add a logo, any text, an image or a patch, then click where it goes. Add as many as you like.</p>'}</div>
      ${cur ? `<div class="pl-ed">
        ${cur.kind === 'text' ? `<div class="fld"><label>Text</label><input class="in" data-pf="text" value="${esc(cur.text)}"></div><div class="fld" style="margin-top:8px"><label>Font</label><select class="in" data-pf="font">${Fonts.options(d, cur.font)}</select></div>` : ''}
        <div class="grid2" style="margin-top:8px"><div class="fld"><label>Width<b>${frac(num(cur.w))}"</b></label><input type="range" data-pf="w" data-num min=".5" max="22" step=".125" value="${cur.w}"></div><div class="fld"><label>Rotate<b>${cur.rot}°</b></label><input type="range" data-pf="rot" data-num min="-180" max="180" step="1" value="${cur.rot}"></div></div>
        <div class="grid2" style="margin-top:8px">${cur.kind === 'image' ? '<div></div>' : `<div class="fld"><label>Color</label><div class="row"><input type="color" data-pf="color" value="${cur.color || (lum(cur.patch ? cur.bg : this.groundAt(d, cur)) > .5 ? '#14172B' : '#EEF1F9')}"></div></div>`}
          <div class="fld"><label>Wrap around curves</label><select class="in" data-pf="wrap">${opt([['', 'Flat'], ['1', 'Wrap']], cur.wrap ? '1' : '')}</select></div></div>
        <div class="fld" style="margin-top:8px"><label>Made as</label><select class="in" data-pf="patch">${opt([['', 'Print / embroidery'], ...PATCHES], cur.patch)}</select></div>
        ${cur.patch ? `<div class="grid3" style="margin-top:8px"><div class="fld"><label>Shape</label><select class="in" data-pf="shape">${opt(PATCH_SHAPES, cur.shape)}</select></div><div class="fld"><label>Backing</label><input type="color" data-pf="bg" value="${cur.bg}"></div><div class="fld"><label>Edge</label><input type="color" data-pf="edge" value="${cur.edge}"></div></div>`
          : `<div class="fld" style="margin-top:8px"><label>Technique</label><select class="in" data-pf="tech">${opt(TECHNIQUES.filter(t => !/patch|Deboss|Emboss|Foil/i.test(t)).map(t => [t, t]), cur.tech)}</select></div>`}
        <p class="hint" style="margin-top:8px">${esc(cur.zone || '')} · ${cur.hpsIn != null ? frac(cur.hpsIn) + '" below HPS' : ''}${cur.cfIn != null && Math.abs(cur.cfIn) > .2 ? ` · ${frac(Math.abs(cur.cfIn))}" ${cur.cfIn > 0 ? 'wearer\'s left' : 'wearer\'s right'} of CF` : ''}</p>
        <div class="grid3" style="margin-top:8px"><button class="btn sm" data-pact="move">Move</button><button class="btn sm" data-pact="dup">Duplicate</button><button class="btn sm danger" data-pact="del">Delete</button></div>
      </div>` : ''}`;
    $$('[data-pladd]', sec).forEach(b => b.onclick = () => this.add(b.dataset.pladd));
    $$('[data-pl]', sec).forEach(el => el.onclick = () => { this.sel = this.sel === el.dataset.pl ? null : el.dataset.pl; this.panel(); });
    if (!cur) return;
    const redraw = debounce(() => Studio.updateDecals(), 90);
    $$('[data-pf]', sec).forEach(el => el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => {
      const f = el.dataset.pf; let v = el.value; if (el.dataset.num !== undefined) v = num(v); if (f === 'wrap') v = v === '1';
      if (f === 'font' && v === '__upload') { el.value = cur.font; Fonts.upload(d).then(name => { if (!name) return; cur.font = name; touch(); Studio.updateDecals(); this.panel(); }); return; }
      if (f === 'font') { document.fonts.load(`400 60px "${v}"`).then(() => Studio.updateDecals()); }
      cur[f] = v; touch(); redraw();
      if (el.type === 'range') { const b = el.closest('.fld').querySelector('label b'); if (b) b.textContent = f === 'w' ? frac(v) + '"' : v + '°'; }
      if (el.tagName === 'SELECT' || f === 'text') { const lab = $(`[data-pl="${cur.id}"] .nm`, sec); if (lab) lab.textContent = this.label(cur); }
      if (f === 'patch') this.panel();
    });
    $$('[data-pact]', sec).forEach(b => b.onclick = () => {
      const a = b.dataset.pact;
      if (a === 'del') { d.placements = items.filter(p => p !== cur); this.sel = null; touch(); Studio.updateDecals(); this.panel(); }
      if (a === 'dup') { const c = { ...structuredClone(cur), id: uid('p_') }; Studio.pickOnce(hit => { this.setAt(c, hit); items.push(c); this.sel = c.id; touch(); Studio.updateDecals(); this.panel(); }, 'Click where the copy goes'); }
      if (a === 'move') Studio.pickOnce(hit => { this.setAt(cur, hit); touch(); Studio.updateDecals(); this.panel(); }, 'Click the new spot');
    });
  },
};

/* =========================================================================
   15. Team cloud — Firebase Auth + Firestore, mirrored into IndexedDB.
   Turns on when cloud-config.json sits next to index.html (or a config is
   pasted in Settings). Without it the studio runs device-only, as before.
   Firestore layout:
     members/{email}   {name}                 — the allowlist; edit in the console
     designs/{id}      {body: JSON, media, updated, by, byName, session, name, status}
     media/{id__key}   chunked data URL       — thumb + tech pack renders
     assets/{id}       chunked data URL       — artwork images, refs, uploaded GLBs
     comments/{id}     pinned 3D notes + replies
     presence/{uid}    {name, designId, at}   — who's in which design
   ========================================================================= */
const FB_V = '12.6.0', CHUNK = 900000;
const core = d => JSON.stringify(d, (k, v) => ['thumb', 'renders', '_media', '_remoteMedia', 'updated', 'updatedByName'].includes(k) ? undefined : v);
const fp = s => s.length + ':' + s.slice(-48); // cheap fingerprint for big data URLs
const Cloud = {
  on: false, online: navigator.onLine, session: uid('s'), base: new Map(), timers: new Map(), pending: null,
  async config() {
    const ov = localStorage.getItem('dpp.cloudConfig');
    if (ov) try { const j = JSON.parse(ov); if (j.apiKey && j.projectId) return j; } catch { /* bad paste: ignore */ }
    if (location.protocol === 'file:') return null;
    try { const r = await fetch('cloud-config.json', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (j?.apiKey && j?.projectId) return j; } } catch { /* not configured */ }
    return null;
  },
  async load(cfg) {
    const u = m => `https://www.gstatic.com/firebasejs/${FB_V}/firebase-${m}.js`;
    const [app, A, F] = window.__fbMock || await Promise.all([import(u('app')), import(u('auth')), import(u('firestore'))]); // __fbMock: local sync test harness only
    this.A = A; this.F = F; this.cfg = cfg;
    this.app = app.initializeApp(cfg);
    this.auth = A.getAuth(this.app);
    this.db = F.initializeFirestore(this.app, { ignoreUndefinedProperties: true, localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
    addEventListener('online', () => { this.online = true; setSaved(true); }); addEventListener('offline', () => { this.online = false; setSaved(true); });
  },
  ref(...p) { return this.F.doc(this.db, ...p); },
  // Sign-in replaces the device PIN. Only emails listed in members/ get past it (enforced by firestore.rules).
  signIn() {
    return new Promise(res => {
      const A = this.A, err = m => { $('#gateErr').textContent = m; };
      $('#gateYear').textContent = 'Team studio · ' + new Date().getFullYear();
      $('#gateMsg').textContent = 'Sign in with the account Karim added to the studio.';
      $('#gateForm').style.display = 'none';
      const box = document.createElement('div'); box.className = 'g-auth';
      box.innerHTML = `<button class="btn primary block" id="gGoogle">Continue with Google</button>
        <details class="g-alt"><summary>Use email instead</summary><form id="gEmail" onsubmit="return false" autocomplete="on"><input class="in" id="gEm" type="email" placeholder="Email" autocomplete="username"><input class="in" id="gPw" type="password" placeholder="Password" autocomplete="current-password"><button class="btn block" type="submit">Sign in with email</button></form></details>`;
      $('#gateForm').after(box);
      const authMsg = e => ({ 'auth/popup-closed-by-user': 'Sign-in window closed.', 'auth/invalid-credential': 'Email or password is wrong.', 'auth/unauthorized-domain': 'This web address is not authorized in Firebase yet (Authentication → Settings → Authorized domains).', 'auth/operation-not-allowed': 'That sign-in method is off in Firebase (Authentication → Sign-in method).' }[e.code] || e.message);
      let done = false;
      A.onAuthStateChanged(this.auth, async user => {
        if (done || !user) return;
        const email = (user.email || '').toLowerCase();
        try {
          const m = await this.F.getDocFromServer(this.ref('members', email)).catch(() => this.F.getDoc(this.ref('members', email)));
          if (!m.exists()) throw new Error('not a member');
          done = true; this.user = user; this.member = { email, ...m.data() };
          Settings.set({ designer: this.member.name || user.displayName?.split(' ')[0] || email.split('@')[0] });
          this.on = true; $('#gate').remove(); res();
        } catch { err(`${email || 'This account'} isn't on the studio list. Ask Karim to add it.`); A.signOut(this.auth); }
      });
      $('#gGoogle').onclick = async () => { err(''); try { await A.signInWithPopup(this.auth, new A.GoogleAuthProvider()); } catch (e) { err(authMsg(e)); } };
      $('#gEmail').onsubmit = async () => { err(''); try { await A.signInWithEmailAndPassword(this.auth, $('#gEm').value.trim(), $('#gPw').value); } catch (e) { err(authMsg(e)); } };
    });
  },
  signOut() { this.flush(); this.A.signOut(this.auth).then(() => location.reload()); },
  start() {
    const F = this.F, col = n => F.collection(this.db, n);
    F.onSnapshot(col('designs'), s => this.onDesigns(s).catch(e => console.error('[cloud] designs', e)), e => this.fail(e));
    F.onSnapshot(col('comments'), s => s.docChanges().forEach(ch => ch.type === 'removed' ? Notes.removed(ch.doc.id) : Notes.remote({ id: ch.doc.id, ...ch.doc.data() })), e => this.fail(e));
    F.onSnapshot(col('suppliers'), s => Sup.snapshot(s), e => Sup.cloudErr(e)); // needs the suppliers rule in firestore.rules
    F.onSnapshot(col('drops'), s => Drops.snapshot(s), e => Drops.cloudErr(e)); // needs the drops rule in firestore.rules
    F.onSnapshot(col('members'), s => { this.members = s.docs.map(d => ({ email: d.id, ...d.data() })); }, () => { });
    F.onSnapshot(col('presence'), s => { Presence.all = s.docs.map(d => ({ uid: d.id, ...d.data() })); Presence.render(); }, () => { });
    Presence.start();
    addEventListener('visibilitychange', () => { if (document.hidden) this.flush(); });
  },
  fail(e) { console.error('[cloud]', e); toast('Cloud sync error: ' + (e.code === 'permission-denied' ? 'access denied — check firestore.rules and members/' : e.message), true); },
  async onDesigns(snap) {
    const own = new Set();
    for (const ch of snap.docChanges()) {
      const id = ch.doc.id;
      if (ch.type === 'removed') { this.dropLocal(id); continue; }
      const r = ch.doc.data(); if (ch.doc.metadata.hasPendingWrites || r.session === this.session) { own.add(id); continue; }
      await this.applyRemote(id, r);
    }
    if (!this.seeded && !snap.metadata.fromCache) { this.seeded = true; await this.seed(snap); }
    if (S.view === 'library') Library.render();
    if (S.view === 'drops') Drops.renderMain(); // a teammate's status, price or cost change moves the drop numbers
  },
  // First server snapshot: upload this device's designs the team hasn't got yet (one-time migration),
  // and drop local copies of designs someone deleted while this device was away.
  async seed(snap) {
    const ids = new Set(snap.docs.map(d => d.id)), key = 'dpp.cloudSeeded.' + this.cfg.projectId, first = !localStorage.getItem(key);
    for (const d of [...S.designs]) {
      if (ids.has(d.id)) continue;
      if (first) { await this.pushAssetsFor(d); this.push(d); } else this.dropLocal(d.id);
    }
    if (first) { for (const c of Notes.map.values()) this.setComment(c); localStorage.setItem(key, '1'); if (S.designs.length) toast(`Uploaded ${S.designs.length} design${S.designs.length === 1 ? '' : 's'} from this device to the team studio`); }
  },
  async applyRemote(id, r) {
    let body; try { body = JSON.parse(r.body); } catch { return; }
    const i = S.designs.findIndex(d => d.id === id), local = S.designs[i], rt = x => x?.review?.t || 0;
    // Review decisions win on their own clock, so an approval never gets lost under a teammate's later edit.
    if (local && rt(body) > rt(local)) {
      Object.assign(local, { review: body.review, status: body.status, revisions: body.revisions }); DB.raw.put('designs', local);
      if (local === S.current) renderCtx(); Review.badge();
      if ((local.updated || 0) >= (r.updated || 0)) { this.base.delete(id); this.pushSoon(local); }
    }
    if (local && (local.updated || 0) >= (r.updated || 0)) return;
    const merged = { ...body, id, updated: r.updated, updatedByName: r.byName, thumb: local?.thumb || null, renders: local?.renders || {}, _media: local?._media || {}, _remoteMedia: r.media || {} };
    if (local && rt(local) > rt(merged)) Object.assign(merged, { review: local.review, status: local.status, revisions: local.revisions });
    this.base.set(id, core(merged));
    if (local && local === S.current) {
      const strip = x => core({ ...x, review: 0, status: 0, revisions: 0 });
      local._remoteMedia = merged._remoteMedia;
      if (strip(local) !== strip(merged)) this.banner(merged); // their edits wait for you to choose
      else { local.updated = merged.updated; local.updatedByName = merged.updatedByName; DB.raw.put('designs', local); }
      return;
    }
    await this.syncMedia(merged, r.media || {}, ['thumb']);
    if (i >= 0) S.designs[i] = merged; else S.designs.push(merged);
    await DB.raw.put('designs', merged); Art.thumbsDirty();
  },
  dropLocal(id) {
    if (!S.designs.some(d => d.id === id)) return;
    S.designs = S.designs.filter(d => d.id !== id); DB.raw.del('designs', id);
    if (S.current?.id === id) { S.current = null; renderCtx(); go('library'); toast('That design was deleted by a teammate'); }
  },
  // Someone else saved the design you have open.
  banner(merged) {
    $('#syncBar')?.remove(); this.pending = merged; if (!merged) return;
    const b = document.createElement('div'); b.id = 'syncBar'; b.className = 'syncbar';
    b.innerHTML = `<span><b>${esc(merged.updatedByName || 'A teammate')}</b> saved a newer version of this design.</span><button class="btn sm primary" data-a="load">Load theirs</button><button class="btn sm" data-a="keep">Keep mine</button>`;
    document.body.appendChild(b);
    b.onclick = async e => {
      const a = e.target.dataset.a; if (!a) return; b.remove(); this.pending = null;
      if (a === 'keep') { await saveNow(); this.flush(); toast('Your version is now the latest'); return; }
      const i = S.designs.findIndex(d => d.id === merged.id); await this.ensureMedia(merged, merged._remoteMedia);
      S.designs[i] = merged; S.current = merged; await DB.raw.put('designs', merged);
      Art.reset(); Art.thumbsDirty(); renderCtx(); go(S.view);
    };
  },
  mirrorPut(store, v) { if (!this.on) return; if (store === 'designs') this.pushSoon(v); else if (store === 'assets') this.putBlob('assets', v.id, v.data, { name: v.name || '', created: v.created || Date.now() }); },
  mirrorDel(store, id) {
    if (!this.on || store !== 'designs') return;
    this.F.deleteDoc(this.ref('designs', id)).catch(e => this.fail(e));
    ['thumb', 'front', 'back', 'three'].forEach(k => this.delBlob('media', id + '__' + k));
  },
  // Writes are batched per design (2.5 s idle, 12 s max) to stay well inside the free tier.
  pushSoon(d) {
    const t = this.timers.get(d.id) || { first: Date.now() }; clearTimeout(t.h);
    t.d = d; t.h = setTimeout(() => this.flush(d.id), Date.now() - t.first > 12000 ? 0 : 2500); this.timers.set(d.id, t);
  },
  flush(id) { if (!this.on) return; for (const [k, t] of [...this.timers]) if (!id || k === id) { clearTimeout(t.h); this.timers.delete(k); this.push(t.d); } },
  push(d) {
    const c = core(d), media = { ...(d._media || {}) };
    for (const [k, v] of Object.entries({ thumb: d.thumb, ...(d.renders || {}) })) {
      if (!v || media[k]?.fp === fp(v)) continue;
      media[k] = { fp: fp(v), at: Date.now() }; this.putBlob('media', d.id + '__' + k, v, { design: d.id, k });
    }
    const mediaChanged = JSON.stringify(media) !== JSON.stringify(d._media || {}); d._media = media;
    if (this.base.get(d.id) === c && !mediaChanged) return; // nothing new for the team
    this.base.set(d.id, c);
    this.F.setDoc(this.ref('designs', d.id), { body: c, media, updated: d.updated || Date.now(), by: this.user.uid, byName: Settings.get().designer, session: this.session, name: d.name, status: d.status })
      .catch(e => this.fail(e));
  },
  // Big strings (data URLs) are split across chunk docs: Firestore caps a doc at 1 MiB.
  putBlob(col, id, data, meta = {}) {
    if (!data) return;
    const n = Math.ceil(data.length / CHUNK), F = this.F;
    for (let i = 0; i < n; i++) F.setDoc(this.ref(col, id, 'c', String(i).padStart(3, '0')), { d: data.slice(i * CHUNK, (i + 1) * CHUNK) }).catch(e => this.fail(e));
    F.setDoc(this.ref(col, id), { ...meta, n, len: data.length, at: Date.now() }).catch(e => this.fail(e));
  },
  async getBlob(col, id) {
    const F = this.F, head = await F.getDoc(this.ref(col, id)); if (!head.exists()) return null;
    const parts = await F.getDocs(F.collection(this.db, col, id, 'c'));
    const s = parts.docs.sort((a, b) => a.id.localeCompare(b.id)).map(p => p.data().d).join('');
    return s.length === head.data().len ? s : null; // incomplete upload — try again later
  },
  async delBlob(col, id) {
    try { const F = this.F, n = (await F.getDoc(this.ref(col, id))).data()?.n || 0; for (let i = 0; i < n; i++) F.deleteDoc(this.ref(col, id, 'c', String(i).padStart(3, '0'))); F.deleteDoc(this.ref(col, id)); } catch { /* already gone */ }
  },
  async fetchAsset(id) {
    try { const data = await this.getBlob('assets', id); if (!data) return undefined; const a = { id, name: '', data, created: Date.now() }; await DB.raw.put('assets', a); return a; } catch { return undefined; }
  },
  async pushAssetsFor(d) {
    const ids = new Set([...(d.refs || []), ...(d.garment?.model ? [d.garment.model] : []), ...(d.garment?.sleeveArt ? [d.garment.sleeveArt] : []), ...['front', 'back'].flatMap(s => (d.artwork?.[s] || []).filter(l => l.asset).map(l => l.asset)), ...(d.placements || []).filter(p => p.asset).map(p => p.asset), ...(d.fonts || []).map(f => f.asset)]);
    for (const id of ids) { const a = await DB.req('assets', 'readonly', o => o.get(id)); if (a) this.putBlob('assets', a.id, a.data, { name: a.name || '', created: a.created || Date.now() }); }
  },
  // Pull thumbs / renders whose stamp moved since this device last saw them.
  async syncMedia(d, remote, keys) {
    if (!this.on) return; const have = d._media || {};
    d._remoteMedia = remote;
    for (const k of keys || Object.keys(remote)) {
      if (!remote[k] || have[k]?.fp === remote[k].fp) continue;
      const v = await this.getBlob('media', d.id + '__' + k).catch(() => null); if (!v) continue;
      if (k === 'thumb') d.thumb = v; else (d.renders ||= {})[k] = v;
      have[k] = remote[k];
    }
    d._media = have;
  },
  async ensureMedia(d, remote) { if (this.on && (remote || d._remoteMedia)) { await this.syncMedia(d, remote || d._remoteMedia); DB.raw.put('designs', d); } },
  setComment(c) { if (this.on) this.F.setDoc(this.ref('comments', c.id), c).catch(e => this.fail(e)); },
};

/* Presence — who has which design open. One heartbeat a minute while the tab is visible. */
const Presence = {
  all: [],
  start() { this.beat(); setInterval(() => { if (!document.hidden) this.beat(); }, 60000); addEventListener('pagehide', () => this.leave()); },
  beat() { if (!Cloud.on) return; Cloud.F.setDoc(Cloud.ref('presence', Cloud.user.uid), { name: Settings.get().designer, designId: S.current?.id || '', at: Date.now() }).catch(() => { }); },
  leave() { if (Cloud.on) Cloud.F.setDoc(Cloud.ref('presence', Cloud.user.uid), { name: Settings.get().designer, designId: '', at: 0 }).catch(() => { }); },
  others(id) { return Cloud.on ? this.all.filter(p => p.uid !== Cloud.user.uid && p.designId === id && Date.now() - p.at < 150000) : []; },
  chips(id) { return this.others(id).map(p => `<span class="mono-av" title="${esc(p.name)} is in this design">${esc((p.name || '?')[0].toUpperCase())}</span>`).join(''); },
  render() {
    const el = $('#ctxPeople'); if (el && S.current) el.innerHTML = this.chips(S.current.id);
    if (S.view === 'library') $$('#cards .card[data-id]').forEach(c => { const p = $('.people', c); if (p) p.innerHTML = this.chips(c.dataset.id); });
  },
};

/* Review — send for review, approve (moves the status one stage on) or request changes.
   Every action lands in the design's revision log, so the tech pack carries the history. */
const NEXT_STATUS = { Concept: 'Sampling', Sampling: 'Approved', Revision: 'Approved', Approved: 'Production', Production: 'Production' };
const Review = {
  me: () => Cloud.on ? Cloud.user.uid : 'local',
  name: () => Settings.get().designer,
  forMe: d => d.review?.state === 'pending' && (!Cloud.on || d.review.byId !== Review.me()),
  chip(d) {
    const r = d.review; if (!r?.state) return '';
    const t = r.state === 'pending' ? (this.forMe(d) ? 'Needs your review' : 'In review') : r.state === 'changes' ? 'Changes requested' : 'Approved';
    return `<span class="rv-chip" data-rv="${r.state}${this.forMe(d) ? ' me' : ''}">${t}</span>`;
  },
  controls(d) {
    const r = d.review || {}, who = n => esc(n || 'teammate');
    if (r.state === 'pending' && this.forMe(d)) return `<span class="rv-note" title="${esc(r.note || '')}">${who(r.byName)} asks for review${r.note ? ': ' + esc(r.note) : ''}</span><button class="btn sm" data-rv="changes" title="Send back with a note">Changes</button><button class="btn sm primary" data-rv="approve" title="${esc((r.byName || 'Teammate') + ' asks for review' + (r.note ? ': ' + r.note : ''))}">Approve → ${NEXT_STATUS[d.status]}</button>`;
    if (r.state === 'pending') return `<span class="rv-chip" data-rv="pending">Waiting on review</span><button class="btn sm" data-rv="withdraw">Withdraw</button>`;
    const tag = r.state === 'changes' ? `<span class="rv-chip" data-rv="changes" title="${esc(r.note || '')}">Changes · ${who(r.decidedBy)}</span>` : r.state === 'approved' ? `<span class="rv-chip" data-rv="approved">Approved · ${who(r.decidedBy)}</span>` : '';
    return tag + `<button class="btn sm" data-rv="request">Send for review</button>`;
  },
  wire(d) {
    $$('#ctxReview [data-rv]').forEach(b => b.tagName === 'BUTTON' && (b.onclick = () => this[b.dataset.rv](d)));
  },
  commit(d, review, note, status) {
    if (status) d.status = status;
    d.review = { ...review, t: Date.now() }; d.revisions = [...(d.revisions || []), row({ date: today(), author: this.name(), note })];
    d.updated = Date.now(); d.updatedByName = this.name();
    DB.put('designs', d); Cloud.flush(d.id);
    renderCtx(); if (S.view === 'library') Library.render(); if (S.view === 'techpack') TechPack.render(); Review.badge();
  },
  ask(title, sub, okLabel, required) {
    return new Promise(res => modal(`<h2>${esc(title)}</h2><p class="sub">${esc(sub)}</p><div class="fld"><textarea class="in" id="rvNote" rows="4" placeholder="${required ? 'What needs to change?' : 'Optional: what to look at'}"></textarea></div>
      <div class="acts"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`, (m, close) => {
      $('[data-x]', m).onclick = () => { close(); res(null); };
      $('[data-ok]', m).onclick = () => { const v = $('#rvNote').value.trim(); if (required && !v) { $('#rvNote').focus(); return; } close(); res(v); };
      $('#rvNote').focus();
    }));
  },
  async request(d) {
    const note = await this.ask('Send for review', `${d.styleNo} — ${d.name}. Your teammate sees it flagged in their Library.`, 'Send', false); if (note === null) return;
    await saveNow();
    this.commit(d, { state: 'pending', byId: this.me(), byName: this.name(), at: Date.now(), note }, 'Sent for review' + (note ? ': ' + note : ''));
    toast('Sent for review');
  },
  withdraw(d) { this.commit(d, { state: '' }, 'Review request withdrawn'); },
  approve(d) {
    const from = d.status, to = NEXT_STATUS[from];
    this.commit(d, { ...d.review, state: 'approved', decidedBy: this.name(), decidedAt: Date.now() }, `Approved by ${this.name()}` + (to !== from ? ` · ${from} → ${to}` : ''), to);
    toast(to !== from ? `Approved · moved to ${to}` : 'Approved');
  },
  async changes(d) {
    const note = await this.ask('Request changes', 'This goes back to the designer with your note, and lands in the notes thread.', 'Send back', true); if (note === null) return;
    const to = ['Sampling', 'Approved', 'Production'].includes(d.status) ? 'Revision' : d.status;
    this.commit(d, { ...d.review, state: 'changes', decidedBy: this.name(), decidedAt: Date.now(), note }, `Changes requested by ${this.name()}: ${note}`, to);
    Notes.add({ designId: d.id, text: note, pos: null });
    toast('Sent back with your note');
  },
  badge() {
    const n = S.designs.filter(d => this.forMe(d)).length, tab = $('#tabs button[data-view="library"]'); if (!tab) return;
    let b = $('.tbadge', tab); if (!n) { b?.remove(); } else { if (!b) { b = document.createElement('i'); b.className = 'tbadge'; tab.appendChild(b); } b.textContent = n; }
    const f = $('#libReview'); if (f) { f.textContent = `Needs review${n ? ' · ' + n : ''}`; f.classList.toggle('on', !!S.reviewOnly); }
  },
};

/* Notes — comments pinned to a point on the 3D model, with replies and resolve.
   Pins are stored in world space for the design's own build, plus the camera view to fly back to. */
const Notes = {
  map: new Map(), mode: false, open: null, showResolved: false, els: new Map(),
  async load() { (await DB.all('comments')).forEach(c => this.map.set(c.id, c)); },
  for(id) { return [...this.map.values()].filter(c => c.designId === id).sort((a, b) => a.at - b.at); },
  openCount(id) { let n = 0; for (const c of this.map.values()) if (c.designId === id && !c.resolved) n++; return n; },
  add(p) {
    const c = { id: uid('c_'), resolved: false, replies: [], by: Review.me(), byName: Review.name(), at: Date.now(), updated: Date.now(), pos: null, nrm: null, cam: null, tgt: null, ...p };
    this.map.set(c.id, c); DB.raw.put('comments', c); Cloud.setComment(c); this.changed(c.designId); return c;
  },
  patch(c, fields, cloudFields) {
    Object.assign(c, fields, { updated: Date.now() }); DB.raw.put('comments', c);
    if (Cloud.on) Cloud.F.updateDoc(Cloud.ref('comments', c.id), { ...(cloudFields || fields), updated: c.updated }).catch(e => Cloud.fail(e));
    this.changed(c.designId);
  },
  reply(c, text) { const r = { by: Review.me(), byName: Review.name(), at: Date.now(), text }; this.patch(c, { replies: [...(c.replies || []), r] }, Cloud.on ? { replies: Cloud.F.arrayUnion(r) } : null); },
  resolve(c, v) { this.patch(c, { resolved: v, resolvedBy: v ? Review.name() : '' }); },
  del(c) { this.map.delete(c.id); DB.raw.del('comments', c.id); if (Cloud.on) Cloud.F.deleteDoc(Cloud.ref('comments', c.id)).catch(e => Cloud.fail(e)); if (this.open === c.id) this.open = null; this.changed(c.designId); },
  dropDesign(id) { this.for(id).forEach(c => this.del(c)); },
  remote(c) { const l = this.map.get(c.id); if (l && (l.updated || 0) > (c.updated || 0)) return; this.map.set(c.id, c); DB.raw.put('comments', c); this.changed(c.designId); },
  removed(id) { const c = this.map.get(id); if (!c) return; this.map.delete(id); DB.raw.del('comments', id); this.changed(c.designId); },
  changed(designId) {
    if (S.current?.id === designId && S.view === 'studio') this.renderPanel();
    if (S.view === 'library') Library.render();
  },
  setMode(v) {
    this.mode = v; $('#btnNote')?.classList.toggle('on', v); $('#stage')?.classList.toggle('noting', v);
    $('#noteHint')?.classList.toggle('on', v); if (!v) $('#noteCompose')?.remove();
    if (S.view === 'studio') this.renderPanel();
  },
  // Stage click in note mode: raycast onto the model and open the composer there.
  pick(e) {
    const St = Studio, cv = St.renderer.domElement, r = cv.getBoundingClientRect();
    const ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, St.camera);
    const hit = rc.intersectObject(St.root, true).find(h => h.object.visible && h.object.isMesh); if (!hit) { toast('Click on the piece itself to pin a note'); return; }
    const nrm = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 0, 1);
    this.compose(e.clientX - r.left, e.clientY - r.top, { pos: hit.point.toArray().map(v => +v.toFixed(4)), nrm: nrm.toArray().map(v => +v.toFixed(3)), cam: St.camera.position.toArray(), tgt: St.controls.target.toArray() });
  },
  compose(x, y, at) {
    $('#noteCompose')?.remove();
    const f = document.createElement('div'); f.id = 'noteCompose'; f.className = 'ncompose';
    f.style.left = Math.min(x + 14, $('#stage').clientWidth - 290) + 'px'; f.style.top = Math.min(y - 10, $('#stage').clientHeight - 150) + 'px';
    f.innerHTML = `<textarea class="in" rows="3" placeholder="Note for this spot — e.g. drop the logo 1 in"></textarea><div class="row"><span class="cap">Ctrl+Enter to post</span><span style="flex:1"></span><button class="btn sm" data-x>Cancel</button><button class="btn sm primary" data-ok>Post</button></div>`;
    $('#stage').appendChild(f); const ta = $('textarea', f); ta.focus();
    const post = () => { const t = ta.value.trim(); if (!t) return ta.focus(); const c = this.add({ designId: S.current.id, text: t, ...at }); this.open = c.id; this.setMode(false); this.renderPanel(); };
    $('[data-ok]', f).onclick = post; $('[data-x]', f).onclick = () => f.remove();
    ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) post(); if (e.key === 'Escape') f.remove(); };
  },
  // Fly the camera back to where the note was written.
  focus(id) {
    const c = this.map.get(id); if (!c) return; this.open = id; this._fr = true; this.renderPanel();
    if (!c.cam || !Studio.ok) return;
    const cam = Studio.camera, ctl = Studio.controls, p0 = cam.position.clone(), t0 = ctl.target.clone(), p1 = new THREE.Vector3(...c.cam), t1 = new THREE.Vector3(...c.tgt), t = performance.now();
    Studio.spin = false; $('#btnSpin')?.classList.remove('on');
    const step = () => { const k = Math.min(1, (performance.now() - t) / 450), e = 1 - Math.pow(1 - k, 3); cam.position.lerpVectors(p0, p1, e); ctl.target.lerpVectors(t0, t1, e); ctl.update(); if (k < 1) requestAnimationFrame(step); };
    step();
  },
  // Called every frame from the studio loop: keep pin markers glued to the model.
  tick() {
    const host = $('#pins'); if (!host || !S.current) return;
    const list = this.for(S.current.id), w = host.clientWidth, h = host.clientHeight, cam = Studio.camera, v = new THREE.Vector3(), n = new THREE.Vector3(), to = new THREE.Vector3();
    const live = new Set();
    list.forEach((c, i) => {
      if (!c.pos || (c.resolved && !this.showResolved)) return; live.add(c.id);
      let el = this.els.get(c.id); if (!el) { el = document.createElement('button'); el.className = 'npin'; el.onclick = () => this.focus(c.id); host.appendChild(el); this.els.set(c.id, el); }
      el.textContent = i + 1; el.title = `${c.byName}: ${c.text}`;
      v.fromArray(c.pos).project(cam); const vis = v.z < 1;
      n.fromArray(c.nrm || [0, 0, 1]); to.fromArray(c.pos).sub(cam.position).negate();
      el.style.display = vis ? '' : 'none'; el.style.transform = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px,${((1 - v.y) / 2 * h).toFixed(1)}px)`;
      el.classList.toggle('back', n.dot(to) < 0); el.classList.toggle('on', this.open === c.id); el.classList.toggle('res', !!c.resolved);
    });
    for (const [id, el] of this.els) if (!live.has(id)) { el.remove(); this.els.delete(id); }
  },
  clearPins() { for (const el of this.els.values()) el.remove(); this.els.clear(); },
  renderPanel() {
    const sec = $('#noteSec'), d = S.current; if (!sec || !d) return;
    const all = this.for(d.id), open = all.filter(c => !c.resolved), shown = this.showResolved ? all : open, idx = c => all.indexOf(c) + 1;
    const when = t => `<span class="mono t">${ago(t)}</span>`;
    sec.innerHTML = `<h4><em>N</em>Notes<span class="r cap">${open.length} open</span></h4>
      <button class="btn sm block${this.mode ? ' on' : ''}" id="nPin">${this.mode ? 'Click the model to place the note' : 'Pin a note on the model'} <kbd>N</kbd></button>
      <div class="nlist">${shown.map(c => `<div class="note${c.resolved ? ' res' : ''}${this.open === c.id ? ' on' : ''}" data-n="${c.id}">
        <div class="nh"><b class="num">${c.pos ? idx(c) : '·'}</b><span class="who">${esc(c.byName)}</span>${when(c.at)}<span style="flex:1"></span>
          <label class="nres" title="${c.resolved ? 'Resolved by ' + esc(c.resolvedBy || '') : 'Mark resolved'}"><input type="checkbox" data-res ${c.resolved ? 'checked' : ''}>${c.resolved ? 'Resolved' : 'Resolve'}</label></div>
        <p>${esc(c.text)}</p>
        ${(c.replies || []).map(r => `<div class="nreply"><span class="who">${esc(r.byName)}</span>${when(r.at)}<p>${esc(r.text)}</p></div>`).join('')}
        ${this.open === c.id ? `<div class="row nrow"><input class="in" data-reply placeholder="Reply"><button class="btn sm" data-send>Reply</button>${c.by === Review.me() ? '<button class="btn sm danger" data-del>Delete</button>' : ''}</div>` : ''}
      </div>`).join('') || `<p class="hint">No ${this.showResolved ? '' : 'open '}notes. Press <kbd>N</kbd>, then click the piece where something needs to change.</p>`}</div>
      <div class="row" style="margin-top:8px"><input class="in" id="nGeneral" placeholder="General note (no pin)"><button class="btn sm" id="nGenAdd">Add</button></div>
      ${all.length > open.length ? `<label class="row cap" style="margin-top:8px;gap:6px"><input type="checkbox" id="nShowRes" ${this.showResolved ? 'checked' : ''}> Show ${all.length - open.length} resolved</label>` : ''}`;
    $('#nPin').onclick = () => this.setMode(!this.mode);
    const gen = () => { const t = $('#nGeneral').value.trim(); if (!t) return; this.add({ designId: d.id, text: t }); };
    $('#nGenAdd').onclick = gen; $('#nGeneral').onkeydown = e => { if (e.key === 'Enter') gen(); };
    const sr = $('#nShowRes'); if (sr) sr.onchange = () => { this.showResolved = sr.checked; this.renderPanel(); };
    $$('.note', sec).forEach(el => {
      const c = this.map.get(el.dataset.n);
      el.onclick = e => { if (e.target.closest('input,button,label')) return; this.open === c.id ? (this.open = null, this.renderPanel()) : this.focus(c.id); };
      $('[data-res]', el).onchange = e => this.resolve(c, e.target.checked);
      const rp = $('[data-reply]', el), send = () => { const t = rp.value.trim(); if (t) this.reply(c, t); };
      if (rp) { $('[data-send]', el).onclick = send; rp.onkeydown = e => { if (e.key === 'Enter') send(); }; if (this._fr) { rp.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); this._fr = false; } }
      const del = $('[data-del]', el); if (del) del.onclick = async () => { if (await confirmBox('Delete this note?', c.text, 'Delete')) this.del(c); };
    });
  },
};

/* =========================================================================
   16. Suppliers — vetting, lookup and a finder tethered to the tech pack.
   Every BOM row and the factory field can link to a supplier record; the tech
   pack's Sourcing page reads status, certificates, MOQ and distance back from it.
   Distances are straight-line miles to the DPP hubs (Danville, Greensboro, Raleigh).
   ========================================================================= */
const SUP_TYPES = ['Cut & sew', 'Blanks', 'Screen print', 'Embroidery', 'DTG / DTF', 'Knit mill / fabric', 'Trims & labels', 'Packaging', 'Leather goods', 'Watch / OEM'];
const SUP_STATUS = ['Lead', 'Contacted', 'Vetting', 'Sampling', 'Approved', 'Preferred', 'Paused', 'Rejected'];
const SUP_CERTS = ['WRAP', 'amfori BSCI', 'SMETA', 'SA8000', 'OEKO-TEX Standard 100', 'GOTS', 'GRS', 'ISO 9001', 'Fair Trade'];
const VET_STEPS = [['call', 'Intro call'], ['caps', 'Capabilities confirmed in writing'], ['refs', 'Two brand references checked'], ['price', 'Price sheet + MOQ in writing'], ['sample', 'Sample ordered'], ['approved', 'Sample approved against the tech pack'], ['visit', 'Visit or live video walkthrough'], ['terms', 'Terms signed: payment, QC / AQL, IP']];
const RED_FLAGS = [['origin', "Can't say where fabric is knit, dyed and finished"], ['cert', 'No current certificate or audit (over 12 months)'], ['video', 'Refuses a visit or video walkthrough'], ['upfront', 'Wants 100% up front'], ['miss', 'Sample missed the tech pack'], ['late', 'Missed an agreed date'], ['qc', 'Pushes back on written QC / AQL terms']];
const SCORE_KEYS = [['quality', 'Quality', 3], ['accuracy', 'Sample accuracy', 2.5], ['comms', 'Communication', 2], ['price', 'Price', 2], ['speed', 'Speed', 1.5], ['compliance', 'Compliance', 1]];
const HUBS = { danville: { label: 'Danville', ll: [36.586, -79.395] }, greensboro: { label: 'Greensboro', ll: [36.0726, -79.792] }, raleigh: { label: 'Raleigh', ll: [35.7796, -78.6382] } };
const CITY_LL = { 'danville, va': [36.586, -79.395], 'martinsville, va': [36.6915, -79.8725], 'rocky mount, va': [36.9976, -79.892], 'south boston, va': [36.6987, -78.9014], 'lynchburg, va': [37.4138, -79.1422], 'roanoke, va': [37.271, -79.9414], 'richmond, va': [37.5407, -77.436], 'greensboro, nc': [36.0726, -79.792], 'gibsonville, nc': [36.1057, -79.5423], 'burlington, nc': [36.0957, -79.4378], 'high point, nc': [35.9557, -80.0053], 'thomasville, nc': [35.8826, -80.082], 'winston-salem, nc': [36.0999, -80.2442], 'asheboro, nc': [35.7079, -79.8136], 'raleigh, nc': [35.7796, -78.6382], 'durham, nc': [35.994, -78.8986], 'chapel hill, nc': [35.9132, -79.0558], 'cary, nc': [35.7915, -78.7811], 'charlotte, nc': [35.2271, -80.8431], 'mount gilead, nc': [35.2146, -80.0028], 'asheville, nc': [35.5951, -82.5515], 'morganton, nc': [35.7454, -81.6848], 'valdese, nc': [35.7429, -81.5637], 'salem, va': [37.2935, -80.0548], 'wilmington, nc': [34.2257, -77.9447], 'washington, dc': [38.9072, -77.0369], 'atlanta, ga': [33.749, -84.388], 'new york, ny': [40.7128, -74.006], 'fall river, ma': [41.7015, -71.155], 'los angeles, ca': [34.0522, -118.2437], 'porto, portugal': [41.1579, -8.6291], 'barcelos, portugal': [41.5388, -8.6151], 'sialkot, pakistan': [32.4945, 74.5229], 'lahore, pakistan': [31.5204, 74.3587], 'karachi, pakistan': [24.8607, 67.0011], 'dakar, senegal': [14.7167, -17.4677] };
const milesBetween = (a, b) => { if (!a || !b) return null; const r = x => x * Math.PI / 180, h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2; return 2 * 3958.8 * Math.asin(Math.sqrt(h)); };
// Which supplier types can do a decoration technique
const TECH_TYPE = t => /embroider|chenille|patch/i.test(t) ? 'Embroidery' : /DTG|Heat transfer/i.test(t) ? 'DTG / DTF' : /Deboss|Emboss/i.test(t) ? 'Leather goods' : 'Screen print';
// Seed leads from the Nov 23 2026 research pass. Every one starts as an unverified Lead: confirm before trusting any detail.
const SUP_SEED_V = '2026-12-14';
const SUP_SEED = (() => {
  const src = 'Web research 2026-11-23 (directory / site listing). Unverified: confirm capabilities, minimums and contact before relying on it.';
  const L = (id, name, city, types, extra = {}) => ({ id: 'seed-' + id, name, city, ll: CITY_LL[city.toLowerCase()] || null, types, source: src, ...extra });
  return [
    L('kgg', 'KG Graphics', 'Danville, VA', ['Screen print', 'Embroidery'], { website: 'https://kg-graphics.net/', notes: 'Woman-owned design + print shop, founded 2009. Says low minimums and ships nationwide. Closest decorator to Galileo / home base.' }),
    L('markii', 'MarKii Custom Prints', 'Danville, VA', ['Screen print', 'Embroidery'], { listing: 'https://bbb.org/us/va/danville/category/screen-printing', notes: '311 Court St, Danville per one BBB listing (other listings show Martinsville / Henrico addresses). BBB A+. No website found.' }),
    L('pudding', 'Pudding Pop Stitches', 'Danville, VA', ['Screen print'], { listing: 'https://bbb.org/us/va/danville/category/screen-printing', notes: 'BBB listing only: screen printing, T-shirts, custom shirts. No address or website found.' }),
    L('fullarmor', 'Full Armor Custom Apparel', 'Rocky Mount, VA', ['Screen print', 'Embroidery'], { listing: 'https://www.visitroanokeva.com/listings/full-armor-custom-apparel/8872/', notes: '400 N Main St, Rocky Mount. 20+ years; screen print, embroidery, sublimation, vinyl. No website found.' }),
    L('pthread', 'Perfectly Threaded, LLC', 'Gibsonville, NC', ['Embroidery', 'Screen print'], { phone: '(336) 229-0152', listing: 'https://bbb.org/us/nc/greensboro/category/embroidery/accredited', notes: '6578 Bethel Church Rd, Gibsonville (also a Greensboro address). BBB accredited, A+. No website found.' }),
    L('newleaf', 'New Leaf Graphics', 'Greensboro, NC', ['Screen print', 'Embroidery'], { phone: '(336) 580-1566', listing: 'https://bbb.org/us/nc/greensboro/category/screen-printing', notes: '111 Longale Rd, Greensboro (another listing: 3018 W Gate City Blvd). BBB A+. No website found.' }),
    L('triad', 'Triad Printing NC', 'Greensboro, NC', ['Screen print'], { listing: 'https://threebestrated.com/printing-services-in-greensboro-nc', notes: '1306 E Wendover Ave. General print shop that also does custom tees; phone differs between listings. Weak lead for garment work.' }),
    L('questra', 'Questra, Inc.', 'Burlington, NC', ['Screen print', 'Embroidery'], { phone: '(336) 226-3050', listing: 'https://bbb.org/us/nc/elon/category/screen-printing', notes: '2125-A N Church St, Burlington. Serves customers nationally. No website found.' }),
    L('trotters', 'Trotters Sewing Company', 'Asheboro, NC', ['Cut & sew'], { listing: 'https://manufacturednc.com/BJ-Con-Sew-Inc', notes: '321 Industrial Park Ave, est. 1992. Contract cut & sew, but their work is home textiles (cushions, pillow covers, pet beds), not apparel. Ask before assuming they can sew knits.' }),
    L('ames', 'AMES Cut & Sew', 'Asheville, NC', ['Cut & sew'], { website: 'https://amescutandsew.com/', moq: 20, cats: ['tee', 'longsleeve', 'crewneck', 'hoodie'], notes: 'Says minimums start at 20–50 pieces per style and works with small brands and jersey knits.' }),
    L('ccns', 'Mt. Gilead Cut & Sew', 'Mount Gilead, NC', ['Cut & sew'], { phone: '910-439-9909', listing: 'https://www.manufacturednc.com/mt-gilead-cut--sew', notes: '112 N Main St. Est. 2019, ~10 people. Clothing, masks, bags; small and large orders. Closest apparel cut-and-sew lead to Greensboro found so far.' }),
    L('rsp', 'Raleigh Screen Print, Inc.', 'Raleigh, NC', ['Screen print'], { website: 'http://www.raleighscreenprint.com', notes: '4906 Connell Dr. Founded 2008, serves the Triangle. Website from a directory listing, not opened.' }),
    L('redbird', 'RedBird Screen Printing', 'Raleigh, NC', ['Screen print'], { listing: 'https://shoplocalraleigh.org/?p=103630', notes: 'Shop Local Raleigh profile. No website found.' }),
    L('inkfinity', 'Inkfinity Printing', 'Durham, NC', ['Screen print', 'Embroidery', 'DTG / DTF'], { listing: 'https://downtowndurham.com/directory/inkfinity-printing/', notes: '601 Foster St, Suite C. Est. 2009. Screen print, embroidery, heat transfer. No website found.' }),
    L('richs', "Rich's Stitches", 'Richmond, VA', ['Embroidery', 'Screen print'], { phone: '(804) 262-3477', website: 'https://www.richsstitches.com/', notes: '4013 MacArthur Ave. Running since 1988.' }),
    L('tsrva', 'T-Shirts RVA (Image Designers Inc.)', 'Richmond, VA', ['Screen print', 'Embroidery'], { website: 'https://tshirtsrva.com/', bulkDays: 14, notes: '2032 Dabney Rd, Suite C. Standard turnaround 2 weeks, rush for a fee.' }),
    L('tland', 'Adventures in T-Shirt Land', 'Richmond, VA', ['Screen print'], { website: 'https://tshirtlandrva.com/', notes: '18+ years printing in Richmond.' }),
    L('rj', 'R and J Creations & Embroidery', 'Richmond, VA', ['Embroidery', 'Screen print'], { phone: '(804) 351-9933', website: 'https://randjembroidery.com/', notes: 'Woman- and veteran-owned.' }),
    L('renebassett', 'René Bassett', 'Porto, Portugal', ['Blanks', 'Cut & sew'], { website: 'https://renebassett.com/collections/hoodie-wholesale', moq: 1, cats: ['hoodie', 'crewneck', 'tee'], fabrics: ['heavy', 'fleece'], notes: 'Portuguese heavyweight blanks for independent brands. No MOQ on in-stock blanks; made-to-order and special colours have minimums. City approximate.' }),
    L('cfb', 'Create Fashion Brand', 'Porto, Portugal', ['Blanks', 'Cut & sew'], { website: 'https://createfashionbrand.com/', moq: 50, cats: ['hoodie'], notes: '480 gsm organic hoodie blank, no MOQ from €24.50; custom logo from 50 pieces. City approximate.' }),
    // Dec 14 2026 pass: cut & sew for the Danville and Raleigh hubs, plus Raleigh-area decorators. What it found: nobody
    // sews apparel for other brands inside Danville or Raleigh now (Southside VA's plants closed: VF, Tultex, ITS South
    // Boston). The nearest real cut & sew is in the Triad (Burlington, High Point, Winston-Salem) and western NC.
    ...(() => { const s2 = 'Web research 2026-12-14 (site / directory / press). Unverified: confirm capabilities, minimums and contact before relying on it.'; return [
      L('tsdesigns', 'TS Designs', 'Burlington, NC', ['Blanks', 'Cut & sew', 'Screen print', 'DTG / DTF'], { website: 'https://tsdesigns.com/', phone: '(336) 229-6426', contact: 'Eric Henry', cats: ['tee'], source: s2, notes: '2053 Willow Springs Ln, Burlington (address, phone and contact from their contact page, which offers appointments and shop tours). B Corp since 2008. Cotton grown and tees made in the Carolinas ("Cotton of the Carolinas"), water-based REHANCE printing, DTG and garment dyeing. Maker\'s Row: 200-unit minimum on print-on-demand styles, custom quote for wholesale cut and sew. Ask whether they\'ll cut a DPP pattern (boxy fit, heavier weight) or only sell their own blanks. The closest real apparel maker to both Danville and Raleigh.' }),
      L('stitchesdesign', 'Stitches & Design II', 'Danville, VA', ['Cut & sew'], { phone: '(434) 836-2300', listing: 'https://www.localsolution.com/c/danville-va/sewing-contractors', source: s2, notes: '3304 US Hwy 29, Danville. Listed as a sewing contractor in one directory only: no website or reviews found, and the name may mean embroidery or alterations rather than production. The only Danville listing for contract sewing, so it\'s worth a call or a drive-by before you count on it.' }),
      L('superior', 'Superior Samples, Inc.', 'High Point, NC', ['Cut & sew'], { listing: 'https://naicslist.com/company-profile/superior-samples-inc-high-point-nc-27260', source: s2, notes: '1018 Roberts Ln, High Point. Directory listing only (NAICS cut & sew, about 2 people), so probably a sample room. No website or phone found. Confirm it still operates and sews knits before planning on it.' }),
      L('selogo', 'SE Logo Wear', 'Winston-Salem, NC', ['Cut & sew'], { listing: 'https://members.asicentral.com/news/strategy/february-2026/how-made-to-order-apparel-levels-up-promo-campaigns/', source: s2, notes: '303 S Broad St, Winston-Salem (directory address). A decorator that brought cut-and-sew dye sublimation in house: about a dozen of its 60+ staff run custom cut and sew (ASI Central, Feb 2026). Sublimation means all-over prints on light polyester, so it suits a printed tee, shorts or socks, not heavyweight cotton.' }),
      L('its', 'Integrated Textile Solutions', 'Salem, VA', ['Cut & sew'], { phone: '540-389-8113', listing: 'https://naicslist.com/company-profile/integrated-textile-solutions-inc-salem-va-24153', source: s2, notes: '865 Cleveland Ave, Salem. Defense cut & sew subcontractor with roots to 1936: tactical gear and technical nylon bags, Berry compliant, about 100 people. Its South Boston, VA plant closed in 2021 (US DOL trade petition TA-W-98,222A). Built for big military runs, so a long shot for 150 hoodies. A better ask is a nylon duffle or utility bag.' }),
      L('wcsewco', 'Western Carolina Sewing Co. (Sew Co)', 'Asheville, NC', ['Cut & sew'], { website: 'https://www.wcsewco.com/', email: 'manya@wcsewco.com', listing: 'https://cfda.com/production-directory/western-carolina-sewing-company', source: s2, notes: '240 Clingman Ave Ext, River Arts District. Living-wage contract sewing factory, about 20 people (14–15 sewers): prototyping and patternmaking through small-batch and large runs. The CFDA directory lists tiers from 1–10 units (samples) to 300+, and their services page has quoted sample making at $60/hr. The email is from the CFDA listing.' }),
      L('othreads', 'Opportunity Threads', 'Morganton, NC', ['Cut & sew'], { website: 'http://www.opportunitythreads.com', listing: 'https://textileconnect.com/?p=13038', cats: ['tee'], source: s2, notes: 'Worker-owned cut-and-sew plant: high-end tees, apparel, bags and totes. Says it takes lower minimums and does sampling, trial runs and ongoing production. Listings give 2046-B US 70 E, Morganton, but a 2017 AP story says it moved to nearby Valdese. The Raleigh brand Pamut has produced with them.' }),
      L('quinter', 'Quinter Textile Group', 'Charlotte, NC', ['Cut & sew', 'Knit mill / fabric'], { listing: 'https://makersrow.com/blog/clothing-manufacturers-north-carolina/', source: s2, notes: 'Maker\'s Row (Sep 2026): cut and sew of knit goods, fashion and performance apparel, plus knit-fabric development. Minimums on quote. Website and address not confirmed.' }),
      L('raleighws', 'Raleigh Workshop (Raleigh Denim)', 'Raleigh, NC', ['Cut & sew'], { listing: 'https://www.visitraleigh.com/listing/raleigh-denim-workshop/59670/', cats: ['pants'], source: s2, notes: 'Denim brand founded in 2007 that cuts and sews its own jeans in a downtown Raleigh workshop (CFDA member). Not a contract factory, but the only apparel sewing floor found in Raleigh. Worth one call about DPP pants, or for names of local sewers.' }),
      L('zte', 'NC State Zeis Textiles Extension', 'Raleigh, NC', ['Knit mill / fabric'], { website: 'https://textiles.ncsu.edu/zte', listing: 'https://textiles.ncsu.edu/zte/zte-lab-work-request', source: s2, notes: 'Wilson College of Textiles service labs for companies: spinning, knitting, weaving, dyeing & finishing, physical testing, and a Flex Factory prototype lab (opening not confirmed). Use it to check fabric weight, shrinkage and colourfastness before bulk. It is not a certified test lab. Requests go through the lab work request form, and they sign reasonable NDAs.' }),
      L('progressive', 'Progressive Graphics', 'Raleigh, NC', ['Screen print', 'Embroidery', 'DTG / DTF'], { phone: '919-821-3223', listing: 'https://hillsboroughstreet.org/go/progressive-graphics-inc', source: s2, notes: '3707 Hillsborough St, by NC State. Serving Raleigh since 1989: screen print, embroidery, DTF. Directory hours: Mon–Thu 8–5, Fri 8–3.' }),
      L('raleightees', 'Raleigh Tees', 'Raleigh, NC', ['Screen print', 'Embroidery'], { listing: 'https://bbb.org/us/nc/raleigh/category/screen-printing', source: s2, notes: '4909 Alpinis Dr, Suite 113. BBB A+ listing for screen printing and embroidery. No website opened.' }),
      L('france', 'France Embroidery', 'Cary, NC', ['Embroidery', 'Screen print'], { listing: 'https://companycasuals.com/franceembroidery', source: s2, notes: '7720 Chapel Hill Rd (Cary listing). Embroidery, monograms, screen print up to 6 colours, heat transfer, laser etching.' }),
      L('bigfrog', 'Big Frog of Raleigh-North', 'Raleigh, NC', ['DTG / DTF', 'Embroidery', 'Screen print'], { website: 'https://bigfrog.com/raleigh-north', source: s2, notes: '6675 Falls of Neuse Rd. Franchise DTG shop; reviews mention embroidery and screen print too. Good for 1–12 piece samples and seeding runs, not numbered production.' }),
    ]; })(),
  ];
})();
const supBlank = () => ({ id: uid('sup_'), name: 'New supplier', types: [], status: 'Lead', city: '', ll: null, website: '', listing: '', contact: '', email: '', phone: '', ig: '', cats: [], techs: [], fabrics: [], moq: null, sampleDays: null, bulkDays: null, deposit: null, priceNotes: '', certs: [], vet: {}, flags: {}, scores: {}, samples: [], source: '', notes: '' });
const Sup = {
  list: [], gone: new Set(), q: '', type: '', status: '', hub: 'any', radius: 0, forId: null, run: 150, sel: null, seeded: false, errShown: false, pitchFor: null,
  floor: num(localStorage.getItem('dpp.pitchFloor')) || 65, from: localStorage.getItem('dpp.pitchFrom') || '', // the pitch's margin floor and "we're from", per device
  async load() { let all = []; try { all = (await DB.all('suppliers')) || []; } catch { } this.gone = new Set(all.filter(x => x.deleted).map(x => x.id)); this.list = all.filter(x => !x.deleted); if (!Cloud.auth) await this.seed(); },
  // seed only what's missing (deterministic ids, so devices never duplicate); with the team cloud on this runs after the first snapshot.
  // A deleted seed leaves a tombstone ({ id, deleted }) so it isn't planted again on the next load or another device.
  async seed() { if (this.seeded) return; this.seeded = true; for (const s of SUP_SEED) if (!this.gone.has(s.id) && !this.list.some(x => x.id === s.id)) { const v = { ...supBlank(), ...s, created: Date.now() }; this.list.push(v); this.save(v, true); } },
  get: id => Sup.list.find(s => s.id === id),
  byName(n) { n = String(n || '').trim().toLowerCase(); return n ? this.list.find(s => s.name.trim().toLowerCase() === n) : null; },
  save(v, quiet) { if (!quiet) { v.updated = Date.now(); v.by = Settings.get().designer; } else v.updated ||= Date.now(); DB.raw.put('suppliers', v).catch(() => { }); if (Cloud.on) Cloud.F.setDoc(Cloud.ref('suppliers', v.id), JSON.parse(JSON.stringify(v))).catch(e => this.cloudErr(e)); },
  _st: {}, saveSoon(v) { clearTimeout(this._st[v.id]?.t); this._st[v.id] = { v, t: setTimeout(() => { delete this._st[v.id]; this.save(v); }, 600) }; }, // per supplier, so quick edits to two records both land
  flush() { Object.values(this._st).forEach(({ v, t }) => { clearTimeout(t); this.save(v); }); this._st = {}; },
  async del(v) {
    if (!await confirmBox('Delete supplier?', `${v.name} is removed for everyone. Designs that link to it keep the name as text.`)) return;
    this.list = this.list.filter(x => x.id !== v.id);
    if (v.id.startsWith('seed-')) { const t = { id: v.id, deleted: true, updated: Date.now(), by: Settings.get().designer }; this.gone.add(v.id); DB.raw.put('suppliers', t).catch(() => { }); if (Cloud.on) Cloud.F.setDoc(Cloud.ref('suppliers', v.id), t).catch(e => this.cloudErr(e)); }
    else { DB.raw.del('suppliers', v.id).catch(() => { }); if (Cloud.on) Cloud.F.deleteDoc(Cloud.ref('suppliers', v.id)).catch(e => this.cloudErr(e)); }
    this.sel = null; this.render();
  },
  snapshot(s) {
    s.docChanges().forEach(ch => { const id = ch.doc.id, i = this.list.findIndex(x => x.id === id);
      if (ch.type === 'removed') { if (i >= 0) this.list.splice(i, 1); DB.raw.del('suppliers', id).catch(() => { }); return; }
      const v = { id, ...ch.doc.data() };
      if (v.deleted) { this.gone.add(id); if (i >= 0) this.list.splice(i, 1); if (this.sel === id) this.sel = null; DB.raw.put('suppliers', v).catch(() => { }); return; }
      if (i >= 0 && (this.list[i].updated || 0) > (v.updated || 0)) return; if (i >= 0) this.list[i] = v; else this.list.push(v); DB.raw.put('suppliers', v).catch(() => { }); });
    if (!this.seeded) this.seed();
    if (S.view === 'suppliers' && !document.activeElement?.closest?.('#supRight')) this.render();
  },
  cloudErr(e) { console.warn('[suppliers]', e); if (this.errShown) return; this.errShown = true; toast('Supplier sync is off for now: publish the updated firestore.rules (suppliers). Suppliers still save on this device.', true); if (!this.seeded) this.seed(); },
  // ---- derived ----
  dist(s, hub = this.hub) { if (!s.ll) return null; const hs = hub === 'any' ? Object.entries(HUBS) : [[hub, HUBS[hub]]]; let best = null; hs.forEach(([k, h]) => { const m = milesBetween(s.ll, h.ll); if (best === null || m < best.mi) best = { mi: m, hub: h.label, k }; }); return best; },
  score(s) { let t = 0, w = 0; SCORE_KEYS.forEach(([k, , wt]) => { const v = num(s.scores?.[k]); if (v) { t += v * wt; w += wt; } }); return w ? Math.round(t / w / 5 * 100) : null; },
  vet(s) { return VET_STEPS.filter(([k]) => s.vet?.[k]).length; },
  flagN(s) { return RED_FLAGS.filter(([k]) => s.flags?.[k]).length; },
  certState(c) { if (!c.verified) return 'unverified'; if (c.expires && c.expires < today()) return 'expired'; return 'ok'; },
  dot(id) { const s = id && this.get(id); if (!s) return ''; const c = { Approved: 'ok', Preferred: 'ok', Rejected: 'bad', Paused: 'bad' }[s.status] || 'wip'; return `<i class="sup-dot ${c}" title="${esc(s.name)} · ${esc(s.status)}"></i>`; },
  datalist() { return `<datalist id="supList">${this.list.filter(s => s.status !== 'Rejected').sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${esc(s.name)}">${esc(s.status)} · ${esc(s.types.join(', '))} · ${esc(s.city)}</option>`).join('')}</datalist>`; },
  relink(input) { const td = input.closest('td') || input.parentElement; const old = td?.querySelector('.sup-dot'); old?.remove(); const r = S.current; if (!r) return; const id = input.dataset.tp === 'factory' ? r.factoryId : (r[input.dataset.tbl] || []).find(x => x.id === input.dataset.id)?.supplierId; if (id) input.insertAdjacentHTML('beforebegin', this.dot(id)); },
  usedIn(s) { return S.designs.filter(d => d.factoryId === s.id || (d.bom || []).some(r => r.supplierId === s.id)); },
  // what a design asks of a supplier
  needs(d) {
    const g = d.garment || {}, techs = new Set(), add = t => t && techs.add(t);
    ['front', 'back'].forEach(s => { if (d.artwork?.[s]?.some(l => !l.hidden)) add(d.place[s].tech); });
    (d.placements || []).forEach(p => add(p.patch ? 'Woven patch' : p.tech)); if (isTop(d.category) && g.sleeveLogo && g.sleeveLogo !== 'none') add(g.sleeveTech || 'Screen print');
    const make = d.category === 'watch' ? 'Watch / OEM' : isBag(d.category) ? 'Leather goods' : 'Cut & sew';
    const fabrics = [g.fabric, isTop(d.category) ? topSpec(d).sleeveFab : null].filter((f, i, a) => f && a.indexOf(f) === i);
    return { make, techs: [...techs], fabrics, cat: d.category };
  },
  fit(s, d) {
    const N = this.needs(d), why = [], miss = []; let pts = 0;
    const types = s.types || [], makes = types.includes(N.make) || (N.make === 'Cut & sew' && types.includes('Blanks')), decor = N.techs.filter(t => (s.techs || []).includes(t) || types.includes(TECH_TYPE(t)));
    if (makes) { pts += (s.cats || []).includes(N.cat) ? 30 : (s.cats || []).length ? 12 : 22; why.push((s.cats || []).includes(N.cat) ? `makes ${CATS[N.cat].label.toLowerCase()}s` : types.includes('Blanks') ? 'blanks' : N.make.toLowerCase()); if ((s.cats || []).length && !(s.cats || []).includes(N.cat)) miss.push(`${CATS[N.cat].label} not listed`); }
    if (N.techs.length) { pts += 25 * decor.length / N.techs.length; if (decor.length) why.push(decor.join(', ').toLowerCase()); const lack = N.techs.filter(t => !decor.includes(t)); if (lack.length && (makes || decor.length)) miss.push('no ' + lack.join(', ').toLowerCase()); }
    if (!makes && !decor.length) return { pts: 0, why, miss: ['not a fit for this piece'] };
    if (makes) { if ((s.fabrics || []).some(f => N.fabrics.includes(f))) { pts += 10; why.push('has the fabric'); } else pts += (s.fabrics || []).length ? 0 : 5; }
    if (s.moq) { if (num(s.moq) <= this.run) { pts += 15; why.push(`MOQ ${s.moq}`); } else miss.push(`MOQ ${s.moq} > run ${this.run}`); } else pts += 6;
    const dd = this.dist(s, 'any'); if (dd) { pts += dd.mi <= 75 ? 10 : dd.mi <= 200 ? 6 : dd.mi <= 500 ? 2 : 0; if (dd.mi <= 200) why.push(`${Math.round(dd.mi)} mi from ${dd.hub}`); }
    pts += { Preferred: 10, Approved: 9, Sampling: 6, Vetting: 4, Contacted: 3, Lead: 2 }[s.status] || 0;
    if (['Rejected', 'Paused'].includes(s.status)) { pts -= 30; miss.push(s.status.toLowerCase()); }
    const fl = this.flagN(s); if (fl) { pts -= fl * 8; miss.push(`${fl} red flag${fl > 1 ? 's' : ''}`); }
    if ((s.certs || []).some(c => this.certState(c) === 'ok')) { pts += 5; why.push('verified cert'); }
    return { pts: clamp(Math.round(pts), 0, 100), why, miss };
  },
  filtered() {
    const q = this.q.toLowerCase(), d = this.forId && S.designs.find(x => x.id === this.forId);
    let L = this.list.filter(s => (!q || [s.name, s.city, s.notes, (s.types || []).join(' '), s.contact].join(' ').toLowerCase().includes(q)) && (!this.type || (s.types || []).includes(this.type)) && (!this.status || s.status === this.status));
    if (this.radius) L = L.filter(s => { const x = this.dist(s); return x && x.mi <= this.radius; });
    L = L.map(s => ({ s, f: d ? this.fit(s, d) : null, x: this.dist(s) }));
    if (d) L = L.filter(o => o.f.pts > 0).sort((a, b) => b.f.pts - a.f.pts);
    else L.sort((a, b) => (SUP_STATUS.indexOf(a.s.status) >= 6) - (SUP_STATUS.indexOf(b.s.status) >= 6) || (a.x?.mi ?? 1e9) - (b.x?.mi ?? 1e9));
    return L;
  },
  // ---- UI ----
  render() {
    const v = $('#view-suppliers'); if (!v) return;
    if (this.forId && !S.designs.some(d => d.id === this.forId)) this.forId = null;
    const L = this.filtered(), d = this.forId && S.designs.find(x => x.id === this.forId), counts = SUP_STATUS.map(st => [st, this.list.filter(s => s.status === st).length]).filter(([, n]) => n);
    $('#supLeft').innerHTML = `<div class="sec"><h4><em>A</em>Find for a design</h4>
        <div class="fld"><label>Design</label><select class="in" id="supFor"><option value="">Browse all suppliers</option>${S.designs.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).map(x => `<option value="${x.id}" ${x.id === this.forId ? 'selected' : ''}>${esc(x.styleNo)} · ${esc(x.name)}</option>`).join('')}</select></div>
        ${S.current ? `<button class="btn sm block" id="supCur" style="margin-top:8px">Use the open design</button>` : ''}
        <div class="fld" style="margin-top:10px"><label>Run size<b>units per style</b></label><input class="in mono" id="supRun" type="number" min="1" value="${this.run}"></div>
        ${d ? (N => `<p class="hint" style="margin-top:10px">Needs: <b>${esc(N.make)}</b>${N.techs.length ? ` + ${esc(N.techs.join(', '))}` : ''} · ${esc(N.fabrics.map(f => FABRICS[f]?.label.split('·')[0].trim()).join(', '))}. Ranked by fit: capability, MOQ vs run, distance, status, flags, certificates.</p>`)(this.needs(d)) : '<p class="hint" style="margin-top:10px">Pick a design to rank suppliers against its tech pack.</p>'}</div>
      <div class="sec"><h4><em>B</em>Filter</h4>
        <input class="in" id="supQ" placeholder="Search name, city, notes…" value="${esc(this.q)}">
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Type</label><select class="in" id="supType"><option value="">All types</option>${SUP_TYPES.map(t => `<option ${t === this.type ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="fld"><label>Status</label><select class="in" id="supStatus"><option value="">All</option>${SUP_STATUS.map(t => `<option ${t === this.status ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
        <div class="fld" style="margin-top:10px"><label>Near</label><div class="seg" id="supHub">${[['any', 'Any hub'], ...Object.entries(HUBS).map(([k, h]) => [k, h.label])].map(([k, l]) => `<button data-h="${k}" class="${k === this.hub ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="fld" style="margin-top:10px"><label>Within</label><select class="in" id="supRad">${[[0, 'Any distance'], [50, '50 mi'], [100, '100 mi'], [150, '150 mi'], [250, '250 mi'], [500, '500 mi']].map(([k, l]) => `<option value="${k}" ${k === this.radius ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <p class="hint" style="margin-top:8px">Straight-line miles. Drive time is roughly 1.25× that.</p></div>
      <div class="sec"><h4><em>C</em>Database<span class="r cap">${this.list.length}</span></h4><div class="sup-counts">${counts.map(([st, n]) => `<span class="pill" data-s="${st}">${st} ${n}</span>`).join('')}</div>
        <div class="grid2" style="margin-top:12px"><button class="btn primary sm" id="supAdd">+ Supplier</button><button class="btn sm" id="supCsv">Export CSV</button></div></div>`;
    $('#supMain').innerHTML = `<div class="sup-head"><h2>${d ? 'Best fit for ' + esc(d.name) : 'Suppliers'}</h2><span class="cap">${L.length} shown${d ? ' · ranked by fit' : this.hub !== 'any' ? ' · nearest ' + HUBS[this.hub].label + ' first' : ' · nearest hub first'}</span></div>
      ${L.length ? L.map(({ s, f, x }) => `<button class="sup-row ${s.id === this.sel ? 'on' : ''}" data-sid="${s.id}">
        <div class="nm"><b>${esc(s.name)}</b><span>${esc(s.city || 'Location not set')}${x ? ` · ${Math.round(x.mi)} mi ${esc(x.hub)}` : ''}</span></div>
        <div class="ty">${(s.types || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>
        <div class="st"><span class="pill" data-s="${esc(s.status)}">${esc(s.status)}</span></div>
        <div class="kp"><span title="Vetting steps done">${this.vet(s)}/${VET_STEPS.length}</span><span title="Scorecard">${this.score(s) ?? '—'}</span><span title="Verified certificates">${(s.certs || []).filter(c => this.certState(c) === 'ok').length}✓</span>${this.flagN(s) ? `<span class="bad" title="Red flags">${this.flagN(s)}⚑</span>` : ''}</div>
        ${f ? `<div class="fit"><b>${f.pts}</b><span>${esc(f.why.join(' · '))}${f.miss.length ? ` <em>${esc(f.miss.join(' · '))}</em>` : ''}</span></div>` : ''}
      </button>`).join('') : `<div class="empty"><h3>No suppliers match</h3><p class="hint">Clear a filter or add one.</p></div>`}`;
    this.detail();
    this.wire();
  },
  detail() {
    const R = $('#supRight'), s = this.sel && this.get(this.sel);
    if (!s) { R.innerHTML = `<div class="sec"><h4><em>D</em>Supplier</h4><p class="hint">Select a supplier to see and edit its record: contact, capabilities, minimums, certificates, the vetting checklist, red flags, the scorecard and samples.</p></div>`; return; }
    const ck = (path, on, label) => `<label class="ck"><input type="checkbox" data-supck="${path}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
    const f = (path, label, val, type = 'text', ph = '') => `<div class="fld"><label>${label}</label><input class="in${type === 'number' ? ' mono' : ''}" data-sup="${path}" type="${type}" value="${esc(val ?? '')}" placeholder="${esc(ph)}"></div>`;
    const x = this.dist(s, 'any'), used = this.usedIn(s), sc = this.score(s);
    R.innerHTML = `<div class="sec"><h4><em>D</em>Supplier<span class="r"><button class="btn sm danger" id="supDel">Delete</button></span></h4>
        <input class="in sup-name" data-sup="name" value="${esc(s.name)}">
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Status</label><select class="in" data-sup="status">${SUP_STATUS.map(t => `<option ${t === s.status ? 'selected' : ''}>${t}</option>`).join('')}</select></div>${f('website', 'Website', s.website, 'url', 'https://')}</div>
        <div class="grid2" style="margin-top:10px">${f('contact', 'Contact', s.contact)}${f('phone', 'Phone', s.phone, 'tel')}</div>
        <div class="grid2" style="margin-top:10px">${f('email', 'Email', s.email, 'email')}${f('ig', 'Instagram', s.ig, 'text', '@')}</div>
        <div style="margin-top:10px">${f('listing', 'Directory listing', s.listing, 'url', 'BBB, ManufacturedNC…')}</div>
        <div class="row" style="margin-top:8px;gap:14px">${[[s.website, 'Open website ↗'], [s.listing, 'Open listing ↗']].filter(([u]) => u).map(([u, l]) => `<a class="hint" href="${esc(/^https?:/.test(u) ? u : 'https://' + u)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div></div>
      <div class="sec"><h4><em>E</em>Location</h4><div class="fld"><label>City, ST / country<b>${x ? Math.round(x.mi) + ' mi · ' + esc(x.hub) : 'no coordinates'}</b></label><input class="in" data-sup="city" value="${esc(s.city)}" placeholder="Greensboro, NC"></div>
        <div class="grid2" style="margin-top:10px">${f('lat', 'Lat', s.ll?.[0], 'number')}${f('lng', 'Lng', s.ll?.[1], 'number')}</div>
        <p class="hint" style="margin-top:6px">Known cities fill the coordinates on their own; otherwise paste lat / lng from Google Maps.</p>
        <div class="sup-dists">${Object.entries(HUBS).map(([k, h]) => { const m = milesBetween(s.ll, h.ll); return `<span>${h.label} <b>${m === null ? '—' : Math.round(m) + ' mi'}</b></span>`; }).join('')}</div></div>
      <div class="sec"><h4><em>F</em>Capabilities</h4><div class="ck-grid">${SUP_TYPES.map(t => ck('types:' + t, (s.types || []).includes(t), t)).join('')}</div>
        <label class="lbl" style="margin-top:12px">Makes</label><div class="ck-grid">${Object.entries(CATS).map(([k, c]) => ck('cats:' + k, (s.cats || []).includes(k), c.label)).join('')}</div>
        <details style="margin-top:10px"><summary class="cap">Techniques · ${(s.techs || []).length}</summary><div class="ck-grid" style="margin-top:8px">${TECHNIQUES.map(t => ck('techs:' + t, (s.techs || []).includes(t), t)).join('')}</div></details>
        <details style="margin-top:8px"><summary class="cap">Fabrics · ${(s.fabrics || []).length}</summary><div class="ck-grid" style="margin-top:8px">${Object.entries(FABRICS).map(([k, v]) => ck('fabrics:' + k, (s.fabrics || []).includes(k), v.label.split('·')[0].trim())).join('')}</div></details></div>
      <div class="sec"><h4><em>G</em>Commercials</h4><div class="grid3">${f('moq', 'MOQ / style', s.moq, 'number')}${f('sampleDays', 'Sample days', s.sampleDays, 'number')}${f('bulkDays', 'Bulk days', s.bulkDays, 'number')}</div>
        <div class="grid2" style="margin-top:10px">${f('deposit', 'Deposit %', s.deposit, 'number')}<div></div></div>
        <div class="fld" style="margin-top:10px"><label>Pricing notes</label><textarea class="in" data-sup="priceNotes" rows="3" placeholder="Unit price by quantity, setup / screen fees, sample cost">${esc(s.priceNotes)}</textarea></div></div>
      ${this.pitchSec(s)}
      <div class="sec"><h4><em>H</em>Certificates<span class="r"><button class="btn sm" id="supCert">+ Add</button></span></h4>
        ${(s.certs || []).map(c => `<div class="sup-cert" data-cid="${c.id}"><select class="in" data-cf="kind">${SUP_CERTS.map(k => `<option ${k === c.kind ? 'selected' : ''}>${k}</option>`).join('')}</select><input class="in mono" data-cf="number" placeholder="Cert / audit no." value="${esc(c.number || '')}"><input class="in mono" data-cf="expires" type="date" value="${esc(c.expires || '')}"><label class="ck"><input type="checkbox" data-cf="verified" ${c.verified ? 'checked' : ''}><span>Verified</span></label><span class="cs ${this.certState(c)}">${this.certState(c)}</span><button class="x" data-cx="${c.id}" title="Remove">×</button></div>`).join('') || '<p class="hint">None on file.</p>'}
        <p class="hint" style="margin-top:8px">Verified means checked at the source, not a logo on their site: <a href="https://www.oeko-tex.com/en/label-check" target="_blank" rel="noopener">OEKO-TEX label check</a> · <a href="https://wrapcompliance.org/certified-facilities/" target="_blank" rel="noopener">WRAP facilities</a> · <a href="https://global-standard.org/find-suppliers-shops-and-inputs/certified-suppliers" target="_blank" rel="noopener">GOTS database</a>. Treat social audits older than 12 months as stale.</p></div>
      <div class="sec"><h4><em>I</em>Vetting<span class="r cap">${this.vet(s)} / ${VET_STEPS.length}</span></h4>${VET_STEPS.map(([k, l]) => ck('vet.' + k, s.vet?.[k], l)).join('')}</div>
      <div class="sec"><h4><em>J</em>Red flags<span class="r cap ${this.flagN(s) ? 'bad' : ''}">${this.flagN(s)}</span></h4>${RED_FLAGS.map(([k, l]) => ck('flags.' + k, s.flags?.[k], l)).join('')}</div>
      <div class="sec"><h4><em>K</em>Scorecard<span class="r cap">${sc === null ? 'not scored' : sc + ' / 100'}</span></h4><div class="grid2">${SCORE_KEYS.map(([k, l]) => `<div class="fld"><label>${l}</label><select class="in" data-sup="scores.${k}"><option value="">—</option>${[1, 2, 3, 4, 5].map(n => `<option ${num(s.scores?.[k]) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`).join('')}</div><p class="hint" style="margin-top:6px">Weighted: quality and sample accuracy count most.</p></div>
      <div class="sec"><h4><em>L</em>Samples<span class="r"><button class="btn sm" id="supSmp">+ Log</button></span></h4>
        ${(s.samples || []).map(m => `<div class="sup-smp" data-mid="${m.id}"><input class="in mono" type="date" data-mf="date" value="${esc(m.date || '')}"><select class="in" data-mf="design"><option value="">Design…</option>${S.designs.map(x => `<option value="${x.id}" ${x.id === m.design ? 'selected' : ''}>${esc(x.styleNo)}</option>`).join('')}</select><select class="in" data-mf="result">${['Pending', 'Pass', 'Revise', 'Fail'].map(r => `<option ${r === m.result ? 'selected' : ''}>${r}</option>`).join('')}</select><button class="x" data-mx="${m.id}">×</button><input class="in" data-mf="notes" placeholder="What was off / what to fix" value="${esc(m.notes || '')}"></div>`).join('') || '<p class="hint">No samples yet.</p>'}</div>
      <div class="sec"><h4><em>M</em>Used in<span class="r cap">${used.length}</span></h4>${used.length ? used.map(u => `<button class="layer" data-open="${u.id}"><span class="ty">${esc(CATS[u.category]?.code || '')}</span><span class="nm">${esc(u.styleNo)} · ${esc(u.name)}</span></button>`).join('') : '<p class="hint">Not linked yet. Pick it in a tech pack: Factory on the Overview, or the Supplier column of the BOM.</p>'}</div>
      <div class="sec"><h4><em>O</em>Sent<span class="r cap">${(s.sent || []).length}</span></h4>
        <div class="grid2"><select class="in" id="supSendD">${S.designs.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).map(x => `<option value="${x.id}" ${x.id === S.current?.id ? 'selected' : ''}>${esc(x.styleNo)} · ${esc(x.name)}</option>`).join('')}</select><button class="btn primary sm" id="supSend">Send a design →</button></div>
        ${(s.sent || []).length ? `<div class="sup-sent">${s.sent.map(x => `<div class="row-s" data-tok="${esc(x.token || '')}"><span class="mono">${new Date(x.at).toLocaleDateString()}</span><span><b>${esc(x.styleNo)}</b> · ${esc(x.channel)}${x.by ? ' · ' + esc(x.by) : ''}</span><span class="vw">${x.link ? '…' : 'files only'}</span>${x.link ? `<a class="hint" href="${esc(x.link)}" target="_blank" rel="noopener">Open ↗</a><button class="btn sm" data-rev="${esc(x.token)}">Revoke</button>` : '<span></span><span></span>'}</div>`).join('')}</div>` : '<p class="hint" style="margin-top:8px">Nothing sent yet. Renders + a supplier-safe tech pack go out from here or from 3D Studio → Send to supplier.</p>'}</div>
      <div class="sec"><h4><em>N</em>Source &amp; notes</h4><div class="fld"><label>Found via</label><input class="in" data-sup="source" value="${esc(s.source)}" placeholder="Referral, directory, trade show…"></div><div class="fld" style="margin-top:10px"><label>Notes</label><textarea class="in" data-sup="notes" rows="5">${esc(s.notes)}</textarea></div>
        <p class="hint" style="margin-top:8px">Last edit ${s.updated ? ago(s.updated) : '—'}${s.by ? ' by ' + esc(s.by) : ''}.</p></div>`;
  },
  wire() {
    const v = $('#view-suppliers'), rer = debounce(() => this.render(), 150);
    $('#supFor').onchange = e => { this.forId = e.target.value || null; this.render(); };
    const cur = $('#supCur'); if (cur) cur.onclick = () => { this.forId = S.current.id; this.render(); };
    $('#supRun').oninput = e => { this.run = Math.max(1, num(e.target.value) || 150); rer(); };
    $('#supQ').oninput = e => { this.q = e.target.value; rer(); };
    $('#supType').onchange = e => { this.type = e.target.value; this.render(); };
    $('#supStatus').onchange = e => { this.status = e.target.value; this.render(); };
    $('#supRad').onchange = e => { this.radius = num(e.target.value); this.render(); };
    $$('#supHub button').forEach(b => b.onclick = () => { this.hub = b.dataset.h; this.render(); });
    $('#supAdd').onclick = () => { const s = { ...supBlank(), created: Date.now(), source: 'Added by ' + Settings.get().designer }; this.list.push(s); this.save(s); this.sel = s.id; this.q = ''; this.type = ''; this.status = ''; this.radius = 0; this.render(); $('#supRight .sup-name')?.select(); };
    $('#supCsv').onclick = () => this.csv();
    $$('[data-sid]', v).forEach(b => b.onclick = () => { this.sel = b.dataset.sid; this.render(); });
    const s = this.sel && this.get(this.sel); if (!s) return;
    const R = $('#supRight'), changed = (full) => { this.saveSoon(s); if (full) this.render(); else { const row = $(`[data-sid="${s.id}"] .nm b`, v); if (row) row.textContent = s.name; } };
    $('#supDel').onclick = () => this.del(s);
    $$('[data-sup]', R).forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const p = el.dataset.sup, val = el.type === 'number' ? (el.value === '' ? null : num(el.value)) : el.value;
      if (p === 'lat' || p === 'lng') { const ll = s.ll ? [...s.ll] : [0, 0]; ll[p === 'lat' ? 0 : 1] = val ?? 0; s.ll = ll[0] || ll[1] ? ll : null; changed(false); return; }
      setPath(s, p, val);
      if (p === 'city') { const hit = CITY_LL[String(val).trim().toLowerCase()]; if (hit) { s.ll = hit; changed(false); clearTimeout(this._t); this._t = setTimeout(() => this.render(), 700); return; } }
      changed(p === 'status' || p.startsWith('scores.'));
    }));
    $$('[data-supck]', R).forEach(el => el.onchange = () => {
      const p = el.dataset.supck;
      if (p.includes(':')) { const [k, item] = p.split(':'); const a = new Set(s[k] || []); el.checked ? a.add(item) : a.delete(item); s[k] = [...a]; } else setPath(s, p, el.checked);
      changed(true);
    });
    $('#supCert').onclick = () => { (s.certs ||= []).push({ id: uid('c'), kind: 'OEKO-TEX Standard 100', number: '', expires: '', verified: false }); changed(true); };
    $$('.sup-cert', R).forEach(row => { const c = s.certs.find(x => x.id === row.dataset.cid); $$('[data-cf]', row).forEach(el => el.onchange = el.oninput = () => { c[el.dataset.cf] = el.type === 'checkbox' ? el.checked : el.value; changed(el.type === 'checkbox' || el.dataset.cf === 'expires'); }); });
    $$('[data-cx]', R).forEach(b => b.onclick = () => { s.certs = s.certs.filter(c => c.id !== b.dataset.cx); changed(true); });
    $('#supSmp').onclick = () => { (s.samples ||= []).unshift({ id: uid('m'), date: today(), design: S.current?.id || '', result: 'Pending', notes: '' }); changed(true); };
    $$('.sup-smp', R).forEach(row => { const m = s.samples.find(x => x.id === row.dataset.mid); $$('[data-mf]', row).forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { m[el.dataset.mf] = el.value; changed(false); })); });
    $$('[data-mx]', R).forEach(b => b.onclick = () => { s.samples = s.samples.filter(m => m.id !== b.dataset.mx); changed(true); });
    $$('[data-open]', R).forEach(b => b.onclick = () => openDesign(b.dataset.open, 'techpack'));
    const pd = $('#supPitchD'); if (pd) {
      pd.onchange = () => { this.pitchFor = pd.value; this.render(); };
      $('#supFloor').onchange = e => { this.floor = clamp(num(e.target.value), 0, 95); localStorage.setItem('dpp.pitchFloor', this.floor); this.render(); };
      $('#supFrom').onchange = e => { this.from = e.target.value.trim(); localStorage.setItem('dpp.pitchFrom', this.from); this.render(); };
      $('#supPitch').onclick = () => this.openPitch(s);
      $('#supLog').onclick = () => this.logCall(s);
    }
    $('#supSend').onclick = async () => { const id = $('#supSendD').value; if (!id) return; if (S.current?.id !== id) await openDesign(id, 'studio'); else go('studio'); Send.open(s.id); };
    $$('[data-rev]', R).forEach(b => b.onclick = async () => { if (!await confirmBox('Revoke this link?', 'The supplier page stops working right away. Files they already downloaded stay with them.', 'Revoke')) return; await Send.revoke(b.dataset.rev); this.render(); });
    // live status of each link: views, expired / revoked
    $$('.sup-sent [data-tok]', R).forEach(async el => { const t = el.dataset.tok; if (!t) return; const h = await Send.views(t), v = el.querySelector('.vw'); if (!v) return;
      if (!h) { v.textContent = Cloud.on ? 'not found' : 'sign in to see views'; return; }
      const exp = h.exp?.toMillis?.() || 0; v.textContent = h.revoked ? 'revoked' : exp && exp < Date.now() ? 'expired' : `${h.views || 0} view${h.views === 1 ? '' : 's'}`; if (h.revoked) el.querySelector('[data-rev]')?.remove(); });
  },
  csv() {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, rows = [['Name', 'Status', 'Types', 'City', 'Lat', 'Lng', 'Miles to Danville', 'Miles to Greensboro', 'Miles to Raleigh', 'MOQ', 'Sample days', 'Bulk days', 'Deposit %', 'Contact', 'Phone', 'Email', 'Website', 'Listing', 'Vetting', 'Score', 'Red flags', 'Verified certs', 'Source', 'Notes'].map(q).join(',')];
    this.list.forEach(s => rows.push([s.name, s.status, (s.types || []).join('; '), s.city, s.ll?.[0], s.ll?.[1], ...Object.values(HUBS).map(h => { const m = milesBetween(s.ll, h.ll); return m === null ? '' : Math.round(m); }), s.moq, s.sampleDays, s.bulkDays, s.deposit, s.contact, s.phone, s.email, s.website, s.listing, `${this.vet(s)}/${VET_STEPS.length}`, this.score(s) ?? '', this.flagN(s), (s.certs || []).filter(c => this.certState(c) === 'ok').map(c => c.kind).join('; '), s.source, s.notes].map(q).join(',')));
    download(`dpp-suppliers-${today()}.csv`, rows.join('\r\n'), 'text/csv');
  },
  // ---- P · Pitch & negotiate: a call script built from this record, the design's costing and its drop plan ----
  // Ballpark figures are from domestic sampling / cut-and-sew price guides (Maker's Row, Plucky Reach, Arcus, Dec 2026):
  // directional only, real quotes vary.
  role(s) { const t = s.types || []; return t.some(x => ['Cut & sew', 'Blanks', 'Watch / OEM', 'Leather goods'].includes(x)) ? 'make' : t.some(x => ['Screen print', 'Embroidery', 'DTG / DTF'].includes(x)) ? 'decorate' : t.includes('Knit mill / fabric') ? 'fabric' : 'other'; },
  dropOf(d) {
    const D = Drops.list.filter(x => x.status !== 'Archived' && x.pieces.some(p => p.id === d.id)).sort((a, b) => (a.launch || '9999').localeCompare(b.launch || '9999'))[0];
    return D ? { D, L: Drops.line(D.pieces.find(p => p.id === d.id), D) } : null;
  },
  // designs in a live drop first (soonest launch), then what this supplier can do, then by last edit
  pitchDesigns(s) {
    const r = this.role(s), t = s.types || [];
    const can = d => { if (r !== 'make') return d.category === 'watch' || isBag(d.category) ? 0 : 1; const m = this.needs(d).make; return t.includes(m) || (m === 'Cut & sew' && t.includes('Blanks')) ? 1 : 0; };
    return S.designs.map(d => { const h = this.dropOf(d); return { d, k: h ? h.D.launch || '9999' : null, f: this.fit(s, d).pts, c: can(d) }; })
      .sort((a, b) => (a.k === null) - (b.k === null) || (a.k || '').localeCompare(b.k || '') || b.f - a.f || b.c - a.c || (b.d.updated || 0) - (a.d.updated || 0)).map(o => o.d);
  },
  fromDefault() { return 'Danville, VA'; }, // where the script says DPP is from; editable per device ("We're from")
  pitchCtx(s) {
    const list = this.pitchDesigns(s), ids = new Set(list.map(d => d.id));
    // a design picked here always wins; otherwise the finder's design, a linked one or the open one, if this supplier can work on it
    const fits = x => this.fit(s, S.designs.find(d => d.id === x)).pts > 0;
    const id = (this.pitchFor && ids.has(this.pitchFor) ? this.pitchFor : null) || [this.forId, this.usedIn(s)[0]?.id, S.current?.id].find(x => x && ids.has(x) && fits(x)) || list[0]?.id;
    const d = S.designs.find(x => x.id === id); if (!d) return null;
    const hit = this.dropOf(d), units = hit ? hit.L.units : this.run, launch = hit?.D.launch || '', role = this.role(s), N = this.needs(d);
    const c = costOf(d), R = num(d.msrp), L = c.landed, labor = num(d.costing?.labor), floor = clamp(num(this.floor), 0, 95);
    const cap = R > 0 ? R * (1 - floor / 100) : null, room = cap !== null && L > 0 ? cap - L : null;
    const goodsBy = launch ? Drops.addDays(launch, -PO_BUFFER) : '', left = goodsBy ? Drops.daysTo(goodsBy) : null, poBy = goodsBy && num(s.bulkDays) ? Drops.addDays(goodsBy, -num(s.bulkDays)) : '';
    const techWord = N.techs.length ? N.techs.join(' and ').toLowerCase() : 'decoration';
    let walk = null;
    if (room !== null && room > 0) {
      if (role === 'make' && labor > 0) walk = { short: money(labor + room) + ' CMT', long: `${money(labor + room)} a piece to sew (CMT)` };
      else if (role === 'make') walk = { short: money(c.bom + labor + room) + ' FP', long: `${money(c.bom + labor + room)} a piece, fabric included` };
      else if (role === 'decorate') walk = { short: '+' + money(room), long: `${money(room)} a piece for the ${techWord}` };
    }
    const note = !R ? 'Set a retail price on the tech pack to get a walk-away number.' : !(L > 0) ? "Fill the tech pack's Costing page to get a walk-away number."
      : room <= 0 ? `Already ${money(-room)} over the ${floor}% floor at ${money0(R)} retail: fix the costing or the price before you negotiate.`
      : role === 'decorate' ? `Landed now ${money(L)} at ${money0(R)} retail (${pct((R - L) / R)} margin). Decoration can add up to ${money(room)} a piece before margin drops under ${floor}%.`
      : `Landed now ${money(L)} at ${money0(R)} retail (${pct((R - L) / R)} margin). Anything up to ${walk ? walk.long : money(cap) + ' landed'} keeps it at ${floor}% or better.`;
    const from = (this.from || '').trim() || this.fromDefault(), fromLL = CITY_LL[from.toLowerCase()] || null, fromMi = fromLL && s.ll ? milesBetween(s.ll, fromLL) : null;
    return { d, list, hit, units, launch, goodsBy, left, poBy, R, L, labor, cap, room, walk, note, role, N, floor, techWord, x: fromMi !== null ? { mi: fromMi, hub: from.split(',')[0] } : this.dist(s, 'any'),
      me: Settings.get().designer || 'the DPP team', from, first: String(s.contact || '').trim().split(/\s+/)[0] || '',
      piece: d.name, cat: (CATS[d.category]?.label || 'piece').toLowerCase(), fabric: FABRICS[d.garment?.fabric]?.label.split('·')[0].trim() || '',
      month: launch ? new Date(launch + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' }) : '' };
  },
  pitchSteps(s, C) {
    const u = C.units, u2 = u * 2, mi = C.x ? Math.round(C.x.mi) : null, local = mi !== null && mi <= 150;
    const when = C.month ? `a ${C.month} launch` : 'our next drop', by = C.goodsBy ? `We need finished goods by ${Drops.fmtDate(C.goodsBy, true)}${C.left !== null ? ` (${C.left} days from today)` : ''}.` : '';
    const say = t => ({ say: t }), act = t => ({ act: t }), q = (t, why = '') => ({ q: t, why });
    const spoken = C.from.replace(/,\s*VA$/i, ', Virginia').replace(/,\s*NC$/i, ', North Carolina').replace(/,\s*SC$/i, ', South Carolina');
    const pitch = { make: `I'm lining up a maker for our ${C.piece}: about ${u} pieces for ${when}.`, decorate: `I need ${C.N.techs.length ? C.techWord : 'our artwork printed or embroidered'} on ${u} ${/s$/.test(C.cat) ? C.cat : /(ch|sh|x)$/.test(C.cat) ? C.cat + 'es' : C.cat + 's'} for ${when}.`, fabric: `I'm developing our ${C.piece} and want the fabric tested before we commit to bulk.`, other: `I'm sourcing for ${C.piece}: about ${u} pieces for ${when}.` }[C.role];
    const ask = {
      make: [q('What do you make most right now, and who for?', 'Listen for knits, streetwear and small brands.'),
        q('Do you sew from our tech pack and pattern, or do you make the pattern?', 'A first pattern often runs $200–600 a style. Grading is extra.'),
        q(`Are you set up for ${C.fabric ? C.fabric.toLowerCase() : 'heavyweight knits'}: overlock, coverstitch, rib cuffs and waistbands?`, 'Ask what they sewed on those machines last week.'),
        q('What is your minimum per style, and per colour? Can sizes mix inside it?', `We need ${u}${C.hit ? ` for ${C.hit.D.name}` : ''}.`),
        q('What does a sample cost, how long does it take, and does the fee come off the first order?', 'Domestic samples often run $150–400.'),
        q('From an approved sample, with fabric in your hands, how many days to finished bulk?', by || 'Write it in Bulk days on this record.'),
        q('Do you buy the fabric and trims, or do we supply them?', 'Full package vs CMT changes which price you compare.'),
        q('How do you take payment: deposit, balance, when?', '50% up front is common. 100% up front is a red flag.'),
        q('How do you check quality: inline, a final inspection, an AQL? What happens to seconds?'),
        q('Who are two brands I could call about you? Can I come see the floor?', 'A no on the visit is a red flag.')],
      decorate: [q('What is your minimum per design, and where do the price breaks fall: 24, 48, 72, 144?', `Ask for ${u} and ${u2}.`),
        q('Setup: screens per colour, digitizing for embroidery. One-time, and free on reorders?', 'Get it written into the quote.'),
        q('How do you price embroidery: by stitch count or by size?'),
        q('Do you supply blanks, or can we bring ours? If ours, who pays when one gets ruined?', 'A 2–3% spoilage allowance is common. Agree it up front.'),
        q('Can you match a Pantone, and will you run a strike-off before the full run?', 'Approve the strike-off on the real garment, not on paper.'),
        q('Turnaround from an approved proof, and does it change in your busy season?', by),
        q('Will you fold, bag and label to our spec, or ship them boxed?'),
        q('Who are two brands I could call about you?')],
      fabric: [q('Can you test weight (GSM), shrinkage after washing and colourfastness on our fabric?', 'Get results in writing, against the tech pack.'),
        q('What does it cost and how long does it take?'), q('Do you need an NDA or a work request first?'),
        q('Who do you send brands to for knitting, dyeing or cut and sew?', 'Labs know every mill in the state. Leave with names.')],
      other: [q('What is your minimum, and where do the price breaks fall?', `Ask for ${u} and ${u2}.`), q('Lead time from approved artwork, and what does a sample or proof cost?', by),
        q('Deposit and balance terms?'), q('Who are two brands I could call about you?')] }[C.role];
    const moq = num(s.moq) > u ? num(s.moq) : Math.max(300, u2), weeks = C.left > 0 ? Math.floor(C.left / 7) : 0;
    return [
      { h: 'Open', sub: '30 seconds, then ask for time', items: [say(`${C.first ? `Hi, is this ${C.first}? This is` : 'Hi, this is'} ${C.me} with DPP, Don't Postpone Passion. We're a streetwear brand out of ${spoken}, and we sell in small numbered drops: one run, it sells through, then the next.`), say(pitch + (local ? ` You're about ${mi} miles from us, and I want to keep it close to home.` : '')), say('Have you got five minutes, or is there a better time to call back?')] },
      { h: 'Ask, then let them talk', sub: 'write the answers into this record as you go', items: ask },
      { h: 'The ask', items: [say(C.role === 'fabric' ? `Here's what I'd like: a test of our ${C.fabric ? C.fabric.toLowerCase() : 'fabric'} for weight, shrinkage and colourfastness, with a price and a date.` : `Here's what I'd like: a sample of ${C.piece} first, and a written quote at ${u} and ${u2} pieces so I can see the price break. Can you get me that by ${Drops.fmtDate(Drops.addDays(localDay(), 7), true)}?`)] },
      { h: 'Negotiate', sub: 'strongest lever first; ask, then stop talking', items: [
        { lever: 'Repeat business', say: "This is drop one. If the sample's right, this style comes back every drop. What does the price look like if we commit to two runs?" },
        { lever: 'Sample fee back', say: 'Can the sample fee come off the first bulk order?' },
        { lever: 'Deposit', say: 'Can we do 30% to start and the balance when it ships?', note: '50/50 is normal. Never pay 100% before you see bulk.' },
        ...(C.role === 'make' ? [{ lever: 'Hit the minimum', say: 'If every colourway uses the same fabric and thread, can it count as one style for the minimum?' }] : C.role === 'decorate' ? [{ lever: 'Skip setups', say: 'If we keep the same ink colours across designs, can we skip a second setup?' }] : []),
        ...(weeks >= 3 ? [{ lever: 'Time instead of money', say: `We're giving you about ${weeks} weeks. Does a slower slot get a better rate?` }] : []),
        ...(local ? [{ lever: 'Pickup', say: `We're ${mi} miles away and we'll collect, so leave freight and cartons off the price.` }] : []),
        { lever: 'Credit', say: "We'll name you on the drop page and tag you at launch.", note: 'Offer it only if you mean it.' }] },
      { h: 'If they…', items: [
        { if: `say the minimum is ${moq}`, say: `Can you do ${u} at the ${moq} price, plus a small-run charge per piece? What's the number?` },
        { if: 'quote over your walk-away', say: C.walk ? `That's above what works for us. The most I can do is ${C.walk.long}. What would have to change to get there: fabric, trims, quantity or timing?` : "That's above what works for us. What would have to change to bring it down: fabric, trims, quantity or timing?", note: 'Then say nothing. Let them fill the silence.' },
        { if: "are booked for months", say: "When's your first open slot? We'll hold it with a deposit." },
        { if: 'want 100% up front', say: "We pay deposits on time, but not the whole run before we've seen bulk. Can we do 50/50?", note: 'If not, tick the red flag on this record.' },
        { if: 'ask for a tech pack first', say: "It's coming over today.", note: 'Use Send a design on this record.' },
        { if: "don't take small brands or knits", say: 'Understood. Who would you send us to?', note: 'Never hang up without a referral.' }] },
      { h: 'Close', items: [say(C.role === 'fabric' ? "So: test results and a price by [date]. I'll send the fabric details today. Who should they go to?" : `So: a sample of ${C.piece} by [date], a quote at ${u} and ${u2}, and terms in writing. I'll send the tech pack today. Who should it go to?`), act('Then press Log the call, and fill MOQ, sample and bulk days and pricing notes on this record.')] },
    ];
  },
  stepsText(steps) { return steps.map((st, i) => [`${i + 1}. ${st.h.toUpperCase()}${st.sub ? ' (' + st.sub + ')' : ''}`, ...st.items.map(x => x.lever ? `- ${x.lever}: "${x.say}"${x.note ? ' (' + x.note + ')' : ''}` : x.if ? `- If they ${x.if}: "${x.say}"${x.note ? ' (' + x.note + ')' : ''}` : x.q ? `- ${x.q}${x.why ? '  [' + x.why + ']' : ''}` : x.say !== undefined ? `"${x.say}"` : `> ${x.act}`)].join('\n')).join('\n\n'); },
  pitchEmail(s, C) {
    const u = C.units, L = C.hit?.L, sizes = L?.split ? L.sizes.map(z => `${z} ${L.split[z]}`).join(' · ') : '';
    const lines = [`Hi ${C.first || 'there'},`, '', "Thanks for the time today. Recapping so we're on the same page:", '', `• Piece: ${C.piece} (${C.d.styleNo}), ${C.cat}${C.fabric ? ', ' + C.fabric.toLowerCase() : ''}`];
    if (C.role === 'fabric') lines.push('• Tests: weight (GSM), shrinkage after washing, colourfastness', '• Please send the cost, the timing and what you need from us');
    else {
      lines.push(`• Quantity: ${u} pieces${sizes ? ` (${sizes})` : ''}; please also quote ${u * 2}`);
      if (C.role === 'decorate' && C.N.techs.length) lines.push(`• Decoration: ${C.N.techs.join(', ')}`);
      lines.push('• Sample: cost, timing, and whether the fee comes off the first order');
      if (C.goodsBy) lines.push(`• Timing: we need finished goods by ${Drops.fmtDate(C.goodsBy, true)}`);
      lines.push('• Terms: deposit and balance, and how you inspect quality');
    }
    lines.push('', 'The tech pack and renders are coming over separately.', '', C.me, "DPP · Don't Postpone Passion");
    return { subject: `DPP · ${C.piece} · ${C.role === 'fabric' ? 'fabric testing' : `sample + quote at ${u} / ${u * 2}`}`, body: lines.join('\n') };
  },
  pitchSec(s) {
    const C = this.pitchCtx(s);
    if (!C) return `<div class="sec"><h4><em>P</em>Pitch &amp; negotiate</h4><p class="hint">Add a design first: the call script is built from its tech pack and drop plan.</p></div>`;
    return `<div class="sec"><h4><em>P</em>Pitch &amp; negotiate<span class="r cap">${{ make: 'maker', decorate: 'decorator', fabric: 'fabric / lab', other: 'supplier' }[C.role]}</span></h4>
        <div class="fld"><label>Pitch for</label><select class="in" id="supPitchD">${C.list.map(d => { const h = this.dropOf(d); return `<option value="${d.id}" ${d.id === C.d.id ? 'selected' : ''}>${esc(d.styleNo)} · ${esc(d.name)}${h ? ' · ' + esc(h.D.name) : ''}</option>`; }).join('')}</select></div>
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Margin floor %</label><input class="in mono" id="supFloor" type="number" min="0" max="95" value="${esc(this.floor)}"></div><div class="fld"><label>We're from</label><input class="in" id="supFrom" value="${esc(this.from || '')}" placeholder="${esc(this.fromDefault())}"></div></div>
        <div class="dp-fig"><span>Units<b>${C.units}</b></span><span>Walk-away<b>${C.walk ? esc(C.walk.short) : '—'}</b></span><span>Goods by<b>${C.goodsBy ? esc(Drops.fmtDate(C.goodsBy)) : '—'}</b></span></div>
        <p class="hint" style="margin-top:8px">${esc(C.note)}${C.hit ? '' : ` Not in a drop yet, so units = the ${this.run}-unit run size.`}</p>
        <div class="grid2" style="margin-top:10px"><button class="btn primary sm" id="supPitch">Call script</button><button class="btn sm" id="supLog">Log the call</button></div></div>`;
  },
  openPitch(s) {
    const C = this.pitchCtx(s); if (!C) return;
    const steps = this.pitchSteps(s, C), E = this.pitchEmail(s, C), mail = 'Subject: ' + E.subject + '\n\n' + E.body, mi = C.x ? Math.round(C.x.mi) : null;
    let el = $('#pitchView'); if (!el) { el = document.createElement('div'); el.id = 'pitchView'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Call script'); document.body.appendChild(el); addEventListener('keydown', e => { if (e.key === 'Escape' && $('#pitchView')?.classList.contains('on')) this.closePitch(); }); }
    const item = x => x.lever ? `<div class="pv-lv"><b>${esc(x.lever)}</b><p class="say">“${esc(x.say)}”</p>${x.note ? `<p class="why">${esc(x.note)}</p>` : ''}</div>`
      : x.if ? `<div class="pv-lv"><b>If they ${esc(x.if)}</b><p class="say">“${esc(x.say)}”</p>${x.note ? `<p class="why">${esc(x.note)}</p>` : ''}</div>`
      : x.q ? `<li><span class="say">${esc(x.q)}</span>${x.why ? `<span class="why">${esc(x.why)}</span>` : ''}</li>`
      : x.say !== undefined ? `<p class="say">“${esc(x.say)}”</p>` : `<p class="act">${esc(x.act)}</p>`;
    const fact = (k, v) => v ? `<div><span>${k}</span><b>${v}</b></div>` : '';
    el.innerHTML = `<div class="ls-bar pv-bar"><b>Call script</b><span class="cap">${esc(s.name)} · ${esc(C.d.styleNo)} ${esc(C.piece)}</span><span class="sp"></span>
        ${s.phone ? `<a class="btn sm" href="tel:${esc(String(s.phone).replace(/[^\d+]/g, ''))}">Call ${esc(s.phone)}</a>` : ''}<button class="btn sm" data-pv="copy">Copy script</button><button class="btn sm" data-pv="email">Copy email</button>
        ${s.email ? `<a class="btn sm" href="mailto:${esc(s.email)}?subject=${encodeURIComponent(E.subject)}&amp;body=${encodeURIComponent(E.body)}">Email it</a>` : ''}<button class="btn primary sm" data-pv="log">Log the call</button><button class="btn sm" data-pv="close">Close</button></div>
      <div class="pv-body"><div class="pv-main">${steps.map((st, i) => { const qs = st.items.filter(x => x.q), rest = st.items.filter(x => !x.q); return `<section class="pv-step"><h3><em>${String(i + 1).padStart(2, '0')}</em>${esc(st.h)}${st.sub ? `<span>${esc(st.sub)}</span>` : ''}</h3>${rest.map(item).join('')}${qs.length ? `<ol>${qs.map(item).join('')}</ol>` : ''}</section>`; }).join('')}</div>
        <aside class="pv-side">
          <h5>Your numbers</h5><div class="pv-facts">${fact('Units', `${C.units} · quote ${C.units * 2} too`)}${fact('Retail', C.R ? money0(C.R) : '')}${fact('Landed now', C.L > 0 ? money(C.L) : '')}${fact('Margin floor', C.floor + '%')}${fact('Walk-away', C.walk ? esc(C.walk.long) : '')}${fact('Goods by', C.goodsBy ? esc(Drops.fmtDate(C.goodsBy, true)) : '')}${fact('PO by', C.poBy ? esc(Drops.fmtDate(C.poBy, true)) + (Drops.daysTo(C.poBy) < 0 ? ' · late' : '') : '')}${fact('Distance', mi !== null ? `${mi} mi from ${esc(C.x.hub)}` : '')}</div>
          <p class="why">${esc(C.note)}</p>
          ${[['MOQ', s.moq], ['Sample days', s.sampleDays], ['Bulk days', s.bulkDays], ['Deposit', s.deposit != null && s.deposit !== '' ? s.deposit + '%' : ''], ['Pricing', s.priceNotes]].some(([, v]) => v) ? `<h5>On file for ${esc(s.name)}</h5><div class="pv-facts">${[['MOQ', s.moq], ['Sample days', s.sampleDays], ['Bulk days', s.bulkDays], ['Deposit', s.deposit != null && s.deposit !== '' ? s.deposit + '%' : ''], ['Pricing', s.priceNotes]].map(([k, v]) => fact(k, v ? esc(v) : '')).join('')}</div>` : ''}
          <h5>Ballpark, domestic</h5><ul class="pv-list"><li>Sample: $150–400 a garment</li><li>First pattern: $200–600 a style</li><li>Grading: about $8–15 a size</li><li>Production minimums: often 100–300 a style</li><li>Deposit: 50% is common; 30/70 is worth asking</li></ul><p class="why">Directional, from price guides (Dec 2026). Two or three written quotes beat any guide.</p>
          <h5>Walk away if</h5><ul class="pv-list">${RED_FLAGS.map(([, l]) => `<li>${esc(l)}</li>`).join('')}</ul>
          <h5>Follow-up email</h5><pre class="pv-mail">${esc(mail)}</pre></aside></div>`;
    el.classList.add('on');
    el.onclick = async e => {
      const b = e.target.closest('[data-pv]'); if (!b) return; const k = b.dataset.pv;
      if (k === 'close') return this.closePitch();
      if (k === 'log') { this.closePitch(); return this.logCall(s); }
      const txt = k === 'copy' ? this.stepsText(steps) : mail;
      try { await navigator.clipboard.writeText(txt); toast(k === 'copy' ? 'Script copied' : 'Email copied'); } catch { toast("Couldn't reach the clipboard: select the text and copy it", true); }
    };
  },
  closePitch() { $('#pitchView')?.classList.remove('on'); },
  logCall(s) {
    s.notes = (s.notes ? s.notes.replace(/\s+$/, '') + '\n' : '') + `${localDay()} · Call (${Settings.get().designer || 'DPP'}): `;
    (s.vet ||= {}).call = true; if (s.status === 'Lead') s.status = 'Contacted';
    this.save(s); this.render();
    const ta = $('#supRight [data-sup="notes"]'); if (ta) { ta.scrollIntoView({ block: 'center' }); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    toast('Call logged. Add what they said.');
  },
  // Tech pack page: every supplier this design links to, with the warnings a factory hand-off needs cleared
  techPage(d) {
    const links = [], warn = [], run = this.run;
    if (d.factory) links.push(['Factory', d.factory, d.factoryId]); else warn.push('No factory set on the Overview page.');
    (d.bom || []).forEach(r => { if (r.supplier) links.push([r.component || 'BOM row', r.supplier, r.supplierId]); });
    const unlisted = (d.bom || []).filter(r => !r.supplier).length; if (unlisted) warn.push(`${unlisted} BOM row${unlisted > 1 ? 's have' : ' has'} no supplier.`);
    const rows = links.map(([role, name, id]) => {
      const s = id && this.get(id); if (!s) { warn.push(`${name} (${role}) is not in the supplier database.`); return `<tr><td>${esc(role)}</td><td>${esc(name)}</td><td colspan="6" class="tp-warn">Not in the supplier database</td></tr>`; }
      const x = this.dist(s, 'danville'), certs = s.certs || [], okC = certs.filter(c => this.certState(c) === 'ok'), bad = certs.filter(c => this.certState(c) === 'expired');
      if (!['Approved', 'Preferred'].includes(s.status)) warn.push(`${s.name} is still at "${s.status}", not Approved.`);
      if (bad.length) warn.push(`${s.name}: ${bad.map(c => c.kind).join(', ')} expired.`);
      if (s.moq && num(s.moq) > run) warn.push(`${s.name}: MOQ ${s.moq} is above the ${run}-unit run.`);
      if (this.flagN(s)) warn.push(`${s.name}: ${RED_FLAGS.filter(([k]) => s.flags?.[k]).map(([, l]) => l.toLowerCase()).join('; ')}.`);
      return `<tr><td>${esc(role)}</td><td><b>${esc(s.name)}</b><br><span class="tp-small">${esc(s.city)}${x ? ` · ${Math.round(x.mi)} mi from Danville` : ''}</span></td><td>${esc(s.status)}</td><td>${s.moq ?? '—'}</td><td>${s.sampleDays ?? '—'} / ${s.bulkDays ?? '—'} d</td><td>${okC.map(c => esc(c.kind)).join(', ') || '—'}${certs.length > okC.length ? `<br><span class="tp-small">${certs.length - okC.length} unverified / expired</span>` : ''}</td><td>${this.vet(s)}/${VET_STEPS.length}</td><td>${this.score(s) ?? '—'}</td></tr>`;
    });
    const uniq = [...new Set(warn)];
    return { title: 'Sourcing & suppliers', body: `<h3>Linked suppliers <em>from the DPP supplier database · run size ${run}</em><button class="tp-add add" data-supgo="1">Find suppliers for this design →</button></h3>
      <table class="tp-tbl"><thead><tr><th>Role</th><th>Supplier</th><th>Status</th><th class="num">MOQ</th><th>Sample / bulk</th><th>Verified certs</th><th>Vetting</th><th>Score</th></tr></thead><tbody>${rows.join('') || '<tr><td colspan="8" class="tp-small">No suppliers linked yet. Type a supplier name in the Factory field or the BOM Supplier column; names from the database autocomplete.</td></tr>'}</tbody></table>
      <h3 style="margin-top:18px">Before this goes to a factory</h3><div class="tp-desc">${uniq.length ? uniq.map(w => `<p>• ${esc(w)}</p>`).join('') : '<p>All linked suppliers are approved, certificates are current and minimums fit the run.</p>'}</div>` };
  },
};
document.addEventListener('click', e => { if (e.target.closest('[data-supgo]') && S.current) { Sup.forId = S.current.id; go('suppliers'); } });
addEventListener('beforeunload', () => Sup.flush());

/* =========================================================================
   17. Send to supplier — a supplier packet straight from the studio.
   Renders at supplier resolution (front, back, 3/4, side and a close-up of the neckline / dial / waistband), the
   tech pack as a static copy with what a supplier must not see stripped (TechPack.snapshot), the artwork files and,
   optionally, the 3D model. Delivered as a private link (team cloud: shares/{token}, read-only, expires, revocable,
   counts views; share.html renders it), through Gmail / the mail app / WhatsApp / the device share sheet (real files),
   or as plain downloads. Every send is logged on the supplier record (a Lead becomes Contacted) and in the design's
   revision log.
   ========================================================================= */
const SHARE_DAYS = 30;
const RENDER_PX = 2000;
const shareToken = () => { const b = crypto.getRandomValues(new Uint8Array(18)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const dataURLtoFile = (u, name) => { const [h, b] = u.split(','), mime = (h.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream', bin = atob(b), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new File([a], name, { type: mime }); };
const phoneDigits = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '1' + d; return d.length >= 11 ? d : ''; };
const Send = {
  pkt: null, sup: null, busy: false,
  // what goes out (keys are stable: they name the files and the share blobs)
  items(d) {
    const top = isTop(d.category), w = d.category === 'watch', det = Studio.detailShot();
    return [
      { key: 'three', label: '3/4 view', kind: 'render', on: true },
      { key: 'front', label: 'Front', kind: 'render', on: true },
      { key: 'back', label: w ? 'Back' : 'Back', kind: 'render', on: true },
      { key: 'side', label: 'Side', kind: 'render', on: !w },
      ...(det ? [{ key: 'detail', label: det.label, kind: 'render', on: true }] : []),
      { key: 'techpack', label: 'Tech pack (measurements, BOM, construction, artwork)', kind: 'tp', on: true },
      ...['front', 'back'].filter(s => d.artwork?.[s]?.some(l => !l.hidden)).map(s => ({ key: 'art_' + s, label: `Artwork file · ${s} (4096 px PNG)`, kind: 'art', on: true })),
      { key: 'glb', label: '3D model (.glb) for CLO / Browzwear', kind: 'glb', on: false },
    ].map(x => ({ ...x, top }));
  },
  message(d, s, link) {
    const g = d.garment || {}, F = FABRICS[g.fabric], N = Sup.needs(d), P = d.pom, run = Sup.run;
    const first = String(s?.contact || '').trim().split(/\s+/)[0];
    const T = isTop(d.category) ? topSpec(d) : null;
    const lines = [
      `${d.name} · ${CATS[d.category].label} · style ${d.styleNo}`,
      ...(d.category === 'watch' ? [`Case ${d.watch.dia} mm · ${d.watch.movement || ''}`] : [F ? `Fabric: ${F.label}${F.comp ? ' (' + F.comp + ')' : ''}` : '', `Colour: ${colorName(g.color)} ${String(g.color).toUpperCase()}`]),
      ...(T ? [`Construction: ${T.collar === 'hood' ? 'Hood' : collarLabel(T.collar)} · ${T.raglan ? 'raglan' : 'set-in'} sleeves${T.hoops ? ' · rugby hoops' : ''}${T.stripes ? ` · ${T.stripes} sleeve stripes` : ''}`] : []),
      ...(N.techs.length ? [`Decoration: ${N.techs.join(', ')}`] : []),
      P?.sizes?.length ? `Sizes: ${P.sizes[0]}–${P.sizes.at(-1)} · run of ${run} units per style` : `Run: ${run} units`,
    ].filter(Boolean);
    const subject = `DPP · ${d.styleNo} ${d.name}: quote + sample request`;
    const body = `Hi ${first || (s ? s.name + ' team' : 'there')},

I'm ${Settings.get().designer} with DPP (Don't Postpone Passion). We'd like a quote and a sample for this piece:

${lines.join('\n')}

${link ? `Renders and the full tech pack (measurements, BOM, construction, artwork) are here, no login needed:\n${link}` : 'Renders and the tech pack are attached.'}

Could you send:
1. Unit price at ${run} and ${run * 2} units
2. Minimum order per style / colour
3. Sample cost and lead time
4. Bulk lead time after sample approval

Thanks,
${Settings.get().designer}
DPP — Don't Postpone Passion`;
    return { subject, body };
  },
  async open(supId) {
    const d = S.current; if (!d) return toast('Open a design first', true);
    if (S.view !== 'studio') { go('studio'); }
    for (let i = 0; i < 120 && !(Studio.ok && Studio.root?.children.length); i++) await new Promise(r => setTimeout(r, 150));
    if (!Studio.root?.children.length) return toast('The 3D view is still loading. Try again in a moment.', true);
    this.pkt = null; this.items_ = this.items(d);
    const ranked = Sup.list.filter(s => s.status !== 'Rejected').map(s => ({ s, f: Sup.fit(s, d) })).sort((a, b) => (b.s.id === supId) - (a.s.id === supId) || b.f.pts - a.f.pts || a.s.name.localeCompare(b.s.name));
    this.sup = supId ? Sup.get(supId) : (Sup.get(d.factoryId) || ranked[0]?.s || null);
    const cloud = Cloud.on;
    this.close = modal(`<div class="snd">
      <h2>Send to supplier</h2><p class="sub">${esc(d.styleNo)} · ${esc(d.name)}. Renders and a supplier-safe tech pack: no retail price, costing, BOM costs or other suppliers.</p>
      <div class="fld"><label>Supplier</label><select class="in" id="sndSup">${ranked.map(({ s, f }) => `<option value="${s.id}" ${s.id === this.sup?.id ? 'selected' : ''}>${esc(s.name)} · ${esc(s.status)}${f.pts ? ' · fit ' + f.pts : ''}${s.email ? '' : ' · no email'}</option>`).join('')}</select></div>
      <div class="snd-to" id="sndTo"></div>
      <label class="lbl" style="margin-top:14px">Include</label>
      <div class="snd-items">${this.items_.map(x => `<label class="ck"><input type="checkbox" data-it="${x.key}" ${x.on ? 'checked' : ''}><span>${esc(x.label)}</span></label>`).join('')}</div>
      <div class="snd-shots" id="sndShots"></div>
      <div class="fld" style="margin-top:14px"><label>Subject</label><input class="in" id="sndSubj"></div>
      <div class="fld" style="margin-top:8px"><label>Message<b>edit freely</b></label><textarea class="in" id="sndBody" rows="12"></textarea></div>
      <div class="snd-link" id="sndLink">${cloud ? `<button class="btn primary" id="sndMake">Build packet + private link</button><span class="hint">Read-only page, no login, expires in ${SHARE_DAYS} days, revocable from the supplier record.</span>` : `<button class="btn primary" id="sndMake">Build packet</button><span class="hint">Private links need the team cloud (sign in). Attach the files instead: share sheet or downloads.</span>`}</div>
      <div class="snd-prog" id="sndProg"></div>
      <div class="snd-acts" id="sndActs"></div>
      <div class="acts"><button class="btn" data-x>Close</button></div></div>`, (m, close) => { $('[data-x]', m).onclick = close; this.wire(m); });
  },
  wire(m) {
    const d = S.current, msg = () => { const s = this.sup, mm = this.message(d, s, this.pkt?.link); $('#sndSubj', m).value = mm.subject; $('#sndBody', m).value = mm.body; };
    const to = () => { const s = this.sup; $('#sndTo', m).innerHTML = s ? `<span>${s.email ? esc(s.email) : '<em>No email on file</em>'}</span><span>${s.phone ? esc(s.phone) : '<em>No phone</em>'}</span>${s.ig ? `<span>${esc(s.ig)}</span>` : ''}` : '<em>Add suppliers in 06 Suppliers first.</em>'; };
    $('#sndSup', m).onchange = e => { this.sup = Sup.get(e.target.value); to(); msg(); this.actions(m); };
    to(); msg();
    $('#sndMake', m).onclick = () => this.build(m);
  },
  async build(m) {
    if (this.busy) return; this.busy = true; const d = S.current, prog = $('#sndProg', m), btn = $('#sndMake', m); btn.disabled = true;
    const sel = new Set($$('[data-it]', m).filter(i => i.checked).map(i => i.dataset.it)), step = t => { prog.textContent = t; };
    try {
      const files = [], st = d.styleNo.replace(/[^\w-]+/g, '_');
      // renders on the light studio background, same as the tech pack's own
      const bg = Studio.scene.background.clone(); Studio.scene.background.set('#efebe3'); Studio.tickHands();
      for (const x of this.items_.filter(x => x.kind === 'render' && sel.has(x.key))) {
        step(`Rendering ${x.label.toLowerCase()} at ${RENDER_PX} px…`); await new Promise(r => setTimeout(r, 30));
        const det = x.key === 'detail' ? Studio.detailShot() : null;
        files.push({ key: x.key, kind: 'render', label: x.label, name: `${st}_${x.key}.jpg`, mime: 'image/jpeg', data: Studio.snap(det ? null : x.key, RENDER_PX, det) });
      }
      Studio.scene.background.copy(bg);
      if (sel.has('techpack')) { step('Updating tech pack renders…'); await Studio.captureRenders(true); step('Writing the supplier tech pack…'); await new Promise(r => setTimeout(r, 30));
        const html = this.tpDoc(TechPack.snapshot(this.sup?.name || '')); files.push({ key: 'techpack', kind: 'tp', label: 'Tech pack', name: `${st}_tech-pack.html`, mime: 'text/html', data: html }); }
      for (const side of ['front', 'back']) if (sel.has('art_' + side)) { step(`Exporting ${side} artwork…`); await Assets.ready((d.artwork[side] || []).filter(l => l.asset).map(l => l.asset)); files.push({ key: 'art_' + side, kind: 'art', label: `Artwork · ${side}`, name: `${st}_${side}_art.png`, mime: 'image/png', data: Art.composite(d, side, 4096).toDataURL('image/png') }); }
      if (sel.has('glb')) { step('Exporting 3D model…'); const buf = await new Promise((res, rej) => new GLTFExporter().parse(Studio.root, res, rej, { binary: true })); const u = await fileToDataURL(new Blob([buf], { type: 'model/gltf-binary' })); files.push({ key: 'glb', kind: 'glb', label: '3D model', name: `${st}.glb`, mime: 'model/gltf-binary', data: u }); }
      this.pkt = { files, link: null, token: null };
      if (Cloud.on) { this.pkt.token = await this.publish(d, files, step); this.pkt.link = new URL('share.html#' + this.pkt.token, location.href).href; }
      const mm = this.message(d, this.sup, this.pkt.link); $('#sndSubj', m).value = mm.subject; $('#sndBody', m).value = mm.body; // the body now carries the link
      step(`${files.length} file${files.length === 1 ? '' : 's'} ready${this.pkt.link ? ' · link live' : ''}.`);
      $('#sndLink', m).innerHTML = this.pkt.link ? `<input class="in mono" readonly value="${esc(this.pkt.link)}"><button class="btn sm" id="sndCopy">Copy link</button><a class="btn sm" href="${esc(this.pkt.link)}" target="_blank" rel="noopener">Preview ↗</a>` : '';
      const c = $('#sndCopy', m); if (c) c.onclick = () => { navigator.clipboard.writeText(this.pkt.link).then(() => toast('Link copied')); this.log('link'); };
      this.actions(m);
    } catch (e) { console.error('[send]', e); step(''); toast('Packet failed: ' + (e.message || e), true); btn.disabled = false; }
    this.busy = false;
  },
  // shares/{t}: head (written last, so a supplier never opens a half-written packet) + shares/{t}/b/{key}/c/{i} chunks
  async publish(d, files, step) {
    const F = Cloud.F, t = shareToken(), head = [];
    let done = 0; const total = files.reduce((s, f) => s + Math.ceil(f.data.length / CHUNK), 0);
    for (const f of files) {
      const n = Math.ceil(f.data.length / CHUNK), ws = [];
      for (let i = 0; i < n; i++) ws.push(F.setDoc(Cloud.ref('shares', t, 'b', f.key, 'c', String(i).padStart(3, '0')), { d: f.data.slice(i * CHUNK, (i + 1) * CHUNK) }).then(() => step(`Uploading… ${Math.round(++done / total * 100)}%`)));
      await Promise.all(ws);
      await F.setDoc(Cloud.ref('shares', t, 'b', f.key), { n, len: f.data.length });
      head.push({ key: f.key, kind: f.kind, label: f.label, name: f.name, mime: f.mime, n, len: f.data.length });
    }
    await F.setDoc(Cloud.ref('shares', t), { v: 1, created: F.serverTimestamp(), exp: F.Timestamp.fromMillis(Date.now() + SHARE_DAYS * 864e5), revoked: false, views: 0,
      from: Settings.get().designer, to: this.sup?.name || '', supplierId: this.sup?.id || '', designId: d.id, styleNo: d.styleNo, name: d.name, category: CATS[d.category].label, files: head });
    return t;
  },
  actions(m) {
    const box = $('#sndActs', m); if (!this.pkt) { box.innerHTML = ''; return; }
    const s = this.sup, subj = () => $('#sndSubj', m).value, body = () => $('#sndBody', m).value, wa = phoneDigits(s?.phone);
    const imgs = () => this.pkt.files.filter(f => f.kind === 'render').map(f => dataURLtoFile(f.data, f.name));
    const canFiles = !!navigator.canShare && (() => { try { return navigator.canShare({ files: imgs().slice(0, 1) }); } catch { return false; } })();
    box.innerHTML = `<label class="lbl">Send it</label><div class="snd-grid">
      <button class="btn" data-ch="gmail" ${s?.email ? '' : 'disabled title="No email on file"'}>Gmail</button>
      <button class="btn" data-ch="mail" ${s?.email ? '' : 'disabled title="No email on file"'}>Mail app</button>
      <button class="btn" data-ch="whatsapp">WhatsApp${wa ? '' : ' (pick contact)'}</button>
      <button class="btn" data-ch="share" ${canFiles ? '' : 'disabled title="This browser can\'t share files. Use downloads."'}>Share sheet + files</button>
      <button class="btn" data-ch="copy">Copy message</button>
      <button class="btn" data-ch="files">Download files</button></div>
      <button class="btn sm" data-preview style="margin-top:8px">Preview what the supplier sees ↗</button>
      ${this.pkt.link ? '' : '<p class="hint" style="margin-top:6px">Email links can\'t carry attachments: download the files and attach them, or use the share sheet.</p>'}`;
    // preview: the supplier page, fed this packet directly (works without the cloud too)
    $('[data-preview]', box).onclick = () => {
      const d = S.current, w = window.open('share.html#preview', '_blank'); if (!w) return toast('Allow pop-ups to preview', true);
      const head = { styleNo: d.styleNo, name: d.name, category: CATS[d.category].label, from: Settings.get().designer, to: this.sup?.name || '', exp: Date.now() + SHARE_DAYS * 864e5 };
      const files = this.pkt.files.map(f => ({ key: f.key, kind: f.kind, label: f.label, name: f.name, mime: f.mime, data: f.data }));
      const on = e => { if (e.source === w && e.data?.type === 'dpp-packet-ready') { w.postMessage({ type: 'dpp-packet', head, files }, location.origin); removeEventListener('message', on); } };
      addEventListener('message', on);
    };
    $$('[data-ch]', box).forEach(b => b.onclick = async () => {
      const ch = b.dataset.ch, e = encodeURIComponent;
      if (ch === 'gmail') window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${e(s.email)}&su=${e(subj())}&body=${e(body())}`, '_blank', 'noopener');
      if (ch === 'mail') location.href = `mailto:${e(s.email)}?subject=${e(subj())}&body=${e(body())}`;
      if (ch === 'whatsapp') window.open(`https://wa.me/${wa}?text=${e(body())}`, '_blank', 'noopener');
      if (ch === 'share') { try { await navigator.share({ title: subj(), text: body(), files: imgs() }); } catch (err) { if (err.name === 'AbortError') return; toast('Share failed: ' + err.message, true); return; } }
      if (ch === 'copy') { await navigator.clipboard.writeText(subj() + '\n\n' + body()); toast('Message copied'); }
      if (ch === 'files') { for (const f of this.pkt.files) { download(f.name, f.kind === 'tp' ? new Blob([f.data], { type: 'text/html' }) : f.data); await new Promise(r => setTimeout(r, 350)); } } // one file each, never a zip
      this.log(ch);
    });
  },
  // a downloaded tech pack opens on its own: the studio's stylesheet inlined from this page's sheet rules
  tpDoc(html) {
    let css = ''; try { for (const sh of document.styleSheets) { if (!/style\.css/.test(sh.href || '')) continue; for (const r of sh.cssRules) if (/^:root|tp-|@media print|@page/.test(r.cssText)) css += r.cssText + '\n'; } } catch { /* cross-origin sheet */ }
    const logo = Mark.img ? (() => { try { const c = document.createElement('canvas'), h = 160, w = Math.round(h * Mark.aspect); c.width = w; c.height = h; Mark.draw(c.getContext('2d'), w / 2, h / 2, w, h, '#14172B'); return c.toDataURL('image/png'); } catch { return ''; } })() : '';
    const doc = document.createElement('div'); doc.innerHTML = html; if (logo) $$('[data-mark]', doc).forEach(m => { m.innerHTML = `<img src="${logo}" alt="DPP" style="width:100%;display:block">`; }); // the mask points at assets/: inline the mark so the file stands alone
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(S.current?.styleNo || '')} tech pack · DPP</title><link href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet"><style>*{box-sizing:border-box;margin:0;padding:0}${css}html,body{margin:0;background:#e9e5dc;font:13px/1.45 Inter,Arial,sans-serif;color:#14172B}#tpScroll{padding:24px 0}.tp-v{white-space:pre-wrap}.tp-head h2{font-family:'Archivo Black',Arial Black,sans-serif;font-weight:400}@media print{html,body{background:#fff}#tpScroll{padding:0}}</style></head><body><div id="tpScroll">${doc.innerHTML}</div></body></html>`;
  },
  // every send is on the record: the supplier (Lead → Contacted) and the design's revision log
  log(channel) {
    const d = S.current, s = this.sup; if (!d || !this.pkt) return;
    if (this.pkt.logged?.[channel]) return; (this.pkt.logged ||= {})[channel] = 1;
    const by = Settings.get().designer, items = this.pkt.files.map(f => f.key);
    if (s) { (s.sent ||= []).unshift({ id: uid('snd'), at: Date.now(), by, designId: d.id, styleNo: d.styleNo, name: d.name, channel, token: this.pkt.token, link: this.pkt.link, items }); if (s.status === 'Lead') s.status = 'Contacted'; Sup.save(s); }
    d.revisions.push(row({ date: today(), author: by, note: `Sent to ${s ? s.name : 'supplier'} (${channel}): ${items.join(', ')}` })); touch();
  },
  // supplier record: what went out, live view counts from the share docs, revoke
  async views(token) { if (!Cloud.on || !token) return null; try { const h = await Cloud.F.getDoc(Cloud.ref('shares', token)); return h.exists() ? h.data() : null; } catch { return null; } },
  async revoke(token) { if (!Cloud.on) return; await Cloud.F.updateDoc(Cloud.ref('shares', token), { revoked: true }); toast('Link revoked: the supplier page now shows as expired'); },
};

/* =========================================================================
   18. Drops — plan a drop and print its line sheet.
   A drop holds the plan: launch date, which designs, units and the size split
   per piece. Product facts stay on the design (retail, BOM costing, edition cap,
   factory), so the tech pack and the drop never disagree.
   Firestore: drops/{id}. Until that rule is published, drops save on this device.
   ========================================================================= */
const DROP_STATUS = ['Planning', 'Locked', 'Live', 'Sold out', 'Archived'];
// Default size split, % of units. Starting points from apparel order histories (M and L carry the run), nudged toward
// L / XL because DPP cuts boxy and oversized. Replace with DPP's own sell-through once the first drop has sold.
const SIZE_CURVES = {
  'XS,S,M,L,XL,2XL': { XS: 4, S: 12, M: 26, L: 30, XL: 19, '2XL': 9 },
  'S,M,L,XL,2XL': { S: 12, M: 28, L: 31, XL: 20, '2XL': 9 },
  '28,30,32,34,36,38': { 28: 6, 30: 18, 32: 28, 34: 26, 36: 15, 38: 7 },
  'S,M,L': { S: 22, M: 48, L: 30 },
};
const PO_BUFFER = 14; // days from the factory's ship date to launch: freight, QC, product photos
const money0 = v => (num(v) < 0 ? '−$' : '$') + Math.round(Math.abs(num(v))).toLocaleString('en-US');
const pct = v => Math.round(v * 100) + '%';
const localDay = (t = new Date()) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
// Unit cost from the tech pack: BOM + CMT, duty on both, then freight and overhead per unit
function costOf(d) {
  const bom = (d.bom || []).reduce((a, r) => a + num(r.qty) * num(r.cost), 0), c = d.costing || {};
  return { bom, landed: (bom + num(c.labor)) * (1 + num(c.dutyPct) / 100) + num(c.freight) + num(c.overhead) };
}
const Drops = {
  list: [], sel: null, piece: null, q: '', cloudOff: false, seeded: false,
  async load() { try { this.list = (await DB.all('drops')) || []; } catch { this.list = []; } },
  init() {
    const v = $('#view-drops');
    v.addEventListener('click', e => this.click(e));
    v.addEventListener('input', e => this.input(e));
    v.addEventListener('change', e => { const t = e.target, D = this.cur(); if (D && (t.dataset.dp === 'name')) this.tagDesigns(D); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#lsView')?.classList.contains('on')) this.closePreview(); });
    addEventListener('beforeunload', () => { this.flush(); this.flushDesigns(); });
  },
  // ---- storage + team sync (same pattern as suppliers) ----
  save(v, quiet) {
    if (!quiet) { v.updated = Date.now(); v.by = Settings.get().designer; } else v.updated ||= Date.now();
    DB.raw.put('drops', v).catch(() => { });
    if (Cloud.on) Cloud.F.setDoc(Cloud.ref('drops', v.id), JSON.parse(JSON.stringify(v))).catch(e => this.cloudErr(e));
  },
  _st: {}, saveSoon(v) { clearTimeout(this._st[v.id]?.t); this._st[v.id] = { v, t: setTimeout(() => { delete this._st[v.id]; this.save(v); }, 600) }; },
  flush() { Object.values(this._st).forEach(({ v, t }) => { clearTimeout(t); this.save(v); }); this._st = {}; },
  snapshot(s) {
    this.cloudOff = false;
    s.docChanges().forEach(ch => { const id = ch.doc.id, i = this.list.findIndex(x => x.id === id);
      if (ch.type === 'removed') { if (i >= 0) this.list.splice(i, 1); DB.raw.del('drops', id).catch(() => { }); return; }
      const v = { id, ...ch.doc.data() }; if (i >= 0 && (this.list[i].updated || 0) > (v.updated || 0)) return; if (i >= 0) this.list[i] = v; else this.list.push(v); DB.raw.put('drops', v).catch(() => { }); });
    // First server answer: upload drops this device made while sync was off; later, drop local copies a teammate deleted.
    if (!this.seeded && !s.metadata.fromCache) {
      this.seeded = true; const ids = new Set(s.docs.map(x => x.id)), key = 'dpp.dropsSeeded.' + Cloud.cfg.projectId, first = !localStorage.getItem(key);
      [...this.list].filter(v => !ids.has(v.id)).forEach(v => { if (first) this.save(v, true); else { this.list = this.list.filter(x => x !== v); DB.raw.del('drops', v.id).catch(() => { }); } });
      localStorage.setItem(key, '1');
    }
    if (S.view === 'drops' && !document.activeElement?.closest?.('#dropRight, #dropLeft')) this.render();
  },
  cloudErr(e) { console.warn('[drops]', e?.code || e); if (this.cloudOff) return; this.cloudOff = true; if (S.view === 'drops') this.renderLeft(); },
  // Retail and edition cap live on the design. Writes to a design that isn't open are batched per design.
  _dt: {}, touchDesign(d) {
    if (d === S.current) { touch(); return; }
    d.updated = Date.now(); d.updatedByName = Settings.get().designer;
    clearTimeout(this._dt[d.id]?.t); this._dt[d.id] = { d, t: setTimeout(() => { delete this._dt[d.id]; DB.put('designs', d); }, 600) };
  },
  flushDesigns() { Object.values(this._dt).forEach(({ d, t }) => { clearTimeout(t); DB.put('designs', d); }); this._dt = {}; },
  tagDesigns(D) { D.pieces.forEach(p => { const d = S.designs.find(x => x.id === p.id); if (d && d.drop !== D.name) { d.drop = D.name; this.touchDesign(d); } }); },
  // ---- derived ----
  cur() { return this.list.find(x => x.id === this.sel) || null; },
  sorted() { const k = x => x.status === 'Archived' ? 2 : x.launch ? 0 : 1; return this.list.slice().sort((a, b) => k(a) - k(b) || (a.launch || '').localeCompare(b.launch || '') || (a.created || 0) - (b.created || 0)); },
  orphans() { const have = new Set(this.list.map(x => x.name.trim().toLowerCase())), m = new Map(); S.designs.forEach(d => { const n = String(d.drop || '').trim(); if (n && !have.has(n.toLowerCase())) m.set(n, [...(m.get(n) || []), d.id]); }); return [...m]; },
  sizesOf(d) { if (d.category === 'watch' || isBag(d.category) || d.category === 'scarf') return []; const s = (d.pom?.sizes || []).filter(x => !['ONE', 'SPEC'].includes(x)); return s.length > 1 ? s : []; },
  // units split across sizes by weight (the curve, or the split someone set), largest remainder so it sums exactly
  split(units, sizes, weights) {
    const w = weights && sizes.some(s => num(weights[s]) > 0) ? weights : SIZE_CURVES[sizes.join(',')] || Object.fromEntries(sizes.map((s, i) => [s, 1 + Math.min(i, sizes.length - 1 - i)]));
    const tot = sizes.reduce((a, s) => a + num(w[s]), 0) || 1, raw = sizes.map(s => units * num(w[s]) / tot), out = raw.map(Math.floor);
    let left = units - out.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
    return Object.fromEntries(sizes.map((s, i) => [s, out[i]]));
  },
  line(p, D) {
    const d = S.designs.find(x => x.id === p.id); if (!d) return null;
    const isW = d.category === 'watch', sizes = this.sizesOf(d), manual = !isW && sizes.length > 0 && !!p.split && sizes.every(s => s in p.split);
    // p.split is the shape someone typed (kept as weights), p.units the total: typing a new total rescales that shape
    // without eroding it keystroke by keystroke, and a total equal to the typed split reproduces it exactly
    const units = isW ? Math.round(num(d.edition) || 150) : Math.max(0, Math.round(num(p.units)));
    const split = sizes.length ? this.split(units, sizes, manual ? p.split : null) : null;
    const retail = num(d.msrp), landed = costOf(d).landed, fac = d.factoryId ? Sup.get(d.factoryId) : null, lead = num(fac?.bulkDays);
    const L = { d, p, isW, sizes, split, manual, units, retail, landed, buy: units * landed, rev: units * retail, margin: retail > 0 && landed > 0 ? (retail - landed) / retail : null, fac, lead, launch: D?.launch || '' };
    L.poBy = L.launch && lead ? this.addDays(L.launch, -(lead + PO_BUFFER)) : null;
    const open = Notes.openCount(d.id);
    L.checks = [['Approved', ['Approved', 'Production'].includes(d.status), `Status is ${d.status}`], ['Factory set', !!d.factory, 'No factory on the tech pack'], ['Costed', landed > 0, 'No landed cost: fill the BOM and costing'], ['Priced', retail > 0, 'No retail price'], ['Renders saved', !!(d.renders?.front || d._remoteMedia?.front), 'No tech pack renders'], ['Notes clear', !open, `${open} open note${open === 1 ? '' : 's'}`]];
    L.ready = L.checks.every(c => c[1]);
    return L;
  },
  lines(D) { return (D?.pieces || []).map(p => this.line(p, D)).filter(Boolean); },
  // The buy and sell-out add up every piece. Profit, margin and break-even only count pieces with both a cost and a
  // price, so a piece that isn't priced yet can't drag the margin to zero (or one with no cost inflate it).
  totals(Ls) {
    const sum = (A, k) => A.reduce((a, L) => a + L[k], 0), full = Ls.filter(L => L.landed > 0 && L.retail > 0);
    const t = { units: sum(Ls, 'units'), buy: sum(Ls, 'buy'), rev: sum(Ls, 'rev'), n: Ls.length, full: full.length, missing: Ls.length - full.length };
    const fb = sum(full, 'buy'), fr = sum(full, 'rev');
    t.gp = full.length ? fr - fb : null; t.margin = fr > 0 ? (fr - fb) / fr : null; t.be = fr > 0 && fb > 0 ? fb / fr : null;
    return t;
  },
  addDays(iso, n) { const t = new Date(iso + 'T12:00:00'); t.setDate(t.getDate() + n); return localDay(t); },
  daysTo(iso) { return iso ? Math.round((new Date(iso + 'T12:00:00') - new Date(localDay() + 'T12:00:00')) / 864e5) : null; },
  fmtDate(iso, long) { return iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-US', long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }) : ''; },
  specLine(d) {
    const g = d.garment || {};
    if (d.category === 'watch') { const W = watchSpec(d); return W.head === 'shock' ? `Shock resin · ${W.dia} mm · ${W.display === 'anadigi' ? 'Ana-digi' : 'Digital'}` : `${CASE_SHAPES[W.shape]} ${W.dia} mm · ${W.caseMat === 'wood' ? WOODS[W.caseWood]?.label : CASE_MATS[W.caseMat]?.label || 'Steel'} · ${STRAPS[W.strap]}`; }
    const f = FABRICS[g.fabric], fab = f ? f.label.split('·')[0].trim() + (f.gsm ? ` · ${f.gsm} gsm` : '') : '';
    const cut = isTop(d.category) ? (FITS[g.fit]?.label || 'Boxy') + ' fit' : d.category === 'pants' ? (pantStyle(g) === 'sweat' ? 'Cuffed sweatpant' : 'Straight leg') : '';
    return [CATS[d.category].label, fab, cut].filter(Boolean).join(' · ');
  },
  compLine(d) { return d.category === 'watch' ? watchSpec(d).movement || '' : FABRICS[d.garment?.fabric]?.comp || ''; },
  // ---- actions ----
  create(name, ids = []) {
    let n = this.list.length + 1; const taken = new Set(this.list.map(x => x.name.toLowerCase())); while (!name && taken.has(('Drop ' + String(n).padStart(3, '0')).toLowerCase())) n++;
    const D = { id: uid('drop_'), name: name || 'Drop ' + String(n).padStart(3, '0'), title: '', launch: '', time: '', status: 'Planning', notes: '', pieces: ids.map(id => ({ id, units: this.defaultUnits(id), split: null })), created: Date.now() };
    this.list.push(D); this.save(D); this.sel = D.id; this.piece = null; this.tagDesigns(D); this.render();
    $('#dropRight [data-dp="title"]')?.focus();
  },
  defaultUnits(id) { const d = S.designs.find(x => x.id === id); return d?.category === 'watch' ? num(d.edition) || 150 : 150; },
  addPiece(id) { const D = this.cur(); if (!D || D.pieces.some(p => p.id === id)) return; D.pieces.push({ id, units: this.defaultUnits(id), split: null }); this.save(D); this.tagDesigns(D); this.piece = id; this.render(); },
  removePiece() {
    const D = this.cur(), d = S.designs.find(x => x.id === this.piece); if (!D) return;
    D.pieces = D.pieces.filter(p => p.id !== this.piece); this.save(D); this.untag(d, D);
    this.piece = null; this.render();
  },
  // a design left drop D: point its Drop field at another plan it's still in (a restock), else clear it
  untag(d, D) { if (!d || d.drop !== D.name) return; const o = this.list.find(x => x !== D && x.pieces.some(p => p.id === d.id)); d.drop = o ? o.name : ''; this.touchDesign(d); },
  async del() {
    const D = this.cur(); if (!D || !await confirmBox('Delete ' + D.name + '?', 'The drop plan (units, size splits, launch date) is removed for everyone. The designs stay in the Library.')) return;
    D.pieces.forEach(p => this.untag(S.designs.find(x => x.id === p.id), D));
    this.list = this.list.filter(x => x !== D); DB.raw.del('drops', D.id).catch(() => { }); if (Cloud.on) Cloud.F.deleteDoc(Cloud.ref('drops', D.id)).catch(e => this.cloudErr(e));
    this.sel = null; this.piece = null; this.render();
  },
  click(e) {
    const t = e.target, D = this.cur(), on = s => t.closest(s);
    if (on('[data-drop]')) { this.sel = on('[data-drop]').dataset.drop; this.piece = null; this.render(); return; }
    if (on('#dropNew') || on('#dropNew2')) return this.create();
    if (on('[data-import]')) { const n = on('[data-import]').dataset.import, hit = this.orphans().find(([x]) => x === n); return this.create(n, hit ? hit[1] : []); }
    if (on('[data-dadd]')) return this.addPiece(on('[data-dadd]').dataset.dadd);
    if (on('[data-piece]')) { const id = on('[data-piece]').dataset.piece; this.piece = id === this.piece ? null : id; this.renderMain(); this.renderRight(); return; }
    if (on('#dropDel')) return this.del();
    if (on('#dpRemove')) return this.removePiece();
    if (on('#dpCurve') && D) { const p = D.pieces.find(x => x.id === this.piece); if (p) { p.split = null; this.save(D); this.renderMain(); this.renderRight(); } return; }
    if (on('[data-dopen]') && this.piece) return openDesign(this.piece, on('[data-dopen]').dataset.dopen);
    if (on('[data-ls]')) return this.preview(on('[data-ls]').dataset.ls === '1');
    if (on('[data-csv]')) return this.csv();
  },
  input(e) {
    const t = e.target, D = this.cur();
    if (t.id === 'dropQ') { this.q = t.value; const P = $('#dropPool'); if (P) P.innerHTML = this.poolHTML(); return; }
    if (!D) return;
    if (t.dataset.dp) { D[t.dataset.dp] = t.value; this.saveSoon(D); this.renderMain(); const l = $('#dropList'); if (l) l.innerHTML = this.listHTML(); this.syncRight(); return; }
    const p = D.pieces.find(x => x.id === this.piece), L = p && this.line(p, D); if (!L) return;
    const k = t.dataset.pc, val = Math.max(0, Math.round(num(t.value)));
    if (k === 'msrp') { L.d.msrp = t.value === '' ? null : Math.max(0, num(t.value)); this.touchDesign(L.d); }
    else if (k === 'edition') { if (!val) return; L.d.edition = val; this.touchDesign(L.d); }
    else if (k === 'units') { p.units = val; this.saveSoon(D); }
    else if (t.dataset.sz) { p.split = { ...L.split, [t.dataset.sz]: val }; p.units = Object.values(p.split).reduce((a, b) => a + b, 0); this.saveSoon(D); }
    else return;
    this.renderMain(); this.syncRight();
  },
  // ---- UI ----
  render() {
    if (!$('#view-drops')) return;
    if (this.sel && !this.cur()) this.sel = null;
    if (!this.sel && this.list.length) this.sel = this.sorted()[0].id;
    const D = this.cur(); if (!D || (this.piece && !D.pieces.some(p => p.id === this.piece))) this.piece = null;
    this.renderLeft(); this.renderMain(); this.renderRight();
  },
  listHTML() {
    return this.sorted().map(x => { const n = this.daysTo(x.launch), when = x.launch ? this.fmtDate(x.launch) + (n > 0 ? ` · ${n}d` : n === 0 ? ' · today' : '') : 'No date';
      return `<button class="drop-item ${x.id === this.sel ? 'on' : ''}" data-drop="${x.id}"><b>${esc(x.name)}${x.title ? ` <span>${esc(x.title)}</span>` : ''}</b><span class="cap">${when} · ${x.pieces.length} pc · ${esc(x.status)}</span></button>`; }).join('');
  },
  poolHTML() {
    const D = this.cur(); if (!D) return ''; const inD = new Set(D.pieces.map(p => p.id)), q = this.q.trim().toLowerCase();
    const pool = S.designs.filter(d => !inD.has(d.id) && (!q || [d.name, d.styleNo, CATS[d.category]?.label].join(' ').toLowerCase().includes(q))).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    return pool.map(d => { const w = this.list.filter(x => x !== D && x.pieces.some(p => p.id === d.id)).map(x => x.name);
      return `<button class="layer" data-dadd="${d.id}" title="Add to ${esc(D.name)}"><span class="ty">${esc(CATS[d.category]?.code || '')}</span><span class="nm">${esc(d.name)}</span>${w.length ? `<span class="chip" title="Also in ${esc(w.join(', '))}">${esc(w[0])}</span>` : ''}<span class="add">+</span></button>`; }).join('')
      || `<p class="hint">${q ? 'No design matches.' : 'Every design is in this drop.'}</p>`;
  },
  renderLeft() {
    const D = this.cur(), o = this.orphans();
    $('#dropLeft').innerHTML = `<div class="sec"><h4><em>A</em>Drops<span class="r"><button class="btn sm primary" id="dropNew">+ Drop</button></span></h4>
        ${this.list.length ? `<div class="drop-list" id="dropList">${this.listHTML()}</div>` : '<p class="hint">No drops yet.</p>'}
        ${o.length && this.list.length ? `<div class="drop-found"><span class="cap">On designs, not planned yet</span>${o.map(([n, ids]) => `<button class="btn sm" data-import="${esc(n)}">${esc(n)} · ${ids.length}</button>`).join('')}</div>` : ''}
        ${this.cloudOff && Cloud.on ? '<p class="hint warn" style="margin-top:10px">Drops save on this device only until the updated firestore.rules (drops) is published.</p>' : ''}</div>
      ${D ? `<div class="sec"><h4><em>B</em>Add pieces</h4><input class="in" id="dropQ" placeholder="Search designs…" value="${esc(this.q)}"><div class="layers" id="dropPool" style="margin-top:8px">${this.poolHTML()}</div></div>` : ''}`;
  },
  renderMain() {
    const D = this.cur(), M = $('#dropMain'); if (!M) return;
    if (!D) { const o = this.orphans();
      M.innerHTML = `<div class="empty drop-empty"><h3>Plan a drop</h3><p>Put designs in a drop, set the launch date and the units. The studio works out the buy, sell-out revenue, margin, the size split for the factory and when each PO has to go in, then prints the line sheet.</p>
        <button class="btn primary" id="dropNew2">Plan the first drop</button>
        ${o.length ? `<div class="drop-found"><span class="cap">Already on designs</span>${o.map(([n, ids]) => `<button class="btn sm" data-import="${esc(n)}">${esc(n)} · ${ids.length} piece${ids.length === 1 ? '' : 's'}</button>`).join('')}</div>` : ''}</div>`;
      return; }
    const Ls = this.lines(D), T = this.totals(Ls), n = this.daysTo(D.launch), ready = Ls.filter(L => L.ready).length;
    const kpi = (l, v, s, cls = '') => `<div class="${cls}"><span class="cap">${l}</span><b>${v}</b><small>${s}</small></div>`;
    const late = Ls.filter(L => L.poBy && this.daysTo(L.poBy) < 0);
    const part = T.missing && T.full ? ` · ${T.full} of ${T.n} pieces` : '';
    const warn = [T.missing ? `${T.missing} piece${T.missing === 1 ? ' has' : 's have'} no landed cost or retail price yet: the buy and sell-out undercount, and profit, margin and break-even count ${T.full ? 'only the ' + T.full + ' piece' + (T.full === 1 ? '' : 's') + ' with both' : 'nothing until one piece has both'}.` : '',...late.map(L => `PO for ${L.d.styleNo} was due ${this.fmtDate(L.poBy)}: at ${L.lead} bulk days it can't land before launch.`)].filter(Boolean);
    M.innerHTML = `<div class="drop-head"><div class="t"><span class="cap">${esc(D.name)} · ${esc(D.status)}</span><h2>${esc(D.title || D.name)}</h2>
        <div class="when">${D.launch ? `Launch ${esc(this.fmtDate(D.launch, true))}${D.time ? ' · ' + esc(D.time) : ''} · <b>${n > 0 ? n + ' days out' : n === 0 ? 'today' : Math.abs(n) + ' days ago'}</b>` : 'No launch date yet. Set it on the right.'}</div></div>
        <div class="acts"><button class="btn sm" data-csv="1">PO quantities · CSV</button><button class="btn sm primary" data-ls="0">Line sheet</button></div></div>
      <div class="drop-kpis">${kpi('Pieces', String(Ls.length).padStart(2, '0'), `${ready} of ${Ls.length} ready`)}${kpi('Units', T.units.toLocaleString('en-US'), 'across every size')}${kpi('The buy', money0(T.buy), 'units × landed cost')}${kpi('Sell-out revenue', money0(T.rev), 'units × retail')}${kpi('Gross profit', T.gp != null ? money0(T.gp) : '—', T.margin != null ? pct(T.margin) + ' margin' + (part || ' at sell-out') : 'needs cost and price', T.gp < 0 ? 'bad' : '')}${kpi('Break-even', T.be != null ? pct(T.be) : '—', T.be != null ? 'sold covers the buy' + part : 'needs cost and price', T.be > 1 ? 'bad' : '')}</div>
      ${warn.length ? `<div class="drop-warn">${warn.map(w => `<span>${esc(w)}</span>`).join('')}</div>` : ''}
      <div class="drop-tbl">${Ls.length ? `<div class="drop-cols cap"><span></span><span>Piece</span><span class="n">Units</span><span class="n">Cost → retail</span><span class="n">Buy</span><span class="n">PO by</span><span class="n">Ready</span></div>${Ls.map(L => this.rowHTML(L)).join('')}`
        : '<div class="empty"><h3>No pieces yet</h3><p>Add designs from the list on the left. Units, the size split and the line sheet build from their tech packs.</p></div>'}</div>`;
  },
  rowHTML(L) {
    const d = L.d, po = L.poBy ? this.daysTo(L.poBy) : null, ok = L.checks.filter(c => c[1]).length;
    const img = d.thumb ? `<img src="${d.thumb}" alt="">` : flatSVG(d, 'front', { art: false });
    const poNote = L.poBy ? (po < 0 ? `${-po}d late` : `${po}d left`) : !L.launch ? 'no launch date' : !d.factory ? 'no factory' : !L.fac ? 'factory not in 06' : 'no bulk days';
    return `<button class="drop-row ${d.id === this.piece ? 'on' : ''}" data-piece="${d.id}">
      <span class="im">${img}</span>
      <span class="nm"><b>${esc(d.name)}</b><span>${esc(d.styleNo)} · ${esc(CATS[d.category].label)} · <i class="pill" data-s="${esc(d.status)}">${esc(d.status)}</i></span></span>
      <span class="n">${L.units.toLocaleString('en-US')}<small>${L.isW ? 'edition' : L.sizes.length ? (L.manual ? 'custom split' : 'size curve') : 'one size'}</small></span>
      <span class="n">${L.landed > 0 ? money(L.landed) : '<em>$ —</em>'} → ${L.retail > 0 ? money0(L.retail) : '<em>$ —</em>'}<small class="${L.margin != null && L.margin < .5 ? 'lo' : ''}" ${L.margin != null && L.margin < .5 ? 'title="Under a 2× markup"' : ''}>${L.margin != null ? pct(L.margin) + ' margin' : !(L.landed > 0) && !(L.retail > 0) ? 'no cost or price' : !(L.landed > 0) ? 'no cost yet' : 'no price yet'}</small></span>
      <span class="n">${L.buy > 0 ? money0(L.buy) : '—'}<small>${L.rev > 0 ? money0(L.rev) + ' sell-out' : '—'}</small></span>
      <span class="n po ${po === null ? '' : po < 0 ? 'late' : po <= 7 ? 'soon' : ''}">${L.poBy ? esc(this.fmtDate(L.poBy)) : '—'}<small>${poNote}</small></span>
      <span class="n" title="${esc(L.checks.filter(c => !c[1]).map(c => c[2]).join(' · ') || 'Ready for launch')}"><span class="ready">${L.checks.map(c => `<i class="${c[1] ? 'ok' : ''}"></i>`).join('')}</span><small>${ok}/${L.checks.length}</small></span>
      ${L.split ? `<span class="split">${L.sizes.map(s => `<i style="flex-grow:${L.split[s] || 0}"><b>${esc(s)}</b>${L.split[s]}</i>`).join('')}</span>` : L.isW ? `<span class="split ed"><i style="flex-grow:1"><b>Numbered</b>N° 001 – ${String(L.units).padStart(3, '0')}</i></span>` : ''}
    </button>`;
  },
  figHTML(L) { return `<span>Landed<b>${L.landed > 0 ? money(L.landed) : '—'}</b></span><span>Margin<b>${L.margin != null ? pct(L.margin) : '—'}</b></span><span>Buy<b>${L.buy > 0 ? money0(L.buy) : '—'}</b></span>`; },
  checksHTML(L) { return L.checks.map(([k, ok, why]) => `<div class="${ok ? 'ok' : ''}"><i></i>${esc(ok ? k : why)}</div>`).join(''); },
  leadHTML(L) { return L.fac ? `${esc(L.fac.name)}${L.lead ? ` · ${L.lead} bulk days + ${PO_BUFFER} for freight, QC and photos${L.poBy ? ` → PO by <b>${esc(this.fmtDate(L.poBy, true))}</b>` : ' · set a launch date'}` : ' · add its bulk days in 06 Suppliers'}` : L.d.factory ? `${esc(L.d.factory)} isn't in 06 Suppliers, so there's no lead time.` : 'No factory yet: set one on the tech pack to get a PO date.'; },
  renderRight() {
    const D = this.cur(), R = $('#dropRight'); if (!R) return;
    if (!D) { R.innerHTML = '<div class="sec"><h4><em>C</em>Drop</h4><p class="hint">Create a drop to set its launch date, add pieces and print the line sheet.</p></div>'; return; }
    const p = this.piece && D.pieces.find(x => x.id === this.piece), L = p && this.line(p, D);
    R.innerHTML = `<div class="sec"><h4><em>C</em>Drop<span class="r"><button class="btn sm danger" id="dropDel">Delete</button></span></h4>
        <div class="grid2"><div class="fld"><label>Name</label><input class="in" data-dp="name" value="${esc(D.name)}"></div><div class="fld"><label>Title</label><input class="in" data-dp="title" value="${esc(D.title || '')}" placeholder="e.g. Teranga"></div></div>
        <div class="grid2" style="margin-top:10px"><div class="fld"><label>Launch date</label><input class="in mono" type="date" data-dp="launch" value="${esc(D.launch || '')}"></div><div class="fld"><label>Time</label><input class="in mono" type="time" data-dp="time" value="${esc(D.time || '')}"></div></div>
        <div class="fld" style="margin-top:10px"><label>Status</label><select class="in" data-dp="status">${DROP_STATUS.map(s => `<option ${s === D.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="fld" style="margin-top:10px"><label>Story<b>line sheet cover</b></label><textarea class="in" data-dp="notes" rows="3" placeholder="One or two lines on the drop">${esc(D.notes || '')}</textarea></div>
        <p class="hint" style="margin-top:8px">Last edit ${D.updated ? ago(D.updated) : '—'}${D.by ? ' by ' + esc(D.by) : ''}.</p></div>
      ${L ? `<div class="sec"><h4><em>D</em>Piece<span class="r"><button class="btn sm" id="dpRemove">Remove</button></span></h4>
        <div class="dp-name"><b>${esc(L.d.name)}</b><span class="cap">${esc(L.d.styleNo)} · ${esc(CATS[L.d.category].label)}</span></div>
        <div class="grid2" style="margin-top:10px">${L.isW ? `<div class="fld"><label>Edition cap<b>units</b></label><input class="in mono" type="number" min="1" step="1" data-pc="edition" value="${L.units}"></div>`
          : `<div class="fld"><label>Units</label><input class="in mono" type="number" min="0" step="1" data-pc="units" value="${L.units}"></div>`}
          <div class="fld"><label>Retail<b>USD</b></label><input class="in mono" type="number" min="0" step="1" data-pc="msrp" value="${L.retail || ''}"></div></div>
        ${L.sizes.length ? `<label class="lbl" style="margin-top:12px">Size split<b id="dpMode">${L.manual ? 'custom' : 'from the curve'}</b></label>
          <div class="dp-sizes">${L.sizes.map(s => `<div class="fld"><label>${esc(s)}</label><input class="in mono" type="number" min="0" step="1" data-sz="${esc(s)}" value="${L.split[s]}"></div>`).join('')}</div>
          <button class="btn sm" id="dpCurve" style="margin-top:8px" ${L.manual ? '' : 'hidden'}>Reset to the curve</button>
          <p class="hint" style="margin-top:6px">Type a size to set your own split; the units follow. Changing units after that rescales your split.</p>` : ''}
        <div class="dp-fig">${this.figHTML(L)}</div>
        <p class="hint dp-lead" style="margin-top:10px">${this.leadHTML(L)}</p>
        <div class="dp-checks">${this.checksHTML(L)}</div>
        <div class="grid2" style="margin-top:12px"><button class="btn sm" data-dopen="techpack">Tech pack</button><button class="btn sm" data-dopen="studio">3D Studio</button></div></div>`
      : `<div class="sec"><h4><em>D</em>Piece</h4><p class="hint">${D.pieces.length ? 'Click a piece to set its units, size split and retail price.' : 'Add designs from the left.'}</p></div>`}
      <div class="sec"><h4><em>E</em>Output</h4><div class="grid2"><button class="btn sm" data-ls="0">Line sheet</button><button class="btn sm" data-ls="1">Internal sheet</button></div><button class="btn sm block" data-csv="1" style="margin-top:8px">PO quantities · CSV</button>
        <p class="hint" style="margin-top:8px">The line sheet shows each piece, its colourways, sizes, units and retail price. The internal sheet adds landed cost, margin, the buy, size splits, factories and PO dates. Both print to PDF.</p></div>`;
  },
  // refresh the piece panel in place, so the field being typed in keeps focus
  syncRight() {
    const D = this.cur(), R = $('#dropRight'), p = D && this.piece && D.pieces.find(x => x.id === this.piece), L = p && this.line(p, D); if (!L) return;
    const a = document.activeElement;
    $$('[data-sz]', R).forEach(i => { if (i !== a) i.value = L.split[i.dataset.sz]; });
    const u = $('[data-pc="units"]', R); if (u && u !== a) u.value = L.units;
    const f = $('.dp-fig', R); if (f) f.innerHTML = this.figHTML(L);
    const m = $('#dpMode', R); if (m) m.textContent = L.manual ? 'custom' : 'from the curve';
    const c = $('#dpCurve', R); if (c) c.hidden = !L.manual;
    const ld = $('.dp-lead', R); if (ld) ld.innerHTML = this.leadHTML(L);
    const ck = $('.dp-checks', R); if (ck) ck.innerHTML = this.checksHTML(L);
  },
  csv() {
    const D = this.cur(); if (!D) return; const Ls = this.lines(D); if (!Ls.length) { toast('Add pieces to the drop first'); return; }
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, rows = [['Drop', 'Launch', 'Style no', 'Name', 'Category', 'Colorways', 'Factory', 'Size', 'Qty', 'Landed $', 'Ext cost $', 'Retail $', 'PO by'].map(q).join(',')];
    Ls.forEach(L => {
      const base = [D.name, D.launch, L.d.styleNo, L.d.name, CATS[L.d.category].label, (L.d.colorways || []).map(c => c.name).filter(Boolean).join(' / '), L.d.factory || ''];
      (L.split ? Object.entries(L.split) : [[L.isW ? 'Edition' : 'One size', L.units]]).forEach(([s, n]) => rows.push([...base, s, n, L.landed ? L.landed.toFixed(2) : '', L.landed ? (n * L.landed).toFixed(2) : '', L.retail || '', L.poBy || ''].map(q).join(',')));
    });
    download(`${D.name.replace(/[^\w-]+/g, '-')}_po-quantities_${today()}.csv`, rows.join('\r\n'), 'text/csv');
  },
  // ---- line sheet: letter landscape, previewed on screen, printed with body.ls-print ----
  async preview(internal = false) {
    const D = this.cur(); if (!D) return; if (!this.lines(D).length) { toast('Add pieces to the drop first'); return; }
    const V = $('#lsView');
    V.innerHTML = `<div class="ls-bar"><b>${esc(D.name)}</b><span class="cap">Letter landscape</span><span class="sp"></span>
      <div class="seg" id="lsMode"><button data-m="0" class="${internal ? '' : 'on'}">Line sheet</button><button data-m="1" class="${internal ? 'on' : ''}">Internal</button></div>
      <button class="btn sm primary" id="lsPrint">Print / Save PDF</button><button class="btn sm" id="lsClose">Close</button></div><div class="ls-scroll"><p class="ls-wait cap">Preparing pages…</p></div>`;
    V.classList.add('on');
    $('#lsClose').onclick = () => this.closePreview();
    $('#lsPrint').onclick = () => this.print();
    $$('#lsMode button').forEach(b => b.onclick = () => this.preview(b.dataset.m === '1'));
    for (const L of this.lines(D)) await Cloud.ensureMedia(L.d).catch(() => { }); // pull tech pack renders this device hasn't seen
    if (!V.classList.contains('on')) return;
    $('.ls-scroll', V).innerHTML = this.sheet(D, this.lines(D), internal);
    Mark.paint(V);
  },
  closePreview() { const V = $('#lsView'); V.classList.remove('on'); V.innerHTML = ''; },
  async print() {
    await Promise.all($$('#lsView img').map(i => i.decode().catch(() => { })));
    document.body.classList.add('ls-print');
    const done = () => { document.body.classList.remove('ls-print'); removeEventListener('afterprint', done); };
    addEventListener('afterprint', done); window.print();
  },
  sheet(D, Ls, internal) {
    const T = this.totals(Ls), pages = []; for (let i = 0; i < Ls.length; i += 3) pages.push(Ls.slice(i, i + 3));
    const N = 1 + pages.length + (internal ? 1 : 0), stamp = this.fmtDate(localDay(), true), kind = internal ? 'Internal sheet' : 'Line sheet';
    const hd = n => `<div class="ls-hd"><div class="l"><div data-mark></div><b>${esc(D.name)}${D.title ? ' · ' + esc(D.title) : ''}</b></div><span>${kind} · Page ${n} / ${N}</span></div>`;
    const ft = `<div class="ls-ft"><span>Don't Postpone Passion</span><span>${internal ? 'Internal · not for distribution' : 'Prices in USD'}</span><span>${esc(stamp)}</span></div>`;
    const cover = `<div class="ls-page ls-cover"><div class="ls-tp"><div data-mark></div><span>${kind}<br>${esc(stamp)}</span></div>
      <div class="ls-mid"><span class="eb">${esc(D.name)}</span><h1>${esc(D.title || D.name)}</h1>${D.notes ? `<p class="ls-note">${esc(D.notes)}</p>` : ''}</div>
      <div class="ls-facts"><div><label>Launch</label><b>${D.launch ? esc(this.fmtDate(D.launch, true)) : 'TBC'}</b>${D.time ? `<span>${esc(D.time)}</span>` : ''}</div><div><label>Pieces</label><b>${String(Ls.length).padStart(2, '0')}</b></div><div><label>Units</label><b>${T.units.toLocaleString('en-US')}</b></div>
        ${internal ? `<div><label>The buy</label><b>${money0(T.buy)}</b></div><div><label>Sell-out</label><b>${money0(T.rev)}</b></div>` : ''}</div></div>`;
    const items = pages.map((P, i) => `<div class="ls-page">${hd(i + 2)}<div class="ls-grid">${P.map(L => this.itemHTML(L, internal)).join('')}</div>${ft}</div>`).join('');
    return cover + items + (internal ? `<div class="ls-page">${hd(N)}<div class="ls-sum">${this.summaryHTML(Ls, T)}</div>${ft}</div>` : '');
  },
  itemHTML(L, internal) {
    const d = L.d, img = d.renders?.front || d.thumb, cw = (d.colorways || []).filter(c => c.name || c.hex);
    const sizes = L.sizes.length ? `${L.sizes[0]} – ${L.sizes[L.sizes.length - 1]}` : L.isW ? `${watchSpec(d).dia} mm` : 'One size';
    return `<div class="ls-item"><div class="im ${img ? 'dark' : ''}">${img ? `<img src="${img}" alt="">` : flatSVG(d, 'front')}<span class="no">${esc(d.styleNo)}</span></div>
      <div class="r1"><h3>${esc(d.name)}</h3><span class="px">${L.retail > 0 ? money0(L.retail) : 'TBC'}</span></div>
      <p class="sp">${esc(this.specLine(d))}</p>${this.compLine(d) ? `<p class="cm">${esc(this.compLine(d))}</p>` : ''}
      ${cw.length ? `<div class="cw">${cw.map(c => `<span><i style="background:${esc(c.hex || '#cccccc')}"></i>${esc(c.name || String(c.hex).toUpperCase())}</span>`).join('')}</div>` : ''}
      <div class="kv"><label>${L.isW ? 'Case' : 'Sizes'}</label><span>${esc(sizes)}</span><label>${L.isW ? 'Edition' : 'Made'}</label><span>${L.isW ? `Numbered N° 001 – ${String(L.units).padStart(3, '0')}` : L.units.toLocaleString('en-US') + ' units'}</span></div>
      ${internal ? `<div class="int"><div class="g"><span>Landed<b>${L.landed > 0 ? money(L.landed) : '—'}</b></span><span>Margin<b>${L.margin != null ? pct(L.margin) : '—'}</b></span><span>Buy<b>${L.buy > 0 ? money0(L.buy) : '—'}</b></span></div>
        ${L.split ? `<p>${L.sizes.map(s => `${esc(s)} ${L.split[s]}`).join(' · ')}</p>` : ''}<p>${esc(d.factory || 'No factory')}${L.poBy ? ' · PO by ' + esc(this.fmtDate(L.poBy)) : ''} · ${esc(d.status)}</p></div>` : ''}
    </div>`;
  },
  summaryHTML(Ls, T) {
    const blockers = Ls.flatMap(L => L.checks.filter(c => !c[1]).map(c => `${L.d.styleNo} · ${c[2]}`));
    return `<div class="ls-kpi">${[['Pieces', String(Ls.length).padStart(2, '0')], ['Units', T.units.toLocaleString('en-US')], ['The buy', money0(T.buy)], ['Sell-out revenue', money0(T.rev)], ['Gross profit' + (T.missing && T.full ? ` · ${T.full} of ${T.n}` : ''), T.gp != null ? money0(T.gp) : '—'], ['Break-even' + (T.missing && T.full ? ` · ${T.full} of ${T.n}` : ''), T.be != null ? pct(T.be) + ' sold' : '—']].map(([l, v]) => `<div><label>${l}</label><b>${v}</b></div>`).join('')}</div>
      <h3>PO quantities <em>units by size · landed cost from each tech pack</em></h3>
      <table class="tp-tbl"><thead><tr><th>Style</th><th>Piece</th><th>Factory</th><th>Size split</th><th class="num">Units</th><th class="num">Landed</th><th class="num">Buy</th><th class="num">Retail</th><th class="num">Sell-out</th><th class="num">Margin</th><th>PO by</th></tr></thead>
      <tbody>${Ls.map(L => `<tr><td>${esc(L.d.styleNo)}</td><td>${esc(L.d.name)}</td><td>${esc(L.d.factory || '—')}</td><td class="mono">${L.split ? L.sizes.map(s => `${esc(s)} ${L.split[s]}`).join(' · ') : L.isW ? 'Numbered edition' : 'One size'}</td><td class="num">${L.units}</td><td class="num">${L.landed > 0 ? money(L.landed) : '—'}</td><td class="num">${L.buy > 0 ? money0(L.buy) : '—'}</td><td class="num">${L.retail > 0 ? money0(L.retail) : '—'}</td><td class="num">${L.rev > 0 ? money0(L.rev) : '—'}</td><td class="num">${L.margin != null ? pct(L.margin) : '—'}</td><td>${L.poBy ? esc(this.fmtDate(L.poBy)) : '—'}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">Drop total</td><td class="num">${T.units.toLocaleString('en-US')}</td><td></td><td class="num">${money0(T.buy)}</td><td></td><td class="num">${money0(T.rev)}</td><td class="num">${T.margin != null ? pct(T.margin) : '—'}</td><td></td></tr></tfoot></table>
      <h3>Before launch <em>${Ls.filter(L => L.ready).length} of ${Ls.length} pieces ready</em></h3>
      <div class="tp-desc">${blockers.length ? blockers.slice(0, 16).map(b => `<p>${esc(b)}</p>`).join('') + (blockers.length > 16 ? `<p>and ${blockers.length - 16} more</p>` : '') : '<p>Every piece is approved, costed, priced and rendered, has a factory, and has no open notes.</p>'}</div>
      <p class="ls-small">PO by = launch date minus the factory's bulk days minus ${PO_BUFFER} days for freight, QC and product photos. Break-even = the share of units that must sell at full retail to cover the buy.</p>`;
  },
};

window.DPP = { Studio, S, Models, Cloud, Notes, Places, Sup, Send, TechPack, Drops }; // console debug handle (internal tool)
(async function boot() {
  await Mark.init();
  const cfg = await Cloud.config();
  if (cfg) {
    try { await Cloud.load(cfg); } catch (e) { console.error('[cloud] SDK load failed', e); toast('Team cloud unreachable — running on this device only', true); }
  }
  if (Cloud.auth) await Cloud.signIn(); else await gate();
  await DB.open();
  S.designs = await DB.all('designs'); await Notes.load(); await Sup.load(); await Drops.load();
  wire(); Drops.init(); renderCtx(); Library.render();
  if (Cloud.on) Cloud.start();
  document.fonts.ready.then(() => { if (S.view === 'artwork') Art.render(); });
})();
