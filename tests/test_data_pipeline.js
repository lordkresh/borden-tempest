import {
  assert,
  assertEqual,
  assertClose,
  assertNoNaNDeep,
  describe,
  test,
  withMockFetch
} from './test_framework.js';
import * as weatherApi from '../js/weatherApi.js';
import * as analyzers from '../js/analyzers.js';
import { updater } from '../js/updater.js';

// Valid minimal 1x1 PNG bytes (67 bytes)
const VALID_PNG_BYTES = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
);

// Minimal valid GZIP header + body (> 18 bytes)
const VALID_GZIP_BYTES = new Uint8Array([
  0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x03, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00
]);

// Genuine ICD 2620001 NEXRAD Level-III binary frame (WMO SDUS header + 18-byte MHB + PDB divider -1 + body)
function buildValidNexradLevel3(msgCode = 153, bodyLen = 128) {
  const header = new TextEncoder().encode('SDUS54 KGWX 232200\r\r\nN0BGWX\r\r\n');
  const msgLen = 18 + 102 + bodyLen; // MHB (18) + PDB (102) + symbology body
  const buf = new Uint8Array(header.length + msgLen);
  buf.set(header, 0);
  const view = new DataView(buf.buffer);
  const off = header.length;
  view.setUint16(off, msgCode, false);         // Message Code 153 = Super-Res Base Refl N0B
  view.setUint32(off + 8, msgLen, false);      // Message Length
  view.setInt16(off + 18, -1, false);          // Product Description Block divider (-1)
  return buf;
}

const VALID_NEXRAD_L3_BYTES = buildValidNexradLevel3(153, 128);
const VALID_NEXRAD_L2_BYTES = new TextEncoder().encode('AR2V0006.480\x00\x00\x00\x00KGWX' + 'A'.repeat(32));

function jsonResponse(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
}

function binaryResponse(bytes, status = 200, contentType = 'image/png') {
  return new Response(bytes, {
    status,
    headers: { 'Content-Type': contentType }
  });
}

describe('Data Pipeline & Network Resilience (@data-auditor)', () => {
  test('Exports required staleness, UTC/Central time, and binary radar helpers', () => {
    assertEqual(weatherApi.STALE_THRESHOLD_MS, 15 * 60 * 1000, 'STALE_THRESHOLD_MS must be 15 minutes');
    assertEqual(typeof weatherApi.parseUtcTimestampMs, 'function', 'parseUtcTimestampMs must be exported');
    assertEqual(typeof weatherApi.formatCentralTime, 'function', 'formatCentralTime must be exported');
    assertEqual(typeof weatherApi.evaluateDataStaleness, 'function', 'evaluateDataStaleness must be exported');
    assertEqual(typeof weatherApi.validateRadarBinaryFrame, 'function', 'validateRadarBinaryFrame must be exported');
    assertEqual(typeof weatherApi.fetchRadarBinaryFrame, 'function', 'fetchRadarBinaryFrame must be exported');
  });

  test('parseUtcTimestampMs parses UTC ISO, offset ISO, naive ISO as UTC, and epoch ms safely', () => {
    const parse = weatherApi.parseUtcTimestampMs;
    const expected = Date.UTC(2026, 10, 23, 22, 15, 0); // 2026-11-23T22:15:00Z
    assertEqual(parse('2026-11-23T22:15:00Z'), expected, 'UTC Z ISO');
    assertEqual(parse('2026-11-23T22:15Z'), expected, 'UTC Z short ISO');
    assertEqual(parse('2026-11-23T16:15:00-06:00'), expected, 'Offset -06:00 ISO');
    assertEqual(parse('2026-11-23T22:15:00'), expected, 'Naive ISO must default strictly to UTC');
    assertEqual(parse('2026-11-23T22:15'), expected, 'Naive short ISO must default strictly to UTC');
    assertEqual(parse(expected), expected, 'Numeric epoch ms');
    assertEqual(parse(new Date(expected)), expected, 'Date instance');
    assertEqual(parse(null), null, 'null returns null');
    assertEqual(parse('not-a-timestamp'), null, 'garbage returns null');
    assertEqual(parse(NaN), null, 'NaN returns null');
  });

  test('formatCentralTime strictly converts UTC to America/Chicago (CST & CDT) regardless of host TZ', () => {
    const fmt = weatherApi.formatCentralTime;
    // Winter (CST = UTC-6): 2026-01-15T20:30:00Z -> 2:30 PM CST
    const winterMs = Date.UTC(2026, 0, 15, 20, 30, 0);
    const winterStr = fmt(winterMs, 'America/Chicago');
    assert(typeof winterStr === 'string' && winterStr.length > 0, 'winter formatted string non-empty');
    assert(winterStr.includes('2:30') && winterStr.toUpperCase().includes('PM'), `Expected 2:30 PM in America/Chicago CST, got "${winterStr}"`);

    // Summer (CDT = UTC-5): 2026-07-15T20:30:00Z -> 3:30 PM CDT
    const summerMs = Date.UTC(2026, 6, 15, 20, 30, 0);
    const summerStr = fmt(summerMs, 'America/Chicago');
    assert(summerStr.includes('3:30') && summerStr.toUpperCase().includes('PM'), `Expected 3:30 PM in America/Chicago CDT, got "${summerStr}"`);

    // Midnight UTC rollover to previous day evening in Chicago (02:05Z -> 8:05 PM CST)
    const midnightRollover = Date.UTC(2026, 0, 16, 2, 5, 0);
    const rollStr = fmt(midnightRollover, 'America/Chicago');
    assert(rollStr.includes('8:05') && rollStr.toUpperCase().includes('PM'), `Expected 8:05 PM CST rollover, got "${rollStr}"`);
  });

  test('evaluateDataStaleness enforces hard >15-minute threshold on radar frames & Open-Meteo', () => {
    const evalStale = weatherApi.evaluateDataStaleness;
    const nowMs = Date.UTC(2026, 10, 23, 22, 30, 0);

    // 1. Fresh (< 15m): 14m 59s old -> NOT stale
    const freshRes = evalStale({
      radarFrames: [{ timestampMs: nowMs - (14 * 60 + 59) * 1000, timestamp: new Date(nowMs - (14 * 60 + 59) * 1000) }],
      openMeteo: { current: { time: new Date(nowMs - 5 * 60 * 1000).toISOString() }, _meta: { fetchedAtMs: nowMs - 2 * 60 * 1000, latestModelTimeMs: nowMs - 5 * 60 * 1000 } },
      nowMs
    });
    assertEqual(freshRes.isStale, false, 'Fresh data (<15m) must NOT be stale');
    assert(Array.isArray(freshRes.staleSources) && freshRes.staleSources.length === 0, 'Fresh staleSources must be empty');

    // 2. Stale Radar (> 15m): 16m old radar, fresh Open-Meteo -> MUST be stale
    const staleRadar = evalStale({
      radarFrames: [
        { timestampMs: nowMs - 36 * 60 * 1000, timestamp: new Date(nowMs - 36 * 60 * 1000) },
        { timestampMs: nowMs - 16 * 60 * 1000, timestamp: new Date(nowMs - 16 * 60 * 1000) }
      ],
      openMeteo: { current: { time: new Date(nowMs - 3 * 60 * 1000).toISOString() }, _meta: { fetchedAtMs: nowMs - 60 * 1000, latestModelTimeMs: nowMs - 3 * 60 * 1000 } },
      nowMs
    });
    assertEqual(staleRadar.isStale, true, 'Radar >15m MUST trigger isStale=true');
    assert(staleRadar.staleSources.length >= 1, 'staleSources must list radar');
    assert(typeof staleRadar.summary === 'string' && staleRadar.summary.length > 0, 'summary must be descriptive');

    // 3. Stale Open-Meteo (> 15m): fresh radar, 20m old Open-Meteo -> MUST be stale
    const staleOm = evalStale({
      radarFrames: [{ timestampMs: nowMs - 2 * 60 * 1000, timestamp: new Date(nowMs - 2 * 60 * 1000) }],
      openMeteo: { current: { time: new Date(nowMs - 20 * 60 * 1000).toISOString() }, _meta: { fetchedAtMs: nowMs - 20 * 60 * 1000, latestModelTimeMs: nowMs - 20 * 60 * 1000 } },
      nowMs
    });
    assertEqual(staleOm.isStale, true, 'Open-Meteo >15m MUST trigger isStale=true');
    assert(staleOm.staleSources.length >= 1, 'staleSources must list Open-Meteo');

    // 4. Exact boundary: 15m + 1ms -> stale
    const edgeStale = evalStale({
      radarFrames: [{ timestampMs: nowMs - (15 * 60 * 1000 + 1), timestamp: new Date(nowMs - (15 * 60 * 1000 + 1)) }],
      openMeteo: { current: { time: new Date(nowMs - 1000).toISOString() }, _meta: { fetchedAtMs: nowMs - 1000, latestModelTimeMs: nowMs - 1000 } },
      nowMs
    });
    assertEqual(edgeStale.isStale, true, '15m + 1ms must be strictly > 15m stale');

    // 5. Empty / null inputs must never throw or return NaN
    const emptyRes = evalStale({ nowMs });
    assertNoNaNDeep(emptyRes, 'evaluateDataStaleness empty');
  });

  test('validateRadarBinaryFrame accepts valid PNG/GZIP/NEXRAD L3 and rejects truncated/corrupted frames', () => {
    const validate = weatherApi.validateRadarBinaryFrame;

    // Valid frames
    const pngOk = validate(VALID_PNG_BYTES.buffer, 'image/png');
    assertEqual(pngOk.valid, true, `Valid PNG should pass: ${JSON.stringify(pngOk)}`);

    const gzOk = validate(VALID_GZIP_BYTES.buffer, 'application/gzip');
    assertEqual(gzOk.valid, true, `Valid GZIP should pass: ${JSON.stringify(gzOk)}`);

    const l3Ok = validate(VALID_NEXRAD_L3_BYTES.buffer, 'application/octet-stream');
    assertEqual(l3Ok.valid, true, `Valid NEXRAD Level-III should pass: ${JSON.stringify(l3Ok)}`);

    const l2Ok = validate(VALID_NEXRAD_L2_BYTES.buffer, 'application/octet-stream');
    assertEqual(l2Ok.valid, true, `Valid NEXRAD Level-II should pass: ${JSON.stringify(l2Ok)}`);

    // Truncated NEXRAD Level-III (declared msgLen larger than received bytes) must be rejected
    const truncL3 = VALID_NEXRAD_L3_BYTES.slice(0, 64);
    assertEqual(validate(truncL3.buffer, 'application/octet-stream').valid, false, 'Truncated NEXRAD Level-III must be rejected');

    // Corrupted NEXRAD Level-III PDB divider must be rejected
    const badPdbL3 = new Uint8Array(VALID_NEXRAD_L3_BYTES);
    const hdrLen = new TextEncoder().encode('SDUS54 KGWX 232200\r\r\nN0BGWX\r\r\n').length;
    new DataView(badPdbL3.buffer).setInt16(hdrLen + 18, 42, false);
    assertEqual(validate(badPdbL3.buffer, 'application/octet-stream').valid, false, 'Bad NEXRAD PDB divider must be rejected');

    // Invalid / corrupted / truncated frames
    const emptyRes = validate(new ArrayBuffer(0), 'image/png');
    assertEqual(emptyRes.valid, false, 'Empty 0-byte buffer must be rejected');

    const truncatedPng = VALID_PNG_BYTES.slice(0, 20); // valid PNG header, missing IEND
    const truncRes = validate(truncatedPng.buffer, 'image/png');
    assertEqual(truncRes.valid, false, 'Truncated PNG missing IEND must be rejected');

    const htmlAsPng = new TextEncoder().encode('<html><body>503 Service Unavailable</body></html>');
    const htmlRes = validate(htmlAsPng.buffer, 'image/png');
    assertEqual(htmlRes.valid, false, 'HTML error page disguised as image/png must be rejected');

    const badMagic = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03]);
    const badRes = validate(badMagic.buffer, 'application/octet-stream');
    assertEqual(badRes.valid, false, 'Corrupt random 8-byte binary must be rejected');
  });

  test('fetchRadarBinaryFrame fast-fails on 404 & CORS, retries bounded on 503, rejects truncated binary, and aborts on timeout', async () => {
    const fetchBin = weatherApi.fetchRadarBinaryFrame;

    // 1. 404 fails fast (1 attempt only, NO retry storm)
    let attempts404 = 0;
    await withMockFetch(async () => {
      attempts404 += 1;
      return new Response('Not Found', { status: 404 });
    }, async () => {
      const res = await fetchBin('https://unidata-nexrad-level3.s3.amazonaws.com/missing.bin', { maxRetries: 3, retryBaseDelayMs: 5 });
      assertEqual(res.ok, false, '404 must return ok:false');
      assertEqual(attempts404, 1, `404 must fail fast on 1 attempt, got ${attempts404}`);
    });

    // 2. 503 retries bounded with backoff and succeeds when 3rd attempt returns valid PNG
    let attempts503 = 0;
    const timestamps503 = [];
    await withMockFetch(async () => {
      attempts503 += 1;
      timestamps503.push(performance.now());
      if (attempts503 < 3) return new Response('Busy', { status: 503 });
      return binaryResponse(VALID_PNG_BYTES, 200, 'image/png');
    }, async () => {
      const res = await fetchBin('https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/test.png', { maxRetries: 3, retryBaseDelayMs: 15 });
      assertEqual(res.ok, true, `Should succeed on 3rd attempt after 503s: ${JSON.stringify(res)}`);
      assertEqual(attempts503, 3, 'Should make exactly 3 attempts');
      assert(timestamps503[2] - timestamps503[0] >= 15, 'Backoff delay should occur between retries');
    });

    // 3. Persistent 503 stops after bounded retries without throwing unhandled rejection
    let attemptsPersist = 0;
    await withMockFetch(async () => {
      attemptsPersist += 1;
      return new Response('Service Unavailable', { status: 503 });
    }, async () => {
      const res = await fetchBin('https://unidata-nexrad-level3.s3.amazonaws.com/down.bin', { maxRetries: 2, retryBaseDelayMs: 5 });
      assertEqual(res.ok, false, 'Persistent 503 must return ok:false');
      assert(attemptsPersist <= 3, `Retries must be bounded (<=3), got ${attemptsPersist}`);
    });

    // 4. CORS / network drop (TypeError: Failed to fetch) degrades cleanly
    await withMockFetch(async () => {
      throw new TypeError('Failed to fetch');
    }, async () => {
      const res = await fetchBin('https://unidata-nexrad-level3.s3.amazonaws.com/cors.bin', { maxRetries: 1, retryBaseDelayMs: 5 });
      assertEqual(res.ok, false, 'Network/CORS drop must degrade cleanly with ok:false');
    });

    // 5. Truncated binary frame rejected cleanly
    await withMockFetch(async () => {
      return binaryResponse(VALID_PNG_BYTES.slice(0, 16), 200, 'image/png');
    }, async () => {
      const res = await fetchBin('https://mesonet.agron.iastate.edu/cache/tile.py/trunc.png', { maxRetries: 1, retryBaseDelayMs: 5 });
      assertEqual(res.ok, false, 'Truncated PNG must return ok:false');
    });

    // 6. Timeout abort triggers AbortController cleanly
    await withMockFetch(async (_url, init) => {
      return new Promise((_resolve, reject) => {
        if (init && init.signal) {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }
      });
    }, async () => {
      const t0 = performance.now();
      const res = await fetchBin('https://unidata-nexrad-level3.s3.amazonaws.com/hang.bin', { timeoutMs: 40, maxRetries: 0 });
      const elapsed = performance.now() - t0;
      assertEqual(res.ok, false, 'Timed-out fetch must return ok:false');
      assert(elapsed < 1000, `Timeout should abort promptly, took ${elapsed}ms`);
    });

    // 7. Content-Length truncation mismatch rejected cleanly & fallbackUrl recovery works
    await withMockFetch(async (url) => {
      if (url.includes('primary.png')) {
        return new Response(VALID_PNG_BYTES.slice(0, 20), {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Content-Length': '67' }
        });
      }
      return binaryResponse(VALID_PNG_BYTES, 200, 'image/png');
    }, async () => {
      const res = await fetchBin('https://unidata-nexrad-level3.s3.amazonaws.com/primary.png', {
        maxRetries: 0,
        fallbackUrl: 'https://mesonet.agron.iastate.edu/cache/tile.py/fallback.png'
      });
      assertEqual(res.ok, true, 'Fallback URL should recover when primary returns truncated Content-Length');
      assertEqual(res.usedFallback, true, 'usedFallback should be true');
    });
  });

  test('Public fetchers attach _meta timestamps, do not poison TTL cache on error, and have zero unhandled rejections offline', async () => {
    // 1. Offline / mid-fetch drop: fetchIemStormIntel & fetchNwsAlerts & buildRadarFrames degrade cleanly
    await withMockFetch(async () => {
      throw new TypeError('Network dropped mid-fetch');
    }, async () => {
      const intel = await weatherApi.fetchIemStormIntel(1, { force: true });
      assert(intel && intel.stormCellsGeoJson && Array.isArray(intel.stormCellsGeoJson.features), 'IEM intel fallback valid');

      const alerts = await weatherApi.fetchNwsAlerts(34.6581, -88.5667, 'MS');
      assert(alerts && Array.isArray(alerts.localFeatures) && Array.isArray(alerts.regionalFeatures), 'NWS alerts fallback valid');

      const frames = await weatherApi.buildRadarFrames('N0B', 'KGWX');
      assert(Array.isArray(frames) && frames.length >= 1, 'Radar frames fallback returns at least 1 frame');
    });

    // 2. Cache non-poisoning: first call fails 503, second call succeeds 200
    let spcCalls = 0;
    await withMockFetch(async () => {
      spcCalls += 1;
      if (spcCalls <= 4) return new Response('503', { status: 503 });
      return jsonResponse({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { LABEL: 'SLGT' } }] });
    }, async () => {
      const first = await weatherApi.fetchSpcOverlayLayer(3, true);
      assertEqual(first.features.length, 0, 'Failed SPC fetch falls back to empty FC');
      // Now next call (even without force!) must NOT be stuck with a poisoned cached error
      const second = await weatherApi.fetchSpcOverlayLayer(3, false);
      assertEqual(second.features.length, 1, 'Subsequent fetch must succeed because failed call did not poison TTL cache');
    });

    // 3. fetchOpenMeteo & buildRadarFrames attach _meta / timestampMs
    const nowIso = new Date().toISOString();
    await withMockFetch(async (url) => {
      if (url.includes('open-meteo.com')) {
        return jsonResponse({
          current: { time: nowIso, temperature_2m: 72 },
          hourly: { time: [nowIso], temperature_2m: [72] }
        });
      }
      if (url.includes('radar.py')) {
        return jsonResponse({ scans: [{ ts: nowIso.slice(0, 16) + 'Z' }] });
      }
      return jsonResponse({});
    }, async () => {
      const om = await weatherApi.fetchOpenMeteo(34.6581, -88.5667);
      assert(om && om._meta && typeof om._meta.fetchedAtMs === 'number', 'fetchOpenMeteo must attach _meta.fetchedAtMs');

      const frames = await weatherApi.buildRadarFrames('N0B', 'KGWX');
      assert(frames.length > 0, 'buildRadarFrames returned frames');
      assert(frames[0].timestamp instanceof Date || typeof frames[0].timestampMs === 'number', 'Radar frame has normalized timestamp');
    });
  });

  test('updater.checkForUpdates handles 503, network errors, and timeouts gracefully without throwing', async () => {
    await withMockFetch(async () => {
      return new Response('Service Unavailable', { status: 503 });
    }, async () => {
      const r = await updater.checkForUpdates(true);
      assertEqual(r.status, 'ERROR', '503 update check must return ERROR cleanly');
    });

    await withMockFetch(async () => {
      throw new TypeError('Offline');
    }, async () => {
      const r = await updater.checkForUpdates(true);
      assertEqual(r.status, 'ERROR', 'Offline update check must return ERROR cleanly');
    });
  });

  test('Regressions for @data-auditor #31 fixes: undefined-id alerts, compact IEM UTC, utc_offset_seconds, omitted siteId fallback', async () => {
    // 1. Compact 12-digit IEM UTC timestamp
    assertEqual(weatherApi.parseUtcTimestampMs('202611232215'), Date.UTC(2026, 10, 23, 22, 15, 0), '12-digit compact UTC');

    // 2. Alert dedupe must NOT drop multiple alerts missing id
    await withMockFetch(async (url) => {
      if (url.includes('area=MS')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { event: 'Wind Advisory', sent: '2026-11-23T22:00:00Z' } },
            { type: 'Feature', properties: { event: 'Flood Advisory', sent: '2026-11-23T22:05:00Z' } }
          ]
        });
      }
      return jsonResponse({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { event: 'Freeze Watch', sent: '2026-11-23T22:00:00Z' } }] });
    }, async () => {
      const res = await weatherApi.fetchNwsAlerts(34.6581, -88.5667, 'MS');
      assertEqual(res.regionalFeatures.length, 3, 'Alerts without id must NOT collide on undefined in dedupe Set');
    });

    // 3. Open-Meteo utc_offset_seconds normalization (-21600 = CST UTC-6) -> 16:00 local = 22:00Z
    await withMockFetch(async () => {
      return jsonResponse({
        utc_offset_seconds: -21600,
        current: { time: '2026-11-23T16:00', temperature_2m: 70 },
        hourly: { time: ['2026-11-23T16:00'], temperature_2m: [70] }
      });
    }, async () => {
      const om = await weatherApi.fetchOpenMeteo(34.6581, -88.5667);
      assertEqual(om.current.time, '2026-11-23T22:00:00.000Z', 'Open-Meteo naive local time normalized to UTC via utc_offset_seconds');
      assertEqual(om._meta.latestModelTimeMs, Date.UTC(2026, 10, 23, 22, 0, 0), 'latestModelTimeMs matches normalized UTC');
    });

    // 4. buildRadarFrames with omitted siteId uses normalized rawSite ('KGWX'), never 'undefined'
    await withMockFetch(async () => new Response('503', { status: 503 }), async () => {
      const frames = await weatherApi.buildRadarFrames('N0B', undefined, { maxRetries: 0 });
      assert(!frames[0].label.includes('undefined'), `Radar frame label must not contain 'undefined': ${frames[0].label}`);
      assert(frames[0].label.includes('KGWX'), `Radar frame label should default to KGWX: ${frames[0].label}`);
    });
  });

  test('Regressions for #35: fetchNwsAfd 64-entry cache cap & fetchIemStormIntel expired wpc_ero eviction', async () => {
    weatherApi.clearWeatherApiCache();

    // 1. fetchNwsAfd respects 64-entry cache cap & degrades cleanly on malformed payloads
    const fetchCounts = new Map();
    await withMockFetch(async (url) => {
      if (url.includes('/locations/BAD')) {
        return jsonResponse({ unexpected: true });
      }
      const locMatch = url.match(/\/locations\/(CWA\d+)/);
      if (locMatch) {
        const key = locMatch[1];
        fetchCounts.set(key, (fetchCounts.get(key) || 0) + 1);
        return jsonResponse({ '@graph': [{ id: `prod_${key}` }] });
      }
      if (url.includes('/products/prod_')) {
        return jsonResponse({
          issuanceTime: '2026-11-23T22:00:00Z',
          issuingOffice: 'NWS Test',
          productText: '.SYNOPSIS...\nTest AFD text.'
        });
      }
      return jsonResponse({});
    }, async () => {
      // Malformed/missing AFD returns null cleanly
      const bad = await weatherApi.fetchNwsAfd('BAD', false, { maxRetries: 0 });
      assertEqual(bad, null, 'Malformed AFD list must return null cleanly');

      // Populate 66 distinct CWAs (exceeds 64-entry cap -> oldest CWA00 must be evicted)
      for (let i = 0; i < 66; i++) {
        const cwa = `CWA${String(i).padStart(2, '0')}`;
        const res = await weatherApi.fetchNwsAfd(cwa, false, { maxRetries: 0 });
        assert(res && res.fullText.includes('Test AFD'), `AFD ${cwa} fetched`);
      }
      assertEqual(fetchCounts.get('CWA00'), 1, 'CWA00 fetched once initially');
      assertEqual(fetchCounts.get('CWA65'), 1, 'CWA65 fetched once initially');

      // Re-fetching newest CWA65 should hit cache (still 1 fetch)
      await weatherApi.fetchNwsAfd('CWA65', false, { maxRetries: 0 });
      assertEqual(fetchCounts.get('CWA65'), 1, 'Newest CWA65 should remain cached');

      // Re-fetching oldest CWA00 MUST refetch because 64-entry cap evicted it!
      await weatherApi.fetchNwsAfd('CWA00', false, { maxRetries: 0 });
      assertEqual(fetchCounts.get('CWA00'), 2, 'Oldest CWA00 must have been evicted by 64-entry cache cap');
    });

    // 2. fetchIemStormIntel does NOT reuse an expired wpc_ero cache entry
    weatherApi.clearWeatherApiCache();
    let wpcFetchCount = 0;
    await withMockFetch(async (url) => {
      if (url.includes('wpc_precip_hazards')) {
        wpcFetchCount += 1;
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: { OUTLOOK: wpcFetchCount === 1 ? 'SLGT' : 'ENH' }, geometry: null }]
        });
      }
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    }, async () => {
      const initial = await weatherApi.fetchIemStormIntel(1, { includeFlood: true, force: true, maxRetries: 0 });
      assertEqual(initial.wpcFloodGeoJson.features.length, 1, 'Initial WPC flood loaded');
      assertEqual(wpcFetchCount, 1, 'WPC fetched once');

      // Within TTL: includeFlood=false reuses valid cached wpc_ero
      const cached = await weatherApi.fetchIemStormIntel(1, { includeFlood: false, maxRetries: 0 });
      assertEqual(cached.wpcFloodGeoJson.features[0]?.properties?.OUTLOOK, 'SLGT', 'Fresh cached wpc_ero reused');

      // Advance Date.now() past 15-minute TTL -> MUST NOT reuse expired wpc_ero!
      const origNow = Date.now;
      const futureMs = origNow() + 16 * 60 * 1000;
      Date.now = () => futureMs;
      try {
        const afterExpiryNoFetch = await weatherApi.fetchIemStormIntel(1, { includeFlood: false, maxRetries: 0 });
        assertEqual(afterExpiryNoFetch.wpcFloodGeoJson.features.length, 0, 'Expired wpc_ero must NOT be reused when includeFlood=false');

        const afterExpiryRefetch = await weatherApi.fetchIemStormIntel(1, { includeFlood: true, maxRetries: 0 });
        assertEqual(wpcFetchCount, 2, 'Expired wpc_ero must re-fetch when includeFlood=true');
        assertEqual(afterExpiryRefetch.wpcFloodGeoJson.features[0]?.properties?.OUTLOOK, 'ENH', 'Refetched fresh WPC payload returned');
      } finally {
        Date.now = origNow;
      }
    });
  });

  test('Regressions for #35: updater.js malformed schema, stalled timeout & idempotent init() listener guard', async () => {
    // 1. Non-JSON / HTML response rejected cleanly
    await withMockFetch(async () => {
      return new Response('<html>502 Bad Gateway</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    }, async () => {
      const r = await updater.checkForUpdates(true, { force: true, maxRetries: 0 });
      assertEqual(r.status, 'ERROR', 'Non-JSON manifest must return ERROR');
      assertEqual(r.errorCode, 'INVALID_JSON', `Expected INVALID_JSON, got ${r.errorCode}`);
    });

    // 2. JSON missing numeric versionCode rejected cleanly
    await withMockFetch(async () => {
      return jsonResponse({ versionName: '2.0.0' });
    }, async () => {
      const r = await updater.checkForUpdates(true, { force: true, maxRetries: 0 });
      assertEqual(r.status, 'ERROR', 'Missing versionCode must return ERROR');
      assertEqual(r.errorCode, 'INVALID_MANIFEST', `Expected INVALID_MANIFEST, got ${r.errorCode}`);
    });

    // 3. Stalled fetch aborts cleanly on timeout without throwing
    await withMockFetch(async (_url, init) => {
      return new Promise((_resolve, reject) => {
        if (init && init.signal) {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }
      });
    }, async () => {
      const t0 = performance.now();
      const r = await updater.checkForUpdates(true, { force: true, timeoutMs: 40, maxRetries: 0 });
      const elapsed = performance.now() - t0;
      assertEqual(r.status, 'ERROR', 'Stalled manifest fetch must return ERROR');
      assertEqual(r.errorCode, 'TIMEOUT', `Expected TIMEOUT, got ${r.errorCode}`);
      assert(elapsed < 800, `Timeout should abort promptly, took ${elapsed}ms`);
    });

    // 4. Calling updater.init() multiple times MUST NOT stack duplicate updatefound listeners
    let registerCalls = 0;
    let updateFoundListeners = 0;
    const fakeReg = {
      installing: null,
      waiting: null,
      update: async () => {},
      addEventListener: (ev, _fn) => {
        if (ev === 'updatefound') updateFoundListeners += 1;
      }
    };
    const origSwDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        register: async () => {
          registerCalls += 1;
          return fakeReg;
        }
      }
    });
    try {
      await withMockFetch(async () => jsonResponse({ versionCode: 20, versionName: '1.9.0' }), async () => {
        await updater.init(() => {});
        await updater.init(() => {});
        await updater.init(() => {});
      });
      assertEqual(registerCalls, 1, `updater.init() called 3x must register SW only once, got ${registerCalls}`);
      assertEqual(updateFoundListeners, 1, `updater.init() called 3x must attach updatefound listener only once, got ${updateFoundListeners}`);
    } finally {
      if (origSwDesc) {
        Object.defineProperty(navigator, 'serviceWorker', origSwDesc);
      } else {
        delete navigator.serviceWorker;
      }
    }
  });

  test('Regressions for @ios-pwa-auditor #41-2: NWS cached-points offline throw, IEM null cellsFetchedAtMs, NEXRAD msgLen<18, PNG missing IDAT, Central hour helpers', async () => {
    // 1. NEXRAD Level-III with msgLen === 0 or < 18 must be rejected
    const zeroLenL3 = new Uint8Array(VALID_NEXRAD_L3_BYTES);
    const hdrLen = new TextEncoder().encode('SDUS54 KGWX 232200\r\r\nN0BGWX\r\r\n').length;
    new DataView(zeroLenL3.buffer).setUint32(hdrLen + 8, 0, false);
    assertEqual(weatherApi.validateRadarBinaryFrame(zeroLenL3.buffer, 'application/octet-stream').valid, false, 'NEXRAD Level-III msgLen=0 must be rejected');

    const shortLenL3 = new Uint8Array(VALID_NEXRAD_L3_BYTES);
    new DataView(shortLenL3.buffer).setUint32(hdrLen + 8, 12, false);
    assertEqual(weatherApi.validateRadarBinaryFrame(shortLenL3.buffer, 'application/octet-stream').valid, false, 'NEXRAD Level-III msgLen=12 (<18) must be rejected');

    // 2. PNG with signature + IHDR + IEND but missing IDAT chunk must be rejected
    const pngNoIdat = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR len=13
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00,
      0x1f, 0x15, 0xc4, 0x89,                         // IHDR CRC
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, // IEND len=0
      0xae, 0x42, 0x60, 0x82                          // IEND CRC
    ]);
    assertEqual(weatherApi.validateRadarBinaryFrame(pngNoIdat.buffer, 'image/png').valid, false, 'PNG missing IDAT chunk must be rejected');

    // 3. formatCentralHour & getCentralHour24 ignore Pacific/Honolulu host TZ
    assertEqual(typeof weatherApi.formatCentralHour, 'function', 'formatCentralHour exported');
    assertEqual(typeof weatherApi.getCentralHour24, 'function', 'getCentralHour24 exported');
    // 2026-01-15T01:00:00Z = 7:00 PM CST (hour 19)
    assertEqual(weatherApi.getCentralHour24(Date.UTC(2026, 0, 15, 1, 0, 0), 'America/Chicago'), 19, '01:00Z winter -> 19 in Chicago');
    // 2026-07-15T01:00:00Z = 8:00 PM CDT (hour 20)
    assertEqual(weatherApi.getCentralHour24(Date.UTC(2026, 6, 15, 1, 0, 0), 'America/Chicago'), 20, '01:00Z summer -> 20 in Chicago');
    const hrStr = weatherApi.formatCentralHour(Date.UTC(2026, 0, 15, 1, 0, 0), 'America/Chicago');
    assert(hrStr.includes('7') && hrStr.toUpperCase().includes('PM'), `Expected 7 PM CST, got ${hrStr}`);

    // 4. fetchNwsPointBundle: cached /points/ + all live forecast/hourly/obs failing offline MUST throw NWS_OFFLINE
    weatherApi.clearWeatherApiCache();
    let offlineMode = false;
    await withMockFetch(async (url) => {
      if (offlineMode) throw new TypeError('Offline');
      if (url.includes('/points/')) {
        return jsonResponse({
          properties: {
            cwa: 'MEG',
            radarStation: 'KGWX',
            forecast: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast',
            forecastHourly: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast/hourly',
            observationStations: 'https://api.weather.gov/gridpoints/MEG/88,41/stations',
            relativeLocation: { properties: { city: 'Booneville', state: 'MS' } }
          }
        });
      }
      if (url.endsWith('/forecast') || url.endsWith('/forecast/hourly')) {
        return jsonResponse({ properties: { periods: [{ temperature: 72 }] } });
      }
      if (url.endsWith('/stations')) {
        return jsonResponse({ features: [{ properties: { stationIdentifier: 'KTUP' } }] });
      }
      return jsonResponse({ properties: { timestamp: new Date().toISOString(), temperature: { value: 22, unitCode: 'wmoUnit:degC' } } });
    }, async () => {
      // Warm 6h /points/ cache first
      const warm = await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, { maxRetries: 0 });
      assertEqual(warm.cwa, 'MEG', 'Initial NWS point bundle succeeded');

      // Now go completely offline -> /points/ hits 6h cache, but live forecast/hourly/obs all fail -> MUST throw!
      offlineMode = true;
      let threwOffline = false;
      try {
        await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, { maxRetries: 0 });
      } catch (err) {
        threwOffline = err && (err.code === 'NWS_OFFLINE' || String(err.message).toLowerCase().includes('offline'));
      }
      assertEqual(threwOffline, true, 'Cached /points/ with zero live NWS fetches must throw NWS_OFFLINE');
    });

    // 5. fetchIemStormIntel offline: _meta.fetchedAtMs must be null (NOT fabricated Date.now()) and anyCoreFeedSucceeded=false
    weatherApi.clearWeatherApiCache();
    await withMockFetch(async () => {
      throw new TypeError('Offline');
    }, async () => {
      const intel = await weatherApi.fetchIemStormIntel(1, { force: true, maxRetries: 0 });
      assertEqual(intel._meta.fetchedAtMs, null, 'Failed nexrad_attr.geojson must set _meta.fetchedAtMs=null');
      assertEqual(intel._meta.anyCoreFeedSucceeded, false, 'Failed IEM storm intel must set anyCoreFeedSucceeded=false');
      assert(Array.isArray(intel._meta.succeededFeeds) && intel._meta.succeededFeeds.length === 0, 'Failed IEM storm intel must have empty succeededFeeds');
    });
  });

  test('Regressions for @ios-pwa-auditor #41-4: updater Retry-After support & already-waiting SW surfaced on relaunch', async () => {
    // 1. Retry-After header honored on 503 before recovering on 2nd attempt
    let tries = 0;
    const t0 = performance.now();
    await withMockFetch(async () => {
      tries += 1;
      if (tries === 1) {
        return new Response('Busy', { status: 503, headers: { 'Retry-After': '0' } });
      }
      return jsonResponse({ versionCode: 20, versionName: '1.9.0', publishedAt: '2026-12-11T00:55:00Z' });
    }, async () => {
      const r = await updater.checkForUpdates(true, { force: true, maxRetries: 2, retryBaseDelayMs: 5 });
      assertEqual(r.status, 'UP_TO_DATE', 'Should recover after 503 with Retry-After');
      assertEqual(tries, 2, 'Should make exactly 2 attempts');
      assert(performance.now() - t0 < 2000, 'Retry-After: 0 completes promptly');
    });

    // 2. Fresh init() with an already-waiting SW surfaces update immediately even when version.json is offline!
    const prevInited = updater._initialized;
    const prevReg = updater.registration;
    const prevAvail = updater.updateAvailable;
    const prevCb = updater.onUpdateFound;
    const prevManifest = updater.remoteManifest;
    const origSwDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker');
    let notifiedWaiting = 0;
    const fakeWaitingReg = {
      installing: null,
      waiting: { postMessage: () => {} },
      update: async () => {},
      addEventListener: () => {}
    };
    updater._initialized = false;
    updater.registration = null;
    updater.updateAvailable = false;
    updater.remoteManifest = null;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: { scriptURL: '/sw.js' },
        register: async () => fakeWaitingReg
      }
    });
    try {
      await withMockFetch(async () => { throw new TypeError('Offline'); }, async () => {
        await updater.init(() => { notifiedWaiting += 1; });
      });
      assertEqual(updater.updateAvailable, true, 'Already-waiting SW must set updateAvailable=true even offline');
      assert(notifiedWaiting >= 1, 'Already-waiting SW must trigger onUpdateFound callback immediately on relaunch');
    } finally {
      updater._initialized = prevInited;
      updater.registration = prevReg;
      updater.updateAvailable = prevAvail;
      updater.onUpdateFound = prevCb;
      updater.remoteManifest = prevManifest;
      if (origSwDesc) {
        Object.defineProperty(navigator, 'serviceWorker', origSwDesc);
      } else {
        delete navigator.serviceWorker;
      }
    }
  });

  test('v1.9.0 OTA Zero-Loop Proof: versionCode 20 (with stale registration.waiting) & 19 return UP_TO_DATE; versionCode 21 returns UPDATE_AVAILABLE; applyUpdateNow waits for installing -> SKIP_WAITING -> controllerchange', async () => {
    const prevInited = updater._initialized;
    const prevReg = updater.registration;
    const prevAvail = updater.updateAvailable;
    const prevCb = updater.onUpdateFound;
    const prevManifest = updater.remoteManifest;
    const origSwDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker');

    const skipMessages = [];
    let notifyCount = 0;
    let lastNotifiedManifest = null;
    const fakeStaleWaitingReg = {
      installing: null,
      waiting: {
        postMessage: (msg) => skipMessages.push(msg)
      },
      update: async () => {},
      addEventListener: () => {}
    };

    updater.registration = fakeStaleWaitingReg;
    updater.updateAvailable = false;
    updater.remoteManifest = null;
    updater.onUpdateFound = (m) => {
      notifyCount += 1;
      lastNotifiedManifest = m;
    };

    try {
      // 1. Same version (versionCode: 20) with non-null stale registration.waiting -> MUST be UP_TO_DATE (zero loop!)
      await withMockFetch(
        async () => jsonResponse({ versionCode: 20, versionName: '1.9.0', publishedAt: '2026-12-11T00:55:00Z' }),
        async () => {
          const r20 = await updater.checkForUpdates(true, { force: true, maxRetries: 0 });
          assertEqual(r20.status, 'UP_TO_DATE', 'versionCode 20 must return UP_TO_DATE even when registration.waiting is non-null');
          assertEqual(updater.updateAvailable, false, 'updateAvailable must stay false for versionCode 20');
          assertEqual(notifyCount, 0, 'onUpdateFound must NOT fire for versionCode 20');
          assert(
            skipMessages.some((m) => m && m.type === 'SKIP_WAITING'),
            'Stale same-version registration.waiting should be quietly activated via SKIP_WAITING'
          );
        }
      );

      // 2. Older version (versionCode: 19) with non-null registration.waiting -> MUST be UP_TO_DATE
      await withMockFetch(
        async () => jsonResponse({ versionCode: 19, versionName: '1.8.4', publishedAt: '2026-12-06T22:00:00Z' }),
        async () => {
          const r19 = await updater.checkForUpdates(true, { force: true, maxRetries: 0 });
          assertEqual(r19.status, 'UP_TO_DATE', 'versionCode 19 must return UP_TO_DATE');
          assertEqual(updater.updateAvailable, false, 'updateAvailable must stay false for versionCode 19');
          assertEqual(notifyCount, 0, 'onUpdateFound must NOT fire for versionCode 19');
        }
      );

      // 3. Newer version (versionCode: 21) -> MUST be UPDATE_AVAILABLE
      await withMockFetch(
        async () => jsonResponse({ versionCode: 21, versionName: '1.9.1', publishedAt: '2026-12-12T12:00:00Z' }),
        async () => {
          const r21 = await updater.checkForUpdates(true, { force: true, maxRetries: 0 });
          assertEqual(r21.status, 'UPDATE_AVAILABLE', 'versionCode 21 must return UPDATE_AVAILABLE');
          assertEqual(updater.updateAvailable, true, 'updateAvailable must become true for versionCode 21');
          assertEqual(notifyCount, 1, 'onUpdateFound must fire once for versionCode 21');
          assertEqual(Number(lastNotifiedManifest?.versionCode), 21, 'onUpdateFound receives versionCode 21 manifest');
        }
      );

      // 4. applyUpdateNow() waits for installing -> installed, posts SKIP_WAITING, awaits controllerchange, reloads cleanly without stacking query params
      const swListeners = new Map();
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: { scriptURL: '/sw.js' },
          addEventListener: (ev, fn) => {
            if (!swListeners.has(ev)) swListeners.set(ev, new Set());
            swListeners.get(ev).add(fn);
          },
          removeEventListener: (ev, fn) => {
            swListeners.get(ev)?.delete(fn);
          }
        }
      });

      const workerListeners = new Set();
      let skipSentOnApply = false;
      let controllerChanged = false;
      const installingWorker = {
        state: 'installing',
        addEventListener: (ev, fn) => { if (ev === 'statechange') workerListeners.add(fn); },
        removeEventListener: (ev, fn) => { if (ev === 'statechange') workerListeners.delete(fn); },
        postMessage: (msg) => {
          if (msg?.type === 'SKIP_WAITING') {
            skipSentOnApply = true;
            setTimeout(() => {
              controllerChanged = true;
              for (const fn of [...(swListeners.get('controllerchange') || [])]) fn();
            }, 15);
          }
        }
      };
      const installingReg = {
        installing: installingWorker,
        waiting: null,
        update: async () => {}
      };
      updater.registration = installingReg;
      setTimeout(() => {
        installingWorker.state = 'installed';
        installingReg.installing = null;
        installingReg.waiting = installingWorker;
        for (const fn of [...workerListeners]) fn();
      }, 25);

      let capturedReloadUrl = null;
      await updater.applyUpdateNow({
        installWaitMs: 500,
        claimWaitMs: 500,
        onReload: (u) => { capturedReloadUrl = u; }
      });

      assertEqual(skipSentOnApply, true, 'applyUpdateNow waited for installed and sent SKIP_WAITING');
      assertEqual(controllerChanged, true, 'applyUpdateNow waited for controllerchange');
      assert(typeof capturedReloadUrl === 'string' && capturedReloadUrl.includes('_upd='), `Clean reload URL has transient _upd param: ${capturedReloadUrl}`);
      const parsedReload = new URL(capturedReloadUrl);
      assertEqual(parsedReload.searchParams.getAll('_upd').length, 1, 'Reload URL never stacks duplicate _upd params');
    } finally {
      updater._initialized = prevInited;
      updater.registration = prevReg;
      updater.updateAvailable = prevAvail;
      updater.onUpdateFound = prevCb;
      updater.remoteManifest = prevManifest;
      if (origSwDesc) {
        Object.defineProperty(navigator, 'serviceWorker', origSwDesc);
      } else {
        delete navigator.serviceWorker;
      }
    }
  });
});

describe('Pro Winter Suite Parity (@ios-winter-audit)', () => {
  test('computeWetBulbF, dynamicSlrForTempF, classifyIceRisk & warm-nose P-type/accretion parity', () => {
    const twDry = analyzers.computeWetBulbF(35, 38);
    assert(twDry < 29 && twDry > 25, `35F @ 38% RH cools wet-bulb <29F (got ${twDry})`);
    const twSat = analyzers.computeWetBulbF(32, 100);
    assertClose(twSat, 32, 0.25, '100% RH wet-bulb equals air temp');

    assertEqual(analyzers.dynamicSlrForTempF(32), 8, '32F -> 8:1 SLR');
    assertEqual(analyzers.dynamicSlrForTempF(28), 10, '28F -> 10:1 SLR');
    assertEqual(analyzers.dynamicSlrForTempF(22), 13, '22F -> 13:1 SLR');
    assertEqual(analyzers.dynamicSlrForTempF(12), 16, '12F -> 16:1 SLR');

    assertEqual(analyzers.classifyIceRisk(0.0).tier, 'NONE', '0.00" -> NONE');
    assertEqual(analyzers.classifyIceRisk(0.04).tier, 'LOW', '0.04" -> LOW');
    assertEqual(analyzers.classifyIceRisk(0.10).tier, 'MODERATE', '0.10" -> MODERATE');
    assertEqual(analyzers.classifyIceRisk(0.25).tier, 'HIGH', '0.25" -> HIGH');
    assertEqual(analyzers.classifyIceRisk(0.50).tier, 'CATASTROPHIC', '0.50" -> CATASTROPHIC');

    assertEqual(analyzers.classifyHourlyPType({
      airTempF: 28.5, wetBulbF: 27.5, temp925F: 30.0, temp850F: 36.0, freezingLevelFt: 2200,
      soil0cmF: 30.5, precipIn: 0.12, snowIn: 0, wmoCode: 66, priorLiquid8hIn: 0
    }), 'FREEZING_RAIN', 'Warm nose >33F + shallow cold layer -> FREEZING_RAIN');

    assertEqual(analyzers.classifyHourlyPType({
      airTempF: 27.0, wetBulbF: 26.0, temp925F: 27.5, temp850F: 36.0, freezingLevelFt: 1800,
      soil0cmF: 29.0, precipIn: 0.12, snowIn: 0, wmoCode: 79, priorLiquid8hIn: 0
    }), 'SLEET', 'Warm nose + deep 925<=29F refreeze -> SLEET');

    assertEqual(analyzers.classifyHourlyPType({
      airTempF: 27.0, wetBulbF: 26.0, temp925F: 24.0, temp850F: 22.0, freezingLevelFt: 0,
      soil0cmF: 28.0, precipIn: 0.10, snowIn: 1.2, wmoCode: 73, priorLiquid8hIn: 0
    }), 'ACCUMULATING_SNOW', 'Sub-freezing column -> ACCUMULATING_SNOW');

    assertEqual(analyzers.classifyHourlyPType({
      airTempF: 29.0, wetBulbF: 28.0, temp925F: 27.0, temp850F: 26.0, freezingLevelFt: 0,
      soil0cmF: 30.0, precipIn: 0.0, snowIn: 0.0, wmoCode: 2, priorLiquid8hIn: 0.18
    }), 'REFREEZE', 'Wet-to-freeze dry hour after 8h liquid -> REFREEZE');

    assertEqual(analyzers.classifyHourlyPType({
      airTempF: 29.0, wetBulbF: 28.0, temp925F: 27.0, temp850F: 26.0, freezingLevelFt: 0,
      soil0cmF: 30.0, precipIn: 0.0, snowIn: 0.0, wmoCode: 1, priorLiquid8hIn: 0.0
    }), 'DRY_FREEZE', 'Dry sub-freezing without prior liquid -> DRY_FREEZE');

    assertClose(analyzers.computeHourlyIceAccretion('FREEZING_RAIN', 26, 0.20), 0.19, 1e-6, 'FZRA <27F = 95%');
    assertClose(analyzers.computeHourlyIceAccretion('FREEZING_RAIN', 29, 0.20), 0.17, 1e-6, 'FZRA 27-31F = 85%');
    assertClose(analyzers.computeHourlyIceAccretion('FREEZING_RAIN', 31.8, 0.40), 0.40 * 0.65 * 0.8, 1e-6, 'Heavy marginal runoff');
    assertClose(analyzers.computeHourlyIceAccretion('SLEET', 27, 0.20), 0.03, 1e-6, 'Sleet ice equivalence = 15%');
  });

  test('parseNwsGridWinter ISO-8601 duration proration (PT6H straddling 24h & P1D), WSSI PIP & 3-model spread', () => {
    const nowMs = Date.UTC(2026, 10, 25, 0, 0, 0);
    const iso = (h) => new Date(nowMs + h * 3600000).toISOString();
    const grid = {
      properties: {
        snowfallAmount: {
          uom: 'wmoUnit:mm',
          values: [
            { validTime: `${iso(21)}/PT6H`, value: 50.8 },
            { validTime: `${iso(30)}/P1D`, value: 25.4 }
          ]
        },
        iceAccumulation: {
          uom: 'wmoUnit:mm',
          values: [
            { validTime: `${iso(21)}/PT6H`, value: 10.16 },
            { validTime: `${iso(30)}/P1D`, value: 5.08 }
          ]
        },
        windChill: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso(21)}/PT6H`, value: -15.0 }] },
        weather: { values: [{ validTime: `${iso(21)}/PT6H`, value: [{ weather: 'freezing_rain' }, { weather: 'snow' }] }] }
      }
    };
    const parsed = analyzers.parseNwsGridWinter(grid, nowMs);
    assertClose(parsed.snow24hIn, 1.0, 0.02, 'PT6H straddling 24h boundary prorates 50% (1.0 in)');
    assertClose(parsed.snow72hIn, 3.0, 0.02, '72h NWS grid snow = 3.0 in');
    assertClose(parsed.ice24hIn, 0.2, 0.01, '24h NWS grid ice prorated = 0.20 in');
    assertClose(parsed.ice72hIn, 0.6, 0.02, '72h NWS grid ice = 0.60 in');
    assertClose(parsed.minWindChill72hF, 5.0, 0.2, '-15C converts to 5F');
    assertEqual(parsed.hasFreezingRainWx, true, 'NWS freezing_rain wx parsed');
    assertEqual(parsed.hasSnowWx, true, 'NWS snow wx parsed');

    const wssiBundle = {
      layers: {
        1: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { impact: 'MODERATE', valid_time: '2026-11-25T12:00Z' }, geometry: { type: 'Polygon', coordinates: [[[-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]]] } }] },
        2: { type: 'FeatureCollection', features: [] },
        3: { type: 'FeatureCollection', features: [] },
        4: {
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: { impact: 'MAJOR', valid_time: '2026-11-25T12:00Z' },
            geometry: {
              type: 'MultiPolygon',
              coordinates: [[
                [[-89.5, 34.0], [-87.5, 34.0], [-87.5, 35.5], [-89.5, 35.5], [-89.5, 34.0]],
                [[-88.7, 34.5], [-88.4, 34.5], [-88.4, 34.8], [-88.7, 34.8], [-88.7, 34.5]]
              ]]
            }
          }]
        },
        9: { type: 'FeatureCollection', features: [] },
        19: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { impact: 'MAJOR', valid_time: '2026-11-25T12:00Z' }, geometry: { type: 'Polygon', coordinates: [[[-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]]] } }] }
      }
    };
    const wssiHoleHit = analyzers.evaluateWssiAtPoint(34.6581, -88.5667, wssiBundle);
    assertEqual(wssiHoleHit.day1, 'MODERATE', 'Day 1 Polygon enclosing Booneville matches MODERATE');
    assertEqual(wssiHoleHit.overall, 'NONE', 'Layer 4 MultiPolygon interior hole excludes Booneville');
    assertEqual(wssiHoleHit.iceComponent, 'MAJOR', 'Layer 19 MAJOR sets iceComponent MAJOR');
    assertEqual(wssiHoleHit.highestImpact, 'MAJOR', 'Highest across layers = MAJOR');

    const times = Array.from({ length: 72 }, (_, h) => new Date(nowMs + h * 3600000).toISOString().slice(0, 16));
    const zeros = Array(72).fill(0);
    const fzP = times.map((_, h) => (h < 4 ? 0.1 : 0));
    const fzC = times.map((_, h) => (h < 4 ? 66 : 3));
    const winterModels = {
      utc_offset_seconds: 0,
      hourly: {
        time: times,
        temperature_2m_gfs_hrrr: Array(72).fill(28.0), precipitation_gfs_hrrr: fzP, snowfall_gfs_hrrr: zeros, weather_code_gfs_hrrr: fzC,
        temperature_2m_gfs_seamless: Array(72).fill(28.5), precipitation_gfs_seamless: fzP, snowfall_gfs_seamless: zeros, weather_code_gfs_seamless: fzC,
        temperature_2m_ecmwf_ifs025: Array(72).fill(27.8), precipitation_ecmwf_ifs025: fzP, snowfall_ecmwf_ifs025: zeros, weather_code_ecmwf_ifs025: fzC
      }
    };
    const spread = analyzers.analyzeWinterModels(winterModels, 0.0, 0.34, nowMs);
    assertEqual(spread.estimates.length, 4, '3 legacy models + NWS produces 4 estimates');
    assert(spread.estimates.some((e) => e.modelName === 'NWS') && spread.estimates.some((e) => e.modelName === 'HRRR') && spread.estimates.some((e) => e.modelName === 'GFS') && spread.estimates.some((e) => e.modelName === 'ECMWF'), 'All 4 models present');
    assertEqual(spread.agreementLabel, 'HIGH', 'Clustered ice/temp gives HIGH confidence');

    // Backward-compatible 4-arg analyzeWinterSuite call (extras omitted)
    const legacyOm = {
      utc_offset_seconds: 0,
      hourly_units: { freezing_level_height: 'ft', snow_depth: 'ft' },
      hourly: {
        time: times,
        temperature_2m: Array(72).fill(28.0),
        dew_point_2m: Array(72).fill(26.5),
        relative_humidity_2m: Array(72).fill(94),
        wet_bulb_temperature_2m: Array(72).fill(27.2),
        apparent_temperature: Array(72).fill(18.0),
        precipitation: fzP,
        snowfall: zeros,
        snow_depth: zeros,
        weather_code: fzC,
        freezing_level_height: Array(72).fill(1900),
        soil_temperature_0cm: Array(72).fill(30.0),
        soil_temperature_6cm: Array(72).fill(31.5),
        temperature_925hPa: Array(72).fill(30.0),
        temperature_850hPa: Array(72).fill(36.0),
        temperature_700hPa: Array(72).fill(22.0)
      }
    };
    const compat4 = analyzers.analyzeWinterSuite(legacyOm, { tempF: 28, windMph: 10 }, 32, nowMs);
    assertEqual(compat4.proWinter.thermalProfile.hasWarmNose, true, '4-arg compat detects warm nose');
    assert(compat4.proWinter.ice72hIn >= 0.30, '4-arg compat computes glaze accretion');
    assertEqual(compat4.proWinter.wssi.highestImpact, 'NONE', '4-arg compat defaults missing WSSI to NONE');
    assertNoNaNDeep(compat4, '4-arg analyzeWinterSuite deep NaN check');
  });

  test('Mocked fetchNwsPointBundle gridData, fetchOpenMeteoWinterModels & fetchWpcWssiBundle', async () => {
    const requestedUrls = [];
    const nowIso = '2026-11-25T00:00:00Z';
    const wssiFc = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { impact: 'MAJOR', valid_time: nowIso }, geometry: { type: 'Polygon', coordinates: [[[-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]]] } }]
    };
    await withMockFetch(async (url) => {
      requestedUrls.push(String(url));
      const u = String(url);
      if (u.includes('api.weather.gov/points/')) {
        return jsonResponse({
          properties: {
            cwa: 'MEG',
            radarStation: 'KGWX',
            forecast: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast',
            forecastHourly: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast/hourly',
            forecastGridData: 'https://api.weather.gov/gridpoints/MEG/88,41',
            observationStations: 'https://api.weather.gov/gridpoints/MEG/88,41/stations',
            relativeLocation: { properties: { city: 'Booneville', state: 'MS' } }
          }
        });
      }
      if (u.endsWith('/gridpoints/MEG/88,41')) {
        return jsonResponse({
          properties: {
            iceAccumulation: { uom: 'wmoUnit:mm', values: [{ validTime: `${nowIso}/PT6H`, value: 8.89 }] },
            snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: `${nowIso}/PT6H`, value: 25.4 }] }
          }
        });
      }
      if (u.endsWith('/forecast')) return jsonResponse({ properties: { periods: [] } });
      if (u.endsWith('/forecast/hourly')) return jsonResponse({ properties: { periods: [] } });
      if (u.endsWith('/stations')) return jsonResponse({ features: [] });
      if (u.includes('api.open-meteo.com') && u.includes('models=')) {
        return jsonResponse({ utc_offset_seconds: 0, hourly: { time: [nowIso.slice(0, 16)], temperature_2m_gfs_hrrr: [28] } });
      }
      if (u.includes('wpc_wssi')) return jsonResponse(wssiFc);
      throw new Error(`Unexpected mock URL: ${u}`);
    }, async () => {
      const bundle = await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, true);
      assert(bundle.gridData && bundle.gridData.iceAccumulation && bundle.gridData.snowfallAmount,
        'fetchNwsPointBundle fetches and trims gridData cleanly');

      const models = await weatherApi.fetchOpenMeteoWinterModels(34.6581, -88.5667, { force: true });
      assert((models?.data || models)?.hourly?.temperature_2m_gfs_hrrr?.[0] === 28,
        'fetchOpenMeteoWinterModels returns multi-model hourly payload');

      const wssi = await weatherApi.fetchWpcWssiBundle(19, true);
      assertEqual(Object.keys(wssi.layers).length, 6, 'fetchWpcWssiBundle loads all 6 WSSI layers');
      assert(wssi.overlayGeoJson?.features?.length === 1, 'Overlay layer 19 GeoJSON populated');
    });
    assert(requestedUrls.some((u) => u.includes('/gridpoints/MEG/88,41')), 'NWS gridData endpoint queried');
    assert(requestedUrls.some((u) => decodeURIComponent(u).includes('models=ncep_hrrr_conus,ncep_nbm_conus,ecmwf_ifs025,ecmwf_aifs025_single,icon_global,gfs_global')), 'Open-Meteo 6-model ensemble endpoint queried');
    assert(requestedUrls.filter((u) => u.includes('wpc_wssi')).length >= 6, 'All 6 WSSI MapServer endpoints queried');
  });

  test('Regressions for @ios-winter-audit #75: trimNwsGridData export, wmoUnit:in + P1W, WINTER WX rank, uppercase IMPACT & offline resilience', () => {
    assertEqual(typeof weatherApi.trimNwsGridData, 'function', 'trimNwsGridData is exported at module scope');
    const trimmed = weatherApi.trimNwsGridData({
      properties: {
        snowfallAmount: { uom: 'wmoUnit:in', values: [{ validTime: '2026-11-25T00:00:00Z/P1W', value: 7.0 }] }
      }
    });
    assert(trimmed?.snowfallAmount?.values?.length === 1, 'trimNwsGridData preserves snowfallAmount');

    const nowMs = Date.UTC(2026, 10, 25, 0, 0, 0);
    const weekSum = analyzers.parseNwsGridWinter(trimmed, nowMs);
    assertClose(weekSum.snow24hIn, 1.0, 0.02, 'wmoUnit:in P1W prorates 1.0 in over 24h');
    assertClose(weekSum.snow72hIn, 3.0, 0.02, 'wmoUnit:in P1W prorates 3.0 in over 72h');

    assertEqual(analyzers.wssiImpactRank('WINTER WX'), 1, 'wssiImpactRank recognizes WINTER WX');
    const upperWssi = analyzers.evaluateWssiAtPoint(34.6581, -88.5667, {
      layers: {
        4: {
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: { IMPACT: 'MODERATE', VALID_TIME: '2026-11-25T12:00Z' },
            geometry: { type: 'Polygon', coordinates: [[[-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]]] }
          }]
        }
      }
    });
    assertEqual(upperWssi.overall, 'MODERATE', 'Uppercase IMPACT property parsed cleanly');
    assertEqual(upperWssi.highestImpact, 'MODERATE', 'highestImpact resolves MODERATE');
  });

  test('v1.7.1 Warm-Ground vs Snow & Mild-Air Parity: WARM_GROUND_MELTS (0.0" roads), no spurious Thaw/WarmNose, and Mid-South Ice Storm COLD_GROUND_STICKS', () => {
    const nowMs = Date.UTC(2026, 10, 25, 18, 0, 0);
    const times = Array.from({ length: 72 }, (_, h) => new Date(nowMs + h * 3600000).toISOString().slice(0, 16));

    // 1. classifyHourlyPType warm-air snow -> WET_SNOW_MELTING (never solid ACCUMULATING_SNOW at 34.0F air / 32.8F Tw)
    const warmAirMix = analyzers.classifyHourlyPType({
      airTempF: 34.0,
      wetBulbF: 32.8,
      temp925F: 32.5,
      temp850F: 27.0,
      freezingLevelFt: 1400,
      soil0cmF: 45.0,
      precipIn: 0.03,
      snowIn: 0.05,
      wmoCode: 73,
      priorLiquid8hIn: 0
    });
    assertEqual(warmAirMix, 'WET_SNOW_MELTING', 'Warm air 34.0F / Tw 32.8F snow flux classifies as WET_SNOW_MELTING, NOT ACCUMULATING_SNOW');

    // 2. Exact Booneville Warm-Ground Screenshot Scenario:
    //    Air 49F -> 34F, 0cm 45F / 6cm 48F, 0h <= 32F, 0.2" snow flux,
    //    44F/40F aloft at h=0, HRRR 0.3"(35F) / GFS 0.2"(35F) / ECMWF 0.9"(33F), WSSI NONE
    const coolCurve = [49, 46, 43, 40, 38, 36, 35, 35];
    const t2 = times.map((_, h) => (h < coolCurve.length ? coolCurve[h] : (h < 12 ? 34.0 : 36.0 + Math.min(10, (h - 12) * 0.5))));
    const tw = t2.map((t, h) => (h >= 8 && h <= 11 ? 32.8 : t - 4.0));
    const snow = times.map((_, h) => (h >= 8 && h <= 11 ? 0.05 : 0.0));
    const precip = times.map((_, h) => (h >= 8 && h <= 11 ? 0.03 : 0.0));
    const wmo = times.map((_, h) => (h >= 8 && h <= 11 ? 73 : 3));
    const t925 = times.map((_, h) => (h === 0 ? 44.0 : (h >= 8 && h <= 11 ? 32.5 : 36.0)));
    const t850 = times.map((_, h) => (h === 0 ? 40.0 : (h >= 8 && h <= 11 ? 27.0 : 33.0)));
    const omWarm = {
      utc_offset_seconds: 0,
      hourly_units: { temperature_2m: '°F', snowfall: 'inch', freezing_level_height: 'm', snow_depth: 'ft' },
      hourly: {
        time: times,
        temperature_2m: t2,
        dew_point_2m: t2.map((t) => t - 4),
        relative_humidity_2m: times.map((_, h) => (h >= 8 && h <= 11 ? 88 : 65)),
        wet_bulb_temperature_2m: tw,
        apparent_temperature: t2.map((t) => t - 4),
        precipitation: precip,
        snowfall: snow,
        snow_depth: Array(72).fill(0),
        weather_code: wmo,
        freezing_level_height: times.map((_, h) => (h >= 8 && h <= 11 ? 420 : 1800)),
        soil_temperature_0cm: Array(72).fill(45.0),
        soil_temperature_6cm: Array(72).fill(48.0),
        temperature_925hPa: t925,
        temperature_850hPa: t850,
        temperature_700hPa: Array(72).fill(26.0)
      }
    };
    const modelsWarm = {
      utc_offset_seconds: 0,
      hourly: {
        time: times,
        temperature_2m_gfs_hrrr: times.map((_, h) => (h === 0 ? 49.0 : 35.0)),
        precipitation_gfs_hrrr: times.map((_, h) => (h >= 8 && h <= 10 ? 0.03 : 0.0)),
        snowfall_gfs_hrrr: times.map((_, h) => (h >= 8 && h <= 10 ? 0.1 : 0.0)),
        weather_code_gfs_hrrr: times.map((_, h) => (h >= 8 && h <= 10 ? 73 : 3)),
        temperature_2m_gfs_seamless: times.map((_, h) => (h === 0 ? 49.0 : 35.0)),
        precipitation_gfs_seamless: times.map((_, h) => (h >= 8 && h <= 9 ? 0.02 : 0.0)),
        snowfall_gfs_seamless: times.map((_, h) => (h >= 8 && h <= 9 ? 0.1 : 0.0)),
        weather_code_gfs_seamless: times.map((_, h) => (h >= 8 && h <= 9 ? 73 : 3)),
        temperature_2m_ecmwf_ifs025: times.map((_, h) => (h === 0 ? 49.0 : 33.0)),
        precipitation_ecmwf_ifs025: times.map((_, h) => (h >= 8 && h <= 10 ? 0.09 : 0.0)),
        snowfall_ecmwf_ifs025: times.map((_, h) => (h >= 8 && h <= 10 ? 0.3 : 0.0)),
        weather_code_ecmwf_ifs025: times.map((_, h) => (h >= 8 && h <= 10 ? 73 : 3))
      }
    };
    const warmRes = analyzers.analyzeWinterSuite(
      omWarm,
      { tempF: 49, visibilityMi: 10 },
      32,
      nowMs,
      { winterModels: modelsWarm, wssiBundle: null, lat: 34.6581, lon: -88.5667 }
    );
    assertNoNaNDeep(warmRes, 'warmRes');
    const pw = warmRes.proWinter;
    assertEqual(pw.groundAccumStatus, 'WARM_GROUND_MELTS', 'Booneville warm-ground must resolve WARM_GROUND_MELTS');
    assertEqual(pw.roadSnow72hIn, 0.0, 'Warm ground melts falling snow -> roadSnow72hIn === 0.0');
    assertClose(pw.snow72hIn, 0.2, 0.05, 'Raw 72h snow flux aloft preserved at 0.2"');
    assert(pw.groundAccumNote.includes('45°F') && pw.groundAccumNote.toLowerCase().includes('warm'), `groundAccumNote explains 45°F warm ground: ${pw.groundAccumNote}`);
    assert(!pw.thawLabel.includes('Thaw >=34'), `thawLabel must NOT claim Thaw >=34°F when 0h<=32°F, got: ${pw.thawLabel}`);
    assertEqual(pw.thermalProfile.hasWarmNose, false, '49F mild surface with 44F/40F aloft must NOT flag hasWarmNose=true');
    assert(pw.changeoverLabel.toLowerCase().includes('melts on warm ground'), `changeoverLabel notes melts on warm ground: ${pw.changeoverLabel}`);
    assertEqual(pw.hoursSubFreeze72h, 0, '0h <= 32F');
    assertEqual(warmRes.winterAlerts.length, 0, 'Warm-ground 0.2" melting flux triggers zero false scary alerts');

    // 3. Mid-South Ice Storm (29F sfc / 36F 850hPa / 30F ground) STILL reports COLD_GROUND_STICKS + hasWarmNose=true
    const fzP = times.map((_, h) => (h < 4 ? 0.10 : 0.0));
    const fzC = times.map((_, h) => (h < 4 ? 66 : 3));
    const omIce = {
      utc_offset_seconds: 0,
      hourly_units: { temperature_2m: '°F', snowfall: 'inch', freezing_level_height: 'ft', snow_depth: 'ft' },
      hourly: {
        time: times,
        temperature_2m: Array(72).fill(29.0),
        dew_point_2m: Array(72).fill(27.5),
        relative_humidity_2m: Array(72).fill(94),
        wet_bulb_temperature_2m: Array(72).fill(28.0),
        apparent_temperature: Array(72).fill(18.0),
        precipitation: fzP,
        snowfall: Array(72).fill(0.0),
        snow_depth: Array(72).fill(0.0),
        weather_code: fzC,
        freezing_level_height: Array(72).fill(1800),
        soil_temperature_0cm: Array(72).fill(30.0),
        soil_temperature_6cm: Array(72).fill(31.5),
        temperature_925hPa: Array(72).fill(30.5),
        temperature_850hPa: Array(72).fill(36.0),
        temperature_700hPa: Array(72).fill(22.0)
      }
    };
    const iceRes = analyzers.analyzeWinterSuite(omIce, { tempF: 29, windMph: 10, visibilityMi: 3 }, 32, nowMs);
    assertNoNaNDeep(iceRes, 'iceRes');
    assertEqual(iceRes.proWinter.groundAccumStatus, 'COLD_GROUND_STICKS', 'Mid-South Ice Storm resolves COLD_GROUND_STICKS');
    assertEqual(iceRes.proWinter.thermalProfile.hasWarmNose, true, 'Mid-South Ice Storm detects 36F 850hPa warm nose');
    assert(iceRes.proWinter.ice72hIn >= 0.30, `Mid-South Ice Storm retains >=0.30" glaze, got ${iceRes.proWinter.ice72hIn}`);
  });

  test('Audit regressions: IN_FLIGHT dedup, 4xx fail-fast, Retry-After cap, schema normalizers, radar WMS/N0S fallback & stale TZ', async () => {
    weatherApi.clearWeatherApiCache();

    // 1. IN_FLIGHT stampede dedup on concurrent fetchOpenMeteo & fetchNwsAlerts calls
    let omCalls = 0;
    let alertPtCalls = 0;
    let alertAreaCalls = 0;
    const stampedeFetch = async (url) => {
      await new Promise((r) => setTimeout(r, 25));
      if (url.includes('open-meteo.com')) {
        omCalls += 1;
        return jsonResponse({
          utc_offset_seconds: -21600,
          current: { time: '2026-11-29T12:00', temperature_2m: 64 },
          hourly: { time: ['2026-11-29T12:00'], temperature_2m: [64] }
        });
      }
      if (url.includes('alerts/active?point=')) {
        alertPtCalls += 1;
        return jsonResponse({ type: 'FeatureCollection', features: [] });
      }
      if (url.includes('alerts/active?area=')) {
        alertAreaCalls += 1;
        return jsonResponse({ type: 'FeatureCollection', features: [] });
      }
      return jsonResponse({}, 404);
    };

    const [om1, om2, al1, al2] = await Promise.all([
      weatherApi.fetchOpenMeteo(34.9376, -88.5135, { fetchImpl: stampedeFetch, maxRetries: 0 }),
      weatherApi.fetchOpenMeteo(34.9376, -88.5135, { fetchImpl: stampedeFetch, maxRetries: 0 }),
      weatherApi.fetchNwsAlerts(34.9376, -88.5135, 'MS', { fetchImpl: stampedeFetch, maxRetries: 0 }),
      weatherApi.fetchNwsAlerts(34.9376, -88.5135, 'MS', { fetchImpl: stampedeFetch, maxRetries: 0 })
    ]);
    assertEqual(omCalls, 1, `Concurrent fetchOpenMeteo must dedupe IN_FLIGHT to 1 upstream call, got ${omCalls}`);
    assertEqual(om1.current.temperature_2m, om2.current.temperature_2m, 'Deduped Open-Meteo promises resolve equal data');
    assertEqual(alertPtCalls, 1, `Concurrent fetchNwsAlerts point calls must dedupe to 1, got ${alertPtCalls}`);
    assertEqual(alertAreaCalls, 1, `Concurrent fetchNwsAlerts area calls must dedupe to 1, got ${alertAreaCalls}`);
    assert(Array.isArray(al1.localFeatures) && Array.isArray(al2.localFeatures), 'Deduped alert calls resolve valid arrays');

    // 2. 4xx fail-fast (422 fails on attempt 1) & 429 Retry-After bounded retry recovery
    let ffCalls = 0;
    let throttledCalls = 0;
    const retryFetch = async (url) => {
      if (url.includes('99.0000')) {
        ffCalls += 1;
        return jsonResponse({ error: 'Unprocessable' }, 422);
      }
      throttledCalls += 1;
      if (throttledCalls === 1) {
        return jsonResponse({ error: 'Rate limit' }, 429, { 'Retry-After': '0' });
      }
      return jsonResponse({
        utc_offset_seconds: 0,
        current: { time: '2026-11-29T18:00:00Z', temperature_2m: 62 },
        hourly: { time: ['2026-11-29T18:00:00Z'], cape: [220] }
      });
    };

    await weatherApi.fetchOpenMeteo(89.0, 99.0, { fetchImpl: retryFetch, maxRetries: 3, retryBaseDelayMs: 5 })
      .catch(() => null);
    assertEqual(ffCalls, 1, `422 Unprocessable Entity must fail-fast with 1 attempt (not retried), got ${ffCalls}`);

    const recoveredOm = await weatherApi.fetchOpenMeteo(34.9376, -88.5135, {
      force: true,
      fetchImpl: retryFetch,
      maxRetries: 2,
      retryBaseDelayMs: 5
    });
    assertEqual(throttledCalls, 2, `429 with Retry-After must retry once and recover on 2nd call, got ${throttledCalls}`);
    assertEqual(recoveredOm.current.temperature_2m, 62, 'Recovered Open-Meteo payload preserved');

    // 3. fetchSpcPointOutlooks: Layer 1 fails -> SPC_DAY1_FALLBACK_URL polygon check + NO cache poison on partial failure
    weatherApi.clearWeatherApiCache();
    let layer1Attempts = 0;
    const partialSpcFetch = async (url) => {
      if (url.includes('/1/query')) {
        layer1Attempts += 1;
        return jsonResponse({ error: 'upstream 503' }, 503);
      }
      if (url.includes('day1otlk_cat.nolyr.geojson')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: { LABEL: 'MRGL' },
            geometry: {
              type: 'Polygon',
              coordinates: [[[-89.5, 34.0], [-87.5, 34.0], [-87.5, 36.0], [-89.5, 36.0], [-89.5, 34.0]]]
            }
          }]
        });
      }
      if (url.includes('/3/query')) {
        return jsonResponse({ features: [{ attributes: { LABEL: '0.02' } }] });
      }
      return jsonResponse({ features: [] });
    };

    const spcRes1 = await weatherApi.fetchSpcPointOutlooks(34.9376, -88.5135, false, {
      fetchImpl: partialSpcFetch,
      maxRetries: 0
    });
    assertEqual(spcRes1.day1Category, 'MRGL', 'Day 1 fallback GeoJSON resolves MRGL via point-in-polygon when MapServer Layer 1 fails');
    assertEqual(spcRes1._meta.day1FallbackUsed, true, '_meta.day1FallbackUsed flagged true');
    assertEqual(spcRes1._meta.degraded, true, 'Partial PIP failure flags degraded=true');

    // Second call (force=false) MUST re-query Layer 1 rather than serving poisoned partial cache
    await weatherApi.fetchSpcPointOutlooks(34.9376, -88.5135, false, {
      fetchImpl: partialSpcFetch,
      maxRetries: 0
    });
    assertEqual(layer1Attempts, 2, `Partial SPC PIP failure must NOT poison cache (expected 2 Layer 1 attempts, got ${layer1Attempts})`);

    // 4. Schema normalization: NOAA MCD fallback & WPC ERO lowercase outlook -> OUTLOOK
    weatherApi.clearWeatherApiCache();
    const normFetch = async (url) => {
      if (url.includes('mesonet.agron.iastate.edu/api/1/nws/spc_mcd.geojson')) {
        return jsonResponse({ error: 'down' }, 503);
      }
      if (url.includes('spc_mesoscale_discussion')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: { name: 'MD 2472', folderpath: 'MD 2472 Active Till 1945 UTC' },
            geometry: {
              type: 'Polygon',
              coordinates: [[[-89.5, 34.0], [-87.5, 34.0], [-87.5, 36.0], [-89.5, 36.0], [-89.5, 34.0]]]
            }
          }]
        });
      }
      if (url.includes('wpc_precip_hazards')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: { outlook: 'Marginal (At Least 5%)' },
            geometry: { type: 'Polygon', coordinates: [[[-89.0, 34.0], [-88.0, 34.0], [-88.0, 35.0], [-89.0, 35.0], [-89.0, 34.0]]] }
          }]
        });
      }
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    };
    const [eroRes, intelRes] = await Promise.all([
      weatherApi.fetchWpcFloodOutlook(true, { fetchImpl: normFetch, maxRetries: 0 }),
      weatherApi.fetchIemStormIntel(1, { force: true, includeFlood: false, fetchImpl: normFetch, maxRetries: 0 })
    ]);
    assertEqual(eroRes.features[0]?.properties?.OUTLOOK, 'MRGL', 'WPC ERO lowercase outlook normalized to MRGL');
    assertEqual(intelRes.mcdGeoJson?.features?.[0]?.properties?.num, '2472', 'NOAA MCD fallback extracts num=2472');
    assert(Boolean(intelRes.mcdGeoJson?.features?.[0]?.properties?.expire), 'NOAA MCD fallback derives ISO expire timestamp');

    // 5. buildRadarFrames: N0G->N0S IEM fallback, EET NOAA OpenGeo WMS fallback, & honest offline Fallback label
    const fixedNow = Date.UTC(2026, 10, 29, 18, 15, 0);
    const radarFallbackFetch = async (url) => {
      if (url.includes('radar=GWX') && url.includes('product=N0G')) {
        return jsonResponse({ scans: [] });
      }
      if (url.includes('radar=GWX') && url.includes('product=N0S')) {
        return jsonResponse({ scans: [{ ts: '2026-11-29T18:10Z' }] });
      }
      if (url.includes('radar=GWX') && url.includes('product=EET')) {
        return jsonResponse({ scans: [] });
      }
      if (url.includes('radar=ERR')) {
        return jsonResponse({ error: 'offline' }, 503);
      }
      return jsonResponse({ scans: [] });
    };
    const n0gFb = await weatherApi.buildRadarFrames('N0G', 'KGWX', {
      nowMs: fixedNow,
      fetchImpl: radarFallbackFetch,
      maxRetries: 0
    });
    assertEqual(n0gFb[0].fallbackProduct, 'N0S', 'N0G with 0 IEM scans falls back to live N0S');
    assert(n0gFb[0].tileUrl.includes('GWX-N0S-'), `N0S fallback builds N0S tile URL: ${n0gFb[0].tileUrl}`);

    const eetFb = await weatherApi.buildRadarFrames('EET', 'KGWX', {
      nowMs: fixedNow,
      fetchImpl: radarFallbackFetch,
      maxRetries: 0
    });
    assert(eetFb[0].tileUrl.includes('opengeo.ncep.noaa.gov') && eetFb[0].tileUrl.includes('conus_neet_v18'),
      `EET with 0 IEM scans falls back to NOAA OpenGeo WMS: ${eetFb[0].tileUrl}`);

    const offlineFb = await weatherApi.buildRadarFrames('N0B', 'KERR', {
      nowMs: fixedNow,
      fetchImpl: radarFallbackFetch,
      maxRetries: 0
    });
    assert(!offlineFb[0].label.includes('LIVE'), `Offline fallback frame must NOT label LIVE: ${offlineFb[0].label}`);
    assert(offlineFb[0].label.includes('Fallback'), `Offline fallback frame uses honest Fallback label: ${offlineFb[0].label}`);

    // 6. Stale >15m summary preserves explicit America/Chicago timestamp
    const staleEval = weatherApi.evaluateDataStaleness({
      openMeteo: { _meta: { fetchedAtMs: fixedNow - 22 * 60000 } },
      nowMs: fixedNow,
      thresholdMs: weatherApi.STALE_THRESHOLD_MS,
      timeZone: 'America/Chicago'
    });
    assertEqual(staleEval.isStale, true, '22m old feed triggers isStale=true');
    assert(staleEval.summary.includes('CST') && staleEval.summary.includes('22m'),
      `Stale summary shows explicit CST timestamp and age: ${staleEval.summary}`);
  });

  test('v1.8.3 Battery Optimization: fetchNwsPointBundle caches forecast/hourly/gridData for 10m on silent polls while keeping ASOS obs live & force bypasses cache', async () => {
    weatherApi.clearWeatherApiCache();
    let fcCalls = 0;
    let hrCalls = 0;
    let gridCalls = 0;
    let obsCalls = 0;

    await withMockFetch(async (url) => {
      if (url.includes('/points/')) {
        return jsonResponse({
          properties: {
            cwa: 'MEG',
            radarStation: 'KGWX',
            forecast: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast',
            forecastHourly: 'https://api.weather.gov/gridpoints/MEG/88,41/forecast/hourly',
            forecastGridData: 'https://api.weather.gov/gridpoints/MEG/88,41',
            observationStations: 'https://api.weather.gov/gridpoints/MEG/88,41/stations',
            relativeLocation: { properties: { city: 'Booneville', state: 'MS' } }
          }
        });
      }
      if (url.endsWith('/forecast')) {
        fcCalls += 1;
        return jsonResponse({ properties: { periods: [{ temperature: 74 }] } });
      }
      if (url.endsWith('/forecast/hourly')) {
        hrCalls += 1;
        return jsonResponse({ properties: { periods: [{ temperature: 74 }] } });
      }
      if (url.endsWith('/gridpoints/MEG/88,41')) {
        gridCalls += 1;
        return jsonResponse({ properties: { elevation: { value: 150, unitCode: 'wmoUnit:m' }, temperature: { values: [] } } });
      }
      if (url.endsWith('/stations')) {
        return jsonResponse({ features: [{ properties: { stationIdentifier: 'KTUP' } }] });
      }
      if (url.includes('/observations')) {
        obsCalls += 1;
        return jsonResponse({ properties: { timestamp: new Date().toISOString(), temperature: { value: 23, unitCode: 'wmoUnit:degC' } } });
      }
      return jsonResponse({});
    }, async () => {
      await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, false, { maxRetries: 0 });
      await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, false, { maxRetries: 0 });
      assertEqual(fcCalls, 1, 'Silent poll 2 reuses 10m cached /forecast');
      assertEqual(hrCalls, 1, 'Silent poll 2 reuses 10m cached /forecast/hourly');
      assertEqual(gridCalls, 1, 'Silent poll 2 reuses 10m cached /gridpoints');
      assertEqual(obsCalls, 2, 'Silent poll 2 keeps live ASOS /observations fresh');

      await weatherApi.fetchNwsPointBundle(34.6581, -88.5667, true, { maxRetries: 0 });
      assertEqual(fcCalls, 2, 'Manual force=true bypasses 10m /forecast cache');
      assertEqual(hrCalls, 2, 'Manual force=true bypasses 10m /forecast/hourly cache');
      assertEqual(gridCalls, 2, 'Manual force=true bypasses 10m /gridpoints cache');
    });
  });
});
