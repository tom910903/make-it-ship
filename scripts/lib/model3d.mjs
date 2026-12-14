// G3 (run 20261130-1619-aa53): the structural check behind mis 3d inspect for GLB and glTF files, and their statistics, written here: it
// checks the GLB header and chunks, buffer, bufferView and accessor ranges and primitive accessor indices, never what the data means. Reads
// files only. G39 (run 20261207-1645-6974): mis 3d inspect also runs the vendored Khronos glTF-Validator in a child process
// (gltf-validate.mjs), which reads a .gltf's external files by uriFile below, the rule this check reads them by; mis 3d ar runs this check only.
// arEntries (G4) is the AR entry-point parser behind mis 3d ar; checkAssets (at the end) is the design/assets.md record check behind mis 3d assets.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';

const GLB_MAGIC = 0x46546c67, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942; // "glTF", "JSON", "BIN\0" read little-endian
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), KTX2_ID = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
/** list[i] for a valid index from the file's JSON, else undefined (a string such as "constructor" is not an index). */
const at = (list, i) => (Number.isInteger(i) && i >= 0 && i < list.length ? list[i] : undefined);
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
/** The bytes a percent-encoded uri stands for: each %XX one byte (RFC 3986; in a data: URI RFC 2397, so %80 stays 0x80), the rest as
 *  UTF-8; null when a % is not followed by two hex digits. Never throws, unlike decodeURIComponent. */
const percentBytes = (s) => (/%(?![0-9a-f]{2})/i.test(s) ? null
  : Buffer.concat(s.split(/((?:%[0-9a-f]{2})+)/i).map((p, i) => (i % 2 ? Buffer.from(p.replaceAll('%', ''), 'hex') : Buffer.from(p)))));

/** Bytes of one element, or null for an unknown kind. glTF 2.0 3.6.2.4: each matrix column starts on a 4-byte boundary. */
function elementSize(componentType, type) {
  if (!Object.hasOwn(COMPONENT_BYTES, componentType) || !Object.hasOwn(COMPONENTS, type)) return null;
  const c = COMPONENT_BYTES[componentType], cols = { MAT2: 2, MAT3: 3, MAT4: 4 }[type];
  return cols ? cols * Math.ceil((cols * c) / 4) * 4 : COMPONENTS[type] * c;
}

function parseJson(text, errors) {
  try {
    const j = JSON.parse(text);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j;
    errors.push('the glTF JSON is not an object');
  } catch (e) { errors.push(`the glTF JSON does not parse: ${e.message}`); }
}

/** { json, bin } of a GLB. Chunk 0 must be JSON and chunk 1 may be BIN; later chunks (extensions may add some) are only range-checked. */
function readGlb(buf, errors) {
  if (buf.length < 12) return errors.push(`truncated: ${buf.length} bytes, shorter than the 12-byte GLB header`), {};
  if (buf.readUInt32LE(0) !== GLB_MAGIC) return errors.push('bad magic: not a GLB file (it must start with "glTF")'), {};
  const version = buf.readUInt32LE(4), length = buf.readUInt32LE(8), end = Math.min(length, buf.length);
  if (version !== 2) errors.push(`GLB version ${version}; only version 2 is glTF 2.0`);
  if (length !== buf.length) errors.push(`length mismatch: the header says ${length} bytes, the file has ${buf.length}`);
  let json, bin;
  for (let p = 12, i = 0; p < end; p += 8 + buf.readUInt32LE(p), i++) {
    if (p + 8 > end) { errors.push(`chunk ${i}: its 8-byte header at byte ${p} runs past the end of the GLB (${end} bytes)`); break; }
    const len = buf.readUInt32LE(p), type = buf.readUInt32LE(p + 4);
    if (len % 4) errors.push(`chunk ${i}: length ${len} is not a multiple of 4 (chunks are 4-byte aligned)`);
    if (p + 8 + len > end) { errors.push(`chunk ${i}: ${len} bytes from byte ${p + 8} run past the end of the GLB (${end} bytes)`); break; }
    const data = buf.subarray(p + 8, p + 8 + len);
    if (i === 0 && type !== JSON_CHUNK) { errors.push('the first chunk is not JSON'); break; }
    if (i === 0) json = parseJson(data.toString('utf8'), errors);
    else if (i === 1 && type === BIN_CHUNK) bin = data;
  }
  if (end <= 12) errors.push('no JSON chunk');
  return { json, bin };
}

/** { mimeType, width, height } read from a PNG, KTX2 or JPEG header (the bytes decide, not the declared type); null for anything else. */
function imageSize(b) {
  if (b.length >= 24 && b.subarray(0, 8).equals(PNG_SIG)) return { mimeType: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 28 && b.subarray(0, 12).equals(KTX2_ID)) return { mimeType: 'image/ktx2', width: b.readUInt32LE(20), height: b.readUInt32LE(24) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // JPEG: walk the segments to the frame header, SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC); it comes before the scan (DA)
  for (let p = 2; p + 9 <= b.length && b[p] === 0xff && b[p + 1] !== 0xda; p += 2 + b.readUInt16BE(p + 2)) {
    const m = b[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mimeType: 'image/jpeg', width: b.readUInt16BE(p + 7), height: b.readUInt16BE(p + 5) };
  }
  return { mimeType: 'image/jpeg', width: null, height: null };
}

/**
 * The structural check and statistics of a .glb or .gltf file (the extension decides, in any case). A data: URI or a path relative to
 * the file (percent-decoded) is read; any other uri (another scheme, an absolute path) is listed in notRead and never fetched or opened.
 * A buffer without data to compare (not read, or no uri outside a GLB's buffer 0, e.g. an EXT_meshopt_compression fallback) skips the
 * data-length check, and an accessor without a bufferView (zeros, sparse or an extension fill it) the range check.
 * G3 (run 20261130-1619-aa53, review F3): before, a JSON that parses but has another shape threw (buffers: {}, a null accessor, a bare %
 * in a uri) and a missing byteLength or count passed every range check as NaN; now checkGltf reports each, and an exception it still
 * throws is one error with a result as short as for a JSON that does not parse.
 * G4 (run 20261202-1705-e7f4): with a root (mis 3d ar gives the repository's), a relative uri whose native real path lies outside it
 * is listed in notRead and never read; without one (mis 3d inspect) every relative uri is read as before.
 * X4 (run 20261207-1645-6974): Before, every exception was reported under the expected-shape prefix, a buffer file that cannot be read
 * too; now only a TypeError (what an unexpected shape trips) gets it, and any other error is reported as itself.
 */
export function inspectGltf(file, root) {
  const buf = readFileSync(file), errors = [], glb = /\.glb$/i.test(file);
  const { json, bin } = glb ? readGlb(buf, errors) : { json: parseJson(buf.toString('utf8'), errors) };
  if (!json) return { ok: false, errors, bytes: buf.length };
  const inside = root && realpathSync.native(root) + sep; // native: the on-disk spelling on both sides, as macOS volumes ignore case
  try {
    const stats = checkGltf(file, json, bin, glb, errors, inside);
    return { ok: !errors.length, errors, bytes: buf.length, ...stats };
  } catch (e) {
    errors.push(e instanceof TypeError ? `the glTF JSON does not have the expected shape: ${e.message}` : e.message);
    return { ok: false, errors, bytes: buf.length };
  }
}

/** G39 (run 20261207-1645-6974): what a glTF uri that is no data: URI names, by the one rule load() below and the glTF-Validator's child
 *  (gltf-validate.mjs) read external files by: { abs, file } for a relative path, percent-decoded and resolved from file's folder (../
 *  included; file: a regular file is there), { notRead: true } for another scheme (tested before any decoding) or an absolute path,
 *  which are never opened, and { bad: true } for a % not followed by two hex digits. */
export function uriFile(file, uri) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri)) return { notRead: true };
  const bytes = percentBytes(String(uri));
  if (!bytes) return { bad: true };
  const path = bytes.toString('utf8');
  if (isAbsolute(path)) return { notRead: true };
  const abs = resolve(dirname(file), path);
  return { abs, file: existsSync(abs) && statSync(abs).isFile() };
}

/** inspectGltf's checks of the parsed json (bin: a GLB's BIN chunk) into errors; returns the statistics. inside: the real root + sep, or falsy. */
function checkGltf(file, json, bin, glb, errors, inside) {
  const notRead = [], bad = new Set(); // items with a number that is not whole: no range check uses them
  const list = (owner, key, name = key) => (owner[key] === undefined ? [] : Array.isArray(owner[key]) ? owner[key] : (errors.push(`${name} is not an array`), []));
  // an entry that is not an object becomes undefined, keeping the indices: the checks and statistics skip it and a reference to it finds nothing
  const objects = (owner, key, name = key) => list(owner, key, name).map((x, i) => (isObject(x) ? x : (errors.push(`${name}[${i}] is not an object`), undefined)));
  /** Reports each field of item that is not a whole number of at least its minimum (an optional one may be missing); false if one is not. */
  const whole = (item, what, required, optional = {}) => {
    for (const [field, min] of [...Object.entries(required), ...Object.entries(optional)]) {
      const n = item[field];
      if ((n === undefined && Object.hasOwn(optional, field)) || (Number.isInteger(n) && n >= min)) continue;
      errors.push(`${what}: ${field} must be a whole number of at least ${min} (it is ${n === undefined ? 'missing' : JSON.stringify(n)})`);
      bad.add(item);
    }
    return !bad.has(item);
  };
  const load = (uri, what) => {
    const m = /^data:([^,]*),(.*)$/is.exec(uri), pct = `${what}: a % in its uri is not followed by two hex digits`;
    if (m) return /;base64$/i.test(m[1]) ? Buffer.from(m[2], 'base64') : percentBytes(m[2]) ?? (errors.push(pct), null);
    const at = uriFile(file, uri);
    if (at.notRead) return notRead.push(uri), null;
    if (at.bad) return errors.push(pct), null;
    if (!at.file) return errors.push(`${what}: ${uri} not found (${at.abs})`), null;
    return inside && !realpathSync.native(at.abs).startsWith(inside) ? (notRead.push(uri), null) : readFileSync(at.abs);
  };
  const [bufs, views, accessors, meshes, materials, images, animations] = ['buffers', 'bufferViews', 'accessors', 'meshes', 'materials', 'images', 'animations'].map((k) => objects(json, k));
  const [extensionsUsed, extensionsRequired] = ['extensionsUsed', 'extensionsRequired'].map((k) => list(json, k));
  const data = bufs.map((b, i) => {
    if (!b) return null;
    const d = b.uri !== undefined ? load(b.uri, `buffer ${i}`) : glb && i === 0 ? bin ?? Buffer.alloc(0) : null;
    if (whole(b, `buffer ${i}`, { byteLength: 1 }) && d && b.byteLength > d.length) errors.push(`buffer ${i}: byteLength ${b.byteLength} is longer than its data (${d.length} bytes)`);
    return d;
  });
  views.forEach((v, i) => {
    if (!v) return;
    const fine = whole(v, `bufferView ${i}`, { byteLength: 1 }, { byteOffset: 0, byteStride: 0 }), b = at(bufs, v.buffer), off = v.byteOffset ?? 0;
    if (!b) errors.push(`bufferView ${i}: buffer ${v.buffer} does not exist`);
    else if (fine && !bad.has(b) && off + v.byteLength > b.byteLength) errors.push(`bufferView ${i}: bytes ${off}-${off + v.byteLength} are outside buffer ${v.buffer} (${b.byteLength} bytes)`);
  });
  accessors.forEach((a, i) => {
    if (!a) return;
    const fine = whole(a, `accessor ${i}`, { count: 1 }, { byteOffset: 0 });
    if (a.bufferView === undefined) return;
    const v = at(views, a.bufferView), size = elementSize(a.componentType, a.type);
    if (!v) return errors.push(`accessor ${i}: bufferView ${a.bufferView} does not exist`);
    if (size === null) return errors.push(`accessor ${i}: unknown componentType ${a.componentType} or type ${a.type}`);
    if (!fine || bad.has(v)) return;
    const off = a.byteOffset ?? 0, stride = v.byteStride ?? size, need = off + (a.count - 1) * stride + size;
    if (need > v.byteLength) errors.push(`accessor ${i}: ${a.count} elements from byte ${off} with stride ${stride} need ${need} bytes; bufferView ${a.bufferView} has ${v.byteLength}`);
  });
  let primitives = 0, triangles = 0;
  const otherModes = new Set();
  meshes.forEach((m, mi) => m && objects(m, 'primitives', `meshes[${mi}].primitives`).forEach((p, pi) => {
    if (!p) return;
    primitives++;
    if (p.attributes !== undefined && !isObject(p.attributes)) errors.push(`meshes[${mi}].primitives[${pi}].attributes is not an object`);
    const attributes = isObject(p.attributes) ? p.attributes : {}, counted = at(accessors, p.indices ?? attributes.POSITION);
    for (const [name, a] of [...Object.entries(attributes), ...(p.indices === undefined ? [] : [['indices', p.indices]])]) {
      if (!at(accessors, a)) errors.push(`mesh ${mi} primitive ${pi}: ${name} accessor ${a} does not exist`);
    }
    if ((p.mode ?? 4) !== 4) otherModes.add(p.mode);
    else if (counted && !bad.has(counted)) triangles += Math.floor(counted.count / 3);
  }));
  const imageStats = images.map((img, i) => {
    if (!img) return null;
    const v = at(views, img.bufferView);
    let bytes = null, d = null;
    if (img.uri !== undefined) bytes = (d = load(img.uri, `image ${i}`))?.length ?? null;
    else if (v && !bad.has(v)) {
      const off = v.byteOffset ?? 0;
      bytes = v.byteLength;
      d = at(data, v.buffer)?.subarray(off, off + v.byteLength) ?? null;
    }
    const s = d && imageSize(d);
    return { mimeType: img.mimeType ?? s?.mimeType ?? null, bytes, width: s?.width ?? null, height: s?.height ?? null };
  }).filter(Boolean);
  const count = (l) => l.filter(Boolean).length;
  return { meshes: count(meshes), primitives, triangles, otherModes: [...otherModes].sort((a, b) => a - b), materials: count(materials), images: imageStats,
    animations: count(animations), extensionsUsed, extensionsRequired, notRead };
}

// G4 (run 20261202-1705-e7f4), mis 3d ar: the AR entry points a file's text declares and the rules that text alone decides; nothing is
// read here (commands-3d.mjs resolves and checks the links). The formats follow the official docs as checked on 2026-12-02:
// modelviewer.dev 4.4.0 and the google/model-viewer source, WebKit's post 'Viewing Augmented Reality Assets in Safari for iOS', Apple's
// 'Previewing a Model with AR Quick Look' and Google's Scene Viewer page (developers.google.com/ar/develop/scene-viewer, 2024-10-31).
const RUN_TIME = (what) => `not a literal (${what}): known only at run time`;
const FETCH = 'a URL: never fetched', BUILT = 'built at run time', NO_HTTPS = 'not an absolute https URL';
const BOUND = /^(?:[:.?[]|[vx]-bind\b|bind:)/i; // Vue and Alpine :x, v-bind:x, x-bind:x (bare v-bind too), Angular [x], Svelte bind:x, Lit .x and ?x
// Any path version or none: the page documents 1.0 and 1.1 (intent:// links) and shows the bare path scene-viewer?file=… with no version;
// model-viewer 3.5 and later write 1.2.
const SCENE_VIEWER = /\b(?:intent|https):\/\/arvr\.google\.com\/scene-viewer(?![\w-])/gi;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
export const extOf = (p) => /\.([^./]*)$/.exec(p)?.[1].toLowerCase() ?? ''; // the extension of the last path segment
/** [s percent-decoded, null], or [null, why it cannot be]: a bad % or a NUL byte (percentBytes never throws). */
const decode = (s) => { const b = percentBytes(s); return !b ? [null, 'a % in it is not followed by two hex digits'] : b.includes(0) ? [null, 'it holds a NUL byte'] : [b.toString('utf8'), null]; };
/** Why a value is known only at run time, or null for a literal. kt: a Kotlin file, where "$name" is a string template. */
const why = (v, kt) => (/\{|<%|<\?/.test(v) ? RUN_TIME('a template') : /['"`]\s*\+|\+\s*['"`]|\\['"]/.test(v) ? RUN_TIME('string concatenation')
  : /%(?:\d+\$)?s/.test(v) ? RUN_TIME('a format placeholder') : kt && /\$[\w{]/.test(v) ? RUN_TIME('a Kotlin string template') : null);
/** Why an attribute from readTag is known only at run time, or null for a literal (a bare attribute too). */
const dynamic = (a) => (a.expr ? RUN_TIME('an expression') : BOUND.test(a.name) ? RUN_TIME('a bound attribute') : a.value === null ? null : why(a.value));
/** An attribute's name in lower case without its binding syntax: :src, v-bind:src, x-bind:src, bind:src, [src] and [attr.src] are src. */
const norm = (n) => n.toLowerCase().replace(/^(?:[vx]-bind:|bind:|[:.?])/, '').replace(/^\[(?:attr\.)?(.*)\]$/, '$1');

// The text with its comments blanked to spaces, newlines kept so offsets and lines stay: <!-- … --> (to the end when unclosed, as HTML
// reads it), a closed /* … */ (JSX {/* … */} too) whose /* follows no word character, . or * (a glob such as models/*.glb opens none)
// and, with code (a file other than .html and .htm), a // line comment whose // follows no colon, quote, backtick, backslash, = or word
// character (so https://, "//cdn…", src=//host and a regex literal's \// stay), unless inside a '…', "…" or `…` string, which a quote
// after a backslash does not open. One pass: a /* after the last */ cannot close, so it is passed over without a search (each one
// searching to the end of the text was quadratic, as was each escaped quote read on as a string).
// shortcut: a pattern, not a lexer: an apostrophe in markup text pairs with a later one on its line (and a regex literal holding a
// quote acts as a string), hiding a comment opened between them; a tokenizer per language would not.
const COMMENTS = /(?<!\\)"(?:\\.|[^"\\\n])*"|(?<!\\)'(?:\\.|[^'\\\n])*'|(?<!\\)`(?:\\[\s\S]|[^`\\])*`|<!--[\s\S]*?(?:-->|$)|(?<![\w.*])\/\*/.source, LINE = /(?<![:\w"'`=\\])\/\/[^\n]*/.source;
function blank(text, code) {
  const re = new RegExp(code ? `${COMMENTS}|${LINE}` : COMMENTS, 'g'), last = text.lastIndexOf('*/');
  let out = '', from = 0;
  for (let m; (m = re.exec(text));) {
    if (m[0][0] !== '<' && m[0][0] !== '/') continue; // a string stays
    let end = re.lastIndex;
    if (m[0] === '/*') { if (m.index + 2 > last) continue; end = re.lastIndex = text.indexOf('*/', end) + 2; }
    out += text.slice(from, m.index) + text.slice(m.index, end).replace(/[^\n]/g, ' ');
    from = end;
  }
  return out + text.slice(from);
}

/** The index after the } that closes the { at i (strings inside skipped), or -1 when none does before limitAt(i): the first start of a
 *  tag of the caller's kind after this brace, as its pattern finds it (one inside a string in these braces too), or the end of the text.
 *  Each search stops there, so the parse stays linear, and a quote or brace that pairs with nothing (a regex literal such as /'/g, an
 *  apostrophe in JSX text) costs only its own tag. Round 3 (spec N8, quality O1): the first start after the brace, not after the tag's
 *  own start, so one in an earlier quoted attribute of the same tag (title="the <a> tag") no longer hides the tag. */
function braces(t, i, limitAt) {
  for (let depth = 0, q = '', k = i, limit = limitAt(i); k < limit; k++) {
    const c = t[k];
    if (q) { if (c === '\\') k++; else if (c === q) q = ''; }
    else if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '{') depth++;
    else if (c === '}' && !--depth) return k + 1;
  }
  return -1;
}

/** The tag whose name ends at i: { attrs: [{ name, value, at, expr }], end, closed }, value null when bare, at the value's index, expr
 *  for a {…} value and for a nameless {…} (a spread, {{ … }}, {% … %}) or quoted piece of a JS concatenation ('<x ' + a + '>'); end
 *  is after the >, which ends the tag only outside quotes and braces (=> in a JSX attribute does not); closed for />. null if none,
 *  also when another tag starts first (the tag is not closed before the next one). limitAt: where braces() stops. */
function readTag(t, i, limitAt) {
  const attrs = [], eat = (re) => { re.lastIndex = i; const m = re.exec(t); if (m) i = re.lastIndex; return m; };
  for (;;) {
    eat(/[\s/]*/y);
    if (i >= t.length) return null;
    if (t[i] === '>') return { attrs, end: i + 1, closed: t[i - 1] === '/' };
    if ('{"\''.includes(t[i])) {
      const end = t[i] === '{' ? braces(t, i, limitAt) : t.indexOf(t[i], i + 1) + 1;
      if (end <= 0) return null;
      attrs.push({ name: '', value: t.slice(i, end), at: i, expr: true });
      i = end;
      continue;
    }
    const name = eat(/[^\s"'=<>/{}]+/y)?.[0];
    // another tag starts (a < before a letter or /) before this one closes (reading each to the end of the text was quadratic); any
    // other <, as in a template's <%= … %>, is read on below as before
    if (!name && t[i] === '<' && /[a-z/]/i.test(t[i + 1] ?? '')) return null;
    if (!name) { i++; continue; } // a stray = or }
    let value = null, pos = i, expr = false;
    if (eat(/\s*=\s*/y)) {
      pos = i;
      if (t[i] === '"' || t[i] === "'") {
        const end = t.indexOf(t[i], i + 1);
        if (end < 0) return null;
        [value, pos, i] = [t.slice(i + 1, end), i + 1, end + 1];
      } else if (t[i] === '{' || t.startsWith('${', i)) {
        const end = braces(t, t[i] === '$' ? i + 1 : i, limitAt);
        if (end < 0) return null;
        [value, expr, i] = [t.slice(i, end), t[i] === '{', end];
      } else value = eat(/(?:[^\s<>]|<(?![a-z/]))*/iy)[0]; // quality review r3 O2: it ends where another tag starts, as a name does
    }
    attrs.push({ name, value, at: pos, expr });
  }
}

/** The names of the direct child elements of markup content, or null when it holds a component or an expression, either of which can
 *  render other elements. Names ignore case in an .html file; elsewhere a capital marks a component (<Image>), as a hyphen, a dot, a
 *  colon, template and slot do everywhere. Text, whitespace and comments are no element; an element's own children are not direct.
 *  M1 (run 20261207-1645-6974): Before, a PHP piece between the children (<?php if … ?>, <?= $thumb ?>) was text; now <? is a template, as <% is. */
function children(c, html) {
  const names = [], tags = /<(\/?)([A-Za-z][\w:.-]*)/g;
  for (let depth = 0, i = 0; ;) {
    tags.lastIndex = i;
    const m = tags.exec(c);
    if (/\{|<%|<\?|['"`]\s*\+|\+\s*['"`]/.test(c.slice(i, m ? m.index : c.length))) return null;
    if (!m) return names;
    const name = html ? m[2].toLowerCase() : m[2];
    if (!/^[a-z][a-z0-9]*$/.test(name) || name === 'template' || name === 'slot') return null;
    // a void element has no content, so its stray closing tag (</source>, </img>) closes nothing
    if (m[1]) { if (!VOID.has(name)) depth = Math.max(0, depth - 1); i = c.indexOf('>', tags.lastIndex) + 1 || c.length; continue; }
    const tag = readTag(c, tags.lastIndex, () => c.length); // null ends the call, so each call has one failing search at most
    // review F2: Vue's v-if, v-else-if, v-else and v-for and Angular's *ng… directives choose or repeat the element: an expression
    if (!tag || tag.attrs.some((x) => /^(?:v-(?:if|else-if|else|for)(?![\w-])|\*ng)/i.test(x.name))) return null;
    if (!depth) names.push(name);
    if (!tag.closed && !VOID.has(name)) depth++;
    i = tag.end;
  }
}

/** The file kinds (extensions) each AR link attribute may name, by the attribute's name in lower case: model-viewer's src and ios-src, a
 *  Quick Look link's href and a Scene Viewer file=. M7 (run 20261211-1105-e734): Before, commands-3d.mjs repeated them in a table of its
 *  own; now arEntries and mis 3d ar both read this one. */
export const LINK_KINDS = { src: ['glb', 'gltf'], 'ios-src': ['usdz'], href: ['usdz', 'reality'], file: ['glb', 'gltf'] };

/**
 * { entries: [{ line, kind, links }], errors: [{ line, message }], warnings: [{ line, message }] } of the text of file (its name picks
 * the rules: .html/.htm, .kt, .java, else web code), each in line order (1-based, where the tag or URL starts). kind: model-viewer (with
 * ar), quick-look (an <a> whose rel holds ar) or scene-viewer (an intent:// or https:// arvr.google.com/scene-viewer URL). A link is
 * { attr, value, path } for a literal, attr as written and path the value without ?query and #fragment, percent-decoded (a Scene Viewer
 * file: the decoded pathname of its https URL), or { attr, value?, notRead: reason }: known only at run time, a URL (never fetched),
 * undecodable (also an error) or missing. Tags in markup and block comments are skipped, and in code (not .html or .htm) // comments.
 */
export function arEntries(text, file) {
  const html = /\.html?$/i.test(file), kt = /\.kt$/i.test(file), native = /\.(kt|java)$/i.test(file);
  const t = blank(text, !html), entries = [], errors = [], warnings = [], starts = [0];
  for (const m of t.matchAll(/\n/g)) starts.push(m.index + 1);
  /** How many of the ascending numbers in list are at most x (a binary search): lineOf(i) is the 1-based line of index i. */
  const upTo = (list, x) => { let lo = 0, hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] <= x) lo = mid + 1; else hi = mid; } return lo; };
  const lineOf = (i) => upTo(starts, i);
  const err = (line, message) => errors.push({ line, message }), warn = (line, message) => warnings.push({ line, message });
  const get = (tag, n) => tag.attrs.find((a) => norm(a.name) === n), bound = (tag) => tag.attrs.some(dynamic);
  let scripted, closes; // whether a script in the file sets src, and where each </a> starts: each looked for once per file, if needed

  /** The link of attribute a of a who (model-viewer, Quick Look) whose path must end in one of exts (said as kinds). A URL (a scheme or
   *  //) is not read, and only an http(s) or // one whose path has an extension gets the extension rule. */
  const link = (line, who, a, exts, kinds) => {
    const attr = a.name, value = a.value ?? '', d = dynamic(a);
    if (d) return { attr, value, notRead: d };
    const v = value.replaceAll('&amp;', '&').trim(), web = /^(?:https?:)?\/\/[^/?#]*/i.exec(v), url = !!web || /^[a-z][a-z0-9+.-]*:/i.test(v);
    const [path, bad] = url ? [web ? v.slice(web[0].length).split(/[?#]/)[0] : '', null] : decode(v.split(/[?#]/)[0]);
    if (bad) return err(line, `${who} ${attr} "${value}": ${bad}`), { attr, value, notRead: bad };
    const x = extOf(path);
    if ((!url || x) && !exts.includes(x)) err(line, `${who} ${attr} "${value}" is not ${kinds}`);
    if (x === 'reality' && exts.includes(x)) warn(line, `${who} ${attr} "${value}" is a .reality file: usdchecker cannot read it, so it is not checked`);
    return url ? { attr, value, notRead: FETCH } : { attr, value, path };
  };

  // model-viewer 4.4.0: src is "The URL to the 3D model. Only glTF/GLB models are supported.", ios-src "The url to a USDZ model" for AR
  // Quick Look; ar-modes "Allowed values are "webxr", … "scene-viewer", … "quick-look"" (other tokens are dropped silently), and
  // "Including quick-look here without an ios-src (our default) will generate a USDZ on the fly". Release 0.10.0: "The `ar` attribute is
  // now required to activate all AR integrations, including iOS Quick Look".
  // each loop lists its tag starts first: a brace search stops at the first one after its brace (spec review F3, round 3 N8)
  const after = (list) => (i) => list[upTo(list, i)] ?? t.length, viewers = [...t.matchAll(/<model-viewer(?=[\s/>])/gi)];
  const viewerAfter = after(viewers.map((x) => x.index));
  for (const m of viewers) {
    const tag = readTag(t, m.index + m[0].length, viewerAfter), line = lineOf(m.index);
    if (!tag) continue;
    const [on, src, ios, modes] = ['ar', 'src', 'ios-src', 'ar-modes'].map((n) => get(tag, n)), off = [ios && 'ios-src', modes && 'ar-modes'].filter(Boolean);
    if (!on) { if (off.length) warn(line, `model-viewer has ${off.join(' and ')} but no ar attribute: AR is off (model-viewer 0.10.0 and later need ar)`); continue; }
    const links = [];
    if (src) links.push(link(line, 'model-viewer', src, LINK_KINDS.src, 'a .glb or .gltf file'));
    else if (bound(tag)) links.push({ attr: 'src', notRead: 'no literal src: the tag has a binding or spread' });
    else if (scripted ??= /\.src\s*=(?!=)|setAttribute\(\s*['"`]src['"`]/.test(t)) {
      warn(line, 'model-viewer has ar but no src; a script in this file sets src, so it is not checked');
      links.push({ attr: 'src', notRead: 'no src attribute: a script sets it' });
    } else err(line, 'model-viewer has ar but no src');
    if (ios) links.push(link(line, 'model-viewer', ios, LINK_KINDS['ios-src'], 'a .usdz file'));
    if (modes && !dynamic(modes)) {
      const tokens = (modes.value ?? '').split(/\s+/).filter(Boolean);
      for (const x of tokens.filter((y) => !['webxr', 'scene-viewer', 'quick-look'].includes(y))) warn(line, `model-viewer ar-modes token "${x}" is not webxr, scene-viewer or quick-look, the values modelviewer.dev documents`);
      if (!tokens.includes('quick-look') && !ios) warn(line, `model-viewer ar-modes "${modes.value ?? ''}" has no quick-look and there is no ios-src: iOS gets no Quick Look`);
    }
    entries.push({ line, kind: 'model-viewer', links });
  }

  /** Scene Viewer's file=: "This should be URL-escaped", so a value from the URL is percent-decoded once (an appendQueryParameter value is
   *  as written: Uri escapes it). It must be an absolute https URL ("File loading | HTTPS"; an intent has no base URL to resolve against)
   *  whose path is .gltf or .glb ("glTF 2.0/glb"); that path, decoded, is what commands-3d.mjs looks up in the repository. */
  const fileLink = (line, value, escaped) => {
    const fail = (reason) => (err(line, `Scene Viewer file= "${value}": ${reason}`), { attr: 'file', value, notRead: reason });
    const [url, bad] = escaped ? decode(value) : [value, null], web = url && /^https:\/\/[^/?#]*/i.exec(url);
    if (bad) return fail(bad);
    if (!web) return err(line, `Scene Viewer file= "${value}" is not an absolute https URL (Scene Viewer loads files over HTTPS, and an intent has no base URL)`), { attr: 'file', value, notRead: NO_HTTPS };
    const [path, bad2] = decode(url.slice(web[0].length).split(/[?#]/)[0]);
    if (bad2) return fail(bad2);
    if (!LINK_KINDS.file.includes(extOf(path))) err(line, `Scene Viewer file= "${value}" is not a .gltf or .glb file`);
    return { attr: 'file', value, path };
  };
  /** The Scene Viewer entry of url (&amp; decoded first) at line. code: a string in code, where a URL without file= or with an empty one
   *  that is no complete intent (…;end;) goes on at run time; after: the index after that string, where Kotlin and Java may add a
   *  literal file with appendQueryParameter("file", "…") before .build() or the statement's end (Google's own Java example), which then counts. */
  const sceneViewer = (url, line, code, after) => {
    const links = [], u = url.replaceAll('&amp;', '&'), hash = u.indexOf('#'), base = hash < 0 ? u : u.slice(0, hash), params = new Map();
    entries.push({ line, kind: 'scene-viewer', links });
    for (const p of base.includes('?') ? base.slice(base.indexOf('?') + 1).split('&') : []) {
      const eq = p.indexOf('=');
      if (eq > 0 && !params.has(p.slice(0, eq))) params.set(p.slice(0, eq), p.slice(eq + 1));
    }
    const extras = hash < 0 ? [] : u.slice(hash + 1).split(';'), extra = (k) => extras.find((x) => x.startsWith(`${k}=`))?.slice(k.length + 1);
    let file = params.get('file'), escaped = true, d = file === undefined ? null : why(file, kt);
    if (file === undefined && code && native) {
      // split's limit: the statement only, not the rest of the file split at each ; (quadratic over many URLs)
      const call = /appendQueryParameter\(\s*"file"\s*,\s*(?:"((?:\\.|[^"\\])*)"|([^)]*))\)/.exec(t.slice(after).split(/\.build\(\)|;|\n(?!\s*\.)/, 1)[0]);
      if (call) [file, escaped, d] = call[1] === undefined ? [call[2].trim(), false, RUN_TIME('an expression')] : [call[1], false, why(call[1], kt)];
    }
    // review F1: an empty file= in code is a prefix code completes (SCENE_VIEWER + encodeURIComponent(src)), as is no file= at all
    if (code && !file && !/;end;?$/.test(u)) return links.push({ attr: 'file', notRead: BUILT });
    if (file === undefined) err(line, 'Scene Viewer URL has no file=');
    else links.push(d ? { attr: 'file', value: file, notRead: d } : fileLink(line, file, escaped));
    // "Do not use ar_only mode when launching via explicit Android intent to Google app."
    if (params.get('mode') === 'ar_only' && extra('package') === 'com.google.android.googlequicksearchbox') err(line, 'Scene Viewer mode=ar_only with package=com.google.android.googlequicksearchbox: the Scene Viewer page says not to use ar_only through the Google app');
    // S.browser_fallback_url "(required for HTML-based intents)"; a Kotlin or Java app starts its intent itself
    if (/^intent:/i.test(u) && !native && extra('S.browser_fallback_url') === undefined) err(line, 'Scene Viewer intent:// link has no S.browser_fallback_url (required for HTML-based intents)');
  };

  // WebKit, 'Viewing Augmented Reality Assets in Safari for iOS': "By adding rel="ar" to your a (link/anchor) element" … "The link must
  // also contain a single child that is either an img or picture element." Apple: "You provide content for your AR experience in .usdz
  // or .reality format". The literal href of an <a> or an <area> holding a Scene Viewer URL is read here too, as markup (spec review F2).
  const marked = new Set(), anchors = [...t.matchAll(/<a(rea)?(?=[\s/>])/gi)], opens = anchors.filter((x) => !x[1]).map((x) => x.index);
  const anchorAfter = after(anchors.map((x) => x.index));
  for (const m of anchors) {
    const tag = readTag(t, m.index + m[0].length, anchorAfter), line = lineOf(m.index);
    if (!tag) continue;
    const href = get(tag, 'href'), rel = get(tag, 'rel'), v = href && !href.expr && !BOUND.test(href.name) ? href.value ?? '' : '';
    if (v.trim().search(SCENE_VIEWER) === 0) {
      const start = href.at + v.length - v.trimStart().length;
      marked.add(start);
      sceneViewer(v.trim(), lineOf(start), false);
    }
    if (m[1] || !rel || dynamic(rel) || !(rel.value ?? '').toLowerCase().split(/\s+/).includes('ar')) continue; // an <area> is no Quick Look link
    const links = [href ? link(line, 'Quick Look', href, LINK_KINDS.href, 'a .usdz or .reality file')
      : { attr: 'href', notRead: bound(tag) ? 'no literal href: the tag has a binding or spread' : 'the link has no href' }];
    // the content ends at the first </a> or <a at or after the tag's end, as an HTML parser closes an open <a> where another <a> (not an
    // <area>) starts (each link reading on to the end of the file was quadratic); JSX and Vue nest that <a>, so there it is a child
    closes ??= [...t.matchAll(/<\/a\s*>/gi)].map((x) => x.index);
    const close = tag.closed ? tag.end : closes[upTo(closes, tag.end - 1)], next = opens[upTo(opens, tag.end - 1)] ?? Infinity;
    const kids = close === undefined ? [] : children(t.slice(tag.end, Math.min(close, next)), html);
    if (kids && next < close && !html) kids.push('a');
    if (!kids) warn(line, 'Quick Look link content has a component or an expression; it must render a single img or picture child element (WebKit)');
    else if (close !== undefined && (kids.length !== 1 || !['img', 'picture'].includes(kids[0]))) err(line, `Quick Look link needs a single img or picture child element (WebKit); it has ${kids.join(', ') || 'none'}`);
    entries.push({ line, kind: 'quick-look', links });
  }

  // Every other Scene Viewer URL is a string in code (JS, TS, Kotlin, Java, a bound attribute). One cut by ${ or by its closing quote
  // followed by + or .concat( is built at run time and not read; model-viewer builds its own intent this way.
  for (const m of t.matchAll(SCENE_VIEWER)) {
    if (marked.has(m.index)) continue;
    const q = t[m.index - 1], line = lineOf(m.index);
    let end = m.index;
    if (q === '"' || q === "'" || q === '`') {
      for (; end < t.length && t[end] !== q && !(q === '`' ? t.startsWith('${', end) : t[end] === '\n'); end++) if (t[end] === '\\') end++;
      if (t.startsWith('${', end) || (t[end] === q && /^\s*(?:\+|\.concat\()/.test(t.slice(end + 1, end + 64)))) {
        entries.push({ line, kind: 'scene-viewer', links: [{ attr: 'file', notRead: BUILT }] });
        continue;
      }
    } else end += /^[^\s"'`<>]*/.exec(t.slice(m.index))[0].length;
    sceneViewer(t.slice(m.index, end), line, true, end + 1);
  }
  const order = (a, b) => a.line - b.line;
  return { entries: entries.sort(order), errors: errors.sort(order), warnings: warnings.sort(order) };
}

// G3 (run 20261130-1619-aa53), mis 3d assets: before, nothing asked where a 3D or sound file came from; now each one (3d.md:148-150)
// needs a | path | source | license | author | date | row in design/assets.md with a CC0, user-provided or generated license.
export const ASSET_KINDS = /\.(glb|gltf|usdz|usd|usda|usdc|fbx|obj|hdr|exr|ktx2|wav|mp3|ogg|oga|flac|m4a|aac|opus|weba)$/i;
const LICENSES = new Set(['cc0', 'cc0-1.0', 'cc0 1.0', 'user-provided', '사용자 제공', 'generated', '생성']); // lower case: SPDX ids match in any case

/**
 * { ok, unrecorded, badLicense, badRows } of files (repository-relative asset paths) against table, the text of design/assets.md or
 * null. A row is a line starting with |, split at the pipes not escaped as \|, and it is the record of the file its first cell names
 * exactly, both in NFC (a cell in one pair of backticks unwrapped), so the header row, the |---| row and rows of other files are no file's
 * record and go unchecked. A file's row needs five non-empty cells (else badRows) and an allowed license (else badLicense); a file without
 * any row is unrecorded. Paths are reported as given in files (as git lists them).
 * G3 (run 20261130-1619-aa53, review F4, F5): before, a name git lists in NFD (on Linux, or with core.precomposeunicode false) missed
 * its row written in NFC, and a GitHub-flavored \| split its cell; now both sides compare in NFC and only an unescaped | splits.
 */
export function checkAssets(files, table) {
  const nfc = (p) => p.normalize('NFC'), listed = new Map(files.map((f) => [nfc(f), f])), recorded = new Set(), badLicense = [], badRows = [];
  (table ?? '').split('\n').forEach((line, i) => {
    const l = line.trim();
    if (!l.startsWith('|')) return;
    const cells = l.slice(1).replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim()), path = nfc(/^`([^`]*)`$/.exec(cells[0])?.[1] ?? cells[0]);
    if (!listed.has(path)) return;
    recorded.add(path);
    if (cells.length !== 5 || cells.includes('')) badRows.push({ line: i + 1, row: l });
    else if (!LICENSES.has(cells[2].toLowerCase())) badLicense.push({ line: i + 1, path: listed.get(path), license: cells[2] });
  });
  const unrecorded = files.filter((f) => !recorded.has(nfc(f)));
  return { ok: !unrecorded.length && !badLicense.length && !badRows.length, unrecorded, badLicense, badRows };
}
