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
});
