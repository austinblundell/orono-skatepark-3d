// Binary validation for uploaded 3D LiDAR scans (.glb, .ply, .obj, optional gzip) and spot images (JPEG/PNG/WebP).
export const maxScanFile = 50_000_000;
export const maxUncompressedScan = 80_000_000;
export const maxThumbBytes = 300_000;
export const maxPhotoBytes = 2_000_000;
export const scanFormats = ['glb', 'ply', 'obj'];
export const scanEncodings = ['identity', 'gzip'];

async function gunzipBounded(bytes, limit) {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return {error: 'Compressed scan file is not valid gzip data.'};
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return {error: 'Uncompressed 3D scan exceeds the 80 MB limit. Export a lighter mesh.'};
      }
      chunks.push(value);
    }
  } catch {
    try { await reader.cancel(); } catch {}
    return {error: 'Could not read the compressed 3D scan. Export it again and retry.'};
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return {bytes: out};
}

function validateGLB(raw) {
  if (raw.byteLength < 28) return {error: 'This GLB file is too short to be a valid 3D scan.'};
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return {error: 'File does not look like a binary glTF (.glb) scan.'};
  if (view.getUint32(4, true) !== 2) return {error: 'Only glTF 2.0 (.glb) scans are supported.'};
  const declared = view.getUint32(8, true);
  if (declared !== raw.byteLength) return {error: 'This GLB file appears truncated or corrupted.'};
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || 20 + jsonLen > raw.byteLength || jsonLen < 2) {
    return {error: 'This GLB file is missing its glTF scene header.'};
  }
  try {
    const header = JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + jsonLen)));
    if (!header || typeof header !== 'object' || typeof header.asset !== 'object') {
      return {error: 'This GLB file has an invalid glTF header.'};
    }
  } catch {
    return {error: 'Could not parse the GLB scene header.'};
  }
  return {rawSize: raw.byteLength};
}

function validatePLY(raw) {
  if (raw.byteLength < 24) return {error: 'This PLY file is too short to be a valid LiDAR scan.'};
  const head = new TextDecoder('latin1').decode(raw.subarray(0, Math.min(raw.byteLength, 65536)));
  if (!/^ply\r?\n/.test(head)) return {error: 'File does not start with a valid PLY header.'};
  if (!/\bformat\s+(?:ascii|binary_little_endian|binary_big_endian)\b/.test(head) || !/\bend_header\r?\n/.test(head)) {
    return {error: 'This PLY file is missing its format or end_header declaration.'};
  }
  return {rawSize: raw.byteLength};
}

function validateOBJ(raw) {
  if (raw.byteLength < 16) return {error: 'This OBJ file is too short to be a valid 3D mesh.'};
  const sampleLen = Math.min(raw.byteLength, 262144);
  for (let i = 0; i < sampleLen; i++) {
    if (raw[i] === 0) return {error: 'This OBJ file contains binary data and cannot be loaded as an OBJ mesh.'};
  }
  const text = new TextDecoder('utf-8', {fatal: false}).decode(raw.subarray(0, sampleLen));
  const verts = text.match(/^v\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/gm);
  if (!verts || verts.length < 3) return {error: 'This OBJ file does not contain enough 3D vertices.'};
  return {rawSize: raw.byteLength};
}

export async function inspectScanModel(bytes, format, encoding = 'identity') {
  if (!scanFormats.includes(format)) return {error: 'Choose a .glb, .ply, or .obj 3D LiDAR scan.'};
  if (!scanEncodings.includes(encoding)) return {error: 'Unsupported scan compression.'};
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > maxScanFile) {
    return {error: 'Choose a 3D scan file up to 50 MB.'};
  }
  let raw = bytes;
  if (encoding === 'gzip') {
    const res = await gunzipBounded(bytes, maxUncompressedScan);
    if (res.error) return res;
    raw = res.bytes;
  }
  const checked = format === 'glb' ? validateGLB(raw) : format === 'ply' ? validatePLY(raw) : validateOBJ(raw);
  if (checked.error) return checked;
  return {format, encoding, rawSize: checked.rawSize};
}

export function inspectImage(bytes, maxBytes = maxPhotoBytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) return {error: 'Choose a valid JPEG, PNG, or WebP image.'};
  if (bytes.byteLength > maxBytes) return {error: `Image is too large (max ${Math.round(maxBytes / 1000)} KB).`};
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return {mime: 'image/jpeg', size: bytes.byteLength};
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return {mime: 'image/png', size: bytes.byteLength};
  }
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return {mime: 'image/webp', size: bytes.byteLength};
  }
  return {error: 'Only JPEG, PNG, and WebP photos are accepted.'};
}
