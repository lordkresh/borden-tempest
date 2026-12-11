import { haversineMiles, isPointInGeometry } from './geoMath.js';

const NWS_BASE = 'https://api.weather.gov';
const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';
const OPEN_METEO_HRRR_META_URL = 'https://api.open-meteo.com/data/ncep_hrrr_conus/static/meta.json';
const GEOCODE_BASE = 'https://geocoding-api.open-meteo.com/v1/search';
const IEM_BASE = 'https://mesonet.agron.iastate.edu';
const IEM_SPC_MCD_URL = `${IEM_BASE}/api/1/nws/spc_mcd.geojson`;
const NOAA_SPC_MCD_URL = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=1%3D1&outFields=*&f=geojson';
const IEM_SPC_WATCH_URL = `${IEM_BASE}/api/1/spc_watch_outline.geojson`;
const NWS_WATCH_FALLBACK_URL = `${NWS_BASE}/alerts/active?event=Tornado%20Watch,Severe%20Thunderstorm%20Watch`;
const IEM_WPC_MPD_URL = `${IEM_BASE}/api/1/nws/wpc_mpd.geojson`;
const SPC_MAPSERVER_BASE = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer';
const WPC_ERO_URL = 'https://mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer/0/query?where=1%3D1&outFields=*&f=geojson';
const WPC_WSSI_BASE = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi/MapServer';
const SPC_DAY1_FALLBACK_URL = 'https://www.spc.noaa.gov/products/outlook/day1otlk_cat.nolyr.geojson';

export const OPEN_METEO_ENSEMBLE_MODELS = 'ncep_hrrr_conus,ncep_nbm_conus,ecmwf_ifs025,ecmwf_aifs025_single,icon_global,gfs_global';
export const OPEN_METEO_ENSEMBLE_FALLBACK_MODELS = 'ncep_hrrr_conus,ncep_nbm_conus,ecmwf_ifs025,gfs_global';
export const OPEN_METEO_ENSEMBLE_HOURLY_FIELDS = [
  'temperature_2m',
  'dew_point_2m',
  'wet_bulb_temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'snow_depth',
  'precipitation_probability',
  'weather_code',
  'cloud_cover',
  'visibility',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'pressure_msl',
  'surface_pressure',
  'shortwave_radiation',
  'freezing_level_height',
  'soil_temperature_0cm',
  'soil_temperature_6cm',
  'cape',
  'lifted_index',
  'convective_inhibition',
  'temperature_925hPa',
  'temperature_850hPa',
  'temperature_700hPa',
  'temperature_500hPa',
  'geopotential_height_700hPa',
  'geopotential_height_500hPa',
  'wind_speed_925hPa',
  'wind_direction_925hPa',
  'wind_speed_850hPa',
  'wind_direction_850hPa',
  'wind_speed_700hPa',
  'wind_direction_700hPa',
  'wind_speed_500hPa',
  'wind_direction_500hPa',
  'is_day'
];
export const SPC_PIP_LAYERS = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 17, 18, 19];

export const DEFAULT_TIME_ZONE = 'America/Chicago';
export const STALE_THRESHOLD_MS = 15 * 60 * 1000;

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const FAIL_FAST_HTTP_STATUSES = new Set([400, 401, 403, 404, 405, 410, 422]);
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_MS = 250;
const MAX_RETRY_AFTER_MS = 2500;

export const SPC_OVERLAY_MODES = [
  { id: 1, label: 'Day 1 Cat' },
  { id: 3, label: 'Tor %' },
  { id: 5, label: 'Hail %' },
  { id: 7, label: 'Wind %' },
  { id: 9, label: 'Day 2' },
  { id: 17, label: 'Day 3' }
];

export const WPC_WSSI_MODES = [
  { id: 4, label: 'Days 1–3' },
  { id: 1, label: 'Day 1' },
  { id: 2, label: 'Day 2' },
  { id: 3, label: 'Day 3' },
  { id: 19, label: 'Ice' },
  { id: 9, label: 'Snow' }
];

export const RADAR_PRODUCTS = [
  { code: 'CONUS_MOSAIC', shortLabel: 'CONUS', name: 'CONUS High-Res Composite Reflectivity', singleSite: false },
  { code: 'N0B', shortLabel: 'Refl N0B', name: 'Super-Res Base Reflectivity (0.5°)', singleSite: true },
  { code: 'N0G', shortLabel: 'Vel N0G', name: 'Super-Res Base Velocity (0.5°)', singleSite: true },
  { code: 'N0C', shortLabel: 'CC ρhv', name: 'Correlation Coefficient (Debris)', singleSite: true },
  { code: 'N0X', shortLabel: 'ZDR N0X', name: 'Differential Reflectivity (ZDR)', singleSite: true },
  { code: 'EET', shortLabel: 'Tops EET', name: 'Enhanced Echo Tops', singleSite: true }
];

const RESPONSE_CACHE = new Map();
const IN_FLIGHT = new Map();

export function clearWeatherApiCache() {
  RESPONSE_CACHE.clear();
  IN_FLIGHT.clear();
}

/* ==================== ERROR & RETRY PRIMITIVES ==================== */

class WeatherApiError extends Error {
  constructor(message, { code = 'FETCH_ERROR', status = 0, retryable = false, attempts = 1, url = '' } = {}) {
    super(message);
    this.name = 'WeatherApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.attempts = attempts;
    this.url = url;
  }
}

function getHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return headers.get(name) || '';
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v ?? '');
  }
  return '';
}

function parseRetryAfterMs(headers) {
  const raw = getHeader(headers, 'retry-after').trim();
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(secs * 1000));
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

function isExplicitCorsError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('cors') ||
    msg.includes('cross-origin') ||
    msg.includes('access-control-allow-origin') ||
    msg.includes('opaque') ||
    msg.includes('blocked by cors')
  );
}

function isAbortError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.code === 'TIMEOUT' || err.code === 'ABORTED') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('aborted') || msg.includes('timeout');
}

function is4xxFailFast(status) {
  return Number.isFinite(status) && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function computeBackoffMs(attemptIndex, baseDelayMs = DEFAULT_RETRY_BASE_MS, retryAfterMs = null) {
  const safeBase = Math.max(0, Number.isFinite(baseDelayMs) ? baseDelayMs : DEFAULT_RETRY_BASE_MS);
  const exp = safeBase * (2 ** attemptIndex);
  // Bounded deterministic-ordered jitter within [0, 0.2 * safeBase] so delay(n+1) > delay(n)
  const jitter = safeBase > 0 ? Math.floor(Math.random() * Math.max(1, Math.round(safeBase * 0.2))) : 0;
  const computed = Math.min(MAX_RETRY_AFTER_MS, exp + jitter);
  if (retryAfterMs != null && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(computed, retryAfterMs));
  }
  return computed;
}

function sleepWithSignal(ms, externalSignal = null) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (externalSignal?.aborted) {
      reject(new WeatherApiError('Request aborted by caller', { code: 'ABORTED', retryable: false }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new WeatherApiError('Request aborted by caller', { code: 'ABORTED', retryable: false }));
    };
    const timer = setTimeout(() => {
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (externalSignal) {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Executes a single fetch + body read guarded by a hard AbortController timeout race,
 * ensuring even mock/stalled fetches that ignore AbortSignal cannot hang or leak rejections.
 */
async function fetchAttemptWithTimeout(url, {
  headers = {},
  timeoutMs = 12000,
  externalSignal = null,
  fetchImpl = null,
  responseType = 'json',
  cache = 'no-store'
} = {}) {
  const fetcher = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new WeatherApiError('Fetch API unavailable', { code: 'NO_FETCH', retryable: false, url });
  }
  if (externalSignal?.aborted) {
    throw new WeatherApiError('Request aborted by caller', { code: 'ABORTED', retryable: false, url });
  }

  const safeTimeout = Math.max(10, Number.isFinite(timeoutMs) ? timeoutMs : 12000);
  const controller = new AbortController();
  let timer = null;
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        // ignore secondary abort errors
      }
      reject(new WeatherApiError(`Request timed out after ${safeTimeout}ms`, {
        code: 'TIMEOUT',
        retryable: true,
        url
      }));
    }, safeTimeout);
  });

  const workPromise = (async () => {
    const resp = await fetcher(url, {
      headers,
      cache,
      signal: controller.signal
    });

    if (!resp) {
      throw new WeatherApiError('Empty response object from fetch', {
        code: 'NETWORK_ERROR',
        retryable: true,
        url
      });
    }

    const status = typeof resp.status === 'number' ? resp.status : (resp.ok ? 200 : 0);
    if (resp.type === 'opaque' || (status === 0 && !resp.ok)) {
      throw new WeatherApiError('Opaque or CORS-blocked response', {
        code: 'CORS_OPAQUE',
        status: 0,
        retryable: false,
        url
      });
    }

    if (!resp.ok) {
      const retryable = RETRYABLE_HTTP_STATUSES.has(status) && !is4xxFailFast(status) && !FAIL_FAST_HTTP_STATUSES.has(status);
      const err = new WeatherApiError(`HTTP ${status}`, {
        code: `HTTP_${status}`,
        status,
        retryable,
        url
      });
      err.retryAfterMs = parseRetryAfterMs(resp.headers);
      throw err;
    }

    const contentType = getHeader(resp.headers, 'content-type');
    const contentLengthHeader = getHeader(resp.headers, 'content-length');
    const declaredLength = contentLengthHeader !== '' && /^\d+$/.test(contentLengthHeader.trim())
      ? Number(contentLengthHeader.trim())
      : null;

    if (responseType === 'arrayBuffer') {
      const buffer = await resp.arrayBuffer();
      return { status, contentType, declaredLength, body: buffer };
    }

    let data;
    try {
      data = await resp.json();
    } catch (parseErr) {
      throw new WeatherApiError(`Malformed JSON response: ${parseErr?.message || 'parse error'}`, {
        code: 'INVALID_JSON',
        status,
        retryable: true,
        url
      });
    }
    return { status, contentType, declaredLength, body: data };
  })();

  // Prevent unhandled rejection if workPromise settles after timeoutPromise wins the race
  workPromise.catch(() => {});

  try {
    return await Promise.race([workPromise, timeoutPromise]);
  } catch (err) {
    if (err instanceof WeatherApiError) throw err;
    if (externalSignal?.aborted) {
      throw new WeatherApiError('Request aborted by caller', { code: 'ABORTED', retryable: false, url });
    }
    if (timedOut || isAbortError(err)) {
      throw new WeatherApiError(`Request timed out after ${safeTimeout}ms`, {
        code: 'TIMEOUT',
        retryable: true,
        url
      });
    }
    if (isExplicitCorsError(err)) {
      throw new WeatherApiError(err?.message || 'CORS request blocked', {
        code: 'CORS_ERROR',
        retryable: false,
        url
      });
    }
    throw new WeatherApiError(err?.message || 'Network request failed', {
      code: 'NETWORK_ERROR',
      retryable: true,
      url
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchWithRetry(url, {
  headers = {},
  timeoutMs = 12000,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_MS,
  externalSignal = null,
  fetchImpl = null,
  responseType = 'json',
  cache = 'no-store'
} = {}) {
  const safeMaxRetries = Math.max(0, Math.min(5, Number.isFinite(maxRetries) ? Math.floor(maxRetries) : DEFAULT_MAX_RETRIES));
  let lastErr = null;

  for (let attempt = 0; attempt <= safeMaxRetries; attempt++) {
    try {
      const res = await fetchAttemptWithTimeout(url, {
        headers,
        timeoutMs,
        externalSignal,
        fetchImpl,
        responseType,
        cache
      });
      return { ...res, attempts: attempt + 1 };
    } catch (err) {
      const wrapped = err instanceof WeatherApiError
        ? err
        : new WeatherApiError(err?.message || 'Fetch failed', { code: 'NETWORK_ERROR', retryable: true, url });
      wrapped.attempts = attempt + 1;
      lastErr = wrapped;

      if (!wrapped.retryable || attempt >= safeMaxRetries || externalSignal?.aborted) {
        throw wrapped;
      }
      const delayMs = computeBackoffMs(attempt, retryBaseDelayMs, wrapped.retryAfterMs ?? null);
      await sleepWithSignal(delayMs, externalSignal);
    }
  }

  throw lastErr || new WeatherApiError('Request failed after retries', { code: 'FETCH_ERROR', url });
}

async function fetchJson(url, headers = {}, timeoutMs = 12000, options = {}) {
  const res = await fetchWithRetry(url, {
    headers,
    timeoutMs,
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    externalSignal: options.signal ?? null,
    fetchImpl: options.fetchImpl ?? null,
    responseType: 'json',
    cache: 'no-store'
  });
  return res.body;
}

function isValidFeatureCollection(data) {
  return Boolean(data && typeof data === 'object' && data.type === 'FeatureCollection' && Array.isArray(data.features));
}

function setCacheEntry(cacheKey, data, ttlMs, fetchedAtMs = Date.now()) {
  if (RESPONSE_CACHE.size >= 64 && !RESPONSE_CACHE.has(cacheKey)) {
    const oldestKey = RESPONSE_CACHE.keys().next().value;
    if (oldestKey !== undefined) RESPONSE_CACHE.delete(oldestKey);
  }
  RESPONSE_CACHE.set(cacheKey, {
    data,
    fetchedAtMs,
    expiresAt: fetchedAtMs + ttlMs
  });
}

function dedupeInFlight(cacheKey, fn) {
  const existing = IN_FLIGHT.get(cacheKey);
  if (existing) return existing;
  const req = (async () => {
    try {
      return await fn();
    } finally {
      if (IN_FLIGHT.get(cacheKey) === req) {
        IN_FLIGHT.delete(cacheKey);
      }
    }
  })();
  IN_FLIGHT.set(cacheKey, req);
  return req;
}

async function ttlFetchJsonWithMeta(cacheKey, url, ttlMs, {
  headers = {},
  timeoutMs = 12000,
  force = false,
  validate = null,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_MS,
  fetchImpl = null,
  signal = null
} = {}) {
  const now = Date.now();
  if (!force) {
    const cached = RESPONSE_CACHE.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return { data: cached.data, fetchedAtMs: cached.fetchedAtMs, fromCache: true };
    }
    const existing = IN_FLIGHT.get(cacheKey);
    if (existing) return existing;
  }

  const req = (async () => {
    try {
      const data = await fetchJson(url, headers, timeoutMs, {
        maxRetries,
        retryBaseDelayMs,
        fetchImpl,
        signal
      });
      const valid = typeof validate === 'function'
        ? Boolean(validate(data))
        : (data != null && typeof data === 'object');
      if (!valid) {
        throw new WeatherApiError('Response payload failed validation', {
          code: 'INVALID_PAYLOAD',
          retryable: false,
          url
        });
      }
      const fetchedAtMs = Date.now();
      setCacheEntry(cacheKey, data, ttlMs, fetchedAtMs);
      return { data, fetchedAtMs, fromCache: false };
    } finally {
      if (IN_FLIGHT.get(cacheKey) === req) {
        IN_FLIGHT.delete(cacheKey);
      }
    }
  })();

  IN_FLIGHT.set(cacheKey, req);
  return req;
}

async function ttlFetchJson(cacheKey, url, ttlMs, opts = {}) {
  const res = await ttlFetchJsonWithMeta(cacheKey, url, ttlMs, opts);
  return res.data;
}

/* ==================== STRICT UTC & CENTRAL TIME HELPERS ==================== */

/**
 * Parses timestamps strictly into UTC epoch milliseconds without browser local-TZ drift.
 * - Accepts epoch ms, epoch seconds, Date instances, ISO-8601 strings (with or without Z/offset),
 *   SQL-style UTC strings ("YYYY-MM-DD HH:MM:SS"), and compact 12/14-digit UTC strings ("YYYYMMDDHHMM[SS]").
 * - Naive ISO strings without an explicit offset are treated strictly as UTC unless a finite
 *   non-zero `options.utcOffsetSeconds` is supplied (e.g. Open-Meteo `timezone=auto` responses).
 */
export function parseUtcTimestampMs(raw, options = {}) {
  if (raw == null || raw === '') return null;

  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return raw > 0 && raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }

  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  // Compact 12-digit (YYYYMMDDHHMM) or 14-digit (YYYYMMDDHHMMSS) UTC strings (IEM RIDGE)
  const compactMatch = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/);
  if (compactMatch) {
    const year = Number(compactMatch[1]);
    const month = Number(compactMatch[2]);
    const day = Number(compactMatch[3]);
    const hour = Number(compactMatch[4]);
    const minute = Number(compactMatch[5]);
    const second = compactMatch[6] ? Number(compactMatch[6]) : 0;
    if (
      year >= 1970 && year <= 2100 &&
      month >= 1 && month <= 12 &&
      day >= 1 && day <= 31 &&
      hour <= 23 && minute <= 59 && second <= 59
    ) {
      return Date.UTC(year, month - 1, day, hour, minute, second);
    }
  }

  // Pure numeric epoch string
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) return null;
    return n > 0 && n < 1e11 ? Math.round(n * 1000) : Math.round(n);
  }

  // ISO-8601 or space-separated YYYY-MM-DD[T ]HH:MM[:SS[.sss]][Z|±HH[:]MM]
  const isoMatch = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const hour = isoMatch[4] != null ? Number(isoMatch[4]) : 0;
    const minute = isoMatch[5] != null ? Number(isoMatch[5]) : 0;
    const second = isoMatch[6] != null ? Number(isoMatch[6]) : 0;
    const fracStr = isoMatch[7] || '';
    const msPart = fracStr ? Number(fracStr.slice(0, 3).padEnd(3, '0')) : 0;
    const tzPart = isoMatch[8] || '';

    if (
      month < 1 || month > 12 ||
      day < 1 || day > 31 ||
      hour > 23 || minute > 59 || second > 60
    ) {
      return null;
    }

    const baseUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, msPart);
    if (!Number.isFinite(baseUtcMs)) return null;

    if (tzPart) {
      if (tzPart.toUpperCase() === 'Z') return baseUtcMs;
      const sign = tzPart[0] === '-' ? -1 : 1;
      const clean = tzPart.slice(1).replace(':', '');
      const offH = Number(clean.slice(0, 2));
      const offM = Number(clean.slice(2, 4));
      if (!Number.isFinite(offH) || !Number.isFinite(offM)) return null;
      const offsetMs = sign * (offH * 60 + offM) * 60000;
      return baseUtcMs - offsetMs;
    }

    // Naive ISO timestamp: strictly UTC unless explicit utcOffsetSeconds is passed
    const utcOffsetSec = Number(options?.utcOffsetSeconds);
    if (Number.isFinite(utcOffsetSec) && utcOffsetSec !== 0) {
      return baseUtcMs - utcOffsetSec * 1000;
    }
    return baseUtcMs;
  }

  // Fallback for RFC-2822 / HTTP-Date strings (which include explicit GMT/offset)
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats a UTC epoch ms / ISO timestamp cleanly in `America/Chicago` (or configurable IANA timeZone).
 * Normalizes ICU narrow non-breaking spaces to standard ASCII spaces.
 */
export function formatCentralTime(msOrIso, timeZone = DEFAULT_TIME_ZONE, options = {}) {
  const ms = parseUtcTimestampMs(msOrIso);
  if (ms == null) return '--';

  const date = new Date(ms);
  const tz = (typeof timeZone === 'string' && timeZone.trim()) ? timeZone.trim() : DEFAULT_TIME_ZONE;
  const fmtOpts = {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit'
  };
  if (options.includeDate) {
    fmtOpts.month = 'short';
    fmtOpts.day = 'numeric';
  }
  if (options.includeSeconds) {
    fmtOpts.second = '2-digit';
  }
  if (options.includeTimeZoneName !== false) {
    fmtOpts.timeZoneName = 'short';
  }

  try {
    return new Intl.DateTimeFormat('en-US', fmtOpts)
      .format(date)
      .replace(/[\u202f\u00a0]+/g, ' ')
      .trim();
  } catch {
    try {
      return new Intl.DateTimeFormat('en-US', { ...fmtOpts, timeZone: DEFAULT_TIME_ZONE })
        .format(date)
        .replace(/[\u202f\u00a0]+/g, ' ')
        .trim();
    } catch {
      return date.toISOString();
    }
  }
}

export function formatCentralHour(msOrIso, timeZone = DEFAULT_TIME_ZONE) {
  const ms = parseUtcTimestampMs(msOrIso);
  if (ms == null) return '--';
  const date = new Date(ms);
  const tz = (typeof timeZone === 'string' && timeZone.trim()) ? timeZone.trim() : DEFAULT_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric' })
      .format(date)
      .replace(/[\u202f\u00a0]+/g, ' ')
      .trim();
  } catch {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_TIME_ZONE, hour: 'numeric' })
        .format(date)
        .replace(/[\u202f\u00a0]+/g, ' ')
        .trim();
    } catch {
      return `${date.getUTCHours()}:00Z`;
    }
  }
}

export function getCentralHour24(msOrIso, timeZone = DEFAULT_TIME_ZONE) {
  const ms = parseUtcTimestampMs(msOrIso);
  if (ms == null) return null;
  const date = new Date(ms);
  const tz = (typeof timeZone === 'string' && timeZone.trim()) ? timeZone.trim() : DEFAULT_TIME_ZONE;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hourCycle: 'h23'
    }).formatToParts(date);
    const hPart = parts.find((p) => p.type === 'hour')?.value;
    const h = Number(hPart);
    if (Number.isFinite(h)) return ((h % 24) + 24) % 24;
  } catch {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: DEFAULT_TIME_ZONE,
        hour: 'numeric',
        hourCycle: 'h23'
      }).formatToParts(date);
      const hPart = parts.find((p) => p.type === 'hour')?.value;
      const h = Number(hPart);
      if (Number.isFinite(h)) return ((h % 24) + 24) % 24;
    } catch {
      // fall through
    }
  }
  return date.getUTCHours();
}

export const formatLocalTime = formatCentralTime;
export const formatLocalHour = formatCentralHour;
export const getLocalHour24 = getCentralHour24;

export function getTimeZoneShortName(msOrIso = Date.now(), timeZone = DEFAULT_TIME_ZONE) {
  const ms = parseUtcTimestampMs(msOrIso) ?? Date.now();
  const tz = (typeof timeZone === 'string' && timeZone.trim()) ? timeZone.trim() : DEFAULT_TIME_ZONE;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms));
    return parts.find((p) => p.type === 'timeZoneName')?.value || 'LT';
  } catch {
    return 'LT';
  }
}

function formatUtcCompact12(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes())
  );
}

/* ==================== HARD 15-MINUTE STALENESS ENGINE ==================== */

function resolveRadarLatestMs(radarFrames) {
  if (!radarFrames) return null;
  const arr = Array.isArray(radarFrames)
    ? radarFrames
    : (Array.isArray(radarFrames.frames) ? radarFrames.frames : null);

  let latest = null;
  if (arr && arr.length) {
    for (const fr of arr) {
      if (!fr) continue;
      const ms = parseUtcTimestampMs(fr.timestampMs ?? fr.timestampUtc ?? fr.timestamp);
      if (ms != null && (latest == null || ms > latest)) {
        latest = ms;
      }
    }
  }
  if (latest == null && radarFrames._meta) {
    latest = parseUtcTimestampMs(radarFrames._meta.latestFrameMs ?? radarFrames._meta.fetchedAtMs);
  }
  return latest;
}

function resolveOpenMeteoTimestamps(openMeteo) {
  if (!openMeteo || typeof openMeteo !== 'object') {
    return { fetchedAtMs: null, latestModelTimeMs: null, effectiveMs: null };
  }
  const utcOffsetSeconds = Number.isFinite(openMeteo.utc_offset_seconds)
    ? openMeteo.utc_offset_seconds
    : 0;
  const fetchedAtMs = parseUtcTimestampMs(
    openMeteo._meta?.fetchedAtMs ?? openMeteo._meta?.fetchedAtUtc ?? openMeteo.fetchedAtMs
  );
  let latestModelTimeMs = parseUtcTimestampMs(
    openMeteo._meta?.latestModelTimeMs ?? openMeteo._meta?.latestModelTimeUtc
  );
  if (latestModelTimeMs == null && openMeteo.current?.time != null) {
    latestModelTimeMs = parseUtcTimestampMs(openMeteo.current.time, { utcOffsetSeconds });
  }

  // Flag staleness if EITHER the upstream model timestamp OR the fetch timestamp is > 15m old
  const candidates = [fetchedAtMs, latestModelTimeMs].filter((v) => v != null);
  const effectiveMs = candidates.length ? Math.min(...candidates) : null;
  return { fetchedAtMs, latestModelTimeMs, effectiveMs };
}

function resolveNwsBundleTimestamps(nwsBundle) {
  if (!nwsBundle || typeof nwsBundle !== 'object') {
    return { fetchedAtMs: null, latestObservationMs: null, effectiveMs: null };
  }
  const fetchedAtMs = parseUtcTimestampMs(
    nwsBundle._meta?.fetchedAtMs ?? nwsBundle._meta?.fetchedAtUtc ?? nwsBundle.fetchedAtMs
  );
  let latestObservationMs = parseUtcTimestampMs(nwsBundle._meta?.latestObservationMs);
  if (latestObservationMs == null && Array.isArray(nwsBundle.observations)) {
    for (const obs of nwsBundle.observations) {
      const ms = parseUtcTimestampMs(obs?.timestampMs ?? obs?.props?.timestamp);
      if (ms != null && (latestObservationMs == null || ms > latestObservationMs)) {
        latestObservationMs = ms;
      }
    }
  }
  // Hourly ASOS METARs normally update every ~55-60 min, so NWS bundle staleness is governed by fetch time
  return { fetchedAtMs, latestObservationMs, effectiveMs: fetchedAtMs };
}

function resolveStormCellsTimestamp(stormCells) {
  if (!stormCells) return null;
  if (Array.isArray(stormCells)) {
    if (!stormCells.length) return null;
    let latest = null;
    for (const cell of stormCells) {
      const ms = parseUtcTimestampMs(cell?.validMs ?? cell?.valid ?? cell?.properties?.valid);
      if (ms != null && (latest == null || ms > latest)) latest = ms;
    }
    return latest;
  }
  if (typeof stormCells === 'object') {
    const metaMs = parseUtcTimestampMs(stormCells._meta?.latestCellMs ?? stormCells._meta?.fetchedAtMs);
    if (Array.isArray(stormCells.features) && stormCells.features.length) {
      let latest = null;
      for (const f of stormCells.features) {
        const ms = parseUtcTimestampMs(f?.properties?.validMs ?? f?.properties?.valid);
        if (ms != null && (latest == null || ms > latest)) latest = ms;
      }
      if (latest != null && metaMs != null) return Math.min(latest, metaMs);
      return latest ?? metaMs;
    }
    return metaMs;
  }
  return null;
}

function buildSourceStatus(label, tsMs, nowMs, thresholdMs, timeZone, extra = {}) {
  if (tsMs == null) {
    return {
      present: false,
      label,
      timestampMs: null,
      timestampUtc: null,
      timeCentral: '--',
      ageMs: 0,
      ageMinutes: 0,
      isStale: false,
      ...extra
    };
  }
  const ageMs = Math.max(0, nowMs - tsMs);
  const ageMinutes = Number((ageMs / 60000).toFixed(1));
  const isStale = ageMs > thresholdMs;
  return {
    present: true,
    label,
    timestampMs: tsMs,
    timestampUtc: new Date(tsMs).toISOString(),
    timeCentral: formatCentralTime(tsMs, timeZone),
    ageMs,
    ageMinutes,
    isStale,
    ...extra
  };
}

/**
 * Evaluates hard 15-minute staleness contract across radar frames, Open-Meteo model payload,
 * NWS bundle, and storm cells.
 * Flags `isStale: true` with explicit `staleSources` & `summary` whenever the newest radar
 * frame OR Open-Meteo payload timestamp (or NWS fetch / active storm cell feed) is > 15 min old.
 */
export function evaluateDataStaleness({
  radarFrames = null,
  openMeteo = null,
  nwsBundle = null,
  stormCells = null,
  nowMs = Date.now(),
  thresholdMs = STALE_THRESHOLD_MS,
  timeZone = DEFAULT_TIME_ZONE
} = {}) {
  const evalNowMs = parseUtcTimestampMs(nowMs) ?? Date.now();
  const safeThresholdMs = Number.isFinite(thresholdMs) && thresholdMs > 0
    ? thresholdMs
    : STALE_THRESHOLD_MS;

  const radarLatestMs = resolveRadarLatestMs(radarFrames);
  const omTimes = resolveOpenMeteoTimestamps(openMeteo);
  const nwsTimes = resolveNwsBundleTimestamps(nwsBundle);
  const cellsLatestMs = resolveStormCellsTimestamp(stormCells);

  const sources = {
    radar: buildSourceStatus('Radar', radarLatestMs, evalNowMs, safeThresholdMs, timeZone),
    openMeteo: buildSourceStatus('Open-Meteo', omTimes.effectiveMs, evalNowMs, safeThresholdMs, timeZone, {
      fetchedAtMs: omTimes.fetchedAtMs,
      latestModelTimeMs: omTimes.latestModelTimeMs
    }),
    nwsBundle: buildSourceStatus('NWS Feed', nwsTimes.effectiveMs, evalNowMs, safeThresholdMs, timeZone, {
      fetchedAtMs: nwsTimes.fetchedAtMs,
      latestObservationMs: nwsTimes.latestObservationMs
    }),
    stormCells: buildSourceStatus('Storm Cells', cellsLatestMs, evalNowMs, safeThresholdMs, timeZone)
  };

  const staleSources = [];
  const staleDetails = [];
  let maxAgeMs = 0;
  let oldestStaleAgeMs = 0;

  for (const [key, info] of Object.entries(sources)) {
    if (info.present && info.ageMs > maxAgeMs) {
      maxAgeMs = info.ageMs;
    }
    if (info.isStale) {
      staleSources.push(key);
      staleDetails.push({
        source: key,
        label: info.label,
        timestampMs: info.timestampMs,
        timestampUtc: info.timestampUtc,
        timeCentral: info.timeCentral,
        ageMs: info.ageMs,
        ageMinutes: info.ageMinutes
      });
      if (info.ageMs > oldestStaleAgeMs) {
        oldestStaleAgeMs = info.ageMs;
      }
    }
  }

  const isStale = staleSources.length > 0;
  const thresholdMinutes = Math.round(safeThresholdMs / 60000);
  const summary = isStale
    ? `Stale weather data (>${thresholdMinutes} min): ${staleDetails
        .map((d) => `${d.label} (${Math.round(d.ageMinutes)}m old, ${d.timeCentral})`)
        .join(', ')} — verify live radar before acting.`
    : '';

  return {
    isStale,
    thresholdMs: safeThresholdMs,
    thresholdMinutes,
    evaluatedAtMs: evalNowMs,
    evaluatedAtUtc: new Date(evalNowMs).toISOString(),
    evaluatedAtCentral: formatCentralTime(evalNowMs, timeZone),
    maxAgeMs,
    maxAgeMinutes: Number((maxAgeMs / 60000).toFixed(1)),
    oldestStaleAgeMs,
    staleSources,
    staleDetails,
    sources,
    summary
  };
}

/* ==================== BINARY RADAR FRAME VALIDATION & FETCHER ==================== */

const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

function toUint8Array(buffer) {
  if (buffer == null) return null;
  if (buffer instanceof Uint8Array) return buffer;
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  return null;
}

function readAsciiPrefix(bytes, maxLen = 64) {
  const len = Math.min(bytes.byteLength, maxLen);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function looksLikeTextErrorPayload(bytes, ctLower) {
  const prefix = readAsciiPrefix(bytes, 96).trimStart().toLowerCase();
  if (
    prefix.startsWith('<!doctype') ||
    prefix.startsWith('<html') ||
    prefix.startsWith('<?xml') ||
    prefix.startsWith('<error') ||
    prefix.startsWith('{"error') ||
    prefix.startsWith('{"status') ||
    prefix.startsWith('{"message') ||
    prefix.startsWith('not found') ||
    prefix.startsWith('404 ') ||
    prefix.startsWith('503 ')
  ) {
    return true;
  }
  if (
    ctLower.includes('text/html') ||
    ctLower.includes('application/xml') ||
    ctLower.includes('text/xml') ||
    ctLower.includes('application/json')
  ) {
    return true;
  }
  return false;
}

function validatePngBytes(bytes) {
  const len = bytes.byteLength;
  if (len < 45) {
    return { valid: false, format: 'png', byteLength: len, reason: `Truncated PNG frame (${len} bytes)` };
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return { valid: false, format: 'png', byteLength: len, reason: 'Invalid PNG magic signature' };
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
  const ihdrLen = view.getUint32(8, false);
  const ihdrType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (ihdrLen !== 13 || ihdrType !== 'IHDR') {
    return { valid: false, format: 'png', byteLength: len, reason: 'Corrupted PNG header (missing valid IHDR chunk)' };
  }

  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width === 0 || height === 0 || width > 32768 || height > 32768) {
    return { valid: false, format: 'png', byteLength: len, reason: `Invalid PNG dimensions (${width}x${height})` };
  }

  let offset = 8;
  let foundIdat = false;
  let foundIend = false;
  while (offset + 12 <= len) {
    const chunkLen = view.getUint32(offset, false);
    const chunkType = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const nextOffset = offset + 12 + chunkLen;
    if (chunkLen > 0x7fffffff || nextOffset > len) {
      return {
        valid: false,
        format: 'png',
        byteLength: len,
        reason: `Truncated PNG chunk "${chunkType}" (declared ${chunkLen} bytes beyond buffer)`
      };
    }
    if (chunkType === 'IDAT') {
      foundIdat = true;
    }
    if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        return { valid: false, format: 'png', byteLength: len, reason: 'Corrupted PNG IEND chunk' };
      }
      foundIend = true;
      break;
    }
    offset = nextOffset;
  }

  if (!foundIdat) {
    return { valid: false, format: 'png', byteLength: len, reason: 'Corrupted PNG frame (missing IDAT image data)' };
  }
  if (!foundIend) {
    return { valid: false, format: 'png', byteLength: len, reason: 'Truncated PNG frame (missing IEND terminator)' };
  }

  return { valid: true, format: 'png', byteLength: len, width, height, reason: null };
}

function validateGzipBytes(bytes) {
  const len = bytes.byteLength;
  if (len < 18) {
    return { valid: false, format: 'gzip', byteLength: len, reason: `Truncated GZIP frame (${len} bytes, minimum 18)` };
  }
  if (bytes[0] !== 0x1F || bytes[1] !== 0x8B) {
    return { valid: false, format: 'gzip', byteLength: len, reason: 'Invalid GZIP magic header' };
  }
  if (bytes[2] !== 0x08) {
    return { valid: false, format: 'gzip', byteLength: len, reason: `Unsupported GZIP compression method (${bytes[2]})` };
  }
  const flg = bytes[3];
  if ((flg & 0xE0) !== 0) {
    return { valid: false, format: 'gzip', byteLength: len, reason: 'Corrupted GZIP header (reserved flags set)' };
  }

  let pos = 10;
  const trailerStart = len - 8;
  // FEXTRA
  if (flg & 0x04) {
    if (pos + 2 > trailerStart) {
      return { valid: false, format: 'gzip', byteLength: len, reason: 'Truncated GZIP FEXTRA header' };
    }
    const xlen = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2 + xlen;
  }
  // FNAME
  if (flg & 0x08) {
    while (pos < trailerStart && bytes[pos] !== 0) pos++;
    pos++;
  }
  // FCOMMENT
  if (flg & 0x10) {
    while (pos < trailerStart && bytes[pos] !== 0) pos++;
    pos++;
  }
  // FHCRC
  if (flg & 0x02) {
    pos += 2;
  }

  if (pos > trailerStart) {
    return { valid: false, format: 'gzip', byteLength: len, reason: 'Truncated GZIP stream header' };
  }

  return { valid: true, format: 'gzip', byteLength: len, reason: null };
}

function validateNexradLevel3Bytes(bytes) {
  const len = bytes.byteLength;
  const prefix = readAsciiPrefix(bytes, 64);
  const view = new DataView(bytes.buffer, bytes.byteOffset, len);

  // Variant A: WMO/AWIPS header (e.g. "SDUS54 KGWX 231845\r\r\nN0BGWX\r\r\n" + binary MHB/PDB)
  if (/^SDUS\d{2}\s+[A-Z0-9]{4}\s+\d{6}/i.test(prefix)) {
    let newlines = 0;
    let wmoEnd = -1;
    const scanLimit = Math.min(len, 64);
    for (let i = 0; i < scanLimit; i++) {
      if (bytes[i] === 0x0A) {
        newlines++;
        if (newlines === 2) {
          wmoEnd = i + 1;
          break;
        }
      }
    }
    if (wmoEnd < 0 || len < wmoEnd + 18) {
      return {
        valid: false,
        format: 'nexrad-level3',
        byteLength: len,
        reason: `Truncated NEXRAD Level-III frame (${len} bytes after WMO header)`
      };
    }

    const msgCode = view.getUint16(wmoEnd, false);
    const msgLen = view.getUint32(wmoEnd + 8, false);
    if (msgCode < 16 || msgCode > 500) {
      return {
        valid: false,
        format: 'nexrad-level3',
        byteLength: len,
        reason: `Invalid NEXRAD Level-III message code (${msgCode})`
      };
    }
    if (msgLen < 18 || wmoEnd + msgLen > len) {
      return {
        valid: false,
        format: 'nexrad-level3',
        byteLength: len,
        reason: `Truncated NEXRAD Level-III frame (declared ${msgLen} bytes after ${wmoEnd}-byte WMO header, received ${len})`
      };
    }
    if (len >= wmoEnd + 20) {
      const pdbDivider = view.getInt16(wmoEnd + 18, false);
      if (pdbDivider !== -1) {
        return {
          valid: false,
          format: 'nexrad-level3',
          byteLength: len,
          reason: 'Corrupted NEXRAD Level-III Product Description Block divider'
        };
      }
    }
    return { valid: true, format: 'nexrad-level3', byteLength: len, messageCode: msgCode, reason: null };
  }

  // Variant B: NEXRAD Level-II Archive header ("AR2V" or "ARCHIVE2.")
  if (prefix.startsWith('AR2V') || prefix.startsWith('ARCHIVE2.')) {
    if (len < 24) {
      return { valid: false, format: 'nexrad-level2', byteLength: len, reason: 'Truncated NEXRAD Level-II header' };
    }
    return { valid: true, format: 'nexrad-level2', byteLength: len, reason: null };
  }

  // Variant C: Raw NEXRAD Level-III binary without WMO header (18-byte MHB + 102-byte PDB)
  if (len >= 120) {
    const msgCode = view.getUint16(0, false);
    const msgLen = view.getUint32(8, false);
    const pdbDivider = view.getInt16(18, false);
    if (msgCode >= 16 && msgCode <= 299 && pdbDivider === -1) {
      if (msgLen < 120 || msgLen > len) {
        return {
          valid: false,
          format: 'nexrad-level3',
          byteLength: len,
          reason: `Truncated raw NEXRAD Level-III frame (declared ${msgLen} bytes, received ${len})`
        };
      }
      return { valid: true, format: 'nexrad-level3', byteLength: len, messageCode: msgCode, reason: null };
    }
  }

  return { valid: false, format: 'nexrad-level3', byteLength: len, reason: 'Unrecognized or corrupted NEXRAD Level-III header' };
}

/**
 * Pure validator for binary/image radar frames (PNG, WebP, JPEG, GZIP, BZIP2, NEXRAD Level-III/II).
 * Rejects empty, truncated, text/HTML/XML error documents, and bad-header buffers cleanly without throwing.
 */
export function validateRadarBinaryFrame(buffer, contentType = '') {
  const bytes = toUint8Array(buffer);
  if (!bytes) {
    return { valid: false, format: 'unknown', byteLength: 0, reason: 'Missing or unsupported binary buffer' };
  }
  const len = bytes.byteLength;
  if (len === 0) {
    return { valid: false, format: 'unknown', byteLength: 0, reason: 'Empty binary radar frame (0 bytes)' };
  }

  const ctLower = String(contentType || '').toLowerCase();
  if (looksLikeTextErrorPayload(bytes, ctLower)) {
    return {
      valid: false,
      format: 'error-document',
      byteLength: len,
      reason: 'Received HTML/XML/JSON error payload instead of binary radar frame'
    };
  }

  // Explicit content-type enforcement
  if (ctLower.includes('image/png')) {
    return validatePngBytes(bytes);
  }
  if (ctLower.includes('gzip')) {
    return validateGzipBytes(bytes);
  }
  if (ctLower.includes('image/webp')) {
    if (len < 12) return { valid: false, format: 'webp', byteLength: len, reason: 'Truncated WebP frame' };
    const riff = readAsciiPrefix(bytes, 4);
    const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (riff !== 'RIFF' || webp !== 'WEBP') {
      return { valid: false, format: 'webp', byteLength: len, reason: 'Invalid WebP header' };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, len);
    const riffSize = view.getUint32(4, true);
    if (riffSize + 8 > len) {
      return { valid: false, format: 'webp', byteLength: len, reason: 'Truncated WebP payload' };
    }
    return { valid: true, format: 'webp', byteLength: len, reason: null };
  }
  if (ctLower.includes('image/jpeg') || ctLower.includes('image/jpg')) {
    if (len < 16 || bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF) {
      return { valid: false, format: 'jpeg', byteLength: len, reason: 'Invalid JPEG header' };
    }
    if (bytes[len - 2] !== 0xFF || bytes[len - 1] !== 0xD9) {
      return { valid: false, format: 'jpeg', byteLength: len, reason: 'Truncated JPEG frame (missing EOI marker)' };
    }
    return { valid: true, format: 'jpeg', byteLength: len, reason: null };
  }

  // Auto-detect by magic bytes (generic application/octet-stream or omitted content-type)
  if (len >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    return validatePngBytes(bytes);
  }
  if (len >= 2 && bytes[0] === 0x1F && bytes[1] === 0x8B) {
    return validateGzipBytes(bytes);
  }
  if (len >= 4 && bytes[0] === 0x42 && bytes[1] === 0x5A && bytes[2] === 0x68 && bytes[3] >= 0x31 && bytes[3] <= 0x39) {
    if (len < 14) {
      return { valid: false, format: 'bzip2', byteLength: len, reason: 'Truncated BZIP2 frame' };
    }
    return { valid: true, format: 'bzip2', byteLength: len, reason: null };
  }
  if (len >= 12 && readAsciiPrefix(bytes, 4) === 'RIFF' && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, len);
    if (view.getUint32(4, true) + 8 > len) {
      return { valid: false, format: 'webp', byteLength: len, reason: 'Truncated WebP payload' };
    }
    return { valid: true, format: 'webp', byteLength: len, reason: null };
  }
  if (len >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    if (len < 16 || bytes[len - 2] !== 0xFF || bytes[len - 1] !== 0xD9) {
      return { valid: false, format: 'jpeg', byteLength: len, reason: 'Truncated JPEG frame (missing EOI marker)' };
    }
    return { valid: true, format: 'jpeg', byteLength: len, reason: null };
  }

  // NEXRAD Level-III / Level-II check
  const prefix = readAsciiPrefix(bytes, 16);
  if (prefix.startsWith('SDUS') || prefix.startsWith('AR2V') || prefix.startsWith('ARCHIVE2.') || ctLower.includes('octet-stream') || ctLower.includes('nexrad') || ctLower === '') {
    const nexradCheck = validateNexradLevel3Bytes(bytes);
    if (nexradCheck.valid) return nexradCheck;
    if (prefix.startsWith('SDUS') || prefix.startsWith('AR2V') || prefix.startsWith('ARCHIVE2.') || ctLower.includes('nexrad')) {
      return nexradCheck;
    }
  }

  return {
    valid: false,
    format: 'unknown',
    byteLength: len,
    reason: 'Unrecognized or corrupted binary radar frame header'
  };
}

async function fetchSingleRadarBinaryCandidate(url, {
  timeoutMs = 10000,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_MS,
  headers = {},
  expectedContentType = '',
  signal = null,
  fetchImpl = null
} = {}) {
  const safeMaxRetries = Math.max(0, Math.min(5, Number.isFinite(maxRetries) ? Math.floor(maxRetries) : DEFAULT_MAX_RETRIES));
  let totalAttempts = 0;
  let lastError = null;
  let lastValidation = null;
  let lastStatus = 0;
  let lastContentType = '';

  for (let attempt = 0; attempt <= safeMaxRetries; attempt++) {
    totalAttempts = attempt + 1;
    try {
      const res = await fetchAttemptWithTimeout(url, {
        headers,
        timeoutMs,
        externalSignal: signal,
        fetchImpl,
        responseType: 'arrayBuffer',
        cache: 'no-store'
      });

      lastStatus = res.status;
      lastContentType = res.contentType || expectedContentType || '';
      const buffer = res.body;
      const byteLength = buffer?.byteLength ?? 0;

      // Detect mid-stream cell truncation via Content-Length mismatch
      if (res.declaredLength != null && byteLength < res.declaredLength) {
        lastValidation = {
          valid: false,
          format: 'unknown',
          byteLength,
          reason: `Truncated binary frame: Content-Length ${res.declaredLength} bytes, received ${byteLength}`
        };
        lastError = new WeatherApiError(lastValidation.reason, {
          code: 'TRUNCATED_FRAME',
          status: res.status,
          retryable: true,
          attempts: totalAttempts,
          url
        });
        if (attempt < safeMaxRetries && !signal?.aborted) {
          await sleepWithSignal(computeBackoffMs(attempt, retryBaseDelayMs), signal);
          continue;
        }
        break;
      }

      const validation = validateRadarBinaryFrame(buffer, lastContentType);
      lastValidation = validation;
      if (validation.valid) {
        const fetchedAtMs = Date.now();
        return {
          ok: true,
          url,
          status: res.status,
          contentType: lastContentType,
          format: validation.format,
          byteLength: validation.byteLength,
          buffer,
          attempts: totalAttempts,
          fetchedAtMs,
          fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
          fetchedAtCentral: formatCentralTime(fetchedAtMs),
          errorCode: null,
          error: null,
          validation
        };
      }

      const isTruncated = String(validation.reason || '').toLowerCase().includes('truncated') || validation.byteLength === 0;
      lastError = new WeatherApiError(validation.reason || 'Corrupted binary radar frame', {
        code: isTruncated ? 'TRUNCATED_FRAME' : 'CORRUPTED_FRAME',
        status: res.status,
        retryable: isTruncated,
        attempts: totalAttempts,
        url
      });
      if (isTruncated && attempt < safeMaxRetries && !signal?.aborted) {
        await sleepWithSignal(computeBackoffMs(attempt, retryBaseDelayMs), signal);
        continue;
      }
      break;
    } catch (err) {
      const wrapped = err instanceof WeatherApiError
        ? err
        : new WeatherApiError(err?.message || 'Radar frame fetch failed', {
            code: 'NETWORK_ERROR',
            retryable: true,
            url
          });
      lastStatus = wrapped.status || 0;
      lastError = wrapped;

      if (!wrapped.retryable || attempt >= safeMaxRetries || signal?.aborted) {
        break;
      }
      const delayMs = computeBackoffMs(attempt, retryBaseDelayMs, wrapped.retryAfterMs ?? null);
      try {
        await sleepWithSignal(delayMs, signal);
      } catch (abortErr) {
        lastError = abortErr;
        break;
      }
    }
  }

  const fetchedAtMs = Date.now();
  return {
    ok: false,
    url,
    status: lastStatus,
    contentType: lastContentType,
    format: lastValidation?.format || 'unknown',
    byteLength: lastValidation?.byteLength || 0,
    buffer: null,
    attempts: totalAttempts,
    fetchedAtMs,
    fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
    fetchedAtCentral: formatCentralTime(fetchedAtMs),
    errorCode: lastError?.code || 'FETCH_ERROR',
    error: lastError?.message || 'Unable to fetch valid binary radar frame',
    validation: lastValidation
  };
}

/**
 * Hardened binary/image radar frame fetcher with strict AbortController timeout,
 * bounded retries + exponential backoff, fail-fast on 404/CORS/opaque,
 * binary header/truncation validation, optional fallback URL(s), and ZERO unhandled rejections.
 */
export async function fetchRadarBinaryFrame(url, options = {}) {
  const fetchedAtMs = Date.now();
  if (!url || typeof url !== 'string') {
    return {
      ok: false,
      url: String(url || ''),
      status: 0,
      contentType: '',
      format: 'unknown',
      byteLength: 0,
      buffer: null,
      attempts: 0,
      usedFallback: false,
      fallback: true,
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs),
      errorCode: 'INVALID_URL',
      error: 'Missing or invalid radar frame URL',
      validation: null
    };
  }

  const candidates = [url];
  if (typeof options.fallbackUrl === 'string' && options.fallbackUrl) {
    candidates.push(options.fallbackUrl);
  }
  if (Array.isArray(options.fallbackUrls)) {
    for (const fb of options.fallbackUrls) {
      if (typeof fb === 'string' && fb && !candidates.includes(fb)) {
        candidates.push(fb);
      }
    }
  }

  let totalAttempts = 0;
  let lastResult = null;
  for (let i = 0; i < candidates.length; i++) {
    const res = await fetchSingleRadarBinaryCandidate(candidates[i], options);
    totalAttempts += res.attempts;
    lastResult = res;
    if (res.ok) {
      return {
        ...res,
        attempts: totalAttempts,
        usedFallback: i > 0,
        fallback: i > 0
      };
    }
  }

  return {
    ...(lastResult || {
      ok: false,
      url,
      status: 0,
      contentType: '',
      format: 'unknown',
      byteLength: 0,
      buffer: null,
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs),
      errorCode: 'FETCH_ERROR',
      error: 'All radar frame candidates failed',
      validation: null
    }),
    attempts: totalAttempts,
    usedFallback: candidates.length > 1,
    fallback: true
  };
}

/* ==================== PUBLIC WEATHER & RADAR FETCHERS ==================== */

function normalizeAlertFeatureTimestamps(feature, timeZone = DEFAULT_TIME_ZONE) {
  if (!feature || typeof feature !== 'object') return feature;
  const p = feature.properties || {};
  const sentMs = parseUtcTimestampMs(p.sent);
  const effectiveMs = parseUtcTimestampMs(p.effective ?? p.onset);
  const expiresMs = parseUtcTimestampMs(p.expires);
  const endsMs = parseUtcTimestampMs(p.ends);

  const normalizedTimestamps = {
    sentMs,
    effectiveMs,
    expiresMs,
    endsMs,
    sentCentral: formatCentralTime(sentMs, timeZone),
    effectiveCentral: formatCentralTime(effectiveMs, timeZone),
    expiresCentral: formatCentralTime(expiresMs, timeZone),
    endsCentral: formatCentralTime(endsMs, timeZone)
  };

  return {
    ...feature,
    ...normalizedTimestamps,
    properties: {
      ...p,
      ...normalizedTimestamps
    }
  };
}

function normalizeStormCellsGeoJson(fc, timeZone = DEFAULT_TIME_ZONE) {
  if (!isValidFeatureCollection(fc)) {
    return { type: 'FeatureCollection', features: [] };
  }
  return {
    ...fc,
    features: fc.features.map((f) => {
      if (!f || typeof f !== 'object') return f;
      const p = f.properties || {};
      const validMs = parseUtcTimestampMs(p.valid);
      if (validMs == null) return f;
      return {
        ...f,
        properties: {
          ...p,
          validMs,
          validUtc: new Date(validMs).toISOString(),
          validCentral: formatCentralTime(validMs, timeZone)
        }
      };
    })
  };
}

function assertValidCoords(lat, lon, context = 'lookup') {
  const numLat = Number(lat);
  const numLon = Number(lon);
  if (
    !Number.isFinite(numLat) ||
    !Number.isFinite(numLon) ||
    Math.abs(numLat) > 90 ||
    Math.abs(numLon) > 180
  ) {
    throw new WeatherApiError(`Invalid coordinates for ${context}`, {
      code: 'INVALID_COORDS',
      retryable: false
    });
  }
  return { lat: numLat, lon: numLon };
}

function extractElevationMeters(elevObj) {
  if (!elevObj || typeof elevObj !== 'object') return null;
  const val = Number(elevObj.value);
  if (!Number.isFinite(val)) return null;
  const unit = String(elevObj.unitCode || '').toLowerCase();
  if (unit.includes('ft') || unit.includes('foot') || unit.includes('feet')) {
    return val * 0.3048;
  }
  return val;
}

function formatCountyLabel(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) return null;
  if (/(county|parish|borough|census area|municipality|city)$/i.test(clean)) return clean;
  return `${clean} County`;
}

function extractZoneCode(zoneUrl) {
  const s = String(zoneUrl || '').trim();
  if (!s) return null;
  const parts = s.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

export function trimNwsGridData(gridPayload) {
  const props = gridPayload?.properties;
  if (!props || typeof props !== 'object') return null;
  const pickSeries = (key) => {
    const s = props[key];
    if (!s || typeof s !== 'object' || !Array.isArray(s.values)) return null;
    return { uom: s.uom || '', values: s.values.slice(0, 160) };
  };
  return {
    elevation: props.elevation || null,
    temperature: pickSeries('temperature'),
    dewpoint: pickSeries('dewpoint'),
    apparentTemperature: pickSeries('apparentTemperature'),
    probabilityOfPrecipitation: pickSeries('probabilityOfPrecipitation'),
    quantitativePrecipitation: pickSeries('quantitativePrecipitation'),
    snowfallAmount: pickSeries('snowfallAmount'),
    iceAccumulation: pickSeries('iceAccumulation'),
    windSpeed: pickSeries('windSpeed'),
    windGust: pickSeries('windGust'),
    windChill: pickSeries('windChill'),
    probabilityOfThunder: pickSeries('probabilityOfThunder'),
    skyCover: pickSeries('skyCover'),
    visibility: pickSeries('visibility'),
    weather: pickSeries('weather'),
    snowLevel: pickSeries('snowLevel')
  };
}

export async function fetchNwsPointBundle(lat, lon, force = false, options = {}) {
  if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  }
  const { lat: numLat, lon: numLon } = assertValidCoords(lat, lon, 'NWS point lookup');

  const rLat = numLat.toFixed(4);
  const rLon = numLon.toFixed(4);
  const fetchOpts = {
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };

  const pointRes = await ttlFetchJsonWithMeta(
    `nws_pt:${rLat},${rLon}`,
    `${NWS_BASE}/points/${rLat},${rLon}`,
    6 * 3600 * 1000,
    {
      headers: { Accept: 'application/geo+json' },
      timeoutMs: options.timeoutMs ?? 10000,
      force,
      validate: (d) => Boolean(d && typeof d === 'object' && d.properties),
      ...fetchOpts
    }
  );
  const pointData = pointRes.data;
  const props = pointData?.properties || {};
  const timeZone = options.timeZone || props.timeZone || DEFAULT_TIME_ZONE;

  const runFetch = (key, fn) => (!force ? dedupeInFlight(key, fn) : fn());
  const [forecastRes, hourlyRes, stationsRes, gridRes, countyRes] = await Promise.allSettled([
    props.forecast
      ? ttlFetchJsonWithMeta(
          `nws_fc:${rLat},${rLon}`,
          props.forecast,
          10 * 60 * 1000,
          {
            headers: { Accept: 'application/geo+json' },
            timeoutMs: options.timeoutMs ?? 10000,
            force,
            validate: (d) => Boolean(d && typeof d === 'object'),
            ...fetchOpts
          }
        )
      : Promise.resolve(null),
    props.forecastHourly
      ? ttlFetchJsonWithMeta(
          `nws_hr:${rLat},${rLon}`,
          props.forecastHourly,
          10 * 60 * 1000,
          {
            headers: { Accept: 'application/geo+json' },
            timeoutMs: options.timeoutMs ?? 10000,
            force,
            validate: (d) => Boolean(d && typeof d === 'object'),
            ...fetchOpts
          }
        )
      : Promise.resolve(null),
    props.observationStations
      ? ttlFetchJsonWithMeta(
          `nws_stn:${rLat},${rLon}`,
          props.observationStations,
          3600 * 1000,
          {
            headers: { Accept: 'application/geo+json' },
            timeoutMs: options.timeoutMs ?? 8000,
            force,
            validate: (d) => Boolean(d && typeof d === 'object' && Array.isArray(d.features)),
            ...fetchOpts
          }
        )
      : Promise.resolve(null),
    props.forecastGridData
      ? ttlFetchJsonWithMeta(
          `nws_grid:${rLat},${rLon}`,
          props.forecastGridData,
          10 * 60 * 1000,
          {
            headers: { Accept: 'application/geo+json' },
            timeoutMs: options.timeoutMs ?? 12000,
            force,
            validate: (d) => Boolean(d && typeof d === 'object'),
            ...fetchOpts
          }
        )
      : Promise.resolve(null),
    props.county
      ? ttlFetchJsonWithMeta(
          `nws_county:${props.county}`,
          props.county,
          24 * 3600 * 1000,
          {
            headers: { Accept: 'application/geo+json' },
            timeoutMs: options.countyTimeoutMs ?? 6000,
            force,
            validate: (d) => Boolean(d && typeof d === 'object' && d.properties),
            ...fetchOpts
          }
        )
      : Promise.resolve(null)
  ]);

function selectBestNwsObservationProps(payload, nowMs = Date.now()) {
  if (!payload || typeof payload !== 'object') return null;
  if (!Array.isArray(payload.features) || payload.features.length === 0) {
    return payload.properties || null;
  }
  const refMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  let newestDesc = '';
  for (const f of payload.features) {
    const d = String(f?.properties?.textDescription || '').trim();
    if (d) {
      newestDesc = d;
      break;
    }
  }
  for (const f of payload.features) {
    const p = f?.properties || null;
    if (!p) continue;
    const tsMs = parseUtcTimestampMs(p.timestamp);
    const ageMin = tsMs != null ? (refMs - tsMs) / 60000 : 999;
    const tVal = p.temperature?.value;
    if (ageMin <= 90 && ageMin >= -15 && tVal != null && Number.isFinite(Number(tVal))) {
      if (!String(p.textDescription || '').trim() && newestDesc) {
        return { ...p, textDescription: newestDesc };
      }
      return p;
    }
  }
  return payload.features[0]?.properties || null;
}

  // Multi-station consensus: query up to 6 closest ASOS/AWOS stations in parallel via recent feed
  const stationsPayload = stationsRes.status === 'fulfilled' ? stationsRes.value?.data : null;
  const stationsFromCache = stationsRes.status === 'fulfilled' ? Boolean(stationsRes.value?.fromCache) : true;
  const stationFeatures = Array.isArray(stationsPayload?.features)
    ? stationsPayload.features.slice(0, 6)
    : [];
  const obsRefMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  const obsResults = await Promise.allSettled(
    stationFeatures.map(async (sf) => {
      const sid = sf?.properties?.stationIdentifier;
      if (!sid) return null;
      let obsPayload = null;
      try {
        obsPayload = await runFetch(`nws_obs:${sid}`, () =>
          fetchJson(
            `${NWS_BASE}/stations/${encodeURIComponent(sid)}/observations?limit=5`,
            { Accept: 'application/geo+json' },
            options.obsTimeoutMs ?? 7000,
            fetchOpts
          )
        );
      } catch {
        obsPayload = null;
      }
      let obsProps = selectBestNwsObservationProps(obsPayload, obsRefMs);
      if (!obsProps) {
        const obsLatest = await runFetch(`nws_obs_latest:${sid}`, () =>
          fetchJson(
            `${NWS_BASE}/stations/${encodeURIComponent(sid)}/observations/latest`,
            { Accept: 'application/geo+json' },
            options.obsTimeoutMs ?? 7000,
            fetchOpts
          )
        );
        obsProps = selectBestNwsObservationProps(obsLatest, obsRefMs);
      }
      const obsMs = parseUtcTimestampMs(obsProps?.timestamp);
      const coords = Array.isArray(sf.geometry?.coordinates) && sf.geometry.coordinates.length >= 2
        ? sf.geometry.coordinates
        : null;
      const distanceMi = coords
        ? Number(haversineMiles(numLat, numLon, Number(coords[1]), Number(coords[0])).toFixed(2))
        : null;
      const stnElevM = extractElevationMeters(obsProps?.elevation) ?? extractElevationMeters(sf.properties?.elevation);
      const stnElevFt = stnElevM != null ? Math.round(stnElevM / 0.3048) : null;
      return {
        stationId: sid,
        stationName: sf.properties?.name || sid,
        coords,
        distanceMi,
        elevationM: stnElevM != null ? Number(stnElevM.toFixed(1)) : null,
        elevationFt: stnElevFt,
        timestampMs: obsMs,
        timestampUtc: obsMs != null ? new Date(obsMs).toISOString() : null,
        timeCentral: formatCentralTime(obsMs, timeZone),
        timeLocal: formatCentralTime(obsMs, timeZone),
        props: obsProps
      };
    })
  );

  const observations = obsResults
    .filter((r) => r.status === 'fulfilled' && r.value && r.value.props)
    .map((r) => r.value);

  const forecastData = forecastRes.status === 'fulfilled' ? forecastRes.value?.data : null;
  const hourlyData = hourlyRes.status === 'fulfilled' ? hourlyRes.value?.data : null;
  const gridDataRaw = gridRes.status === 'fulfilled' ? gridRes.value?.data : null;

  // Never report a fresh online NWS bundle when point/station/forecast metadata came solely from TTL cache
  // and EVERY live forecast/hourly/grid/observation network call failed (e.g. silent offline background poll).
  const hasAnyLiveNwsData =
    !pointRes.fromCache ||
    (props.forecast && forecastRes.status === 'fulfilled' && forecastData != null && !forecastRes.value?.fromCache) ||
    (props.forecastHourly && hourlyRes.status === 'fulfilled' && hourlyData != null && !hourlyRes.value?.fromCache) ||
    (props.forecastGridData && gridRes.status === 'fulfilled' && gridDataRaw != null && !gridRes.value?.fromCache) ||
    (!stationsFromCache && stationsPayload != null) ||
    observations.length > 0;
  if (!hasAnyLiveNwsData) {
    throw new WeatherApiError('All live NWS forecast and observation feeds unavailable', {
      code: 'NWS_OFFLINE',
      retryable: true,
      url: `${NWS_BASE}/points/${rLat},${rLon}`
    });
  }

  let latestObservationMs = null;
  for (const obs of observations) {
    if (obs.timestampMs != null && (latestObservationMs == null || obs.timestampMs > latestObservationMs)) {
      latestObservationMs = obs.timestampMs;
    }
  }

  const fetchedAtMs = Date.now();
  const ageMs = 0;
  const relLoc = props.relativeLocation?.properties;
  const cityLabel = relLoc ? `${relLoc.city}, ${relLoc.state}` : null;
  const trimmedGrid = gridDataRaw ? trimNwsGridData(gridDataRaw) : null;
  const gridElevM = extractElevationMeters(trimmedGrid?.elevation);
  const countyRawName = countyRes.status === 'fulfilled' ? countyRes.value?.data?.properties?.name : null;
  const countyName = formatCountyLabel(countyRawName);
  const wfoId = props.gridId || props.cwa || null;
  const gridX = Number.isFinite(Number(props.gridX)) ? Number(props.gridX) : null;
  const gridY = Number.isFinite(Number(props.gridY)) ? Number(props.gridY) : null;
  const forecastZone = extractZoneCode(props.forecastZone);

  return {
    cityLabel,
    stateCode: relLoc?.state || null,
    countyName,
    cwa: props.cwa || wfoId,
    wfoId,
    gridId: wfoId,
    gridX,
    gridY,
    forecastZone,
    radarStation: props.radarStation || null,
    timeZone,
    elevationM: gridElevM != null ? Number(gridElevM.toFixed(1)) : null,
    elevationFt: gridElevM != null ? Math.round(gridElevM / 0.3048) : null,
    forecastPeriods: forecastData?.properties?.periods || [],
    hourlyPeriods: hourlyData?.properties?.periods || [],
    gridData: trimmedGrid,
    observations,
    _meta: {
      source: 'nws-point-bundle',
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs, timeZone),
      pointFetchedAtMs: pointRes.fetchedAtMs,
      latestObservationMs,
      latestObservationUtc: latestObservationMs != null ? new Date(latestObservationMs).toISOString() : null,
      latestObservationCentral: formatCentralTime(latestObservationMs, timeZone),
      ageMs,
      ageMinutes: 0,
      isStale: false,
      degraded: {
        forecast: forecastRes.status !== 'fulfilled',
        hourly: hourlyRes.status !== 'fulfilled',
        stations: stationsRes.status !== 'fulfilled',
        gridData: Boolean(props.forecastGridData) && gridRes.status !== 'fulfilled'
      }
    }
  };
}

export async function fetchNwsAlerts(lat, lon, stateCode = null, options = {}) {
  const numLat = Number(lat);
  const numLon = Number(lon);
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;
  const nowMs = Date.now();

  if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) {
    return {
      localFeatures: [],
      regionalFeatures: [],
      _meta: {
        source: 'nws-alerts',
        fetchedAtMs: nowMs,
        fetchedAtUtc: new Date(nowMs).toISOString(),
        fetchedAtCentral: formatCentralTime(nowMs, timeZone),
        ageMs: 0,
        ageMinutes: 0,
        isStale: false,
        degraded: true,
        pointOk: false,
        areaOk: false,
        error: 'Invalid coordinates for NWS alerts'
      }
    };
  }

  const rLat = numLat.toFixed(4);
  const rLon = numLon.toFixed(4);
  const fetchOpts = {
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };
  const timeoutMs = options.timeoutMs ?? 12000;

  const runAlertFetch = (key, fn) => (!options.force ? dedupeInFlight(key, fn) : fn());
  const [pointAlertsRes, areaAlertsRes] = await Promise.allSettled([
    runAlertFetch(`nws_al_pt:${rLat},${rLon}`, () =>
      fetchJson(`${NWS_BASE}/alerts/active?point=${rLat},${rLon}`, { Accept: 'application/geo+json' }, timeoutMs, fetchOpts)
    ),
    stateCode
      ? runAlertFetch(`nws_al_area:${stateCode}`, () =>
          fetchJson(`${NWS_BASE}/alerts/active?area=${encodeURIComponent(stateCode)}`, { Accept: 'application/geo+json' }, timeoutMs, fetchOpts)
        )
      : Promise.resolve({ features: [] })
  ]);

  const rawLocal = (pointAlertsRes.status === 'fulfilled' && Array.isArray(pointAlertsRes.value?.features))
    ? pointAlertsRes.value.features
    : [];
  const rawRegional = (areaAlertsRes.status === 'fulfilled' && Array.isArray(areaAlertsRes.value?.features))
    ? areaAlertsRes.value.features
    : [];

  const localFeatures = [];
  const seenLocal = new Set();
  for (const lf of rawLocal) {
    const norm = normalizeAlertFeatureTimestamps(lf, timeZone);
    const id = norm?.id || norm?.properties?.id || norm?.properties?.['@id'] || null;
    if (id != null) {
      if (seenLocal.has(id)) continue;
      seenLocal.add(id);
    }
    localFeatures.push(norm);
  }

  const combined = [...localFeatures];
  const seenCombined = new Set(seenLocal);
  for (const rf of rawRegional) {
    const norm = normalizeAlertFeatureTimestamps(rf, timeZone);
    const id = norm?.id || norm?.properties?.id || norm?.properties?.['@id'] || null;
    if (id != null) {
      if (seenCombined.has(id)) continue;
      seenCombined.add(id);
    }
    combined.push(norm);
  }

  const fetchedAtMs = Date.now();
  const pointOk = pointAlertsRes.status === 'fulfilled';
  const areaOk = !stateCode || areaAlertsRes.status === 'fulfilled';
  const errors = [];
  if (!pointOk) errors.push(`point: ${pointAlertsRes.reason?.message || 'failed'}`);
  if (!areaOk) errors.push(`area: ${areaAlertsRes.reason?.message || 'failed'}`);

  return {
    localFeatures,
    regionalFeatures: combined,
    _meta: {
      source: 'nws-alerts',
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs, timeZone),
      ageMs: 0,
      ageMinutes: 0,
      isStale: false,
      degraded: !pointOk || !areaOk,
      pointOk,
      areaOk,
      error: errors.length ? errors.join('; ') : null
    }
  };
}

export async function fetchOpenMeteo(lat, lon, options = {}) {
  const { lat: numLat, lon: numLon } = assertValidCoords(lat, lon, 'Open-Meteo lookup');

  const params = new URLSearchParams({
    latitude: numLat.toFixed(4),
    longitude: numLon.toFixed(4),
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    timezone: 'auto',
    past_hours: '6',
    forecast_days: '7',
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'dew_point_2m',
      'precipitation',
      'rain',
      'snowfall',
      'weather_code',
      'cloud_cover',
      'pressure_msl',
      'surface_pressure',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m'
    ].join(','),
    hourly: [
      'temperature_2m',
      'dew_point_2m',
      'wet_bulb_temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'precipitation_probability',
      'precipitation',
      'rain',
      'showers',
      'snowfall',
      'snow_depth',
      'weather_code',
      'pressure_msl',
      'surface_pressure',
      'visibility',
      'wind_speed_10m',
      'wind_direction_10m',
      'temperature_925hPa',
      'wind_speed_925hPa',
      'wind_direction_925hPa',
      'temperature_850hPa',
      'wind_speed_850hPa',
      'wind_direction_850hPa',
      'wind_speed_700hPa',
      'wind_direction_700hPa',
      'wind_speed_500hPa',
      'wind_direction_500hPa',
      'temperature_700hPa',
      'temperature_500hPa',
      'geopotential_height_700hPa',
      'geopotential_height_500hPa',
      'wind_gusts_10m',
      'cloud_cover',
      'cape',
      'lifted_index',
      'convective_inhibition',
      'freezing_level_height',
      'soil_temperature_0cm',
      'soil_temperature_6cm',
      'shortwave_radiation',
      'is_day'
    ].join(',')
  });

  const omUrl = `${OPEN_METEO_BASE}?${params.toString()}`;
  const omKey = `om_cur:${numLat.toFixed(4)},${numLon.toFixed(4)}`;
  const doOmFetch = () =>
    fetchJson(
      omUrl,
      {},
      options.timeoutMs ?? 12000,
      {
        maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
        retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
        fetchImpl: options.fetchImpl ?? null,
        signal: options.signal ?? null
      }
    );
  const data = await (!options.force ? dedupeInFlight(omKey, doOmFetch) : doOmFetch());

  if (!data || typeof data !== 'object' || (!data.current && !data.hourly)) {
    throw new WeatherApiError('Malformed Open-Meteo response payload', {
      code: 'INVALID_PAYLOAD',
      retryable: false,
      url: OPEN_METEO_BASE
    });
  }

  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;
  const fetchedAtMs = parseUtcTimestampMs(options.nowMs) ?? Date.now();
  const utcOffsetSeconds = Number.isFinite(data.utc_offset_seconds) ? data.utc_offset_seconds : 0;

  let latestModelTimeMs = null;
  let normalizedCurrent = data.current;
  if (data.current && typeof data.current === 'object') {
    const curMs = parseUtcTimestampMs(data.current.time, { utcOffsetSeconds });
    if (curMs != null) {
      latestModelTimeMs = curMs;
      normalizedCurrent = {
        ...data.current,
        time: new Date(curMs).toISOString(),
        timeMs: curMs,
        timeCentral: formatCentralTime(curMs, timeZone)
      };
    }
  }

  let normalizedHourly = data.hourly;
  if (data.hourly && Array.isArray(data.hourly.time)) {
    const timeMs = [];
    const normalizedTimes = data.hourly.time.map((t) => {
      const ms = parseUtcTimestampMs(t, { utcOffsetSeconds });
      timeMs.push(ms);
      return ms != null ? new Date(ms).toISOString() : t;
    });
    normalizedHourly = {
      ...data.hourly,
      time: normalizedTimes,
      timeMs
    };
    if (latestModelTimeMs == null) {
      // Closest non-future hourly slot as model timestamp fallback
      for (const ms of timeMs) {
        if (ms != null && ms <= fetchedAtMs && (latestModelTimeMs == null || ms > latestModelTimeMs)) {
          latestModelTimeMs = ms;
        }
      }
    }
  }

  const effectiveMs = latestModelTimeMs != null ? Math.min(fetchedAtMs, latestModelTimeMs) : fetchedAtMs;
  const ageMs = Math.max(0, fetchedAtMs - effectiveMs);
  const ageMinutes = Number((ageMs / 60000).toFixed(1));
  const isStale = ageMs > STALE_THRESHOLD_MS;

  return {
    ...data,
    current: normalizedCurrent,
    hourly: normalizedHourly,
    _meta: {
      source: 'open-meteo',
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs, timeZone),
      latestModelTimeMs,
      latestModelTimeUtc: latestModelTimeMs != null ? new Date(latestModelTimeMs).toISOString() : null,
      latestModelTimeCentral: formatCentralTime(latestModelTimeMs, timeZone),
      ageMs,
      ageMinutes,
      isStale
    }
  };
}

export async function fetchSpcOverlayLayer(layerId = 1, force = false, options = {}) {
  const url = `${SPC_MAPSERVER_BASE}/${layerId}/query?where=1%3D1&outFields=*&f=geojson`;
  const commonOpts = {
    timeoutMs: options.timeoutMs ?? 10000,
    force,
    validate: isValidFeatureCollection,
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };
  try {
    return await ttlFetchJson(`spc_lyr:${layerId}`, url, 15 * 60 * 1000, commonOpts);
  } catch {
    if (layerId === 1) {
      return ttlFetchJson('spc_lyr:1_fb', SPC_DAY1_FALLBACK_URL, 15 * 60 * 1000, commonOpts)
        .catch(() => ({ type: 'FeatureCollection', features: [] }));
    }
    return { type: 'FeatureCollection', features: [] };
  }
}

function normalizeWpcEroFeatureCollection(fc) {
  if (!isValidFeatureCollection(fc)) return { type: 'FeatureCollection', features: [] };
  const mapOutlook = (raw) => {
    const u = String(raw || '').trim().toUpperCase();
    if (!u) return '';
    if (u.includes('HIGH')) return 'HIGH';
    if (u.includes('MDT') || u.includes('MODERATE')) return 'MDT';
    if (u.includes('SLGT') || u.includes('SLIGHT')) return 'SLGT';
    if (u.includes('MRGL') || u.includes('MARGINAL')) return 'MRGL';
    return u;
  };
  return {
    ...fc,
    features: fc.features.map((f) => {
      const p = f?.properties || {};
      const existingUpper = p.OUTLOOK ? String(p.OUTLOOK).trim() : '';
      const rawLower = p.outlook ? String(p.outlook).trim() : '';
      const mapped = mapOutlook(existingUpper || rawLower);
      return {
        ...f,
        properties: {
          ...p,
          OUTLOOK: mapped || existingUpper || rawLower || '',
          outlook: rawLower || existingUpper || ''
        }
      };
    })
  };
}

export async function fetchWpcFloodOutlook(force = false, options = {}) {
  try {
    const raw = await ttlFetchJson('wpc_ero', WPC_ERO_URL, 15 * 60 * 1000, {
      timeoutMs: options.timeoutMs ?? 10000,
      force,
      validate: isValidFeatureCollection,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
      fetchImpl: options.fetchImpl ?? null,
      signal: options.signal ?? null
    });
    return normalizeWpcEroFeatureCollection(raw);
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

/**
 * Single-call 6-model Open-Meteo ensemble (HRRR 3km, NBM 2.5km, ECMWF IFS 0.25°, ECMWF AIFS 0.25°, DWD ICON 11km, GFS Global 0.25°)
 * with graceful 4-model & best_match fallbacks and all surface, upper-air, convective, and soil fields (Spec §2.1 & §2.2).
 */
export async function fetchOpenMeteoEnsemble(lat, lon, force = false, options = {}) {
  if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  } else {
    force = Boolean(force || options?.force);
  }
  const { lat: rLat, lon: rLon } = assertValidCoords(lat, lon, 'Open-Meteo 6-model ensemble lookup');
  const qLat = rLat.toFixed(4);
  const qLon = rLon.toFixed(4);
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;

  const buildUrl = (modelsSlug) => {
    const params = new URLSearchParams({
      latitude: qLat,
      longitude: qLon,
      ...(modelsSlug ? { models: modelsSlug } : {}),
      hourly: OPEN_METEO_ENSEMBLE_HOURLY_FIELDS.join(','),
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      precipitation_unit: 'inch',
      timezone: 'UTC',
      past_hours: '6',
      forecast_days: '7'
    });
    return `${OPEN_METEO_BASE}?${params.toString()}`;
  };

  const fetchOpts = {
    timeoutMs: options.timeoutMs ?? 12000,
    force,
    validate: (d) => Boolean(d && typeof d === 'object' && d.hourly && Array.isArray(d.hourly.time)),
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };

  let usedModels = OPEN_METEO_ENSEMBLE_MODELS;
  let res;
  try {
    res = await ttlFetchJsonWithMeta(`om_ens6:${qLat},${qLon}`, buildUrl(OPEN_METEO_ENSEMBLE_MODELS), 5 * 60 * 1000, fetchOpts);
  } catch (primaryErr) {
    try {
      usedModels = OPEN_METEO_ENSEMBLE_FALLBACK_MODELS;
      res = await ttlFetchJsonWithMeta(`om_ens4:${qLat},${qLon}`, buildUrl(OPEN_METEO_ENSEMBLE_FALLBACK_MODELS), 5 * 60 * 1000, fetchOpts);
    } catch {
      try {
        usedModels = 'best_match';
        res = await ttlFetchJsonWithMeta(`om_best:${qLat},${qLon}`, buildUrl(null), 5 * 60 * 1000, fetchOpts);
      } catch {
        throw primaryErr;
      }
    }
  }

  const data = res.data;
  const fetchedAtMs = parseUtcTimestampMs(options.nowMs) ?? res.fetchedAtMs ?? Date.now();
  const utcOffsetSeconds = Number.isFinite(data.utc_offset_seconds) ? data.utc_offset_seconds : 0;
  const timeMs = [];
  const normalizedTimes = (data.hourly.time || []).map((t) => {
    const ms = parseUtcTimestampMs(t, { utcOffsetSeconds });
    timeMs.push(ms);
    return ms != null ? new Date(ms).toISOString() : t;
  });

  let latestModelTimeMs = null;
  if (data.current?.time != null) {
    latestModelTimeMs = parseUtcTimestampMs(data.current.time, { utcOffsetSeconds });
  }
  if (latestModelTimeMs == null) {
    let latestPastHourlyMs = null;
    for (const ms of timeMs) {
      if (ms != null && ms <= fetchedAtMs && (latestPastHourlyMs == null || ms > latestPastHourlyMs)) {
        latestPastHourlyMs = ms;
      }
    }
    // Hourly model grids step on the top of each hour (:00); treat as fresh when current hour is covered (<= 65m)
    if (latestPastHourlyMs != null) {
      latestModelTimeMs = (fetchedAtMs - latestPastHourlyMs <= 65 * 60000) ? fetchedAtMs : latestPastHourlyMs;
    }
  }
  const effectiveMs = latestModelTimeMs != null ? Math.min(fetchedAtMs, latestModelTimeMs) : fetchedAtMs;
  const ageMs = Math.max(0, fetchedAtMs - effectiveMs);
  const ageMinutes = Number((ageMs / 60000).toFixed(1));

  return {
    ...data,
    hourly: {
      ...data.hourly,
      time: normalizedTimes,
      timeMs
    },
    _meta: {
      source: usedModels === OPEN_METEO_ENSEMBLE_MODELS
        ? 'open-meteo-ensemble-6model'
        : (usedModels === 'best_match' ? 'open-meteo-best-match' : 'open-meteo-ensemble-4model'),
      models: usedModels.split(','),
      fetchedAtMs,
      fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
      fetchedAtCentral: formatCentralTime(fetchedAtMs, timeZone),
      latestModelTimeMs,
      latestModelTimeUtc: latestModelTimeMs != null ? new Date(latestModelTimeMs).toISOString() : null,
      latestModelTimeCentral: formatCentralTime(latestModelTimeMs, timeZone),
      ageMs,
      ageMinutes,
      isStale: ageMs > STALE_THRESHOLD_MS
    }
  };
}

export async function fetchOpenMeteoWinterModels(lat, lon, force = false, options = {}) {
  return fetchOpenMeteoEnsemble(lat, lon, force, options);
}

/**
 * Formats a UTC epoch ms / ISO timestamp strictly in 24-hour UTC ("22:00 UTC").
 */
export function formatUtcClock(msOrIso) {
  const ms = parseUtcTimestampMs(msOrIso);
  if (ms == null) return '-- UTC';
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/**
 * Lightweight (~400 B) operational model initialization metadata from Open-Meteo static/meta.json
 * (Spec §2.4: HRRR 3 km init time, strict 5s timeout, async non-blocking, graceful null fallback).
 */
export async function fetchOpenMeteoModelMeta(force = false, options = {}) {
  if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  } else {
    force = Boolean(force || options?.force);
  }
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;
  try {
    const res = await ttlFetchJsonWithMeta('om_hrrr_meta', OPEN_METEO_HRRR_META_URL, 5 * 60 * 1000, {
      timeoutMs: options.timeoutMs ?? 5000,
      force,
      maxRetries: options.maxRetries ?? 1,
      retryBaseDelayMs: options.retryBaseDelayMs ?? 200,
      validate: (d) => Boolean(d && typeof d === 'object' && Number.isFinite(Number(d.last_run_initialisation_time))),
      fetchImpl: options.fetchImpl ?? null,
      signal: options.signal ?? null
    });
    const raw = res?.data;
    const initSec = Number(raw?.last_run_initialisation_time);
    const initTimeMs = Number.isFinite(initSec) ? parseUtcTimestampMs(initSec) : null;
    if (initTimeMs == null) return null;
    const updateIntervalSec = Number.isFinite(Number(raw?.update_interval_seconds))
      ? Number(raw.update_interval_seconds)
      : 3600;
    return {
      model: 'HRRR 3km',
      modelSlug: 'ncep_hrrr_conus',
      initTimeMs,
      initTimeUtc: new Date(initTimeMs).toISOString(),
      initTimeUtcLabel: formatUtcClock(initTimeMs),
      initTimeLocalLabel: formatCentralTime(initTimeMs, timeZone),
      updateIntervalSec,
      fetchedAtMs: res.fetchedAtMs ?? Date.now(),
      source: 'open-meteo-static-meta'
    };
  } catch {
    return null;
  }
}

function getAttrCI(attrs, ...keys) {
  if (!attrs || typeof attrs !== 'object') return null;
  for (const k of keys) {
    if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== '') return attrs[k];
  }
  const lowerMap = {};
  for (const [k, v] of Object.entries(attrs)) {
    lowerMap[k.toLowerCase()] = v;
  }
  for (const k of keys) {
    const v = lowerMap[k.toLowerCase()];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

function parseSpcCatLabel(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return 'NONE';
  if (s.includes('HIGH')) return 'HIGH';
  if (s.includes('MDT') || s.includes('MODERATE')) return 'MDT';
  if (s.includes('ENH')) return 'ENH';
  if (s.includes('SLGT') || s.includes('SLIGHT')) return 'SLGT';
  if (s.includes('MRGL') || s.includes('MARGINAL')) return 'MRGL';
  if (s.includes('TSTM')) return 'TSTM';
  return 'NONE';
}

function parseSpcCigLabel(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return 'NONE';
  if (s.includes('CIG3')) return 'CIG3';
  if (s.includes('CIG2')) return 'CIG2';
  if (s.includes('CIG1')) return 'CIG1';
  if (s.includes('SIGN') || s.includes('SIG')) return 'SIGN';
  return 'NONE';
}

function spcCigRank(cig) {
  if (cig === 'CIG3') return 3;
  if (cig === 'CIG2') return 2;
  if (cig === 'CIG1' || cig === 'SIGN') return 1;
  return 0;
}

function extractSpcCatFromArcGis(payload) {
  const rankMap = { NONE: 0, TSTM: 1, MRGL: 2, SLGT: 3, ENH: 4, MDT: 5, HIGH: 6 };
  let best = 'NONE';
  for (const f of payload?.features || []) {
    const attrs = f?.attributes || f?.properties || {};
    const raw = getAttrCI(attrs, 'label', 'label2', 'outlook');
    const norm = parseSpcCatLabel(raw);
    if ((rankMap[norm] || 0) > (rankMap[best] || 0)) best = norm;
  }
  return best;
}

function extractSpcProbFromArcGis(payload) {
  let bestPct = 0;
  let inlineCig = 'NONE';
  for (const f of payload?.features || []) {
    const attrs = f?.attributes || f?.properties || {};
    const raw = String(getAttrCI(attrs, 'label', 'label2', 'dn') ?? '').trim().toUpperCase();
    if (!raw) continue;
    const cig = parseSpcCigLabel(raw);
    if (spcCigRank(cig) > spcCigRank(inlineCig)) inlineCig = cig;
    const n = parseFloat(raw.replace('%', ''));
    if (Number.isFinite(n) && n > 0) {
      const pct = n <= 1 ? Math.round(n * 100) : Math.round(n);
      if (pct > bestPct) bestPct = pct;
    }
  }
  return { pct: bestPct, inlineCig };
}

function extractSpcCigFromArcGis(payload) {
  let best = 'NONE';
  for (const f of payload?.features || []) {
    const attrs = f?.attributes || f?.properties || {};
    const raw = getAttrCI(attrs, 'label', 'label2', 'dn');
    const cig = parseSpcCigLabel(raw);
    if (spcCigRank(cig) > spcCigRank(best)) best = cig;
  }
  return best;
}

function formatSpcProbWithCig(pct, cig) {
  if (!pct || pct <= 0) return 'NONE';
  if (cig && cig !== 'NONE') return `${pct}% ${cig}`;
  return `${pct}%`;
}

/**
 * Exact server-side ArcGIS Point-in-Polygon SPC Day 1–3 Cat/Prob/2026 CIG queries (Spec §2.1, §2.3, §6.1).
 */
export async function fetchSpcPointOutlooks(lat, lon, force = false, options = {}) {
  if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  }
  const { lat: numLat, lon: numLon } = assertValidCoords(lat, lon, 'SPC point-in-polygon lookup');
  const rLat = numLat.toFixed(4);
  const rLon = numLon.toFixed(4);
  const cacheKey = `spc_pip:${rLat},${rLon}`;
  if (!force) {
    const cached = RESPONSE_CACHE.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) return cached.data;
  }

  const sharedOpts = {
    timeoutMs: options.timeoutMs ?? 9000,
    maxRetries: options.maxRetries ?? 1,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };

  const executeLookup = async () => {
    const results = await Promise.allSettled(
      SPC_PIP_LAYERS.map((layerId) => {
        const url = `${SPC_MAPSERVER_BASE}/${layerId}/query?geometry=${encodeURIComponent(`${rLon},${rLat}`)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json`;
        return fetchJson(url, {}, sharedOpts.timeoutMs, sharedOpts);
      })
    );

    const byLayer = {};
    let pipSucceededCount = 0;
    SPC_PIP_LAYERS.forEach((layerId, i) => {
      const r = results[i];
      if (r.status === 'fulfilled' && r.value && Array.isArray(r.value.features)) {
        byLayer[layerId] = r.value;
        pipSucceededCount += 1;
      } else {
        byLayer[layerId] = null;
      }
    });

    let day1FallbackUsed = false;
    if (!byLayer[1]) {
      try {
        const fbGeo = await ttlFetchJson('spc_lyr:1_fb', SPC_DAY1_FALLBACK_URL, 15 * 60 * 1000, {
          ...sharedOpts,
          force,
          timeoutMs: Math.min(sharedOpts.timeoutMs, 8000),
          validate: isValidFeatureCollection
        });
        const matched = (fbGeo?.features || []).filter((f) => f?.geometry && isPointInGeometry(numLat, numLon, f.geometry));
        byLayer[1] = { features: matched };
        day1FallbackUsed = true;
      } catch {
        // Leave byLayer[1] as null when fallback also fails
      }
    }

    const d1Tor = extractSpcProbFromArcGis(byLayer[3]);
    const d1TorCig = spcCigRank(extractSpcCigFromArcGis(byLayer[2])) >= spcCigRank(d1Tor.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[2]) : d1Tor.inlineCig;
    const d1Hail = extractSpcProbFromArcGis(byLayer[5]);
    const d1HailCig = spcCigRank(extractSpcCigFromArcGis(byLayer[4])) >= spcCigRank(d1Hail.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[4]) : d1Hail.inlineCig;
    const d1Wind = extractSpcProbFromArcGis(byLayer[7]);
    const d1WindCig = spcCigRank(extractSpcCigFromArcGis(byLayer[6])) >= spcCigRank(d1Wind.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[6]) : d1Wind.inlineCig;

    const d2Tor = extractSpcProbFromArcGis(byLayer[11]);
    const d2TorCig = spcCigRank(extractSpcCigFromArcGis(byLayer[10])) >= spcCigRank(d2Tor.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[10]) : d2Tor.inlineCig;
    const d2Hail = extractSpcProbFromArcGis(byLayer[13]);
    const d2HailCig = spcCigRank(extractSpcCigFromArcGis(byLayer[12])) >= spcCigRank(d2Hail.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[12]) : d2Hail.inlineCig;
    const d2Wind = extractSpcProbFromArcGis(byLayer[15]);
    const d2WindCig = spcCigRank(extractSpcCigFromArcGis(byLayer[14])) >= spcCigRank(d2Wind.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[14]) : d2Wind.inlineCig;

    const d3Prob = extractSpcProbFromArcGis(byLayer[19]);
    const d3Cig = spcCigRank(extractSpcCigFromArcGis(byLayer[18])) >= spcCigRank(d3Prob.inlineCig)
      ? extractSpcCigFromArcGis(byLayer[18]) : d3Prob.inlineCig;

    const succeededCount = pipSucceededCount + (day1FallbackUsed ? 1 : 0);
    const out = {
      day1Category: extractSpcCatFromArcGis(byLayer[1]),
      day1TornadoProb: formatSpcProbWithCig(d1Tor.pct, d1TorCig),
      day1TornadoCig: d1TorCig,
      day1HailProb: formatSpcProbWithCig(d1Hail.pct, d1HailCig),
      day1HailCig: d1HailCig,
      day1WindProb: formatSpcProbWithCig(d1Wind.pct, d1WindCig),
      day1WindCig: d1WindCig,
      day2Category: extractSpcCatFromArcGis(byLayer[9]),
      day2TornadoProb: formatSpcProbWithCig(d2Tor.pct, d2TorCig),
      day2TornadoCig: d2TorCig,
      day2HailProb: formatSpcProbWithCig(d2Hail.pct, d2HailCig),
      day2HailCig: d2HailCig,
      day2WindProb: formatSpcProbWithCig(d2Wind.pct, d2WindCig),
      day2WindCig: d2WindCig,
      day3Category: extractSpcCatFromArcGis(byLayer[17]),
      day3Prob: formatSpcProbWithCig(d3Prob.pct, d3Cig),
      day3Cig: d3Cig,
      _meta: {
        source: day1FallbackUsed ? 'spc-mapserver-pip+day1-fallback' : 'spc-mapserver-pip',
        fetchedAtMs: Date.now(),
        succeededCount,
        pipSucceededCount,
        day1FallbackUsed,
        totalLayers: SPC_PIP_LAYERS.length,
        degraded: pipSucceededCount < SPC_PIP_LAYERS.length
      }
    };
    // Prevent cache poisoning on partial/degraded upstream failures: cache only when all PIP layers succeed
    if (pipSucceededCount === SPC_PIP_LAYERS.length) {
      setCacheEntry(cacheKey, out, 15 * 60 * 1000, out._meta.fetchedAtMs);
    }
    return out;
  };

  return !force ? dedupeInFlight(cacheKey, executeLookup) : executeLookup();
}

async function fetchWpcWssiLayerWithStatus(layerId = 4, force = false, options = {}) {
  if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  }
  const numId = Number(layerId);
  const safeId = Number.isFinite(numId) && numId >= 0 ? Math.trunc(numId) : 4;
  const url = `${WPC_WSSI_BASE}/${safeId}/query?where=1%3D1&outFields=impact,valid_time,issue_time,component&maxAllowableOffset=0.05&geometryPrecision=3&f=geojson`;
  try {
    const data = await ttlFetchJson(`wpc_wssi:${safeId}`, url, 15 * 60 * 1000, {
      timeoutMs: options.timeoutMs ?? 10000,
      force,
      validate: isValidFeatureCollection,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
      fetchImpl: options.fetchImpl ?? null,
      signal: options.signal ?? null
    });
    return { ok: true, data };
  } catch {
    return { ok: false, data: { type: 'FeatureCollection', features: [] } };
  }
}

export async function fetchWpcWssiLayer(layerId = 4, force = false, options = {}) {
  const res = await fetchWpcWssiLayerWithStatus(layerId, force, options);
  return res.data;
}

export async function fetchWpcWssiBundle(overlayLayerId = 4, force = false, options = {}) {
  if (typeof overlayLayerId === 'object' && overlayLayerId !== null) {
    options = overlayLayerId;
    force = Boolean(options.force);
    overlayLayerId = options.overlayLayerId ?? 4;
  } else if (typeof force === 'object' && force !== null) {
    options = force;
    force = Boolean(options.force);
  }
  const layerIds = [4, 1, 2, 3, 19, 9];
  const results = await Promise.all(
    layerIds.map((id) => fetchWpcWssiLayerWithStatus(id, force, options))
  );
  const layers = {};
  const failedLayerIds = [];
  let succeededCount = 0;
  layerIds.forEach((id, i) => {
    const entry = results[i];
    if (entry?.ok && entry.data) {
      layers[id] = entry.data;
      succeededCount += 1;
    } else {
      layers[id] = { type: 'FeatureCollection', features: [] };
      failedLayerIds.push(id);
    }
  });
  const reqId = Number(overlayLayerId);
  const activeId = layers[reqId] ? reqId : 4;
  const nowMs = Date.now();
  return {
    overlayLayerId: activeId,
    layers,
    overlayGeoJson: layers[activeId] || { type: 'FeatureCollection', features: [] },
    fetchedAtMs: nowMs,
    _meta: {
      degraded: failedLayerIds.length > 0,
      allFailed: succeededCount === 0,
      succeededCount,
      failedLayerIds,
      fetchedAtMs: succeededCount > 0 ? nowMs : null
    }
  };
}

export async function fetchNwsAfd(cwa, force = false, options = {}) {
  if (!cwa) return null;
  const cacheKey = `afd:${cwa}`;
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;
  if (!force) {
    const cached = RESPONSE_CACHE.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) return cached.data;
  }
  const fetchOpts = {
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };
  const runAfd = async () => {
    try {
      const list = await fetchJson(
        `${NWS_BASE}/products/types/AFD/locations/${encodeURIComponent(cwa)}`,
        { Accept: 'application/ld+json' },
        options.timeoutMs ?? 8000,
        fetchOpts
      );
      const first = list?.['@graph']?.[0];
      if (!first?.id) return null;
      const detail = await fetchJson(
        `${NWS_BASE}/products/${encodeURIComponent(first.id)}`,
        { Accept: 'application/ld+json' },
        options.timeoutMs ?? 9000,
        fetchOpts
      );
      const fullText = (detail?.productText || '').trim();
      if (!fullText) return null;

      // Extract Synopsis / Key Messages / Short Term excerpt
      const lines = fullText.split('\n').map((l) => l.trim()).filter(Boolean);
      const keyIdx = lines.findIndex((l) => l.includes('.KEY MESSAGES') || l.includes('.SYNOPSIS') || l.includes('.SHORT TERM'));
      const excerptLines = keyIdx >= 0 ? lines.slice(keyIdx, keyIdx + 8) : lines.slice(0, 7);
      const issuedMs = parseUtcTimestampMs(detail?.issuanceTime);
      const issuedLabel = issuedMs != null ? formatCentralTime(issuedMs, timeZone) : 'Latest';
      const rawOffice = detail?.issuingOffice || `NWS ${cwa}`;
      const office = rawOffice.toUpperCase().startsWith('NWS') ? rawOffice : `NWS ${rawOffice}`;
      const fetchedAtMs = Date.now();

      const result = {
        office,
        issuedLabel,
        issuedMs,
        issuedUtc: issuedMs != null ? new Date(issuedMs).toISOString() : null,
        issuedCentral: issuedLabel,
        synopsisExcerpt: excerptLines.join('\n'),
        fullText,
        _meta: {
          source: 'nws-afd',
          fetchedAtMs,
          fetchedAtUtc: new Date(fetchedAtMs).toISOString(),
          fetchedAtCentral: formatCentralTime(fetchedAtMs, timeZone)
        }
      };
      setCacheEntry(cacheKey, result, 10 * 60 * 1000, fetchedAtMs);
      return result;
    } catch {
      return null;
    }
  };
  return !force ? dedupeInFlight(cacheKey, runAfd) : runAfd();
}

function normalizeNwsWatchesToFeatureCollection(nwsFc) {
  if (!isValidFeatureCollection(nwsFc)) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: nwsFc.features.map((f) => {
      const p = f?.properties || {};
      const ev = String(p.event || '').toUpperCase();
      const desc = `${p.headline || ''} ${p.description || ''}`.toUpperCase();
      const isTor = ev.includes('TORNADO');
      const isPds = desc.includes('PARTICULARLY DANGEROUS SITUATION');
      const numMatch = desc.match(/WATCH\s+(?:NUMBER\s+|#)?(\d{1,4})/i);
      return {
        type: 'Feature',
        geometry: f.geometry || null,
        properties: {
          ...p,
          num: p.num || (numMatch ? numMatch[1] : ''),
          type: isTor ? 'TOR' : 'SVR',
          is_pds: isPds,
          pds: isPds ? 'Y' : 'N',
          issue: p.effective || p.sent || null,
          expire: p.expires || p.ends || null
        }
      };
    })
  };
}

function normalizeNoaaMcdFeatureCollection(fc, nowMs = Date.now()) {
  if (!isValidFeatureCollection(fc)) return { type: 'FeatureCollection', features: [] };
  return {
    ...fc,
    features: fc.features.map((f) => {
      const p = f?.properties || {};
      const nameStr = String(p.name || p.NAME || '').trim();
      const folderStr = String(p.folderpath || p.FOLDERPATH || '').trim();
      const numMatch = `${nameStr} ${folderStr}`.match(/MD\s*#?(\d{1,5})/i);
      const num = p.num ?? p.NUM ?? p.id ?? (numMatch ? numMatch[1] : '');
      let expire = p.expire ?? p.utc_expire ?? null;
      if (!expire && folderStr) {
        const tillMatch = folderStr.match(/Active\s+Till\s+(\d{2})(\d{2})\s*UTC/i);
        if (tillMatch) {
          const hh = Number(tillMatch[1]);
          const mm = Number(tillMatch[2]);
          const d = new Date(nowMs);
          d.setUTCHours(hh, mm, 0, 0);
          if (d.getTime() < nowMs - 6 * 3600 * 1000) {
            d.setUTCDate(d.getUTCDate() + 1);
          }
          expire = d.toISOString();
        }
      }
      const concerning = String(p.concerning || p.CONCERNING || '').trim() || folderStr || nameStr;
      return {
        ...f,
        properties: {
          ...p,
          num: String(num || ''),
          concerning,
          expire
        }
      };
    })
  };
}

async function fetchSpcMcdsWithFallback(force, sharedOpts) {
  try {
    return await ttlFetchJson('iem_mcd_v1', IEM_SPC_MCD_URL, 60000, { ...sharedOpts, timeoutMs: Math.min(sharedOpts.timeoutMs, 9000), force });
  } catch {
    const raw = await ttlFetchJson('noaa_mcd_fb', NOAA_SPC_MCD_URL, 60000, { ...sharedOpts, timeoutMs: Math.min(sharedOpts.timeoutMs, 9000), force });
    return normalizeNoaaMcdFeatureCollection(raw);
  }
}

async function fetchSpcWatchesWithFallback(force, sharedOpts) {
  try {
    return await ttlFetchJson('iem_watch_v1', IEM_SPC_WATCH_URL, 60000, { ...sharedOpts, timeoutMs: Math.min(sharedOpts.timeoutMs, 9000), force });
  } catch {
    const raw = await ttlFetchJson('nws_watch_fb', NWS_WATCH_FALLBACK_URL, 120000, {
      ...sharedOpts,
      headers: { Accept: 'application/geo+json' },
      timeoutMs: Math.min(sharedOpts.timeoutMs, 8000),
      force
    });
    return normalizeNwsWatchesToFeatureCollection(raw);
  }
}

export async function fetchIemStormIntel(spcOverlayLayerId = 1, options = {}) {
  const includeFlood = typeof options === 'boolean' ? options : Boolean(options?.includeFlood);
  const force = typeof options === 'object' ? Boolean(options?.force) : false;
  const timeZone = (typeof options === 'object' && options?.timeZone) ? options.timeZone : DEFAULT_TIME_ZONE;
  const empty = { type: 'FeatureCollection', features: [] };

  const sharedOpts = {
    timeoutMs: (typeof options === 'object' && options?.timeoutMs) ? options.timeoutMs : 10000,
    force,
    validate: isValidFeatureCollection,
    maxRetries: (typeof options === 'object' && options?.maxRetries != null) ? options.maxRetries : DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: (typeof options === 'object' && options?.retryBaseDelayMs != null) ? options.retryBaseDelayMs : DEFAULT_RETRY_BASE_MS,
    fetchImpl: (typeof options === 'object' && options?.fetchImpl) ? options.fetchImpl : null,
    signal: (typeof options === 'object' && options?.signal) ? options.signal : null
  };

  const cachedWpc = RESPONSE_CACHE.get('wpc_ero');
  const validCachedWpc = (cachedWpc && Date.now() < cachedWpc.expiresAt) ? cachedWpc.data : empty;

  const [
    cellsRes, lsrRes, mcdRes, watchRes, mpdRes, wpcRes,
    spcOverlayRes, spcDay1Res, spcTorRes, spcHailRes, spcWindRes, spcDay2Res, spcDay3Res
  ] = await Promise.allSettled([
    ttlFetchJsonWithMeta('iem_cells', `${IEM_BASE}/geojson/nexrad_attr.geojson`, 40000, sharedOpts),
    ttlFetchJson('iem_lsr', `${IEM_BASE}/geojson/lsr.geojson?hours=6`, 60000, sharedOpts),
    fetchSpcMcdsWithFallback(force, sharedOpts),
    fetchSpcWatchesWithFallback(force, sharedOpts),
    ttlFetchJson('iem_wpc_mpd_v1', IEM_WPC_MPD_URL, 120000, { ...sharedOpts, timeoutMs: Math.min(sharedOpts.timeoutMs, 9000) }),
    includeFlood ? fetchWpcFloodOutlook(force, sharedOpts) : Promise.resolve(validCachedWpc),
    fetchSpcOverlayLayer(spcOverlayLayerId, force, sharedOpts),
    spcOverlayLayerId === 1 ? Promise.resolve(null) : fetchSpcOverlayLayer(1, force, sharedOpts),
    fetchSpcOverlayLayer(3, force, sharedOpts),
    fetchSpcOverlayLayer(5, force, sharedOpts),
    fetchSpcOverlayLayer(7, force, sharedOpts),
    fetchSpcOverlayLayer(9, force, sharedOpts),
    fetchSpcOverlayLayer(17, force, sharedOpts)
  ]);

  const overlayGeo = spcOverlayRes.status === 'fulfilled' ? spcOverlayRes.value : empty;
  const day1CatGeo = spcOverlayLayerId === 1
    ? overlayGeo
    : (spcDay1Res.status === 'fulfilled' && spcDay1Res.value ? spcDay1Res.value : empty);

  const cellsFetchedAtMs = cellsRes.status === 'fulfilled' ? cellsRes.value.fetchedAtMs : null;
  const stormCellsGeoJson = cellsRes.status === 'fulfilled'
    ? normalizeStormCellsGeoJson(cellsRes.value.data, timeZone)
    : empty;

  let latestCellMs = null;
  for (const f of stormCellsGeoJson.features) {
    const ms = f?.properties?.validMs;
    if (ms != null && (latestCellMs == null || ms > latestCellMs)) {
      latestCellMs = ms;
    }
  }

  const nowMs = Date.now();
  const effectiveMs = latestCellMs != null && cellsFetchedAtMs != null
    ? Math.min(cellsFetchedAtMs, latestCellMs)
    : (latestCellMs ?? cellsFetchedAtMs);
  const ageMs = effectiveMs != null ? Math.max(0, nowMs - effectiveMs) : 0;
  const ageMinutes = Number((ageMs / 60000).toFixed(1));

  const degradedFeeds = [];
  if (cellsRes.status !== 'fulfilled') degradedFeeds.push('stormCells');
  if (lsrRes.status !== 'fulfilled') degradedFeeds.push('lsr');
  if (mcdRes.status !== 'fulfilled') degradedFeeds.push('mcd');
  if (watchRes.status !== 'fulfilled') degradedFeeds.push('spcWatches');
  if (mpdRes.status !== 'fulfilled') degradedFeeds.push('wpcMpd');
  if (wpcRes.status !== 'fulfilled') degradedFeeds.push('wpcFlood');
  if (spcOverlayRes.status !== 'fulfilled') degradedFeeds.push('spcOverlay');

  const succeededFeeds = [];
  if (cellsRes.status === 'fulfilled') succeededFeeds.push('stormCells');
  if (lsrRes.status === 'fulfilled') succeededFeeds.push('lsr');
  if (mcdRes.status === 'fulfilled') succeededFeeds.push('mcd');
  if (watchRes.status === 'fulfilled') succeededFeeds.push('spcWatches');
  if (mpdRes.status === 'fulfilled') succeededFeeds.push('wpcMpd');
  if (includeFlood && wpcRes.status === 'fulfilled' && wpcRes.value?.features?.length) succeededFeeds.push('wpcFlood');
  if (spcOverlayRes.status === 'fulfilled' && overlayGeo?.features?.length) succeededFeeds.push('spcOverlay');

  return {
    stormCellsGeoJson,
    lsrGeoJson: lsrRes.status === 'fulfilled' ? lsrRes.value : empty,
    mcdGeoJson: mcdRes.status === 'fulfilled' ? mcdRes.value : empty,
    spcWatchesGeoJson: watchRes.status === 'fulfilled' ? watchRes.value : empty,
    wpcMpdGeoJson: mpdRes.status === 'fulfilled' ? mpdRes.value : empty,
    wpcFloodGeoJson: wpcRes.status === 'fulfilled' ? wpcRes.value : empty,
    spcOverlayGeoJson: overlayGeo,
    spcDay1GeoJson: day1CatGeo,
    spcDay1TorGeoJson: spcTorRes.status === 'fulfilled' ? spcTorRes.value : empty,
    spcDay1HailGeoJson: spcHailRes.status === 'fulfilled' ? spcHailRes.value : empty,
    spcDay1WindGeoJson: spcWindRes.status === 'fulfilled' ? spcWindRes.value : empty,
    spcDay2GeoJson: spcDay2Res.status === 'fulfilled' ? spcDay2Res.value : empty,
    spcDay3GeoJson: spcDay3Res.status === 'fulfilled' ? spcDay3Res.value : empty,
    _meta: {
      source: 'iem-storm-intel',
      fetchedAtMs: cellsFetchedAtMs,
      fetchedAtUtc: cellsFetchedAtMs != null ? new Date(cellsFetchedAtMs).toISOString() : null,
      fetchedAtCentral: cellsFetchedAtMs != null ? formatCentralTime(cellsFetchedAtMs, timeZone) : '--',
      latestCellMs,
      latestCellUtc: latestCellMs != null ? new Date(latestCellMs).toISOString() : null,
      latestCellCentral: formatCentralTime(latestCellMs, timeZone),
      ageMs,
      ageMinutes,
      isStale: effectiveMs != null && ageMs > STALE_THRESHOLD_MS,
      degraded: degradedFeeds.length > 0,
      degradedFeeds,
      succeededFeeds,
      anyCoreFeedSucceeded: cellsRes.status === 'fulfilled' || lsrRes.status === 'fulfilled' || mcdRes.status === 'fulfilled' || watchRes.status === 'fulfilled'
    }
  };
}

function attachFramesMeta(frames, meta) {
  Object.defineProperty(frames, '_meta', {
    value: meta,
    enumerable: false,
    configurable: true,
    writable: true
  });
  return frames;
}

function parseIemRadarScans(res) {
  const rawScans = Array.isArray(res?.scans) ? res.scans : [];
  return rawScans
    .map((sc) => ({ sc, tsMs: parseUtcTimestampMs(sc?.ts) }))
    .filter((item) => item.tsMs != null)
    .sort((a, b) => a.tsMs - b.tsMs)
    .slice(-10);
}

function buildNoaaConusMosaicUrl(minsAgo = 0, nowMs = Date.now()) {
  const base = 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows'
    + '?service=WMS&request=GetMap&version=1.3.0&layers=conus_bref_qcd'
    + '&styles=&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256'
    + '&bbox={bbox-epsg-3857}';
  const mins = Number(minsAgo) || 0;
  if (mins <= 0) return base;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const flooredMs = Math.floor(safeNow / 60000) * 60000;
  const startIso = new Date(flooredMs - (mins + 2) * 60000).toISOString().slice(0, 17) + '00Z';
  const endIso = new Date(flooredMs - Math.max(0, mins - 1) * 60000).toISOString().slice(0, 17) + '00Z';
  return `${base}&time=${encodeURIComponent(`${startIso}/${endIso}`)}`;
}

function buildNoaaOpenGeoFallbackUrl(rawSite, prod) {
  const lowerSite = String(rawSite || 'KGWX').trim().toLowerCase();
  const baseQuery = 'SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&STYLES=&FORMAT=image%2Fpng&TRANSPARENT=true&SRS=EPSG%3A3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256';
  if (prod === 'N0G') {
    return `https://opengeo.ncep.noaa.gov/geoserver/${lowerSite}/wms?${baseQuery}&LAYERS=${lowerSite}_sr_bvel`;
  }
  if (prod === 'N0C' || prod === 'N0X') {
    return `https://opengeo.ncep.noaa.gov/geoserver/${lowerSite}/wms?${baseQuery}&LAYERS=${lowerSite}_bdhc`;
  }
  if (prod === 'EET') {
    return `https://opengeo.ncep.noaa.gov/geoserver/conus/conus_neet_v18/ows?${baseQuery}&LAYERS=conus_neet_v18`;
  }
  return null;
}

function formatIemRidgeFrames(parsedScans, { rawSite, site3, prod, displayProd, nowMs, timeZone, isFallback = false, fallbackProduct = null }) {
  const frames = parsedScans.map(({ tsMs }, idx) => {
    const d = new Date(tsMs);
    const ridgeTs = formatUtcCompact12(tsMs);
    const isLast = idx === parsedScans.length - 1;
    const ageMs = Math.max(0, nowMs - tsMs);
    const ageMinutes = Number((ageMs / 60000).toFixed(1));
    const isStale = ageMs > STALE_THRESHOLD_MS;
    const timeCentral = formatCentralTime(tsMs, timeZone);
    const suffixTag = isLast ? (isStale ? ' (Stale)' : ' (Latest)') : '';
    return {
      id: `ridge_${site3}_${displayProd}_${ridgeTs}`,
      tileUrl: `${IEM_BASE}/cache/tile.py/1.0.0/ridge::${site3}-${displayProd}-${ridgeTs}/{z}/{x}/{y}.png`,
      timestamp: d,
      timestampMs: tsMs,
      timestampUtc: d.toISOString(),
      timeCentral,
      ageMinutes,
      isStale,
      isFallback,
      fallbackProduct,
      label: `${rawSite} ${displayProd} · ${timeCentral}${suffixTag}`,
      feedLabel: isFallback ? `IEM RIDGE ${rawSite} (${displayProd} Fallback)` : `IEM RIDGE ${rawSite}`
    };
  });

  const latestFrameMs = frames[frames.length - 1].timestampMs;
  const latestAgeMs = Math.max(0, nowMs - latestFrameMs);
  return attachFramesMeta(frames, {
    source: `iem-ridge-${site3}`,
    productCode: prod,
    activeProductCode: displayProd,
    siteId: rawSite,
    fetchedAtMs: nowMs,
    fetchedAtUtc: new Date(nowMs).toISOString(),
    fetchedAtCentral: formatCentralTime(nowMs, timeZone),
    latestFrameMs,
    latestFrameUtc: new Date(latestFrameMs).toISOString(),
    latestFrameCentral: formatCentralTime(latestFrameMs, timeZone),
    ageMs: latestAgeMs,
    ageMinutes: Number((latestAgeMs / 60000).toFixed(1)),
    isStale: latestAgeMs > STALE_THRESHOLD_MS,
    fallback: isFallback,
    fallbackProduct,
    error: isFallback ? `${prod} unavailable on IEM; using ${displayProd}` : null
  });
}

export async function buildRadarFrames(productCode = 'CONUS_MOSAIC', siteId = 'KGWX', options = {}) {
  const prod = productCode || 'CONUS_MOSAIC';
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE;
  const nowMs = parseUtcTimestampMs(options.nowMs) ?? Date.now();
  const now = new Date(nowMs);

  if (prod === 'CONUS_MOSAIC') {
    const offsets = [45, 40, 35, 30, 25, 20, 15, 10, 5, 0];
    const frames = offsets.map((minsAgo) => {
      const tsMs = nowMs - minsAgo * 60000;
      const t = new Date(tsMs);
      const timeCentral = formatCentralTime(tsMs, timeZone);
      return {
        id: `conus_${minsAgo}`,
        tileUrl: buildNoaaConusMosaicUrl(minsAgo, nowMs),
        timestamp: t,
        timestampMs: tsMs,
        timestampUtc: t.toISOString(),
        timeCentral,
        ageMinutes: minsAgo,
        isStale: minsAgo * 60000 > STALE_THRESHOLD_MS,
        isFallback: false,
        label: minsAgo === 0 ? `LIVE (CONUS) · ${timeCentral}` : `-${minsAgo}m · ${timeCentral}`,
        feedLabel: 'NOAA OpenGeo CONUS QC'
      };
    });

    const latestFrameMs = frames[frames.length - 1]?.timestampMs ?? nowMs;
    const ageMs = Math.max(0, nowMs - latestFrameMs);
    return attachFramesMeta(frames, {
      source: 'noaa-opengeo-conus',
      productCode: prod,
      siteId: null,
      fetchedAtMs: nowMs,
      fetchedAtUtc: now.toISOString(),
      fetchedAtCentral: formatCentralTime(nowMs, timeZone),
      latestFrameMs,
      latestFrameUtc: new Date(latestFrameMs).toISOString(),
      latestFrameCentral: formatCentralTime(latestFrameMs, timeZone),
      ageMs,
      ageMinutes: Number((ageMs / 60000).toFixed(1)),
      isStale: ageMs > STALE_THRESHOLD_MS,
      fallback: false,
      error: null
    });
  }

  // Single-site NEXRAD RIDGE via IEM (strip leading K/P/T/R for 3-char IEM radar code)
  const rawSite = String(siteId || 'KGWX').trim().toUpperCase() || 'KGWX';
  const site3 = rawSite.length === 4 ? rawSite.slice(1) : rawSite;
  const startIso = new Date(nowMs - 75 * 60000).toISOString().slice(0, 16) + 'Z';
  const endIso = now.toISOString().slice(0, 16) + 'Z';
  const radarFetchOpts = {
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  };

  let fallbackError = null;
  try {
    const res = await fetchJson(
      `${IEM_BASE}/json/radar.py?operation=list&radar=${encodeURIComponent(site3)}&product=${encodeURIComponent(prod)}&start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`,
      {},
      options.timeoutMs ?? 8000,
      radarFetchOpts
    );
    const parsedScans = parseIemRadarScans(res);
    if (parsedScans.length > 0) {
      return formatIemRidgeFrames(parsedScans, { rawSite, site3, prod, displayProd: prod, nowMs, timeZone });
    }
    fallbackError = 'No valid NEXRAD scans returned';
  } catch (err) {
    fallbackError = err?.message || 'Radar scan list unavailable';
  }

  // When upstream IEM responded cleanly with 0 scans for N0G, try N0S (Storm-Relative Velocity) on IEM first
  if (fallbackError === 'No valid NEXRAD scans returned' && prod === 'N0G') {
    try {
      const nosRes = await fetchJson(
        `${IEM_BASE}/json/radar.py?operation=list&radar=${encodeURIComponent(site3)}&product=N0S&start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`,
        {},
        options.timeoutMs ?? 8000,
        radarFetchOpts
      );
      const nosScans = parseIemRadarScans(nosRes);
      if (nosScans.length > 0) {
        return formatIemRidgeFrames(nosScans, {
          rawSite,
          site3,
          prod,
          displayProd: 'N0S',
          nowMs,
          timeZone,
          isFallback: true,
          fallbackProduct: 'N0S'
        });
      }
    } catch {
      // Fall through to NOAA OpenGeo WMS / static fallback
    }
  }

  const timeCentral = formatCentralTime(nowMs, timeZone);
  const openGeoUrl = (fallbackError === 'No valid NEXRAD scans returned')
    ? buildNoaaOpenGeoFallbackUrl(rawSite, prod)
    : null;
  const fallbackFrames = [
    openGeoUrl
      ? {
          id: `opengeo_${site3}_${prod}_wms`,
          tileUrl: openGeoUrl,
          timestamp: now,
          timestampMs: nowMs,
          timestampUtc: now.toISOString(),
          timeCentral,
          ageMinutes: 0,
          isStale: false,
          isFallback: true,
          label: prod === 'N0X'
            ? `${rawSite} ZDR unavailable · CC Fallback (${timeCentral})`
            : `${rawSite} ${prod} · WMS Fallback (${timeCentral})`,
          feedLabel: 'NOAA OpenGeo WMS (Fallback)'
        }
      : {
          id: `ridge_${site3}_${prod}_0`,
          tileUrl: `${IEM_BASE}/c/tile.py/1.0.0/ridge::${site3}-${prod}-0/{z}/{x}/{y}.png`,
          timestamp: now,
          timestampMs: nowMs,
          timestampUtc: now.toISOString(),
          timeCentral,
          ageMinutes: 0,
          isStale: false,
          isFallback: true,
          label: `${rawSite} ${prod} · Fallback (${timeCentral})`,
          feedLabel: `IEM RIDGE ${rawSite} (Fallback)`
        }
  ];

  return attachFramesMeta(fallbackFrames, {
    source: openGeoUrl ? `noaa-opengeo-${site3}` : `iem-ridge-${site3}`,
    productCode: prod,
    siteId: rawSite,
    fetchedAtMs: nowMs,
    fetchedAtUtc: now.toISOString(),
    fetchedAtCentral: timeCentral,
    latestFrameMs: nowMs,
    latestFrameUtc: now.toISOString(),
    latestFrameCentral: timeCentral,
    ageMs: 0,
    ageMinutes: 0,
    isStale: false,
    fallback: true,
    error: fallbackError
  });
}

export async function searchLocations(query, options = {}) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const url = `${GEOCODE_BASE}?name=${encodeURIComponent(q)}&count=8&language=en&format=json`;
  const data = await fetchJson(url, {}, options.timeoutMs ?? 8000, {
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    retryBaseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS,
    fetchImpl: options.fetchImpl ?? null,
    signal: options.signal ?? null
  });
  const results = Array.isArray(data?.results) ? data.results : [];
  return results
    .filter((r) => r && Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)))
    .filter((r) => r.country_code === 'US' || results.length <= 3)
    .map((r) => ({
      name: r.admin1 ? `${r.name}, ${r.admin1}` : r.name,
      sub: [r.admin2, r.country].filter(Boolean).join(' • '),
      lat: Number(r.latitude),
      lon: Number(r.longitude)
    }));
}
