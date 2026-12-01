// G3 (run 20261130-1619-aa53): the structural check behind mis 3d inspect for GLB and glTF files, and their statistics. Written here, not
// the Khronos glTF-Validator (its size and license could not be checked offline; vendoring it is G39): it checks the GLB header and chunks,
// buffer, bufferView and accessor ranges and primitive accessor indices, never what the data means. Reads files only.
// checkAssets (at the end) is the design/assets.md record check behind mis 3d assets.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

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
 */
export function inspectGltf(file) {
  const buf = readFileSync(file), errors = [], glb = /\.glb$/i.test(file);
  const { json, bin } = glb ? readGlb(buf, errors) : { json: parseJson(buf.toString('utf8'), errors) };
  if (!json) return { ok: false, errors, bytes: buf.length };
  try {
    const stats = checkGltf(file, json, bin, glb, errors);
    return { ok: !errors.length, errors, bytes: buf.length, ...stats };
  } catch (e) {
    errors.push(`the glTF JSON does not have the expected shape: ${e.message}`);
    return { ok: false, errors, bytes: buf.length };
  }
}

/** inspectGltf's checks of the parsed json (bin: a GLB's BIN chunk) into errors; returns the statistics. */
function checkGltf(file, json, bin, glb, errors) {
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
    const m = /^data:([^,]*),(.*)$/is.exec(uri);
    if (m && /;base64$/i.test(m[1])) return Buffer.from(m[2], 'base64');
    if (!m && /^[a-z][a-z0-9+.-]*:/i.test(uri)) return notRead.push(uri), null; // another scheme, tested before any decoding
    const bytes = percentBytes(m ? m[2] : String(uri));
    if (!bytes) return errors.push(`${what}: a % in its uri is not followed by two hex digits`), null;
    if (m) return bytes;
    const path = bytes.toString('utf8');
    if (isAbsolute(path)) return notRead.push(uri), null;
    const abs = resolve(dirname(file), path);
    if (existsSync(abs) && statSync(abs).isFile()) return readFileSync(abs);
    return errors.push(`${what}: ${uri} not found (${abs})`), null;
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
