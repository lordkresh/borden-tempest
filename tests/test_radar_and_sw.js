import {
  assert,
  assertEqual,
  describe,
  test,
  withMockFetch
} from './test_framework.js';
import {
  RadarMapController,
  cleanReflectivityTileRgba,
  clearCleanReflectivityTileCache,
  ensureCleanReflectivityProtocol
} from '../js/radarMap.js';

function makeMockMapLib({ throwOnCreate = false } = {}) {
  const instances = [];
  class FakeSource {
    constructor(id, spec) { this.id = id; this.spec = spec; this.data = spec.data || null; }
    setData(d) { this.data = d; }
  }
  class FakeMap {
    constructor(opts) {
      if (throwOnCreate) throw new Error('WebGL context lost / unavailable');
      this.opts = opts;
      this.sources = new Map();
      this.layers = new Map();
      this.listeners = new Map();
      this.removed = false;
      this.canvas = document.createElement('canvas');
      instances.push(this);
    }
    on(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
      this.listeners.get(ev).add(fn);
    }
    off(ev, fn) { this.listeners.get(ev)?.delete(fn); }
    emit(ev, data) {
      for (const fn of [...(this.listeners.get(ev) || [])]) fn(data);
    }
    getCanvas() { return this.canvas; }
    resize() { this.resizeCount = (this.resizeCount || 0) + 1; }
    flyTo() {}
    setStyle() { this.layers.clear(); this.sources.clear(); }
    addSource(id, spec) { this.sources.set(id, new FakeSource(id, spec)); }
    getSource(id) { return this.sources.get(id); }
    removeSource(id) { this.sources.delete(id); }
    addLayer(l) { this.layers.set(l.id, { ...l, paint: { ...(l.paint || {}) }, layout: { ...(l.layout || {}) } }); }
    getLayer(id) { return this.layers.get(id); }
    removeLayer(id) { this.layers.delete(id); }
    setPaintProperty(id, k, v) { if (this.layers.has(id)) this.layers.get(id).paint[k] = v; }
    setLayoutProperty(id, k, v) { if (this.layers.has(id)) this.layers.get(id).layout[k] = v; }
    queryRenderedFeatures() { return []; }
    remove() { this.removed = true; this.layers.clear(); this.sources.clear(); }
  }
  return { lib: { Map: FakeMap }, instances };
}

function makeFrames(product, count = 6) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${product}_${i}`,
    tileUrl: `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/${product}-${i}/{z}/{x}/{y}.png`,
    timestamp: new Date(Date.now() - (count - 1 - i) * 300000),
    label: `${product} #${i}`,
    feedLabel: 'Mock IEM'
  }));
}

describe('Radar Animation Loop, Lifecycle & Memory Leak Hardening (@pwa-engineer)', () => {
  test('Zero duplicate/zombie setInterval timers across rapid start/toggle/speed/product switches', () => {
    const origSet = window.setInterval;
    const origClear = window.clearInterval;
    const activeIntervals = new Set();
    window.setInterval = (...args) => {
      const id = origSet.apply(window, args);
      activeIntervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      activeIntervals.delete(id);
      return origClear.call(window, id);
    };

    const { lib, instances } = makeMockMapLib();
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      const ctrl = new RadarMapController('radar-map-container');
      ctrl.init(34.6581, -88.5667);
      instances[0].emit('style.load', {});
      ctrl.setFrames(makeFrames('CONUS_MOSAIC', 6), 'CONUS_MOSAIC');

      // Rapid startPlayback & toggleSpeed calls must NEVER stack intervals
      ctrl.startPlayback();
      ctrl.startPlayback();
      ctrl.startPlayback();
      assertEqual(activeIntervals.size, 1, `Expected exactly 1 active interval after 3x startPlayback, got ${activeIntervals.size}`);

      ctrl.toggleSpeed();
      ctrl.toggleSpeed();
      assertEqual(activeIntervals.size, 1, `Expected 1 interval after rapid toggleSpeed, got ${activeIntervals.size}`);

      ctrl.stopPlayback();
      assertEqual(activeIntervals.size, 0, 'Expected 0 intervals after stopPlayback');

      // Rapid togglePlayback loop
      for (let i = 0; i < 10; i++) ctrl.togglePlayback();
      assertEqual(activeIntervals.size, 0, 'Even number of toggles leaves 0 intervals');

      ctrl.startPlayback();
      assertEqual(activeIntervals.size, 1, '1 active interval before destroy');
      assertEqual(typeof ctrl.destroy, 'function', 'destroy() method must exist');
      ctrl.destroy();
      assertEqual(activeIntervals.size, 0, 'destroy() must clear all intervals');
    } finally {
      window.setInterval = origSet;
      window.clearInterval = origClear;
      window.maplibregl = prevMapLibre;
    }
  });

  test('pauseForBackground / resumeFromBackground & visibilitychange cleanly pause and resume without zombie timers', () => {
    const origSet = window.setInterval;
    const origClear = window.clearInterval;
    const activeIntervals = new Set();
    window.setInterval = (...args) => {
      const id = origSet.apply(window, args);
      activeIntervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      activeIntervals.delete(id);
      return origClear.call(window, id);
    };

    const { lib, instances } = makeMockMapLib();
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      const ctrl = new RadarMapController('radar-map-container');
      assertEqual(typeof ctrl.pauseForBackground, 'function', 'pauseForBackground() must exist');
      assertEqual(typeof ctrl.resumeFromBackground, 'function', 'resumeFromBackground() must exist');

      ctrl.init(34.6581, -88.5667);
      instances[0].emit('style.load', {});
      ctrl.setFrames(makeFrames('N0B', 6), 'N0B');

      // Case A: Playing before hide -> pause -> duplicate pause (idempotent!) -> resume restores playback with 1 timer
      ctrl.startPlayback();
      assertEqual(activeIntervals.size, 1, 'Playing before hide');
      ctrl.pauseForBackground();
      assertEqual(activeIntervals.size, 0, 'Paused on background');
      assertEqual(ctrl.playing, false, 'playing=false while backgrounded');
      // Duplicate call must NOT clobber wasPlayingBeforeHide
      ctrl.pauseForBackground();
      assertEqual(activeIntervals.size, 0, 'Still 0 after duplicate pauseForBackground');

      const resumed = ctrl.resumeFromBackground();
      assertEqual(resumed, true, 'resumeFromBackground must resume playback');
      assertEqual(ctrl.playing, true, 'playing=true after resume');
      assertEqual(activeIntervals.size, 1, 'Exactly 1 timer after resume');

      // Duplicate resume must remain 1 timer
      ctrl.resumeFromBackground();
      assertEqual(activeIntervals.size, 1, 'Duplicate resume keeps exactly 1 timer');

      // Case B: Paused before hide -> stays paused on resume
      ctrl.stopPlayback();
      ctrl.pauseForBackground();
      const resumedWhenPaused = ctrl.resumeFromBackground();
      assertEqual(resumedWhenPaused, false, 'Must stay paused if not playing before hide');
      assertEqual(activeIntervals.size, 0, '0 timers when resumed from paused state');

      // Case C: Real document visibilitychange event auto-pauses & auto-resumes via RadarMapController listener
      ctrl.startPlayback();
      assertEqual(activeIntervals.size, 1, 'Playing before visibilitychange');
      const hiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      try {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
        assertEqual(activeIntervals.size, 0, 'visibilitychange hidden pauses timer');
        assertEqual(ctrl.playing, false, 'ctrl.playing=false while hidden');

        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
        assertEqual(activeIntervals.size, 1, 'visibilitychange visible resumes with exactly 1 timer');
        assertEqual(ctrl.playing, true, 'ctrl.playing=true after visible');
      } finally {
        if (hiddenDesc) {
          Object.defineProperty(document, 'hidden', hiddenDesc);
        } else {
          delete document.hidden;
        }
      }

      ctrl.destroy();
    } finally {
      window.setInterval = origSet;
      window.clearInterval = origClear;
      window.maplibregl = prevMapLibre;
    }
  });

  test('Switching products cleans stale radar layers/sources (no GPU/memory leak) & handles WebGL/map errors gracefully', () => {
    const { lib, instances } = makeMockMapLib();
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      let reportedErrors = 0;
      const ctrl = new RadarMapController('radar-map-container', {
        onError: () => { reportedErrors += 1; }
      });
      ctrl.init(34.6581, -88.5667);
      const map = instances[0];
      map.emit('style.load', {});

      // Switch across 5 products of varying frame counts (including > 20 frames -> e.g. 24 then 4!)
      const counts = [10, 24, 6, 12, 4];
      for (let i = 0; i < counts.length; i++) {
        ctrl.setFrames(makeFrames(`PROD_${i}`, counts[i]), `PROD_${i}`);
      }
      const radarLayers = [...map.layers.keys()].filter((k) => k.startsWith('tempest_radar_lyr_'));
      const radarSources = [...map.sources.keys()].filter((k) => k.startsWith('tempest_radar_src_'));
      assertEqual(radarLayers.length, 4, `Expected exactly 4 radar layers after switching from 24->4 frames, got ${radarLayers.length}`);
      assertEqual(radarSources.length, 4, `Expected exactly 4 radar sources after switching from 24->4 frames, got ${radarSources.length}`);

      // Map tile/WebGL error event must NOT throw uncaught exception
      map.emit('error', { error: new Error('Tile 503 failed') });
      // Click with absent layers & malformed storm cell data must NOT throw
      map.emit('click', { point: { x: 10, y: 10 }, lngLat: { lng: -88.5, lat: 34.6 } });
      ctrl.setOverlayData({
        stormCells: [{ id: 'bad_cell', lat: NaN, lon: -88.5, intercept: null }],
        alerts: [{ id: 'a1', event: 'Test', geometry: null }]
      });
      ctrl.destroy();
      assertEqual(map.removed, true, 'destroy() called map.remove()');

      // Missing WebGL / maplibregl.Map throwing on init must be caught cleanly!
      const failing = makeMockMapLib({ throwOnCreate: true });
      window.maplibregl = failing.lib;
      const ctrl2 = new RadarMapController('radar-map-container');
      ctrl2.init(34.6581, -88.5667);
      assertEqual(ctrl2.ready, false, 'Failed WebGL init leaves ready=false cleanly without throwing');
      ctrl2.destroy();
    } finally {
      window.maplibregl = prevMapLibre;
    }
  });

  test('iOS Safari BFCache pagehide / pageshow (persisted=true) pauses and resumes with zero zombie intervals', async () => {
    const origSet = window.setInterval;
    const origClear = window.clearInterval;
    const activeIntervals = new Set();
    window.setInterval = (...args) => {
      const id = origSet.apply(window, args);
      activeIntervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      activeIntervals.delete(id);
      return origClear.call(window, id);
    };

    const { lib, instances } = makeMockMapLib();
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      const ctrl = new RadarMapController('radar-map-container');
      ctrl.init(34.6581, -88.5667);
      instances[0].emit('style.load', {});
      ctrl.setFrames(makeFrames('N0B', 6), 'N0B');

      ctrl.startPlayback();
      assertEqual(activeIntervals.size, 1, '1 interval before pagehide');

      const makePageEvent = (type, persisted) => {
        if (typeof PageTransitionEvent === 'function') {
          return new PageTransitionEvent(type, { persisted });
        }
        const ev = new Event(type);
        Object.defineProperty(ev, 'persisted', { value: persisted });
        return ev;
      };

      // Simulate iOS Safari app-switcher BFCache suspend -> restore twice
      const mapInst = instances[0];
      const resizesBefore = mapInst.resizeCount || 0;
      for (let cycle = 0; cycle < 2; cycle++) {
        window.dispatchEvent(makePageEvent('pagehide', true));
        assertEqual(activeIntervals.size, 0, `Cycle ${cycle}: pagehide must clear animation interval`);
        window.dispatchEvent(makePageEvent('pageshow', true));
        assertEqual(activeIntervals.size, 1, `Cycle ${cycle}: pageshow(persisted=true) must resume strictly 1 interval`);
        await new Promise((r) => setTimeout(r, 60));
      }
      assert((mapInst.resizeCount || 0) >= resizesBefore + 2, 'Regression #41-6: pageshow(persisted=true) must trigger map.resize()');

      // Regression #41-6: invalid user coordinates & post-destroy webglcontextrestored must never throw
      ctrl.setUserLocation(NaN, -88.5);
      ctrl.destroy();
      assertEqual(activeIntervals.size, 0, 'destroy clears interval after BFCache cycles');
      mapInst.getCanvas().dispatchEvent(new Event('webglcontextrestored'));
    } finally {
      window.setInterval = origSet;
      window.clearInterval = origClear;
      window.maplibregl = prevMapLibre;
    }
  });

  test('Interactive Radar Weather-System Click Inspection (#42/#43): all 8 system types, priority & multi-system collection', () => {
    const { lib, instances } = makeMockMapLib();
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      const fired = [];
      const ctrl = new RadarMapController('radar-map-container', {
        onInspectCell: (item, ctx) => fired.push({ type: 'cell', item, ctx }),
        onInspectLsr: (item, ctx) => fired.push({ type: 'lsr', item, ctx }),
        onInspectAlert: (item, ctx) => fired.push({ type: 'alert', item, ctx }),
        onInspectWatch: (item, ctx) => fired.push({ type: 'watch', item, ctx }),
        onInspectMcd: (item, ctx) => fired.push({ type: 'mcd', item, ctx }),
        onInspectWpc: (item, ctx) => fired.push({ type: 'wpc', item, ctx }),
        onInspectOutlook: (item, ctx) => fired.push({ type: 'outlook', item, ctx }),
        onInspectPoint: (ctx) => fired.push({ type: 'point', ctx })
      });
      ctrl.init(34.6581, -88.5667);
      instances[0].emit('style.load', {});
      ctrl.setFrames(makeFrames('N0B', 4), 'N0B');
      ctrl.setLayerVisibility('flood', true);

      const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
      ctrl.setOverlayData({
        stormCells: [{ id: 'KGWX_K4', stormId: 'K4', lat: 34.60, lon: -88.62, maxDbz: 66, tvs: 'TVS', threatScore: 4 }],
        lsrGeoJson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-88.48, 34.72] }, properties: { typetext: 'TORNADO' } }]
        },
        alerts: [{ id: 'tor-1', event: 'Tornado Warning', tier: 'CRITICAL', rank: 100, geometry: box(-88.75, 34.55, -88.40, 34.78) }],
        spcWatchesGeoJson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: box(-89.0, 34.3, -88.0, 35.0), properties: { num: 412, type: 'TOR', is_pds: true } }]
        },
        mcdGeoJson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: box(-89.2, 34.1, -87.8, 35.1), properties: { num: 1984 } }]
        },
        wpcFloodGeoJson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: box(-89.4, 33.9, -87.6, 35.2), properties: { OUTLOOK: 'ENH' } }]
        },
        spcDay1GeoJson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: box(-89.6, 33.7, -87.4, 35.4), properties: { LABEL: 'MDT' } }]
        }
      });

      // 1. Tap Storm Cell -> resolves 'cell' AND collects overlapping alert/watch/mcd/flood/outlook!
      const rCell = ctrl.inspectAtPoint(34.60, -88.62);
      assertEqual(rCell.type, 'cell', 'Direct cell tap must resolve type=cell');
      assertEqual(rCell.context.systems.alerts.length, 1, 'Overlapping alert collected');
      assertEqual(rCell.context.systems.watches.length, 1, 'Overlapping watch collected');
      assertEqual(rCell.context.systems.mcds.length, 1, 'Overlapping MCD collected');
      assertEqual(rCell.context.systems.floods.length, 1, 'Overlapping WPC flood collected');
      assertEqual(rCell.context.systems.outlooks.length, 1, 'Overlapping SPC outlook collected');

      // 2. Tap LSR (away from cell) -> resolves 'lsr'
      assertEqual(ctrl.inspectAtPoint(34.72, -88.48).type, 'lsr', 'Direct LSR tap must resolve type=lsr');

      // 3. Tap inside Warning (away from cell/LSR) -> resolves 'alert'
      assertEqual(ctrl.inspectAtPoint(34.68, -88.68).type, 'alert', 'Warning polygon tap must resolve type=alert');

      // 4. Tap inside Watch (outside Warning) -> resolves 'watch'
      assertEqual(ctrl.inspectAtPoint(34.40, -88.90).type, 'watch', 'Watch-only polygon tap must resolve type=watch');

      // 5. Tap inside MCD (outside Watch) -> resolves 'mcd'
      assertEqual(ctrl.inspectAtPoint(34.20, -89.10).type, 'mcd', 'MCD-only polygon tap must resolve type=mcd');

      // 6. Tap inside WPC Flood ERO (outside MCD) -> resolves 'wpc'
      assertEqual(ctrl.inspectAtPoint(34.00, -89.30).type, 'wpc', 'WPC-only polygon tap must resolve type=wpc');

      // 7. Tap inside SPC Outlook (outside WPC) -> resolves 'outlook'
      assertEqual(ctrl.inspectAtPoint(33.80, -89.50).type, 'outlook', 'SPC-only polygon tap must resolve type=outlook');

      // 8. Tap Open Map (outside ALL overlays) -> resolves 'point' fallback with nearestCell metadata!
      const rOpen = ctrl.inspectAtPoint(32.50, -86.00);
      assertEqual(rOpen.type, 'point', 'Open-map tap outside all polygons must resolve type=point');
      assertEqual(rOpen.context.systems.nearestCell.id, 'KGWX_K4', 'Open-map point context includes nearest tracked storm cell');

      // 9. NaN coordinates never throw and fall back safely to userLoc
      const rNan = ctrl.inspectAtPoint(NaN, undefined);
      assert(Boolean(rNan && rNan.type), 'NaN coordinates handled cleanly without throwing');

      assertEqual(fired.length, 9, `All 9 inspect callbacks fired cleanly, got ${fired.length}`);
      ctrl.destroy();
    } finally {
      window.maplibregl = prevMapLibre;
    }
  });

  test('v1.6.2 Radar Ground-Clutter Suppression Proof (64x64 RGBA): 100% clear-air cyan/blue/gray & isolated speckles stripped, 100% 55 dBZ storm core preserved', () => {
    const W = 64;
    const H = 64;
    const rgba = new Uint8ClampedArray(W * H * 4);
    const setPx = (x, y, r, g, b, a = 255) => {
      const idx = (y * W + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    };

    const clutterCoords = [];
    // Paint solid 8x8 blocks of IEM clear-air clutter colors (#04e9e7 cyan, #019ff4 light-blue, #0300f4 blue, #787878 gray)
    const clutterBlocks = [
      { x0: 2, y0: 2, rgb: [0x04, 0xe9, 0xe7] },   // #04e9e7 pale cyan (5 dBZ clear-air)
      { x0: 14, y0: 2, rgb: [0x01, 0x9f, 0xf4] },  // #019ff4 light blue (10 dBZ clear-air)
      { x0: 26, y0: 2, rgb: [0x03, 0x00, 0xf4] },  // #0300f4 medium blue (15 dBZ clear-air)
      { x0: 38, y0: 2, rgb: [0x78, 0x78, 0x78] }   // #787878 low-saturation gray clutter
    ];
    for (const blk of clutterBlocks) {
      for (let dy = 0; dy < 8; dy++) {
        for (let dx = 0; dx < 8; dx++) {
          setPx(blk.x0 + dx, blk.y0 + dy, blk.rgb[0], blk.rgb[1], blk.rgb[2], 255);
          clutterCoords.push([blk.x0 + dx, blk.y0 + dy]);
        }
      }
    }

    // Paint scattered isolated 1-px noise speckles (and a 2-px noise pair) in high-dBZ colors
    const speckleCoords = [
      [5, 25, 0x00, 0xe0, 0x00],
      [11, 31, 0xff, 0xff, 0x00],
      [55, 18, 0xff, 0x00, 0x00],
      [58, 52, 0x00, 0xe0, 0x00],
      [6, 56, 0xff, 0x00, 0x00],
      [7, 56, 0xff, 0x00, 0x00] // isolated 2-px pair (each has only 1 neighbor < 3)
    ];
    for (const [x, y, r, g, b] of speckleCoords) {
      setPx(x, y, r, g, b, 255);
    }

    // Paint a genuine 12x12 precipitation + 55 dBZ storm core (green #00e000, yellow #ffff00, red #ff0000, magenta #f800fd, white #ffffff)
    const stormPixels = [];
    for (let y = 24; y < 36; y++) {
      for (let x = 24; x < 36; x++) {
        let rgb = [0x00, 0xe0, 0x00]; // outer green precipitation
        if (x >= 26 && x < 34 && y >= 26 && y < 34) rgb = [0xff, 0xff, 0x00]; // middle yellow heavy rain
        if (x >= 28 && x < 32 && y >= 28 && y < 32) rgb = [0xff, 0x00, 0x00]; // inner red 55 dBZ core
        if (x === 29 && y === 29) rgb = [0xf8, 0x00, 0xfd]; // 65 dBZ magenta hail
        if (x === 30 && y === 30) rgb = [0xff, 0xff, 0xff]; // 75 dBZ white hail core
        setPx(x, y, rgb[0], rgb[1], rgb[2], 255);
        stormPixels.push([x, y, rgb[0], rgb[1], rgb[2]]);
      }
    }

    const out = cleanReflectivityTileRgba(rgba, W, H);
    assertEqual(out, rgba, 'cleanReflectivityTileRgba returns RGBA buffer');

    // Assert 100% of clear-air clutter pixels cleared (alpha == 0)
    let clutterRemaining = 0;
    for (const [x, y] of clutterCoords) {
      if (rgba[(y * W + x) * 4 + 3] !== 0) clutterRemaining++;
    }
    assertEqual(clutterRemaining, 0, `100% of clear-air clutter must have alpha=0, found ${clutterRemaining} remaining`);

    // Assert 100% of isolated 1-px & 2-px noise speckles cleared (alpha == 0)
    let specklesRemaining = 0;
    for (const [x, y] of speckleCoords) {
      if (rgba[(y * W + x) * 4 + 3] !== 0) specklesRemaining++;
    }
    assertEqual(specklesRemaining, 0, `100% of isolated speckles must have alpha=0, found ${specklesRemaining} remaining`);

    // Assert 100% of genuine green/yellow/red/magenta/white storm core pixels remain intact!
    // (In v1.6.3, outer 2-3 neighbor square corners are softly feathered to alpha=190 while all interior/edge pixels remain alpha=255.)
    let stormIntact = 0;
    let featheredCorners = 0;
    for (const [x, y, r, g, b] of stormPixels) {
      const idx = (y * W + x) * 4;
      const isCorner = (x === 24 || x === 35) && (y === 24 || y === 35);
      const expectedAlpha = isCorner ? 190 : 255;
      if (rgba[idx] === r && rgba[idx + 1] === g && rgba[idx + 2] === b && rgba[idx + 3] === expectedAlpha) {
        stormIntact++;
        if (isCorner) featheredCorners++;
      }
    }
    assertEqual(
      stormIntact,
      stormPixels.length,
      `100% of storm core pixels (${stormPixels.length}) must remain intact (corners feathered to 190), got ${stormIntact}`
    );
    assertEqual(featheredCorners, 4, `All 4 outer corners softly feathered to alpha=190, got ${featheredCorners}`);
  });

  test('v1.6.3 EMPIRICAL REAL-MEMPHIS-PALETTE Clutter Regression: 100% of real IEM Memphis clear-air colors & 1-px green dots cleared (alpha=0) while 100% of 55 dBZ storm core stays intact', () => {
    const W = 96;
    const H = 96;
    const rgba = new Uint8ClampedArray(W * H * 4);
    const hexToRgb = (hex) => [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16)
    ];
    const setHex = (x, y, hex, a = 255) => {
      const [r, g, b] = hexToRgb(hex);
      const idx = (y * W + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    };

    // Exact captured IEM Memphis clear-air clutter hex palette (periwinkle/slate-blue, pale aqua, muddy olive/taupe/gray)
    const memphisClutterHexes = [
      '#435e9f', '#5b70a6', '#7483ac', '#949bb5', '#a4abb4',
      '#67c9e0', '#9b975b', '#c4c7a2', '#adb3b4',
      '#4568a6', '#518bbb', '#6376a8', '#6c7daa', '#7c89af',
      '#808cb0', '#8892b2', '#9098b4', '#97a0b4', '#9da5b4',
      '#8b7d84', '#8f847c', '#a09d64', '#aaa976', '#b2b283',
      '#b7b88c', '#bdbe94', '#c0c4b4', '#c9ccb4', '#cfd2b4',
      '#ffffff' // isolated white block (not connected to red/magenta) must ALSO be cleared!
    ];
    const clutterCoords = [];
    memphisClutterHexes.forEach((hex, i) => {
      const col = i % 10;
      const row = Math.floor(i / 10);
      const x0 = 2 + col * 9;
      const y0 = 2 + row * 9;
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          setHex(x0 + dx, y0 + dy, hex, 255);
          clutterCoords.push([x0 + dx, y0 + dy, hex]);
        }
      }
    });

    // Isolated 1-px green dots scattered in clear area
    const greenDotCoords = [
      [8, 42], [18, 46], [28, 42], [12, 60], [22, 74], [82, 44], [86, 78], [74, 86]
    ];
    for (const [x, y] of greenDotCoords) {
      setHex(x, y, '#0fbc15', 255);
    }

    // Genuine multi-tier 55 dBZ storm core using exact vivid precip hexes:
    // #0fbc15 (light/mod green), #00d900 (vivid green), #ffff00 (yellow), #ff8000 (orange), #ff0000 (red), #d500f9 (magenta) + inner white hail
    const stormPixels = [];
    for (let y = 48; y < 66; y++) {
      for (let x = 40; x < 58; x++) {
        let hex = '#0fbc15';
        if (x >= 42 && x < 56 && y >= 50 && y < 64) hex = '#00d900';
        if (x >= 44 && x < 54 && y >= 52 && y < 62) hex = '#ffff00';
        if (x >= 45 && x < 53 && y >= 53 && y < 61) hex = '#ff8000';
        if (x >= 46 && x < 52 && y >= 54 && y < 60) hex = '#ff0000';
        if (x >= 47 && x < 51 && y >= 55 && y < 59) hex = '#d500f9';
        if (x >= 48 && x < 50 && y >= 56 && y < 58) hex = '#ffffff';
        setHex(x, y, hex, 255);
        const [r, g, b] = hexToRgb(hex);
        const isCorner = (x === 40 || x === 57) && (y === 48 || y === 65);
        stormPixels.push([x, y, r, g, b, isCorner ? 190 : 255]);
      }
    }

    cleanReflectivityTileRgba(rgba, W, H);

    // 1. Assert 100% of Memphis clear-air clutter pixels cleared (alpha == 0)
    const remainingClutter = [];
    for (const [x, y, hex] of clutterCoords) {
      if (rgba[(y * W + x) * 4 + 3] !== 0) {
        remainingClutter.push(`${hex}@(${x},${y}) a=${rgba[(y * W + x) * 4 + 3]}`);
      }
    }
    assertEqual(
      remainingClutter.length,
      0,
      `100% of real Memphis clear-air clutter must be cleared (alpha=0), leaks: ${remainingClutter.slice(0, 6).join(', ')}`
    );

    // 2. Assert 100% of isolated 1-px green dots cleared (alpha == 0)
    let dotsLeft = 0;
    for (const [x, y] of greenDotCoords) {
      if (rgba[(y * W + x) * 4 + 3] !== 0) dotsLeft++;
    }
    assertEqual(dotsLeft, 0, `100% of isolated 1-px green dots must be cleared, found ${dotsLeft}`);

    // 3. Assert 100% of genuine 55 dBZ storm core pixels remain intact (RGB preserved, interior alpha=255, corners feathered=190)
    let stormIntact = 0;
    for (const [x, y, r, g, b, expA] of stormPixels) {
      const idx = (y * W + x) * 4;
      if (rgba[idx] === r && rgba[idx + 1] === g && rgba[idx + 2] === b && rgba[idx + 3] === expA) {
        stormIntact++;
      }
    }
    assertEqual(
      stormIntact,
      stormPixels.length,
      `100% of genuine storm core pixels (${stormPixels.length}) must remain intact, got ${stormIntact}`
    );
  });

  test('v1.6.2 MapLibre v4 tempest-clean protocol registration, reflectivity-only gating, raster-resampling linear & canvas/fallback proof', async () => {
    const { lib, instances } = makeMockMapLib();
    const protocols = {};
    lib.addProtocol = (name, fn) => { protocols[name] = fn; };
    const prevMapLibre = window.maplibregl;
    window.maplibregl = lib;

    try {
      const ctrl = new RadarMapController('radar-map-container');
      ctrl.init(34.6581, -88.5667);
      const map = instances[0];
      map.emit('style.load', {});

      assertEqual(typeof protocols['tempest-clean'], 'function', 'tempest-clean protocol registered on maplibregl.addProtocol');

      // Reflectivity products (CONUS_MOSAIC, N0B, N0Q) MUST use tempest-clean:// and raster-resampling: linear
      for (const prod of ['CONUS_MOSAIC', 'N0B', 'N0Q']) {
        ctrl.setFrames(makeFrames(prod, 2), prod);
        const src = map.getSource('tempest_radar_src_0');
        const lyr = map.getLayer('tempest_radar_lyr_0');
        assert(
          src.spec.tiles[0].startsWith('tempest-clean://https://'),
          `${prod} must route via tempest-clean:// protocol, got ${src.spec.tiles[0]}`
        );
        assertEqual(lyr.paint['raster-resampling'], 'linear', `${prod} must use linear raster-resampling`);
      }

      // Non-reflectivity products (N0G Velocity, N0C CC, N0X ZDR, EET Tops) MUST remain raw https:// (NEVER filtered)
      for (const prod of ['N0G', 'N0C', 'N0X', 'EET']) {
        ctrl.setFrames(makeFrames(prod, 2), prod);
        const src = map.getSource('tempest_radar_src_0');
        const lyr = map.getLayer('tempest_radar_lyr_0');
        assert(
          src.spec.tiles[0].startsWith('https://') && !src.spec.tiles[0].startsWith('tempest-clean://'),
          `${prod} must NOT use tempest-clean:// protocol, got ${src.spec.tiles[0]}`
        );
        assertEqual(lyr.paint['raster-resampling'], 'linear', `${prod} must use linear raster-resampling`);
      }

      // End-to-end canvas PNG cleaning via tempest-clean:// handler
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = 64;
      srcCanvas.height = 64;
      const sctx = srcCanvas.getContext('2d');
      sctx.clearRect(0, 0, 64, 64);
      sctx.fillStyle = '#435e9f'; // real Memphis periwinkle clutter
      sctx.fillRect(4, 4, 10, 10);
      sctx.fillStyle = '#9b975b'; // real Memphis muddy olive clutter
      sctx.fillRect(20, 4, 10, 10);
      sctx.fillStyle = '#67c9e0'; // real Memphis pale aqua clutter
      sctx.fillRect(36, 4, 10, 10);
      sctx.fillStyle = '#0fbc15'; // 1-px isolated green noise dot
      sctx.fillRect(50, 50, 1, 1);
      sctx.fillStyle = '#00d900'; // genuine storm outer green
      sctx.fillRect(24, 24, 12, 12);
      sctx.fillStyle = '#ff0000'; // genuine 55 dBZ red core
      sctx.fillRect(27, 27, 6, 6);
      const rawPngBlob = await new Promise((resolve) => srcCanvas.toBlob(resolve, 'image/png'));
      const rawPngBytes = await rawPngBlob.arrayBuffer();

      let fetchedUrl = null;
      let fetchedCache = null;
      await withMockFetch(async (url, init) => {
        fetchedUrl = url;
        fetchedCache = init?.cache;
        return new Response(rawPngBytes.slice(0), { status: 200, headers: { 'Content-Type': 'image/png' } });
      }, async () => {
        const tileUrl = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/12.png';
        const res = await protocols['tempest-clean']({ url: `tempest-clean://${tileUrl}` }, new AbortController());
        assertEqual(fetchedUrl, tileUrl, 'Protocol strips tempest-clean:// and fetches underlying HTTPS tile');
        assertEqual(fetchedCache, 'no-store', 'Protocol fetches tile with cache: no-store');
        assert(res && res.data instanceof ArrayBuffer && res.data.byteLength > 32, 'Protocol returns cleaned PNG ArrayBuffer');

        // Decode returned PNG and verify cyan/blue clutter & speckle are alpha=0 while red core is intact!
        const bmp = await createImageBitmap(new Blob([res.data], { type: 'image/png' }));
        try {
          const checkCanvas = document.createElement('canvas');
          checkCanvas.width = bmp.width;
          checkCanvas.height = bmp.height;
          const cctx = checkCanvas.getContext('2d');
          cctx.drawImage(bmp, 0, 0);
          const d = cctx.getImageData(0, 0, 64, 64).data;
          assertEqual(d[(6 * 64 + 6) * 4 + 3], 0, 'Cyan clear-air clutter stripped in encoded PNG');
          assertEqual(d[(6 * 64 + 24) * 4 + 3], 0, 'Light-blue clear-air clutter stripped in encoded PNG');
          assertEqual(d[(50 * 64 + 50) * 4 + 3], 0, 'Isolated 1-px speckle stripped in encoded PNG');
          assertEqual(d[(30 * 64 + 30) * 4 + 3], 255, '55 dBZ red core preserved in encoded PNG');
          assertEqual(d[(30 * 64 + 30) * 4], 255, '55 dBZ red channel preserved in encoded PNG');
        } finally {
          bmp.close();
        }
      });

      // Safe fallback to raw HTTPS bytes on corrupt/undecodable image response (0 console errors!)
      const corruptBytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]).buffer;
      await withMockFetch(async () => {
        return new Response(corruptBytes.slice(0), { status: 200, headers: { 'Content-Type': 'image/png' } });
      }, async () => {
        const res = await protocols['tempest-clean'](
          { url: 'tempest-clean://https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/99.png' },
          new AbortController()
        );
        assertEqual(res.data.byteLength, 8, 'Undecodable tile falls back safely to raw HTTPS bytes without throwing');
      });

      assertEqual(ensureCleanReflectivityProtocol(), true, 'Idempotent protocol check returns true');
      ctrl.destroy();
    } finally {
      window.maplibregl = prevMapLibre;
    }
  });

  test('v1.6.4 iOS Cold-Boot Resilience: deferred maplibregl recovery clears .radar-map-fallback cleanly with zero throw', () => {
    const prevMapLibre = window.maplibregl;
    const container = document.getElementById('radar-map-container');
    try {
      // Simulate user tapping Radar before deferred maplibregl CDN script finishes loading
      delete window.maplibregl;
      const ctrl = new RadarMapController('radar-map-container');
      const firstInit = ctrl.init(34.6581, -88.5667);
      assertEqual(firstInit, false, 'init returns false cleanly when maplibregl is not yet loaded');
      assert(Boolean(container.querySelector('.radar-map-fallback')), 'Fallback notice renders while maplibregl is unavailable');

      // Deferred script now loads -> subsequent init succeeds and removes fallback notice
      const { lib } = makeMockMapLib();
      window.maplibregl = lib;
      const secondInit = ctrl.init(34.6581, -88.5667);
      assertEqual(secondInit, true, 'init recovers cleanly once maplibregl loads');
      assertEqual(container.querySelectorAll('.radar-map-fallback').length, 0, 'Stale .radar-map-fallback notice must be removed on successful map init');
      ctrl.destroy();
    } finally {
      window.maplibregl = prevMapLibre;
      container?.querySelectorAll?.('.radar-map-fallback')?.forEach?.((el) => el.remove());
    }
  });

  test('v1.8.3 Battery Optimization: tempest-clean:// 3m RAM LRU tile cache avoids duplicate PNG fetch & decode', async () => {
    const prevMapLibre = window.maplibregl;
    try {
      clearCleanReflectivityTileCache();
      const { lib } = makeMockMapLib();
      const protocols = {};
      lib.addProtocol = (name, fn) => { protocols[name] = fn; };
      window.maplibregl = lib;
      assertEqual(ensureCleanReflectivityProtocol(), true, 'Protocol registered for LRU test');

      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = 64;
      srcCanvas.height = 64;
      const sctx = srcCanvas.getContext('2d');
      sctx.fillStyle = '#ff0000';
      sctx.fillRect(24, 24, 16, 16);
      const rawPngBlob = await new Promise((resolve) => srcCanvas.toBlob(resolve, 'image/png'));
      const rawPngBytes = await rawPngBlob.arrayBuffer();

      let fetchCount = 0;
      const tileUrl = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/44.png?t=${Date.now()}`;
      await withMockFetch(async () => {
        fetchCount += 1;
        return new Response(rawPngBytes.slice(0), { status: 200, headers: { 'Content-Type': 'image/png' } });
      }, async () => {
        const r1 = await protocols['tempest-clean']({ url: `tempest-clean://${tileUrl}` }, new AbortController());
        const r2 = await protocols['tempest-clean']({ url: `tempest-clean://${tileUrl}` }, new AbortController());
        assertEqual(fetchCount, 1, '2nd request within 3m TTL hits RAM LRU cache without re-fetching');
        assert(r1.data !== r2.data && r1.data.byteLength === r2.data.byteLength, 'Cached return provides independent ArrayBuffer copy');

        clearCleanReflectivityTileCache();
        await protocols['tempest-clean']({ url: `tempest-clean://${tileUrl}` }, new AbortController());
        assertEqual(fetchCount, 2, 'clearCleanReflectivityTileCache() forces fresh tile fetch');
      });
    } finally {
      clearCleanReflectivityTileCache();
      window.maplibregl = prevMapLibre;
    }
  });
});
