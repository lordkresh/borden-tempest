"""
100% Mocked Network Fixtures & Dynamic Scenario Router for Borden Tempest PWA Verification.
Zero live network calls to AWS S3, IEM, Open-Meteo, NWS, SPC, WPC, MapLibre CDN, or Google Fonts.
"""

from __future__ import annotations

import base64
import datetime
import json
import urllib.parse
from typing import Any, Dict, List, Optional

# Minimal valid 1x1 transparent PNG (67 bytes, valid signature + IHDR + IDAT + IEND)
VALID_PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)

# Realistic MapLibre GL mock that tracks sources, layers, events, and errors in-memory
MOCK_MAPLIBRE_JS = r"""
(function () {
  window.__MAPLIBRE_MOCK_INSTANCES__ = [];
  window.__MAPLIBRE_SIMULATE_WEBGL_THROW__ = false;

  class MockSource {
    constructor(id, spec, map = null) {
      this.id = id;
      this.spec = spec;
      this._map = map;
      this.data = spec && spec.data ? spec.data : null;
      this.setDataCount = 0;
    }
    setData(data) {
      this.data = data;
      this.setDataCount += 1;
      if (this.id === 'tempest_wssi' && this._map && this._map._canvas) {
        const ctx = this._map._canvas.getContext('2d');
        if (ctx) {
          const w = this._map._canvas.width || 390;
          const h = this._map._canvas.height || 520;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#070D19';
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
          ctx.lineWidth = 1;
          for (let x = 40; x < w; x += 50) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
          }
          for (let y = 40; y < h; y += 50) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
          }
          const feats = data && Array.isArray(data.features) ? data.features : [];
          if (feats.length) {
            const p = feats[0].properties || {};
            const col = p.wssiColor || '#EF4444';
            ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
            ctx.strokeStyle = col;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.rect(w * 0.18, h * 0.24, w * 0.64, h * 0.50);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#F8FAFC';
            ctx.font = 'bold 13px sans-serif';
            ctx.fillText(`WPC WSSI: ${String(p.impact || 'MAJOR').toUpperCase()}`, w * 0.22, h * 0.33);
            ctx.fillStyle = '#38BDF8';
            ctx.beginPath();
            ctx.arc(w * 0.5, h * 0.5, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#E2E8F0';
            ctx.font = '11px sans-serif';
            ctx.fillText('Booneville, MS (34.66°N, 88.57°W)', w * 0.22, h * 0.56);
          }
        }
      }
    }
  }

  class MockMap {
    constructor(opts) {
      if (window.__MAPLIBRE_SIMULATE_WEBGL_THROW__) {
        throw new Error('Failed to initialize WebGL context (simulated)');
      }
      this.options = opts || {};
      this.container = typeof opts.container === 'string'
        ? document.getElementById(opts.container)
        : opts.container;
      this._sources = new Map();
      this._layers = new Map();
      this._listeners = new Map();
      this._canvas = document.createElement('canvas');
      this._canvas.width = 390;
      this._canvas.height = 560;
      this._canvas.style.width = '100%';
      this._canvas.style.height = '100%';
      if (this.container) {
        this.container.innerHTML = '';
        this.container.appendChild(this._canvas);
      }
      this.removed = false;
      this.resizeCount = 0;
      this.flyToHistory = [];
      this.styleLoadCount = 0;
      window.__MAPLIBRE_MOCK_INSTANCES__.push(this);
      setTimeout(() => {
        if (!this.removed) {
          this.styleLoadCount += 1;
          this._emit('style.load', {});
          this._emit('load', {});
        }
      }, 15);
    }
    on(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
      this._listeners.get(ev).add(fn);
      return this;
    }
    off(ev, fn) {
      if (this._listeners.has(ev)) this._listeners.get(ev).delete(fn);
      return this;
    }
    _emit(ev, payload) {
      const fns = this._listeners.get(ev);
      if (!fns) return;
      for (const fn of [...fns]) {
        fn(payload);
      }
    }
    getCanvas() { return this._canvas; }
    getZoom() { return 7.5; }
    resize() { this.resizeCount += 1; }
    flyTo(opts) { this.flyToHistory.push(opts); }
    setStyle(styleUrl) {
      this._layers.clear();
      this._sources.clear();
      this.options.style = styleUrl;
      setTimeout(() => {
        if (!this.removed) {
          this.styleLoadCount += 1;
          this._emit('style.load', {});
        }
      }, 15);
    }
    addSource(id, spec) {
      if (this._sources.has(id)) throw new Error(`Source "${id}" already exists`);
      this._sources.set(id, new MockSource(id, spec, this));
    }
    getSource(id) { return this._sources.get(id); }
    removeSource(id) { this._sources.delete(id); }
    addLayer(layer, beforeId) {
      if (this._layers.has(layer.id)) throw new Error(`Layer "${layer.id}" already exists`);
      this._layers.set(layer.id, {
        ...layer,
        paint: { ...(layer.paint || {}) },
        layout: { ...(layer.layout || {}) },
        beforeId: beforeId || null
      });
    }
    getLayer(id) { return this._layers.get(id); }
    removeLayer(id) { this._layers.delete(id); }
    setPaintProperty(id, prop, val) {
      const l = this._layers.get(id);
      if (!l) throw new Error(`Layer "${id}" not found`);
      l.paint[prop] = val;
    }
    setLayoutProperty(id, prop, val) {
      const l = this._layers.get(id);
      if (!l) throw new Error(`Layer "${id}" not found`);
      l.layout[prop] = val;
    }
    queryRenderedFeatures() { return []; }
    remove() {
      this.removed = true;
      this._layers.clear();
      this._sources.clear();
      this._listeners.clear();
      if (this.container && this._canvas.parentNode === this.container) {
        this.container.removeChild(this._canvas);
      }
    }
    getStyle() {
      return {
        layers: [...this._layers.values()],
        sources: Object.fromEntries(this._sources.entries())
      };
    }
  }

  window.__MAPLIBRE_MOCK_PROTOCOLS__ = {};
  window.maplibregl = {
    Map: MockMap,
    addProtocol(name, fn) {
      window.__MAPLIBRE_MOCK_PROTOCOLS__[name] = fn;
    },
    removeProtocol(name) {
      delete window.__MAPLIBRE_MOCK_PROTOCOLS__[name];
    }
  };
})();
"""


def _iso_utc(dt: datetime.datetime) -> str:
    return dt.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _iso_om_local_or_utc(dt: datetime.datetime) -> str:
    return dt.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M")


def build_open_meteo_payload(
    now_utc: Optional[datetime.datetime] = None,
    age_minutes: float = 2.0,
    cape: float = 150.0,
    wind10: float = 8.0,
    wind850: float = 18.0,
    wind500: float = 30.0,
    scenario: str = "clear",
) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    base_time = now - datetime.timedelta(minutes=age_minutes)
    # Build 78 hourly slots starting 6h ago so current + 72h winter trajectory matches
    start_hr = (base_time - datetime.timedelta(hours=6)).replace(minute=0, second=0, microsecond=0)
    times = [_iso_utc(start_hr + datetime.timedelta(hours=h)) for h in range(78)]
    n = len(times)
    is_ice_storm = scenario == "winter_ice_storm"
    is_warm_ground = scenario == "winter_warm_ground"
    cur_temp = 28.5 if is_ice_storm else (49.0 if is_warm_ground else 74.2)
    cur_rh = 93 if is_ice_storm else (61 if is_warm_ground else 62)
    cur_app = 17.0 if is_ice_storm else (45.0 if is_warm_ground else 75.0)
    cur_dew = 26.8 if is_ice_storm else (36.0 if is_warm_ground else 60.1)
    cur_precip = 0.10 if is_ice_storm else 0.0
    cur_wmo = 66 if is_ice_storm else (3 if is_warm_ground else 2)
    temp_2m = [74.0] * n
    dew_2m = [60.0] * n
    tw_2m = [65.0] * n
    rh_2m = [62] * n
    app_2m = [75.0] * n
    precip = [0.0] * n
    snowfall = [0.0] * n
    snow_depth = [0.0] * n
    wmo = [2] * n
    t925 = [60.0] * n
    t850 = [54.0] * n
    t700 = [42.0] * n
    frz_m = [3800] * n
    soil0 = [68.0] * n
    soil6 = [66.0] * n
    if is_warm_ground:
        # Exact Booneville warm-ground screenshot scenario:
        # Air 49F -> 34F (0h <= 32F), 0cm 45F / 6cm 48F, 0.2" snow flux during mild 34F mix,
        # 44F/40F aloft at h=6 (mild surface, NOT a warm-nose ice setup).
        cool_curve = [46.0, 43.0, 40.0, 38.0, 36.0, 35.0, 35.0]
        for h in range(n):
            soil0[h] = 45.0
            soil6[h] = 48.0
            if h <= 6:
                temp_2m[h] = 49.0
                dew_2m[h] = 36.0
                tw_2m[h] = 43.0
                rh_2m[h] = 61
                app_2m[h] = 45.0
                t925[h] = 44.0
                t850[h] = 40.0
                t700[h] = 30.0
                frz_m[h] = 2100
                wmo[h] = 3
            elif 7 <= h <= 13:
                t_val = cool_curve[h - 7]
                temp_2m[h] = t_val
                dew_2m[h] = t_val - 6.0
                tw_2m[h] = t_val - 3.0
                rh_2m[h] = 74
                app_2m[h] = t_val - 4.0
                t925[h] = 35.0
                t850[h] = 31.0
                t700[h] = 24.0
                frz_m[h] = 650
                wmo[h] = 3
            elif 14 <= h <= 17:
                temp_2m[h] = 34.0
                dew_2m[h] = 31.0
                tw_2m[h] = 32.8
                rh_2m[h] = 88
                app_2m[h] = 28.0
                t925[h] = 32.5
                t850[h] = 27.0
                t700[h] = 20.0
                frz_m[h] = 420
                precip[h] = 0.03
                snowfall[h] = 0.05
                wmo[h] = 73
            else:
                t_val = min(46.0, 36.0 + (h - 18) * 0.5)
                temp_2m[h] = t_val
                dew_2m[h] = t_val - 7.0
                tw_2m[h] = t_val - 3.5
                rh_2m[h] = 68
                app_2m[h] = t_val - 3.0
                t925[h] = 38.0
                t850[h] = 35.0
                t700[h] = 28.0
                frz_m[h] = 1500
                wmo[h] = 2
    elif is_ice_storm:
        # idx 6 aligns with current hour (relHr === 0):
        # h=6..9 FREEZING_RAIN (0.3906" * 0.85 = 0.332"), h=10..11 SLEET (2 * 0.06 * 0.15 = 0.018") => exact 0.35" glaze,
        # h=12..15 SNOW (2.4"), h=16..20 dry sunset REFREEZE black ice (8h liquid buffer).
        for h in range(n):
            temp_2m[h] = 28.5 if h <= 9 else (26.5 if h <= 11 else (25.0 if h <= 15 else 26.0))
            dew_2m[h] = temp_2m[h] - 1.5
            tw_2m[h] = temp_2m[h] - 1.0
            rh_2m[h] = 93 if h <= 15 else 80
            app_2m[h] = temp_2m[h] - 11.5
            soil0[h] = 30.0 if h <= 9 else 28.5
            soil6[h] = 31.5
            t700[h] = 22.0
            if 6 <= h <= 9:
                precip[h] = [0.10, 0.10, 0.10, 0.0906][h - 6]
                wmo[h] = 66
                t925[h] = 30.2
                t850[h] = 36.0
                frz_m[h] = 580
            elif 10 <= h <= 11:
                precip[h] = 0.06
                wmo[h] = 79
                t925[h] = 27.0
                t850[h] = 35.0
                frz_m[h] = 480
            elif 12 <= h <= 15:
                precip[h] = 0.06
                snowfall[h] = 0.6
                snow_depth[h] = round((h - 11) * 0.05, 2)
                wmo[h] = 73
                t925[h] = 24.0
                t850[h] = 23.0
                frz_m[h] = 0
            else:
                wmo[h] = 3
                t925[h] = 25.0
                t850[h] = 24.0
                frz_m[h] = 0
                snow_depth[h] = 0.20 if h > 15 else 0.0
    return {
        "latitude": 34.6581,
        "longitude": -88.5667,
        "utc_offset_seconds": 0,
        "timezone": "GMT",
        "timezone_abbreviation": "GMT",
        "current_units": {
            "time": "iso8601",
            "temperature_2m": "°F",
            "wind_speed_10m": "mp/h",
        },
        "current": {
            "time": _iso_utc(base_time),
            "temperature_2m": cur_temp,
            "relative_humidity_2m": cur_rh,
            "apparent_temperature": cur_app,
            "dew_point_2m": cur_dew,
            "precipitation": cur_precip,
            "rain": 0.0,
            "snowfall": 0.0,
            "weather_code": cur_wmo,
            "cloud_cover": 95 if is_ice_storm else (85 if is_warm_ground else 35),
            "pressure_msl": 1011.2 if is_ice_storm else 1015.4,
            "surface_pressure": 994.0 if is_ice_storm else 998.2,
            "wind_speed_10m": wind10,
            "wind_direction_10m": 30 if is_ice_storm else (340 if is_warm_ground else 190),
            "wind_gusts_10m": wind10 + 8 if is_ice_storm else wind10 + 5,
        },
        "hourly_units": {
            "time": "iso8601",
            "temperature_2m": "°F",
            "wet_bulb_temperature_2m": "°F",
            "temperature_925hPa": "°F",
            "temperature_850hPa": "°F",
            "snowfall": "inch",
            "snow_depth": "ft",
            "wind_speed_10m": "mp/h",
            "freezing_level_height": "m",
        },
        "hourly": {
            "time": times,
            "temperature_2m": temp_2m,
            "dew_point_2m": dew_2m,
            "wet_bulb_temperature_2m": tw_2m,
            "relative_humidity_2m": rh_2m,
            "apparent_temperature": app_2m,
            "precipitation_probability": [
                90 if (is_ice_storm and 6 <= i <= 15) else (55 if (is_warm_ground and 14 <= i <= 17) else 15)
                for i in range(n)
            ],
            "precipitation": precip,
            "rain": [0.0] * n,
            "showers": [0.0] * n,
            "snowfall": snowfall,
            "snow_depth": snow_depth,
            "weather_code": wmo,
            "pressure_msl": [1011.2 if is_ice_storm else 1015.4] * n,
            "surface_pressure": [994.0 if is_ice_storm else 998.2] * n,
            "visibility": [4828.0 if is_ice_storm else 16093.44] * n,
            "wind_speed_10m": [wind10] * n,
            "wind_direction_10m": [30 if is_ice_storm else (340 if is_warm_ground else 190)] * n,
            "temperature_925hPa": t925,
            "wind_speed_925hPa": [(wind10 + wind850) / 2.0] * n,
            "wind_direction_925hPa": [210] * n,
            "temperature_850hPa": t850,
            "wind_speed_850hPa": [wind850] * n,
            "wind_direction_850hPa": [230] * n,
            "wind_speed_700hPa": [(wind850 + wind500) / 2.0] * n,
            "wind_direction_700hPa": [250] * n,
            "wind_speed_500hPa": [wind500] * n,
            "wind_direction_500hPa": [265] * n,
            "temperature_700hPa": t700,
            "temperature_500hPa": [10.0] * n,
            "geopotential_height_700hPa": [3100] * n,
            "geopotential_height_500hPa": [5750] * n,
            "wind_gusts_10m": [wind10 + 6] * n,
            "cape": [0.0 if (is_ice_storm or is_warm_ground) else cape] * n,
            "convective_inhibition": [-15] * n,
            "freezing_level_height": frz_m,
            "soil_temperature_0cm": soil0,
            "soil_temperature_6cm": soil6,
        },
    }


def build_open_meteo_winter_models_payload(
    now_utc: Optional[datetime.datetime] = None,
    scenario: str = "clear",
    age_minutes: float = 2.0,
    is_denver: bool = False,
) -> Dict[str, Any]:
    """
    Full 4-model Open-Meteo ensemble payload (ncep_hrrr_conus, ncep_nbm_conus, ecmwf_ifs025, gfs_global)
    covering all 41 hourly fields per Spec §2.2 (soil temps strictly non-null only in ecmwf_ifs025).
    """
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    cape = 2100.0 if scenario == "weather_systems_rich" else 150.0
    w10 = 16.0 if scenario == "weather_systems_rich" else 8.0
    w850 = 48.0 if scenario == "weather_systems_rich" else 18.0
    w500 = 68.0 if scenario == "weather_systems_rich" else 30.0
    base = build_open_meteo_payload(
        now_utc=now,
        age_minutes=age_minutes,
        cape=cape,
        wind10=w10,
        wind850=w850,
        wind500=w500,
        scenario=scenario,
    )
    bh = base["hourly"]
    times = bh["time"]
    n = len(times)
    nulls = [None] * n
    is_warm = scenario == "winter_warm_ground"
    is_ice = scenario == "winter_ice_storm"

    def _shift(arr: List[Any], delta: float) -> List[Any]:
        return [round(v + delta, 2) if isinstance(v, (int, float)) else v for v in arr]

    def _scale(arr: List[Any], mult: float) -> List[Any]:
        return [round(v * mult, 4) if isinstance(v, (int, float)) else v for v in arr]

    hourly: Dict[str, Any] = {"time": times}
    hourly_units: Dict[str, str] = {"time": "iso8601"}

    model_specs = [
        ("ncep_hrrr_conus", 0.0, 1.0, 1.5 if is_warm else 1.0, True, False, True),
        ("ncep_nbm_conus", 0.6, 0.9, 0.3 if is_warm else 1.0, False, False, False),
        ("ecmwf_ifs025", -0.4, 1.05, 2.2 if is_warm else 1.0, True, True, False),
        ("ecmwf_aifs025_single", -0.2, 1.0, 1.2 if is_warm else 1.0, True, True, False),
        ("icon_global", 0.2, 1.0, 1.1 if is_warm else 1.0, True, True, False),
        ("gfs_global", 0.3, 0.95, 0.5 if is_warm else 1.0, True, False, True),
    ]

    for slug, dt_f, qpf_m, sn_m, has_upper, has_soil, has_cin in model_specs:
        t2 = _shift(bh["temperature_2m"], dt_f - (12.0 if is_denver else 0.0))
        td2 = _shift(bh["dew_point_2m"], dt_f - (12.0 if is_denver else 0.0))
        tw2 = _shift(bh["wet_bulb_temperature_2m"], dt_f - (12.0 if is_denver else 0.0))
        hourly[f"temperature_2m_{slug}"] = t2
        hourly[f"dew_point_2m_{slug}"] = td2
        hourly[f"wet_bulb_temperature_2m_{slug}"] = tw2
        hourly[f"relative_humidity_2m_{slug}"] = list(bh["relative_humidity_2m"])
        hourly[f"apparent_temperature_{slug}"] = _shift(bh["apparent_temperature"], dt_f)
        hourly[f"precipitation_{slug}"] = _scale(bh["precipitation"], 1.0 if is_ice else qpf_m)
        hourly[f"rain_{slug}"] = list(bh["rain"])
        hourly[f"showers_{slug}"] = list(bh["showers"])
        hourly[f"snowfall_{slug}"] = _scale(bh["snowfall"], 1.0 if is_ice else sn_m)
        hourly[f"snow_depth_{slug}"] = list(bh["snow_depth"])
        hourly[f"precipitation_probability_{slug}"] = list(bh["precipitation_probability"])
        hourly[f"weather_code_{slug}"] = list(bh["weather_code"])
        hourly[f"cloud_cover_{slug}"] = [85 if is_warm else (95 if is_ice else 35)] * n
        hourly[f"visibility_{slug}"] = list(bh["visibility"]) if slug != "ecmwf_ifs025" else list(nulls)
        hourly[f"wind_speed_10m_{slug}"] = list(bh["wind_speed_10m"])
        hourly[f"wind_direction_10m_{slug}"] = list(bh["wind_direction_10m"])
        hourly[f"wind_gusts_10m_{slug}"] = list(bh["wind_gusts_10m"])
        hourly[f"pressure_msl_{slug}"] = list(bh["pressure_msl"])
        hourly[f"surface_pressure_{slug}"] = list(bh["surface_pressure"])
        hourly[f"shortwave_radiation_{slug}"] = [120 if (is_warm and 14 <= i <= 17) else 0 for i in range(n)]
        hourly[f"freezing_level_height_{slug}"] = list(bh["freezing_level_height"]) if has_cin else list(nulls)
        hourly[f"soil_temperature_0cm_{slug}"] = list(bh["soil_temperature_0cm"]) if has_soil else list(nulls)
        hourly[f"soil_temperature_6cm_{slug}"] = list(bh["soil_temperature_6cm"]) if has_soil else list(nulls)
        hourly[f"cape_{slug}"] = list(bh["cape"])
        hourly[f"lifted_index_{slug}"] = ([-6.0 if scenario == "weather_systems_rich" else 2.5] * n) if has_cin else list(nulls)
        hourly[f"convective_inhibition_{slug}"] = list(bh["convective_inhibition"]) if has_cin else list(nulls)
        hourly[f"temperature_925hPa_{slug}"] = list(bh["temperature_925hPa"]) if has_upper else list(nulls)
        hourly[f"temperature_850hPa_{slug}"] = list(bh["temperature_850hPa"]) if has_upper else list(nulls)
        hourly[f"temperature_700hPa_{slug}"] = list(bh["temperature_700hPa"]) if has_upper else list(nulls)
        hourly[f"temperature_500hPa_{slug}"] = list(bh["temperature_500hPa"]) if has_upper else list(nulls)
        hourly[f"geopotential_height_700hPa_{slug}"] = list(bh["geopotential_height_700hPa"]) if has_upper else list(nulls)
        hourly[f"geopotential_height_500hPa_{slug}"] = list(bh["geopotential_height_500hPa"]) if has_upper else list(nulls)
        hourly[f"wind_speed_925hPa_{slug}"] = list(bh["wind_speed_925hPa"]) if has_upper else list(nulls)
        hourly[f"wind_direction_925hPa_{slug}"] = list(bh["wind_direction_925hPa"]) if has_upper else list(nulls)
        hourly[f"wind_speed_850hPa_{slug}"] = list(bh["wind_speed_850hPa"]) if has_upper else list(nulls)
        hourly[f"wind_direction_850hPa_{slug}"] = list(bh["wind_direction_850hPa"]) if has_upper else list(nulls)
        hourly[f"wind_speed_700hPa_{slug}"] = list(bh["wind_speed_700hPa"]) if has_upper else list(nulls)
        hourly[f"wind_direction_700hPa_{slug}"] = list(bh["wind_direction_700hPa"]) if has_upper else list(nulls)
        hourly[f"wind_speed_500hPa_{slug}"] = list(bh["wind_speed_500hPa"]) if has_upper else list(nulls)
        hourly[f"wind_direction_500hPa_{slug}"] = list(bh["wind_direction_500hPa"]) if has_upper else list(nulls)
        hourly[f"is_day_{slug}"] = [1] * n

        hourly_units[f"temperature_2m_{slug}"] = "°F"
        hourly_units[f"wet_bulb_temperature_2m_{slug}"] = "°F"
        hourly_units[f"temperature_925hPa_{slug}"] = "°F"
        hourly_units[f"temperature_850hPa_{slug}"] = "°F"
        hourly_units[f"temperature_700hPa_{slug}"] = "°F"
        hourly_units[f"temperature_500hPa_{slug}"] = "°F"
        hourly_units[f"snowfall_{slug}"] = "inch"
        hourly_units[f"snow_depth_{slug}"] = "ft"
        hourly_units[f"wind_speed_10m_{slug}"] = "mp/h"
        hourly_units[f"wind_speed_500hPa_{slug}"] = "mp/h"
        hourly_units[f"freezing_level_height_{slug}"] = "m"
        hourly_units[f"visibility_{slug}"] = "m"

    out: Dict[str, Any] = {
        "latitude": 39.7392 if is_denver else 34.6579,
        "longitude": -104.9903 if is_denver else -88.5667,
        "elevation": 1609.0 if is_denver else 146.0,
        "utc_offset_seconds": 0,
        "timezone": "America/Denver" if is_denver else "America/Chicago",
        "timezone_abbreviation": "MST" if is_denver else "CST",
        "hourly_units": hourly_units,
        "hourly": hourly,
    }
    if scenario == "stale_open_meteo":
        out["current"] = base["current"]
        out["current_units"] = base["current_units"]
    return out


def build_nws_points_payload(is_denver: bool = False) -> Dict[str, Any]:
    if is_denver:
        return {
            "properties": {
                "cwa": "BOU",
                "gridId": "BOU",
                "gridX": 62,
                "gridY": 60,
                "radarStation": "KFTG",
                "timeZone": "America/Denver",
                "forecastZone": "https://api.weather.gov/zones/forecast/COZ040",
                "county": "https://api.weather.gov/zones/county/COC031",
                "forecast": "https://api.weather.gov/gridpoints/BOU/62,60/forecast",
                "forecastHourly": "https://api.weather.gov/gridpoints/BOU/62,60/forecast/hourly",
                "forecastGridData": "https://api.weather.gov/gridpoints/BOU/62,60",
                "observationStations": "https://api.weather.gov/gridpoints/BOU/62,60/stations",
                "relativeLocation": {
                    "properties": {"city": "Denver", "state": "CO"}
                },
            }
        }
    return {
        "properties": {
            "cwa": "MEG",
            "gridId": "MEG",
            "gridX": 97,
            "gridY": 47,
            "radarStation": "KGWX",
            "timeZone": "America/Chicago",
            "forecastZone": "https://api.weather.gov/zones/forecast/MSZ009",
            "county": "https://api.weather.gov/zones/county/MSC117",
            "forecast": "https://api.weather.gov/gridpoints/MEG/97,47/forecast",
            "forecastHourly": "https://api.weather.gov/gridpoints/MEG/97,47/forecast/hourly",
            "forecastGridData": "https://api.weather.gov/gridpoints/MEG/97,47",
            "observationStations": "https://api.weather.gov/gridpoints/MEG/97,47/stations",
            "relativeLocation": {
                "properties": {"city": "Booneville", "state": "MS"}
            },
        }
    }


def build_nws_griddata_payload(
    now_utc: Optional[datetime.datetime] = None,
    scenario: str = "clear",
    is_denver: bool = False,
) -> Dict[str, Any]:
    now_exact = now_utc or datetime.datetime.now(datetime.timezone.utc)
    now = now_exact.replace(minute=0, second=0, microsecond=0)
    span6 = f"{_iso_utc(now)}/PT6H"
    span48 = f"{_iso_utc(now)}/PT48H"
    elev_m = 1609.0 if is_denver else 146.0
    if scenario == "winter_warm_ground":
        span12 = f"{_iso_utc(now_exact)}/PT12H"
        return {
            "properties": {
                "elevation": {"value": 146.0, "unitCode": "wmoUnit:m"},
                "temperature": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": 3.5}]},
                "dewpoint": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": 1.0}]},
                "probabilityOfPrecipitation": {"uom": "wmoUnit:percent", "values": [{"validTime": span12, "value": 45}]},
                "windSpeed": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 14.0}]},
                "windGust": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 24.0}]},
                "snowfallAmount": {"uom": "wmoUnit:mm", "values": [{"validTime": span12, "value": 5.08}]},
                "iceAccumulation": {"uom": "wmoUnit:mm", "values": [{"validTime": span12, "value": 0.0}]},
                "windChill": {"uom": "wmoUnit:degC", "values": [{"validTime": span12, "value": 1.1}]},
                "snowLevel": {"uom": "wmoUnit:m", "values": [{"validTime": span12, "value": 450}]},
                "quantitativePrecipitation": {"uom": "wmoUnit:mm", "values": [{"validTime": span12, "value": 3.05}]},
                "weather": {"values": []},
            }
        }
    if scenario == "winter_ice_storm":
        span12 = f"{_iso_utc(now_exact)}/PT12H"
        span_fz = f"{_iso_utc(now)}/PT4H"
        span_sl = f"{_iso_utc(now + datetime.timedelta(hours=4))}/PT2H"
        span_sn = f"{_iso_utc(now + datetime.timedelta(hours=6))}/PT4H"
        return {
            "properties": {
                "elevation": {"value": 146.0, "unitCode": "wmoUnit:m"},
                "temperature": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": -2.2}]},
                "dewpoint": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": -3.1}]},
                "probabilityOfPrecipitation": {"uom": "wmoUnit:percent", "values": [{"validTime": span12, "value": 95}]},
                "windSpeed": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 18.0}]},
                "windGust": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 29.0}]},
                "snowfallAmount": {"uom": "wmoUnit:mm", "values": [{"validTime": span_sn, "value": 60.96}]},
                "iceAccumulation": {"uom": "wmoUnit:mm", "values": [{"validTime": span_fz, "value": 8.89}]},
                "windChill": {"uom": "wmoUnit:degC", "values": [{"validTime": span12, "value": -12.0}]},
                "snowLevel": {"uom": "wmoUnit:m", "values": [{"validTime": span12, "value": 150}]},
                "quantitativePrecipitation": {"uom": "wmoUnit:mm", "values": [{"validTime": span_fz, "value": 10.0}, {"validTime": span_sl, "value": 3.0}, {"validTime": span_sn, "value": 6.0}]},
                "weather": {
                    "values": [
                        {"validTime": span_fz, "value": [{"weather": "freezing_rain"}]},
                        {"validTime": span_sl, "value": [{"weather": "sleet"}]},
                        {"validTime": span_sn, "value": [{"weather": "snow"}]},
                    ]
                },
            }
        }
    return {
        "properties": {
            "elevation": {"value": elev_m, "unitCode": "wmoUnit:m"},
            "temperature": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": 16.0 if is_denver else 23.0}]},
            "dewpoint": {"uom": "wmoUnit:degC", "values": [{"validTime": span48, "value": 15.5}]},
            "probabilityOfPrecipitation": {"uom": "wmoUnit:percent", "values": [{"validTime": span48, "value": 15}]},
            "windSpeed": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 13.0}]},
            "windGust": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": span48, "value": 21.0}]},
            "snowfallAmount": {"uom": "wmoUnit:mm", "values": [{"validTime": span6, "value": 0.0}]},
            "iceAccumulation": {"uom": "wmoUnit:mm", "values": [{"validTime": span6, "value": 0.0}]},
            "windChill": {"uom": "wmoUnit:degC", "values": [{"validTime": span6, "value": 20.0}]},
            "snowLevel": {"uom": "wmoUnit:m", "values": [{"validTime": span6, "value": 3600}]},
            "quantitativePrecipitation": {"uom": "wmoUnit:mm", "values": [{"validTime": span6, "value": 0.0}]},
            "weather": {"values": []},
        }
    }


def build_nws_forecast_payload(now_utc: Optional[datetime.datetime] = None, scenario: str = "clear") -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    is_ice = scenario == "winter_ice_storm"
    is_warm = scenario == "winter_warm_ground"
    periods = []
    for i in range(6):
        st = now + datetime.timedelta(hours=i * 12)
        en = st + datetime.timedelta(hours=12)
        periods.append({
            "number": i + 1,
            "name": ["Today", "Tonight", "Tomorrow", "Tomorrow Night", "Day 3", "Day 3 Night"][i],
            "startTime": _iso_utc(st),
            "endTime": _iso_utc(en),
            "isDaytime": i % 2 == 0,
            "temperature": (29 if i % 2 == 0 else 22) if is_ice else ((49 if i % 2 == 0 else 35) if is_warm else (75 if i % 2 == 0 else 58)),
            "temperatureUnit": "F",
            "windSpeed": "12 mph" if is_ice else "10 mph",
            "windDirection": "NNE" if is_ice else ("NW" if is_warm else "S"),
            "shortForecast": "Freezing Rain and Sleet" if is_ice else ("Cloudy, Chance Light Mix" if is_warm else "Partly Cloudy"),
            "detailedForecast": "Freezing rain and ice accretion near 0.35 in with bridges icing." if is_ice else ("Cool and cloudy with brief non-accumulating flakes melting on warm ground." if is_warm else "Partly cloudy with mild south winds."),
            "probabilityOfPrecipitation": {"value": 95 if is_ice else (40 if is_warm else 15)},
        })
    return {"properties": {"periods": periods}}


def build_nws_hourly_payload(now_utc: Optional[datetime.datetime] = None, scenario: str = "clear") -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    is_ice = scenario == "winter_ice_storm"
    is_warm = scenario == "winter_warm_ground"
    periods = []
    for i in range(24):
        st = now + datetime.timedelta(hours=i)
        en = st + datetime.timedelta(hours=1)
        periods.append({
            "number": i + 1,
            "startTime": _iso_utc(st),
            "endTime": _iso_utc(en),
            "isDaytime": True,
            "temperature": 28 if is_ice else (max(34, 49 - i) if is_warm else 74),
            "temperatureUnit": "F",
            "windSpeed": "11 mph" if is_ice else "8 mph",
            "windDirection": "NE" if is_ice else ("NW" if is_warm else "S"),
            "shortForecast": "Freezing Rain" if is_ice else ("Mostly Cloudy" if is_warm else "Partly Cloudy"),
            "probabilityOfPrecipitation": {"value": 90 if is_ice else (35 if is_warm else 10)},
        })
    return {"properties": {"periods": periods}}


def build_nws_stations_payload(is_denver: bool = False) -> Dict[str, Any]:
    if is_denver:
        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [-104.67, 39.86]},
                    "properties": {
                        "stationIdentifier": "KDEN",
                        "name": "Denver International Airport",
                        "elevation": {"value": 1655.0, "unitCode": "wmoUnit:m"},
                    },
                }
            ],
        }
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [-88.60, 34.91]},
                "properties": {
                    "stationIdentifier": "KCRX",
                    "name": "Roscoe Turner Airport, Corinth",
                    "elevation": {"value": 129.5, "unitCode": "wmoUnit:m"},
                },
            },
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [-88.77, 34.27]},
                "properties": {
                    "stationIdentifier": "KTUP",
                    "name": "Tupelo Regional Airport",
                    "elevation": {"value": 106.0, "unitCode": "wmoUnit:m"},
                },
            },
        ],
    }


def build_nws_observation_payload(now_utc: Optional[datetime.datetime] = None, age_minutes: float = 4.0, scenario: str = "clear") -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    ts = now - datetime.timedelta(minutes=age_minutes)
    is_ice = scenario == "winter_ice_storm"
    is_warm = scenario == "winter_warm_ground"
    return {
        "properties": {
            "timestamp": _iso_utc(ts),
            "textDescription": "Freezing Rain" if is_ice else ("Overcast" if is_warm else "Partly Cloudy"),
            "temperature": {"value": -2.0 if is_ice else (9.44 if is_warm else 23.3), "unitCode": "wmoUnit:degC"},
            "dewpoint": {"value": -2.8 if is_ice else (2.22 if is_warm else 15.5), "unitCode": "wmoUnit:degC"},
            "relativeHumidity": {"value": 94.0 if is_ice else (61.0 if is_warm else 61.0)},
            "windDirection": {"value": 30 if is_ice else (340 if is_warm else 190)},
            "windSpeed": {"value": 17.7 if is_ice else 12.9, "unitCode": "wmoUnit:km_h-1"},
            "windGust": {"value": None},
            "barometricPressure": {"value": 101120 if is_ice else 101540},
            "seaLevelPressure": {"value": 101120 if is_ice else 101540},
            "visibility": {"value": 3218 if is_ice else 16093},
        }
    }


def build_tornado_warning_feature(
    now_utc: Optional[datetime.datetime] = None,
    alert_id: str = "urn:oid:2.49.0.1.840.0.tempest.tor.001",
    expired: bool = False,
    cancelled: bool = False,
) -> Dict[str, Any]:
    """Synthetic Tornado Warning polygon directly enclosing Booneville, MS (34.6581, -88.5667)."""
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    sent = now - datetime.timedelta(minutes=5)
    expires = (now - datetime.timedelta(minutes=2)) if expired else (now + datetime.timedelta(minutes=30))
    return {
        "id": alert_id,
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[
                [-88.75, 34.55],
                [-88.40, 34.55],
                [-88.40, 34.78],
                [-88.75, 34.78],
                [-88.75, 34.55],
            ]],
        },
        "properties": {
            "id": alert_id,
            "event": "Tornado Warning",
            "status": "Cancel" if cancelled else "Actual",
            "messageType": "Cancel" if cancelled else "Alert",
            "severity": "Extreme",
            "urgency": "Immediate",
            "sent": _iso_utc(sent),
            "effective": _iso_utc(sent),
            "expires": _iso_utc(expires),
            "ends": _iso_utc(expires),
            "headline": "Tornado Warning issued for Prentiss County MS until further notice",
            "description": "A confirmed large and extremely dangerous tornado was located near Booneville moving northeast at 40 mph.",
            "instruction": "TAKE COVER NOW! Move to an interior room on the lowest floor of a sturdy building.",
            "areaDesc": "Prentiss, MS",
            "senderName": "NWS Memphis TN",
            "parameters": {
                "tornadoDetection": ["OBSERVED"],
                "tornadoDamageThreat": ["CONSIDERABLE"],
                "eventMotionDescription": ["2026-11-23T22:00:00-00:00...storm...225DEG...35KT"],
            },
        },
    }


def build_expired_and_superseded_alerts(now_utc: Optional[datetime.datetime] = None) -> List[Dict[str, Any]]:
    """Includes an expired warning and a superseded severe warning pair to verify purging."""
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    expired_warn = {
        "id": "urn:oid:2.49.0.1.840.0.tempest.expired.001",
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[-88.8, 34.5], [-88.3, 34.5], [-88.3, 34.8], [-88.8, 34.8], [-88.8, 34.5]]],
        },
        "properties": {
            "id": "urn:oid:2.49.0.1.840.0.tempest.expired.001",
            "event": "Severe Thunderstorm Warning",
            "status": "Actual",
            "messageType": "Alert",
            "sent": _iso_utc(now - datetime.timedelta(minutes=50)),
            "effective": _iso_utc(now - datetime.timedelta(minutes=50)),
            "expires": _iso_utc(now - datetime.timedelta(minutes=10)),
            "ends": _iso_utc(now - datetime.timedelta(minutes=10)),
            "headline": "EXPIRED Severe Thunderstorm Warning",
            "description": "This warning already expired 10 minutes ago.",
            "areaDesc": "Prentiss, MS",
            "senderName": "NWS Memphis TN",
            "parameters": {},
        },
    }
    superseded_old = {
        "id": "urn:oid:2.49.0.1.840.0.tempest.superseded.old",
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[-88.8, 34.5], [-88.3, 34.5], [-88.3, 34.8], [-88.8, 34.8], [-88.8, 34.5]]],
        },
        "properties": {
            "id": "urn:oid:2.49.0.1.840.0.tempest.superseded.old",
            "event": "Severe Thunderstorm Warning",
            "status": "Actual",
            "messageType": "Alert",
            "sent": _iso_utc(now - datetime.timedelta(minutes=15)),
            "effective": _iso_utc(now - datetime.timedelta(minutes=15)),
            "expires": _iso_utc(now + datetime.timedelta(minutes=20)),
            "ends": _iso_utc(now + datetime.timedelta(minutes=20)),
            "headline": "SUPERSEDED Severe Thunderstorm Warning",
            "description": "Should be purged because cancelled by newer reference.",
            "areaDesc": "Prentiss, MS",
            "senderName": "NWS Memphis TN",
            "parameters": {},
        },
    }
    cancel_ref = {
        "id": "urn:oid:2.49.0.1.840.0.tempest.superseded.cancel",
        "type": "Feature",
        "geometry": None,
        "properties": {
            "id": "urn:oid:2.49.0.1.840.0.tempest.superseded.cancel",
            "event": "Severe Thunderstorm Warning",
            "status": "Actual",
            "messageType": "Cancel",
            "sent": _iso_utc(now - datetime.timedelta(minutes=3)),
            "effective": _iso_utc(now - datetime.timedelta(minutes=3)),
            "expires": _iso_utc(now + datetime.timedelta(minutes=15)),
            "references": [
                {
                    "@id": "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.tempest.superseded.old",
                    "identifier": "urn:oid:2.49.0.1.840.0.tempest.superseded.old",
                    "sender": "w-nws.webmaster@noaa.gov",
                    "sent": _iso_utc(now - datetime.timedelta(minutes=15)),
                }
            ],
            "headline": "Cancel notice for superseded warning",
            "areaDesc": "Prentiss, MS",
            "senderName": "NWS Memphis TN",
            "parameters": {},
        },
    }
    return [expired_warn, superseded_old, cancel_ref]


def build_iem_radar_scans(now_utc: Optional[datetime.datetime] = None, latest_age_minutes: float = 3.0) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    latest = now - datetime.timedelta(minutes=latest_age_minutes)
    scans = []
    for i in range(9, -1, -1):
        ts = latest - datetime.timedelta(minutes=i * 5)
        scans.append({"ts": ts.strftime("%Y-%m-%dT%H:%MZ")})
    return {"scans": scans}


def build_rich_storm_cells(now_utc: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [-88.62, 34.60]},
                "properties": {
                    "nexrad": "KGWX",
                    "storm_id": "K4",
                    "valid": _iso_utc(now - datetime.timedelta(minutes=2)),
                    "tvs": "TVS",
                    "meso": "M4",
                    "max_dbz": 66,
                    "max_dbz_height": 22,
                    "max_size": 1.75,
                    "poh": 90,
                    "posh": 80,
                    "vil": 58,
                    "top": 52,
                    "drct": 225,
                    "sknt": 38,
                    "range": 62,
                },
            }
        ],
    }


def build_rich_lsr(now_utc: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [-88.48, 34.72]},
                "properties": {
                    "typetext": "TORNADO",
                    "magnitude": 0,
                    "unit": "",
                    "city": "Booneville",
                    "county": "PRENTISS",
                    "state": "MS",
                    "source": "TRAINED SPOTTER",
                    "valid": _iso_utc(now - datetime.timedelta(minutes=6)),
                    "remark": "Large cone tornado observed crossing Highway 45 northeast of Booneville.",
                },
            }
        ],
    }


def build_rich_watch(now_utc: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]]],
                },
                "properties": {
                    "num": 412,
                    "type": "TOR",
                    "is_pds": True,
                    "pds": "Y",
                    "issue": _iso_utc(now - datetime.timedelta(minutes=45)),
                    "expire": _iso_utc(now + datetime.timedelta(hours=4)),
                    "max_hail": "2.5 in",
                    "max_gust": "75 mph",
                },
            }
        ],
    }


def build_rich_mcd(now_utc: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-89.2, 34.2], [-88.0, 34.2], [-88.0, 35.1], [-89.2, 35.1], [-89.2, 34.2]]],
                },
                "properties": {
                    "num": 1984,
                    "watch_confidence": "80%",
                    "concerning": "Tornado Watch 412 — Intense Supercells",
                    "issue": _iso_utc(now - datetime.timedelta(minutes=20)),
                    "expire": _iso_utc(now + datetime.timedelta(hours=2)),
                    "discussion": "Strong low-level shear and 0-1 km SRH > 300 m2/s2 support long-track supercells across NE Mississippi.",
                },
            }
        ],
    }


def build_rich_spc_outlook() -> Dict[str, Any]:
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-89.6, 33.8], [-87.5, 33.8], [-87.5, 35.5], [-89.6, 35.5], [-89.6, 33.8]]],
                },
                "properties": {"LABEL": "MDT", "LABEL2": "Moderate Risk"},
            }
        ],
    }


def build_rich_wpc_flood(now_utc: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-89.3, 34.1], [-87.9, 34.1], [-87.9, 35.2], [-89.3, 35.2], [-89.3, 34.1]]],
                },
                "properties": {
                    "OUTLOOK": "ENH",
                    "LABEL": "MDT",
                    "VALID": _iso_utc(now - datetime.timedelta(hours=1)),
                    "EXPIRE": _iso_utc(now + datetime.timedelta(hours=8)),
                },
            }
        ],
    }


class MockWeatherRouter:
    """
    Intercepts all external URLs requested by headless Chrome / Service Worker
    and serves deterministic mocked responses.
    """

    def __init__(self, scenario: str = "clear"):
        self.scenario = scenario
        self.request_counts: Dict[str, int] = {}

    def set_scenario(self, scenario: str) -> None:
        self.scenario = scenario

    def handle(self, url: str, method: str, req: Dict[str, Any]) -> Dict[str, Any]:
        self.request_counts[url] = self.request_counts.get(url, 0) + 1
        parsed = urllib.parse.urlsplit(url)
        host = (parsed.hostname or "").lower()
        path = parsed.path or ""

        # Strict block mode for pure unit tests (any external call = live leakage!)
        if self.scenario == "strict_block":
            return {"leak": True, "reason": f"Live external request in strict_block mode: {url}"}

        # Static third-party UI dependencies (mocked cleanly offline)
        if host in ("fonts.googleapis.com", "fonts.gstatic.com"):
            return {"status": 200, "content_type": "text/css; charset=utf-8", "body": "/* mocked fonts */"}

        if host == "unpkg.com" and "maplibre-gl" in path:
            if path.endswith(".css"):
                return {"status": 200, "content_type": "text/css; charset=utf-8", "body": "/* mocked maplibre css */"}
            return {"status": 200, "content_type": "application/javascript; charset=utf-8", "body": MOCK_MAPLIBRE_JS}

        if host == "tiles.openfreemap.org":
            return {"status": 200, "content_type": "application/json", "body": {"version": 8, "sources": {}, "layers": []}}

        # Offline / 503 failure simulation for all weather & radar APIs
        if self.scenario == "offline_503":
            if "tile.py" in path or host.endswith("amazonaws.com"):
                return {"status": 503, "content_type": "text/plain", "body": "Service Unavailable"}
            return {"fail": "InternetDisconnected"}

        if self.scenario == "http_503":
            return {"status": 503, "content_type": "application/json", "body": {"error": "Upstream 503"}}

        now = datetime.datetime.now(datetime.timezone.utc)
        delay_ms = 500 if self.scenario == "slow_3g" else 0

        def _resp(payload: Dict[str, Any]) -> Dict[str, Any]:
            if delay_ms > 0:
                payload = {**payload, "delay_ms": delay_ms}
            return payload

        # Open-Meteo Forecast API (static/meta.json, 4-model ensemble, & legacy single-model)
        if host == "api.open-meteo.com":
            if path.endswith("/static/meta.json"):
                init_ts = int((now - datetime.timedelta(hours=1)).replace(minute=0, second=0, microsecond=0).timestamp())
                return _resp({
                    "status": 200,
                    "content_type": "application/json; charset=utf-8",
                    "body": {
                        "last_run_initialisation_time": init_ts,
                        "last_run_availability_time": init_ts + 2400,
                        "update_interval_seconds": 3600,
                    },
                })
            qs_om = urllib.parse.parse_qs(parsed.query)
            lat_om = float((qs_om.get("latitude", ["34.6579"])[0] or "34.6579"))
            is_denver = abs(lat_om - 39.74) < 0.8
            age = 24.0 if self.scenario == "stale_open_meteo" else 2.0
            if "models=" in (parsed.query or ""):
                return _resp({
                    "status": 200,
                    "content_type": "application/json; charset=utf-8",
                    "body": build_open_meteo_winter_models_payload(
                        now_utc=now,
                        scenario=self.scenario,
                        age_minutes=age,
                        is_denver=is_denver,
                    ),
                })
            if self.scenario == "weather_systems_rich":
                om_body = build_open_meteo_payload(now_utc=now, age_minutes=age, cape=2100.0, wind10=16.0, wind850=48.0, wind500=68.0)
            else:
                om_body = build_open_meteo_payload(now_utc=now, age_minutes=age, scenario=self.scenario)
            return _resp({
                "status": 200,
                "content_type": "application/json; charset=utf-8",
                "body": om_body,
            })

        # Open-Meteo Geocoding API
        if host == "geocoding-api.open-meteo.com":
            qs = urllib.parse.parse_qs(parsed.query)
            qname = (qs.get("name", ["Booneville"])[0] or "Booneville").strip().lower()
            if "denver" in qname:
                result_item = {
                    "name": "Denver",
                    "admin1": "Colorado",
                    "admin2": "Denver County",
                    "country": "United States",
                    "country_code": "US",
                    "latitude": 39.7392,
                    "longitude": -104.9903,
                }
            elif "tupelo" in qname:
                result_item = {
                    "name": "Tupelo",
                    "admin1": "Mississippi",
                    "admin2": "Lee County",
                    "country": "United States",
                    "country_code": "US",
                    "latitude": 34.2576,
                    "longitude": -88.7034,
                }
            else:
                result_item = {
                    "name": "Booneville",
                    "admin1": "Mississippi",
                    "admin2": "Prentiss County",
                    "country": "United States",
                    "country_code": "US",
                    "latitude": 34.6579,
                    "longitude": -88.5667,
                }
            return _resp({
                "status": 200,
                "content_type": "application/json; charset=utf-8",
                "body": {"results": [result_item]},
            })

        # NWS API
        if host == "api.weather.gov":
            if path.startswith("/points/"):
                is_denver = "39.7" in path
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_nws_points_payload(is_denver=is_denver)})
            if path.startswith("/zones/county/"):
                is_denver = "COC031" in path
                return _resp({
                    "status": 200,
                    "content_type": "application/geo+json",
                    "body": {"properties": {"name": "Denver" if is_denver else "Prentiss", "state": "CO" if is_denver else "MS"}},
                })
            if path.endswith("/forecast"):
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_nws_forecast_payload(now, self.scenario)})
            if path.endswith("/forecast/hourly"):
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_nws_hourly_payload(now, self.scenario)})
            if path.endswith("/stations"):
                is_denver = "/BOU/" in path
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_nws_stations_payload(is_denver=is_denver)})
            if "/gridpoints/" in path:
                is_denver = "/BOU/" in path
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_nws_griddata_payload(now, self.scenario, is_denver=is_denver)})
            if path.endswith("/observations") or "/observations/latest" in path:
                obs_single = build_nws_observation_payload(now, scenario=self.scenario)
                if path.endswith("/observations"):
                    return _resp({
                        "status": 200,
                        "content_type": "application/geo+json",
                        "body": {"type": "FeatureCollection", "features": [obs_single]},
                    })
                return _resp({"status": 200, "content_type": "application/geo+json", "body": obs_single})
            if path.startswith("/products/types/AFD/"):
                return _resp({"status": 200, "content_type": "application/ld+json", "body": {"@graph": [{"id": "afd-mock-1"}]}})
            if path.startswith("/products/"):
                return _resp({
                    "status": 200,
                    "content_type": "application/ld+json",
                    "body": {
                        "issuanceTime": _iso_utc(now - datetime.timedelta(minutes=10)),
                        "issuingOffice": "NWS Memphis TN",
                        "productText": ".SYNOPSIS...\nMocked Area Forecast Discussion for automated QA.",
                    },
                })
            if path.startswith("/alerts/active"):
                feats: List[Dict[str, Any]] = []
                if self.scenario in ("tornado_active", "weather_systems_rich"):
                    feats = [build_tornado_warning_feature(now, expired=False)] + build_expired_and_superseded_alerts(now)
                elif self.scenario == "tornado_second_critical":
                    first_tor = build_tornado_warning_feature(now, expired=False)
                    second_tor = build_tornado_warning_feature(
                        now,
                        alert_id="urn:oid:2.49.0.1.840.0.tempest.tor.002",
                        expired=False,
                    )
                    second_tor["properties"]["headline"] = "SECOND Tornado Warning — Tornado Emergency for Booneville MS"
                    second_tor["properties"]["parameters"]["tornadoDamageThreat"] = ["CATASTROPHIC"]
                    feats = [first_tor, second_tor] + build_expired_and_superseded_alerts(now)
                elif self.scenario == "tornado_expired":
                    feats = [build_tornado_warning_feature(now, expired=True)] + build_expired_and_superseded_alerts(now)
                elif self.scenario == "tornado_cancelled":
                    feats = [build_tornado_warning_feature(now, cancelled=True)]
                return _resp({
                    "status": 200,
                    "content_type": "application/geo+json",
                    "body": {"type": "FeatureCollection", "features": feats},
                })
            return _resp({"status": 404, "content_type": "application/json", "body": {"title": "Mock 404"}})

        # Iowa Environmental Mesonet (IEM) NEXRAD / Storm Intel (v1 & legacy geojson) / Tiles
        if host == "mesonet.agron.iastate.edu":
            if path.startswith("/json/radar.py"):
                age = 22.0 if self.scenario == "stale_radar" else 3.0
                return _resp({
                    "status": 200,
                    "content_type": "application/json",
                    "body": build_iem_radar_scans(now_utc=now, latest_age_minutes=age),
                })
            if path.startswith("/api/1/") or path.startswith("/geojson/"):
                if self.scenario == "weather_systems_rich":
                    if "nexrad_attr" in path:
                        return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_storm_cells(now)})
                    if "lsr.geojson" in path:
                        return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_lsr(now)})
                    if "mcd.geojson" in path:
                        return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_mcd(now)})
                    if "spc_watch" in path:
                        return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_watch(now)})
                return _resp({
                    "status": 200,
                    "content_type": "application/geo+json",
                    "body": {"type": "FeatureCollection", "features": []},
                })
            if "tile.py" in path or path.endswith(".png"):
                return _resp({
                    "status": 200,
                    "content_type": "image/png",
                    "body": VALID_PNG_1X1,
                })
            return _resp({"status": 404, "content_type": "text/plain", "body": "Mock IEM 404"})

        # SPC / WPC MapServer & GeoJSON (incl. server-side Point-in-Polygon f=json + 2026 CIG layers)
        if host in ("mapservices.weather.noaa.gov", "www.spc.noaa.gov"):
            if "wpc_wssi" in path:
                if self.scenario == "winter_ice_storm":
                    impact = "MODERATE" if ("/2/" in path or "/9/" in path) else ("MINOR" if "/3/" in path else "MAJOR")
                    return _resp({
                        "status": 200,
                        "content_type": "application/geo+json",
                        "body": {
                            "type": "FeatureCollection",
                            "features": [{
                                "type": "Feature",
                                "properties": {
                                    "impact": impact,
                                    "valid_time": f"{_iso_utc(now)}/{_iso_utc(now + datetime.timedelta(hours=72))}",
                                    "component": "Ice Accumulation" if "/19/" in path else "Overall Impact",
                                },
                                "geometry": {
                                    "type": "Polygon",
                                    "coordinates": [[
                                        [-89.5, 34.0], [-87.8, 34.0], [-87.8, 35.3], [-89.5, 35.3], [-89.5, 34.0]
                                    ]],
                                },
                            }],
                        },
                    })
                return _resp({
                    "status": 200,
                    "content_type": "application/geo+json",
                    "body": {"type": "FeatureCollection", "features": []},
                })
            # Server-side ArcGIS Point-in-Polygon query (f=json)
            if "SPC_wx_outlks" in path and "f=json" in (parsed.query or ""):
                if self.scenario == "weather_systems_rich":
                    if "/MapServer/1/" in path:
                        return _resp({"status": 200, "content_type": "application/json", "body": {"features": [{"attributes": {"label": "MDT"}}]}})
                    if "/MapServer/2/" in path:
                        return _resp({"status": 200, "content_type": "application/json", "body": {"features": [{"attributes": {"label": "CIG2"}}]}})
                    if "/MapServer/3/" in path:
                        return _resp({"status": 200, "content_type": "application/json", "body": {"features": [{"attributes": {"label": "0.15"}}]}})
                    if "/MapServer/5/" in path:
                        return _resp({"status": 200, "content_type": "application/json", "body": {"features": [{"attributes": {"label": "0.15"}}]}})
                    if "/MapServer/7/" in path:
                        return _resp({"status": 200, "content_type": "application/json", "body": {"features": [{"attributes": {"label": "0.30"}}]}})
                return _resp({"status": 200, "content_type": "application/json", "body": {"features": []}})
            if self.scenario == "weather_systems_rich":
                if "wpc_precip_hazards" in path:
                    return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_wpc_flood(now)})
                if "spc_mesoscale_discussion" in path:
                    return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_mcd(now)})
                return _resp({"status": 200, "content_type": "application/geo+json", "body": build_rich_spc_outlook()})
            return _resp({
                "status": 200,
                "content_type": "application/geo+json",
                "body": {"type": "FeatureCollection", "features": []},
            })

        # Mock NSSL Cb-WoFS viewer cleanly when user explicitly opens WoFS modal in E2E
        if host == "cbwofs.nssl.noaa.gov":
            return {
                "status": 200,
                "content_type": "text/html; charset=utf-8",
                "body": "<!doctype html><html><body>Mocked NSSL Cb-WoFS Viewer</body></html>",
            }

        # AWS S3 NEXRAD & additional live weather/radar domains (mocked explicitly for SW never-cache test)
        if host.endswith("amazonaws.com"):
            return {
                "status": 200,
                "content_type": "application/octet-stream",
                "body": b"SDUS54 KGWX 232200\r\nN0BGWX\r\n" + b"\x00" * 128,
            }
        if host in ("radar.weather.gov", "tilecache.rainviewer.com"):
            return {
                "status": 200,
                "content_type": "image/png",
                "body": VALID_PNG_1X1,
            }
        if host == "nomads.ncep.noaa.gov":
            return {
                "status": 200,
                "content_type": "application/octet-stream",
                "body": b"GRIB" + b"\x00" * 64,
            }

        # Anything unrecognized is treated as a LIVE NETWORK LEAKAGE VIOLATION!
        return {"leak": True, "reason": f"Unexpected external host attempted: {url}"}
