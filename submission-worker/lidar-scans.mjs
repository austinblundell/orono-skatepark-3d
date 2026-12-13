// Community LiDAR 3D scans for skateparks and street spots.
// Anyone can upload a LiDAR scan (.glb, .ply, or .obj) with a "Mapped by" credit, verified obstacle
// measurements, and up-to-date spot photos. Three flags from different networks hide a scan until
// the owner restores or deletes it at /review/scans.
import {MiB, cors, json, fail, readBytes, readJSON, digest} from './clip-http.mjs';
import {isOwner, sign} from './review-auth.mjs';
import {inspectScanModel, inspectImage, maxScanFile, maxThumbBytes, maxPhotoBytes, scanFormats, scanEncodings} from './scan-media.mjs';

export {maxScanFile};
export const maxScansPerPark = 10;
export const maxPhotosPerScan = 4;
export const maxMeasurementsPerScan = 12;
export const scanFlagsToHide = 3;
export const scanFlagReasons = ['not-a-spot', 'broken-scan', 'wrong-location', 'bad-info', 'duplicate'];

const chunkSize = MiB / 2;
const reservationTTL = 5 * 60_000;
const scanIdRe = /^[0-9a-f]{16}$/;
const photoIdRe = /^[0-9a-f]{12}$/;
const parkIdRe = /^[a-z0-9][a-z0-9-]{0,119}$/;
const editKeyRe = /^[a-f0-9]{64}$/;
const modelPathRe = /^\/scans\/model\/([0-9a-f]{16})$/;
const uploadPathRe = /^\/scans\/upload\/([0-9a-f]{16})$/;
const thumbPathRe = /^\/scans\/thumb\/([0-9a-f]{16})$/;
const photosUploadRe = /^\/scans\/photos\/([0-9a-f]{16})$/;
const photoGetRe = /^\/scans\/photo\/([0-9a-f]{16})\/([0-9a-f]{12})$/;
const itemPathRe = /^\/scans\/item\/([0-9a-f]{16})$/;

const storageFullMessage = 'LiDAR scan storage is currently full. Choose a smaller mesh or free space in /review/scans.';
class ScanStorageFull extends Error {}

const clean = (value, max, min = 0) => typeof value === 'string' && value.trim().length >= min && value.length <= max &&
  !/[\u0000-\u001f\u007f-\u009f<>]/u.test(value);
const cleanNote = (value, max) => typeof value === 'string' && value.length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f<>]/u.test(value);
const spam = text => /(?:https?:|www\.|\b[\w-]+\.(?:com|net|org|io|xyz)\b|[\u202a-\u202e\u2066-\u2069]|(.)\1{7})/iu.test(String(text || '').normalize('NFKC'));
const finite = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const vec3 = v => Array.isArray(v) && v.length === 3 && v.every(n => finite(n, -10_000, 10_000));
const mapperKey = name => String(name || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

function validBounds(b) {
  if (b == null) return null;
  if (typeof b !== 'object') return false;
  if (!finite(b.w, 0.01, 2000) || !finite(b.d, 0.01, 2000) || !finite(b.h, 0.01, 500)) return false;
  return {w: +b.w.toFixed(3), d: +b.d.toFixed(3), h: +b.h.toFixed(3)};
}

function validTransform(t) {
  if (t == null) return {scale: 1, rotX: 0, rotY: 0, rotZ: 0};
  if (typeof t !== 'object') return false;
  const scale = t.scale ?? 1, rotX = t.rotX ?? 0, rotY = t.rotY ?? 0, rotZ = t.rotZ ?? 0;
  if (!finite(scale, 0.0001, 1000) || !finite(rotX, -360, 360) || !finite(rotY, -360, 360) || !finite(rotZ, -360, 360)) return false;
  return {scale: +scale.toFixed(6), rotX: +rotX.toFixed(2), rotY: +rotY.toFixed(2), rotZ: +rotZ.toFixed(2)};
}

function validMeasurements(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > maxMeasurementsPerScan) return false;
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== 'object' || !clean(m.label, 60, 1) || spam(m.label)) return false;
    if (!vec3(m.a) || !vec3(m.b)) return false;
    const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], dz = m.b[2] - m.a[2];
    const dist = Math.hypot(dx, dy, dz);
    if (!finite(dist, 0.005, 2000)) return false;
    out.push({
      label: m.label.trim(),
      a: m.a.map(v => +v.toFixed(4)),
      b: m.b.map(v => +v.toFixed(4)),
      dist: +dist.toFixed(3),
      horiz: +Math.hypot(dx, dz).toFixed(3),
      vert: +Math.abs(dy).toFixed(3),
    });
  }
  return out;
}

function parseJSON(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function randomHex(bytesLen) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytesLen)), b => b.toString(16).padStart(2, '0')).join('');
}

function networkOf(request) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!address.includes(':')) return address;
  const [prefix, suffix = ''] = address.split('::');
  const left = prefix ? prefix.split(':') : [], right = suffix ? suffix.split(':') : [];
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':');
}

function scanCredits(scan, photoCount) {
  const measCount = Array.isArray(scan.measurements) ? scan.measurements.length : 0;
  return 10 + Math.min(photoCount, maxPhotosPerScan) * 2 + Math.min(measCount, maxMeasurementsPerScan);
}

export class LidarScans {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.uploadTurn = Promise.resolve();
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS scans (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        park TEXT NOT NULL,
        name TEXT NOT NULL,
        town TEXT NOT NULL DEFAULT '',
        lat REAL,
        lng REAL,
        mapper TEXT NOT NULL,
        device TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        format TEXT NOT NULL,
        encoding TEXT NOT NULL DEFAULT 'identity',
        size INTEGER NOT NULL,
        rawSize INTEGER NOT NULL DEFAULT 0,
        hash TEXT,
        bounds TEXT,
        transform TEXT,
        measurements TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL,
        net TEXT NOT NULL,
        flags INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0,
        kept INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS scans_by_state ON scans(state, hidden, created);
      CREATE INDEX IF NOT EXISTS scans_by_park ON scans(park, state, hidden);
      CREATE TABLE IF NOT EXISTS scan_media (
        id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(id, part)
      );
      CREATE TABLE IF NOT EXISTS scan_thumbs (
        id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scan_photos (
        photoId TEXT PRIMARY KEY, scanId TEXT NOT NULL, idx INTEGER NOT NULL,
        caption TEXT NOT NULL DEFAULT '', width INTEGER, height INTEGER,
        mime TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL, created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scan_photos_by_scan ON scan_photos(scanId, idx);
      CREATE TABLE IF NOT EXISTS scan_flags (
        scan TEXT NOT NULL, net TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(scan, net)
      );
    `);
  }

  storageLimit() {
    if (this.env?.SCAN_STORAGE_LIMIT_BYTES === undefined) return Infinity;
    const bytes = Number(this.env.SCAN_STORAGE_LIMIT_BYTES);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw Error('Invalid SCAN_STORAGE_LIMIT_BYTES');
    return bytes;
  }

  photosFor(scanId) {
    return this.sql.exec(
      'SELECT photoId AS id, caption, width, height, mime, size, created FROM scan_photos WHERE scanId=? ORDER BY idx, created',
      scanId
    ).toArray();
  }

  hasThumb(scanId) {
    return this.sql.exec('SELECT 1 AS ok FROM scan_thumbs WHERE id=?', scanId).toArray().length > 0;
  }

  formatRow(row, thumbSet, photoMap) {
    const measurements = parseJSON(row.measurements, []);
    const photos = photoMap ? (photoMap.get(row.id) || []) : this.photosFor(row.id);
    const hasThumb = thumbSet ? thumbSet.has(row.id) : this.hasThumb(row.id);
    return {
      id: row.id,
      kind: row.kind,
      park: row.park,
      modelPark: 'scan-' + row.id + '-model',
      name: row.name,
      town: row.town,
      lat: row.lat,
      lng: row.lng,
      mapper: row.mapper,
      device: row.device,
      notes: row.notes,
      format: row.format,
      encoding: row.encoding,
      size: row.size,
      rawSize: row.rawSize || row.size,
      bounds: parseJSON(row.bounds, null),
      transform: parseJSON(row.transform, {scale: 1, rotX: 0, rotY: 0, rotZ: 0}),
      measurements,
      photos,
      photoCount: photos.length,
      hasThumb,
      credits: scanCredits({measurements}, photos.length),
      created: row.created,
      updated: row.updated,
    };
  }

  allLiveRows() {
    return this.sql.exec("SELECT * FROM scans WHERE state='live' AND hidden=0 ORDER BY created DESC").toArray();
  }

  thumbAndPhotoMaps() {
    const thumbSet = new Set(this.sql.exec('SELECT id FROM scan_thumbs').toArray().map(r => r.id));
    const photoMap = new Map();
    for (const p of this.sql.exec('SELECT photoId AS id, scanId, caption, width, height, mime, size, created FROM scan_photos ORDER BY idx, created').toArray()) {
      if (!photoMap.has(p.scanId)) photoMap.set(p.scanId, []);
      const {scanId, ...pub} = p;
      photoMap.get(scanId).push(pub);
    }
    return {thumbSet, photoMap};
  }

  computeMappers(liveScans) {
    const byMapper = new Map();
    for (const scan of liveScans) {
      const key = mapperKey(scan.mapper);
      if (!byMapper.has(key)) {
        byMapper.set(key, {
          mapper: scan.mapper, credits: 0, parks: 0, streets: 0,
          photos: 0, measurements: 0, totalScans: 0, latest: scan.created, scans: []
        });
      }
      const entry = byMapper.get(key);
      entry.credits += scan.credits;
      entry.totalScans++;
      if (scan.kind === 'street') entry.streets++; else entry.parks++;
      entry.photos += scan.photoCount;
      entry.measurements += scan.measurements.length;
      if (scan.created > entry.latest) { entry.latest = scan.created; entry.mapper = scan.mapper; }
      entry.scans.push({id: scan.id, kind: scan.kind, park: scan.park, name: scan.name, town: scan.town, created: scan.created, hasThumb: scan.hasThumb});
    }
    return [...byMapper.values()].sort((a, b) => b.credits - a.credits || b.totalScans - a.totalScans || b.latest - a.latest);
  }

  deleteScanSync(id) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM scan_media WHERE id=?', id);
      this.sql.exec('DELETE FROM scan_thumbs WHERE id=?', id);
      this.sql.exec('DELETE FROM scan_photos WHERE scanId=?', id);
      this.sql.exec('DELETE FROM scan_flags WHERE scan=?', id);
      this.sql.exec('DELETE FROM scans WHERE id=?', id);
    });
  }

  async reserve(data) {
    const kind = data?.kind === 'street' ? 'street' : data?.kind === 'park' ? 'park' : null;
    if (!kind) return fail(400, 'Choose whether this LiDAR scan is a park or a street spot.');
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const town = typeof data.town === 'string' ? data.town.trim() : '';
    const mapper = typeof data.mapper === 'string' ? data.mapper.trim() : '';
    const device = typeof data.device === 'string' ? data.device.trim() : '';
    const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
    if (!clean(name, 80, 1) || spam(name)) return fail(400, 'Enter a valid spot or park name (up to 80 characters, no links).');
    if (!clean(mapper, 40, 1) || spam(mapper)) return fail(400, 'Enter your skater name for the "Mapped by" credit (up to 40 characters).');
    if (kind === 'street' ? !clean(town, 80, 2) || spam(town) : !clean(town, 80, 0) || spam(town)) {
      return fail(400, 'Enter the city / area for this spot (up to 80 characters).');
    }
    if (!clean(device, 60, 0) || spam(device)) return fail(400, 'Keep the scan device/app note under 60 characters without links.');
    if (!cleanNote(notes, 300) || spam(notes)) return fail(400, 'Keep spot notes under 300 characters without links.');
    if (!scanFormats.includes(data.format)) return fail(400, 'Choose a .glb, .ply, or .obj 3D LiDAR scan.');
    const encoding = data.encoding ?? 'identity';
    if (!scanEncodings.includes(encoding)) return fail(400, 'Unsupported scan compression.');
    if (!Number.isSafeInteger(data.size) || data.size <= 0 || data.size > maxScanFile) {
      return fail(413, 'Choose a 3D LiDAR scan up to 50 MB.');
    }
    const lat = data.lat ?? null, lng = data.lng ?? null;
    if (kind === 'street') {
      if (!finite(lat, -90, 90) || !finite(lng, -180, 180)) {
        return fail(400, 'Drop a pin on the map (or enter valid latitude and longitude) for this street spot.');
      }
    } else if (lat !== null || lng !== null) {
      if (!finite(lat, -90, 90) || !finite(lng, -180, 180)) return fail(400, 'Invalid coordinates.');
    }
    const bounds = validBounds(data.bounds);
    if (bounds === false) return fail(400, 'Invalid 3D scan dimensions.');
    const transform = validTransform(data.transform);
    if (transform === false) return fail(400, 'Invalid scan orientation or scale.');
    const measurements = validMeasurements(data.measurements);
    if (measurements === false) return fail(400, 'Check saved measurements (up to 12, each labeled cleanly).');

    const id = randomHex(8);
    const park = kind === 'street' ? 'street-' + id : (typeof data.park === 'string' ? data.park.trim() : '');
    if (kind === 'park' && !parkIdRe.test(park)) return fail(400, 'Choose a skatepark from the map.');
    const now = Date.now();
    const denial = this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM scans WHERE state IN ('reserved','uploading') AND created <= ?", now - reservationTTL);
      if (kind === 'park') {
        const count = this.sql.exec("SELECT COUNT(*) AS n FROM scans WHERE park=? AND state='live' AND hidden=0", park).one().n;
        if (count >= maxScansPerPark) return fail(409, `This park already has ${maxScansPerPark} LiDAR scans.`);
      }
      const {active, heldBytes} = this.sql.exec(
        "SELECT COUNT(*) AS active, COALESCE(SUM(size),0) AS heldBytes FROM scans WHERE state IN ('reserved','uploading')"
      ).one();
      if (active >= 2) return fail(429, 'Two LiDAR uploads are already in progress. Try again in a minute.');
      if (this.sql.databaseSize + heldBytes + data.size > this.storageLimit()) return fail(507, storageFullMessage);
      this.sql.exec(
        `INSERT INTO scans (id,kind,park,name,town,lat,lng,mapper,device,notes,format,encoding,size,rawSize,bounds,transform,measurements,state,created,updated,net)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'reserved',?,?,?)`,
        id, kind, park, name, town, lat, lng, mapper, device, notes, data.format, encoding, data.size, data.size,
        bounds ? JSON.stringify(bounds) : null, JSON.stringify(transform), JSON.stringify(measurements), now, now, data.net || 'unknown'
      );
      return null;
    });
    if (denial) return denial;
    return json({id, park, modelPark: 'scan-' + id + '-model'}, 201);
  }

  async uploadModel(request, id) {
    const scan = this.sql.exec('SELECT * FROM scans WHERE id=?', id).toArray()[0];
    if (!scan) return fail(404, 'This upload ticket has expired. Select the scan file again.');
    if (scan.state === 'live') return json({id, scan: this.formatRow(scan)});
    if (scan.state !== 'reserved' || Date.now() - scan.created >= reservationTTL) {
      return fail(409, 'This upload is already in progress or has expired.');
    }
    this.sql.exec("UPDATE scans SET state='uploading' WHERE id=?", id);
    const run = this.uploadTurn.then(() => this.storeModel(request, id, scan));
    this.uploadTurn = run.then(() => {}, () => {});
    return run;
  }

  async storeModel(request, id, scan) {
    try {
      let bytes;
      try { bytes = await readBytes(request, scan.size, true); }
      catch { return fail(400, 'Transfer size did not match the reserved scan file. Try again.'); }
      const checked = await inspectScanModel(bytes, scan.format, scan.encoding);
      if (checked.error) return fail(422, checked.error);
      const hash = await digest(bytes);
      return this.ctx.storage.transactionSync(() => {
        const current = this.sql.exec("SELECT * FROM scans WHERE id=? AND state='uploading'", id).toArray()[0];
        if (!current) return fail(409, 'This upload has expired.');
        if (current.kind === 'park') {
          const dup = this.sql.exec("SELECT id FROM scans WHERE park=? AND hash=? AND state='live' AND hidden=0", current.park, hash).toArray();
          if (dup.length) return fail(409, 'This exact LiDAR scan file is already published for this park.');
        }
        for (let start = 0; start < bytes.length; start += chunkSize) {
          this.sql.exec('INSERT INTO scan_media (id, part, bytes) VALUES (?,?,?)', id, start / chunkSize, bytes.subarray(start, start + chunkSize));
        }
        const now = Date.now();
        this.sql.exec("UPDATE scans SET state='live', hash=?, rawSize=?, updated=? WHERE id=?", hash, checked.rawSize, now, id);
        if (this.sql.databaseSize > this.storageLimit()) throw new ScanStorageFull();
        const updated = this.sql.exec('SELECT * FROM scans WHERE id=?', id).one();
        return json({id, scan: this.formatRow(updated)}, 201);
      });
    } catch (error) {
      if (error instanceof ScanStorageFull) return fail(507, storageFullMessage);
      throw error;
    } finally {
      this.sql.exec("DELETE FROM scans WHERE id=? AND state='uploading'", id);
    }
  }

  async uploadThumb(request, id) {
    const scan = this.sql.exec("SELECT id FROM scans WHERE id=? AND state='live' AND hidden=0", id).toArray()[0];
    if (!scan) return fail(404, 'Scan not found.');
    let bytes;
    try { bytes = await readBytes(request, maxThumbBytes); }
    catch { return fail(413, 'Preview thumbnail must be under 300 KB.'); }
    const checked = inspectImage(bytes, maxThumbBytes);
    if (checked.error) return fail(422, checked.error);
    try {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('INSERT OR REPLACE INTO scan_thumbs (id, mime, bytes) VALUES (?,?,?)', id, checked.mime, bytes);
        if (this.sql.databaseSize > this.storageLimit()) throw new ScanStorageFull();
      });
    } catch (error) {
      if (error instanceof ScanStorageFull) return fail(507, storageFullMessage);
      throw error;
    }
    return json({status: 'saved', mime: checked.mime, size: checked.size});
  }

  async uploadPhoto(request, id) {
    const scan = this.sql.exec("SELECT id FROM scans WHERE id=? AND state='live' AND hidden=0", id).toArray()[0];
    if (!scan) return fail(404, 'Scan not found.');
    const count = this.sql.exec('SELECT COUNT(*) AS n FROM scan_photos WHERE scanId=?', id).one().n;
    if (count >= maxPhotosPerScan) return fail(409, `A scan holds at most ${maxPhotosPerScan} reference photos.`);
    let rawCaption = request.headers.get('X-Photo-Caption') || '';
    try { rawCaption = decodeURIComponent(rawCaption); } catch {}
    const caption = rawCaption.trim();
    if (!clean(caption, 100, 0) || spam(caption)) return fail(400, 'Keep photo captions under 100 characters without links.');
    const wRaw = Number(request.headers.get('X-Photo-Width') || 0);
    const hRaw = Number(request.headers.get('X-Photo-Height') || 0);
    const width = Number.isSafeInteger(wRaw) && wRaw > 0 && wRaw <= 8000 ? wRaw : null;
    const height = Number.isSafeInteger(hRaw) && hRaw > 0 && hRaw <= 8000 ? hRaw : null;
    let bytes;
    try { bytes = await readBytes(request, maxPhotoBytes); }
    catch { return fail(413, 'Reference photo must be under 2 MB.'); }
    const checked = inspectImage(bytes, maxPhotoBytes);
    if (checked.error) return fail(422, checked.error);
    const photoId = randomHex(6);
    const now = Date.now();
    try {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          'INSERT INTO scan_photos (photoId, scanId, idx, caption, width, height, mime, size, bytes, created) VALUES (?,?,?,?,?,?,?,?,?,?)',
          photoId, id, count, caption, width, height, checked.mime, checked.size, bytes, now
        );
        this.sql.exec('UPDATE scans SET updated=? WHERE id=?', now, id);
        if (this.sql.databaseSize > this.storageLimit()) throw new ScanStorageFull();
      });
    } catch (error) {
      if (error instanceof ScanStorageFull) return fail(507, storageFullMessage);
      throw error;
    }
    return json({photo: {id: photoId, caption, width, height, mime: checked.mime, size: checked.size, created: now}}, 201);
  }

  serveModel(id, headOnly) {
    const scan = this.sql.exec("SELECT id, format, encoding, size, hash FROM scans WHERE id=? AND state='live' AND hidden=0", id).toArray()[0];
    if (!scan) return fail(404, 'LiDAR scan not found.');
    const contentType = scan.format === 'glb' ? 'model/gltf-binary' : 'application/octet-stream';
    const headers = {
      ...cors,
      'Content-Type': scan.encoding === 'gzip' ? 'application/octet-stream' : contentType,
      'Content-Length': String(scan.size),
      'X-Scan-Format': scan.format,
      'X-Scan-Encoding': scan.encoding,
      'Cache-Control': 'public, max-age=31536000, immutable',
      ...(scan.hash ? {ETag: '"' + scan.hash.slice(0, 24) + '"'} : {}),
    };
    if (headOnly) return new Response(null, {status: 200, headers});
    const parts = this.sql.exec('SELECT part FROM scan_media WHERE id=? ORDER BY part', id).toArray().map(r => r.part);
    const sql = this.sql;
    let i = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (i >= parts.length) { controller.close(); return; }
        const row = sql.exec('SELECT bytes FROM scan_media WHERE id=? AND part=?', id, parts[i++]).toArray()[0];
        if (!row) { controller.close(); return; }
        controller.enqueue(new Uint8Array(row.bytes));
      }
    });
    return new Response(stream, {status: 200, headers});
  }

  serveThumb(id, headOnly) {
    const scan = this.sql.exec("SELECT id FROM scans WHERE id=? AND state='live' AND hidden=0", id).toArray()[0];
    if (!scan) return fail(404, 'Thumbnail not found.');
    const row = this.sql.exec('SELECT mime, bytes FROM scan_thumbs WHERE id=?', id).toArray()[0];
    if (!row) return fail(404, 'Thumbnail not found.');
    const bytes = new Uint8Array(row.bytes);
    const headers = {...cors, 'Content-Type': row.mime, 'Content-Length': String(bytes.byteLength), 'Cache-Control': 'public, max-age=86400'};
    return new Response(headOnly ? null : bytes, {status: 200, headers});
  }

  servePhoto(scanId, photoId, headOnly) {
    const scan = this.sql.exec("SELECT id FROM scans WHERE id=? AND state='live' AND hidden=0", scanId).toArray()[0];
    if (!scan) return fail(404, 'Photo not found.');
    const row = this.sql.exec('SELECT mime, bytes FROM scan_photos WHERE scanId=? AND photoId=?', scanId, photoId).toArray()[0];
    if (!row) return fail(404, 'Photo not found.');
    const bytes = new Uint8Array(row.bytes);
    const headers = {...cors, 'Content-Type': row.mime, 'Content-Length': String(bytes.byteLength), 'Cache-Control': 'public, max-age=86400'};
    return new Response(headOnly ? null : bytes, {status: 200, headers});
  }

  async fetch(request) {
    const url = new URL(request.url), path = url.pathname;
    const headOnly = request.method === 'HEAD';

    if (path === '/list') {
      const parkFilter = url.searchParams.get('park') || '';
      const kindFilter = url.searchParams.get('kind') || '';
      const mapperFilter = url.searchParams.get('mapper') || '';
      if (parkFilter && !parkIdRe.test(parkFilter)) return fail(400, 'Invalid park id.');
      const {thumbSet, photoMap} = this.thumbAndPhotoMaps();
      let rows = this.allLiveRows();
      if (parkFilter) rows = rows.filter(r => r.park === parkFilter);
      if (kindFilter === 'park' || kindFilter === 'street') rows = rows.filter(r => r.kind === kindFilter);
      if (mapperFilter) {
        const want = mapperKey(mapperFilter);
        rows = rows.filter(r => mapperKey(r.mapper) === want);
      }
      return json({scans: rows.map(r => this.formatRow(r, thumbSet, photoMap))});
    }

    if (path === '/summary') {
      const {thumbSet, photoMap} = this.thumbAndPhotoMaps();
      const scans = this.allLiveRows().map(r => this.formatRow(r, thumbSet, photoMap));
      const byPark = {};
      const streets = [];
      for (const s of scans) {
        if (s.kind === 'park') {
          if (!byPark[s.park]) {
            byPark[s.park] = {
              count: 0, latestId: s.id, mapper: s.mapper, name: s.name,
              created: s.created, hasThumb: s.hasThumb, bounds: s.bounds,
              measurements: s.measurements.length, photoCount: s.photoCount
            };
          }
          byPark[s.park].count++;
        } else {
          streets.push({
            id: s.id, park: s.park, modelPark: s.modelPark, name: s.name, town: s.town,
            lat: s.lat, lng: s.lng, mapper: s.mapper, bounds: s.bounds,
            hasThumb: s.hasThumb, measurements: s.measurements.length, photoCount: s.photoCount, created: s.created
          });
        }
      }
      const mappers = this.computeMappers(scans).map(({scans: _s, ...rest}) => rest);
      return json({totalScans: scans.length, byPark, streets, mappers});
    }

    if (path === '/mappers') {
      const {thumbSet, photoMap} = this.thumbAndPhotoMaps();
      const scans = this.allLiveRows().map(r => this.formatRow(r, thumbSet, photoMap));
      return json({mappers: this.computeMappers(scans), totalScans: scans.length});
    }

    const itemMatch = itemPathRe.exec(path);
    if (itemMatch) {
      const row = this.sql.exec("SELECT * FROM scans WHERE id=? AND state='live' AND hidden=0", itemMatch[1]).toArray()[0];
      return row ? json({scan: this.formatRow(row)}) : fail(404, 'LiDAR scan not found.');
    }

    const modelMatch = modelPathRe.exec(path);
    if (modelMatch) return this.serveModel(modelMatch[1], headOnly);

    const thumbMatch = thumbPathRe.exec(path);
    if (thumbMatch && (request.method === 'GET' || headOnly)) return this.serveThumb(thumbMatch[1], headOnly);
    if (thumbMatch && request.method === 'PUT') return this.uploadThumb(request, thumbMatch[1]);

    const photoGetMatch = photoGetRe.exec(path);
    if (photoGetMatch) return this.servePhoto(photoGetMatch[1], photoGetMatch[2], headOnly);

    const photosUploadMatch = photosUploadRe.exec(path);
    if (photosUploadMatch && request.method === 'POST') return this.uploadPhoto(request, photosUploadMatch[1]);

    const uploadMatch = uploadPathRe.exec(path);
    if (uploadMatch && request.method === 'PUT') return this.uploadModel(request, uploadMatch[1]);

    if (path === '/review/list') {
      const rows = this.sql.exec(
        "SELECT * FROM scans WHERE state='live' AND (flags>0 OR hidden=1 OR created>?) ORDER BY hidden DESC, flags DESC, created DESC LIMIT 200",
        Date.now() - 30 * 864e5
      ).toArray();
      const flags = this.sql.exec('SELECT scan, reason, COUNT(*) AS n FROM scan_flags GROUP BY scan, reason').toArray();
      const {thumbSet, photoMap} = this.thumbAndPhotoMaps();
      return json({
        storageBytes: this.sql.databaseSize,
        storageLimit: this.storageLimit() === Infinity ? null : this.storageLimit(),
        scans: rows.map(r => ({
          ...this.formatRow(r, thumbSet, photoMap),
          flags: r.flags, hidden: !!r.hidden, kept: !!r.kept,
          reasons: Object.fromEntries(flags.filter(f => f.scan === r.id).map(f => [f.reason, f.n])),
        }))
      });
    }

    const data = await request.json();
    if (path === '/tickets') return this.reserve(data);

    if (path === '/edit') {
      const row = this.sql.exec("SELECT * FROM scans WHERE id=? AND state='live' AND hidden=0", data.id).toArray()[0];
      if (!row) return fail(404, 'This LiDAR scan is no longer on the map.');
      if (data.action === 'delete') {
        this.deleteScanSync(data.id);
        return json({status: 'deleted'});
      }
      if (data.action === 'delete-photo') {
        if (!photoIdRe.test(data.photoId || '')) return fail(400, 'Choose a photo to remove.');
        const removed = this.sql.exec('DELETE FROM scan_photos WHERE scanId=? AND photoId=?', data.id, data.photoId).rowsWritten;
        if (!removed) return fail(404, 'Photo not found.');
        this.sql.exec('UPDATE scans SET updated=? WHERE id=?', Date.now(), data.id);
        return json({status: 'deleted', scan: this.formatRow(this.sql.exec('SELECT * FROM scans WHERE id=?', data.id).one())});
      }
      if (data.action !== 'save') return fail(400, 'Unknown edit action.');
      const name = data.name !== undefined ? String(data.name).trim() : row.name;
      const town = data.town !== undefined ? String(data.town).trim() : row.town;
      const mapper = data.mapper !== undefined ? String(data.mapper).trim() : row.mapper;
      const device = data.device !== undefined ? String(data.device).trim() : row.device;
      const notes = data.notes !== undefined ? String(data.notes).trim() : row.notes;
      if (!clean(name, 80, 1) || spam(name)) return fail(400, 'Enter a valid spot or park name (up to 80 characters).');
      if (!clean(mapper, 40, 1) || spam(mapper)) return fail(400, 'Enter a valid mapper credit name (up to 40 characters).');
      if (row.kind === 'street' ? !clean(town, 80, 2) || spam(town) : !clean(town, 80, 0) || spam(town)) {
        return fail(400, 'Enter a valid city / area.');
      }
      if (!clean(device, 60, 0) || spam(device)) return fail(400, 'Invalid scan device/app note.');
      if (!cleanNote(notes, 300) || spam(notes)) return fail(400, 'Invalid spot notes.');
      let lat = row.lat, lng = row.lng;
      if (data.lat !== undefined || data.lng !== undefined) {
        if (!finite(data.lat, -90, 90) || !finite(data.lng, -180, 180)) return fail(400, 'Invalid coordinates.');
        lat = data.lat; lng = data.lng;
      }
      const bounds = data.bounds !== undefined ? validBounds(data.bounds) : parseJSON(row.bounds, null);
      if (bounds === false) return fail(400, 'Invalid dimensions.');
      const transform = data.transform !== undefined ? validTransform(data.transform) : parseJSON(row.transform, {scale: 1, rotX: 0, rotY: 0, rotZ: 0});
      if (transform === false) return fail(400, 'Invalid orientation or scale.');
      const measurements = data.measurements !== undefined ? validMeasurements(data.measurements) : parseJSON(row.measurements, []);
      if (measurements === false) return fail(400, 'Check saved measurements (up to 12).');
      const now = Date.now();
      this.sql.exec(
        'UPDATE scans SET name=?, town=?, lat=?, lng=?, mapper=?, device=?, notes=?, bounds=?, transform=?, measurements=?, updated=? WHERE id=?',
        name, town, lat, lng, mapper, device, notes, bounds ? JSON.stringify(bounds) : null, JSON.stringify(transform), JSON.stringify(measurements), now, data.id
      );
      return json({scan: this.formatRow(this.sql.exec('SELECT * FROM scans WHERE id=?', data.id).one())});
    }

    if (path === '/flag') {
      const scan = this.sql.exec("SELECT * FROM scans WHERE id=? AND state='live'", data.id).toArray()[0];
      if (!scan || scan.hidden) return json({status: 'hidden'});
      this.ctx.storage.transactionSync(() => {
        const added = this.sql.exec(
          'INSERT OR IGNORE INTO scan_flags (scan, net, reason, created) VALUES (?,?,?,?)',
          data.id, data.net, data.reason, Date.now()
        ).rowsWritten;
        if (!added) return;
        const flags = this.sql.exec('SELECT COUNT(*) AS n FROM scan_flags WHERE scan=?', data.id).one().n;
        this.sql.exec('UPDATE scans SET flags=?, hidden=? WHERE id=?', flags, Number(!scan.kept && flags >= scanFlagsToHide), data.id);
      });
      const after = this.sql.exec('SELECT hidden FROM scans WHERE id=?', data.id).one();
      return json({status: after.hidden ? 'hidden' : 'flagged'});
    }

    if (path === '/review/decision') {
      if (data.action === 'delete') {
        this.deleteScanSync(data.id);
      } else if (data.action === 'restore') {
        this.sql.exec('UPDATE scans SET hidden=0, kept=1 WHERE id=?', data.id);
      } else if (data.action === 'hide') {
        this.sql.exec('UPDATE scans SET hidden=1, kept=0 WHERE id=?', data.id);
      } else return fail(400, 'Unknown decision.');
      return json({status: 'saved'});
    }

    return fail(404, 'Unknown route.');
  }
}

function reviewResponse(content, script = false) {
  return new Response(content, {headers: {
    'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
  }});
}

function withoutCors(original) {
  const response = new Response(original.body, original);
  response.headers.delete('Access-Control-Allow-Origin');
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export async function scanRoute(request, env, ctx) {
  const url = new URL(request.url), path = url.pathname;
  if (!env.LIDAR_SCANS) return fail(503, 'LiDAR scans are unavailable.');
  const stub = () => env.LIDAR_SCANS.get(env.LIDAR_SCANS.idFromName('scans'));
  const inner = (route, options) => stub().fetch(new Request('https://scans.internal' + route,
    options?.body ? {duplex: 'half', ...options} : options));
  const innerJSON = (route, body) => inner(route, body === undefined ? {} : {method: 'POST', body: JSON.stringify(body)});
  const net = networkOf(request);
  const editKeyFor = id => sign(env.REVIEW_PASSWORD, 'lidar-scan-owner/' + id);
  const verifyEditKey = async (id, key) => {
    if (!env.REVIEW_PASSWORD || !scanIdRe.test(id || '') || !editKeyRe.test(key || '')) return false;
    const bytes = new TextEncoder();
    return crypto.subtle.timingSafeEqual(bytes.encode(await editKeyFor(id)), bytes.encode(key));
  };
  const edgeCache = globalThis.caches?.default;
  const summaryKey = new Request(url.origin + '/scans/summary');
  const invalidateSummary = () => { if (edgeCache && ctx?.waitUntil) ctx.waitUntil(edgeCache.delete(summaryKey)); };

  if (path.startsWith('/review/')) {
    if (path === '/review/scans.js') return reviewResponse(reviewScript, true);
    if (!(await isOwner(request, env))) {
      if (path === '/review/scans') return new Response(null, {status: 303, headers: {Location: '/review', 'Cache-Control': 'no-store'}});
      return new Response('Sign in to review LiDAR scans.', {status: 401, headers: {'Cache-Control': 'no-store'}});
    }
    if (path === '/review/scans') return reviewResponse(reviewPage);
    if (path === '/review/scans/list' && request.method === 'GET') return withoutCors(await innerJSON('/review/list'));
    if (path === '/review/scans/decision' && request.method === 'POST') {
      if (request.headers.get('Origin') !== url.origin) return fail(403, 'Use the review page.');
      const data = await readJSON(request);
      if (!data || !scanIdRe.test(data.id || '')) return fail(400, 'Choose a scan.');
      const res = await innerJSON('/review/decision', {id: data.id, action: data.action});
      if (res.ok) invalidateSummary();
      return withoutCors(res);
    }
    return fail(404, 'Unknown route.');
  }

  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});

  // Public reads
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (path === '/scans/summary' && request.method === 'GET' && edgeCache) {
      const cached = await edgeCache.match(summaryKey);
      if (cached) return cached;
    }
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'scans/GET/' + net})).success ||
        !(await env.CLIP_REQUEST_GLOBAL.limit({key: 'scans/GET'})).success) {
      return fail(429, 'LiDAR scans are busy. Try again in a minute.');
    }
    if (path === '/scans' && request.method === 'GET') return inner('/list' + url.search);
    if (path === '/scans/summary' && request.method === 'GET') {
      const res = await inner('/summary');
      if (res.ok && edgeCache && ctx?.waitUntil) {
        const copy = new Response(res.body, res);
        copy.headers.set('Cache-Control', 'public, max-age=15');
        ctx.waitUntil(edgeCache.put(summaryKey, copy.clone()));
        return copy;
      }
      return res;
    }
    if (path === '/scans/mappers' && request.method === 'GET') return inner('/mappers');
    if (itemPathRe.test(path) && request.method === 'GET') return inner(path);
    if (modelPathRe.test(path) || thumbPathRe.test(path) || photoGetRe.test(path)) {
      return inner(path, {method: request.method});
    }
    return fail(404, 'Unknown route.');
  }

  // Binary uploads (model, thumbnail, reference photo)
  if (request.method === 'PUT' && uploadPathRe.test(path)) {
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'scans/PUT/' + net})).success ||
        !(await env.CLIP_REQUEST_GLOBAL.limit({key: 'scans/PUT'})).success) {
      return fail(429, 'Too many scan uploads at once. Try again in a minute.');
    }
    const headers = new Headers();
    if (request.headers.get('Content-Length')) headers.set('Content-Length', request.headers.get('Content-Length'));
    const res = await inner(path, {method: 'PUT', headers, body: request.body});
    if (res.ok) invalidateSummary();
    return res;
  }

  const thumbUploadMatch = request.method === 'PUT' && thumbPathRe.exec(path);
  if (thumbUploadMatch) {
    if (!(await verifyEditKey(thumbUploadMatch[1], request.headers.get('X-Edit-Key')))) {
      return fail(403, 'Editing permission required.');
    }
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'scans/asset/' + net})).success) return fail(429, 'Try again in a minute.');
    const headers = new Headers();
    if (request.headers.get('Content-Length')) headers.set('Content-Length', request.headers.get('Content-Length'));
    const res = await inner(path, {method: 'PUT', headers, body: request.body});
    if (res.ok) invalidateSummary();
    return res;
  }

  const photoUploadMatch = request.method === 'POST' && photosUploadRe.exec(path);
  if (photoUploadMatch) {
    if (!(await verifyEditKey(photoUploadMatch[1], request.headers.get('X-Edit-Key')))) {
      return fail(403, 'Editing permission required.');
    }
    if (!(await env.VISITOR_LIMIT.limit({key: 'scans/photo/' + net})).success) return fail(429, 'Too many photo uploads at once. Try again in a minute.');
    const headers = new Headers();
    for (const h of ['Content-Length', 'X-Photo-Caption', 'X-Photo-Width', 'X-Photo-Height']) {
      if (request.headers.get(h)) headers.set(h, request.headers.get(h));
    }
    const res = await inner(path, {method: 'POST', headers, body: request.body});
    if (res.ok) invalidateSummary();
    return res;
  }

  // JSON writes
  if (request.method !== 'POST') return fail(405, 'Unsupported method.');

  if (path === '/scans/tickets') {
    if (!(await env.VISITOR_LIMIT.limit({key: 'scan-ticket/' + net})).success ||
        !(await env.QUEUE_LIMIT.limit({key: 'scans'})).success) {
      return fail(429, 'Too many scan uploads at once. Try again in a minute.');
    }
    const data = await readJSON(request, 16384);
    if (!data || typeof data !== 'object') return fail(400, 'Expected scan details as JSON.');
    const res = await innerJSON('/tickets', {...data, net});
    if (!res.ok || !env.REVIEW_PASSWORD) return res;
    const body = await res.json();
    return json({...body, editKey: await editKeyFor(body.id)}, 201);
  }

  if (path === '/scans/edit') {
    const data = await readJSON(request, 16384);
    if (!data || !(await verifyEditKey(data.id, data.editKey))) return fail(403, 'Editing permission required.');
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'scan-edit/' + net})).success) return fail(429, 'Try again in a minute.');
    const {editKey: _ignored, ...payload} = data;
    const res = await innerJSON('/edit', payload);
    if (res.ok) invalidateSummary();
    return res;
  }

  if (path === '/scans/flag') {
    const data = await readJSON(request, 2048);
    if (!data || !scanIdRe.test(data.id || '') || !scanFlagReasons.includes(data.reason)) {
      return fail(400, 'Choose a scan and a reason.');
    }
    if (!(await env.VISITOR_LIMIT.limit({key: 'scan-flag/' + net})).success) return fail(429, 'Too many flags at once. Try again in a minute.');
    const res = await innerJSON('/flag', {id: data.id, reason: data.reason, net});
    if (res.ok) invalidateSummary();
    return res;
  }

  return fail(404, 'Unknown route.');
}

const reviewPage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LiDAR scans · review</title>
<style>
:root{color-scheme:dark;font:16px/1.45 system-ui,sans-serif;background:#161815;color:#f4f4ed}
body{max-width:52rem;margin:2rem auto;padding:0 1rem}h1{font-size:2rem;margin-bottom:.25rem}
article{border-top:1px solid #50554a;padding:.8rem 0 1.1rem;display:grid;grid-template-columns:120px 1fr;gap:1rem;align-items:start}
article.hidden{opacity:.75}article img{width:120px;height:84px;object-fit:cover;border-radius:.35rem;background:#232621}
button{font:inherit;padding:.4rem .7rem;border:1px solid #85897b;border-radius:.35rem;background:none;color:inherit;cursor:pointer}
button.keep{background:#f6cd64;color:#211c10;border-color:#f6cd64}small,.meta{color:#cbd0c4}a{color:#f6cd64}
#status{color:#f6cd64;min-height:1.5em}.tools{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem}
@media(max-width:560px){article{grid-template-columns:1fr}article img{width:100%;height:140px}}
</style><main><h1>LiDAR scans</h1><p class="meta">Flagged and hidden scans first, then everything uploaded in the last 30 days.
Three flags from different riders hide a scan. Restoring one keeps it up for good.
<a href="/review">Clip review</a> · <a href="/review/crowns">Crowns</a> · <a href="/review/voting">Voting</a></p>
<p id="status" role="status">Loading…</p><section id="list"></section></main>
<script src="/review/scans.js" defer></script></html>`;

const reviewScript = `(() => {
  const $ = id => document.getElementById(id);
  const words = {'not-a-spot': 'not a skate spot', 'broken-scan': 'broken scan', 'wrong-location': 'wrong location', 'bad-info': 'bad info', duplicate: 'duplicate'};
  async function load() {
    const response = await fetch('/review/scans/list', {cache: 'no-store'});
    if (!response.ok) { $('status').textContent = 'Could not load scans.'; return; }
    const {scans, storageBytes, storageLimit} = await response.json();
    const mb = n => (n / 1e6).toFixed(1) + ' MB';
    const usage = storageBytes != null ? 'Storage: ' + mb(storageBytes) + (storageLimit ? ' / ' + mb(storageLimit) : '') + '. ' : '';
    $('status').textContent = usage + (scans.length ? scans.length + (scans.length === 1 ? ' scan shown.' : ' scans shown.') : 'No flagged or recent scans.');
    $('list').replaceChildren(...scans.map(s => {
      const a = document.createElement('article');
      if (s.hidden) a.className = 'hidden';
      const img = document.createElement('img');
      img.alt = '';
      if (s.hasThumb && !s.hidden) img.src = '/scans/thumb/' + s.id;
      const body = document.createElement('div');
      const flags = Object.entries(s.reasons || {}).map(([r, n]) => n + ' × ' + (words[r] || r)).join(', ');
      const h = document.createElement('h2'); h.textContent = s.name + (s.kind === 'street' ? ' (Street spot)' : '');
      const p = document.createElement('p'); p.className = 'meta';
      p.textContent = [s.hidden ? 'HIDDEN' : s.kept ? 'Kept by you' : '', 'Mapped by ' + s.mapper, s.town || s.park,
        s.format.toUpperCase() + ' · ' + mb(s.size), s.photoCount + ' photos', s.measurements.length + ' measurements',
        new Date(s.created).toLocaleString(), flags ? 'flags: ' + flags : ''].filter(Boolean).join(' · ');
      const link = document.createElement('a');
      link.href = 'https://austinblundell.github.io/orono-skatepark-3d/scan.html?id=' + s.id;
      link.target = '_blank'; link.rel = 'noopener'; link.textContent = 'Open 3D scan';
      const tools = document.createElement('div'); tools.className = 'tools';
      for (const [action, label] of s.hidden ? [['restore', 'Restore'], ['delete', 'Delete']] : [['hide', 'Hide'], ['delete', 'Delete']]) {
        const b = document.createElement('button'); b.textContent = label; if (action === 'restore') b.className = 'keep';
        b.onclick = async () => {
          if (action === 'delete' && !confirm('Delete "' + s.name + '" and free its storage?')) return;
          const r = await fetch('/review/scans/decision', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: s.id, action})});
          $('status').textContent = r.ok ? 'Saved.' : 'Could not save.';
          load();
        };
        tools.append(b);
      }
      body.append(h, p, link, tools);
      a.append(img, body);
      return a;
    }));
  }
  load();
})();`;
