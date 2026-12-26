/* Filemat: every tool runs inside the visitor's browser. Files are never uploaded. */
(() => {
'use strict';

const MAX_SIDE = 12000, MAX_PIXELS = 40e6;
const BASE = document.currentScript.src.replace(/app\.js.*$/, '');
const EXT = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'};

class Oops extends Error {} // a message that is safe to show the visitor

const $ = (s, root = document) => root.querySelector(s);
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const size = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const stem = n => n.replace(/\.[^.]+$/, '') || 'file';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pause = () => new Promise(r => setTimeout(r, 30)); // lets the status text appear
const explain = e => e instanceof Oops ? e.message : (console.warn(e), 'Something went wrong with that file. Try a different one.');

/* Libraries are loaded only when a tool needs them. */
const loaded = {};
function need(name) {
  return loaded[name] || (loaded[name] = new Promise((ok, no) => {
    const s = el('script', {src: BASE + 'vendor/' + name + '.js'});
    s.onload = () => ok();
    s.onerror = () => { delete loaded[name]; s.remove(); no(new Oops('Part of this tool did not load. Check your connection and try again.')); };
    document.head.append(s);
  }));
}

/* ---------- saving files ---------- */
// Some hosts (such as a sandboxed preview) provide their own save function.
const host = window.claude && window.claude.use ? window.claude : null;
let saver = null, saverChecked = false;
if (host) host.use('downloads').then(d => { saver = d; saverChecked = true; }, () => { saverChecked = true; });
const SAVE_ERRORS = {
  declined: 'Download cancelled.',
  rate_limited: 'Wait a moment, then press Download again.',
  host_unavailable: 'This app cannot save files. Open this page in a web browser.',
  too_large: 'That file is too large to save here.'
};
function saveLink(blob, name, label, say, className = 'btn') {
  const a = el('a', {className, href: URL.createObjectURL(blob), download: name, textContent: label});
  a.addEventListener('click', e => {
    if (!host) return; // ordinary website: the browser saves the file itself
    e.preventDefault();
    if (!saverChecked) return say('Saving is still starting. Press Download again in a moment.', true);
    if (!saver) return say('This view cannot save files. Open the page in a web browser.', true);
    saver.save({filename: name, data: blob}).then(() => say('Saved ' + name + '.'),
      err => say(SAVE_ERRORS[err && err.code] || 'The download did not work. Try again.', true));
  });
  return a;
}
function free(node) {
  if (!node) return;
  node.querySelectorAll('a[href^="blob:"]').forEach(a => URL.revokeObjectURL(a.href));
  node.textContent = '';
}

/* ---------- shared page parts ---------- */
function makeUi(main) {
  const msg = $('#msg', main), results = $('#results', main), all = $('#all', main);
  let made = [];
  const say = (text, bad) => { if (msg) { msg.textContent = text; msg.classList.toggle('err', !!bad); } };
  const unique = name => { let n = name, i = 2; while (made.some(m => m.name === n)) n = name.replace(/(\.[^.]+)?$/, `-${i++}$1`); return n; };
  return {
    say,
    get count() { return made.length; },
    clear() { free(results); free(all); made = []; say(''); },
    add(blob, name, note) {
      name = unique(name);
      made.push({name, blob});
      const link = saveLink(blob, name, 'Download', say);
      link.setAttribute('aria-label', 'Download ' + name);
      const picture = blob.type.startsWith('image/')
        ? el('img', {src: link.href, alt: ''})
        : el('span', {className: 'badge', textContent: name.split('.').pop().toUpperCase()});
      results.append(el('li', {}, picture, el('div', {}, el('b', {textContent: name}), el('small', {textContent: note})), link));
    },
    async finish(message, bad) {
      if (made.length > 1 && all) {
        await need('fflate');
        const files = {};
        for (const m of made) files[m.name] = [new Uint8Array(await m.blob.arrayBuffer()), {level: 0}];
        const zip = new Blob([window.fflate.zipSync(files)], {type: 'application/zip'});
        all.append(saveLink(zip, 'filemat-files.zip', `Download all ${made.length} as ZIP`, say));
      }
      say(message, bad);
    }
  };
}

function wireDrop(input, drop, add) {
  input.onchange = () => { const files = [...input.files]; input.value = ''; if (files.length) add(files); };
  drop.ondragenter = drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = e => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('over'); };
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); const files = [...e.dataTransfer.files]; if (files.length) add(files); };
}

const KINDS = {
  image: {label: 'JPG, PNG, WebP, GIF, BMP or AVIF images', name: /\.(jpe?g|png|webp|gif|bmp|avif)$/i, type: /^image\/(jpeg|png|webp|gif|bmp|avif)$/},
  heic: {label: 'HEIC or HEIF photos', name: /\.(heic|heif)$/i, type: /^image\/hei[cf]/},
  pdf: {label: 'PDF files', name: /\.pdf$/i, type: /^application\/pdf$/}
};

/* The flow every file tool shares: choose files, set options, press the button. */
function fileTool(main, {kind, multiple, ordered, run, onChange}) {
  const ui = makeUi(main);
  const go = $('#go', main), list = $('#files', main);
  let files = [], busy = false, finished = false;
  go.disabled = true;

  function render() {
    list.textContent = '';
    list.hidden = !files.length;
    files.forEach((f, i) => {
      const li = el('li', {}, el('span', {textContent: f.name}), el('small', {textContent: size(f.size)}));
      const button = (text, label, off, act) => {
        const b = el('button', {type: 'button', className: 'alt', textContent: text, disabled: off});
        b.setAttribute('aria-label', label);
        b.onclick = () => { if (!busy) { act(); changed(); } };
        li.append(b);
      };
      if (ordered) {
        button('↑', `Move ${f.name} up`, i === 0, () => files.splice(i - 1, 0, ...files.splice(i, 1)));
        button('↓', `Move ${f.name} down`, i === files.length - 1, () => files.splice(i + 1, 0, ...files.splice(i, 1)));
      }
      button('Remove', `Remove ${f.name}`, false, () => files.splice(i, 1));
      list.append(li);
    });
  }
  function changed() {
    finished = false;
    ui.clear();
    render();
    go.disabled = !files.length;
    ui.say(files.length ? `${plural(files.length, 'file')} selected. Now press “${go.textContent}”.` : '');
    if (onChange) onChange(files, ui);
  }
  function add(incoming) {
    if (busy) return ui.say('Wait for the current job to finish.', true);
    const good = incoming.filter(f => KINDS[kind].type.test(f.type) || KINDS[kind].name.test(f.name));
    const skipped = incoming.length - good.length;
    if (good.length) {
      files = !multiple ? [good[0]] : (finished && !ordered ? [] : files).concat(good);
      changed();
    }
    if (skipped) ui.say(`${plural(skipped, 'file')} skipped. This tool takes ${KINDS[kind].label}.`, true);
  }
  wireDrop($('#file', main), $('#drop', main), add);
  go.onclick = async () => {
    if (busy || !files.length) return;
    busy = true;
    go.disabled = true;
    ui.clear();
    try { await run(files.slice(), ui); finished = true; }
    catch (e) { ui.say(explain(e), true); }
    finally { busy = false; go.disabled = !files.length; }
  };
  return ui;
}

// Runs one job per file. A failure on one file does not stop the others.
async function eachFile(files, ui, verb, work) {
  const problems = [];
  let done = 0;
  for (const [i, f] of files.entries()) {
    ui.say(`${verb} ${i + 1} of ${files.length}…`);
    await pause();
    try {
      const problem = await work(f);
      if (problem) problems.push(problem); else done++;
    } catch (e) {
      console.warn(e);
      problems.push(e instanceof Oops ? e.message : `${f.name} could not be processed.`);
    }
  }
  await ui.finish(problems.length ? problems.join(' ') : `Done. ${plural(done, 'file')} ready.`, problems.length > 0);
}

/* ---------- image helpers ---------- */
async function bitmap(file) {
  try { return await createImageBitmap(file); }
  catch { throw new Oops(`${file.name} could not be opened. It may be damaged or not an image.`); }
}
function canvasOf(w, h) {
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) throw new Oops('That size is too large for a browser. Choose a smaller one.');
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function draw(img, w, h, type) {
  const c = canvasOf(w, h), x = c.getContext('2d');
  if (type === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, w, h);
  return c;
}
const encode = (canvas, type, quality) => new Promise((ok, no) => canvas.toBlob(b => {
  if (!b) no(new Oops('The browser ran out of memory. Try a smaller file.'));
  else if (b.type !== type) no(new Oops(`This browser cannot save ${EXT[type].toUpperCase()}. Choose JPG instead.`));
  else ok(b);
}, type, quality));
// Best quality between `lowest` and 0.95 that fits under `limit` bytes, or null.
async function fit(canvas, type, limit, lowest) {
  let best = await encode(canvas, type, .95);
  if (best.size <= limit) return best;
  best = await encode(canvas, type, lowest);
  if (best.size > limit) return null;
  let low = lowest, high = .95;
  for (let i = 0; i < 6; i++) {
    const q = (low + high) / 2, b = await encode(canvas, type, q);
    if (b.size <= limit) { best = b; low = q; } else high = q;
  }
  return best;
}
// Lowers quality first, then dimensions, until the image fits.
async function squeeze(img, type, limit) {
  let s = Math.min(1, MAX_SIDE / Math.max(img.width, img.height), Math.sqrt(MAX_PIXELS / (img.width * img.height)));
  for (let n = 0; n < 16; n++) {
    const w = Math.max(1, Math.floor(img.width * s)), h = Math.max(1, Math.floor(img.height * s));
    const canvas = draw(img, w, h, type);
    const floor = await encode(canvas, type, .4);
    if (floor.size <= limit) return {blob: await fit(canvas, type, limit, .4), w, h};
    if (Math.min(w, h) <= 64) {
      const blob = await fit(canvas, type, limit, .05);
      return blob && {blob, w, h};
    }
    s *= Math.max(.4, Math.min(.9, Math.sqrt(limit / floor.size)));
  }
  return null;
}
function jpegOrientation(b) {
  let i = 2;
  while (i + 12 < b.length && b[i] === 0xFF) {
    const marker = b[i + 1], length = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xE1 && String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]) === 'Exif') {
      const t = i + 10, little = b[t] === 0x49;
      const u16 = o => little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1];
      const u32 = o => little ? (u16(o) + u16(o + 2) * 65536) : (u16(o) * 65536 + u16(o + 2));
      const ifd = t + u32(t + 4);
      for (let k = 0, n = u16(ifd); k < n && ifd + 2 + k * 12 + 10 <= b.length; k++) {
        const entry = ifd + 2 + k * 12;
        if (u16(entry) === 0x0112) return u16(entry + 8);
      }
      return 1;
    }
    if (marker === 0xDA) break;
    i += 2 + length;
  }
  return 1;
}

/* ---------- PDF helpers ---------- */
const pdfBlob = bytes => new Blob([bytes], {type: 'application/pdf'});
const savePdf = doc => doc.save({updateFieldAppearances: false});
async function openPdf(file) {
  await need('pdf-lib');
  try {
    const doc = await window.PDFLib.PDFDocument.load(await file.arrayBuffer(), {updateMetadata: false});
    if (!doc.getPageCount()) throw new Error('no pages');
    return doc;
  } catch (e) {
    if (/is encrypted/i.test(e.message)) throw new Oops(`${file.name} is protected by a password or an editing lock. Save an unprotected copy, then try again.`);
    throw new Oops(`${file.name} is damaged or is not a PDF.`);
  }
}
async function copyInto(target, source, indices) {
  (await target.copyPages(source, indices)).forEach(p => target.addPage(p));
}
function parsePages(text, count) {
  const pages = [];
  for (const part of text.split(',').map(s => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) throw new Oops(`“${part}” is not a page number. Write pages like 1-3, 5.`);
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < 1 || a > count || b > count) throw new Oops(`This PDF has ${plural(count, 'page')}, so “${part}” is outside it.`);
    for (let p = a; ; p += a <= b ? 1 : -1) { pages.push(p - 1); if (p === b) break; }
  }
  if (!pages.length) throw new Oops('Enter the pages you want, like 1-3, 5.');
  return pages;
}

// How many colour channels an image in a PDF has; 0 means leave it alone.
function channels(space) {
  const L = window.PDFLib, N = s => L.PDFName.of(s);
  if (space === N('DeviceRGB')) return 3;
  if (space === N('DeviceGray')) return 1;
  if (space instanceof L.PDFArray) {
    const family = space.lookup(0);
    if (family === N('CalRGB')) return 3;
    if (family === N('CalGray')) return 1;
    if (family === N('ICCBased')) {
      const count = space.lookup(1).dict.lookup(N('N'));
      return count ? count.asNumber() : 0;
    }
  }
  return 0;
}
// A JPEG inside a PDF ignores its camera rotation tag, so remove the tag before decoding.
function withoutExif(b) {
  let i = 2;
  const parts = [b.subarray(0, 2)];
  while (i + 4 < b.length && b[i] === 0xFF && b[i + 1] !== 0xDA) {
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (b[i + 1] !== 0xE1) parts.push(b.subarray(i, end));
    i = end;
  }
  parts.push(b.subarray(i));
  return new Blob(parts, {type: 'image/jpeg'});
}
// Re-saves one picture inside a PDF at a smaller size. Text and drawings are not touched.
async function shrinkImage(doc, ref, object, maxSide, quality) {
  const L = window.PDFLib, N = s => L.PDFName.of(s), dict = object.dict;
  if (dict.has(N('Mask')) || dict.has(N('ImageMask')) || dict.has(N('Decode'))) return;
  const softMask = dict.lookup(N('SMask'));
  if (softMask && softMask.dict.has(N('Matte'))) return;
  const colours = channels(dict.lookup(N('ColorSpace')));
  if (colours !== 1 && colours !== 3) return;
  let filter = dict.lookup(N('Filter'));
  if (filter instanceof L.PDFArray) filter = filter.size() === 1 ? filter.lookup(0) : null;
  const W = dict.lookup(N('Width')), H = dict.lookup(N('Height'));
  if (!W || !H) return;
  const w0 = W.asNumber(), h0 = H.asNumber();
  if (w0 * h0 > MAX_PIXELS) return;
  let img;
  if (filter === N('DCTDecode')) {
    img = await createImageBitmap(withoutExif(object.contents));
  } else if (filter === N('FlateDecode') && !dict.has(N('DecodeParms'))) {
    const bits = dict.lookup(N('BitsPerComponent'));
    if (!bits || bits.asNumber() !== 8) return;
    const raw = window.fflate.unzlibSync(object.contents);
    if (raw.length < w0 * h0 * colours) return;
    const rgba = new Uint8ClampedArray(w0 * h0 * 4);
    for (let p = 0; p < w0 * h0; p++) {
      for (let c = 0; c < 3; c++) rgba[p * 4 + c] = raw[p * colours + (colours === 3 ? c : 0)];
      rgba[p * 4 + 3] = 255;
    }
    img = await createImageBitmap(new ImageData(rgba, w0, h0));
  } else return;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const blob = await encode(draw(img, w, h, 'image/jpeg'), 'image/jpeg', quality);
  img.close();
  if (blob.size > object.contents.length * .9) return;
  const next = dict.clone(doc.context);
  next.set(N('Width'), L.PDFNumber.of(w));
  next.set(N('Height'), L.PDFNumber.of(h));
  next.set(N('ColorSpace'), N('DeviceRGB'));
  next.set(N('BitsPerComponent'), L.PDFNumber.of(8));
  next.set(N('Filter'), N('DCTDecode'));
  next.delete(N('DecodeParms'));
  doc.context.assign(ref, L.PDFRawStream.of(next, new Uint8Array(await blob.arrayBuffer())));
}

/* ---------- HEIC ---------- */
let heif = null;
async function decodeHeic(file) {
  await need('libheif');
  const unreadable = () => new Oops(`${file.name} could not be read as a HEIC photo.`);
  try { heif = heif || await window.libheif(); }
  catch (e) { console.warn(e); throw new Oops('This browser could not start the HEIC converter. Try Chrome, Edge, Firefox or Safari.'); }
  const images = new heif.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
  if (!images || !images.length) throw unreadable();
  const w = images[0].get_width(), h = images[0].get_height();
  const canvas = canvasOf(w, h), ctx = canvas.getContext('2d'), data = ctx.createImageData(w, h);
  await new Promise((ok, no) => images[0].display(data, out => out ? ok() : no(unreadable())));
  ctx.putImageData(data, 0, 0);
  images.forEach(i => i.free && i.free());
  return canvas;
}

/* ---------- tools ---------- */
const TOOLS = {};

TOOLS.home = main => {
  const find = $('#find', main), none = $('#none', main), popular = $('#popular', main);
  find.oninput = () => {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    main.querySelectorAll('.group .tile').forEach(tile => {
      const text = [tile.querySelector('b').textContent, tile.querySelector('.blurb').textContent, tile.dataset.words].join(' ').toLowerCase();
      tile.hidden = !words.every(w => text.includes(w));
      if (!tile.hidden) shown++;
    });
    main.querySelectorAll('.group').forEach(g => g.hidden = !g.querySelector('.tile:not([hidden])'));
    popular.hidden = words.length > 0;
    none.hidden = shown > 0;
  };
  find.onkeydown = e => { const first = $('.group .tile:not([hidden])', main); if (e.key === 'Enter' && first) first.click(); };
  // The Search button opens the only match, or else moves down to the matches.
  $('#findgo', main).onclick = () => {
    const found = main.querySelectorAll('.group .tile:not([hidden])');
    if (find.value.trim() && found.length === 1) return found[0].click();
    const target = found.length ? $('.group:not([hidden])', main) : none;
    target.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    if (!find.value.trim()) find.focus({preventScroll: true});
  };
};

TOOLS.compress = main => {
  main.querySelectorAll('[data-kb]').forEach(b => b.onclick = () => { $('#target', main).value = b.dataset.kb; });
  fileTool(main, {kind: 'image', multiple: true, async run(files, ui) {
    const limit = Math.round(Number($('#target', main).value) * 1024), type = $('#format', main).value;
    if (!(limit >= 5120)) throw new Oops('Enter a target of at least 5 KB.');
    await eachFile(files, ui, 'Compressing', async f => {
      const img = await bitmap(f);
      try {
        if (f.size <= limit && f.type === type) {
          ui.add(f, `${stem(f.name)}-compressed.${EXT[type]}`, `${size(f.size)}, already under your target, so it is unchanged`);
          return;
        }
        const out = await squeeze(img, type, limit);
        if (!out) return `${f.name} cannot get that small. Try a higher target.`;
        ui.add(out.blob, `${stem(f.name)}-compressed.${EXT[type]}`, `${size(f.size)} → ${size(out.blob.size)} · ${out.w} × ${out.h} px`
          + (out.blob.size > f.size ? ' · bigger only because the format changed' : ''));
      } finally { img.close(); }
    });
  }});
};

TOOLS.resize = main => {
  fileTool(main, {kind: 'image', multiple: true, async run(files, ui) {
    const rw = Math.round(Number($('#w', main).value)), rh = Math.round(Number($('#h', main).value));
    const lock = $('#lock', main).checked, choice = $('#format', main).value;
    if (!(rw > 0) && !(rh > 0)) throw new Oops('Enter a width or a height.');
    await eachFile(files, ui, 'Resizing', async f => {
      const img = await bitmap(f);
      try {
        let w = img.width, h = img.height;
        if (lock || !(rw > 0) || !(rh > 0)) {
          const r = Math.min(rw > 0 ? rw / w : Infinity, rh > 0 ? rh / h : Infinity);
          w = Math.max(1, Math.round(w * r));
          h = Math.max(1, Math.round(h * r));
        } else { w = rw; h = rh; }
        const type = choice !== 'same' ? choice : EXT[f.type] ? f.type : 'image/png';
        const blob = await encode(draw(img, w, h, type), type, .92);
        ui.add(blob, `${stem(f.name)}-${w}x${h}.${EXT[type]}`, `${img.width} × ${img.height} → ${w} × ${h} px · ${size(blob.size)}`);
      } finally { img.close(); }
    });
  }});
};

TOOLS.convert = main => {
  fileTool(main, {kind: 'image', multiple: true, async run(files, ui) {
    const type = $('#format', main).value;
    await eachFile(files, ui, 'Converting', async f => {
      const img = await bitmap(f);
      try {
        const blob = await encode(draw(img, img.width, img.height, type), type, .92);
        ui.add(blob, `${stem(f.name)}.${EXT[type]}`, `${size(f.size)} → ${size(blob.size)} · ${img.width} × ${img.height} px`);
      } finally { img.close(); }
    });
  }});
};

TOOLS.heic = main => {
  fileTool(main, {kind: 'heic', multiple: true, async run(files, ui) {
    const type = $('#format', main).value;
    await eachFile(files, ui, 'Converting', async f => {
      let canvas;
      try { // Safari can open HEIC by itself
        const img = await createImageBitmap(f);
        canvas = draw(img, img.width, img.height, type);
        img.close();
      } catch (e) {
        if (e instanceof Oops) throw e;
        canvas = await decodeHeic(f);
      }
      const blob = await encode(canvas, type, .92);
      ui.add(blob, `${stem(f.name)}.${EXT[type]}`, `${size(f.size)} → ${size(blob.size)} · ${canvas.width} × ${canvas.height} px`);
    });
  }});
};

/* JPEG helpers for exam and ID forms */
// Writes the print resolution into the JPEG header so forms and printers read the right size.
function withDpi(bytes, dpi) {
  if (bytes[2] === 0xFF && bytes[3] === 0xE0 && String.fromCharCode(...bytes.subarray(6, 10)) === 'JFIF') {
    bytes[13] = 1;
    bytes[14] = bytes[16] = dpi >> 8;
    bytes[15] = bytes[17] = dpi & 255;
  }
  return bytes;
}
// Some forms reject files that are too small. This adds comment bytes, which do not change the picture.
function padded(bytes, atLeast) {
  if (bytes.length >= atLeast) return bytes;
  const at = bytes[2] === 0xFF && bytes[3] === 0xE0 ? 4 + ((bytes[4] << 8) | bytes[5]) : 2;
  const blocks = [];
  for (let need = atLeast - bytes.length; need > 0; ) {
    const length = Math.min(65000, Math.max(1, need - 4));
    const block = new Uint8Array(length + 4).fill(32);
    block.set([0xFF, 0xFE, (length + 2) >> 8, (length + 2) & 255]);
    blocks.push(block);
    need -= block.length;
  }
  const parts = [bytes.subarray(0, at), ...blocks, bytes.subarray(at)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
// Turns photographed paper white, even when one side is in shadow. The paper brightness is
// measured square by square, so a dark corner is not mistaken for ink.
function whiten(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h), px = data.data;
  const lum = new Uint8Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = Math.round(.299 * px[i * 4] + .587 * px[i * 4 + 1] + .114 * px[i * 4 + 2]);
  const cell = Math.max(8, Math.round(Math.min(w, h) / 6)), cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  const paper = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const seen = [];
    for (let y = r * cell; y < Math.min(h, (r + 1) * cell); y++)
      for (let x = c * cell; x < Math.min(w, (c + 1) * cell); x++) seen.push(lum[y * w + x]);
    seen.sort((a, b) => a - b);
    paper[r * cols + c] = seen[Math.floor(seen.length * .85)];
  }
  // A square that is nearly all ink borrows the paper level of its neighbours.
  const around = paper.map((v, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    let top = v;
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
      for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) top = Math.max(top, paper[y * cols + x]);
    return v < top * .65 ? top : v;
  });
  const at = (c, r) => around[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (x + .5) / cell - .5, gy = (y + .5) / cell - .5, c = Math.floor(gx), r = Math.floor(gy), fx = gx - c, fy = gy - r;
    const level = (at(c, r) * (1 - fx) + at(c + 1, r) * fx) * (1 - fy) + (at(c, r + 1) * (1 - fx) + at(c + 1, r + 1) * fx) * fy;
    const gain = 255 / Math.max(60, level), i = (y * w + x) * 4;
    const ink = Math.min(1, Math.max(0, (.82 - lum[y * w + x] * gain / 255) / .16)); // 0 = paper, 1 = ink
    for (let k = 0; k < 3; k++) px[i + k] = 255 - ink * (255 - Math.min(255, px[i + k] * gain * .8));
  }
  ctx.putImageData(data, 0, 0);
}
// A 4 x 6 inch sheet at 300 DPI, filled with copies of the photo.
function printSheet(photo) {
  const fitting = (sw, sh, gap) => {
    const cols = Math.floor((sw + gap) / (photo.width + gap)), rows = Math.floor((sh + gap) / (photo.height + gap));
    return {sw, sh, gap, cols, rows, count: cols * rows};
  };
  const best = [fitting(1800, 1200, 24), fitting(1200, 1800, 24), fitting(1800, 1200, 0), fitting(1200, 1800, 0)]
    .reduce((a, b) => b.count > a.count ? b : a);
  if (!best.count) return null;
  const sheet = canvasOf(best.sw, best.sh), ctx = sheet.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, best.sw, best.sh);
  const left = (best.sw - best.cols * photo.width - (best.cols - 1) * best.gap) / 2;
  const top = (best.sh - best.rows * photo.height - (best.rows - 1) * best.gap) / 2;
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 2;
  for (let r = 0; r < best.rows; r++) {
    for (let c = 0; c < best.cols; c++) {
      const px = left + c * (photo.width + best.gap), py = top + r * (photo.height + best.gap);
      ctx.drawImage(photo, px, py);
      ctx.strokeRect(px, py, photo.width, photo.height);
    }
  }
  return {canvas: sheet, count: best.count};
}

TOOLS.crop = main => {
  const ui = makeUi(main);
  const cv = $('#crop', main), ctx = cv.getContext('2d'), zoom = $('#zoom', main), go = $('#go', main);
  const editor = $('#editor', main), preset = $('#preset', main), turnButton = $('#turn', main);
  const unit = $('#unit', main), minBox = $('#minkb', main), maxBox = $('#maxkb', main);
  const clean = $('#clean', main), sheetBox = $('#sheet', main);
  const PRESETS = {square: [600, 600, 240], passport: [413, 531, 500], signature: [300, 80, 60], instagram: [1080, 1080, 2048], youtube: [1280, 720, 2048],
    sig140: [140, 60, 20], sig300: [300, 80, 20], sig6x2: [472, 157, 20], canada: [591, 827, 800]};
  let W = 600, H = 600, limit = 240, least = 0, dpi = 0, view = 1, valid = true, img = null, name = '', scale = 1, x = 0, y = 0, loadId = 0, drag = null;
  const smallest = () => Math.max(W / img.width, H / img.height);

  function paint() {
    if (!img) return;
    const w = img.width * scale, h = img.height * scale;
    x = Math.min(0, Math.max(W - w, x));
    y = Math.min(0, Math.max(H - h, y));
    ctx.setTransform(view, 0, 0, view, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, w, h);
    if (clean && clean.checked) whiten(ctx, cv.width, cv.height);
    ui.clear();
  }
  // The final picture at the exact size. Large photos are scaled down in steps so thin lines survive.
  function output() {
    let m = 1;
    while (m < 8 && m * 2 * scale <= 1 && W * m * 2 * H * m * 2 <= MAX_PIXELS) m *= 2;
    let c = canvasOf(W * m, H * m), t = c.getContext('2d');
    t.fillStyle = '#fff';
    t.fillRect(0, 0, c.width, c.height);
    t.imageSmoothingQuality = 'high';
    t.drawImage(img, x * m, y * m, img.width * scale * m, img.height * scale * m);
    while (m > 1) {
      m /= 2;
      const half = canvasOf(W * m, H * m), h = half.getContext('2d');
      h.imageSmoothingQuality = 'high';
      h.drawImage(c, 0, 0, half.width, half.height);
      c = half;
    }
    if (clean && clean.checked) whiten(c.getContext('2d'), W, H);
    return c;
  }
  function reset() {
    zoom.value = 1;
    if (!img) return;
    scale = smallest();
    x = (W - img.width * scale) / 2;
    y = (H - img.height * scale) / 2;
    paint();
  }
  function choose() {
    let values = PRESETS[preset.value];
    $('#custom', main).hidden = !!values;
    ui.clear();
    const centimetres = !values && unit && unit.value === 'cm';
    dpi = centimetres ? Math.round(Number($('#dpi', main).value)) : Number(preset.dataset.dpi || 0);
    const bad = text => { valid = false; ui.say(text, true); };
    if (centimetres && !(dpi >= 50 && dpi <= 600)) return bad('Use a DPI from 50 to 600.');
    if (!values) {
      const factor = centimetres ? dpi / 2.54 : 1;
      const w = Math.round(Number($('#cw', main).value) * factor), h = Math.round(Number($('#ch', main).value) * factor);
      const kb = maxBox ? 20 : Number($('#ckb', main).value);
      if (!(w >= 20 && w <= 4000 && h >= 20 && h <= 4000 && kb >= 5)) return bad('Each side must be 20 to 4000 px and the limit at least 5 KB.');
      values = [w, h, kb];
    }
    [W, H, limit] = values;
    least = 0;
    if (maxBox) {
      limit = Number(maxBox.value);
      least = Number(minBox.value) || 0;
      if (!(limit >= 5 && least >= 0 && least < limit)) return bad('The smallest size must be lower than the largest, and the largest at least 5 KB.');
    }
    valid = true;
    view = Math.max(1, Math.min(6, 600 / W));
    cv.width = Math.round(W * view);
    cv.height = Math.round(H * view);
    cv.style.width = Math.max(60, Math.min(460, Math.round(420 * W / H))) + 'px';
    $('#spec', main).textContent = `${W} × ${H} px · ${least ? `${least} to ${limit} KB` : `up to ${limit} KB`} · JPG${dpi ? ` · ${dpi} DPI` : ''}`;
    reset();
  }
  function setZoom(z) {
    if (!img) return;
    z = Math.min(6, Math.max(1, z));
    zoom.value = z;
    const next = smallest() * z;
    x = W / 2 - (W / 2 - x) * next / scale;
    y = H / 2 - (H / 2 - y) * next / scale;
    scale = next;
    paint();
  }
  preset.onchange = choose;
  ['cw', 'ch', 'ckb', 'dpi', 'minkb', 'maxkb'].forEach(id => { const field = $('#' + id, main); if (field) field.onchange = choose; });
  if (unit) unit.onchange = () => {
    const cm = unit.value === 'cm';
    $('#cw', main).value = cm ? 6 : 140;
    $('#ch', main).value = cm ? 2 : 60;
    $('#dpibox', main).hidden = !cm;
    choose();
  };
  if (clean) clean.onchange = paint;
  wireDrop($('#file', main), $('#drop', main), async files => {
    const id = ++loadId;
    try {
      const next = await bitmap(files[0]);
      if (id !== loadId) return;
      img = next;
      name = stem(files[0].name);
      editor.hidden = false;
      turnButton.disabled = go.disabled = false;
      reset();
      ui.say('Drag the picture to place it, then press “Create file”.');
    } catch (e) { ui.say(explain(e), true); }
  });
  turnButton.onclick = async () => {
    if (!img) return;
    const c = canvasOf(img.height, img.width), t = c.getContext('2d');
    t.translate(c.width, 0);
    t.rotate(Math.PI / 2);
    t.drawImage(img, 0, 0);
    img = await createImageBitmap(c);
    reset();
  };
  zoom.oninput = () => setZoom(Number(zoom.value));
  cv.onpointerdown = e => { drag = {x: e.clientX, y: e.clientY}; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => {
    if (!drag || !img) return;
    const ratio = W / cv.clientWidth;
    x += (e.clientX - drag.x) * ratio;
    y += (e.clientY - drag.y) * ratio;
    drag = {x: e.clientX, y: e.clientY};
    paint();
  };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; };
  cv.onkeydown = e => {
    const step = Math.max(1, W / 100);
    const move = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[e.key];
    if (move) { e.preventDefault(); x += move[0]; y += move[1]; paint(); }
    if (e.key === '+' || e.key === '=') setZoom(Number(zoom.value) + .1);
    if (e.key === '-') setZoom(Number(zoom.value) - .1);
  };
  const jpegBytes = async blob => new Uint8Array(await blob.arrayBuffer());
  go.onclick = async () => {
    if (!img || !valid) return ui.say(img ? 'Fix the size settings first.' : 'Choose an image first.', true);
    ui.clear();
    try {
      const picture = output();
      const blob = await fit(picture, 'image/jpeg', limit * 1024, .05);
      if (!blob) throw new Oops(`This picture cannot get under ${limit} KB at ${W} × ${H} px. Raise the limit.`);
      let bytes = await jpegBytes(blob);
      if (dpi) bytes = withDpi(bytes, dpi);
      if (least) bytes = padded(bytes, Math.min(limit * 1024, Math.round(least * 1024 * 1.03)));
      const made = new Blob([bytes], {type: 'image/jpeg'});
      ui.add(made, `${name}-${W}x${H}.jpg`, `${W} × ${H} px · ${size(made.size)}`);
      let note = 'Your file is ready.';
      if (sheetBox && sheetBox.checked) {
        const sheet = printSheet(picture);
        if (sheet) {
          const page = new Blob([withDpi(await jpegBytes(await encode(sheet.canvas, 'image/jpeg', .92)), 300)], {type: 'image/jpeg'});
          ui.add(page, `${name}-print-4x6in.jpg`, `${sheet.count} ${sheet.count === 1 ? 'copy' : 'copies'} on 4 × 6 in paper · ${size(page.size)}`);
          note = 'Your files are ready. Print the sheet at actual size (100%).';
        } else note = 'This photo size is too large for a 4 × 6 in sheet, so only the photo was made.';
      }
      ui.say(note);
    } catch (e) { ui.say(explain(e), true); }
  };
  turnButton.disabled = go.disabled = true;
  choose();
};

TOOLS['pdf-compress'] = main => {
  const LEVELS = {small: [1100, .5], balanced: [1700, .68], high: [2600, .82]};
  // Tried in order, from gentle to strong, until the file is under the chosen size.
  const LADDER = [[2600, .82], [1700, .68], [1100, .5], [850, .4], [650, .32]];
  const level = $('#level', main), box = $('#kbbox', main);
  const show = () => { if (box) box.hidden = level.value !== 'target'; }; // only the size page has the box
  level.onchange = show;
  show();
  main.querySelectorAll('[data-kb]').forEach(b => b.onclick = () => { $('#target', main).value = b.dataset.kb; });
  async function shrink(f, maxSide, quality) {
    const doc = await openPdf(f);
    const L = window.PDFLib, N = s => L.PDFName.of(s);
    const streams = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFRawStream && o.dict.lookup(N('Subtype')) === N('Image'));
    // Transparency masks must stay greyscale, so never re-save them.
    const masks = new Set(streams.map(([, o]) => String(o.dict.get(N('SMask')))));
    for (const [ref, object] of streams) {
      if (masks.has(String(ref))) continue;
      try { await shrinkImage(doc, ref, object, maxSide, quality); }
      catch (e) { console.warn('One picture was left as it was', e); }
    }
    return savePdf(doc);
  }
  fileTool(main, {kind: 'pdf', multiple: true, async run(files, ui) {
    const target = level.value === 'target' ? Math.round(Number($('#target', main).value) * 1024) : 0;
    if (level.value === 'target' && !(target >= 20480)) throw new Oops('Enter a target of at least 20 KB.');
    await need('fflate');
    await eachFile(files, ui, 'Compressing', async f => {
      const name = `${stem(f.name)}-compressed.pdf`;
      const note = bytes => `${size(f.size)} → ${size(bytes.length)} · ${Math.round(100 - bytes.length / f.size * 100)}% smaller`;
      if (!target) {
        const bytes = await shrink(f, ...LEVELS[level.value]);
        if (bytes.length >= f.size * .97) return `${f.name} is already compact, so it could not be made smaller.`;
        ui.add(pdfBlob(bytes), name, note(bytes));
        return;
      }
      if (f.size <= target) {
        await openPdf(f);
        ui.add(f, name, `${size(f.size)}, already under your target, so it is unchanged`);
        return;
      }
      let best;
      for (const step of LADDER) {
        const bytes = await shrink(f, ...step);
        if (!best || bytes.length < best.length) best = bytes;
        if (best.length <= target) break;
      }
      const reached = best.length <= target;
      if (reached || best.length < f.size * .97) ui.add(pdfBlob(best), name, note(best));
      if (!reached) return `${f.name} could not get under ${size(target)}. The smallest it can be here is ${size(Math.min(best.length, f.size))}.`;
    });
  }});
};

TOOLS['jpg-pdf'] = main => {
  const PAPER = {a4: [595.28, 841.89], letter: [612, 792]};
  async function place(doc, file) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    try {
      if (head[0] === 0x89 && head[1] === 0x50) return await doc.embedPng(await file.arrayBuffer());
      if (head[0] === 0xFF && head[1] === 0xD8) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (jpegOrientation(bytes) === 1) return await doc.embedJpg(bytes);
      }
    } catch (e) { console.warn('Re-saving the image before adding it', e); }
    // Rotated phone photos and other formats are redrawn first.
    const img = await bitmap(file);
    const jpg = await encode(draw(img, img.width, img.height, 'image/jpeg'), 'image/jpeg', .92);
    img.close();
    return doc.embedJpg(await jpg.arrayBuffer());
  }
  fileTool(main, {kind: 'image', multiple: true, ordered: true, async run(files, ui) {
    await need('pdf-lib');
    const paper = $('#page', main).value, margin = Number($('#margin', main).value);
    const doc = await window.PDFLib.PDFDocument.create();
    for (const [i, f] of files.entries()) {
      ui.say(`Adding ${i + 1} of ${files.length}…`);
      await pause();
      const image = await place(doc, f);
      let pw, ph, w, h;
      if (paper === 'fit') {
        const s = Math.min(.75, 14000 / Math.max(image.width, image.height));
        w = image.width * s;
        h = image.height * s;
        pw = w + margin * 2;
        ph = h + margin * 2;
      } else {
        [pw, ph] = PAPER[paper];
        if (image.width > image.height) [pw, ph] = [ph, pw];
        const s = Math.min((pw - margin * 2) / image.width, (ph - margin * 2) / image.height);
        w = image.width * s;
        h = image.height * s;
      }
      doc.addPage([pw, ph]).drawImage(image, {x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h});
    }
    const bytes = await doc.save();
    ui.add(pdfBlob(bytes), files.length === 1 ? `${stem(files[0].name)}.pdf` : 'images.pdf', `${plural(files.length, 'page')} · ${size(bytes.length)}`);
    ui.say('Your PDF is ready.');
  }});
};

TOOLS.merge = main => {
  fileTool(main, {kind: 'pdf', multiple: true, ordered: true, async run(files, ui) {
    if (files.length < 2) throw new Oops('Add at least two PDF files.');
    await need('pdf-lib');
    const doc = await window.PDFLib.PDFDocument.create();
    for (const [i, f] of files.entries()) {
      ui.say(`Adding ${i + 1} of ${files.length}…`);
      await pause();
      const source = await openPdf(f);
      await copyInto(doc, source, source.getPageIndices());
    }
    const bytes = await savePdf(doc);
    ui.add(pdfBlob(bytes), 'merged.pdf', `${plural(doc.getPageCount(), 'page')} · ${size(bytes.length)}`);
    ui.say('Your merged PDF is ready.');
  }});
};

TOOLS.split = main => {
  const mode = $('#mode', main), count = $('#count', main);
  let probe = 0;
  mode.onchange = () => { $('#rangebox', main).hidden = mode.value !== 'extract'; };
  fileTool(main, {kind: 'pdf', multiple: false, async onChange(files, ui) {
    const id = ++probe;
    count.textContent = '';
    if (!files.length) return;
    try {
      const doc = await openPdf(files[0]);
      if (id === probe) count.textContent = `This PDF has ${plural(doc.getPageCount(), 'page')}.`;
    } catch (e) { if (id === probe) ui.say(explain(e), true); }
  }, async run(files, ui) {
    const f = files[0], source = await openPdf(f), total = source.getPageCount();
    const make = async (indices, name) => {
      const doc = await window.PDFLib.PDFDocument.create();
      await copyInto(doc, source, indices);
      const bytes = await savePdf(doc);
      ui.add(pdfBlob(bytes), name, `${plural(indices.length, 'page')} · ${size(bytes.length)}`);
    };
    if (mode.value === 'extract') {
      await make(parsePages($('#range', main).value, total), `${stem(f.name)}-pages.pdf`);
      ui.say('Your new PDF is ready.');
      return;
    }
    if (total > 300) throw new Oops('Saving every page works for up to 300 pages. Extract a range instead.');
    for (let i = 0; i < total; i++) {
      ui.say(`Saving page ${i + 1} of ${total}…`);
      if (i % 5 === 0) await pause();
      await make([i], `${stem(f.name)}-page-${i + 1}.pdf`);
    }
    await ui.finish(`Done. ${plural(total, 'file')} ready.`);
  }});
};

TOOLS.rotate = main => {
  fileTool(main, {kind: 'pdf', multiple: false, async run(files, ui) {
    const f = files[0], doc = await openPdf(f), pages = doc.getPages();
    const text = $('#range', main).value.trim(), angle = Number($('#angle', main).value);
    const chosen = new Set(text ? parsePages(text, pages.length) : pages.map((p, i) => i));
    chosen.forEach(i => pages[i].setRotation(window.PDFLib.degrees((pages[i].getRotation().angle + angle) % 360)));
    const bytes = await savePdf(doc);
    ui.add(pdfBlob(bytes), `${stem(f.name)}-rotated.pdf`, `${plural(chosen.size, 'page')} rotated · ${size(bytes.length)}`);
    ui.say('Your rotated PDF is ready.');
  }});
};

TOOLS['pdf-jpg'] = main => {
  fileTool(main, {kind: 'pdf', multiple: false, async run(files, ui) {
    const f = files[0];
    ui.say('Opening the PDF…');
    await need('pdfjs');
    const task = window.pdfjsLib.getDocument({data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false,
      // Character maps and base fonts, needed for some Chinese, Japanese and Korean files.
      cMapUrl: BASE + 'vendor/cmaps/', cMapPacked: true, standardFontDataUrl: BASE + 'vendor/standard_fonts/'});
    try {
      let pdf;
      try { pdf = await task.promise; }
      catch (e) {
        if (e.name === 'PasswordException') throw new Oops(`${f.name} is password protected. Remove the password, then try again.`);
        throw new Oops(`${f.name} is damaged or is not a PDF.`);
      }
      if (pdf.numPages > 150) throw new Oops('This tool converts up to 150 pages at a time. Split the PDF first.');
      const wanted = Number($('#quality', main).value);
      for (let n = 1; n <= pdf.numPages; n++) {
        ui.say(`Converting page ${n} of ${pdf.numPages}…`);
        await pause();
        const page = await pdf.getPage(n), natural = page.getViewport({scale: 1});
        const scale = Math.min(wanted, 6000 / Math.max(natural.width, natural.height));
        const viewport = page.getViewport({scale});
        const canvas = canvasOf(Math.floor(viewport.width), Math.floor(viewport.height));
        await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
        const blob = await encode(canvas, 'image/jpeg', .92);
        ui.add(blob, `${stem(f.name)}-page-${n}.jpg`, `${canvas.width} × ${canvas.height} px · ${size(blob.size)}`);
        page.cleanup();
      }
      await ui.finish(`Done. ${plural(pdf.numPages, 'image')} ready.`);
    } finally { task.destroy(); }
  }});
};

TOOLS.qr = main => {
  const kind = $('#kind', main), canvas = $('#qr', main), links = $('#qrlinks', main), msg = makeUi(main);
  let timer = 0, version = 0;
  const escapeWifi = s => s.replace(/([\\;,:"])/g, '\\$1');
  function content() {
    if (kind.value !== 'wifi') return $('#text', main).value.trim();
    const name = $('#ssid', main).value, security = $('#security', main).value;
    if (!name) return '';
    const password = security === 'nopass' ? '' : `P:${escapeWifi($('#password', main).value)};`;
    return `WIFI:T:${security};S:${escapeWifi(name)};${password};`;
  }
  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
  }
  async function render() {
    const id = ++version;
    $('#textfields', main).hidden = kind.value === 'wifi';
    $('#wififields', main).hidden = kind.value !== 'wifi';
    try { await need('qrcode'); } catch (e) { return msg.say(explain(e), true); }
    if (id !== version) return;
    const data = content();
    free(links);
    canvas.hidden = !data;
    if (!data) return msg.say(kind.value === 'wifi' ? 'Enter the network name.' : 'Type a link or some text.');
    const make = window.qrcode;
    make.stringToBytes = make.stringToBytesFuncs['UTF-8'];
    let code;
    try { code = make(0, 'M'); code.addData(data, 'Byte'); code.make(); }
    catch { canvas.hidden = true; return msg.say('That is too much text for one QR code. Shorten it.', true); }
    const color = $('#color', main).value, count = code.getModuleCount(), total = count + 8;
    const cell = Math.max(1, Math.floor(Number($('#px', main).value) / total)), side = cell * total;
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, side, side);
    ctx.fillStyle = color;
    let path = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (!code.isDark(r, c)) continue;
        ctx.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
        path += `M${c + 4} ${r + 4}h1v1h-1z`;
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path fill="${color}" d="${path}"/></svg>`;
    let png;
    try { png = await encode(canvas, 'image/png'); } catch (e) { return msg.say(explain(e), true); }
    if (id !== version) return;
    free(links);
    links.append(
      saveLink(png, 'qr-code.png', 'Download PNG', msg.say),
      saveLink(new Blob([svg], {type: 'image/svg+xml'}), 'qr-code.svg', 'Download SVG', msg.say, 'btn alt'));
    const pale = 1.05 / (luminance(color) + .05) < 4;
    msg.say(pale ? 'This color is pale. Pick a darker one so phone cameras can read the code.' : `Ready. The PNG is ${side} × ${side} px.`, pale);
  }
  main.querySelectorAll('#qrform input, #qrform select').forEach(field => {
    field.oninput = () => { clearTimeout(timer); timer = setTimeout(render, 150); };
  });
  render();
};

/* ---------- start ---------- */
['dragover', 'drop'].forEach(t => window.addEventListener(t, e => e.preventDefault())); // a missed drop must not leave the page
function init(main, tool) { if (TOOLS[tool]) TOOLS[tool](main); }
window.Filemat = {init};
if (document.body.dataset.tool) init($('main'), document.body.dataset.tool);
})();

// Moves to the page content without changing the address, so it also works in the one-page preview.
document.addEventListener('click', e => {
  if (!e.target.closest('.skip')) return;
  e.preventDefault();
  const main = document.querySelector('main');
  main.focus();
  main.scrollIntoView();
});
