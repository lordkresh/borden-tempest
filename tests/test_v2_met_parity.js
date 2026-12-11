import {
  assert,
  assertClose,
  assertEqual,
  assertNoNaNDeep,
  describe,
  test,
  withMockFetch
} from './test_framework.js';
import * as weatherApi from '../js/weatherApi.js';
import * as analyzers from '../js/analyzers.js';
import * as geoMath from '../js/geoMath.js';

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function make4ModelHourly(nowMs, hours, overrides = {}) {
  const times = Array.from({ length: hours }, (_, h) => new Date(nowMs + h * 3600000).toISOString());
  const fill = (v) => (typeof v === 'function' ? times.map((_, h) => v(h)) : Array(hours).fill(v));

  const hrrrT = fill(overrides.hrrrTemp ?? 50);
  const nbmT = fill(overrides.nbmTemp ?? 50);
  const ecT = fill(overrides.ecmwfTemp ?? 50);
  const gfsT = fill(overrides.gfsTemp ?? 50);

  const hrrrTd = fill(overrides.hrrrDew ?? 40);
  const nbmTd = fill(overrides.nbmDew ?? 40);
  const ecTd = fill(overrides.ecmwfDew ?? 40);
  const gfsTd = fill(overrides.gfsDew ?? 40);

  const hrrrTw = fill(overrides.hrrrTw ?? 45);
  const nbmTw = fill(overrides.nbmTw ?? 45);
  const ecTw = fill(overrides.ecmwfTw ?? 45);
  const gfsTw = fill(overrides.gfsTw ?? 45);

  const hrrrP = fill(overrides.hrrrQpf ?? 0);
  const nbmP = fill(overrides.nbmQpf ?? 0);
  const ecP = fill(overrides.ecmwfQpf ?? 0);
  const gfsP = fill(overrides.gfsQpf ?? 0);

  const hrrrSn = fill(overrides.hrrrSnow ?? 0);
  const nbmSn = fill(overrides.nbmSnow ?? 0);
  const ecSn = fill(overrides.ecmwfSnow ?? 0);
  const gfsSn = fill(overrides.gfsSnow ?? 0);

  const wmoVal = fill(overrides.wmo ?? 3);
  const windVal = fill(overrides.wind ?? 10);
  const gustVal = fill(overrides.gust ?? 15);
  const t925 = fill(overrides.t925 ?? 35);
  const t850 = fill(overrides.t850 ?? 32);
  const t700 = fill(overrides.t700 ?? 22);
  const t500 = fill(overrides.t500 ?? -5);
  const soil0 = fill(overrides.soil0 ?? 40);
  const soil6 = fill(overrides.soil6 ?? 42);
  const swRad = fill(overrides.swRad ?? 0);

  return {
    latitude: overrides.lat ?? 34.6579,
    longitude: overrides.lon ?? -88.5667,
    elevation: overrides.elevationM ?? 146.0,
    utc_offset_seconds: 0,
    timezone: overrides.timezone ?? 'America/Chicago',
    hourly_units: {
      time: 'iso8601',
      temperature_2m_ncep_hrrr_conus: '°F',
      temperature_2m_ncep_nbm_conus: '°F',
      temperature_2m_ecmwf_ifs025: '°F',
      temperature_2m_gfs_global: '°F',
      snowfall_ncep_hrrr_conus: 'inch',
      snowfall_ncep_nbm_conus: 'inch',
      snowfall_ecmwf_ifs025: 'inch',
      snowfall_gfs_global: 'inch',
      snow_depth_ncep_hrrr_conus: 'ft',
      snow_depth_ecmwf_ifs025: 'ft',
      wind_speed_10m_ncep_hrrr_conus: 'mp/h',
      wind_speed_500hPa_ncep_hrrr_conus: 'mp/h',
      freezing_level_height_ncep_hrrr_conus: 'm',
      visibility_ncep_hrrr_conus: 'm'
    },
    hourly: {
      time: times,
      temperature_2m_ncep_hrrr_conus: hrrrT,
      temperature_2m_ncep_nbm_conus: nbmT,
      temperature_2m_ecmwf_ifs025: ecT,
      temperature_2m_gfs_global: gfsT,
      dew_point_2m_ncep_hrrr_conus: hrrrTd,
      dew_point_2m_ncep_nbm_conus: nbmTd,
      dew_point_2m_ecmwf_ifs025: ecTd,
      dew_point_2m_gfs_global: gfsTd,
      wet_bulb_temperature_2m_ncep_hrrr_conus: hrrrTw,
      wet_bulb_temperature_2m_ncep_nbm_conus: nbmTw,
      wet_bulb_temperature_2m_ecmwf_ifs025: ecTw,
      wet_bulb_temperature_2m_gfs_global: gfsTw,
      relative_humidity_2m_ncep_hrrr_conus: fill(overrides.rh ?? 85),
      relative_humidity_2m_ecmwf_ifs025: fill(overrides.rh ?? 85),
      apparent_temperature_ncep_hrrr_conus: hrrrT,
      precipitation_ncep_hrrr_conus: hrrrP,
      precipitation_ncep_nbm_conus: nbmP,
      precipitation_ecmwf_ifs025: ecP,
      precipitation_gfs_global: gfsP,
      rain_ncep_hrrr_conus: fill(overrides.rain ?? 0),
      rain_ecmwf_ifs025: fill(overrides.rain ?? 0),
      snowfall_ncep_hrrr_conus: hrrrSn,
      snowfall_ncep_nbm_conus: nbmSn,
      snowfall_ecmwf_ifs025: ecSn,
      snowfall_gfs_global: gfsSn,
      snow_depth_ncep_hrrr_conus: fill(overrides.snowDepthFt ?? 0),
      snow_depth_ecmwf_ifs025: fill(overrides.snowDepthFt ?? 0),
      precipitation_probability_ncep_hrrr_conus: fill(overrides.pop ?? 80),
      precipitation_probability_ncep_nbm_conus: fill(overrides.pop ?? 80),
      precipitation_probability_ecmwf_ifs025: fill(overrides.pop ?? 80),
      precipitation_probability_gfs_global: fill(overrides.pop ?? 80),
      weather_code_ncep_hrrr_conus: wmoVal,
      weather_code_ncep_nbm_conus: wmoVal,
      weather_code_ecmwf_ifs025: wmoVal,
      weather_code_gfs_global: wmoVal,
      wind_speed_10m_ncep_hrrr_conus: windVal,
      wind_speed_10m_ncep_nbm_conus: windVal,
      wind_speed_10m_ecmwf_ifs025: windVal,
      wind_speed_10m_gfs_global: windVal,
      wind_direction_10m_ncep_hrrr_conus: fill(overrides.wdir10 ?? 330),
      wind_gusts_10m_ncep_hrrr_conus: gustVal,
      wind_gusts_10m_ncep_nbm_conus: gustVal,
      wind_gusts_10m_ecmwf_ifs025: gustVal,
      wind_gusts_10m_gfs_global: gustVal,
      cloud_cover_ncep_hrrr_conus: fill(90),
      visibility_ncep_hrrr_conus: fill(overrides.visM ?? 16093),
      pressure_msl_ncep_hrrr_conus: fill(1015),
      surface_pressure_ncep_hrrr_conus: fill(998),
      shortwave_radiation_ncep_hrrr_conus: swRad,
      shortwave_radiation_ecmwf_ifs025: swRad,
      freezing_level_height_ncep_hrrr_conus: fill(overrides.frzM ?? 500),
      // Strictly mirror real Open-Meteo availability: soil ONLY non-null in ecmwf_ifs025!
      soil_temperature_0cm_ncep_hrrr_conus: Array(hours).fill(null),
      soil_temperature_6cm_ncep_hrrr_conus: Array(hours).fill(null),
      soil_temperature_0cm_ncep_nbm_conus: Array(hours).fill(null),
      soil_temperature_6cm_ncep_nbm_conus: Array(hours).fill(null),
      soil_temperature_0cm_ecmwf_ifs025: soil0,
      soil_temperature_6cm_ecmwf_ifs025: soil6,
      soil_temperature_0cm_gfs_global: Array(hours).fill(null),
      soil_temperature_6cm_gfs_global: Array(hours).fill(null),
      temperature_925hPa_ncep_hrrr_conus: t925,
      temperature_850hPa_ncep_hrrr_conus: t850,
      temperature_700hPa_ncep_hrrr_conus: t700,
      temperature_500hPa_ncep_hrrr_conus: t500,
      temperature_925hPa_ecmwf_ifs025: t925,
      temperature_850hPa_ecmwf_ifs025: t850,
      temperature_700hPa_ecmwf_ifs025: t700,
      temperature_500hPa_ecmwf_ifs025: t500,
      cape_ncep_hrrr_conus: fill(overrides.cape ?? 0),
      convective_inhibition_ncep_hrrr_conus: fill(overrides.cin ?? -10),
      lifted_index_ncep_hrrr_conus: fill(overrides.li ?? 2.0),
      wind_speed_925hPa_ncep_hrrr_conus: fill(overrides.w925 ?? 15),
      wind_direction_925hPa_ncep_hrrr_conus: fill(overrides.wdir925 ?? 210),
      wind_speed_850hPa_ncep_hrrr_conus: fill(overrides.w850 ?? 20),
      wind_direction_850hPa_ncep_hrrr_conus: fill(overrides.wdir850 ?? 230),
      wind_speed_700hPa_ncep_hrrr_conus: fill(overrides.w700 ?? 25),
      wind_direction_700hPa_ncep_hrrr_conus: fill(overrides.wdir700 ?? 250),
      wind_speed_500hPa_ncep_hrrr_conus: fill(overrides.w500 ?? 35),
      wind_direction_500hPa_ncep_hrrr_conus: fill(overrides.wdir500 ?? 265),
      geopotential_height_700hPa_ncep_hrrr_conus: fill(3000),
      geopotential_height_500hPa_ncep_hrrr_conus: fill(5500)
    }
  };
}

describe('Borden Tempest v2.0 Spec §9.3 Parity & WoFS Compliance Suite (@ios-engineer)', () => {
  test('Fixture 2 (Warm-Ground Wet Snow Booneville): WET_SNOW_MELTING, roadSnow=0.0", grassSnow<=0.1", WARM_GROUND_MELTS, phaseDisagreement=true, confidence<75%', () => {
    const nowMs = Date.UTC(2026, 10, 26, 12, 0, 0);
    const iso0 = new Date(nowMs).toISOString();
    const om = make4ModelHourly(nowMs, 72, {
      hrrrTemp: (h) => (h < 8 ? 35.0 : 38.0),
      nbmTemp: (h) => (h < 8 ? 37.5 : 40.0),
      ecmwfTemp: (h) => (h < 8 ? 35.0 : 38.0),
      gfsTemp: (h) => (h < 8 ? 36.5 : 39.0),
      hrrrDew: 33.0, nbmDew: 34.5, ecmwfDew: 33.0, gfsDew: 34.0,
      hrrrTw: 34.0, nbmTw: 36.0, ecmwfTw: 34.0, gfsTw: 35.0,
      t925: (h) => (h < 8 ? 29.0 : 34.0),
      t850: (h) => (h < 8 ? 28.0 : 33.0),
      t700: 21.0,
      soil0: 36.0,
      soil6: 40.0,
      swRad: (h) => (h >= 2 && h < 8 ? 140 : 0),
      hrrrQpf: (h) => (h < 8 ? 0.14 : 0),
      nbmQpf: (h) => (h < 8 ? 0.11 : 0),
      ecmwfQpf: (h) => (h < 8 ? 0.14 : 0),
      gfsQpf: (h) => (h < 8 ? 0.05 : 0),
      hrrrSnow: (h) => (h < 8 ? 0.83 / 8 : 0),
      ecmwfSnow: (h) => (h < 8 ? 0.91 / 8 : 0),
      nbmSnow: (h) => (h < 8 ? 0.08 / 8 : 0),
      gfsSnow: (h) => (h < 8 ? 0.08 / 8 : 0),
      wmo: (h) => (h < 8 ? 73 : 3)
    });
    const nwsBundle = {
      cityLabel: 'Booneville, MS',
      stateCode: 'MS',
      countyName: 'Prentiss County',
      wfoId: 'MEG',
      gridX: 97,
      gridY: 47,
      forecastZone: 'MSZ009',
      radarStation: 'KGWX',
      timeZone: 'America/Chicago',
      elevationM: 146.0,
      elevationFt: 479,
      gridData: {
        temperature: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso0}/PT48H`, value: 3.5 }] },
        dewpoint: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso0}/PT48H`, value: 2.0 }] },
        probabilityOfPrecipitation: { uom: 'wmoUnit:percent', values: [{ validTime: `${iso0}/PT12H`, value: 70 }] },
        quantitativePrecipitation: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT12H`, value: 17.5 }] },
        snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT48H`, value: 0.0 }] },
        iceAccumulation: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT48H`, value: 0.0 }] },
        weather: { values: [{ validTime: `${iso0}/PT12H`, value: [{ weather: 'rain' }] }] }
      },
      observations: []
    };

    const consensus = analyzers.buildMultiModelConsensus({
      nwsBundle, openMeteo: om, userLat: 34.6579, userLon: -88.5667, nowMs, timeZone: 'America/Chicago'
    });
    assertEqual(consensus.phaseDisagreement, true, 'HRRR/ECMWF aloft snow vs NWS 0.0" MUST flag phaseDisagreement=true');
    assert(consensus.confidencePct < 75, `Phase disagreement must reduce confidence < 75%, got ${consensus.confidencePct}%`);
    assertEqual(consensus.activeModels.length, 5, 'All 5 independent models (NWS, HRRR, NBM, ECMWF, GFS) active');

    const pTypeDirect = analyzers.classifyHourlyPType({
      airTempF: 35.0, wetBulbF: 34.0, temp925F: 29.0, temp850F: 28.0, temp700F: 21.0,
      soil0cmF: 36.0, precipIn: 0.12, snowIn: 0.11, wmoCode: 73, priorLiquid8hIn: 0.2
    });
    assertEqual(pTypeDirect, 'WET_SNOW_MELTING', 'Warm surface 35F/Tw 34F with sub-freezing aloft snow -> WET_SNOW_MELTING');

    const win = analyzers.analyzeWinterSuite(om, { tempF: 36, visibilityMi: 5 }, 32, nowMs, {
      gridData: nwsBundle.gridData,
      winterModels: om,
      consensus,
      lat: 34.6579,
      lon: -88.5667,
      timeZone: 'America/Chicago'
    });
    assertNoNaNDeep(win, 'Fixture 2 warm-ground wet snow');
    assertEqual(win.proWinter.roadSnow72hIn, 0.0, 'Fixture 2 roadSnow72hIn === 0.0');
    assert(win.proWinter.grassSnow72hIn <= 0.1, `Fixture 2 grassSnow72hIn <= 0.1, got ${win.proWinter.grassSnow72hIn}`);
    assertEqual(win.proWinter.groundAccumStatus, 'WARM_GROUND_MELTS', 'Fixture 2 groundAccumStatus === WARM_GROUND_MELTS');
    assertEqual(win.winterAlerts.length, 0, 'Fixture 2 must emit 0 false accumulating-snow alarms');
    assertEqual(win.proWinter.hourlySlots[0].pType, 'WET_SNOW_MELTING', 'Fixture 2 hourly slot resolves WET_SNOW_MELTING');
    assertEqual(win.proWinter.modelSpread.estimates.length, 5, '5-model winter spread (NWS, HRRR, NBM, ECMWF, GFS)');
  });

  test('Fixture 3 (Heavy Cold-Ground Accumulating Snow): ACCUMULATING_SNOW, COLD_GROUND_STICKS, roadSnow>=5.5", confidenceTier=HIGH', () => {
    const nowMs = Date.UTC(2026, 0, 15, 6, 0, 0);
    const iso0 = new Date(nowMs).toISOString();
    const om = make4ModelHourly(nowMs, 72, {
      hrrrTemp: 25.0, nbmTemp: 25.2, ecmwfTemp: 24.8, gfsTemp: 25.1,
      hrrrDew: 23.0, nbmDew: 23.0, ecmwfDew: 23.0, gfsDew: 23.0,
      hrrrTw: 24.0, nbmTw: 24.0, ecmwfTw: 24.0, gfsTw: 24.0,
      t925: 22.0, t850: 20.0, t700: 12.0,
      soil0: 28.0, soil6: 30.0,
      hrrrQpf: (h) => (h < 10 ? 0.06 : 0),
      nbmQpf: (h) => (h < 10 ? 0.06 : 0),
      ecmwfQpf: (h) => (h < 10 ? 0.062 : 0),
      gfsQpf: (h) => (h < 10 ? 0.058 : 0),
      hrrrSnow: (h) => (h < 10 ? 0.65 : 0),
      nbmSnow: (h) => (h < 10 ? 0.62 : 0),
      ecmwfSnow: (h) => (h < 10 ? 0.68 : 0),
      gfsSnow: (h) => (h < 10 ? 0.60 : 0),
      snowDepthFt: (h) => Math.min(0.6, h * 0.05),
      wmo: (h) => (h < 10 ? 75 : 3)
    });
    const nwsBundle = {
      timeZone: 'America/Chicago',
      gridData: {
        temperature: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso0}/PT48H`, value: -3.9 }] },
        dewpoint: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso0}/PT48H`, value: -5.0 }] },
        quantitativePrecipitation: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT10H`, value: 15.2 }] },
        snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT10H`, value: 165.1 }] }, // 6.5"
        iceAccumulation: { uom: 'wmoUnit:mm', values: [{ validTime: `${iso0}/PT48H`, value: 0.0 }] },
        weather: { values: [{ validTime: `${iso0}/PT10H`, value: [{ weather: 'snow' }] }] }
      },
      observations: []
    };

    const consensus = analyzers.buildMultiModelConsensus({ nwsBundle, openMeteo: om, nowMs, timeZone: 'America/Chicago' });
    assertEqual(consensus.confidenceTier, 'HIGH', `Tight 5-model snow agreement must yield HIGH confidence, got ${consensus.confidencePct}% (${consensus.confidenceTier})`);
    assertEqual(consensus.phaseDisagreement, false, 'All 5 models agree on snow -> phaseDisagreement=false');

    const win = analyzers.analyzeWinterSuite(om, { tempF: 25, visibilityMi: 1 }, 32, nowMs, {
      gridData: nwsBundle.gridData, winterModels: om, consensus, nowMs, timeZone: 'America/Chicago'
    });
    assertEqual(win.proWinter.hourlySlots[0].pType, 'ACCUMULATING_SNOW', 'Fixture 3 hourly pType === ACCUMULATING_SNOW');
    assertEqual(win.proWinter.groundAccumStatus, 'COLD_GROUND_STICKS', 'Fixture 3 groundAccumStatus === COLD_GROUND_STICKS');
    assert(win.proWinter.roadSnow72hIn >= 5.5, `Fixture 3 roadSnow72hIn >= 5.5", got ${win.proWinter.roadSnow72hIn}`);
  });

  test('Fixtures 4 & 5 (Bourgouin Freezing Rain vs Sleet): exact PA/NA energy-area discrimination', () => {
    // Fixture 4: Freezing Rain Ice Storm (T850=38F, T925=36F, T2m=28F, Tw=27.5F, QPF=0.45")
    const bFz = analyzers.computeBourgouinAreas(28.0, 27.5, 36.0, 38.0, 24.0);
    assert(bFz.paJkg > 2.0, `Freezing rain warm nose PA > 2 J/kg, got ${bFz.paJkg}`);
    assert(bFz.naJkg < 46.0 + 0.66 * bFz.paJkg, `Freezing rain shallow cold pool NA (${bFz.naJkg}) < 46 + 0.66*PA (${46 + 0.66 * bFz.paJkg})`);

    const pTypeFz = analyzers.classifyHourlyPType({
      airTempF: 28.0, wetBulbF: 27.5, temp925F: 36.0, temp850F: 38.0, temp700F: 24.0,
      soil0cmF: 29.5, precipIn: 0.15, snowIn: 0, wmoCode: 61, priorLiquid8hIn: 0
    });
    assertEqual(pTypeFz, 'FREEZING_RAIN', 'Fixture 4 Bourgouin warm nose -> FREEZING_RAIN even without WMO 66');

    const nowMs = Date.UTC(2026, 0, 20, 6, 0, 0);
    const omFz = make4ModelHourly(nowMs, 72, {
      hrrrTemp: 28.0, nbmTemp: 28.0, ecmwfTemp: 28.0, gfsTemp: 28.0,
      hrrrTw: 27.5, nbmTw: 27.5, ecmwfTw: 27.5, gfsTw: 27.5,
      t925: 36.0, t850: 38.0, t700: 24.0, soil0: 29.5, soil6: 31.0,
      hrrrQpf: (h) => (h < 3 ? 0.15 : 0), nbmQpf: (h) => (h < 3 ? 0.15 : 0),
      ecmwfQpf: (h) => (h < 3 ? 0.15 : 0), gfsQpf: (h) => (h < 3 ? 0.15 : 0),
      wmo: (h) => (h < 3 ? 66 : 3)
    });
    const winFz = analyzers.analyzeWinterSuite(omFz, { tempF: 28, visibilityMi: 2 }, 32, nowMs, { winterModels: omFz });
    assert(winFz.proWinter.ice72hIn >= 0.35, `Fixture 4 glaze ice >= 0.35", got ${winFz.proWinter.ice72hIn}`);
    assertEqual(winFz.proWinter.iceRiskTier, 'HIGH', 'Fixture 4 iceRiskTier === HIGH');

    // Fixture 5: Sleet / Ice Pellets (T850=38F, T925=26F, T2m=25F, Tw=24.5F, QPF=0.30")
    const bSl = analyzers.computeBourgouinAreas(25.0, 24.5, 26.0, 38.0, 24.0);
    assert(bSl.naJkg >= 46.0 + 0.66 * bSl.paJkg, `Fixture 5 deep cold pool NA (${bSl.naJkg}) >= 46 + 0.66*PA (${46 + 0.66 * bSl.paJkg})`);
    const pTypeSl = analyzers.classifyHourlyPType({
      airTempF: 25.0, wetBulbF: 24.5, temp925F: 26.0, temp850F: 38.0, temp700F: 24.0,
      soil0cmF: 27.0, precipIn: 0.15, snowIn: 0, wmoCode: 61, priorLiquid8hIn: 0
    });
    assertEqual(pTypeSl, 'SLEET', 'Fixture 5 deep sub-freezing cold pool under 38F warm nose -> SLEET');

    // Full analyzeWinterSuite Fixture 5 regression (BUG-I2): SLEET on 27F frozen ground MUST classify COLD_GROUND_STICKS
    const omSl = make4ModelHourly(nowMs, 72, {
      hrrrTemp: 25.0, nbmTemp: 25.0, ecmwfTemp: 25.0, gfsTemp: 25.0,
      hrrrTw: 24.5, nbmTw: 24.5, ecmwfTw: 24.5, gfsTw: 24.5,
      t925: 26.0, t850: 38.0, t700: 24.0, soil0: 27.0, soil6: 29.0,
      hrrrQpf: (h) => (h < 2 ? 0.15 : 0), nbmQpf: (h) => (h < 2 ? 0.15 : 0),
      ecmwfQpf: (h) => (h < 2 ? 0.15 : 0), gfsQpf: (h) => (h < 2 ? 0.15 : 0),
      wmo: (h) => (h < 2 ? 79 : 3)
    });
    const winSl = analyzers.analyzeWinterSuite(omSl, { tempF: 25, visibilityMi: 2 }, 32, nowMs, { winterModels: omSl });
    assertEqual(winSl.proWinter.hourlySlots[0].pType, 'SLEET', 'Fixture 5 suite hourly slot === SLEET');
    assertEqual(winSl.proWinter.groundAccumStatus, 'COLD_GROUND_STICKS', 'Fixture 5 sleet on 27F frozen soil MUST be COLD_GROUND_STICKS (not WARM_GROUND_MELTS)');
  });

  test('Fixture 6 (Severe Tornado Outbreak + CIG2 + Local MD Exclusion + WoFS Active & Standby Compliance)', () => {
    const activeUtcMs = Date.UTC(2026, 3, 18, 21, 0, 0); // 21:00 UTC -> inside 17:00–03:00 UTC window!
    const standbyUtcMs = Date.UTC(2026, 3, 18, 10, 0, 0); // 10:00 UTC -> outside 17:00–03:00 UTC window!
    const MPH_PER_KT = 1 / 0.868976;

    const localBox = { type: 'Polygon', coordinates: [[[-89.2, 34.2], [-88.0, 34.2], [-88.0, 35.1], [-89.2, 35.1], [-89.2, 34.2]]] };
    const farBox1 = { type: 'Polygon', coordinates: [[[-100.0, 40.0], [-98.0, 40.0], [-98.0, 42.0], [-100.0, 42.0], [-100.0, 40.0]]] };
    const farBox2 = { type: 'Polygon', coordinates: [[[-76.0, 39.0], [-74.0, 39.0], [-74.0, 41.0], [-76.0, 41.0], [-76.0, 39.0]]] };

    const intel = {
      mcdGeoJson: {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: localBox, properties: { num: 501, concerning: 'Tornado Watch likely — intense supercells', expire: new Date(activeUtcMs + 7200000).toISOString() } },
          { type: 'Feature', geometry: localBox, properties: { num: 502, concerning: 'HEAVY SNOW band across region', expire: new Date(activeUtcMs + 7200000).toISOString() } },
          { type: 'Feature', geometry: farBox1, properties: { num: 503, concerning: 'Severe potential in Nebraska', expire: new Date(activeUtcMs + 7200000).toISOString() } },
          { type: 'Feature', geometry: farBox2, properties: { num: 504, concerning: 'Tornado potential in PA', expire: new Date(activeUtcMs + 7200000).toISOString() } }
        ]
      },
      spcWatchesGeoJson: { type: 'FeatureCollection', features: [] },
      wpcMpdGeoJson: { type: 'FeatureCollection', features: [] },
      wpcFloodGeoJson: { type: 'FeatureCollection', features: [] }
    };
    const spcPointOutlooks = {
      day1Category: 'MDT',
      day1TornadoProb: '15% CIG2',
      day1TornadoCig: 'CIG2',
      day1HailProb: '30% CIG1',
      day1HailCig: 'CIG1',
      day1WindProb: '30%',
      day1WindCig: 'NONE',
      day2Category: 'SLGT',
      day3Category: 'NONE'
    };

    const md = analyzers.evaluateMultiDayOutlooks(34.6579, -88.5667, intel, spcPointOutlooks, activeUtcMs);
    assertEqual(md.localConvectiveMcdCount, 1, 'Strictly 1 local convective MD (excludes 2 out-of-state MDs AND 1 winter-only snow MD!)');
    assertEqual(md.day1Category, 'MDT', 'Day 1 category MDT');
    assertEqual(md.day1TornadoCig, 'CIG2', 'Day 1 Tornado CIG2 preserved');

    const omOutbreak = make4ModelHourly(activeUtcMs, 24, {
      hrrrTemp: 80.0, hrrrDew: 69.2, // dewDep ~6C -> LCL ~750m
      cape: 2600, cin: -15, li: -7.5,
      wind: 14 * MPH_PER_KT, wdir10: 150,
      w925: 38 * MPH_PER_KT, wdir925: 190,
      w850: 54 * MPH_PER_KT, wdir850: 225,
      w700: 62 * MPH_PER_KT, wdir700: 245,
      w500: 68 * MPH_PER_KT, wdir500: 260,
      t700: 41.0, t500: 5.0
    });
    const modelMeta = { model: 'HRRR 3km', initTimeMs: activeUtcMs - 3600000 };

    const envActive = analyzers.analyzeEnvironment(omOutbreak, { tempF: 80, dewpointF: 69, pressureTrend3h: -3.5 }, md.localConvectiveMcdCount, {
      multiDaySpc: md, modelMeta, timeZone: 'America/Chicago', nowMs: activeUtcMs
    });
    assertNoNaNDeep(envActive, 'Fixture 6 outbreak');
    assertEqual(envActive.localConvectiveMcdCount, 1, 'localConvectiveMcdCount === 1');
    assert(envActive.peakStp12h >= 4.0, `Outbreak STP >= 4.0, got ${envActive.peakStp12h}`);
    assert(envActive.peakEhi0to1_12h >= 5.0, `Outbreak EHI01 >= 5.0, got ${envActive.peakEhi0to1_12h}`);
    assertEqual(envActive.convectiveMode, 'DISCRETE_SUPERCELL', 'Convective mode === DISCRETE_SUPERCELL');
    assertEqual(envActive.hazards.tornado.tier, 'EXTREME', 'Tornado tier === EXTREME');
    assertEqual(envActive.wofsGuidanceMode, 'ACTIVE_WINDOW', 'Severe day at 21:00 UTC -> ACTIVE_WINDOW');
    assertEqual(envActive.wofsViewerUrl, 'https://cbwofs.nssl.noaa.gov/forecast', 'Exact lowercase NSSL Cb-WoFS viewer URL');
    assertEqual(envActive.wofsAttribution, 'WoFS data courtesy of the National Severe Storms Laboratory using federal funding.', 'Exact verbatim NSSL federal funding attribution');
    assert(envActive.modelTimingBanner.includes('UTC') && envActive.modelTimingBanner.includes('Valid:') && envActive.modelTimingBanner.includes('[F'), `modelTimingBanner must include UTC init, local init & valid hour: ${envActive.modelTimingBanner}`);

    // WoFS Standby checks: (A) outside 17-03 UTC window (10:00Z) even on severe day; (B) quiet day inside 21:00Z window
    const envStandbyClock = analyzers.analyzeEnvironment(omOutbreak, { tempF: 80, dewpointF: 69 }, md.localConvectiveMcdCount, {
      multiDaySpc: md, modelMeta: { initTimeMs: standbyUtcMs - 3600000 }, timeZone: 'America/Chicago', nowMs: standbyUtcMs
    });
    assertEqual(envStandbyClock.wofsGuidanceMode, 'STANDBY', '10:00 UTC outside 17–03Z must be STANDBY');
    assertEqual(envStandbyClock.wofsAttribution, 'WoFS data courtesy of the National Severe Storms Laboratory using federal funding.', 'Standby preserves verbatim attribution');

    const omQuiet = make4ModelHourly(activeUtcMs, 12, { cape: 0, wind: 8, w850: 15, w500: 25 });
    const envStandbyQuiet = analyzers.analyzeEnvironment(omQuiet, { tempF: 43, dewpointF: 42 }, 0, {
      multiDaySpc: { day1Category: 'NONE', localWatches: [], localConvectiveMcdCount: 0 },
      modelMeta, timeZone: 'America/Chicago', nowMs: activeUtcMs
    });
    assertEqual(envStandbyQuiet.wofsGuidanceMode, 'STANDBY', 'Non-severe day inside 21:00Z must be STANDBY');
    assertEqual(envStandbyQuiet.convectiveMode, 'NONE', 'Quiet day convectiveMode === NONE');
  });

  test('Fixture 7 (ASOS MOS Decay, Outlier Rejection, Wind-Drying Refreeze, Haversine >1km & America/Denver TZ)', () => {
    const nowMs = Date.UTC(2026, 0, 15, 20, 0, 0); // 1:00 PM MST / 2:00 PM CST
    // Station 8 mi away (-4.0F cooler than Hour-0 raw model = 50F, plus +12F single-station glitch outlier)
    const obsCool = {
      stationId: 'KGOOD',
      stationName: 'Good Station',
      lat: 34.76,
      lon: -88.5667, // ~7.1 mi N (< 10 mi -> s_dist === 1.0)
      elevationFt: 479,
      props: {
        timestamp: new Date(nowMs - 10 * 60000).toISOString(),
        textDescription: 'Light Rain',
        temperature: { value: (46.0 - 32) * 5 / 9, unitCode: 'wmoUnit:degC' }, // 46.0F (-4.0F vs 50F)
        dewpoint: { value: (42.0 - 32) * 5 / 9, unitCode: 'wmoUnit:degC' },
        relativeHumidity: { value: 86 },
        windSpeed: { value: 16.09344, unitCode: 'wmoUnit:km_h-1' }, // 10 mph
        visibility: { value: 8046.72, unitCode: 'wmoUnit:m' }
      }
    };
    const obsGlitch = {
      stationId: 'KGLITCH',
      stationName: 'Broken Sensor',
      lat: 34.68,
      lon: -88.5667, // closer, but +12F outlier!
      elevationFt: 479,
      props: {
        timestamp: new Date(nowMs - 5 * 60000).toISOString(),
        textDescription: 'Clear',
        temperature: { value: (62.0 - 32) * 5 / 9, unitCode: 'wmoUnit:degC' }, // +12F glitch
        dewpoint: { value: (62.0 - 32) * 5 / 9, unitCode: 'wmoUnit:degC' },
        relativeHumidity: { value: 100 }, // Clear + 100% RH glitch
        windSpeed: { value: 16.09344, unitCode: 'wmoUnit:km_h-1' }
      }
    };

    const mos = analyzers.computeAsosMosCalibration({
      observations: [obsGlitch, obsCool],
      userLat: 34.6579,
      userLon: -88.5667,
      userElevationFt: 479,
      rawHour0: { tempF: 50.0, dewpointF: 44.0, windMph: 10.0 },
      nowMs
    });
    assertEqual(mos.mosApplied, true, 'Valid ASOS station enables MOS');
    assertEqual(mos.primaryStationId, 'KGOOD', 'Extreme +12F single-station outlier rejected cleanly');
    assertClose(mos.distanceScale, 1.0, 0.01, 'Distance < 10 mi gives s_dist = 1.0');
    assertClose(mos.tempBiasDeltaF, -4.0, 0.1, 'Hour-0 MOS bias delta = -4.0F');

    const h0 = analyzers.applyAsosMosDecayAtHour(mos, 0);
    const h4 = analyzers.applyAsosMosDecayAtHour(mos, 4);
    const h9 = analyzers.applyAsosMosDecayAtHour(mos, 9);
    const h13 = analyzers.applyAsosMosDecayAtHour(mos, 13);
    assertClose(h0.dTempF, -4.0, 0.1, 'h=0 bias = -4.0F');
    assertClose(h4.dTempF, -4.0 * Math.exp(-4 / 4.5), 0.15, 'h=4 bias ~ -1.6F');
    assertClose(h9.dTempF, -4.0 * Math.exp(-9 / 4.5), 0.15, 'h=9 bias ~ -0.5F');
    assertEqual(h13.dTempF, 0, 'h=13 bias strictly 0.0F');

    // Distance gate > 1.0 km (Booneville -> Denver) and America/Denver timezone formatting
    const moveKm = geoMath.haversineKm(34.6579, -88.5667, 39.7392, -104.9903);
    assert(moveKm > 1500, `Booneville->Denver distance > 1500 km, got ${moveKm}`);
    const denverClock = weatherApi.formatLocalTime(nowMs, 'America/Denver');
    assert(denverClock.includes('1:00') && denverClock.includes('MST') && !denverClock.includes('CST'), `Expected 1:00 PM MST for America/Denver, got "${denverClock}"`);
  });

  test('v2.0 Network Fetchers: fetchOpenMeteoModelMeta (5s non-blocking) & fetchSpcPointOutlooks (17 layers + CIG)', async () => {
    weatherApi.clearWeatherApiCache();
    const initSec = Math.floor(Date.UTC(2026, 10, 25, 22, 0, 0) / 1000);
    await withMockFetch(async (url) => {
      const u = String(url);
      if (u.includes('ncep_hrrr_conus/static/meta.json')) {
        return jsonResponse({ last_run_initialisation_time: initSec, update_interval_seconds: 3600 });
      }
      if (u.includes('SPC_wx_outlks/MapServer/1/query')) return jsonResponse({ features: [{ attributes: { label: 'MDT' } }] });
      if (u.includes('SPC_wx_outlks/MapServer/2/query')) return jsonResponse({ features: [{ attributes: { label: 'CIG2' } }] });
      if (u.includes('SPC_wx_outlks/MapServer/3/query')) return jsonResponse({ features: [{ attributes: { label: '0.15' } }] });
      if (u.includes('SPC_wx_outlks/MapServer/')) return jsonResponse({ features: [] });
      throw new Error(`Unexpected URL: ${u}`);
    }, async () => {
      const meta = await weatherApi.fetchOpenMeteoModelMeta(true, { timeZone: 'America/Chicago' });
      assertEqual(meta.model, 'HRRR 3km', 'HRRR model meta parsed');
      assertEqual(meta.initTimeUtcLabel, '22:00 UTC', 'Exact UTC init label');
      assert(meta.initTimeLocalLabel.includes('4:00') && meta.initTimeLocalLabel.includes('PM'), `Local CST init label: ${meta.initTimeLocalLabel}`);

      const pip = await weatherApi.fetchSpcPointOutlooks(34.6579, -88.5667, true);
      assertEqual(pip.day1Category, 'MDT', 'Server-side PIP Day 1 Cat MDT');
      assertEqual(pip.day1TornadoProb, '15% CIG2', 'Server-side PIP Day 1 Tor 15% CIG2');
      assertEqual(pip.day1TornadoCig, 'CIG2', 'Server-side PIP Day 1 Tor CIG2');
    });

    // Non-blocking graceful fallback on failure
    weatherApi.clearWeatherApiCache();
    await withMockFetch(async () => { throw new TypeError('Offline'); }, async () => {
      const nullMeta = await weatherApi.fetchOpenMeteoModelMeta(true, { maxRetries: 0 });
      assertEqual(nullMeta, null, 'fetchOpenMeteoModelMeta returns null cleanly when offline');
    });
  });

  test('BUG-I1 Regression (Visibility Fog Gating): ignores coarse GFS 0.02 mi spike when HRRR/NBM present, falls back to GFS only when both null', () => {
    const nowMs = Date.UTC(2026, 10, 26, 2, 0, 0);
    const iso0 = new Date(nowMs).toISOString();
    const omSpike = make4ModelHourly(nowMs, 24, {
      hrrrTemp: 44, nbmTemp: 44, ecmwfTemp: 44, gfsTemp: 44,
      visM: 2575 // HRRR = 1.6 mi
    });
    omSpike.hourly_units.visibility_ncep_nbm_conus = 'm';
    omSpike.hourly_units.visibility_gfs_global = 'm';
    omSpike.hourly.visibility_ncep_nbm_conus = Array(24).fill(3219); // NBM = 2.0 mi
    omSpike.hourly.visibility_gfs_global = Array(24).fill(32);      // GFS coarse spike = 0.02 mi (131 ft)

    const nwsBundle = {
      timeZone: 'America/Chicago',
      gridData: {
        temperature: { uom: 'wmoUnit:degC', values: [{ validTime: `${iso0}/PT24H`, value: 6.7 }] },
        visibility: { uom: 'wmoUnit:m', values: [{ validTime: `${iso0}/PT24H`, value: 3219 }] } // NWS = 2.0 mi
      },
      observations: [
        {
          stationId: 'KCRX',
          lat: 34.915, lon: -88.603, elevationFt: 425,
          props: {
            timestamp: new Date(nowMs - 10 * 60000).toISOString(),
            textDescription: 'Light Rain and Mist',
            temperature: { value: 6.7, unitCode: 'wmoUnit:degC' },
            dewpoint: { value: 6.1, unitCode: 'wmoUnit:degC' },
            visibility: { value: 6437, unitCode: 'wmoUnit:m' } // KCRX = 4.0 mi
          }
        }
      ]
    };

    const consWithHrrr = analyzers.buildMultiModelConsensus({ nwsBundle, openMeteo: omSpike, userLat: 34.6579, userLon: -88.5667, nowMs, timeZone: 'America/Chicago' });
    assertEqual(consWithHrrr.allWeatherHazards.fogRisk, 'FOG_MIST', `Must classify FOG_MIST (1.6 mi), not DENSE_FOG from coarse GFS spike; got ${consWithHrrr.allWeatherHazards.fogRisk} (${consWithHrrr.allWeatherHazards.minVisibilityMi} mi)`);
    assert(consWithHrrr.allWeatherHazards.minVisibilityMi >= 1.5, `minVisibilityMi must be >= 1.5 mi (HRRR 1.6), got ${consWithHrrr.allWeatherHazards.minVisibilityMi}`);

    // Fallback check: when BOTH HRRR and NBM visibility are null, GFS visibility IS used cleanly
    const omFallback = make4ModelHourly(nowMs, 24, { hrrrTemp: 44, nbmTemp: 44, ecmwfTemp: 44, gfsTemp: 44 });
    omFallback.hourly_units.visibility_gfs_global = 'm';
    omFallback.hourly.visibility_ncep_hrrr_conus = Array(24).fill(null);
    omFallback.hourly.visibility_ncep_nbm_conus = Array(24).fill(null);
    omFallback.hourly.visibility_gfs_global = Array(24).fill(320); // 0.2 mi
    const consFallback = analyzers.buildMultiModelConsensus({
      nwsBundle: { timeZone: 'America/Chicago', gridData: {}, observations: [] },
      openMeteo: omFallback,
      userLat: 34.6579, userLon: -88.5667, nowMs, timeZone: 'America/Chicago'
    });
    assertEqual(consFallback.allWeatherHazards.fogRisk, 'DENSE_FOG', 'When HRRR & NBM visibility are both null, GFS fallback resolves DENSE_FOG');
  });

  test('v1.8.3 Storm/CAPE Parity: geopotential height ft-to-m (ft + >8500 guard), SCP CIN gate, zero cross-hour stitching, & un-sheared tropical pulse gate', () => {
    const nowMs = Date.UTC(2026, 6, 15, 18, 0, 0);
    const MPH_PER_KT = 1 / 0.868976;
    const M_TO_FT = 1 / 0.3048;

    // 1. Geopotential height in feet (precipitation_unit=inch API response) -> must convert ft -> m for true ~7.0 C/km lapse rate & SHIP > 0
    const makeFeetOm = (withFtUnits) => ({
      hourly_units: {
        temperature_2m: '°F',
        wind_speed_10m: 'mp/h',
        temperature_700hPa: '°F',
        temperature_500hPa: '°F',
        ...(withFtUnits ? { geopotential_height_700hPa: 'ft', geopotential_height_500hPa: 'ft' } : {})
      },
      hourly: {
        time: [new Date(nowMs).toISOString()],
        cape: [2200],
        convective_inhibition: [-20],
        temperature_2m: [88],
        dew_point_2m: [71], // Td~21.7C -> w~16.5 g/kg
        surface_pressure: [1008],
        wind_speed_10m: [12 * MPH_PER_KT], wind_direction_10m: [170],
        wind_speed_925hPa: [28 * MPH_PER_KT], wind_direction_925hPa: [200],
        wind_speed_850hPa: [36 * MPH_PER_KT], wind_direction_850hPa: [225],
        wind_speed_700hPa: [42 * MPH_PER_KT], wind_direction_700hPa: [245],
        wind_speed_500hPa: [48 * MPH_PER_KT], wind_direction_500hPa: [260],
        temperature_700hPa: [46.4], // +8.0 C
        temperature_500hPa: [12.2], // -11.0 C -> dT = 19C over 2.7km = 7.0 C/km!
        geopotential_height_700hPa: [Math.round(3100 * M_TO_FT)], // ~10171 ft
        geopotential_height_500hPa: [Math.round(5800 * M_TO_FT)]  // ~19029 ft
      }
    });
    const envFtUnits = analyzers.analyzeEnvironment(makeFeetOm(true), { tempF: 88, dewpointF: 71 }, 0, { nowMs });
    assertClose(envFtUnits.lapseRate700to500, 7.0, 0.2, 'ft-unit 700/500 heights yield ~7.0 C/km (not ~2.1 C/km)');
    assert(envFtUnits.ship >= 0.8, `Restored 7.0 C/km lapse rate yields SHIP >= 0.8, got ${envFtUnits.ship}`);
    assert(envFtUnits.peakDcape12h >= 800, `Restored lapse rate yields realistic DCAPE >= 800, got ${envFtUnits.peakDcape12h}`);
    const envUnitlessFeet = analyzers.analyzeEnvironment(makeFeetOm(false), { tempF: 88, dewpointF: 71 }, 0, { nowMs });
    assertClose(envUnitlessFeet.lapseRate700to500, 7.0, 0.2, 'Defensive >8500m guard converts unitless feet -> meters');

    // 2. Official SPC scpCinTerm gating (|CIN| <= 40 => 1.0x, 120 => 0.5x, >= 200 => 0.0x)
    const makeCinOm = (cinVal) => ({
      hourly_units: { temperature_2m: '°F', wind_speed_10m: 'mp/h', geopotential_height_700hPa: 'm', geopotential_height_500hPa: 'm' },
      hourly: {
        time: [new Date(nowMs).toISOString()],
        cape: [1500],
        convective_inhibition: [cinVal],
        temperature_2m: [77], dew_point_2m: [68],
        wind_speed_10m: [10 * MPH_PER_KT], wind_direction_10m: [180],
        wind_speed_925hPa: [25 * MPH_PER_KT], wind_direction_925hPa: [210],
        wind_speed_850hPa: [40 * MPH_PER_KT], wind_direction_850hPa: [240],
        wind_speed_700hPa: [50 * MPH_PER_KT], wind_direction_700hPa: [255],
        wind_speed_500hPa: [60 * MPH_PER_KT], wind_direction_500hPa: [270],
        temperature_700hPa: [41], temperature_500hPa: [5],
        geopotential_height_700hPa: [3000], geopotential_height_500hPa: [5500]
      }
    });
    const scpLowCin = analyzers.analyzeEnvironment(makeCinOm(-30), { tempF: 77, dewpointF: 68 }, 0, { nowMs }).scp;
    const scpMidCin = analyzers.analyzeEnvironment(makeCinOm(-120), { tempF: 77, dewpointF: 68 }, 0, { nowMs }).scp;
    const scpHighCin = analyzers.analyzeEnvironment(makeCinOm(-250), { tempF: 77, dewpointF: 68 }, 0, { nowMs }).scp;
    assert(scpLowCin > 8, `CIN=-30 preserves full SCP (${scpLowCin})`);
    assertClose(scpMidCin, scpLowCin * 0.5, 0.2, `CIN=-120 tapers SCP to 0.5x (${scpMidCin} vs ${scpLowCin})`);
    assertEqual(scpHighCin, 0, 'CIN=-250 zeroes SCP via scpCinTerm');

    // 3. Zero cross-hour stitching: morning LLJ shear + afternoon weak-shear CAPE MUST NOT trigger DISCRETE_SUPERCELL / Primed
    const omStitch = {
      hourly_units: { temperature_2m: '°F', wind_speed_10m: 'mp/h', geopotential_height_700hPa: 'm', geopotential_height_500hPa: 'm' },
      hourly: {
        time: [0, 1].map((h) => new Date(nowMs + h * 3600000).toISOString()),
        cape: [150, 1200],
        convective_inhibition: [-15, -15],
        temperature_2m: [68, 84],
        dew_point_2m: [62, 65],
        wind_speed_10m: [12 * MPH_PER_KT, 8 * MPH_PER_KT], wind_direction_10m: [160, 210],
        wind_speed_925hPa: [32 * MPH_PER_KT, 14 * MPH_PER_KT], wind_direction_925hPa: [200, 220],
        wind_speed_850hPa: [42 * MPH_PER_KT, 18 * MPH_PER_KT], wind_direction_850hPa: [235, 230],
        wind_speed_700hPa: [48 * MPH_PER_KT, 22 * MPH_PER_KT], wind_direction_700hPa: [250, 240],
        wind_speed_500hPa: [55 * MPH_PER_KT, 26 * MPH_PER_KT], wind_direction_500hPa: [265, 250],
        temperature_700hPa: [42, 42], temperature_500hPa: [12, 12],
        geopotential_height_700hPa: [3100, 3100], geopotential_height_500hPa: [5800, 5800]
      }
    };
    const envNoStitch = analyzers.analyzeEnvironment(omStitch, { tempF: 68, dewpointF: 62 }, 0, { nowMs });
    assert(envNoStitch.convectiveMode !== 'DISCRETE_SUPERCELL', `Cross-hour stitching must NOT produce DISCRETE_SUPERCELL (${envNoStitch.convectiveMode})`);
    assert(envNoStitch.regime !== 'Tornado Environment Primed', `Cross-hour stitching must NOT produce Primed (${envNoStitch.regime})`);
    assert(envNoStitch.hazards.tornado.rank < 3, `Cross-hour stitching must keep Tornado rank < HIGH (${envNoStitch.hazards.tornado.rank})`);

    // 4. Un-sheared Miami tropical pulse (CAPE=1600, ~7 kt shear, DCAPE >= 750) -> PULSE_ORDINARY, wind <= 1, hail = 0, tor = 0
    const omMiami = {
      hourly_units: { temperature_2m: '°F', wind_speed_10m: 'mp/h', geopotential_height_700hPa: 'm', geopotential_height_500hPa: 'm' },
      hourly: {
        time: [new Date(nowMs).toISOString()],
        cape: [1600],
        convective_inhibition: [-10],
        temperature_2m: [90], // 32.2 C
        dew_point_2m: [72],   // 22.2 C -> dewDep = 10C -> rawDcape = 450 + 176 + 400 = 1026
        wind_speed_10m: [10 * MPH_PER_KT], wind_direction_10m: [110],
        wind_speed_925hPa: [12 * MPH_PER_KT], wind_direction_925hPa: [115],
        wind_speed_850hPa: [13 * MPH_PER_KT], wind_direction_850hPa: [120],
        wind_speed_700hPa: [14 * MPH_PER_KT], wind_direction_700hPa: [125],
        wind_speed_500hPa: [16 * MPH_PER_KT], wind_direction_500hPa: [130],
        temperature_700hPa: [46.4], temperature_500hPa: [15.8], // LR ~6.3 C/km
        geopotential_height_700hPa: [3150], geopotential_height_500hPa: [5850]
      }
    };
    const envMiami = analyzers.analyzeEnvironment(omMiami, { tempF: 90, dewpointF: 72 }, 0, { nowMs });
    assertEqual(envMiami.convectiveMode, 'PULSE_ORDINARY', `Un-sheared tropical pulse must be PULSE_ORDINARY, got ${envMiami.convectiveMode}`);
    assert(envMiami.hazards.wind.rank <= 1, `Un-sheared tropical pulse wind rank <= 1, got ${envMiami.hazards.wind.rank}`);
    assertEqual(envMiami.hazards.hail.rank, 0, 'Un-sheared tropical pulse hail rank === 0');
    assertEqual(envMiami.hazards.tornado.rank, 0, 'Un-sheared tropical pulse tornado rank === 0');
  });

  test('v1.8.4 Storm Cell Calibration, Cross-Radar Veto, 20m Corridor Cooldown & Flood Watch Storm-Watch Exclusion (Android v1.6.10 Parity)', () => {
    const userLat = 34.8404;
    const userLon = -88.3117;
    const nowMs = Date.parse('2026-12-06T13:12:00Z');
    const mkCell = (nexrad, stormId, lat, lon, {
      tvs = 'NONE', meso = 'NONE', poh = 0, posh = 0, max_size = 0, vil = 0, top = 0, drct = 225, sknt = 35, max_dbz = 50, valid = '2026-12-06T13:07:00Z'
    } = {}) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { nexrad, storm_id: stormId, tvs, meso, poh, posh, max_size, vil, top, drct, sknt, max_dbz, valid }
    });

    // 1. Exact live Burnsville MS morning rain cells from 2026-12-06 13:05-13:07Z -> ZERO severe/supercell alarms
    const liveMorningRain = {
      type: 'FeatureCollection',
      features: [
        mkCell('BMX', 'H5', 34.67, -88.49, { meso: '3', posh: 30, max_size: 0.01, vil: 19, top: 25, drct: 224, sknt: 51, max_dbz: 52, valid: '2026-12-06T13:07:16Z' }),
        mkCell('BMX', 'E6', 34.55, -88.68, { meso: '3', posh: 20, max_size: 0.01, vil: 20, top: 23, drct: 251, sknt: 35, max_dbz: 52, valid: '2026-12-06T13:07:16Z' }),
        mkCell('NQA', 'U9', 34.68, -88.51, { meso: '2', posh: 20, max_size: 0.01, vil: 20, top: 22, drct: 230, sknt: 35, max_dbz: 53, valid: '2026-12-06T13:05:10Z' }),
        mkCell('GWX', 'I7', 34.79, -88.35, { meso: '5', vil: 5, top: 15, drct: 240, sknt: 35, max_dbz: 50, valid: '2026-12-06T13:06:58Z' }),
        mkCell('BMX', 'T6', 34.78, -88.36, { meso: '5', vil: 9, top: 17, drct: 237, sknt: 35, max_dbz: 47, valid: '2026-12-06T13:07:16Z' }),
        mkCell('NQA', 'P2', 34.62, -88.58, { meso: '6', vil: 1, top: 16, drct: 225, sknt: 30, max_dbz: 36, valid: '2026-12-06T13:05:10Z' }),
        mkCell('GWX', 'B0', 34.56, -88.69, { meso: '3', vil: 11, top: 13, drct: 242, sknt: 35, max_dbz: 51, valid: '2026-12-06T13:06:58Z' })
      ]
    };
    const rainRes = analyzers.analyzeStormCells(liveMorningRain, userLat, userLon, 150, nowMs);
    for (const c of rainRes) {
      assert(
        c.threatLevel !== 'SUPERCELL' && c.threatLevel !== 'TORNADO_TVS' && c.dangerScore < 60 && c.threatScore < 2,
        `Burnsville rain cell ${c.id} must stay non-severe/non-supercell (got ${c.threatLevel}, score=${c.dangerScore})`
      );
    }

    // 2. Cross-Radar Nearest-Site Veto: distant BMX (128 mi) vs closer GWX (60 mi) seeing ordinary rain
    const crossConflict = {
      type: 'FeatureCollection',
      features: [
        mkCell('BMX', 'Z9', 34.70, -88.45, { meso: '4', poh: 10, posh: 40, max_size: 0.25, vil: 28, top: 29, max_dbz: 57, sknt: 45 }),
        mkCell('GWX', 'A2', 34.71, -88.44, { vil: 8, top: 16, max_dbz: 49, sknt: 35 })
      ]
    };
    const vetoedRes = analyzers.analyzeStormCells(crossConflict, userLat, userLon, 150, nowMs);
    assert(vetoedRes.every((c) => c.dangerScore < 60), 'Cross-radar veto must block distant BMX supercell when closer GWX sees ordinary rain');

    // 3. Positive Control: Genuine GWX rotating supercell
    const realSup = {
      type: 'FeatureCollection',
      features: [mkCell('GWX', 'S1', 34.60, -88.55, { meso: '4', poh: 60, posh: 80, max_size: 1.25, vil: 38, top: 34, max_dbz: 62, sknt: 45 })]
    };
    const supRes = analyzers.analyzeStormCells(realSup, userLat, userLon, 150, nowMs);
    assertEqual(supRes.length, 1, 'Real GWX supercell returned');
    assertEqual(supRes[0].threatLevel, 'SUPERCELL', 'Real GWX supercell classified as SUPERCELL');
    assertEqual(supRes[0].threatScore, 3, 'Real GWX supercell threatScore === 3');
    assertEqual(supRes[0].dangerScore, 82, 'Real GWX supercell dangerScore === 82');

    // 4. Positive Control: Genuine GWX HSLC TVS
    const hslcTvs = {
      type: 'FeatureCollection',
      features: [mkCell('GWX', 'T1', 34.62, -88.50, { tvs: 'TVS', meso: '3', poh: 10, posh: 10, max_size: 0.25, vil: 20, top: 22, max_dbz: 56, sknt: 50 })]
    };
    const tvsRes = analyzers.analyzeStormCells(hslcTvs, userLat, userLon, 150, nowMs);
    assertEqual(tvsRes.length, 1, 'HSLC TVS cell returned');
    assertEqual(tvsRes[0].threatLevel, 'TORNADO_TVS', 'HSLC TVS classified as TORNADO_TVS');
    assertEqual(tvsRes[0].tvs, 'TVS', 'HSLC TVS verifiedTvs preserved');
    assertEqual(tvsRes[0].dangerScore, 96, 'HSLC TVS dangerScore === 96');

    // 5. Cool-season near/shallow STRONG cells (visible, score 36, meso=null)
    const coolNear = {
      type: 'FeatureCollection',
      features: [
        mkCell('BMX', 'E6', 34.55, -88.68, { meso: '2', vil: 18, top: 20, drct: 252, sknt: 29, max_dbz: 53, valid: '2026-12-06T13:07:16Z' }),
        mkCell('GWX', 'B0', 34.56, -88.69, { meso: '4', vil: 15, top: 16, drct: 247, sknt: 33, max_dbz: 52 })
      ]
    };
    const coolNearRes = analyzers.analyzeStormCells(coolNear, userLat, userLon, 150, nowMs);
    assertEqual(coolNearRes.length, 1, 'Cool-season near cells clustered into 1 STRONG cell');
    assertEqual(coolNearRes[0].threatLevel, 'STRONG', 'Cool-season cluster classified as STRONG');
    assertEqual(coolNearRes[0].threatScore, 1, 'Cool-season cluster threatScore === 1');
    assertEqual(coolNearRes[0].dangerScore, 36, 'Cool-season cluster dangerScore === 36');
    assertEqual(coolNearRes[0].meso, null, 'Cool-season cluster suppresses bogus meso rotation');

    // 6. Distant-radar severe core NQA/Q8 (125 mi from KNQA) -> SEVERE (score 62, meso=null)
    const midSevere = {
      type: 'FeatureCollection',
      features: [mkCell('NQA', 'Q8', 33.58, -88.78, { meso: '3', poh: 20, posh: 80, max_size: 0.75, vil: 41, top: 28, drct: 242, sknt: 37, max_dbz: 56 })]
    };
    const midSvrRes = analyzers.analyzeStormCells(midSevere, userLat, userLon, 150, nowMs);
    assertEqual(midSvrRes.length, 1, 'Distant severe core NQA/Q8 retained at 150-mi radius');
    assertEqual(midSvrRes[0].threatLevel, 'SEVERE', 'NQA/Q8 classified as SEVERE');
    assertEqual(midSvrRes[0].dangerScore, 62, 'NQA/Q8 dangerScore === 62');
    assertEqual(midSvrRes[0].meso, null, 'Distant NQA/Q8 suppresses meso promotion');

    // 7. Close-radar rotating storm GWX/Y9 (44 mi from KGWX) -> SUPERCELL (score 82)
    const nearGwxRot = {
      type: 'FeatureCollection',
      features: [mkCell('GWX', 'Y9', 33.44, -88.35, { meso: '4', poh: 20, posh: 60, max_size: 0.50, vil: 27, top: 32, drct: 246, sknt: 39, max_dbz: 57 })]
    };
    const gwxRotRes = analyzers.analyzeStormCells(nearGwxRot, userLat, userLon, 150, nowMs);
    assertEqual(gwxRotRes.length, 1, 'Close-radar rotating cell GWX/Y9 returned');
    assertEqual(gwxRotRes[0].threatLevel, 'SUPERCELL', 'GWX/Y9 classified as SUPERCELL');
    assertEqual(gwxRotRes[0].dangerScore, 82, 'GWX/Y9 dangerScore === 82');

    // 8. isActiveStormWatchTrigger excludes areal Flood Watch
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'WATCH', event: 'Flood Watch', isExpired: false }), false, 'Flood Watch must NOT trigger 60s Storm Watch');
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'WATCH', event: 'Areal Flood Watch', isExpired: false }), false, 'Areal Flood Watch must NOT trigger 60s Storm Watch');
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'WATCH', event: 'Tornado Watch', isExpired: false }), true, 'Tornado Watch triggers Storm Watch');
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'WATCH', event: 'Severe Thunderstorm Watch', isExpired: false }), true, 'Severe Thunderstorm Watch triggers Storm Watch');
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'SEVERE', event: 'Flash Flood Warning', isExpired: false }), true, 'Flash Flood Warning triggers Storm Watch');
    assertEqual(analyzers.isActiveStormWatchTrigger({ tier: 'CRITICAL', event: 'Tornado Warning', isExpired: false }), true, 'Tornado Warning triggers Storm Watch');

    // 9. evaluateProactiveCellNotification 20-min corridor cooldown + escalation/TVS bypass
    const strongCell = { id: 'GWX_S0', threatLevel: 'STRONG', threatScore: 1, dangerScore: 36, tvs: null, intercept: { verdict: 'DIRECT_INTERCEPT' } };
    const svrCellA = { id: 'NQA_A1', threatLevel: 'SEVERE', threatScore: 2, dangerScore: 62, tvs: null, intercept: { verdict: 'DIRECT_INTERCEPT' } };
    const svrCellB = { id: 'NQA_B2', threatLevel: 'SEVERE', threatScore: 2, dangerScore: 62, tvs: null, intercept: { verdict: 'NEAR_MISS' } };
    const supCellC = { id: 'GWX_C3', threatLevel: 'SUPERCELL', threatScore: 3, dangerScore: 82, tvs: null, intercept: { verdict: 'DIRECT_INTERCEPT' } };
    const tvsCellD = { id: 'GWX_D4', threatLevel: 'TORNADO_TVS', threatScore: 4, dangerScore: 96, tvs: 'TVS', intercept: { verdict: 'DIRECT_INTERCEPT' } };

    assertEqual(analyzers.evaluateProactiveCellNotification(strongCell, {}, nowMs).shouldNotify, false, 'STRONG (dangerScore=36) never fires proactive push');
    const firstSvr = analyzers.evaluateProactiveCellNotification(svrCellA, {}, nowMs);
    assertEqual(firstSvr.shouldNotify, true, 'Initial SEVERE cell fires proactive notification');

    const notifiedState = {
      [firstSvr.cellKey]: { fp: firstSvr.cellFp, ts: nowMs },
      [firstSvr.corridorKey]: { fp: String(firstSvr.cellRank), rank: firstSvr.cellRank, ts: nowMs }
    };
    const fiveMinLater = nowMs + 5 * 60 * 1000;
    const churnSvr = analyzers.evaluateProactiveCellNotification(svrCellB, notifiedState, fiveMinLater);
    assertEqual(churnSvr.shouldNotify, false, 'Different SEVERE cell ID within 20m corridor cooldown suppressed');
    assertEqual(churnSvr.reason, 'corridor_cooldown', 'Reason recorded as corridor_cooldown');

    const escalateSup = analyzers.evaluateProactiveCellNotification(supCellC, notifiedState, fiveMinLater);
    assertEqual(escalateSup.shouldNotify, true, 'Escalation to SUPERCELL bypasses SEVERE corridor cooldown immediately');

    notifiedState[escalateSup.corridorKey] = { fp: String(escalateSup.cellRank), rank: escalateSup.cellRank, ts: fiveMinLater };
    const tvsBypass = analyzers.evaluateProactiveCellNotification(tvsCellD, notifiedState, fiveMinLater + 60000);
    assertEqual(tvsBypass.shouldNotify, true, 'TVS cell bypasses corridor cooldown immediately');

    const after21m = fiveMinLater + 21 * 60 * 1000;
    assertEqual(analyzers.evaluateProactiveCellNotification(svrCellB, notifiedState, after21m).shouldNotify, true, 'Same-tier cell allowed after 20m corridor cooldown');
  });

  test('v1.9.0 Forecasting Strengthening (Android v1.7.0 Parity): 7-Source AIFS+ICON, Live Hour-0 BMA Reweighting, validHours48 Guard, mosFrontalDamping & reconcileWmoCode', () => {
    const nowMs = Date.UTC(2026, 11, 11, 12, 0, 0);
    const hours = 60;
    const times = Array.from({ length: hours }, (_, h) => new Date(nowMs + h * 3600000).toISOString());
    const fill = (v) => Array(hours).fill(v);

    // 1. 7-Source AIFS + ICON ensemble with partial 24h HRRR run (HRRR = 24h valid, globals = 60h) + Hour-0 BMA test
    // Scenario: Hour-0 ASOS = 50°F. HRRR & GFS are cold-biased at Hour-0 (40°F, 10°F error) and stay cool at h=3 (41°F).
    // AIFS & ICON match Hour-0 truth closely (50°F, 0°F error) and predict 52°F at h=3.
    const hrrrT = Array.from({ length: hours }, (_, h) => (h < 24 ? (h === 0 ? 40.0 : 41.0) : null));
    const omEns = {
      latitude: 34.6579,
      longitude: -88.5667,
      elevation: 146,
      utc_offset_seconds: 0,
      hourly_units: {
        temperature_2m_ncep_hrrr_conus: '°F',
        temperature_2m_ncep_nbm_conus: '°F',
        temperature_2m_ecmwf_ifs025: '°F',
        temperature_2m_ecmwf_aifs025_single: '°F',
        temperature_2m_icon_global: '°F',
        temperature_2m_gfs_global: '°F',
        precipitation_ncep_hrrr_conus: 'inch',
        precipitation_ecmwf_ifs025: 'inch',
        precipitation_ecmwf_aifs025_single: 'inch',
        precipitation_icon_global: 'inch',
        precipitation_gfs_global: 'inch'
      },
      hourly: {
        time: times,
        temperature_2m_ncep_hrrr_conus: hrrrT,
        temperature_2m_ncep_nbm_conus: fill(50.0),
        temperature_2m_ecmwf_ifs025: fill(50.0),
        temperature_2m_ecmwf_aifs025_single: Array.from({ length: hours }, (_, h) => (h === 0 ? 50.0 : 52.0)),
        temperature_2m_icon_global: Array.from({ length: hours }, (_, h) => (h === 0 ? 50.0 : 52.0)),
        temperature_2m_gfs_global: fill(40.0),
        precipitation_ncep_hrrr_conus: fill(0.25),
        precipitation_ncep_nbm_conus: fill(0.01),
        precipitation_ecmwf_ifs025: fill(0.01),
        precipitation_ecmwf_aifs025_single: fill(0.01),
        precipitation_icon_global: fill(0.01),
        precipitation_gfs_global: fill(0.01),
        snowfall_ecmwf_ifs025: fill(0.0),
        wind_speed_10m_ecmwf_aifs025_single: fill(8.0),
        wind_gusts_10m_ecmwf_aifs025_single: fill(14.0),
        wind_direction_10m_ecmwf_aifs025_single: fill(200),
        wind_direction_10m_icon_global: fill(220),
        soil_temperature_0cm_ecmwf_aifs025_single: fill(44.0),
        soil_temperature_6cm_icon_global: fill(46.0),
        weather_code_ncep_hrrr_conus: fill(0)
      }
    };

    const nwsObs = [{
      stationId: 'KCRX',
      stationName: 'Corinth Roscoe Turner',
      distanceMi: 12.0,
      elevationFt: 425,
      timestampMs: nowMs - 15 * 60000,
      props: {
        timestamp: new Date(nowMs - 15 * 60000).toISOString(),
        temperature: { value: 10.0, unitCode: 'wmoUnit:degC' }, // 50°F
        dewpoint: { value: 4.44, unitCode: 'wmoUnit:degC' },
        windSpeed: { value: 16.09, unitCode: 'wmoUnit:km_h-1' },
        windGust: { value: 32.19, unitCode: 'wmoUnit:km_h-1' }, // ~20 mph gust
        windDirection: { value: 210 },
        visibility: { value: 16093, unitCode: 'wmoUnit:m' },
        textDescription: 'Mostly Cloudy'
      }
    }];

    const consensus = analyzers.buildMultiModelConsensus({
      nwsBundle: {
        elevationFt: 425,
        gridData: {
          temperature: { uom: 'wmoUnit:degF', values: [{ validTime: `${times[0].slice(0, 19)}Z/PT72H`, value: 50.0 }] },
          quantitativePrecipitation: { uom: 'wmoUnit:in', values: [{ validTime: `${times[0].slice(0, 19)}Z/PT48H`, value: 0.48 }] }
        },
        observations: nwsObs
      },
      openMeteoEnsemble: omEns,
      userLat: 34.6579,
      userLon: -88.5667,
      userElevFt: 425,
      nowMs
    });

    assert(consensus.activeModels.includes('AIFS') && consensus.activeModels.includes('ICON'), 'Active models must include AIFS and ICON');
    assertEqual(consensus.activeModels.length, 7, 'All 7 sources detected when grid + 6 OM models present');
    assertClose(consensus.asosMos.obsGustMph, 20.0, 0.5, 'ASOS MOS computes obsGustMph');
    assertEqual(consensus.asosMos.obsWindDirDeg, 210, 'ASOS MOS computes circular obsWindDirDeg');

    // Partial HRRR (24 valid hours) must NOT distort 48h QPF spread against 48h global models (all at ~0.48 in)
    const hrrrSum = consensus.perModelSummary.find((m) => m.name === 'HRRR');
    assertEqual(hrrrSum?.validHours48, 24, 'HRRR validHours48 tracks partial 24h availability');
    assert(consensus.qpfSpreadIn <= 0.05, `validHours48>=42 filter excludes 24h partial HRRR QPF distortion (${consensus.qpfSpreadIn})`);

    // Live Hour-0 BMA down-weights cold-biased HRRR/GFS at h=3 so rawTempF moves warmer than static mean
    const staticW3 = 0.22 * 50 + 0.28 * 41 + 0.20 * 50 + 0.07 * 50 + 0.04 * 40 + 0.12 * 52 + 0.07 * 52;
    assert(consensus.hourly[3].rawTempF > staticW3 + 0.5, `BMA Hour-1..18 down-weights 10°F-biased Hour-0 models (bma=${consensus.hourly[3].rawTempF} > static=${staticW3.toFixed(2)})`);

    // 2. mosFrontalDamping: no damping <= 12°F swing, damped to 0.35 on >= 22.4°F frontal swing in h=1..12
    assertEqual(analyzers.mosFrontalDamping(70, 60, 6), 1.0, '10°F swing preserves full MOS weight');
    assertEqual(analyzers.mosFrontalDamping(70, 42, 6), 0.35, '28°F Arctic frontal swing damps MOS to 0.35 floor');
    assertEqual(analyzers.mosFrontalDamping(70, 42, 0), 1.0, 'Hour-0 never damped');

    // 3. reconcileWmoCode
    assertEqual(analyzers.reconcileWmoCode(0, 0.20, 0, 60, 10, 72, '', 90), 95, 'High thunder -> WMO 95');
    assertEqual(analyzers.reconcileWmoCode(3, 0.12, 0, 0, 10, 29, 'freezing_rain', 100), 67, 'Heavy freezing rain -> WMO 67');
    assertEqual(analyzers.reconcileWmoCode(79, 0.06, 0, 0, 5, 26.5, 'sleet', 100), 79, 'Ice pellets / sleet WMO 79 preserved');
    assertEqual(analyzers.reconcileWmoCode(0, 0.0, 0.9, 0, 2, 28, 'snow', 100), 75, 'Heavy snow -> WMO 75');
    assertEqual(analyzers.reconcileWmoCode(0, 0.0, 0.0, 0, 0.3, 40, '', 100), 45, 'Dense fog vis<=0.6 -> WMO 45');
    assertEqual(analyzers.reconcileWmoCode(0, 0.0, 0.0, 0, 10, 65, '', 85), 3, 'Clear WMO with >=75% sky -> Overcast WMO 3');
  });
});
